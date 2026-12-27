// Pure, testable Native FDM Printability & Multi-Plate Nesting Engine.
// Used by both `src/workers/print-check.worker.ts` and Node unit tests.
//
// Features:
// - True half-edge watertightness verification
// - Optimal flat print-bed orientation derived from largest planar faces
// - Z-aware overhang & ledge/bridge detection (overhangs high above a floor plate are NOT
//   falsely exempted by bed-level geometry; bridges require anchors at the same Z band)
// - Strict >= 14 mm clearance 2D multi-plate shelf-row nesting honoring printer keep-out zones

import type {
  BedPlacement,
  PrintCheckRequest,
  PrintCheckResponse,
  SupportPillar,
} from "@/workers/protocol";

const OVERHANG_DEG = 60;
const COS_OVERHANG = Math.cos((OVERHANG_DEG * Math.PI) / 180);
const BRIDGE_MAX_MM = 50;
const LEDGE_EXEMPT_MM = 2.0;
const PART_GAP_MM = 14.0; // Strict >= 12 mm clearance between every nested part
const Z_BAND_BELOW_MM = 2.6;
const Z_BAND_ABOVE_MM = 1.8;

export interface AnalyzedPart {
  bodyId: string;
  partId: string;
  name: string;
  colorHex: string;
  layFlatRotDeg: [number, number, number];
  footprintMm: [number, number];
  heightMm: number;
  isWatertight: boolean;
  needsSupport: boolean;
  overhangAreaMm2: number;
  bridgedAreaMm2: number;
  contactAreaMm2: number;
  bedFaceAreaMm2: number;
  optimalNormal: [number, number, number];
  topNormals: Array<[number, number, number]>;
  supportPillars: SupportPillar[];
  /** Number of disconnected mesh shells in this part (>1 may indicate floating islands). */
  componentCount?: number;
  /** Number of disconnected shells that sit strictly above the build plate (floating). */
  floatingComponentCount?: number;
  /** Estimated minimum wall thickness in mm (`null` when unmeasurable — never falsely reported as good). */
  minWallMm?: number | null;
  warnings: string[];
}

export function rotatePointXYZ(
  x: number,
  y: number,
  z: number,
  rotDeg: [number, number, number],
): [number, number, number] {
  const [rxD, ryD, rzD] = rotDeg;
  let px = x, py = y, pz = z;
  if (rxD !== 0) {
    const r = (rxD * Math.PI) / 180;
    const c = Math.cos(r), s = Math.sin(r);
    const ny = py * c - pz * s;
    const nz = py * s + pz * c;
    py = ny; pz = nz;
  }
  if (ryD !== 0) {
    const r = (ryD * Math.PI) / 180;
    const c = Math.cos(r), s = Math.sin(r);
    const nx = px * c + pz * s;
    const nz = -px * s + pz * c;
    px = nx; pz = nz;
  }
  if (rzD !== 0) {
    const r = (rzD * Math.PI) / 180;
    const c = Math.cos(r), s = Math.sin(r);
    const nx = px * c - py * s;
    const ny = px * s + py * c;
    px = nx; py = ny;
  }
  return [px, py, pz];
}

const LAY_FLAT_CANDIDATES: Array<[number, number, number]> = [
  [0, 0, 0],
  [180, 0, 0],
  [-90, 0, 0],
  [90, 0, 0],
  [0, 90, 0],
  [0, -90, 0],
];

const RAD2DEG = 180 / Math.PI;

export function rotationSeatingNormal(n: [number, number, number]): [number, number, number] {
  const [nx, ny, nz] = n;
  const len = Math.hypot(nx, ny, nz) || 1;
  const ux = nx / len, uy = ny / len, uz = nz / len;
  if (uz < -0.9999) return [0, 0, 0];
  const m = Math.hypot(uy, uz);
  const rx = m < 1e-6 ? 0 : Math.atan2(uy, uz) * RAD2DEG;
  const ry = Math.atan2(ux, -m) * RAD2DEG;
  return [Number(rx.toFixed(3)), Number(ry.toFixed(3)), 0];
}

/**
 * Only lock orientation for the built-in sculpted desk figurine showcase parts — never
 * match arbitrary custom part names like `bottle_cap`, `bolt_head`, or `front_face`.
 */
const SHOWCASE_FIGURINE_PART_IDS = new Set([
  "pedestal",
  "overalls",
  "shirt",
  "head",
  "cap",
  "face",
  "figurine_pedestal",
  "figurine_overalls",
  "figurine_shirt",
  "figurine_head",
  "figurine_cap",
  "figurine_face",
]);

export function isOrientationLockedPart(partId: string): boolean {
  const norm = partId.trim().toLowerCase();
  return SHOWCASE_FIGURINE_PART_IDS.has(norm) || norm.startsWith("desk-figurine:");
}

