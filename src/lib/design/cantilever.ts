import type { CustomAssemblySpec } from "@/workers/protocol";

export const sample = {
  schema: "open3d/cantilever@1" as const,
  length: 80,
  width: 24,
  thickness: 6,
  minThickness: 4,
  maxThickness: 24,
  step: 1,
  force: 147.1,
  young: 2400,
  poisson: 0.33,
  density: 1.24,
  maxStress: 20,
  maxDeflection: 2,
};
export type Design = typeof sample;
export type Numeric = Exclude<keyof Design, "schema">;
export const fields: Record<Numeric, [string, number, number]> = {
  length: ["Length (mm)", 20, 300],
  width: ["Width (mm)", 5, 100],
  thickness: ["Initial thickness (mm)", 2, 80],
  minThickness: ["Minimum (mm)", 2, 80],
  maxThickness: ["Maximum (mm)", 2, 80],
  step: ["Increment (mm)", 0.1, 10],
  force: ["End load (N)", 0.1, 10000],
  young: ["Young’s modulus (MPa)", 100, 300000],
  poisson: ["Poisson ratio", 0, 0.48],
  density: ["Density (g/cm³)", 0.1, 25],
  maxStress: ["Stress limit (MPa)", 0.01, 2000],
  maxDeflection: ["Displacement limit (mm)", 0.001, 100],
};
export type Check = { size: number; elements: number; peak: number; displacement: number; passed: boolean };
export type Row = {
  thickness: number;
  mass: number;
  stress: number;
  deflection: number;
  analyticalPass: boolean;
  checks: Check[];
};
export type Report = {
  status: "passed" | "infeasible" | "budget" | "inconclusive";
  reason: string;
  input: Design;
  baseline: Row;
  suggestion: Row | null;
  candidates: Row[];
  selected: Row | null;
  limits: string[];
};
export function onGrid(d: Design, t: number) {
  const n = (t - d.minThickness) / d.step;
  return (
    Number.isFinite(t) && t >= d.minThickness && t <= d.maxThickness && Math.abs(n - Math.round(n)) <= 1e-8
  );
}
export function readDesign(value: unknown): Design {
  const d = value as Design;
  if (!d || d.schema !== sample.schema || Object.keys(d).some((k) => !Object.hasOwn(sample, k)))
    throw Error("Expected an open3d/cantilever@1 document.");
  for (const key of Object.keys(fields) as Numeric[]) {
    const [label, min, max] = fields[key];
    if (!Number.isFinite(d[key]) || d[key] < min || d[key] > max)
      throw Error(label + " must be between " + min + " and " + max + ".");
  }
  if (
    !onGrid(d, d.thickness) ||
    !onGrid(d, d.maxThickness) ||
    Math.round((d.maxThickness - d.minThickness) / d.step) > 200
  )
    throw Error("Align initial and maximum thickness to minimum + whole increments. Use at most 201 sizes.");
  return d;
}

export function asAssembly(d: Design): CustomAssemblySpec {
  readDesign(d);
  return {
    id: "cantilever-v1",
    title: "Cantilever · " + d.length + " mm",
    cantilever: d,
    description:
      "Centered beam, fixed at −X. Recheck after any edit. Load at +X is " + d.force + " N downward.",
    params: (["length", "width", "thickness"] as const).map((key) => ({
      key,
      label: fields[key][0].split(" (")[0],
      unit: "mm",
      value: d[key],
      partId: "beam",
      min: key === "thickness" ? d.minThickness : fields[key][1],
      max: key === "thickness" ? d.maxThickness : fields[key][2],
      step: key === "thickness" ? d.step : 0.1,
    })),
    primitives: [
      {
        id: "beam",
        name: "Cantilever",
        kind: "box",
        position: [0, 0, 0],
        size: [d.length, d.width, d.thickness],
        sizeExpr: ["length", "width", "thickness"],
        colorHex: "#147e81",
      },
    ],
  };
}

// Round trip only an unmodified recipe. An arbitrary custom assembly has no valid load mapping.
export function fromAssembly(spec: CustomAssemblySpec | null, params: Record<string, number>) {
  if (!spec?.cantilever || spec.replicadCode || spec.id !== "cantilever-v1") return;
  try {
    const expected = asAssembly(spec.cantilever);
    if (JSON.stringify(expected.primitives) !== JSON.stringify(spec.primitives) || (params.scale ?? 1) !== 1)
      return;
    return readDesign({
      ...spec.cantilever,
      length: params.length,
      width: params.width,
      thickness: params.thickness,
    });
  } catch {
    return;
  }
}

export function parseProposal(d: Design, answer: string) {
  const raw = answer
    .trim()
    .replace(/^\x60{3}(?:json)?\s*/i, "")
    .replace(/\s*\x60{3}$/, "");
  if (answer.length > 1024 || !/^\{\s*"thickness"\s*:\s*\d+(?:\.\d+)?(?:[eE][+-]?\d+)?\s*\}$/.test(raw))
    throw Error("Expected one numeric thickness.");
  const json = JSON.parse(raw);
  if (!json || Object.keys(json).length !== 1 || !onGrid(d, json.thickness))
    throw Error("No valid thickness suggestion.");
  return json.thickness as number;
}
