import * as THREE from 'three';
import { RINK_DIMENSIONS } from '../config/settings';
import type { CharacterSpec, TeamSpec } from '../config/teams';
import { buildCharacterRig, type ArticulatedRig } from '../visuals/CharacterBuilder';
import { getGoalLineX, type StickObstacle } from './Physics';
import type { Puck } from './Puck';

export class Goalie {
  public readonly id: string;
  public readonly side: 'home' | 'away';
  public readonly team: TeamSpec;
  public readonly spec: CharacterSpec;
  public readonly rig: ArticulatedRig;
  public readonly group: THREE.Group;

  public readonly pos = new THREE.Vector3();
  public yaw = 0;

  public skillCooldown = 0;
  public skillActiveTimer = 0;
  public saveRecoveryTimer = 0;
  public butterflyTimer = 0;
  public stunTimer = 0;
  private shotPassThroughTimer = 0;

  // Goalie skill visual meshes (ice barrier, aurora mirror clone, stacked gift wall)
  private readonly barrierMesh: THREE.Group;
  private readonly mirrorCloneMesh: THREE.Mesh;

  constructor(side: 'home' | 'away', team: TeamSpec, spec: CharacterSpec) {
    this.id = `${side}_${spec.id}`;
    this.side = side;
    this.team = team;
    this.spec = spec;
    this.rig = buildCharacterRig(team, spec);
    this.group = new THREE.Group();
    this.group.add(this.rig.root);

    // Barrier prop (used by Frost Crease Wall & Wrapped Gift Wall)
    this.barrierMesh = new THREE.Group();
    if (spec.skill.id === 'wrapped_gift_wall') {
      const boxA = new THREE.Mesh(
        new THREE.BoxGeometry(0.55, 0.72, 0.78),
        new THREE.MeshStandardMaterial({ color: '#d42235', roughness: 0.55 })
      );
      boxA.position.set(0, 0.36, -0.44);
      const boxB = new THREE.Mesh(
        new THREE.BoxGeometry(0.55, 0.68, 0.78),
        new THREE.MeshStandardMaterial({ color: '#1d7a42', roughness: 0.55 })
      );
      boxB.position.set(0, 0.34, 0.44);
      const ribbon = new THREE.Mesh(
        new THREE.BoxGeometry(0.6, 0.12, 1.7),
        new THREE.MeshStandardMaterial({ color: '#ffd452', emissive: '#ffae24', emissiveIntensity: 0.5 })
      );
      ribbon.position.set(0, 0.42, 0);
      this.barrierMesh.add(boxA, boxB, ribbon);
    } else {
      const iceWall = new THREE.Mesh(
        new THREE.BoxGeometry(0.28, 0.74, 1.95),
        new THREE.MeshPhysicalMaterial({
          color: '#9eeeff',
          emissive: '#4cd2ff',
          emissiveIntensity: 0.65,
          roughness: 0.12,
          transparent: true,
          opacity: 0.75,
        })
      );
      iceWall.position.y = 0.37;
      this.barrierMesh.add(iceWall);
    }
    this.barrierMesh.visible = false;
    this.group.add(this.barrierMesh);

    // Aurora mirror ghost silhouette for Sámi goalie
    this.mirrorCloneMesh = new THREE.Mesh(
      new THREE.CapsuleGeometry(0.36, 0.9, 6, 10),
      new THREE.MeshBasicMaterial({
        color: '#46f2b5',
        transparent: true,
        opacity: 0.52,
        depthWrite: false,
      })
    );
    this.mirrorCloneMesh.visible = false;
    this.group.add(this.mirrorCloneMesh);

    this.resetToCrease();
  }

  /** Home defends WEST net (-26m), Away defends EAST net (+26m) */
  public get defendedNetX(): number {
    return this.side === 'home' ? -getGoalLineX() : getGoalLineX();
  }

  public get forwardDirX(): number {
    return this.side === 'home' ? 1 : -1;
  }

  public resetToCrease(): void {
    const gx = this.defendedNetX + this.forwardDirX * 1.05;
    this.pos.set(gx, RINK_DIMENSIONS.iceY, 0);
    this.yaw = this.side === 'home' ? Math.PI / 2 : -Math.PI / 2;
    this.saveRecoveryTimer = 0;
    this.butterflyTimer = 0;
    this.stunTimer = 0;
    this.skillActiveTimer = 0;
    this.barrierMesh.visible = false;
    this.mirrorCloneMesh.visible = false;
    this.syncRig();
  }

