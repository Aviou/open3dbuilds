// Real MuJoCo WASM (mujoco-js) multi-body 6-DOF rigid-body world wrapper.
// Converts between open3dbuilds millimetres + XYZ-Euler degrees and MuJoCo SI metres +
// unit quaternions, running actual `mj.mj_step(model, data)` contact dynamics.

export interface MujocoBodyConfig {
  id: string;
  originMm: [number, number, number];
  radiusMm: number;
  heightMm: number;
  massGrams: number;
  friction: number;
  shape?: "box" | "cylinder";
  /** Optional real world-space bounding extents `[sizeX, sizeY, sizeZ]` in mm. */
  extentsMm?: [number, number, number];
  /** Optional real mass-weighted center of mass `[cx, cy, cz]` in mm (relative to assembly origin). */
  comMm?: [number, number, number];
  /** Optional downsampled world-space surface vertices `[x0,y0,z0,...]` in mm for MuJoCo convex-hull collision. */
  hullVerticesMm?: number[];
}

export interface MujocoModule {
  FS: { writeFile(path: string, data: string): void };
  MjModel: { loadFromXML(path: string): MujocoModel };
  MjData: new (model: MujocoModel) => MujocoData;
  mj_step(model: MujocoModel, data: MujocoData): void;
  mj_forward(model: MujocoModel, data: MujocoData): void;
  mj_resetData(model: MujocoModel, data: MujocoData): void;
}

export interface MujocoModel {
  nq: number;
  nv: number;
  nbody: number;
  delete(): void;
}

export interface MujocoData {
  qpos: Float64Array;
  qvel: Float64Array;
  qfrc_applied: Float64Array;
  ncon: number;
  delete(): void;
}

interface BodySlot {
  config: MujocoBodyConfig;
  qposAdr: number;
  dofAdr: number;
  restCenterM: [number, number, number];
  lastVz: number;
}

function eulerDegToQuat(rxDeg: number, ryDeg: number, rzDeg: number): [number, number, number, number] {
  const hx = ((rxDeg * Math.PI) / 180) * 0.5;
  const hy = ((ryDeg * Math.PI) / 180) * 0.5;
  const hz = ((rzDeg * Math.PI) / 180) * 0.5;
  const cx = Math.cos(hx), sx = Math.sin(hx);
  const cy = Math.cos(hy), sy = Math.sin(hy);
  const cz = Math.cos(hz), sz = Math.sin(hz);
  // XYZ intrinsic / ZYX composition matching Three.js Euler("XYZ")
  const w = cx * cy * cz - sx * sy * sz;
  const x = sx * cy * cz + cx * sy * sz;
  const y = cx * sy * cz - sx * cy * sz;
  const z = cx * cy * sz + sx * sy * cz;
  const len = Math.hypot(w, x, y, z) || 1;
  return [w / len, x / len, y / len, z / len];
}

function quatToEulerDeg(w: number, x: number, y: number, z: number): [number, number, number] {
  // Convert unit quaternion (w, x, y, z) to Three.js Euler("XYZ") in degrees.
  const r00 = 1 - 2 * (y * y + z * z);
  const r01 = 2 * (x * y - z * w);
  const r02 = 2 * (x * z + y * w);
  const r11 = 1 - 2 * (x * x + z * z);
  const r12 = 2 * (y * z - x * w);
  const r22 = 1 - 2 * (x * x + y * y);

  const sy = Math.max(-1, Math.min(1, r02));
  const ry = Math.asin(sy);
  let rx: number;
  let rz: number;
  if (Math.abs(sy) < 0.99999) {
    rx = Math.atan2(-r12, r22);
    rz = Math.atan2(-r01, r00);
  } else {
    rx = Math.atan2(2 * (y * z + x * w), r11);
    rz = 0;
  }
  const radToDeg = 180 / Math.PI;
  return [rx * radToDeg, ry * radToDeg, rz * radToDeg];
}

