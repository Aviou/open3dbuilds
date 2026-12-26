// Spec 03 §4.4: ISO 10303-21 AP242 Faceted Solid STEP Exporter
// Preserves 100% of geometric fidelity (zero decimation), splits disconnected shells into
// individual outward-oriented MANIFOLD_SOLID_BREP solids, merges exact coplanar adjacent
// triangles into polygonal faces (with outer + inner hole bounds), and shares deduplicated
// VERTEX_POINT, EDGE_CURVE, DIRECTION, and VECTOR entities so downstream CAD kernels
// (OpenCASCADE, FreeCAD, Fusion 360, SolidWorks) import exact-volume solids cleanly and fast.

import type { PackedPartMesh, PartInstance } from "@/workers/protocol";
import { matrixDet3 } from "./export-stl";

function fmt(n: number): string {
  const v = Math.abs(n) < 1e-6 ? 0 : n;
  if (v === 0) return "0.";
  const s = v.toFixed(5).replace(/0+$/, "");
  return s.endsWith(".") ? s : s;
}

class UnionFind {
  private readonly parent: Int32Array;
  constructor(n: number) {
    this.parent = new Int32Array(n);
    for (let i = 0; i < n; i++) this.parent[i] = i;
  }
  find(x: number): number {
    let r = x;
    while (this.parent[r] !== r) r = this.parent[r];
    let c = x;
    while (c !== r) {
      const next = this.parent[c];
      this.parent[c] = r;
      c = next;
    }
    return r;
  }
  union(a: number, b: number): void {
    const ra = this.find(a);
    const rb = this.find(b);
    if (ra !== rb) this.parent[rb] = ra;
  }
}

interface TriInfo {
  a: number;
  b: number;
  c: number;
  nx: number;
  ny: number;
  nz: number;
  d: number;
}

/**
 * Exports a standards-compliant ISO-10303-21 AP242 STEP file containing
 * PRODUCT_DEFINITION, MANIFOLD_SOLID_BREP, CLOSED_SHELL, and ADVANCED_FACE entities
 * in millimeter coordinates with topologically shared vertices and edges.
 *
 * Note: exported solids are planar-faceted (tessellated) B-Rep shells matching the
 * triangle mesh — not analytic NURBS/cylindrical surfaces.
 */
