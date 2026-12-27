// Pure stateless BYOK credential model.
//
// There is no account, no server session and no vault: a single verified provider
// endpoint lives in the browser's localStorage and rides along on ephemeral request
// headers. This module is deliberately dependency-free so the landing page can import
// it without pulling in the provider catalog or the AI SDK.

export type ProviderProtocol = "openai" | "anthropic" | "google";

export type AgentRole = "orchestrator" | "sketcher" | "cad_author" | "vision_critic" | "planner";

/**
 * The one provider endpoint open3dbuilds talks to, exactly as persisted in localStorage.
 *
 * `verified` is the gate: it is cleared the moment any field that identifies the endpoint
 * changes, and only a live `POST /api/providers/test` that answered 200 can set it again.
 */
export interface ByokConfig {
  /** Preset id from `providers-catalog.ts`, or `"custom-openai"` / `"custom-anthropic"`. */
  providerId: string;
  /** Human label shown on the API Key pill. */
  providerName: string;
  protocol: ProviderProtocol;
  apiKey: string;
  baseUrl: string;
  modelId: string;
  supportsVision: boolean;
  /** False for local runtimes (Ollama, LM Studio, vLLM) that accept an empty key. */
  requiresKey: boolean;
  maxVisionRounds: number;
  verified: boolean;
  verifiedAt?: number;
  /** Fingerprint of the endpoint that was actually proven to work. */
  verifiedFingerprint?: string;
  /** Per-role model override on the same verified endpoint. */
  roleOverrides: Partial<Record<AgentRole, string>>;
}

export const DEFAULT_BYOK: ByokConfig = {
  providerId: "anthropic",
  providerName: "Anthropic",
  protocol: "anthropic",
  apiKey: "",
  baseUrl: "https://api.anthropic.com/v1",
  modelId: "claude-sonnet-5-6",
  supportsVision: true,
  requiresKey: true,
  maxVisionRounds: 3,
  verified: false,
  roleOverrides: {},
};

/** Fields whose change invalidates a previous live test. */
function fingerprintSource(cfg: ByokConfig): string {
  return [cfg.protocol, cfg.baseUrl.trim().replace(/\/+$/, ""), cfg.modelId.trim(), cfg.apiKey.trim()].join("\u001f");
}

/**
 * Stable non-reversible fingerprint of the endpoint under test.
 *
 * Only ever compared against itself, and never sent anywhere — its job is to notice that
 * the key, model, protocol or base URL moved on since the last successful probe.
 */
export function byokFingerprint(cfg: ByokConfig): string {
  const src = fingerprintSource(cfg);
  let h1 = 0x811c9dc5;
  let h2 = 0x1000193;
  for (let i = 0; i < src.length; i++) {
    const c = src.charCodeAt(i);
    h1 = Math.imul(h1 ^ c, 0x01000193) >>> 0;
    h2 = Math.imul(h2 + c, 0x85ebca6b) >>> 0;
  }
  return `${h1.toString(36)}${h2.toString(36)}`;
}

/** True when a live probe has passed for exactly the endpoint currently configured. */
export function isByokVerified(cfg: ByokConfig | null | undefined): boolean {
  if (!cfg) return false;
  if (!cfg.verified) return false;
  if (cfg.requiresKey && !cfg.apiKey.trim()) return false;
  if (!cfg.baseUrl.trim() || !cfg.modelId.trim()) return false;
  return cfg.verifiedFingerprint === byokFingerprint(cfg);
}

/** Short label for the header pill: `Anthropic · claude-sonnet-5-6`. */
export function byokShortLabel(cfg: ByokConfig): string {
  const model = cfg.modelId.trim().split("/").pop() || cfg.modelId.trim();
  return `${cfg.providerName} · ${model}`;
}

/**
 * Ephemeral request headers. The key is never written to a cookie, a log or disk — it is
 * read out of localStorage, attached to one request, and forgotten.
 */
export function buildByokHeaders(cfg: ByokConfig): Record<string, string> {
  const headers: Record<string, string> = { "Content-Type": "application/json" };
  headers["x-byok-protocol"] = cfg.protocol;
  headers["x-byok-base-url"] = cfg.baseUrl.trim();
  headers["x-byok-model"] = cfg.modelId.trim();
  if (cfg.apiKey.trim()) headers["x-byok-key"] = cfg.apiKey.trim();
  if (cfg.roleOverrides && Object.keys(cfg.roleOverrides).length > 0) {
    const clean: Record<string, string> = {};
    for (const [role, model] of Object.entries(cfg.roleOverrides)) {
      if (typeof model === "string" && model.trim()) {
        clean[role] = model.trim();
      }
    }
    if (Object.keys(clean).length > 0) {
      headers["x-byok-role-overrides"] = JSON.stringify(clean);
    }
  }
  return headers;
}
