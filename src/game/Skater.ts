import type { ActionKind, BodyMotionSample } from '../visuals/SkatingPose';
import * as THREE from 'three';
import { MATCH_CONFIG, RINK_DIMENSIONS } from '../config/settings';
import type { MatchRinkShape, WorldKicker, WorldObstacle } from '../config/modifiers';
import type { CharacterSpec, TeamSpec } from '../config/teams';
import { buildCharacterRig, type ArticulatedRig, type RigAnimState } from '../visuals/CharacterBuilder';
import {
  isNearBoards,
  resolveModifierObstacles,
  resolveRinkBounds,
  resolveSkaterGoalCageCollision,
  sampleKickerContact,
  type StickObstacle,
} from './Physics';
import type { PuckOwnerRef } from './Puck';

export interface SkaterArenaContext {
  shape?: MatchRinkShape | null;
  kickers?: readonly WorldKicker[];
  obstacles?: readonly WorldObstacle[];
  onKickerLaunch?: (kickerId: string, kind: WorldKicker['kind']) => void;
  onObstacleHit?: (
    obstacleId: string,
    kind: WorldObstacle['kind'],
    contactX: number,
    contactZ: number,
    impactSpeed: number
  ) => void;
}

import { TRICK_SHOTS, trickShotAfter, type TrickShot } from './TrickShots';
export type TrickType = 'none' | 'toedrag_left' | 'toedrag_right' | 'spin' | 'airflip' | 'pullback';
export type TrickShotType = 'none' | TrickShot;

/** A trick shot under way, before the puck leaves the blade. */
export interface PendingTrickShot {
  type: TrickShot;
  timer: number;
  /** 0..1 how much this attempt fools the goalie. */
  deception: number;
  /** Where the mouse points, if it is on the net; otherwise the shot goes where the goalie is not. */
  mouse: { x: number; z: number } | null;
}

/** Seconds after a deke in which a tapped shot becomes a trick shot. */
const TRICK_READY_SEC = 0.85;

export const SKATER_VFX_FLAG = {
  BOULDER: 1 << 0,
  RIBBON: 1 << 1,
  STAG: 1 << 2,
  OWL: 1 << 3,
  VALKYRIE: 1 << 4,
  WARP: 1 << 5,
  CROWN: 1 << 6,
  STUN: 1 << 7,
  ORB: 1 << 8,
} as const;

export interface IceModifierSample {
  speedMult: number;
  gripMult: number;
  slipSpin: boolean;
  windX: number;
  windZ: number;
}

interface SkaterVfxPack {
  boulderShell: THREE.Group | null;
  ribbonStorm: THREE.Group | null;
  stagAntlers: THREE.Group | null;
  owlWings: THREE.Group | null;
  valkyrieShield: THREE.Group | null;
  warpRing: THREE.Group | null;
  sisuCrown: THREE.Mesh;
  stunStars: THREE.Group;
  chargedOrb: THREE.Mesh;
}

const sharedVfxGeo = {
  boulder: new THREE.DodecahedronGeometry(0.92, 1),
  mossChunk: new THREE.DodecahedronGeometry(0.24, 0),
  ribbonTorus: new THREE.TorusGeometry(0.95, 0.085, 8, 28),
  ribbonTorusInner: new THREE.TorusGeometry(0.72, 0.06, 8, 24),
  antlerCone: new THREE.ConeGeometry(0.07, 0.65, 6),
  wingFeather: new THREE.BoxGeometry(0.72, 0.08, 0.28),
  shieldArc: new THREE.CylinderGeometry(0.88, 0.88, 1.15, 16, 1, true, -Math.PI * 0.36, Math.PI * 0.72),
  starOcta: new THREE.OctahedronGeometry(0.11, 0),
  crownTorus: new THREE.TorusGeometry(0.36, 0.045, 6, 18),
  chargedOrb: new THREE.SphereGeometry(0.2, 10, 8),
};

function createSkaterVfxPack(spec: CharacterSpec): SkaterVfxPack {
  const skillId = spec.skill.id;

  let boulderShell: THREE.Group | null = null;
  if (skillId === 'avalanche_slam') {
    boulderShell = new THREE.Group();
    const rockMat = new THREE.MeshStandardMaterial({
      color: '#5a6e42',
      emissive: '#385c18',
      emissiveIntensity: 0.55,
      roughness: 0.85,
      flatShading: true,
      transparent: true,
      opacity: 0.86,
    });
    const core = new THREE.Mesh(sharedVfxGeo.boulder, rockMat);
    boulderShell.add(core);
    const mossMat = new THREE.MeshStandardMaterial({
      color: '#9cf52c',
      emissive: '#7ae81a',
      emissiveIntensity: 1.25,
      roughness: 0.45,
      flatShading: true,
    });
    for (let i = 0; i < 6; i++) {
      const a = (i / 6) * Math.PI * 2;
      const chunk = new THREE.Mesh(sharedVfxGeo.mossChunk, mossMat);
      chunk.position.set(Math.cos(a) * 0.76, Math.sin(a * 2) * 0.38, Math.sin(a) * 0.76);
      chunk.rotation.set(a, a * 0.7, 0);
      boulderShell.add(chunk);
    }
    boulderShell.position.y = 0.82;
    boulderShell.visible = false;
  }

  let ribbonStorm: THREE.Group | null = null;
  if (skillId === 'ribbon_spin_storm') {
    ribbonStorm = new THREE.Group();
    const redMat = new THREE.MeshBasicMaterial({
      color: '#ff385c',
      transparent: true,
      opacity: 0.88,
      depthWrite: false,
      side: THREE.DoubleSide,
    });
    const goldMat = new THREE.MeshBasicMaterial({
      color: '#ffe066',
      transparent: true,
      opacity: 0.92,
      depthWrite: false,
      side: THREE.DoubleSide,
    });
    const r1 = new THREE.Mesh(sharedVfxGeo.ribbonTorus, redMat);
    r1.rotation.x = Math.PI / 2 + 0.34;
    r1.position.y = 0.75;
    const r2 = new THREE.Mesh(sharedVfxGeo.ribbonTorus, goldMat);
    r2.rotation.x = Math.PI / 2 - 0.34;
    r2.position.y = 1.05;
    const r3 = new THREE.Mesh(sharedVfxGeo.ribbonTorusInner, redMat);
    r3.rotation.x = Math.PI / 2 + 0.18;
    r3.position.y = 0.42;
    ribbonStorm.add(r1, r2, r3);
    ribbonStorm.visible = false;
  }

  let stagAntlers: THREE.Group | null = null;
  if (skillId === 'stag_rush') {
    stagAntlers = new THREE.Group();
    const mat = new THREE.MeshBasicMaterial({
      color: '#64ffd6',
      transparent: true,
      opacity: 0.88,
      depthWrite: false,
    });
    for (const sx of [-1, 1]) {
      const main = new THREE.Mesh(sharedVfxGeo.antlerCone, mat);
      main.position.set(sx * 0.42, 1.95, 0.22);
      main.rotation.z = sx * -0.52;
      main.rotation.x = 0.32;
      const tineA = new THREE.Mesh(sharedVfxGeo.antlerCone, mat);
      tineA.scale.set(0.65, 0.58, 0.65);
      tineA.position.set(sx * 0.62, 2.15, 0.42);
      tineA.rotation.z = sx * -0.22;
      tineA.rotation.x = 0.65;
      const tineB = new THREE.Mesh(sharedVfxGeo.antlerCone, mat);
      tineB.scale.set(0.55, 0.48, 0.55);
      tineB.position.set(sx * 0.56, 2.24, 0.08);
      tineB.rotation.z = sx * -0.78;
      stagAntlers.add(main, tineA, tineB);
    }
    // Forward spectral prow chevron
    const prow = new THREE.Mesh(sharedVfxGeo.shieldArc, new THREE.MeshBasicMaterial({
      color: '#46f2b5',
      transparent: true,
      opacity: 0.38,
      depthWrite: false,
      side: THREE.DoubleSide,
    }));
    prow.scale.set(0.85, 0.72, 0.85);
    prow.position.set(0, 0.85, 0.18);
    stagAntlers.add(prow);
    stagAntlers.visible = false;
  }

  let owlWings: THREE.Group | null = null;
  if (skillId === 'owl_swoop_onetimer') {
    owlWings = new THREE.Group();
    const wingMat = new THREE.MeshBasicMaterial({
      color: '#b088ff',
      transparent: true,
      opacity: 0.82,
      depthWrite: false,
    });
    const tipMat = new THREE.MeshBasicMaterial({
      color: '#6efce0',
      transparent: true,
      opacity: 0.9,
      depthWrite: false,
    });
    for (const sx of [-1, 1]) {
      const wingPivot = new THREE.Group();
      wingPivot.name = sx < 0 ? 'wing_l' : 'wing_r';
      wingPivot.position.set(sx * 0.22, 1.15, -0.18);
      for (let f = 0; f < 3; f++) {
        const feather = new THREE.Mesh(sharedVfxGeo.wingFeather, f === 2 ? tipMat : wingMat);
        feather.scale.set(1.0 + f * 0.28, 1, 0.9 - f * 0.14);
        feather.position.set(sx * (0.42 + f * 0.24), 0.12 - f * 0.14, -f * 0.08);
        feather.rotation.z = sx * (0.28 - f * 0.18);
        feather.rotation.y = sx * -0.25;
        wingPivot.add(feather);
      }
      owlWings.add(wingPivot);
    }
    owlWings.visible = false;
  }

  let valkyrieShield: THREE.Group | null = null;
  if (skillId === 'valkyrie_shock_check') {
    valkyrieShield = new THREE.Group();
    const shieldMat = new THREE.MeshBasicMaterial({
      color: '#7ce4ff',
      transparent: true,
      opacity: 0.52,
      depthWrite: false,
      side: THREE.DoubleSide,
    });
    const arc = new THREE.Mesh(sharedVfxGeo.shieldArc, shieldMat);
    arc.position.set(0, 0.88, 0.16);
    const rim = new THREE.Mesh(
      sharedVfxGeo.ribbonTorus,
      new THREE.MeshBasicMaterial({
        color: '#ccf5ff',
        transparent: true,
        opacity: 0.78,
        depthWrite: false,
      })
    );
    rim.rotation.x = Math.PI / 2;
    rim.position.y = 0.92;
    rim.scale.setScalar(0.95);
    valkyrieShield.add(arc, rim);
    valkyrieShield.visible = false;
  }

  let warpRing: THREE.Group | null = null;
  if (skillId === 'sleigh_bell_warp' || skillId === 'frost_trail_surge') {
    warpRing = new THREE.Group();
    const isFrost = skillId === 'frost_trail_surge';
    const col = isFrost ? '#6ce5ff' : '#ffe470';
    const starMat = new THREE.MeshBasicMaterial({ color: col });
    for (let i = 0; i < 5; i++) {
      const a = (i / 5) * Math.PI * 2;
      const star = new THREE.Mesh(sharedVfxGeo.starOcta, starMat);
      star.position.set(Math.cos(a) * 0.82, 0.45 + (i % 2) * 0.45, Math.sin(a) * 0.82);
      warpRing.add(star);
    }
    const band = new THREE.Mesh(
      sharedVfxGeo.ribbonTorusInner,
      new THREE.MeshBasicMaterial({
        color: col,
        transparent: true,
        opacity: 0.65,
        depthWrite: false,
      })
    );
    band.rotation.x = Math.PI / 2;
    band.position.y = 0.25;
    warpRing.add(band);
    warpRing.visible = false;
  }

  // Golden Sisu / Unstoppable Halo above head
  const sisuCrown = new THREE.Mesh(
    sharedVfxGeo.crownTorus,
    new THREE.MeshBasicMaterial({
      color: '#ffd65c',
      transparent: true,
      opacity: 0.85,
      depthWrite: false,
    })
  );
  sisuCrown.rotation.x = Math.PI / 2;
  sisuCrown.position.y = 2.08 * spec.heightScale;
  sisuCrown.visible = false;

  // Orbiting daze stars when stunned (Jingle-Bell Shock, etc.)
  const stunStars = new THREE.Group();
  const stunMat = new THREE.MeshBasicMaterial({ color: '#ffe866' });
  for (let i = 0; i < 3; i++) {
    const a = (i / 3) * Math.PI * 2;
    const st = new THREE.Mesh(sharedVfxGeo.starOcta, stunMat);
    st.position.set(Math.cos(a) * 0.44, 0, Math.sin(a) * 0.44);
    stunStars.add(st);
  }
  stunStars.position.y = 2.02 * spec.heightScale;
  stunStars.visible = false;

  // Supercharged blade energy orb (for Cracker Slap, Ricochet Muck, Owl-Swoop)
  const chargedOrb = new THREE.Mesh(
    sharedVfxGeo.chargedOrb,
    new THREE.MeshBasicMaterial({
      color: spec.skill.color,
      transparent: true,
      opacity: 0.85,
      depthWrite: false,
    })
  );
  chargedOrb.visible = false;

  return {
    boulderShell,
    ribbonStorm,
    stagAntlers,
    owlWings,
    valkyrieShield,
    warpRing,
    sisuCrown,
    stunStars,
    chargedOrb,
  };
}

