// Parametric CAD Author & Iterative Refinement Endpoint (Vercel AI SDK v5)

import { generateStructuredObject } from "@/lib/ai/structured-output";
import { extractByokFromRequest, resolveModelForRole } from "@/lib/ai/model-router";
import { CAD_AUTHOR_PROMPT } from "@/lib/ai/prompts";
import { CadAuthorOutputSchema } from "@/lib/ai/schemas";

export const maxDuration = 60;

export async function POST(req: Request) {
  try {
    const body = (await req.json()) as {
      userPrompt: string;
      assemblyId: string;
      currentParams: Record<string, number>;
      paramDefs: unknown[];
      /** Open 3D Pin Notes with exact mm coordinates and surface normals. */
      pinNotes?: Array<{
        index: number;
        partId: string;
        partLabel: string;
        pointMm: [number, number, number];
        normal: [number, number, number];
        instruction: string;
      }>;
      blueprint?: unknown;
      referenceImages?: string[];
      previousCritique?: unknown;
      iteration?: number;
      customModelId?: string;
      customSupportsVision?: boolean;
    };

    const cfg = extractByokFromRequest(req, {
      customModelId: body.customModelId,
      customSupportsVision: body.customSupportsVision,
    });
    const resolved = resolveModelForRole("cad_author", cfg);

    const textPrompt = [
      `Iteration: ${body.iteration ?? 1}`,
      `User Request: ${body.userPrompt}`,
      `Current Assembly ID: ${body.assemblyId}`,
      `Current Parameters: ${JSON.stringify(body.currentParams)}`,
      `Parameter Definitions: ${JSON.stringify(body.paramDefs)}`,
      body.pinNotes && body.pinNotes.length > 0
        ? `3D Pin Notes (assembly space, Z-up, millimetres — edit ONLY the features at these points, identified by partId, surface point and outward face normal): ${JSON.stringify(body.pinNotes)}`
        : "",
      body.blueprint ? `Reference DesignBlueprint: ${JSON.stringify(body.blueprint)}` : "",
      body.previousCritique
        ? `Previous Vision Critic Feedback (FIX ALL CRITICAL/MAJOR DEFECTS): ${JSON.stringify(body.previousCritique)}`
        : "",
    ]
      .filter(Boolean)
      .join("\n");

    const content: Array<{ type: "text"; text: string } | { type: "image"; image: string }> = [
      { type: "text", text: textPrompt },
    ];

    if (resolved.supportsVision && body.referenceImages?.length) {
      for (const img of body.referenceImages.slice(0, 3)) {
        content.push({ type: "image", image: img });
      }
    }

    const { object } = await generateStructuredObject({
      model: resolved.model,
      schema: CadAuthorOutputSchema,
      system: CAD_AUTHOR_PROMPT,
      messages: [{ role: "user", content }],
      temperature: 0.15,
    });

    return Response.json({
      ...object,
      modelUsed: `${resolved.provider}:${resolved.modelId}`,
    });
  } catch (err) {
    const message = err instanceof Error ? err.message : "CAD Author failed";
    return Response.json({ error: message }, { status: message === "NO_BYOK_KEY" ? 401 : 500 });
  }
}
