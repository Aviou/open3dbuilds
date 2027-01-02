"use client";
import { useEffect, useRef, useState } from "react";
import dynamic from "next/dynamic";
import { createPortal } from "react-dom";
import { strFromU8, unzipSync } from "fflate";
import { Boxes, ArrowRight, X, ChevronLeft } from "lucide-react";
import { useWorkbenchStore } from "@/stores/useWorkbenchStore";
import { downloadBinaryFile } from "@/lib/kernel/exporters/export-step";
import { generateRecipes, recipeParameters } from "@/lib/design/recipe-variants";
import {
  checkNumbers,
  combinationCount,
  fmt,
  initialStudy,
  type Input,
  type Inspection,
  type SearchReport,
  type Row,
} from "@/lib/design/search";
import { SearchControls } from "./SearchControls";

const Scene = dynamic(() => import("./SearchPreview").then((m) => m.SearchPreview), { ssr: false });
const GaugePreview = dynamic(() => import("./GaugePreview").then((m) => m.GaugePreview), { ssr: false });
const Stress = dynamic(() => import("./ThermalView").then((m) => m.ThermalView), { ssr: false });

type Source = File | "slide" | "bonded" | "native";
type Recipes = Awaited<ReturnType<typeof generateRecipes>>;
type Result = {
  report: SearchReport;
  zip: Uint8Array;
  files: Record<string, Uint8Array>;
  after?: Inspection;
  recipes?: Recipes;
};
type Session = {
  source: Source;
  info: Inspection;
  initial?: Recipes;
  params?: ReturnType<typeof recipeParameters>;
};
type OpenModel = (file: File, stepBodies?: File[]) => Promise<void>;
const light =
  "rounded-lg border border-slate-300 bg-white px-3 py-2 text-xs font-semibold text-slate-800 hover:border-teal-700 disabled:opacity-50";
const primary =
  "rounded-xl bg-teal-800 px-4 py-3 text-xs font-semibold text-white hover:bg-teal-900 disabled:opacity-50";
const sourceStyle =
  "block w-full rounded-xl border border-slate-200 bg-white p-4 text-left leading-5 text-slate-600 hover:border-teal-700 hover:bg-teal-50 disabled:opacity-50";
const names = { slide: "Linear carriage", bonded: "Drilled joint", native: "Workbench model" };
const parse = (a: Uint8Array) => JSON.parse(strFromU8(a));

