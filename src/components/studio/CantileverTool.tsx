"use client";
import { useEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import dynamic from "next/dynamic";
import { strFromU8, unzipSync } from "fflate";
import { Activity, ArrowRight, X } from "lucide-react";
import { useWorkbenchStore } from "@/stores/useWorkbenchStore";
import {
  asAssembly,
  fields,
  fromAssembly,
  readDesign,
  sample,
  type Design,
  type Numeric,
  type Report,
} from "@/lib/design/cantilever";
import { createProjectId } from "@/lib/vfs/project-db";
import { createEmptyUndoState } from "@/lib/vfs/undo-stack";
import { buildByokHeaders, isByokVerified, byokShortLabel } from "@/lib/ai/byok";
import { downloadBinaryFile } from "@/lib/kernel/exporters/export-step";
import type { MechanicalField } from "./ThermalView";

const StressView = dynamic(() => import("./ThermalView").then((m) => m.ThermalView), { ssr: false });
const groups: [string, Numeric[]][] = [
  ["Geometry", ["length", "width", "thickness"]],
  ["Thickness search", ["minThickness", "maxThickness", "step"]],
  ["Material", ["young", "poisson", "density"]],
  ["Static load and limits", ["force", "maxStress", "maxDeflection"]],
];
type Advice = { proposal?: number; review?: string; warnings: string[] };
type Result = {
  report: Report;
  design?: Design;
  field?: MechanicalField;
  advice?: Advice;
  zip: Uint8Array;
  files: Record<string, Uint8Array>;
};
function decode(zip: Uint8Array): Result {
  const files = unzipSync(zip);
  const read = (name: string) => (files[name] ? JSON.parse(strFromU8(files[name])) : undefined);
  return {
    zip,
    files,
    report: read("report.json"),
    design: read("design.json"),
    field: read("field.json"),
    advice: read("advice.json"),
  };
}
const format = (n: number) => String(+n.toPrecision(5));
const link =
  "cursor-pointer rounded-lg border border-slate-300 bg-white px-3 py-2 text-xs font-medium hover:border-teal-700 disabled:opacity-50";
export function CantileverTool() {
  const [open, setOpen] = useState(false);
  return (
    <>
      <button
        className="mb-3 flex w-full items-center gap-2 rounded-xl border border-teal-200 bg-teal-50 p-3 text-xs font-semibold text-teal-900"
        onClick={() => setOpen(true)}
      >
        <Activity size={16} /> Optimize a cantilever <ArrowRight size={16} className="ml-auto" />
      </button>
      {open && <Study close={() => setOpen(false)} />}
    </>
  );
}

function Study({ close }: { close: () => void }) {
  const byok = useWorkbenchStore((s) => s.byok);
  const [initial] = useState(() => {
    const s = useWorkbenchStore.getState();
    if (s.activeView !== "workbench" || s.suppressedFeatures.beam) return;
    return fromAssembly(s.customSpec, s.params);
  });
  const [base, setBase] = useState(initial ?? sample);
  const [revision, setRevision] = useState(0);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [result, setResult] = useState<Result>();
  const controller = useRef<AbortController | null>(null);
  useEffect(() => () => controller.current?.abort(), []);
  function reset(next: Design) {
    setBase(next);
    setRevision((n) => n + 1);
    setResult(undefined);
    setError("");
  }
  async function load(file: File) {
    try {
      if (file.size > 8192) throw Error("Choose a design JSON up to 8 KiB.");
      reset(readDesign(JSON.parse(await file.text())));
    } catch (e) {
      setError(String(e));
    }
  }
  async function solve(form: HTMLFormElement) {
    setBusy(true);
    setError("");
    setResult(undefined);
    try {
      const data = new FormData(form);
      const input = readDesign({
        schema: sample.schema,
        ...Object.fromEntries(Object.keys(fields).map((k) => [k, Number(data.get(k))])),
      });
      const headers: Record<string, string> = data.has("model")
        ? { ...buildByokHeaders(byok), "X-Use-Model": "1" }
        : { "Content-Type": "application/json" };
      if (data.has("freecad")) headers["X-FreeCAD"] = "1";
      controller.current = new AbortController();
      const response = await fetch("/api/engineering/optimize", {
        method: "POST",
        headers,
        body: JSON.stringify(input),
        signal: controller.current.signal,
      });
      if (!response.ok) throw Error((await response.json()).message);
      setResult(decode(new Uint8Array(await response.arrayBuffer())));
    } catch (e) {
      setError(String(e));
    } finally {
      setBusy(false);
    }
  }
  async function apply(design: Design) {
    const store = useWorkbenchStore;
    const s = store.getState();
    if (s.importedModel) {
      setError(
        "An imported model is active. Download this design and reopen it from Home to keep your import.",
      );
      return;
    }
    setBusy(true);
    try {
      await s.saveCurrentProjectToDb();
      s.clearActiveModelForNewBuild("Cantilever");
      store.setState({
        activeView: "workbench",
        activeProjectId: createProjectId(),
        chatMessages: [],
        hasUnsavedDraft: false,
        undoState: createEmptyUndoState(),
        canUndo: false,
        canRedo: false,
        partFilamentOverrides: {},
        customJointValues: {},
        composerPrefill: null,
      });
      s.setCustomAssembly(asAssembly(readDesign(design)));
      s.setImportModalOpen(false);
    } catch {
      setError("Could not save your current project. Download the design instead.");
    } finally {
      setBusy(false);
    }
  }
  return createPortal(
    <dialog
      ref={(el) => {
        if (el && !el.open) el.showModal();
      }}
      onCancel={close}
      className="m-auto max-h-[92dvh] w-[96vw] max-w-5xl rounded-2xl bg-white text-sm text-slate-900 shadow-xl backdrop:bg-slate-900/45"
    >
      <header className="flex items-center justify-between border-b border-slate-200 px-5 py-4">
        <div>
          <h2 className="text-lg font-semibold">Cantilever optimization</h2>
          <p className="text-xs text-slate-600">
            {initial ? "Linked workbench dimensions" : "Independent example"} · Solid rectangular section ·
            Local solver
          </p>
        </div>
        <button onClick={close} aria-label="Close optimization" className={link}>
          {busy ? "Cancel" : <X size={15} />}
        </button>
      </header>
      <div className="grid gap-5 p-5 md:grid-cols-[minmax(325px,2fr)_3fr]">
        <form
          key={revision}
          onSubmit={(e) => {
            e.preventDefault();
            void solve(e.currentTarget);
          }}
          onChange={() => {
            setResult(undefined);
            setError("");
          }}
        >
          <fieldset disabled={busy} className="space-y-4">
            <div className="flex gap-2">
              <label className={link}>
                Load design JSON
                <input
                  className="sr-only"
                  type="file"
                  accept=".json"
                  onChange={(e) => {
                    const file = e.target.files?.[0];
                    if (file) void load(file);
                  }}
                />
              </label>
              <button type="button" className={link} onClick={() => reset(sample)}>
                Example
              </button>
            </div>
            {groups.map(([label, keys]) => (
              <div key={label}>
                <h3 className="mb-2 text-xs font-semibold">{label}</h3>
                <div className="grid grid-cols-3 gap-2">
                  {keys.map((k) => (
                    <label
                      key={k}
                      className="flex flex-col justify-between gap-1 text-[11px] leading-4 text-slate-600"
                    >
                      {fields[k][0]}
                      <input
                        name={k}
                        type="number"
                        step="any"
                        required
                        min={fields[k][1]}
                        max={fields[k][2]}
                        defaultValue={base[k]}
                        className="w-full rounded-lg border border-slate-300 p-2 text-sm text-slate-950"
                      />
                    </label>
                  ))}
                </div>
              </div>
            ))}
            <div className="space-y-2 text-xs">
              <label className="block">
                <input type="checkbox" name="freecad" /> Editable FreeCAD document
              </label>
              <label className="block">
                <input type="checkbox" name="model" disabled={!isByokVerified(byok)} /> Model proposal and
                review
              </label>
              <p className="text-slate-500">
                {isByokVerified(byok)
                  ? byokShortLabel(byok) +
                    " · Sends dimensions, loads and numerical results in two calls when checked."
                  : "Connect a model to enable advice. The solver works independently."}
              </p>
            </div>
            <button
              type="submit"
              className="w-full rounded-xl bg-teal-800 px-3 py-3 font-semibold text-white hover:bg-teal-900 disabled:opacity-60"
            >
              {busy ? "Checking candidates…" : "Optimize and verify"}
            </button>
          </fieldset>
          {error && (
            <p role="alert" className="mt-2 text-red-700">
              {error}
            </p>
          )}
        </form>
        <section className="min-w-0">
          {result ? <Results data={result} apply={apply} busy={busy} /> : <Intro busy={busy} />}
        </section>
      </div>
    </dialog>,
    document.body,
  );
}

function Intro({ busy }: { busy: boolean }) {
  return (
    <div className="rounded-xl bg-slate-50 p-5">
      <h3 className="font-semibold">Minimize mass within your limits</h3>
      <svg
        viewBox="0 0 400 205"
        role="img"
        aria-label="Cantilever clamped at the left with a downward end load on the right"
      >
        <path
          d="M56 35V156M56 45L40 61M56 70L40 86M56 95L40 111M56 120L40 136M56 145L40 161"
          stroke="#64748b"
          strokeWidth="3"
        />
        <path d="M58 87H330V113H58Z" fill="#14877e" />
        <path d="M58 87L84 71H356L330 87Z" fill="#91d8cb" />
        <path d="M330 87L356 71V97L330 113Z" fill="#095552" />
        <path d="M343 20V63M336 54L343 63L350 54" stroke="#ae4d12" strokeWidth="3" fill="none" />
        <path
          d="M58 117Q230 117 330 155"
          stroke="#0f766e"
          strokeWidth="2"
          fill="none"
          strokeDasharray="5 4"
        />
        <g fontSize="13" fill="#334155">
          <text x="66" y="52">
            Fixed −X
          </text>
          <text x="262" y="32">
            Load −Z
          </text>
          <text x="144" y="175">
            Deflection
          </text>
        </g>
      </svg>
      <p>
        Only thickness changes. The search starts with beam theory, then checks the lightest eligible sizes
        using three-dimensional finite elements.
      </p>
      <p className="mt-3">
        The full −X face is fixed. Force acts uniformly across the opposite face. Enter force in newtons. A
        static 15 kg mass corresponds to approximately 147.1 N.
      </p>
      <p className="mt-3 text-xs text-slate-600">
        Screening only. Choose material data and limits for your use case. No joints, creep, impact or layer
        anisotropy.
      </p>
      {busy && <progress aria-label="Solving" className="mt-4 w-full accent-teal-700" />}
    </div>
  );
}

function Results({ data, apply, busy }: { data: Result; apply: (d: Design) => void; busy: boolean }) {
  const { report: r, design, advice, field, files, zip } = data;
  const best = r.selected;
  const last = best?.checks.at(-1);
  return (
    <div className="space-y-3">
      <div
        role="status"
        className={
          best ? "rounded-xl bg-teal-50 p-4 text-teal-950" : "rounded-xl bg-amber-50 p-4 text-amber-950"
        }
      >
        <h3 className="text-xl font-semibold">
          {best ? format(best.thickness) + " mm · " + format(best.mass) + " g" : r.status.toUpperCase()}
        </h3>
        <p className="text-xs">{r.reason}</p>
        {last && (
          <p className="mt-2 text-sm">
            Refined FEM · {format(last.peak)} MPa · {format(last.displacement)} mm
          </p>
        )}
      </div>
      <p className="text-xs">
        Initial {format(r.baseline.thickness)} mm · {format(r.baseline.mass)} g · nominal{" "}
        {format(r.baseline.stress)} MPa and {format(r.baseline.deflection)} mm
      </p>
      {advice && (
        <div className="rounded-lg border border-slate-200 p-3 text-xs">
          <strong>Model commentary · may contain errors</strong>
          {r.suggestion && (
            <p>
              Proposed {format(r.suggestion.thickness)} mm ·{" "}
              {r.suggestion.analyticalPass ? "passed nominal screen" : "rejected by nominal screen"}
            </p>
          )}
          <p>{advice.review}</p>
          {advice.warnings.map((x) => (
            <p key={x}>{x}</p>
          ))}
        </div>
      )}
      {field && <StressView field={field} />}
      <div className="flex flex-wrap gap-2">
        {design && (
          <button className={link} disabled={busy} onClick={() => apply(design)}>
            Open as new parametric project
          </button>
        )}
        <button className={link} onClick={() => downloadBinaryFile(zip, "cantilever.zip", "application/zip")}>
          Download study ZIP
        </button>
        {["design.json", "selected.step", "selected.stl", "selected.FCStd"]
          .filter((name) => files[name])
          .map((name) => (
            <button
              key={name}
              className={link}
              onClick={() => downloadBinaryFile(files[name], name, "application/octet-stream")}
            >
              {name}
            </button>
          ))}
      </div>
      <details open>
        <summary className="cursor-pointer font-semibold">
          Search history · {r.candidates.length} sizes
        </summary>
        <div className="mt-2 max-h-52 overflow-auto">
          <table className="w-full text-right text-xs tabular-nums">
            <thead className="sticky top-0 bg-slate-100">
              <tr>
                {["Size (mm)", "Mass (g)", "MPa", "Travel (mm)", "Check"].map((t) => (
                  <th className="p-1" key={t}>
                    {t}
                  </th>
                ))}
              </tr>
            </thead>
            <tbody>
              {r.candidates.map((c) => {
                const test = c.checks.at(-1);
                const label =
                  c.thickness === best?.thickness
                    ? "Selected"
                    : test
                      ? test.passed
                        ? "Review"
                        : "FEM failed"
                      : c.analyticalPass
                        ? "Nominal"
                        : "Screen failed";
                return (
                  <tr
                    key={c.thickness}
                    className={
                      label === "Selected" ? "bg-teal-100 font-semibold" : "border-b border-slate-100"
                    }
                  >
                    {[c.thickness, c.mass, test?.peak ?? c.stress, test?.displacement ?? c.deflection].map(
                      (n, i) => (
                        <td key={i} className="p-1">
                          {format(n)}
                        </td>
                      ),
                    )}
                    <td>{label}</td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
        <p className="mt-2 text-xs">
          Values are nominal unless a mesh was evaluated. The ZIP includes every check.
        </p>
      </details>
      <ul className="list-disc space-y-1 pl-4 text-xs text-slate-600">
        {r.limits.map((x) => (
          <li key={x}>{x}</li>
        ))}
      </ul>
    </div>
  );
}
