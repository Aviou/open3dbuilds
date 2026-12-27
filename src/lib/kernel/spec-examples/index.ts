// Gallery examples that are *specs*, not kernel code.
//
// The original four examples in `showcase-assemblies.ts` are hand-written Manifold
// programs. These ones are plain `CustomAssemblySpec` documents — the exact payload the
// agent bridge in `packages/agent-skill` pushes into a live workbench — so they exercise
// the same path a user's own AI-authored model takes, and a regression in the DSL breaks
// the gallery loudly instead of quietly.
//
// Only the metadata below is imported by the Home Screen. Each spec itself is behind a
// dynamic import, so the landing page ships none of the geometry.

import type { CustomAssemblySpec } from "@/workers/protocol";

export type SpecExampleId = "marble-tower" | "palace-lantern" | "jointed-desk-lamp";

export interface SpecExampleCard {
  id: SpecExampleId;
  title: string;
  description: string;
  /** Bodies in the build, printed and bought together — matches what the parts tree shows. */
  partCount: number;
  /** Printed mass only; the bought hardware is listed separately in the BOM. */
  massGrams: number;
  previewImage: string;
  tags: string[];
  accentHex: string;
}

/** Display order on the Home Screen, after the four kernel-authored examples. */
export const SPEC_EXAMPLE_CARDS: SpecExampleCard[] = [
  {
    id: "marble-tower",
    title: "Helix Marble Run Tower",
    description:
      "330 mm of spiral chute from one 36-step polar repeat — two identical stackable modules, a hopper and a catch bowl.",
    partCount: 5,
    massGrams: 382,
    previewImage: "/examples/marble-tower.webp",
    tags: ["Editor", "Try it", "Build it"],
    accentHex: "#c4694b",
  },
  {
    id: "palace-lantern",
    title: "Hex Palace Lantern",
    description:
      "Revolved pagoda canopy, a 30-slat diffuser cage and a finial that screws into a printed M12 thread.",
    partCount: 6,
    massGrams: 253,
    previewImage: "/examples/palace-lantern.webp",
    tags: ["Editor", "Try it", "Build it"],
    accentHex: "#9c3f36",
  },
  {
    id: "jointed-desk-lamp",
    title: "Articulated Desk Lamp",
    description:
      "Three declared hinges turn shoulder, elbow and shade tilt into live sliders on a 170 mm reach arm.",
    partCount: 9,
    massGrams: 251,
    previewImage: "/examples/jointed-desk-lamp.webp",
    tags: ["Editor", "Try it", "Build it", "Joints"],
    accentHex: "#b5733f",
  },
];

const SPEC_LOADERS: Record<SpecExampleId, () => Promise<{ default: CustomAssemblySpec }>> = {
  "marble-tower": () => import("./marble-tower"),
  "palace-lantern": () => import("./palace-lantern"),
  "jointed-desk-lamp": () => import("./jointed-desk-lamp"),
};

const cache = new Map<SpecExampleId, CustomAssemblySpec>();

/** Fetches (once) and returns one gallery spec. */
export async function loadSpecExample(id: SpecExampleId): Promise<CustomAssemblySpec> {
  const hit = cache.get(id);
  if (hit) return hit;
  const mod = await SPEC_LOADERS[id]();
  cache.set(id, mod.default);
  return mod.default;
}

export function isSpecExampleId(value: string): value is SpecExampleId {
  return value in SPEC_LOADERS;
}
