// Helix Marble Run Tower — authored entirely in the public CAD DSL.
//
// Nothing here calls the Manifold API directly: this is the same `CustomAssemblySpec`
// payload the agent bridge pushes (`packages/agent-skill`), so a gallery example and an
// AI-authored model travel one code path.
//
// The spiral is a polar `repeat` of a single chute segment, and three numbers have to agree
// for the helix to close. At R = 46 mm a 10 deg step spans a 7.99 mm chord on the
// centreline but a 10.25 mm chord at the outer rail, so the segment is 10.8 mm long —
// anything shorter leaves a wedge-shaped gap that opens outward. The 1.5 mm rise per step
// then fixes the tilt at atan(1.5 / 7.99) = 10.6 deg, which leaves a 0.45 mm step down at
// each joint: in the direction of travel, so a marble rolls off it rather than into it.
//
// 36 steps is one turn and 54 mm of rise, and `repeat` is capped at 36 copies, so a
// two-turn module is two flights of the same primitive stacked 54 mm apart.

import type { CustomAssemblySpec } from "@/workers/protocol";

/** Yaw between two ramp segments: 36 segments per turn. */
const SEG_ANGLE = 10;
/** Copies in one flight — exactly one turn, and the `repeat` ceiling. */
const SEG_PER_FLIGHT = 36;
/** Rise per segment. 36 * 1.5 = 54 mm per turn. */
const SEG_RISE = 1.5;
/** Flights per module, stacked to make two whole turns. */
const FLIGHTS = 2;
/** Chute centreline radius. */
const R_CHUTE = 46;
/** atan(1.5 / 7.99). */
const SEG_TILT = 10.6;
/** Tangential segment length, over the 10.25 mm outer-edge chord so copies always overlap. */
const SEG_LEN = 10.8;

const TURN_RISE = SEG_PER_FLIGHT * SEG_RISE; // 54 mm
const COLUMN_H = FLIGHTS * TURN_RISE; // 108 mm — a whole number of turns, so modules stack
/** Local Z of the first ramp segment inside a module. */
const RAMP_LOCAL_Z = 8;

const BASE_H = 26;
const SPIGOT_H = 16;
const MODULE_A_Z0 = 26;
const MODULE_B_Z0 = MODULE_A_Z0 + COLUMN_H;
const TOWER_TOP = MODULE_B_Z0 + COLUMN_H;

/** Where the upper ramp ends — the hopper has to drop a marble right onto it. */
const LAST_SEG = FLIGHTS * SEG_PER_FLIGHT - 1;
const RUN_ENTRY_ANGLE = (LAST_SEG * SEG_ANGLE) % 360; // 350 deg == -10 deg
const RUN_ENTRY_RAD = (RUN_ENTRY_ANGLE * Math.PI) / 180;
const ENTRY_X = Number((R_CHUTE * Math.cos(RUN_ENTRY_RAD)).toFixed(2));
const ENTRY_Y = Number((R_CHUTE * Math.sin(RUN_ENTRY_RAD)).toFixed(2));

const CLAY = "#c4694b";
const SLATE = "#3e4652";
const AMBER = "#e3a04b";
const GLASS = "#7fb2d9";

