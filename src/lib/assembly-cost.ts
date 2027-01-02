import { z } from "zod";
import type { BomItem } from "@/lib/kernel/showcase-assemblies";
import type { PackedPartMesh, PartInstance } from "@/workers/protocol";

// Monetary values in the saved plan and all sums are integer euro cents.
const price = z.number().int().min(0).max(1_000_000);
const quantity = z.number().int().positive().max(1000);
const costSchema = z.object({
  copies: quantity.default(1),
  filamentCentsPerKg: price.default(2500),
  machineCentsPerHour: price.default(100),
  wastePercent: z.number().int().min(0).max(100).default(10),
  prices: z.record(price.nullable()).default({}),
  extras: z.array(z.object({
    id: z.number().int().min(1).max(100),
    name: z.string().max(80),
    quantity,
    unitCents: price.nullable(),
  })).max(100).refine(rows => new Set(rows.map(row => row.id)).size === rows.length).default([]),
});

export type CostSettings = z.infer<typeof costSchema>;

export function readCostSettings(raw: string | null = null): CostSettings {
  if (raw) {
    try {
      return costSchema.parse(JSON.parse(raw));
    } catch {
      // Ignore corrupt or obsolete settings. The assembly geometry is unaffected.
    }
  }
  return costSchema.parse({});
}

export function printMinutes(grams: number) {
  return Math.max(12, Math.round(grams * 1.45));
}

type CostPart = Pick<PackedPartMesh, "partId" | "name" | "massGrams" | "process">;
type CostInstance = Pick<PartInstance, "partId" | "name">;

/** Count installed instances. The BOM already includes each custom buy group
 * and also covers showcase supplies without a corresponding mesh. */
export function estimateAssemblyCost(
  parts: CostPart[],
  instances: CostInstance[],
  bom: BomItem[],
  settings: CostSettings,
) {
  const { copies, filamentCentsPerKg, machineCentsPerHour, wastePercent } = settings;
  const byId = new Map(parts.map(part => [part.partId, part]));
  const counts = new Map<string, { name: string; quantity: number }>();
  for (const instance of instances) {
    const part = byId.get(instance.partId);
    if (part?.process === "reference" || part?.process === "buy") continue;
    const entry = counts.get(instance.partId);
    if (entry) entry.quantity += copies;
    else counts.set(instance.partId, { name: part?.name || instance.name, quantity: copies });
  }

  const printed = Array.from(counts, ([id, { name, quantity }]) => {
    const grams = byId.get(id)?.massGrams;
    if (grams === undefined || !Number.isFinite(grams) || grams <= 0) {
      return { id, name, quantity, grams: null, minutes: null, materialCents: null, machineCents: null, totalCents: null };
    }
    const minutes = printMinutes(grams) * quantity;
    // Keep integer milligrams until the last division to preserve half-cent ties.
    const grossMgPercent = Math.round(grams * 1000) * quantity * (100 + wastePercent);
    const grossGrams = grossMgPercent / 100_000;
    const materialCents = Math.round(grossMgPercent * filamentCentsPerKg / 100_000_000);
    const machineCents = Math.round(minutes * machineCentsPerHour / 60);
    return { id, name, quantity, grams: grossGrams, minutes, materialCents, machineCents, totalCents: materialCents + machineCents };
  });

  const hardware = bom.filter(item => item.category === "hardware").map(item => {
    const count = /^\s*[x×]?\s*(\d+)\s*$/i.exec(item.quantityLabel);
    const quantity = count && Number(count[1]) > 0 ? Number(count[1]) * copies : null;
    const id = JSON.stringify([item.id, item.name]);
    const unitCents = settings.prices[id] ?? null;
    return { id, name: item.name, quantity, unitCents, totalCents: unitCents === null || quantity === null ? null : unitCents * quantity };
  });
  const extras = settings.extras.map(item => ({
    ...item, name: item.name.trim() || "Extra hardware", quantity: item.quantity * copies,
    totalCents: item.unitCents === null ? null : item.unitCents * item.quantity * copies,
  }));
  const materialCents = printed.reduce((sum, line) => sum + (line.materialCents ?? 0), 0);
  const machineCents = printed.reduce((sum, line) => sum + (line.machineCents ?? 0), 0);
  const hardwareCents = [...hardware, ...extras].reduce((sum, line) => sum + (line.totalCents ?? 0), 0);
  const unpriced = [...printed, ...hardware, ...extras].filter(line => line.totalCents === null).length;
  return { settings, printed, hardware, extras, materialCents, machineCents, hardwareCents, unpriced,
    totalCents: materialCents + machineCents + hardwareCents };
}

// Quote text, escape embedded quotes and prevent spreadsheet formulas in model/user names.
function csvCell(value: string | number | null): string {
  if (value === null) return "";
  if (typeof value === "number") return String(value);
  const safe = /^[\s\x00-\x1f]*[=+@-]/.test(value) ? "'" + value : value;
  return '"' + safe.replace(/"/g, '""') + '"';
}

export function costCsv(plan: ReturnType<typeof estimateAssemblyCost>) {
  const euro = (cents: number | null) => cents === null ? null : (cents / 100).toFixed(2);
  const { copies, filamentCentsPerKg, machineCentsPerHour, wastePercent } = plan.settings;
  const rows: (string | number | null)[][] = [
    ["Source", "Item", "Copies", "Quantity", "Filament g incl. waste", "Print min", "EUR/kg", "Waste %",
      "EUR/h", "Material EUR", "Machine EUR", "Buy EUR/unit", "Hardware EUR", "Total EUR", "Status"],
  ];
  for (const item of plan.printed) {
    rows.push(["Print", item.name, copies, item.quantity, item.grams === null ? null : Number(item.grams.toFixed(3)),
      item.minutes, euro(filamentCentsPerKg), wastePercent, euro(machineCentsPerHour),
      euro(item.materialCents), euro(item.machineCents), null, null, euro(item.totalCents),
      item.totalCents === null ? "Missing mass" : "Estimate"]);
  }
  for (const item of [...plan.hardware, ...plan.extras]) {
    rows.push([typeof item.id === "number" ? "Extra" : "Buy", item.name, copies, item.quantity,
      null, null, null, null, null, null, null, euro(item.unitCents), euro(item.totalCents), euro(item.totalCents),
      item.quantity === null ? "Missing quantity" : item.unitCents === null ? "Missing price" : "Priced"]);
  }
  rows.push(["Summary", plan.unpriced ? "Partial total" : "Total", copies, null, null, null, null, null, null,
    euro(plan.materialCents), euro(plan.machineCents), null, euro(plan.hardwareCents), euro(plan.totalCents),
    plan.unpriced ? plan.unpriced + " unpriced" : "Estimate"]);
  return "\uFEFF" + rows.map(row => row.map(csvCell).join(",")).join("\r\n") + "\r\n";
}