/** The last part of a knockdown is spent climbing back onto the skates. */
const GET_UP_SEC = 0.55;

export class Skater implements PuckOwnerRef {
  public readonly id: string;
  public readonly side: 'home' | 'away';
  public readonly team: TeamSpec;
  public readonly spec: CharacterSpec;
  public readonly rig: ArticulatedRig;
  public readonly group: THREE.Group;

  public readonly pos = new THREE.Vector3(0, RINK_DIMENSIONS.iceY, 0);
  public readonly vel = new THREE.Vector3();
  public yaw = 0; // 0 = +Z, PI/2 = +X, -PI/2 = -X

  public stamina = 1.0; // 0..1
  private staminaActiveLatch = false;
  public skillCooldown = 0;
  public skillActiveTimer = 0;

  // Combat / state timers
  public knockdownTimer = 0;
  public stunTimer = 0;
  public checkLungeTimer = 0;
  public checkCooldown = 0;
  public pokeTimer = 0;
  public sweepTripTimer = 0;
  public pokeCooldown = 0;
  public windupCharge = 0; // 0..1 slap-shot visual wind-up
  public shotFollowThrough = 0;

  // Ice slip-out & special skill movement timers
  public slipSpinTimer = 0;
  public slipSpinImmunity = 0;
  private slipSpinDir = 1;
  public owlLeapTimer = 0;
  public airHeight = 0;
  public airVelY = 0;
  public kickerCooldown = 0;
  private readonly tmpObstPos = new THREE.Vector3();
  public shockCheckTimer = 0;
  public frostTrailAccum = 0;
  public vfxTrailAccum = 0;
  private boulderRollAngle = 0;
  private ribbonSpinAngle = 0;

  // Tricks & Stylized Trick Shots
  public trickType: TrickType = 'none';
  public trickTimer = 0;
  public trickCooldown = 0;
  public trickDir = 1;
  public trickShotType: TrickShotType = 'none';
  public trickShotTimer = 0;
  public trickShotDuration = 0.52;
  public trickShotDir = 1;
  /** Trick shot that a tapped shot would start right now. */
  public readyTrick: TrickShot | null = null;
  private readyTrickTimer = 0;
  public pendingTrick: PendingTrickShot | null = null;
  public beatDefenderTimer = 0;
  public readonly defendersAheadIds = new Set<string>();

  // Buffs & penalties
  public speedBuffTimer = 0;
  public unTrippableTimer = 0;
  public knockdownImmuneTimer = 0;
  public shockCheckReady = false;
  public crackerShotReady = false;
  public ricochetShotReady = false;
  public owlSwoopReady = false;
  public slowDebuffTimer = 0;
  public inPenaltyBox = false;
  public penaltyTimer = 0;

  // Per-skater 3D skill & status visual attachments
  private readonly vfx: SkaterVfxPack;

  // Animation accumulators & pass stick-reach state
  private celebrateTimer = 0;
  private prevYaw = 0;
  private prevSpeed = 0;
  private lastInputMag = 0;
  private idlePhase = 0;
  private leanRoll = 0;
  private leanPitch = 0;
  private boardBraceTilt = 0;
  private chestLeadYaw = 0;
  private headLookYaw = 0;
  private isBackSkating = false;
  private isBraking = false;
  private joltCooldown = 0;
  private turnRate = 0;
  /** Which way the body faces while going down, relative to `yaw`. */
  private fallYaw = 0;
  private fallStyle: 'back' | 'front' | 'boards' = 'back';
  private cutSprayCooldown = 0;
  public reachTarget: THREE.Vector3 | null = null;
  private reachCatchHoldTimer = 0;
  private readonly savedReachPoint = new THREE.Vector3();
  private readonly reachPoint = new THREE.Vector3();
  private readonly tmpVec = new THREE.Vector3();
  private readonly tmpBladeWorld = new THREE.Vector3();
  /** Puck on the stick, in local metres (+X left, +Z ahead), and the state of the hands moving it. */
  private readonly carry = { x: 0, z: 1, vx: 0, vz: 0, sway: 0, amp: 0, clock: 0, side: 1, angle: 0.3 };
  private carrying = false;
  private carryYaw = 0;

  constructor(side: 'home' | 'away', team: TeamSpec, spec: CharacterSpec) {
    this.id = `${side}_${spec.id}`;
    this.side = side;
    this.team = team;
    this.spec = spec;
    this.rig = buildCharacterRig(team, spec);
    this.group = this.rig.root;
    this.group.position.copy(this.pos);

    this.vfx = createSkaterVfxPack(spec);
    // Deterministic staggered breathing/idle phase per skater ID
    let h = 0;
    for (let i = 0; i < this.id.length; i++) h = (h * 31 + this.id.charCodeAt(i)) | 0;
    this.idlePhase = (Math.abs(h) % 100) * 0.0628;
    if (this.vfx.boulderShell) this.group.add(this.vfx.boulderShell);
    if (this.vfx.ribbonStorm) this.group.add(this.vfx.ribbonStorm);
    if (this.vfx.stagAntlers) this.group.add(this.vfx.stagAntlers);
    if (this.vfx.owlWings) this.group.add(this.vfx.owlWings);
    if (this.vfx.valkyrieShield) this.group.add(this.vfx.valkyrieShield);
    if (this.vfx.warpRing) this.group.add(this.vfx.warpRing);
    this.group.add(this.vfx.sisuCrown, this.vfx.stunStars, this.vfx.chargedOrb);
  }

  public get maxSpeed(): number {
    // 33% slower, readable arcade hockey pace (~5.0 .. 8.4 m/s on 60m rink)
    return (7.4 + this.spec.stats.speed * 0.52) * 0.67;
  }

  public get accelRate(): number {
    return (15 + this.spec.stats.accel * 1.9) * 0.67;
  }

  public get weight(): number {
    return (0.72 + this.spec.stats.balance * 0.065) * this.spec.widthScale;
  }

  public get canAct(): boolean {
    return !this.inPenaltyBox && this.knockdownTimer <= 0 && this.stunTimer <= 0;
  }

  public get isRibbonSpinActive(): boolean {
    return this.skillActiveTimer > 0 && this.spec.skill.id === 'ribbon_spin_storm';
  }

  public get isBoulderRolling(): boolean {
    return this.skillActiveTimer > 0 && this.spec.skill.id === 'avalanche_slam';
  }

  public get isStagRushing(): boolean {
    return this.skillActiveTimer > 0 && this.spec.skill.id === 'stag_rush';
  }

  /** True when launched off a jump kicker or executing Owl-Swoop (immune to ground hazards & pokes, NOT offside). */
  public get isAirborne(): boolean {
    return this.airHeight > 0.25 || this.owlLeapTimer > 0;
  }

  public resetAt(x: number, z: number, facingYaw: number): void {
    this.pos.set(x, RINK_DIMENSIONS.iceY, z);
    this.vel.set(0, 0, 0);
    this.yaw = facingYaw;
    this.knockdownTimer = 0;
    this.stunTimer = 0;
    this.checkLungeTimer = 0;
    this.pokeTimer = 0;
    this.sweepTripTimer = 0;
    this.trickTimer = 0;
    this.trickType = 'none';
    this.trickShotTimer = 0;
    this.trickShotType = 'none';
    this.clearTrickPlan();
    this.beatDefenderTimer = 0;
    this.defendersAheadIds.clear();
    this.slipSpinTimer = 0;
    this.slipSpinImmunity = 0;
    this.slowDebuffTimer = 0;
    this.owlLeapTimer = 0;
    this.airHeight = 0;
    this.airVelY = 0;
    this.kickerCooldown = 0;
    this.shockCheckTimer = 0;
    this.shockCheckReady = false;
    this.boulderRollAngle = 0;
    this.ribbonSpinAngle = 0;
    this.windupCharge = 0;
    this.shotFollowThrough = 0;
    this.celebrateTimer = 0;
    this.prevYaw = facingYaw;
    this.prevSpeed = 0;
    this.lastInputMag = 0;
    this.leanRoll = 0;
    this.leanPitch = 0;
    this.boardBraceTilt = 0;
    this.chestLeadYaw = 0;
    this.headLookYaw = 0;
    this.isBackSkating = false;
    this.cutSprayCooldown = 0;
    this.rig.modelRoot.rotation.set(0, 0, 0);
    this.rig.modelRoot.position.y = 0;
    this.syncTransform();
  }

  public triggerCelebration(duration = 3.2): void {
    this.celebrateTimer = duration;
  }

  public triggerPassCatch(puckWorldPos: THREE.Vector3): void {
    this.savedReachPoint.copy(puckWorldPos);
    this.reachCatchHoldTimer = 0.22;
    const dx = puckWorldPos.x - this.pos.x;
    const dz = puckWorldPos.z - this.pos.z;
    if (Math.hypot(dx, dz) > 0.2) {
      const targetYaw = Math.atan2(dx, dz);
      let diff = targetYaw - this.yaw;
      while (diff > Math.PI) diff -= Math.PI * 2;
      while (diff < -Math.PI) diff += Math.PI * 2;
      this.yaw += diff * 0.45;
    }
  }

