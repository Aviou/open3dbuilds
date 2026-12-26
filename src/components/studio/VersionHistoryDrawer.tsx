"use client";

// Spec 03 §3.2 & Spec 05 §3A: Version History & Semantic Parameter Diff Drawer
// Shows v1..vN snapshots, parameter/geometry deltas, and "Only reprint changed parts" export.

import React, { useMemo } from "react";
import { CheckCircle2, GitCompare, History, RotateCcw, X } from "lucide-react";
import { useWorkbenchStore } from "@/stores/useWorkbenchStore";
import { computeSemanticVersionDiff } from "@/lib/vfs/project-store";
import { ExportMenu } from "./ExportMenu";

export function VersionHistoryDrawer() {
  const open = useWorkbenchStore((s) => s.versionsDrawerOpen);
  const setOpen = useWorkbenchStore((s) => s.setVersionsDrawerOpen);
  const versions = useWorkbenchStore((s) => s.versions);
  const activeVersion = useWorkbenchStore((s) => s.activeVersion);
  const comparingVersion = useWorkbenchStore((s) => s.comparingVersion);
  const setComparingVersion = useWorkbenchStore((s) => s.setComparingVersion);
  const restoreVersion = useWorkbenchStore((s) => s.restoreVersion);
  const paramDefs = useWorkbenchStore((s) => s.paramDefs);
  const unitSystem = useWorkbenchStore((s) => s.unitSystem);
  const setSelectedBody = useWorkbenchStore((s) => s.setSelectedBody);
  const showToast = useWorkbenchStore((s) => s.showToast);

  const currentSnap = versions.find((v) => v.version === activeVersion) ?? versions[versions.length - 1];
  const compareTarget =
    comparingVersion !== null
      ? versions.find((v) => v.version === comparingVersion)
      : versions.length >= 2
        ? versions[versions.length - 2]
        : null;

  const diff = useMemo(() => {
    if (!currentSnap || !compareTarget || currentSnap.version === compareTarget.version) return null;
    const [earlier, later] =
      compareTarget.version < currentSnap.version
        ? [compareTarget, currentSnap]
        : [currentSnap, compareTarget];
    return computeSemanticVersionDiff(earlier, later, paramDefs, unitSystem);
  }, [currentSnap, compareTarget, paramDefs, unitSystem]);

  if (!open) return null;

  return (
    <aside
      data-testid="versions-drawer"
      className="o3d-drawer pointer-events-auto absolute right-2 sm:right-3 top-14 z-20 flex max-h-[calc(100%-148px)] md:max-h-[calc(100%-122px)] w-[min(308px,calc(100%-16px))] flex-col overflow-hidden"
    >
      <div className="flex items-center justify-between border-b border-black/8 px-3 py-2.5">
        <div className="flex items-center gap-2">
          <History className="h-4 w-4 text-[#257de0]" />
          <h3 className="text-[13.5px] font-semibold text-[#000000e6]">Version history</h3>
        </div>
        <button
          type="button"
          onClick={() => setOpen(false)}
          className="flex h-6 w-6 items-center justify-center rounded-md text-[#00000077] hover:bg-black/5"
        >
          <X className="h-3.5 w-3.5" />
        </button>
      </div>

      <div className="flex-1 overflow-y-auto p-2.5 space-y-2">
        {/* Version Snapshot Timeline */}
        <div className="space-y-1.5">
          {[...versions].reverse().map((snap) => {
            const isActive = snap.version === activeVersion;
            const isComparing = snap.version === comparingVersion;
            return (
              <div
                key={snap.version}
                className={`rounded-lg border p-2.5 transition ${
                  isActive
                    ? "border-[#257de0]/40 bg-[#e7f2fc]/60"
                    : isComparing
                      ? "border-[#d97757]/50 bg-[#f9ece7]/60"
                      : "border-black/8 hover:bg-black/[0.02]"
                }`}
              >
                <div className="flex items-center justify-between">
                  <div className="flex items-center gap-1.5">
                    <span className="rounded bg-black/8 px-1.5 py-0.5 text-[11px] font-semibold font-mono-num">
                      {snap.label}
                    </span>
                    {isActive && (
                      <span className="text-[10.5px] font-semibold text-[#257de0]">Current</span>
                    )}
                  </div>
                  <span className="text-[11px] text-[#00000066] font-mono-num">{snap.createdAt}</span>
                </div>
                <div className="mt-1 text-[12.5px] font-medium text-[#000000e6]">{snap.title}</div>
                {snap.reason && (
                  <div className="mt-0.5 text-[11px] text-[#00000080]">{snap.reason}</div>
                )}
                <div className="mt-2 flex items-center justify-between text-[11px]">
                  <span className="font-mono-num text-[#00000077]">{snap.totalMassGrams} g total</span>
                  {!isActive && (
                    <div className="flex items-center gap-1.5">
                      <button
                        type="button"
                        onClick={() =>
                          setComparingVersion(isComparing ? null : snap.version)
                        }
                        className="flex items-center gap-1 rounded px-1.5 py-0.5 font-medium text-[#257de0] hover:bg-[#e7f2fc]"
                      >
                        <GitCompare className="h-3 w-3" />
                        <span>{isComparing ? "Done" : "Diff"}</span>
                      </button>
                      <button
                        type="button"
                        onClick={() => {
                          restoreVersion(snap.version);
                          showToast(`Restored ${snap.label}`);
                        }}
                        className="flex items-center gap-1 rounded px-1.5 py-0.5 font-medium text-[#000000aa] hover:bg-black/8"
                      >
                        <RotateCcw className="h-3 w-3" />
                        <span>Restore</span>
                      </button>
                    </div>
                  )}
                </div>
              </div>
            );
          })}
        </div>

        {/* Semantic Parameter & Geometry Diff Section */}
        {diff ? (
          <div className="rounded-xl border border-black/10 bg-[#faf9f5] p-2.5">
            <div className="flex items-center justify-between text-[11.5px] font-semibold text-[#000000cc]">
              <span>
                Semantic Diff: v{diff.fromVersion} → v{diff.toVersion}
              </span>
              <span className="font-mono-num text-[#00000088]">
                {diff.totalMassBefore}g → {diff.totalMassAfter}g
              </span>
            </div>

            <div className="mt-2 space-y-1.5">
              {diff.partDiffs
                .filter((p) => p.changed)
                .map((pd) => (
                  <button
                    key={pd.partId}
                    type="button"
                    onClick={() => {
                      if (pd.bodyIds[0]) setSelectedBody(pd.bodyIds[0]);
                    }}
                    className="w-full rounded-lg border border-amber-200 bg-white p-2 text-left hover:border-[#257de0]"
                  >
                    <div className="flex items-center justify-between">
                      <span className="text-[12px] font-semibold text-[#000000e6]">{pd.title}</span>
                      <span className="rounded-full bg-amber-100 px-1.5 py-0.5 text-[10px] font-semibold text-amber-900">
                        Reprint
                      </span>
                    </div>
                    <ul className="mt-1 space-y-0.5 text-[11px] text-[#00000099] font-mono-num">
                      {pd.lines.map((ln, idx) => (
                        <li key={idx}>• {ln}</li>
                      ))}
                    </ul>
                  </button>
                ))}
            </div>

            {diff.unchangedPartIds.length > 0 && (
              <div className="mt-2 flex items-center gap-1.5 text-[11px] text-[#006c10]">
                <CheckCircle2 className="h-3.5 w-3.5 shrink-0" />
                <span>
                  {diff.unchangedPartIds.length} part(s) unchanged — reuse your earlier print!
                </span>
              </div>
            )}

            {diff.changedPartIds.length > 0 && (
              <div className="mt-2.5 flex justify-end">
                <ExportMenu
                  compact
                  onlyPartIds={diff.changedPartIds}
                  buttonLabel={`Reprint ${diff.changedPartIds.length} changed`}
                />
              </div>
            )}
          </div>
        ) : (
          <div className="rounded-lg bg-black/[0.03] px-3 py-2.5 text-[11.5px] text-[#00000077]">
            Adjust a parameter slider in <strong>Parts</strong> or submit a design edit to generate a
            new version and see semantic parameter &amp; reprint diffs.
          </div>
        )}
      </div>
    </aside>
  );
}
