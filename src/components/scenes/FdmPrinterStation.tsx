"use client";

// Spec 06 §3.1 + Pass 5 Industrial-Craft Upgrade:
// Detailed Dynamically Scaled CoreXY FDM 3D Printer Station printing EACH part sequentially FLAT on its largest face!
// - Beveled anodized 2020 V-Slot extrusions with recessed slot grooves, corner L-gussets, and rubber feet
// - Shiny chrome Z-leadscrews with brass trapezoidal nuts & dual X-axis chrome linear rods
// - Live front angled OLED touchscreen (CanvasTexture) showing active part, Layer X/120, 210°C/60°C & progress bar
// - Adaptive textured PEI spring-steel bed (charcoal/gold auto-contrast) with double-ear front grips, 4 red leveling knobs & purge line
// - Machined brass nozzle + aluminum heater block + 5 red heatsink fins + spinning 9-blade fan + glowing toolhead LED + molten bead
// - Rotating 6-spoke side filament spool + flexing cubic Bezier PTFE tube + front frame post auto-fade
// - Real clipped CAD part mesh + 3-pass stencil 3D parallax infill cross-section cap + parabolic delivery arc onto cutting mat!

import { useEffect, useMemo, useRef } from "react";
import * as THREE from "three";
import { useFrame } from "@react-three/fiber";
import type { PackedPartMesh } from "@/workers/protocol";
import { createTactileCadMaterial } from "@/lib/assets/materials";
import { buildClock } from "./BuildClock";
import { KeepOutDecal } from "./KeepOutDecal";

export interface FdmPrinterStationProps {
  active: boolean;
  activePart: PackedPartMesh | null;
  partLabel: string;
  partIndex: number;
  totalParts: number;
  partColorHex: string;
  layFlatRotDeg: [number, number, number];
  /** World-space destination [x, y, z] for parabolic delivery onto cutting mat */
  deliveryTargetWorld: [number, number, number];
  /** Published build area `[x, y]` of the selected printer, in mm. */
  bedMm?: [number, number];
  /** Slicer keep-out rectangles `[x0, y0, x1, y1]` in bed coordinates, in mm. */
  excludeZones?: Array<[number, number, number, number]>;
  position?: [number, number, number];
}

const PARALLAX_INFILL_VERT = /* glsl */ `
  varying vec3 vWorldPos;
  void main() {
    vec4 wp = modelMatrix * vec4(position, 1.0);
    vWorldPos = wp.xyz;
    gl_Position = projectionMatrix * viewMatrix * wp;
  }
`;

const PARALLAX_INFILL_FRAG = /* glsl */ `
  precision highp float;
  uniform vec3 uPartColor;
  uniform float uBeadMm;
  varying vec3 vWorldPos;

  void main() {
    vec3 eye = normalize(cameraPosition - vWorldPos);
    vec2 lean = eye.xy / max(abs(eye.z), 0.14);
    float pitch = 7.2 * uBeadMm;

    vec2 cell = vWorldPos.xy / pitch;
    vec2 f = fract(cell);
    vec2 distWall = min(f, 1.0 - f);
    float wallMask = 1.0 - smoothstep(0.08, 0.17, min(distWall.x, distWall.y));

    vec2 shifted = (vWorldPos.xy - lean * 2.2) / pitch;
    vec2 fs = fract(shifted);
    float deepWall = 1.0 - smoothstep(0.08, 0.19, min(min(fs.x, 1.0 - fs.x), min(fs.y, 1.0 - fs.y)));

    float depthShade = mix(0.24, 0.70, deepWall);
    vec3 col = mix(uPartColor * depthShade, uPartColor * 1.18, wallMask);
    gl_FragColor = vec4(col, 1.0);
  }
`;

/** Instanced glowing beads forming the freshly extruded first-layer perimeter outline. */
const PERIMETER_BEADS = 96;
/** Radial segment count of the PTFE guide tube (must match its TubeGeometry args). */
const PTFE_RADIAL = 8;

/**
 * Rewrites an existing TubeGeometry's position/normal buffers in place along a new curve.
 *
 * Rebuilding the whole TubeGeometry every frame (the naive approach) allocates fresh typed
 * arrays and forces a full GPU buffer reallocation 60 times a second. Mutating the existing
 * attributes keeps the same GPU buffer and simply uploads the changed vertices.
 */
function rebuildTubePositions(
  geo: THREE.TubeGeometry,
  curve: THREE.CubicBezierCurve3,
  tubularSegments: number,
  radialSegments: number,
  radius: number,
): void {
  const posAttr = geo.getAttribute("position") as THREE.BufferAttribute;
  const normAttr = geo.getAttribute("normal") as THREE.BufferAttribute;
  const expected = (tubularSegments + 1) * (radialSegments + 1);
  if (posAttr.count !== expected) return;

  const frames = curve.computeFrenetFrames(tubularSegments, false);
  const P = new THREE.Vector3();
  let w = 0;
  for (let i = 0; i <= tubularSegments; i++) {
    curve.getPointAt(i / tubularSegments, P);
    const N = frames.normals[i];
    const B = frames.binormals[i];
    for (let j = 0; j <= radialSegments; j++) {
      const v = (j / radialSegments) * Math.PI * 2;
      const sin = Math.sin(v);
      const cos = -Math.cos(v);
      const nx = cos * N.x + sin * B.x;
      const ny = cos * N.y + sin * B.y;
      const nz = cos * N.z + sin * B.z;
      posAttr.setXYZ(w, P.x + radius * nx, P.y + radius * ny, P.z + radius * nz);
      normAttr.setXYZ(w, nx, ny, nz);
      w++;
    }
  }
  posAttr.needsUpdate = true;
  normAttr.needsUpdate = true;
  geo.computeBoundingSphere();
}

