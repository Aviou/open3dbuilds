# STEP geometry and assembly checks

The [geometry module](../scripts/opt_geometry.py) works with the
[local CadQuery environment](../ENGINEERING.md). It uses OpenCascade
solids in millimetres. It accepts 1–32 closed solids, including nested
compound instances. Individual sheets and wireframes cannot define the
material volume. An invalid solid or a failed operation stops that check.

## Part identity and edits

Inspect the STEP before choosing variables. Part 1 is the first solid
encountered as the importer traverses the roots and nested components.
Part numbers belong to that STEP file. A new exporter or a reordered model
can change them. Confirm the preview and body assignments again after an
input change. The output preserves separate solids. It does not reconstruct
a feature tree, names, assembly joints or material assignments.

Each axis uses the world coordinate system. A size is an absolute extent
along that axis. Its anchor holds the original minimum, midpoint or maximum
of the bounding box fixed during resizing. Offsets translate the result in
millimetres after all sizes have been applied. Candidates start from the
original solids. The order of the edits in a candidate makes no difference.

For example, consider a plate extending from −30 to +30 mm in X. Resizing
it to 90 mm with the minimum held fixed produces an X range of −30 to +60.
A further offset of +2 mm gives −28 to +62. A bore originally at X = 6
moves to X = 26. The X radius grows by 50% and the Y radius stays fixed.
Move a separate pin by +20 mm to follow this bore. The example uses the
Python geometry module directly from the checkout root.

    python - <<'PY'
    import sys
    from pathlib import Path
    sys.path.insert(0, "scripts")
    import opt_geometry as cad
    parts = cad.load(Path("plate-and-pin.step"))
    print(cad.describe(parts))
    result = cad.transform(parts, [
        {"part": 1, "kind": "size", "axis": "x", "value": 90, "anchor": "min"},
        {"part": 1, "kind": "offset", "axis": "x", "value": 2},
        {"part": 2, "kind": "offset", "axis": "x", "value": 20},
    ])
    print(cad.evaluate(result, {
        "clearance": 2,
        "envelope": [90, 40, 22],
        "pairs": [{"a": 1, "b": 2, "min": 1, "max": 1}],
    }))
    PY

Nonuniform edits can turn circular bores into ellipses and analytic faces
into splines. They also change wall thickness, threads, tolerances and
other internal geometry. Use native model parameters when a feature must
keep its original diameter. Verify mating dimensions independently.

## Geometry checks

- Each solid must be valid, bounded, closed and have positive volume.
  Adaptive integration measures volume, including transformed spline
  faces. An edit must preserve the predicted bounds and scale volume
  by the product of its three axis scale factors.
- The envelope limits the three overall spans. It does not set a fixed
  location or a machine origin.
- Every pair gets a minimum distance in mm. For intersecting bounds,
  OpenCascade computes the common solid volume in mm³. This distinguishes
  a pin inside a clearance hole from interference. Positive measured
  overlap fails even if the pair permits contact. Containment also fails.
- A pair rule replaces the default minimum for that pair. A maximum
  constrains its nearest separation. Minimum and maximum both zero
  permit touching. They cannot establish a bond, face alignment, a
  correct fit, or a required contact area.
- The numerical comparison allowance for clearances and envelope dimensions
  is 0.000001 mm. A gap at or below this allowance cannot satisfy a positive
  minimum. A very thin unresolved overlap can stop verification. The CAD
  kernel has finite precision and can miss sub-tolerance detail. Choose
  functional margins large enough for the source geometry and process.
- Before returning STEP and STL, the exporter reloads the STEP and checks
  solid count, bounds, volume and centroid by index. The STL is a tessellated
  assembly preview in its assembled pose. Touching parts can have coincident
  faces. Use STEP for analysis and separate components for manufacturing.

## Reproduce

    OPENBLAS_NUM_THREADS=1 python scripts/opt-geometry-test.py

The regressions generate all fixtures locally. They include the off-centre
plate, pin and a third solid, a sphere transformed into an ellipsoid,
zero-gap and overlapping boxes, complete containment, declared metre
units, output ordering, invalid rules and mixed surface/solid input.
