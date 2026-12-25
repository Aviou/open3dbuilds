"use client";

// Spec 06 §3.2 — Procedural Wood-Framed Self-Healing Cutting Mat.
//
// A single dynamically scaled BoxGeometry(1,1,1) with zero textures. Everything is
// synthesised in the fragment shader:
//   • staggered finger-jointed butcher-block staves with per-stave tone variance + 3D grain
//   • SDF rounded matte dark-green self-healing mat (rough 0.85)
//   • recessed bevel groove shadow where the mat sits into the wood frame
//   • dual-frequency fwidth-antialiased 5× / 25× metric grid lines
//   • dual-frequency surface micro-wear so the mat never reads as flat digital colour

import { useEffect, useMemo } from "react";
import * as THREE from "three";
import { getProceduralNoise3DTexture } from "@/lib/assets/materials";

const CUTTING_MAT_VERT = /* glsl */ `
  varying vec3 vLocalPos;
  varying vec3 vWorldPos;
  varying vec3 vNormalDir;
  void main() {
    vLocalPos = position;
    vec4 wp = modelMatrix * vec4(position, 1.0);
    vWorldPos = wp.xyz;
    vNormalDir = normalize(mat3(modelMatrix) * normal);
    gl_Position = projectionMatrix * viewMatrix * wp;
  }
`;

const CUTTING_MAT_FRAG = /* glsl */ `
  precision highp float;

  uniform vec2 uExtentMm;      // total bench width, depth in mm
  uniform float uFrameRimMm;   // wooden border width in mm
  uniform sampler2D uNoiseCells;

  varying vec3 vLocalPos;
  varying vec3 vWorldPos;
  varying vec3 vNormalDir;

  float hash12(vec2 p) {
    vec3 p3 = fract(vec3(p.xyx) * 0.1031);
    p3 += dot(p3, p3.yzx + 33.33);
    return fract((p3.x + p3.y) * p3.z);
  }

  float sampleNoise3D(vec3 p) {
    vec3 i = mod(floor(p), 256.0);
    vec3 f = smoothstep(0.0, 1.0, fract(p));
    vec2 uv = (mod(i.xy + i.z * vec2(37.0, 113.0), 256.0) + 0.5 + f.xy) / 256.0;
    vec2 g = texture2D(uNoiseCells, uv).rg;
    return mix(g.r, g.g, f.z) - 0.5;
  }

  float sdRoundedBox(vec2 p, vec2 b, float r) {
    vec2 q = abs(p) - b + vec2(r);
    return length(max(q, 0.0)) + min(max(q.x, q.y), 0.0) - r;
  }

  // Sub-pixel antialiased ruled grid at a given metric pitch.
  float ruledGrid(vec2 p, float pitch, float halfWidth) {
    vec2 g = abs(fract(p / pitch + 0.5) - 0.5) * pitch;
    vec2 fw = max(fwidth(p), vec2(0.02));
    vec2 line = 1.0 - smoothstep(halfWidth - fw * 0.7, halfWidth + fw * 0.7, g);
    return max(line.x, line.y);
  }

  void main() {
    vec2 xy = vLocalPos.xy * uExtentMm;
    bool isTopFace = vNormalDir.z > 0.65;

    // ---- 1. Staggered Finger-Jointed Butcher-Block Solid Wood Frame -----------------------
    // Rows run along Y; within each row the staves are offset along X so the end-joints
    // stagger exactly like a real glued-up finger-jointed workbench top.
    const float ROW_PITCH = 34.0;    // stave width across the grain
    const float STAVE_PITCH = 150.0; // finger-joint spacing along the grain

    float rowF = (xy.y + 400.0) / ROW_PITCH;
    float row = floor(rowF);
    float staveF = (xy.x + row * 71.0 + 600.0) / STAVE_PITCH;
    float stave = floor(staveF);

    float staveTone = hash12(vec2(stave, row));
    float staveSkew = hash12(vec2(row, stave));
    vec2 staveOff = vec2(staveTone * 300.0, staveSkew * 300.0);

    // Curved 3D growth rings + high-frequency fibre, both driven by the shared 3D noise atlas.
    vec3 woodP = vec3((xy + staveOff) * vec2(0.016, 0.125), vWorldPos.z * 0.06);
    float ring = sin(woodP.y * 6.5 + 3.6 * sampleNoise3D(woodP * 0.8));
    float fiber = sampleNoise3D(vec3((xy + staveOff) * vec2(0.06, 0.78), 1.3));

    // Crisp dark glue-lines along both joint axes.
    float rowSeam = 1.0 - smoothstep(0.0, max(fwidth(rowF) * 1.4, 0.016), abs(fract(rowF) - 0.5) - 0.47);
    float staveSeam = 1.0 - smoothstep(0.0, max(fwidth(staveF) * 1.4, 0.006), abs(fract(staveF) - 0.5) - 0.492);
    float seamDark = 1.0 - 0.30 * max(rowSeam, staveSeam);
    // Bright chamfer highlight on the near edge of each glue line (real planed-timber look).
    float seamLift = 1.0 + 0.10 * rowSeam * step(0.5, fract(rowF));

    vec3 woodBase = vec3(0.78, 0.60, 0.40);
    float grainVal = 0.36 * (staveTone - 0.5) + 0.085 * ring + 0.07 * fiber;
    vec3 woodCol = woodBase * exp(vec3(0.85, 1.0, 1.25) * grainVal) * seamDark * seamLift;

    vec3 col = woodCol;
    float rough = 0.54;

    // ---- 2. SDF Self-Healing Matte Dark-Green Cutting Mat Inset --------------------------
    if (isTopFace) {
      vec2 matHalf = uExtentMm * 0.5 - vec2(uFrameRimMm);
      float sdf = sdRoundedBox(xy, matHalf, 9.0);
      float blur = max(fwidth(sdf) * 1.1, 0.3);
      float onMat = 1.0 - smoothstep(-blur, blur, sdf);

      if (onMat > 0.001) {
        // Refined high-grey sage-emerald, never a harsh fluorescent green.
        vec3 matCol = vec3(0.209, 0.279, 0.266);

        // Dual-frequency micro-wear: low-frequency mottling + high-frequency grain.
        float wearLow = 0.07 * sampleNoise3D(vec3(xy / 14.0, 2.0));
        float wearHigh = 0.10 * sampleNoise3D(vec3(xy * 4.0 / 14.0, 5.0));
        matCol *= (1.0 + wearLow + wearHigh);

        // Recessed bevel shadow where the mat drops into the wooden frame rebate.
        matCol *= 1.0 - 0.55 * smoothstep(-3.2, -0.3, sdf);

        // Dual-frequency 5× / 25× metric grid + inner border rule (Spec 06 §3.2).
        float insideMarkArea = 1.0 - smoothstep(-10.0, -8.0, sdf);
        float fineGrid  = ruledGrid(xy, 5.0, 0.035) * 0.40;
        float majorGrid = ruledGrid(xy, 25.0, 0.07);
        float borderLine = (1.0 - smoothstep(0.0, 0.55, abs(sdf + 9.0))) * 0.9;
        float ruled = max(max(fineGrid, majorGrid), borderLine) * insideMarkArea;

        matCol = mix(matCol, vec3(0.75), ruled * 0.42);

        col = mix(woodCol, matCol, onMat);
        rough = mix(rough, 0.85, onMat);
      }
    }

    // ---- 3. Studio key + fill shading with a soft table-edge vignette ---------------------
    vec3 L1 = normalize(vec3(0.45, -0.55, 0.82));
    vec3 L2 = normalize(vec3(-0.5, 0.35, 0.72));
    float diff = 0.54 + 0.36 * max(dot(vNormalDir, L1), 0.0) + 0.14 * max(dot(vNormalDir, L2), 0.0);
    // Tight broad specular sheen scaled by the surface roughness (mat reads matte, wood satin).
    vec3 H = normalize(L1 + vec3(0.0, 0.0, 1.0));
    float spec = pow(max(dot(vNormalDir, H), 0.0), mix(42.0, 6.0, rough)) * (1.0 - rough) * 0.26;

    float edgeDist = length(xy / (uExtentMm * 0.5));
    float vignette = 1.0 - 0.08 * smoothstep(0.65, 1.25, edgeDist);

    gl_FragColor = vec4(col * diff * vignette + spec, 1.0);
  }
`;

