# Engineering workflow

Clone with submodules. This fork keeps the web editor and pins the Apache-2.0
[CadQuery backend](vendor/cadquery) as a separate local engine. See its LICENSE,
NOTICE and THIRD_PARTY_NOTICES.md. No Python execution endpoint is exposed.

## Linux setup

Install uv and libGLU. Run from the repository root.

    git submodule update --init
    uv venv --python 3.12 .venv
    source .venv/bin/activate
    CAD=vendor/cadquery/skills/open3dbuilds/scripts
    uv pip install -r "$CAD/requirements.txt"
    # Optional FEM dependencies including GPL Gmsh
    uv pip install -r "$CAD/requirements-studies.txt"

## From the browser to the local engine

Choose Export → Engineering ZIP, then use a new destination directory.

    python scripts/engineering.py ~/Downloads/example-engineering.zip ./prototype
    python scripts/engineering.py engine history ./prototype
    python scripts/engineering.py engine verify ./prototype
    python scripts/engineering.py engine --help

A raw STEP file also works. Inspect the published index.html in the project.
The import preserves geometry only. Recheck dimensions, assumed PLA, part IDs,
orientation and tolerances. Assembly constraints and the web parameter tree
do not transfer. Prefer analytic B-Rep. Faceted exports may fail validation.
Use trusted models only. Builds execute local design.py with your permissions.

For a stress study copy scripts/axial.json and adapt part key, extremal faces,
force (N), Young's modulus (MPa), Poisson ratio and mesh size (mm).
Use --study case.json with a fresh project or edit design.py and rebuild.
Linear isotropic small-strain analysis of a single solid cannot certify a print.

    python scripts/engineering.py model.step ./trial --study case.json
    python scripts/engineering.py engine build ./trial
    python scripts/engineering.py engine check-printers --help
    python scripts/engineering.py engine slice-check --help
    python scripts/engineering.py engine restore --help

The pinned backend provides its own live canvas, agent workflow, drawings,
versioning, print profiles and slicer integration. See vendor/cadquery/README.md
and run python "$CAD/cli.py" --help for the upstream environment manager.
These tools run separately from the browser. Slicing requires a local slicer.

For optional desktop review run scripts/ReviewStep.FCMacro in FreeCAD and
select a plain STEP export. Save the imported shape as FCStd manually.
No feature history is reconstructed.

## Checks

    python scripts/engineering-test.py
    python scripts/engineering.py engine selftest --full
    pnpm typecheck
    pnpm test

## Local browser integration

After installing both Python requirements above and the web dependencies,
run on a single-user Linux machine with a loopback-only listener:

    ENGINEERING_PYTHON="$PWD/.venv/bin/python" pnpm exec next dev -H 127.0.0.1

Open http://127.0.0.1:3000 and choose Export → Local build & FEM.
Start with a build without FEM to check the imported part order. For a study
select the 1-based solid index, extremal planar faces, force components,
Young's modulus, Poisson ratio and mesh size. The example defaults describe
the axial reference case only. Review the warnings in the report. The output
archive includes the offline studio, report.json and kit.zip. Download a backup before
closing the dialog. Each run uses a temporary v001 project. Changes to the
workbench require a new snapshot.

This optional route is off by default. Never expose it via a proxy or public
listener. Host and origin checks do not authenticate local clients. Native CAD
processing is not sandboxed. Only submit trusted STEP models. One job per
process, 16 MiB STEP limit and 180 second subprocess timeout. Use the CLI for
disk-based history and larger models.

## Engineering revision history

Successful builds are saved in IndexedDB by workbench project ID on the
current browser origin. Each record contains the original STEP, settings and
verified output ZIP. Choose a previous revision under Engineering history to
load its geometry, settings and results. Build again to append a revision
with the selected parent. Select Current workbench STEP to return to the
snapshot taken when the dialog opened. These are engineering snapshots,
not editable feature trees. The workbench is never overwritten by restore.
Storage is browser-local, subject to quota and eviction. Download important
results. Removing a workbench project does not clear the separate engineering
database. Clearing site data removes all browser-local projects and builds.

