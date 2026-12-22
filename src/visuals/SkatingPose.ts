import * as THREE from 'three';

/** What the body is doing right now, set by the game every step and recorded for replays. */
export interface BodyMotion {
  /** 0..1 through one left + right stride. */
  phase: number;
  /** Metres per second over the ice. */
  speed: number;
  /** 0 coasting .. 1 skating hard. */
  effort: number;
  /** -1..1 how hard the skater is turning; positive turns toward local +X. */
  turn: number;
  /** 0..1 skating backward. */
  back: number;
  /** 0..1 hockey stop, with the side the hips swing to. */
  brake: number;
  brakeSide: number;
  /** 0..1 loaded shot. */
  windup: number;
  action: ActionKind;
  /** Seconds since the action began. */
  actionTime: number;
  // Goalies only
  butterfly: number;
  /** Sideways speed in local X, -1..1. */
  slide: number;
  /** -1..1 sealing the post on that side. */
  seal: number;
  /** Local X in metres a pad is kicked out to, 0 when both are in. */
  padReach: number;
  crouch: number;
  // Puck carriers only
  /** -1..1 which side of the body the puck is on; positive is local +X. */
  handle: number;
  /** How the blade meets the puck: 0 toe straight across, pushing ahead .. PI/2 toe ahead, pushing sideways. */
  bladeAngle: number;
  /** 1 puck on the forehand, -1 on the backhand, in between while the blade hops over it. */
  bladeSide: number;
  /** Metres the blade is off the ice. */
  bladeLift: number;
}

/** One recorded moment of a body's motion. */
export interface BodyMotionSample {
  action: ActionKind;
  values: number[];
}

export type ActionKind =
  | 'none'
  | 'wrist'
  | 'snap'
  | 'slap'
  | 'backhand'
  | 'onetimer'
  | 'pass'
  | 'check'
  | 'poke'
  | 'rise';

const SAMPLED = [
  'phase', 'actionTime', 'speed', 'effort', 'turn', 'back', 'brake', 'brakeSide',
  'windup', 'butterfly', 'slide', 'seal', 'padReach', 'crouch',
  'handle', 'bladeAngle', 'bladeSide', 'bladeLift',
] as const satisfies readonly (keyof BodyMotion)[];
const ACTION_TIME = 1;

export const createBodyMotion = (): BodyMotion => ({
  phase: Math.random(),
  speed: 0,
  effort: 0,
  turn: 0,
  back: 0,
  brake: 0,
  brakeSide: 1,
  windup: 0,
  action: 'none',
  actionTime: 0,
  butterfly: 0,
  slide: 0,
  seal: 0,
  padReach: 0,
  crouch: 0,
  handle: 0,
  bladeAngle: 0.3,
  bladeSide: 1,
  bladeLift: 0,
});

/** Proportions laid over the shared skeleton, so teams differ in build and not only in costume. */
export interface BodyShape {
  thigh: number;
  shin: number;
  arm: number;
  head: number;
  /** Extra forward bend in the back, radians. */
  hunch: number;
  /** Shoulder and hip width. */
  frame: number;
  /** Depth of the chest. */
  bulk: number;
  /** Thickness of arms and legs. */
  limb: number;
  /** 0 flat .. 1 round. */
  belly: number;
}

export const BODY_SHAPES: Record<'nordic' | 'sami' | 'elf' | 'troll' | 'official', BodyShape> = {
  nordic: { thigh: 1.45, shin: 1.6, arm: 1.04, head: 0.76, hunch: 0, frame: 1.1, bulk: 1.04, limb: 1.06, belly: 0 },
  sami: { thigh: 1.55, shin: 1.7, arm: 1.02, head: 0.77, hunch: 0, frame: 1, bulk: 0.96, limb: 0.96, belly: 0 },
  elf: { thigh: 1.6, shin: 1.75, arm: 1, head: 0.86, hunch: -0.03, frame: 0.94, bulk: 0.92, limb: 0.86, belly: 0.12 },
  troll: { thigh: 1.22, shin: 1.35, arm: 1.2, head: 0.74, hunch: 0.16, frame: 1.18, bulk: 1.16, limb: 1.24, belly: 0.8 },
  official: { thigh: 1.5, shin: 1.65, arm: 1, head: 0.8, hunch: 0, frame: 1, bulk: 1, limb: 1, belly: 0 },
};

// Rest measurements of the KayKit skeleton, in model units
const HIP_X = 0.171;
const HIP_UP = 0.113;
const THIGH = 0.227;
const SHIN = 0.148;
const ANKLE_Y = 0.145;
const REST_LEG = THIGH + SHIN;
const REST_HIPS_Y = 0.406;

