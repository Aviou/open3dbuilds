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
  orthographicViews: z
    .object({
      frontXZ: z.string().optional().describe("Front (-Y) silhouette, holes, and X×Z proportions"),
      sideYZ: z.string().optional().describe("Side (±X) silhouette, depth steps, and Y×Z proportions"),
      topXY: z.string().optional().describe("Top (+Z) footprint, hole pattern, and X×Y layout"),
    })
    .optional(),
});

export type DesignBlueprint = z.infer<typeof DesignBlueprintSchema>;

const DEFECT_CATEGORIES = [
  "proportion",
  "clipping",
  "floating",
  "missing_feature",
  "overhang_support",
  "thin_wall",
  "pose_alignment",
  "aesthetics",
] as const;

/** Models often answer with a score name such as "structuralIntegrity"; one label must not void the whole check. */
function normalizeDefectCategory(v: unknown): unknown {
  if (typeof v !== "string" || (DEFECT_CATEGORIES as readonly string[]).includes(v)) return v;
  if (/struct/i.test(v)) return "floating";
  if (/manufact|overhang/i.test(v)) return "overhang_support";
  if (/proportion|silhouette/i.test(v)) return "proportion";
  return "aesthetics";
}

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
      category: z.preprocess(normalizeDefectCategory, z.enum(DEFECT_CATEGORIES)),
      viewObservedIn: z.enum(["iso", "under", "front", "top", "right", "left", "back", "section", "exploded"]),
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

export const CustomParamDefSchema = z.object({
  key: z.string().regex(/^[a-zA-Z_][a-zA-Z0-9_]*$/),
  label: z.string(),
  value: z.number(),
  min: z.number(),
  max: z.number(),
  step: z.number().positive(),
  unit: z.enum(["mm", "deg", "count", "ratio"]),
});

export const CustomPrimitiveSchema = z.object({
  id: z.string(),
  name: z.string(),
  kind: z.enum([
    "box",
    "cylinder",
    "sphere",
    "rounded_box",
    "capsule",
    "torus",
    "cone",
    "sdf_gyroid",
    "extrude_polygon",
    "revolve_profile",
    "spur_gear",
    "pcb_standoff",
    "vent_grille",
    "bolt_pattern",
    "helical_thread",
    "snap_clip",
    "hinge_joint",
  ]),
  operation: z
    .enum(["add", "subtract", "intersect"])
    .optional()
    .describe(
      "Use 'add' (default) for solid material, 'subtract' for CSG cavities/holes, and 'intersect' for CSG intersection via Manifold-3D & OpenCASCADE.",
    ),
  partGroup: z
    .string()
    .optional()
    .describe(
      "Shared group name (e.g. 'bracket_body', 'case_base', 'case_lid') for 'add' primitives that belong to the SAME single monolithic 3D-printed part so they are boolean-unioned into one solid before cutouts and 3MF export.",
    ),
  targetIds: z
    .array(z.string())
    .optional()
    .describe("Optional list of 'add' primitive ids or partGroup names to cut/intersect with this primitive. For enclosure interior cavities, set targetIds to the outer shell id so internal standoffs inside the same partGroup are NOT cut away."),
  position: z
    .tuple([z.number(), z.number(), z.number()])
    .optional()
    .default([0, 0, 0])
    .describe("3D geometric CENTER [cx, cy, cz] of the primitive in mm (Z-up). Optional when positionExpr is provided."),
  positionExpr: z
    .tuple([z.string(), z.string(), z.string()])
    .optional()
    .describe("Optional arithmetic expressions using declared params keys (e.g. ['0', '0', 'height / 2'])."),
  rotationDeg: z
    .tuple([z.number(), z.number(), z.number()])
    .optional()
    .describe("Euler XYZ rotation in degrees around the primitive's center."),
  size: z
    .tuple([z.number(), z.number(), z.number()])
    .optional()
    .default([20, 20, 20])
    .describe("Full exterior dimensions [widthX, depthY, heightZ] in mm. Optional when sizeExpr is provided."),
  sizeExpr: z
    .tuple([z.string(), z.string(), z.string()])
    .optional()
    .describe("Optional arithmetic expressions using declared params keys (e.g. ['outerDiameter', 'outerDiameter', 'height'])."),
  profile2d: z
    .array(z.tuple([z.number(), z.number()]))
    .min(3)
    .max(128)
    .optional()
    .describe("Required for 'extrude_polygon' (closed 2D [x, y] mm vertices) and 'revolve_profile' (2D [radius, z] mm profile revolved 360 deg around Z)."),
  holes2d: z
    .array(z.array(z.tuple([z.number(), z.number()])).min(3).max(64))
    .max(16)
    .optional()
    .describe("Optional 2D inner hole polygons for 'extrude_polygon'."),
  repeat: z
    .object({
      count: z.number().int().min(1).max(36),
      offsetMm: z.tuple([z.number(), z.number(), z.number()]).optional(),
      angleDeg: z.number().optional(),
    })
    .optional()
    .describe("Linear or polar array repetition (e.g. cooling fins, bolt ribs, radial bosses)."),
  teeth: z.number().int().min(6).max(96).optional().describe("Tooth count for kind='spur_gear'."),
  moduleMm: z.number().min(0.4).max(8).optional().describe("Gear module in mm for kind='spur_gear'."),
  boreDiameter: z.number().min(1).max(100).optional().describe("Center bore diameter in mm for kind='spur_gear' or 'pcb_standoff'."),
  backlashMm: z.number().min(0.05).max(1.0).optional().describe("FDM tooth clearance backlash in mm for kind='spur_gear'."),
  slotCount: z.number().int().min(2).max(24).optional().describe("Number of parallel vent slots for kind='vent_grille'."),
  slotWidth: z.number().min(1).max(20).optional().describe("Width of each slot in mm for kind='vent_grille'."),
  holeCount: z.number().int().min(2).max(24).optional().describe("Number of holes for kind='bolt_pattern'."),
  holeDiameter: z.number().min(1).max(40).optional().describe("Hole diameter in mm for kind='bolt_pattern'."),
  patternMode: z.enum(["rect", "circle"]).optional().describe("'rect' (4-corner / grid) or 'circle' (bolt circle) for kind='bolt_pattern'."),
  pitchMm: z.number().min(0.6).max(6).optional().describe("Thread pitch in mm for kind='helical_thread' (default 2.0 mm)."),
  hookOverhangMm: z.number().min(0.4).max(8).optional().describe("Retention catch overhang in mm for kind='snap_clip' (default 1.6 mm)."),
  clearanceMm: z.number().min(0.1).max(1.2).optional().describe("Pin clearance in mm for kind='hinge_joint' (default 0.35 mm)."),
  shellThicknessMm: z.number().min(0.8).max(15).optional().describe("Uniform wall thickness in mm to hollow this solid open on shellOpenFace."),
  shellOpenFace: z.enum(["top", "bottom", "front", "back", "left", "right"]).optional().describe("Which face to leave open when shellThicknessMm is set (default 'top')."),
  filletMm: z.number().min(0.2).max(20).optional().describe("3D edge fillet radius in mm (applied via OpenCASCADE in STEP; falls back safely to straight edges if too large)."),
  chamferMm: z.number().min(0.2).max(20).optional().describe("3D edge chamfer distance in mm."),
  bevel: z.number().optional(),
  colorHex: z.string().optional().default("#c4694b"),
  material: z
    .enum(["pla", "petg", "matte", "aluminum", "brass", "ceramic", "wood", "rubber", "acrylic"])
    .optional(),
  process: z
    .enum(["print", "buy", "reference"])
    .optional()
    .describe(
      "Use 'print' (default) for 3D-printed parts, 'buy' for off-the-shelf hardware/fasteners/weights, and 'reference' for non-printed context placeholders (solder spool, PCB, phone mockup).",
    ),
});

