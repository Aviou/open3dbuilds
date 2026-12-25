// STEP / STP import.
//
// Parsing a real B-Rep needs the whole OpenCASCADE WASM build, so it happens in the CAD
// kernel worker via `replicad-opencascadejs` and never on the main thread. This module is
// just the client side of that message — the worker pays for OCCT the first time a STEP
// file is actually opened, and never otherwise.

import { getCadKernelSupervisor } from "@/lib/kernel/supervisor";
import { ImportError, type RawImportedMesh } from "./types";

/** Hard ceiling on STEP source size, in bytes. */
const MAX_STEP_BYTES = 80 * 1024 * 1024;

export async function importStep(text: string, fileName: string): Promise<RawImportedMesh[]> {
  if (text.length > MAX_STEP_BYTES) {
    throw new ImportError(
      `This STEP file is ${(text.length / 1024 / 1024).toFixed(0)} MB, over the ${MAX_STEP_BYTES / 1024 / 1024} MB limit.`,
    );
  }

  const res = await getCadKernelSupervisor().importStep({ fileName, source: text, toleranceMm: 0.05 });
  if (!res.ok || res.meshes.length === 0) {
    throw new ImportError(res.error ?? "OpenCASCADE returned no geometry for this STEP file.");
  }

  return res.meshes.map((m) => ({
    name: m.name,
    positions: m.positions,
    indices: m.indices,
    unitsNote: "STEP geometry read in its own declared units (millimetres)",
  }));
}
