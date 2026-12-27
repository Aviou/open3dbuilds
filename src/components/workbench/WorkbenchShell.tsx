"use client";

// The 3D engineering workbench shell: the reactive Hybrid CAD Kernel build loop, the
// background interference sweep, the Limit Guard parameter fuzzer, and the split-pane
// layout around the single WebGL2 viewport.
//
// This whole module is loaded on demand by the Home route. Everything heavy the workbench
// needs — the CAD kernel runtime, the showcase assemblies, the capsule UI, the Build it and
// Try it overlays — hangs off these imports, so the prompt-first landing page ships none of
// it and renders zero canvases until the user actually opens a model.

import React, { useEffect, useRef } from "react";
import dynamic from "next/dynamic";
import { AlertCircle, Loader2, RotateCcw } from "lucide-react";
import { useWorkbenchStore } from "@/stores/useWorkbenchStore";
import { getCadKernelSupervisor } from "@/lib/kernel/supervisor";
import { submitAiAction } from "@/lib/ai/pending-action";
import { useWorkbenchKeyboardShortcuts } from "@/components/studio/useWorkbenchKeyboardShortcuts";
import { useBridgeSession } from "@/lib/bridge/useBridgeSession";
import { GITHUB_ISSUES_URL } from "@/lib/links";
import { ChatSidebar } from "@/components/studio/ChatSidebar";
import { TopModeBar } from "@/components/studio/TopModeBar";
import {
  EditorCornerBar,
  EditorFootBar,
  MiniViewCube,
} from "@/components/studio/ViewportCapsules";
import { PartsTreeDrawer } from "@/components/studio/PartsTreeDrawer";
import { FeatureTimelineBar } from "@/components/studio/FeatureTimelineBar";
import { VersionHistoryDrawer } from "@/components/studio/VersionHistoryDrawer";
import { ProjectsDrawer } from "@/components/studio/ProjectsDrawer";
import { HowToPrintModal } from "@/components/studio/ExportMenu";
import { WebglErrorBoundary } from "@/components/viewport/WebglErrorBoundary";
import { BuildItOverlayUI } from "@/components/simulation/BuildItStudio";
import { TryItOverlayUI } from "@/components/simulation/TryItSandbox";
import { StressTestPanel } from "@/components/simulation/StressTestPanel";
import type { OverlapCheckRequest, OverlapCheckResponse } from "@/workers/protocol";

// Load WebGL2 R3F scene dynamically on client to guarantee zero SSR mismatch
const ViewportStage = dynamic(
  async () => {
    const [{ CadCanvas }, { TryItScene3D }, { BuildItScene3D }] = await Promise.all([
      import("@/components/viewport/CadCanvas"),
      import("@/components/simulation/TryItSandbox"),
      import("@/components/simulation/BuildItStudio"),
    ]);
    return function DynamicViewportStage() {
      return (
        <CadCanvas
          tryItSceneNode={<TryItScene3D />}
          buildItSceneNode={<BuildItScene3D />}
        />
      );
    };
  },
  {
    ssr: false,
    loading: () => (
      <div className="flex h-full w-full items-center justify-center bg-[#f9f9f9] text-[13px] text-[#00000077]">
        Initializing WebGL2 CAD Studio…
      </div>
    ),
  },
);