function orientationScore(a: AnalyzedPart): number {
  return (
    a.bedFaceAreaMm2 * 3 +
    Math.min(900, a.contactAreaMm2) +
    (a.needsSupport ? 0 : 700) -
    a.overhangAreaMm2 * 0.25 -
    a.heightMm * 30
  );
}

/**
 * Checks whether grid cell `(gx, gy)` contains solid geometry around height `zRel`
 * (either touching the bed when `zRel <= 1.6`, or with a triangle surface within the
 * vertical tolerance band `[zRel - Z_BAND_BELOW_MM, zRel + Z_BAND_ABOVE_MM]`).
 */
function hasSolidSupportAtHeight(
  cellHeights: number[][] | undefined,
  colsX: number,
  colsY: number,
  gx: number,
  gy: number,
  zRel: number,
): boolean {
  if (!cellHeights || gx < 0 || gx >= colsX || gy < 0 || gy >= colsY) return false;
  const hs = cellHeights[gy * colsX + gx];
  if (!hs || hs.length === 0) return false;
  const lo = zRel - Z_BAND_BELOW_MM;
  const hi = zRel + Z_BAND_ABOVE_MM;
  for (let i = 0; i < hs.length; i++) {
    const h = hs[i];
    if (h >= lo && h <= hi) return true;
  }
  return false;
}

/** Finds the highest solid surface strictly below `zRel` at `(gx, gy)` for pillar seating. */
function findSupportBaseZ(
  cellHeights: number[][],
  colsX: number,
  gx: number,
  gy: number,
  zRel: number,
): number {
  const hs = cellHeights[gy * colsX + gx];
  if (!hs || hs.length === 0) return 0;
  let baseZ = 0;
  for (let i = 0; i < hs.length; i++) {
    const h = hs[i];
    if (h < zRel - 0.8 && h > baseZ) {
      baseZ = h;
    }
  }
  return baseZ;
}

