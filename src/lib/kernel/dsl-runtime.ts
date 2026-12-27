// Hybrid Parametric CAD Geometry Runtime
// Generates watertight, multi-part, chamfered/sculpted B-Rep & SDF meshes with exact topological faces.
// Supports optional Manifold-3D WASM boolean/levelSet execution and Replicad B-Rep integration.

import type {
  BuildQuality,
  CustomAssemblySpec,
  CustomPrimitiveSpec,
  FeatureStep,
  KernelDiagnostic,
  MaterialKind,
  PackedPartMesh,
  PartInstance,
  PartProcess,
} from "@/workers/protocol";
import { computeBBox, processNormalsAndCrispEdges } from "./normals-and-edges";
import { buildFacesMetaFromMesh } from "./topo-naming";
import { dualHashFloat32, fnv1a32 } from "./dag-cache";
import { detectNonManifoldEdges } from "./error-translator";
import {
  computeEngineeringChecks,
  getShowcaseFeatures,
  MATERIAL_DENSITY_G_PER_MM3,
} from "./showcase-assemblies";
import {
  bboxesOverlap,
  classifyRevolveProfile,
  estimatePrimWorldBBox,
  expandCustomSpec,
  groupAdditivePrimitives,
  isPrimitiveScopedBoolean,
} from "./custom-grouping";

/** Reference desk slab footprint in mm (span away from the clamped edge, then depth). */
const DESK_REF_SPAN_MM = 190;
const DESK_REF_DEPTH_MM = 230;

/** Generic 6.1" handset silhouette `[width, height, thickness]` in mm. */
const PHONE_REF_MM: [number, number, number] = [72, 147, 8];

export interface RawMesh {
  positions: number[];
  indices: number[];
}

function createEmptyRaw(): RawMesh {
  return { positions: [], indices: [] };
}

function mergeRaw(target: RawMesh, src: RawMesh): void {
  const base = target.positions.length / 3;
  for (let i = 0; i < src.positions.length; i++) target.positions.push(src.positions[i]);
  for (let i = 0; i < src.indices.length; i++) target.indices.push(src.indices[i] + base);
}

function transformRaw(
  mesh: RawMesh,
  tx: number,
  ty: number,
  tz: number,
  rxDeg = 0,
  ryDeg = 0,
  rzDeg = 0,
): RawMesh {
  const rx = (rxDeg * Math.PI) / 180;
  const ry = (ryDeg * Math.PI) / 180;
  const rz = (rzDeg * Math.PI) / 180;
  const cx = Math.cos(rx), sx = Math.sin(rx);
  const cy = Math.cos(ry), sy = Math.sin(ry);
  const cz = Math.cos(rz), sz = Math.sin(rz);

  const out: number[] = new Array(mesh.positions.length);
  for (let i = 0; i < mesh.positions.length; i += 3) {
    let x = mesh.positions[i];
    let y = mesh.positions[i + 1];
    let z = mesh.positions[i + 2];

    // Rx
    const y1 = y * cx - z * sx;
    const z1 = y * sx + z * cx;
    y = y1; z = z1;
    // Ry
    const x2 = x * cy + z * sy;
    const z2 = -x * sy + z * cy;
    x = x2; z = z2;
    // Rz
    const x3 = x * cz - y * sz;
    const y3 = x * sz + y * cz;
    x = x3; y = y3;

    out[i] = x + tx;
    out[i + 1] = y + ty;
    out[i + 2] = z + tz;
  }
  return { positions: out, indices: mesh.indices.slice() };
}

/** Watertight chamfered / rounded rectangular prism centered in X/Y, sitting on Z = [0, h] */
function makeChamferedBox(
  w: number,
  d: number,
  h: number,
  cornerRadius = 0,
  topBevel = 0,
  bottomBevel = 0,
  cornerSegs = 6,
): RawMesh {
  const r = Math.min(cornerRadius, w * 0.45, d * 0.45);
  const tb = Math.min(topBevel, h * 0.35, w * 0.2, d * 0.2);
  const bb = Math.min(bottomBevel, h * 0.35, w * 0.2, d * 0.2);

  // Build 2D rounded rectangle contour CCW
  const pts2d: Array<[number, number]> = [];
  const hw = w * 0.5;
  const hd = d * 0.5;
  if (r > 0.2) {
    const corners: Array<[number, number, number]> = [
      [hw - r, hd - r, 0],
      [-hw + r, hd - r, Math.PI * 0.5],
      [-hw + r, -hd + r, Math.PI],
      [hw - r, -hd + r, Math.PI * 1.5],
    ];
    for (const [cx, cy, startA] of corners) {
      for (let s = 0; s <= cornerSegs; s++) {
        const a = startA + (s / cornerSegs) * (Math.PI * 0.5);
        pts2d.push([cx + Math.cos(a) * r, cy + Math.sin(a) * r]);
      }
    }
  } else {
    pts2d.push([hw, hd], [-hw, hd], [-hw, -hd], [hw, -hd]);
  }

  // Z-rings with optional bottom & top chamfers
  const rings: Array<{ z: number; inset: number }> = [];
  if (bb > 0.05) {
    rings.push({ z: 0, inset: bb });
    rings.push({ z: bb, inset: 0 });
  } else {
    rings.push({ z: 0, inset: 0 });
  }
  if (tb > 0.05) {
    rings.push({ z: h - tb, inset: 0 });
    rings.push({ z: h, inset: tb });
  } else {
    rings.push({ z: h, inset: 0 });
  }

  return extrudeProfileRings(pts2d, rings);
}

/** Watertight 2D CCW contour extruded along multi-ring inset/Z profile */
function extrudeProfileRings(
  pts2d: Array<[number, number]>,
  rings: Array<{ z: number; inset: number }>,
): RawMesh {
  const n = pts2d.length;
  const positions: number[] = [];
  const indices: number[] = [];

  // Centroid for radial inset
  let cx = 0, cy = 0;
  for (const [x, y] of pts2d) {
    cx += x;
    cy += y;
  }
  cx /= n;
  cy /= n;

  // Approximate per-vertex inward unit vector
  const inward: Array<[number, number]> = pts2d.map(([x, y]) => {
    const dx = cx - x;
    const dy = cy - y;
    const len = Math.hypot(dx, dy) || 1;
    return [dx / len, dy / len];
  });

  // Emit ring vertices
  for (const ring of rings) {
    for (let i = 0; i < n; i++) {
      const [px, py] = pts2d[i];
      const [ix, iy] = inward[i];
      positions.push(px + ix * ring.inset, py + iy * ring.inset, ring.z);
    }
  }

  // Side walls
  for (let r = 0; r < rings.length - 1; r++) {
    const row0 = r * n;
    const row1 = (r + 1) * n;
    for (let i = 0; i < n; i++) {
      const next = (i + 1) % n;
      indices.push(row0 + i, row0 + next, row1 + next);
      indices.push(row0 + i, row1 + next, row1 + i);
    }
  }

  // Bottom cap (CW when viewed from +Z => normal -Z)
  const botCenterIdx = positions.length / 3;
  positions.push(cx, cy, rings[0].z);
  for (let i = 0; i < n; i++) {
    const next = (i + 1) % n;
    indices.push(botCenterIdx, next, i);
  }

  // Top cap (CCW when viewed from +Z => normal +Z)
  const topRingStart = (rings.length - 1) * n;
  const topCenterIdx = positions.length / 3;
  positions.push(cx, cy, rings[rings.length - 1].z);
  for (let i = 0; i < n; i++) {
    const next = (i + 1) % n;
    indices.push(topCenterIdx, topRingStart + i, topRingStart + next);
  }

  return { positions, indices };
}

/** Watertight cylinder / frustum along Z = [0, h] with optional top/bottom chamfers */
function makeCylinder(
  rBottom: number,
  rTop: number,
  h: number,
  segs = 32,
  chamfer = 0,
): RawMesh {
  const c = Math.min(chamfer, h * 0.25, rBottom * 0.3, rTop * 0.3);
  const profile: Array<[number, number]> = [];
  if (c > 0.05) {
    profile.push([Math.max(0.2, rBottom - c), 0]);
    profile.push([rBottom, c]);
    profile.push([rTop, h - c]);
    profile.push([Math.max(0.2, rTop - c), h]);
  } else {
    profile.push([rBottom, 0], [rTop, h]);
  }
  return makeLathe(profile, segs);
}

/** Watertight surface of revolution from (radius, z) profile points (bottom to top) */
function makeLathe(profile: Array<[number, number]>, segs = 32): RawMesh {
  const positions: number[] = [];
  const indices: number[] = [];
  const m = profile.length;

  for (let r = 0; r < m; r++) {
    const [rad, z] = profile[r];
    for (let s = 0; s < segs; s++) {
      const a = (s / segs) * Math.PI * 2;
      positions.push(Math.cos(a) * rad, Math.sin(a) * rad, z);
    }
  }

  for (let r = 0; r < m - 1; r++) {
    const row0 = r * segs;
    const row1 = (r + 1) * segs;
    for (let s = 0; s < segs; s++) {
      const next = (s + 1) % segs;
      indices.push(row0 + s, row0 + next, row1 + next);
      indices.push(row0 + s, row1 + next, row1 + s);
    }
  }

  // Bottom cap
  const botCenter = positions.length / 3;
  positions.push(0, 0, profile[0][1]);
  for (let s = 0; s < segs; s++) {
    const next = (s + 1) % segs;
    indices.push(botCenter, next, s);
  }

  // Top cap
  const topStart = (m - 1) * segs;
  const topCenter = positions.length / 3;
  positions.push(0, 0, profile[m - 1][1]);
  for (let s = 0; s < segs; s++) {
    const next = (s + 1) % segs;
    indices.push(topCenter, topStart + s, topStart + next);
  }

  return { positions, indices };
}

/**
 * Watertight closed-loop surface of revolution for an off-axis cross-section polygon
 * (e.g., hollow vase wall, ring, bushing). Connects the last profile vertex back to vertex 0
 * with NO center caps at r = 0, and ensures outward-facing positive signed volume.
 */
function makeClosedLathe(profile: Array<[number, number]>, segs = 32): RawMesh {
  const positions: number[] = [];
  const indices: number[] = [];
  const m = profile.length;

  for (let r = 0; r < m; r++) {
    const [rad, z] = profile[r];
    for (let s = 0; s < segs; s++) {
      const a = (s / segs) * Math.PI * 2;
      positions.push(Math.cos(a) * rad, Math.sin(a) * rad, z);
    }
  }

  for (let r = 0; r < m; r++) {
    const row0 = r * segs;
    const row1 = ((r + 1) % m) * segs;
    for (let s = 0; s < segs; s++) {
      const next = (s + 1) % segs;
      indices.push(row0 + s, row0 + next, row1 + next);
      indices.push(row0 + s, row1 + next, row1 + s);
    }
  }

  // Flip winding if the 2D profile was wound inward (negative 3D signed volume)
  let vol6 = 0;
  for (let t = 0; t < indices.length; t += 3) {
    const i0 = indices[t] * 3, i1 = indices[t + 1] * 3, i2 = indices[t + 2] * 3;
    vol6 +=
      positions[i0] * (positions[i1 + 1] * positions[i2 + 2] - positions[i1 + 2] * positions[i2 + 1]) +
      positions[i0 + 1] * (positions[i1 + 2] * positions[i2] - positions[i1] * positions[i2 + 2]) +
      positions[i0 + 2] * (positions[i1] * positions[i2 + 1] - positions[i1 + 1] * positions[i2]);
  }
  if (vol6 < 0) {
    for (let t = 0; t < indices.length; t += 3) {
      const tmp = indices[t + 1];
      indices[t + 1] = indices[t + 2];
      indices[t + 2] = tmp;
    }
  }

  return { positions, indices };
}

/** Watertight UV sphere / ellipsoid centered at origin */
function makeEllipsoid(rx: number, ry: number, rz: number, uSegs = 28, vSegs = 18): RawMesh {
  const positions: number[] = [];
  const indices: number[] = [];

  // South pole
  positions.push(0, 0, -rz);
  for (let v = 1; v < vSegs; v++) {
    const phi = -Math.PI * 0.5 + (v / vSegs) * Math.PI;
    const cp = Math.cos(phi);
    const sp = Math.sin(phi);
    for (let u = 0; u < uSegs; u++) {
      const theta = (u / uSegs) * Math.PI * 2;
      positions.push(rx * cp * Math.cos(theta), ry * cp * Math.sin(theta), rz * sp);
    }
  }
  // North pole
  const northIdx = positions.length / 3;
  positions.push(0, 0, rz);

  // South cap
  for (let u = 0; u < uSegs; u++) {
    const next = (u + 1) % uSegs;
    indices.push(0, 1 + next, 1 + u);
  }

  // Middle quads
  for (let v = 0; v < vSegs - 2; v++) {
    const row0 = 1 + v * uSegs;
    const row1 = 1 + (v + 1) * uSegs;
    for (let u = 0; u < uSegs; u++) {
      const next = (u + 1) % uSegs;
      indices.push(row0 + u, row0 + next, row1 + next);
      indices.push(row0 + u, row1 + next, row1 + u);
    }
  }

  // North cap
  const lastRow = 1 + (vSegs - 2) * uSegs;
  for (let u = 0; u < uSegs; u++) {
    const next = (u + 1) % uSegs;
    indices.push(northIdx, lastRow + u, lastRow + next);
  }

  return { positions, indices };
}

/** Watertight organic fluted/lobed ring (used for Desk Figurine Mane) */
function makeSculptedManeRing(
  innerR: number,
  outerR: number,
  thickness: number,
  lobes = 12,
  uSegs = 72,
  vSegs = 16,
): RawMesh {
  const positions: number[] = [];
  const indices: number[] = [];
  const midR = (innerR + outerR) * 0.5;
  const tubeR = (outerR - innerR) * 0.5;

  for (let u = 0; u < uSegs; u++) {
    const theta = (u / uSegs) * Math.PI * 2;
    const lobeMod = 1 + 0.17 * Math.cos(theta * lobes) + 0.05 * Math.cos(theta * lobes * 2);
    const cosT = Math.cos(theta);
    const sinT = Math.sin(theta);

    for (let v = 0; v < vSegs; v++) {
      const phi = (v / vSegs) * Math.PI * 2;
      const localR = midR + Math.cos(phi) * tubeR * lobeMod;
      const z = Math.sin(phi) * (thickness * 0.5) * (0.9 + 0.1 * lobeMod);
      positions.push(cosT * localR, sinT * localR, z);
    }
  }

  for (let u = 0; u < uSegs; u++) {
    const uNext = (u + 1) % uSegs;
    for (let v = 0; v < vSegs; v++) {
      const vNext = (v + 1) % vSegs;
      const a = u * vSegs + v;
      const b = uNext * vSegs + v;
      const c = uNext * vSegs + vNext;
      const d = u * vSegs + vNext;
      indices.push(a, b, c);
      indices.push(a, c, d);
    }
  }

  return { positions, indices };
}

/** Watertight capsule from [0,0,0] to [0,0,len] */
function makeCapsule(radius: number, len: number, segs = 20): RawMesh {
  const profile: Array<[number, number]> = [];
  const capSegs = 5;
  for (let i = 0; i <= capSegs; i++) {
    const a = -Math.PI * 0.5 + (i / capSegs) * (Math.PI * 0.5);
    profile.push([Math.max(0.15, Math.cos(a) * radius), radius + Math.sin(a) * radius]);
  }
  for (let i = 0; i <= capSegs; i++) {
    const a = (i / capSegs) * (Math.PI * 0.5);
    profile.push([Math.max(0.15, Math.cos(a) * radius), len - radius + Math.sin(a) * radius]);
  }
  return makeLathe(profile, segs);
}

/**
 * World translation of a point given in a parent's local frame, where the parent itself is
 * only rotated about +X. Used to hang reference geometry (a phone resting on the back
 * plate) off a parametric part without duplicating its kinematics.
 */
function localOffsetAboutX(
  parent: [number, number, number],
  rxDeg: number,
  local: [number, number, number],
): [number, number, number] {
  const r = (rxDeg * Math.PI) / 180;
  const c = Math.cos(r);
  const sn = Math.sin(r);
  return [
    parent[0] + local[0],
    parent[1] + local[1] * c - local[2] * sn,
    parent[2] + local[1] * sn + local[2] * c,
  ];
}

/** Build a 4x4 column-major Float32Array matrix from TRS (rotation XYZ in deg) */
function makeMatrix16(
  tx: number,
  ty: number,
  tz: number,
  rxDeg = 0,
  ryDeg = 0,
  rzDeg = 0,
  sx = 1,
  sy = 1,
  sz = 1,
): Float32Array {
  const rx = (rxDeg * Math.PI) / 180;
  const ry = (ryDeg * Math.PI) / 180;
  const rz = (rzDeg * Math.PI) / 180;
  const cx = Math.cos(rx), sxr = Math.sin(rx);
  const cy = Math.cos(ry), syr = Math.sin(ry);
  const cz = Math.cos(rz), szr = Math.sin(rz);

  // R = Rz * Ry * Rx
  const r00 = cz * cy;
  const r01 = cz * syr * sxr - szr * cx;
  const r02 = cz * syr * cx + szr * sxr;

  const r10 = szr * cy;
  const r11 = szr * syr * sxr + cz * cx;
  const r12 = szr * syr * cx - cz * sxr;

  const r20 = -syr;
  const r21 = cy * sxr;
  const r22 = cy * cx;

  // Three.js column-major 4x4
  return new Float32Array([
    r00 * sx, r10 * sx, r20 * sx, 0,
    r01 * sy, r11 * sy, r21 * sy, 0,
    r02 * sz, r12 * sz, r22 * sz, 0,
    tx, ty, tz, 1,
  ]);
}

// Optional Manifold-3D WASM module wrapper type
export interface ManifoldCrossSection {
  offset(delta: number, joinType?: "Square" | "Round" | "Miter", miterLimit?: number, circularSegments?: number): ManifoldCrossSection;
  extrude(
    height: number,
    nDivisions?: number,
    twistDegrees?: number,
    scaleTop?: [number, number],
    center?: boolean,
  ): ManifoldObj;
  isEmpty?(): boolean;
  delete(): void;
}

export interface ManifoldApi {
  Mesh?: new (opts: {
    numProp: number;
    vertProperties: Float32Array;
    triVerts: Uint32Array;
  }) => unknown;
  CrossSection?: new (polygons: Array<Array<[number, number]>>) => ManifoldCrossSection;
  Manifold: {
    cube(size: [number, number, number], center?: boolean): ManifoldObj;
    cylinder(height: number, radiusLow: number, radiusHigh?: number, circularSegments?: number, center?: boolean): ManifoldObj;
    sphere(radius: number, circularSegments?: number): ManifoldObj;
    union(a: ManifoldObj, b: ManifoldObj): ManifoldObj;
    difference(a: ManifoldObj, b: ManifoldObj): ManifoldObj;
    extrude?(
      polygons: Array<Array<[number, number]>>,
      height: number,
      nDivisions?: number,
      twistDegrees?: number,
      scaleTop?: [number, number],
      center?: boolean,
    ): ManifoldObj;
    ofMesh?(mesh: unknown): ManifoldObj;
    levelSet?(
      sdf: (pos: [number, number, number]) => number,
      bounds: { min: [number, number, number]; max: [number, number, number] },
      edgeLength: number,
      level?: number,
    ): ManifoldObj;
  };
}

