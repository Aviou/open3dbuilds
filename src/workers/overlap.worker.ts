/// <reference lib="webworker" />
// Spec 07 Optimization 7:
// Skewed 120×120 ray-grid static & kinematic motion-sweep interference detection worker.
//
// Motion sweep walks the assembly's own animation parameter at t = 0, 0.25, 0.5, 0.75, 1.0
// (the phone stand's tilt, the clamp screw's travel, the planetary train's rotation) and
// reports not just a depth but the world-space volume two solids share, so the viewport can
// draw the interference itself rather than a dot.

import type { OverlapCheckRequest, OverlapCheckResponse, OverlapHit } from "./protocol";
import { assemblyMotionPose, isDeclaredMate } from "@/lib/kernel/assembly-motion";
import {
  computeExactManifoldOverlap,
  worldMeshToManifold,
  type OverlapManifoldApi,
  type OverlapManifoldSolid,
} from "@/lib/kernel/overlap-exact";

const WASM_CDN_URL = "https://cdn.jsdelivr.net/npm/manifold-3d@3.5.5/manifold.wasm";
const WASM_LOCAL_URL = "/wasm/manifold.wasm";

let overlapManifoldApi: OverlapManifoldApi | null = null;
let overlapManifoldLoading: Promise<OverlapManifoldApi | null> | null = null;

async function ensureOverlapManifold(): Promise<OverlapManifoldApi | null> {
  if (overlapManifoldApi) return overlapManifoldApi;
  if (overlapManifoldLoading) return overlapManifoldLoading;
  overlapManifoldLoading = (async () => {
    try {
      const mod = await import("manifold-3d");
      const factory = (mod as unknown as {
        default: (opts: { locateFile: () => string }) => Promise<OverlapManifoldApi & { setup?: () => void }>;
      }).default;
      const host = typeof self !== "undefined" && self.location ? self.location.hostname : "";
      const isLocal = host === "localhost" || host === "127.0.0.1" || host === "[::1]";
      const candidates = isLocal ? [WASM_LOCAL_URL] : [WASM_CDN_URL, WASM_LOCAL_URL];
      for (const url of candidates) {
        try {
          const wasm = await factory({ locateFile: () => url });
          if (typeof wasm.setup === "function") wasm.setup();
          overlapManifoldApi = wasm;
          return overlapManifoldApi;
        } catch {
          // try next candidate
        }
      }
      return null;
    } catch {
      return null;
    }
  })();
  return overlapManifoldLoading;
}

const SKEW_ANGLE = 5 / 59.5; // Spec 07 Opt 7 anti-degeneracy ray-grid skew
const COS_S = Math.cos(SKEW_ANGLE);
const SIN_S = Math.sin(SKEW_ANGLE);
const GRID_N = 120;
/** Default penetration tolerance: anything shallower reads as intentional press-fit. */
const DEFAULT_TOLERANCE_MM = 0.05;
/** Columns shallower than this never contribute to the reported interference volume. */
const TOLERANCE_FLOOR_MM = 0.05;
/** Kinematic sweep keyframes used when the caller does not supply its own. */
const DEFAULT_MOTION_KEYS = [0, 0.25, 0.5, 0.75, 1.0];

interface WorldBody {
  bodyId: string;
  name: string;
  worldVerts: Float32Array;
  indices: Uint32Array;
  bbox: [number, number, number, number, number, number];
}

