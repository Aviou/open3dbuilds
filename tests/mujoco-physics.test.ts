import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { MujocoWorld, type MujocoModule } from "@/lib/physics/mujoco-sim";

describe("Real MuJoCo WASM mj_step solver", () => {
  it("drops a rigid body under gravity, makes oak-desk contact, and lifts under grab force", async () => {
    const mod = await import("../node_modules/mujoco-js/dist/mujoco_wasm.js");
    const loadMujoco = (mod as unknown as { default: () => Promise<MujocoModule> }).default;
    const mj = await loadMujoco();

    const world = new MujocoWorld(mj, "unit_test", [
      {
        id: "assembly",
        originMm: [0, 0, 0],
        radiusMm: 50,
        heightMm: 100,
        massGrams: 212,
        friction: 0.48,
        shape: "box",
      },
      {
        id: "mug",
        originMm: [195, -55, 0],
        radiusMm: 54,
        heightMm: 94,
        massGrams: 340,
        friction: 0.62,
        shape: "cylinder",
      },
    ]);

    try {
      // 1. Drop assembly from Z = 140 mm above desk and step 0.45s
      world.setBodyState("assembly", [0, 0, 140], [10, -8, 0], [40, 0, 0], [20, 0, 0]);
      let sawContact = false;
      for (let i = 0; i < 28; i++) {
        const res = world.step(0.016);
        if (res.contactCount > 0) sawContact = true;
      }
      const afterDrop = world.readBody("assembly")!;
      assert.equal(sawContact, true, "MuJoCo must detect real desk plane contacts");
      assert.ok(afterDrop.offsetMm[2] < 25, `Expected body to fall onto desk, got Z=${afterDrop.offsetMm[2]}`);

      // 2. Apply hand-weld grab force targeting Z = 120 mm and verify MuJoCo lifts it
      for (let i = 0; i < 30; i++) {
        world.step(0.016, { bodyId: "assembly", targetOffsetMm: [30, -15, 120] });
      }
      const afterGrab = world.readBody("assembly")!;
      assert.ok(afterGrab.offsetMm[2] > 60, `Expected grab force to lift body, got Z=${afterGrab.offsetMm[2]}`);
      assert.ok(afterGrab.offsetMm[0] > 10, `Expected grab force to move body in +X, got X=${afterGrab.offsetMm[0]}`);
    } finally {
      world.dispose();
    }
  });
});
