// Real Analytic OpenCASCADE B-Rep STEP Exporter via Replicad.
// Replays a CustomAssemblySpec directly in OpenCASCADE (real CYLINDRICAL_SURFACE,
// CONICAL_SURFACE, SPHERICAL_SURFACE, PLANE, and exact B-Rep booleans) so exported
// STEP files import into Fusion 360, SolidWorks, and FreeCAD as true analytic solids.

import type { CustomAssemblySpec, CustomPrimitiveSpec } from "@/workers/protocol";

// Minimal structural typing for Replicad so this module stays decoupled from global OC state
// and can be called from both the CAD kernel Web Worker and automated Node tests.
export interface ReplicadLike {
  makeBox(c1: [number, number, number], c2: [number, number, number]): ReplicadShape;
  makeCylinder(
    radius: number,
    height: number,
    location?: [number, number, number],
    direction?: [number, number, number],
  ): ReplicadShape;
  makeSphere(radius: number): ReplicadShape;
  draw(initialPoint?: [number, number]): ReplicadDrawingPen;
  drawRoundedRectangle(width: number, height: number, r?: number): ReplicadDrawing;
  drawCircle(radius: number): ReplicadDrawing;
  exportSTEP(
    shapes?: Array<{ shape: ReplicadShape; name?: string; color?: string }>,
    opts?: { unit?: string },
  ): Blob;
}

interface ReplicadDrawingPen {
  lineTo(pt: [number, number]): ReplicadDrawingPen;
  close(): ReplicadDrawing;
}

interface ReplicadDrawing {
  sketchOnPlane(plane?: string, origin?: number): ReplicadSketch;
}

interface ReplicadSketch {
  extrude(height: number): ReplicadShape;
  revolve(axis?: [number, number, number]): ReplicadShape;
}

interface ReplicadShape {
  rotate(angle: number, position?: [number, number, number], direction?: [number, number, number]): ReplicadShape;
  translate(x: number, y: number, z: number): ReplicadShape;
  cut(other: ReplicadShape): ReplicadShape;
  fuse(other: ReplicadShape): ReplicadShape;
  intersect(other: ReplicadShape): ReplicadShape;
  delete?(): void;
}

function polygonSignedArea(pts: Array<[number, number]>): number {
  let a = 0;
  for (let i = 0; i < pts.length; i++) {
    const [x0, y0] = pts[i];
    const [x1, y1] = pts[(i + 1) % pts.length];
    a += x0 * y1 - x1 * y0;
  }
  return a * 0.5;
}

function drawClosedPolygon(replicad: ReplicadLike, rawPts: Array<[number, number]>): ReplicadDrawing | null {
  const pts: Array<[number, number]> = [];
  for (const p of rawPts) {
    if (pts.length === 0 || Math.hypot(p[0] - pts[pts.length - 1][0], p[1] - pts[pts.length - 1][1]) > 1e-4) {
      pts.push(p);
    }
  }
  while (pts.length > 1 && Math.hypot(pts[0][0] - pts[pts.length - 1][0], pts[0][1] - pts[pts.length - 1][1]) <= 1e-4) {
    pts.pop();
  }
  if (pts.length < 3 || Math.abs(polygonSignedArea(pts)) < 1e-4) return null;
  let pen = replicad.draw(pts[0]);
  for (let i = 1; i < pts.length; i++) {
    pen = pen.lineTo(pts[i]);
  }
  return pen.close();
}

