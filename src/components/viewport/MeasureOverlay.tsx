"use client";

// Spec 04 §1.9: Priority Snapping (center > cut > corner > edge > face) & 3D Measure Overlay

import { useMemo } from "react";
import * as THREE from "three";
import { Html, Line } from "@react-three/drei";
import type { MeasurePoint } from "@/stores/useWorkbenchStore";

export function formatLength(mm: number, units: "metric" | "imperial"): string {
  if (units === "imperial") {
    return `${(mm / 25.4).toFixed(2)} in`;
  }
  return `${mm.toFixed(1)} mm`;
}

/**
 * Snaps a raw 3D raycast hit to the highest-priority geometric feature within snapRadiusMm:
 * Priority: center (14) > cut (12) > corner (7) > edge (2) > face (0)
 */
export function snapMeasureHit(
  rawPoint: THREE.Vector3,
  bodyId: string | undefined,
  bbox: [number, number, number, number, number, number],
  sectionPlane: THREE.Plane | null,
  snapRadiusMm = 6,
): MeasurePoint {
  const [x0, y0, z0, x1, y1, z1] = bbox;
  const cx = (x0 + x1) * 0.5;
  const cy = (y0 + y1) * 0.5;
  const cz = (z0 + z1) * 0.5;

  let best: MeasurePoint = {
    pointMm: [rawPoint.x, rawPoint.y, rawPoint.z],
    snapKind: "face",
    bodyId,
  };
  let bestScore = 0;

  // 1. Center snap (highest priority = 14)
  const centerCandidates: Array<[number, number, number]> = [
    [cx, cy, cz],
    [cx, cy, z0],
    [cx, cy, z1],
  ];
  for (const c of centerCandidates) {
    const d = rawPoint.distanceTo(new THREE.Vector3(...c));
    if (d < snapRadiusMm * 1.2 && 14 > bestScore) {
      bestScore = 14;
      best = { pointMm: c, snapKind: "center", bodyId };
    }
  }

  // 2. Section cut plane snap (priority = 12)
  if (sectionPlane && bestScore < 12) {
    const distToPlane = Math.abs(sectionPlane.distanceToPoint(rawPoint));
    if (distToPlane < snapRadiusMm) {
      const proj = new THREE.Vector3();
      sectionPlane.projectPoint(rawPoint, proj);
      bestScore = 12;
      best = { pointMm: [proj.x, proj.y, proj.z], snapKind: "cut", bodyId };
    }
  }

  // 3. Corner snap (priority = 7)
  if (bestScore < 7) {
    const corners: Array<[number, number, number]> = [
      [x0, y0, z0], [x1, y0, z0], [x0, y1, z0], [x1, y1, z0],
      [x0, y0, z1], [x1, y0, z1], [x0, y1, z1], [x1, y1, z1],
    ];
    for (const corner of corners) {
      const d = rawPoint.distanceTo(new THREE.Vector3(...corner));
      if (d < snapRadiusMm * 1.4) {
        bestScore = 7;
        best = { pointMm: corner, snapKind: "corner", bodyId };
        break;
      }
    }
  }

  // 4. Edge snap (priority = 2)
  if (bestScore < 2) {
    const snapX = Math.abs(rawPoint.x - x0) < snapRadiusMm ? x0 : Math.abs(rawPoint.x - x1) < snapRadiusMm ? x1 : rawPoint.x;
    const snapY = Math.abs(rawPoint.y - y0) < snapRadiusMm ? y0 : Math.abs(rawPoint.y - y1) < snapRadiusMm ? y1 : rawPoint.y;
    const snapZ = Math.abs(rawPoint.z - z0) < snapRadiusMm ? z0 : Math.abs(rawPoint.z - z1) < snapRadiusMm ? z1 : rawPoint.z;
    if (snapX !== rawPoint.x || snapY !== rawPoint.y || snapZ !== rawPoint.z) {
      best = { pointMm: [snapX, snapY, snapZ], snapKind: "edge", bodyId };
    }
  }

  return best;
}

interface MeasureOverlayProps {
  active: boolean;
  overallBbox: [number, number, number, number, number, number];
  points: MeasurePoint[];
  units: "metric" | "imperial";
}

