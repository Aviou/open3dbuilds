"use client";

// Spec 04 §1.7:
// 3-Pass Self-Clearing Stencil Section Cap (Back IncrementWrap -> Front DecrementWrap -> Cap NotEqual/Zero)
// with alternating +-45 deg ISO 128 cross-hatch shader per solid.

import { useMemo } from "react";
import * as THREE from "three";

interface SectionStencilCapProps {
  geometry: THREE.BufferGeometry;
  matrix: THREE.Matrix4;
  colorHex: string;
  solidIndex: number;
  plane: THREE.Plane;
  planeCenter: THREE.Vector3;
  planeSize: number;
  visible: boolean;
}

const HATCH_VERT = /* glsl */ `
  void main() {
    gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
  }
`;

const HATCH_FRAG = /* glsl */ `
  precision highp float;
  uniform vec3 uBaseColor;
  uniform vec2 uHatchDir;

  void main() {
    float coord = dot(gl_FragCoord.xy, uHatchDir);
    float phase = fract(coord);
    float fw = max(fwidth(coord), 0.02);
    float stripe = smoothstep(0.20 - fw, 0.20 + fw, phase);
    float shade = mix(0.60, 1.0, stripe);
    gl_FragColor = vec4(uBaseColor * shade, 1.0);
  }
`;

export function SectionStencilCap({
  geometry,
  matrix,
  colorHex,
  solidIndex,
  plane,
  planeCenter,
  planeSize,
  visible,
}: SectionStencilCapProps) {
  const { backMat, frontMat, capMat, capQuat, capPos } = useMemo(() => {
    const planes = [plane];
    const baseOrder = 10 + solidIndex * 4;

    const bMat = new THREE.MeshBasicMaterial({
      colorWrite: false,
      depthWrite: false,
      depthTest: false,
      side: THREE.BackSide,
      clippingPlanes: planes,
      stencilWrite: true,
      stencilFunc: THREE.AlwaysStencilFunc,
      stencilFail: THREE.IncrementWrapStencilOp,
      stencilZFail: THREE.IncrementWrapStencilOp,
      stencilZPass: THREE.IncrementWrapStencilOp,
    });

    const fMat = new THREE.MeshBasicMaterial({
      colorWrite: false,
      depthWrite: false,
      depthTest: false,
      side: THREE.FrontSide,
      clippingPlanes: planes,
      stencilWrite: true,
      stencilFunc: THREE.AlwaysStencilFunc,
      stencilFail: THREE.DecrementWrapStencilOp,
      stencilZFail: THREE.DecrementWrapStencilOp,
      stencilZPass: THREE.DecrementWrapStencilOp,
    });

    // Lift very dark colors slightly so diagonal hatch remains crisp
    const col = new THREE.Color(colorHex);
    const lum = 0.2126 * col.r + 0.7152 * col.g + 0.0722 * col.b;
    if (lum < 0.14) col.lerp(new THREE.Color("#6b7280"), 0.35);

    const sign = solidIndex % 2 === 0 ? 1.0 : -1.0;
    const dpr = typeof window !== "undefined" ? Math.min(2, window.devicePixelRatio || 1) : 1;
    const pitch = 9.0 * dpr;

    const cMat = new THREE.ShaderMaterial({
      vertexShader: HATCH_VERT,
      fragmentShader: HATCH_FRAG,
      uniforms: {
        uBaseColor: { value: col },
        uHatchDir: { value: new THREE.Vector2(1.0 / pitch, sign / pitch) },
      },
      side: THREE.DoubleSide,
      depthTest: true,
      depthWrite: true,
      stencilWrite: true,
      stencilRef: 0,
      stencilFunc: THREE.NotEqualStencilFunc,
      // Self-clearing stencil buffer after each solid (Spec 04 §1.7)
      stencilFail: THREE.ZeroStencilOp,
      stencilZFail: THREE.ZeroStencilOp,
      stencilZPass: THREE.ZeroStencilOp,
    });

    // Orient cap quad to lie strictly on the clipping plane
    const q = new THREE.Quaternion().setFromUnitVectors(
      new THREE.Vector3(0, 0, 1),
      plane.normal.clone().normalize(),
    );
    // Project planeCenter onto exact plane equation: n . p + constant = 0
    const p = new THREE.Vector3();
    plane.projectPoint(planeCenter, p);

    return {
      backMat: bMat,
      frontMat: fMat,
      capMat: cMat,
      capQuat: q,
      capPos: p,
      baseOrder,
    };
  }, [colorHex, solidIndex, plane, planeCenter]);

  if (!visible) return null;

  const baseOrder = 20 + solidIndex * 4;

  return (
    <group>
      {/* Pass 1: Back faces increment stencil */}
      <mesh
        geometry={geometry}
        material={backMat}
        matrix={matrix}
        matrixAutoUpdate={false}
        renderOrder={baseOrder}
      />
      {/* Pass 2: Front faces decrement stencil */}
      <mesh
        geometry={geometry}
        material={frontMat}
        matrix={matrix}
        matrixAutoUpdate={false}
        renderOrder={baseOrder + 1}
      />
      {/* Pass 3: Hatched Cap Quad where stencil != 0, self-clearing to 0 */}
      <mesh
        position={capPos}
        quaternion={capQuat}
        material={capMat}
        renderOrder={baseOrder + 2}
      >
        <planeGeometry args={[planeSize, planeSize]} />
      </mesh>
    </group>
  );
}
