"use client";

// Spec 06 §2.2 & §4.1 — Pass 5 Photorealistic Try it Desk-Room Stage:
// - Frame-0 1024px rich procedural oak-wood grain + normal CanvasTextures upgraded seamlessly to
//   CC0 1.0 ambientCG Wood049 & Plaster001 PBR textures (with explicit material.needsUpdate!)
// - Creamy PCFSoftShadowMap 2048x2048 directional sunlight at 23° elevation + cool sky fill + oak bounce
// - Full-desk diagonal feathered window-mullion sunlight gobo sweep (daylight & winter Teal-and-Gold)
// - Analytical room-corner AO along back-wall/desk junction & under window sill
// - Warm-charcoal radial Gaussian contact shadow decals (#120c06, opacity 0.48, z = +0.18 mm)
// - High-craft props + snowy evergreen window backdrop, Nordic sill houses, 22 bokeh lights, rising mug steam

import { useEffect, useMemo, useRef, useState } from "react";
import * as THREE from "three";
import { useFrame } from "@react-three/fiber";
import { getPropAssetResolver } from "@/lib/assets/PropAssetResolver";

/** Synthesizes a rich 1024x1024 photographic-grade warm oak wood grain CanvasTexture on frame 0 */
function createProceduralOakFallbackTextures(): {
  color: THREE.CanvasTexture;
  roughness: THREE.CanvasTexture;
} | null {
  if (typeof document === "undefined") return null;

  const size = 1024;
  const colCanvas = document.createElement("canvas");
  colCanvas.width = size;
  colCanvas.height = size;
  const ctx = colCanvas.getContext("2d");

  const roughCanvas = document.createElement("canvas");
  roughCanvas.width = size;
  roughCanvas.height = size;
  const rctx = roughCanvas.getContext("2d");

  if (!ctx || !rctx) return null;

  // 6 horizontal butcher-block / oak plank staves across texture height
  const plankCount = 6;
  const plankH = size / plankCount;

  // Deterministic pseudo-random helper
  let seed = 4219;
  const rand = () => {
    seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0;
    return seed / 0xffffffff;
  };

  for (let p = 0; p < plankCount; p++) {
    const y0 = p * plankH;
    const toneShift = (rand() - 0.5) * 20;
    const rBase = Math.round(184 + toneShift);
    const gBase = Math.round(140 + toneShift * 0.85);
    const bBase = Math.round(95 + toneShift * 0.65);

    ctx.fillStyle = `rgb(${rBase},${gBase},${bBase})`;
    ctx.fillRect(0, y0, size, plankH);

    rctx.fillStyle = `rgb(${Math.round(135 + (rand() - 0.5) * 18)},135,135)`;
    rctx.fillRect(0, y0, size, plankH);

    // Subtle organic cathedral wood-grain waves along X
    const waveFreq = 0.004 + rand() * 0.004;
    const wavePhase = rand() * Math.PI * 2;
    const knotX = rand() * size;
    const knotY = y0 + plankH * (0.25 + rand() * 0.5);

    for (let i = 0; i < 68; i++) {
      const ly = y0 + (i / 68) * plankH;
      const dark = i % 3 === 0 ? 0.14 : 0.06;
      ctx.strokeStyle =
        i % 5 === 0
          ? `rgba(235, 200, 152, ${0.09 + rand() * 0.06})`
          : `rgba(82, 50, 24, ${dark + rand() * 0.08})`;
      ctx.lineWidth = 1.1 + rand() * 1.9;
      ctx.beginPath();
      for (let x = 0; x <= size; x += 24) {
        const dx = x - knotX;
        const dy = ly - knotY;
        const knotPull = Math.exp(-(dx * dx) / 18000 - (dy * dy) / 1400) * (dy > 0 ? 11 : -11);
        const yOff =
          Math.sin(x * waveFreq + wavePhase + i * 0.16) * 5.2 +
          Math.sin(x * waveFreq * 2.7 + i * 0.31) * 2.1 +
          knotPull;
        if (x === 0) ctx.moveTo(x, ly + yOff);
        else ctx.lineTo(x, ly + yOff);
      }
      ctx.stroke();

      // Matching subtle roughness streaks along grain
      rctx.strokeStyle = `rgba(180,180,180,0.08)`;
      rctx.lineWidth = 1.4;
      rctx.beginPath();
      rctx.moveTo(0, ly);
      rctx.lineTo(size, ly + Math.sin(i * 0.5) * 3);
      rctx.stroke();
    }

    // Fine oak pores (short dark dashes)
    ctx.fillStyle = "rgba(70, 42, 18, 0.16)";
    for (let k = 0; k < 220; k++) {
      const px = rand() * size;
      const py = y0 + rand() * plankH;
      ctx.fillRect(px, py, 6 + rand() * 16, 1.2);
    }

    // Subtle plank join bevel line
    ctx.fillStyle = "rgba(62, 38, 18, 0.32)";
    ctx.fillRect(0, y0, size, 2);
    ctx.fillStyle = "rgba(238, 210, 174, 0.18)";
    ctx.fillRect(0, y0 + 2, size, 1.5);
  }

  const color = new THREE.CanvasTexture(colCanvas);
  color.colorSpace = THREE.SRGBColorSpace;
  color.wrapS = THREE.RepeatWrapping;
  color.wrapT = THREE.RepeatWrapping;
  color.repeat.set(2.4, 1.3);
  color.anisotropy = 8;
  color.needsUpdate = true;

  const roughness = new THREE.CanvasTexture(roughCanvas);
  roughness.wrapS = THREE.RepeatWrapping;
  roughness.wrapT = THREE.RepeatWrapping;
  roughness.repeat.set(2.4, 1.3);
  roughness.anisotropy = 4;
  roughness.needsUpdate = true;

  return { color, roughness };
}

