import * as THREE from "three";

/**
 * Real planetary gear-train kinematics for the Planetary Gear Fidget Bearing.
 *
 * The train is 12 / 12 / 36 (sun / planet / ring) with the ring held stationary. Willis'
 * equation for a fixed ring gives:
 *
 *   carrier:  w_c = w_s * Zs / (Zs + Zr)  =  w_s / 4
 *   planet:   w_p = -2 * w_c              = -w_s / 2
 *
 * which checks out against the sun-planet mesh: (w_s - w_c) / (w_p - w_c) = -Zp / Zs = -1.
 */
export const SUN_TEETH = 12;
export const PLANET_TEETH = 12;
export const RING_TEETH = SUN_TEETH + 2 * PLANET_TEETH;

export const CARRIER_RATIO = SUN_TEETH / (SUN_TEETH + RING_TEETH); // 0.25
export const PLANET_RATIO = -2 * CARRIER_RATIO; // -0.5

/** Bodies that turn with the sun gear: the sun itself and both snap-fit finger caps. */
const SUN_LOCKED = new Set(["sun_gear", "cap_top", "cap_bottom"]);

const scratchOrbit = new THREE.Matrix4();
const scratchSpin = new THREE.Matrix4();
const scratchFromCenter = new THREE.Matrix4();
const scratchCenter = new THREE.Vector3();

/**
 * Rotation that carries one body of the train from its assembled pose to its pose at a
 * given sun angle, as a pre-multiplier (world-space, about the bearing axis at the origin).
 *
 * A planet both orbits the sun (carrier) and spins about its own axis. Orbiting already
 * carries the body's own orientation around with it, so the extra self-spin applied here is
 * the planet's absolute rotation minus the carrier's: `w_p - w_c = -0.75 * w_s`.
 *
 * `out` is written in place and returned; `assembledMat` is only read, for the planet centre.
 */
export function planetaryTrainDelta(
  bodyId: string,
  sunAngleRad: number,
  assembledMat: THREE.Matrix4,
  out: THREE.Matrix4,
): THREE.Matrix4 {
  out.identity();
  if (bodyId === "outer_ring") return out;

  if (SUN_LOCKED.has(bodyId)) {
    return out.makeRotationZ(sunAngleRad);
  }

  if (bodyId.startsWith("planet")) {
    // The planet's own centre comes straight out of its assembled transform.
    scratchCenter.setFromMatrixPosition(assembledMat);
    const carrier = sunAngleRad * CARRIER_RATIO;
    const selfSpin = sunAngleRad * (PLANET_RATIO - CARRIER_RATIO);
    out
      .makeTranslation(-scratchCenter.x, -scratchCenter.y, 0)
      .premultiply(scratchSpin.makeRotationZ(selfSpin))
      .premultiply(scratchFromCenter.makeTranslation(scratchCenter.x, scratchCenter.y, 0))
      .premultiply(scratchOrbit.makeRotationZ(carrier));
  }

  return out;
}

/** Full world matrix of one body of the train at a given sun angle. */
export function planetaryTrainMatrix(
  bodyId: string,
  sunAngleRad: number,
  assembledMat: THREE.Matrix4,
  out: THREE.Matrix4,
): THREE.Matrix4 {
  planetaryTrainDelta(bodyId, sunAngleRad, assembledMat, out);
  return out.multiply(assembledMat);
}

/** Readout line for the Try it "Spin Gears" scene, in rpm. */
export function planetaryReadout(sunRpm: number): string {
  const carrier = sunRpm * CARRIER_RATIO;
  const planet = sunRpm * PLANET_RATIO;
  return `Sun ${sunRpm.toFixed(0)} rpm · Carrier ${carrier.toFixed(0)} rpm · Planets ${planet.toFixed(0)} rpm`;
}
