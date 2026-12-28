"""Local bridge for browser exports. Only execute trusted projects."""

import argparse
import os
import json
import subprocess
import sys
import zipfile
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
ENGINE = ROOT / "vendor/cadquery/skills/open3dbuilds/scripts/engine.py"


def run(*args):
    subprocess.run([sys.executable, str(ENGINE), *args], check=True)


def main():
    if not ENGINE.exists():
        sys.exit("Run git submodule update --init first")
    if sys.argv[1:] == ["catalog"]:
        sys.path.insert(0, str(ENGINE.parent))
        from open3dbuilds.printers import presets

        public = {
            key: {k: item[k] for k in ("name", "bed", "nozzles")}
            for key, item in presets().items()
            if key != "common"
        }
        print(json.dumps(public, allow_nan=False))
        return
    if sys.argv[1:2] == ["engine"]:
        run(*sys.argv[2:])
        return
    p = argparse.ArgumentParser(description=__doc__)
    p.add_argument("source", type=Path)
    p.add_argument("project", type=Path)
    p.add_argument(
        "--study", type=Path, help="JSON keyword arguments for d.stress including key"
    )
    p.add_argument("--thermal", type=Path)
    p.add_argument("--auto-mesh", action="store_true")
    p.add_argument("--printer")
    p.add_argument("--print-options", type=Path)
    p.add_argument("--freecad", action="store_true")
    p.add_argument("--slice-check", action="store_true")
    a = p.parse_args()
    dest = a.project.resolve()
    study = json.loads(a.study.read_text()) if a.study else None
    thermal = json.loads(a.thermal.read_text()) if a.thermal else None
    if a.auto_mesh and bool(study) == bool(thermal):
        p.error("Auto mesh needs exactly one study")
    if study is not None and (not isinstance(study, dict) or "key" not in study):
        p.error("study requires a part key")
    if dest.exists():
        p.error("Choose a new project directory")
    if a.source.suffix.lower() == ".zip":
        with zipfile.ZipFile(a.source) as z:
            if (
                z.namelist() != ["model.step"]
                or z.getinfo("model.step").file_size > 256 * 1024**2
            ):
                p.error("Expected an Engineering ZIP with one model.step up to 256 MiB")
            data = z.read("model.step")
        import tempfile

        with tempfile.TemporaryDirectory() as tmp:
            src = Path(tmp) / "model.step"
            src.write_bytes(data)
            run("init", dest, "--from-file", src)
    else:
        run("init", dest, "--from-file", a.source.resolve())
    options = json.loads(a.print_options.read_text()) if a.print_options else {}
    if "geometry" in options:
        (dest / "settings.json").write_text(
            json.dumps(options["geometry"], allow_nan=False)
        )
    if a.auto_mesh:
        case = study or thermal
        plan = json.loads(
            subprocess.check_output(
                [
                    sys.executable,
                    str(ROOT / "scripts/mesh_adjust.py"),
                    str(dest),
                    case["key"],
                    str(case["size"]),
                ],
                text=True,
            )
        )
        case["size"] = plan["effective"]
        (dest / "mesh.json").write_text(json.dumps(plan, allow_nan=False))
    if study is not None:
        with (dest / "design.py").open("a") as f:
            f.write(
                "\n    d.stress(**json.loads("
                + repr(json.dumps(study, allow_nan=False))
                + "))\n"
            )
    # The upstream importer labels guessed PLA as "PLA (assumed)", which
    # cannot match a slicer preset. Only replace it on explicit selection.
    if "material" in options:
        densities = {"PLA": 1.24, "PETG": 1.27, "ABS": 1.04, "ASA": 1.07}
        material = options["material"]
        if material not in densities:
            p.error("Unknown print material")
        template = dest / "design.py"
        code = template.read_text()
        if code.count('"PLA (assumed)"') != 1 or code.count("else 1.24,") != 1:
            p.error("Unexpected import template")
        template.write_text(
            code.replace('"PLA (assumed)"', repr(material)).replace(
                "else 1.24,", f"else {densities[material]},"
            )
        )
    flags = ["--printer", a.printer] if a.printer else []
    for field in ("walls", "infill", "layer", "nozzle", "reserve", "margin", "colors"):
        if field in options:
            flag = "--color-limit" if field == "colors" else "--" + field
            flags.extend([flag, str(options[field])])
    if "bed" in options:
        flags.extend(["--bed", *map(str, options["bed"])])
    for rect in options.get("exclude", []):
        flags.extend(["--exclude", *map(str, rect)])
    if options.get("assembled"):
        flags.append("--assembled")
    if options.get("noEmbed"):
        flags.append("--no-embed-settings")
    if "singleColor" in options:
        flags.extend(["--single-color", options["singleColor"]])
    for color in options.get("partColors", []):
        flags.extend(["--color", color])
    if "only" in options:
        flags.extend(["--only", *options["only"]])
    run("build", dest, *flags)
    if options.get("compare"):
        data = subprocess.check_output(
            [sys.executable, str(ENGINE), "check-printers", str(dest), "--all"],
            text=True,
        )
        (dest / "printer-fit.json").write_text(
            json.dumps(json.loads(data), allow_nan=False)
        )
    else:
        run("verify", dest)
    if a.thermal:
        from thermoelastic import write_result

        write_result(dest, thermal)
    if a.freecad:
        subprocess.run(
            [
                os.environ["FREECAD_PYTHON"],
                str(ROOT / "scripts/freecad_review.py"),
                str(dest / "versions/v001/files"),
                str(dest),
            ],
            check=True,
            env={
                **os.environ,
                "PYTHONPATH": os.environ.get("FREECAD_LIB", ""),
                "HOME": str(dest.parent),
                "PYTHONNOUSERSITE": "1",
            },
        )
    if a.slice_check:
        if not a.printer:
            p.error("Choose an explicit printer for slicing")
        result = subprocess.run(
            [
                sys.executable,
                str(ENGINE),
                "slice-check",
                str(dest),
                "--printer",
                a.printer,
                "--engine",
                os.environ["SLICER_ENGINE"],
                "--binary",
                os.environ["SLICER_BINARY"],
                "--profiles",
                os.environ["SLICER_PROFILES"],
            ],
            stdout=subprocess.PIPE,
            text=True,
        )
        try:
            report = json.loads(result.stdout)
            if (
                result.returncode
                or not report["plates"]
                or not all(row["ok"] for row in report["plates"])
            ):
                report["ok"] = False
        except (ValueError, KeyError, TypeError):
            report = dict(
                ok=False,
                plates=[],
                error="Check the local slicer, printer and profiles. See server logs.",
            )
        (dest / "slice-check.json").write_text(json.dumps(report, allow_nan=False))


if __name__ == "__main__":
    main()
