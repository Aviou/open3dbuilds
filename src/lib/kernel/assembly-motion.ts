// Kinematic poses for the curated assemblies, as plain column-major 4×4 arrays.
//
// This module is imported by the interference worker, so it deliberately has **no**
// dependencies — pulling three.js in here would drag a renderer into a worker that only
// needs sixteen floats per body per keyframe.
//
// Each assembly exposes exactly the one degree of freedom it was designed around. Nothing
// is swept speculatively: a body that this module does not know how to move stays in its
// assembled pose, so the sweep can never invent a motion the mechanism does not have.

export type Mat16 = Float32Array;

function identity(): Mat16 {
  const m = new Float32Array(16);
  m[0] = m[5] = m[10] = m[15] = 1;
  return m;
}

/** `out = a * b` for column-major 4×4 matrices (three.js layout). */
function multiply(a: Mat16 | Float32Array, b: Mat16 | Float32Array): Mat16 {
  const out = new Float32Array(16);
  for (let c = 0; c < 4; c++) {
    for (let r = 0; r < 4; r++) {
      let sum = 0;
      for (let k = 0; k < 4; k++) sum += a[k * 4 + r] * b[c * 4 + k];
      out[c * 4 + r] = sum;
    }
  }
  return out;
}

function translation(tx: number, ty: number, tz: number): Mat16 {
  const m = identity();
  m[12] = tx;
  m[13] = ty;
  m[14] = tz;
  return m;
}

function rotationX(rad: number): Mat16 {
  const m = identity();
  const c = Math.cos(rad);
  const s = Math.sin(rad);
  m[5] = c;
  m[6] = s;
  m[9] = -s;
  m[10] = c;
  return m;
}

function rotationZ(rad: number): Mat16 {
  const m = identity();
  const c = Math.cos(rad);
  const s = Math.sin(rad);
  m[0] = c;
  m[1] = s;
  m[4] = -s;
  m[5] = c;
  return m;
}

/** Rotation about an axis-aligned line through `(px, py, pz)`. */
function rotationAboutPoint(
  axis: "x" | "z",
  rad: number,
  px: number,
  py: number,
  pz: number,
): Mat16 {
  const r = axis === "x" ? rotationX(rad) : rotationZ(rad);
  return multiply(translation(px, py, pz), multiply(r, translation(-px, -py, -pz)));
}

const DEG = Math.PI / 180;

/** Bodies rigidly fixed to the phone stand's back plate. */
const PLATE_GROUP = new Set(["plate", "phone_ref"]);
/** Bodies that travel with the headphone clamp's thumbscrew. */
const SCREW_GROUP = new Set(["clamp_screw", "swivel_pad"]);

// --- Phone stand linkage constants, mirroring buildPhoneStandAssembly ------------------
const STRUT_LEN = 74;
const PIVOT_UP = 60; // yoke bore height up the plate, measured from the hinge axis
const YOKE_PIVOT_LOCAL_Y = 9.0; // exact local +Y centre of the rear strut yoke bore
/** The moulded detent range of the kickstand, in degrees from the base. */
const TILT_MIN_DEG = 45;
const TILT_MAX_DEG = 75;
/** Bodies locked to the planetary sun gear. */
const SUN_LOCKED = new Set(["sun_gear", "cap_top", "cap_bottom"]);

// Planetary train: 12 / 12 / 36 with the ring held — see planetary-kinematics.ts for the
// derivation. Duplicated as bare constants so this module stays dependency-free.
const CARRIER_RATIO = 12 / (12 + 36);
const PLANET_RATIO = -2 * CARRIER_RATIO;
/** Sun rotation covered by a full sweep, in radians (one 30° tooth pitch). */
const SUN_SWEEP_RAD = 30 * DEG;

/**
 * Solves the phone stand's four-bar kickstand at a given plate tilt, exactly as
 * `buildPhoneStandAssembly` does when it places the bodies: the yoke bore swings on the
 * hinge, and the strut leans back until its foot reaches the base tray.
 */
function solvePhoneStandLinkage(tiltDeg: number, height: number) {
  const tiltRad = tiltDeg * DEG;
  const pivotY = PIVOT_UP * Math.cos(tiltRad) + YOKE_PIVOT_LOCAL_Y * Math.sin(tiltRad);
  const pivotZ = height + PIVOT_UP * Math.sin(tiltRad) - YOKE_PIVOT_LOCAL_Y * Math.cos(tiltRad);
  const dz = Math.max(8, pivotZ - (height - 5));
  const footY = pivotY + Math.sqrt(Math.max(16, STRUT_LEN * STRUT_LEN - dz * dz));
  const strutAngleDeg = (Math.atan2(dz, footY - pivotY) * 180) / Math.PI;
  return { pivotY, pivotZ, strutAngleDeg, plateRotXDeg: -(90 - tiltDeg) };
}

/**
 * World matrix of one body at normalised motion position `t ∈ [0, 1]`.
 *
 * The phone stand sweeps the full 45°–75° detent range by re-solving its kickstand linkage
 * at each sample, so the strut leans and its foot slides exactly as the kernel would place
 * them — the sweep asks a real question (does anything foul through the travel?) rather
 * than swinging a rigid group through poses the mechanism cannot reach. The clamp runs its
 * thumbscrew from fully clamped back to the point where the pressure pad meets the nut
 * collar, which is the screw's mechanical stop. The gear train uses its real
 * Willis-equation kinematics.
 */