export function analyzePartInOrientation(
  part: PrintCheckRequest["parts"][number],
  layFlatRotDeg: [number, number, number],
): AnalyzedPart {
  const pos = part.positions;
  const idx = part.indices;
  const triCount = Math.floor(idx.length / 3);

  const vCount = Math.floor(pos.length / 3);
  const rotPos = new Float32Array(pos.length);
  let x0 = Infinity, y0 = Infinity, z0 = Infinity;
  let x1 = -Infinity, y1 = -Infinity, z1 = -Infinity;
  for (let i = 0; i < vCount; i++) {
    const [rx, ry, rz] = rotatePointXYZ(pos[i * 3], pos[i * 3 + 1], pos[i * 3 + 2], layFlatRotDeg);
    rotPos[i * 3] = rx;
    rotPos[i * 3 + 1] = ry;
    rotPos[i * 3 + 2] = rz;
    if (rx < x0) x0 = rx;
    if (ry < y0) y0 = ry;
    if (rz < z0) z0 = rz;
    if (rx > x1) x1 = rx;
    if (ry > y1) y1 = ry;
    if (rz > z1) z1 = rz;
  }

  const spanX = Math.max(4, x1 - x0);
  const spanY = Math.max(4, y1 - y0);
  const spanZ = Math.max(2, z1 - z0);

  // True half-edge watertight check (quantized spatial vertices)
  const vMap = new Map<string, number>();
  const remap = new Uint32Array(vCount);
  let nextCanon = 0;
  for (let i = 0; i < vCount; i++) {
    const k = `${Math.round(rotPos[i * 3] * 1e3)},${Math.round(rotPos[i * 3 + 1] * 1e3)},${Math.round(rotPos[i * 3 + 2] * 1e3)}`;
    let id = vMap.get(k);
    if (id === undefined) {
      id = nextCanon++;
      vMap.set(k, id);
    }
    remap[i] = id;
  }

  const edgeCounts = new Map<string, number>();
  const normalArea = new Map<string, { area: number; n: [number, number, number] }>();
  let contactAreaMm2 = 0;
  let bedFaceAreaMm2 = 0;
  let rawOverhangAreaMm2 = 0;
  let bridgedAreaMm2 = 0;

  const gridStep = Math.max(2.4, Math.max(spanX, spanY) / 36);
  const colsX = Math.max(4, Math.min(40, Math.ceil(spanX / gridStep)));
  const colsY = Math.max(4, Math.min(40, Math.ceil(spanY / gridStep)));
  // Per-cell quantized Z heights (in 1 mm buckets) of non-overhang / vertical / upward
  // solid surfaces so overhangs are tested against material at their OWN Z height.
  const solidZColumns: number[][] = Array.from({ length: colsX * colsY }, () => []);
  const overhangCells: Array<{ cx: number; cy: number; z: number; x: number; y: number; area: number }> = [];

  const recordSolidHeight = (gx: number, gy: number, zMinRel: number, zMaxRel: number) => {
    const bucket = solidZColumns[gy * colsX + gx];
    const startMm = Math.max(0, Math.floor(zMinRel));
    const endMm = Math.max(startMm, Math.ceil(zMaxRel));
    // Sample every 1.5 mm along tall vertical walls so bridges/ledges find wall anchors at any Z
    const step = endMm - startMm > 12 ? 2 : 1;
    for (let z = startMm; z <= endMm; z += step) {
      if (bucket.length < 180 && !bucket.includes(z)) {
        bucket.push(z);
      }
    }
    if (bucket.length < 180 && !bucket.includes(endMm)) {
      bucket.push(endMm);
    }
  };

  for (let t = 0; t < triCount; t++) {
    const aIdx = remap[idx[t * 3]];
    const bIdx = remap[idx[t * 3 + 1]];
    const cIdx = remap[idx[t * 3 + 2]];
    const pairs: [number, number][] = [[aIdx, bIdx], [bIdx, cIdx], [cIdx, aIdx]];
    for (const [u, v] of pairs) {
      if (u === v) continue;
      const lo = u < v ? u : v;
      const hi = u < v ? v : u;
      const ek = `${lo}_${hi}`;
      edgeCounts.set(ek, (edgeCounts.get(ek) ?? 0) + 1);
    }

    const i0 = idx[t * 3] * 3;
    const i1 = idx[t * 3 + 1] * 3;
    const i2 = idx[t * 3 + 2] * 3;
    const ax = rotPos[i0], ay = rotPos[i0 + 1], az = rotPos[i0 + 2];
    const bx = rotPos[i1], by = rotPos[i1 + 1], bz = rotPos[i1 + 2];
    const cx = rotPos[i2], cy = rotPos[i2 + 1], cz = rotPos[i2 + 2];

    const e1x = bx - ax, e1y = by - ay, e1z = bz - az;
    const e2x = cx - ax, e2y = cy - ay, e2z = cz - az;
    const nx = e1y * e2z - e1z * e2y;
    const ny = e1z * e2x - e1x * e2z;
    const nz = e1x * e2y - e1y * e2x;
    const len = Math.hypot(nx, ny, nz);
    if (len < 1e-6) continue;

    const area = len * 0.5;
    const unx = nx / len, uny = ny / len, unz = nz / len;

    if (unz < -0.95) bedFaceAreaMm2 += area;

    const nk = `${Math.round(unx * 6)},${Math.round(uny * 6)},${Math.round(unz * 6)}`;
    const bkt = normalArea.get(nk);
    if (bkt) bkt.area += area;
    else normalArea.set(nk, { area, n: [unx, uny, unz] });

    const meanZ = (az + bz + cz) / 3;
    const minTriZ = Math.min(az, bz, cz) - z0;
    const maxTriZ = Math.max(az, bz, cz) - z0;
    const zRel = meanZ - z0;
    const meanX = (ax + bx + cx) / 3;
    const meanY = (ay + by + cy) / 3;
    const gx = Math.max(0, Math.min(colsX - 1, Math.floor((meanX - x0) / gridStep)));
    const gy = Math.max(0, Math.min(colsY - 1, Math.floor((meanY - y0) / gridStep)));

    const isSteepOverhang = unz < -COS_OVERHANG && zRel > 2.2;

    if (!isSteepOverhang) {
      // Rasterize bounding cells of non-overhang triangles (walls, upward faces, bed faces)
      // into the Z-height columns so tall thin walls & broad horizontal floors register accurately.
      const gMinX = Math.max(0, Math.min(colsX - 1, Math.floor((Math.min(ax, bx, cx) - x0) / gridStep)));
      const gMaxX = Math.max(0, Math.min(colsX - 1, Math.floor((Math.max(ax, bx, cx) - x0) / gridStep)));
      const gMinY = Math.max(0, Math.min(colsY - 1, Math.floor((Math.min(ay, by, cy) - y0) / gridStep)));
      const gMaxY = Math.max(0, Math.min(colsY - 1, Math.floor((Math.max(ay, by, cy) - y0) / gridStep)));
      const spanCells = (gMaxX - gMinX + 1) * (gMaxY - gMinY + 1);
      if (spanCells <= 1600) {
        const isLargeFlat = spanCells > 16 && maxTriZ - minTriZ < 1.5;
        for (let yy = gMinY; yy <= gMaxY; yy++) {
          for (let xx = gMinX; xx <= gMaxX; xx++) {
            if (isLargeFlat) {
              // Point-in-triangle XY test so diagonal faces don't fill outside their triangle
              const px = x0 + (xx + 0.5) * gridStep;
              const py = y0 + (yy + 0.5) * gridStep;
              const d1 = (px - bx) * (ay - by) - (ax - bx) * (py - by);
              const d2 = (px - cx) * (by - cy) - (bx - cx) * (py - cy);
              const d3 = (px - ax) * (cy - ay) - (cx - ax) * (py - ay);
              const hasNeg = d1 < -1e-4 || d2 < -1e-4 || d3 < -1e-4;
              const hasPos = d1 > 1e-4 || d2 > 1e-4 || d3 > 1e-4;
              if (hasNeg && hasPos) continue;
            }
            recordSolidHeight(xx, yy, minTriZ, maxTriZ);
          }
        }
      } else {
        recordSolidHeight(gx, gy, minTriZ, maxTriZ);
      }
    }

    if (unz < -0.9 && zRel < 0.8) {
      contactAreaMm2 += area;
    } else if (isSteepOverhang) {
      rawOverhangAreaMm2 += area;
      // Sub-sample large overhang triangles onto grid cells so a single big horizontal
      // ceiling triangle (2 triangles covering 2000 mm²) is properly counted & pillared!
      const gMinX = Math.max(0, Math.min(colsX - 1, Math.floor((Math.min(ax, bx, cx) - x0) / gridStep)));
      const gMaxX = Math.max(0, Math.min(colsX - 1, Math.floor((Math.max(ax, bx, cx) - x0) / gridStep)));
      const gMinY = Math.max(0, Math.min(colsY - 1, Math.floor((Math.min(ay, by, cy) - y0) / gridStep)));
      const gMaxY = Math.max(0, Math.min(colsY - 1, Math.floor((Math.max(ay, by, cy) - y0) / gridStep)));
      const spanCells = (gMaxX - gMinX + 1) * (gMaxY - gMinY + 1);
      if (spanCells > 1 && spanCells <= 144) {
        const perCellArea = area / spanCells;
        for (let yy = gMinY; yy <= gMaxY; yy++) {
          for (let xx = gMinX; xx <= gMaxX; xx++) {
            overhangCells.push({
              cx: xx,
              cy: yy,
              z: zRel,
              x: x0 + (xx + 0.5) * gridStep,
              y: y0 + (yy + 0.5) * gridStep,
              area: perCellArea,
            });
          }
        }
      } else {
        overhangCells.push({ cx: gx, cy: gy, z: zRel, x: meanX, y: meanY, area });
      }
    }
  }

  let openEdges = 0;
  for (const cnt of edgeCounts.values()) {
    if (cnt === 1) openEdges++;
  }
  const isWatertight = triCount >= 12 && openEdges === 0;

  // Connected-component floating island detection over canonical vertices
  const parent = new Int32Array(nextCanon);
  for (let i = 0; i < nextCanon; i++) parent[i] = i;
  const findRoot = (x: number): number => {
    let r = x;
    while (parent[r] !== r) r = parent[r];
    let cur = x;
    while (parent[cur] !== r) {
      const nxt = parent[cur];
      parent[cur] = r;
      cur = nxt;
    }
    return r;
  };
  const unionRoot = (a: number, b: number) => {
    const ra = findRoot(a);
    const rb = findRoot(b);
    if (ra !== rb) parent[ra] = rb;
  };
  for (let t = 0; t < triCount; t++) {
    const a = remap[idx[t * 3]];
    const b = remap[idx[t * 3 + 1]];
    const c = remap[idx[t * 3 + 2]];
    unionRoot(a, b);
    unionRoot(b, c);
  }
  const compMinZ = new Map<number, number>();
  for (let i = 0; i < vCount; i++) {
    const r = findRoot(remap[i]);
    const vz = rotPos[i * 3 + 2];
    const prev = compMinZ.get(r);
    if (prev === undefined || vz < prev) compMinZ.set(r, vz);
  }
  const componentCount = compMinZ.size;
  let floatingComponentCount = 0;
  for (const minCompZ of compMinZ.values()) {
    if (minCompZ - z0 > 0.6) floatingComponentCount++;
  }

  // Exact Möller–Trumbore inward-normal ray casting for minimum wall thickness estimation
  // (sampled up to 48 faces against opposite-facing triangles; returns null when unmeasurable).
  let minWallMm: number | null = null;
  if (triCount >= 12) {
    const triData: Array<{
      ax: number; ay: number; az: number;
      e1x: number; e1y: number; e1z: number;
      e2x: number; e2y: number; e2z: number;
      cx: number; cy: number; cz: number;
      nx: number; ny: number; nz: number;
    }> = [];
    const stride = Math.max(1, Math.floor(triCount / 320));
    for (let t = 0; t < triCount; t += stride) {
      const i0 = idx[t * 3] * 3;
      const i1 = idx[t * 3 + 1] * 3;
      const i2 = idx[t * 3 + 2] * 3;
      const ax = rotPos[i0], ay = rotPos[i0 + 1], az = rotPos[i0 + 2];
      const bx = rotPos[i1], by = rotPos[i1 + 1], bz = rotPos[i1 + 2];
      const cx = rotPos[i2], cy = rotPos[i2 + 1], cz = rotPos[i2 + 2];
      const e1x = bx - ax, e1y = by - ay, e1z = bz - az;
      const e2x = cx - ax, e2y = cy - ay, e2z = cz - az;
      const nx = e1y * e2z - e1z * e2y;
      const ny = e1z * e2x - e1x * e2z;
      const nz = e1x * e2y - e1y * e2x;
      const l = Math.hypot(nx, ny, nz);
      if (l < 1e-5) continue;
      triData.push({
        ax, ay, az, e1x, e1y, e1z, e2x, e2y, e2z,
        cx: (ax + bx + cx) / 3,
        cy: (ay + by + cy) / 3,
        cz: (az + bz + cz) / 3,
        nx: nx / l,
        ny: ny / l,
        nz: nz / l,
      });
    }
    const sampleStep = Math.max(1, Math.floor(triData.length / 48));
    let bestThin = Infinity;
    for (let i = 0; i < triData.length; i += sampleStep) {
      const a = triData[i];
      // Cast ray from slightly inside centroid along inward normal (-a.n)
      const dx = -a.nx, dy = -a.ny, dz = -a.nz;
      const ox = a.cx + dx * 1e-3, oy = a.cy + dy * 1e-3, oz = a.cz + dz * 1e-3;
      let nearestOpp = Infinity;
      for (let j = 0; j < triData.length; j++) {
        if (i === j) continue;
        const b = triData[j];
        // Opposite-facing surface (normal dot < -0.5)
        if (a.nx * b.nx + a.ny * b.ny + a.nz * b.nz > -0.5) continue;
        const px = dy * b.e2z - dz * b.e2y;
        const py = dz * b.e2x - dx * b.e2z;
        const pz = dx * b.e2y - dy * b.e2x;
        const det = b.e1x * px + b.e1y * py + b.e1z * pz;
        if (Math.abs(det) < 1e-7) continue;
        const invDet = 1 / det;
        const tx = ox - b.ax, ty = oy - b.ay, tz = oz - b.az;
        const u = (tx * px + ty * py + tz * pz) * invDet;
        if (u < -1e-4 || u > 1 + 1e-4) continue;
        const qx = ty * b.e1z - tz * b.e1y;
        const qy = tz * b.e1x - tx * b.e1z;
        const qz = tx * b.e1y - ty * b.e1x;
        const v = (dx * qx + dy * qy + dz * qz) * invDet;
        if (v < -1e-4 || u + v > 1 + 1e-4) continue;
        const tHit = (b.e2x * qx + b.e2y * qy + b.e2z * qz) * invDet;
        if (tHit > 0.08 && tHit < nearestOpp) {
          nearestOpp = tHit;
        }
      }
      if (nearestOpp < bestThin) bestThin = nearestOpp;
    }
    if (Number.isFinite(bestThin) && bestThin < Math.max(spanX, spanY, spanZ) * 1.1) {
      minWallMm = Number(bestThin.toFixed(2));
    }
  }

  // 24-direction 50 mm bridge exemption & 2 mm ledge exemption — tested at the overhang's OWN Z!
  const dirs24: Array<[number, number]> = Array.from({ length: 24 }, (_, k) => {
    const a = (k / 24) * Math.PI * 2;
    return [Math.cos(a), Math.sin(a)];
  });

  const supportPillars: SupportPillar[] = [];
  const pillarSeen = new Set<string>();
  let unsupportedAreaMm2 = 0;
  let bridgedAreaRaw = 0;
  let unsupportedCount = 0;

  for (const cell of overhangCells) {
    // 2 mm ledge exemption: adjacent wall/solid MUST exist at this overhang's height `cell.z`
    let nearSupport = false;
    const ledgeCells = Math.max(1, Math.floor(LEDGE_EXEMPT_MM / gridStep));
    for (let dy = -ledgeCells; dy <= ledgeCells && !nearSupport; dy++) {
      for (let dx = -ledgeCells; dx <= ledgeCells; dx++) {
        if (dx === 0 && dy === 0) continue;
        if (hasSolidSupportAtHeight(solidZColumns, colsX, colsY, cell.cx + dx, cell.cy + dy, cell.z)) {
          nearSupport = true;
          break;
        }
      }
    }
    if (nearSupport) continue;

    // 50 mm bridge exemption: opposite anchors must BOTH have solid walls at `cell.z`
    let isBridged = false;
    const maxSteps = Math.ceil(BRIDGE_MAX_MM / (2 * gridStep));
    for (let d = 0; d < 12; d++) {
      const [dx, dy] = dirs24[d];
      let hitPos = false;
      let hitNeg = false;
      for (let s = 1; s <= maxSteps; s++) {
        const px = Math.round(cell.cx + dx * s);
        const py = Math.round(cell.cy + dy * s);
        if (hasSolidSupportAtHeight(solidZColumns, colsX, colsY, px, py, cell.z)) {
          hitPos = true;
          break;
        }
      }
      if (!hitPos) continue;
      for (let s = 1; s <= maxSteps; s++) {
        const nx = Math.round(cell.cx - dx * s);
        const ny = Math.round(cell.cy - dy * s);
        if (hasSolidSupportAtHeight(solidZColumns, colsX, colsY, nx, ny, cell.z)) {
          hitNeg = true;
          break;
        }
      }
      if (hitPos && hitNeg) {
        isBridged = true;
        break;
      }
    }

    if (isBridged) {
      bridgedAreaRaw += cell.area;
      continue;
    }

    unsupportedCount++;
    unsupportedAreaMm2 += cell.area;
    const pk = `${cell.cx},${cell.cy}`;
    if (!pillarSeen.has(pk) && supportPillars.length < 140) {
      pillarSeen.add(pk);
      const baseZ = findSupportBaseZ(solidZColumns, colsX, cell.cx, cell.cy, cell.z);
      supportPillars.push({
        x: Number((cell.x - (x0 + x1) * 0.5).toFixed(2)),
        y: Number((cell.y - (y0 + y1) * 0.5).toFixed(2)),
        z0: Number(baseZ.toFixed(2)),
        z1: Number(cell.z.toFixed(2)),
      });
    }
  }

  bridgedAreaMm2 = Number(bridgedAreaRaw.toFixed(1));
  const netOverhangMm2 = Number(Math.max(0, unsupportedAreaMm2).toFixed(1));
  const needsSupport = (unsupportedCount > 4 && netOverhangMm2 > 80) || netOverhangMm2 > 140;

  const sortedNormals = [...normalArea.values()].sort((a, b) => b.area - a.area);
  const optimalNormal: [number, number, number] = sortedNormals[0]?.n ?? [0, 0, -1];
  const topNormals = sortedNormals.slice(0, 4).map((b) => b.n);

  const warnings: string[] = [];
  if (!isWatertight) {
    warnings.push(`${part.name}: ${openEdges} open edge(s) detected.`);
  }
  if (floatingComponentCount > 0) {
    warnings.push(
      `${part.name}: ${floatingComponentCount} disconnected floating island${floatingComponentCount > 1 ? "s" : ""} sitting above the print bed.`,
    );
  }
  if (minWallMm !== null && minWallMm < 0.85) {
    warnings.push(
      `${part.name}: thin wall detected (~${minWallMm.toFixed(2)} mm — below 0.8 mm / 2 perimeters for a 0.4 mm nozzle).`,
    );
  }
  if (needsSupport) {
    warnings.push(`${part.name}: ${netOverhangMm2.toFixed(0)} mm² overhang > 60° (auto-supports active).`);
  } else if (bridgedAreaMm2 > 15) {
    warnings.push(`${part.name}: ${bridgedAreaMm2.toFixed(0)} mm² bridged cleanly (≤50 mm exemption).`);
  }

  return {
    bodyId: part.bodyId,
    partId: part.partId,
    name: part.name,
    colorHex: part.colorHex,
    layFlatRotDeg,
    footprintMm: [Number(spanX.toFixed(1)), Number(spanY.toFixed(1))],
    heightMm: Number(spanZ.toFixed(1)),
    isWatertight,
    needsSupport,
    overhangAreaMm2: netOverhangMm2,
    bridgedAreaMm2,
    contactAreaMm2: Number(contactAreaMm2.toFixed(1)),
    bedFaceAreaMm2: Number(bedFaceAreaMm2.toFixed(1)),
    optimalNormal,
    topNormals,
    supportPillars: needsSupport ? supportPillars : [],
    componentCount,
    floatingComponentCount,
    minWallMm,
    warnings,
  };
}