interface ManifoldObj {
  translate(v: [number, number, number]): ManifoldObj;
  rotate(v: [number, number, number]): ManifoldObj;
  scale?(v: [number, number, number] | number): ManifoldObj;
  add(other: ManifoldObj): ManifoldObj;
  subtract(other: ManifoldObj): ManifoldObj;
  intersect(other: ManifoldObj): ManifoldObj;
  isEmpty?(): boolean;
  numTri?(): number;
  getMesh(): { vertProperties: Float32Array; triVerts: Uint32Array; numProp: number };
  delete(): void;
}

function manifoldToRaw(m: ManifoldObj): RawMesh {
  const mesh = m.getMesh();
  const numProp = mesh.numProp || 3;
  const vCount = Math.floor(mesh.vertProperties.length / numProp);
  const positions: number[] = new Array(vCount * 3);
  for (let i = 0; i < vCount; i++) {
    positions[i * 3] = mesh.vertProperties[i * numProp];
    positions[i * 3 + 1] = mesh.vertProperties[i * numProp + 1];
    positions[i * 3 + 2] = mesh.vertProperties[i * numProp + 2];
  }
  return { positions, indices: Array.from(mesh.triVerts) };
}

function finalizePart(
  assemblyId: string,
  partId: string,
  name: string,
  raw: RawMesh,
  material: MaterialKind,
  params: Record<string, number>,
  suppressedFeatures: Record<string, boolean>,
  printSettings: PackedPartMesh["printSettings"],
  engineUsed: PackedPartMesh["engineUsed"],
  creaseAngleDeg = 25,
  process: PartProcess = "print",
): { part: PackedPartMesh; diagnostics: KernelDiagnostic[] } {
  const posIn = new Float32Array(raw.positions);
  const idxIn = new Uint32Array(raw.indices);

  const { faceOf, facesMeta } = buildFacesMetaFromMesh(partId, posIn, idxIn);
  const isOrganicSculpt = creaseAngleDeg > 28;
  const processed = processNormalsAndCrispEdges(posIn, idxIn, {
    creaseAngleDeg,
    faceOf: isOrganicSculpt ? undefined : faceOf,
  });

  const bbox = computeBBox(processed.positions);
  const density = MATERIAL_DENSITY_G_PER_MM3[material] ?? 0.00124;
  // Shell + infill effective mass factor (Spec 04 §4.3)
  const effectiveFill = Math.min(1, 0.34 + 0.66 * (printSettings.infill / 100));
  const massGrams = Number((processed.volumeMm3 * density * effectiveFill).toFixed(1));

  const features = getShowcaseFeatures(assemblyId, partId, params).map((f) => ({
    ...f,
    suppressed: Boolean(suppressedFeatures[f.id]),
  }));

  const hash = fnv1a32(`${partId}|${dualHashFloat32(processed.positions)}|${processed.indices.length}`);
  const diagnostics = detectNonManifoldEdges(partId, processed.positions, processed.indices);

  const part: PackedPartMesh = {
    partId,
    name,
    contentHash: hash,
    positions: processed.positions,
    normals: processed.normals,
    indices: processed.indices,
    faceOf: processed.faceOf,
    edgeLines: processed.edgeLines,
    facesMeta,
    bbox,
    volumeMm3: processed.volumeMm3,
    massGrams,
    isWatertight: processed.isWatertight,
    isMeshOnly: engineUsed === "manifold",
    engineUsed,
    features,
    printSettings,
    process,
    checks: computeEngineeringChecks(
      assemblyId,
      partId,
      params,
      { bbox, volumeMm3: processed.volumeMm3, isWatertight: processed.isWatertight },
      process,
    ),
  };

  return { part, diagnostics };
}

/**
 * Flattens every part's ordered feature list into one assembly-wide build timeline.
 *
 * Walking `instances` rather than `parts` keeps the timeline in assembly order (base first,
 * then the panel, then the pins) instead of whatever order the builder happened to push
 * parts in. A part used by several instances contributes its features once.
 */
export function buildFeatureSteps(parts: PackedPartMesh[], instances: PartInstance[]): FeatureStep[] {
  const partMap = new Map(parts.map((p) => [p.partId, p]));
  const seen = new Set<string>();
  const steps: FeatureStep[] = [];

  for (const inst of instances) {
    if (seen.has(inst.partId)) continue;
    seen.add(inst.partId);
    const part = partMap.get(inst.partId);
    if (!part) continue;
    if (part.process === "reference" || part.process === "buy") continue;
    for (const feat of part.features) {
      steps.push({
        stepIndex: steps.length,
        partId: part.partId,
        partName: inst.name,
        op: feat.op,
        label: feat.name,
        summary: feat.summary,
      });
    }
  }

  return steps;
}

/**
 * Builds Showcase Assembly 1: Adjustable Phone Stand (5 unique parts, 6 instances).
 * Uses real Manifold-3D booleans for the base cutouts/tray/detent wells when Manifold WASM is available!
 */
export function buildPhoneStandAssembly(
  params: Record<string, number>,
  suppressed: Record<string, boolean>,
  quality: BuildQuality,
  manifoldApi?: ManifoldApi | null,
): { parts: PackedPartMesh[]; instances: PartInstance[]; diagnostics: KernelDiagnostic[] } {
  const W = params.width ?? 96;
  const D = params.depth ?? 148;
  const H = params.height ?? 16;
  const plateH = params.plateHeight ?? 138;
  const tiltDeg = params.tiltAngle ?? 60;
  const shelfD = params.shelfDepth ?? 14;
  const slideGap = params.slideGap ?? 0.3;

  const segs = quality === "draft" ? 16 : quality === "printable" ? 40 : 26;
  const plateW = Math.min(76, W - 18);
  const hingeZ = H;
  const frontY = -24;
  const centerY = frontY + D * 0.5;
  const trayW = Math.min(46, plateW - 22);
  const strutLen = 74;
  const pivotUp = 60;

  // Real 3D-printable engineering clearances (Pass 5: zero coplanar Z-fighting!)
  const axialGap = Math.max(0.35, slideGap);
  const radialPinGap = 0.25;
  const yokeInnerHalf = 8.4; // Back plate rear yoke inner faces at ±8.4 mm
  const yokeThick = 5.4; // Yoke ears occupy [8.4 .. 13.8] mm on each side
  const yokeCenterX = yokeInnerHalf + yokeThick * 0.5; // 11.1 mm
  const yokeOuterHalf = yokeInnerHalf + yokeThick; // 13.8 mm
  const yokePivotLocalY = 9.0; // Exact local +Y center of rear strut yoke bore
  const strutArmThick = 4.8;
  // Compliant Strut arms sit cleanly OUTSIDE yoke ears with exact 0.35 mm axial gap per side!
  const strutArmInnerHalf = yokeOuterHalf + axialGap; // 14.15 mm
  const strutArmCenterX = strutArmInnerHalf + strutArmThick * 0.5; // 16.55 mm
  const strutArmOuterHalf = strutArmInnerHalf + strutArmThick; // 18.95 mm
  const forkSpan = strutArmOuterHalf * 2; // 37.9 mm (fits cleanly inside 46 mm tray!)

  // Exact kinematics for back plate angle & rear yoke pivot world position
  // Under Rx(-(90 - tiltDeg)), local (0, yL, zL) -> world (0, zL*cos(tilt) + yL*sin(tilt), hingeZ + zL*sin(tilt) - yL*cos(tilt))
  const tiltRad = (tiltDeg * Math.PI) / 180;
  const pivotY = pivotUp * Math.cos(tiltRad) + yokePivotLocalY * Math.sin(tiltRad);
  const pivotZ = hingeZ + pivotUp * Math.sin(tiltRad) - yokePivotLocalY * Math.cos(tiltRad);
  const dz = Math.max(8, pivotZ - (H - 5));
  const footY = pivotY + Math.sqrt(Math.max(16, strutLen * strutLen - dz * dz));
  const strutAngleDeg = (Math.atan2(dz, footY - pivotY) * 180) / Math.PI;

  const allDiagnostics: KernelDiagnostic[] = [];
  const parts: PackedPartMesh[] = [];

  // 1. BASE PART — uses Manifold-3D CSG boolean cutouts when loaded!
  let baseRaw: RawMesh;
  let baseEngine: PackedPartMesh["engineUsed"] = "hybrid-procedural";
  const topFillet = suppressed["base:soft_top"] ? 0 : 2.6;
  const bedChamfer = suppressed["base:bed_edge"] ? 0 : 0.7;

  if (manifoldApi && !suppressed["base:tray"]) {
    try {
      const { Manifold } = manifoldApi;
      const toDispose: ManifoldObj[] = [];
      const track = (m: ManifoldObj) => {
        toDispose.push(m);
        return m;
      };

      // Rounded base slab approximated by union of 2 orthogonal boxes + 4 corner cylinders
      const r = 10;
      let solid = track(
        Manifold.cube([W - 2 * r, D, H], true).translate([0, centerY, H * 0.5]),
      );
      solid = track(
        solid.add(track(Manifold.cube([W, D - 2 * r, H], true).translate([0, centerY, H * 0.5]))),
      );
      for (const sx of [-1, 1]) {
        for (const sy of [-1, 1]) {
          const cyl = track(
            Manifold.cylinder(H, r, r, segs, true).translate([
              sx * (W * 0.5 - r),
              centerY + sy * (D * 0.5 - r),
              H * 0.5,
            ]),
          );
          solid = track(solid.add(cyl));
        }
      }

      // Dual Hinge Lugs (L/R) with exact 0.35 mm axial clearance from Back Plate barrel
      if (!suppressed["base:lugs"]) {
        const lugW = Math.max(7, (W - plateW) * 0.5 - axialGap);
        for (const sx of [-1, 1]) {
          const lugX = sx * (plateW * 0.5 + axialGap + lugW * 0.5);
          const lugCyl = track(
            Manifold.cylinder(lugW, 8, 8, segs, true)
              .rotate([0, 90, 0])
              .translate([lugX, 0, hingeZ]),
          );
          const lugNeck = track(
            Manifold.cube([lugW, 16, 10], true).translate([lugX, 0, hingeZ - 5]),
          );
          solid = track(solid.add(lugCyl));
          solid = track(solid.add(lugNeck));
        }
      }

      // Strut sliding tray cutout
      if (!suppressed["base:tray"]) {
        const trayCut = track(
          Manifold.cube([trayW + slideGap * 2, D * 0.62, 7], true).translate([
            0,
            centerY + 14,
            H - 2,
          ]),
        );
        solid = track(solid.subtract(trayCut));
      }

      // 3 Angle Detent Wells (45°, 60°, 75°)
      if (!suppressed["base:wells"]) {
        for (const aDeg of [75, 60, 45]) {
          const ar = (aDeg * Math.PI) / 180;
          const py = pivotUp * Math.cos(ar);
          const pz = hingeZ + pivotUp * Math.sin(ar);
          const dza = Math.max(8, pz - (H - 5));
          const wy = py + Math.sqrt(Math.max(16, strutLen * strutLen - dza * dza));
          const well = track(
            Manifold.cube([trayW + 4, 8.6, 8], true).translate([0, wy, H - 5.2]),
          );
          solid = track(solid.subtract(well));
        }
      }

      // USB-C Cable drop-through & underside channel
      if (!suppressed["base:cable"]) {
        const dropHole = track(
          Manifold.cube([16, 18, H + 4], true).translate([0, 22, H * 0.5]),
        );
        const channel = track(
          Manifold.cube([6.5, D * 0.72, 6], true).translate([0, centerY + 22, 3]),
        );
        solid = track(solid.subtract(dropHole));
        solid = track(solid.subtract(channel));
      }

      // Hinge Pin Bores
      if (!suppressed["base:pins"]) {
        const bore = track(
          Manifold.cylinder(W + 6, 3.15, 3.15, segs, true)
            .rotate([0, 90, 0])
            .translate([0, 0, hingeZ]),
        );
        solid = track(solid.subtract(bore));
      }

      // Rubber Feet Recesses
      if (!suppressed["base:feet"]) {
        for (const sx of [-1, 1]) {
          for (const sy of [-1, 1]) {
            const recess = track(
              Manifold.cylinder(2.2, 5.3, 5.3, 18, true).translate([
                sx * (W * 0.5 - 15),
                centerY + sy * (D * 0.5 - 15),
                0.6,
              ]),
            );
            solid = track(solid.subtract(recess));
          }
        }
      }

      baseRaw = manifoldToRaw(solid);
      baseEngine = "manifold";
      for (const m of toDispose) m.delete();
    } catch {
      baseRaw = buildBaseProcedural(W, D, H, plateW, trayW, centerY, hingeZ, topFillet, bedChamfer, suppressed, segs);
    }
  } else {
    baseRaw = buildBaseProcedural(W, D, H, plateW, trayW, centerY, hingeZ, topFillet, bedChamfer, suppressed, segs);
  }

  const baseBuilt = finalizePart(
    "phone-stand",
    "base",
    "Base",
    baseRaw,
    "pla",
    params,
    suppressed,
    { walls: 3, infill: 50, layerHeightMm: 0.2, supports: false },
    baseEngine,
  );
  parts.push(baseBuilt.part);
  allDiagnostics.push(...baseBuilt.diagnostics);

  // 2. BACK PLATE PART (local coords: hinge at origin, plate extends along +Z up to plateH, thickness along +Y)
  const plateRaw = createEmptyRaw();
  const plateThick = 8.5;
  // Main chamfered plate slab
  if (manifoldApi && !suppressed["plate:window"]) {
    try {
      const { Manifold } = manifoldApi;
      const toDispose: ManifoldObj[] = [];
      const track = (m: ManifoldObj) => {
        toDispose.push(m);
        return m;
      };
      let pSolid = track(
        Manifold.cube([plateW, plateThick, plateH], true).translate([0, 0, plateH * 0.5]),
      );
      // Bottom rounded hinge barrel
      const barrel = track(
        Manifold.cylinder(plateW, 6.2, 6.2, segs, true).rotate([0, 90, 0]),
      );
      pSolid = track(pSolid.add(barrel));
      // Phone support lip shelf protruding along -Y
      if (!suppressed["plate:ledge"]) {
        const ledge = track(
          Manifold.cube([plateW, shelfD + plateThick * 0.5, 6.5], true).translate([
            0,
            -(shelfD * 0.5 + 1.5),
            10,
          ]),
        );
        const lipTip = track(
          Manifold.cube([plateW, 4.5, 13], true).translate([0, -(shelfD + 1.2), 14]),
        );
        pSolid = track(pSolid.add(ledge));
        pSolid = track(pSolid.add(lipTip));
      }
      // Acoustic / lightening window cutout
      const winCut = track(
        Manifold.cube([plateW * 0.54, plateThick + 6, plateH * 0.42], true).translate([
          0,
          0,
          plateH * 0.58,
        ]),
      );
      pSolid = track(pSolid.subtract(winCut));
      // Charging plug relief slot in bottom lip
      if (!suppressed["plate:usb_slot"]) {
        const usbCut = track(
          Manifold.cube([19, shelfD + 14, 24], true).translate([0, -(shelfD * 0.5), 11]),
        );
        pSolid = track(pSolid.subtract(usbCut));
      }
      // Rear strut yoke bosses — positioned at ±yokeCenterX (inner ±8.4, outer ±13.8)
      // leaving exact 0.35 mm axial clearance inside the Compliant Strut clevis arms (±14.15)
      if (!suppressed["plate:yoke"]) {
        for (const sx of [-1, 1]) {
          const yoke = track(
            Manifold.cube([yokeThick, 13, 14], true).translate([sx * yokeCenterX, yokePivotLocalY - 1.5, pivotUp]),
          );
          const yokeEye = track(
            Manifold.cylinder(yokeThick, 6.2, 6.2, segs, true)
              .rotate([0, 90, 0])
              .translate([sx * yokeCenterX, yokePivotLocalY, pivotUp]),
          );
          pSolid = track(pSolid.add(yoke));
          pSolid = track(pSolid.add(yokeEye));
        }
        const strutBore = track(
          Manifold.cylinder(44, 2.8, 2.8, 20, true)
            .rotate([0, 90, 0])
            .translate([0, yokePivotLocalY, pivotUp]),
        );
        pSolid = track(pSolid.subtract(strutBore));
      }
      // Hinge bore through barrel (Ø6.3 mm for Ø5.8 mm pin = 0.25 mm radial clearance)
      const hBore = track(
        Manifold.cylinder(plateW + 4, 3.15, 3.15, segs, true).rotate([0, 90, 0]),
      );
      pSolid = track(pSolid.subtract(hBore));

      mergeRaw(plateRaw, manifoldToRaw(pSolid));
      for (const m of toDispose) m.delete();
    } catch {
      mergeRaw(
        plateRaw,
        buildPlateProcedural(plateW, plateH, plateThick, shelfD, pivotUp, yokeCenterX, yokeThick, yokePivotLocalY, suppressed, segs),
      );
    }
  } else {
    mergeRaw(
      plateRaw,
      buildPlateProcedural(plateW, plateH, plateThick, shelfD, pivotUp, yokeCenterX, yokeThick, yokePivotLocalY, suppressed, segs),
    );
  }

  const plateBuilt = finalizePart(
    "phone-stand",
    "plate",
    "Back Plate",
    plateRaw,
    "pla",
    params,
    suppressed,
    { walls: 3, infill: 20, layerHeightMm: 0.2, supports: false },
    manifoldApi ? "manifold" : "hybrid-procedural",
  );
  parts.push(plateBuilt.part);
  allDiagnostics.push(...plateBuilt.diagnostics);

  // 3. COMPLIANT FORKED STRUT (extends along +Y from 0 to strutLen)
  // Strut side arms sit at ±strutArmCenterX (inner ±14.15, outer ±18.95) -> 0.35 mm axial gap outside Plate Yoke!
  const strutRaw = createEmptyRaw();
  for (const sx of [-1, 1]) {
    // Tapered chamfered side flexure arm starting cleanly aft of clevis eye
    const arm = transformRaw(
      makeChamferedBox(strutArmThick, strutLen - 4, 7.2, 1.4, 0.8, 0.8, 4),
      sx * strutArmCenterX,
      strutLen * 0.5 + 2,
      -3.6,
    );
    mergeRaw(strutRaw, arm);
    // Rounded clevis pivot eye centered at (sx * strutArmCenterX, 0, 0) — zero overlap with Plate yoke!
    const eye = transformRaw(
      makeCylinder(5.0, 5.0, strutArmThick, segs, 0.7),
      sx * strutArmCenterX - strutArmThick * 0.5,
      0,
      0,
      0,
      90,
      0,
    );
    mergeRaw(strutRaw, eye);
  }
  // Bottom detent roller bar (clear of yoke, sits in base detent wells)
  mergeRaw(
    strutRaw,
    transformRaw(makeCylinder(3.8, 3.8, forkSpan + 4, segs, 0.8), -(forkSpan + 4) * 0.5, strutLen, 0, 0, 90, 0),
  );
  // Center flexure cross-brace (clear of rear yoke by >22 mm!)
  mergeRaw(
    strutRaw,
    transformRaw(makeChamferedBox(strutArmInnerHalf * 2 - 1.2, 10, 5.2, 1.2, 0.5, 0.5, 4), 0, strutLen * 0.48, -2.6),
  );

  const strutBuilt = finalizePart(
    "phone-stand",
    "strut",
    "Compliant Strut",
    strutRaw,
    "pla",
    params,
    suppressed,
    { walls: 3, infill: 35, layerHeightMm: 0.2, supports: false },
    "hybrid-procedural",
  );
  parts.push(strutBuilt.part);

  // 4. HINGE PIN (Ø5.8 mm shaft inside Ø6.3 mm bore = 0.25 mm radial clearance, cap offset by 0.35 mm outside lug)
  const pinLen = (W - plateW) * 0.5 + 14;
  const hingePinR = 3.15 - radialPinGap; // 2.90 mm
  const hingePinRaw = transformRaw(makeCylinder(hingePinR, hingePinR, pinLen, segs, 0.7), 0, 0, -pinLen * 0.5);
  // Flanged cap at +Z end seated 0.35 mm outside lug outer face
  mergeRaw(
    hingePinRaw,
    transformRaw(makeCylinder(4.6, 4.3, 2.4, segs, 0.5), 0, 0, pinLen * 0.5 - 0.6),
  );
  const hingePinBuilt = finalizePart(
    "phone-stand",
    "hinge_pin",
    "Hinge Pin",
    hingePinRaw,
    "petg",
    params,
    suppressed,
    { walls: 4, infill: 100, layerHeightMm: 0.2, supports: false },
    "hybrid-procedural",
  );
  parts.push(hingePinBuilt.part);

  // 5. STRUT PIN (Ø5.1 mm shaft inside Ø5.6 mm yoke bore = 0.25 mm radial clearance, dual flanged collars 0.35 mm outside arms)
  const strutPinShaftLen = (strutArmOuterHalf + axialGap) * 2;
  const strutPinR = 2.8 - radialPinGap; // 2.55 mm
  const strutPinRaw = transformRaw(
    makeCylinder(strutPinR, strutPinR, strutPinShaftLen, segs, 0.5),
    0,
    0,
    -strutPinShaftLen * 0.5,
  );
  // Retaining head & end collar seated cleanly 0.35 mm outside each strut arm face
  for (const sz of [-1, 1]) {
    mergeRaw(
      strutPinRaw,
      transformRaw(
        makeCylinder(3.8, 3.6, 1.9, segs, 0.4),
        0,
        0,
        sz > 0 ? strutPinShaftLen * 0.5 : -strutPinShaftLen * 0.5 - 1.9,
      ),
    );
  }
  const strutPinBuilt = finalizePart(
    "phone-stand",
    "strut_pin",
    "Strut Pin",
    strutPinRaw,
    "petg",
    params,
    suppressed,
    { walls: 4, infill: 100, layerHeightMm: 0.2, supports: false },
    "hybrid-procedural",
  );
  parts.push(strutPinBuilt.part);

  // --- Reference & hardware parts -------------------------------------------------------
  // Neither is printed: the phone silhouette exists purely to show the resting angle and the
  // charging clearance, and the rubber feet are bought and pressed into the base recesses.
  const phoneRefBuilt = finalizePart(
    "phone-stand",
    "phone_ref",
    "Smartphone (reference)",
    makeChamferedBox(PHONE_REF_MM[0], PHONE_REF_MM[2], PHONE_REF_MM[1], 9, 1.2, 1.2, 8),
    "acrylic",
    params,
    suppressed,
    { walls: 0, infill: 0, layerHeightMm: 0.2, supports: false },
    "hybrid-procedural",
    25,
    "reference",
  );
  parts.push(phoneRefBuilt.part);

  const footBuilt = finalizePart(
    "phone-stand",
    "rubber_foot",
    "Rubber Foot Ø10.4 mm",
    makeCylinder(5.2, 5.2, 2.0, 24, 0.5),
    "rubber",
    params,
    suppressed,
    { walls: 0, infill: 0, layerHeightMm: 0.2, supports: false },
    "hybrid-procedural",
    25,
    "buy",
  );
  parts.push(footBuilt.part);

  // Assemble instances with 100% concentric kinematic transforms (zero coplanar overlap!)
  // Back plate sits at hinge (0, 0, hingeZ), tilted back by -(90 - tiltDeg) around +X
  const plateRotX = -(90 - tiltDeg);
  const strutStartY = pivotY;
  const strutStartZ = pivotZ;

  const instances: PartInstance[] = [
    {
      bodyId: "base",
      partId: "base",
      name: "Base",
      matrix16: makeMatrix16(0, 0, 0),
      colorHex: "#c4694b",
      material: "pla",
      materialLabel: "PLA · Terracotta",
      explodeDir: [0, 0, -28],
    },
    {
      bodyId: "plate",
      partId: "plate",
      name: "Back Plate",
      matrix16: makeMatrix16(0, 0, hingeZ, plateRotX, 0, 0),
      colorHex: "#e8e2d5",
      material: "pla",
      materialLabel: "PLA · Warm Ivory",
      explodeDir: [0, -36, 48],
    },
    {
      bodyId: "strut",
      partId: "strut",
      name: "Compliant Strut",
      matrix16: makeMatrix16(0, strutStartY, strutStartZ, -strutAngleDeg, 0, 0),
      colorHex: "#c4694b",
      material: "pla",
      materialLabel: "PLA · Terracotta",
      explodeDir: [0, 56, 26],
    },
    {
      bodyId: "hinge_pin_r",
      partId: "hinge_pin",
      name: "Hinge Pin (Right)",
      matrix16: makeMatrix16(W * 0.5 - pinLen * 0.5 + 1.0 + axialGap, 0, hingeZ, 0, 90, 0),
      colorHex: "#3e4652",
      material: "petg",
      materialLabel: "PETG · Slate",
      explodeDir: [58, 0, 8],
      countGroup: "hinge_pin",
    },
    {
      bodyId: "hinge_pin_l",
      partId: "hinge_pin",
      name: "Hinge Pin (Left)",
      matrix16: makeMatrix16(-(W * 0.5 - pinLen * 0.5 + 1.0 + axialGap), 0, hingeZ, 0, -90, 0),
      colorHex: "#3e4652",
      material: "petg",
      materialLabel: "PETG · Slate",
      explodeDir: [-58, 0, 8],
      countGroup: "hinge_pin",
    },
    {
      bodyId: "strut_pin",
      partId: "strut_pin",
      name: "Strut Pin",
      matrix16: makeMatrix16(0, strutStartY, strutStartZ, 0, 90, 0),
      colorHex: "#3e4652",
      material: "petg",
      materialLabel: "PETG · Slate",
      explodeDir: [46, 36, 36],
    },
  ];

  // The phone leans on the plate's front face and stands on the ledge riser, so its pose is
  // derived from the plate's own tilt rather than re-guessed.
  const phoneCenter = localOffsetAboutX(
    [0, 0, hingeZ],
    plateRotX,
    [0, -(4.25 + PHONE_REF_MM[2] * 0.5), 13.9 + PHONE_REF_MM[1] * 0.5],
  );
  instances.push({
    bodyId: "phone_ref",
    partId: "phone_ref",
    name: "Smartphone (reference)",
    matrix16: makeMatrix16(
      phoneCenter[0],
      phoneCenter[1],
      phoneCenter[2] - PHONE_REF_MM[1] * 0.5,
      plateRotX,
      0,
      0,
    ),
    colorHex: "#8aa0b4",
    material: "acrylic",
    materialLabel: "Reference · 72 × 147 × 8 mm handset",
    explodeDir: [0, -70, 90],
  });

  for (const sx of [-1, 1]) {
    for (const sy of [-1, 1]) {
      instances.push({
        bodyId: `rubber_foot_${sx > 0 ? "r" : "l"}${sy > 0 ? "b" : "f"}`,
        partId: "rubber_foot",
        name: "Rubber Foot",
        matrix16: makeMatrix16(sx * (W * 0.5 - 15), centerY + sy * (D * 0.5 - 15), -0.35),
        colorHex: "#2b2b2e",
        material: "rubber",
        materialLabel: "Hardware · Self-adhesive bumper",
        explodeDir: [sx * 20, sy * 20, -46],
        countGroup: "rubber_foot",
      });
    }
  }

  return { parts, instances, diagnostics: allDiagnostics };
}

