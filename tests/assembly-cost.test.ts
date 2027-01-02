import { test } from "node:test";
import assert from "node:assert/strict";
import { costCsv, estimateAssemblyCost, printMinutes, readCostSettings } from "@/lib/assembly-cost";
import { SHOWCASE_ASSEMBLIES } from "@/lib/kernel/showcase-assemblies";
import { buildCustomBuildPlan } from "@/lib/kernel/custom-metadata";
import type { PackedPartMesh, PartInstance } from "@/workers/protocol";

const parts = [
  { partId: "pin", name: "Pin", massGrams: 10 },
  { partId: "bearing", name: "Bearing", massGrams: 50, process: "buy" as const },
  { partId: "desk", name: "Desk", massGrams: 45000, process: "reference" as const },
  { partId: "spare", name: "Unused part definition", massGrams: 100 },
];
const instances = ["pin", "pin", "desk", "bearing", "bearing"].map((id, i) => ({
  partId: id, bodyId: id + i, name: id + " " + i, colorHex: "#ff0000", material: "pla" as const, materialLabel: "PLA",
}));
const { bom } = buildCustomBuildPlan("Demo", parts as PackedPartMesh[], instances as PartInstance[]);

test("installed prints, custom buy groups and extra hardware scale once per copy", () => {
  const settings = { ...readCostSettings(), copies: 3, machineCentsPerHour: 120 };
  const draft = estimateAssemblyCost(parts, instances, bom, settings);
  assert.equal(draft.printed.length, 1);
  assert.equal(draft.hardware.length, 1);
  assert.equal(draft.unpriced, 1);
  assert.equal(draft.hardware[0].quantity, 6);
  assert.equal(draft.hardware[0].totalCents, null);
  const plan = estimateAssemblyCost(parts, instances, bom, {
    ...settings,
    prices: { [draft.hardware[0].id]: 105 },
    extras: [{ id: 1, name: "Bolt", quantity: 4, unitCents: 7 }],
  });
  assert.equal(plan.unpriced, 0);
  assert.equal(plan.printed[0].quantity, 6);
  assert.equal(plan.printed[0].grams, 66);
  assert.equal(plan.printed[0].minutes, 90);
  assert.equal(plan.materialCents, 165);
  assert.equal(plan.machineCents, 180);
  assert.equal(plan.extras[0].quantity, 12);
  assert.equal(plan.hardwareCents, 714);
  assert.equal(plan.totalCents, 1059);
  assert.equal(printMinutes(1), 12);
});

test("showcase BOM adds loose hardware, excludes filament and distinguishes a zero price", () => {
  const supplied = SHOWCASE_ASSEMBLIES["phone-stand"].bom;
  const settings = readCostSettings();
  const draft = estimateAssemblyCost([], [], supplied, settings);
  assert.deepEqual(draft.hardware.map(item => item.quantity), [4, 1]);
  assert.equal(draft.unpriced, 2);
  settings.prices[draft.hardware[0].id] = 0;
  const priced = estimateAssemblyCost([], [], supplied, settings);
  assert.equal(priced.hardware[0].totalCents, 0);
  assert.equal(priced.unpriced, 1);
  assert.match(costCsv(priced), /"Partial total"/);
  assert.match(costCsv(priced), /"Missing price"/);
  assert.match(costCsv(priced), /"0.00","0.00","0.00","Priced"/);
});

test("incomplete part or BOM information leaves affected lines unpriced", () => {
  const missing = [{ partId: "missing", name: "Missing" }];
  const item = { id: "m", name: "Glue", category: "hardware" as const, quantityLabel: "some", note: "" };
  const plan = estimateAssemblyCost([], missing, [item], readCostSettings());
  assert.equal(plan.unpriced, 2);
  assert.equal(plan.printed[0].totalCents, null);
  assert.equal(plan.hardware[0].quantity, null);
  assert.match(costCsv(plan), /"Missing quantity"/);
  assert.match(costCsv(plan), /"Missing mass"/);
});

test("round each extended line to cents, including the machine charge", () => {
  const plan = estimateAssemblyCost([{ ...parts[0], massGrams: 1 }], instances.slice(0, 2), [],
    { ...readCostSettings(), wastePercent: 0, machineCentsPerHour: 102 });
  assert.equal(plan.materialCents, 5);
  assert.equal(plan.machineCents, 41);
  assert.equal(plan.totalCents, 46);
  const tie = estimateAssemblyCost([{ ...parts[0], massGrams: 1.4 }], instances.slice(0, 1), [],
    { ...readCostSettings(), wastePercent: 0, copies: 3 });
  assert.equal(tie.materialCents, 11);
});

test("CSV escapes names, neutralizes formulas and includes prices, rates and summary", () => {
  const plan = estimateAssemblyCost([{ ...parts[0], name: ' =SUM("a",2)' }], instances.slice(0, 1), [], {
    ...readCostSettings(), extras: [{ id: 1, name: "@cell", quantity: 2, unitCents: 15 }],
  });
  const csv = costCsv(plan);
  assert.ok(csv.startsWith('\uFEFF"Source","Item"'));
  assert.ok(csv.includes('"\' =SUM(""a"",2)"'));
  assert.ok(csv.includes('"\'@cell"'));
  assert.ok(csv.includes('11,15,"25.00",10,"1.00","0.28","0.25"'));
  assert.ok(csv.endsWith('"0.28","0.25",,"0.30","0.83","Estimate"\r\n'));
  assert.equal(csv.split("\r\n").length, 5);
});

test("restore validated settings, preserving free hardware and rejecting malformed values", () => {
  const settings = { ...readCostSettings(), copies: 10, prices: { bolt: 0, nut: null } };
  assert.deepEqual(readCostSettings(JSON.stringify(settings)), settings);
  for (const raw of ["{", "null", '{"copies":1.5}', '{"prices":{"a":-1}}', '{"wastePercent":101}',
    '{"extras":[{"id":2,"name":"X","unitCents":50,"quantity":0}]}']) {
    assert.deepEqual(readCostSettings(raw), readCostSettings());
  }
});
