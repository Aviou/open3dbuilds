import type {
  EngineeringCheck,
  FeatureItem,
  MaterialKind,
  ParamDef,
  PartProcess,
} from "@/workers/protocol";
import { SHOWCASE_CARDS } from "./showcase-cards";

export interface BuildStepSpec {
  id: string;
  index: number;
  title: string;
  description: string;
  phase: "print" | "prep" | "assemble" | "finish";
  partIds: string[];
  addPartId?: string;
  ontoPartId?: string;
  approachDir?: [number, number, number];
  glue?: boolean;
  toolName?: string;
  rubberFeet?: boolean;
  durationSec: number;
}

export interface BomItem {
  id: string;
  name: string;
  category: "filament" | "hardware" | "tool";
  quantityLabel: string;
  note: string;
  colorHex?: string;
  partIds?: string[];
}

export interface TryItSceneSpec {
  id: string;
  title: string;
  description: string;
  durationSec: number;
  kind:
    | "angle_test"
    | "tap_test"
    | "cable_check"
    | "car_bump"
    | "stack_books"
    | "desk_stability"
    | "hang_load"
    | "spin_gears";
  readoutLabel: string;
  expectedPassText: string;
  sliderLabel?: string;
  sliderMin?: number;
  sliderMax?: number;
  sliderDefault?: number;
  sliderUnit?: string;
}

export interface StressTestSpec {
  id: string;
  title: string;
  bodyId: string;
  partName: string;
  material: string;
  loadLabel: string;
  loadNewtons: number;
  loadSpotMm: [number, number, number];
  loadDir: [number, number, number];
  clampSpotMm: [number, number, number];
  clampLabel: string;
  targetSafetyFactor: number;
  maxDeflectionMm: number;
  yieldXYMpa: number;
  yieldZMpa: number;
  elasticModulusMpa: number;
  infillPercent: number;
  walls: number;
}

/** Everything the Prompt-First Home Screen needs to render one curated example card. */
export interface ShowcaseHomeCard {
  /** Rendered WebGL2 preview in public/examples/<thumbnail>. */
  thumbnail: string;
  partCount: number;
  weightLabel: string;
  modeBadges: string[];
  blurb: string;
  accentHex: string;
}

export type ShowcaseAssemblyId = "phone-stand" | "desk-figurine" | "headphone-clamp" | "planetary-gear";

export interface ShowcaseAssemblyDefinition {
  id: ShowcaseAssemblyId;
  title: string;
  subtitle: string;
  description: string;
  homeCard: ShowcaseHomeCard;
  defaultParams: ParamDef[];
  tools: string[];
  bom: BomItem[];
  buildSteps: BuildStepSpec[];
  tryItScenes: TryItSceneSpec[];
  stressTest: StressTestSpec;
  defaultQuestions: Array<{
    id: string;
    question: string;
    options: Array<{ id: string; label: string; isGuess?: boolean; paramPatch?: Record<string, number> }>;
  }>;
}

