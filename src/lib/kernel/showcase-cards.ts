// Metadata-only cards for the four engineered examples on the prompt-first Home Screen.
//
// Deliberately separate from `showcase-assemblies.ts`: that module carries every parameter
// definition, build step, BOM row, physics scene and FEA profile for all four assemblies
// (~50 KB) and the Home Screen needs none of it to draw a card. The full definition is
// loaded by `WorkbenchShell` the moment an example is actually opened.

export type ShowcaseCardId = "phone-stand" | "desk-figurine" | "headphone-clamp" | "planetary-gear";

export interface ShowcaseCard {
  id: ShowcaseCardId;
  title: string;
  description: string;
  partCount: number;
  massGrams: number;
  /** Rendered WebGL2 preview served from `public/examples/`. */
  previewImage: string;
  tags: string[];
  accentHex: string;
}

/** Display order on the Home Screen. */
export const SHOWCASE_CARDS: ShowcaseCard[] = [
  {
    id: "phone-stand",
    title: "Adjustable Phone Stand",
    description: "Ratcheted 45 / 60 / 75 deg detents, hidden USB-C channel and press-fit hinge pins.",
    partCount: 6,
    massGrams: 212,
    previewImage: "/examples/phone-stand.webp",
    tags: ["Editor", "Try it", "Build it", "FEA"],
    accentHex: "#c4694b",
  },
  {
    id: "desk-figurine",
    title: "Sculpted Lion Figurine",
    description: "Sculpted organic mane, espresso face details and articulated mirrored arms.",
    partCount: 9,
    massGrams: 211,
    previewImage: "/examples/desk-figurine.webp",
    tags: ["Editor", "Try it", "Build it", "FEA"],
    accentHex: "#e3a04b",
  },
  {
    id: "headphone-clamp",
    title: "Under-Desk Headphone Hook",
    description:
      "Knurled M14 thumbscrew on a real helical thread, 0.35 mm running fits and a ribbed headband cradle.",
    partCount: 5,
    massGrams: 68,
    previewImage: "/examples/headphone-clamp.webp",
    tags: ["Editor", "Try it", "Build it", "FEA"],
    accentHex: "#c4694b",
  },
  {
    id: "planetary-gear",
    title: "Planetary Gear Fidget Bearing",
    description: "True involute flanks, 0.35 mm backlash and live counter-rotating planetary kinematics.",
    partCount: 7,
    massGrams: 26,
    previewImage: "/examples/planetary-gear.webp",
    tags: ["Editor", "Try it", "Build it", "FEA"],
    accentHex: "#3e4652",
  },
];
