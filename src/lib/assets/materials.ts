// Spec 06 §2.1 & §4.2:
// Tactile CAD PBR materials with Toksvig normal-derivative chamfer specular AA,
// 0.2 mm FDM layer-line procedural GLSL, periodic 3D noise texture, and Stress LUT texture.

import * as THREE from "three";
import type { MaterialKind } from "@/workers/protocol";

export interface MaterialPresetSpec {
  roughness: number;
  metalness: number;
  clearcoat: number;
  clearcoatRoughness: number;
  opacity?: number;
  transparent?: boolean;
}

export const MATERIAL_PRESETS: Record<MaterialKind, MaterialPresetSpec> = {
  // Real FDM PLA has a distinct satin clearcoat sheen. With clearcoat near zero a
  // dielectric only reflects ~4% of the studio softboxes, so the prefiltered IBL's
  // light-dark bands never surface and every part reads as flat painted card.
  pla: { roughness: 0.38, metalness: 0.0, clearcoat: 0.42, clearcoatRoughness: 0.24 },
  petg: { roughness: 0.34, metalness: 0.0, clearcoat: 0.85, clearcoatRoughness: 0.14 },
  matte: { roughness: 0.66, metalness: 0.0, clearcoat: 0.16, clearcoatRoughness: 0.42 },
  aluminum: { roughness: 0.37, metalness: 1.0, clearcoat: 0.0, clearcoatRoughness: 0.2 },
  brass: { roughness: 0.23, metalness: 1.0, clearcoat: 0.0, clearcoatRoughness: 0.15 },
  ceramic: { roughness: 0.22, metalness: 0.0, clearcoat: 0.9, clearcoatRoughness: 0.1 },
  wood: { roughness: 0.54, metalness: 0.0, clearcoat: 0.0, clearcoatRoughness: 0.35 },
  rubber: { roughness: 0.64, metalness: 0.0, clearcoat: 0.0, clearcoatRoughness: 0.5 },
  acrylic: { roughness: 0.05, metalness: 0.0, clearcoat: 0.95, clearcoatRoughness: 0.05, opacity: 0.28, transparent: true },
};

let cachedNoise3DTex: THREE.DataTexture | null = null;

/**
 * Generates a 256×256 periodic dual-channel 3D noise lookup DataTexture (Spec 06 lookCells).
 * R channel = slice Z, G channel = slice Z+1 shifted by (37, 113) for seamless trilinear lookup.
 */
export function getProceduralNoise3DTexture(): THREE.DataTexture {
  if (cachedNoise3DTex) return cachedNoise3DTex;
  const size = 256;
  const base = new Uint8Array(size * size);
  let seed = 0x12345678;
  for (let i = 0; i < size * size; i++) {
    seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0;
    base[i] = (seed >>> 24) & 0xff;
  }

  const rgba = new Uint8Array(size * size * 4);
  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      const idx = y * size + x;
      const sx = (x + 37) & 255;
      const sy = (y + 113) & 255;
      const r = base[idx];
      const g = base[sy * size + sx];
      rgba[idx * 4] = r;
      rgba[idx * 4 + 1] = g;
      rgba[idx * 4 + 2] = (r + g) >> 1;
      rgba[idx * 4 + 3] = 255;
    }
  }

  const tex = new THREE.DataTexture(rgba, size, size, THREE.RGBAFormat);
  tex.wrapS = THREE.RepeatWrapping;
  tex.wrapT = THREE.RepeatWrapping;
  tex.magFilter = THREE.LinearFilter;
  tex.minFilter = THREE.LinearFilter;
  tex.needsUpdate = true;
  cachedNoise3DTex = tex;
  return tex;
}

let cachedStressLut: THREE.DataTexture | null = null;

/**
 * 256×1 perceptual engineering stress colormap LUT (Blue -> Cyan -> Green -> Yellow -> Orange -> Red)
 */
