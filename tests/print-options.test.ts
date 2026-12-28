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
it("normalizes custom plate layout and per-part overrides",()=>{
  assert.deepEqual(printOptions(JSON.stringify({bed:"220 210 250",exclude:"0 1 5 6, 8 9 10 11",only:"part001 part002",partColors:"part002=#ffAA00",assembled:true})),
    {bed:[220,210,250],exclude:[[0,1,5,6],[8,9,10,11]],only:["part001","part002"],partColors:["part002=#ffAA00"],assembled:true});
});
it("rejects malformed, ambiguous or unsafe layout options",()=>{
  for(const row of [{bed:"0 1 2"},{bed:"1 2 3,4 5 6"},{exclude:"0 2 1 1"},{only:"--reset"},{partColors:"part001=#112233 part001=#abcdef"},{partColors:"part001=#112233",singleColor:"#abcdef"}])
    assert.throws(()=>printOptions(JSON.stringify(row)));
});
it("requires a known material when overriding the import assumption",()=>{
  assert.deepEqual(printOptions('{"material":"PLA"}'),{material:"PLA"});
  assert.throws(()=>printOptions('{"material":"PLA (assumed)"}'));
});
