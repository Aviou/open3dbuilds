"use client";

// 3D Pin-to-Edit ("Point at it") overlay.
//
// Renders one numbered marker per pin note, anchored on the surface it was placed on and
// lifted along that surface's own normal so the badge never buries itself inside the solid.
// The popover is a frosted-glass card: type the instruction, pick a quick chip, then send
// the pin — with its exact millimetre coordinate and face normal — straight to the agent.

import React, { useState } from "react";
import * as THREE from "three";
import { Html, Line } from "@react-three/drei";
import { Check, Loader2, Sparkles, Trash2 } from "lucide-react";
import { useWorkbenchStore, type PinNote } from "@/stores/useWorkbenchStore";

/** Suggested instructions offered as one-tap chips under the pin's text field. */
const QUICK_CHIPS = [
  "Rounder here",
  "Thicken wall by 1.5 mm",
  "Add M3 mounting hole",
  "Chamfer this edge 0.8 mm",
  "More clearance here",
];

/** How far along the surface normal the badge floats, in mm. */
const STEM_MM = 9;

function normalized(n: [number, number, number]): THREE.Vector3 {
  const v = new THREE.Vector3(n[0], n[1], n[2]);
  return v.lengthSq() < 1e-8 ? new THREE.Vector3(0, 0, 1) : v.normalize();
}