Choose a printer from the pinned backend catalog before building. The profile
controls build volume and plate preparation. Selecting a printer alone does not run a slicer.
The kit download includes the generated plates, source and manufacturing
files. The full archive also contains the offline viewer and report.

### Browser regression

In a clean checkout after the Linux setup, stop other Next.js processes for
this checkout. Use a disposable checkout if running multiple tests in parallel.
The test temporarily creates src/app/test-local and uses loopback port 3190.

    uv pip install playwright
    python -m playwright install chromium
    python scripts/engineering-e2e.py

Set CHROMIUM to use an existing compatible executable. The fixture mounts
the actual dialog with a known STEP solid. It checks a printer-specific
FEM build, embedded viewer, reload, restore, force change and recovery of
the earlier result. It bypasses the workbench STEP exporter.

## Optional desktop exports and slicing

Configure these on the local server before startup. The browser passes
model data and settings. It cannot supply an executable path.

### FreeCAD document and drawing sheets

For Debian installations with FreeCAD, TechDraw and ReportLab in system Python:

    export FREECAD_PYTHON=/usr/bin/python3
    export FREECAD_LIB=/usr/lib/freecad/lib
    PYTHONPATH="$FREECAD_LIB" "$FREECAD_PYTHON" -c 'import FreeCAD, Part, TechDraw, reportlab'

Enable FreeCAD + PDF for an imported STEP build, or add --freecad to
scripts/engineering.py. The results archive contains assembly.FCStd with
one static Part feature per imported part and views.pdf with three orthographic
views per part. On reopening, the exporter checks object count, shape validity,
volume and bounding box center. This does not restore feature history,
constraints or assembly mates. The sheets show envelope dimensions in mm
and hidden edges for review. They lack tolerances and detailed feature
dimensions and must not be used as cutting templates. The browser test
checks both downloads when FREECAD_PYTHON is set.

### Optional slicer validation

Set SLICER_ENGINE to orca or bambu, SLICER_BINARY to an absolute path to the
trusted OrcaSlicer or Bambu Studio executable and SLICER_PROFILES to its
matching absolute resources/profiles directory. Use an installation that
can run unattended in the server environment. A configured path is not a
successful check. Select a printer, a material and Slicer check. The CLI
also needs --print-options with an explicit material, for example
`{"material":"PLA"}`, alongside --printer and --slice-check. The backend checks the plate manifest and
runs the local slicer in a temporary working directory. The combined browser
job timeout increases to 540 seconds. No printer connection or print command
is provided. Geometry verification and slice-check.json are separate results.
Inspect the slicer status even if the build succeeds. A missing profile or
invalid output is a failed check. Supports, adhesion and print quality still
require separate review.

## Steady thermal and mechanical analysis

In Local build & FEM enable Linear static FEM, then Steady heat + thermal
expansion + pressure. Use the same optional solver environment as the
original stress tests. CLI example for a fresh destination:

    python scripts/engineering.py beam.step ./coupled --thermal scripts/thermal.json
    python scripts/thermal-test.py
    TEST_THERMAL=1 python scripts/engineering-e2e.py

The JSON is an example for an 80 × 16 × 6 mm beam, not a material database.
Fixed selects an extreme planar face clamped in all directions at sink
temperature. Loaded selects another extreme face. Heat power in W and XYZ
force in N are distributed over its area. Positive pressure in MPa acts
inward, in addition to the force. Set the example X force to zero when
using pressure alone. All other faces use a uniform convection coefficient
in W/(m² K), or insulation at zero. Conductivity is W/(m K). Temperatures
are °C. Expansion is µm/(m K) relative to the stress-free temperature.
Zero expansion disables thermal strain, not conduction.

The solver uses one tetrahedral mesh, a linear temperature field and
quadratic displacements. The steady temperature drives isotropic linear
elasticity in one direction. Heat balance and net force balance are checked.
Limits include 20,000 elements, 85,000 mechanical DOFs and 4% volume
deviation. No transient effects, contact, radiation, airflow solution,
large strains, plasticity, FDM anisotropy or multiple materials. Refine the
mesh and inspect boundary conditions before relying on local peaks.

