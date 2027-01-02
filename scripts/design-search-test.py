"""Finite CAD search across STEP, native variants, sampled mechanisms and loads."""

import json
import math
import tempfile
import unittest
from pathlib import Path
from unittest.mock import patch

import cadquery as cq
import design_search as search
import opt_geometry as cad

AXIAL = {
    "parts": [1],
    "fixed": "-x",
    "loaded": "+x",
    "force": [24, 0, 0],
    "young": 2400,
    "poisson": 0,
    "size": 3,
    "maxStress": 5,
    "maxDeflection": 0.1,
}


def variable(axis, values, parts=(1,), kind="size"):
    return {"kind": kind, "parts": list(parts), "axis": axis, "values": values}


def study(**options):
    return {
        "schema": search.SCHEMA,
        "objective": "mass",
        "density": 1.24,
        "rules": {"clearance": 0, "pairs": []},
        "variables": [],
        "cases": [],
        **options,
    }


class DesignSearch(unittest.TestCase):
    def setUp(self):
        tmp = tempfile.TemporaryDirectory()
        self.addCleanup(tmp.cleanup)
        root = Path(tmp.name)
        self.source, self.out = root / "models", root / "out"
        self.source.mkdir()
        self.out.mkdir()

    def model(self, *shapes, index=0):
        cq.Compound.makeCompound(list(shapes)).exportStep(
            str(self.source / f"{index}.step")
        )

    def read(self, name):
        return json.loads((self.out / name).read_text(encoding="utf-8"))

    def solve(self, doc):
        source_before = (self.source / "0.step").read_bytes()
        result = search.run(self.source, doc, self.out)
        self.assertEqual(self.read("report.json"), result)
        self.assertEqual(self.read("study.json"), doc)
        self.assertEqual((self.source / "0.step").read_bytes(), source_before)
        names = {"study.json", "report.json", "manifest.json"}
        if result["selected"] is not None:
            names.update({"selected.step", "selected.stl", "selected.json"})
            names.update(f"field-{i + 1}.json" for i in range(len(doc["cases"])))
            self.assertGreater((self.out / "selected.stl").stat().st_size, 84)
            restored = cad.load(self.out / "selected.step")
            if len(restored) > 1:
                for i, solid in enumerate(restored, 1):
                    name = f"selected-{i}.step"
                    names.add(name)
                    self.assertEqual(len(cad.load(self.out / name)), 1)
            self.assertEqual(
                self.read("selected.json")["parts"], cad.describe(restored)
            )
        self.assertEqual({p.name for p in self.out.iterdir()}, names)
        return result

    def test_gauge_requires_wider_bore_and_stays_out_of_export_and_mass(self):
        for i, diameter in enumerate([8, 10]):
            self.model(
                cq.Workplane("XY")
                .box(30, 30, 4)
                .faces(">Z")
                .workplane()
                .hole(diameter)
                .val(),
                index=i,
            )
        pin = cq.Solid.makeCylinder(4, 6, (0, 0, -3))
        pin.exportStep(str(self.source / "gauge.step"))
        spec = {
            "clearance": 0.5,
            "start": [0, 0, -12],
            "travel": [0, 0, 24],
            "samples": 5,
        }
        result = self.solve(
            study(variants=[{"d": 8}, {"d": 10}], objective="change", gauge=spec)
        )
        self.assertEqual(result["status"], "minimum")
        self.assertFalse(result["baseline"]["gauge"]["passed"])
        best = result["selected"]
        self.assertAlmostEqual(best["gauge"]["gap"], 1, places=5)
        self.assertEqual(best["values"], {"d": 10})
        self.assertEqual(len(self.read("selected.json")["parts"]), 1)
        self.assertAlmostEqual(
            best["mass"], 1.24 * 4 * (900 - math.pi * 25) / 1000, places=5
        )
        self.assertIn("gauge.step", self.read("manifest.json")["sources"])
        self.assertFalse((self.out / "gauge.step").exists())

    def test_slide_corrects_end_collision_and_preserves_rail_fit(self):
        doc = search.example("slide", self.source)
        result = self.solve(doc)
        self.assertEqual(result["status"], "minimum")
        self.assertEqual(len(result["rows"]), 12)
        self.assertEqual(
            [p["passed"] for p in result["baseline"]["poses"]], [True] * 4 + [False]
        )
        winner = result["selected"]
        self.assertEqual(winner["values"], {"v1": 1.5, "v2": 28})
        self.assertTrue(all(p["passed"] for p in winner["poses"]))
        data = self.read("selected.json")
        self.assertEqual(len(data["parts"]), 6)
        self.assertEqual(len(data["distances"]), 15)
        self.assertAlmostEqual(data["parts"][3]["min"][0], 33.5)
        for pair in data["distances"]:
            if pair["a"] in (2, 3) and pair["b"] == 5:
                self.assertAlmostEqual(pair["gap"], 0.5)

    def test_rotation_catches_mid_travel_collision_between_clear_endpoints(self):
        # Both cubes rise by 5 mm. Only the first also revolves about Z.
        self.model(
            cq.Solid.makeBox(2, 2, 2, (9, -1, -1)),
            cq.Solid.makeBox(2, 2, 2, (-1, 9, -1)),
        )
        doc = study(
            objective="change",
            densities=[1, 2],
            rules={"clearance": 0.5, "pairs": []},
            variables=[
                variable("y", [0, 2, 2.5], (2,), "offset"),
                variable("z", [2, 3], (1, 2)),
            ],
            motion=[
                {
                    "kind": "rotate",
                    "parts": [1],
                    "axis": "z",
                    "pivot": [0, 0, 0],
                    "travel": 180,
                    "samples": 3,
                },
                {
                    "kind": "slide",
                    "parts": [1, 2],
                    "axis": "z",
                    "travel": 5,
                    "samples": 3,
                },
            ],
        )
        raw = cad.load(self.source / "0.step")
        for t in (0, 1):
            self.assertTrue(
                cad.evaluate(search.at_pose(raw, doc["motion"], t), doc["rules"])[
                    "passed"
                ]
            )
        result = self.solve(doc)
        self.assertEqual(result["status"], "minimum")
        self.assertEqual(
            [p["passed"] for p in result["baseline"]["poses"]], [True, False]
        )
        winner = result["selected"]
        self.assertEqual(winner["values"], {"v1": 2.5, "v2": 2})
        self.assertAlmostEqual(winner["mass"], 0.024)
        self.assertAlmostEqual(winner["poses"][1]["gap"], 0.5)
        self.assertEqual(len(winner["poses"]), 3)
        larger = next(r for r in result["rows"] if r["values"] == {"v1": 2.5, "v2": 3})
        self.assertAlmostEqual(larger["mass"], 0.036)

    def test_bonded_drilled_members_require_both_load_cases(self):
        doc = search.example("bonded", self.source)
        result = self.solve(doc)
        self.assertEqual(result["status"], "minimum")
        self.assertEqual(result["baseline"]["status"], "rejected")
        self.assertEqual(result["selected"]["values"], {"v1": 10})
        self.assertTrue(all(r["status"] == "rejected" for r in result["rows"][:2]))
        members = cad.load(self.out / "selected.step")
        self.assertEqual(len(members), 2)
        for part in members:
            self.assertAlmostEqual(
                part.Volume(1e-12), (600 - math.pi * 2.5**2) * 10, places=3
            )
            self.assertFalse(part.isInside(part.Center()))
        cases = result["selected"]["fem"]["cases"]
        self.assertEqual(len(cases), 2)
        for i, case in enumerate(cases, 1):
            left, right = case["checks"]
            self.assertTrue(left["passed"] and right["passed"])
            self.assertGreater(right["elements"], left["elements"])
            field = self.read(f"field-{i}.json")
            self.assertEqual(field["peak"], right["peak"])
            self.assertLessEqual(
                field["displacement"], doc["cases"][i - 1]["maxDeflection"]
            )
            for component, force in zip(
                field["reaction"], doc["cases"][i - 1]["force"]
            ):
                self.assertAlmostEqual(component, -force, places=5)

    def test_numbered_variants_change_a_hole_without_changing_the_outline(self):
        variants = [{"diameter": d} for d in (4, 8, 6)]
        for i, v in enumerate(variants):
            plate = (
                cq.Workplane("XY")
                .box(30, 20, 5)
                .faces(">Z")
                .workplane()
                .hole(v["diameter"])
            )
            self.model(plate.val(), index=i)
        result = self.solve(study(variants=variants))
        self.assertEqual(result["status"], "minimum")
        self.assertEqual(result["selected"]["index"], 1)
        self.assertEqual(result["selected"]["values"], {"diameter": 8})
        self.assertAlmostEqual(
            result["selected"]["mass"], (600 - math.pi * 16) * 5 * 1.24 / 1000
        )
        plate = cad.load(self.out / "selected.step")[0]
        self.assertFalse(plate.isInside((3, 0, 0)))
        self.assertTrue(plate.isInside((5, 0, 0)))

    def test_count_change_cannot_claim_minimum(self):
        block = cq.Solid.makeBox(20, 12, 8)
        self.model(block)
        self.model(block, block.translate((24, 0, 0)), index=1)
        result = self.solve(study(variants=[{"count": 1}, {"count": 2}]))
        self.assertEqual(result["rows"][1]["status"], "error")
        self.assertNotEqual(result["status"], "minimum")
        self.assertEqual(result["selected"]["index"], 0)

    def test_stability_rejects_an_undersized_base_and_rechecks_selected_step(self):
        self.model(cq.Solid.makeBox(20, 20, 5, (-10, -10, 0)))
        doc = study(
            variables=[variable("x", [20, 30, 40])],
            stability={"margin": 2, "loads": [{"mass": 200, "point": [12, 0, 45]}]},
        )
        result = self.solve(doc)
        self.assertLess(result["baseline"]["stability"]["margin"], 0)
        self.assertEqual(result["status"], "minimum")
        self.assertEqual(result["selected"]["values"], {"v1": 30})
        self.assertGreater(result["selected"]["stability"]["margin"], 2)
        self.assertEqual(result["rows"][0]["status"], "rejected")

    def test_source_change_during_solve_releases_no_stale_files(self):
        self.model(cq.Solid.makeBox(20, 12, 8))
        actual = search._solve

        def change(frozen, doc, folder):
            self.model(cq.Solid.makeBox(18, 12, 8))
            return actual(frozen, doc, folder)

        with (
            patch.object(search, "_solve", side_effect=change),
            self.assertRaises(ValueError),
        ):
            search.run(self.source, study(), self.out)
        self.assertEqual(list(self.out.iterdir()), [])

    def test_infeasible_envelope_preserves_reports_only(self):
        self.model(cq.Solid.makeBox(20, 12, 8))
        doc = study(
            objective="compact",
            variables=[variable("z", [6, 8])],
            rules={"envelope": [20, 12, 5], "clearance": 0, "pairs": []},
        )
        result = self.solve(doc)
        self.assertEqual(result["status"], "infeasible")
        self.assertIsNone(result["selected"])
        with self.assertRaises(ValueError):
            search.run(self.source, doc, self.out)
        self.assertEqual(self.read("report.json"), result)

    def test_exhausted_trials_are_not_infeasibility(self):
        self.model(cq.Solid.makeBox(20, 12, 8))
        doc = study(
            variables=[variable("z", list(range(8, 9 + search.MAX_TRIALS)))],
            cases=[AXIAL],
        )
        failed = {
            "passed": False,
            "violations": ["Load 1: stress limit exceeded"],
            "cases": [],
        }
        with patch.object(search.fem, "check", return_value=failed):
            result = self.solve(doc)
        self.assertEqual(result["trials"], search.MAX_TRIALS)
        self.assertEqual(result["status"], "budget")
        self.assertEqual(sum(r["status"] == "budget" for r in result["rows"]), 1)
        self.assertEqual(result["rows"][-1]["status"], "rejected")
        self.assertIsNone(result["selected"])

    def test_wide_grid_keeps_a_verified_result_without_claiming_optimality(self):
        self.model(cq.Solid.makeBox(20, 12, 8))
        doc = study(variables=[variable("z", list(range(3, 26)))], cases=[AXIAL])

        def check(solids, cases, folder):
            ok = cad.describe(solids)[0]["size"][2] >= 20 - 1e-5
            if ok:
                (folder / "field-1.json").write_text(
                    json.dumps({"volume": solids[0].Volume()})
                )
            return {"passed": ok, "violations": [] if ok else ["Too thin"], "cases": []}

        with patch.object(search.fem, "check", side_effect=check):
            result = self.solve(doc)
        best = result["selected"]
        self.assertEqual(result["status"], "verified")
        self.assertEqual(result["trials"], search.MAX_TRIALS)
        self.assertGreaterEqual(best["values"]["v1"], 20)
        self.assertLess(best["values"]["v1"], 25)
        self.assertAlmostEqual(
            self.read("field-1.json")["volume"], 240 * best["values"]["v1"], places=4
        )
        self.assertTrue(any(row["status"] == "budget" for row in result["rows"]))

    def test_inconclusive_solver_cannot_emit_a_design(self):
        self.model(cq.Solid.makeBox(20, 12, 8))
        with patch.object(search.fem, "check", side_effect=ValueError("Invalid mesh")):
            result = self.solve(
                study(variables=[variable("x", [20, 21])], cases=[AXIAL])
            )
        self.assertEqual(result["status"], "inconclusive")
        self.assertTrue(all(r["status"] == "error" for r in result["rows"]))
        self.assertIsNone(result["selected"])

    def test_invalid_study_stops_before_search(self):
        self.model(cq.Solid.makeBox(20, 12, 8))
        move = {"kind": "slide", "parts": [1], "axis": "x", "travel": 10, "samples": 3}
        for bad in (
            {"objective": "unsupported"},
            {"density": float("inf")},
            {"densities": []},
            {"motion": [move, {**move, "samples": 4}]},
            {"motion": [{**move, "kind": "rotate"}]},
            {"variables": [variable("z", [True])]},
            {"variables": [variable("x", [20]), variable("x", [21])]},
            {
                "variables": [
                    variable("x", list(range(1, 18))),
                    variable("y", list(range(1, 18))),
                ]
            },
            {"variables": [variable("x", [1])], "variants": [{"width": 2}]},
            {"variants": [{"width": 2}, {"other": 3}]},
            {"variants": [{"script()": 3}]},
            {"cases": [{**AXIAL, "parts": [2]}]},
        ):
            with self.subTest(bad=bad), self.assertRaises(ValueError):
                search.run(self.source, study(**bad), self.out)
        self.assertEqual(list(self.out.iterdir()), [])


if __name__ == "__main__":
    unittest.main()