/** One foot over a stride: [phase, x outward, z forward, lift, toe-out, heel lift]. */
type Key = readonly [number, number, number, number, number, number];

const STRIDE: readonly Key[] = [
  [0, 0.07, 0.13, 0, 0.04, 0],
  [0.4, 0.13, 0.02, 0, 0.14, 0],
  [0.66, 0.4, -0.27, 0, 0.62, 0.12],
  [0.8, 0.28, -0.29, 0.1, 0.5, 0.65],
  [0.93, 0.1, 0.02, 0.07, 0.12, 0.25],
  [1, 0.07, 0.13, 0, 0.04, 0],
];
/** Outside foot of a crossover: steps over the inside foot, then drives back out. */
const CROSS_OUTER: readonly Key[] = [
  [0, -0.19, 0.16, 0, -0.1, 0],
  [0.4, -0.02, 0.02, 0, 0.05, 0],
  [0.66, 0.42, -0.12, 0, 0.35, 0.1],
  [0.8, 0.22, 0.08, 0.12, 0.1, 0.3],
  [0.93, -0.1, 0.2, 0.13, -0.08, 0.1],
  [1, -0.19, 0.16, 0, -0.1, 0],
];
/** Inside foot: pushes away underneath the body on its outside edge. */
const CROSS_INNER: readonly Key[] = [
  [0, 0.28, 0.07, 0, 0.12, 0],
  [0.4, 0.11, 0, 0, 0.05, 0],
  [0.66, -0.22, -0.24, 0, -0.1, 0.2],
  [0.8, -0.12, -0.26, 0.06, -0.05, 0.5],
  [0.93, 0.18, -0.02, 0.07, 0.1, 0.2],
  [1, 0.28, 0.07, 0, 0.12, 0],
];
/** Backward C-cut: the blade never leaves the ice. */
const C_CUT: readonly Key[] = [
  [0, 0.13, -0.02, 0, 0, 0],
  [0.4, 0.14, -0.05, 0, 0.1, 0],
  [0.62, 0.36, 0.12, 0, 0.42, 0],
  [0.82, 0.27, 0.22, 0, -0.12, 0],
  [1, 0.13, -0.02, 0, 0, 0],
];

// Slots of the flat pose vector that gets smoothed from step to step
const FOOT = 9; // x, y, z, toe-out, heel lift, knee pole x/y/z, folded
const HIPS = FOOT * 2; // x, height, z, pitch, yaw, roll
const TORSO = HIPS + 6; // pitch, yaw, roll, head pitch
const SIZE = TORSO + 4;

const mix = THREE.MathUtils.lerp;
const clamp = THREE.MathUtils.clamp;
const smooth = (t: number): number => t * t * (3 - 2 * t);

function sampleKeys(keys: readonly Key[], phase: number, channel: 1 | 2 | 3 | 4 | 5): number {
  let i = 1;
  while (i < keys.length - 1 && phase > keys[i][0]) i++;
  const a = keys[i - 1];
  const b = keys[i];
  return mix(a[channel], b[channel], smooth(clamp((phase - a[0]) / (b[0] - a[0]), 0, 1)));
}

/**
 * Builds the hips, legs and torso from how the skater is moving, instead of playing a running clip.
 * Runs after the clip mixer and before the arm and stick solver, so shooting, passing and stickhandling
 * happen on top of whatever the legs are doing.
 */
export class SkatingPose {
  public readonly motion = createBodyMotion();
  /** Replays drive the stride phase themselves. */
  public externalPhase = false;
  private readonly bones: THREE.Object3D[];
  private readonly restPos: THREE.Vector3[];
  private readonly restQuat: THREE.Quaternion[];
  private readonly clipPos: THREE.Vector3[];
  private readonly clipQuat: THREE.Quaternion[];
  private readonly thigh: number;
  private readonly shin: number;
  private readonly pose = new Float32Array(SIZE);
  private readonly goal = new Float32Array(SIZE);
  private readonly joltPos = { x: 0, z: 0 };
  private readonly joltVel = { x: 0, z: 0 };
  private legWeight = 1;
  private torsoWeight = 1;
  private started = false;
  private clock = Math.random() * 10;

  private readonly hipsQ = new THREE.Quaternion();
  private readonly footQ = new THREE.Quaternion();
  private readonly thighQ = new THREE.Quaternion();
  private readonly shinQ = new THREE.Quaternion();
  private readonly q = new THREE.Quaternion();
  private readonly e = new THREE.Euler();
  private readonly hip = new THREE.Vector3();
  private readonly ankle = new THREE.Vector3();
  private readonly knee = new THREE.Vector3();
  private readonly dir = new THREE.Vector3();
  private readonly pole = new THREE.Vector3();
  private readonly front = new THREE.Vector3();
  private readonly ax = new THREE.Vector3();
  private readonly ay = new THREE.Vector3();
  private readonly az = new THREE.Vector3();
  private readonly m = new THREE.Matrix4();

