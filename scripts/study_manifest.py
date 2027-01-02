"""Check extracted design-search files against their SHA-256 manifest.

The manifest records byte consistency. It cannot authenticate an author or
prove engineering correctness. Retain a trusted copy for comparison.
"""

import argparse
import hashlib
import json
import re
import stat
from pathlib import Path

SCHEMA = "open3d/study-evidence@1"
STUDY = "open3d/design-search@1"
MANIFEST = "manifest.json"


def _require(ok, message):
    if not ok:
        raise ValueError(message)


def _unique(items):
    values = dict(items)
    _require(len(values) == len(items), "Duplicate JSON field")
    return values


def _regular(path):
    try:
        info = path.lstat()
    except OSError as exc:
        raise ValueError(f"Missing file {path.name}") from exc
    _require(
        stat.S_ISREG(info.st_mode) and info.st_size > 0,
        f"Expected a nonempty regular file {path.name}",
    )
    return info.st_size


def _json(path, maximum):
    _require(_regular(path) <= maximum, f"Oversized file {path.name}")
    try:
        value = json.loads(path.read_text(encoding="utf-8"), object_pairs_hook=_unique)
    except (OSError, ValueError, RecursionError) as exc:
        raise ValueError(f"Invalid JSON in {path.name}") from exc
    _require(isinstance(value, dict), f"Expected a JSON object in {path.name}")
    return value


def _digest(path):
    _regular(path)
    try:
        with path.open("rb") as stream:
            return hashlib.file_digest(stream, "sha256").hexdigest()
    except OSError as exc:
        raise ValueError(f"Cannot read file {path.name}") from exc


def _entries(folder):
    _require(folder.is_dir() and not folder.is_symlink(), "Choose a regular directory")
    try:
        return {p.name for p in folder.iterdir()}
    except OSError as exc:
        raise ValueError("Cannot list directory") from exc


def _layout(destination, recording=None):
    """Derive permissible names from bounded counts. Never join paths supplied by a manifest."""
    actual = _entries(destination)
    study = _json(destination / "study.json", 1024**2)
    report = _json(destination / "report.json", 32 * 1024**2)
    _require(
        study.get("schema") == report.get("schema") == STUDY, "Unexpected study version"
    )
    if recording is not None:
        _require(study == recording, "Stored study differs from the submitted study")
    variants = study.get("variants", [{}])
    cases = study.get("cases")
    _require(
        isinstance(variants, list) and 1 <= len(variants) <= 24, "Check variant count"
    )
    _require(isinstance(cases, list) and len(cases) <= 4, "Check load case count")
    sources = {f"{i}.step" for i in range(len(variants))}
    if "gauge" in study:
        sources.add("gauge.step")
    names = {"report.json", "study.json"}
    _require("selected" in report, "Missing selection status")
    if report["selected"] is not None:
        _require(isinstance(report["selected"], dict), "Invalid selected result")
        names.update({"selected.step", "selected.stl", "selected.json"})
        parts = _json(destination / "selected.json", 64 * 1024**2).get("parts")
        _require(
            isinstance(parts, list) and 1 <= len(parts) <= 32,
            "Check selected part count",
        )
        if len(parts) > 1:
            names.update(f"selected-{i + 1}.step" for i in range(len(parts)))
        names.update(f"field-{i + 1}.json" for i in range(len(cases)))
    if "original.step" in actual:
        names.add("original.step")
    expected = names if recording is not None else names | {MANIFEST}
    _require(actual == expected, "Missing, stale or unexpected study files")
    return sources, names


def _sources(source, names):
    if source.is_file():
        _require(names == {"0.step"}, "Supply a directory containing all STEP inputs")
        return {"0.step": _digest(source)}
    actual = {
        name for name in _entries(source) if name.lower().endswith((".step", ".stp"))
    }
    _require(
        actual == names,
        "Expected the numbered STEP inputs and gauge.step only for a gauge study",
    )
    return {name: _digest(source / name) for name in sorted(names)}


def _original(outputs, inputs):
    if "original.step" in outputs:
        _require(
            outputs["original.step"] == inputs["0.step"],
            "Bundled original differs from input 0",
        )


def record(source: Path, study: dict, destination: Path) -> dict:
    """Write once after completing every output, including any bundled original."""
    _require(isinstance(study, dict), "Expected a study object")
    sources, files = _layout(destination, study)
    inputs = _sources(source, sources)
    outputs = {name: _digest(destination / name) for name in sorted(files)}
    _original(outputs, inputs)
    result = {"schema": SCHEMA, "sources": inputs, "files": outputs}
    try:
        with (destination / MANIFEST).open("x", encoding="utf-8") as stream:
            json.dump(result, stream, indent=2, sort_keys=True)
            stream.write("\n")
    except OSError as exc:
        raise ValueError("Cannot create manifest") from exc
    return result


def verify(destination: Path, source: Path | None = None) -> dict:
    """Verify all output bytes, the embedded original and any supplied external inputs."""
    sources, files = _layout(destination)
    data = _json(destination / MANIFEST, 32768)
    _require(
        set(data) == {"schema", "sources", "files"} and data["schema"] == SCHEMA,
        "Invalid manifest schema",
    )
    for group, names in (("sources", sources), ("files", files)):
        values = data[group]
        _require(
            isinstance(values, dict) and set(values) == names,
            f"Unexpected manifest {group}",
        )
        _require(
            all(
                isinstance(v, str) and re.fullmatch(r"[a-f0-9]{64}", v)
                for v in values.values()
            ),
            "Invalid SHA-256 digest",
        )
    for name in sorted(files):
        _require(
            _digest(destination / name) == data["files"][name], f"Changed file {name}"
        )
    _original(data["files"], data["sources"])
    if source is not None:
        _require(
            _sources(source, sources) == data["sources"],
            "External input differs from manifest",
        )
    return data


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("output", type=Path)
    parser.add_argument(
        "--source",
        type=Path,
        help="Original STEP or directory with numbered variants and any required gauge.step",
    )
    args = parser.parse_args()
    try:
        data = verify(args.output, args.source)
    except ValueError as exc:
        parser.error(str(exc))
    count = len(data["sources"])
    checked = count if args.source else int("original.step" in data["files"])
    print(
        f"Verified {len(data['files'])} output files and {checked}/{count} STEP inputs."
    )
    if checked < count:
        print("External inputs unchecked. Supply --source to verify their bytes.")


if __name__ == "__main__":
    main()
