"use client";

// Cutter Keep-Out Zone decal: the diagonal amber/crimson hazard patch a slicer paints over
// the pocket where a toolhead cutter parks (Bambu Lab P1/X1 chassis, front-left corner).
//
// Drawn as a single flat quad with a procedural hatch so it costs one draw call and stays
// crisp at any zoom — a texture would alias into mush at the grazing angles the plate is
// usually viewed from. Nothing is ever placed inside it: the nesting worker honours the same
// rectangle, so what you see on the plate is what the packer actually avoided.

import { useEffect, useMemo } from "react";
import * as THREE from "three";

const KEEP_OUT_VERT = /* glsl */ `
  varying vec2 vLocal;
  uniform vec2 uSizeMm;
  void main() {
    vLocal = uv * uSizeMm;
    gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
  }
`;

const KEEP_OUT_FRAG = /* glsl */ `
  precision highp float;
  varying vec2 vLocal;
  uniform vec2 uSizeMm;

  void main() {
    // 3 mm diagonal hazard stripes, antialiased against the on-screen derivative so the
    // edges stay clean when the plate is seen almost edge-on.
    float d = (vLocal.x + vLocal.y) / 3.0;
    float f = fract(d);
    float aa = max(fwidth(d), 0.0015);
    float stripe = smoothstep(0.5 - aa, 0.5 + aa, f);

    vec3 amber = vec3(0.925, 0.631, 0.102);
    vec3 crimson = vec3(0.776, 0.153, 0.137);
    vec3 col = mix(crimson, amber, stripe);

    // A slightly stronger 0.9 mm border reads as a boundary rather than a smudge.
    vec2 edge = min(vLocal, uSizeMm - vLocal);
    float border = 1.0 - smoothstep(0.6, 1.5, min(edge.x, edge.y));
    col = mix(col, crimson, border * 0.55);

    // Opaque enough to read against a near-black PEI plate as well as a pale nesting
    // sheet, while still letting the plate texture show through the amber bands.
    gl_FragColor = vec4(col, mix(0.62, 0.95, border));
  }
`;

export interface KeepOutDecalProps {
  /** Centre of the zone in the plate's own centre-origin space, in mm. */
  centerMm: [number, number];
  /** Zone size `[width, depth]` in mm. */
  sizeMm: [number, number];
  /** Height above the plate surface, in mm. */
  z: number;
}

export function KeepOutDecal({ centerMm, sizeMm, z }: KeepOutDecalProps) {
  const [w, d] = sizeMm;

  // Keyed on the scalars, not the array literal the caller rebuilds every render, so the
  // plate keeps one material for its lifetime instead of churning a new GPU program a frame.
  const material = useMemo(
    () =>
      new THREE.ShaderMaterial({
        transparent: true,
        depthWrite: false,
        polygonOffset: true,
        polygonOffsetFactor: -2,
        uniforms: { uSizeMm: { value: new THREE.Vector2(w, d) } },
        vertexShader: KEEP_OUT_VERT,
        fragmentShader: KEEP_OUT_FRAG,
      }),
    [w, d],
  );

  useEffect(() => () => material.dispose(), [material]);

  return (
    <mesh position={[centerMm[0], centerMm[1], z]} material={material} renderOrder={6}>
      <planeGeometry args={[w, d]} />
    </mesh>
  );
}
