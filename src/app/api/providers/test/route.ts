// Live provider probe for the mandatory verified-key gate.
//
// Pure and stateless: no cookies, no session, no vault, no disk. The key arrives in the
// request body, is used for exactly one upstream call, and is never logged, echoed back
// or persisted. The response carries only a verdict, a latency and the model id.

export const maxDuration = 15;

/** Upstream probe budget. Kept well inside `maxDuration` so we always answer with JSON. */
const PROBE_TIMEOUT_MS = 5000;

type Protocol = "openai-compatible" | "anthropic" | "google";

interface TestRequestBody {
  protocol?: string;
  baseUrl?: string;
  apiKey?: string;
  modelId?: string;
}

function normalizeProtocol(raw: string | undefined): Protocol {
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
    // Local development: allow loopback over plain HTTP for local model runtimes, and
    // still refuse the cloud metadata address, which is never a model endpoint.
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
  // IPv6 unique-local (fc00::/7) and link-local (fe80::/10)
  if (/^(f[cd][0-9a-f]{2}):/i.test(host) || /^fe[89ab][0-9a-f]:/i.test(host)) {
    return "Private IPv6 address ranges are not reachable from the deployment.";
  }

  return null;
}

/** Per-protocol probe: a one-token completion is the only call that proves a key works. */
function buildProbe(
  protocol: Protocol,
  baseUrl: string,
  apiKey: string,
  modelId: string,
): { url: string; init: RequestInit } {
  const root = baseUrl.replace(/\/+$/, "");

  if (protocol === "anthropic") {
    return {
      url: `${root}/messages`,
      init: {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          "x-api-key": apiKey,
          "anthropic-version": "2023-06-01",
        },
        body: JSON.stringify({
          model: modelId,
          max_tokens: 1,
          messages: [{ role: "user", content: "Hi" }],
        }),
      },
    };
  }

  if (protocol === "google") {
    return {
      url: `${root}/models/${encodeURIComponent(modelId)}:generateContent?key=${encodeURIComponent(apiKey)}`,
      init: {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          contents: [{ role: "user", parts: [{ text: "Hi" }] }],
          generationConfig: { maxOutputTokens: 1 },
        }),
      },
    };
  }

  return {
    url: `${root}/chat/completions`,
    init: {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        ...(apiKey ? { Authorization: `Bearer ${apiKey}` } : {}),
      },
      body: JSON.stringify({
        model: modelId,
        max_tokens: 1,
        messages: [{ role: "user", content: "Hi" }],
      }),
    },
  };
}

/** Pulls the clearest sentence out of an upstream error body without echoing the key. */
function readUpstreamError(text: string): string {
  try {
    const parsed = JSON.parse(text) as {
      error?: { message?: string } | string;
      message?: string;
    };
    if (typeof parsed.error === "string") return parsed.error;
    if (parsed.error?.message) return parsed.error.message;
    if (parsed.message) return parsed.message;
  } catch {
    // Not JSON — fall through to the raw snippet.
  }
  return text.slice(0, 180).trim() || "Provider rejected the request.";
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

  const probe = buildProbe(protocol, url.toString(), apiKey, modelId);
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), PROBE_TIMEOUT_MS);
  const startedAt = Date.now();

  try {
    const res = await fetch(probe.url, { ...probe.init, signal: controller.signal, cache: "no-store" });
    const latencyMs = Date.now() - startedAt;

    if (res.ok) {
      return Response.json({ ok: true, latencyMs, model: modelId });
    }

    const text = await res.text().catch(() => "");
    return Response.json(
      { ok: false, status: res.status, latencyMs, error: readUpstreamError(text) },
      { status: 200 },
    );
  } catch (err) {
    const aborted = err instanceof Error && err.name === "AbortError";
    return Response.json(
      {
        ok: false,
        status: aborted ? 504 : 502,
        latencyMs: Date.now() - startedAt,
        error: aborted
          ? `No response within ${PROBE_TIMEOUT_MS / 1000}s — check the base URL is reachable.`
          : `Could not reach ${url.host}: ${err instanceof Error ? err.message : "network error"}`,
      },
      { status: 200 },
    );
  } finally {
    clearTimeout(timer);
  }
}
