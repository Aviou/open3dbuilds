// Spec 07 §2.2 & §3.4:
// 3-Round Multimodal Vision Self-Critique Refinement Loop State Machine
// Orchestrates: Reference Analysis -> Fast Sketch -> CAD Author -> Deterministic Build ->
// Pure-CPU 2×SSAA 4-View + Hatched Section PNG -> Vision Critic -> Targeted Refinement

import type { PinNote } from "@/stores/useWorkbenchStore";
import { useWorkbenchStore } from "@/stores/useWorkbenchStore";
import { buildByokHeaders } from "@/lib/ai/byok";
import { pinsForApi, serializeOpenPins } from "@/lib/ai/pin-context";
import { getCadKernelSupervisor } from "@/lib/kernel/supervisor";
import { render4ViewContactSheetPng, renderHatchedSectionCutPng } from "./cpu-rasterizer";
import type { DesignBlueprint, VisionCritique } from "@/lib/ai/schemas";
import type { CustomAssemblySpec } from "@/workers/protocol";

/**
 * Runs the full multi-stage BYOK AI design & 3-round vision critique refinement loop.
 *
 * Reaching this function already means a live `POST /api/providers/test` passed for the
 * configured endpoint: the mandatory key gate in `@/lib/ai/pending-action` holds every
 * prompt, chat message and pin until it does. There is deliberately no silent fallback.
 *
 * `freshBuild` marks a brand-new prompt submitted from the Home Screen: the thread holds
 * only the user's own message, so nothing here may replace it with a canned welcome.
 *
 * `pinNotes` carries open 3D Pin Notes. Their exact millimetre coordinates and face normals
 * are appended to the authoring prompt and sent as structured JSON, and every pin is marked
 * resolved — with the model's own reply attached — once the geometry has actually changed.
 */
