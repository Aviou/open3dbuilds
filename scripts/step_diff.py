"""Compare occupied STEP volumes in the same XYZ frame, from files or Git."""

import argparse
import json
import math
import os
import subprocess
import sys
import tempfile
from pathlib import Path, PurePosixPath

import cadquery as cq
from OCP.Bnd import Bnd_Box
from OCP.BRepAlgoAPI import BRepAlgoAPI_Common, BRepAlgoAPI_Cut, BRepAlgoAPI_Fuse
from OCP.BRepBndLib import BRepBndLib
from OCP.IFSelect import IFSelect_RetDone
from OCP.STEPControl import STEPControl_Reader
from OCP.TopTools import TopTools_ListOfShape


def _list(shapes):
    values = TopTools_ListOfShape()
    for shape in shapes:
        values.Append(shape.wrapped)
    return values


def boolean(operation, base, *tools):
    op = operation()
    op.SetNonDestructive(True)
    op.SetArguments(_list([base]))
    op.SetTools(_list(tools))
    op.Build()
    if not op.IsDone() or op.Shape().IsNull():
        raise ValueError(f"{operation.__name__} failed")
    result = cq.Shape.cast(op.Shape())
    if not result.isValid():
        raise ValueError(f"{operation.__name__} produced invalid geometry")
    return result


def solids(shape):
    if shape.ShapeType() == "Solid":
        if not shape.isValid() or shape.Volume() <= 0:
            raise ValueError("Invalid or inverted solid")
        yield shape
    elif shape.ShapeType() in {"Compound", "CompSolid"}:
        for child in shape:
            yield from solids(child)
    else:
        raise ValueError(f"Expected solids, found {shape.ShapeType()}")


def volume(shape):
    # A legitimate empty cut or a face-only intersection has zero volume.
    value = math.fsum(s.Volume() for s in shape.Solids())
    if not math.isfinite(value) or value < 0:
        raise ValueError("Invalid result volume")
    return value


def load(path):
    reader = STEPControl_Reader()
    if reader.ReadFile(str(path)) != IFSelect_RetDone:
        raise ValueError("Cannot load STEP file")
    reader.SetSystemLengthUnit(1.0)  # millimetres
    for i in range(1, reader.NbRootsForTransfer() + 1):
        if not reader.TransferRoot(i):
            raise ValueError(f"Unable to transfer STEP root {i}")
    roots = (cq.Shape.cast(reader.Shape(i)) for i in range(1, reader.NbShapes() + 1))
    parts = [s for root in roots for s in solids(root)]
    if not parts:
        raise ValueError("STEP has no solids")
    # Occupied volume counts overlaps once, independent of materials.
    body = parts[0] if len(parts) == 1 else boolean(BRepAlgoAPI_Fuse, *parts)
    occupied = volume(body)
    if occupied <= 0:
        raise ValueError("Empty union")
    bounds = Bnd_Box()
    BRepBndLib.AddOptimal_s(body.wrapped, bounds, False, False)
    xyz = bounds.Get()
    return body, {
        "solidCount": len(parts),
        "minMm": list(xyz[:3]),
        "maxMm": list(xyz[3:]),
        "centroidMm": list(cq.Shape.centerOfMass(body).toTuple()),
        "volumeMm3": occupied,
    }


def compare(before_path, after_path):
    a, before = load(before_path)
    b, after = load(after_path)
    removed = volume(boolean(BRepAlgoAPI_Cut, a, b))
    added = volume(boolean(BRepAlgoAPI_Cut, b, a))
    common = volume(boolean(BRepAlgoAPI_Common, a, b))
    for model, extra in ((before, removed), (after, added)):
        if not math.isclose(
            model["volumeMm3"], common + extra, rel_tol=1e-6, abs_tol=1e-6
        ):
            raise ValueError("Boolean volume balance failed")
    return {
        "ok": True,
        "before": before,
        "after": after,
        "addedMm3": added,
        "removedMm3": removed,
        "commonMm3": common,
        "netMm3": after["volumeMm3"] - before["volumeMm3"],
        "occupiedVolumeChanged": max(added, removed) > 1e-6,
        "solidCountChanged": before["solidCount"] != after["solidCount"],
    }


