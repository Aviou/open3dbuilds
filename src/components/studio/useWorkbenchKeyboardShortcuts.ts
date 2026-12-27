"use client";

// The 30 workbench keyboard shortcuts (Spec 05 §3C).
//
// Registered by `WorkbenchShell`, not by the landing route: none of these shortcuts mean
// anything until a model is on screen, and keeping the hook out of the Home route keeps one
// more module off the landing page's first load.

import { useEffect } from "react";
import { useWorkbenchStore } from "@/stores/useWorkbenchStore";

export function useWorkbenchKeyboardShortcuts() {
  const letterShortcutsEnabled = useWorkbenchStore((s) => s.letterShortcutsEnabled);

  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      const target = e.target as HTMLElement | null;
      if (
        target &&
        (target.tagName === "INPUT" ||
          target.tagName === "TEXTAREA" ||
          target.tagName === "SELECT" ||
          target.isContentEditable)
      ) {
        return;
      }

      const st = useWorkbenchStore.getState();

      // Two-layer Undo / Redo (Cmd+Z / Shift+Cmd+Z / Ctrl+Y)
      if ((e.metaKey || e.ctrlKey) && !e.altKey) {
        const lower = e.key.toLowerCase();
        if (lower === "z") {
          e.preventDefault();
          if (e.shiftKey) st.redo();
          else st.undo();
          return;
        }
        if (lower === "y") {
          e.preventDefault();
          st.redo();
          return;
        }
        if (lower === "s" && st.hasUnsavedDraft) {
          e.preventDefault();
          st.commitUnsavedDraft();
          return;
        }
      }

      if (e.key === "Escape") {
        st.setActiveTool("select");
        st.setSelectedBody(null);
        st.setSectionEnabled(false);
        st.closeSettingsModal();
        st.closeApiKeyModal();
        st.setImportModalOpen(false);
        st.setHowToPrintModalOpen(false);
        st.setActivePin(null);
        st.clearMeasurePoints();
        return;
      }

      if (!letterShortcutsEnabled) return;

      const k = e.key.toLowerCase();

      // Standard CAD views (0..7, F)
      if (k === "0") return st.requestCameraView("home");
      if (k === "1") return st.requestCameraView("front");
      if (k === "2") return st.requestCameraView("top");
      if (k === "3") return st.requestCameraView("right");
      if (k === "4") return st.requestCameraView("home");
      if (k === "5") return st.requestCameraView("back");
      if (k === "6") return st.requestCameraView("left");
      if (k === "7") return st.requestCameraView("bottom");
      if (k === "f" && !e.metaKey && !e.ctrlKey) return st.requestCameraView("fit");

      // Shift combinations
      if (e.shiftKey && k === "e") {
        e.preventDefault();
        return st.setExplodeAmount(st.explodeAmount > 0.05 ? 0 : 0.65);
      }
      if (e.shiftKey && k === "t") {
        e.preventDefault();
        return st.setXrayEnabled(!st.xrayEnabled);
      }
      if (e.shiftKey && k === "h") {
        e.preventDefault();
        return st.showAllBodies();
      }

      if (e.metaKey || e.ctrlKey || e.altKey) return;

      // Single-key CAD tools
      if (k === "v") return st.setActiveTool("select");
      if (k === "m") return st.setActiveTool(st.activeTool === "measure" ? "select" : "measure");
      if (k === "e") return st.setActiveTool(st.activeTool === "edit_by_hand" ? "select" : "edit_by_hand");
      if (k === "c") return st.setActiveTool(st.activeTool === "comment" ? "select" : "comment");
      if (k === "p") return st.setActiveTool(st.activeTool === "pin_note" ? "select" : "pin_note");
      if (k === "x") return st.setSectionEnabled(!st.sectionEnabled);
      if (k === "h" && st.selectedBodyId) return st.toggleBodyHidden(st.selectedBodyId);
      if (k === "i" && st.selectedBodyId) return st.isolateBody(st.selectedBodyId);
      if (k === "r" && st.activeTool === "edit_by_hand") return st.setSketchTool("rect");
      if (k === "o" && st.activeTool === "edit_by_hand") return st.setSketchTool("circle");
      if (k === "l" && st.activeTool === "edit_by_hand") return st.setSketchTool("line");
      if (k === " ") {
        if (st.mode === "try_it") {
          e.preventDefault();
          st.setTryItPlaying(!st.tryItPlaying);
        } else if (st.mode === "build_it") {
          e.preventDefault();
          st.setBuildPlaying(!st.buildPlaying);
        }
      }
    };

    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [letterShortcutsEnabled]);
}
