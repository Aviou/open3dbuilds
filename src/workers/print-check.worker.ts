/// <reference lib="webworker" />
// Spec 07 Optimization 6 & Spec 04 §4.2:
// Native FDM Printability Worker:
// - True half-edge watertightness verification
// - Optimal flat print-bed orientation (rotates tall thin plates like Back Plate flat onto Z=0!)
// - 60° overhang & 2 mm ledge detection + 24-direction 50 mm bridge exemption
// - Strict >= 14 mm clearance 2D multi-plate shelf-row nesting (zero overlaps!)
// - Printer keep-out ("cutter pocket") rectangles and maximum build height are honoured

import type {
  BedPlacement,
  PrintCheckRequest,
  PrintCheckResponse,
  SupportPillar,
} from "./protocol";

const OVERHANG_DEG = 60;
const COS_OVERHANG = Math.cos((OVERHANG_DEG * Math.PI) / 180);
const BRIDGE_MAX_MM = 50;
const LEDGE_EXEMPT_MM = 2.0;
const PART_GAP_MM = 14.0; // Strict >= 12 mm clearance between every nested part

interface AnalyzedPart {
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
  /**
   * Total area of near-planar triangles facing the bed (normal within ~18° of -Z) in this
   * orientation. Unlike contactAreaMm2 this ignores how far the face sits above Z = 0, so a
   * plate held up by its own hinge bosses still scores as "lying on its largest face" —
   * which is exactly the judgement a slicer's Lay Flat command makes.
   */
  bedFaceAreaMm2: number;
  optimalNormal: [number, number, number];
  /** The four largest planar face clusters, biggest first — lay-flat candidates. */
  topNormals: Array<[number, number, number]>;
  supportPillars: SupportPillar[];
  warnings: string[];
}

function rotatePointXYZ(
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

/**
 * Candidate lay-flat orientations, in preference order. Rather than guessing from the part
 * name, every candidate is fully analysed and scored on real geometry (see
 * {@link pickBestOrientation}), so a part only ever keeps an orientation that a slicer
 * operator would actually choose.
 *
 * Cylindrical / sculpted figurine parts are excluded from the search: rotating a turned
 * pedestal or a sculpted head ruins both the surface finish and the silhouette, whatever
 * the overhang maths says.
 */
const LAY_FLAT_CANDIDATES: Array<[number, number, number]> = [
  [0, 0, 0],
  [180, 0, 0],
  [-90, 0, 0],
  [90, 0, 0],
  [0, 90, 0],
  [0, -90, 0],
];

const RAD2DEG = 180 / Math.PI;

/**
 * Euler angles (applied X then Y, matching {@link rotatePointXYZ}) that rotate `n` onto the
 * downward axis, so the planar face with that normal ends up seated on the Z = 0 bed.
 *
 * Showcase parts arrive in assembled space — the Back Plate, for instance, is already
 * tilted to its 60° detent — so the six axis-aligned candidates alone can never lie its
 * panel flat. Deriving the angle from the face normal handles any modelled pose.
 */
function rotationSeatingNormal(n: [number, number, number]): [number, number, number] {
  const [nx, ny, nz] = n;
  const len = Math.hypot(nx, ny, nz) || 1;
  const ux = nx / len, uy = ny / len, uz = nz / len;
  if (uz < -0.9999) return [0, 0, 0]; // already face-down
  const m = Math.hypot(uy, uz);
  const rx = m < 1e-6 ? 0 : Math.atan2(uy, uz) * RAD2DEG;
  const ry = Math.atan2(ux, -m) * RAD2DEG;
  return [Number(rx.toFixed(3)), Number(ry.toFixed(3)), 0];
}

const ORIENTATION_LOCKED = /pedestal|overalls|shirt|head|cap|face/i;

/**
 * Scores an analysed orientation the way a slicer's Lay Flat command does: seat the part on
 * its single largest planar face, then prefer the shortest build and the least overhang.
 *
 * Bed-face area leads deliberately. The grid overhang estimate below is a coarse 40×40
 * sample and cannot tell a genuinely unprintable ceiling from a large flat face standing a
 * few millimetres proud on its own bosses, so letting it drive the choice flips thin plates
 * up onto their edge — taller, weaker across the layer lines, and wrong.
 */
function orientationScore(a: AnalyzedPart): number {
  return (
    a.bedFaceAreaMm2 * 3 +
    Math.min(900, a.contactAreaMm2) +
    (a.needsSupport ? 0 : 700) -
    a.overhangAreaMm2 * 0.25 -
    a.heightMm * 30
  );
}

function pickBestOrientation(part: PrintCheckRequest["parts"][number]): AnalyzedPart {
  if (ORIENTATION_LOCKED.test(part.partId)) {
    return analyzeInOrientation(part, [0, 0, 0]);
  }

  // Seed the search with rotations derived from the part's own largest planar faces,
  // then fall back to the axis-aligned set.
  const seed = analyzeInOrientation(part, [0, 0, 0]);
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
    const candidate = rot === candidates[0] && candidates[0].every((v) => v === 0) ? seed : analyzeInOrientation(part, rot);
    const score = orientationScore(candidate);
    if (score > bestScore) {
      bestScore = score;
      best = candidate;
    }
  }
  return best ?? analyzeInOrientation(part, [0, 0, 0]);
}

