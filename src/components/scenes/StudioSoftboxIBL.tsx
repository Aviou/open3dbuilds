"use client";

// Spec 06 §2.1(1) & §2.2 & §4.2(2) — Studio Softbox IBL.
//
// Pipe A (Editor / Build it / Stress Test): a true GPU-prefiltered 512×256 HalfFloat
// equirectangular studio environment with a hand-written 6-level GGX importance-sampled
// mip ladder ([1, 32, 192, 384, 384, 256] golden-spiral rays, rough = 1 - sqrt(1 - mip/5)).
// The rig is a real product-photography setup: 5 colour-temperature softboxes plus
// 3 negative-fill black flags absorbing 86% / 80% / 80% of the ambient dome. The flags are
// what make plastics, brushed aluminium, chrome rods and chamfer bevels show crisp
// light-dark reflection bands instead of a washed-out flat grey sheen.
//
// Pipe B (Try it): the same rig renders on frame 0, then asynchronously upgrades to the
// real CC0 Poly Haven room HDRI so the ceramic mug, brass lamp stem, phone OLED and PLA
// prints pick up genuine window and room reflections.

import { useEffect } from "react";
import * as THREE from "three";
import { useThree } from "@react-three/fiber";
import { RGBELoader } from "three/examples/jsm/loaders/RGBELoader.js";

const ENV_WIDTH = 512;
const ENV_HEIGHT = 256;
/** Mip levels in the GGX prefilter ladder (mip 5 == fully rough). */
const ENV_MIPS = 6;
/** Golden-spiral ray budget per mip level (Spec 06 §2.1(1)). */
const MIP_RAY_COUNTS = [1, 32, 192, 384, 384, 256];

const FULLSCREEN_VERT = /* glsl */ `
  varying vec2 vUv;
  void main() {
    vUv = uv;
    gl_Position = vec4(position.xy, 0.0, 1.0);
  }
`;

/** Paints the virtual studio: warm/cool dome, 3 negative-fill flags, 5 softboxes. */
const STUDIO_PAINT_FRAG = /* glsl */ `
  precision highp float;
  varying vec2 vUv;

  const float PI = 3.14159265359;

  // Oriented rectangular light panel / black flag projected onto the unit sphere.
  float rectPanel(vec3 d, vec3 centerDir, vec2 halfSize, float softness) {
    vec3 c = normalize(centerDir);
    vec3 upRef = abs(c.y) > 0.95 ? vec3(1.0, 0.0, 0.0) : vec3(0.0, 1.0, 0.0);
    vec3 right = normalize(cross(upRef, c));
    vec3 up = cross(c, right);
    float facing = dot(d, c);
    if (facing <= 0.05) return 0.0;
    vec2 proj = vec2(dot(d, right), dot(d, up)) / facing;
    vec2 q = abs(proj) - halfSize;
    float dist = length(max(q, 0.0)) + min(max(q.x, q.y), 0.0);
    return 1.0 - smoothstep(-softness, softness, dist);
  }

  void main() {
    float phi = (vUv.x - 0.5) * 2.0 * PI;
    float theta = (0.5 - vUv.y) * PI;
    vec3 d = vec3(cos(theta) * cos(phi), sin(theta), cos(theta) * sin(phi));

    // Warm studio-floor bounce fading to a cool zenith (Spec 06 §2.1(1)).
    vec3 floorColor = vec3(1.0, 0.965, 0.91) * 0.70;
    vec3 skyColor   = vec3(0.98, 0.99, 1.0) * 0.92;
    vec3 light = mix(floorColor, skyColor, smoothstep(-0.06, 0.04, d.y));

    // 3 negative-fill black flags — the single biggest source of studio "solidity".
    light *= 1.0 - 0.86 * rectPanel(d, vec3( 0.15, -0.05,  1.00), vec2(0.35, 1.45), 0.05);
    light *= 1.0 - 0.80 * rectPanel(d, vec3( 1.00, -0.05, -0.25), vec2(0.35, 1.45), 0.05);
    light *= 1.0 - 0.80 * rectPanel(d, vec3(-1.00, -0.05, -0.30), vec2(0.35, 1.45), 0.05);

    // 5 colour-temperature softboxes.
    light += vec3(1.00, 0.98, 0.95) * 6.2 * rectPanel(d, vec3(-0.62,  0.55,  0.56), vec2(0.52, 0.68), 0.10);
    light += vec3(0.94, 0.97, 1.00) * 4.6 * rectPanel(d, vec3( 1.00,  0.20,  0.42), vec2(0.26, 1.40), 0.08);
    light += vec3(1.00, 1.00, 1.00) * 2.4 * rectPanel(d, vec3( 0.60,  0.30, -1.00), vec2(0.20, 1.10), 0.10);
    light += vec3(1.00, 1.00, 1.00) * 1.4 * rectPanel(d, vec3( 0.20,  1.00,  0.05), vec2(1.00, 0.32), 0.12);
    light += vec3(0.97, 0.98, 1.00) * 1.1 * rectPanel(d, vec3(-0.55,  0.28, -0.85), vec2(0.45, 0.65), 0.14);

    gl_FragColor = vec4(light, 1.0);
  }
`;

