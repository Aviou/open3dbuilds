// Spec 07 Optimization 2:
// Persistent Topological Naming (feature lineage + geometric fingerprint fallback)

import type { FaceMeta } from "@/workers/protocol";
import { fnv1a32 } from "./dag-cache";

// Reference projection vector far from origin per Spec 07 Opt 2
const REF_VEC: [number, number, number] = [317, 541, 733];

export function computeGeometricFaceFingerprint(
  kind: FaceMeta["kind"],
  origin: [number, number, number],
  normal: [number, number, number],
  area: number,
  featureStep: string,
): string {
  const proj = Math.round(
    (origin[0] * REF_VEC[0] + origin[1] * REF_VEC[1] + origin[2] * REF_VEC[2]) * 1e3,
  );
  const qn = normal.map((v) => Math.round(v * 1e4)).join(",");
  const qa = Math.round(area * 1e3);
  return `${featureStep}:${kind}:${fnv1a32(`${proj}|${qn}|${qa}`)}`;
}

/**
 * Extracts FaceMeta entries grouped by dominant face normal / feature lineage.
 */
export function buildFacesMetaFromMesh(
  partId: string,
  positions: Float32Array,
  indices: Uint32Array,
): { faceOf: Uint32Array; facesMeta: FaceMeta[] } {
  const triCount = Math.floor(indices.length / 3);
  const faceOf = new Uint32Array(triCount);
  const groupMap = new Map<
    string,
    {
      id: number;
      nx: number;
      ny: number;
      nz: number;
      cx: number;
      cy: number;
      cz: number;
      area: number;
      firstTri: number;
      triCount: number;
    }
  >();

  let nextGroup = 0;

  for (let t = 0; t < triCount; t++) {
    const i0 = indices[t * 3] * 3;
    const i1 = indices[t * 3 + 1] * 3;
    const i2 = indices[t * 3 + 2] * 3;

    const ax = positions[i0], ay = positions[i0 + 1], az = positions[i0 + 2];
    const bx = positions[i1], by = positions[i1 + 1], bz = positions[i1 + 2];
    const cx = positions[i2], cy = positions[i2 + 1], cz = positions[i2 + 2];

    const e1x = bx - ax, e1y = by - ay, e1z = bz - az;
    const e2x = cx - ax, e2y = cy - ay, e2z = cz - az;
    const nx = e1y * e2z - e1z * e2y;
    const ny = e1z * e2x - e1x * e2z;
    const nz = e1x * e2y - e1y * e2x;
    const area2 = Math.hypot(nx, ny, nz);
    const inv = area2 > 1e-8 ? 1 / area2 : 1;
    const unx = nx * inv, uny = ny * inv, unz = nz * inv;

    // Quantize plane normal + plane offset to group coplanar triangles into B-Rep faces
    const mx = (ax + bx + cx) / 3;
    const my = (ay + by + cy) / 3;
    const mz = (az + bz + cz) / 3;
    const d = Math.round((unx * mx + uny * my + unz * mz) * 2) / 2;
    const qx = Math.round(unx * 10);
    const qy = Math.round(uny * 10);
    const qz = Math.round(unz * 10);
    const key = `${qx},${qy},${qz}|${d.toFixed(1)}`;

    let grp = groupMap.get(key);
    if (!grp) {
      grp = {
        id: nextGroup++,
        nx: unx,
        ny: uny,
        nz: unz,
        cx: 0,
        cy: 0,
        cz: 0,
        area: 0,
        firstTri: t,
        triCount: 0,
      };
      groupMap.set(key, grp);
    }

    const triArea = area2 * 0.5;
    faceOf[t] = grp.id;
    grp.cx += mx * triArea;
    grp.cy += my * triArea;
    grp.cz += mz * triArea;
    grp.area += triArea;
    grp.triCount++;
  }

  const facesMeta: FaceMeta[] = [];
  for (const grp of groupMap.values()) {
    const invA = grp.area > 1e-6 ? 1 / grp.area : 1;
    const origin: [number, number, number] = [grp.cx * invA, grp.cy * invA, grp.cz * invA];
    const normal: [number, number, number] = [grp.nx, grp.ny, grp.nz];
    const isAxisAligned =
      Math.abs(grp.nx) > 0.96 || Math.abs(grp.ny) > 0.96 || Math.abs(grp.nz) > 0.96;
    const kind: FaceMeta["kind"] = isAxisAligned ? "plane" : grp.triCount > 8 ? "cylinder" : "freeform";
    facesMeta.push({
      stableId: computeGeometricFaceFingerprint(kind, origin, normal, grp.area, partId),
      kind,
      area: grp.area,
      normal,
      origin,
      firstTri: grp.firstTri,
      triCount: grp.triCount,
    });
  }

  return { faceOf, facesMeta };
}
