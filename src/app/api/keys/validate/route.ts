// Zero-storage BYOK key validation endpoint (never logs or stores keys)

import { generateText } from "ai";
import {
  extractByokFromRequest,
  listConfiguredProviders,
  resolveModelForRole,
} from "@/lib/ai/model-router";

export const maxDuration = 15;

export async function POST(req: Request) {
  try {
    const body = (await req.json().catch(() => ({}))) as {
      customModelId?: string;
      customSupportsVision?: boolean;
      pingLive?: boolean;
    };
    const cfg = extractByokFromRequest(req, body);
    const providers = listConfiguredProviders(cfg);

    if (providers.length === 0) {
      return Response.json(
        {
          ok: false,
          summary: "No provider endpoint in the request headers. Add and test an API key first.",
          providers: [],
        },
        { status: 400 },
      );
    }

    // Optional live minimal ping when requested
    if (body.pingLive) {
      const resolved = resolveModelForRole("sketcher", cfg);
      await generateText({
        model: resolved.model,
        prompt: "Reply with OK.",
        maxOutputTokens: 8,
      });
    }

    const visionCapable = providers.some((p) => p.vision);
    return Response.json({
      ok: true,
      summary: `${providers.length} provider(s) ready (${providers.map((p) => p.provider).join(", ")})${
        visionCapable ? " · Vision loop enabled" : " · Text-only mode"
      }`,
      providers,
    });
  } catch (err) {
    return Response.json(
      {
        ok: false,
        summary: err instanceof Error ? err.message : "Validation failed",
      },
      { status: 400 },
    );
  }
}
