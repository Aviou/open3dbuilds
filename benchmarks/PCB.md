# PCB Engine ZIP to enclosure

Use **KiCad PCB → enclosure** on a local Linux server. Set
`ENGINEERING_PYTHON` to an absolute Python path with CadQuery and
`KICAD_PYTHON` to one with KiCad's `pcbnew` bindings (tested with 10.0.8).
Select a trusted PCB Engine 0.2 ZIP, type a key from `results.json` →
`cases` into **PCB Engine case ID** and choose **Generate enclosure**.
A single `.kicad_pcb` also works and skips the package checks.

The result includes the tray and lid as STEP and STL, a two-solid
`enclosure.step` and an `enclosure.json` report. The report's
`board.pcbEngine` section records the selected candidate, board SHA-256,
routing totals and number of ignored DRC checks. Treat this report as
potentially sensitive when sharing the output.

## Package checks

The server reads three members in memory, at the archive root or beneath
one common directory. It never extracts members or runs packaged scripts.

- `results.json` must identify exactly one candidate matching the case's
  `selected` value in its `results` array. Use case IDs and candidate names
  of 1–64 ASCII letters, digits, periods, underscores or hyphens, beginning
  with a letter or digit.
- `boards/<case>/board.kicad_pcb` must match that row's `sha256`. KiCad
  independently checks `vias`, non-via `segments` and their combined
  `length_mm` within 0.0001 mm.
- `boards/<case>/board.json` must be a saved KiCad DRC v1 report for
  `board.kicad_pcb` in mm including errors, warnings and exclusions. Its
  violations, unconnected items and schematic parity lists must be empty.
  Review the ignored checks in KiCad.

Limits are 16 MiB for the archive, 1,024 entries, 1 MiB per JSON file and
16 MiB for the board. The reader accepts stored or deflated members.
It rejects duplicate names, ambiguous manifests and traversal paths.

The digest checks consistency within the archive. It cannot authenticate
the author or establish when DRC last ran. Rerun DRC in KiCad before relying
on those results. The enclosure uses a rectangular board envelope, mounting
holes and front-side connector courtyards. Check the populated assembly,
cable access, tolerances and hardware separately. Component models are
not loaded and successful generation does not establish physical fit.

## Local CLI and checks

Run from the repository root with the CadQuery environment active. Use a
fresh output directory. All dimensions below are in millimetres.

```sh
export KICAD_PYTHON=/usr/bin/python3
mkdir out
echo '{"caseId":"example","head":14,"gap":1,"wall":2,"lift":4,"port":7,"autoFit":false}' > options.json
python scripts/enclosure.py engine.zip out options.json
python scripts/enclosure-test.py
python scripts/pcb-engine-test.py
```

The synthetic regression packages a public fixture, generates and reopens
STEP, then verifies rejection of inconsistent manifests, routing totals,
saved reports and malformed archives. Set `PCB_ENGINE_ZIP` to the path of a
trusted local archive to additionally generate one enclosure per case.
`python scripts/enclosure-e2e.py` honors the same variable for browser
checks with Playwright, Chromium and the installed web dependencies.
