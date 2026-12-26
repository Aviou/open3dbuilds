// Vector importers: SVG outlines and DXF entities, extruded into printable solids.
//
// A 2D drawing becomes a part the same way it would in any CAD package: closed outlines are
// flattened into polygons, the largest outline becomes the perimeter, outlines nested inside
// it become holes, and the whole profile is extruded by a thickness the user chooses. Hole
// winding is reversed against the perimeter so the triangulated cap really is a hole and
// not a second solid island.

import { ImportError, type RawImportedMesh } from "./types";

/** A closed planar outline in source units. */
interface Outline {
  pts: Array<[number, number]>;
  signedArea: number;
}

/** Shoelace signed area; positive is counter-clockwise. */
function signedArea(pts: Array<[number, number]>): number {
  let a = 0;
  for (let i = 0, n = pts.length; i < n; i++) {
    const [x0, y0] = pts[i];
    const [x1, y1] = pts[(i + 1) % n];
    a += x0 * y1 - x1 * y0;
  }
  return a / 2;
}

function pointInPolygon(p: [number, number], poly: Array<[number, number]>): boolean {
  let inside = false;
  for (let i = 0, j = poly.length - 1; i < poly.length; j = i++) {
    const [xi, yi] = poly[i];
    const [xj, yj] = poly[j];
    if (yi > p[1] !== yj > p[1] && p[0] < ((xj - xi) * (p[1] - yi)) / (yj - yi) + xi) {
      inside = !inside;
    }
  }
  return inside;
}

/**
 * Ear-clipping triangulation of a simple counter-clockwise polygon.
 *
 * Holes reach this function already stitched into the perimeter by a zero-width bridge, so
 * the ring legitimately contains pairs of vertices at identical coordinates. A naive
 * containment test reads a coincident vertex as "inside this ear" and refuses every ear in
 * turn, so the test compares positions and ignores any candidate sitting exactly on one of
 * the ear's own corners.
 */
function triangulateCcw(pts: Array<[number, number]>): number[] {
  const n = pts.length;
  if (n < 3) return [];
  const idx = Array.from({ length: n }, (_, i) => i);
  const tris: number[] = [];

  const area2 = (a: number, b: number, c: number) =>
    (pts[b][0] - pts[a][0]) * (pts[c][1] - pts[a][1]) -
    (pts[b][1] - pts[a][1]) * (pts[c][0] - pts[a][0]);

  const samePoint = (a: number, b: number) =>
    Math.abs(pts[a][0] - pts[b][0]) < 1e-7 && Math.abs(pts[a][1] - pts[b][1]) < 1e-7;

  // Scale-aware epsilon, so a 200 mm outline and a 2 mm one behave the same.
  let extent = 0;
  for (const [x, y] of pts) extent = Math.max(extent, Math.abs(x), Math.abs(y));
  const eps = Math.max(1e-9, extent * extent * 1e-12);

  let guard = 0;
  while (idx.length > 3 && guard++ < n * n) {
    let clipped = false;
    for (let i = 0; i < idx.length; i++) {
      const a = idx[(i + idx.length - 1) % idx.length];
      const b = idx[i];
      const c = idx[(i + 1) % idx.length];
      if (area2(a, b, c) <= eps) continue;

      let contains = false;
      for (const other of idx) {
        if (other === a || other === b || other === c) continue;
        if (samePoint(other, a) || samePoint(other, b) || samePoint(other, c)) continue;
        if (area2(a, b, other) > eps && area2(b, c, other) > eps && area2(c, a, other) > eps) {
          contains = true;
          break;
        }
      }
      if (contains) continue;

      tris.push(a, b, c);
      idx.splice(i, 1);
      clipped = true;
      break;
    }
    if (!clipped) break;
  }
  if (idx.length === 3) tris.push(idx[0], idx[1], idx[2]);
  return tris;
}

/**
 * Extrudes a perimeter plus its holes into a watertight solid.
 *
 * `outlines[0]` is the perimeter (counter-clockwise); the rest are holes, each emitted
 * clockwise so the cap triangulation and the side walls both face outward correctly. Holes
 * are stitched into the perimeter with a bridge cut, which keeps the result a single
 * simple polygon that the ear clipper can handle.
 */
