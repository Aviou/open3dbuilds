"use client";

import { useState } from "react";
import { Calculator, ChevronDown, Download, Plus, Trash2 } from "lucide-react";
import { costCsv, estimateAssemblyCost, readCostSettings, type CostSettings } from "@/lib/assembly-cost";
import { downloadBinaryFile } from "@/lib/kernel/exporters/export-step";
import type { BomItem } from "@/lib/kernel/showcase-assemblies";
import type { PackedPartMesh, PartInstance } from "@/workers/protocol";

const money = (cents: number | null) => cents === null ? "—" : "€" + (cents / 100).toFixed(2);
const inputStyle = "min-w-0 w-full rounded-md border border-black/15 bg-white px-1.5 py-1 text-[12px] text-black invalid:border-red-500";

function NumberField({ label, value, onChange, euros, optional, percent }: {
  label: string;
  value: number | null;
  onChange: (value: number | null) => void;
  euros?: boolean;
  optional?: boolean;
  percent?: boolean;
}) {
  const [draft, setDraft] = useState<string | null>(null);
  const display = value === null ? "" : euros ? (value / 100).toFixed(2) : value;
  return (
    <label className="block min-w-0 text-[11px] text-black/65">
      {label}
      <input type="number" className={inputStyle} value={draft ?? display} placeholder="Unset"
        required={!optional} min={euros || percent ? 0 : 1} max={euros ? 10000 : percent ? 100 : 1000}
        step={euros ? 0.01 : 1} onBlur={() => setDraft(null)}
        onChange={event => {
          const field = event.currentTarget;
          setDraft(field.value);
          if (!field.validity.valid) return;
          if (!field.value && optional) onChange(null);
          else onChange(Math.round(field.valueAsNumber * (euros ? 100 : 1)));
        }}
      />
    </label>
  );
}

type Props = {
  projectId: string | null;
  parts: PackedPartMesh[];
  instances: PartInstance[];
  bom: BomItem[];
};

