"use client";

// Main Single-Context WebGL2 3D Viewport (Spec 04 & Spec 06)
// Z-up CAD coordinate convention, StudioSoftboxIBL, Toksvig AA + 0.2mm FDM GLSL,
// 3-pass stencil +-45° hatched section cap, Crisp CAD edges, X-Ray, Explode, Measure snapping,
// Blueprint manual edit mode, Spatial pins, and 5 CAD navigation presets.

import React, { useEffect, useMemo, useRef, useState } from "react";
import * as THREE from "three";
import { Canvas, useFrame, useThree, type ThreeEvent } from "@react-three/fiber";
import { Html, OrbitControls, Line } from "@react-three/drei";
import type { ComponentRef } from "react";
type OrbitControlsImpl = ComponentRef<typeof OrbitControls>;
import { useWorkbenchStore, type CameraPresetView, type PinNote } from "@/stores/useWorkbenchStore";
import {
  getStressColormapTexture,
  installFilmicToneMapping,
} from "@/lib/assets/materials";
import { getTactileCadMaterial, disposeTactileMaterialCache } from "@/lib/assets/material-cache";
import { StudioSoftboxIBL } from "@/components/scenes/StudioSoftboxIBL";
import { AdaptiveQualityGovernor } from "./AdaptiveQualityGovernor";
import { SectionStencilCap } from "./SectionStencilCap";
import { CrispEdgesLayer } from "./CrispEdgesLayer";
import { MeasureOverlay, snapMeasureHit } from "./MeasureOverlay";
import { classifyPickedMeshFeature } from "@/lib/viewport/mesh-features";
import { composeCustomKinematics } from "@/lib/kernel/custom-kinematics";
import { AgentCursor3D, ViewportModeBanner } from "./AgentCursorOverlay";
import { PinAnnotatorOverlay } from "./PinAnnotatorOverlay";
import { SHOWCASE_ASSEMBLIES } from "@/lib/kernel/showcase-assemblies";
import { formatDeflectionMm, formatSafetyFactor, useNominalFea } from "@/lib/kernel/nominal-fea";
import type { PackedPartMesh, PartInstance } from "@/workers/protocol";

installFilmicToneMapping();

