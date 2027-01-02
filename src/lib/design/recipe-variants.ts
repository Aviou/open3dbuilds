import { expandCustomSpec, groupAdditivePrimitives } from "@/lib/kernel/custom-grouping";
import { CadKernelSupervisor } from "@/lib/kernel/supervisor";
import { useWorkbenchStore, type WorkbenchState } from "@/stores/useWorkbenchStore";
import type { CustomAssemblySpec, KernelBuildResponse, ParamDef } from "@/workers/protocol";

export type RecipeRange = { key: string; values: number[] };
type Values = Record<string, number>;
type Variant = { bytes: Uint8Array; values: Values };
const MiB = 1024 ** 2;
const maxVariants = 24;

function active(s: WorkbenchState) {
  return (
    s.activeView === "workbench" &&
    s.assemblyId === "custom" &&
    s.customSpec &&
    !s.importedModel &&
    !s.isBuilding &&
    !s.chatBusy &&
    !s.comparingVersion &&
    !Object.values(s.suppressedFeatures).some(Boolean) &&
    !s.diagnostics.some((d) => d.severity === "error") &&
    !s.customSpec.joints?.some((j) => (s.customJointValues[j.id] ?? j.defaultVal) !== j.defaultVal)
  );
}

/** Live slider values are authoritative, including edits since the last saved version. */
export function recipeParameters(): ParamDef[] {
  const s = useWorkbenchStore.getState();
  if (!active(s)) return [];
  const controls = s.paramDefs.filter((d) => {
    const current = s.params[d.key];
    return (
      /^[A-Za-z_][A-Za-z0-9_]{0,63}$/.test(d.key) &&
      !Object.hasOwn(Object.prototype, d.key) &&
      [d.min, d.max, d.step, current].every(Number.isFinite) &&
      d.min < d.max &&
      d.step > 0 &&
      current >= d.min &&
      current <= d.max &&
      // The editor always adds a scale slider. Replicad scripts only use explicitly declared parameters.
      (!s.customSpec?.replicadCode || s.customSpec.params?.some((p) => p.key === d.key))
    );
  });
  return controls
    .filter((d) => s.paramDefs.filter((p) => p.key === d.key).length === 1)
    .map(({ key, label, unit, min, max, step }) => ({
      key,
      label,
      unit,
      min,
      max,
      step,
      value: s.params[key],
    }));
}

function combinations(ranges: RecipeRange[]): Values[] {
  const controls = new Map(recipeParameters().map((p) => [p.key, p]));
  if (ranges.length > 6) throw Error("Choose up to six parameters.");
  const baseline: Values = {};
  let rows: Values[] = [{}];
  for (const { key, values } of ranges) {
    const d = controls.get(key);
    if (!d || Object.hasOwn(baseline, key)) throw Error("Choose distinct workbench parameters.");
    baseline[key] = d.value;
    if (!values.length) throw Error("Choose at least one value for " + d.label + ".");
    const levels = new Set<number>();
    for (const value of values) {
      const index = (value - d.min) / d.step;
      if (
        !Number.isFinite(value) ||
        value < d.min ||
        value > d.max ||
        !Number.isSafeInteger(Math.round(index)) ||
        (value !== d.value && Math.abs(index - Math.round(index)) > 1e-8) ||
        (d.unit === "count" && !Number.isInteger(value))
      )
        throw Error("Choose values on the " + d.label + " slider grid.");
      levels.add(value);
      if (rows.length * levels.size > maxVariants)
        throw Error("Limit the grid to 24 designs including the current one.");
    }
    rows = rows.flatMap((row) => Array.from(levels, (value) => ({ ...row, [key]: value })));
  }
  const unique = [baseline, ...rows.filter((row) => ranges.some(({ key }) => row[key] !== baseline[key]))];
  if (unique.length > maxVariants) throw Error("Limit the grid to 24 designs including the current one.");
  return unique;
}

function identity(spec: CustomAssemblySpec, params: Values, preview: KernelBuildResponse) {
  const { parts, instances, diagnostics } = preview;
  const problem = diagnostics.find((d) => d.severity !== "info");
  if (problem) throw Error(problem.message);
  if (
    !parts.length ||
    parts.length > 32 ||
    parts.length !== instances.length ||
    parts.some(
      (p, i) =>
        !p.isWatertight ||
        !Number.isFinite(p.volumeMm3) ||
        p.volumeMm3 <= 0 ||
        p.process === "reference" ||
        p.partId !== instances[i].partId ||
        !p.partId ||
        !p.name,
    )
  )
    throw Error("Use one closed solid per part and remove reference objects.");
  if (spec.replicadCode) {
    // Programmatic lists may branch, sort or silently regenerate positional IDs.
    if (parts.length !== 1 || parts[0].engineUsed !== "replicad")
      throw Error("Use a single body for scripted Replicad variants.");
    return JSON.stringify([parts[0].partId, parts[0].name]);
  }
  const groups = groupAdditivePrimitives(
    expandCustomSpec(spec, params).filter((p) => !p.operation || p.operation === "add"),
    params.scale ?? 1,
  );
  if (
    groups.length !== parts.length ||
    new Set(parts.map((p) => p.partId)).size !== parts.length ||
    new Set(parts.map((p) => p.name)).size !== parts.length ||
    groups.some((g, i) => g.groupId !== parts[i].partId || g.name !== parts[i].name)
  )
    throw Error("Each part needs a unique stable ID and name.");
  return JSON.stringify(groups.map((g) => [g.groupId, g.name, g.primitives.map((p) => p.id)]));
}

