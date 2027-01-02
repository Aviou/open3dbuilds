"""Plan flat-stock contours for review. Never output machine instructions."""

import argparse
import json
import math
from pathlib import Path

from photo_profile import calibrate, number, read_profile
from shapely import Polygon


def plan(
    profile, process, diameter, stepdown, feed, stock_x, stock_y, margin, quantity
):
    if process not in ("laser", "cnc"):
        raise ValueError("Choose laser or cnc")
    number(diameter, 0.01, 5 if process == "laser" else 100)
    number(feed, 0.1, 100000)
    number(stock_x, 1, 10000)
    number(stock_y, 1, 10000)
    number(margin, 0, 500)
    if type(quantity) is not int or not 1 <= quantity <= 10000:
        raise ValueError("Choose a whole number of parts from 1 to 10000")
    shape = Polygon(profile["outer"], profile["holes"])
    depth = profile["thickness"]
    passes = 1
    if process == "cnc":
        number(stepdown, 0.01, 200)
        passes = math.ceil(depth / stepdown)
        if passes > 1000:
            raise ValueError("Too many passes")
    radius = diameter / 2
    # Positive buffer offsets the outside outward and internal holes inward.
    offset = shape.buffer(radius, quad_segs=16)
    if offset.geom_type != "Polygon" or len(offset.interiors) != len(shape.interiors):
        raise ValueError("Compensation closes or splits an opening")
    holes = [Polygon(r) for r in offset.interiors]
    if any(
        sum(hole.within(Polygon(r)) for hole in holes) != 1 for r in shape.interiors
    ):
        raise ValueError("Compensation changes opening topology")
    leftover = offset.buffer(-radius, quad_segs=16).difference(shape).area
    rings = [*offset.interiors, offset.exterior]
    length = offset.length
    width, height = shape.bounds[2:]
    # Allow one full tool width outside each edge and the requested margin.
    cell = (width + 2 * (diameter + margin), height + 2 * (diameter + margin))
    choices = []
    for turned, (w, h) in [(False, cell), (True, cell[::-1])]:
        nx, ny = math.floor(stock_x / w), math.floor(stock_y / h)
        choices.append((nx * ny, turned, nx, ny, w, h))
    capacity, turned, nx, ny, w, h = max(choices, key=lambda item: item[0])
    if not capacity:
        raise ValueError("No complete part fits the stock with this clearance")
    sheets = math.ceil(quantity / capacity)
    return {
        "schema": "open3d/profile-plan@1",
        "process": process,
        "quantity": quantity,
        "diameterOrKerfMm": diameter,
        "feedMmPerMinute": feed,
        "passCount": passes,
        "depthPerPassMm": depth / passes,
        "cutLengthMm": quantity * length * passes,
        "idealCutMinutes": quantity * length * passes / feed,
        "stockMm": [stock_x, stock_y, depth],
        "edgeMarginMm": margin,
        "layout": {
            "cellMm": [w, h],
            "columns": nx,
            "rows": ny,
            "rotate90": turned,
            "capacity": capacity,
            "sheets": sheets,
            "utilization": shape.area * quantity / (sheets * stock_x * stock_y),
        },
        "unreachableAreaMm2": leftover,
        "contours": [
            {
                "kind": "outside" if i == len(rings) - 1 else "opening",
                "lengthMm": r.length,
                "xyMm": [[round(x, 6), round(y, 6)] for x, y in r.coords],
            }
            for i, r in enumerate(rings)
        ],
        "limits": [
            "Review only. Single part XY paths relative to its lower-left bounding box. Repeat each contour to depth before releasing the outside.",
            "One uniform orientation per sheet. Verify grain, stock, material compatibility, clamping, support, tabs and edge clearance.",
            "Offset curves are polygonal. Check narrow slots, internal corner radii and unreachable areas against the original.",
            "Feed and kerf or cutter diameter are user inputs. Time excludes setup, pierces, entries, transits, acceleration and finishing.",
            "Laser assumes one through pass. No machine commands or workholding instructions are generated.",
        ],
    }


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("profile", type=Path)
    parser.add_argument("--process", choices=["laser", "cnc"], required=True)
    parser.add_argument(
        "--diameter", type=float, required=True, help="Kerf or cutter diameter in mm"
    )
    parser.add_argument(
        "--feed", type=float, required=True, help="Assumed feed in mm per minute"
    )
    parser.add_argument(
        "--stock", nargs=2, type=float, required=True, metavar=("WIDTH", "HEIGHT")
    )
    parser.add_argument("--margin", type=float, default=3)
    parser.add_argument("--quantity", type=int, default=1)
    parser.add_argument("--stepdown", type=float)
    args = parser.parse_args()
    try:
        doc = calibrate(*read_profile(args.profile))
        print(
            json.dumps(
                plan(
                    doc,
                    args.process,
                    args.diameter,
                    args.stepdown,
                    args.feed,
                    *args.stock,
                    args.margin,
                    args.quantity,
                ),
                allow_nan=False,
            )
        )
    except ValueError as exc:
        parser.error(str(exc))
