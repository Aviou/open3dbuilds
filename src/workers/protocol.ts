// Zero-copy Transferable worker protocol contracts for open3dbuilds

/**
 * Body id of the CAD assembly inside the Try it multi-body physics worker.
 * Lives here (not in the worker module) so the main thread can reference it without
 * importing — and therefore executing — the worker's module body.
 */
export const ASSEMBLY_BODY_ID = "__assembly__";

export type BuildQuality = "draft" | "standard" | "printable";

export type MaterialKind =
  | "pla"
  | "petg"
  | "matte"
  | "aluminum"
  | "brass"
  | "ceramic"
  | "wood"
  | "rubber"
  | "acrylic";

/**
 * How a part reaches the finished assembly.
 *
 * `print` parts are sliced onto the bed, `buy` parts are off-the-shelf hardware listed in
 * the shopping list, and `reference` parts are context geometry (a desk edge, a phone
 * silhouette) that exists only to show fit — never printed, never exported.
 */
export type PartProcess = "print" | "buy" | "reference";

/** A declarative, pass/fail engineering rule evaluated on the built geometry. */
export interface EngineeringCheck {
  id: string;
  label: string;
  value: number;
  min?: number;
  max?: number;
  unit: "mm" | "deg" | "lines" | "count" | "ratio" | "g";
  ok: boolean;
  note?: string;
}

/** One ordered modelling operation in the Watch-it-Grow build timeline. */
export interface FeatureStep {
  stepIndex: number;
  partId: string;
  partName: string;
  op: FeatureItem["op"];
  label: string;
  summary: string;
}

export interface ParamDef {
  key: string;
  label: string;
  value: number;
  min: number;
  max: number;
  step: number;
  unit: "mm" | "deg" | "count" | "ratio";
  partId?: string;
}

export interface FeatureItem {
  id: string;
  index: number;
  name: string;
  op: "Extrude" | "Cut" | "Fillet" | "Chamfer" | "Hole" | "Mirror" | "Revolve" | "Sculpt" | "Loft" | "Shell" | "Sweep" | "Pattern";
  suppressed: boolean;
  summary: string;
  inlineValues?: Record<string, { value: number; unit: string }>;
}

export interface FaceMeta {
  stableId: string;
  kind: "plane" | "cylinder" | "cone" | "sphere" | "torus" | "freeform";
  area: number;
  normal?: [number, number, number];
  origin?: [number, number, number];
  radius?: number;
  firstTri: number;
  triCount: number;
}

export interface PackedPartMesh {
  partId: string;
  name: string;
  contentHash: string;
  positions: Float32Array;
  normals: Float32Array;
  indices: Uint32Array;
  faceOf: Uint32Array;
  edgeLines: Float32Array;
  facesMeta: FaceMeta[];
  bbox: [number, number, number, number, number, number];
  volumeMm3: number;
  massGrams: number;
  isWatertight: boolean;
  isMeshOnly: boolean;
  engineUsed: "replicad" | "manifold" | "hybrid-procedural";
  features: FeatureItem[];
  printSettings: {
    walls: number;
    infill: number;
    layerHeightMm: number;
    supports: boolean;
  };
  /** Defaults to `"print"` when a builder leaves it out. */
  process?: PartProcess;
  /** Declarative engineering rules evaluated against this part's real geometry. */
  checks?: EngineeringCheck[];
}

export interface PartInstance {
  bodyId: string;
  partId: string;
  name: string;
  matrix16: Float32Array;
  colorHex: string;
  material: MaterialKind;
  materialLabel: string;
  explodeDir: [number, number, number];
  mirrored?: boolean;
  countGroup?: string;
}

export interface KernelDiagnostic {
  severity: "error" | "warning" | "info";
  code: string;
  file?: string;
  line?: number;
  atMm?: [number, number, number];
  message: string;
  suggestedFix?: string;
}

export interface KernelBuildRequest {
  type: "build";
  requestId: string;
  assemblyId: string;
  params: Record<string, number>;
  suppressedFeatures: Record<string, boolean>;
  customSpec?: CustomAssemblySpec | null;
  quality: BuildQuality;
  preferWasm?: boolean;
}

