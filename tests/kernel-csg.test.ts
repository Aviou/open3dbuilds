import assert from "node:assert/strict";
import path from "node:path";
import { describe, it, before } from "node:test";
import {
  buildCustomAssembly,
  buildPhoneStandAssembly,
  buildDeskFigurineAssembly,
  buildHeadphoneClampAssembly,
  buildPlanetaryGearAssembly,
  computeOverallBBox,
  type ManifoldApi,
} from "@/lib/kernel/dsl-runtime";
import { computeFeatureDigest } from "@/lib/importers/feature-digest";
import { SHOWCASE_ASSEMBLIES } from "@/lib/kernel/showcase-assemblies";
import { SHOWCASE_CARDS } from "@/lib/kernel/showcase-cards";
import type { CustomAssemblySpec } from "@/workers/protocol";

let mApi: ManifoldApi;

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
});

describe("Manifold-3D custom CSG kernel", () => {
  it("subtracts cavities & recesses in center coordinates on a tapered pen cup", () => {
    const spec: CustomAssemblySpec = {
      id: "pen-cup",
      title: "Tapered Pen Cup",
      description: "Tapered cup with hollow interior and bottom weight recess",
      primitives: [
        {
          id: "cup",
          name: "Outer Cup",
          kind: "cone",
          operation: "add",
          position: [0, 0, 50],
          size: [74, 86, 100],
          colorHex: "#c4694b",
          material: "pla",
        },
        {
          id: "cavity",
          name: "Inner Cavity",
          kind: "cone",
          operation: "subtract",
          targetIds: ["cup"],
          position: [0, 0, 56],
          size: [64, 76, 94],
          colorHex: "#000000",
        },
        {
          id: "weight",
          name: "Brass Weight",
          kind: "cylinder",
          operation: "add",
          position: [0, 0, 3],
          size: [50, 50, 6],
          colorHex: "#d4af37",
          material: "brass",
        },
      ],
    };

    const built = buildCustomAssembly(spec, { scale: 1 }, {}, "standard", mApi);
    assert.equal(built.parts.length, 2);
    const cup = built.parts.find((p) => p.partId === "cup")!;
    assert.equal(cup.engineUsed, "manifold");
    assert.equal(cup.isWatertight, true);
    const solidVol = ((Math.PI * 100) / 3) * (37 * 37 + 37 * 43 + 43 * 43);
    assert.ok(cup.volumeMm3 < solidVol * 0.4, `Expected hollow cup, got vol=${cup.volumeMm3}`);
    const bbox = computeOverallBBox(built.parts, built.instances);
    assert.ok(Math.abs(bbox[2]) < 0.2, `Expected cup resting on Z=0, got Zmin=${bbox[2]}`);
    assert.ok(Math.abs(bbox[5] - 100) < 0.2, `Expected cup height 100, got Zmax=${bbox[5]}`);
  });

  it("cuts 4 exact Ø5 mm through-holes in a mounting plate", () => {
    const spec: CustomAssemblySpec = {
      id: "bracket-plate",
      title: "Mounting Plate",
      description: "60x40x5 plate with 4x 5mm holes",
      primitives: [
        { id: "plate", name: "Plate", kind: "box", operation: "add", position: [0, 0, 2.5], size: [60, 40, 5], colorHex: "#3e4652" },
        { id: "h1", name: "H1", kind: "cylinder", operation: "subtract", position: [-20, -10, 2.5], size: [5, 5, 10], colorHex: "#000000" },
        { id: "h2", name: "H2", kind: "cylinder", operation: "subtract", position: [20, -10, 2.5], size: [5, 5, 10], colorHex: "#000000" },
        { id: "h3", name: "H3", kind: "cylinder", operation: "subtract", position: [-20, 10, 2.5], size: [5, 5, 10], colorHex: "#000000" },
        { id: "h4", name: "H4", kind: "cylinder", operation: "subtract", position: [20, 10, 2.5], size: [5, 5, 10], colorHex: "#000000" },
      ],
    };

    const built = buildCustomAssembly(spec, { scale: 1 }, {}, "standard", mApi);
    const plate = built.parts[0];
    const expectedVol = 60 * 40 * 5 - 4 * Math.PI * 2.5 * 2.5 * 5;
    assert.equal(plate.isWatertight, true);
    assert.ok(Math.abs(plate.volumeMm3 - expectedVol) < 35);
    const digest = computeFeatureDigest(plate, "plate.stl", "stl", "mm");
    assert.deepEqual(digest.boreDiametersMm, [5]);
  });

  it("supports extrude_polygon, revolve_profile, and CSG intersect", () => {
    const spec: CustomAssemblySpec = {
      id: "advanced-dsl",
      title: "Advanced DSL Test",
      description: "L-extrusion, revolved bushing, and cube-sphere intersection",
      primitives: [
        {
          id: "l_bracket",
          name: "L-Bracket Profile",
          kind: "extrude_polygon",
          operation: "add",
          position: [0, 0, 5],
          size: [40, 40, 10],
          profile2d: [
            [0, 0],
            [40, 0],
            [40, 10],
            [10, 10],
            [10, 40],
            [0, 40],
          ],
          colorHex: "#6b8ab5",
        },
        {
          id: "bushing",
          name: "Stepped Bushing",
          kind: "revolve_profile",
          operation: "add",
          position: [80, 0, 10],
          size: [30, 30, 20],
          profile2d: [
            [15, 0],
            [15, 6],
            [9, 6],
            [9, 20],
          ],
          colorHex: "#c4694b",
        },
        {
          id: "dice_base",
          name: "Intersected Dice",
          kind: "box",
          operation: "add",
          position: [-60, 0, 10],
          size: [20, 20, 20],
          colorHex: "#e8e2d5",
        },
        {
          id: "dice_sphere",
          name: "Rounding Sphere",
          kind: "sphere",
          operation: "intersect",
          targetIds: ["dice_base"],
          position: [-60, 0, 10],
          size: [26, 26, 26],
          colorHex: "#000000",
        },
      ],
    };

    const built = buildCustomAssembly(spec, { scale: 1 }, {}, "standard", mApi);
    assert.equal(built.parts.length, 3);

    const lPart = built.parts.find((p) => p.partId === "l_bracket")!;
    assert.equal(lPart.isWatertight, true);
    // Area of L = 40*10 + 30*10 = 700 mm², thickness 10 mm -> 7000 mm³
    assert.ok(Math.abs(lPart.volumeMm3 - 7000) < 20, `L-bracket vol=${lPart.volumeMm3}`);

    const bush = built.parts.find((p) => p.partId === "bushing")!;
    assert.equal(bush.isWatertight, true);
    const expectedBushVol = Math.PI * 15 * 15 * 6 + Math.PI * 9 * 9 * 14;
    assert.ok(Math.abs(bush.volumeMm3 - expectedBushVol) < 120, `Bushing vol=${bush.volumeMm3}`);

    const dice = built.parts.find((p) => p.partId === "dice_base")!;
    assert.equal(dice.engineUsed, "manifold");
    assert.equal(dice.isWatertight, true);
    assert.ok(dice.volumeMm3 > 4000 && dice.volumeMm3 < 7950, `Expected clipped cube vol, got ${dice.volumeMm3}`);
  });

  it("fuses monolithic multi-primitive AI builds (L-bracket & enclosure standoffs) into single printable bodies", () => {
    // 1. L-bracket without explicit partGroup: 3 touching same-color PLA primitives + 4 holes -> 1 solid part
    const lBracket: CustomAssemblySpec = {
      id: "auto-fused-bracket",
      title: "L-Bracket",
      description: "Monolithic L-bracket auto-fused from flanges and gusset",
      primitives: [
        { id: "horiz", name: "Horizontal Flange", kind: "box", operation: "add", position: [30, 0, 3], size: [60, 40, 6], colorHex: "#3e4652", material: "pla" },
        { id: "vert", name: "Vertical Flange", kind: "box", operation: "add", position: [3, 0, 30], size: [6, 40, 60], colorHex: "#3e4652", material: "pla" },
        { id: "gusset", name: "Triangular Gusset", kind: "box", operation: "add", position: [16, 0, 16], size: [26, 6, 26], colorHex: "#3e4652", material: "pla" },
        { id: "h1", name: "Hole 1", kind: "cylinder", operation: "subtract", position: [45, -12, 3], size: [5, 5, 12], colorHex: "#000000" },
        { id: "h2", name: "Hole 2", kind: "cylinder", operation: "subtract", position: [45, 12, 3], size: [5, 5, 12], colorHex: "#000000" },
      ],
    };
    const builtBracket = buildCustomAssembly(lBracket, { scale: 1 }, {}, "standard", mApi);
    assert.equal(builtBracket.parts.length, 1, "L-bracket flanges + gusset should fuse into 1 printed body");
    assert.equal(builtBracket.parts[0].isWatertight, true);
    assert.equal(builtBracket.parts[0].engineUsed, "manifold");

    // 2. Enclosure with base + walls + standoffs + separate detachable Lid -> 2 printable bodies
    const piCase: CustomAssemblySpec = {
      id: "pi-case",
      title: "SBC Enclosure",
      description: "Case base with integrated standoffs plus removable lid",
      primitives: [
        { id: "floor", name: "Case Floor", kind: "box", operation: "add", partGroup: "case_base", position: [0, 0, 1.5], size: [90, 60, 3], colorHex: "#2c3440", material: "pla" },
        { id: "standoff_1", name: "PCB Standoff 1", kind: "cylinder", operation: "add", partGroup: "case_base", position: [-30, -20, 4.9], size: [6, 6, 3.8], colorHex: "#2c3440", material: "pla" },
        { id: "standoff_2", name: "PCB Standoff 2", kind: "cylinder", operation: "add", partGroup: "case_base", position: [30, 20, 4.9], size: [6, 6, 3.8], colorHex: "#2c3440", material: "pla" },
        { id: "lid", name: "Case Lid", kind: "box", operation: "add", partGroup: "case_lid", position: [0, 0, 24], size: [90, 60, 3], colorHex: "#2c3440", material: "pla" },
      ],
    };
    const builtCase = buildCustomAssembly(piCase, { scale: 1 }, {}, "standard", mApi);
    assert.equal(builtCase.parts.length, 2, "Enclosure should produce 2 parts (fused case_base + case_lid)");
    assert.ok(builtCase.parts.every((p) => p.isWatertight));
  });
});