export function buildMujocoDeskXml(modelName: string, bodyConfigs: MujocoBodyConfig[]): string {
  const safeName = modelName.replace(/[^a-zA-Z0-9_-]/g, "_");
  const meshAssets: string[] = [];

  const bodyXml = bodyConfigs
    .map((b, idx) => {
      const rM = Math.max(0.01, b.radiusMm / 1000);
      const extX = Math.max(0.008, (b.extentsMm?.[0] ?? b.radiusMm * 1.44) / 1000);
      const extY = Math.max(0.008, (b.extentsMm?.[1] ?? b.radiusMm * 1.44) / 1000);
      const extZ = Math.max(0.004, (b.extentsMm?.[2] ?? b.heightMm) / 1000);
      const halfHM = extZ * 0.5;
      const massKg = Math.max(0.01, b.massGrams / 1000);
      const cxM = b.originMm[0] / 1000;
      const cyM = b.originMm[1] / 1000;
      const czM = b.originMm[2] / 1000 + halfHM;

      // Real rectangular-prism inertia tensor from actual extents (thin/tall objects tip realistically)
      const ixx = Math.max(1e-6, (massKg / 12) * (extY * extY + extZ * extZ));
      const iyy = Math.max(1e-6, (massKg / 12) * (extX * extX + extZ * extZ));
      const izz = Math.max(1e-6, (massKg / 12) * (extX * extX + extY * extY));

      // Mass-weighted center of mass in body-local coordinates (centered at restCenterM)
      const comLocalX = b.comMm ? b.comMm[0] / 1000 - cxM : 0;
      const comLocalY = b.comMm ? b.comMm[1] / 1000 - cyM : 0;
      const comLocalZ = b.comMm ? b.comMm[2] / 1000 - czM : -halfHM * 0.12;

      let geomAttr: string;
      const hasValidHull =
        b.hullVerticesMm &&
        b.hullVerticesMm.length >= 12 &&
        extX >= 0.003 &&
        extY >= 0.003 &&
        extZ >= 0.002;

      if (hasValidHull && b.hullVerticesMm) {
        const meshName = `hull_${idx}`;
        const coords: string[] = [];
        for (let k = 0; k + 2 < b.hullVerticesMm.length; k += 3) {
          const vx = b.hullVerticesMm[k] / 1000 - cxM;
          const vy = b.hullVerticesMm[k + 1] / 1000 - cyM;
          const vz = b.hullVerticesMm[k + 2] / 1000 - czM;
          coords.push(`${vx.toFixed(4)} ${vy.toFixed(4)} ${vz.toFixed(4)}`);
        }
        meshAssets.push(`    <mesh name="${meshName}" vertex="${coords.join(" ")}"/>`);
        geomAttr = `type="mesh" mesh="${meshName}"`;
      } else if (b.shape === "box") {
        geomAttr = `type="box" size="${(extX * 0.5).toFixed(4)} ${(extY * 0.5).toFixed(4)} ${halfHM.toFixed(4)}"`;
      } else {
        geomAttr = `type="cylinder" size="${rM.toFixed(4)} ${halfHM.toFixed(4)}"`;
      }

      const bName = `b_${idx}_${b.id.replace(/[^a-zA-Z0-9_]/g, "")}`;
      return `    <body name="${bName}" pos="${cxM.toFixed(4)} ${cyM.toFixed(4)} ${czM.toFixed(4)}">
      <freejoint name="j_${idx}"/>
      <inertial pos="${comLocalX.toFixed(4)} ${comLocalY.toFixed(4)} ${comLocalZ.toFixed(4)}" mass="${massKg.toFixed(4)}" diaginertia="${ixx.toFixed(6)} ${iyy.toFixed(6)} ${izz.toFixed(6)}"/>
      <geom name="g_${idx}" ${geomAttr} friction="${b.friction.toFixed(3)} 0.008 0.001" solref="0.012 0.75" solimp="0.9 0.95 0.001"/>
    </body>`;
    })
    .join("\n");

  const assetSection = meshAssets.length > 0 ? `\n  <asset>\n${meshAssets.join("\n")}\n  </asset>` : "";

  return `<mujoco model="open3dbuilds_${safeName}">
  <option timestep="0.004" gravity="0 0 -9.81" integrator="implicitfast"/>${assetSection}
  <worldbody>
    <geom name="oak_desk" type="plane" size="1 1 0.05" friction="0.48 0.008 0.001" solref="0.012 0.75"/>
    <geom name="wall_left" type="plane" pos="-0.44 0 0" zaxis="1 0 0" size="0.5 0.5 0.05"/>
    <geom name="wall_right" type="plane" pos="0.44 0 0" zaxis="-1 0 0" size="0.5 0.5 0.05"/>
    <geom name="wall_front" type="plane" pos="0 -0.245 0" zaxis="0 1 0" size="0.5 0.5 0.05"/>
    <geom name="wall_back" type="plane" pos="0 0.32 0" zaxis="0 -1 0" size="0.5 0.5 0.05"/>
${bodyXml}
  </worldbody>
</mujoco>`;
}

