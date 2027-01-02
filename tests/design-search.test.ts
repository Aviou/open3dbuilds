import { strict as assert } from "node:assert";
import { after, it } from "node:test";
import { POST } from "@/app/api/engineering/search/route";
import { checkNumbers, combinationCount, initialStudy, newVariable } from "@/lib/design/search";

const prior = process.env.ENGINEERING_PYTHON;
process.env.ENGINEERING_PYTHON = "/no-cad-for-request-validation";
after(() => {
  if (prior === undefined) delete process.env.ENGINEERING_PYTHON;
  else process.env.ENGINEERING_PYTHON = prior;
});

function solve(fields: Record<string, string | Blob> = {}, headers: Record<string, string> = {}) {
  const body = new FormData();
  body.append("action", "solve");
  for (const [k, v] of Object.entries(fields)) body.append(k, v);
  return POST(
    new Request("http://127.0.0.1:3000/api/engineering/search", {
      method: "POST",
      body,
      headers: {
        host: "127.0.0.1:3000",
        origin: "http://127.0.0.1:3000",
        "content-length": "1234",
        ...headers,
      },
    }),
  );
}
const onlyLinux = { skip: process.platform !== "linux" };
it("accepts only local same-origin study requests", async () => {
  for (const header of ["host", "origin", "x-forwarded-host"]) {
    assert.equal((await solve({}, { [header]: "example.org" })).status, 403);
  }
});
it("limits form size before starting any CAD process", onlyLinux, async () => {
  for (const length of ["NaN", "0", String(34 * 1024 ** 2)]) {
    assert.equal((await solve({}, { "content-length": length })).status, 413);
  }
});
it("requires a coherent input set including gauge and variants", onlyLinux, async () => {
  const example = "slide",
    study = JSON.stringify(initialStudy());
  const model = new Blob(["ISO-10303-21;"]);
  assert.equal((await solve({ example, study: "{" })).status, 400);
  assert.equal((await solve({ example, study, model })).status, 400);
  assert.equal(
    (await solve({ model, study: JSON.stringify({ ...initialStudy(), variants: [{}, {}] }) })).status,
    400,
  );
  assert.equal((await solve({ model, study: JSON.stringify({ ...initialStudy(), gauge: {} }) })).status, 400);
  assert.equal((await solve({ model, study, gauge: model })).status, 400);
  assert.equal((await solve({ study, model: new Blob(["x"]) })).status, 400);
  assert.equal(
    (await solve({ model, study: JSON.stringify({ ...initialStudy(), gauge: {} }), gauge: new Blob(["x"]) }))
      .status,
    400,
  );
});
it("counts the parameter grid and rejects nonfinite inputs and oversized grids", () => {
  const study = initialStudy();
  const part = { id: 1, size: [5, 10, 20], min: [0, 0, 0], max: [5, 10, 20], volume: 1000 };
  study.variables = [newVariable(part), newVariable(part, "x")];
  const input = { study, ranges: [] };
  assert.equal(combinationCount(input), 9);
  checkNumbers(input);
  study.variables[0].values = [NaN];
  assert.throws(() => checkNumbers(input), /incomplete/);
  study.variables.forEach((v) => (v.values = Array.from({ length: 17 }, (_, i) => i + 1)));
  assert.throws(() => checkNumbers(input), /256/);
});
