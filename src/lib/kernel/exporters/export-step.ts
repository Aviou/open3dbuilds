// Spec 03 §4.4: ISO 10303-21 AP242 Faceted Solid STEP Exporter
// Preserves 100% of triangles (zero decimation) and shares deduplicated VERTEX_POINT &
// EDGE_CURVE entities across adjacent faces so downstream CAD kernels (OpenCASCADE,
// FreeCAD, Fusion 360, SolidWorks) stitch closed meshes into valid MANIFOLD_SOLID_BREP solids.

import type { PackedPartMesh, PartInstance } from "@/workers/protocol";
import { matrixDet3 } from "./export-stl";

function fmt(n: number): string {
  const v = Math.abs(n) < 1e-6 ? 0 : n;
  return v.toFixed(5);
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
  const dirZ = emit("DIRECTION('AxisZ',(0.,0.,1.))");
  const dirX = emit("DIRECTION('AxisX',(1.,0.,0.))");
  const worldAxis = emit(`AXIS2_PLACEMENT_3D('World',#${origin},#${dirZ},#${dirX})`);

  const solidIds: number[] = [];

  for (const inst of instances) {
    const part = partMap.get(inst.partId);
    if (!part) continue;

    const m = inst.matrix16;
    const flip = matrixDet3(m) < 0;
    const pos = part.positions;
    const idx = part.indices;
    const triCount = Math.floor(idx.length / 3);

    // 1. Deduplicate world-space vertices (quantized to 1e-4 mm) so adjacent triangles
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

    // 2. Deduplicate undirected edges so shared edges emit one EDGE_CURVE and opposite
    // ORIENTED_EDGEs (.T. / .F.) — required for OpenCASCADE to form a valid CLOSED_SHELL solid.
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
        const d = emit(`DIRECTION('',(${fmt(dx / l)},${fmt(dy / l)},${fmt(dz / l)}))`);
        const vec = emit(`VECTOR('',#${d},1.)`);
        const ln = emit(`LINE('',#${canonPtIds[lo]},#${vec})`);
        ecId = emit(`EDGE_CURVE('',#${canonVtxIds[lo]},#${canonVtxIds[hi]},#${ln},.T.)`);
        edgeCurveCache.set(eKey, ecId);
      }
      return emit(`ORIENTED_EDGE('',*,*,#${ecId},${forward ? ".T." : ".F."})`);
    };

    // 3. Emit ALL non-degenerate faces (zero decimation / zero dropped triangles).
    const faceIds: number[] = [];
    for (let t = 0; t < triCount; t++) {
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
      const e1Len = Math.hypot(e1x, e1y, e1z);
      if (nLen < 1e-8 || e1Len < 1e-7) continue;

      const oe1 = getOrientedEdge(cA, cB);
      const oe2 = getOrientedEdge(cB, cC);
      const oe3 = getOrientedEdge(cC, cA);

      const loop = emit(`EDGE_LOOP('',(#${oe1},#${oe2},#${oe3}))`);
      const bound = emit(`FACE_OUTER_BOUND('',#${loop},.T.)`);
      const dN = emit(`DIRECTION('',(${fmt(nx / nLen)},${fmt(ny / nLen)},${fmt(nz / nLen)}))`);
      const dRef = emit(`DIRECTION('',(${fmt(e1x / e1Len)},${fmt(e1y / e1Len)},${fmt(e1z / e1Len)}))`);
      const plAxis = emit(`AXIS2_PLACEMENT_3D('',#${canonPtIds[cA]},#${dN},#${dRef})`);
      const plane = emit(`PLANE('',#${plAxis})`);
      const face = emit(`ADVANCED_FACE('',(#${bound}),#${plane},.T.)`);
      faceIds.push(face);
    }

    if (faceIds.length > 0) {
      const shell = emit(`CLOSED_SHELL('${inst.name.replace(/'/g, "")}',(${faceIds.map((f) => `#${f}`).join(",")}))`);
      const solid = emit(`MANIFOLD_SOLID_BREP('${inst.name.replace(/'/g, "")}',#${shell})`);
      solidIds.push(solid);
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
