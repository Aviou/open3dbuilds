# Required load cases for STEP optimization

Each case checks a selected part or a perfectly bonded group at its
candidate position. The optimizer accepts a structural candidate only
when every case passes. An empty case list requests geometry checks
alone and provides no evidence about strength.

## Define the load path

The `cases` array takes up to four independent scenarios. The following
example checks an ideal bonded pair under an axial load and a separate
transverse load. The two forces do not act simultaneously.

```json
[
  {
    "parts": [1, 2],
    "fixed": "-x",
    "loaded": "+x",
    "force": [48, 0, 0],
    "young": 2400,
    "poisson": 0,
    "size": 3,
    "maxStress": 5,
    "maxDeflection": 0.1
  },
  {
    "parts": [1, 2],
    "fixed": "-x",
    "loaded": "+x",
    "force": [0, 0, -8],
    "young": 2400,
    "poisson": 0,
    "size": 3,
    "maxStress": 5,
    "maxDeflection": 1
  }
]
```

- Use distinct, one-based STEP solid IDs. An isolated part receives no
  support from bodies outside the selection. For a group, the solver
  fuses copies into one continuous solid with the same material
  throughout. Interfaces must share faces. Gaps, contact at just a line
  or point, and overlaps invalidate the bonded model. The saved assembly
  keeps its original separate solids.
- `fixed` constrains translation in all directions. `loaded` receives
  the total XYZ force in newtons, distributed over the selected area.
  Choose `-x`, `+x`, `-y`, `+y`, `-z` or `+z` for the outermost planar
  faces of the selected domain. A curved extremum can lack a usable face.
- To select part of a face, use for example
  `["+x", [39.9, 0, 0], [40.1, 8, 8]]`. The two points bound a box
  in assembly coordinates in mm. Only surface triangles with centroids
  inside the box are selected. Its coordinates stay fixed as the design
  changes. Check whether each candidate still loads the intended region.
- Enter `young` and `maxStress` in MPa. Use mm for `size` and
  `maxDeflection`. Set limits using independently verified material
  data and load assumptions. The examples use synthetic test values.

## Interpret the results

Each case reports solid IDs and mesh results including loaded area in
mm², reaction in N, peak centroid von Mises stress in MPa, maximum
displacement in mm and a volume discrepancy fraction. For each passing
case the solver produces `field-1.json`, `field-2.json` and so on by
one-based case index, using the refined mesh. Stress values correspond
to surface triangles. Displacement vectors correspond to vertices.

The pinned [linear elasticity solver](../vendor/cadquery/skills/open3dbuilds/scripts/open3dbuilds/stress.py)
uses quadratic tetrahedra. It compares mesh and CAD volumes within 4%
and checks total force balance. The first mesh targets 1.45 times the
specified size. Exceeding either limit stops that case early. Other cases
still run. A passing case also needs a second mesh at the specified size,
more elements, a maximum displacement change of at most 5% and loaded
area change of at most 10% relative to the finer mesh. A missing patch,
solver failure or failed refinement makes the check inconclusive.

Limits protect local workstation resources. The fine target size
`h` must be 0.2–100 mm. The domain must have volume divided by
`h³` at most 1,200 and surface area divided by `h²` at most 2,500.
The backend also caps each mesh at 20,000 tetrahedra and 85,000
degrees of freedom. Geometry complexity and small features can still
make a solve impractical. Review the mesh against the smallest features
and thin walls before interpreting results.

This screening assumes static, isotropic, small-strain elasticity.
The checks do not establish stress convergence, particularly near
sharp corners or clamps. They omit adhesive strength, fastener preload,
slip, joint motion, friction, contact, nonlinear response, fatigue, creep,
impact and print anisotropy. A passing result cannot certify physical
load capacity.

## Regression

Initialize the submodule and install the [CAD and study dependencies](../ENGINEERING.md).
From the repository root in that Python environment run

    OPENBLAS_NUM_THREADS=1 OMP_NUM_THREADS=1 python scripts/opt-fem-test.py -v

The bonded bar test joins two 20 × 12 × 8 mm blocks end to end. At 48 N,
with zero Poisson ratio and a 2,400 MPa modulus, both meshes reproduce
0.5 MPa and 0.008333 mm displacement. The single-block check uses
half the load and half the length. The three-component test includes a
through-hole and a transverse load. The reference run returned 3.059 MPa
and 0.15145 mm on 1,494 tetrahedra. Further cases cover a two-prong
patch selection, a resized hole after STEP exchange, failed limits,
disconnected and overlapping bodies, budget rejection, invalid selectors
and deliberate loss of mesh convergence.
