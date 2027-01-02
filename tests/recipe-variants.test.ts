import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { createRequire } from "node:module";
import { resolve } from "node:path";
import { it, before, beforeEach, afterEach, type TestContext } from "node:test";
import { generateRecipes, recipeParameters } from "@/lib/design/recipe-variants";
import { CadKernelSupervisor } from "@/lib/kernel/supervisor";
import { buildCustomAssembly, type ManifoldApi } from "@/lib/kernel/dsl-runtime";
import { exportCustomSpecToAnalyticStep, type ReplicadLike } from "@/lib/kernel/exporters/export-step-brep";
import { executeReplicadCode, exportReplicadCodeToStep } from "@/lib/kernel/replicad-sandbox";
import { useWorkbenchStore as store } from "@/stores/useWorkbenchStore";
import type { CustomAssemblySpec, KernelBuildResponse, StepExportResponse } from "@/workers/protocol";

const spec: CustomAssemblySpec = {
  id: "test-plate",
  title: "Drilled plate and post",
  description: "Two solids with a live hole",
  params: [
    { key: "bore", label: "Bore", unit: "mm", min: 2, max: 12, value: 4, step: 0.5 },
    { key: "height", label: "Height", unit: "mm", min: 1, max: 10, value: 3, step: 1 },
  ],
  primitives: [
    {
      id: "plate",
      name: "Plate",
      kind: "box",
      position: [0, 0, 0],
      size: [40, 30, 3],
      sizeExpr: ["40", "30", "height"],
      colorHex: "#55aabb",
    },
    {
      id: "bore",
      name: "Hole",
      kind: "cylinder",
      operation: "subtract",
      position: [4, 0, 0],
      size: [4, 4, 20],
      sizeExpr: ["bore", "bore", "20"],
      targetIds: ["plate"],
      colorHex: "#000000",
    },
    { id: "post", name: "Post", kind: "box", position: [42, 0, 0], size: [10, 10, 8], colorHex: "#aabbcc" },
  ],
};
const drain = () => {};
const original = store.getState();
let manifold: ManifoldApi;
let rep: ReplicadLike;
let readVolume: (bytes: Uint8Array) => Promise<number>;

before(async () => {
  const { default: loader } = await import("../node_modules/manifold-3d/manifold.js");
  const api = await loader({ locateFile: () => resolve("public/wasm/manifold.wasm") });
  api.setup();
  manifold = api as unknown as ManifoldApi;
  Object.assign(globalThis, { require: createRequire(import.meta.url), __dirname: resolve("public/wasm") });
  const lib = await import("../node_modules/replicad/dist/replicad.js");
  const { default: init } = await import("../node_modules/replicad-opencascadejs/src/replicad_single.js");
  const factory = init as (options: { wasmBinary: Buffer }) => ReturnType<typeof init>;
  lib.setOC(await factory({ wasmBinary: readFileSync("public/wasm/replicad_single.wasm") }));
  rep = lib as unknown as ReplicadLike;
  readVolume = async (bytes) => {
    const shape = await lib.importSTEP(new Blob([new Uint8Array(bytes)]));
    try {
      return lib.measureVolume(shape as Parameters<typeof lib.measureVolume>[0]);
    } finally {
      shape.delete();
    }
  };
});
beforeEach(() => {
  store.getState().setCustomAssembly(spec);
  store.setState({ activeView: "workbench", isBuilding: false, activeProjectId: "first" });
});
afterEach(() => store.setState(original, true));

// Only replace Web Worker transport. Exercise the same native builders and STEP serialization as the worker.
function install(t: TestContext, modify?: (res: StepExportResponse) => void) {
  const prototype = CadKernelSupervisor.prototype;
  t.mock.method(
    prototype,
    "build",
    async ({ customSpec: s, params }: { customSpec: CustomAssemblySpec; params: Record<string, number> }) => {
      const built = s.replicadCode
        ? executeReplicadCode(rep, s.id, s.replicadCode, params, "standard")
        : buildCustomAssembly(s, params, {}, "standard", manifold);
      return { ...built, wasmStatus: { manifoldReady: true, replicadReady: true } } as KernelBuildResponse;
    },
  );
  t.mock.method(
    prototype,
    "exportAnalyticStep",
    async ({
      customSpec: s,
      params,
      expectedVolumeMm3,
    }: {
      customSpec: CustomAssemblySpec;
      params: Record<string, number>;
      expectedVolumeMm3: number;
    }) => {
      const file = s.replicadCode
        ? await exportReplicadCodeToStep(rep, s.replicadCode, params)
        : await exportCustomSpecToAnalyticStep(rep, s, params, expectedVolumeMm3);
      const res: StepExportResponse = { type: "step_export_result", requestId: "test", ok: true, ...file };
      modify?.(res);
      return res;
    },
  );
}

