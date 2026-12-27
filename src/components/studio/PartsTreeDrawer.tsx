"use client";

// Spec 05 §3B: Right-hand 288px Parts Feature Tree & Live Parametric Sliders Drawer

import React, { useState } from "react";
import {
  AlertTriangle,
  CheckCircle2,
  ChevronDown,
  ChevronRight,
  Eye,
  EyeOff,
  Focus,
  ShieldCheck,
  Sliders,
  X,
} from "lucide-react";
import { useWorkbenchStore } from "@/stores/useWorkbenchStore";
import { getPrinter } from "@/lib/printers/catalog";
import { FILAMENT_CATALOG } from "@/lib/filaments/catalog";
import type { EngineeringCheck } from "@/workers/protocol";

export function PartsTreeDrawer() {
  const mode = useWorkbenchStore((s) => s.mode);
  const open = useWorkbenchStore((s) => s.partsDrawerOpen);
  const setOpen = useWorkbenchStore((s) => s.setPartsDrawerOpen);
  const parts = useWorkbenchStore((s) => s.parts);
  const instances = useWorkbenchStore((s) => s.instances);
  const hiddenBodies = useWorkbenchStore((s) => s.hiddenBodies);
  const isolatedBodyId = useWorkbenchStore((s) => s.isolatedBodyId);
  const selectedBodyId = useWorkbenchStore((s) => s.selectedBodyId);
  const setSelectedBody = useWorkbenchStore((s) => s.setSelectedBody);
  const setHoveredBody = useWorkbenchStore((s) => s.setHoveredBody);
  const toggleBodyHidden = useWorkbenchStore((s) => s.toggleBodyHidden);
  const showAllBodies = useWorkbenchStore((s) => s.showAllBodies);
  const isolateBody = useWorkbenchStore((s) => s.isolateBody);
  const toggleFeatureSuppressed = useWorkbenchStore((s) => s.toggleFeatureSuppressed);
  const paramDefs = useWorkbenchStore((s) => s.paramDefs);
  const params = useWorkbenchStore((s) => s.params);
  const setParam = useWorkbenchStore((s) => s.setParam);
  const totalMassGrams = useWorkbenchStore((s) => s.totalMassGrams);
  const overallBbox = useWorkbenchStore((s) => s.overallBbox);
  const unitSystem = useWorkbenchStore((s) => s.unitSystem);
  const setUnitSystem = useWorkbenchStore((s) => s.setUnitSystem);
  const buildElapsedMs = useWorkbenchStore((s) => s.buildElapsedMs);
  const wasmStatus = useWorkbenchStore((s) => s.wasmStatus);
  const limitGuard = useWorkbenchStore((s) => s.limitGuard);
  const clampSafeBounds = useWorkbenchStore((s) => s.clampSafeBounds);
  const showReferenceParts = useWorkbenchStore((s) => s.showReferenceParts);
  const setShowReferenceParts = useWorkbenchStore((s) => s.setShowReferenceParts);
  const overlapHits = useWorkbenchStore((s) => s.overlapHits);
  const showInterferenceOverlay = useWorkbenchStore((s) => s.showInterferenceOverlay);
  const setShowInterferenceOverlay = useWorkbenchStore((s) => s.setShowInterferenceOverlay);
  const printerId = useWorkbenchStore((s) => s.printerId);
  const customSpec = useWorkbenchStore((s) => s.customSpec);
  const customJointValues = useWorkbenchStore((s) => s.customJointValues);
  const setCustomJointValue = useWorkbenchStore((s) => s.setCustomJointValue);
  const resetCustomJoints = useWorkbenchStore((s) => s.resetCustomJoints);
  const setPartFilament = useWorkbenchStore((s) => s.setPartFilament);

  const [expandedPart, setExpandedPart] = useState<string | null>(null);
  const [sectionTab, setSectionTab] = useState<"tree" | "params">("tree");
  const [checksExpanded, setChecksExpanded] = useState(false);

  if (!open || mode !== "editor") return null;

  const partMap = new Map(parts.map((p) => [p.partId, p]));
  const printer = getPrinter(printerId);
  const hasReferenceParts = parts.some((p) => p.process === "reference");
  const printedInstanceCount = instances.filter((i) => (partMap.get(i.partId)?.process ?? "print") === "print").length;
  const extraInstanceCount = instances.length - printedInstanceCount;

  /**
   * Every declarative check for the assembly, plus one live printer-bed rule per printed
   * part. Bed fit cannot live in the kernel — it depends on which printer is selected — so
   * it is evaluated here, against the same published build volume Build it nests onto.
   */
  const engineeringChecks: Array<{ partName: string; checks: EngineeringCheck[] }> = instances
    .filter((inst, i, all) => all.findIndex((o) => o.partId === inst.partId) === i)
    .flatMap((inst) => {
      const part = partMap.get(inst.partId);
      if (!part) return [];
      const base = part.checks ?? [];
      if ((part.process ?? "print") !== "print") return [{ partName: inst.name, checks: base }];
      const spanX = part.bbox[3] - part.bbox[0];
      const spanY = part.bbox[4] - part.bbox[1];
      const spanZ = part.bbox[5] - part.bbox[2];
      // Lay-flat nesting is free to swap X and Y, so the fit test is the larger footprint
      // axis against the larger bed axis.
      const sorted = [spanX, spanY].sort((a, b) => b - a);
      const bedSorted = [printer.bed[0], printer.bed[1]].sort((a, b) => b - a);
      const fits = sorted[0] <= bedSorted[0] - 28 && sorted[1] <= bedSorted[1] - 28 && spanZ <= printer.bed[2];
      return [
        {
          partName: inst.name,
          checks: [
            ...base,
            {
              id: `${part.partId}:bed_fit`,
              label: "Printer bed fit",
              value: Number(sorted[0].toFixed(1)),
              max: bedSorted[0] - 28,
              unit: "mm" as const,
              ok: fits,
              note: `${printer.brand} ${printer.model} · ${printer.bed.join(" × ")} mm`,
            },
          ],
        },
      ];
    });

  const failedChecks = engineeringChecks.flatMap((g) => g.checks.filter((c) => !c.ok));
  const totalChecks = engineeringChecks.reduce((acc, g) => acc + g.checks.length, 0);
  const limitRisks = limitGuard.results.filter((r) => !r.minOk || !r.maxOk);

  const dx = overallBbox[3] - overallBbox[0];
  const dy = overallBbox[4] - overallBbox[1];
  const dz = overallBbox[5] - overallBbox[2];
  const anyHidden = Object.values(hiddenBodies).some(Boolean);

  const fmtDim = (mm: number) =>
    unitSystem === "imperial" ? `${(mm / 25.4).toFixed(2)}"` : `${mm.toFixed(1)}`;
  const fmtMass = (g: number) =>
    unitSystem === "imperial" ? `${(g * 0.035274).toFixed(1)} oz` : `${g.toFixed(1)} g`;

  return (
    <aside
      data-testid="parts-drawer"
      className="o3d-drawer pointer-events-auto absolute right-2 sm:right-3 top-14 z-20 flex max-h-[calc(100%-148px)] md:max-h-[calc(100%-122px)] w-[min(296px,calc(100%-16px))] flex-col overflow-hidden"
    >
      {/* Header */}
      <div className="flex items-center justify-between border-b border-black/8 px-3 py-2">
        <div className="flex items-center gap-1 rounded-md bg-black/[0.05] p-0.5 text-[12px]">
          <button
            type="button"
            onClick={() => setSectionTab("tree")}
            className={`rounded px-2 py-0.5 font-medium ${
              sectionTab === "tree" ? "bg-white text-[#000000e6] shadow-xs" : "text-[#00000088]"
            }`}
            title={
              extraInstanceCount > 0
                ? `${printedInstanceCount} printed + ${extraInstanceCount} hardware/reference`
                : `${printedInstanceCount} printed parts`
            }
          >
            Parts ({printedInstanceCount}
            {extraInstanceCount > 0 ? `+${extraInstanceCount}` : ""})
          </button>
          <button
            type="button"
            data-testid="params-tab-btn"
            onClick={() => setSectionTab("params")}
            className={`flex items-center gap-1 rounded px-2 py-0.5 font-medium ${
              sectionTab === "params" ? "bg-white text-[#000000e6] shadow-xs" : "text-[#00000088]"
            }`}
          >
            <Sliders className="h-3 w-3" />
            <span>Params ({paramDefs.length})</span>
          </button>
        </div>
        <button
          type="button"
          onClick={() => setOpen(false)}
          className="flex h-6 w-6 items-center justify-center rounded-md text-[#00000077] hover:bg-black/5"
        >
          <X className="h-3.5 w-3.5" />
        </button>
      </div>

      {/* Scrollable Content */}
      <div className="flex-1 overflow-y-auto px-2 py-2">
        {sectionTab === "tree" ? (
          <div className="space-y-1">
            {/* Interference status (3D red markers collapsed by default; click to inspect) & Show/Hide Reference */}
            <div className="mb-1.5 flex items-center justify-between gap-1.5">
              {overlapHits.length === 0 ? (
                <span
                  data-testid="overlap-status-badge"
                  className="inline-flex items-center gap-1 rounded-full bg-[#e6f6ee] px-2 py-0.5 text-[10.5px] font-semibold text-[#0b6b45]"
                >
                  <CheckCircle2 className="h-3 w-3" />
                  0 Overlaps
                </span>
              ) : (
                <button
                  type="button"
                  data-testid="overlap-status-badge"
                  onClick={() => setShowInterferenceOverlay(!showInterferenceOverlay)}
                  className={`inline-flex items-center gap-1 rounded-full border px-2 py-0.5 text-[10.5px] font-semibold transition ${
                    showInterferenceOverlay
                      ? "border-[#dc2626]/40 bg-[#dc2626] text-white"
                      : "border-[#dc2626]/25 bg-[#fdeaea] text-[#b3261e] hover:bg-[#fbd5d5]"
                  }`}
                  title="Click to show or hide 3D interference regions in the viewport"
                >
                  <AlertTriangle className="h-3 w-3" />
                  <span>
                    {overlapHits.length} Overlap{overlapHits.length === 1 ? "" : "s"} ·{" "}
                    {showInterferenceOverlay ? "Hide" : "Inspect"}
                  </span>
                </button>
              )}
              {hasReferenceParts && (
                <button
                  type="button"
                  data-testid="toggle-reference-btn"
                  onClick={() => setShowReferenceParts(!showReferenceParts)}
                  className={`inline-flex items-center gap-1 rounded-full border px-2 py-0.5 text-[10.5px] font-medium transition ${
                    showReferenceParts
                      ? "border-[#2563eb]/35 bg-[#e7f2fc] text-[#1757ac]"
                      : "border-black/12 text-[#00000088] hover:bg-black/[0.04]"
                  }`}
                  title="Show or hide translucent reference context geometry"
                >
                  {showReferenceParts ? <Eye className="h-3 w-3" /> : <EyeOff className="h-3 w-3" />}
                  {showReferenceParts ? "Hide Reference" : "Show Reference"}
                </button>
              )}
            </div>

            {customSpec?.joints && customSpec.joints.length > 0 && (
              <div className="mt-2 rounded-lg border border-black/10 bg-[#faf9f5] p-2">
                <div className="mb-1.5 flex items-center justify-between">
                  <span className="text-[11px] font-semibold text-[#000000cc]">Articulated Joints</span>
                  <button
                    type="button"
                    onClick={resetCustomJoints}
                    className="text-[10.5px] font-medium text-[#257de0] hover:underline"
                  >
                    Reset
                  </button>
                </div>
                <div className="space-y-2">
                  {customSpec.joints.map((joint) => {
                    const val = customJointValues[joint.id] ?? joint.defaultVal;
                    return (
                      <div key={joint.id}>
                        <div className="flex items-center justify-between text-[11px]">
                          <span className="font-medium text-[#000000cc]">{joint.label}</span>
                          <span className="font-mono-num text-[#257de0]">
                            {val.toFixed(joint.unit === "deg" ? 0 : 1)} {joint.unit}
                          </span>
                        </div>
                        <input
                          type="range"
                          min={joint.minVal}
                          max={joint.maxVal}
                          step={joint.unit === "deg" ? 1 : 0.5}
                          value={val}
                          onChange={(e) => setCustomJointValue(joint.id, Number(e.target.value))}
                          className="mt-0.5 w-full accent-[#257de0]"
                        />
                      </div>
                    );
                  })}
                </div>
              </div>
            )}

            {anyHidden && (
              <div className="mb-1.5 flex items-center justify-between rounded-lg bg-[#e7f2fc] px-2.5 py-1.5 text-[11.5px] text-[#1757ac]">
                <span>{isolatedBodyId ? "Isolated 1 part" : "Some parts hidden"}</span>
                <button
                  type="button"
                  onClick={showAllBodies}
                  className="font-semibold underline hover:text-[#257de0]"
                >
                  Show all
                </button>
              </div>
            )}

            {instances.map((inst) => {
              const part = partMap.get(inst.partId);
              const process = part?.process ?? "print";
              const isHidden = Boolean(hiddenBodies[inst.bodyId]);
              const isExpanded = expandedPart === inst.bodyId;
              const isSelected = selectedBodyId === inst.bodyId;

              return (
                <div
                  key={inst.bodyId}
                  className={`rounded-lg border transition ${
                    isSelected
                      ? "border-[#257de0]/40 bg-[#e7f2fc]/60"
                      : "border-transparent hover:bg-black/[0.03]"
                  }`}
                >
                  <div
                    className="flex items-center gap-1.5 px-1.5 py-1.5"
                    onMouseEnter={() => setHoveredBody(inst.bodyId)}
                    onMouseLeave={() => setHoveredBody(null)}
                  >
                    <button
                      type="button"
                      onClick={() => setExpandedPart(isExpanded ? null : inst.bodyId)}
                      className="flex h-5 w-5 items-center justify-center rounded text-[#00000066] hover:bg-black/6"
                    >
                      {isExpanded ? (
                        <ChevronDown className="h-3.5 w-3.5" />
                      ) : (
                        <ChevronRight className="h-3.5 w-3.5" />
                      )}
                    </button>

                    <span
                      className="h-3 w-3 shrink-0 rounded-[3px] border border-black/15"
                      style={{ backgroundColor: inst.colorHex }}
                    />

                    <button
                      type="button"
                      onClick={() => setSelectedBody(isSelected ? null : inst.bodyId)}
                      className={`min-w-0 flex-1 text-left ${isHidden ? "opacity-45 line-through" : ""}`}
                    >
                      <div className="flex items-center gap-1.5">
                        <span className="truncate text-[12.5px] font-medium text-[#000000e6]">
                          {inst.name}
                        </span>
                        {process === "buy" && (
                          <span
                            data-testid="hardware-badge"
                            className="shrink-0 rounded-full bg-[#eef2f7] px-1.5 py-[1px] text-[9.5px] font-semibold uppercase tracking-wide text-[#44566c]"
                          >
                            Hardware
                          </span>
                        )}
                        {process === "reference" && (
                          <span
                            data-testid="reference-badge"
                            className="shrink-0 rounded-full bg-[#eaf1f8] px-1.5 py-[1px] text-[9.5px] font-semibold uppercase tracking-wide text-[#2f6ca8]"
                          >
                            Reference
                          </span>
                        )}
                      </div>
                      <div className="truncate text-[10.5px] text-[#00000077]">
                        {process === "print"
                          ? `${inst.materialLabel} · ${part ? fmtMass(part.massGrams) : ""}`
                          : inst.materialLabel}
                      </div>
                    </button>

                    <button
                      type="button"
                      onClick={() => isolateBody(inst.bodyId)}
                      className={`flex h-6 w-6 items-center justify-center rounded text-[#00000066] hover:bg-black/6 ${
                        isolatedBodyId === inst.bodyId ? "bg-[#e7f2fc] text-[#257de0]" : ""
                      }`}
                      title="Isolate part (I)"
                    >
                      <Focus className="h-3.5 w-3.5" />
                    </button>

                    <button
                      type="button"
                      onClick={() => toggleBodyHidden(inst.bodyId)}
                      className="flex h-6 w-6 items-center justify-center rounded text-[#00000066] hover:bg-black/6"
                      title={isHidden ? "Show part" : "Hide part (H)"}
                    >
                      {isHidden ? <EyeOff className="h-3.5 w-3.5" /> : <Eye className="h-3.5 w-3.5" />}
                    </button>
                  </div>

                  {/* Parametric Feature Tree + SpoolmanDB Filament Swatch Picker */}
                  {isExpanded && part && (
                    <div className="mb-1.5 ml-6 mr-2 space-y-1 border-l border-black/10 pl-2">
                      {process === "print" && (
                        <div className="rounded-md bg-[#faf9f5] px-1.5 py-1.5">
                          <div className="mb-1 flex items-center justify-between text-[10px] font-semibold uppercase tracking-wider text-[#00000077]">
                            <span>Filament Swatch</span>
                            <span className="truncate font-normal normal-case">{inst.materialLabel}</span>
                          </div>
                          <div className="flex flex-wrap gap-1">
                            {FILAMENT_CATALOG.slice(0, 12).map((fil) => (
                              <button
                                key={fil.id}
                                type="button"
                                onClick={() => setPartFilament(part.partId, fil.id)}
                                title={`${fil.brand} ${fil.name} (${fil.materialTag} · ${fil.nozzleTempC}°C)`}
                                className={`h-4 w-4 rounded-full border transition hover:scale-110 ${
                                  inst.colorHex.toLowerCase() === fil.colorHex.toLowerCase()
                                    ? "border-[#0b0b0b] ring-2 ring-[#257de0]/50"
                                    : "border-black/20"
                                }`}
                                style={{ backgroundColor: fil.colorHex }}
                              />
                            ))}
                          </div>
                        </div>
                      )}
                      {part.features.map((feat) => (
                        <div
                          key={feat.id}
                          className="flex items-center justify-between gap-1.5 rounded px-1.5 py-1 text-[11.5px] hover:bg-black/[0.04]"
                        >
                          <div className={`min-w-0 flex-1 ${feat.suppressed ? "opacity-45 line-through" : ""}`}>
                            <span className="mr-1.5 font-mono-num text-[10px] text-[#00000055]">
                              {feat.index}
                            </span>
                            <span className="font-medium text-[#000000dd]">{feat.name}</span>
                            <span className="ml-1.5 rounded bg-black/[0.05] px-1 py-0.2 text-[10px] text-[#00000077]">
                              {feat.op}
                            </span>
                            <div className="pl-4 text-[10.5px] text-[#00000066] font-mono-num">
                              {feat.summary}
                            </div>
                          </div>
                          <button
                            type="button"
                            onClick={() => toggleFeatureSuppressed(feat.id)}
                            className="shrink-0 rounded px-1.5 py-0.5 text-[10px] font-medium text-[#00000088] hover:bg-black/8"
                            title={feat.suppressed ? "Unsuppress feature" : "Suppress feature (//off)"}
                          >
                            {feat.suppressed ? "Off" : "On"}
                          </button>
                        </div>
                      ))}
                    </div>
                  )}
                </div>
              );
            })}

            {/* Formal Engineering Checks summary */}
            {totalChecks > 0 && (
              <div
                data-testid="engineering-checks"
                className="mt-2 rounded-xl border border-black/8 bg-[#faf9f5]"
              >
                <button
                  type="button"
                  data-testid="engineering-checks-toggle"
                  onClick={() => setChecksExpanded((v) => !v)}
                  className="flex w-full items-center justify-between px-2.5 py-2 text-[12px] font-semibold text-[#000000e6]"
                >
                  <span className="flex items-center gap-1.5">
                    <ShieldCheck
                      className={`h-3.5 w-3.5 ${failedChecks.length === 0 ? "text-[#0f9960]" : "text-[#d08700]"}`}
                    />
                    Engineering Checks
                  </span>
                  <span className="flex items-center gap-1.5">
                    <span
                      className={`rounded-full px-1.5 py-[1px] text-[10px] font-semibold font-mono-num ${
                        failedChecks.length === 0
                          ? "bg-[#e6f6ee] text-[#0b6b45]"
                          : "bg-[#fff4e0] text-[#8a5a00]"
                      }`}
                    >
                      {totalChecks - failedChecks.length}/{totalChecks}
                    </span>
                    <ChevronDown
                      className={`h-3.5 w-3.5 text-[#00000066] transition ${checksExpanded ? "rotate-180" : ""}`}
                    />
                  </span>
                </button>
                {checksExpanded && (
                  <div className="space-y-2 border-t border-black/6 px-2.5 py-2">
                    {engineeringChecks.map((group) => (
                      <div key={group.partName}>
                        <div className="text-[10.5px] font-semibold uppercase tracking-wide text-[#00000077]">
                          {group.partName}
                        </div>
                        <div className="mt-0.5 space-y-0.5">
                          {group.checks.map((c) => (
                            <div
                              key={c.id}
                              className="flex items-start justify-between gap-2 text-[11px]"
                              title={c.note}
                            >
                              <span className="flex min-w-0 items-center gap-1 text-[#000000bb]">
                                {c.ok ? (
                                  <CheckCircle2 className="h-3 w-3 shrink-0 text-[#0f9960]" />
                                ) : (
                                  <AlertTriangle className="h-3 w-3 shrink-0 text-[#d08700]" />
                                )}
                                <span className="truncate">{c.label}</span>
                              </span>
                              <span
                                className={`shrink-0 font-mono-num ${c.ok ? "text-[#000000aa]" : "font-semibold text-[#b3261e]"}`}
                              >
                                {c.value} {c.unit === "count" ? "" : c.unit}
                                {c.min !== undefined ? ` (≥ ${c.min})` : c.max !== undefined ? ` (≤ ${c.max})` : ""}
                              </span>
                            </div>
                          ))}
                        </div>
                      </div>
                    ))}
                  </div>
                )}
              </div>
            )}
          </div>
        ) : (
          <div className="space-y-3 px-1.5 py-1">
            {/* Limit Guard: background parameter boundary fuzzing + live interference check */}
            {overlapHits.length > 0 ? (
              <div
                data-testid="limit-guard-chip"
                className="flex items-center justify-between gap-2 rounded-lg bg-[#fdeaea] px-2.5 py-1.5 text-[11.5px] text-[#b3261e]"
                title="Current parameter combination causes colliding parts even if individual slider bounds build."
              >
                <span className="flex items-center gap-1.5 font-semibold">
                  <AlertTriangle className="h-3.5 w-3.5 shrink-0" />
                  {overlapHits.length} Part Overlap{overlapHits.length === 1 ? "" : "s"}
                </span>
                <button
                  type="button"
                  onClick={() => setShowInterferenceOverlay(!showInterferenceOverlay)}
                  className="shrink-0 rounded-md bg-[#b3261e]/12 px-2 py-0.5 text-[10.5px] font-semibold text-[#b3261e] hover:bg-[#b3261e]/20"
                >
                  {showInterferenceOverlay ? "Hide 3D" : "Show 3D"}
                </button>
              </div>
            ) : (
              limitGuard.status !== "idle" && (
                <div
                  data-testid="limit-guard-chip"
                  className={`flex items-center justify-between gap-2 rounded-lg px-2.5 py-1.5 text-[11.5px] ${
                    limitGuard.status === "running"
                      ? "bg-black/[0.04] text-[#00000099]"
                      : limitRisks.length === 0
                        ? "bg-[#e6f6ee] text-[#0b6b45]"
                        : "bg-[#fff4e0] text-[#8a5a00]"
                  }`}
                >
                  <span className="flex items-center gap-1.5 font-semibold">
                    {limitGuard.status === "running" ? (
                      <>
                        <span className="h-1.5 w-1.5 animate-pulse rounded-full bg-[#00000066]" />
                        Verifying slider limits…
                      </>
                    ) : limitRisks.length === 0 ? (
                      <>
                        <ShieldCheck className="h-3.5 w-3.5" />
                        Limits Verified {limitGuard.passedCount}/{limitGuard.testedCount}
                      </>
                    ) : (
                      <>
                        <AlertTriangle className="h-3.5 w-3.5" />
                        {limitRisks.length} Limit Risk{limitRisks.length === 1 ? "" : "s"}
                      </>
                    )}
                  </span>
                  {limitGuard.status === "done" && limitRisks.length > 0 && (
                    <button
                      type="button"
                      data-testid="clamp-safe-bounds-btn"
                      onClick={clampSafeBounds}
                      className="shrink-0 rounded-md bg-[#0b0b0b] px-2 py-0.5 text-[11px] font-medium text-white hover:bg-[#2a2a2a]"
                      title={limitRisks.map((r) => `${r.label}: ${r.error ?? "bound failed"}`).join(" · ")}
                    >
                      Clamp Safe Bounds
                    </button>
                  )}
                </div>
              )
            )}

            {paramDefs.map((def) => {
              const val = params[def.key] ?? def.value;
              const formatted =
                def.unit === "mm"
                  ? unitSystem === "imperial"
                    ? `${(val / 25.4).toFixed(2)} in`
                    : `${val} mm`
                  : def.unit === "deg"
                    ? `${val}°`
                    : def.unit === "ratio"
                      ? `${Math.round(val * 100)}%`
                      : String(val);
              return (
                <div key={def.key}>
                  <div className="mb-1 flex items-center justify-between text-[12px]">
                    <span className="font-medium text-[#000000dd]">{def.label}</span>
                    <span className="font-mono-num font-semibold text-[#257de0]">{formatted}</span>
                  </div>
                  <input
                    type="range"
                    min={def.min}
                    max={def.max}
                    step={def.step}
                    value={val}
                    onChange={(e) => setParam(def.key, Number(e.target.value))}
                    className="w-full accent-[#257de0]"
                  />
                  <div className="flex justify-between text-[10px] text-[#00000066] font-mono-num">
                    <span>{def.min}</span>
                    <span>{def.max}</span>
                  </div>
                </div>
              );
            })}
          </div>
        )}
      </div>

      {/* Bottom Engineering Telemetry Footer */}
      <div className="border-t border-black/8 bg-[#fafafa] px-3 py-2 text-[11.5px]">
        <div className="flex items-center justify-between text-[#000000aa]">
          <span>Printed weight</span>
          <span className="font-mono-num font-semibold text-[#000000e6]">{fmtMass(totalMassGrams)}</span>
        </div>
        <div className="mt-1 flex items-center justify-between text-[#000000aa]">
          <span>Overall size</span>
          <span className="font-mono-num text-[#000000dd]">
            {fmtDim(dx)} × {fmtDim(dy)} × {fmtDim(dz)} {unitSystem === "imperial" ? "" : "mm"}
          </span>
        </div>
        <div className="mt-1.5 flex items-center justify-between border-t border-black/6 pt-1.5">
          <span className="text-[10.5px] text-[#00000066] font-mono-num">
            {wasmStatus.manifoldReady ? "Manifold WASM" : "Hybrid"} · {buildElapsedMs} ms
          </span>
          <select
            value={unitSystem}
            onChange={(e) => setUnitSystem(e.target.value as "metric" | "imperial")}
            className="rounded border border-black/12 bg-white px-1.5 py-0.5 text-[11px] font-medium"
          >
            <option value="metric">Metric (mm)</option>
            <option value="imperial">Imperial (in)</option>
          </select>
        </div>
      </div>
    </aside>
  );
}
