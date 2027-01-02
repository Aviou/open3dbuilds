"use client";

// Direct CAD / vector import.
//
// Reachable from the Home prompt box and from the workbench toolbar, by file picker or
// drag-and-drop. Every parser is behind `await import(...)`, so opening this modal costs a
// few kilobytes and only the format actually dropped gets fetched.
//
// Once the geometry is in the viewport its measured Geometry Feature Digest is attached to
// the chat thread, so the next message can ask for a change to a part the user did not
// design — subject to the same verified-API-key gate as everything else.

import { BoardEnclosure } from "./BoardEnclosure";
import { CantileverTool } from "./CantileverTool";
import { DesignSearch } from "./DesignSearch";
import { PhotoProfile } from "./PhotoProfile";
import { LiveProject } from "./LiveProject";
import React, { useEffect, useRef, useState } from "react";
import { AlertCircle, FileUp, Loader2, Ruler, UploadCloud, X } from "lucide-react";
import { useWorkbenchStore } from "@/stores/useWorkbenchStore";
import { IMPORT_ACCEPT, type ImportFormat } from "@/lib/importers/types";

const FORMAT_NOTES: Record<ImportFormat, string> = {
  stl: "Binary and ASCII STL, read as millimetres.",
  obj: "Wavefront OBJ; o/g groups arrive as separate bodies.",
  "3mf": "3MF core spec, with the file's own declared unit honoured.",
  step: "STEP / STP B-Rep via OpenCASCADE — the first one loads an 8 MB WASM kernel.",
  svg: "Closed SVG outlines, calibrated to a real width and extruded.",
  dxf: "DXF LWPOLYLINE / POLYLINE / LINE / CIRCLE / ARC, extruded.",
};

type Phase =
  | { state: "idle" }
  | { state: "reading"; fileName: string }
  | { state: "error"; message: string };