function PinMarker({
  pin,
  expanded,
  onToggle,
  onSend,
  sending,
}: {
  pin: PinNote;
  expanded: boolean;
  onToggle: () => void;
  onSend: (pin: PinNote) => void;
  sending: boolean;
}) {
  const updatePinNote = useWorkbenchStore((s) => s.updatePinNote);
  const removePinNote = useWorkbenchStore((s) => s.removePinNote);
  const [draft, setDraft] = useState(pin.text);

  const dir = normalized(pin.normal);
  const tip = new THREE.Vector3(...pin.point).addScaledVector(dir, STEM_MM);
  const resolved = pin.status === "resolved";
  const accent = resolved ? "#0f9960" : "#2563eb";

  const commit = (text: string) => {
    setDraft(text);
    updatePinNote(pin.id, { text });
  };

  return (
    <group>
      {/* Surface disc + stem out along the face normal */}
      <mesh position={pin.point}>
        <sphereGeometry args={[1.15, 14, 12]} />
        <meshBasicMaterial color={accent} depthTest={false} transparent opacity={0.95} />
      </mesh>
      <Line
        points={[pin.point, [tip.x, tip.y, tip.z]]}
        color={accent}
        lineWidth={1.4}
        transparent
        opacity={0.7}
        depthTest={false}
      />

      <Html position={[tip.x, tip.y, tip.z]} zIndexRange={[30, 0]} center={!expanded}>
        {expanded ? (
          <div
            data-testid={`pin-popover-${pin.index}`}
            // Opens beside the pin, never on top of it: the whole point of pinning a note
            // is to keep looking at the feature it is about.
            className="w-[246px] translate-x-4 -translate-y-1/2 rounded-2xl border border-white/60 bg-white/80 p-2.5 shadow-[0_8px_30px_rgba(0,0,0,0.16)] backdrop-blur-xl"
          >
            <div className="flex items-center justify-between">
              <span className="flex items-center gap-1.5 text-[11.5px] font-semibold text-[#000000cc]">
                <span
                  className="flex h-4 w-4 items-center justify-center rounded-full text-[10px] font-bold text-white"
                  style={{ backgroundColor: accent }}
                >
                  {pin.index}
                </span>
                {pin.partLabel}
              </span>
              <button
                type="button"
                onClick={onToggle}
                className="rounded px-1 text-[13px] leading-none text-[#00000066] hover:bg-black/5"
                title="Collapse pin"
              >
                ×
              </button>
            </div>

            <div
              data-testid={`pin-coords-${pin.index}`}
              className="mt-1 font-mono-num text-[10px] leading-tight text-[#00000088]"
            >
              [{pin.point.map((v) => v.toFixed(2)).join(", ")}] mm
              <br />n [{pin.normal.map((v) => v.toFixed(2)).join(", ")}]
            </div>

            {resolved ? (
              <div className="mt-2 space-y-1.5">
                <div className="rounded-lg bg-[#e6f6ee] px-2 py-1.5 text-[12px] text-[#0b6b45]">
                  <div className="flex items-center gap-1 font-semibold">
                    <Check className="h-3 w-3" />
                    Resolved
                  </div>
                  <div className="mt-0.5 text-[11.5px] text-[#000000aa]">{pin.text}</div>
                </div>
                {pin.reply && (
                  <div className="rounded-lg border border-black/8 bg-white/70 px-2 py-1.5 text-[11.5px] leading-snug text-[#000000bb]">
                    {pin.reply}
                  </div>
                )}
              </div>
            ) : (
              <>
                <textarea
                  rows={2}
                  autoFocus
                  value={draft}
                  onChange={(e) => commit(e.target.value)}
                  placeholder="What should change right here?"
                  className="mt-2 w-full resize-none rounded-lg border border-black/12 bg-white/85 px-2 py-1.5 text-[12px] outline-none focus:border-[#2563eb]"
                />
                <div className="mt-1.5 flex flex-wrap gap-1">
                  {QUICK_CHIPS.map((chip) => (
                    <button
                      key={chip}
                      type="button"
                      onClick={() => commit(chip)}
                      className="rounded-full border border-black/10 bg-white/70 px-2 py-0.5 text-[10.5px] font-medium text-[#00000099] transition hover:border-[#2563eb]/40 hover:text-[#1757ac]"
                    >
                      {chip}
                    </button>
                  ))}
                </div>
              </>
            )}

            <div className="mt-2 flex items-center justify-between gap-1.5">
              <button
                type="button"
                onClick={() => removePinNote(pin.id)}
                className="flex h-7 items-center gap-1 rounded-lg px-2 text-[11.5px] font-medium text-[#00000088] hover:bg-black/5 hover:text-[#c0392b]"
              >
                <Trash2 className="h-3 w-3" />
                Delete
              </button>
              {!resolved && (
                <button
                  type="button"
                  data-testid={`pin-send-${pin.index}`}
                  disabled={!draft.trim() || sending}
                  onClick={() => onSend({ ...pin, text: draft })}
                  className="flex h-7 items-center gap-1 rounded-lg bg-[#0b0b0b] px-2.5 text-[11.5px] font-medium text-white transition hover:bg-[#2a2a2a] disabled:opacity-35"
                >
                  {sending ? <Loader2 className="h-3 w-3 animate-spin" /> : <Sparkles className="h-3 w-3" />}
                  Send Pin to AI
                </button>
              )}
            </div>
          </div>
        ) : (
          <button
            type="button"
            data-testid={`pin-badge-${pin.index}`}
            onClick={onToggle}
            title={pin.text || "Pin note"}
            className="flex h-[21px] w-[21px] items-center justify-center rounded-full border border-white/70 text-[11px] font-bold text-white shadow-md backdrop-blur-sm transition hover:scale-110"
            style={{ backgroundColor: accent }}
          >
            {pin.index}
          </button>
        )}
      </Html>
    </group>
  );
}

/** All pin notes for the active project, rendered inside the shared WebGL2 canvas. */
export function PinAnnotatorOverlay({
  onSendPin,
}: {
  onSendPin: (pin: PinNote) => void | Promise<void>;
}) {
  const pinNotes = useWorkbenchStore((s) => s.pinNotes);
  const activePinId = useWorkbenchStore((s) => s.activePinId);
  const setActivePin = useWorkbenchStore((s) => s.setActivePin);
  const chatBusy = useWorkbenchStore((s) => s.chatBusy);

  if (pinNotes.length === 0) return null;

  return (
    <group>
      {pinNotes.map((pin) => (
        <PinMarker
          key={pin.id}
          pin={pin}
          expanded={activePinId === pin.id}
          sending={chatBusy}
          onToggle={() => setActivePin(activePinId === pin.id ? null : pin.id)}
          onSend={(p) => void onSendPin(p)}
        />
      ))}
    </group>
  );
}