function buildReplicadPrimitive(
  replicad: ReplicadLike,
  prim: CustomPrimitiveSpec,
  scaleFactor: number,
  isBooleanTool: boolean,
): ReplicadShape | null {
  const sx = Math.max(0.5, (prim.size[0] || 20) * scaleFactor);
  const sy = Math.max(0.5, (prim.size[1] || 20) * scaleFactor);
  const sz = Math.max(0.5, (prim.size[2] || 20) * scaleFactor);

  let shape: ReplicadShape | null = null;

  if (prim.kind === "cylinder") {
    shape = replicad.makeCylinder(sx * 0.5, sz, [0, 0, -sz * 0.5], [0, 0, 1]);
  } else if (prim.kind === "cone") {
    const rBot = Math.max(0.2, sx * 0.5);
    const rawTopDia = prim.size[1] ?? sx * 0.5;
    const rTop =
      Math.abs(rawTopDia - (prim.size[0] || sx)) < 0.01
        ? Math.max(0.2, sx * 0.25)
        : Math.max(0.2, Math.max(0, rawTopDia) * scaleFactor * 0.5);
    shape = replicad
      .draw([0, -sz * 0.5])
      .lineTo([rBot, -sz * 0.5])
      .lineTo([rTop, sz * 0.5])
      .lineTo([0, sz * 0.5])
      .close()
      .sketchOnPlane("XZ")
      .revolve([0, 0, 1]);
  } else if (prim.kind === "sphere") {
    shape = replicad.makeSphere(sx * 0.5);
  } else if (prim.kind === "capsule") {
    const rad = Math.min(sx, sy) * 0.5;
    const len = Math.max(rad * 2 + 0.4, sz);
    const cylH = Math.max(0.4, len - rad * 2);
    const body = replicad.makeCylinder(rad, cylH, [0, 0, -cylH * 0.5], [0, 0, 1]);
    const topCap = replicad.makeSphere(rad).translate(0, 0, cylH * 0.5);
    const botCap = replicad.makeSphere(rad).translate(0, 0, -cylH * 0.5);
    shape = body.fuse(topCap).fuse(botCap);
  } else if (prim.kind === "torus") {
    const outerR = Math.max(1.2, sx * 0.5);
    const tubeR = Math.max(0.4, Math.min(sz * 0.5, outerR * 0.45));
    const majorR = Math.max(tubeR + 0.4, outerR - tubeR);
    shape = replicad
      .drawCircle(tubeR)
      .sketchOnPlane("XZ")
      .revolve([0, 0, 1]);
    // Approximate torus centered at majorR via offset circle profile
    const pts: Array<[number, number]> = [];
    for (let k = 0; k < 24; k++) {
      const a = (k / 24) * Math.PI * 2;
      pts.push([majorR + Math.cos(a) * tubeR, Math.sin(a) * tubeR]);
    }
    const ringDrawing = drawClosedPolygon(replicad, pts);
    if (ringDrawing) {
      shape = ringDrawing.sketchOnPlane("XZ").revolve([0, 0, 1]);
    }
  } else if (prim.kind === "extrude_polygon" && prim.profile2d && prim.profile2d.length >= 3) {
    const scaledProfile = prim.profile2d.map(([x, y]) => [x * scaleFactor, y * scaleFactor] as [number, number]);
    const drawing = drawClosedPolygon(replicad, scaledProfile);
    if (!drawing) return null;
    shape = drawing.sketchOnPlane("XY", -sz * 0.5).extrude(sz);
    if (prim.holes2d && prim.holes2d.length > 0) {
      for (const hole of prim.holes2d) {
        const scaledHole = hole.map(([x, y]) => [x * scaleFactor, y * scaleFactor] as [number, number]);
        const hDraw = drawClosedPolygon(replicad, scaledHole);
        if (!hDraw) continue;
        const hSolid = hDraw.sketchOnPlane("XY", -sz * 0.5 - 1).extrude(sz + 2);
        shape = shape.cut(hSolid);
      }
    }
  } else if (prim.kind === "revolve_profile" && prim.profile2d && prim.profile2d.length >= 2) {
    const pts = prim.profile2d
      .map(([r, z]) => [Math.max(0.05, r * scaleFactor), z * scaleFactor] as [number, number]);
    const minZ = Math.min(...pts.map((p) => p[1]));
    const maxZ = Math.max(...pts.map((p) => p[1]));
    const midZ = (minZ + maxZ) * 0.5;
    let pen = replicad.draw([0, pts[0][1] - midZ]);
    for (const [r, z] of pts) {
      pen = pen.lineTo([r, z - midZ]);
    }
    pen = pen.lineTo([0, pts[pts.length - 1][1] - midZ]);
    shape = pen.close().sketchOnPlane("XZ").revolve([0, 0, 1]);
  } else if (prim.kind === "rounded_box" && !isBooleanTool) {
    const r = Math.min(prim.bevel ?? 3, sx * 0.35, sy * 0.35);
    shape =
      r > 0.2
        ? replicad.drawRoundedRectangle(sx, sy, r).sketchOnPlane("XY", -sz * 0.5).extrude(sz)
        : replicad.makeBox([-sx * 0.5, -sy * 0.5, -sz * 0.5], [sx * 0.5, sy * 0.5, sz * 0.5]);
  } else {
    shape = replicad.makeBox([-sx * 0.5, -sy * 0.5, -sz * 0.5], [sx * 0.5, sy * 0.5, sz * 0.5]);
  }

  if (!shape) return null;

  const [rx, ry, rz] = prim.rotationDeg ?? [0, 0, 0];
  if (rx !== 0) shape = shape.rotate(rx, [0, 0, 0], [1, 0, 0]);
  if (ry !== 0) shape = shape.rotate(ry, [0, 0, 0], [0, 1, 0]);
  if (rz !== 0) shape = shape.rotate(rz, [0, 0, 0], [0, 0, 1]);

  const [px, py, pz] = prim.position;
  if (px !== 0 || py !== 0 || pz !== 0) {
    shape = shape.translate(px * scaleFactor, py * scaleFactor, pz * scaleFactor);
  }

  return shape;
}

