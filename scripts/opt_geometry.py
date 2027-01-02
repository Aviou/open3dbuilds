"""Checked STEP solids, anchored affine edits and assembly interference in mm."""

import math
import tempfile
from functools import wraps
from itertools import combinations
from pathlib import Path

import cadquery as cq
from OCP.Bnd import Bnd_Box
from OCP.BRep import BRep_Tool
from OCP.BRepAlgoAPI import BRepAlgoAPI_Common
from OCP.BRepBndLib import BRepBndLib
from OCP.BRepClass3d import BRepClass3d_SolidClassifier
from OCP.BRepExtrema import BRepExtrema_DistShapeShape
from OCP.BRepGProp import BRepGProp
from OCP.GProp import GProp_GProps
from OCP.IFSelect import IFSelect_RetDone
from OCP.STEPControl import STEPControl_Reader
from OCP.TopAbs import TopAbs_OUT
from OCP.TopTools import TopTools_ListOfShape

LIMIT = 32
TOL = 1e-6
AXES = ("x", "y", "z")


def _checked(fn):
    @wraps(fn)
    def call(*args, **kwargs):
        try:
            return fn(*args, **kwargs)
        except ValueError:
            raise
        except Exception as exc:
            raise ValueError(f"{fn.__name__} failed ({type(exc).__name__})") from exc

    return call


def _number(value):
    if type(value) not in (int, float) or not math.isfinite(value):
        raise ValueError("Expected a finite number")
    return value


def _index(part, count):
    if type(part) is not int or not 1 <= part <= count:
        raise ValueError("Select an existing solid by its one-based index")
    return part - 1


def _properties(solid):
    # The default fixed-order volume integrator drifts on transformed splines.
    props = GProp_GProps()
    BRepGProp.VolumeProperties_s(solid.wrapped, props, 1e-12, True)
    volume = _number(props.Mass())
    if volume <= 0:
        raise ValueError("Solid must have positive volume")
    return volume, tuple(_number(x) for x in props.CentreOfMass().Coord())


def _info(solid, part):
    if solid.ShapeType() != "Solid" or not solid.isValid():
        raise ValueError(f"Part {part} is not a valid solid")
    shells = solid.Shells()
    if not shells or not all(BRep_Tool.IsClosed_s(s.wrapped) for s in shells):
        raise ValueError(f"Part {part} is not closed")
    classifier = BRepClass3d_SolidClassifier(solid.wrapped)
    classifier.PerformInfinitePoint(1e-7)
    if classifier.State() != TopAbs_OUT:
        raise ValueError(f"Part {part} is unbounded or inverted")
    box = Bnd_Box()
    BRepBndLib.AddOptimal_s(solid.wrapped, box, False, False)
    if box.IsVoid() or box.IsOpen():
        raise ValueError(f"Part {part} has no finite bounds")
    bounds = [_number(v) for v in box.Get()]
    lo, hi = bounds[:3], bounds[3:]
    size = [_number(b - a) for a, b in zip(lo, hi)]
    if min(size) <= TOL:
        raise ValueError(f"Part {part} is too small")
    volume, _ = _properties(solid)
    return {"id": part, "min": lo, "max": hi, "size": size, "volume": volume}


@_checked
def describe(solids):
    """IDs follow STEP traversal order, even for repeated component instances."""
    if not 1 <= len(solids) <= LIMIT:
        raise ValueError(f"Expected 1–{LIMIT} solids")
    return [_info(solid, i) for i, solid in enumerate(solids, 1)]


def _flatten(shape):
    kind = shape.ShapeType()
    if kind == "Solid":
        yield shape
    elif kind in ("Compound", "CompSolid"):
        for child in shape:
            yield from _flatten(child)
    else:
        raise ValueError(f"Expected closed solids, found {kind}")


@_checked
def load(path: Path) -> list[cq.Solid]:
    reader = STEPControl_Reader()
    if reader.ReadFile(str(path)) != IFSelect_RetDone:
        raise ValueError("Cannot read STEP")
    reader.SetSystemLengthUnit(1.0)
    for i in range(1, reader.NbRootsForTransfer() + 1):
        if not reader.TransferRoot(i):
            raise ValueError(f"Cannot import STEP root {i}")
    parts = []
    for i in range(1, reader.NbShapes() + 1):
        for solid in _flatten(cq.Shape.cast(reader.Shape(i))):
            if len(parts) == LIMIT:
                raise ValueError(f"Limit of {LIMIT} solids exceeded")
            parts.append(solid)
    describe(parts)
    return parts


