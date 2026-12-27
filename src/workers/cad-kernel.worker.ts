/// <reference lib="webworker" />
// Hybrid CAD Kernel Web Worker
// Lazy-loads Manifold-3D & Replicad WASM from /wasm/*.wasm, runs L1/L3 DAG cache,
// 25° crease-angle normal splitting, explicit CAD edges, and zero-copy Transferable returns.

import {
  collectTransferables,
  type FuzzParamLimitsRequest,
  type FuzzParamLimitsResponse,
  type KernelBuildRequest,
  type KernelBuildResponse,
  type KernelWorkerRequest,
  type PackedPartMesh,
  type PartInstance,
  type ParamLimitResult,
  type StepExportRequest,
  type StepExportResponse,
  type StepImportRequest,
  type StepImportResponse,
} from "./protocol";
import { exportCustomSpecToAnalyticStep, type ReplicadLike } from "@/lib/kernel/exporters/export-step-brep";
import { executeReplicadCode, exportReplicadCodeToStep } from "@/lib/kernel/replicad-sandbox";
import {
  ContentAddressedDagCache,
  clonePackedPartForTransfer,
  estimatePartBytes,
  fnv1a32,
} from "@/lib/kernel/dag-cache";
import {
  buildCustomAssembly,
  buildDeskFigurineAssembly,
  buildFeatureSteps,
  buildHeadphoneClampAssembly,
  buildPhoneStandAssembly,
  buildPlanetaryGearAssembly,
  computeOverallBBox,
  type ManifoldApi,
} from "@/lib/kernel/dsl-runtime";
import { translateKernelError } from "@/lib/kernel/error-translator";

const dagCache = new ContentAddressedDagCache<PackedPartMesh>(256 * 1024 * 1024);
/** Cached build metadata (partIds + instances + diagnostics) keyed by build signature so showcase hits skip `runAssembly`. */
const assemblyPlanCache = new Map<
  string,
  { partIds: string[]; instances: PartInstance[]; diagnostics: KernelBuildResponse["diagnostics"] }
>();

const WASM_CDN_URLS = {
  manifold: "https://cdn.jsdelivr.net/npm/manifold-3d@3.5.5/manifold.wasm",
  replicad: "https://cdn.jsdelivr.net/npm/replicad-opencascadejs@0.20.2/src/replicad_single.wasm",
} as const;

const WASM_LOCAL_URLS = {
  manifold: "/wasm/manifold.wasm",
  replicad: "/wasm/replicad_single.wasm",
} as const;

function wasmCandidates(kind: "manifold" | "replicad"): string[] {
  const host = typeof self !== "undefined" && self.location ? self.location.hostname : "";
  const isLocal = host === "localhost" || host === "127.0.0.1" || host === "[::1]";
  const forceLocal = process.env.NEXT_PUBLIC_WASM_CDN === "local";
  if (isLocal || forceLocal) return [WASM_LOCAL_URLS[kind]];
  return [WASM_CDN_URLS[kind], WASM_LOCAL_URLS[kind]];
}

let manifoldApi: ManifoldApi | null = null;
let manifoldLoading: Promise<ManifoldApi | null> | null = null;
let replicadReady = false;
let replicadInstance: (ReplicadLike & { importSTEP: (blob: Blob) => Promise<{ mesh: (opts: { tolerance: number; angularTolerance: number }) => { vertices: number[]; triangles: number[] } }> }) | null = null;
let replicadLoading: Promise<typeof replicadInstance> | null = null;

async function ensureReplicad(): Promise<typeof replicadInstance> {
  if (replicadInstance) return replicadInstance;
  if (replicadLoading) return replicadLoading;
  replicadLoading = (async () => {
    const [replicad, ocModule] = await Promise.all([
      import("replicad"),
      import("replicad-opencascadejs/src/replicad_single.js"),
    ]);
    const factory = (ocModule as unknown as {
      default: (opts: { locateFile: () => string }) => Promise<unknown>;
    }).default;
    let oc: unknown = null;
    let lastOcErr: unknown = null;
    for (const url of wasmCandidates("replicad")) {
      try {
        oc = await factory({ locateFile: () => url });
        break;
      } catch (err) {
        lastOcErr = err;
      }
    }
    if (!oc) throw lastOcErr ?? new Error("Failed to load OpenCASCADE WebAssembly binary.");
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    replicad.setOC(oc as any);
    replicadReady = true;
    replicadInstance = replicad as unknown as typeof replicadInstance;
    return replicadInstance;
  })();
  try {
    return await replicadLoading;
  } catch (err) {
    replicadLoading = null;
    throw err;
  }
}

