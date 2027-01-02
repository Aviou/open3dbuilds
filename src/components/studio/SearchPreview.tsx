"use client";
import { useMemo, useRef, useState, type ComponentRef } from "react";
import { Canvas, useThree } from "@react-three/fiber";
import { GizmoHelper, GizmoViewport, OrbitControls } from "@react-three/drei";
import { Box3, DoubleSide, Matrix4, Vector3 } from "three";
import { Maximize } from "lucide-react";
import { WebglErrorBoundary } from "@/components/viewport/WebglErrorBoundary";
import { fmt, type Inspection, type Motion } from "@/lib/design/search";

type Props = { model: Inspection; motion: Motion[]; selected: number; select: (id: number) => void };
const palette = ["#5ad6cf", "#8ab4ff", "#ab98ff", "#8fdaab", "#f79bb6", "#a7d7e9"];
const color = (id: number, selected: number) =>
  id === selected ? "#ffbb53" : palette[(id - 1) % palette.length];
const axes = { x: new Vector3(1, 0, 0), y: new Vector3(0, 1, 0), z: new Vector3(0, 0, 1) };
const finite = (x: number) => Number.isFinite(x) && Math.abs(x) <= 10000;

function valid(m: Motion, count: number) {
  return (
    m &&
    Object.hasOwn(axes, m.axis) &&
    Number.isInteger(m.samples) &&
    m.samples >= 2 &&
    m.samples <= 21 &&
    Array.isArray(m.parts) &&
    m.parts.length > 0 &&
    m.parts.length <= count &&
    m.parts.every((id) => Number.isInteger(id) && id >= 1 && id <= count) &&
    new Set(m.parts).size === m.parts.length &&
    finite(m.travel) &&
    m.travel !== 0 &&
    ((m.kind === "slide" && m.pivot === undefined) ||
      (m.kind === "rotate" &&
        Math.abs(m.travel) <= 360 &&
        Array.isArray(m.pivot) &&
        m.pivot.length === 3 &&
        m.pivot.every(finite)))
  );
}

// Match design_search.at_pose. Every next transform acts in the fixed world
// frame and is applied to the already moved solid, including its translation.
function transforms(count: number, moves: Motion[], fraction: number) {
  const frames = Array.from({ length: count }, () => new Matrix4());
  for (const move of moves) {
    const vector = axes[move.axis],
      distance = move.travel * fraction;
    const transform = new Matrix4();
    if (move.kind === "slide") {
      transform.makeTranslation(vector.clone().multiplyScalar(distance));
    } else {
      const pivot = new Vector3().fromArray(move.pivot!);
      transform
        .makeTranslation(pivot)
        .multiply(new Matrix4().makeRotationAxis(vector, (distance * Math.PI) / 180))
        .multiply(new Matrix4().makeTranslation(pivot.negate()));
    }
    for (const id of move.parts) frames[id - 1].premultiply(transform);
  }
  return frames;
}

function trajectory(model: Inspection, motion: Motion[]) {
  const count = model.parts.length;
  const validMoves = motion.slice(0, 8).filter((m) => valid(m, count));
  const samples = validMoves[0]?.samples ?? 1;
  const moves = validMoves.filter((m) => m.samples === samples);
  const frames = Array.from({ length: samples }, (_, i) =>
    transforms(count, moves, samples > 1 ? i / (samples - 1) : 0),
  );
  const bounds = new Box3();
  // Keep the entire sequence in frame, even when a part leaves the original envelope.
  for (const frame of frames) {
    for (const p of model.parts) {
      const box = new Box3(new Vector3().fromArray(p.min), new Vector3().fromArray(p.max));
      bounds.union(box.applyMatrix4(frame[p.id - 1]));
    }
  }
  return {
    frames,
    center: bounds.getCenter(new Vector3()),
    radius: bounds.getSize(new Vector3()).length() / 2 || 1,
    floor: bounds.min.z,
    ignored: moves.length !== motion.length,
  };
}

