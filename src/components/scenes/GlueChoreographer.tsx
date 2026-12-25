"use client";

// Spec 06 §3.3 + Pass 5 Visual Craft Upgrade:
// Automated Glue Bottle Choreography:
// - 24-direction 4-cone unoccluded approach vector search
// - Crisp 4-segment Lathe glue bottle (orange tapered nozzle #e8772e, warm cream body #fbfaf6, vibrant cobalt blue label #3b76cc + cap collar)
// - 70 glossy instanced CA glue droplets (MeshPhysicalMaterial clearcoat 1.0) popping sequentially along the joint path

import { useEffect, useMemo, useRef } from "react";
import * as THREE from "three";
import { useFrame } from "@react-three/fiber";
import { buildClock } from "./BuildClock";

const BEAD_COUNT = 70;

export function searchUnoccludedApproach24(
  contactCenter: THREE.Vector3,
  obstacleCenter: THREE.Vector3,
  preferredNormal: THREE.Vector3,
): THREE.Vector3 {
  const elevations = [0.22, 0.85, 2.2];
  const ideal = preferredNormal
    .clone()
    .multiplyScalar(0.8)
    .add(new THREE.Vector3(0.45, -0.45, 0.95))
    .normalize();

  let bestDir = ideal.clone();
  let bestScore = -Infinity;

  for (const ez of elevations) {
    for (let k = 0; k < 8; k++) {
      const a = (k / 8) * Math.PI * 2;
      const cand = new THREE.Vector3(Math.cos(a), Math.sin(a), ez).normalize();

      let hits = 0;
      const toObs = obstacleCenter.clone().sub(contactCenter);
      const proj = toObs.dot(cand);
      if (proj > 2 && proj < 95) {
        const perp = toObs.clone().addScaledVector(cand, -proj).length();
        if (perp < 28) hits += 2;
        else if (perp < 42) hits += 1;
      }

      const score = cand.dot(ideal) - hits * 0.9;
      if (score > bestScore) {
        bestScore = score;
        bestDir = cand;
      }
    }
  }

  return bestDir;
}

interface GlueChoreographerProps {
  active: boolean;
  contactCenter: [number, number, number];
  contactRadiusMm?: number;
  partColorHex?: string;
}

