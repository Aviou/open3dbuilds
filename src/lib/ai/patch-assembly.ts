// Incremental JSON Patch Engine for CustomAssemblySpec.
// Allows the CAD Author to send surgical primitive add/update/remove operations instead
// of regenerating all 64 primitives from scratch on small follow-up or Pin-to-Edit changes.

import type { CustomAssemblySpec, CustomPrimitiveSpec } from "@/workers/protocol";

export interface AssemblyPatch {
  title?: string;
  description?: string;
  /** Primitives to append to the assembly. */
  add?: CustomPrimitiveSpec[];
  /** Partial property updates matched by primitive `id`. */
  update?: Array<{ id: string } & Partial<Omit<CustomPrimitiveSpec, "id">>>;
  /** Primitive `id`s to delete from the assembly. */
  remove?: string[];
}

/**
 * Applies a surgical patch onto an existing `CustomAssemblySpec` without mutating the input.
 * Returns `{ spec, appliedCount, warnings }`.
 */
export function applyAssemblyPatch(
  current: CustomAssemblySpec,
  patch: AssemblyPatch,
): { spec: CustomAssemblySpec; appliedCount: number; warnings: string[] } {
  const warnings: string[] = [];
  let appliedCount = 0;

  const removeSet = new Set(patch.remove ?? []);
  const updateMap = new Map<string, Partial<Omit<CustomPrimitiveSpec, "id">>>();
  for (const upd of patch.update ?? []) {
    const { id, ...rest } = upd;
    updateMap.set(id, rest);
  }

  const nextPrimitives: CustomPrimitiveSpec[] = [];
  const seenIds = new Set<string>();

  for (const prim of current.primitives) {
    if (removeSet.has(prim.id)) {
      appliedCount++;
      continue;
    }
    const upd = updateMap.get(prim.id);
    if (upd) {
      nextPrimitives.push({ ...prim, ...upd, id: prim.id });
      seenIds.add(prim.id);
      appliedCount++;
    } else {
      nextPrimitives.push({ ...prim });
      seenIds.add(prim.id);
    }
  }

  for (const id of updateMap.keys()) {
    if (!seenIds.has(id) && !removeSet.has(id)) {
      warnings.push(`Patch update target "${id}" was not found in current primitives.`);
    }
  }

  for (const added of patch.add ?? []) {
    if (seenIds.has(added.id)) {
      // Replace existing primitive with same id cleanly
      const idx = nextPrimitives.findIndex((p) => p.id === added.id);
      if (idx >= 0) nextPrimitives[idx] = { ...added };
    } else {
      nextPrimitives.push({ ...added });
      seenIds.add(added.id);
    }
    appliedCount++;
  }

  if (nextPrimitives.length === 0) {
    warnings.push("Patch would have removed all primitives — kept original assembly.");
    return { spec: current, appliedCount: 0, warnings };
  }

  return {
    spec: {
      ...current,
      title: patch.title?.trim() || current.title,
      description: patch.description?.trim() || current.description,
      primitives: nextPrimitives.slice(0, 64),
    },
    appliedCount,
    warnings,
  };
}
