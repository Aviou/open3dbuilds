// Multi-View Reference Image Tagging & Orthographic 3-View Dimension Constraints
//
// Pure, deterministic module (zero browser/DOM dependencies) shared by UI, API routes,
// the multimodal refinement loop, and Node 22 unit tests.

import type { ViewName } from "@/lib/vision/cpu-rasterizer";

export type ReferenceViewTag =
  | "auto"
  | "front"
  | "right"
  | "left"
  | "top"
  | "back"
  | "iso"
  | "three_view";

export interface ReferenceImageAttachment {
  name: string;
  dataUrl: string;
  /** Optional orthographic or perspective angle label for multi-view reconciliation. */
  view?: ReferenceViewTag;
}

export interface ReferenceImageMeta {
  name?: string;
  view?: ReferenceViewTag;
}

export interface DimensionConstraints {
  /** Target overall width along X in mm (Front & Top horizontal span). */
  xMm?: number;
  /** Target overall depth along Y in mm (Side horizontal span & Top vertical span). */
  yMm?: number;
  /** Target overall height along Z in mm (Front & Side vertical span). */
  zMm?: number;
  source: "user_lock" | "prompt" | "blueprint";
}

export interface AxisComplianceCheck {
  axis: "x" | "y" | "z";
  label: "Width (X)" | "Depth (Y)" | "Height (Z)";
  targetMm: number;
  actualMm: number;
  deltaMm: number;
  pctError: number;
  pass: boolean;
}

export interface DimensionComplianceReport {
  passed: boolean;
  checks: AxisComplianceCheck[];
  summary: string;
  feedbackLines: string[];
}

export const REFERENCE_VIEW_OPTIONS: Array<{ value: ReferenceViewTag; label: string; short: string }> = [
  { value: "auto", label: "Auto view", short: "Auto" },
  { value: "front", label: "Front (X×Z)", short: "Front" },
  { value: "right", label: "Right / Side (Y×Z)", short: "Right" },
  { value: "top", label: "Top / Plan (X×Y)", short: "Top" },
  { value: "left", label: "Left (Y×Z)", short: "Left" },
  { value: "back", label: "Back (X×Z)", short: "Back" },
  { value: "iso", label: "Isometric / 3D", short: "Iso" },
  { value: "three_view", label: "3-View Drawing", short: "3-View" },
];

export function nextReferenceViewTag(current?: ReferenceViewTag): ReferenceViewTag {
  const order = REFERENCE_VIEW_OPTIONS.map((o) => o.value);
  const idx = order.indexOf(current ?? "auto");
  return order[(idx + 1) % order.length];
}

export function referenceViewShortLabel(tag?: ReferenceViewTag): string {
  return REFERENCE_VIEW_OPTIONS.find((o) => o.value === (tag ?? "auto"))?.short ?? "Auto";
}

/**
 * Automatically infers an orthographic/reference view tag from an uploaded filename
 * (supports common English and Chinese CAD/drawing naming conventions).
 */
export function inferReferenceViewTag(filename: string): ReferenceViewTag {
  const lower = filename.toLowerCase();
  if (/(3[-_ ]?view|three[-_ ]?view|orthographic|ortho|blueprint|drawing|三视图|工程图)/.test(lower)) {
    return "three_view";
  }
  if (/(^|[^a-z])(front|elevation|主视图|正视图|正面)([^a-z]|$)/.test(lower)) {
    return "front";
  }
  if (/(^|[^a-z])(top|plan|overhead|俯视图|顶视图|顶面)([^a-z]|$)/.test(lower)) {
    return "top";
  }
  if (/(^|[^a-z])(right|side|profile|右视图|侧视图|侧面)([^a-z]|$)/.test(lower)) {
    return "right";
  }
  if (/(^|[^a-z])(left|左视图)([^a-z]|$)/.test(lower)) {
    return "left";
  }
  if (/(^|[^a-z])(back|rear|后视图|背面)([^a-z]|$)/.test(lower)) {
    return "back";
  }
  if (/(^|[^a-z])(iso|isometric|3d|persp|perspective|轴测|立体)([^a-z]|$)/.test(lower)) {
    return "iso";
  }
  return "auto";
}

function toMm(val: number, unit?: string): number {
  const u = (unit ?? "mm").toLowerCase();
  if (u === "cm") return val * 10;
  if (u === "in" || u === "inch" || u === "inches") return val * 25.4;
  return val;
}

function clampDimMm(v: number | undefined): number | undefined {
  if (typeof v !== "number" || !Number.isFinite(v)) return undefined;
  if (v < 2 || v > 2000) return undefined;
  return Number(v.toFixed(2));
}

