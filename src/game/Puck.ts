import * as THREE from 'three';
import { MATCH_CONFIG, RINK_DIMENSIONS } from '../config/settings';
import { checkCarriedPuckGoal, resolvePuckGoalInteraction, resolveRinkBounds, type GoalCheckResult, type RinkBounceResult } from './Physics';

export interface PuckOwnerRef {
  id: string;
  side: 'home' | 'away';
  getBladeWorldPosition: (out: THREE.Vector3) => THREE.Vector3;
}

export class Puck {
  public readonly group: THREE.Group;
  public readonly mesh: THREE.Mesh;
  private readonly shadowMesh: THREE.Mesh;
  private readonly glowHalo: THREE.Mesh;
  private readonly trailLine: THREE.Line;
  private readonly trailPositions: Float32Array;
  private readonly trailMat: THREE.LineBasicMaterial;
  private readonly trailCount = 16;

  public readonly pos = new THREE.Vector3(0, RINK_DIMENSIONS.iceY + 0.025, 0);
  public readonly prevPos = new THREE.Vector3(0, RINK_DIMENSIONS.iceY + 0.025, 0);
  public readonly vel = new THREE.Vector3();

  public owner: PuckOwnerRef | null = null;
  public lastTouchSide: 'home' | 'away' | null = null;
  public lastShooterId: string | null = null;
  public pickupCooldown = 0;

  // Special fantasy modifiers on the puck
  public cometTimer = 0;         // Santa Hyper Sleigh: blazing mega-speed puck
  public ricochetTimer = 0;      // Troll Moss-Tosser: super bouncy muck puck
  public auroraCurveSide: 'home' | 'away' | null = null; // Sami Aurora Surge / Owl-Swoop homing
  public auroraCurveTimer = 0;
  public crackerBlast = false;   // Elf Paukku explosive slap shot

  // Pass tracking for One-Timers & Tape-to-Tape Reception
  public passTargetId: string | null = null;
  public passSourceId: string | null = null;
  public passSourceCooldown = 0;
  public passGraceTimer = 0;
  public passTimer = 0;

  private readonly tmpBlade = new THREE.Vector3();
  private readonly baseMat: THREE.MeshStandardMaterial;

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
    this.group.add(this.mesh);

    // Subtle visibility rim / magical aura disc around puck so it reads crisply on bright ice
    const haloGeo = new THREE.RingGeometry(MATCH_CONFIG.puckRadius * 1.05, MATCH_CONFIG.puckRadius * 2.1, 20);
    haloGeo.rotateX(-Math.PI / 2);
    const haloMat = new THREE.MeshBasicMaterial({
      color: '#ffffff',
      transparent: true,
      opacity: 0.28,
      depthWrite: false,
    });
    this.glowHalo = new THREE.Mesh(haloGeo, haloMat);
    this.glowHalo.position.y = 0.008;
    this.group.add(this.glowHalo);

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
    this.shadowMesh.position.y = RINK_DIMENSIONS.iceY + 0.004;
    this.group.add(this.shadowMesh);

