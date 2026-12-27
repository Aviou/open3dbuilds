// Spec 07 Optimization 8:
// Zero-GPU Pure-CPU 2×SSAA Multi-View CAD Rasterizer
// Renders a 1280×960 4-view contact sheet (iso, under, front, top) + optional odd-even stencil
// hatched ±45° section cut with dark-material anti-crush lift, adaptive inverted crisp CAD edges,
// and native PNG encoding via fflate (150-400ms, works in Browser AND Node CI).

import { zlibSync } from "fflate";
import type { PackedPartMesh, PartInstance } from "@/workers/protocol";

export type ViewName = "iso" | "under" | "front" | "top" | "right" | "back" | "left" | "bottom";

interface CameraBasis {
  right: [number, number, number];
  up: [number, number, number];
  forward: [number, number, number];
}

function normalize3(v: [number, number, number]): [number, number, number] {
  const l = Math.hypot(v[0], v[1], v[2]) || 1;
  return [v[0] / l, v[1] / l, v[2] / l];
}

function cross3(a: [number, number, number], b: [number, number, number]): [number, number, number] {
  return [
    a[1] * b[2] - a[2] * b[1],
    a[2] * b[0] - a[0] * b[2],
    a[0] * b[1] - a[1] * b[0],
  ];
}

function dot3(a: [number, number, number], b: [number, number, number]): number {
  return a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
}

function getViewBasis(view: ViewName): CameraBasis {
  const dirs: Record<ViewName, { eye: [number, number, number]; upRef: [number, number, number] }> = {
    iso: { eye: [1.0, -1.15, 0.85], upRef: [0, 0, 1] },
    under: { eye: [0.85, -0.95, -0.78], upRef: [0, 0, 1] },
    front: { eye: [0, -1, 0], upRef: [0, 0, 1] },
    top: { eye: [0, 0, 1], upRef: [0, 1, 0] },
    right: { eye: [1, 0, 0], upRef: [0, 0, 1] },
    back: { eye: [0, 1, 0], upRef: [0, 0, 1] },
    left: { eye: [-1, 0, 0], upRef: [0, 0, 1] },
    bottom: { eye: [0, 0, -1], upRef: [0, -1, 0] },
  };
  const cfg = dirs[view];
  const forward = normalize3(cfg.eye); // points from target toward camera
  const right = normalize3(cross3(cfg.upRef, forward));
  const up = normalize3(cross3(forward, right));
  return { right, up, forward };
}