/**
 * Loads CC0 1.0 ambientCG oak & plaster PBR maps and explicitly sets material.needsUpdate = true,
 * while guaranteeing rich procedural oak grain on frame 0 so the desk is NEVER flat beige.
 */
function useOakAndPlasterMaterials(winterLighting: boolean) {
  const oakMatRef = useRef<THREE.MeshStandardMaterial>(null);
  const plasterMatRef = useRef<THREE.MeshStandardMaterial>(null);

  const fallbackOak = useMemo(() => createProceduralOakFallbackTextures(), []);

  useEffect(() => {
    const loader = new THREE.TextureLoader();
    let mounted = true;

    const loadTex = (url: string, rx: number, ry: number, isColor: boolean) =>
      new Promise<THREE.Texture | undefined>((resolve) => {
        loader.load(
          url,
          (t) => {
            t.wrapS = THREE.RepeatWrapping;
            t.wrapT = THREE.RepeatWrapping;
            t.repeat.set(rx, ry);
            if (isColor) t.colorSpace = THREE.SRGBColorSpace;
            t.anisotropy = 8;
            t.needsUpdate = true;
            resolve(t);
          },
          undefined,
          () => resolve(undefined),
        );
      });

    void Promise.all([
      loadTex("/assets/surfaces/oak/color.jpg", 2.4, 1.3, true),
      loadTex("/assets/surfaces/oak/normal.jpg", 2.4, 1.3, false),
      loadTex("/assets/surfaces/oak/roughness.jpg", 2.4, 1.3, false),
      loadTex("/assets/surfaces/plaster/color.jpg", 3.2, 2.0, true),
      loadTex("/assets/surfaces/plaster/normal.jpg", 3.2, 2.0, false),
      loadTex("/assets/surfaces/plaster/roughness.jpg", 3.2, 2.0, false),
    ]).then(([oakColor, oakNormal, oakRough, plasterColor, plasterNormal, plasterRough]) => {
      if (!mounted) return;
      if (oakMatRef.current) {
        if (oakColor) oakMatRef.current.map = oakColor;
        if (oakNormal) {
          oakMatRef.current.normalMap = oakNormal;
          oakMatRef.current.normalScale.set(0.85, 0.85);
        }
        if (oakRough) oakMatRef.current.roughnessMap = oakRough;
        oakMatRef.current.needsUpdate = true;
      }
      if (plasterMatRef.current) {
        if (plasterColor) plasterMatRef.current.map = plasterColor;
        if (plasterNormal) {
          plasterMatRef.current.normalMap = plasterNormal;
          plasterMatRef.current.normalScale.set(0.35, 0.35);
        }
        if (plasterRough) plasterMatRef.current.roughnessMap = plasterRough;
        plasterMatRef.current.needsUpdate = true;
      }
    });

    return () => {
      mounted = false;
    };
  }, []);

  useEffect(() => {
    if (oakMatRef.current) {
      oakMatRef.current.color.set(winterLighting ? "#e8d6c2" : "#f7ede0");
    }
    if (plasterMatRef.current) {
      plasterMatRef.current.color.set(winterLighting ? "#becbd3" : "#dce2da");
    }
  }, [winterLighting]);

  // Release the procedural fallback atlases when the Try it stage unmounts.
  useEffect(
    () => () => {
      fallbackOak?.color.dispose();
      fallbackOak?.roughness.dispose();
    },
    [fallbackOak],
  );

  return { oakMatRef, plasterMatRef, fallbackOak };
}

