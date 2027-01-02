"""Export a selected open3d/cantilever@1 design as editable FreeCAD 1.0 geometry."""

import argparse
import json
import math
from pathlib import Path
from tempfile import TemporaryDirectory

import FreeCAD as App
import Part  # noqa: F401  Register native Part::Box before opening documents.
from cantilever import SCHEMA, validate

# JSON key -> property name, FreeCAD property type, input unit, property group.
# FreeCAD stores lengths in mm but uses internal force, pressure and mass units.
FIELDS = {
    "length": ("Length", "Length", "mm", "Geometry"),
    "width": ("Width", "Length", "mm", "Geometry"),
    "thickness": ("Thickness", "Length", "mm", "Geometry"),
    "minThickness": ("MinThickness", "Length", "mm", "Search"),
    "maxThickness": ("MaxThickness", "Length", "mm", "Search"),
    "step": ("ThicknessStep", "Length", "mm", "Search"),
    "force": ("TipForce", "Force", "N", "Loading"),
    "young": ("YoungModulus", "YoungsModulus", "MPa", "Material"),
    "poisson": ("PoissonRatio", "Float", None, "Material"),
    "density": ("MaterialDensity", "Density", "g/cm^3", "Material"),
    "maxStress": ("StressLimit", "Stress", "MPa", "Limits"),
    "maxDeflection": ("DeflectionLimit", "Length", "mm", "Limits"),
}


def read_design(source):
    return validate(json.loads(source.read_text(encoding="utf-8")))


def write_document(data, filename):
    doc = App.newDocument("Cantilever")
    try:
        doc.CreatedBy = doc.LastModifiedBy = doc.Company = ""
        doc.Comment = (
            "Edit Parameters to resize the beam. Clamp the -X face. "
            "TipForce acts down (-Z), distributed over the +X face. "
            "Loads and limits are metadata. Re-run the analysis after changes."
        )
        params = doc.addObject("App::VarSet", "Parameters")
        params.addProperty("App::PropertyString", "Schema", "Source")
        params.Schema = SCHEMA
        for key, (prop, kind, unit, group) in FIELDS.items():
            params.addProperty("App::Property" + kind, prop, group, key)
            value = data[key]
            if unit:
                value *= App.Units.Quantity("1 " + unit)
            setattr(params, prop, value)
        beam = doc.addObject("Part::Box", "Beam")
        for axis, prop, size in (
            ("x", "Length", "Length"),
            ("y", "Width", "Width"),
            ("z", "Thickness", "Height"),
        ):
            beam.setExpression(size, "Parameters." + prop)
            beam.setExpression("Placement.Base." + axis, "-Parameters." + prop + " / 2")
        doc.recompute()
        doc.saveAs(str(filename))
    finally:
        App.closeDocument(doc.Name)


def verify_document(data, filename):
    doc = App.openDocument(str(filename))
    try:
        doc.recompute()
        if doc.Parameters.Schema != SCHEMA:
            raise ValueError("FCStd lost the source schema")
        for key, (prop, _, unit, _) in FIELDS.items():
            value = getattr(doc.Parameters, prop)
            if unit:
                value = value.getValueAs(unit)
            if not math.isclose(value, data[key], rel_tol=1e-9):
                raise ValueError(f"FCStd changed {key}")
        shape = doc.Beam.Shape
        if not shape.isValid() or len(shape.Solids) != 1:
            raise ValueError("FCStd has no valid beam solid")
        box = shape.optimalBoundingBox()
        sizes = (data["length"], data["width"], data["thickness"])
        if (
            box.Center.Length > 1e-6
            or not math.isclose(shape.Volume, math.prod(sizes), rel_tol=1e-8)
            or any(
                not math.isclose(actual, expected, abs_tol=1e-6)
                for actual, expected in zip(
                    (box.XLength, box.YLength, box.ZLength), sizes
                )
            )
        ):
            raise ValueError("FCStd beam dimensions or position changed")
    finally:
        App.closeDocument(doc.Name)


def export(source, target):
    if target.suffix.lower() != ".fcstd":
        raise ValueError("Expected an FCStd output file")
    data = read_design(source)
    with TemporaryDirectory(dir=target.parent) as tmp:
        filename = Path(tmp) / "selected.FCStd"
        write_document(data, filename)
        verify_document(data, filename)
        filename.replace(target)


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("design", type=Path)
    parser.add_argument("output", type=Path)
    args = parser.parse_args()
    export(args.design, args.output)
