# Static tipping reserve

The [support check](../scripts/opt_stability.py) measures stability at
rest under gravity along world −Z. It assumes a rigid assembly on a level
surface. Enter a minimum reserve in millimetres. Attached payloads use
grams and XYZ world coordinates in millimetres. For example, a 10 g
payload hangs at X = 24 mm, Y = 0 mm and Z = 1 mm in this study.

```json
{
  "margin": 2,
  "loads": [
    {"mass": 10, "point": [24, 0, 1]}
  ]
}
```

Use an empty loads array to consider the solids alone. A payload adds
weight to the tipping check only. Keep its world position fixed across
variants and exclude masses already present in the model. The check
accepts up to 32 positive payloads of at most 10⁹ g each, coordinates
within ±10,000 mm and a margin from 0 to 10,000 mm.

## What the margin means

1. Integrate volume and centroid for each solid in the rest pose. Multiply
   volume in mm³ by density in g/cm³ and divide by 1000 to obtain grams.
   Combine the solids and payloads using their mass-weighted centre.
2. Locate downward-facing planar faces at the lowest Z. The support
   polygon is the XY convex hull of points on their actual outer edges.
   An overhang above the ground adds mass and provides no extra support.
   A lifted foot cannot enlarge the polygon. A line or point as the only
   contact is unsupported.
3. Project the combined centre onto XY. The shortest distance to the
   polygon boundary is positive inside and negative outside. The result
   passes only with a strictly interior projection and at least the
   requested margin. A projection within 10⁻⁸ mm of the edge fails even
   with a requested reserve of zero.

Results include the signed margin in mm, XYZ centre, ground height,
combined mass in grams and the ordered XY polygon vertices. The geometry
check rejects overlapping solids. All bodies must belong to one connected
group with measured contact gaps at most 10⁻⁸ mm. A floating mass or a
separate object lying nearby cannot serve as a counterweight. Use a point
load for a known attached payload whose geometry is absent.

## Example and checks

A short 20 × 40 × 5 mm base supports a 60 × 40 × 2 mm top. Both parts
are centred on the Z axis and have density 1 g/cm³. With no payload the
reserve is 10 mm. With the 10 g load above, the projected X coordinate
moves to 240 / 18.8 = 12.77 mm, outside the base by 2.77 mm. Widening
the base to 40 mm increases its mass to 8 g and moves the projection
to 240 / 22.8 = 10.53 mm. The reserve becomes 9.47 mm.

Run from the checkout root with the [local CAD environment](../ENGINEERING.md).

    OPENBLAS_NUM_THREADS=1 python scripts/opt-stability-test.py

The regressions include the example before and after a STEP round trip,
different densities, separate feet joined by a top, a lifted foot,
a rotated base, annular and spline contacts, a neutral edge, unsupported
contacts, interference, disconnected bodies and invalid inputs.

## Limits

Curved edges use 128 samples per edge. A support polygon with over 256
vertices is reduced to an inscribed polygon. These approximations can
underestimate reserve. Contact heights must agree within 10⁻⁸ mm and the
CAD kernel has finite precision. Very small gaps may be indistinguishable
from contact. The calculation assumes touching parts are rigidly attached
and cannot slide or flex. It does not establish joint strength, friction,
support capacity, resistance to impacts or tipping during motion. Verify
the assembly and support conditions independently.
