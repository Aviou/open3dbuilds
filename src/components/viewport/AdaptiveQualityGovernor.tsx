"use client";

// Spec 06 §2.1(2)-5 — 5-Tier Adaptive Frame-Rate DPR / Shadow LOD Governor.
//
// Keeps orbit, drag and timeline scrubbing fluid by stepping render resolution and shadow-map
// resolution down the moment measured frame time exceeds the 17.6 / 22 / 36 ms budgets, then
// restores full retina quality 15 frames after the user stops interacting.
//
// Everything runs off refs and direct renderer mutation — zero React state per frame.

import { useEffect, useMemo, useRef } from "react";
import * as THREE from "three";
import { useFrame, useThree } from "@react-three/fiber";
import { tactileMaterialCacheSize } from "@/lib/assets/material-cache";

export interface QualityTier {
  /** Multiplier applied to the device pixel ratio ceiling. */
  dprScale: number;
  /** Square shadow-map edge in texels (0 disables shadow casting entirely). */
  shadowMapSize: number;
}

/** Tier 0 = full retina studio quality … Tier 4 = emergency fluidity mode. */
export const QUALITY_TIERS: QualityTier[] = [
  { dprScale: 1.0, shadowMapSize: 2048 },
  { dprScale: 0.85, shadowMapSize: 1536 },
  { dprScale: 0.72, shadowMapSize: 1024 },
  { dprScale: 0.6, shadowMapSize: 512 },
  { dprScale: 0.5, shadowMapSize: 0 },
];

/** Frames of uninterrupted idle required before quality is restored one tier (Spec 06). */
const IDLE_FRAMES_TO_RESTORE = 15;

export interface ViewportTelemetry {
  tier: number;
  dpr: number;
  shadowMapSize: number;
  frameMs: number;
  fps: number;
  drawCalls: number;
  triangles: number;
  programs: number;
  geometries: number;
  textures: number;
  cachedMaterials: number;
  interacting: boolean;
  /** Monotonic counter of rendered frames (stays flat at 0 delta while idle in demand mode). */
  frameCount: number;
}

declare global {
  interface Window {
    __o3dTelemetry?: ViewportTelemetry;
  }
}

