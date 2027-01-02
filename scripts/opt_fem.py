"""Static screening of STEP candidates under independent required load cases."""

import json
import math
import sys
import tempfile
from pathlib import Path

_BOUNDS = {
    "young": (1, 1_000_000),
    "poisson": (0, 0.48),
    "size": (0.2, 100),
    "maxStress": (0.001, 10_000),
    "maxDeflection": (1e-6, 1000),
}
_SIDES = ("-x", "+x", "-y", "+y", "-z", "+z")
_KEYS = set(_BOUNDS) | {"parts", "fixed", "loaded", "force"}


def _number(value, low, high):
    return type(value) in (float, int) and low <= value <= high


def _vector(value):
    return (
        isinstance(value, list)
        and len(value) == 3
        and all(_number(x, -1e6, 1e6) for x in value)
    )


def _selector(value):
    if isinstance(value, str):
        return value in _SIDES
    if not isinstance(value, list) or len(value) != 3:
        return False
    side, lo, hi = value
    if side not in _SIDES or not _vector(lo) or not _vector(hi):
        return False
    # Zero extent is meaningful only along the normal of a planar patch.
    return all(
        a < b or (axis == side[1] and a == b) for axis, a, b in zip("xyz", lo, hi)
    )


def validate(cases, count):
    """Validate all inputs before running geometry code. [] means no FEM requested."""
    if type(count) is not int or not 1 <= count <= 32:
        raise ValueError("Expected 1–32 solids")
    if not isinstance(cases, list) or len(cases) > 4:
        raise ValueError("Specify a list of at most four load cases")
    for i, case in enumerate(cases, 1):
        if not isinstance(case, dict) or set(case) != _KEYS:
            raise ValueError(f"Load {i}: expected a complete load case")
        ids = case["parts"]
        if (
            not isinstance(ids, list)
            or not 1 <= len(ids) <= count
            or not all(type(k) is int and 1 <= k <= count for k in ids)
            or len(set(ids)) != len(ids)
        ):
            raise ValueError(f"Load {i}: select distinct 1-based solid IDs")
        for key, (low, high) in _BOUNDS.items():
            if not _number(case[key], low, high):
                raise ValueError(f"Load {i}: {key} must be between {low} and {high}")
        if not _vector(case["force"]) or not 0.001 <= math.hypot(*case["force"]) <= 1e6:
            raise ValueError(f"Load {i}: use a force vector of 0.001–1000000 N")
        if (
            not _selector(case["fixed"])
            or not _selector(case["loaded"])
            or case["fixed"] == case["loaded"]
        ):
            raise ValueError(f"Load {i}: choose distinct fixed and loaded patches")
    return cases


def _domain(solids, ids, path):
    """The bonded model is a separate copy. Preserve the assembly and its interfaces."""
    parts = [solids[k - 1].copy() for k in ids]
    if any(p.ShapeType() != "Solid" or not p.isValid() for p in parts):
        raise ValueError("Invalid selected solid")
    # Non-uniform scaling turns cylinders into spline surfaces. Fixed-order
    # volume quadrature can mistake its integration error for an overlap.
    volumes = [p.Volume(1e-12) for p in parts]
    if not all(math.isfinite(v) and v > 0 for v in volumes):
        raise ValueError("Expected finite positive solid volumes")
    body, volume = parts[0], volumes[0]
    if len(parts) > 1:
        joined = body.fuse(*parts[1:]).clean()
        domains = joined.Solids()
        if len(domains) != 1 or not joined.isValid():
            raise ValueError("Bonding requires a connected union with shared faces")
        body = domains[0]
        volume = body.Volume(1e-12)
        if not math.isclose(volume, math.fsum(volumes), rel_tol=1e-8, abs_tol=1e-7):
            raise ValueError("Bonded parts overlap or the union changed their volume")
    body.exportStep(str(path))
    return path, volume, body.Area()


def _solve(path, case, volume):
    vendor = str(
        Path(__file__).resolve().parents[1]
        / "vendor/cadquery/skills/open3dbuilds/scripts"
    )
    if vendor not in sys.path:
        sys.path.insert(0, vendor)
    from open3dbuilds.stress import solve

    return solve(path, case, volume)


def _screen(domain, case, field):
    path, volume, area = domain
    h = case["size"]
    if volume / h**3 > 1200 or not 0 < area / h**2 <= 2500:
        raise ValueError("Load mesh exceeds the budget. Increase target size")
    inputs = {k: case[k] for k in ("fixed", "loaded", "force", "young", "poisson")}
    checks = []
    summary = {"parts": case["parts"], "checks": checks}
    for size in (1.45 * h, h):
        result, surface = _solve(path, {**inputs, "size": size}, volume)
        if not all(
            0 < result[k] < math.inf for k in ("peak", "displacement", "area")
        ) or not all(math.isfinite(v) for v in result["reaction"]):
            raise ValueError("Invalid elasticity result")
        row = {
            k: result[k]
            for k in (
                "size",
                "elements",
                "peak",
                "displacement",
                "reaction",
                "area",
                "volumeError",
            )
        }
        limits = []
        if row["peak"] > case["maxStress"]:
            limits.append("stress")
        if row["displacement"] > case["maxDeflection"]:
            limits.append("displacement")
        row["passed"] = not limits
        checks.append(row)
        if limits:
            return summary, " and ".join(limits) + " limit exceeded"

    coarse, fine = checks
    if fine["elements"] <= coarse["elements"]:
        raise ValueError("Refinement did not increase the element count")
    relative = abs(coarse["displacement"] / fine["displacement"] - 1)
    if relative > 0.05:
        raise ValueError("Displacement changed by more than 5% on refinement")
    if abs(coarse["area"] / fine["area"] - 1) > 0.1:
        raise ValueError("Loaded area changed by more than 10% on refinement")
    summary["relativeDisplacementChange"] = relative
    data = {
        "vertices": surface["vertices"].tolist(),
        "triangles": surface["faces"].tolist(),
        "stress": surface["stress"].tolist(),
        "motion": surface["disp"].tolist(),
        **{k: fine[k] for k in ("reaction", "peak", "displacement", "elements")},
    }
    field.write_text(
        json.dumps(data, allow_nan=False, separators=(",", ":")), encoding="utf-8"
    )
    return summary, None


def check(solids, cases, folder):
    """Screen every case. Numerical failures are inconclusive, never a feasible design."""
    validate(cases, len(solids))
    if not cases:
        raise ValueError("A structural check needs at least one load case")
    if not folder.is_dir() or any(folder.iterdir()):
        raise ValueError("Use an existing empty field directory")

    rows, violations = [], []
    domains = {}
    with tempfile.TemporaryDirectory(dir=folder) as temp:
        work = Path(temp)
        for i, case in enumerate(cases, 1):
            ids = tuple(sorted(case["parts"]))
            try:
                if ids not in domains:
                    domains[ids] = _domain(solids, ids, work / f"load-{i}.step")
                row, problem = _screen(domains[ids], case, work / f"field-{i}.json")
            except ValueError as exc:
                raise ValueError(f"Load {i}: {exc}") from exc
            except Exception as exc:
                # The native Gmsh binding can raise a plain Exception.
                raise ValueError(
                    f"Load {i}: geometry or numerical check failed"
                ) from exc
            rows.append(row)
            if problem:
                violations.append(f"Load {i}: {problem}")
        # Never leave results of an earlier case if a later solver failed.
        for path in work.glob("field-*.json"):
            path.rename(folder / path.name)
    return {"passed": not violations, "violations": violations, "cases": rows}