// Inspect the specific flat product sequence written by our analytic exporter.
// A product can contain a compound even when the exporter counted it as one part.
function verifyProducts(bytes: Uint8Array, names: string[]) {
  const text = new TextDecoder().decode(bytes);
  if (!text.startsWith("ISO-10303-21;") || !text.trimEnd().endsWith("END-ISO-10303-21;"))
    throw Error("Incomplete STEP export.");
  const products = text.split(/^#\d+\s*=\s*PRODUCT\s*\(/m).slice(1);
  if (
    products.length !== names.length ||
    products.some((product, i) => {
      const solids = product.match(/^#\d+\s*=\s*(?:MANIFOLD_SOLID_BREP|BREP_WITH_VOIDS)\s*\(/gm);
      const name = product.match(/^\s*'((?:[^']|'')*)'/)?.[1]?.replaceAll("''", "'");
      return solids?.length !== 1 || (names.length > 1 && name !== names[i]);
    })
  )
    throw Error("STEP body order, names or solid count changed. Use one solid per distinct part.");
}

function revision(s: WorkbenchState) {
  return JSON.stringify([
    s.activeProjectId,
    s.activeVersion,
    s.customSpec,
    s.params,
    s.paramDefs,
    s.suppressedFeatures,
    s.customJointValues,
  ]);
}

export async function generateRecipes(
  ranges: RecipeRange[],
  progress: (done: number, total: number) => void,
  signal: AbortSignal,
): Promise<{ variants: Variant[]; apply: (index: number) => void }> {
  signal.throwIfAborted();
  const start = useWorkbenchStore.getState();
  if (!active(start) || !start.customSpec)
    throw Error("Open a finished custom model, restore suppressed features and reset its pose.");
  const signature = revision(start);
  const assertCurrent = () => {
    signal.throwIfAborted();
    const now = useWorkbenchStore.getState();
    if (
      !active(now) ||
      start.customSpec !== now.customSpec ||
      start.params !== now.params ||
      revision(now) !== signature
    )
      throw Error("Workbench model changed. Regenerate the variants.");
  };
  const rows = combinations(ranges);
  const spec = structuredClone(start.customSpec);
  const kernel = new CadKernelSupervisor();
  const variants: Variant[] = [];
  let first: string | undefined;
  let size = 0;
  // The optimizer owns its worker. Cancellation never interrupts the editor's worker.
  async function run<T>(task: Promise<T>) {
    let stop: () => void;
    const aborted = new Promise<never>((_, reject) => {
      stop = () => reject(signal.reason);
    });
    signal.addEventListener("abort", stop!, { once: true });
    try {
      signal.throwIfAborted();
      return await Promise.race([task, aborted]);
    } finally {
      signal.removeEventListener("abort", stop!);
    }
  }
  try {
    progress(0, rows.length);
    for (const values of rows) {
      assertCurrent();
      const params = { ...start.params, ...values };
      const preview = await run(
        kernel.build({
          assemblyId: "custom",
          params,
          customSpec: spec,
          suppressedFeatures: {},
          quality: "standard",
        }),
      );
      assertCurrent();
      const current = identity(spec, params, preview);
      first ??= current;
      if (current !== first) throw Error("Part grouping or order changed. Reduce the parameter range.");
      const expectedVolumeMm3 = preview.parts.reduce((sum, p) => sum + p.volumeMm3, 0);
      const step = await run(kernel.exportAnalyticStep({ customSpec: spec, params, expectedVolumeMm3 }));
      assertCurrent();
      if (!step.ok || !step.bytes || step.warnings?.length || step.solidCount !== preview.parts.length)
        throw Error(step.error || step.warnings?.[0] || "Analytic export did not preserve the assembly.");
      size += step.bytes.length;
      if (step.bytes.length > 16 * MiB || size > 32 * MiB)
        throw Error("STEP limit is 16 MiB per design and 32 MiB for all variants.");
      verifyProducts(
        step.bytes,
        preview.parts.map((p) => p.name),
      );
      variants.push({ bytes: step.bytes, values: { ...values } });
      progress(variants.length, rows.length);
    }
    assertCurrent();
  } finally {
    kernel.dispose();
  }
  return {
    variants,
    apply(index: number) {
      assertCurrent();
      if (!Number.isInteger(index) || index < 0 || index >= rows.length)
        throw Error("Invalid variant index.");
      if (index === 0) return;
      const patch = rows[index];
      start.patchParams(patch);
      useWorkbenchStore.setState((s) => ({
        userEditedParams: {
          ...s.userEditedParams,
          ...Object.fromEntries(
            Object.keys(patch)
              .filter((k) => patch[k] !== start.params[k])
              .map((k) => [k, true]),
          ),
        },
      }));
    },
  };
}
