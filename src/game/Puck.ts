import type { TrickShot } from './TrickShots';
import * as THREE from 'three';
import { MATCH_CONFIG, RINK_DIMENSIONS } from '../config/settings';
import type { MatchRinkShape, WorldKicker, WorldObstacle } from '../config/modifiers';
import {
  checkCarriedPuckGoal,
  resolveModifierObstacles,
  resolvePuckGoalInteraction,
  resolveRinkBounds,
  resolveSkaterGoalCageCollision,
  sampleKickerContact,
  type GoalCheckResult,
  type RinkBounceResult,
} from './Physics';

export interface PuckArenaContext {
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

export interface PuckOwnerRef {
  id: string;
  side: 'home' | 'away';
  vel?: THREE.Vector3;
  getBladeWorldPosition: (out: THREE.Vector3) => THREE.Vector3;
  /** Called once when the puck arrives, before it starts following the blade. */
  receivePuck?: (pos: THREE.Vector3, vel: THREE.Vector3) => void;
}

export class Puck {
  public readonly group: THREE.Group;
  public readonly mesh: THREE.Mesh;
  private readonly shadowMesh: THREE.Mesh;
  private readonly glowHalo: THREE.Mesh;
  private readonly magicCore: THREE.Mesh;
  private readonly trailMesh: THREE.Mesh;
  private readonly trailHistory: THREE.Vector3[] = [];
  private readonly ribbonPositions: Float32Array;
  private readonly trailMat: THREE.MeshBasicMaterial;
  private readonly trailCount = 18;

  public readonly pos = new THREE.Vector3(0, RINK_DIMENSIONS.iceY + 0.025, 0);
  public readonly prevPos = new THREE.Vector3(0, RINK_DIMENSIONS.iceY + 0.025, 0);
  public readonly vel = new THREE.Vector3();

  public owner: PuckOwnerRef | null = null;
  public lastTouchSide: 'home' | 'away' | null = null;
  public lastShooterId: string | null = null;
  public lastCarrierId: string | null = null;
  /** Last skater of each team to touch the puck, so goals off the other team are credited correctly. */
  public readonly lastTouchBy: Record<'home' | 'away', string | null> = { home: null, away: null };
  public pickupCooldown = 0;

  // Special fantasy modifiers on the puck
  public cometTimer = 0; // Santa Hyper Sleigh: blazing mega-speed puck
  public cometSide: 'home' | 'away' | null = null;
  public ricochetTimer = 0; // Troll Moss-Tosser: super bouncy muck puck
  public auroraCurveSide: 'home' | 'away' | null = null; // Sami Aurora Surge / Owl-Swoop homing
  public auroraCurveTimer = 0;
  public crackerBlast = false; // Elf Paukku explosive slap shot

  // Shot flight state: live shots can be blocked, tipped and saved
  public shotTimer = 0;
  /** Trick shot that sent the puck on its way, and how much it fools the goalie (0..1). */
  public trickShot: TrickShot | null = null;
  public deception = 0;
  /** Seconds the current owner has had the puck. */
  public heldTimer = 0;
  /** Changes on every release or deflection, so a goalie knows it must read the puck again. */
  public flightId = 0;
  /** Skaters who already had their chance to touch the puck during this flight. */
  public readonly contactedIds = new Set<string>();
  /** Skater who just bobbled the puck and needs a moment before trying again. */
  public fumbledById: string | null = null;
  public fumbledTimer = 0;

  // Pass tracking for One-Timers & Tape-to-Tape Reception
  public passTargetId: string | null = null;
  public passSourceId: string | null = null;
  public passSourceCooldown = 0;
  public passGraceTimer = 0;
  public passTimer = 0;

  private readonly tmpBlade = new THREE.Vector3();
  private readonly baseMat: THREE.MeshStandardMaterial;
  private wobbleAmt = 0;
  private wobblePhase = 0;
  private kickerCooldown = 0;
  private carriedBy: PuckOwnerRef | null = null;

