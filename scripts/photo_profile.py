"""Calibrate and extrude one high-contrast, top-down planar silhouette."""

import argparse
import json
import math
import tempfile
from pathlib import Path

import cadquery as cq
import numpy as np
from contourpy import contour_generator
from PIL import Image, ImageOps
from shapely import Polygon
from shapely.affinity import rotate, scale, translate
from shapely.geometry.polygon import orient

SCHEMA = "open3d/photo-profile@1"
MAX_POINTS = 512
MAX_HOLES = 32


def number(value, lower, upper):
    if type(value) not in (int, float) or not lower <= value <= upper:
        raise ValueError(f"Expected a number between {lower} and {upper}")
    return value


def silhouette(path):
    if path.stat().st_size > 16 * 1024**2:
        raise ValueError("Image exceeds 16 MiB")
    with Image.open(path, formats=["PNG", "JPEG"]) as image:
        if (
            image.width * image.height > 8_000_000
            or max(image.size) > 8192
            or getattr(image, "is_animated", False)
        ):
            raise ValueError("Use a single image up to 8 MP and 8192 pixels per side")
        rgba = ImageOps.exif_transpose(image).convert("RGBA")
        white = Image.new("L", rgba.size, 255)
        white.paste(rgba.convert("L"), mask=rgba.getchannel("A"))
        gray = np.asarray(white)
    # Otsu split. Require two well separated classes and a uniform border.
    hist = np.bincount(gray.ravel(), minlength=256) / gray.size
    mass = hist.cumsum()
    first = (hist * np.arange(256)).cumsum()
    valid = (mass > 0) & (mass < 1)
    between = np.zeros(256)
    between[valid] = (first[-1] * mass[valid] - first[valid]) ** 2 / (
        mass[valid] * (1 - mass[valid])
    )
    cut = int(between.argmax())
    if not between[cut] or first[-1] - first[cut] / mass[cut] < 60 * (1 - mass[cut]):
        raise ValueError("Insufficient contrast between object and background")
    border = np.concatenate((gray[0], gray[-1], gray[:, 0], gray[:, -1]))
    mask = gray <= cut
    if mask[0, 0]:
        mask = ~mask
    if (
        border.std() > 12
        or mask[0].any()
        or mask[-1].any()
        or mask[:, 0].any()
        or mask[:, -1].any()
    ):
        raise ValueError("Use a uniform background with a clear margin")
    edges = np.count_nonzero(mask[1:] != mask[:-1]) + np.count_nonzero(
        mask[:, 1:] != mask[:, :-1]
    )
    if edges > 50000:
        raise ValueError("Too many edges, use a cleaner silhouette")
    lines = contour_generator(z=mask[::-1]).lines(0.5)
    if not 1 <= len(lines) <= MAX_HOLES + 1:
        raise ValueError("Empty or too many contours")
    polygons = []
    for line in lines:
        # Contours cross pixel edges at their midpoints. Adjacent perpendicular
        # edges meet at the two half-integer coordinates of their shared corner.
        a, b = line[:-1], line[1:]
        turns = (a != b).all(axis=1)
        corners = np.where(a[turns] % 1 != 0, a[turns], b[turns])
        ring = Polygon(corners)
        if not ring.is_valid or ring.area < 16:
            raise ValueError("Ambiguous, tiny or self-touching contour")
        polygons.append(ring)
    polygons.sort(key=lambda p: p.area, reverse=True)
    outline = Polygon(polygons[0].exterior, [p.exterior for p in polygons[1:]])
    if not outline.is_valid or outline.area < 100:
        raise ValueError("Use one connected object without separate islands")
    simple = outline.simplify(1, preserve_topology=True)
    if (
        len(simple.interiors) != len(outline.interiors)
        or simple.symmetric_difference(outline).area > outline.area * 0.04
    ):
        raise ValueError("Contour changed too much during simplification")
    return simple


def read_profile(path):
    if path.stat().st_size > 128 * 1024:
        raise ValueError("Profile JSON exceeds 128 KiB")
    data = json.loads(path.read_text(encoding="utf-8"))
    if (
        not isinstance(data, dict)
        or data.get("schema") != SCHEMA
        or set(data) != {"schema", "width", "thickness", "outer", "holes"}
        or not isinstance(data["holes"], list)
        or len(data["holes"]) > MAX_HOLES
    ):
        raise ValueError("Expected a complete photo-profile document")
    rings = [data["outer"], *data["holes"]]
    for ring in rings:
        if not isinstance(ring, list) or not 3 <= len(ring) <= MAX_POINTS:
            raise ValueError("Expected a contour with at least three vertices")
        for point in ring:
            if not isinstance(point, list) or len(point) != 2:
                raise ValueError("Expected a pair of XY coordinates")
            for value in point:
                number(value, -10000, 10000)
    return Polygon(rings[0], rings[1:]), data["width"], data["thickness"]


