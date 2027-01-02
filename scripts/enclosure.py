"""Create a rectangular tray and locating lid, in mm, from a KiCad PCB."""

import os
import json
import subprocess
import sys
from pathlib import Path
import cadquery as cq


def box(x, y, z, a, b, c):
    return cq.Workplane("XY").box(a, b, c, centered=False).translate((x, y, z))


def build(board, options, out):
    w, h, t = board["width"], board["height"], board["thickness"]
    wall, gap, lift, head, port = [
        options[k] for k in ("wall", "gap", "lift", "head", "port")
    ]
    corrections = []
    if options.get("autoFit") is True and 5 <= head < port + 3 <= 100:
        corrections.append(dict(field="head", before=head, after=port + 3))
        head = port + 3
        options = {**options, "head": head}
    if not (
        1 <= wall <= 6
        and 0.3 <= gap <= 5
        and 2 <= lift <= 30
        and 5 <= head <= 100
        and 1 <= port
        and port + 3 <= head
    ):
        raise ValueError("Check clearance and port height")
    floor = wall
    top = floor + lift + t + head
    border = wall + gap
    W, H = w + 2 * border, h + 2 * border
    tray = box(-border, -border, 0, W, H, top).cut(
        box(-gap, -gap, floor, w + 2 * gap, h + 2 * gap, top)
    )
    # Through-bolts, not pilot holes. Avoid merging stand-offs with walls.
    bosses = []
    for x, y, d in board["holes"]:
        r = d / 2 + 1.25
        if min(x, w - x, y, h - y) < r or any(
            (x - X) ** 2 + (y - Y) ** 2 <= (r + R) ** 2 for X, Y, R in bosses
        ):
            raise ValueError("Insufficient room for mounting boss")
        bosses.append((x, y, r))
        post = cq.Workplane("XY").center(x, y)
        tray = tray.union(post.circle(r).extrude(floor + lift)).cut(
            post.circle(d / 2).extrude(floor + lift + 1)
        )
    # Open slots permit vertical insertion of overhanging connectors.
    slots = []
    openings = []
    for p in sorted(board["ports"], key=lambda item: (item["side"], item["center"])):
        left = p["center"] - p["width"] / 2 - gap
        right = p["center"] + p["width"] / 2 + gap
        if openings and openings[-1][0] == p["side"] and left - openings[-1][2] < wall:
            if options.get("autoFit") is not True:
                raise ValueError(
                    "Connector slots leave a thin wall. Review or merge openings."
                )
            side, start, end = openings[-1]
            openings[-1] = (side, min(start, left), max(end, right))
            corrections.append(
                dict(
                    field="slot",
                    side=side,
                    before=[[start, end], [left, right]],
                    after=list(openings[-1][1:]),
                )
            )
        else:
            openings.append((p["side"], left, right))
    for side, start, end in openings:
        span = end - start
        vertical = side in ("left", "right")
        if start < wall or start + span > (h if vertical else w) - wall:
            raise ValueError("Connector slot too close to corner")
        edge = {
            "left": -border - 1,
            "right": w + gap - 1,
            "bottom": -border - 1,
            "top": h + gap - 1,
        }[side]
        x, y, a, b = (
            (edge, start, wall + 2, span) if vertical else (start, edge, span, wall + 2)
        )
        low = floor + lift + t - min(0.5, t / 2)
        tray = tray.cut(box(x, y, low, a, b, top - low + 1))
        slots.append((x, y, a, b, vertical))
    # Inner locating rim. Tongues fill upper slot sections down to the requested opening.
    inset = 0.25
    lid = box(-border, -border, top, W, H, wall)
    lip = box(
        -gap + inset,
        -gap + inset,
        top - 2,
        w + 2 * (gap - inset),
        h + 2 * (gap - inset),
        2,
    )
    inner = box(
        -gap + inset + wall,
        -gap + inset + wall,
        top - 3,
        w + 2 * (gap - inset - wall),
        h + 2 * (gap - inset - wall),
        4,
    )
    if min(w, h) + 2 * (gap - inset - wall) <= 0:
        raise ValueError("Insufficient space for lid")
    lid = lid.union(lip.cut(inner))
    for x, y, a, b, vertical in slots:
        z = floor + lift + t + port
        dx, dy = (1, inset) if vertical else (inset, 1)
        lid = lid.union(box(x + dx, y + dy, z, a - 2 * dx, b - 2 * dy, top - z))
    substrate = box(0, 0, floor + lift, w, h, t)
    for part in (tray, lid):
        if len(part.solids().vals()) != 1 or not part.val().isValid():
            raise ValueError("Invalid enclosure solid")
        if part.val().intersect(substrate.val()).Volume() > 1e-5:
            raise ValueError("PCB envelope interference")
    if tray.val().intersect(lid.val()).Volume() > 1e-5:
        raise ValueError("Lid interference")
    for name, obj in (("tray", tray), ("lid", lid)):
        cq.exporters.export(obj, str(out / (name + ".step")))
        printable = (
            obj
            if name == "tray"
            else obj.rotate((0, 0, 0), (1, 0, 0), 180).translate((0, h, top + wall))
        )
        cq.exporters.export(printable, str(out / (name + ".stl")), tolerance=0.04)
    assembly = cq.Compound.makeCompound([tray.val(), lid.val()])
    step = str(out / "enclosure.step")
    assembly.exportStep(step)
    restored = cq.importers.importStep(step).solids().vals()
    if len(restored) != 2 or not all(p.isValid() for p in restored):
        raise ValueError("STEP round trip failed")
    return dict(
        board=board,
        corrections=corrections,
        slotCount=len(openings),
        options=options,
        outer=[W, H, top + wall],
        coordinateOrigin="PCB bounding box lower left, Y up",
        checks=[
            "two valid solids",
            "PCB envelope",
            "tray/lid overlap",
            "STEP reimport",
        ],
    )


if __name__ == "__main__":
    src, dest, params = map(Path, sys.argv[1:])
    options = json.loads(params.read_text())
    cmd = [os.environ["KICAD_PYTHON"]]
    if src.suffix.lower() == ".zip":
        cmd.extend(
            [
                str(Path(__file__).with_name("pcb_engine.py")),
                str(src),
                options.pop("caseId"),
            ]
        )
    else:
        cmd.extend([str(Path(__file__).with_name("board_info.py")), str(src)])
    board = json.loads(subprocess.check_output(cmd))
    report = build(board, options, dest)
    (dest / "enclosure.json").write_text(json.dumps(report, indent=2, allow_nan=False))
