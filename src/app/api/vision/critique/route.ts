// Spec 07 §3.4: Vision Critique API Route
// Inspects 1280×960 4-view contact sheet + optional hatched section cut -> VisionCritique JSON

import { generateStructuredObject, shouldPreferTextJson } from "@/lib/ai/structured-output";
import { extractByokFromRequest, resolveModelForRole } from "@/lib/ai/model-router";
import { toAiImagePart, type AiImagePart } from "@/lib/ai/image-part";
import { sanitizeAiError } from "@/lib/ai/error-sanitize";
import { VISION_CRITIC_PROMPT } from "@/lib/ai/prompts";
import { VisionCritiqueSchema } from "@/lib/ai/schemas";

export const maxDuration = 300;

export async function POST(req: Request) {
  try {
    const body = (await req.json()) as {
      userPrompt: string;
      blueprintJson?: unknown;
      referenceImages?: string[];
      contactSheetPng: string;
      sectionCutPng?: string;
      explodedPng?: string;
      geometryMetrics: {
        overallBboxMm: [number, number, number];
        partCount: number;
        overhangWarnings: string[];
        collisionWarnings: string[];
        minWallMm?: number;
      };
      iteration: number;
      customModelId?: string;
      customSupportsVision?: boolean;
    };

    const cfg = extractByokFromRequest(req, {
      customModelId: body.customModelId,
      customSupportsVision: body.customSupportsVision,
    });
    const resolved = resolveModelForRole("vision_critic", cfg);

    if (!resolved.supportsVision) {
      return Response.json({
        skipped: true,
        reason: "Configured model does not support vision.",
      });
    }

    const content: Array<{ type: "text"; text: string } | AiImagePart> = [
      {
        type: "text",
        text: [
          `Iteration: ${body.iteration}`,
          `User Request: ${body.userPrompt}`,
          body.blueprintJson ? `Target Blueprint: ${JSON.stringify(body.blueprintJson)}` : "",
          `Deterministic Geometry Telemetry: ${JSON.stringify(body.geometryMetrics)}`,
          "Inspect the 4-view contact sheet (top-left: iso, top-right: under, bottom-left: front, bottom-right: top)" +
            (body.sectionCutPng ? " and the hatched section-cut view." : "."),
        ]
          .filter(Boolean)
          .join("\n"),
      },
      ...(body.referenceImages ?? []).slice(0, 2).map((img) => toAiImagePart(img)),
      toAiImagePart(body.contactSheetPng),
      ...(body.sectionCutPng ? [toAiImagePart(body.sectionCutPng)] : []),
      ...(body.explodedPng ? [toAiImagePart(body.explodedPng)] : []),
    ];

    const { object } = await generateStructuredObject({
      model: resolved.model,
      schema: VisionCritiqueSchema,
      system: VISION_CRITIC_PROMPT,
      messages: [{ role: "user", content }],
      temperature: 0.1,
      preferTextJson: shouldPreferTextJson(cfg.baseUrl, resolved.modelId),
    });

    return Response.json({
      critique: object,
      modelUsed: `${resolved.provider}:${resolved.modelId}`,
    });
  } catch (err) {
    const message = sanitizeAiError(err, "Vision critique failed");
    return Response.json({ error: message }, { status: message === "NO_BYOK_KEY" ? 401 : 500 });
  }
}
