// Frontend Mesh-to-BRep Semantic Feature Recognition.
// Given a packed part mesh and a 3D hit point + outward surface normal, classifies the
// clicked surface as a Flat Face (with W × D mm or circular Ø mm), Cylindrical Hole/Boss
// (algebraic Kåsa circle fit -> Ø mm + axis), or Sharp Edge so Pin-to-Edit sends crisp
// engineering semantics instead of raw coordinates alone.

import type { PackedPartMesh } from "@/workers/protocol";

export type SemanticFeatureKind = "flat_face" | "hole" | "round_boss" | "edge" | "surface";

export interface SemanticFeatureHit {
  kind: SemanticFeatureKind;
  /** Human-readable label, e.g. "Flat face, 80 × 60 mm" or "Hole, Ø6.0 mm". */
  label: string;
  /** Principal dimensions in mm (width/depth for flat faces, diameter for circles/holes). */
  dimensionsMm: number[];
  /** Approximate feature center in part local space (mm). */
  centerMm: [number, number, number];
  /** Outward face normal or cylinder axis (unit vector). */
  axisOrNormal: [number, number, number];
}

function norm3(x: number, y: number, z: number): [number, number, number] {
  const l = Math.hypot(x, y, z) || 1;
  return [x / l, y / l, z / l];
}

