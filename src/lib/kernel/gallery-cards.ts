// One list for the Home Screen gallery, over two kinds of example.
//
// `showcase` cards are backed by hand-written Manifold programs in `showcase-assemblies.ts`
// and carry a stress-test profile, so they offer the FEA tab. `spec` cards are backed by a
// declarative `CustomAssemblySpec` in `spec-examples/` and run through the same kernel path
// as an AI-authored model, which has no FEA profile to stand on.
//
// Both card types are metadata only: neither the assembly definitions nor the specs are
// imported here, so the landing page still ships no geometry.

import { SHOWCASE_CARDS, type ShowcaseCardId } from "./showcase-cards";
import { SPEC_EXAMPLE_CARDS, type SpecExampleId } from "./spec-examples";

export type GalleryCard =
  | {
      kind: "showcase";
      id: ShowcaseCardId;
      title: string;
      description: string;
      partCount: number;
      massGrams: number;
      previewImage: string;
      tags: string[];
      accentHex: string;
    }
  | {
      kind: "spec";
      id: SpecExampleId;
      title: string;
      description: string;
      partCount: number;
      massGrams: number;
      previewImage: string;
      tags: string[];
      accentHex: string;
    };

export const GALLERY_CARDS: GalleryCard[] = [
  ...SHOWCASE_CARDS.map((c): GalleryCard => ({ kind: "showcase", ...c })),
  ...SPEC_EXAMPLE_CARDS.map((c): GalleryCard => ({ kind: "spec", ...c })),
];
