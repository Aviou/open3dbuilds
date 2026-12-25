import { z } from "zod";

export const DesignBlueprintSchema = z.object({
  objectType: z.string(),
  manufacturingProcess: z.enum(["fdm_print", "cnc_machine", "laser_cut", "concept"]),
  boundingBoxMm: z.object({
    x: z.number().positive(),
    y: z.number().positive(),
    z: z.number().positive(),
  }),
  scaleConfidence: z.enum(["exact_user_dim", "reference_object", "estimated"]),
  symmetry: z.object({
    x: z.boolean(),
    y: z.boolean(),
    radialCount: z.number().int().min(1).max(32).optional(),
  }),
  colorPalette: z.array(z.string()).max(4),
  parts: z.array(
    z.object({
      name: z.string(),
      role: z.string(),
      geometryMode: z.enum(["brep", "sdf_sculpt", "hybrid"]),
      keyDimensionsMm: z.record(z.string(), z.number()),
      featureCountNotes: z.string(),
      matingInterface: z.string(),
    }),
  ),
  distinctiveFeatures: z.array(z.string()),
});

export type DesignBlueprint = z.infer<typeof DesignBlueprintSchema>;

export const VisionCritiqueSchema = z.object({
  verdict: z.enum(["PASS", "REVISE", "FAIL_ESCALATE"]),
  scores: z.object({
    proportionAndSilhouette: z.number().min(1).max(5),
    structuralIntegrity: z.number().min(1).max(5),
    manufacturability: z.number().min(1).max(5),
    industrialCraft: z.number().min(1).max(5),
  }),
  defects: z.array(
    z.object({
      severity: z.enum(["critical", "major", "minor"]),
      category: z.enum([
        "proportion",
        "clipping",
        "floating",
        "missing_feature",
        "overhang_support",
        "thin_wall",
        "pose_alignment",
        "aesthetics",
      ]),
      viewObservedIn: z.enum(["iso", "under", "front", "top", "section", "exploded"]),
      description: z.string(),
      actionableFix: z.string(),
    }),
  ),
  needsExtraView: z
    .object({
      view: z.enum(["right", "back", "left", "bottom"]).optional(),
      section: z.object({ axis: z.enum(["x", "y", "z"]), mm: z.number() }).optional(),
    })
    .optional(),
});

export type VisionCritique = z.infer<typeof VisionCritiqueSchema>;

export const CustomPrimitiveSchema = z.object({
  id: z.string(),
  name: z.string(),
  kind: z.enum(["box", "cylinder", "sphere", "rounded_box", "capsule", "torus", "cone", "sdf_gyroid"]),
  operation: z.enum(["add", "subtract"]).optional(),
  position: z.tuple([z.number(), z.number(), z.number()]),
  rotationDeg: z.tuple([z.number(), z.number(), z.number()]).optional(),
  size: z.tuple([z.number(), z.number(), z.number()]),
  bevel: z.number().optional(),
  colorHex: z.string(),
  material: z
    .enum(["pla", "petg", "matte", "aluminum", "brass", "ceramic", "wood", "rubber", "acrylic"])
    .optional(),
});

export const CustomAssemblySchema = z.object({
  id: z.string(),
  title: z.string(),
  description: z.string(),
  primitives: z.array(CustomPrimitiveSchema).min(1).max(32),
});

export const CadAuthorOutputSchema = z.object({
  summary: z.string(),
  changeTitle: z.string(),
  changeReason: z.string(),
  paramUpdates: z.record(z.string(), z.number()).optional(),
  customAssembly: CustomAssemblySchema.optional(),
});
