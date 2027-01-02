"use client";
import { useState } from "react";
import { resolveJointDrives } from "@/lib/kernel/joint-drives";
import { useWorkbenchStore } from "@/stores/useWorkbenchStore";
import type { CustomJointSpec } from "@/workers/protocol";

const fmt = (n: number) => Number.isFinite(n) ? String(+n.toPrecision(6)) : "invalid";

export function JointControls({ joints }: { joints: CustomJointSpec[] }) {
  const values = useWorkbenchStore(s => s.customJointValues);
  const move = useWorkbenchStore(s => s.setCustomJointValue);
  const reset = useWorkbenchStore(s => s.resetCustomJoints);
  const link = useWorkbenchStore(s => s.setJointDrive);
  const [driverId, setDriverId] = useState(joints[0].id);
  const [followerId, setFollowerId] = useState(joints[1]?.id);
  const [ratio, setRatio] = useState("-1");
  const [error, setError] = useState<string | null>(null);
  const driver = joints.find(j => j.id === driverId) ?? joints[0];
  const follower = joints.find(j => j.id === followerId) ?? joints[1];
  const solution = resolveJointDrives(joints, values);
  const options = joints.map(j => <option key={j.id} value={j.id}>{j.label}</option>);

  return <section className="mt-2 space-y-2 rounded-lg border border-black/10 bg-[#faf9f5] p-2 text-[11px] text-black/80">
    <div className="flex items-center justify-between">
      <strong>Articulated Joints</strong>
      <button type="button" className="text-[#1757ac] underline" onClick={reset}>Reset pose</button>
    </div>
    {!solution.ok && <p role="alert">{solution.error}</p>}
    {joints.map(j => {
      const travel = solution.ok ? solution.travel.get(j.id) : undefined;
      const source = joints.find(d => d.id === j.drivenBy?.jointId);
      return <div key={j.id}>
        <div className="flex justify-between">
          <span>{j.label}</span>
          {travel && <output className="font-mono-num text-[#1757ac]">{fmt(travel.value)} {j.unit}</output>}
        </div>
        {j.drivenBy ? <div className="flex justify-between gap-1">
          <span>↳ {source?.label ?? "Missing driver"} × {fmt(j.drivenBy.ratio)}</span>
          <button type="button" className="underline" onClick={() => setError(link(j.id))}>Unlink</button>
        </div> : travel && <>
          <input type="range" aria-label={j.label} min={travel.min} max={travel.max}
            step="any" value={travel.value} disabled={travel.min === travel.max}
            className="mt-0.5 w-full accent-[#257de0]"
            onChange={e => move(j.id, Number(e.target.value))} />
          {(travel.min !== j.minVal || travel.max !== j.maxVal) &&
            <p>Linked range {fmt(travel.min)} to {fmt(travel.max)} {j.unit}</p>}
        </>}
      </div>;
    })}
    {follower && <details>
      <summary className="cursor-pointer font-semibold">Link joint travel</summary>
      <div className="mt-2 grid gap-2">
        <label>Driver
          <select className="block w-full rounded border p-1" value={driver.id} onChange={e => setDriverId(e.target.value)}>{options}</select>
        </label>
        <label>Follower
          <select className="block w-full rounded border p-1" value={follower.id} onChange={e => setFollowerId(e.target.value)}>{options}</select>
        </label>
        <label>Travel ratio ({follower.unit}/{driver.unit})
          <input type="number" step="any" className="block w-full rounded border p-1" value={ratio} onChange={e => setRatio(e.target.value)} />
        </label>
        <p>Relative to defaults. Negative ratios reverse direction. Changes reset the pose.</p>
        <button type="button" className="rounded border bg-white p-1 font-medium"
          onClick={() => setError(link(follower.id, { jointId: driver.id, ratio: Number(ratio) }))}>
          {follower.drivenBy ? "Update link" : "Link joints"}
        </button>
      </div>
    </details>}
    {error && <p className="text-red-700" role="alert">{error}</p>}
  </section>;
}