/**
 * Extracts explicit overall W×D×H dimensions (in mm) when stated in a user prompt,
 * e.g. "80x50x30 mm", "120 × 60 × 25mm", "width 90mm, height 40mm", or "长80 宽50 高30mm".
 */
export function extractPromptDimensions(prompt: string): Partial<{ xMm: number; yMm: number; zMm: number }> {
  const out: Partial<{ xMm: number; yMm: number; zMm: number }> = {};
  if (!prompt || !prompt.trim()) return out;

  // 1. Explicit W x D x H triple with unit (e.g., "80 x 50 x 30 mm" or "4x3x2 in")
  const tripleRe =
    /(\d+(?:\.\d+)?)\s*(?:mm|cm|in)?\s*[×xX*]\s*(\d+(?:\.\d+)?)\s*(?:mm|cm|in)?\s*[×xX*]\s*(\d+(?:\.\d+)?)\s*(mm|cm|in|inch|inches)\b/i;
  const triple = tripleRe.exec(prompt);
  if (triple) {
    const unit = triple[4];
    out.xMm = clampDimMm(toMm(Number(triple[1]), unit));
    out.yMm = clampDimMm(toMm(Number(triple[2]), unit));
    out.zMm = clampDimMm(toMm(Number(triple[3]), unit));
  }

  // 2. Named single-axis dimensions (English & Chinese)
  const axisPatterns: Array<{ key: "xMm" | "yMm" | "zMm"; re: RegExp }> = [
    {
      key: "xMm",
      re: /(?:overall\s+)?(?:width|length|wide|长|宽|X\s*[:=])\s*(?:of|is|=|:)?\s*(\d+(?:\.\d+)?)\s*(mm|cm|in)\b/i,
    },
    {
      key: "yMm",
      re: /(?:overall\s+)?(?:depth|deep|进深|深|Y\s*[:=])\s*(?:of|is|=|:)?\s*(\d+(?:\.\d+)?)\s*(mm|cm|in)\b/i,
    },
    {
      key: "zMm",
      re: /(?:overall\s+)?(?:height|tall|high|高|高度|Z\s*[:=])\s*(?:of|is|=|:)?\s*(\d+(?:\.\d+)?)\s*(mm|cm|in)\b/i,
    },
  ];
  for (const { key, re } of axisPatterns) {
    if (out[key] !== undefined) continue;
    const m = re.exec(prompt);
    if (m) {
      out[key] = clampDimMm(toMm(Number(m[1]), m[2]));
    }
  }

  return out;
}

/**
 * Merges explicit UI dimension locks (highest priority) with prompt-extracted dimensions.
 */
export function mergeDimensionConstraints(
  explicit?: Partial<{ xMm: number; yMm: number; zMm: number }> | null,
  promptText?: string,
): DimensionConstraints | null {
  const fromPrompt = promptText ? extractPromptDimensions(promptText) : {};
  const xExplicit = clampDimMm(explicit?.xMm);
  const yExplicit = clampDimMm(explicit?.yMm);
  const zExplicit = clampDimMm(explicit?.zMm);

  const hasExplicit = xExplicit !== undefined || yExplicit !== undefined || zExplicit !== undefined;
  const xMm = xExplicit ?? fromPrompt.xMm;
  const yMm = yExplicit ?? fromPrompt.yMm;
  const zMm = zExplicit ?? fromPrompt.zMm;

  if (xMm === undefined && yMm === undefined && zMm === undefined) return null;
  return {
    ...(xMm !== undefined ? { xMm } : {}),
    ...(yMm !== undefined ? { yMm } : {}),
    ...(zMm !== undefined ? { zMm } : {}),
    source: hasExplicit ? "user_lock" : "prompt",
  };
}

/**
 * Chooses the 4 contact-sheet views for the CPU rasterizer & Vision Critic so multi-view
 * orthographic references (Front / Right / Left / Back / Top / 3-View) are compared 1-to-1
 * against the exact matching orthographic renders.
 */
export function selectCritiqueViews(
  refs?: Array<{ view?: ReferenceViewTag }>,
): [ViewName, ViewName, ViewName, ViewName] {
  if (!refs || refs.length === 0) {
    return ["iso", "under", "front", "top"];
  }
  const tags = new Set(refs.map((r) => r.view ?? "auto"));
  const hasThreeView =
    tags.has("three_view") ||
    refs.length >= 2 ||
    tags.has("right") ||
    tags.has("left") ||
    tags.has("back");

  if (!hasThreeView) {
    return ["iso", "under", "front", "top"];
  }

  // Always include iso + front + top, and pick the best side/back fourth orthographic angle
  let fourth: ViewName = "right";
  if (tags.has("left") && !tags.has("right")) {
    fourth = "left";
  } else if (tags.has("back") && !tags.has("right") && !tags.has("left")) {
    fourth = "back";
  }
  return ["iso", "front", fourth, "top"];
}