export function CuttingMatBench({
  widthMm = 440,
  depthMm = 320,
  thicknessMm = 18,
  position = [0, 20, -9] as [number, number, number],
}: {
  widthMm?: number;
  depthMm?: number;
  thicknessMm?: number;
  position?: [number, number, number];
}) {
  const mat = useMemo(() => {
    const noiseTex = getProceduralNoise3DTexture();
    return new THREE.ShaderMaterial({
      vertexShader: CUTTING_MAT_VERT,
      fragmentShader: CUTTING_MAT_FRAG,
      uniforms: {
        uExtentMm: { value: new THREE.Vector2(widthMm, depthMm) },
        uFrameRimMm: { value: 26.0 },
        uNoiseCells: { value: noiseTex },
      },
    });
    // Extents live in uniforms so resizing the bench never recompiles the program.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // Smoothly retarget the bench extents without reallocating the material.
  useEffect(() => {
    (mat.uniforms.uExtentMm.value as THREE.Vector2).set(widthMm, depthMm);
  }, [mat, widthMm, depthMm]);

  // Release the GPU program & uniforms when the Build it studio unmounts.
  useEffect(() => () => mat.dispose(), [mat]);

  return (
    <mesh
      position={position}
      scale={[widthMm, depthMm, thicknessMm]}
      material={mat}
      receiveShadow
    >
      <boxGeometry args={[1, 1, 1]} />
    </mesh>
  );
}