function transformVertices(
  positions: Float32Array,
  m: Float32Array,
  extraRotDeg = 0,
  pivot?: [number, number, number],
): { verts: Float32Array; bbox: [number, number, number, number, number, number] } {
  const out = new Float32Array(positions.length);
  let minX = Infinity, minY = Infinity, minZ = Infinity;
  let maxX = -Infinity, maxY = -Infinity, maxZ = -Infinity;

  const rad = (extraRotDeg * Math.PI) / 180;
  const cr = Math.cos(rad);
  const sr = Math.sin(rad);
  const px = pivot?.[0] ?? 0;
  const py = pivot?.[1] ?? 0;
  const pz = pivot?.[2] ?? 0;

  for (let i = 0; i < positions.length; i += 3) {
    const lx = positions[i], ly = positions[i + 1], lz = positions[i + 2];
    let wx = m[0] * lx + m[4] * ly + m[8] * lz + m[12];
    let wy = m[1] * lx + m[5] * ly + m[9] * lz + m[13];
    let wz = m[2] * lx + m[6] * ly + m[10] * lz + m[14];

    if (Math.abs(extraRotDeg) > 1e-4) {
      // Rotate around X-hinge through pivot for kinematic sweep
      const ry = wy - py;
      const rz = wz - pz;
      wy = py + ry * cr - rz * sr;
      wz = pz + ry * sr + rz * cr;
    }

    out[i] = wx;
    out[i + 1] = wy;
    out[i + 2] = wz;
    if (wx < minX) minX = wx;
    if (wy < minY) minY = wy;
    if (wz < minZ) minZ = wz;
    if (wx > maxX) maxX = wx;
    if (wy > maxY) maxY = wy;
    if (wz > maxZ) maxZ = wz;
  }

  return { verts: out, bbox: [minX, minY, minZ, maxX, maxY, maxZ] };
}

function intersectBBoxes(
  a: [number, number, number, number, number, number],
  b: [number, number, number, number, number, number],
): [number, number, number, number, number, number] | null {
  const x0 = Math.max(a[0], b[0]);
  const y0 = Math.max(a[1], b[1]);
  const z0 = Math.max(a[2], b[2]);
  const x1 = Math.min(a[3], b[3]);
  const y1 = Math.min(a[4], b[4]);
  const z1 = Math.min(a[5], b[5]);
  if (x1 - x0 <= 0.15 || y1 - y0 <= 0.15 || z1 - z0 <= 0.15) return null;
  return [x0, y0, z0, x1, y1, z1];
}

/**
 * Skewed ray-grid pairwise intersection test along Z within the overlapping AABB.
 */