async function request(source: Source, signal: AbortSignal, recipes?: Recipes, input?: Input, gauge?: File) {
  const form = new FormData();
  form.append("action", input ? "solve" : "inspect");
  if (recipes) {
    for (const [i, v] of recipes.variants.entries())
      form.append("model", new Blob([new Uint8Array(v.bytes)], { type: "application/step" }), i + ".step");
  } else if (typeof source === "string") form.append("example", source);
  else form.append("model", source, "model.step");
  if (gauge) form.append("gauge", gauge, "gauge.step");
  if (input)
    form.append(
      "study",
      JSON.stringify({
        ...input.study,
        ...(recipes ? { variants: recipes.variants.map((v) => v.values) } : {}),
      }),
    );
  const response = await fetch("/api/engineering/search", { method: "POST", body: form, signal });
  if (!response.ok)
    throw Error((await response.json().catch(() => ({}))).message || "The local solver stopped.");
  return response;
}
export function DesignSearch({ openModel }: { openModel: OpenModel }) {
  const [open, setOpen] = useState(false);
  return (
    <>
      <button
        type="button"
        className="mb-3 flex w-full items-center gap-2 rounded-xl bg-slate-900 p-3 text-xs font-semibold text-white hover:bg-slate-800"
        onClick={() => setOpen(true)}
      >
        <Boxes size={16} /> Optimize parts and assemblies <ArrowRight size={16} className="ml-auto" />
      </button>
      {open && <Dialog close={() => setOpen(false)} openModel={openModel} />}
    </>
  );
}
function Dialog({ close, openModel }: { close: () => void; openModel: OpenModel }) {
  const [session, setSession] = useState<Session>();
  const [input, setInput] = useState<Input>({ study: initialStudy(), ranges: [] });
  const [reference, setReference] = useState<{ file: File; info: Inspection }>();
  const [showGauge, setShowGauge] = useState(false);
  const [picked, setPicked] = useState(1);
  const [result, setResult] = useState<Result>();
  const [view, setView] = useState("Original");
  const [error, setError] = useState("");
  const [busy, setBusy] = useState("");
  const life = useRef<AbortController | null>(null);
  const [canUseModel] = useState(() => !!recipeParameters().length);
  const preview = useRef<HTMLDivElement>(null);
  const job = useRef<AbortController | null>(null);
  useEffect(
    () => () => {
      life.current?.abort();
      job.current?.abort();
    },
    [],
  );
  const progress = (i: number, n: number) => setBusy("Rebuilding CAD · " + i + " / " + n);
  const fail = (e: unknown) => setError(e instanceof Error ? e.message : String(e));
  function reset() {
    job.current?.abort();
    life.current?.abort();
    setSession(undefined);
    setReference(undefined);
    setShowGauge(false);
    setError("");
    setResult(undefined);
    setPicked(1);
    setView("Original");
  }
  async function start(source: Source) {
    reset();
    setBusy("Reading solids…");
    const ctrl = new AbortController();
    life.current = ctrl;
    try {
      if (source instanceof File && (!source.size || source.size > 16 * 1024 ** 2))
        throw Error("Choose a STEP file up to 16 MiB.");
      const initial = source === "native" ? await generateRecipes([], progress, ctrl.signal) : undefined;
      setBusy("Identifying STEP bodies…");
      const info: Inspection = await (await request(source, ctrl.signal, initial)).json();
      initial?.apply(0);
      setSession({ source, info, initial, params: initial ? recipeParameters() : undefined });
      setInput({ study: info.preset ?? initialStudy(), ranges: [] });
    } catch (e) {
      fail(e);
    } finally {
      setBusy("");
    }
  }
  async function loadGauge(file?: File) {
    setReference(undefined);
    setShowGauge(false);
    edit({ ...input, study: { ...input.study, gauge: undefined } });
    if (!file) return;
    const ctrl = new AbortController();
    job.current = ctrl;
    setBusy("Reading reference STEP…");
    try {
      if (!file.size || file.size > 16 * 1024 ** 2) throw Error("Choose a reference up to 16 MiB.");
      const info: Inspection = await (await request(file, ctrl.signal)).json();
      setReference({ file, info });
      setShowGauge(true);
      edit({
        ...input,
        study: { ...input.study, gauge: { clearance: 0, start: [0, 0, 0], travel: [0, 0, 0], samples: 5 } },
      });
    } catch (e) {
      fail(e);
    } finally {
      setBusy("");
    }
  }
  async function solve() {
    if (!session) return;
    setError("");
    setBusy("Preparing designs…");
    setResult(undefined);
    setView("Original");
    job.current?.abort();
    const ctrl = new AbortController();
    job.current = ctrl;
    try {
      checkNumbers(input);
      session.initial?.apply(0);
      const recipes = session.initial
        ? await generateRecipes(input.ranges, progress, ctrl.signal)
        : undefined;
      session.initial?.apply(0);
      setBusy(
        input.study.cases.length
          ? "Checking fits, loads and mesh refinement…"
          : "Checking fits and STEP round trips…",
      );
      const res = await request(session.source, ctrl.signal, recipes, input, reference?.file);
      const zip = new Uint8Array(await res.arrayBuffer());
      const files = unzipSync(zip);
      const report: SearchReport = parse(files["report.json"]);
      const after = files["selected.json"] ? parse(files["selected.json"]) : undefined;
      setResult({ zip, files, report, after, recipes });
      if (after) setView("Selected");
      preview.current?.scrollIntoView({ block: "start" });
    } catch (e) {
      fail(e);
    } finally {
      setBusy("");
    }
  }
  function edit(next: Input) {
    setInput(next);
    setResult(undefined);
    setView("Original");
    setError("");
  }
  async function apply() {
    if (!result?.report.selected) return;
    setBusy("Opening selection…");
    setError("");
    try {
      const s = useWorkbenchStore.getState();
      if (result.recipes) {
        result.recipes.apply(result.report.selected.index);
        s.setImportModalOpen(false);
      } else {
        if (s.importedModel || s.chatBusy || s.isBuilding)
          throw Error(
            "Keep the current import or pending build open. Download the result to inspect it separately.",
          );
        const file = (name: string) => {
          if (!result.files[name]?.length) throw Error("Missing verified STEP file.");
          return new File([new Uint8Array(result.files[name])], name);
        };
        const ids = result.after!.parts;
        const bodies = ids.length > 1 ? ids.map(({ id }) => file("selected-" + id + ".step")) : undefined;
        await s.saveCurrentProjectToDb();
        await openModel(file("selected.step"), bodies);
        close();
      }
    } catch (e) {
      fail(e);
    } finally {
      setBusy("");
    }
  }
  const current = view === "Selected" && result?.after ? result.after : session?.info;
  const count = combinationCount(input);
  const field = result?.files[view];
  const progressText = busy && (
    <div role="status" className="flex items-center gap-3 p-3 text-sm text-teal-900">
      <progress className="w-16 accent-teal-700" />
      {busy}
    </div>
  );
  const alert = error && (
    <p role="alert" className="rounded-lg bg-red-50 p-3 text-sm text-red-800">
      {error}
    </p>
  );
  return createPortal(
    <dialog
      data-testid="design-search"
      ref={(el) => {
        if (el && !el.open) el.showModal();
      }}
      onCancel={close}
      className="m-auto max-h-[94dvh] w-[96vw] max-w-6xl overflow-y-auto rounded-2xl bg-white text-slate-950 shadow-2xl backdrop:bg-slate-950/50"
    >
      <header className="sticky top-0 z-10 flex items-center justify-between gap-2 border-b border-slate-200 bg-white p-4">
        <div className="flex min-w-0 items-center gap-3">
          {session && (
            <button
              type="button"
              aria-label="Change model"
              className={light}
              disabled={!!busy}
              onClick={reset}
            >
              <ChevronLeft size={16} />
            </button>
          )}
          <div className="min-w-0">
            <h2 className="text-base font-bold">Design optimization</h2>
            <p className="truncate text-xs text-slate-600">
              {session
                ? (typeof session.source === "string" ? names[session.source] : session.source.name) +
                  " · " +
                  session.info.parts.length +
                  " solid(s)"
                : "Local CAD solver · mm, N, MPa"}
            </p>
          </div>
        </div>
        <button className={light} aria-label="Close design study" onClick={close}>
          {busy ? "Cancel" : <X size={16} />}
        </button>
      </header>
      {!session ? (
        <div className="mx-auto max-w-3xl space-y-4 p-5 text-sm">
          <p>
            Search for a lighter part, a smaller assembly or the smallest change that restores fit. Use the
            local Linux CAD environment. Geometry stays on this machine.
          </p>
          <fieldset disabled={!!busy} className="grid gap-3 sm:grid-cols-2">
            <label className={sourceStyle}>
              <strong className="text-slate-900">Open a STEP file</strong>
              <p>Adjust body sizes or positions. Up to 32 solids and 16 MiB.</p>
              <input
                type="file"
                accept=".stp,.step"
                aria-label="Study STEP"
                className="mt-3 block w-full min-w-0 text-xs"
                onChange={(e) => {
                  const file = e.target.files?.[0];
                  e.target.value = "";
                  if (file) void start(file);
                }}
              />
            </label>
            <button className={sourceStyle} disabled={!canUseModel} onClick={() => void start("native")}>
              <strong className="text-slate-900">Use workbench parameters</strong>
              <p>
                Regenerate features using the active custom model. Wait for the build to finish and reset its
                pose first.
              </p>
            </button>
            <button className={sourceStyle} onClick={() => void start("slide")}>
              <strong className="text-slate-900">Linear carriage example</strong>
              <p>
                Six parts, two variables and a moving slide. Find the smallest correction for a stop
                collision.
              </p>
            </button>
            <button className={sourceStyle} onClick={() => void start("bonded")}>
              <strong className="text-slate-900">Drilled joint example</strong>
              <p>Two bonded solids with holes. Check five thicknesses against two loads.</p>
            </button>
          </fieldset>
          {progressText}
          {alert}
          <p className="text-xs text-slate-600">
            These studies are preliminary. Verify the geometry and all load assumptions independently.
          </p>
        </div>
      ) : (
        <div className="grid min-w-0 gap-4 p-4 lg:grid-cols-[minmax(350px,0.9fr)_minmax(0,1.3fr)]">
          <form
            className="min-w-0 lg:max-h-[77dvh] lg:overflow-y-auto lg:pr-3"
            onSubmit={(e) => {
              e.preventDefault();
              void solve();
            }}
          >
            <fieldset disabled={!!busy} className="min-w-0">
              <SearchControls
                input={input}
                set={edit}
                selected={picked}
                parts={session.info.parts}
                params={session.params}
                loadGauge={loadGauge}
                gaugeName={reference?.file.name}
              />
              <div className="sticky bottom-0 space-y-2 bg-white py-3">
                {alert}
                {progressText}
                <button className={primary + " w-full"} type="submit">
                  {count === 1 && !input.ranges.length && !input.study.variables.length
                    ? "Check current design"
                    : "Optimize designs"}{" "}
                  · {count} combination{count === 1 ? "" : "s"}
                  {input.ranges.length ? " + original if needed" : ""}
                </button>
              </div>
            </fieldset>
          </form>
          <div
            ref={preview}
            className="min-w-0 scroll-mt-24 space-y-3 text-xs lg:max-h-[77dvh] lg:overflow-y-auto lg:pr-1"
          >
            {result && <Outcome data={result} apply={apply} busy={!!busy} />}
            <div className="flex flex-wrap gap-2">
              {[
                "Original",
                ...(result?.after ? ["Selected"] : []),
                ...Object.keys(result?.files ?? {}).filter((x) => x.startsWith("field-")),
              ].map((name) => (
                <button
                  className={name === view ? primary : light}
                  type="button"
                  key={name}
                  onClick={() => setView(name)}
                >
                  {name.startsWith("field-") ? "Stress " + name.slice(6, -5) : name}
                </button>
              ))}
            </div>
            {!field && reference && (
              <label className="flex items-center gap-2">
                <input type="checkbox" checked={showGauge} onChange={(e) => setShowGauge(e.target.checked)} />
                Preview reference travel at rest
              </label>
            )}
            {field ? (
              <Stress field={parse(field)} />
            ) : current && reference && input.study.gauge && showGauge ? (
              <GaugePreview model={current} gauge={reference.info} settings={input.study.gauge} />
            ) : (
              current && (
                <Scene
                  model={current}
                  motion={input.study.motion ?? []}
                  selected={picked}
                  select={setPicked}
                />
              )
            )}
            {current && (
              <details className="rounded-xl bg-slate-50 p-3" open={!result}>
                <summary className="cursor-pointer font-semibold">
                  Part dimensions · {view === "Selected" ? "selected" : "original"} (mm)
                </summary>
                <div className="mt-2 max-h-40 overflow-auto">
                  {current.parts.map((p) => (
                    <button
                      type="button"
                      key={p.id}
                      onClick={() => setPicked(p.id)}
                      className={
                        "flex w-full justify-between gap-1 border-b p-2 text-left tabular-nums " +
                        (p.id === picked ? "bg-teal-100 text-teal-900" : "hover:bg-slate-100")
                      }
                    >
                      <b>#{p.id}</b>
                      <span>{p.size.map(fmt).join(" × ")}</span>
                      <span>{fmt(p.volume / 1000)} cm³</span>
                    </button>
                  ))}
                </div>
              </details>
            )}
            {result ? (
              <History data={result} />
            ) : (
              <p className="leading-5 text-slate-600">
                Select a solid to add a variable or load. Every pair is checked for solid overlap. Only
                specified load cases get FEM checks. A successful fit does not demonstrate strength.
              </p>
            )}
          </div>
        </div>
      )}
    </dialog>,
    document.body,
  );
}

