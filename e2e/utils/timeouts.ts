/**
 * Reads E2E_TIMEOUT_SCALE from the environment and applies it to a caller-supplied
 * timeout. Set to e.g. 1.5 in CI to inflate poll/wait windows (cold docker stack,
 * slow upstream NASA fetch) without editing any spec. Clamped to [0.1, 10].
 *
 * Ported from oracle's `oracleTimeoutScale.ts`.
 */
export function scaleTimeout(timeoutMs: number): number {
  const raw = process.env.E2E_TIMEOUT_SCALE;
  if (!raw) return timeoutMs;
  const parsed = Number.parseFloat(raw);
  if (!Number.isFinite(parsed) || parsed <= 0) return timeoutMs;
  return Math.round(timeoutMs * Math.min(Math.max(parsed, 0.1), 10));
}