function checkPairOverlap(
  a: WorldBody,
  b: WorldBody,
  overlapBox: [number, number, number, number, number, number],
  toleranceMm: number,
): {
  depthMm: number;
  atMm: [number, number, number];
  regionMm: [number, number, number, number, number, number];
} | null {
  const [x0, y0, z0, x1, y1, z1] = overlapBox;
  const cx = (x0 + x1) * 0.5;
  const cy = (y0 + y1) * 0.5;
  const spanX = x1 - x0;
  const spanY = y1 - y0;

  // Use skewed sub-grid sampling (GRID_N = 120 resolution step)
  const stride = Math.max(1, Math.floor(GRID_N / 24));
  const collectZIntervals = (body: WorldBody, rx: number, ry: number): number[] => {
    const hits: number[] = [];
    const v = body.worldVerts;
    const idx = body.indices;
    const triCount = Math.floor(idx.length / 3);
    for (let t = 0; t < triCount; t++) {
      const i0 = idx[t * 3] * 3;
      const i1 = idx[t * 3 + 1] * 3;
      const i2 = idx[t * 3 + 2] * 3;
      const ax = v[i0], ay = v[i0 + 1], az = v[i0 + 2];
      const bx = v[i1], by = v[i1 + 1], bz = v[i1 + 2];
      const cxp = v[i2], cyp = v[i2 + 1], czp = v[i2 + 2];

      if (
        (ax < rx && bx < rx && cxp < rx) ||
        (ax > rx && bx > rx && cxp > rx) ||
        (ay < ry && by < ry && cyp < ry) ||
        (ay > ry && by > ry && cyp > ry)
      ) {
        continue;
      }

      const denom = (by - cyp) * (ax - cxp) + (cxp - bx) * (ay - cyp);
      if (Math.abs(denom) < 1e-8) continue;
      const w0 = ((by - cyp) * (rx - cxp) + (cxp - bx) * (ry - cyp)) / denom;
      const w1 = ((cyp - ay) * (rx - cxp) + (ax - cxp) * (ry - cyp)) / denom;
      const w2 = 1 - w0 - w1;
      if (w0 >= 0 && w1 >= 0 && w2 >= 0) {
        hits.push(w0 * az + w1 * bz + w2 * czp);
      }
    }
    hits.sort((u, w) => u - w);
    return hits;
  };

  let maxDepth = 0;
  let bestAt: [number, number, number] = [cx, cy, (z0 + z1) * 0.5];
  // Accumulated bounds of every sampled column that genuinely interpenetrates.
  let rx0 = Infinity, ry0 = Infinity, rz0 = Infinity;
  let rx1 = -Infinity, ry1 = -Infinity, rz1 = -Infinity;

  for (let gx = 0; gx < GRID_N; gx += stride) {
    const u = ((gx + 0.5) / GRID_N - 0.5) * spanX;
    for (let gy = 0; gy < GRID_N; gy += stride) {
      const v = ((gy + 0.5) / GRID_N - 0.5) * spanY;
      // Apply Spec 07 Opt 7 skewed grid rotation
      const rx = cx + u * COS_S - v * SIN_S;
      const ry = cy + u * SIN_S + v * COS_S;

      const zA = collectZIntervals(a, rx, ry);
      if (zA.length < 2) continue;
      const zB = collectZIntervals(b, rx, ry);
      if (zB.length < 2) continue;

      for (let ia = 0; ia + 1 < zA.length; ia += 2) {
        for (let ib = 0; ib + 1 < zB.length; ib += 2) {
          const lo = Math.max(zA[ia], zB[ib]);
          const hi = Math.min(zA[ia + 1], zB[ib + 1]);
          const depth = hi - lo;
          if (depth > TOLERANCE_FLOOR_MM) {
            if (rx < rx0) rx0 = rx;
            if (ry < ry0) ry0 = ry;
            if (lo < rz0) rz0 = lo;
            if (rx > rx1) rx1 = rx;
            if (ry > ry1) ry1 = ry;
            if (hi > rz1) rz1 = hi;
          }
          if (depth > maxDepth) {
            maxDepth = depth;
            bestAt = [
              Number(rx.toFixed(1)),
              Number(ry.toFixed(1)),
              Number(((lo + hi) * 0.5).toFixed(1)),
            ];
          }
        }
      }
    }
  }

  if (maxDepth <= toleranceMm) return null;

  // The grid samples columns, not a continuous solid, so pad the region by half a sample
  // step in X/Y — otherwise a single interpenetrating column would report a zero-width box.
  const padX = Math.max(0.6, (spanX / GRID_N) * stride * 0.5);
  const padY = Math.max(0.6, (spanY / GRID_N) * stride * 0.5);
  const regionMm: [number, number, number, number, number, number] = Number.isFinite(rx0)
    ? [
        Number((rx0 - padX).toFixed(2)),
        Number((ry0 - padY).toFixed(2)),
        Number(rz0.toFixed(2)),
        Number((rx1 + padX).toFixed(2)),
        Number((ry1 + padY).toFixed(2)),
        Number(rz1.toFixed(2)),
      ]
    : [bestAt[0] - 1, bestAt[1] - 1, bestAt[2] - 1, bestAt[0] + 1, bestAt[1] + 1, bestAt[2] + 1];

  return { depthMm: Number(maxDepth.toFixed(2)), atMm: bestAt, regionMm };
}

