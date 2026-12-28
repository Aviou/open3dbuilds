import {it} from "node:test";
import assert from "node:assert/strict";
import {geometryEdits,viewerEdits} from "@/lib/viewer-edits";

const base={revision:"abc",version:"v001",sourceHash:"file"};
const circle={part:"part001",op:"cut",kind:"circle",plane:"XY",points:[[0,0],[2,0]],offset:-5,depth:10};
const changes={params:{scale:1.1},sketches:[circle],printer:"custom",bed:[200,210,220],
  sliceOverrides:{infill:0},colors:{part001:"#112233"},keepouts:[[0,0,10,20]]};
const file={base:base.revision,sourceHash:base.sourceHash,version:base.version,changes};

it("imports a matching Studio request and keeps numeric zero",()=>{
  const {fields}=viewerEdits(JSON.stringify(file),base);
  assert.equal(fields.infill,"0");
  assert.equal(fields.bed,"200 210 220");
  assert.equal(fields.exclude,"0 0 10 20");
  assert.equal(fields.partColors,"part001=#112233");
  assert.equal(fields.scale,"1.1");
  assert.deepEqual(JSON.parse(fields.sketches),[circle]);
});
it("rejects stale changes and invalid printer input",()=>{
  for(const patch of [{base:"def"},{version:"v002"},{sourceHash:"other"},{changes:{...changes,nozzle:-1}}])
    assert.throws(()=>viewerEdits(JSON.stringify({...file,...patch}),base));
});
it("bounds geometry and accepts only known sketch attributes",()=>{
  for(const patch of [{part:"--help"},{op:"execute"},{points:[[0,0]]},{plane:"AB"},{depth:0},{offset:1e6}])
    assert.throws(()=>geometryEdits(JSON.stringify({scale:1,sketches:[{...circle,...patch}]})));
  assert.deepEqual(geometryEdits(JSON.stringify({scale:1,sketches:[{...circle,extra:"unused"}]})).sketches,[circle]);
});
