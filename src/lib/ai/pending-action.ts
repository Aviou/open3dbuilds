// The mandatory verified-API-key gate.
//
// Every path that would reach a model — the Home prompt box, the chat composer and
// `Send Pin to AI` — goes through `submitAiAction`. With a verified key it runs straight
// away; without one the request is parked in the store, the API Key modal opens with its
// banner, and the held action fires for real the instant `Test & Save` passes.
//
// Nothing here statically imports the refinement loop: that module pulls in the CAD kernel
// runtime and the CPU rasteriser, and the landing page must ship neither.

import { useWorkbenchStore, type PendingPromptAction } from "@/stores/useWorkbenchStore";
import { isByokVerified } from "@/lib/ai/byok";

const GATE_BANNER =
  "Add and test your AI API key to generate or edit 3D models. Keys stay in your browser only.";

/** Runs a held action for real. Only ever called once a verified key exists. */
export async function executePendingAction(action: PendingPromptAction): Promise<void> {
  const store = useWorkbenchStore.getState();
  const { runMultimodalRefinementLoop } = await import("@/lib/vision/refinement-loop");

  if (action.kind === "home_prompt") {
    // Enter the workbench with a thread holding only the user's own prompt, then let the
    // real generation pipeline stream its results into it.
    store.startPromptBuild(action.text, action.attachments);
    await runMultimodalRefinementLoop(
      action.text || "Design a 3D printable part matching the reference image",
      action.attachments.map((a) => a.dataUrl),
      {
        freshBuild: true,
        referenceImageMeta: action.attachments.map((a) => ({ name: a.name, view: a.view })),
        dimensionLock: action.dimensionLock,
      },
    );
    return;
  }

  if (action.kind === "chat_message") {
    await runMultimodalRefinementLoop(
      action.text || "Design a 3D printable part matching the reference image",
      action.attachments.map((a) => a.dataUrl),
      // Open 3D pins ride along automatically: the model is told the exact millimetre
      // coordinate and face normal of every spot the user pointed at.
      {
        pinNotes: useWorkbenchStore.getState().pinNotes,
        referenceImageMeta: action.attachments.map((a) => ({ name: a.name, view: a.view })),
        dimensionLock: action.dimensionLock,
      },
    );
    return;
  }

  await runMultimodalRefinementLoop(action.text, [], {
    pinNotes: useWorkbenchStore.getState().pinNotes.filter((p) => p.id === action.pinId),
  });
}

/**
 * The single entry point for any AI action.
 *
 * Returns `true` when the action ran, `false` when it was parked behind the key gate.
 */
export async function submitAiAction(action: PendingPromptAction): Promise<boolean> {
  const store = useWorkbenchStore.getState();
  if (!isByokVerified(store.byok)) {
    store.requireVerifiedKey(action, GATE_BANNER);
    return false;
  }
  await executePendingAction(action);
  return true;
}

/**
 * Called by the API Key modal the moment a live test returns HTTP 200: closes the modal
 * and immediately runs whatever the user was trying to do when the gate appeared.
 */
export async function flushPendingAction(): Promise<void> {
  const store = useWorkbenchStore.getState();
  const action = store.takePendingPromptAction();
  if (!action) return;
  await executePendingAction(action);
}