self.onmessage = async (event: MessageEvent<OverlapCheckRequest>) => {
  const req = event.data;
  if (!req || req.type !== "check_overlap") return;
  const t0 = performance.now();
  const toleranceMm = req.toleranceMm ?? DEFAULT_TOLERANCE_MM;
  const mApi = await ensureOverlapManifold();

  // Motion-sweep keyframes drive the pose list; for custom assemblies with no articulated
  // joints, run a single static pose instead of wasting 5× identical sweeps.
  const assemblyId = req.motion?.assemblyId;
  const hasCustomArticulation = req.bodies.some((b) => Boolean(b.angleRangeDeg));
  const isStaticCustom = assemblyId === "custom" && !hasCustomArticulation;
  const motionKeys = isStaticCustom
    ? [0]
    : req.motionKeys && req.motionKeys.length > 0
      ? req.motionKeys
      : req.sweepPoses !== undefined
        ? Array.from({ length: Math.max(1, req.sweepPoses) }, (_, i) =>
            req.sweepPoses! > 1 ? i / (req.sweepPoses! - 1) : 0,
          )
        : DEFAULT_MOTION_KEYS;
  const poses = motionKeys.length;

  // Designed joints are declared per showcase assembly. For custom LLM-authored assemblies,
  // fall back to the pin/hinge mate convention so pins seating in bores don't false-positive.
  const declaredMate = (a: string, b: string) =>
    assemblyId && assemblyId !== "custom"
      ? isDeclaredMate(assemblyId, a, b)
      : /pin/i.test(a) || /pin/i.test(b);

  // Only printed solids can actually interfere — reference context geometry is meant to be
  // intersected by nothing, and bought hardware seats into its own clearance pockets.
  const printBodies = req.bodies.filter((b) => (b.process ?? "print") === "print");
  const hits: OverlapHit[] = [];

  for (let poseIdx = 0; poseIdx < poses; poseIdx++) {
    const frac = motionKeys[poseIdx];
    const bodies: WorldBody[] = printBodies.map((b) => {
      // Preferred path: the assembly's own kinematics decide this body's pose at `frac`.
      const posed = req.motion
        ? assemblyMotionPose(req.motion.assemblyId, b.bodyId, req.motion.params, b.matrix16, frac)
        : b.matrix16;
      const extraDeg =
        !req.motion && b.angleRangeDeg
          ? b.angleRangeDeg[0] + (b.angleRangeDeg[1] - b.angleRangeDeg[0]) * frac
          : 0;
      const xformed = transformVertices(b.positions, posed, extraDeg, b.hingePivot);
      return {
        bodyId: b.bodyId,
        name: b.name,
        worldVerts: xformed.verts,
        indices: b.indices,
        bbox: xformed.bbox,
      };
    });

    // Lazily convert only AABB-overlapping bodies into Manifold solids for exact intersection volume
    const poseManifolds = new Map<number, OverlapManifoldSolid | null>();
    const getPoseManifold = (idx: number): OverlapManifoldSolid | null => {
      if (!mApi) return null;
      if (poseManifolds.has(idx)) return poseManifolds.get(idx) ?? null;
      const solid = worldMeshToManifold(mApi, bodies[idx]);
      poseManifolds.set(idx, solid);
      return solid;
    };

    try {
      for (let i = 0; i < bodies.length; i++) {
        for (let j = i + 1; j < bodies.length; j++) {
          const box = intersectBBoxes(bodies[i].bbox, bodies[j].bbox);
          if (!box) continue;
          // A designed joint — a pin in its bore, a screw in its nut, a snap-in mount seated
          // in its host — is shared space on purpose and is not an interference.
          if (declaredMate(bodies[i].bodyId, bodies[j].bodyId)) continue;

          const mA = getPoseManifold(i);
          const mB = getPoseManifold(j);
          const exact = mA && mB ? computeExactManifoldOverlap(mA, mB, toleranceMm) : null;
          const overlap = mA && mB ? exact : checkPairOverlap(bodies[i], bodies[j], box, toleranceMm);

          if (overlap) {
            const volMm3 = exact?.volumeMm3;
            hits.push({
              bodyA: bodies[i].bodyId,
              bodyB: bodies[j].bodyId,
              depthMm: overlap.depthMm,
              atMm: overlap.atMm,
              poseIndex: poseIdx,
              t: Number(frac.toFixed(3)),
              isStatic: poseIdx === 0,
              regionMm: overlap.regionMm,
              volumeMm3: volMm3,
              message: volMm3
                ? `${bodies[i].name} & ${bodies[j].name} interfere by ${volMm3} mm³ (${overlap.depthMm} mm) at [${overlap.atMm.join(", ")}] mm (t = ${frac.toFixed(2)}).`
                : `${bodies[i].name} & ${bodies[j].name} interfere by ${overlap.depthMm} mm at [${overlap.atMm.join(", ")}] mm (motion t = ${frac.toFixed(2)}).`,
            });
            if (hits.length >= 6) break;
          }
        }
        if (hits.length >= 6) break;
      }
    } finally {
      for (const s of poseManifolds.values()) {
        if (s) {
          try {
            s.delete();
          } catch {
            // ignore
          }
        }
      }
    }
    if (hits.length >= 6) break;
  }

  const response: OverlapCheckResponse = {
    type: "overlap_result",
    requestId: req.requestId,
    elapsedMs: Math.round(performance.now() - t0),
    hits,
    posesChecked: poses,
  };
  self.postMessage(response);
};