  constructor(
    getBone: (name: string) => THREE.Object3D | undefined,
    private readonly shape: BodyShape,
    /** +1 when the stick blade is carried on local +X. */
    private readonly bladeSide: number
  ) {
    const names = [
      'hips', 'spine', 'chest', 'head',
      'upperleg.l', 'lowerleg.l', 'foot.l', 'toes.l',
      'upperleg.r', 'lowerleg.r', 'foot.r', 'toes.r',
      'upperarm.l', 'lowerarm.l', 'wrist.l',
      'upperarm.r', 'lowerarm.r', 'wrist.r',
    ];
    this.bones = names.map((n) => {
      const bone = getBone(n);
      if (!bone) throw new Error(`Skeleton has no bone "${n}"`);
      return bone;
    });
    this.restPos = this.bones.map((b) => b.position.clone());
    this.restQuat = this.bones.map((b) => b.quaternion.clone());
    this.clipPos = this.bones.map((b) => b.position.clone());
    this.clipQuat = this.bones.map((b) => b.quaternion.clone());
    this.thigh = THIGH * shape.thigh;
    this.shin = SHIN * shape.shin;
  }

  /** World position of a foot as of the last drawn frame. 0 = left, 1 = right. */
  public footWorld(side: 0 | 1, out: THREE.Vector3): THREE.Vector3 {
    return out.setFromMatrixPosition(this.bones[side === 0 ? 6 : 10].matrixWorld);
  }

  /** Lets the legs come to rest while play is stopped. */
  public standReady(delta: number, crouch: number): void {
    const m = this.motion;
    this.externalPhase = false;
    const keep = Math.exp(-delta * 7);
    m.speed *= keep;
    m.effort *= keep;
    m.turn *= keep;
    m.back *= keep;
    m.brake *= keep;
    m.slide *= keep;
    m.butterfly *= keep;
    m.seal *= keep;
    m.handle *= keep;
    m.padReach = 0;
    m.crouch = mix(crouch, m.crouch, keep);
  }

  /** Everything a replay needs to rebuild this pose. */
  public captureMotion(): BodyMotionSample {
    const values = new Array<number>(SAMPLED.length + 2);
    for (let i = 0; i < SAMPLED.length; i++) values[i] = this.motion[SAMPLED[i]];
    values[SAMPLED.length] = this.joltPos.x;
    values[SAMPLED.length + 1] = this.joltPos.z;
    return { action: this.motion.action, values };
  }

  public applyMotion(a: BodyMotionSample, b: BodyMotionSample, alpha: number): void {
    const m = this.motion;
    this.externalPhase = true;
    const same = a.action === b.action && b.values[ACTION_TIME] >= a.values[ACTION_TIME];
    const near = alpha < 0.5 ? a : b;
    for (let i = 0; i < SAMPLED.length; i++) {
      m[SAMPLED[i]] = i === ACTION_TIME && !same ? near.values[i] : mix(a.values[i], b.values[i], alpha);
    }
    const from = a.values[0];
    m.phase = (from + ((b.values[0] - from + 1.5) % 1 - 0.5) * alpha + 1) % 1;
    m.action = near.action;
    this.joltPos.x = mix(a.values[SAMPLED.length], b.values[SAMPLED.length], alpha);
    this.joltPos.z = mix(a.values[SAMPLED.length + 1], b.values[SAMPLED.length + 1], alpha);
    this.joltVel.x = this.joltVel.z = 0;
  }

  /** Puts back what the clips last wrote; the mixer skips bones whose value did not change. */
  public beforeClips(): void {
    for (let i = 0; i < this.bones.length; i++) {
      this.bones[i].position.copy(this.clipPos[i]);
      this.bones[i].quaternion.copy(this.clipQuat[i]);
    }
  }

  /** A shove in local space: the torso rocks away from it and springs back. */
  public jolt(x: number, z: number): void {
    this.joltVel.x += x;
    this.joltVel.z += z;
  }

  public advancePhase(delta: number): void {
    const m = this.motion;
    if (this.externalPhase) return;
    // Quick short steps to get going, long powerful ones at speed
    const cadence = mix(1.75, 1.0, clamp(m.speed / 7, 0, 1)) + (m.effort > 0.9 ? 0.18 : 0) + m.back * 0.15;
    m.phase = (m.phase + delta * cadence * clamp(m.effort * 1.6, 0, 1)) % 1;
  }