export class MujocoWorld {
  private readonly mj: MujocoModule;
  private readonly model: MujocoModel;
  private readonly data: MujocoData;
  private readonly slots = new Map<string, BodySlot>();
  private readonly fixedTimestep = 0.004;
  private accumulator = 0;

  constructor(mj: MujocoModule, modelName: string, configs: MujocoBodyConfig[]) {
    this.mj = mj;
    const xml = buildMujocoDeskXml(modelName, configs);
    mj.FS.writeFile("/working.xml", xml);
    this.model = mj.MjModel.loadFromXML("/working.xml");
    this.data = new mj.MjData(this.model);

    configs.forEach((cfg, idx) => {
      const extZ = Math.max(0.004, (cfg.extentsMm?.[2] ?? cfg.heightMm) / 1000);
      const halfHM = extZ * 0.5;
      this.slots.set(cfg.id, {
        config: cfg,
        qposAdr: idx * 7,
        dofAdr: idx * 6,
        restCenterM: [cfg.originMm[0] / 1000, cfg.originMm[1] / 1000, cfg.originMm[2] / 1000 + halfHM],
        lastVz: 0,
      });
    });

    mj.mj_forward(this.model, this.data);
  }

  public reset(): void {
    this.accumulator = 0;
    this.mj.mj_resetData(this.model, this.data);
    this.mj.mj_forward(this.model, this.data);
    for (const slot of this.slots.values()) slot.lastVz = 0;
  }

  public setBodyState(
    bodyId: string,
    offsetMm: [number, number, number],
    rotDeg: [number, number, number],
    velMmPerSec: [number, number, number],
    angVelDegPerSec: [number, number, number],
  ): void {
    const slot = this.slots.get(bodyId);
    if (!slot) return;
    const q = this.data.qpos;
    const v = this.data.qvel;
    q[slot.qposAdr] = slot.restCenterM[0] + offsetMm[0] / 1000;
    q[slot.qposAdr + 1] = slot.restCenterM[1] + offsetMm[1] / 1000;
    q[slot.qposAdr + 2] = Math.max(slot.restCenterM[2], slot.restCenterM[2] + offsetMm[2] / 1000);

    const [qw, qx, qy, qz] = eulerDegToQuat(rotDeg[0], rotDeg[1], rotDeg[2]);
    q[slot.qposAdr + 3] = qw;
    q[slot.qposAdr + 4] = qx;
    q[slot.qposAdr + 5] = qy;
    q[slot.qposAdr + 6] = qz;

    v[slot.dofAdr] = velMmPerSec[0] / 1000;
    v[slot.dofAdr + 1] = velMmPerSec[1] / 1000;
    v[slot.dofAdr + 2] = velMmPerSec[2] / 1000;
    const degToRad = Math.PI / 180;
    v[slot.dofAdr + 3] = angVelDegPerSec[0] * degToRad;
    v[slot.dofAdr + 4] = angVelDegPerSec[1] * degToRad;
    v[slot.dofAdr + 5] = angVelDegPerSec[2] * degToRad;

    slot.lastVz = v[slot.dofAdr + 2];
    this.mj.mj_forward(this.model, this.data);
  }

