// Declarative Multi-Part Kinematics Engine for Custom AI & Replicad Assemblies.
// Composes hierarchical parent->child hinge/slide joint transforms into 4×4 column-major
// matrices so custom assemblies articulate smoothly in Editor, Explode, Overlap sweep,
// and MuJoCo multi-body physics.

import { resolveJointDrives } from "./joint-drives";
import type { CustomJointSpec, PartInstance } from "@/workers/protocol";

function mulMat4(a: Float32Array, b: Float32Array): Float32Array {
  const out = new Float32Array(16);
  for (let col = 0; col < 4; col++) {
    const b0 = b[col * 4];
    const b1 = b[col * 4 + 1];
    const b2 = b[col * 4 + 2];
    const b3 = b[col * 4 + 3];
    out[col * 4] = a[0] * b0 + a[4] * b1 + a[8] * b2 + a[12] * b3;
    out[col * 4 + 1] = a[1] * b0 + a[5] * b1 + a[9] * b2 + a[13] * b3;
    out[col * 4 + 2] = a[2] * b0 + a[6] * b1 + a[10] * b2 + a[14] * b3;
    out[col * 4 + 3] = a[3] * b0 + a[7] * b1 + a[11] * b2 + a[15] * b3;
  }
  return out;
}

function makeTranslationMat4(tx: number, ty: number, tz: number): Float32Array {
  return new Float32Array([1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, tx, ty, tz, 1]);
}

/** Rodrigues axis-angle rotation around arbitrary pivot in 4×4 column-major form. */
export function makeAxisRotationAroundPivotMat4(
  axis: [number, number, number],
  pivot: [number, number, number],
  angleDeg: number,
): Float32Array {
  if (Math.abs(angleDeg) < 1e-6) {
    return new Float32Array([1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1]);
  }
  const len = Math.hypot(axis[0], axis[1], axis[2]) || 1;
  const ux = axis[0] / len;
  const uy = axis[1] / len;
  const uz = axis[2] / len;
  const rad = (angleDeg * Math.PI) / 180;
  const c = Math.cos(rad);
  const s = Math.sin(rad);
  const t = 1 - c;

  const r = new Float32Array([
    t * ux * ux + c,
    t * ux * uy + s * uz,
    t * ux * uz - s * uy,
    0,
    t * ux * uy - s * uz,
    t * uy * uy + c,
    t * uy * uz + s * ux,
    0,
    t * ux * uz + s * uy,
    t * uy * uz - s * ux,
    t * uz * uz + c,
    0,
    0,
    0,
    0,
    1,
  ]);
  const toOrigin = makeTranslationMat4(-pivot[0], -pivot[1], -pivot[2]);
  const back = makeTranslationMat4(pivot[0], pivot[1], pivot[2]);
  return mulMat4(back, mulMat4(r, toOrigin));
}

/** Computes a single joint's local world-delta 4×4 matrix at `value` (deg for hinge, mm for slide). */
export function computeJointDeltaMat4(joint: CustomJointSpec, value: number): Float32Array {
  const clamped = Math.max(joint.minVal, Math.min(joint.maxVal, value));
  if (joint.kind === "slide") {
    const len = Math.hypot(joint.axis[0], joint.axis[1], joint.axis[2]) || 1;
    return makeTranslationMat4(
      (joint.axis[0] / len) * clamped,
      (joint.axis[1] / len) * clamped,
      (joint.axis[2] / len) * clamped,
    );
  }
  return makeAxisRotationAroundPivotMat4(joint.axis, joint.pivotMm, clamped);
}

/**
 * Composes hierarchical joint transforms for every part instance.
 * If part B's joint declares `parentPartId: "partA"`, part B inherits part A's transform
 * before applying its own joint motion (cycle-safe up to depth 16).
 */
