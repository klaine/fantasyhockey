import * as THREE from 'three';
import { RINK_DIMENSIONS } from '../config/settings';
import { buildRefereeRig, type ArticulatedRig } from '../visuals/CharacterBuilder';
import { resolveRinkBounds, resolveSkaterGoalCageCollision } from './Physics';

export type FoulKind =
  | 'TRIPPING'
  | 'BOARDING'
  | 'SLASHING'
  | 'INTERFERENCE'
  | 'GOALIE INTERFERENCE';

export type RefSignal = 'none' | 'faceoff_drop' | 'delayed_penalty' | 'delayed_offside' | 'goal' | 'distracted';

export class Referee {
  public readonly rig: ArticulatedRig;
  public readonly group: THREE.Group;
  public readonly pos = new THREE.Vector3(0, RINK_DIMENSIONS.iceY, -4.5);
  public readonly vel = new THREE.Vector3();
  public yaw = 0;

  public signal: RefSignal = 'none';
  public signalTimer = 0;
  /** The puck, while the referee is holding it over the dot. */
  public heldPuck: THREE.Vector3 | null = null;

  // Fantasy twist states!
  public distractedByFishTimer = 0;
  public fishPos = new THREE.Vector3();
  public charmedBySide: 'home' | 'away' | null = null;
  public charmTimer = 0;
  public blindedTimer = 0;

  // Delayed penalty & delayed offside tracking
  public delayedPenaltySide: 'home' | 'away' | null = null;
  public delayedPenaltyOffenderId: string | null = null;
  public delayedPenaltyReason = '';
  public delayedOffsideSide: 'home' | 'away' | null = null;

  constructor() {
    this.rig = buildRefereeRig();
    this.group = this.rig.root;
    this.group.position.copy(this.pos);
  }

  public resetMatchState(): void {
    this.distractedByFishTimer = 0;
    this.charmedBySide = null;
    this.charmTimer = 0;
    this.blindedTimer = 0;
    this.delayedPenaltySide = null;
    this.delayedPenaltyOffenderId = null;
    this.delayedPenaltyReason = '';
    this.delayedOffsideSide = null;
    this.signal = 'none';
    this.signalTimer = 0;
  }

  public resetForFaceoff(dotX: number, dotZ: number): void {
    this.pos.set(dotX, RINK_DIMENSIONS.iceY, dotZ - 0.7);
    this.vel.set(0, 0, 0);
    this.yaw = 0; // face +Z toward dot
    this.signal = 'faceoff_drop';
    this.signalTimer = 1.4;
    this.delayedPenaltySide = null;
    this.delayedPenaltyOffenderId = null;
    this.delayedOffsideSide = null;
    this.sync();
  }

  public signalGoal(netX: number): void {
    this.signal = 'goal';
    this.signalTimer = 3.2;
    this.yaw = Math.atan2(netX - this.pos.x, -this.pos.z);
  }

  public distractWithFish(x: number, z: number, duration: number): void {
    this.distractedByFishTimer = duration;
    this.fishPos.set(x, RINK_DIMENSIONS.iceY, z);
    this.signal = 'distracted';
  }

  public setDelayedOffside(side: 'home' | 'away' | null): void {
    this.delayedOffsideSide = side;
    if (side) {
      if (!this.delayedPenaltySide && this.distractedByFishTimer <= 0 && this.signal !== 'goal') {
        this.signal = 'delayed_offside';
      }
    } else if (this.signal === 'delayed_offside') {
      this.signal = this.delayedPenaltySide ? 'delayed_penalty' : 'none';
    }
  }

  public charmBySanta(side: 'home' | 'away', duration: number): void {
    this.charmedBySide = side;
    this.charmTimer = duration;
  }

  /**
   * Evaluates whether the Referee spots and calls a foul!
   * Accounts for Stinky Fish distraction, Stink-Cloud blindness, and Santa's Nice List charm.
   */
  public evaluateFoul(
    offenderSide: 'home' | 'away',
    offenderId: string,
    foulX: number,
    foulZ: number,
    reason: FoulKind,
    inStinkCloud: boolean,
    rulesEnabled: boolean
  ): { called: boolean; ignoredReason?: string } {
    if (!rulesEnabled) return { called: false };
    if (this.delayedPenaltySide) return { called: false }; // already calling one

    if (this.distractedByFishTimer > 0) {
      return { called: false, ignoredReason: 'Ref distracted by Stinky Fish!' };
    }
    if (inStinkCloud || this.blindedTimer > 0) {
      return { called: false, ignoredReason: 'Ref blinded by Swamp Stink!' };
    }
    if (this.charmedBySide === offenderSide && this.charmTimer > 0) {
      return { called: false, ignoredReason: "Santa's Nice List — Ref looked away!" };
    }

    const dist = Math.hypot(foulX - this.pos.x, foulZ - this.pos.z);
    // Higher chance to catch if Santa charmed ref AGAINST the enemy
    const extraWatch = this.charmedBySide && this.charmedBySide !== offenderSide && this.charmTimer > 0;
    const catchChance = extraWatch ? 0.96 : dist < 16 ? 0.78 : 0.45;

    if (Math.random() <= catchChance) {
      this.delayedPenaltySide = offenderSide;
      this.delayedPenaltyOffenderId = offenderId;
      this.delayedPenaltyReason = reason;
      this.signal = 'delayed_penalty';
      return { called: true };
    }
    return { called: false };
  }

