/**
 * Shared, transport-agnostic core for the `/debug_ingest` endpoint.
 *
 * This is the single hook future agentic tooling will POST to (console logs,
 * captured errors, render stats, screenshot metadata, …). It keeps a bounded
 * ring buffer of recent events in memory and echoes each one to the console so it
 * also shows up in container logs.
 *
 * Both transports use this core:
 *   - production: `server.ts` (Bun.serve)
 *   - dev:        the Vite middleware in `vite.config.ts`
 */

export type DebugEvent = {
  id: number;
  receivedAt: string;
  source: string;
  level: string;
  payload: unknown;
};

export type DebugMeta = {
  source?: string | null;
  level?: string | null;
};

/** Max events retained in the in-memory ring buffer. */
export const MAX_EVENTS = 500;

const events: DebugEvent[] = [];
let nextId = 1;

/** Record a debug event, log it, and return the stored record. */
export function recordDebugEvent(payload: unknown, meta: DebugMeta = {}): DebugEvent {
  const event: DebugEvent = {
    id: nextId++,
    receivedAt: new Date().toISOString(),
    source: meta.source ?? "unknown",
    level: meta.level ?? "info",
    payload,
  };

  events.push(event);
  if (events.length > MAX_EVENTS) events.splice(0, events.length - MAX_EVENTS);

  console.warn(
    `[debug_ingest] #${String(event.id)} ${event.source}/${event.level} ${event.receivedAt}`,
    payload,
  );

  return event;
}

/** Return the most recent `limit` events (newest last). */
export function listDebugEvents(limit = 50): DebugEvent[] {
  const clamped = Math.max(0, Math.min(limit, MAX_EVENTS));
  return events.slice(-clamped);
}

/** Drop every stored event. */
export function clearDebugEvents(): number {
  const removed = events.length;
  events.length = 0;
  return removed;
}
