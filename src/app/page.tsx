"use client";

// Prompt-first landing route.
//
// The Home screen is deliberately the only thing this module pulls in eagerly: no CAD
// kernel, no showcase geometry, no printer catalog, no viewport capsules and no canvases.
// The whole 3D workbench — including its reactive kernel build loop and the workbench
// keyboard shortcuts — is code-split behind `WorkbenchShell` and fetched the moment the
// user submits a prompt or opens an example. The modals are code-split too and mount only
// while they are actually open.

import React, { useEffect } from "react";
import dynamic from "next/dynamic";
import { useWorkbenchStore } from "@/stores/useWorkbenchStore";
import { PromptHomeScreen } from "@/components/home/PromptHomeScreen";

const WorkbenchShell = dynamic(() => import("@/components/workbench/WorkbenchShell"), {
  ssr: false,
  loading: () => (
    <div className="o3d-fixed-shell flex items-center justify-center bg-[#faf9f5] text-[13px] text-[#00000077]">
      Opening the 3D workbench…
    </div>
  ),
});

const SettingsModal = dynamic(
  () => import("@/components/studio/SettingsModal").then((m) => m.SettingsModal),
  { ssr: false },
);

const ApiKeyModal = dynamic(
  () => import("@/components/studio/ApiKeyModal").then((m) => m.ApiKeyModal),
  { ssr: false },
);

const ImportModal = dynamic(
  () => import("@/components/studio/ImportModal").then((m) => m.ImportModal),
  { ssr: false },
);

export default function Open3DBuildsHomeRoute() {
  const activeView = useWorkbenchStore((s) => s.activeView);
  const hydrateByokFromStorage = useWorkbenchStore((s) => s.hydrateByokFromStorage);
  const hydrateSessionFromStorage = useWorkbenchStore((s) => s.hydrateSessionFromStorage);
  const settingsModalOpen = useWorkbenchStore((s) => s.settingsModalOpen);
  const apiKeyModalOpen = useWorkbenchStore((s) => s.apiKeyModalOpen);
  const importModalOpen = useWorkbenchStore((s) => s.importModalOpen);
  const toastMessage = useWorkbenchStore((s) => s.toastMessage);

  useEffect(() => {
    hydrateByokFromStorage();
    void hydrateSessionFromStorage();
    // If opened via `?bridge=<id>` from the local MCP server / CLI, enter the workbench
    // immediately so `useBridgeSession()` mounts and attaches to the live bridge session.
    if (typeof window !== "undefined") {
      const bridgeId = new URLSearchParams(window.location.search).get("bridge");
      if (bridgeId) {
        useWorkbenchStore.setState({ activeView: "workbench", mode: "editor" });
      }
    }
  }, [hydrateByokFromStorage, hydrateSessionFromStorage]);

  return (
    <>
      {activeView === "home" ? <PromptHomeScreen /> : <WorkbenchShell />}

      {/* Modals and the toast live outside the view branch so they survive the switch. */}
      {settingsModalOpen && <SettingsModal />}
      {apiKeyModalOpen && <ApiKeyModal />}
      {importModalOpen && <ImportModal />}
      {toastMessage && (
        <div
          role="status"
          className="fixed bottom-6 right-6 z-[70] rounded-xl bg-[#0b0b0b] px-3.5 py-2 text-[12.5px] font-medium text-white shadow-xl"
        >
          {toastMessage}
        </div>
      )}
    </>
  );
}