/** One stackable tower module: hollow column, two-turn ramp, outer rail, spigot and socket. */
function towerModule(
  tag: string,
  group: string,
  label: string,
  z0: number,
): CustomAssemblySpec["primitives"] {
  const rampZ0 = z0 + RAMP_LOCAL_Z;
  return [
    {
      id: `${tag}_column`,
      name: `${label} Column`,
      kind: "cylinder",
      partGroup: group,
      position: [0, 0, z0 + COLUMN_H / 2],
      size: [40, 40, COLUMN_H],
      colorHex: CLAY,
      material: "pla",
    },
    {
      id: `${tag}_bore`,
      name: `${label} Core Bore`,
      kind: "cylinder",
      operation: "subtract",
      // Scoped to the column alone so the ramp, rail and spigot are untouched and the
      // top 12 mm stays solid under the spigot.
      targetIds: [`${tag}_column`],
      position: [0, 0, z0 + (COLUMN_H - 12) / 2 - 1],
      size: [26.2, 26.2, COLUMN_H - 10],
      colorHex: SLATE,
    },
    {
      id: `${tag}_spigot`,
      name: `${label} Stacking Spigot`,
      kind: "cylinder",
      partGroup: group,
      position: [0, 0, z0 + COLUMN_H + SPIGOT_H / 2 - 1],
      size: [25.6, 25.6, SPIGOT_H],
      colorHex: CLAY,
      material: "pla",
    },
    ...Array.from({ length: FLIGHTS }, (_, f) => {
      const flightZ = rampZ0 + f * TURN_RISE;
      return [
        {
          id: `${tag}_ramp${f}`,
          name: `${label} Spiral Chute (turn ${f + 1})`,
          kind: "box" as const,
          partGroup: group,
          position: [R_CHUTE, 0, flightZ] as [number, number, number],
          positionExpr: [String(R_CHUTE), "0", String(flightZ)] as [string, string, string],
          size: [26, SEG_LEN, 3] as [number, number, number],
          sizeExpr: ["chuteWidth + 2", String(SEG_LEN), "floorThickness"] as [string, string, string],
          rotationDeg: [SEG_TILT, 0, 0] as [number, number, number],
          repeat: { count: SEG_PER_FLIGHT, angleDeg: SEG_ANGLE, offsetMm: [0, 0, SEG_RISE] as [number, number, number] },
          colorHex: CLAY,
          material: "pla" as const,
        },
        {
          id: `${tag}_rail${f}`,
          name: `${label} Outer Rail (turn ${f + 1})`,
          kind: "box" as const,
          partGroup: group,
          position: [R_CHUTE + 13.5, 0, flightZ + 6] as [number, number, number],
          positionExpr: [
            `${R_CHUTE} + chuteWidth / 2 + 1.5`,
            "0",
            `${flightZ} + railHeight / 2`,
          ] as [string, string, string],
          size: [3, SEG_LEN, 12] as [number, number, number],
          sizeExpr: ["3", String(SEG_LEN), "railHeight"] as [string, string, string],
          rotationDeg: [SEG_TILT, 0, 0] as [number, number, number],
          repeat: { count: SEG_PER_FLIGHT, angleDeg: SEG_ANGLE, offsetMm: [0, 0, SEG_RISE] as [number, number, number] },
          colorHex: CLAY,
          material: "pla" as const,
        },
      ];
    }).flat(),
  ];
}