it("exports an analytic through-hole and a second solid for every combination, then applies one undoable edit", async (t) => {
  install(t);
  store.getState().setParam("bore", 5);
  const old = store.getState();
  assert.equal(recipeParameters()[0].value, 5);
  const steps: number[] = [];
  const result = await generateRecipes(
    [
      { key: "bore", values: [5, 6, 6] },
      { key: "height", values: [3, 4] },
    ],
    (done, n) => {
      assert.equal(n, 4);
      steps.push(done);
    },
    new AbortController().signal,
  );
  assert.deepEqual(steps, [0, 1, 2, 3, 4]);
  assert.deepEqual(
    result.variants.map((v) => v.values),
    [
      { bore: 5, height: 3 },
      { bore: 5, height: 4 },
      { bore: 6, height: 3 },
      { bore: 6, height: 4 },
    ],
  );
  for (const {
    bytes,
    values: { bore, height },
  } of result.variants) {
    const text = new TextDecoder().decode(bytes);
    assert.match(text, /CYLINDRICAL_SURFACE/);
    const volume = await readVolume(bytes);
    const expected = 800 + height * (40 * 30 - Math.PI * (bore / 2) ** 2);
    assert.ok(Math.abs(volume - expected) < 1e-4);
  }
  assert.equal(store.getState(), old);
  result.apply(0);
  assert.equal(store.getState(), old);
  assert.throws(() => result.apply(4));
  result.variants[3].values.height = 500;
  result.apply(3);
  assert.deepEqual(store.getState().params, { height: 4, bore: 6, scale: 1 });
  assert.equal(store.getState().undoState.past.length, old.undoState.past.length + 1);
  assert.throws(() => result.apply(1), /changed/);
  store.getState().undo();
  assert.deepEqual(store.getState().params, old.params);
  store.getState().redo();
  assert.equal(store.getState().params.height, 4);
});

it("inspects just the current design and rejects stale selections", async (t) => {
  install(t);
  const inspection = await generateRecipes([], drain, new AbortController().signal);
  assert.deepEqual(
    inspection.variants.map((v) => v.values),
    [{}],
  );
  const result = await generateRecipes([{ key: "bore", values: [7] }], drain, new AbortController().signal);
  assert.deepEqual(
    result.variants.map((v) => v.values),
    [{ bore: 4 }, { bore: 7 }],
  );
  store.setState({ activeProjectId: "another-project" });
  assert.throws(() => result.apply(1), /changed/);
  assert.equal(store.getState().params.bore, 4);
});

it("rejects a changed STEP product order even with two valid bodies", async (t) => {
  install(t, (res) => {
    const step = new TextDecoder().decode(res.bytes);
    res.bytes = new TextEncoder().encode(
      step.replaceAll("Plate", "temp").replaceAll("Post", "Plate").replaceAll("temp", "Post"),
    );
  });
  await assert.rejects(generateRecipes([], drain, new AbortController().signal), /STEP body order/);
});

it("stops a sweep if two parts auto-fuse into a different grouping", async (t) => {
  install(t);
  const moving = structuredClone(spec);
  moving.primitives[2].positionExpr = ["height*4", "0", "0"];
  moving.primitives[2].colorHex = moving.primitives[0].colorHex;
  store.getState().setCustomAssembly(moving);
  store.setState({ isBuilding: false });
  await assert.rejects(
    generateRecipes([{ key: "height", values: [9] }], drain, new AbortController().signal),
    /grouping/,
  );
});

it("rejects unsupported, invalid, oversized and cancelled searches without touching the model", async (t) => {
  const build = t.mock.method(CadKernelSupervisor.prototype, "build", () => {
    throw Error("unexpected build");
  });
  const controller = new AbortController();
  for (const ranges of [
    [{ key: "missing", values: [1] }],
    [{ key: "height", values: [] }],
    [{ key: "bore", values: [3.1] }],
    [{ key: "bore", values: [NaN] }],
    [{ key: "bore", values: [40] }],
    [
      { key: "bore", values: [2] },
      { key: "bore", values: [4] },
    ],
    [
      { key: "height", values: [1, 2, 4, 5, 6, 7] },
      { key: "bore", values: [2, 3, 5, 6] },
    ],
  ])
    await assert.rejects(generateRecipes(ranges, drain, controller.signal), /Choose|Limit/);
  const aborted = generateRecipes([], () => controller.abort(), controller.signal);
  await assert.rejects(aborted, { name: "AbortError" });
  store.setState({ suppressedFeatures: { bore: true } });
  assert.deepEqual(recipeParameters(), []);
  await assert.rejects(generateRecipes([], drain, new AbortController().signal), /restore/);
  assert.equal(build.mock.callCount(), 0);
});

it("rebuilds a one-body Replicad script while keeping source out of the result", async (t) => {
  install(t);
  const scripted: CustomAssemblySpec = {
    ...spec,
    primitives: [],
    params: [spec.params![1]],
    replicadCode:
      'function build(p,r){return [{id:"shoe",name:"Bracket",shape:r.makeBox([0,0,0],[6,10,p.height])}]}',
  };
  store.getState().setCustomAssembly(scripted);
  store.setState({ isBuilding: false });
  assert.deepEqual(
    recipeParameters().map((p) => p.key),
    ["height"],
  );
  const { variants } = await generateRecipes(
    [{ key: "height", values: [5] }],
    drain,
    new AbortController().signal,
  );
  for (const { bytes, values } of variants) {
    assert.doesNotMatch(new TextDecoder().decode(bytes), /function build/);
    assert.ok(Math.abs((await readVolume(bytes)) - 60 * values.height) < 1e-4);
  }
});

it("cancels a pending build, disposes its own worker and leaves the workbench intact", async (t) => {
  const controller = new AbortController();
  t.mock.method(
    CadKernelSupervisor.prototype,
    "build",
    () => new Promise(() => queueMicrotask(() => controller.abort())),
  );
  const dispose = t.mock.method(CadKernelSupervisor.prototype, "dispose");
  const before = store.getState();
  await assert.rejects(generateRecipes([], drain, controller.signal), { name: "AbortError" });
  assert.equal(dispose.mock.callCount(), 1);
  assert.equal(store.getState(), before);
});