/** Interior volume of the Try it room in mm (Z-up, desk surface at Z = 0). */
export const ROOM_BOUNDS = {
  xMin: -1500,
  xMax: 1500,
  yMin: -1500,
  yMax: 392,
  zMin: -345,
  zMax: 1800,
} as const;

/**
 * Injects analytical 6-wall room-corner ambient occlusion into a standard material.
 *
 * Instead of a screen-space AO pass, the shader measures each fragment's distance to the
 * nearest of the room's six bounding planes and applies a dual-scale exponential darkening
 * with a cool/warm hue shift — the trick that makes procedural interiors read as a real
 * room instead of floating planes (Spec 06 §2.2(4)).
 */
function applyRoomCornerAO(material: THREE.Material | null): void {
  if (!material || material.userData.o3dRoomAO) return;
  material.userData.o3dRoomAO = true;
  const prev = material.onBeforeCompile?.bind(material);

  material.onBeforeCompile = (shader, renderer) => {
    prev?.(shader, renderer);
    shader.uniforms.uRoomMin = {
      value: new THREE.Vector3(ROOM_BOUNDS.xMin, ROOM_BOUNDS.yMin, ROOM_BOUNDS.zMin),
    };
    shader.uniforms.uRoomMax = {
      value: new THREE.Vector3(ROOM_BOUNDS.xMax, ROOM_BOUNDS.yMax, ROOM_BOUNDS.zMax),
    };

    shader.vertexShader = shader.vertexShader
      .replace("#include <common>", "#include <common>\nvarying vec3 vRoomPos;")
      .replace(
        "#include <worldpos_vertex>",
        `#include <worldpos_vertex>
        vRoomPos = (modelMatrix * vec4(transformed, 1.0)).xyz;`,
      );

    shader.fragmentShader = shader.fragmentShader
      .replace(
        "#include <common>",
        `#include <common>
        uniform vec3 uRoomMin;
        uniform vec3 uRoomMax;
        varying vec3 vRoomPos;`,
      )
      .replace(
        "#include <aomap_fragment>",
        `#include <aomap_fragment>
        {
          vec3 dLow = vRoomPos - uRoomMin;
          vec3 dHigh = uRoomMax - vRoomPos;
          float gap = max(0.0, min(min(min(dLow.x, dLow.y), min(dHigh.x, dHigh.y)), min(dLow.z, dHigh.z)));
          float roomH = max(1.0, uRoomMax.z - uRoomMin.z);
          // Dual-scale corner falloff: broad room-scale vignette + tight 70 mm crease.
          float shade = 1.0 - 0.20 * exp(-gap / (0.2 * roomH)) - 0.14 * exp(-gap / 70.0);
          vec3 tinted = pow(vec3(clamp(shade, 0.0, 1.0)), vec3(0.9, 1.0, 1.15));
          reflectedLight.indirectDiffuse *= tinted;
          // Soft interior bounce lifts the shaded side of vertical surfaces back up.
          reflectedLight.indirectDiffuse *= 1.0 + vec3(0.40, 0.43, 0.46) * (1.0 - clamp(shade, 0.0, 1.0));
        }`,
      );
  };
  material.needsUpdate = true;
}

function ResolvedProp({
  id,
  targetSizeMm,
  position,
  rotation = [0, 0, 0],
  tintColor,
  winterMode,
  contactShadow,
}: {
  id: string;
  targetSizeMm: [number, number, number];
  position: [number, number, number];
  rotation?: [number, number, number];
  tintColor?: string;
  winterMode?: boolean;
  contactShadow?: { rx: number; ry: number; opacity: number };
}) {
  const [group, setGroup] = useState<THREE.Group | null>(null);

  useEffect(() => {
    let alive = true;
    void getPropAssetResolver()
      .resolve({ id, targetSizeMm, tintColor, winterMode, contactShadow })
      .then((res) => {
        if (alive) setGroup(res);
      });
    return () => {
      alive = false;
    };
  }, [id, targetSizeMm[0], targetSizeMm[1], targetSizeMm[2], tintColor, winterMode]); // eslint-disable-line react-hooks/exhaustive-deps

  if (!group) return null;
  return <primitive object={group} position={position} rotation={rotation} />;
}

