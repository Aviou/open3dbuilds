import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { createRequire } from "node:module";
import { describe, it, before } from "node:test";
import { unzipSync } from "fflate";
import {
  buildPhoneStandAssembly,
  buildHeadphoneClampAssembly,
  buildPlanetaryGearAssembly,
  computeOverallBBox,
  type ManifoldApi,
} from "@/lib/kernel/dsl-runtime";
import { buildStepAp242 } from "@/lib/kernel/exporters/export-step";
import { exportCustomSpecToAnalyticStep, type ReplicadLike } from "@/lib/kernel/exporters/export-step-brep";
import { buildOneToOneTemplateSvg } from "@/lib/kernel/exporters/export-template";
import { buildOfflineKitZip } from "@/lib/kernel/exporters/export-kit";
import { SHOWCASE_ASSEMBLIES } from "@/lib/kernel/showcase-assemblies";
import type { CustomAssemblySpec } from "@/workers/protocol";

let mApi: ManifoldApi;
let replicad: ReplicadLike & { importSTEP: (blob: Blob) => Promise<{ wrapped: unknown; mesh: (o: { tolerance: number; angularTolerance: number }) => { triangles: number[] } }> };
let ocAny: Record<string, unknown>;

function countOcctSolids(shape: { wrapped: unknown }): number {
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const TopExp = (ocAny as any).TopExp_Explorer_2;
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const TopAbs_SOLID = (ocAny as any).TopAbs_ShapeEnum.TopAbs_SOLID;
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const TopAbs_SHAPE = (ocAny as any).TopAbs_ShapeEnum.TopAbs_SHAPE;
  const exp = new TopExp(shape.wrapped, TopAbs_SOLID, TopAbs_SHAPE);
  let n = 0;
  while (exp.More()) {
    n++;
    exp.Next();
  }
  exp.delete();
  return n;
}

before(async () => {
  const manifoldMod = await import("../node_modules/manifold-3d/manifold.js");
  const factory = manifoldMod.default as unknown as (opts?: { locateFile?: () => string }) => Promise<
    ManifoldApi & { setup?: () => void }
  >;
  const wasm = await factory({
    locateFile: () => path.resolve(process.cwd(), "public/wasm/manifold.wasm"),
  });
  if (typeof wasm.setup === "function") wasm.setup();
  mApi = wasm;

  // Boot real OpenCASCADE WASM via Replicad
  const req = createRequire(path.resolve(process.cwd(), "package.json"));
  (globalThis as Record<string, unknown>).__dirname = path.resolve(process.cwd(), "public/wasm");
  (globalThis as Record<string, unknown>).require = req;
  const [repMod, ocMod] = await Promise.all([
    import("../node_modules/replicad/dist/replicad.js"),
    import("../node_modules/replicad-opencascadejs/src/replicad_single.js"),
  ]);
  const ocFactory = (ocMod as unknown as { default: (opts: { wasmBinary: Buffer }) => Promise<unknown> }).default;
  const wasmBinary = fs.readFileSync(path.resolve(process.cwd(), "public/wasm/replicad_single.wasm"));
  const oc = await ocFactory({ wasmBinary });
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  repMod.setOC(oc as any);
  replicad = repMod as unknown as typeof replicad;
  ocAny = oc as Record<string, unknown>;
});