/**
 * Deterministically evaluates whether the Kernel-built bounding box matches locked 3-view
 * target dimensions within engineering tolerance: max(1.5 mm, 4% of target).
 */
export function evaluateDimensionCompliance(
  actualBboxMm: [number, number, number],
  target: DimensionConstraints,
): DimensionComplianceReport {
  const checks: AxisComplianceCheck[] = [];
  const specs: Array<{
    axis: "x" | "y" | "z";
    label: "Width (X)" | "Depth (Y)" | "Height (Z)";
    targetMm: number | undefined;
    actualMm: number;
  }> = [
    { axis: "x", label: "Width (X)", targetMm: target.xMm, actualMm: actualBboxMm[0] },
    { axis: "y", label: "Depth (Y)", targetMm: target.yMm, actualMm: actualBboxMm[1] },
    { axis: "z", label: "Height (Z)", targetMm: target.zMm, actualMm: actualBboxMm[2] },
  ];

  for (const s of specs) {
    if (s.targetMm === undefined || !Number.isFinite(s.targetMm) || s.targetMm <= 0) continue;
    const deltaMm = Number((s.actualMm - s.targetMm).toFixed(2));
    const absErr = Math.abs(deltaMm);
    const tolMm = Math.max(1.5, s.targetMm * 0.04);
    const pctError = Number(((absErr / s.targetMm) * 100).toFixed(1));
    checks.push({
      axis: s.axis,
      label: s.label,
      targetMm: s.targetMm,
      actualMm: Number(s.actualMm.toFixed(2)),
      deltaMm,
      pctError,
      pass: absErr <= tolMm,
    });
  }

  const failed = checks.filter((c) => !c.pass);
  const passed = failed.length === 0;
  const feedbackLines = failed.map(
    (c) =>
      `${c.label} is ${c.actualMm} mm vs locked target ${c.targetMm} mm (${c.deltaMm > 0 ? "+" : ""}${c.deltaMm} mm / ${c.pctError}% error). Rescale or reposition primitives so overall ${c.axis.toUpperCase()} span equals ${c.targetMm} mm.`,
  );

  const dimsText = checks
    .map((c) => `${c.axis.toUpperCase()}=${c.actualMm}/${c.targetMm}mm${c.pass ? "" : "(!)"}`)
    .join(", ");

  const summary =
    checks.length === 0
      ? "No dimension locks active."
      : passed
        ? `3-view dimension check passed (${dimsText}).`
        : `3-view dimension drift detected: ${dimsText}.`;

  return { passed, checks, summary, feedbackLines };
}

/**
 * Formats a concise, structured prompt header describing attached multi-view images and
 * locked orthographic dimensions so Vision & CAD Author models reconcile X, Y, Z consistently.
 */
export function formatMultiViewPromptContext(
  meta?: ReferenceImageMeta[],
  constraints?: DimensionConstraints | null,
): string {
  const lines: string[] = [];
  if (meta && meta.length > 0) {
    const viewList = meta.map((m, i) => {
      const viewLabel =
        REFERENCE_VIEW_OPTIONS.find((o) => o.value === (m.view ?? "auto"))?.label ?? "Auto view";
      return `Image #${i + 1}: ${viewLabel}${m.name ? ` (${m.name})` : ""}`;
    });
    lines.push(`Attached Reference Views (${meta.length}): ${viewList.join("; ")}`);
    if (meta.length >= 2 || meta.some((m) => m.view === "three_view")) {
      lines.push(
        "Orthographic Reconciliation Rule: Align Front (X×Z), Side/Right/Left (Y×Z), and Top (X×Y) consistently — X in Front must equal X in Top, Z in Front must equal Z in Side, and Y in Side must equal Y in Top.",
      );
    }
  }
  if (constraints) {
    const parts: string[] = [];
    if (constraints.xMm !== undefined) parts.push(`Width X = ${constraints.xMm} mm`);
    if (constraints.yMm !== undefined) parts.push(`Depth Y = ${constraints.yMm} mm`);
    if (constraints.zMm !== undefined) parts.push(`Height Z = ${constraints.zMm} mm`);
    if (parts.length > 0) {
      lines.push(
        `HARD DIMENSION CONSTRAINTS (${constraints.source === "user_lock" ? "user-locked" : "from prompt"}): ${parts.join(", ")}. Match these exact exterior spans within ±1.5 mm (or ±4%).`,
      );
    }
  }
  return lines.join("\n");
}
