"use client";

// Workbench side of the local agent bridge.
//
// This hook does nothing at all unless the page was opened with `?bridge=<id>` — no timer,
// no fetch, no state. That matters: the bridge is a local development affordance, and a
// visitor to the public site should never see a single request to it.

import { useEffect, useRef } from "react";
import { useWorkbenchStore } from "@/stores/useWorkbenchStore";

/** How often the workbench checks the bridge for a newly pushed payload. */
const POLL_MS = 1500;

export function useBridgeSession(): void {
  const lastPayloadRef = useRef<string | null>(null);
  const lastPinsRef = useRef<string>("");

  useEffect(() => {
    if (typeof window === "undefined") return;
    const bridgeId = new URLSearchParams(window.location.search).get("bridge");
    if (!bridgeId) return;

    let stopped = false;

    const pull = async () => {
      try {
        const res = await fetch(`/api/bridge/session?id=${encodeURIComponent(bridgeId)}`, {
          cache: "no-store",
        });
        if (!res.ok) return;
        const data = (await res.json()) as {
          ok: boolean;
          title?: string;
          payload?: string | null;
          pins?: Array<{ id: string; reply?: string; resolved?: boolean }>;
        };
        if (!data.ok || stopped) return;

        // A new payload from the agent becomes the live custom assembly.
        if (data.payload && data.payload !== lastPayloadRef.current) {
          lastPayloadRef.current = data.payload;
          try {
            const spec = JSON.parse(data.payload);
            useWorkbenchStore.getState().setCustomAssembly(spec);
            useWorkbenchStore.getState().showToast(`Agent pushed “${data.title ?? "a build"}”`);
          } catch {
            useWorkbenchStore.getState().showToast("The agent pushed a payload that is not valid CAD DSL JSON.");
          }
        }

        // Replies the agent wrote land on the matching pin notes.
        for (const pin of data.pins ?? []) {
          if (!pin.reply) continue;
          const local = useWorkbenchStore.getState().pinNotes.find((p) => p.id === pin.id);
          if (local && local.reply !== pin.reply) {
            useWorkbenchStore.getState().updatePinNote(pin.id, {
              reply: pin.reply,
              status: pin.resolved === false ? "open" : "resolved",
            });
          }
        }
      } catch {
        // The bridge being unreachable is not an error worth interrupting the user over.
      }
    };

    // Publish whatever the person has pinned, so the agent can read and answer it.
    const unsubscribe = useWorkbenchStore.subscribe((state) => {
      const pins = state.pinNotes.map((p) => ({
        id: p.id,
        text: p.text,
        position: p.point,
        partName: p.partLabel,
        reply: p.reply,
        resolved: p.status === "resolved",
        createdAt: Date.parse(p.createdAt) || Date.now(),
      }));
      const diagnostics = state.diagnostics.map((d) => `[${d.severity}] ${d.message}`);
      const signature = JSON.stringify({ pins, diagnostics });
      if (signature === lastPinsRef.current) return;
      lastPinsRef.current = signature;
      void fetch("/api/bridge/session", {
        method: "PATCH",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ id: bridgeId, pins, diagnostics }),
      }).catch(() => {});
    });

    void pull();
    const timer = window.setInterval(() => void pull(), POLL_MS);

    return () => {
      stopped = true;
      window.clearInterval(timer);
      unsubscribe();
    };
  }, []);
}
