// Local agent bridge.
//
// Gated to localhost by default. On a public deployment there is no legitimate caller: the
// workbench talks to the bridge only when the page was opened with `?bridge=<id>`, which a
// local agent prints. Opening it to the internet would let anyone push geometry into
// anyone's tab, so a public host answers 403 unless the operator opts in explicitly with
// OPEN3DBUILDS_ALLOW_PUBLIC_BRIDGE=1.

import {
  MAX_PAYLOAD_BYTES,
  createSessionId,
  getSession,
  putSession,
  sessionCount,
  touchSession,
  type BridgePinNote,
} from "@/lib/bridge/store";

export const maxDuration = 10;
/** The store is per-process memory, so this route must never be statically evaluated. */
export const dynamic = "force-dynamic";

const LOCAL_HOSTS = new Set(["localhost", "127.0.0.1", "[::1]", "::1", "0.0.0.0"]);

/** True when this request reached us on a loopback host, or the operator opted in. */
function isBridgeAllowed(req: Request): boolean {
  if (process.env.OPEN3DBUILDS_ALLOW_PUBLIC_BRIDGE === "1") return true;
  const host = (req.headers.get("host") ?? "").split(":")[0].toLowerCase();
  return LOCAL_HOSTS.has(host) || host.endsWith(".localhost");
}

function forbidden(): Response {
  return Response.json(
    {
      ok: false,
      error:
        "The agent bridge only runs on localhost. Start open3dbuilds locally, or set OPEN3DBUILDS_ALLOW_PUBLIC_BRIDGE=1 on a host you control.",
    },
    { status: 403 },
  );
}

/** POST — open a session, or push a new payload into an existing one. */
export async function POST(req: Request): Promise<Response> {
  if (!isBridgeAllowed(req)) return forbidden();

  const body = (await req.json().catch(() => ({}))) as {
    id?: string;
    payload?: unknown;
    title?: string;
  };

  const payloadText =
    body.payload === undefined || body.payload === null
      ? null
      : typeof body.payload === "string"
        ? body.payload
        : JSON.stringify(body.payload);

  if (payloadText && payloadText.length > MAX_PAYLOAD_BYTES) {
    return Response.json(
      { ok: false, error: `Payload is over the ${MAX_PAYLOAD_BYTES / 1024 / 1024} MB bridge limit.` },
      { status: 413 },
    );
  }

  const title = typeof body.title === "string" ? body.title.slice(0, 120) : "Agent build";

  if (body.id) {
    const updated = touchSession(body.id, { payload: payloadText, title, diagnostics: [] });
    if (!updated) return Response.json({ ok: false, error: "No such bridge session." }, { status: 404 });
    return Response.json({ ok: true, id: updated.id, title: updated.title });
  }

  const id = createSessionId();
  const now = Date.now();
  putSession({
    id,
    payload: payloadText,
    title,
    pins: [],
    diagnostics: [],
    createdAt: now,
    updatedAt: now,
  });
  return Response.json({ ok: true, id, title, sessions: sessionCount() });
}

/** GET ?id= — read a session back: payload, pin notes and build diagnostics. */
export async function GET(req: Request): Promise<Response> {
  if (!isBridgeAllowed(req)) return forbidden();

  const id = new URL(req.url).searchParams.get("id");
  if (!id) return Response.json({ ok: true, sessions: sessionCount() });

  const session = getSession(id);
  if (!session) return Response.json({ ok: false, error: "No such bridge session." }, { status: 404 });

  return Response.json({
    ok: true,
    id: session.id,
    title: session.title,
    payload: session.payload,
    pins: session.pins,
    diagnostics: session.diagnostics,
    updatedAt: session.updatedAt,
  });
}

/**
 * PATCH — the two write paths that are not a push.
 *
 * The workbench calls it to publish the pin notes a person placed and the diagnostics its
 * build produced; the agent calls it to answer or resolve one of those pins.
 */
export async function PATCH(req: Request): Promise<Response> {
  if (!isBridgeAllowed(req)) return forbidden();

  const body = (await req.json().catch(() => ({}))) as {
    id?: string;
    pins?: BridgePinNote[];
    diagnostics?: string[];
    pinId?: string;
    reply?: string;
    resolved?: boolean;
  };

  if (!body.id) return Response.json({ ok: false, error: "Missing session id." }, { status: 400 });
  const session = getSession(body.id);
  if (!session) return Response.json({ ok: false, error: "No such bridge session." }, { status: 404 });

  // The workbench publishing its current pins and diagnostics.
  if (Array.isArray(body.pins) || Array.isArray(body.diagnostics)) {
    const updated = touchSession(body.id, {
      pins: Array.isArray(body.pins) ? body.pins.slice(0, 200) : session.pins,
      diagnostics: Array.isArray(body.diagnostics)
        ? body.diagnostics.slice(0, 50).map((d) => String(d).slice(0, 500))
        : session.diagnostics,
    });
    return Response.json({ ok: true, pins: updated?.pins.length ?? 0 });
  }

  // The agent answering a specific pin.
  if (body.pinId) {
    const pins = session.pins.map((pin) =>
      pin.id === body.pinId
        ? {
            ...pin,
            reply: typeof body.reply === "string" ? body.reply.slice(0, 4000) : pin.reply,
            resolved: body.resolved ?? true,
          }
        : pin,
    );
    if (!pins.some((p) => p.id === body.pinId)) {
      return Response.json({ ok: false, error: "No such pin in this session." }, { status: 404 });
    }
    touchSession(body.id, { pins });
    return Response.json({ ok: true, pinId: body.pinId });
  }

  return Response.json({ ok: false, error: "Nothing to update." }, { status: 400 });
}