  constructor() {
    this.group = new THREE.Group();

    const puckGeo = new THREE.CylinderGeometry(
      MATCH_CONFIG.puckRadius,
      MATCH_CONFIG.puckRadius,
      0.048,
      16
    );
    this.baseMat = new THREE.MeshStandardMaterial({
      color: '#111620',
      emissive: '#000000',
      emissiveIntensity: 0,
      roughness: 0.36,
      metalness: 0.25,
    });
    this.mesh = new THREE.Mesh(puckGeo, this.baseMat);
    this.mesh.userData.liveShadow = true;
    this.group.add(this.mesh);

    // Subtle visibility rim / magical aura disc around puck so it reads crisply on bright ice
    const haloGeo = new THREE.RingGeometry(
      MATCH_CONFIG.puckRadius * 1.05,
      MATCH_CONFIG.puckRadius * 2.35,
      24
    );
    haloGeo.rotateX(-Math.PI / 2);
    const haloMat = new THREE.MeshBasicMaterial({
      color: '#ffffff',
      transparent: true,
      opacity: 0.28,
      depthWrite: false,
      side: THREE.DoubleSide,
    });
    this.glowHalo = new THREE.Mesh(haloGeo, haloMat);
    this.glowHalo.position.y = 0.008;
    this.group.add(this.glowHalo);

    // Volumetric glowing shell for enchanted puck states (Comet, Aurora, Ricochet, Cracker)
    const coreGeo = new THREE.SphereGeometry(MATCH_CONFIG.puckRadius * 1.65, 12, 10);
    const coreMat = new THREE.MeshBasicMaterial({
      color: '#ffba42',
      transparent: true,
      opacity: 0,
      depthWrite: false,
    });
    this.magicCore = new THREE.Mesh(coreGeo, coreMat);
    this.magicCore.visible = false;
    this.group.add(this.magicCore);

    // Contact shadow on ice
    const shadowGeo = new THREE.CircleGeometry(MATCH_CONFIG.puckRadius * 1.5, 14);
    shadowGeo.rotateX(-Math.PI / 2);
    const shadowMat = new THREE.MeshBasicMaterial({
      color: '#081224',
      transparent: true,
      opacity: 0.42,
      depthWrite: false,
    });
    this.shadowMesh = new THREE.Mesh(shadowGeo, shadowMat);
    this.shadowMesh.position.y = RINK_DIMENSIONS.iceY + 0.008;
    this.group.add(this.shadowMesh);

    // Dynamic 3D tapered volumetric ribbon trail (reads crisply on every GPU unlike 1px WebGL lines!)
    for (let i = 0; i < this.trailCount; i++) {
      this.trailHistory.push(new THREE.Vector3());
    }
    this.ribbonPositions = new Float32Array(this.trailCount * 2 * 3);
    const indices: number[] = [];
    for (let i = 0; i < this.trailCount - 1; i++) {
      const a = i * 2;
      const b = a + 1;
      const c = (i + 1) * 2;
      const d = c + 1;
      indices.push(a, b, c, b, d, c);
    }
    const ribbonGeo = new THREE.BufferGeometry();
    ribbonGeo.setAttribute('position', new THREE.BufferAttribute(this.ribbonPositions, 3));
    ribbonGeo.setIndex(indices);
    this.trailMat = new THREE.MeshBasicMaterial({
      color: '#7cd8ff',
      transparent: true,
      opacity: 0.0,
      depthWrite: false,
      side: THREE.DoubleSide,
    });
    this.trailMesh = new THREE.Mesh(ribbonGeo, this.trailMat);
    this.trailMesh.frustumCulled = false;
    this.group.add(this.trailMesh);

    this.resetTo(0, 0);
  }

  public resetTo(x: number, z: number, dropHeight = 0.025): void {
    this.owner = null;
    this.pickupCooldown = 0;
    this.passTargetId = null;
    this.passSourceId = null;
    this.passSourceCooldown = 0;
    this.passGraceTimer = 0;
    this.passTimer = 0;
    this.crackerBlast = false;
    this.cometTimer = 0;
    this.cometSide = null;
    this.ricochetTimer = 0;
    this.auroraCurveTimer = 0;
    this.auroraCurveSide = null;
    this.lastShooterId = null;
    this.lastCarrierId = null;
    this.lastTouchSide = null;
    this.lastTouchBy.home = null;
    this.lastTouchBy.away = null;
    this.shotTimer = 0;
    this.trickShot = null;
    this.deception = 0;
    this.fumbledById = null;
    this.fumbledTimer = 0;
    this.contactedIds.clear();
    this.flightId++;
    this.wobbleAmt = 0;
    this.kickerCooldown = 0;
    this.mesh.rotation.set(0, 0, 0);
    this.pos.set(x, RINK_DIMENSIONS.iceY + dropHeight, z);
    this.prevPos.copy(this.pos);
    this.vel.set(0, 0, 0);
    for (let i = 0; i < this.trailCount; i++) {
      this.trailHistory[i].copy(this.pos);
    }
    this.rebuildRibbon(0.05);
    this.syncMeshes();
  }

