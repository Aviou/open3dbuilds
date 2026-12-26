// Fast <2.5s coarse silhouette Sketcher endpoint (Vercel AI SDK v5)

import { generateStructuredObject, shouldPreferTextJson } from "@/lib/ai/structured-output";
import { extractByokFromRequest, resolveModelForRole } from "@/lib/ai/model-router";
import { sanitizeAiError } from "@/lib/ai/error-sanitize";
import { SKETCHER_PROMPT } from "@/lib/ai/prompts";
import { CustomAssemblySchema } from "@/lib/ai/schemas";

export const maxDuration = 120;

export async function POST(req: Request) {
  try {
    const body = (await req.json()) as {
      userPrompt: string;
      blueprint?: unknown;
      customModelId?: string;
    };

    const cfg = extractByokFromRequest(req, { customModelId: body.customModelId });
    const resolved = resolveModelForRole("sketcher", cfg);

    const { object } = await generateStructuredObject({
      model: resolved.model,
      schema: CustomAssemblySchema,
      system: SKETCHER_PROMPT,
      prompt: [
        `Design request: ${body.userPrompt}`,
        body.blueprint ? `Blueprint reference: ${JSON.stringify(body.blueprint)}` : "",
        "Return a clean multi-part coarse silhouette assembly in millimeter CENTER coordinates resting on Z=0.",
      ]
        .filter(Boolean)
        .join("\n"),
      temperature: 0.2,
      preferTextJson: shouldPreferTextJson(cfg.baseUrl, resolved.modelId),
    });

    return Response.json({
      sketch: object,
      modelUsed: `${resolved.provider}:${resolved.modelId}`,
    });
  } catch (err) {
    const message = sanitizeAiError(err, "Sketch generation failed");
    return Response.json({ error: message }, { status: message === "NO_BYOK_KEY" ? 401 : 500 });
  }
}
