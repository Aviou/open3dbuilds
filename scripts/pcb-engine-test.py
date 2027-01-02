"""Generate disposable PCB Engine archives. Optionally check a local trusted ZIP."""

import hashlib
import json
import os
import subprocess
import sys
import tempfile
import zipfile
from pathlib import Path

from pcb_engine import read_case

raw = Path("tests/fixtures/enclosure.kicad_pcb").read_bytes()
row = {
    "candidate": "layout-a",
    "vias": 0,
    "segments": 0,
    "length_mm": 0,
    "sha256": hashlib.sha256(raw).hexdigest(),
}
drc = {
    "$schema": "https://schemas.kicad.org/drc.v1.json",
    "coordinate_units": "mm",
    "source": "board.kicad_pcb",
    "included_severities": ["error", "warning", "exclusion"],
    "ignored_checks": [{"key": "sample"}],
    "violations": [],
    "schematic_parity": [],
    "unconnected_items": [],
}
prefix = "fixture/boards/example/board"

with tempfile.TemporaryDirectory() as tmp:
    folder = Path(tmp)
    src = folder / "sample.zip"

    def package(rows=None, report=drc, board=raw, extra=None):
        case = {"selected": "layout-a", "results": [row] if rows is None else rows}
        with zipfile.ZipFile(src, "w", compression=zipfile.ZIP_DEFLATED) as z:
            z.writestr("fixture/results.json", json.dumps({"cases": {"example": case}}))
            z.writestr(prefix + ".json", json.dumps(report))
            z.writestr(prefix + ".kicad_pcb", board)
            z.writestr("fixture/unused.py", "raise RuntimeError('never run')")
            if extra:
                z.writestr(extra, b"invalid")

    def build(path, case):
        with tempfile.TemporaryDirectory(dir=folder) as work:
            dest = Path(work)
            options = dest / "options.json"
            options.write_text(
                json.dumps(
                    {
                        "caseId": case,
                        "head": 14,
                        "gap": 1,
                        "wall": 2,
                        "lift": 4,
                        "port": 7,
                        "autoFit": True,
                    }
                )
            )
            subprocess.run(
                [
                    sys.executable,
                    Path(__file__).with_name("enclosure.py"),
                    path,
                    dest,
                    options,
                ],
                check=True,
                capture_output=True,
            )
            data = json.loads((dest / "enclosure.json").read_text())
            meta = data["board"]["pcbEngine"]
            assert (
                meta["caseId"] == case
                and meta["sha256"] == read_case(path, case)[1]["sha256"]
            )
            assert (dest / "enclosure.step").stat().st_size > 0
            return data

    package()
    report = build(src, "example")
    assert report["outer"] == [66, 46, 23.6]
    assert report["board"]["pcbEngine"]["ignoredChecks"] == 1
    for changes in [
        {"board": raw + b" "},
        {"rows": []},
        {"rows": [row, row]},
        {"rows": [{**row, "candidate": "alternative"}]},
        {"rows": [{**row, "vias": False}]},
        {"extra": "../hidden"},
        {"extra": "other/results.json"},
        {"report": {**drc, "included_severities": ["error"]}},
        {"report": {**drc, "source": "other.kicad_pcb"}},
        {"report": {**drc, "ignored_checks": [], "padding": "a" * 1024**2}},
        *[
            {"report": {**drc, key: [{"severity": "warning"}]}}
            for key in ("violations", "unconnected_items", "schematic_parity")
        ],
    ]:
        package(**changes)
        try:
            read_case(src, "example")
        except ValueError:
            pass
        else:
            raise AssertionError("Invalid archive accepted")
    package(rows=[{**row, "segments": 1}])
    check = subprocess.run(
        [
            os.environ["KICAD_PYTHON"],
            Path(__file__).with_name("pcb_engine.py"),
            src,
            "example",
        ],
        capture_output=True,
        check=False,
    )
    assert check.returncode and b"Routing totals disagree" in check.stderr
    print("Selected board, integrity checks, routing, DRC and STEP passed")

    if os.getenv("PCB_ENGINE_ZIP"):
        archive = Path(os.environ["PCB_ENGINE_ZIP"])
        with (
            zipfile.ZipFile(archive) as z,
            z.open(
                next(n for n in z.namelist() if n.split("/")[-1] == "results.json")
            ) as f,
        ):
            cases = json.loads(f.read(1024**2))["cases"]
        for key in cases:
            build(archive, key)
        print(len(cases), "local cases passed enclosure generation")
