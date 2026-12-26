"use client";

// Spec 05 §3B & §3C: Editor Corner Bar, Foot Bar, ViewCube, and 30 Keyboard Shortcuts

import React, { useState } from "react";
import {
  Box,
  ChevronDown,
  Circle,
  Eye,
  FlipHorizontal2,
  Hand,
  Layers,
  MessageCircle,
  Minus,
  MapPin,
  MousePointer2,
  Move3d,
  PencilRuler,
  RotateCcw,
  Ruler,
  Scissors,
  Settings,
  Square,
  ZoomIn,
} from "lucide-react";
import {
  useWorkbenchStore,
  type CameraPresetView,
  type SectionAxis,
} from "@/stores/useWorkbenchStore";

export { useWorkbenchKeyboardShortcuts } from "./useWorkbenchKeyboardShortcuts";

export function EditorCornerBar() {
  const mode = useWorkbenchStore((s) => s.mode);
  const requestCameraView = useWorkbenchStore((s) => s.requestCameraView);
  const keepViewCube = useWorkbenchStore((s) => s.keepViewCube);
  const setKeepViewCube = useWorkbenchStore((s) => s.setKeepViewCube);
  const explodeAmount = useWorkbenchStore((s) => s.explodeAmount);
  const setExplodeAmount = useWorkbenchStore((s) => s.setExplodeAmount);
  const sectionEnabled = useWorkbenchStore((s) => s.sectionEnabled);
  const setSectionEnabled = useWorkbenchStore((s) => s.setSectionEnabled);
  const xrayEnabled = useWorkbenchStore((s) => s.xrayEnabled);
  const setXrayEnabled = useWorkbenchStore((s) => s.setXrayEnabled);
  const showEdges = useWorkbenchStore((s) => s.showEdges);
  const setShowEdges = useWorkbenchStore((s) => s.setShowEdges);
  const showFloorGrid = useWorkbenchStore((s) => s.showFloorGrid);
  const setShowFloorGrid = useWorkbenchStore((s) => s.setShowFloorGrid);
  const renderStyle = useWorkbenchStore((s) => s.renderStyle);
  const setRenderStyle = useWorkbenchStore((s) => s.setRenderStyle);
  const fdmLayersEnabled = useWorkbenchStore((s) => s.fdmLayersEnabled);
  const setFdmLayersEnabled = useWorkbenchStore((s) => s.setFdmLayersEnabled);
  const partsDrawerOpen = useWorkbenchStore((s) => s.partsDrawerOpen);
  const setPartsDrawerOpen = useWorkbenchStore((s) => s.setPartsDrawerOpen);
  const instances = useWorkbenchStore((s) => s.instances);
  const tryItInteractMode = useWorkbenchStore((s) => s.tryItInteractMode);
  const setTryItInteractMode = useWorkbenchStore((s) => s.setTryItInteractMode);
  const tryItWinterLighting = useWorkbenchStore((s) => s.tryItWinterLighting);
  const setTryItWinterLighting = useWorkbenchStore((s) => s.setTryItWinterLighting);
  const buildDrawerTab = useWorkbenchStore((s) => s.buildDrawerTab);
  const setBuildDrawerTab = useWorkbenchStore((s) => s.setBuildDrawerTab);

  const [openMenu, setOpenMenu] = useState<"views" | "explode" | "display" | null>(null);

  if (mode === "try_it") {
    return (
      <div className="pointer-events-auto absolute right-3 top-3 z-20 flex items-center gap-1.5">
        <div className="o3d-capsule flex h-9 items-center gap-1 p-1">
          <button
            type="button"
            onClick={() => setTryItInteractMode(tryItInteractMode === "rotate" ? "drag" : "rotate")}
            className={`flex h-7 items-center gap-1.5 rounded-md px-2.5 text-[12.5px] font-medium transition ${
              tryItInteractMode === "drag"
                ? "bg-[#e7f2fc] text-[#257de0]"
                : "text-[#000000e6] hover:bg-black/5"
            }`}
          >
            {tryItInteractMode === "drag" ? <Hand className="h-3.5 w-3.5" /> : <RotateCcw className="h-3.5 w-3.5" />}
            <span>{tryItInteractMode === "drag" ? "Drag Physics" : "Rotate"}</span>
          </button>
          <div className="h-4 w-px bg-black/10" />
          <button
            type="button"
            data-testid="winter-lighting-toggle"
            onClick={() => setTryItWinterLighting(!tryItWinterLighting)}
            className={`flex h-7 items-center gap-1 rounded-md px-2 text-[12px] font-medium transition ${
              tryItWinterLighting
                ? "bg-[#e7f2fc] text-[#1757ac]"
                : "text-[#00000099] hover:bg-black/5"
            }`}
            title="Toggle seasonal daylight vs winter teal-and-gold window lighting"
          >
            <span>{tryItWinterLighting ? "Winter" : "Daylight"}</span>
          </button>
        </div>
      </div>
    );
  }

  if (mode === "build_it") {
    return (
      <div className="pointer-events-auto absolute right-3 top-3 z-20">
        <div className="o3d-capsule flex h-9 items-center gap-0.5 p-1">
          <button
            type="button"
            data-testid="build-tab-steps"
            onClick={() => setBuildDrawerTab("steps")}
            className={`h-7 rounded-md px-3 text-[12.5px] font-medium transition ${
              buildDrawerTab === "steps"
                ? "bg-black/10 text-[#000000e6]"
                : "text-[#00000099] hover:bg-black/5"
            }`}
          >
            Steps
          </button>
          <button
            type="button"
            data-testid="build-tab-parts"
            onClick={() => setBuildDrawerTab("parts")}
            className={`h-7 rounded-md px-3 text-[12.5px] font-medium transition ${
              buildDrawerTab === "parts"
                ? "bg-black/10 text-[#000000e6]"
                : "text-[#00000099] hover:bg-black/5"
            }`}
          >
            Parts
          </button>
        </div>
      </div>
    );
  }

  if (mode === "stress_test") {
    return (
      <div className="pointer-events-auto absolute right-3 top-3 z-20">
        <div className="o3d-capsule flex h-9 items-center gap-1 p-1">
          <button
            type="button"
            onClick={() => requestCameraView("home")}
            className="flex h-7 items-center gap-1 rounded-md px-2 text-[12.5px] font-medium text-[#000000cc] hover:bg-black/5"
          >
            <RotateCcw className="h-3.5 w-3.5" />
            <span>Reset</span>
          </button>
        </div>
      </div>
    );
  }

  const orthoViews: Array<{ id: CameraPresetView; label: string; keyHint: string }> = [
    { id: "front", label: "Front", keyHint: "1" },
    { id: "top", label: "Top", keyHint: "2" },
    { id: "right", label: "Right", keyHint: "3" },
    { id: "back", label: "Back", keyHint: "5" },
    { id: "left", label: "Left", keyHint: "6" },
    { id: "bottom", label: "Bottom", keyHint: "7" },
  ];

  return (
    <div className="pointer-events-auto absolute right-2 sm:right-3 top-2 sm:top-3 z-20 flex items-center gap-1.5">
      <div className="o3d-capsule relative flex h-9 items-center gap-0.5 p-1">
        {/* Reset */}
        <button
          type="button"
          onClick={() => {
            requestCameraView("home");
            setExplodeAmount(0);
          }}
          className="flex h-7 items-center gap-1 rounded-md px-1.5 sm:px-2 text-[12.5px] font-medium text-[#000000cc] hover:bg-black/5"
          title="Reset view (0)"
        >
          <RotateCcw className="h-3.5 w-3.5" />
          <span className="hidden sm:inline">Reset</span>
        </button>

        <div className="mx-0.5 h-4 w-px bg-black/10" />

        {/* Views */}
        <button
          type="button"
          onClick={() => setOpenMenu(openMenu === "views" ? null : "views")}
          className={`flex h-7 w-7 items-center justify-center rounded-md transition ${
            openMenu === "views" ? "bg-[#e7f2fc] text-[#257de0]" : "text-[#000000cc] hover:bg-black/5"
          }`}
          title="Standard orthographic views (1–7)"
        >
          <Box className="h-4 w-4" />
        </button>

        {/* Explode */}
        <button
          type="button"
          data-testid="explode-btn"
          disabled={instances.length < 2}
          onClick={() => {
            if (explodeAmount > 0.01) {
              setExplodeAmount(0);
              setOpenMenu(null);
            } else {
              setExplodeAmount(0.65);
              setOpenMenu("explode");
            }
          }}
          className={`flex h-7 w-7 items-center justify-center rounded-md transition disabled:opacity-40 ${
            explodeAmount > 0.01
              ? "bg-[#e7f2fc] text-[#257de0]"
              : "text-[#000000cc] hover:bg-black/5"
          }`}
          title={explodeAmount > 0.01 ? "Collapse assembly to 0% (Shift+E)" : "Explode assembly (Shift+E)"}
        >
          <Move3d className="h-4 w-4" />
        </button>

        {/* Section */}
        <button
          type="button"
          data-testid="section-btn"
          onClick={() => {
            setOpenMenu(null);
            setSectionEnabled(!sectionEnabled);
          }}
          className={`flex h-7 w-7 items-center justify-center rounded-md transition ${
            sectionEnabled
              ? "bg-[#e7f2fc] text-[#257de0]"
              : "text-[#000000cc] hover:bg-black/5"
          }`}
          title="Section cut with +-45° hatch (X)"
        >
          <Scissors className="h-4 w-4" />
        </button>

        {/* Display / X-Ray */}
        <button
          type="button"
          data-testid="display-btn"
          onClick={() => setOpenMenu(openMenu === "display" ? null : "display")}
          className={`flex h-7 w-7 items-center justify-center rounded-md transition ${
            xrayEnabled || openMenu === "display"
              ? "bg-[#e7f2fc] text-[#257de0]"
              : "text-[#000000cc] hover:bg-black/5"
          }`}
          title="Display & X-Ray options (Shift+T)"
        >
          <Eye className="h-4 w-4" />
        </button>

        <div className="mx-0.5 h-4 w-px bg-black/10" />

        {/* Parts Tree toggle */}
        <button
          type="button"
          data-testid="parts-btn"
          onClick={() => {
            setOpenMenu(null);
            setPartsDrawerOpen(!partsDrawerOpen);
          }}
          className={`flex h-7 items-center gap-1 rounded-md px-2.5 text-[12.5px] font-medium transition ${
            partsDrawerOpen
              ? "bg-[#e7f2fc] text-[#257de0] ring-1 ring-[#257de0]/30"
              : "text-[#000000e6] hover:bg-black/5"
          }`}
        >
          <Layers className="h-3.5 w-3.5" />
          <span>Parts</span>
        </button>

        {/* Views Popover */}
        {openMenu === "views" && (
          <div className="o3d-capsule absolute right-0 top-11 z-40 w-[236px] p-2.5">
            <div className="mb-2 flex items-center justify-between">
              <button
                type="button"
                onClick={() => {
                  requestCameraView("home");
                  setOpenMenu(null);
                }}
                className="flex items-center gap-1.5 rounded-md px-2 py-1 text-[12px] font-medium hover:bg-black/5"
              >
                Home <kbd className="rounded bg-black/6 px-1 text-[10px] font-mono-num">4</kbd>
              </button>
              <button
                type="button"
                onClick={() => {
                  requestCameraView("fit");
                  setOpenMenu(null);
                }}
                className="flex items-center gap-1.5 rounded-md px-2 py-1 text-[12px] font-medium hover:bg-black/5"
              >
                Fit <kbd className="rounded bg-black/6 px-1 text-[10px] font-mono-num">F</kbd>
              </button>
            </div>
            <div className="grid grid-cols-3 gap-1">
              {orthoViews.map((v) => (
                <button
                  key={v.id}
                  type="button"
                  onClick={() => {
                    requestCameraView(v.id);
                    setOpenMenu(null);
                  }}
                  className="flex items-center justify-between rounded-md border border-black/8 px-2 py-1.5 text-[11.5px] font-medium text-[#000000cc] hover:bg-[#e7f2fc] hover:text-[#257de0]"
                >
                  <span>{v.label}</span>
                  <span className="text-[10px] text-[#00000066] font-mono-num">{v.keyHint}</span>
                </button>
              ))}
            </div>
            <label className="mt-2.5 flex cursor-pointer items-center justify-between border-t border-black/8 pt-2 text-[12px] text-[#000000bb]">
              <span>Keep ViewCube</span>
              <input
                type="checkbox"
                checked={keepViewCube}
                onChange={(e) => setKeepViewCube(e.target.checked)}
                className="accent-[#257de0]"
              />
            </label>
          </div>
        )}

        {/* Explode Slider Popover */}
        {openMenu === "explode" && (
          <div className="o3d-capsule absolute right-0 top-11 z-40 w-[230px] p-3">
            <div className="mb-1.5 flex items-center justify-between text-[12px]">
              <span className="font-medium text-[#000000e6]">Explode Amount</span>
              <span className="font-mono-num font-semibold text-[#257de0]">
                {Math.round(explodeAmount * 100)}%
              </span>
            </div>
            <input
              type="range"
              min={0}
              max={100}
              value={Math.round(explodeAmount * 100)}
              onChange={(e) => setExplodeAmount(Number(e.target.value) / 100)}
              className="w-full accent-[#257de0]"
            />
            <div className="mt-2 flex justify-between">
              <button
                type="button"
                onClick={() => setExplodeAmount(0)}
                className="rounded px-2 py-0.5 text-[11px] text-[#00000088] hover:bg-black/5"
              >
                Collapse (0%)
              </button>
              <button
                type="button"
                onClick={() => setExplodeAmount(0.75)}
                className="rounded px-2 py-0.5 text-[11px] font-medium text-[#257de0] hover:bg-[#e7f2fc]"
              >
                75% View
              </button>
            </div>
          </div>
        )}

        {/* Display Popover */}
        {openMenu === "display" && (
          <div className="o3d-capsule absolute right-0 top-11 z-40 w-[232px] p-2.5 text-[12.5px]">
            <div className="mb-1.5 grid grid-cols-2 gap-1 rounded-lg bg-black/[0.05] p-0.5">
              <button
                type="button"
                onClick={() => setXrayEnabled(false)}
                className={`h-7 rounded-md font-medium ${!xrayEnabled ? "bg-white shadow-sm" : "text-[#00000088]"}`}
              >
                Solid
              </button>
              <button
                type="button"
                data-testid="xray-toggle-btn"
                onClick={() => setXrayEnabled(true)}
                className={`h-7 rounded-md font-medium ${xrayEnabled ? "bg-white text-[#257de0] shadow-sm" : "text-[#00000088]"}`}
              >
                X-Ray
              </button>
            </div>

            <div className="my-2 grid grid-cols-2 gap-1 rounded-lg bg-black/[0.05] p-0.5">
              <button
                type="button"
                onClick={() => setRenderStyle("studio")}
                className={`h-6 rounded-md text-[11.5px] font-medium ${renderStyle === "studio" ? "bg-white shadow-sm" : "text-[#00000088]"}`}
              >
                Studio PBR
              </button>
              <button
                type="button"
                onClick={() => setRenderStyle("classic")}
                className={`h-6 rounded-md text-[11.5px] font-medium ${renderStyle === "classic" ? "bg-white shadow-sm" : "text-[#00000088]"}`}
              >
                Classic CAD
              </button>
            </div>

            <div className="space-y-1.5 border-t border-black/8 pt-2">
              <label className="flex cursor-pointer items-center justify-between">
                <span>0.2 mm FDM layer lines</span>
                <input
                  type="checkbox"
                  checked={fdmLayersEnabled}
                  onChange={(e) => setFdmLayersEnabled(e.target.checked)}
                  className="accent-[#257de0]"
                />
              </label>
              <label className="flex cursor-pointer items-center justify-between">
                <span>Crisp CAD edges</span>
                <input
                  type="checkbox"
                  checked={showEdges}
                  onChange={(e) => setShowEdges(e.target.checked)}
                  className="accent-[#257de0]"
                />
              </label>
              <label className="flex cursor-pointer items-center justify-between">
                <span>Floor grid</span>
                <input
                  type="checkbox"
                  checked={showFloorGrid}
                  onChange={(e) => setShowFloorGrid(e.target.checked)}
                  className="accent-[#257de0]"
                />
              </label>
            </div>
          </div>
        )}
      </div>
    </div>
  );
}