  /** `legs`/`torso` say how much of this frame belongs to the procedural pose rather than the clip. */
  public apply(delta: number, legs: number, torso: number, goalieStance: boolean): void {
    this.clock += delta;
    for (let i = 0; i < this.bones.length; i++) {
      this.clipPos[i].copy(this.bones[i].position);
      this.clipQuat[i].copy(this.bones[i].quaternion);
    }
    const fade = this.started ? 1 - Math.exp(-delta * 11) : 1;
    this.legWeight = mix(this.legWeight, legs, fade);
    this.torsoWeight = mix(this.torsoWeight, torso, fade);

    if (goalieStance) this.poseGoalie();
    else this.poseSkater();
    this.addJolt(delta);
    const follow = this.started ? 1 - Math.exp(-delta * 24) : 1;
    for (let i = 0; i < SIZE; i++) this.pose[i] += (this.goal[i] - this.pose[i]) * follow;
    this.started = true;
    this.writeBones();
  }

  private setFoot(
    side: 1 | -1, x: number, y: number, z: number, toeOut: number, heel: number,
    px = 0, py = 0.1, pz = 1, folded = 0
  ): void {
    const o = side > 0 ? 0 : FOOT;
    const g = this.goal;
    g[o] = side * x;
    g[o + 1] = ANKLE_Y + y;
    g[o + 2] = z;
    g[o + 3] = side * toeOut;
    g[o + 4] = heel;
    g[o + 5] = side * px;
    g[o + 6] = py;
    g[o + 7] = pz;
    g[o + 8] = folded;
  }

  private blendFoot(
    side: 1 | -1, w: number, x: number, y: number, z: number, toeOut: number, heel: number
  ): void {
    if (w <= 0) return;
    const o = side > 0 ? 0 : FOOT;
    const g = this.goal;
    g[o] = mix(g[o], side * x, w);
    g[o + 1] = mix(g[o + 1], ANKLE_Y + y, w);
    g[o + 2] = mix(g[o + 2], z, w);
    g[o + 3] = mix(g[o + 3], side * toeOut, w);
    g[o + 4] = mix(g[o + 4], heel, w);
  }

  /** `straight` is leg extension: 1 is locked knees. */
  private setHips(x: number, straight: number, z: number, pitch: number, yaw: number, roll: number): void {
    const g = this.goal;
    g[HIPS] = x;
    g[HIPS + 1] = ANKLE_Y + (this.thigh + this.shin) * straight;
    g[HIPS + 2] = z;
    g[HIPS + 3] = pitch;
    g[HIPS + 4] = yaw;
    g[HIPS + 5] = roll;
  }

  private setTorso(pitch: number, yaw: number, roll: number): void {
    const g = this.goal;
    g[TORSO] = pitch + this.shape.hunch;
    g[TORSO + 1] = yaw;
    g[TORSO + 2] = roll;
    // Eyes stay up the ice however far the back is bent
    g[TORSO + 3] = -(g[HIPS + 3] + g[TORSO]) * 0.82;
  }

