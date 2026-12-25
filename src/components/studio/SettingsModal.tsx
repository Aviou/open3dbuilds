"use client";

// Spec 05 §3D: 640px Centered Settings Modal with:
// 1. General tab: Trackpad/Mouse toggle, 3 visual gesture cards, 5 CAD navigation presets, Units
// 2. Shortcuts tab: Complete 30-shortcut industrial CAD reference table + toggle
// 3. AI tab: a short summary of the verified BYOK endpoint plus a jump into the focused
//    API Key modal, which owns provider selection and the live `Test & Save` probe.
//
// Dynamically imported and mounted only while open, so the landing page ships none of it.

import React from "react";
import { Github, KeyRound, Keyboard, ShieldCheck, Sliders, X } from "lucide-react";
import { useWorkbenchStore, type CadNavPreset } from "@/stores/useWorkbenchStore";
import { isByokVerified } from "@/lib/ai/byok";

const PRESET_GESTURES: Record<
  CadNavPreset,
  {
    label: string;
    trackpad: { rotate: string; pan: string; zoom: string };
    mouse: { rotate: string; pan: string; zoom: string };
  }
> = {
  default: {
    label: "Default",
    trackpad: {
      rotate: "Click & drag or Shift + swipe",
      pan: "Two-finger swipe or Shift + drag",
      zoom: "Pinch to zoom",
    },
    mouse: {
      rotate: "Left-drag to orbit",
      pan: "Right-drag to pan",
      zoom: "Scroll wheel to zoom",
    },
  },
  onshape: {
    label: "Onshape",
    trackpad: {
      rotate: "Right-click & drag",
      pan: "Two-finger swipe / Ctrl + drag",
      zoom: "Pinch or scroll",
    },
    mouse: {
      rotate: "Right-drag to rotate",
      pan: "Middle-drag to pan",
      zoom: "Scroll wheel to zoom",
    },
  },
  solidworks: {
    label: "SolidWorks",
    trackpad: {
      rotate: "Middle-drag (free tumble)",
      pan: "Ctrl + middle-drag",
      zoom: "Pinch or scroll",
    },
    mouse: {
      rotate: "Middle-drag (free tumble)",
      pan: "Ctrl + middle-drag",
      zoom: "Scroll wheel to zoom",
    },
  },
  nx: {
    label: "NX",
    trackpad: {
      rotate: "Middle-drag to rotate",
      pan: "Shift + middle-drag",
      zoom: "Pinch or scroll",
    },
    mouse: {
      rotate: "Middle-drag to rotate",
      pan: "Shift + middle-drag",
      zoom: "Scroll wheel to zoom",
    },
  },
  catia: {
    label: "CATIA",
    trackpad: {
      rotate: "Middle + right chord drag",
      pan: "Middle-drag to pan",
      zoom: "Pinch or scroll",
    },
    mouse: {
      rotate: "Middle + right chord drag",
      pan: "Middle-drag to pan",
      zoom: "Scroll wheel to zoom",
    },
  },
};

const SHORTCUTS_LIST: Array<{ group: string; items: Array<[string, string]> }> = [
  {
    group: "Core Tools",
    items: [
      ["Select / Orbit", "V"],
      ["Measure (priority snap)", "M"],
      ["Edit by hand (Blueprint)", "E"],
      ["Pin spatial comment", "C"],
      ["Back to Select / Cancel", "Esc"],
      ["Play / Pause simulation", "Space"],
    ],
  },
  {
    group: "Inspection & Visibility",
    items: [
      ["Section cut (±45° hatch)", "X"],
      ["Explode assembly", "Shift+E"],
      ["Transparency (X-Ray)", "Shift+T"],
      ["Hide selected part", "H"],
      ["Show all hidden parts", "Shift+H"],
      ["Isolate selected part", "I"],
    ],
  },
  {
    group: "Standard Views",
    items: [
      ["Front view", "1"],
      ["Top view", "2"],
      ["Right view", "3"],
      ["Home isometric", "4"],
      ["Back view", "5"],
      ["Left view", "6"],
      ["Bottom view", "7"],
      ["Reset camera", "0"],
      ["Fit to safe frame", "F"],
      ["Zoom to selection", "Z"],
      ["Look at face", "N"],
    ],
  },
  {
    group: "Blueprint Sketch & Edit",
    items: [
      ["Rectangle / Fillet", "R"],
      ["Circle", "O"],
      ["Line", "L"],
      ["Add FEA force", "A"],
      ["Step backward (Build it)", "←"],
      ["Step forward (Build it)", "→"],
      ["Delete / Details", "Backspace / Enter"],
    ],
  },
];

