// Articulated Desk Lamp — a four-link arm whose joints are declared, not drawn.
//
// The other two gallery specs are static assemblies. This one exists to exercise
// `CustomAssemblySpec.joints`: three `hinge` entries turn the shoulder, elbow and head into
// live sliders in the viewport, so the lamp can be posed after it is built rather than only
// re-parameterised. Everything else is ordinary DSL — boxes for the links, cylinders for the
// pivot eyes, one `revolve_profile` for the shade.
//
// The link geometry is laid out from three pivot points computed below, so the printed eyes
// and the declared `pivotMm` can never drift apart.

import type { CustomAssemblySpec } from "@/workers/protocol";

type Vec3 = [number, number, number];

const round1 = (n: number) => Number(n.toFixed(1));
const mid = (a: Vec3, b: Vec3): Vec3 => [round1((a[0] + b[0]) / 2), round1((a[1] + b[1]) / 2), round1((a[2] + b[2]) / 2)];

/** A link rising at `tiltDeg` from vertical toward +Y. Rotating a body by -tilt about X does it. */
function along(from: Vec3, length: number, tiltDeg: number): Vec3 {
  const t = (tiltDeg * Math.PI) / 180;
  return [from[0], round1(from[1] + length * Math.sin(t)), round1(from[2] + length * Math.cos(t))];
}

const SHOULDER: Vec3 = [0, 0, 52];
const LOWER_LEN = 125;
const LOWER_TILT = 22;
const ELBOW = along(SHOULDER, LOWER_LEN, LOWER_TILT);

const UPPER_LEN = 105;
const UPPER_TILT = 122; // past horizontal, so the upper link reaches forward and down
const HEAD = along(ELBOW, UPPER_LEN, UPPER_TILT);

/** Shade axis tilt: the cone hangs 25 deg off vertical, mouth down. */
const SHADE_TILT = 25;
const SHADE_LEN = 62;
const SHADE_AX: Vec3 = [
  0,
  -Math.sin((SHADE_TILT * Math.PI) / 180),
  Math.cos((SHADE_TILT * Math.PI) / 180),
];
/** `revolve_profile` is centred on its own bbox, so the neck sits half a length up the axis. */
const SHADE_CENTRE: Vec3 = [
  0,
  round1(HEAD[1] - (SHADE_LEN / 2) * SHADE_AX[1]),
  round1(HEAD[2] - (SHADE_LEN / 2) * SHADE_AX[2]),
];
const PUCK_CENTRE: Vec3 = [
  0,
  round1(HEAD[1] - (SHADE_LEN - 14) * SHADE_AX[1]),
  round1(HEAD[2] - (SHADE_LEN - 14) * SHADE_AX[2]),
];

const GRAPHITE = "#3e4652";
const SAND = "#d8c7a6";
const COPPER = "#b5733f";
const STEEL = "#9aa3ad";
const WARM = "#ffd39b";

/** Cone shade: mouth at z = 0, neck at z = 62, 3.1 mm wall. */
const SHADE_PROFILE: Array<[number, number]> = [
  [56, 0],
  [12, 56],
  [12, 62],
  [8, 62],
  [8, 56],
  [52, 0],
];