The field panel displays the undeformed selected solid. Stress is sampled
at adjacent element centroids. The full results download contains thermal.json
with settings, reaction, thermal balance, mesh coordinates, boundary
triangles, nodal temperatures and displacements, and one stress per surface
triangle. Overall extrema include interior elements. The offline CadQuery
viewer and kit remain geometry-only for this mode.

## Mesh correction and review drafts

Enable automatic mesh adjustment in the FEM section or pass --auto-mesh
alongside --study or --thermal for a STEP build. It is off by default.
Preflight tests up to five target sizes within 0.2–100 mm. It increases
spacing when the volume or element budget is exceeded, decreases spacing
if volume error exceeds 4% or fewer than two elements are generated, and
stops on repeated sizes. A successful preflight still has to pass the
normal solver and verification checks. It does not change model geometry,
material, force or boundary conditions. It does not demonstrate convergence.
The browser shows requested and effective values. The full archive includes
mesh.json with the attempt log. Restoring a revision retains the requested
size and the automatic adjustment setting.

Review agent feedback displays a draft for the current result. The workbench
can append it to the existing chat composer. Sending the draft remains a
separate action. Successful builds summarize up to 12 parts, interference,
warning counts, solver and slicer results when available. Diagnostics use
fixed messages for known failure classes. No solver log, STEP payload or
original part label is needed. The draft includes measured dimensions,
so review it before sending to a model provider. A restored snapshot may
differ from the current workbench. Check the revision before making edits.

    python scripts/mesh-test.py
    TEST_MESH=1 python scripts/engineering-e2e.py
    node --import ./tests/register-paths.mjs --test tests/feedback.test.ts

The browser fixture tests the handoff callback, not an external LLM request.

## KiCad board enclosure

Install KiCad with the pcbnew Python bindings (tested with KiCad 10.0.8 on
Debian). Set the system interpreter separately from the CadQuery interpreter.

    export KICAD_PYTHON=/usr/bin/python3
    "$KICAD_PYTHON" -c 'import pcbnew; print(pcbnew.GetBuildVersion())'
    ENGINEERING_PYTHON="$PWD/.venv/bin/python" pnpm exec next dev -H 127.0.0.1

Open Import → KiCad PCB → enclosure. Select a trusted .kicad_pcb file and
enter wall thickness, lateral clearance per side, support height, space above
the board and connector height including desired vertical clearance. The
local server receives the entire board file. The ZIP contains the assembly
STEP, separate tray and lid STEP/STL files and enclosure.json. Opening the
STEP imports the geometry into the existing workbench. Keep the ZIP to
preserve the analytic originals. Regenerate from the PCB to change dimensions.

The rectangular tray uses the bounding box of one closed outline and board
thickness. Coordinates are relative to its lower left with positive Y upwards.
H-numbered footprints and MountingHole library items with one round drill
1.5–6 mm become through-bolt bosses matching the nominal drill diameter.
No fasteners, threads, counterbores or inserts are modeled. J-numbered front
footprints with a single courtyard within 1 mm of a unique envelope edge
produce vertical slots. The removable locating lid fills the upper portion
of each slot and has 0.25 mm lateral rim clearance. It has no latch or seal.

Verify all assumed connector directions and heights, rear-side components,
headroom, screw access, cable mating and manufacturing clearances. Courtyards
are approximate envelopes. Nonrectangular board outlines are enclosed by
their rectangle. Board cutouts and component 3D models are not imported.
The build checks solid validity, board envelope and lid overlap, and STEP
reimport. It cannot certify fit of the populated PCB.

Run separately with no other Next process in the checkout:

    python scripts/enclosure-test.py
    python scripts/enclosure-e2e.py

The fixture uses a 60 × 40 × 1.6 mm board with two 3.2 mm holes and one
right-edge connector. The geometry test probes the exported solids and
rejects insufficient corner and mounting clearances. The browser test uses
the real import dialog, local engine and STEP reader.

## Geometry kernel decision

[Interchange tests with vcad Rust/WASM](benchmarks/README.md) cover six solids. OpenCascade remains the default.

