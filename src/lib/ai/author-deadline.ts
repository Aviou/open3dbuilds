/**
 * How long one CAD Author request may run before we stop it ourselves, or `null` for no limit.
 *
 * On Vercel the function is killed at `maxDuration` (300 s) with no chance to report why, so
 * we stop 25 s earlier. Self-hosted servers have no such cap, and slow local models may need
 * longer, so there is no limit unless `O3D_AUTHOR_DEADLINE_MS` is set.
 */
export function authorDeadlineMs(env: Record<string, string | undefined> = process.env): number | null {
  const override = Number(env.O3D_AUTHOR_DEADLINE_MS);
  if (Number.isFinite(override) && override > 0) return override;
  return env.VERCEL ? 275_000 : null;
}
