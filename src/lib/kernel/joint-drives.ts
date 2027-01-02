import type { CustomJointSpec } from "@/workers/protocol";

type Travel = { value: number; min: number; max: number };
type Solution = { ok: true; travel: Map<string, Travel> } | { ok: false; error: string };
type Axis = { joint: CustomJointSpec; min: number; max: number };

/**
 * Each follower moves by ratio * driver travel relative to the two defaults.
 * Flatten every tree into signed gains, intersect all limits on the root,
 * then apply the same root travel to the entire tree. Order is irrelevant.
 * Mechanical linkage and part transform ancestry are separate graphs.
 */
export function resolveJointDrives(
  joints: CustomJointSpec[],
  requested: Record<string, number>,
): Solution {
  const edges = new Map<string, CustomJointSpec[]>();
  const pending: Array<{ joint: CustomJointSpec; root: Axis; gain: number }> = [];
  const ids = new Set<string>();
  const parts = new Set<string>();
  for (const joint of joints) {
    const { id, partId, minVal, maxVal, defaultVal, drivenBy } = joint;
    if (!id || ids.has(id) || parts.has(partId))
      return { ok: false, error: "Each joint needs a unique ID and moving part." };
    if (![minVal, maxVal, defaultVal].every(Number.isFinite) || minVal > defaultVal || defaultVal > maxVal)
      return { ok: false, error: "Every joint default must be within its travel limits." };
    ids.add(id);
    parts.add(partId);
    if (drivenBy) {
      if (!Number.isFinite(drivenBy.ratio) || drivenBy.ratio === 0)
        return { ok: false, error: "Use a finite, nonzero drive ratio." };
      if (!edges.has(drivenBy.jointId)) edges.set(drivenBy.jointId, []);
      edges.get(drivenBy.jointId)!.push(joint);
    } else {
      const root = { joint, min: minVal, max: maxVal };
      pending.push({ joint, root, gain: 1 });
    }
  }
  for (const id of edges.keys()) {
    if (!ids.has(id)) return { ok: false, error: "A drive references a missing joint." };
  }
  for (const { joint, root, gain } of pending) {
    for (const follower of edges.get(joint.id) ?? []) {
      const ratio = gain * follower.drivenBy!.ratio;
      if (!Number.isFinite(ratio) || ratio === 0)
        return { ok: false, error: "Combined ratio is outside the numerical range." };
      const a = (follower.minVal - follower.defaultVal) / ratio;
      const b = (follower.maxVal - follower.defaultVal) / ratio;
      root.min = Math.max(root.min, root.joint.defaultVal + Math.min(a, b));
      root.max = Math.min(root.max, root.joint.defaultVal + Math.max(a, b));
      pending.push({ joint: follower, root, gain: ratio });
    }
  }
  if (pending.length !== joints.length)
    return { ok: false, error: "A joint cannot drive itself, even through other joints." };

  const travel = new Map<string, Travel>();
  for (const { joint, root, gain } of pending) {
    if (joint === root.joint) {
      const input = requested[joint.id];
      const { min, max } = root;
      const value = Math.max(min, Math.min(max, Number.isFinite(input) ? input : joint.defaultVal));
      travel.set(joint.id, { value, min, max });
    } else {
      const delta = travel.get(root.joint.id)!.value - root.joint.defaultVal;
      const value = joint.defaultVal + gain * delta;
      travel.set(joint.id, { value, min: joint.minVal, max: joint.maxVal });
    }
  }
  return { ok: true, travel };
}