  public releaseWithImpulse(
    vx: number,
    vy: number,
    vz: number,
    side: 'home' | 'away',
    shooterId: string,
    cooldown = 0.22
  ): void {
    this.owner = null;
    this.vel.set(vx, vy, vz);
    this.lastTouchSide = side;
    this.lastShooterId = shooterId;
    this.lastTouchBy[side] = shooterId;
    this.pickupCooldown = cooldown;
    this.shotTimer = 0;
    this.trickShot = null;
    this.deception = 0;
    this.contactedIds.clear();
    this.flightId++;
    const speed = Math.hypot(vx, vy, vz);
    this.wobbleAmt = Math.min(0.65, this.wobbleAmt + speed * 0.018);
  }

  /** Knocks a loose puck onto a new path off a body or stick, keeping the original shooter on record. */
  public deflect(vx: number, vy: number, vz: number, side: 'home' | 'away', touchedById: string): void {
    this.vel.set(vx, vy, vz);
    this.lastTouchSide = side;
    this.lastTouchBy[side] = touchedById;
    this.passTargetId = null;
    this.passSourceId = null;
    this.passTimer = 0;
    this.passGraceTimer = 0;
    this.auroraCurveTimer = 0;
    this.auroraCurveSide = null;
    this.flightId++;
    this.wobbleAmt = Math.min(0.85, this.wobbleAmt + 0.3);
  }

