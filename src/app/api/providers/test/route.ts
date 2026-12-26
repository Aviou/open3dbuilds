// Live provider probe for the mandatory verified-key gate.
//
// Pure and stateless: no cookies, no session, no vault, no disk. The key arrives in the
// request body, is used for exactly one upstream probe (with automatic dialect retry for
// newer OpenAI GPT/reasoning models), and is never logged, echoed back or persisted.

import { probeProviderEndpoint, type ProbeProtocol } from "@/lib/ai/provider-probe";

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

// --- SSRF guard ------------------------------------------------------------------------
//
// In production this route must never be usable as a proxy into the deployment's own
// network or a cloud metadata service. Locally the opposite is true: Ollama, LM Studio and
// vLLM all live on http://localhost, and testing them is the whole point.

const PRIVATE_V4 = [
  { label: "loopback", test: (o: number[]) => o[0] === 127 },
  { label: "private 10.0.0.0/8", test: (o: number[]) => o[0] === 10 },
  { label: "private 172.16.0.0/12", test: (o: number[]) => o[0] === 172 && o[1] >= 16 && o[1] <= 31 },
  { label: "private 192.168.0.0/16", test: (o: number[]) => o[0] === 192 && o[1] === 168 },
  { label: "link-local 169.254.0.0/16", test: (o: number[]) => o[0] === 169 && o[1] === 254 },
  { label: "this-network 0.0.0.0/8", test: (o: number[]) => o[0] === 0 },
  { label: "carrier-grade NAT 100.64.0.0/10", test: (o: number[]) => o[0] === 100 && o[1] >= 64 && o[1] <= 127 },
];

function ipv4Octets(host: string): number[] | null {
  const m = /^(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})$/.exec(host);
  if (!m) return null;
  const octets = m.slice(1).map(Number);
  return octets.every((o) => o >= 0 && o <= 255) ? octets : null;
}

/** Returns a human-readable reason when the URL must be refused, else null. */
function ssrfRejection(url: URL, isProduction: boolean): string | null {
  if (url.protocol !== "https:" && url.protocol !== "http:") {
    return `Unsupported URL scheme "${url.protocol}". Use https://.`;
  }

  const host = url.hostname.toLowerCase().replace(/^\[|\]$/g, "");
  const isLocalName = host === "localhost" || host.endsWith(".localhost") || host === "::1" || host === "0:0:0:0:0:0:0:1";
  const octets = ipv4Octets(host);

  if (!isProduction) {
    if (host === "169.254.169.254" || host === "metadata.google.internal") {
      return "Cloud metadata addresses are never a model endpoint.";
    }
    return null;
  }

  if (url.protocol !== "https:") {
    return "Only https:// endpoints are allowed in production.";
  }
  if (isLocalName) {
    return "Loopback hosts are not reachable from the deployment. Run open3dbuilds locally to test a local model.";
  }
  if (host === "169.254.169.254" || host === "metadata.google.internal") {
    return "Cloud metadata addresses are never a model endpoint.";
  }
  if (octets) {
    for (const range of PRIVATE_V4) {
      if (range.test(octets)) {
        return `Private address range (${range.label}) is not reachable from the deployment.`;
      }
    }
  }
  if (/^(f[cd][0-9a-f]{2}):/i.test(host) || /^fe[89ab][0-9a-f]:/i.test(host)) {
    return "Private IPv6 address ranges are not reachable from the deployment.";
  }

  return null;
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

  let url: URL;
  try {
    url = new URL(rawBaseUrl);
  } catch {
    return Response.json(
      { ok: false, status: 400, error: `"${rawBaseUrl}" is not a valid URL.` },
      { status: 400 },
    );
  }

  const rejection = ssrfRejection(url, process.env.NODE_ENV === "production");
  if (rejection) {
    return Response.json({ ok: false, status: 400, error: rejection }, { status: 400 });
  }

  const result = await probeProviderEndpoint({
    protocol,
    baseUrl: url.toString(),
    apiKey,
    modelId,
    timeoutMs: PROBE_TIMEOUT_MS,
  });

  return Response.json(result, { status: 200 });
}
