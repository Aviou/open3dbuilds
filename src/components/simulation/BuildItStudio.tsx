"use client";

// Spec 04 §4 & Spec 05 §3F & Spec 06 §3 — Pass 2 Upgrade:
// - Side-by-side CoreXY 3D printer (printing real clipped CAD mesh + parallax infill) next to finger-jointed wood cutting mat (zero overlap!)
// - 7-DOF Spring Camera framing: full side-by-side printer+mat overview on Step 1, close-up glue bottle & droplets on Step 4, clean multi-plate bed on View bed
// - Flat Print-Bed orientation (Back Plate flat on Z=0, zero supports!) with >= 14 mm clearance & green Watertight badges
// - Per-part color-coded 2D icon thumbnails + collapsible print settings + All parts / View bed toggle

import React, { useEffect, useMemo, useRef, useState } from "react";
import * as THREE from "three";
import { useFrame, useThree } from "@react-three/fiber";
import { Html } from "@react-three/drei";
import {
  AlertTriangle,
  Check,
  ChevronDown,
  ChevronLeft,
  ChevronRight,
  Copy,
  ExternalLink,
  Grid2x2,
  Layers,
  Pause,
  Play,
  Printer,
  ShoppingBag,
  Volume2,
  VolumeX,
  Wrench,
} from "lucide-react";
import { useWorkbenchStore } from "@/stores/useWorkbenchStore";
import { SHOWCASE_ASSEMBLIES } from "@/lib/kernel/showcase-assemblies";
import { buildCustomBuildPlan } from "@/lib/kernel/custom-metadata";
import { planetaryTrainMatrix } from "@/lib/kernel/planetary-kinematics";
import { getTactileCadMaterial } from "@/lib/assets/material-cache";
import { buildClock, setBuildClock } from "@/components/scenes/BuildClock";
import { CuttingMatBench } from "@/components/scenes/CuttingMatBench";
import { FdmPrinterStation } from "@/components/scenes/FdmPrinterStation";
import { GlueChoreographer } from "@/components/scenes/GlueChoreographer";
import { SpringCamera7DOF, type Camera7DOFTarget } from "@/components/scenes/SpringCamera7DOF";
import { CrispEdgesLayer } from "@/components/viewport/CrispEdgesLayer";
import { CostPlan } from "./CostPlan";
import { printMinutes } from "@/lib/assembly-cost";
import { ExportMenu } from "@/components/studio/ExportMenu";
import { KeepOutDecal } from "@/components/scenes/KeepOutDecal";
import { PrinterSelector } from "@/components/studio/PrinterSelector";
import { keepOutToCentered } from "@/lib/printers/catalog";
import type { PrintCheckRequest, PrintCheckResponse } from "@/workers/protocol";

/** Returns the exact flat-on-largest-face orientation [rx, ry, rz] deg for any part so NOTHING balances on skinny edges */
function getFlatLayEulerDeg(partId: string, bbox: [number, number, number, number, number, number]): [number, number, number] {
  if (
    partId === "plate" ||
    partId === "hinge_pin" ||
    partId === "strut_pin" ||
    partId === "arm"
  ) {
    return [90, 0, 0];
  }
  if (
    partId === "base" ||
    partId === "strut" ||
    partId === "pedestal" ||
    partId === "overalls" ||
    partId === "shirt" ||
    partId === "mane" ||
    partId === "head" ||
    partId === "face_details" ||
    partId === "cap"
  ) {
    return [0, 0, 0];
  }
  const dx = bbox[3] - bbox[0];
  const dy = bbox[4] - bbox[1];
  const dz = bbox[5] - bbox[2];
  return dz > Math.min(dx, dy) * 1.35 ? [90, 0, 0] : [0, 0, 0];
}

/** Builds a matrix placing a part 100% FLAT on its largest face at (tx, ty, surfaceZ) */
function makeFlatMatrixOnSurface(
  part: { partId: string; bbox: [number, number, number, number, number, number] },
  tx: number,
  ty: number,
  surfaceZ = 0,
  rotZDeg = 0,
): THREE.Matrix4 {
  const [rx, ry, rz] = getFlatLayEulerDeg(part.partId, part.bbox);
  const layMat = new THREE.Matrix4().makeRotationFromEuler(
    new THREE.Euler((rx * Math.PI) / 180, (ry * Math.PI) / 180, (rz * Math.PI) / 180, "XYZ"),
  );
  const box = new THREE.Box3(
    new THREE.Vector3(part.bbox[0], part.bbox[1], part.bbox[2]),
    new THREE.Vector3(part.bbox[3], part.bbox[4], part.bbox[5]),
  ).applyMatrix4(layMat);
  const center = box.getCenter(new THREE.Vector3());
  return new THREE.Matrix4()
    .makeTranslation(tx, ty, surfaceZ - box.min.z)
    .multiply(new THREE.Matrix4().makeRotationZ((rotZDeg * Math.PI) / 180))
    .multiply(new THREE.Matrix4().makeTranslation(-center.x, -center.y, 0))
    .multiply(layMat);
}

/** Smoothly interpolates TRS between two matrices with an optional parabolic lift arc (mm) */
function lerpMatrixWithArc(
  fromMat: THREE.Matrix4,
  toMat: THREE.Matrix4,
  t: number,
  arcLiftMm = 0,
): THREE.Matrix4 {
  const clampT = Math.max(0, Math.min(1, t));
  const ease = 1 - Math.pow(1 - clampT, 3);
  const pA = new THREE.Vector3(),
    qA = new THREE.Quaternion(),
    sA = new THREE.Vector3();
  const pB = new THREE.Vector3(),
    qB = new THREE.Quaternion(),
    sB = new THREE.Vector3();
  fromMat.decompose(pA, qA, sA);
  toMat.decompose(pB, qB, sB);

  const pos = pA.lerp(pB, ease);
  pos.z += Math.sin(ease * Math.PI) * arcLiftMm;
  const quat = qA.slerp(qB, ease);
  const scl = sA.lerp(sB, ease);
  return new THREE.Matrix4().compose(pos, quat, scl);
}

/** Neatly organized flat knolling coordinates [x, y, rotZDeg] relative to cutting mat center */
function getKnollingSlot(assemblyId: string, bodyId: string, idx: number, isPrintPhase: boolean): [number, number, number] {
  if (assemblyId === "phone-stand") {
    if (isPrintPhase) {
      // Compact 2-column flat knolling grid on the right-hand cutting mat (320 × 265 mm)
      const slots: Record<string, [number, number, number]> = {
        base: [-76, 16, 0],
        plate: [56, 22, 0],
        strut: [-76, -86, 90],
        hinge_pin_r: [28, -82, 0],
        hinge_pin_l: [58, -82, 0],
        strut_pin: [92, -82, 0],
      };
      return slots[bodyId] ?? [((idx % 3) - 1) * 86, (Math.floor(idx / 3) - 0.5) * 95, 0];
    }
    // Wide spacious assembly bench knolling layout around the center work zone (460 × 320 mm)
    const benchSlots: Record<string, [number, number, number]> = {
      base: [0, 0, 0],
      plate: [-138, 12, 0],
      strut: [132, 34, 0],
      hinge_pin_r: [122, -62, 0],
      hinge_pin_l: [-122, -68, 0],
      strut_pin: [152, -62, 0],
    };
    return benchSlots[bodyId] ?? [((idx % 3) - 1) * 115, -75, 0];
  }

  if (assemblyId === "headphone-clamp") {
    if (isPrintPhase) {
      const slots: Record<string, [number, number, number]> = {
        clamp_frame: [-66, 14, 0],
        clamp_screw: [52, 62, 0],
        swivel_pad: [52, 6, 0],
        cable_comb: [52, -52, 0],
        saddle_liner: [-66, -82, 0],
      };
      return slots[bodyId] ?? [((idx % 3) - 1) * 86, (Math.floor(idx / 3) - 0.5) * 95, 0];
    }
    const benchSlots: Record<string, [number, number, number]> = {
      clamp_frame: [0, 0, 0],
      clamp_screw: [132, 58, 0],
      swivel_pad: [132, -18, 0],
      cable_comb: [-142, 46, 0],
      saddle_liner: [-142, -58, 0],
    };
    return benchSlots[bodyId] ?? [((idx % 3) - 1) * 115, -75, 0];
  }

  if (assemblyId === "planetary-gear") {
    if (isPrintPhase) {
      const slots: Record<string, [number, number, number]> = {
        outer_ring: [-74, 18, 0],
        sun_gear: [44, 72, 0],
        planet_1: [44, 16, 0],
        planet_2: [44, -40, 0],
        planet_3: [104, -40, 0],
        cap_top: [104, 72, 0],
        cap_bottom: [104, 16, 0],
      };
      return slots[bodyId] ?? [((idx % 3) - 1) * 80, (Math.floor(idx / 3) - 0.5) * 80, 0];
    }
    const benchSlots: Record<string, [number, number, number]> = {
      outer_ring: [0, 0, 0],
      sun_gear: [-136, 52, 0],
      planet_1: [136, 66, 0],
      planet_2: [136, 0, 0],
      planet_3: [136, -66, 0],
      cap_top: [-136, -18, 0],
      cap_bottom: [-136, -86, 0],
    };
    return benchSlots[bodyId] ?? [((idx % 4) - 1.5) * 96, -90, 0];
  }

  if (assemblyId === "custom") {
    const cols = isPrintPhase ? 3 : 4;
    const pitchX = isPrintPhase ? 94 : 112;
    const pitchY = isPrintPhase ? 82 : 96;
    const col = idx % cols;
    const row = Math.floor(idx / cols);
    return [(col - (cols - 1) * 0.5) * pitchX, (0.5 - row) * pitchY, 0];
  }

  // 9-part Sculpted Lion Figurine neat flat knolling slots
  if (isPrintPhase) {
    const col = idx % 3;
    const row = Math.floor(idx / 3);
    return [(col - 1) * 92, (1 - row) * 76 + 10, 0];
  }
  const figBenchSlots: Record<string, [number, number, number]> = {
    pedestal: [0, 0, 0],
    overalls: [-136, 56, 0],
    shirt: [-136, -34, 0],
    mane: [142, 62, 0],
    head: [142, -26, 0],
    face_details: [142, -98, 0],
    cap: [-136, -104, 0],
    arm_r: [68, -104, 0],
    arm_l: [-68, -104, 0],
  };
  return figBenchSlots[bodyId] ?? [((idx % 4) - 1.5) * 96, -90, 0];
}

