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
  // Stitch each hole into the perimeter with a bridge so a single simple polygon remains.
  let ring = perimeter.slice();
  for (const hole of holes) {
    // Bridge from the hole's rightmost vertex to the nearest perimeter vertex.
    let hStart = 0;
    for (let i = 1; i < hole.length; i++) if (hole[i][0] > hole[hStart][0]) hStart = i;
    let best = 0;
    let bestD = Infinity;
    for (let i = 0; i < ring.length; i++) {
      const d = (ring[i][0] - hole[hStart][0]) ** 2 + (ring[i][1] - hole[hStart][1]) ** 2;
      if (d < bestD) {
        bestD = d;
        best = i;
      }
    }
    const rotated = hole.slice(hStart).concat(hole.slice(0, hStart));
    ring = ring
      .slice(0, best + 1)
      .concat(rotated, [rotated[0]], ring.slice(best));
  }

  const capTris = triangulateCcw(ring);
  if (capTris.length === 0) {
    throw new ImportError("Could not triangulate this outline — it may self-intersect.");
  }

  const n = ring.length;
  const positions = new Float32Array(n * 6);
  for (let i = 0; i < n; i++) {
    positions[i * 3] = ring[i][0];
    positions[i * 3 + 1] = ring[i][1];
    positions[i * 3 + 2] = 0;
    positions[(n + i) * 3] = ring[i][0];
    positions[(n + i) * 3 + 1] = ring[i][1];
    positions[(n + i) * 3 + 2] = thickness;
  }

  const indices: number[] = [];
  // Bottom cap, wound downward; top cap, wound upward.
  for (let i = 0; i < capTris.length; i += 3) {
    indices.push(capTris[i], capTris[i + 2], capTris[i + 1]);
    indices.push(n + capTris[i], n + capTris[i + 1], n + capTris[i + 2]);
  }
  // Side walls.
  for (let i = 0; i < n; i++) {
    const j = (i + 1) % n;
    indices.push(i, j, n + j);
    indices.push(i, n + j, n + i);
  }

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

/**
 * Flattens one SVG path `d` attribute into closed polylines.
 *
 * Supports the commands that actually appear in exported outlines: M/L/H/V/C/S/Z in both
 * absolute and relative form. Quadratic and arc segments are approximated by their chord,
 * which is called out in the import warnings rather than silently pretended away.
 */
function flattenPathData(d: string): { loops: Array<Array<[number, number]>>; approximated: boolean } {
  const tokens = d.match(/[MmLlHhVvCcSsQqTtAaZz]|-?[\d.]+(?:e-?\d+)?/g) ?? [];
  const loops: Array<Array<[number, number]>> = [];
  let current: Array<[number, number]> = [];
  let cursor: [number, number] = [0, 0];
  let start: [number, number] = [0, 0];
  let lastControl: [number, number] | null = null;
  let approximated = false;
  let i = 0;

  const num = () => Number(tokens[i++]);
  const closeLoop = () => {
    if (current.length > 2) loops.push(current);
    current = [];
  };

  while (i < tokens.length) {
    const cmd = tokens[i++];
    const rel = cmd === cmd.toLowerCase();
    switch (cmd.toUpperCase()) {
      case "M": {
        closeLoop();
        const x = num();
        const y = num();
        cursor = rel ? [cursor[0] + x, cursor[1] + y] : [x, y];
        start = cursor;
        current = [cursor];
        lastControl = null;
        break;
      }
      case "L": {
        const x = num();
        const y = num();
        cursor = rel ? [cursor[0] + x, cursor[1] + y] : [x, y];
        current.push(cursor);
        lastControl = null;
        break;
      }
      case "H": {
        const x = num();
        cursor = [rel ? cursor[0] + x : x, cursor[1]];
        current.push(cursor);
        lastControl = null;
        break;
      }
      case "V": {
        const y = num();
        cursor = [cursor[0], rel ? cursor[1] + y : y];
        current.push(cursor);
        lastControl = null;
        break;
      }
      case "C": {
        const c1: [number, number] = rel
          ? [cursor[0] + num(), cursor[1] + num()]
          : [num(), num()];
        const c2: [number, number] = rel
          ? [cursor[0] + num(), cursor[1] + num()]
          : [num(), num()];
        const end: [number, number] = rel ? [cursor[0] + num(), cursor[1] + num()] : [num(), num()];
        sampleCubic(cursor, c1, c2, end, current);
        lastControl = c2;
        cursor = end;
        break;
      }
      case "S": {
        const c2: [number, number] = rel
          ? [cursor[0] + num(), cursor[1] + num()]
          : [num(), num()];
        const end: [number, number] = rel ? [cursor[0] + num(), cursor[1] + num()] : [num(), num()];
        const c1: [number, number] = lastControl
          ? [2 * cursor[0] - lastControl[0], 2 * cursor[1] - lastControl[1]]
          : cursor;
        sampleCubic(cursor, c1, c2, end, current);
        lastControl = c2;
        cursor = end;
        break;
      }
      case "Q":
      case "T":
      case "A": {
        // Approximated by its chord; reported in the warnings.
        approximated = true;
        const coordCount = cmd.toUpperCase() === "A" ? 7 : cmd.toUpperCase() === "Q" ? 4 : 2;
        const coords: number[] = [];
        for (let k = 0; k < coordCount; k++) coords.push(num());
        const ex = coords[coordCount - 2];
        const ey = coords[coordCount - 1];
        cursor = rel ? [cursor[0] + ex, cursor[1] + ey] : [ex, ey];
        current.push(cursor);
        lastControl = null;
        break;
      }
      case "Z": {
        current.push(start);
        closeLoop();
        cursor = start;
        lastControl = null;
        break;
      }
      default:
        break;
    }
  }
  closeLoop();
  return { loops, approximated };
}

