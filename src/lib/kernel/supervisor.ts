// Spec 07 Optimization 4:
// Crash-Restart Worker Supervisor with hard timeouts, crash cache, and hot Worker restart

import type {
  FuzzParamLimitsRequest,
  FuzzParamLimitsResponse,
  KernelBuildRequest,
  KernelBuildResponse,
  StepExportRequest,
  StepExportResponse,
  StepImportRequest,
  StepImportResponse,
} from "@/workers/protocol";
import {
  buildCustomAssembly,
  buildDeskFigurineAssembly,
  buildFeatureSteps,
  buildHeadphoneClampAssembly,
  buildPhoneStandAssembly,
  buildPlanetaryGearAssembly,
  computeOverallBBox,
} from "./dsl-runtime";
import { translateKernelError } from "./error-translator";

const TIMEOUT_MS: Record<KernelBuildRequest["quality"], number> = {
  draft: 15_000,
  standard: 45_000,
  printable: 120_000,
};

export class CadKernelSupervisor {
  private worker: Worker | null = null;
  private pending = new Map<
    string,
    {
      resolve: (res: KernelBuildResponse) => void;
      reject: (err: Error) => void;
      timer: ReturnType<typeof setTimeout>;
      req: KernelBuildRequest;
      retried: boolean;
    }
  >();
  private restartCount = 0;
  /** In-flight Limit Guard sweeps, keyed by requestId. */
  private pendingFuzz = new Map<string, (res: FuzzParamLimitsResponse) => void>();
  /** In-flight STEP imports, keyed by requestId. */
  private pendingStep = new Map<string, (res: StepImportResponse) => void>();
  /** In-flight analytic B-Rep STEP exports, keyed by requestId. */
  private pendingStepExport = new Map<string, (res: StepExportResponse) => void>();

  private ensureWorker(): Worker | null {
    if (typeof window === "undefined" || typeof Worker === "undefined") return null;
    if (this.worker) return this.worker;

    try {
      const w = new Worker(new URL("../../workers/cad-kernel.worker.ts", import.meta.url), {
        type: "module",
      });
      w.onmessage = (
        ev: MessageEvent<KernelBuildResponse | FuzzParamLimitsResponse | StepImportResponse | StepExportResponse>,
      ) => {
        const res = ev.data;
        if (!res) return;
        if (res.type === "step_import_result") {
          const resolveStep = this.pendingStep.get(res.requestId);
          if (!resolveStep) return;
          this.pendingStep.delete(res.requestId);
          resolveStep(res);
          return;
        }
        if (res.type === "step_export_result") {
          const resolveExport = this.pendingStepExport.get(res.requestId);
          if (!resolveExport) return;
          this.pendingStepExport.delete(res.requestId);
          resolveExport(res);
          return;
        }
        if (res.type === "fuzz_param_limits_result") {
          const resolveFuzz = this.pendingFuzz.get(res.requestId);
          if (!resolveFuzz) return;
          this.pendingFuzz.delete(res.requestId);
          resolveFuzz(res);
          return;
        }
        if (res.type !== "build_result") return;
        const entry = this.pending.get(res.requestId);
        if (!entry) return;
        clearTimeout(entry.timer);
        this.pending.delete(res.requestId);
        entry.resolve(res);
      };
      w.onerror = () => {
        this.handleCrash();
      };
      this.worker = w;
      return w;
    } catch {
      return null;
    }
  }

