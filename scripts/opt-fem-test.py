"""Structural screening on real solids, load combinations and solver failures."""

import json
import math
import tempfile
import unittest
from pathlib import Path
from unittest.mock import patch

import cadquery as cq
import opt_fem as fem

AXIAL = {
    "parts": [1, 2],
    "fixed": "-x",
    "loaded": "+x",
    "force": [48, 0, 0],
    "young": 2400,
    "poisson": 0,
    "size": 3,
    "maxStress": 5,
    "maxDeflection": 0.1,
}


class Screening(unittest.TestCase):
    def setUp(self):
        tmp = tempfile.TemporaryDirectory()
        self.addCleanup(tmp.cleanup)
        self.folder = Path(tmp.name)
        self.parts = [
            cq.Solid.makeBox(20, 12, 8),
            cq.Solid.makeBox(20, 12, 8, (20, 0, 0)),
        ]

    def test_strict_contract(self):
        self.assertEqual(fem.validate([], 1), [])
        for cases in ([], [AXIAL] * 5, "invalid", [False], [{}]):
            with self.assertRaises(ValueError):
                fem.check(self.parts, cases, self.folder)
        for changes in (
            {"name": "unrecognized"},
            {"parts": []},
            {"parts": [0]},
            {"parts": [3]},
            {"parts": [True]},
            {"parts": [2, 2]},
            {"loaded": "xy"},
            {"loaded": "-x"},
            {"loaded": ["+x", [0, 0, 0], [1, 0, 1]]},
            {"fixed": ["-x", [0, 0, 0], [0, 2, float("inf")]]},
            {"force": [0, 0, 0]},
            {"force": [0, 0]},
            {"force": [0, 0, True]},
            {"force": [0, 0, float("nan")]},
            {"young": 0},
            {"poisson": -1},
            {"poisson": 0.5},
            {"size": 0.1},
            {"maxStress": -1},
            {"maxDeflection": 0},
        ):
            with self.subTest(changes=changes), self.assertRaises(ValueError):
                fem.validate([{**AXIAL, **changes}], 2)
        (self.folder / "existing").touch()
        with self.assertRaises(ValueError):
            fem.check(self.parts, [AXIAL], self.folder)
        self.assertTrue((self.folder / "existing").exists())

    def test_bonded_load_path_and_local_patch(self):
        # The +X extremum is on the second solid while -X is on the first.
        # With zero Poisson ratio the uniaxial bar solution is exact.
        single = {
            **AXIAL,
            "parts": [1],
            "loaded": ["+x", [19.99, 0, 0], [20.01, 12, 8]],
            "force": [24, 0, 0],
        }
        original = [s.Volume() for s in self.parts]
        result = fem.check(self.parts, [AXIAL, single], self.folder)
        self.assertTrue(result["passed"])
        self.assertEqual(result["violations"], [])
        self.assertEqual([s.Volume() for s in self.parts], original)
        self.assertEqual(len(result["cases"]), 2)
        for i, (force, length) in enumerate([(48, 40), (24, 20)], 1):
            case = result["cases"][i - 1]
            coarse, fine = case["checks"]
            self.assertGreater(fine["elements"], coarse["elements"])
            self.assertLessEqual(case["relativeDisplacementChange"], 0.05)
            for row in (coarse, fine):
                self.assertTrue(row["passed"])
                self.assertAlmostEqual(row["area"], 96)
                self.assertAlmostEqual(row["peak"], force / 96)
                self.assertAlmostEqual(
                    row["displacement"], force * length / (2400 * 96)
                )
                self.assertAlmostEqual(row["reaction"][0], -force)
            field = json.loads((self.folder / f"field-{i}.json").read_text())
            self.assertEqual(field["peak"], fine["peak"])
            self.assertEqual(len(field["stress"]), len(field["triangles"]))
            self.assertEqual(len(field["motion"]), len(field["vertices"]))
            self.assertAlmostEqual(max(pt[0] for pt in field["vertices"]), length)

    def test_no_case_skipped_after_rejected_load(self):
        result = fem.check(
            self.parts,
            [
                {**AXIAL, "maxDeflection": 0.001},
                {**AXIAL, "maxStress": 0.1},
                {**AXIAL, "parts": [2, 1], "force": [-24, 0, 0]},
            ],
            self.folder,
        )
        self.assertFalse(result["passed"])
        self.assertIn("displacement", result["violations"][0])
        self.assertIn("stress", result["violations"][1])
        self.assertEqual(len(result["cases"]), 3)
        self.assertEqual([p.name for p in self.folder.iterdir()], ["field-3.json"])

    def test_asymmetric_perforated_three_part_joint(self):
        stock = self.parts[0]
        self.parts[0] = stock.cut(cq.Solid.makeCylinder(2, 20, (11, 4, -3))).Solids()[0]
        self.parts.append(cq.Solid.makeBox(12, 6, 8, (10, 12, 0)))
        case = {
            **AXIAL,
            "parts": [3, 2, 1],
            "force": [0, 0, -8],
            "maxStress": 50,
            "maxDeflection": 1,
        }
        result = fem.check(self.parts, [case], self.folder)
        self.assertTrue(result["passed"])
        row = result["cases"][0]["checks"][1]
        self.assertGreater(row["peak"], 0)
        self.assertTrue(math.isfinite(row["displacement"]))
        self.assertAlmostEqual(row["reaction"][2], 8)
        print("Three bonded components, drilled hole, transverse force", row)

    def test_patch_selects_one_of_two_ends(self):
        parts = [
            cq.Solid.makeBox(30, 20, 8),
            cq.Solid.makeBox(10, 8, 8, (30, 0, 0)),
            cq.Solid.makeBox(10, 8, 8, (30, 12, 0)),
        ]
        case = {
            **AXIAL,
            "parts": [1, 2, 3],
            "loaded": ["+x", [39.9, 0, 0], [40.1, 8, 8]],
            "force": [12, 0, 0],
            "maxStress": 50,
        }
        result = fem.check(parts, [case], self.folder)
        self.assertTrue(result["passed"])
        for row in result["cases"][0]["checks"]:
            self.assertAlmostEqual(row["area"], 64)
            self.assertAlmostEqual(row["reaction"][0], -12)

    def test_nonuniform_scale_and_step_roundtrip(self):
        from opt_geometry import load, transform

        stock = self.parts[0]
        self.parts[0] = stock.cut(cq.Solid.makeCylinder(2, 20, (11, 4, -3))).Solids()[0]
        resized = transform(
            self.parts,
            [{"part": 1, "kind": "size", "axis": "y", "value": 14, "anchor": "min"}],
        )
        with tempfile.TemporaryDirectory() as work:
            path = Path(work) / "assembly.step"
            cq.Compound.makeCompound(resized).exportStep(str(path))
            result = fem.check(load(path), [{**AXIAL, "maxStress": 100}], self.folder)
        self.assertTrue(result["passed"])
        self.assertAlmostEqual(result["cases"][0]["checks"][-1]["reaction"][0], -48)

    def test_unbondable_domains_and_mesh_budget(self):
        for offset in [(21, 0, 0), (19, 0, 0), (20, 12, 0), (20, 12, 8)]:
            parts = [self.parts[0], cq.Solid.makeBox(20, 12, 8, offset)]
            with self.subTest(offset=offset), self.assertRaises(ValueError):
                fem.check(parts, [AXIAL], self.folder)
        with self.assertRaisesRegex(ValueError, "budget"):
            fem.check(self.parts, [{**AXIAL, "size": 0.2}], self.folder)
        self.assertFalse(any(self.folder.iterdir()))

    def test_late_missing_patch_clears_earlier_field(self):
        missing = {**AXIAL, "loaded": ["+x", [60, -1, -1], [61, 12, 8]]}
        with self.assertRaisesRegex(ValueError, "Load 2"):
            fem.check(self.parts, [AXIAL, missing], self.folder)
        self.assertFalse(any(self.folder.iterdir()))

    def test_nonconvergent_mesh_stops_candidate(self):
        actual = fem._solve

        def perturbed(path, case, volume):
            result, surface = actual(path, case, volume)
            if case["size"] == 3:
                result["displacement"] *= 1.1
            return result, surface

        with (
            patch.object(fem, "_solve", perturbed),
            self.assertRaisesRegex(ValueError, "refinement"),
        ):
            fem.check(self.parts, [AXIAL], self.folder)
        self.assertFalse(any(self.folder.iterdir()))


if __name__ == "__main__":
    unittest.main()