async function ensureManifoldWasm(): Promise<ManifoldApi | null> {
  if (manifoldApi) return manifoldApi;
  if (manifoldLoading) return manifoldLoading;

  manifoldLoading = (async () => {
    try {
      const mod = await import("manifold-3d");
      const factory = (mod as unknown as { default: (opts: { locateFile: () => string }) => Promise<ManifoldApi & { setup?: () => void }> }).default;
      for (const url of wasmCandidates("manifold")) {
        try {
          const wasm = await factory({ locateFile: () => url });
          if (typeof wasm.setup === "function") wasm.setup();
          manifoldApi = wasm;
          return manifoldApi;
        } catch {
          // Try next candidate (e.g. local /wasm fallback if CDN is blocked)
        }
      }
      return null;
    } catch {
      return null;
    }
  })();

  return manifoldLoading;
}

// Kick off background lazy probe for Replicad WASM availability without blocking first render
async function probeReplicadWasm(): Promise<void> {
  for (const url of wasmCandidates("replicad")) {
    try {
      const res = await fetch(url, { method: "HEAD" });
      if (res.ok) {
        replicadReady = true;
        return;
      }
    } catch {
      // Try next candidate
    }
  }
  replicadReady = false;
}

void probeReplicadWasm();

/**
 * Bumped by every incoming `build`. Parameter fuzzing captures the value it started on and
 * bails the moment a newer build arrives, so a slider drag is never held up behind a sweep.
 */
let buildGeneration = 0;

/** Runs the right assembly builder for a request, without touching the DAG cache. */
function runAssembly(
  assemblyId: string,
  customSpec: KernelBuildRequest["customSpec"],
  params: Record<string, number>,
  suppressedFeatures: Record<string, boolean>,
  quality: KernelBuildRequest["quality"],
  mApi: ManifoldApi | null,
): { parts: PackedPartMesh[]; instances: PartInstance[]; diagnostics: KernelBuildResponse["diagnostics"] } {
  if (customSpec) return buildCustomAssembly(customSpec, params, suppressedFeatures, quality, mApi, dagCache);
  if (assemblyId === "custom") return { parts: [], instances: [], diagnostics: [] };
  if (assemblyId === "desk-figurine") return buildDeskFigurineAssembly(params, suppressedFeatures, quality);
  if (assemblyId === "headphone-clamp") return buildHeadphoneClampAssembly(params, suppressedFeatures, quality);
  if (assemblyId === "planetary-gear") return buildPlanetaryGearAssembly(params, suppressedFeatures, quality);
  return buildPhoneStandAssembly(params, suppressedFeatures, quality, mApi);
}

/**
 * Geometry-only validity test used by the Limit Guard: a parameter value is "safe" when the
 * builder returns watertight parts with finite coordinates and no error diagnostic.
 */
function probeParamValue(
  req: FuzzParamLimitsRequest,
  key: string,
  value: number,
): { ok: boolean; error?: string } {
  try {
    const probeParams = { ...req.params, [key]: value };
    const built = runAssembly(
      req.assemblyId,
      req.customSpec ?? null,
      probeParams,
      req.suppressedFeatures,
      "draft",
      req.customSpec ? manifoldApi : null,
    );
    if (built.parts.length === 0) return { ok: false, error: "No solid produced" };
    for (const part of built.parts) {
      if (part.indices.length < 12) return { ok: false, error: `${part.name} degenerated` };
      if (!part.isWatertight) return { ok: false, error: `${part.name} is not watertight` };
      for (let i = 0; i < part.bbox.length; i++) {
        if (!Number.isFinite(part.bbox[i])) return { ok: false, error: `${part.name} bbox is not finite` };
      }
    }
    const fatal = built.diagnostics.find((d) => d.severity === "error");
    if (fatal) return { ok: false, error: fatal.message };
    return { ok: true };
  } catch (err) {
    return { ok: false, error: err instanceof Error ? err.message : "Geometry build failed" };
  }
}

/**
 * Tests every parameter at both bounds and reports the widest range that still builds.
 *
 * Each parameter yields the event loop before and after its probes, so a `build` message
 * queued behind the sweep is picked up immediately and the sweep aborts itself.
 */
