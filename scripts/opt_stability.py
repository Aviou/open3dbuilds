"""Static tipping reserve under gravity, with a rigid support assembly on level ground."""

import math

import opt_geometry as cad
from OCP.BRep import BRep_Tool
from OCP.GeomLib import GeomLib_IsPlanarSurface
from shapely import MultiPoint, Point

PLANE_TOL = 1e-8
EDGE_SAMPLES = 128
MAX_POINTS = 100000


def _number(value, lo, hi):
    return type(value) in (float, int) and lo <= value <= hi


def validate(spec):
    """Check all caller-supplied values, with masses in grams and points in mm."""
    if not isinstance(spec, dict) or set(spec) != {"margin", "loads"}:
        raise ValueError("Stability requires margin and loads")
    if not _number(spec["margin"], 0, 10000):
        raise ValueError("Tipping margin must be between 0 and 10000 mm")
    loads = spec["loads"]
    if not isinstance(loads, list) or len(loads) > 32:
        raise ValueError("Use up to 32 attached point loads")
    for item in loads:
        if not isinstance(item, dict) or set(item) != {"mass", "point"}:
            raise ValueError("Each payload needs mass and point")
        if not _number(item["mass"], 0, 1e9) or item["mass"] == 0:
            raise ValueError("Use positive payload mass up to 1e9 g")
        point = item["point"]
        if not (
            isinstance(point, list)
            and len(point) == 3
            and all(_number(v, -10000, 10000) for v in point)
        ):
            raise ValueError("Enter three world coordinates within ±10000 mm")
    return spec


def _connected(solids):
    """Require one touching assembly before using a common support polygon."""
    if len(solids) == 1:
        return
    geometry = cad.evaluate(solids, {})
    if not geometry["passed"]:
        raise ValueError("Remove interference before checking stability")
    neighbors = [set() for _ in solids]
    for pair in geometry["distances"]:
        if pair["gap"] <= PLANE_TOL:
            i, j = pair["a"] - 1, pair["b"] - 1
            neighbors[i].add(j)
            neighbors[j].add(i)
    reached = {0}
    stack = [0]
    while stack:
        for index in neighbors[stack.pop()] - reached:
            reached.add(index)
            stack.append(index)
    if len(reached) != len(solids):
        raise ValueError(
            "Stability requires one connected rigid assembly. Model suspended payloads as point loads."
        )


def _support(solids, info):
    # Bounds only locate candidate planes. The hull uses actual boundary points.
    bottom = min(row["min"][2] for row in info)
    contacts = []
    for solid, row in zip(solids, info):
        if row["min"][2] > bottom + cad.TOL:
            continue
        for face in solid.Faces():
            # A flat face can be represented as a spline after an affine STEP edit.
            plane = GeomLib_IsPlanarSurface(
                BRep_Tool.Surface_s(face.wrapped), PLANE_TOL
            )
            if not plane.IsPlanar():
                continue
            normal = plane.Plan().Axis().Direction()
            if math.hypot(normal.X(), normal.Y()) > 1e-10:
                continue
            z = face.Center().z
            if abs(z - bottom) > cad.TOL or face.normalAt().z >= 0:
                continue
            contacts.append((z, face))
    if not contacts:
        raise ValueError(
            "No horizontal support face at the lowest Z. Point or line contacts are unsupported."
        )
    level = min(z for z, _ in contacts)
    # OCCT's optimal bounds add about 1e-7 mm of padding to spline surfaces.
    if abs(level - bottom) > 2e-7:
        raise ValueError("Lowest support plane is ambiguous")
    points = []
    for z, face in contacts:
        if abs(level - z) > PLANE_TOL:
            # Excluding a nearly coincident foot is conservative.
            continue
        for edge in face.outerWire().Edges():
            samples, _ = edge.sample(2 if edge.geomType() == "LINE" else EDGE_SAMPLES)
            if len(samples) < 2 or len(points) + len(samples) > MAX_POINTS:
                raise ValueError("Support boundary is degenerate or too complex")
            for p in samples:
                if (
                    not all(math.isfinite(v) for v in p.toTuple())
                    or abs(p.z - level) > PLANE_TOL
                ):
                    raise ValueError("Ambiguous support edge")
                points.append((p.x, p.y))
    hull = MultiPoint(points).convex_hull
    if hull.geom_type != "Polygon" or hull.area <= cad.TOL**2:
        raise ValueError("Support must span a two-dimensional area")
    # Rotated edges can describe their shared end with slightly different
    # floating-point coordinates. Collapse these duplicate corners.
    hull = hull.simplify(PLANE_TOL)
    # Keep the report bounded. Thinning the boundary only ever shrinks the hull.
    vertices = list(hull.exterior.coords)[:-1]
    if len(vertices) > 256:
        hull = MultiPoint(
            [vertices[i * len(vertices) // 256] for i in range(256)]
        ).convex_hull
    if hull.geom_type != "Polygon" or hull.area <= cad.TOL**2:
        raise ValueError("Support boundary is too narrow")
    return level, hull


def evaluate(solids, densities, spec):
    """Return a signed XY margin in mm. Positive means the projection is inside."""
    validate(spec)
    if (
        not isinstance(densities, list)
        or len(densities) != len(solids)
        or not all(_number(v, 0.001, 30) for v in densities)
    ):
        raise ValueError("Supply one density from 0.001 to 30 g/cm³ per solid")
    try:
        info = cad.describe(solids)
        _connected(solids)
        ground, hull = _support(solids, info)
        # Reuse the adaptive solid integral from geometry verification. One
        # cm³ is 1000 mm³. Gravity cancels in the weighted center calculation.
        masses = []
        for solid, density in zip(solids, densities):
            volume, center = cad._properties(solid)
            masses.append((volume * density / 1000, center))
        masses.extend((item["mass"], item["point"]) for item in spec["loads"])
        total = math.fsum(mass for mass, _ in masses)
        center = [
            math.fsum(mass * point[axis] for mass, point in masses) / total
            for axis in range(3)
        ]
        projected = Point(center[:2])
        distance = projected.distance(hull.boundary)
        margin = distance if hull.contains(projected) else -distance
        if not all(math.isfinite(value) for value in [*center, margin, total]):
            raise ValueError("Non-finite stability result")
        violations = []
        if margin <= PLANE_TOL:
            violations.append(
                "Center of mass projects onto or outside the support boundary"
            )
        elif margin < spec["margin"]:
            violations.append("Tipping margin below requested reserve")
        return {
            "passed": not violations,
            "margin": margin,
            "center": center,
            "groundZ": ground,
            "massGrams": total,
            "hull": [list(point) for point in list(hull.exterior.coords)[:-1]],
            "violations": violations,
        }
    except ValueError:
        raise
    except Exception as exc:
        raise ValueError("Cannot verify support geometry and center of mass") from exc
