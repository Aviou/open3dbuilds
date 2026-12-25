// Curated consumer-FDM printer database used by Build it, the plate nesting worker and the
// 3MF exporter.
//
// Every `bed` triple is the vendor's own published usable build volume in millimetres,
// transcribed by hand. `exclude` holds slicer keep-out rectangles in bed coordinates with
// the front-left corner of the plate at the origin — on Bambu Lab's P1/X1 chassis the
// nozzle-wipe cutter parks in the front-left corner and the slicer refuses to place any
// object inside that pocket, so the plate preview and the nesting worker both have to
// honour it.

import { DEFAULT_PRINTER, DEFAULT_PRINTER_ID } from "./default-printer";

export interface PrinterSpec {
  /** Stable slug used in the store, the 3MF metadata and the bed selector. */
  id: string;
  brand: string;
  /** Model name without the brand, e.g. "X1 Carbon". */
  model: string;
  /** Usable build volume `[x, y, z]` in mm. */
  bed: [number, number, number];
  /**
   * Slicer exclusion rectangles `[x0, y0, x1, y1]` in mm, measured from the front-left
   * corner of the plate.
   */
  exclude?: Array<[number, number, number, number]>;
  nozzleDefault: number;
  slicer: string;
}

export const PRINTER_CATALOG: PrinterSpec[] = [
  // --- Bambu Lab -------------------------------------------------------------------------
  { id: "bambu-a1", brand: "Bambu Lab", model: "A1", bed: [256, 256, 256], nozzleDefault: 0.4, slicer: "Bambu Studio / OrcaSlicer" },
  { id: "bambu-a1-mini", brand: "Bambu Lab", model: "A1 mini", bed: [180, 180, 180], nozzleDefault: 0.4, slicer: "Bambu Studio / OrcaSlicer" },
  { id: "bambu-p1p", brand: "Bambu Lab", model: "P1P", bed: [256, 256, 250], exclude: [[0, 0, 18, 28]], nozzleDefault: 0.4, slicer: "Bambu Studio / OrcaSlicer" },
  { id: "bambu-p1s", brand: "Bambu Lab", model: "P1S", bed: [256, 256, 250], exclude: [[0, 0, 18, 28]], nozzleDefault: 0.4, slicer: "Bambu Studio / OrcaSlicer" },
  { id: "bambu-p2s", brand: "Bambu Lab", model: "P2S", bed: [256, 256, 256], nozzleDefault: 0.4, slicer: "Bambu Studio / OrcaSlicer" },
  { id: "bambu-x1c", brand: "Bambu Lab", model: "X1 Carbon", bed: [256, 256, 250], exclude: [[0, 0, 18, 28]], nozzleDefault: 0.4, slicer: "Bambu Studio / OrcaSlicer" },
  { id: "bambu-x1e", brand: "Bambu Lab", model: "X1E", bed: [256, 256, 250], exclude: [[0, 0, 18, 28]], nozzleDefault: 0.4, slicer: "Bambu Studio / OrcaSlicer" },
  { id: "bambu-h2s", brand: "Bambu Lab", model: "H2S", bed: [340, 320, 340], nozzleDefault: 0.4, slicer: "Bambu Studio / OrcaSlicer" },
  { id: "bambu-h2d", brand: "Bambu Lab", model: "H2D", bed: [300, 320, 320], nozzleDefault: 0.4, slicer: "Bambu Studio / OrcaSlicer" },

  // --- Prusa Research --------------------------------------------------------------------
  { id: "prusa-mk4s", brand: "Prusa", model: "MK4S", bed: [250, 210, 220], nozzleDefault: 0.4, slicer: "PrusaSlicer" },
  { id: "prusa-core-one", brand: "Prusa", model: "CORE One", bed: [250, 220, 270], nozzleDefault: 0.4, slicer: "PrusaSlicer" },
  { id: "prusa-mini-plus", brand: "Prusa", model: "MINI+", bed: [180, 180, 180], nozzleDefault: 0.4, slicer: "PrusaSlicer" },
  { id: "prusa-xl", brand: "Prusa", model: "XL", bed: [360, 360, 360], nozzleDefault: 0.4, slicer: "PrusaSlicer" },

  // --- Creality --------------------------------------------------------------------------
  { id: "creality-ender3-v3-se", brand: "Creality", model: "Ender-3 V3 SE", bed: [220, 220, 250], nozzleDefault: 0.4, slicer: "Creality Print / OrcaSlicer" },
  { id: "creality-ender3-v3-ke", brand: "Creality", model: "Ender-3 V3 KE", bed: [220, 220, 240], nozzleDefault: 0.4, slicer: "Creality Print / OrcaSlicer" },
  { id: "creality-k1", brand: "Creality", model: "K1", bed: [220, 220, 250], nozzleDefault: 0.4, slicer: "Creality Print / OrcaSlicer" },
  { id: "creality-k1c", brand: "Creality", model: "K1C", bed: [220, 220, 250], nozzleDefault: 0.4, slicer: "Creality Print / OrcaSlicer" },
  { id: "creality-k1-se", brand: "Creality", model: "K1 SE", bed: [220, 220, 250], nozzleDefault: 0.4, slicer: "Creality Print / OrcaSlicer" },
  { id: "creality-k1-max", brand: "Creality", model: "K1 Max", bed: [300, 300, 300], nozzleDefault: 0.4, slicer: "Creality Print / OrcaSlicer" },
  { id: "creality-k2-plus", brand: "Creality", model: "K2 Plus", bed: [350, 350, 350], nozzleDefault: 0.4, slicer: "Creality Print / OrcaSlicer" },

  // --- Elegoo ----------------------------------------------------------------------------
  { id: "elegoo-neptune-4-pro", brand: "Elegoo", model: "Neptune 4 Pro", bed: [225, 225, 265], nozzleDefault: 0.4, slicer: "Elegoo Cura / OrcaSlicer" },
  { id: "elegoo-centauri-carbon", brand: "Elegoo", model: "Centauri Carbon", bed: [256, 256, 256], nozzleDefault: 0.4, slicer: "Elegoo Slicer / OrcaSlicer" },

  // --- Anycubic --------------------------------------------------------------------------
  { id: "anycubic-kobra-3", brand: "Anycubic", model: "Kobra 3", bed: [250, 250, 260], nozzleDefault: 0.4, slicer: "Anycubic Slicer Next" },
  { id: "anycubic-kobra-s1", brand: "Anycubic", model: "Kobra S1", bed: [250, 250, 250], nozzleDefault: 0.4, slicer: "Anycubic Slicer Next" },

  // --- Flashforge ------------------------------------------------------------------------
  { id: "flashforge-ad5m", brand: "Flashforge", model: "Adventurer 5M", bed: [220, 220, 220], nozzleDefault: 0.4, slicer: "Orca-Flashforge" },
  { id: "flashforge-ad5m-pro", brand: "Flashforge", model: "Adventurer 5M Pro", bed: [220, 220, 220], nozzleDefault: 0.4, slicer: "Orca-Flashforge" },

  // --- Sovol -----------------------------------------------------------------------------
  { id: "sovol-sv08", brand: "Sovol", model: "SV08", bed: [350, 350, 345], nozzleDefault: 0.4, slicer: "OrcaSlicer (Klipper)" },

  // --- Qidi ------------------------------------------------------------------------------
  { id: "qidi-q1-pro", brand: "Qidi", model: "Q1 Pro", bed: [245, 245, 240], nozzleDefault: 0.4, slicer: "QIDI Studio / OrcaSlicer" },
];