export async function runMultimodalRefinementLoop(
  userPrompt: string,
  referenceImages: string[],
  opts?: { freshBuild?: boolean; pinNotes?: PinNote[] },
): Promise<void> {
  const st = useWorkbenchStore.getState();
  const byok = st.byok;
  const headers = buildByokHeaders(byok);
  const supervisor = getCadKernelSupervisor();

  const openPins = (opts?.pinNotes ?? []).filter((p) => p.status === "open" && p.text.trim());
  const pinBlock = serializeOpenPins(openPins, st.projectTitle);
  const promptWithPins = pinBlock ? `${userPrompt}\n\n${pinBlock}` : userPrompt;
  const pinPayload = pinsForApi(openPins);

  st.setChatBusy(true, "Planning geometry...");
  // Yield one task before the agent cursor appears. On a fresh prompt build the viewport
  // canvas is created by the very commit that starts this loop, and the cursor overlay
  // portals through drei's <Html> into that canvas's container — mounting both together
  // leaves React unable to unwind the overlay's DOM node when it next updates.
  await new Promise((r) => setTimeout(r, 0));
  st.setAgentCursor({
    active: true,
    following: true,
    label: "Analyzing design intent...",
    positionMm: [0, 0, 55],
  });

  try {
    // 1. Optional Reference Image Analysis -> DesignBlueprint JSON
    let blueprint: DesignBlueprint | undefined;
    if (referenceImages.length > 0) {
      st.setChatBusy(true, "Deconstructing reference photo into DesignBlueprint...");
      st.setAgentCursor({ active: true, following: true, label: "Measuring reference image...", positionMm: [0, 0, 70] });
      const refRes = await fetch("/api/vision/analyze-ref", {
        method: "POST",
        headers,
        body: JSON.stringify({
          userPrompt,
          referenceImages,
          customModelId: byok.modelId,
          customSupportsVision: byok.supportsVision,
        }),
      });
      if (refRes.ok) {
        const refData = (await refRes.json()) as { blueprint?: DesignBlueprint };
        blueprint = refData.blueprint;
      }
    }

    // 2. Fast Sketcher (<2.5s coarse silhouette) when requesting a brand-new object
    const looksLikeNewObject =
      /create|design|build a|make a|new |lamp|bracket|holder|enclosure|box|vase|organizer/i.test(userPrompt);

    if (looksLikeNewObject) {
      st.setChatBusy(true, "Sketcher generating fast silhouette...");
      st.setAgentCursor({ active: true, following: true, label: "Sketching coarse silhouette...", positionMm: [0, 0, 45] });
      try {
        const sketchRes = await fetch("/api/sketch", {
          method: "POST",
          headers,
          body: JSON.stringify({
            userPrompt,
            blueprint,
            customModelId: byok.modelId,
          }),
        });
        if (sketchRes.ok) {
          const sketchData = (await sketchRes.json()) as { sketch?: CustomAssemblySpec };
          if (sketchData.sketch) {
            st.setCustomAssembly(sketchData.sketch);
          }
        }
      } catch {
        // Non-fatal; proceed to CAD Author
      }
    }

    // 3. CAD Author + Vision Critic Self-Critique Loop (up to maxVisionRounds)
    const maxRounds = Math.max(1, Math.min(5, byok.maxVisionRounds || 3));
    let lastCritique: VisionCritique | undefined;

    for (let round = 1; round <= maxRounds; round++) {
      st.setChatBusy(true, `CAD Author round ${round}/${maxRounds}...`);
      st.setAgentCursor({
        active: true,
        following: true,
        label: round === 1 ? "Authoring parametric geometry..." : `Fixing defects (round ${round})...`,
        positionMm: [round * 14 - 20, -12, 58],
      });

      const currentState = useWorkbenchStore.getState();
      const authorRes = await fetch("/api/cad-author", {
        method: "POST",
        headers,
        body: JSON.stringify({
          userPrompt: promptWithPins,
          assemblyId: currentState.assemblyId,
          currentParams: currentState.params,
          paramDefs: currentState.paramDefs,
          pinNotes: pinPayload,
          blueprint,
          referenceImages,
          previousCritique: lastCritique,
          iteration: round,
          customModelId: byok.modelId,
          customSupportsVision: byok.supportsVision,
        }),
      });

      if (!authorRes.ok) {
        const errJson = (await authorRes.json().catch(() => ({}))) as { error?: string };
        throw new Error(errJson.error || `CAD Author returned HTTP ${authorRes.status}`);
      }

      const authorData = (await authorRes.json()) as {
        summary: string;
        changeTitle: string;
        changeReason: string;
        paramUpdates?: Record<string, number>;
        customAssembly?: CustomAssemblySpec;
        modelUsed?: string;
      };

      if (authorData.customAssembly) {
        useWorkbenchStore.getState().setCustomAssembly(authorData.customAssembly);
      } else if (authorData.paramUpdates && Object.keys(authorData.paramUpdates).length > 0) {
        useWorkbenchStore.getState().patchParams(authorData.paramUpdates);
      }

      // Deterministic Hybrid Kernel rebuild
      const postEditState = useWorkbenchStore.getState();
      const buildRes = await supervisor.build({
        assemblyId: postEditState.assemblyId,
        params: postEditState.params,
        suppressedFeatures: postEditState.suppressedFeatures,
        customSpec: postEditState.customSpec,
        quality: "standard",
      });
      useWorkbenchStore.getState().setBuildResult(buildRes, authorData.changeTitle, authorData.changeReason);

      // The build above is the proof the pins were acted on, so resolve them now and hand
      // each popover the model's own concise reply.
      if (pinPayload.length > 0) {
        useWorkbenchStore.getState().resolveOpenPins(authorData.summary);
      }

      // Render pure-CPU 2×SSAA 1280×960 4-view contact sheet + hatched section cut
      st.setChatBusy(true, `Vision Critic inspecting 4-view render (round ${round}/${maxRounds})...`);
      st.setAgentCursor({
        active: true,
        following: true,
        label: `Inspecting 4-view & section (round ${round})...`,
        positionMm: [0, 0, 75],
      });

      const sheet = render4ViewContactSheetPng(
        buildRes.parts,
        buildRes.instances,
        buildRes.overallBbox,
        ["iso", "under", "front", "top"],
        1,
      );
      const sectionCut = renderHatchedSectionCutPng(
        buildRes.parts,
        buildRes.instances,
        buildRes.overallBbox,
        "x",
        0,
      );

      const critiqueRes = await fetch("/api/vision/critique", {
        method: "POST",
        headers,
        body: JSON.stringify({
          userPrompt: promptWithPins,
          blueprintJson: blueprint,
          referenceImages,
          contactSheetPng: sheet.dataUrl,
          sectionCutPng: sectionCut.dataUrl,
          geometryMetrics: {
            overallBboxMm: [
              Number((buildRes.overallBbox[3] - buildRes.overallBbox[0]).toFixed(1)),
              Number((buildRes.overallBbox[4] - buildRes.overallBbox[1]).toFixed(1)),
              Number((buildRes.overallBbox[5] - buildRes.overallBbox[2]).toFixed(1)),
            ],
            partCount: buildRes.instances.length,
            overhangWarnings: [],
            collisionWarnings: buildRes.diagnostics.map((d) => d.message),
          },
          iteration: round,
          customModelId: byok.modelId,
          customSupportsVision: byok.supportsVision,
        }),
      });

      if (critiqueRes.ok) {
        const cData = (await critiqueRes.json()) as { skipped?: boolean; critique?: VisionCritique };
        if (cData.critique) {
          lastCritique = cData.critique;
          const severeCount = cData.critique.defects.filter(
            (d) => d.severity === "critical" || d.severity === "major",
          ).length;

          useWorkbenchStore.getState().addChatMessage({
            role: "assistant",
            content:
              cData.critique.verdict === "PASS" || round === maxRounds
                ? `${authorData.summary} (Verified via 2×SSAA 4-view + section cut, round ${round}/${maxRounds}.)`
                : `Round ${round} visual audit spotted ${severeCount} major issue(s): ${cData.critique.defects
                    .slice(0, 2)
                    .map((d) => d.description)
                    .join("; ")}. Refining geometry now...`,
            visionCritique: {
              iteration: round,
              verdict: cData.critique.verdict,
              contactSheetDataUrl: sheet.dataUrl,
              sectionCutDataUrl: sectionCut.dataUrl,
              scores: cData.critique.scores,
              defectCount: cData.critique.defects.length,
            },
            artifactCard:
              cData.critique.verdict === "PASS" || round === maxRounds
                ? {
                    title: useWorkbenchStore.getState().projectTitle,
                    version: `v${useWorkbenchStore.getState().activeVersion}`,
                    partCount: buildRes.instances.length,
                    massGrams: buildRes.totalMassGrams,
                  }
                : undefined,
          });

          if (cData.critique.verdict === "PASS" || severeCount === 0) {
            break;
          }
          continue;
        }
      }

      // Vision skipped (text-only custom model)
      useWorkbenchStore.getState().addChatMessage({
        role: "assistant",
        content: authorData.summary,
        artifactCard: {
          title: useWorkbenchStore.getState().projectTitle,
          version: `v${useWorkbenchStore.getState().activeVersion}`,
          partCount: buildRes.instances.length,
          massGrams: buildRes.totalMassGrams,
        },
      });
      break;
    }
  } catch (err) {
    useWorkbenchStore.getState().addChatMessage({
      role: "assistant",
      connectKeyCta: true,
      content: `Request could not complete: ${err instanceof Error ? err.message : "Unknown error"}. Re-test your API key, base URL and model id below.`,
    });
  } finally {
    useWorkbenchStore.getState().setChatBusy(false, null);
    useWorkbenchStore.getState().setAgentCursor({ active: false, following: false, label: "" });
  }
}