export default function WorkbenchShell() {
  // The 30 CAD shortcuts live with the workbench, so the landing page never ships them.
  useWorkbenchKeyboardShortcuts();
  // Inert unless the page was opened with ?bridge=<id> by a local coding agent.
  useBridgeSession();

  // Mobile virtual keyboard height sync via visualViewport so the composer stays visible
  useEffect(() => {
    if (typeof window === "undefined" || !window.visualViewport) return;
    const vv = window.visualViewport;
    const update = () => {
      const keyboardPx = Math.max(0, Math.round(window.innerHeight - vv.height - vv.offsetTop));
      document.documentElement.style.setProperty("--o3d-vk-height", keyboardPx > 100 ? `${keyboardPx}px` : "0px");
    };
    update();
    vv.addEventListener("resize", update);
    vv.addEventListener("scroll", update);
    return () => {
      vv.removeEventListener("resize", update);
      vv.removeEventListener("scroll", update);
      document.documentElement.style.removeProperty("--o3d-vk-height");
    };
  }, []);

  const activeView = useWorkbenchStore((s) => s.activeView);
  const assemblyId = useWorkbenchStore((s) => s.assemblyId);
  const params = useWorkbenchStore((s) => s.params);
  const suppressedFeatures = useWorkbenchStore((s) => s.suppressedFeatures);
  const customSpec = useWorkbenchStore((s) => s.customSpec);
  const importedModel = useWorkbenchStore((s) => s.importedModel);
  const setBuildResult = useWorkbenchStore((s) => s.setBuildResult);
  const setIsBuilding = useWorkbenchStore((s) => s.setIsBuilding);
  const setOverlapHits = useWorkbenchStore((s) => s.setOverlapHits);
  const setLimitGuard = useWorkbenchStore((s) => s.setLimitGuard);

  // ?perf=1 publishes a compact build summary for the headless verification sweep.
  const parts = useWorkbenchStore((s) => s.parts);
  const instances = useWorkbenchStore((s) => s.instances);
  const diagnostics = useWorkbenchStore((s) => s.diagnostics);
  const totalMassGrams = useWorkbenchStore((s) => s.totalMassGrams);
  const overlapHitsTelemetry = useWorkbenchStore((s) => s.overlapHits);
  useEffect(() => {
    if (typeof window === "undefined") return;
    if (!new URLSearchParams(window.location.search).has("perf")) return;
    const w = window as unknown as { __o3dBuild?: unknown };
    w.__o3dBuild = {
      assemblyId,
      totalMassGrams,
      instanceCount: instances.length,
      diagnostics: diagnostics.map((d) => d.message),
      overlapHits: overlapHitsTelemetry,
      parts: parts.map((p) => ({
        partId: p.partId,
        name: p.name,
        watertight: p.isWatertight,
        tris: p.indices.length / 3,
        verts: p.positions.length / 3,
        massGrams: p.massGrams,
        volumeMm3: Math.round(p.volumeMm3),
        bbox: p.bbox.map((v) => Number(v.toFixed(2))),
        hasNaN: !p.positions.every(Number.isFinite),
      })),
    };
  }, [assemblyId, parts, instances, diagnostics, totalMassGrams, overlapHitsTelemetry]);

  // Debounced reactive Hybrid CAD Kernel build whenever assembly, params, or feature suppressions change
  const buildSeqRef = useRef(0);
  const lastBuiltSigRef = useRef<string | null>(null);
  useEffect(() => {
    // The prompt-first Home Screen deliberately loads no model, so the kernel, the WASM
    // engines and the overlap worker all stay idle until the workbench is on screen.
    if (activeView !== "workbench") return;
    // Imported geometry is triangles, not a parametric recipe: there is nothing to rebuild,
    // and running the kernel here would wipe the very mesh the user just brought in.
    if (importedModel) {
      setIsBuilding(false);
      return;
    }
    // An empty custom build (while waiting for AI generation or after a failed prompt) must
    // stay empty rather than asking the kernel to build a fallback showcase model.
    if (assemblyId === "custom" && !customSpec) {
      setIsBuilding(false);
      return;
    }
    const kickOffOverlapCheck = (
      resParts: typeof parts,
      resInstances: typeof instances,
      seqId: number,
    ) => {
      if (resParts.length < 2 || typeof Worker === "undefined") {
        setOverlapHits([]);
        return;
      }
      try {
        const ovWorker = new Worker(
          new URL("../../workers/overlap.worker.ts", import.meta.url),
          { type: "module" },
        );
        const partMap = new Map(resParts.map((p) => [p.partId, p]));
        ovWorker.onmessage = (ev: MessageEvent<OverlapCheckResponse>) => {
          if (ev.data?.type === "overlap_result") {
            setOverlapHits(ev.data.hits);
          }
          ovWorker.terminate();
        };
        const overlapReq: OverlapCheckRequest = {
          type: "check_overlap",
          requestId: `ov-${seqId}`,
          // Kinematic motion sweep across the assembly's own degree of freedom.
          motionKeys: [0, 0.25, 0.5, 0.75, 1.0],
          toleranceMm: 0.05,
          motion: { assemblyId: String(assemblyId), params },
          bodies: resInstances.flatMap((inst) => {
            const p = partMap.get(inst.partId);
            if (!p) return [];
            return [
              {
                bodyId: inst.bodyId,
                name: inst.name,
                positions: p.positions,
                indices: p.indices,
                matrix16: inst.matrix16,
                bbox: p.bbox,
                process: p.process ?? "print",
              },
            ];
          }),
        };
        ovWorker.postMessage(overlapReq);
      } catch {
        // ignore worker unavailable
      }
    };

    const buildSig = JSON.stringify({ assemblyId, params, suppressedFeatures, customSpec });
    // If the refinement loop already built & committed this exact signature, skip the duplicate build
    // BUT still kick off background overlap checking so AI builds always report live interference!
    const prebuiltSig = (window as unknown as { __o3dPrebuiltSig?: string }).__o3dPrebuiltSig;
    if (prebuiltSig && prebuiltSig === buildSig && useWorkbenchStore.getState().parts.length > 0) {
      (window as unknown as { __o3dPrebuiltSig?: string }).__o3dPrebuiltSig = undefined;
      lastBuiltSigRef.current = buildSig;
      setIsBuilding(false);
      const curSt = useWorkbenchStore.getState();
      kickOffOverlapCheck(curSt.parts, curSt.instances, ++buildSeqRef.current);
      return;
    }
    // Any other signature is stale; left in place it could skip a needed rebuild later.
    (window as unknown as { __o3dPrebuiltSig?: string }).__o3dPrebuiltSig = undefined;
    if (lastBuiltSigRef.current === buildSig && useWorkbenchStore.getState().parts.length > 0) {
      setIsBuilding(false);
      return;
    }
    const seq = ++buildSeqRef.current;
    const isAiDraft = useWorkbenchStore.getState().chatBusy;
    setIsBuilding(true);
    const timer = setTimeout(() => {
      const supervisor = getCadKernelSupervisor();
      void supervisor
        .build({
          assemblyId,
          params,
          suppressedFeatures,
          customSpec,
          quality: "standard",
        })
        .then((res) => {
          if (seq !== buildSeqRef.current) return;
          lastBuiltSigRef.current = buildSig;
          // While an AI run is in progress its drafts must not claim v1: the refinement loop
          // commits exactly one version when it finishes. A draft that outlives a stopped run
          // is still a draft.
          setBuildResult(res, undefined, undefined, {
            skipVersionCommit: isAiDraft || useWorkbenchStore.getState().chatBusy,
          });

          // Kick off background skewed 120×120 overlap worker verification
          kickOffOverlapCheck(res.parts, res.instances, seq);

          // Limit Guard: fuzz every slider's bounds in the background. Scheduled on an idle
          // callback so the first paint of the new geometry is never delayed, and aborted
          // inside the worker the moment a newer build arrives.
          if (res.parts.length > 0) {
            const defs = useWorkbenchStore.getState().paramDefs;
            if (defs.length > 0) {
              const runFuzz = () => {
                if (seq !== buildSeqRef.current) return;
                setLimitGuard({ status: "running" });
                void supervisor
                  .fuzzParamLimits({
                    assemblyId,
                    params,
                    suppressedFeatures,
                    customSpec,
                    paramDefs: defs,
                  })
                  .then((fuzz) => {
                    if (seq !== buildSeqRef.current) return;
                    if (!fuzz) {
                      setLimitGuard({ status: "idle" });
                      return;
                    }
                    setLimitGuard({
                      status: "done",
                      testedCount: fuzz.testedCount,
                      passedCount: fuzz.passedCount,
                      results: fuzz.results,
                    });
                  });
              };
              const ric = (window as unknown as {
                requestIdleCallback?: (cb: () => void, opts?: { timeout: number }) => number;
              }).requestIdleCallback;
              if (ric) ric(runFuzz, { timeout: 2500 });
              else setTimeout(runFuzz, 600);
            }
          }
        });
    }, 55);

    return () => clearTimeout(timer);
  }, [
    activeView,
    importedModel,
    assemblyId,
    params,
    suppressedFeatures,
    customSpec,
    setBuildResult,
    setIsBuilding,
    setOverlapHits,
    setLimitGuard,
  ]);

  // Persist active workbench session across page refreshes and warn before losing
  // in-flight AI work or large unpersisted imported meshes.
  const chatMessages = useWorkbenchStore((s) => s.chatMessages);
  const mode = useWorkbenchStore((s) => s.mode);
  const projectTitle = useWorkbenchStore((s) => s.projectTitle);
  const saveSessionToStorage = useWorkbenchStore((s) => s.saveSessionToStorage);
  useEffect(() => {
    if (activeView !== "workbench") return;
    const timer = setTimeout(() => saveSessionToStorage(), 200);
    return () => clearTimeout(timer);
  }, [
    activeView,
    assemblyId,
    customSpec,
    projectTitle,
    mode,
    params,
    suppressedFeatures,
    chatMessages,
    saveSessionToStorage,
  ]);

  useEffect(() => {
    const onBeforeUnload = (e: BeforeUnloadEvent) => {
      const st = useWorkbenchStore.getState();
      if (st.activeView !== "workbench") return;
      if (st.chatBusy || st.importedModel) {
        e.preventDefault();
        e.returnValue = "";
      }
    };
    window.addEventListener("beforeunload", onBeforeUnload);
    return () => window.removeEventListener("beforeunload", onBeforeUnload);
  }, []);

  return (
    <>
      <WorkbenchView />
      <HowToPrintModal />
    </>
  );
}

