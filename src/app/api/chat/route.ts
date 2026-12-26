// Orchestrator Streaming Chat endpoint (Vercel AI SDK v5 streamText)

import { streamText } from "ai";
import { extractByokFromRequest, resolveModelForRole } from "@/lib/ai/model-router";
import { supportsCustomTemperature } from "@/lib/ai/provider-probe";
import { sanitizeAiError } from "@/lib/ai/error-sanitize";
import { ORCHESTRATOR_PROMPT } from "@/lib/ai/prompts";

export const maxDuration = 120;

export async function POST(req: Request) {
  try {
    const body = (await req.json()) as {
      messages: Array<{ role: "user" | "assistant"; content: string }>;
      projectContext?: Record<string, unknown>;
      /** Open 3D Pin Notes with exact mm coordinates and surface normals. */
      pinNotes?: Array<Record<string, unknown>>;
      customModelId?: string;
      customSupportsVision?: boolean;
    };

    const cfg = extractByokFromRequest(req, {
      customModelId: body.customModelId,
      customSupportsVision: body.customSupportsVision,
    });
    const resolved = resolveModelForRole("orchestrator", cfg);

    const result = streamText({
      model: resolved.model,
      system: [
        ORCHESTRATOR_PROMPT,
        `Current Workbench Context: ${JSON.stringify(body.projectContext ?? {})}`,
        body.pinNotes && body.pinNotes.length > 0
          ? `Open 3D Pin Notes (assembly space, Z-up, millimetres — each gives the exact surface point and outward face normal the user pointed at): ${JSON.stringify(body.pinNotes)}`
          : "",
      ]
        .filter(Boolean)
        .join("\n"),
      messages: body.messages,
      ...(supportsCustomTemperature(resolved.modelId) ? { temperature: 0.25 } : {}),
    });

    return result.toTextStreamResponse();
  } catch (err) {
    const message = sanitizeAiError(err, "Chat orchestration failed");
    return Response.json({ error: message }, { status: message === "NO_BYOK_KEY" ? 401 : 500 });
  }
}
