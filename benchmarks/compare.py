"""Reproducible CAD interchange probe. Run with CadQuery 2.8 and Node 24."""

import hashlib
import json
import subprocess
import sys
import tarfile
import tempfile
from pathlib import Path
import cadquery as cq
import OCP

PACKAGE = "@vcad/mcp@0.11.0-main.171"
DIGEST = "a98a8a9193d3dd7eefaacf0eb479f39c1967545d37c55af011a1256d1bd159a0"
HERE = Path(__file__).resolve().parent


def setup(folder):
    archive = (
        Path(sys.argv[1]).resolve()
        if len(sys.argv) > 1
        else folder
        / subprocess.check_output(
            ["npm", "pack", PACKAGE, "--ignore-scripts", "--silent"],
            text=True,
            cwd=folder,
        ).strip()
    )
    if hashlib.sha256(archive.read_bytes()).hexdigest() != DIGEST:
        raise ValueError("Unexpected npm artifact")
    with tarfile.open(archive) as tar:
        source = tar.extractfile("package/index.mjs").read().decode()
        (folder / "kernel.wasm").write_bytes(
            tar.extractfile("package/vcad_kernel_wasm_bg.wasm").read()
        )
    prefix, marker, _ = source.partition("// src/npx-entry.ts")
    if not marker:
        raise ValueError("Unexpected bundle format")
    (folder / "run.mjs").write_text(prefix + (HERE / "vcad.mjs").read_text())


def box(x, y, z):
    return cq.Workplane("XY").box(x, y, z, centered=False)


def cylinder(radius, height):
    return cq.Workplane("XY").circle(radius).extrude(height)


def models():
    plate = box(60, 40, 5)
    yield "plate", plate
    yield "cylinder", cylinder(10, 5)
    holes = plate
    for x in [5, 55]:
        for y in [5, 35]:
            holes = holes.cut(cylinder(1.6, 7).translate((x, y, -1)))
    yield "four-holes", holes
    yield "tray", box(66, 46, 22).cut(box(62, 42, 21).translate((2, 2, 2)))
    yield "boss", plate.union(cylinder(4, 8).translate((30, 20, 4)))
    yield "fillet", plate.edges().fillet(1)


def inspect(path, ref, name):
    if not path.exists():
        return {"pass": False, "error": "no file"}
    try:
        solids = cq.importers.importStep(str(path)).solids().vals()
        if len(solids) != 1 or not solids[0].isValid():
            return {
                "pass": False,
                "error": "invalid or unexpected solid count",
                "solids": len(solids),
            }
        body = solids[0]
        bounds = lambda s: [
            getattr(s.BoundingBox(), k)
            for k in ("xmin", "xmax", "ymin", "ymax", "zmin", "zmax")
        ]
        delta = max(abs(a - b) for a, b in zip(bounds(ref), bounds(body)))
        err = abs(body.Volume() / ref.Volume() - 1)
        probes = True
        if name == "four-holes":
            probes = all(
                not body.isInside((x, y, 2.5)) and body.isInside((x + 1.7, y, 2.5))
                for x in [5, 55]
                for y in [5, 35]
            )
        if name == "tray":
            probes = body.isInside((20, 20, 1)) and not body.isInside((20, 20, 3))
        if name == "boss":
            probes = body.isInside((30, 20, 10)) and not body.isInside((35, 20, 10))
        return {
            "pass": err <= 1e-4 and delta <= 0.01 and probes,
            "relativeVolumeError": err,
            "maxBoundsErrorMm": delta,
            "probes": probes,
        }
    except Exception as exc:
        return {"pass": False, "error": type(exc).__name__}


def run(folder):
    rows = []
    for name, obj in models():
        ref = obj.val()
        for filename in ("direct.step", "reverse.step", "kernel.json"):
            (folder / filename).unlink(missing_ok=True)
        ref.exportStep(str(folder / "ref.step"))
        row = {
            "name": name,
            "volume": ref.Volume(),
            "baseline": inspect(folder / "ref.step", ref, name),
        }
        if not row["baseline"]["pass"]:
            raise ValueError("Reference failed: " + name)
        row["vcadVolume"] = {}
        for direction in ("direct", "self", "reverse"):
            target = folder / (direction + ".step")
            target.unlink(missing_ok=True)
            result = folder / "kernel.json"
            result.unlink(missing_ok=True)
            try:
                proc = subprocess.run(
                    ["node", "run.mjs", name, direction],
                    cwd=folder,
                    capture_output=True,
                    timeout=10,
                )
                if proc.returncode:
                    raise RuntimeError(proc.stderr.decode(errors="replace")[:400])
                row["vcadVolume"].update(json.loads(result.read_text()))
                row[direction] = inspect(target, ref, name)
            except subprocess.TimeoutExpired:
                row[direction] = {"pass": False, "error": "10s timeout"}
        rows.append(row)
        print(name, row["vcadVolume"], row["direct"], row["reverse"], flush=True)
    return rows


if __name__ == "__main__":
    with tempfile.TemporaryDirectory() as tmp:
        folder = Path(tmp)
        setup(folder)
        data = {
            "package": PACKAGE,
            "node": subprocess.check_output(["node", "-v"], text=True).strip(),
            "cadquery": cq.__version__,
            "ocp": OCP.__version__,
            "rows": run(folder),
        }
        (HERE / "interchange.json").write_text(
            json.dumps(data, indent=2, allow_nan=False) + "\n"
        )
