"""Checked STEP round trips, edited curved geometry, contacts and clearance."""

import math
import tempfile
import unittest
from pathlib import Path
from unittest.mock import patch

import cadquery as cq
import opt_geometry as geometry
import trimesh


def box(size, x=0, y=0, z=0):
    return cq.Workplane("XY").box(size, size, size).val().translate((x, y, z))


def edit(part, axis, value, kind="size", anchor="center"):
    return {"part": part, "axis": axis, "value": value, "kind": kind, "anchor": anchor}


class GeometryTests(unittest.TestCase):
    def setUp(self):
        temp = tempfile.TemporaryDirectory()
        self.addCleanup(temp.cleanup)
        self.folder = Path(temp.name)
        self.input = self.folder / "before.step"

    def test_curved_affine_edit_moving_pin_and_round_trip(self):
        plate = (
            cq.Workplane("XY")
            .box(60, 40, 6)
            .faces(">Z")
            .workplane()
            .center(6, -3)
            .hole(8)
            .solids()
            .val()
        )
        pin = cq.Workplane("XY").cylinder(12, 3).translate((6, -3, 0)).solids().val()
        foot = box(2, z=-15)
        cq.Compound.makeCompound([plate, pin, foot]).exportStep(str(self.input))
        original = geometry.load(self.input)
        old = geometry.describe(original)
        self.assertEqual([s["id"] for s in old], [1, 2, 3])
        self.assertAlmostEqual(old[0]["volume"], (60 * 40 - 16 * math.pi) * 6)
        self.assertAlmostEqual(old[1]["volume"], 12 * 9 * math.pi)
        self.assertTrue(geometry.evaluate(original, {"clearance": 1})["passed"])
        self.assertFalse(geometry.evaluate(original, {"clearance": 1.1})["passed"])
        edits = [
            edit(1, "x", 2, "offset"),
            edit(1, "x", 90, anchor="min"),
            edit(1, "z", 4, anchor="max"),
        ]
        # Pin is now embedded in the plate. Move it to the resized bore.
        embedded = geometry.transform(original, edits)
        collision = geometry.evaluate(embedded, {})
        self.assertFalse(collision["passed"])
        self.assertAlmostEqual(
            collision["distances"][0]["overlap"], math.pi * 9 * 4, places=5
        )
        edits.append(edit(2, "x", 20, "offset"))
        changed = geometry.transform(original, edits)
        new = geometry.describe(changed)
        self.assertEqual(old, geometry.describe(original))
        self.assertEqual(new[2], old[2])
        self.assertAlmostEqual(new[0]["volume"], old[0]["volume"], places=5)
        self.assertAlmostEqual(new[0]["min"][0], -28, places=5)
        self.assertAlmostEqual(new[0]["max"][0], 62, places=5)
        self.assertAlmostEqual(new[0]["min"][2], -1, places=5)
        self.assertAlmostEqual(new[0]["max"][2], 3, places=5)
        self.assertNotEqual(geometry.describe(embedded), new)
        # The oval hole has radii 6 and 4 mm. Both its centre and its
        # horizontal radius changed. Volume alone would miss this change.
        self.assertFalse(changed[0].isInside((31, -3, 0)))
        self.assertTrue(changed[0].isInside((26, 2, 0)))
        self.assertTrue(changed[0].isInside((6, -3, 0)))
        rules = {
            "envelope": [90, 40, 22],
            "clearance": 2,
            "pairs": [{"a": 2, "b": 1, "min": 1, "max": 1}],
        }
        result = geometry.evaluate(changed, rules)
        self.assertTrue(result["passed"], result)
        self.assertEqual(len(result["distances"]), 3)
        self.assertAlmostEqual(result["distances"][0]["gap"], 1, places=5)
        self.assertFalse(
            geometry.evaluate(changed, {"envelope": [89, 40, 22]})["passed"]
        )
        geometry.save(changed, self.folder)
        after = geometry.load(self.folder / "selected.step")
        self.assertTrue(geometry.evaluate(after, rules)["passed"])
        self.assertFalse(after[0].isInside((31, -3, 0)))
        mesh = trimesh.load(self.folder / "selected.stl")
        self.assertTrue(mesh.is_watertight)
        self.assertEqual(len(mesh.split()), 3)
        self.assertTrue(
            math.isclose(mesh.volume, sum(row["volume"] for row in new), rel_tol=0.001)
        )
        with self.assertRaises(ValueError):
            geometry.save(changed, self.folder)

    def test_center_uniform_and_nonuniform(self):
        sphere = cq.Workplane("XY").sphere(5).translate((10, 20, 30)).solids().val()
        first = geometry.transform([sphere], [edit(1, axis, 15) for axis in "xyz"])
        self.assertEqual(first[0].Faces()[0].geomType(), "SPHERE")
        self.assertAlmostEqual(
            geometry.describe(first)[0]["volume"], 4 * math.pi * 7.5**3 / 3
        )
        edited = geometry.transform([sphere], [edit(1, "y", 12)])
        self.assertAlmostEqual(
            geometry.describe(edited)[0]["volume"],
            4 * math.pi * 5 * 6 * 5 / 3,
            places=5,
        )
        self.assertAlmostEqual(geometry.describe(edited)[0]["min"][1], 14, places=5)
        geometry.save(edited, self.folder)

    def test_contact_near_contact_and_interference(self):
        a, b = box(10), box(10, 10)
        pair = {"a": 1, "b": 2, "min": 0, "max": 0}
        self.assertTrue(
            geometry.evaluate([a, b], {"clearance": 5, "pairs": [pair]})["passed"]
        )
        self.assertFalse(geometry.evaluate([a, b], {"clearance": 1e-8})["passed"])
        c = geometry.transform([a, b], [edit(1, "x", 4, anchor="max")])
        self.assertTrue(geometry.evaluate(c, {"pairs": [pair]})["passed"])
        moved = geometry.transform([a, b], [edit(2, "x", 0.125, "offset")])
        self.assertFalse(geometry.evaluate(moved, {"pairs": [pair]})["passed"])
        self.assertTrue(geometry.evaluate(moved, {"clearance": 0.125})["passed"])
        for other, expected in [(box(10, 9.999), 0.1), (box(2), 8), (a, 1000)]:
            check = geometry.evaluate([a, other], {"pairs": [pair]})
            self.assertFalse(check["passed"])
            self.assertAlmostEqual(check["distances"][0]["overlap"], expected)
            self.assertEqual(check["distances"][0]["gap"], 0)
        # A microscopic sliver can be suppressed by the kernel. A resolved
        # overlap or an explicit refusal are both acceptable, never a pass.
        try:
            self.assertFalse(geometry.evaluate([a, box(10, 10 - 1e-8)], {})["passed"])
        except ValueError as exc:
            self.assertIn("tolerance", str(exc))

    def test_order_and_no_partial_export(self):
        assembly = [box(4, 8), box(4, -8)]
        with (
            patch.object(geometry, "load", return_value=assembly[::-1]),
            self.assertRaises(ValueError),
        ):
            geometry.save(assembly, self.folder)
        self.assertFalse(any(self.folder.iterdir()))
        cq.Compound.makeCompound(assembly).exportStep(str(self.input), outputUnit="M")
        restored = geometry.load(self.input)
        self.assertEqual(len(restored), 2)
        self.assertAlmostEqual(geometry.describe(restored)[0]["max"][0], 10)
        self.assertAlmostEqual(geometry.describe(restored)[1]["min"][0], -10)

    def test_reject_bad_inputs(self):
        a, b = box(10), box(10, 15)
        for changes in [
            [edit(1, "z", 0)],
            [edit(0, "x", 4)],
            [edit(3, "x", 10)],
            [edit(1, "X", 1)],
            [edit(1, "x", True)],
            [edit(1, "x", 1, anchor="invalid")],
            [edit(1, "x", math.inf)],
            [edit(1, "x", 1), edit(1, "x", 2)],
            [{**edit(1, "x", 2), "extra": True}],
        ]:
            with self.assertRaises(ValueError):
                geometry.transform([a, b], changes)
        pair = {"a": 1, "b": 2, "min": 2}
        for rules in [
            {"clearance": -1},
            {"clearance": math.nan},
            {"clearance": True},
            {"envelope": [1, 2]},
            {"envelope": [1, 2, 0]},
            {"pairs": [{**pair, "max": 1}]},
            {"pairs": [pair, {**pair, "a": 2, "b": 1}]},
            {"pairs": [{**pair, "b": 1}]},
            {"pairs": [{**pair, "b": 3}]},
            {"pairs": [{**pair, "min": False}]},
            {"pairs": [{**pair, "minGap": 4}]},
            {"ignored": True},
        ]:
            with self.assertRaises(ValueError):
                geometry.evaluate([a, b], rules)
        for shapes in (
            [],
            [a] * 33,
            [a.Faces()[0]],
            [cq.Shape.cast(a.wrapped.Reversed())],
        ):
            with self.assertRaises(ValueError):
                geometry.describe(shapes)
        cq.Compound.makeCompound([a, b.Faces()[0]]).exportStep(str(self.input))
        with self.assertRaises(ValueError):
            geometry.load(self.input)


if __name__ == "__main__":
    unittest.main()
