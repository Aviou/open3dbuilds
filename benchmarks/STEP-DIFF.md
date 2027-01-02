# Geometric comparison of STEP revisions

Use the [CadQuery environment](../ENGINEERING.md) with trusted local models.
The two inputs must share an origin and orientation. OpenCascade converts
declared STEP units to millimetres. Translation and rotation count as changes.

## Compare files or commits

Run from the fork root. The first input is the old model.

    python scripts/step_diff.py before.step after.step
    python scripts/step_diff.py --json --git parts/tray.step HEAD~1 HEAD
    python scripts/step_diff.py --repo /path/to/local/repo --git parts/tray.step v1 v2

The Git mode reads two committed blobs at the same repository-relative
path. It resolves commit IDs locally and uses temporary files outside
the checkout. It does not switch branches or change the index. Use
ordinary STEP blobs. Git LFS pointers contain no geometry.

Each input summary reports original solid count, bounds, centroid and
occupied volume. Overlapping solids are fused before comparison. Two
OpenCascade B-rep cuts compute the added and removed regions. A separate
intersection checks both volume balances within 1e-6 relative or 1e-6 mm³
absolute tolerance. A part split can change solid count while preserving
occupied volume. The JSON flag `occupiedVolumeChanged` tests whether
either directional difference exceeds 1e-6 mm³.

Results concern occupied space only. Material, color, names, constraints
and feature history are outside the comparison. Treat small differences
near kernel tolerances with caution. Coincident or nearly coincident
faces and invalid STEP data may cause a kernel error. A successful
comparison exits 0 even if geometry changed. Invalid inputs and failed
booleans exit 2. In JSON mode, check the exit code and `ok` before using
any numbers. Native parser diagnostics go to stderr.

## Optional Git textconv

A one-file summary is available with `python scripts/step_diff.py --textconv part.step`.
To use it in a trusted local repository, add these patterns to
`.git/info/attributes` and configure the driver with the absolute paths
of the installed Python interpreter and script.

    *.step diff=step
    *.stp diff=step

    git config --local diff.step.textconv '"/path/to/.venv/bin/python" "/path/to/scripts/step_diff.py" --textconv'
    git diff --textconv HEAD~1 HEAD -- parts/tray.step

Textconv shows one summary per revision. Identical summaries can hide
geometry changes, for instance symmetric hole movements. Use the two-input
command to measure the actual added and removed regions.

## Reproduce

    python scripts/step-diff-test.py

The test moves a through-hole of radius 2 mm between disjoint sites on a
50 × 20 × 6 mm plate. Both revisions occupy the same total volume and
have identical bounds, yet each directional difference is 24π mm³.
The test also covers overlapping solids, identical shapes, malformed
input and two commits in a disposable repository with a dirty worktree.
