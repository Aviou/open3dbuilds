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