function parseHexColor(hex: string): [number, number, number] {
  const clean = hex.replace(/^#/, "");
  const r = parseInt(clean.slice(0, 2), 16) || 180;
  const g = parseInt(clean.slice(2, 4), 16) || 180;
  const b = parseInt(clean.slice(4, 6), 16) || 180;
  // Dark-material anti-crush lift (Spec 07 Opt 8) so Vision LLM always reads dark part silhouettes
  const lift = (v: number) => Math.min(255, Math.round(28 + (v / 255) * 227));
  return [lift(r), lift(g), lift(b)];
}

function transformPt(m: Float32Array, x: number, y: number, z: number): [number, number, number] {
  return [
    m[0] * x + m[4] * y + m[8] * z + m[12],
    m[1] * x + m[5] * y + m[9] * z + m[13],
    m[2] * x + m[6] * y + m[10] * z + m[14],
  ];
}

interface RasterOptions {
  section?: { axis: "x" | "y" | "z"; mm: number };
}

/**
 * Clips a triangle in world space against the half-space `pt[axisIdx] <= planeMm`
 * (Sutherland-Hodgman) so triangles straddling a section cut never poke past the cap.
 */
export function clipTriangleToSectionPlane(
  v0: [number, number, number],
  v1: [number, number, number],
  v2: [number, number, number],
  axisIdx: 0 | 1 | 2,
  planeMm: number,
): Array<[[number, number, number], [number, number, number], [number, number, number]]> {
  const poly: Array<[number, number, number]> = [v0, v1, v2];
  const out: Array<[number, number, number]> = [];
  for (let i = 0; i < 3; i++) {
    const cur = poly[i];
    const nxt = poly[(i + 1) % 3];
    const dCur = cur[axisIdx] - planeMm;
    const dNxt = nxt[axisIdx] - planeMm;
    const inCur = dCur <= 1e-6;
    const inNxt = dNxt <= 1e-6;
    if (inCur) out.push(cur);
    if (inCur !== inNxt) {
      const denom = dCur - dNxt;
      const t = Math.abs(denom) > 1e-9 ? dCur / denom : 0.5;
      out.push([
        cur[0] + (nxt[0] - cur[0]) * t,
        cur[1] + (nxt[1] - cur[1]) * t,
        cur[2] + (nxt[2] - cur[2]) * t,
      ]);
    }
  }
  if (out.length < 3) return [];
  if (out.length === 3) return [[out[0], out[1], out[2]]];
  return [
    [out[0], out[1], out[2]],
    [out[0], out[2], out[3]],
  ];
}

function clipSegmentToSectionPlane(
  a: [number, number, number],
  b: [number, number, number],
  axisIdx: 0 | 1 | 2,
  planeMm: number,
): [[number, number, number], [number, number, number]] | null {
  const da = a[axisIdx] - planeMm;
  const db = b[axisIdx] - planeMm;
  if (da > 1e-6 && db > 1e-6) return null;
  if (da <= 1e-6 && db <= 1e-6) return [a, b];
  const t = da / (da - db);
  const mid: [number, number, number] = [
    a[0] + (b[0] - a[0]) * t,
    a[1] + (b[1] - a[1]) * t,
    a[2] + (b[2] - a[2]) * t,
  ];
  return da <= 1e-6 ? [a, mid] : [mid, b];
}

/**
 * Rasterizes a single view at 2x SSAA into target RGBA buffer (dstW x dstH)
 * placed at (offsetX, offsetY) inside a larger canvas (totalW x totalH).
 */
function rasterizeViewIntoTile(
  parts: PackedPartMesh[],
  instances: PartInstance[],
  overallBbox: [number, number, number, number, number, number],
  view: ViewName,
  dstRgba: Uint8Array,
  totalW: number,
  offsetX: number,
  offsetY: number,
  tileW: number,
  tileH: number,
  options?: RasterOptions,
): void {
  const ssW = tileW * 2;
  const ssH = tileH * 2;
  const pixels = ssW * ssH;

  // Warm studio background (#f6f6f3)
  const colorBuf = new Uint8Array(pixels * 3);
  for (let i = 0; i < pixels; i++) {
    colorBuf[i * 3] = 246;
    colorBuf[i * 3 + 1] = 246;
    colorBuf[i * 3 + 2] = 243;
  }
  const zBuf = new Float32Array(pixels);
  zBuf.fill(-1e9);

  const basis = getViewBasis(view);
  const cx = (overallBbox[0] + overallBbox[3]) * 0.5;
  const cy = (overallBbox[1] + overallBbox[4]) * 0.5;
  const cz = (overallBbox[2] + overallBbox[5]) * 0.5;

  // Project bbox corners to fit view snugly with 12% margin
  let minU = Infinity, maxU = -Infinity, minV = Infinity, maxV = -Infinity;
  for (const bx of [overallBbox[0], overallBbox[3]]) {
    for (const by of [overallBbox[1], overallBbox[4]]) {
      for (const bz of [overallBbox[2], overallBbox[5]]) {
        const rel: [number, number, number] = [bx - cx, by - cy, bz - cz];
        const u = dot3(rel, basis.right);
        const v = dot3(rel, basis.up);
        if (u < minU) minU = u;
        if (u > maxU) maxU = u;
        if (v < minV) minV = v;
        if (v > maxV) maxV = v;
      }
    }
  }
  const spanU = Math.max(20, maxU - minU);
  const spanV = Math.max(20, maxV - minV);
  const scale = Math.min((ssW * 0.84) / spanU, (ssH * 0.84) / spanV);
  const midU = (minU + maxU) * 0.5;
  const midV = (minV + maxV) * 0.5;

  const project = (wx: number, wy: number, wz: number): [number, number, number] => {
    const rel: [number, number, number] = [wx - cx, wy - cy, wz - cz];
    const u = dot3(rel, basis.right);
    const v = dot3(rel, basis.up);
    const depth = dot3(rel, basis.forward);
    return [(u - midU) * scale + ssW * 0.5, ssH * 0.5 - (v - midV) * scale, depth];
  };

  // Two-sided industrial key light direction in camera space
  const lightDir = normalize3([
    basis.right[0] * 0.45 + basis.up[0] * 0.52 + basis.forward[0] * 0.72,
    basis.right[1] * 0.45 + basis.up[1] * 0.52 + basis.forward[1] * 0.72,
    basis.right[2] * 0.45 + basis.up[2] * 0.52 + basis.forward[2] * 0.72,
  ]);

  const partMap = new Map(parts.map((p) => [p.partId, p]));
  const section = options?.section;

  // Rasterize triangles per instance
  for (let instIdx = 0; instIdx < instances.length; instIdx++) {
    const inst = instances[instIdx];
    const part = partMap.get(inst.partId);
    if (!part) continue;
    // Reference context geometry is not the design under review — it would otherwise
    // dominate the contact sheet the vision critic scores.
    if (part.process === "reference") continue;

    const [br, bg, bb] = parseHexColor(inst.colorHex);
    const pos = part.positions;
    const idx = part.indices;
    const m = inst.matrix16;
    const triCount = Math.floor(idx.length / 3);

    // Odd-even stencil buffer per solid when section cut is active
    const stencil = section ? new Uint8Array(pixels) : null;
    const secDepth = section
      ? project(
          section.axis === "x" ? section.mm : cx,
          section.axis === "y" ? section.mm : cy,
          section.axis === "z" ? section.mm : cz,
        )[2]
      : 0;

    for (let t = 0; t < triCount; t++) {
      const i0 = idx[t * 3] * 3;
      const i1 = idx[t * 3 + 1] * 3;
      const i2 = idx[t * 3 + 2] * 3;

      const rawW0 = transformPt(m, pos[i0], pos[i0 + 1], pos[i0 + 2]);
      const rawW1 = transformPt(m, pos[i1], pos[i1 + 1], pos[i1 + 2]);
      const rawW2 = transformPt(m, pos[i2], pos[i2 + 1], pos[i2 + 2]);

      const clippedTris: Array<[[number, number, number], [number, number, number], [number, number, number]]> =
        section
          ? clipTriangleToSectionPlane(
              rawW0,
              rawW1,
              rawW2,
              section.axis === "x" ? 0 : section.axis === "y" ? 1 : 2,
              section.mm,
            )
          : [[rawW0, rawW1, rawW2]];

      for (const [w0, w1, w2] of clippedTris) {
        const p0 = project(w0[0], w0[1], w0[2]);
        const p1 = project(w1[0], w1[1], w1[2]);
        const p2 = project(w2[0], w2[1], w2[2]);

        const area = (p1[0] - p0[0]) * (p2[1] - p0[1]) - (p2[0] - p0[0]) * (p1[1] - p0[1]);
        if (Math.abs(area) < 0.05) continue;

        // Face normal for shading
        const e1: [number, number, number] = [w1[0] - w0[0], w1[1] - w0[1], w1[2] - w0[2]];
        const e2: [number, number, number] = [w2[0] - w0[0], w2[1] - w0[1], w2[2] - w0[2]];
        const fn = normalize3(cross3(e1, e2));
        const shade = 0.45 + 0.55 * Math.abs(dot3(fn, lightDir));
        const sr = Math.min(255, Math.round(br * shade));
        const sg = Math.min(255, Math.round(bg * shade));
        const sb = Math.min(255, Math.round(bb * shade));

        const xMin = Math.max(0, Math.floor(Math.min(p0[0], p1[0], p2[0])));
        const xMax = Math.min(ssW - 1, Math.ceil(Math.max(p0[0], p1[0], p2[0])));
        const yMin = Math.max(0, Math.floor(Math.min(p0[1], p1[1], p2[1])));
        const yMax = Math.min(ssH - 1, Math.ceil(Math.max(p0[1], p1[1], p2[1])));
        const invArea = 1 / area;

        for (let py = yMin; py <= yMax; py++) {
          const cyP = py + 0.5;
          const rowOff = py * ssW;
          for (let px = xMin; px <= xMax; px++) {
            const cxP = px + 0.5;
            const b0 = ((p1[0] - cxP) * (p2[1] - cyP) - (p2[0] - cxP) * (p1[1] - cyP)) * invArea;
            const b1 = ((p2[0] - cxP) * (p0[1] - cyP) - (p0[0] - cxP) * (p2[1] - cyP)) * invArea;
            const b2 = 1 - b0 - b1;
            if (b0 < 0 || b1 < 0 || b2 < 0) continue;

            const pixIdx = rowOff + px;
            const z = b0 * p0[2] + b1 * p1[2] + b2 * p2[2];

            if (stencil) {
              stencil[pixIdx] ^= 1;
            }

            if (z > zBuf[pixIdx]) {
              zBuf[pixIdx] = z;
              colorBuf[pixIdx * 3] = sr;
              colorBuf[pixIdx * 3 + 1] = sg;
              colorBuf[pixIdx * 3 + 2] = sb;
            }
          }
        }
      }
    }

    // Odd-even hatched ±45° section cap fill per solid (Spec 07 Opt 8)
    if (stencil) {
      const sign = instIdx % 2 === 0 ? 1 : -1;
      for (let py = 0; py < ssH; py++) {
        const rowOff = py * ssW;
        for (let px = 0; px < ssW; px++) {
          const pixIdx = rowOff + px;
          if (stencil[pixIdx] === 1 && secDepth >= zBuf[pixIdx] - 2.0) {
            zBuf[pixIdx] = secDepth;
            const mod = (((px + sign * py) % 20) + 20) % 20;
            const hatchFactor = mod < 3 ? 0.62 : 0.96;
            colorBuf[pixIdx * 3] = Math.round(br * hatchFactor);
            colorBuf[pixIdx * 3 + 1] = Math.round(bg * hatchFactor);
            colorBuf[pixIdx * 3 + 2] = Math.round(bb * hatchFactor);
          }
        }
      }
    }

    // Overlay explicit crisp CAD edge lines with Z-buffer bias & adaptive dark-surface inversion
    const edges = part.edgeLines;
    for (let e = 0; e < edges.length; e += 6) {
      let wa = transformPt(m, edges[e], edges[e + 1], edges[e + 2]);
      let wb = transformPt(m, edges[e + 3], edges[e + 4], edges[e + 5]);
      if (section) {
        const ax: 0 | 1 | 2 = section.axis === "x" ? 0 : section.axis === "y" ? 1 : 2;
        const clipped = clipSegmentToSectionPlane(wa, wb, ax, section.mm);
        if (!clipped) continue;
        wa = clipped[0];
        wb = clipped[1];
      }
      const pa = project(wa[0], wa[1], wa[2]);
      const pb = project(wb[0], wb[1], wb[2]);
      const steps = Math.max(1, Math.ceil(Math.max(Math.abs(pb[0] - pa[0]), Math.abs(pb[1] - pa[1]))));
      for (let s = 0; s <= steps; s++) {
        const t = s / steps;
        const px = Math.round(pa[0] + (pb[0] - pa[0]) * t);
        const py = Math.round(pa[1] + (pb[1] - pa[1]) * t);
        if (px < 0 || px >= ssW || py < 0 || py >= ssH) continue;
        const pixIdx = py * ssW + px;
        const z = pa[2] + (pb[2] - pa[2]) * t;
        // Depth bias oVe = 3.0 mm to prevent Z-fighting on faces
        if (z + 3.0 >= zBuf[pixIdx]) {
          const lum =
            0.299 * colorBuf[pixIdx * 3] +
            0.587 * colorBuf[pixIdx * 3 + 1] +
            0.114 * colorBuf[pixIdx * 3 + 2];
          // Adaptive inverted edge on dark pixels (Spec 07 Opt 8)
          const edgeVal = lum < 64 ? 175 : 22;
          colorBuf[pixIdx * 3] = edgeVal;
          colorBuf[pixIdx * 3 + 1] = edgeVal;
          colorBuf[pixIdx * 3 + 2] = edgeVal;
        }
      }
    }
  }

  // 2×2 Box Filter SSAA Downsample into destination tile
  for (let y = 0; y < tileH; y++) {
    const sy0 = y * 2;
    const sy1 = sy0 + 1;
    const dstRow = (offsetY + y) * totalW;
    for (let x = 0; x < tileW; x++) {
      const sx0 = x * 2;
      const sx1 = sx0 + 1;
      const i00 = (sy0 * ssW + sx0) * 3;
      const i10 = (sy0 * ssW + sx1) * 3;
      const i01 = (sy1 * ssW + sx0) * 3;
      const i11 = (sy1 * ssW + sx1) * 3;

      const dIdx = (dstRow + offsetX + x) * 4;
      dstRgba[dIdx] = (colorBuf[i00] + colorBuf[i10] + colorBuf[i01] + colorBuf[i11]) >> 2;
      dstRgba[dIdx + 1] = (colorBuf[i00 + 1] + colorBuf[i10 + 1] + colorBuf[i01 + 1] + colorBuf[i11 + 1]) >> 2;
      dstRgba[dIdx + 2] = (colorBuf[i00 + 2] + colorBuf[i10 + 2] + colorBuf[i01 + 2] + colorBuf[i11 + 2]) >> 2;
      dstRgba[dIdx + 3] = 255;
    }
  }
}

// Native zero-dependency PNG encoder (CRC32 + IHDR/IDAT/IEND via fflate.zlibSync)
const CRC_TABLE = new Uint32Array(256);
for (let n = 0; n < 256; n++) {
  let c = n;
  for (let k = 0; k < 8; k++) {
    c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
  }
  CRC_TABLE[n] = c >>> 0;
}

function crc32(bytes: Uint8Array): number {
  let c = 0xffffffff;
  for (let i = 0; i < bytes.length; i++) {
    c = CRC_TABLE[(c ^ bytes[i]) & 0xff] ^ (c >>> 8);
  }
  return (c ^ 0xffffffff) >>> 0;
}

function makePngChunk(type: string, data: Uint8Array): Uint8Array {
  const chunk = new Uint8Array(12 + data.length);
  const dv = new DataView(chunk.buffer);
  dv.setUint32(0, data.length, false);
  for (let i = 0; i < 4; i++) chunk[4 + i] = type.charCodeAt(i);
  chunk.set(data, 8);
  const crc = crc32(chunk.subarray(4, 8 + data.length));
  dv.setUint32(8 + data.length, crc, false);
  return chunk;
}

export function encodeRgbaToPng(rgba: Uint8Array, width: number, height: number): Uint8Array {
  // Add filter byte 0 per scanline
  const raw = new Uint8Array(height * (1 + width * 4));
  const rowBytes = width * 4;
  for (let y = 0; y < height; y++) {
    raw[y * (rowBytes + 1)] = 0;
    raw.set(rgba.subarray(y * rowBytes, (y + 1) * rowBytes), y * (rowBytes + 1) + 1);
  }
  const compressed = zlibSync(raw, { level: 6 });

  const ihdr = new Uint8Array(13);
  const dv = new DataView(ihdr.buffer);
  dv.setUint32(0, width, false);
  dv.setUint32(4, height, false);
  ihdr[8] = 8; // bit depth
  ihdr[9] = 6; // RGBA
  ihdr[10] = 0;
  ihdr[11] = 0;
  ihdr[12] = 0;

  const sig = new Uint8Array([137, 80, 78, 71, 13, 10, 26, 10]);
  const cIhdr = makePngChunk("IHDR", ihdr);
  const cIdat = makePngChunk("IDAT", compressed);
  const cIend = makePngChunk("IEND", new Uint8Array(0));

  const out = new Uint8Array(sig.length + cIhdr.length + cIdat.length + cIend.length);
  let off = 0;
  for (const part of [sig, cIhdr, cIdat, cIend]) {
    out.set(part, off);
    off += part.length;
  }
  return out;
}

export function pngBytesToDataUrl(png: Uint8Array): string {
  let bin = "";
  const chunkSize = 0x8000;
  for (let i = 0; i < png.length; i += chunkSize) {
    bin += String.fromCharCode(...png.subarray(i, i + chunkSize));
  }
  return `data:image/png;base64,${btoa(bin)}`;
}

/**
 * Renders the standardized 1280×960 4-view contact sheet (iso, under, front, top)
 * with 2×SSAA and divider hairlines.
 */
export function render4ViewContactSheetPng(
  parts: PackedPartMesh[],
  instances: PartInstance[],
  overallBbox: [number, number, number, number, number, number],
  views: [ViewName, ViewName, ViewName, ViewName] = ["iso", "under", "front", "top"],
  scaleDivisor = 1, // use 1 for 1280×960 full spec, or 2 for 640×480 fast thumbnail
): { png: Uint8Array; dataUrl: string; width: number; height: number } {
  const width = Math.round(1280 / scaleDivisor);
  const height = Math.round(960 / scaleDivisor);
  const halfW = width >> 1;
  const halfH = height >> 1;
  const rgba = new Uint8Array(width * height * 4);

  rasterizeViewIntoTile(parts, instances, overallBbox, views[0], rgba, width, 0, 0, halfW, halfH);
  rasterizeViewIntoTile(parts, instances, overallBbox, views[1], rgba, width, halfW, 0, halfW, halfH);
  rasterizeViewIntoTile(parts, instances, overallBbox, views[2], rgba, width, 0, halfH, halfW, halfH);
  rasterizeViewIntoTile(parts, instances, overallBbox, views[3], rgba, width, halfW, halfH, halfW, halfH);

  // Draw crisp 1px quadrant dividers
  for (let x = 0; x < width; x++) {
    const idx = (halfH * width + x) * 4;
    rgba[idx] = 205; rgba[idx + 1] = 205; rgba[idx + 2] = 200; rgba[idx + 3] = 255;
  }
  for (let y = 0; y < height; y++) {
    const idx = (y * width + halfW) * 4;
    rgba[idx] = 205; rgba[idx + 1] = 205; rgba[idx + 2] = 200; rgba[idx + 3] = 255;
  }

  const png = encodeRgbaToPng(rgba, width, height);
  return { png, dataUrl: pngBytesToDataUrl(png), width, height };
}

/**
 * Renders a 2×SSAA hatched ±45° section-cut PNG along the specified axis.
 */
export function renderHatchedSectionCutPng(
  parts: PackedPartMesh[],
  instances: PartInstance[],
  overallBbox: [number, number, number, number, number, number],
  axis: "x" | "y" | "z" = "x",
  mm = 0,
): { png: Uint8Array; dataUrl: string } {
  const width = 640;
  const height = 480;
  const rgba = new Uint8Array(width * height * 4);
  const view: ViewName = axis === "x" ? "iso" : axis === "y" ? "iso" : "top";
  rasterizeViewIntoTile(parts, instances, overallBbox, view, rgba, width, 0, 0, width, height, {
    section: { axis, mm },
  });
  const png = encodeRgbaToPng(rgba, width, height);
  return { png, dataUrl: pngBytesToDataUrl(png) };
}

/**
 * Renders an exploded isometric PNG for multi-part assemblies so the vision critic can
 * verify mating features, internal pins, and clearance pockets between separate parts.
 */
export function renderExplodedContactViewPng(
  parts: PackedPartMesh[],
  instances: PartInstance[],
  overallBbox: [number, number, number, number, number, number],
  explodeFactor = 0.65,
): { png: Uint8Array; dataUrl: string } {
  const width = 640;
  const height = 480;
  const rgba = new Uint8Array(width * height * 4);
  const explodedInstances: PartInstance[] = instances.map((inst) => {
    const m = new Float32Array(inst.matrix16);
    m[12] += inst.explodeDir[0] * explodeFactor;
    m[13] += inst.explodeDir[1] * explodeFactor;
    m[14] += inst.explodeDir[2] * explodeFactor;
    return { ...inst, matrix16: m };
  });
  const expandedBbox: [number, number, number, number, number, number] = [
    overallBbox[0],
    overallBbox[1],
    overallBbox[2],
    overallBbox[3],
    overallBbox[4],
    overallBbox[5],
  ];
  for (const inst of explodedInstances) {
    const dx = inst.explodeDir[0] * explodeFactor;
    const dy = inst.explodeDir[1] * explodeFactor;
    const dz = inst.explodeDir[2] * explodeFactor;
    expandedBbox[0] = Math.min(expandedBbox[0], overallBbox[0] + dx);
    expandedBbox[1] = Math.min(expandedBbox[1], overallBbox[1] + dy);
    expandedBbox[2] = Math.min(expandedBbox[2], overallBbox[2] + dz);
    expandedBbox[3] = Math.max(expandedBbox[3], overallBbox[3] + dx);
    expandedBbox[4] = Math.max(expandedBbox[4], overallBbox[4] + dy);
    expandedBbox[5] = Math.max(expandedBbox[5], overallBbox[5] + dz);
  }
  rasterizeViewIntoTile(parts, explodedInstances, expandedBbox, "iso", rgba, width, 0, 0, width, height);
  const png = encodeRgbaToPng(rgba, width, height);
  return { png, dataUrl: pngBytesToDataUrl(png) };
}