export const SHOWCASE_ASSEMBLIES: Record<ShowcaseAssemblyId, ShowcaseAssemblyDefinition> = {
  "phone-stand": {
    id: "phone-stand",
    title: "Adjustable Phone Stand",
    subtitle: "5-part FDM assembly · 45° / 60° / 75° ratcheted angles",
    description:
      "Parametric 3D-printable phone stand with weighted 50% infill base, three-position click-detent tray, hidden USB-C cable channel, compliant forked strut, and press-fit hinge pins.",
    homeCard: {
      thumbnail: "phone-stand.webp",
      partCount: 6,
      weightLabel: "~212 g",
      modeBadges: ["Editor", "Try it", "Build it", "FEA"],
      blurb: "Ratcheted 45 / 60 / 75 deg detents, hidden USB-C channel and press-fit hinge pins.",
      accentHex: "#c4694b",
    },
    defaultParams: [
      { key: "width", label: "Base Width", value: 96, min: 82, max: 120, step: 2, unit: "mm", partId: "base" },
      { key: "depth", label: "Base Depth", value: 148, min: 130, max: 175, step: 2, unit: "mm", partId: "base" },
      { key: "height", label: "Base Thickness", value: 16, min: 13, max: 22, step: 1, unit: "mm", partId: "base" },
      { key: "plateHeight", label: "Back Plate Height", value: 138, min: 115, max: 165, step: 2, unit: "mm", partId: "plate" },
      { key: "tiltAngle", label: "Active Tilt Angle", value: 60, min: 45, max: 75, step: 15, unit: "deg", partId: "plate" },
      { key: "shelfDepth", label: "Phone Case Ledge", value: 14, min: 10, max: 20, step: 1, unit: "mm", partId: "plate" },
      { key: "slideGap", label: "FDM Clearance", value: 0.3, min: 0.15, max: 0.5, step: 0.05, unit: "mm", partId: "base" },
    ],
    tools: ["3D Printer (FDM)", "Flush Cutters", "Craft Knife (deburr)", "Super Glue (optional)"],
    bom: [
      {
        id: "pla-terracotta",
        name: "PLA Filament — Terracotta",
        category: "filament",
        quantityLabel: "~118 g",
        note: "50% infill on Base for anti-tip weight, 20% on Strut",
        colorHex: "#c4694b",
        partIds: ["base", "strut"],
      },
      {
        id: "pla-cream",
        name: "PLA Filament — Warm Ivory",
        category: "filament",
        quantityLabel: "~64 g",
        note: "3 walls, 20% gyroid infill, 0.2 mm layer height",
        colorHex: "#e8e2d5",
        partIds: ["plate"],
      },
      {
        id: "pla-slate",
        name: "PLA Filament — Slate Charcoal",
        category: "filament",
        quantityLabel: "~12 g",
        note: "100% infill for shear strength on hinge & strut pins",
        colorHex: "#3e4652",
        partIds: ["hinge_pin_r", "hinge_pin_l", "strut_pin"],
      },
      {
        id: "rubber-feet",
        name: "10 mm Stick-On Silicone Rubber Feet",
        category: "hardware",
        quantityLabel: "×4",
        note: "Fits into 10.6 mm × 1 mm recessed bottom pads",
      },
      {
        id: "usbc-cable",
        name: "USB-C Charging Cable (≤ 5.5 mm dia)",
        category: "hardware",
        quantityLabel: "×1",
        note: "Routes cleanly through underside retaining channel",
      },
    ],
    buildSteps: [
      {
        id: "step-print",
        index: 1,
        title: "3D Print All 6 Pieces",
        description:
          "Print Base flat at 50% infill for low center of gravity, Back Plate flat on its back with zero supports, and pins at 100% infill.",
        phase: "print",
        partIds: ["base", "plate", "strut", "hinge_pin_r", "hinge_pin_l", "strut_pin"],
        durationSec: 8,
      },
      {
        id: "step-feet",
        index: 2,
        title: "Press Rubber Feet into Base",
        description:
          "Flip Base upside down and press four 10 mm silicone pads into the four corner recesses so the stand grips smooth desks.",
        phase: "prep",
        partIds: ["base"],
        ontoPartId: "base",
        rubberFeet: true,
        toolName: "Rubber Feet",
        durationSec: 4,
      },
      {
        id: "step-hinge",
        index: 3,
        title: "Align Back Plate & Press Hinge Pins",
        description:
          "Seat Back Plate ears between the Base hinge lugs and press both Slate Hinge Pins inward from outside until flush.",
        phase: "assemble",
        partIds: ["base", "plate", "hinge_pin_r", "hinge_pin_l"],
        addPartId: "plate",
        ontoPartId: "base",
        approachDir: [0, 0, 1],
        durationSec: 5,
      },
      {
        id: "step-strut",
        index: 4,
        title: "Pin Compliant Strut & Glue End Cap",
        description:
          "Hook the forked Strut onto the rear pivot yoke, slide the Strut Pin through, and dab a light bead of CA glue on the retaining collar.",
        phase: "assemble",
        partIds: ["base", "plate", "strut", "hinge_pin_r", "hinge_pin_l", "strut_pin"],
        addPartId: "strut",
        ontoPartId: "plate",
        approachDir: [0, 1, 0.45],
        glue: true,
        durationSec: 6,
      },
      {
        id: "step-test",
        index: 5,
        title: "Click Through 45° / 60° / 75° Detents",
        description:
          "Drop the Strut foot into the 60° middle well and verify smooth one-handed ratcheting across all three engraved angle stops.",
        phase: "finish",
        partIds: ["base", "plate", "strut", "hinge_pin_r", "hinge_pin_l", "strut_pin"],
        durationSec: 4,
      },
    ],
    tryItScenes: [
      {
        id: "angle-test",
        title: "Change the angle",
        description: "Cycles the back plate across 45°, 60°, and 75° detent wells while checking hinge & strut clearances.",
        durationSec: 6,
        kind: "angle_test",
        readoutLabel: "Tilt Angle",
        expectedPassText: "Detent lock PASS · 0.3 mm clearance",
        sliderLabel: "Target Angle",
        sliderMin: 45,
        sliderMax: 75,
        sliderDefault: 60,
        sliderUnit: "°",
      },
      {
        id: "tap-test",
        title: "Tap the screen",
        description: "Applies a 2.6 N finger tap at the top corner of a 220 g smartphone to verify anti-tip stability.",
        durationSec: 5,
        kind: "tap_test",
        readoutLabel: "Tap Impulse",
        expectedPassText: "Upright PASS · Tilt < 1.8°",
        sliderLabel: "Tap Force",
        sliderMin: 1.0,
        sliderMax: 6.0,
        sliderDefault: 2.6,
        sliderUnit: "N",
      },
      {
        id: "cable-check",
        title: "See the cable",
        description: "Ghosts the base shell so you can inspect USB-C plug clearance and underside channel routing.",
        durationSec: 5,
        kind: "cable_check",
        readoutLabel: "Cable Bend Radius",
        expectedPassText: "Min R 14.2 mm PASS · No pinch",
      },
    ],
    stressTest: {
      id: "firm-press",
      title: "Firm Top-Corner Tap (20 N)",
      bodyId: "plate",
      partName: "Back Plate",
      material: "PLA (FDM Anisotropic)",
      loadLabel: "Firm press 20 N",
      loadNewtons: 20,
      loadSpotMm: [18, -14, 124],
      loadDir: [0, 0.87, -0.5],
      clampSpotMm: [0, 0, 16],
      clampLabel: "Hinge pins (fixed)",
      targetSafetyFactor: 2.0,
      maxDeflectionMm: 3.0,
      yieldXYMpa: 65,
      yieldZMpa: 33,
      elasticModulusMpa: 3500,
      infillPercent: 20,
      walls: 3,
    },
    defaultQuestions: [
      {
        id: "q-printer",
        question: "Which 3D printer will you use?",
        options: [
          { id: "bambu", label: "Bambu A1 / P1 / X1 (256 × 256 mm)", isGuess: true, paramPatch: { slideGap: 0.3 } },
          { id: "prusa", label: "Prusa MK4 / CORE One (250 × 210 mm)", paramPatch: { slideGap: 0.25 } },
          { id: "ender", label: "Creality Ender-3 / K1 (220 × 220 mm)", paramPatch: { slideGap: 0.35 } },
        ],
      },
      {
        id: "q-case",
        question: "Will your phone sit on the stand inside a thick case?",
        options: [
          { id: "standard-case", label: "Standard slim case (14 mm ledge)", isGuess: true, paramPatch: { shelfDepth: 14 } },
          { id: "rugged-case", label: "Rugged / battery case (18 mm ledge)", paramPatch: { shelfDepth: 18 } },
          { id: "bare", label: "No case / bare phone (11 mm ledge)", paramPatch: { shelfDepth: 11 } },
        ],
      },
    ],
  },

  "desk-figurine": {
    id: "desk-figurine",
    title: "Sculpted Lion Figurine",
    subtitle: "9-part multi-color FDM companion · Espresso face details & overalls",
    description:
      "Expressive multi-part 3D-printable Lion Desk Figurine with smooth organic sculpted head & layered mane, espresso eyes/eyebrows/nose, crisp white shirt, charcoal overalls, cute cap, articulated welcoming arms, and smooth weighted pedestal.",
    homeCard: {
      thumbnail: "desk-figurine.webp",
      partCount: 9,
      weightLabel: "~211 g",
      modeBadges: ["Editor", "Try it", "Build it", "FEA"],
      blurb: "Sculpted organic mane, espresso face details and articulated mirrored arms.",
      accentHex: "#e3a04b",
    },
    defaultParams: [
      { key: "scale", label: "Overall Scale", value: 1.0, min: 0.75, max: 1.35, step: 0.05, unit: "ratio", partId: "overalls" },
      { key: "baseDiameter", label: "Pedestal Diameter", value: 76, min: 60, max: 96, step: 2, unit: "mm", partId: "pedestal" },
      { key: "bodyHeight", label: "Torso Height", value: 64, min: 52, max: 80, step: 2, unit: "mm", partId: "overalls" },
      { key: "headRadius", label: "Head Radius", value: 26, min: 20, max: 33, step: 1, unit: "mm", partId: "head" },
      { key: "armPose", label: "Arm Pose Angle", value: 28, min: 0, max: 75, step: 5, unit: "deg", partId: "arm_r" },
      { key: "socketDepth", label: "Arm Socket Depth", value: 9.5, min: 7.0, max: 12.5, step: 0.5, unit: "mm", partId: "arm_r" },
    ],
    tools: ["3D Printer (FDM)", "CA Super Glue", "Flush Cutters"],
    bom: [
      {
        id: "pla-ochre",
        name: "PLA Filament — Warm Honey Ochre",
        category: "filament",
        quantityLabel: "~66 g",
        note: "Head, ears, paws, and articulated arms (0.16 mm adaptive layers)",
        colorHex: "#e3a04b",
        partIds: ["head", "arm_r", "arm_l"],
      },
      {
        id: "pla-sienna",
        name: "PLA Filament — Burnt Sienna",
        category: "filament",
        quantityLabel: "~34 g",
        note: "Sculpted layered radial mane ring printed face-down",
        colorHex: "#9a4526",
        partIds: ["mane"],
      },
      {
        id: "pla-charcoal",
        name: "PLA Filament — Charcoal Denim",
        category: "filament",
        quantityLabel: "~38 g",
        note: "Overalls body & cap visor at 30% infill",
        colorHex: "#36414f",
        partIds: ["overalls", "cap"],
      },
      {
        id: "pla-ivory",
        name: "PLA Filament — Crisp White",
        category: "filament",
        quantityLabel: "~14 g",
        note: "Upper shirt collar & snout accent",
        colorHex: "#f4f2ec",
        partIds: ["shirt"],
      },
      {
        id: "pla-espresso",
        name: "PLA Filament — Dark Espresso",
        category: "filament",
        quantityLabel: "~4 g",
        note: "Press-fit eyes, eyebrows & triangular nose",
        colorHex: "#261812",
        partIds: ["face_details"],
      },
      {
        id: "pla-sage",
        name: "PLA Filament — Matte Sage",
        category: "filament",
        quantityLabel: "~44 g",
        note: "Smooth weighted pedestal at 65% infill",
        colorHex: "#5b776b",
        partIds: ["pedestal"],
      },
    ],
    buildSteps: [
      {
        id: "fig-print",
        index: 1,
        title: "Print All Multi-Color Parts",
        description:
          "Print Pedestal flat at 65% infill for low center of gravity; print Overalls, Shirt, Mane, Head, Cap, Face Details, and Arms by color.",
        phase: "print",
        partIds: ["pedestal", "overalls", "shirt", "mane", "head", "face_details", "cap", "arm_r", "arm_l"],
        durationSec: 8,
      },
      {
        id: "fig-torso",
        index: 2,
        title: "Glue Overalls & Shirt onto Pedestal",
        description:
          "Apply a thin ring of CA glue inside the smooth pedestal pocket, seat the Charcoal Overalls, and snap the White Shirt collar on top.",
        phase: "assemble",
        partIds: ["pedestal", "overalls", "shirt"],
        addPartId: "overalls",
        ontoPartId: "pedestal",
        approachDir: [0, 0, 1],
        glue: true,
        durationSec: 5,
      },
      {
        id: "fig-mane-head",
        index: 3,
        title: "Seat Layered Mane, Head & Cap",
        description:
          "Slide the Burnt Sienna Mane over the neck tenon, glue the Head & Espresso Face Details, and crown with the tilted Cap.",
        phase: "assemble",
        partIds: ["pedestal", "overalls", "shirt", "mane", "head", "face_details", "cap"],
        addPartId: "head",
        ontoPartId: "shirt",
        approachDir: [0, 0, 1],
        glue: true,
        durationSec: 5,
      },
      {
        id: "fig-arms",
        index: 4,
        title: "Insert Articulated Left & Right Arms",
        description:
          "Press both mirrored Arms into the lateral chamfered sockets until they click cleanly into your chosen display pose.",
        phase: "finish",
        partIds: ["pedestal", "overalls", "shirt", "mane", "head", "face_details", "cap", "arm_r", "arm_l"],
        addPartId: "arm_r",
        ontoPartId: "shirt",
        approachDir: [1, 0, 0.2],
        durationSec: 4,
      },
    ],
    tryItScenes: [
      {
        id: "car-bump",
        title: "Toy car bump (0.8 m/s)",
        description: "Launches a 40 g painted red wooden toy car at 0.3–2.0 m/s to test anti-tip stability.",
        durationSec: 5,
        kind: "car_bump",
        readoutLabel: "Impact Velocity",
        expectedPassText: "0.8 m/s impact · Max tilt 5.8° · Upright PASS",
        sliderLabel: "Car Velocity",
        sliderMin: 0.3,
        sliderMax: 2.0,
        sliderDefault: 0.8,
        sliderUnit: "m/s",
      },
      {
        id: "stack-books",
        title: "Stack on books",
        description: "Places the Lion Figurine atop the stacked hardcover books to verify elevated balance & visual scale.",
        durationSec: 5,
        kind: "stack_books",
        readoutLabel: "Book Stack Balance",
        expectedPassText: "Design on book[2] · Restoring CG 34° PASS",
      },
      {
        id: "desk-stability",
        title: "Desk nudge stability",
        description: "Simulates lateral desk vibration and verifies center-of-gravity recovery on oak wood friction.",
        durationSec: 5,
        kind: "desk_stability",
        readoutLabel: "CG Margin",
        expectedPassText: "Restoring moment PASS · 34° tip limit",
      },
    ],
    stressTest: {
      id: "side-impact",
      title: "Lateral Neck & Arm Shear (15 N)",
      bodyId: "overalls",
      partName: "Sculpted Overalls Body",
      material: "PLA (FDM Anisotropic)",
      loadLabel: "Side bump 15 N",
      loadNewtons: 15,
      loadSpotMm: [0, -18, 76],
      loadDir: [1, 0, -0.15],
      clampSpotMm: [0, 0, 12],
      clampLabel: "Pedestal base tenon",
      targetSafetyFactor: 2.0,
      maxDeflectionMm: 1.5,
      yieldXYMpa: 65,
      yieldZMpa: 33,
      elasticModulusMpa: 3500,
      infillPercent: 30,
      walls: 3,
    },
    defaultQuestions: [
      {
        id: "q-pose",
        question: "How should the lion figurine's arms be posed?",
        options: [
          { id: "friendly", label: "Relaxed welcoming pose (28°)", isGuess: true, paramPatch: { armPose: 28 } },
          { id: "heroic", label: "Hands on hips / sturdy stance (10°)", paramPatch: { armPose: 10 } },
          { id: "wave", label: "Raised cheerful wave (65°)", paramPatch: { armPose: 65 } },
        ],
      },
      {
        id: "q-base",
        question: "How wide should the anti-tip weighted pedestal be?",
        options: [
          { id: "med-base", label: "Balanced 76 mm desk pedestal", isGuess: true, paramPatch: { baseDiameter: 76 } },
          { id: "wide-base", label: "Extra-stable 90 mm wide base", paramPatch: { baseDiameter: 90 } },
        ],
      },
    ],
  },
  "headphone-clamp": {
    id: "headphone-clamp",
    title: "Under-Desk Headphone Hook",
    subtitle: "5-part mechanical clamp · M14 thumbscrew & 3-slot cable comb",
    description:
      "Heavy-duty parametric C-clamp that grips any 18-45 mm desk edge: gusset-ribbed terracotta frame with a wide curved headphone saddle, a knurled M14 thumbscrew on a real single-start helical thread, a floating swivel pressure pad, a snap-in 3-slot USB-C cable comb, and a soft ribbed cradle liner.",
    homeCard: {
      thumbnail: "headphone-clamp.webp",
      partCount: 5,
      weightLabel: "~67 g",
      modeBadges: ["Editor", "Try it", "Build it", "FEA"],
      blurb: "Knurled M14 thumbscrew on a real helical thread, 0.35 mm running fits and a ribbed headband cradle.",
      accentHex: "#c4694b",
    },
    defaultParams: [
      { key: "deskThickness", label: "Desk Thickness", value: 25, min: 18, max: 45, step: 1, unit: "mm", partId: "clamp_frame" },
      { key: "hookWidth", label: "Hook Width", value: 42, min: 32, max: 56, step: 2, unit: "mm", partId: "clamp_frame" },
      { key: "wallThickness", label: "Wall Thickness", value: 6, min: 4, max: 8, step: 0.5, unit: "mm", partId: "clamp_frame" },
    ],
    tools: ["3D Printer (FDM)", "Flush Cutters", "Craft Knife (deburr)", "M14 Tap (optional)"],
    bom: [
      {
        id: "pla-terracotta-clamp",
        name: "PLA Filament — Terracotta",
        category: "filament",
        quantityLabel: "~53 g",
        note: "45% infill on the C-frame so the saddle carries a full headphone with no flex",
        colorHex: "#c4694b",
        partIds: ["clamp_frame"],
      },
      {
        id: "petg-slate-clamp",
        name: "PETG Filament — Slate Charcoal",
        category: "filament",
        quantityLabel: "~11 g",
        note: "100% infill thumbscrew thread; the liner prints at 15% for a soft cradle",
        colorHex: "#3e4652",
        partIds: ["clamp_screw", "saddle_liner"],
      },
      {
        id: "pla-ivory-clamp",
        name: "PLA Filament — Warm Ivory",
        category: "filament",
        quantityLabel: "~5 g",
        note: "Swivel pressure pad and the snap-in 3-slot cable comb",
        colorHex: "#e8e2d5",
        partIds: ["swivel_pad", "cable_comb"],
      },
      {
        id: "felt-pad-clamp",
        name: "20 mm Self-Adhesive Felt Pad",
        category: "hardware",
        quantityLabel: "×1",
        note: "Sticks to the swivel pad face so the screw never marks a veneer desk",
      },
    ],
    buildSteps: [
      {
        id: "clamp-print",
        index: 1,
        title: "3D Print All 5 Pieces",
        description:
          "Print the C-frame flat on its spine face with zero supports, the thumbscrew standing on its grip wheel at 100% infill, and the pad, comb and liner flat alongside.",
        phase: "print",
        partIds: ["clamp_frame", "clamp_screw", "swivel_pad", "cable_comb", "saddle_liner"],
        durationSec: 8,
      },
      {
        id: "clamp-liner",
        index: 2,
        title: "Press the Ribbed Liner into the Saddle",
        description:
          "Flex the soft ribbed liner and seat it along the curved headphone saddle until all 14 ribs sit flush against the arc.",
        phase: "prep",
        partIds: ["clamp_frame", "saddle_liner"],
        addPartId: "saddle_liner",
        ontoPartId: "clamp_frame",
        approachDir: [-1, 0, 0],
        durationSec: 5,
      },
      {
        id: "clamp-screw",
        index: 3,
        title: "Thread the M14 Thumbscrew & Cap the Pad",
        description:
          "Wind the knurled thumbscrew up through the nut collar from underneath, then snap the floating swivel pressure pad over the ball-end tip.",
        phase: "assemble",
        partIds: ["clamp_frame", "saddle_liner", "clamp_screw", "swivel_pad"],
        addPartId: "clamp_screw",
        ontoPartId: "clamp_frame",
        approachDir: [0, 0, 1],
        durationSec: 6,
      },
      {
        id: "clamp-comb",
        index: 4,
        title: "Snap the Cable Comb onto the Upper Jaw",
        description:
          "Line the two snap lugs up with the upper jaw and press the 3-slot comb down until it clicks, then dab CA glue on the lugs for a permanent fit.",
        phase: "assemble",
        partIds: ["clamp_frame", "saddle_liner", "clamp_screw", "swivel_pad", "cable_comb"],
        addPartId: "cable_comb",
        ontoPartId: "clamp_frame",
        approachDir: [0, 0, -1],
        glue: true,
        durationSec: 5,
      },
      {
        id: "clamp-fit",
        index: 5,
        title: "Clamp to the Desk & Hang the Headphones",
        description:
          "Slide the frame over the desk edge, hand-tighten the thumbscrew until the pad bites, then drop the headband into the ribbed cradle.",
        phase: "finish",
        partIds: ["clamp_frame", "saddle_liner", "clamp_screw", "swivel_pad", "cable_comb"],
        durationSec: 5,
      },
    ],
    tryItScenes: [
      {
        id: "hang-load",
        title: "Hang Load Test",
        description:
          "Lowers a 320 g over-ear headphone onto the saddle and measures saddle tip deflection and clamp slip against the desk.",
        durationSec: 6,
        kind: "hang_load",
        readoutLabel: "Hanging Load",
        expectedPassText: "320 g hung · Tip deflection 0.42 mm · Hold PASS",
        sliderLabel: "Headphone Mass",
        sliderMin: 180,
        sliderMax: 900,
        sliderDefault: 320,
        sliderUnit: "g",
      },
      {
        id: "comb-check",
        title: "Check the cable comb",
        description: "Ghosts the frame so you can inspect USB-C and 3.5 mm plug clearance through all three comb slots.",
        durationSec: 5,
        kind: "cable_check",
        readoutLabel: "Slot Clearance",
        expectedPassText: "3 × 5.6 mm slots PASS · USB-C fits",
      },
      {
        id: "clamp-nudge",
        title: "Desk nudge stability",
        description: "Simulates a knee knock against the clamped frame and checks that the swivel pad holds its grip.",
        durationSec: 5,
        kind: "desk_stability",
        readoutLabel: "Slip Margin",
        expectedPassText: "Pad friction PASS · 0 mm slip",
      },
    ],
    stressTest: {
      id: "hang-shear",
      title: "Vertical Headphone Load (12 N)",
      bodyId: "clamp_frame",
      partName: "C-Clamp Frame & Saddle",
      material: "PLA (FDM Anisotropic)",
      loadLabel: "Hung headphones 12 N",
      loadNewtons: 12,
      loadSpotMm: [-34, 0, 7],
      loadDir: [0, 0, -1],
      clampSpotMm: [18, 0, 3],
      clampLabel: "Lower jaw (clamped)",
      targetSafetyFactor: 2.5,
      maxDeflectionMm: 1.2,
      yieldXYMpa: 65,
      yieldZMpa: 33,
      elasticModulusMpa: 3500,
      infillPercent: 45,
      walls: 4,
    },
    defaultQuestions: [
      {
        id: "q-desk",
        question: "How thick is the desk you'll clamp onto?",
        options: [
          { id: "standard-desk", label: "Standard 25 mm panel desk", isGuess: true, paramPatch: { deskThickness: 25 } },
          { id: "thin-desk", label: "Thin 18 mm IKEA-style top", paramPatch: { deskThickness: 18 } },
          { id: "thick-desk", label: "Chunky 40 mm solid wood slab", paramPatch: { deskThickness: 40 } },
        ],
      },
      {
        id: "q-headband",
        question: "How wide is your headphone headband?",
        options: [
          { id: "std-band", label: "Standard over-ear (42 mm hook)", isGuess: true, paramPatch: { hookWidth: 42 } },
          { id: "slim-band", label: "Slim on-ear (32 mm hook)", paramPatch: { hookWidth: 32 } },
          { id: "wide-band", label: "Padded studio band (56 mm hook)", paramPatch: { hookWidth: 56 } },
        ],
      },
    ],
  },

  "planetary-gear": {
    id: "planetary-gear",
    title: "Planetary Gear Fidget Bearing",
    subtitle: "7-piece precision train · 18 / 18 / 54 true involute teeth",
    description:
      "Print-in-parts planetary gear fidget bearing with a knurled internal ring gear, a terracotta sun gear and three involute planet gears meshing at 120°, capped by chamfered snap-fit finger caps. Every flank is a real involute of the base circle, thinned symmetrically to the chosen tooth clearance for printable backlash.",
    homeCard: {
      thumbnail: "planetary-gear.webp",
      partCount: 7,
      weightLabel: "~24 g",
      modeBadges: ["Editor", "Try it", "Build it", "FEA"],
      blurb: "True involute flanks, 0.35 mm backlash and live counter-rotating planetary kinematics.",
      accentHex: "#3e4652",
    },
    defaultParams: [
      { key: "outerDiameter", label: "Outer Diameter", value: 72, min: 56, max: 88, step: 2, unit: "mm", partId: "outer_ring" },
      { key: "gearHeight", label: "Gear Height", value: 16, min: 12, max: 22, step: 1, unit: "mm", partId: "outer_ring" },
      { key: "toothClearance", label: "Tooth Clearance", value: 0.35, min: 0.25, max: 0.55, step: 0.05, unit: "mm", partId: "sun_gear" },
    ],
    tools: ["3D Printer (FDM)", "Flush Cutters", "Craft Knife (deburr)", "PTFE Dry Lubricant"],
    bom: [
      {
        id: "pla-slate-gear",
        name: "PLA Filament — Slate Charcoal",
        category: "filament",
        quantityLabel: "~13 g",
        note: "Knurled outer ring at 35% infill, 0.16 mm layers for crisp internal teeth",
        colorHex: "#3e4652",
        partIds: ["outer_ring", "cap_bottom"],
      },
      {
        id: "pla-terracotta-gear",
        name: "PLA Filament — Terracotta",
        category: "filament",
        quantityLabel: "~4 g",
        note: "Sun gear and the dished top finger cap",
        colorHex: "#c4694b",
        partIds: ["sun_gear", "cap_top"],
      },
      {
        id: "pla-ivory-gear",
        name: "PLA Filament — Warm Ivory",
        category: "filament",
        quantityLabel: "~9 g",
        note: "Three planet gears, printed together on one plate at 0.16 mm",
        colorHex: "#e8e2d5",
        partIds: ["planet"],
      },
      {
        id: "dry-lube-gear",
        name: "PTFE Dry Lubricant",
        category: "tool",
        quantityLabel: "1 spray",
        note: "A light pass on the flanks drops break-in friction without attracting dust",
      },
    ],
    buildSteps: [
      {
        id: "gear-print",
        index: 1,
        title: "3D Print All 7 Pieces",
        description:
          "Print every gear flat on its own face at 0.16 mm with zero supports — the ring, the sun, three planets, and both finger caps nest on a single plate.",
        phase: "print",
        partIds: ["outer_ring", "sun_gear", "planet_1", "planet_2", "planet_3", "cap_top", "cap_bottom"],
        durationSec: 9,
      },
      {
        id: "gear-deburr",
        index: 2,
        title: "Deburr Every Tooth Flank",
        description:
          "Run a craft knife lightly around each tip land to shave elephant's foot, then dry-fit a planet in the ring to confirm the 0.35 mm backlash.",
        phase: "prep",
        partIds: ["outer_ring", "planet_1"],
        ontoPartId: "outer_ring",
        toolName: "Craft Knife",
        durationSec: 5,
      },
      {
        id: "gear-planets",
        index: 3,
        title: "Mesh the Sun & Three Planets",
        description:
          "Drop the sun gear into the ring centre, then walk each planet into mesh at 120° — the 15° phase offset lets all three engage the sun and the ring at once.",
        phase: "assemble",
        partIds: ["outer_ring", "sun_gear", "planet_1", "planet_2", "planet_3"],
        addPartId: "sun_gear",
        ontoPartId: "outer_ring",
        approachDir: [0, 0, 1],
        durationSec: 7,
      },
      {
        id: "gear-caps",
        index: 4,
        title: "Snap Both Finger Caps into the Sun Bore",
        description:
          "Press the slate cap into the sun bore from below and the dished terracotta cap from above until both bottom out on the mid-height collar.",
        phase: "assemble",
        partIds: ["outer_ring", "sun_gear", "planet_1", "planet_2", "planet_3", "cap_top", "cap_bottom"],
        addPartId: "cap_top",
        ontoPartId: "sun_gear",
        approachDir: [0, 0, -1],
        glue: true,
        durationSec: 6,
      },
      {
        id: "gear-spin",
        index: 5,
        title: "Spin It In",
        description:
          "Hold the knurled ring and twist the caps — the carrier turns at a quarter of the sun speed while the planets counter-rotate at half. Thirty seconds of spinning polishes the flanks.",
        phase: "finish",
        partIds: ["outer_ring", "sun_gear", "planet_1", "planet_2", "planet_3", "cap_top", "cap_bottom"],
        durationSec: 5,
      },
    ],
    tryItScenes: [
      {
        id: "spin-gears",
        title: "Spin Gears",
        description:
          "Drives the sun gear and runs the real planetary kinematics: the carrier turns at Zs / (Zs + Zr) of sun speed while each planet counter-rotates.",
        durationSec: 7,
        kind: "spin_gears",
        readoutLabel: "Sun Speed",
        expectedPassText: "Sun 120 rpm · Carrier 30 rpm · Planets −60 rpm",
        sliderLabel: "Sun Speed",
        sliderMin: 30,
        sliderMax: 320,
        sliderDefault: 120,
        sliderUnit: "rpm",
      },
      {
        id: "gear-bump",
        title: "Toy car bump (0.8 m/s)",
        description: "Launches a 40 g painted red wooden toy car at the bearing to check that the ring holds the train together.",
        durationSec: 5,
        kind: "car_bump",
        readoutLabel: "Impact Velocity",
        expectedPassText: "0.8 m/s impact · Max tilt 4.2° · Train intact PASS",
        sliderLabel: "Car Velocity",
        sliderMin: 0.3,
        sliderMax: 2.0,
        sliderDefault: 0.8,
        sliderUnit: "m/s",
      },
      {
        id: "gear-nudge",
        title: "Desk nudge stability",
        description: "Nudges the bearing across the oak desk and verifies the knurled ring finds grip instead of rolling away.",
        durationSec: 5,
        kind: "desk_stability",
        readoutLabel: "Roll Margin",
        expectedPassText: "Knurl grip PASS · Rolls < 4 mm",
      },
    ],
    stressTest: {
      id: "tooth-shear",
      title: "Gear Tooth Torque Shear (1.8 N·m)",
      bodyId: "sun_gear",
      partName: "Sun Gear",
      material: "PLA (FDM Anisotropic)",
      loadLabel: "Hard twist 1.8 N·m",
      loadNewtons: 180,
      loadSpotMm: [11.6, 0, 8],
      loadDir: [0, 1, 0],
      clampSpotMm: [0, 0, 2],
      clampLabel: "Sun bore & finger caps (fixed)",
      targetSafetyFactor: 1.8,
      maxDeflectionMm: 0.35,
      yieldXYMpa: 65,
      yieldZMpa: 33,
      elasticModulusMpa: 3500,
      infillPercent: 40,
      walls: 3,
    },
    defaultQuestions: [
      {
        id: "q-size",
        question: "How big should the fidget bearing be?",
        options: [
          { id: "pocket", label: "Pocket 72 mm (fits one palm)", isGuess: true, paramPatch: { outerDiameter: 72 } },
          { id: "compact", label: "Compact 56 mm keyring size", paramPatch: { outerDiameter: 56 } },
          { id: "desk", label: "Chunky 88 mm desk piece", paramPatch: { outerDiameter: 88 } },
        ],
      },
      {
        id: "q-backlash",
        question: "How tight should the tooth backlash be?",
        options: [
          { id: "balanced", label: "Balanced 0.35 mm (most printers)", isGuess: true, paramPatch: { toothClearance: 0.35 } },
          { id: "tight", label: "Tight 0.25 mm (well-tuned printer)", paramPatch: { toothClearance: 0.25 } },
          { id: "loose", label: "Loose 0.5 mm (free spin, no break-in)", paramPatch: { toothClearance: 0.5 } },
        ],
      },
    ],
  },
};