/** Interactive Mini ViewCube in Bottom-Left of Viewport */
export function MiniViewCube() {
  const mode = useWorkbenchStore((s) => s.mode);
  const keepViewCube = useWorkbenchStore((s) => s.keepViewCube);
  const requestCameraView = useWorkbenchStore((s) => s.requestCameraView);

  if (mode !== "editor" || !keepViewCube) return null;

  return (
    <div className="pointer-events-auto hidden md:flex absolute bottom-10 left-3 z-20 flex-col items-center gap-1 rounded-xl border border-black/10 bg-white/90 p-1.5 shadow-sm backdrop-blur-sm">
      <button
        type="button"
        onClick={() => requestCameraView("top")}
        className="h-5 w-11 rounded bg-black/[0.04] text-[10px] font-semibold text-[#000000bb] hover:bg-[#e7f2fc] hover:text-[#257de0]"
      >
        TOP
      </button>
      <div className="flex items-center gap-1">
        <button
          type="button"
          onClick={() => requestCameraView("left")}
          className="h-6 w-5 rounded bg-black/[0.04] text-[9px] font-semibold text-[#00000099] hover:bg-[#e7f2fc] hover:text-[#257de0]"
        >
          L
        </button>
        <button
          type="button"
          onClick={() => requestCameraView("front")}
          className="h-6 w-11 rounded bg-black/[0.07] text-[10px] font-semibold text-[#000000dd] hover:bg-[#e7f2fc] hover:text-[#257de0]"
        >
          FRONT
        </button>
        <button
          type="button"
          onClick={() => requestCameraView("right")}
          className="h-6 w-5 rounded bg-black/[0.04] text-[9px] font-semibold text-[#00000099] hover:bg-[#e7f2fc] hover:text-[#257de0]"
        >
          R
        </button>
      </div>
      <button
        type="button"
        onClick={() => requestCameraView("home")}
        className="text-[9.5px] font-medium text-[#257de0] hover:underline"
      >
        ISO (4)
      </button>
    </div>
  );
}