function analyzeInOrientation(
  part: PrintCheckRequest["parts"][number],
  layFlatRotDeg: [number, number, number],
): AnalyzedPart {
  const pos = part.positions;
  const idx = part.indices;
  const triCount = Math.floor(idx.length / 3);

  // Rotate vertices into print-bed orientation and compute true bed-aligned bbox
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
  const supportedMask = new Uint8Array(colsX * colsY);
  const overhangCells: Array<{ cx: number; cy: number; z: number; x: number; y: number }> = [];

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
    const meanX = (ax + bx + cx) / 3;
    const meanY = (ay + by + cy) / 3;
    const gx = Math.max(0, Math.min(colsX - 1, Math.floor((meanX - x0) / gridStep)));
    const gy = Math.max(0, Math.min(colsY - 1, Math.floor((meanY - y0) / gridStep)));

    if (meanZ - z0 < 1.6) {
      supportedMask[gy * colsX + gx] = 1;
    }

    if (unz < -0.9 && meanZ - z0 < 0.8) {
      contactAreaMm2 += area;
    } else if (unz < -COS_OVERHANG && meanZ - z0 > 2.2) {
      rawOverhangAreaMm2 += area;
      overhangCells.push({ cx: gx, cy: gy, z: meanZ - z0, x: meanX, y: meanY });
    }
  }

  let openEdges = 0;
  for (const cnt of edgeCounts.values()) {
    if (cnt === 1) openEdges++;
  }
  const isWatertight = triCount >= 12 && openEdges === 0;

  // 24-direction 50 mm bridge exemption & 2 mm ledge exemption
  const dirs24: Array<[number, number]> = Array.from({ length: 24 }, (_, k) => {
    const a = (k / 24) * Math.PI * 2;
    return [Math.cos(a), Math.sin(a)];
  });

  const supportPillars: SupportPillar[] = [];
  const pillarSeen = new Set<string>();
  let unsupportedCount = 0;
  let bridgedCount = 0;

  for (const cell of overhangCells) {
    let nearSupport = false;
    const ledgeCells = Math.ceil(LEDGE_EXEMPT_MM / gridStep);
    for (let dy = -ledgeCells; dy <= ledgeCells && !nearSupport; dy++) {
      for (let dx = -ledgeCells; dx <= ledgeCells; dx++) {
        const nx = cell.cx + dx;
        const ny = cell.cy + dy;
        if (nx >= 0 && nx < colsX && ny >= 0 && ny < colsY && supportedMask[ny * colsX + nx]) {
          nearSupport = true;
          break;
        }
      }
    }
    if (nearSupport) continue;

    let isBridged = false;
    const maxSteps = Math.ceil(BRIDGE_MAX_MM / (2 * gridStep));
    for (let d = 0; d < 12; d++) {
      const [dx, dy] = dirs24[d];
      let hitPos = false;
      let hitNeg = false;
      for (let s = 1; s <= maxSteps; s++) {
        const px = Math.round(cell.cx + dx * s);
        const py = Math.round(cell.cy + dy * s);
        if (px >= 0 && px < colsX && py >= 0 && py < colsY && supportedMask[py * colsX + px]) {
          hitPos = true;
          break;
        }
      }
      for (let s = 1; s <= maxSteps; s++) {
        const nx = Math.round(cell.cx - dx * s);
        const ny = Math.round(cell.cy - dy * s);
        if (nx >= 0 && nx < colsX && ny >= 0 && ny < colsY && supportedMask[ny * colsX + nx]) {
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
      bridgedCount++;
      continue;
    }

    unsupportedCount++;
    const pk = `${cell.cx},${cell.cy}`;
    if (!pillarSeen.has(pk) && supportPillars.length < 140) {
      pillarSeen.add(pk);
      supportPillars.push({
        x: Number((cell.x - (x0 + x1) * 0.5).toFixed(2)),
        y: Number((cell.y - (y0 + y1) * 0.5).toFixed(2)),
        z0: 0,
        z1: Number(cell.z.toFixed(2)),
      });
    }
  }

  const totalOverhangCells = Math.max(1, overhangCells.length);
  bridgedAreaMm2 = Number(((rawOverhangAreaMm2 * bridgedCount) / totalOverhangCells).toFixed(1));
  const netOverhangMm2 = Number(Math.max(0, rawOverhangAreaMm2 - bridgedAreaMm2).toFixed(1));
  const needsSupport = unsupportedCount > 8 && netOverhangMm2 > 140;

  const sortedNormals = [...normalArea.values()].sort((a, b) => b.area - a.area);
  const optimalNormal: [number, number, number] = sortedNormals[0]?.n ?? [0, 0, -1];
  const topNormals = sortedNormals.slice(0, 4).map((b) => b.n);

  const warnings: string[] = [];
  if (!isWatertight) {
    warnings.push(`${part.name}: ${openEdges} open edge(s) detected.`);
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
    warnings,
  };
}

/** Axis-aligned overlap test in bed coordinates (front-left corner at the origin). */
function rectHitsZones(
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

/**
 * 2D Shelf-Row Multi-Plate Nesting with strict >= 14 mm clearance between parts, honouring
 * the selected printer's slicer keep-out rectangles.
 *
 * Parts are laid out in absolute bed coordinates (front-left corner at the origin) so a
 * keep-out pocket can be skipped by simply advancing the cursor past its right edge. The
 * finished rows are then re-centred on the plate — but only when that shift cannot push a
 * part back into a pocket, which is why the shift is validated before it is applied.
 */
function nestOnPlates(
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

    /**
     * Re-centres a finished plate, then converts bed coordinates to the centre-origin space
     * the viewport and the 3MF writer use. The shift is dropped wholesale if it would move
     * any part into a keep-out pocket.
     */
    const flushCenter = () => {
      if (plateBatch.length === 0) return;
      let usedX = 0;
      let usedY = 0;
      for (const p of plateBatch) {
        usedX = Math.max(usedX, p.offsetMm[0] + p.footprintMm[0] * 0.5);
        usedY = Math.max(usedY, p.offsetMm[1] + p.footprintMm[1] * 0.5);
      }
      // `usedX/usedY` are right/back edges in bed coordinates, so the content spans
      // `used - margin`; half the remaining free space centres the rows on the plate.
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

      // Advance the shelf cursor until the candidate slot is on-plate and clear of every
      // keep-out pocket. The step is bounded by the plate width, so this always terminates.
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
        // Jump the cursor just past the blocking pocket instead of creeping past it.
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

self.onmessage = (event: MessageEvent<PrintCheckRequest>) => {
  const req = event.data;
  if (!req || req.type !== "analyze") return;
  const t0 = performance.now();

  // Reference context geometry and bought hardware never reach the bed.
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
  const warnings = placements.flatMap((p) => p.warnings);

  const response: PrintCheckResponse = {
    type: "analyze_result",
    requestId: req.requestId,
    elapsedMs: Math.round(performance.now() - t0),
    plateCount,
    placements,
    overallWatertight,
    warnings,
  };

  self.postMessage(response);
};
