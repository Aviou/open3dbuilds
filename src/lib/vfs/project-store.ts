// Spec 03 §3.2: Versioned VFS Snapshot Store + 4-Layer Semantic Parameter & Geometry Diff Engine
// Tracks v1..vN snapshots and computes exact "only reprint changed parts" deltas.

import type { CustomAssemblySpec, PackedPartMesh, PartInstance, ParamDef } from "@/workers/protocol";

export interface VersionPartSnapshot {
  partId: string;
  bodyIds: string[];
  name: string;
  contentHash: string;
  massGrams: number;
  instanceCount: number;
  colorHex: string;
  materialLabel: string;
  suppressedMap: Record<string, boolean>;
}

export interface ProjectVersionSnapshot {
  version: number;
  label: string; // e.g. "v1", "v2"
  title: string;
  reason: string;
  createdAt: string;
  assemblyId: string;
  customSpec?: CustomAssemblySpec | null;
  params: Record<string, number>;
  suppressedFeatures: Record<string, boolean>;
  totalMassGrams: number;
  parts: VersionPartSnapshot[];
}

export interface PartSemanticDiff {
  partId: string;
  bodyIds: string[];
  title: string;
  changed: boolean;
  needsReprint: boolean;
  massBefore: number;
  massAfter: number;
  lines: string[];
}

export interface VersionDiffSummary {
  fromVersion: number;
  toVersion: number;
  totalMassBefore: number;
  totalMassAfter: number;
  changedPartIds: string[];
  unchangedPartIds: string[];
  partDiffs: PartSemanticDiff[];
}

export function createSnapshotFromBuild(
  version: number,
  title: string,
  reason: string,
  assemblyId: string,
  params: Record<string, number>,
  suppressedFeatures: Record<string, boolean>,
  parts: PackedPartMesh[],
  instances: PartInstance[],
  totalMassGrams: number,
  customSpec?: CustomAssemblySpec | null,
): ProjectVersionSnapshot {
  const partSnapshots: VersionPartSnapshot[] = parts.map((p) => {
    const matching = instances.filter((i) => i.partId === p.partId);
    const suppressedMap: Record<string, boolean> = {};
    for (const f of p.features) suppressedMap[f.id] = f.suppressed;
    return {
      partId: p.partId,
      bodyIds: matching.map((i) => i.bodyId),
      name: p.name,
      contentHash: p.contentHash,
      massGrams: p.massGrams,
      instanceCount: matching.length,
      colorHex: matching[0]?.colorHex ?? "#c4694b",
      materialLabel: matching[0]?.materialLabel ?? "PLA",
      suppressedMap,
    };
  });

  return {
    version,
    label: `v${version}`,
    title,
    reason,
    createdAt: new Date().toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" }),
    assemblyId,
    customSpec: customSpec ? JSON.parse(JSON.stringify(customSpec)) as CustomAssemblySpec : null,
    params: { ...params },
    suppressedFeatures: { ...suppressedFeatures },
    totalMassGrams,
    parts: partSnapshots,
  };
}

/**
 * 4-Layer Semantic Diff (Spec 03 §3.2):
 * Layer 1: Top-level parameter diff
 * Layer 2: Feature suppression / unsuppression diff
 * Layer 3: Color & material diff
 * Layer 4: Shape hash, instance count, and mass diff -> drives "Only reprint changed parts"
 */
export function computeSemanticVersionDiff(
  earlier: ProjectVersionSnapshot,
  later: ProjectVersionSnapshot,
  paramDefs: ParamDef[],
  unitSystem: "metric" | "imperial" = "metric",
): VersionDiffSummary {
  const fmtVal = (val: number, unit: ParamDef["unit"]): string => {
    if (unit === "mm") {
      return unitSystem === "imperial" ? `${(val / 25.4).toFixed(2)} in` : `${val} mm`;
    }
    if (unit === "deg") return `${val}°`;
    if (unit === "ratio") return `${Math.round(val * 100)}%`;
    return String(val);
  };

  const earlierPartMap = new Map(earlier.parts.map((p) => [p.partId, p]));
  const partDiffs: PartSemanticDiff[] = [];
  const changedPartIds: string[] = [];
  const unchangedPartIds: string[] = [];

  for (const curr of later.parts) {
    const prev = earlierPartMap.get(curr.partId);
    const lines: string[] = [];

    if (!prev) {
      lines.push("Added new part");
      partDiffs.push({
        partId: curr.partId,
        bodyIds: curr.bodyIds,
        title: curr.name,
        changed: true,
        needsReprint: true,
        massBefore: 0,
        massAfter: curr.massGrams,
        lines,
      });
      changedPartIds.push(curr.partId);
      continue;
    }

    // Layer 1: Parameters belonging to this part
    for (const def of paramDefs) {
      if (def.partId && def.partId !== curr.partId) continue;
      const oldV = earlier.params[def.key];
      const newV = later.params[def.key];
      if (oldV !== undefined && newV !== undefined && Math.abs(oldV - newV) > 1e-4) {
        lines.push(`${def.label}: ${fmtVal(oldV, def.unit)} → ${fmtVal(newV, def.unit)}`);
      }
    }

    // Layer 2: Feature suppression changes
    const allFeatKeys = new Set([
      ...Object.keys(prev.suppressedMap),
      ...Object.keys(curr.suppressedMap),
    ]);
    for (const fk of allFeatKeys) {
      const wasOff = Boolean(prev.suppressedMap[fk]);
      const isOff = Boolean(curr.suppressedMap[fk]);
      if (wasOff !== isOff) {
        const cleanName = fk.split(":")[1] ?? fk;
        lines.push(`${cleanName}: ${isOff ? "Suppressed" : "Unsuppressed"}`);
      }
    }

    // Layer 3: Color / Material diff
    if (prev.colorHex !== curr.colorHex) {
      lines.push(`Color: ${prev.colorHex} → ${curr.colorHex}`);
    }
    if (prev.materialLabel !== curr.materialLabel) {
      lines.push(`Material: ${prev.materialLabel} → ${curr.materialLabel}`);
    }

    // Layer 4: Geometry hash & instance count diff
    if (prev.instanceCount !== curr.instanceCount) {
      lines.push(`Quantity: ×${prev.instanceCount} → ×${curr.instanceCount}`);
    }
    const geoChanged = prev.contentHash !== curr.contentHash;
    if (geoChanged && lines.length === 0) {
      lines.push("Geometry updated via upstream assembly parameter");
    }

    const changed = geoChanged || lines.length > 0;
    const needsReprint = geoChanged || prev.instanceCount !== curr.instanceCount || prev.colorHex !== curr.colorHex;

    partDiffs.push({
      partId: curr.partId,
      bodyIds: curr.bodyIds,
      title: curr.name,
      changed,
      needsReprint,
      massBefore: prev.massGrams,
      massAfter: curr.massGrams,
      lines,
    });

    if (needsReprint) changedPartIds.push(curr.partId);
    else unchangedPartIds.push(curr.partId);
  }

  return {
    fromVersion: earlier.version,
    toVersion: later.version,
    totalMassBefore: earlier.totalMassGrams,
    totalMassAfter: later.totalMassGrams,
    changedPartIds,
    unchangedPartIds,
    partDiffs,
  };
}