  private clearTrickPlan(): void {
    this.readyTrick = null;
    this.readyTrickTimer = 0;
    this.pendingTrick = null;
  }

  /** Starts the motion; the puck leaves when the pending timer runs out. */
  public beginTrickShot(
    type: TrickShot,
    deception: number,
    mouse: { x: number; z: number } | null
  ): void {
    this.clearTrickPlan();
    this.trickTimer = 0;
    this.trickType = 'none';
    this.windupCharge = 0;
    this.pendingTrick = { type, timer: TRICK_SHOTS[type].windup, deception, mouse };
    this.startTrickShot(type, this.pos.z >= 0 ? -1 : 1);
  }

  public startTrickShot(type: Exclude<TrickShotType, 'none'>, dir = 1): void {
    this.trickShotType = type;
    this.trickShotDir = dir >= 0 ? 1 : -1;
    this.trickShotDuration =
      type === 'spinorama' ? 0.76 : type === 'michigan' ? 0.78 : type === 'between_legs' ? 0.68 : 0.65;
    this.trickShotTimer = this.trickShotDuration;
    this.shotFollowThrough = Math.max(this.shotFollowThrough, 0.42);
  }

  public startTrick(type: TrickType, dir = 1): boolean {
    if (!this.canAct || this.trickCooldown > 0) return false;
    this.trickType = type;
    this.trickDir = dir;
    this.trickTimer = type === 'spin' ? 0.52 : 0.36;
    this.trickCooldown = 0.85 - this.spec.stats.trickiness * 0.035;
    this.readyTrick = trickShotAfter(type);
    this.readyTrickTimer = TRICK_READY_SEC;

    // Apply crisp lateral burst for toe-drag (in right-handed XZ with forward (sin,cos), skater's RIGHT is (-cos, sin))
    if (type === 'toedrag_left' || type === 'toedrag_right') {
      const sideSign = type === 'toedrag_right' ? 1 : -1;
      const rightX = -Math.cos(this.yaw);
      const rightZ = Math.sin(this.yaw);
      this.vel.x += rightX * sideSign * 4.15;
      this.vel.z += rightZ * sideSign * 4.15;
    }
    // Drawing the puck back costs speed
    if (type === 'pullback') this.vel.multiplyScalar(0.72);
    return true;
  }

  public startCheckLunge(forceShock = false): boolean {
    if (!this.canAct || (!forceShock && this.checkCooldown > 0)) return false;
    const powered = forceShock || this.shockCheckReady;
    this.checkLungeTimer = powered ? 0.38 : 0.26;
    this.checkCooldown = powered ? 0.85 : 1.05;
    const fx = Math.sin(this.yaw);
    const fz = Math.cos(this.yaw);
    const lungeBoost = powered ? 4.8 : 2.7;
    this.vel.x += fx * lungeBoost;
    this.vel.z += fz * lungeBoost;
    const cap = this.maxSpeed * (powered ? 1.46 : 1.22);
    const cur = Math.hypot(this.vel.x, this.vel.z);
    if (cur > cap && cur > 0.01) {
      this.vel.x = (this.vel.x / cur) * cap;
      this.vel.z = (this.vel.z / cur) * cap;
    }
    return true;
  }

  public startPoke(isSweepTrip: boolean): boolean {
    if (!this.canAct || this.pokeCooldown > 0) return false;
    if (isSweepTrip) {
      this.sweepTripTimer = 0.32;
      this.pokeCooldown = 0.85;
    } else {
      this.pokeTimer = 0.2;
      this.pokeCooldown = 0.48;
    }
    return true;
  }

  public applyKnockdown(impulseX: number, impulseZ: number, duration = 1.45): boolean {
    if (this.knockdownImmuneTimer > 0) return false;
    this.knockdownTimer = Math.max(this.knockdownTimer, duration);
    this.chooseFall(impulseX, impulseZ);
    this.vel.x = impulseX;
    this.vel.z = impulseZ;
    this.windupCharge = 0;
    this.checkLungeTimer = 0;
    this.pokeTimer = 0;
    this.sweepTripTimer = 0;
    this.trickTimer = 0;
    this.trickType = 'none';
    this.trickShotTimer = 0;
    this.trickShotType = 'none';
    this.clearTrickPlan();
    this.beatDefenderTimer = 0;
    this.defendersAheadIds.clear();
    this.slipSpinTimer = 0;
    this.owlLeapTimer = 0;
    this.airHeight = 0;
    this.airVelY = 0;
    this.kickerCooldown = 0;
    return true;
  }

  /** Hits from the front put a player on their back, hits from behind on their face, and the boards hold them up. */
  private chooseFall(dirX: number, dirZ: number): void {
    const len = Math.hypot(dirX, dirZ);
    this.fallStyle = 'back';
    this.fallYaw = 0;
    if (len < 0.5) return;
    const nx = dirX / len;
    const nz = dirZ / len;
    const intoBoards =
      isNearBoards(this.pos.x, this.pos.z, 1.5) && !isNearBoards(this.pos.x - nx * 0.8, this.pos.z - nz * 0.8, 1.5);
    const forward = !intoBoards && nx * Math.sin(this.yaw) + nz * Math.cos(this.yaw) > 0.1;
    this.fallStyle = intoBoards ? 'boards' : forward ? 'front' : 'back';
    const facing = forward ? Math.atan2(nx, nz) : Math.atan2(-nx, -nz);
    this.fallYaw = Math.atan2(Math.sin(facing - this.yaw), Math.cos(facing - this.yaw));
  }

  public applyTrip(duration = 1.55): boolean {
    if (this.unTrippableTimer > 0 || this.knockdownImmuneTimer > 0) return false;
    this.knockdownTimer = Math.max(this.knockdownTimer, duration);
    this.chooseFall(this.vel.x, this.vel.z);
    this.vel.multiplyScalar(0.75);
    this.windupCharge = 0;
    this.checkLungeTimer = 0;
    this.pokeTimer = 0;
    this.sweepTripTimer = 0;
    this.trickTimer = 0;
    this.trickShotTimer = 0;
    this.trickShotType = 'none';
    this.clearTrickPlan();
    this.beatDefenderTimer = 0;
    this.defendersAheadIds.clear();
    this.slipSpinTimer = 0;
    this.owlLeapTimer = 0;
    this.airHeight = 0;
    this.airVelY = 0;
    this.kickerCooldown = 0;
    return true;
  }

  public getBladeWorldPosition(out: THREE.Vector3): THREE.Vector3 {
    // Continuous protective orbiting puck shield during Ribbon Spin-Storm!
    if (this.isRibbonSpinActive) {
      const spinAngle = this.yaw + this.ribbonSpinAngle;
      out.set(
        this.pos.x + Math.sin(spinAngle) * 0.78,
        RINK_DIMENSIONS.iceY + 0.04,
        this.pos.z + Math.cos(spinAngle) * 0.78
      );
      this.tmpVec.set(0, 0, 0);
      resolveRinkBounds(out, this.tmpVec, MATCH_CONFIG.puckRadius + 0.04, 0, false);
      resolveSkaterGoalCageCollision(out, this.tmpVec, MATCH_CONFIG.puckRadius + 0.02);
      return out;
    }

    if (this.trickTimer > 0 && this.trickType === 'spin') {
      const spinAngle = this.yaw + (1 - this.trickTimer / 0.52) * Math.PI * 2;
      out.set(
        this.pos.x + Math.sin(spinAngle) * 0.72,
        RINK_DIMENSIONS.iceY + 0.03,
        this.pos.z + Math.cos(spinAngle) * 0.72
      );
      this.tmpVec.set(0, 0, 0);
      resolveRinkBounds(out, this.tmpVec, MATCH_CONFIG.puckRadius + 0.04, 0, false);
      resolveSkaterGoalCageCollision(out, this.tmpVec, MATCH_CONFIG.puckRadius + 0.02);
      return out;
    }

    const sinY = Math.sin(this.yaw);
    const cosY = Math.cos(this.yaw);
    const rightX = cosY;
    const rightZ = -sinY;

    // During slap-shot windup, boulder roll, or airborne tricks, keep puck grounded in the front strike zone
    // (don't lift the puck over the skater's shoulder during a backswing!)
    if (this.isBoulderRolling || this.trickType === 'airflip') {
      const sideOffset = this.rig.bladeTipLocal.x;
      const fwdOffset = this.trickType === 'airflip' ? 1.05 : this.rig.bladeTipLocal.z + 0.16;
      const liftY =
        this.trickType === 'airflip' && this.trickTimer > 0
          ? 0.025 + 0.56 * Math.sin((this.trickTimer / 0.36) * Math.PI)
          : 0.025;
      out.set(
        this.pos.x + sinY * fwdOffset + rightX * sideOffset,
        RINK_DIMENSIONS.iceY + liftY,
        this.pos.z + cosY * fwdOffset + rightZ * sideOffset
      );
      this.tmpVec.set(0, 0, 0);
      resolveRinkBounds(out, this.tmpVec, MATCH_CONFIG.puckRadius + 0.04, 0, false);
      resolveSkaterGoalCageCollision(out, this.tmpVec, MATCH_CONFIG.puckRadius + 0.02);
      return out;
    }

    if (this.carrying) {
      const x = this.carry.x + this.carry.sway;
      out.set(
        this.pos.x + sinY * this.carry.z + rightX * x,
        RINK_DIMENSIONS.iceY + 0.025,
        this.pos.z + cosY * this.carry.z + rightZ * x
      );
      this.tmpVec.set(0, 0, 0);
      resolveRinkBounds(out, this.tmpVec, MATCH_CONFIG.puckRadius + 0.04, 0, false);
      resolveSkaterGoalCageCollision(out, this.tmpVec, MATCH_CONFIG.puckRadius + 0.02);
      return out;
    }

    // Track the ACTUAL 3D rendered hockey stick blade pocket so the puck visibly stays cradled on the blade!
    if (this.rig.getBladePocketWorld(out)) {
      const fwdNudge = 0.07;
      const innerSign = this.rig.bladeTipLocal.x >= 0 ? -1 : 1;
      out.x += sinY * fwdNudge + rightX * innerSign * 0.025;
      out.z += cosY * fwdNudge + rightZ * innerSign * 0.025;
      out.y = RINK_DIMENSIONS.iceY + 0.025;
      this.tmpVec.set(0, 0, 0);
      resolveRinkBounds(out, this.tmpVec, MATCH_CONFIG.puckRadius + 0.04, 0, false);
      resolveSkaterGoalCageCollision(out, this.tmpVec, MATCH_CONFIG.puckRadius + 0.02);
      return out;
    }

    // Fallback if rig has no blade pocket node
    const sideOffset = this.rig.bladeTipLocal.x;
    const fwdOffset = this.rig.bladeTipLocal.z + 0.08;
    out.set(
      this.pos.x + sinY * fwdOffset + rightX * sideOffset,
      RINK_DIMENSIONS.iceY + 0.025,
      this.pos.z + cosY * fwdOffset + rightZ * sideOffset
    );
    this.tmpVec.set(0, 0, 0);
    resolveRinkBounds(out, this.tmpVec, MATCH_CONFIG.puckRadius + 0.04, 0, false);
    resolveSkaterGoalCageCollision(out, this.tmpVec, MATCH_CONFIG.puckRadius + 0.02);
    return out;
  }