def _verify(info, low, high, volume):
    bounds = zip(info["min"] + info["max"], [*low, *high])
    if not all(math.isclose(a, b, rel_tol=1e-9, abs_tol=TOL) for a, b in bounds):
        raise ValueError(f"Part {info['id']} failed bounds verification")
    if not math.isclose(info["volume"], volume, rel_tol=1e-6, abs_tol=1e-10):
        raise ValueError(f"Part {info['id']} failed volume verification")


@_checked
def transform(solids, changes):
    """Apply all size changes around original anchors, then world XYZ offsets."""
    infos = describe(solids)
    if not isinstance(changes, list):
        raise TypeError("Expected a list of changes")
    edits = [{} for _ in solids]
    for change in changes:
        if not isinstance(change, dict) or set(change) - {
            "part",
            "kind",
            "axis",
            "value",
            "anchor",
        }:
            raise ValueError("Unknown change")
        part = _index(change.get("part"), len(solids))
        axis = AXES.index(change.get("axis"))
        kind = change.get("kind")
        anchor = change.get("anchor", "center")
        if kind not in ("size", "offset") or anchor not in ("min", "center", "max"):
            raise ValueError("Invalid change kind or anchor")
        if (kind, axis) in edits[part]:
            raise ValueError("Duplicate change to the same part, kind and axis")
        value = _number(change.get("value"))
        if kind == "size" and value <= TOL:
            raise ValueError("Expected positive size above CAD tolerance")
        edits[part][kind, axis] = value, anchor

    result = list(solids)
    for i, edit in enumerate(edits):
        if not edit:
            continue
        info = infos[i]
        factors, shifts = [], []
        for axis, original in enumerate(info["size"]):
            size, anchor = edit.get(("size", axis), (original, "min"))
            offset, _ = edit.get(("offset", axis), (0, "center"))
            point = (
                info["min"][axis]
                + original * {"min": 0, "center": 0.5, "max": 1}[anchor]
            )
            factor = _number(size / original)
            factors.append(factor)
            shifts.append(_number(point * (1 - factor) + offset))
        if factors[0] == factors[1] == factors[2]:
            # Keep planes and cylinders analytic when OCCT can express the edit
            # as a similarity. In particular, do not refit translated fasteners.
            solid = solids[i] if factors[0] == 1 else solids[i].scale(factors[0])
            if any(shifts):
                solid = solid.translate(tuple(shifts))
        else:
            matrix = [[0.0, 0.0, 0.0, shift] for shift in shifts]
            for j, factor in enumerate(factors):
                matrix[j][j] = factor
            solid = solids[i].transformGeometry(cq.Matrix(matrix))
        targets = [
            [v * f + s for v, f, s in zip(info[key], factors, shifts)]
            for key in ("min", "max")
        ]
        _verify(_info(solid, i + 1), *targets, info["volume"] * math.prod(factors))
        result[i] = solid
    return result


def _nonnegative(value):
    if _number(value) < 0:
        raise ValueError("Distances must be nonnegative")
    return value


def _rules(rules, count):
    if not isinstance(rules, dict) or set(rules) - {"clearance", "envelope", "pairs"}:
        raise ValueError("Unknown assembly rule")
    clearance = _nonnegative(rules.get("clearance", 0))
    pairs = rules.get("pairs", [])
    if not isinstance(pairs, list):
        raise TypeError("Expected a list of pair rules")
    limits = {}
    for pair in pairs:
        if not isinstance(pair, dict) or set(pair) - {"a", "b", "min", "max"}:
            raise ValueError("Unknown pair rule")
        a, b = sorted(_index(pair.get(k), count) for k in ("a", "b"))
        low = _nonnegative(pair.get("min"))
        high = _nonnegative(pair["max"]) if "max" in pair else math.inf
        if a == b or (a, b) in limits or low > high:
            raise ValueError("Invalid or duplicate pair limits")
        limits[a, b] = low, high
    envelope = rules.get("envelope")
    if "envelope" in rules and (
        not isinstance(envelope, list)
        or len(envelope) != 3
        or any(_number(x) <= TOL for x in envelope)
    ):
        raise ValueError("Expected three positive envelope dimensions")
    return clearance, limits, envelope


def _common_volume(first, second):
    op = BRepAlgoAPI_Common()
    op.SetNonDestructive(True)
    for setter, shape in ((op.SetArguments, first), (op.SetTools, second)):
        items = TopTools_ListOfShape()
        items.Append(shape.wrapped)
        setter(items)
    op.Build()
    if not op.IsDone() or op.Shape().IsNull():
        raise ValueError("Cannot compute interference")
    common = cq.Shape.cast(op.Shape())
    if not common.isValid():
        raise ValueError("Invalid interference geometry")
    return math.fsum(_properties(s)[0] for s in common.Solids())