function Outcome({ data, apply, busy }: { data: Result; apply: () => void; busy: boolean }) {
  const { selected: best, status, baseline } = data.report;
  const messages = {
    minimum: "Minimum on the tested grid",
    verified: "Verified candidate · better variants unresolved",
    inconclusive: "Verification incomplete",
    budget: "FEM budget reached · candidates remain",
    infeasible: "No design satisfied all checks",
  };
  return (
    <div className="space-y-3">
      <div
        role="status"
        className={
          "space-y-2 rounded-xl p-4 " + (best ? "bg-teal-50 text-teal-950" : "bg-amber-50 text-amber-950")
        }
      >
        <h3 className="text-base font-bold">{messages[status]}</h3>
        <div>
          Original · {fmt(baseline.mass)} g ·{" "}
          {baseline.issues.length ? baseline.issues.join(", ") : "passed requested checks"}
        </div>
        {baseline.stability && <p>Original tipping margin · {fmt(baseline.stability.margin)} mm</p>}
        {best && (
          <>
            <p className="text-sm font-bold">
              {Object.entries(best.values ?? {})
                .map(([k, v]) => k + " = " + fmt(v))
                .join(" · ") || "Original geometry"}
            </p>
            <p>
              {fmt(best.mass)} g · {best.size?.map(fmt).join(" × ")} mm · {best.poses?.length} pose(s)
            </p>
            {best.gauge && (
              <p>
                Closest gauge gap · {fmt(best.gauge.gap)} mm at sample {best.gauge.sample} · part{" "}
                {best.gauge.part}, reference {best.gauge.gauge}
              </p>
            )}
            {best.stability && (
              <p>
                Tipping margin · {fmt(best.stability.margin)} mm · Loaded center (
                {best.stability.center.map(fmt).join(", ")}) mm · {fmt(best.stability.massGrams)} g including
                payloads
              </p>
            )}
            {best.fem ? (
              best.fem.cases.map((c, i) => {
                const last = c.checks.at(-1)!;
                return (
                  <div key={i}>
                    Load {i + 1} · {fmt(last.peak)} MPa · {fmt(last.displacement)} mm · {last.elements}{" "}
                    elements
                  </div>
                );
              })
            ) : (
              <b>No FEM requested</b>
            )}
          </>
        )}
      </div>
      <div className="flex flex-wrap gap-2">
        {best && (!data.recipes || best.index !== 0) && (
          <button className={primary} disabled={busy} onClick={apply}>
            {data.recipes ? "Apply parameters" : "Open selected STEP"}
          </button>
        )}
        <button
          className={light}
          onClick={() => downloadBinaryFile(data.zip, "design-study.zip", "application/zip")}
        >
          Download results ZIP
        </button>
      </div>
    </div>
  );
}