  public update(
    delta: number,
    moveX: number,
    moveZ: number,
    sprint: boolean,
    hasPuck: boolean,
    surface: IceModifierSample,
    teamSpeedBonus = 1.0,
    stickObstacles?: readonly StickObstacle[],
    backSkateFaceTarget?: { x: number; z: number } | null,
    arena?: SkaterArenaContext
  ): { hardBrake: boolean; hitBoardHard: boolean; slipSpun: boolean; landed?: boolean } {
    let hardBrake = false;
    let hitBoardHard = false;
    let slipSpun = false;
    let landed = false;

    // Tick timers
    if (this.skillCooldown > 0) this.skillCooldown = Math.max(0, this.skillCooldown - delta);
    if (this.skillActiveTimer > 0) this.skillActiveTimer = Math.max(0, this.skillActiveTimer - delta);
    if (this.knockdownTimer > 0) this.knockdownTimer = Math.max(0, this.knockdownTimer - delta);
    if (this.stunTimer > 0) this.stunTimer = Math.max(0, this.stunTimer - delta);
    if (this.joltCooldown > 0) this.joltCooldown -= delta;
    if (this.checkLungeTimer > 0) this.checkLungeTimer = Math.max(0, this.checkLungeTimer - delta);
    if (this.checkCooldown > 0) this.checkCooldown = Math.max(0, this.checkCooldown - delta);
    if (this.pokeTimer > 0) this.pokeTimer = Math.max(0, this.pokeTimer - delta);
    if (this.sweepTripTimer > 0) this.sweepTripTimer = Math.max(0, this.sweepTripTimer - delta);
    if (this.pokeCooldown > 0) this.pokeCooldown = Math.max(0, this.pokeCooldown - delta);
    if (this.trickCooldown > 0) this.trickCooldown = Math.max(0, this.trickCooldown - delta);
    if (this.shotFollowThrough > 0) this.shotFollowThrough = Math.max(0, this.shotFollowThrough - delta);
    if (this.speedBuffTimer > 0) this.speedBuffTimer = Math.max(0, this.speedBuffTimer - delta);
    if (this.unTrippableTimer > 0) this.unTrippableTimer = Math.max(0, this.unTrippableTimer - delta);
    if (this.knockdownImmuneTimer > 0) this.knockdownImmuneTimer = Math.max(0, this.knockdownImmuneTimer - delta);
    if (this.slowDebuffTimer > 0) this.slowDebuffTimer = Math.max(0, this.slowDebuffTimer - delta);
    if (this.celebrateTimer > 0) this.celebrateTimer = Math.max(0, this.celebrateTimer - delta);
    if (this.reachCatchHoldTimer > 0) this.reachCatchHoldTimer = Math.max(0, this.reachCatchHoldTimer - delta);
    if (this.slipSpinTimer > 0) this.slipSpinTimer = Math.max(0, this.slipSpinTimer - delta);
    if (this.slipSpinImmunity > 0) this.slipSpinImmunity = Math.max(0, this.slipSpinImmunity - delta);
    if (this.owlLeapTimer > 0) this.owlLeapTimer = Math.max(0, this.owlLeapTimer - delta);
    if (this.kickerCooldown > 0) this.kickerCooldown = Math.max(0, this.kickerCooldown - delta);
    if (this.cutSprayCooldown > 0) this.cutSprayCooldown = Math.max(0, this.cutSprayCooldown - delta);
    this.idlePhase += delta * 2.9;

    if (this.shockCheckTimer > 0) {
      this.shockCheckTimer = Math.max(0, this.shockCheckTimer - delta);
      if (this.shockCheckTimer <= 0) this.shockCheckReady = false;
    }

    if (this.trickTimer > 0) {
      this.trickTimer = Math.max(0, this.trickTimer - delta);
      if (this.trickTimer <= 0) this.trickType = 'none';
    }
    if (this.readyTrickTimer > 0) {
      this.readyTrickTimer -= delta;
      if (this.readyTrickTimer <= 0) this.readyTrick = null;
    }
    if (this.trickShotTimer > 0) {
      this.trickShotTimer = Math.max(0, this.trickShotTimer - delta);
      if (this.trickShotTimer <= 0) this.trickShotType = 'none';
    }
    if (this.beatDefenderTimer > 0) {
      this.beatDefenderTimer = Math.max(0, this.beatDefenderTimer - delta);
    }

    if (this.inPenaltyBox) {
      this.penaltyTimer = Math.max(0, this.penaltyTimer - delta);
      this.syncTransform();
      this.animateRig(delta, 0, false);
      return { hardBrake: false, hitBoardHard: false, slipSpun: false };
    }

    const isAirborneOwl = this.isAirborne;
    const isSleighWarp = this.skillActiveTimer > 0 && this.spec.skill.id === 'sleigh_bell_warp';
    const isFrostSurge = this.skillActiveTimer > 0 && this.spec.skill.id === 'frost_trail_surge';
    const isStagRush = this.isStagRushing;
    const isBoulderRoll = this.isBoulderRolling;
    const isRibbonSpin = this.isRibbonSpinActive;

    // Trigger genuine ice spin-out when hitting Mucus Splat or Frost-Trail Ribbon (respecting airborne owl & immunity!)
    // Note: sampleIceSurface already excludes trolls from mucus/snot_slush, so frost_ribbon works on ALL foes including trolls!
    if (
      surface.slipSpin &&
      this.canAct &&
      !isAirborneOwl &&
      this.unTrippableTimer <= 0 &&
      this.knockdownImmuneTimer <= 0 &&
      this.slipSpinImmunity <= 0
    ) {
      this.slipSpinTimer = 0.65;
      this.slipSpinImmunity = 1.65;
      this.slipSpinDir = Math.random() < 0.5 ? 1 : -1;
      this.slowDebuffTimer = Math.max(this.slowDebuffTimer, 0.85);
      slipSpun = true;
    }

    if (this.slipSpinTimer > 0) {
      this.yaw += delta * 15.0 * this.slipSpinDir;
    }
    if (isRibbonSpin) {
      this.ribbonSpinAngle += delta * 13.5;
    }

    // Stamina management with hysteresis so low stamina never flickers sprint on/off
    const inputMag = Math.hypot(moveX, moveZ);
    const wantsSprint = (sprint || isSleighWarp || isFrostSurge) && inputMag > 0.25 && this.canAct;
    const sprintThreshold = this.staminaActiveLatch ? 0.05 : 0.2;
    const isSprinting = wantsSprint && this.stamina > sprintThreshold;
    this.staminaActiveLatch = isSprinting;
    if (isSleighWarp) {
      this.stamina = 1.0;
    } else if (isSprinting && !isFrostSurge) {
      this.stamina = Math.max(0, this.stamina - delta * 0.34);
    } else {
      this.stamina = Math.min(1, this.stamina + delta * 0.22);
    }

    const activeWarp = isSleighWarp || isFrostSurge || isStagRush || isBoulderRoll;
    // Airborne owl swoop glides cleanly over ground puddles/slush!
    const effSurfaceSpeed = isAirborneOwl ? Math.max(1.0, surface.speedMult) : surface.speedMult;
    const effSurfaceGrip = isAirborneOwl ? 1.0 : surface.gripMult;

    const boostMult = Math.min(
      1.82,
      teamSpeedBonus *
        (isSprinting ? 1.24 : 1.0) *
        (this.speedBuffTimer > 0 ? 1.22 : 1.0) *
        (activeWarp ? 1.32 : 1.0) *
        (isRibbonSpin ? 1.15 : 1.0) *
        (isAirborneOwl ? 1.28 : 1.0)
    );
    const topSpeed =
      this.maxSpeed *
      boostMult *
      effSurfaceSpeed *
      (this.slowDebuffTimer > 0 && !isAirborneOwl ? 0.64 : 1.0) *
      (hasPuck ? 0.94 : 1.0) *
      (this.windupCharge > 0.05 ? 0.68 : 1.0);

    this.isBackSkating = false;
    const weightScale = THREE.MathUtils.clamp(this.weight, 0.78, 1.35);

    // Special ice movement modes!
    if (isBoulderRoll && this.canAct) {
      // Heavy rolling moss boulder: maintains strong forward bowling momentum on ice with wide carving steers!
      if (inputMag > 0.15) {
        const desiredYaw = Math.atan2(moveX, moveZ);
        let diff = desiredYaw - this.yaw;
        while (diff > Math.PI) diff -= Math.PI * 2;
        while (diff < -Math.PI) diff += Math.PI * 2;
        this.yaw += diff * (1 - Math.exp(-delta * 3.8));
      }
      const rollSpeed = Math.max(topSpeed, 10.4);
      const fx = Math.sin(this.yaw);
      const fz = Math.cos(this.yaw);
      const steer = 1 - Math.exp(-delta * 5.2);
      this.vel.x = THREE.MathUtils.lerp(this.vel.x, fx * rollSpeed, steer);
      this.vel.z = THREE.MathUtils.lerp(this.vel.z, fz * rollSpeed, steer);
    } else if (isStagRush && this.canAct) {
      // Spectral Stag Rush: powerful forward charge with agile antler-carving turns!
      if (inputMag > 0.15) {
        const desiredYaw = Math.atan2(moveX, moveZ);
        let diff = desiredYaw - this.yaw;
        while (diff > Math.PI) diff -= Math.PI * 2;
        while (diff < -Math.PI) diff += Math.PI * 2;
        this.yaw += diff * (1 - Math.exp(-delta * 8.5));
      }
      const chargeSpeed = Math.max(topSpeed, 9.6);
      const fx = Math.sin(this.yaw);
      const fz = Math.cos(this.yaw);
      const steer = 1 - Math.exp(-delta * 7.2);
      this.vel.x = THREE.MathUtils.lerp(this.vel.x, fx * chargeSpeed, steer);
      this.vel.z = THREE.MathUtils.lerp(this.vel.z, fz * chargeSpeed, steer);
    } else if (this.canAct && inputMag > 0.08) {
      const dirX = moveX / Math.max(inputMag, 1);
      const dirZ = moveZ / Math.max(inputMag, 1);
      const targetVx = dirX * topSpeed;
      const targetVz = dirZ * topSpeed;

      // Detect hard hockey-stop braking (input opposes velocity)
      const curSpeed = Math.hypot(this.vel.x, this.vel.z);
      if (curSpeed > 3.2 && !isAirborneOwl) {
        const dot = (this.vel.x * moveX + this.vel.z * moveZ) / (curSpeed * inputMag);
        if (dot < -0.5) {
          hardBrake = true;
        }
      }

      if (isSleighWarp && this.slipSpinTimer <= 0) {
        // True razor-sharp zero-drift turns on ice: cancel lateral drift immediately and snap speed along heading!
        const nextSpeed = THREE.MathUtils.lerp(curSpeed, topSpeed, 1 - Math.exp(-delta * 14));
        this.vel.x = dirX * nextSpeed;
        this.vel.z = dirZ * nextSpeed;
      } else {
        const grip = this.slipSpinTimer > 0 ? 0.2 : effSurfaceGrip;
        // Two-stage stride acceleration: explosive first 3 strides, tapering toward top speed!
        const speedFrac = Math.min(1, curSpeed / Math.max(1, this.maxSpeed));
        const burstFactor = THREE.MathUtils.lerp(1.36, 0.88, speedFrac);
        const brakeBoost = hardBrake ? 1.52 : 1.0;
        const rate = ((this.accelRate / Math.max(this.maxSpeed, 1)) * 1.42 * grip * brakeBoost * burstFactor) / Math.sqrt(weightScale);
        const steerFactor = 1 - Math.exp(-delta * rate);
        this.vel.x += (targetVx - this.vel.x) * steerFactor;
        this.vel.z += (targetVz - this.vel.z) * steerFactor;

        // Anisotropic edge bite: bleed excess velocity sideways relative to skate blades for true carving arcs!
        if (!isAirborneOwl && this.slipSpinTimer <= 0 && curSpeed > 1.2) {
          const fx = Math.sin(this.yaw);
          const fz = Math.cos(this.yaw);
          const rx = -fz;
          const rz = fx;
          const vLat = this.vel.x * rx + this.vel.z * rz;
          const edgeBite = (4.8 * grip) / Math.sqrt(weightScale);
          const latKeep = Math.exp(-delta * edgeBite);
          const latRemoved = vLat * (1 - latKeep);
          this.vel.x -= rx * latRemoved;
          this.vel.z -= rz * latRemoved;
        }
      }

      // Check backward-skating ("defenseman transition"): keep hips open toward puck while gliding backward!
      if (this.slipSpinTimer <= 0) {
        let desiredYaw = Math.atan2(moveX, moveZ);
        if (backSkateFaceTarget && !hasPuck && !isSprinting && curSpeed < this.maxSpeed * 0.88) {
          const toPx = backSkateFaceTarget.x - this.pos.x;
          const toPz = backSkateFaceTarget.z - this.pos.z;
          const pDist = Math.hypot(toPx, toPz);
          if (pDist > 1.5 && pDist < 22) {
            const pDirX = toPx / pDist;
            const pDirZ = toPz / pDist;
            const moveDotPuck = dirX * pDirX + dirZ * pDirZ;
            if (moveDotPuck < -0.35) {
              desiredYaw = Math.atan2(pDirX, pDirZ);
              this.isBackSkating = true;
            }
          }
        }
        let diff = desiredYaw - this.yaw;
        while (diff > Math.PI) diff -= Math.PI * 2;
        while (diff < -Math.PI) diff += Math.PI * 2;
        const speedNorm = Math.min(1, curSpeed / 10.5);
        const turnBase = isSleighWarp ? 26.0 : THREE.MathUtils.lerp(15.5, 11.0, speedNorm);
        const turnRate = turnBase / Math.sqrt(weightScale);
        this.yaw += diff * (1 - Math.exp(-delta * turnRate));
      }
    } else {
      // Anisotropic ice-blade coasting: low forward glide drag, higher sideways edge drag!
      if (isAirborneOwl || this.knockdownTimer > 0) {
        const dampRate = this.knockdownTimer > 0 ? 2.4 : 0.65;
        const glideDamp = Math.exp(-dampRate * delta);
        this.vel.x *= glideDamp;
        this.vel.z *= glideDamp;
      } else {
        const fx = Math.sin(this.yaw);
        const fz = Math.cos(this.yaw);
        const rx = -fz;
        const rz = fx;
        const vFwd = this.vel.x * fx + this.vel.z * fz;
        const vLat = this.vel.x * rx + this.vel.z * rz;
        const fwdDamp = Math.exp((-0.82 / Math.sqrt(weightScale)) * delta);
        const latDamp = Math.exp((-5.2 * effSurfaceGrip) * delta);
        const nf = vFwd * fwdDamp;
        const nl = vLat * latDamp;
        this.vel.x = fx * nf + rx * nl;
        this.vel.z = fz * nf + rz * nl;
      }
    }

    // Apply external wind (Coach Arctic Tailwind)
    const windWeightScale = 1 / Math.max(0.75, this.weight);
    this.vel.x += surface.windX * windWeightScale * delta;
    this.vel.z += surface.windZ * windWeightScale * delta;

    // Integrate position (keep pos.y at iceY so 2D offside checks remain exact even while jumping!)
    this.pos.x += this.vel.x * delta;
    this.pos.z += this.vel.z * delta;
    this.pos.y = RINK_DIMENSIONS.iceY;

    // Jump kicker ramps & vertical arc physics
    let floorHeight = 0;
    if (arena?.kickers && arena.kickers.length > 0 && this.canAct) {
      const kRes = sampleKickerContact(
        this.pos,
        this.vel,
        MATCH_CONFIG.skaterRadius,
        arena.kickers,
        false,
        this.kickerCooldown <= 0 && this.airHeight < 0.25
      );
      if (kRes.onRamp && this.airHeight <= (kRes.rampY - RINK_DIMENSIONS.iceY) + 0.35) {
        floorHeight = Math.max(0, kRes.rampY - RINK_DIMENSIONS.iceY);
      }
      if (kRes.triggerLaunch && kRes.kickerId && kRes.kickerKind) {
        this.airVelY = Math.max(this.airVelY, kRes.launchVy);
        this.airHeight = Math.max(this.airHeight, floorHeight + 0.06);
        this.vel.x += kRes.boostX;
        this.vel.z += kRes.boostZ;
        this.kickerCooldown = kRes.kickerKind === 'spring_pad' ? 0.9 : 0.65;
        arena.onKickerLaunch?.(kRes.kickerId, kRes.kickerKind);
      }
    }
    if (this.airHeight > floorHeight || this.airVelY > 0) {
      this.airVelY -= 17.5 * delta;
      this.airHeight += this.airVelY * delta;
      if (this.airHeight <= floorHeight) {
        if (this.airVelY < -3.2) landed = true;
        this.airHeight = floorHeight;
        this.airVelY = 0;
      }
    } else {
      this.airHeight = floorHeight;
      this.airVelY = 0;
    }

    // Collide with rounded / morphed rink boards & solid goal cages (soft glancing slide instead of rubber bounce!)
    const boardRestitution = isBoulderRoll ? 0.82 : 0.12;
    const bRes = resolveRinkBounds(
      this.pos,
      this.vel,
      MATCH_CONFIG.skaterRadius,
      boardRestitution,
      false,
      arena?.shape ?? undefined
    );
    if (bRes.hitBoard) {
      if (isBoulderRoll && Math.hypot(this.vel.x, this.vel.z) > 1.5) {
        // Rolling boulder cleanly ricochets off the boards along its new velocity!
        this.yaw = Math.atan2(this.vel.x, this.vel.z);
        hitBoardHard = true;
      } else if (bRes.impactSpeed > 7.5) {
        hitBoardHard = true;
        this.boardBraceTilt = -Math.min(0.22, bRes.impactSpeed * 0.022);
      } else if (bRes.impactSpeed > 2.8) {
        this.boardBraceTilt = -0.09;
      }
    }
    // Collide with solid / bouncy arena modifier obstacles (high airborne jumps clear right over them!)
    if (arena?.obstacles && arena.obstacles.length > 0) {
      this.tmpObstPos.set(this.pos.x, RINK_DIMENSIONS.iceY + this.airHeight, this.pos.z);
      const oRes = resolveModifierObstacles(
        this.tmpObstPos,
        this.vel,
        MATCH_CONFIG.skaterRadius,
        arena.obstacles,
        false
      );
      if (oRes.hit && oRes.obstacleId && oRes.kind) {
        this.pos.x = this.tmpObstPos.x;
        this.pos.z = this.tmpObstPos.z;
        if (oRes.impactSpeed > 4.2) {
          this.boardBraceTilt = -Math.min(0.2, oRes.impactSpeed * 0.02);
        }
        arena.onObstacleHit?.(
          oRes.obstacleId,
          oRes.kind,
          oRes.contactX,
          oRes.contactZ,
          oRes.impactSpeed
        );
      }
    }
    resolveSkaterGoalCageCollision(this.pos, this.vel, MATCH_CONFIG.skaterRadius);

    this.lastInputMag = inputMag;
    const speed = Math.hypot(this.vel.x, this.vel.z);
    // Compute angular turn rate for carving bank roll and sharp-cut ice spray detection
    let yawDelta = this.yaw - this.prevYaw;
    while (yawDelta > Math.PI) yawDelta -= Math.PI * 2;
    while (yawDelta < -Math.PI) yawDelta += Math.PI * 2;
    const yawRate = delta > 0.001 ? yawDelta / delta : 0;
    this.prevYaw = this.yaw;

    this.turnRate = THREE.MathUtils.lerp(this.turnRate, yawRate, 1 - Math.exp(-delta * 9));
    this.isBraking =
      !this.isBackSkating && speed > 1.8 && inputMag > 0.1 && this.vel.x * moveX + this.vel.z * moveZ < -0.25 * speed * inputMag;

    const accelFwd = delta > 0.001 ? (speed - this.prevSpeed) / delta : 0;
    this.prevSpeed = speed;

    if (
      this.canAct &&
      !isAirborneOwl &&
      speed > 4.2 &&
      Math.abs(yawRate) > 3.6 &&
      this.cutSprayCooldown <= 0
    ) {
      hardBrake = true;
      this.cutSprayCooldown = 0.22;
    }

    // Smooth carving bank (weight-scaled roll into turn) + acceleration/braking pitch + board-brace tilt + chest lead
    const speedNormLean = Math.min(1, speed / 9.0);
    const weightLean = THREE.MathUtils.clamp(1.0 / Math.sqrt(weightScale), 0.78, 1.24);
    const targetRoll =
      this.canAct && !isBoulderRoll && !isRibbonSpin && this.slipSpinTimer <= 0
        ? THREE.MathUtils.clamp(-yawRate * speedNormLean * 0.075 * weightLean, -0.42, 0.42)
        : 0;
    const targetPitch =
      this.canAct && !isBoulderRoll && !isRibbonSpin
        ? (hardBrake
            ? -0.14
            : this.isBackSkating
              ? -0.05
              : THREE.MathUtils.clamp(accelFwd * 0.018 + speedNormLean * 0.085, -0.14, 0.19)) + this.boardBraceTilt
        : 0;
    const targetChestLead =
      this.canAct && !isBoulderRoll && !isRibbonSpin
        ? THREE.MathUtils.clamp(yawRate * 0.036, -0.22, 0.22)
        : 0;
    const leanAlpha = 1 - Math.exp(-delta * 10.5);
    this.leanRoll = THREE.MathUtils.lerp(this.leanRoll, targetRoll, leanAlpha);
    this.leanPitch = THREE.MathUtils.lerp(this.leanPitch, targetPitch, leanAlpha);
    this.chestLeadYaw = THREE.MathUtils.lerp(this.chestLeadYaw, targetChestLead, 1 - Math.exp(-delta * 11.5));
    this.boardBraceTilt *= Math.exp(-delta * 8.0);

    // Sync world transform BEFORE stick collision solver so root.matrixWorld reflects this frame's exact pos/yaw!
    this.syncTransform();
    this.updateCarry(delta, speed, hasPuck, stickObstacles);
    this.carryYaw = this.yaw;
    this.animateRig(delta, speed, hasPuck, stickObstacles);
    return { hardBrake, hitBoardHard, slipSpun, landed };
  }