    // Dynamic speed / magic ribbon trail
    this.trailPositions = new Float32Array(this.trailCount * 3);
    const trailGeo = new THREE.BufferGeometry();
    trailGeo.setAttribute('position', new THREE.BufferAttribute(this.trailPositions, 3));
    this.trailMat = new THREE.LineBasicMaterial({
      color: '#7cd8ff',
      transparent: true,
      opacity: 0.0,
      depthWrite: false,
    });
    this.trailLine = new THREE.Line(trailGeo, this.trailMat);
    this.trailLine.frustumCulled = false;
    this.group.add(this.trailLine);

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
    this.auroraCurveTimer = 0;
    this.auroraCurveSide = null;
    this.pos.set(x, RINK_DIMENSIONS.iceY + dropHeight, z);
    this.prevPos.copy(this.pos);
    this.vel.set(0, 0, 0);
    for (let i = 0; i < this.trailCount; i++) {
      this.trailPositions[i * 3] = this.pos.x;
      this.trailPositions[i * 3 + 1] = this.pos.y;
      this.trailPositions[i * 3 + 2] = this.pos.z;
    }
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
    this.pickupCooldown = cooldown;
  }

  public update(
    delta: number,
    windX = 0,
    windZ = 0,
    slushDrag = 1.0
  ): { bounce: RinkBounceResult; goal: GoalCheckResult } {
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
    if (this.passSourceCooldown > 0) {
      this.passSourceCooldown = Math.max(0, this.passSourceCooldown - delta);
      if (this.passSourceCooldown <= 0) this.passSourceId = null;
    }
    if (this.passGraceTimer > 0) {
      this.passGraceTimer = Math.max(0, this.passGraceTimer - delta);
    }
    if (this.cometTimer > 0) this.cometTimer = Math.max(0, this.cometTimer - delta);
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

    if (this.owner) {
      this.owner.getBladeWorldPosition(this.tmpBlade);
      const followAlpha = 1 - Math.exp(-delta * 30);
      this.pos.x = THREE.MathUtils.lerp(this.pos.x, this.tmpBlade.x, followAlpha);
      this.pos.z = THREE.MathUtils.lerp(this.pos.z, this.tmpBlade.z, followAlpha);
      this.pos.y = THREE.MathUtils.lerp(this.pos.y, Math.max(RINK_DIMENSIONS.iceY + 0.025, this.tmpBlade.y), followAlpha);
      this.vel.subVectors(this.pos, this.prevPos).divideScalar(Math.max(delta, 0.001));
      this.lastTouchSide = this.owner.side;
      const carryGoal = checkCarriedPuckGoal(this.prevPos, this.pos);
      if (carryGoal.scored) {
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

    // Aurora curving shot homing toward opponent net corners
    if (this.auroraCurveTimer > 0 && this.auroraCurveSide) {
      const targetNetX = this.auroraCurveSide === 'home' ? 26.0 : -26.0;
      const toNetX = targetNetX - this.pos.x;
      const movingToward = Math.sign(this.vel.x) === Math.sign(toNetX);
      if (movingToward && Math.abs(toNetX) < 26) {
        const targetZ = this.pos.z >= 0 ? 0.62 : -0.62;
        const steerZ = THREE.MathUtils.clamp(targetZ - this.pos.z, -1, 1);
        this.vel.z += steerZ * 18.0 * delta;
      }
    }

    // Ice friction when sliding on surface
    const onIce = this.pos.y <= minY + 0.02;
    const drag = onIce ? 0.42 * slushDrag : 0.14;
    const damp = Math.exp(-drag * delta);
    this.vel.x *= damp;
    this.vel.z *= damp;

    // Speed cap
    const maxSpeed = this.cometTimer > 0 ? 44 : 35;
    const hSpeed = Math.hypot(this.vel.x, this.vel.z);
    if (hSpeed > maxSpeed) {
      const s = maxSpeed / hSpeed;
      this.vel.x *= s;
      this.vel.z *= s;
    }

    // Substep fast shots so puck never tunnels through goal posts or line
    const substeps = hSpeed > 18 ? 3 : 1;
    const subDt = delta / substeps;
    let combinedBounce = emptyBounce;
    let combinedGoal = emptyGoal;

    const extraBounce = this.ricochetTimer > 0 ? 0.25 : 0;
    const boardRestitution = Math.min(0.96, 0.72 + extraBounce);

    for (let s = 0; s < substeps; s++) {
      this.prevPos.copy(this.pos);
      this.pos.addScaledVector(this.vel, subDt);

      if (this.pos.y < minY) {
        this.pos.y = minY;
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
        combinedBounce = gRes.bounce;
      }

      const bRes = resolveRinkBounds(
        this.pos,
        this.vel,
        MATCH_CONFIG.puckRadius,
        boardRestitution,
        true
      );
      if (bRes.hitBoard) {
        combinedBounce = bRes;
        // Slight chaotic deflection if coated in Troll Ricochet Muck
        if (this.ricochetTimer > 0) {
          this.vel.z += (Math.random() - 0.5) * 4.5;
        }
      }
    }

    this.updateTrailAndVisuals();
    this.syncMeshes();
    return { bounce: combinedBounce, goal: combinedGoal };
  }

  private updateTrailAndVisuals(): void {
    // Shift trail history
    for (let i = this.trailCount - 1; i > 0; i--) {
      this.trailPositions[i * 3] = this.trailPositions[(i - 1) * 3];
      this.trailPositions[i * 3 + 1] = this.trailPositions[(i - 1) * 3 + 1];
      this.trailPositions[i * 3 + 2] = this.trailPositions[(i - 1) * 3 + 2];
    }
    this.trailPositions[0] = this.pos.x;
    this.trailPositions[1] = this.pos.y + 0.01;
    this.trailPositions[2] = this.pos.z;
    (this.trailLine.geometry.attributes.position as THREE.BufferAttribute).needsUpdate = true;

    const speed = Math.hypot(this.vel.x, this.vel.z);
    const haloMat = this.glowHalo.material as THREE.MeshBasicMaterial;

    if (this.cometTimer > 0) {
      this.baseMat.emissive.set('#ff8824');
      this.baseMat.emissiveIntensity = 3.2;
      haloMat.color.set('#ffba42');
      haloMat.opacity = 0.85;
      this.trailMat.color.set('#ff9933');
      this.trailMat.opacity = 0.92;
    } else if (this.ricochetTimer > 0) {
      this.baseMat.emissive.set('#8ff527');
      this.baseMat.emissiveIntensity = 2.4;
      haloMat.color.set('#a8ff45');
      haloMat.opacity = 0.72;
      this.trailMat.color.set('#96f538');
      this.trailMat.opacity = 0.8;
    } else if (this.auroraCurveTimer > 0) {
      this.baseMat.emissive.set('#40f2b8');
      this.baseMat.emissiveIntensity = 2.4;
      haloMat.color.set('#58ffd2');
      haloMat.opacity = 0.75;
      this.trailMat.color.set('#46f2b5');
      this.trailMat.opacity = 0.85;
    } else if (this.crackerBlast) {
      this.baseMat.emissive.set('#ff4558');
      this.baseMat.emissiveIntensity = 2.6;
      haloMat.color.set('#ff7d47');
      haloMat.opacity = 0.8;
      this.trailMat.color.set('#ff6b4a');
      this.trailMat.opacity = 0.85;
    } else {
      this.baseMat.emissive.set('#000000');
      this.baseMat.emissiveIntensity = 0;
      haloMat.color.set('#ffffff');
      haloMat.opacity = this.owner ? 0.14 : 0.34;
      this.trailMat.color.set('#8cd8ff');
      this.trailMat.opacity = !this.owner && speed > 11 ? Math.min(0.65, (speed - 10) / 16) : 0;
    }
  }

  private syncMeshes(): void {
    this.mesh.position.copy(this.pos);
    this.glowHalo.position.set(this.pos.x, RINK_DIMENSIONS.iceY + 0.012, this.pos.z);
    const heightAboveIce = Math.max(0, this.pos.y - RINK_DIMENSIONS.iceY);
    const shadowScale = Math.max(0.45, 1 - heightAboveIce * 0.28);
    this.shadowMesh.position.set(this.pos.x, RINK_DIMENSIONS.iceY + 0.004, this.pos.z);
    this.shadowMesh.scale.setScalar(shadowScale);
  }
}
