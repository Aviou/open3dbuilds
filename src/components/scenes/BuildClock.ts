// Shared high-frequency animation clock for the Build it studio.
//
// The assembly choreography, printer station and glue choreographer all need the current
// step progress every single frame. Routing that through React state would trigger a full
// re-render (and a fresh material/matrix allocation) 60 times a second, so instead they all
// read this tiny mutable singleton inside their own useFrame callbacks. React only learns
// about progress on a throttled ~8 Hz cadence, which is plenty for the timeline scrubber.

export interface BuildClockState {
  /** 0..1 progress within the current assembly step. */
  progress: number;
  /** Last value published to the Zustand store — used to detect user scrubbing. */
  publishedProgress: number;
}

export const buildClock: BuildClockState = {
  progress: 0.45,
  publishedProgress: 0.45,
};

/** Hard-sets the clock (used when the user scrubs the timeline or changes step). */
export function setBuildClock(progress: number): void {
  const clamped = Math.max(0, Math.min(1, progress));
  buildClock.progress = clamped;
  buildClock.publishedProgress = clamped;
}