export const MARBLE_TOWER_SPEC: CustomAssemblySpec = {
  id: "marble-tower",
  title: "Helix Marble Run Tower",
  description:
    "A 330 mm four-body marble tower: a weighted catch bowl, two identical stackable spiral modules of two turns each, and a revolved hopper on a cantilever arm that drops a 16 mm marble onto the top of the run. Every joint is a 0.3 mm press fit, so it stacks without glue and the tallest body is 128 mm.",
  params: [
    { key: "chuteWidth", label: "Chute Width", value: 24, min: 18, max: 32, step: 1, unit: "mm", partId: "tower-a" },
    { key: "railHeight", label: "Rail Height", value: 12, min: 8, max: 18, step: 1, unit: "mm", partId: "tower-a" },
    { key: "floorThickness", label: "Chute Floor", value: 3, min: 2, max: 5, step: 0.5, unit: "mm", partId: "tower-a" },
    { key: "bowlDia", label: "Catch Bowl Ø", value: 150, min: 130, max: 190, step: 2, unit: "mm", partId: "base" },
    { key: "marbleDia", label: "Marble Ø", value: 16, min: 12, max: 20, step: 1, unit: "mm", partId: "marble" },
  ],
  primitives: [
    // ---- Catch bowl, hub and locating spigot ---------------------------------------
    {
      id: "base_body",
      name: "Catch Bowl",
      kind: "cylinder",
      partGroup: "base",
      position: [0, 0, BASE_H / 2],
      size: [150, 150, BASE_H],
      sizeExpr: ["bowlDia", "bowlDia", String(BASE_H)],
      colorHex: SLATE,
      material: "matte",
    },
    {
      id: "base_bowl_cut",
      name: "Bowl Cavity",
      kind: "cone",
      operation: "subtract",
      // Scoped to the bowl wall only — the hub is unioned afterwards and survives intact.
      targetIds: ["base_body"],
      position: [0, 0, 16],
      size: [130, 142, 22],
      sizeExpr: ["bowlDia - 20", "bowlDia - 8", "22"],
      colorHex: CLAY,
    },
    {
      id: "base_foot_recess",
      name: "Rubber Foot Recess",
      kind: "cylinder",
      operation: "subtract",
      targetIds: ["base_body"],
      position: [57, 0, 1],
      positionExpr: ["bowlDia / 2 - 18", "0", "1"],
      size: [13, 13, 2.4],
      repeat: { count: 3, angleDeg: 120 },
      colorHex: CLAY,
    },
    {
      id: "base_hub",
      name: "Bowl Hub",
      kind: "cylinder",
      partGroup: "base",
      position: [0, 0, 13],
      size: [52, 52, BASE_H],
      colorHex: SLATE,
      material: "matte",
    },
    {
      id: "base_spigot",
      name: "Bowl Spigot",
      kind: "cylinder",
      partGroup: "base",
      position: [0, 0, MODULE_A_Z0 + SPIGOT_H / 2 - 1],
      size: [25.6, 25.6, SPIGOT_H + 2],
      colorHex: SLATE,
      material: "matte",
    },

    // ---- Two identical stackable spiral modules ------------------------------------
    ...towerModule("ta", "tower-a", "Tower Module A", MODULE_A_Z0),
    ...towerModule("tb", "tower-b", "Tower Module B", MODULE_B_Z0),

    // ---- Revolved hopper on a cantilever arm ---------------------------------------
    {
      id: "hopper_collar",
      name: "Hopper Collar",
      kind: "cylinder",
      partGroup: "hopper",
      position: [0, 0, TOWER_TOP + 14],
      size: [46, 46, 32],
      colorHex: AMBER,
      material: "pla",
    },
    {
      id: "hopper_collar_socket",
      name: "Collar Socket",
      kind: "cylinder",
      operation: "subtract",
      targetIds: ["hopper_collar"],
      position: [0, 0, TOWER_TOP + 6.5],
      size: [26.2, 26.2, 19],
      colorHex: SLATE,
    },
    {
      id: "hopper_arm",
      name: "Hopper Arm",
      kind: "box",
      partGroup: "hopper",
      position: [
        Number((ENTRY_X * 0.72).toFixed(2)),
        Number((ENTRY_Y * 0.72).toFixed(2)),
        TOWER_TOP + 27,
      ],
      size: [66, 26, 6],
      rotationDeg: [0, 0, -SEG_ANGLE],
      colorHex: AMBER,
      material: "pla",
    },
    {
      id: "hopper_funnel",
      name: "Hopper Funnel",
      kind: "revolve_profile",
      partGroup: "hopper",
      position: [ENTRY_X, ENTRY_Y, TOWER_TOP + 59],
      size: [88, 88, 58],
      // [radius, z] pairs: Ø22 inner spout (clears a 20 mm marble), 3.8 mm wall throughout.
      profile2d: [
        [11, 0],
        [11, 26],
        [40, 58],
        [43.3, 58],
        [14.3, 24],
        [14.3, 0],
      ],
      colorHex: AMBER,
      material: "pla",
    },
    {
      id: "hopper_drop",
      name: "Arm Drop Hole",
      kind: "cylinder",
      operation: "subtract",
      targetIds: ["hopper"],
      position: [ENTRY_X, ENTRY_Y, TOWER_TOP + 27],
      size: [24, 24, 12],
      colorHex: SLATE,
    },

    // ---- Off-the-shelf marble ------------------------------------------------------
    {
      id: "marble",
      name: "Glass Marble Ø16 mm",
      kind: "sphere",
      process: "buy",
      position: [ENTRY_X, ENTRY_Y, MODULE_B_Z0 + RAMP_LOCAL_Z + LAST_SEG * SEG_RISE + 10],
      positionExpr: [
        String(ENTRY_X),
        String(ENTRY_Y),
        `${MODULE_B_Z0 + RAMP_LOCAL_Z + LAST_SEG * SEG_RISE} + floorThickness / 2 + marbleDia / 2`,
      ],
      size: [16, 16, 16],
      sizeExpr: ["marbleDia", "marbleDia", "marbleDia"],
      colorHex: GLASS,
      material: "acrylic",
    },
  ],
};

export default MARBLE_TOWER_SPEC;
