// Hex Palace Lantern — a six-sided desk lantern authored in the public CAD DSL.
//
// Three declarative techniques carry the whole look:
//   * `revolve_profile` turns the pagoda canopy and the finial knob, so the swept eave is a
//     real surface of revolution rather than a stack of cones;
//   * one polar `repeat` of a single slat makes the 30-slat diffuser cage, and the three
//     torus bands threaded through it are a second `repeat` of one primitive;
//   * a `helical_thread` cuts the M12 socket in the canopy apex that the finial screws into,
//     which is the same primitive used for the stud — so the fit is defined once.
//
// Everything above the plinth lifts off in reverse order, and no body needs supports.

import type { CustomAssemblySpec, CustomPrimitiveSpec } from "@/workers/protocol";

/** Flat-top hexagon of circumradius `r`, as `[x, y]` pairs. */
function hexagon(r: number): Array<[number, number]> {
  return Array.from({ length: 6 }, (_, i) => {
    const a = (i * Math.PI) / 3;
    return [Number((r * Math.cos(a)).toFixed(3)), Number((r * Math.sin(a)).toFixed(3))] as [number, number];
  });
}

/** Regular n-gon standing in for a circle inside an `extrude_polygon` hole loop. */
function circle(r: number, segments = 48): Array<[number, number]> {
  return Array.from({ length: segments }, (_, i) => {
    const a = (i / segments) * Math.PI * 2;
    return [Number((r * Math.cos(a)).toFixed(3)), Number((r * Math.sin(a)).toFixed(3))] as [number, number];
  });
}

const PLINTH_R = 62;
const PLINTH_H = 11;
const STEP_R = 54;
const STEP_H = 8;
const BASE_TOP = PLINTH_H + STEP_H; // 19

const RING_R = 58;
const RING_BORE_R = 46.2;
const RING_H = 9;
const POST_H = 118;

const DRUM_Z0 = BASE_TOP + RING_H; // 28
const DRUM_H = POST_H; // the drum exactly fills the gap between the two rings
const DRUM_R = 45.8; // 0.4 mm inside the ring bore
const SLAT_R = 43.8;

const UPPER_RING_Z = DRUM_Z0 + DRUM_H; // 146
const FRAME_TOP = UPPER_RING_Z + RING_H; // 155

const LACQUER = "#9c3f36";
const GILT = "#c9a227";
const RICE = "#f0e4cb";
const EMBER = "#ffb459";

/**
 * Canopy section, revolved in one pass: the threaded finial boss, the swept upper surface
 * down to the eave, a 4 mm lip, and the inner surface back to a Ø9.2 pilot bore. Modelling
 * the boss as part of the profile instead of unioning a cylinder on top keeps the apex a
 * single surface of revolution — no coincident faces for the kernel to trip over.
 */
const CANOPY_PROFILE: Array<[number, number]> = [
  [4.6, 50],
  [11.5, 50],
  [11.5, 33.1],
  [26, 29],
  [40, 23],
  [52, 16.5],
  [64, 11],
  [73, 9.5],
  [80, 14],
  [80, 10],
  [73, 5.5],
  [64, 6.5],
  [52, 11.5],
  [40, 18],
  [26, 23.5],
  [4.6, 28.6],
];

/** Turned finial: a stepped knob above the M12 stud. */
const FINIAL_PROFILE: Array<[number, number]> = [
  [0, 0],
  [11, 0],
  [11, 4],
  [7, 7],
  [13, 13],
  [13, 19],
  [8, 25],
  [4, 31],
  [0, 33],
];

/** Six corner posts from one polar repeat, so `postWidth` stays a single slider. */
const CORNER_POSTS: CustomPrimitiveSpec = {
  id: "frame_post",
  name: "Corner Post",
  kind: "box",
  partGroup: "frame",
  position: [51.3, 0, DRUM_Z0 + POST_H / 2],
  // Always 1.0 mm clear of the diffuser drum, whatever the slider does to the width.
  positionExpr: [`${DRUM_R + 1} + postWidth / 2`, "0", String(DRUM_Z0 + POST_H / 2)],
  size: [9, 9, POST_H],
  sizeExpr: ["postWidth", "postWidth", String(POST_H)],
  bevel: 1.2,
  repeat: { count: 6, angleDeg: 60 },
  colorHex: LACQUER,
  material: "pla",
};