/**
 * Pure per-body choreography solver.
 *
 * Returns the world matrix for one body at a given step progress. Kept free of React so the
 * animation can be evaluated every frame inside useFrame without triggering a re-render.
 */
function solveBodyMatrix(args: {
  assemblyId: string;
  buildStepIndex: number;
  bodyId: string;
  flatMat: THREE.Matrix4;
  assembledMat: THREE.Matrix4;
  progress: number;
}): THREE.Matrix4 {
  const { assemblyId, buildStepIndex, bodyId, flatMat, assembledMat, progress } = args;

  if (assemblyId === "phone-stand") {
    if (buildStepIndex === 1) {
      // Step 2: Rubber Feet into Base — Base centered on the mat, everything else flat-knolled.
      return bodyId === "base" ? assembledMat : flatMat;
    }
    if (buildStepIndex === 2) {
      // Step 3: Back Plate lifts & rotates onto the hinge, then both Hinge Pins slide in.
      if (bodyId === "base") return assembledMat;
      if (bodyId === "plate") {
        return lerpMatrixWithArc(flatMat, assembledMat, Math.max(0, Math.min(1, progress / 0.52)), 44);
      }
      if (bodyId === "hinge_pin_r" || bodyId === "hinge_pin_l") {
        const side = bodyId === "hinge_pin_r" ? 1 : -1;
        const preInsertMat = assembledMat
          .clone()
          .premultiply(new THREE.Matrix4().makeTranslation(side * 42, 0, 0));
        if (progress < 0.42) return flatMat;
        if (progress < 0.65) {
          return lerpMatrixWithArc(flatMat, preInsertMat, (progress - 0.42) / 0.23, 28);
        }
        return lerpMatrixWithArc(preInsertMat, assembledMat, Math.min(1, (progress - 0.65) / 0.3), 0);
      }
      // Strut & Strut Pin stay neatly flat in their knolling slots.
      return flatMat;
    }
    if (buildStepIndex === 3) {
      // Step 4: Compliant Strut seats, Strut Pin slides through, glue bottle lays the CA bead.
      if (
        bodyId === "base" ||
        bodyId === "plate" ||
        bodyId === "hinge_pin_r" ||
        bodyId === "hinge_pin_l"
      ) {
        return assembledMat;
      }
      if (bodyId === "strut") {
        return lerpMatrixWithArc(flatMat, assembledMat, Math.max(0, Math.min(1, progress / 0.28)), 36);
      }
      if (bodyId === "strut_pin") {
        const prePinMat = assembledMat
          .clone()
          .premultiply(new THREE.Matrix4().makeTranslation(38, 0, 0));
        if (progress < 0.14) return flatMat;
        if (progress < 0.26) {
          return lerpMatrixWithArc(flatMat, prePinMat, (progress - 0.14) / 0.12, 22);
        }
        return lerpMatrixWithArc(prePinMat, assembledMat, Math.min(1, (progress - 0.26) / 0.14), 0);
      }
      return flatMat;
    }
    // Step 5: finished stand demonstrating the 45° → 60° → 75° → 60° detent articulation.
    if (bodyId === "plate") {
      const swayDeg = Math.sin(progress * Math.PI * 2) * 14;
      const hingePivotZ = 16;
      return new THREE.Matrix4()
        .makeTranslation(0, 0, hingePivotZ)
        .multiply(new THREE.Matrix4().makeRotationX((swayDeg * Math.PI) / 180))
        .multiply(new THREE.Matrix4().makeTranslation(0, 0, -hingePivotZ))
        .multiply(assembledMat);
    }
    return assembledMat;
  }

  if (assemblyId === "headphone-clamp") {
    // Step 2: ribbed liner flexes into the saddle arc from outboard.
    if (buildStepIndex === 1) {
      if (bodyId === "clamp_frame") return assembledMat;
      if (bodyId === "saddle_liner") {
        return lerpMatrixWithArc(flatMat, assembledMat, Math.max(0, Math.min(1, progress / 0.72)), 38);
      }
      return flatMat;
    }
    // Step 3: thumbscrew winds up through the nut collar, then the pad snaps on its tip.
    if (buildStepIndex === 2) {
      if (bodyId === "clamp_frame" || bodyId === "saddle_liner") return assembledMat;
      if (bodyId === "clamp_screw") {
        const preThread = assembledMat
          .clone()
          .premultiply(new THREE.Matrix4().makeTranslation(0, 0, -52));
        if (progress < 0.12) return flatMat;
        if (progress < 0.34) return lerpMatrixWithArc(flatMat, preThread, (progress - 0.12) / 0.22, 30);
        return lerpMatrixWithArc(preThread, assembledMat, Math.min(1, (progress - 0.34) / 0.3), 0);
      }
      if (bodyId === "swivel_pad") {
        if (progress < 0.64) return flatMat;
        const prePad = assembledMat
          .clone()
          .premultiply(new THREE.Matrix4().makeTranslation(0, 0, 34));
        if (progress < 0.82) return lerpMatrixWithArc(flatMat, prePad, (progress - 0.64) / 0.18, 26);
        return lerpMatrixWithArc(prePad, assembledMat, Math.min(1, (progress - 0.82) / 0.16), 0);
      }
      return flatMat;
    }
    // Step 4: cable comb presses straight down onto the upper jaw and gets its glue bead.
    if (buildStepIndex === 3) {
      if (bodyId === "cable_comb") {
        const preComb = assembledMat
          .clone()
          .premultiply(new THREE.Matrix4().makeTranslation(0, 0, 46));
        if (progress < 0.34) return lerpMatrixWithArc(flatMat, preComb, progress / 0.34, 40);
        return lerpMatrixWithArc(preComb, assembledMat, Math.min(1, (progress - 0.34) / 0.3), 0);
      }
      return assembledMat;
    }
    // Step 5: hand-tightening — the knurled thumbscrew turns on its own axis.
    if (bodyId === "clamp_screw") {
      const turn = Math.sin(progress * Math.PI * 2) * 0.9;
      return assembledMat.clone().premultiply(
        new THREE.Matrix4()
          .makeTranslation(24, 0, 0)
          .multiply(new THREE.Matrix4().makeRotationZ(turn))
          .multiply(new THREE.Matrix4().makeTranslation(-24, 0, 0)),
      );
    }
    return assembledMat;
  }

  if (assemblyId === "planetary-gear") {
    // Step 2: one planet lifted clear and turned over for a deburring inspection.
    if (buildStepIndex === 1) {
      if (bodyId === "outer_ring") return assembledMat;
      if (bodyId === "planet_1") {
        const inspect = assembledMat
          .clone()
          .premultiply(
            new THREE.Matrix4()
              .makeTranslation(0, 0, 58)
              .multiply(new THREE.Matrix4().makeRotationY(Math.sin(progress * Math.PI * 2) * 0.55)),
          );
        return lerpMatrixWithArc(flatMat, inspect, Math.max(0, Math.min(1, progress / 0.42)), 30);
      }
      return flatMat;
    }
    // Step 3: sun drops into the ring centre, then each planet walks into mesh.
    if (buildStepIndex === 2) {
      if (bodyId === "outer_ring") return assembledMat;
      if (bodyId === "sun_gear") {
        return lerpMatrixWithArc(flatMat, assembledMat, Math.max(0, Math.min(1, progress / 0.3)), 44);
      }
      const planetOrder: Record<string, number> = { planet_1: 0.3, planet_2: 0.48, planet_3: 0.66 };
      const start = planetOrder[bodyId];
      if (start !== undefined) {
        return lerpMatrixWithArc(flatMat, assembledMat, Math.max(0, Math.min(1, (progress - start) / 0.26)), 40);
      }
      return flatMat;
    }
    // Step 4: both finger caps press into the sun bore from opposite faces.
    if (buildStepIndex === 3) {
      if (bodyId === "cap_bottom" || bodyId === "cap_top") {
        const dir = bodyId === "cap_top" ? 50 : -46;
        const preCap = assembledMat
          .clone()
          .premultiply(new THREE.Matrix4().makeTranslation(0, 0, dir));
        const t0 = bodyId === "cap_bottom" ? 0.08 : 0.44;
        if (progress < t0) return flatMat;
        if (progress < t0 + 0.2) return lerpMatrixWithArc(flatMat, preCap, (progress - t0) / 0.2, 34);
        return lerpMatrixWithArc(preCap, assembledMat, Math.min(1, (progress - t0 - 0.2) / 0.18), 0);
      }
      return assembledMat;
    }
    // Step 5: the finished train runs on its real planetary kinematics.
    return planetaryTrainMatrix(bodyId, progress * Math.PI * 4, assembledMat, new THREE.Matrix4());
  }

  if (assemblyId === "custom") {
    if (buildStepIndex === 0) return flatMat;
    return lerpMatrixWithArc(flatMat, assembledMat, Math.max(0, Math.min(1, progress / 0.75)), 38);
  }

  // Sculpted Lion Figurine: Pedestal+Torso → Mane+Head+Cap → Mirrored Arms.
  const step2Done = ["pedestal", "overalls", "shirt"];
  const step3Done = [...step2Done, "mane", "head", "face_details", "cap"];
  if (buildStepIndex === 1) {
    if (bodyId === "pedestal") return assembledMat;
    if (bodyId === "overalls") return lerpMatrixWithArc(flatMat, assembledMat, progress / 0.55, 42);
    if (bodyId === "shirt") return lerpMatrixWithArc(flatMat, assembledMat, (progress - 0.4) / 0.5, 48);
    return flatMat;
  }
  if (buildStepIndex === 2) {
    if (step2Done.includes(bodyId)) return assembledMat;
    if (bodyId === "mane") return lerpMatrixWithArc(flatMat, assembledMat, progress / 0.35, 45);
    if (bodyId === "head" || bodyId === "face_details") {
      return lerpMatrixWithArc(flatMat, assembledMat, (progress - 0.28) / 0.38, 52);
    }
    if (bodyId === "cap") return lerpMatrixWithArc(flatMat, assembledMat, (progress - 0.62) / 0.32, 40);
    return flatMat;
  }
  if (step3Done.includes(bodyId)) return assembledMat;
  if (bodyId === "arm_r" || bodyId === "arm_l") {
    const side = bodyId === "arm_r" ? 1 : -1;
    const preArm = assembledMat.clone().premultiply(new THREE.Matrix4().makeTranslation(side * 36, 0, 0));
    if (progress < 0.45) return lerpMatrixWithArc(flatMat, preArm, progress / 0.45, 32);
    return lerpMatrixWithArc(preArm, assembledMat, (progress - 0.45) / 0.45, 0);
  }
  return assembledMat;
}

