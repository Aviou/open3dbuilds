"""Measure a sampled straight insertion of a separate STEP gauge in world mm."""

import opt_geometry as cad


def _vector(v):
    return (
        isinstance(v, list)
        and len(v) == 3
        and all(type(x) in (int, float) and -10000 <= x <= 10000 for x in v)
    )


def validate(spec):
    if not isinstance(spec, dict) or set(spec) != {
        "clearance",
        "start",
        "travel",
        "samples",
    }:
        raise ValueError("Gauge needs clearance, start, travel and samples")
    gap = spec["clearance"]
    if type(gap) not in (int, float) or not 0 <= gap <= 10000:
        raise ValueError("Gauge clearance must be between 0 and 10000 mm")
    if not _vector(spec["start"]) or not _vector(spec["travel"]):
        raise ValueError("Use XYZ offsets and travel within ±10000 mm")
    count = spec["samples"]
    if type(count) is not int or not 1 <= count <= 21:
        raise ValueError("Choose 1–21 insertion samples")
    if any(spec["travel"]) and count < 2:
        raise ValueError("Nonzero travel needs at least two samples")
    return spec


@cad._checked
def evaluate(solids, gauges, spec):
    """Return one worst cross-group pair, with one-based body and sample indices."""
    validate(spec)
    design = cad.describe(solids)
    reference = cad.describe(gauges)
    count = spec["samples"]
    required = spec["clearance"]
    worst = None
    for sample in range(1, count + 1):
        fraction = (sample - 1) / max(1, count - 1)
        offset = [
            start + fraction * travel
            for start, travel in zip(spec["start"], spec["travel"])
        ]
        for gauge, original in zip(gauges, reference):
            # Start from the reference pose on every sample. Reuse its extents
            # because a rigid translation changes both bounds by the same amount.
            moved = gauge.translate(tuple(offset)) if any(offset) else gauge
            bounds = {
                key: [v + delta for v, delta in zip(original[key], offset)]
                for key in ("min", "max")
            }
            for solid, info in zip(solids, design):
                try:
                    gap, overlap = cad._measure(solid, moved, info, bounds)
                except Exception as exc:
                    raise ValueError(
                        f"Cannot measure sample {sample}, part {info['id']}, gauge {original['id']}"
                    ) from exc
                # Both contact and interference can return zero distance.
                # Prefer actual intersection and then the largest common volume.
                if worst is None or (gap, -overlap) < (worst["gap"], -worst["overlap"]):
                    worst = {
                        "gap": gap,
                        "overlap": overlap,
                        "sample": sample,
                        "part": info["id"],
                        "gauge": original["id"],
                        "offset": offset,
                    }
    if worst is None:
        raise ValueError("Expected at least one design and gauge body")
    label = f"Sample {worst['sample']}/{count}, part {worst['part']}, gauge {worst['gauge']}"
    gap = worst["gap"]
    problems = []
    if worst["overlap"] > 0:
        problems.append(f"{label} overlap by {worst['overlap']:.6g} mm³")
    elif (required > 0 and gap <= cad.TOL) or gap + cad.TOL < required:
        problems.append(
            f"{label} gap {gap:.6g} mm below required clearance {required:g} mm"
        )
    return {**worst, "passed": not problems, "violations": problems}
