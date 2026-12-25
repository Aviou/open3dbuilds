// Spec 07 Optimization 2:
// Content-addressed L1/L3 DAG & Face-Level LRU Cache (256 MB budget, FNV-1a hashing)

import type { PackedPartMesh } from "@/workers/protocol";

export function fnv1a32(str: string): string {
  let h = 0x811c9dc5;
  for (let i = 0; i < str.length; i++) {
    h ^= str.charCodeAt(i);
    h = Math.imul(h, 0x01000193);
  }
  return `n${(h >>> 0).toString(36)}`;
}

export function dualHashFloat32(arr: Float32Array): string {
  const u32 = new Uint32Array(arr.buffer, arr.byteOffset, Math.floor(arr.byteLength / 4));
  let h1 = 0x811c9dc5;
  let h2 = 0x9e3779b9;
  const stride = Math.max(1, Math.floor(u32.length / 256));
  for (let i = 0; i < u32.length; i += stride) {
    h1 = Math.imul(h1 ^ u32[i], 0x01000193);
    h2 = Math.imul(h2 ^ (u32[i] >>> 1), 0x85ebca6b);
  }
  return `${(h1 >>> 0).toString(36)}-${(h2 >>> 0).toString(36)}`;
}

interface CacheEntry<T> {
  key: string;
  value: T;
  bytes: number;
  touchedAt: number;
}

export class ContentAddressedDagCache<T = PackedPartMesh> {
  private readonly maxBytes: number;
  private currentBytes = 0;
  private entries = new Map<string, CacheEntry<T>>();
  private hits = 0;
  private misses = 0;

  constructor(maxBytes = 256 * 1024 * 1024) {
    this.maxBytes = maxBytes;
  }

  get(key: string): T | undefined {
    const hit = this.entries.get(key);
    if (!hit) {
      this.misses++;
      return undefined;
    }
    this.hits++;
    hit.touchedAt = Date.now();
    // Refresh LRU order
    this.entries.delete(key);
    this.entries.set(key, hit);
    return hit.value;
  }

  set(key: string, value: T, estimatedBytes: number): void {
    const existing = this.entries.get(key);
    if (existing) {
      this.currentBytes -= existing.bytes;
      this.entries.delete(key);
    }

    // Evict oldest LRU entries until within budget
    while (this.currentBytes + estimatedBytes > this.maxBytes && this.entries.size > 0) {
      const oldestKey = this.entries.keys().next().value;
      if (!oldestKey) break;
      const oldest = this.entries.get(oldestKey)!;
      this.currentBytes -= oldest.bytes;
      this.entries.delete(oldestKey);
    }

    this.entries.set(key, {
      key,
      value,
      bytes: estimatedBytes,
      touchedAt: Date.now(),
    });
    this.currentBytes += estimatedBytes;
  }

  getHitRatio(): number {
    const total = this.hits + this.misses;
    return total === 0 ? 0 : this.hits / total;
  }

  resetStats(): void {
    this.hits = 0;
    this.misses = 0;
  }

  getStats() {
    return {
      entries: this.entries.size,
      bytes: this.currentBytes,
      maxBytes: this.maxBytes,
      hitRatio: this.getHitRatio(),
    };
  }
}

export function estimatePartBytes(part: PackedPartMesh): number {
  return (
    part.positions.byteLength +
    part.normals.byteLength +
    part.indices.byteLength +
    part.faceOf.byteLength +
    part.edgeLines.byteLength +
    2048
  );
}

/** Clone typed arrays so Transferable postMessage never neuters cached buffers */
export function clonePackedPartForTransfer(part: PackedPartMesh): PackedPartMesh {
  return {
    ...part,
    positions: new Float32Array(part.positions),
    normals: new Float32Array(part.normals),
    indices: new Uint32Array(part.indices),
    faceOf: new Uint32Array(part.faceOf),
    edgeLines: new Float32Array(part.edgeLines),
    bbox: [...part.bbox] as [number, number, number, number, number, number],
    facesMeta: part.facesMeta.map((f) => ({ ...f })),
    features: part.features.map((f) => ({ ...f })),
    printSettings: { ...part.printSettings },
  };
}
