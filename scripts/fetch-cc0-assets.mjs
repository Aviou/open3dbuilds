#!/usr/bin/env node
/**
 * open3dbuilds CC0 1.0 Asset Fetcher (Spec 06 §4.3)
 * Fetches genuine lightweight 1K CC0 1.0 ambientCG PBR textures (Wood049 oak + Plaster001)
 * and Poly Haven CC0 sky/room HDRI into public/assets/, keeping total footprint < 4 MB,
 * and writes public/assets/LICENSES.md.
 *
 * Usage: node scripts/fetch-cc0-assets.mjs
 */

import fs from "node:fs";
import path from "node:path";
import { unzipSync } from "fflate";

const ROOT = process.cwd();
const ASSETS_DIR = path.join(ROOT, "public", "assets");

const SURFACES = [
  {
    id: "oak",
    source: "ambientCG Wood049 (1K-JPG, CC0 1.0)",
    url: "https://ambientcg.com/get?file=Wood049_1K-JPG.zip",
    destDir: "surfaces/oak",
    keepFiles: {
      Color: "color.jpg",
      NormalGL: "normal.jpg",
      Roughness: "roughness.jpg",
    },
  },
  {
    id: "plaster",
    source: "ambientCG Plaster001 (1K-JPG, CC0 1.0)",
    url: "https://ambientcg.com/get?file=Plaster001_1K-JPG.zip",
    destDir: "surfaces/plaster",
    keepFiles: {
      Color: "color.jpg",
      NormalGL: "normal.jpg",
      Roughness: "roughness.jpg",
    },
  },
];

const HDRIS = [
  {
    id: "daylight-room",
    source: "Poly Haven kloofendal_48d_partly_cloudy_puresky (1K HDR, CC0 1.0)",
    url: "https://dl.polyhaven.org/file/ph-assets/HDRIs/hdr/1k/kloofendal_48d_partly_cloudy_puresky_1k.hdr",
    destFile: "hdri/daylight-room.hdr",
  },
];

async function fetchBuffer(url) {
  const res = await fetch(url, {
    redirect: "follow",
    headers: { "User-Agent": "open3dbuilds-cc0-fetcher/1.0" },
  });
  if (!res.ok) throw new Error(`HTTP ${res.status} for ${url}`);
  return new Uint8Array(await res.arrayBuffer());
}