def calibrate(outline, width, thickness):
    number(width, 1, 2000)
    number(thickness, 0.1, 200)
    if not outline.is_valid or outline.area <= 0:
        raise ValueError("Invalid contour, check for intersections and misplaced holes")
    x, y, xmax, ymax = outline.bounds
    factor = width / (xmax - x)
    if not math.isfinite(factor) or not 0.1 <= (ymax - y) * factor <= 2000:
        raise ValueError("Check aspect ratio and calibrated height")
    body = orient(scale(translate(outline, -x, -y), factor, factor, origin=(0, 0)))
    rings = [
        [[round(x, 8), round(y, 8)] for x, y in list(r.coords)[:-1]]
        for r in [body.exterior, *body.interiors]
    ]
    if sum(map(len, rings)) > MAX_POINTS:
        raise ValueError("Too many vertices after simplification")
    final = Polygon(rings[0], rings[1:])
    if not final.is_valid or final.minimum_clearance < 0.001:
        raise ValueError("Lines in this contour are too close or intersect")
    return {
        "schema": SCHEMA,
        "width": width,
        "thickness": thickness,
        "outer": rings[0],
        "holes": rings[1:],
    }


def export(profile, folder):
    rings = [profile["outer"], *profile["holes"]]
    wires = [
        cq.Wire.makePolygon([(x, y, 0) for x, y in ring], close=True) for ring in rings
    ]
    thickness = profile["thickness"]
    solid = cq.Solid.extrudeLinear(wires[0], wires[1:], (0, 0, thickness))
    expected = Polygon(rings[0], rings[1:]).area * thickness
    step = folder / "profile.step"
    solid.exportStep(str(step))
    parts = cq.importers.importStep(str(step)).solids().vals()
    if (
        len(parts) != 1
        or not parts[0].isValid()
        or not math.isclose(parts[0].Volume(), expected, rel_tol=1e-6)
    ):
        raise ValueError("STEP volume or validity check failed")
    if not solid.exportStl(str(folder / "profile.stl")):
        raise ValueError("STL export failed")
    width = profile["width"]
    height = max(y for _, y in rings[0])
    path = " ".join(
        "M " + " L ".join(f"{x} {round(height - y, 8)}" for x, y in ring) + " Z"
        for ring in rings
    )
    (folder / "profile.svg").write_text(
        f'<svg xmlns="http://www.w3.org/2000/svg" width="{width}mm" height="{height}mm" viewBox="0 0 {width} {height}"><path fill-rule="evenodd" d="{path}"/></svg>\n',
        encoding="utf-8",
    )
    (folder / "profile.json").write_text(
        json.dumps(profile, indent=2, allow_nan=False) + "\n", encoding="utf-8"
    )


def generate(source, dest, width=None, thickness=None, angle=0):
    if not dest.is_dir() or any(dest.iterdir()):
        raise ValueError("Choose an existing empty destination directory")
    if source.suffix.lower() == ".json":
        if angle != 0:
            raise ValueError("Rotation is for image alignment only")
        outline, w, t = read_profile(source)
        width = w if width is None else width
        thickness = t if thickness is None else thickness
    else:
        if width is None or thickness is None:
            raise ValueError("Image input needs --width and --thickness in mm")
        outline = rotate(silhouette(source), -number(angle, -180, 180))
    profile = calibrate(outline, width, thickness)
    with tempfile.TemporaryDirectory(dir=dest) as tmp:
        export(profile, Path(tmp))
        for file in Path(tmp).iterdir():
            file.rename(dest / file.name)


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("source", type=Path)
    parser.add_argument("dest", type=Path)
    parser.add_argument(
        "--width", type=float, help="Real outside width after rotation, in mm"
    )
    parser.add_argument("--thickness", type=float, help="Extrusion in mm")
    parser.add_argument(
        "--rotate", type=float, default=0, help="Clockwise image correction in degrees"
    )
    args = parser.parse_args()
    try:
        generate(args.source, args.dest, args.width, args.thickness, args.rotate)
    except (ValueError, OSError) as exc:
        parser.error(str(exc))
