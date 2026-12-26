"use client";

// Watch-it-Grow Feature Timeline scrubber.
//
// Every assembly records its modelling operations in order (Base Slab → Relief Cutout →
// Hinge Bosses → M14 Thread → Edge Fillets). Scrubbing reveals them one at a time by
// flipping pre-indexed visibility flags in CadCanvas — no rebuild, no re-tessellation, and
// the camera is never touched, so the user keeps the orbit they set up.

import React, { useEffect, useRef } from "react";
import { ChevronDown, History, Pause, Play, SkipBack } from "lucide-react";
import { useWorkbenchStore } from "@/stores/useWorkbenchStore";

/** Seconds each operation holds on screen during playback. */
const STEP_SECONDS = 0.42;

export function FeatureTimelineBar() {
  const mode = useWorkbenchStore((s) => s.mode);
  const featureSteps = useWorkbenchStore((s) => s.featureSteps);
  const timelineOpen = useWorkbenchStore((s) => s.timelineOpen);
  const setTimelineOpen = useWorkbenchStore((s) => s.setTimelineOpen);
  const timelinePlaying = useWorkbenchStore((s) => s.timelinePlaying);
  const setTimelinePlaying = useWorkbenchStore((s) => s.setTimelinePlaying);
  const timelineStep = useWorkbenchStore((s) => s.timelineStep);
  const setTimelineStep = useWorkbenchStore((s) => s.setTimelineStep);
  const sectionEnabled = useWorkbenchStore((s) => s.sectionEnabled);
  const activeTool = useWorkbenchStore((s) => s.activeTool);

  const total = featureSteps.length;

  // Playback advances on rAF-driven time, not a fixed interval, so a slow frame cannot make
  // the timeline drift out of step with what is on screen.
  const rafRef = useRef<number | null>(null);
  const lastTsRef = useRef(0);
  const accRef = useRef(0);
  useEffect(() => {
    if (!timelinePlaying || total === 0) {
      if (rafRef.current !== null) cancelAnimationFrame(rafRef.current);
      rafRef.current = null;
      return;
    }
    lastTsRef.current = 0;
    accRef.current = 0;

    const tick = (ts: number) => {
      if (lastTsRef.current === 0) lastTsRef.current = ts;
      accRef.current += (ts - lastTsRef.current) / 1000;
      lastTsRef.current = ts;
      if (accRef.current >= STEP_SECONDS) {
        const advance = Math.floor(accRef.current / STEP_SECONDS);
        accRef.current -= advance * STEP_SECONDS;
        const st = useWorkbenchStore.getState();
        const next = st.timelineStep + advance;
        if (next >= st.featureSteps.length) {
          st.setTimelineStep(st.featureSteps.length);
          st.setTimelinePlaying(false);
          return;
        }
        st.setTimelineStep(next);
      }
      rafRef.current = requestAnimationFrame(tick);
    };
    rafRef.current = requestAnimationFrame(tick);

    return () => {
      if (rafRef.current !== null) cancelAnimationFrame(rafRef.current);
      rafRef.current = null;
    };
  }, [timelinePlaying, total]);

  // The section bar and the blueprint toolbar own the same slot in the foot of the viewport.
  if (mode !== "editor" || total === 0) return null;
  if (sectionEnabled || activeTool === "edit_by_hand") return null;

  const currentStep = featureSteps[Math.min(total - 1, Math.max(0, timelineStep - 1))];
  const complete = timelineStep >= total;

  if (!timelineOpen) {
    return (
      <div className="pointer-events-auto absolute bottom-[114px] md:bottom-[74px] left-1/2 z-20 -translate-x-1/2">
        <button
          type="button"
          data-testid="timeline-open-btn"
          onClick={() => setTimelineOpen(true)}
          className="o3d-capsule flex h-8 items-center gap-1.5 px-2.5 text-[12px] font-medium text-[#000000cc] transition hover:text-[#000000]"
          title="Watch this model build itself, operation by operation"
        >
          <History className="h-3.5 w-3.5 text-[#00000088]" />
          <span>Build Timeline</span>
          <span className="font-mono-num text-[11px] text-[#00000077]">{total} steps</span>
        </button>
      </div>
    );
  }

  return (
    <div className="pointer-events-auto absolute bottom-[114px] md:bottom-[74px] left-1/2 z-20 max-w-[calc(100%-16px)] -translate-x-1/2">
      <div data-testid="timeline-bar" className="o3d-capsule flex h-10 items-center gap-1.5 overflow-x-auto px-2">
        <button
          type="button"
          data-testid="timeline-replay-btn"
          onClick={() => {
            setTimelineStep(0);
            setTimelinePlaying(true);
          }}
          className="flex h-7 w-7 items-center justify-center rounded-full text-[#00000099] hover:bg-black/5"
          title="Replay from the first operation"
        >
          <SkipBack className="h-3.5 w-3.5" />
        </button>

        <button
          type="button"
          data-testid="timeline-play-btn"
          onClick={() => setTimelinePlaying(!timelinePlaying)}
          className="flex h-7 w-7 items-center justify-center rounded-full bg-[#0b0b0b] text-white hover:bg-[#2a2a2a]"
          title={timelinePlaying ? "Pause" : "Play"}
        >
          {timelinePlaying ? <Pause className="h-3.5 w-3.5" /> : <Play className="h-3.5 w-3.5" />}
        </button>

        <input
          type="range"
          data-testid="timeline-slider"
          min={0}
          max={total}
          step={1}
          value={timelineStep}
          onChange={(e) => {
            setTimelinePlaying(false);
            setTimelineStep(Number(e.target.value));
          }}
          className="w-40 accent-[#257de0]"
          aria-label="Build timeline step"
        />

        <div className="min-w-[168px] max-w-[228px] leading-tight">
          <div
            data-testid="timeline-step-label"
            className="flex items-center gap-1.5 font-mono-num text-[11px] font-semibold text-[#257de0]"
          >
            <span>{complete ? `Complete · ${total} steps` : `Step ${timelineStep} / ${total}`}</span>
            {!complete && timelineStep > 0 && currentStep && (
              <span
                className={`rounded px-1 py-px text-[9.5px] font-bold ${
                  currentStep.op === "Cut" || currentStep.op === "Hole"
                    ? "bg-[#fdeaea] text-[#b3261e]"
                    : "bg-[#e6f6ee] text-[#0b6b45]"
                }`}
              >
                {currentStep.op === "Cut" || currentStep.op === "Hole" ? "− Cut" : "+ Add"}
              </span>
            )}
          </div>
          <div className="truncate text-[11px] text-[#00000099]">
            {complete
              ? "Every operation applied"
              : timelineStep === 0
                ? "Empty sketch plane"
                : `${currentStep.partName} · ${currentStep.label}`}
          </div>
        </div>

        <button
          type="button"
          onClick={() => {
            setTimelinePlaying(false);
            setTimelineStep(total);
            setTimelineOpen(false);
          }}
          className="flex h-7 w-7 items-center justify-center rounded-md text-[#00000077] hover:bg-black/5"
          title="Close timeline and show the finished model"
        >
          <ChevronDown className="h-3.5 w-3.5" />
        </button>
      </div>
    </div>
  );
}
