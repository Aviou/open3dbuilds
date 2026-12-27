// Sandboxed Replicad JS Parametric B-Rep Engine.
// Executes parametric OpenCASCADE B-Rep scripts (lofts, sweeps, splines, post-boolean
// 3D fillets/chamfers, multi-part assemblies) inside the isolated CAD Kernel Web Worker:
//   - Strict static allowlist blocking globals, network, storage, eval/Function/constructor escapes
//   - Adaptive bisecting fillet/chamfer fallback reporting `leftSharp` diagnostics
//   - Unified B-Rep source of truth: live viewport mesh AND analytic STEP export come from
//     the exact same OpenCASCADE shapes (zero preview/export divergence!)

import type {
  BuildQuality,
  KernelDiagnostic,
  MaterialKind,
  PackedPartMesh,
  PartInstance,
  PartProcess,
} from "@/workers/protocol";
import { computeBBox, processNormalsAndCrispEdges } from "./normals-and-edges";
import { buildFacesMetaFromMesh } from "./topo-naming";
import { dualHashFloat32 } from "./dag-cache";
import { detectNonManifoldEdges } from "./error-translator";
import { MATERIAL_DENSITY_G_PER_MM3 } from "./showcase-assemblies";

const MAX_CODE_CHARS = 60_000;
const ROUNDING_BUDGET_MS = 3_000;