/** Softly Blurred Snowy Evergreen Window Backdrop (Daylight & Winter) */
function WindowSkyAndTreesBackdrop({ winterLighting }: { winterLighting: boolean }) {
  const skyTex = useMemo(() => {
    if (typeof document === "undefined") return null;
    const c = document.createElement("canvas");
    c.width = 512;
    c.height = 384;
    const ctx = c.getContext("2d");
    if (!ctx) return null;

    // Soft sky gradient
    const g = ctx.createLinearGradient(0, 0, 0, 384);
    if (winterLighting) {
      g.addColorStop(0, "#8eb8e0");
      g.addColorStop(0.55, "#c9e0f4");
      g.addColorStop(1, "#eaf2f8");
    } else {
      g.addColorStop(0, "#b8d7f2");
      g.addColorStop(0.58, "#e3f0fb");
      g.addColorStop(1, "#f7f3eb");
    }
    ctx.fillStyle = g;
    ctx.fillRect(0, 0, 512, 384);

    // Distant softly blurred hills
    ctx.fillStyle = winterLighting ? "rgba(182, 206, 224, 0.75)" : "rgba(184, 205, 190, 0.55)";
    ctx.beginPath();
    ctx.moveTo(0, 384);
    ctx.lineTo(0, 290);
    ctx.quadraticCurveTo(140, 240, 280, 278);
    ctx.quadraticCurveTo(410, 308, 512, 255);
    ctx.lineTo(512, 384);
    ctx.fill();

    // Soft evergreen silhouettes (more wintry blue-pine in Winter mode)
    const trees = [46, 98, 148, 212, 342, 396, 456];
    for (let i = 0; i < trees.length; i++) {
      const tx = trees[i];
      const th = 72 + (i % 3) * 28;
      const baseY = 338 + (i % 2) * 14;
      ctx.fillStyle = winterLighting ? "rgba(56, 86, 102, 0.52)" : "rgba(76, 118, 86, 0.44)";
      for (let tier = 0; tier < 3; tier++) {
        const w = 24 + tier * 10;
        const ty = baseY - th + tier * 20;
        ctx.beginPath();
        ctx.moveTo(tx, ty);
        ctx.lineTo(tx - w, ty + 34);
        ctx.lineTo(tx + w, ty + 34);
        ctx.closePath();
        ctx.fill();
      }
      if (winterLighting) {
        // Soft snow cap highlights on evergreen branches
        ctx.fillStyle = "rgba(248, 252, 255, 0.65)";
        ctx.beginPath();
        ctx.moveTo(tx, baseY - th);
        ctx.lineTo(tx - 15, baseY - th + 16);
        ctx.lineTo(tx + 15, baseY - th + 16);
        ctx.closePath();
        ctx.fill();
      }
    }

    // Soft bright sun bloom in upper right
    const sun = ctx.createRadialGradient(410, 74, 8, 410, 74, 155);
    sun.addColorStop(0, winterLighting ? "rgba(255, 240, 206, 0.92)" : "rgba(255, 252, 240, 0.95)");
    sun.addColorStop(1, "rgba(255, 245, 220, 0)");
    ctx.fillStyle = sun;
    ctx.fillRect(0, 0, 512, 384);

    const tex = new THREE.CanvasTexture(c);
    tex.colorSpace = THREE.SRGBColorSpace;
    tex.needsUpdate = true;
    return tex;
  }, [winterLighting]);
  useEffect(() => () => skyTex?.dispose(), [skyTex]);

  return (
    <mesh position={[0, 6, 0]} rotation={[Math.PI * 0.5, 0, 0]}>
      <planeGeometry args={[464, 314]} />
      <meshBasicMaterial map={skyTex} color="#ffffff" />
    </mesh>
  );
}