  private poseSkater(): void {
    const m = this.motion;
    const drive = clamp(m.effort, 0, 1);
    const fast = clamp(m.speed / 8, 0, 1);
    const moving = clamp(m.speed / 1.6, 0, 1);
    const cross = smooth(clamp((Math.abs(m.turn) - 0.22) / 0.4, 0, 1)) * clamp((m.speed - 2.5) / 2, 0, 1) * (1 - m.back);
    const inside = m.turn >= 0 ? 1 : -1;
    const push = drive * mix(0.62, 1, fast);

    for (const side of [1, -1] as const) {
      const p = (m.phase + (side > 0 ? 0 : 0.5)) % 1;
      const turnKeys = side === inside ? CROSS_INNER : CROSS_OUTER;
      const at = (c: 1 | 2 | 3 | 4 | 5): number =>
        mix(mix(sampleKeys(STRIDE, p, c), sampleKeys(turnKeys, p, c), cross), sampleKeys(C_CUT, p, c), m.back);
      // Coasting: both blades down, one foot ahead of the other
      const glideX = mix(0.16, 0.13, fast);
      const glideZ = side * -this.bladeSide * 0.085 * moving;
      const quickStart = (1 - fast) * drive * moving * 0.4 * (1 - m.back);
      this.setFoot(
        side,
        mix(glideX, at(1), push),
        at(3) * push,
        mix(glideZ, at(2), push),
        mix(0.16, at(4), push) + quickStart,
        at(5) * push,
        0.12
      );
    }

    // Weight rides over whichever foot is gliding
    const sway = Math.cos((m.phase - 0.2) * Math.PI * 2) * push;
    const dip = Math.cos((m.phase * 2 - 0.1) * Math.PI * 2) * push;
    const breathe = Math.sin(this.clock * 2.1) * (1 - moving);
    const straight = mix(0.88, mix(0.8, 0.735, fast), Math.max(moving * 0.7, drive)) - m.back * 0.05 + dip * 0.02 + breathe * 0.008;
    const pitch = mix(0.1, mix(0.18, 0.3, fast), drive) * (1 - m.back * 0.6);
    this.setHips(sway * 0.075 * (1 - m.back * 0.4), straight, -0.05 - pitch * 0.16, pitch, -sway * 0.13, sway * 0.07);
    this.setTorso(
      mix(0.2, mix(0.26, 0.36, fast), drive) * (1 - m.back * 0.35) + breathe * 0.01,
      sway * 0.24 + m.turn * 0.22,
      -sway * 0.05
    );

    // Shoulders and weight follow the hands across the body
    this.goal[HIPS] -= m.handle * 0.045;
    this.goal[HIPS + 4] += m.handle * 0.1;
    this.goal[TORSO] += Math.abs(m.handle) * 0.05;
    this.goal[TORSO + 1] += m.handle * 0.3;
    this.goal[TORSO + 2] -= m.handle * 0.13;

    if (m.crouch > 0.01) {
      this.goal[HIPS + 1] -= m.crouch * 0.09;
      this.goal[TORSO] += m.crouch * 0.18;
      this.goal[TORSO + 3] -= m.crouch * 0.15;
      this.blendFoot(1, m.crouch, 0.27, 0, 0.02, 0.2, 0);
      this.blendFoot(-1, m.crouch, 0.27, 0, 0.02, 0.2, 0);
    }
    if (m.brake > 0.01) this.poseBrake(m.brake, m.brakeSide >= 0 ? 1 : -1);
    if (m.windup > 0.02) this.poseWindup(clamp(m.windup, 0, 1));
    if (m.action !== 'none') this.poseAction(m.action, m.actionTime);
  }

  /** Both blades turned across the direction of travel, sitting back against them. */
  private poseBrake(w: number, s: 1 | -1): void {
    const g = this.goal;
    const lead = -s as 1 | -1;
    this.blendFoot(lead, w, 0.1, 0, 0.3, lead * s * 1.25, 0);
    this.blendFoot(s, w, 0.1, 0, -0.02, 1.25, 0);
    g[HIPS] = mix(g[HIPS], 0, w);
    g[HIPS + 1] = mix(g[HIPS + 1], ANKLE_Y + (this.thigh + this.shin) * 0.7, w);
    g[HIPS + 2] = mix(g[HIPS + 2], -0.16, w);
    g[HIPS + 3] = mix(g[HIPS + 3], 0.08, w);
    g[HIPS + 4] = mix(g[HIPS + 4], s * 0.85, w);
    g[TORSO] = mix(g[TORSO], 0.3 + this.shape.hunch, w);
    g[TORSO + 1] = mix(g[TORSO + 1], -s * 0.75, w);
    g[TORSO + 3] = mix(g[TORSO + 3], -0.3, w);
  }

  private poseWindup(c: number): void {
    const g = this.goal;
    const b = this.bladeSide;
    const back = b as 1 | -1;
    g[TORSO + 1] = mix(g[TORSO + 1], b * 0.62, c);
    g[TORSO + 2] += -b * 0.1 * c;
    g[HIPS] += b * 0.06 * c;
    g[HIPS + 1] -= 0.03 * c;
    g[HIPS + 4] = mix(g[HIPS + 4], b * 0.3, c);
    this.blendFoot(back, c * 0.75, 0.2, 0, -0.14, 0.4, 0);
    this.blendFoot(-back as 1 | -1, c * 0.75, 0.14, 0, 0.2, 0.05, 0);
  }

