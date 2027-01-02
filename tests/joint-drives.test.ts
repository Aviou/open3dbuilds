import { it } from "node:test";
import assert from "node:assert/strict";
import { composeCustomKinematics } from "@/lib/kernel/custom-kinematics";
import { resolveJointDrives } from "@/lib/kernel/joint-drives";
import { JOINTED_DESK_LAMP_SPEC } from "@/lib/kernel/spec-examples/jointed-desk-lamp";
import { useWorkbenchStore } from "@/stores/useWorkbenchStore";
import type { CustomJointSpec, PartInstance } from "@/workers/protocol";

const crank: CustomJointSpec = {
  id: "crank", label: "Crank", partId: "shaft", kind: "hinge", unit: "deg",
  axis: [0, 0, 1], pivotMm: [0, 0, 0], minVal: -720, maxVal: 720, defaultVal: 10,
};
const gear: CustomJointSpec = {
  ...crank, id: "gear", label: "Gear", partId: "gear",
  minVal: -360, maxVal: 360, defaultVal: 30, drivenBy: {jointId: "crank", ratio: -0.5},
};
const nut: CustomJointSpec = {
  ...crank, id: "nut", label: "Nut", partId: "nut", kind: "slide", unit: "mm",
  minVal: 0, maxVal: 5, defaultVal: 1, drivenBy: {jointId: "gear", ratio: 2 / 360},
};
const part: PartInstance = {
  bodyId: "body", partId: "nut", name: "Nut", colorHex: "#224466", material: "pla",
  materialLabel: "PLA", explodeDir: [0, 0, 0],
  matrix16: new Float32Array([1,0,0,0, 0,1,0,0, 0,0,1,0, 0,0,0,1]),
};

it("propagates limits through signed gears and a lead screw in arbitrary order", () => {
  const joints = [nut, crank, gear];
  const values = {crank: 600, nut: 5};
  const solved = resolveJointDrives(joints, values);
  assert.ok(solved.ok);
  assert.deepEqual(solved.travel.get("crank"), {min: -650, max: 370, value: 370});
  assert.equal(solved.travel.get("gear")!.value, -150);
  assert.equal(solved.travel.get("nut")!.value, 0);
  const pose = composeCustomKinematics([part], joints, {crank: -350, nut: 5});
  assert.equal(pose.get("body")![14], 2);
});

it("intersects independent branches and reports a locked input", () => {
  const same = {...nut, minVal: 1, drivenBy: {jointId: "crank", ratio: 0.1}};
  const opposed = {...gear, minVal: 30};
  const solved = resolveJointDrives([crank, same, opposed], {crank: 720});
  assert.ok(solved.ok);
  assert.deepEqual(solved.travel.get("crank"), {min: 10, max: 10, value: 10});
});

it("rejects cycles, dangling references and invalid drives with no partial pose", () => {
  for (const joints of [
    [nut, gear, {...crank, drivenBy: {jointId: "nut",ratio: 1}}],
    [nut, crank], [gear, crank, crank],
    ...[0, Infinity, NaN].map(ratio => [crank, {...nut, drivenBy: {jointId: "crank", ratio}}]),
  ]) {
    assert.equal(resolveJointDrives(joints, {}).ok, false);
    assert.deepEqual(composeCustomKinematics([part], joints, {crank: 10}).get("body"), part.matrix16);
  }
});

it("edits and restores a real lamp linkage via the workbench draft and undo stack", () => {
  const state = useWorkbenchStore.getState;
  const before = state();
  try {
    state().setCustomAssembly(JOINTED_DESK_LAMP_SPEC);
    assert.equal(state().setJointDrive("head", {jointId: "elbow", ratio: -1}), null);
    assert.ok(state().hasUnsavedDraft);
    assert.match(state().setJointDrive("elbow", {jointId: "head", ratio: 1})!, /itself/);
    state().setCustomJointValue("elbow", -60);
    const pose = composeCustomKinematics(
      [{...part, partId: "head"}], state().customSpec!.joints!, state().customJointValues
    ).get("body")!;
    // Two opposite X rotations on parent and child cancel in orientation only.
    assert.ok(Math.abs(pose[5] - 1) < 1e-6);
    assert.ok(Math.abs(pose[6]) < 1e-6);
    assert.ok(Math.abs(pose[14]) > 1);
    state().undo();
    assert.equal(state().customSpec!.joints![2].drivenBy, undefined);
    state().redo();
    assert.equal(state().customSpec!.joints![2].drivenBy?.ratio, -1);
    assert.equal(state().setJointDrive("head"), null);
    assert.equal(state().customSpec!.joints![2].drivenBy, undefined);
    assert.equal(JOINTED_DESK_LAMP_SPEC.joints![2].drivenBy, undefined);
  } finally {
    useWorkbenchStore.setState(before);
  }
});
