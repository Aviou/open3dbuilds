// Stateless Multi-Provider Model Router (Vercel AI SDK v5).
//
// There is exactly one credential source: the ephemeral BYOK headers the browser attaches
// to each request. Nothing is read from a cookie, a session, a vault or disk, so every
// route in this app is pure and safe to run on a serverless runtime with no writable
// filesystem. Keys are used to construct a client and are never logged.

import { createAnthropic } from "@ai-sdk/anthropic";
import { createOpenAI } from "@ai-sdk/openai";
import { createGoogleGenerativeAI } from "@ai-sdk/google";
import type { LanguageModel } from "ai";
import type { AgentRole, ProviderProtocol } from "./byok";
import {
  classifyPrivateIpAddress,
  isResponsesOnlyModel,
  validateProviderBaseUrl,
} from "./provider-probe";

/**
 * Server-side SSRF-hardened fetch wrapper: validates URL syntax/literal IPs AND resolves DNS
 * A/AAAA records in production so hostnames pointing to loopback/RFC1918/metadata/private IPv6
 * (DNS rebinding / internal domains) are blocked before any socket opens.
 */
export const ssrfSafeFetch: typeof fetch = async (input, init) => {
  const rawUrl = typeof input === "string" ? input : input instanceof URL ? input.toString() : input.url;
  const isProd = process.env.NODE_ENV === "production";
  const urlErr = validateProviderBaseUrl(rawUrl, isProd);
  if (urlErr) {
    throw new Error(`Blocked provider URL: ${urlErr}`);
  }
  if (isProd) {
    const parsed = new URL(rawUrl);
    const host = parsed.hostname.toLowerCase().replace(/^\[|\]$/g, "");
    if (!classifyPrivateIpAddress(host)) {
      try {
        const dns = await import("node:dns/promises");
        const addrs = await dns.lookup(host, { all: true });
        for (const rec of addrs) {
          const priv = classifyPrivateIpAddress(rec.address);
          if (priv) {
            throw new Error(`Blocked provider host "${host}": resolves to private address (${priv}).`);
          }
        }
      } catch (err) {
        if (err instanceof Error && err.message.startsWith("Blocked provider host")) {
          throw err;
        }
        // DNS failure will fail cleanly in fetch below
      }
    }
  }
  return fetch(input, init);
};

export type { AgentRole, ProviderProtocol };

/** The verified endpoint, reconstructed from one request's headers. */
export interface ByokHeaderConfig {
  protocol: ProviderProtocol;
  apiKey: string;
  baseUrl: string;
  modelId: string;
  supportsVision: boolean;
  /** Per-role model override on the same endpoint. */
  overrides?: Partial<Record<AgentRole, string>>;
}

export interface ResolvedModel {
  model: LanguageModel;
  provider: string;
  modelId: string;
  supportsVision: boolean;
  source: "byok_header";
}

const DEFAULT_BASE_URL: Record<ProviderProtocol, string> = {
  openai: "https://api.openai.com/v1",
  anthropic: "https://api.anthropic.com/v1",
  google: "https://generativelanguage.googleapis.com/v1beta",
};