export function composeCustomKinematics(
  instances: PartInstance[],
  joints: CustomJointSpec[],
  jointValues: Record<string, number>,
): Map<string, Float32Array> {
  const solution = resolveJointDrives(joints, jointValues);
  // A malformed recipe must not display an impossible pose. The drawer explains why.
  if (!solution.ok) return new Map(instances.map((instance) => [instance.bodyId, instance.matrix16]));
  const jointByPart = new Map<string, CustomJointSpec>();
  for (const j of joints) {
    jointByPart.set(j.partId, j);
  }

  const deltaMemo = new Map<string, Float32Array>();
  const identity = new Float32Array([1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1]);

  const getCumulativeDelta = (partId: string, depth = 0): Float32Array => {
    const cached = deltaMemo.get(partId);
    if (cached) return cached;
    if (depth > 16) return identity;
    const joint = jointByPart.get(partId);
    if (!joint) {
      deltaMemo.set(partId, identity);
      return identity;
    }
    const rawVal = solution.travel.get(joint.id)!.value;
    const ownDelta = computeJointDeltaMat4(joint, rawVal);
    const parentDelta = joint.parentPartId
      ? getCumulativeDelta(joint.parentPartId, depth + 1)
      : identity;
    const composed = mulMat4(parentDelta, ownDelta);
    deltaMemo.set(partId, composed);
    return composed;
  };

  const out = new Map<string, Float32Array>();
  for (const inst of instances) {
    const delta = getCumulativeDelta(inst.partId);
    out.set(inst.bodyId, mulMat4(delta, inst.matrix16));
  }
  return out;
}

/**
 * Generates an articulated MuJoCo MJCF XML `<worldbody>` snippet with real `<joint>` tags
 * for multi-part custom assemblies (replacing the single welded rigid body when joints exist).
 */
export function buildArticulatedMujocoXml(
  parts: Array<{ partId: string; name: string; massGrams: number; bbox: [number, number, number, number, number, number] }>,
  joints: CustomJointSpec[],
): string {
  const jointByPart = new Map(joints.map((j) => [j.partId, j]));
  const childrenByParent = new Map<string, typeof parts>();
  const roots: typeof parts = [];

  for (const p of parts) {
    const j = jointByPart.get(p.partId);
    if (j?.parentPartId && parts.some((cand) => cand.partId === j.parentPartId)) {
      const list = childrenByParent.get(j.parentPartId) ?? [];
      list.push(p);
      childrenByParent.set(j.parentPartId, list);
    } else {
      roots.push(p);
    }
  }

  const renderBody = (p: (typeof parts)[number], indent: string): string => {
    const safeName = p.partId.replace(/[^a-zA-Z0-9_-]/g, "_");
    const sx = Math.max(0.002, (p.bbox[3] - p.bbox[0]) * 0.0005);
    const sy = Math.max(0.002, (p.bbox[4] - p.bbox[1]) * 0.0005);
    const sz = Math.max(0.002, (p.bbox[5] - p.bbox[2]) * 0.0005);
    const massKg = Math.max(0.005, p.massGrams / 1000);
    const j = jointByPart.get(p.partId);
    let jointXml = "";
    if (j) {
      const axLen = Math.hypot(j.axis[0], j.axis[1], j.axis[2]) || 1;
      const ax = `${(j.axis[0] / axLen).toFixed(4)} ${(j.axis[1] / axLen).toFixed(4)} ${(j.axis[2] / axLen).toFixed(4)}`;
      const pos = `${(j.pivotMm[0] / 1000).toFixed(4)} ${(j.pivotMm[1] / 1000).toFixed(4)} ${(j.pivotMm[2] / 1000).toFixed(4)}`;
      const range =
        j.kind === "slide"
          ? `${(j.minVal / 1000).toFixed(4)} ${(j.maxVal / 1000).toFixed(4)}`
          : `${((j.minVal * Math.PI) / 180).toFixed(4)} ${((j.maxVal * Math.PI) / 180).toFixed(4)}`;
      jointXml = `\n${indent}  <joint name="j_${safeName}" type="${j.kind}" axis="${ax}" pos="${pos}" limited="true" range="${range}" damping="0.15"/>`;
    } else {
      jointXml = `\n${indent}  <freejoint name="fj_${safeName}"/>`;
    }
    const kids = (childrenByParent.get(p.partId) ?? [])
      .map((child) => renderBody(child, `${indent}  `))
      .join("\n");
    return `${indent}<body name="b_${safeName}" pos="0 0 0">${jointXml}
${indent}  <geom type="box" size="${sx.toFixed(4)} ${sy.toFixed(4)} ${sz.toFixed(4)}" mass="${massKg.toFixed(4)}" friction="0.45 0.02 0.01"/>${kids ? `\n${kids}` : ""}
${indent}</body>`;
  };

  return `<mujoco model="open3dbuilds_articulated">
  <option timestep="0.004" gravity="0 0 -9.81"/>
  <worldbody>
    <geom name="desk" type="plane" size="2 2 0.1" friction="0.45 0.02 0.01"/>
${roots.map((r) => renderBody(r, "    ")).join("\n")}
  </worldbody>
</mujoco>`;
}
