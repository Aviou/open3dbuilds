# Design optimization for parts and assemblies

Open **Import → Optimize parts and assemblies**. Choose a STEP file, the
active custom workbench model, or one of the two supplied examples. The
search runs locally using the same numeric checks for every candidate.
It needs no API key or model call.

## Start locally

Follow the [Linux setup](ENGINEERING.md#linux-setup), including the study
dependencies for FEM, and initialize the pinned submodule. From the project
root, start the editor and open its HTTP address on 127.0.0.1.

    pnpm install --frozen-lockfile
    export ENGINEERING_PYTHON="$PWD/.venv/bin/python"
    pnpm exec next dev -H 127.0.0.1

The browser route accepts local same-origin requests. It runs one study per
server process at a time with a six-minute solver timeout. Use trusted CAD
files. The native CAD libraries run on the local machine. The limits are
16 MiB per STEP, 32 MiB for all input geometry together and 64 MiB for
uncompressed results. A large preview falls back to boxes. The solver
still uses the STEP solids.

## Choose a design space

1. **Check the numbered solids.** Select an item in the 3D preview or
   dimensions list. IDs follow the file's traversal order. Confirm that
   IDs still identify the intended parts if you change the input.
2. **Choose the objective.** Mass uses solid volume and density in g/cm³.
   Override the density per body for mixed materials. Compactness uses
   the volume of the overall axis-aligned bounding box at rest. Change
   sums the absolute movement of the six bounding planes of each part.
   An internal hole can change without moving any bounding plane.
   Ties use lower mass, then smaller change, then input order.
3. **Choose variables and allowed values.** With no variables the solver
   checks the current design. A STEP search can change absolute dimensions
   or offsets along world axes, with shared settings for multiple bodies.
   Scaling stretches holes and interfaces too. A native workbench sweep
   rebuilds the actual feature parameters. Use this option for a bore
   diameter, a wall thickness or a coupled dimension. The current native
   design is always included. For STEP the original is reported separately
   and competes only if included in the grid.
4. **Specify what must stay true.** Add only the constraints justified
   by the application. Review the defaults, especially units, material,
   boundary conditions, loads and clearances. No loads means no structural
   verification. Select **Optimize designs** or **Check current design**.
5. **Compare original and selected.** Inspect the highlighted row, rejected
   constraints, measured distances and any stress fields. Download the ZIP
   before closing. For a native sweep, **Apply parameters** patches the
   current design with undo support and refuses a stale revision. For STEP,
   **Open selected STEP** imports separately selectable bodies. The editor's
   print estimate may use infill and differ from the study's solid mass.

The [STEP rules](benchmarks/OPT-GEOMETRY.md) allow 1–32 closed solids,
up to six variables, 32 levels per variable and at most 256 combinations.
[Workbench sweeps](benchmarks/OPT-RECIPES.md) allow up to 24 designs
including the original. Scripted Replicad inputs are limited to one solid.
The search never invents features or reconstructs the original CAD history.

## What the checks mean

| Check | Input and scope |
| --- | --- |
| Assembly | Reject overlapping material. Measure closest separation for every pair. A pair rule replaces the default minimum and can set a maximum. Set both to zero to require contact. The optional maximum dimensions constrain the overall XYZ extents. |
| Motion | Up to eight synchronized translations and rotations, composed in order about world axes, with 2–21 shared samples. The solver checks assembly constraints through the first failing pose. |
| [Fit gauge](benchmarks/OPT-GAUGE.md) | Move an independent reference STEP along a straight insertion path against the design at rest. The entire reference moves together. Its solids do not count toward design mass, supports, FEM, envelope or exported geometry. |
| [Tipping](benchmarks/OPT-STABILITY.md) | At rest, project the combined center of mass onto a level floor and measure its signed distance to the support boundary. A positive margin indicates the projection is inside. The model assumes a single rigid structure and optional fixed payloads in grams. |
| [Structural cases](benchmarks/OPT-FEM.md) | Up to four independent static loads at rest. Select a solid or a connected group. A group is assumed perfectly bonded and isotropic with one set of material constants. The output geometry retains separate bodies. |

The combined workload is limited to 40,000 pair/sample checks for the
baseline and grid before export checks. Samples can miss interference
between positions. A payload for tipping supplies no FEM force. Model
the force separately when relevant. Actual joint stiffness, slipping
contacts, impacts, fatigue and print anisotropy are outside the model.
Check critical features and mesh sensitivity before fabrication.

## Results and limits

The solver ranks the candidates that pass geometry. Before acceptance it
exports and reloads the STEP, checks the resulting solids again and runs
each requested load case. The baseline has its own check. Up to eight
candidate FEM trials are available. When the list is longer, the solver
tries the best rank, probes the other end if needed and bisects unexplored
rank intervals. It keeps looking for better candidates after a pass.
It does not assume that increasing a dimension always improves strength.

| Report status | Meaning |
| --- | --- |
| `minimum` | Best passing option in the supplied finite grid. No better-ranked candidate remains unresolved. |
| `verified` | A passing result is available. The budget or a numerical error left a potentially better option unresolved. |
| `budget` | No verified result yet. Some candidates remain untested. |
| `inconclusive` | A failed geometry or numerical operation prevents a conclusion. |
| `infeasible` | Every candidate was rejected by at least one requested check. |

Only the first two statuses produce selected geometry. Review the
individual rows in `report.json`. A row marked `geometry` has passed the
initial geometric checks only. The global status applies to the submitted
grid and assumptions. It conveys no guarantee about other shapes or
real-world load capacity.

## Two reproducible examples

Run from the root with the CAD environment activated. Each destination
must exist and be empty.

    mkdir slide-run bonded-run
    python scripts/design_search.py . slide-run --example slide
    python scripts/design_search.py . bonded-run --example bonded
    python scripts/study_manifest.py slide-run
    python scripts/study_manifest.py bonded-run

- **Linear carriage.** The original six-solid assembly collides at the
  last of five sampled positions over 43 mm. Searching 12 combinations
  moves stop 4 by +1.5 mm and retains the 28 mm carriage width. The rail
  gaps are 0.5 mm. The assembled size at rest is 80 × 42 × 13.5 mm.
- **Drilled joint.** Two perforated members share a thickness selected
  from 6, 8, 10, 12 and 14 mm. The minimum passing thickness is 10 mm
  for the supplied assumptions. The two independent loads are 50 N down
  and 35 N laterally. The refined mesh gave 0.968 and 0.176 mm maximum
  displacement and 11.17 and 2.86 MPa peak centroid stress, respectively.
  The limits are 1.1 mm and 25 MPa. Values can vary with meshing.

## Use a custom STEP or a local model

An external tool can inspect a STEP and submit the same JSON as the
editor. The solver accepts data and STEP files, without executing submitted
source code. For a single solid try this `study.json`, adjusting the
thickness levels to your model.

```json
{
  "schema": "open3d/design-search@1",
  "objective": "mass",
  "density": 1.24,
  "rules": {"clearance": 0, "pairs": []},
  "variables": [
    {"kind":"size","parts":[1],"axis":"z","anchor":"min","values":[5,6,7]}
  ],
  "cases": []
}
```

    mkdir inspection results
    python scripts/design_search.py part.step inspection --inspect
    python scripts/design_search.py part.step results --study study.json
    python scripts/study_manifest.py results --source part.step

The example has no load or fit constraints. For a reference STEP, add
the [gauge settings](benchmarks/OPT-GAUGE.md) to the study and pass
`--gauge reference.step`. To supply complete variants use a folder as
the first argument, containing `0.step`, `1.step`, etc. In that case set
`variables` to an empty list and supply matching `variants` objects such
as `[{"bore":4},{"bore":6}]`. Put any reference in `gauge.step` in the
same folder. Preserve IDs and body order across all designs.

## Check the archive

Extract the ZIP to an empty directory. Keep `manifest.json` with
`study.json`, `report.json` and all generated files. For an accepted
design these include `selected.step`, `selected.stl`, the preview and gap
table in `selected.json`, one STEP per part for assemblies and any FEM
fields. Example archives include the original STEP. User-provided STEP
inputs and fit gauges are represented by their hashes.

Run `python scripts/study_manifest.py results --source inputs` with a
directory of the original numbered STEP files and any `gauge.step`. For
one STEP without a gauge, pass the file itself. Without external sources
the command checks the output set and any embedded original, then reports
how many inputs were checked. Keep a trusted copy of the manifest. Its
SHA-256 digests detect changes and mixed results. They cannot authenticate
an author or grant a manufacturing approval. Editing the study clears the
current result. Other export tools in the editor remain independent.

## Regression commands

Run these in the CAD environment. The browser scripts need Playwright and
Chromium. Set `CHROMIUM` to a local executable or install the Playwright
browser. Run the scripts sequentially with no other dev server in the
checkout. The first uses a temporary test page. The second runs the
production editor.

    export OPENBLAS_NUM_THREADS=1 OMP_NUM_THREADS=1
    for test in opt-geometry opt-fem opt-stability opt-gauge study-manifest design-search
    do
        python "scripts/$test-test.py" -v || exit 1
    done
    pnpm typecheck
    pnpm test
    python scripts/design-search-e2e.py
    pnpm build
    python scripts/workbench-e2e.py
