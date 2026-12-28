// Run with node --expose-gc. Replicad logs finalizer errors instead of throwing.
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { createRequire } from "node:module";
import { resolve } from "node:path";
import { setImmediate } from "node:timers/promises";
import { setOC, makeBox, exportSTEP, importSTEP } from "replicad";

assert(global.gc, "Run with --expose-gc");
globalThis.require = createRequire(import.meta.url);
globalThis.__dirname = resolve("public/wasm");
const {default: init} = await import("../node_modules/replicad-opencascadejs/src/replicad_single.js");
setOC(await init({wasmBinary:readFileSync("public/wasm/replicad_single.wasm")}));
const errors = [];
const log = console.error;
console.error = (...args) => { errors.push(args.join(" ")); log(...args); };
try {
  for (let i=0; i<10; i++) {
    const shape = makeBox([0,0,0],[10+i,20,5]);
    const file = exportSTEP([{shape,name:"fixture",color:"#336699"}],{unit:"MM"});
    const restored = await importSTEP(file);
    assert(restored.mesh().triangles.length>0);
    restored.delete();
    shape.delete();
    global.gc();
    await setImmediate();
  }
  for(let i=0;i<3;i++){global.gc();await setImmediate()}
  assert.deepEqual(errors,[]);
  console.log("STEP lifetime regression passed");
} finally {
  console.error=log;
}