  private poseAction(kind: ActionKind, t: number): void {
    const g = this.goal;
    const b = this.bladeSide;
    const rear = b as 1 | -1;
    const lead = -b as 1 | -1;
    const legLen = this.thigh + this.shin;
    const swing = 1 - Math.pow(1 - clamp(t / 0.17, 0, 1), 2);
    const turnTo = (from: number, to: number): void => {
      g[TORSO + 1] = mix(from, to, swing) * b;
    };
    switch (kind) {
      case 'wrist':
        // Roll the wrists through, weight onto the front foot, back leg trails off the ice
        turnTo(0.3, -0.42);
        g[HIPS] += lead * 0.07 * swing;
        g[HIPS + 4] = mix(0.18, -0.22, swing) * b;
        this.blendFoot(rear, swing * 0.85, 0.2, 0.13, -0.3, 0.35, 0.8);
        this.blendFoot(lead, 0.8, 0.09, 0, 0.13, 0.05, 0);
        break;
      case 'snap':
        // Short and upright: all hands, both feet stay down
        turnTo(0.14, -0.2);
        g[TORSO] += 0.12 * (1 - swing);
        g[HIPS + 1] -= 0.03;
        this.blendFoot(rear, 0.7, 0.2, 0, -0.08, 0.3, 0.15);
        this.blendFoot(lead, 0.7, 0.16, 0, 0.12, 0.05, 0);
        break;
      case 'slap':
        // Full uncoil over the front knee with a high back leg
        turnTo(0.5, -0.85);
        g[TORSO] += 0.14;
        g[TORSO + 2] += b * 0.16 * swing;
        g[HIPS] += lead * 0.1 * swing;
        g[HIPS + 1] = ANKLE_Y + legLen * 0.74;
        g[HIPS + 4] = mix(0.3, -0.42, swing) * b;
        this.blendFoot(rear, swing, 0.24, 0.25, -0.36, 0.4, 1.1);
        this.blendFoot(lead, 0.9, 0.08, 0, 0.17, 0.05, 0);
        break;
      case 'backhand':
        // Opens the other way and lifts
        turnTo(-0.5, 0.52);
        g[TORSO] -= 0.1 * swing;
        g[HIPS + 4] = mix(-0.25, 0.25, swing) * b;
        this.blendFoot(lead, swing * 0.8, 0.22, 0.08, -0.22, 0.35, 0.6);
        this.blendFoot(rear, 0.8, 0.1, 0, 0.13, 0.05, 0);
        break;
      case 'onetimer':
        // Down on the back knee, sweeping through
        turnTo(0.55, -0.6);
        g[TORSO] += 0.1;
        g[HIPS + 1] = ANKLE_Y + legLen * 0.5;
        g[HIPS + 2] = -0.02;
        g[HIPS + 4] = mix(0.3, -0.3, swing) * b;
        this.blendFoot(rear, 0.95, 0.17, 0.05, -0.36, 0.2, 1.35);
        this.blendFoot(lead, 0.95, 0.17, 0, 0.27, 0.08, 0);
        break;
      case 'pass':
        turnTo(0.2, -0.26);
        g[TORSO] += 0.06;
        break;
      case 'check': {
        // Drive up through the shoulder from a low base
        const hit = Math.sin(clamp(t / 0.3, 0, 1) * Math.PI);
        g[TORSO] = 0.34 + this.shape.hunch + hit * 0.2;
        g[TORSO + 1] = b * 0.55 * hit;
        g[TORSO + 2] = -b * 0.2 * hit;
        g[HIPS + 1] = ANKLE_Y + legLen * mix(0.68, 0.84, hit);
        g[HIPS + 2] = 0.04 * hit;
        this.blendFoot(rear, 0.85, 0.17, 0, 0.18, 0.1, 0);
        this.blendFoot(lead, 0.85, 0.24, 0, -0.3, 0.55, 0.4);
        break;
      }
      case 'rise': {
        // Off the stomach: one knee, then up
        const up = smooth(clamp(t / 0.5, 0, 1));
        g[HIPS + 1] = ANKLE_Y + legLen * mix(0.4, 0.8, up);
        g[HIPS + 2] = -0.04;
        g[TORSO] = mix(0.75, 0.3, up) + this.shape.hunch;
        this.blendFoot(rear, 1 - up, 0.15, 0.05, -0.34, 0.2, 1.35);
        this.blendFoot(lead, 1 - up, 0.17, 0, 0.22, 0.08, 0);
        break;
      }
      case 'poke': {
        // Long one-handed lunge behind the stick
        const reach = Math.sin(clamp(t / 0.32, 0, 1) * Math.PI);
        g[TORSO] += 0.24 * reach;
        g[TORSO + 1] = b * 0.5 * reach;
        g[HIPS + 1] -= 0.09 * reach;
        this.blendFoot(lead, 0.8 * reach, 0.13, 0, 0.3, 0.05, 0);
        this.blendFoot(rear, 0.8 * reach, 0.22, 0, -0.26, 0.5, 0.45);
        break;
      }
    }
    g[TORSO + 3] = -(g[HIPS + 3] + g[TORSO]) * 0.82;
  }