/** Build it 3D Scene rendered inside the single WebGL2 CadCanvas */
export function BuildItScene3D() {
  const { camera, controls } = useThree();
  const assemblyId = useWorkbenchStore((s) => s.assemblyId);
  const projectTitle = useWorkbenchStore((s) => s.projectTitle);
  const parts = useWorkbenchStore((s) => s.parts);
  const instances = useWorkbenchStore((s) => s.instances);
  const overallBbox = useWorkbenchStore((s) => s.overallBbox);
  const buildStepIndex = useWorkbenchStore((s) => s.buildStepIndex);
  const buildPlaying = useWorkbenchStore((s) => s.buildPlaying);
  const storeProgress = useWorkbenchStore((s) => s.buildProgress);
  const setBuildProgress = useWorkbenchStore((s) => s.setBuildProgress);
  const buildViewBed = useWorkbenchStore((s) => s.buildViewBed);
  const printerBedMm = useWorkbenchStore((s) => s.printerBedMm);
  const printerExcludeZones = useWorkbenchStore((s) => s.printerExcludeZones);
  const printPlacements = useWorkbenchStore((s) => s.printPlacements);
  const fdmLayersEnabled = useWorkbenchStore((s) => s.fdmLayersEnabled);
  const showEdges = useWorkbenchStore((s) => s.showEdges);

  const def = useMemo(
    () =>
      assemblyId !== "custom"
        ? SHOWCASE_ASSEMBLIES[assemblyId]
        : buildCustomBuildPlan(projectTitle, parts, instances),
    [assemblyId, projectTitle, parts, instances],
  );
  const step = def.buildSteps[buildStepIndex] ?? def.buildSteps[0];
  const isPrintPhase = step.phase === "print";

  // 7-DOF cascaded damped camera controller (yields immediately on pointer drag)
  const springCamRef = useRef<SpringCamera7DOF | null>(null);
  const lastStepKeyRef = useRef("");

  useEffect(() => {
    const onPointerDown = () => {
      springCamRef.current?.yieldControl();
    };
    window.addEventListener("pointerdown", onPointerDown);
    return () => window.removeEventListener("pointerdown", onPointerDown);
  }, []);

  // Re-engage smooth 7-DOF framing whenever user switches step or View bed toggle
  const stepKey = `${buildStepIndex}:${buildViewBed ? "bed" : "mat"}:${assemblyId}`;
  if (stepKey !== lastStepKeyRef.current) {
    lastStepKeyRef.current = stepKey;
    springCamRef.current?.resumeControl();
  }

  // Keep the shared frame clock in sync with external scrubbing / step changes.
  useEffect(() => {
    setBuildClock(storeProgress);
    // Only adopt the store value when it was changed from outside this component
    // (timeline scrub, step switch); our own throttled publishes keep them equal.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [buildStepIndex, buildViewBed]);

  useEffect(() => {
    if (Math.abs(storeProgress - buildClock.publishedProgress) > 0.004) {
      setBuildClock(storeProgress);
    }
  }, [storeProgress]);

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

  /**
   * Only printed solids take part in the Build it choreography: the printer prints them, the
   * cutting mat knolls them and the assembly sequence fits them together. Reference context
   * geometry and bought hardware are listed in the drawer instead of staged on the bench.
   */
  const sceneInstances = useMemo(
    () => instances.filter((inst) => (partMap.get(inst.partId)?.process ?? "print") === "print"),
    [instances, partMap],
  );

  // --- Side-by-side studio layout ---------------------------------------------------------
  const matCenterX = isPrintPhase ? 158 : 0;
  const matCenterY = 20;
  const matWidth = isPrintPhase ? 330 : 470;
  const matDepth = isPrintPhase ? 270 : 325;
  const totalCount = Math.max(1, sceneInstances.length);

  // Which piece the CoreXY printer is currently building. Advanced inside useFrame but only
  // committed to React when the *integer* changes — a handful of commits per animation,
  // never one per frame.
  const [activePrintIdx, setActivePrintIdx] = useState(0);
  const activePrintIdxRef = useRef(0);

  // Pre-solved static matrices: flat knolling slots on the mat + fully assembled poses.
  const bodyPoses = useMemo(() => {
    return sceneInstances.map((inst, instIdx) => {
      const part = partMap.get(inst.partId);
      if (!part) return null;
      const [px, py, prz] = getKnollingSlot(assemblyId, inst.bodyId, instIdx, true);
      const [kx, ky, krz] = getKnollingSlot(assemblyId, inst.bodyId, instIdx, false);
      return {
        inst,
        instIdx,
        part,
        printSlotMat: makeFlatMatrixOnSurface(part, px, matCenterY + py, 0, prz),
        flatMat: makeFlatMatrixOnSurface(part, kx, ky + 14, 0, krz),
        assembledMat: new THREE.Matrix4().fromArray(inst.matrix16),
      };
    });
  }, [sceneInstances, partMap, assemblyId]);

  // Imperative render handles for every body (mesh + crisp edge polylines).
  const bodyNodeRefs = useRef(new Map<string, THREE.Object3D>());
  const edgeNodeRefs = useRef(new Map<string, THREE.Object3D>());
  const publishCooldownRef = useRef(0);

  useFrame((_, dt) => {
    // --- 1. Advance the shared animation clock (zero React state) --------------------------
    if (buildPlaying && !buildViewBed) {
      const dur = Math.max(isPrintPhase ? 14 : 5, step.durationSec);
      buildClock.progress = (buildClock.progress + dt / dur) % 1;
    }
    const progress = buildClock.progress;

    // Publish to the store at ~8 Hz purely so the timeline scrubber UI tracks along.
    publishCooldownRef.current -= dt;
    if (publishCooldownRef.current <= 0) {
      publishCooldownRef.current = 0.125;
      if (Math.abs(progress - buildClock.publishedProgress) > 0.002) {
        buildClock.publishedProgress = progress;
        setBuildProgress(progress);
      }
    }

    // --- 2. Sequential print cursor --------------------------------------------------------
    const nextPrintIdx = Math.min(totalCount - 1, Math.floor(progress * totalCount));
    if (nextPrintIdx !== activePrintIdxRef.current) {
      activePrintIdxRef.current = nextPrintIdx;
      setActivePrintIdx(nextPrintIdx);
    }

    // --- 3. Per-body visibility + matrices, written straight to the Object3Ds ---------------
    if (!buildViewBed) {
      for (const pose of bodyPoses) {
        if (!pose) continue;
        const node = bodyNodeRefs.current.get(pose.inst.bodyId);
        const edge = edgeNodeRefs.current.get(pose.inst.bodyId);
        if (!node) continue;

        if (isPrintPhase) {
          // Only already-finished pieces rest flat in their knolling slots; the active piece
          // lives on the CoreXY bed (rendered by FdmPrinterStation) and must not double up.
          const shown = pose.instIdx < activePrintIdxRef.current;
          node.visible = shown;
          if (edge) edge.visible = shown && showEdges;
          if (shown) {
            node.matrix.copy(pose.printSlotMat);
            edge?.matrix.copy(pose.printSlotMat);
          }
        } else {
          const m = solveBodyMatrix({
            assemblyId,
            buildStepIndex,
            bodyId: pose.inst.bodyId,
            flatMat: pose.flatMat,
            assembledMat: pose.assembledMat,
            progress,
          });
          node.visible = true;
          node.matrix.copy(m);
          if (edge) {
            edge.visible = showEdges;
            edge.matrix.copy(m);
          }
        }
      }
    }

    // --- 4. 7-DOF camera staging per phase --------------------------------------------------
    // Target X is offset right so the visible left 66% (clear of the 330px drawer) frames the
    // full studio cleanly.
    let goal: Camera7DOFTarget;
    if (buildViewBed) {
      goal = { target: [65, 0, 12], span: 355, yaw: -Math.PI * 0.42, tilt: 0.72, lean: 0 };
    } else if (isPrintPhase) {
      // Frame the ENTIRE CoreXY printer + OLED base AND the full flat-knolled cutting mat.
      goal = { target: [92, 18, 48], span: 495, yaw: -Math.PI * 0.36, tilt: 0.49, lean: 0 };
    } else if (step.glue) {
      // Intimate studio angle showcasing the glue bottle + glossy beads, drawer-compensated.
      // Span must still clear the raised Back Plate (≈190 mm tall) and the incoming bottle,
      // otherwise the hero shot crops the assembly at the top of the frame.
      goal = { target: [52, 18, 58], span: 262, yaw: -Math.PI * 0.31, tilt: 0.44, lean: 0 };
    } else if (assemblyId === "headphone-clamp") {
      // The clamp is ~98 mm across but the flat-knolled pieces spread 300 mm wide, so the
      // span has to frame the bench, not just the part being fitted.
      goal = { target: [34, 10, 40], span: 252, yaw: -Math.PI * 0.33, tilt: 0.46, lean: 0 };
    } else if (assemblyId === "planetary-gear") {
      // The gear train is only 72 mm across — pull in close enough to read the tooth mesh.
      goal = { target: [28, 8, 24], span: 218, yaw: -Math.PI * 0.34, tilt: 0.56, lean: 0 };
    } else if (buildStepIndex === 2) {
      // Clear 3/4 view: Base + Back Plate + BOTH Hinge Pins sliding in + flat-knolled Strut.
      goal = { target: [56, 12, 42], span: 280, yaw: -Math.PI * 0.36, tilt: 0.48, lean: 0 };
    } else {
      goal = { target: [52, 12, 36], span: 275, yaw: -Math.PI * 0.36, tilt: 0.5, lean: 0 };
    }

    // Ensure large custom models stay completely framed on the cutting mat / bed rather than flying out of view
    const bboxDx = Math.max(0, overallBbox[3] - overallBbox[0]);
    const bboxDy = Math.max(0, overallBbox[4] - overallBbox[1]);
    const bboxDz = Math.max(0, overallBbox[5] - overallBbox[2]);
    const modelDiag = Math.hypot(bboxDx, bboxDy, bboxDz);
    if (assemblyId === "custom" && Number.isFinite(modelDiag) && modelDiag > 10) {
      goal = {
        ...goal,
        span: Math.max(goal.span, modelDiag * 1.55),
        target: [
          goal.target[0],
          goal.target[1],
          Math.max(goal.target[2], bboxDz * 0.44),
        ],
      };
    }

    if (!springCamRef.current) {
      springCamRef.current = new SpringCamera7DOF(goal);
    }
    if (!springCamRef.current.yieldedToUser) {
      const { position, target } = springCamRef.current.step(goal, dt, true);
      camera.position.copy(position);
      const orbit = controls as unknown as { target?: THREE.Vector3; update?: () => void } | null;
      if (orbit?.target && orbit?.update) {
        orbit.target.copy(target);
        orbit.update();
      } else {
        camera.lookAt(target);
      }
    }
  });

  // Mode B: Print Bed Multi-Plate Flat Nesting View ("View bed")
  if (buildViewBed) {
    const [bedW, bedD] = printerBedMm;
    const plateIndices = Array.from(
      new Set(printPlacements.length > 0 ? printPlacements.map((p) => p.plateIndex) : [0]),
    ).sort((a, b) => a - b);
    const platePitch = bedW + 44;
    const totalSpanX = (plateIndices.length - 1) * platePitch;

    return (
      <group>
        {plateIndices.map((pIdx) => {
          const px = pIdx * platePitch - totalSpanX * 0.5;
          return (
            <group key={pIdx} position={[px, 0, 0]}>
              <mesh position={[0, 0, -2.2]} receiveShadow>
                <boxGeometry args={[bedW, bedD, 4.4]} />
                <meshStandardMaterial color="#3c4047" roughness={0.48} metalness={0.75} />
              </mesh>
              <gridHelper
                args={[Math.max(bedW, bedD), 16, "#94a3b8", "#64748b"]}
                rotation={[Math.PI * 0.5, 0, 0]}
                position={[0, 0, 0.12]}
              />
              {/* Keep-out pockets drawn 1 : 1 in real bed millimetres */}
              {printerExcludeZones.map((zone, zi) => {
                const c = keepOutToCentered(zone, [bedW, bedD, 0]);
                return (
                  <KeepOutDecal
                    key={`plate-${pIdx}-keepout-${zi}`}
                    centerMm={[c.cx, c.cy]}
                    sizeMm={[Math.max(2, c.w), Math.max(2, c.d)]}
                    z={0.2}
                  />
                );
              })}
              <Html position={[0, -bedD * 0.5 - 14, 2]} center>
                <div className="pointer-events-none whitespace-nowrap rounded-full bg-[#0b0b0b]/85 px-2.5 py-0.5 text-[11px] font-medium text-white font-mono-num">
                  Plate {pIdx + 1} · {bedW} × {bedD} mm
                </div>
              </Html>
            </group>
          );
        })}

        {instances.map((inst, idx) => {
          const part = partMap.get(inst.partId);
          const geo = geometries.get(inst.partId);
          if (!part || !geo) return null;
          // Reference geometry and bought hardware are never nested onto a plate.
          if ((part.process ?? "print") !== "print") return null;

          const placement = printPlacements.find((pl) => pl.bodyId === inst.bodyId);
          const pIdx = placement?.plateIndex ?? 0;
          const plateCenterX = pIdx * platePitch - totalSpanX * 0.5;
          const ox = plateCenterX + (placement?.offsetMm[0] ?? 0);
          const oy = placement?.offsetMm[1] ?? 0;
          const rotZ = placement?.rotationZDeg ?? 0;

          const mat4 = makeFlatMatrixOnSurface(part, ox, oy, 0, rotZ);

          const flagged = placement
            ? !placement.fitsBed || placement.hitsKeepOut || placement.exceedsHeight
            : false;
          const mat = getTactileCadMaterial({
            colorHex: flagged ? "#e0625a" : inst.colorHex,
            materialKind: inst.material,
            enableFdmLayers: true,
            studioMode: true,
            secondaryOffsetIndex: idx,
          });

          return (
            <group key={inst.bodyId}>
              <mesh geometry={geo} material={mat} matrix={mat4} matrixAutoUpdate={false} castShadow receiveShadow />
              <CrispEdgesLayer
                edgeLines={part.edgeLines}
                matrix={mat4}
                visible={showEdges}
                xray={false}
                stressMode={false}
                selected={false}
                hovered={false}
                clippingPlanes={[]}
              />
              {placement?.supportPillars.slice(0, 24).map((sp, i) => {
                const rad = (rotZ * Math.PI) / 180;
                const cosR = Math.cos(rad);
                const sinR = Math.sin(rad);
                const rx = sp.x * cosR - sp.y * sinR;
                const ry = sp.x * sinR + sp.y * cosR;
                return (
                  <mesh key={i} position={[ox + rx, oy + ry, (sp.z0 + sp.z1) * 0.5]}>
                    <boxGeometry args={[2.0, 2.0, Math.max(1, sp.z1 - sp.z0)]} />
                    <meshStandardMaterial color="#ffb224" transparent opacity={0.65} />
                  </mesh>
                );
              })}
            </group>
          );
        })}
      </group>
    );
  }

  // Mode A: Side-by-Side CoreXY Printer (Step 1) + Wood-Framed Cutting Mat + Assembly Choreography
  const activePrintInst = sceneInstances[activePrintIdx] ?? sceneInstances[0];
  const activePrintPart = activePrintInst ? partMap.get(activePrintInst.partId) ?? null : null;
  const activeLayFlatDeg = activePrintPart
    ? getFlatLayEulerDeg(activePrintPart.partId, activePrintPart.bbox)
    : ([0, 0, 0] as [number, number, number]);

  const activeSlot = activePrintInst
    ? getKnollingSlot(assemblyId, activePrintInst.bodyId, activePrintIdx, true)
    : ([0, 0, 0] as [number, number, number]);
  const deliveryTargetWorld: [number, number, number] = [
    matCenterX + activeSlot[0],
    matCenterY + activeSlot[1],
    0,
  ];

  // Exact glue target coordinates per assembly and step:
  //   Phone Stand step 4 — rear strut yoke collar
  //   Headphone Clamp step 4 — the two cable-comb snap lugs on the upper jaw
  //   Planetary Gear step 4 — the sun bore the finger caps press into
  //   Figurine — pedestal pocket, then the neck joint
  const glueContactCenter: [number, number, number] =
    assemblyId === "phone-stand"
      ? [0, 38, 66]
      : assemblyId === "headphone-clamp"
        ? [21, 0, 63]
        : assemblyId === "planetary-gear"
          ? [0, 0, 21]
          : buildStepIndex === 1
            ? [0, 0, 14]
            : [0, 0, 82];

  return (
    <group>
      {/* Procedural Finger-Jointed Wood Frame + SDF Self-Healing Dark-Green Cutting Mat */}
      <CuttingMatBench
        widthMm={matWidth}
        depthMm={matDepth}
        thicknessMm={18}
        position={[matCenterX, matCenterY, -9]}
      />

      {/* Detailed CoreXY FDM 3D Printer sequentially printing EVERY piece flat + parabolic delivery! */}
      <FdmPrinterStation
        active={isPrintPhase}
        activePart={activePrintPart}
        partLabel={activePrintInst?.name ?? "Part"}
        partIndex={activePrintIdx}
        totalParts={totalCount}
        partColorHex={activePrintInst?.colorHex ?? "#c4694b"}
        layFlatRotDeg={activeLayFlatDeg}
        deliveryTargetWorld={deliveryTargetWorld}
        bedMm={printerBedMm}
        excludeZones={printerExcludeZones}
        position={[-172, 22, 0]}
      />

      {/* Automated 4-Segment Blue/White/Orange Glue Bottle & 70 Glossy Instanced CA Glue Beads */}
      <GlueChoreographer
        active={Boolean(step.glue)}
        contactCenter={glueContactCenter}
        contactRadiusMm={
          assemblyId === "phone-stand" ? 11 : assemblyId === "planetary-gear" ? 7 : assemblyId === "headphone-clamp" ? 9 : 16
        }
        partColorHex={instances[0]?.colorHex ?? "#c4694b"}
      />

      {/* Parts on the Cutting Mat — 100% FLAT knolled until their exact assembly step.
          Matrices & visibility are written imperatively each frame (see useFrame above). */}
      <group position={[matCenterX, 0, 0]}>
        {bodyPoses.map((pose) => {
          if (!pose) return null;
          const geo = geometries.get(pose.inst.partId);
          if (!geo) return null;
          const mat = getTactileCadMaterial({
            colorHex: pose.inst.colorHex,
            materialKind: pose.inst.material,
            enableFdmLayers: fdmLayersEnabled,
            studioMode: true,
            secondaryOffsetIndex: pose.instIdx,
          });

          return (
            <group key={pose.inst.bodyId}>
              <mesh
                ref={(node) => {
                  if (node) bodyNodeRefs.current.set(pose.inst.bodyId, node);
                  else bodyNodeRefs.current.delete(pose.inst.bodyId);
                }}
                geometry={geo}
                material={mat}
                matrixAutoUpdate={false}
                castShadow
                receiveShadow
              />
              <CrispEdgesLayer
                edgeLines={pose.part.edgeLines}
                matrix={pose.flatMat}
                visible={showEdges}
                xray={false}
                stressMode={false}
                selected={false}
                hovered={false}
                clippingPlanes={[]}
                objectRef={(node) => {
                  if (node) edgeNodeRefs.current.set(pose.inst.bodyId, node);
                  else edgeNodeRefs.current.delete(pose.inst.bodyId);
                }}
              />
            </group>
          );
        })}

        {/* Animated 4 Silicone Rubber Feet pressing cleanly into Base recesses on Step 2 */}
        {step.rubberFeet && <RubberFeetPress />}
      </group>
    </group>
  );
}

/** 4 silicone rubber feet pressed into the Base recesses, driven off the shared frame clock. */
function RubberFeetPress() {
  const groupRef = useRef<THREE.Group>(null);
  const slots: Array<[number, number]> = [
    [-33, -10],
    [33, -10],
    [-33, 108],
    [33, 108],
  ];

  useFrame(() => {
    const g = groupRef.current;
    if (!g) return;
    const progress = buildClock.progress;
    g.children.forEach((child, idx) => {
      const t = Math.max(0, Math.min(1, progress * 4 - idx));
      const ease = 1 - Math.pow(1 - t, 3);
      child.position.z = 26 * (1 - ease) + 1.2;
    });
  });

  return (
    <group ref={groupRef}>
      {slots.map(([fx, fy], idx) => (
        <mesh key={idx} position={[fx, fy, 27.2]} rotation={[Math.PI * 0.5, 0, 0]} castShadow>
          <cylinderGeometry args={[5.1, 5.1, 2.2, 22]} />
          <meshStandardMaterial color="#1f2228" roughness={0.78} />
        </mesh>
      ))}
    </group>
  );
}
/** Build it Right-Hand Drawer + Bottom Timeline Player + Printability Worker trigger */
export function BuildItOverlayUI() {
  const projectId = useWorkbenchStore((s) => s.activeProjectId);
  const mode = useWorkbenchStore((s) => s.mode);
  const assemblyId = useWorkbenchStore((s) => s.assemblyId);
  const projectTitle = useWorkbenchStore((s) => s.projectTitle);
  const parts = useWorkbenchStore((s) => s.parts);
  const instances = useWorkbenchStore((s) => s.instances);
  const buildDrawerTab = useWorkbenchStore((s) => s.buildDrawerTab);
  const buildViewBed = useWorkbenchStore((s) => s.buildViewBed);
  const setBuildViewBed = useWorkbenchStore((s) => s.setBuildViewBed);
  const buildStepIndex = useWorkbenchStore((s) => s.buildStepIndex);
  const setBuildStepIndex = useWorkbenchStore((s) => s.setBuildStepIndex);
  const buildPlaying = useWorkbenchStore((s) => s.buildPlaying);
  const setBuildPlaying = useWorkbenchStore((s) => s.setBuildPlaying);
  const buildProgress = useWorkbenchStore((s) => s.buildProgress);
  const setBuildProgress = useWorkbenchStore((s) => s.setBuildProgress);
  const buildMuted = useWorkbenchStore((s) => s.buildMuted);
  const setBuildMuted = useWorkbenchStore((s) => s.setBuildMuted);
  const printerBedMm = useWorkbenchStore((s) => s.printerBedMm);
  const printerBedHeightMm = useWorkbenchStore((s) => s.printerBedHeightMm);
  const printerExcludeZones = useWorkbenchStore((s) => s.printerExcludeZones);
  const printColorMode = useWorkbenchStore((s) => s.printColorMode);
  const printPlacements = useWorkbenchStore((s) => s.printPlacements);
  const printPlateCount = useWorkbenchStore((s) => s.printPlateCount);
  const printWarnings = useWorkbenchStore((s) => s.printWarnings);
  const setPrintAnalysis = useWorkbenchStore((s) => s.setPrintAnalysis);
  const setHowToPrintModalOpen = useWorkbenchStore((s) => s.setHowToPrintModalOpen);
  const addChatMessage = useWorkbenchStore((s) => s.addChatMessage);
  const showToast = useWorkbenchStore((s) => s.showToast);

  const [toolsExpanded, setToolsExpanded] = useState(false);
  const [buyExpanded, setBuyExpanded] = useState(true);
  const [copiedBom, setCopiedBom] = useState(false);
  const [expandedPartBodyId, setExpandedPartBodyId] = useState<string | null>(null);

  useEffect(() => {
    if (mode !== "build_it" || parts.length === 0 || typeof Worker === "undefined") return;
    const partMap = new Map(parts.map((p) => [p.partId, p]));
    let worker: Worker | null = null;
    try {
      worker = new Worker(new URL("../../workers/print-check.worker.ts", import.meta.url), {
        type: "module",
      });
      worker.onmessage = (ev: MessageEvent<PrintCheckResponse>) => {
        if (ev.data?.type === "analyze_result") {
          setPrintAnalysis(ev.data.placements, ev.data.plateCount, ev.data.warnings);
        }
      };
      const analyzeReq: PrintCheckRequest = {
        type: "analyze",
        requestId: `pc-${Date.now()}`,
        bedMm: printerBedMm,
        bedHeightMm: printerBedHeightMm,
        excludeZones: printerExcludeZones,
        platesByColor: printColorMode === "per_plate",
        parts: instances.flatMap((inst) => {
          const p = partMap.get(inst.partId);
          if (!p) return [];
          return [
            {
              partId: p.partId,
              bodyId: inst.bodyId,
              name: inst.name,
              colorHex: inst.colorHex,
              positions: p.positions,
              indices: p.indices,
              bbox: p.bbox,
              process: p.process ?? "print",
            },
          ];
        }),
      };
      worker.postMessage(analyzeReq);
    } catch {
      // ignore if worker unavailable
    }
    return () => {
      worker?.terminate();
    };
  }, [
    mode,
    parts,
    instances,
    printerBedMm,
    printerBedHeightMm,
    printerExcludeZones,
    printColorMode,
    setPrintAnalysis,
  ]);

  if (mode !== "build_it") return null;

  const def =
    assemblyId !== "custom"
      ? SHOWCASE_ASSEMBLIES[assemblyId]
      : buildCustomBuildPlan(projectTitle, parts, instances);
  const steps = def.buildSteps;
  const activeStep = steps[buildStepIndex] ?? steps[0];
  const partMap = new Map(parts.map((p) => [p.partId, p]));

  // Only printed solids reach a plate. Bought hardware goes into the Hardware / Supplies
  // list, and reference context geometry is not part of the deliverable at all.
  const processOf = (partId: string) => partMap.get(partId)?.process ?? "print";
  const printedInstances = instances.filter((i) => processOf(i.partId) === "print");
  const hardwareInstances = instances.filter((i) => processOf(i.partId) === "buy");
  const hardwareGroups = Array.from(
    hardwareInstances.reduce((acc, inst) => {
      const entry = acc.get(inst.partId);
      if (entry) entry.count += 1;
      else acc.set(inst.partId, { name: inst.name, count: 1, colorHex: inst.colorHex, label: inst.materialLabel });
      return acc;
    }, new Map<string, { name: string; count: number; colorHex: string; label: string }>()),
  ).map(([partId, v]) => ({ partId, ...v }));
  const keepOutHits = printPlacements.filter((p) => p.hitsKeepOut).length;

  const handleCopyBom = () => {
    const text = def.bom.map((b) => `- ${b.name} (${b.quantityLabel}): ${b.note}`).join("\n");
    if (typeof navigator !== "undefined" && navigator.clipboard) {
      void navigator.clipboard.writeText(text).catch(() => {});
    }
    setCopiedBom(true);
    showToast("Copied BOM shopping list to clipboard");
    setTimeout(() => setCopiedBom(false), 1800);
  };

  return (
    <>
      {/* Right-hand Build it Side Drawer (330px on desktop, responsive width on mobile) */}
      <aside
        data-testid="build-it-drawer"
        className="o3d-drawer pointer-events-auto absolute right-2 sm:right-3 top-14 z-20 flex max-h-[calc(100%-190px)] md:max-h-[calc(100%-130px)] w-[min(330px,calc(100%-16px))] flex-col overflow-hidden"
      >
        {buildDrawerTab === "steps" ? (
          <div className="flex-1 overflow-y-auto p-3 space-y-3">
            {/* Tools Accordion */}
            <div className="rounded-xl border border-black/8 bg-[#faf9f5] px-3 py-2">
              <button
                type="button"
                onClick={() => setToolsExpanded((v) => !v)}
                className="flex w-full items-center justify-between text-[12.5px] font-semibold text-[#000000e6]"
              >
                <span className="flex items-center gap-1.5">
                  <Wrench className="h-3.5 w-3.5 text-[#00000080]" />
                  Tools ({def.tools.length})
                </span>
                <ChevronDown
                  className={`h-3.5 w-3.5 text-[#00000066] transition ${toolsExpanded ? "rotate-180" : ""}`}
                />
              </button>
              {toolsExpanded && (
                <ul className="mt-2 space-y-1 text-[12px] text-[#000000aa]">
                  {def.tools.map((t) => (
                    <li key={t}>• {t}</li>
                  ))}
                </ul>
              )}
            </div>

            {/* What to buy (BOM) Card */}
            <div className="rounded-xl border border-black/8 bg-white p-3">
              <button
                type="button"
                onClick={() => setBuyExpanded((v) => !v)}
                className="flex w-full items-center justify-between text-[12.5px] font-semibold text-[#000000e6]"
              >
                <span className="flex items-center gap-1.5">
                  <ShoppingBag className="h-3.5 w-3.5 text-[#00000080]" />
                  What to buy ({def.bom.length} items)
                </span>
                <ChevronDown
                  className={`h-3.5 w-3.5 text-[#00000066] transition ${buyExpanded ? "rotate-180" : ""}`}
                />
              </button>
              {buyExpanded && (
                <>
                  <div className="mt-2.5 space-y-2">
                    {def.bom.map((item) => (
                      <div key={item.id} className="flex items-start gap-2 text-[12px]">
                        <span
                          className="mt-1 h-2.5 w-2.5 shrink-0 rounded-full border border-black/15"
                          style={{ backgroundColor: item.colorHex ?? "#9ca3af" }}
                        />
                        <div className="min-w-0 flex-1">
                          <div className="flex items-center justify-between gap-2">
                            <span className="truncate font-medium text-[#000000e6]">{item.name}</span>
                            <span className="shrink-0 font-mono-num text-[11px] font-semibold text-[#00000099]">
                              {item.quantityLabel}
                            </span>
                          </div>
                          <div className="text-[11px] text-[#00000077]">{item.note}</div>
                        </div>
                      </div>
                    ))}
                  </div>
                  <div className="mt-3 flex items-center gap-1.5">
                    <button
                      type="button"
                      onClick={handleCopyBom}
                      className="flex h-7 items-center gap-1 rounded-lg bg-[#0b0b0b] px-2.5 text-[11.5px] font-medium text-white hover:bg-[#2a2a2a]"
                    >
                      {copiedBom ? <Check className="h-3 w-3" /> : <Copy className="h-3 w-3" />}
                      <span>{copiedBom ? "Copied" : "Copy list"}</span>
                    </button>
                    <button
                      type="button"
                      onClick={() => {
                        addChatMessage({
                          role: "user",
                          content: `Find where to buy BOM items for ${def.title}: ${def.bom.map((b) => b.name).join(", ")}`,
                        });
                        showToast("Added BOM sourcing request to chat");
                      }}
                      className="flex h-7 items-center gap-1 rounded-lg border border-black/12 px-2 text-[11.5px] font-medium text-[#000000cc] hover:bg-black/5"
                    >
                      <ExternalLink className="h-3 w-3" />
                      <span>Find where to buy</span>
                    </button>
                  </div>
                </>
              )}
            </div>

            <CostPlan key={projectId ?? assemblyId} projectId={projectId} parts={parts} instances={instances} bom={def.bom} />

            {/* Print & Export Actions Row */}
            <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-black/8 bg-[#faf9f5] px-3 py-2.5">
              <ExportMenu compact buttonLabel="Download" />
              <div className="flex items-center gap-2 text-[12px]">
                <button
                  type="button"
                  onClick={() => setHowToPrintModalOpen(true)}
                  className="font-medium text-[#257de0] hover:underline"
                >
                  How to print
                </button>
                <span className="text-black/20">·</span>
                <button
                  type="button"
                  onClick={() => {
                    addChatMessage({
                      role: "user",
                      content: `Recommend 3D printing services / local shops for ${def.title}`,
                    });
                    showToast("Added to chat");
                  }}
                  className="font-medium text-[#000000aa] hover:underline"
                >
                  Find a shop
                </button>
              </div>
            </div>

            {/* Put it together (Assembly Steps List) */}
            <div>
              <div className="mb-2 text-[12px] font-semibold uppercase tracking-wider text-[#00000066]">
                Put it together
              </div>
              <div className="space-y-1.5">
                {steps.map((s, idx) => {
                  const active = idx === buildStepIndex;
                  return (
                    <button
                      key={s.id}
                      type="button"
                      data-testid={`build-step-btn-${idx}`}
                      onClick={() => {
                        setBuildViewBed(false);
                        setBuildStepIndex(idx);
                      }}
                      className={`w-full rounded-xl border p-2.5 text-left transition ${
                        active
                          ? "border-[#257de0] bg-[#e7f2fc]/60"
                          : "border-black/8 bg-white hover:bg-black/[0.02]"
                      }`}
                    >
                      <div className="flex items-center gap-2">
                        <span
                          className={`flex h-5 w-5 shrink-0 items-center justify-center rounded-full text-[11px] font-semibold font-mono-num ${
                            active ? "bg-[#257de0] text-white" : "bg-black/8 text-[#000000aa]"
                          }`}
                        >
                          {s.index}
                        </span>
                        <span className="text-[12.5px] font-semibold text-[#000000e6]">{s.title}</span>
                      </div>
                      {active && (
                        <p className="mt-1.5 pl-7 text-[12px] leading-relaxed text-[#000000aa]">
                          {s.description}
                        </p>
                      )}
                    </button>
                  );
                })}
              </div>
            </div>
          </div>
        ) : (
          /* Build it -> Parts & Print Bed Nesting Tab */
          <div className="flex-1 overflow-y-auto p-3 space-y-3">
            {/* Header + All parts / View bed segmented toggle */}
            {/* Fast searchable brand-grouped printer selector (28 printers) */}
            <div>
              <div className="mb-1 flex items-center justify-between">
                <label className="text-[11px] font-medium text-[#00000099]">Printer</label>
                {printerExcludeZones.length > 0 && (
                  <span
                    data-testid="keepout-indicator"
                    className="rounded-full bg-[#fff4e0] px-1.5 py-[1px] text-[10px] font-semibold text-[#8a5a00]"
                  >
                    Cutter keep-out zone
                  </span>
                )}
              </div>
              <PrinterSelector />
            </div>

            <div className="flex items-center justify-between gap-2">
              <div>
                <div className="text-[13px] font-semibold text-[#000000e6]">
                  3D Printed Parts ({printedInstances.length})
                </div>
                <div className="text-[11px] text-[#00000077] font-mono-num">
                  {printPlateCount} plate(s) · {printerBedMm[0]}×{printerBedMm[1]}×{printerBedHeightMm} mm bed
                </div>
              </div>
              <div className="flex shrink-0 items-center rounded-lg bg-black/[0.05] p-0.5 text-[11.5px]">
                <button
                  type="button"
                  data-testid="all-parts-btn"
                  onClick={() => setBuildViewBed(false)}
                  className={`flex h-6 shrink-0 items-center gap-1 whitespace-nowrap rounded-md px-2 font-medium transition ${
                    !buildViewBed ? "bg-white text-[#000000e6] shadow-xs" : "text-[#00000080]"
                  }`}
                >
                  <Layers className="h-3 w-3 shrink-0" />
                  <span>All parts</span>
                </button>
                <button
                  type="button"
                  data-testid="view-bed-btn"
                  onClick={() => setBuildViewBed(true)}
                  className={`flex h-6 shrink-0 items-center gap-1 whitespace-nowrap rounded-md px-2 font-medium transition ${
                    buildViewBed ? "bg-[#257de0] text-white shadow-xs" : "text-[#00000080]"
                  }`}
                >
                  <Grid2x2 className="h-3 w-3 shrink-0" />
                  <span>View bed</span>
                </button>
              </div>
            </div>

            {printWarnings.length > 0 && (
              <div className="rounded-xl border border-amber-200 bg-amber-50 p-2.5 text-[11.5px] text-amber-900 space-y-1">
                <div className="flex items-center gap-1.5 font-semibold">
                  <AlertTriangle className="h-3.5 w-3.5" />
                  Printability Notes
                </div>
                {printWarnings.slice(0, 3).map((w, i) => (
                  <div key={i}>• {w}</div>
                ))}
              </div>
            )}

            {keepOutHits > 0 && (
              <div
                data-testid="keepout-warning"
                className="rounded-xl border border-red-200 bg-red-50 px-2.5 py-2 text-[11.5px] font-medium text-red-800"
              >
                {keepOutHits} part{keepOutHits === 1 ? "" : "s"} overlap the printer&apos;s cutter keep-out zone.
              </div>
            )}

            {/* Per-part color-coded 2D icon thumbnails + collapsible print settings */}
            <div className="space-y-1.5">
              {printedInstances.map((inst) => {
                const part = partMap.get(inst.partId);
                const pl = printPlacements.find((x) => x.bodyId === inst.bodyId);
                const isExpanded = expandedPartBodyId === inst.bodyId;
                const estMins = printMinutes(part?.massGrams ?? 18);
                const estTimeStr = estMins >= 60 ? `${Math.floor(estMins / 60)}h ${estMins % 60}m` : `${estMins}m`;
                const isWatertight = pl ? pl.isWatertight : (part?.isWatertight ?? true);

                return (
                  <div
                    key={inst.bodyId}
                    className="rounded-xl border border-black/8 bg-white transition hover:border-black/15"
                  >
                    <button
                      type="button"
                      onClick={() => setExpandedPartBodyId(isExpanded ? null : inst.bodyId)}
                      className="flex w-full items-center justify-between px-2.5 py-2 text-left text-[12px]"
                    >
                      <div className="flex items-center gap-2.5 min-w-0">
                        {/* Color-coded 2D Isometric Part Thumbnail */}
                        <div className="flex h-8 w-8 shrink-0 items-center justify-center rounded-lg border border-black/10 bg-[#faf9f5]">
                          <svg width="20" height="20" viewBox="0 0 24 24" fill="none">
                            <polygon
                              points="12,3 21,8 12,13 3,8"
                              fill={inst.colorHex}
                              fillOpacity="0.92"
                              stroke="#111"
                              strokeOpacity="0.35"
                              strokeWidth="1.1"
                            />
                            <polygon
                              points="3,8 12,13 12,21 3,16"
                              fill={inst.colorHex}
                              fillOpacity="0.72"
                              stroke="#111"
                              strokeOpacity="0.35"
                              strokeWidth="1.1"
                            />
                            <polygon
                              points="21,8 12,13 12,21 21,16"
                              fill={inst.colorHex}
                              fillOpacity="0.54"
                              stroke="#111"
                              strokeOpacity="0.35"
                              strokeWidth="1.1"
                            />
                          </svg>
                        </div>
                        <div className="min-w-0">
                          <div className="truncate font-medium text-[#000000e6]">{inst.name}</div>
                          <div className="text-[10.5px] text-[#00000077] font-mono-num">
                            {pl
                              ? `${pl.footprintMm[0]}×${pl.footprintMm[1]}×${pl.heightMm} mm · ${
                                  pl.needsSupport ? "Supports" : "Zero supports"
                                }`
                              : inst.materialLabel}
                          </div>
                        </div>
                      </div>
                      <span
                        data-testid={`print-status-${inst.bodyId}`}
                        className={`shrink-0 rounded-full px-2 py-0.5 text-[10.5px] font-semibold ${
                          pl && (!pl.fitsBed || pl.exceedsHeight || pl.hitsKeepOut)
                            ? "bg-red-100 text-red-700"
                            : !isWatertight
                              ? "bg-amber-100 text-amber-800"
                              : "bg-[#e6f6ee] text-[#0f9960]"
                        }`}
                      >
                        {pl && pl.hitsKeepOut
                          ? "Keep-out"
                          : pl && !pl.fitsBed
                            ? "Oversize"
                            : pl && pl.exceedsHeight
                              ? "Too tall"
                              : isWatertight
                                ? "Watertight"
                                : "Check"}
                      </span>
                    </button>

                    {isExpanded && part && (
                      <div className="grid grid-cols-3 gap-1.5 border-t border-black/6 bg-[#faf9f5] px-3 py-2 text-[11px] font-mono-num">
                        <div>
                          <div className="text-[9.5px] text-[#00000066]">Walls / Infill</div>
                          <div className="font-semibold text-[#000000dd]">
                            {part.printSettings.walls}w · {part.printSettings.infill}%
                          </div>
                        </div>
                        <div>
                          <div className="text-[9.5px] text-[#00000066]">Layer / Weight</div>
                          <div className="font-semibold text-[#000000dd]">
                            {part.printSettings.layerHeightMm}mm · {part.massGrams}g
                          </div>
                        </div>
                        <div>
                          <div className="text-[9.5px] text-[#00000066]">Est. Time</div>
                          <div className="font-semibold text-[#000000dd]">{estTimeStr}</div>
                        </div>
                      </div>
                    )}
                  </div>
                );
              })}
            </div>

            {hardwareGroups.length > 0 && (
              <div data-testid="hardware-supplies-list" className="rounded-xl border border-black/8 bg-[#faf9f5] p-2.5">
                <div className="flex items-center gap-1.5 text-[12.5px] font-semibold text-[#000000e6]">
                  <Wrench className="h-3.5 w-3.5 text-[#00000080]" />
                  Hardware / Supplies ({hardwareInstances.length})
                </div>
                <div className="mt-1.5 space-y-1">
                  {hardwareGroups.map((hw) => (
                    <div key={hw.partId} className="flex items-center justify-between gap-2 text-[11.5px]">
                      <span className="flex min-w-0 items-center gap-1.5">
                        <span
                          className="h-2.5 w-2.5 shrink-0 rounded-full border border-black/15"
                          style={{ backgroundColor: hw.colorHex }}
                        />
                        <span className="truncate text-[#000000cc]">{hw.name}</span>
                      </span>
                      <span className="shrink-0 font-mono-num text-[11px] text-[#00000088]">×{hw.count}</span>
                    </div>
                  ))}
                </div>
                <div className="mt-1.5 border-t border-black/6 pt-1.5 text-[10.5px] text-[#00000077]">
                  Bought parts — not printed on the bed.
                </div>
              </div>
            )}

            <div className="flex items-center justify-between border-t border-black/8 pt-2.5">
              <button
                type="button"
                onClick={() => setHowToPrintModalOpen(true)}
                className="flex items-center gap-1 text-[12px] font-medium text-[#257de0] hover:underline"
              >
                <Printer className="h-3.5 w-3.5" />
                <span>Printer profile</span>
              </button>
              <ExportMenu compact buttonLabel="Export 3MF / STL" />
            </div>
          </div>
        )}
      </aside>

      {/* Bottom Synchronized Build-it Step Scrubber Player */}
      <div className="pointer-events-auto absolute bottom-[66px] md:bottom-7 left-1/2 z-20 flex max-w-[calc(100%-16px)] -translate-x-1/2 flex-col items-center gap-1.5">
        <div className="rounded-full bg-[#0b0b0b]/85 px-3 py-0.5 text-[11.5px] font-medium text-white shadow">
          Step {activeStep.index} of {steps.length} · {activeStep.title}
        </div>
        <div className="o3d-capsule flex h-10 items-center gap-1.5 px-2">
          <button
            type="button"
            disabled={buildStepIndex === 0}
            onClick={() => setBuildStepIndex(Math.max(0, buildStepIndex - 1))}
            className="flex h-7 w-7 items-center justify-center rounded-full hover:bg-black/5 disabled:opacity-30"
            title="Previous step"
          >
            <ChevronLeft className="h-4 w-4" />
          </button>

          <button
            type="button"
            data-testid="build-play-btn"
            onClick={() => setBuildPlaying(!buildPlaying)}
            className="flex h-7 w-7 items-center justify-center rounded-full bg-[#0b0b0b] text-white hover:bg-[#2a2a2a]"
            title={buildPlaying ? "Pause (Space)" : "Play (Space)"}
          >
            {buildPlaying ? <Pause className="h-3.5 w-3.5" /> : <Play className="h-3.5 w-3.5" />}
          </button>

          <input
            type="range"
            data-testid="build-progress-slider"
            min={0}
            max={100}
            value={Math.round(buildProgress * 100)}
            onChange={(e) => {
              setBuildPlaying(false);
              setBuildProgress(Number(e.target.value) / 100);
            }}
            className="w-36 accent-[#257de0]"
          />

          <button
            type="button"
            disabled={buildStepIndex >= steps.length - 1}
            onClick={() => setBuildStepIndex(Math.min(steps.length - 1, buildStepIndex + 1))}
            className="flex h-7 w-7 items-center justify-center rounded-full hover:bg-black/5 disabled:opacity-30"
            title="Next step"
          >
            <ChevronRight className="h-4 w-4" />
          </button>

          <div className="h-4 w-px bg-black/10" />

          <button
            type="button"
            onClick={() => setBuildMuted(!buildMuted)}
            className="flex h-7 w-7 items-center justify-center rounded-full text-[#00000099] hover:bg-black/5"
            title={buildMuted ? "Unmute" : "Mute"}
          >
            {buildMuted ? <VolumeX className="h-3.5 w-3.5" /> : <Volume2 className="h-3.5 w-3.5" />}
          </button>
        </div>
      </div>
    </>
  );
}