describe("Showcase assemblies parity", () => {
  it("builds all 4 showcases watertight with printed mass matching SHOWCASE_CARDS", () => {
    const builders = {
      "phone-stand": (p: Record<string, number>) => buildPhoneStandAssembly(p, {}, "standard", mApi),
      "desk-figurine": (p: Record<string, number>) => buildDeskFigurineAssembly(p, {}, "standard"),
      "headphone-clamp": (p: Record<string, number>) => buildHeadphoneClampAssembly(p, {}, "standard"),
      "planetary-gear": (p: Record<string, number>) => buildPlanetaryGearAssembly(p, {}, "standard"),
    } as const;

    for (const card of SHOWCASE_CARDS) {
      const def = SHOWCASE_ASSEMBLIES[card.id];
      const params: Record<string, number> = {};
      for (const d of def.defaultParams) params[d.key] = d.value;
      const built = builders[card.id](params);
      const printedParts = built.parts.filter((p) => (p.process ?? "print") === "print");
      for (const p of printedParts) {
        assert.equal(p.isWatertight, true, `${card.id}/${p.partId} must be watertight`);
      }
      const printedMap = new Map(printedParts.map((p) => [p.partId, p.massGrams]));
      const printedInstances = built.instances.filter((i) => printedMap.has(i.partId));
      const printedMass = printedInstances.reduce((acc, i) => acc + (printedMap.get(i.partId) ?? 0), 0);
      assert.equal(printedInstances.length, card.partCount, `${card.id} printed part count mismatch`);
      assert.ok(
        Math.abs(printedMass - card.massGrams) <= 1.5,
        `${card.id} printed mass ${printedMass.toFixed(1)}g drifted from card ${card.massGrams}g`,
      );
    }
  });
});
