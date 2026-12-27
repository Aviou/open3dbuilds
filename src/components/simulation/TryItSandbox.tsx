"use client";

// Spec 04 §2 & Spec 05 §3E + Pass 5 Grab-Lift-Throw Upgrade:
// Try it Interactive 6-DOF Physics Sandbox:
// - Hovering any grabbable object shows grab cursor + tactile "Drag to grab & throw" pill
// - Pointer-down locks OrbitControls, attaches 3D spring-damper grab constraint lifting & swinging object off desk
// - Release imparts smoothed 80ms linear + angular throw velocity into full 6-DOF ballistic/bounce physics
// - Procedural Web Audio plastic-on-wood clack/thud scaled by impact velocity
// - Dynamic height-responsive warm-charcoal Gaussian contact shadow decal under the assembly
// - One-click "Drop / Throw Test" & "Reset" buttons

import React, { useEffect, useMemo, useRef, useState } from "react";
import * as THREE from "three";
import { useFrame, useThree, type ThreeEvent } from "@react-three/fiber";
import { Html } from "@react-three/drei";
import {
  CheckCircle2,
  Hand,
  MessageCircle,
  Pause,
  Play,
  RotateCcw,
  Sparkles,
  Volume2,
  VolumeX,
} from "lucide-react";
import { useWorkbenchStore } from "@/stores/useWorkbenchStore";
import { analyzeStaticTipping } from "@/lib/physics/tip-analysis";
import { recordCanvasClip } from "@/lib/export/mp4-muxer";
import { SHOWCASE_ASSEMBLIES } from "@/lib/kernel/showcase-assemblies";
import { CUSTOM_TRY_IT_SCENES } from "@/lib/kernel/custom-metadata";
import { getTactileCadMaterial } from "@/lib/assets/material-cache";
import { DeskRoomStage } from "@/components/scenes/DeskRoomStage";
import { CrispEdgesLayer } from "@/components/viewport/CrispEdgesLayer";
import { getPropAssetResolver } from "@/lib/assets/PropAssetResolver";
import { ASSEMBLY_BODY_ID } from "@/workers/protocol";
import { planetaryTrainDelta } from "@/lib/kernel/planetary-kinematics";
import type { PhysicsFrameState } from "@/workers/mujoco.worker";

