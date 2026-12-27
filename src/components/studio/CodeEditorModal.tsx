"use client";

// Parametric Replicad B-Rep Code Editor Modal.
// Lets users inspect, edit, or author OpenCASCADE B-Rep JavaScript (lofts, sweeps,
// post-boolean 3D fillets/chamfers) and run it directly in the isolated CAD Kernel Worker.

import React, { useEffect, useState } from "react";
import { Code2, Download, Play, Sparkles, X } from "lucide-react";
import { useWorkbenchStore } from "@/stores/useWorkbenchStore";
import {
  DEFAULT_REPLICAD_TEMPLATE,
  validateReplicadSource,
} from "@/lib/kernel/replicad-sandbox";

export function CodeEditorModal({
  open,
  onClose,
}: {
  open: boolean;
  onClose: () => void;
}) {
  const customSpec = useWorkbenchStore((s) => s.customSpec);
  const projectTitle = useWorkbenchStore((s) => s.projectTitle);
  const setCustomAssembly = useWorkbenchStore((s) => s.setCustomAssembly);
  const showToast = useWorkbenchStore((s) => s.showToast);

  const [code, setCode] = useState<string>("");
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (!open) return;
    setCode(customSpec?.replicadCode || DEFAULT_REPLICAD_TEMPLATE);
    setError(null);
  }, [open, customSpec?.replicadCode]);

  if (!open) return null;

  const handleRun = () => {
    const check = validateReplicadSource(code);
    if (!check.ok) {
      setError(check.error || "Invalid Replicad code.");
      return;
    }
    setError(null);
    const nextSpec = customSpec
      ? { ...customSpec, replicadCode: code }
      : {
          id: `replicad-${Date.now().toString(36)}`,
          title: projectTitle && projectTitle !== "Untitled Build" ? projectTitle : "Replicad B-Rep Build",
          description: "Parametric OpenCASCADE B-Rep script",
          params: [
            { key: "width", label: "Base Width", value: 64, min: 30, max: 140, step: 2, unit: "mm" as const },
            { key: "depth", label: "Base Depth", value: 48, min: 30, max: 120, step: 2, unit: "mm" as const },
            { key: "height", label: "Height", value: 36, min: 16, max: 120, step: 2, unit: "mm" as const },
            { key: "fillet", label: "3D Fillet", value: 3, min: 0.5, max: 8, step: 0.5, unit: "mm" as const },
          ],
          primitives: [],
          replicadCode: code,
        };
    setCustomAssembly(nextSpec, { preserveVersions: Boolean(customSpec) });
    showToast("Compiling OpenCASCADE B-Rep script in isolated worker…");
    onClose();
  };

  const handleDownload = () => {
    const blob = new Blob([code], { type: "text/javascript" });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = `${(projectTitle || "model").toLowerCase().replace(/[^a-z0-9]+/g, "-")}.replicad.js`;
    a.click();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  };

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/40 p-4">
      <div className="o3d-drawer flex h-[min(82vh,680px)] w-full max-w-[780px] flex-col overflow-hidden">
        <div className="flex items-center justify-between border-b border-black/10 px-4 py-3">
          <div className="flex items-center gap-2">
            <Code2 className="h-4 w-4 text-[#257de0]" />
            <h2 className="text-[14px] font-semibold text-[#000000e6]">
              Parametric B-Rep Code (OpenCASCADE / Replicad JS)
            </h2>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="flex h-7 w-7 items-center justify-center rounded-lg text-[#00000080] hover:bg-black/5"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        <div className="flex items-center justify-between border-b border-black/8 bg-[#faf9f5] px-4 py-2 text-[11.5px] text-[#00000088]">
          <span>
            Sandboxed in CAD Worker · Supports <code className="font-mono">loftWith</code>,{" "}
            <code className="font-mono">sweep</code>, splines &amp; post-boolean 3D{" "}
            <code className="font-mono">fillet()</code> · Unified preview &amp; STEP B-Rep
          </span>
          <button
            type="button"
            onClick={() => {
              setCode(DEFAULT_REPLICAD_TEMPLATE);
              setError(null);
            }}
            className="flex shrink-0 items-center gap-1 rounded-md border border-black/12 bg-white px-2 py-1 text-[11px] font-medium text-[#000000cc] hover:bg-black/5"
          >
            <Sparkles className="h-3 w-3 text-[#d97757]" />
            Load Loft Template
          </button>
        </div>

        <textarea
          value={code}
          onChange={(e) => setCode(e.target.value)}
          spellCheck={false}
          className="flex-1 resize-none bg-[#181a1f] p-4 font-mono text-[12.5px] leading-relaxed text-[#e5e7eb] outline-none"
        />

        {error && (
          <div className="border-t border-red-200 bg-red-50 px-4 py-2 text-[12px] text-red-700">
            {error}
          </div>
        )}

        <div className="flex items-center justify-between border-t border-black/10 bg-white px-4 py-2.5">
          <button
            type="button"
            onClick={handleDownload}
            className="flex items-center gap-1.5 rounded-lg border border-black/12 px-3 py-1.5 text-[12px] font-medium text-[#000000cc] hover:bg-black/5"
          >
            <Download className="h-3.5 w-3.5" />
            Download .js
          </button>
          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={onClose}
              className="rounded-lg px-3 py-1.5 text-[12px] font-medium text-[#00000088] hover:bg-black/5"
            >
              Cancel
            </button>
            <button
              type="button"
              data-testid="run-replicad-code-btn"
              onClick={handleRun}
              className="flex items-center gap-1.5 rounded-lg bg-[#257de0] px-4 py-1.5 text-[12px] font-semibold text-white hover:bg-[#1e6bc4]"
            >
              <Play className="h-3.5 w-3.5" />
              Run &amp; Build B-Rep
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}
