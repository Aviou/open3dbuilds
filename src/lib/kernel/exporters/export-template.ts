// True-scale 1:1 printable template.
//
// The point of this file is that you can print it, lay the paper on your workpiece, and
// mark real holes through it. That only works if the SVG is dimensioned in physical units,
// so the root carries `width="<W>mm" height="<H>mm"` with a `viewBox` in millimetres —
// which makes 1 user unit exactly 1 mm — and a 50 mm calibration square is drawn on every
// sheet so a mis-scaled print is caught before anything is cut.
//
// Lazy-loaded from the Export menu; nothing here reaches an initial bundle.

import type { PackedPartMesh, PartInstance } from "@/workers/protocol";

/** Paper margin around the drawing, in mm. */
const MARGIN_MM = 12;
/** Side of the print-scale calibration square, in mm. */
export const CALIBRATION_SQUARE_MM = 50;

type Vec2 = [number, number];

function applyMatrix(m: Float32Array, x: number, y: number, z: number): [number, number, number] {
  // Column-major 4x4, matching `makeMatrix16`.
  return [
    m[0] * x + m[4] * y + m[8] * z + m[12],
    m[1] * x + m[5] * y + m[9] * z + m[13],
    m[2] * x + m[6] * y + m[10] * z + m[14],
  ];
}

/**
 * Outline of one body projected onto the XY plane.
 *
 * Boundary edges of the projected triangle set are the silhouette: an edge shared by two
 * triangles is interior, an edge used once is on the outline. Triangles that project to
 * almost nothing (a wall seen edge-on) are dropped so a vertical face does not contribute a
 * spurious hairline.
 */
function projectOutline(
  part: PackedPartMesh,
  matrix16: Float32Array,
): { segments: Array<[Vec2, Vec2]>; bounds: [number, number, number, number] } {
  const pts: Vec2[] = [];
  const vertCount = part.positions.length / 3;
  let minX = Infinity;
  let minY = Infinity;
  let maxX = -Infinity;
  let maxY = -Infinity;

  for (let i = 0; i < vertCount; i++) {
    const [x, y] = applyMatrix(
      matrix16,
      part.positions[i * 3],
      part.positions[i * 3 + 1],
      part.positions[i * 3 + 2],
    );
    pts.push([x, y]);
    if (x < minX) minX = x;
    if (y < minY) minY = y;
    if (x > maxX) maxX = x;
    if (y > maxY) maxY = y;
  }

  // Quantise to 0.05 mm so coincident vertices from different triangles share a key.
  const key = (a: number, b: number) => `${Math.round(a * 20)},${Math.round(b * 20)}`;
  const edgeUse = new Map<string, { a: Vec2; b: Vec2; count: number }>();

  for (let t = 0; t < part.indices.length; t += 3) {
    const i0 = part.indices[t];
    const i1 = part.indices[t + 1];
    const i2 = part.indices[t + 2];
    const p0 = pts[i0];
    const p1 = pts[i1];
    const p2 = pts[i2];
    const area2 = Math.abs((p1[0] - p0[0]) * (p2[1] - p0[1]) - (p1[1] - p0[1]) * (p2[0] - p0[0]));
    if (area2 < 0.02) continue; // seen edge-on

    for (const [a, b] of [
      [p0, p1],
      [p1, p2],
      [p2, p0],
    ] as Array<[Vec2, Vec2]>) {
      const ka = key(a[0], a[1]);
      const kb = key(b[0], b[1]);
      if (ka === kb) continue;
      const id = ka < kb ? `${ka}|${kb}` : `${kb}|${ka}`;
      const entry = edgeUse.get(id);
      if (entry) entry.count++;
      else edgeUse.set(id, { a, b, count: 1 });
    }
  }

  const segments: Array<[Vec2, Vec2]> = [];
  for (const edge of edgeUse.values()) {
    if (edge.count === 1) segments.push([edge.a, edge.b]);
  }

  return { segments, bounds: [minX, minY, maxX, maxY] };
}

/** Circular bores in this body, as `[cx, cy, diameter]` in projected mm. */
function findHoleCrosshairs(part: PackedPartMesh, matrix16: Float32Array): Array<[number, number, number]> {
  const holes: Array<[number, number, number]> = [];
  for (const face of part.facesMeta) {
    if (face.kind !== "cylinder" || !face.radius || !face.origin) continue;
    if (face.radius < 0.5 || face.radius > 60) continue;
    const [cx, cy] = applyMatrix(matrix16, face.origin[0], face.origin[1], face.origin[2]);
    // Collapse bores that share a centre to within 0.3 mm (top and bottom of one hole).
    if (holes.some((h) => Math.hypot(h[0] - cx, h[1] - cy) < 0.3)) continue;
    holes.push([cx, cy, Number((face.radius * 2).toFixed(2))]);
  }
  return holes;
}

