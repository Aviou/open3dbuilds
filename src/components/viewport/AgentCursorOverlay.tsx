"use client";

// Spec 02 §3.1 & Spec 05 §2.5(2):
// Live Agent 3D Viewport Cursor + warm clay (#d97757) beacon with instant user-drag handoff.

import { useRef } from "react";
import { useFrame } from "@react-three/fiber";
import { Html } from "@react-three/drei";
import * as THREE from "three";
import { useWorkbenchStore } from "@/stores/useWorkbenchStore";

export function AgentCursor3D() {
  const agentCursor = useWorkbenchStore((s) => s.agentCursor);
  const ringRef = useRef<THREE.Mesh>(null);
  const currentPos = useRef(new THREE.Vector3(0, 0, 40));

  useFrame((state, dt) => {
    if (!agentCursor.active) return;
    const target = new THREE.Vector3(...agentCursor.positionMm);
    currentPos.current.lerp(target, 1 - Math.exp(-8 * dt));
    if (ringRef.current) {
      ringRef.current.position.copy(currentPos.current);
      const pulse = 1 + 0.18 * Math.sin(state.clock.elapsedTime * 5.2);
      ringRef.current.scale.setScalar(pulse);
    }
  });

  if (!agentCursor.active) return null;

  return (
    <group>
      <mesh ref={ringRef} position={agentCursor.positionMm}>
        <ringGeometry args={[5.5, 8.0, 32]} />
        <meshBasicMaterial color="#d97757" side={THREE.DoubleSide} transparent opacity={0.88} depthTest={false} />
        <Html position={[6, 0, 8]} zIndexRange={[30, 0]}>
          <div className="pointer-events-none flex items-center gap-1.5 whitespace-nowrap rounded-full bg-[#c85f33] px-2.5 py-1 text-[11px] font-medium text-white shadow-lg">
            <span className="h-2 w-2 animate-pulse rounded-full bg-white" />
            <span>{agentCursor.label || "Inspecting geometry..."}</span>
          </div>
        </Html>
      </mesh>
    </group>
  );
}

/**
 * Top center overlay banner when Following Agent or Editing by hand (Blueprint) is active.
 */
export function ViewportModeBanner() {
  const activeTool = useWorkbenchStore((s) => s.activeTool);
  const setActiveTool = useWorkbenchStore((s) => s.setActiveTool);
  const agentCursor = useWorkbenchStore((s) => s.agentCursor);
  const stopFollowingAgent = useWorkbenchStore((s) => s.stopFollowingAgent);
  const comparingVersion = useWorkbenchStore((s) => s.comparingVersion);
  const setComparingVersion = useWorkbenchStore((s) => s.setComparingVersion);

  if (activeTool === "edit_by_hand") {
    return (
      <div
        data-testid="blueprint-banner"
        className="pointer-events-auto absolute top-0 left-1/2 z-30 flex -translate-x-1/2 items-center gap-2 rounded-b-lg bg-[#2563eb] px-3.5 py-1 text-[12px] font-medium text-white shadow-md"
      >
        <span>Editing by hand</span>
        <span className="opacity-50">·</span>
        <button
          type="button"
          onClick={() => setActiveTool("select")}
          className="rounded bg-white/20 px-2 py-0.5 text-[11px] font-semibold hover:bg-white/30"
        >
          Done
        </button>
      </div>
    );
  }

  if (agentCursor.active && agentCursor.following) {
    return (
      <div className="pointer-events-auto absolute top-0 left-1/2 z-30 flex -translate-x-1/2 items-center gap-2 rounded-b-lg bg-[#ba5b3c] px-3 py-1 text-[12px] font-medium text-white shadow-md">
        <span className="h-1.5 w-1.5 animate-pulse rounded-full bg-white" />
        <span>Following open3dbuilds</span>
        <button
          type="button"
          onClick={stopFollowingAgent}
          className="rounded bg-white/20 px-2 py-0.5 text-[11px] font-semibold hover:bg-white/30"
        >
          Stop
        </button>
      </div>
    );
  }

  if (comparingVersion !== null) {
    return (
      <div className="pointer-events-auto absolute top-0 left-1/2 z-30 flex -translate-x-1/2 items-center gap-2 rounded-b-lg bg-[#0b0b0b] px-3 py-1 text-[12px] font-medium text-white shadow-md">
        <span>Comparing v{comparingVersion}</span>
        <button
          type="button"
          onClick={() => setComparingVersion(null)}
          className="rounded bg-white/20 px-2 py-0.5 text-[11px] font-semibold hover:bg-white/30"
        >
          Back to editing
        </button>
      </div>
    );
  }

  if (activeTool === "measure") {
    return (
      <div className="pointer-events-none absolute top-2 left-1/2 z-20 -translate-x-1/2 rounded-full bg-[#0b0b0b]/80 px-3 py-1 text-[12px] font-medium text-white shadow">
        Click edges, corners, or centers to measure
      </div>
    );
  }

  if (activeTool === "change") {
    return (
      <div
        data-testid="change-mode-banner"
        className="pointer-events-none absolute top-2 left-1/2 z-20 -translate-x-1/2 rounded-full bg-[#2563eb] px-3.5 py-1 text-[12px] font-medium text-white shadow-md"
      >
        Click or circle what to change
      </div>
    );
  }

  if (activeTool === "pin_note") {
    return (
      <div
        data-testid="pin-note-banner"
        className="pointer-events-none absolute top-2 left-1/2 z-20 -translate-x-1/2 rounded-full bg-[#2563eb] px-3.5 py-1 text-[12px] font-medium text-white shadow-md"
      >
        Click any surface to pin an instruction — or Alt + Click any time
      </div>
    );
  }

  if (activeTool === "comment") {
    return (
      <div className="pointer-events-none absolute top-2 left-1/2 z-20 -translate-x-1/2 rounded-full bg-[#bf8004] px-3 py-1 text-[12px] font-medium text-white shadow">
        Click on the 3D surface to pin a spatial comment
      </div>
    );
  }

  return null;
}