/**
 * GGX importance-sampled prefilter of one mip level.
 * Uses the standard split-sum N = V = R approximation with a golden-angle (R2) spiral
 * so every ray budget stays low-discrepancy without a random-number texture.
 */
const GGX_PREFILTER_FRAG = /* glsl */ `
  precision highp float;
  varying vec2 vUv;

  uniform sampler2D uSource;
  uniform float uRoughness;
  uniform float uRayCount;

  const float PI = 3.14159265359;

  vec3 dirFromEquirect(vec2 uv) {
    float phi = (uv.x - 0.5) * 2.0 * PI;
    float theta = (0.5 - uv.y) * PI;
    return vec3(cos(theta) * cos(phi), sin(theta), cos(theta) * sin(phi));
  }

  vec2 equirectFromDir(vec3 d) {
    float phi = atan(d.z, d.x);
    float theta = asin(clamp(d.y, -1.0, 1.0));
    return vec2(phi / (2.0 * PI) + 0.5, 0.5 - theta / PI);
  }

  void main() {
    vec3 N = normalize(dirFromEquirect(vUv));

    // Build an orthonormal basis around N (Duff et al. branchless ONB).
    float sgn = N.z >= 0.0 ? 1.0 : -1.0;
    float a = -1.0 / (sgn + N.z);
    float b = N.x * N.y * a;
    vec3 T = vec3(1.0 + sgn * N.x * N.x * a, sgn * b, -sgn * N.x);
    vec3 B = vec3(b, sgn + N.y * N.y * a, -N.y);

    float alpha = max(1.0e-4, uRoughness * uRoughness);
    int rays = int(uRayCount);

    vec3 sum = vec3(0.0);
    float weight = 0.0;

    for (int i = 0; i < 384; i++) {
      if (i >= rays) break;
      float fi = float(i);
      // R2 / golden-ratio low-discrepancy pair.
      float u1 = (fi + 0.5) / uRayCount;
      float u2 = fract(0.6180339887498949 * fi);

      // GGX half-vector importance sample.
      float cosTheta = sqrt((1.0 - u1) / (1.0 + (alpha * alpha - 1.0) * u1));
      float sinTheta = sqrt(max(0.0, 1.0 - cosTheta * cosTheta));
      float turn = 2.0 * PI * u2;
      vec3 H = normalize(T * (sinTheta * cos(turn)) + B * (sinTheta * sin(turn)) + N * cosTheta);
      vec3 L = normalize(2.0 * dot(N, H) * H - N);

      float NoL = dot(N, L);
      if (NoL > 0.0) {
        sum += texture2D(uSource, equirectFromDir(L)).rgb * NoL;
        weight += NoL;
      }
    }

    vec3 color = weight > 0.0 ? sum / weight : texture2D(uSource, vUv).rgb;
    gl_FragColor = vec4(color, 1.0);
  }
`;

interface PrefilteredStudioEnv {
  /** Equirect texture carrying the hand-prefiltered 6-level GGX mip ladder. */
  texture: THREE.Texture;
  dispose: () => void;
}

/**
 * Renders the studio rig and its GGX mip ladder on the GPU.
 * Returns the prefiltered equirect texture (mip 0 = mirror sharp, mip 5 = fully diffuse).
 */
