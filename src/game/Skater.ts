import * as THREE from 'three';
import { MATCH_CONFIG, RINK_DIMENSIONS } from '../config/settings';
import type { CharacterSpec, TeamSpec } from '../config/teams';
import { buildCharacterRig, type ArticulatedRig, type RigAnimState } from '../visuals/CharacterBuilder';
import { resolveRinkBounds, resolveSkaterGoalCageCollision, type StickObstacle } from './Physics';
import type { PuckOwnerRef } from './Puck';

export type TrickType = 'none' | 'toedrag_left' | 'toedrag_right' | 'spin' | 'airflip';

export interface IceModifierSample {
  speedMult: number;
  gripMult: number;
  slipSpin: boolean;
  windX: number;
  windZ: number;
}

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

  // Tricks
  public trickType: TrickType = 'none';
  public trickTimer = 0;
  public trickCooldown = 0;
  public trickDir = 1;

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

  // Animation accumulators & pass stick-reach state
  private celebrateTimer = 0;
  public reachTarget: THREE.Vector3 | null = null;
  private reachCatchHoldTimer = 0;
  private readonly savedReachPoint = new THREE.Vector3();
  private readonly tmpVec = new THREE.Vector3();

  constructor(side: 'home' | 'away', team: TeamSpec, spec: CharacterSpec) {
    this.id = `${side}_${spec.id}`;
    this.side = side;
    this.team = team;
    this.spec = spec;
    this.rig = buildCharacterRig(team, spec);
    this.group = this.rig.root;
    this.group.position.copy(this.pos);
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
    this.windupCharge = 0;
    this.shotFollowThrough = 0;
    this.celebrateTimer = 0;
    this.syncTransform();
  }

  public triggerCelebration(duration = 3.2): void {
    this.celebrateTimer = duration;
  }

  public triggerPassCatch(puckWorldPos: THREE.Vector3): void {
    this.savedReachPoint.copy(puckWorldPos);
    this.reachCatchHoldTimer = 0.22;
    // Smoothly turn slightly toward the caught puck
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

  public startTrick(type: TrickType, dir = 1): boolean {
    if (!this.canAct || this.trickCooldown > 0) return false;
    this.trickType = type;
    this.trickDir = dir;
    this.trickTimer = type === 'spin' ? 0.52 : 0.36;
    this.trickCooldown = 0.85 - this.spec.stats.trickiness * 0.035;

    // Apply crisp lateral burst for toe-drag
    if (type === 'toedrag_left' || type === 'toedrag_right') {
      const sideSign = type === 'toedrag_right' ? 1 : -1;
      const rightX = Math.cos(this.yaw);
      const rightZ = -Math.sin(this.yaw);
      this.vel.x += rightX * sideSign * 4.15;
      this.vel.z += rightZ * sideSign * 4.15;
    }
    return true;
  }

  public startCheckLunge(): boolean {
    if (!this.canAct || this.checkCooldown > 0) return false;
    this.checkLungeTimer = 0.26;
    this.checkCooldown = 1.05;
    const fx = Math.sin(this.yaw);
    const fz = Math.cos(this.yaw);
    const lungeBoost = this.shockCheckReady ? 3.9 : 2.7;
    this.vel.x += fx * lungeBoost;
    this.vel.z += fz * lungeBoost;
    // Cap lunge speed so defenders can never rocket across the ice faster than sprint!
    const cap = this.maxSpeed * (this.shockCheckReady ? 1.38 : 1.22);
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
    this.vel.x = impulseX;
    this.vel.z = impulseZ;
    this.windupCharge = 0;
    this.trickTimer = 0;
    this.trickType = 'none';
    return true;
  }

  public applyTrip(duration = 1.55): boolean {
    if (this.unTrippableTimer > 0 || this.knockdownImmuneTimer > 0) return false;
    this.knockdownTimer = Math.max(this.knockdownTimer, duration);
    this.vel.multiplyScalar(0.75);
    this.windupCharge = 0;
    this.trickTimer = 0;
    return true;
  }

  public getBladeWorldPosition(out: THREE.Vector3): THREE.Vector3 {
    const sinY = Math.sin(this.yaw);
    const cosY = Math.cos(this.yaw);
    let sideOffset = this.rig.bladeTipLocal.x;
    let fwdOffset = this.rig.bladeTipLocal.z + 0.08;
    let liftY = 0.025;

    if (this.trickTimer > 0) {
      if (this.trickType === 'toedrag_left') {
        sideOffset = -0.58;
        fwdOffset = 0.72;
      } else if (this.trickType === 'toedrag_right') {
        sideOffset = 0.62;
        fwdOffset = 0.72;
      } else if (this.trickType === 'airflip') {
        liftY = 0.56 * Math.sin((this.trickTimer / 0.36) * Math.PI);
        fwdOffset = 0.96;
      } else if (this.trickType === 'spin') {
        const spinAngle = this.yaw + (1 - this.trickTimer / 0.52) * Math.PI * 2;
        out.set(
          this.pos.x + Math.sin(spinAngle) * 0.72,
          RINK_DIMENSIONS.iceY + 0.03,
          this.pos.z + Math.cos(spinAngle) * 0.72
        );
        return out;
      }
    }

    const rightX = cosY;
    const rightZ = -sinY;
    out.set(
      this.pos.x + sinY * fwdOffset + rightX * sideOffset,
      RINK_DIMENSIONS.iceY + liftY,
      this.pos.z + cosY * fwdOffset + rightZ * sideOffset
    );
    this.tmpVec.set(0, 0, 0);
    resolveRinkBounds(out, this.tmpVec, MATCH_CONFIG.puckRadius + 0.04, 0, false);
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
    stickObstacles?: readonly StickObstacle[]
  ): { hardBrake: boolean; hitBoardHard: boolean } {
    let hardBrake = false;
    let hitBoardHard = false;

    // Tick timers
    if (this.skillCooldown > 0) this.skillCooldown = Math.max(0, this.skillCooldown - delta);
    if (this.skillActiveTimer > 0) this.skillActiveTimer = Math.max(0, this.skillActiveTimer - delta);
    if (this.knockdownTimer > 0) this.knockdownTimer = Math.max(0, this.knockdownTimer - delta);
    if (this.stunTimer > 0) this.stunTimer = Math.max(0, this.stunTimer - delta);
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

    if (this.trickTimer > 0) {
      this.trickTimer = Math.max(0, this.trickTimer - delta);
      if (this.trickTimer <= 0) this.trickType = 'none';
    }

    if (this.inPenaltyBox) {
      this.penaltyTimer = Math.max(0, this.penaltyTimer - delta);
      this.syncTransform();
      this.animateRig(delta, 0, false);
      return { hardBrake: false, hitBoardHard: false };
    }

    // Mucus splat spin-out
    if (surface.slipSpin && this.canAct && this.unTrippableTimer <= 0 && this.team.factionType !== 'troll') {
      this.yaw += delta * 14;
      this.slowDebuffTimer = Math.max(this.slowDebuffTimer, 0.55);
    }

    // Skating acceleration & ice carving
    const inputMag = Math.hypot(moveX, moveZ);
    const isSprinting = sprint && this.stamina > 0.08 && inputMag > 0.25 && this.canAct;
    if (isSprinting) {
      this.stamina = Math.max(0, this.stamina - delta * 0.34);
    } else {
      this.stamina = Math.min(1, this.stamina + delta * 0.22);
    }

    const activeWarp =
      this.skillActiveTimer > 0 &&
      (this.spec.skill.id === 'sleigh_bell_warp' ||
        this.spec.skill.id === 'frost_trail_surge' ||
        this.spec.skill.id === 'stag_rush' ||
        this.spec.skill.id === 'avalanche_slam');

    let topSpeed =
      this.maxSpeed *
      teamSpeedBonus *
      surface.speedMult *
      (isSprinting ? 1.24 : 1.0) *
      (this.speedBuffTimer > 0 ? 1.22 : 1.0) *
      (activeWarp ? 1.35 : 1.0) *
      (this.slowDebuffTimer > 0 ? 0.62 : 1.0) *
      (hasPuck ? 0.94 : 1.0) *
      (this.windupCharge > 0.05 ? 0.68 : 1.0);

    if (this.canAct && inputMag > 0.08) {
      const targetVx = (moveX / Math.max(inputMag, 1)) * topSpeed;
      const targetVz = (moveZ / Math.max(inputMag, 1)) * topSpeed;

      // Detect hard hockey-stop braking (input opposes velocity)
      const curSpeed = Math.hypot(this.vel.x, this.vel.z);
      if (curSpeed > 5.5) {
        const dot = (this.vel.x * moveX + this.vel.z * moveZ) / (curSpeed * inputMag);
        if (dot < -0.55) {
          hardBrake = true;
        }
      }

      const grip =
        this.skillActiveTimer > 0 && this.spec.skill.id === 'sleigh_bell_warp'
          ? 2.2
          : surface.gripMult;
      const steerFactor = Math.min(1, delta * (this.accelRate / topSpeed) * 1.45 * grip);
      this.vel.x += (targetVx - this.vel.x) * steerFactor;
      this.vel.z += (targetVz - this.vel.z) * steerFactor;

      // Smoothly turn facing toward movement input
      const desiredYaw = Math.atan2(moveX, moveZ);
      let diff = desiredYaw - this.yaw;
      while (diff > Math.PI) diff -= Math.PI * 2;
      while (diff < -Math.PI) diff += Math.PI * 2;
      this.yaw += diff * Math.min(1, delta * 13.5);
    } else {
      // Natural ice glide damping
      const glideDamp = Math.exp(-(this.knockdownTimer > 0 ? 2.4 : 1.85) * delta);
      this.vel.x *= glideDamp;
      this.vel.z *= glideDamp;
    }

    // Apply external wind (Coach Arctic Tailwind)
    const windWeightScale = 1 / Math.max(0.75, this.weight);
    this.vel.x += surface.windX * windWeightScale * delta;
    this.vel.z += surface.windZ * windWeightScale * delta;

    // Integrate position
    this.pos.x += this.vel.x * delta;
    this.pos.z += this.vel.z * delta;
    this.pos.y = RINK_DIMENSIONS.iceY;

    // Collide with rounded rink boards & solid goal cages
    const bRes = resolveRinkBounds(this.pos, this.vel, MATCH_CONFIG.skaterRadius, 0.32, false);
    if (bRes.hitBoard && bRes.impactSpeed > 7.5) {
      hitBoardHard = true;
    }
    resolveSkaterGoalCageCollision(this.pos, this.vel, MATCH_CONFIG.skaterRadius);

    const speed = Math.hypot(this.vel.x, this.vel.z);
    // Sync world transform BEFORE stick collision solver so root.matrixWorld reflects this frame's exact pos/yaw!
    this.syncTransform();
    this.animateRig(delta, speed, hasPuck, stickObstacles);
    return { hardBrake, hitBoardHard };
  }

  private animateRig(
    delta: number,
    speed: number,
    hasPuck: boolean,
    stickObstacles?: readonly StickObstacle[]
  ): void {
    const r = this.rig;

    // Aura ring feedback when skill/buff active
    const auraMat = r.auraMesh.material as THREE.MeshBasicMaterial;
    if (this.skillActiveTimer > 0 || this.speedBuffTimer > 0 || this.knockdownImmuneTimer > 0) {
      auraMat.opacity = 0.55 + Math.sin(performance.now() * 0.012) * 0.2;
      r.auraMesh.rotation.z += delta * 2.8;
    } else if (this.slowDebuffTimer > 0) {
      auraMat.color.set('#8af52a');
      auraMat.opacity = 0.42;
    } else {
      auraMat.color.set(this.spec.skill.color);
      auraMat.opacity = 0;
    }

    // Avalanche boulder roll visual spin for Troll RD
    if (this.skillActiveTimer > 0 && this.spec.skill.id === 'avalanche_slam') {
      r.modelRoot.rotation.x += delta * 14;
      r.modelRoot.position.y = 0.55;
      r.setAnimState('spin', 1.4);
      r.updateAnimation(delta, false, null, stickObstacles, this.id, hasPuck);
      return;
    }

    r.modelRoot.rotation.x = THREE.MathUtils.lerp(r.modelRoot.rotation.x, 0, delta * 14);
    r.modelRoot.position.y = THREE.MathUtils.lerp(r.modelRoot.position.y, 0, delta * 14);

    // Choose authentic KayKit skeletal animation state!
    let anim: RigAnimState = 'idle';
    let speedScale = 1.0;
    let alignStickToIce = true;

    if (this.inPenaltyBox) {
      anim = 'penalty_sit';
      alignStickToIce = false;
    } else if (this.knockdownTimer > 0) {
      anim = 'knockdown';
      alignStickToIce = false;
    } else if (this.celebrateTimer > 0) {
      anim = 'celebrate';
      alignStickToIce = false;
    } else if (this.stunTimer > 0) {
      anim = 'stun';
      alignStickToIce = false;
    } else if (
      this.trickType === 'spin' ||
      (this.skillActiveTimer > 0 && this.spec.skill.id === 'ribbon_spin_storm')
    ) {
      anim = 'spin';
      alignStickToIce = false;
    } else if (this.trickType === 'toedrag_left') {
      anim = 'dodge_left';
      alignStickToIce = true;
    } else if (this.trickType === 'toedrag_right') {
      anim = 'dodge_right';
      alignStickToIce = true;
    } else if (this.windupCharge > 0.05) {
      anim = 'windup';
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
    } else if (this.checkLungeTimer > 0) {
      anim = 'check';
      alignStickToIce = false;
    } else if (speed > this.maxSpeed * 0.92) {
      anim = 'sprint';
      speedScale = THREE.MathUtils.clamp(speed / 6.4, 0.75, 1.35);
      alignStickToIce = true;
    } else if (speed > 0.45) {
      anim = 'skate';
      speedScale = THREE.MathUtils.clamp(speed / 5.0, 0.5, 1.25);
      alignStickToIce = true;
    } else {
      anim = 'idle';
      alignStickToIce = true;
    }

    r.setAnimState(anim, speedScale);
    const activeReach =
      alignStickToIce && this.canAct
        ? this.reachTarget ?? (this.reachCatchHoldTimer > 0 ? this.savedReachPoint : null)
        : null;
    r.updateAnimation(delta, alignStickToIce, activeReach, stickObstacles, this.id, hasPuck);
  }

  private syncTransform(): void {
    this.group.position.copy(this.pos);
    this.group.rotation.y = this.yaw;
    this.tmpVec.set(0, 0, 0);
  }
}
