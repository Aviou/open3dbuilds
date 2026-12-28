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

// Apply the same React 19 deferred-unmount guard to @react-three/drei/web/Html.js via
// copy-on-write (unlink before write so pnpm's global hardlink store is never mutated)
// so local `next dev --turbopack` runs identically to webpack production builds.
const dreiHtmlPath = path.join(root, "node_modules", "@react-three", "drei", "web", "Html.js");
if (fs.existsSync(dreiHtmlPath)) {
  try {
    const src = fs.readFileSync(dreiHtmlPath, "utf8");
    const oldCreate = "const currentRoot = root.current = ReactDOM.createRoot(el);";
    const oldCleanup = "if (target) target.removeChild(el);\n        currentRoot.unmount();";
    if (!src.includes("__dreiPendingUnmount") && src.includes(oldCreate) && src.includes(oldCleanup)) {
      const patched = src
        .replace(
          oldCreate,
          "if (el.__dreiPendingUnmount) { clearTimeout(el.__dreiPendingUnmount); el.__dreiPendingUnmount = undefined; }\n      const currentRoot = root.current = el.__dreiRoot || (el.__dreiRoot = ReactDOM.createRoot(el));",
        )
        .replace(
          oldCleanup,
          "if (target && el.parentNode === target) target.removeChild(el);\n        el.__dreiPendingUnmount = setTimeout(() => { el.__dreiPendingUnmount = undefined; if (el.__dreiRoot === currentRoot) el.__dreiRoot = undefined; currentRoot.unmount(); }, 0);",
        );
      const realHtml = fs.realpathSync(dreiHtmlPath);
      fs.unlinkSync(realHtml);
      fs.writeFileSync(realHtml, patched, "utf8");
      console.log("[copy-wasm] Applied React 19 deferred-unmount guard to @react-three/drei/web/Html.js");
    }
  } catch (err) {
    console.warn("[copy-wasm] Skipped drei Html.js guard (webpack loader still active):", err.message);
  }
}

// Replicad 0.19.1 registers both a raw XSControl_WorkSession and its owning
// Handle for finalization. Let the default STEPCAF writer own its session.
// Keep the original initialization of units and all export metadata flags.
const replicad = path.join(root, "node_modules", "replicad");
if (JSON.parse(fs.readFileSync(path.join(replicad, "package.json"), "utf8")).version === "0.19.1") {
  for (const file of ["replicad.js", "replicad.cjs", "replicad.umd.cjs"]) {
    const target = path.join(replicad, "dist", file);
    const source = fs.readFileSync(target, "utf8");
    const replacement = "const writer = r(new oc.STEPCAFControl_Writer_1()); // writer owns the session";
    if (source.includes(replacement)) continue;
    const original = /const session = r\(new oc\.XSControl_WorkSession\(\)\);\s+const writer = r\(\s+new oc\.STEPCAFControl_Writer_2\(\s+r\(new oc\.Handle_XSControl_WorkSession_2\(session\)\),\s+false\s+\)\s+\);/;
    if (!original.test(source)) throw Error("Unexpected Replicad STEP exporter in " + file);
    const temp = target + "." + process.pid;
    fs.writeFileSync(temp, source.replace(original, replacement), {flag:"wx"});
    fs.renameSync(temp, target);
  }
}
