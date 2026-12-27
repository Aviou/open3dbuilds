// Curated Real-World FDM Filament Catalog (SpoolmanDB-aligned, MIT-compatible).
// Gives users authentic brand swatches, densities (g/cm³), finishes, and print temps
// baked directly into viewport materials and exported 3MF `<basematerials>`.

import type { MaterialKind } from "@/workers/protocol";

export interface FilamentPreset {
  id: string;
  brand: string;
  name: string;
  material: MaterialKind;
  materialTag: "PLA" | "Matte PLA" | "Silk PLA" | "PETG" | "ABS" | "ASA" | "TPU 95A" | "Wood PLA";
  colorHex: string;
  finish: "standard" | "matte" | "silk" | "translucent";
  densityGcm3: number;
  nozzleTempC: number;
  bedTempC: number;
}

export const FILAMENT_CATALOG: FilamentPreset[] = [
  // Bambu Lab
  { id: "bambu-matte-charcoal", brand: "Bambu Lab", name: "PLA Matte Charcoal", material: "matte", materialTag: "Matte PLA", colorHex: "#2d3035", finish: "matte", densityGcm3: 1.31, nozzleTempC: 220, bedTempC: 55 },
  { id: "bambu-matte-ivory", brand: "Bambu Lab", name: "PLA Matte Ivory White", material: "matte", materialTag: "Matte PLA", colorHex: "#ebe6da", finish: "matte", densityGcm3: 1.31, nozzleTempC: 220, bedTempC: 55 },
  { id: "bambu-matte-terracotta", brand: "Bambu Lab", name: "PLA Matte Terracotta", material: "matte", materialTag: "Matte PLA", colorHex: "#c4694b", finish: "matte", densityGcm3: 1.31, nozzleTempC: 220, bedTempC: 55 },
  { id: "bambu-matte-sage", brand: "Bambu Lab", name: "PLA Matte Dark Green", material: "matte", materialTag: "Matte PLA", colorHex: "#4f6d5a", finish: "matte", densityGcm3: 1.31, nozzleTempC: 220, bedTempC: 55 },
  { id: "bambu-basic-blue", brand: "Bambu Lab", name: "PLA Basic Cobalt Blue", material: "pla", materialTag: "PLA", colorHex: "#257de0", finish: "standard", densityGcm3: 1.24, nozzleTempC: 220, bedTempC: 55 },
  { id: "bambu-basic-orange", brand: "Bambu Lab", name: "PLA Basic Pumpkin Orange", material: "pla", materialTag: "PLA", colorHex: "#e8703a", finish: "standard", densityGcm3: 1.24, nozzleTempC: 220, bedTempC: 55 },
  { id: "bambu-silk-silver", brand: "Bambu Lab", name: "PLA Silk Silver", material: "aluminum", materialTag: "Silk PLA", colorHex: "#b8bec8", finish: "silk", densityGcm3: 1.25, nozzleTempC: 225, bedTempC: 55 },
  { id: "bambu-silk-gold", brand: "Bambu Lab", name: "PLA Silk Gold", material: "brass", materialTag: "Silk PLA", colorHex: "#d4af57", finish: "silk", densityGcm3: 1.25, nozzleTempC: 225, bedTempC: 55 },
  // Prusament
  { id: "prusa-galaxy-black", brand: "Prusament", name: "PLA Galaxy Black", material: "pla", materialTag: "PLA", colorHex: "#363842", finish: "standard", densityGcm3: 1.24, nozzleTempC: 215, bedTempC: 60 },
  { id: "prusa-prusa-orange", brand: "Prusament", name: "PETG Prusa Orange", material: "petg", materialTag: "PETG", colorHex: "#eb6a2b", finish: "standard", densityGcm3: 1.27, nozzleTempC: 250, bedTempC: 85 },
  { id: "prusa-petg-clear", brand: "Prusament", name: "PETG Translucent Clear", material: "acrylic", materialTag: "PETG", colorHex: "#dce7ef", finish: "translucent", densityGcm3: 1.27, nozzleTempC: 250, bedTempC: 85 },
  // Polymaker
  { id: "polyterra-fossil-grey", brand: "Polymaker", name: "PolyTerra Fossil Grey", material: "matte", materialTag: "Matte PLA", colorHex: "#7b8087", finish: "matte", densityGcm3: 1.31, nozzleTempC: 210, bedTempC: 50 },
  { id: "polyterra-muted-blue", brand: "Polymaker", name: "PolyTerra Muted Blue", material: "matte", materialTag: "Matte PLA", colorHex: "#55799e", finish: "matte", densityGcm3: 1.31, nozzleTempC: 210, bedTempC: 50 },
  { id: "polymaker-wood", brand: "Polymaker", name: "PolyWood Oak", material: "wood", materialTag: "Wood PLA", colorHex: "#b78b5e", finish: "matte", densityGcm3: 0.85, nozzleTempC: 210, bedTempC: 50 },
  // eSUN / Overture
  { id: "esun-tpu-black", brand: "eSUN", name: "eTPU-95A Black", material: "rubber", materialTag: "TPU 95A", colorHex: "#2a2b2f", finish: "matte", densityGcm3: 1.21, nozzleTempC: 225, bedTempC: 50 },
  { id: "overture-asa-white", brand: "Overture", name: "ASA Natural White", material: "ceramic", materialTag: "ASA", colorHex: "#f3f1ea", finish: "matte", densityGcm3: 1.07, nozzleTempC: 255, bedTempC: 100 },
];

export function getFilamentById(id: string | undefined): FilamentPreset | undefined {
  if (!id) return undefined;
  return FILAMENT_CATALOG.find((f) => f.id === id);
}

/** Finds the closest filament swatch by perceptual RGB distance. */
export function findNearestFilament(hex: string): FilamentPreset {
  const clean = hex.replace(/^#/, "");
  const r = parseInt(clean.slice(0, 2), 16) || 180;
  const g = parseInt(clean.slice(2, 4), 16) || 120;
  const b = parseInt(clean.slice(4, 6), 16) || 90;
  let best = FILAMENT_CATALOG[0];
  let bestDist = Infinity;
  for (const f of FILAMENT_CATALOG) {
    const fc = f.colorHex.replace(/^#/, "");
    const fr = parseInt(fc.slice(0, 2), 16);
    const fg = parseInt(fc.slice(2, 4), 16);
    const fb = parseInt(fc.slice(4, 6), 16);
    // Redmean weighted perceptual distance
    const rMean = (r + fr) * 0.5;
    const dr = r - fr;
    const dg = g - fg;
    const db = b - fb;
    const d = (2 + rMean / 256) * dr * dr + 4 * dg * dg + (2 + (255 - rMean) / 256) * db * db;
    if (d < bestDist) {
      bestDist = d;
      best = f;
    }
  }
  return best;
}
