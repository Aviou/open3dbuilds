"use client";
import { useState } from "react";
import { Plus, Trash2 } from "lucide-react";
import {
  fmt,
  levels,
  newLoad,
  newVariable,
  type Axis,
  type Input,
  type Part,
  type Study,
} from "@/lib/design/search";
import type { ParamDef } from "@/workers/protocol";

const control =
  "mt-1 block w-full min-w-0 rounded-lg border border-slate-300 bg-white px-2 py-2 text-[13px] text-slate-900 focus:border-teal-700";
const label = "block min-w-0 text-[11px] font-medium text-slate-600";
const card = "rounded-xl border border-slate-200 bg-slate-50 p-3 space-y-3";
const grid = "grid grid-cols-2 gap-2 sm:grid-cols-3";

function Value({
  title,
  value,
  edit,
  optional,
}: {
  title: string;
  value?: number;
  edit: (n: number) => void;
  optional?: boolean;
}) {
  return (
    <label className={label}>
      {title}
      <input
        type="number"
        step="any"
        className={control}
        value={value !== undefined && Number.isFinite(value) ? value : ""}
        required={!optional}
        onChange={(e) => edit(e.target.valueAsNumber)}
      />
    </label>
  );
}
function Numbers({ title, values, edit }: { title: string; values: number[]; edit: (n: number[]) => void }) {
  const [draft, setDraft] = useState<string>();
  return (
    <label className={label}>
      {title}
      <input
        className={control}
        value={draft ?? values.map((n) => (Number.isFinite(n) ? String(n) : "")).join(", ")}
        required
        onBlur={() => setDraft(undefined)}
        onChange={(e) => {
          setDraft(e.target.value);
          edit(e.target.value.split(",").map((x) => (x.trim() ? Number(x) : NaN)));
        }}
      />
    </label>
  );
}
function Choice<T extends string>({
  title,
  value,
  choices,
  edit,
}: {
  title: string;
  value: T;
  choices: (T | [T, string])[];
  edit: (v: T) => void;
}) {
  return (
    <label className={label}>
      {title}
      <select className={control} value={value} onChange={(e) => edit(e.target.value as T)}>
        {choices.map((c) => {
          const [key, name] = typeof c === "string" ? [c, c] : c;
          return (
            <option value={key} key={key}>
              {name}
            </option>
          );
        })}
      </select>
    </label>
  );
}
function Drop({ title, remove }: { title: string; remove: () => void }) {
  return (
    <div className="flex items-center justify-between">
      <b>{title}</b>
      <button
        type="button"
        className="rounded px-2 py-1 text-slate-500 hover:bg-red-50 hover:text-red-700"
        aria-label={"Remove " + title}
        onClick={remove}
      >
        <Trash2 size={15} />
      </button>
    </div>
  );
}
function Add({ title, click }: { title: string; click: () => void }) {
  return (
    <button
      type="button"
      className="flex items-center gap-1 rounded-lg border border-teal-200 bg-teal-50 px-3 py-2 text-xs font-semibold text-teal-900 hover:bg-teal-100"
      onClick={click}
    >
      <Plus size={14} />
      {title}
    </button>
  );
}
function replace<T>(list: T[], index: number, value?: T) {
  return value === undefined
    ? list.filter((_, i) => i !== index)
    : list.map((v, i) => (i === index ? value : v));
}
const axes: Axis[] = ["x", "y", "z"];
const faces = ["-x", "+x", "-y", "+y", "-z", "+z"];
export function SearchControls({
  input,
  set,
  parts,
  selected,
  params,
  loadGauge,
  gaugeName,
}: {
  input: Input;
  set: (next: Input) => void;
  parts: Part[];
  selected: number;
  params?: ParamDef[];
  loadGauge: (file?: File) => void;
  gaugeName?: string;
}) {
  const { study: s, ranges } = input;
  const { variables, rules, cases, motion = [], stability, gauge } = s;
  const update = (patch: Partial<Study>) => set({ ...input, study: { ...s, ...patch } });
  const part = parts[selected - 1];
  const range = (p: ParamDef) => ({ key: p.key, values: levels(p.value, p.step, p.min, p.max) });
  const available = params?.find((p) => ranges.every((r) => r.key !== p.key));
  const next = axes.find(
    (a) => !variables.some((v) => v.parts.includes(selected) && v.axis === a && v.kind === "size"),
  );
  return (
    <div className="space-y-4 text-xs leading-5">
      <div className="grid grid-cols-[2fr_1fr] gap-2">
        <Choice
          title="Minimize"
          value={s.objective}
          choices={[
            ["mass", "Mass"],
            ["compact", "Bounding box volume"],
            ["change", "Change in outer dimensions"],
          ]}
          edit={(objective) => update({ objective })}
        />
        <Value title="Density (g/cm³)" value={s.density} edit={(density) => update({ density })} />
      </div>
      {parts.length > 1 && (
        <details>
          <summary className="cursor-pointer">Density per part</summary>
          <label className="block my-2">
            <input
              type="checkbox"
              checked={!!s.densities}
              onChange={(e) =>
                update({ densities: e.target.checked ? parts.map(() => s.density) : undefined })
              }
            />{" "}
            Override the common density
          </label>
          {s.densities && (
            <Numbers
              title="Densities in part order (g/cm³)"
              values={s.densities}
              edit={(densities) => update({ densities })}
            />
          )}
        </details>
      )}
      <h3 className="text-sm font-bold">Design variables</h3>
      {params ? (
        <>
          <p>
            Change native parameters on their slider grid. The current model is also tested. Use up to 24
            designs including the original.
          </p>
          {ranges.map((r, i) => {
            const p = params.find((q) => q.key === r.key)!;
            return (
              <div className={card} key={r.key}>
                <Drop title={p.label} remove={() => set({ ...input, ranges: replace(ranges, i) })} />
                <Choice
                  title="Parameter"
                  value={r.key}
                  choices={params
                    .filter((q) => q.key === r.key || ranges.every((other) => other.key !== q.key))
                    .map((q) => [q.key, q.label])}
                  edit={(k) =>
                    set({ ...input, ranges: replace(ranges, i, range(params.find((q) => q.key === k)!)) })
                  }
                />
                <Numbers
                  title={"Values (" + p.unit + ") · " + p.min + " to " + p.max + " in steps of " + p.step}
                  values={r.values}
                  edit={(values) => set({ ...input, ranges: replace(ranges, i, { ...r, values }) })}
                />
              </div>
            );
          })}
          {available && ranges.length < 6 && (
            <Add
              title="Add parameter"
              click={() => set({ ...input, ranges: [...ranges, range(available)] })}
            />
          )}
        </>
      ) : (
        <>
          <p>
            Use comma-separated values. Linked parts share a size or offset. Resizing a STEP solid also
            changes its holes. Leave variables empty to check the original only.
          </p>
          {variables.map((v, i) => {
            const change = (patch: Partial<typeof v>) =>
              update({ variables: replace(variables, i, { ...v, ...patch }) });
            return (
              <section className={card} key={i}>
                <Drop
                  title={"V" + (i + 1) + " · " + (v.kind === "size" ? "Outer size" : "Translation")}
                  remove={() => update({ variables: replace(variables, i) })}
                />
                <div className={grid}>
                  <Numbers title="Part IDs" values={v.parts} edit={(parts) => change({ parts })} />
                  <Choice
                    title="Edit"
                    value={v.kind}
                    choices={[
                      ["size", "Size"],
                      ["offset", "Offset"],
                    ]}
                    edit={(kind) =>
                      change({
                        kind,
                        values:
                          kind === "offset"
                            ? [-1, 0, 1]
                            : newVariable(parts[v.parts[0] - 1] ?? part, v.axis).values,
                      })
                    }
                  />
                  <Choice
                    title="Axis"
                    value={v.axis}
                    choices={axes}
                    edit={(axis) =>
                      change({
                        axis,
                        values:
                          v.kind === "size"
                            ? newVariable(parts[v.parts[0] - 1] ?? part, axis).values
                            : v.values,
                      })
                    }
                  />
                </div>
                <div className="grid grid-cols-[2fr_1fr] gap-2">
                  <Numbers
                    title={v.kind === "size" ? "Sizes (mm)" : "Offsets (mm)"}
                    values={v.values}
                    edit={(values) => change({ values })}
                  />
                  {v.kind === "size" && (
                    <Choice
                      title="Anchor"
                      value={v.anchor ?? "center"}
                      choices={["min", "center", "max"]}
                      edit={(anchor) => change({ anchor })}
                    />
                  )}
                </div>
              </section>
            );
          })}
          {variables.length < 6 && (
            <Add
              title={"Add variable for part " + selected}
              click={() => update({ variables: [...variables, newVariable(part, next ?? "z")] })}
            />
          )}
        </>
      )}
      <h3 className="text-sm font-bold">Fit and clearances</h3>
      <div className={card}>
        {parts.length > 1 && (
          <Value
            title="Default gap between parts (mm)"
            value={rules.clearance}
            edit={(clearance) => update({ rules: { ...rules, clearance } })}
          />
        )}
        <label className="block">
          <input
            type="checkbox"
            checked={!!rules.envelope}
            onChange={(e) =>
              update({
                rules: {
                  ...rules,
                  envelope: e.target.checked
                    ? axes.map((_, j) =>
                        Math.ceil(
                          Math.max(...parts.map((p) => p.max[j])) - Math.min(...parts.map((p) => p.min[j])),
                        ),
                      )
                    : undefined,
                },
              })
            }
          />{" "}
          Limit the outer dimensions
        </label>
        {rules.envelope && (
          <Numbers
            title="Maximum X, Y, Z (mm)"
            values={rules.envelope}
            edit={(envelope) => update({ rules: { ...rules, envelope } })}
          />
        )}
        {rules.pairs.map((pair, i) => {
          const change = (patch: Partial<typeof pair>) =>
            update({ rules: { ...rules, pairs: replace(rules.pairs, i, { ...pair, ...patch }) } });
          return (
            <div className="border-t border-slate-200 pt-2" key={i}>
              <Drop
                title={"Pair " + (i + 1)}
                remove={() => update({ rules: { ...rules, pairs: replace(rules.pairs, i) } })}
              />
              <div className="grid grid-cols-4 gap-1">
                <Value title="Part A" value={pair.a} edit={(a) => change({ a })} />
                <Value title="Part B" value={pair.b} edit={(b) => change({ b })} />
                <Value title="Min mm" value={pair.min} edit={(min) => change({ min })} />
                <Value
                  title="Max mm"
                  optional
                  value={pair.max}
                  edit={(max) => change({ max: Number.isFinite(max) ? max : undefined })}
                />
              </div>
            </div>
          );
        })}
        {parts.length > 1 && (
          <>
            <Add
              title="Add pair rule"
              click={() =>
                update({
                  rules: {
                    ...rules,
                    pairs: [...rules.pairs, { a: selected, b: selected === 1 ? 2 : 1, min: 0 }],
                  },
                })
              }
            />
            <p>
              Pairs override the default gap. Set both limits to zero for required contact. Overlapping
              material always fails.
            </p>
          </>
        )}
      </div>
      <h3 className="text-sm font-bold">Fit a separate reference</h3>
      <div className={card}>
        <p>
          Slide a rigid gauge past the stationary design. The gauge stays out of mass, loads and exports. Only
          the sampled positions are checked.
        </p>
        {gauge ? (
          <>
            <Drop title={"Gauge · " + gaugeName} remove={() => loadGauge()} />
            <Numbers
              title="Start offset X, Y, Z (mm)"
              values={gauge.start}
              edit={(start) => update({ gauge: { ...gauge, start } })}
            />
            <Numbers
              title="Insertion travel X, Y, Z (mm)"
              values={gauge.travel}
              edit={(travel) => update({ gauge: { ...gauge, travel } })}
            />
            <div className="grid grid-cols-2 gap-2">
              <Value
                title="Gauge clearance (mm)"
                value={gauge.clearance}
                edit={(clearance) => update({ gauge: { ...gauge, clearance } })}
              />
              <Value
                title="Gauge samples (1–21)"
                value={gauge.samples}
                edit={(samples) => update({ gauge: { ...gauge, samples } })}
              />
            </div>
          </>
        ) : (
          <label className={label}>
            Reference STEP in world coordinates
            <input
              className="mt-2 block w-full min-w-0"
              type="file"
              aria-label="Gauge STEP"
              accept=".stp,.step"
              onChange={(e) => {
                const file = e.target.files?.[0];
                e.target.value = "";
                if (file) loadGauge(file);
              }}
            />
          </label>
        )}
      </div>
      <h3 className="text-sm font-bold">Motion checks</h3>
      {motion.map((m, i) => {
        const change = (patch: Partial<typeof m>) =>
          update({ motion: replace(motion, i, { ...m, ...patch }) });
        return (
          <div key={i} className={card}>
            <Drop title={"Motion " + (i + 1)} remove={() => update({ motion: replace(motion, i) })} />
            <div className={grid}>
              <Numbers title="Moving IDs" values={m.parts} edit={(parts) => change({ parts })} />
              <Choice
                title="Motion"
                value={m.kind}
                choices={["rotate", "slide"]}
                edit={(kind) => change({ kind, pivot: kind === "rotate" ? [0, 0, 0] : undefined })}
              />
              <Choice title="World axis" value={m.axis} choices={axes} edit={(axis) => change({ axis })} />
              <Value
                title={m.kind === "slide" ? "Travel (mm)" : "Travel (°)"}
                value={m.travel}
                edit={(travel) => change({ travel })}
              />
              {i === 0 && (
                <Value
                  title="Poses (2–21)"
                  value={m.samples}
                  edit={(samples) => update({ motion: motion.map((move) => ({ ...move, samples })) })}
                />
              )}
            </div>
            {m.pivot && (
              <Numbers
                title="World pivot X, Y, Z (mm)"
                values={m.pivot}
                edit={(pivot) => change({ pivot })}
              />
            )}
          </div>
        );
      })}
      {motion.length < 8 && (
        <Add
          title="Add motion"
          click={() =>
            update({
              motion: [
                ...motion,
                { kind: "slide", axis: "x", parts: [selected], travel: 10, samples: motion[0]?.samples ?? 5 },
              ],
            })
          }
        />
      )}
      {motion.length > 0 && (
        <p>
          All motions run together in order. Only the sampled poses are checked. Intermediate collisions may
          be missed.
        </p>
      )}
      <h3 className="text-sm font-bold">Stability under gravity</h3>
      <div className={card}>
        <label className="block">
          <input
            type="checkbox"
            checked={!!stability}
            onChange={(e) => update({ stability: e.target.checked ? { margin: 0, loads: [] } : undefined })}
          />{" "}
          Check tipping at rest
        </label>
        {stability && (
          <>
            <p>
              One rigid assembly on horizontal feet at minimum Z. The center of mass must project inside the
              support polygon. Attached masses stay fixed in world coordinates and do not apply FEM forces.
            </p>
            <Value
              title="Minimum tipping margin (mm)"
              value={stability.margin}
              edit={(margin) => update({ stability: { ...stability, margin } })}
            />
            {stability.loads.map((load, i) => {
              const put = (value?: typeof load) =>
                update({ stability: { ...stability, loads: replace(stability.loads, i, value) } });
              return (
                <div key={i} className="space-y-2 border-t border-slate-200 pt-2">
                  <Drop title={"Payload " + (i + 1)} remove={() => put()} />
                  <div className="grid grid-cols-[1fr_2fr] gap-2">
                    <Value title="Mass (g)" value={load.mass} edit={(mass) => put({ ...load, mass })} />
                    <Numbers
                      title="Position X, Y, Z (mm)"
                      values={load.point}
                      edit={(point) => put({ ...load, point })}
                    />
                  </div>
                </div>
              );
            })}
            {stability.loads.length < 32 && (
              <Add
                title="Add payload"
                click={() =>
                  update({
                    stability: { ...stability, loads: [...stability.loads, { mass: 1, point: [0, 0, 0] }] },
                  })
                }
              />
            )}
          </>
        )}
      </div>
      <h3 className="text-sm font-bold">Static load cases</h3>
      <p>
        Loads act at rest. Select flat outer faces. Multiple IDs in a case mean one perfectly bonded material.
        Enter your own limits before relying on a result.
      </p>
      {cases.map((c, i) => {
        const change = (patch: Partial<typeof c>) => update({ cases: replace(cases, i, { ...c, ...patch }) });
        return (
          <div className={card} key={i}>
            <Drop title={"Load " + (i + 1)} remove={() => update({ cases: replace(cases, i) })} />
            <div className={grid}>
              <Numbers title="Solid IDs" values={c.parts} edit={(parts) => change({ parts })} />
              <Choice
                title="Fixed face"
                value={c.fixed}
                choices={faces}
                edit={(fixed) => change({ fixed })}
              />
              <Choice
                title="Loaded face"
                value={c.loaded}
                choices={faces}
                edit={(loaded) => change({ loaded })}
              />
            </div>
            <Numbers title="Total force X, Y, Z (N)" values={c.force} edit={(force) => change({ force })} />
            <div className={grid}>
              <Value title="E (MPa)" value={c.young} edit={(young) => change({ young })} />
              <Value title="Poisson ratio" value={c.poisson} edit={(poisson) => change({ poisson })} />
              <Value title="Mesh (mm)" value={c.size} edit={(size) => change({ size })} />
              <Value title="Limit (MPa)" value={c.maxStress} edit={(maxStress) => change({ maxStress })} />
              <Value
                title="Travel limit (mm)"
                value={c.maxDeflection}
                edit={(maxDeflection) => change({ maxDeflection })}
              />
            </div>
          </div>
        );
      })}
      {cases.length < 4 && (
        <Add title="Add load case" click={() => update({ cases: [...cases, newLoad(part)] })} />
      )}
      <p>
        Part {selected} · {part.size.map(fmt).join(" × ")} mm
      </p>
    </div>
  );
}
