"use client";

// Spec 05 §3A: Top Workspace Navigation & Collaboration Bar
// Uses container queries (@container) so Download, API Key, and Mode tabs stay visible
// across 1280px–1920px+ desktop widths, collapsing secondary actions into a More menu
// whenever horizontal space is tight.

import React, { useState } from "react";
import {
  Activity,
  ChevronDown,
  Code2,
  FileUp,
  FolderOpen,
  Github,
  Hammer,
  History,
  KeyRound,
  MapPin,
  MoreHorizontal,
  Play,
  Plus,
  Redo2,
  RotateCcw,
  Save,
  Settings,
  Share2,
  SlidersHorizontal,
  Sparkles,
  Undo2,
} from "lucide-react";
import { useWorkbenchStore, type WorkspaceMode } from "@/stores/useWorkbenchStore";
import { SHOWCASE_ASSEMBLIES, type ShowcaseAssemblyId } from "@/lib/kernel/showcase-assemblies";
import { isByokVerified, byokShortLabel } from "@/lib/ai/byok";
import { GITHUB_REPO_URL } from "@/lib/links";
import { IsoLogoMark } from "./IsoLogoMark";
import { ExportMenu } from "./ExportMenu";
import { CodeEditorModal } from "./CodeEditorModal";

export function TopModeBar() {
  const mode = useWorkbenchStore((s) => s.mode);
  const setMode = useWorkbenchStore((s) => s.setMode);
  const assemblyId = useWorkbenchStore((s) => s.assemblyId);
  const loadShowcaseAssembly = useWorkbenchStore((s) => s.loadShowcaseAssembly);
  const goHome = useWorkbenchStore((s) => s.goHome);
  const activeVersion = useWorkbenchStore((s) => s.activeVersion);
  const versionsDrawerOpen = useWorkbenchStore((s) => s.versionsDrawerOpen);
  const setVersionsDrawerOpen = useWorkbenchStore((s) => s.setVersionsDrawerOpen);
  const activeTool = useWorkbenchStore((s) => s.activeTool);
  const setActiveTool = useWorkbenchStore((s) => s.setActiveTool);
  const pinNotes = useWorkbenchStore((s) => s.pinNotes);
  const openSettingsModal = useWorkbenchStore((s) => s.openSettingsModal);
  const openApiKeyModal = useWorkbenchStore((s) => s.openApiKeyModal);
  const setImportModalOpen = useWorkbenchStore((s) => s.setImportModalOpen);
  const showToast = useWorkbenchStore((s) => s.showToast);
  const setComposerPrefill = useWorkbenchStore((s) => s.setComposerPrefill);
  const byok = useWorkbenchStore((s) => s.byok);
  const projectsDrawerOpen = useWorkbenchStore((s) => s.projectsDrawerOpen);
  const setProjectsDrawerOpen = useWorkbenchStore((s) => s.setProjectsDrawerOpen);
  const hasUnsavedDraft = useWorkbenchStore((s) => s.hasUnsavedDraft);
  const canUndo = useWorkbenchStore((s) => s.canUndo);
  const canRedo = useWorkbenchStore((s) => s.canRedo);
  const undo = useWorkbenchStore((s) => s.undo);
  const redo = useWorkbenchStore((s) => s.redo);
  const commitUnsavedDraft = useWorkbenchStore((s) => s.commitUnsavedDraft);
  const discardUnsavedDraft = useWorkbenchStore((s) => s.discardUnsavedDraft);

  const [newViewOpen, setNewViewOpen] = useState(false);
  const [showcaseOpen, setShowcaseOpen] = useState(false);
  const [moreOpen, setMoreOpen] = useState(false);
  const [mobileModeOpen, setMobileModeOpen] = useState(false);
  const [codeEditorOpen, setCodeEditorOpen] = useState(false);
  // Bumping this counter opens the Export dropdown; each ExportMenu instance owns its own
  // visibility, so Share drives exactly the one in this bar.
  const [exportOpenSignal, setExportOpenSignal] = useState(0);

  const keyVerified = isByokVerified(byok);
  const openPinCount = pinNotes.filter((p) => p.status === "open").length;

  /**
   * Share copies the live URL, then opens the Export dialog: a browser-local CAD draft has
   * no server to publish to, so the honest shareable artifact is the exported package.
   */
  const handleShare = async () => {
    let copied = false;
    if (typeof navigator !== "undefined" && navigator.clipboard) {
      try {
        await navigator.clipboard.writeText(window.location.href);
        copied = true;
      } catch {
        // Clipboard permission denied — the Export dialog below is still the real answer.
      }
    }
    setExportOpenSignal((n) => n + 1);
    showToast(
      copied
        ? "Link copied — export a 3MF/STEP/kit.zip package to share the model itself"
        : "Export a 3MF/STEP/kit.zip package to share the model itself",
    );
  };

  // Hide Stress Test on custom/imported models that declare no load case or clamp constraints.
  const allTabs: Array<{ id: WorkspaceMode; label: string; icon: React.ReactNode }> = [
    { id: "editor", label: "Editor", icon: <SlidersHorizontal className="h-3.5 w-3.5 shrink-0" /> },
    { id: "try_it", label: "Try it", icon: <Play className="h-3.5 w-3.5 shrink-0" /> },
    { id: "build_it", label: "Build it", icon: <Hammer className="h-3.5 w-3.5 shrink-0" /> },
    ...(assemblyId !== "custom"
      ? [{ id: "stress_test" as const, label: "Stress Test", icon: <Activity className="h-3.5 w-3.5 shrink-0" /> }]
      : []),
  ];

  const activeTab = allTabs.find((t) => t.id === mode) ?? allTabs[0];

  return (
    <header className="@container relative z-30 flex h-[45px] shrink-0 items-center justify-between gap-1 @[400px]:gap-1.5 border-b border-black/8 bg-white px-1.5 @[400px]:px-2">
      {/* Left: Home + Mode Switcher (dropdown below 780px header width, segmented tabs above) + Showcase Switcher */}
      <div className="flex min-w-0 flex-1 items-center gap-1">
        <button
          type="button"
          data-testid="home-btn"
          onClick={goHome}
          title="New build — back to the prompt home screen"
          className="flex h-8 shrink-0 items-center gap-1.5 rounded-lg px-1 @[400px]:px-1.5 text-[12.5px] font-medium text-[#000000cc] transition hover:bg-black/5"
        >
          <IsoLogoMark className="h-[18px] w-[18px] shrink-0" />
          <span className="hidden @[1180px]:inline">New</span>
        </button>
        <button
          type="button"
          data-testid="projects-btn"
          onClick={() => setProjectsDrawerOpen(!projectsDrawerOpen)}
          title="My Projects — local IndexedDB library & .o3d.json backup"
          className={`flex h-7 shrink-0 items-center gap-1 rounded-lg px-1.5 text-[12px] font-medium transition ${
            projectsDrawerOpen
              ? "bg-[#e7f2fc] text-[#257de0] ring-1 ring-[#257de0]/30"
              : "text-[#000000aa] hover:bg-black/5"
          }`}
        >
          <FolderOpen className="h-3.5 w-3.5 shrink-0" />
          <span className="hidden @[1240px]:inline">Projects</span>
        </button>
        <div className="hidden @[400px]:block h-5 w-px shrink-0 bg-black/10" />

        {/* Compact Mode dropdown whenever the header container is < 780px (phones, tablets, narrow desktop splits) */}
        <div className="relative @[780px]:hidden">
          <button
            type="button"
            data-testid="mobile-mode-switcher"
            onClick={() => setMobileModeOpen((v) => !v)}
            className="flex h-8 shrink-0 items-center gap-1 @[400px]:gap-1.5 rounded-lg bg-black/[0.05] px-1.5 @[400px]:px-2 text-[11.5px] @[400px]:text-[12px] font-semibold text-[#000000e6] whitespace-nowrap"
          >
            {activeTab.icon}
            <span>{activeTab.label}</span>
            <ChevronDown className="h-3 w-3 opacity-60" />
          </button>
          {mobileModeOpen && (
            <>
              <div className="fixed inset-0 z-40" onClick={() => setMobileModeOpen(false)} />
              <div
                data-testid="mobile-mode-menu"
                className="o3d-capsule absolute left-0 top-9 z-50 w-[180px] p-1.5"
              >
                {allTabs.map((tab) => {
                  const active = mode === tab.id;
                  return (
                    <button
                      key={tab.id}
                      type="button"
                      data-testid={`mobile-mode-item-${tab.id}`}
                      onClick={() => {
                        setMode(tab.id);
                        setMobileModeOpen(false);
                      }}
                      className={`flex w-full items-center gap-2 rounded-lg px-2.5 py-2 text-[13px] font-medium ${
                        active ? "bg-[#e7f2fc] text-[#257de0]" : "text-[#000000dd] hover:bg-black/5"
                      }`}
                    >
                      {tab.icon}
                      <span>{tab.label}</span>
                    </button>
                  );
                })}
              </div>
            </>
          )}
        </div>

        {/* Full Mode Segmented Control (>= 780px header container width) */}
        <div
          role="tablist"
          aria-label="Workspace modes"
          className="hidden @[780px]:flex h-8 shrink-0 items-center rounded-lg bg-black/[0.05] p-0.5"
        >
          {allTabs.map((tab) => {
            const active = mode === tab.id;
            return (
              <button
                key={tab.id}
                type="button"
                role="tab"
                aria-selected={active}
                data-testid={`mode-tab-${tab.id}`}
                onClick={() => setMode(tab.id)}
                className={`flex h-7 shrink-0 items-center gap-1 whitespace-nowrap rounded-[6px] px-1.5 @[1060px]:px-2 text-[12px] @[1060px]:text-[12.5px] font-medium transition-all ${
                  active
                    ? "bg-white text-[#000000e6] shadow-[0_1px_2px_rgba(11,11,11,0.08)]"
                    : "text-[#00000099] hover:text-[#000000e6]"
                }`}
              >
                {tab.icon}
                <span>{tab.label}</span>
              </button>
            );
          })}
        </div>

        {/* New view (+) — shown when header >= 860px */}
        <div className="relative hidden shrink-0 @[860px]:block">
          <button
            type="button"
            data-testid="add-view-btn"
            title="New view"
            onClick={() => setNewViewOpen((v) => !v)}
            className={`flex h-7 w-7 items-center justify-center rounded-lg transition ${
              newViewOpen
                ? "bg-[#e7f2fc] text-[#257de0]"
                : "text-[#00000099] hover:bg-black/5 hover:text-[#000000e6]"
            }`}
          >
            <Plus className="h-4 w-4" />
          </button>
          {newViewOpen && (
            <>
              <div className="fixed inset-0 z-40" onClick={() => setNewViewOpen(false)} />
              <div
                data-testid="add-view-popover"
                className="o3d-capsule absolute left-0 top-9 z-50 w-[238px] p-1.5"
              >
                <button
                  type="button"
                  onClick={() => {
                    setNewViewOpen(false);
                    setMode("try_it");
                  }}
                  className="flex w-full flex-col rounded-lg px-2.5 py-2 text-left hover:bg-black/5"
                >
                  <span className="text-[13px] font-medium text-[#000000e6]">Try it</span>
                  <span className="text-[11.5px] text-[#00000080]">Add another scenario</span>
                </button>
                <button
                  type="button"
                  onClick={() => {
                    setNewViewOpen(false);
                    setMode("build_it");
                  }}
                  className="flex w-full flex-col rounded-lg px-2.5 py-2 text-left hover:bg-black/5"
                >
                  <span className="text-[13px] font-medium text-[#000000e6]">Build it</span>
                  <span className="text-[11.5px] text-[#00000080]">Add another way to build it</span>
                </button>
                <div className="my-1 border-t border-black/8" />
                <button
                  type="button"
                  onClick={() => {
                    setNewViewOpen(false);
                    setComposerPrefill("Create a custom engineering view showing ");
                    showToast("Describe your custom view in the chat composer");
                  }}
                  className="flex w-full flex-col rounded-lg px-2.5 py-2 text-left hover:bg-black/5"
                >
                  <span className="text-[13px] font-medium text-[#000000e6]">Something else…</span>
                  <span className="text-[11.5px] text-[#00000080]">Describe a custom view</span>
                </button>
              </div>
            </>
          )}
        </div>

        {/* Built-in Showcase Assembly Picker — icon-only below 480px container width, truncates cleanly across tablet/desktop */}
        <div className="relative min-w-0 @[780px]:border-l @[780px]:border-black/10 @[780px]:pl-1.5">
          <button
            type="button"
            data-testid="showcase-switcher"
            onClick={() => setShowcaseOpen((v) => !v)}
            title={assemblyId === "custom" ? "Custom Build" : SHOWCASE_ASSEMBLIES[assemblyId].title}
            className="flex h-7 max-w-[96px] @[540px]:max-w-[116px] @[680px]:max-w-[165px] @[780px]:max-w-[115px] @[900px]:max-w-[175px] @[1220px]:max-w-[230px] items-center gap-1 rounded-lg border border-black/10 bg-[#faf9f5] px-1.5 @[480px]:px-2 text-[12px] font-medium text-[#000000cc] hover:bg-black/5"
          >
            <Sparkles className="h-3.5 w-3.5 shrink-0 text-[#d97757]" />
            <span className="hidden @[480px]:inline min-w-0 truncate">
              {assemblyId === "custom" ? "Custom Build" : SHOWCASE_ASSEMBLIES[assemblyId].title}
            </span>
            <ChevronDown className="hidden @[400px]:block h-3 w-3 shrink-0 opacity-60" />
          </button>

          {showcaseOpen && (
            <>
              <div className="fixed inset-0 z-40" onClick={() => setShowcaseOpen(false)} />
              <div
                data-testid="showcase-menu"
                className="o3d-capsule absolute left-0 top-9 z-50 w-[290px] p-1.5"
              >
                <div className="px-2 py-1 text-[10.5px] font-semibold uppercase tracking-wider text-[#00000066]">
                  Built-in Engineered Examples
                </div>
                {(Object.keys(SHOWCASE_ASSEMBLIES) as ShowcaseAssemblyId[]).map((id) => {
                  const def = SHOWCASE_ASSEMBLIES[id];
                  return (
                    <button
                      key={id}
                      type="button"
                      data-testid={`showcase-item-${id}`}
                      onClick={() => {
                        void loadShowcaseAssembly(id);
                        setShowcaseOpen(false);
                      }}
                      className={`flex w-full flex-col rounded-lg px-2.5 py-2 text-left hover:bg-black/5 ${
                        assemblyId === id ? "bg-[#e7f2fc]/70" : ""
                      }`}
                    >
                      <span className="text-[13px] font-medium text-[#000000e6]">{def.title}</span>
                      <span className="text-[11px] text-[#00000080]">{def.subtitle}</span>
                    </button>
                  );
                })}
                {assemblyId === "custom" && (
                  <>
                    <div className="my-1 border-t border-black/8" />
                    <div className="flex w-full flex-col rounded-lg bg-[#e7f2fc]/70 px-2.5 py-2 text-left">
                      <span className="text-[13px] font-medium text-[#000000e6]">Custom Build</span>
                      <span className="text-[11px] text-[#00000080]">Generated from your prompt</span>
                    </div>
                  </>
                )}
              </div>
            </>
          )}
        </div>
      </div>

      {/* Right: Unsaved Save/Reset + Undo/Redo + Version vN + 3D Pin + API Key + Download */}
      <div className="flex shrink-0 items-center gap-1">
        {hasUnsavedDraft && (
          <div className="hidden @[720px]:flex items-center gap-0.5 rounded-lg border border-[#d97757]/35 bg-[#fff8f5] px-1 py-0.5">
            <button
              type="button"
              data-testid="commit-draft-btn"
              onClick={() => commitUnsavedDraft()}
              title="Save unsaved slider/feature edits as a new version (⌘S)"
              className="flex h-6 items-center gap-1 rounded-md bg-[#d97757] px-2 text-[11px] font-semibold text-white hover:bg-[#c56647]"
            >
              <Save className="h-3 w-3" />
              <span>Save</span>
            </button>
            <button
              type="button"
              data-testid="discard-draft-btn"
              onClick={() => discardUnsavedDraft()}
              title="Reset unsaved edits back to current version"
              className="flex h-6 w-6 items-center justify-center rounded-md text-[#00000088] hover:bg-black/8"
            >
              <RotateCcw className="h-3 w-3" />
            </button>
          </div>
        )}

        <div className="hidden @[860px]:flex items-center gap-0.5">
          <button
            type="button"
            data-testid="undo-btn"
            disabled={!canUndo}
            onClick={undo}
            title="Undo (⌘Z)"
            className="flex h-7 w-7 items-center justify-center rounded-lg text-[#000000aa] hover:bg-black/5 disabled:opacity-30"
          >
            <Undo2 className="h-3.5 w-3.5" />
          </button>
          <button
            type="button"
            data-testid="redo-btn"
            disabled={!canRedo}
            onClick={redo}
            title="Redo (⇧⌘Z)"
            className="flex h-7 w-7 items-center justify-center rounded-lg text-[#000000aa] hover:bg-black/5 disabled:opacity-30"
          >
            <Redo2 className="h-3.5 w-3.5" />
          </button>
        </div>

        <button
          type="button"
          data-testid="versions-btn"
          onClick={() => setVersionsDrawerOpen(!versionsDrawerOpen)}
          className={`hidden @[620px]:flex h-7 shrink-0 items-center gap-1 whitespace-nowrap rounded-lg px-1.5 text-[12px] font-medium font-mono-num transition ${
            versionsDrawerOpen
              ? "bg-[#e7f2fc] text-[#257de0] ring-1 ring-[#257de0]/30"
              : "text-[#000000cc] hover:bg-black/5"
          }`}
          title="Version history & semantic parameter diff"
        >
          <History className="h-3.5 w-3.5" />
          <span>v{activeVersion}</span>
        </button>

        <button
          type="button"
          data-testid="pin-tool-btn"
          onClick={() => setActiveTool(activeTool === "pin_note" ? "select" : "pin_note")}
          className={`relative hidden @[620px]:flex h-7 w-7 shrink-0 items-center justify-center rounded-lg transition ${
            activeTool === "pin_note"
              ? "bg-[#2563eb]/15 text-[#1757ac] ring-1 ring-[#2563eb]/40"
              : "text-[#00000099] hover:bg-black/5"
          }`}
          title="3D Pin-to-Edit — point at a face and say what should change (P)"
        >
          <MapPin className="h-3.5 w-3.5" />
          {openPinCount > 0 && (
            <span className="absolute -right-0.5 -top-0.5 flex h-3.5 min-w-3.5 items-center justify-center rounded-full bg-[#d97757] px-0.5 text-[9px] font-bold text-white">
              {openPinCount}
            </span>
          )}
        </button>

        {/* Inline Code Editor (OpenCASCADE Replicad JS B-Rep) */}
        <button
          type="button"
          data-testid="code-editor-btn"
          onClick={() => setCodeEditorOpen(true)}
          className="hidden @[760px]:flex h-7 items-center gap-1 rounded-lg px-1.5 text-[12px] font-medium text-[#00000099] hover:bg-black/5 hover:text-[#000000e6]"
          title="Parametric B-Rep Code (OpenCASCADE / Replicad JS)"
        >
          <Code2 className="h-3.5 w-3.5" />
          <span className="hidden @[1200px]:inline">Code</span>
        </button>

        {/* Inline Import (visible on wide headers >= 1120px) */}
        <button
          type="button"
          data-testid="workbench-import-btn"
          onClick={() => setImportModalOpen(true)}
          className="hidden @[1120px]:flex h-7 w-7 shrink-0 items-center justify-center rounded-lg text-[#00000099] hover:bg-black/5 hover:text-[#000000e6]"
          title="Import STL / OBJ / 3MF / STEP / SVG / DXF"
        >
          <FileUp className="h-3.5 w-3.5" />
        </button>

        {/* API Key pill — always visible, icon-only below 520px header width, truncates smoothly above */}
        <button
          type="button"
          data-testid="workbench-api-key-btn"
          onClick={() => openApiKeyModal(null)}
          className={`flex h-7 min-w-0 shrink-0 items-center gap-1 @[400px]:gap-1.5 whitespace-nowrap rounded-lg px-1.5 @[400px]:px-2 text-[12px] font-medium transition ${
            keyVerified
              ? "bg-[#e6f6ee] text-[#0f7a52] hover:bg-[#d8f1e4]"
              : "bg-black/[0.04] text-[#000000aa] hover:bg-black/8"
          }`}
          title={keyVerified ? "AI provider connected" : "Add your AI API key (stays in this browser)"}
        >
          {keyVerified ? (
            <span className="h-1.5 w-1.5 shrink-0 rounded-full bg-[#10a122]" />
          ) : (
            <KeyRound className="h-3.5 w-3.5 shrink-0" />
          )}
          <span className="hidden @[520px]:inline max-w-[68px] @[640px]:max-w-[96px] @[960px]:max-w-[125px] @[1220px]:max-w-[155px] truncate">
            {keyVerified ? byokShortLabel(byok) : "API Key"}
          </span>
        </button>

        {/* Inline GitHub / Settings / Share (visible on wide headers >= 1120px) */}
        <a
          data-testid="workbench-github-cta"
          href={GITHUB_REPO_URL}
          target="_blank"
          rel="noopener noreferrer"
          className="hidden @[1120px]:flex h-7 shrink-0 items-center gap-1.5 whitespace-nowrap rounded-lg bg-[#16191d] px-2 text-[12px] font-semibold text-white transition hover:bg-[#2b3038]"
          title="open3dbuilds on GitHub"
        >
          <Github className="h-3.5 w-3.5" />
          <span className="hidden @[1240px]:inline">GitHub</span>
        </a>

        <button
          type="button"
          data-testid="settings-btn"
          onClick={() => openSettingsModal("general")}
          className="hidden @[1120px]:flex h-7 w-7 shrink-0 items-center justify-center rounded-lg text-[#00000099] hover:bg-black/5 hover:text-[#000000e6]"
          title="CAD Navigation & Shortcuts Settings"
        >
          <Settings className="h-3.5 w-3.5" />
        </button>

        <button
          type="button"
          data-testid="share-btn"
          onClick={() => void handleShare()}
          className="hidden @[1120px]:flex h-7 shrink-0 items-center gap-1 whitespace-nowrap rounded-lg border border-black/12 px-2 text-[12px] font-medium text-[#000000e6] hover:bg-black/5"
          title="Copy this page's link and open the export package dialog"
        >
          <Share2 className="h-3.5 w-3.5" />
          <span className="hidden @[1240px]:inline">Share</span>
        </button>

        {/* Overflow "More" menu for Import / Share / Settings / GitHub when header < 1120px */}
        <div className="relative @[1120px]:hidden">
          <button
            type="button"
            data-testid="topbar-more-btn"
            onClick={() => setMoreOpen((v) => !v)}
            className={`flex h-7 w-7 shrink-0 items-center justify-center rounded-lg transition ${
              moreOpen
                ? "bg-[#e7f2fc] text-[#257de0]"
                : "text-[#00000099] hover:bg-black/5 hover:text-[#000000e6]"
            }`}
            title="More actions (Import, Share, Settings, GitHub)"
            aria-label="More actions"
          >
            <MoreHorizontal className="h-4 w-4" />
          </button>

          {moreOpen && (
            <>
              <div className="fixed inset-0 z-40" onClick={() => setMoreOpen(false)} />
              <div
                data-testid="topbar-more-menu"
                className="o3d-capsule absolute right-0 top-9 z-50 w-[196px] p-1.5 text-left"
              >
                <button
                  type="button"
                  onClick={() => {
                    setMoreOpen(false);
                    setVersionsDrawerOpen(!versionsDrawerOpen);
                  }}
                  className="flex @[620px]:hidden w-full items-center justify-between rounded-lg px-2.5 py-1.5 text-[12.5px] font-medium text-[#000000dd] hover:bg-black/5"
                >
                  <span className="flex items-center gap-2">
                    <History className="h-3.5 w-3.5 text-[#00000088]" />
                    <span>Versions</span>
                  </span>
                  <span className="font-mono-num text-[11px] text-[#00000077]">v{activeVersion}</span>
                </button>
                <button
                  type="button"
                  onClick={() => {
                    setMoreOpen(false);
                    setActiveTool(activeTool === "pin_note" ? "select" : "pin_note");
                  }}
                  className="flex @[620px]:hidden w-full items-center gap-2 rounded-lg px-2.5 py-1.5 text-[12.5px] font-medium text-[#000000dd] hover:bg-black/5"
                >
                  <MapPin className="h-3.5 w-3.5 text-[#00000088]" />
                  <span>3D Pin-to-Edit</span>
                </button>
                <div className="my-1 border-t border-black/8 @[620px]:hidden" />
                <button
                  type="button"
                  data-testid="more-code-btn"
                  onClick={() => {
                    setMoreOpen(false);
                    setCodeEditorOpen(true);
                  }}
                  className="flex @[760px]:hidden w-full items-center gap-2 rounded-lg px-2.5 py-1.5 text-[12.5px] font-medium text-[#000000dd] hover:bg-black/5"
                >
                  <Code2 className="h-3.5 w-3.5 text-[#00000088]" />
                  <span>Parametric Code</span>
                </button>
                <button
                  type="button"
                  data-testid="more-import-btn"
                  onClick={() => {
                    setMoreOpen(false);
                    setImportModalOpen(true);
                  }}
                  className="flex w-full items-center gap-2 rounded-lg px-2.5 py-1.5 text-[12.5px] font-medium text-[#000000dd] hover:bg-black/5"
                >
                  <FileUp className="h-3.5 w-3.5 text-[#00000088]" />
                  <span>Import CAD / SVG</span>
                </button>
                <button
                  type="button"
                  data-testid="more-share-btn"
                  onClick={() => {
                    setMoreOpen(false);
                    void handleShare();
                  }}
                  className="flex w-full items-center gap-2 rounded-lg px-2.5 py-1.5 text-[12.5px] font-medium text-[#000000dd] hover:bg-black/5"
                >
                  <Share2 className="h-3.5 w-3.5 text-[#00000088]" />
                  <span>Share</span>
                </button>
                <button
                  type="button"
                  data-testid="more-settings-btn"
                  onClick={() => {
                    setMoreOpen(false);
                    openSettingsModal("general");
                  }}
                  className="flex w-full items-center gap-2 rounded-lg px-2.5 py-1.5 text-[12.5px] font-medium text-[#000000dd] hover:bg-black/5"
                >
                  <Settings className="h-3.5 w-3.5 text-[#00000088]" />
                  <span>Settings</span>
                </button>
                <div className="my-1 border-t border-black/8" />
                <a
                  data-testid="more-github-link"
                  href={GITHUB_REPO_URL}
                  target="_blank"
                  rel="noopener noreferrer"
                  onClick={() => setMoreOpen(false)}
                  className="flex w-full items-center gap-2 rounded-lg px-2.5 py-1.5 text-[12.5px] font-medium text-[#000000dd] hover:bg-black/5"
                >
                  <Github className="h-3.5 w-3.5 text-[#00000088]" />
                  <span>GitHub</span>
                </a>
              </div>
            </>
          )}
        </div>

        {/* Download is ALWAYS visible */}
        <ExportMenu openSignal={exportOpenSignal} />
      </div>
      <CodeEditorModal open={codeEditorOpen} onClose={() => setCodeEditorOpen(false)} />
    </header>
  );
}