async function handleFuzzParamLimits(req: FuzzParamLimitsRequest): Promise<void> {
  const t0 = performance.now();
  const startGeneration = buildGeneration;
  const results: ParamLimitResult[] = [];

  for (const def of req.paramDefs) {
    await new Promise((r) => setTimeout(r, 0));
    if (buildGeneration !== startGeneration) return; // a newer build superseded this sweep

    const minProbe = probeParamValue(req, def.key, def.min);
    if (buildGeneration !== startGeneration) return;
    const maxProbe = probeParamValue(req, def.key, def.max);
    if (buildGeneration !== startGeneration) return;

    const current = req.params[def.key] ?? def.value;
    // Where a bound fails, retreat toward the live value in quarter-steps until it builds,
    // so "Clamp Safe Bounds" has a real, verified number to narrow the slider to.
    let safeMin = def.min;
    if (!minProbe.ok) {
      safeMin = current;
      for (let k = 3; k >= 1; k--) {
        const candidate = Number((def.min + ((current - def.min) * k) / 4).toFixed(4));
        if (probeParamValue(req, def.key, candidate).ok) {
          safeMin = candidate;
          break;
        }
        if (buildGeneration !== startGeneration) return;
      }
    }

    let safeMax = def.max;
    if (!maxProbe.ok) {
      safeMax = current;
      for (let k = 3; k >= 1; k--) {
        const candidate = Number((def.max - ((def.max - current) * k) / 4).toFixed(4));
        if (probeParamValue(req, def.key, candidate).ok) {
          safeMax = candidate;
          break;
        }
        if (buildGeneration !== startGeneration) return;
      }
    }

    results.push({
      key: def.key,
      label: def.label,
      minOk: minProbe.ok,
      maxOk: maxProbe.ok,
      safeMin,
      safeMax,
      error: minProbe.error ?? maxProbe.error,
    });
  }

  const response: FuzzParamLimitsResponse = {
    type: "fuzz_param_limits_result",
    requestId: req.requestId,
    elapsedMs: Math.round(performance.now() - t0),
    testedCount: results.length,
    passedCount: results.filter((r) => r.minOk && r.maxOk).length,
    results,
  };
  self.postMessage(response);
}

/**
 * Imports a STEP / STP file through Replicad's OpenCASCADE build.
 *
 * The OCCT WASM module (~8 MB) is only instantiated here, the first time somebody actually
 * imports a STEP file — building a showcase assembly never pays for it. Errors are returned
 * as a structured result rather than thrown so the UI can say exactly what went wrong.
 */
async function handleStepImport(req: StepImportRequest): Promise<void> {
  const fail = (error: string) => {
    const res: StepImportResponse = {
      type: "step_import_result",
      requestId: req.requestId,
      ok: false,
      error,
      meshes: [],
    };
    self.postMessage(res);
  };

  if (!/ISO-10303-21/i.test(req.source.slice(0, 4096))) {
    fail("This file does not start with an ISO-10303-21 header, so it is not a STEP file.");
    return;
  }

  try {
    const replicad = await ensureReplicad();
    if (!replicad) throw new Error("Failed to initialize OpenCASCADE WebAssembly binary.");

    const shape = await replicad.importSTEP(new Blob([req.source], { type: "application/step" }));
    const mesh = shape.mesh({ tolerance: req.toleranceMm ?? 0.05, angularTolerance: 20 });

    if (!mesh.vertices.length || !mesh.triangles.length) {
      fail("The STEP file parsed, but produced no solid geometry.");
      return;
    }

    const res: StepImportResponse = {
      type: "step_import_result",
      requestId: req.requestId,
      ok: true,
      meshes: [
        {
          name: req.fileName.replace(/\.(step|stp)$/i, ""),
          positions: new Float32Array(mesh.vertices),
          indices: new Uint32Array(mesh.triangles),
        },
      ],
    };
    self.postMessage(res, collectTransferables(res));
  } catch (err) {
    fail(
      err instanceof Error
        ? `OpenCASCADE could not read this STEP file: ${err.message}`
        : "OpenCASCADE could not read this STEP file.",
    );
  }
}

async function handleStepExport(req: StepExportRequest): Promise<void> {
  try {
    const replicad = await ensureReplicad();
    if (!replicad) throw new Error("OpenCASCADE WASM unavailable.");
    const { bytes, solidCount, warnings } = req.customSpec.replicadCode
      ? await exportReplicadCodeToStep(replicad, req.customSpec.replicadCode, req.params)
      : await exportCustomSpecToAnalyticStep(
          replicad,
          req.customSpec,
          req.params,
          req.expectedVolumeMm3,
        );
    const res: StepExportResponse = {
      type: "step_export_result",
      requestId: req.requestId,
      ok: true,
      bytes,
      solidCount,
      warnings,
    };
    self.postMessage(res, collectTransferables(res));
  } catch (err) {
    const res: StepExportResponse = {
      type: "step_export_result",
      requestId: req.requestId,
      ok: false,
      error: err instanceof Error ? err.message : "OpenCASCADE STEP export failed.",
    };
    self.postMessage(res);
  }
}

