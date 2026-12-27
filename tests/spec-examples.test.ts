import { strict as assert } from "node:assert";
import { describe, it } from "node:test";
import { buildCustomAssembly, type ManifoldApi } from "@/lib/kernel/dsl-runtime";
import type { CustomAssemblySpec, CustomPrimitiveSpec } from "@/workers/protocol";
import { loadSpecExample, SPEC_EXAMPLE_CARDS } from "@/lib/kernel/spec-examples";
import { GALLERY_CARDS } from "@/lib/kernel/gallery-cards";
import { SHOWCASE_CARDS } from "@/lib/kernel/showcase-cards";

let cachedManifold: ManifoldApi | null = null;
async function getManifold(): Promise<ManifoldApi> {
  if (cachedManifold) return cachedManifold;
  const mod = await import("manifold-3d");
  const wasm = await (mod as unknown as {
    default: () => Promise<ManifoldApi & { setup?: () => void }>;
  }).default();
  if (typeof wasm.setup === "function") wasm.setup();
  cachedManifold = wasm;
  return wasm;
}

function paramsAt(spec: CustomAssemblySpec, pick: "value" | "min" | "max"): Record<string, number> {
  const out: Record<string, number> = { scale: 1 };
  for (const d of spec.params ?? []) out[d.key] = d[pick];
  return out;
}

/**
 * `revolve_profile` and `extrude_polygon` build from `profile2d` and ignore `size`, so a
 * slider wired only into their `sizeExpr` would move nothing. Everything else honours it.
 */
const SIZE_EXPR_IS_INERT = new Set(["revolve_profile", "extrude_polygon"]);

function liveExpressions(prim: CustomPrimitiveSpec): string[] {
  const exprs: string[] = [...(prim.positionExpr ?? [])];
  if (!SIZE_EXPR_IS_INERT.has(prim.kind)) exprs.push(...(prim.sizeExpr ?? []));
  return exprs;
}

describe("gallery spec examples", () => {
  it("lists every spec card in the home gallery exactly once", () => {
    assert.equal(GALLERY_CARDS.length, SHOWCASE_CARDS.length + SPEC_EXAMPLE_CARDS.length);
    const ids = GALLERY_CARDS.map((c) => c.id);
    assert.equal(new Set(ids).size, ids.length, "duplicate gallery card id");
    for (const card of SPEC_EXAMPLE_CARDS) {
      const entry = GALLERY_CARDS.find((c) => c.id === card.id);
      assert.ok(entry, `${card.id} missing from GALLERY_CARDS`);
      assert.equal(entry.kind, "spec");
      // Spec-backed examples run through `setCustomAssembly`, which has no FEA profile.
      assert.ok(!card.tags.includes("FEA"), `${card.id} must not advertise the Stress Test tab`);
    }
  });

  for (const card of SPEC_EXAMPLE_CARDS) {
    describe(card.id, () => {
      it("builds watertight with no kernel diagnostics", async () => {
        const mApi = await getManifold();
        const spec = await loadSpecExample(card.id);
        assert.equal(spec.id, card.id);
        assert.equal(spec.title, card.title);

        const built = buildCustomAssembly(spec, paramsAt(spec, "value"), {}, "standard", mApi);
        assert.deepEqual(built.diagnostics, [], `${card.id} produced kernel diagnostics`);
        assert.equal(built.parts.length, card.partCount, "card partCount drifted from the build");

        for (const part of built.parts) {
          assert.ok(part.isWatertight, `${part.partId} is not watertight`);
          assert.ok(part.indices.length > 0, `${part.partId} is empty`);
          for (const check of part.checks ?? []) {
            assert.ok(check.ok, `${part.partId} fails engineering check "${check.id}" (${check.value}${check.unit})`);
          }
        }

        const printedMass = built.parts
          .filter((p) => (p.process ?? "print") === "print")
          .reduce((sum, p) => sum + (p.massGrams ?? 0), 0);
        assert.ok(
          Math.abs(printedMass - card.massGrams) <= 3,
          `card says ~${card.massGrams} g of filament, build says ${printedMass.toFixed(1)} g`,
        );
      });

      it("keeps every slider live and the solid watertight at both ends of its range", async () => {
        const mApi = await getManifold();
        const spec = await loadSpecExample(card.id);

        const exprs = spec.primitives.flatMap(liveExpressions).join(" ");
        for (const def of spec.params ?? []) {
          if (def.key === "scale") continue;
          assert.ok(
            new RegExp(`\\b${def.key}\\b`).test(exprs),
            `slider "${def.key}" is never read by a sizeExpr/positionExpr that the kernel honours`,
          );
          assert.ok(def.min < def.value && def.value < def.max, `slider "${def.key}" sits on its own limit`);
        }

        for (const end of ["min", "max"] as const) {
          const built = buildCustomAssembly(spec, paramsAt(spec, end), {}, "draft", mApi);
          assert.equal(built.parts.length, card.partCount, `part lost at slider ${end}`);
          for (const part of built.parts) {
            assert.ok(part.isWatertight, `${part.partId} is not watertight at slider ${end}`);
          }
        }
      });
    });
  }

  it("declares hinge joints against parts that exist", async () => {
    const mApi = await getManifold();
    const spec = await loadSpecExample("jointed-desk-lamp");
    assert.ok(spec.joints && spec.joints.length === 3);
    const built = buildCustomAssembly(spec, paramsAt(spec, "value"), {}, "draft", mApi);
    const partIds = new Set(built.parts.map((p) => p.partId));
    for (const joint of spec.joints) {
      assert.ok(partIds.has(joint.partId), `joint "${joint.id}" moves unknown part "${joint.partId}"`);
      assert.ok(
        !joint.parentPartId || partIds.has(joint.parentPartId),
        `joint "${joint.id}" hangs off unknown parent "${joint.parentPartId}"`,
      );
      assert.ok(joint.minVal <= joint.defaultVal && joint.defaultVal <= joint.maxVal);
    }
  });
});