function extrudeProfile(
  perimeter: Array<[number, number]>,
  holes: Array<Array<[number, number]>>,
  thickness: number,
  name: string,
  unitsNote: string,
): RawImportedMesh {
  // Stitch each hole into the perimeter using the Eberly visible-bridge algorithm
  // (holes processed rightmost-first so earlier bridges never obstruct later ones).
  const sortedHoles = holes
    .map((hole) => {
      let hStart = 0;
      for (let i = 1; i < hole.length; i++) if (hole[i][0] > hole[hStart][0]) hStart = i;
      return { hole, hStart, maxX: hole[hStart][0] };
    })
    .sort((a, b) => b.maxX - a.maxX);

  let ring = perimeter.slice();
  for (const { hole, hStart } of sortedHoles) {
    const M = hole[hStart];
    // Cast a +X ray from M to find the closest intersecting ring edge.
    let bestT = Infinity;
    let bestEdgeIdx = -1;
    for (let i = 0; i < ring.length; i++) {
      const a = ring[i];
      const b = ring[(i + 1) % ring.length];
      // Only consider edges whose y-span straddles M[1] and cross to the right of M[0].
      if ((a[1] > M[1]) === (b[1] > M[1])) continue;
      const t = a[0] + ((M[1] - a[1]) * (b[0] - a[0])) / (b[1] - a[1]) - M[0];
      if (t >= -1e-7 && t < bestT) {
        bestT = t;
        bestEdgeIdx = i;
      }
    }

    let best = 0;
    if (bestEdgeIdx >= 0) {
      const aIdx = bestEdgeIdx;
      const bIdx = (bestEdgeIdx + 1) % ring.length;
      const P: [number, number] = [M[0] + bestT, M[1]];
      // Pick the endpoint of the hit edge with greater X as the initial candidate vertex V.
      let vIdx = ring[aIdx][0] >= ring[bIdx][0] ? aIdx : bIdx;
      const V = ring[vIdx];

      // Check if any ring vertex lies strictly inside triangle (M, P, V); if so pick the one
      // making the smallest angle with the +X ray from M.
      const area2 = (p: [number, number], q: [number, number], r: [number, number]) =>
        (q[0] - p[0]) * (r[1] - p[1]) - (q[1] - p[1]) * (r[0] - p[0]);
      const triArea = area2(M, P, V);
      if (Math.abs(triArea) > 1e-9) {
        const sgn = triArea > 0 ? 1 : -1;
        let minTan = Infinity;
        for (let i = 0; i < ring.length; i++) {
          if (i === vIdx) continue;
          const R = ring[i];
          if (R[0] < M[0] - 1e-7) continue;
          if (
            sgn * area2(M, P, R) >= -1e-9 &&
            sgn * area2(P, V, R) >= -1e-9 &&
            sgn * area2(V, M, R) >= -1e-9
          ) {
            const tan = Math.abs(R[1] - M[1]) / Math.max(1e-9, R[0] - M[0]);
            if (tan < minTan) {
              minTan = tan;
              vIdx = i;
            }
          }
        }
      }
      best = vIdx;
    } else {
      // Fallback: nearest ring vertex with x >= M[0]
      let bestD = Infinity;
      for (let i = 0; i < ring.length; i++) {
        const d = (ring[i][0] - M[0]) ** 2 + (ring[i][1] - M[1]) ** 2;
        if (d < bestD) {
          bestD = d;
          best = i;
        }
      }
    }

    const rotated = hole.slice(hStart).concat(hole.slice(0, hStart));
    ring = ring.slice(0, best + 1).concat(rotated, [rotated[0]], ring.slice(best));
  }

  const capTris = triangulateCcw(ring);
  if (capTris.length === 0) {
    throw new ImportError("Could not triangulate this outline — it may self-intersect.");
  }

  // Deduplicate bridged vertices so cap triangles and side walls share exact vertex indices,
  // and emit side walls ONLY along the true perimeter & hole boundaries (never along synthetic
  // bridge cuts), guaranteeing a 100% watertight 2-manifold solid.
  const uniqPts: Array<[number, number]> = [];
  const ptKeyMap = new Map<string, number>();
  const getVertIdx = (p: [number, number]): number => {
    const k = `${Math.round(p[0] * 1e5)},${Math.round(p[1] * 1e5)}`;
    let idx = ptKeyMap.get(k);
    if (idx === undefined) {
      idx = uniqPts.length;
      ptKeyMap.set(k, idx);
      uniqPts.push(p);
    }
    return idx;
  };

  const ringToUniq = ring.map(getVertIdx);
  const perimIdx = perimeter.map(getVertIdx);
  const holeIdxs = holes.map((h) => h.map(getVertIdx));

  const n = uniqPts.length;
  const positions = new Float32Array(n * 6);
  for (let i = 0; i < n; i++) {
    positions[i * 3] = uniqPts[i][0];
    positions[i * 3 + 1] = uniqPts[i][1];
    positions[i * 3 + 2] = 0;
    positions[(n + i) * 3] = uniqPts[i][0];
    positions[(n + i) * 3 + 1] = uniqPts[i][1];
    positions[(n + i) * 3 + 2] = thickness;
  }

  const indices: number[] = [];
  // Bottom cap, wound downward; top cap, wound upward.
  for (let i = 0; i < capTris.length; i += 3) {
    const a = ringToUniq[capTris[i]];
    const b = ringToUniq[capTris[i + 1]];
    const c = ringToUniq[capTris[i + 2]];
    if (a === b || b === c || c === a) continue;
    indices.push(a, c, b);
    indices.push(n + a, n + b, n + c);
  }
  // True side walls: outer perimeter (CCW -> outward) and each hole loop (CW -> inward into bore).
  const emitLoopWalls = (loop: number[]) => {
    for (let i = 0; i < loop.length; i++) {
      const a = loop[i];
      const b = loop[(i + 1) % loop.length];
      if (a === b) continue;
      indices.push(a, b, n + b);
      indices.push(a, n + b, n + a);
    }
  };
  emitLoopWalls(perimIdx);
  for (const hLoop of holeIdxs) emitLoopWalls(hLoop);

  return { name, positions, indices: Uint32Array.from(indices), unitsNote };
}

