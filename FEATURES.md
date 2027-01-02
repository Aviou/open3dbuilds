# Engineering feature matrix

Baseline A is open3dbuilds/open3dbuilds at 81a0f585. Backend B is
limin112/Open3DBuilds at 1086cc4 under [vendor/cadquery](vendor/cadquery).
The editor remains usable without the local backend. See [setup and test
commands](ENGINEERING.md). A row marked CLI requires a trusted local project.
Access to a backend command alone does not imply browser parity.

| Workflow | Entry point | Evidence and scope |
| --- | --- | --- |
| [Design optimization](OPTIMIZATION.md) | Import → Optimize parts and assemblies | Native parameters or STEP, motion samples, a fit gauge, static tipping, bonded FEM and result verification. Finite grids with explicit assumptions. |
| Parametric sizing, model review and FreeCAD | Import → Optimize a cantilever | [Workflow and tests](V2.md), [local model results](benchmarks/MODELS.md). Static rectangular beam and discrete thickness grid only. |
| Geometric STEP difference | CLI with files or Git revisions | [Boolean volumes and tests](benchmarks/STEP-DIFF.md). Solids in the same coordinate system. |
| Calibrated photo and flat-stock planning | Import → Photo → flat part | [Contour limits, CNC, laser and browser checks](benchmarks/PHOTO.md). Planar extrusions and estimates only. |
| Mechanically linked joints | Editor → Parts → Link joint travel | [Signed ratios and travel limits](benchmarks/JOINTS.md). Kinematic preview. |
| PCB Engine 0.2 | KiCad PCB → enclosure → ZIP | [Manifest, routing and saved DRC checks](benchmarks/PCB.md). No new DRC or populated geometry. |
| Assembly cost | Build it → Steps → Cost plan | [Project prices and CSV](benchmarks/COST.md). EUR estimates with manual hardware prices. |
| Mobile 3D review | My Projects → Team review and /review | [File exchange and merge rules](benchmarks/REVIEW.md). No live synchronization. |
| Prompt, images, local and hosted models | A workbench, [model router](src/lib/ai/model-router.ts) | Existing provider and editor workflow. No external model needed in the tests below. |
| Live iteration, replay, notes | Import → Local agent canvas, [agent bridge](packages/agent-skill) | [Browser test](scripts/live-e2e.py) opens B in a separate tab, exchanges a note and reply, downloads replay and imports the latest STEP. Configure a trusted disk project first. |
| STEP handoff | Export → Engineering ZIP or Local build & FEM | [CLI integration](scripts/engineering-test.py), [browser](scripts/engineering-e2e.py). Geometry only, no parametric tree. |
| Other B inputs | CLI engine init and inspect | STEP, STL, OBJ, 3MF, SVG and DXF via [input guide](vendor/cadquery/skills/open3dbuilds/references/inputs.md). [Workbench import](src/lib/importers/index.ts) reads all six formats. Local engineering builds use STEP. KiCad has a separate board route. |
| Versioning and restore | Engineering history, CLI history and restore | Browser test reloads the origin, branches from saved inputs and restores the original result. Disk projects retain editable source. Browser revisions are independent from disk versions. |
| Validation and archive | Build and verify, CLI verify | Reopen exports, inspect warnings and overlap report. Download ZIP with offline studio and kit. No manufacturing approval. |
| Measurements, sections, sketches, instructions | Embedded B Studio | TEST_EDITS verifies revision matching and rebuilt volume from a Studio change file. For disk projects use [build --changes](vendor/cadquery/skills/open3dbuilds/references/versions.md). |
| Kinematics and assembly | A simulation, B [motion scenarios](vendor/cadquery/skills/open3dbuilds/references/motion.md) | B paths and spin trials require authored design.py scenarios. Static STEP contains no joint definitions. |
| Printer selection and plate layout | Print settings and bed comparison | [Input validation](tests/print-options.test.ts), TEST_PRINT. Custom beds, exclusion zones, part selection, color, margins, hints, nozzle, infill, walls and layers. Local catalogs from import-printers and family profiles appear in the dropdown. TEST_CATALOG covers both. |
| Software slicing | Slicer check | TEST_SLICE with OrcaSlicer and A1 mini. [Failure test](scripts/engineering-test.py) for missing profiles. Bambu Studio and other machines require separate verification. |
| CAD documents and drawings | FreeCAD + PDF | [FreeCAD exporter](scripts/freecad_review.py) validates reopened FCStd. Browser downloads document and orthographic sheets. Static solids, no reconstructed constraints. |
| Mechanical analysis | Linear static FEM | [Axial reference](scripts/engineering-test.py), browser load change from 48 to 96 N. Isotropic linear elasticity on a single solid. |
| Thermal expansion, pressure and convection | Steady heat + thermal expansion | [Analytical checks](scripts/thermal-test.py), TEST_THERMAL. No transient, contact or nonlinear solver. |
| Automatic correction | Auto mesh | [Mesh tests](scripts/mesh-test.py), TEST_MESH. Bounded size adjustments. Optional KiCad headroom and slot correction in the enclosure dialog. |
| Agent feedback | Review agent feedback → Append to chat draft | [Feedback tests](tests/feedback.test.ts). Explicit send, no autonomous external calls. |
| PCB enclosure | Import → KiCad PCB | [Geometry checks](scripts/enclosure-test.py), [browser](scripts/enclosure-e2e.py). Tray and lid from outline, holes and connector courtyards. No populated-board clearance certification. |
| Rust kernel evaluation | [Interchange benchmark](benchmarks/README.md) | Six fixtures including a tray and drilled plate. Retain OpenCascade for solid exchange. |

## Combined browser regression

Use the Python environment, FreeCAD and slicer paths described in
[ENGINEERING.md](ENGINEERING.md), plus Playwright with Chromium installed.
Run sequentially in a clean checkout with no other Next process.

    TEST_CATALOG=1 TEST_EDITS=1 TEST_SLICE=1 TEST_PRINT=1 TEST_MESH=1 TEST_THERMAL=1 python scripts/engineering-e2e.py
    python scripts/enclosure-e2e.py
    python scripts/live-e2e.py

The combined test covers the local catalog, slicing, stored print settings,
load change, restore, thermal surface, feedback and a sketch rebuild.
Set FREECAD_PYTHON and FREECAD_LIB to check FCStd and PDF downloads.
The fixture mounts the real engineering dialog and route on a temporary
loopback page. It does not exercise a live LLM account or physical printer.
