// Two-Layer Undo / Redo & Unsaved Draft Manager.
//
// Layer 1 (Draft edits): Slider drags, feature suppressions, and customSpec edits push onto
//   an undo/redo stack with 400 ms coalescing on identical parameter keys so continuous drags
//   undo cleanly in one step and never spam new numbered versions.
// Layer 2 (Version trail): When the draft undo stack is exhausted, Undo walks back through
//   visited version snapshots non-destructively.

import type { CustomAssemblySpec } from "@/workers/protocol";

export interface EditSnapshot {
  kind: "draft" | "version";
  label: string;
  coalesceKey?: string;
  timestamp: number;
  activeVersion: number;
  params: Record<string, number>;
  suppressedFeatures: Record<string, boolean>;
  customSpec: CustomAssemblySpec | null;
}

export interface UndoState {
  past: EditSnapshot[];
  future: EditSnapshot[];
  /** True when the live params/suppressions diverge from the last committed version snapshot. */
  hasUnsavedDraft: boolean;
}

const MAX_UNDO_DEPTH = 60;
const COALESCE_WINDOW_MS = 450;

export function createEmptyUndoState(): UndoState {
  return { past: [], future: [], hasUnsavedDraft: false };
}

export function cloneEditSnapshot(snap: EditSnapshot): EditSnapshot {
  return {
    ...snap,
    params: { ...snap.params },
    suppressedFeatures: { ...snap.suppressedFeatures },
    customSpec: snap.customSpec ? (JSON.parse(JSON.stringify(snap.customSpec)) as CustomAssemblySpec) : null,
  };
}

/**
 * Records the state *before* an edit onto the undo stack, coalescing rapid repeated slider
 * ticks on the same `coalesceKey` within `COALESCE_WINDOW_MS`.
 */
export function pushUndoSnapshot(
  state: UndoState,
  before: EditSnapshot,
  marksUnsaved = true,
): UndoState {
  const prevTop = state.past[state.past.length - 1];
  const canCoalesce =
    Boolean(before.coalesceKey) &&
    prevTop?.coalesceKey === before.coalesceKey &&
    before.timestamp - prevTop.timestamp <= COALESCE_WINDOW_MS;

  if (canCoalesce) {
    // Keep the original pre-drag snapshot, just refresh timestamp so sustained drags stay coalesced
    const nextPast = state.past.slice();
    nextPast[nextPast.length - 1] = { ...prevTop, timestamp: before.timestamp };
    return {
      past: nextPast,
      future: [],
      hasUnsavedDraft: marksUnsaved ? true : state.hasUnsavedDraft,
    };
  }

  const nextPast = [...state.past, cloneEditSnapshot(before)];
  if (nextPast.length > MAX_UNDO_DEPTH) {
    nextPast.splice(0, nextPast.length - MAX_UNDO_DEPTH);
  }
  return {
    past: nextPast,
    future: [],
    hasUnsavedDraft: marksUnsaved ? true : state.hasUnsavedDraft,
  };
}

export function applyUndo(
  state: UndoState,
  current: EditSnapshot,
): { nextState: UndoState; target: EditSnapshot } | null {
  if (state.past.length === 0) return null;
  const target = state.past[state.past.length - 1];
  const nextPast = state.past.slice(0, -1);
  const nextFuture = [cloneEditSnapshot(current), ...state.future].slice(0, MAX_UNDO_DEPTH);
  return {
    nextState: {
      past: nextPast,
      future: nextFuture,
      hasUnsavedDraft: nextPast.some((s) => s.kind === "draft"),
    },
    target: cloneEditSnapshot(target),
  };
}

export function applyRedo(
  state: UndoState,
  current: EditSnapshot,
): { nextState: UndoState; target: EditSnapshot } | null {
  if (state.future.length === 0) return null;
  const target = state.future[0];
  const nextFuture = state.future.slice(1);
  const nextPast = [...state.past, cloneEditSnapshot(current)].slice(-MAX_UNDO_DEPTH);
  return {
    nextState: {
      past: nextPast,
      future: nextFuture,
      hasUnsavedDraft: target.kind === "draft",
    },
    target: cloneEditSnapshot(target),
  };
}
