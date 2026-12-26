// Geometry Feature Digest.
//
// A mesh someone else authored has no parameters, no feature history and no part names —
// so before the AI can be asked to modify it, it has to be *measured*. This module reads
// the triangles and reports the facts an engineer would check first: overall size, material
// volume, triangle count, whether the surface actually closes, which flat faces dominate
// (the candidates for a print orientation or a mounting surface), and the diameters of the
// cylindrical bores it can find.

import type { PackedPartMesh } from "@/workers/protocol";
import type { ImportFormat } from "./types";

export interface DominantFace {
  /** Outward unit normal of the face cluster. */
  normal: [number, number, number];
  areaMm2: number;
  /** Plain-language orientation, e.g. "top (+Z)". */
  label: string;
}

export interface GeometryFeatureDigest {
  fileName: string;
  format: ImportFormat;
  /** Overall size as `[W, D, H]` in mm. */
  boundingBoxMm: [number, number, number];
  volumeCm3: number;
  triangleCount: number;
  watertight: boolean;
  dominantFaces: DominantFace[];
  /** Diameters in mm of the cylindrical bores detected in the mesh. */
  boreDiametersMm: number[];
  unitsNote: string;
}

function axisLabel(n: [number, number, number]): string {
  const axes: Array<[string, [number, number, number]]> = [
    ["right (+X)", [1, 0, 0]],
    ["left (−X)", [-1, 0, 0]],
    ["back (+Y)", [0, 1, 0]],
    ["front (−Y)", [0, -1, 0]],
    ["top (+Z)", [0, 0, 1]],
    ["bottom (−Z)", [0, 0, -1]],
  ];
  let best = axes[0];
  let bestDot = -Infinity;
  for (const axis of axes) {
    const dot = n[0] * axis[1][0] + n[1] * axis[1][1] + n[2] * axis[1][2];
    if (dot > bestDot) {
      bestDot = dot;
      best = axis;
    }
  }
  return bestDot > 0.94 ? best[0] : `${best[0]} (tilted)`;
}

/**
 * Clusters coplanar triangles by normal direction and reports the largest groups.
 *
 * Normals are quantised onto a coarse direction grid rather than compared pairwise, so this
 * stays linear in the triangle count even on a million-triangle import.
 */
function findDominantFaces(
  positions: Float32Array,
  indices: Uint32Array,
  limit = 4,
): DominantFace[] {
  const buckets = new Map<string, { nx: number; ny: number; nz: number; area: number }>();

  for (let i = 0; i < indices.length; i += 3) {
    const a = indices[i] * 3;
    const b = indices[i + 1] * 3;
    const c = indices[i + 2] * 3;
    const ux = positions[b] - positions[a];
    const uy = positions[b + 1] - positions[a + 1];
    const uz = positions[b + 2] - positions[a + 2];
    const vx = positions[c] - positions[a];
    const vy = positions[c + 1] - positions[a + 1];
    const vz = positions[c + 2] - positions[a + 2];
    const cx = uy * vz - uz * vy;
    const cy = uz * vx - ux * vz;
    const cz = ux * vy - uy * vx;
    const len = Math.hypot(cx, cy, cz);
    if (len < 1e-9) continue;
    const area = len / 2;
    const nx = cx / len;
    const ny = cy / len;
    const nz = cz / len;

    // ~5° direction grid.
    const key = `${Math.round(nx * 12)},${Math.round(ny * 12)},${Math.round(nz * 12)}`;
    const bucket = buckets.get(key);
    if (bucket) {
      bucket.nx += nx * area;
      bucket.ny += ny * area;
      bucket.nz += nz * area;
      bucket.area += area;
    } else {
      buckets.set(key, { nx: nx * area, ny: ny * area, nz: nz * area, area });
    }
  }

  return Array.from(buckets.values())
    .sort((p, q) => q.area - p.area)
    .slice(0, limit)
    .map((bucket) => {
      const len = Math.hypot(bucket.nx, bucket.ny, bucket.nz) || 1;
      const normal: [number, number, number] = [
        Number((bucket.nx / len).toFixed(3)),
        Number((bucket.ny / len).toFixed(3)),
        Number((bucket.nz / len).toFixed(3)),
      ];
      return { normal, areaMm2: Number(bucket.area.toFixed(1)), label: axisLabel(normal) };
    });
}

