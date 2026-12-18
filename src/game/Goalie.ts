import * as THREE from 'three';
import { RINK_DIMENSIONS } from '../config/settings';
import type { CharacterSpec, TeamSpec } from '../config/teams';
import { buildCharacterRig, type ArticulatedRig } from '../visuals/CharacterBuilder';
import { getGoalLineX, type StickObstacle } from './Physics';
import type { Puck } from './Puck';

function buildFrostCreaseWall(): THREE.Group {
  const g = new THREE.Group();
  const crystalMat = new THREE.MeshPhysicalMaterial({
    color: '#a8f4ff',
    emissive: '#42d4ff',
    emissiveIntensity: 0.95,
    roughness: 0.1,
    metalness: 0.1,
    transparent: true,
    opacity: 0.82,
    flatShading: true,
  });
  const innerMat = new THREE.MeshBasicMaterial({
    color: '#e0fbff',
    transparent: true,
    opacity: 0.55,
    depthWrite: false,
  });

  // Base glowing ice barrier slab
  const slab = new THREE.Mesh(new THREE.BoxGeometry(0.32, 0.72, 2.02), crystalMat);
  slab.position.y = 0.36;
  g.add(slab);

  // Jagged crystalline spires erupting along the wall
  const spireSpecs: [number, number, number, number][] = [
    [-0.82, 0.72, 0.19, -0.14],
    [-0.42, 0.94, 0.22, -0.06],
    [0, 1.06, 0.25, 0],
    [0.42, 0.94, 0.22, 0.06],
    [0.82, 0.72, 0.19, 0.14],
  ];
  for (const [z, h, r, tilt] of spireSpecs) {
    const spire = new THREE.Mesh(new THREE.ConeGeometry(r, h, 5), crystalMat);
    spire.position.set(0, h * 0.5, z);
    spire.rotation.x = tilt;
    g.add(spire);
  }

  // Glowing frost floor rune strip
  const baseGlow = new THREE.Mesh(new THREE.PlaneGeometry(0.95, 2.35), innerMat);
  baseGlow.rotation.x = -Math.PI / 2;
  baseGlow.position.y = 0.02;
  g.add(baseGlow);

  return g;
}

function buildWrappedGiftWall(): THREE.Group {
  const g = new THREE.Group();
  const ribbonMat = new THREE.MeshStandardMaterial({
    color: '#ffe066',
    emissive: '#ffba28',
    emissiveIntensity: 0.75,
    roughness: 0.3,
    metalness: 0.4,
  });

  const makeGift = (w: number, h: number, d: number, color: string, y: number, z: number, rotY: number) => {
    const sub = new THREE.Group();
    const box = new THREE.Mesh(
      new THREE.BoxGeometry(w, h, d),
      new THREE.MeshStandardMaterial({ color, roughness: 0.48 })
    );
    const r1 = new THREE.Mesh(new THREE.BoxGeometry(w + 0.04, h + 0.04, 0.12), ribbonMat);
    const r2 = new THREE.Mesh(new THREE.BoxGeometry(0.12, h + 0.04, d + 0.04), ribbonMat);
    const r3 = new THREE.Mesh(new THREE.BoxGeometry(w + 0.04, 0.12, d + 0.04), ribbonMat);
    // 3D festive bow loops on top
    for (const s of [-1, 1]) {
      const loop = new THREE.Mesh(new THREE.TorusGeometry(0.11, 0.032, 6, 12), ribbonMat);
      loop.position.set(0, h * 0.5 + 0.07, s * 0.09);
      loop.rotation.y = Math.PI / 2;
      loop.rotation.x = s * 0.35;
      sub.add(loop);
    }
    sub.add(box, r1, r2, r3);
    sub.position.set(0, y, z);
    sub.rotation.y = rotY;
    return sub;
  };

  g.add(
    makeGift(0.58, 0.74, 0.82, '#d62034', 0.37, -0.48, 0.08),
    makeGift(0.58, 0.7, 0.82, '#1c7c40', 0.35, 0.48, -0.07),
    makeGift(0.48, 0.48, 0.56, '#2668c4', 0.94, 0.02, 0.14)
  );
  return g;
}

