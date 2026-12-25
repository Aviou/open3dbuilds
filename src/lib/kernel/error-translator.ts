// Spec 07 Optimization 4:
// Actionable LLM error translator with exact [x, y, z] mm coordinates & self-intersection check

import type { KernelDiagnostic } from "@/workers/protocol";

const ERROR_REFUSALS: Array<{ match: RegExp; code: string; message: string; fix: string }> = [
  {
    match: /blend\.overflow|fillet.*overflow|ChFi3d|radius.*too.*large/i,
    code: "FILLET_OVERFLOW",
    message: "The fillet or chamfer runs into a neighboring face.",
    fix: "Reduce the fillet/chamfer radius by 30% or increase adjacent wall width.",
  },
  {
    match: /hair|tangent|zero.*thickness|coincident/i,
    code: "TANGENT_CONTACT",
    message: "Two faces or edges almost touch along a zero-thickness line.",
    fix: "Leave a clearance gap (>= 0.25 mm) or overlap solids by >= 0.4 mm before union/cut.",
  },
  {
    match: /non-manifold|open.*shell|not.*closed/i,
    code: "NON_MANIFOLD",
    message: "Mesh contains non-manifold edges or open boundary holes.",
    fix: "Route boolean through Manifold-3D fallback or check sketch loop closure.",
  },
  {
    match: /timeout|out_of_time/i,
    code: "OUT_OF_TIME",
    message: "Kernel operation exceeded execution time budget.",
    fix: "Increase SDF voxel detail step or split complex boolean into sequential steps.",
  },
  {
    match: /memory|oom|abort|RuntimeError/i,
    code: "KERNEL_CRASHED",
    message: "CAD kernel WASM encountered a memory trap and was automatically restarted.",
    fix: "Reduce subdivision density or simplify overlapping fillets.",
  },
];

export function translateKernelError(
  err: unknown,
  context?: { file?: string; line?: number; atMm?: [number, number, number] },
): KernelDiagnostic {
  const raw = err instanceof Error ? err.message : String(err);
  for (const rule of ERROR_REFUSALS) {
    if (rule.match.test(raw)) {
      return {
        severity: "error",
        code: rule.code,
        file: context?.file,
        line: context?.line,
        atMm: context?.atMm,
        message: rule.message,
        suggestedFix: rule.fix,
      };
    }
  }
  return {
    severity: "error",
    code: "KERNEL_ERROR",
    file: context?.file,
    line: context?.line,
    atMm: context?.atMm,
    message: raw.slice(0, 220),
    suggestedFix: "Inspect feature dimensions and ensure valid positive extents.",
  };
}

/**
 * Checks for duplicate directed half-edges (non-manifold touchAtAnEdge) and returns
 * exact [x, y, z] mm midpoint coordinates for LLM & viewport red-marker diagnostics.
 */
export function detectNonManifoldEdges(
  partId: string,
  positions: Float32Array,
  indices: Uint32Array,
): KernelDiagnostic[] {
  const diag: KernelDiagnostic[] = [];
  const vertMap = new Map<string, number>();
  const canon: number[] = [];
  const remap = new Uint32Array(Math.floor(positions.length / 3));

  for (let i = 0; i < remap.length; i++) {
    const x = positions[i * 3], y = positions[i * 3 + 1], z = positions[i * 3 + 2];
    const k = `${Math.round(x * 1e3)},${Math.round(y * 1e3)},${Math.round(z * 1e3)}`;
    let id = vertMap.get(k);
    if (id === undefined) {
      id = canon.length / 3;
      vertMap.set(k, id);
      canon.push(x, y, z);
    }
    remap[i] = id;
  }

  const seenDirected = new Map<string, number>();
  const triCount = Math.floor(indices.length / 3);
  for (let t = 0; t < triCount; t++) {
    const a = remap[indices[t * 3]];
    const b = remap[indices[t * 3 + 1]];
    const c = remap[indices[t * 3 + 2]];
    const edges: [number, number][] = [
      [a, b],
      [b, c],
      [c, a],
    ];
    for (const [u, v] of edges) {
      if (u === v) continue;
      const key = `${u}->${v}`;
      const count = (seenDirected.get(key) ?? 0) + 1;
      seenDirected.set(key, count);
      if (count === 2) {
        const mx = (canon[u * 3] + canon[v * 3]) * 0.5;
        const my = (canon[u * 3 + 1] + canon[v * 3 + 1]) * 0.5;
        const mz = (canon[u * 3 + 2] + canon[v * 3 + 2]) * 0.5;
        diag.push({
          severity: "warning",
          code: "DUPLICATE_DIRECTED_EDGE",
          file: `${partId}.obp.ts`,
          atMm: [Number(mx.toFixed(2)), Number(my.toFixed(2)), Number(mz.toFixed(2))],
          message: `Part "${partId}" touches itself along an edge at [${mx.toFixed(1)}, ${my.toFixed(1)}, ${mz.toFixed(1)}] mm.`,
          suggestedFix: "Leave a >= 0.25 mm clearance gap or overlap solids by >= 0.4 mm.",
        });
        if (diag.length >= 3) return diag;
      }
    }
  }
  return diag;
}