export function pickBestOrientation(part: PrintCheckRequest["parts"][number]): AnalyzedPart {
  if (isOrientationLockedPart(part.partId)) {
    return analyzePartInOrientation(part, [0, 0, 0]);
  }

  const seed = analyzePartInOrientation(part, [0, 0, 0]);
  const derived = seed.topNormals.map(rotationSeatingNormal);
  const seen = new Set<string>();
  const candidates: Array<[number, number, number]> = [];
  for (const rot of [...derived, ...LAY_FLAT_CANDIDATES]) {
    const key = rot.map((v) => Math.round(v * 10)).join(",");
    if (seen.has(key)) continue;
    seen.add(key);
    candidates.push(rot);
  }

  let best: AnalyzedPart | null = null;
  let bestScore = -Infinity;
  for (const rot of candidates) {
    const candidate =
      rot === candidates[0] && candidates[0].every((v) => v === 0)
        ? seed
        : analyzePartInOrientation(part, rot);
    const score = orientationScore(candidate);
    if (score > bestScore) {
      bestScore = score;
      best = candidate;
    }
  }
  return best ?? seed;
}

export function rectHitsZones(
  x0: number,
  y0: number,
  x1: number,
  y1: number,
  zones: Array<[number, number, number, number]>,
): boolean {
  for (const z of zones) {
    const zx0 = Math.min(z[0], z[2]);
    const zx1 = Math.max(z[0], z[2]);
    const zy0 = Math.min(z[1], z[3]);
    const zy1 = Math.max(z[1], z[3]);
    if (x0 < zx1 && x1 > zx0 && y0 < zy1 && y1 > zy0) return true;
  }
  return false;
}

