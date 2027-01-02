"""Generate disposable calibrated silhouettes and verify the exported solid."""

import json
import math
import subprocess
import sys
import tempfile
import xml.etree.ElementTree as ET
from pathlib import Path

import cadquery as cq
from photo_profile import generate
from PIL import Image, ImageDraw


def cli(source, folder, *args):
    folder.mkdir()
    subprocess.run(
        [
            sys.executable,
            Path(__file__).with_name("photo_profile.py"),
            source,
            folder,
            *args,
        ],
        check=True,
    )
    assert {p.name for p in folder.iterdir()} == {
        "profile." + x for x in ("step", "stl", "svg", "json")
    }
    assert (folder / "profile.stl").stat().st_size > 84
    return cq.importers.importStep(str(folder / "profile.step")).solids().val()


with tempfile.TemporaryDirectory() as work:
    root = Path(work)
    png = root / "part.png"
    img = Image.new("L", (440, 240), 255)
    pen = ImageDraw.Draw(img)
    pen.rectangle((20, 20, 419, 219), 0)
    pen.rectangle((60, 60, 99, 99), 255)
    img.save(png)
    out = root / "cad"
    part = cli(png, out, "--width", "80", "--thickness", "4")
    assert part.isValid() and math.isclose(part.Volume(), (80 * 40 - 8 * 8) * 4)
    assert not part.isInside((12, 28, 2)) and part.isInside((12, 12, 2))
    svg = ET.parse(out / "profile.svg").getroot()
    assert svg.attrib["width"] == "80.0mm" and svg.attrib["height"] == "40.0mm"
    assert svg[0].attrib["d"].count("Z") == 2
    doc = json.loads((out / "profile.json").read_text())
    doc["holes"][0] = [[x + 10, y] for x, y in doc["holes"][0]]
    design = root / "edited.json"
    design.write_text(json.dumps(doc))
    edited = cli(design, root / "new", "--thickness", "6")
    assert math.isclose(edited.Volume(), (80 * 40 - 8 * 8) * 6)
    assert not edited.isInside((22, 28, 2)) and edited.isInside((12, 28, 2))

    # Inverted JPEG with a through-hole and explicit clockwise correction.
    jpg = root / "turn.jpg"
    image = Image.new("L", (440, 240), 0)
    pen = ImageDraw.Draw(image)
    pen.rectangle((20, 20, 419, 219), 255)
    pen.ellipse((250, 80, 329, 159), 0)
    image.transpose(Image.Transpose.ROTATE_90).save(jpg, quality=95)
    turned = root / "turned"
    turned.mkdir()
    generate(jpg, turned, 80, 3, 90)
    shape = cq.importers.importStep(str(turned / "profile.step")).solids().val()
    assert math.isclose(shape.Volume(), (80 * 40 - math.pi * 8**2) * 3, rel_tol=0.01)
    assert not shape.isInside((54, 20, 1))
    invalid = root / "bad"
    invalid.mkdir()

    def reject(source, width=80):
        try:
            generate(source, invalid, width, 3)
        except ValueError:
            assert not any(invalid.iterdir())
        else:
            raise AssertionError("Invalid input accepted")

    reject(png, float("nan"))
    doc["holes"][0] = [[x + 120, y] for x, y in doc["holes"][0]]
    design.write_text(json.dumps(doc))
    reject(design)
    for shade, background, rects in [
        (250, 255, [(10, 10, 90, 90)]),
        (0, 255, []),
        (0, 255, [(0, 10, 80, 90)]),
        (0, 255, [(10, 10, 30, 30), (40, 40, 90, 90)]),
    ]:
        bad = Image.new("L", (100, 100), background)
        for rect in rects:
            ImageDraw.Draw(bad).rectangle(rect, shade)
        bad.save(png)
        reject(png)
    print("Calibrated extrusion, hole edits, rotated JPEG and input rejection passed")
