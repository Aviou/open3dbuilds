// Shared contracts for the direct CAD / vector importers.
//
// Every importer in this folder is loaded on demand (`await import(...)`) the moment the
// user actually drops a file, so none of the parsing code — nor `fflate`, nor the
// OpenCASCADE WASM build — is part of any initial bundle.

import type { PackedPartMesh, PartInstance } from "@/workers/protocol";

/** Supported input formats. */
export type ImportFormat = "stl" | "obj" | "3mf" | "step" | "svg" | "dxf";

/** Hard ceiling on decompressed 3MF payloads, guarding against a zip bomb. */
export const MAX_UNCOMPRESSED_BYTES = 100 * 1024 * 1024;

/** One parsed triangle soup, already normalised to millimetres. */
export interface RawImportedMesh {
  /** Display name for this body. */
  name: string;
  positions: Float32Array;
  indices: Uint32Array;
  /** What the source file said its units were, for the digest's `unitsNote`. */
  unitsNote: string;
}

/** Anything an importer can produce: one or more bodies plus provenance. */
export interface ImportResult {
  format: ImportFormat;
  fileName: string;
  meshes: RawImportedMesh[];
  /** Non-fatal notes worth showing the user (units guessed, entities skipped, …). */
  warnings: string[];
}

/** A finished import, ready to drop straight into the workbench viewport. */
export interface ImportedModel {
  format: ImportFormat;
  fileName: string;
  title: string;
  parts: PackedPartMesh[];
  instances: PartInstance[];
  overallBbox: [number, number, number, number, number, number];
  totalMassGrams: number;
  warnings: string[];
}

export class ImportError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "ImportError";
  }
}

/** Resolves a file name to a format, or null when the extension is not one we parse. */
export function formatFromFileName(fileName: string): ImportFormat | null {
  const ext = fileName.toLowerCase().split(".").pop() ?? "";
  if (ext === "stl") return "stl";
  if (ext === "obj") return "obj";
  if (ext === "3mf") return "3mf";
  if (ext === "step" || ext === "stp") return "step";
  if (ext === "svg") return "svg";
  if (ext === "dxf") return "dxf";
  return null;
}

/** The `accept` attribute for every importer entry point. */
export const IMPORT_ACCEPT = ".stl,.obj,.3mf,.step,.stp,.svg,.dxf";