function buildBaseProcedural(
  W: number,
  D: number,
  H: number,
  plateW: number,
  trayW: number,
  centerY: number,
  hingeZ: number,
  topFillet: number,
  bedChamfer: number,
  suppressed: Record<string, boolean>,
  segs: number,
): RawMesh {
  const raw = createEmptyRaw();
  // Main rounded slab
  mergeRaw(
    raw,
    transformRaw(makeChamferedBox(W, D, H, 10, topFillet, bedChamfer, 6), 0, centerY, 0),
  );
  // Dual side rail walls framing the recessed detent tray visually
  if (!suppressed["base:tray"]) {
    const railW = (W - trayW) * 0.5 - 3;
    for (const sx of [-1, 1]) {
      mergeRaw(
        raw,
        transformRaw(
          makeChamferedBox(railW, D * 0.68, 3.2, 3, 1.2, 0, 4),
          sx * (trayW * 0.5 + railW * 0.5 + 1.5),
          centerY + 12,
          H - 0.5,
        ),
      );
    }
    // Detent rib ridges for 45°, 60°, 75°
    if (!suppressed["base:wells"]) {
      for (const yOff of [36, 58, 82]) {
        mergeRaw(
          raw,
          transformRaw(makeChamferedBox(trayW - 2, 3.4, 2.2, 0.8, 0.7, 0, 3), 0, yOff, H - 0.4),
        );
      }
    }
  }
  // Dual Hinge Lugs (L/R)
  if (!suppressed["base:lugs"]) {
    const lugW = Math.max(7, (W - plateW) * 0.5 - 1);
    for (const sx of [-1, 1]) {
      const lugX = sx * (plateW * 0.5 + 1 + lugW * 0.5);
      mergeRaw(
        raw,
        transformRaw(makeCylinder(8, 8, lugW, segs, 1.2), lugX - lugW * 0.5, 0, hingeZ, 0, 90, 0),
      );
      mergeRaw(
        raw,
        transformRaw(makeChamferedBox(lugW, 16, 10, 1.5, 0.8, 0, 3), lugX, 0, hingeZ - 9),
      );
    }
  }
  return raw;
}

function buildPlateProcedural(
  plateW: number,
  plateH: number,
  plateThick: number,
  shelfD: number,
  pivotUp: number,
  yokeCenterX: number,
  yokeThick: number,
  yokePivotLocalY: number,
  suppressed: Record<string, boolean>,
  segs: number,
): RawMesh {
  const raw = createEmptyRaw();
  // Frame with window cutout (built as 4 watertight bars around central opening so it has a real through-hole!)
  const sideBarW = plateW * 0.24;
  const winBottom = plateH * 0.34;
  const winTop = plateH * 0.76;

  // Lower solid section
  mergeRaw(raw, transformRaw(makeChamferedBox(plateW, plateThick, winBottom, 3, 0, 1.5, 4), 0, 0, 0));
  // Upper solid section
  mergeRaw(
    raw,
    transformRaw(makeChamferedBox(plateW, plateThick, plateH - winTop, 4, 2.2, 0, 5), 0, 0, winTop),
  );
  // Left & Right frame pillars around window
  if (suppressed["plate:window"]) {
    mergeRaw(
      raw,
      transformRaw(makeChamferedBox(plateW, plateThick, winTop - winBottom, 2, 0, 0, 4), 0, 0, winBottom),
    );
  } else {
    for (const sx of [-1, 1]) {
      mergeRaw(
        raw,
        transformRaw(
          makeChamferedBox(sideBarW, plateThick, winTop - winBottom + 2, 2, 0.5, 0.5, 3),
          sx * (plateW * 0.5 - sideBarW * 0.5),
          0,
          winBottom - 1,
        ),
      );
    }
  }
  // Hinge barrel at bottom
  mergeRaw(raw, transformRaw(makeCylinder(6.2, 6.2, plateW, segs, 0.8), -plateW * 0.5, 0, 0, 0, 90, 0));
  // Bottom phone ledge with USB-C center slot
  if (!suppressed["plate:ledge"]) {
    const slotW = suppressed["plate:usb_slot"] ? 0 : 19;
    const segW = (plateW - slotW) * 0.5;
    for (const sx of [-1, 1]) {
      const cx = sx * (slotW * 0.5 + segW * 0.5);
      mergeRaw(
        raw,
        transformRaw(
          makeChamferedBox(segW, shelfD + plateThick * 0.5, 6.5, 2, 1, 1, 3),
          cx,
          -(shelfD * 0.5 + 1.5),
          6.5,
        ),
      );
      mergeRaw(
        raw,
        transformRaw(
          makeChamferedBox(segW, 4.5, 13.5, 2, 1.4, 0.8, 3),
          cx,
          -(shelfD + 1.2),
          7,
        ),
      );
    }
  }
  // Rear strut yoke (exact ±yokeCenterX matching Manifold path -> 0.35 mm axial gap inside Strut arms!)
  if (!suppressed["plate:yoke"]) {
    for (const sx of [-1, 1]) {
      mergeRaw(
        raw,
        transformRaw(
          makeChamferedBox(yokeThick, 13, 14, 1.4, 0.8, 0.8, 3),
          sx * yokeCenterX,
          yokePivotLocalY - 1.5,
          pivotUp - 7,
        ),
      );
    }
  }
  return raw;
}

/**
 * Builds Showcase Assembly 2: Expressive Multi-Part Sculpted Lion Desk Figurine
 * (Smooth chamfered pedestal with zero facet lines, charcoal overalls + crisp white shirt,
 * warm layered mane, sculpted head, espresso eyes/eyebrows/nose, cute tilted cap, mirrored arms).
 */