export function assemblyMotionPose(
  assemblyId: string,
  bodyId: string,
  params: Record<string, number>,
  assembled: Float32Array,
  t: number,
): Float32Array {
  if (assemblyId === "phone-stand") {
    const height = params.height ?? 16;
    const tiltNow = params.tiltAngle ?? 60;
    const tiltAt = TILT_MIN_DEG + (TILT_MAX_DEG - TILT_MIN_DEG) * t;
    if (Math.abs(tiltAt - tiltNow) < 1e-6) return assembled;

    if (PLATE_GROUP.has(bodyId)) {
      // The plate and the phone resting on it hang off the hinge axis, so the delta
      // rotation about that axis carries both without re-deriving their local frames.
      const delta = (tiltAt - tiltNow) * DEG;
      return multiply(rotationAboutPoint("x", delta, 0, 0, height), assembled);
    }

    if (bodyId === "strut" || bodyId === "strut_pin") {
      // The strut is *solved*, not carried: re-place it from the linkage at this tilt. The
      // delta below cancels the assembled pose's own lean and pivot offset, so premultiplying
      // it onto `assembled` yields exactly T(0, pivotY, pivotZ) · Rx(-strutAngle) at `tiltAt`.
      const now = solvePhoneStandLinkage(tiltNow, height);
      const at = solvePhoneStandLinkage(tiltAt, height);
      const spin =
        bodyId === "strut"
          ? rotationX((now.strutAngleDeg - at.strutAngleDeg) * DEG)
          : identity();
      const delta = multiply(
        translation(0, at.pivotY - now.pivotY, at.pivotZ - now.pivotZ),
        multiply(
          translation(0, now.pivotY, now.pivotZ),
          multiply(spin, translation(0, -now.pivotY, -now.pivotZ)),
        ),
      );
      return multiply(delta, assembled);
    }
    return assembled;
  }

  if (assemblyId === "headphone-clamp" && SCREW_GROUP.has(bodyId)) {
    // t = 0 is the modelled, fully clamped pose. Backing the screw off lowers the pressure
    // pad until it lands on the nut collar face — that contact is the mechanical stop, so
    // the sweep never drives the pad down inside the collar bore.
    const wall = params.wallThickness ?? 6;
    const collarTopZ = wall * 1.3 + 6;
    const maxRetractMm = Math.max(0, 16 - collarTopZ);
    const dz = -t * maxRetractMm;
    if (Math.abs(dz) < 1e-6) return assembled;
    return multiply(translation(0, 0, dz), assembled);
  }

  if (assemblyId === "planetary-gear") {
    if (bodyId === "outer_ring") return assembled;
    const sunAngle = t * SUN_SWEEP_RAD;
    if (Math.abs(sunAngle) < 1e-9) return assembled;

    if (SUN_LOCKED.has(bodyId)) {
      return multiply(rotationZ(sunAngle), assembled);
    }
    if (bodyId.startsWith("planet")) {
      // Orbiting already carries the planet's orientation round with it, so the extra
      // self-spin applied here is its absolute rotation minus the carrier's.
      const cx = assembled[12];
      const cy = assembled[13];
      const carrier = sunAngle * CARRIER_RATIO;
      const selfSpin = sunAngle * (PLANET_RATIO - CARRIER_RATIO);
      const spin = rotationAboutPoint("z", selfSpin, cx, cy, 0);
      return multiply(rotationZ(carrier), multiply(spin, assembled));
    }
    return assembled;
  }

  return assembled;
}

/** True when this assembly has a modelled degree of freedom worth sweeping. */
export function hasAssemblyMotion(assemblyId: string): boolean {
  return (
    assemblyId === "phone-stand" ||
    assemblyId === "headphone-clamp" ||
    assemblyId === "planetary-gear"
  );
}

// --- Declared mating pairs -------------------------------------------------------------
//
// Interference detection asks "do two bodies occupy the same space when they shouldn't?".
// Mating features are the case where they should: a thumbscrew threads through its nut
// collar, a pin fills its bore, a snap-in mount seats down into its host, a hinge barrel
// runs inside its lugs. Every CAD package lets you declare those contacts rather than
// reporting them forever, and so does this one — a pair listed here is a designed joint,
// and anything *not* listed is still swept at full tolerance.

/** Designed joints, keyed by assembly, as `"bodyA|bodyB"` with the ids sorted. */
const DECLARED_MATES: Record<string, ReadonlySet<string>> = {
  "headphone-clamp": new Set([
    // The M14 thumbscrew is deliberately NOT declared here: the lower jaw and the nut collar
    // carry a real Ø(14 + 2 x 0.455) mm through-bore, so the screw runs in clearance and the
    // sweep proves zero interference on its own.
    "clamp_frame|swivel_pad", // pad lands on the collar face at the screw's stop
    "cable_comb|clamp_frame", // comb base seats 4.2 mm down into the frame top
    "clamp_frame|saddle_liner", // TPU liner is a press-fit sleeve over the saddle arc
  ]),
  "phone-stand": new Set([
    "base|plate", // hinge barrel running inside the base lugs
    "base|strut", // strut foot dropping into the moulded detent wells
    "plate|strut_pin", // pin filling the yoke bore
    "strut|strut_pin", // pin filling the strut fork bores
    "base|rubber_foot", // bought feet pressed into their recesses
  ]),
};

/**
 * Assemblies modelled as one sculpted form rather than a set of fitted parts. Their bodies
 * deliberately fuse into each other (a shirt into overalls, a mane into a head), so
 * body-to-body intersection is the design, not a fault.
 */
const SCULPTED_UNIONS = new Set(["desk-figurine"]);

/** True when `a` and `b` are designed to occupy shared space in this assembly. */
export function isDeclaredMate(assemblyId: string, a: string, b: string): boolean {
  if (SCULPTED_UNIONS.has(assemblyId)) return true;
  const key = a < b ? `${a}|${b}` : `${b}|${a}`;
  return DECLARED_MATES[assemblyId]?.has(key) ?? false;
}