/** Adaptive CAD floor grid with soft warm-charcoal contact shadow & blueprint tint support */
function CadFloorGrid({
  visible,
  blueprint,
  overallBbox,
}: {
  visible: boolean;
  blueprint: boolean;
  overallBbox: [number, number, number, number, number, number];
}) {
  const floorZ = Math.min(0, overallBbox[2]) - 0.15;
  const cx = (overallBbox[0] + overallBbox[3]) * 0.5;
  const cy = (overallBbox[1] + overallBbox[4]) * 0.5;
  const rx = Math.max(55, (overallBbox[3] - overallBbox[0]) * 0.65);
  const ry = Math.max(55, (overallBbox[4] - overallBbox[1]) * 0.65);

  const gridMat = useMemo(() => {
    return new THREE.ShaderMaterial({
      transparent: true,
      depthWrite: false,
      uniforms: {
        uBlueprint: { value: blueprint ? 1.0 : 0.0 },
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
        uniform float uBlueprint;
        varying vec2 vWorldXY;

        float gridLine(vec2 coord, float spacing, float widthPx) {
          vec2 p = coord / spacing;
          vec2 g = abs(fract(p - 0.5) - 0.5) / max(fwidth(p), vec2(1e-4));
          float d = min(g.x, g.y);
          return 1.0 - smoothstep(widthPx - 0.6, widthPx + 0.6, d);
        }

        void main() {
          float dist = length(vWorldXY);
          float fade = 1.0 - smoothstep(140.0, 340.0, dist);
          if (fade <= 0.002) discard;

          float fine = gridLine(vWorldXY, 10.0, 0.85) * 0.45;
          float major = gridLine(vWorldXY, 50.0, 1.15);

          // X axis (soft coral #e88c7d) & Y axis (soft sage #7ab88f)
          float fwY = max(fwidth(vWorldXY.y), 0.15);
          float fwX = max(fwidth(vWorldXY.x), 0.15);
          float xAxis = 1.0 - smoothstep(fwY * 0.8, fwY * 1.6, abs(vWorldXY.y));
          float yAxis = 1.0 - smoothstep(fwX * 0.8, fwX * 1.6, abs(vWorldXY.x));

          vec3 baseGridColor = mix(vec3(0.08, 0.09, 0.11), vec3(0.145, 0.49, 0.88), uBlueprint);
          float gridAlpha = max(fine, major) * mix(0.14, 0.24, uBlueprint);

          vec3 col = baseGridColor;
          float alpha = gridAlpha;

          if (xAxis > 0.01) {
            col = mix(col, vec3(0.91, 0.55, 0.49), xAxis);
            alpha = max(alpha, xAxis * 0.65);
          }
          if (yAxis > 0.01) {
            col = mix(col, vec3(0.48, 0.72, 0.56), yAxis);
            alpha = max(alpha, yAxis * 0.65);
          }

          gl_FragColor = vec4(col, alpha * fade);
        }
      `,
    });
  }, [blueprint]);

  // Soft warm-charcoal radial contact shadow decal with R2 blue-noise dithering (Spec 06 §2.1(2))
  const contactShadowMat = useMemo(() => {
    return new THREE.ShaderMaterial({
      transparent: true,
      depthWrite: false,
      uniforms: {},
      vertexShader: /* glsl */ `
        varying vec2 vUv;
        void main() {
          vUv = uv * 2.0 - 1.0;
          gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
        }
      `,
      fragmentShader: /* glsl */ `
        precision highp float;
        varying vec2 vUv;
        void main() {
          float r2 = dot(vUv, vUv);
          float core = exp(-3.4 * r2);
          float soft = exp(-1.35 * r2) * 0.42;
          float dither = (fract(dot(gl_FragCoord.xy, vec2(0.754877, 0.56984))) - 0.5) / 255.0;
          float a = clamp((core * 0.22 + soft * 0.16) * (1.0 - smoothstep(0.65, 1.0, r2)) + dither, 0.0, 1.0);
          gl_FragColor = vec4(0.06, 0.05, 0.04, a);
        }
      `,
    });
  }, []);

  useEffect(() => () => gridMat.dispose(), [gridMat]);
  useEffect(() => () => contactShadowMat.dispose(), [contactShadowMat]);

  if (!visible) return null;

  return (
    <group>
      <mesh position={[0, 0, floorZ]} material={gridMat} renderOrder={-10}>
        <planeGeometry args={[760, 760]} />
      </mesh>
      <mesh position={[cx, cy, floorZ + 0.08]} material={contactShadowMat} renderOrder={-9}>
        <planeGeometry args={[rx * 2.6, ry * 2.6]} />
      </mesh>
    </group>
  );
}

/** Interactive Blueprint sketch layer when Edit by hand is active — commits real CSG geometry! */
function BlueprintSketchLayer() {
  const activeTool = useWorkbenchStore((s) => s.activeTool);
  const sketchTool = useWorkbenchStore((s) => s.sketchTool);
  const customSpec = useWorkbenchStore((s) => s.customSpec);
  const projectTitle = useWorkbenchStore((s) => s.projectTitle);
  const setCustomAssembly = useWorkbenchStore((s) => s.setCustomAssembly);
  const setActiveTool = useWorkbenchStore((s) => s.setActiveTool);
  const showToast = useWorkbenchStore((s) => s.showToast);

  type SketchItem =
    | { kind: "rect" | "circle" | "line"; a: [number, number]; b: [number, number] }
    | { kind: "freehand"; points: Array<[number, number]> };

  const [sketches, setSketches] = useState<SketchItem[]>([]);
  const [draftStart, setDraftStart] = useState<[number, number] | null>(null);
  const [freehandPts, setFreehandPts] = useState<Array<[number, number]>>([]);
  const [hoverPt, setHoverPt] = useState<[number, number] | null>(null);
  const [extrudeHeightMm, setExtrudeHeightMm] = useState<number>(12);

  if (activeTool !== "edit_by_hand") return null;

  const snap = (v: number) => Math.round(v / 2) * 2;

  const handlePlaneClick = (e: ThreeEvent<MouseEvent>) => {
    if (sketchTool === "select" || sketchTool === "measure") return;
    e.stopPropagation();
    const p: [number, number] = [snap(e.point.x), snap(e.point.y)];

    if (sketchTool === "freehand") {
      // Multi-vertex polygon sketch: click near first vertex (>=3 pts) to close polygon
      if (freehandPts.length >= 3 && Math.hypot(p[0] - freehandPts[0][0], p[1] - freehandPts[0][1]) <= 6) {
        setSketches((prev) => [...prev, { kind: "freehand", points: freehandPts }]);
        setFreehandPts([]);
        showToast(`Closed ${freehandPts.length}-point polygon profile — click Extrude or Cut to apply`);
      } else {
        setFreehandPts((prev) => [...prev, p]);
      }
      return;
    }

    if (!draftStart) {
      setDraftStart(p);
    } else {
      const kind = sketchTool === "circle" ? "circle" : sketchTool === "line" ? "line" : "rect";
      setSketches((prev) => [...prev, { kind, a: draftStart, b: p }]);
      setDraftStart(null);
      showToast(`Added ${kind} sketch (${Math.abs(p[0] - draftStart[0])}×${Math.abs(p[1] - draftStart[1])} mm)`);
    }
  };

  const applySketchesToGeometry = (operation: "add" | "subtract") => {
    if (sketches.length === 0) {
      showToast("Sketch a rectangle, circle, line, or closed polygon on the grid first.");
      return;
    }
    const h = Math.max(2, Math.min(200, extrudeHeightMm));
    const nowTag = Date.now().toString(36);
    const newPrims: import("@/workers/protocol").CustomPrimitiveSpec[] = [];

    sketches.forEach((s, idx) => {
      const id = `sketch-${nowTag}-${idx}`;
      if (s.kind === "rect") {
        const w = Math.max(2, Math.abs(s.b[0] - s.a[0]));
        const d = Math.max(2, Math.abs(s.b[1] - s.a[1]));
        const cx = (s.a[0] + s.b[0]) * 0.5;
        const cy = (s.a[1] + s.b[1]) * 0.5;
        newPrims.push({
          id,
          name: `${operation === "subtract" ? "Cutout" : "Extruded"} Box ${idx + 1}`,
          kind: "box",
          operation,
          position: [cx, cy, operation === "subtract" ? h * 0.5 - 0.5 : h * 0.5],
          size: [w, d, operation === "subtract" ? h + 1 : h],
          colorHex: operation === "subtract" ? "#c4694b" : "#4b79b5",
          material: "pla",
        });
      } else if (s.kind === "circle") {
        const r = Math.max(1.5, Math.hypot(s.b[0] - s.a[0], s.b[1] - s.a[1]));
        const dia = Number((r * 2).toFixed(1));
        newPrims.push({
          id,
          name: `${operation === "subtract" ? "Hole" : "Boss"} Ø${dia} mm`,
          kind: "cylinder",
          operation,
          position: [s.a[0], s.a[1], operation === "subtract" ? h * 0.5 - 0.5 : h * 0.5],
          size: [dia, dia, operation === "subtract" ? h + 1 : h],
          colorHex: operation === "subtract" ? "#c4694b" : "#4b79b5",
          material: "pla",
        });
      } else if (s.kind === "line") {
        const len = Math.max(2, Math.hypot(s.b[0] - s.a[0], s.b[1] - s.a[1]));
        const angleDeg = (Math.atan2(s.b[1] - s.a[1], s.b[0] - s.a[0]) * 180) / Math.PI;
        newPrims.push({
          id,
          name: `Wall Rib ${idx + 1}`,
          kind: "box",
          operation,
          position: [(s.a[0] + s.b[0]) * 0.5, (s.a[1] + s.b[1]) * 0.5, h * 0.5],
          size: [Number(len.toFixed(1)), 3.2, h],
          rotationDeg: [0, 0, Number(angleDeg.toFixed(1))],
          colorHex: "#4b79b5",
          material: "pla",
        });
      } else if (s.kind === "freehand" && s.points.length >= 3) {
        const cx = s.points.reduce((acc, pt) => acc + pt[0], 0) / s.points.length;
        const cy = s.points.reduce((acc, pt) => acc + pt[1], 0) / s.points.length;
        const localProfile = s.points.map(([x, y]) => [Number((x - cx).toFixed(2)), Number((y - cy).toFixed(2))] as [number, number]);
        let minX = Infinity, maxX = -Infinity, minY = Infinity, maxY = -Infinity;
        for (const [x, y] of localProfile) {
          if (x < minX) minX = x;
          if (x > maxX) maxX = x;
          if (y < minY) minY = y;
          if (y > maxY) maxY = y;
        }
        newPrims.push({
          id,
          name: `${operation === "subtract" ? "Polygon Cut" : "Polygon Extrude"} ${idx + 1}`,
          kind: "extrude_polygon",
          operation,
          position: [Number(cx.toFixed(2)), Number(cy.toFixed(2)), h * 0.5],
          size: [Math.max(2, maxX - minX), Math.max(2, maxY - minY), h],
          profile2d: localProfile,
          colorHex: "#4b79b5",
          material: "pla",
        });
      }
    });

    const baseSpec: import("@/workers/protocol").CustomAssemblySpec = customSpec
      ? {
          ...customSpec,
          primitives: [...customSpec.primitives, ...newPrims],
        }
      : {
          id: `sketched-${nowTag}`,
          title: projectTitle || "Sketched Part",
          description: "Parametric part created from 2D blueprint sketch",
          params: [{ key: "scale", label: "Overall Scale", value: 1, min: 0.5, max: 2, step: 0.05, unit: "ratio" }],
          primitives: newPrims,
        };

    setCustomAssembly(baseSpec, { preserveVersions: Boolean(customSpec) });
    setSketches([]);
    setDraftStart(null);
    setFreehandPts([]);
    setActiveTool("select");
    showToast(`${operation === "subtract" ? "Cut" : "Extruded"} ${newPrims.length} sketch profile(s) at ${h} mm`);
  };

  const renderShape = (s: SketchItem, key: string, dashed = false) => {
    const z = 0.6;
    if (s.kind === "freehand") {
      const pts: [number, number, number][] = [...s.points, s.points[0]].map(([x, y]) => [x, y, z]);
      return <Line key={key} points={pts} color="#257de0" lineWidth={2.2} dashed={dashed} />;
    }
    const { a, b } = s;
    if (s.kind === "line") {
      return <Line key={key} points={[[a[0], a[1], z], [b[0], b[1], z]]} color="#257de0" lineWidth={2.2} dashed={dashed} />;
    }
    if (s.kind === "circle") {
      const r = Math.max(2, Math.hypot(b[0] - a[0], b[1] - a[1]));
      const pts: [number, number, number][] = [];
      for (let i = 0; i <= 36; i++) {
        const t = (i / 36) * Math.PI * 2;
        pts.push([a[0] + Math.cos(t) * r, a[1] + Math.sin(t) * r, z]);
      }
      return <Line key={key} points={pts} color="#257de0" lineWidth={2.2} dashed={dashed} />;
    }
    const pts: [number, number, number][] = [
      [a[0], a[1], z],
      [b[0], a[1], z],
      [b[0], b[1], z],
      [a[0], b[1], z],
      [a[0], a[1], z],
    ];
    return <Line key={key} points={pts} color="#257de0" lineWidth={2.2} dashed={dashed} />;
  };

  return (
    <group>
      <mesh
        position={[0, 0, 0.2]}
        onClick={handlePlaneClick}
        onPointerMove={(e) => setHoverPt([snap(e.point.x), snap(e.point.y)])}
        visible={false}
      >
        <planeGeometry args={[500, 500]} />
        <meshBasicMaterial transparent opacity={0} />
      </mesh>
      {sketches.map((s, idx) => renderShape(s, `sk-${idx}`))}
      {draftStart && hoverPt && sketchTool !== "freehand" &&
        renderShape(
          { kind: sketchTool === "circle" ? "circle" : sketchTool === "line" ? "line" : "rect", a: draftStart, b: hoverPt },
          "sk-draft",
          true,
        )}
      {freehandPts.length > 0 && (
        <Line
          points={[
            ...freehandPts.map(([x, y]) => [x, y, 0.6] as [number, number, number]),
            ...(hoverPt ? [[hoverPt[0], hoverPt[1], 0.6] as [number, number, number]] : []),
          ]}
          color="#257de0"
          lineWidth={2.2}
          dashed
        />
      )}
      {sketches.length > 0 && (
        <Html position={[0, -90, 8]} center zIndexRange={[30, 0]}>
          <div className="flex items-center gap-1.5 rounded-full border border-[#257de0]/30 bg-white/95 px-2.5 py-1 text-[11.5px] shadow-lg backdrop-blur">
            <span className="font-medium text-[#0b0b0b]">{sketches.length} profile{sketches.length > 1 ? "s" : ""}</span>
            <label className="flex items-center gap-1 text-[#00000099]">
              H
              <input
                type="number"
                min={2}
                max={200}
                value={extrudeHeightMm}
                onChange={(e) => setExtrudeHeightMm(Number(e.target.value) || 12)}
                className="w-12 rounded border border-black/15 px-1 py-0.5 text-center font-mono-num text-[11px] text-[#0b0b0b]"
              />
              mm
            </label>
            <button
              type="button"
              onClick={() => applySketchesToGeometry("add")}
              className="rounded-full bg-[#257de0] px-2.5 py-0.5 font-medium text-white hover:bg-[#1e6bc4]"
            >
              Extrude
            </button>
            {customSpec && (
              <button
                type="button"
                onClick={() => applySketchesToGeometry("subtract")}
                className="rounded-full bg-[#c4694b] px-2.5 py-0.5 font-medium text-white hover:bg-[#aa5438]"
              >
                Cut
              </button>
            )}
            <button
              type="button"
              onClick={() => {
                setSketches([]);
                setDraftStart(null);
                setFreehandPts([]);
              }}
              className="rounded-full px-2 py-0.5 text-[#00000080] hover:bg-black/5"
            >
              Clear
            </button>
          </div>
        </Html>
      )}
    </group>
  );
}

/** Stress Test FEA Anisotropic Colormap Mesh for the target body */
function StressTestPartMesh({
  part,
  matrix,
  loadSpotMm,
  clampSpotMm,
  loadDir,
  loadScale,
  exaggeration,
  animate,
  safetyFactor,
  maxDeflectionMm,
  loadNewtons,
}: {
  part: PackedPartMesh;
  matrix: THREE.Matrix4;
  loadSpotMm: [number, number, number];
  clampSpotMm: [number, number, number];
  loadDir: [number, number, number];
  loadScale: number;
  exaggeration: number;
  animate: boolean;
  /** Same numbers the Stress Test panel shows, so the two can never disagree. */
  safetyFactor: number;
  maxDeflectionMm: number;
  loadNewtons: number;
}) {
  const matRef = useRef<THREE.ShaderMaterial>(null);
  const lut = useMemo(() => getStressColormapTexture(), []);

  const { geometry, peakWorld } = useMemo(() => {
    const g = new THREE.BufferGeometry();
    const pos = part.positions;
    const vCount = Math.floor(pos.length / 3);
    const stressAttr = new Float32Array(vCount);
    const moveAttr = new Float32Array(vCount * 3);

    const loadV = new THREE.Vector3(...loadSpotMm);
    const clampV = new THREE.Vector3(...clampSpotMm);
    const dirV = new THREE.Vector3(...loadDir).normalize();
    const span = Math.max(25, loadV.distanceTo(clampV));

    let maxS = -1;
    let peakPt = new THREE.Vector3(...loadSpotMm);
    const tmp = new THREE.Vector3();

    for (let i = 0; i < vCount; i++) {
      tmp.set(pos[i * 3], pos[i * 3 + 1], pos[i * 3 + 2]).applyMatrix4(matrix);
      const dClamp = tmp.distanceTo(clampV);
      const dLoad = tmp.distanceTo(loadV);

      // Cantilever bending + FDM Z-layer shear concentration near hinge/neck root & load fillet
      const lever = Math.max(0, 1 - dClamp / span);
      const rootNotch = Math.exp(-Math.pow((dClamp - span * 0.24) / (span * 0.19), 2)) * 0.92;
      const loadConc = Math.exp(-Math.pow(dLoad / (span * 0.22), 2)) * 0.48;
      // Anisotropic FDM penalty along Z layer transitions
      const zAniso = 1 + 0.16 * Math.abs(Math.sin(tmp.z * 0.08));
      const util = Math.min(1, (rootNotch + loadConc + 0.18 * lever) * zAniso);
      stressAttr[i] = util;

      if (util > maxS) {
        maxS = util;
        peakPt = tmp.clone();
      }

      // Cantilever cubic deflection profile away from clamp
      const normDist = Math.min(1.2, dClamp / span);
      const defl = 1.15 * normDist * normDist * (1.5 - 0.5 * Math.min(1, normDist));
      moveAttr[i * 3] = dirV.x * defl;
      moveAttr[i * 3 + 1] = dirV.y * defl;
      moveAttr[i * 3 + 2] = dirV.z * defl;
    }

    g.setAttribute("position", new THREE.BufferAttribute(part.positions, 3));
    g.setAttribute("normal", new THREE.BufferAttribute(part.normals, 3));
    g.setAttribute("aStress", new THREE.BufferAttribute(stressAttr, 1));
    g.setAttribute("aMove", new THREE.BufferAttribute(moveAttr, 3));
    g.setIndex(new THREE.BufferAttribute(part.indices, 1));

    return { geometry: g, peakWorld: peakPt };
  }, [part, matrix, loadSpotMm, clampSpotMm, loadDir]);

  useEffect(() => () => geometry.dispose(), [geometry]);

  // Map colormap utilization honestly to the actual computed safety factor:
  // SF >= 10 -> cool blue (~0.10), SF = 2 -> yellow (~0.50), SF <= 1 -> red (1.00).
  const peakUtilization = Math.max(0.06, Math.min(1.0, 1 / Math.max(0.05, safetyFactor)));

  const shaderMat = useMemo(() => {
    return new THREE.ShaderMaterial({
      uniforms: {
        uLut: { value: lut },
        uSway: { value: exaggeration * 0.5 },
        uLoadScale: { value: loadScale },
        uUtilization: { value: peakUtilization },
      },
      side: THREE.DoubleSide,
      vertexShader: /* glsl */ `
        attribute float aStress;
        attribute vec3 aMove;
        uniform float uSway;
        uniform float uLoadScale;
        uniform float uUtilization;
        varying float vStress;
        varying vec3 vNormalView;
        void main() {
          vStress = clamp(aStress * uUtilization, 0.0, 1.0);
          vec4 worldPos = modelMatrix * vec4(position, 1.0);
          worldPos.xyz += aMove * uSway * uLoadScale;
          vNormalView = normalize(normalMatrix * normal);
          gl_Position = projectionMatrix * viewMatrix * worldPos;
        }
      `,
      fragmentShader: /* glsl */ `
        precision highp float;
        uniform sampler2D uLut;
        varying float vStress;
        varying vec3 vNormalView;
        void main() {
          vec3 col = texture2D(uLut, vec2(vStress, 0.5)).rgb;
          float ndl = 0.55 + 0.45 * abs(dot(normalize(vNormalView), normalize(vec3(0.4, 0.5, 0.8))));
          gl_FragColor = vec4(col * ndl, 1.0);
        }
      `,
    });
  }, [lut, exaggeration, loadScale, peakUtilization]);

  useEffect(() => () => shaderMat.dispose(), [shaderMat]);

  useFrame((state) => {
    if (!matRef.current) return;
    const pulse = animate ? 0.5 + 0.5 * Math.sin(state.clock.elapsedTime * 2.6) : 1.0;
    matRef.current.uniforms.uSway.value = exaggeration * 0.38 * pulse;
    matRef.current.uniforms.uLoadScale.value = loadScale;
    matRef.current.uniforms.uUtilization.value = peakUtilization;
  });

  const sf = safetyFactor;
  const maxDefl = maxDeflectionMm;

  return (
    <group>
      <mesh geometry={geometry} matrix={matrix} matrixAutoUpdate={false}>
        <primitive object={shaderMat} ref={matRef} attach="material" />
      </mesh>
      {/* Peak Stress Hotspot Callout */}
      <group position={peakWorld}>
        <mesh>
          <sphereGeometry args={[3.2, 16, 16]} />
          <meshBasicMaterial color="#dc2626" depthTest={false} />
        </mesh>
        <Html position={[14, 0, 14]} center zIndexRange={[25, 0]}>
          <div className="pointer-events-none whitespace-nowrap rounded-lg border border-red-200 bg-white/95 px-2.5 py-1.5 text-[11px] shadow-md">
            <div className="flex items-center gap-1.5 font-semibold text-red-600">
              <span className="h-2 w-2 rounded-full bg-red-600" />
              Peak FDM Z-Shear Hotspot
            </div>
            <div className="mt-0.5 text-[#000000b3] font-mono-num">
              SF {formatSafetyFactor(sf)}× · Deflection {formatDeflectionMm(maxDefl)} mm ·{" "}
              {sf >= 2.0 ? "PASS" : "CHECK"}
            </div>
          </div>
        </Html>
      </group>
      {/* Load Force Arrow */}
      <Line
        points={[
          [loadSpotMm[0] - loadDir[0] * 36, loadSpotMm[1] - loadDir[1] * 36, loadSpotMm[2] - loadDir[2] * 36],
          loadSpotMm,
        ]}
        color="#c83839"
        lineWidth={3}
      />
      <Html position={[loadSpotMm[0] - loadDir[0] * 40, loadSpotMm[1] - loadDir[1] * 40, loadSpotMm[2] - loadDir[2] * 40]} center>
        <div className="pointer-events-none whitespace-nowrap rounded-full bg-[#c83839] px-2 py-0.5 text-[11px] font-semibold text-white shadow font-mono-num">
          {loadNewtons.toFixed(0)} N Load
        </div>
      </Html>
      {/* Clamp Anchor */}
      <Html position={[clampSpotMm[0], clampSpotMm[1], clampSpotMm[2] - 12]} center>
        <div className="pointer-events-none whitespace-nowrap rounded-full bg-[#257de0] px-2 py-0.5 text-[10px] font-semibold text-white shadow">
          Fixed Clamp
        </div>
      </Html>
    </group>
  );
}

/**
 * Clean architectural glass for `reference` context geometry.
 *
 * Reference parts exist to prove fit, not to be looked at: a single shared transmissive
 * material at 20% opacity with no shadow contribution keeps the desk edge or the handset
 * silhouette legible while leaving the printed parts the subject of the frame.
 */
function useReferenceGlassMaterial(clippingPlanes: THREE.Plane[]): THREE.MeshPhysicalMaterial {
  const mat = useMemo(() => {
    return new THREE.MeshPhysicalMaterial({
      color: new THREE.Color("#9fb4c9"),
      transparent: true,
      opacity: 0.2,
      roughness: 0.14,
      metalness: 0,
      transmission: 0.55,
      thickness: 2.0,
      ior: 1.42,
      depthWrite: false,
      side: THREE.DoubleSide,
      clippingPlanes,
    });
  }, [clippingPlanes]);
  useEffect(() => () => mat.dispose(), [mat]);
  return mat;
}

/**
 * Pulsing translucent crimson volumes marking kinematic interference.
 *
 * The overlap worker reports the actual world-space box two solids share at each motion
 * keyframe, so this draws the volume itself rather than a marker near it. A single shared
 * material is pulsed by uniform, which keeps the cost at one draw call per region.
 */
function InterferenceVolumes() {
  const hits = useWorkbenchStore((s) => s.overlapHits);
  const showOverlay = useWorkbenchStore((s) => s.showInterferenceOverlay);
  const matRef = useRef<THREE.MeshBasicMaterial>(null);

  const material = useMemo(
    () =>
      new THREE.MeshBasicMaterial({
        color: new THREE.Color("#dc2626"),
        transparent: true,
        opacity: 0.24,
        depthWrite: false,
        side: THREE.DoubleSide,
      }),
    [],
  );
  useEffect(() => () => material.dispose(), [material]);

  useFrame((state) => {
    if (!matRef.current) return;
    matRef.current.opacity = 0.16 + 0.16 * (0.5 + 0.5 * Math.sin(state.clock.elapsedTime * 3.4));
  });

  if (!showOverlay || hits.length === 0) return null;

  return (
    <group>
      <primitive object={material} ref={matRef} />
      {hits.slice(0, 8).map((hit, idx) => {
        const [x0, y0, z0, x1, y1, z1] = hit.regionMm;
        const sx = Math.max(0.8, x1 - x0);
        const sy = Math.max(0.8, y1 - y0);
        const sz = Math.max(0.4, z1 - z0);
        return (
          <group key={`${hit.bodyA}-${hit.bodyB}-${idx}`} position={[(x0 + x1) / 2, (y0 + y1) / 2, (z0 + z1) / 2]}>
            <mesh material={material} renderOrder={22}>
              <boxGeometry args={[sx, sy, sz]} />
            </mesh>
            <Html position={[0, 0, sz * 0.5 + 6]} center zIndexRange={[26, 0]}>
              <div className="pointer-events-none whitespace-nowrap rounded-full bg-[#dc2626] px-2 py-0.5 text-[10.5px] font-semibold text-white shadow font-mono-num">
                {hit.depthMm} mm · t {hit.t.toFixed(2)}
              </div>
            </Html>
          </group>
        );
      })}
    </group>
  );
}

function blendHexColor(baseHex: string, tintHex: string, ratio: number): string {
  const c1 = new THREE.Color(baseHex);
  const c2 = new THREE.Color(tintHex);
  c1.lerp(c2, ratio);
  return `#${c1.getHexString()}`;
}

/**
 * Triggers an immediate on-demand frame render whenever reactive Editor/Stress visual state
 * changes while `<Canvas frameloop="demand">` is paused at 0 GPU draw calls.
 */
function DemandRenderDriver() {
  const invalidate = useThree((s) => s.invalidate);
  const mode = useWorkbenchStore((s) => s.mode);
  const parts = useWorkbenchStore((s) => s.parts);
  const instances = useWorkbenchStore((s) => s.instances);
  const overallBbox = useWorkbenchStore((s) => s.overallBbox);
  const hiddenBodies = useWorkbenchStore((s) => s.hiddenBodies);
  const selectedBodyId = useWorkbenchStore((s) => s.selectedBodyId);
  const hoveredBodyId = useWorkbenchStore((s) => s.hoveredBodyId);
  const renderStyle = useWorkbenchStore((s) => s.renderStyle);
  const fdmLayersEnabled = useWorkbenchStore((s) => s.fdmLayersEnabled);
  const showEdges = useWorkbenchStore((s) => s.showEdges);
  const xrayEnabled = useWorkbenchStore((s) => s.xrayEnabled);
  const explodeAmount = useWorkbenchStore((s) => s.explodeAmount);
  const sectionEnabled = useWorkbenchStore((s) => s.sectionEnabled);
  const sectionAxis = useWorkbenchStore((s) => s.sectionAxis);
  const sectionOffsetMm = useWorkbenchStore((s) => s.sectionOffsetMm);
  const sectionFlip = useWorkbenchStore((s) => s.sectionFlip);
  const showFloorGrid = useWorkbenchStore((s) => s.showFloorGrid);
  const showReferenceParts = useWorkbenchStore((s) => s.showReferenceParts);
  const timelineStep = useWorkbenchStore((s) => s.timelineStep);
  const measurePoints = useWorkbenchStore((s) => s.measurePoints);
  const pinNotes = useWorkbenchStore((s) => s.pinNotes);
  const activeTool = useWorkbenchStore((s) => s.activeTool);
  const sketchTool = useWorkbenchStore((s) => s.sketchTool);
  const stressLoadScale = useWorkbenchStore((s) => s.stressLoadScale);
  const stressExaggeration = useWorkbenchStore((s) => s.stressExaggeration);
  const stressAnimate = useWorkbenchStore((s) => s.stressAnimate);
  const overlapHits = useWorkbenchStore((s) => s.overlapHits);
  const showInterferenceOverlay = useWorkbenchStore((s) => s.showInterferenceOverlay);

  useEffect(() => {
    invalidate();
  }, [
    invalidate,
    mode,
    parts,
    instances,
    overallBbox,
    hiddenBodies,
    selectedBodyId,
    hoveredBodyId,
    renderStyle,
    fdmLayersEnabled,
    showEdges,
    xrayEnabled,
    explodeAmount,
    sectionEnabled,
    sectionAxis,
    sectionOffsetMm,
    sectionFlip,
    showFloorGrid,
    showReferenceParts,
    timelineStep,
    measurePoints,
    pinNotes,
    activeTool,
    sketchTool,
    stressLoadScale,
    stressExaggeration,
    stressAnimate,
    overlapHits,
    showInterferenceOverlay,
  ]);

  return null;
}

/** Main CAD Assembly Renderer (Editor & Stress Test) */
function CadAssemblyGroup({
  clippingPlane,
  planeCenter,
  planeSize,
}: {
  clippingPlane: THREE.Plane | null;
  planeCenter: THREE.Vector3;
  planeSize: number;
}) {
  const mode = useWorkbenchStore((s) => s.mode);
  const assemblyId = useWorkbenchStore((s) => s.assemblyId);
  const parts = useWorkbenchStore((s) => s.parts);
  const instances = useWorkbenchStore((s) => s.instances);
  const hiddenBodies = useWorkbenchStore((s) => s.hiddenBodies);
  const selectedBodyId = useWorkbenchStore((s) => s.selectedBodyId);
  const hoveredBodyId = useWorkbenchStore((s) => s.hoveredBodyId);
  const setSelectedBody = useWorkbenchStore((s) => s.setSelectedBody);
  const setHoveredBody = useWorkbenchStore((s) => s.setHoveredBody);
  const renderStyle = useWorkbenchStore((s) => s.renderStyle);
  const fdmLayersEnabled = useWorkbenchStore((s) => s.fdmLayersEnabled);
  const showEdges = useWorkbenchStore((s) => s.showEdges);
  const xrayEnabled = useWorkbenchStore((s) => s.xrayEnabled);
  const explodeAmount = useWorkbenchStore((s) => s.explodeAmount);
  const activeTool = useWorkbenchStore((s) => s.activeTool);
  const addMeasurePoint = useWorkbenchStore((s) => s.addMeasurePoint);
  const addComposerAnchorChip = useWorkbenchStore((s) => s.addComposerAnchorChip);
  const stressExaggeration = useWorkbenchStore((s) => s.stressExaggeration);
  const stressAnimate = useWorkbenchStore((s) => s.stressAnimate);
  const stressLoadScale = useWorkbenchStore((s) => s.stressLoadScale);
  const showReferenceParts = useWorkbenchStore((s) => s.showReferenceParts);
  const featureSteps = useWorkbenchStore((s) => s.featureSteps);
  const timelineStep = useWorkbenchStore((s) => s.timelineStep);
  const addPinNote = useWorkbenchStore((s) => s.addPinNote);

  const partMap = useMemo(() => new Map(parts.map((p) => [p.partId, p])), [parts]);

  /**
   * Step index at which each part first appears in the build timeline.
   *
   * Pre-indexing here is what makes scrubbing free: revealing a step is a boolean `visible`
   * flip on meshes whose geometry is already uploaded, never a rebuild or re-tessellation.
   */
  const firstStepByPartId = useMemo(() => {
    const map = new Map<string, number>();
    for (const step of featureSteps) {
      if (!map.has(step.partId)) map.set(step.partId, step.stepIndex);
    }
    return map;
  }, [featureSteps]);

  const timelineScrubbing = featureSteps.length > 0 && timelineStep < featureSteps.length;
  const activeTimelineStep =
    timelineScrubbing && timelineStep > 0 ? (featureSteps[timelineStep - 1] ?? null) : null;

  // Build BufferGeometries once per part contentHash
  const geometries = useMemo(() => {
    const map = new Map<string, THREE.BufferGeometry>();
    for (const part of parts) {
      const g = new THREE.BufferGeometry();
      g.setAttribute("position", new THREE.BufferAttribute(part.positions, 3));
      g.setAttribute("normal", new THREE.BufferAttribute(part.normals, 3));
      g.setIndex(new THREE.BufferAttribute(part.indices, 1));
      g.computeBoundingBox();
      g.computeBoundingSphere();
      map.set(part.partId, g);
    }
    return map;
  }, [parts]);

  useEffect(() => {
    return () => {
      for (const g of geometries.values()) g.dispose();
    };
  }, [geometries]);

  const clippingPlanes = useMemo(() => (clippingPlane ? [clippingPlane] : []), [clippingPlane]);
  const referenceGlass = useReferenceGlassMaterial(clippingPlanes);
  const stressSpec = assemblyId !== "custom" ? SHOWCASE_ASSEMBLIES[assemblyId].stressTest : null;
  const fea = useNominalFea();

  const handleSurfaceClick = (inst: PartInstance, part: PackedPartMesh, e: ThreeEvent<MouseEvent>) => {
    e.stopPropagation();

    // 3D Pin-to-Edit: the dedicated Pin Note tool, or Alt + Click anywhere in Edit-it mode.
    if (activeTool === "pin_note" || (mode === "editor" && e.altKey)) {
      // The face normal arrives in the part's local frame; rotate it into assembly space so
      // the agent is told which side of the wall the user actually pointed at.
      const worldNormal = new THREE.Vector3(0, 0, 1);
      const localNormal: [number, number, number] = e.face
        ? [e.face.normal.x, e.face.normal.y, e.face.normal.z]
        : [0, 0, 1];
      const invMat = new THREE.Matrix4().fromArray(inst.matrix16).invert();
      const localPt = e.point.clone().applyMatrix4(invMat);
      const feature = classifyPickedMeshFeature(
        part,
        [localPt.x, localPt.y, localPt.z],
        localNormal,
      );
      if (e.face) {
        const normalMat = new THREE.Matrix3().getNormalMatrix(new THREE.Matrix4().fromArray(inst.matrix16));
        worldNormal.copy(e.face.normal).applyMatrix3(normalMat).normalize();
      }
      addPinNote({
        partId: part.partId,
        partLabel: feature.label ? `${inst.name} · ${feature.label}` : inst.name,
        point: [
          Number(e.point.x.toFixed(2)),
          Number(e.point.y.toFixed(2)),
          Number(e.point.z.toFixed(2)),
        ],
        normal: [
          Number(worldNormal.x.toFixed(3)),
          Number(worldNormal.y.toFixed(3)),
          Number(worldNormal.z.toFixed(3)),
        ],
        text: "",
      });
      return;
    }

    if (activeTool === "measure") {
      // Transform local bbox to approximate world bbox for priority snapping
      const m = new THREE.Matrix4().fromArray(inst.matrix16);
      const minV = new THREE.Vector3(part.bbox[0], part.bbox[1], part.bbox[2]).applyMatrix4(m);
      const maxV = new THREE.Vector3(part.bbox[3], part.bbox[4], part.bbox[5]).applyMatrix4(m);
      const wb: [number, number, number, number, number, number] = [
        Math.min(minV.x, maxV.x),
        Math.min(minV.y, maxV.y),
        Math.min(minV.z, maxV.z),
        Math.max(minV.x, maxV.x),
        Math.max(minV.y, maxV.y),
        Math.max(minV.z, maxV.z),
      ];
      const snapped = snapMeasureHit(e.point, inst.bodyId, wb, clippingPlane);
      addMeasurePoint(snapped);
      return;
    }
    // Change and Comment are the same spatial annotation as a Pin Note, so they write the
    // one unified `pinNotes` list rather than a parallel copy of it. Change additionally
    // drops an anchor chip into the composer so the next typed message carries the point.
    if (activeTool === "change" || activeTool === "comment") {
      const worldNormal = new THREE.Vector3(0, 0, 1);
      const localNormal: [number, number, number] = e.face
        ? [e.face.normal.x, e.face.normal.y, e.face.normal.z]
        : [0, 0, 1];
      const invMat = new THREE.Matrix4().fromArray(inst.matrix16).invert();
      const localPt = e.point.clone().applyMatrix4(invMat);
      const feature = classifyPickedMeshFeature(
        part,
        [localPt.x, localPt.y, localPt.z],
        localNormal,
      );
      if (e.face) {
        const normalMat = new THREE.Matrix3().getNormalMatrix(new THREE.Matrix4().fromArray(inst.matrix16));
        worldNormal.copy(e.face.normal).applyMatrix3(normalMat).normalize();
      }
      const posMm: [number, number, number] = [
        Number(e.point.x.toFixed(2)),
        Number(e.point.y.toFixed(2)),
        Number(e.point.z.toFixed(2)),
      ];
      const semanticLabel = feature.label ? `${inst.name} · ${feature.label}` : inst.name;
      addPinNote({
        partId: part.partId,
        partLabel: semanticLabel,
        point: posMm,
        normal: [
          Number(worldNormal.x.toFixed(3)),
          Number(worldNormal.y.toFixed(3)),
          Number(worldNormal.z.toFixed(3)),
        ],
        text: "",
      });
      if (activeTool === "change") {
        addComposerAnchorChip(semanticLabel, posMm);
      }
      return;
    }
    setSelectedBody(selectedBodyId === inst.bodyId ? null : inst.bodyId);
  };

  const customSpec = useWorkbenchStore((s) => s.customSpec);
  const customJointValues = useWorkbenchStore((s) => s.customJointValues);
  const composedJointMatrices = useMemo(() => {
    if (!customSpec?.joints || customSpec.joints.length === 0) return null;
    return composeCustomKinematics(instances, customSpec.joints, customJointValues);
  }, [instances, customSpec?.joints, customJointValues]);

  return (
    <group>
      {instances.map((inst, idx) => {
        if (hiddenBodies[inst.bodyId]) return null;
        const part = partMap.get(inst.partId);
        const geo = geometries.get(inst.partId);
        if (!part || !geo) return null;

        const process = part.process ?? "print";
        // Reference context geometry stays off by default so the hero render is unobstructed.
        if (process === "reference" && !showReferenceParts) return null;

        // Timeline culling: a printed part appears once its first operation has been reached.
        // Bought hardware and reference geometry are not modelling steps, so they only show
        // on the finished model.
        const stepVisible = !timelineScrubbing
          ? true
          : process === "print"
            ? (firstStepByPartId.get(part.partId) ?? 0) < timelineStep
            : false;

        const baseMatrix = composedJointMatrices?.get(inst.bodyId) ?? inst.matrix16;
        const mat4 = new THREE.Matrix4().fromArray(baseMatrix);
        if (explodeAmount > 0.001 && mode === "editor") {
          const offset = new THREE.Matrix4().makeTranslation(
            inst.explodeDir[0] * explodeAmount,
            inst.explodeDir[1] * explodeAmount,
            inst.explodeDir[2] * explodeAmount,
          );
          mat4.premultiply(offset);
        }

        const isStressTarget = mode === "stress_test" && stressSpec !== null && inst.bodyId === stressSpec.bodyId;

        if (isStressTarget && stressSpec) {
          return (
            <group key={inst.bodyId}>
              <StressTestPartMesh
                part={part}
                matrix={mat4}
                loadSpotMm={stressSpec.loadSpotMm}
                clampSpotMm={stressSpec.clampSpotMm}
                loadDir={stressSpec.loadDir}
                loadScale={stressLoadScale}
                exaggeration={stressExaggeration}
                animate={stressAnimate}
                safetyFactor={fea?.safetyFactor ?? 0}
                maxDeflectionMm={fea?.maxDeflectionMm ?? 0}
                loadNewtons={fea?.loadNewtons ?? stressSpec.loadNewtons * stressLoadScale}
              />
              <CrispEdgesLayer
                edgeLines={part.edgeLines}
                matrix={mat4}
                visible={showEdges}
                xray={false}
                stressMode={true}
                selected={false}
                hovered={false}
                clippingPlanes={[]}
              />
            </group>
          );
        }

        if (process === "reference") {
          return (
            <group key={inst.bodyId} visible={stepVisible}>
              <mesh
                geometry={geo}
                material={referenceGlass}
                matrix={mat4}
                matrixAutoUpdate={false}
                renderOrder={2}
                // Context geometry is never the subject of a click: clearing the raycast
                // keeps selection, measuring and pinning on the printed parts behind it.
                raycast={() => null}
              />
              <CrispEdgesLayer
                edgeLines={part.edgeLines}
                matrix={mat4}
                visible={showEdges}
                xray={true}
                stressMode={false}
                selected={false}
                hovered={false}
                clippingPlanes={clippingPlanes}
              />
            </group>
          );
        }

        const isGhosted = xrayEnabled || (mode === "stress_test" && !isStressTarget);
        const showSelectionHighlight = !clippingPlane && selectedBodyId === inst.bodyId;
        const isActiveTimelinePart =
          activeTimelineStep !== null && activeTimelineStep.partId === part.partId;
        const displayColorHex = isActiveTimelinePart
          ? blendHexColor(
              inst.colorHex,
              activeTimelineStep.op === "Cut" || activeTimelineStep.op === "Hole" ? "#dc2626" : "#10b981",
              0.46,
            )
          : inst.colorHex;
        const mat = getTactileCadMaterial({
          colorHex: displayColorHex,
          materialKind: inst.material,
          enableFdmLayers: fdmLayersEnabled,
          layerHeightMm: part.printSettings.layerHeightMm,
          xray: isGhosted,
          selected: showSelectionHighlight,
          hovered: hoveredBodyId === inst.bodyId,
          clippingPlanes,
          studioMode: renderStyle === "studio",
          secondaryOffsetIndex: idx,
        });

        return (
          <group key={inst.bodyId} visible={stepVisible}>
            <mesh
              geometry={geo}
              material={mat}
              matrix={mat4}
              matrixAutoUpdate={false}
              castShadow
              receiveShadow
              onClick={(e) => handleSurfaceClick(inst, part, e)}
              onPointerOver={(e) => {
                e.stopPropagation();
                setHoveredBody(inst.bodyId);
              }}
              onPointerOut={() => {
                if (hoveredBodyId === inst.bodyId) setHoveredBody(null);
              }}
            />
            <CrispEdgesLayer
              edgeLines={part.edgeLines}
              matrix={mat4}
              visible={showEdges && stepVisible}
              xray={isGhosted}
              stressMode={mode === "stress_test"}
              selected={showSelectionHighlight}
              hovered={hoveredBodyId === inst.bodyId}
              clippingPlanes={clippingPlanes}
            />
            {clippingPlane && !isGhosted && mode === "editor" && (
              <SectionStencilCap
                geometry={geo}
                matrix={mat4}
                colorHex={inst.colorHex}
                solidIndex={idx}
                plane={clippingPlane}
                planeCenter={planeCenter}
                planeSize={planeSize}
                visible={true}
              />
            )}
          </group>
        );
      })}
    </group>
  );
}

/** Camera Controller with Z-up, 5 CAD navigation presets, smooth glide, and user-drag yield */
function CadCameraRig({ overallBbox }: { overallBbox: [number, number, number, number, number, number] }) {
  const { camera, invalidate } = useThree();
  const controlsRef = useRef<OrbitControlsImpl>(null);
  const mode = useWorkbenchStore((s) => s.mode);
  const navPreset = useWorkbenchStore((s) => s.navPreset);
  const activeTool = useWorkbenchStore((s) => s.activeTool);
  const tryItInteractMode = useWorkbenchStore((s) => s.tryItInteractMode);
  const cameraPresetRequest = useWorkbenchStore((s) => s.cameraPresetRequest);
  const stopFollowingAgent = useWorkbenchStore((s) => s.stopFollowingAgent);
  const assemblyId = useWorkbenchStore((s) => s.assemblyId);
  const customSpec = useWorkbenchStore((s) => s.customSpec);
  const partCount = useWorkbenchStore((s) => s.parts.length);

  /** Once the user manually orbits/pans/zooms, incremental builds never yank their camera. */
  const userHasOrbitedRef = useRef(false);
  const prevPartCountRef = useRef(0);

  const glideRef = useRef<{
    active: boolean;
    startPos: THREE.Vector3;
    endPos: THREE.Vector3;
    startTarget: THREE.Vector3;
    endTarget: THREE.Vector3;
    t: number;
  } | null>(null);

  // Enforce Z-up CAD coordinate convention
  useEffect(() => {
    camera.up.set(0, 0, 1);
  }, [camera]);

  // Smooth camera glide when user picks a standard CAD view (1..7, Home, Fit, Reset).
  // Track the last handled request `seq` so subsequent bbox/slider changes NEVER re-trigger
  // an old camera preset and yank the user's view back!
  const lastHandledPresetSeqRef = useRef(0);
  useEffect(() => {
    if (!cameraPresetRequest || !controlsRef.current) return;
    if (cameraPresetRequest.seq <= lastHandledPresetSeqRef.current) return;
    lastHandledPresetSeqRef.current = cameraPresetRequest.seq;
    userHasOrbitedRef.current = false;

    const [x0, y0, z0, x1, y1, z1] = overallBbox;
    const center = new THREE.Vector3((x0 + x1) * 0.5, (y0 + y1) * 0.5, (z0 + z1) * 0.5);
    const span = Math.max(85, Math.hypot(x1 - x0, y1 - y0, z1 - z0));
    const dist = span * 1.42;

    const dirMap: Record<CameraPresetView, [number, number, number]> = {
      home: [0.68, -0.78, 0.52],
      fit: [0.68, -0.78, 0.52],
      front: [0, -1, 0.04],
      back: [0, 1, 0.04],
      right: [1, 0, 0.04],
      left: [-1, 0, 0.04],
      top: [0, -0.02, 1],
      bottom: [0, -0.02, -1],
    };

    const raw = dirMap[cameraPresetRequest.view] ?? dirMap.home;
    const dir = new THREE.Vector3(...raw).normalize();
    const endPos = center.clone().addScaledVector(dir, dist);

    glideRef.current = {
      active: true,
      startPos: camera.position.clone(),
      endPos,
      startTarget: controlsRef.current.target.clone(),
      endTarget: center,
      t: 0,
    };
    invalidate();
  }, [cameraPresetRequest, overallBbox, camera, invalidate]);

  /**
   * Re-frame when a different assembly is loaded or when a brand-new build renders its
   * first part (`0 -> >0`). Once the user has manually orbited, subsequent incremental
   * streaming/edit updates yield to the user's camera angle and never yank it back.
   */
  const pendingRefitRef = useRef(true);
  useEffect(() => {
    userHasOrbitedRef.current = false;
    pendingRefitRef.current = true;
  }, [assemblyId]);

  useEffect(() => {
    if (!userHasOrbitedRef.current) {
      pendingRefitRef.current = true;
    }
  }, [customSpec]);

  useEffect(() => {
    const transitionedFromEmpty = prevPartCountRef.current === 0 && partCount > 0;
    prevPartCountRef.current = partCount;
    if (transitionedFromEmpty && !userHasOrbitedRef.current) {
      pendingRefitRef.current = true;
    }
    if (!pendingRefitRef.current || partCount === 0) return;
    if (!controlsRef.current || mode === "build_it" || mode === "try_it") return;
    pendingRefitRef.current = false;
    const [x0, y0, z0, x1, y1, z1] = overallBbox;
    const center = new THREE.Vector3((x0 + x1) * 0.5, (y0 + y1) * 0.5, (z0 + z1) * 0.5);
    const span = Math.max(95, Math.hypot(x1 - x0, y1 - y0, z1 - z0));
    glideRef.current = {
      active: true,
      startPos: camera.position.clone(),
      endPos: center.clone().add(new THREE.Vector3(span * 0.96, -span * 1.1, span * 0.74)),
      startTarget: controlsRef.current.target.clone(),
      endTarget: center,
      t: 0,
    };
    invalidate();
  }, [overallBbox, partCount, mode, camera, invalidate]);

  // Adjust camera nicely when switching workspace modes (Build it uses its own 7-DOF spring camera)
  useEffect(() => {
    if (!controlsRef.current || mode === "build_it") return;
    const [x0, y0, z0, x1, y1, z1] = overallBbox;
    const center = new THREE.Vector3((x0 + x1) * 0.5, (y0 + y1) * 0.5, (z0 + z1) * 0.5);
    const span = Math.max(95, Math.hypot(x1 - x0, y1 - y0, z1 - z0));

    let endPos: THREE.Vector3;
    if (mode === "try_it") {
      // Try it frames the whole desk world (oak desktop, window, lamp, books, mug, car),
      // not just the assembly bbox — otherwise the near props crowd the frame.
      center.set(0, 30, 58);
      endPos = new THREE.Vector3(345, -620, 330);
    } else if (mode === "stress_test") {
      endPos = center.clone().add(new THREE.Vector3(span * 1.15, -span * 1.15, span * 0.65));
    } else {
      endPos = center.clone().add(new THREE.Vector3(span * 0.96, -span * 1.1, span * 0.74));
    }

    glideRef.current = {
      active: true,
      startPos: camera.position.clone(),
      endPos,
      startTarget: controlsRef.current.target.clone(),
      endTarget: center,
      t: 0,
    };
    invalidate();
  }, [mode, camera, invalidate]); // eslint-disable-line react-hooks/exhaustive-deps

  useFrame((_, dt) => {
    const g = glideRef.current;
    if (!g || !g.active || !controlsRef.current) return;
    // Clamp dt so the first frame after a demand-mode idle pause starts the glide cleanly
    const stepDt = Math.min(0.05, dt);
    g.t = Math.min(1, g.t + stepDt / 0.38);
    // Cubic ease-out
    const ease = 1 - Math.pow(1 - g.t, 3);
    camera.position.lerpVectors(g.startPos, g.endPos, ease);
    controlsRef.current.target.lerpVectors(g.startTarget, g.endTarget, ease);
    controlsRef.current.update();
    if (g.t >= 1) {
      g.active = false;
    } else {
      invalidate();
    }
  });

  // ?perf=1 publishes the live orbit pose so the headless sweep can assert that scrubbing
  // the feature timeline, dragging a slider or pinning a note never moves the camera.
  const perfCameraProbe = useRef(false);
  useEffect(() => {
    perfCameraProbe.current =
      typeof window !== "undefined" && new URLSearchParams(window.location.search).has("perf");
  }, []);
  useFrame(() => {
    if (!perfCameraProbe.current || !controlsRef.current) return;
    const t = controlsRef.current.target;
    (window as unknown as { __o3dCam?: number[] }).__o3dCam = [
      camera.position.x,
      camera.position.y,
      camera.position.z,
      t.x,
      t.y,
      t.z,
    ].map((n) => Number(n.toFixed(4)));
  });

  // Map 5 CAD Navigation Presets to OrbitControls mouseButtons (Spec 04 §1.5 & Spec 05 D)
  const mouseButtons = useMemo(() => {
    if (activeTool === "pan") {
      return {
        LEFT: THREE.MOUSE.PAN,
        MIDDLE: THREE.MOUSE.DOLLY,
        RIGHT: THREE.MOUSE.ROTATE,
      };
    }
    if (navPreset === "onshape") {
      return {
        LEFT: THREE.MOUSE.ROTATE,
        MIDDLE: THREE.MOUSE.PAN,
        RIGHT: THREE.MOUSE.ROTATE,
      };
    }
    if (navPreset === "solidworks" || navPreset === "nx") {
      return {
        LEFT: THREE.MOUSE.ROTATE,
        MIDDLE: THREE.MOUSE.ROTATE,
        RIGHT: THREE.MOUSE.PAN,
      };
    }
    if (navPreset === "catia") {
      return {
        LEFT: THREE.MOUSE.ROTATE,
        MIDDLE: THREE.MOUSE.PAN,
        RIGHT: THREE.MOUSE.ROTATE,
      };
    }
    return {
      LEFT: THREE.MOUSE.ROTATE,
      MIDDLE: THREE.MOUSE.DOLLY,
      RIGHT: THREE.MOUSE.PAN,
    };
  }, [navPreset, activeTool]);

  const disableOrbit = mode === "try_it" && tryItInteractMode === "drag";

  // Allow programmatic camera framing (e.g., macro joint inspection or keyboard shortcuts)
  useEffect(() => {
    const onCustomCam = (ev: Event) => {
      const detail = (ev as CustomEvent<{ pos: [number, number, number]; target: [number, number, number] }>).detail;
      if (!detail || !controlsRef.current) return;
      if (glideRef.current) glideRef.current.active = false;
      camera.position.set(...detail.pos);
      controlsRef.current.target.set(...detail.target);
      controlsRef.current.update();
      invalidate();
    };
    window.addEventListener("o3d:set-camera", onCustomCam);
    return () => window.removeEventListener("o3d:set-camera", onCustomCam);
  }, [camera, invalidate]);

  return (
    <OrbitControls
      ref={controlsRef}
      makeDefault
      enabled={!disableOrbit}
      enableDamping
      dampingFactor={0.14}
      minDistance={20}
      maxDistance={1200}
      mouseButtons={mouseButtons}
      onStart={() => {
        userHasOrbitedRef.current = true;
        if (glideRef.current) glideRef.current.active = false;
        stopFollowingAgent();
      }}
    />
  );
}

/**
 * Sends a single pin to the CAD agent, through the verified-key gate.
 *
 * Both the gate module and the refinement loop are imported on demand: the loop pulls in
 * the CPU rasteriser and the whole BYOK pipeline, and the viewport bundle stays free of it.
 */
async function sendPinToAgent(pin: PinNote): Promise<void> {
  const st = useWorkbenchStore.getState();
  if (st.chatBusy) return;
  const text = pin.text.trim();
  if (!text) return;

  st.updatePinNote(pin.id, { text });
  st.addChatMessage({
    role: "user",
    content: `Pin #${pin.index} on ${pin.partLabel} @ [${pin.point
      .map((v) => v.toFixed(1))
      .join(", ")}] mm — ${text}`,
  });

  const { submitAiAction } = await import("@/lib/ai/pending-action");
  await submitAiAction({ kind: "pin", pinId: pin.id, text });
}

export interface CadCanvasProps {
  tryItSceneNode?: React.ReactNode;
  buildItSceneNode?: React.ReactNode;
}

export function CadCanvas({ tryItSceneNode, buildItSceneNode }: CadCanvasProps) {
  const mode = useWorkbenchStore((s) => s.mode);
  const overallBbox = useWorkbenchStore((s) => s.overallBbox);
  const showFloorGrid = useWorkbenchStore((s) => s.showFloorGrid);
  const activeTool = useWorkbenchStore((s) => s.activeTool);
  const sectionEnabled = useWorkbenchStore((s) => s.sectionEnabled);
  const sectionAxis = useWorkbenchStore((s) => s.sectionAxis);
  const sectionOffsetMm = useWorkbenchStore((s) => s.sectionOffsetMm);
  const sectionFlip = useWorkbenchStore((s) => s.sectionFlip);
  const measurePoints = useWorkbenchStore((s) => s.measurePoints);
  const unitSystem = useWorkbenchStore((s) => s.unitSystem);
  const agentCursor = useWorkbenchStore((s) => s.agentCursor);
  const renderStyle = useWorkbenchStore((s) => s.renderStyle);
  // Lit so a part's brightest face lands on its chosen filament colour instead of far above it.
  // Build it keeps the brighter key because the same lights also illuminate its printer scene.
  const trueColorStudio = renderStyle === "studio" && (mode === "editor" || mode === "stress_test");
  const stressAnimate = useWorkbenchStore((s) => s.stressAnimate);
  const timelinePlaying = useWorkbenchStore((s) => s.timelinePlaying);
  const showInterferenceOverlay = useWorkbenchStore((s) => s.showInterferenceOverlay);
  const overlapCount = useWorkbenchStore((s) => s.overlapHits.length);

  // Idle-stop on-demand rendering: Editor stays at 0 GPU draw calls when resting, waking on
  // orbit, slider, hover, timeline scrub, or camera glide. Continuous rAF runs only for
  // physics/animated modes or active overlays.
  const needsContinuousLoop =
    mode === "try_it" ||
    mode === "build_it" ||
    (mode === "stress_test" && stressAnimate) ||
    timelinePlaying ||
    (showInterferenceOverlay && overlapCount > 0) ||
    agentCursor.active;

  const { clippingPlane, planeCenter, planeSize } = useMemo(() => {
    const cx = (overallBbox[0] + overallBbox[3]) * 0.5;
    const cy = (overallBbox[1] + overallBbox[4]) * 0.5;
    const cz = (overallBbox[2] + overallBbox[5]) * 0.5;
    const span = Math.max(180, Math.hypot(overallBbox[3] - overallBbox[0], overallBbox[4] - overallBbox[1], overallBbox[5] - overallBbox[2]) * 1.6);

    if (!sectionEnabled || mode !== "editor") {
      return { clippingPlane: null, planeCenter: new THREE.Vector3(cx, cy, cz), planeSize: span };
    }
    const dir = sectionFlip ? -1 : 1;
    const normal =
      sectionAxis === "x"
        ? new THREE.Vector3(-dir, 0, 0)
        : sectionAxis === "y"
          ? new THREE.Vector3(0, -dir, 0)
          : new THREE.Vector3(0, 0, -dir);
    const center = new THREE.Vector3(
      sectionAxis === "x" ? sectionOffsetMm : cx,
      sectionAxis === "y" ? sectionOffsetMm : cy,
      sectionAxis === "z" ? sectionOffsetMm : cz,
    );
    const plane = new THREE.Plane().setFromNormalAndCoplanarPoint(normal, center);
    return { clippingPlane: plane, planeCenter: center, planeSize: span };
  }, [sectionEnabled, sectionAxis, sectionOffsetMm, sectionFlip, overallBbox, mode]);

  // Release every cached GPU material when the workspace mode changes or the viewport
  // unmounts, so mode switching never accumulates orphaned programs / buffers.
  useEffect(() => () => disposeTactileMaterialCache(), [mode]);

  const [perfHudEnabled, setPerfHudEnabled] = useState(false);
  useEffect(() => {
    if (typeof window === "undefined") return;
    setPerfHudEnabled(new URLSearchParams(window.location.search).get("perf") === "1");
  }, []);

  const isBlueprint = activeTool === "edit_by_hand" && mode === "editor";
  const isFollowingAgent = agentCursor.active && agentCursor.following && !isBlueprint;
  const isChangeTool = activeTool === "change" && mode === "editor";
  const [freehandStrokes, setFreehandStrokes] = useState<string[]>([]);
  const [activeStroke, setActiveStroke] = useState<Array<[number, number]>>([]);

  useEffect(() => {
    if (!isChangeTool) {
      setFreehandStrokes([]);
      setActiveStroke([]);
    }
  }, [isChangeTool]);

  return (
    <div
      className={`o3d-viewport-bg relative h-full w-full overflow-hidden transition-colors duration-200 ${
        isBlueprint
          ? "bg-[#dde9f6] border-2 border-[#2563eb]"
          : isFollowingAgent
            ? "bg-[#f2f3f5] o3d-agent-frame"
            : mode === "try_it"
              ? "bg-[#eef1f3]"
              : mode === "build_it"
                ? "bg-[#f4f4f1]"
                : "bg-[#f2f3f5]"
      }`}
      onPointerDown={(e) => {
        if (!isChangeTool || !e.shiftKey) return;
        const rect = e.currentTarget.getBoundingClientRect();
        setActiveStroke([[e.clientX - rect.left, e.clientY - rect.top]]);
      }}
      onPointerMove={(e) => {
        if (!isChangeTool || activeStroke.length === 0) return;
        const rect = e.currentTarget.getBoundingClientRect();
        setActiveStroke((prev) => [...prev, [e.clientX - rect.left, e.clientY - rect.top]]);
      }}
      onPointerUp={() => {
        if (activeStroke.length > 2) {
          const d = activeStroke
            .map(([x, y], i) => `${i === 0 ? "M" : "L"}${x.toFixed(1)},${y.toFixed(1)}`)
            .join(" ");
          setFreehandStrokes((prev) => [...prev, d]);
        }
        setActiveStroke([]);
      }}
    >
      <ViewportModeBanner />

      {/* Interactive Blue Freehand Markup SVG Layer in Change Mode */}
      {isChangeTool && (freehandStrokes.length > 0 || activeStroke.length > 1) && (
        <svg className="pointer-events-none absolute inset-0 z-20 h-full w-full">
          {freehandStrokes.map((d, i) => (
            <path
              key={i}
              d={d}
              fill="rgba(37, 99, 235, 0.08)"
              stroke="#2563eb"
              strokeWidth="2.5"
              strokeLinecap="round"
              strokeLinejoin="round"
            />
          ))}
          {activeStroke.length > 1 && (
            <path
              d={activeStroke.map(([x, y], i) => `${i === 0 ? "M" : "L"}${x.toFixed(1)},${y.toFixed(1)}`).join(" ")}
              fill="none"
              stroke="#2563eb"
              strokeWidth="2.5"
              strokeDasharray="4 3"
            />
          )}
        </svg>
      )}

      <Canvas
        frameloop={needsContinuousLoop ? "always" : "demand"}
        shadows="soft"
        dpr={[1, 2]}
        camera={{ position: [195, -225, 165], fov: 36, near: 2, far: 3500 }}
        onPointerMissed={() => {
          if (useWorkbenchStore.getState().selectedBodyId) {
            useWorkbenchStore.getState().setSelectedBody(null);
          }
        }}
        gl={{
          antialias: true,
          alpha: true,
          stencil: true,
          powerPreference: "high-performance",
          preserveDrawingBuffer: true,
        }}
        onCreated={({ gl, camera }) => {
          camera.up.set(0, 0, 1);
          gl.outputColorSpace = THREE.SRGBColorSpace;
          gl.shadowMap.enabled = true;
          gl.shadowMap.type = THREE.PCFSoftShadowMap;
          gl.localClippingEnabled = true;
          gl.toneMapping = THREE.CustomToneMapping;
          gl.toneMappingExposure = 1.04;
        }}
      >
        {/* Studio Softbox IBL (Editor/Build/Stress) OR Real HDRI Room IBL (Try it) */}
        <StudioSoftboxIBL
          enabled={true}
          hdriUrl={mode === "try_it" ? "/assets/hdri/daylight-room.hdr" : undefined}
          /*
           * Measured: the prefiltered softbox map integrates to ~1.66 mean radiance, so at
           * intensity 1.05 the ivory PLA sat at 0.85 mean luminance with only 0.155 std —
           * the studio bands existed in the IBL but had no tonal headroom to show. 0.68
           * keeps the bright product-catalogue key while recovering ~22% more contrast.
           */
          intensity={mode === "try_it" ? 1.05 : trueColorStudio ? 0.34 : renderStyle === "studio" ? 0.54 : 0.42}
        />

        {/* Balanced Studio Key/Fill Lighting (calibrated so light/pastel filaments retain true saturation) */}
        {mode !== "try_it" && (
          <>
            <ambientLight intensity={trueColorStudio ? 0.12 : renderStyle === "studio" ? 0.14 : 0.62} color="#ffffff" />
            <directionalLight
              position={[160, -140, 260]}
              intensity={trueColorStudio ? 0.76 : renderStyle === "studio" ? 1.18 : 1.15}
              color="#fffcf7"
              castShadow
              shadow-mapSize={[1024, 1024]}
              shadow-camera-near={10}
              shadow-camera-far={900}
              shadow-camera-left={-220}
              shadow-camera-right={220}
              shadow-camera-top={220}
              shadow-camera-bottom={-220}
              shadow-bias={-0.0004}
            />
            <directionalLight position={[-150, 120, 140]} intensity={trueColorStudio ? 0.3 : 0.42} color="#eef5ff" />
          </>
        )}

        {/* Editor & Stress Test Scene */}
        {(mode === "editor" || mode === "stress_test") && (
          <>
            <CadFloorGrid
              visible={showFloorGrid}
              blueprint={isBlueprint}
              overallBbox={overallBbox}
            />
            <CadAssemblyGroup
              clippingPlane={clippingPlane}
              planeCenter={planeCenter}
              planeSize={planeSize}
            />
            <MeasureOverlay
              active={activeTool === "measure" && mode === "editor"}
              overallBbox={overallBbox}
              points={measurePoints}
              units={unitSystem}
            />
            <BlueprintSketchLayer />
            <PinAnnotatorOverlay onSendPin={sendPinToAgent} />
            <InterferenceVolumes />
            <AgentCursor3D />
          </>
        )}

        {/* Try it Interactive Desk-Room Physics Stage */}
        {mode === "try_it" && tryItSceneNode}

        {/* Build it Photo-Real Cutting Mat + CoreXY Printer + Glue Studio */}
        {mode === "build_it" && buildItSceneNode}

        {/* Camera Rig (handles 5 CAD presets & view glides; Build it can yield to 7-DOF camera) */}
        <CadCameraRig overallBbox={overallBbox} />

        {/* On-demand invalidation bridge when Editor state updates while idle-stopped */}
        <DemandRenderDriver />

        {/* 5-Tier Adaptive DPR / Shadow LOD + GPU draw-call & frame-time telemetry */}
        <AdaptiveQualityGovernor demandMode={!needsContinuousLoop} />
      </Canvas>

      {/* Perf telemetry HUD — opt-in via ?perf=1, refreshed by direct DOM mutation */}
      {perfHudEnabled && (
        <div
          data-o3d-perf-hud
          data-testid="o3d-perf-hud"
          className="pointer-events-none absolute right-2 top-2 z-30 rounded-md bg-[#0b0b0b]/80 px-2 py-1 font-mono-num text-[10px] leading-tight text-white"
        />
      )}
    </div>
  );
}