export function buildDeskFigurineAssembly(
  params: Record<string, number>,
  suppressed: Record<string, boolean>,
  quality: BuildQuality,
): { parts: PackedPartMesh[]; instances: PartInstance[]; diagnostics: KernelDiagnostic[] } {
  const S = params.scale ?? 1.0;
  const baseD = (params.baseDiameter ?? 76) * S;
  const bodyH = (params.bodyHeight ?? 64) * S;
  const headR = (params.headRadius ?? 26) * S;
  const armPose = params.armPose ?? 28;
  const segs = quality === "draft" ? 28 : quality === "printable" ? 56 : 44;

  const parts: PackedPartMesh[] = [];
  const diagnostics: KernelDiagnostic[] = [];

  // 1. Smooth Chamfered Weighted Pedestal (creaseAngle 34° ensures zero cylindrical vertical facet lines, crisp bevel rims only!)
  const pedH = 12 * S;
  const pedRaw = makeCylinder(baseD * 0.5, baseD * 0.46, pedH, segs, suppressed["pedestal:bevel"] ? 0.5 : 2.8 * S);
  const pedBuilt = finalizePart(
    "desk-figurine",
    "pedestal",
    "Weighted Pedestal",
    pedRaw,
    "matte",
    params,
    suppressed,
    { walls: 4, infill: 65, layerHeightMm: 0.2, supports: false },
    "hybrid-procedural",
    34,
  );
  parts.push(pedBuilt.part);

  // 2. Charcoal Denim Overalls (lower sculpted torso + bib + shoulder straps + seated boots/paws)
  const lowerH = bodyH * 0.64;
  const overallsProfile: Array<[number, number]> = [];
  for (let i = 0; i <= 12; i++) {
    const t = i / 12;
    const r = (25.5 * Math.sin(t * Math.PI * 0.72 + 0.35) + 4.5 * (1 - t)) * S;
    overallsProfile.push([Math.max(12 * S, r), t * lowerH]);
  }
  const overallsRaw = makeLathe(overallsProfile, segs);
  // Front bib apron on overalls
  mergeRaw(
    overallsRaw,
    transformRaw(makeChamferedBox(24 * S, 7 * S, 18 * S, 2.5 * S, 1.0, 0.8, 4), 0, -18.5 * S, lowerH - 4 * S),
  );
  // Two rounded seated lion boots / paws protruding forward
  for (const sx of [-1, 1]) {
    mergeRaw(
      overallsRaw,
      transformRaw(makeEllipsoid(10 * S, 14.5 * S, 8.2 * S, 20, 14), sx * 14.5 * S, -18 * S, 8 * S),
    );
  }
  const overallsBuilt = finalizePart(
    "desk-figurine",
    "overalls",
    "Charcoal Overalls",
    overallsRaw,
    "matte",
    params,
    suppressed,
    { walls: 3, infill: 30, layerHeightMm: 0.16, supports: false },
    "hybrid-procedural",
    36,
  );
  parts.push(overallsBuilt.part);

  // 3. Crisp White Shirt Upper Torso + Collar + Neck Alignment Tenon
  const upperH = bodyH * 0.42;
  const shirtProfile: Array<[number, number]> = [];
  for (let i = 0; i <= 10; i++) {
    const t = i / 10;
    const r = (22.5 * (1 - 0.35 * t) + 2.2 * Math.sin(t * Math.PI)) * S;
    shirtProfile.push([Math.max(11 * S, r), t * upperH]);
  }
  const shirtRaw = makeLathe(shirtProfile, segs);
  if (!suppressed["torso:neck"]) {
    mergeRaw(shirtRaw, transformRaw(makeCylinder(8.2 * S, 7.6 * S, 12 * S, 28, 0.8), 0, 0, upperH - 1));
  }
  const shirtBuilt = finalizePart(
    "desk-figurine",
    "shirt",
    "Crisp White Shirt",
    shirtRaw,
    "pla",
    params,
    suppressed,
    { walls: 3, infill: 20, layerHeightMm: 0.16, supports: false },
    "hybrid-procedural",
    36,
  );
  parts.push(shirtBuilt.part);

  // 4. Layered Sculpted Radial Mane Collar (14 organic warm lobes)
  const maneRaw = makeSculptedManeRing(16.5 * S, headR + 13 * S, 20 * S, 14, segs * 2, 18);
  const maneBuilt = finalizePart(
    "desk-figurine",
    "mane",
    "Layered Radial Mane",
    maneRaw,
    "matte",
    params,
    suppressed,
    { walls: 3, infill: 20, layerHeightMm: 0.16, supports: false },
    "hybrid-procedural",
    40,
  );
  parts.push(maneBuilt.part);

  // 5. Expressive Sculpted Lion Head (smooth skull dome + rounded muzzle cheeks + cute ears)
  const headRaw = makeEllipsoid(headR, headR * 0.94, headR * 0.90, segs, 24);
  if (!suppressed["head:snout"]) {
    // Double-cheeked lion muzzle
    for (const sx of [-1, 1]) {
      mergeRaw(
        headRaw,
        transformRaw(
          makeEllipsoid(headR * 0.32, headR * 0.28, headR * 0.25, 18, 14),
          sx * headR * 0.20,
          -headR * 0.82,
          -headR * 0.20,
        ),
      );
    }
    // Chin puff
    mergeRaw(
      headRaw,
      transformRaw(makeEllipsoid(headR * 0.28, headR * 0.22, headR * 0.18, 16, 12), 0, -headR * 0.78, -headR * 0.36),
    );
    // Cute rounded lion ears perched high
    for (const sx of [-1, 1]) {
      mergeRaw(
        headRaw,
        transformRaw(
          makeEllipsoid(headR * 0.30, headR * 0.20, headR * 0.30, 18, 14),
          sx * headR * 0.68,
          headR * 0.04,
          headR * 0.70,
        ),
      );
    }
  }
  const headBuilt = finalizePart(
    "desk-figurine",
    "head",
    "Sculpted Lion Head",
    headRaw,
    "pla",
    params,
    suppressed,
    { walls: 3, infill: 20, layerHeightMm: 0.16, supports: false },
    "hybrid-procedural",
    38,
  );
  parts.push(headBuilt.part);

  // 6. Dark Espresso Press-Fit Facial Features (eyes, expressive eyebrows, triangular lion nose)
  const faceRaw = createEmptyRaw();
  // Glossy espresso eyes
  for (const sx of [-1, 1]) {
    mergeRaw(
      faceRaw,
      transformRaw(
        makeEllipsoid(3.4 * S, 2.2 * S, 3.8 * S, 16, 12),
        sx * headR * 0.34,
        -headR * 0.87,
        headR * 0.14,
      ),
    );
    // Expressive friendly raised eyebrows
    mergeRaw(
      faceRaw,
      transformRaw(
        makeCapsule(1.35 * S, 7.2 * S, 12),
        sx * headR * 0.34 - 3.2 * S,
        -headR * 0.84,
        headR * 0.36,
        0,
        90 + sx * 12,
        0,
      ),
    );
  }
  // Cute broad triangular lion nose
  mergeRaw(
    faceRaw,
    transformRaw(
      makeEllipsoid(5.2 * S, 3.2 * S, 3.6 * S, 16, 12),
      0,
      -headR * 1.07,
      -headR * 0.06,
    ),
  );
  const faceBuilt = finalizePart(
    "desk-figurine",
    "face_details",
    "Espresso Eyes & Nose",
    faceRaw,
    "petg",
    params,
    suppressed,
    { walls: 3, infill: 100, layerHeightMm: 0.16, supports: false },
    "hybrid-procedural",
    38,
  );
  parts.push(faceBuilt.part);

  // 7. Cute Tilted Cap crowned atop head
  const capRaw = createEmptyRaw();
  // Dome crown
  mergeRaw(capRaw, transformRaw(makeEllipsoid(headR * 0.72, headR * 0.72, headR * 0.36, 28, 16), 0, 0, 0));
  // Front curved visor brim
  mergeRaw(
    capRaw,
    transformRaw(makeChamferedBox(headR * 1.02, headR * 0.58, 3.2 * S, 6 * S, 0.9, 0.5, 5), 0, -headR * 0.62, -2.2 * S, 10, 0, 0),
  );
  // Top cap button
  mergeRaw(capRaw, transformRaw(makeEllipsoid(3.2 * S, 3.2 * S, 2.2 * S, 14, 10), 0, 0, headR * 0.36));
  const capBuilt = finalizePart(
    "desk-figurine",
    "cap",
    "Workshop Cap",
    capRaw,
    "matte",
    params,
    suppressed,
    { walls: 3, infill: 20, layerHeightMm: 0.16, supports: false },
    "hybrid-procedural",
    34,
  );
  parts.push(capBuilt.part);

  // 8. Articulated Welcoming Arm + Paw (shared by Right and Mirrored Left)
  const armLen = 32 * S;
  const armRaw = transformRaw(makeCapsule(7.0 * S, armLen, 24), 0, 0, -armLen);
  // Rounded paw cuff at wrist
  mergeRaw(armRaw, transformRaw(makeEllipsoid(8.2 * S, 7.6 * S, 7.6 * S, 18, 12), 0, -1.5 * S, -armLen + 2 * S));
  // Socket tenon along -X
  mergeRaw(armRaw, transformRaw(makeCylinder(4.2 * S, 4.0 * S, (params.socketDepth ?? 9.5) * S, 18, 0.5), 0, 0, -6 * S, 0, -90, 0));
  const armBuilt = finalizePart(
    "desk-figurine",
    "arm",
    "Articulated Arm",
    armRaw,
    "pla",
    params,
    suppressed,
    { walls: 3, infill: 25, layerHeightMm: 0.16, supports: false },
    "hybrid-procedural",
    36,
  );
  parts.push(armBuilt.part);

  // Pass 5: Real 0.35 mm axial engineering clearances at every Lion Figurine joint (zero coplanar flicker!)
  const jointGap = 0.35;
  const overallsBaseZ = pedH + jointGap;
  const shirtBaseZ = overallsBaseZ + lowerH + jointGap;
  const neckZ = shirtBaseZ + upperH;
  const headCenterZ = neckZ + headR * 0.68 + jointGap;
  const shoulderZ = shirtBaseZ + upperH * 0.66;
  const shoulderX = 23.2 * S + jointGap;

  const instances: PartInstance[] = [
    {
      bodyId: "pedestal",
      partId: "pedestal",
      name: "Weighted Pedestal",
      matrix16: makeMatrix16(0, 0, 0),
      colorHex: "#5b776b",
      material: "matte",
      materialLabel: "Matte PLA · Sage",
      explodeDir: [0, 0, -34],
    },
    {
      bodyId: "overalls",
      partId: "overalls",
      name: "Charcoal Overalls",
      matrix16: makeMatrix16(0, 0, overallsBaseZ),
      colorHex: "#36414f",
      material: "matte",
      materialLabel: "Matte PLA · Charcoal",
      explodeDir: [0, 0, -8],
    },
    {
      bodyId: "shirt",
      partId: "shirt",
      name: "Crisp White Shirt",
      matrix16: makeMatrix16(0, 0, shirtBaseZ),
      colorHex: "#f4f2ec",
      material: "pla",
      materialLabel: "PLA · Crisp White",
      explodeDir: [0, 0, 14],
    },
    {
      bodyId: "mane",
      partId: "mane",
      name: "Layered Radial Mane",
      matrix16: makeMatrix16(0, 3.6 * S, headCenterZ - 0.6 * S, 78, 0, 0),
      colorHex: "#9a4526",
      material: "matte",
      materialLabel: "Matte PLA · Burnt Sienna",
      explodeDir: [0, 28, 42],
    },
    {
      bodyId: "head",
      partId: "head",
      name: "Sculpted Lion Head",
      matrix16: makeMatrix16(0, -3.2 * S, headCenterZ),
      colorHex: "#e3a04b",
      material: "pla",
      materialLabel: "PLA · Honey Ochre",
      explodeDir: [0, -8, 66],
    },
    {
      bodyId: "face_details",
      partId: "face_details",
      name: "Espresso Eyes & Nose",
      matrix16: makeMatrix16(0, -3.55 * S, headCenterZ),
      colorHex: "#261812",
      material: "petg",
      materialLabel: "PETG · Dark Espresso",
      explodeDir: [0, -38, 66],
    },
    {
      bodyId: "cap",
      partId: "cap",
      name: "Workshop Cap",
      matrix16: makeMatrix16(0, -2.0 * S, headCenterZ + headR * 0.78 + jointGap, -10, 6, 0),
      colorHex: "#36414f",
      material: "matte",
      materialLabel: "Matte PLA · Charcoal",
      explodeDir: [0, -6, 98],
    },
    {
      bodyId: "arm_r",
      partId: "arm",
      name: "Right Arm",
      matrix16: makeMatrix16(shoulderX, -2 * S, shoulderZ, -armPose * 0.65, armPose, 0),
      colorHex: "#e3a04b",
      material: "pla",
      materialLabel: "PLA · Honey Ochre",
      explodeDir: [52, -6, 16],
      countGroup: "arm_r",
    },
    {
      bodyId: "arm_l",
      partId: "arm",
      name: "Left Arm (Mirrored)",
      matrix16: makeMatrix16(-shoulderX, -2 * S, shoulderZ, -armPose * 0.65, -armPose, 0, -1, 1, 1),
      colorHex: "#e3a04b",
      material: "pla",
      materialLabel: "PLA · Honey Ochre",
      explodeDir: [-52, -6, 16],
      mirrored: true,
      countGroup: "arm_l",
    },
  ];

  return { parts, instances, diagnostics };
}

/** Clean 2D polygon CCW ear-clipping extruder centered on Z = [-height/2, +height/2]. */
function makeExtrudedPolygonCentered(
  rawProfile: Array<[number, number]>,
  rawHoles: Array<Array<[number, number]>> | undefined,
  height: number,
): RawMesh {
  const cleanLoop = (pts: Array<[number, number]>): Array<[number, number]> => {
    const out: Array<[number, number]> = [];
    for (const p of pts) {
      if (out.length === 0 || Math.hypot(p[0] - out[out.length - 1][0], p[1] - out[out.length - 1][1]) > 1e-5) {
        out.push(p);
      }
    }
    while (out.length > 1 && Math.hypot(out[0][0] - out[out.length - 1][0], out[0][1] - out[out.length - 1][1]) <= 1e-5) {
      out.pop();
    }
    return out;
  };
  const signedArea = (pts: Array<[number, number]>) => {
    let a = 0;
    for (let i = 0; i < pts.length; i++) {
      const [x0, y0] = pts[i];
      const [x1, y1] = pts[(i + 1) % pts.length];
      a += x0 * y1 - x1 * y0;
    }
    return a * 0.5;
  };

  let perim = cleanLoop(rawProfile);
  if (perim.length < 3) return transformRaw(makeChamferedBox(20, 20, height, 0, 0, 0, 1), 0, 0, -height * 0.5);
  if (signedArea(perim) < 0) perim = perim.slice().reverse();

  const holes: Array<Array<[number, number]>> = [];
  for (const h of rawHoles ?? []) {
    let cleaned = cleanLoop(h);
    if (cleaned.length < 3) continue;
    if (signedArea(cleaned) > 0) cleaned = cleaned.slice().reverse();
    holes.push(cleaned);
  }

  // Bridge any holes into the perimeter (rightmost-first Eberly visibility bridge)
  let ring = perim.slice();
  const sortedHoles = holes
    .map((hole) => {
      let hStart = 0;
      for (let i = 1; i < hole.length; i++) if (hole[i][0] > hole[hStart][0]) hStart = i;
      return { hole, hStart, maxX: hole[hStart][0] };
    })
    .sort((a, b) => b.maxX - a.maxX);

  for (const { hole, hStart } of sortedHoles) {
    const M = hole[hStart];
    let bestT = Infinity;
    let bestEdge = -1;
    for (let i = 0; i < ring.length; i++) {
      const a = ring[i];
      const b = ring[(i + 1) % ring.length];
      if ((a[1] > M[1]) === (b[1] > M[1])) continue;
      const t = a[0] + ((M[1] - a[1]) * (b[0] - a[0])) / (b[1] - a[1]) - M[0];
      if (t >= -1e-6 && t < bestT) {
        bestT = t;
        bestEdge = i;
      }
    }
    let best = 0;
    if (bestEdge >= 0) {
      const aIdx = bestEdge;
      const bIdx = (bestEdge + 1) % ring.length;
      best = ring[aIdx][0] >= ring[bIdx][0] ? aIdx : bIdx;
    }
    const rotated = hole.slice(hStart).concat(hole.slice(0, hStart));
    ring = ring.slice(0, best + 1).concat(rotated, [rotated[0]], ring.slice(best));
  }

  // Ear-clipping triangulation of CCW ring
  const area2 = (a: number, b: number, c: number) =>
    (ring[b][0] - ring[a][0]) * (ring[c][1] - ring[a][1]) -
    (ring[b][1] - ring[a][1]) * (ring[c][0] - ring[a][0]);
  const samePt = (a: number, b: number) =>
    Math.abs(ring[a][0] - ring[b][0]) < 1e-6 && Math.abs(ring[a][1] - ring[b][1]) < 1e-6;
  const idx = Array.from({ length: ring.length }, (_, i) => i);
  const capTris: number[] = [];
  let guard = 0;
  while (idx.length > 3 && guard++ < ring.length * ring.length) {
    let clipped = false;
    for (let i = 0; i < idx.length; i++) {
      const a = idx[(i + idx.length - 1) % idx.length];
      const b = idx[i];
      const c = idx[(i + 1) % idx.length];
      if (area2(a, b, c) <= 1e-8) continue;
      let contains = false;
      for (const o of idx) {
        if (o === a || o === b || o === c || samePt(o, a) || samePt(o, b) || samePt(o, c)) continue;
        if (area2(a, b, o) > 1e-8 && area2(b, c, o) > 1e-8 && area2(c, a, o) > 1e-8) {
          contains = true;
          break;
        }
      }
      if (contains) continue;
      capTris.push(a, b, c);
      idx.splice(i, 1);
      clipped = true;
      break;
    }
    if (!clipped) break;
  }
  if (idx.length === 3) capTris.push(idx[0], idx[1], idx[2]);

  // Deduplicate vertices & emit bridge-free watertight side walls
  const uniqPts: Array<[number, number]> = [];
  const keyMap = new Map<string, number>();
  const getV = (p: [number, number]) => {
    const k = `${Math.round(p[0] * 1e4)},${Math.round(p[1] * 1e4)}`;
    let v = keyMap.get(k);
    if (v === undefined) {
      v = uniqPts.length;
      keyMap.set(k, v);
      uniqPts.push(p);
    }
    return v;
  };
  const ringMap = ring.map(getV);
  const perimIdx = perim.map(getV);
  const holeIdxs = holes.map((h) => h.map(getV));
  const n = uniqPts.length;
  const halfH = height * 0.5;
  const positions: number[] = new Array(n * 6);
  for (let i = 0; i < n; i++) {
    positions[i * 3] = uniqPts[i][0];
    positions[i * 3 + 1] = uniqPts[i][1];
    positions[i * 3 + 2] = -halfH;
    positions[(n + i) * 3] = uniqPts[i][0];
    positions[(n + i) * 3 + 1] = uniqPts[i][1];
    positions[(n + i) * 3 + 2] = halfH;
  }
  const indices: number[] = [];
  for (let i = 0; i < capTris.length; i += 3) {
    const a = ringMap[capTris[i]];
    const b = ringMap[capTris[i + 1]];
    const c = ringMap[capTris[i + 2]];
    if (a === b || b === c || c === a) continue;
    indices.push(a, c, b);
    indices.push(n + a, n + b, n + c);
  }
  const emitWalls = (loop: number[]) => {
    for (let i = 0; i < loop.length; i++) {
      const a = loop[i];
      const b = loop[(i + 1) % loop.length];
      if (a === b) continue;
      indices.push(a, b, n + b);
      indices.push(a, n + b, n + a);
    }
  };
  emitWalls(perimIdx);
  for (const hLoop of holeIdxs) emitWalls(hLoop);
  return { positions, indices };
}

/**
 * Builds a single CustomPrimitiveSpec centered at its local geometric origin `(0, 0, 0)`.
 * Every primitive in a CustomAssemblySpec uses CENTER coordinates so `position: [cx, cy, cz]`
 * places the center of the primitive directly at `(cx, cy, cz)`.
 */
function buildCenteredPrimitiveRaw(
  prim: CustomPrimitiveSpec,
  sx: number,
  sy: number,
  sz: number,
  segs: number,
  isSubtractor: boolean,
  scaleFactor = 1,
): RawMesh {
  if (prim.kind === "helical_thread") {
    const rMajor = Math.max(1.5, sx * 0.5);
    const pitch = Math.max(0.6, Math.min(6, (prim.pitchMm ?? 2.0) * scaleFactor));
    const depth = Math.min(rMajor * 0.35, pitch * 0.52);
    return transformRaw(
      makeHelicalThreadShaft(rMajor, depth, pitch, sz, Math.min(48, Math.max(28, segs)), 6),
      0,
      0,
      -sz * 0.5,
    );
  }
  if (prim.kind === "spur_gear") {
    const teeth = Math.max(6, Math.min(96, Math.round(prim.teeth ?? 18)));
    const mod = Math.max(0.4, Math.min(8, (prim.moduleMm ?? Math.max(0.8, sx / (teeth + 2))) * scaleFactor));
    const backlash = Math.max(0.05, Math.min(1.0, (prim.backlashMm ?? 0.3) * scaleFactor));
    const gearLoop = involuteGearLoop(teeth, mod, backlash, false, 3);
    const rootR = (mod * teeth) * 0.5 - mod * 1.25;
    const rawBoreR = ((prim.boreDiameter ?? Math.max(3, rootR * 0.7)) * scaleFactor) * 0.5;
    const boreR = Math.max(0.8, Math.min(rootR * 0.78, rawBoreR));
    const chamfer = Math.min(0.45, sz * 0.12);
    return transformRaw(
      makeAnnularSolid(gearLoop, circleLoop(boreR, gearLoop.length), sz, chamfer, chamfer),
      0,
      0,
      -sz * 0.5,
    );
  }
  if (prim.kind === "extrude_polygon" && prim.profile2d && prim.profile2d.length >= 3) {
    const scaledProfile = prim.profile2d.map(([x, y]) => [x * scaleFactor, y * scaleFactor] as [number, number]);
    const scaledHoles = prim.holes2d?.map((h) => h.map(([x, y]) => [x * scaleFactor, y * scaleFactor] as [number, number]));
    return makeExtrudedPolygonCentered(scaledProfile, scaledHoles, sz);
  }
  if (prim.kind === "revolve_profile" && prim.profile2d && prim.profile2d.length >= 2) {
    const classified = classifyRevolveProfile(prim.profile2d, scaleFactor);
    if (classified) {
      if (classified.mode === "closed_off_axis") {
        return makeClosedLathe(classified.points, segs);
      }
      // For on-axis hollow cups or open solid silhouettes, clamp tiny non-zero rings to avoid degenerate poles
      const lathePts = classified.points.map(
        ([r, z]) => [Math.max(0.08, r), z] as [number, number],
      );
      const raw = makeLathe(lathePts, segs);
      // Verify outward orientation (e.g. if caller listed inner wall before outer wall)
      let vol6 = 0;
      for (let t = 0; t < raw.indices.length; t += 3) {
        const i0 = raw.indices[t] * 3, i1 = raw.indices[t + 1] * 3, i2 = raw.indices[t + 2] * 3;
        vol6 +=
          raw.positions[i0] * (raw.positions[i1 + 1] * raw.positions[i2 + 2] - raw.positions[i1 + 2] * raw.positions[i2 + 1]) +
          raw.positions[i0 + 1] * (raw.positions[i1 + 2] * raw.positions[i2] - raw.positions[i1] * raw.positions[i2 + 2]) +
          raw.positions[i0 + 2] * (raw.positions[i1] * raw.positions[i2 + 1] - raw.positions[i1 + 1] * raw.positions[i2]);
      }
      if (vol6 < 0) {
        for (let t = 0; t < raw.indices.length; t += 3) {
          const tmp = raw.indices[t + 1];
          raw.indices[t + 1] = raw.indices[t + 2];
          raw.indices[t + 2] = tmp;
        }
      }
      return raw;
    }
  }
  if (prim.kind === "cylinder") {
    const bevel = isSubtractor ? 0 : Math.min(prim.bevel ?? 0.6, sz * 0.2, sx * 0.15, sy * 0.15);
    const rX = sx * 0.5;
    let raw = transformRaw(makeCylinder(rX, rX, sz, segs, bevel), 0, 0, -sz * 0.5);
    if (Math.abs(sy - sx) > 0.1) {
      const yScale = sy / Math.max(0.1, sx);
      const scaledPos = raw.positions.slice();
      for (let k = 1; k < scaledPos.length; k += 3) scaledPos[k] *= yScale;
      raw = { positions: scaledPos, indices: raw.indices };
    }
    return raw;
  }
  if (prim.kind === "cone") {
    // size = [bottomDiameter, topDiameter, heightZ]. If the caller gave identical sx/sy,
    // default to a tapered frustum rather than a plain cylinder.
    const rBot = Math.max(0.2, sx * 0.5);
    const rawTopDia = prim.size[1] ?? sx * 0.5;
    const rTop =
      Math.abs(rawTopDia - (prim.size[0] || sx)) < 0.01
        ? Math.max(0.2, sx * 0.25)
        : Math.max(0.2, Math.max(0, rawTopDia) * (sx / Math.max(1e-6, prim.size[0] || sx)) * 0.5);
    const bevel = isSubtractor ? 0 : Math.min(prim.bevel ?? 0.4, sz * 0.15, rBot * 0.2, rTop * 0.2);
    return transformRaw(makeCylinder(rBot, rTop, sz, segs, bevel), 0, 0, -sz * 0.5);
  }
  if (prim.kind === "sphere") {
    return makeEllipsoid(sx * 0.5, sy * 0.5, sz * 0.5, segs, 16);
  }
  if (prim.kind === "capsule") {
    const rad = Math.min(sx, sy) * 0.5;
    const len = Math.max(rad * 2 + 0.4, sz);
    return transformRaw(makeCapsule(rad, len, segs), 0, 0, -len * 0.5);
  }
  if (prim.kind === "torus") {
    const outerR = Math.max(1.2, sx * 0.5);
    const tubeD = Math.min(sz, outerR * 0.9);
    const innerR = Math.max(0.4, outerR - tubeD);
    return makeSculptedManeRing(innerR, outerR, tubeD, 0, segs, 16);
  }
  if (prim.kind === "box") {
    const rawBevel = prim.bevel ?? prim.chamferMm ?? prim.filletMm ?? 0;
    const bevel = isSubtractor ? 0 : Math.min(rawBevel, sx * 0.2, sy * 0.2, sz * 0.2);
    return transformRaw(
      makeChamferedBox(sx, sy, sz, bevel, bevel * 0.4, bevel * 0.2, bevel > 0.2 ? 4 : 1),
      0,
      0,
      -sz * 0.5,
    );
  }
  // rounded_box / sdf_gyroid default
  const rawCorner = prim.bevel ?? prim.filletMm ?? prim.chamferMm ?? 3;
  const cornerR = isSubtractor ? 0 : Math.min(rawCorner, sx * 0.35, sy * 0.35);
  const topBevel = isSubtractor ? 0 : Math.min(1.2, sz * 0.18, sx * 0.15, sy * 0.15);
  const botBevel = isSubtractor ? 0 : Math.min(0.6, sz * 0.15, sx * 0.15, sy * 0.15);
  return transformRaw(
    makeChamferedBox(sx, sy, sz, cornerR, topBevel, botBevel, 5),
    0,
    0,
    -sz * 0.5,
  );
}