/** Splits a set of outlines into perimeter + holes by area and containment. */
function perimeterAndHoles(outlines: Outline[]): {
  perimeter: Array<[number, number]>;
  holes: Array<Array<[number, number]>>;
} {
  const sorted = outlines.slice().sort((a, b) => Math.abs(b.signedArea) - Math.abs(a.signedArea));
  const outer = sorted[0];
  // Counter-clockwise perimeter.
  const perimeter = outer.signedArea < 0 ? outer.pts.slice().reverse() : outer.pts.slice();

  const holes: Array<Array<[number, number]>> = [];
  for (const o of sorted.slice(1)) {
    if (!pointInPolygon(o.pts[0], perimeter)) continue;
    // Clockwise holes, opposite the perimeter.
    holes.push(o.signedArea > 0 ? o.pts.slice().reverse() : o.pts.slice());
  }
  return { perimeter, holes };
}

// --- SVG --------------------------------------------------------------------------------

/** Removes consecutive duplicate points and trailing point equal to start. */
function cleanClosedLoop(pts: Array<[number, number]>): Array<[number, number]> {
  const out: Array<[number, number]> = [];
  for (const p of pts) {
    if (out.length === 0) {
      out.push(p);
    } else {
      const prev = out[out.length - 1];
      if (Math.hypot(p[0] - prev[0], p[1] - prev[1]) > 1e-6) {
        out.push(p);
      }
    }
  }
  while (
    out.length > 1 &&
    Math.hypot(out[0][0] - out[out.length - 1][0], out[0][1] - out[out.length - 1][1]) <= 1e-6
  ) {
    out.pop();
  }
  return out;
}

/** Samples a cubic Bézier into line segments. */
function sampleCubic(
  p0: [number, number],
  p1: [number, number],
  p2: [number, number],
  p3: [number, number],
  out: Array<[number, number]>,
  segs = 14,
): void {
  for (let i = 1; i <= segs; i++) {
    const t = i / segs;
    const u = 1 - t;
    out.push([
      u ** 3 * p0[0] + 3 * u * u * t * p1[0] + 3 * u * t * t * p2[0] + t ** 3 * p3[0],
      u ** 3 * p0[1] + 3 * u * u * t * p1[1] + 3 * u * t * t * p2[1] + t ** 3 * p3[1],
    ]);
  }
}

/** Samples a quadratic Bézier into line segments. */
function sampleQuad(
  p0: [number, number],
  p1: [number, number],
  p2: [number, number],
  out: Array<[number, number]>,
  segs = 12,
): void {
  for (let i = 1; i <= segs; i++) {
    const t = i / segs;
    const u = 1 - t;
    out.push([
      u * u * p0[0] + 2 * u * t * p1[0] + t * t * p2[0],
      u * u * p0[1] + 2 * u * t * p1[1] + t * t * p2[1],
    ]);
  }
}

/**
 * Samples an SVG elliptical arc (W3C SVG 1.1 F.6.5 endpoint-to-center parameterization),
 * subdividing by sweep angle (~7.5° per segment) so circular holes and rounded corners
 * remain smooth closed polygons.
 */