## Print settings and bed comparison

In Local build & FEM open Print settings and bed comparison. Leave values
blank for backend defaults. Supported overrides include nozzle diameter,
layer height, walls, infill, bed margin, brim reserve and the number of
colors per plate (0 for unlimited). Verify nozzle support for the selected
printer. The browser checks that an explicitly specified layer height is
at most 80% of an explicitly specified nozzle diameter.

Enable Compare printer beds to run the backend's check-printers --all after
a successful build. This command verifies the export and tries the layout
on each available profile with its default nozzle. It does not carry over
custom exclusion zones. Inspect the plate counts and failures under Bed fit
or in printer-fit.json in the full results ZIP. This is a geometric test,
separate from slicer validation. Printer overrides do not change the
isotropic material model used by FEM.

For CLI builds use --print-options with a JSON file such as

    {"nozzle":0.4,"layer":0.2,"walls":4,"infill":32,"margin":6,"reserve":1,"colors":1,"compare":true}

Browser regression: TEST_PRINT=1 python scripts/engineering-e2e.py

### Plate layout

Choose Engine default before entering custom rectangular bed dimensions.
The optional keep-outs are additional rectangles measured from the lower
left. Enter four numbers per rectangle and separate rectangles with commas.
Use part IDs from the build report to select a subset or assign colors.
A global color and part colors are mutually exclusive. The assembly and
BOM retain every part. The assembled layout requires flat, coplanar parts.
Omitting 3MF print hints leaves settings to the slicer. Geometric checks
on custom beds cannot substitute for a matching machine profile.

Equivalent --print-options example for the CLI (structured arrays):

    {"bed":[220,210,250],"exclude":[[0,0,20,20]],"only":["part001"],"partColors":["part001=#336699"],"noEmbed":true}

### Reproducing the OrcaSlicer check

The Linux x86-64 OrcaSlicer 2.5.5 AppImage bundles .opc profiles.
Use the plain JSON under resources/profiles from the same upstream source
tag v2.5.5, including inherited profiles and template includes. Use a
trusted, verified local installation. For an extracted AppImage:

    export SLICER_ENGINE=orca
    export SLICER_BINARY=/absolute/path/squashfs-root/AppRun
    export SLICER_PROFILES=/absolute/path/OrcaSlicer-2.5.5/resources/profiles
    TEST_SLICE=1 TEST_PRINT=1 python scripts/engineering-e2e.py

The reference run with the 80 × 16 × 6 mm beam on A1 mini, 0.4 mm
nozzle, 0.20 mm Standard, Bambu PLA Basic, four walls and 32% infill
returned 30 layers and 5166 extrusions. Different versions can differ.
The print material applies to all imported printed parts. Approximate
densities in g/cm³ are PLA 1.24, PETG 1.27, ABS 1.04 and ASA 1.07.
Verify against your spool. FEM inputs are independent. If the matching
preset is unavailable, the software reports a failed slice check.

## Rebuilding from Studio

Open a verified result, change the uniform scale or draw cuts and additions
in its Studio frame, then use Export change request. Select the JSON under
Import Studio changes in the same result. The browser checks the revision,
version and source hash, loads form fields and shows the sketch list. These
checks detect stale files, not malicious input. Only open trusted files.
Review the printer, orientation, dimensions and boundary conditions before
Build and verify. A successful build appends a new snapshot. Clear sketches
removes the imported operations for the next build. Restoring an older
snapshot recovers its edits. Notes stay local and are stored with a successful
revision. They are not instructions executed by the server or chat model.

Supported operations are uniform scale (0.01–100), circle, rectangle and
polygon extrusions in XY, XZ and YZ, plus the exposed print controls.
Sketch coordinates are absolute millimetres after scaling. Auto mesh evaluates
the edited shape. The browser caps request files at 128 KiB and normalized
geometry at 6000 characters and 16 sketches. Use the trusted local CLI for
larger edits, custom design parameters or printers outside the dropdown.

    TEST_EDITS=1 python scripts/engineering-e2e.py

The test downloads a real change request, rejects a mismatched base,
scales an 80 × 16 × 6 mm beam by 1.1 and cuts a 4 mm through-hole.
It compares the rebuilt solid volume against the analytical difference.