/** Winter Window Sill Ambiance: 22 warm golden bokeh fairy lights, miniature wooden houses, falling snow */
function WinterWindowAtmosphere({ active }: { active: boolean }) {
  const snowRef = useRef<THREE.InstancedMesh>(null);
  const bulbsRef = useRef<THREE.Group>(null);
  const dummy = useMemo(() => new THREE.Object3D(), []);

  const flakes = useMemo(
    () =>
      Array.from({ length: 72 }, (_, i) => ({
        x: ((i * 73) % 450) - 225,
        z0: ((i * 59) % 310) + 65,
        speed: 14 + (i % 5) * 6,
        phase: i * 1.3,
      })),
    [],
  );

  useFrame((state) => {
    if (!active) return;
    const t = state.clock.elapsedTime;
    if (snowRef.current) {
      for (let i = 0; i < flakes.length; i++) {
        const f = flakes[i];
        const z = (((f.z0 - t * f.speed) % 310) + 310) % 310 + 68;
        const x = f.x + Math.sin(t * 1.3 + f.phase) * 14;
        dummy.position.set(x, 386, z);
        dummy.scale.setScalar(2.4);
        dummy.updateMatrix();
        snowRef.current.setMatrixAt(i, dummy.matrix);
      }
      snowRef.current.instanceMatrix.needsUpdate = true;
    }
    if (bulbsRef.current) {
      bulbsRef.current.children.forEach((child, idx) => {
        const s = 0.88 + 0.22 * Math.sin(t * 2.4 + idx * 0.9);
        child.scale.setScalar(s);
      });
    }
  });

  if (!active) return null;

  const miniHouses = [
    { x: -165, w: 30, d: 22, h: 34, roof: "#a84632", body: "#d9bc92" },
    { x: -124, w: 24, d: 20, h: 46, roof: "#455d6e", body: "#e8dfd0" },
    { x: 118, w: 28, d: 22, h: 38, roof: "#5b776b", body: "#e3caa4" },
    { x: 158, w: 26, d: 20, h: 30, roof: "#a84632", body: "#efe7da" },
  ];

  return (
    <group>
      {/* 22 Warm Golden Glowing Bokeh Fairy Lights strung across window */}
      <group ref={bulbsRef}>
        {Array.from({ length: 22 }).map((_, i) => {
          const frac = i / 21;
          const x = -228 + frac * 456;
          const sag = Math.sin(frac * Math.PI) * 38;
          // Drape the string across the upper third of the glazing (world Z 75..385), not
          // flush with the head jamb, so the bokeh stays inside the hero framing.
          const sag2 = sag;
          return (
            <group key={i} position={[x, 368, 332 - sag2]}>
              <mesh>
                <sphereGeometry args={[3.4, 10, 10]} />
                <meshBasicMaterial color="#ffe8ad" />
              </mesh>
              <mesh>
                <sphereGeometry args={[8.5, 10, 10]} />
                <meshBasicMaterial color="#ffbe55" transparent opacity={0.3} depthWrite={false} />
              </mesh>
            </group>
          );
        })}
      </group>

      {/* Miniature Glowing-Window Nordic Wooden Houses on Window Sill */}
      {miniHouses.map((mh, i) => (
        <group key={i} position={[mh.x, 368, 78]}>
          <mesh position={[0, 0, mh.h * 0.5]}>
            <boxGeometry args={[mh.w, mh.d, mh.h]} />
            <meshStandardMaterial color={mh.body} roughness={0.62} />
          </mesh>
          <mesh position={[0, 0, mh.h + mh.w * 0.34]} rotation={[Math.PI * 0.5, Math.PI * 0.25, 0]}>
            <cylinderGeometry args={[0.5, mh.w * 0.72, mh.w * 0.68, 4]} />
            <meshStandardMaterial color={mh.roof} roughness={0.55} />
          </mesh>
          <mesh position={[0, -mh.d * 0.5 - 0.3, mh.h * 0.48]} rotation={[Math.PI * 0.5, 0, 0]}>
            <planeGeometry args={[mh.w * 0.34, mh.h * 0.28]} />
            <meshBasicMaterial color="#ffd578" />
          </mesh>
        </group>
      ))}

      {/* Falling Snow Particles outside the glass */}
      <instancedMesh ref={snowRef} args={[undefined, undefined, flakes.length]}>
        <sphereGeometry args={[1, 6, 6]} />
        <meshBasicMaterial color="#ffffff" transparent opacity={0.88} />
      </instancedMesh>
    </group>
  );
}

/**
 * Full-Desk Diagonal Window-Mullion Sunlight Gobo Sweep + Analytical Room-Corner AO Overlay.
 * Sweeps cleanly across the ENTIRE oak desk, books, phone stand, and mug with soft-feathered
 * warm golden sunlit panes (#ffe2b4) contrasted against cool ambient shade + rear wall junction AO.
 */
