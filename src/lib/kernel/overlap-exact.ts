// Exact Boolean Interference Detection via Manifold-3D WASM.
// Computes true 3D intersection solid volume (mm³) and exact overlap bounding box so
// flush-touching or coaxial cylindrical parts never produce false-positive collisions.

export interface OverlapManifoldSolid {
  intersect(other: OverlapManifoldSolid): OverlapManifoldSolid;
  isEmpty(): boolean;
  volume(): number;
  boundingBox(): { min: [number, number, number]; max: [number, number, number] };
  delete(): void;
}

export interface OverlapManifoldApi {
  Mesh: new (opts: { numProp: number; vertProperties: Float32Array; triVerts: Uint32Array }) => unknown;
  Manifold: {
    ofMesh(mesh: unknown): OverlapManifoldSolid;
  };
}

export interface WorldMeshInput {
  worldVerts: Float32Array;
  indices: Uint32Array;
}

/** Welds quantized world-space vertices (1e-4 mm) and constructs a Manifold solid, or null if non-manifold. */
export function worldMeshToManifold(
  mApi: OverlapManifoldApi,
  body: WorldMeshInput,
): OverlapManifoldSolid | null {
  const vCount = Math.floor(body.worldVerts.length / 3);
  if (vCount < 4 || body.indices.length < 12) return null;

  const vertMap = new Map<string, number>();
  const welded: number[] = [];
  const remap = new Int32Array(vCount);

  for (let i = 0; i < vCount; i++) {
    const x = body.worldVerts[i * 3];
    const y = body.worldVerts[i * 3 + 1];
    const z = body.worldVerts[i * 3 + 2];
    const key = `${Math.round(x * 1e4)},${Math.round(y * 1e4)},${Math.round(z * 1e4)}`;
    let cid = vertMap.get(key);
    if (cid === undefined) {
      cid = welded.length / 3;
      vertMap.set(key, cid);
      welded.push(x, y, z);
    }
    remap[i] = cid;
  }

  const tris: number[] = [];
  for (let t = 0; t < body.indices.length; t += 3) {
    const a = remap[body.indices[t]];
    const b = remap[body.indices[t + 1]];
    const c = remap[body.indices[t + 2]];
    if (a !== b && b !== c && c !== a) tris.push(a, b, c);
  }
  if (tris.length < 12) return null;

  try {
    const mesh = new mApi.Mesh({
      numProp: 3,
      vertProperties: new Float32Array(welded),
      triVerts: new Uint32Array(tris),
    });
    const m = mApi.Manifold.ofMesh(mesh);
    if (m.isEmpty()) {
      m.delete();
      return null;
    }
    return m;
  } catch {
    return null;
  }
}

export interface ExactOverlapResult {
  depthMm: number;
  volumeMm3: number;
  atMm: [number, number, number];
  regionMm: [number, number, number, number, number, number];
}

/**
 * Computes exact boolean intersection volume & tight bounding box between two Manifold solids.
 * Returns `null` when solids do not intersect or share less than `minVolumeMm3` (default 0.5 mm³)
 * or thinner than `toleranceMm`.
 */
export function computeExactManifoldOverlap(
  solidA: OverlapManifoldSolid,
  solidB: OverlapManifoldSolid,
  toleranceMm = 0.05,
  minVolumeMm3 = 0.5,
): ExactOverlapResult | null {
  let inter: OverlapManifoldSolid | null = null;
  try {
    inter = solidA.intersect(solidB);
    if (inter.isEmpty()) return null;
    const vol = inter.volume();
    if (!Number.isFinite(vol) || vol < minVolumeMm3) return null;
    const bb = inter.boundingBox();
    const dx = Math.max(0, bb.max[0] - bb.min[0]);
    const dy = Math.max(0, bb.max[1] - bb.min[1]);
    const dz = Math.max(0, bb.max[2] - bb.min[2]);
    const depth = Math.min(dx, dy, dz);
    if (depth <= toleranceMm) return null;
    return {
      depthMm: Number(depth.toFixed(2)),
      volumeMm3: Number(vol.toFixed(1)),
      atMm: [
        Number(((bb.min[0] + bb.max[0]) * 0.5).toFixed(1)),
        Number(((bb.min[1] + bb.max[1]) * 0.5).toFixed(1)),
        Number(((bb.min[2] + bb.max[2]) * 0.5).toFixed(1)),
      ],
      regionMm: [
        Number(bb.min[0].toFixed(2)),
        Number(bb.min[1].toFixed(2)),
        Number(bb.min[2].toFixed(2)),
        Number(bb.max[0].toFixed(2)),
        Number(bb.max[1].toFixed(2)),
        Number(bb.max[2].toFixed(2)),
      ],
    };
  } catch {
    return null;
  } finally {
    if (inter) {
      try {
        inter.delete();
      } catch {
        // ignore
      }
    }
  }
}
