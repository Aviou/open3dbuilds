"""Read mechanical hints using KiCad's local pcbnew API. No model file lookup."""

import json
import re
import sys
import pcbnew as pcb


def inspect(board):
    outline = pcb.SHAPE_POLY_SET()
    if not board.GetBoardPolygonOutlines(outline, False) or outline.OutlineCount() != 1:
        raise ValueError("Expected one closed board outline")
    box = outline.BBox()
    mm = pcb.ToMM
    w, h = mm(box.GetWidth()), mm(box.GetHeight())
    thickness = mm(board.GetDesignSettings().GetBoardThickness())
    if not (10 <= w <= 500 and 10 <= h <= 500 and 0.1 <= thickness <= 10):
        raise ValueError("Unsupported board dimensions")

    def local(x, y):
        return [mm(x - box.GetLeft()), mm(box.GetBottom() - y)]

    holes, ports, review = [], [], []
    for fp in board.GetFootprints():
        ref = fp.GetReference()
        if re.fullmatch(r"H\d+", ref) or str(fp.GetFPID().GetLibItemName()).startswith(
            "MountingHole"
        ):
            candidates = []
            for pad in fp.Pads():
                drill = pad.GetDrillSize()
                if drill.x == drill.y and 1.5 <= mm(drill.x) <= 6:
                    pt = pad.GetPosition()
                    candidates.append([*local(pt.x, pt.y), mm(drill.x)])
            if len(candidates) == 1:
                holes.extend(candidates)
            else:
                review.append("Ambiguous mounting footprint")
        if not re.fullmatch(r"J\d+", ref):
            continue
        court = fp.GetCourtyard(pcb.F_CrtYd)
        if fp.GetLayer() != pcb.F_Cu or court.OutlineCount() != 1:
            review.append(ref + " requires manual connector placement")
            continue
        b = court.BBox()
        x0, y0 = local(b.GetLeft(), b.GetBottom())
        x1, y1 = local(b.GetRight(), b.GetTop())
        edges = [
            side
            for side, d in zip(
                ["left", "right", "bottom", "top"], [x0, w - x1, y0, h - y1]
            )
            if d <= 1
        ]
        if len(edges) != 1:
            review.append(ref + " has no unique edge")
            continue
        side = edges[0]
        lo, hi = (y0, y1) if side in ("left", "right") else (x0, x1)
        ports.append(dict(ref=ref, side=side, center=(lo + hi) / 2, width=hi - lo))
    if len(holes) > 64 or len(ports) > 64:
        raise ValueError("Too many mechanical features")
    return dict(
        width=w,
        height=h,
        thickness=thickness,
        holes=sorted(holes),
        ports=ports,
        review=review,
    )


if __name__ == "__main__":
    print(json.dumps(inspect(pcb.LoadBoard(sys.argv[1])), allow_nan=False))