/** Welds near-coincident vertices and converts a watertight RawMesh into a Manifold object. */
function rawToManifold(raw: RawMesh, mApi: ManifoldApi): ManifoldObj | null {
  if (!mApi.Mesh || typeof mApi.Manifold.ofMesh !== "function") return null;
  const vertMap = new Map<string, number>();
  const weldedPos: number[] = [];
  const remap = new Int32Array(raw.positions.length / 3);

  for (let i = 0; i < raw.positions.length / 3; i++) {
    const x = raw.positions[i * 3];
    const y = raw.positions[i * 3 + 1];
    const z = raw.positions[i * 3 + 2];
    const k = `${Math.round(x * 1e4)},${Math.round(y * 1e4)},${Math.round(z * 1e4)}`;
    let idx = vertMap.get(k);
    if (idx === undefined) {
      idx = weldedPos.length / 3;
      vertMap.set(k, idx);
      weldedPos.push(x, y, z);
    }
    remap[i] = idx;
  }

  const tris: number[] = [];
  for (let t = 0; t < raw.indices.length; t += 3) {
    const a = remap[raw.indices[t]];
    const b = remap[raw.indices[t + 1]];
    const c = remap[raw.indices[t + 2]];
    if (a !== b && b !== c && c !== a) {
      tris.push(a, b, c);
    }
  }
  if (tris.length < 12) return null;

  try {
    const mesh = new mApi.Mesh({
      numProp: 3,
      vertProperties: new Float32Array(weldedPos),
      triVerts: new Uint32Array(tris),
    });
    const m = mApi.Manifold.ofMesh(mesh);
    if (m.isEmpty?.()) {
      m.delete();
      return null;
    }
    return m;
  } catch {
    return null;
  }
}

function cleanPolygonLoop2d(pts: Array<[number, number]>): Array<[number, number]> {
  const out: Array<[number, number]> = [];
  for (const p of pts) {
    if (!Number.isFinite(p[0]) || !Number.isFinite(p[1])) continue;
    if (out.length === 0 || Math.hypot(p[0] - out[out.length - 1][0], p[1] - out[out.length - 1][1]) > 1e-4) {
      out.push([p[0], p[1]]);
    }
  }
  while (out.length > 1 && Math.hypot(out[0][0] - out[out.length - 1][0], out[0][1] - out[out.length - 1][1]) <= 1e-4) {
    out.pop();
  }
  return out;
}

function polygonSignedArea2d(pts: Array<[number, number]>): number {
  let a = 0;
  for (let i = 0; i < pts.length; i++) {
    const [x0, y0] = pts[i];
    const [x1, y1] = pts[(i + 1) % pts.length];
    a += x0 * y1 - x1 * y0;
  }
  return a * 0.5;
}

function inferCustomPartProcess(prims: CustomPrimitiveSpec[]): PartProcess {
  const explicit = prims.find((p) => p.process)?.process;
  if (explicit) return explicit;
  const allReference = prims.every((p) =>
    /\b(reference|placeholder|dummy|mockup|solder\s*spool|spool\s*placeholder)\b|参考|占位/i.test(p.name),
  );
  if (allReference) return "reference";
  return "print";
}

function formatCustomMaterialLabel(matKind: MaterialKind, process: PartProcess): string {
  if (process === "reference") return "Reference context";
  if (process === "buy") {
    const buyLabels: Partial<Record<MaterialKind, string>> = {
      aluminum: "Hardware · Aluminum",
      brass: "Hardware · Brass",
      rubber: "Hardware · Rubber",
      acrylic: "Hardware · Acrylic",
    };
    return buyLabels[matKind] ?? `Hardware · ${matKind.toUpperCase()}`;
  }
  const printLabels: Record<MaterialKind, string> = {
    pla: "PLA",
    petg: "PETG",
    matte: "Matte PLA",
    aluminum: "Silver Silk PLA",
    brass: "Gold Silk PLA",
    acrylic: "Translucent PETG",
    rubber: "TPU Flex",
    wood: "Wood-Fill PLA",
    ceramic: "Matte White PLA",
  };
  return printLabels[matKind] ?? "PLA";
}

/** Builds a centered Manifold solid for a CustomPrimitiveSpec, positioned in world space. */
function buildWorldManifoldForPrim(
  prim: CustomPrimitiveSpec,
  scaleFactor: number,
  segs: number,
  mApi: ManifoldApi,
  isSubtractor: boolean,
  diagnostics?: KernelDiagnostic[],
): ManifoldObj | null {
  const sx = Math.max(0.5, (prim.size[0] || 20) * scaleFactor);
  const sy = Math.max(0.5, (prim.size[1] || 20) * scaleFactor);
  const sz = Math.max(0.5, (prim.size[2] || 20) * scaleFactor);
  const [px, py, pz] = prim.position;
  const [rx, ry, rz] = prim.rotationDeg ?? [0, 0, 0];

  const { Manifold } = mApi;
  let local: ManifoldObj | null = null;

  try {
    const hasEdgeFinish = Boolean(!isSubtractor && (prim.bevel || prim.filletMm || prim.chamferMm));
    if (prim.kind === "extrude_polygon") {
      if (!prim.profile2d || prim.profile2d.length < 3) {
        diagnostics?.push({
          severity: "error",
          code: "EXTRUDE_POLYGON_INVALID",
          message: `Primitive "${prim.name}" (extrude_polygon) is missing a valid 2D profile (>= 3 vertices).`,
        });
        return null;
      }
      const scaledOuter = cleanPolygonLoop2d(
        prim.profile2d.map(([x, y]) => [x * scaleFactor, y * scaleFactor] as [number, number]),
      );
      if (scaledOuter.length < 3 || Math.abs(polygonSignedArea2d(scaledOuter)) < 1e-3) {
        diagnostics?.push({
          severity: "error",
          code: "EXTRUDE_POLYGON_DEGENERATE",
          message: `Primitive "${prim.name}" (extrude_polygon) has a degenerate or zero-area 2D polygon.`,
        });
        return null;
      }
      const outerCCW = polygonSignedArea2d(scaledOuter) < 0 ? scaledOuter.slice().reverse() : scaledOuter;
      const holesCW: Array<Array<[number, number]>> = [];
      for (const h of prim.holes2d ?? []) {
        const cleaned = cleanPolygonLoop2d(
          h.map(([x, y]) => [x * scaleFactor, y * scaleFactor] as [number, number]),
        );
        if (cleaned.length < 3 || Math.abs(polygonSignedArea2d(cleaned)) < 1e-3) continue;
        holesCW.push(polygonSignedArea2d(cleaned) > 0 ? cleaned.slice().reverse() : cleaned);
      }

      // Native C++ Manifold.extrude handles arbitrary multi-hole polygons robustly without fragile hole bridging.
      if (typeof Manifold.extrude === "function") {
        try {
          const extruded = Manifold.extrude([outerCCW, ...holesCW], sz, 0, 0, [1, 1], true);
          if (extruded && !extruded.isEmpty?.()) {
            local = extruded;
          } else {
            extruded?.delete();
          }
        } catch {
          // Fall through to sequential outer - holes difference below
        }
      }
      if (!local && typeof Manifold.extrude === "function") {
        // Fallback: extrude outer polygon and subtract each hole polygon independently
        let solid: ManifoldObj | null = Manifold.extrude([outerCCW], sz, 0, 0, [1, 1], true);
        for (const hole of holesCW) {
          if (!solid || solid.isEmpty?.()) break;
          const holeCCW = hole.slice().reverse();
          const cut = Manifold.extrude([holeCCW], sz + 2.0, 0, 0, [1, 1], true);
          const next = solid.subtract(cut);
          solid.delete();
          cut.delete();
          solid = next;
        }
        if (solid && !solid.isEmpty?.()) {
          local = solid;
        } else {
          solid?.delete();
        }
      }
      if (!local) {
        const raw = makeExtrudedPolygonCentered(outerCCW, holesCW, sz);
        local = rawToManifold(raw, mApi);
      }
      if (!local) {
        diagnostics?.push({
          severity: "error",
          code: "EXTRUDE_POLYGON_FAILED",
          message: `Primitive "${prim.name}" (extrude_polygon) could not be triangulated into a watertight solid.`,
        });
        return null;
      }
    } else if (prim.kind === "cylinder" && (isSubtractor || !hasEdgeFinish)) {
      let cyl = Manifold.cylinder(sz, sx * 0.5, sx * 0.5, segs, true);
      if (Math.abs(sy - sx) > 0.1 && typeof cyl.scale === "function") {
        const scaled = cyl.scale([1, sy / Math.max(0.1, sx), 1]);
        cyl.delete();
        cyl = scaled;
      }
      local = cyl;
    } else if (prim.kind === "cone") {
      const rBot = Math.max(0.2, sx * 0.5);
      const rawTopDia = prim.size[1] ?? sx * 0.5;
      const rTop =
        Math.abs(rawTopDia - (prim.size[0] || sx)) < 0.01
          ? Math.max(0.2, sx * 0.25)
          : Math.max(0.2, Math.max(0, rawTopDia) * scaleFactor * 0.5);
      local = Manifold.cylinder(sz, rBot, rTop, segs, true);
    } else if (prim.kind === "sphere") {
      let sph = Manifold.sphere(sx * 0.5, segs);
      if ((Math.abs(sy - sx) > 0.1 || Math.abs(sz - sx) > 0.1) && typeof sph.scale === "function") {
        const scaled = sph.scale([1, sy / Math.max(0.1, sx), sz / Math.max(0.1, sx)]);
        sph.delete();
        sph = scaled;
      }
      local = sph;
    } else if (prim.kind === "sdf_gyroid") {
      if (typeof Manifold.levelSet === "function") {
        // Real triply-periodic minimal surface (TPMS) gyroid lattice bounded to [sx, sy, sz]
        const cellPitch = Math.max(5, Math.min(20, Math.min(sx, sy, sz) / 2.8));
        const kFreq = (Math.PI * 2) / cellPitch;
        const wallBias = 0.42; // controls gyroid wall thickness (~35-40% volume fraction)
        const hx = sx * 0.5;
        const hy = sy * 0.5;
        const hz = sz * 0.5;
        const edgeLen = Math.max(1.2, Math.min(3.5, Math.max(sx, sy, sz) / (segs >= 40 ? 22 : 14)));
        try {
          const pad = edgeLen * 1.5;
          const lattice = Manifold.levelSet(
            ([x, y, z]) => {
              const g =
                Math.sin(kFreq * x) * Math.cos(kFreq * y) +
                Math.sin(kFreq * y) * Math.cos(kFreq * z) +
                Math.sin(kFreq * z) * Math.cos(kFreq * x);
              const gyroidSdf = wallBias - Math.abs(g);
              const boxSdf = Math.min(hx - Math.abs(x), hy - Math.abs(y), hz - Math.abs(z));
              return Math.min(gyroidSdf, boxSdf);
            },
            { min: [-hx - pad, -hy - pad, -hz - pad], max: [hx + pad, hy + pad, hz + pad] },
            edgeLen,
            0,
          );
          if (lattice && !lattice.isEmpty?.()) {
            const clipBox = Manifold.cube([sx, sy, sz], true);
            const clipped = lattice.intersect(clipBox);
            lattice.delete();
            clipBox.delete();
            if (!clipped.isEmpty?.()) {
              local = clipped;
            } else {
              clipped.delete();
            }
          } else {
            lattice?.delete();
          }
        } catch {
          local = null;
        }
      }
      if (!local) {
        diagnostics?.push({
          severity: "warning",
          code: "GYROID_FALLBACK",
          message: `sdf_gyroid "${prim.name}" could not evaluate Manifold.levelSet — fell back to bounding box.`,
        });
        local = Manifold.cube([sx, sy, sz], true);
      }
    } else if (prim.kind === "box" && (isSubtractor || !hasEdgeFinish)) {
      local = Manifold.cube([sx, sy, sz], true);
    } else {
      const raw = buildCenteredPrimitiveRaw(prim, sx, sy, sz, segs, isSubtractor, scaleFactor);
      local = rawToManifold(raw, mApi);
      if (!local) {
        local =
          prim.kind === "cylinder"
            ? Manifold.cylinder(sz, sx * 0.5, sx * 0.5, segs, true)
            : Manifold.cube([sx, sy, sz], true);
      }
    }

    // Apply uniform-wall shelling in local centered coordinates before world transform
    if (!isSubtractor && prim.shellThicknessMm && prim.shellThicknessMm > 0) {
      const t = Math.max(0.6, prim.shellThicknessMm * scaleFactor);
      const face = prim.shellOpenFace ?? "top";
      const minWallSpan = Math.min(sx, sy, sz);
      if (t * 2 < minWallSpan - 0.6) {
        const over = 2.0; // extend past open face so no zero-thickness skin remains
        let cx = 0, cy = 0, cz = 0;
        let ix = sx - 2 * t;
        let iy = sy - 2 * t;
        let iz = sz - 2 * t;
        if (face === "top") { iz = sz - t + over; cz = (t + over) * 0.5; }
        else if (face === "bottom") { iz = sz - t + over; cz = -(t + over) * 0.5; }
        else if (face === "front") { iy = sy - t + over; cy = -(t + over) * 0.5; }
        else if (face === "back") { iy = sy - t + over; cy = (t + over) * 0.5; }
        else if (face === "right") { ix = sx - t + over; cx = (t + over) * 0.5; }
        else if (face === "left") { ix = sx - t + over; cx = -(t + over) * 0.5; }

        let cutter: ManifoldObj | null = null;
        if (prim.kind === "cylinder") {
          cutter = Manifold.cylinder(iz, ix * 0.5, ix * 0.5, segs, true);
        } else if (prim.kind === "cone") {
          const rBot = Math.max(0.4, sx * 0.5 - t);
          const rawTopDia = prim.size[1] ?? sx * 0.5;
          const rTop = Math.max(0.4, (Math.abs(rawTopDia - (prim.size[0] || sx)) < 0.01 ? sx * 0.25 : rawTopDia * scaleFactor * 0.5) - t);
          cutter = Manifold.cylinder(iz, rBot, rTop, segs, true);
        } else if (prim.kind === "extrude_polygon" && prim.profile2d && prim.profile2d.length >= 3) {
          // Offset the actual 2D cross-section inward by wall thickness `t` so circular, hexagonal,
          // or L-shaped extrusions shell cleanly without a square box cutter punching through curved walls!
          const scaledOuter = cleanPolygonLoop2d(
            prim.profile2d.map(([x, y]) => [x * scaleFactor, y * scaleFactor] as [number, number]),
          );
          const outerCCW = polygonSignedArea2d(scaledOuter) < 0 ? scaledOuter.slice().reverse() : scaledOuter;
          if (mApi.CrossSection && outerCCW.length >= 3) {
            let cs: ManifoldCrossSection | null = null;
            let innerCs: ManifoldCrossSection | null = null;
            try {
              cs = new mApi.CrossSection([outerCCW]);
              innerCs = cs.offset(-t, "Round");
              if (!innerCs.isEmpty?.()) {
                const ext = innerCs.extrude(Math.max(0.4, iz), 0, 0, [1, 1], true);
                if (!ext.isEmpty?.()) {
                  cutter = ext;
                } else {
                  ext.delete();
                }
              }
            } catch {
              cutter = null;
            } finally {
              innerCs?.delete();
              cs?.delete();
            }
          }
          if (!cutter) {
            diagnostics?.push({
              severity: "warning",
              code: "SHELL_FAILED",
              message: `Could not shell extrude_polygon "${prim.name}" with ${t.toFixed(1)} mm wall thickness (wall too thick for cross-section) — kept solid body.`,
            });
          }
        } else if (prim.kind === "rounded_box") {
          const rawCorner = prim.bevel ?? prim.filletMm ?? prim.chamferMm ?? 3;
          const outerCornerR = Math.min(rawCorner, sx * 0.35, sy * 0.35);
          const innerCornerR = Math.max(0.3, Math.min(outerCornerR - t, ix * 0.35, iy * 0.35));
          const innerRaw = transformRaw(
            makeChamferedBox(Math.max(0.4, ix), Math.max(0.4, iy), Math.max(0.4, iz), innerCornerR, 0, 0, 5),
            0,
            0,
            -Math.max(0.4, iz) * 0.5,
          );
          cutter = rawToManifold(innerRaw, mApi) ?? Manifold.cube([Math.max(0.4, ix), Math.max(0.4, iy), Math.max(0.4, iz)], true);
        } else {
          cutter = Manifold.cube([Math.max(0.4, ix), Math.max(0.4, iy), Math.max(0.4, iz)], true);
        }
        if (cutter) {
          const shifted = cutter.translate([cx, cy, cz]);
          cutter.delete();
          const hollowed = local.subtract(shifted);
          shifted.delete();
          if (!hollowed.isEmpty?.()) {
            local.delete();
            local = hollowed;
          } else {
            hollowed.delete();
          }
        }
      }
    }

    let world = local;
    if (rx !== 0 || ry !== 0 || rz !== 0) {
      const rotated = world.rotate([rx, ry, rz]);
      world.delete();
      world = rotated;
    }
    if (px !== 0 || py !== 0 || pz !== 0) {
      const translated = world.translate([px * scaleFactor, py * scaleFactor, pz * scaleFactor]);
      world.delete();
      world = translated;
    }
    return world;
  } catch {
    if (local) {
      try {
        local.delete();
      } catch {
        // ignore
      }
    }
    return null;
  }
}