export interface KernelBuildResponse {
  type: "build_result";
  requestId: string;
  elapsedMs: number;
  cacheHitRatio: number;
  wasmStatus: {
    replicadReady: boolean;
    manifoldReady: boolean;
  };
  parts: PackedPartMesh[];
  instances: PartInstance[];
  overallBbox: [number, number, number, number, number, number];
  totalMassGrams: number;
  diagnostics: KernelDiagnostic[];
  /** Ordered feature timeline for the Watch-it-Grow scrubber. */
  featureSteps?: FeatureStep[];
}

/**
 * Parameter boundary fuzzing ("Limit Guard"): rebuild geometry at every slider's `min` and
 * `max` so a user can never drag a parameter into a geometry crash.
 */
export interface FuzzParamLimitsRequest {
  type: "fuzz_param_limits";
  requestId: string;
  assemblyId: string;
  params: Record<string, number>;
  suppressedFeatures: Record<string, boolean>;
  customSpec?: CustomAssemblySpec | null;
  paramDefs: ParamDef[];
}

export interface ParamLimitResult {
  key: string;
  label: string;
  minOk: boolean;
  maxOk: boolean;
  safeMin: number;
  safeMax: number;
  error?: string;
}

export interface FuzzParamLimitsResponse {
  type: "fuzz_param_limits_result";
  requestId: string;
  elapsedMs: number;
  testedCount: number;
  passedCount: number;
  results: ParamLimitResult[];
}

/**
 * STEP / STP import.
 *
 * Handled in the kernel worker because it needs the full OpenCASCADE WASM build that
 * Replicad wraps — ~8 MB that must never touch the main thread or any initial bundle.
 */
export interface StepImportRequest {
  type: "import_step";
  requestId: string;
  fileName: string;
  /** Raw ISO-10303-21 text. */
  source: string;
  /** Tessellation tolerance in mm. */
  toleranceMm?: number;
}

export interface StepImportResponse {
  type: "step_import_result";
  requestId: string;
  ok: boolean;
  error?: string;
  /** Bodies found in the file, already tessellated to millimetre triangles. */
  meshes: Array<{ name: string; positions: Float32Array; indices: Uint32Array }>;
}

export interface StepExportRequest {
  type: "export_step";
  requestId: string;
  customSpec: CustomAssemblySpec;
  params: Record<string, number>;
  /** Preview assembly total volume in mm³ used to guard against analytic B-Rep divergence. */
  expectedVolumeMm3?: number;
}

export interface StepExportResponse {
  type: "step_export_result";
  requestId: string;
  ok: boolean;
  error?: string;
  bytes?: Uint8Array;
  solidCount?: number;
  /** Non-fatal geometry fallback notes (e.g. "Fillet R4 mm on Cover failed — kept straight edges"). */
  warnings?: string[];
}

export type KernelWorkerRequest =
  | KernelBuildRequest
  | FuzzParamLimitsRequest
  | StepImportRequest
  | StepExportRequest;

export interface CustomPrimitiveRepeat {
  /** Number of copies (including the original), clamped to 1..36. */
  count: number;
  /** Linear translation step `[dx, dy, dz]` in mm per copy. */
  offsetMm?: [number, number, number];
  /** Radial Z-axis rotation step in degrees per copy (rotates position around Z=0 axis & primitive yaw). */
  angleDeg?: number;
}