function buildAuroraMirrorClone(): THREE.Group {
  const g = new THREE.Group();
  const holoMat = new THREE.MeshBasicMaterial({
    color: '#46f5c4',
    transparent: true,
    opacity: 0.56,
    depthWrite: false,
  });
  const brightMat = new THREE.MeshBasicMaterial({
    color: '#9effee',
    transparent: true,
    opacity: 0.78,
    depthWrite: false,
  });

  // Goalie silhouette: wide pads, armored torso, helmet, glove, blocker & holographic stick
  const torso = new THREE.Mesh(new THREE.BoxGeometry(0.56, 0.62, 0.38), holoMat);
  torso.position.y = 1.02;
  const head = new THREE.Mesh(new THREE.SphereGeometry(0.24, 12, 10), brightMat);
  head.position.y = 1.54;
  g.add(torso, head);

  for (const sz of [-0.2, 0.2]) {
    const pad = new THREE.Mesh(new THREE.BoxGeometry(0.24, 0.68, 0.22), holoMat);
    pad.position.set(0.06, 0.36, sz);
    g.add(pad);
  }

  const glove = new THREE.Mesh(new THREE.SphereGeometry(0.18, 8, 8), brightMat);
  glove.position.set(0.16, 1.05, -0.44);
  const blocker = new THREE.Mesh(new THREE.BoxGeometry(0.14, 0.32, 0.24), brightMat);
  blocker.position.set(0.18, 0.95, 0.42);
  const stick = new THREE.Mesh(new THREE.BoxGeometry(0.06, 1.15, 0.12), brightMat);
  stick.position.set(0.28, 0.55, 0.42);
  stick.rotation.z = -0.25;
  g.add(glove, blocker, stick);

  const ringGeo = new THREE.RingGeometry(0.52, 0.74, 24);
  ringGeo.rotateX(-Math.PI / 2);
  const baseRing = new THREE.Mesh(ringGeo, brightMat);
  baseRing.position.y = 0.03;
  baseRing.name = 'mirror_ring';
  g.add(baseRing);

  return g;
}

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
  private skillMaxDuration = 2.6;
  public saveRecoveryTimer = 0;
  public butterflyTimer = 0;
  public stunTimer = 0;
  public shotPassThroughTimer = 0;

  // Goalie skill visual meshes (crystalline ice barrier, aurora holo-goalie, stacked gift wall)
  private readonly barrierMesh: THREE.Group;
  private readonly mirrorCloneGroup: THREE.Group;
  private readonly mirrorRing: THREE.Object3D | null;
  private readonly stunStars: THREE.Group;

  constructor(side: 'home' | 'away', team: TeamSpec, spec: CharacterSpec) {
    this.id = `${side}_${spec.id}`;
    this.side = side;
    this.team = team;
    this.spec = spec;
    this.rig = buildCharacterRig(team, spec);
    this.group = new THREE.Group();
    this.group.add(this.rig.root);

    // Barrier prop (used by Frost Crease Wall & Wrapped Gift Wall)
    this.barrierMesh =
      spec.skill.id === 'wrapped_gift_wall' ? buildWrappedGiftWall() : buildFrostCreaseWall();
    this.barrierMesh.visible = false;
    this.group.add(this.barrierMesh);

    // Aurora mirror holographic goalie clone for Sámi goalie
    this.mirrorCloneGroup = buildAuroraMirrorClone();
    this.mirrorRing = this.mirrorCloneGroup.getObjectByName('mirror_ring') ?? null;
    this.mirrorCloneGroup.visible = false;
    this.group.add(this.mirrorCloneGroup);

    // Orbiting daze stars when stunned by Cracker Slap-Boom
    this.stunStars = new THREE.Group();
    const starGeo = new THREE.OctahedronGeometry(0.11, 0);
    const starMat = new THREE.MeshBasicMaterial({ color: '#ffe45c' });
    for (let i = 0; i < 3; i++) {
      const a = (i / 3) * Math.PI * 2;
      const st = new THREE.Mesh(starGeo, starMat);
      st.position.set(Math.cos(a) * 0.45, 0, Math.sin(a) * 0.45);
      this.stunStars.add(st);
    }
    this.stunStars.visible = false;
    this.group.add(this.stunStars);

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
    this.mirrorCloneGroup.visible = false;
    this.stunStars.visible = false;
    this.syncRig();
  }

  public activateSkill(): boolean {
    if (this.skillCooldown > 0 || this.stunTimer > 0) return false;
    this.skillCooldown = Math.max(15, this.spec.skill.cooldownSec + 5);
    this.skillMaxDuration = Math.min(3.2, this.spec.skill.durationSec);
    this.skillActiveTimer = this.skillMaxDuration;
    return true;
  }

  public update(
    delta: number,
    puck: Puck,
    decoyPos: THREE.Vector3 | null,
    difficulty: 'rookie' | 'pro' | 'legend' = 'pro',
    puckPrevFramePos?: THREE.Vector3,
    stickObstacles?: readonly StickObstacle[]
  ): { saved: boolean; belchTriggered: boolean; skillTriggered: boolean; crackerHit: boolean } {
    let saved = false;
    let belchTriggered = false;
    let skillTriggered = false;
    let crackerHit = false;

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

    // Signature goalie skill on big incoming shots actually heading toward the net
    const incomingSpeed = puck.vel.x * -fwd;
    const tToGoal = incomingSpeed > 0.5 ? Math.max(0, (puck.pos.x - netX) * fwd / incomingSpeed) : 99;
    const predZ = puck.pos.z + puck.vel.z * tToGoal;
    const skillChance = difficulty === 'legend' ? 0.62 : difficulty === 'pro' ? 0.44 : 0.24;
    if (
      !puck.owner &&
      incomingSpeed > 13.0 &&
      distToPuck < 14.5 &&
      distToPuck > 2.2 &&
      Math.abs(predZ) < 2.8 &&
      this.skillCooldown <= 0 &&
      this.stunTimer <= 0 &&
      Math.random() < skillChance * delta * 8
    ) {
      if (this.activateSkill()) {
        skillTriggered = true;
        if (this.spec.skill.id === 'tundra_belch') {
          belchTriggered = true;
        }
      }
    }

    // Track angle cleanly along the crease arc (hug the near post when puck goes behind the goal line!)
    if (this.stunTimer <= 0) {
      let targetX: number;
      let targetZ: number;
      if (dxToPuck * fwd < -0.1) {
        const postSign = dzToPuck >= 0 ? 1 : -1;
        targetX = netX + fwd * 0.48;
        targetZ = postSign * 0.78;
      } else {
        const angle = Math.atan2(dzToPuck, Math.max(2.0, dxToPuck * fwd));
        const clampedAngle = THREE.MathUtils.clamp(angle, -0.95, 0.95);
        const creaseDepth = distToPuck < 11 ? 1.08 : 0.82;
        targetX = netX + fwd * (0.42 + Math.cos(clampedAngle) * creaseDepth);
        targetZ = THREE.MathUtils.clamp(Math.sin(clampedAngle) * 0.86, -0.78, 0.78);
      }

      const diffSpeed = difficulty === 'legend' ? 1.15 : difficulty === 'pro' ? 0.92 : 0.7;
      const moveSpeed =
        (2.4 + this.spec.stats.speed * 0.28) * diffSpeed * (this.saveRecoveryTimer > 0 ? 0.52 : 1.0);
      const step = 1 - Math.exp(-delta * moveSpeed * 1.25);
      this.pos.x = THREE.MathUtils.lerp(this.pos.x, targetX, step);
      this.pos.z = THREE.MathUtils.lerp(this.pos.z, targetZ, step);

      this.yaw = Math.atan2(trackX - this.pos.x, trackZ - this.pos.z);
    }

    // Visuals for active goalie skills (with spring pop-up & shimmer!)
    const barrierActive =
      this.skillActiveTimer > 0 &&
      (this.spec.skill.id === 'frost_crease_barrier' || this.spec.skill.id === 'wrapped_gift_wall');
    this.barrierMesh.visible = barrierActive;
    if (barrierActive) {
      const age = this.skillMaxDuration - this.skillActiveTimer;
      const popIn = Math.min(1, age / 0.22);
      const fadeOut = Math.min(1, this.skillActiveTimer / 0.35);
      const scaleY = Math.sin(popIn * Math.PI * 0.5) * fadeOut;
      this.barrierMesh.position.set(netX + fwd * 1.55, RINK_DIMENSIONS.iceY, 0);
      this.barrierMesh.scale.set(1, Math.max(0.05, scaleY), 1);
    }

    const mirrorActive = this.skillActiveTimer > 0 && this.spec.skill.id === 'aurora_mirror';
    this.mirrorCloneGroup.visible = mirrorActive;
    if (mirrorActive) {
      const shimmer = 1 + Math.sin(performance.now() * 0.016) * 0.06;
      this.mirrorCloneGroup.position.set(this.pos.x, RINK_DIMENSIONS.iceY, -this.pos.z * 0.92);
      this.mirrorCloneGroup.rotation.y = fwd > 0 ? 0 : Math.PI;
      this.mirrorCloneGroup.scale.set(shimmer, 1.02, shimmer);
      if (this.mirrorRing) this.mirrorRing.rotation.z += delta * 5.0;
    }

    // Active Tundra Belch blows real puck away vigorously only when in front of the goal line
    const realDx = puck.pos.x - netX;
    const realDistToPuck = Math.hypot(realDx, puck.pos.z);
    if (
      this.spec.skill.id === 'tundra_belch' &&
      this.skillActiveTimer > 0.45 &&
      realDistToPuck < 7.2 &&
      realDx * fwd > 0.2 &&
      !puck.owner
    ) {
      puck.vel.x = fwd * 20;
      puck.vel.z += (Math.random() - 0.5) * 6;
      puck.vel.y = 2.6;
      puck.lastTouchSide = this.side;
    }

    // Check SWEPT puck trajectory against Frost/Gift barrier, core body, mirror clone & dive reach!
    if (!puck.owner && this.stunTimer <= 0 && this.shotPassThroughTimer <= 0) {
      const ax = puckPrevFramePos ? puckPrevFramePos.x : puck.prevPos.x;
      const ay = puckPrevFramePos ? puckPrevFramePos.y : puck.prevPos.y;
      const az = puckPrevFramePos ? puckPrevFramePos.z : puck.prevPos.z;
      const bx = puck.pos.x;
      const by = puck.pos.y;
      const bz = puck.pos.z;
      const puckHeadingIn = (bx - ax) * fwd < -0.005 || puck.vel.x * fwd < -0.5;
      const dxSeg = bx - ax;
      const cometActiveForPuck =
        puck.cometTimer > 0 && (!puck.cometSide || puck.lastTouchSide === puck.cometSide);

      // 1) Independent Frost Crease Barrier / Wrapped Gift Wall plane check at barrierX
      const barrierX = netX + fwd * 1.55;
      const tB = Math.abs(dxSeg) > 1e-5 ? THREE.MathUtils.clamp((barrierX - ax) / dxSeg, 0, 1) : 1;
      const barrierCrossY = THREE.MathUtils.lerp(ay, by, tB);
      const barrierCrossZ = THREE.MathUtils.lerp(az, bz, tB);
      const crossedBarrier =
        barrierActive &&
        puckHeadingIn &&
        ((ax - barrierX) * (bx - barrierX) <= 0 || Math.abs(bx - barrierX) < 0.32) &&
        Math.abs(barrierCrossZ) < 1.02 &&
        barrierCrossY < RINK_DIMENSIONS.iceY + 0.92;

      if (crossedBarrier && Math.random() > 0.05) {
        saved = true;
        const shotSpeed = Math.hypot(puck.vel.x, puck.vel.z);
        const sideClear = barrierCrossZ >= 0 ? 1 : -1;
        const reboundScale = THREE.MathUtils.clamp(shotSpeed / 22, 0.55, 1.2);
        puck.vel.x = fwd * (6.8 + Math.random() * 3.8) * reboundScale;
        puck.vel.z = sideClear * (4.4 + Math.random() * 4.2) * reboundScale;
        puck.vel.y = 0.85;
        puck.pos.set(barrierX + fwd * 0.28, RINK_DIMENSIONS.iceY + 0.12, barrierCrossZ);
        puck.prevPos.copy(puck.pos);
        puck.pickupCooldown = 0.2;
        puck.lastTouchSide = this.side;
        puck.auroraCurveTimer = 0;
        puck.auroraCurveSide = null;
        if (puck.crackerBlast) {
          this.stunTimer = 1.1;
          puck.crackerBlast = false;
          crackerHit = true;
        }
      } else {
        const gxPlane = this.pos.x;
        const crossedGoalieX =
          fwd < 0
            ? ax <= gxPlane + 0.35 && bx >= gxPlane - 0.35
            : ax >= gxPlane - 0.35 && bx <= gxPlane + 0.35;

        const tX = Math.abs(dxSeg) > 1e-5 ? THREE.MathUtils.clamp((gxPlane - ax) / dxSeg, 0, 1) : 1;
        const crossY = THREE.MathUtils.lerp(ay, by, tX);
        const crossZ = THREE.MathUtils.lerp(az, bz, tX);

        if (puckHeadingIn && crossedGoalieX && crossY < RINK_DIMENSIONS.iceY + 1.24) {
          const lateralDist = Math.abs(crossZ - this.pos.z);

          const coreRadius = 0.52 + Math.max(0, this.spec.widthScale - 0.9) * 0.22;
          const diveReach = (1.12 + this.spec.stats.speed * 0.025) * (cometActiveForPuck ? 0.8 : 1.0);

          const mirrorHit =
            mirrorActive && Math.abs(crossZ - this.mirrorCloneGroup.position.z) < 0.65;

          if (lateralDist < diveReach || mirrorHit) {
            const shotSpeed = Math.hypot(puck.vel.x, puck.vel.z);
            const inCore = lateralDist <= coreRadius;
            const stretchRatio = inCore
              ? 0
              : THREE.MathUtils.clamp((lateralDist - coreRadius) / Math.max(0.2, diveReach - coreRadius), 0, 1);

            const heightFactor = THREE.MathUtils.clamp((crossY - RINK_DIMENSIONS.iceY) / 1.15, 0, 1);
            const speedFactor = THREE.MathUtils.clamp((shotSpeed - 18) / 15, 0, 1);
            const diffAdjust = difficulty === 'rookie' ? 0.12 : difficulty === 'pro' ? 0.0 : -0.1;

            let beatChance: number;
            if (mirrorHit && !inCore && lateralDist >= diveReach) {
              beatChance = 0.12;
            } else if (inCore) {
              beatChance = THREE.MathUtils.clamp(
                0.05 +
                  speedFactor * 0.14 +
                  heightFactor * 0.08 +
                  diffAdjust +
                  (cometActiveForPuck ? 0.4 : 0) +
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
                  (cometActiveForPuck ? 0.35 : 0) +
                  (puck.crackerBlast ? 0.28 : 0),
                0.1,
                0.76
              );
            }

            if (Math.random() > beatChance) {
              saved = true;
              this.butterflyTimer = 0.56;
              this.saveRecoveryTimer = 0.42;

              const savedByMirrorOnly = mirrorHit && lateralDist >= diveReach;
              if (!savedByMirrorOnly) {
                this.pos.z = THREE.MathUtils.clamp(
                  THREE.MathUtils.lerp(this.pos.z, crossZ, 0.65),
                  -0.82,
                  0.82
                );
              }

              const sideClear = crossZ >= 0 ? 1 : -1;
              const reboundScale = THREE.MathUtils.clamp(shotSpeed / 22, 0.55, 1.2);
              puck.vel.x = fwd * (6.2 + Math.random() * 3.8) * reboundScale;
              puck.vel.z = sideClear * (4.2 + Math.random() * 4.2) * reboundScale;
              puck.vel.y = 0.85;
              const reboundZ = savedByMirrorOnly ? crossZ + sideClear * 0.2 : this.pos.z + sideClear * 0.32;
              puck.pos.set(this.pos.x + fwd * 0.85, RINK_DIMENSIONS.iceY + 0.12, reboundZ);
              puck.prevPos.copy(puck.pos);
              puck.pickupCooldown = 0.2;
              puck.lastTouchSide = this.side;
              puck.auroraCurveTimer = 0;
              puck.auroraCurveSide = null;

              if (puck.crackerBlast) {
                this.stunTimer = 1.65;
                puck.crackerBlast = false;
                crackerHit = true;
              }
            } else {
              this.shotPassThroughTimer = 0.18;
              this.butterflyTimer = 0.6;
            }
          }
        }
      }
    }

    this.syncRig();
    this.animate(delta, stickObstacles);
    return { saved, belchTriggered, skillTriggered, crackerHit };
  }

  private animate(delta: number, stickObstacles?: readonly StickObstacle[]): void {
    const r = this.rig;
    const auraMat = r.auraMesh.material as THREE.MeshBasicMaterial;
    auraMat.opacity = this.skillActiveTimer > 0 ? 0.72 : 0;
    r.auraMesh.visible = auraMat.opacity > 0.005;
    if (this.skillActiveTimer > 0) r.auraMesh.rotation.z += delta * 3.8;

    this.stunStars.visible = this.stunTimer > 0;
    if (this.stunTimer > 0) {
      this.stunStars.position.set(this.pos.x, RINK_DIMENSIONS.iceY + 2.08 * this.spec.heightScale, this.pos.z);
      this.stunStars.rotation.y += delta * 6.5;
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

  public getReplayExtras(): {
    barrierVisible: boolean;
    barrierScaleY: number;
    mirrorVisible: boolean;
    stunVisible: boolean;
  } {
    return {
      barrierVisible: this.barrierMesh.visible,
      barrierScaleY: this.barrierMesh.scale.y,
      mirrorVisible: this.mirrorCloneGroup.visible,
      stunVisible: this.stunStars.visible,
    };
  }

  public applyReplayPose(
    x: number,
    y: number,
    z: number,
    yaw: number,
    modelY: number,
    anim: 'goalie_idle' | 'goalie_save' | 'stun',
    auraOpacity: number,
    barrierVisible: boolean,
    barrierScaleY: number,
    mirrorVisible: boolean,
    stunVisible: boolean,
    animDelta: number,
    stickObstacles?: readonly StickObstacle[]
  ): void {
    this.rig.root.position.set(x, y, z);
    this.rig.root.rotation.y = yaw;
    this.rig.modelRoot.position.y = modelY;
    const auraMat = this.rig.auraMesh.material as THREE.MeshBasicMaterial;
    auraMat.opacity = auraOpacity;
    if (auraOpacity > 0.05 && animDelta > 0) {
      this.rig.auraMesh.rotation.z += animDelta * 3.8;
    }

    this.barrierMesh.visible = barrierVisible;
    if (barrierVisible) {
      this.barrierMesh.position.set(
        this.defendedNetX + this.forwardDirX * 1.55,
        RINK_DIMENSIONS.iceY,
        0
      );
      this.barrierMesh.scale.set(1, Math.max(0.05, barrierScaleY), 1);
    }

    this.mirrorCloneGroup.visible = mirrorVisible;
    if (mirrorVisible) {
      this.mirrorCloneGroup.position.set(x, RINK_DIMENSIONS.iceY, -z * 0.92);
      this.mirrorCloneGroup.rotation.y = this.forwardDirX > 0 ? 0 : Math.PI;
      if (this.mirrorRing && animDelta > 0) this.mirrorRing.rotation.z += animDelta * 5.0;
    }

    this.stunStars.visible = stunVisible;
    if (stunVisible) {
      this.stunStars.position.set(x, RINK_DIMENSIONS.iceY + 2.08 * this.spec.heightScale, z);
      this.stunStars.rotation.y += animDelta * 6.5;
    }
    this.rig.setAnimState(anim);
    this.rig.updateAnimation(animDelta, anim !== 'stun', null, stickObstacles, this.id);
  }

  public restoreLivePose(stickObstacles?: readonly StickObstacle[]): void {
    this.syncRig();
    const barrierActive =
      this.skillActiveTimer > 0 &&
      (this.spec.skill.id === 'frost_crease_barrier' || this.spec.skill.id === 'wrapped_gift_wall');
    const mirrorActive = this.skillActiveTimer > 0 && this.spec.skill.id === 'aurora_mirror';
    this.barrierMesh.visible = barrierActive;
    this.mirrorCloneGroup.visible = mirrorActive;
    this.stunStars.visible = this.stunTimer > 0;
    this.rig.modelRoot.position.y = this.butterflyTimer > 0 ? -0.22 : 0;
    this.rig.updateAnimation(0, this.stunTimer <= 0, null, stickObstacles, this.id);
  }
}