## Optional enclosure corrections

Enable Increase headroom and merge slots when generating a KiCad enclosure
to allow two corrections. Headroom increases to the requested connector
height plus 3 mm if needed. Adjacent openings on a side become one slot if
the web between them would be thinner than the specified wall. Review
the before and after values in the dialog and enclosure.json. A merged slot
exposes more of the PCB. Headroom can change overall height. Neither
operation relocates mounting holes or bypasses corner and solid checks.
With corrections off, conflicting dimensions stop generation.

## Local agent canvas

Use a separate, trusted project directory on the same host as the editor.
This is opt-in. The editor cannot choose a directory or run a design via
the live review endpoint. From the repository root in an activated venv:

    CAD=vendor/cadquery/skills/open3dbuilds/scripts
    export ENGINEERING_PYTHON="$PWD/.venv/bin/python"
    export OPEN3DBUILDS_PYTHON="$ENGINEERING_PYTHON"
    export ENGINEERING_LIVE_PROJECT="$HOME/cad/demo"
    python "$CAD/cli.py" init "$ENGINEERING_LIVE_PROJECT" --from-file /path/to/part.step
    python "$CAD/cli.py" open "$ENGINEERING_LIVE_PROJECT" --no-browser
    python "$CAD/cli.py" build "$ENGINEERING_LIVE_PROJECT"
    pnpm exec next dev -H 127.0.0.1

Skip init for an existing project. Keep the local canvas URL private.
Open Import → Local agent canvas → Refresh session. Open live canvas
launches the native session in a separate tab because its security policy
blocks embedding. Use the canvas to adjust parameters, publish, inspect
the timeline and exchange notes with a local agent. Use Refresh session
to see the latest 20 notes and replies without marking them read. Append
a note to the workbench chat draft only after reviewing its contents.
The agent can use the upstream notes and reply commands. The session
does not automatically send anything to an LLM.

Download replay saves an offline HTML snapshot including model data and
notes. Import assembly reads the latest published assembly.step into the
existing STEP reader. The version must still match when importing.
The assembly is a geometry snapshot without editable project history.
Review accepts logs up to 64 MiB, replays up to 32 MiB and STEP up to
16 MiB. Close the local session when done:

    python "$CAD/cli.py" close "$ENGINEERING_LIVE_PROJECT"

Run the independent integration test with Playwright and Chromium:

    python scripts/live-e2e.py

## STEP writer lifetime

For Replicad 0.19.1 the existing install/build preparation replaces the
explicit work session in the assembly exporter with the default writer's
owned session. This avoids finalizing both the raw session and its owning
handle. Files are replaced by rename to preserve the package store.
Recheck this workaround when upgrading Replicad.

    node scripts/copy-wasm.mjs
    node --expose-gc scripts/step-lifetime.mjs
    pnpm test

## Local printer catalog

The browser lists the pinned backend's individual machines and shared
family beds, including any models already imported in the local backend
catalog. A shared bed is the intersection of usable regions, not a slicer
target. Choose an individual model for software slicing. The dropdown
also lists nozzle diameters where supplied. Empty nozzle data means
the list is unknown. A stored printer that disappeared from the catalog
must be reselected before rebuilding.

To create a separate local catalog without replacing your existing one,
use a new empty directory and an absolute path to a trusted profile tree
with vendor JSON indexes. Keep the environment variable set when starting
Next. Import replaces printers.json in that directory.

    export OPEN3DBUILDS_HOME="$(mktemp -d)"
    python scripts/engineering.py engine import-printers /absolute/path/to/resources/profiles --label "Local slicer"
    python scripts/engineering.py catalog
    ENGINEERING_PYTHON="$PWD/.venv/bin/python" pnpm exec next dev -H 127.0.0.1

The browser receives only IDs, names, usable dimensions and nozzle sizes
from this listing. Verify the setup before sharing a results archive.
The browser test below uses a disposable synthetic catalog:

    TEST_CATALOG=1 TEST_PRINT=1 python scripts/engineering-e2e.py