  private poseGoalie(): void {
    const m = this.motion;
    const g = this.goal;
    const legLen = this.thigh + this.shin;
    const slide = clamp(m.slide, -1, 1);
    const pushing = smooth(clamp((Math.abs(slide) - 0.12) / 0.5, 0, 1));
    const travel = slide >= 0 ? 1 : -1;
    const down = smooth(clamp(m.butterfly, 0, 1));
    const seal = Math.abs(m.seal) * (1 - down);
    const sealSide = m.seal >= 0 ? 1 : -1;
    const breathe = Math.sin(this.clock * 2.4) * 0.008;

    this.setHips(slide * 0.03, 0.82 - m.crouch * 0.1 + breathe, -0.1, 0.24 + m.crouch * 0.06, 0, -slide * 0.08);
    this.setTorso(0.26 + m.crouch * 0.1, 0, slide * 0.05);

    for (const side of [1, -1] as const) {
      const o = side > 0 ? 0 : FOOT;
      // Knees together, feet wide, pads square to the shooter
      this.setFoot(side, 0.3, 0, 0, 0.12, 0, -0.22, 0.1, 1);
      // T-push: the back leg drives long while the front skate points where they are going
      if (side === travel) this.blendFoot(side, pushing, 0.24, 0, 0.05, 0.75, 0);
      else this.blendFoot(side, pushing, 0.47, 0, -0.05, 0.1, 0);

      // On the ice: knees closed in front, shins flared flat. A kicked-out pad straightens that leg
      const kick = m.padReach * side > 0 ? clamp((Math.abs(m.padReach) / 0.78 - 0.3) / 0.65, 0, 1) : 0;
      const kneel = Math.max(down, side === sealSide ? seal : 0);
      if (kneel > 0) {
        const ankleX = mix(0.45, 0.66, kick);
        g[o] = mix(g[o], side * ankleX, kneel);
        g[o + 1] = mix(g[o + 1], 0.1, kneel);
        g[o + 2] = mix(g[o + 2], 0.06, kneel);
        g[o + 3] = mix(g[o + 3], 0, kneel);
        g[o + 5] = mix(g[o + 5], side * -0.5, kneel);
        g[o + 6] = mix(g[o + 6], -0.6, kneel);
        g[o + 7] = mix(g[o + 7], 0.9, kneel);
        g[o + 8] = kneel;
      }
    }
    const lowest = Math.max(down, seal * 0.72);
    g[HIPS] += sealSide * seal * 0.1;
    g[HIPS + 1] = mix(g[HIPS + 1], ANKLE_Y + legLen * 0.46, lowest);
    g[HIPS + 2] = mix(g[HIPS + 2], -0.04, lowest);
    g[HIPS + 3] = mix(g[HIPS + 3], 0.1, lowest);
    g[TORSO] = mix(g[TORSO], 0.16 + this.shape.hunch, lowest);
    g[TORSO + 2] += -sealSide * seal * 0.14;
    g[TORSO + 3] = -(g[HIPS + 3] + g[TORSO]) * 0.82;
  }

  private addJolt(delta: number): void {
    const p = this.joltPos;
    const v = this.joltVel;
    const dt = this.externalPhase ? 0 : Math.min(delta, 0.033);
    v.x += (-110 * p.x - 11 * v.x) * dt;
    v.z += (-110 * p.z - 11 * v.z) * dt;
    p.x = clamp(p.x + v.x * dt, -0.6, 0.6);
    p.z = clamp(p.z + v.z * dt, -0.6, 0.6);
    const g = this.goal;
    g[TORSO] += p.z;
    g[TORSO + 2] -= p.x;
    g[TORSO + 3] -= p.z * 0.5;
    g[HIPS] += p.x * 0.18;
    g[HIPS + 1] -= Math.hypot(p.x, p.z) * 0.1;
  }

  private setBone(i: number, pos: THREE.Vector3 | null, quat: THREE.Quaternion, w: number): void {
    const bone = this.bones[i];
    if (pos) bone.position.lerp(pos, w);
    bone.quaternion.slerp(quat, w);
  }

