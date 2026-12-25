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

/**
 * Detects cylindrical bores along each principal axis.
 *
 * A bore shows up as a ring of triangles whose normals all point at a shared axis line. For
 * each axis this collects triangles facing inward, groups their perpendicular distance from
 * the centroid-of-ring, and keeps groups whose radius is tight enough to be a real cylinder.
 */
function findBoreDiameters(
  positions: Float32Array,
  indices: Uint32Array,
  bbox: [number, number, number, number, number, number],
  limit = 6,
): number[] {
  const axes: Array<0 | 1 | 2> = [0, 1, 2];
  const found: number[] = [];

  for (const axis of axes) {
    const u = (axis + 1) % 3;
    const v = (axis + 2) % 3;
    // Radius histogram keyed to 0.25 mm, weighted by triangle area.
    const hist = new Map<number, { area: number; radiusSum: number; count: number; cuSum: number; cvSum: number }>();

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
      // A cylinder wall's normal is perpendicular to the cylinder axis.
      if (Math.abs(n[axis] / len) > 0.15) continue;

      const area = len / 2;
      const cu = (positions[a + u] + positions[b + u] + positions[c + u]) / 3;
      const cv = (positions[a + v] + positions[b + v] + positions[c + v]) / 3;
      const radius = Math.hypot(cu, cv);
      if (radius < 0.4) continue;
      const bin = Math.round(radius * 4);
      const entry = hist.get(bin);
      if (entry) {
        entry.area += area;
        entry.radiusSum += radius * area;
        entry.count++;
        entry.cuSum += cu;
        entry.cvSum += cv;
      } else {
        hist.set(bin, { area, radiusSum: radius * area, count: 1, cuSum: cu, cvSum: cv });
      }
    }

    const span = Math.max(bbox[3] - bbox[0], bbox[4] - bbox[1], bbox[5] - bbox[2]);
    for (const entry of hist.values()) {
      // Needs enough triangles to be a swept wall rather than a stray coplanar sliver.
      if (entry.count < 10) continue;
      const radius = entry.radiusSum / Math.max(1e-9, entry.area);
      if (radius > span) continue;
      found.push(Number((radius * 2).toFixed(2)));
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