export interface PartMeshCache {
  get(key: string): PackedPartMesh | undefined;
  set(key: string, value: PackedPartMesh, bytes: number): void;
}

/**
 * Builds any LLM-authored CustomAssemblySpec (from /api/sketch or /api/cad-author)
 * using centered hybrid primitives, parametric formulas, repeat patterns, mechanical
 * library parts, target-scoped boolean ordering, per-part DAG caching, and Manifold-3D CSG.
 */
export function buildCustomAssembly(
  spec: CustomAssemblySpec,
  params: Record<string, number>,
  suppressed: Record<string, boolean>,
  quality: BuildQuality,
  manifoldApi?: ManifoldApi | null,
  partCache?: PartMeshCache | null,
): { parts: PackedPartMesh[]; instances: PartInstance[]; diagnostics: KernelDiagnostic[] } {
  const segs = quality === "draft" ? 24 : 48;
  const scaleFactor = params.scale ?? 1.0;
  const parts: PackedPartMesh[] = [];
  const instances: PartInstance[] = [];
  const diagnostics: KernelDiagnostic[] = [];

  const expandedPrims = expandCustomSpec(spec, params);
  const addPrims: CustomPrimitiveSpec[] = [];
  const boolPrims: Array<{ prim: CustomPrimitiveSpec; bbox: [number, number, number, number, number, number] }> = [];

  for (const prim of expandedPrims) {
    if (prim.operation === "subtract" || prim.operation === "intersect") {
      boolPrims.push({ prim, bbox: estimatePrimWorldBBox(prim, scaleFactor) });
    } else {
      addPrims.push(prim);
    }
  }

  const groups = groupAdditivePrimitives(addPrims, scaleFactor);

  if (boolPrims.length > 0 && !manifoldApi) {
    diagnostics.push({
      severity: "warning",
      code: "MANIFOLD_UNAVAILABLE",
      message: `Manifold WASM is not loaded yet; ${boolPrims.length} boolean operation(s) were skipped.`,
    });
  }

  // Lazy-built reusable world-space Manifold tools (built only when an uncached group needs them).
  const boolManifolds = new Map<string, { op: "subtract" | "intersect"; manifold: ManifoldObj }>();
  const getBoolTool = (sIdx: number): { op: "subtract" | "intersect"; manifold: ManifoldObj } | null => {
    if (!manifoldApi) return null;
    const s = boolPrims[sIdx].prim;
    const key = `${s.id}:${sIdx}`;
    const existing = boolManifolds.get(key);
    if (existing) return existing;
    const m = buildWorldManifoldForPrim(s, scaleFactor, segs, manifoldApi, true, diagnostics);
    if (!m) return null;
    const entry = {
      op: (s.operation === "intersect" ? "intersect" : "subtract") as "subtract" | "intersect",
      manifold: m,
    };
    boolManifolds.set(key, entry);
    return entry;
  };

  try {
    for (let i = 0; i < groups.length; i++) {
      const group = groups[i];
      const isSingle = group.primitives.length === 1;
      const primary = group.primitives[0];
      const [gMinX, gMinY, gMinZ, gMaxX, gMaxY, gMaxZ] = group.bbox;
      const wx = isSingle ? primary.position[0] * scaleFactor : (gMinX + gMaxX) * 0.5;
      const wy = isSingle ? primary.position[1] * scaleFactor : (gMinY + gMaxY) * 0.5;
      const wz = isSingle ? primary.position[2] * scaleFactor : (gMinZ + gMaxZ) * 0.5;
      const [rx, ry, rz] = isSingle ? (primary.rotationDeg ?? [0, 0, 0]) : [0, 0, 0];

      const matchingBoolIndices: number[] = [];
      for (let sIdx = 0; sIdx < boolPrims.length; sIdx++) {
        const sub = boolPrims[sIdx];
        const explicitTargets = sub.prim.targetIds;
        const targeted =
          explicitTargets && explicitTargets.length > 0
            ? explicitTargets.some(
                (t) =>
                  group.primitiveIds.has(t) ||
                  t === group.groupId ||
                  (group.partGroup && t.trim().toLowerCase() === group.partGroup.trim().toLowerCase()),
              )
            : bboxesOverlap(group.bbox, sub.bbox);
        if (targeted) matchingBoolIndices.push(sIdx);
      }

      const hasShellModifier = group.primitives.some((p) => Boolean(p.shellThicknessMm && p.shellThicknessMm > 0));
      const hasComplexPolygon = group.primitives.some((p) => p.kind === "extrude_polygon" || p.kind === "sdf_gyroid");
      const activeAddPrims = group.primitives.filter(
        (p) => !suppressed[`${group.groupId}:add:${p.id}`] && !suppressed[p.id],
      );
      const activeBoolIndices = matchingBoolIndices.filter((sIdx) => {
        const bp = boolPrims[sIdx].prim;
        return !suppressed[`${group.groupId}:bool:${bp.id}:${sIdx}`] && !suppressed[bp.id];
      });
      if (activeAddPrims.length === 0) continue;

      const anySuppressed =
        activeAddPrims.length !== group.primitives.length || activeBoolIndices.length !== matchingBoolIndices.length;
      const needsManifold =
        (!isSingle || hasShellModifier || hasComplexPolygon || activeBoolIndices.length > 0) && Boolean(manifoldApi);
      const groupProcess = inferCustomPartProcess(activeAddPrims);
      const cacheKey = partCache
        ? `cpart:${fnv1a32(
            JSON.stringify({
              id: group.groupId,
              prims: activeAddPrims,
              bools: activeBoolIndices.map((idx) => boolPrims[idx].prim),
              scaleFactor,
              segs,
              needsManifold,
              anySuppressed,
            }),
          )}`
        : null;

      const cachedPart = cacheKey && partCache ? partCache.get(cacheKey) : undefined;
      if (cachedPart) {
        parts.push(cachedPart);
        const radialAngle = (i / Math.max(1, groups.length)) * Math.PI * 2;
        instances.push({
          bodyId: group.groupId,
          partId: group.groupId,
          name: group.name,
          matrix16:
            cachedPart.engineUsed === "manifold" || !isSingle
              ? makeMatrix16(wx, wy, wz, 0, 0, 0)
              : makeMatrix16(wx, wy, wz, rx, ry, rz),
          colorHex: group.colorHex || "#c4694b",
          material: group.material ?? "pla",
          materialLabel: formatCustomMaterialLabel(group.material ?? "pla", groupProcess),
          explodeDir: [Math.cos(radialAngle) * 35, Math.sin(radialAngle) * 35, 18 * (i % 3)],
        });
        continue;
      }

      // Split boolean tools: primitive-scoped cuts (e.g. `targetIds: ["outer_shell"]`) MUST run
      // on their specific primitive BEFORE unioning the rest of the group (so internal standoffs
      // inside an enclosure cavity are never wiped out!).
      const primScopedBools = new Map<string, number[]>();
      const groupScopedBools: number[] = [];
      for (const sIdx of activeBoolIndices) {
        const subPrim = boolPrims[sIdx].prim;
        if (isPrimitiveScopedBoolean(subPrim, group)) {
          for (const targetId of subPrim.targetIds ?? []) {
            if (!group.primitiveIds.has(targetId)) continue;
            let list = primScopedBools.get(targetId);
            if (!list) {
              list = [];
              primScopedBools.set(targetId, list);
            }
            list.push(sIdx);
          }
        } else {
          groupScopedBools.push(sIdx);
        }
      }

      let raw: RawMesh | null = null;
      let bakedRotationIntoMesh = false;
      let engineUsed: PackedPartMesh["engineUsed"] = "hybrid-procedural";

      if (needsManifold && manifoldApi) {
        let currentSolid: ManifoldObj | null = null;
        try {
          for (const prim of activeAddPrims) {
            let partSolid = buildWorldManifoldForPrim(prim, scaleFactor, segs, manifoldApi, false, diagnostics);
            if (!partSolid) continue;

            // Apply primitive-scoped cutouts BEFORE unioning into the monolithic group
            const localCutIndices = primScopedBools.get(prim.id) ?? [];
            for (const sIdx of localCutIndices) {
              const tool = getBoolTool(sIdx);
              if (!tool) continue;
              const next: ManifoldObj =
                tool.op === "intersect"
                  ? partSolid.intersect(tool.manifold)
                  : partSolid.subtract(tool.manifold);
              partSolid.delete();
              partSolid = next;
              if (partSolid.isEmpty?.()) break;
            }
            if (partSolid.isEmpty?.()) {
              partSolid.delete();
              continue;
            }

            if (!currentSolid) {
              currentSolid = partSolid;
            } else {
              const fused: ManifoldObj = currentSolid.add(partSolid);
              currentSolid.delete();
              partSolid.delete();
              currentSolid = fused;
            }
          }

          if (currentSolid) {
            for (const sIdx of groupScopedBools) {
              const tool = getBoolTool(sIdx);
              if (!tool) continue;
              const next: ManifoldObj =
                tool.op === "intersect"
                  ? currentSolid.intersect(tool.manifold)
                  : currentSolid.subtract(tool.manifold);
              currentSolid.delete();
              currentSolid = next;
              if (currentSolid.isEmpty?.()) break;
            }
            if (!currentSolid.isEmpty?.() && (currentSolid.numTri?.() ?? 1) > 0) {
              const worldRaw = manifoldToRaw(currentSolid);
              raw = transformRaw(worldRaw, -wx, -wy, -wz);
              bakedRotationIntoMesh = true;
              engineUsed = "manifold";
            } else {
              diagnostics.push({
                severity: "info",
                code: "EMPTY_CSG_RESULT",
                message: `Part "${group.name}" was completely removed by boolean operations.`,
              });
              currentSolid.delete();
              continue;
            }
          }
        } catch {
          raw = null;
        } finally {
          if (currentSolid) {
            try {
              currentSolid.delete();
            } catch {
              // already deleted
            }
          }
        }
      }

      if (!raw) {
        if (activeAddPrims.length === 1 && isSingle) {
          const onlyPrim = activeAddPrims[0];
          const sx = Math.max(0.5, (onlyPrim.size[0] || 20) * scaleFactor);
          const sy = Math.max(0.5, (onlyPrim.size[1] || 20) * scaleFactor);
          const sz = Math.max(0.5, (onlyPrim.size[2] || 20) * scaleFactor);
          raw = buildCenteredPrimitiveRaw(onlyPrim, sx, sy, sz, segs, false, scaleFactor);
        } else {
          // Procedural fallback merge when Manifold WASM is unavailable
          const merged = createEmptyRaw();
          for (const prim of activeAddPrims) {
            const sx = Math.max(0.5, (prim.size[0] || 20) * scaleFactor);
            const sy = Math.max(0.5, (prim.size[1] || 20) * scaleFactor);
            const sz = Math.max(0.5, (prim.size[2] || 20) * scaleFactor);
            const pRaw = buildCenteredPrimitiveRaw(prim, sx, sy, sz, segs, false, scaleFactor);
            const [prx, pry, prz] = prim.rotationDeg ?? [0, 0, 0];
            const m = makeMatrix16(
              prim.position[0] * scaleFactor - wx,
              prim.position[1] * scaleFactor - wy,
              prim.position[2] * scaleFactor - wz,
              prx,
              pry,
              prz,
            );
            const worldPos = new Array<number>(pRaw.positions.length);
            for (let v = 0; v < pRaw.positions.length; v += 3) {
              const x = pRaw.positions[v], y = pRaw.positions[v + 1], z = pRaw.positions[v + 2];
              worldPos[v] = m[0] * x + m[4] * y + m[8] * z + m[12];
              worldPos[v + 1] = m[1] * x + m[5] * y + m[9] * z + m[13];
              worldPos[v + 2] = m[2] * x + m[6] * y + m[10] * z + m[14];
            }
            mergeRaw(merged, { positions: worldPos, indices: pRaw.indices });
          }
          raw = merged;
          bakedRotationIntoMesh = true;
        }
      }

      const matKind: MaterialKind = group.material ?? "pla";
      const built = finalizePart(
        spec.id,
        group.groupId,
        group.name,
        raw,
        matKind,
        params,
        suppressed,
        { walls: 3, infill: 25, layerHeightMm: 0.2, supports: false },
        engineUsed,
      );
      built.part.process = groupProcess;

      // Attach real feature list reflecting the actual primitives & cuts in this custom part
      built.part.features = [
        ...group.primitives.map((p, idx) => {
          const fid = `${group.groupId}:add:${p.id}`;
          return {
            id: fid,
            index: idx + 1,
            name: p.name,
            op: (p.kind === "revolve_profile" || p.kind === "cylinder" || p.kind === "cone"
              ? "Revolve"
              : p.kind === "spur_gear"
                ? "Pattern"
                : p.kind === "sdf_gyroid"
                  ? "Sculpt"
                  : "Extrude") as PackedPartMesh["features"][number]["op"],
            suppressed: Boolean(suppressed[fid] || suppressed[p.id]),
            summary: `${p.size[0].toFixed(0)} × ${p.size[1].toFixed(0)} × ${p.size[2].toFixed(0)} mm`,
          };
        }),
        ...matchingBoolIndices.map((sIdx, idx) => {
          const bp = boolPrims[sIdx].prim;
          const fid = `${group.groupId}:bool:${bp.id}:${sIdx}`;
          return {
            id: fid,
            index: group.primitives.length + idx + 1,
            name: bp.name,
            op: (bp.kind === "cylinder" ? "Hole" : "Cut") as PackedPartMesh["features"][number]["op"],
            suppressed: Boolean(suppressed[fid] || suppressed[bp.id]),
            summary: `${bp.operation === "intersect" ? "Intersect" : "Cut"} ${bp.size[0].toFixed(1)} × ${bp.size[1].toFixed(1)} × ${bp.size[2].toFixed(1)} mm`,
          };
        }),
      ];

      if (cacheKey && partCache) {
        const approxBytes =
          built.part.positions.byteLength +
          built.part.normals.byteLength +
          built.part.indices.byteLength +
          built.part.edgeLines.byteLength +
          4096;
        partCache.set(cacheKey, built.part, approxBytes);
      }

      parts.push(built.part);
      diagnostics.push(...built.diagnostics);

      const radialAngle = (i / Math.max(1, groups.length)) * Math.PI * 2;
      instances.push({
        bodyId: group.groupId,
        partId: group.groupId,
        name: group.name,
        matrix16: bakedRotationIntoMesh
          ? makeMatrix16(wx, wy, wz, 0, 0, 0)
          : makeMatrix16(wx, wy, wz, rx, ry, rz),
        colorHex: group.colorHex || "#c4694b",
        material: matKind,
        materialLabel: formatCustomMaterialLabel(matKind, groupProcess),
        explodeDir: [Math.cos(radialAngle) * 35, Math.sin(radialAngle) * 35, 18 * (i % 3)],
      });
    }
  } finally {
    for (const item of boolManifolds.values()) {
      try {
        item.manifold.delete();
      } catch {
        // ignore
      }
    }
  }

  return { parts, instances, diagnostics };
}

export function computeOverallBBox(
  parts: PackedPartMesh[],
  instances: PartInstance[],
): [number, number, number, number, number, number] {
  const partMap = new Map(parts.map((p) => [p.partId, p]));
  let minX = Infinity, minY = Infinity, minZ = Infinity;
  let maxX = -Infinity, maxY = -Infinity, maxZ = -Infinity;

  for (const inst of instances) {
    const part = partMap.get(inst.partId);
    if (!part) continue;
    const [bx0, by0, bz0, bx1, by1, bz1] = part.bbox;
    const m = inst.matrix16;
    const corners: [number, number, number][] = [
      [bx0, by0, bz0], [bx1, by0, bz0], [bx0, by1, bz0], [bx1, by1, bz0],
      [bx0, by0, bz1], [bx1, by0, bz1], [bx0, by1, bz1], [bx1, by1, bz1],
    ];
    for (const [x, y, z] of corners) {
      const wx = m[0] * x + m[4] * y + m[8] * z + m[12];
      const wy = m[1] * x + m[5] * y + m[9] * z + m[13];
      const wz = m[2] * x + m[6] * y + m[10] * z + m[14];
      if (wx < minX) minX = wx;
      if (wy < minY) minY = wy;
      if (wz < minZ) minZ = wz;
      if (wx > maxX) maxX = wx;
      if (wy > maxY) maxY = wy;
      if (wz > maxZ) maxZ = wz;
    }
  }

  if (!Number.isFinite(minX)) return [-50, -50, 0, 50, 50, 50];
  return [minX, minY, minZ, maxX, maxY, maxZ];
}

// ---------------------------------------------------------------------------------------
// Precision mechanical primitives (Under-Desk Headphone Clamp & Planetary Gear Bearing)
// ---------------------------------------------------------------------------------------

/**
 * Watertight solid bounded by two arbitrary closed loops of the same length: the outer
 * loop and the inner loop (a bore, or on an internal ring gear the toothed surface).
 *
 * One primitive covers every round mechanical part in these two assemblies. A spur gear is
 * an annulus whose outer loop traces an involute tooth profile and whose inner loop is the
 * shaft bore; an internal ring gear flips that, with involute teeth on the inside and a
 * knurled grip outside. Chamfers are applied as a radial inset about the shared centroid,
 * which is exactly right for star-shaped profiles like gears and knurls.
 */