  public update(
    delta: number,
    windX = 0,
    windZ = 0,
    slushDrag = 1.0,
    arena?: PuckArenaContext
  ): { bounce: RinkBounceResult; goal: GoalCheckResult } {
    if (this.kickerCooldown > 0) this.kickerCooldown = Math.max(0, this.kickerCooldown - delta);
    const emptyBounce: RinkBounceResult = {
      hitBoard: false,
      hitGlass: false,
      hitPost: false,
      hitNet: false,
      impactSpeed: 0,
      normalX: 0,
      normalZ: 0,
    };
    const emptyGoal: GoalCheckResult = { scored: false, netSide: null };

    if (this.pickupCooldown > 0) this.pickupCooldown = Math.max(0, this.pickupCooldown - delta);
    if (this.shotTimer > 0) this.shotTimer = Math.max(0, this.shotTimer - delta);
    if (this.fumbledTimer > 0) {
      this.fumbledTimer = Math.max(0, this.fumbledTimer - delta);
      if (this.fumbledTimer <= 0) this.fumbledById = null;
    }
    if (this.passSourceCooldown > 0) {
      this.passSourceCooldown = Math.max(0, this.passSourceCooldown - delta);
      if (this.passSourceCooldown <= 0) this.passSourceId = null;
    }
    if (this.passGraceTimer > 0) {
      this.passGraceTimer = Math.max(0, this.passGraceTimer - delta);
    }
    if (this.cometTimer > 0) {
      this.cometTimer = Math.max(0, this.cometTimer - delta);
      if (this.cometTimer <= 0) this.cometSide = null;
    }
    if (this.ricochetTimer > 0) this.ricochetTimer = Math.max(0, this.ricochetTimer - delta);
    if (this.auroraCurveTimer > 0) {
      this.auroraCurveTimer = Math.max(0, this.auroraCurveTimer - delta);
      if (this.auroraCurveTimer <= 0) this.auroraCurveSide = null;
    }
    if (this.passTimer > 0) {
      this.passTimer = Math.max(0, this.passTimer - delta);
      if (this.passTimer <= 0) this.passTargetId = null;
    }

    this.prevPos.copy(this.pos);

    this.heldTimer = this.owner ? this.heldTimer + delta : 0;
    if (this.owner !== this.carriedBy) {
      this.carriedBy = this.owner;
      this.owner?.receivePuck?.(this.pos, this.vel);
    }
    if (this.owner) {
      this.owner.getBladeWorldPosition(this.tmpBlade);

      // Velocity feedforward removes high-speed skating lag so the puck stays right on the 3D stick blade!
      // Single source of truth: the rendered stick blade drives the forehand/backhand stickhandling sway.
      if (this.owner.vel) {
        this.pos.x += this.owner.vel.x * delta;
        this.pos.z += this.owner.vel.z * delta;
      }

      const followAlpha = 1 - Math.exp(-delta * 30);
      this.pos.x = THREE.MathUtils.lerp(this.pos.x, this.tmpBlade.x, followAlpha);
      this.pos.z = THREE.MathUtils.lerp(this.pos.z, this.tmpBlade.z, followAlpha);
      this.pos.y = THREE.MathUtils.lerp(
        this.pos.y,
        Math.max(RINK_DIMENSIONS.iceY + 0.025, this.tmpBlade.y),
        1 - Math.exp(-delta * 34)
      );

      // Smoothly settle carried puck flat on the ice blade pocket
      this.wobbleAmt *= Math.exp(-delta * 14);
      this.mesh.rotation.x = THREE.MathUtils.lerp(this.mesh.rotation.x, 0, 1 - Math.exp(-delta * 18));
      this.mesh.rotation.z = THREE.MathUtils.lerp(this.mesh.rotation.z, 0, 1 - Math.exp(-delta * 18));

      // Smooth exponential leash: allow brief natural catch-in from pickup, then keep puck believably near the blade pocket
      const dxB = this.pos.x - this.tmpBlade.x;
      const dzB = this.pos.z - this.tmpBlade.z;
      const dB = Math.hypot(dxB, dzB);
      if (dB > 0.28) {
        const pull = 1 - Math.exp(-delta * (dB < 1.35 ? 18 : 10));
        const targetD = dB < 1.35 ? 0.16 : 0.45;
        const clampedD = THREE.MathUtils.lerp(dB, targetD, pull);
        this.pos.x = this.tmpBlade.x + (dxB / dB) * clampedD;
        this.pos.z = this.tmpBlade.z + (dzB / dB) * clampedD;
      }

      // Constrain carried puck against dasher boards and outer goal-cage shell
      this.tmpBlade.set(0, 0, 0);
      resolveRinkBounds(
        this.pos,
        this.tmpBlade,
        MATCH_CONFIG.puckRadius + 0.02,
        0,
        false,
        arena?.shape ?? undefined
      );
      resolveSkaterGoalCageCollision(this.pos, this.tmpBlade, MATCH_CONFIG.puckRadius + 0.02);

      this.vel.subVectors(this.pos, this.prevPos).divideScalar(Math.max(delta, 0.001));
      const carriedSpeed = Math.hypot(this.vel.x, this.vel.z);
      if (carriedSpeed > 22) {
        const s = 22 / carriedSpeed;
        this.vel.x *= s;
        this.vel.z *= s;
      }
      this.lastTouchSide = this.owner.side;
      this.lastCarrierId = this.owner.id;
      this.lastTouchBy[this.owner.side] = this.owner.id;
      const carryGoal = checkCarriedPuckGoal(this.prevPos, this.pos);
      if (carryGoal.scored) {
        this.lastShooterId = this.owner.id;
        this.owner = null;
      }
      this.updateTrailAndVisuals();
      this.syncMeshes();
      return { bounce: emptyBounce, goal: carryGoal };
    }

    // Free puck physics: gravity, ice drag, wind, aurora homing curve
    const minY = RINK_DIMENSIONS.iceY + 0.025;
    if (this.pos.y > minY || this.vel.y > 0) {
      this.vel.y -= 14.5 * delta;
    }

    // Wind force (from Nordic Coach Arctic Tailwind)
    this.vel.x += windX * delta;
    this.vel.z += windZ * delta;

    // Aurora curving shot homing toward opponent net corners (only while in front of the goal line!)
    if (this.auroraCurveTimer > 0 && this.auroraCurveSide) {
      const targetNetX = this.auroraCurveSide === 'home' ? 26.0 : -26.0;
      const toNetX = targetNetX - this.pos.x;
      const inFrontOfGoal = this.auroraCurveSide === 'home' ? this.pos.x < 25.8 : this.pos.x > -25.8;
      const movingToward = Math.sign(this.vel.x) === Math.sign(toNetX);
      if (inFrontOfGoal && movingToward && Math.abs(toNetX) < 26) {
        const targetZ = this.pos.z >= 0 ? 0.62 : -0.62;
        const steerZ = THREE.MathUtils.clamp(targetZ - this.pos.z, -1, 1);
        this.vel.z += steerZ * 20.0 * delta;
      }
    }

    // Ice friction when sliding on surface
    const onIce = this.pos.y <= minY + 0.02;
    const drag = onIce ? 0.42 * slushDrag : 0.14;
    const damp = Math.exp(-drag * delta);
    this.vel.x *= damp;
    this.vel.z *= damp;

    // Speed cap (comet bonus scoped to owning team when set)
    const cometBoostActive =
      this.cometTimer > 0 && (!this.cometSide || this.lastTouchSide === this.cometSide);
    const maxSpeed = cometBoostActive ? 46 : this.crackerBlast ? 41 : 37;
    const hSpeed = Math.hypot(this.vel.x, this.vel.z);
    if (hSpeed > maxSpeed) {
      const s = maxSpeed / hSpeed;
      this.vel.x *= s;
      this.vel.z *= s;
    }

    // Dynamic substepping so fast shots (even 46 m/s comet shots) never tunnel through 0.185m goal posts
    const frameStartX = this.pos.x;
    const frameStartY = this.pos.y;
    const frameStartZ = this.pos.z;
    const totalSpeed = Math.hypot(hSpeed, this.vel.y);
    const substeps = Math.max(1, Math.min(20, Math.ceil((totalSpeed * delta) / 0.12)));
    const subDt = delta / substeps;
    const combinedBounce: RinkBounceResult = {
      hitBoard: false,
      hitGlass: false,
      hitPost: false,
      hitNet: false,
      impactSpeed: 0,
      normalX: 0,
      normalZ: 0,
    };
    let combinedGoal = emptyGoal;

    const extraBounce = this.ricochetTimer > 0 ? 0.25 : 0;
    const boardRestitution = Math.min(0.96, 0.72 + extraBounce);

    for (let s = 0; s < substeps; s++) {
      this.prevPos.copy(this.pos);
      this.pos.addScaledVector(this.vel, subDt);

      // Jump kickers / ramps (inside substep loop so blazing shots never tunnel under ramps!)
      let stepMinY = minY;
      if (arena?.kickers && arena.kickers.length > 0) {
        const kRes = sampleKickerContact(
          this.pos,
          this.vel,
          MATCH_CONFIG.puckRadius,
          arena.kickers,
          true,
          this.kickerCooldown <= 0
        );
        if (kRes.onRamp) {
          stepMinY = Math.max(stepMinY, kRes.rampY + 0.025);
        }
        if (kRes.triggerLaunch && kRes.kickerId && kRes.kickerKind) {
          this.vel.y = Math.max(this.vel.y, kRes.launchVy);
          this.vel.x += kRes.boostX;
          this.vel.z += kRes.boostZ;
          this.pos.y = Math.max(this.pos.y, stepMinY + 0.04);
          this.kickerCooldown = 0.36;
          this.wobbleAmt = Math.min(0.85, this.wobbleAmt + 0.38);
          arena.onKickerLaunch?.(kRes.kickerId, kRes.kickerKind);
        }
      }

      if (this.pos.y < stepMinY) {
        this.pos.y = stepMinY;
        if (this.vel.y < -0.6) {
          this.vel.y = -this.vel.y * (0.38 + extraBounce * 0.6);
        } else {
          this.vel.y = 0;
        }
      }

      const gRes = resolvePuckGoalInteraction(
        this.prevPos,
        this.pos,
        this.vel,
        MATCH_CONFIG.puckRadius,
        extraBounce
      );
      if (gRes.goal.scored) {
        combinedGoal = gRes.goal;
      }
      if (gRes.bounce.hitPost || gRes.bounce.hitNet) {
        combinedBounce.hitPost = combinedBounce.hitPost || gRes.bounce.hitPost;
        combinedBounce.hitNet = combinedBounce.hitNet || gRes.bounce.hitNet;
        if (gRes.bounce.impactSpeed >= combinedBounce.impactSpeed) {
          combinedBounce.impactSpeed = gRes.bounce.impactSpeed;
          combinedBounce.normalX = gRes.bounce.normalX;
          combinedBounce.normalZ = gRes.bounce.normalZ;
        }
      }

      // Solid / bouncy modifier obstacles (Aurora Prisms, Sleigh-Bell Bumpers, Shield Bollards, Boulders)
      if (arena?.obstacles && arena.obstacles.length > 0) {
        const oRes = resolveModifierObstacles(
          this.pos,
          this.vel,
          MATCH_CONFIG.puckRadius,
          arena.obstacles,
          true
        );
        if (oRes.hit && oRes.obstacleId && oRes.kind) {
          this.wobbleAmt = Math.min(0.8, Math.max(this.wobbleAmt, oRes.impactSpeed * 0.036));
          arena.onObstacleHit?.(
            oRes.obstacleId,
            oRes.kind,
            oRes.contactX,
            oRes.contactZ,
            oRes.impactSpeed
          );
        }
      }

      const bRes = resolveRinkBounds(
        this.pos,
        this.vel,
        MATCH_CONFIG.puckRadius,
        boardRestitution,
        true,
        arena?.shape ?? undefined
      );
      if (bRes.hitBoard) {
        combinedBounce.hitBoard = true;
        combinedBounce.hitGlass = combinedBounce.hitGlass || bRes.hitGlass;
        if (bRes.impactSpeed >= combinedBounce.impactSpeed) {
          combinedBounce.impactSpeed = bRes.impactSpeed;
          combinedBounce.normalX = bRes.normalX;
          combinedBounce.normalZ = bRes.normalZ;
        }
        this.wobbleAmt = Math.min(0.75, Math.max(this.wobbleAmt, bRes.impactSpeed * 0.032));
        // Chaotic deflection if coated in Troll Ricochet Muck
        if (this.ricochetTimer > 0) {
          this.vel.z += (Math.random() - 0.5) * 4.5;
        }
      }
    }

    // Restore frame-start prevPos so post-step swept pass catches cover the full frame!
    this.prevPos.set(frameStartX, frameStartY, frameStartZ);
    // Subtle visual puck spin proportional to speed + settling edge wobble after shots/bounces!
    if (combinedBounce.hitPost) {
      this.wobbleAmt = 0.85;
    }
    if (hSpeed > 0.5) {
      this.mesh.rotation.y += (hSpeed * 0.9 + 2.0) * delta;
    }
    if (this.wobbleAmt > 0.01) {
      this.wobblePhase += delta * (14.0 + hSpeed * 0.6);
      this.mesh.rotation.x = Math.sin(this.wobblePhase) * this.wobbleAmt;
      this.mesh.rotation.z = Math.cos(this.wobblePhase * 1.3) * this.wobbleAmt * 0.8;
      const wobbleDecay = onIce ? 3.8 : 0.9;
      this.wobbleAmt *= Math.exp(-delta * wobbleDecay);
    } else {
      this.wobbleAmt = 0;
      this.mesh.rotation.x = 0;
      this.mesh.rotation.z = 0;
    }

    this.updateTrailAndVisuals();
    this.syncMeshes();
    return { bounce: combinedBounce, goal: combinedGoal };
  }