  private handleCrash(): void {
    this.restartCount++;
    if (this.worker) {
      try {
        this.worker.terminate();
      } catch {
        // ignore
      }
      this.worker = null;
    }

    // A crashed worker can never answer an outstanding sweep or import; drop them rather
    // than leak the promise.
    this.pendingFuzz.clear();
    for (const resolveStep of this.pendingStep.values()) {
      resolveStep({
        type: "step_import_result",
        requestId: "",
        ok: false,
        error: "The CAD kernel worker restarted while reading this STEP file.",
        meshes: [],
      });
    }
    this.pendingStep.clear();
    for (const resolveExp of this.pendingStepExport.values()) {
      resolveExp({
        type: "step_export_result",
        requestId: "",
        ok: false,
        error: "The CAD kernel worker restarted during STEP export.",
      });
    }
    this.pendingStepExport.clear();

    // Retry pending requests once on a fresh worker (or fallback inline if second failure)
    const inflight = Array.from(this.pending.values());
    this.pending.clear();
    for (const item of inflight) {
      clearTimeout(item.timer);
      if (!item.retried) {
        void this.dispatch(item.req, true).then(item.resolve, item.reject);
      } else {
        item.resolve(this.runInlineFallback(item.req, "Worker restarted after WASM trap; used clean fallback."));
      }
    }
  }

  public async build(req: Omit<KernelBuildRequest, "type" | "requestId">): Promise<KernelBuildResponse> {
    const fullReq: KernelBuildRequest = {
      ...req,
      type: "build",
      requestId: `req-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`,
    };
    return this.dispatch(fullReq, false);
  }

  /**
   * Runs parameter boundary fuzzing in the kernel worker.
   *
   * Resolves to `null` when there is no worker (SSR, or a browser without module workers)
   * or when a newer build superseded the sweep — the caller simply shows no chip rather
   * than blocking the main thread on an inline fallback sweep, which would be far slower
   * than the build it is validating.
   */
  public fuzzParamLimits(
    req: Omit<FuzzParamLimitsRequest, "type" | "requestId">,
    timeoutMs = 20_000,
  ): Promise<FuzzParamLimitsResponse | null> {
    const worker = this.ensureWorker();
    if (!worker || req.paramDefs.length === 0) return Promise.resolve(null);

    const requestId = `fuzz-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
    return new Promise((resolve) => {
      const timer = setTimeout(() => {
        this.pendingFuzz.delete(requestId);
        resolve(null);
      }, timeoutMs);

      this.pendingFuzz.set(requestId, (res) => {
        clearTimeout(timer);
        resolve(res);
      });

      worker.postMessage({ ...req, type: "fuzz_param_limits", requestId } satisfies FuzzParamLimitsRequest);
    });
  }

  /**
   * Reads a STEP / STP file in the kernel worker.
   *
   * Resolves with `ok: false` instead of throwing — including when there is no worker at
   * all — so the Import modal always has a message to show.
   */
  public importStep(
    req: Omit<StepImportRequest, "type" | "requestId">,
    timeoutMs = 120_000,
  ): Promise<StepImportResponse> {
    const worker = this.ensureWorker();
    const requestId = `step-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
    if (!worker) {
      return Promise.resolve({
        type: "step_import_result",
        requestId,
        ok: false,
        error: "STEP import needs a browser with module Web Workers.",
        meshes: [],
      });
    }

    return new Promise((resolve) => {
      const timer = setTimeout(() => {
        this.pendingStep.delete(requestId);
        resolve({
          type: "step_import_result",
          requestId,
          ok: false,
          error: "Reading this STEP file took longer than two minutes and was stopped.",
          meshes: [],
        });
      }, timeoutMs);

      this.pendingStep.set(requestId, (res) => {
        clearTimeout(timer);
        resolve(res);
      });

      worker.postMessage({ ...req, type: "import_step", requestId } satisfies StepImportRequest);
    });
  }