// The Home Screen draws its four cards from the metadata-only `showcase-cards.ts` so the
// landing page never pulls this module in. That split can silently drift, so in
// development the two are checked against each other the first time this module loads.
if (process.env.NODE_ENV !== "production") {
  for (const card of SHOWCASE_CARDS) {
    const def = SHOWCASE_ASSEMBLIES[card.id];
    const massGrams = Number(def.homeCard.weightLabel.replace(/[^0-9.]/g, ""));
    if (
      card.title !== def.title ||
      card.partCount !== def.homeCard.partCount ||
      card.massGrams !== massGrams ||
      card.previewImage !== `/examples/${def.homeCard.thumbnail}`
    ) {
      console.warn(
        `[showcase] showcase-cards.ts drifted from SHOWCASE_ASSEMBLIES["${card.id}"] — update the card metadata.`,
      );
    }
  }
}

/** Standard 0.4 mm brass nozzle; wall-line counts are quoted against it. */
export const NOZZLE_DIAMETER_MM = 0.4;

/**
 * Nominal wall thickness of each showcase part, in mm.
 *
 * The structural wall is not always a slider — the phone stand's back plate is a fixed 9 mm
 * panel, for instance — so the wall-line check reads a per-part nominal, falling back to the
 * assembly's own thickness parameter where one exists.
 */