describe("STEP B-Rep & Faceted Exporters (verified in OpenCASCADE)", () => {
  it("exports analytic OpenCASCADE B-Rep STEP with real CYLINDRICAL_SURFACE holes", async () => {
    const bracket: CustomAssemblySpec = {
      id: "analytic-bracket",
      title: "Analytic L-Bracket",
      description: "Plate with 4 real cylindrical holes and tapered boss",
      primitives: [
        { id: "plate", name: "Plate", kind: "box", operation: "add", position: [0, 0, 2.5], size: [60, 40, 5], colorHex: "#3e4652" },
        { id: "h1", name: "H1", kind: "cylinder", operation: "subtract", position: [-20, -10, 2.5], size: [5, 5, 10], colorHex: "#000000" },
        { id: "h2", name: "H2", kind: "cylinder", operation: "subtract", position: [20, -10, 2.5], size: [5, 5, 10], colorHex: "#000000" },
        { id: "h3", name: "H3", kind: "cylinder", operation: "subtract", position: [-20, 10, 2.5], size: [5, 5, 10], colorHex: "#000000" },
        { id: "h4", name: "H4", kind: "cylinder", operation: "subtract", position: [20, 10, 2.5], size: [5, 5, 10], colorHex: "#000000" },
        { id: "cup", name: "Tapered Boss", kind: "cone", operation: "add", position: [0, 0, 15], size: [24, 18, 20], colorHex: "#c4694b" },
      ],
    };

    const { bytes, solidCount } = await exportCustomSpecToAnalyticStep(replicad, bracket, { scale: 1 });
    assert.equal(solidCount, 2);
    const stepText = new TextDecoder().decode(bytes);
    const cylCount = (stepText.match(/CYLINDRICAL_SURFACE/g) ?? []).length;
    const coneCount = (stepText.match(/CONICAL_SURFACE/g) ?? []).length;
    assert.ok(cylCount >= 4, `Expected >= 4 analytic CYLINDRICAL_SURFACEs, got ${cylCount}`);
    assert.ok(coneCount >= 1, `Expected >= 1 analytic CONICAL_SURFACE, got ${coneCount}`);

    // Re-import back into OpenCASCADE to verify valid closed solids
    const reimported = await replicad.importSTEP(new Blob([bytes.slice()], { type: "application/step" }));
    assert.equal(countOcctSolids(reimported), 2);
  });

  it("exports full-resolution watertight faceted STEP with zero dropped faces", async () => {
    const psParams: Record<string, number> = {};
    for (const d of SHOWCASE_ASSEMBLIES["phone-stand"].defaultParams) psParams[d.key] = d.value;
    const ps = buildPhoneStandAssembly(psParams, {}, "standard", mApi);
    const psMap = new Map(ps.parts.map((p) => [p.partId, p]));
    const psInsts = ps.instances.filter((i) => (psMap.get(i.partId)?.process ?? "print") === "print");
    const psTris = psInsts.reduce((acc, i) => acc + (psMap.get(i.partId)?.indices.length ?? 0) / 3, 0);
    const psStep = buildStepAp242("phone-stand", ps.parts, psInsts);
    const psText = new TextDecoder().decode(psStep);
    assert.equal((psText.match(/=ADVANCED_FACE\(/g) ?? []).length, psTris);
    const importedPs = await replicad.importSTEP(new Blob([psStep.slice()], { type: "application/step" }));
    assert.ok(countOcctSolids(importedPs) >= 6);

    // Planetary gear has > 38k triangles — verify zero triangle decimation!
    const pgParams: Record<string, number> = {};
    for (const d of SHOWCASE_ASSEMBLIES["planetary-gear"].defaultParams) pgParams[d.key] = d.value;
    const pg = buildPlanetaryGearAssembly(pgParams, {}, "standard");
    const pgMap = new Map(pg.parts.map((p) => [p.partId, p]));
    const pgTris = pg.instances.reduce((acc, i) => acc + (pgMap.get(i.partId)?.indices.length ?? 0) / 3, 0);
    assert.ok(pgTris > 30_000);
    const pgStep = buildStepAp242("planetary-gear", pg.parts, pg.instances);
    const pgText = new TextDecoder().decode(pgStep);
    assert.equal((pgText.match(/=ADVANCED_FACE\(/g) ?? []).length, pgTris);
  });
});

describe("1:1 SVG Template & Offline kit.zip", () => {
  it("exports planetary gear and headphone clamp 1:1 templates and complete kit.zip archives", () => {
    const configs = [
      { id: "planetary-gear" as const, build: (p: Record<string, number>) => buildPlanetaryGearAssembly(p, {}, "standard") },
      { id: "headphone-clamp" as const, build: (p: Record<string, number>) => buildHeadphoneClampAssembly(p, {}, "standard") },
    ];

    for (const { id, build } of configs) {
      const def = SHOWCASE_ASSEMBLIES[id];
      const params: Record<string, number> = {};
      for (const d of def.defaultParams) params[d.key] = d.value;
      const built = build(params);
      const svg = buildOneToOneTemplateSvg(built.parts, built.instances, { projectTitle: def.title });
      assert.ok((svg.match(/<path d="M/g) ?? []).length >= 5, `${id} template missing contours`);

      const kit = buildOfflineKitZip(built.parts, built.instances, {
        projectTitle: def.title,
        printerName: "Bambu Lab P1S",
        bedSizeMm: [256, 256],
        buildSteps: def.buildSteps,
        bom: def.bom,
        overallBbox: computeOverallBBox(built.parts, built.instances),
        totalMassGrams: 50,
      });
      const files = Object.keys(unzipSync(kit));
      assert.ok(files.includes("index.html"));
      assert.ok(files.includes("files/template-1to1.svg"));
      assert.ok(files.includes("files/assembly.step"));
      assert.ok(files.includes("files/plate-01.3mf"));
      assert.ok(files.includes("files/make.md"));
    }
  });
});