export interface CustomPrimitiveSpec {
  id: string;
  name: string;
  kind:
    | "box"
    | "cylinder"
    | "sphere"
    | "rounded_box"
    | "capsule"
    | "torus"
    | "cone"
    | "sdf_gyroid"
    | "extrude_polygon"
    | "revolve_profile"
    | "spur_gear"
    | "pcb_standoff"
    | "vent_grille"
    | "bolt_pattern"
    | "helical_thread"
    | "snap_clip"
    | "hinge_joint";
  operation?: "add" | "subtract" | "intersect";
  /** Optional shared group id for "add" primitives that belong to one monolithic 3D-printed body. */
  partGroup?: string;
  /** Optional list of additive primitive IDs or partGroups this subtract/intersect operation targets. */
  targetIds?: string[];
  /** 3D geometric CENTER [cx, cy, cz] in mm (Z-up). */
  position: [number, number, number];
  /** Optional arithmetic expressions referencing `spec.params` keys (e.g. `["0", "0", "height / 2"]`). */
  positionExpr?: [string, string, string];
  rotationDeg?: [number, number, number];
  /** Full exterior dimensions [widthX, depthY, heightZ] in mm. */
  size: [number, number, number];
  /** Optional arithmetic expressions referencing `spec.params` keys (e.g. `["width", "depth", "wallThickness"]`). */
  sizeExpr?: [string, string, string];
  /** 2D coordinates for `extrude_polygon` (`[x, y]` closed outline) or `revolve_profile` (`[radius, z]` profile). */
  profile2d?: Array<[number, number]>;
  /** Optional 2D inner hole polygons for `extrude_polygon`. */
  holes2d?: Array<Array<[number, number]>>;
  /** Linear or polar pattern repetition for ribs, fins, standoffs, or hole arrays. */
  repeat?: CustomPrimitiveRepeat;
  /** Mechanical library options: spur_gear (teeth, moduleMm, boreDiameter, backlashMm). */
  teeth?: number;
  moduleMm?: number;
  boreDiameter?: number;
  backlashMm?: number;
  /** Mechanical library options: vent_grille (slotCount, slotWidth) & bolt_pattern (holeCount, holeDiameter, patternMode). */
  slotCount?: number;
  slotWidth?: number;
  holeCount?: number;
  holeDiameter?: number;
  patternMode?: "rect" | "circle";
  /** Helical thread pitch in mm for `helical_thread`. */
  pitchMm?: number;
  /** Cantilever hook overhang in mm for `snap_clip`. */
  hookOverhangMm?: number;
  /** Pin running clearance in mm for `hinge_joint` (default 0.35 mm). */
  clearanceMm?: number;
  /** Optional uniform-wall hollow shell thickness in mm (OpenCASCADE B-Rep & Manifold). */
  shellThicknessMm?: number;
  /** Open face removed during shelling (default `"top"`). */
  shellOpenFace?: "top" | "bottom" | "front" | "back" | "left" | "right";
  /** Optional true 3D edge fillet radius in mm (falls back cleanly to straight edges if too large). */
  filletMm?: number;
  /** Optional true 3D edge chamfer distance in mm (falls back cleanly to straight edges if too large). */
  chamferMm?: number;
  bevel?: number;
  colorHex: string;
  material?: MaterialKind;
  /** `"print"` (default) for 3D-printed parts, `"buy"` for off-the-shelf hardware/weights, `"reference"` for placeholder context items (e.g. solder spool, phone, PCB). */
  process?: PartProcess;
}

export interface CustomJointSpec {
  /** Ratio of follower travel to driver travel from their respective defaults. */
  drivenBy?: { jointId: string; ratio: number };
  id: string;
  label: string;
  partId: string;
  parentPartId?: string;
  kind: "hinge" | "slide";
  axis: [number, number, number];
  pivotMm: [number, number, number];
  minVal: number;
  maxVal: number;
  defaultVal: number;
  unit: "deg" | "mm";
}

export interface CustomAssemblySpec {
  cantilever?: import("@/lib/design/cantilever").Design;
  id: string;
  title: string;
  description: string;
  primitives: CustomPrimitiveSpec[];
  params?: ParamDef[];
  /**
   * Optional sandboxed Replicad (OpenCASCADE) JS script defining `function build(p, r)`.
   * When present, the CAD Kernel Worker evaluates it directly in OpenCASCADE WASM for
   * lofts, sweeps, splines, post-boolean 3D fillets, and 100% unified STEP B-Rep export.
   */
  replicadCode?: string;
  /** Optional declarative kinematic joints (hinges/slides) for multi-part custom assemblies. */
  joints?: CustomJointSpec[];
}

// Printability Worker Protocol
export interface PrintCheckRequest {
  type: "analyze";
  requestId: string;
  bedMm: [number, number];
  /** Maximum build height of the selected printer, in mm. */
  bedHeightMm?: number;
  /**
   * Slicer keep-out rectangles in bed coordinates with the bed's front-left corner at the
   * origin: `[x0, y0, x1, y1]` in mm (e.g. a toolhead cutter parked at the front-left).
   */
  excludeZones?: Array<[number, number, number, number]>;
  platesByColor: boolean;
  parts: Array<{
    partId: string;
    bodyId: string;
    name: string;
    colorHex: string;
    positions: Float32Array;
    indices: Uint32Array;
    bbox: [number, number, number, number, number, number];
    /** Only `"print"` parts are nested onto a plate. */
    process?: PartProcess;
  }>;
}