function DeskSunGoboAndCornerAO({ winterLighting }: { winterLighting: boolean }) {
  const goboMat = useMemo(
    () =>
      new THREE.ShaderMaterial({
        transparent: true,
        depthWrite: false,
        uniforms: {
          uWinter: { value: winterLighting ? 1.0 : 0.0 },
        },
        vertexShader: /* glsl */ `
          varying vec2 vWorldXY;
          void main() {
            vec4 wp = modelMatrix * vec4(position, 1.0);
            vWorldXY = wp.xy;
            gl_Position = projectionMatrix * viewMatrix * wp;
          }
        `,
        fragmentShader: /* glsl */ `
          precision highp float;
          uniform float uWinter;
          varying vec2 vWorldXY;

          void main() {
            // Wide diagonal window projection sweeping across entire desk (-420..+420 X, -240..+260 Y)
            vec2 g = vec2(
              (vWorldXY.x + vWorldXY.y * 0.48 + 380.0) / 760.0,
              (vWorldXY.y - vWorldXY.x * 0.12 + 210.0) / 450.0
            );
            float softEdge = 0.14;
            float inWin = smoothstep(-softEdge, softEdge, g.x) * (1.0 - smoothstep(1.0 - softEdge, 1.0 + softEdge, g.x))
                        * smoothstep(-softEdge, softEdge, g.y) * (1.0 - smoothstep(1.0 - softEdge, 1.0 + softEdge, g.y));

            // Softly feathered 2x2 window mullion bars
            float mullionX = smoothstep(0.015, 0.085, abs(g.x - 0.50));
            float mullionY = smoothstep(0.015, 0.095, abs(g.y - 0.48));
            float sunMask = inWin * mullionX * mullionY;

            // Analytical room-corner AO darkening toward back plaster wall (y -> +350 mm)
            float wallAO = smoothstep(190.0, 355.0, vWorldXY.y) * 0.34;

            // Outside sun panes: subtle cool sky ambient tint; inside sun panes: warm golden sunlight
            vec3 shadeTint = mix(vec3(0.20, 0.27, 0.38), vec3(0.14, 0.24, 0.40), uWinter);
            vec3 sunTint = mix(vec3(1.0, 0.89, 0.71), vec3(1.0, 0.82, 0.56), uWinter);

            float shadeAlpha = (1.0 - sunMask) * mix(0.11, 0.18, uWinter) + wallAO;
            float sunAlpha = sunMask * mix(0.16, 0.22, uWinter);

            // Blend warm sun wash vs cool room shadow cleanly
            if (sunAlpha > shadeAlpha) {
              gl_FragColor = vec4(sunTint, sunAlpha);
            } else {
              gl_FragColor = vec4(shadeTint, clamp(shadeAlpha, 0.0, 0.46));
            }
          }
        `,
      }),
    [winterLighting],
  );

  // Analytical vertical wall-junction AO strip right above the desk on the back wall
  const wallAoMat = useMemo(
    () =>
      new THREE.ShaderMaterial({
        transparent: true,
        depthWrite: false,
        vertexShader: `varying vec2 vUv; void main(){ vUv = uv; gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0); }`,
        fragmentShader: `precision highp float; varying vec2 vUv; void main(){ float a = (1.0 - smoothstep(0.0, 1.0, vUv.y)) * 0.24; gl_FragColor = vec4(0.08, 0.09, 0.11, a); }`,
      }),
    [],
  );

  useEffect(() => () => goboMat.dispose(), [goboMat]);
  useEffect(() => () => wallAoMat.dispose(), [wallAoMat]);

  return (
    <group>
      <mesh position={[0, 10, 0.12]} material={goboMat} renderOrder={-155}>
        <planeGeometry args={[1410, 690]} />
      </mesh>
      <mesh position={[0, 388, 60]} rotation={[Math.PI * 0.5, 0, 0]} material={wallAoMat} renderOrder={-154}>
        <planeGeometry args={[1860, 120]} />
      </mesh>
    </group>
  );
}