  /**
   * Exports a CustomAssemblySpec via OpenCASCADE (Replicad) as true analytic B-Rep STEP.
   */
  public exportAnalyticStep(
    req: Omit<StepExportRequest, "type" | "requestId">,
    timeoutMs = 120_000,
  ): Promise<StepExportResponse> {
    const worker = this.ensureWorker();
    const requestId = `stepexp-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
    if (!worker) {
      return Promise.resolve({
        type: "step_export_result",
        requestId,
        ok: false,
        error: "Analytic STEP export requires Web Workers.",
      });
    }
    return new Promise((resolve) => {
      const timer = setTimeout(() => {
        this.pendingStepExport.delete(requestId);
        resolve({
          type: "step_export_result",
          requestId,
          ok: false,
          error: "OpenCASCADE STEP export timed out.",
        });
      }, timeoutMs);
      this.pendingStepExport.set(requestId, (res) => {
        clearTimeout(timer);
        resolve(res);
      });
      worker.postMessage({ ...req, type: "export_step", requestId } satisfies StepExportRequest);
    });
  }

  private dispatch(req: KernelBuildRequest, retried: boolean): Promise<KernelBuildResponse> {
    const worker = this.ensureWorker();
    if (!worker) {
      return Promise.resolve(this.runInlineFallback(req));
    }

    return new Promise((resolve, reject) => {
      const timeout = TIMEOUT_MS[req.quality] ?? 45_000;
      const timer = setTimeout(() => {
        this.pending.delete(req.requestId);
        this.handleCrash();
        resolve(this.runInlineFallback(req, "OUT_OF_TIME"));
      }, timeout);

      this.pending.set(req.requestId, { resolve, reject, timer, req, retried });
      worker.postMessage(req);
    });
  }

  private runInlineFallback(req: KernelBuildRequest, warningCode?: string): KernelBuildResponse {
    const t0 = performance.now();
    try {
      const built = req.customSpec
        ? buildCustomAssembly(req.customSpec, req.params, req.suppressedFeatures, req.quality)
        : req.assemblyId === "desk-figurine"
          ? buildDeskFigurineAssembly(req.params, req.suppressedFeatures, req.quality)
          : req.assemblyId === "headphone-clamp"
            ? buildHeadphoneClampAssembly(req.params, req.suppressedFeatures, req.quality)
            : req.assemblyId === "planetary-gear"
              ? buildPlanetaryGearAssembly(req.params, req.suppressedFeatures, req.quality)
              : buildPhoneStandAssembly(req.params, req.suppressedFeatures, req.quality, null);
      const overallBbox = computeOverallBBox(built.parts, built.instances);
      const partMassMap = new Map(built.parts.map((p) => [p.partId, p.massGrams]));
      const totalMassGrams = Number(
        built.instances.reduce((acc, inst) => acc + (partMassMap.get(inst.partId) ?? 0), 0).toFixed(1),
      );
      const diagnostics = [...built.diagnostics];
      if (warningCode) {
        diagnostics.push(translateKernelError(new Error(warningCode)));
      }
      return {
        type: "build_result",
        requestId: req.requestId,
        elapsedMs: Math.round(performance.now() - t0),
        cacheHitRatio: 0,
        wasmStatus: { replicadReady: false, manifoldReady: false },
        parts: built.parts,
        instances: built.instances,
        overallBbox,
        totalMassGrams,
        diagnostics,
        featureSteps: buildFeatureSteps(built.parts, built.instances),
      };
    } catch (err) {
      return {
        type: "build_result",
        requestId: req.requestId,
        elapsedMs: Math.round(performance.now() - t0),
        cacheHitRatio: 0,
        wasmStatus: { replicadReady: false, manifoldReady: false },
        parts: [],
        instances: [],
        overallBbox: [-50, -50, 0, 50, 50, 50],
        totalMassGrams: 0,
        diagnostics: [translateKernelError(err)],
      };
    }
  }

  public getRestartCount(): number {
    return this.restartCount;
  }

  public dispose(): void {
    for (const item of this.pending.values()) {
      clearTimeout(item.timer);
    }
    this.pending.clear();
    this.pendingFuzz.clear();
    this.pendingStep.clear();
    this.pendingStepExport.clear();
    if (this.worker) {
      this.worker.terminate();
      this.worker = null;
    }
  }
}

let singletonSupervisor: CadKernelSupervisor | null = null;
export function getCadKernelSupervisor(): CadKernelSupervisor {
  if (!singletonSupervisor) singletonSupervisor = new CadKernelSupervisor();
  return singletonSupervisor;
}