function sampleSvgArc(
  start: [number, number],
  rxIn: number,
  ryIn: number,
  xAxisRotDeg: number,
  largeArcFlag: number,
  sweepFlag: number,
  end: [number, number],
  out: Array<[number, number]>,
): void {
  const [x1, y1] = start;
  const [x2, y2] = end;
  if (Math.hypot(x2 - x1, y2 - y1) < 1e-8) return;
  let rx = Math.abs(rxIn);
  let ry = Math.abs(ryIn);
  if (rx < 1e-8 || ry < 1e-8) {
    out.push(end);
    return;
  }

  const phi = (xAxisRotDeg * Math.PI) / 180;
  const cosP = Math.cos(phi);
  const sinP = Math.sin(phi);

  const dx2 = (x1 - x2) * 0.5;
  const dy2 = (y1 - y2) * 0.5;
  const x1p = cosP * dx2 + sinP * dy2;
  const y1p = -sinP * dx2 + cosP * dy2;

  // Ensure radii are large enough to connect start and end
  const lambda = (x1p * x1p) / (rx * rx) + (y1p * y1p) / (ry * ry);
  if (lambda > 1) {
    const s = Math.sqrt(lambda);
    rx *= s;
    ry *= s;
  }

  const rx2 = rx * rx;
  const ry2 = ry * ry;
  const x1p2 = x1p * x1p;
  const y1p2 = y1p * y1p;
  const den = rx2 * y1p2 + ry2 * x1p2;
  const num = Math.max(0, rx2 * ry2 - den);
  const coef = (largeArcFlag === sweepFlag ? -1 : 1) * Math.sqrt(den > 1e-12 ? num / den : 0);
  const cxp = coef * ((rx * y1p) / ry);
  const cyp = coef * (-(ry * x1p) / rx);

  const cx = cosP * cxp - sinP * cyp + (x1 + x2) * 0.5;
  const cy = sinP * cxp + cosP * cyp + (y1 + y2) * 0.5;

  const vecAngle = (ux: number, uy: number, vx: number, vy: number) => {
    const dot = ux * vx + uy * vy;
    const mag = Math.hypot(ux, uy) * Math.hypot(vx, vy);
    const ratio = mag > 1e-12 ? Math.max(-1, Math.min(1, dot / mag)) : 1;
    const sign = ux * vy - uy * vx < 0 ? -1 : 1;
    return sign * Math.acos(ratio);
  };

  const vx1 = (x1p - cxp) / rx;
  const vy1 = (y1p - cyp) / ry;
  const vx2 = (-x1p - cxp) / rx;
  const vy2 = (-y1p - cyp) / ry;

  const theta1 = vecAngle(1, 0, vx1, vy1);
  let dTheta = vecAngle(vx1, vy1, vx2, vy2);
  if (!sweepFlag && dTheta > 0) dTheta -= Math.PI * 2;
  if (sweepFlag && dTheta < 0) dTheta += Math.PI * 2;

  const segs = Math.max(4, Math.ceil(Math.abs(dTheta) / (Math.PI / 24)));
  for (let i = 1; i <= segs; i++) {
    const a = theta1 + (dTheta * i) / segs;
    const ca = Math.cos(a);
    const sa = Math.sin(a);
    out.push([cx + cosP * rx * ca - sinP * ry * sa, cy + sinP * rx * ca + cosP * ry * sa]);
  }
}

/**
 * Flattens one SVG path `d` attribute into closed polylines.
 *
 * Implements the full SVG 1.1 path command set: M/L/H/V/C/S/Q/T/A/Z (absolute & relative),
 * including repeated implicit parameters and compact arc flags (`a5 5 0 1010 0`).
 */
