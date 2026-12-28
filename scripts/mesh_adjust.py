"""Bounded mesh correction. Never changes the solid, loads or constraints."""

import math
import sys
from pathlib import Path

import numpy as np

sys.path.insert(
    0,
    str(
        Path(__file__).resolve().parents[1]
        / "vendor/cadquery/skills/open3dbuilds/scripts"
    ),
)
from open3dbuilds.stress import tetrahedra


def adjust(path, volume, requested, generate=tetrahedra):
    if not (0.2 <= requested <= 100 and math.isfinite(volume) and volume > 0):
        raise ValueError("Invalid mesh inputs")
    size = requested
    attempts = []
    for _ in range(5):
        row = {"size": size}
        attempts.append(row)
        candidate = size
        if volume / size**3 > 3000:
            row["issue"] = "volume budget"
            candidate = (volume / 600) ** (1 / 3)
        else:
            points, cells = generate(path, size)
            row["elements"] = len(cells)
            if len(cells) > 20000:
                row["issue"] = "element budget"
                candidate = size * max(1.25, (len(cells) / 10000) ** (1 / 3))
            elif len(cells) < 2:
                row["issue"] = "too few elements"
                candidate = size * 0.65
            else:
                tet = points[cells]
                measured = float(
                    np.abs(np.linalg.det(tet[:, 1:] - tet[:, :1])).sum() / 6
                )
                row["volumeError"] = abs(measured / volume - 1)
                if row["volumeError"] <= 0.04:
                    return {
                        "requested": requested,
                        "effective": size,
                        "attempts": attempts,
                    }
                row["issue"] = "volume deviation"
                candidate = size * 0.65
        size = round(max(0.2, min(100.0, candidate)), 6)
        if any(abs(size - r["size"]) < 1e-6 for r in attempts):
            break
    raise ValueError(
        "Mesh correction exhausted. Review the selected solid and mesh size."
    )


if __name__ == "__main__":
    import json
    from tempfile import TemporaryDirectory
    from open3dbuilds.design import Design
    from open3dbuilds.pipeline import saved_settings
    from open3dbuilds.imports import read_shapes

    project, key, size = sys.argv[1:]
    src = next((Path(project) / "inputs").glob("original.*"))
    if src.suffix.lower() not in (".step", ".stp"):
        sys.exit("Auto mesh requires STEP")
    root = Path(project)
    settings = saved_settings(root)
    design = Design(root, settings)
    scale = settings.get("params", {}).get("scale", 1.0)
    for i, solid in enumerate(read_shapes(src, scale=scale), 1):
        design.part(f"part{i:03d}", solid, material="PLA", density=1.24)
    design.apply_sketches()
    if key not in design.parts:
        sys.exit("Unknown study part")
    shape = design.parts[key].shape
    with TemporaryDirectory() as work:
        part = Path(work) / "solid.step"
        shape.exportStep(str(part))
        plan = adjust(part, shape.Volume(), float(size))
    print(json.dumps(plan, allow_nan=False))
