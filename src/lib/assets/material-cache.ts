// GPU hygiene: keyed LRU cache for tactile CAD materials.
//
// Scene components render one mesh per body on every React commit (and the Build it / Try it
// choreography commits often). Allocating a fresh MeshPhysicalMaterial per mesh per commit
// forces a new GLSL program upload, leaks the previous material's GPU buffers and drives
// draw-call cost through the roof. This module hands back a *shared, stable* material for a
// given visual signature, so repeat renders are a pure map lookup with zero GPU churn.
//
// Eviction is strict LRU with an explicit .dispose(), so switching assemblies or workspace
// modes releases the GPU memory of materials that are no longer referenced.

import * as THREE from "three";
import { createTactileCadMaterial, type TactileMaterialOptions } from "./materials";

const MAX_CACHED_MATERIALS = 192;

interface CacheEntry {
  material: THREE.MeshPhysicalMaterial;
  /** Monotonic counter marking the most recent access (LRU ordering). */
  usedAt: number;
}

const cache = new Map<string, CacheEntry>();
let clock = 0;

/** Stable identity tokens for clipping-plane arrays so they can take part in the cache key. */
const planeArrayIds = new WeakMap<object, number>();
let nextPlaneArrayId = 1;

function clippingPlanesToken(planes: THREE.Plane[] | undefined): string {
  if (!planes || planes.length === 0) return "0";
  let id = planeArrayIds.get(planes);
  if (id === undefined) {
    id = nextPlaneArrayId++;
    planeArrayIds.set(planes, id);
  }
  return `p${id}`;
}

function cacheKey(opts: TactileMaterialOptions): string {
  return [
    opts.colorHex,
    opts.materialKind,
    opts.enableFdmLayers ? "fdm" : "smooth",
    (opts.layerHeightMm ?? 0.2).toFixed(3),
    opts.xray ? "xray" : "solid",
    opts.selected ? "sel" : "",
    opts.hovered ? "hov" : "",
    opts.studioMode === false ? "classic" : "studio",
    String(opts.secondaryOffsetIndex ? opts.secondaryOffsetIndex % 5 : 0),
    clippingPlanesToken(opts.clippingPlanes),
  ].join("|");
}

function evictIfNeeded(): void {
  if (cache.size <= MAX_CACHED_MATERIALS) return;
  // Drop the least-recently-used quarter in one pass to amortise the sort.
  const entries = [...cache.entries()].sort((a, b) => a[1].usedAt - b[1].usedAt);
  const dropCount = Math.max(1, Math.floor(cache.size * 0.25));
  for (let i = 0; i < dropCount; i++) {
    const [key, entry] = entries[i];
    entry.material.dispose();
    cache.delete(key);
  }
}

/**
 * Returns a shared tactile CAD material for this visual signature.
 *
 * Safe to call directly inside a render loop or `.map()` — repeat calls with the same
 * signature return the identical material instance instead of allocating a new one.
 */
export function getTactileCadMaterial(opts: TactileMaterialOptions): THREE.MeshPhysicalMaterial {
  const key = cacheKey(opts);
  const hit = cache.get(key);
  if (hit) {
    hit.usedAt = ++clock;
    return hit.material;
  }
  const material = createTactileCadMaterial(opts);
  cache.set(key, { material, usedAt: ++clock });
  evictIfNeeded();
  return material;
}

/** Releases every cached material's GPU resources (mode switch / viewport teardown). */
export function disposeTactileMaterialCache(): void {
  for (const entry of cache.values()) entry.material.dispose();
  cache.clear();
}

/** Current cache occupancy — surfaced in the perf telemetry overlay. */
export function tactileMaterialCacheSize(): number {
  return cache.size;
}
