"""Minimum-mass rectangular cantilever on a bounded thickness grid.

The analytical screen is pure Python so model benchmarks need no native CAD.
The final checks use the pinned, quadratic, 3-D elasticity solver on exported STEP.
"""

import argparse
import json
import math
import shutil
import sys
import tempfile
from decimal import Decimal
from pathlib import Path

SCHEMA = "open3d/cantilever@1"
BOUNDS = {
    "length": (20, 300),
    "width": (5, 100),
    "thickness": (2, 80),
    "minThickness": (2, 80),
    "maxThickness": (2, 80),
    "step": (0.1, 10),
    "force": (0.1, 10000),
    "young": (100, 300000),
    "poisson": (0, 0.48),
    "density": (0.1, 25),
    "maxStress": (0.01, 2000),
    "maxDeflection": (0.001, 100),
}
MAX_TRIALS = 6
LIMITS = [
    "Rectangular solid fixed on -X. Total downward force uniformly distributed on +X.",
    "Nominal Euler-Bernoulli bending screen. Ignores shear deformation and self-weight.",
    "Isotropic linear elasticity. No impact, fatigue, creep, joints or print anisotropy.",
    "Peak von Mises stress sampled at tetrahedron centroids. Clamp edges are mesh sensitive.",
    "Two meshes check displacement consistency. Peak stress convergence is not established.",
    "Review the loads, allowables and mesh independently before use.",
]


def _index(doc, t):
    if (
        type(t) not in (int, float)
        or not doc["minThickness"] <= t <= doc["maxThickness"]
    ):
        raise ValueError("Thickness outside requested bounds")
    k = (t - doc["minThickness"]) / doc["step"]
    if abs(k - round(k)) > 1e-8:
        raise ValueError("Thickness must be on the requested grid")
    return round(k)


def validate(doc):
    if (
        not isinstance(doc, dict)
        or doc.get("schema") != SCHEMA
        or set(doc) != set(BOUNDS) | {"schema"}
    ):
        raise ValueError("Expected the complete open3d/cantilever@1 document")
    for key, (low, high) in BOUNDS.items():
        value = doc[key]
        if type(value) not in (int, float) or not low <= value <= high:
            raise ValueError(f"{key} must be between {low} and {high}")
    if _index(doc, doc["maxThickness"]) > 200:
        raise ValueError("Use a grid with at most 201 candidates")
    _index(doc, doc["thickness"])
    return doc


def grid(doc):
    n = _index(doc, doc["maxThickness"])
    start = Decimal(str(doc["minThickness"]))
    step = Decimal(str(doc["step"]))
    return [float(start + k * step) for k in range(n)] + [doc["maxThickness"]]


def screen(doc, thickness):
    length, width, force = doc["length"], doc["width"], doc["force"]
    stress = 6 * force * length / (width * thickness**2)
    deflection = 4 * force * length**3 / (doc["young"] * width * thickness**3)
    return {
        "thickness": thickness,
        "mass": length * width * thickness * doc["density"] / 1000,
        "stress": stress,
        "deflection": deflection,
        "analyticalPass": stress <= doc["maxStress"]
        and deflection <= doc["maxDeflection"],
        "checks": [],
    }