/** Brand order used by the grouped selector; matches the catalog's own grouping. */
export const PRINTER_BRANDS: string[] = Array.from(new Set(PRINTER_CATALOG.map((p) => p.brand)));

export { DEFAULT_PRINTER_ID } from "./default-printer";

const BY_ID = new Map(PRINTER_CATALOG.map((p) => [p.id, p]));

export function getPrinter(id: string): PrinterSpec {
  return BY_ID.get(id) ?? BY_ID.get(DEFAULT_PRINTER_ID)!;
}

// The store boots from the inlined copy in `default-printer.ts` so this catalog stays out
// of the landing page's bundle. Catch any drift between the two in development.
if (process.env.NODE_ENV !== "production") {
  const real = BY_ID.get(DEFAULT_PRINTER_ID);
  const sameBed = real && real.bed.every((v, i) => v === DEFAULT_PRINTER.bed[i]);
  const sameExclude =
    JSON.stringify(real?.exclude ?? []) === JSON.stringify(DEFAULT_PRINTER.exclude);
  if (!real || !sameBed || !sameExclude || printerLabel(real) !== DEFAULT_PRINTER.label) {
    console.warn("[printers] default-printer.ts drifted from the catalog entry for " + DEFAULT_PRINTER_ID);
  }
}

export function printerLabel(p: PrinterSpec): string {
  return `${p.brand} ${p.model}`;
}

/** Case-insensitive substring match over brand, model and the combined label. */
export function searchPrinters(query: string): PrinterSpec[] {
  const q = query.trim().toLowerCase();
  if (!q) return PRINTER_CATALOG;
  return PRINTER_CATALOG.filter((p) => printerLabel(p).toLowerCase().includes(q));
}

/** Printers grouped by brand, preserving catalog order, after an optional search filter. */
export function groupedPrinters(query = ""): Array<{ brand: string; printers: PrinterSpec[] }> {
  const matched = searchPrinters(query);
  const groups: Array<{ brand: string; printers: PrinterSpec[] }> = [];
  for (const brand of PRINTER_BRANDS) {
    const printers = matched.filter((p) => p.brand === brand);
    if (printers.length > 0) groups.push({ brand, printers });
  }
  return groups;
}

/**
 * Converts a keep-out rectangle from bed coordinates (front-left origin) into the
 * centre-origin millimetre space the 3D plate preview and the nesting worker both use.
 */
export function keepOutToCentered(
  zone: [number, number, number, number],
  bed: [number, number, number],
): { cx: number; cy: number; w: number; d: number } {
  const [x0, y0, x1, y1] = zone;
  return {
    cx: (x0 + x1) * 0.5 - bed[0] * 0.5,
    cy: (y0 + y1) * 0.5 - bed[1] * 0.5,
    w: Math.abs(x1 - x0),
    d: Math.abs(y1 - y0),
  };
}
