"use client";

// Spec 04 §1.3: Explicit crisp CAD topological edge polylines

import { useEffect, useMemo } from "react";
import * as THREE from "three";

interface CrispEdgesLayerProps {
  edgeLines: Float32Array;
  matrix: THREE.Matrix4;
  visible: boolean;
  xray: boolean;
  stressMode: boolean;
  selected: boolean;
  hovered: boolean;
  clippingPlanes: THREE.Plane[];
  /**
   * Optional handle onto the LineSegments node, so animated scenes can drive the edge
   * transform imperatively each frame instead of re-rendering through React.
   */
  objectRef?: (node: THREE.Object3D | null) => void;
}

export function CrispEdgesLayer({
  edgeLines,
  matrix,
  visible,
  xray,
  stressMode,
  selected,
  hovered,
  clippingPlanes,
  objectRef,
}: CrispEdgesLayerProps) {
  const geometry = useMemo(() => {
    const g = new THREE.BufferGeometry();
    g.setAttribute("position", new THREE.BufferAttribute(edgeLines, 3));
    return g;
  }, [edgeLines]);

  const material = useMemo(() => {
    const color = selected ? "#257de0" : hovered ? "#1d4ed8" : xray ? "#3b4b63" : "#101215";
    const opacity = selected ? 0.95 : stressMode ? 0.16 : xray ? 0.48 : 0.72;
    return new THREE.LineBasicMaterial({
      color,
      transparent: true,
      opacity,
      depthWrite: false,
      clippingPlanes,
    });
  }, [selected, hovered, xray, stressMode, clippingPlanes]);

  // GPU hygiene: release the derived line buffers & program on unmount / edge-data swap.
  useEffect(() => () => geometry.dispose(), [geometry]);
  useEffect(() => () => material.dispose(), [material]);

  if (!visible || edgeLines.length === 0) return null;

  return (
    <lineSegments
      ref={objectRef}
      geometry={geometry}
      material={material}
      matrix={matrix}
      matrixAutoUpdate={false}
      renderOrder={4}
    />
  );
}
