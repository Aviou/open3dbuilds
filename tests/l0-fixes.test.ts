import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { unzipSync, strFromU8 } from "fflate";
import { buildCustomAssembly, type ManifoldApi } from "@/lib/kernel/dsl-runtime";
import { analyzePartInOrientation, analyzePrintCheck, isOrientationLockedPart } from "@/lib/kernel/print-check";
import { buildMultiSlicer3mf } from "@/lib/kernel/exporters/export-3mf";
import { clipTriangleToSectionPlane, render4ViewContactSheetPng, renderExplodedContactViewPng, renderHatchedSectionCutPng } from "@/lib/vision/cpu-rasterizer";
import { computeLiveOverlapWarnings } from "@/lib/vision/refinement-loop";
import { estimateNominalFea } from "@/lib/kernel/nominal-fea";
import { buildByokHeaders, DEFAULT_BYOK } from "@/lib/ai/byok";
import { extractByokFromRequest, resolveModelForRole } from "@/lib/ai/model-router";
import { GET as bridgeGet, POST as bridgePost, PATCH as bridgePatch } from "@/app/api/bridge/session/route";
import type { CustomAssemblySpec } from "@/workers/protocol";

let cachedManifold: ManifoldApi | null = null;
async function getManifold(): Promise<ManifoldApi> {
  if (cachedManifold) return cachedManifold;
  const mod = await import("manifold-3d");
  const wasm = await (mod as unknown as { default: () => Promise<ManifoldApi & { setup?: () => void }> }).default();
  if (typeof wasm.setup === "function") wasm.setup();
  cachedManifold = wasm;
  return wasm;
}