  private writeBones(): void {
    const p = this.pose;
    this.bones[3].scale.setScalar(this.shape.head);
    const { bones, restPos, restQuat, shape } = this;
    const legs = this.legWeight;
    const torso = this.torsoWeight;

    // Proportions hold under every clip. Longer legs lift the hips, less so the lower the body is lying
    const lift = this.thigh + this.shin - REST_LEG;
    bones[0].position.y += lift * clamp(bones[0].position.y / REST_HIPS_Y, 0, 1);
    for (const o of [4, 8]) {
      bones[o].position.copy(restPos[o]);
      bones[o].position.x *= shape.frame;
      bones[o + 1].position.set(0, this.thigh, 0);
      bones[o + 2].position.set(0, this.shin, 0);
    }
    for (const o of [12, 15]) {
      bones[o].position.copy(restPos[o]);
      bones[o].position.x *= shape.frame;
      bones[o + 1].position.copy(restPos[o + 1]).multiplyScalar(shape.arm);
      bones[o + 2].position.copy(restPos[o + 2]).multiplyScalar(shape.arm);
    }

    if (torso > 0.002) {
      // The bend is shared between the lower and upper back
      this.q.setFromEuler(this.e.set(p[TORSO] * 0.6, p[TORSO + 1] * 0.45, p[TORSO + 2] * 0.5, 'YXZ'));
      this.setBone(1, restPos[1], this.q, torso);
      this.q.setFromEuler(this.e.set(p[TORSO] * 0.4, p[TORSO + 1] * 0.55, p[TORSO + 2] * 0.5, 'YXZ'));
      this.setBone(2, restPos[2], this.q, torso);
      this.q.setFromEuler(this.e.set(p[TORSO + 3], -(p[TORSO + 1] + p[HIPS + 4]) * 0.7, 0, 'YXZ'));
      this.setBone(3, restPos[3], this.q, torso);
    }
    if (legs <= 0.002) return;

    this.hipsQ.setFromEuler(this.e.set(p[HIPS + 3], p[HIPS + 4], p[HIPS + 5], 'YXZ'));
    this.dir.set(p[HIPS], p[HIPS + 1] - HIP_UP, p[HIPS + 2]);
    this.setBone(0, this.dir, this.hipsQ, legs);

    const hipX = p[HIPS];
    const hipY = p[HIPS + 1] - HIP_UP;
    const hipZ = p[HIPS + 2];
    for (const side of [1, -1]) {
      const o = side > 0 ? 0 : FOOT;
      const b = side > 0 ? 4 : 8;
      this.hip.set(side * HIP_X * shape.frame, HIP_UP, 0).applyQuaternion(this.hipsQ);
      this.hip.x += hipX;
      this.hip.y += hipY;
      this.hip.z += hipZ;
      // Feet spread with the size of the body
      this.ankle.set(p[o] * shape.frame, p[o + 1], p[o + 2]);
      this.solveLeg(p, o);

      this.boneBasis(this.dir.subVectors(this.knee, this.hip), this.thighQ);
      this.boneBasis(this.dir.subVectors(this.ankle, this.knee), this.shinQ);
      this.setBone(b, null, this.q.copy(this.hipsQ).invert().multiply(this.thighQ), legs);
      this.setBone(b + 1, null, this.q.copy(this.thighQ).invert().multiply(this.shinQ), legs);
      // Blade flat on the ice, or carried along with the shin once the knee is down
      this.footQ.setFromEuler(this.e.set(p[o + 4], p[o + 3], 0, 'YXZ')).multiply(FOOT_REST);
      this.q.copy(this.shinQ).invert().multiply(this.footQ).slerp(restQuat[b + 2], p[o + 8]);
      this.setBone(b + 2, null, this.q, legs);
      this.setBone(b + 3, restPos[b + 3], restQuat[b + 3], legs);
    }
  }

  /** Places the knee between hip and ankle, pulling the ankle in when the leg is too short. */
  private solveLeg(p: Float32Array, o: number): void {
    const { thigh, shin, hip, ankle, knee, dir, pole } = this;
    dir.subVectors(ankle, hip);
    let d = dir.length();
    const far = (thigh + shin) * 0.995;
    const near = Math.abs(thigh - shin) + 0.02;
    if (d > far || d < near) {
      d = clamp(d, near, far);
      dir.normalize();
      ankle.copy(hip).addScaledVector(dir, d);
    } else {
      dir.divideScalar(d);
    }
    this.front.set(Math.sin(p[o + 3] * 0.7), 0, Math.cos(p[o + 3] * 0.7));
    pole.set(p[o + 5] + this.front.x, p[o + 6], p[o + 7] * this.front.z);
    pole.addScaledVector(dir, -pole.dot(dir)).normalize();
    const along = (thigh * thigh - shin * shin + d * d) / (2 * d);
    const out = Math.sqrt(Math.max(0, thigh * thigh - along * along));
    knee.copy(hip).addScaledVector(dir, along).addScaledVector(pole, out);
  }

  /** Leg bones run along +Y with their front facing -Z. */
  private boneBasis(along: THREE.Vector3, out: THREE.Quaternion): void {
    this.ay.copy(along).normalize();
    this.az.copy(this.front).addScaledVector(this.ay, -this.front.dot(this.ay)).normalize().negate();
    this.ax.crossVectors(this.ay, this.az);
    this.m.makeBasis(this.ax, this.ay, this.az);
    out.setFromRotationMatrix(this.m);
  }
}

/** World rotation of a foot bone standing flat, taken from the skeleton's rest pose. */
const FOOT_REST = new THREE.Quaternion(0.9285, 0, 0, 0.3714).normalize();