export function nestOnPlates(
  analyzed: AnalyzedPart[],
  bedMm: [number, number],
  platesByColor: boolean,
  bedHeightMm: number,
  excludeZones: Array<[number, number, number, number]>,
): { placements: BedPlacement[]; plateCount: number } {
  const [bedW, bedD] = bedMm;
  const margin = 14;
  const usableW = bedW - margin * 2;
  const usableD = bedD - margin * 2;

  const groups = new Map<string, AnalyzedPart[]>();
  for (const item of analyzed) {
    const gKey = platesByColor ? item.colorHex.toLowerCase() : "all";
    const list = groups.get(gKey) ?? [];
    list.push(item);
    groups.set(gKey, list);
  }

  const placements: BedPlacement[] = [];
  let plateIndex = 0;

  for (const grpItems of groups.values()) {
    const sorted = [...grpItems].sort((a, b) => b.footprintMm[1] - a.footprintMm[1]);
    let curX = 0;
    let curY = 0;
    let rowD = 0;
    const plateBatch: BedPlacement[] = [];

    const flushCenter = () => {
      if (plateBatch.length === 0) return;
      let usedX = 0;
      let usedY = 0;
      for (const p of plateBatch) {
        usedX = Math.max(usedX, p.offsetMm[0] + p.footprintMm[0] * 0.5);
        usedY = Math.max(usedY, p.offsetMm[1] + p.footprintMm[1] * 0.5);
      }
      let shiftX = Math.max(0, (usableW - (usedX - margin)) * 0.5);
      let shiftY = Math.max(0, (usableD - (usedY - margin)) * 0.5);

      const shiftIsSafe = plateBatch.every((p) =>
        !rectHitsZones(
          p.offsetMm[0] + shiftX - p.footprintMm[0] * 0.5,
          p.offsetMm[1] + shiftY - p.footprintMm[1] * 0.5,
          p.offsetMm[0] + shiftX + p.footprintMm[0] * 0.5,
          p.offsetMm[1] + shiftY + p.footprintMm[1] * 0.5,
          excludeZones,
        ),
      );
      if (!shiftIsSafe) {
        shiftX = 0;
        shiftY = 0;
      }

      for (const p of plateBatch) {
        const bx = p.offsetMm[0] + shiftX;
        const by = p.offsetMm[1] + shiftY;
        p.hitsKeepOut = rectHitsZones(
          bx - p.footprintMm[0] * 0.5,
          by - p.footprintMm[1] * 0.5,
          bx + p.footprintMm[0] * 0.5,
          by + p.footprintMm[1] * 0.5,
          excludeZones,
        );
        if (p.hitsKeepOut) {
          p.warnings = [...p.warnings, `${p.name} overlaps the printer's cutter keep-out zone.`];
        }
        p.offsetMm = [
          Number((bx - bedW * 0.5).toFixed(2)),
          Number((by - bedD * 0.5).toFixed(2)),
          0,
        ];
        placements.push(p);
      }
      plateBatch.length = 0;
    };

    for (const item of sorted) {
      let w = item.footprintMm[0];
      let d = item.footprintMm[1];
      let rotZ = 0;
      if (d > w && d <= usableW && w <= usableD) {
        [w, d] = [d, w];
        rotZ = 90;
      }

      const fitsBed = w <= usableW && d <= usableD;
      const exceedsHeight = item.heightMm > bedHeightMm;

      let guard = 0;
      for (;;) {
        if (curX > 0 && curX + w > usableW) {
          curX = 0;
          curY += rowD + PART_GAP_MM;
          rowD = 0;
        }
        if (curY > 0 && curY + d > usableD) {
          flushCenter();
          plateIndex++;
          curX = 0;
          curY = 0;
          rowD = 0;
        }
        const bx0 = margin + curX;
        const by0 = margin + curY;
        if (!rectHitsZones(bx0, by0, bx0 + w, by0 + d, excludeZones) || guard++ > 64) break;
        let nextX = curX;
        for (const z of excludeZones) {
          const zx1 = Math.max(z[0], z[2]) - margin;
          const zy0 = Math.min(z[1], z[3]) - margin;
          const zy1 = Math.max(z[1], z[3]) - margin;
          if (curY < zy1 && curY + d > zy0) nextX = Math.max(nextX, zx1 + PART_GAP_MM * 0.5);
        }
        curX = nextX > curX ? nextX : curX + PART_GAP_MM;
        if (curX + w > usableW) {
          curX = 0;
          curY += rowD + PART_GAP_MM;
          rowD = 0;
        }
      }

      const warnings = [...item.warnings];
      if (!fitsBed) warnings.push(`${item.name} exceeds ${bedW}×${bedD} mm bed.`);
      if (exceedsHeight) {
        warnings.push(`${item.name} is ${item.heightMm} mm tall — over the ${bedHeightMm} mm build height.`);
      }

      plateBatch.push({
        bodyId: item.bodyId,
        partId: item.partId,
        name: item.name,
        plateIndex,
        colorHex: item.colorHex,
        offsetMm: [margin + curX + w * 0.5, margin + curY + d * 0.5, 0],
        layFlatRotDeg: item.layFlatRotDeg,
        rotationZDeg: rotZ,
        footprintMm: [w, d],
        heightMm: item.heightMm,
        fitsBed,
        hitsKeepOut: false,
        exceedsHeight,
        needsSupport: item.needsSupport,
        overhangAreaMm2: item.overhangAreaMm2,
        bridgedAreaMm2: item.bridgedAreaMm2,
        contactAreaMm2: item.contactAreaMm2,
        isWatertight: item.isWatertight,
        optimalNormal: item.optimalNormal,
        supportPillars: item.supportPillars,
        warnings,
      });

      curX += w + PART_GAP_MM;
      rowD = Math.max(rowD, d);
    }

    flushCenter();
    plateIndex++;
  }

  return { placements, plateCount: Math.max(1, plateIndex) };
}