/** Identifiers forbidden inside user/AI Replicad scripts to prevent sandbox escapes. */
const FORBIDDEN_PATTERNS: Array<{ pattern: RegExp; reason: string }> = [
  { pattern: /\b(window|self|globalThis|document|navigator|location|history)\b/, reason: "Browser globals are not allowed" },
  { pattern: /\b(fetch|XMLHttpRequest|WebSocket|EventSource|importScripts|Worker|SharedWorker)\b/, reason: "Network and worker APIs are not allowed" },
  { pattern: /\b(localStorage|sessionStorage|indexedDB|caches|cookieStore)\b/, reason: "Browser storage APIs are not allowed" },
  { pattern: /\b(eval|Function|AsyncFunction|GeneratorFunction|Proxy|Reflect)\b/, reason: "Dynamic code execution is not allowed" },
  { pattern: /\b(process|require|module|exports|Buffer|Deno|Bun)\b/, reason: "Node/runtime globals are not allowed" },
  { pattern: /\bimport\s*\(/, reason: "Dynamic import() is not allowed" },
  { pattern: /(__proto__|prototype|constructor)\b/, reason: "Prototype chain access is not allowed" },
  { pattern: /\bpostMessage\b/, reason: "Worker messaging is not allowed" },
];

export interface ReplicadValidationResult {
  ok: boolean;
  error?: string;
}

/** Strips JS comments and string literals before scanning for forbidden identifiers. */
function stripStringsAndComments(src: string): string {
  return src
    .replace(/\/\*[\s\S]*?\*\//g, " ")
    .replace(/\/\/[^\n]*/g, " ")
    .replace(/`(?:\\[\s\S]|[^`\\])*`/g, '""')
    .replace(/"(?:\\[\s\S]|[^"\\])*"/g, '""')
    .replace(/'(?:\\[\s\S]|[^'\\])*'/g, "''");
}

export function validateReplicadSource(code: string): ReplicadValidationResult {
  if (typeof code !== "string" || !code.trim()) {
    return { ok: false, error: "Replicad source code is empty." };
  }
  if (code.length > MAX_CODE_CHARS) {
    return { ok: false, error: `Replicad source exceeds the ${MAX_CODE_CHARS} character safety limit.` };
  }
  const stripped = stripStringsAndComments(code);
  for (const rule of FORBIDDEN_PATTERNS) {
    const m = stripped.match(rule.pattern);
    if (m) {
      return { ok: false, error: `Blocked identifier "${m[0]}": ${rule.reason}.` };
    }
  }
  if (!/\bfunction\s+build\s*\(|\b(?:const|let|var)\s+build\s*=/.test(stripped)) {
    return {
      ok: false,
      error: "Replicad code must define `function build(p, r) { ... }` returning a shape or array of named parts.",
    };
  }
  return { ok: true };
}

export interface ReplicadPartReturn {
  id?: string;
  name: string;
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  shape: any;
  colorHex?: string;
  material?: MaterialKind;
  process?: PartProcess;
  explodeDir?: [number, number, number];
}

// eslint-disable-next-line @typescript-eslint/no-explicit-any
type AnyReplicad = Record<string, any>;

/**
 * Wraps a Replicad shape's `.fillet()` and `.chamfer()` methods with adaptive retry and
 * clean diagnostic reporting (inspired by progressive bisecting edge-rounding fallbacks).
 */
// eslint-disable-next-line @typescript-eslint/no-explicit-any
function wrapShapeWithSafeRounding(shape: any, diagnostics: KernelDiagnostic[]): any {
  if (!shape || typeof shape !== "object" || shape.__o3dSafeWrapped) return shape;

  const wrapResult = (next: unknown) => wrapShapeWithSafeRounding(next, diagnostics);

  const origFillet = typeof shape.fillet === "function" ? shape.fillet.bind(shape) : null;
  if (origFillet) {
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    shape.fillet = (radius: number, filter?: any) => {
      const t0 = typeof performance !== "undefined" ? performance.now() : Date.now();
      try {
        return wrapResult(filter !== undefined ? origFillet(radius, filter) : origFillet(radius));
      } catch {
        // Retry with smaller safe radii before leaving edges sharp
        for (const factor of [0.6, 0.3]) {
          if ((typeof performance !== "undefined" ? performance.now() : Date.now()) - t0 > ROUNDING_BUDGET_MS) {
            break;
          }
          const reduced = Number((radius * factor).toFixed(2));
          if (reduced < 0.15) continue;
          try {
            const res = filter !== undefined ? origFillet(reduced, filter) : origFillet(reduced);
            diagnostics.push({
              severity: "warning",
              code: "FILLET_REDUCED",
              message: `Fillet R${radius} mm failed in OpenCASCADE — applied R${reduced} mm instead.`,
            });
            return wrapResult(res);
          } catch {
            // Try smaller factor
          }
        }
        diagnostics.push({
          severity: "warning",
          code: "FILLET_LEFT_SHARP",
          message: `Fillet R${radius} mm could not fit cleanly — left edge(s) sharp.`,
        });
        return shape;
      }
    };
  }

  const origChamfer = typeof shape.chamfer === "function" ? shape.chamfer.bind(shape) : null;
  if (origChamfer) {
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    shape.chamfer = (dist: number, filter?: any) => {
      try {
        return wrapResult(filter !== undefined ? origChamfer(dist, filter) : origChamfer(dist));
      } catch {
        const reduced = Number((dist * 0.5).toFixed(2));
        if (reduced >= 0.15) {
          try {
            const res = filter !== undefined ? origChamfer(reduced, filter) : origChamfer(reduced);
            diagnostics.push({
              severity: "warning",
              code: "CHAMFER_REDUCED",
              message: `Chamfer ${dist} mm failed in OpenCASCADE — applied ${reduced} mm instead.`,
            });
            return wrapResult(res);
          } catch {
            // Fall through
          }
        }
        diagnostics.push({
          severity: "warning",
          code: "CHAMFER_LEFT_SHARP",
          message: `Chamfer ${dist} mm could not fit cleanly — left edge(s) sharp.`,
        });
        return shape;
      }
    };
  }

  for (const chainMethod of ["cut", "fuse", "intersect", "translate", "rotate", "mirror", "shell"]) {
    if (typeof shape[chainMethod] === "function") {
      const orig = shape[chainMethod].bind(shape);
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      shape[chainMethod] = (...args: any[]) => wrapResult(orig(...args));
    }
  }

  shape.__o3dSafeWrapped = true;
  return shape;
}

/** Builds a safe, read-only Replicad API surface for sandboxed parametric scripts. */
function buildSafeReplicadFacade(replicad: AnyReplicad, diagnostics: KernelDiagnostic[]): AnyReplicad {
  const wrap = (val: unknown) => wrapShapeWithSafeRounding(val, diagnostics);
  const safeApi: AnyReplicad = {
    draw: (...args: unknown[]) => replicad.draw(...args),
    drawCircle: (...args: unknown[]) => replicad.drawCircle(...args),
    drawEllipse: (...args: unknown[]) => replicad.drawEllipse?.(...args),
    drawRectangle: (...args: unknown[]) => replicad.drawRectangle(...args),
    drawRoundedRectangle: (...args: unknown[]) => replicad.drawRoundedRectangle(...args),
    drawPolysides: (...args: unknown[]) => replicad.drawPolysides?.(...args),
    makeBox: (...args: unknown[]) => wrap(replicad.makeBox(...args)),
    makeBaseBox: (...args: unknown[]) => wrap(replicad.makeBaseBox?.(...args)),
    makeCylinder: (...args: unknown[]) => wrap(replicad.makeCylinder(...args)),
    makeSphere: (...args: unknown[]) => wrap(replicad.makeSphere(...args)),
    makeOffset: (...args: unknown[]) => wrap(replicad.makeOffset?.(...args)),
    sketchCircle: (...args: unknown[]) => replicad.sketchCircle?.(...args),
    sketchRectangle: (...args: unknown[]) => replicad.sketchRectangle?.(...args),
    sketchRoundedRectangle: (...args: unknown[]) => replicad.sketchRoundedRectangle?.(...args),
    sketchPolysides: (...args: unknown[]) => replicad.sketchPolysides?.(...args),
    sketchFaceOffset: (...args: unknown[]) => replicad.sketchFaceOffset?.(...args),
    EdgeFinder: replicad.EdgeFinder,
    FaceFinder: replicad.FaceFinder,
    Plane: replicad.Plane,
    cast: replicad.cast,
    /** Helper that wraps any returned Replicad shape with safe bisecting fillet/chamfer fallback. */
    safe: wrap,
  };
  return Object.freeze(safeApi);
}

/** Evaluates a validated Replicad script and returns normalized named B-Rep parts. */
export function evaluateReplicadShapes(
  replicad: AnyReplicad,
  code: string,
  params: Record<string, number>,
): { parts: ReplicadPartReturn[]; diagnostics: KernelDiagnostic[] } {
  const validation = validateReplicadSource(code);
  if (!validation.ok) {
    throw new Error(validation.error || "Invalid Replicad source code.");
  }

  const diagnostics: KernelDiagnostic[] = [];
  const safeR = buildSafeReplicadFacade(replicad, diagnostics);
  const safeParams = Object.freeze({ ...params });

  // Shadow every browser/worker/Node global inside the Function scope
  const runner = new Function(
    "r",
    "p",
    "Math",
    "window",
    "self",
    "globalThis",
    "document",
    "fetch",
    "XMLHttpRequest",
    "WebSocket",
    "importScripts",
    "postMessage",
    "localStorage",
    "sessionStorage",
    "indexedDB",
    "process",
    "require",
    `"use strict";\n${code}\nif (typeof build !== "function") { throw new Error("build(p, r) function not defined."); }\nreturn build(p, r);`,
  );

  const rawResult = runner(
    safeR,
    safeParams,
    Math,
    undefined,
    undefined,
    undefined,
    undefined,
    undefined,
    undefined,
    undefined,
    undefined,
    undefined,
    undefined,
    undefined,
    undefined,
    undefined,
  );

  const normalized: ReplicadPartReturn[] = [];
  const pushItem = (item: unknown, idx: number) => {
    if (!item || typeof item !== "object") return;
    // Direct shape object (has `.mesh` method)
    if (typeof (item as { mesh?: unknown }).mesh === "function") {
      normalized.push({
        id: `part-${idx + 1}`,
        name: `Part ${idx + 1}`,
        shape: wrapShapeWithSafeRounding(item, diagnostics),
        colorHex: "#4b79b5",
        material: "pla",
        process: "print",
      });
      return;
    }
    const obj = item as Partial<ReplicadPartReturn>;
    if (obj.shape && typeof obj.shape.mesh === "function") {
      normalized.push({
        id: obj.id?.trim() || `part-${idx + 1}`,
        name: obj.name?.trim() || `Part ${idx + 1}`,
        shape: wrapShapeWithSafeRounding(obj.shape, diagnostics),
        colorHex: obj.colorHex || "#4b79b5",
        material: obj.material ?? "pla",
        process: obj.process ?? "print",
        explodeDir: obj.explodeDir,
      });
    }
  };

  if (Array.isArray(rawResult)) {
    rawResult.slice(0, 24).forEach((item, idx) => pushItem(item, idx));
  } else {
    pushItem(rawResult, 0);
  }

  if (normalized.length === 0) {
    throw new Error("Replicad build(p, r) returned no valid B-Rep shapes.");
  }

  return { parts: normalized, diagnostics };
}

function signedVolumeMm3(pos: Float32Array, idx: Uint32Array): number {
  let vol6 = 0;
  for (let t = 0; t < idx.length; t += 3) {
    const i0 = idx[t] * 3, i1 = idx[t + 1] * 3, i2 = idx[t + 2] * 3;
    const x0 = pos[i0], y0 = pos[i0 + 1], z0 = pos[i0 + 2];
    const x1 = pos[i1], y1 = pos[i1 + 1], z1 = pos[i1 + 2];
    const x2 = pos[i2], y2 = pos[i2 + 1], z2 = pos[i2 + 2];
    vol6 +=
      x0 * (y1 * z2 - y2 * z1) +
      y0 * (z1 * x2 - z2 * x1) +
      z0 * (x1 * y2 - x2 * y1);
  }
  return Math.abs(vol6) / 6;
}

/**
 * Executes sandboxed Replicad JS code and tessellates the exact OpenCASCADE B-Rep solids
 * into `PackedPartMesh[]` + `PartInstance[]` ready for the R3F viewport and print checks.
 */
export function executeReplicadCode(
  replicad: AnyReplicad,
  specId: string,
  code: string,
  params: Record<string, number>,
  quality: BuildQuality,
): { parts: PackedPartMesh[]; instances: PartInstance[]; diagnostics: KernelDiagnostic[] } {
  const { parts: rawParts, diagnostics } = evaluateReplicadShapes(replicad, code, params);
  const tolerance = quality === "draft" ? 0.25 : quality === "printable" ? 0.04 : 0.1;
  const angularTolerance = quality === "draft" ? 20 : 12;

  const packedParts: PackedPartMesh[] = [];
  const instances: PartInstance[] = [];

  for (let i = 0; i < rawParts.length; i++) {
    const item = rawParts[i];
    const meshData = item.shape.mesh({ tolerance, angularTolerance }) as {
      vertices: number[];
      triangles: number[];
    };
    if (!meshData.vertices?.length || !meshData.triangles?.length) {
      diagnostics.push({
        severity: "warning",
        code: "EMPTY_BREP_MESH",
        message: `B-Rep part "${item.name}" tessellated to an empty mesh.`,
      });
      continue;
    }

    const rawPos = new Float32Array(meshData.vertices);
    const rawIdx = new Uint32Array(meshData.triangles);
    const partId = item.id ?? `brep-${i + 1}`;
    const processed = processNormalsAndCrispEdges(rawPos, rawIdx, { creaseAngleDeg: 25 });
    const bbox = computeBBox(processed.positions);
    const volumeMm3 = signedVolumeMm3(processed.positions, processed.indices);
    const mat: MaterialKind = item.material ?? "pla";
    const density = MATERIAL_DENSITY_G_PER_MM3[mat] ?? 0.00124;
    const massGrams = Number((volumeMm3 * density).toFixed(1));
    const nmDiags = detectNonManifoldEdges(item.name, processed.positions, processed.indices);
    const isWatertight = nmDiags.length === 0 && processed.indices.length >= 12;

    const { faceOf, facesMeta } = buildFacesMetaFromMesh(
      partId,
      processed.positions,
      processed.indices,
    );
    const contentHash = dualHashFloat32(processed.positions);
    packedParts.push({
      partId,
      name: item.name,
      contentHash,
      positions: processed.positions,
      normals: processed.normals,
      indices: processed.indices,
      faceOf,
      edgeLines: processed.edgeLines,
      facesMeta,
      bbox,
      volumeMm3: Number(volumeMm3.toFixed(1)),
      massGrams,
      isWatertight,
      isMeshOnly: false,
      engineUsed: "replicad",
      process: item.process ?? "print",
      features: [
        {
          id: `${partId}:brep`,
          index: 1,
          name: `${item.name} (OpenCASCADE B-Rep)`,
          op: "Extrude",
          suppressed: false,
          summary: `${(bbox[3] - bbox[0]).toFixed(1)} × ${(bbox[4] - bbox[1]).toFixed(1)} × ${(bbox[5] - bbox[2]).toFixed(1)} mm`,
        },
      ],
      printSettings: { walls: 3, infill: 25, layerHeightMm: 0.2, supports: false },
    });

    const radialAngle = (i / Math.max(1, rawParts.length)) * Math.PI * 2;
    const identity = new Float32Array([1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1]);
    instances.push({
      bodyId: partId,
      partId,
      name: item.name,
      matrix16: identity,
      colorHex: item.colorHex || "#4b79b5",
      material: mat,
      materialLabel: mat.toUpperCase(),
      explodeDir: item.explodeDir ?? [Math.cos(radialAngle) * 35, Math.sin(radialAngle) * 35, 18 * (i % 3)],
    });
  }

  return { parts: packedParts, instances, diagnostics };
}

/**
 * Exports sandboxed Replicad JS code directly to analytic OpenCASCADE B-Rep STEP —
 * guaranteed 100% geometric parity with `executeReplicadCode`.
 */
export async function exportReplicadCodeToStep(
  replicad: AnyReplicad,
  code: string,
  params: Record<string, number>,
): Promise<{ bytes: Uint8Array; solidCount: number; warnings: string[] }> {
  const { parts, diagnostics } = evaluateReplicadShapes(replicad, code, params);
  const exportConfigs = parts
    .filter((p) => (p.process ?? "print") !== "reference")
    .map((p) => ({ shape: p.shape, name: p.name, color: p.colorHex }));

  if (exportConfigs.length === 0) {
    throw new Error("Replicad code produced no exportable B-Rep solids.");
  }

  const blob: Blob = replicad.exportSTEP(exportConfigs, { unit: "MM" });
  const bytes = new Uint8Array(await blob.arrayBuffer());
  return {
    bytes,
    solidCount: exportConfigs.length,
    warnings: diagnostics.filter((d) => d.severity !== "info").map((d) => d.message),
  };
}

/** Starter parametric Replicad JS template showcasing loft + boolean cut + post-boolean 3D fillet. */
export const DEFAULT_REPLICAD_TEMPLATE = `// Parametric OpenCASCADE B-Rep script (Replicad JS)
// Supports lofts, sweeps, splines, shells, and post-boolean 3D fillets/chamfers.
// Both live 3D preview and exported STEP come from the exact same B-Rep solids.
function build(p, r) {
  const baseW = p.width || 64;
  const baseD = p.depth || 48;
  const height = p.height || 36;
  const wall = p.wall || 3;
  const filletR = p.fillet || 3;

  // Loft from rounded rectangular base to narrower circular neck
  const baseSketch = r.drawRoundedRectangle(baseW, baseD, 8).sketchOnPlane("XY", 0);
  const topSketch = r.drawCircle(Math.min(baseW, baseD) * 0.34).sketchOnPlane("XY", height);
  let body = r.safe(baseSketch.loftWith(topSketch));

  // Cut a central bore through the lofted body
  const bore = r.makeCylinder(Math.min(baseW, baseD) * 0.22, height + 4, [0, 0, -2], [0, 0, 1]);
  body = body.cut(bore);

  // Post-boolean 3D edge fillet (automatically falls back safely if radius is too large)
  body = body.fillet(filletR);

  return [
    { name: "Lofted Nozzle Housing", shape: body, colorHex: "#4b79b5", material: "pla" }
  ];
}
`;
