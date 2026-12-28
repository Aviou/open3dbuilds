"""Integration test including rejection of an empty profile directory."""

import json
import math
import os
import tempfile
import zipfile
import subprocess
import sys
from pathlib import Path
import cadquery as cq

with tempfile.TemporaryDirectory() as tmp:
    root = Path(tmp)
    part = root / "model.step"
    project = root / "project"
    profiles = root / "empty-profiles"
    profiles.mkdir()
    cq.Workplane("XY").box(80, 16, 6).val().exportStep(str(part))
    with zipfile.ZipFile(root / "job.zip", "w") as z:
        z.write(part, part.name)
    subprocess.run(
        [
            sys.executable,
            str(Path(__file__).with_name("engineering.py")),
            str(root / "job.zip"),
            str(project),
            "--study",
            str(Path(__file__).with_name("axial.json")),
            "--printer",
            "a1-mini",
            "--slice-check",
        ],
        env=dict(
            os.environ,
            SLICER_ENGINE="orca",
            SLICER_PROFILES=str(profiles),
            SLICER_BINARY="/usr/bin/false",
        ),
        check=True,
    )
    report = json.loads((project / "versions/v001/files/report.json").read_text())
    assert report["machine"]["id"] == "a1-mini"
    assert math.isclose(report["studies"][0]["peak"], 0.5, rel_tol=1e-5)
    assert math.isclose(report["studies"][0]["displacement"], 1 / 60, rel_tol=1e-5)
    assert json.loads((project / "slice-check.json").read_text())["ok"] is False
