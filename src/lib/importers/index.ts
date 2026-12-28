// Import orchestrator: picks the right parser, finalises the geometry into real workbench
// parts, and measures each one into a Geometry Feature Digest.
//
// This module is only ever reached through `await import("@/lib/importers")`, so none of
// the parsers — and none of `fflate` or OpenCASCADE — reach any initial bundle.

import { buildFacesMetaFromMesh } from "@/lib/kernel/topo-naming";
import { computeBBox, processNormalsAndCrispEdges } from "@/lib/kernel/normals-and-edges";
import { MATERIAL_DENSITY_G_PER_MM3 } from "@/lib/kernel/showcase-assemblies";
import type { PackedPartMesh, PartInstance } from "@/workers/protocol";
import { computeFeatureDigest, type GeometryFeatureDigest } from "./feature-digest";
import {
  ImportError,
  formatFromFileName,
  type ImportFormat,
  type ImportedModel,
  type RawImportedMesh,
} from "./types";
import type { VectorImportOptions } from "./import-vector";

export { ImportError, formatFromFileName, IMPORT_ACCEPT } from "./types";
export type { ImportFormat, ImportedModel } from "./types";
export type { GeometryFeatureDigest } from "./feature-digest";
export { digestToMarkdown } from "./feature-digest";

/** Colours imported bodies get, cycled so a multi-body import stays readable. */
const IMPORT_COLORS = ["#6b8ab5", "#c4694b", "#6c7a52", "#8a7ca8", "#3e4652"];

function fnv1a32(str: string): string {
  let h = 0x811c9dc5;
  for (let i = 0; i < str.length; i++) {
    h = Math.imul(h ^ str.charCodeAt(i), 0x01000193) >>> 0;
  }
  return h.toString(16).padStart(8, "0");
}

function identityMatrix16(): Float32Array {
  return new Float32Array([1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1]);
}

/**
 * Turns one parsed triangle soup into a real workbench part.
 *
 * Goes through exactly the same normal-splitting, crisp-edge extraction, face tagging and
 * watertight test the CAD kernel uses for generated geometry, so an imported body behaves
 * identically in the viewport, in Build it and in every exporter.
 */
function finalizeImportedPart(
  raw: RawImportedMesh,
  partId: string,
): { part: PackedPartMesh; unitsNote: string } {
  if (raw.indices.length < 3) {
    throw new ImportError(`"${raw.name}" has no triangles.`);
  }

  const { faceOf, facesMeta } = buildFacesMetaFromMesh(partId, raw.positions, raw.indices);
  const processed = processNormalsAndCrispEdges(raw.positions, raw.indices, {
    creaseAngleDeg: 30,
    faceOf,
  });
  const bbox = computeBBox(processed.positions);
  const density = MATERIAL_DENSITY_G_PER_MM3.pla;

  return {
    unitsNote: raw.unitsNote,
    part: {
      partId,
      name: raw.name || partId,
      contentHash: fnv1a32(`${partId}|${processed.positions.length}|${processed.indices.length}|${bbox.join(",")}`),
      positions: processed.positions,
      normals: processed.normals,
      indices: processed.indices,
      faceOf: processed.faceOf,
      edgeLines: processed.edgeLines,
      facesMeta,
      bbox,
      volumeMm3: processed.volumeMm3,
      // Printed solid at a realistic 20% infill, the same effective-fill model the kernel uses.
      massGrams: Number((processed.volumeMm3 * density * (0.34 + 0.66 * 0.2)).toFixed(1)),
      isWatertight: processed.isWatertight,
      isMeshOnly: true,
      engineUsed: "manifold",
      // Imported geometry has no feature history: it was authored somewhere else, and
      // claiming otherwise would put fake operations in the timeline.
      features: [],
      printSettings: { walls: 3, infill: 20, layerHeightMm: 0.2, supports: false },
      process: "print",
    },
  };
}

export interface ImportOptions extends Partial<VectorImportOptions> {
  /** Separate analytic STEP bodies, already in assembly coordinates. */
  stepBodies?:File[];
  /** Vector thickness, used for both SVG extrusion and DXF extrusion. */
  thicknessMm?: number;
}

/** Everything one completed import hands back to the UI. */
export interface CompletedImport {
  model: ImportedModel;
  digests: GeometryFeatureDigest[];
}