function createLanguageModelForProvider(
  protocol: ProviderProtocol,
  apiKey: string,
  baseUrl: string,
  modelId: string,
): LanguageModel {
  // Local runtimes (Ollama, LM Studio, vLLM) accept any bearer token; the SDK still wants one.
  const effectiveKey = apiKey.trim() || "local-key";
  const cleanUrl = baseUrl.trim().replace(/\/+$/, "");

  // Enforce SSRF guard on ALL AI routes, not just /api/providers/test.
  if (cleanUrl) {
    const ssrfErr = validateProviderBaseUrl(cleanUrl, process.env.NODE_ENV === "production");
    if (ssrfErr) {
      throw new Error(`Blocked provider base URL: ${ssrfErr}`);
    }
  }

  if (protocol === "anthropic") {
    const isDefault = !cleanUrl || cleanUrl === DEFAULT_BASE_URL.anthropic;
    const client = createAnthropic({
      apiKey: effectiveKey,
      fetch: ssrfSafeFetch,
      ...(isDefault ? {} : { baseURL: cleanUrl }),
    });
    return client(modelId);
  }

  if (protocol === "google") {
    const isDefault = !cleanUrl || cleanUrl.includes("generativelanguage.googleapis.com");
    const client = createGoogleGenerativeAI({
      apiKey: effectiveKey,
      fetch: ssrfSafeFetch,
      ...(isDefault ? {} : { baseURL: cleanUrl }),
    });
    return client(modelId);
  }

  // OpenAI & every OpenAI-compatible endpoint (DeepSeek, xAI, Qwen, Kimi, GLM, Groq,
  // Together, SiliconFlow, OpenRouter, Vercel AI Gateway, Ollama, LM Studio, vLLM, custom).
  // Official OpenAI Responses-only models (`gpt-5-pro`, `gpt-5-codex`, `o3-pro`) route via
  // `.responses()`; everything else targets `/v1/chat/completions`, which all providers implement.
  const isDefault = !cleanUrl || cleanUrl === DEFAULT_BASE_URL.openai;
  const client = createOpenAI({
    apiKey: effectiveKey,
    fetch: ssrfSafeFetch,
    ...(isDefault ? {} : { baseURL: cleanUrl }),
  });
  if (isDefault && isResponsesOnlyModel(modelId)) {
    return client.responses(modelId);
  }
  return client.chat(modelId);
}

function normalizeProtocol(raw: string | null | undefined): ProviderProtocol {
  if (raw === "anthropic" || raw === "google") return raw;
  return "openai";
}

/** Reads the verified endpoint out of one request's ephemeral BYOK headers. */
export function extractByokFromRequest(
  req: Request,
  bodyMeta?: {
    customModelId?: string;
    customSupportsVision?: boolean;
    overrides?: ByokHeaderConfig["overrides"];
  },
): ByokHeaderConfig {
  const h = req.headers;
  const protocol = normalizeProtocol(h.get("x-byok-protocol"));
  let headerOverrides: ByokHeaderConfig["overrides"] | undefined;
  const rawOverrides = h.get("x-byok-role-overrides");
  if (rawOverrides) {
    try {
      const parsed = JSON.parse(rawOverrides);
      if (parsed && typeof parsed === "object" && !Array.isArray(parsed)) {
        headerOverrides = parsed as ByokHeaderConfig["overrides"];
      }
    } catch {
      // Ignore malformed override header
    }
  }
  const mergedOverrides =
    headerOverrides || bodyMeta?.overrides
      ? { ...(headerOverrides ?? {}), ...(bodyMeta?.overrides ?? {}) }
      : undefined;
  return {
    protocol,
    apiKey: h.get("x-byok-key")?.trim() ?? "",
    baseUrl: h.get("x-byok-base-url")?.trim() || DEFAULT_BASE_URL[protocol],
    modelId: h.get("x-byok-model")?.trim() || bodyMeta?.customModelId?.trim() || "",
    // Anthropic, OpenAI and Gemini are all multimodal; an OpenAI-compatible endpoint only
    // claims vision when the client said so.
    supportsVision:
      protocol !== "openai" ? true : Boolean(bodyMeta?.customSupportsVision),
    overrides: mergedOverrides,
  };
}

/** True when this request carries a usable endpoint. */
export function hasByokCredentials(cfg: ByokHeaderConfig): boolean {
  return Boolean(cfg.modelId && cfg.baseUrl);
}

export function listConfiguredProviders(
  cfg: ByokHeaderConfig,
): Array<{ provider: string; vision: boolean; source: "byok_header" }> {
  if (!hasByokCredentials(cfg)) return [];
  return [{ provider: cfg.protocol, vision: cfg.supportsVision, source: "byok_header" }];
}

export function resolveModelForRole(role: AgentRole, cfg: ByokHeaderConfig): ResolvedModel {
  if (!hasByokCredentials(cfg)) {
    throw new Error("NO_BYOK_KEY");
  }
  const modelId = cfg.overrides?.[role]?.trim() || cfg.modelId;
  return {
    model: createLanguageModelForProvider(cfg.protocol, cfg.apiKey, cfg.baseUrl, modelId),
    provider: cfg.protocol,
    modelId,
    supportsVision: cfg.supportsVision,
    source: "byok_header",
  };
}