/** Creates subtle textured micro-pebble PEI spring-steel CanvasTexture */
function createPeiTexture(baseHex: string): THREE.CanvasTexture | null {
  if (typeof document === "undefined") return null;
  const c = document.createElement("canvas");
  c.width = 256;
  c.height = 256;
  const ctx = c.getContext("2d");
  if (!ctx) return null;

  ctx.fillStyle = baseHex;
  ctx.fillRect(0, 0, 256, 256);

  // Subtle PEI grid + micro-pebble sparkle
  ctx.strokeStyle = "rgba(255,255,255,0.09)";
  ctx.lineWidth = 1;
  for (let i = 0; i <= 256; i += 32) {
    ctx.beginPath();
    ctx.moveTo(i, 0);
    ctx.lineTo(i, 256);
    ctx.stroke();
    ctx.beginPath();
    ctx.moveTo(0, i);
    ctx.lineTo(256, i);
    ctx.stroke();
  }
  let seed = 9182;
  for (let i = 0; i < 1600; i++) {
    seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0;
    const x = (seed >>> 16) & 255;
    const y = (seed >>> 8) & 255;
    const bright = (seed & 1) === 0;
    ctx.fillStyle = bright ? "rgba(255,255,255,0.08)" : "rgba(0,0,0,0.08)";
    ctx.fillRect(x, y, 2, 2);
  }

  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.wrapS = THREE.RepeatWrapping;
  tex.wrapT = THREE.RepeatWrapping;
  tex.needsUpdate = true;
  return tex;
}

