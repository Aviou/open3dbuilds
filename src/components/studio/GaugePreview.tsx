"use client";
import { useMemo, useState } from "react";
import { fmt, type Gauge, type Inspection, type Motion } from "@/lib/design/search";
import { SearchPreview } from "./SearchPreview";

type Props = { model: Inspection; gauge: Inspection; settings: Gauge };
const validVector = (v: number[]) =>
  v.length === 3 && v.every((x) => Number.isFinite(x) && Math.abs(x) <= 10000);
const ids = (first: number, last: number) => (first === last ? "ID " + first : "IDs " + first + "–" + last);

function atStart(model: Inspection, gauge: Inspection, start: number[]): Inspection | null {
  if (!validVector(start)) return null;
  // Both the tessellation and its fallback bounds must share the same world offset.
  const shift = (values: number[]) => values.map((value, i) => value + start[i % 3]);
  const parts = gauge.parts.map((p) => ({
    ...p,
    id: model.parts.length + p.id,
    min: shift(p.min),
    max: shift(p.max),
  }));
  return {
    parts: [...model.parts, ...parts],
    preview:
      model.preview && gauge.preview
        ? [...model.preview, ...gauge.preview.map((mesh) => ({ ...mesh, xyz: shift(mesh.xyz) }))]
        : null,
  };
}

function slides(gauge: Inspection, offset: number, travel: number[], samples: number): Motion[] {
  if (samples === 1) return [];
  const parts = gauge.parts.map((p) => offset + p.id);
  const moves: Motion[] = [];
  for (const [i, axis] of (["x", "y", "z"] as const).entries()) {
    if (travel[i]) moves.push({ kind: "slide", axis, travel: travel[i], parts, samples });
  }
  return moves;
}

export function GaugePreview({ model, gauge, settings }: Props) {
  const { start, travel, samples, clearance } = settings;
  const count = model.parts.length;
  const [selected, select] = useState(count + 1);
  const combined = useMemo(() => atStart(model, gauge, start), [model, gauge, start]);
  const motion = useMemo(() => slides(gauge, count, travel, samples), [gauge, count, travel, samples]);
  if (
    !combined ||
    !validVector(travel) ||
    !Number.isInteger(samples) ||
    samples < 1 ||
    samples > 21 ||
    !Number.isFinite(clearance) ||
    clearance < 0 ||
    clearance > 10000
  )
    return (
      <p className="text-xs text-amber-700" role="status">
        Check the gauge offset, travel and clearance in millimetres. Use 1–21 samples.
      </p>
    );

  return (
    <section aria-label="Fit gauge preview" className="space-y-2 text-xs">
      <p>
        Design at rest ({ids(1, count)}) · Gauge reference ({ids(count + 1, combined.parts.length)} in
        this preview, {ids(1, gauge.parts.length)} in the report)
      </p>
      <SearchPreview
        model={combined}
        motion={motion}
        selected={selected <= combined.parts.length ? selected : count + 1}
        select={select}
      />
      <p className="tabular-nums">
        World XYZ in mm · Start offset ({start.map(fmt).join(", ")}) ·{" "}
        {motion.length ? "Linear travel (" + travel.map(fmt).join(", ") + ")" : "Start pose only"}
      </p>
      <p>
        The search checks {clearance ? "for a minimum gap of " + fmt(clearance) + " mm" : "for overlap"}{" "}
        at the sampled poses. Clearance adds no padding to the preview.{" "}
        {motion.length
          ? "Contact between samples can be missed."
          : "Use 2–21 samples and nonzero travel to check a path."}
      </p>
      {samples === 1 && travel.some(Boolean) && (
        <p role="status" className="text-amber-700">
          Set travel to zero for a single sample.
        </p>
      )}
    </section>
  );
}