describe("L0 regression tests: print-check, 3MF, gyroid, suppression, rasterizer, bridge, router & FEA", () => {
  it("flags mid-air overhangs sitting directly above a solid floor plate instead of falsely exempting them", async () => {
    const mApi = await getManifold();
    // C-shaped shelf: solid base plate (Z=0..6) + rear pillar + top cantilever roof (Z=30..36)
    // sitting directly over the base plate. The old 2D supportedMask falsely marked the roof as bed-supported!
    const spec: CustomAssemblySpec = {
      id: "overhang-c-shelf",
      title: "Overhang C-Shelf",
      description: "Test C-bracket with high overhang directly over base plate",
      primitives: [
        { id: "base", name: "Base", kind: "box", partGroup: "frame", position: [0, 0, 3], size: [80, 60, 6], colorHex: "#c4694b" },
        { id: "post", name: "Post", kind: "box", partGroup: "frame", position: [-34, 0, 18], size: [12, 60, 26], colorHex: "#c4694b" },
        { id: "roof", name: "Roof", kind: "box", partGroup: "frame", position: [0, 0, 33], size: [80, 60, 6], colorHex: "#c4694b" },
      ],
    };
    const built = buildCustomAssembly(spec, { scale: 1 }, {}, "standard", mApi);
    assert.equal(built.parts.length, 1);
    const part = built.parts[0];
    const analyzed = analyzePartInOrientation(
      {
        bodyId: part.partId,
        partId: part.partId,
        name: part.name,
        colorHex: "#c4694b",
        positions: part.positions,
        indices: part.indices,
        bbox: part.bbox,
      },
      [0, 0, 0],
    );
    assert.equal(analyzed.needsSupport, true, "Cantilever roof 24mm above base plate must require support");
    assert.ok(analyzed.overhangAreaMm2 > 1500, `Expected large overhang area, got ${analyzed.overhangAreaMm2}`);
    assert.ok(analyzed.supportPillars.length > 0, "Expected generated support pillars");
    // Pillars above the base plate should seat on top of the base (~6 mm), not blindly drop to z0=0
    const seatedOnBase = analyzed.supportPillars.some((p) => p.z0 >= 4 && p.z0 <= 8);
    assert.equal(seatedOnBase, true, "Support pillars over base plate should seat on top of the base");
  });

  it("does not orientation-lock custom parts named bottle_cap, bolt_head, or front_face, and honors lay-flat & keep-out in 3MF", async () => {
    assert.equal(isOrientationLockedPart("bottle_cap"), false);
    assert.equal(isOrientationLockedPart("bolt_head"), false);
    assert.equal(isOrientationLockedPart("front_face"), false);
    assert.equal(isOrientationLockedPart("figurine_head"), true);

    const mApi = await getManifold();
    // Tall thin plate standing upright: 4 mm thick in Y, 80 mm wide in X, 60 mm tall in Z
    const spec: CustomAssemblySpec = {
      id: "standing-plate",
      title: "Standing Plate",
      description: "Thin standing plate named bottle_cap",
      primitives: [
        { id: "bottle_cap", name: "Bottle Cap Plate", kind: "box", position: [0, 0, 30], size: [80, 4, 60], colorHex: "#c4694b" },
      ],
    };
    const built = buildCustomAssembly(spec, { scale: 1 }, {}, "standard", mApi);
    const check = analyzePrintCheck({
      type: "analyze",
      requestId: "r1",
      bedMm: [256, 256],
      bedHeightMm: 250,
      platesByColor: false,
      excludeZones: [[0, 0, 18, 28]],
      parts: built.parts.map((p) => ({
        bodyId: p.partId,
        partId: p.partId,
        name: p.name,
        colorHex: "#c4694b",
        positions: p.positions,
        indices: p.indices,
        bbox: p.bbox,
      })),
    });
    assert.equal(check.placements.length, 1);
    assert.ok(check.placements[0].heightMm <= 6, `Expected plate laid flat (height ~4 mm), got ${check.placements[0].heightMm}`);

    // Export 3MF using the placement — verify vertices are rotated flat (Z <= 6 mm)
    const zipBytes = buildMultiSlicer3mf("Standing Plate", built.parts, built.instances, {
      bedSizeMm: [256, 256],
      printerName: "Bambu X1C",
      placements: check.placements,
      excludeZones: [[0, 0, 18, 28]],
    });
    const unzipped = unzipSync(zipBytes);
    const modelXml = strFromU8(unzipped["3D/3dmodel.model"]);
    const zMatches = Array.from(modelXml.matchAll(/z="(-?[0-9.]+)"/g), (m) => Number(m[1]));
    const maxZ = Math.max(...zMatches);
    const minZ = Math.min(...zMatches);
    assert.ok(maxZ - minZ <= 6, `3MF mesh should be laid flat (~4 mm tall), got ${(maxZ - minZ).toFixed(1)} mm`);
  });

  it("evaluates real TPMS sdf_gyroid via Manifold.levelSet and honors custom feature suppression", async () => {
    const mApi = await getManifold();
    const gyroidSpec: CustomAssemblySpec = {
      id: "gyroid-block",
      title: "Gyroid Lattice",
      description: "Real TPMS gyroid cube",
      primitives: [
        { id: "g1", name: "Gyroid Core", kind: "sdf_gyroid", position: [0, 0, 15], size: [30, 30, 30], colorHex: "#4b79b5" },
      ],
    };
    const gBuilt = buildCustomAssembly(gyroidSpec, { scale: 1 }, {}, "draft", mApi);
    assert.equal(gBuilt.parts.length, 1);
    const vol = gBuilt.parts[0].volumeMm3;
    const fullBoxVol = 30 * 30 * 30;
    assert.ok(
      vol > fullBoxVol * 0.12 && vol < fullBoxVol * 0.72,
      `Gyroid lattice should be porous (12%-72% of box volume), got ${((vol / fullBoxVol) * 100).toFixed(1)}%`,
    );

    // Feature suppression on custom assembly must actually remove the suppressed hole cut
    const holeSpec: CustomAssemblySpec = {
      id: "suppress-test",
      title: "Plate with Hole",
      description: "Suppressible cutout test",
      primitives: [
        { id: "plate", name: "Plate", kind: "box", position: [0, 0, 5], size: [40, 40, 10], colorHex: "#4b79b5" },
        { id: "hole", name: "Center Hole", kind: "cylinder", operation: "subtract", position: [0, 0, 5], size: [16, 16, 14], colorHex: "#c4694b" },
      ],
    };
    const unsuppressed = buildCustomAssembly(holeSpec, { scale: 1 }, {}, "draft", mApi);
    const holeFeat = unsuppressed.parts[0].features.find((f) => f.op === "Hole");
    assert.ok(holeFeat, "Expected Hole feature on custom part");
    const suppressed = buildCustomAssembly(holeSpec, { scale: 1 }, { [holeFeat.id]: true }, "draft", mApi);
    assert.ok(
      suppressed.parts[0].volumeMm3 > unsuppressed.parts[0].volumeMm3 + 1500,
      "Suppressing the center hole should restore its removed volume",
    );
    assert.equal(
      suppressed.parts[0].features.find((f) => f.id === holeFeat.id)?.suppressed,
      true,
    );
  });

  it("clips straddling section-cut triangles cleanly and renders 4-view + exploded PNGs", async () => {
    // Triangle straddling x = 0 from x = -10 to x = +10
    const clipped = clipTriangleToSectionPlane([-10, 0, 0], [10, 0, 0], [0, 10, 0], 0, 0);
    assert.ok(clipped.length >= 1, "Expected clipped triangle(s)");
    for (const tri of clipped) {
      for (const v of tri) {
        assert.ok(v[0] <= 1e-5, `Clipped vertex X=${v[0]} must not exceed section plane 0`);
      }
    }

    const mApi = await getManifold();
    const spec: CustomAssemblySpec = {
      id: "two-parts",
      title: "Two Parts",
      description: "Test exploded & section rasterization",
      primitives: [
        { id: "a", name: "Part A", kind: "box", position: [-15, 0, 10], size: [20, 20, 20], colorHex: "#257de0" },
        { id: "b", name: "Part B", kind: "box", position: [15, 0, 10], size: [20, 20, 20], colorHex: "#c4694b" },
      ],
    };
    const built = buildCustomAssembly(spec, { scale: 1 }, {}, "draft", mApi);
    const bbox: [number, number, number, number, number, number] = [-25, -10, 0, 25, 10, 20];
    const sheet = render4ViewContactSheetPng(built.parts, built.instances, bbox, ["iso", "under", "front", "top"], 2);
    const section = renderHatchedSectionCutPng(built.parts, built.instances, bbox, "x", 0);
    const exploded = renderExplodedContactViewPng(built.parts, built.instances, bbox, 0.7);
    // PNG magic bytes: 137 80 78 71
    for (const out of [sheet.png, section.png, exploded.png]) {
      assert.equal(out[0], 137);
      assert.equal(out[1], 80);
      assert.equal(out[2], 78);
      assert.equal(out[3], 71);
      assert.ok(out.byteLength > 1000);
    }

    // Live synchronous overlap check detects interpenetrating multi-part bodies
    const overlappingSpec: CustomAssemblySpec = {
      id: "overlap-parts",
      title: "Overlap Test",
      description: "Two overlapping parts of different colors",
      primitives: [
        { id: "p1", name: "Left Block", kind: "box", partGroup: "left", position: [-5, 0, 10], size: [20, 20, 20], colorHex: "#257de0" },
        { id: "p2", name: "Right Block", kind: "box", partGroup: "right", position: [5, 0, 10], size: [20, 20, 20], colorHex: "#c4694b" },
      ],
    };
    const ovBuilt = buildCustomAssembly(overlappingSpec, { scale: 1 }, {}, "draft", mApi);
    const overlaps = computeLiveOverlapWarnings(ovBuilt.parts, ovBuilt.instances);
    assert.equal(overlaps.length, 1);
    assert.ok(overlaps[0].depthMm >= 9.5);
  });

  it("round-trips agent bridge sessions with pin normals, diagnostics, and localhost enforcement", async () => {
    const blocked = await bridgeGet(
      new Request("https://open3dbuilds.com/api/bridge/session", {
        headers: { host: "open3dbuilds.com" },
      }),
    );
    assert.equal(blocked.status, 403);

    const createdRes = await bridgePost(
      new Request("http://127.0.0.1:3000/api/bridge/session", {
        method: "POST",
        headers: { host: "127.0.0.1:3000", "content-type": "application/json" },
        body: JSON.stringify({
          title: "Bridge Bracket",
          payload: { id: "br", title: "Bridge Bracket", description: "test", primitives: [] },
        }),
      }),
    );
    assert.equal(createdRes.status, 200);
    const created = (await createdRes.json()) as { ok: boolean; id: string };
    assert.equal(created.ok, true);

    const patchRes = await bridgePatch(
      new Request("http://127.0.0.1:3000/api/bridge/session", {
        method: "PATCH",
        headers: { host: "127.0.0.1:3000", "content-type": "application/json" },
        body: JSON.stringify({
          id: created.id,
          pins: [
            {
              id: "pin-1",
              text: "Widen slot 2 mm",
              position: [12, 4, 8],
              normal: [0, -1, 0],
              partName: "Base",
              resolved: false,
              createdAt: 1700000000000,
            },
          ],
          diagnostics: ["[overlap] A vs B (1.20 mm)", "[print] overhang warning"],
        }),
      }),
    );
    assert.equal(patchRes.status, 200);

    const readRes = await bridgeGet(
      new Request(`http://127.0.0.1:3000/api/bridge/session?id=${created.id}`, {
        headers: { host: "127.0.0.1:3000" },
      }),
    );
    const state = (await readRes.json()) as {
      ok: boolean;
      pins: Array<{ id: string; normal?: [number, number, number] }>;
      diagnostics: string[];
    };
    assert.deepEqual(state.pins[0].normal, [0, -1, 0]);
    assert.equal(state.diagnostics.length, 2);
  });

  it("propagates per-role model overrides over BYOK headers and computes honest nominal FEA", () => {
    const headers = buildByokHeaders({
      ...DEFAULT_BYOK,
      apiKey: "test-key",
      modelId: "claude-sonnet-4-6",
      roleOverrides: { sketcher: "claude-haiku-4-5" },
    });
    const req = new Request("http://127.0.0.1:3000/api/sketch", { headers });
    const cfg = extractByokFromRequest(req);
    const sketchModel = resolveModelForRole("sketcher", cfg);
    const authorModel = resolveModelForRole("cad_author", cfg);
    assert.equal(sketchModel.modelId, "claude-haiku-4-5");
    assert.equal(authorModel.modelId, "claude-sonnet-4-6");

    const fea1 = estimateNominalFea(
      {
        bodyId: "missing",
        loadNewtons: 10,
        loadSpotMm: [80, 0, 20],
        loadDir: [0, 0, -1],
        clampSpotMm: [0, 0, 20],
        elasticModulusMpa: 2300,
        infillPercent: 25,
        walls: 3,
      },
      [],
      [],
      [0, -20, 0, 80, 20, 40],
      1,
    );
    const fea2 = estimateNominalFea(
      {
        bodyId: "missing",
        loadNewtons: 10,
        loadSpotMm: [80, 0, 20],
        loadDir: [0, 0, -1],
        clampSpotMm: [0, 0, 20],
        elasticModulusMpa: 2300,
        infillPercent: 25,
        walls: 3,
      },
      [],
      [],
      [0, -20, 0, 80, 20, 40],
      2,
    );
    assert.ok(fea1.peakStressMpa > 0 && Number.isFinite(fea1.maxDeflectionMm));
    assert.ok(Math.abs(fea2.peakStressMpa / fea1.peakStressMpa - 2) < 0.05);
  });
});