export interface VectorImportOptions {
  /** Target overall width in mm; the profile is uniformly scaled to it. */
  widthMm: number;
  /** Extrusion height in mm. */
  extrudeThicknessMm: number;
}

/**
 * Imports closed SVG outlines as one extruded solid.
 *
 * SVG user units are meaningless as physical sizes, so the profile is calibrated: it is
 * uniformly scaled until its overall width equals `widthMm`, and Y is flipped because SVG's
 * Y axis points down while CAD's points up.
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
  let anyApproximated = false;

  const pathRe = /<path\b[^>]*\bd\s*=\s*"([^"]+)"/g;
  let m: RegExpExecArray | null;
  while ((m = pathRe.exec(text)) !== null) {
    const { loops, approximated } = flattenPathData(m[1]);
    anyApproximated = anyApproximated || approximated;
    for (const pts of loops) outlines.push({ pts, signedArea: signedArea(pts) });
  }

  // Plain rects and circles are common in laser-cut and gasket drawings.
  const rectRe = /<rect\b([^>]*)\/?>/g;
  while ((m = rectRe.exec(text)) !== null) {
    const tag = m[1];
    const g = (k: string) => Number(new RegExp(`${k}\\s*=\\s*"([^"]*)"`).exec(tag)?.[1] ?? 0);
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
  const circleRe = /<circle\b([^>]*)\/?>/g;
  while ((m = circleRe.exec(text)) !== null) {
    const tag = m[1];
    const g = (k: string) => Number(new RegExp(`${k}\\s*=\\s*"([^"]*)"`).exec(tag)?.[1] ?? 0);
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

  if (outlines.length === 0) {
    throw new ImportError("No closed outlines found in this SVG. Convert strokes to paths first.");
  }
  if (anyApproximated) {
    warnings.push("Quadratic and arc segments were approximated by straight chords.");
  }

  const { perimeter, holes } = perimeterAndHoles(outlines);

  // Calibrate to the requested physical width and flip SVG's downward Y axis.
  const allPts = [perimeter, ...holes].flat();
  const minX = Math.min(...allPts.map((p) => p[0]));
  const maxX = Math.max(...allPts.map((p) => p[0]));
  const minY = Math.min(...allPts.map((p) => p[1]));
  const maxY = Math.max(...allPts.map((p) => p[1]));
  const srcWidth = Math.max(1e-6, maxX - minX);
  const scale = opts.widthMm / srcWidth;
  const cx = (minX + maxX) / 2;
  const cy = (minY + maxY) / 2;
  const map = (pts: Array<[number, number]>): Array<[number, number]> =>
    pts.map(([x, y]) => [(x - cx) * scale, -(y - cy) * scale] as [number, number]);

  // Flipping Y reverses the winding, so re-derive perimeter and holes after mapping.
  const mappedPerimeter = map(perimeter).reverse();
  const mappedHoles = holes.map((h) => map(h).reverse());

  warnings.push(
    `Scaled to ${opts.widthMm} mm wide × ${(((maxY - minY) * scale)).toFixed(1)} mm deep (SVG units are not physical).`,
  );

  return {
    meshes: [
      extrudeProfile(
        mappedPerimeter,
        mappedHoles,
        opts.extrudeThicknessMm,
        fileName.replace(/\.svg$/i, ""),
        `SVG user units calibrated to ${opts.widthMm} mm overall width`,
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