  private rebuildRibbon(baseHalfWidth: number): void {
    for (let i = 0; i < this.trailCount; i++) {
      const p = this.trailHistory[i];
      const next = this.trailHistory[Math.min(i + 1, this.trailCount - 1)];
      const prev = this.trailHistory[Math.max(i - 1, 0)];
      let tx = prev.x - next.x;
      let tz = prev.z - next.z;
      const len = Math.hypot(tx, tz);
      if (len > 1e-4) {
        tx /= len;
        tz /= len;
      } else {
        tx = 1;
        tz = 0;
      }
      // Horizontal ribbon perpendicular to travel direction
      const px = -tz;
      const pz = tx;
      const taper = 1 - i / (this.trailCount - 1);
      const hw = baseHalfWidth * taper;
      const y = p.y + 0.025;
      const idx = i * 6;
      this.ribbonPositions[idx] = p.x + px * hw;
      this.ribbonPositions[idx + 1] = y;
      this.ribbonPositions[idx + 2] = p.z + pz * hw;
      this.ribbonPositions[idx + 3] = p.x - px * hw;
      this.ribbonPositions[idx + 4] = y;
      this.ribbonPositions[idx + 5] = p.z - pz * hw;
    }
    (this.trailMesh.geometry.attributes.position as THREE.BufferAttribute).needsUpdate = true;
  }