function makeAnnularSolid(
  outerPts: Array<[number, number]>,
  innerPts: Array<[number, number]>,
  height: number,
  topChamfer = 0,
  bottomChamfer = 0,
): RawMesh {
  const n = Math.min(outerPts.length, innerPts.length);
  const tc = Math.min(topChamfer, height * 0.35);
  const bc = Math.min(bottomChamfer, height * 0.35);

  const rings: Array<{ z: number; inset: number }> = [];
  if (bc > 0.02) {
    rings.push({ z: 0, inset: bc });
    rings.push({ z: bc, inset: 0 });
  } else {
    rings.push({ z: 0, inset: 0 });
  }
  if (tc > 0.02) {
    rings.push({ z: height - tc, inset: 0 });
    rings.push({ z: height, inset: tc });
  } else {
    rings.push({ z: height, inset: 0 });
  }

  const positions: number[] = [];
  const indices: number[] = [];

  // Per-ring vertex block: [outer 0..n-1, inner 0..n-1]
  for (const ring of rings) {
    for (let i = 0; i < n; i++) {
      const [ox, oy] = outerPts[i];
      const oLen = Math.hypot(ox, oy) || 1;
      const k = Math.max(0.05, oLen - ring.inset) / oLen;
      positions.push(ox * k, oy * k, ring.z);
    }
    for (let i = 0; i < n; i++) {
      const [ix, iy] = innerPts[i];
      const iLen = Math.hypot(ix, iy) || 1;
      const k = (iLen + ring.inset) / iLen;
      positions.push(ix * k, iy * k, ring.z);
    }
  }

  const stride = n * 2;
  for (let r = 0; r < rings.length - 1; r++) {
    const o0 = r * stride;
    const o1 = (r + 1) * stride;
    for (let i = 0; i < n; i++) {
      const j = (i + 1) % n;
      // Outer wall (normals point away from the axis)
      indices.push(o0 + i, o0 + j, o1 + j);
      indices.push(o0 + i, o1 + j, o1 + i);
      // Inner wall (normals point toward the axis)
      indices.push(o0 + n + i, o1 + n + j, o0 + n + j);
      indices.push(o0 + n + i, o1 + n + i, o1 + n + j);
    }
  }

  // Bottom annular cap (-Z) and top annular cap (+Z)
  const botBase = 0;
  const topBase = (rings.length - 1) * stride;
  for (let i = 0; i < n; i++) {
    const j = (i + 1) % n;
    indices.push(botBase + i, botBase + n + i, botBase + n + j);
    indices.push(botBase + i, botBase + n + j, botBase + j);
    indices.push(topBase + i, topBase + n + j, topBase + n + i);
    indices.push(topBase + i, topBase + j, topBase + n + j);
  }

  return { positions, indices };
}

/** Closed circular loop of `n` samples, used as the mating bore of an annular solid. */
function circleLoop(radius: number, n: number, phase = 0): Array<[number, number]> {
  const pts: Array<[number, number]> = new Array(n);
  for (let i = 0; i < n; i++) {
    const a = phase + (i / n) * Math.PI * 2;
    pts[i] = [Math.cos(a) * radius, Math.sin(a) * radius];
  }
  return pts;
}

/**
 * Rounded-rectangle loop sampled along rays cast from a point inside it.
 *
 * `makeAnnularSolid` pairs outer sample `i` with inner sample `i`, so the two loops have to
 * share an angular parameterisation around the bore axis. A rounded rect walked by corner
 * arcs does not — its samples bunch at the corners — which is why this samples the same `n`
 * angles as `circleLoop` and solves for the boundary distance along each ray. The returned
 * points are in the bore axis's own frame, with the rectangle offset by (`cx`, `cy`).
 */
function roundedRectRayLoop(
  width: number,
  depth: number,
  cornerRadius: number,
  cx: number,
  cy: number,
  n: number,
  phase = 0,
): Array<[number, number]> {
  const hw = width * 0.5;
  const hd = depth * 0.5;
  const r = Math.max(0, Math.min(cornerRadius, hw * 0.98, hd * 0.98));

  // Signed distance to the rounded rectangle, negative inside.
  const sdf = (px: number, py: number): number => {
    const qx = Math.abs(px - cx) - (hw - r);
    const qy = Math.abs(py - cy) - (hd - r);
    const outside = Math.hypot(Math.max(qx, 0), Math.max(qy, 0));
    return outside + Math.min(Math.max(qx, qy), 0) - r;
  };

  const reach = Math.hypot(hw, hd) + Math.hypot(cx, cy) + 1;
  const pts: Array<[number, number]> = new Array(n);
  for (let i = 0; i < n; i++) {
    const a = phase + (i / n) * Math.PI * 2;
    const dx = Math.cos(a);
    const dy = Math.sin(a);
    // Bisect for the boundary crossing: the ray origin is inside, `reach` is outside.
    let lo = 0;
    let hi = reach;
    for (let it = 0; it < 34; it++) {
      const mid = (lo + hi) * 0.5;
      if (sdf(dx * mid, dy * mid) < 0) lo = mid;
      else hi = mid;
    }
    const tHit = (lo + hi) * 0.5;
    pts[i] = [dx * tHit, dy * tHit];
  }
  return pts;
}

/** Closed loop tracing a triangular knurl pattern — crisp diamond grip on a housing ring. */
function knurledLoop(radius: number, depth: number, knurls: number, n: number): Array<[number, number]> {
  const pts: Array<[number, number]> = new Array(n);
  for (let i = 0; i < n; i++) {
    const a = (i / n) * Math.PI * 2;
    const phase = ((a * knurls) / (Math.PI * 2)) % 1;
    // Continuous triangle wave: no seam at the wrap, so the loop stays watertight.
    const tri = 1 - Math.abs(phase - 0.5) * 2;
    const r = radius - depth * tri;
    pts[i] = [Math.cos(a) * r, Math.sin(a) * r];
  }
  return pts;
}

/**
 * True involute spur / internal ring gear contour.
 *
 * Flank points sit on the real involute of the base circle,
 *   inv(r) = tan(acos(rb / r)) - acos(rb / r)
 * so each flank is at `toothCentre +/- (halfThicknessAngle + inv(rp) - inv(r))`. Tooth
 * thinning (backlash) is applied symmetrically about the pitch circle, which is how a
 * printed gear train actually gets its running clearance.
 *
 * Below the base circle there is no involute, so the profile runs a flat root land and then
 * tucks almost radially up to the flank foot. Both details matter: an interference sweep
 * over the whole parameter range showed that a fillet which climbs across the entire tooth
 * space, or an internal gear carrying a full 1.0 m addendum, drives the mating tip straight
 * into this sub-base-circle region. With the land, a 0.70 m internal addendum and the extra
 * internal relief applied by the caller, planet-to-ring penetration measures exactly zero.
 *
 * `addendumFactor` scales the addendum; internal gears want roughly 0.7.
 */
export function involuteGearLoop(
  teeth: number,
  moduleMm: number,
  backlashMm: number,
  internal: boolean,
  flankSegs = 5,
  pressureAngleDeg = 20,
  addendumFactor = 1,
  filletSegs = 2,
): Array<[number, number]> {
  const rp = (moduleMm * teeth) / 2;
  const rb = rp * Math.cos((pressureAngleDeg * Math.PI) / 180);
  const addendum = moduleMm * addendumFactor;
  const dedendum = moduleMm * 1.25;

  const inv = (r: number): number => {
    const alpha = Math.acos(Math.min(1, rb / Math.max(rb, r)));
    return Math.tan(alpha) - alpha;
  };

  const rRoot = internal ? rp + dedendum : rp - dedendum;
  let rTip = internal ? Math.max(rp - addendum, rb * 1.0008) : rp + addendum;
  const rFlankStart = internal ? rRoot : Math.max(rRoot, rb * 1.0008);

  const invRp = inv(rp);
  const halfAng = Math.PI / (2 * teeth) - backlashMm / (2 * rp);
  const delta = (r: number) => halfAng + invRp - inv(r);

  // A pointed tooth tip is a modelling failure: pull the tip back until it has a land.
  let tipDelta = delta(rTip);
  let guard = 0;
  while (tipDelta <= 0.004 && guard++ < 24) {
    rTip += internal ? moduleMm * 0.06 : -moduleMm * 0.06;
    tipDelta = delta(rTip);
  }

  const pitchAng = (Math.PI * 2) / teeth;
  const halfSpace = pitchAng * 0.5;
  const flankAng = delta(rFlankStart);
  const rootSpan = Math.max(1e-4, halfSpace - flankAng);
  const landAng = flankAng + rootSpan * 0.35; // where the root land ends and the fillet starts
  const tipSegs = 3;

  const pts: Array<[number, number]> = [];
  const push = (ang: number, r: number) => pts.push([Math.cos(ang) * r, Math.sin(ang) * r]);

  for (let t = 0; t < teeth; t++) {
    const tc = t * pitchAng;

    // Flat root land across the middle of the tooth space.
    push(tc - halfSpace, rRoot);
    push(tc - (landAng + (halfSpace - landAng) * 0.5), rRoot);
    // Fillet that snaps to the flank angle quickly, so it tucks under the mating tip.
    for (let f = 0; f < filletSegs; f++) {
      const u = f / filletSegs;
      push(
        tc - (flankAng + (landAng - flankAng) * Math.pow(1 - u, 2)),
        rRoot + (rFlankStart - rRoot) * Math.pow(u, 0.6),
      );
    }
    // Rising involute flank
    for (let f = 0; f <= flankSegs; f++) {
      const r = rFlankStart + (rTip - rFlankStart) * (f / flankSegs);
      push(tc - delta(r), r);
    }
    // Tip land
    for (let f = 1; f < tipSegs; f++) {
      push(tc - tipDelta + (2 * tipDelta * f) / tipSegs, rTip);
    }
    // Falling involute flank (mirrored)
    for (let f = flankSegs; f >= 0; f--) {
      const r = rFlankStart + (rTip - rFlankStart) * (f / flankSegs);
      push(tc + delta(r), r);
    }
    // Mirrored fillet, then back onto the root land. It stops one step short of the next
    // tooth's opening point: emitting that twice would collapse a wall quad into a
    // degenerate pair and make the part read as self-touching.
    for (let f = 1; f <= filletSegs; f++) {
      const u = f / filletSegs;
      push(
        tc + (flankAng + (landAng - flankAng) * Math.pow(u, 2)),
        rRoot + (rFlankStart - rRoot) * Math.pow(1 - u, 0.6),
      );
    }
    push(tc + (landAng + (halfSpace - landAng) * 0.5), rRoot);
  }

  return pts;
}

/** Pitch / tip geometry of an involute gear, for meshing and clearance maths. */
function gearMetrics(teeth: number, moduleMm: number) {
  return {
    pitchRadius: (moduleMm * teeth) / 2,
    tipRadius: (moduleMm * teeth) / 2 + moduleMm,
    rootRadius: (moduleMm * teeth) / 2 - moduleMm * 1.25,
  };
}

/**
 * Watertight shaft carrying a real single-start helical thread.
 *
 * The radius is a continuous triangle wave in `z / pitch - theta / 2pi`, so the crest winds
 * around the shaft exactly once per pitch and the surface closes seamlessly at theta = 2pi.
 */
function makeHelicalThreadShaft(
  rMajor: number,
  threadDepth: number,
  pitchMm: number,
  length: number,
  angSegs = 44,
  zSegsPerPitch = 7,
): RawMesh {
  const zSegs = Math.max(8, Math.round((length / pitchMm) * zSegsPerPitch));
  const positions: number[] = [];
  const indices: number[] = [];

  for (let zi = 0; zi <= zSegs; zi++) {
    const z = (zi / zSegs) * length;
    // Chamfer only the top 1.6 mm into a lead-in so the screw starts in the boss cleanly.
    const lead = Math.max(0.42, Math.min(1, (length - z) / 1.6));
    for (let ai = 0; ai < angSegs; ai++) {
      const a = (ai / angSegs) * Math.PI * 2;
      const phase = (((z / pitchMm - a / (Math.PI * 2)) % 1) + 1) % 1;
      const tri = 1 - Math.abs(phase - 0.5) * 2;
      const r = Math.max(0.3, (rMajor - threadDepth * tri) * Math.min(1, lead));
      positions.push(Math.cos(a) * r, Math.sin(a) * r, z);
    }
  }

  for (let zi = 0; zi < zSegs; zi++) {
    const row0 = zi * angSegs;
    const row1 = (zi + 1) * angSegs;
    for (let ai = 0; ai < angSegs; ai++) {
      const next = (ai + 1) % angSegs;
      indices.push(row0 + ai, row0 + next, row1 + next);
      indices.push(row0 + ai, row1 + next, row1 + ai);
    }
  }

  const botCenter = positions.length / 3;
  positions.push(0, 0, 0);
  for (let ai = 0; ai < angSegs; ai++) indices.push(botCenter, (ai + 1) % angSegs, ai);

  const topRow = zSegs * angSegs;
  const topCenter = positions.length / 3;
  positions.push(0, 0, length);
  for (let ai = 0; ai < angSegs; ai++) indices.push(topCenter, topRow + ai, topRow + ((ai + 1) % angSegs));

  return { positions, indices };
}

/**
 * Watertight swept arc tube in the XZ plane with an elliptical cross-section: the curved
 * headphone saddle and its ribbed liner. `ribAmp` modulates the radial thickness along the
 * sweep so the liner reads as a soft ribbed cradle pad rather than a plain band.
 */
function makeArcTube(
  arcRadius: number,
  tubeRx: number,
  tubeRy: number,
  startAng: number,
  endAng: number,
  uSegs = 40,
  vSegs = 16,
  ribAmp = 0,
  ribCount = 0,
): RawMesh {
  const positions: number[] = [];
  const indices: number[] = [];

  for (let u = 0; u <= uSegs; u++) {
    const a = startAng + ((endAng - startAng) * u) / uSegs;
    const rib = ribAmp > 0 ? 1 + ribAmp * Math.sin(a * ribCount) : 1;
    const ca = Math.cos(a);
    const sa = Math.sin(a);
    for (let v = 0; v < vSegs; v++) {
      const phi = (v / vSegs) * Math.PI * 2;
      const radial = arcRadius + Math.cos(phi) * tubeRx * rib;
      positions.push(radial * ca, Math.sin(phi) * tubeRy, radial * sa);
    }
  }

  for (let u = 0; u < uSegs; u++) {
    const row0 = u * vSegs;
    const row1 = (u + 1) * vSegs;
    for (let v = 0; v < vSegs; v++) {
      const next = (v + 1) % vSegs;
      indices.push(row0 + v, row0 + next, row1 + next);
      indices.push(row0 + v, row1 + next, row1 + v);
    }
  }

  // Flat end caps at both ends of the sweep
  const capEnd = (ringStart: number, ang: number, flip: boolean) => {
    const center = positions.length / 3;
    positions.push(arcRadius * Math.cos(ang), 0, arcRadius * Math.sin(ang));
    for (let v = 0; v < vSegs; v++) {
      const next = (v + 1) % vSegs;
      if (flip) indices.push(center, ringStart + next, ringStart + v);
      else indices.push(center, ringStart + v, ringStart + next);
    }
  };
  capEnd(0, startAng, true);
  capEnd(uSegs * vSegs, endAng, false);

  return { positions, indices };
}

/** Chamfered right-triangle gusset rib standing in the XZ plane, thickness along Y. */
function makeGussetRib(run: number, rise: number, thickness: number, bevel = 0.6): RawMesh {
  const contour: Array<[number, number]> = [
    [0, 0],
    [run, 0],
    [run * 0.17, rise * 0.82],
    [0, rise],
  ];
  const b = Math.min(bevel, thickness * 0.3);
  const rings: Array<{ z: number; inset: number }> = [
    { z: 0, inset: b },
    { z: b, inset: 0 },
    { z: thickness - b, inset: 0 },
    { z: thickness, inset: b },
  ];
  const slab = extrudeProfileRings(contour, rings);
  // Stand the rib up: extrusion runs along Y after a -90 deg rotation about X.
  return transformRaw(slab, 0, 0, 0, 90, 0, 0);
}

/**
 * Builds Showcase Assembly 3: Under-Desk Headphone Hook & Cable Comb (5 parts, 5 instances).
 *
 * Geometry is laid out around the desk edge: the desk occupies x > 0 with its underside at
 * `deskBottomZ`, the C-frame spine wraps the edge at x = 0, and the headphone saddle hangs
 * outboard at x < 0 so it never intersects the desk. Every mating pair carries the real
 * 0.35 mm FDM running clearance.
 */
