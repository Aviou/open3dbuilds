"use client";

// The BYOK API Key modal — and the mandatory gate in front of every AI action.
//
// One provider, one key, one model, verified by a live probe. The key is written only to
// this browser's localStorage; `Test & Save` is the only thing that can set `verified`,
// and editing any field that identifies the endpoint clears it again.
//
// Dynamically imported, so neither this modal nor the 20-entry provider catalog is part of
// the landing page's first load.

import React, { useMemo, useState } from "react";
import {
  AlertCircle,
  CheckCircle2,
  Eye,
  EyeOff,
  Github,
  KeyRound,
  Loader2,
  ShieldCheck,
  X,
} from "lucide-react";
import { useWorkbenchStore } from "@/stores/useWorkbenchStore";
import { PROVIDER_PRESETS, type ProviderPreset } from "@/lib/ai/providers-catalog";
import { isByokVerified, type ProviderProtocol } from "@/lib/ai/byok";

const PROTOCOL_LABELS: Array<{ value: ProviderProtocol; label: string }> = [
  { value: "openai", label: "openai-compatible" },
  { value: "anthropic", label: "anthropic" },
  { value: "google", label: "google" },
];

/**
 * Presets offered as one-click chips at the top of the modal.
 *
 * The provider `<select>` already carries all of them, but a collapsed dropdown reads as a
 * single-vendor form: external testers assumed the Anthropic defaults in the key and model
 * fields were the only thing the workbench accepted. These chips make the spread of
 * supported vendors — frontier, Chinese, gateway and local — visible before anything is typed.
 */
const QUICK_PICK_PRESET_IDS = [
  "deepseek",
  "openai",
  "google",
  "qwen",
  "openrouter",
  "ollama",
  "anthropic",
] as const;

/** The wire protocol name `/api/providers/test` expects. */
function probeProtocol(protocol: ProviderProtocol): string {
  return protocol === "openai" ? "openai-compatible" : protocol;
}

function groupedPresets(): Array<{ category: string; presets: ProviderPreset[] }> {
  const order = ["Direct Frontier", "Global & Chinese APIs", "Gateways", "Local & Self-Hosted", "Custom"];
  return order
    .map((category) => ({ category, presets: PROVIDER_PRESETS.filter((p) => p.category === category) }))
    .filter((g) => g.presets.length > 0);
}

function quickPickPresets(): ProviderPreset[] {
  return QUICK_PICK_PRESET_IDS.map((id) => PROVIDER_PRESETS.find((p) => p.presetId === id)).filter(
    (p): p is ProviderPreset => Boolean(p),
  );
}

type TestState =
  | { phase: "idle" }
  | { phase: "testing" }
  | { phase: "ok"; latencyMs: number; model: string }
  | { phase: "error"; message: string; status?: number };

