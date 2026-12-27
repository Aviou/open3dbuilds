// Pure-TypeScript Static Stability & Convex-Hull Tipping Analysis.
// Computes exact signed-tetrahedron 3D center of mass, 2D Andrew monotone-chain support
// polygon on the resting plane (z <= minZ + 0.5 mm), minimum restoring lever arm, critical
// tipping angle, and horizontal push force to tip vs slide (mu = 0.40 on oak desk).
// Works identically for ALL custom AI, imported, and showcase assemblies.

import type { PackedPartMesh, PartInstance } from "@/workers/protocol";

export interface StaticTippingReport {
  /** Total printed mass in grams. */
  massGrams: number;
  /** World-space center of mass [x, y, z] in mm (z measured above resting bed). */
  centerOfMassMm: [number, number, number];
  /** 2D support polygon vertices on the resting plane (CCW). */
  supportHull2d: Array<[number, number]>;
  /** True when the vertical projection of the COM lies strictly inside the support hull. */
  standsOnItsOwn: boolean;
  /** Signed shortest horizontal margin from COM projection to the nearest support edge (mm; negative = tips immediately). */
  minMarginMm: number;
  /** Critical tilt angle before COM crosses the nearest support edge (degrees). */
  tipAngleDeg: number;
  /** Horizontal push force at COM height required to tip over the weakest edge (grams-force). */
  tipForceGrams: number;
  /** Horizontal push force required to slide on an oak desk (mu = 0.40, grams-force). */
  slideForceGrams: number;
  /** True when the object slides before tipping (inherently tip-resistant). */
  slidesBeforeTipping: boolean;
  /** Concise human-readable verdict for the UI and MCP check tool. */
  summary: string;
}

const OAK_FRICTION = 0.4;

function cross2d(o: [number, number], a: [number, number], b: [number, number]): number {
  return (a[0] - o[0]) * (b[1] - o[1]) - (a[1] - o[1]) * (b[0] - o[0]);
}

/** Andrew's monotone chain 2D convex hull (CCW). */
export function convexHull2d(points: Array<[number, number]>): Array<[number, number]> {
  if (points.length <= 2) return points.slice();
  const sorted = points
    .slice()
    .sort((a, b) => (a[0] === b[0] ? a[1] - b[1] : a[0] - b[0]));

  const lower: Array<[number, number]> = [];
  for (const p of sorted) {
    while (lower.length >= 2 && cross2d(lower[lower.length - 2], lower[lower.length - 1], p) <= 0) {
      lower.pop();
    }
    lower.push(p);
  }
  const upper: Array<[number, number]> = [];
  for (let i = sorted.length - 1; i >= 0; i--) {
    const p = sorted[i];
    while (upper.length >= 2 && cross2d(upper[upper.length - 2], upper[upper.length - 1], p) <= 0) {
      upper.pop();
    }
    upper.push(p);
  }
  lower.pop();
  upper.pop();
  return lower.concat(upper);
}

/**
 * Signed distance from 2D point `(px, py)` to the nearest edge of a CCW convex polygon.
 * Positive = strictly inside; negative = outside.
 */
function signedMarginToHull(px: number, py: number, hull: Array<[number, number]>): number {
  if (hull.length < 3) return -Infinity;
  let minDist = Infinity;
  for (let i = 0; i < hull.length; i++) {
    const [ax, ay] = hull[i];
    const [bx, by] = hull[(i + 1) % hull.length];
    const ex = bx - ax;
    const ey = by - ay;
    const len = Math.hypot(ex, ey);
    if (len < 1e-6) continue;
    // Left-hand inward normal for CCW edge: (-ey, ex) / len
    const signed = ((px - ax) * -ey + (py - ay) * ex) / len;
    if (signed < minDist) minDist = signed;
  }
  return minDist;
}