export function getStressColormapTexture(): THREE.DataTexture {
  if (cachedStressLut) return cachedStressLut;
  const width = 256;
  const data = new Uint8Array(width * 4);
  const stops: Array<[number, [number, number, number]]> = [
    [0.0, [34, 94, 214]],
    [0.22, [34, 184, 214]],
    [0.45, [48, 196, 114]],
    [0.68, [242, 206, 48]],
    [0.85, [242, 118, 38]],
    [1.0, [218, 36, 44]],
  ];

  for (let i = 0; i < width; i++) {
    const t = i / (width - 1);
    let s0 = stops[0];
    let s1 = stops[stops.length - 1];
    for (let k = 0; k < stops.length - 1; k++) {
      if (t >= stops[k][0] && t <= stops[k + 1][0]) {
        s0 = stops[k];
        s1 = stops[k + 1];
        break;
      }
    }
    const localT = s1[0] > s0[0] ? (t - s0[0]) / (s1[0] - s0[0]) : 0;
    data[i * 4] = Math.round(s0[1][0] + (s1[1][0] - s0[1][0]) * localT);
    data[i * 4 + 1] = Math.round(s0[1][1] + (s1[1][1] - s0[1][1]) * localT);
    data[i * 4 + 2] = Math.round(s0[1][2] + (s1[1][2] - s0[1][2]) * localT);
    data[i * 4 + 3] = 255;
  }

  const tex = new THREE.DataTexture(data, width, 1, THREE.RGBAFormat);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.magFilter = THREE.LinearFilter;
  tex.minFilter = THREE.LinearFilter;
  tex.needsUpdate = true;
  cachedStressLut = tex;
  return tex;
}

export interface TactileMaterialOptions {
  colorHex: string;
  materialKind: MaterialKind;
  enableFdmLayers: boolean;
  layerHeightMm?: number;
  xray?: boolean;
  selected?: boolean;
  hovered?: boolean;
  clippingPlanes?: THREE.Plane[];
  studioMode?: boolean;
  /** Subtle per-part polygonOffset depth bias to eliminate any residual micro Z-fighting on mating parts */
  secondaryOffsetIndex?: number;
}

/**
 * Creates a MeshPhysicalMaterial injected with:
 * 1) Toksvig normal-derivative chamfer specular AA (smooth bevel highlights, zero shimmer)
 * 2) 0.2 mm FDM layer-line procedural GLSL (fwidth-antialiased ridges + 3D noise grain)
 * 3) Polygon offset to keep crisp CAD edge polylines Z-fighting free
 */
export function createTactileCadMaterial(opts: TactileMaterialOptions): THREE.MeshPhysicalMaterial {
  const preset = MATERIAL_PRESETS[opts.materialKind] ?? MATERIAL_PRESETS.pla;
  const baseColor = new THREE.Color(opts.colorHex);
  if (opts.selected) {
    baseColor.lerp(new THREE.Color("#257de0"), 0.22);
  } else if (opts.hovered) {
    baseColor.lerp(new THREE.Color("#ffffff"), 0.12);
  }

  const isXray = Boolean(opts.xray);
  const subOff = opts.secondaryOffsetIndex ? (opts.secondaryOffsetIndex % 5) : 0;
  const mat = new THREE.MeshPhysicalMaterial({
    color: baseColor,
    roughness: opts.studioMode === false ? 0.58 : preset.roughness,
    metalness: opts.studioMode === false ? preset.metalness * 0.6 : preset.metalness,
    clearcoat: opts.studioMode === false ? 0 : preset.clearcoat,
    clearcoatRoughness: preset.clearcoatRoughness,
    envMapIntensity: opts.studioMode === false ? 0.55 : 1.15,
    side: THREE.DoubleSide,
    polygonOffset: true,
    polygonOffsetFactor: 1.0 + subOff * 0.25,
    polygonOffsetUnits: 2.0 + subOff * 0.5,
    transparent: isXray || Boolean(preset.transparent),
    opacity: isXray ? 0.08 : (preset.opacity ?? 1.0),
    depthWrite: !isXray && !preset.transparent,
    clippingPlanes: opts.clippingPlanes ?? [],
    clipShadows: true,
    dithering: true,
  });

  const noiseTex = getProceduralNoise3DTexture();
  const isFdmEligible =
    opts.enableFdmLayers &&
    !isXray &&
    (opts.materialKind === "pla" || opts.materialKind === "petg" || opts.materialKind === "matte");

  mat.onBeforeCompile = (shader) => {
    shader.uniforms.uLayerMm = { value: opts.layerHeightMm ?? 0.2 };
    shader.uniforms.uEnableFdm = { value: isFdmEligible ? 1.0 : 0.0 };
    shader.uniforms.uNoiseCells = { value: noiseTex };

    shader.vertexShader = shader.vertexShader
      .replace("#include <common>", "#include <common>\nvarying vec3 vWorldMm;")
      .replace(
        "#include <worldpos_vertex>",
        `#include <worldpos_vertex>
        vWorldMm = (modelMatrix * vec4(transformed, 1.0)).xyz;`,
      );

    shader.fragmentShader = shader.fragmentShader
      .replace(
        "#include <common>",
        `#include <common>
        uniform float uLayerMm;
        uniform float uEnableFdm;
        uniform sampler2D uNoiseCells;
        varying vec3 vWorldMm;
        float o3dSampleNoise3D(vec3 p) {
          vec3 i = mod(floor(p), 256.0);
          vec3 f = smoothstep(0.0, 1.0, fract(p));
          vec2 uv = (mod(i.xy + i.z * vec2(37.0, 113.0), 256.0) + 0.5 + f.xy) / 256.0;
          vec2 g = texture2D(uNoiseCells, uv).rg;
          return mix(g.r, g.g, f.z) - 0.5;
        }`,
      )
      .replace(
        "#include <roughnessmap_fragment>",
        `#include <roughnessmap_fragment>
        // Toksvig normal-derivative specular AA for crisp bevels without aliasing shimmer (Spec 06 2.1(3))
        float o3dNormalGrad = length(fwidth(vNormal));
        roughnessFactor = clamp(length(vec2(max(roughnessFactor, 0.06), 0.8 * o3dNormalGrad)), 0.0, 1.0);`,
      )
      .replace(
        "#include <aomap_fragment>",
        `#include <aomap_fragment>
        // Colored multi-bounce crevice AO: deep grooves tint toward the part's own warm second bounce
        // instead of collapsing into dead grey (Spec 06 2.1(3)).
        {
          float o3dCrevice = clamp(1.0 - 0.9 * length(fwidth(vNormal)), 0.0, 1.0);
          vec3 o3dBase = min(diffuseColor.rgb, vec3(1.0));
          vec3 o3dBounce = mix(0.14 + o3dBase * vec3(0.6, 0.58, 0.54), vec3(1.0), o3dCrevice);
          reflectedLight.indirectDiffuse *= o3dBounce;
        }`,
      )
      .replace(
        "#include <color_fragment>",
        `#include <color_fragment>
        if (uEnableFdm > 0.5) {
          float layerIdx = vWorldMm.z / uLayerMm;
          float fw = fwidth(layerIdx);
          float sideWall = smoothstep(0.0, 0.02, fw);
          float ridge = 0.14 * cos(6.2831853 * layerIdx) * (1.0 - smoothstep(0.3, 0.65, fw));
          float jitter = 0.10 * o3dSampleNoise3D(vec3(0.02 * vWorldMm.xy, 0.25 * layerIdx))
                       * (1.0 - smoothstep(3.0, 7.0, fw));
          diffuseColor.rgb *= 1.0 + sideWall * (ridge + jitter);
        }`,
      );
  };

  mat.customProgramCacheKey = () =>
    `o3d-tactile-${opts.materialKind}-${isFdmEligible ? "fdm" : "smooth"}-${isXray ? "xray" : "solid"}-${opts.studioMode ? "studio" : "classic"}`;

  return mat;
}

