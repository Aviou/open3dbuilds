"""Finite CAD design search. Only numeric transformations and STEP solids enter the solver."""

import argparse
import copy
import itertools
import json
import math
import re
import shutil
import tempfile
from pathlib import Path

import cadquery as cq
import opt_fem as fem
import opt_gauge as fit
import opt_geometry as cad
import opt_stability as tipping
import study_manifest

SCHEMA = "open3d/design-search@1"
AXES = "xyz"
MAX_LEVELS = 32
MAX_GRID = 256
MAX_TRIALS = 8
LIMITS = [
    "Body IDs are the one-based solid order in the input STEP. Check the preview and selected part IDs.",
    "STEP resizing also deforms holes and mating surfaces. Native variants use the original workbench parameters.",
    "Interference, gap and envelope checks apply to the rest pose and the listed motion samples only.",
    "A fit gauge is a rigid reference moved separately against the resting design at discrete samples only.",
    "Tipping uses static gravity at rest on a level plane, a single rigid assembly and fixed world payloads.",
    "Each load case is static at rest. Multiple parts in a case are a single perfectly bonded material.",
    "Two meshes check displacement. Centroid peak stress may be mesh sensitive. No contact dynamics, fatigue or print anisotropy.",
    "Verify critical dimensions, supports, material and loads independently before use.",
]


def require(ok, message):
    if not ok:
        raise ValueError(message)


def number(v, lo=-10000, hi=10000):
    return type(v) in (int, float) and lo <= v <= hi


def fields(obj, required, optional=()):
    require(
        isinstance(obj, dict)
        and set(required) <= set(obj) <= set(required) | set(optional),
        "Check the study fields",
    )


def parts(ids, n):
    require(
        isinstance(ids, list)
        and 1 <= len(ids) <= n
        and all(type(v) is int and 1 <= v <= n for v in ids)
        and len(set(ids)) == len(ids),
        "Choose distinct part numbers from the preview",
    )


def axis(s):
    require(
        isinstance(s, str) and len(s) == 1 and s in AXES, "Choose an axis x, y or z"
    )


def vector(v, lo=-10000):
    return isinstance(v, list) and len(v) == 3 and all(number(x, lo) for x in v)