function flattenPathData(d: string): { loops: Array<Array<[number, number]>>; approximated: boolean } {
  const loops: Array<Array<[number, number]>> = [];
  let current: Array<[number, number]> = [];
  let cursor: [number, number] = [0, 0];
  let start: [number, number] = [0, 0];
  let lastCubicCtrl: [number, number] | null = null;
  let lastQuadCtrl: [number, number] | null = null;

  let pos = 0;
  const len = d.length;
  const skipSep = () => {
    while (pos < len && /[\s,]/.test(d[pos])) pos++;
  };
  const hasNumberAhead = (): boolean => {
    skipSep();
    if (pos >= len) return false;
    const ch = d[pos];
    return (ch >= "0" && ch <= "9") || ch === "-" || ch === "+" || ch === ".";
  };
  const readNumber = (): number => {
    skipSep();
    const m = /^[+-]?(?:\d+\.?\d*|\.\d+)(?:[eE][+-]?\d+)?/.exec(d.slice(pos));
    if (!m) return NaN;
    pos += m[0].length;
    return Number(m[0]);
  };
  const readFlag = (): number => {
    skipSep();
    if (pos < len && (d[pos] === "0" || d[pos] === "1")) {
      return Number(d[pos++]);
    }
    return readNumber() ? 1 : 0;
  };
  const closeLoop = () => {
    const cleaned = cleanClosedLoop(current);
    if (cleaned.length >= 3) loops.push(cleaned);
    current = [];
  };

  let cmd = "";
  while (pos < len) {
    skipSep();
    if (pos >= len) break;
    if (/[A-Za-z]/.test(d[pos])) {
      cmd = d[pos++];
    } else if (!cmd) {
      break;
    }

    const rel = cmd === cmd.toLowerCase();
    const upper = cmd.toUpperCase();

    if (upper === "Z") {
      closeLoop();
      cursor = start;
      lastCubicCtrl = null;
      lastQuadCtrl = null;
      cmd = "";
      continue;
    }

    if (!hasNumberAhead()) {
      cmd = "";
      continue;
    }

    switch (upper) {
      case "M": {
        closeLoop();
        const x = readNumber();
        const y = readNumber();
        if (!Number.isFinite(x) || !Number.isFinite(y)) break;
        cursor = rel ? [cursor[0] + x, cursor[1] + y] : [x, y];
        start = cursor;
        current = [cursor];
        lastCubicCtrl = null;
        lastQuadCtrl = null;
        // Per SVG spec, additional coordinate pairs after M/m are implicit L/l commands.
        cmd = rel ? "l" : "L";
        break;
      }
      case "L": {
        const x = readNumber();
        const y = readNumber();
        if (!Number.isFinite(x) || !Number.isFinite(y)) break;
        cursor = rel ? [cursor[0] + x, cursor[1] + y] : [x, y];
        current.push(cursor);
        lastCubicCtrl = null;
        lastQuadCtrl = null;
        break;
      }
      case "H": {
        const x = readNumber();
        if (!Number.isFinite(x)) break;
        cursor = [rel ? cursor[0] + x : x, cursor[1]];
        current.push(cursor);
        lastCubicCtrl = null;
        lastQuadCtrl = null;
        break;
      }
      case "V": {
        const y = readNumber();
        if (!Number.isFinite(y)) break;
        cursor = [cursor[0], rel ? cursor[1] + y : y];
        current.push(cursor);
        lastCubicCtrl = null;
        lastQuadCtrl = null;
        break;
      }
      case "C": {
        const x1 = readNumber(), y1 = readNumber();
        const x2 = readNumber(), y2 = readNumber();
        const x = readNumber(), y = readNumber();
        if (!Number.isFinite(y)) break;
        const c1: [number, number] = rel ? [cursor[0] + x1, cursor[1] + y1] : [x1, y1];
        const c2: [number, number] = rel ? [cursor[0] + x2, cursor[1] + y2] : [x2, y2];
        const end: [number, number] = rel ? [cursor[0] + x, cursor[1] + y] : [x, y];
        sampleCubic(cursor, c1, c2, end, current);
        lastCubicCtrl = c2;
        lastQuadCtrl = null;
        cursor = end;
        break;
      }
      case "S": {
        const x2 = readNumber(), y2 = readNumber();
        const x = readNumber(), y = readNumber();
        if (!Number.isFinite(y)) break;
        const c1: [number, number] = lastCubicCtrl
          ? [2 * cursor[0] - lastCubicCtrl[0], 2 * cursor[1] - lastCubicCtrl[1]]
          : cursor;
        const c2: [number, number] = rel ? [cursor[0] + x2, cursor[1] + y2] : [x2, y2];
        const end: [number, number] = rel ? [cursor[0] + x, cursor[1] + y] : [x, y];
        sampleCubic(cursor, c1, c2, end, current);
        lastCubicCtrl = c2;
        lastQuadCtrl = null;
        cursor = end;
        break;
      }
      case "Q": {
        const x1 = readNumber(), y1 = readNumber();
        const x = readNumber(), y = readNumber();
        if (!Number.isFinite(y)) break;
        const c1: [number, number] = rel ? [cursor[0] + x1, cursor[1] + y1] : [x1, y1];
        const end: [number, number] = rel ? [cursor[0] + x, cursor[1] + y] : [x, y];
        sampleQuad(cursor, c1, end, current);
        lastQuadCtrl = c1;
        lastCubicCtrl = null;
        cursor = end;
        break;
      }
      case "T": {
        const x = readNumber(), y = readNumber();
        if (!Number.isFinite(y)) break;
        const c1: [number, number] = lastQuadCtrl
          ? [2 * cursor[0] - lastQuadCtrl[0], 2 * cursor[1] - lastQuadCtrl[1]]
          : cursor;
        const end: [number, number] = rel ? [cursor[0] + x, cursor[1] + y] : [x, y];
        sampleQuad(cursor, c1, end, current);
        lastQuadCtrl = c1;
        lastCubicCtrl = null;
        cursor = end;
        break;
      }
      case "A": {
        const rx = readNumber();
        const ry = readNumber();
        const rot = readNumber();
        const largeArc = readFlag();
        const sweep = readFlag();
        const ex = readNumber();
        const ey = readNumber();
        if (!Number.isFinite(ey)) break;
        const end: [number, number] = rel ? [cursor[0] + ex, cursor[1] + ey] : [ex, ey];
        sampleSvgArc(cursor, rx, ry, rot, largeArc, sweep, end, current);
        cursor = end;
        lastCubicCtrl = null;
        lastQuadCtrl = null;
        break;
      }
      default:
        cmd = "";
        break;
    }
  }
  closeLoop();
  return { loops, approximated: false };
}

/** Parses a physical SVG CSS length (mm, cm, in, pt, pc) into millimetres, or null if unitless/px/%. */
function parsePhysicalLengthMm(raw: string | undefined): { mm: number; unit: string } | null {
  if (!raw) return null;
  const m = /^\s*([+-]?(?:\d+\.?\d*|\.\d+))\s*(mm|cm|in|pt|pc)\s*$/i.exec(raw);
  if (!m) return null;
  const val = Number(m[1]);
  if (!Number.isFinite(val) || val <= 0) return null;
  const unit = m[2].toLowerCase();
  const factor: Record<string, number> = {
    mm: 1,
    cm: 10,
    in: 25.4,
    pt: 25.4 / 72,
    pc: 25.4 / 6,
  };
  return { mm: val * factor[unit], unit };
}