  /**
   * Puts the blade where a loose puck will pass, as far as the arms allow, so the puck runs onto the stick. A puck that
   * will not come near is left alone.
   */
  public reachForPuck(pos: THREE.Vector3, vel: THREE.Vector3): void {
    const reach = this.rig.bladeTipLocal.z;
    const b = this.rig.bladeTipLocal.x >= 0 ? 1 : -1;
    const sin = Math.sin(this.yaw);
    const cos = Math.cos(this.yaw);
    // Everything relative to the skater, who is moving too
    const px = pos.x - this.pos.x;
    const pz = pos.z - this.pos.z;
    const vx = vel.x - this.vel.x;
    const vz = vel.z - this.vel.z;
    const hx = sin * reach * 1.05 + cos * b * reach * 0.25;
    const hz = cos * reach * 1.05 - sin * b * reach * 0.25;
    const t = THREE.MathUtils.clamp(((hx - px) * vx + (hz - pz) * vz) / Math.max(1, vx * vx + vz * vz), 0, 0.6);
    const x = px + vx * t;
    const z = pz + vz * t;
    const dist = Math.hypot(x, z);
    if (dist > reach * 1.9) return;
    let off = Math.atan2(x, z) - this.yaw;
    off = Math.atan2(Math.sin(off), Math.cos(off));
    if (Math.abs(off) > 2.2) return;
    const line = this.yaw + THREE.MathUtils.clamp(off, -1.25, 1.25);
    const r = THREE.MathUtils.clamp(dist, reach * 0.75, reach * 1.3);
    this.reachPoint.set(this.pos.x + Math.sin(line) * r, pos.y, this.pos.z + Math.cos(line) * r);
    this.reachTarget = this.reachPoint;
  }