/**
 * Installs a hue-preserving filmic S-curve CustomToneMapping patch (Spec 06 §2.1 & §2.2).
 */
let toneMappingInstalled = false;
export function installFilmicToneMapping(): void {
  if (toneMappingInstalled) return;
  toneMappingInstalled = true;
  THREE.ShaderChunk.tonemapping_pars_fragment = THREE.ShaderChunk.tonemapping_pars_fragment.replace(
    "vec3 CustomToneMapping( vec3 color ) { return color; }",
    `vec3 CustomToneMapping( vec3 color ) {
      color *= toneMappingExposure;

      // 1. Gentle hyperbolic shoulder above 0.76 with hue-preserving per-channel blend.
      float peak = max(color.r, max(color.g, color.b));
      vec3 mapped = color;
      if (peak >= 0.76) {
        float top = 1.0 - 0.0576 / max(peak - 0.52, 1e-3);
        vec3 scaled = color * (top / max(peak, 1e-5));
        // Soft desaturation toward white only in the deeply over-exposed range.
        float blown = smoothstep(0.76, 1.9, peak);
        mapped = mix(scaled, vec3(top), 0.42 * blown);
      } else if (peak > 0.6) {
        float shoulder = 0.6 + 0.4 * (1.0 - exp((0.6 - peak) / 0.42));
        mapped = color * (shoulder / max(peak, 1e-5));
      }

      // 2. Light shadow compression (toe) so deep crevices stay rich instead of washing out to grey.
      float low = min(mapped.r, min(mapped.g, mapped.b));
      if (low < 0.08) {
        mapped -= (0.08 - low) * 0.22 * (1.0 - low / 0.08);
      }

      // 3. Hue-preserving micro-contrast lift (keeps brushed metal & chamfer bands reading crisply).
      float lum = dot(mapped, vec3(0.2126, 0.7152, 0.0722));
      float boosted = 0.36 + 0.68 * lum / (lum + 0.06);
      mapped *= mix(1.0, clamp(boosted, 0.72, 1.22), 0.35);

      return clamp(mapped, 0.0, 1.0);
    }`,
  );
}
