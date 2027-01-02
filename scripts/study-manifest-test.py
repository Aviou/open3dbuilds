"""Integrity checks for the extracted study directory. Requires only Python."""

import hashlib
import json
import subprocess
import sys
import tempfile
import unittest
from pathlib import Path

import study_manifest as evidence


def write(path, value):
    path.write_text(json.dumps(value), encoding="utf-8")


class Proof(unittest.TestCase):
    def setUp(self):
        tmp = tempfile.TemporaryDirectory()
        self.addCleanup(tmp.cleanup)
        root = Path(tmp.name)
        self.source = root / "models"
        self.out = root / "results"
        self.source.mkdir()
        self.out.mkdir()
        self.first = self.source / "0.step"
        self.first.write_bytes(b"fixture input")
        self.manifest = self.out / "manifest.json"

    def fixture(self, *, count=1, loads=0, parts=0, demo=False):
        study = {"schema": evidence.STUDY, "cases": [{}] * loads}
        if count > 1:
            study["variants"] = [{"diameter": k + 1} for k in range(count)]
            for k in range(1, count):
                (self.source / f"{k}.step").write_text(f"model {k}")
        write(self.out / "study.json", study)
        write(
            self.out / "report.json",
            {
                "schema": evidence.STUDY,
                "status": "minimum" if parts else "infeasible",
                "selected": {"index": 0} if parts else None,
            },
        )
        if parts:
            write(self.out / "selected.json", {"parts": [{}] * parts})
            (self.out / "selected.step").write_bytes(b"assembly")
            (self.out / "selected.stl").write_bytes(b"mesh")
            if parts > 1:
                for i in range(1, parts + 1):
                    (self.out / f"selected-{i}.step").write_text(f"body {i}")
            for i in range(1, loads + 1):
                write(self.out / f"field-{i}.json", {"reaction": [0, 0, i]})
        if demo:
            (self.out / "original.step").write_bytes(self.first.read_bytes())
        return study

    def cli(self, *args, code=0):
        result = subprocess.run(
            [sys.executable, evidence.__file__, self.out, *args],
            capture_output=True,
            text=True,
            check=False,
        )
        self.assertEqual(result.returncode, code, result.stderr)
        return result.stdout

    def test_external_input_cli_and_exact_bytes(self):
        study = self.fixture(loads=1)
        result = evidence.record(self.source, study, self.out)
        self.assertEqual(result["schema"], "open3d/study-evidence@1")
        self.assertEqual(set(result["files"]), {"study.json", "report.json"})
        self.assertEqual(
            result["sources"],
            {"0.step": hashlib.sha256(self.first.read_bytes()).hexdigest()},
        )
        self.assertIn("0/1 STEP inputs", self.cli())
        renamed = self.first.with_name("custom.stp")
        self.first.rename(renamed)
        self.assertIn("1/1 STEP inputs", self.cli("--source", renamed))
        renamed.write_bytes(b"new revision")
        self.cli("--source", renamed, code=2)
        self.assertEqual(evidence.verify(self.out), result)

    def test_demo_requires_matching_original(self):
        study = self.fixture(parts=3, loads=2, demo=True)
        result = evidence.record(self.source, study, self.out)
        self.assertIn("1/1 STEP inputs", self.cli())
        self.assertEqual(len(result["files"]), 11)
        original = self.out / "original.step"
        original.write_bytes(b"wrong board")
        result["files"]["original.step"] = hashlib.sha256(
            original.read_bytes()
        ).hexdigest()
        write(self.manifest, result)
        with self.assertRaisesRegex(ValueError, "original"):
            evidence.verify(self.out)

    def test_variant_directory(self):
        study = self.fixture(count=3, parts=1)
        write(self.source / "study.json", study)
        result = evidence.record(self.source, study, self.out)
        self.assertEqual(evidence.verify(self.out, self.source), result)
        self.assertIn("3/3 STEP inputs", self.cli("--source", self.source))
        with self.assertRaises(ValueError):
            evidence.verify(self.out, self.first)
        extra = self.source / "3.step"
        extra.write_bytes(b"stale")
        with self.assertRaises(ValueError):
            evidence.verify(self.out, self.source)
        extra.unlink()
        (self.source / "2.step").write_bytes(b"mutated")
        with self.assertRaises(ValueError):
            evidence.verify(self.out, self.source)
        (self.source / "2.step").unlink()
        with self.assertRaises(ValueError):
            evidence.verify(self.out, self.source)

    def test_gauge_is_an_external_input_even_for_examples(self):
        study = self.fixture(parts=2, demo=True)
        study["gauge"] = {}
        write(self.out / "study.json", study)
        gauge = self.source / "gauge.step"
        with self.assertRaises(ValueError):
            evidence.record(self.source, study, self.out)
        gauge.write_bytes(b"fit gauge")
        result = evidence.record(self.source, study, self.out)
        self.assertEqual(set(result["sources"]), {"0.step", "gauge.step"})
        self.assertEqual(
            result["sources"]["gauge.step"],
            hashlib.sha256(gauge.read_bytes()).hexdigest(),
        )
        self.assertNotIn("gauge.step", result["files"])
        self.assertIn("1/2 STEP inputs", self.cli())
        self.assertIn("2/2 STEP inputs", self.cli("--source", self.source))
        self.cli("--source", self.first, code=2)
        gauge.write_bytes(b"updated geometry")
        with self.assertRaises(ValueError):
            evidence.verify(self.out, self.source)
        gauge.unlink()
        with self.assertRaises(ValueError):
            evidence.verify(self.out, self.source)
        (self.out / "gauge.step").write_bytes(b"fit gauge")
        with self.assertRaises(ValueError):
            evidence.verify(self.out)

    def test_gauge_and_multiple_variants(self):
        study = self.fixture(count=2, parts=1)
        (self.source / "gauge.step").write_bytes(b"gauge")
        with self.assertRaises(ValueError):
            evidence.record(self.source, study, self.out)
        study["gauge"] = {}
        write(self.out / "study.json", study)
        evidence.record(self.source, study, self.out)
        self.assertIn("0/3 STEP inputs", self.cli())
        self.assertIn("3/3 STEP inputs", self.cli("--source", self.source))

    def test_changed_missing_stale_files(self):
        result = evidence.record(self.source, self.fixture(parts=2, loads=4), self.out)
        for name in result["files"]:
            with self.subTest(name=name):
                path = self.out / name
                old = path.read_bytes()
                path.write_bytes(old + b" ")
                with self.assertRaises(ValueError):
                    evidence.verify(self.out)
                path.unlink()
                with self.assertRaises(ValueError):
                    evidence.verify(self.out)
                path.write_bytes(old)
        self.assertEqual(evidence.verify(self.out), result)
        (self.out / "unexpected.step").write_bytes(b"stale")
        with self.assertRaises(ValueError):
            evidence.verify(self.out)

    def test_manifest_cannot_add_paths_or_hide_missing_files(self):
        data = evidence.record(self.source, self.fixture(parts=2), self.out)
        for group, name in [("sources", "0.step"), ("files", "selected-2.step")]:
            original = data[group][name]
            altered = dict(data[group])
            del altered[name]
            for bad in (
                altered,
                {**altered, "../0.step": original},
                {**altered, name: original.upper()},
            ):
                write(self.manifest, {**data, group: bad})
                with self.assertRaises(ValueError):
                    evidence.verify(self.out)
        self.manifest.write_text('{"files":{},' + json.dumps(data)[1:])
        with self.assertRaises(ValueError):
            evidence.verify(self.out)
        # Even if the manifest omits it too, a required individual solid may not disappear.
        del data["files"]["selected-2.step"]
        (self.out / "selected-2.step").unlink()
        write(self.manifest, data)
        with self.assertRaises(ValueError):
            evidence.verify(self.out)

    def test_no_following_links(self):
        study = self.fixture(parts=1)
        evidence.record(self.source, study, self.out)
        output = self.out / "selected.step"
        real = self.source.parent / "same-bytes"
        output.rename(real)
        output.symlink_to(real)
        with self.assertRaises(ValueError):
            evidence.verify(self.out)

    def test_refuse_stale_reseal_or_partial_record(self):
        study = self.fixture(parts=2, loads=1)
        with self.assertRaises(ValueError):
            evidence.record(self.source, {**study, "cases": []}, self.out)
        field = self.out / "field-1.json"
        field.unlink()
        with self.assertRaises(ValueError):
            evidence.record(self.source, study, self.out)
        self.assertFalse(self.manifest.exists())
        write(field, {"ok": True})
        evidence.record(self.source, study, self.out)
        before = self.manifest.read_bytes()
        with self.assertRaises(ValueError):
            evidence.record(self.source, study, self.out)
        self.assertEqual(before, self.manifest.read_bytes())


if __name__ == "__main__":
    unittest.main()