  /** Takes the puck where it is and gives with it, instead of snapping it to the blade. */
  public receivePuck(pos: THREE.Vector3, vel: THREE.Vector3): void {
    const c = this.carry;
    const sin = Math.sin(this.yaw);
    const cos = Math.cos(this.yaw);
    const dx = pos.x - this.pos.x;
    const dz = pos.z - this.pos.z;
    // The hands soak up most of the speed of a hard pass
    const vx = THREE.MathUtils.clamp((vel.x - this.vel.x) * 0.22, -3, 3);
    const vz = THREE.MathUtils.clamp((vel.z - this.vel.z) * 0.22, -3, 3);
    c.x = dx * cos - dz * sin;
    c.z = dx * sin + dz * cos;
    c.vx = vx * cos - vz * sin;
    c.vz = vx * sin + vz * cos;
    c.sway = c.amp = c.clock = 0;
    c.side = 1;
    c.angle = 0.5;
    this.carrying = true;
  }

  /**
   * Stickhandling: where the puck wants to be and which side of it the blade is on. A skater with open ice pushes it
   * ahead on the forehand; slow, turning or under pressure it goes side to side, away from the nearest opponent.
   */
  private updateCarry(delta: number, speed: number, hasPuck: boolean, bodies?: readonly StickObstacle[]): void {
    const c = this.carry;
    const m = this.rig.body?.motion;
    if (!hasPuck || !m) {
      this.carrying = false;
      if (m) m.handle *= Math.exp(-delta * 8);
      return;
    }
    const lerp = THREE.MathUtils.lerp;
    const clamp = THREE.MathUtils.clamp;
    const b = this.rig.bladeTipLocal.x >= 0 ? 1 : -1;
    const reach = this.rig.bladeTipLocal.z;
    if (!this.carrying) {
      Object.assign(c, { x: b * reach * 0.24, z: reach * 1.12, vx: 0, vz: 0, sway: 0, amp: 0, clock: 0, side: 1, angle: 0.3 });
      this.carrying = true;
    }

    // In a snap turn the puck trails behind and is swept round, instead of swinging with the body
    let spin = this.yaw - this.carryYaw;
    spin = Math.atan2(Math.sin(spin), Math.cos(spin));
    const lag = (spin - clamp(spin, -delta * 3.5, delta * 3.5)) * 0.85;
    if (lag !== 0) {
      const cl = Math.cos(lag);
      const sl = Math.sin(lag);
      const cx = c.x;
      c.x = cx * cl - c.z * sl;
      c.z = cx * sl + c.z * cl;
    }

    // Nearest opponent in front or beside, in local space
    let pressure = 0;
    let shield = 0;
    if (bodies) {
      const sin = Math.sin(this.yaw);
      const cos = Math.cos(this.yaw);
      for (const o of bodies) {
        if (!o.id || o.id.startsWith(this.side) || !/^(home|away)_/.test(o.id)) continue;
        const dx = o.x - this.pos.x;
        const dz = o.z - this.pos.z;
        const d = Math.hypot(dx, dz);
        if (d > 2.6 || dx * sin + dz * cos < -0.7) continue;
        const near = clamp((2.6 - d) / 1.4, 0, 1);
        if (near <= pressure) continue;
        pressure = near;
        const off = dx * cos - dz * sin;
        shield = Math.abs(off) < 0.25 ? 0 : -Math.sign(off) * near;
      }
    }

    const turn = m.turn;
    let busy = Math.max(clamp((5.2 - speed) / 3.2, 0, 1) * 0.85, pressure, Math.abs(turn) * 0.7);
    let wantX = reach * (b * lerp(0.26, 0.1, busy) + shield * 0.34 + turn * 0.16);
    let wantZ = reach * (lerp(1.16, 1.04, busy) - Math.abs(shield) * 0.1);
    let stiffness = 11;
    const dekeing = this.trickTimer > 0;
    if (this.windupCharge > 0.04) {
      // Set up beside the front foot for a big shot
      wantX = b * reach * 0.42;
      wantZ = reach * 0.98;
      busy = 0;
    } else if (dekeing && (this.trickType === 'toedrag_left' || this.trickType === 'toedrag_right')) {
      wantX = (this.trickType === 'toedrag_right' ? -0.62 : 0.62) * reach;
      wantZ = reach * 0.92;
      stiffness = 22;
      busy = 0;
    } else if (dekeing && this.trickType === 'pullback') {
      wantX = b * 0.66 * reach;
      wantZ = 0.42 * reach;
      stiffness = 20;
      busy = 0;
    }

    // Critically damped, in steps short enough to stay stable on slow frames
    const steps = Math.max(1, Math.ceil(delta / 0.02));
    const dt = delta / steps;
    for (let i = 0; i < steps; i++) {
      c.vx += (stiffness * stiffness * (wantX - c.x) - 2 * stiffness * c.vx) * dt;
      c.vz += (stiffness * stiffness * (wantZ - c.z) - 2 * stiffness * c.vz) * dt;
      c.x += c.vx * dt;
      c.z += c.vz * dt;
    }

    const ease = (rate: number): number => 1 - Math.exp(-delta * rate);
    c.clock = (c.clock + delta * lerp(0.95, 1.7 + this.spec.stats.trickiness * 0.03, busy)) % 1;
    const wave = c.clock * Math.PI * 2;
    c.amp += (reach * (busy < 0.05 ? 0 : lerp(0.05, 0.25, busy)) - c.amp) * ease(5);
    c.sway = Math.sin(wave) * c.amp;

    // The blade pushes from behind, and hops over the puck just before each change of direction
    const across = busy > 0.3 && c.amp > 0.07 * reach;
    let side = 1;
    if (across) side = -b * Math.sign(Math.cos(wave + 0.55));
    else if (dekeing) side = Math.sign(wantX - c.x) === -b ? 1 : -1;
    else if ((c.x + c.sway) * b < -0.14 * reach) side = -1;
    c.side += (side - c.side) * ease(20);
    c.angle += ((dekeing ? 1.3 : lerp(0.25, 1.2, across ? busy : side < 0 ? 1 : 0)) - c.angle) * ease(10);
    m.bladeSide = c.side;
    m.bladeAngle = c.angle;
    m.bladeLift = Math.max(0, 1 - Math.abs(c.side) * 1.25) * 0.085;
    m.handle += (clamp((c.x + c.sway * 0.8) / (reach * 0.5), -1, 1) - m.handle) * ease(14);
  }

