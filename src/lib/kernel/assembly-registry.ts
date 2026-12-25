// Lazy access to the four curated assembly definitions.
//
// `showcase-assemblies.ts` is ~50 KB of parameter definitions, build steps, BOM rows,
// physics scenes and FEA profiles. The prompt-first Home Screen needs none of it — it
// draws its cards from the metadata-only `showcase-cards.ts` — so the real definitions are
// fetched the first time an example is actually opened, and cached from then on.

import type { ShowcaseAssemblyDefinition, ShowcaseAssemblyId } from "./showcase-assemblies";

type Registry = Record<ShowcaseAssemblyId, ShowcaseAssemblyDefinition>;

let cache: Registry | null = null;
let inflight: Promise<Registry> | null = null;

/** Loads (once) and returns every curated assembly definition. */
export function loadShowcaseAssemblies(): Promise<Registry> {
  if (cache) return Promise.resolve(cache);
  if (!inflight) {
    inflight = import("./showcase-assemblies").then((mod) => {
      cache = mod.SHOWCASE_ASSEMBLIES;
      return cache;
    });
  }
  return inflight;
}

/**
 * Synchronous access for code that already runs inside the workbench chunk.
 *
 * Returns null until `loadShowcaseAssemblies()` has resolved at least once — which it
 * always has by the time any assembly is on screen.
 */
export function peekShowcaseAssemblies(): Registry | null {
  return cache;
}
