"""Static support checks on disposable CAD solids and real STEP round trips."""

import math
import tempfile
import unittest
from pathlib import Path

import cadquery as cq
import opt_geometry as cad
import opt_stability as stability

EMPTY = {"margin": 0, "loads": []}


def block(x, y, z, center):
    return cq.Workplane("XY").box(x, y, z).val().translate(center)


class StabilityTests(unittest.TestCase):
    def test_hanging_payload_and_base_search(self):
        base = block(20, 40, 5, (0, 0, 2.5))
        top = block(60, 40, 2, (0, 0, 6))
        spec = {"margin": 2, "loads": [{"mass": 10, "point": [24, 0, 1]}]}
        bare = stability.evaluate([base, top], [1, 1], EMPTY)
        self.assertAlmostEqual(bare["margin"], 10)
        self.assertAlmostEqual(bare["massGrams"], 8.8)
        bad = stability.evaluate([base, top], [1, 1], spec)
        self.assertFalse(bad["passed"])
        self.assertAlmostEqual(bad["center"][0], 240 / 18.8)
        self.assertAlmostEqual(bad["center"][2], (4 * 2.5 + 4.8 * 6 + 10) / 18.8)
        self.assertAlmostEqual(bad["margin"], 10 - 240 / 18.8)
        self.assertEqual(len(bad["hull"]), 4)
        heavier = stability.evaluate([base, top], [1, 3], spec)
        self.assertGreater(heavier["margin"], 0)
        self.assertAlmostEqual(heavier["margin"], 10 - 240 / 28.4)
        self.assertFalse(heavier["passed"])
        selected = cad.transform(
            [base, top], [{"part": 1, "kind": "size", "axis": "x", "value": 40}]
        )
        with tempfile.TemporaryDirectory() as tmp:
            folder = Path(tmp)
            cad.save(selected, folder)
            good = stability.evaluate(cad.load(folder / "selected.step"), [1, 1], spec)
        self.assertTrue(good["passed"], good)
        self.assertEqual(good["violations"], [])
        self.assertAlmostEqual(good["margin"], 20 - 240 / 22.8)
        self.assertAlmostEqual(good["groundZ"], 0)

    def test_two_feet_and_one_lifted(self):
        top = block(60, 40, 2, (0, 0, 6))
        left = block(4, 12, 5, (-20, 0, 2.5))
        right = block(4, 12, 5, (20, 0, 2.5))
        result = stability.evaluate([left, right, top], [1, 1, 1], EMPTY)
        self.assertTrue(result["passed"])
        self.assertAlmostEqual(result["margin"], 6)
        self.assertEqual(
            sorted(result["hull"]), [[-22, -6], [-22, 6], [22, -6], [22, 6]]
        )
        # Remains attached to the top but its sole is 0.1 mm above ground.
        lifted = block(4, 12, 4.9, (20, 0, 2.55))
        check = stability.evaluate([left, lifted, top], [1, 1, 1], EMPTY)
        self.assertFalse(check["passed"])
        self.assertLess(check["margin"], -17)
        self.assertAlmostEqual(max(point[0] for point in check["hull"]), -18)

    def test_round_foot_and_spline_contact(self):
        ring = (
            cq.Workplane("XY")
            .circle(10)
            .circle(3)
            .extrude(5)
            .solids()
            .val()
            .translate((40, -15, 8))
        )
        r = stability.evaluate([ring], [1.7], EMPTY)
        self.assertTrue(r["passed"])
        self.assertAlmostEqual(r["center"][0], 40)
        self.assertAlmostEqual(r["center"][1], -15)
        self.assertAlmostEqual(r["groundZ"], 8)
        self.assertAlmostEqual(r["margin"], 10 * math.cos(math.pi / 128), places=5)
        self.assertLess(r["margin"], 10)
        self.assertAlmostEqual(r["massGrams"], math.pi * (100 - 9) * 5 * 1.7 / 1000)
        ellipse = cad.transform(
            [ring], [{"part": 1, "kind": "size", "axis": "x", "value": 12}]
        )
        check = stability.evaluate(ellipse, [1.7], EMPTY)
        self.assertTrue(check["passed"])
        self.assertGreater(check["margin"], 5.98)
        self.assertLessEqual(check["margin"], 6)
        self.assertAlmostEqual(check["massGrams"], r["massGrams"] * 0.6, places=5)

    def test_rotated_base_and_neutral_edge(self):
        plate = block(10, 10, 10, (0, 0, 5))
        edge = stability.evaluate(
            [plate], [1], {"margin": 0, "loads": [{"mass": 1, "point": [10, 0, 5]}]}
        )
        self.assertAlmostEqual(edge["margin"], 0)
        self.assertFalse(edge["passed"])
        turned = plate.rotate((0, 0, 0), (0, 0, 1), 45)
        check = stability.evaluate([turned], [1], EMPTY)
        self.assertAlmostEqual(check["margin"], 5)
        self.assertEqual(len(check["hull"]), 4)

    def test_no_invented_support(self):
        a = block(10, 10, 10, (0, 0, 5))
        for shape in [block(2, 2, 2, (0, 0, 12)), block(2, 2, 2, (20, 0, 1))]:
            with self.assertRaisesRegex(ValueError, "connected"):
                stability.evaluate([a, shape], [1, 1], EMPTY)
        with self.assertRaisesRegex(ValueError, "interference"):
            stability.evaluate([a, a], [1, 1], EMPTY)
        sphere = cq.Workplane("XY").sphere(10).solids().val()
        for solid in (sphere, a.rotate((0, 0, 0), (1, 0, 0), 30)):
            with self.assertRaisesRegex(ValueError, "horizontal support"):
                stability.evaluate([solid], [1], EMPTY)

    def test_bad_parameters(self):
        for spec in [
            {},
            {"margin": 0, "loads": [], "extra": 2},
            {"margin": -1, "loads": []},
            {"margin": float("inf"), "loads": []},
            {"margin": True, "loads": []},
            {"margin": 1, "loads": None},
            {"margin": 0, "loads": [{"mass": 0, "point": [1, 2, 3]}]},
            {"margin": 0, "loads": [{"mass": 1, "point": [1, 2]}]},
            {"margin": 0, "loads": [{"mass": 1, "point": [1, 2, float("nan")]}]},
            {"margin": 0, "loads": [{"mass": 1, "point": [1, 2, 3]}] * 33},
        ]:
            with self.assertRaises(ValueError):
                stability.validate(spec)
        plate = block(10, 10, 1, (0, 0, 1))
        for densities in ([], [1, 2], [-1], [True], [float("inf")]):
            with self.assertRaises(ValueError):
                stability.evaluate([plate], densities, EMPTY)


if __name__ == "__main__":
    unittest.main()
