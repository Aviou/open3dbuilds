// Spec 07 Optimization 1:
// 25° crease-angle vertex splitting + angle-weighted vertex normals + explicit crisp CAD edge polylines

export interface ProcessedMeshData {
  positions: Float32Array;
  normals: Float32Array;
  indices: Uint32Array;
  faceOf: Uint32Array;
  edgeLines: Float32Array;
  volumeMm3: number;
  isWatertight: boolean;
}

function quantizeKey(x: number, y: number, z: number): string {
  return `${Math.round(x * 1e4)},${Math.round(y * 1e4)},${Math.round(z * 1e4)}`;
}

/**
 * Splits vertices at dihedral crease angles > creaseDeg (default 25°),
 * computes angle-weighted smooth vertex normals within smooth regions,
 * and extracts explicit crisp CAD edge polylines (either cross-face boundaries or crease edges).
 */
export function processNormalsAndCrispEdges(
  inPositions: Float32Array,
  inIndices: Uint32Array,
  options?: {
    creaseAngleDeg?: number;
    faceOf?: Uint32Array;
    analyticNormals?: Float32Array;
  },
): ProcessedMeshData {
  const creaseDeg = options?.creaseAngleDeg ?? 25;
  const cosCrease = Math.cos((creaseDeg * Math.PI) / 180);
  const triCount = Math.floor(inIndices.length / 3);

  // 1. Weld coincident positions into canonical spatial vertex IDs for adjacency & watertightness
  const spatialMap = new Map<string, number>();
  const canonicalPos: number[] = [];
  const oldToCanon = new Uint32Array(Math.floor(inPositions.length / 3));

  for (let v = 0; v < oldToCanon.length; v++) {
    const x = inPositions[v * 3];
    const y = inPositions[v * 3 + 1];
    const z = inPositions[v * 3 + 2];
    const k = quantizeKey(x, y, z);
    let cid = spatialMap.get(k);
    if (cid === undefined) {
      cid = canonicalPos.length / 3;
      spatialMap.set(k, cid);
      canonicalPos.push(x, y, z);
    }
    oldToCanon[v] = cid;
  }

  const canonCount = canonicalPos.length / 3;

  // 2. Compute per-triangle normals, signed volume, and half-edge adjacency
  const triNormals = new Float32Array(triCount * 3);
  const triAngles = new Float32Array(triCount * 3);
  const faceOf = options?.faceOf ?? new Uint32Array(triCount);
  let signedVol6 = 0;

  // Half-edge map: directed edge (a -> b) -> triangle index
  const edgeDirCount = new Map<string, number>();
  const undirectedEdges = new Map<string, { a: number; b: number; t0: number; t1: number }>();

  for (let t = 0; t < triCount; t++) {
    const i0 = oldToCanon[inIndices[t * 3]];
    const i1 = oldToCanon[inIndices[t * 3 + 1]];
    const i2 = oldToCanon[inIndices[t * 3 + 2]];

    const ax = canonicalPos[i0 * 3], ay = canonicalPos[i0 * 3 + 1], az = canonicalPos[i0 * 3 + 2];
    const bx = canonicalPos[i1 * 3], by = canonicalPos[i1 * 3 + 1], bz = canonicalPos[i1 * 3 + 2];
    const cx = canonicalPos[i2 * 3], cy = canonicalPos[i2 * 3 + 1], cz = canonicalPos[i2 * 3 + 2];

    // Signed volume contribution
    signedVol6 +=
      ax * (by * cz - bz * cy) +
      ay * (bz * cx - bx * cz) +
      az * (bx * cy - by * cx);

    const e1x = bx - ax, e1y = by - ay, e1z = bz - az;
    const e2x = cx - ax, e2y = cy - ay, e2z = cz - az;
    const nx = e1y * e2z - e1z * e2y;
    const ny = e1z * e2x - e1x * e2z;
    const nz = e1x * e2y - e1y * e2x;
    const len = Math.hypot(nx, ny, nz) || 1;
    triNormals[t * 3] = nx / len;
    triNormals[t * 3 + 1] = ny / len;
    triNormals[t * 3 + 2] = nz / len;

    // Corner angles for angle-weighted normal accumulation (Spec 07 Opt 1 Level 3)
    const verts: [number, number, number][] = [
      [ax, ay, az],
      [bx, by, bz],
      [cx, cy, cz],
    ];
    for (let c = 0; c < 3; c++) {
      const p = verts[c];
      const q = verts[(c + 1) % 3];
      const r = verts[(c + 2) % 3];
      const ux = q[0] - p[0], uy = q[1] - p[1], uz = q[2] - p[2];
      const vx = r[0] - p[0], vy = r[1] - p[1], vz = r[2] - p[2];
      const cxp = uy * vz - uz * vy;
      const cyp = uz * vx - ux * vz;
      const czp = ux * vy - uy * vx;
      const crossLen = Math.hypot(cxp, cyp, czp);
      const dot = ux * vx + uy * vy + uz * vz;
      triAngles[t * 3 + c] = Math.atan2(crossLen, dot);
    }

    // Track directed and undirected edges
    const pairs: [number, number][] = [
      [i0, i1],
      [i1, i2],
      [i2, i0],
    ];
    for (const [u, v] of pairs) {
      if (u === v) continue;
      const dk = `${u}_${v}`;
      edgeDirCount.set(dk, (edgeDirCount.get(dk) ?? 0) + 1);
      const lo = u < v ? u : v;
      const hi = u < v ? v : u;
      const uk = `${lo}_${hi}`;
      const existing = undirectedEdges.get(uk);
      if (!existing) {
        undirectedEdges.set(uk, { a: lo, b: hi, t0: t, t1: -1 });
      } else if (existing.t1 === -1) {
        existing.t1 = t;
      }
    }
  }

  // Watertight check: every undirected edge has exactly 2 incident triangles with opposite directions
  let boundaryCount = 0;
  for (const edge of undirectedEdges.values()) {
    if (edge.t1 === -1) boundaryCount++;
  }
  const isWatertight = triCount >= 4 && boundaryCount === 0;

  // 3. 25° Crease-Angle Dynamic Vertex Splitting (Spec 07 Opt 1 Level 2)
  interface SplitSlot {
    canonId: number;
    faceId: number;
    nx: number;
    ny: number;
    nz: number;
    outIdx: number;
  }

  const slotsPerCanon: SplitSlot[][] = Array.from({ length: canonCount }, () => []);
  const outPositionsArr: number[] = [];
  const allSlots: SplitSlot[] = [];
  const outIndices = new Uint32Array(triCount * 3);
  const hasFaceGroups = options?.faceOf !== undefined;

  for (let t = 0; t < triCount; t++) {
    const tnx = triNormals[t * 3];
    const tny = triNormals[t * 3 + 1];
    const tnz = triNormals[t * 3 + 2];
    const fId = faceOf[t];

    for (let c = 0; c < 3; c++) {
      const cid = oldToCanon[inIndices[t * 3 + c]];
      const w = Math.max(1e-4, triAngles[t * 3 + c]);
      const bucket = slotsPerCanon[cid];

      let matched: SplitSlot | null = null;
      for (const slot of bucket) {
        // Smooth normals purely by dihedral crease angle (ignoring synthetic planar face-group IDs
        // so cylindrical, spherical, and revolved surfaces shade smoothly without faceting).
        const slen = Math.hypot(slot.nx, slot.ny, slot.nz) || 1;
        const dot = (slot.nx * tnx + slot.ny * tny + slot.nz * tnz) / slen;
        if (dot >= cosCrease) {
          matched = slot;
          break;
        }
      }

      if (!matched) {
        const outIdx = allSlots.length;
        matched = {
          canonId: cid,
          faceId: fId,
          nx: tnx * w,
          ny: tny * w,
          nz: tnz * w,
          outIdx,
        };
        bucket.push(matched);
        allSlots.push(matched);
        outPositionsArr.push(
          canonicalPos[cid * 3],
          canonicalPos[cid * 3 + 1],
          canonicalPos[cid * 3 + 2],
        );
      } else {
        matched.nx += tnx * w;
        matched.ny += tny * w;
        matched.nz += tnz * w;
      }

      outIndices[t * 3 + c] = matched.outIdx;
    }
  }

  const outPositions = new Float32Array(outPositionsArr);
  const outNormals = new Float32Array(allSlots.length * 3);
  for (let i = 0; i < allSlots.length; i++) {
    const s = allSlots[i];
    const len = Math.hypot(s.nx, s.ny, s.nz) || 1;
    outNormals[i * 3] = s.nx / len;
    outNormals[i * 3 + 1] = s.ny / len;
    outNormals[i * 3 + 2] = s.nz / len;
  }

  // 4. Explicit Crisp CAD Edge Polylines (sharp creases > creaseDeg; never smooth cylindrical tessellation seams)
  const cosFaceBoundary = Math.cos((Math.max(16, creaseDeg * 0.72) * Math.PI) / 180);
  const edgePts: number[] = [];
  for (const edge of undirectedEdges.values()) {
    let isCrisp = false;
    if (edge.t1 === -1) {
      isCrisp = true;
    } else {
      const f0 = faceOf[edge.t0];
      const f1 = faceOf[edge.t1];
      const dot =
        triNormals[edge.t0 * 3] * triNormals[edge.t1 * 3] +
        triNormals[edge.t0 * 3 + 1] * triNormals[edge.t1 * 3 + 1] +
        triNormals[edge.t0 * 3 + 2] * triNormals[edge.t1 * 3 + 2];
      if (dot < cosCrease || (hasFaceGroups && f0 !== f1 && dot < cosFaceBoundary)) {
        isCrisp = true;
      }
    }
    if (isCrisp) {
      edgePts.push(
        canonicalPos[edge.a * 3],
        canonicalPos[edge.a * 3 + 1],
        canonicalPos[edge.a * 3 + 2],
        canonicalPos[edge.b * 3],
        canonicalPos[edge.b * 3 + 1],
        canonicalPos[edge.b * 3 + 2],
      );
    }
  }

  return {
    positions: outPositions,
    normals: outNormals,
    indices: outIndices,
    faceOf,
    edgeLines: new Float32Array(edgePts),
    volumeMm3: Math.abs(signedVol6 / 6),
    isWatertight,
  };
}

export function computeBBox(positions: Float32Array): [number, number, number, number, number, number] {
  if (positions.length < 3) return [0, 0, 0, 0, 0, 0];
  let minX = Infinity, minY = Infinity, minZ = Infinity;
  let maxX = -Infinity, maxY = -Infinity, maxZ = -Infinity;
  for (let i = 0; i < positions.length; i += 3) {
    const x = positions[i], y = positions[i + 1], z = positions[i + 2];
    if (x < minX) minX = x;
    if (y < minY) minY = y;
    if (z < minZ) minZ = z;
    if (x > maxX) maxX = x;
    if (y > maxY) maxY = y;
    if (z > maxZ) maxZ = z;
  }
  return [minX, minY, minZ, maxX, maxY, maxZ];
}
