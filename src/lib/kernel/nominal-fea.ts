// Nominal cantilever estimate for the Stress Test panel.
//
// This is not a solved FEA. It is the closed-form estimate an engineer sketches first: the
// loaded body is treated as a cantilever of length `span` (clamp point to load point)
// carrying the declared load, with a smeared rectangular section derived from the body's
// *real* geometry — its bounding box across the bending axis and its actual material
// volume — knocked down by the FDM wall/infill solidity it will actually be printed at.
//
// Every number therefore moves with the assembly, its sliders and the load slider, which is
// the whole point: the panel previously quoted one hardcoded peak stress and deflection for
// all four examples.

import { useMemo } from "react";
import type { PackedPartMesh, PartInstance } from "@/workers/protocol";
import { useWorkbenchStore } from "@/stores/useWorkbenchStore";
import { SHOWCASE_ASSEMBLIES } from "./showcase-assemblies";

/** The declared load case, as carried by each showcase assembly. */
export interface NominalLoadCase {
  bodyId: string;
  loadNewtons: number;
  loadSpotMm: [number, number, number];
  loadDir: [number, number, number];
  clampSpotMm: [number, number, number];
  elasticModulusMpa: number;
  infillPercent: number;
  walls: number;
}

export interface NominalFeaResult {
  /** Clamp-to-load distance in mm. */
  spanMm: number;
  /** Smeared section width across the bending axis, mm. */
  sectionWidthMm: number;
  /** Smeared section depth along the load direction, mm. */
  sectionDepthMm: number;
  /** Fraction of the section that is actually solid once printed, 0..1. */
  solidity: number;
  /** Peak bending stress at the clamped root, MPa. */
  peakStressMpa: number;
  /** Tip deflection under the load, mm. */
  maxDeflectionMm: number;
  /** True when the estimate fell back to the whole-assembly bounding box. */
  approximate: boolean;
}

/** Standard 0.4 mm brass nozzle — wall-line widths are quoted against it. */
const NOZZLE_MM = 0.4;

type Vec3 = [number, number, number];

function norm(v: Vec3): Vec3 {
  const len = Math.hypot(v[0], v[1], v[2]);
  if (len < 1e-9) return [0, 0, 1];
  return [v[0] / len, v[1] / len, v[2] / len];
}