export function MeasureOverlay({ active, overallBbox, points, units }: MeasureOverlayProps) {
  const [x0, y0, z0, x1, y1, z1] = overallBbox;
  const dx = Math.max(0, x1 - x0);
  const dy = Math.max(0, y1 - y0);
  const dz = Math.max(0, z1 - z0);

  const bboxLines = useMemo(() => {
    const pad = 1.5;
    const ax = x0 - pad, bx = x1 + pad;
    const ay = y0 - pad, by = y1 + pad;
    const az = z0, bz = z1 + pad;
    return {
      widthSeg: [[ax, ay - 6, az], [bx, ay - 6, az]] as [[number, number, number], [number, number, number]],
      depthSeg: [[bx + 6, ay, az], [bx + 6, by, az]] as [[number, number, number], [number, number, number]],
      heightSeg: [[bx + 6, by, az], [bx + 6, by, bz]] as [[number, number, number], [number, number, number]],
    };
  }, [x0, y0, z0, x1, y1, z1]);

  if (!active) return null;

  const p0 = points[0];
  const p1 = points[1];
  const dist =
    p0 && p1
      ? Math.hypot(
          p1.pointMm[0] - p0.pointMm[0],
          p1.pointMm[1] - p0.pointMm[1],
          p1.pointMm[2] - p0.pointMm[2],
        )
      : null;

  return (
    <group>
      {/* Overall bounding box 3-axis ruler lines */}
      <Line points={bboxLines.widthSeg} color="#257de0" lineWidth={1.5} dashed dashSize={3} gapSize={2} />
      <Line points={bboxLines.depthSeg} color="#257de0" lineWidth={1.5} dashed dashSize={3} gapSize={2} />
      <Line points={bboxLines.heightSeg} color="#257de0" lineWidth={1.5} dashed dashSize={3} gapSize={2} />

      <Html position={[(x0 + x1) * 0.5, y0 - 11, z0]} center zIndexRange={[10, 0]}>
        <div className="pointer-events-none whitespace-nowrap rounded-full bg-[#257de0] px-2 py-0.5 text-[11px] font-medium text-white shadow-sm font-mono-num">
          W {formatLength(dx, units)}
        </div>
      </Html>
      <Html position={[x1 + 11, (y0 + y1) * 0.5, z0]} center zIndexRange={[10, 0]}>
        <div className="pointer-events-none whitespace-nowrap rounded-full bg-[#257de0] px-2 py-0.5 text-[11px] font-medium text-white shadow-sm font-mono-num">
          D {formatLength(dy, units)}
        </div>
      </Html>
      <Html position={[x1 + 11, y1 + 4, (z0 + z1) * 0.5]} center zIndexRange={[10, 0]}>
        <div className="pointer-events-none whitespace-nowrap rounded-full bg-[#257de0] px-2 py-0.5 text-[11px] font-medium text-white shadow-sm font-mono-num">
          H {formatLength(dz, units)}
        </div>
      </Html>

      {/* Picked point markers */}
      {points.map((pt, i) => (
        <group key={i} position={pt.pointMm}>
          <mesh>
            <sphereGeometry args={[2.2, 16, 16]} />
            <meshBasicMaterial color="#257de0" depthTest={false} />
          </mesh>
          <Html position={[0, 0, 6]} center zIndexRange={[15, 0]}>
            <div className="pointer-events-none whitespace-nowrap rounded bg-[#0b0b0b]/85 px-1.5 py-0.5 text-[10px] font-medium text-white">
              P{i + 1} · {pt.snapKind}
            </div>
          </Html>
        </group>
      ))}

      {/* Point-to-point distance dimension */}
      {p0 && p1 && dist !== null && (
        <>
          <Line points={[p0.pointMm, p1.pointMm]} color="#1757ac" lineWidth={2.5} />
          <Html
            position={[
              (p0.pointMm[0] + p1.pointMm[0]) * 0.5,
              (p0.pointMm[1] + p1.pointMm[1]) * 0.5,
              (p0.pointMm[2] + p1.pointMm[2]) * 0.5 + 8,
            ]}
            center
            zIndexRange={[20, 0]}
          >
            <div className="pointer-events-none whitespace-nowrap rounded-lg border border-white/80 bg-[#1757ac] px-2.5 py-1 text-[12px] font-semibold text-white shadow-md font-mono-num">
              {formatLength(dist, units)}
              <span className="ml-1.5 text-[10px] font-normal text-blue-100">
                Δ({Math.abs(p1.pointMm[0] - p0.pointMm[0]).toFixed(1)},{" "}
                {Math.abs(p1.pointMm[1] - p0.pointMm[1]).toFixed(1)},{" "}
                {Math.abs(p1.pointMm[2] - p0.pointMm[2]).toFixed(1)})
              </span>
            </div>
          </Html>
        </>
      )}
    </group>
  );
}