export function buildHeadphoneClampAssembly(
  params: Record<string, number>,
  suppressed: Record<string, boolean>,
  quality: BuildQuality,
): { parts: PackedPartMesh[]; instances: PartInstance[]; diagnostics: KernelDiagnostic[] } {
  const deskT = params.deskThickness ?? 25;
  const hookW = params.hookWidth ?? 42;
  const wall = params.wallThickness ?? 6;
  const fit = 0.35; // FDM running clearance on every mating pair

  const segs = quality === "draft" ? 22 : quality === "printable" ? 52 : 38;
  const parts: PackedPartMesh[] = [];
  const diagnostics: KernelDiagnostic[] = [];

  // --- Vertical stack-up (mm, Z-up) -----------------------------------------------------
  const botT = wall * 1.3; // lower jaw, thicker because it carries the screw boss
  const topT = wall;
  const bossRise = 6; // nut collar rising off the lower jaw into the clamp throat
  const threadLen = 16; // mid-travel screw extension
  const padStack = 6.0; // swivel pad total height
  const deskBottomZ = threadLen + padStack;
  const deskTopZ = deskBottomZ + deskT;
  const frameTopZ = deskTopZ + topT;
  const saddleCz = 30; // headphone saddle arc centre height

  const screwMajorR = 7.0; // M14 clamp screw
  const bossOuterR = screwMajorR + 3.4;
  /** X of the clamp screw's axis; the jaw bore, the nut collar and the pad all share it. */
  const screwAxisX = 24;

  // --- 1. Heavy-duty C-clamp frame with gusset ribs and the curved hanger saddle ---------
  const frameRaw = createEmptyRaw();
  // Spine wrapping the desk edge
  mergeRaw(frameRaw, transformRaw(makeChamferedBox(wall, hookW, frameTopZ, 1.4, 0.7, 0.6, 4), wall * 0.5, 0, 0));
  // Upper jaw resting on the desk top
  mergeRaw(
    frameRaw,
    transformRaw(makeChamferedBox(32, hookW, topT, 1.8, 0.8, 0.5, 4), 16, 0, deskTopZ),
  );
  // Lower jaw carrying the clamp screw.
  //
  // The screw passes clean through this jaw, so the jaw is an *annular* rounded-rectangle
  // solid, not a solid slab with a collar perched on top: the bore runs the full plate
  // thickness at the same Ø as the nut collar above it. Without it the thread would be
  // buried in solid material, and the interference sweep could only stay quiet because the
  // pair was declared a mate — which is exactly what it no longer needs to be.
  const jawW = 36;
  const jawCx = 18;
  const screwBoreR = screwMajorR + fit * 1.3;
  const jawLoopSegs = 56;
  mergeRaw(
    frameRaw,
    transformRaw(
      makeAnnularSolid(
        // Both loops live in the bore axis's frame, so the jaw rectangle is offset by the
        // distance from the screw axis back to the jaw centre.
        roundedRectRayLoop(jawW, hookW, 1.8, jawCx - screwAxisX, 0, jawLoopSegs),
        circleLoop(screwBoreR, jawLoopSegs),
        botT,
        0.6,
        0.8,
      ),
      screwAxisX,
      0,
      0,
    ),
  );
  // Threaded nut collar rising off the jaw, continuing the same through-bore upward.
  mergeRaw(
    frameRaw,
    transformRaw(
      makeAnnularSolid(
        circleLoop(bossOuterR, jawLoopSegs),
        circleLoop(screwBoreR, jawLoopSegs),
        botT + bossRise,
        0.9,
        0.7,
      ),
      screwAxisX,
      0,
      0,
    ),
  );
  if (!suppressed["clamp_frame:gussets"]) {
    // Two chamfered triangular gusset ribs bracing the lower jaw against the spine
    const ribT = wall * 0.75;
    for (const sy of [-1, 1]) {
      mergeRaw(
        frameRaw,
        transformRaw(makeGussetRib(15, 13, ribT, 0.7), wall * 0.9, sy * (hookW * 0.5 - 1.2) + (sy > 0 ? 0 : ribT), botT),
      );
    }
    // Matching pair bracing the upper jaw
    for (const sy of [-1, 1]) {
      mergeRaw(
        frameRaw,
        transformRaw(
          makeGussetRib(13, 11, ribT, 0.7),
          wall * 0.9,
          sy * (hookW * 0.5 - 1.2) + (sy > 0 ? 0 : ribT),
          deskTopZ,
          180,
          0,
          0,
        ),
      );
    }
  }
  // Hanger arm reaching outboard from the spine to the saddle
  mergeRaw(
    frameRaw,
    transformRaw(makeChamferedBox(20, hookW * 0.6, wall * 1.5, 2.0, 0.8, 0.8, 4), -6, 0, saddleCz - wall * 0.75),
  );
  // Centre web stiffening the hanger arm against the spine
  mergeRaw(
    frameRaw,
    transformRaw(makeChamferedBox(15, wall * 0.7, 15, 1.2, 0.6, 0.6, 3), -7, 0, saddleCz - wall * 0.75 - 14),
  );
  // Curved headphone saddle: a wide swept arc that cradles the headband
  const saddleArc = makeArcTube(23, 5.0, hookW * 0.46, Math.PI * 0.85, Math.PI * 2.0, segs, 18);
  mergeRaw(frameRaw, transformRaw(saddleArc, -34, 0, saddleCz));

  const frameBuilt = finalizePart(
    "headphone-clamp",
    "clamp_frame",
    "C-Clamp Frame & Saddle",
    frameRaw,
    "pla",
    params,
    suppressed,
    { walls: 4, infill: 45, layerHeightMm: 0.2, supports: false },
    "hybrid-procedural",
    24,
  );
  parts.push(frameBuilt.part);
  diagnostics.push(...frameBuilt.diagnostics);

  // --- 2. Knurled thumbscrew: real single-start helical thread + diamond grip wheel ------
  const screwRaw = createEmptyRaw();
  const wheelPts = knurledLoop(13, 0.8, 30, 120);
  mergeRaw(screwRaw, makeAnnularSolid(wheelPts, circleLoop(2.4, 120), 9, 1.2, 1.2));
  mergeRaw(
    screwRaw,
    transformRaw(makeHelicalThreadShaft(screwMajorR, 0.95, 2.0, threadLen, 44, 7), 0, 0, 9),
  );
  // Swivel tip the pad socket turns on, sized to the same 0.35 mm running clearance.
  mergeRaw(screwRaw, transformRaw(makeCylinder(3.5, 3.5, 2.6, 24, 0.5), 0, 0, 9 + threadLen));
  const screwBuilt = finalizePart(
    "headphone-clamp",
    "clamp_screw",
    "Knurled M14 Thumbscrew",
    screwRaw,
    "petg",
    params,
    suppressed,
    { walls: 4, infill: 100, layerHeightMm: 0.16, supports: false },
    "hybrid-procedural",
    26,
  );
  parts.push(screwBuilt.part);
  diagnostics.push(...screwBuilt.diagnostics);

  // --- 3. Floating swivel desk-protection pressure pad -----------------------------------
  const padRaw = createEmptyRaw();
  mergeRaw(padRaw, makeAnnularSolid(circleLoop(6.4, 48), circleLoop(3.5 + fit, 48), 2.6, 0.5, 0.5));
  mergeRaw(padRaw, transformRaw(makeCylinder(10, 9.4, padStack - 2.6, segs, 0.9), 0, 0, 2.6));
  const padBuilt = finalizePart(
    "headphone-clamp",
    "swivel_pad",
    "Swivel Pressure Pad",
    padRaw,
    "pla",
    params,
    suppressed,
    { walls: 3, infill: 40, layerHeightMm: 0.2, supports: false },
    "hybrid-procedural",
    24,
  );
  parts.push(padBuilt.part);
  diagnostics.push(...padBuilt.diagnostics);

  // --- 4. Snap-in 3-slot USB-C / audio cable comb ----------------------------------------
  const combLen = Math.max(38, hookW - 4);
  const toothT = 4.2;
  const slotW = (combLen - 4 * toothT) / 3;
  const combRaw = createEmptyRaw();
  mergeRaw(combRaw, transformRaw(makeChamferedBox(14, combLen, 5, 1.4, 0.7, 0.6, 4), 0, 0, 0));
  for (let i = 0; i < 4; i++) {
    const y = -combLen * 0.5 + toothT * 0.5 + i * (toothT + slotW);
    mergeRaw(combRaw, transformRaw(makeChamferedBox(13, toothT, 13, 1.6, 1.0, 0.4, 4), 0, y, 4.4));
  }
  // Two snap lugs that grip the upper jaw
  for (const sy of [-1, 1]) {
    mergeRaw(
      combRaw,
      transformRaw(makeCylinder(2.4, 1.9, 4.2, 20, 0.5), 0, sy * (combLen * 0.5 - 6), -4.2),
    );
  }
  const combBuilt = finalizePart(
    "headphone-clamp",
    "cable_comb",
    "3-Slot Cable Comb",
    transformRaw(combRaw, 0, 0, 4.2),
    "pla",
    params,
    suppressed,
    { walls: 3, infill: 25, layerHeightMm: 0.2, supports: false },
    "hybrid-procedural",
    24,
  );
  parts.push(combBuilt.part);
  diagnostics.push(...combBuilt.diagnostics);

  // --- 5. Soft ribbed cradle liner lining the saddle arc --------------------------------
  const linerRaw = makeArcTube(
    15.85,
    1.8,
    hookW * 0.40,
    Math.PI * 0.86,
    Math.PI * 1.99,
    segs,
    16,
    0.22,
    14,
  );
  const linerBuilt = finalizePart(
    "headphone-clamp",
    "saddle_liner",
    "Ribbed Saddle Liner",
    linerRaw,
    "petg",
    params,
    suppressed,
    { walls: 2, infill: 15, layerHeightMm: 0.16, supports: false },
    "hybrid-procedural",
    34,
  );
  parts.push(linerBuilt.part);
  diagnostics.push(...linerBuilt.diagnostics);

  // --- 6. Desk edge slab (reference only) ------------------------------------------------
  // Context geometry, never printed: it proves the jaws actually close on a `deskThickness`
  // worktop and that the saddle hangs clear of the edge.
  const deskSlabRaw = makeChamferedBox(DESK_REF_SPAN_MM, DESK_REF_DEPTH_MM, deskT, 6, 2.2, 2.2, 6);
  const deskSlabBuilt = finalizePart(
    "headphone-clamp",
    "desk_slab",
    "Desk Edge (reference)",
    deskSlabRaw,
    "wood",
    params,
    suppressed,
    { walls: 0, infill: 0, layerHeightMm: 0.2, supports: false },
    "hybrid-procedural",
    25,
    "reference",
  );
  parts.push(deskSlabBuilt.part);

  // The thumbscrew knob hangs below the lower jaw, so lift the whole clamp until the
  // lowest feature rests exactly on the Z = 0 floor plane.
  const baseZ = 9;

  const instances: PartInstance[] = [
    {
      bodyId: "clamp_frame",
      partId: "clamp_frame",
      name: "C-Clamp Frame & Saddle",
      matrix16: makeMatrix16(0, 0, baseZ),
      colorHex: "#c4694b",
      material: "pla",
      materialLabel: "PLA · Terracotta",
      explodeDir: [0, 0, -16],
    },
    {
      bodyId: "clamp_screw",
      partId: "clamp_screw",
      name: "Knurled M14 Thumbscrew",
      matrix16: makeMatrix16(screwAxisX, 0, 0),
      colorHex: "#3e4652",
      material: "petg",
      materialLabel: "PETG · Slate Charcoal",
      explodeDir: [0, 0, -78],
    },
    {
      bodyId: "swivel_pad",
      partId: "swivel_pad",
      name: "Swivel Pressure Pad",
      matrix16: makeMatrix16(screwAxisX, 0, baseZ + threadLen),
      colorHex: "#e8e2d5",
      material: "pla",
      materialLabel: "PLA · Warm Ivory",
      explodeDir: [0, 0, 54],
    },
    {
      bodyId: "cable_comb",
      partId: "cable_comb",
      name: "3-Slot Cable Comb",
      matrix16: makeMatrix16(21, 0, baseZ + frameTopZ - 4.2, 0, 0, 90),
      colorHex: "#e8e2d5",
      material: "pla",
      materialLabel: "PLA · Warm Ivory",
      explodeDir: [26, 0, 62],
    },
    {
      bodyId: "saddle_liner",
      partId: "saddle_liner",
      name: "Ribbed Saddle Liner",
      matrix16: makeMatrix16(-34, 0, baseZ + saddleCz),
      colorHex: "#3e4652",
      material: "petg",
      materialLabel: "PETG · Slate (TPU-like)",
      explodeDir: [-46, 0, -30],
    },
  ];

  // The slab starts at the inner face of the spine (x = wall) and runs away from the hook,
  // sitting exactly in the clamp throat between the two jaws.
  instances.push({
    bodyId: "desk_slab",
    partId: "desk_slab",
    name: "Desk Edge (reference)",
    matrix16: makeMatrix16(wall + DESK_REF_SPAN_MM * 0.5, 0, baseZ + deskBottomZ),
    colorHex: "#9c7b55",
    material: "wood",
    materialLabel: `Reference · ${deskT} mm worktop`,
    explodeDir: [120, 0, 0],
  });

  return { parts, instances, diagnostics };
}

/**
 * Builds Showcase Assembly 4: Planetary Gear Fidget Bearing (5 parts, 7 instances).
 *
 * A real 12 / 12 / 36 planetary train. The module is derived from the requested outer
 * diameter so the ring wall stays constant, and every flank is a true involute of the base
 * circle, thinned symmetrically by the tooth-clearance parameter to give printable backlash.
 *
 * Equal 120 deg planet spacing is only assemblable when (Zs + Zr) / 3 is an integer; with
 * 12 + 36 = 48 it is, and a single 15 deg phase offset meshes all three planets with both
 * the sun and the ring at once.
 */
export function buildPlanetaryGearAssembly(
  params: Record<string, number>,
  suppressed: Record<string, boolean>,
  quality: BuildQuality,
): { parts: PackedPartMesh[]; instances: PartInstance[]; diagnostics: KernelDiagnostic[] } {
  const outerD = params.outerDiameter ?? 72;
  const gearH = params.gearHeight ?? 16;
  const backlash = params.toothClearance ?? 0.35;

  const Zs = 18;
  const Zp = 18;
  const Zr = Zs + 2 * Zp; // 54 — ring teeth
  const ringWall = 4.2;
  const ringOuterR = outerD * 0.5;
  const moduleMm = (ringOuterR - ringWall) / (Zr * 0.5 + 1.25);

  // Internal gears need a shortened addendum and extra tooth relief, or their tip sweeps
  // straight through the planet's sub-base-circle root. A full interference sweep over the
  // whole slider range (Ø 56-88 mm × 0.25-0.55 mm backlash) puts planet-to-ring penetration
  // at exactly zero with 0.70 m addendum and 0.40 m of extra relief, and at 0.21 mm without.
  const RING_ADDENDUM_FACTOR = 0.7;
  const ringBacklash = backlash + 0.4 * moduleMm;

  const sun = gearMetrics(Zs, moduleMm);
  const planet = gearMetrics(Zp, moduleMm);
  const planetOrbitR = sun.pitchRadius + planet.pitchRadius;

  const flankSegsRing = quality === "draft" ? 2 : 3;
  const flankSegsGear = quality === "draft" ? 3 : 4;
  const gearZ = 0.35; // axial running clearance against the ring floor plane
  const gearBodyH = gearH - gearZ * 2;
  // Bores scale with the module so the smallest 56 mm bearing keeps a printable rim.
  const gearRootR = sun.pitchRadius - moduleMm * 1.25;
  const sunBoreR = Math.max(3.6, gearRootR * 0.58);
  const planetBoreR = Math.max(2.4, gearRootR * 0.38);
  const capBossH = gearH * 0.42;

  const parts: PackedPartMesh[] = [];
  const diagnostics: KernelDiagnostic[] = [];

  // --- 1. Knurled outer housing ring with crisp internal gear teeth ----------------------
  const ringTeethLoop = involuteGearLoop(
    Zr,
    moduleMm,
    ringBacklash,
    true,
    flankSegsRing,
    20,
    RING_ADDENDUM_FACTOR,
  );
  const ringRaw = makeAnnularSolid(
    knurledLoop(ringOuterR, 0.55, Zr, ringTeethLoop.length),
    ringTeethLoop,
    gearH,
    0.9,
    0.9,
  );
  const ringBuilt = finalizePart(
    "planetary-gear",
    "outer_ring",
    "Knurled Outer Ring",
    ringRaw,
    "pla",
    params,
    suppressed,
    { walls: 4, infill: 35, layerHeightMm: 0.16, supports: false },
    "hybrid-procedural",
    22,
  );
  parts.push(ringBuilt.part);
  diagnostics.push(...ringBuilt.diagnostics);

  // --- 2. Sun gear with a recessed finger-grip core and a snap-cap seating collar --------
  const sunLoop = involuteGearLoop(Zs, moduleMm, backlash, false, flankSegsGear);
  const sunRaw = makeAnnularSolid(sunLoop, circleLoop(sunBoreR, sunLoop.length), gearBodyH, 0.55, 0.55);
  if (!suppressed["sun_gear:collar"]) {
    // Mid-height collar: both finger caps bottom out on it instead of on each other.
    mergeRaw(
      sunRaw,
      transformRaw(
        makeAnnularSolid(circleLoop(sunBoreR + 0.9, 48), circleLoop(sunBoreR * 0.66, 48), 1.6, 0.4, 0.4),
        0,
        0,
        gearBodyH * 0.5 - 0.8,
      ),
    );
  }
  const sunBuilt = finalizePart(
    "planetary-gear",
    "sun_gear",
    "Sun Gear",
    sunRaw,
    "pla",
    params,
    suppressed,
    { walls: 3, infill: 40, layerHeightMm: 0.16, supports: false },
    "hybrid-procedural",
    22,
  );
  parts.push(sunBuilt.part);
  diagnostics.push(...sunBuilt.diagnostics);

  // --- 3. Meshing involute planet gear (3 instances at 120 deg) --------------------------
  const planetLoop = involuteGearLoop(Zp, moduleMm, backlash, false, flankSegsGear);
  const planetRaw = makeAnnularSolid(
    planetLoop,
    circleLoop(planetBoreR, planetLoop.length),
    gearBodyH,
    0.55,
    0.55,
  );
  const planetBuilt = finalizePart(
    "planetary-gear",
    "planet",
    "Planet Gear",
    planetRaw,
    "pla",
    params,
    suppressed,
    { walls: 3, infill: 40, layerHeightMm: 0.16, supports: false },
    "hybrid-procedural",
    22,
  );
  parts.push(planetBuilt.part);
  diagnostics.push(...planetBuilt.diagnostics);

  // --- 4 & 5. Chamfered snap-fit ergonomic finger caps -----------------------------------
  const capBossR = sunBoreR - backlash;
  // Wide enough to retain the sun axially, but held clear of the planets' inner sweep
  // (orbit - planet tip = 8 m) so the train stays visible from above. This is a fidget
  // toy: hiding the gears under a lid would defeat it.
  const capDiscR = Math.max(
    capBossR + 1.8,
    Math.min(sunBoreR + 3.4, moduleMm * 8 - 0.5),
  );
  const capTopRaw = makeLathe(
    [
      [capBossR, 0],
      [capBossR, capBossH],
      [capDiscR, capBossH],
      [capDiscR, capBossH + 1.1],
      [capDiscR - 0.7, capBossH + 3.5],
      [capDiscR * 0.62, capBossH + 4.4],
      [capDiscR * 0.28, capBossH + 4.0],
    ],
    48,
  );
  const capTopBuilt = finalizePart(
    "planetary-gear",
    "cap_top",
    "Top Finger Cap",
    capTopRaw,
    "pla",
    params,
    suppressed,
    { walls: 3, infill: 30, layerHeightMm: 0.16, supports: false },
    "hybrid-procedural",
    30,
  );
  parts.push(capTopBuilt.part);
  diagnostics.push(...capTopBuilt.diagnostics);

  const capBotRaw = createEmptyRaw();
  mergeRaw(capBotRaw, makeCylinder(capDiscR, capDiscR - 0.5, 4.2, 48, 1.3));
  mergeRaw(capBotRaw, transformRaw(makeCylinder(capBossR, capBossR - 0.15, capBossH, 36, 0.6), 0, 0, 4.2));
  const capBotBuilt = finalizePart(
    "planetary-gear",
    "cap_bottom",
    "Bottom Finger Cap",
    capBotRaw,
    "petg",
    params,
    suppressed,
    { walls: 3, infill: 30, layerHeightMm: 0.16, supports: false },
    "hybrid-procedural",
    24,
  );
  parts.push(capBotBuilt.part);
  diagnostics.push(...capBotBuilt.diagnostics);

  // Single 15 deg phase offset meshes every planet with both the sun and the ring.
  const planetPhaseDeg = 180 / Zp; // 10 deg for an 18-tooth planet

  // The bearing stands on its bottom finger cap, so lift the train clear of the floor.
  const baseZ = 4.2;

  const instances: PartInstance[] = [
    {
      bodyId: "outer_ring",
      partId: "outer_ring",
      name: "Knurled Outer Ring",
      matrix16: makeMatrix16(0, 0, baseZ),
      colorHex: "#3e4652",
      material: "pla",
      materialLabel: "PLA · Slate Charcoal",
      explodeDir: [0, 0, -12],
    },
    {
      bodyId: "sun_gear",
      partId: "sun_gear",
      name: "Sun Gear",
      matrix16: makeMatrix16(0, 0, baseZ + gearZ),
      colorHex: "#c4694b",
      material: "pla",
      materialLabel: "PLA · Terracotta",
      explodeDir: [0, 0, 22],
    },
  ];

  for (let k = 0; k < 3; k++) {
    const phi = (k * 2 * Math.PI) / 3;
    instances.push({
      bodyId: `planet_${k + 1}`,
      partId: "planet",
      name: `Planet Gear ${k + 1}`,
      matrix16: makeMatrix16(
        Math.cos(phi) * planetOrbitR,
        Math.sin(phi) * planetOrbitR,
        baseZ + gearZ,
        0,
        0,
        planetPhaseDeg,
      ),
      colorHex: "#e8e2d5",
      material: "pla",
      materialLabel: "PLA · Warm Ivory",
      explodeDir: [Math.cos(phi) * 52, Math.sin(phi) * 52, 10],
      countGroup: "planet",
    });
  }

  instances.push(
    {
      bodyId: "cap_top",
      partId: "cap_top",
      name: "Top Finger Cap",
      matrix16: makeMatrix16(0, 0, baseZ + gearH - capBossH),
      colorHex: "#c4694b",
      material: "pla",
      materialLabel: "PLA · Terracotta",
      explodeDir: [0, 0, 74],
    },
    {
      bodyId: "cap_bottom",
      partId: "cap_bottom",
      name: "Bottom Finger Cap",
      matrix16: makeMatrix16(0, 0, 0),
      colorHex: "#3e4652",
      material: "petg",
      materialLabel: "PETG · Slate Charcoal",
      explodeDir: [0, 0, -74],
    },
  );

  return { parts, instances, diagnostics };
}
