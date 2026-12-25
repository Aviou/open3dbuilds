// Serialises 3D Pin Notes into the exact-coordinate block handed to the CAD agent.
//
// A pin is only useful to a model if it can tell *which face* was pointed at. Sending the
// hit point alone is ambiguous on any part thinner than the user's click precision, so each
// entry carries the outward surface normal next to the millimetre coordinate, and the part
// id the ray actually hit.

import type { PinNote } from "@/stores/useWorkbenchStore";

const fmt = (n: number) => n.toFixed(2);

/** One pin as a single deterministic line of agent context. */
export function formatPinLine(pin: PinNote): string {
  const [x, y, z] = pin.point;
  const [nx, ny, nz] = pin.normal;
  return (
    `#${pin.index} partId="${pin.partId}" (${pin.partLabel}) ` +
    `point=[${fmt(x)}, ${fmt(y)}, ${fmt(z)}] mm ` +
    `normal=[${fmt(nx)}, ${fmt(ny)}, ${fmt(nz)}] ` +
    `instruction="${pin.text.replace(/"/g, "'")}"`
  );
}

/**
 * The block appended to a chat message so the model edits the feature the user pointed at.
 * Returns an empty string when there is nothing open, so callers can concatenate blindly.
 */
export function serializeOpenPins(pins: PinNote[], projectTitle: string): string {
  const open = pins.filter((p) => p.status === "open" && p.text.trim().length > 0);
  if (open.length === 0) return "";
  return [
    `[3D PIN NOTES on ${projectTitle} — Z-up, millimetres, assembly coordinates]`,
    ...open.map(formatPinLine),
    "Modify only the features at these exact locations; leave the rest of the assembly untouched.",
  ].join("\n");
}

/** Structured form of the same data, for the JSON `projectContext` on API calls. */
export function pinsForApi(pins: PinNote[]): Array<{
  index: number;
  partId: string;
  partLabel: string;
  pointMm: [number, number, number];
  normal: [number, number, number];
  instruction: string;
}> {
  return pins
    .filter((p) => p.status === "open" && p.text.trim().length > 0)
    .map((p) => ({
      index: p.index,
      partId: p.partId,
      partLabel: p.partLabel,
      pointMm: p.point,
      normal: p.normal,
      instruction: p.text.trim(),
    }));
}

/** Human-readable pill copy, e.g. `2 pinned notes on Clamp & Saddle`. */
export function pinPillLabel(openCount: number, projectTitle: string): string {
  return `${openCount} pinned note${openCount === 1 ? "" : "s"} on ${projectTitle}`;
}