  private animateRig(
    delta: number,
    speed: number,
    hasPuck: boolean,
    stickObstacles?: readonly StickObstacle[]
  ): void {
    const r = this.rig;
    const now = performance.now() * 0.001;

    // Aura ring feedback when skill/buff/debuff active
    const auraMat = r.auraMesh.material as THREE.MeshBasicMaterial;
    if (this.skillActiveTimer > 0 || this.speedBuffTimer > 0 || this.knockdownImmuneTimer > 0 || this.shockCheckReady) {
      auraMat.color.set(this.knockdownImmuneTimer > 0 && this.skillActiveTimer <= 0 ? '#ffd452' : this.spec.skill.color);
      auraMat.opacity = 0.62 + Math.sin(now * 12) * 0.22;
      r.auraMesh.scale.setScalar(this.spec.widthScale * (1.22 + Math.sin(now * 9) * 0.1));
      r.auraMesh.rotation.z += delta * 4.2;
    } else if (this.slowDebuffTimer > 0) {
      auraMat.color.set('#8af52a');
      auraMat.opacity = 0.48;
      r.auraMesh.scale.setScalar(this.spec.widthScale * 1.15);
      r.auraMesh.rotation.z -= delta * 2.2;
    } else {
      auraMat.color.set(this.spec.skill.color);
      auraMat.opacity = 0;
    }
    r.auraMesh.visible = auraMat.opacity > 0.005;

    // Update per-skater 3D skill & status overlays
    const vfx = this.vfx;
    if (vfx.boulderShell) {
      const rolling = this.isBoulderRolling;
      vfx.boulderShell.visible = rolling;
      if (rolling) {
        vfx.boulderShell.rotation.x += delta * 15;
        vfx.boulderShell.rotation.z = Math.sin(now * 16) * 0.12;
      }
    }
    if (vfx.ribbonStorm) {
      const spinning = this.isRibbonSpinActive;
      vfx.ribbonStorm.visible = spinning;
      if (spinning) {
        vfx.ribbonStorm.rotation.y += delta * 14;
        vfx.ribbonStorm.children[0].rotation.z += delta * 6;
        vfx.ribbonStorm.children[1].rotation.z -= delta * 7.5;
      }
    }
    if (vfx.stagAntlers) {
      const rushing = this.isStagRushing;
      vfx.stagAntlers.visible = rushing;
      if (rushing) {
        vfx.stagAntlers.scale.setScalar(1.0 + Math.sin(now * 18) * 0.06);
      }
    }
    if (vfx.owlWings) {
      const showWings = this.owlLeapTimer > 0 || this.owlSwoopReady;
      vfx.owlWings.visible = showWings;
      if (showWings) {
        const flap = Math.sin(now * (this.owlLeapTimer > 0 ? 22 : 9)) * 0.35;
        const wl = vfx.owlWings.children[0];
        const wr = vfx.owlWings.children[1];
        if (wl) wl.rotation.y = -0.15 + flap;
        if (wr) wr.rotation.y = 0.15 - flap;
      }
    }
    if (vfx.valkyrieShield) {
      vfx.valkyrieShield.visible = this.shockCheckReady;
      if (this.shockCheckReady) {
        vfx.valkyrieShield.scale.setScalar(1 + Math.sin(now * 14) * 0.05);
      }
    }
    if (vfx.warpRing) {
      const showWarp =
        this.skillActiveTimer > 0 &&
        (this.spec.skill.id === 'sleigh_bell_warp' || this.spec.skill.id === 'frost_trail_surge');
      vfx.warpRing.visible = showWarp;
      if (showWarp) {
        vfx.warpRing.rotation.y += delta * 10;
      }
    }

    // Sisu golden halo crown (visible on Sisu Rally or Horn of Pohjola)
    const showCrown =
      (this.unTrippableTimer > 0 || this.knockdownImmuneTimer > 0) &&
      !this.isBoulderRolling &&
      !this.isRibbonSpinActive &&
      !this.isStagRushing;
    vfx.sisuCrown.visible = showCrown;
    if (showCrown) {
      vfx.sisuCrown.position.y = 2.08 * this.spec.heightScale + Math.sin(now * 7) * 0.06;
      vfx.sisuCrown.rotation.z = now * 3.5;
    }

    // Orbiting daze stars when stunned
    vfx.stunStars.visible = this.stunTimer > 0;
    if (this.stunTimer > 0) {
      vfx.stunStars.rotation.y += delta * 6.5;
    }

    // Pulsing charged shot orb near stick blade when a shot-skill is primed
    const shotPrimed = this.crackerShotReady || this.ricochetShotReady || this.owlSwoopReady;
    vfx.chargedOrb.visible = shotPrimed;
    if (shotPrimed) {
      const orbMat = vfx.chargedOrb.material as THREE.MeshBasicMaterial;
      orbMat.color.set(
        this.crackerShotReady ? '#ff6a38' : this.ricochetShotReady ? '#a6ff38' : '#a882ff'
      );
      const pulse = 0.85 + Math.sin(now * 18) * 0.28;
      vfx.chargedOrb.scale.setScalar(pulse);
      if (this.rig.getBladePocketWorld(this.tmpBladeWorld)) {
        this.group.worldToLocal(this.tmpBladeWorld);
        vfx.chargedOrb.position.set(
          this.tmpBladeWorld.x,
          Math.max(0.16, this.tmpBladeWorld.y + 0.1 + Math.sin(now * 12) * 0.05),
          this.tmpBladeWorld.z
        );
      } else {
        vfx.chargedOrb.position.set(
          this.rig.bladeTipLocal.x,
          0.22 + Math.sin(now * 12) * 0.06,
          this.rig.bladeTipLocal.z
        );
      }
    }

    // Avalanche boulder roll visual spin for Troll RD (properly wrapped mod 2π!)
    if (this.isBoulderRolling) {
      this.boulderRollAngle = (this.boulderRollAngle + delta * 15) % (Math.PI * 2);
      r.modelRoot.rotation.x = this.boulderRollAngle;
      r.modelRoot.position.y = 0.58;
      r.setAnimState('spin', 1.5);
      r.updateAnimation(delta, false, null, stickObstacles, this.id, hasPuck);
      return;
    }

    // Shortest-path smooth upright recovery after boulder roll + carving pitch/roll lean
    let trickShotRotY = 0;
    let trickShotRotX = 0;
    let trickShotRotZ = 0;
    let trickShotLiftY = 0;
    let trickShotAnim: RigAnimState | null = null;
    if (this.trickShotTimer > 0 && this.trickShotType !== 'none') {
      const p = THREE.MathUtils.clamp(1 - this.trickShotTimer / Math.max(0.1, this.trickShotDuration), 0, 1);
      const bell = Math.sin(p * Math.PI);
      const easeOut = 1 - Math.pow(1 - p, 2.6);
      const d = this.trickShotDir;

      if (this.trickShotType === 'spinorama') {
        trickShotRotY = easeOut * Math.PI * 2 * d;
        trickShotRotX = bell * 0.22;
        trickShotRotZ = bell * 0.32 * d;
        trickShotLiftY = bell * 0.34;
        trickShotAnim = 'shoot';
      } else if (this.trickShotType === 'between_legs') {
        trickShotRotY = bell * 1.65 * d;
        trickShotRotX = bell * 0.42;
        trickShotRotZ = -bell * 0.28 * d;
        trickShotLiftY = bell * 0.42;
        trickShotAnim = d >= 0 ? 'dodge_right' : 'dodge_left';
      } else if (this.trickShotType === 'michigan') {
        trickShotRotY = easeOut * Math.PI * 1.45 * d;
        trickShotRotX = -bell * 0.3;
        trickShotRotZ = bell * 0.48 * d;
        trickShotLiftY = bell * 0.78;
        trickShotAnim = 'shoot';
      } else if (this.trickShotType === 'toedrag_flip') {
        trickShotRotY = Math.sin(p * Math.PI * 1.5) * 1.45 * d;
        trickShotRotX = bell * 0.26;
        trickShotRotZ = bell * 0.42 * d;
        trickShotLiftY = bell * 0.38;
        trickShotAnim = p < 0.45 ? (d >= 0 ? 'dodge_right' : 'dodge_left') : 'shoot';
      }
    }

    if (Math.abs(this.boulderRollAngle) > 0.001) {
      let wrapped = this.boulderRollAngle % (Math.PI * 2);
      if (wrapped > Math.PI) wrapped -= Math.PI * 2;
      this.boulderRollAngle = THREE.MathUtils.lerp(wrapped, 0, 1 - Math.exp(-delta * 16));
      if (Math.abs(this.boulderRollAngle) < 0.01) this.boulderRollAngle = 0;
      r.modelRoot.rotation.x = this.boulderRollAngle;
      r.modelRoot.rotation.y = 0;
      r.modelRoot.rotation.z = 0;
    } else if (this.trickShotTimer > 0) {
      r.modelRoot.rotation.x = this.leanPitch + trickShotRotX;
      r.modelRoot.rotation.y = trickShotRotY;
      r.modelRoot.rotation.z = this.leanRoll + trickShotRotZ;
    } else {
      r.modelRoot.rotation.x = this.leanPitch;
      const falling = this.knockdownTimer > 0;
      const wantYaw = falling && this.knockdownTimer > GET_UP_SEC * 0.6 ? this.fallYaw : 0;
      r.modelRoot.rotation.y = THREE.MathUtils.lerp(
        r.modelRoot.rotation.y,
        wantYaw,
        1 - Math.exp(-delta * (falling ? 13 : 18))
      );
      if (Math.abs(r.modelRoot.rotation.y) < 0.005) r.modelRoot.rotation.y = 0;
      r.modelRoot.rotation.z = this.leanRoll;
    }

    // Owl-Swoop graceful airborne leap arc / kicker jump height vs trick-shot hop vs grounded skating
    const owlArcH =
      this.owlLeapTimer > 0
        ? Math.sin(THREE.MathUtils.clamp(1 - this.owlLeapTimer / 0.72, 0, 1) * Math.PI) * 0.88
        : 0;
    const bestAirH = Math.max(owlArcH, this.airHeight);
    if (bestAirH > 0.005) {
      r.modelRoot.position.y = bestAirH;
    } else if (trickShotLiftY > 0.001) {
      r.modelRoot.position.y = trickShotLiftY;
    } else {
      const fatigueCrouch = this.canAct && this.stamina < 0.28 ? -0.055 * (1 - this.stamina / 0.28) : 0;
      const idleBob = speed < 0.5 && this.canAct ? Math.sin(this.idlePhase) * 0.012 : 0;
      const targetY = fatigueCrouch + idleBob;
      r.modelRoot.position.y = THREE.MathUtils.lerp(r.modelRoot.position.y, targetY, 1 - Math.exp(-delta * 14));
    }

    // Choose authentic KayKit skeletal animation state!
    let anim: RigAnimState = 'idle';
    let speedScale = 1.0;
    let alignStickToIce = true;

    if (this.inPenaltyBox) {
      anim = 'penalty_sit';
      alignStickToIce = false;
    } else if (this.knockdownTimer > 0) {
      const up = this.knockdownTimer < GET_UP_SEC;
      if (this.fallStyle === 'boards') anim = up ? 'getup_slump' : 'slump';
      else if (this.fallStyle === 'front') anim = up ? 'getup_front' : 'fall_front';
      else anim = up ? 'getup' : 'knockdown';
      alignStickToIce = false;
    } else if (this.celebrateTimer > 0) {
      anim = 'celebrate';
      alignStickToIce = false;
    } else if (this.stunTimer > 0) {
      anim = 'stun';
      alignStickToIce = false;
    } else if (trickShotAnim) {
      anim = trickShotAnim;
      speedScale = 1.35;
      alignStickToIce = false;
    } else if (this.trickType === 'spin' || this.isRibbonSpinActive || this.slipSpinTimer > 0) {
      anim = 'spin';
      speedScale = this.isRibbonSpinActive ? 1.45 : 1.15;
      alignStickToIce = false;
    } else if (this.owlLeapTimer > 0) {
      anim = 'sprint';
      speedScale = 0.75;
      alignStickToIce = false;
    } else if (this.trickType === 'toedrag_left') {
      anim = 'dodge_left';
      alignStickToIce = true;
    } else if (this.trickType === 'toedrag_right') {
      anim = 'dodge_right';
      alignStickToIce = true;
    } else if (this.windupCharge > 0.05) {
      anim = speed > 1.0 ? 'skate' : 'windup';
      if (speed > 1.0) speedScale = THREE.MathUtils.clamp(speed / 5.5, 0.65, 1.15);
      alignStickToIce = false;
    } else if (this.shotFollowThrough > 0) {
      anim = 'shoot';
      alignStickToIce = false;
    } else if (this.sweepTripTimer > 0) {
      anim = 'sweep';
      alignStickToIce = false;
    } else if (this.pokeTimer > 0) {
      anim = 'poke';
      alignStickToIce = false;
    } else if (this.checkLungeTimer > 0 || this.isStagRushing) {
      anim = 'check';
      alignStickToIce = false;
    } else if (speed > this.maxSpeed * 0.92 && this.lastInputMag > 0.1) {
      anim = 'sprint';
      const tireScale = this.stamina < 0.25 ? 0.86 : 1.0;
      speedScale = THREE.MathUtils.clamp((speed / 6.4) * tireScale, 0.75, 1.35);
      alignStickToIce = true;
    } else if (speed > 0.45) {
      // Smooth low-cadence glide when coasting, or reversed stride when skating backward defending!
      const isCoasting = this.lastInputMag < 0.1 && speed > 1.2;
      anim = 'skate';
      const mag = isCoasting
        ? 0.28
        : THREE.MathUtils.clamp(speed / 5.0, 0.5, 1.25) * (this.stamina < 0.25 ? 0.88 : 1.0);
      speedScale = this.isBackSkating ? -Math.max(0.55, mag * 0.82) : mag;
      alignStickToIce = true;
    } else {
      anim = 'idle';
      alignStickToIce = true;
    }

    r.setAnimState(anim, speedScale);
    this.driveBody(delta, speed);
    const activeReach =
      alignStickToIce && this.canAct && !hasPuck
        ? this.reachTarget ?? (this.reachCatchHoldTimer > 0 ? this.savedReachPoint : null)
        : null;
    r.updateAnimation(
      delta,
      alignStickToIce,
      activeReach,
      stickObstacles,
      this.id,
      hasPuck,
      this.windupCharge
    );
  }