export function DeskRoomStage({ winterLighting }: { winterLighting: boolean }) {
  const { oakMatRef, plasterMatRef, fallbackOak } = useOakAndPlasterMaterials(winterLighting);
  const floorMatRef = useRef<THREE.MeshStandardMaterial>(null);
  const sideWallMatRef = useRef<THREE.MeshStandardMaterial>(null);

  // Darker, wider-tiled variant of the procedural oak grain for the room floorboards,
  // so the floor never renders as a flat beige card even before the CC0 maps land.
  const floorTex = useMemo(() => {
    if (!fallbackOak) return null;
    const t = fallbackOak.color.clone();
    t.wrapS = THREE.RepeatWrapping;
    t.wrapT = THREE.RepeatWrapping;
    t.repeat.set(5.5, 5.5);
    t.colorSpace = THREE.SRGBColorSpace;
    t.needsUpdate = true;
    return t;
  }, [fallbackOak]);
  useEffect(() => () => floorTex?.dispose(), [floorTex]);

  // Install the analytical 6-wall room-corner AO on every large interior surface.
  useEffect(() => {
    applyRoomCornerAO(oakMatRef.current);
    applyRoomCornerAO(plasterMatRef.current);
    applyRoomCornerAO(floorMatRef.current);
    applyRoomCornerAO(sideWallMatRef.current);
  }, [oakMatRef, plasterMatRef]);

  return (
    <group>
      {/* Cool Sky Fill + Warm Oak Ground Bounce Hemisphere Light (Teal & Gold cinema contrast) */}
      <hemisphereLight
        args={[
          winterLighting ? "#aacdf5" : "#bfd6f0",
          "#b8946e",
          winterLighting ? 0.78 : 0.90,
        ]}
      />

      {/* Primary Sun Key Light at ~23° Elevation casting Creamy Long Diagonal PCFSoft Shadows */}
      <directionalLight
        position={[440, -210, 215]}
        intensity={winterLighting ? 2.35 : 2.05}
        color={winterLighting ? "#ffd28e" : "#ffe2b4"}
        castShadow
        shadow-mapSize={[2048, 2048]}
        shadow-radius={5}
        shadow-bias={-0.0004}
        shadow-normalBias={0.6}
        shadow-camera-near={60}
        shadow-camera-far={1350}
        shadow-camera-left={-460}
        shadow-camera-right={460}
        shadow-camera-top={420}
        shadow-camera-bottom={-420}
      />

      {/* Cool Window Rim / Fill Directional Light from Opposite Side */}
      <directionalLight
        position={[-260, -130, 190]}
        intensity={winterLighting ? 0.72 : 0.58}
        color={winterLighting ? "#9cc4f0" : "#d8e9fa"}
      />

      {/* Photographic Oak Wood Desk Slab (Frame-0 1024px Procedural Wood -> CC0 Wood049 PBR upgrade) */}
      <mesh position={[0, 10, -16]} receiveShadow>
        <boxGeometry args={[1420, 700, 32]} />
        <meshStandardMaterial
          ref={oakMatRef}
          color={winterLighting ? "#e8d6c2" : "#f7ede0"}
          map={fallbackOak?.color ?? null}
          roughnessMap={fallbackOak?.roughness ?? null}
          normalScale={new THREE.Vector2(0.85, 0.85)}
          roughness={0.54}
          metalness={0.0}
          envMapIntensity={0.95}
        />
      </mesh>
      <DeskSunGoboAndCornerAO winterLighting={winterLighting} />

      {/* Matte Dark Steel Desk Legs */}
      {[
        [-620, -260],
        [620, -260],
        [-620, 260],
        [620, 260],
      ].map(([lx, ly], i) => (
        <mesh key={i} position={[lx, ly, -180]}>
          <boxGeometry args={[28, 28, 320]} />
          <meshStandardMaterial color="#2a2d32" roughness={0.42} metalness={0.78} />
        </mesh>
      ))}

      {/* CC0 Oak Floorboards — grounds the whole room and feeds the warm bounce light */}
      <mesh position={[0, -400, ROOM_BOUNDS.zMin]} receiveShadow>
        <planeGeometry args={[3000, 3800]} />
        <meshStandardMaterial
          ref={floorMatRef}
          color={winterLighting ? "#8d7256" : "#9d8260"}
          map={floorTex}
          roughness={0.68}
          metalness={0.0}
          envMapIntensity={0.5}
        />
      </mesh>

      {/* Left & Right Plaster Side Walls (complete the analytical 6-wall corner AO volume) */}
      {[
        { x: ROOM_BOUNDS.xMin, ry: Math.PI * 0.5 },
        { x: ROOM_BOUNDS.xMax, ry: -Math.PI * 0.5 },
      ].map((w, i) => (
        <mesh
          key={i}
          position={[w.x, -400, 500]}
          rotation={[Math.PI * 0.5, w.ry, 0]}
          receiveShadow
        >
          <planeGeometry args={[3800, 2200]} />
          <meshStandardMaterial
            ref={i === 0 ? sideWallMatRef : undefined}
            color={winterLighting ? "#b8c5cd" : "#d6dcd4"}
            roughness={0.9}
            metalness={0.0}
            envMapIntensity={0.45}
            side={THREE.DoubleSide}
          />
        </mesh>
      ))}

      {/* Back Plaster Room Wall with CC0 Plaster001 PBR Maps */}
      <mesh position={[0, 390, 260]} rotation={[Math.PI * 0.5, 0, 0]} receiveShadow>
        <planeGeometry args={[1900, 1250]} />
        <meshStandardMaterial
          ref={plasterMatRef}
          color={winterLighting ? "#becbd3" : "#dce2da"}
          normalScale={new THREE.Vector2(0.35, 0.35)}
          roughness={0.88}
          envMapIntensity={0.55}
        />
      </mesh>

      {/* 95 mm Baseboard Trim (#e9e6df) */}
      <mesh position={[0, 386, -280]}>
        <boxGeometry args={[1900, 12, 95]} />
        <meshStandardMaterial color="#e9e6df" roughness={0.62} />
      </mesh>

      {/* Window Frame, Sill & Softly Blurred Snowy / Daylight Evergreen Backdrop */}
      <group position={[0, 382, 230]}>
        <WindowSkyAndTreesBackdrop winterLighting={winterLighting} />
        {/* Window Sill Shelf */}
        <mesh position={[0, -14, -158]} receiveShadow castShadow>
          <boxGeometry args={[510, 44, 14]} />
          <meshStandardMaterial color="#f2efe9" roughness={0.52} />
        </mesh>
        {[
          [0, 0, 155, 484, 18, 18],
          [0, 0, -155, 484, 18, 18],
          [-235, 0, 0, 18, 18, 328],
          [235, 0, 0, 18, 18, 328],
          [0, 0, 0, 10, 14, 310],
          [0, 0, 0, 460, 14, 10],
        ].map(([x, y, z, w, d, h], i) => (
          <mesh key={i} position={[x, y, z]}>
            <boxGeometry args={[w, d, h]} />
            <meshStandardMaterial color="#f2efe9" roughness={0.5} />
          </mesh>
        ))}
      </group>

      <WinterWindowAtmosphere active={winterLighting} />

      {/* Hot-Swappable CC0 / High-Craft Procedural Desk Props with Warm-Charcoal Gaussian Contact Shadows */}
      {/* 1. Stacked Hardcover Books (left-rear) */}
      <ResolvedProp
        id="book"
        targetSizeMm={[158, 224, 26]}
        position={[-225, 118, 0]}
        rotation={[0, 0, 0.14]}
        tintColor="#35506b"
        contactShadow={{ rx: 90, ry: 120, opacity: 0.48 }}
      />
      {/* The upper book, the ceramic mug and the toy car are DYNAMIC rigid bodies —
          TryItSandbox owns them so they can be grabbed, lifted and thrown. */}

      {/* 2. Ribbed Glowing Paper Table Lantern seated FLUSH on real oak ring pedestal */}
      <ResolvedProp
        id="paper_lantern"
        targetSizeMm={[118, 118, 182]}
        position={[232, 215, 0]}
        winterMode={winterLighting}
        contactShadow={{ rx: 62, ry: 62, opacity: 0.46 }}
      />

      {/* 3. Sculpted Potted Desk Plant with Arched Drooping Leaves (far right) */}
      <ResolvedProp
        id="desk_plant"
        targetSizeMm={[165, 165, 205]}
        position={[352, 128, 0]}
        winterMode={winterLighting}
        contactShadow={{ rx: 58, ry: 58, opacity: 0.48 }}
      />

      {/* 4. Articulated Brass & Sage Curved Bell-Shade Desk Lamp (left-rear) */}
      <ResolvedProp
        id="desk_lamp"
        targetSizeMm={[215, 155, 385]}
        position={[-385, 160, 0]}
        rotation={[0, 0, -0.42]}
        contactShadow={{ rx: 74, ry: 74, opacity: 0.48 }}
      />
    </group>
  );
}
