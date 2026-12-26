// Live provider probe for the mandatory verified-key gate.
//
// Pure and stateless: no cookies, no session, no vault, no disk. The key arrives in the
// request body, is used for exactly one upstream probe (with automatic dialect retry for
// newer OpenAI GPT/reasoning models), and is never logged, echoed back or persisted.

import { probeProviderEndpoint, validateProviderBaseUrl, type ProbeProtocol } from "@/lib/ai/provider-probe";
import { ssrfSafeFetch } from "@/lib/ai/model-router";

export const maxDuration = 30;

/** Upstream probe budget (20s accommodates slower reasoning models like GPT-5 / o3 / R1). */
const PROBE_TIMEOUT_MS = 20_000;

interface TestRequestBody {
  protocol?: string;
  baseUrl?: string;
  apiKey?: string;
  modelId?: string;
}

function normalizeProtocol(raw: string | undefined): ProbeProtocol {
  if (raw === "anthropic") return "anthropic";
  if (raw === "google") return "google";
  return "openai-compatible";
}

export async function POST(req: Request) {
  let body: TestRequestBody;
  try {
    body = (await req.json()) as TestRequestBody;
  } catch {
    return Response.json({ ok: false, status: 400, error: "Malformed JSON body." }, { status: 400 });
  }

  const protocol = normalizeProtocol(body.protocol);
  const apiKey = (body.apiKey ?? "").trim();
  const modelId = (body.modelId ?? "").trim();
  const rawBaseUrl = (body.baseUrl ?? "").trim();

  if (!modelId) {
    return Response.json({ ok: false, status: 400, error: "Enter a model id." }, { status: 400 });
  }
  if (!rawBaseUrl) {
    return Response.json({ ok: false, status: 400, error: "Enter a base URL." }, { status: 400 });
  }

  const rejection = validateProviderBaseUrl(rawBaseUrl, process.env.NODE_ENV === "production");
  if (rejection) {
    return Response.json({ ok: false, status: 400, error: rejection }, { status: 400 });
  }

  const result = await probeProviderEndpoint(
    {
      protocol,
      baseUrl: new URL(rawBaseUrl).toString(),
      apiKey,
      modelId,
      timeoutMs: PROBE_TIMEOUT_MS,
    },
    ssrfSafeFetch,
  );

  return Response.json(result, { status: 200 });
}