self.onmessage = async (event: MessageEvent<KernelWorkerRequest>) => {
  const message = event.data;
  if (!message) return;

  if (message.type === "fuzz_param_limits") {
    await handleFuzzParamLimits(message);
    return;
  }
  if (message.type === "import_step") {
    await handleStepImport(message);
    return;
  }
  if (message.type === "export_step") {
    await handleStepExport(message);
    return;
  }
  if (message.type !== "build") return;

  const req = message;
  buildGeneration++;

  const t0 = performance.now();
  try {
    // Load Manifold-3D WASM lazily (fast 540 KB WASM)
    const mApi = req.preferWasm !== false ? await ensureManifoldWasm() : null;

    const cacheSignature = fnv1a32(
      JSON.stringify({
        a: req.assemblyId,
        p: req.params,
        s: req.suppressedFeatures,
        q: req.quality,
        c: req.customSpec ?? null,
        w: Boolean(mApi),
      }),
    );

    // Check full-assembly DAG cache BEFORE calling runAssembly so repeated showcase/custom
    // builds with identical parameters return cached geometry without rebuilding meshes.
    const cachedPlan = assemblyPlanCache.get(cacheSignature);
    let resolvedParts: PackedPartMesh[] = [];
    let instances: PartInstance[] = [];
    let diagnostics: KernelBuildResponse["diagnostics"] = [];

    if (cachedPlan) {
      const hitParts: PackedPartMesh[] = [];
      let allPartsCached = true;
      for (const pid of cachedPlan.partIds) {
        const cached = dagCache.get(`${cacheSignature}:${pid}`);
        if (!cached) {
          allPartsCached = false;
          break;
        }
        hitParts.push(clonePackedPartForTransfer(cached));
      }
      if (allPartsCached) {
        resolvedParts = hitParts;
        instances = cachedPlan.instances.map((inst) => ({
          ...inst,
          matrix16: new Float32Array(inst.matrix16),
        }));
        diagnostics = cachedPlan.diagnostics;
      }
    }

    if (resolvedParts.length === 0) {
      let built: {
        parts: PackedPartMesh[];
        instances: PartInstance[];
        diagnostics: KernelBuildResponse["diagnostics"];
      };
      if (req.customSpec?.replicadCode) {
        const replicad = await ensureReplicad();
        if (!replicad) {
          throw new Error("OpenCASCADE WASM is required to build Replicad B-Rep scripts.");
        }
        built = executeReplicadCode(
          replicad,
          req.customSpec.id || "replicad-custom",
          req.customSpec.replicadCode,
          req.params,
          req.quality,
        );
      } else {
        built = runAssembly(
          req.assemblyId,
          req.customSpec ?? null,
          req.params,
          req.suppressedFeatures,
          req.quality,
          mApi,
        );
      }
      instances = built.instances;
      diagnostics = built.diagnostics;

      for (const part of built.parts) {
        const partKey = `${cacheSignature}:${part.partId}`;
        const cached = dagCache.get(partKey);
        if (cached) {
          resolvedParts.push(clonePackedPartForTransfer(cached));
        } else {
          dagCache.set(partKey, part, estimatePartBytes(part));
          resolvedParts.push(clonePackedPartForTransfer(part));
        }
      }

      if (assemblyPlanCache.size > 48) {
        const oldest = assemblyPlanCache.keys().next().value;
        if (oldest !== undefined) assemblyPlanCache.delete(oldest);
      }
      assemblyPlanCache.set(cacheSignature, {
        partIds: built.parts.map((p) => p.partId),
        instances: built.instances.map((inst) => ({
          ...inst,
          matrix16: new Float32Array(inst.matrix16),
        })),
        diagnostics: built.diagnostics,
      });
    }

    const overallBbox = computeOverallBBox(resolvedParts, instances);
    // Sum printed solid mass only (reference props like smartphones/desk slabs and bought hardware
    // should not inflate the filament weight readout).
    const printedPartMap = new Map(
      resolvedParts.filter((p) => (p.process ?? "print") === "print").map((p) => [p.partId, p.massGrams]),
    );
    const totalMassGrams = Number(
      instances.reduce((acc, inst) => acc + (printedPartMap.get(inst.partId) ?? 0), 0).toFixed(1),
    );

    const response: KernelBuildResponse = {
      type: "build_result",
      requestId: req.requestId,
      elapsedMs: Math.round(performance.now() - t0),
      cacheHitRatio: Number(dagCache.getHitRatio().toFixed(2)),
      wasmStatus: {
        replicadReady,
        manifoldReady: Boolean(mApi),
      },
      parts: resolvedParts,
      instances,
      overallBbox,
      totalMassGrams,
      diagnostics,
      featureSteps: buildFeatureSteps(resolvedParts, instances),
    };

    const transferables = collectTransferables(response);
    self.postMessage(response, transferables);
  } catch (err) {
    const response: KernelBuildResponse = {
      type: "build_result",
      requestId: req.requestId,
      elapsedMs: Math.round(performance.now() - t0),
      cacheHitRatio: dagCache.getHitRatio(),
      wasmStatus: { replicadReady, manifoldReady: Boolean(manifoldApi) },
      parts: [],
      instances: [],
      overallBbox: [-50, -50, 0, 50, 50, 50],
      totalMassGrams: 0,
      diagnostics: [translateKernelError(err)],
    };
    self.postMessage(response);
  }
};
