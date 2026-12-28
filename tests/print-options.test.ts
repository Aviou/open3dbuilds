import {it} from "node:test";
import assert from "node:assert/strict";
import {printOptions} from "@/lib/print-options";
it("preserves zero overrides and drops arbitrary keys",()=>{
  assert.deepEqual(printOptions('{"infill":0,"margin":0,"compare":true,"binary":"ignored"}'),{infill:0,margin:0,compare:true});
});
it("validates printer override ranges and layer/nozzle ratio",()=>{
  for(const raw of ['{"nozzle":0.4,"layer":0.4}','{"walls":1.5}','{"infill":101}','{"reserve":-1}','{"layer":"0.2"}'])
    assert.throws(()=>printOptions(raw));
});
