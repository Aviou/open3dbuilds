"""Probe the exported geometry, not only the feature manifest."""

import json
import os
import subprocess
import tempfile
from pathlib import Path
import cadquery as cq
from enclosure import build

fixture = "tests/fixtures/enclosure.kicad_pcb"
board = json.loads(
    subprocess.check_output(
        [os.environ["KICAD_PYTHON"], "scripts/board_info.py", fixture]
    )
)
options = dict(wall=2, gap=1, lift=4, head=14, port=7)
with tempfile.TemporaryDirectory() as tmp:
    folder = Path(tmp)

    def solid(name):
        return cq.importers.importStep(str(folder / (name + ".step"))).solids().val()

    report = build(board, options, folder)
    tray, lid = solid("tray"), solid("lid")
    for x, y in [(5, 35), (55, 5)]:
        for z in [1, 4, 5.9]:
            assert not tray.isInside((x + 1.55, y, z))
            assert tray.isInside((x + 1.65, y, z))
    for z in (7.7, 14.5):
        for y in (22, 26, 30):
            assert not tray.isInside((62, y, z)) and not lid.isInside((62, y, z))
    assert tray.isInside((62, 19, 10)) and tray.isInside((62, 26, 6.5))
    assert lid.isInside((62, 26, 16))
    assert not tray.isInside((30, 20, 5))
    for row in (
        dict(holes=[[0.5, 2, 3.2]]),
        dict(ports=[dict(side="top", center=1, width=8)]),
    ):
        try:
            build({**board, **row}, options, folder)
        except ValueError:
            pass
        else:
            raise AssertionError("Insufficient clearance accepted")
    print("HOLES, PORT AND REJECTION PASS")

    close_ports = [dict(side="right", center=y, width=6) for y in (16, 25)]
    for model, params in [
        (board, dict(options, head=6)),
        (dict(board, ports=close_ports), options),
    ]:
        try:
            build(model, params, folder)
        except ValueError:
            pass
        else:
            raise AssertionError("Correction must be opt-in")
    repaired = build(
        dict(board, ports=close_ports), dict(options, autoFit=True, head=6), folder
    )
    assert repaired["options"]["head"] == 10 and repaired["slotCount"] == 1
    assert [r["field"] for r in repaired["corrections"]] == ["head", "slot"]
    assert not solid("tray").isInside((62, 20.5, 10))
    assert solid("lid").isInside((62, 20.5, 16))
    print("AUTOMATIC CLEARANCE CORRECTION PASS")