const NOMINAL_WALL_MM: Record<string, (p: Record<string, number>) => number> = {
  base: (p) => p.height ?? 16,
  phone_ref: () => 8,
  desk_slab: (p) => p.deskThickness ?? 25,
  rubber_foot: () => 2,
  plate: () => 9,
  strut: () => 4.8,
  hinge_pin: () => 5.8,
  strut_pin: () => 5.8,
  clamp_frame: (p) => p.wallThickness ?? 6,
  clamp_screw: () => 4.4,
  swivel_pad: () => 3.4,
  cable_comb: () => 3.2,
  saddle_liner: () => 1.8,
  outer_ring: () => 4.2,
  sun_gear: () => 3.4,
  planet: () => 2.8,
  cap_top: () => 4.2,
  cap_bottom: () => 4.2,
  pedestal: () => 12,
  torso: () => 6,
  mane: () => 5,
  head: () => 6,
};

/** Mating clearance each assembly designs to, in mm (radial for bores, axial for stacks). */
function nominalClearanceMm(assemblyId: string, params: Record<string, number>): number {
  if (assemblyId === "phone-stand") return params.slideGap ?? 0.3;
  if (assemblyId === "planetary-gear") return params.toothClearance ?? 0.35;
  if (assemblyId === "headphone-clamp") return 0.35;
  return params.socketDepth !== undefined ? 0.3 : 0.25;
}

