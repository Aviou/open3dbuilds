"""Fit gauge regression on rigid STEP groups and sampled insertion paths."""

import math
import tempfile
import unittest
from pathlib import Path
from unittest.mock import patch

import cadquery as cq
import opt_gauge as gauge
import opt_geometry as cad

STATIC = {"clearance": 0, "start": [0, 0, 0], "travel": [0, 0, 0], "samples": 1}


def cube(x, y=0, z=0):
    return cq.Workplane("XY").box(2, 2, 2).val().translate((x, y, z))


class GaugeTests(unittest.TestCase):
    def test_ring_clearance_and_interference_after_step_import(self):
        ring = (
            cq.Workplane("XY")
            .circle(12)
            .circle(4.1)
            .extrude(2)
            .translate((0, 0, -1))
            .solids()
            .val()
        )
        pin = cq.Workplane("XY").cylinder(2, 4).solids().val()
        spec = {
            "clearance": 0.1,
            "start": [0, 0, -8],
            "travel": [0, 0, 16],
            "samples": 5,
        }
        with tempfile.TemporaryDirectory() as tmp:
            root = Path(tmp)
            ring.exportStep(str(root / "ring.step"))
            pin.exportStep(str(root / "pin.step"))
            design = cad.load(root / "ring.step")
            tool = cad.load(root / "pin.step")
        passed = gauge.evaluate(design, tool, spec)
        self.assertTrue(passed["passed"], passed)
        self.assertEqual(passed["violations"], [])
        self.assertEqual(passed["sample"], 3)
        self.assertEqual(passed["offset"], [0, 0, 0])
        self.assertAlmostEqual(passed["gap"], 0.1)
        self.assertEqual(passed["overlap"], 0)

        miss = gauge.evaluate(design, tool, {**spec, "start": [0.02, 0, -8]})
        self.assertFalse(miss["passed"])
        self.assertAlmostEqual(miss["gap"], 0.08)
        self.assertEqual(miss["overlap"], 0)
        self.assertIn("Sample 3/5, part 1, gauge 1", miss["violations"][0])
        self.assertIn("clearance", miss["violations"][0])

        oversized = cq.Workplane("XY").cylinder(2, 4.3).solids().val()
        hit = gauge.evaluate(design, [oversized], {**spec, "clearance": 0})
        self.assertFalse(hit["passed"])
        self.assertEqual(hit["sample"], 3)
        self.assertEqual(hit["gap"], 0)
        self.assertAlmostEqual(hit["overlap"], math.pi * (4.3**2 - 4.1**2) * 2)
        self.assertIn("overlap", hit["violations"][0])

    def test_midpoint_obstruction_and_unchanged_reference_pose(self):
        parts = [cube(0, 20), cube(0)]
        tools = [cube(5, 40), cube(5)]
        before = cad.describe(tools)
        spec = {
            "clearance": 0.1,
            "start": [-10, 0, 0],
            "travel": [10, 0, 0],
            "samples": 2,
        }
        endpoints = gauge.evaluate(parts, tools, spec)
        self.assertTrue(endpoints["passed"])
        self.assertAlmostEqual(endpoints["gap"], 3)
        middle = gauge.evaluate(parts, tools, {**spec, "samples": 3})
        self.assertFalse(middle["passed"])
        self.assertEqual(middle["part"], 2)
        self.assertEqual(middle["gauge"], 2)
        self.assertEqual(middle["sample"], 2)
        self.assertEqual(middle["offset"], [-5, 0, 0])
        self.assertAlmostEqual(middle["overlap"], 8)
        self.assertEqual(cad.describe(tools), before)

    def test_zero_clearance_and_tie_break(self):
        design, tool = [cube(0)], [cube(2)]
        touch = gauge.evaluate(design, tool, STATIC)
        self.assertTrue(touch["passed"])
        self.assertAlmostEqual(touch["gap"], 0)
        self.assertEqual(touch["overlap"], 0)
        for required in (1e-8, 0.2):
            check = gauge.evaluate(design, tool, {**STATIC, "clearance": required})
            self.assertFalse(check["passed"])
        deepest = gauge.evaluate(
            design, tool, {**STATIC, "travel": [-2, 0, 0], "samples": 3}
        )
        self.assertFalse(deepest["passed"])
        self.assertEqual(deepest["sample"], 3)
        self.assertEqual(deepest["offset"], [-2, 0, 0])
        self.assertAlmostEqual(deepest["overlap"], 8)

    def test_cross_group_only(self):
        # The reference components may overlap each other. Their internal fit
        # and the design's internal fit have no role in this measurement.
        result = gauge.evaluate([cube(0), cube(1)], [cube(20), cube(19)], STATIC)
        self.assertTrue(result["passed"])
        self.assertEqual((result["part"], result["gauge"]), (2, 2))
        self.assertAlmostEqual(result["gap"], 16)
        with (
            patch.object(cad, "_measure", side_effect=RuntimeError("kernel")),
            self.assertRaisesRegex(ValueError, "sample 1, part 1, gauge 1"),
        ):
            gauge.evaluate([cube(0)], [cube(5)], STATIC)

    def test_validation(self):
        for changed in [
            {"clearance": -1},
            {"clearance": float("inf")},
            {"clearance": True},
            {"start": [1, 2]},
            {"start": [0, 0, float("nan")]},
            {"travel": [1, 0, 0]},
            {"travel": [0, 0, 10001], "samples": 3},
            {"samples": 0},
            {"samples": 22},
            {"samples": True},
            {"unknown": 2},
        ]:
            with self.assertRaises(ValueError):
                gauge.validate({**STATIC, **changed})
        with self.assertRaises(ValueError):
            gauge.validate({})
        for parts, tools in (([], [cube(0)]), ([cube(0)], [])):
            with self.assertRaises(ValueError):
                gauge.evaluate(parts, tools, STATIC)


if __name__ == "__main__":
    unittest.main()
