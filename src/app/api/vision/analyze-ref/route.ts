// Reference Photo / Sketch -> Structured DesignBlueprint JSON (Vercel AI SDK v5)

import { generateStructuredObject, shouldPreferTextJson } from "@/lib/ai/structured-output";
import { extractByokFromRequest, resolveModelForRole } from "@/lib/ai/model-router";
import { toAiImagePart, type AiImagePart } from "@/lib/ai/image-part";
import { sanitizeAiError } from "@/lib/ai/error-sanitize";
import { REF_ANALYZER_PROMPT } from "@/lib/ai/prompts";
import { DesignBlueprintSchema } from "@/lib/ai/schemas";
import {
  formatMultiViewPromptContext,
  referenceViewShortLabel,
  type DimensionConstraints,
  type ReferenceImageMeta,
} from "@/lib/vision/view-constraints";

export const maxDuration = 300;

export async function POST(req: Request) {
  try {
    const body = (await req.json()) as {
      userPrompt: string;
      referenceImages: string[];
      referenceImageMeta?: ReferenceImageMeta[];
      dimensionConstraints?: DimensionConstraints | null;
      customModelId?: string;
      customSupportsVision?: boolean;
    };

    if (!body.referenceImages || body.referenceImages.length === 0) {
      return Response.json({ error: "No referenceImages provided." }, { status: 400 });
    }

    const cfg = extractByokFromRequest(req, {
      customModelId: body.customModelId,
      customSupportsVision: body.customSupportsVision,
    });
    const resolved = resolveModelForRole("vision_critic", cfg);
    if (!resolved.supportsVision) {
      return Response.json({ skipped: true, reason: "Configured model does not support vision." });
    }

    const multiViewCtx = formatMultiViewPromptContext(body.referenceImageMeta, body.dimensionConstraints);
    const content: Array<{ type: "text"; text: string } | AiImagePart> = [
      {
        type: "text",
        text: [
          `User prompt: ${body.userPrompt}`,
          multiViewCtx,
          "Extract a structured millimeter DesignBlueprint JSON reconciling all attached reference view(s).",
        ]
          .filter(Boolean)
          .join("\n"),
      },
    ];

    const imgs = body.referenceImages.slice(0, 4);
    for (let i = 0; i < imgs.length; i++) {
      const meta = body.referenceImageMeta?.[i];
      if (meta?.view && meta.view !== "auto") {
        content.push({
          type: "text",
          text: `[Reference Image #${i + 1} — View: ${referenceViewShortLabel(meta.view)}${meta.name ? `, file: ${meta.name}` : ""}]`,
        });
      }
      content.push(toAiImagePart(imgs[i]));
    }

    const { object } = await generateStructuredObject({
      model: resolved.model,
      schema: DesignBlueprintSchema,
      system: REF_ANALYZER_PROMPT,
      messages: [{ role: "user", content }],
      temperature: 0.1,
      abortSignal: req.signal,
      preferTextJson: shouldPreferTextJson(cfg.baseUrl, resolved.modelId),
    });

    // Deterministically enforce any user-locked orthographic dimensions on the returned blueprint
    const constraints = body.dimensionConstraints;
    const blueprint = {
      ...object,
      boundingBoxMm: {
        x: constraints?.xMm ?? object.boundingBoxMm.x,
        y: constraints?.yMm ?? object.boundingBoxMm.y,
        z: constraints?.zMm ?? object.boundingBoxMm.z,
      },
      scaleConfidence:
        constraints && (constraints.xMm || constraints.yMm || constraints.zMm)
          ? ("exact_user_dim" as const)
          : object.scaleConfidence,
    };

    return Response.json({
      blueprint,
      modelUsed: `${resolved.provider}:${resolved.modelId}`,
    });
  } catch (err) {
    const message = sanitizeAiError(err, "Reference image analysis failed");
    return Response.json({ error: message }, { status: message === "NO_BYOK_KEY" ? 401 : 500 });
  }
}