/**
 * Measures tight mating / print-in-place air gaps between distinct printed parts in
 * assembled space. Flags gaps strictly between `0.01 mm` and `0.25 mm` as likely to fuse on
 * an FDM printer (ideal movable clearance is `0.25–0.45 mm`).
 */
export function checkPartClearances(
  parts: PrintCheckRequest["parts"],
): Array<{ partA: string; partB: string; gapMm: number; warning: string }> {
  const results: Array<{ partA: string; partB: string; gapMm: number; warning: string }> = [];
  const printable = parts.filter((p) => (p.process ?? "print") === "print");
  for (let i = 0; i < printable.length; i++) {
    for (let j = i + 1; j < printable.length; j++) {
      const a = printable[i];
      const b = printable[j];
      const gx = Math.max(0, a.bbox[0] - b.bbox[3], b.bbox[0] - a.bbox[3]);
      const gy = Math.max(0, a.bbox[1] - b.bbox[4], b.bbox[1] - a.bbox[4]);
      const gz = Math.max(0, a.bbox[2] - b.bbox[5], b.bbox[2] - a.bbox[5]);
      const bboxGap = Math.hypot(gx, gy, gz);
      if (bboxGap > 0.01 && bboxGap < 0.25) {
        const rounded = Number(bboxGap.toFixed(2));
        results.push({
          partA: a.name,
          partB: b.name,
          gapMm: rounded,
          warning: `Tight FDM clearance (${rounded} mm) between "${a.name}" and "${b.name}" — risk of fusing (< 0.25 mm).`,
        });
      }
    }
  }
  return results;
}

export function analyzePrintCheck(req: PrintCheckRequest): PrintCheckResponse {
  const t0 = typeof performance !== "undefined" ? performance.now() : Date.now();
  const printable = req.parts.filter((p) => (p.process ?? "print") === "print");
  const analyzed = printable.map(pickBestOrientation);
  const { placements, plateCount } = nestOnPlates(
    analyzed,
    req.bedMm,
    req.platesByColor,
    req.bedHeightMm ?? 250,
    req.excludeZones ?? [],
  );
  const overallWatertight = analyzed.every((a) => a.isWatertight);
  const clearanceWarnings = checkPartClearances(printable).map((c) => c.warning);
  const warnings = [...placements.flatMap((p) => p.warnings), ...clearanceWarnings];

  return {
    type: "analyze_result",
    requestId: req.requestId,
    elapsedMs: Math.round((typeof performance !== "undefined" ? performance.now() : Date.now()) - t0),
    plateCount,
    placements,
    overallWatertight,
    warnings,
  };
}