def _measure(first, second, left, right):
    op = BRepExtrema_DistShapeShape(first.wrapped, second.wrapped)
    if not op.IsDone() or op.NbSolution() < 1:
        raise ValueError("Cannot compute minimum separation")
    gap = _nonnegative(op.Value())
    depth = [
        min(a, b) - max(c, d)
        for a, b, c, d in zip(left["max"], right["max"], left["min"], right["min"])
    ]
    overlap = 0.0
    if min(depth) >= 0 or op.InnerSolution():
        # Bounding boxes can intersect through a hole. Conversely a nested
        # solid can have a nonzero surface gap. Test the actual common region.
        overlap = _common_volume(first, second)
        if overlap > 0:
            gap = 0.0
        elif op.InnerSolution():
            raise ValueError("Containment disagrees with intersection")
        elif 0 < min(depth) <= TOL and gap <= TOL:
            # OCCT may collapse a sliver to a contact. Optimal spline bounds
            # themselves have padding, so confirm using unpadded vertex ranges.
            axis = depth.index(min(depth))
            ranges = []
            for solid in (first, second):
                values = [v.toTuple()[axis] for v in solid.Vertices()]
                ranges.append((min(values), max(values)))
            if min(t[1] for t in ranges) - max(t[0] for t in ranges) > 1e-10:
                raise ValueError("Ambiguous intersection within CAD tolerance")
    return gap, overlap


@_checked
def evaluate(solids, rules):
    infos = describe(solids)
    clearance, limits, envelope = _rules(rules, len(solids))
    size = [
        max(info["max"][i] for info in infos) - min(info["min"][i] for info in infos)
        for i in range(3)
    ]
    distances, violations = [], []
    if envelope:
        for i, (actual, maximum) in enumerate(zip(size, envelope)):
            if actual > maximum + TOL:
                violations.append(f"Assembly exceeds {AXES[i]} envelope")
    for a, b in combinations(range(len(solids)), 2):
        gap, overlap = _measure(solids[a], solids[b], infos[a], infos[b])
        distances.append({"a": a + 1, "b": b + 1, "gap": gap, "overlap": overlap})
        low, high = limits.get((a, b), (clearance, math.inf))
        name = f"Parts {a + 1}/{b + 1}"
        if overlap > 0:
            violations.append(f"{name} overlap")
        elif (low > 0 and gap <= TOL) or gap + TOL < low:
            violations.append(f"{name} below minimum clearance")
        elif gap > high + TOL:
            violations.append(f"{name} exceed maximum separation")
    return {
        "passed": not violations,
        "violations": violations,
        "distances": distances,
        "size": size,
    }


@_checked
def save(solids, folder: Path) -> None:
    """Stage both outputs until each indexed STEP solid survives a round trip."""
    infos = describe(solids)
    step, stl = (folder / f"selected.{ext}" for ext in ("step", "stl"))
    if not folder.is_dir() or any(p.exists() or p.is_symlink() for p in (step, stl)):
        raise ValueError("Expected an output directory without prior selected files")
    with tempfile.TemporaryDirectory(dir=folder) as temp:
        draft = Path(temp) / step.name
        mesh = Path(temp) / stl.name
        assembly = cq.Compound.makeCompound(solids)
        if assembly.exportStep(str(draft)) != IFSelect_RetDone:
            raise ValueError("STEP export failed")
        restored = load(draft)
        if len(restored) != len(solids):
            raise ValueError("STEP solid count changed")
        for i, (before, after) in enumerate(zip(solids, restored)):
            info = infos[i]
            _verify(_info(after, i + 1), info["min"], info["max"], info["volume"])
            if math.dist(_properties(before)[1], _properties(after)[1]) > TOL:
                raise ValueError(f"Part {i + 1} centroid changed after STEP export")
        if (
            not cq.Compound.makeCompound(restored).exportStl(str(mesh), parallel=False)
            or mesh.stat().st_size <= 84
        ):
            raise ValueError("STL export failed")
        draft.rename(step)
        mesh.rename(stl)


@_checked
def save_bodies(solids, folder: Path):
    """The viewer imports each file as a mesh. Check indexed bodies in world coordinates."""
    if len(solids) == 1:
        return []
    paths = []
    for i, solid in enumerate(solids, 1):
        info = _info(solid, i)
        path = folder / f"selected-{i}.step"
        if (
            path.exists()
            or path.is_symlink()
            or solid.exportStep(str(path)) != IFSelect_RetDone
        ):
            raise ValueError(f"Part {i} export failed")
        (restored,) = load(path)
        _verify(_info(restored, i), info["min"], info["max"], info["volume"])
        if math.dist(_properties(solid)[1], _properties(restored)[1]) > TOL:
            raise ValueError(f"Part {i} centroid changed during separation")
        paths.append(path)
    return paths
