"use client";

import { EngineeringDialog } from "./EngineeringDialog";
import React, { useEffect, useState } from "react";
import {
  Box,
  ChevronDown,
  Download,
  FileArchive,
  FileCode2,
  Layers,
  Package,
  Printer,
  Ruler,
  X,
} from "lucide-react";
import { useWorkbenchStore } from "@/stores/useWorkbenchStore";
import { buildBinaryStl, buildShopStlZip } from "@/lib/kernel/exporters/export-stl";
import { buildMultiSlicer3mf } from "@/lib/kernel/exporters/export-3mf";
import { zipSync } from "fflate";
import { buildStepAp242, downloadBinaryFile } from "@/lib/kernel/exporters/export-step";
import { verifyBinaryStl, verifyMultiSlicer3mf, verifyStepBytes } from "@/lib/kernel/exporters/verify-export";
import { getCadKernelSupervisor } from "@/lib/kernel/supervisor";
import { SHOWCASE_ASSEMBLIES } from "@/lib/kernel/showcase-assemblies";
import { buildCustomBuildPlan } from "@/lib/kernel/custom-metadata";
import { getPrinter, groupedPrinters } from "@/lib/printers/catalog";

function slugifyProject(name: string): string {
  return name.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "") || "open3dbuilds-model";
}

