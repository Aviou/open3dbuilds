import assert from "node:assert/strict";
import { it } from "node:test";
import { POST } from "@/app/api/engineering/route";

it("requires local opt-in and rejects invalid FEM requests before execution", async () => {
  const prior = process.env.ENGINEERING_PYTHON;
  const post = (extra:Record<string,string> = {}) => POST(new Request("http://localhost/api/engineering",{
    method:"POST",body:"invalid",headers:{host:"localhost",origin:"http://localhost",
    "content-type":"application/step","content-length":"7",...extra}}));
  try {
    delete process.env.ENGINEERING_PYTHON;
    assert.equal((await post()).status,403);
    if(process.platform !== "linux") return;
    process.env.ENGINEERING_PYTHON = "/no-engine";
    assert.equal((await post({origin:"https://example.com"})).status,403);
    assert.equal((await post({"content-length":"17000000"})).status,413);
    assert.equal((await post({"x-study":"{}"})).status,400);
    assert.equal((await post()).status,400);
  } finally {
    if(prior === undefined) delete process.env.ENGINEERING_PYTHON;
    else process.env.ENGINEERING_PYTHON = prior;
  }
});
