"""Regression cases for cantilever sizing, rejection paths, FEM and CAD export."""

import json
import math
import tempfile
import unittest
from pathlib import Path
from unittest.mock import patch

import cantilever as c

DOC = {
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


class Sizing(unittest.TestCase):
    def setUp(self):
        temp = tempfile.TemporaryDirectory()
        self.addCleanup(temp.cleanup)
        self.folder = Path(temp.name)

    def test_strict_schema(self):
        for changes in (
            {"schema": "x"},
            {"extra": 1},
            {"step": 0},
            {"thickness": 5.5},
            {"step": 0.1, "maxThickness": 30},
            {"force": True},
            {"young": float("inf")},
            {"maxStress": float("nan")},
            {"poisson": 0.5},
        ):
            with self.assertRaises(ValueError):
                c.validate({**DOC, **changes})
        for value in (0, 4.5, 25, True, float("nan")):
            with self.assertRaises(ValueError):
                c.optimize(DOC, self.folder, value)
        self.assertFalse(any(self.folder.iterdir()))

    def test_analytical(self):
        grid = c.grid(c.validate({**DOC, "step": 0.1}))
        self.assertEqual(len(grid), 201)
        self.assertEqual(grid[3], 4.3)
        row = c.screen(DOC, 6)
        inertia = 24 * 6**3 / 12
        self.assertAlmostEqual(row["stress"], 147.1 * 80 * 3 / inertia)
        self.assertAlmostEqual(row["deflection"], 147.1 * 80**3 / (3 * 2400 * inertia))
        self.assertAlmostEqual(row["mass"], 14.2848)
        self.assertFalse(row["analyticalPass"])

    def test_infeasible_and_preserve_existing(self):
        result = c.optimize({**DOC, "maxStress": 0.1}, self.folder)
        self.assertEqual(result["status"], "infeasible")
        self.assertIsNone(result["selected"])
        with self.assertRaises(ValueError):
            c.optimize(DOC, self.folder)
        self.assertEqual([p.name for p in self.folder.iterdir()], ["report.json"])

    def test_no_pass_on_budget(self):
        with patch.object(c, "_trial", return_value=False) as trial:
            result = c.optimize(DOC, self.folder)
        self.assertEqual(trial.call_count, 6)
        self.assertEqual(result["status"], "budget")
        self.assertIsNone(result["selected"])
        self.assertEqual([p.name for p in self.folder.iterdir()], ["report.json"])

    def test_stop_on_solver_error(self):
        with patch.object(c, "_trial", side_effect=ValueError("Invalid mesh")) as trial:
            result = c.optimize(DOC, self.folder)
        self.assertEqual(trial.call_count, 1)
        self.assertEqual(result["status"], "inconclusive")
        self.assertIsNone(result["selected"])
        self.assertEqual([p.name for p in self.folder.iterdir()], ["report.json"])

    def test_fem_forces_thicker_design(self):
        import cadquery as cq
        import trimesh

        # The nominal 14 mm displacement is 1.906 mm. The quadratic FEM
        # solution exceeds 1.91 mm, which should trigger a larger trial.
        doc = {**DOC, "maxDeflection": 1.91}
        result = c.optimize(doc, self.folder, 14)
        self.assertEqual(result["status"], "passed", result["reason"])
        self.assertFalse(result["baseline"]["analyticalPass"])
        proposed = result["suggestion"]
        self.assertTrue(proposed["analyticalPass"])
        self.assertGreater(proposed["checks"][-1]["displacement"], 1.91)
        self.assertFalse(proposed["checks"][-1]["passed"])
        best = result["selected"]
        self.assertEqual(best["thickness"], 15)
        coarse, fine = best["checks"]
        self.assertTrue(coarse["passed"] and fine["passed"])
        self.assertGreater(fine["elements"], coarse["elements"])
        self.assertLess(fine["peak"], 20)
        self.assertLess(fine["displacement"], 1.91)
        self.assertTrue(
            math.isclose(best["deflection"], fine["displacement"], rel_tol=0.05)
        )

        def load(name):
            return json.loads((self.folder / name).read_text())

        self.assertEqual(load("report.json"), result)
        self.assertEqual(load("design.json"), {**doc, "thickness": 15})
        field = load("field.json")
        self.assertAlmostEqual(field["reaction"][2], 147.1, places=5)
        self.assertEqual(len(field["stress"]), len(field["triangles"]))
        self.assertEqual(field["elements"], fine["elements"])
        solid = (
            cq.importers.importStep(str(self.folder / "selected.step")).solids().val()
        )
        self.assertTrue(solid.isValid())
        self.assertAlmostEqual(solid.Volume(), 80 * 24 * 15)
        self.assertLess(solid.Center().Length, 1e-6)
        mesh = trimesh.load(self.folder / "selected.stl")
        self.assertTrue(mesh.is_watertight)
        self.assertAlmostEqual(mesh.volume, solid.Volume())
        print("Rejected 14 mm by FEM. Two-mesh 15 mm result", fine)


if __name__ == "__main__":
    unittest.main()
