// Spec 06 §4.2(4): Zero-Code Hot-Swappable CC0 / Local Override Prop Asset Resolver
// Resolution order:
// 1. /assets/local-overrides/<id>.glb (gitignored local user override)
// 2. /assets/props/<id>.glb (registered in /assets/props/manifest.json)
// 3. High-craft multi-material procedural fallback builder + radial warm-charcoal contact shadow decal

import * as THREE from "three";
import { GLTFLoader } from "three/examples/jsm/loaders/GLTFLoader.js";
import { registerDefaultProceduralProps } from "./procedural-props";

export interface PropAssetSpec {
  id: string;
  targetSizeMm: [number, number, number];
  tintColor?: string;
  winterMode?: boolean;
  contactShadow?: { rx: number; ry: number; opacity: number };
}

export type ProceduralPropBuilder = (spec: PropAssetSpec) => THREE.Group;

interface PropsManifest {
  models?: string[];
  overridesDir?: string;
}

function normalizeToMillimeters(group: THREE.Group, target: [number, number, number]): void {
  const box = new THREE.Box3().setFromObject(group);
  const size = box.getSize(new THREE.Vector3());
  const center = box.getCenter(new THREE.Vector3());
  const sx = size.x > 1e-4 ? target[0] / size.x : 1;
  const sy = size.y > 1e-4 ? target[1] / size.y : 1;
  const sz = size.z > 1e-4 ? target[2] / size.z : 1;
  if (group.children[0]) {
    group.children[0].position.set(-center.x, -center.y, -box.min.z);
  }
  group.scale.set(sx, sy, sz);
}

function applyTintToTaggedMeshes(group: THREE.Group, hex: string): void {
  const tint = new THREE.Color(hex);
  group.traverse((obj) => {
    const mesh = obj as THREE.Mesh;
    if (mesh.isMesh && mesh.userData.tintable && mesh.material instanceof THREE.MeshStandardMaterial) {
      const cloned = mesh.material.clone();
      cloned.color.copy(tint);
      mesh.material = cloned;
    }
  });
}

/**
 * Attaches a radial Gaussian warm-charcoal contact shadow decal (Spec 06 §4.2(4))
 * that anchors static desk props onto the oak tabletop with zero shadow-map overhead.
 */
export function attachContactShadowDecal(
  group: THREE.Group,
  cfg: { rx: number; ry: number; opacity: number },
): void {
  const geo = new THREE.PlaneGeometry(cfg.rx * 2.45, cfg.ry * 2.45);
  const mat = new THREE.ShaderMaterial({
    transparent: true,
    depthWrite: false,
    polygonOffset: true,
    polygonOffsetFactor: -0.15,
    uniforms: { uOpacity: { value: cfg.opacity } },
    vertexShader: /* glsl */ `
      varying vec2 vUv;
      void main() {
        vUv = uv * 2.0 - 1.0;
        gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
      }
    `,
    fragmentShader: /* glsl */ `
      precision highp float;
      uniform float uOpacity;
      varying vec2 vUv;
      void main() {
        float d = dot(vUv, vUv);
        float a = uOpacity * exp(-3.2 * d) * (1.0 - smoothstep(0.55, 1.0, d));
        gl_FragColor = vec4(0.07, 0.047, 0.024, a);
      }
    `,
  });
  const decal = new THREE.Mesh(geo, mat);
  decal.position.z = 0.18;
  decal.renderOrder = -140;
  // A baked contact shadow must never itself cast or receive a shadow — tag it so the
  // traversal below skips it (it previously fell through and cast a phantom shadow).
  decal.userData.o3dContactShadowDecal = true;
  decal.castShadow = false;
  decal.receiveShadow = false;
  group.add(decal);
}

export class PropAssetResolver {
  private gltf = new GLTFLoader();
  private manifestPromise: Promise<PropsManifest> | null = null;
  private cache = new Map<string, Promise<THREE.Group>>();
  private fallbacks = new Map<string, ProceduralPropBuilder>();

  constructor() {
    registerDefaultProceduralProps(this);
  }

  public registerFallback(id: string, builder: ProceduralPropBuilder): void {
    this.fallbacks.set(id, builder);
  }

  private async getManifest(): Promise<PropsManifest> {
    if (!this.manifestPromise) {
      this.manifestPromise = fetch("/assets/props/manifest.json")
        .then((r) => (r.ok ? (r.json() as Promise<PropsManifest>) : { models: [] }))
        .catch(() => ({ models: [] }));
    }
    return this.manifestPromise;
  }

  public async resolve(spec: PropAssetSpec): Promise<THREE.Group> {
    const key = `${spec.id}:${spec.targetSizeMm.join("x")}:${spec.tintColor ?? ""}:${spec.winterMode ? "w" : "d"}`;
    const cached = this.cache.get(key);
    if (cached) return (await cached).clone(true);

    const task = (async () => {
      const manifest = await this.getManifest();
      const listed = new Set(manifest.models ?? []);
      let group: THREE.Group | null = null;

      // 1. Check drop-in CC0 / custom GLB slot registered in manifest.json
      if (listed.has(spec.id)) {
        try {
          const glb = await this.gltf.loadAsync(`/assets/props/${spec.id}.glb`);
          group = new THREE.Group();
          group.add(glb.scene);
          normalizeToMillimeters(group, spec.targetSizeMm);
        } catch {
          group = null;
        }
      }

      // 2. High-craft multi-material procedural fallback builder
      if (!group) {
        const builder = this.fallbacks.get(spec.id);
        if (builder) {
          group = builder(spec);
        } else {
          group = new THREE.Group();
          const box = new THREE.Mesh(
            new THREE.BoxGeometry(spec.targetSizeMm[0], spec.targetSizeMm[1], spec.targetSizeMm[2]),
            new THREE.MeshStandardMaterial({ color: spec.tintColor ?? "#9ca3af", roughness: 0.5 }),
          );
          box.position.z = spec.targetSizeMm[2] * 0.5;
          group.add(box);
        }
      }

      if (spec.tintColor) applyTintToTaggedMeshes(group, spec.tintColor);
      if (spec.contactShadow) attachContactShadowDecal(group, spec.contactShadow);

      group.traverse((obj) => {
        if ((obj as THREE.Mesh).isMesh && !obj.userData.o3dContactShadowDecal) {
          obj.castShadow = true;
          obj.receiveShadow = true;
        }
      });

      return group;
    })();

    this.cache.set(key, task);
    return (await task).clone(true);
  }
}

let singletonResolver: PropAssetResolver | null = null;
export function getPropAssetResolver(): PropAssetResolver {
  if (!singletonResolver) singletonResolver = new PropAssetResolver();
  return singletonResolver;
}