function esc(text: string): string {
  return text
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");
}

export interface TemplateOptions {
  projectTitle: string;
  printerName?: string;
}

/**
 * Builds a 1:1 mm SVG template of every printed part, laid out side by side.
 *
 * `reference` context geometry and bought hardware are left out: a template is something you
 * mark out against, and neither of those is made here.
 */
export function buildOneToOneTemplateSvg(
  parts: PackedPartMesh[],
  instances: PartInstance[],
  opts: TemplateOptions,
): string {
  const processByPartId = new Map(parts.map((p) => [p.partId, p.process ?? "print"]));
  const printable = instances.filter((i) => (processByPartId.get(i.partId) ?? "print") === "print");
  const partMap = new Map(parts.map((p) => [p.partId, p]));

  // Each body gets its own cell, flowed left to right with a 10 mm gutter.
  const GUTTER = 10;
  const cells: Array<{
    name: string;
    segments: Array<[Vec2, Vec2]>;
    holes: Array<[number, number, number]>;
    w: number;
    d: number;
    offsetX: number;
    offsetY: number;
    minX: number;
    minY: number;
  }> = [];

  let cursorX = MARGIN_MM;
  let rowHeight = 0;
  const seen = new Set<string>();
  for (const inst of printable) {
    if (seen.has(inst.partId)) continue;
    seen.add(inst.partId);
    const part = partMap.get(inst.partId);
    if (!part) continue;

    const { segments, bounds } = projectOutline(part, inst.matrix16);
    if (segments.length === 0) continue;
    const w = Math.max(1, bounds[2] - bounds[0]);
    const d = Math.max(1, bounds[3] - bounds[1]);

    cells.push({
      name: inst.name,
      segments,
      holes: findHoleCrosshairs(part, inst.matrix16),
      w,
      d,
      offsetX: cursorX,
      offsetY: MARGIN_MM,
      minX: bounds[0],
      minY: bounds[1],
    });
    cursorX += w + GUTTER;
    rowHeight = Math.max(rowHeight, d);
  }

  if (cells.length === 0) {
    throw new Error("No printable geometry to put on a template.");
  }

  const calibTop = MARGIN_MM + rowHeight + 18;
  const sheetW = Math.max(cursorX - GUTTER + MARGIN_MM, MARGIN_MM * 2 + CALIBRATION_SQUARE_MM + 90);
  const sheetH = calibTop + CALIBRATION_SQUARE_MM + MARGIN_MM + 8;

  const body: string[] = [];

  for (const cell of cells) {
    const tx = cell.offsetX - cell.minX;
    const ty = cell.offsetY - cell.minY;
    const path = cell.segments
      .map(([a, b]) => `M${(a[0] + tx).toFixed(3)} ${(a[1] + ty).toFixed(3)}L${(b[0] + tx).toFixed(3)} ${(b[1] + ty).toFixed(3)}`)
      .join("");

    body.push(`  <g data-part="${esc(cell.name)}">`);
    body.push(
      `    <path d="${path}" fill="none" stroke="#111111" stroke-width="0.3" stroke-linecap="round"/>`,
    );

    for (const [hx, hy, dia] of cell.holes) {
      const cx = hx + tx;
      const cy = hy + ty;
      const r = dia / 2;
      body.push(
        `    <circle cx="${cx.toFixed(3)}" cy="${cy.toFixed(3)}" r="${r.toFixed(3)}" fill="none" stroke="#c83839" stroke-width="0.25" stroke-dasharray="1.2 0.8"/>`,
      );
      // Crosshair, 2 mm past the bore so a centre punch has something to aim at.
      body.push(
        `    <path d="M${(cx - r - 2).toFixed(3)} ${cy.toFixed(3)}H${(cx + r + 2).toFixed(3)}M${cx.toFixed(3)} ${(cy - r - 2).toFixed(3)}V${(cy + r + 2).toFixed(3)}" stroke="#c83839" stroke-width="0.2"/>`,
      );
      body.push(
        `    <text x="${(cx + r + 2.6).toFixed(3)}" y="${(cy - 0.8).toFixed(3)}" font-family="monospace" font-size="2.6" fill="#c83839">\u00d8${dia}</text>`,
      );
    }

    // Part label and overall dimension callout under the outline.
    const labelY = cell.offsetY + cell.d + 5;
    body.push(
      `    <text x="${cell.offsetX.toFixed(3)}" y="${labelY.toFixed(3)}" font-family="sans-serif" font-size="3.2" font-weight="600" fill="#111111">${esc(cell.name)}</text>`,
    );
    body.push(
      `    <text x="${cell.offsetX.toFixed(3)}" y="${(labelY + 4).toFixed(3)}" font-family="monospace" font-size="2.8" fill="#555555">${cell.w.toFixed(1)} \u00d7 ${cell.d.toFixed(1)} mm</text>`,
    );
    // Horizontal dimension line with end ticks.
    body.push(
      `    <path d="M${cell.offsetX.toFixed(3)} ${(labelY + 7).toFixed(3)}h${cell.w.toFixed(3)}M${cell.offsetX.toFixed(3)} ${(labelY + 5.5).toFixed(3)}v3M${(cell.offsetX + cell.w).toFixed(3)} ${(labelY + 5.5).toFixed(3)}v3" stroke="#555555" stroke-width="0.2"/>`,
    );
    body.push("  </g>");
  }

  const calibX = MARGIN_MM;
  body.push(`  <g data-calibration="${CALIBRATION_SQUARE_MM}mm">`);
  body.push(
    `    <rect x="${calibX}" y="${calibTop}" width="${CALIBRATION_SQUARE_MM}" height="${CALIBRATION_SQUARE_MM}" fill="none" stroke="#2563eb" stroke-width="0.4"/>`,
  );
  body.push(
    `    <text x="${calibX + 2}" y="${calibTop + 8}" font-family="sans-serif" font-size="3.4" font-weight="700" fill="#2563eb">${CALIBRATION_SQUARE_MM} \u00d7 ${CALIBRATION_SQUARE_MM} mm</text>`,
  );
  body.push(
    `    <text x="${calibX + 2}" y="${calibTop + 13.5}" font-family="sans-serif" font-size="2.8" fill="#2563eb">Measure this square. If it is not exactly ${CALIBRATION_SQUARE_MM} mm,</text>`,
  );
  body.push(
    `    <text x="${calibX + 2}" y="${calibTop + 17.5}" font-family="sans-serif" font-size="2.8" fill="#2563eb">reprint at 100% scale / &quot;Actual size&quot; with no page fitting.</text>`,
  );
  body.push("  </g>");

  const subtitle = [
    `1:1 template`,
    opts.printerName ? `printer ${opts.printerName}` : null,
    `${cells.length} printed ${cells.length === 1 ? "part" : "parts"}`,
  ]
    .filter(Boolean)
    .join(" \u00b7 ");

  return `<?xml version="1.0" encoding="UTF-8"?>
<svg xmlns="http://www.w3.org/2000/svg" version="1.1"
     width="${sheetW.toFixed(2)}mm" height="${sheetH.toFixed(2)}mm"
     viewBox="0 0 ${sheetW.toFixed(2)} ${sheetH.toFixed(2)}">
  <title>${esc(opts.projectTitle)} — 1:1 printable template</title>
  <desc>${esc(subtitle)}. Generated by open3dbuilds. Print at 100% scale.</desc>
  <rect width="100%" height="100%" fill="#ffffff"/>
  <text x="${MARGIN_MM}" y="${(MARGIN_MM - 5).toFixed(2)}" font-family="sans-serif" font-size="4" font-weight="700" fill="#111111">${esc(opts.projectTitle)}</text>
  <text x="${MARGIN_MM}" y="${(MARGIN_MM - 1).toFixed(2)}" font-family="sans-serif" font-size="2.8" fill="#555555">${esc(subtitle)}</text>
${body.join("\n")}
</svg>
`;
}

/**
 * Opens the 1:1 template in a print window.
 *
 * The SVG is embedded at its own physical size inside an `@page` with zero margin, so the
 * browser's print dialog has nothing to scale and "Actual size" is the natural result.
 */
export function printOneToOneTemplate(svg: string, projectTitle: string): void {
  const win = window.open("", "_blank", "noopener,noreferrer,width=900,height=1100");
  if (!win) {
    throw new Error("The browser blocked the print window — allow pop-ups for this site.");
  }
  const encoded = `data:image/svg+xml;base64,${btoa(unescape(encodeURIComponent(svg)))}`;
  win.document.write(
    `<!doctype html><html><head><meta charset="utf-8"><title>${esc(projectTitle)} — 1:1 template</title>` +
      `<style>@page{margin:0}html,body{margin:0;padding:0;background:#fff}img{display:block}</style>` +
      `</head><body><img src="${encoded}" alt="1:1 template"></body></html>`,
  );
  win.document.close();
  win.focus();
  // Wait for the image to decode before printing, or the sheet comes out blank.
  win.setTimeout(() => win.print(), 600);
}
