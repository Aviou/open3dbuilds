// Provider probe & OpenAI model capability helpers.
// Keeps `/api/providers/test`, model routing, and structured output compatible with
// newer OpenAI GPT/reasoning models (`gpt-5*`, `gpt-6*`, `o1*`, `o3*`, `o4*`, `-pro`, `-codex`)
// as well as legacy OpenAI-compatible gateways, Anthropic, and Google Gemini.

export type ProbeProtocol = "openai-compatible" | "anthropic" | "google";

// --- SSRF guard shared across ALL BYOK AI routes ---------------------------------------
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

/**
 * Checks whether a literal IPv4 or IPv6 address (including IPv4-mapped IPv6 like
 * `::ffff:127.0.0.1` or `::ffff:7f00:1`, loopback `::1`, unspecified `::`, ULA `fc00::/7`,
 * link-local `fe80::/10`, multicast `ff00::/8`) belongs to a private/non-routable range.
 * Returns a human-readable rejection label, or `null` if publicly routable.
 */
export function classifyPrivateIpAddress(rawIp: string): string | null {
  const ip = rawIp.trim().toLowerCase().replace(/^\[|\]$/g, "").split("%")[0];
  if (!ip) return "empty IP address";

  const v4 = ipv4Octets(ip);
  if (v4) {
    for (const range of PRIVATE_V4) {
      if (range.test(v4)) return range.label;
    }
    if (v4[0] >= 224) return "multicast/reserved IPv4";
    return null;
  }

  // IPv6 checks
  if (!ip.includes(":")) return null;
  if (ip === "::" || ip === "::1" || /^0+(:0+)*(:0*1)?$/.test(ip)) {
    return "IPv6 loopback/unspecified";
  }

  // IPv4-mapped IPv6 in dotted form: ::ffff:127.0.0.1 or 0:0:0:0:0:ffff:127.0.0.1
  const mappedDotted = /(?:^|:)ffff:(\d{1,3}\.\d{1,3}\.\d{1,3}\.\d{1,3})$/.exec(ip);
  if (mappedDotted) {
    return classifyPrivateIpAddress(mappedDotted[1]) ?? "IPv4-mapped IPv6";
  }

  // IPv4-mapped IPv6 in normalized hex form (what Node's URL parser produces!): ::ffff:7f00:1
  const mappedHex = /(?:^|:)ffff:([0-9a-f]{1,4}):([0-9a-f]{1,4})$/.exec(ip);
  if (mappedHex) {
    const hi = parseInt(mappedHex[1], 16);
    const lo = parseInt(mappedHex[2], 16);
    const octs = [(hi >> 8) & 0xff, hi & 0xff, (lo >> 8) & 0xff, lo & 0xff];
    for (const range of PRIVATE_V4) {
      if (range.test(octs)) return `IPv4-mapped ${range.label}`;
    }
    if (octs[0] >= 224) return "IPv4-mapped multicast/reserved";
    return null;
  }

  // IPv4-compatible IPv6 (deprecated ::127.0.0.1 / ::7f00:1)
  const compatDotted = /^::(\d{1,3}\.\d{1,3}\.\d{1,3}\.\d{1,3})$/.exec(ip);
  if (compatDotted) {
    return classifyPrivateIpAddress(compatDotted[1]) ?? "IPv4-compatible IPv6";
  }

  // Unique local (fc00::/7), link-local (fe80::/10), site-local (fec0::/10), multicast (ff00::/8)
  const firstHextet = ip.split(":")[0];
  if (firstHextet) {
    const val = parseInt(firstHextet, 16);
    if (Number.isFinite(val)) {
      if ((val & 0xfe00) === 0xfc00) return "IPv6 unique-local fc00::/7";
      if ((val & 0xffc0) === 0xfe80) return "IPv6 link-local fe80::/10";
      if ((val & 0xffc0) === 0xfec0) return "IPv6 site-local fec0::/10";
      if ((val & 0xff00) === 0xff00) return "IPv6 multicast ff00::/8";
    }
  }
  return null;
}

/**
 * Validates a user-supplied provider base URL against SSRF / cloud-metadata access.
 * Returns a human-readable rejection string if disallowed, else `null`.
 */