export interface SupportPillar {
  x: number;
  y: number;
  z0: number;
  z1: number;
}

export interface BedPlacement {
  bodyId: string;
  partId: string;
  name: string;
  plateIndex: number;
  colorHex: string;
  offsetMm: [number, number, number];
  layFlatRotDeg: [number, number, number]; // Euler XYZ to lay largest flat face onto Z=0
  rotationZDeg: number;
  footprintMm: [number, number];
  heightMm: number;
  fitsBed: boolean;
  /** True when this part's footprint overlaps one of the printer's keep-out rectangles. */
  hitsKeepOut: boolean;
  /** True when the laid-flat part is taller than the printer's maximum build height. */
  exceedsHeight: boolean;
  needsSupport: boolean;
  overhangAreaMm2: number;
  bridgedAreaMm2: number;
  contactAreaMm2: number;
  isWatertight: boolean;
  optimalNormal: [number, number, number];
  supportPillars: SupportPillar[];
  warnings: string[];
}

export interface PrintCheckResponse {
  type: "analyze_result";
  requestId: string;
  elapsedMs: number;
  plateCount: number;
  placements: BedPlacement[];
  overallWatertight: boolean;
  warnings: string[];
}

// Overlap / Kinematic Interference Worker Protocol
export interface OverlapCheckRequest {
  type: "check_overlap";
  requestId: string;
  sweepPoses?: number; // default 14 poses
  /**
   * Normalised kinematic sweep keyframes, e.g. `[0, 0.25, 0.5, 0.75, 1]`. When present
   * these replace the uniform `sweepPoses` subdivision so the reported `t` of a hit maps
   * straight back onto the assembly's own motion parameter.
   */
  motionKeys?: number[];
  /** Penetration below this depth is treated as intentional press-fit contact. */
  toleranceMm?: number;
  /**
   * Drives the kinematic sweep from the assembly's own degree of freedom. The worker poses
   * each body with `assemblyMotionPose`, so only motions the mechanism actually has are
   * ever swept.
   */
  motion?: { assemblyId: string; params: Record<string, number> };
  bodies: Array<{
    bodyId: string;
    name: string;
    positions: Float32Array;
    indices: Uint32Array;
    matrix16: Float32Array;
    bbox: [number, number, number, number, number, number];
    hingeAxis?: [number, number, number];
    hingePivot?: [number, number, number];
    angleRangeDeg?: [number, number];
    /** Only `"print"` bodies are interference-checked against each other. */
    process?: PartProcess;
  }>;
}

export interface OverlapHit {
  bodyA: string;
  bodyB: string;
  depthMm: number;
  atMm: [number, number, number];
  poseIndex: number;
  /** Normalised position along the kinematic sweep this hit was found at. */
  t: number;
  isStatic: boolean;
  /** World-space interference volume `[x0, y0, z0, x1, y1, z1]` in mm. */
  regionMm: [number, number, number, number, number, number];
  /** Exact boolean intersection volume in mm³ when computed via Manifold-3D. */
  volumeMm3?: number;
  message: string;
}

export interface OverlapCheckResponse {
  type: "overlap_result";
  requestId: string;
  elapsedMs: number;
  hits: OverlapHit[];
  posesChecked: number;
}

/** Collect all ArrayBuffers > 4KB for zero-copy Worker postMessage transfer */
export function collectTransferables(obj: unknown, set = new Set<Transferable>()): Transferable[] {
  if (ArrayBuffer.isView(obj)) {
    if (obj.buffer instanceof ArrayBuffer && obj.buffer.byteLength > 4096) {
      set.add(obj.buffer);
    }
  } else if (Array.isArray(obj)) {
    for (const item of obj) collectTransferables(item, set);
  } else if (obj && typeof obj === "object") {
    for (const val of Object.values(obj)) collectTransferables(val, set);
  }
  return Array.from(set);
}