/** The split-pane 3D engineering workbench. */
function WorkbenchView() {
  const isBuilding = useWorkbenchStore((s) => s.isBuilding);
  const parts = useWorkbenchStore((s) => s.parts);
  const chatBusy = useWorkbenchStore((s) => s.chatBusy);
  const chatStatusText = useWorkbenchStore((s) => s.chatStatusText);
  const generationError = useWorkbenchStore((s) => s.generationError);
  const lastFailedRequest = useWorkbenchStore((s) => s.lastFailedRequest);
  const goHome = useWorkbenchStore((s) => s.goHome);

  const showEmptyError = parts.length === 0 && !isBuilding && !chatBusy && Boolean(generationError);
  const showEmptyGenerating = parts.length === 0 && (isBuilding || chatBusy);

  return (
    <main className="o3d-fixed-shell flex bg-[#faf9f5]">
      {/* Left Split-Pane AI Chat & Non-Blocking Questionnaire Sidebar */}
      <ChatSidebar />

      {/* Right Split-Pane 3D Engineering Workbench */}
      <section className="relative flex h-full min-w-0 flex-1 flex-col overflow-hidden">
        <TopModeBar />

        <div className="relative flex-1 overflow-hidden">
          <WebglErrorBoundary>
            <ViewportStage />
          </WebglErrorBoundary>

          {/* Empty / Generating state for a fresh prompt build */}
          {showEmptyGenerating && (
            <div
              data-testid="viewport-generating-state"
              className="pointer-events-none absolute inset-0 z-20 flex items-center justify-center bg-[#f9f9f9]/75 backdrop-blur-[2px]"
            >
              <div className="o3d-capsule flex items-center gap-2.5 px-4 py-2.5 text-[13px] font-medium text-[#000000cc]">
                <Loader2 className="h-4 w-4 animate-spin text-[#2563eb]" />
                <span>{chatStatusText || "Generating 3D geometry…"}</span>
              </div>
            </div>
          )}

          {/* Empty / Failed state with one-click Retry — never falls back to another model */}
          {showEmptyError && (
            <div
              data-testid="viewport-error-state"
              className="pointer-events-auto absolute inset-0 z-20 flex items-center justify-center bg-[#f9f9f9]/85 p-6 backdrop-blur-[2px]"
            >
              <div className="o3d-drawer max-w-[400px] p-5 text-center">
                <div className="mx-auto flex h-10 w-10 items-center justify-center rounded-full bg-red-50 text-[#c83839]">
                  <AlertCircle className="h-5 w-5" />
                </div>
                <h3 className="mt-3 text-[15px] font-semibold text-[#000000e6]">
                  Could not build this model yet
                </h3>
                <p className="mt-1.5 text-[12.5px] leading-relaxed text-[#00000088]">
                  {generationError}
                </p>
                <div className="mt-4 flex items-center justify-center gap-2">
                  {lastFailedRequest && (
                    <button
                      type="button"
                      data-testid="viewport-retry-btn"
                      onClick={() => {
                        void submitAiAction({
                          kind: lastFailedRequest.freshBuild ? "home_prompt" : "chat_message",
                          text: lastFailedRequest.prompt,
                          attachments: lastFailedRequest.attachments.map((dataUrl, i) => ({
                            name: lastFailedRequest.referenceImageMeta?.[i]?.name || `reference-${i + 1}.png`,
                            dataUrl,
                            view: lastFailedRequest.referenceImageMeta?.[i]?.view,
                          })),
                          dimensionLock: lastFailedRequest.dimensionLock,
                        });
                      }}
                      className="flex h-8 items-center gap-1.5 rounded-lg bg-[#2563eb] px-3.5 text-[12.5px] font-semibold text-white hover:bg-[#1d4fd7]"
                    >
                      <RotateCcw className="h-3.5 w-3.5" />
                      <span>Retry</span>
                    </button>
                  )}
                  <button
                    type="button"
                    onClick={goHome}
                    className="h-8 rounded-lg border border-black/15 px-3 text-[12.5px] font-medium text-[#000000cc] hover:bg-black/5"
                  >
                    Back to Home
                  </button>
                </div>
              </div>
            </div>
          )}

          {/* Floating Viewport Capsules & Drawers */}
          <EditorCornerBar />
          <MiniViewCube />
          <EditorFootBar />
          <PartsTreeDrawer />
          <FeatureTimelineBar />
          <VersionHistoryDrawer />
          <ProjectsDrawer />
          <TryItOverlayUI />
          <BuildItOverlayUI />
          <StressTestPanel />

          {/* Subtle Kernel Rebuilding Pill */}
          {isBuilding && (
            <div className="pointer-events-none absolute left-3 bottom-[72px] md:bottom-10 z-20 rounded-full bg-[#0b0b0b]/75 px-2.5 py-1 text-[11px] font-medium text-white shadow">
              Rebuilding CAD kernel…
            </div>
          )}

          {/* Bottom Compliance Disclaimer (Spec 05 §1) — hidden on mobile so bottom chat bar stays clean */}
          <div className="pointer-events-auto hidden md:block absolute bottom-1 left-1/2 z-10 -translate-x-1/2 whitespace-nowrap text-[11px] text-[#00000077]">
            Have someone qualified check any design before it&apos;s used.{" "}
            <a
              data-testid="give-feedback-link"
              href={GITHUB_ISSUES_URL}
              target="_blank"
              rel="noopener noreferrer"
              className="underline decoration-black/25 underline-offset-2 hover:text-[#000000cc]"
            >
              Give feedback
            </a>
          </div>
        </div>
      </section>

    </main>
  );
}