  /** Tells the skating pose how this player is moving. */
  private driveBody(delta: number, speed: number): void {
    const body = this.rig.body;
    if (!body) return;
    body.externalPhase = false;
    const m = body.motion;
    m.crouch = 0;
    const ease = (rate: number): number => (delta > 0 ? 1 - Math.exp(-delta * rate) : 1);
    const lerp = THREE.MathUtils.lerp;
    const skating = this.canAct && this.lastInputMag > 0.1 && this.checkLungeTimer <= 0 && this.airHeight < 0.05;
    const tired = this.stamina < 0.25 ? 0.75 : 1;
    m.speed = lerp(m.speed, speed, ease(8));
    m.effort = lerp(m.effort, skating ? (speed > this.maxSpeed * 0.92 ? 1 : 0.8) * tired : 0, ease(7));
    m.turn = lerp(m.turn, THREE.MathUtils.clamp((this.turnRate * speed) / 24, -1, 1), ease(8));
    m.back = lerp(m.back, this.isBackSkating ? 1 : 0, ease(9));
    if (this.isBraking && m.brake < 0.1) m.brakeSide = this.turnRate >= 0 ? 1 : -1;
    m.brake = lerp(m.brake, this.isBraking && this.canAct ? 1 : 0, ease(this.isBraking ? 16 : 8));
  }

  public get joltReady(): boolean {
    return this.joltCooldown <= 0;
  }

  /** Rocks the body away from a bump that did not knock it down. World direction, strength about 1..6. */
  public jolt(dirX: number, dirZ: number, strength: number): void {
    this.joltCooldown = 0.5;
    const sin = Math.sin(this.yaw);
    const cos = Math.cos(this.yaw);
    this.rig.body?.jolt((dirX * cos - dirZ * sin) * strength, (dirX * sin + dirZ * cos) * strength);
  }

  public syncTransform(): void {
    this.group.position.copy(this.pos);
    this.group.rotation.y = this.yaw;
  }

  /** Visually drives the stick strike directly through the puck contact point without changing shot physics. */
  public triggerShotContact(
    puckWorld: THREE.Vector3,
    dirX: number,
    dirZ: number,
    kind: ActionKind
  ): void {
    this.rig.setShotContact(puckWorld, dirX, dirZ, kind);
  }

  /** Visually locks the stick blade & hands onto the actual carried puck position without changing puck physics. */
  public alignStickToPuck(puckWorld: THREE.Vector3): void {
    if (
      this.inPenaltyBox ||
      !this.canAct ||
      this.windupCharge > 0.04 ||
      this.shotFollowThrough > 0 ||
      this.isBoulderRolling ||
      this.sweepTripTimer > 0 ||
      this.pokeTimer > 0
    ) {
      return;
    }
    this.rig.alignStickToPuck(puckWorld);
  }

  public getReplayVfxState(): { vfxFlags: number; auraColor: string; orbColor: string } {
    const vfx = this.vfx;
    let flags = 0;
    if (vfx.boulderShell?.visible) flags |= SKATER_VFX_FLAG.BOULDER;
    if (vfx.ribbonStorm?.visible) flags |= SKATER_VFX_FLAG.RIBBON;
    if (vfx.stagAntlers?.visible) flags |= SKATER_VFX_FLAG.STAG;
    if (vfx.owlWings?.visible) flags |= SKATER_VFX_FLAG.OWL;
    if (vfx.valkyrieShield?.visible) flags |= SKATER_VFX_FLAG.VALKYRIE;
    if (vfx.warpRing?.visible) flags |= SKATER_VFX_FLAG.WARP;
    if (vfx.sisuCrown.visible) flags |= SKATER_VFX_FLAG.CROWN;
    if (vfx.stunStars.visible) flags |= SKATER_VFX_FLAG.STUN;
    if (vfx.chargedOrb.visible) flags |= SKATER_VFX_FLAG.ORB;

    const auraMat = this.rig.auraMesh.material as THREE.MeshBasicMaterial;
    const orbMat = vfx.chargedOrb.material as THREE.MeshBasicMaterial;
    return {
      vfxFlags: flags,
      auraColor: `#${auraMat.color.getHexString()}`,
      orbColor: `#${orbMat.color.getHexString()}`,
    };
  }

  public applyReplayPose(
    x: number,
    y: number,
    z: number,
    yaw: number,
    modelY: number,
    modelRotX: number,
    anim: RigAnimState,
    windup: number,
    auraOpacity: number,
    auraColor: string,
    vfxFlags: number,
    orbColor: string,
    hasPuck: boolean,
    animDelta: number,
    stickObstacles?: readonly StickObstacle[],
    motion?: { a: BodyMotionSample; b: BodyMotionSample; alpha: number; rotY: number; rotZ: number }
  ): void {
    this.group.position.set(x, y, z);
    this.group.rotation.y = yaw;
    this.rig.modelRoot.position.y = modelY;
    this.rig.modelRoot.rotation.set(modelRotX, motion?.rotY ?? 0, motion?.rotZ ?? 0);

    const auraMat = this.rig.auraMesh.material as THREE.MeshBasicMaterial;
    auraMat.color.set(auraColor);
    auraMat.opacity = auraOpacity;
    if (auraOpacity > 0.05 && animDelta > 0) {
      this.rig.auraMesh.rotation.z += animDelta * 4.0;
    }

    const now = performance.now() * 0.001;
    const vfx = this.vfx;
    if (vfx.boulderShell) {
      const show = (vfxFlags & SKATER_VFX_FLAG.BOULDER) !== 0;
      vfx.boulderShell.visible = show;
      if (show && animDelta > 0) {
        vfx.boulderShell.rotation.x += animDelta * 15;
      }
    }
    if (vfx.ribbonStorm) {
      const show = (vfxFlags & SKATER_VFX_FLAG.RIBBON) !== 0;
      vfx.ribbonStorm.visible = show;
      if (show && animDelta > 0) {
        vfx.ribbonStorm.rotation.y += animDelta * 14;
        vfx.ribbonStorm.children[0].rotation.z += animDelta * 6;
        vfx.ribbonStorm.children[1].rotation.z -= animDelta * 7.5;
      }
    }
    if (vfx.stagAntlers) {
      vfx.stagAntlers.visible = (vfxFlags & SKATER_VFX_FLAG.STAG) !== 0;
    }
    if (vfx.owlWings) {
      const show = (vfxFlags & SKATER_VFX_FLAG.OWL) !== 0;
      vfx.owlWings.visible = show;
      if (show) {
        const flap = Math.sin(now * 14) * 0.3;
        if (vfx.owlWings.children[0]) vfx.owlWings.children[0].rotation.y = -0.15 + flap;
        if (vfx.owlWings.children[1]) vfx.owlWings.children[1].rotation.y = 0.15 - flap;
      }
    }
    if (vfx.valkyrieShield) {
      vfx.valkyrieShield.visible = (vfxFlags & SKATER_VFX_FLAG.VALKYRIE) !== 0;
    }
    if (vfx.warpRing) {
      const show = (vfxFlags & SKATER_VFX_FLAG.WARP) !== 0;
      vfx.warpRing.visible = show;
      if (show && animDelta > 0) {
        vfx.warpRing.rotation.y += animDelta * 10;
      }
    }
    vfx.sisuCrown.visible = (vfxFlags & SKATER_VFX_FLAG.CROWN) !== 0;
    if (vfx.sisuCrown.visible && animDelta > 0) {
      vfx.sisuCrown.rotation.z += animDelta * 3.5;
    }
    vfx.stunStars.visible = (vfxFlags & SKATER_VFX_FLAG.STUN) !== 0;
    if (vfx.stunStars.visible && animDelta > 0) {
      vfx.stunStars.rotation.y += animDelta * 6.5;
    }
    vfx.chargedOrb.visible = (vfxFlags & SKATER_VFX_FLAG.ORB) !== 0;
    if (vfx.chargedOrb.visible) {
      (vfx.chargedOrb.material as THREE.MeshBasicMaterial).color.set(orbColor);
      vfx.chargedOrb.position.set(this.rig.bladeTipLocal.x, 0.22, this.rig.bladeTipLocal.z);
    }

    const alignStick =
      anim === 'idle' ||
      anim === 'skate' ||
      anim === 'sprint' ||
      anim === 'dodge_left' ||
      anim === 'dodge_right';
    this.rig.setAnimState(anim, 1.0);
    if (motion) this.rig.body?.applyMotion(motion.a, motion.b, motion.alpha);
    this.rig.updateAnimation(animDelta, alignStick, null, stickObstacles, this.id, hasPuck, windup);
  }

  /**
   * Gently turns the skater's head bone (±35°) to track the puck and twists chest into hard turns after animation updates.
   */
  public applyHeadLook(targetX: number, targetZ: number, delta: number): void {
    if (this.rig.chestBone && Math.abs(this.chestLeadYaw) > 0.002) {
      this.rig.chestBone.rotation.y += this.chestLeadYaw;
    }
    const head = this.rig.headBone;
    if (!head) return;
    let desired = 0;
    if (this.canAct && !this.inPenaltyBox && !this.isBoulderRolling && !this.isRibbonSpinActive) {
      const dx = targetX - this.pos.x;
      const dz = targetZ - this.pos.z;
      if (dx * dx + dz * dz > 0.36) {
        const toTargetYaw = Math.atan2(dx, dz);
        let diff = toTargetYaw - this.yaw;
        while (diff > Math.PI) diff -= Math.PI * 2;
        while (diff < -Math.PI) diff += Math.PI * 2;
        desired = THREE.MathUtils.clamp(diff * 0.72, -0.62, 0.62);
      }
    }
    this.headLookYaw = THREE.MathUtils.lerp(this.headLookYaw, desired, 1 - Math.exp(-delta * 9.0));
    head.rotation.y += this.headLookYaw;
  }

  public restoreLivePose(stickObstacles?: readonly StickObstacle[]): void {
    this.syncTransform();
    const owlLift =
      this.owlLeapTimer > 0
        ? Math.sin(THREE.MathUtils.clamp(this.owlLeapTimer / 0.72, 0, 1) * Math.PI) * 1.15
        : 0;
    this.rig.modelRoot.rotation.x = this.isBoulderRolling ? this.boulderRollAngle : this.leanPitch;
    this.rig.modelRoot.rotation.z = this.isBoulderRolling ? 0 : this.leanRoll;
    this.rig.modelRoot.position.y = this.isBoulderRolling ? 0.58 : owlLift;
    this.animateRig(0, 0, this.reachCatchHoldTimer > 0, stickObstacles);
  }
}
