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
disk-based history, slicer checks and larger models.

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
controls build volume and plate preparation. This does not run a slicer.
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