  private updateTrailAndVisuals(): void {
    // Shift trail history
    for (let i = this.trailCount - 1; i > 0; i--) {
      this.trailHistory[i].copy(this.trailHistory[i - 1]);
    }
    this.trailHistory[0].copy(this.pos);

    const speed = Math.hypot(this.vel.x, this.vel.z);
    const haloMat = this.glowHalo.material as THREE.MeshBasicMaterial;
    const coreMat = this.magicCore.material as THREE.MeshBasicMaterial;
    const pulse = 1 + Math.sin(performance.now() * 0.018) * 0.18;

    let ribbonWidth = 0.12;
    if (this.cometTimer > 0) {
      this.baseMat.emissive.set('#ff8824');
      this.baseMat.emissiveIntensity = 3.6;
      haloMat.color.set('#ffca4a');
      haloMat.opacity = 0.92;
      this.glowHalo.scale.setScalar(1.35 * pulse);
      this.magicCore.visible = true;
      coreMat.color.set('#ff9933');
      coreMat.opacity = 0.52;
      this.magicCore.scale.setScalar(1.25 * pulse);
      this.trailMat.color.set('#ffaa38');
      this.trailMat.opacity = 0.85;
      ribbonWidth = 0.34;
    } else if (this.crackerBlast) {
      this.baseMat.emissive.set('#ff4558');
      this.baseMat.emissiveIntensity = 3.2;
      haloMat.color.set('#ff7d47');
      haloMat.opacity = 0.88;
      this.glowHalo.scale.setScalar(1.28 * pulse);
      this.magicCore.visible = true;
      coreMat.color.set('#ff5247');
      coreMat.opacity = 0.48;
      this.magicCore.scale.setScalar(1.15 * pulse);
      this.trailMat.color.set('#ff6b4a');
      this.trailMat.opacity = 0.84;
      ribbonWidth = 0.28;
    } else if (this.ricochetTimer > 0) {
      this.baseMat.emissive.set('#8ff527');
      this.baseMat.emissiveIntensity = 2.8;
      haloMat.color.set('#a8ff45');
      haloMat.opacity = 0.82;
      this.glowHalo.scale.setScalar(1.22 * pulse);
      this.magicCore.visible = true;
      coreMat.color.set('#96ff33');
      coreMat.opacity = 0.42;
      this.magicCore.scale.setScalar(1.1 * pulse);
      this.trailMat.color.set('#96f538');
      this.trailMat.opacity = 0.78;
      ribbonWidth = 0.24;
    } else if (this.auroraCurveTimer > 0) {
      this.baseMat.emissive.set('#40f2b8');
      this.baseMat.emissiveIntensity = 2.8;
      haloMat.color.set('#7cffd8');
      haloMat.opacity = 0.84;
      this.glowHalo.scale.setScalar(1.24 * pulse);
      this.magicCore.visible = true;
      coreMat.color.set('#8878ff');
      coreMat.opacity = 0.45;
      this.magicCore.scale.setScalar(1.12 * pulse);
      this.trailMat.color.set('#52ffd2');
      this.trailMat.opacity = 0.82;
      ribbonWidth = 0.26;
    } else {
      this.baseMat.emissive.set('#000000');
      this.baseMat.emissiveIntensity = 0;
      haloMat.color.set('#ffffff');
      haloMat.opacity = this.owner ? 0.14 : 0.34;
      this.glowHalo.scale.setScalar(1.0);
      this.magicCore.visible = false;
      this.trailMat.color.set('#8cd8ff');
      this.trailMat.opacity = !this.owner && speed > 10 ? Math.min(0.58, (speed - 9.5) / 16) : 0;
      ribbonWidth = 0.14;
    }

    this.trailMesh.visible = this.trailMat.opacity > 0.02;
    if (this.trailMesh.visible) {
      this.rebuildRibbon(ribbonWidth);
    }
  }

