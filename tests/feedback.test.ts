import {it} from "node:test";
import assert from "node:assert/strict";
import {feedback,buildFailure} from "@/lib/ai/engineering-feedback";

it("drafts bounded measurement summaries and excludes arbitrary text and geometry",()=>{
  const part={size:[10,20,30],overhangArea:50,watertight:true,label:"PRIVATE"};
  const report={parts:Array(20).fill(part),printWarnings:["PRIVATE"],interference:{maxOverlap:.001}};
  const summary=feedback(report,{peak:1.00000000001,displacement:.002,minimum:20,maximum:30},
    {ok:false},{requested:.5,effective:2,attempts:[]});
  assert.match(summary,/FEM peak: 1 MPa/);
  assert.match(summary,/20 to 30/);
  assert.match(summary,/Slicer: failed/);
  assert.match(summary,/0.5 → 2 mm/);
  assert.doesNotMatch(summary,/PRIVATE|Part 13:/);
});
it("maps errors without copying server logs",()=>{
  assert.match(buildFailure("PRIVATE Use a coarser mesh"),/budget/);
  assert.match(buildFailure("No triangular faces on patch -x"),/planar/);
  assert.doesNotMatch(buildFailure("PRIVATE unknown error"),/PRIVATE/);
  assert.match(buildFailure("Mesh volume error exceeds 4%"),/Refine/);
});