function Scene({
  model,
  selected,
  select,
  pose,
  motionPath,
}: Omit<Props, "motion"> & { pose: number; motionPath: ReturnType<typeof trajectory> }) {
  const aspect = useThree((s) => Math.min(1, s.size.width / Math.max(1, s.size.height)));
  const { center, radius, frames, floor } = motionPath;
  const meshes = useMemo(
    () =>
      model.parts.map((p, i) => {
        const data = model.preview?.[i];
        return {
          id: p.id,
          mid: new Vector3().fromArray(p.min).add(new Vector3().fromArray(p.max)).multiplyScalar(0.5),
          size: p.size,
          geometry: data
            ? { vertices: new Float32Array(data.xyz), indices: new Uint32Array(data.indices) }
            : null,
        };
      }),
    [model],
  );
  return (
    <>
      <ambientLight intensity={0.82} />
      <directionalLight position={[4, -6, 8]} intensity={2.2} />
      <directionalLight position={[-5, 4, 3]} intensity={1.25} />
      <group scale={aspect / radius}>
        <group position={[-center.x, -center.y, -center.z]}>
          <gridHelper
            args={[radius * 2.7, 18, "#314963", "#1c334b"]}
            position={[center.x, center.y, floor - radius * 0.03]}
            rotation={[Math.PI / 2, 0, 0]}
          />
          {meshes.map(({ id, geometry, mid, size }) => (
            <group key={id} matrixAutoUpdate={false} matrix={frames[pose][id - 1]}>
              <mesh
                position={geometry ? [0, 0, 0] : mid}
                onClick={(e) => {
                  if (e.delta > 5) return;
                  e.stopPropagation();
                  select(id);
                }}
              >
                {geometry ? (
                  <bufferGeometry>
                    <bufferAttribute attach="attributes-position" args={[geometry.vertices, 3]} />
                    <bufferAttribute attach="index" args={[geometry.indices, 1]} />
                  </bufferGeometry>
                ) : (
                  <boxGeometry args={[size[0], size[1], size[2]]} />
                )}
                <meshStandardMaterial
                  side={DoubleSide}
                  color={color(id, selected)}
                  flatShading
                  emissive={id === selected ? "#512b0e" : "#000000"}
                  roughness={0.66}
                  metalness={0.1}
                  transparent={!geometry}
                  opacity={geometry ? 1 : 0.5}
                />
              </mesh>
            </group>
          ))}
        </group>
      </group>
      <GizmoHelper alignment="bottom-left" margin={[45, 45]}>
        <GizmoViewport
          scale={0.65}
          axisColors={["#ff8585", "#5de8ae", "#82baff"]}
          labelColor="#0d1f33"
          hideNegativeAxes
          disabled
        />
      </GizmoHelper>
    </>
  );
}

export function SearchPreview({ model, motion, selected, select }: Props) {
  const path = useMemo(() => trajectory(model, motion), [model, motion]);
  const [sample, setSample] = useState(0);
  const controls = useRef<ComponentRef<typeof OrbitControls>>(null);
  const samples = path.frames.length;
  const pose = Math.min(sample, samples - 1);
  const current = model.parts.find((p) => p.id === selected);
  if (!model.parts.length) return null;
  return (
    <section
      aria-label="Assembly preview"
      className="overflow-hidden rounded-xl border border-slate-700 bg-[#0d1d30] text-xs text-slate-100"
    >
      <div className="flex items-center justify-between gap-2 px-3 pt-2">
        <span className="font-semibold">
          {model.preview ? "3D assembly" : "Bounding boxes only"} · {model.parts.length}{" "}
          {model.parts.length === 1 ? "solid" : "solids"}
        </span>
        <button
          type="button"
          className="flex items-center gap-1.5 rounded-md bg-slate-700 px-2 py-1.5 text-white hover:bg-slate-600"
          onClick={() => controls.current?.reset()}
        >
          <Maximize size={13} />
          Fit view
        </button>
      </div>
      <div className="relative h-[clamp(210px,32dvh,360px)] touch-none">
        <WebglErrorBoundary>
          <Canvas
            frameloop="demand"
            dpr={[1, 2]}
            camera={{ position: [2.4, -2.5, 1.9], up: [0, 0, 1], fov: 36, near: 0.001, far: 100 }}
          >
            <OrbitControls makeDefault ref={controls} minDistance={0.08} maxDistance={25} />
            <Scene model={model} selected={selected} select={select} motionPath={path} pose={pose} />
          </Canvas>
        </WebglErrorBoundary>
        <span className="pointer-events-none absolute bottom-2 right-3 text-[11px] text-slate-300">
          Drag to orbit · Tap to select
        </span>
      </div>
      <div className="space-y-2 border-t border-slate-700 px-3 py-2.5">
        {samples > 1 && (
          <label className="flex items-center gap-3">
            <span className="shrink-0 tabular-nums">
              Pose {pose + 1} / {samples}
            </span>
            <input
              aria-label="Motion sample"
              type="range"
              min={0}
              max={samples - 1}
              step={1}
              value={pose}
              className="min-w-0 flex-1 accent-teal-300"
              onChange={(e) => setSample(e.currentTarget.valueAsNumber)}
            />
          </label>
        )}
        {path.ignored && (
          <p className="text-amber-300">Incomplete or inconsistent motions omitted from this preview.</p>
        )}
        <div role="group" aria-label="Select solid" className="flex max-h-24 flex-wrap gap-1.5 overflow-auto">
          {model.parts.map((p) => (
            <button
              key={p.id}
              type="button"
              aria-pressed={p.id === selected}
              aria-label={"Solid " + p.id}
              className={
                "inline-flex min-w-10 items-center justify-center gap-1.5 rounded-md border px-2 py-1.5 tabular-nums " +
                (p.id === selected
                  ? "border-amber-300 bg-amber-200/10"
                  : "border-slate-600 hover:bg-slate-700")
              }
              onClick={() => select(p.id)}
            >
              <span className="h-2 w-2 rounded-full" style={{ background: color(p.id, selected) }} />
              {p.id}
            </button>
          ))}
        </div>
        {current && (
          <p className="text-slate-300">
            Solid {current.id} at rest · {current.size.map(fmt).join(" × ")} mm
          </p>
        )}
      </div>
    </section>
  );
}