function verdict(row: Row) {
  if (row.issues.length) return row.issues.join(" · ");
  return {
    budget: "FEM pending",
    geometry: "Fit only",
    verified: "Passed",
    rejected: "Rejected",
    error: "Inconclusive",
  }[row.status];
}
function History({ data }: { data: Result }) {
  const { report: r } = data;
  return (
    <>
      <details open>
        <summary className="cursor-pointer font-semibold">
          Search history · {r.rows.length} designs · {r.trials} FEM trials
        </summary>
        <div className="mt-2 max-h-64 overflow-auto">
          <table className="w-full text-left text-xs tabular-nums">
            <thead className="sticky top-0 bg-slate-100">
              <tr>
                <th className="p-2">Variables</th>
                <th>Mass (g)</th>
                <th>Check</th>
              </tr>
            </thead>
            <tbody>
              {r.rows.map((row) => (
                <tr
                  key={row.index}
                  className={row.index === r.selected?.index ? "bg-teal-100" : "border-b border-slate-100"}
                >
                  <td className="p-2">
                    {Object.entries(row.values ?? {})
                      .map(([k, v]) => k + "=" + fmt(v))
                      .join(", ") || "Original"}
                  </td>
                  <td className="p-2">{fmt(row.mass)}</td>
                  <td className="p-2">{verdict(row)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </details>
      {data.after?.distances?.length ? (
        <details>
          <summary className="cursor-pointer font-semibold">Selected gaps at rest (mm)</summary>
          {data.after.distances.map((p) => (
            <div key={p.a + "-" + p.b}>
              #{p.a} / #{p.b} · {fmt(p.gap)} mm
            </div>
          ))}
        </details>
      ) : null}
      <ul className="list-disc space-y-1 pl-4 text-xs leading-5 text-slate-600">
        {r.limits.map((x) => (
          <li key={x}>{x}</li>
        ))}
      </ul>
    </>
  );
}
