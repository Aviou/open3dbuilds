# Fit gauge and straight insertion

Use a separate STEP file for a mating part, an inspection gauge or a
keep-out volume. In the [design search](../scripts/design_search.py)
input directory, supply `gauge.step` and add a `gauge` entry to the study.

```json
{
  "gauge": {
    "clearance": 0.1,
    "start": [0, 0, -8],
    "travel": [0, 0, 16],
    "samples": 5
  }
}
```

All lengths are in millimetres. Keep both STEP files in the same world
coordinate system. Every solid in the reference moves together. The
design remains at rest. The first offset is relative to the reference
file's original placement. Travel adds to that starting offset. The
example checks Z offsets of −8, −4, 0, +4 and +8 mm. To check a single
placement, set travel to zero and samples to 1.

The [gauge module](../scripts/opt_gauge.py) compares every reference
solid against every design solid at each requested position. It ignores
internal pairs within each group. The design has separate assembly
checks. Reference bodies do not contribute mass or support.

The report gives the minimum distance in mm and the one-based sample,
design part and reference solid for the worst pair. It includes the
world offset at that sample and the common volume in mm³. For equal
distances, larger common volume takes precedence. Positive measured
interference always fails. A zero clearance permits contact. A positive
clearance rejects contact, including gaps at or below 0.000001 mm. The
comparison allowance above this range is 0.000001 mm. Inspect critical
tolerances independently.

Each file can contain 1–32 closed solids. The clearance range is 0 to
10,000 mm. Each start and travel component must be within ±10,000 mm.
A moving path requires 2–21 evenly spaced samples including both ends.
The overall design search may further limit combinations to stay within
its geometry budget.

**Sampling can miss a collision between positions.** Inspect narrow
features with additional samples or shorter paths. There is no continuous
swept-volume check, rotation, deformation, contact force or simulation of
the design's own motion in this check. A successful result only describes
the tested placements.

## Regression

Use the [local CAD environment](../ENGINEERING.md) and run from the root.

    OPENBLAS_NUM_THREADS=1 python scripts/opt-gauge-test.py

A pin with radius 4 mm has 0.1 mm of radial clearance in a 4.1 mm bore.
Moving the pin 0.02 mm off-axis reduces clearance to 0.08 mm and fails the
example constraint. A 4.3 mm pin intersects the ring even when the requested
clearance is zero. Another fixture passes at both ends of a path but
collides at the midpoint. The suite also checks touch, rigid translation
of multiple bodies, one-based indices, kernel errors and invalid inputs.