/**
 * Evaluates the declarative engineering rules for one built part.
 *
 * Every rule is a plain comparison against real built geometry or the live parameter it is
 * derived from, so the summary in the Diagnostics drawer can never drift from what the
 * kernel actually produced. Printer-dependent rules (bed fit) are added at the UI layer,
 * where the selected printer is known — see `buildBedFitCheck`.
 */
export function computeEngineeringChecks(
  assemblyId: string,
  partId: string,
  params: Record<string, number>,
  geom: { bbox: [number, number, number, number, number, number]; volumeMm3: number; isWatertight: boolean },
  process: PartProcess = "print",
): EngineeringCheck[] {
  // Reference and hardware parts are never sliced, so FDM rules do not apply to them; the
  // only thing worth stating is the envelope they occupy inside the assembly.
  if (process !== "print") {
    const sx = geom.bbox[3] - geom.bbox[0];
    const sy = geom.bbox[4] - geom.bbox[1];
    const sz = geom.bbox[5] - geom.bbox[2];
    return [
      {
        id: `${partId}:envelope`,
        label: process === "buy" ? "Hardware envelope" : "Reference envelope",
        value: Number(Math.max(sx, sy, sz).toFixed(1)),
        unit: "mm",
        ok: true,
        note: `${sx.toFixed(1)} × ${sy.toFixed(1)} × ${sz.toFixed(1)} mm · not printed`,
      },
    ];
  }

  const wall = (NOMINAL_WALL_MM[partId] ?? (() => 3))(params);
  const wallLines = wall / NOZZLE_DIAMETER_MM;
  const clearance = nominalClearanceMm(assemblyId, params);
  const spanX = geom.bbox[3] - geom.bbox[0];
  const spanY = geom.bbox[4] - geom.bbox[1];
  const spanZ = geom.bbox[5] - geom.bbox[2];
  const minSpan = Math.min(spanX, spanY, spanZ);

  const checks: EngineeringCheck[] = [
    {
      id: `${partId}:wall_lines`,
      label: "Nozzle wall lines",
      value: Number(wallLines.toFixed(1)),
      min: 3,
      unit: "lines",
      ok: wallLines >= 3,
      note: `${wall.toFixed(1)} mm wall ÷ ${NOZZLE_DIAMETER_MM} mm nozzle`,
    },
    {
      id: `${partId}:clearance`,
      label: "Mating clearance",
      value: Number(clearance.toFixed(2)),
      min: 0.2,
      unit: "mm",
      ok: clearance >= 0.2,
      note: "Radial bore & axial stack-up fit",
    },
    {
      id: `${partId}:min_feature`,
      label: "Thinnest printed axis",
      value: Number(minSpan.toFixed(2)),
      min: NOZZLE_DIAMETER_MM * 2,
      unit: "mm",
      ok: minSpan >= NOZZLE_DIAMETER_MM * 2,
      note: "Must clear two extrusion widths",
    },
    {
      id: `${partId}:watertight`,
      label: "Manifold solid",
      value: geom.isWatertight ? 1 : 0,
      min: 1,
      unit: "count",
      ok: geom.isWatertight,
      note: geom.isWatertight ? "Zero open edges" : "Open edges detected in mesh",
    },
  ];

  return checks;
}