def validate(study, n, gauge_count=0):
    fields(
        study,
        ["schema", "objective", "density", "rules", "variables", "cases"],
        ["motion", "variants", "densities", "stability", "gauge"],
    )
    require(study["schema"] == SCHEMA, "Unsupported study version")
    require(
        study["objective"] in ("mass", "compact", "change"),
        "Choose mass, compact or change",
    )
    require(number(study["density"], 0.001, 30), "Check density in g/cm³")
    if "densities" in study:
        values = study["densities"]
        require(
            isinstance(values, list)
            and len(values) == n
            and all(number(v, 0.001, 30) for v in values),
            "Supply one density per body",
        )
    rules = study["rules"]
    fields(rules, ["clearance", "pairs"], ["envelope"])
    require(
        number(rules["clearance"], 0)
        and isinstance(rules["pairs"], list)
        and len(rules["pairs"]) <= 496,
        "Check assembly rules",
    )
    if "envelope" in rules:
        require(
            vector(rules["envelope"], 0.01), "Enter all three envelope dimensions in mm"
        )
    seen = set()
    for pair in rules["pairs"]:
        fields(pair, ["a", "b", "min"], ["max"])
        parts([pair["a"], pair["b"]], n)
        key = tuple(sorted([pair["a"], pair["b"]]))
        require(
            key not in seen
            and number(pair["min"], 0)
            and number(pair.get("max", 10000), pair["min"]),
            "Duplicate or invalid gap rule",
        )
        seen.add(key)
    moves = study.get("motion", [])
    require(isinstance(moves, list) and len(moves) <= 8, "At most eight linked motions")
    samples = 1
    for m in moves:
        fields(m, ["kind", "axis", "parts", "travel", "samples"], ["pivot"])
        parts(m["parts"], n)
        axis(m["axis"])
        require(
            m["kind"] in ("slide", "rotate")
            and number(m["travel"])
            and m["travel"] != 0,
            "Check the motion",
        )
        if m["kind"] == "rotate":
            require(
                vector(m.get("pivot")) and abs(m["travel"]) <= 360,
                "Choose a pivot and at most one revolution",
            )
        else:
            require("pivot" not in m, "Slides do not use a pivot")
        require(
            type(m["samples"]) is int
            and 2 <= m["samples"] <= 21
            and samples in (1, m["samples"]),
            "Use 2–21 shared motion samples including rest",
        )
        samples = m["samples"]
    variables = study["variables"]
    require(
        isinstance(variables, list) and len(variables) <= 6, "At most six variables"
    )
    combos = 1
    used = set()
    for v in variables:
        fields(v, ["kind", "parts", "axis", "values"], ["anchor"])
        parts(v["parts"], n)
        axis(v["axis"])
        require(
            v["kind"] in ("size", "offset")
            and v.get("anchor", "center") in ("min", "center", "max"),
            "Check variable type and anchor",
        )
        lower = 0.01 if v["kind"] == "size" else -10000
        vals = v["values"]
        require(
            isinstance(vals, list)
            and 1 <= len(vals) <= MAX_LEVELS
            and all(number(x, lower) for x in vals)
            and len(set(vals)) == len(vals),
            "Choose 1–32 unique sizes or offsets in mm",
        )
        for part in v["parts"]:
            key = part, v["axis"], v["kind"]
            require(
                key not in used,
                "Each part can only have one variable per axis and kind",
            )
            used.add(key)
        combos *= len(vals)
    if "variants" in study:
        variants = study["variants"]
        require(
            not variables and isinstance(variants, list) and 1 <= len(variants) <= 24,
            "Use up to 24 native designs without STEP variables",
        )
        combos = len(variants)
        for v in variants:
            require(
                isinstance(v, dict)
                and len(v) <= 6
                and set(v) == set(variants[0])
                and all(
                    re.fullmatch(r"[a-zA-Z_][a-zA-Z0-9_.-]{0,63}", k)
                    and number(val, -1e9, 1e9)
                    for k, val in v.items()
                ),
                "Check parameter names and values",
            )
    require(combos <= MAX_GRID, "Limit the search to 256 combinations")
    require(
        ("gauge" in study) == bool(gauge_count),
        "Supply gauge.step and settings together",
    )
    checks = samples * max(1, n * (n - 1) // 2)
    if "gauge" in study:
        fit.validate(study["gauge"])
        checks += n * gauge_count * study["gauge"]["samples"]
    require(
        (combos + 1) * checks <= 40000,
        "Reduce motion samples or grid size for this assembly",
    )
    if "stability" in study:
        tipping.validate(study["stability"])
    fem.validate(study["cases"], n)


def at_pose(solids, motions, fraction):
    result = list(solids)
    for m in motions:
        i = AXES.index(m["axis"])
        unit = [int(j == i) for j in range(3)]
        distance = m["travel"] * fraction
        for part in m["parts"]:
            shape = result[part - 1]
            if m["kind"] == "slide":
                shape = shape.translate(tuple(x * distance for x in unit))
            else:
                pivot = m["pivot"]
                shape = shape.rotate(
                    tuple(pivot), tuple(x + y for x, y in zip(pivot, unit)), distance
                )
            result[part - 1] = shape
    return result


def inspect_poses(solids, study):
    rules = study["rules"]
    motions = study.get("motion", [])
    samples = motions[0]["samples"] if motions else 1
    checks = []
    for i in range(samples):
        pose = solids if i == 0 else at_pose(solids, motions, i / (samples - 1))
        data = cad.evaluate(pose, rules)
        near = min((p["gap"] for p in data["distances"]), default=None)
        checks.append(
            {"sample": i, "gap": near, "size": data["size"], "passed": data["passed"]}
        )
        if not data["passed"]:
            return checks, [
                f"Pose {i + 1}/{samples} · {s}" for s in data["violations"][:6]
            ]
    return checks, []


def check_geometry(row, solids, study, gauges):
    row["poses"], row["issues"] = inspect_poses(solids, study)
    if gauges and not row["issues"]:
        row["gauge"] = fit.evaluate(solids, gauges, study["gauge"])
        row["issues"].extend(row["gauge"]["violations"])
    if "stability" in study and not row["issues"]:
        densities = study.get("densities", [study["density"]] * len(solids))
        row["stability"] = tipping.evaluate(solids, densities, study["stability"])
        row["issues"].extend(row["stability"]["violations"])
    row["status"] = "rejected" if row["issues"] else "geometry"


def metrics(desc, initial, study):
    densities = study.get("densities", [study["density"]] * len(desc))
    mass = sum(d * part["volume"] for d, part in zip(densities, desc)) / 1000
    size = [
        max(d["max"][i] for d in desc) - min(d["min"][i] for d in desc)
        for i in range(3)
    ]
    # L1 change of the six bounding planes per body. This is a geometric
    # displacement objective, not a feature distance for internal edits.
    change = sum(
        abs(a[key][i] - b[key][i])
        for a, b in zip(initial, desc)
        for key in ("min", "max")
        for i in range(3)
    )
    return {"size": size, "mass": mass, "compact": math.prod(size), "change": change}


def options(study):
    if "variants" in study:
        yield from enumerate(study["variants"])
    else:
        for i, vals in enumerate(
            itertools.product(*(v["values"] for v in study["variables"]))
        ):
            yield i, dict(zip([f"v{k + 1}" for k in range(len(vals))], vals))


def build(source, original, study, index, values):
    if "variants" in study:
        solids = cad.load(source / f"{index}.step")
        require(len(solids) == len(original), "Body count changed")
        return solids
    if not study["variables"]:
        return original
    changes = []
    for j, v in enumerate(study["variables"]):
        for part in v["parts"]:
            changes.append(
                {
                    "kind": v["kind"],
                    "axis": v["axis"],
                    "part": part,
                    "anchor": v.get("anchor", "center"),
                    "value": values[f"v{j + 1}"],
                }
            )
    return cad.transform(original, changes)


def write(path, doc):
    path.write_text(
        json.dumps(doc, allow_nan=False, separators=(",", ":")) + "\n", encoding="utf-8"
    )


def preview(solids):
    result = []
    budget = 150000
    for shape in solids:
        pts, faces = shape.tessellate(0.08, 0.2)
        budget -= len(faces)
        if budget < 0:
            return None
        result.append(
            {
                "xyz": [round(x, 6) for p in pts for x in p.toTuple()],
                "indices": [x for f in faces for x in f],
            }
        )
    return result


def inspect(solids):
    return {"parts": cad.describe(solids), "preview": preview(solids)}


def run(source, study, destination, *, include_original=False):
    require(
        destination.is_dir() and not any(destination.iterdir()),
        "Choose an empty output directory",
    )
    # A CLI directory can change while a large search runs. Evaluate a private
    # copy and check it against the live files before releasing the result.
    study = copy.deepcopy(study)
    require(isinstance(study, dict), "Expected a study object")
    variants = study.get("variants", [{}])
    require(
        isinstance(variants, list) and 1 <= len(variants) <= 24, "Check variant count"
    )
    names = [f"{i}.step" for i in range(len(variants))]
    if "gauge" in study:
        names.append("gauge.step")
    with (
        tempfile.TemporaryDirectory(dir=destination) as tmp,
        tempfile.TemporaryDirectory() as frozen,
    ):
        folder = Path(tmp)
        snapshot = Path(frozen)
        for name in names:
            path = source / name
            require(path.is_file() and not path.is_symlink(), f"Expected {name}")
            shutil.copyfile(path, snapshot / name)
        report = _solve(snapshot, study, folder)
        if include_original:
            shutil.copyfile(snapshot / "0.step", folder / "original.step")
        study_manifest.record(snapshot, study, folder)
        study_manifest.verify(folder, source)
        for file in folder.iterdir():
            file.replace(destination / file.name)
        return report


def _pick(pending, remaining):
    """Try both ends, then bisect gaps in objective rank without assuming monotonicity."""
    if len(pending) <= remaining or pending[0] == 0:
        return pending[0]
    groups = []
    for _, items in itertools.groupby(
        enumerate(pending), lambda pair: pair[1] - pair[0]
    ):
        groups.append([item for _, item in items])
    widest = max(groups, key=len)
    return widest[len(widest) // 2]


def _solve(source, study, destination):
    original = cad.load(source / "0.step")
    initial = cad.describe(original)
    gauge_path = source / "gauge.step"
    gauges = cad.load(gauge_path) if gauge_path.is_file() else []
    validate(study, len(initial), len(gauges))
    rows = []
    cases = study["cases"]

    def rank(row):
        return (
            round(row[study["objective"]], 7),
            round(row["mass"], 7),
            round(row["change"], 7),
            row["index"],
        )

    base = {"index": -1, **metrics(initial, initial, study)}
    try:
        check_geometry(base, original, study, gauges)
    except (ValueError, RuntimeError, ArithmeticError) as e:
        base.update(status="error", issues=[str(e)[:320]])
    with tempfile.TemporaryDirectory() as work:
        if cases and not base["issues"]:
            try:
                base["fem"] = fem.check(original, cases, Path(work))
                base["issues"] = base["fem"]["violations"]
                base["status"] = "verified" if base["fem"]["passed"] else "rejected"
            except (ValueError, RuntimeError, ArithmeticError) as e:
                base.update(status="error", issues=[str(e)[:320]])
    for index, values in options(study):
        row = {"index": index, "values": values, "issues": []}
        rows.append(row)
        try:
            solids = build(source, original, study, index, values)
            row.update(metrics(cad.describe(solids), initial, study))
            check_geometry(row, solids, study, gauges)
        except (ValueError, RuntimeError, ArithmeticError) as e:
            row.update(status="error", issues=[str(e)[:320]])
    trials = 0
    best = None
    eligible = sorted([r for r in rows if r["status"] == "geometry"], key=rank)
    pending = list(range(len(eligible)))
    while pending:
        if cases and trials >= MAX_TRIALS:
            for i in pending:
                eligible[i]["status"] = "budget"
            break
        if not cases:
            index = pending[0]
        elif trials == 1 and not best and len(pending) > MAX_TRIALS - trials:
            index = pending[-1]
        else:
            index = _pick(pending, MAX_TRIALS - trials)
        pending.remove(index)
        row = eligible[index]
        try:
            with tempfile.TemporaryDirectory() as tmp:
                folder = Path(tmp)
                solids = build(source, original, study, row["index"], row["values"])
                cad.save(solids, folder)
                checked = cad.load(folder / "selected.step")
                check_geometry(row, checked, study, gauges)
                require(not row["issues"], "STEP round trip failed assembly checks")
                if cases:
                    trials += 1
                    row["trial"] = trials
                    target = folder / "fields"
                    target.mkdir()
                    result = fem.check(checked, cases, target)
                    row["fem"] = result
                    row["issues"] = result["violations"]
                    if not result["passed"]:
                        row["status"] = "rejected"
                        continue
                chosen = inspect(checked)
                chosen["distances"] = cad.evaluate(checked, study["rules"])["distances"]
                write(folder / "selected.json", chosen)
                files = [folder / f"selected.{ext}" for ext in ("json", "step", "stl")]
                files.extend(cad.save_bodies(checked, folder))
                if cases:
                    files.extend(
                        target / f"field-{i + 1}.json" for i in range(len(cases))
                    )
                require(
                    all(f.is_file() and f.stat().st_size > 0 for f in files),
                    "Missing verification artifact",
                )
                for path in files:
                    shutil.copyfile(path, destination / path.name)
                row["status"] = "verified"
                best = row
                # A higher-ranked feasible row is useful while seeking a better
                # one. The final artifacts always belong to the best verified row.
                pending = [i for i in pending if i < index]
        except (ValueError, RuntimeError, ArithmeticError) as e:
            row.update(status="error", issues=[str(e)[:320]])
    unknown = any(
        r["status"] in ("error", "budget")
        and (best is None or "mass" not in r or rank(r) < rank(best))
        for r in rows
    )
    status = (
        ("verified" if unknown else "minimum")
        if best
        else (
            "budget"
            if any(r["status"] == "budget" for r in rows)
            else "inconclusive"
            if unknown
            else "infeasible"
        )
    )
    report = {
        "schema": SCHEMA,
        "status": status,
        "objective": study["objective"],
        "baseline": base,
        "rows": rows,
        "selected": best,
        "trials": trials,
        "limits": LIMITS,
    }
    write(destination / "report.json", report)
    write(destination / "study.json", study)
    return report


def example(name, folder):
    def box(length, width, height, x, y, z):
        return cq.Workplane("XY").box(length, width, height).translate((x, y, z)).val()

    spec = {
        "schema": SCHEMA,
        "objective": "mass",
        "density": 1.24,
        "rules": {"clearance": 0, "pairs": []},
        "variables": [],
        "cases": [],
    }
    if name == "slide":
        # Contacts are intentional. The moving carriage clips the end stop at full travel.
        shapes = [
            box(80, 42, 3, 0, 0, 1.5),
            box(80, 5, 7, 0, -17, 6.5),
            box(80, 5, 7, 0, 17, 6.5),
            box(4, 28, 7, 34, 0, 6.5),
            box(16, 28, 6, -18, 0, 6.5),
            cq.Workplane("XY").circle(2).extrude(4).translate((-18, 0, 9.5)).val(),
        ]
        spec["objective"] = "change"
        spec["motion"] = [
            {"kind": "slide", "parts": [5, 6], "axis": "x", "travel": 43, "samples": 5}
        ]
        pairs = [
            {"a": a, "b": b, "min": 0, "max": 0}
            for a, b in [(1, 2), (1, 3), (1, 4), (5, 6)]
        ]
        pairs.extend({"a": i, "b": 5, "min": 0.4, "max": 0.6} for i in [2, 3])
        spec["rules"] = {"clearance": 0.4, "pairs": pairs, "envelope": [80, 42, 14]}
        spec["variables"] = [
            {"kind": "offset", "axis": "x", "parts": [4], "values": [0, 1, 1.5, 2]},
            {"kind": "size", "axis": "y", "parts": [5], "values": [27, 28, 29]},
        ]
    elif name == "bonded":
        section = (
            cq.Workplane("XY").box(30, 20, 6).faces(">Z").workplane().hole(5).val()
        )
        shapes = [section.translate((-15, 0, 0)), section.translate((15, 0, 0))]
        case = {
            "parts": [1, 2],
            "fixed": "-x",
            "loaded": "+x",
            "force": [0, 0, -50],
            "young": 2400,
            "poisson": 0.33,
            "size": 4,
            "maxStress": 25,
            "maxDeflection": 1.1,
        }
        spec["variables"] = [
            {"kind": "size", "axis": "z", "parts": [1, 2], "values": [6, 8, 10, 12, 14]}
        ]
        spec["rules"]["pairs"] = [{"a": 1, "b": 2, "min": 0, "max": 0}]
        spec["cases"] = [case, {**case, "force": [0, 35, 0]}]
    else:
        raise ValueError("Invalid example")
    cq.Compound.makeCompound(shapes).exportStep(str(folder / "0.step"))
    return spec


def unique(items):
    result = dict(items)
    require(len(items) == len(result), "Duplicate field")
    return result


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument(
        "input",
        type=Path,
        help="STEP file or folder containing 0.step and optional numbered variants",
    )
    parser.add_argument("output", type=Path, help="Empty output folder")
    parser.add_argument("--inspect", action="store_true")
    parser.add_argument("--study", type=Path)
    parser.add_argument(
        "--gauge", type=Path, help="Reference STEP for a single-file study or example"
    )
    parser.add_argument("--example", choices=["slide", "bonded"])
    args = parser.parse_args()
    require(
        args.output.is_dir() and not any(args.output.iterdir()),
        "Choose an empty output folder",
    )
    with tempfile.TemporaryDirectory() as work:
        source = Path(work)
        preset = None
        if args.example:
            preset = example(args.example, source)
        elif args.input.is_file():
            shutil.copyfile(args.input, source / "0.step")
        else:
            source = args.input
        if args.gauge:
            require(
                not args.inspect and (args.example or args.input.is_file()),
                "For a folder study, put gauge.step alongside 0.step",
            )
            shutil.copyfile(args.gauge, source / "gauge.step")
        if args.inspect:
            info = inspect(cad.load(source / "0.step"))
            if preset:
                info["preset"] = preset
            write(args.output / "inspection.json", info)
        else:
            study = (
                json.loads(
                    args.study.read_text(encoding="utf-8"), object_pairs_hook=unique
                )
                if args.study
                else preset
            )
            require(study is not None, "Specify --study or --example")
            run(source, study, args.output, include_original=bool(args.example))
        if args.example and args.inspect:
            shutil.copyfile(source / "0.step", args.output / "original.step")


if __name__ == "__main__":
    try:
        main()
    except ValueError as exc:
        raise SystemExit(f"Study error: {exc}") from exc
