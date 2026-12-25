// Spec 06 §3.4 & Spec 04 §4.5:
// 7-DOF Cascaded Exponential-Damping Spring Camera Controller
// State vector s = [tx, ty, tz, ln(span), yaw, tilt, lean]
// Second-order zero-overshoot cascaded filter (lead + now) with user-drag yield.

import * as THREE from "three";

export interface Camera7DOFTarget {
  target: [number, number, number];
  span: number;
  yaw: number;   // radians
  tilt: number;  // radians
  lean: number;  // radians
}

function shortestAngleDelta(target: number, current: number): number {
  let diff = (target - current) % (Math.PI * 2);
  if (diff > Math.PI) diff -= Math.PI * 2;
  if (diff < -Math.PI) diff += Math.PI * 2;
  return diff;
}

export class SpringCamera7DOF {
  private lead: Float64Array;
  private now: Float64Array;
  public yieldedToUser = false;

  constructor(initial: Camera7DOFTarget) {
    const vec = [
      initial.target[0],
      initial.target[1],
      initial.target[2],
      Math.log(Math.max(20, initial.span)),
      initial.yaw,
      initial.tilt,
      initial.lean,
    ];
    this.lead = new Float64Array(vec);
    this.now = new Float64Array(vec);
  }

  public yieldControl(): void {
    this.yieldedToUser = true;
  }

  public resumeControl(): void {
    this.yieldedToUser = false;
  }

  public step(
    goal: Camera7DOFTarget,
    dt: number,
    isGliding = false,
  ): { position: THREE.Vector3; target: THREE.Vector3 } {
    const k = isGliding ? 7.0 : 4.5;
    const alpha = 1 - Math.exp(-k * Math.min(0.05, Math.max(0.001, dt)));

    const goalVec = [
      goal.target[0],
      goal.target[1],
      goal.target[2],
      Math.log(Math.max(20, goal.span)),
      this.lead[4] + shortestAngleDelta(goal.yaw, this.lead[4]),
      this.lead[5] + shortestAngleDelta(goal.tilt, this.lead[5]),
      this.lead[6] + shortestAngleDelta(goal.lean, this.lead[6]),
    ];

    for (let i = 0; i < 7; i++) {
      this.lead[i] += (goalVec[i] - this.lead[i]) * alpha;
      this.now[i] += (this.lead[i] - this.now[i]) * alpha;
    }

    const span = Math.exp(this.now[3]);
    const yaw = this.now[4];
    const tilt = Math.max(0.08, Math.min(1.42, this.now[5]));
    const dist = span * 1.45;

    const target = new THREE.Vector3(this.now[0], this.now[1], this.now[2]);
    const offset = new THREE.Vector3(
      Math.cos(tilt) * Math.cos(yaw) * dist,
      Math.cos(tilt) * Math.sin(yaw) * dist,
      Math.sin(tilt) * dist,
    );
    return {
      position: target.clone().add(offset),
      target,
    };
  }
}