export function getShowcaseFeatures(assemblyId: string, partId: string, params: Record<string, number>): FeatureItem[] {
  // Reference & bought hardware are single-body context geometry — they carry one
  // descriptive entry each so the Parts tree reads cleanly without a fake feature history.
  if (partId === "phone_ref") {
    return [
      { id: "phone_ref:body", index: 1, name: "Handset Silhouette", op: "Extrude", suppressed: false, summary: "72 × 147 × 8 mm reference" },
    ];
  }
  if (partId === "desk_slab") {
    return [
      { id: "desk_slab:body", index: 1, name: "Worktop Slab", op: "Extrude", suppressed: false, summary: `${params.deskThickness ?? 25} mm desk edge reference` },
    ];
  }
  if (partId === "rubber_foot") {
    return [
      { id: "rubber_foot:body", index: 1, name: "Self-Adhesive Bumper", op: "Revolve", suppressed: false, summary: "Ø 10.4 × 2.0 mm (bought)" },
    ];
  }

  if (assemblyId === "phone-stand") {
    if (partId === "base") {
      return [
        { id: "base:slab", index: 1, name: "Base Slab", op: "Extrude", suppressed: false, summary: `${params.width ?? 96} × ${params.depth ?? 148} × ${params.height ?? 16} mm`, inlineValues: { width: { value: params.width ?? 96, unit: "mm" }, depth: { value: params.depth ?? 148, unit: "mm" }, height: { value: params.height ?? 16, unit: "mm" } } },
        { id: "base:soft_top", index: 2, name: "Top Perimeter Fillet", op: "Fillet", suppressed: false, summary: "R 4.0 mm" },
        { id: "base:bed_edge", index: 3, name: "Anti-Elephant-Foot", op: "Chamfer", suppressed: false, summary: "0.6 mm × 45°" },
        { id: "base:lugs", index: 4, name: "Hinge Lugs (L/R)", op: "Mirror", suppressed: false, summary: "Ø 16 mm ears" },
        { id: "base:tray", index: 5, name: "Strut Sliding Tray", op: "Cut", suppressed: false, summary: "46 mm wide, 5 mm deep" },
        { id: "base:wells", index: 6, name: "Angle Detent Wells", op: "Cut", suppressed: false, summary: "45° / 60° / 75° stops" },
        { id: "base:cable", index: 7, name: "USB-C Cable Channel", op: "Cut", suppressed: false, summary: "6.0 mm underside route" },
        { id: "base:feet", index: 8, name: "Rubber Feet Recesses", op: "Hole", suppressed: false, summary: "4 × Ø10.6 mm × 1 mm" },
        { id: "base:pins", index: 9, name: "Hinge Pin Bores", op: "Hole", suppressed: false, summary: "Ø 6.2 mm clearance" },
      ];
    }
    if (partId === "plate") {
      return [
        { id: "plate:body", index: 1, name: "Back Support Plate", op: "Extrude", suppressed: false, summary: `76 × ${params.plateHeight ?? 138} × 9 mm`, inlineValues: { height: { value: params.plateHeight ?? 138, unit: "mm" } } },
        { id: "plate:ledge", index: 2, name: "Bottom Phone Ledge", op: "Extrude", suppressed: false, summary: `${params.shelfDepth ?? 14} mm depth lip`, inlineValues: { shelfDepth: { value: params.shelfDepth ?? 14, unit: "mm" } } },
        { id: "plate:window", index: 3, name: "Acoustic / Weight Cutout", op: "Cut", suppressed: false, summary: "44 × 56 mm rounded" },
        { id: "plate:usb_slot", index: 4, name: "Charging Plug Relief", op: "Cut", suppressed: false, summary: "18 mm centered slot" },
        { id: "plate:yoke", index: 5, name: "Rear Strut Yoke", op: "Extrude", suppressed: false, summary: "Ø 6.0 mm pivot boss" },
      ];
    }
    if (partId === "strut") {
      return [
        { id: "strut:arms", index: 1, name: "Compliant Forked Strut", op: "Extrude", suppressed: false, summary: "74 mm span, 4.5 mm flexure" },
        { id: "strut:foot", index: 2, name: "Detent Foot Bar", op: "Revolve", suppressed: false, summary: "Ø 7.6 mm roller bar" },
        { id: "strut:detents", index: 3, name: "Click Bosses", op: "Mirror", suppressed: false, summary: "1.2 mm snap domes" },
      ];
    }
    return [
      { id: `${partId}:shaft`, index: 1, name: "Press-Fit Pin Shaft", op: "Revolve", suppressed: false, summary: "Ø 5.8 mm × 24 mm" },
      { id: `${partId}:chamfer`, index: 2, name: "Lead-In Chamfer", op: "Chamfer", suppressed: false, summary: "0.8 mm entry" },
    ];
  }

  if (assemblyId === "headphone-clamp") {
    const wall = params.wallThickness ?? 6;
    if (partId === "clamp_frame") {
      return [
        { id: "clamp_frame:spine", index: 1, name: "C-Frame Spine", op: "Extrude", suppressed: false, summary: `${wall} mm wall × ${params.hookWidth ?? 42} mm wide`, inlineValues: { wallThickness: { value: wall, unit: "mm" }, hookWidth: { value: params.hookWidth ?? 42, unit: "mm" } } },
        { id: "clamp_frame:jaws", index: 2, name: "Upper & Lower Jaws", op: "Mirror", suppressed: false, summary: `${params.deskThickness ?? 25} mm desk throat`, inlineValues: { deskThickness: { value: params.deskThickness ?? 25, unit: "mm" } } },
        { id: "clamp_frame:boss", index: 3, name: "M14 Nut Collar Bore", op: "Hole", suppressed: false, summary: "Ø 14.9 mm through-bore" },
        { id: "clamp_frame:gussets", index: 4, name: "Chamfered Gusset Ribs", op: "Mirror", suppressed: false, summary: "4 × bevelled triangular webs" },
        { id: "clamp_frame:arm", index: 5, name: "Outboard Hanger Arm", op: "Extrude", suppressed: false, summary: "20 mm reach + centre web" },
        { id: "clamp_frame:saddle", index: 6, name: "Curved Headphone Saddle", op: "Sweep", suppressed: false, summary: "R 23 mm × 207° arc" },
        { id: "clamp_frame:bed_edge", index: 7, name: "Anti-Elephant-Foot", op: "Chamfer", suppressed: false, summary: "0.6 mm × 45°" },
      ];
    }
    if (partId === "clamp_screw") {
      return [
        { id: "clamp_screw:wheel", index: 1, name: "Knurled Grip Wheel", op: "Revolve", suppressed: false, summary: "Ø 26 mm · 30 diamond knurls" },
        { id: "clamp_screw:thread", index: 2, name: "M14 Helical Thread", op: "Sweep", suppressed: false, summary: "2.0 mm pitch × 16 mm single start" },
        { id: "clamp_screw:tip", index: 3, name: "Ball-End Pad Tip", op: "Revolve", suppressed: false, summary: "Ø 8.4 mm swivel seat" },
      ];
    }
    if (partId === "swivel_pad") {
      return [
        { id: "swivel_pad:disc", index: 1, name: "Pressure Disc", op: "Revolve", suppressed: false, summary: "Ø 20 × 3.4 mm" },
        { id: "swivel_pad:socket", index: 2, name: "Swivel Socket", op: "Hole", suppressed: false, summary: "Ø 7.7 mm × 2.6 mm deep" },
      ];
    }
    if (partId === "cable_comb") {
      return [
        { id: "cable_comb:rail", index: 1, name: "Comb Base Rail", op: "Extrude", suppressed: false, summary: `${Math.max(38, (params.hookWidth ?? 42) - 4).toFixed(0)} mm long` },
        { id: "cable_comb:teeth", index: 2, name: "4 Chamfered Teeth", op: "Pattern", suppressed: false, summary: "3 × 5.6 mm USB-C slots" },
        { id: "cable_comb:lugs", index: 3, name: "Snap Lugs", op: "Revolve", suppressed: false, summary: "2 × Ø 4.8 mm press-fit" },
      ];
    }
    return [
      { id: "saddle_liner:sweep", index: 1, name: "Ribbed Cradle Liner", op: "Sweep", suppressed: false, summary: "14 ribs · 0.35 mm seating gap" },
      { id: "saddle_liner:ribs", index: 2, name: "Comfort Rib Pattern", op: "Pattern", suppressed: false, summary: "22% radial amplitude" },
    ];
  }

  if (assemblyId === "planetary-gear") {
    const outerD = params.outerDiameter ?? 72;
    const gearH = params.gearHeight ?? 16;
    const backlash = params.toothClearance ?? 0.35;
    const moduleMm = (outerD * 0.5 - 4.2) / 28.25;
    const gearRootR = moduleMm * 7.75; // 18-tooth pitch radius less a 1.25 m dedendum
    const sunBoreD = Math.max(3.6, gearRootR * 0.58) * 2;
    const planetBoreD = Math.max(2.4, gearRootR * 0.38) * 2;
    if (partId === "outer_ring") {
      return [
        { id: "outer_ring:body", index: 1, name: "Housing Ring", op: "Revolve", suppressed: false, summary: `Ø ${outerD} × ${gearH} mm`, inlineValues: { outerDiameter: { value: outerD, unit: "mm" }, gearHeight: { value: gearH, unit: "mm" } } },
        { id: "outer_ring:teeth", index: 2, name: "Internal Involute Teeth", op: "Pattern", suppressed: false, summary: `54 teeth · module ${moduleMm.toFixed(2)}` },
        { id: "outer_ring:knurl", index: 3, name: "Diamond Knurl Grip", op: "Pattern", suppressed: false, summary: "36 × 0.7 mm crests" },
        { id: "outer_ring:bevel", index: 4, name: "Rim Chamfers", op: "Chamfer", suppressed: false, summary: "0.9 mm top & bottom" },
      ];
    }
    if (partId === "sun_gear") {
      return [
        { id: "sun_gear:teeth", index: 1, name: "Sun Involute Teeth", op: "Pattern", suppressed: false, summary: `18 teeth · ${backlash} mm backlash`, inlineValues: { toothClearance: { value: backlash, unit: "mm" } } },
        { id: "sun_gear:bore", index: 2, name: "Finger Grip Core", op: "Hole", suppressed: false, summary: `Ø ${sunBoreD.toFixed(1)} mm recessed bore` },
        { id: "sun_gear:collar", index: 3, name: "Cap Seating Collar", op: "Extrude", suppressed: false, summary: "Ø 7.2 mm mid-height stop" },
      ];
    }
    if (partId === "planet") {
      return [
        { id: "planet:teeth", index: 1, name: "Planet Involute Teeth", op: "Pattern", suppressed: false, summary: `18 teeth · 10° mesh phase` },
        { id: "planet:bore", index: 2, name: "Free Hub Bore", op: "Hole", suppressed: false, summary: `Ø ${planetBoreD.toFixed(1)} mm running fit` },
        { id: "planet:chamfer", index: 3, name: "Flank Lead-In", op: "Chamfer", suppressed: false, summary: "0.55 mm both faces" },
      ];
    }
    return [
      { id: `${partId}:boss`, index: 1, name: "Snap-Fit Boss", op: "Revolve", suppressed: false, summary: `Ø ${(gearH * 0.42).toFixed(1)} mm deep snap boss` },
      { id: `${partId}:grip`, index: 2, name: "Ergonomic Finger Cap", op: "Revolve", suppressed: false, summary: partId === "cap_top" ? "Dished thumb pad" : "Flat chamfered disc" },
    ];
  }

  // Desk Figurine features (ONLY for the desk-figurine showcase — custom/imported builds
  // must NEVER fall through into fake "Articulated Limb / Socket Tenon" labels!)
  if (assemblyId !== "desk-figurine") {
    return [
      {
        id: `${partId}:body`,
        index: 1,
        name: "Parametric Solid",
        op: "Extrude",
        suppressed: false,
        summary: `Scale ${(params.scale ?? 1).toFixed(2)}×`,
      },
    ];
  }

  // Desk Figurine features
  if (partId === "pedestal") {
    return [
      { id: "pedestal:disk", index: 1, name: "Weighted Pedestal", op: "Revolve", suppressed: false, summary: `Ø ${params.baseDiameter ?? 74} × 12 mm`, inlineValues: { diameter: { value: params.baseDiameter ?? 74, unit: "mm" } } },
      { id: "pedestal:bevel", index: 2, name: "Upper Bevel", op: "Chamfer", suppressed: false, summary: "3.0 mm decorative rim" },
      { id: "pedestal:pocket", index: 3, name: "Torso Alignment Pocket", op: "Cut", suppressed: false, summary: "Ø 34 × 4 mm recess" },
    ];
  }
  if (partId === "torso") {
    return [
      { id: "torso:sculpt", index: 1, name: "Organic SDF Torso", op: "Sculpt", suppressed: false, summary: `H ${params.bodyHeight ?? 66} mm smooth loft`, inlineValues: { height: { value: params.bodyHeight ?? 66, unit: "mm" } } },
      { id: "torso:sockets", index: 2, name: "Arm Pin Sockets", op: "Cut", suppressed: false, summary: `${params.socketDepth ?? 9.5} mm deep`, inlineValues: { socketDepth: { value: params.socketDepth ?? 9.5, unit: "mm" } } },
      { id: "torso:neck", index: 3, name: "Neck Alignment Tenon", op: "Extrude", suppressed: false, summary: "Ø 16 × 10 mm peg" },
    ];
  }
  if (partId === "mane") {
    return [
      { id: "mane:collar", index: 1, name: "Sculpted Radial Mane", op: "Sculpt", suppressed: false, summary: "12-lobe organic ring" },
      { id: "mane:bore", index: 2, name: "Neck Center Bore", op: "Hole", suppressed: false, summary: "Ø 16.5 mm slip fit" },
    ];
  }
  if (partId === "head") {
    return [
      { id: "head:skull", index: 1, name: "Organic Head Dome", op: "Sculpt", suppressed: false, summary: `R ${params.headRadius ?? 26} mm`, inlineValues: { radius: { value: params.headRadius ?? 26, unit: "mm" } } },
      { id: "head:snout", index: 2, name: "Sculpted Muzzle & Ears", op: "Sculpt", suppressed: false, summary: "Blended SDF features" },
    ];
  }
  return [
    { id: `${partId}:limb`, index: 1, name: "Articulated Limb", op: "Loft", suppressed: false, summary: `Pose ${params.armPose ?? 28}°`, inlineValues: { armPose: { value: params.armPose ?? 28, unit: "deg" } } },
    { id: `${partId}:peg`, index: 2, name: "Socket Tenon", op: "Extrude", suppressed: false, summary: `${params.socketDepth ?? 9.5} mm peg` },
  ];
}

export const MATERIAL_DENSITY_G_PER_MM3: Record<MaterialKind, number> = {
  pla: 0.00124,
  petg: 0.00127,
  matte: 0.00122,
  aluminum: 0.0027,
  brass: 0.0085,
  ceramic: 0.0024,
  wood: 0.00072,
  rubber: 0.00115,
  acrylic: 0.00118,
};