export function ExportMenu({
  compact = false,
  onlyPartIds,
  buttonLabel = "Download",
  openSignal = 0,
}: {
  compact?: boolean;
  onlyPartIds?: string[];
  buttonLabel?: string;
  /** Incrementing this from a parent (e.g. Share) opens this dropdown. */
  openSignal?: number;
}) {
  const engineeringProject = useWorkbenchStore(s=>s.activeProjectId);
  const [snapshot, setSnapshot] = useState<Uint8Array>();
  const [open, setOpen] = useState(false);

  useEffect(() => {
    if (openSignal > 0) setOpen(true);
  }, [openSignal]);
  const projectTitle = useWorkbenchStore((s) => s.projectTitle);
  const assemblyId = useWorkbenchStore((s) => s.assemblyId);
  const customSpec = useWorkbenchStore((s) => s.customSpec);
  const params = useWorkbenchStore((s) => s.params);
  const parts = useWorkbenchStore((s) => s.parts);
  const instances = useWorkbenchStore((s) => s.instances);
  const unitSystem = useWorkbenchStore((s) => s.unitSystem);
  const printerId = useWorkbenchStore((s) => s.printerId);
  const selectedPrinter = useWorkbenchStore((s) => s.selectedPrinter);
  const printerBedMm = useWorkbenchStore((s) => s.printerBedMm);
  const printPlacements = useWorkbenchStore((s) => s.printPlacements);
  const overallBbox = useWorkbenchStore((s) => s.overallBbox);
  const totalMassGrams = useWorkbenchStore((s) => s.totalMassGrams);
  const showToast = useWorkbenchStore((s) => s.showToast);

  const processByPartId = new Map(parts.map((p) => [p.partId, p.process ?? "print"]));

  /**
   * Reference context geometry (a desk edge, a phone silhouette) is never part of a
   * deliverable, and bought hardware must not reach a slicer — so print formats carry only
   * the printed solids, while STEP keeps the hardware for downstream CAD assembly.
   */
  const instancesForExport = (fmt: "3mf" | "stl" | "shop_zip" | "step" | "template" | "kit") =>
    instances.filter((i) => {
      if (onlyPartIds && !onlyPartIds.includes(i.partId)) return false;
      const process = processByPartId.get(i.partId) ?? "print";
      if (process === "reference") return false;
      // The kit keeps hardware for its STEP and its 3D viewer, and filters it internally.
      if (process === "buy" && fmt !== "step" && fmt !== "kit") return false;
      return true;
    });

  const slug = slugifyProject(projectTitle);

  /**
   * The 1:1 template and the offline kit pull in the SVG projector, the viewer template and
   * `fflate`, so both are fetched on click rather than shipped with the workbench.
   */
  const handleLazyExport = async (fmt: "template" | "print_template" | "kit") => {
    setOpen(false);
    const exportInstances = instancesForExport(fmt === "kit" ? "kit" : "template");
    if (parts.length === 0 || exportInstances.length === 0) {
      showToast("No geometry ready to export yet.");
      return;
    }

    try {
      if (fmt === "kit") {
        const { buildOfflineKitZip } = await import("@/lib/kernel/exporters/export-kit");
        const customPlan =
          assemblyId === "custom" ? buildCustomBuildPlan(projectTitle, parts, exportInstances) : null;
        const buildSteps =
          assemblyId !== "custom" ? SHOWCASE_ASSEMBLIES[assemblyId].buildSteps : customPlan?.buildSteps;
        const bom = assemblyId !== "custom" ? SHOWCASE_ASSEMBLIES[assemblyId].bom : customPlan?.bom;
        const bytes = buildOfflineKitZip(parts, exportInstances, {
          projectTitle,
          printerName: selectedPrinter,
          bedSizeMm: printerBedMm,
          placements: printPlacements,
          excludeZones: getPrinter(printerId).exclude,
          buildSteps,
          bom,
          overallBbox,
          totalMassGrams,
        });
        downloadBinaryFile(bytes, `${slug}-kit.zip`, "application/zip");
        showToast(
          `Exported ${slug}-kit.zip (${(bytes.byteLength / 1024).toFixed(0)} KB · opens offline in a browser)`,
        );
        return;
      }

      const { buildOneToOneTemplateSvg, printOneToOneTemplate } = await import(
        "@/lib/kernel/exporters/export-template"
      );
      const svg = buildOneToOneTemplateSvg(parts, exportInstances, {
        projectTitle,
        printerName: selectedPrinter,
      });
      if (fmt === "print_template") {
        printOneToOneTemplate(svg, projectTitle);
        showToast("Opened the 1:1 template — print at 100% scale, no page fitting.");
      } else {
        downloadBinaryFile(new TextEncoder().encode(svg), `${slug}-template-1to1.svg`, "image/svg+xml");
        showToast(`Exported ${slug}-template-1to1.svg (true scale, 50 mm calibration square)`);
      }
    } catch (err) {
      showToast(`Export failed: ${err instanceof Error ? err.message : "unknown error"}`);
    }
  };

  const handleExport = (fmt: "3mf" | "stl" | "shop_zip" | "step", engineering: boolean | "local" = false) => {
    setOpen(false);
    if (useWorkbenchStore.getState().hasUnsavedDraft) {
      useWorkbenchStore.getState().commitUnsavedDraft("Auto-saved before export");
    }
    const exportInstances = instancesForExport(fmt);
    if (parts.length === 0 || exportInstances.length === 0) {
      showToast("No geometry ready to export yet.");
      return;
    }

    const partVolMap = new Map(parts.map((p) => [p.partId, p.volumeMm3]));
    const expectedVolumeMm3 = exportInstances.reduce(
      (acc, inst) => acc + (partVolMap.get(inst.partId) ?? 0),
      0,
    );

    try {
      if (fmt === "3mf") {
        const bytes = buildMultiSlicer3mf(projectTitle, parts, exportInstances, {
          bedSizeMm: printerBedMm,
          printerName: selectedPrinter,
          placements: printPlacements,
          excludeZones: getPrinter(printerId).exclude,
        });
        const check = verifyMultiSlicer3mf(bytes, expectedVolumeMm3, printerBedMm);
        downloadBinaryFile(bytes, `${slug}.3mf`, "application/vnd.ms-package.3dmanufacturing-3dmodel+xml");
        showToast(
          check.ok
            ? `Exported ${slug}.3mf (${(bytes.byteLength / 1024).toFixed(0)} KB · ${check.plateCount ?? 1} plate${(check.plateCount ?? 1) === 1 ? "" : "s"} · verified)`
            : `Exported ${slug}.3mf — ⚠︎ ${check.warning}`,
        );
      } else if (fmt === "stl") {
        const bytes = buildBinaryStl(parts, exportInstances, { units: unitSystem });
        const check = verifyBinaryStl(bytes, expectedVolumeMm3, unitSystem === "imperial" ? 25.4 : 1);
        downloadBinaryFile(bytes, `${slug}.stl`, "model/stl");
        showToast(
          check.ok
            ? `Exported ${slug}.stl (${(bytes.byteLength / 1024).toFixed(0)} KB · ${check.volumeCm3} cm³ verified)`
            : `Exported ${slug}.stl — ⚠︎ ${check.warning}`,
        );
      } else if (fmt === "shop_zip") {
        const bom =
          assemblyId !== "custom"
            ? SHOWCASE_ASSEMBLIES[assemblyId].bom
            : buildCustomBuildPlan(projectTitle, parts, exportInstances).bom;
        const bytes = buildShopStlZip(slug, parts, exportInstances, bom);
        downloadBinaryFile(bytes, `${slug}-for-shop.zip`, "application/zip");
        showToast(`Exported ${slug}-for-shop.zip (deduplicated flattened STLs + notes)`);
      } else if (fmt === "step") {
        const saveStep = (data: Uint8Array) => {
          if (engineering === "local") { const state = useWorkbenchStore.getState();
            if (!state.activeProjectId) void state.saveCurrentProjectToDb().catch(()=>showToast("Project save failed"));
            setSnapshot(data); return; }
          if (engineering) {
            downloadBinaryFile(zipSync({ "model.step": data }), `${slug}-engineering.zip`, "application/zip");
          } else {
            downloadBinaryFile(data, `${slug}.step`, "application/step");
          }
        };
        // For AI-authored parametric specs, attempt true analytic OpenCASCADE B-Rep STEP first
        // (exact CYLINDRICAL_SURFACE / CONICAL_SURFACE / PLANE solids), falling back cleanly to
        // watertight shared-edge faceted AP242 STEP for mesh-only or procedural assemblies.
        if (customSpec && !onlyPartIds) {
          showToast("Exporting analytic B-Rep STEP via OpenCASCADE…");
          void getCadKernelSupervisor()
            .exportAnalyticStep({ customSpec, params, expectedVolumeMm3 })
            .then((res) => {
              if (res.ok && res.bytes && res.bytes.byteLength > 0) {
                const check = verifyStepBytes(res.bytes);
                saveStep(res.bytes); if (engineering === "local") return;
                const warnNote = res.warnings?.length ? ` · ⚠︎ ${res.warnings[0]}` : "";
                showToast(
                  check.ok
                    ? `Exported ${slug}.step (OpenCASCADE B-Rep · ${(res.bytes.byteLength / 1024).toFixed(0)} KB · verified${warnNote})`
                    : `Exported ${slug}.step — ⚠︎ ${check.warning}`,
                );
              } else {
                const bytes = buildStepAp242(projectTitle, parts, exportInstances);
                const check = verifyStepBytes(bytes);
                saveStep(bytes); if (engineering === "local") return;
                showToast(
                  check.ok
                    ? `Exported ${slug}.step (AP242 watertight solid · ${(bytes.byteLength / 1024).toFixed(0)} KB · ${check.solidCount} solid${check.solidCount === 1 ? "" : "s"} verified)`
                    : `Exported ${slug}.step — ⚠︎ ${check.warning}`,
                );
              }
            });
          return;
        }
        const bytes = buildStepAp242(projectTitle, parts, exportInstances);
        const check = verifyStepBytes(bytes);
        saveStep(bytes); if (engineering === "local") return;
        showToast(
          check.ok
            ? `Exported ${slug}.step (AP242 faceted solid · ${(bytes.byteLength / 1024).toFixed(0)} KB · ${check.solidCount} solid${check.solidCount === 1 ? "" : "s"} verified)`
            : `Exported ${slug}.step — ⚠︎ ${check.warning}`,
        );
      }
    } catch (err) {
      showToast(`Export failed: ${err instanceof Error ? err.message : "unknown error"}`);
    }
  };

  return (
    <div className="relative">
      {snapshot && <EngineeringDialog onDraft={text=>useWorkbenchStore.getState().setComposerPrefill(text)} project={engineeringProject ?? undefined} step={snapshot} close={()=>setSnapshot(undefined)}/>}
      <button
        type="button"
        data-testid="export-menu-btn"
        onClick={() => setOpen((v) => !v)}
        className={`flex h-7 items-center gap-1 @[400px]:gap-1.5 rounded-lg bg-[#0b0b0b] px-2 @[400px]:px-2.5 text-[12px] @[400px]:text-[12.5px] font-medium text-white transition hover:bg-[#2a2a2a] ${
          compact ? "px-2" : ""
        }`}
      >
        <Download className="h-3.5 w-3.5" />
        <span>{buttonLabel}</span>
        <ChevronDown className="hidden @[380px]:block h-3 w-3 opacity-80" />
      </button>

      {open && (
        <>
          <div className="fixed inset-0 z-40" onClick={() => setOpen(false)} />
          <div
            data-testid="export-menu-dropdown"
            className="o3d-capsule absolute right-0 top-9 z-50 w-[248px] p-1.5 text-left"
          >
            <button
              type="button"
              onClick={() => handleExport("3mf")}
              className="flex w-full items-start gap-2.5 rounded-lg px-2.5 py-2 text-left transition hover:bg-black/5"
            >
              <Layers className="mt-0.5 h-4 w-4 shrink-0 text-[#257de0]" />
              <div>
                <div className="text-[13px] font-medium text-[#000000e6]">3MF</div>
                <div className="text-[11px] text-[#00000080]">
                  Best for Bambu, Orca, Prusa &amp; Cura
                </div>
              </div>
            </button>
            <button
              type="button"
              onClick={() => handleExport("stl")}
              className="flex w-full items-start gap-2.5 rounded-lg px-2.5 py-2 text-left transition hover:bg-black/5"
            >
              <Box className="mt-0.5 h-4 w-4 shrink-0 text-[#00000099]" />
              <div>
                <div className="text-[13px] font-medium text-[#000000e6]">STL</div>
                <div className="text-[11px] text-[#00000080]">
                  Single binary mesh ({unitSystem === "imperial" ? "inch" : "mm"})
                </div>
              </div>
            </button>
            <button
              type="button"
              onClick={() => handleExport("shop_zip")}
              className="flex w-full items-start gap-2.5 rounded-lg px-2.5 py-2 text-left transition hover:bg-black/5"
            >
              <FileArchive className="mt-0.5 h-4 w-4 shrink-0 text-[#00000099]" />
              <div>
                <div className="text-[13px] font-medium text-[#000000e6]">STL for a shop (ZIP)</div>
                <div className="text-[11px] text-[#00000080]">
                  Deduplicated flattened STL per part + BOM
                </div>
              </div>
            </button>
            <div className="my-1 border-t border-black/8" />
            <button
              type="button"
              onClick={() => handleExport("step")}
              className="flex w-full items-start gap-2.5 rounded-lg px-2.5 py-2 text-left transition hover:bg-black/5"
            >
              <FileCode2 className="mt-0.5 h-4 w-4 shrink-0 text-[#00000099]" />
              <div>
                <div className="text-[13px] font-medium text-[#000000e6]">
                  STEP {customSpec ? "(B-Rep / AP242)" : "(AP242 faceted)"}
                </div>
                <div className="text-[11px] text-[#00000080]">
                  {customSpec
                    ? "Analytic OpenCASCADE B-Rep solid for FreeCAD, Fusion, SolidWorks"
                    : "Watertight tessellated solid for FreeCAD, Fusion, SolidWorks"}
                </div>
              </div>
            </button>
            <div className="my-1 border-t border-black/8" />
            <button type="button" onClick={() => handleExport("step", "local")}
              className="w-full rounded-lg px-2.5 py-2 text-left text-[13px] hover:bg-black/5">
              Local build &amp; FEM
            </button>
            <button type="button" onClick={() => handleExport("step", true)}
              className="w-full rounded-lg px-2.5 py-2 text-left text-[13px] hover:bg-black/5">
              Engineering ZIP · CadQuery
              <span className="block text-[11px] text-black/60">Local build, FEM and verification via scripts/engineering.py</span>
            </button>
            <button
              type="button"
              data-testid="export-template-svg"
              onClick={() => void handleLazyExport("template")}
              className="flex w-full items-start gap-2.5 rounded-lg px-2.5 py-2 text-left transition hover:bg-black/5"
            >
              <Ruler className="mt-0.5 h-4 w-4 shrink-0 text-[#c4694b]" />
              <div>
                <div className="text-[13px] font-medium text-[#000000e6]">1:1 template (SVG)</div>
                <div className="text-[11px] text-[#00000080]">
                  True-scale outlines, hole crosshairs, 50 mm check square
                </div>
              </div>
            </button>
            <button
              type="button"
              data-testid="export-template-print"
              onClick={() => void handleLazyExport("print_template")}
              className="flex w-full items-start gap-2.5 rounded-lg px-2.5 py-2 text-left transition hover:bg-black/5"
            >
              <Printer className="mt-0.5 h-4 w-4 shrink-0 text-[#c4694b]" />
              <div>
                <div className="text-[13px] font-medium text-[#000000e6]">Print 1:1 template</div>
                <div className="text-[11px] text-[#00000080]">
                  Opens the print dialog at actual size
                </div>
              </div>
            </button>
            <button
              type="button"
              data-testid="export-kit-zip"
              onClick={() => void handleLazyExport("kit")}
              className="flex w-full items-start gap-2.5 rounded-lg px-2.5 py-2 text-left transition hover:bg-black/5"
            >
              <Package className="mt-0.5 h-4 w-4 shrink-0 text-[#2563eb]" />
              <div>
                <div className="text-[13px] font-medium text-[#000000e6]">Offline kit (ZIP)</div>
                <div className="text-[11px] text-[#00000080]">
                  STL + 3MF + STEP + template + a 3D viewer that opens offline
                </div>
              </div>
            </button>
          </div>
        </>
      )}
    </div>
  );
}