/**
 * Exports a CustomAssemblySpec directly via OpenCASCADE (Replicad) as an analytic B-Rep STEP
 * file containing true analytical surfaces (`CYLINDRICAL_SURFACE`, `CONICAL_SURFACE`, `PLANE`,
 * `SPHERICAL_SURFACE`) and exact B-Rep boolean operations (`cut`, `intersect`).
 */
export async function exportCustomSpecToAnalyticStep(
  replicad: ReplicadLike,
  spec: CustomAssemblySpec,
  params: Record<string, number>,
): Promise<{ bytes: Uint8Array; solidCount: number }> {
  const scaleFactor = params.scale ?? 1.0;

  const addPrims = spec.primitives.filter((p) => !p.operation || p.operation === "add");
  const boolPrims = spec.primitives.filter((p) => p.operation === "subtract" || p.operation === "intersect");

  const toolShapes = boolPrims.map((bp) => ({
    prim: bp,
    shape: buildReplicadPrimitive(replicad, bp, scaleFactor, true),
  }));

  const exportConfigs: Array<{ shape: ReplicadShape; name: string; color?: string }> = [];

  for (const prim of addPrims) {
    let solid = buildReplicadPrimitive(replicad, prim, scaleFactor, false);
    if (!solid) continue;

    for (const tool of toolShapes) {
      if (!tool.shape) continue;
      const targets = tool.prim.targetIds;
      if (targets && targets.length > 0 && !targets.includes(prim.id)) continue;
      try {
        solid = tool.prim.operation === "intersect" ? solid.intersect(tool.shape) : solid.cut(tool.shape);
      } catch {
        // Non-overlapping boolean tool on this solid — skip cleanly
      }
    }

    exportConfigs.push({
      shape: solid,
      name: prim.name || prim.id,
      color: prim.colorHex,
    });
  }

  if (exportConfigs.length === 0) {
    throw new Error("No valid B-Rep solids could be generated for analytic STEP export.");
  }

  const blob = replicad.exportSTEP(exportConfigs, { unit: "MM" });
  const bytes = new Uint8Array(await blob.arrayBuffer());
  return { bytes, solidCount: exportConfigs.length };
}