export function GlueChoreographer({
  active,
  contactCenter,
  contactRadiusMm = 14,
  partColorHex = "#c4694b",
}: GlueChoreographerProps) {
  const bottleRef = useRef<THREE.Group>(null);
  const beadsRef = useRef<THREE.InstancedMesh>(null);

  const { pathPoints, approachDir, beadColor } = useMemo(() => {
    const center = new THREE.Vector3(...contactCenter);
    const pts: THREE.Vector3[] = [];
    for (let i = 0; i < BEAD_COUNT; i++) {
      const theta = (i / BEAD_COUNT) * Math.PI * 2;
      const r = contactRadiusMm * (0.88 + 0.12 * Math.sin(theta * 3));
      pts.push(
        new THREE.Vector3(
          center.x + Math.cos(theta) * r,
          center.y + Math.sin(theta) * r * 0.65,
          center.z + 1.0,
        ),
      );
    }
    const dir = searchUnoccludedApproach24(
      center,
      new THREE.Vector3(center.x, center.y - 18, Math.max(0, center.z - 22)),
      new THREE.Vector3(0.45, -0.35, 0.9).normalize(),
    );

    const col = new THREE.Color(partColorHex);
    const lum = 0.2126 * col.r + 0.7152 * col.g + 0.0722 * col.b;
    const bCol = lum > 0.45 ? "#92b4f4" : "#eef6ff";

    return { pathPoints: pts, approachDir: dir, beadColor: bCol };
  }, [contactCenter, contactRadiusMm, partColorHex]);

  // 4-part high-craft Lathe geometries for blue/white/orange CA glue bottle
  const bottleGeos = useMemo(() => {
    // 1. Orange precision applicator nozzle tip (tip at local origin -> +Z)
    const tip = new THREE.LatheGeometry(
      [
        new THREE.Vector2(0.55, 0),
        new THREE.Vector2(1.6, 10),
        new THREE.Vector2(4.6, 19),
        new THREE.Vector2(6.0, 21),
      ],
      24,
    );
    tip.rotateX(Math.PI * 0.5);

    // 2. Ribbed orange collar ring
    const collar = new THREE.CylinderGeometry(6.4, 6.4, 4.2, 24);
    collar.rotateX(Math.PI * 0.5);
    collar.translate(0, 0, 22.5);

    // 3. Smooth cream squeezable bottle body
    const body = new THREE.LatheGeometry(
      [
        new THREE.Vector2(6.0, 24),
        new THREE.Vector2(10.8, 30),
        new THREE.Vector2(11.6, 58),
        new THREE.Vector2(10.6, 63),
        new THREE.Vector2(0.1, 63),
      ],
      28,
    );
    body.rotateX(Math.PI * 0.5);

    // 4. Crisp blue wrap-around brand label band
    const label = new THREE.CylinderGeometry(11.82, 11.82, 20, 28, 1, true);
    label.rotateX(Math.PI * 0.5);
    label.translate(0, 0, 44);

    return { tip, collar, body, label };
  }, []);

  useEffect(
    () => () => {
      bottleGeos.tip.dispose();
      bottleGeos.collar.dispose();
      bottleGeos.body.dispose();
      bottleGeos.label.dispose();
    },
    [bottleGeos],
  );

  const dummy = useMemo(() => new THREE.Object3D(), []);
  const upZ = useMemo(() => new THREE.Vector3(0, 0, 1), []);
  const bottleQuat = useMemo(
    () => new THREE.Quaternion().setFromUnitVectors(upZ, approachDir),
    [upZ, approachDir],
  );

  useFrame(() => {
    if (!active) return;
    // Read the shared Build it frame clock rather than a React prop, so the 70-droplet
    // deposition animation never forces a re-render.
    const progress = buildClock.progress;

    // Glue timing synchronized with Step 4: [0.22..0.38] swoop in, [0.38..0.88] deposit glossy beads, [0.88..1.0] retract
    const localG = Math.max(0, Math.min(1, (progress - 0.22) / 0.78));

    if (bottleRef.current) {
      let tipPos: THREE.Vector3;
      let scale = 1.0;

      if (progress < 0.22) {
        scale = 0.001;
        tipPos = pathPoints[0].clone().addScaledVector(approachDir, 60);
      } else if (localG < 0.18) {
        const t = localG / 0.18;
        const ease = 1 - Math.pow(1 - t, 3);
        tipPos = pathPoints[0].clone().addScaledVector(approachDir, (1 - ease) * 52);
        scale = 0.3 + 0.7 * ease;
      } else if (localG <= 0.86) {
        const f = (localG - 0.18) / 0.68;
        const idxF = f * (BEAD_COUNT - 1);
        const i0 = Math.min(BEAD_COUNT - 1, Math.floor(idxF));
        const i1 = Math.min(BEAD_COUNT - 1, i0 + 1);
        tipPos = pathPoints[i0].clone().lerp(pathPoints[i1], idxF - i0);
      } else {
        const t = (localG - 0.86) / 0.14;
        const ease = t * t;
        tipPos = pathPoints[BEAD_COUNT - 1].clone().addScaledVector(approachDir, ease * 58);
        scale = Math.max(0.01, 1 - ease);
      }

      bottleRef.current.position.copy(tipPos);
      bottleRef.current.quaternion.copy(bottleQuat);
      bottleRef.current.scale.setScalar(scale);
    }

    if (beadsRef.current) {
      const pressFade = localG > 0.92 ? Math.max(0.35, 1 - (localG - 0.92) / 0.08) : 1;
      for (let i = 0; i < BEAD_COUNT; i++) {
        const beadTime = 0.18 + 0.68 * (i / (BEAD_COUNT - 1));
        const pop = Math.max(0, Math.min(1, (localG - beadTime + 0.03) / 0.04));
        const r = 2.05 * pop * pressFade;
        dummy.position.copy(pathPoints[i]);
        dummy.scale.set(r, r, r * 0.76);
        dummy.updateMatrix();
        beadsRef.current.setMatrixAt(i, dummy.matrix);
      }
      beadsRef.current.instanceMatrix.needsUpdate = true;
    }
  });

  if (!active) return null;

  return (
    <group>
      {/* Procedural 4-segment Lathe Craft Glue Bottle (Orange tip + Cream body + Blue label) */}
      <group ref={bottleRef}>
        <mesh geometry={bottleGeos.tip} castShadow>
          <meshPhysicalMaterial color="#ea762c" roughness={0.28} clearcoat={0.5} />
        </mesh>
        <mesh geometry={bottleGeos.collar} castShadow>
          <meshPhysicalMaterial color="#d4601b" roughness={0.34} />
        </mesh>
        <mesh geometry={bottleGeos.body} castShadow>
          <meshPhysicalMaterial color="#fbfaf6" roughness={0.32} clearcoat={0.35} />
        </mesh>
        <mesh geometry={bottleGeos.label}>
          <meshPhysicalMaterial color="#3670c8" roughness={0.36} clearcoat={0.4} side={THREE.DoubleSide} />
        </mesh>
      </group>

      {/* 70 Glossy Instanced CA Glue Droplets */}
      <instancedMesh ref={beadsRef} args={[undefined, undefined, BEAD_COUNT]}>
        <sphereGeometry args={[1, 12, 10]} />
        <meshPhysicalMaterial
          color={beadColor}
          roughness={0.08}
          clearcoat={1.0}
          clearcoatRoughness={0.05}
          emissive="#6aa0ff"
          emissiveIntensity={0.28}
        />
      </instancedMesh>
    </group>
  );
}