async function main() {
  fs.mkdirSync(path.join(ASSETS_DIR, "surfaces"), { recursive: true });
  fs.mkdirSync(path.join(ASSETS_DIR, "hdri"), { recursive: true });
  fs.mkdirSync(path.join(ASSETS_DIR, "props"), { recursive: true });
  fs.mkdirSync(path.join(ASSETS_DIR, "local-overrides"), { recursive: true });

  const downloadedLog = [];
  let totalBytes = 0;

  for (const surf of SURFACES) {
    const outDir = path.join(ASSETS_DIR, surf.destDir);
    fs.mkdirSync(outDir, { recursive: true });
    const colorPath = path.join(outDir, "color.jpg");

    if (fs.existsSync(colorPath)) {
      console.log(`[fetch-cc0-assets] Cached surface: ${surf.id}`);
      for (const f of Object.values(surf.keepFiles)) {
        const p = path.join(outDir, f);
        if (fs.existsSync(p)) totalBytes += fs.statSync(p).size;
      }
      downloadedLog.push({ id: surf.id, source: surf.source, url: surf.url, status: "available" });
      continue;
    }

    try {
      console.log(`[fetch-cc0-assets] Downloading ${surf.source}...`);
      const zipBytes = await fetchBuffer(surf.url);
      const entries = unzipSync(zipBytes);
      let extracted = 0;
      for (const [entryName, data] of Object.entries(entries)) {
        for (const [token, outName] of Object.entries(surf.keepFiles)) {
          if (entryName.includes(`_${token}.`) && /\.(jpg|jpeg|png|webp)$/i.test(entryName)) {
            const destPath = path.join(outDir, outName);
            fs.writeFileSync(destPath, data);
            totalBytes += data.byteLength;
            extracted++;
          }
        }
      }
      console.log(`[fetch-cc0-assets] Extracted ${extracted} map(s) to ${surf.destDir}`);
      downloadedLog.push({ id: surf.id, source: surf.source, url: surf.url, status: "available" });
    } catch (err) {
      console.warn(`[fetch-cc0-assets] Could not fetch ${surf.id} (will use procedural PBR fallback): ${err.message}`);
      downloadedLog.push({ id: surf.id, source: surf.source, url: surf.url, status: "fallback" });
    }
  }

  for (const sky of HDRIS) {
    const destPath = path.join(ASSETS_DIR, sky.destFile);
    if (fs.existsSync(destPath)) {
      totalBytes += fs.statSync(destPath).size;
      console.log(`[fetch-cc0-assets] Cached HDRI: ${sky.destFile}`);
      downloadedLog.push({ id: sky.id, source: sky.source, url: sky.url, status: "available" });
      continue;
    }
    try {
      console.log(`[fetch-cc0-assets] Downloading ${sky.source}...`);
      const bytes = await fetchBuffer(sky.url);
      // Keep lean under budget: skip if single HDRI alone exceeds 2.5 MB
      if (bytes.byteLength <= 2.5 * 1024 * 1024) {
        fs.writeFileSync(destPath, bytes);
        totalBytes += bytes.byteLength;
        console.log(`[fetch-cc0-assets] Saved ${sky.destFile} (${(bytes.byteLength / 1024).toFixed(0)} KB)`);
        downloadedLog.push({ id: sky.id, source: sky.source, url: sky.url, status: "available" });
      } else {
        console.warn(`[fetch-cc0-assets] Skipped oversized HDRI (${(bytes.byteLength / 1024 / 1024).toFixed(2)} MB)`);
        downloadedLog.push({ id: sky.id, source: sky.source, url: sky.url, status: "fallback" });
      }
    } catch (err) {
      console.warn(`[fetch-cc0-assets] Could not fetch ${sky.id}: ${err.message}`);
      downloadedLog.push({ id: sky.id, source: sky.source, url: sky.url, status: "fallback" });
    }
  }

  const licensesMd = `# CC0 1.0 Public Domain Visual Assets Attribution

All external surface PBR maps and sky HDRIs fetched by \`scripts/fetch-cc0-assets.mjs\` are released under **CC0 1.0 Universal (Public Domain Dedication)**.

| Asset Slot | Source | License | Status |
| :--- | :--- | :--- | :--- |
${downloadedLog.map((d) => `| \`${d.id}\` | [${d.source}](${d.url}) | CC0 1.0 Universal | ${d.status} |`).join("\n")}

- **ambientCG** (https://ambientcg.com) — CC0 1.0 Public Domain PBR Materials (\`Wood049\`, \`Plaster001\`).
- **Poly Haven** (https://polyhaven.com) — CC0 1.0 Public Domain HDRIs (\`kloofendal_48d_partly_cloudy_puresky\`).
- Any missing asset slot seamlessly falls back to \`open3dbuilds\` procedural GLSL PBR shaders and procedural prop builders at runtime.
`;

  fs.writeFileSync(path.join(ASSETS_DIR, "LICENSES.md"), licensesMd);
  fs.writeFileSync(
    path.join(ASSETS_DIR, "surfaces", "manifest.json"),
    JSON.stringify(
      {
        oak: fs.existsSync(path.join(ASSETS_DIR, "surfaces/oak/color.jpg")),
        plaster: fs.existsSync(path.join(ASSETS_DIR, "surfaces/plaster/color.jpg")),
        hdriDaylight: fs.existsSync(path.join(ASSETS_DIR, "hdri/daylight-room.hdr")),
      },
      null,
      2,
    ),
  );
  console.log(`[fetch-cc0-assets] Done! Total CC0 asset size: ${(totalBytes / 1024 / 1024).toFixed(2)} MB`);
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
