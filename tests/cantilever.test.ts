import { readFileSync } from "node:fs";
import { it } from "node:test";
import assert from "node:assert/strict";
import { asAssembly, fromAssembly, onGrid, readDesign, sample, parseProposal } from "@/lib/design/cantilever";
import { POST } from "@/app/api/engineering/optimize/route";

it("round-trips the design and reuses current beam sliders only on the matching recipe", () => {
  assert.deepEqual(JSON.parse(readFileSync("examples/cantilever.json", "utf8")), sample);
  const spec = asAssembly(sample);
  const params = { length: 85, width: 26, thickness: 15 };
  assert.deepEqual(fromAssembly(spec, params), { ...sample, ...params });
  assert.equal(fromAssembly(spec, { ...params, scale: 2 }), undefined);
  spec.primitives[0].kind = "sphere";
  assert.equal(fromAssembly(spec, params), undefined);
});
it("validates the full design, grid bounds and model response independently", () => {
  for (const patch of [
    { schema: "v2" },
    { young: 0 },
    { force: "5" },
    { maxThickness: 5 },
    { step: 0.1, maxThickness: 25 },
    { step: 0.75 },
    { thickness: 5.5 },
    { executable: "/usr/bin/false" },
  ])
    assert.throws(() => readDesign({ ...sample, ...patch }));
  assert(onGrid({ ...sample, step: 0.1 }, 6.1));
  assert.equal(parseProposal(sample, '{"thickness":14}'), 14);
  for (const msg of [
    '{"thickness":5.5}',
    '{"thickness":15,"force":0}',
    '{"thickness":"14"}',
    '{"thickness":20,"thickness":21}',
    '{"thickness":50}',
  ])
    assert.throws(() => parseProposal(sample, msg));
});
it("rejects foreign requests, invalid bounds and arbitrary options before launching a job", async () => {
  const before = process.env.ENGINEERING_PYTHON;
  const post = (patch: object = {}, origin = "http://localhost") => {
    const body = JSON.stringify({ ...sample, ...patch });
    return POST(
      new Request("http://localhost/api/engineering/optimize", {
        method: "POST",
        body,
        headers: {
          host: "localhost",
          origin,
          "content-type": "application/json",
          "content-length": String(body.length),
        },
      }),
    );
  };
  try {
    delete process.env.ENGINEERING_PYTHON;
    assert.equal((await post()).status, 403);
    if (process.platform !== "linux") return;
    process.env.ENGINEERING_PYTHON = "/no-python";
    assert.equal((await post({}, "http://example.org")).status, 403);
    assert.equal((await post({ force: -1 })).status, 400);
    assert.equal((await post({ script: "anything" })).status, 400);
  } finally {
    if (before === undefined) delete process.env.ENGINEERING_PYTHON;
    else process.env.ENGINEERING_PYTHON = before;
  }
});
