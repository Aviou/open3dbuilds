// In-memory bridge session store.
//
// The bridge lets a coding agent running on the same machine (Claude Code, Codex, an MCP
// client) push a CAD DSL payload into an open workbench tab and read back the pin notes the
// person left on the 3D model. It is a local development convenience, so:
//
//   * nothing is written to disk — a serverless function has no durable disk anyway, and a
//     model payload is the user's work product, not ours to persist;
//   * sessions live in a `Map` that dies with the process;
//   * each session expires, and the whole store is capped, so a long-running dev server
//     cannot be grown without bound by repeated pushes.

/** A pin note round-tripped between the workbench and the agent. */
export interface BridgePinNote {
  id: string;
  text: string;
  /** Where on the model the note was placed, in mm. */
  position?: [number, number, number];
  /** Outward surface normal at the hit point, unit length. */
  normal?: [number, number, number];
  partName?: string;
  /** Set once the agent answers. */
  reply?: string;
  resolved: boolean;
  createdAt: number;
}

export interface BridgeSession {
  id: string;
  /** CAD DSL payload the agent pushed, as JSON text. */
  payload: string | null;
  title: string;
  pins: BridgePinNote[];
  /** Diagnostics the workbench reported back after building the payload. */
  diagnostics: string[];
  createdAt: number;
  updatedAt: number;
}

/** Sessions expire after this long without a touch. */
const SESSION_TTL_MS = 6 * 60 * 60 * 1000;
/** Hard cap; the oldest session is dropped past this. */
const MAX_SESSIONS = 32;
/** Largest payload a single push may carry. */
export const MAX_PAYLOAD_BYTES = 2 * 1024 * 1024;

const sessions = new Map<string, BridgeSession>();

function sweep(): void {
  const cutoff = Date.now() - SESSION_TTL_MS;
  for (const [id, session] of sessions) {
    if (session.updatedAt < cutoff) sessions.delete(id);
  }
  while (sessions.size > MAX_SESSIONS) {
    const oldest = Array.from(sessions.values()).sort((a, b) => a.updatedAt - b.updatedAt)[0];
    if (!oldest) break;
    sessions.delete(oldest.id);
  }
}

export function createSessionId(): string {
  // 96 bits of randomness: the id is the only thing standing between a local session and
  // another process on the same machine guessing it.
  const bytes = new Uint8Array(12);
  crypto.getRandomValues(bytes);
  return Array.from(bytes, (b) => b.toString(16).padStart(2, "0")).join("");
}

export function putSession(session: BridgeSession): void {
  sessions.set(session.id, session);
  sweep();
}

export function getSession(id: string): BridgeSession | null {
  sweep();
  return sessions.get(id) ?? null;
}

export function touchSession(id: string, patch: Partial<BridgeSession>): BridgeSession | null {
  const existing = sessions.get(id);
  if (!existing) return null;
  const next: BridgeSession = { ...existing, ...patch, id, updatedAt: Date.now() };
  sessions.set(id, next);
  return next;
}

/** Number of live sessions, for the `status` command. */
export function sessionCount(): number {
  sweep();
  return sessions.size;
}
