import type { RecipeRange } from "./recipe-variants";

export type Part = { id: number; min: number[]; max: number[]; size: number[]; volume: number };
export type Inspection = {
  parts: Part[];
  preview: { xyz: number[]; indices: number[] }[] | null;
  preset?: Study;
  distances?: { a: number; b: number; gap: number; overlap: number }[];
};
export type Axis = "x" | "y" | "z";
export type Motion = {
  kind: "slide" | "rotate";
  axis: Axis;
  parts: number[];
  travel: number;
  samples: number;
  pivot?: number[];
};
export type Variable = {
  kind: "size" | "offset";
  axis: Axis;
  parts: number[];
  values: number[];
  anchor?: "min" | "center" | "max";
};
export type LoadCase = {
  parts: number[];
  fixed: string;
  loaded: string;
  force: number[];
  young: number;
  poisson: number;
  size: number;
  maxStress: number;
  maxDeflection: number;
};
export type Pair = { a: number; b: number; min: number; max?: number };
export type Gauge = { clearance: number; start: number[]; travel: number[]; samples: number };
export type Study = {
  gauge?: Gauge;
  schema: "open3d/design-search@1";
  objective: "mass" | "compact" | "change";
  density: number;
  densities?: number[];
  stability?: { margin: number; loads: { mass: number; point: number[] }[] };
  rules: { clearance: number; pairs: Pair[]; envelope?: number[] };
  variables: Variable[];
  motion?: Motion[];
  cases: LoadCase[];
};
export type Input = { study: Study; ranges: RecipeRange[] };
export type Row = {
  gauge?: { passed: boolean; part: number; gauge: number; sample: number; gap: number; overlap: number };
  index: number;
  values?: Record<string, number>;
  issues: string[];
  status: "verified" | "geometry" | "rejected" | "error" | "budget";
  mass?: number;
  compact?: number;
  size?: number[];
  change?: number;
  poses?: { sample: number; passed: boolean; size: number[]; gap: number | null }[];
  stability?: { passed: boolean; margin: number; center: number[]; massGrams: number; hull: number[][] };
  fem?: {
    passed: boolean;
    cases: {
      parts: number[];
      checks: { size: number; elements: number; peak: number; displacement: number; passed: boolean }[];
    }[];
  };
};
export type SearchReport = {
  status: "minimum" | "verified" | "budget" | "inconclusive" | "infeasible";
  baseline: Row;
  selected: Row | null;
  rows: Row[];
  limits: string[];
  trials: number;
};
export const initialStudy = (): Study => ({
  schema: "open3d/design-search@1",
  objective: "mass",
  density: 1.24,
  rules: { clearance: 0, pairs: [] },
  variables: [],
  cases: [],
});
export const fmt = (n: number | undefined) =>
  n === undefined || !Number.isFinite(n) ? "—" : String(+n.toPrecision(6));
export const levels = (v: number, step: number, min: number, max: number) =>
  Array.from(
    new Set([-1, 0, 1].map((k) => +(v + k * step).toPrecision(12)).filter((x) => x >= min && x <= max)),
  );
export const newVariable = (part: Part, axis: Axis = "z"): Variable => {
  const size = part.size["xyz".indexOf(axis)];
  return {
    kind: "size",
    axis,
    parts: [part.id],
    anchor: "center",
    values: levels(+size.toPrecision(7), +Math.max(size / 10, 0.01).toPrecision(4), 0.01, 10000),
  };
};
export const newLoad = (part: Part): LoadCase => ({
  parts: [part.id],
  fixed: "-x",
  loaded: "+x",
  force: [0, 0, -10],
  young: 2400,
  poisson: 0.33,
  size: Math.min(100, Math.max(0.2, +Math.cbrt(part.volume / 250).toPrecision(2))),
  maxStress: 20,
  maxDeflection: 1,
});
export function combinationCount({ study, ranges }: Input) {
  return [...study.variables, ...ranges].reduce((n, r) => n * r.values.length, 1);
}
export function checkNumbers(input: Input) {
  JSON.stringify(input, (_key, v) => {
    if (typeof v === "number" && !Number.isFinite(v))
      throw Error("Check incomplete fields and comma-separated lists.");
    return v;
  });
  if (combinationCount(input) > 256) throw Error("Reduce the search to at most 256 STEP combinations.");
}