  public activateSkill(): boolean {
    if (this.skillCooldown > 0 || this.stunTimer > 0) return false;
    this.skillCooldown = Math.max(16, this.spec.skill.cooldownSec + 6);
    this.skillActiveTimer = Math.min(2.6, this.spec.skill.durationSec);
    return true;
  }

  public update(
    delta: number,
    puck: Puck,
    decoyPos: THREE.Vector3 | null,
    difficulty: 'rookie' | 'pro' | 'legend' = 'pro',
    puckPrevFramePos?: THREE.Vector3,
    stickObstacles?: readonly StickObstacle[]
  ): { saved: boolean; belchTriggered: boolean } {
    let saved = false;
    let belchTriggered = false;

    if (this.skillCooldown > 0) this.skillCooldown = Math.max(0, this.skillCooldown - delta);
    if (this.skillActiveTimer > 0) this.skillActiveTimer = Math.max(0, this.skillActiveTimer - delta);
    if (this.saveRecoveryTimer > 0) this.saveRecoveryTimer = Math.max(0, this.saveRecoveryTimer - delta);
    if (this.butterflyTimer > 0) this.butterflyTimer = Math.max(0, this.butterflyTimer - delta);
    if (this.stunTimer > 0) this.stunTimer = Math.max(0, this.stunTimer - delta);
    if (this.shotPassThroughTimer > 0) this.shotPassThroughTimer = Math.max(0, this.shotPassThroughTimer - delta);

    // Choose tracking target (Nordic Birch-Split decoy can briefly fool goalie!)
    const trackX = decoyPos && Math.abs(decoyPos.x - this.defendedNetX) < 20 ? decoyPos.x : puck.pos.x;
    const trackZ = decoyPos && Math.abs(decoyPos.x - this.defendedNetX) < 20 ? decoyPos.z : puck.pos.z;

    const netX = this.defendedNetX;
    const fwd = this.forwardDirX;
    const dxToPuck = trackX - netX;
    const dzToPuck = trackZ;
    const distToPuck = Math.hypot(dxToPuck, dzToPuck);

    // Occasional signature goalie skill on big incoming shots
    const incomingSpeed = puck.vel.x * -fwd;
    const skillChance = difficulty === 'legend' ? 0.55 : difficulty === 'pro' ? 0.36 : 0.18;
    if (
      !puck.owner &&
      incomingSpeed > 14.0 &&
      distToPuck < 13 &&
      distToPuck > 2.5 &&
      this.skillCooldown <= 0 &&
      this.stunTimer <= 0 &&
      Math.random() < skillChance * delta * 8
    ) {
      if (this.activateSkill()) {
        if (this.spec.skill.id === 'tundra_belch') {
          belchTriggered = true;
        }
      }
    }

    // Track angle cleanly along the crease arc
    if (this.stunTimer <= 0) {
      const angle = Math.atan2(dzToPuck, Math.max(2.0, dxToPuck * fwd));
      const clampedAngle = THREE.MathUtils.clamp(angle, -0.95, 0.95);
      const creaseDepth = distToPuck < 11 ? 1.08 : 0.82;

      const targetX = netX + fwd * (0.42 + Math.cos(clampedAngle) * creaseDepth);
      const targetZ = THREE.MathUtils.clamp(Math.sin(clampedAngle) * 0.86, -0.78, 0.78);

      const diffSpeed = difficulty === 'legend' ? 1.15 : difficulty === 'pro' ? 0.92 : 0.7;
      const moveSpeed =
        (2.4 + this.spec.stats.speed * 0.28) * diffSpeed * (this.saveRecoveryTimer > 0 ? 0.45 : 1.0);
      const step = Math.min(1, delta * moveSpeed * 1.25);
      this.pos.x = THREE.MathUtils.lerp(this.pos.x, targetX, step);
      this.pos.z = THREE.MathUtils.lerp(this.pos.z, targetZ, step);

      this.yaw = Math.atan2(trackX - this.pos.x, trackZ - this.pos.z);
    }

    // Visuals for active goalie skills
    const barrierActive =
      this.skillActiveTimer > 0 &&
      (this.spec.skill.id === 'frost_crease_barrier' || this.spec.skill.id === 'wrapped_gift_wall');
    this.barrierMesh.visible = barrierActive;
    if (barrierActive) {
      this.barrierMesh.position.set(netX + fwd * 1.55, RINK_DIMENSIONS.iceY, 0);
    }

    const mirrorActive = this.skillActiveTimer > 0 && this.spec.skill.id === 'aurora_mirror';
    this.mirrorCloneMesh.visible = mirrorActive;
    if (mirrorActive) {
      this.mirrorCloneMesh.position.set(this.pos.x, RINK_DIMENSIONS.iceY + 0.85, -this.pos.z * 0.9);
    }

    // Active Tundra Belch blows puck away briefly
    if (this.spec.skill.id === 'tundra_belch' && this.skillActiveTimer > 0.8 && distToPuck < 6.5 && !puck.owner) {
      puck.vel.x = fwd * 18;
      puck.vel.z += (Math.random() - 0.5) * 5;
      puck.vel.y = 2.4;
    }

    // Check SWEPT puck trajectory against goalie core body + outstretched glove/pad dive reach!
    if (!puck.owner && this.stunTimer <= 0 && this.saveRecoveryTimer <= 0 && this.shotPassThroughTimer <= 0) {
      const ax = puckPrevFramePos ? puckPrevFramePos.x : puck.prevPos.x;
      const az = puckPrevFramePos ? puckPrevFramePos.z : puck.prevPos.z;
      const bx = puck.pos.x;
      const bz = puck.pos.z;

      // Evaluate goalie save RIGHT as the shot reaches/crosses the goalie's crease X-plane!
      // (Prevents rolling the outer dive zone 1.2m early on a shot headed straight at the goalie's chest!)
      const gxPlane = this.pos.x;
      const crossedGoalieX =
        fwd < 0
          ? ax <= gxPlane + 0.35 && bx >= gxPlane - 0.35 // Away goalie at +24.6, shot moving +X
          : ax >= gxPlane - 0.35 && bx <= gxPlane + 0.35; // Home goalie at -24.6, shot moving -X
      const puckHeadingIn = (bx - ax) * fwd < -0.005 || puck.vel.x * fwd < -0.5;

      if (puckHeadingIn && crossedGoalieX && puck.pos.y < RINK_DIMENSIONS.iceY + 1.24) {
        // Interpolate exact lateral Z where the shot crosses the goalie's X plane
        const dxSeg = bx - ax;
        const tX = Math.abs(dxSeg) > 1e-5 ? THREE.MathUtils.clamp((gxPlane - ax) / dxSeg, 0, 1) : 1;
        const crossZ = THREE.MathUtils.lerp(az, bz, tX);
        const lateralDist = Math.abs(crossZ - this.pos.z);

        // Two realistic goalie coverage zones (measured strictly laterally at the crease plane!):
        // 1) Core pads/body (0.52m): blocks ~90% of straight-on shots
        // 2) Outstretched glove / blocker / split-pad dive (up to 1.15m): flashes leather on corner shots!
        const coreRadius = 0.52 + Math.max(0, this.spec.widthScale - 0.9) * 0.16;
        const diveReach = (1.12 + this.spec.stats.speed * 0.025) * (puck.cometTimer > 0 ? 0.8 : 1.0);

        const mirrorHit =
          mirrorActive && Math.abs(crossZ - this.mirrorCloneMesh.position.z) < 0.62;

        const barrierX = netX + fwd * 1.55;
        const crossedBarrier =
          barrierActive &&
          ((ax - barrierX) * (bx - barrierX) <= 0 || Math.abs(bx - barrierX) < 0.38) &&
          Math.abs(crossZ) < 0.98 &&
          puck.pos.y < RINK_DIMENSIONS.iceY + 0.78;

        if (lateralDist < diveReach || mirrorHit || crossedBarrier) {
          const shotSpeed = Math.hypot(puck.vel.x, puck.vel.z);
          const inCore = lateralDist <= coreRadius;
          const stretchRatio = inCore
            ? 0
            : THREE.MathUtils.clamp((lateralDist - coreRadius) / Math.max(0.2, diveReach - coreRadius), 0, 1);

          const heightFactor = THREE.MathUtils.clamp((puck.pos.y - RINK_DIMENSIONS.iceY) / 1.15, 0, 1);
          const speedFactor = THREE.MathUtils.clamp((shotSpeed - 18) / 15, 0, 1);
          const diffAdjust = difficulty === 'rookie' ? 0.12 : difficulty === 'pro' ? 0.0 : -0.1;

          // Authentic hockey save rates:
          // - Core chest shot: ~88-92% saved
          // - Corner wrist shot: ~68-76% saved (goalie dives & flashes glove!)
          // - Top-corner full slap shot: ~48-55% saved / ~45-52% goal!
          // - Santa Comet Puck / Cracker Slap / One-Timer: ~65-75% goal!
          let beatChance: number;
          if (crossedBarrier) {
            beatChance = 0.05;
          } else if (mirrorHit) {
            beatChance = 0.12;
          } else if (inCore) {
            beatChance = THREE.MathUtils.clamp(
              0.05 +
                speedFactor * 0.14 +
                heightFactor * 0.08 +
                diffAdjust +
                (puck.cometTimer > 0 ? 0.4 : 0) +
                (puck.crackerBlast ? 0.3 : 0),
              0.04,
              0.68
            );
          } else {
            beatChance = THREE.MathUtils.clamp(
              0.12 +
                stretchRatio * 0.24 +
                speedFactor * 0.22 +
                heightFactor * 0.14 +
                diffAdjust +
                (puck.cometTimer > 0 ? 0.35 : 0) +
                (puck.crackerBlast ? 0.28 : 0),
              0.1,
              0.76
            );
          }

          if (Math.random() > beatChance) {
            saved = true;
            this.butterflyTimer = 0.56;
            this.saveRecoveryTimer = 0.42;

            // Visually lunge goalie laterally toward the saved puck!
            this.pos.z = THREE.MathUtils.clamp(
              THREE.MathUtils.lerp(this.pos.z, crossZ, 0.65),
              -0.82,
              0.82
            );

            // Rebound/clear cleanly out to the side corner away from the net
            const sideClear = crossZ >= 0 ? 1 : -1;
            puck.vel.x = fwd * (8.5 + Math.random() * 4.5);
            puck.vel.z = sideClear * (5.2 + Math.random() * 4.8);
            puck.vel.y = 1.05;
            puck.pos.set(this.pos.x + fwd * 0.85, RINK_DIMENSIONS.iceY + 0.12, this.pos.z + sideClear * 0.32);
            puck.prevPos.copy(puck.pos);
            puck.auroraCurveTimer = 0;
            puck.auroraCurveSide = null;

            if (puck.crackerBlast) {
              this.stunTimer = 1.35;
              puck.crackerBlast = false;
            }
          } else {
            // Shot BEAT the goalie! Lock out further rolls for this shot so it sails cleanly into the net.
            this.shotPassThroughTimer = 0.45;
            this.butterflyTimer = 0.6;
          }
        }
      }
    }

    // Sync world transform BEFORE stick collision solver so goalie stick stays strictly outside posts & players!
    this.syncRig();
    this.animate(delta, stickObstacles);
    return { saved, belchTriggered };
  }

  private animate(delta: number, stickObstacles?: readonly StickObstacle[]): void {
    const r = this.rig;
    const auraMat = r.auraMesh.material as THREE.MeshBasicMaterial;
    auraMat.opacity = this.skillActiveTimer > 0 ? 0.65 : 0;
    if (this.skillActiveTimer > 0) r.auraMesh.rotation.z += delta * 3.0;

    if (this.stunTimer > 0) {
      r.setAnimState('stun');
      r.updateAnimation(delta, false, null, stickObstacles, this.id);
      return;
    }

    if (this.butterflyTimer > 0) {
      r.modelRoot.position.y = THREE.MathUtils.lerp(r.modelRoot.position.y, -0.22, delta * 16);
      r.setAnimState('goalie_save');
      r.updateAnimation(delta, true, null, stickObstacles, this.id);
    } else {
      r.modelRoot.position.y = THREE.MathUtils.lerp(r.modelRoot.position.y, 0, delta * 10);
      r.setAnimState('goalie_idle');
      r.updateAnimation(delta, true, null, stickObstacles, this.id);
    }
  }

  private syncRig(): void {
    this.rig.root.position.copy(this.pos);
    this.rig.root.rotation.y = this.yaw;
  }
}