export const CustomAssemblySchema = z.object({
  id: z.string(),
  title: z.string(),
  description: z.string(),
  params: z
    .array(CustomParamDefSchema)
    .max(8)
    .optional()
    .describe("Optional interactive user sliders (e.g. height, width, wallThickness, holeDiameter) referenced by sizeExpr/positionExpr."),
  primitives: z.array(CustomPrimitiveSchema).max(64),
  replicadCode: z
    .string()
    .max(60_000)
    .optional()
    .describe(
      "Optional sandboxed Replicad JS B-Rep script (`function build(p, r)`) for lofts, sweeps, splines, or post-boolean 3D fillets.",
    ),
});

export const AssemblyPatchSchema = z.object({
  title: z.string().optional(),
  description: z.string().optional(),
  add: z.array(CustomPrimitiveSchema).max(24).optional(),
  update: z
    .array(
      CustomPrimitiveSchema.partial().extend({
        id: z.string(),
      }),
    )
    .max(32)
    .optional(),
  remove: z.array(z.string()).max(32).optional(),
});

export const ClarifyingQuestionSchema = z.object({
  id: z.string(),
  question: z.string(),
  options: z
    .array(
      z.object({
        id: z.string(),
        label: z.string(),
        isGuess: z.boolean().optional(),
        paramPatch: z.record(z.string(), z.number()).optional(),
      }),
    )
    .min(2)
    .max(4),
});

export const CadAuthorOutputSchema = z.object({
  summary: z.string(),
  changeTitle: z.string(),
  changeReason: z.string(),
  paramUpdates: z.record(z.string(), z.number()).optional(),
  customAssembly: CustomAssemblySchema.optional(),
  assemblyPatch: AssemblyPatchSchema.optional(),
  clarifyingQuestions: z.array(ClarifyingQuestionSchema).max(3).optional(),
});