function bakePrefilteredStudioEnv(gl: THREE.WebGLRenderer): PrefilteredStudioEnv {
  // Scratch target holding the sharp studio paint that every prefilter pass samples.
  const baseRT = new THREE.WebGLRenderTarget(ENV_WIDTH, ENV_HEIGHT, {
    type: THREE.HalfFloatType,
    format: THREE.RGBAFormat,
    minFilter: THREE.LinearFilter,
    magFilter: THREE.LinearFilter,
    depthBuffer: false,
    stencilBuffer: false,
    generateMipmaps: false,
  });

  // Final target: mipmaps are allocated by three on the first render, then we take over
  // and write levels 1..5 ourselves with real GGX prefiltering.
  const envRT = new THREE.WebGLRenderTarget(ENV_WIDTH, ENV_HEIGHT, {
    type: THREE.HalfFloatType,
    format: THREE.RGBAFormat,
    minFilter: THREE.LinearMipmapLinearFilter,
    magFilter: THREE.LinearFilter,
    depthBuffer: false,
    stencilBuffer: false,
    generateMipmaps: true,
  });
  envRT.texture.mapping = THREE.EquirectangularReflectionMapping;

  const quadScene = new THREE.Scene();
  const quadCam = new THREE.OrthographicCamera(-1, 1, 1, -1, 0, 1);
  const quadGeo = new THREE.PlaneGeometry(2, 2);

  const paintMat = new THREE.ShaderMaterial({
    vertexShader: FULLSCREEN_VERT,
    fragmentShader: STUDIO_PAINT_FRAG,
    depthTest: false,
    depthWrite: false,
  });
  const prefilterMat = new THREE.ShaderMaterial({
    vertexShader: FULLSCREEN_VERT,
    fragmentShader: GGX_PREFILTER_FRAG,
    depthTest: false,
    depthWrite: false,
    uniforms: {
      uSource: { value: baseRT.texture },
      uRoughness: { value: 0 },
      uRayCount: { value: 1 },
    },
  });

  const quad = new THREE.Mesh(quadGeo, paintMat);
  quadScene.add(quad);

  const prevTarget = gl.getRenderTarget();
  const prevMip = gl.getActiveMipmapLevel();

  // Pass 1 — paint the sharp studio rig into the scratch target.
  gl.setRenderTarget(baseRT);
  gl.render(quadScene, quadCam);

  // Pass 2 — mip 0 of the final target is the same sharp rig (rough = 0, 1 ray = mirror).
  // Rendering level 0 also makes three allocate the full mip chain via generateMipmap().
  gl.setRenderTarget(envRT);
  gl.render(quadScene, quadCam);

  // Pass 3 — hand-written GGX ladder for mips 1..5.
  // three only regenerates mipmaps when the active level is 0, so these survive intact.
  envRT.texture.generateMipmaps = false;
  quad.material = prefilterMat;
  try {
    for (let mip = 1; mip < ENV_MIPS; mip++) {
      // rough = 1 - sqrt(1 - mip / 5)  (Spec 06 §2.1(1))
      const rough = 1 - Math.sqrt(1 - mip / (ENV_MIPS - 1));
      prefilterMat.uniforms.uRoughness.value = rough;
      prefilterMat.uniforms.uRayCount.value = MIP_RAY_COUNTS[mip];
      envRT.viewport.set(0, 0, Math.max(1, ENV_WIDTH >> mip), Math.max(1, ENV_HEIGHT >> mip));
      envRT.scissor.copy(envRT.viewport);
      gl.setRenderTarget(envRT, 0, mip);
      gl.render(quadScene, quadCam);
    }
  } catch {
    // Mip-level rendering unavailable: three's box-filtered chain from pass 2 remains,
    // and PMREM below still produces a correct prefiltered environment either way.
  }
  envRT.viewport.set(0, 0, ENV_WIDTH, ENV_HEIGHT);
  envRT.scissor.copy(envRT.viewport);

  gl.setRenderTarget(prevTarget, 0, prevMip);

  quadScene.remove(quad);
  quadGeo.dispose();
  paintMat.dispose();
  prefilterMat.dispose();
  baseRT.dispose();

  return {
    texture: envRT.texture,
    dispose: () => envRT.dispose(),
  };
}

export function StudioSoftboxIBL({
  enabled = true,
  intensity = 1.0,
  hdriUrl,
}: {
  enabled?: boolean;
  intensity?: number;
  hdriUrl?: string;
}) {
  const { gl, scene, invalidate } = useThree();

  useEffect(() => {
    if (!enabled) return;
    let disposed = false;

    const pmrem = new THREE.PMREMGenerator(gl);
    pmrem.compileEquirectangularShader();

    // 1. Frame 0: GPU-prefiltered 6-mip studio softbox rig, installed synchronously.
    const studioEnv = bakePrefilteredStudioEnv(gl);
    let activeEnvRT: THREE.WebGLRenderTarget = pmrem.fromEquirectangular(studioEnv.texture);

    const prevEnv = scene.environment;
    scene.environment = activeEnvRT.texture;
    if ("environmentIntensity" in scene) {
      (scene as THREE.Scene & { environmentIntensity: number }).environmentIntensity = intensity;
    }
    // Expose the raw prefiltered equirect so custom GLSL can do the single-tap
    // textureLod(env, uv, 5.0 * rough * (2.0 - rough)) roughness lookup.
    scene.userData.o3dStudioEnvEquirect = studioEnv.texture;
    invalidate();

    // 2. Try it only: asynchronously upgrade to the real CC0 room HDRI.
    if (hdriUrl) {
      const rgbe = new RGBELoader();
      rgbe.load(
        hdriUrl,
        (hdrTex) => {
          if (disposed) {
            hdrTex.dispose();
            return;
          }
          hdrTex.mapping = THREE.EquirectangularReflectionMapping;
          const nextEnvRT = pmrem.fromEquirectangular(hdrTex);
          hdrTex.dispose();
          const oldRT = activeEnvRT;
          activeEnvRT = nextEnvRT;
          scene.environment = activeEnvRT.texture;
          if ("environmentIntensity" in scene) {
            (scene as THREE.Scene & { environmentIntensity: number }).environmentIntensity = intensity;
          }
          oldRT.dispose();
          invalidate();
        },
        undefined,
        () => {
          // Graceful fallback: the prefiltered studio softbox rig stays active.
        },
      );
    }

    return () => {
      disposed = true;
      if (scene.environment === activeEnvRT.texture) {
        scene.environment = prevEnv;
      }
      if (scene.userData.o3dStudioEnvEquirect === studioEnv.texture) {
        delete scene.userData.o3dStudioEnvEquirect;
      }
      activeEnvRT.dispose();
      studioEnv.dispose();
      pmrem.dispose();
    };
  }, [enabled, intensity, hdriUrl, gl, scene, invalidate]);

  return null;
}