export function ApiKeyModal() {
  const open = useWorkbenchStore((s) => s.apiKeyModalOpen);
  const gateReason = useWorkbenchStore((s) => s.apiKeyGateReason);
  const close = useWorkbenchStore((s) => s.closeApiKeyModal);
  const byok = useWorkbenchStore((s) => s.byok);
  const updateByok = useWorkbenchStore((s) => s.updateByok);
  const markByokVerified = useWorkbenchStore((s) => s.markByokVerified);
  const showToast = useWorkbenchStore((s) => s.showToast);

  const [showKey, setShowKey] = useState(false);
  const [showAdvanced, setShowAdvanced] = useState(false);
  const [test, setTest] = useState<TestState>({ phase: "idle" });

  const groups = useMemo(groupedPresets, []);
  const quickPicks = useMemo(quickPickPresets, []);
  const verified = isByokVerified(byok);

  if (!open) return null;

  const applyPreset = (presetId: string) => {
    const preset = PROVIDER_PRESETS.find((p) => p.presetId === presetId);
    if (!preset) return;
    setTest({ phase: "idle" });
    updateByok({
      providerId: preset.presetId,
      providerName: preset.name,
      protocol: preset.protocol,
      baseUrl: preset.defaultBaseUrl,
      modelId: preset.defaultModel,
      supportsVision: preset.supportsVision,
      requiresKey: preset.requiresKey,
      // Switching provider always demands a fresh live test.
      verified: false,
      verifiedAt: undefined,
      verifiedFingerprint: undefined,
    });
  };

  /** Any edit to an identifying field invalidates the previous probe. */
  const edit = (patch: Parameters<typeof updateByok>[0]) => {
    setTest({ phase: "idle" });
    updateByok(patch);
  };

  const activePreset = PROVIDER_PRESETS.find((p) => p.presetId === byok.providerId);
  const keyMissing = byok.requiresKey && !byok.apiKey.trim();
  const canTest = Boolean(byok.baseUrl.trim() && byok.modelId.trim()) && !keyMissing;

  const handleTestAndSave = async () => {
    setTest({ phase: "testing" });
    try {
      const res = await fetch("/api/providers/test", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          protocol: probeProtocol(byok.protocol),
          baseUrl: byok.baseUrl.trim(),
          apiKey: byok.apiKey.trim(),
          modelId: byok.modelId.trim(),
        }),
      });
      const json = (await res.json()) as {
        ok: boolean;
        latencyMs?: number;
        model?: string;
        status?: number;
        error?: string;
      };

      if (!res.ok || !json.ok) {
        setTest({
          phase: "error",
          message: json.error ?? `Provider returned HTTP ${json.status ?? res.status}.`,
          status: json.status ?? res.status,
        });
        return;
      }

      markByokVerified();
      setTest({ phase: "ok", latencyMs: json.latencyMs ?? 0, model: json.model ?? byok.modelId });
      showToast(`${byok.providerName} connected · ${json.latencyMs ?? 0} ms`);

      // The gate's whole promise: whatever the user was trying to do now actually happens.
      const { flushPendingAction } = await import("@/lib/ai/pending-action");
      useWorkbenchStore.setState({ apiKeyModalOpen: false, apiKeyGateReason: null });
      await flushPendingAction();
    } catch (err) {
      setTest({
        phase: "error",
        message: err instanceof Error ? err.message : "Could not reach /api/providers/test",
      });
    }
  };

  return (
    <div className="fixed inset-0 z-[60] flex items-center justify-center bg-black/45 p-4">
      <div
        data-testid="api-key-modal"
        role="dialog"
        aria-modal="true"
        aria-label="AI provider API key"
        className="o3d-drawer relative flex max-h-[88vh] w-full max-w-[520px] flex-col overflow-hidden"
      >
        <div className="flex items-center justify-between border-b border-black/8 px-5 py-3.5">
          <div className="flex items-center gap-2">
            <KeyRound className="h-4 w-4 text-[#2563eb]" />
            <h2 className="text-[15px] font-semibold text-[#000000e6]">AI Provider API Key</h2>
            {verified && (
              <span className="flex items-center gap-1 rounded-full bg-[#e6f6ee] px-2 py-0.5 text-[11px] font-semibold text-[#0f7a52]">
                <span className="h-1.5 w-1.5 rounded-full bg-[#10a122]" />
                Verified
              </span>
            )}
          </div>
          <button
            type="button"
            data-testid="api-key-modal-close"
            onClick={close}
            aria-label="Close"
            className="flex h-7 w-7 items-center justify-center rounded-lg text-[#00000077] hover:bg-black/5"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        <div className="flex-1 overflow-y-auto px-5 py-4">
          {gateReason && (
            <div
              data-testid="api-key-gate-banner"
              className="mb-4 flex items-start gap-2.5 rounded-xl border border-[#2563eb]/25 bg-[#e7f2fc] px-3.5 py-2.5 text-[12.5px] leading-snug text-[#1757ac]"
            >
              <AlertCircle className="mt-0.5 h-4 w-4 shrink-0" />
              <span>{gateReason}</span>
            </div>
          )}

          <div className="space-y-4">
            {/* Multi-vendor banner — the field defaults below are one preset, not a requirement. */}
            <div
              data-testid="api-key-multivendor-note"
              className="rounded-xl border border-black/10 bg-[#faf9f5] px-3.5 py-3"
            >
              <p className="text-[12.5px] leading-snug text-[#000000b3]">
                <strong className="font-semibold text-[#000000e6]">
                  Bring a key from any of {PROVIDER_PRESETS.length} providers.
                </strong>{" "}
                DeepSeek, OpenAI, Gemini, Qwen, Kimi, Zhipu, xAI, Groq, Together, SiliconFlow,
                OpenRouter, Ollama, LM Studio, Anthropic — or any OpenAI / Anthropic-compatible
                endpoint. Pick one and the key, model and base URL below switch with it.
              </p>
              <div className="mt-2.5 flex flex-wrap gap-1.5">
                {quickPicks.map((p) => {
                  const active = byok.providerId === p.presetId;
                  return (
                    <button
                      key={p.presetId}
                      type="button"
                      data-testid={`api-key-quickpick-${p.presetId}`}
                      aria-pressed={active}
                      onClick={() => applyPreset(p.presetId)}
                      className={
                        active
                          ? "rounded-full border border-[#2563eb] bg-[#2563eb] px-2.5 py-1 text-[11.5px] font-semibold text-white"
                          : "rounded-full border border-black/15 bg-white px-2.5 py-1 text-[11.5px] font-medium text-[#000000aa] transition hover:border-black/30 hover:text-[#000000e6]"
                      }
                    >
                      {p.name}
                    </button>
                  );
                })}
              </div>
            </div>

            {/* Provider preset */}
            <div>
              <label
                htmlFor="byok-provider"
                className="mb-1 block text-[11.5px] font-medium text-[#00000099]"
              >
                Provider <span className="text-[#00000066]">({PROVIDER_PRESETS.length} built-in presets)</span>
              </label>
              <select
                id="byok-provider"
                data-testid="api-key-provider-select"
                value={byok.providerId}
                onChange={(e) => applyPreset(e.target.value)}
                className="h-9 w-full rounded-lg border border-black/15 bg-white px-2.5 text-[13px]"
              >
                {groups.map((g) => (
                  <optgroup key={g.category} label={g.category}>
                    {g.presets.map((p) => (
                      <option key={p.presetId} value={p.presetId}>
                        {p.name}
                      </option>
                    ))}
                  </optgroup>
                ))}
              </select>
              {activePreset && (
                <p className="mt-1 text-[11.5px] leading-snug text-[#00000080]">{activePreset.description}</p>
              )}
            </div>

            {/* API key */}
            <div>
              <div className="mb-1 flex items-center justify-between">
                <label htmlFor="byok-key" className="text-[11.5px] font-medium text-[#00000099]">
                  API Key{!byok.requiresKey && <span className="text-[#00000066]"> (optional for local runtimes)</span>}
                </label>
                <button
                  type="button"
                  onClick={() => setShowKey((v) => !v)}
                  className="flex items-center gap-1 text-[11.5px] text-[#00000080] hover:text-[#000000e6]"
                >
                  {showKey ? <EyeOff className="h-3.5 w-3.5" /> : <Eye className="h-3.5 w-3.5" />}
                  <span>{showKey ? "Hide" : "Show"}</span>
                </button>
              </div>
              <input
                id="byok-key"
                data-testid="api-key-input"
                type={showKey ? "text" : "password"}
                autoComplete="off"
                spellCheck={false}
                value={byok.apiKey}
                onChange={(e) => edit({ apiKey: e.target.value })}
                placeholder={activePreset?.keyPlaceholder ?? "your provider's API key"}
                className="h-9 w-full rounded-lg border border-black/15 bg-white px-2.5 font-mono-num text-[12.5px]"
              />
            </div>

            {/* Model id */}
            <div>
              <label htmlFor="byok-model" className="mb-1 block text-[11.5px] font-medium text-[#00000099]">
                Model ID
              </label>
              <input
                id="byok-model"
                data-testid="api-key-model-input"
                type="text"
                spellCheck={false}
                value={byok.modelId}
                onChange={(e) => edit({ modelId: e.target.value })}
                placeholder={activePreset?.defaultModel ?? "model-id"}
                list="byok-model-suggestions"
                className="h-9 w-full rounded-lg border border-black/15 bg-white px-2.5 font-mono-num text-[12.5px]"
              />
              <datalist id="byok-model-suggestions">
                {(activePreset?.recommendedModels ?? []).map((m) => (
                  <option key={m} value={m} />
                ))}
              </datalist>
            </div>

            {/* Custom base URL + protocol */}
            <div>
              <button
                type="button"
                data-testid="api-key-advanced-toggle"
                onClick={() => setShowAdvanced((v) => !v)}
                className="text-[12px] font-medium text-[#2563eb] hover:underline"
              >
                {showAdvanced ? "Hide" : "Custom base URL & protocol"}
              </button>

              {showAdvanced && (
                <div className="mt-2 grid grid-cols-[1fr_auto] gap-2.5 rounded-xl border border-black/10 bg-[#faf9f5] p-3">
                  <div>
                    <label
                      htmlFor="byok-base-url"
                      className="mb-1 block text-[11px] font-medium text-[#00000099]"
                    >
                      Base URL
                    </label>
                    <input
                      id="byok-base-url"
                      data-testid="api-key-baseurl-input"
                      type="text"
                      spellCheck={false}
                      value={byok.baseUrl}
                      onChange={(e) => edit({ baseUrl: e.target.value })}
                      placeholder="https://api.example.com/v1"
                      className="h-8 w-full rounded-lg border border-black/15 bg-white px-2.5 font-mono-num text-[12px]"
                    />
                  </div>
                  <div>
                    <label
                      htmlFor="byok-protocol"
                      className="mb-1 block text-[11px] font-medium text-[#00000099]"
                    >
                      Protocol
                    </label>
                    <select
                      id="byok-protocol"
                      data-testid="api-key-protocol-select"
                      value={byok.protocol}
                      onChange={(e) => edit({ protocol: e.target.value as ProviderProtocol })}
                      className="h-8 rounded-lg border border-black/15 bg-white px-2 font-mono-num text-[12px]"
                    >
                      {PROTOCOL_LABELS.map((p) => (
                        <option key={p.value} value={p.value}>
                          {p.label}
                        </option>
                      ))}
                    </select>
                  </div>
                  <label className="col-span-2 flex items-center gap-2 text-[12px] text-[#000000aa]">
                    <input
                      type="checkbox"
                      checked={byok.supportsVision}
                      onChange={(e) => updateByok({ supportsVision: e.target.checked })}
                      className="accent-[#257de0]"
                    />
                    <span>This model accepts images (enables the 2×SSAA vision critique loop)</span>
                  </label>
                </div>
              )}
            </div>

            {/* Privacy note */}
            <div className="flex items-start gap-2.5 rounded-xl border border-[#10a122]/25 bg-[#10a122]/[0.06] px-3.5 py-2.5 text-[12px] leading-snug text-[#006c10]">
              <ShieldCheck className="mt-0.5 h-4 w-4 shrink-0" />
              <div>
                <strong>Browser-only, zero sign-up.</strong> Your key is stored in this browser&apos;s{" "}
                <code className="font-mono-num">localStorage</code> and forwarded on one ephemeral request
                header per call. open3dbuilds has no accounts, no database and no server-side storage —{" "}
                <a
                  href="https://github.com/open3dbuilds/open3dbuilds"
                  target="_blank"
                  rel="noopener noreferrer"
                  className="inline-flex items-center gap-0.5 font-semibold underline underline-offset-2"
                >
                  <Github className="h-3 w-3" />
                  read the source
                </a>
                .
              </div>
            </div>
          </div>
        </div>

        {/* Test & Save */}
        <div className="flex items-center justify-between gap-3 border-t border-black/8 px-5 py-3.5">
          <div className="min-w-0 text-[12px]">
            {test.phase === "ok" && (
              <span
                data-testid="api-key-test-ok"
                className="flex items-center gap-1.5 font-medium text-[#0f7a52]"
              >
                <CheckCircle2 className="h-4 w-4" />
                Connected · {test.latencyMs} ms
              </span>
            )}
            {test.phase === "error" && (
              <span
                data-testid="api-key-test-error"
                className="flex items-start gap-1.5 leading-snug text-[#c83839]"
              >
                <AlertCircle className="mt-0.5 h-3.5 w-3.5 shrink-0" />
                <span className="line-clamp-2">{test.message}</span>
              </span>
            )}
            {test.phase === "idle" && verified && (
              <span className="flex items-center gap-1.5 font-medium text-[#0f7a52]">
                <span className="h-1.5 w-1.5 rounded-full bg-[#10a122]" />
                {byok.providerName} · {byok.modelId}
              </span>
            )}
            {test.phase === "idle" && !verified && keyMissing && (
              <span className="text-[#00000077]">Paste a key, then test it.</span>
            )}
          </div>

          <button
            type="button"
            data-testid="api-key-test-save"
            disabled={!canTest || test.phase === "testing"}
            onClick={() => void handleTestAndSave()}
            className="flex h-9 shrink-0 items-center gap-1.5 rounded-xl bg-[#0b0b0b] px-4 text-[13px] font-semibold text-white transition hover:bg-[#2a2a2a] disabled:cursor-not-allowed disabled:bg-black/[0.12] disabled:text-[#00000055]"
          >
            {test.phase === "testing" ? (
              <Loader2 className="h-4 w-4 animate-spin" />
            ) : (
              <KeyRound className="h-4 w-4" />
            )}
            <span>Test &amp; Save</span>
          </button>
        </div>
      </div>
    </div>
  );
}

export default ApiKeyModal;