def _trial(doc, row, folder):
    import cadquery as cq

    vendor = str(
        Path(__file__).resolve().parents[1]
        / "vendor/cadquery/skills/open3dbuilds/scripts"
    )
    if vendor not in sys.path:
        sys.path.insert(0, vendor)
    from open3dbuilds.stress import solve

    dims = doc["length"], doc["width"], row["thickness"]
    volume = math.prod(dims)
    # Bound mesh cost and avoid accepting a mesh with an oversized minimum axis.
    fine = max((volume / 350) ** (1 / 3), min(dims[0] / 15, min(dims[1:]) / 3))
    if fine > min(dims) / 2:
        raise ValueError("Aspect ratio exceeds the mesh budget")
    step = folder / "selected.step"
    cq.Workplane("XY").box(*dims).val().exportStep(str(step))
    parts = cq.importers.importStep(str(step)).solids().vals()
    if (
        len(parts) != 1
        or not parts[0].isValid()
        or not math.isclose(parts[0].Volume(), volume, rel_tol=1e-7)
    ):
        raise ValueError("Invalid STEP solid")
    shape = parts[0]
    for size in (1.45 * fine, fine):
        case = {
            "fixed": "-x",
            "loaded": "+x",
            "force": [0, 0, -doc["force"]],
            "young": doc["young"],
            "poisson": doc["poisson"],
            "size": size,
        }
        result, surface = solve(step, case, volume)
        peak, motion = result["peak"], result["displacement"]
        if not (
            math.isfinite(peak) and math.isfinite(motion) and peak > 0 and motion > 0
        ):
            raise ValueError("Invalid solver output")
        passed = peak <= doc["maxStress"] and motion <= doc["maxDeflection"]
        row["checks"].append(
            {
                "size": size,
                "elements": result["elements"],
                "peak": peak,
                "displacement": motion,
                "passed": passed,
            }
        )
        if not passed:
            return False
    coarse, refined = row["checks"]
    if (
        refined["elements"] <= coarse["elements"]
        or abs(motion - coarse["displacement"]) > 0.05 * motion
    ):
        raise ValueError("Refinement did not confirm displacement within 5%")
    if not shape.exportStl(str(folder / "selected.stl")):
        raise ValueError("STL export failed")
    field = {
        "vertices": surface["vertices"].tolist(),
        "triangles": surface["faces"].tolist(),
        "stress": surface["stress"].tolist(),
        "motion": surface["disp"].tolist(),
        "reaction": result["reaction"],
        "peak": peak,
        "displacement": motion,
        "elements": result["elements"],
    }
    _save(folder / "field.json", field)
    _save(folder / "design.json", {**doc, "thickness": row["thickness"]})
    return True


def _save(path, value):
    path.write_text(
        json.dumps(value, allow_nan=False, separators=(",", ":")) + "\n",
        encoding="utf-8",
    )


def optimize(doc, output, suggestion=None):
    validate(doc)
    rows = [screen(doc, t) for t in grid(doc)]
    baseline = rows[_index(doc, doc["thickness"])]
    proposed = rows[_index(doc, suggestion)] if suggestion is not None else None
    if not output.is_dir() or any(output.iterdir()):
        raise ValueError("Choose an existing, empty output directory")
    report = {
        "status": "infeasible",
        "reason": "No grid candidate passed both the nominal and numerical checks.",
        "limits": LIMITS,
        "input": doc,
        "candidates": rows,
        "baseline": baseline,
        "suggestion": proposed,
        "selected": None,
    }
    # A model proposal never changes the constraints or skips a lighter candidate.
    eligible = [row for row in rows if row["analyticalPass"]]
    with tempfile.TemporaryDirectory() as work:
        folder = Path(work)
        for row in eligible[:MAX_TRIALS]:
            try:
                accepted = _trial(doc, row, folder)
            except (ValueError, RuntimeError, ArithmeticError) as err:
                report.update(
                    status="inconclusive",
                    reason=f"Numerical or geometry check stopped: {err}",
                )
                break
            if accepted:
                for name in (
                    "design.json",
                    "selected.step",
                    "selected.stl",
                    "field.json",
                ):
                    shutil.copyfile(folder / name, output / name)
                report.update(
                    status="passed",
                    selected=row,
                    reason="Lightest grid candidate passing the analytical and two-mesh checks.",
                )
                break
        else:
            if len(eligible) > MAX_TRIALS:
                report.update(
                    status="budget",
                    reason="Six trials exhausted. Heavier candidates remain untested.",
                )
    _save(output / "report.json", report)
    return report


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("input", type=Path)
    parser.add_argument("output", type=Path)
    parser.add_argument("--suggest", type=float)
    args = parser.parse_args()
    try:
        optimize(
            json.loads(args.input.read_text(encoding="utf-8")),
            args.output,
            args.suggest,
        )
    except ValueError as exc:
        parser.error(str(exc))