async function parseFile(
  file: File,
  format: ImportFormat,
  opts: ImportOptions,
): Promise<{ meshes: RawImportedMesh[]; warnings: string[] }> {
  if (format === "stl") {
    const { importStl } = await import("./import-mesh");
    return { meshes: importStl(await file.arrayBuffer(), file.name), warnings: [] };
  }
  if (format === "obj") {
    const { importObj } = await import("./import-mesh");
    return { meshes: importObj(await file.text(), file.name), warnings: [] };
  }
  if (format === "3mf") {
    const { import3mf } = await import("./import-mesh");
    return { meshes: await import3mf(await file.arrayBuffer(), file.name), warnings: [] };
  }
  if (format === "step") {
    const { importStep } = await import("./import-step");
    if(opts.stepBodies?.length){
      const meshes:RawImportedMesh[]=[];
      for(const body of opts.stepBodies) meshes.push(...await importStep(await body.text(),body.name));
      return {meshes,warnings:[]};
    }
    return { meshes: await importStep(await file.text(), file.name), warnings: [] };
  }
  if (format === "svg") {
    const { importSvg } = await import("./import-vector");
    return importSvg(await file.text(), file.name, {
      widthMm: opts.widthMm ?? 80,
      extrudeThicknessMm: opts.thicknessMm ?? opts.extrudeThicknessMm ?? 3,
    });
  }
  const { importDxf } = await import("./import-vector");
  return importDxf(await file.text(), file.name, opts.thicknessMm ?? 3);
}

/**
 * Reads one file into a workbench-ready model plus its measured feature digest.
 *
 * Throws `ImportError` with a message meant for the user; anything else is a bug.
 */
export async function importFile(file: File, opts: ImportOptions = {}): Promise<CompletedImport> {
  const format = formatFromFileName(file.name);
  if (!format) {
    throw new ImportError(
      `open3dbuilds cannot read "${file.name}". Supported: STL, OBJ, 3MF, STEP/STP, SVG, DXF.`,
    );
  }

  const { meshes, warnings } = await parseFile(file, format, opts);
  if (meshes.length === 0) throw new ImportError(`No geometry found in "${file.name}".`);

  const slug = file.name.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "") || "imported";
  const parts: PackedPartMesh[] = [];
  const instances: PartInstance[] = [];
  const digests: GeometryFeatureDigest[] = [];

  meshes.forEach((raw, i) => {
    const partId = meshes.length === 1 ? `import-${slug}` : `import-${slug}-${i + 1}`;
    const { part, unitsNote } = finalizeImportedPart(raw, partId);
    parts.push(part);
    instances.push({
      bodyId: partId,
      partId,
      name: part.name,
      matrix16: identityMatrix16(),
      colorHex: IMPORT_COLORS[i % IMPORT_COLORS.length],
      material: "pla",
      materialLabel: "Imported geometry",
      explodeDir: [0, 0, 24 * (i + 1)],
    });
    digests.push(computeFeatureDigest(part, file.name, format, unitsNote));
  });

  // Whole-model bounding box, in assembly space (every instance is at the identity here).
  const overallBbox: [number, number, number, number, number, number] = [
    Math.min(...parts.map((p) => p.bbox[0])),
    Math.min(...parts.map((p) => p.bbox[1])),
    Math.min(...parts.map((p) => p.bbox[2])),
    Math.max(...parts.map((p) => p.bbox[3])),
    Math.max(...parts.map((p) => p.bbox[4])),
    Math.max(...parts.map((p) => p.bbox[5])),
  ];

  const nonWatertight = parts.filter((p) => !p.isWatertight);
  const allWarnings = [...warnings];
  if (nonWatertight.length > 0) {
    allWarnings.push(
      `${nonWatertight.length === 1 ? "This body is" : `${nonWatertight.length} bodies are`} not watertight — a slicer may need to repair it before printing.`,
    );
  }

  return {
    digests,
    model: {
      format,
      fileName: file.name,
      title: file.name.replace(/\.[^.]+$/, ""),
      parts,
      instances,
      overallBbox,
      totalMassGrams: Number(parts.reduce((acc, p) => acc + p.massGrams, 0).toFixed(1)),
      warnings: allWarnings,
    },
  };
}