function cross(a: Vec3, b: Vec3): Vec3 {
  return [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
}

/** Support width of an axis-aligned box along a unit direction. */
function projectedExtent(size: Vec3, axis: Vec3): number {
  return Math.abs(axis[0]) * size[0] + Math.abs(axis[1]) * size[1] + Math.abs(axis[2]) * size[2];
}

/**
 * Fraction of a printed section that is solid.
 *
 * The perimeter walls dominate bending because they sit furthest from the neutral axis, so
 * they are counted at full density and the sparse infill fills what is left.
 */
function printedSolidity(walls: number, infillPercent: number, depthMm: number): number {
  const shell = Math.min(0.85, (2 * Math.max(1, walls) * NOZZLE_MM) / Math.max(0.8, depthMm));
  const infill = Math.max(0, Math.min(100, infillPercent)) / 100;
  return Math.max(0.08, Math.min(1, shell + infill * (1 - shell)));
}

/**
 * Estimates peak stress and deflection for one declared load case.
 *
 * `loadScale` is the panel's Applied Load multiplier. When the loaded body is not in the
 * current build (nothing built yet, or the body was suppressed) the whole-assembly bounding
 * box stands in and the result is flagged `approximate`.
 */
export function estimateNominalFea(
  load: NominalLoadCase,
  parts: PackedPartMesh[],
  instances: PartInstance[],
  overallBbox: [number, number, number, number, number, number],
  loadScale = 1,
): NominalFeaResult {
  const forceN = Math.max(0.01, load.loadNewtons * loadScale);

  const spanVec: Vec3 = [
    load.loadSpotMm[0] - load.clampSpotMm[0],
    load.loadSpotMm[1] - load.clampSpotMm[1],
    load.loadSpotMm[2] - load.clampSpotMm[2],
  ];
  const spanMm = Math.max(1, Math.hypot(spanVec[0], spanVec[1], spanVec[2]));

  const dir = norm(load.loadDir);
  // Bending happens about the axis perpendicular to both the span and the load.
  let bendAxis = cross(dir, spanVec);
  if (Math.hypot(bendAxis[0], bendAxis[1], bendAxis[2]) < 1e-6) {
    // Load parallel to the span (pure tension/compression): pick any perpendicular axis.
    bendAxis = Math.abs(dir[2]) < 0.9 ? cross(dir, [0, 0, 1]) : cross(dir, [1, 0, 0]);
  }
  bendAxis = norm(bendAxis);

  const instance = instances.find((i) => i.bodyId === load.bodyId);
  const part = instance ? parts.find((p) => p.partId === instance.partId) : undefined;

  let size: Vec3;
  let volumeMm3: number;
  let approximate: boolean;
  if (part) {
    size = [
      Math.max(0.5, part.bbox[3] - part.bbox[0]),
      Math.max(0.5, part.bbox[4] - part.bbox[1]),
      Math.max(0.5, part.bbox[5] - part.bbox[2]),
    ];
    volumeMm3 = Math.max(1, part.volumeMm3);
    approximate = false;
  } else {
    size = [
      Math.max(0.5, overallBbox[3] - overallBbox[0]),
      Math.max(0.5, overallBbox[4] - overallBbox[1]),
      Math.max(0.5, overallBbox[5] - overallBbox[2]),
    ];
    // No geometry to measure: assume a hollow-ish shell of the bounding volume.
    volumeMm3 = Math.max(1, size[0] * size[1] * size[2] * 0.18);
    approximate = true;
  }

  const sectionWidthMm = Math.max(1, projectedExtent(size, bendAxis));
  // Smeared depth: the depth a beam of this length and width would need to hold the body's
  // real material volume. A sparse C-frame therefore does not get credit for the solid
  // block its bounding box describes.
  const boundedDepth = Math.max(1, projectedExtent(size, dir));
  const sectionDepthMm = Math.min(boundedDepth, Math.max(0.8, volumeMm3 / (sectionWidthMm * spanMm)));

  const solidity = printedSolidity(load.walls, load.infillPercent, sectionDepthMm);

  // Rectangular section modulus and second moment, knocked down by printed solidity.
  const sectionModulus = (solidity * sectionWidthMm * sectionDepthMm * sectionDepthMm) / 6;
  const secondMoment = (solidity * sectionWidthMm * sectionDepthMm ** 3) / 12;

  const peakStressMpa = (forceN * spanMm) / Math.max(1e-6, sectionModulus);
  const maxDeflectionMm =
    (forceN * spanMm ** 3) / (3 * Math.max(1, load.elasticModulusMpa) * Math.max(1e-6, secondMoment));

  return {
    spanMm: Number(spanMm.toFixed(1)),
    sectionWidthMm: Number(sectionWidthMm.toFixed(1)),
    sectionDepthMm: Number(sectionDepthMm.toFixed(2)),
    solidity: Number(solidity.toFixed(3)),
    peakStressMpa: Number(peakStressMpa.toFixed(2)),
    maxDeflectionMm: Number(maxDeflectionMm.toFixed(3)),
    approximate,
  };
}

/**
 * Live nominal FEA for whatever is loaded, including the panel's Applied Load multiplier.
 *
 * Both the Stress Test panel and the 3D hotspot callout read this, so the safety factor and
 * deflection shown on the model are always the same numbers shown in the panel beside it.
 * Returns `null` when the active assembly declares no load case.
 */
export function useNominalFea(): (NominalFeaResult & {
  load: NominalLoadCase;
  loadNewtons: number;
  safetyFactor: number;
  yieldZMpa: number;
}) | null {
  const assemblyId = useWorkbenchStore((s) => s.assemblyId);
  const parts = useWorkbenchStore((s) => s.parts);
  const instances = useWorkbenchStore((s) => s.instances);
  const overallBbox = useWorkbenchStore((s) => s.overallBbox);
  const loadScale = useWorkbenchStore((s) => s.stressLoadScale);

  return useMemo(() => {
    // An AI-authored or imported assembly declares no load case of its own, so it borrows
    // the phone stand's. Nothing in it will match by bodyId, which is exactly why the
    // result comes back flagged `approximate` and the panel says so.
    const st =
      assemblyId === "custom"
        ? SHOWCASE_ASSEMBLIES["phone-stand"].stressTest
        : SHOWCASE_ASSEMBLIES[assemblyId].stressTest;

    const fea = estimateNominalFea(st, parts, instances, overallBbox, loadScale);
    return {
      ...fea,
      load: st,
      loadNewtons: Number((st.loadNewtons * loadScale).toFixed(1)),
      safetyFactor: Number(Math.min(99, st.yieldZMpa / Math.max(0.01, fea.peakStressMpa)).toFixed(2)),
      yieldZMpa: st.yieldZMpa,
    };
  }, [assemblyId, parts, instances, overallBbox, loadScale]);
}

/** Millimetres at a precision that does not round a real sub-micron deflection away to "0". */
export function formatDeflectionMm(mm: number): string {
  if (mm >= 1) return mm.toFixed(2);
  if (mm >= 0.01) return mm.toFixed(3);
  return mm.toFixed(4);
}

/** The safety factor, marked when it has hit the display ceiling rather than been computed. */
export function formatSafetyFactor(sf: number): string {
  return sf >= 99 ? "\u226599" : sf.toFixed(2);
}
