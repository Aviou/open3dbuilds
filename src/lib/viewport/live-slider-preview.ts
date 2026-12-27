// Zero-Latency Live Slider Preview Helpers.
// Provides immediate 60fps geometry feedback while dragging parameter sliders:
//   1. When two cached meshes share identical vertex count (same topology), blends every
//      vertex linearly (and extrapolates up to 4× step) directly on the GPU buffer.
//   2. Otherwise computes an instant affine stretch `[sx, sy, sz]` inferred from parameter
//      semantics (`width`, `depth`, `height`, `diameter`, `scale`) until the worker finishes.

/**
 * Linearly blends (or extrapolates up to `maxExtrapolation`) between two same-topology
 * vertex buffers `posA` (at `valA`) and `posB` (at `valB`) evaluated at `targetVal`.
 * Returns `null` when topology differs or parameter delta is degenerate.
 */
export function blendTopologyPositions(
  posA: Float32Array,
  valA: number,
  posB: Float32Array,
  valB: number,
  targetVal: number,
  maxExtrapolation = 4.0,
): Float32Array | null {
  if (posA.length !== posB.length || posA.length === 0) return null;
  const denom = valB - valA;
  if (Math.abs(denom) < 1e-6) return null;
  const t = (targetVal - valA) / denom;
  if (!Number.isFinite(t) || Math.abs(t) > maxExtrapolation) return null;

  const out = new Float32Array(posA.length);
  for (let i = 0; i < posA.length; i++) {
    out[i] = posA[i] + (posB[i] - posA[i]) * t;
  }
  return out;
}

/**
 * Derives an immediate affine preview scale `[sx, sy, sz]` for a dragged parameter while
 * the CAD worker computes the full exact B-Rep / CSG rebuild.
 */
export function computeAffineSliderPreviewScale(
  paramKey: string,
  committedVal: number,
  liveVal: number,
): [number, number, number] {
  if (!Number.isFinite(committedVal) || !Number.isFinite(liveVal) || Math.abs(committedVal) < 1e-4) {
    return [1, 1, 1];
  }
  const rawRatio = liveVal / committedVal;
  const ratio = Math.max(0.35, Math.min(2.8, rawRatio));
  const k = paramKey.toLowerCase();

  if (/^scale$|overall/.test(k)) return [ratio, ratio, ratio];
  if (/width|span|len|length|_x$/.test(k)) return [ratio, 1, 1];
  if (/depth|_y$/.test(k)) return [1, ratio, 1];
  if (/height|tall|lift|_z$/.test(k)) return [1, 1, ratio];
  if (/dia|diam|radius|bore/.test(k)) return [ratio, ratio, 1];
  return [1, 1, 1];
}
