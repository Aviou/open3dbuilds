"""Generate and round-trip a native document and orthographic review sheets."""

import json
import math
import sys
from pathlib import Path

import FreeCAD as App
import Part
import TechDraw
from reportlab.pdfgen.canvas import Canvas
from reportlab.lib.colors import HexColor


def project(shape, rotation):
    copy = shape.copy()
    for axis, angle in rotation:
        copy.rotate(App.Vector(), App.Vector(*axis), angle)
    layers = TechDraw.projectEx(copy, App.Vector(0, 0, 1))
    paths = []
    for index in (5, 6, 8, 0, 1, 3):
        layer = layers[index]
        if layer.isNull():
            continue
        for edge in layer.Edges:
            points = edge.discretize(Deflection=0.025)
            if len(points) > 1:
                paths.append((index >= 5, points))
    if not paths:
        raise ValueError("Empty TechDraw projection")
    return copy.optimalBoundingBox(), paths


def sheet(pdf, shape, label, page, total):
    ink, accent = HexColor("#142d40"), HexColor("#007773")
    pdf.setFillColor(ink)
    pdf.setFont("Helvetica-Bold", 20)
    pdf.drawString(34, 546, label)
    pdf.setFont("Helvetica", 10)
    pdf.drawRightString(806, 548, f"STEP REVIEW    /    {page:02d} of {total:02d}")
    pdf.setStrokeColor(accent)
    pdf.line(34, 532, 806, 532)
    x, z = (1, 0, 0), (0, 0, 1)
    views = [
        ("TOP   X / Y", 222, 413, []),
        ("FRONT   X / Z", 222, 180, [(x, -90)]),
        ("RIGHT   Y / Z", 616, 180, [(z, -90), (x, -90)]),
    ]
    projections = [(name, cx, cy, *project(shape, rot)) for name, cx, cy, rot in views]
    scale = min(
        min(310 / bb.XLength, 158 / bb.YLength) for _, _, _, bb, _ in projections
    )
    for name, cx, cy, bb, paths in projections:
        pdf.setFillColor(accent)
        pdf.setFont("Helvetica-Bold", 10)
        pdf.drawString(cx - 185, cy + 96, name)
        pdf.setFont("Helvetica", 10)
        pdf.drawRightString(
            cx + 181, cy + 96, f"{bb.XLength:.3f} x {bb.YLength:.3f} mm"
        )
        for hidden, points in paths:
            pdf.setStrokeColor(HexColor("#889aa8") if hidden else ink)
            pdf.setLineWidth(0.45 if hidden else 0.9)
            pdf.setDash([3, 3] if hidden else [])
            path = pdf.beginPath()
            for i, p in enumerate(points):
                (path.lineTo if i else path.moveTo)(
                    cx + (p.x - bb.Center.x) * scale, cy + (p.y - bb.Center.y) * scale
                )
            pdf.drawPath(path)
    pdf.setDash([])
    pdf.setFillColor(ink)
    pdf.setFont("Helvetica-Bold", 13)
    pdf.drawString(438, 490, "Overall dimensions")
    pdf.setFont("Helvetica", 12)
    box = shape.optimalBoundingBox()
    for i, axis in enumerate("XYZ"):
        pdf.drawString(
            438, 462 - 24 * i, f"{axis}     {getattr(box, axis + 'Length'):.3f} mm"
        )
    pdf.drawString(438, 368, f"Volume    {shape.Volume:.3f} mm³")
    pdf.setFont("Helvetica", 10)
    pdf.drawString(
        34,
        32,
        "Third-angle views   /   Hidden edges dashed   /   Not to scale   /   Overall dimensions only. Verify tolerances before manufacture.",
    )
    pdf.showPage()


def export(folder, out):
    report = json.loads((folder / "report.json").read_text())
    doc = App.newDocument("Review")
    pdf = Canvas(str(out / "views.pdf"), pagesize=(842, 595))
    expected = {}
    for page, part in enumerate(report["parts"], 1):
        key = part["id"]
        if not key.startswith("part") or not key[4:].isdigit():
            raise ValueError("Expected imported STEP part ID")
        shape = Part.read(str(folder / "parts" / (key + ".step")))
        if not shape.isValid() or not shape.Solids:
            raise ValueError("Invalid solid")
        obj = doc.addObject("Part::Feature", "Solid")
        obj.Label = key
        obj.Shape = shape
        expected[obj.Name] = (shape.Volume, shape.optimalBoundingBox().Center)
        sheet(pdf, shape, key, page, len(report["parts"]))
    pdf.save()
    doc.recompute()
    file = str(out / "assembly.FCStd")
    doc.saveAs(file)
    App.closeDocument(doc.Name)
    check = App.openDocument(file)
    if len(check.Objects) != len(expected):
        raise ValueError("Part count changed")
    for obj in check.Objects:
        volume, center = expected[obj.Name]
        if (
            not obj.Shape.isValid()
            or not math.isclose(obj.Shape.Volume, volume, rel_tol=1e-6)
            or (obj.Shape.optimalBoundingBox().Center - center).Length > 1e-5
        ):
            raise ValueError("Changed geometry after FCStd round trip")
    App.closeDocument(check.Name)


if __name__ == "__main__":
    export(Path(sys.argv[1]), Path(sys.argv[2]))