/** Spec 05 §3C: Editor Foot Bar (context-switching for Section & Blueprint Edit-by-hand) */
export function EditorFootBar() {
  const mode = useWorkbenchStore((s) => s.mode);
  const activeTool = useWorkbenchStore((s) => s.activeTool);
  const setActiveTool = useWorkbenchStore((s) => s.setActiveTool);
  const sketchTool = useWorkbenchStore((s) => s.sketchTool);
  const setSketchTool = useWorkbenchStore((s) => s.setSketchTool);
  const sectionEnabled = useWorkbenchStore((s) => s.sectionEnabled);
  const setSectionEnabled = useWorkbenchStore((s) => s.setSectionEnabled);
  const sectionAxis = useWorkbenchStore((s) => s.sectionAxis);
  const setSectionAxis = useWorkbenchStore((s) => s.setSectionAxis);
  const sectionOffsetMm = useWorkbenchStore((s) => s.sectionOffsetMm);
  const setSectionOffsetMm = useWorkbenchStore((s) => s.setSectionOffsetMm);
  const sectionFlip = useWorkbenchStore((s) => s.sectionFlip);
  const setSectionFlip = useWorkbenchStore((s) => s.setSectionFlip);
  const unitSystem = useWorkbenchStore((s) => s.unitSystem);
  const openSettingsModal = useWorkbenchStore((s) => s.openSettingsModal);
  const [pointerMenuOpen, setPointerMenuOpen] = useState(false);

  if (mode !== "editor") return null;

  // Context 1: Section Cut active bar
  if (sectionEnabled) {
    const axes: SectionAxis[] = ["x", "y", "z"];
    const displayOffset =
      unitSystem === "imperial"
        ? `${(sectionOffsetMm / 25.4).toFixed(2)} in`
        : `${sectionOffsetMm.toFixed(0)} mm`;

    return (
      <div className="pointer-events-auto absolute bottom-[66px] md:bottom-7 left-1/2 z-20 max-w-[calc(100%-16px)] -translate-x-1/2">
        <div
          data-testid="section-bar"
          className="o3d-capsule flex h-10 items-center gap-1.5 overflow-x-auto px-2"
        >
          <span className="px-1.5 text-[12px] font-medium text-[#00000099]">Section</span>
          <div className="flex items-center rounded-md bg-black/[0.05] p-0.5">
            {axes.map((ax) => (
              <button
                key={ax}
                type="button"
                onClick={() => setSectionAxis(ax)}
                className={`h-7 w-7 rounded text-[12px] font-semibold uppercase ${
                  sectionAxis === ax
                    ? "bg-[#257de0] text-white shadow-sm"
                    : "text-[#00000099] hover:text-[#000000e6]"
                }`}
              >
                {ax}
              </button>
            ))}
          </div>

          <input
            type="range"
            min={-90}
            max={120}
            step={1}
            value={sectionOffsetMm}
            onChange={(e) => setSectionOffsetMm(Number(e.target.value))}
            className="w-28 accent-[#257de0]"
          />
          <span className="w-14 text-right text-[12px] font-medium text-[#000000cc] font-mono-num">
            {displayOffset}
          </span>

          <button
            type="button"
            onClick={() => setSectionFlip(!sectionFlip)}
            className={`flex h-7 items-center gap-1 rounded-md px-2 text-[12px] font-medium ${
              sectionFlip ? "bg-[#e7f2fc] text-[#257de0]" : "text-[#000000cc] hover:bg-black/5"
            }`}
            title="Flip section direction"
          >
            <FlipHorizontal2 className="h-3.5 w-3.5" />
            <span>Flip</span>
          </button>

          <button
            type="button"
            onClick={() => setSectionEnabled(false)}
            className="h-7 rounded-md bg-[#0b0b0b] px-3 text-[12px] font-medium text-white hover:bg-[#2a2a2a]"
          >
            Done
          </button>
        </div>
      </div>
    );
  }

  // Context 2: Blueprint Manual Edit bar (Select / Freehand / Rect / Circle / Line / Done)
  if (activeTool === "edit_by_hand") {
    return (
      <div className="pointer-events-auto absolute bottom-[66px] md:bottom-7 left-1/2 z-20 max-w-[calc(100%-16px)] -translate-x-1/2">
        <div
          data-testid="blueprint-toolbar"
          className="o3d-capsule flex h-10 items-center gap-1 overflow-x-auto px-1.5"
        >
          <button
            type="button"
            onClick={() => setSketchTool("select")}
            className={`flex h-7 items-center gap-1 rounded-md px-2 text-[12.5px] font-medium ${
              sketchTool === "select" ? "bg-[#e7f2fc] text-[#2563eb]" : "text-[#000000cc] hover:bg-black/5"
            }`}
          >
            <MousePointer2 className="h-3.5 w-3.5" />
            <span>Select</span>
          </button>
          <button
            type="button"
            onClick={() => setSketchTool("freehand")}
            className={`flex h-7 items-center gap-1 rounded-md px-2 text-[12.5px] font-medium ${
              sketchTool === "freehand" ? "bg-[#e7f2fc] text-[#2563eb]" : "text-[#000000cc] hover:bg-black/5"
            }`}
          >
            <PencilRuler className="h-3.5 w-3.5" />
            <span>Freehand</span>
          </button>
          <button
            type="button"
            onClick={() => setSketchTool("rect")}
            className={`flex h-7 items-center gap-1 rounded-md px-2.5 text-[12.5px] font-medium ${
              sketchTool === "rect" ? "bg-[#e7f2fc] text-[#2563eb]" : "text-[#000000cc] hover:bg-black/5"
            }`}
          >
            <Square className="h-3.5 w-3.5" />
            <span>Rect</span>
          </button>
          <button
            type="button"
            onClick={() => setSketchTool("circle")}
            className={`flex h-7 items-center gap-1 rounded-md px-2.5 text-[12.5px] font-medium ${
              sketchTool === "circle" ? "bg-[#e7f2fc] text-[#2563eb]" : "text-[#000000cc] hover:bg-black/5"
            }`}
          >
            <Circle className="h-3.5 w-3.5" />
            <span>Circle</span>
          </button>
          <button
            type="button"
            onClick={() => setSketchTool("line")}
            className={`flex h-7 items-center gap-1 rounded-md px-2.5 text-[12.5px] font-medium ${
              sketchTool === "line" ? "bg-[#e7f2fc] text-[#2563eb]" : "text-[#000000cc] hover:bg-black/5"
            }`}
          >
            <Minus className="h-3.5 w-3.5" />
            <span>Line</span>
          </button>
          <div className="mx-0.5 h-4 w-px bg-black/10" />
          <button
            type="button"
            onClick={() => setActiveTool("select")}
            className="h-7 rounded-md bg-[#0b0b0b] px-3 text-[12.5px] font-medium text-white hover:bg-[#2a2a2a]"
          >
            Done
          </button>
        </div>
      </div>
    );
  }

  // Context 3: Standard Editor Foot Bar
  return (
    <div className="pointer-events-auto absolute bottom-[66px] md:bottom-7 left-1/2 z-20 max-w-[calc(100%-16px)] -translate-x-1/2">
      <div className="o3d-capsule relative flex h-10 items-center gap-0.5 p-1">
        {/* Split Select / Pan / Zoom button */}
        <div className="flex items-center">
          <button
            type="button"
            onClick={() => setActiveTool("select")}
            className={`flex h-7 w-7 items-center justify-center rounded-l-md transition ${
              activeTool === "select" || activeTool === "pan" || activeTool === "zoom_box"
                ? "bg-[#e7f2fc] text-[#257de0]"
                : "text-[#000000cc] hover:bg-black/5"
            }`}
            title="Select & orbit (V)"
          >
            {activeTool === "pan" ? (
              <Hand className="h-4 w-4" />
            ) : activeTool === "zoom_box" ? (
              <ZoomIn className="h-4 w-4" />
            ) : (
              <MousePointer2 className="h-4 w-4" />
            )}
          </button>
          <button
            type="button"
            onClick={() => setPointerMenuOpen((v) => !v)}
            className={`flex h-7 w-4 items-center justify-center rounded-r-md transition ${
              pointerMenuOpen ? "bg-[#e7f2fc] text-[#257de0]" : "text-[#00000088] hover:bg-black/5"
            }`}
            title="Pointer tools"
          >
            <ChevronDown className="h-3 w-3" />
          </button>
        </div>

        <div className="mx-0.5 h-4 w-px bg-black/10" />

        {/* Measure */}
        <button
          type="button"
          data-testid="measure-btn"
          onClick={() => setActiveTool(activeTool === "measure" ? "select" : "measure")}
          className={`flex h-7 items-center gap-1.5 rounded-md px-2 text-[12.5px] font-medium transition ${
            activeTool === "measure"
              ? "bg-[#e7f2fc] text-[#257de0]"
              : "text-[#000000cc] hover:bg-black/5"
          }`}
          title="Measure with priority snap (M)"
        >
          <Ruler className="h-4 w-4" />
          <span className="hidden sm:inline">Measure</span>
        </button>

        {/* Edit by hand (Blueprint mode) */}
        <button
          type="button"
          data-testid="edit-by-hand-btn"
          onClick={() => setActiveTool("edit_by_hand")}
          className="flex h-7 items-center gap-1.5 rounded-md px-2 text-[12.5px] font-medium text-[#000000cc] transition hover:bg-black/5"
          title="Edit by hand in Blueprint mode (E)"
        >
          <PencilRuler className="h-4 w-4" />
          <span className="hidden sm:inline">Edit by hand</span>
        </button>

        <div className="mx-0.5 h-4 w-px bg-black/10" />

        {/* 3D Pin-to-Edit: point at a surface and tell the agent what to change there */}
        <button
          type="button"
          data-testid="pin-note-btn"
          onClick={() => setActiveTool(activeTool === "pin_note" ? "select" : "pin_note")}
          className={`flex h-7 shrink-0 items-center gap-1.5 whitespace-nowrap rounded-md px-2 sm:px-2.5 text-[12px] sm:text-[12.5px] font-medium transition ${
            activeTool === "pin_note"
              ? "bg-[#e7f2fc] text-[#257de0]"
              : "text-[#000000e6] hover:bg-black/5"
          }`}
          title="Pin a note on an exact 3D surface point (P · or Alt + Click)"
        >
          <MapPin className="h-3.5 w-3.5 shrink-0" />
          <span>Pin Note</span>
        </button>

        {/* Change 3D Spatial Pin */}
        <button
          type="button"
          data-testid="change-pin-btn"
          onClick={() => setActiveTool(activeTool === "change" ? "select" : "change")}
          className={`flex h-7 shrink-0 items-center gap-1.5 whitespace-nowrap rounded-md px-2 sm:px-2.5 text-[12px] sm:text-[12.5px] font-medium transition ${
            activeTool === "change"
              ? "bg-[#e7f2fc] text-[#257de0]"
              : "text-[#000000e6] hover:bg-black/5"
          }`}
          title="Pin a 3D region to ask the AI agent to modify"
        >
          <MessageCircle className="h-3.5 w-3.5 shrink-0" />
          <span>Change</span>
        </button>

        {pointerMenuOpen && (
          <>
            <div className="fixed inset-0 z-40" onClick={() => setPointerMenuOpen(false)} />
            <div className="o3d-capsule absolute bottom-12 left-0 z-50 w-[210px] p-1.5">
              <button
                type="button"
                onClick={() => {
                  setActiveTool("select");
                  setPointerMenuOpen(false);
                }}
                className="flex w-full items-center justify-between rounded-md px-2.5 py-1.5 text-left text-[12.5px] hover:bg-black/5"
              >
                <span className="font-medium">Select</span>
                <span className="text-[11px] text-[#00000077]">Drag to rotate</span>
              </button>
              <button
                type="button"
                onClick={() => {
                  setActiveTool("pan");
                  setPointerMenuOpen(false);
                }}
                className="flex w-full items-center justify-between rounded-md px-2.5 py-1.5 text-left text-[12.5px] hover:bg-black/5"
              >
                <span className="font-medium">Pan</span>
                <span className="text-[11px] text-[#00000077]">Shift + drag</span>
              </button>
              <div className="my-1 border-t border-black/8" />
              <button
                type="button"
                onClick={() => {
                  setPointerMenuOpen(false);
                  openSettingsModal("general");
                }}
                className="flex w-full items-center gap-2 rounded-md px-2.5 py-1.5 text-left text-[12.5px] font-medium hover:bg-black/5"
              >
                <Settings className="h-3.5 w-3.5 text-[#00000088]" />
                <span>Navigation Settings…</span>
              </button>
            </div>
          </>
        )}
      </div>
    </div>
  );
}
