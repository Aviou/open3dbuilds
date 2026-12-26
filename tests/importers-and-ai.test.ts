import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { importSvg, importDxf } from "@/lib/importers/import-vector";
import { computeFeatureDigest } from "@/lib/importers/feature-digest";
import { buildFacesMetaFromMesh } from "@/lib/kernel/topo-naming";
import { computeBBox, processNormalsAndCrispEdges } from "@/lib/kernel/normals-and-edges";
import { toAiImagePart } from "@/lib/ai/image-part";
import { sanitizeAiError } from "@/lib/ai/error-sanitize";
import { buildCustomBuildPlan } from "@/lib/kernel/custom-metadata";
import type { PackedPartMesh } from "@/workers/protocol";

function finalizeRaw(raw: { name: string; positions: Float32Array; indices: Uint32Array }): PackedPartMesh {
  const { faceOf, facesMeta } = buildFacesMetaFromMesh(raw.name, raw.positions, raw.indices);
  const processed = processNormalsAndCrispEdges(raw.positions, raw.indices, { creaseAngleDeg: 30, faceOf });
  const bbox = computeBBox(processed.positions);
  return {
    partId: raw.name,
    name: raw.name,
    contentHash: "test",
    positions: processed.positions,
    normals: processed.normals,
    indices: processed.indices,
    faceOf: processed.faceOf,
    edgeLines: processed.edgeLines,
    facesMeta,
    bbox,
    volumeMm3: processed.volumeMm3,
    massGrams: 10,
    isWatertight: processed.isWatertight,
    isMeshOnly: true,
    engineUsed: "manifold",
    features: [],
    printSettings: { walls: 3, infill: 20, layerHeightMm: 0.2, supports: false },
    process: "print",
  };
}

describe("Vector Importers & Feature Digest", () => {
  it("preserves physical mm units and subdivides A-arc circular holes in SVG", () => {
    const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="60mm" height="40mm" viewBox="0 0 60 40">
      <path d="M 0 0 H 60 V 40 H 0 Z M 25 20 A 5 5 0 1 0 35 20 A 5 5 0 1 0 25 20 Z" />
    </svg>`;
    const { meshes } = importSvg(svg, "plate-60x40.svg", { widthMm: 80, extrudeThicknessMm: 4 });
    const part = finalizeRaw(meshes[0]);
    const digest = computeFeatureDigest(part, "plate-60x40.svg", "svg", meshes[0].unitsNote);

    assert.equal(part.isWatertight, true);
    assert.ok(Math.abs(digest.boundingBoxMm[0] - 60) < 0.1);
    assert.ok(Math.abs(digest.boundingBoxMm[1] - 40) < 0.1);
    assert.ok(Math.abs(part.volumeMm3 - (60 * 40 - Math.PI * 25) * 4) < 25);
    assert.deepEqual(digest.boreDiametersMm, [10]);
  });

  it("fits circle center accurately for an off-center DXF bore without bogus origin radii", () => {
    const dxf = [
      "0", "SECTION", "2", "ENTITIES",
      "0", "LWPOLYLINE", "70", "1",
      "10", "0", "20", "0",
      "10", "50", "20", "0",
      "10", "50", "20", "30",
      "10", "0", "20", "30",
      "0", "CIRCLE", "10", "15", "20", "10", "40", "4",
      "0", "ENDSEC", "0", "EOF",
    ].join("\n");
    const { meshes } = importDxf(dxf, "plate-50x30.dxf", 5);
    const part = finalizeRaw(meshes[0]);
    const digest = computeFeatureDigest(part, "plate-50x30.dxf", "dxf", meshes[0].unitsNote);

    assert.equal(part.isWatertight, true);
    assert.deepEqual(digest.boundingBoxMm, [50, 30, 5]);
    assert.equal(digest.boreDiametersMm.length, 1);
    assert.ok(Math.abs(digest.boreDiametersMm[0] - 8) < 0.1);
  });
});

describe("AI Image Payloads, Error Sanitization & Custom Metadata", () => {
  it("strips data URL prefixes so AI SDK v5 never triggers undici URL downloads", () => {
    const part = toAiImagePart("data:image/jpeg;base64,/9j/4AAQSkZJRgABAQAAAQABAAD/");
    assert.equal(part.mediaType, "image/jpeg");
    assert.ok(!part.image.startsWith("data:"));
    assert.throws(() => new URL(part.image));
  });

  it("redacts base64 blobs and server filesystem paths from errors", () => {
    const msg = sanitizeAiError(
      new Error(`Upstream error data:image/png;base64,${"A".repeat(300)} at /var/task/src/app.js:99`),
    );
    assert.ok(!msg.includes("AAAA"));
    assert.ok(!msg.includes("/var/task"));
    assert.ok(msg.includes("[image omitted]"));
  });

  it("derives honest custom BOM and build steps without phone-stand leaks", () => {
    const fakePart = finalizeRaw({
      name: "Custom Cup",
      positions: new Float32Array([0, 0, 0, 10, 0, 0, 0, 10, 0, 0, 0, 10]),
      indices: new Uint32Array([0, 2, 1, 0, 1, 3, 1, 2, 3, 2, 0, 3]),
    });
    const plan = buildCustomBuildPlan(
      "Pen Cup",
      [fakePart],
      [
        {
          bodyId: fakePart.partId,
          partId: fakePart.partId,
          name: "Custom Cup",
          matrix16: new Float32Array([1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1]),
          colorHex: "#c4694b",
          material: "pla",
          materialLabel: "PLA",
          explodeDir: [0, 0, 20],
        },
      ],
    );
    const json = JSON.stringify(plan).toLowerCase();
    assert.ok(!json.includes("rubber") && !json.includes("usb-c") && !json.includes("hinge"));
    assert.equal(plan.bom.length, 1);
  });
});