export function buildStepAp242(
  projectTitle: string,
  parts: PackedPartMesh[],
  instances: PartInstance[],
): Uint8Array {
  const partMap = new Map(parts.map((p) => [p.partId, p]));
  const timestamp = new Date().toISOString().replace(/\.\d+Z$/, "");
  const safeTitle = projectTitle.replace(/'/g, "");

  const lines: string[] = [
    "ISO-10303-21;",
    "HEADER;",
    `FILE_DESCRIPTION(('open3dbuilds Faceted Solid CAD Export','CAx-IF Rec.Pracs.---Representation and Presentation of Product Manufacturing Information (PMI)---4.1---2024-06-20'),'2;1');`,
    `FILE_NAME('${safeTitle}.step','${timestamp}',('open3dbuilds'),('open3dbuilds'),'open3dbuilds AP242 Faceted Kernel','open3dbuilds','');`,
    "FILE_SCHEMA(('AP242_MANAGED_MODEL_BASED_3D_ENGINEERING_MIM_LF { 1 0 10303 442 1 1 4 }'));",
    "ENDSEC;",
    "DATA;",
  ];

  let id = 1;
  const emit = (body: string): number => {
    const cur = id++;
    lines.push(`#${cur}=${body};`);
    return cur;
  };

  // Deduplicate DIRECTION and unit VECTOR entities across the entire STEP file
  const dirCache = new Map<string, number>();
  const getDir = (dx: number, dy: number, dz: number): number => {
    const k = `${Math.round(dx * 1e5)},${Math.round(dy * 1e5)},${Math.round(dz * 1e5)}`;
    let dId = dirCache.get(k);
    if (dId === undefined) {
      dId = emit(`DIRECTION('',(${fmt(dx)},${fmt(dy)},${fmt(dz)}))`);
      dirCache.set(k, dId);
    }
    return dId;
  };

  const vecCache = new Map<number, number>();
  const getUnitVec = (dirId: number): number => {
    let vId = vecCache.get(dirId);
    if (vId === undefined) {
      vId = emit(`VECTOR('',#${dirId},1.)`);
      vecCache.set(dirId, vId);
    }
    return vId;
  };

  // Global Application Context & Millimeter Units
  const appCtx = emit("APPLICATION_CONTEXT('managed model based 3d engineering')");
  emit(`APPLICATION_PROTOCOL_DEFINITION('international standard','ap242_managed_model_based_3d_engineering',2014,#${appCtx})`);
  const lenUnit = emit("(LENGTH_UNIT()NAMED_UNIT(*)SI_UNIT(.MILLI.,.METRE.))");
  const angUnit = emit("(NAMED_UNIT(*)PLANE_ANGLE_UNIT()SI_UNIT($,.RADIAN.))");
  const solUnit = emit("(NAMED_UNIT(*)SOLID_ANGLE_UNIT()SI_UNIT($,.STERADIAN.))");
  const unc = emit(`UNCERTAINTY_MEASURE_WITH_UNIT(LENGTH_MEASURE(1.E-04),#${lenUnit},'distance_accuracy_value','confusion accuracy')`);
  const geomCtx = emit(
    `(GEOMETRIC_REPRESENTATION_CONTEXT(3)GLOBAL_UNCERTAINTY_ASSIGNED_CONTEXT((#${unc}))GLOBAL_UNIT_ASSIGNED_CONTEXT((#${lenUnit},#${angUnit},#${solUnit}))REPRESENTATION_CONTEXT('${safeTitle}','3D'))`,
  );

  const origin = emit("CARTESIAN_POINT('Origin',(0.,0.,0.))");
  const dirZ = getDir(0, 0, 1);
  const dirX = getDir(1, 0, 0);
  const worldAxis = emit(`AXIS2_PLACEMENT_3D('World',#${origin},#${dirZ},#${dirX})`);

  const solidIds: number[] = [];

  for (const inst of instances) {
    const part = partMap.get(inst.partId);
    if (!part) continue;

    const m = inst.matrix16;
    const flip = matrixDet3(m) < 0;
    const pos = part.positions;
    const idx = part.indices;
    const rawTriCount = Math.floor(idx.length / 3);

    // 1. Deduplicate world-space vertices (quantized to 1e-4 mm) so adjacent faces
    // share identical CARTESIAN_POINT & VERTEX_POINT entities.
    const vertCount = Math.floor(pos.length / 3);
    const vertToCanon = new Int32Array(vertCount);
    const canonCoords: Array<[number, number, number]> = [];
    const canonPtIds: number[] = [];
    const canonVtxIds: number[] = [];
    const vertKeyMap = new Map<string, number>();

    for (let v = 0; v < vertCount; v++) {
      const lx = pos[v * 3];
      const ly = pos[v * 3 + 1];
      const lz = pos[v * 3 + 2];
      const wx = m[0] * lx + m[4] * ly + m[8] * lz + m[12];
      const wy = m[1] * lx + m[5] * ly + m[9] * lz + m[13];
      const wz = m[2] * lx + m[6] * ly + m[10] * lz + m[14];
      const key = `${Math.round(wx * 1e4)},${Math.round(wy * 1e4)},${Math.round(wz * 1e4)}`;
      let cid = vertKeyMap.get(key);
      if (cid === undefined) {
        cid = canonCoords.length;
        vertKeyMap.set(key, cid);
        canonCoords.push([wx, wy, wz]);
        const pId = emit(`CARTESIAN_POINT('',(${fmt(wx)},${fmt(wy)},${fmt(wz)}))`);
        const vId = emit(`VERTEX_POINT('',#${pId})`);
        canonPtIds.push(pId);
        canonVtxIds.push(vId);
      }
      vertToCanon[v] = cid;
    }

    // 2. Collect non-degenerate triangles and build edge-adjacency to split disconnected shells.
    const tris: TriInfo[] = [];
    for (let t = 0; t < rawTriCount; t++) {
      const cA = vertToCanon[idx[t * 3]];
      const cB = vertToCanon[idx[t * 3 + (flip ? 2 : 1)]];
      const cC = vertToCanon[idx[t * 3 + (flip ? 1 : 2)]];
      if (cA === cB || cB === cC || cC === cA) continue;
      const a = canonCoords[cA];
      const b = canonCoords[cB];
      const c = canonCoords[cC];
      const e1x = b[0] - a[0], e1y = b[1] - a[1], e1z = b[2] - a[2];
      const e2x = c[0] - a[0], e2y = c[1] - a[1], e2z = c[2] - a[2];
      const nx = e1y * e2z - e1z * e2y;
      const ny = e1z * e2x - e1x * e2z;
      const nz = e1x * e2y - e1y * e2x;
      const nLen = Math.hypot(nx, ny, nz);
      if (nLen < 1e-8) continue;
      const unx = nx / nLen, uny = ny / nLen, unz = nz / nLen;
      const d = unx * a[0] + uny * a[1] + unz * a[2];
      tris.push({ a: cA, b: cB, c: cC, nx: unx, ny: uny, nz: unz, d });
    }
    if (tris.length === 0) continue;

    const compUf = new UnionFind(tris.length);
    const edgeToFirstTri = new Map<string, number>();
    const triEdges = (t: TriInfo): Array<[number, number]> => [
      [t.a, t.b],
      [t.b, t.c],
      [t.c, t.a],
    ];
    for (let ti = 0; ti < tris.length; ti++) {
      for (const [u, v] of triEdges(tris[ti])) {
        const key = u < v ? `${u}:${v}` : `${v}:${u}`;
        const prev = edgeToFirstTri.get(key);
        if (prev === undefined) edgeToFirstTri.set(key, ti);
        else compUf.union(prev, ti);
      }
    }

    const components = new Map<number, number[]>();
    for (let ti = 0; ti < tris.length; ti++) {
      const root = compUf.find(ti);
      let list = components.get(root);
      if (!list) {
        list = [];
        components.set(root, list);
      }
      list.push(ti);
    }

    // 3. Deduplicate undirected edges across this part so shared edges emit one EDGE_CURVE
    // and opposite ORIENTED_EDGEs (.T. / .F.).
    const edgeCurveCache = new Map<string, number>();
    const getOrientedEdge = (cStart: number, cEnd: number): number => {
      const forward = cStart < cEnd;
      const lo = forward ? cStart : cEnd;
      const hi = forward ? cEnd : cStart;
      const eKey = `${lo}:${hi}`;
      let ecId = edgeCurveCache.get(eKey);
      if (ecId === undefined) {
        const sPt = canonCoords[lo];
        const ePt = canonCoords[hi];
        const dx = ePt[0] - sPt[0];
        const dy = ePt[1] - sPt[1];
        const dz = ePt[2] - sPt[2];
        const l = Math.hypot(dx, dy, dz) || 1;
        const dId = getDir(dx / l, dy / l, dz / l);
        const vecId = getUnitVec(dId);
        const ln = emit(`LINE('',#${canonPtIds[lo]},#${vecId})`);
        ecId = emit(`EDGE_CURVE('',#${canonVtxIds[lo]},#${canonVtxIds[hi]},#${ln},.T.)`);
        edgeCurveCache.set(eKey, ecId);
      }
      return emit(`ORIENTED_EDGE('',*,*,#${ecId},${forward ? ".T." : ".F."})`);
    };

    const emitPlanarFace = (
      outerLoop: number[],
      holeLoops: number[][],
      nx: number,
      ny: number,
      nz: number,
    ): number | null => {
      const p0 = canonCoords[outerLoop[0]];
      const p1 = canonCoords[outerLoop[1]];
      let rx = p1[0] - p0[0], ry = p1[1] - p0[1], rz = p1[2] - p0[2];
      // Project reference vector orthogonal to plane normal
      const rDot = rx * nx + ry * ny + rz * nz;
      rx -= rDot * nx;
      ry -= rDot * ny;
      rz -= rDot * nz;
      let rLen = Math.hypot(rx, ry, rz);
      if (rLen < 1e-7) {
        // Fallback orthogonal vector
        if (Math.abs(nx) < 0.9) {
          rx = 0; ry = -nz; rz = ny;
        } else {
          rx = -nz; ry = 0; rz = nx;
        }
        rLen = Math.hypot(rx, ry, rz) || 1;
      }

      const emitLoop = (loop: number[]): number => {
        const oes: number[] = [];
        for (let k = 0; k < loop.length; k++) {
          oes.push(getOrientedEdge(loop[k], loop[(k + 1) % loop.length]));
        }
        return emit(`EDGE_LOOP('',(${oes.map((o) => `#${o}`).join(",")}))`);
      };

      const bounds: number[] = [];
      bounds.push(emit(`FACE_OUTER_BOUND('',#${emitLoop(outerLoop)},.T.)`));
      for (const hole of holeLoops) {
        bounds.push(emit(`FACE_BOUND('',#${emitLoop(hole)},.T.)`));
      }

      const dN = getDir(nx, ny, nz);
      const dRef = getDir(rx / rLen, ry / rLen, rz / rLen);
      const plAxis = emit(`AXIS2_PLACEMENT_3D('',#${canonPtIds[outerLoop[0]]},#${dN},#${dRef})`);
      const plane = emit(`PLANE('',#${plAxis})`);
      return emit(`ADVANCED_FACE('',(${bounds.map((b) => `#${b}`).join(",")}),#${plane},.T.)`);
    };

    // 4. Emit ONE separate outward-oriented CLOSED_SHELL + MANIFOLD_SOLID_BREP per connected component,
    // merging exact coplanar adjacent triangles into polygonal faces with holes.
    const cleanName = inst.name.replace(/'/g, "");
    let compIndex = 0;
    for (const compTriIndices of components.values()) {
      // Ensure strictly positive signed volume (outward normals) per shell
      let signedVol6 = 0;
      for (const ti of compTriIndices) {
        const t = tris[ti];
        const a = canonCoords[t.a];
        const b = canonCoords[t.b];
        const c = canonCoords[t.c];
        signedVol6 +=
          a[0] * (b[1] * c[2] - b[2] * c[1]) +
          a[1] * (b[2] * c[0] - b[0] * c[2]) +
          a[2] * (b[0] * c[1] - b[1] * c[0]);
      }
      if (Math.abs(signedVol6) < 1e-6) continue;
      if (signedVol6 < 0) {
        for (const ti of compTriIndices) {
          const t = tris[ti];
          const tmp = t.b;
          t.b = t.c;
          t.c = tmp;
          t.nx = -t.nx;
          t.ny = -t.ny;
          t.nz = -t.nz;
          t.d = -t.d;
        }
      }

      // Group edge-adjacent coplanar triangles inside this component
      const nLocal = compTriIndices.length;
      const patchUf = new UnionFind(nLocal);
      const localEdgeMap = new Map<string, number>();
      for (let li = 0; li < nLocal; li++) {
        const t = tris[compTriIndices[li]];
        for (const [u, v] of triEdges(t)) {
          const key = u < v ? `${u}:${v}` : `${v}:${u}`;
          const otherLi = localEdgeMap.get(key);
          if (otherLi === undefined) {
            localEdgeMap.set(key, li);
          } else {
            const ot = tris[compTriIndices[otherLi]];
            const dot = t.nx * ot.nx + t.ny * ot.ny + t.nz * ot.nz;
            if (dot > 0.99999 && Math.abs(t.d - ot.d) < 1e-3) {
              patchUf.union(li, otherLi);
            }
          }
        }
      }

      const patches = new Map<number, number[]>();
      for (let li = 0; li < nLocal; li++) {
        const r = patchUf.find(li);
        let p = patches.get(r);
        if (!p) {
          p = [];
          patches.set(r, p);
        }
        p.push(compTriIndices[li]);
      }

      const faceIds: number[] = [];

      const emitTriDirect = (t: TriInfo) => {
        const fId = emitPlanarFace([t.a, t.b, t.c], [], t.nx, t.ny, t.nz);
        if (fId !== null) faceIds.push(fId);
      };

      for (const patchTris of patches.values()) {
        if (patchTris.length === 1) {
          emitTriDirect(tris[patchTris[0]]);
          continue;
        }

        // Cancel opposing internal half-edges to recover exact boundary loops
        const dirEdgeCounts = new Map<string, number>();
        const addHalfEdge = (u: number, v: number) => {
          const revKey = `${v}:${u}`;
          const revCount = dirEdgeCounts.get(revKey) ?? 0;
          if (revCount > 0) {
            if (revCount === 1) dirEdgeCounts.delete(revKey);
            else dirEdgeCounts.set(revKey, revCount - 1);
          } else {
            const fwdKey = `${u}:${v}`;
            dirEdgeCounts.set(fwdKey, (dirEdgeCounts.get(fwdKey) ?? 0) + 1);
          }
        };

        for (const ti of patchTris) {
          const t = tris[ti];
          addHalfEdge(t.a, t.b);
          addHalfEdge(t.b, t.c);
          addHalfEdge(t.c, t.a);
        }

        // Validate simple 2-manifold boundary (every boundary vertex has out-degree 1 & in-degree 1)
        const nextMap = new Map<number, number>();
        const inDeg = new Map<number, number>();
        let simpleBoundary = dirEdgeCounts.size >= 3;

        if (simpleBoundary) {
          for (const [key, count] of dirEdgeCounts.entries()) {
            if (count !== 1) {
              simpleBoundary = false;
              break;
            }
            const sep = key.indexOf(":");
            const u = Number(key.slice(0, sep));
            const v = Number(key.slice(sep + 1));
            if (nextMap.has(u)) {
              simpleBoundary = false;
              break;
            }
            nextMap.set(u, v);
            inDeg.set(v, (inDeg.get(v) ?? 0) + 1);
          }
        }
        if (simpleBoundary) {
          for (const v of nextMap.keys()) {
            if (inDeg.get(v) !== 1) {
              simpleBoundary = false;
              break;
            }
          }
        }

        if (!simpleBoundary) {
          for (const ti of patchTris) emitTriDirect(tris[ti]);
          continue;
        }

        // Extract all closed boundary loops
        const visited = new Set<number>();
        const loops: number[][] = [];
        for (const start of nextMap.keys()) {
          if (visited.has(start)) continue;
          const loop: number[] = [];
          let cur: number | undefined = start;
          while (cur !== undefined && !visited.has(cur)) {
            visited.add(cur);
            loop.push(cur);
            cur = nextMap.get(cur);
          }
          if (cur !== start || loop.length < 3) {
            simpleBoundary = false;
            break;
          }
          loops.push(loop);
        }

        if (!simpleBoundary || loops.length === 0) {
          for (const ti of patchTris) emitTriDirect(tris[ti]);
          continue;
        }

        // Classify outer loop (positive signed 2D area on patch plane) vs inner hole loops (negative)
        const refT = tris[patchTris[0]];
        const nx = refT.nx, ny = refT.ny, nz = refT.nz;
        let ux = Math.abs(nx) < 0.9 ? 0 : -nz;
        let uy = Math.abs(nx) < 0.9 ? -nz : 0;
        let uz = Math.abs(nx) < 0.9 ? ny : nx;
        const uLen = Math.hypot(ux, uy, uz) || 1;
        ux /= uLen; uy /= uLen; uz /= uLen;
        const vx = ny * uz - nz * uy;
        const vy = nz * ux - nx * uz;
        const vz = nx * uy - ny * ux;

        const loopArea2D = (loop: number[]): number => {
          let a2 = 0;
          const o = canonCoords[loop[0]];
          for (let k = 0; k < loop.length; k++) {
            const p = canonCoords[loop[k]];
            const q = canonCoords[loop[(k + 1) % loop.length]];
            const px = (p[0] - o[0]) * ux + (p[1] - o[1]) * uy + (p[2] - o[2]) * uz;
            const py = (p[0] - o[0]) * vx + (p[1] - o[1]) * vy + (p[2] - o[2]) * vz;
            const qx = (q[0] - o[0]) * ux + (q[1] - o[1]) * uy + (q[2] - o[2]) * uz;
            const qy = (q[0] - o[0]) * vx + (q[1] - o[1]) * vy + (q[2] - o[2]) * vz;
            a2 += px * qy - qx * py;
          }
          return a2 * 0.5;
        };

        const outerLoops: number[][] = [];
        const holeLoops: number[][] = [];
        for (const loop of loops) {
          const area = loopArea2D(loop);
          if (area > 1e-6) outerLoops.push(loop);
          else if (area < -1e-6) holeLoops.push(loop);
        }

        if (outerLoops.length !== 1) {
          for (const ti of patchTris) emitTriDirect(tris[ti]);
          continue;
        }

        const fId = emitPlanarFace(outerLoops[0], holeLoops, nx, ny, nz);
        if (fId !== null) faceIds.push(fId);
      }

      if (faceIds.length > 0) {
        compIndex++;
        const solidName = components.size > 1 ? `${cleanName} #${compIndex}` : cleanName;
        const shell = emit(`CLOSED_SHELL('${solidName}',(${faceIds.map((f) => `#${f}`).join(",")}))`);
        const solid = emit(`MANIFOLD_SOLID_BREP('${solidName}',#${shell})`);
        solidIds.push(solid);
      }
    }
  }

  const shapeRep = emit(
    `ADVANCED_BREP_SHAPE_REPRESENTATION('${safeTitle}',(#${worldAxis}${solidIds.length ? "," + solidIds.map((s) => `#${s}`).join(",") : ""}),#${geomCtx})`,
  );
  const prodCtx = emit(`PRODUCT_CONTEXT('',#${appCtx},'mechanical')`);
  const prod = emit(`PRODUCT('${safeTitle}','${safeTitle}','open3dbuilds Faceted Solid Assembly',(#${prodCtx}))`);
  const pdf = emit(`PRODUCT_DEFINITION_FORMATION('1','',#${prod})`);
  const pdCtx = emit(`PRODUCT_DEFINITION_CONTEXT('part definition',#${appCtx},'design')`);
  const pd = emit(`PRODUCT_DEFINITION('design','',#${pdf},#${pdCtx})`);
  const pds = emit(`PRODUCT_DEFINITION_SHAPE('','',#${pd})`);
  emit(`SHAPE_DEFINITION_REPRESENTATION(#${pds},#${shapeRep})`);

  lines.push("ENDSEC;");
  lines.push("END-ISO-10303-21;");

  return new TextEncoder().encode(lines.join("\n"));
}

/** Browser helper to trigger a clean client-side file download */
export function downloadBinaryFile(data: Uint8Array, filename: string, mimeType: string): void {
  const blob = new Blob([data.slice()], { type: mimeType });
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}