export function FdmPrinterStation({
  active,
  activePart,
  partLabel,
  partIndex,
  totalParts,
  partColorHex,
  layFlatRotDeg,
  deliveryTargetWorld,
  bedMm = [256, 256],
  excludeZones = [],
  position = [-172, 22, 0],
}: FdmPrinterStationProps) {
  const gantryYRef = useRef<THREE.Group>(null);
  const headRef = useRef<THREE.Group>(null);
  const fanRef = useRef<THREE.Group>(null);
  const spoolRef = useRef<THREE.Group>(null);
  const ptfeMeshRef = useRef<THREE.Mesh>(null);
  const infillCapRef = useRef<THREE.Mesh>(null);
  const moltenBeadRef = useRef<THREE.Mesh>(null);
  const partMeshRef = useRef<THREE.Mesh>(null);
  const stencilBackRef = useRef<THREE.Mesh>(null);
  const stencilFrontRef = useRef<THREE.Mesh>(null);
  const perimeterBeadsRef = useRef<THREE.InstancedMesh>(null);
  const frontPostMatsRef = useRef<THREE.Material[]>([]);
  const beadDummy = useMemo(() => new THREE.Object3D(), []);

  // Compute exact flat-laid local bbox & transform matrix so part lies 100% FLAT on PEI bed
  const flatInfo = useMemo(() => {
    const euler = new THREE.Euler(
      (layFlatRotDeg[0] * Math.PI) / 180,
      (layFlatRotDeg[1] * Math.PI) / 180,
      (layFlatRotDeg[2] * Math.PI) / 180,
      "XYZ",
    );
    const rotMat = new THREE.Matrix4().makeRotationFromEuler(euler);
    const b = activePart?.bbox ?? [-48, -64, 0, 48, 64, 16];
    const box = new THREE.Box3(
      new THREE.Vector3(b[0], b[1], b[2]),
      new THREE.Vector3(b[3], b[4], b[5]),
    ).applyMatrix4(rotMat);
    const size = box.getSize(new THREE.Vector3());
    const center = box.getCenter(new THREE.Vector3());
    return {
      rotMat,
      partW: Math.max(18, size.x),
      partD: Math.max(18, size.y),
      partH: Math.max(6, size.z),
      cx: center.x,
      cy: center.y,
      minZ: box.min.z,
    };
  }, [activePart, layFlatRotDeg]);

  // The CoreXY chassis keeps a fixed studio footprint so the camera framing and the whole
  // prop (gantry, spool, OLED) stay composed — but the PEI plate itself is drawn at the
  // selected printer's *true aspect ratio*, scaled so its long axis fills the frame. A
  // 180 mm mini therefore reads square, an H2D reads visibly wider than deep, and any
  // keep-out pocket lands at its real proportional place on the plate.
  const PLATE_FRAME_MM = 192;
  const plateScale = PLATE_FRAME_MM / Math.max(1, bedMm[0], bedMm[1]);
  const bedW = bedMm[0] * plateScale;
  const bedD = bedMm[1] * plateScale;
  const frameH = 186;
  const halfW = bedW * 0.5 + 14;
  const halfD = bedD * 0.5 + 14;
  const bedTopZ = 16.0;

  // Auto-avoid color clash on PEI spring steel sheet
  const peiColor = useMemo(() => {
    const c = new THREE.Color(partColorHex);
    const isWarm = c.r > 0.35 && c.r > 1.35 * c.b;
    return isWarm ? "#3c4148" : "#b3965e";
  }, [partColorHex]);

  const peiTex = useMemo(() => createPeiTexture(peiColor), [peiColor]);
  useEffect(() => () => peiTex?.dispose(), [peiTex]);

  // Live OLED touchscreen CanvasTexture showing real layer count & temperatures
  const oledCanvas = useMemo(() => {
    if (typeof document === "undefined") return null;
    const c = document.createElement("canvas");
    c.width = 256;
    c.height = 128;
    const tex = new THREE.CanvasTexture(c);
    tex.colorSpace = THREE.SRGBColorSpace;
    return { canvas: c, tex };
  }, []);

  useEffect(() => () => oledCanvas?.tex.dispose(), [oledCanvas]);

  const partGeometry = useMemo(() => {
    if (!activePart) return null;
    const g = new THREE.BufferGeometry();
    g.setAttribute("position", new THREE.BufferAttribute(activePart.positions, 3));
    g.setAttribute("normal", new THREE.BufferAttribute(activePart.normals, 3));
    g.setIndex(new THREE.BufferAttribute(activePart.indices, 1));
    g.computeBoundingBox();
    return g;
  }, [activePart]);

  useEffect(() => () => partGeometry?.dispose(), [partGeometry]);

  // Soft radial Gaussian studio shadow under printer feet
  const printerShadowMat = useMemo(
    () =>
      new THREE.ShaderMaterial({
        transparent: true,
        depthWrite: false,
        vertexShader: `varying vec2 vUv; void main(){ vUv = uv * 2.0 - 1.0; gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0); }`,
        fragmentShader: `precision highp float; varying vec2 vUv; void main(){ float d = dot(vUv, vUv); float a = 0.24 * exp(-2.5 * d) * (1.0 - smoothstep(0.6, 1.0, d)); gl_FragColor = vec4(0.06, 0.05, 0.04, a); }`,
      }),
    [],
  );

  // Dynamic Z-clip plane in world space (keeps z <= clipZ)
  const clipPlane = useMemo(() => new THREE.Plane(new THREE.Vector3(0, 0, -1), 100), []);

  // Allocated once; rebuildTubePositions() rewrites its vertex buffers in place each frame.
  const ptfeGeometry = useMemo(
    () =>
      new THREE.TubeGeometry(
        new THREE.CubicBezierCurve3(
          new THREE.Vector3(0, 0, 0),
          new THREE.Vector3(0, 0, 40),
          new THREE.Vector3(0, 0, 80),
          new THREE.Vector3(0, 0, 120),
        ),
        18,
        1.45,
        PTFE_RADIAL,
        false,
      ),
    [],
  );
  useEffect(() => () => ptfeGeometry.dispose(), [ptfeGeometry]);

  const printedPartMat = useMemo(
    () =>
      createTactileCadMaterial({
        colorHex: partColorHex,
        materialKind: "pla",
        enableFdmLayers: true,
        layerHeightMm: 0.2,
        clippingPlanes: [clipPlane],
        studioMode: true,
      }),
    [partColorHex, clipPlane],
  );

  const { stencilBackMat, stencilFrontMat, infillCapMat } = useMemo(() => {
    const bMat = new THREE.MeshBasicMaterial({
      colorWrite: false,
      depthWrite: false,
      depthTest: false,
      side: THREE.BackSide,
      clippingPlanes: [clipPlane],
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
      clippingPlanes: [clipPlane],
      stencilWrite: true,
      stencilFunc: THREE.AlwaysStencilFunc,
      stencilFail: THREE.DecrementWrapStencilOp,
      stencilZFail: THREE.DecrementWrapStencilOp,
      stencilZPass: THREE.DecrementWrapStencilOp,
    });
    const capMat = new THREE.ShaderMaterial({
      vertexShader: PARALLAX_INFILL_VERT,
      fragmentShader: PARALLAX_INFILL_FRAG,
      uniforms: {
        uPartColor: { value: new THREE.Color(partColorHex) },
        uBeadMm: { value: 0.45 },
      },
      side: THREE.DoubleSide,
      stencilWrite: true,
      stencilRef: 0,
      stencilFunc: THREE.NotEqualStencilFunc,
      stencilFail: THREE.ZeroStencilOp,
      stencilZFail: THREE.ZeroStencilOp,
      stencilZPass: THREE.ZeroStencilOp,
    });
    return { stencilBackMat: bMat, stencilFrontMat: fMat, infillCapMat: capMat };
  }, [partColorHex, clipPlane]);

  // GPU hygiene: release every material this station owns on unmount / colour swap.
  useEffect(
    () => () => {
      stencilBackMat.dispose();
      stencilFrontMat.dispose();
      infillCapMat.dispose();
    },
    [stencilBackMat, stencilFrontMat, infillCapMat],
  );
  useEffect(() => () => printedPartMat.dispose(), [printedPartMat]);
  useEffect(() => () => printerShadowMat.dispose(), [printerShadowMat]);

  // Front frame posts start solid and smoothly fade to 0.14 across z in [0.05, 0.11],
  // so the camera-facing side NEVER occludes the growing print (Spec 06 3.1A).
  const FRONT_POST_MIN_OPACITY = 0.14;

  // Scratch matrices reused every frame (zero per-frame allocation).
  const scratch = useMemo(
    () => ({
      part: new THREE.Matrix4(),
      translate: new THREE.Matrix4(),
      recenter: new THREE.Matrix4(),
      curve: new THREE.CubicBezierCurve3(
        new THREE.Vector3(),
        new THREE.Vector3(),
        new THREE.Vector3(),
        new THREE.Vector3(),
      ),
    }),
    [],
  );

  // Reusable PTFE tube geometry: rebuilt in place each frame rather than reallocated.
  const ptfeSegments = 18;

  useFrame(() => {
    if (!active) return;

    // Piece progress is derived from the shared Build it clock so the printing animation
    // runs at full frame rate without a single React state update.
    const pieceProgress = Math.max(
      0,
      Math.min(1, buildClock.progress * totalParts - partIndex),
    );
    const z = pieceProgress;

    // Printing height progression (0..0.82 printing, 0.82..1.0 parabolic delivery to the mat).
    const isDelivering = pieceProgress >= 0.82;
    const printFrac = Math.max(0.12, Math.min(1.0, pieceProgress / 0.82));
    const deliverT = isDelivering ? Math.min(1, (pieceProgress - 0.82) / 0.18) : 0;
    const deliverEase = 1 - Math.pow(1 - deliverT, 3);
    const localPrintZ = printFrac * flatInfo.partH;

    // Dynamic Z clip plane makes the real CAD mesh grow layer-by-layer.
    clipPlane.constant = isDelivering ? 9999 : position[2] + bedTopZ + localPrintZ;

    // Front post fade-out window.
    const postOpacity =
      FRONT_POST_MIN_OPACITY +
      (1 - FRONT_POST_MIN_OPACITY) * (1 - Math.min(1, Math.max(0, (z - 0.05) / 0.06)));
    for (const m of frontPostMatsRef.current) {
      const mm = m as THREE.MeshStandardMaterial;
      if (mm && mm.opacity !== postOpacity) {
        mm.opacity = postOpacity;
        mm.transparent = postOpacity < 0.99;
      }
    }

    // Active part transform: growing flat on the PEI bed, or flying the parabolic delivery arc.
    const destLocalX = deliveryTargetWorld[0] - position[0];
    const destLocalY = deliveryTargetWorld[1] - position[1];
    const destLocalZ = deliveryTargetWorld[2] - position[2];
    const arcLift = Math.sin(deliverEase * Math.PI) * 92;
    scratch.part
      .makeTranslation(
        deliverEase * destLocalX,
        deliverEase * destLocalY,
        bedTopZ * (1 - deliverEase) + destLocalZ * deliverEase + arcLift,
      )
      .multiply(scratch.recenter.makeTranslation(-flatInfo.cx, -flatInfo.cy, -flatInfo.minZ))
      .multiply(flatInfo.rotMat);
    partMeshRef.current?.matrix.copy(scratch.part);
    stencilBackRef.current?.matrix.copy(scratch.part);
    stencilFrontRef.current?.matrix.copy(scratch.part);
    if (stencilBackRef.current) stencilBackRef.current.visible = !isDelivering;
    if (stencilFrontRef.current) stencilFrontRef.current.visible = !isDelivering;

    // Update live OLED touchscreen display
    if (oledCanvas) {
      const ctx = oledCanvas.canvas.getContext("2d");
      if (ctx) {
        const totalLayers = Math.max(24, Math.round(flatInfo.partH / 0.2));
        const curLayer = Math.min(totalLayers, Math.max(1, Math.round(printFrac * totalLayers)));
        ctx.fillStyle = "#0b111c";
        ctx.fillRect(0, 0, 256, 128);
        ctx.strokeStyle = "#1e293b";
        ctx.lineWidth = 3;
        ctx.strokeRect(4, 4, 248, 120);

        ctx.fillStyle = "#38bdf8";
        ctx.font = "bold 16px monospace";
        ctx.fillText(`PART ${partIndex + 1}/${totalParts} · ${partLabel.slice(0, 14)}`, 14, 28);

        ctx.fillStyle = "#e2e8f0";
        ctx.font = "600 18px monospace";
        ctx.fillText(`Layer ${curLayer}/${totalLayers}`, 14, 58);

        ctx.fillStyle = "#fb923c";
        ctx.font = "600 15px monospace";
        ctx.fillText(`210°C / 60°C`, 14, 84);

        // Progress bar
        ctx.fillStyle = "#1e293b";
        ctx.fillRect(14, 98, 228, 14);
        ctx.fillStyle = isDelivering ? "#22c55e" : "#38bdf8";
        ctx.fillRect(14, 98, Math.round(228 * printFrac), 14);

        oledCanvas.tex.needsUpdate = true;
      }
    }

    // Dynamic nozzle path tracing the active flat part footprint
    let headX = 0;
    let headY = 0;
    let headZ = bedTopZ + localPrintZ;

    if (!isDelivering) {
      const theta = printFrac * Math.PI * 22;
      const rMod = 0.55 + 0.38 * Math.sin(printFrac * Math.PI * 7);
      headX = Math.cos(theta) * Math.min(bedW * 0.4, flatInfo.partW * 0.42) * rMod;
      headY = Math.sin(theta) * Math.min(bedD * 0.4, flatInfo.partD * 0.42) * rMod;
    } else {
      // Park toolhead cleanly to rear-left corner during parabolic part delivery!
      headX = -halfW * 0.62 * deliverEase;
      headY = halfD * 0.58 * deliverEase;
      headZ = bedTopZ + flatInfo.partH + 14 + deliverEase * 28;
    }

    if (gantryYRef.current) gantryYRef.current.position.set(0, headY, headZ + 14);
    if (headRef.current) headRef.current.position.set(headX, headY, headZ);
    // Continuous, monotonically increasing spin — never snaps when the piece index rolls over.
    if (fanRef.current) fanRef.current.rotation.y += 11.0 * 0.0166;
    if (spoolRef.current) spoolRef.current.rotation.x = -9 * (partIndex + z * z);
    if (infillCapRef.current) {
      infillCapRef.current.position.z = bedTopZ + localPrintZ;
      infillCapRef.current.visible = !isDelivering && printFrac > 0.06;
    }
    if (moltenBeadRef.current) {
      moltenBeadRef.current.visible = !isDelivering;
      moltenBeadRef.current.position.set(headX, headY, bedTopZ + localPrintZ + 0.4);
    }

    // Glowing freshly-extruded perimeter bead: a closed outline at the current layer height
    // that fills in progressively as the nozzle traces the first-layer contour.
    if (perimeterBeadsRef.current) {
      const ring = perimeterBeadsRef.current;
      ring.visible = !isDelivering;
      if (!isDelivering) {
        const laid = printFrac * PERIMETER_BEADS;
        const rx = Math.max(6, flatInfo.partW * 0.5 - 0.6);
        const ry = Math.max(6, flatInfo.partD * 0.5 - 0.6);
        for (let i = 0; i < PERIMETER_BEADS; i++) {
          const a = (i / PERIMETER_BEADS) * Math.PI * 2;
          // Beads pop in sequence, then settle to their final extruded width.
          const pop = Math.max(0, Math.min(1, laid - i));
          const scale = 0.55 + 0.45 * pop;
          beadDummy.position.set(
            Math.cos(a) * rx,
            Math.sin(a) * ry,
            bedTopZ + localPrintZ + 0.12,
          );
          beadDummy.scale.set(pop > 0 ? scale : 0.0001, pop > 0 ? scale : 0.0001, pop > 0 ? scale * 0.5 : 0.0001);
          beadDummy.updateMatrix();
          ring.setMatrixAt(i, beadDummy.matrix);
        }
        ring.instanceMatrix.needsUpdate = true;
      }
    }

    // Dynamic cubic-Bezier PTFE guide tube, rebuilt *in place* by rewriting the existing
    // TubeGeometry's position buffer — no per-frame geometry allocation or GPU realloc.
    const tubeGeo = ptfeMeshRef.current?.geometry as THREE.TubeGeometry | undefined;
    if (tubeGeo?.parameters?.path) {
      scratch.curve.v0.set(halfW + 22, 0, frameH * 0.64);
      scratch.curve.v1.set(halfW + 14, headY * 0.3, frameH + 28);
      scratch.curve.v2.set(headX, headY, Math.max(frameH + 12, headZ + 46));
      scratch.curve.v3.set(headX, headY, headZ + 22);
      rebuildTubePositions(tubeGeo, scratch.curve, ptfeSegments, PTFE_RADIAL, 1.45);
    }
  });

  if (!active) return null;

  return (
    <group position={position}>
      {/* Soft Gaussian Studio Contact Shadow beneath Printer Feet */}
      <mesh position={[0, 0, 0.1]} material={printerShadowMat} renderOrder={-8}>
        <planeGeometry args={[halfW * 2.75, halfD * 2.75]} />
      </mesh>

      {/* 4 Rubber Vibration-Damping Feet */}
      {[
        [-halfW + 2, -halfD + 2],
        [halfW - 2, -halfD + 2],
        [-halfW + 2, halfD - 2],
        [halfW - 2, halfD - 2],
      ].map(([fx, fy], idx) => (
        <mesh key={idx} position={[fx, fy, 2.2]} rotation={[Math.PI * 0.5, 0, 0]}>
          <cylinderGeometry args={[7.5, 8.5, 4.4, 18]} />
          <meshStandardMaterial color="#181a1f" roughness={0.85} />
        </mesh>
      ))}

      {/* Sleek Chamfered Anodized CoreXY Base Chassis */}
      <mesh position={[0, 0, 8.5]} receiveShadow castShadow>
        <boxGeometry args={[halfW * 2 + 16, halfD * 2 + 16, 9.5]} />
        <meshStandardMaterial color="#23262d" roughness={0.38} metalness={0.68} />
      </mesh>
      {/* Brushed Aluminum Top Deck Trim Ring */}
      <mesh position={[0, 0, 13.4]}>
        <boxGeometry args={[halfW * 2 + 12, halfD * 2 + 12, 1.4]} />
        <meshStandardMaterial color="#3c424d" roughness={0.32} metalness={0.82} />
      </mesh>

      {/* 4× Beveled 2020 Anodized Aluminum V-Slot Vertical Extrusions + Corner Gussets */}
      {[
        [-halfW, halfD, 1.0],
        [halfW, halfD, 1.0],
        [-halfW, -halfD, FRONT_POST_MIN_OPACITY],
        [halfW, -halfD, FRONT_POST_MIN_OPACITY],
      ].map(([x, y, op], idx) => (
        <group key={idx} position={[x, y, 0]}>
          <mesh position={[0, 0, frameH * 0.5 + 8]}>
            <boxGeometry args={[8.5, 8.5, frameH]} />
            <meshStandardMaterial
              ref={(m) => {
                if (m && op < 0.99 && !frontPostMatsRef.current.includes(m)) {
                  frontPostMatsRef.current.push(m);
                }
              }}
              color="#2b3038"
              roughness={0.34}
              metalness={0.85}
              transparent={op < 0.99}
              opacity={op}
            />
          </mesh>
          {/* Recessed dark V-slot groove strip */}
          <mesh position={[0, 0, frameH * 0.5 + 8]}>
            <boxGeometry args={[9.0, 2.6, frameH - 2]} />
            <meshStandardMaterial
              ref={(m) => {
                if (m && op < 0.99 && !frontPostMatsRef.current.includes(m)) {
                  frontPostMatsRef.current.push(m);
                }
              }}
              color="#14171c"
              roughness={0.6}
              transparent={op < 0.99}
              opacity={op}
            />
          </mesh>
          {/* Top & Bottom anodized corner gusset brackets */}
          {op > 0.5 && (
            <>
              <mesh position={[x > 0 ? -7 : 7, 0, frameH + 2]}>
                <boxGeometry args={[10, 8.5, 10]} />
                <meshStandardMaterial color="#424954" roughness={0.3} metalness={0.88} />
              </mesh>
              <mesh position={[x > 0 ? -7 : 7, 0, 17]}>
                <boxGeometry args={[10, 8.5, 10]} />
                <meshStandardMaterial color="#424954" roughness={0.3} metalness={0.88} />
              </mesh>
            </>
          )}
        </group>
      ))}

      {/* Dual Shiny Chrome Z-Axis Leadscrews + Linear Guide Rods + Bronze Lead-Nuts */}
      {[-halfW + 12, halfW - 12].map((x, idx) => (
        <group key={`zrod-${idx}`}>
          <mesh position={[x, halfD - 6, frameH * 0.5 + 8]} rotation={[Math.PI * 0.5, 0, 0]}>
            <cylinderGeometry args={[2.6, 2.6, frameH - 6, 16]} />
            <meshStandardMaterial color="#d4dce6" roughness={0.16} metalness={0.96} />
          </mesh>
          <mesh position={[x, halfD - 15, frameH * 0.5 + 8]} rotation={[Math.PI * 0.5, 0, 0]}>
            <cylinderGeometry args={[2.2, 2.2, frameH - 6, 14]} />
            <meshStandardMaterial color="#b8c0cc" roughness={0.22} metalness={0.92} />
          </mesh>
          {/* Brass Trapezoidal Lead-Nut */}
          <mesh position={[x, halfD - 15, 22]} rotation={[Math.PI * 0.5, 0, 0]}>
            <cylinderGeometry args={[5.2, 5.2, 5, 16]} />
            <meshStandardMaterial color="#c99c42" roughness={0.28} metalness={0.9} />
          </mesh>
        </group>
      ))}

      {/* Top CoreXY Perimeter 2020 Rails */}
      <mesh position={[0, halfD, frameH + 8]}>
        <boxGeometry args={[halfW * 2 + 10, 8.5, 8.5]} />
        <meshStandardMaterial color="#2b3038" roughness={0.34} metalness={0.85} />
      </mesh>
      <mesh position={[0, -halfD, frameH + 8]}>
        <boxGeometry args={[halfW * 2 + 10, 8.5, 8.5]} />
        <meshStandardMaterial
          color="#2b3038"
          roughness={0.34}
          metalness={0.85}
          transparent
          opacity={FRONT_POST_MIN_OPACITY}
        />
      </mesh>
      {[-halfW, halfW].map((x, idx) => (
        <mesh key={`top-s-${idx}`} position={[x, 0, frameH + 8]}>
          <boxGeometry args={[8.5, halfD * 2, 8.5]} />
          <meshStandardMaterial color="#2b3038" roughness={0.34} metalness={0.85} />
        </mesh>
      ))}

      {/* Angled Front OLED Touchscreen Bezel with Live Print Status Canvas */}
      <group position={[halfW * 0.42, -halfD - 12, 8.5]} rotation={[0.52, 0, 0]}>
        <mesh castShadow>
          <boxGeometry args={[54, 24, 5]} />
          <meshStandardMaterial color="#171a20" roughness={0.28} metalness={0.5} />
        </mesh>
        <mesh position={[0, 0, 2.7]}>
          <planeGeometry args={[48, 19]} />
          <meshBasicMaterial map={oledCanvas?.tex ?? null} color="#ffffff" />
        </mesh>
      </group>

      {/* Adaptive Textured PEI Spring-Steel Build Plate + Curved Double-Ear Front Grip + 4 Red Knobs */}
      <mesh position={[0, 0, bedTopZ - 1.4]} receiveShadow>
        <boxGeometry args={[bedW, bedD, 2.8]} />
        <meshStandardMaterial
          color="#ffffff"
          map={peiTex}
          roughness={0.44}
          metalness={0.72}
        />
      </mesh>
      {/* Cutter Keep-Out Zone decals, scaled with the plate */}
      {excludeZones.map((zone, idx) => {
        const x0 = Math.min(zone[0], zone[2]) * plateScale;
        const x1 = Math.max(zone[0], zone[2]) * plateScale;
        const y0 = Math.min(zone[1], zone[3]) * plateScale;
        const y1 = Math.max(zone[1], zone[3]) * plateScale;
        return (
          <KeepOutDecal
            key={`keepout-${idx}`}
            centerMm={[(x0 + x1) * 0.5 - bedW * 0.5, (y0 + y1) * 0.5 - bedD * 0.5]}
            sizeMm={[Math.max(2, x1 - x0), Math.max(2, y1 - y0)]}
            z={bedTopZ + 0.06}
          />
        );
      })}

      {/* Curved Double-Ear Front Spring-Steel Grip Tabs */}
      {[-28, 28].map((gx, idx) => (
        <mesh key={`grip-${idx}`} position={[gx, -bedD * 0.5 - 5.5, bedTopZ - 1.4]} rotation={[Math.PI * 0.5, 0, 0]}>
          <cylinderGeometry args={[9, 9, 2.2, 18]} />
          <meshStandardMaterial color={peiColor} roughness={0.4} metalness={0.76} />
        </mesh>
      ))}
      <mesh position={[0, -bedD * 0.5 - 4.5, bedTopZ - 1.4]}>
        <boxGeometry args={[56, 9, 2.2]} />
        <meshStandardMaterial color={peiColor} roughness={0.4} metalness={0.76} />
      </mesh>
      {/* 4 Knurled Anodized Red Leveling Knobs */}
      {[
        [-bedW * 0.42, -bedD * 0.42],
        [bedW * 0.42, -bedD * 0.42],
        [-bedW * 0.42, bedD * 0.42],
        [bedW * 0.42, bedD * 0.42],
      ].map(([kx, ky], idx) => (
        <mesh key={idx} position={[kx, ky, 11.2]} rotation={[Math.PI * 0.5, 0, 0]}>
          <cylinderGeometry args={[7.0, 7.0, 4.0, 20]} />
          <meshStandardMaterial color="#d43535" roughness={0.32} metalness={0.45} />
        </mesh>
      ))}
      {/* Matching-Color Front Purge Line */}
      <mesh position={[0, -bedD * 0.44, bedTopZ + 0.38]}>
        <boxGeometry args={[bedW * 0.56, 2.2, 0.75]} />
        <meshStandardMaterial color={partColorHex} roughness={0.36} />
      </mesh>

      {/* REAL Clipped CAD Part Mesh Growing Layer-by-Layer FLAT + 3D Parallax Infill Cross-Section Cap */}
      {partGeometry && (
        <group>
          <mesh
            ref={partMeshRef}
            geometry={partGeometry}
            material={printedPartMat}
            matrixAutoUpdate={false}
            castShadow
            receiveShadow
          />
          <mesh
            ref={stencilBackRef}
            geometry={partGeometry}
            material={stencilBackMat}
            matrixAutoUpdate={false}
            renderOrder={16}
          />
          <mesh
            ref={stencilFrontRef}
            geometry={partGeometry}
            material={stencilFrontMat}
            matrixAutoUpdate={false}
            renderOrder={17}
          />
          <mesh
            ref={infillCapRef}
            position={[0, 0, bedTopZ]}
            material={infillCapMat}
            renderOrder={18}
          >
            <planeGeometry args={[bedW * 0.94, bedD * 0.94]} />
          </mesh>
        </group>
      )}

      {/* Glowing Freshly Extruded Molten Bead directly under the Nozzle */}
      <mesh ref={moltenBeadRef} visible={false}>
        <sphereGeometry args={[2.1, 12, 10]} />
        <meshBasicMaterial color="#ff9d47" />
      </mesh>

      {/* Glowing Extruded First-Layer Perimeter Bead Outline (fills in as the nozzle traces it) */}
      <instancedMesh ref={perimeterBeadsRef} args={[undefined, undefined, PERIMETER_BEADS]} visible={false}>
        <sphereGeometry args={[0.95, 8, 6]} />
        <meshStandardMaterial
          color={partColorHex}
          emissive="#ff8c3a"
          emissiveIntensity={0.85}
          roughness={0.3}
        />
      </instancedMesh>

      {/* Moving Y-Axis CoreXY Dual-Rod Linear Gantry */}
      <group ref={gantryYRef} position={[0, 0, 56]}>
        <mesh position={[0, -3.5, 0]} rotation={[0, 0, Math.PI * 0.5]}>
          <cylinderGeometry args={[2.2, 2.2, halfW * 2 - 8, 14]} />
          <meshStandardMaterial color="#d0d8e2" roughness={0.18} metalness={0.95} />
        </mesh>
        <mesh position={[0, 3.5, 0]} rotation={[0, 0, Math.PI * 0.5]}>
          <cylinderGeometry args={[2.2, 2.2, halfW * 2 - 8, 14]} />
          <meshStandardMaterial color="#d0d8e2" roughness={0.18} metalness={0.95} />
        </mesh>
        {[-halfW + 4, halfW - 4].map((cx, i) => (
          <mesh key={i} position={[cx, 0, 0]}>
            <boxGeometry args={[9, 16, 12]} />
            <meshStandardMaterial color="#2a2f38" roughness={0.42} />
          </mesh>
        ))}
      </group>

      {/* Hotend Printhead: Machined Brass Nozzle + Heater Block + 5 Red Fins + 9-Blade Fan + Toolhead LED */}
      <group ref={headRef} position={[0, 0, 44]}>
        {/* Turned Hex Brass Nozzle */}
        <mesh position={[0, 0, 2.2]} rotation={[Math.PI * 0.5, 0, 0]}>
          <cylinderGeometry args={[2.2, 0.45, 4.6, 6]} />
          <meshStandardMaterial color="#d8aa45" roughness={0.22} metalness={0.95} />
        </mesh>
        {/* Machined Aluminum Heater Block */}
        <mesh position={[0, 0, 6.8]}>
          <boxGeometry args={[13.5, 13.5, 5.8]} />
          <meshStandardMaterial color="#c8ced6" roughness={0.26} metalness={0.92} />
        </mesh>
        {/* 5 Red Anodized Heatsink Fins */}
        {[0, 1, 2, 3, 4].map((fin) => (
          <mesh key={fin} position={[0, 0, 11.8 + fin * 2.2]}>
            <cylinderGeometry args={[6.8, 6.8, 1.15, 20]} />
            <meshStandardMaterial color="#d13232" roughness={0.28} metalness={0.82} />
          </mesh>
        ))}
        {/* Toolhead Shroud + Glowing Inspection LED */}
        <mesh position={[0, 4.5, 16]}>
          <boxGeometry args={[22, 16.5, 20]} />
          <meshStandardMaterial color="#20242a" roughness={0.42} />
        </mesh>
        <mesh position={[0, -5.5, 8.2]}>
          <boxGeometry args={[10, 2.2, 1.8]} />
          <meshBasicMaterial color="#fff8e1" />
        </mesh>
        <pointLight position={[0, -4, 6]} color="#fff2d6" intensity={0.75} distance={75} decay={2} />

        {/* Spinning 9-Blade Axial Cooling Fan */}
        <group ref={fanRef} position={[0, -7.8, 16]}>
          <mesh rotation={[Math.PI * 0.5, 0, 0]}>
            <cylinderGeometry args={[3.4, 3.4, 2.2, 16]} />
            <meshStandardMaterial color="#15171b" roughness={0.4} />
          </mesh>
          {Array.from({ length: 9 }).map((_, b) => {
            const ang = (b / 9) * Math.PI * 2;
            return (
              <mesh
                key={b}
                position={[Math.cos(ang) * 5.4, 0, Math.sin(ang) * 5.4]}
                rotation={[0.45, -ang, 0]}
              >
                <boxGeometry args={[5.0, 0.75, 1.7]} />
                <meshStandardMaterial color="#383e48" roughness={0.38} />
              </mesh>
            );
          })}
        </group>
      </group>

      {/* Rotating 6-Spoke Filament Spool mounted on side holder */}
      <group ref={spoolRef} position={[halfW + 22, 0, frameH * 0.64]}>
        {[-12, 12].map((dx, i) => (
          <mesh key={i} position={[dx, 0, 0]} rotation={[0, 0, Math.PI * 0.5]}>
            <cylinderGeometry args={[38, 38, 2.4, 32]} />
            <meshStandardMaterial color="#202329" roughness={0.46} />
          </mesh>
        ))}
        <mesh rotation={[0, 0, Math.PI * 0.5]}>
          <cylinderGeometry args={[33, 33, 21, 32]} />
          <meshStandardMaterial color={partColorHex} roughness={0.34} />
        </mesh>
        {Array.from({ length: 6 }).map((_, s) => (
          <mesh key={s} position={[13.4, 0, 0]} rotation={[(s / 6) * Math.PI, 0, 0]}>
            <boxGeometry args={[1.3, 66, 3.2]} />
            <meshStandardMaterial color="#4a515d" roughness={0.38} />
          </mesh>
        ))}
      </group>

      {/* Dynamic Cubic Bezier PTFE Guide Tube (buffers rewritten in place every frame) */}
      <mesh ref={ptfeMeshRef} geometry={ptfeGeometry}>
        <meshStandardMaterial color="#e8edf2" roughness={0.32} transparent opacity={0.86} />
      </mesh>
    </group>
  );
}