export function AdaptiveQualityGovernor({
  enabled = true,
  demandMode = false,
}: {
  enabled?: boolean;
  demandMode?: boolean;
}) {
  const gl = useThree((s) => s.gl);
  const scene = useThree((s) => s.scene);
  const setDpr = useThree((s) => s.setDpr);

  const tierRef = useRef(0);
  const emaMsRef = useRef(16);
  const idleFramesRef = useRef(0);
  const interactingUntilRef = useRef(0);
  const hudRef = useRef<HTMLElement | null>(null);
  const hudCooldownRef = useRef(0);
  const settleFramesRef = useRef(0);
  const frameCountRef = useRef(0);

  const baseDpr =
    typeof window === "undefined" ? 1 : Math.min(2, Math.max(1, window.devicePixelRatio || 1));

  /**
   * `?perf=1` additionally exposes the live scene + renderer for the headless visual
   * sweep, so it can assert on real material / environment state instead of guessing
   * from pixels. Never attached without the explicit opt-in flag.
   */
  useEffect(() => {
    if (typeof window === "undefined") return;
    if (!new URLSearchParams(window.location.search).has("perf")) return;
    const w = window as unknown as { __o3dScene?: unknown; __o3dRenderer?: unknown };
    w.__o3dScene = scene;
    w.__o3dRenderer = gl;
    return () => {
      delete w.__o3dScene;
      delete w.__o3dRenderer;
    };
  }, [scene, gl]);

  /**
   * `?tier=N` pins the quality tier. Used by the headless visual-regression sweep, where a
   * software GL rasteriser is far slower than any real GPU and would otherwise drag every
   * screenshot down to the lowest tier (shadows off, 0.5x DPR).
   */
  const pinnedTier = useMemo(() => {
    if (typeof window === "undefined") return null;
    const raw = new URLSearchParams(window.location.search).get("tier");
    if (raw === null) return null;
    const n = Number.parseInt(raw, 10);
    return Number.isFinite(n) ? Math.max(0, Math.min(QUALITY_TIERS.length - 1, n)) : null;
  }, []);

  // --- Interaction tracking (orbit / drag / wheel / timeline scrub) ------------------------
  useEffect(() => {
    if (!enabled) return;
    const canvas = gl.domElement;
    const markInteraction = () => {
      interactingUntilRef.current = performance.now() + 140;
    };
    const onPointerMove = (e: PointerEvent) => {
      if (e.buttons !== 0) markInteraction();
    };

    canvas.addEventListener("pointerdown", markInteraction);
    canvas.addEventListener("pointermove", onPointerMove);
    canvas.addEventListener("wheel", markInteraction, { passive: true });
    window.addEventListener("o3d:interaction", markInteraction);

    return () => {
      canvas.removeEventListener("pointerdown", markInteraction);
      canvas.removeEventListener("pointermove", onPointerMove);
      canvas.removeEventListener("wheel", markInteraction);
      window.removeEventListener("o3d:interaction", markInteraction);
    };
  }, [enabled, gl]);

  // --- Tier application --------------------------------------------------------------------
  const applyTier = (tierIndex: number) => {
    const tier = QUALITY_TIERS[tierIndex];
    const nextDpr = Math.max(0.75, baseDpr * tier.dprScale);
    setDpr(nextDpr);

    const shadowsOn = tier.shadowMapSize > 0;
    gl.shadowMap.enabled = shadowsOn;

    scene.traverse((obj) => {
      const light = obj as THREE.DirectionalLight;
      if (!light.isDirectionalLight || !light.shadow) return;
      if (!shadowsOn) {
        light.castShadow = false;
        return;
      }
      light.castShadow = light.userData.o3dWantsShadow !== false;
      if (light.shadow.mapSize.width !== tier.shadowMapSize) {
        light.shadow.mapSize.setScalar(tier.shadowMapSize);
        // Force three.js to reallocate the depth target at the new resolution.
        light.shadow.map?.dispose();
        light.shadow.map = null;
      }
    });
    // Shader programs reference the shadow switch, so they must be recompiled once.
    gl.shadowMap.needsUpdate = true;
  };

  useEffect(() => {
    if (!enabled) return;
    // Remember which lights legitimately cast shadows so tier 4 can restore them faithfully.
    scene.traverse((obj) => {
      const light = obj as THREE.DirectionalLight;
      if (light.isDirectionalLight) light.userData.o3dWantsShadow = light.castShadow;
    });
    applyTier(tierRef.current);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [enabled, scene]);

  useEffect(() => {
    if (typeof document === "undefined") return;
    hudRef.current = document.querySelector("[data-o3d-perf-hud]");
  });

  // --- Per-frame measurement & telemetry ----------------------------------------------------
  useFrame((_, dt) => {
    if (!enabled) return;

    frameCountRef.current += 1;
    const interacting = performance.now() < interactingUntilRef.current;

    // In frameloop="demand" mode, the first frame after sitting idle carries a large wall-clock dt.
    // Never feed an idle wakeup gap into the frame-time EMA or downgrade quality tier because of it.
    const isDemandIdleWakeup = demandMode && !interacting && dt > 0.14;
    const frameMs = isDemandIdleWakeup ? emaMsRef.current : Math.min(200, dt * 1000);
    if (!isDemandIdleWakeup) {
      // Exponential moving average smooths single-frame spikes (GC, shader compiles).
      emaMsRef.current = emaMsRef.current * 0.82 + frameMs * 0.18;
    }
    const ema = emaMsRef.current;

    const tier = tierRef.current;

    if (pinnedTier !== null) {
      if (tier !== pinnedTier) {
        tierRef.current = pinnedTier;
        applyTier(pinnedTier);
      }
    } else
    // Ignore the handful of frames right after a tier change: the resize + shadow realloc
    // itself costs time and would otherwise cascade straight down to tier 4.
    if (settleFramesRef.current > 0) {
      settleFramesRef.current--;
    } else if (ema > 36 && tier < QUALITY_TIERS.length - 1) {
      tierRef.current = Math.min(QUALITY_TIERS.length - 1, tier + 2);
      applyTier(tierRef.current);
      settleFramesRef.current = 8;
      idleFramesRef.current = 0;
    } else if (ema > 22 && tier < QUALITY_TIERS.length - 1) {
      tierRef.current = tier + 1;
      applyTier(tierRef.current);
      settleFramesRef.current = 8;
      idleFramesRef.current = 0;
    } else if (interacting && ema > 17.6 && tier < 2) {
      tierRef.current = tier + 1;
      applyTier(tierRef.current);
      settleFramesRef.current = 8;
      idleFramesRef.current = 0;
    } else if (!interacting && ema <= 19.2 && tier > 0) {
      // Standard 60 Hz displays run at ~16.67 ms/frame, so allow smooth recovery at >= 52 FPS.
      idleFramesRef.current++;
      if (idleFramesRef.current >= IDLE_FRAMES_TO_RESTORE) {
        tierRef.current = tier - 1;
        applyTier(tierRef.current);
        settleFramesRef.current = 8;
        idleFramesRef.current = 0;
      }
    } else {
      idleFramesRef.current = 0;
    }

    const info = gl.info;
    const telemetry: ViewportTelemetry = {
      tier: tierRef.current,
      dpr: Number(gl.getPixelRatio().toFixed(2)),
      shadowMapSize: QUALITY_TIERS[tierRef.current].shadowMapSize,
      frameMs: Number(ema.toFixed(2)),
      fps: Math.round(1000 / Math.max(1, ema)),
      drawCalls: info.render.calls,
      triangles: info.render.triangles,
      programs: info.programs?.length ?? 0,
      geometries: info.memory.geometries,
      textures: info.memory.textures,
      cachedMaterials: tactileMaterialCacheSize(),
      interacting,
      frameCount: frameCountRef.current,
    };
    window.__o3dTelemetry = telemetry;

    // Optional on-screen HUD, refreshed at ~4 Hz via direct DOM mutation (no React state).
    hudCooldownRef.current -= frameMs;
    if (hudRef.current && hudCooldownRef.current <= 0) {
      hudCooldownRef.current = 250;
      hudRef.current.textContent =
        `T${telemetry.tier} · ${telemetry.fps} fps · ${telemetry.frameMs} ms · ` +
        `${telemetry.drawCalls} calls · ${(telemetry.triangles / 1000).toFixed(0)}k tris · ` +
        `dpr ${telemetry.dpr} · shadow ${telemetry.shadowMapSize || "off"}`;
    }
  });

  return null;
}