  public update(delta: number, puckX: number, puckZ: number, isFaceoff: boolean): void {
    if (this.signalTimer > 0) {
      this.signalTimer = Math.max(0, this.signalTimer - delta);
      if (
        this.signalTimer <= 0 &&
        !this.delayedPenaltySide &&
        !this.delayedOffsideSide &&
        this.distractedByFishTimer <= 0
      ) {
        this.signal = 'none';
      }
    }
    if (this.distractedByFishTimer > 0) {
      this.distractedByFishTimer = Math.max(0, this.distractedByFishTimer - delta);
      if (this.distractedByFishTimer <= 0 && this.signal === 'distracted') {
        this.signal = 'none';
      }
    }
    if (this.charmTimer > 0) {
      this.charmTimer = Math.max(0, this.charmTimer - delta);
      if (this.charmTimer <= 0) this.charmedBySide = null;
    }
    if (this.blindedTimer > 0) {
      this.blindedTimer = Math.max(0, this.blindedTimer - delta);
    }

    if (!isFaceoff) {
      let targetX: number;
      let targetZ: number;
      if (this.distractedByFishTimer > 0) {
        // Skate over to inspect the stinky fish in disgust!
        const toCenterX = this.fishPos.x >= 0 ? -0.9 : 0.9;
        const toCenterZ = this.fishPos.z >= 0 ? -0.9 : 0.9;
        targetX = THREE.MathUtils.clamp(this.fishPos.x + toCenterX, -22, 22);
        targetZ = THREE.MathUtils.clamp(this.fishPos.z + toCenterZ, -11.5, 11.5);
      } else {
        // Stay gracefully near the north/south perimeter following play, avoiding the puck lane
        targetX = THREE.MathUtils.clamp(puckX * 0.75, -22, 22);
        targetZ = puckZ >= 0 ? -9.5 : 9.5;
      }

      const dx = targetX - this.pos.x;
      const dz = targetZ - this.pos.z;
      const dist = Math.hypot(dx, dz);
      if (dist > 0.7) {
        const speed = Math.min(5.2, dist * 1.6);
        this.vel.x = THREE.MathUtils.lerp(this.vel.x, (dx / dist) * speed, delta * 4.5);
        this.vel.z = THREE.MathUtils.lerp(this.vel.z, (dz / dist) * speed, delta * 4.5);
      } else {
        this.vel.multiplyScalar(Math.exp(-4 * delta));
      }

      this.pos.x += this.vel.x * delta;
      this.pos.z += this.vel.z * delta;
      resolveRinkBounds(this.pos, this.vel, 0.5, 0.25, false);
      resolveSkaterGoalCageCollision(this.pos, this.vel, 0.5);

      // Look at puck (or fish if distracted)
      const lookX = this.distractedByFishTimer > 0 ? this.fishPos.x : puckX;
      const lookZ = this.distractedByFishTimer > 0 ? this.fishPos.z : puckZ;
      const desiredYaw = Math.atan2(lookX - this.pos.x, lookZ - this.pos.z);
      let diff = desiredYaw - this.yaw;
      while (diff > Math.PI) diff -= Math.PI * 2;
      while (diff < -Math.PI) diff += Math.PI * 2;
      this.yaw += diff * Math.min(1, delta * 8);
    }

    // Drive rigged Referee skeletal animations & iconic hand signals!
    const speed = Math.hypot(this.vel.x, this.vel.z);
    if (this.signal === 'delayed_penalty' || this.signal === 'delayed_offside') {
      this.rig.setAnimState('ref_penalty');
    } else if (this.signal === 'goal') {
      this.rig.setAnimState('ref_goal');
    } else if (this.signal === 'faceoff_drop') {
      this.rig.setAnimState('ref_faceoff');
    } else if (this.signal === 'distracted') {
      this.rig.setAnimState('ref_distracted');
    } else if (speed > 0.6) {
      this.rig.setAnimState('skate', THREE.MathUtils.clamp(speed / 6.5, 0.6, 1.3));
    } else {
      this.rig.setAnimState('coach_idle');
    }
    // Bent over the dot with the puck in hand, then the hand opens as it falls
    const holding = this.signal === 'faceoff_drop' && this.heldPuck !== null;
    this.rig.setGoalieReach(holding ? this.heldPuck : null, true);
    const body = this.rig.body;
    if (body) {
      body.motion.crouch += ((this.signal === 'faceoff_drop' ? 0.8 : 0) - body.motion.crouch) * (1 - Math.exp(-delta * 8));
      const ease = 1 - Math.exp(-delta * 6);
      body.motion.speed += (speed - body.motion.speed) * ease;
      body.motion.effort += ((speed > 0.8 ? 0.7 : 0) - body.motion.effort) * ease;
    }
    this.rig.updateAnimation(delta, false);

    this.sync();
  }

  private sync(): void {
    this.group.position.copy(this.pos);
    this.group.rotation.y = this.yaw;
  }

  public applyReplayPose(
    x: number,
    y: number,
    z: number,
    yaw: number,
    anim: import('../visuals/CharacterBuilder').RigAnimState,
    animDelta: number
  ): void {
    this.group.position.set(x, y, z);
    this.group.rotation.y = yaw;
    this.rig.setGoalieReach(null, true);
    this.rig.setAnimState(anim);
    const motion = this.rig.body?.motion;
    if (motion) {
      motion.speed = anim === 'skate' ? 4 : 0;
      motion.effort = anim === 'skate' ? 0.7 : 0;
    }
    this.rig.updateAnimation(animDelta, false);
  }

  public restoreLivePose(): void {
    this.sync();
    this.rig.updateAnimation(0, false);
  }
}