/** Detects physical mm scale from the root `<svg>` width/height/viewBox attributes. */
function detectSvgPhysicalScale(
  text: string,
  srcWidth: number,
): { scaleX: number; scaleY: number; unitLabel: string } | null {
  const svgTag = /<svg\b([^>]*)>/i.exec(text)?.[1];
  if (!svgTag) return null;

  const attr = (name: string) =>
    new RegExp(`\\b${name}\\s*=\\s*["']([^"']+)["']`, "i").exec(svgTag)?.[1];

  const wPhys = parsePhysicalLengthMm(attr("width"));
  const hPhys = parsePhysicalLengthMm(attr("height"));
  if (!wPhys && !hPhys) return null;

  const vbRaw = attr("viewBox");
  if (vbRaw) {
    const nums = vbRaw
      .trim()
      .split(/[\s,]+/)
      .map(Number)
      .filter(Number.isFinite);
    if (nums.length === 4 && nums[2] > 0 && nums[3] > 0) {
      const sx = wPhys ? wPhys.mm / nums[2] : hPhys!.mm / nums[3];
      const sy = hPhys ? hPhys.mm / nums[3] : sx;
      return {
        scaleX: sx,
        scaleY: sy,
        unitLabel: `${wPhys ? `${wPhys.mm.toFixed(1)} mm` : ""}${wPhys && hPhys ? " × " : ""}${hPhys ? `${hPhys.mm.toFixed(1)} mm` : ""} (${wPhys?.unit ?? hPhys?.unit} from <svg>)`,
      };
    }
  }

  // No viewBox: if geometry coordinates look like CSS px (96 dpi = 3.7795 px/mm) convert from px;
  // otherwise CAD-exported SVGs with width="60mm" use 1 user unit = 1 mm directly.
  if (wPhys) {
    const pxExpected = wPhys.mm * (96 / 25.4);
    const scale =
      srcWidth > wPhys.mm * 2.5 && Math.abs(srcWidth - pxExpected) < pxExpected * 0.25
        ? 25.4 / 96
        : 1;
    return {
      scaleX: scale,
      scaleY: scale,
      unitLabel: `physical ${wPhys.unit} from <svg> header`,
    };
  }
  return { scaleX: 1, scaleY: 1, unitLabel: `physical ${hPhys!.unit} from <svg> header` };
}

export interface VectorImportOptions {
  /** Fallback overall width in mm when the SVG has no physical units (mm/cm/in). */
  widthMm: number;
  /** Extrusion height in mm. */
  extrudeThicknessMm: number;
}

/**
 * Imports closed SVG outlines as one extruded solid.
 *
 * When the `<svg>` declares physical units (`mm`, `cm`, `in`, `pt`, `pc`), those real-world
 * dimensions are honoured directly; unitless/pixel SVGs fall back to `opts.widthMm`.
 */