export const PALACE_LANTERN_SPEC: CustomAssemblySpec = {
  id: "palace-lantern",
  title: "Hex Palace Lantern",
  description:
    "A 220 mm palace lantern in five printed bodies: a vented hex plinth with an LED tealight well, a lacquer-red six-post frame, a 30-slat diffuser cage banded with three rings, a revolved pagoda canopy, and a finial that screws into a printed M12 thread. It lifts apart without tools and no body needs supports.",
  params: [
    { key: "drumHeight", label: "Diffuser Height", value: DRUM_H, min: 90, max: 150, step: 2, unit: "mm", partId: "shade" },
    { key: "postWidth", label: "Post Width", value: 9, min: 6, max: 14, step: 0.5, unit: "mm", partId: "frame" },
    { key: "wellDepth", label: "Tealight Well", value: 13, min: 8, max: 18, step: 1, unit: "mm", partId: "base" },
  ],
  primitives: [
    // ---- Stepped hex plinth ---------------------------------------------------------
    {
      id: "plinth",
      name: "Lower Plinth",
      kind: "extrude_polygon",
      partGroup: "base",
      position: [0, 0, PLINTH_H / 2],
      size: [PLINTH_R * 2, PLINTH_R * 2, PLINTH_H],
      profile2d: hexagon(PLINTH_R),
      colorHex: LACQUER,
      material: "matte",
    },
    {
      id: "plinth_step",
      name: "Plinth Step",
      kind: "extrude_polygon",
      partGroup: "base",
      position: [0, 0, PLINTH_H + STEP_H / 2],
      size: [STEP_R * 2, STEP_R * 2, STEP_H],
      profile2d: hexagon(STEP_R),
      colorHex: LACQUER,
      material: "matte",
    },
    {
      id: "tealight_well",
      name: "LED Tealight Well",
      kind: "cylinder",
      operation: "subtract",
      targetIds: ["base"],
      position: [0, 0, BASE_TOP - 6.5],
      size: [40, 40, 13],
      sizeExpr: ["40", "40", "wellDepth"],
      colorHex: EMBER,
    },
    {
      id: "base_vent",
      name: "Convection Slot",
      kind: "box",
      operation: "subtract",
      targetIds: ["plinth_step"],
      position: [37, 0, BASE_TOP - 3],
      size: [56, 7, 6],
      repeat: { count: 6, angleDeg: 60 },
      colorHex: EMBER,
    },
    {
      id: "base_lift_relief",
      name: "Underside Relief",
      kind: "extrude_polygon",
      operation: "subtract",
      targetIds: ["plinth"],
      position: [0, 0, 1.6],
      size: [106, 106, 4],
      profile2d: hexagon(PLINTH_R - 9),
      colorHex: EMBER,
    },

    // ---- Post frame: two hex rings joined by six repeated posts ---------------------
    {
      id: "frame_ring_lo",
      name: "Lower Ring",
      kind: "extrude_polygon",
      partGroup: "frame",
      position: [0, 0, BASE_TOP + RING_H / 2],
      size: [RING_R * 2, RING_R * 2, RING_H],
      profile2d: hexagon(RING_R),
      holes2d: [circle(RING_BORE_R)],
      colorHex: LACQUER,
      material: "pla",
    },
    CORNER_POSTS,
    {
      id: "frame_ring_hi",
      name: "Upper Ring",
      kind: "extrude_polygon",
      partGroup: "frame",
      position: [0, 0, UPPER_RING_Z + RING_H / 2],
      size: [RING_R * 2, RING_R * 2, RING_H],
      profile2d: hexagon(RING_R),
      holes2d: [circle(RING_BORE_R)],
      colorHex: LACQUER,
      material: "pla",
    },
    {
      id: "frame_seat",
      name: "Plinth Register",
      kind: "extrude_polygon",
      operation: "subtract",
      targetIds: ["frame_ring_lo"],
      position: [0, 0, BASE_TOP],
      size: [STEP_R * 2, STEP_R * 2, 8],
      // 0.35 mm proud of the plinth step — the slip fit used across the gallery.
      profile2d: hexagon(STEP_R + 0.35),
      colorHex: EMBER,
    },

    // ---- Diffuser cage: 30 slats, two rims and three banding rings -----------------
    {
      id: "shade_rim_lo",
      name: "Diffuser Lower Rim",
      kind: "cylinder",
      partGroup: "shade",
      position: [0, 0, DRUM_Z0 + 2.5],
      size: [DRUM_R * 2, DRUM_R * 2, 5],
      colorHex: RICE,
      material: "acrylic",
    },
    {
      id: "shade_rim_hi",
      name: "Diffuser Upper Rim",
      kind: "cylinder",
      partGroup: "shade",
      position: [0, 0, DRUM_Z0 + DRUM_H - 2.5],
      positionExpr: ["0", "0", `${DRUM_Z0} + drumHeight - 2.5`],
      size: [DRUM_R * 2, DRUM_R * 2, 5],
      colorHex: RICE,
      material: "acrylic",
    },
    {
      id: "shade_rim_bore",
      name: "Rim Bore",
      kind: "cylinder",
      operation: "subtract",
      targetIds: ["shade_rim_lo", "shade_rim_hi"],
      position: [0, 0, DRUM_Z0 + DRUM_H / 2],
      positionExpr: ["0", "0", `${DRUM_Z0} + drumHeight / 2`],
      size: [84, 84, DRUM_H + 8],
      sizeExpr: ["84", "84", "drumHeight + 8"],
      colorHex: EMBER,
    },
    {
      id: "shade_slat",
      name: "Diffuser Slat",
      kind: "box",
      partGroup: "shade",
      position: [SLAT_R, 0, DRUM_Z0 + DRUM_H / 2],
      positionExpr: [String(SLAT_R), "0", `${DRUM_Z0} + drumHeight / 2`],
      size: [3.8, 5, DRUM_H - 10],
      sizeExpr: ["3.8", "5", "drumHeight - 10"],
      repeat: { count: 30, angleDeg: 12 },
      colorHex: RICE,
      material: "acrylic",
    },
    {
      id: "shade_band",
      name: "Banding Ring",
      kind: "torus",
      partGroup: "shade",
      position: [0, 0, DRUM_Z0 + DRUM_H / 4],
      positionExpr: ["0", "0", `${DRUM_Z0} + drumHeight / 4`],
      size: [91.2, 91.2, 4.4],
      repeat: { count: 3, offsetMm: [0, 0, (DRUM_H - 10) / 4] },
      colorHex: RICE,
      material: "acrylic",
    },

    // ---- Revolved pagoda canopy -----------------------------------------------------
    {
      id: "canopy",
      name: "Pagoda Canopy",
      kind: "revolve_profile",
      partGroup: "canopy",
      // Profile z = 0 lands 2 mm above the upper ring, so the eave overhangs the cage.
      position: [0, 0, FRAME_TOP + 29.75],
      size: [160, 160, 44.5],
      profile2d: CANOPY_PROFILE,
      colorHex: LACQUER,
      material: "matte",
    },
    {
      id: "canopy_rib",
      name: "Canopy Locating Rib",
      kind: "box",
      partGroup: "canopy",
      // Six ribs drop into the upper ring's bore with 0.7 mm clearance and centre the
      // canopy; their tops finish 1.2 mm inside the canopy skin, so the union is a clean
      // transversal intersection rather than a grazing one.
      position: [42.5, 0, UPPER_RING_Z + 15],
      size: [6, 10, 30],
      repeat: { count: 6, angleDeg: 60 },
      colorHex: LACQUER,
      material: "matte",
    },
    {
      id: "canopy_apex_thread",
      name: "Finial Thread M12",
      kind: "helical_thread",
      operation: "subtract",
      targetIds: ["canopy"],
      position: [0, 0, FRAME_TOP + 45.5],
      size: [12.6, 12.6, 17],
      pitchMm: 2,
      colorHex: EMBER,
    },

    // ---- Threaded finial ------------------------------------------------------------
    {
      id: "finial_stud",
      name: "Finial Stud M12",
      kind: "helical_thread",
      partGroup: "finial",
      position: [0, 0, FRAME_TOP + 45.5],
      size: [12, 12, 15],
      pitchMm: 2,
      colorHex: GILT,
      material: "petg",
    },
    {
      id: "finial_knob",
      name: "Finial Knob",
      kind: "revolve_profile",
      partGroup: "finial",
      position: [0, 0, FRAME_TOP + 68.5],
      size: [26, 26, 33],
      profile2d: FINIAL_PROFILE,
      colorHex: GILT,
      material: "petg",
    },

    // ---- Off-the-shelf light source -------------------------------------------------
    {
      id: "tealight",
      name: "Flameless LED Tealight Ø38 mm",
      kind: "cylinder",
      process: "buy",
      position: [0, 0, BASE_TOP - 6.5],
      size: [38, 38, 12],
      colorHex: EMBER,
      material: "acrylic",
    },
  ],
};

export default PALACE_LANTERN_SPEC;