/** Procedural Web Audio API plastic-on-wood contact thud / clack scaled by impact velocity (0..1) */
function playProceduralContactSound(kind: "thud" | "click", muted: boolean, intensity = 0.7): void {
  if (muted || typeof window === "undefined") return;
  try {
    const AudioCtx =
      window.AudioContext || (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
    if (!AudioCtx) return;
    const ctx = new AudioCtx();
    const now = ctx.currentTime;
    const amp = Math.max(0.05, Math.min(0.32, intensity * 0.28));

    // Low wooden desk resonance thump
    const osc = ctx.createOscillator();
    const gain = ctx.createGain();
    osc.type = kind === "click" ? "triangle" : "sine";
    osc.frequency.setValueAtTime(kind === "click" ? 980 : 140 + intensity * 120, now);
    osc.frequency.exponentialRampToValueAtTime(kind === "click" ? 260 : 52, now + 0.09);
    gain.gain.setValueAtTime(amp, now);
    gain.gain.exponentialRampToValueAtTime(0.001, now + 0.13);
    osc.connect(gain);
    gain.connect(ctx.destination);
    osc.start(now);
    osc.stop(now + 0.14);

    // Crisp PLA plastic clack transient harmonic
    if (kind === "thud" && intensity > 0.2) {
      const clack = ctx.createOscillator();
      const cGain = ctx.createGain();
      clack.type = "triangle";
      clack.frequency.setValueAtTime(520 + intensity * 420, now);
      clack.frequency.exponentialRampToValueAtTime(190, now + 0.035);
      cGain.gain.setValueAtTime(amp * 0.55, now);
      cGain.gain.exponentialRampToValueAtTime(0.001, now + 0.042);
      clack.connect(cGain);
      cGain.connect(ctx.destination);
      clack.start(now);
      clack.stop(now + 0.045);
    }

    setTimeout(() => void ctx.close().catch(() => {}), 220);
  } catch {
    // autoplay blocked
  }
}

/** Dynamic desk bodies that the physics worker simulates and the user can grab & throw. */
const GRABBABLE_BODIES: Array<{
  id: string;
  propId: string;
  targetSizeMm: [number, number, number];
  originMm: [number, number, number];
  rotationZ?: number;
  tintColor?: string;
  radiusMm: number;
  heightMm: number;
  massGrams: number;
  restitution: number;
  friction: number;
  shadow: { rx: number; ry: number; opacity: number };
  /** Sound character on contact — ceramic rings brighter than wood. */
  timbre: "wood" | "ceramic" | "paper";
}> = [
  {
    id: "toy_car",
    propId: "toy_car",
    targetSizeMm: [76, 42, 39],
    originMm: [-155, -24, 0],
    tintColor: "#d04434",
    radiusMm: 42,
    heightMm: 39,
    massGrams: 40,
    restitution: 0.22,
    friction: 0.05,
    shadow: { rx: 44, ry: 28, opacity: 0.48 },
    timbre: "wood",
  },
  {
    id: "mug",
    propId: "mug",
    targetSizeMm: [114, 84, 94],
    originMm: [195, -55, 0],
    rotationZ: -0.55,
    radiusMm: 54,
    heightMm: 94,
    massGrams: 340,
    restitution: 0.12,
    friction: 0.62,
    shadow: { rx: 48, ry: 48, opacity: 0.48 },
    timbre: "ceramic",
  },
  {
    id: "book_top",
    propId: "book",
    targetSizeMm: [148, 210, 24],
    originMm: [-218, 114, 26],
    rotationZ: -0.06,
    tintColor: "#b5533c",
    radiusMm: 88,
    heightMm: 24,
    massGrams: 480,
    restitution: 0.08,
    friction: 0.7,
    shadow: { rx: 86, ry: 112, opacity: 0.4 },
    timbre: "paper",
  },
];

/** Warm-charcoal Gaussian contact shadow decal that tracks a dynamic body's height. */
function DynamicContactShadow({
  rx,
  ry,
  registerRef,
}: {
  rx: number;
  ry: number;
  registerRef: (mesh: THREE.Mesh | null, mat: THREE.ShaderMaterial) => void;
}) {
  const mat = useMemo(
    () =>
      new THREE.ShaderMaterial({
        transparent: true,
        depthWrite: false,
        uniforms: { uOpacity: { value: 0.48 } },
        vertexShader: `varying vec2 vUv; void main(){ vUv = uv * 2.0 - 1.0; gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0); }`,
        fragmentShader: `precision highp float; uniform float uOpacity; varying vec2 vUv; void main(){ float d = dot(vUv, vUv); float a = uOpacity * exp(-3.0 * d) * (1.0 - smoothstep(0.55, 1.0, d)); gl_FragColor = vec4(0.07, 0.047, 0.024, a); }`,
      }),
    [],
  );
  useEffect(() => () => mat.dispose(), [mat]);

  return (
    <mesh
      ref={(m) => registerRef(m, mat)}
      position={[0, 0, 0.2]}
      material={mat}
      renderOrder={-135}
    >
      <planeGeometry args={[rx * 2.45, ry * 2.45]} />
    </mesh>
  );
}

export function TryItScene3D() {
  const { camera, gl } = useThree();
  const assemblyId = useWorkbenchStore((s) => s.assemblyId);
  const parts = useWorkbenchStore((s) => s.parts);
  const instances = useWorkbenchStore((s) => s.instances);
  const totalMassGrams = useWorkbenchStore((s) => s.totalMassGrams);
  const tryItSceneId = useWorkbenchStore((s) => s.tryItSceneId);
  const tryItPlaying = useWorkbenchStore((s) => s.tryItPlaying);
  const tryItSliderValue = useWorkbenchStore((s) => s.tryItSliderValue);
  const tryItWinterLighting = useWorkbenchStore((s) => s.tryItWinterLighting);
  const setTryItReadoutText = useWorkbenchStore((s) => s.setTryItReadoutText);
  const setTryItInteractMode = useWorkbenchStore((s) => s.setTryItInteractMode);
  const fdmLayersEnabled = useWorkbenchStore((s) => s.fdmLayersEnabled);
  const showEdges = useWorkbenchStore((s) => s.showEdges);

  const tryItScenes = assemblyId !== "custom" ? SHOWCASE_ASSEMBLIES[assemblyId].tryItScenes : CUSTOM_TRY_IT_SCENES;
  const sceneSpec = tryItScenes.find((s) => s.id === tryItSceneId) ?? tryItScenes[0];

  const assemblyGroupRef = useRef<THREE.Group>(null);
  const shadowDecalRef = useRef<THREE.Mesh>(null);
  const tapBallRef = useRef<THREE.Mesh>(null);
  const workerRef = useRef<Worker | null>(null);

  // Imperative handles for every dynamic desk prop (group + its contact-shadow decal).
  const propNodesRef = useRef(
    new Map<string, { group: THREE.Group | null; shadow: THREE.Mesh | null; shadowMat: THREE.ShaderMaterial | null }>(),
  );

  // Interactive 3D Grab-Lift-Throw state (refs only — never re-renders mid-drag)
  const grabbingRef = useRef(false);
  const grabBodyIdRef = useRef<string | null>(null);
  const grabPlaneRef = useRef(new THREE.Plane());
  const grabOffsetRef = useRef(new THREE.Vector3());
  const grabTargetRef = useRef<[number, number, number] | null>(null);
  const dragHistoryRef = useRef<Array<{ t: number; x: number; y: number; z: number }>>([]);
  const lastSoundMsRef = useRef(0);
  const readoutCooldownRef = useRef(0);

  const [hoveredBodyId, setHoveredBodyId] = useState<string | null>(null);
  const [isGrabbing, setIsGrabbing] = useState(false);

  // Height-responsive warm-charcoal Gaussian contact shadow for the CAD assembly
  const dynamicShadowMat = useMemo(
    () =>
      new THREE.ShaderMaterial({
        transparent: true,
        depthWrite: false,
        uniforms: { uOpacity: { value: 0.48 } },
        vertexShader: `varying vec2 vUv; void main(){ vUv = uv * 2.0 - 1.0; gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0); }`,
        fragmentShader: `precision highp float; uniform float uOpacity; varying vec2 vUv; void main(){ float d = dot(vUv, vUv); float a = uOpacity * exp(-3.0 * d) * (1.0 - smoothstep(0.55, 1.0, d)); gl_FragColor = vec4(0.07, 0.047, 0.024, a); }`,
      }),
    [],
  );
  useEffect(() => () => dynamicShadowMat.dispose(), [dynamicShadowMat]);

  // Cursor feedback for grab & grabbing
  useEffect(() => {
    if (isGrabbing) {
      document.body.style.cursor = "grabbing";
    } else if (hoveredBodyId) {
      document.body.style.cursor = "grab";
    } else {
      document.body.style.cursor = "";
    }
    return () => {
      document.body.style.cursor = "";
    };
  }, [hoveredBodyId, isGrabbing]);

  // Spawn the multi-body 6-DOF physics worker & wire custom throw/reset window events
  useEffect(() => {
    if (typeof Worker === "undefined") return;
    let w: Worker | null = null;
    try {
      w = new Worker(new URL("../../workers/mujoco.worker.ts", import.meta.url), {
        type: "module",
      });
      w.onmessage = (ev: MessageEvent<PhysicsFrameState>) => {
        const frame = ev.data;
        if (!frame || frame.type !== "frame") return;

        // --- CAD assembly transform (written straight to the Object3D) -------------------
        if (assemblyGroupRef.current) {
          assemblyGroupRef.current.position.set(...frame.assemblyOffsetMm);
          assemblyGroupRef.current.rotation.set(
            (frame.assemblyRotDeg[0] * Math.PI) / 180,
            (frame.assemblyRotDeg[1] * Math.PI) / 180,
            (frame.assemblyRotDeg[2] * Math.PI) / 180,
          );
        }

        // Assembly contact shadow decal on the oak desk (Z = 0.20 mm)
        if (shadowDecalRef.current) {
          const [ax, ay, az] = frame.assemblyOffsetMm;
          shadowDecalRef.current.position.set(ax, ay + 12, 0.2);
          const s = 1 + Math.max(0, az) / 145;
          shadowDecalRef.current.scale.set(s, s, 1);
          dynamicShadowMat.uniforms.uOpacity.value = 0.48 * Math.exp(-Math.max(0, az) / 120);
        }

        // --- Every dynamic desk prop ------------------------------------------------------
        for (const spec of GRABBABLE_BODIES) {
          const bodyFrame = frame.bodies[spec.id];
          const nodes = propNodesRef.current.get(spec.id);
          if (!bodyFrame || !nodes) continue;
          const [px, py, pz] = bodyFrame.positionMm;
          if (nodes.group) {
            nodes.group.position.set(
              spec.originMm[0] + px,
              spec.originMm[1] + py,
              spec.originMm[2] + pz,
            );
            nodes.group.rotation.set(
              (bodyFrame.rotationDeg[0] * Math.PI) / 180,
              (bodyFrame.rotationDeg[1] * Math.PI) / 180,
              (spec.rotationZ ?? 0) + (bodyFrame.rotationDeg[2] * Math.PI) / 180,
            );
          }
          if (nodes.shadow && nodes.shadowMat) {
            const height = Math.max(0, spec.originMm[2] + pz);
            nodes.shadow.position.set(spec.originMm[0] + px, spec.originMm[1] + py, 0.2);
            const s = 1 + height / 145;
            nodes.shadow.scale.set(s, s, 1);
            nodes.shadowMat.uniforms.uOpacity.value = spec.shadow.opacity * Math.exp(-height / 120);
          }
        }

        if (tapBallRef.current) {
          tapBallRef.current.visible = frame.tapPulse > 0.05;
          tapBallRef.current.position.set(16, -24 - (1 - frame.tapPulse) * 28, 122);
        }

        // Velocity-scaled plastic-on-wood contact audio (throttled 75 ms so bounces stay crisp)
        if (frame.impactOccurred && frame.impactIntensity > 0.08) {
          const now = performance.now();
          if (now - lastSoundMsRef.current > 75) {
            lastSoundMsRef.current = now;
            playProceduralContactSound("thud", useWorkbenchStore.getState().tryItMuted, frame.impactIntensity);
          }
        }

        // Telemetry text is the only value React needs, and only for a readout pill —
        // publish it at ~6 Hz instead of once per physics frame.
        const nowMs = performance.now();
        if (nowMs - readoutCooldownRef.current > 165 && frame.readoutText) {
          readoutCooldownRef.current = nowMs;
          const engineTag = frame.mujocoWasmLoaded ? "MuJoCo" : "Fallback";
          const txt = frame.readoutText.includes("MuJoCo") || frame.readoutText.includes("Fallback")
            ? frame.readoutText
            : `${frame.readoutText} · ${engineTag}`;
          setTryItReadoutText(txt);
        }
      };
      // Compute real mass-weighted center of mass, extents, and downsampled world surface hull
      // for MuJoCo convex-hull collision (excluding reference context parts like desk/phone).
      const partLookup = new Map(parts.map((p) => [p.partId, p]));
      let minX = Infinity, minY = Infinity, minZ = Infinity;
      let maxX = -Infinity, maxY = -Infinity, maxZ = -Infinity;
      let massSum = 0, comX = 0, comY = 0, comZ = 0;
      const allWorldVerts: number[] = [];

      for (const inst of instances) {
        const p = partLookup.get(inst.partId);
        if (!p || p.process === "reference") continue;
        const m = inst.matrix16;
        const pos = p.positions;
        const vCount = Math.floor(pos.length / 3);
        const stride = Math.max(1, Math.floor(vCount / 64));
        let pCx = 0, pCy = 0, pCz = 0, pSamples = 0;
        for (let v = 0; v < vCount; v += stride) {
          const lx = pos[v * 3], ly = pos[v * 3 + 1], lz = pos[v * 3 + 2];
          const wx = m[0] * lx + m[4] * ly + m[8] * lz + m[12];
          const wy = m[1] * lx + m[5] * ly + m[9] * lz + m[13];
          const wz = m[2] * lx + m[6] * ly + m[10] * lz + m[14];
          if (wx < minX) minX = wx; if (wx > maxX) maxX = wx;
          if (wy < minY) minY = wy; if (wy > maxY) maxY = wy;
          if (wz < minZ) minZ = wz; if (wz > maxZ) maxZ = wz;
          pCx += wx; pCy += wy; pCz += wz; pSamples++;
          allWorldVerts.push(wx, wy, wz);
        }
        if (pSamples > 0) {
          const wMass = Math.max(1, p.massGrams || 10);
          massSum += wMass;
          comX += (pCx / pSamples) * wMass;
          comY += (pCy / pSamples) * wMass;
          comZ += (pCz / pSamples) * wMass;
        }
      }

      // Downsample deduplicated hull vertices to <= 120 points for fast MuJoCo QuickHull
      const baseZ = Number.isFinite(minZ) ? minZ : 0;
      const hullVerticesMm: number[] = [];
      const seenVerts = new Set<string>();
      const totalPts = Math.floor(allWorldVerts.length / 3);
      const keepStep = Math.max(1, Math.floor(totalPts / 120));
      for (let i = 0; i < totalPts; i += keepStep) {
        const vx = allWorldVerts[i * 3], vy = allWorldVerts[i * 3 + 1], vz = allWorldVerts[i * 3 + 2] - baseZ;
        const key = `${Math.round(vx * 2)},${Math.round(vy * 2)},${Math.round(vz * 2)}`;
        if (!seenVerts.has(key)) {
          seenVerts.add(key);
          hullVerticesMm.push(vx, vy, vz);
        }
      }

      const assemblyExtentsMm: [number, number, number] | undefined =
        Number.isFinite(minX)
          ? [Math.max(4, maxX - minX), Math.max(4, maxY - minY), Math.max(2, maxZ - minZ)]
          : undefined;
      const assemblyComMm: [number, number, number] | undefined =
        massSum > 0 ? [comX / massSum, comY / massSum, comZ / massSum - baseZ] : undefined;

      w.postMessage({
        type: "init",
        assemblyId,
        sceneKind: sceneSpec.kind,
        massGrams: totalMassGrams || 180,
        sliderValue: tryItSliderValue,
        assemblyExtentsMm,
        assemblyComMm,
        assemblyHullVerticesMm: hullVerticesMm.length >= 12 ? hullVerticesMm : undefined,
        bodies: GRABBABLE_BODIES.map((b) => ({
          id: b.id,
          originMm: b.originMm,
          radiusMm: b.radiusMm,
          heightMm: b.heightMm,
          massGrams: b.massGrams,
          restitution: b.restitution,
          friction: b.friction,
        })),
      });
      workerRef.current = w;
    } catch {
      workerRef.current = null;
    }

    const onThrowTest = () => {
      workerRef.current?.postMessage({ type: "drop_throw_test" });
    };
    const onReset = () => {
      grabbingRef.current = false;
      grabBodyIdRef.current = null;
      grabTargetRef.current = null;
      setIsGrabbing(false);
      setTryItInteractMode("rotate");
      workerRef.current?.postMessage({
        type: "reset",
        sceneKind: sceneSpec.kind,
        sliderValue: useWorkbenchStore.getState().tryItSliderValue,
      });
    };
    window.addEventListener("o3d:tryit-throw", onThrowTest);
    window.addEventListener("o3d:tryit-reset", onReset);

    return () => {
      window.removeEventListener("o3d:tryit-throw", onThrowTest);
      window.removeEventListener("o3d:tryit-reset", onReset);
      w?.terminate();
      workerRef.current = null;
    };
  }, [assemblyId, sceneSpec.kind, totalMassGrams, parts.length, setTryItReadoutText, setTryItInteractMode, dynamicShadowMat]); // eslint-disable-line react-hooks/exhaustive-deps

  // Window-level pointermove / pointerup listeners for rock-solid 3D grab, lift & throw
  useEffect(() => {
    const raycaster = new THREE.Raycaster();
    const ndc = new THREE.Vector2();
    const hitPt = new THREE.Vector3();

    const onWindowPointerMove = (e: PointerEvent) => {
      if (!grabbingRef.current) return;
      const rect = gl.domElement.getBoundingClientRect();
      ndc.x = ((e.clientX - rect.left) / rect.width) * 2 - 1;
      ndc.y = -((e.clientY - rect.top) / rect.height) * 2 + 1;
      raycaster.setFromCamera(ndc, camera);
      if (raycaster.ray.intersectPlane(grabPlaneRef.current, hitPt)) {
        const tx = hitPt.x + grabOffsetRef.current.x;
        const ty = hitPt.y + grabOffsetRef.current.y;
        const tz = Math.max(12, hitPt.z + grabOffsetRef.current.z);
        grabTargetRef.current = [tx, ty, tz];
        const now = performance.now();
        dragHistoryRef.current.push({ t: now, x: tx, y: ty, z: tz });
        // Keep the last 120 ms of samples for a smooth release velocity estimate.
        const cutoff = now - 120;
        while (dragHistoryRef.current.length > 2 && dragHistoryRef.current[0].t < cutoff) {
          dragHistoryRef.current.shift();
        }
      }
    };

    const onWindowPointerUp = () => {
      if (!grabbingRef.current) return;
      const bodyId = grabBodyIdRef.current;
      grabbingRef.current = false;
      grabBodyIdRef.current = null;
      setIsGrabbing(false);
      setTryItInteractMode("rotate");

      // Smoothed release velocity from the last ~80-120 ms of pointer motion.
      const hist = dragHistoryRef.current;
      let vx = 0,
        vy = 0,
        vz = 0;
      if (hist.length >= 2) {
        const first = hist[0];
        const last = hist[hist.length - 1];
        const dtSec = Math.max(0.016, (last.t - first.t) / 1000);
        vx = ((last.x - first.x) / dtSec) * 0.92;
        vy = ((last.y - first.y) / dtSec) * 0.92;
        vz = ((last.z - first.z) / dtSec) * 0.92;
      }

      grabTargetRef.current = null;
      dragHistoryRef.current = [];
      workerRef.current?.postMessage({
        type: "release",
        bodyId: bodyId ?? undefined,
        velocityMmPerSec: [vx, vy, vz],
        angularVelDegPerSec: [vy * 0.16, -vx * 0.16, (vx - vy) * 0.08],
      });
    };

    window.addEventListener("pointermove", onWindowPointerMove);
    window.addEventListener("pointerup", onWindowPointerUp);
    return () => {
      window.removeEventListener("pointermove", onWindowPointerMove);
      window.removeEventListener("pointerup", onWindowPointerUp);
    };
  }, [camera, gl, setTryItInteractMode]);

  useFrame((_, dt) => {
    if (!workerRef.current) return;
    if (!tryItPlaying && !grabbingRef.current) return;
    workerRef.current.postMessage({
      type: "step",
      dt,
      grabBodyId: grabBodyIdRef.current,
      grabTargetMm: grabTargetRef.current,
      sliderValue: tryItSliderValue,
    });
  });

  const partMap = useMemo(() => new Map(parts.map((p) => [p.partId, p])), [parts]);
  const geometries = useMemo(() => {
    const map = new Map<string, THREE.BufferGeometry>();
    for (const p of parts) {
      const g = new THREE.BufferGeometry();
      g.setAttribute("position", new THREE.BufferAttribute(p.positions, 3));
      g.setAttribute("normal", new THREE.BufferAttribute(p.normals, 3));
      g.setIndex(new THREE.BufferAttribute(p.indices, 1));
      map.set(p.partId, g);
    }
    return map;
  }, [parts]);

  useEffect(() => {
    return () => {
      for (const g of geometries.values()) g.dispose();
    };
  }, [geometries]);

  const isCableXray = sceneSpec.kind === "cable_check";
  const isGearSpin = sceneSpec.kind === "spin_gears";
  const isHangLoad = sceneSpec.kind === "hang_load";

  /**
   * The body ghosted by the "see inside" scenes. The phone stand hides its cable channel in
   * the base; every other assembly ghosts its largest shell so the internals read.
   */
  const xrayBodyId =
    assemblyId === "phone-stand"
      ? "base"
      : assemblyId === "headphone-clamp"
        ? "clamp_frame"
        : (instances[0]?.bodyId ?? "");

  // Live planetary kinematics: per-instance group matrices driven straight from refs.
  const gearGroupsRef = useRef(new Map<string, THREE.Group>());
  const gearAngleRef = useRef(0);
  const gearWasSpinningRef = useRef(false);
  const assembledMats = useMemo(() => {
    const m = new Map<string, THREE.Matrix4>();
    for (const inst of instances) m.set(inst.bodyId, new THREE.Matrix4().fromArray(inst.matrix16));
    return m;
  }, [instances]);

  useFrame((_, dt) => {
    if (!isGearSpin) {
      if (gearWasSpinningRef.current) {
        gearWasSpinningRef.current = false;
        gearAngleRef.current = 0;
        for (const g of gearGroupsRef.current.values()) g.matrix.identity();
      }
      return;
    }
    gearWasSpinningRef.current = true;
    const st = useWorkbenchStore.getState();
    if (st.tryItPlaying) {
      const sunRpm = Math.max(30, Math.min(320, st.tryItSliderValue));
      gearAngleRef.current += ((sunRpm * Math.PI * 2) / 60) * Math.min(dt, 0.05);
    }
    for (const [bodyId, group] of gearGroupsRef.current) {
      const assembled = assembledMats.get(bodyId);
      if (!assembled) continue;
      planetaryTrainDelta(bodyId, gearAngleRef.current, assembled, group.matrix);
      group.matrixWorldNeedsUpdate = true;
    }
  });

  /**
   * Starts a grab on any dynamic body: locks OrbitControls, builds a camera-facing drag
   * plane through the hit point (so dragging up genuinely lifts the object off the desk)
   * and hands the hand-weld target to the physics worker.
   */
  const beginGrab = (bodyId: string, worldOrigin: THREE.Vector3, e: ThreeEvent<PointerEvent>) => {
    e.stopPropagation();
    const camDir = new THREE.Vector3();
    camera.getWorldDirection(camDir);
    grabPlaneRef.current.setFromNormalAndCoplanarPoint(camDir.negate(), e.point);
    grabOffsetRef.current.copy(worldOrigin).sub(e.point);

    // Immediate tactile 18 mm lift impulse on pick-up.
    const startTarget: [number, number, number] = [
      worldOrigin.x,
      worldOrigin.y,
      Math.max(22, worldOrigin.z + 18),
    ];

    grabbingRef.current = true;
    grabBodyIdRef.current = bodyId;
    grabTargetRef.current = startTarget;
    dragHistoryRef.current = [
      { t: performance.now(), x: startTarget[0], y: startTarget[1], z: startTarget[2] },
    ];
    setIsGrabbing(true);
    setTryItInteractMode("drag"); // locks OrbitControls immediately
    playProceduralContactSound("click", useWorkbenchStore.getState().tryItMuted, 0.45);
  };

  const handleAssemblyPointerDown = (e: ThreeEvent<PointerEvent>) => {
    const curPos = assemblyGroupRef.current
      ? assemblyGroupRef.current.position.clone()
      : new THREE.Vector3(0, 0, 0);
    beginGrab(ASSEMBLY_BODY_ID, curPos, e);
  };

  return (
    <group>
      <DeskRoomStage winterLighting={tryItWinterLighting} />

      {/* Dynamic Height-Responsive Warm-Charcoal Contact Shadow Decal under the CAD Assembly */}
      <mesh
        ref={shadowDecalRef}
        position={[0, 12, 0.2]}
        material={dynamicShadowMat}
        renderOrder={-135}
      >
        <planeGeometry args={[175, 205]} />
      </mesh>

      {/* Grabbable & Throwable 6-DOF Physics CAD Assembly */}
      <group
        ref={assemblyGroupRef}
        onPointerOver={(e) => {
          e.stopPropagation();
          setHoveredBodyId(ASSEMBLY_BODY_ID);
        }}
        onPointerOut={() => setHoveredBodyId((cur) => (cur === ASSEMBLY_BODY_ID ? null : cur))}
        onPointerDown={handleAssemblyPointerDown}
      >
        {instances.map((inst, idx) => {
          const part = partMap.get(inst.partId);
          const geo = geometries.get(inst.partId);
          if (!part || !geo) return null;
          // Try it stages the real desk room, so the reference desk slab would double up on
          // the scene's own worktop.
          if (part.process === "reference") return null;

          const mat4 = new THREE.Matrix4().fromArray(inst.matrix16);
          const mat = getTactileCadMaterial({
            colorHex: inst.colorHex,
            materialKind: inst.material,
            enableFdmLayers: fdmLayersEnabled,
            xray: isCableXray && inst.bodyId === xrayBodyId,
            hovered: hoveredBodyId === ASSEMBLY_BODY_ID && !isGrabbing,
            studioMode: true,
            secondaryOffsetIndex: idx,
          });

          return (
            <group
              key={inst.bodyId}
              matrixAutoUpdate={false}
              ref={(g) => {
                if (g) gearGroupsRef.current.set(inst.bodyId, g);
                else gearGroupsRef.current.delete(inst.bodyId);
              }}
            >
              <mesh geometry={geo} material={mat} matrix={mat4} matrixAutoUpdate={false} castShadow receiveShadow />
              <CrispEdgesLayer
                edgeLines={part.edgeLines}
                matrix={mat4}
                visible={showEdges}
                xray={isCableXray && inst.bodyId === xrayBodyId}
                stressMode={false}
                selected={isGrabbing && grabBodyIdRef.current === ASSEMBLY_BODY_ID}
                hovered={hoveredBodyId === ASSEMBLY_BODY_ID}
                clippingPlanes={[]}
              />
            </group>
          );
        })}

        {/* Tactile Hover Pill ("Drag to grab & throw") */}
        {(hoveredBodyId === ASSEMBLY_BODY_ID || isGrabbing) && (
          <Html position={[0, 0, 162]} center zIndexRange={[25, 0]}>
            <div className="pointer-events-none flex items-center gap-1.5 whitespace-nowrap rounded-full bg-[#0b0b0b]/85 px-2.5 py-1 text-[11px] font-medium text-white shadow-lg">
              <Hand className="h-3 w-3 text-[#60a5fa]" />
              <span>{isGrabbing ? "Lift & release to throw" : "Drag to grab & throw"}</span>
            </div>
          </Html>
        )}

        {/* Over-ear headphones resting in the clamp saddle during the hang load test */}
        {assemblyId === "headphone-clamp" && (isHangLoad || isCableXray) && (
          <HungHeadphones active={isHangLoad} saddle={[-34, 0, 39]} />
        )}

        {/* Three USB-C cables threaded through the comb slots during the clearance check */}
        {assemblyId === "headphone-clamp" && isCableXray && (
          <group>
            {[-11.8, 0, 11.8].map((offset) => (
              <mesh key={offset} castShadow>
                <tubeGeometry
                  args={[
                    new THREE.CatmullRomCurve3([
                      new THREE.Vector3(21, offset, 74),
                      new THREE.Vector3(21, offset, 64),
                      new THREE.Vector3(34, offset, 52),
                      new THREE.Vector3(58, offset * 1.6, 18),
                      new THREE.Vector3(96, offset * 2.4, 2.6),
                    ]),
                    30,
                    2.6,
                    10,
                    false,
                  ]}
                />
                <meshStandardMaterial color="#1f252e" roughness={0.74} />
              </mesh>
            ))}
          </group>
        )}

        {/* Smartphone seated on Phone Stand */}
        {assemblyId === "phone-stand" && (
          <ResolvedSandboxProp
            id="phone"
            targetSizeMm={[74, 8.5, 150]}
            position={[0, -8, 22]}
            rotation={[-(30 * Math.PI) / 180, 0, 0]}
          />
        )}

        {/* Braided USB-C Charging Cable cleanly routed through underside channel */}
        {isCableXray && assemblyId === "phone-stand" && (
          <group>
            <mesh position={[0, -6, 22]} rotation={[-(30 * Math.PI) / 180, 0, 0]}>
              <boxGeometry args={[11, 6.2, 14]} />
              <meshStandardMaterial color="#2b303a" roughness={0.35} metalness={0.65} />
            </mesh>
            <mesh castShadow>
              <tubeGeometry
                args={[
                  new THREE.CatmullRomCurve3([
                    new THREE.Vector3(0, -4, 18),
                    new THREE.Vector3(0, 18, 9),
                    new THREE.Vector3(0, 56, 3.2),
                    new THREE.Vector3(0, 128, 3.2),
                    new THREE.Vector3(38, 195, 2.8),
                  ]),
                  36,
                  2.5,
                  12,
                  false,
                ]}
              />
              <meshStandardMaterial color="#1f252e" roughness={0.72} />
            </mesh>
          </group>
        )}

        {/* Finger Tap Impulse Indicator Sphere */}
        <mesh ref={tapBallRef} visible={false}>
          <sphereGeometry args={[7, 16, 16]} />
          <meshStandardMaterial color="#d97757" emissive="#d97757" emissiveIntensity={0.4} />
        </mesh>
      </group>

      {/* Every grabbable desk prop: real rigid bodies with tracking contact shadows */}
      {GRABBABLE_BODIES.map((spec) => (
        <group key={spec.id}>
          <DynamicContactShadow
            rx={spec.shadow.rx}
            ry={spec.shadow.ry}
            registerRef={(mesh, mat) => {
              const cur = propNodesRef.current.get(spec.id) ?? { group: null, shadow: null, shadowMat: null };
              cur.shadow = mesh;
              cur.shadowMat = mat;
              propNodesRef.current.set(spec.id, cur);
            }}
          />
          <group
            ref={(g) => {
              const cur = propNodesRef.current.get(spec.id) ?? { group: null, shadow: null, shadowMat: null };
              cur.group = g;
              propNodesRef.current.set(spec.id, cur);
            }}
            position={spec.originMm}
            rotation={[0, 0, spec.rotationZ ?? 0]}
            onPointerOver={(e) => {
              e.stopPropagation();
              setHoveredBodyId(spec.id);
            }}
            onPointerOut={() => setHoveredBodyId((cur) => (cur === spec.id ? null : cur))}
            onPointerDown={(e) => {
              const nodes = propNodesRef.current.get(spec.id);
              const origin = nodes?.group
                ? nodes.group.position.clone()
                : new THREE.Vector3(...spec.originMm);
              beginGrab(spec.id, origin, e);
            }}
          >
            <ResolvedSandboxProp
              id={spec.propId}
              targetSizeMm={spec.targetSizeMm}
              tintColor={spec.tintColor}
              winterMode={spec.propId === "mug" ? tryItWinterLighting : undefined}
            />
            {hoveredBodyId === spec.id && !isGrabbing && (
              <Html position={[0, 0, spec.heightMm + 26]} center zIndexRange={[25, 0]}>
                <div className="pointer-events-none flex items-center gap-1.5 whitespace-nowrap rounded-full bg-[#0b0b0b]/85 px-2.5 py-1 text-[11px] font-medium text-white shadow-lg">
                  <Hand className="h-3 w-3 text-[#60a5fa]" />
                  <span>Drag to grab &amp; throw</span>
                </div>
              </Html>
            )}
          </group>
        </group>
      ))}

      {/* Rising Winter Steam Wisps above the hot ceramic mug (tracks the mug body) */}
      <MugSteamFollower
        active={tryItWinterLighting}
        getMug={() => propNodesRef.current.get("mug")?.group ?? null}
      />
    </group>
  );
}

/**
 * Over-ear headphones hanging in the clamp saddle: a padded headband arc with two swivelled
 * leatherette earcups. When the load test is running they descend onto the cradle and
 * settle with a short damped bounce, which is what the saddle deflection readout measures.
 */
function HungHeadphones({
  active,
  saddle,
}: {
  active: boolean;
  saddle: [number, number, number];
}) {
  const groupRef = useRef<THREE.Group>(null);
  const tRef = useRef(0);

  useFrame((_, dt) => {
    const g = groupRef.current;
    if (!g) return;
    if (!active) {
      tRef.current = 0;
      g.position.set(saddle[0], saddle[1], saddle[2]);
      return;
    }
    tRef.current += Math.min(dt, 0.05);
    const t = tRef.current;
    // Descend over 0.9 s, then a damped settle onto the ribbed cradle.
    const drop = t < 0.9 ? 78 * Math.pow(1 - t / 0.9, 2) : 0;
    const settle = t >= 0.9 ? Math.sin((t - 0.9) * 13) * 2.4 * Math.exp(-(t - 0.9) * 4.2) : 0;
    g.position.set(saddle[0], saddle[1], saddle[2] + drop + settle);
  });

  return (
    <group ref={groupRef} position={saddle}>
      {/* Padded headband arc seated in the saddle */}
      <mesh castShadow rotation={[Math.PI / 2, 0, 0]}>
        <torusGeometry args={[21, 4.2, 12, 36, Math.PI * 1.08]} />
        <meshPhysicalMaterial color="#20242b" roughness={0.52} clearcoat={0.3} clearcoatRoughness={0.5} />
      </mesh>
      {/* Two earcups on short yokes */}
      {[-1, 1].map((side) => (
        <group key={side} position={[side * 20.4, 0, 1.5]}>
          <mesh castShadow rotation={[0, Math.PI / 2, 0]}>
            <cylinderGeometry args={[13.5, 15.2, 9, 28]} />
            <meshPhysicalMaterial color="#2a2f38" roughness={0.46} clearcoat={0.35} clearcoatRoughness={0.42} />
          </mesh>
          <mesh position={[side * -4.6, 0, 0]} rotation={[0, Math.PI / 2, 0]}>
            <cylinderGeometry args={[12.2, 12.2, 5.4, 28]} />
            <meshStandardMaterial color="#15181d" roughness={0.88} />
          </mesh>
        </group>
      ))}
    </group>
  );
}

/** Resolves a prop through the hot-swappable CC0 / procedural asset pipeline. */
function ResolvedSandboxProp({
  id,
  targetSizeMm,
  position = [0, 0, 0],
  rotation = [0, 0, 0],
  tintColor,
  winterMode,
}: {
  id: string;
  targetSizeMm: [number, number, number];
  position?: [number, number, number];
  rotation?: [number, number, number];
  tintColor?: string;
  winterMode?: boolean;
}) {
  const [group, setGroup] = useState<THREE.Group | null>(null);

  useEffect(() => {
    let alive = true;
    void getPropAssetResolver()
      .resolve({ id, targetSizeMm, tintColor, winterMode })
      .then((res) => {
        if (alive) setGroup(res);
      });
    return () => {
      alive = false;
    };
  }, [id, targetSizeMm[0], targetSizeMm[1], targetSizeMm[2], tintColor, winterMode]); // eslint-disable-line react-hooks/exhaustive-deps

  if (!group) return null;
  return <primitive object={group} position={position} rotation={rotation} />;
}

/** 3-layer translucent steam that follows the mug wherever the physics puts it. */
function MugSteamFollower({
  active,
  getMug,
}: {
  active: boolean;
  getMug: () => THREE.Group | null;
}) {
  const groupRef = useRef<THREE.Group>(null);
  const wispMat = useMemo(
    () =>
      new THREE.ShaderMaterial({
        transparent: true,
        depthWrite: false,
        side: THREE.DoubleSide,
        uniforms: { uOpacity: { value: 0.24 } },
        vertexShader: `varying vec2 vUv; void main(){ vUv = uv * 2.0 - 1.0; gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0); }`,
        fragmentShader: `precision highp float; uniform float uOpacity; varying vec2 vUv; void main(){ float r2 = dot(vUv, vUv); float a = uOpacity * exp(-3.4 * r2) * (1.0 - smoothstep(0.55, 1.0, r2)); gl_FragColor = vec4(1.0, 0.99, 0.97, a); }`,
      }),
    [],
  );
  useEffect(() => () => wispMat.dispose(), [wispMat]);

  useFrame((state) => {
    const g = groupRef.current;
    if (!active || !g) return;
    const mug = getMug();
    if (mug) g.position.set(mug.position.x, mug.position.y, mug.position.z + 86);

    const t = state.clock.elapsedTime;
    g.children.forEach((child, idx) => {
      const mesh = child as THREE.Mesh;
      const cycle = (t * 0.36 + idx * 0.33) % 1;
      mesh.position.z = 8 + cycle * 72;
      mesh.position.x = Math.sin(t * 1.6 + idx * 2.1) * (4 + cycle * 11);
      mesh.position.y = Math.cos(t * 1.2 + idx * 1.7) * (3 + cycle * 7);
      const scale = 0.72 + cycle * 1.65;
      mesh.scale.set(scale, scale, 1);
      mesh.lookAt(state.camera.position);
    });
  });

  if (!active) return null;

  return (
    <group ref={groupRef}>
      {[0, 1, 2].map((i) => (
        <mesh key={i} material={wispMat}>
          <planeGeometry args={[28, 28]} />
        </mesh>
      ))}
    </group>
  );
}

/** Spec 05 §3E + Pass 5: Try it Bottom Scenario Controller, Drop/Throw Test & Live Telemetry */
export function TryItOverlayUI() {
  const mode = useWorkbenchStore((s) => s.mode);
  const assemblyId = useWorkbenchStore((s) => s.assemblyId);
  const tryItSceneId = useWorkbenchStore((s) => s.tryItSceneId);
  const setTryItScene = useWorkbenchStore((s) => s.setTryItScene);
  const tryItPlaying = useWorkbenchStore((s) => s.tryItPlaying);
  const setTryItPlaying = useWorkbenchStore((s) => s.setTryItPlaying);
  const tryItMuted = useWorkbenchStore((s) => s.tryItMuted);
  const setTryItMuted = useWorkbenchStore((s) => s.setTryItMuted);
  const tryItSliderValue = useWorkbenchStore((s) => s.tryItSliderValue);
  const setTryItSliderValue = useWorkbenchStore((s) => s.setTryItSliderValue);
  const tryItReadoutText = useWorkbenchStore((s) => s.tryItReadoutText);
  const parts = useWorkbenchStore((s) => s.parts);
  const instances = useWorkbenchStore((s) => s.instances);
  const setMode = useWorkbenchStore((s) => s.setMode);
  const setActiveTool = useWorkbenchStore((s) => s.setActiveTool);
  const showToast = useWorkbenchStore((s) => s.showToast);
  const projectTitle = useWorkbenchStore((s) => s.projectTitle);
  const [recordingPct, setRecordingPct] = useState<number | null>(null);

  const handleSaveMp4 = async () => {
    if (recordingPct !== null) return;
    const canvas = document.querySelector("canvas");
    if (!canvas) {
      showToast("3D canvas is not ready to record yet.");
      return;
    }
    setRecordingPct(0);
    setTryItPlaying(true);
    try {
      const { blob, ext } = await recordCanvasClip(canvas, {
        durationSec: 4,
        fps: 30,
        onProgress: (pct) => setRecordingPct(pct),
      });
      const slug = (projectTitle || "open3dbuilds").toLowerCase().replace(/[^a-z0-9]+/g, "-") || "clip";
      const url = URL.createObjectURL(blob);
      const a = document.createElement("a");
      a.href = url;
      a.download = `${slug}-tryit.${ext}`;
      a.click();
      setTimeout(() => URL.revokeObjectURL(url), 1000);
      showToast(`Saved ${slug}-tryit.${ext} (${(blob.size / 1024).toFixed(0)} KB)`);
    } catch (err) {
      showToast(`Video export failed: ${err instanceof Error ? err.message : "unsupported browser"}`);
    } finally {
      setRecordingPct(null);
    }
  };

  const staticTipReport = useMemo(
    () => (mode === "try_it" && parts.length > 0 ? analyzeStaticTipping(parts, instances) : null),
    [mode, parts, instances],
  );

  if (mode !== "try_it") return null;

  const tryItScenes = assemblyId !== "custom" ? SHOWCASE_ASSEMBLIES[assemblyId].tryItScenes : CUSTOM_TRY_IT_SCENES;
  const activeScene = tryItScenes.find((s) => s.id === tryItSceneId) ?? tryItScenes[0];

  return (
    <>
      {/* Top-Left Live 6-DOF Physics & Static Tipping Telemetry Pill */}
      <div
        data-testid="try-it-readout"
        className="o3d-capsule pointer-events-auto absolute left-2 sm:left-3 top-14 md:top-3 z-20 flex max-w-[calc(100%-16px)] md:max-w-[58%] flex-col gap-0.5 px-3 py-1.5 text-[11.5px] sm:text-[12px]"
      >
        <div className="flex items-center gap-2">
          <CheckCircle2 className={`h-3.5 w-3.5 shrink-0 ${staticTipReport && !staticTipReport.standsOnItsOwn ? "text-[#dc2626]" : "text-[#10a122]"}`} />
          <span className="font-semibold text-[#000000e6]">{activeScene.title}:</span>
          <span className="font-mono-num text-[#000000bb]">{tryItReadoutText}</span>
        </div>
        {staticTipReport && (
          <div className="pl-5 text-[11px] font-mono-num text-[#00000080]">
            {staticTipReport.summary}
          </div>
        )}
      </div>

      {/* Bottom Scenario Bar with Drop/Throw Test + Reset */}
      <div className="pointer-events-auto absolute bottom-[66px] md:bottom-7 left-1/2 z-20 flex max-w-[calc(100%-16px)] -translate-x-1/2 flex-col items-center gap-2">
        {activeScene.sliderLabel && (
          <div className="o3d-capsule flex items-center gap-3 px-3 py-1.5 text-[12px]">
            <span className="font-medium text-[#000000aa]">{activeScene.sliderLabel}</span>
            <input
              type="range"
              min={activeScene.sliderMin ?? 0}
              max={activeScene.sliderMax ?? 100}
              step={activeScene.sliderUnit === "m/s" || activeScene.sliderUnit === "N" ? 0.1 : 15}
              value={tryItSliderValue}
              onChange={(e) => setTryItSliderValue(Number(e.target.value))}
              className="w-32 accent-[#257de0]"
            />
            <span className="w-12 text-right font-mono-num font-semibold text-[#257de0]">
              {tryItSliderValue}
              {activeScene.sliderUnit ?? ""}
            </span>
          </div>
        )}

        <div className="o3d-capsule flex h-10 max-w-full items-center gap-1 overflow-x-auto p-1">
          <div className="flex items-center rounded-md bg-black/[0.05] p-0.5">
            {tryItScenes.map((sc) => (
              <button
                key={sc.id}
                type="button"
                onClick={() => setTryItScene(sc.id)}
                className={`h-7 whitespace-nowrap rounded px-2.5 text-[12px] font-medium transition ${
                  sc.id === activeScene.id
                    ? "bg-white text-[#000000e6] shadow-xs"
                    : "text-[#00000088] hover:text-[#000000e6]"
                }`}
              >
                {sc.title}
              </button>
            ))}
          </div>

          <button
            type="button"
            data-testid="try-it-throw-btn"
            onClick={() => {
              setTryItPlaying(true);
              window.dispatchEvent(new CustomEvent("o3d:tryit-throw"));
            }}
            className="flex h-7 items-center gap-1 whitespace-nowrap rounded-md bg-[#2563eb]/10 px-2.5 text-[12px] font-medium text-[#2563eb] hover:bg-[#2563eb]/18"
            title="Toss & bounce object in 6-DOF physics (or drag object directly!)"
          >
            <Sparkles className="h-3.5 w-3.5" />
            <span>Drop / Throw Test</span>
          </button>

          <div className="mx-0.5 h-4 w-px bg-black/10" />

          <button
            type="button"
            onClick={() => setTryItPlaying(!tryItPlaying)}
            className="flex h-7 items-center gap-1 whitespace-nowrap rounded-md px-2 text-[12px] font-medium text-[#000000dd] hover:bg-black/5"
          >
            {tryItPlaying ? <Pause className="h-3.5 w-3.5" /> : <Play className="h-3.5 w-3.5" />}
            <span>{tryItPlaying ? "Pause" : "Play"}</span>
          </button>

          <button
            type="button"
            data-testid="try-it-reset-btn"
            onClick={() => window.dispatchEvent(new CustomEvent("o3d:tryit-reset"))}
            className="flex h-7 items-center gap-1 whitespace-nowrap rounded-md px-2 text-[12px] font-medium text-[#000000bb] hover:bg-black/5"
            title="Reset physics simulation"
          >
            <RotateCcw className="h-3.5 w-3.5" />
            <span>Reset</span>
          </button>

          <button
            type="button"
            data-testid="try-it-record-btn"
            disabled={recordingPct !== null}
            onClick={() => void handleSaveMp4()}
            className="flex h-7 items-center gap-1 whitespace-nowrap rounded-md px-2 text-[12px] font-medium text-[#000000bb] hover:bg-black/5 disabled:opacity-50"
            title="Record a 4-second WebCodecs MP4 clip of the live 3D simulation"
          >
            <span>{recordingPct !== null ? `Rec ${recordingPct}%` : "Save MP4"}</span>
          </button>

          <button
            type="button"
            onClick={() => {
              const nextMuted = !tryItMuted;
              setTryItMuted(nextMuted);
              if (!nextMuted) playProceduralContactSound("click", false);
            }}
            className="flex h-7 w-7 items-center justify-center rounded-md text-[#00000099] hover:bg-black/5"
            title={tryItMuted ? "Unmute contact audio" : "Mute contact audio"}
          >
            {tryItMuted ? <VolumeX className="h-3.5 w-3.5" /> : <Volume2 className="h-3.5 w-3.5" />}
          </button>

          <div className="mx-0.5 h-4 w-px bg-black/10" />

          <button
            type="button"
            onClick={() => {
              setMode("editor");
              setActiveTool("change");
            }}
            className="flex h-7 items-center gap-1 whitespace-nowrap rounded-md px-2.5 text-[12px] font-medium text-[#000000e6] hover:bg-black/5"
          >
            <MessageCircle className="h-3.5 w-3.5" />
            <span>Change</span>
          </button>
        </div>
      </div>
    </>
  );
}
