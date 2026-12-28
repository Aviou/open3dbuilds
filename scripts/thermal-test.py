import json
import tempfile
from pathlib import Path
import cadquery as cq
import numpy as np
from thermoelastic import compute

case = json.loads(Path(__file__).with_name("thermal.json").read_text())
with tempfile.TemporaryDirectory() as tmp:
    path = Path(tmp) / "beam.step"
    cq.Workplane("XY").box(80, 16, 6).val().exportStep(str(path))

    def run(**changes):
        return compute(path, 7680, {**case, **changes})

    r = run()
    np.testing.assert_allclose(
        [r["maximum"], r["minimum"], r["peak"], r["sinkW"], r["displacement"]],
        [30, 20, 0.5, 1.2, 1 / 60],
        rtol=1e-6,
    )
    np.testing.assert_allclose(r["reaction"], [48, 0, 0], atol=1e-6)
    print("Conduction and pressure passed")
    r = run(film=25, pressure=0, alpha=22)
    assert 20 < r["maximum"] < 30 and 0 < r["airW"] < 1.2 and r["peak"] > 0
    np.testing.assert_allclose(r["sinkW"] + r["airW"], 1.2)
    print("Convection passed")
    # Free-end displacement under uniform heating of a long clamped beam.
    r = run(power=0, pressure=0, alpha=20, sink=40)
    xyz = np.array(r["vertices"])
    dx = np.array(r["motion"])[xyz[:, 0] > 39.99, 0].mean()
    np.testing.assert_allclose(dx, 80 * 20 * 20e-6, rtol=0.01)
    print("Expansion passed", dx)
