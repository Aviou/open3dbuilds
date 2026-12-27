// Real Analytic OpenCASCADE B-Rep STEP Exporter via Replicad.
// Replays a CustomAssemblySpec directly in OpenCASCADE (real CYLINDRICAL_SURFACE,
// CONICAL_SURFACE, SPHERICAL_SURFACE, PLANE, and exact B-Rep booleans) so exported
// STEP files import into Fusion 360, SolidWorks, and FreeCAD as true analytic solids.

import type { CustomAssemblySpec, CustomPrimitiveSpec } from "@/workers/protocol";
import {
  classifyRevolveProfile,
  expandCustomSpec,
  groupAdditivePrimitives,
  isPrimitiveScopedBoolean,
} from "@/lib/kernel/custom-grouping";
import { involuteGearLoop } from "@/lib/kernel/dsl-runtime";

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

interface FaceFinderLike {
  inPlane(plane: string, origin?: number): FaceFinderLike;
}

interface ReplicadShape {
  rotate(angle: number, position?: [number, number, number], direction?: [number, number, number]): ReplicadShape;
  translate(x: number, y: number, z: number): ReplicadShape;
  cut(other: ReplicadShape): ReplicadShape;
  fuse(other: ReplicadShape): ReplicadShape;
  intersect(other: ReplicadShape): ReplicadShape;
  shell?(thickness: number, finder: (f: FaceFinderLike) => FaceFinderLike): ReplicadShape;
  fillet?(radius: number): ReplicadShape;
  chamfer?(distance: number): ReplicadShape;
  mesh?(opts?: { tolerance?: number; angularTolerance?: number }): { vertices: number[]; triangles: number[] };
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

function measureShapeVolumeMm3(shape: ReplicadShape): number | null {
  if (typeof shape.mesh !== "function") return null;
  try {
    const m = shape.mesh({ tolerance: 0.4, angularTolerance: 25 });
    let vol6 = 0;
    for (let t = 0; t < m.triangles.length; t += 3) {
      const i0 = m.triangles[t] * 3;
      const i1 = m.triangles[t + 1] * 3;
      const i2 = m.triangles[t + 2] * 3;
      const x0 = m.vertices[i0], y0 = m.vertices[i0 + 1], z0 = m.vertices[i0 + 2];
      const x1 = m.vertices[i1], y1 = m.vertices[i1 + 1], z1 = m.vertices[i1 + 2];
      const x2 = m.vertices[i2], y2 = m.vertices[i2 + 1], z2 = m.vertices[i2 + 2];
      vol6 +=
        x0 * (y1 * z2 - y2 * z1) +
        y0 * (z1 * x2 - z2 * x1) +
        z0 * (x1 * y2 - x2 * y1);
    }
    return vol6 / 6;
  } catch {
    return null;
  }
}

function buildReplicadPrimitive(
  replicad: ReplicadLike,
  prim: CustomPrimitiveSpec,
  scaleFactor: number,
  isBooleanTool: boolean,
  warnings: string[],
): ReplicadShape | null {
  const sx = Math.max(0.5, (prim.size[0] || 20) * scaleFactor);
  const sy = Math.max(0.5, (prim.size[1] || 20) * scaleFactor);
  const sz = Math.max(0.5, (prim.size[2] || 20) * scaleFactor);

  let shape: ReplicadShape | null = null;

  if (prim.kind === "cylinder") {
    if (Math.abs(sy - sx) > 0.1) {
      // Elliptical cylinder: approximate cleanly with a 48-segment closed ellipse extrusion
      // instead of silently collapsing sy onto sx.
      const rx = sx * 0.5;
      const ry = sy * 0.5;
      const pts: Array<[number, number]> = [];
      for (let k = 0; k < 48; k++) {
        const a = (k / 48) * Math.PI * 2;
        pts.push([Math.cos(a) * rx, Math.sin(a) * ry]);
      }
      const ellipseDraw = drawClosedPolygon(replicad, pts);
      if (ellipseDraw) {
        shape = ellipseDraw.sketchOnPlane("XY", -sz * 0.5).extrude(sz);
      }
    } else {
      shape = replicad.makeCylinder(sx * 0.5, sz, [0, 0, -sz * 0.5], [0, 0, 1]);
    }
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
    if (Math.abs(sy - sx) > 0.1 || Math.abs(sz - sx) > 0.1) {
      warnings.push(
        `Ellipsoid "${prim.name}" (${sx.toFixed(1)}×${sy.toFixed(1)}×${sz.toFixed(1)} mm) requires faceted mesh STEP fallback to preserve non-uniform axes.`,
      );
      return null;
    }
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
    const classified = classifyRevolveProfile(prim.profile2d, scaleFactor);
    if (!classified) return null;
    const pts = classified.points;
    if (classified.mode === "closed_off_axis" || classified.mode === "closed_on_axis") {
      // Close the hollow or on-axis cross-section directly without connecting off-axis endpoints to r=0
      const drawing = drawClosedPolygon(replicad, pts);
      if (!drawing) return null;
      shape = drawing.sketchOnPlane("XZ").revolve([0, 0, 1]);
    } else {
      // Monotonic open silhouette: cap to Z-axis at start and end to form a solid of revolution
      const closedPts: Array<[number, number]> = [
        [0, pts[0][1]],
        ...pts,
        [0, pts[pts.length - 1][1]],
      ];
      const drawing = drawClosedPolygon(replicad, closedPts);
      if (!drawing) return null;
      shape = drawing.sketchOnPlane("XZ").revolve([0, 0, 1]);
    }
  } else if (prim.kind === "spur_gear") {
    const teeth = Math.max(6, Math.min(96, Math.round(prim.teeth ?? 18)));
    const mod = Math.max(0.4, Math.min(8, (prim.moduleMm ?? Math.max(0.8, sx / (teeth + 2))) * scaleFactor));
    const backlash = Math.max(0.05, Math.min(1.0, (prim.backlashMm ?? 0.3) * scaleFactor));
    const gearLoop = involuteGearLoop(teeth, mod, backlash, false, 3);
    const gearDrawing = drawClosedPolygon(replicad, gearLoop);
    if (!gearDrawing) return null;
    shape = gearDrawing.sketchOnPlane("XY", -sz * 0.5).extrude(sz);
    const rootR = (mod * teeth) * 0.5 - mod * 1.25;
    const rawBoreR = ((prim.boreDiameter ?? Math.max(3, rootR * 0.7)) * scaleFactor) * 0.5;
    const boreR = Math.max(0.8, Math.min(rootR * 0.78, rawBoreR));
    if (boreR >= 0.4) {
      const bore = replicad.makeCylinder(boreR, sz + 2, [0, 0, -(sz + 2) * 0.5], [0, 0, 1]);
      shape = shape.cut(bore);
    }
  } else if (prim.kind === "rounded_box" && !isBooleanTool) {
    const r = Math.min(prim.bevel ?? 3, sx * 0.35, sy * 0.35);
    shape =
      r > 0.2
        ? replicad.drawRoundedRectangle(sx, sy, r).sketchOnPlane("XY", -sz * 0.5).extrude(sz)
        : replicad.makeBox([-sx * 0.5, -sy * 0.5, -sz * 0.5], [sx * 0.5, sy * 0.5, sz * 0.5]);
  } else if (prim.kind === "box" || prim.kind === "rounded_box") {
    shape = replicad.makeBox([-sx * 0.5, -sy * 0.5, -sz * 0.5], [sx * 0.5, sy * 0.5, sz * 0.5]);
  } else {
    // Never silently replace unsupported procedural-only kinds (e.g. helical_thread, sdf_gyroid)
    // with a solid cube — return null so the exporter cleanly falls back to exact faceted STEP!
    warnings.push(`Primitive "${prim.name}" (${prim.kind}) uses faceted mesh STEP fallback rather than analytic B-Rep.`);
    return null;
  }

  if (!shape) return null;

  // Apply real OpenCASCADE uniform-wall shelling & 3D edge fillet/chamfer in local space
  // with graceful fallback + clear diagnostic warnings if any feature fails geometrically.
  if (!isBooleanTool && prim.shellThicknessMm && prim.shellThicknessMm > 0 && typeof shape.shell === "function") {
    const t = Math.max(0.6, prim.shellThicknessMm * scaleFactor);
    const face = prim.shellOpenFace ?? "top";
    const planeSpec: Record<string, { plane: string; offset: number }> = {
      top: { plane: "XY", offset: sz * 0.5 },
      bottom: { plane: "XY", offset: -sz * 0.5 },
      front: { plane: "XZ", offset: -sy * 0.5 },
      back: { plane: "XZ", offset: sy * 0.5 },
      right: { plane: "YZ", offset: sx * 0.5 },
      left: { plane: "YZ", offset: -sx * 0.5 },
    };
    const target = planeSpec[face] ?? planeSpec.top;
    try {
      shape = shape.shell(-t, (f) => f.inPlane(target.plane, target.offset));
    } catch {
      warnings.push(`Shell (${t.toFixed(1)} mm) on "${prim.name}" failed in OpenCASCADE — kept solid body.`);
    }
  }

  const rawFillet = shape.fillet;
  const rawChamfer = shape.chamfer;
  if (!isBooleanTool && prim.filletMm && prim.filletMm > 0 && typeof rawFillet === "function") {
    const filletFn = rawFillet.bind(shape);
    const maxSafeR = prim.shellThicknessMm
      ? Math.min(prim.shellThicknessMm * scaleFactor * 0.42, Math.min(sx, sy, sz) * 0.25)
      : Math.min(sx, sy, sz) * 0.42;
    const reqR = prim.filletMm * scaleFactor;
    const tryR = Math.min(reqR, maxSafeR);
    if (tryR >= 0.15) {
      try {
        shape = filletFn(tryR);
      } catch {
        try {
          shape = filletFn(Math.max(0.15, tryR * 0.5));
          warnings.push(`Fillet R${reqR.toFixed(1)} mm on "${prim.name}" reduced to R${(tryR * 0.5).toFixed(1)} mm.`);
        } catch {
          warnings.push(`Fillet R${reqR.toFixed(1)} mm on "${prim.name}" could not be applied — kept straight edges.`);
        }
      }
    }
  } else if (!isBooleanTool && prim.chamferMm && prim.chamferMm > 0 && typeof rawChamfer === "function") {
    const chamferFn = rawChamfer.bind(shape);
    const reqC = prim.chamferMm * scaleFactor;
    const tryC = Math.min(reqC, Math.min(sx, sy, sz) * 0.35);
    if (tryC >= 0.15) {
      try {
        shape = chamferFn(tryC);
      } catch {
        warnings.push(`Chamfer ${reqC.toFixed(1)} mm on "${prim.name}" could not be applied — kept straight edges.`);
      }
    }
  }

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
 * `SPHERICAL_SURFACE`), monolithic fused bodies, and exact B-Rep booleans (`cut`, `intersect`).
 *
 * When `expectedVolumeMm3` is supplied, validates total B-Rep volume against the preview
 * assembly (failing cleanly if it diverges by > 12% so callers fall back to watertight faceted STEP).
 */
export async function exportCustomSpecToAnalyticStep(
  replicad: ReplicadLike,
  spec: CustomAssemblySpec,
  params: Record<string, number>,
  expectedVolumeMm3?: number,
): Promise<{ bytes: Uint8Array; solidCount: number; volumeMm3?: number; warnings: string[] }> {
  const scaleFactor = params.scale ?? 1.0;
  const warnings: string[] = [];

  const expanded = expandCustomSpec(spec, params);
  const addPrims = expanded.filter((p) => !p.operation || p.operation === "add");
  const boolPrims = expanded.filter((p) => p.operation === "subtract" || p.operation === "intersect");

  const groups = groupAdditivePrimitives(addPrims, scaleFactor);

  const toolShapes = boolPrims.map((bp) => ({
    prim: bp,
    shape: buildReplicadPrimitive(replicad, bp, scaleFactor, true, warnings),
  }));

  const exportConfigs: Array<{ shape: ReplicadShape; name: string; color?: string }> = [];
  let measuredTotalVolMm3 = 0;
  let allVolumesMeasured = true;

  for (const group of groups) {
    // Partition primitive-scoped cuts (run BEFORE unioning so internal standoffs are preserved)
    // vs group-wide cuts (run AFTER unioning).
    const primTools = new Map<string, typeof toolShapes>();
    const groupTools: typeof toolShapes = [];
    for (const tool of toolShapes) {
      if (!tool.shape) continue;
      const targets = tool.prim.targetIds;
      if (targets && targets.length > 0) {
        const matches = targets.some(
          (t) =>
            group.primitiveIds.has(t) ||
            t === group.groupId ||
            (group.partGroup && t.trim().toLowerCase() === group.partGroup.trim().toLowerCase()),
        );
        if (!matches) continue;
      }
      if (isPrimitiveScopedBoolean(tool.prim, group)) {
        for (const tid of tool.prim.targetIds ?? []) {
          if (!group.primitiveIds.has(tid)) continue;
          let arr = primTools.get(tid);
          if (!arr) {
            arr = [];
            primTools.set(tid, arr);
          }
          arr.push(tool);
        }
      } else {
        groupTools.push(tool);
      }
    }

    let solid: ReplicadShape | null = null;
    for (const prim of group.primitives) {
      let partShape = buildReplicadPrimitive(replicad, prim, scaleFactor, false, warnings);
      if (!partShape) {
        throw new Error(
          `Part group "${group.name}" contains "${prim.name}" (${prim.kind}) which cannot be represented as analytic B-Rep — falling back to watertight faceted AP242 STEP.`,
        );
      }
      for (const tool of primTools.get(prim.id) ?? []) {
        if (!tool.shape) continue;
        try {
          partShape = tool.prim.operation === "intersect" ? partShape.intersect(tool.shape) : partShape.cut(tool.shape);
        } catch {
          // Non-overlapping cut on this primitive
        }
      }
      if (!solid) {
        solid = partShape;
      } else {
        try {
          solid = solid.fuse(partShape);
        } catch {
          throw new Error(`OpenCASCADE fuse failed on part group "${group.name}".`);
        }
      }
    }
    if (!solid) continue;

    for (const tool of groupTools) {
      if (!tool.shape) continue;
      try {
        solid = tool.prim.operation === "intersect" ? solid.intersect(tool.shape) : solid.cut(tool.shape);
      } catch {
        // Non-overlapping boolean tool on this solid — skip cleanly
      }
    }

    const vol = measureShapeVolumeMm3(solid);
    if (vol !== null) {
      if (vol <= 0.1) {
        throw new Error(`Analytic B-Rep solid "${group.name}" produced invalid volume (${vol.toFixed(1)} mm³).`);
      }
      measuredTotalVolMm3 += vol;
    } else {
      allVolumesMeasured = false;
    }

    exportConfigs.push({
      shape: solid,
      name: group.name,
      color: group.colorHex,
    });
  }

  if (exportConfigs.length === 0) {
    throw new Error("No valid B-Rep solids could be generated for analytic STEP export.");
  }

  // Volume parity guard: never silently export a filled-in or mis-booleaned STEP file
  if (allVolumesMeasured && expectedVolumeMm3 && expectedVolumeMm3 > 10) {
    const relErr = Math.abs(measuredTotalVolMm3 - expectedVolumeMm3) / expectedVolumeMm3;
    if (relErr > 0.12) {
      throw new Error(
        `Analytic B-Rep volume (${(measuredTotalVolMm3 / 1000).toFixed(1)} cm³) diverged ${(relErr * 100).toFixed(0)}% from preview (${(expectedVolumeMm3 / 1000).toFixed(1)} cm³).`,
      );
    }
  }

  const blob = replicad.exportSTEP(exportConfigs, { unit: "MM" });
  const bytes = new Uint8Array(await blob.arrayBuffer());
  return {
    bytes,
    solidCount: exportConfigs.length,
    volumeMm3: allVolumesMeasured ? measuredTotalVolMm3 : undefined,
    warnings,
  };
}