def from_git(repo, path, refs):
    if (
        not path
        or PurePosixPath(path).is_absolute()
        or ".." in PurePosixPath(path).parts
    ):
        raise ValueError("Expected a repository-relative STEP path")

    def git(*args):
        return subprocess.run(
            ["git", "--no-optional-locks", "-C", str(repo), *args],
            env={**os.environ, "GIT_NO_LAZY_FETCH": "1", "GIT_TERMINAL_PROMPT": "0"},
            capture_output=True,
            check=True,
        ).stdout

    with tempfile.TemporaryDirectory() as folder:
        commits = []
        paths = []
        for i, ref in enumerate(refs):
            try:
                commit = (
                    git("rev-parse", "--verify", "--end-of-options", ref + "^{commit}")
                    .decode()
                    .strip()
                )
                blob = git("cat-file", "blob", f"{commit}:{path}")
            except subprocess.CalledProcessError as exc:
                raise ValueError(f"Cannot read STEP blob for revision {i + 1}") from exc
            commits.append(commit)
            local = Path(folder) / f"{i}.step"
            local.write_bytes(blob)
            paths.append(local)
        return {**compare(*paths), "commits": commits}


def summary(model):
    def vector(key):
        return " ".join(f"{n:.9g}" if abs(n) > 1e-10 else "0" for n in model[key])

    return "\n".join(
        [
            f"Solids: {model['solidCount']}",
            f"Volume (mm^3): {model['volumeMm3']:.12g}",
            f"Minimum XYZ (mm): {vector('minMm')}",
            f"Maximum XYZ (mm): {vector('maxMm')}",
            f"Centroid XYZ (mm): {vector('centroidMm')}",
        ]
    )


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    mode = parser.add_mutually_exclusive_group()
    mode.add_argument(
        "--git", metavar="PATH", help="Treat BEFORE and AFTER as revisions"
    )
    mode.add_argument("--textconv", metavar="FILE", help="Summarize one Git blob")
    parser.add_argument("--repo", type=Path, help="Local repository for --git")
    parser.add_argument(
        "--json", action="store_true", help="Print JSON instead of text"
    )
    parser.add_argument("inputs", nargs="*", metavar="BEFORE/AFTER")
    args = parser.parse_args()
    if args.repo and not args.git:
        parser.error("--repo requires --git")
    if len(args.inputs) != (0 if args.textconv else 2):
        parser.error("Provide BEFORE and AFTER or --textconv FILE")
    try:
        if args.textconv:
            _, info = load(args.textconv)
            result = {"ok": True, **info}
        elif args.git:
            result = from_git(args.repo or Path.cwd(), args.git, args.inputs)
        else:
            result = compare(*args.inputs)
        encoded = json.dumps(result, allow_nan=False)
    except Exception as exc:  # noqa: BLE001  OCCT has several native exception types.
        # Never turn an import or kernel failure into a claim of zero change.
        error = str(exc) or type(exc).__name__
        if args.json:
            print(json.dumps({"ok": False, "error": error}))
        else:
            print(f"STEP comparison failed: {error}", file=sys.stderr)
        return 2
    if args.json:
        print(encoded)
    elif args.textconv:
        print(summary(result))
    else:
        print("Before\n" + summary(result["before"]))
        print("After\n" + summary(result["after"]))
        for key in ("added", "removed", "common", "net"):
            print(f"{key.title()} (mm^3): {result[key + 'Mm3']:.12g}")
    return 0


if __name__ == "__main__":
    # OCCT prints parser errors from C++ directly to fd 1. Keep stdout machine-readable.
    sys.stdout.flush()
    output = os.dup(1)
    os.dup2(2, 1)
    sys.stdout = os.fdopen(output, "w", encoding="utf-8")
    sys.exit(main())