export function validateProviderBaseUrl(rawUrl: string, isProduction = process.env.NODE_ENV === "production"): string | null {
  let url: URL;
  try {
    url = new URL(rawUrl);
  } catch {
    return `"${rawUrl}" is not a valid URL.`;
  }

  if (url.protocol !== "https:" && url.protocol !== "http:") {
    return `Unsupported URL scheme "${url.protocol}". Use https://.`;
  }

  const host = url.hostname.toLowerCase().replace(/^\[|\]$/g, "");
  const isLocalName =
    host === "localhost" ||
    host.endsWith(".localhost") ||
    host === "ip6-localhost" ||
    host === "ip6-loopback" ||
    host.endsWith(".internal") ||
    host.endsWith(".local");

  if (
    host === "169.254.169.254" ||
    host === "metadata.google.internal" ||
    host === "metadata.goog" ||
    /^::ffff:(?:169\.254\.169\.254|a9fe:a9fe)$/.test(host)
  ) {
    return "Cloud metadata addresses are never a model endpoint.";
  }

  if (!isProduction) {
    return null;
  }

  if (url.protocol !== "https:") {
    return "Only https:// endpoints are allowed in production.";
  }
  if (isLocalName) {
    return "Loopback/internal hosts are not reachable from the deployment. Run open3dbuilds locally to test a local model.";
  }
  // Reject non-dotted integer / hex IPv4 literals if any bypassed URL normalization
  if (/^(0x[0-9a-f]+|\d+)$/i.test(host)) {
    return "Numeric IP literals are not allowed as provider endpoints.";
  }
  const privateLabel = classifyPrivateIpAddress(host);
  if (privateLabel) {
    return `Private address range (${privateLabel}) is not reachable from the deployment.`;
  }

  return null;
}

/**
 * Newer OpenAI models (`o1*`, `o3*`, `o4*`, `gpt-5*`, `gpt-6*`) reject `max_tokens` with
 * HTTP 400 and require `max_completion_tokens` instead.
 */
export function usesMaxCompletionTokens(modelId: string): boolean {
  const m = modelId.trim();
  return /(^|\/)(o[1-9]($|-)|gpt-5|gpt-6)/i.test(m);
}

/**
 * Models served exclusively via OpenAI's `/v1/responses` endpoint rather than `/v1/chat/completions`.
 */
export function isResponsesOnlyModel(modelId: string): boolean {
  const m = modelId.trim();
  return /(^|\/)(gpt-5(\.\d+)?-(pro|codex)|o[13]-pro|codex-mini-latest)/i.test(m);
}

/**
 * Reasoning & newer OpenAI GPT families reject non-default `temperature` (only default 1 is accepted).
 */
export function supportsCustomTemperature(modelId: string): boolean {
  const m = modelId.trim();
  if (!m) return true;
  return !/(^|\/)(o[1-9]($|-)|gpt-5|gpt-6)/i.test(m);
}

export type OpenAiProbeMode = "max_tokens" | "max_completion_tokens" | "no_limit" | "responses";

export function buildProviderProbe(
  protocol: ProbeProtocol,
  baseUrl: string,
  apiKey: string,
  modelId: string,
  openAiMode?: OpenAiProbeMode,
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
          generationConfig: { maxOutputTokens: 16 },
        }),
      },
    };
  }

  const mode: OpenAiProbeMode =
    openAiMode ??
    (isResponsesOnlyModel(modelId) && /api\.openai\.com/i.test(root)
      ? "responses"
      : usesMaxCompletionTokens(modelId)
        ? "max_completion_tokens"
        : "max_tokens");

  const headers: Record<string, string> = {
    "Content-Type": "application/json",
    ...(apiKey ? { Authorization: `Bearer ${apiKey}` } : {}),
  };

  if (mode === "responses") {
    return {
      url: `${root}/responses`,
      init: {
        method: "POST",
        headers,
        body: JSON.stringify({
          model: modelId,
          input: "Hi",
          max_output_tokens: 16,
        }),
      },
    };
  }

  const payload: Record<string, unknown> = {
    model: modelId,
    messages: [{ role: "user", content: "Hi" }],
  };
  if (mode === "max_completion_tokens") {
    payload.max_completion_tokens = 16;
  } else if (mode === "max_tokens") {
    payload.max_tokens = 16;
  }

  return {
    url: `${root}/chat/completions`,
    init: {
      method: "POST",
      headers,
      body: JSON.stringify(payload),
    },
  };
}

