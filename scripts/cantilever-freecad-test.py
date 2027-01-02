"""Exercise the actual CLI and load its result in a separate FreeCAD process."""

import json
import math
import os
import subprocess
import sys
import tempfile
from pathlib import Path

import FreeCAD as App
import Part  # noqa: F401

design = {
    "schema": "open3d/cantilever@1",
    "length": 80,
    "width": 24,
    "thickness": 6,
    "minThickness": 4,
    "maxThickness": 24,
    "step": 1,
    "force": 147.1,
    "young": 2400,
    "poisson": 0.33,
    "density": 1.24,
    "maxStress": 20,
    "maxDeflection": 2,
}


def check(doc, sizes):
    doc.recompute()
    beam = doc.Beam
    assert beam.TypeId == "Part::Box" and len(beam.ExpressionEngine) == 6
    assert beam.Shape.isValid() and len(beam.Shape.Solids) == 1
    assert math.isclose(beam.Shape.Volume, math.prod(sizes))
    box = beam.Shape.optimalBoundingBox()
    assert box.Center.Length < 1e-6
    for axis, size in zip("XYZ", sizes):
        assert math.isclose(getattr(box, axis + "Length"), size, abs_tol=1e-6)


with tempfile.TemporaryDirectory() as tmp:
    root = Path(tmp)
    source = root / "design.json"
    target = root / "selected.FCStd"
    edited = root / "edited.FCStd"
    cmd = [
        sys.executable,
        Path(__file__).with_name("cantilever_freecad.py"),
        source,
        target,
    ]
    source.write_text(json.dumps(design))
    subprocess.run(cmd, check=True, env=dict(os.environ, HOME=tmp))
    doc = App.openDocument(str(target))
    try:
        check(doc, (80, 24, 6))
        params = doc.Parameters
        assert params.TypeId == "App::VarSet" and params.Schema == design["schema"]
        assert math.isclose(params.TipForce.getValueAs("N"), 147.1)
        assert math.isclose(params.YoungModulus.getValueAs("MPa"), 2400)
        assert math.isclose(params.StressLimit.getValueAs("MPa"), 20)
        assert math.isclose(params.MaterialDensity.getValueAs("g/cm^3"), 1.24)
        assert math.isclose(params.PoissonRatio, 0.33)
        params.Length = "103.75 mm"
        params.Width = "17.5 mm"
        params.Thickness = "13 mm"
        check(doc, (103.75, 17.5, 13))
        doc.saveAs(str(edited))
    finally:
        App.closeDocument(doc.Name)
    doc = App.openDocument(str(edited))
    try:
        check(doc, (103.75, 17.5, 13))
    finally:
        App.closeDocument(doc.Name)
    original = target.read_bytes()
    source.write_text(json.dumps(dict(design, thickness=-1)))
    result = subprocess.run(
        cmd, check=False, capture_output=True, env=dict(os.environ, HOME=tmp)
    )
    assert result.returncode and target.read_bytes() == original
    print("FCStd round trip, units, centered edits and invalid input passed")
