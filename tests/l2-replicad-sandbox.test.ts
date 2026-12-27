import { describe, it } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { createRequire } from "node:module";
import {
  DEFAULT_REPLICAD_TEMPLATE,
  executeReplicadCode,
  exportReplicadCodeToStep,
  validateReplicadSource,
} from "@/lib/kernel/replicad-sandbox";
import { verifyStepBytes } from "@/lib/kernel/exporters/verify-export";

// eslint-disable-next-line @typescript-eslint/no-explicit-any
let cachedReplicad: Record<string, any> | null = null;
// eslint-disable-next-line @typescript-eslint/no-explicit-any
async function getReplicad(): Promise<Record<string, any>> {
  if (cachedReplicad) return cachedReplicad;
  const req = createRequire(path.resolve(process.cwd(), "package.json"));
  (globalThis as Record<string, unknown>).__dirname = path.resolve(process.cwd(), "public/wasm");
  (globalThis as Record<string, unknown>).require = req;
  const [replicad, ocMod] = await Promise.all([
    import("replicad"),
    import("replicad-opencascadejs/src/replicad_single.js"),
  ]);
  const factory = (ocMod as unknown as { default: (opts: { wasmBinary: Buffer }) => Promise<unknown> }).default;
  const wasmBinary = fs.readFileSync(path.resolve(process.cwd(), "public/wasm/replicad_single.wasm"));
  const oc = await factory({ wasmBinary });
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  replicad.setOC(oc as any);
  cachedReplicad = replicad as unknown as Record<string, unknown>;
  return cachedReplicad;
}

describe("L2 sandboxed Replicad JS B-Rep engine (OpenCASCADE WASM)", () => {
  it("blocks sandbox escape vectors while allowing valid build(p, r) scripts", () => {
    assert.equal(validateReplicadSource("function build(p, r) { return fetch('http://evil'); }").ok, false);
    assert.equal(validateReplicadSource("function build(p, r) { return globalThis.process; }").ok, false);
    assert.equal(validateReplicadSource("function build(p, r) { return ({}).constructor('return 1')(); }").ok, false);
    assert.equal(validateReplicadSource("function build(p, r) { return eval('1+1'); }").ok, false);
    assert.equal(validateReplicadSource("const x = 1;").ok, false);
    assert.equal(validateReplicadSource(DEFAULT_REPLICAD_TEMPLATE).ok, true);
  });

  it("executes real loft + boolean cut + post-boolean 3D fillet and exports unified analytic B-Rep STEP", async () => {
    const replicad = await getReplicad();
    const params = { width: 60, depth: 44, height: 32, fillet: 2.5 };

    const built = executeReplicadCode(
      replicad,
      "loft-nozzle",
      DEFAULT_REPLICAD_TEMPLATE,
      params,
      "draft",
    );
    assert.equal(built.parts.length, 1);
    const part = built.parts[0];
    assert.equal(part.engineUsed, "replicad");
    assert.equal(part.isWatertight, true, "Lofted + cut + filleted B-Rep mesh must be watertight");
    assert.ok(part.volumeMm3 > 10_000, `Expected substantial nozzle volume, got ${part.volumeMm3}`);
    assert.ok(part.edgeLines.length > 0, "Expected crisp CAD edge polylines");

    // Export STEP from the exact same Replicad script -> verified analytic ISO-10303-21 B-Rep
    const stepRes = await exportReplicadCodeToStep(replicad, DEFAULT_REPLICAD_TEMPLATE, params);
    const check = verifyStepBytes(stepRes.bytes);
    assert.equal(check.ok, true, `STEP verification failed: ${check.warning}`);
    const stepText = new TextDecoder().decode(stepRes.bytes);
    assert.match(stepText, /CYLINDRICAL_SURFACE|B_SPLINE_SURFACE/);
  });

  it("applies safe fillet fallback and emits a diagnostic warning instead of crashing on huge radii", async () => {
    const replicad = await getReplicad();
    const hugeFilletCode = `
      function build(p, r) {
        let box = r.makeBox([-10, -10, 0], [10, 10, 10]);
        // R=500 mm is impossible on a 20x20x10 box -> safe wrapper must fall back gracefully!
        box = box.fillet(500);
        return [{ name: "Fallback Box", shape: box, colorHex: "#c4694b" }];
      }
    `;
    const built = executeReplicadCode(replicad, "huge-fillet", hugeFilletCode, {}, "draft");
    assert.equal(built.parts.length, 1);
    assert.equal(built.parts[0].isWatertight, true);
    assert.ok(
      built.diagnostics.some((d) => d.code === "FILLET_LEFT_SHARP" || d.code === "FILLET_REDUCED"),
      "Expected fillet fallback diagnostic warning",
    );
  });
});