export function CostPlan({ projectId, parts, instances, bom }: Props) {
  const storageKey = projectId ? "open3d:cost:v1:" + projectId : null;
  const [settings, setSettings] = useState(() => {
    try {
      return readCostSettings(storageKey && window.localStorage.getItem(storageKey));
    } catch {
      return readCostSettings();
    }
  });
  const [saveFailed, setSaveFailed] = useState(false);
  const update = (patch: Partial<CostSettings>) => {
    const next = { ...settings, ...patch };
    setSettings(next);
    if (!storageKey) return;
    try {
      window.localStorage.setItem(storageKey, JSON.stringify(next));
      setSaveFailed(false);
    } catch {
      setSaveFailed(true);
    }
  };
  const changeExtra = (id: number, patch: Partial<CostSettings["extras"][number]>) =>
    update({ extras: settings.extras.map(item => item.id === id ? { ...item, ...patch } : item) });
  const plan = estimateAssemblyCost(parts, instances, bom, settings);

  return (
    <details className="group rounded-xl border border-black/8 bg-white p-3" data-testid="cost-plan">
      <summary className="flex cursor-pointer list-none items-center gap-1.5 text-[12.5px] font-semibold">
        <Calculator className="h-3.5 w-3.5 text-black/50" /> Cost plan
        <span className="ml-auto text-[11px] font-medium text-black/60">
          {plan.unpriced ? "Partial · " : ""}{money(plan.totalCents)}
        </span>
        <ChevronDown className="h-3.5 w-3.5 text-black/40 transition group-open:rotate-180" />
      </summary>
      <div className="mt-2 space-y-3 text-[12px] text-black/85">
        <div className="grid grid-cols-2 gap-2">
          <NumberField label="Assembly copies" value={settings.copies} onChange={v => update({ copies: v! })} />
          <NumberField label="Waste (%)" value={settings.wastePercent} percent onChange={v => update({ wastePercent: v! })} />
          <NumberField label="Filament (€/kg)" value={settings.filamentCentsPerKg} euros onChange={v => update({ filamentCentsPerKg: v! })} />
          <NumberField label="Machine (€/h)" value={settings.machineCentsPerHour} euros onChange={v => update({ machineCentsPerHour: v! })} />
        </div>
        <p className="text-[11px] text-black/60">
          All prints use one rate and the model mass plus waste. Time uses 1.45 min/g before waste, rounded to minutes with a 12 min minimum per part. Excludes labor, tools and shipping.
        </p>
        {plan.printed.length > 0 && (
          <ul className="space-y-1.5 border-t border-black/10 pt-2">
            {plan.printed.map(item => (
              <li key={item.id}>
                <div className="flex justify-between gap-2">
                  <span className="break-all">{item.quantity} × {item.name}</span>
                  <span>{money(item.totalCents)}</span>
                </div>
                <span className="text-[11px] text-black/60">
                  {item.grams === null ? "Missing mass" : item.grams.toFixed(1) + " g incl. waste · " + item.minutes + " min"}
                </span>
              </li>
            ))}
          </ul>
        )}
        <div className="space-y-2 border-t border-black/10 pt-2">
          <div className="font-medium">Hardware & supplies</div>
          {plan.hardware.map(item => (
            <div key={item.id} className="flex items-center gap-2">
              <div className="min-w-0 flex-1 break-words">
                {item.quantity ?? "?"} × {item.name}
                <div className="text-[11px] text-black/60">{item.quantity === null ? "Missing quantity" : money(item.totalCents)}</div>
              </div>
              <div className="w-20">
                <NumberField label="€/unit" euros optional value={item.unitCents}
                  onChange={v => update({ prices: { ...settings.prices, [item.id]: v } })} />
              </div>
            </div>
          ))}
          {settings.extras.map((item, index) => (
            <div key={item.id} className="space-y-1 rounded-lg bg-[#faf9f5] p-2">
              <div className="flex items-center gap-2">
                <input className={inputStyle} aria-label="Hardware name" maxLength={80}
                  value={item.name} placeholder="Extra hardware"
                  onChange={event => changeExtra(item.id, { name: event.currentTarget.value })} />
                <button type="button" aria-label="Remove hardware" className="p-1 text-black/60 hover:text-red-700"
                  onClick={() => update({ extras: settings.extras.filter(row => row.id !== item.id) })}>
                  <Trash2 className="h-3.5 w-3.5" />
                </button>
              </div>
              <div className="grid grid-cols-2 gap-2">
                <NumberField label="Qty per assembly" value={item.quantity} onChange={v => changeExtra(item.id, { quantity: v! })} />
                <NumberField label="€/unit" euros optional value={item.unitCents} onChange={v => changeExtra(item.id, { unitCents: v })} />
              </div>
              <div className="text-right text-[11px]">{plan.extras[index].quantity} units · {money(plan.extras[index].totalCents)}</div>
            </div>
          ))}
          <button type="button" className="flex items-center gap-1 text-[11px] font-medium text-[#257de0] hover:underline disabled:opacity-40"
            disabled={settings.extras.length >= 100}
            onClick={() => {
              let id = 1;
              while (settings.extras.some(row => row.id === id)) id++;
              update({ extras: [...settings.extras, { id, name: "", quantity: 1, unitCents: null }] });
            }}>
            <Plus className="h-3 w-3" /> Add hardware
          </button>
        </div>
        <div className="space-y-1 border-t border-black/10 pt-2 tabular-nums">
          <div className="flex justify-between"><span>Material</span>{money(plan.materialCents)}</div>
          <div className="flex justify-between"><span>Print time</span>{money(plan.machineCents)}</div>
          <div className="flex justify-between"><span>Hardware</span>{money(plan.hardwareCents)}</div>
          <div className="flex justify-between font-semibold">
            <span>{plan.unpriced ? "Partial total" : "Estimated total"}</span>{money(plan.totalCents)}
          </div>
          {plan.unpriced > 0 && <p className="text-[11px] text-amber-800">{plan.unpriced} unpriced. Blank prices are excluded. Enter 0 for items on hand.</p>}
        </div>
        <button type="button" className="flex h-7 items-center gap-1 rounded-lg bg-[#0b0b0b] px-2.5 text-[11.5px] font-medium text-white hover:bg-[#2a2a2a]"
          onClick={() => downloadBinaryFile(new TextEncoder().encode(costCsv(plan)), "cost-plan.csv", "text/csv;charset=utf-8")}>
          <Download className="h-3 w-3" /> Download cost CSV
        </button>
        <p className="text-[11px] text-black/60">
          {saveFailed || !storageKey ? "Changes are temporary. Local saving unavailable." : "Prices and settings stay in this browser for this project."}
        </p>
      </div>
    </details>
  );
}