export function HowToPrintModal() {
  const open = useWorkbenchStore((s) => s.howToPrintModalOpen);
  const setOpen = useWorkbenchStore((s) => s.setHowToPrintModalOpen);
  const printerId = useWorkbenchStore((s) => s.printerId);
  const selectedPrinter = useWorkbenchStore((s) => s.selectedPrinter);
  const printerBedMm = useWorkbenchStore((s) => s.printerBedMm);
  const setPrinterById = useWorkbenchStore((s) => s.setPrinterById);
  const printColorMode = useWorkbenchStore((s) => s.printColorMode);
  const setPrintColorMode = useWorkbenchStore((s) => s.setPrintColorMode);
  const overallBbox = useWorkbenchStore((s) => s.overallBbox);
  const printPlacements = useWorkbenchStore((s) => s.printPlacements);
  const parts = useWorkbenchStore((s) => s.parts);
  const instances = useWorkbenchStore((s) => s.instances);
  const projectTitle = useWorkbenchStore((s) => s.projectTitle);
  const showToast = useWorkbenchStore((s) => s.showToast);

  if (!open) return null;

  const profile = getPrinter(printerId);
  const maxPartSpan = Math.max(
    overallBbox[3] - overallBbox[0],
    overallBbox[4] - overallBbox[1],
  );
  const exceedsBed = maxPartSpan > Math.min(printerBedMm[0], printerBedMm[1]);

  const handleQuick3mf = () => {
    const slug = slugifyProject(projectTitle);
    const bytes = buildMultiSlicer3mf(projectTitle, parts, instances, {
      bedSizeMm: printerBedMm,
      printerName: selectedPrinter,
      placements: printPlacements,
      excludeZones: profile.exclude,
    });
    downloadBinaryFile(bytes, `${slug}.3mf`, "application/vnd.ms-package.3dmanufacturing-3dmodel+xml");
    showToast(`Downloaded ${slug}.3mf configured for ${selectedPrinter}`);
  };

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/40 p-4">
      <div className="o3d-drawer relative w-full max-w-[420px] p-5">
        <div className="flex items-center justify-between">
          <div className="flex items-center gap-2">
            <Printer className="h-4 w-4 text-[#257de0]" />
            <h2 className="text-[15px] font-semibold text-[#000000e6]">How to print</h2>
          </div>
          <button
            type="button"
            onClick={() => setOpen(false)}
            className="flex h-7 w-7 items-center justify-center rounded-lg text-[#00000080] hover:bg-black/5"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        <div className="mt-4 grid grid-cols-2 gap-3">
          <div>
            <label className="mb-1 block text-[11.5px] font-medium text-[#00000099]">Printer</label>
            <select
              data-testid="how-to-print-printer-select"
              value={printerId}
              onChange={(e) => setPrinterById(e.target.value)}
              className="h-8 w-full rounded-lg border border-black/15 bg-white px-2 text-[12.5px]"
            >
              {groupedPrinters().map((group) => (
                <optgroup key={group.brand} label={group.brand}>
                  {group.printers.map((pr) => (
                    <option key={pr.id} value={pr.id}>
                      {pr.model} · {pr.bed[0]}×{pr.bed[1]}×{pr.bed[2]} mm
                    </option>
                  ))}
                </optgroup>
              ))}
            </select>
          </div>
          <div>
            <label className="mb-1 block text-[11.5px] font-medium text-[#00000099]">Colors</label>
            <select
              value={printColorMode}
              onChange={(e) => setPrintColorMode(e.target.value as "single" | "per_plate" | "ams")}
              className="h-8 w-full rounded-lg border border-black/15 bg-white px-2 text-[12.5px]"
            >
              <option value="single">All one color</option>
              <option value="per_plate">One color per plate</option>
              <option value="ams">Multi-color AMS / MMU</option>
            </select>
          </div>
        </div>

        {exceedsBed && (
          <div className="mt-3 rounded-lg border border-amber-300 bg-amber-50 px-3 py-2 text-[12px] text-amber-900">
            Heads up: largest assembly span ({maxPartSpan.toFixed(0)} mm) is close to {selectedPrinter} bed (
            {printerBedMm[0]}×{printerBedMm[1]} mm). Parts will be packed across plates automatically.
          </div>
        )}

        <ol className="mt-4 space-y-2.5 text-[13px] text-[#000000cc]">
          <li className="flex gap-2.5">
            <span className="flex h-5 w-5 shrink-0 items-center justify-center rounded-full bg-black/8 text-[11px] font-semibold">
              1
            </span>
            <span>
              Download the pre-configured{" "}
              <button
                type="button"
                onClick={handleQuick3mf}
                className="font-semibold text-[#257de0] underline decoration-[#257de0]/40 underline-offset-2 hover:text-[#1757ac]"
              >
                Download 3MF
              </button>{" "}
              package (includes per-part wall loops, infill %, and bed layout).
            </span>
          </li>
          <li className="flex gap-2.5">
            <span className="flex h-5 w-5 shrink-0 items-center justify-center rounded-full bg-black/8 text-[11px] font-semibold">
              2
            </span>
            <span>
              Open in <strong>{profile.slicer}</strong> and confirm 0.20 mm standard PLA profile (0.4 mm nozzle).
            </span>
          </li>
          <li className="flex gap-2.5">
            <span className="flex h-5 w-5 shrink-0 items-center justify-center rounded-full bg-black/8 text-[11px] font-semibold">
              3
            </span>
            <span>
              Print structural pins at 100% infill and weighted base parts at 50% infill as encoded in the 3MF.
            </span>
          </li>
          <li className="flex gap-2.5">
            <span className="flex h-5 w-5 shrink-0 items-center justify-center rounded-full bg-black/8 text-[11px] font-semibold">
              4
            </span>
            <span>Let the textured PEI plate cool before flexing parts off, then follow the Build it steps.</span>
          </li>
        </ol>

        <div className="mt-5 flex items-center justify-end gap-2">
          <button
            type="button"
            onClick={() => setOpen(false)}
            className="h-8 rounded-lg bg-[#0b0b0b] px-4 text-[13px] font-medium text-white hover:bg-[#2a2a2a]"
          >
            Done
          </button>
        </div>
      </div>
    </div>
  );
}