/** Solves a 3×3 linear system A·x = b via Gaussian elimination with partial pivoting. */
function solve3x3(A: number[][], b: number[]): [number, number, number] | null {
  const m = [
    [A[0][0], A[0][1], A[0][2], b[0]],
    [A[1][0], A[1][1], A[1][2], b[1]],
    [A[2][0], A[2][1], A[2][2], b[2]],
  ];
  for (let col = 0; col < 3; col++) {
    let pivot = col;
    for (let row = col + 1; row < 3; row++) {
      if (Math.abs(m[row][col]) > Math.abs(m[pivot][col])) pivot = row;
    }
    if (Math.abs(m[pivot][col]) < 1e-12) return null;
    [m[col], m[pivot]] = [m[pivot], m[col]];
    const div = m[col][col];
    for (let j = col; j < 4; j++) m[col][j] /= div;
    for (let row = 0; row < 3; row++) {
      if (row === col) continue;
      const f = m[row][col];
      for (let j = col; j < 4; j++) m[row][j] -= f * m[col][j];
    }
  }
  return [m[0][3], m[1][3], m[2][3]];
}

/** Algebraic Kåsa least-squares circle fit in 2D. */
function fitCircle2D(pts: Array<[number, number]>): { cx: number; cy: number; r: number } | null {
  const n = pts.length;
  if (n < 6) return null;
  let mu = 0;
  let mv = 0;
  for (const [u, v] of pts) {
    mu += u;
    mv += v;
  }
  mu /= n;
  mv /= n;

  let suu = 0, suv = 0, svv = 0, suuu = 0, svvv = 0, suvv = 0, svuu = 0;
  for (const [uRaw, vRaw] of pts) {
    const u = uRaw - mu;
    const v = vRaw - mv;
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

  // Solve: 2·suu·a + 2·suv·b + 0·c? Better: standard 3x3 normal equations for 2·a·u + 2·b·v + c = u^2 + v^2
  const A = [
    [2 * suu, 2 * suv, 0],
    [2 * suv, 2 * svv, 0],
    [0, 0, n],
  ];
  const rhs = [suuu + suvv, svvv + svuu, suu + svv];
  const sol = solve3x3(A, rhs);
  if (!sol) return null;
  const [a, b, c] = sol;
  const r2 = a * a + b * b + c;
  if (!Number.isFinite(r2) || r2 <= 0) return null;
  return { cx: mu + a, cy: mv + b, r: Math.sqrt(r2) };
}

/**
 * Detects cylindrical bores (holes) along each principal axis.
 *
 * Groups smooth-connected wall triangles perpendicular to each axis, fits each smooth
 * component to a 2D circle around its own center `(cx, cy)`, and keeps only true inward-facing
 * circular bores with tight radial residuals and >= 200° angular coverage.
 */
function findBoreDiameters(
  positions: Float32Array,
  indices: Uint32Array,
  bbox: [number, number, number, number, number, number],
  limit = 8,
): number[] {
  const axes: Array<0 | 1 | 2> = [0, 1, 2];
  const found: number[] = [];

  for (const axis of axes) {
    const u = (axis + 1) % 3;
    const v = (axis + 2) % 3;
    const spanU = bbox[u + 3] - bbox[u];
    const spanV = bbox[v + 3] - bbox[v];
    const maxAllowedDia = Math.min(spanU, spanV) * 0.99;
    if (maxAllowedDia < 0.8) continue;

    interface WallTri {
      nu: number;
      nv: number;
      area: number;
      cu: number;
      cv: number;
      vKeys: [string, string, string];
      pts2: [[number, number], [number, number], [number, number]];
    }

    const wallTris: WallTri[] = [];
    const vertToTris = new Map<string, number[]>();

    for (let i = 0; i < indices.length; i += 3) {
      const a = indices[i] * 3;
      const b = indices[i + 1] * 3;
      const c = indices[i + 2] * 3;
      const ux = positions[b] - positions[a];
      const uy = positions[b + 1] - positions[a + 1];
      const uz = positions[b + 2] - positions[a + 2];
      const vx = positions[c] - positions[a];
      const vy = positions[c + 1] - positions[a + 1];
      const vz = positions[c + 2] - positions[a + 2];
      const n = [uy * vz - uz * vy, uz * vx - ux * vz, ux * vy - uy * vx];
      const len = Math.hypot(n[0], n[1], n[2]);
      if (len < 1e-9) continue;
      // Cylinder wall normal must be perpendicular to the cylinder axis.
      if (Math.abs(n[axis] / len) > 0.15) continue;

      const nu = n[u] / len;
      const nv = n[v] / len;
      const n2Len = Math.hypot(nu, nv);
      if (n2Len < 0.5) continue;

      const q = (idx: number) =>
        `${Math.round(positions[idx] * 100)},${Math.round(positions[idx + 1] * 100)},${Math.round(positions[idx + 2] * 100)}`;
      const vKeys: [string, string, string] = [q(a), q(b), q(c)];
      const triIdx = wallTris.length;
      wallTris.push({
        nu: nu / n2Len,
        nv: nv / n2Len,
        area: len * 0.5,
        cu: (positions[a + u] + positions[b + u] + positions[c + u]) / 3,
        cv: (positions[a + v] + positions[b + v] + positions[c + v]) / 3,
        vKeys,
        pts2: [
          [positions[a + u], positions[a + v]],
          [positions[b + u], positions[b + v]],
          [positions[c + u], positions[c + v]],
        ],
      });
      for (const vk of vKeys) {
        const list = vertToTris.get(vk);
        if (list) list.push(triIdx);
        else vertToTris.set(vk, [triIdx]);
      }
    }

    const visited = new Uint8Array(wallTris.length);
    for (let start = 0; start < wallTris.length; start++) {
      if (visited[start]) continue;
      visited[start] = 1;
      const comp: number[] = [start];
      for (let qIdx = 0; qIdx < comp.length; qIdx++) {
        const cur = wallTris[comp[qIdx]];
        for (const vk of cur.vKeys) {
          const neighbors = vertToTris.get(vk);
          if (!neighbors) continue;
          for (const nbIdx of neighbors) {
            if (visited[nbIdx]) continue;
            const nb = wallTris[nbIdx];
            // Only merge smoothly curving wall facets (excludes 90° flat corners).
            if (cur.nu * nb.nu + cur.nv * nb.nv > 0.7) {
              visited[nbIdx] = 1;
              comp.push(nbIdx);
            }
          }
        }
      }

      if (comp.length < 8) continue;

      // Deduplicate 2D cross-section vertices for circle fitting.
      const ptMap = new Map<string, [number, number]>();
      for (const idx of comp) {
        for (const p of wallTris[idx].pts2) {
          const k = `${Math.round(p[0] * 100)},${Math.round(p[1] * 100)}`;
          if (!ptMap.has(k)) ptMap.set(k, p);
        }
      }
      const uniquePts = Array.from(ptMap.values());
      const fit = fitCircle2D(uniquePts);
      if (!fit) continue;

      const dia = fit.r * 2;
      if (fit.r < 0.4 || dia > maxAllowedDia) continue;

      // 1. Tight radial residual check
      let maxErr = 0;
      let sqErrSum = 0;
      const angles: number[] = new Array(uniquePts.length);
      for (let k = 0; k < uniquePts.length; k++) {
        const du = uniquePts[k][0] - fit.cx;
        const dv = uniquePts[k][1] - fit.cy;
        const err = Math.abs(Math.hypot(du, dv) - fit.r);
        if (err > maxErr) maxErr = err;
        sqErrSum += err * err;
        angles[k] = Math.atan2(dv, du);
      }
      const rmsErr = Math.sqrt(sqErrSum / uniquePts.length);
      if (maxErr > Math.max(0.2, 0.05 * fit.r) || rmsErr > Math.max(0.1, 0.025 * fit.r)) {
        continue;
      }

      // 2. Angular sweep check (>= 200° rejects flat walls and 90° corner fillets)
      angles.sort((a, b) => a - b);
      let maxGap = Math.PI * 2 - (angles[angles.length - 1] - angles[0]);
      for (let k = 1; k < angles.length; k++) {
        const gap = angles[k] - angles[k - 1];
        if (gap > maxGap) maxGap = gap;
      }
      const sweepRad = Math.PI * 2 - maxGap;
      if (sweepRad < (200 * Math.PI) / 180) continue;

      // 3. Inward-facing normal check: a bore's outward solid normals point TOWARD (cx, cy).
      let inwardWeight = 0;
      let totalArea = 0;
      for (const idx of comp) {
        const tri = wallTris[idx];
        const ru = tri.cu - fit.cx;
        const rv = tri.cv - fit.cy;
        const rLen = Math.hypot(ru, rv) || 1;
        const radialDot = (tri.nu * ru + tri.nv * rv) / rLen;
        inwardWeight += radialDot * tri.area;
        totalArea += tri.area;
      }
      const avgRadialDot = inwardWeight / Math.max(1e-9, totalArea);
      if (avgRadialDot > -0.7) continue; // outward boss, not an internal hole/bore

      found.push(Number(dia.toFixed(2)));
    }
  }

  // De-duplicate diameters that agree to within a tenth of a millimetre.
  const unique: number[] = [];
  for (const d of found.sort((p, q) => p - q)) {
    if (unique.length === 0 || Math.abs(unique[unique.length - 1] - d) > 0.1) unique.push(d);
  }
  return unique.slice(0, limit);
}

/** Measures one finished imported part. */
export function computeFeatureDigest(
  part: PackedPartMesh,
  fileName: string,
  format: ImportFormat,
  unitsNote: string,
): GeometryFeatureDigest {
  return {
    fileName,
    format,
    boundingBoxMm: [
      Number((part.bbox[3] - part.bbox[0]).toFixed(2)),
      Number((part.bbox[4] - part.bbox[1]).toFixed(2)),
      Number((part.bbox[5] - part.bbox[2]).toFixed(2)),
    ],
    volumeCm3: Number((part.volumeMm3 / 1000).toFixed(3)),
    triangleCount: part.indices.length / 3,
    watertight: part.isWatertight,
    dominantFaces: findDominantFaces(part.positions, part.indices),
    boreDiametersMm: findBoreDiameters(part.positions, part.indices, part.bbox),
    unitsNote,
  };
}

/** The digest as the compact Markdown block that is attached to the chat thread. */
export function digestToMarkdown(digests: GeometryFeatureDigest[]): string {
  return digests
    .map((d) => {
      const [w, dep, h] = d.boundingBoxMm;
      const lines = [
        `**${d.fileName}** (${d.format.toUpperCase()})`,
        `• Bounding box: ${w} × ${dep} × ${h} mm`,
        `• Volume: ${d.volumeCm3} cm³ · ${d.triangleCount.toLocaleString()} triangles · ${
          d.watertight ? "watertight" : "not watertight"
        }`,
      ];
      if (d.dominantFaces.length > 0) {
        lines.push(
          `• Dominant planar faces: ${d.dominantFaces
            .map((f) => `${f.label} ${f.areaMm2} mm²`)
            .join(", ")}`,
        );
      }
      if (d.boreDiametersMm.length > 0) {
        lines.push(`• Detected bores: Ø${d.boreDiametersMm.join(" mm, Ø")} mm`);
      }
      lines.push(`• ${d.unitsNote}`);
      return lines.join("\n");
    })
    .join("\n\n");
}