  /**
   * Advances the real MuJoCo C++ solver by `dtSec` in fixed 4 ms substeps.
   * When `grab` is active, applies a damped spring hand-weld force through `data.qfrc_applied`.
   * Returns peak normalized contact impact intensity (0..1) for sound synthesis.
   */
  public step(
    dtSec: number,
    grab?: { bodyId: string; targetOffsetMm: [number, number, number] } | null,
  ): { impactIntensity: number; contactCount: number } {
    const clampedDt = Math.min(0.04, Math.max(0.001, dtSec));
    this.accumulator += clampedDt;
    const maxSubsteps = 10;
    let steps = 0;
    let peakImpact = 0;

    while (this.accumulator >= this.fixedTimestep && steps < maxSubsteps) {
      this.accumulator -= this.fixedTimestep;
      steps++;

      // Clear generalized forces each substep
      this.data.qfrc_applied.fill(0);

      if (grab) {
        const slot = this.slots.get(grab.bodyId);
        if (slot) {
          const massKg = Math.max(0.01, slot.config.massGrams / 1000);
          const q = this.data.qpos;
          const v = this.data.qvel;
          const tx = slot.restCenterM[0] + grab.targetOffsetMm[0] / 1000;
          const ty = slot.restCenterM[1] + grab.targetOffsetMm[1] / 1000;
          const tz = Math.max(slot.restCenterM[2] + 0.004, slot.restCenterM[2] + grab.targetOffsetMm[2] / 1000);

          const kp = 160 * massKg;
          const kd = 22 * massKg;
          // Compensate gravity + pull smoothly toward cursor target
          this.data.qfrc_applied[slot.dofAdr] = kp * (tx - q[slot.qposAdr]) - kd * v[slot.dofAdr];
          this.data.qfrc_applied[slot.dofAdr + 1] = kp * (ty - q[slot.qposAdr + 1]) - kd * v[slot.dofAdr + 1];
          this.data.qfrc_applied[slot.dofAdr + 2] =
            kp * (tz - q[slot.qposAdr + 2]) - kd * v[slot.dofAdr + 2] + massKg * 9.81;

          // Gentle gravity-pendulum stabilizing torque while held
          const [rx, ry] = quatToEulerDeg(
            q[slot.qposAdr + 3],
            q[slot.qposAdr + 4],
            q[slot.qposAdr + 5],
            q[slot.qposAdr + 6],
          );
          const degToRad = Math.PI / 180;
          this.data.qfrc_applied[slot.dofAdr + 3] = -0.018 * rx * degToRad - 0.004 * v[slot.dofAdr + 3];
          this.data.qfrc_applied[slot.dofAdr + 4] = -0.018 * ry * degToRad - 0.004 * v[slot.dofAdr + 4];
          this.data.qfrc_applied[slot.dofAdr + 5] = -0.003 * v[slot.dofAdr + 5];
        }
      }

      this.mj.mj_step(this.model, this.data);

      // Measure real contact impulses from vertical velocity reversal while in contact
      if (this.data.ncon > 0) {
        for (const slot of this.slots.values()) {
          const vz = this.data.qvel[slot.dofAdr + 2];
          const dv = vz - slot.lastVz;
          if (slot.lastVz < -0.25 && dv > 0.25) {
            peakImpact = Math.max(peakImpact, Math.min(1, dv / 2.2));
          }
          slot.lastVz = vz;
        }
      } else {
        for (const slot of this.slots.values()) {
          slot.lastVz = this.data.qvel[slot.dofAdr + 2];
        }
      }
    }

    return { impactIntensity: peakImpact, contactCount: this.data.ncon };
  }

  public readBody(bodyId: string): {
    offsetMm: [number, number, number];
    rotDeg: [number, number, number];
    velMmPerSec: [number, number, number];
    speedMs: number;
  } | null {
    const slot = this.slots.get(bodyId);
    if (!slot) return null;
    const q = this.data.qpos;
    const v = this.data.qvel;
    const ox = (q[slot.qposAdr] - slot.restCenterM[0]) * 1000;
    const oy = (q[slot.qposAdr + 1] - slot.restCenterM[1]) * 1000;
    const oz = Math.max(0, (q[slot.qposAdr + 2] - slot.restCenterM[2]) * 1000);
    const rotDeg = quatToEulerDeg(
      q[slot.qposAdr + 3],
      q[slot.qposAdr + 4],
      q[slot.qposAdr + 5],
      q[slot.qposAdr + 6],
    );
    const vx = v[slot.dofAdr] * 1000;
    const vy = v[slot.dofAdr + 1] * 1000;
    const vz = v[slot.dofAdr + 2] * 1000;
    return {
      offsetMm: [ox, oy, oz],
      rotDeg,
      velMmPerSec: [vx, vy, vz],
      speedMs: Math.hypot(v[slot.dofAdr], v[slot.dofAdr + 1], v[slot.dofAdr + 2]),
    };
  }

  public dispose(): void {
    try {
      this.data.delete();
      this.model.delete();
    } catch {
      // ignore double delete
    }
  }
}