/** Pulls the clearest sentence out of an upstream error body without echoing the key. */
export function readUpstreamError(text: string): string {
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

export interface ProbeResult {
  ok: boolean;
  status?: number;
  latencyMs: number;
  model?: string;
  error?: string;
}

/**
 * Executes a live provider probe with automatic fallback across OpenAI parameter dialects:
 * - `max_tokens` <-> `max_completion_tokens` <-> no token cap on HTTP 400 parameter mismatch
 * - `/chat/completions` -> `/responses` on HTTP 400/404 for Responses-API-only GPT models
 */
export async function probeProviderEndpoint(
  opts: {
    protocol: ProbeProtocol;
    baseUrl: string;
    apiKey: string;
    modelId: string;
    timeoutMs?: number;
  },
  fetchImpl: typeof fetch = fetch,
): Promise<ProbeResult> {
  const timeoutMs = opts.timeoutMs ?? 20_000;
  const startedAt = Date.now();
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);

  const attempt = async (mode?: OpenAiProbeMode): Promise<{ ok: boolean; status: number; errorText: string }> => {
    const probe = buildProviderProbe(opts.protocol, opts.baseUrl, opts.apiKey, opts.modelId, mode);
    const res = await fetchImpl(probe.url, { ...probe.init, signal: controller.signal, cache: "no-store" });
    if (res.ok) return { ok: true, status: res.status, errorText: "" };
    const text = await res.text().catch(() => "");
    return { ok: false, status: res.status, errorText: readUpstreamError(text) };
  };

  try {
    const initialMode: OpenAiProbeMode | undefined =
      opts.protocol === "openai-compatible"
        ? isResponsesOnlyModel(opts.modelId) && /api\.openai\.com/i.test(opts.baseUrl)
          ? "responses"
          : usesMaxCompletionTokens(opts.modelId)
            ? "max_completion_tokens"
            : "max_tokens"
        : undefined;

    let res = await attempt(initialMode);
    if (res.ok) {
      return { ok: true, latencyMs: Date.now() - startedAt, model: opts.modelId };
    }

    // Smart OpenAI-compatible retries for newer GPT / reasoning / Responses-only models
    if (opts.protocol === "openai-compatible" && (res.status === 400 || res.status === 404)) {
      const errLower = res.errorText.toLowerCase();

      // 1. Model requires /v1/responses instead of /v1/chat/completions
      if (
        initialMode !== "responses" &&
        (errLower.includes("v1/responses") ||
          errLower.includes("not a chat model") ||
          errLower.includes("only supported in the responses"))
      ) {
        const retry = await attempt("responses");
        if (retry.ok) return { ok: true, latencyMs: Date.now() - startedAt, model: opts.modelId };
        res = retry;
      }
      // 2. Model rejected `max_tokens` and wants `max_completion_tokens`
      else if (
        initialMode === "max_tokens" &&
        (errLower.includes("max_completion_tokens") ||
          (errLower.includes("max_tokens") && /unsupported|not supported|invalid|unknown/i.test(errLower)))
      ) {
        const retry = await attempt("max_completion_tokens");
        if (retry.ok) return { ok: true, latencyMs: Date.now() - startedAt, model: opts.modelId };
        // Some reasoning models also reject small completion caps; try without a cap
        if (retry.status === 400 && /max_completion_tokens|max_tokens/i.test(retry.errorText)) {
          const retryNoLimit = await attempt("no_limit");
          if (retryNoLimit.ok) return { ok: true, latencyMs: Date.now() - startedAt, model: opts.modelId };
          res = retryNoLimit;
        } else {
          res = retry;
        }
      }
      // 3. Gateway/proxy rejected `max_completion_tokens` and wants `max_tokens` (or no limit)
      else if (
        initialMode === "max_completion_tokens" &&
        (errLower.includes("max_completion_tokens") || /unsupported|unknown|unrecognized/i.test(errLower))
      ) {
        const retry = await attempt("max_tokens");
        if (retry.ok) return { ok: true, latencyMs: Date.now() - startedAt, model: opts.modelId };
        const retryNoLimit = await attempt("no_limit");
        if (retryNoLimit.ok) return { ok: true, latencyMs: Date.now() - startedAt, model: opts.modelId };
        res = retry;
      }
    }

    return {
      ok: false,
      status: res.status,
      latencyMs: Date.now() - startedAt,
      error: res.errorText,
    };
  } catch (err) {
    const aborted = err instanceof Error && err.name === "AbortError";
    let hostLabel = opts.baseUrl;
    try {
      hostLabel = new URL(opts.baseUrl).host;
    } catch {
      // keep raw
    }
    return {
      ok: false,
      status: aborted ? 504 : 502,
      latencyMs: Date.now() - startedAt,
      error: aborted
        ? `No response within ${Math.round(timeoutMs / 1000)}s — check the base URL or model availability.`
        : `Could not reach ${hostLabel}: ${err instanceof Error ? err.message : "network error"}`,
    };
  } finally {
    clearTimeout(timer);
  }
}
