// Dynamic Build it / Try it metadata for AI-authored and imported custom assemblies.
// Never borrows showcase (e.g. phone-stand) BOM items, rubber feet, or assembly steps.

import type { MaterialKind, PackedPartMesh, PartInstance } from "@/workers/protocol";
import type { BomItem, BuildStepSpec, TryItSceneSpec } from "./showcase-assemblies";

export interface CustomBuildPlan {
  title: string;
  tools: string[];
  bom: BomItem[];
  buildSteps: BuildStepSpec[];
}

/**
 * Maps a 3D-printed part's material kind to an honest, realistic FDM filament label.
 * Never claims impossible filaments like "ALUMINUM Filament" or "ACRYLIC Filament".
 */
export function formatPrintedFilamentName(material: MaterialKind, rawLabel?: string): string {
  const mapped: Record<MaterialKind, string> = {
    pla: "PLA Filament",
    petg: "PETG Filament",
    matte: "Matte PLA Filament",
    aluminum: "Silver Silk PLA Filament",
    brass: "Gold Silk PLA Filament",
    acrylic: "Translucent PETG Filament",
    rubber: "TPU Flexible Filament",
    wood: "Wood-Fill PLA Filament",
    ceramic: "Matte White PLA Filament",
  };
  if (mapped[material]) return mapped[material];
  const clean = (rawLabel ?? "PLA").trim();
  return /filament/i.test(clean) ? clean : `${clean} Filament`;
}

export function buildCustomBuildPlan(
  projectTitle: string,
  parts: PackedPartMesh[],
  instances: PartInstance[],
): CustomBuildPlan {
  const partMap = new Map(parts.map((p) => [p.partId, p]));
  const printedInstances = instances.filter((i) => (partMap.get(i.partId)?.process ?? "print") === "print");
  const hardwareInstances = instances.filter((i) => partMap.get(i.partId)?.process === "buy");

  // Group printed filament usage by honest filament label + color
  const filamentGroups = new Map<
    string,
    { label: string; colorHex: string; massGrams: number; partNames: string[]; partIds: string[] }
  >();
  for (const inst of printedInstances) {
    const part = partMap.get(inst.partId);
    const filamentName = formatPrintedFilamentName(inst.material, inst.materialLabel);
    const key = `${filamentName}|${inst.colorHex.toLowerCase()}`;
    const existing = filamentGroups.get(key);
    const mass = part?.massGrams ?? 0;
    if (existing) {
      existing.massGrams += mass;
      if (!existing.partNames.includes(inst.name)) existing.partNames.push(inst.name);
      if (!existing.partIds.includes(inst.bodyId)) existing.partIds.push(inst.bodyId);
    } else {
      filamentGroups.set(key, {
        label: filamentName,
        colorHex: inst.colorHex || "#c4694b",
        massGrams: mass,
        partNames: [inst.name],
        partIds: [inst.bodyId],
      });
    }
  }

  const bom: BomItem[] = [];
  let idx = 0;
  for (const grp of filamentGroups.values()) {
    idx++;
    bom.push({
      id: `custom-filament-${idx}`,
      name: grp.label,
      category: "filament",
      quantityLabel: `~${Math.max(0.1, Number(grp.massGrams.toFixed(1)))} g`,
      note: `Parts: ${grp.partNames.slice(0, 4).join(", ")}${grp.partNames.length > 4 ? ` (+${grp.partNames.length - 4} more)` : ""}`,
      colorHex: grp.colorHex,
      partIds: grp.partIds,
    });
  }

  // Group any bought hardware items if present
  const hwCounts = new Map<string, { name: string; count: number; colorHex: string; label: string }>();
  for (const inst of hardwareInstances) {
    const cur = hwCounts.get(inst.partId);
    if (cur) cur.count++;
    else hwCounts.set(inst.partId, { name: inst.name, count: 1, colorHex: inst.colorHex, label: inst.materialLabel });
  }
  for (const [partId, hw] of hwCounts) {
    bom.push({
      id: `custom-hw-${partId}`,
      name: hw.name,
      category: "hardware",
      quantityLabel: `×${hw.count}`,
      note: hw.label || "Off-the-shelf hardware",
      colorHex: hw.colorHex,
    });
  }

  const printedBodyIds = printedInstances.map((i) => i.bodyId);
  const partListSummary = printedInstances
    .slice(0, 5)
    .map((i) => i.name)
    .join(", ");
  const extraCount = printedInstances.length > 5 ? ` and ${printedInstances.length - 5} more` : "";

  const buildSteps: BuildStepSpec[] = [
    {
      id: "custom-step-print",
      index: 1,
      title: `3D Print All ${printedInstances.length} ${printedInstances.length === 1 ? "Piece" : "Pieces"}`,
      description:
        printedInstances.length > 0
          ? `Slice and print ${partListSummary}${extraCount} flat on the build plate (0.2 mm layer height, 3 walls, 20–25% infill).`
          : "Generate or import a part to see print steps.",
      phase: "print",
      partIds: printedBodyIds,
      durationSec: 8,
    },
  ];

  if (printedInstances.length > 1) {
    buildSteps.push({
      id: "custom-step-assemble",
      index: 2,
      title: `Fit & Assemble ${printedInstances.length} Parts`,
      description:
        "Let the build plate cool before removing parts. Deburr mating edges and fit each component into its assembled position.",
      phase: "assemble",
      partIds: printedBodyIds,
      durationSec: 5,
    });
  } else {
    buildSteps.push({
      id: "custom-step-inspect",
      index: 2,
      title: "Cool & Inspect Finished Part",
      description:
        "Allow the build plate to cool before flexing the print free, then verify hole clearances and mating dimensions.",
      phase: "finish",
      partIds: printedBodyIds,
      durationSec: 4,
    });
  }

  return {
    title: projectTitle || "Custom Build",
    tools: ["3D Printer (FDM)", "Flush Cutters", "Deburring Tool"],
    bom,
    buildSteps,
  };
}

export const CUSTOM_TRY_IT_SCENES: TryItSceneSpec[] = [
  {
    id: "custom-desk-stability",
    title: "Desk physics",
    description: "Drop, drag, lift, and toss your custom model on the oak desk under 6-DOF rigid-body physics.",
    durationSec: 6,
    kind: "desk_stability",
    readoutLabel: "Desk physics",
    expectedPassText: "6-DOF rigid-body ready — drag or toss to test",
  },
];
