import fs from "node:fs";
import path from "node:path";

const root = process.cwd();
const outDir = path.join(root, "public", "wasm");
fs.mkdirSync(outDir, { recursive: true });

const copies = [
  ["node_modules/replicad-opencascadejs/src/replicad_single.wasm", "replicad_single.wasm"],
  ["node_modules/manifold-3d/manifold.wasm", "manifold.wasm"],
];

for (const [srcRel, destName] of copies) {
  const src = path.join(root, srcRel);
  const dest = path.join(outDir, destName);
  if (fs.existsSync(src)) {
    fs.copyFileSync(src, dest);
    console.log(`[copy-wasm] Copied ${destName} (${(fs.statSync(dest).size / 1024 / 1024).toFixed(2)} MB)`);
  } else {
    console.warn(`[copy-wasm] Missing ${srcRel}`);
  }
}
