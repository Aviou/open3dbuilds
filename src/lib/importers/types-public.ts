// Type-only re-export of the importer contracts.
//
// The store needs `ImportedModel` and `GeometryFeatureDigest` in its state shape. Importing
// them from `./types` directly would be fine for types, but routing through this file keeps
// it obvious at a glance that the store must never pull a parser into its bundle.

export type { ImportFormat, ImportedModel } from "./types";
export type { GeometryFeatureDigest, DominantFace } from "./feature-digest";