  public getMagicMode(): 0 | 1 | 2 | 3 | 4 {
    if (this.cometTimer > 0) return 1;
    if (this.crackerBlast) return 2;
    if (this.ricochetTimer > 0) return 3;
    if (this.auroraCurveTimer > 0) return 4;
    return 0;
  }

  public applyReplayPose(
    x: number,
    y: number,
    z: number,
    vx: number,
    vy: number,
    vz: number,
    magicMode: 0 | 1 | 2 | 3 | 4,
    hasOwner: boolean,
    resetTrail: boolean
  ): void {
    if (resetTrail) {
      for (let i = 0; i < this.trailCount; i++) {
        this.trailHistory[i].set(x, y, z);
      }
    } else {
      for (let i = this.trailCount - 1; i > 0; i--) {
        this.trailHistory[i].copy(this.trailHistory[i - 1]);
      }
      this.trailHistory[0].set(x, y, z);
    }

    const speed = Math.hypot(vx, vz);
    const haloMat = this.glowHalo.material as THREE.MeshBasicMaterial;
    const coreMat = this.magicCore.material as THREE.MeshBasicMaterial;
    const pulse = 1 + Math.sin(performance.now() * 0.018) * 0.18;

    let ribbonWidth = 0.12;
    if (magicMode === 1) {
      this.baseMat.emissive.set('#ff8824');
      this.baseMat.emissiveIntensity = 3.6;
      haloMat.color.set('#ffca4a');
      haloMat.opacity = 0.92;
      this.glowHalo.scale.setScalar(1.35 * pulse);
      this.magicCore.visible = true;
      coreMat.color.set('#ff9933');
      coreMat.opacity = 0.52;
      this.magicCore.scale.setScalar(1.25 * pulse);
      this.trailMat.color.set('#ffaa38');
      this.trailMat.opacity = 0.85;
      ribbonWidth = 0.34;
    } else if (magicMode === 2) {
      this.baseMat.emissive.set('#ff4558');
      this.baseMat.emissiveIntensity = 3.2;
      haloMat.color.set('#ff7d47');
      haloMat.opacity = 0.88;
      this.glowHalo.scale.setScalar(1.28 * pulse);
      this.magicCore.visible = true;
      coreMat.color.set('#ff5247');
      coreMat.opacity = 0.48;
      this.magicCore.scale.setScalar(1.15 * pulse);
      this.trailMat.color.set('#ff6b4a');
      this.trailMat.opacity = 0.84;
      ribbonWidth = 0.28;
    } else if (magicMode === 3) {
      this.baseMat.emissive.set('#8ff527');
      this.baseMat.emissiveIntensity = 2.8;
      haloMat.color.set('#a8ff45');
      haloMat.opacity = 0.82;
      this.glowHalo.scale.setScalar(1.22 * pulse);
      this.magicCore.visible = true;
      coreMat.color.set('#96ff33');
      coreMat.opacity = 0.42;
      this.magicCore.scale.setScalar(1.1 * pulse);
      this.trailMat.color.set('#96f538');
      this.trailMat.opacity = 0.78;
      ribbonWidth = 0.24;
    } else if (magicMode === 4) {
      this.baseMat.emissive.set('#40f2b8');
      this.baseMat.emissiveIntensity = 2.8;
      haloMat.color.set('#7cffd8');
      haloMat.opacity = 0.84;
      this.glowHalo.scale.setScalar(1.24 * pulse);
      this.magicCore.visible = true;
      coreMat.color.set('#8878ff');
      coreMat.opacity = 0.45;
      this.magicCore.scale.setScalar(1.12 * pulse);
      this.trailMat.color.set('#52ffd2');
      this.trailMat.opacity = 0.82;
      ribbonWidth = 0.26;
    } else {
      this.baseMat.emissive.set('#000000');
      this.baseMat.emissiveIntensity = 0;
      haloMat.color.set('#ffffff');
      haloMat.opacity = hasOwner ? 0.14 : 0.34;
      this.glowHalo.scale.setScalar(1.0);
      this.magicCore.visible = false;
      this.trailMat.color.set('#8cd8ff');
      this.trailMat.opacity = !hasOwner && speed > 8 ? Math.min(0.62, (speed - 7.5) / 16) : 0;
      ribbonWidth = 0.16;
    }

    this.trailMesh.visible = !resetTrail && this.trailMat.opacity > 0.02;
    if (this.trailMesh.visible) {
      this.rebuildRibbon(ribbonWidth);
    }

    void vy;
    this.mesh.position.set(x, y, z);
    this.magicCore.position.set(x, y, z);
    this.glowHalo.position.set(x, RINK_DIMENSIONS.iceY + 0.012, z);
    const heightAboveIce = Math.max(0, y - RINK_DIMENSIONS.iceY);
    const shadowScale = Math.min(1.75, 1.0 + heightAboveIce * 0.45);
    this.shadowMesh.position.set(x, RINK_DIMENSIONS.iceY + 0.008, z);
    this.shadowMesh.scale.setScalar(shadowScale);
    (this.shadowMesh.material as THREE.MeshBasicMaterial).opacity = Math.max(
      0.14,
      0.42 - heightAboveIce * 0.2
    );
  }

  public restoreLivePose(): void {
    for (let i = 0; i < this.trailCount; i++) {
      this.trailHistory[i].copy(this.pos);
    }
    this.updateTrailAndVisuals();
    this.syncMeshes();
  }

  private syncMeshes(): void {
    this.mesh.position.copy(this.pos);
    this.magicCore.position.copy(this.pos);
    this.glowHalo.position.set(this.pos.x, RINK_DIMENSIONS.iceY + 0.012, this.pos.z);
    const heightAboveIce = Math.max(0, this.pos.y - RINK_DIMENSIONS.iceY);
    const shadowScale = Math.min(1.75, 1.0 + heightAboveIce * 0.45);
    this.shadowMesh.position.set(this.pos.x, RINK_DIMENSIONS.iceY + 0.008, this.pos.z);
    this.shadowMesh.scale.setScalar(shadowScale);
    (this.shadowMesh.material as THREE.MeshBasicMaterial).opacity = Math.max(
      0.14,
      0.42 - heightAboveIce * 0.2
    );
  }
}