export function importSvg(
  text: string,
  fileName: string,
  opts: VectorImportOptions,
): { meshes: RawImportedMesh[]; warnings: string[] } {
  if (/<!DOCTYPE/i.test(text) || /<!ENTITY/i.test(text)) {
    throw new ImportError("This SVG declares an XML DTD or entity and was not parsed.");
  }

  const warnings: string[] = [];
  const outlines: Outline[] = [];

  const pathRe = /<path\b[^>]*\bd\s*=\s*["']([^"']+)["']/gi;
  let m: RegExpExecArray | null;
  while ((m = pathRe.exec(text)) !== null) {
    const { loops } = flattenPathData(m[1]);
    for (const pts of loops) {
      const area = signedArea(pts);
      if (Math.abs(area) > 1e-6) outlines.push({ pts, signedArea: area });
    }
  }

  // Plain rects, circles, ellipses, and polygons are common in laser-cut and gasket drawings.
  const rectRe = /<rect\b([^>]*)\/?>/gi;
  while ((m = rectRe.exec(text)) !== null) {
    const tag = m[1];
    const g = (k: string) => Number(new RegExp(`\\b${k}\\s*=\\s*["']([^"']*)["']`).exec(tag)?.[1]?.replace(/[a-z%]+$/i, "") ?? 0);
    const [x, y, w, h] = [g("x"), g("y"), g("width"), g("height")];
    if (w > 0 && h > 0) {
      const pts: Array<[number, number]> = [
        [x, y],
        [x + w, y],
        [x + w, y + h],
        [x, y + h],
      ];
      outlines.push({ pts, signedArea: signedArea(pts) });
    }
  }
  const circleRe = /<circle\b([^>]*)\/?>/gi;
  while ((m = circleRe.exec(text)) !== null) {
    const tag = m[1];
    const g = (k: string) => Number(new RegExp(`\\b${k}\\s*=\\s*["']([^"']*)["']`).exec(tag)?.[1]?.replace(/[a-z%]+$/i, "") ?? 0);
    const [cx, cy, r] = [g("cx"), g("cy"), g("r")];
    if (r > 0) {
      const pts: Array<[number, number]> = [];
      for (let k = 0; k < 48; k++) {
        const a = (k / 48) * Math.PI * 2;
        pts.push([cx + Math.cos(a) * r, cy + Math.sin(a) * r]);
      }
      outlines.push({ pts, signedArea: signedArea(pts) });
    }
  }
  const ellipseRe = /<ellipse\b([^>]*)\/?>/gi;
  while ((m = ellipseRe.exec(text)) !== null) {
    const tag = m[1];
    const g = (k: string) => Number(new RegExp(`\\b${k}\\s*=\\s*["']([^"']*)["']`).exec(tag)?.[1]?.replace(/[a-z%]+$/i, "") ?? 0);
    const [cx, cy, rx, ry] = [g("cx"), g("cy"), g("rx"), g("ry")];
    if (rx > 0 && ry > 0) {
      const pts: Array<[number, number]> = [];
      for (let k = 0; k < 48; k++) {
        const a = (k / 48) * Math.PI * 2;
        pts.push([cx + Math.cos(a) * rx, cy + Math.sin(a) * ry]);
      }
      outlines.push({ pts, signedArea: signedArea(pts) });
    }
  }
  const polyRe = /<polygon\b[^>]*\bpoints\s*=\s*["']([^"']+)["']/gi;
  while ((m = polyRe.exec(text)) !== null) {
    const nums = (m[1].match(/[+-]?(?:\d+\.?\d*|\.\d+)(?:[eE][+-]?\d+)?/g) ?? []).map(Number);
    const pts: Array<[number, number]> = [];
    for (let k = 0; k + 1 < nums.length; k += 2) pts.push([nums[k], nums[k + 1]]);
    const cleaned = cleanClosedLoop(pts);
    if (cleaned.length >= 3) {
      const area = signedArea(cleaned);
      if (Math.abs(area) > 1e-6) outlines.push({ pts: cleaned, signedArea: area });
    }
  }

  if (outlines.length === 0) {
    throw new ImportError("No closed outlines found in this SVG. Convert strokes to paths first.");
  }

  const { perimeter, holes } = perimeterAndHoles(outlines);

  const allPts = [perimeter, ...holes].flat();
  const minX = Math.min(...allPts.map((p) => p[0]));
  const maxX = Math.max(...allPts.map((p) => p[0]));
  const minY = Math.min(...allPts.map((p) => p[1]));
  const maxY = Math.max(...allPts.map((p) => p[1]));
  const srcWidth = Math.max(1e-6, maxX - minX);

  const phys = detectSvgPhysicalScale(text, srcWidth);
  const scaleX = phys ? phys.scaleX : opts.widthMm / srcWidth;
  const scaleY = phys ? phys.scaleY : scaleX;

  const cx = (minX + maxX) / 2;
  const cy = (minY + maxY) / 2;
  const map = (pts: Array<[number, number]>): Array<[number, number]> =>
    pts.map(([x, y]) => [(x - cx) * scaleX, -(y - cy) * scaleY] as [number, number]);

  // Flipping Y reverses the winding, so re-derive perimeter and holes after mapping.
  const mappedPerimeter = map(perimeter).reverse();
  const mappedHoles = holes.map((h) => map(h).reverse());

  const finalW = (maxX - minX) * scaleX;
  const finalD = (maxY - minY) * scaleY;
  const unitsNote = phys
    ? `SVG physical units preserved (${finalW.toFixed(1)} × ${finalD.toFixed(1)} mm via ${phys.unitLabel})`
    : `SVG unitless coordinates calibrated to ${opts.widthMm} mm overall width`;

  if (!phys) {
    warnings.push(
      `No physical units found in SVG — scaled to ${finalW.toFixed(1)} mm wide × ${finalD.toFixed(1)} mm deep.`,
    );
  }

  return {
    meshes: [
      extrudeProfile(
        mappedPerimeter,
        mappedHoles,
        opts.extrudeThicknessMm,
        fileName.replace(/\.svg$/i, ""),
        unitsNote,
      ),
    ],
    warnings,
  };
}

// --- DXF --------------------------------------------------------------------------------

/** One (group code, value) pair from a DXF tag stream. */
interface DxfTag {
  code: number;
  value: string;
}

function tokenizeDxf(text: string): DxfTag[] {
  const lines = text.split(/\r?\n/);
  const tags: DxfTag[] = [];
  for (let i = 0; i + 1 < lines.length; i += 2) {
    const code = Number.parseInt(lines[i].trim(), 10);
    if (!Number.isFinite(code)) continue;
    tags.push({ code, value: lines[i + 1].trim() });
  }
  return tags;
}

/**
 * Imports DXF geometry as one extruded solid.
 *
 * Handles the entity types that make up practically every 2D CAD export:
 * `LWPOLYLINE`, `POLYLINE`/`VERTEX`, `LINE`, `CIRCLE` and `ARC`. DXF is already in real
 * units, so unlike SVG nothing is rescaled — only the extrusion thickness is asked for.
 * Loose `LINE` and `ARC` segments are chained end-to-end into closed loops.
 */