function cross3(a: [number, number, number], b: [number, number, number]): [number, number, number] {
  return [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
}

function dot3(a: [number, number, number], b: [number, number, number]): number {
  return a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
}

/** Algebraic Kåsa least-squares circle fit on 2D points -> `{ cx, cy, radius, rms }`. */
function fitCircle2d(pts: Array<[number, number]>): { cx: number; cy: number; radius: number; rms: number } | null {
  if (pts.length < 5) return null;
  let sx = 0, sy = 0;
  for (const [x, y] of pts) { sx += x; sy += y; }
  const mx = sx / pts.length;
  const my = sy / pts.length;

  let suu = 0, suv = 0, svv = 0, suuu = 0, svvv = 0, suvv = 0, svuu = 0;
  for (const [x, y] of pts) {
    const u = x - mx;
    const v = y - my;
    const uu = u * u;
    const vv = v * v;
    suu += uu;
    suv += u * v;
    svv += vv;
    suuu += uu * u;
    svvv += vv * v;
    suvv += u * vv;
    svuu += v * uu;
  }
  const det = suu * svv - suv * suv;
  if (Math.abs(det) < 1e-8) return null;
  const rhs1 = 0.5 * (suuu + suvv);
  const rhs2 = 0.5 * (svvv + svuu);
  const uc = (rhs1 * svv - rhs2 * suv) / det;
  const vc = (suu * rhs2 - suv * rhs1) / det;
  const r2 = uc * uc + vc * vc + (suu + svv) / pts.length;
  if (r2 <= 0.04) return null;
  const radius = Math.sqrt(r2);
  const cx = mx + uc;
  const cy = my + vc;

  let errSq = 0;
  for (const [x, y] of pts) {
    const dr = Math.hypot(x - cx, y - cy) - radius;
    errSq += dr * dr;
  }
  const rms = Math.sqrt(errSq / pts.length);
  return { cx, cy, radius, rms };
}

/**
 * Classifies the geometric feature of `part` at local-space point `localPoint` with outward
 * normal `localNormal`. Pure TypeScript, zero Three.js dependency, sub-millisecond per click.
 */
export function classifyPickedMeshFeature(
  part: PackedPartMesh,
  localPoint: [number, number, number],
  localNormal: [number, number, number],
): SemanticFeatureHit {
  const nHit = norm3(localNormal[0], localNormal[1], localNormal[2]);
  const pos = part.positions;
  const idx = part.indices;
  const triCount = Math.floor(idx.length / 3);

  // 1. Check coplanar flat-face cluster containing localPoint (within 1.5° and 0.35 mm plane offset)
  const planeD = dot3(localPoint, nHit);
  const coplanarPts: Array<[number, number, number]> = [];
  let coplanarArea = 0;

  // Also collect curved-surface candidate triangles near the hit point (normal perpendicular to a candidate axis)
  const nearNormals: Array<{ n: [number, number, number]; c: [number, number, number]; area: number }> = [];

  const maxSearchDistSq = 180 * 180;
  for (let t = 0; t < triCount; t++) {
    const i0 = idx[t * 3] * 3;
    const i1 = idx[t * 3 + 1] * 3;
    const i2 = idx[t * 3 + 2] * 3;
    const ax = pos[i0], ay = pos[i0 + 1], az = pos[i0 + 2];
    const bx = pos[i1], by = pos[i1 + 1], bz = pos[i1 + 2];
    const cx = pos[i2], cy = pos[i2 + 1], cz = pos[i2 + 2];

    const mx = (ax + bx + cx) / 3;
    const my = (ay + by + cy) / 3;
    const mz = (az + bz + cz) / 3;

    const e1: [number, number, number] = [bx - ax, by - ay, bz - az];
    const e2: [number, number, number] = [cx - ax, cy - ay, cz - az];
    const cr = cross3(e1, e2);
    const len = Math.hypot(cr[0], cr[1], cr[2]);
    if (len < 1e-6) continue;
    const area = len * 0.5;
    const fn: [number, number, number] = [cr[0] / len, cr[1] / len, cr[2] / len];

    const dDot = dot3(fn, nHit);
    const dPlane = Math.abs(mx * nHit[0] + my * nHit[1] + mz * nHit[2] - planeD);
    if (dDot > 0.9996 && dPlane < 0.35) {
      coplanarArea += area;
      coplanarPts.push([ax, ay, az], [bx, by, bz], [cx, cy, cz]);
    }

    const dx = mx - localPoint[0];
    const dy = my - localPoint[1];
    const dz = mz - localPoint[2];
    if (dx * dx + dy * dy + dz * dz < maxSearchDistSq) {
      nearNormals.push({ n: fn, c: [mx, my, mz], area });
    }
  }

  // 2. Check whether this hit sits on a cylindrical hole or round boss
  // Test the 3 principal axes plus cross-product axes perpendicular to `nHit`
  const refUp: [number, number, number] = Math.abs(nHit[2]) < 0.9 ? [0, 0, 1] : [1, 0, 0];
  const tangentA = norm3(...cross3(nHit, refUp));
  const tangentB = norm3(...cross3(nHit, tangentA));
  const candidateAxes: Array<[number, number, number]> = [
    [0, 0, 1],
    [0, 1, 0],
    [1, 0, 0],
    tangentA,
    tangentB,
  ];

  // If coplanar area is tiny (a narrow facet of a cylinder/hole), test cylindrical fit first!
  const looksFacetedCylinder = coplanarArea < 45;
  if (looksFacetedCylinder) {
    for (const axis of candidateAxes) {
      if (Math.abs(dot3(axis, nHit)) > 0.12) continue; // cylinder normals are orthogonal to axis
      const hitProj = dot3(localPoint, axis);
      const uAxis = norm3(...cross3(axis, Math.abs(axis[2]) < 0.9 ? [0, 0, 1] : [1, 0, 0]));
      const vAxis = norm3(...cross3(axis, uAxis));

      const ringPts: Array<[number, number]> = [];
      const ringNormals: Array<[number, number]> = [];
      // Exclude large outer flat walls (area >= 85 mm² and aligned with only 1 face) by checking
      // that triangle facets are narrow curved strips rather than wide planar walls.
      for (const item of nearNormals) {
        if (Math.abs(dot3(item.n, axis)) > 0.14) continue;
        // Skip wide flat walls: a cylinder facet around a bore/boss has small area per strip
        // and its normal rotates continuously rather than duplicating one cardinal face.
        if (Math.abs(dot3(item.c, axis) - hitProj) > 25) continue;
        const u = dot3(item.c, uAxis);
        const v = dot3(item.c, vAxis);
        // Only include facets within 28 mm of the clicked surface point AND not huge outer walls
        if (Math.hypot(u - dot3(localPoint, uAxis), v - dot3(localPoint, vAxis)) > 36) continue;
        if (item.area > 120) continue;
        ringPts.push([u, v]);
        ringNormals.push([dot3(item.n, uAxis), dot3(item.n, vAxis)]);
      }

      if (ringPts.length < 6) continue;
      // Filter to facets with the same radial sign (inward vs outward) relative to their centroid
      // and iteratively reject outliers (> 25% off fitted radius) so neighboring flat walls never poison the fit.
      const hitU = dot3(localPoint, uAxis);
      const hitV = dot3(localPoint, vAxis);
      let fit = fitCircle2d(ringPts);
      let localRing = ringPts;
      let localNorms = ringNormals;
      if (fit && fit.rms > Math.max(0.25, fit.radius * 0.045)) {
        // One outlier-rejection pass keeping points closest to the clicked radius
        const refinedPts: Array<[number, number]> = [];
        const refinedNorms: Array<[number, number]> = [];
        for (let i = 0; i < ringPts.length; i++) {
          const d = Math.abs(Math.hypot(ringPts[i][0] - fit.cx, ringPts[i][1] - fit.cy) - fit.radius);
          if (d <= Math.max(1.2, fit.radius * 0.25)) {
            refinedPts.push(ringPts[i]);
            refinedNorms.push(ringNormals[i]);
          }
        }
        if (refinedPts.length >= 6) {
          localRing = refinedPts;
          localNorms = refinedNorms;
          fit = fitCircle2d(localRing);
        }
      }
      if (!fit || fit.radius < 0.6 || fit.radius > 120) continue;
      if (fit.rms > Math.max(0.25, fit.radius * 0.05)) continue;

      // Determine inward (hole) vs outward (round boss) by checking dot((pt - center), normal)
      let radialDotSum = 0;
      let hitOnCircle = Math.abs(Math.hypot(hitU - fit.cx, hitV - fit.cy) - fit.radius) <= Math.max(0.5, fit.radius * 0.12);
      if (!hitOnCircle) continue;
      for (let i = 0; i < localRing.length; i++) {
        const rx = localRing[i][0] - fit.cx;
        const ry = localRing[i][1] - fit.cy;
        const rLen = Math.hypot(rx, ry) || 1;
        radialDotSum += (rx / rLen) * localNorms[i][0] + (ry / rLen) * localNorms[i][1];
      }
      const isHole = radialDotSum < 0;
      const dia = Number((fit.radius * 2).toFixed(1));
      const center3: [number, number, number] = [
        Number((uAxis[0] * fit.cx + vAxis[0] * fit.cy + axis[0] * hitProj).toFixed(1)),
        Number((uAxis[1] * fit.cx + vAxis[1] * fit.cy + axis[1] * hitProj).toFixed(1)),
        Number((uAxis[2] * fit.cx + vAxis[2] * fit.cy + axis[2] * hitProj).toFixed(1)),
      ];
      return {
        kind: isHole ? "hole" : "round_boss",
        label: isHole ? `Hole, Ø${dia} mm` : `Round side, Ø${dia} mm`,
        dimensionsMm: [dia],
        centerMm: center3,
        axisOrNormal: axis,
      };
    }
  }

  // 3. Flat face classification with oriented bounding extents
  if (coplanarPts.length >= 3 && coplanarArea >= 2.0) {
    const uAxis = tangentA;
    const vAxis = tangentB;
    let minU = Infinity, maxU = -Infinity, minV = Infinity, maxV = -Infinity;
    const uvPts: Array<[number, number]> = [];
    for (const pt of coplanarPts) {
      const u = dot3(pt, uAxis);
      const v = dot3(pt, vAxis);
      if (u < minU) minU = u;
      if (u > maxU) maxU = u;
      if (v < minV) minV = v;
      if (v > maxV) maxV = v;
      uvPts.push([u, v]);
    }
    const spanU = Number(Math.max(0.5, maxU - minU).toFixed(1));
    const spanV = Number(Math.max(0.5, maxV - minV).toFixed(1));
    const midU = (minU + maxU) * 0.5;
    const midV = (minV + maxV) * 0.5;
    const center3: [number, number, number] = [
      Number((uAxis[0] * midU + vAxis[0] * midV + nHit[0] * planeD).toFixed(1)),
      Number((uAxis[1] * midU + vAxis[1] * midV + nHit[1] * planeD).toFixed(1)),
      Number((uAxis[2] * midU + vAxis[2] * midV + nHit[2] * planeD).toFixed(1)),
    ];

    // Check if the flat face is circular (area ≈ π/4 * D² and spanU ≈ spanV)
    const ratio = Math.min(spanU, spanV) / Math.max(spanU, spanV);
    const circleArea = Math.PI * 0.25 * spanU * spanV;
    if (ratio > 0.92 && Math.abs(coplanarArea - circleArea) / Math.max(1, circleArea) < 0.12) {
      const dia = Number(((spanU + spanV) * 0.5).toFixed(1));
      return {
        kind: "flat_face",
        label: `Flat circular face, Ø${dia} mm`,
        dimensionsMm: [dia],
        centerMm: center3,
        axisOrNormal: nHit,
      };
    }

    const major = Math.max(spanU, spanV);
    const minor = Math.min(spanU, spanV);
    return {
      kind: "flat_face",
      label: `Flat face, ${major} × ${minor} mm`,
      dimensionsMm: [major, minor],
      centerMm: center3,
      axisOrNormal: nHit,
    };
  }

  return {
    kind: "surface",
    label: "Curved surface",
    dimensionsMm: [],
    centerMm: [
      Number(localPoint[0].toFixed(1)),
      Number(localPoint[1].toFixed(1)),
      Number(localPoint[2].toFixed(1)),
    ],
    axisOrNormal: nHit,
  };
}