export function ImportModal() {
  const open = useWorkbenchStore((s) => s.importModalOpen);
  const setOpen = useWorkbenchStore((s) => s.setImportModalOpen);
  const loadImportedModel = useWorkbenchStore((s) => s.loadImportedModel);
  const droppedFile = useWorkbenchStore((s) => s.droppedImportFile);
  const setDroppedFile = useWorkbenchStore((s) => s.setDroppedImportFile);
  const addChatMessage = useWorkbenchStore((s) => s.addChatMessage);
  const showToast = useWorkbenchStore((s) => s.showToast);

  const [phase, setPhase] = useState<Phase>({ state: "idle" });
  const [dragging, setDragging] = useState(false);
  const [widthMm, setWidthMm] = useState(80);
  const [thicknessMm, setThicknessMm] = useState(3);
  const inputRef = useRef<HTMLInputElement>(null);
  const handleFileRef = useRef<((file: File) => Promise<void>) | null>(null);

  // A file dropped on the Home composer opened this modal; read it straight away.
  useEffect(() => {
    if (!open || !droppedFile) return;
    setDroppedFile(null);
    void handleFileRef.current?.(droppedFile);
    // handleFile is recreated every render; the ref keeps this effect keyed to the file.
  }, [open, droppedFile, setDroppedFile]);

  if (!open) return null;

  const handleFile = async (file: File,stepBodies?:File[]) => {
    setPhase({ state: "reading", fileName: file.name });
    try {
      const { importFile, digestToMarkdown } = await import("@/lib/importers");
      const { model, digests } = await importFile(file, { widthMm, thicknessMm, stepBodies });

      loadImportedModel(model, digests);

      // The digest is what makes an imported mesh promptable: it is the only description of
      // the geometry that exists, since the file carries no feature history.
      addChatMessage({
        role: "assistant",
        content: `Imported **${model.fileName}** into the workbench — ${model.parts.length} ${
          model.parts.length === 1 ? "body" : "bodies"
        }, ${model.totalMassGrams} g at 20% infill. Here is what I measured:\n\n${digestToMarkdown(
          digests,
        )}${
          model.warnings.length > 0 ? `\n\n${model.warnings.map((w) => `⚠︎ ${w}`).join("\n")}` : ""
        }\n\nAsk for a change and I'll work from these dimensions.`,
      });

      showToast(`Imported ${model.fileName}`);
    } catch (err) {
      setPhase({
        state: "error",
        message: err instanceof Error ? err.message : `Could not read ${file.name}.`,
      });
      return;
    }
    setPhase({ state: "idle" });
  };

  handleFileRef.current = handleFile;

  const onDrop = (e: React.DragEvent) => {
    e.preventDefault();
    setDragging(false);
    const file = e.dataTransfer.files?.[0];
    if (file) void handleFile(file);
  };

  const busy = phase.state === "reading";

  return (
    <div className="fixed inset-0 z-[60] flex items-center justify-center bg-black/45 p-4">
      <div
        data-testid="import-modal"
        role="dialog"
        aria-modal="true"
        aria-label="Import CAD or vector file"
        className="o3d-drawer relative flex w-full max-w-[520px] flex-col overflow-hidden"
      >
        <div className="flex items-center justify-between border-b border-black/8 px-5 py-3.5">
          <div className="flex items-center gap-2">
            <FileUp className="h-4 w-4 text-[#2563eb]" />
            <h2 className="text-[15px] font-semibold text-[#000000e6]">Import CAD / vector file</h2>
          </div>
          <button
            type="button"
            data-testid="import-modal-close"
            onClick={() => setOpen(false)}
            aria-label="Close"
            className="flex h-7 w-7 items-center justify-center rounded-lg text-[#00000077] hover:bg-black/5"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        <div className="max-h-[78vh] overflow-y-auto px-5 py-4">
          <DesignSearch openModel={handleFile}/>
          <CantileverTool/>
          <PhotoProfile openModel={handleFile}/>
          <LiveProject openModel={handleFile} draft={text=>{useWorkbenchStore.getState().setComposerPrefill(text);setOpen(false)}}/>
          <BoardEnclosure openModel={handleFile}/>
          <input
            ref={inputRef}
            type="file"
            accept={IMPORT_ACCEPT}
            className="hidden"
            data-testid="import-file-input"
            onChange={(e) => {
              const file = e.target.files?.[0];
              if (file) void handleFile(file);
              e.target.value = "";
            }}
          />

          <button
            type="button"
            data-testid="import-dropzone"
            disabled={busy}
            onClick={() => inputRef.current?.click()}
            onDragOver={(e) => {
              e.preventDefault();
              setDragging(true);
            }}
            onDragLeave={() => setDragging(false)}
            onDrop={onDrop}
            className={`flex w-full flex-col items-center justify-center gap-2 rounded-2xl border-2 border-dashed px-5 py-9 transition ${
              dragging
                ? "border-[#2563eb] bg-[#e7f2fc]"
                : "border-black/15 bg-[#faf9f5] hover:border-[#2563eb]/50 hover:bg-[#e7f2fc]/40"
            } disabled:cursor-wait`}
          >
            {busy ? (
              <>
                <Loader2 className="h-6 w-6 animate-spin text-[#2563eb]" />
                <span className="text-[13px] font-medium text-[#000000cc]">
                  Reading {phase.fileName}…
                </span>
                <span className="text-[11.5px] text-[#00000077]">
                  Parsed entirely in your browser — nothing is uploaded.
                </span>
              </>
            ) : (
              <>
                <UploadCloud className="h-6 w-6 text-[#2563eb]" />
                <span className="text-[13.5px] font-semibold text-[#000000e6]">
                  Drop a file here, or click to browse
                </span>
                <span className="font-mono-num text-[11.5px] text-[#00000088]">
                  STL · OBJ · 3MF · STEP / STP · SVG · DXF
                </span>
              </>
            )}
          </button>

          {phase.state === "error" && (
            <div
              data-testid="import-error"
              className="mt-3 flex items-start gap-2 rounded-xl border border-[#c83839]/25 bg-[#c83839]/[0.06] px-3.5 py-2.5 text-[12.5px] leading-snug text-[#9b2a2b]"
            >
              <AlertCircle className="mt-0.5 h-4 w-4 shrink-0" />
              <span>{phase.message}</span>
            </div>
          )}

          {/* Vector calibration: an SVG or DXF has no inherent thickness. */}
          <div className="mt-4 rounded-xl border border-black/10 bg-[#faf9f5] p-3">
            <div className="flex items-center gap-1.5 text-[12px] font-semibold text-[#000000cc]">
              <Ruler className="h-3.5 w-3.5 text-[#2563eb]" />
              Vector calibration (SVG &amp; DXF)
            </div>
            <div className="mt-2.5 grid grid-cols-2 gap-3">
              <div>
                <label
                  htmlFor="import-width"
                  className="mb-1 block text-[11px] font-medium text-[#00000099]"
                >
                  SVG overall width (mm)
                </label>
                <input
                  id="import-width"
                  data-testid="import-width-input"
                  type="number"
                  min={5}
                  max={500}
                  step={1}
                  value={widthMm}
                  onChange={(e) => setWidthMm(Math.max(5, Math.min(500, Number(e.target.value) || 80)))}
                  className="h-8 w-full rounded-lg border border-black/15 bg-white px-2.5 font-mono-num text-[12.5px]"
                />
              </div>
              <div>
                <label
                  htmlFor="import-thickness"
                  className="mb-1 block text-[11px] font-medium text-[#00000099]"
                >
                  Extrude thickness (mm)
                </label>
                <input
                  id="import-thickness"
                  data-testid="import-thickness-input"
                  type="number"
                  min={0.4}
                  max={100}
                  step={0.2}
                  value={thicknessMm}
                  onChange={(e) =>
                    setThicknessMm(Math.max(0.4, Math.min(100, Number(e.target.value) || 3)))
                  }
                  className="h-8 w-full rounded-lg border border-black/15 bg-white px-2.5 font-mono-num text-[12.5px]"
                />
              </div>
            </div>
            <p className="mt-2 text-[11px] leading-snug text-[#00000077]">
              SVGs declaring physical units (mm, cm, in) are imported at true scale; unitless SVGs
              use the fallback width above. DXF coordinates are read directly as millimetres.
            </p>
          </div>

          <dl className="mt-4 space-y-1 text-[11.5px] leading-snug text-[#00000088]">
            {(Object.keys(FORMAT_NOTES) as ImportFormat[]).map((fmt) => (
              <div key={fmt} className="flex gap-2">
                <dt className="w-[52px] shrink-0 font-mono-num font-semibold uppercase text-[#000000aa]">
                  {fmt}
                </dt>
                <dd>{FORMAT_NOTES[fmt]}</dd>
              </div>
            ))}
          </dl>
        </div>
      </div>
    </div>
  );
}

export default ImportModal;