export const JOINTED_DESK_LAMP_SPEC: CustomAssemblySpec = {
  id: "jointed-desk-lamp",
  title: "Articulated Desk Lamp",
  description:
    "A 170 mm reach desk lamp in four printed bodies on three M6 pivots: a weighted Ø150 base with a yoke, a single-bar lower link, a forked upper link that straddles it, and a revolved cone shade. The shoulder, elbow and head are declared hinges, so the pose is a slider rather than a re-print.",
  params: [
    { key: "baseDia", label: "Base Ø", value: 150, min: 130, max: 190, step: 2, unit: "mm", partId: "base" },
    { key: "baseThickness", label: "Base Thickness", value: 20, min: 14, max: 28, step: 1, unit: "mm", partId: "base" },
    { key: "pivotBore", label: "Pivot Bore", value: 6.4, min: 5, max: 8.5, step: 0.1, unit: "mm", partId: "lower-arm" },
    { key: "linkWidth", label: "Link Width", value: 15, min: 12, max: 20, step: 0.5, unit: "mm", partId: "lower-arm" },
  ],
  primitives: [
    // ---- Weighted base and shoulder yoke -------------------------------------------
    {
      id: "base_disc",
      name: "Base Disc",
      kind: "cylinder",
      partGroup: "base",
      position: [0, 0, 10],
      size: [150, 150, 20],
      sizeExpr: ["baseDia", "baseDia", "baseThickness"],
      positionExpr: ["0", "0", "baseThickness / 2"],
      colorHex: GRAPHITE,
      material: "matte",
    },
    {
      id: "base_weight_pocket",
      name: "Steel Weight Pocket",
      kind: "cylinder",
      operation: "subtract",
      targetIds: ["base_disc"],
      position: [0, 0, 5],
      size: [104, 104, 11],
      colorHex: COPPER,
    },
    {
      id: "base_cable_slot",
      name: "Cable Exit",
      kind: "box",
      operation: "subtract",
      targetIds: ["base_disc"],
      position: [0, -68, 7],
      positionExpr: ["0", "-68", "baseThickness / 2 - 3"],
      size: [13, 40, 7],
      colorHex: COPPER,
    },
    {
      id: "base_yoke",
      name: "Shoulder Yoke",
      kind: "box",
      partGroup: "base",
      position: [13.5, 0, 39.5],
      // Anchored 4 mm below the disc top so the yoke stays buried whatever the thickness slider does.
      positionExpr: ["13.5", "0", "(baseThickness + 59) / 2"],
      size: [11, 30, 47],
      sizeExpr: ["11", "30", "67 - baseThickness"],
      repeat: { count: 2, offsetMm: [-27, 0, 0] },
      colorHex: GRAPHITE,
      material: "matte",
    },
    {
      id: "base_yoke_eye",
      name: "Shoulder Yoke Eye",
      kind: "cylinder",
      partGroup: "base",
      position: [13.5, SHOULDER[1], SHOULDER[2]],
      size: [30, 30, 11],
      rotationDeg: [0, 90, 0],
      repeat: { count: 2, offsetMm: [-27, 0, 0] },
      colorHex: GRAPHITE,
      material: "matte",
    },
    {
      id: "base_shoulder_bore",
      name: "Shoulder Bore",
      kind: "cylinder",
      operation: "subtract",
      targetIds: ["base"],
      position: SHOULDER,
      size: [6.4, 6.4, 70],
      sizeExpr: ["pivotBore", "pivotBore", "70"],
      rotationDeg: [0, 90, 0],
      colorHex: COPPER,
    },

    // ---- Lower link: one bar, captured inside the base yoke -------------------------
    {
      id: "la_bar",
      name: "Lower Link",
      kind: "box",
      partGroup: "lower-arm",
      position: mid(SHOULDER, ELBOW),
      size: [15, 18, LOWER_LEN],
      sizeExpr: ["linkWidth", "18", String(LOWER_LEN)],
      rotationDeg: [-LOWER_TILT, 0, 0],
      bevel: 2,
      colorHex: SAND,
      material: "pla",
    },
    {
      id: "la_eye_lo",
      name: "Lower Link Shoulder Eye",
      kind: "cylinder",
      partGroup: "lower-arm",
      position: SHOULDER,
      size: [22, 22, 15],
      sizeExpr: ["22", "22", "linkWidth"],
      rotationDeg: [0, 90, 0],
      colorHex: SAND,
      material: "pla",
    },
    {
      id: "la_eye_hi",
      name: "Lower Link Elbow Eye",
      kind: "cylinder",
      partGroup: "lower-arm",
      position: ELBOW,
      size: [22, 22, 15],
      sizeExpr: ["22", "22", "linkWidth"],
      rotationDeg: [0, 90, 0],
      colorHex: SAND,
      material: "pla",
    },
    {
      id: "la_bore_lo",
      name: "Lower Link Shoulder Bore",
      kind: "cylinder",
      operation: "subtract",
      targetIds: ["lower-arm"],
      position: SHOULDER,
      size: [6.4, 6.4, 40],
      sizeExpr: ["pivotBore", "pivotBore", "40"],
      rotationDeg: [0, 90, 0],
      colorHex: COPPER,
    },
    {
      id: "la_bore_hi",
      name: "Lower Link Elbow Bore",
      kind: "cylinder",
      operation: "subtract",
      targetIds: ["lower-arm"],
      position: ELBOW,
      size: [6.4, 6.4, 40],
      sizeExpr: ["pivotBore", "pivotBore", "40"],
      rotationDeg: [0, 90, 0],
      colorHex: COPPER,
    },

    // ---- Upper link: a fork that straddles the lower bar ---------------------------
    {
      id: "ua_tang",
      name: "Upper Link Tang",
      kind: "box",
      partGroup: "upper-arm",
      position: [12, mid(ELBOW, HEAD)[1], mid(ELBOW, HEAD)[2]],
      size: [7, 16, UPPER_LEN],
      rotationDeg: [-UPPER_TILT, 0, 0],
      bevel: 1.6,
      repeat: { count: 2, offsetMm: [-24, 0, 0] },
      colorHex: SAND,
      material: "pla",
    },
    {
      id: "ua_eye_lo",
      name: "Upper Link Elbow Eye",
      kind: "cylinder",
      partGroup: "upper-arm",
      position: [12, ELBOW[1], ELBOW[2]],
      size: [20, 20, 7],
      rotationDeg: [0, 90, 0],
      repeat: { count: 2, offsetMm: [-24, 0, 0] },
      colorHex: SAND,
      material: "pla",
    },
    {
      id: "ua_eye_hi",
      name: "Upper Link Head Eye",
      kind: "cylinder",
      partGroup: "upper-arm",
      position: [12, HEAD[1], HEAD[2]],
      size: [20, 20, 7],
      rotationDeg: [0, 90, 0],
      repeat: { count: 2, offsetMm: [-24, 0, 0] },
      colorHex: SAND,
      material: "pla",
    },
    {
      id: "ua_bore_lo",
      name: "Upper Link Elbow Bore",
      kind: "cylinder",
      operation: "subtract",
      targetIds: ["upper-arm"],
      position: ELBOW,
      size: [6.4, 6.4, 46],
      sizeExpr: ["pivotBore", "pivotBore", "46"],
      rotationDeg: [0, 90, 0],
      colorHex: COPPER,
    },
    {
      id: "ua_bore_hi",
      name: "Upper Link Head Bore",
      kind: "cylinder",
      operation: "subtract",
      targetIds: ["upper-arm"],
      position: HEAD,
      size: [6.4, 6.4, 46],
      sizeExpr: ["pivotBore", "pivotBore", "46"],
      rotationDeg: [0, 90, 0],
      colorHex: COPPER,
    },

    // ---- Head: revolved cone shade on a single tongue -------------------------------
    {
      id: "head_shade",
      name: "Cone Shade",
      kind: "revolve_profile",
      partGroup: "head",
      position: SHADE_CENTRE,
      size: [112, 112, SHADE_LEN],
      rotationDeg: [SHADE_TILT, 0, 0],
      profile2d: SHADE_PROFILE,
      colorHex: COPPER,
      material: "matte",
    },
    {
      id: "head_eye",
      name: "Head Pivot Eye",
      kind: "cylinder",
      partGroup: "head",
      position: HEAD,
      size: [22, 22, 15],
      sizeExpr: ["22", "22", "linkWidth"],
      rotationDeg: [0, 90, 0],
      colorHex: COPPER,
      material: "matte",
    },
    {
      id: "head_bore",
      name: "Head Pivot Bore",
      kind: "cylinder",
      operation: "subtract",
      targetIds: ["head"],
      position: HEAD,
      size: [6.4, 6.4, 40],
      sizeExpr: ["pivotBore", "pivotBore", "40"],
      rotationDeg: [0, 90, 0],
      colorHex: WARM,
    },

    // ---- Off-the-shelf hardware -----------------------------------------------------
    {
      id: "pin_shoulder",
      name: "M6 x 45 Pivot Bolt",
      kind: "cylinder",
      process: "buy",
      position: SHOULDER,
      size: [6, 6, 45],
      rotationDeg: [0, 90, 0],
      colorHex: STEEL,
      material: "aluminum",
    },
    {
      id: "pin_elbow",
      name: "M6 x 40 Pivot Bolt",
      kind: "cylinder",
      process: "buy",
      position: ELBOW,
      size: [6, 6, 40],
      rotationDeg: [0, 90, 0],
      colorHex: STEEL,
      material: "aluminum",
    },
    {
      id: "pin_head",
      name: "M6 x 40 Head Bolt",
      kind: "cylinder",
      process: "buy",
      position: HEAD,
      size: [6, 6, 40],
      rotationDeg: [0, 90, 0],
      colorHex: STEEL,
      material: "aluminum",
    },
    {
      id: "base_weight",
      name: "Ø100 x 10 mm Aluminium Weight",
      kind: "cylinder",
      process: "buy",
      position: [0, 0, 5],
      size: [100, 100, 10],
      colorHex: STEEL,
      material: "aluminum",
    },
    {
      id: "led_puck",
      name: "Ø50 mm COB LED Module",
      kind: "cylinder",
      process: "buy",
      position: PUCK_CENTRE,
      size: [50, 50, 9],
      rotationDeg: [SHADE_TILT, 0, 0],
      colorHex: WARM,
      material: "acrylic",
    },
  ],
  joints: [
    {
      id: "shoulder",
      label: "Shoulder",
      partId: "lower-arm",
      parentPartId: "base",
      kind: "hinge",
      axis: [1, 0, 0],
      pivotMm: SHOULDER,
      minVal: -35,
      maxVal: 35,
      defaultVal: 0,
      unit: "deg",
    },
    {
      id: "elbow",
      label: "Elbow",
      partId: "upper-arm",
      parentPartId: "lower-arm",
      kind: "hinge",
      axis: [1, 0, 0],
      pivotMm: ELBOW,
      minVal: -60,
      maxVal: 45,
      defaultVal: 0,
      unit: "deg",
    },
    {
      id: "head",
      label: "Shade Tilt",
      partId: "head",
      parentPartId: "upper-arm",
      kind: "hinge",
      axis: [1, 0, 0],
      pivotMm: HEAD,
      minVal: -55,
      maxVal: 55,
      defaultVal: 0,
      unit: "deg",
    },
  ],
};

export default JOINTED_DESK_LAMP_SPEC;
