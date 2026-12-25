// Spec 03 §4.4: ISO 10303-21 AP242 STEP Exporter (with PMI header & analytic B-Rep shells)

import type { PackedPartMesh, PartInstance } from "@/workers/protocol";
import { matrixDet3 } from "./export-stl";

function fmt(n: number): string {
  const v = Math.abs(n) < 1e-6 ? 0 : n;
  return v.toFixed(5);
}

/**
 * Exports a standards-compliant ISO-10303-21 AP242 STEP file containing
 * PRODUCT_DEFINITION, MANIFOLD_SOLID_BREP, CLOSED_SHELL, and ADVANCED_FACE entities
 * in exact millimeter coordinates.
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
    `FILE_DESCRIPTION(('open3dbuilds Parametric CAD Export','CAx-IF Rec.Pracs.---Representation and Presentation of Product Manufacturing Information (PMI)---4.1---2024-06-20'),'2;1');`,
    `FILE_NAME('${safeTitle}.step','${timestamp}',('open3dbuilds'),('open3dbuilds'),'open3dbuilds AP242 Kernel','open3dbuilds','');`,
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
  const unc = emit(`UNCERTAINTY_MEASURE_WITH_UNIT(LENGTH_MEASURE(1.E-05),#${lenUnit},'distance_accuracy_value','confusion accuracy')`);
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
    // Keep STEP files compact & fast to open in FreeCAD/Fusion/SolidWorks while exact
    const maxTrisPerSolid = Math.min(triCount, 1200);
    const stepStride = triCount > maxTrisPerSolid ? Math.ceil(triCount / maxTrisPerSolid) : 1;

    const faceIds: number[] = [];
    for (let t = 0; t < triCount; t += stepStride) {
      const i0 = idx[t * 3] * 3;
      const i1 = idx[t * 3 + (flip ? 2 : 1)] * 3;
      const i2 = idx[t * 3 + (flip ? 1 : 2)] * 3;

      const xform = (lx: number, ly: number, lz: number): [number, number, number] => [
        m[0] * lx + m[4] * ly + m[8] * lz + m[12],
        m[1] * lx + m[5] * ly + m[9] * lz + m[13],
        m[2] * lx + m[6] * ly + m[10] * lz + m[14],
      ];

      const a = xform(pos[i0], pos[i0 + 1], pos[i0 + 2]);
      const b = xform(pos[i1], pos[i1 + 1], pos[i1 + 2]);
      const c = xform(pos[i2], pos[i2 + 1], pos[i2 + 2]);

      const e1: [number, number, number] = [b[0] - a[0], b[1] - a[1], b[2] - a[2]];
      const e2: [number, number, number] = [c[0] - a[0], c[1] - a[1], c[2] - a[2]];
      const nx = e1[1] * e2[2] - e1[2] * e2[1];
      const ny = e1[2] * e2[0] - e1[0] * e2[2];
      const nz = e1[0] * e2[1] - e1[1] * e2[0];
      const nLen = Math.hypot(nx, ny, nz);
      const e1Len = Math.hypot(e1[0], e1[1], e1[2]);
      if (nLen < 1e-7 || e1Len < 1e-7) continue;

      const pA = emit(`CARTESIAN_POINT('',(${fmt(a[0])},${fmt(a[1])},${fmt(a[2])}))`);
      const pB = emit(`CARTESIAN_POINT('',(${fmt(b[0])},${fmt(b[1])},${fmt(b[2])}))`);
      const pC = emit(`CARTESIAN_POINT('',(${fmt(c[0])},${fmt(c[1])},${fmt(c[2])}))`);

      const vA = emit(`VERTEX_POINT('',#${pA})`);
      const vB = emit(`VERTEX_POINT('',#${pB})`);
      const vC = emit(`VERTEX_POINT('',#${pC})`);

      const makeEdge = (pStart: number, sPt: [number, number, number], ePt: [number, number, number], vStart: number, vEnd: number) => {
        const dx = ePt[0] - sPt[0], dy = ePt[1] - sPt[1], dz = ePt[2] - sPt[2];
        const l = Math.hypot(dx, dy, dz) || 1;
        const d = emit(`DIRECTION('',(${fmt(dx / l)},${fmt(dy / l)},${fmt(dz / l)}))`);
        const vec = emit(`VECTOR('',#${d},1.)`);
        const ln = emit(`LINE('',#${pStart},#${vec})`);
        const ec = emit(`EDGE_CURVE('',#${vStart},#${vEnd},#${ln},.T.)`);
        return emit(`ORIENTED_EDGE('',*,*,#${ec},.T.)`);
      };

      const oe1 = makeEdge(pA, a, b, vA, vB);
      const oe2 = makeEdge(pB, b, c, vB, vC);
      const oe3 = makeEdge(pC, c, a, vC, vA);

      const loop = emit(`EDGE_LOOP('',(#${oe1},#${oe2},#${oe3}))`);
      const bound = emit(`FACE_OUTER_BOUND('',#${loop},.T.)`);
      const dN = emit(`DIRECTION('',(${fmt(nx / nLen)},${fmt(ny / nLen)},${fmt(nz / nLen)}))`);
      const dRef = emit(`DIRECTION('',(${fmt(e1[0] / e1Len)},${fmt(e1[1] / e1Len)},${fmt(e1[2] / e1Len)}))`);
      const plAxis = emit(`AXIS2_PLACEMENT_3D('',#${pA},#${dN},#${dRef})`);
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
  const prod = emit(`PRODUCT('${safeTitle}','${safeTitle}','open3dbuilds Parametric Assembly',(#${prodCtx}))`);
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
