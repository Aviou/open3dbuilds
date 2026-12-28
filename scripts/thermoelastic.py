"""Steady heat conduction and one-way small-strain thermoelasticity (mm, N, W)."""

import json
import sys
from pathlib import Path
import numpy as np
from skfem import (
    Basis,
    FacetBasis,
    MeshTet,
    ElementTetP1,
    ElementTetP2,
    ElementVector,
    LinearForm,
    asm,
    solve,
    condense,
)
from skfem.models.poisson import laplace, mass, unit_load
from skfem.models.elasticity import linear_elasticity, lame_parameters, linear_stress
from skfem.helpers import div, sym_grad

sys.path.insert(
    0,
    str(
        Path(__file__).resolve().parents[1]
        / "vendor/cadquery/skills/open3dbuilds/scripts"
    ),
)
from open3dbuilds.stress import tetrahedra, patch


def compute(path, volume, c):
    h = c["size"]
    if not (
        0.2 <= h <= 100
        and 0 < volume / h**3 <= 3000
        and c["k"] > 0
        and c["power"] >= 0
        and c["film"] >= 0
        and c["young"] > 0
        and 0 <= c["poisson"] < 0.499
        and c["pressure"] >= 0
        and min(c["sink"], c["ambient"], c["reference"]) >= -273.15
        and len(c["force"]) == 3
        and np.isfinite(
            [
                c[k]
                for k in (
                    "power",
                    "k",
                    "sink",
                    "ambient",
                    "film",
                    "reference",
                    "pressure",
                    "alpha",
                    "young",
                )
            ]
            + c["force"]
        ).all()
    ):
        raise ValueError("Invalid thermal, mesh or material values")
    xyz, tets = tetrahedra(path, h)
    if not 2 <= len(tets) <= 20000:
        raise ValueError("Refine or coarsen the mesh")
    m = MeshTet(xyz.T.copy(), tets.T.copy()).remove_unused_nodes()
    scalar = ElementTetP1()
    temp = Basis(m, scalar, intorder=2)
    if abs(temp.dx.sum() / volume - 1) > 0.04:
        raise ValueError("Mesh volume error exceeds 4%")
    base = patch(m, c["fixed"])
    end = patch(m, c["loaded"])
    if np.intersect1d(base, end).size:
        raise ValueError("Choose distinct faces")
    sink = temp.get_dofs(facets=base).all()
    hot = FacetBasis(m, scalar, facets=end)
    exposed = np.setdiff1d(m.boundary_facets(), np.union1d(base, end))
    # Solve the rise above sink temperature. Ambient may differ from sink.
    K = c["k"] / 1000 * asm(laplace, temp)
    rhs = c["power"] * asm(unit_load, hot) / hot.dx.sum()
    ambient = c["ambient"] - c["sink"]
    if c["film"] and exposed.size:
        side = FacetBasis(m, scalar, facets=exposed)
        convection = c["film"] * 1e-6 * asm(mass, side)
        K += convection
        rhs += convection @ np.full(temp.N, ambient)
    else:
        convection = None
    rise = solve(*condense(K, rhs, D=sink))
    removed = float(-(K @ rise - rhs)[sink].sum())
    air = (
        float((convection @ (rise - ambient)).sum()) if convection is not None else 0.0
    )
    if not np.isfinite(rise).all() or abs(removed + air - c["power"]) > 1e-6 * max(
        1, abs(air), c["power"]
    ):
        raise ValueError("Heat balance failed")
    T = rise + c["sink"]
    vec = ElementVector(ElementTetP2())
    mech = Basis(m, vec, intorder=2)
    if mech.N > 85000:
        raise ValueError("Too many mechanical DOFs")
    clamp = mech.get_dofs(facets=base).all()
    face = FacetBasis(m, vec, facets=end, intorder=2)
    lam, mu = lame_parameters(c["young"], c["poisson"])
    beta = (3 * lam + 2 * mu) * c["alpha"] * 1e-6
    traction = np.asarray(c["force"]) / face.dx.sum()
    delta = temp.interpolate(T - c["reference"])

    @LinearForm
    def thermal(v, w):
        return beta * delta * div(v)

    @LinearForm
    def external(v, w):
        return sum(traction[i] * v[i] for i in range(3)) - c["pressure"] * sum(
            w.n[i] * v[i] for i in range(3)
        )

    A = asm(linear_elasticity(lam, mu), mech)
    applied = asm(external, face)
    b = applied + asm(thermal, mech)
    u = solve(*condense(A, b, D=clamp))
    reaction = np.zeros_like(b)
    reaction[clamp] = (A @ u - b)[clamp]
    sums = lambda f: np.array([f[d].sum() for d in mech.split_indices()])
    if not np.isfinite(u).all() or np.linalg.norm(
        sums(reaction) + sums(applied)
    ) > 1e-6 * max(1, np.linalg.norm(b)):
        raise ValueError("Unbalanced mechanical reactions")
    # Quadratic displacement and linear temperature give linear element stress.
    eye = np.eye(3)[:, :, None]
    sigma = linear_stress(lam, mu)(sym_grad(mech.interpolate(u))).mean(
        -1
    ) - eye * beta * delta.mean(-1)
    dev = sigma - eye * np.trace(sigma, axis1=0, axis2=1) / 3
    vm = np.sqrt(1.5 * np.sum(dev**2, axis=(0, 1)))
    surface = m.boundary_facets()
    return dict(
        case=c,
        elements=len(tets),
        minimum=float(T.min()),
        maximum=float(T.max()),
        sinkW=removed,
        airW=air,
        peak=float(vm.max()),
        reaction=sums(reaction).tolist(),
        displacement=float(np.linalg.norm(u.reshape(-1, 3), axis=1).max()),
        vertices=m.p.T.tolist(),
        triangles=m.facets[:, surface].T.tolist(),
        temperature=T.tolist(),
        motion=u[mech.nodal_dofs].T.tolist(),
        stress=vm[m.f2t[0, surface]].tolist(),
    )


def write_result(dest, case):
    folder = dest / "versions/v001/files"
    parts = json.loads((folder / "report.json").read_text())["parts"]
    part = next(p for p in parts if p["id"] == case["key"])
    result = compute(folder / "parts" / (part["id"] + ".step"), part["volume"], case)
    (dest / "thermal.json").write_text(json.dumps(result, allow_nan=False))