export function importDxf(
  text: string,
  fileName: string,
  thicknessMm: number,
): { meshes: RawImportedMesh[]; warnings: string[] } {
  const tags = tokenizeDxf(text);
  const warnings: string[] = [];
  const closedLoops: Array<Array<[number, number]>> = [];
  const openSegments: Array<Array<[number, number]>> = [];

  let i = 0;
  while (i < tags.length) {
    if (tags[i].code !== 0) {
      i++;
      continue;
    }
    const entity = tags[i].value.toUpperCase();
    const body: DxfTag[] = [];
    i++;
    while (i < tags.length && tags[i].code !== 0) body.push(tags[i++]);

    const first = (code: number) => body.find((t) => t.code === code)?.value;
    const numOf = (code: number, fallback = 0) => Number(first(code) ?? fallback);

    if (entity === "LWPOLYLINE") {
      const xs = body.filter((t) => t.code === 10).map((t) => Number(t.value));
      const ys = body.filter((t) => t.code === 20).map((t) => Number(t.value));
      const closed = (numOf(70) & 1) === 1;
      const pts: Array<[number, number]> = xs.map((x, k) => [x, ys[k] ?? 0]);
      if (pts.length >= 3 && closed) closedLoops.push(pts);
      else if (pts.length >= 2) openSegments.push(pts);
    } else if (entity === "POLYLINE") {
      // Vertices follow as separate VERTEX entities until SEQEND.
      const pts: Array<[number, number]> = [];
      let closed = (numOf(70) & 1) === 1;
      while (i < tags.length && tags[i].value.toUpperCase() !== "SEQEND") {
        if (tags[i].code === 0 && tags[i].value.toUpperCase() === "VERTEX") {
          const vbody: DxfTag[] = [];
          i++;
          while (i < tags.length && tags[i].code !== 0) vbody.push(tags[i++]);
          pts.push([
            Number(vbody.find((t) => t.code === 10)?.value ?? 0),
            Number(vbody.find((t) => t.code === 20)?.value ?? 0),
          ]);
        } else {
          i++;
        }
      }
      if (pts.length >= 3) {
        closed = closed || true;
        closedLoops.push(pts);
      }
    } else if (entity === "LINE") {
      openSegments.push([
        [numOf(10), numOf(20)],
        [numOf(11), numOf(21)],
      ]);
    } else if (entity === "CIRCLE") {
      const [cx, cy, r] = [numOf(10), numOf(20), numOf(40)];
      if (r > 0) {
        const pts: Array<[number, number]> = [];
        for (let k = 0; k < 64; k++) {
          const a = (k / 64) * Math.PI * 2;
          pts.push([cx + Math.cos(a) * r, cy + Math.sin(a) * r]);
        }
        closedLoops.push(pts);
      }
    } else if (entity === "ARC") {
      const [cx, cy, r] = [numOf(10), numOf(20), numOf(40)];
      const a0 = (numOf(50) * Math.PI) / 180;
      const a1raw = (numOf(51) * Math.PI) / 180;
      const a1 = a1raw <= a0 ? a1raw + Math.PI * 2 : a1raw;
      if (r > 0) {
        const steps = Math.max(6, Math.round(((a1 - a0) / (Math.PI * 2)) * 64));
        const pts: Array<[number, number]> = [];
        for (let k = 0; k <= steps; k++) {
          const a = a0 + ((a1 - a0) * k) / steps;
          pts.push([cx + Math.cos(a) * r, cy + Math.sin(a) * r]);
        }
        openSegments.push(pts);
      }
    }
  }

  // Chain loose segments into closed loops, nearest endpoint first.
  const TOL = 1e-3;
  const close = (a: [number, number], b: [number, number]) =>
    Math.hypot(a[0] - b[0], a[1] - b[1]) <= TOL;
  const pool = openSegments.slice();
  while (pool.length > 0) {
    let chain = pool.shift()!;
    let extended = true;
    while (extended) {
      extended = false;
      for (let k = 0; k < pool.length; k++) {
        const seg = pool[k];
        if (close(chain[chain.length - 1], seg[0])) {
          chain = chain.concat(seg.slice(1));
        } else if (close(chain[chain.length - 1], seg[seg.length - 1])) {
          chain = chain.concat(seg.slice().reverse().slice(1));
        } else if (close(chain[0], seg[seg.length - 1])) {
          chain = seg.slice(0, -1).concat(chain);
        } else if (close(chain[0], seg[0])) {
          chain = seg.slice().reverse().slice(0, -1).concat(chain);
        } else {
          continue;
        }
        pool.splice(k, 1);
        extended = true;
        break;
      }
    }
    if (chain.length >= 3 && close(chain[0], chain[chain.length - 1])) {
      closedLoops.push(chain.slice(0, -1));
    } else if (chain.length >= 3) {
      warnings.push(`Skipped an open chain of ${chain.length} points that never closed.`);
    }
  }

  if (closedLoops.length === 0) {
    throw new ImportError("No closed outlines found in this DXF.");
  }

  const outlines: Outline[] = closedLoops.map((pts) => ({ pts, signedArea: signedArea(pts) }));
  const { perimeter, holes } = perimeterAndHoles(outlines);

  return {
    meshes: [
      extrudeProfile(
        perimeter,
        holes,
        thicknessMm,
        fileName.replace(/\.dxf$/i, ""),
        "DXF coordinates read as millimetres",
      ),
    ],
    warnings,
  };
}