export function analyzeStaticTipping(
  parts: PackedPartMesh[],
  instances: PartInstance[],
): StaticTippingReport {
  const partMap = new Map(parts.map((p) => [p.partId, p]));

  let totalMassG = 0;
  let comX = 0;
  let comY = 0;
  let comZ = 0;
  let globalMinZ = Infinity;

  const worldVertsAll: Array<[number, number, number]> = [];

  for (const inst of instances) {
    const part = partMap.get(inst.partId);
    if (!part || (part.process ?? "print") === "reference") continue;
    const m = inst.matrix16;
    const pos = part.positions;
    const idx = part.indices;

    // Exact signed-tetrahedron volume & centroid in world space
    let vol6 = 0;
    let cxAcc = 0;
    let cyAcc = 0;
    let czAcc = 0;

    const vCount = Math.floor(pos.length / 3);
    const worldPts = new Float32Array(pos.length);
    for (let i = 0; i < vCount; i++) {
      const x = pos[i * 3], y = pos[i * 3 + 1], z = pos[i * 3 + 2];
      const wx = m[0] * x + m[4] * y + m[8] * z + m[12];
      const wy = m[1] * x + m[5] * y + m[9] * z + m[13];
      const wz = m[2] * x + m[6] * y + m[10] * z + m[14];
      worldPts[i * 3] = wx;
      worldPts[i * 3 + 1] = wy;
      worldPts[i * 3 + 2] = wz;
      if (wz < globalMinZ) globalMinZ = wz;
      worldVertsAll.push([wx, wy, wz]);
    }

    for (let t = 0; t < idx.length; t += 3) {
      const i0 = idx[t] * 3, i1 = idx[t + 1] * 3, i2 = idx[t + 2] * 3;
      const x0 = worldPts[i0], y0 = worldPts[i0 + 1], z0 = worldPts[i0 + 2];
      const x1 = worldPts[i1], y1 = worldPts[i1 + 1], z1 = worldPts[i1 + 2];
      const x2 = worldPts[i2], y2 = worldPts[i2 + 1], z2 = worldPts[i2 + 2];
      const v6 =
        x0 * (y1 * z2 - y2 * z1) +
        y0 * (z1 * x2 - z2 * x1) +
        z0 * (x1 * y2 - x2 * y1);
      vol6 += v6;
      cxAcc += v6 * (x0 + x1 + x2) * 0.25;
      cyAcc += v6 * (y0 + y1 + y2) * 0.25;
      czAcc += v6 * (z0 + z1 + z2) * 0.25;
    }

    const massG = Math.max(0.1, part.massGrams);
    if (Math.abs(vol6) > 1e-3) {
      comX += (cxAcc / vol6) * massG;
      comY += (cyAcc / vol6) * massG;
      comZ += (czAcc / vol6) * massG;
    } else if (vCount > 0) {
      let bx = 0, by = 0, bz = 0;
      for (let i = 0; i < vCount; i++) {
        bx += worldPts[i * 3];
        by += worldPts[i * 3 + 1];
        bz += worldPts[i * 3 + 2];
      }
      comX += (bx / vCount) * massG;
      comY += (by / vCount) * massG;
      comZ += (bz / vCount) * massG;
    }
    totalMassG += massG;
  }

  if (totalMassG <= 0 || !Number.isFinite(globalMinZ)) {
    return {
      massGrams: 0,
      centerOfMassMm: [0, 0, 0],
      supportHull2d: [],
      standsOnItsOwn: false,
      minMarginMm: 0,
      tipAngleDeg: 0,
      tipForceGrams: 0,
      slideForceGrams: 0,
      slidesBeforeTipping: false,
      summary: "No printable solids to evaluate stability.",
    };
  }

  comX /= totalMassG;
  comY /= totalMassG;
  comZ /= totalMassG;
  const comHeightAboveBed = Math.max(0.5, comZ - globalMinZ);

  // Deduplicate quantized contact vertices within 0.5 mm of the resting plane
  const footMap = new Map<string, [number, number]>();
  const footZMax = globalMinZ + 0.5;
  for (const [wx, wy, wz] of worldVertsAll) {
    if (wz <= footZMax) {
      const k = `${Math.round(wx * 20)},${Math.round(wy * 20)}`;
      if (!footMap.has(k)) footMap.set(k, [wx, wy]);
    }
  }
  const hull = convexHull2d(Array.from(footMap.values()));
  const minMarginMm = signedMarginToHull(comX, comY, hull);
  const standsOnItsOwn = Number.isFinite(minMarginMm) && minMarginMm > 0.2;
  const tipAngleDeg = standsOnItsOwn
    ? Number(((Math.atan2(minMarginMm, comHeightAboveBed) * 180) / Math.PI).toFixed(1))
    : 0;
  // Horizontal push applied at COM height to overcome restoring torque m*g*margin: F_tip = m*g*(margin/h_com)
  const tipForceGrams = standsOnItsOwn
    ? Number((totalMassG * (minMarginMm / comHeightAboveBed)).toFixed(0))
    : 0;
  const slideForceGrams = Number((totalMassG * OAK_FRICTION).toFixed(0));
  const slidesBeforeTipping = standsOnItsOwn && tipForceGrams >= slideForceGrams;

  const summary = !standsOnItsOwn
    ? `Tips over on its own (COM overhangs support foot by ${Math.abs(Number.isFinite(minMarginMm) ? minMarginMm : 0).toFixed(1)} mm) — widen the base.`
    : slidesBeforeTipping
      ? `Stable (${tipAngleDeg}° tip margin, ${totalMassG.toFixed(0)} g) — slides at ~${slideForceGrams} gf before tipping.`
      : `Stands upright (${tipAngleDeg}° tip margin, ${totalMassG.toFixed(0)} g) — tips at ~${tipForceGrams} gf side push.`;

  return {
    massGrams: Number(totalMassG.toFixed(1)),
    centerOfMassMm: [
      Number(comX.toFixed(1)),
      Number(comY.toFixed(1)),
      Number(comHeightAboveBed.toFixed(1)),
    ],
    supportHull2d: hull,
    standsOnItsOwn,
    minMarginMm: Number((Number.isFinite(minMarginMm) ? minMarginMm : 0).toFixed(2)),
    tipAngleDeg,
    tipForceGrams,
    slideForceGrams,
    slidesBeforeTipping,
    summary,
  };
}