export function SettingsModal() {
  const open = useWorkbenchStore((s) => s.settingsModalOpen);
  const close = useWorkbenchStore((s) => s.closeSettingsModal);
  const activeTab = useWorkbenchStore((s) => s.settingsTab);
  const openTab = useWorkbenchStore((s) => s.openSettingsModal);
  const navPreset = useWorkbenchStore((s) => s.navPreset);
  const setNavPreset = useWorkbenchStore((s) => s.setNavPreset);
  const inputDevice = useWorkbenchStore((s) => s.inputDevice);
  const setInputDevice = useWorkbenchStore((s) => s.setInputDevice);
  const unitSystem = useWorkbenchStore((s) => s.unitSystem);
  const setUnitSystem = useWorkbenchStore((s) => s.setUnitSystem);
  const letterShortcutsEnabled = useWorkbenchStore((s) => s.letterShortcutsEnabled);
  const setLetterShortcutsEnabled = useWorkbenchStore((s) => s.setLetterShortcutsEnabled);
  const byok = useWorkbenchStore((s) => s.byok);
  const updateByok = useWorkbenchStore((s) => s.updateByok);
  const openApiKeyModal = useWorkbenchStore((s) => s.openApiKeyModal);

  if (!open) return null;

  const gestureSet = PRESET_GESTURES[navPreset][inputDevice];
  const verified = isByokVerified(byok);

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/40 p-4">
      <div
        data-testid="settings-modal"
        className="o3d-drawer relative flex max-h-[86vh] w-full max-w-[640px] flex-col overflow-hidden"
      >
        {/* Top Tab Header */}
        <div className="flex items-center justify-between border-b border-black/8 px-5 py-3">
          <h2 className="text-[15px] font-semibold text-[#000000e6]">Settings</h2>

          <div className="flex items-center rounded-lg bg-black/[0.05] p-0.5 text-[12.5px]">
            <button
              type="button"
              onClick={() => openTab("general")}
              className={`flex h-7 items-center gap-1.5 rounded-md px-3 font-medium ${
                activeTab === "general" ? "bg-white text-[#000000e6] shadow-xs" : "text-[#00000088]"
              }`}
            >
              <Sliders className="h-3.5 w-3.5" />
              <span>General</span>
            </button>
            <button
              type="button"
              data-testid="settings-shortcuts-tab"
              onClick={() => openTab("shortcuts")}
              className={`flex h-7 items-center gap-1.5 rounded-md px-3 font-medium ${
                activeTab === "shortcuts" ? "bg-white text-[#000000e6] shadow-xs" : "text-[#00000088]"
              }`}
            >
              <Keyboard className="h-3.5 w-3.5" />
              <span>Shortcuts (30)</span>
            </button>
            <button
              type="button"
              data-testid="settings-byok-tab"
              onClick={() => openTab("byok")}
              className={`flex h-7 items-center gap-1.5 rounded-md px-3 font-medium ${
                activeTab === "byok" ? "bg-white text-[#000000e6] shadow-xs" : "text-[#00000088]"
              }`}
            >
              <KeyRound className="h-3.5 w-3.5" />
              <span>AI</span>
            </button>
          </div>

          <button
            type="button"
            onClick={close}
            className="flex h-7 w-7 items-center justify-center rounded-lg text-[#00000077] hover:bg-black/5"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        {/* Body */}
        <div className="flex-1 overflow-y-auto p-5">
          {activeTab === "general" && (
            <div className="space-y-5">
              {/* Device underline tabs */}
              <div className="flex items-center gap-4 border-b border-black/8">
                {(["trackpad", "mouse"] as const).map((dev) => (
                  <button
                    key={dev}
                    type="button"
                    onClick={() => setInputDevice(dev)}
                    className={`border-b-2 pb-2 text-[13px] font-medium capitalize transition ${
                      inputDevice === dev
                        ? "border-[#0b0b0b] text-[#000000e6]"
                        : "border-transparent text-[#00000077] hover:text-[#000000cc]"
                    }`}
                  >
                    {dev}
                  </button>
                ))}
              </div>

              {/* 3 Visual Gesture Cards */}
              <div className="grid grid-cols-3 gap-3">
                {[
                  { title: "Rotate", desc: gestureSet.rotate, glyph: "↻" },
                  { title: "Pan", desc: gestureSet.pan, glyph: "✥" },
                  { title: "Zoom", desc: gestureSet.zoom, glyph: "⊕" },
                ].map((card) => (
                  <div
                    key={card.title}
                    className="rounded-xl border border-black/10 bg-[#faf9f5] p-3 text-center"
                  >
                    <div className="mx-auto mb-2 flex h-11 w-11 items-center justify-center rounded-lg border border-black/10 bg-white text-xl text-[#257de0]">
                      {card.glyph}
                    </div>
                    <div className="text-[13px] font-semibold text-[#000000e6]">{card.title}</div>
                    <div className="mt-0.5 text-[11.5px] leading-snug text-[#00000080]">
                      {card.desc}
                    </div>
                  </div>
                ))}
              </div>

              {/* 5 CAD Controls Presets */}
              <div>
                <div className="mb-2 text-[12.5px] font-medium text-[#000000cc]">
                  CAD Controls Preset
                </div>
                <div className="grid grid-cols-5 gap-1 rounded-xl bg-black/[0.05] p-1">
                  {(["default", "onshape", "solidworks", "nx", "catia"] as CadNavPreset[]).map(
                    (preset) => (
                      <button
                        key={preset}
                        type="button"
                        onClick={() => setNavPreset(preset)}
                        className={`h-8 rounded-lg text-[12.5px] font-medium transition ${
                          navPreset === preset
                            ? "bg-white text-[#000000e6] shadow-sm"
                            : "text-[#00000088] hover:text-[#000000e6]"
                        }`}
                      >
                        {PRESET_GESTURES[preset].label}
                      </button>
                    ),
                  )}
                </div>
              </div>

              {/* Units for this design */}
              <div className="flex items-center justify-between border-t border-black/8 pt-4">
                <div>
                  <div className="text-[13px] font-medium text-[#000000e6]">Units for this design</div>
                  <div className="text-[11.5px] text-[#00000077]">
                    Syncs Measure rulers, Section offset, Parts weight, and STL exports
                  </div>
                </div>
                <select
                  value={unitSystem}
                  onChange={(e) => setUnitSystem(e.target.value as "metric" | "imperial")}
                  className="h-8 rounded-lg border border-black/15 bg-white px-2.5 text-[12.5px] font-medium"
                >
                  <option value="metric">Metric (mm / g)</option>
                  <option value="imperial">Imperial (in / oz)</option>
                </select>
              </div>
            </div>
          )}

          {activeTab === "shortcuts" && (
            <div className="space-y-4">
              <div className="flex items-center justify-between rounded-xl bg-[#faf9f5] px-3.5 py-2.5">
                <div>
                  <div className="text-[13px] font-medium text-[#000000e6]">
                    Letter and number keys
                  </div>
                  <div className="text-[11.5px] text-[#00000077]">
                    Single-key CAD shortcuts (disabled automatically while typing in inputs)
                  </div>
                </div>
                <input
                  type="checkbox"
                  checked={letterShortcutsEnabled}
                  onChange={(e) => setLetterShortcutsEnabled(e.target.checked)}
                  className="h-4 w-4 accent-[#257de0]"
                />
              </div>

              <div className="grid grid-cols-2 gap-4">
                {SHORTCUTS_LIST.map((grp) => (
                  <div key={grp.group} className="space-y-1.5">
                    <div className="text-[11px] font-semibold uppercase tracking-wider text-[#00000066]">
                      {grp.group}
                    </div>
                    <div className="divide-y divide-black/6 rounded-xl border border-black/8">
                      {grp.items.map(([label, keycap]) => (
                        <div
                          key={label}
                          className="flex items-center justify-between px-2.5 py-1.5 text-[12px]"
                        >
                          <span className="text-[#000000cc]">{label}</span>
                          <kbd className="rounded-md border border-black/12 bg-[#fafafa] px-1.5 py-0.5 text-[11px] font-semibold text-[#000000cc] font-mono-num">
                            {keycap}
                          </kbd>
                        </div>
                      ))}
                    </div>
                  </div>
                ))}
              </div>
            </div>
          )}

          {activeTab === "byok" && (
            <div className="space-y-4">
              <div
                data-testid="settings-byok-summary"
                className="flex items-center justify-between gap-3 rounded-xl border border-black/10 bg-[#faf9f5] px-3.5 py-3"
              >
                <div className="min-w-0">
                  <div className="flex items-center gap-1.5 text-[13px] font-semibold text-[#000000e6]">
                    {verified && <span className="h-1.5 w-1.5 shrink-0 rounded-full bg-[#10a122]" />}
                    <span className="truncate">
                      {verified ? `${byok.providerName} · ${byok.modelId}` : "No verified provider yet"}
                    </span>
                  </div>
                  <div className="mt-0.5 truncate font-mono-num text-[11.5px] text-[#00000080]">
                    {verified
                      ? `${byok.protocol} · ${byok.baseUrl}`
                      : "Generating or editing 3D models needs a key you have tested."}
                  </div>
                </div>
                <button
                  type="button"
                  data-testid="settings-open-api-key"
                  onClick={() => openApiKeyModal(null)}
                  className="shrink-0 rounded-lg bg-[#0b0b0b] px-3 py-1.5 text-[12px] font-medium text-white hover:bg-[#2a2a2a]"
                >
                  {verified ? "Change key" : "Add API key"}
                </button>
              </div>

              <div className="flex items-start gap-2.5 rounded-xl border border-[#10a122]/25 bg-[#10a122]/[0.06] px-3.5 py-2.5 text-[12px] leading-snug text-[#006c10]">
                <ShieldCheck className="mt-0.5 h-4 w-4 shrink-0" />
                <div>
                  <strong>Zero-storage BYOK:</strong> your key is saved exclusively in this
                  browser&apos;s <code className="font-mono-num">localStorage</code> and passed on one
                  ephemeral request header per call. There are no accounts and nothing is written
                  server-side — see for yourself on{" "}
                  <a
                    href="https://github.com/open3dbuilds/open3dbuilds"
                    target="_blank"
                    rel="noopener noreferrer"
                    className="inline-flex items-center gap-0.5 font-semibold underline underline-offset-2"
                  >
                    <Github className="h-3 w-3" />
                    GitHub
                  </a>
                  .
                </div>
              </div>

              {/* Vision Critique Round Budget */}
              <div className="flex items-center justify-between border-t border-black/8 pt-3">
                <div>
                  <div className="text-[12.5px] font-medium text-[#000000e6]">
                    Max Vision Self-Critique Rounds
                  </div>
                  <div className="text-[11px] text-[#00000077]">
                    2×SSAA 4-view + hatched section-cut automatic refinement loop
                  </div>
                </div>
                <select
                  value={byok.maxVisionRounds}
                  onChange={(e) => updateByok({ maxVisionRounds: Number(e.target.value) })}
                  className="h-8 rounded-lg border border-black/15 bg-white px-2 text-[12.5px] font-mono-num"
                >
                  <option value={1}>1 round (fast)</option>
                  <option value={2}>2 rounds</option>
                  <option value={3}>3 rounds (default)</option>
                  <option value={5}>5 rounds (thorough)</option>
                </select>
              </div>
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
