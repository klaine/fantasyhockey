import * as THREE from 'three';
import { MATCH_CONFIG, RINK_DIMENSIONS } from '../config/settings';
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

  // Athletic skating momentum, delayed tracking & dynamic stance state
  private velX = 0;
  private velZ = 0;
  private trackPosX = 0;
  private trackPosZ = 0;
  private idlePhase = 0;
  private threatBlend = 0;
  private postSealBlend = 0;
  private diveLeanZ = 0;
  private recoilTilt = 0;
  private iceSprayCooldown = 0;

  public skillCooldown = 0;
  public skillActiveTimer = 0;
  private skillMaxDuration = 2.6;
  public saveRecoveryTimer = 0;
  public butterflyTimer = 0;
  public stunTimer = 0;
  public shotPassThroughTimer = 0;
  private readonly missDuration = 0.72;
  public missTimer = 0;
  private missSideSign = 1;
  private missHigh = false;
  private missGlove = true;

  // Puck catch / hold / freeze-for-faceoff state
  public holdingPuck = false;
  public holdTimer = 0;
  public holdDecisionTime = 1.05;
  public catchCooldown = 0;
  private holdCoverPose = false;

  // Goalie skill visual meshes (crystalline ice barrier, aurora holo-goalie, stacked gift wall)
  private readonly barrierMesh: THREE.Group;
  private readonly mirrorCloneGroup: THREE.Group;
  private readonly mirrorRing: THREE.Object3D | null;
  private readonly holdRing: THREE.Mesh;
  private readonly holdRingMat: THREE.MeshBasicMaterial;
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

    // Subtle pulsing crease ring shown when goalie catches & controls the puck
    const holdRingGeo = new THREE.RingGeometry(0.66, 0.88, 28);
    holdRingGeo.rotateX(-Math.PI / 2);
    this.holdRingMat = new THREE.MeshBasicMaterial({
      color: '#6ef7c8',
      transparent: true,
      opacity: 0.9,
      depthWrite: false,
    });
    this.holdRing = new THREE.Mesh(holdRingGeo, this.holdRingMat);
    this.holdRing.position.y = RINK_DIMENSIONS.iceY + 0.03;
    this.holdRing.renderOrder = 4;
    this.holdRing.visible = false;
    this.group.add(this.holdRing);

    this.resetToCrease();
  }

  /** Home defends WEST net (-26m), Away defends EAST net (+26m) */
  public get defendedNetX(): number {
    return this.side === 'home' ? -getGoalLineX() : getGoalLineX();
  }

  public get forwardDirX(): number {
    return this.side === 'home' ? 1 : -1;
  }

  public getBladeWorldPosition(out: THREE.Vector3): THREE.Vector3 {
    const fwdX = Math.sin(this.yaw);
    const fwdZ = Math.cos(this.yaw);
    const puckY = this.holdCoverPose ? RINK_DIMENSIONS.iceY + 0.06 : RINK_DIMENSIONS.iceY + 0.44;
    const reach = this.holdCoverPose ? 0.36 : 0.46;
    return out.set(this.pos.x + fwdX * reach, puckY, this.pos.z + fwdZ * reach);
  }

  public releaseHeldPuck(cooldownSec = 0.75): void {
    this.holdingPuck = false;
    this.holdTimer = 0;
    this.holdCoverPose = false;
    this.catchCooldown = cooldownSec;
    this.holdRing.visible = false;
  }

  public startCoverFreeze(): void {
    this.holdCoverPose = true;
    this.butterflyTimer = Math.max(this.butterflyTimer, 0.55);
  }

  public resetToCrease(): void {
    const gx = this.defendedNetX + this.forwardDirX * 1.05;
    this.pos.set(gx, RINK_DIMENSIONS.iceY, 0);
    this.yaw = this.side === 'home' ? Math.PI / 2 : -Math.PI / 2;
    this.velX = 0;
    this.velZ = 0;
    this.trackPosX = 0;
    this.trackPosZ = 0;
    this.threatBlend = 0;
    this.postSealBlend = 0;
    this.diveLeanZ = 0;
    this.recoilTilt = 0;
    this.iceSprayCooldown = 0;
    this.saveRecoveryTimer = 0;
    this.butterflyTimer = 0;
    this.stunTimer = 0;
    this.missTimer = 0;
    this.missSideSign = 1;
    this.missHigh = false;
    this.missGlove = true;
    this.skillActiveTimer = 0;
    this.holdingPuck = false;
    this.holdTimer = 0;
    this.holdDecisionTime = 1.05;
    this.catchCooldown = 0;
    this.holdCoverPose = false;
    this.rig.setGoalieMissPose(-1, 1, false, true);
    this.rig.modelRoot.position.y = 0;
    this.rig.modelRoot.rotation.set(0, 0, 0);
    this.barrierMesh.visible = false;
    this.mirrorCloneGroup.visible = false;
    this.stunStars.visible = false;
    this.holdRing.visible = false;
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
  ): {
    saved: boolean;
    caught: boolean;
    belchTriggered: boolean;
    skillTriggered: boolean;
    crackerHit: boolean;
    iceSpray: boolean;
  } {
    let saved = false;
    let caught = false;
    let belchTriggered = false;
    let skillTriggered = false;
    let crackerHit = false;
    let iceSpray = false;

    if (this.skillCooldown > 0) this.skillCooldown = Math.max(0, this.skillCooldown - delta);
    if (this.skillActiveTimer > 0) this.skillActiveTimer = Math.max(0, this.skillActiveTimer - delta);
    if (this.saveRecoveryTimer > 0) this.saveRecoveryTimer = Math.max(0, this.saveRecoveryTimer - delta);
    if (this.butterflyTimer > 0) this.butterflyTimer = Math.max(0, this.butterflyTimer - delta);
    if (this.stunTimer > 0) this.stunTimer = Math.max(0, this.stunTimer - delta);
    if (this.missTimer > 0) this.missTimer = Math.max(0, this.missTimer - delta);
    if (this.shotPassThroughTimer > 0) this.shotPassThroughTimer = Math.max(0, this.shotPassThroughTimer - delta);
    if (this.iceSprayCooldown > 0) this.iceSprayCooldown = Math.max(0, this.iceSprayCooldown - delta);
    if (this.catchCooldown > 0) this.catchCooldown = Math.max(0, this.catchCooldown - delta);
    this.idlePhase += delta * 2.8;

    // If goalie has caught/covered the puck, hold position calmly in crease and pulse ring
    if (this.holdingPuck && puck.owner?.id === this.id) {
      this.holdTimer += delta;
      const settle = Math.exp(-delta * 10);
      this.velX *= settle;
      this.velZ *= settle;
      this.holdRing.visible = true;
      this.holdRing.position.set(this.pos.x, RINK_DIMENSIONS.iceY + 0.03, this.pos.z);
      const urgency = THREE.MathUtils.clamp(this.holdTimer / 2.6, 0, 1);
      this.holdRingMat.color.set(urgency > 0.65 ? '#ffae42' : '#6ef7c8');
      this.holdRingMat.opacity = 0.65 + Math.sin(this.idlePhase * (urgency > 0.65 ? 5.5 : 2.6)) * 0.25;
      this.syncRig();
      this.animate(delta, stickObstacles);
      return { saved, caught, belchTriggered, skillTriggered, crackerHit, iceSpray };
    } else if (this.holdingPuck) {
      this.releaseHeldPuck(0.4);
    }
    this.holdRing.visible = false;

    // Choose raw target (Nordic Birch-Split decoy can briefly fool goalie!)
    const rawTrackX = decoyPos && Math.abs(decoyPos.x - this.defendedNetX) < 20 ? decoyPos.x : puck.pos.x;
    const rawTrackZ = decoyPos && Math.abs(decoyPos.x - this.defendedNetX) < 20 ? decoyPos.z : puck.pos.z;

    // Human reaction-lagged tracking target so rapid cross-crease passes create genuine movement!
    const reactRate = difficulty === 'legend' ? 14.0 : difficulty === 'pro' ? 9.5 : 6.4;
    const reactAlpha = 1 - Math.exp(-delta * reactRate);
    this.trackPosX = THREE.MathUtils.lerp(this.trackPosX, rawTrackX, reactAlpha);
    this.trackPosZ = THREE.MathUtils.lerp(this.trackPosZ, rawTrackZ, reactAlpha);

    const netX = this.defendedNetX;
    const fwd = this.forwardDirX;
    const dxToPuck = this.trackPosX - netX;
    const dzToPuck = this.trackPosZ;
    const distToPuck = Math.hypot(dxToPuck, dzToPuck);
    const rawDistToNet = Math.hypot(rawTrackX - netX, rawTrackZ);

    // Smooth threat readiness crouch blend (stands slightly taller when puck is at the far end)
    const desiredThreat = 1 - THREE.MathUtils.smoothstep(rawDistToNet, 10.0, 26.0);
    this.threatBlend = THREE.MathUtils.lerp(this.threatBlend, desiredThreat, 1 - Math.exp(-delta * 5.0));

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

    // Track angle cleanly along the crease arc with real T-push velocity, edge-work inertia & smooth post seal (RVH)
    if (this.stunTimer <= 0) {
      const puckBehind = dxToPuck * fwd < 0.25;
      const desiredSeal = puckBehind ? 1.0 : 0.0;
      this.postSealBlend = THREE.MathUtils.lerp(
        this.postSealBlend,
        desiredSeal,
        1 - Math.exp(-delta * 8.5)
      );

      // Smooth telescoping crease depth curve:
      // - Deep (~0.58m) when puck is far away (> 22m)
      // - Telescopes out (~1.26m) to challenge shooters in the high/mid slot (9–15m)
      // - Tucks back (~0.76m) on net-front scrambles (< 4.5m) to cover backdoor/wrap-arounds
      const farBlend = 1 - THREE.MathUtils.smoothstep(distToPuck, 13.0, 26.0);
      const jamTuck = 1 - THREE.MathUtils.smoothstep(distToPuck, 2.8, 6.8);
      const slotDepth = THREE.MathUtils.lerp(0.58, 1.26, farBlend);
      const creaseDepth = THREE.MathUtils.lerp(slotDepth, 0.76, jamTuck * 0.85);

      const angle = Math.atan2(dzToPuck, Math.max(2.0, dxToPuck * fwd));
      const clampedAngle = THREE.MathUtils.clamp(angle, -0.95, 0.95);
      const arcTargetX = netX + fwd * (0.42 + Math.cos(clampedAngle) * creaseDepth);
      const arcTargetZ = THREE.MathUtils.clamp(Math.sin(clampedAngle) * 0.86, -0.82, 0.82);

      const postSign = dzToPuck >= 0 ? 1 : -1;
      const sealTargetX = netX + fwd * 0.44;
      const sealTargetZ = postSign * 0.80;

      const targetX = THREE.MathUtils.lerp(arcTargetX, sealTargetX, this.postSealBlend);
      const targetZ = THREE.MathUtils.lerp(arcTargetZ, sealTargetZ, this.postSealBlend);

      const errX = targetX - this.pos.x;
      const errZ = targetZ - this.pos.z;
      const distErr = Math.hypot(errX, errZ);

      const diffSpeed = difficulty === 'legend' ? 1.15 : difficulty === 'pro' ? 0.92 : 0.72;
      const recoveryMult =
        this.saveRecoveryTimer > 0 ? 0.48 : this.butterflyTimer > 0 ? 0.62 : 1.0;
      const maxPushSpeed = (3.4 + this.spec.stats.speed * 0.34) * diffSpeed * recoveryMult;

      // Critically-damped edge-work controller with slight natural glide overshoot on hard cross-crease pushes
      const accel = (22.0 + this.spec.stats.speed * 1.4) * diffSpeed * recoveryMult;
      const desiredVx = THREE.MathUtils.clamp(errX * 6.8, -maxPushSpeed, maxPushSpeed);
      const desiredVz = THREE.MathUtils.clamp(errZ * 7.6, -maxPushSpeed, maxPushSpeed);

      // Detect hard T-push / sharp lateral reversal -> spray ice shavings!
      const reversingLat = this.velZ * errZ < -0.6 && Math.abs(this.velZ) > 1.2;
      const hardPush = Math.abs(errZ) > 0.42 && Math.abs(this.velZ) < maxPushSpeed * 0.65;
      if ((reversingLat || hardPush) && this.iceSprayCooldown <= 0) {
        iceSpray = true;
        this.iceSprayCooldown = reversingLat ? 0.14 : 0.24;
      }

      const steerAlpha = 1 - Math.exp(-delta * (reversingLat ? 12.5 : 8.5));
      this.velX = THREE.MathUtils.lerp(
        this.velX,
        THREE.MathUtils.clamp(desiredVx, this.velX - accel * delta, this.velX + accel * delta),
        steerAlpha
      );
      this.velZ = THREE.MathUtils.lerp(
        this.velZ,
        THREE.MathUtils.clamp(desiredVz, this.velZ - accel * delta, this.velZ + accel * delta),
        steerAlpha
      );

      // Mild extra damping when nearly square on angle so idle stance stays composed
      if (distErr < 0.08) {
        const settle = Math.exp(-delta * 10);
        this.velX *= settle;
        this.velZ *= settle;
      }

      this.pos.x += this.velX * delta;
      this.pos.z += this.velZ * delta;

      // Keep goalie securely inside the crease envelope (never behind goal line or outside posts)
      const minX = fwd > 0 ? netX + 0.36 : netX - 1.78;
      const maxX = fwd > 0 ? netX + 1.78 : netX - 0.36;
      if (this.pos.x < minX) {
        this.pos.x = minX;
        if (this.velX < 0) this.velX = 0;
      } else if (this.pos.x > maxX) {
        this.pos.x = maxX;
        if (this.velX > 0) this.velX = 0;
      }
      if (this.pos.z < -0.92) {
        this.pos.z = -0.92;
        if (this.velZ < 0) this.velZ *= -0.15;
      } else if (this.pos.z > 0.92) {
        this.pos.z = 0.92;
        if (this.velZ > 0) this.velZ *= -0.15;
      }

      // Smooth angular tracking (slightly turned inward along the goal line during RVH post seal)
      const aimX = THREE.MathUtils.lerp(this.trackPosX, this.pos.x + fwd * 0.65, this.postSealBlend * 0.35);
      const aimZ = THREE.MathUtils.lerp(this.trackPosZ, this.pos.z - Math.sign(dzToPuck || 1) * 1.4, this.postSealBlend * 0.28);
      const desiredYaw = Math.atan2(aimX - this.pos.x, aimZ - this.pos.z);
      let yawDiff = desiredYaw - this.yaw;
      while (yawDiff > Math.PI) yawDiff -= Math.PI * 2;
      while (yawDiff < -Math.PI) yawDiff += Math.PI * 2;
      const yawRate = difficulty === 'legend' ? 14.0 : difficulty === 'pro' ? 10.5 : 8.0;
      this.yaw += yawDiff * (1 - Math.exp(-delta * yawRate));
    } else {
      // Stunned: gently glide to a stop on ice
      const stunDamp = Math.exp(-delta * 4.5);
      this.velX *= stunDamp;
      this.velZ *= stunDamp;
      this.pos.x += this.velX * delta;
      this.pos.z += this.velZ * delta;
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

    // Smother / scoop slow loose pucks sitting right inside the crease mouth!
    if (
      !puck.owner &&
      this.stunTimer <= 0 &&
      this.catchCooldown <= 0 &&
      puck.pickupCooldown <= 0 &&
      realDx * fwd > -0.05 &&
      realDistToPuck < 1.25
    ) {
      const looseSpeed = Math.hypot(puck.vel.x, puck.vel.z);
      const distToGoalie = Math.hypot(puck.pos.x - this.pos.x, puck.pos.z - this.pos.z);
      if (distToGoalie < 0.96 && looseSpeed < 5.2 && puck.pos.y < RINK_DIMENSIONS.iceY + 0.85) {
        saved = true;
        caught = true;
        this.holdingPuck = true;
        this.holdTimer = 0;
        this.holdCoverPose = false;
        this.holdDecisionTime = 0.72 + Math.random() * 0.55;
        this.butterflyTimer = 0.45;
        puck.owner = this;
        puck.vel.set(0, 0, 0);
        puck.lastTouchSide = this.side;
        puck.passTargetId = null;
        puck.passSourceId = null;
        puck.auroraCurveTimer = 0;
        puck.auroraCurveSide = null;
        this.syncRig();
        this.animate(delta, stickObstacles);
        return { saved, caught, belchTriggered, skillTriggered, crackerHit, iceSpray };
      }
    }

    // Check SWEPT puck trajectory against Frost/Gift barrier, solid torso core, mirror clone & dive reach!
    if (!puck.owner && this.shotPassThroughTimer <= 0) {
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
        this.stunTimer <= 0 &&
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

          // Solid physical torso half-width matching the rendered KayKit body mesh (±0.402 * 0.78 * widthScale)
          // plus slight puck overlap margin so shots NEVER ghost straight through the goalie's mid-body torso.
          const bodyRadius = 0.314 * this.spec.widthScale + MATCH_CONFIG.puckRadius * 0.42;
          const coreRadius = 0.52 + Math.max(0, this.spec.widthScale - 0.9) * 0.22;
          const isStunned = this.stunTimer > 0;
          const diveReach = isStunned
            ? bodyRadius
            : (1.12 + this.spec.stats.speed * 0.025) * (cometActiveForPuck ? 0.8 : 1.0);

          const mirrorHit =
            !isStunned && mirrorActive && Math.abs(crossZ - this.mirrorCloneGroup.position.z) < 0.65;

          const inBody = lateralDist <= bodyRadius;

          if (inBody || lateralDist < diveReach || mirrorHit) {
            const shotSpeed = Math.hypot(puck.vel.x, puck.vel.z);
            const inCore = lateralDist <= coreRadius;
            const stretchRatio = inCore
              ? 0
              : THREE.MathUtils.clamp((lateralDist - coreRadius) / Math.max(0.2, diveReach - coreRadius), 0, 1);

            const heightFactor = THREE.MathUtils.clamp((crossY - RINK_DIMENSIONS.iceY) / 1.15, 0, 1);
            const speedFactor = THREE.MathUtils.clamp((shotSpeed - 18) / 15, 0, 1);
            const diffAdjust = difficulty === 'rookie' ? 0.12 : difficulty === 'pro' ? 0.0 : -0.1;

            let beatChance: number;
            if (inBody) {
              // The rendered torso/body is always physically solid (even when stunned or on Comet/Cracker shots).
              beatChance = 0;
            } else if (mirrorHit && !inCore && lateralDist >= diveReach) {
              beatChance = 0.12;
            } else if (inCore) {
              // Outer pad/blocker/glove edge around the torso (open corners beat the goalie cleanly around the body)
              const bodyEdgeRatio = THREE.MathUtils.clamp(
                (lateralDist - bodyRadius) / Math.max(0.1, coreRadius - bodyRadius),
                0,
                1
              );
              beatChance = THREE.MathUtils.clamp(
                0.08 +
                  bodyEdgeRatio * 0.18 +
                  speedFactor * 0.18 +
                  heightFactor * 0.1 +
                  diffAdjust +
                  (cometActiveForPuck ? 0.42 : 0) +
                  (puck.crackerBlast ? 0.32 : 0),
                0.06,
                0.76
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

            if (inBody || Math.random() > beatChance) {
              saved = true;
              const savedByMirrorOnly = mirrorHit && !inBody && lateralDist >= diveReach;

              if (isStunned) {
                // Deadened body deflection off a stunned goalie: never ghosts through the chest, drops a juicy crease rebound
                const sideClear = crossZ >= this.pos.z ? 1 : -1;
                const reboundScale = THREE.MathUtils.clamp(shotSpeed / 24, 0.55, 1.15);
                puck.vel.x = fwd * (3.6 + Math.random() * 2.1) * reboundScale;
                puck.vel.z = sideClear * (2.6 + Math.random() * 2.4) * reboundScale;
                puck.vel.y = 0.55;
                puck.pos.set(
                  this.pos.x + fwd * Math.max(0.56, bodyRadius + 0.14),
                  Math.max(RINK_DIMENSIONS.iceY + 0.1, crossY),
                  crossZ + sideClear * 0.1
                );
                puck.prevPos.copy(puck.pos);
                puck.pickupCooldown = 0.14;
                puck.lastTouchSide = this.side;
                puck.auroraCurveTimer = 0;
                puck.auroraCurveSide = null;
                this.recoilTilt = -THREE.MathUtils.clamp(shotSpeed / 30, 0.14, 0.34);
                if (puck.crackerBlast) {
                  this.stunTimer = Math.max(this.stunTimer, 1.65);
                  puck.crackerBlast = false;
                  crackerHit = true;
                }
              } else {
                this.missTimer = 0;
                this.butterflyTimer = 0.56;
                this.saveRecoveryTimer = 0.42;

                if (!savedByMirrorOnly) {
                  // Smooth physical lunge velocity impulse & side lean instead of a single-frame teleport!
                  const lungeDiff = THREE.MathUtils.clamp(crossZ - this.pos.z, -0.95, 0.95);
                  this.velZ = THREE.MathUtils.clamp(lungeDiff * 8.2, -5.8, 5.8);
                  this.diveLeanZ = THREE.MathUtils.clamp(-lungeDiff * 0.36 * fwd, -0.28, 0.28);
                  iceSpray = true;
                }
                this.recoilTilt = -THREE.MathUtils.clamp(shotSpeed / 36, 0.08, 0.28);

                // Authentic hockey glove-catch / smother chance on non-explosive core & medium shots!
                const canCatch =
                  !savedByMirrorOnly &&
                  !puck.crackerBlast &&
                  !cometActiveForPuck &&
                  this.catchCooldown <= 0 &&
                  (inCore || shotSpeed < 24);
                const catchChance = canCatch
                  ? inBody
                    ? shotSpeed < 19
                      ? 0.62
                      : 0.46
                    : inCore
                      ? shotSpeed < 19
                        ? 0.54
                        : 0.38
                      : 0.32
                  : 0;

                if (canCatch && Math.random() < catchChance) {
                  caught = true;
                  this.holdingPuck = true;
                  this.holdTimer = 0;
                  this.holdCoverPose = crossY < RINK_DIMENSIONS.iceY + 0.38;
                  this.holdDecisionTime = 0.72 + Math.random() * 0.58;
                  puck.owner = this;
                  puck.vel.set(0, 0, 0);
                  puck.lastTouchSide = this.side;
                  puck.passTargetId = null;
                  puck.passSourceId = null;
                  puck.auroraCurveTimer = 0;
                  puck.auroraCurveSide = null;
                } else {
                  const sideClear = crossZ >= this.pos.z ? 1 : -1;
                  const maxReboundScale = cometActiveForPuck ? 1.45 : 1.2;
                  const reboundScale = THREE.MathUtils.clamp(shotSpeed / 22, 0.55, maxReboundScale);
                  puck.vel.x = fwd * (6.2 + Math.random() * 3.8) * reboundScale;
                  puck.vel.z = sideClear * (4.2 + Math.random() * 4.2) * reboundScale;
                  puck.vel.y = 0.85;
                  const reboundX = inBody
                    ? this.pos.x + fwd * Math.max(0.58, bodyRadius + 0.16)
                    : this.pos.x + fwd * 0.85;
                  const reboundZ = savedByMirrorOnly ? crossZ + sideClear * 0.2 : crossZ + sideClear * 0.18;
                  puck.pos.set(reboundX, RINK_DIMENSIONS.iceY + 0.12, reboundZ);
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
                }
              }
            } else {
              // Goalie beaten cleanly outside the solid torso: trigger directional arm/glove/stick whiff animation
              // instead of playing Block_Hit and letting the puck visually pass through a blocking glove!
              const shotLocalX = (crossZ - this.pos.z) * -Math.sin(this.yaw);
              this.missSideSign = shotLocalX >= 0 ? 1 : -1;
              this.missGlove = this.spec.handedness === 'R' ? this.missSideSign < 0 : this.missSideSign > 0;
              this.missHigh = crossY - RINK_DIMENSIONS.iceY >= 0.56;
              this.missTimer = this.missDuration;
              this.butterflyTimer = 0;
              this.saveRecoveryTimer = 0.38;
              const leanAway = THREE.MathUtils.clamp(-(crossZ - this.pos.z) * 0.24 * fwd, -0.24, 0.24);
              this.diveLeanZ = leanAway;
              this.recoilTilt = this.missHigh ? 0.14 : -0.1;
              this.shotPassThroughTimer = 0.18;
            }
          }
        }
      }
    }

    this.syncRig();
    this.animate(delta, stickObstacles);
    return { saved, caught, belchTriggered, skillTriggered, crackerHit, iceSpray };
  }

  private animate(delta: number, stickObstacles?: readonly StickObstacle[]): void {
    const r = this.rig;
    const auraMat = r.auraMesh.material as THREE.MeshBasicMaterial;
    auraMat.opacity = this.skillActiveTimer > 0 ? 0.72 : 0;
    r.auraMesh.visible = auraMat.opacity > 0.005;
    if (this.skillActiveTimer > 0) r.auraMesh.rotation.z += delta * 3.8;

    // Smooth decay of save dive lean and hard-shot recoil
    const settleLean = 1 - Math.exp(-delta * 6.8);
    const settleRecoil = 1 - Math.exp(-delta * 9.5);
    this.diveLeanZ = THREE.MathUtils.lerp(this.diveLeanZ, 0, settleLean);
    this.recoilTilt = THREE.MathUtils.lerp(this.recoilTilt, 0, settleRecoil);

    this.stunStars.visible = this.stunTimer > 0;
    if (this.stunTimer > 0) {
      this.stunStars.position.set(this.pos.x, RINK_DIMENSIONS.iceY + 2.08 * this.spec.heightScale, this.pos.z);
      this.stunStars.rotation.y += delta * 6.5;
      r.modelRoot.rotation.z = THREE.MathUtils.lerp(r.modelRoot.rotation.z, 0, settleLean);
      r.modelRoot.rotation.x = THREE.MathUtils.lerp(r.modelRoot.rotation.x, 0, settleRecoil);
      r.setGoalieMissPose(-1, 1, false, true);
      r.setAnimState('stun');
      r.updateAnimation(delta, false, null, stickObstacles, this.id);
      return;
    }

    const missPhase = this.missTimer > 0 ? 1 - this.missTimer / this.missDuration : -1;
    r.setGoalieMissPose(missPhase, this.missSideSign, this.missHigh, this.missGlove);

    // Dynamic lateral slide lean + post-seal lean + forward athletic crouch
    const slideLean = THREE.MathUtils.clamp(-this.velZ * 0.055 * this.forwardDirX, -0.22, 0.22);
    const postSide = this.trackPosZ >= 0 ? 1 : -1;
    const sealLean = this.postSealBlend * postSide * 0.09 * this.forwardDirX;
    const targetRotZ = slideLean + this.diveLeanZ + sealLean;
    const targetRotX = this.recoilTilt + this.threatBlend * 0.08 + (this.butterflyTimer > 0 ? 0.1 : 0);

    r.modelRoot.rotation.z = THREE.MathUtils.lerp(r.modelRoot.rotation.z, targetRotZ, 1 - Math.exp(-delta * 11.0));
    r.modelRoot.rotation.x = THREE.MathUtils.lerp(r.modelRoot.rotation.x, targetRotX, 1 - Math.exp(-delta * 12.0));

    if (this.butterflyTimer > 0) {
      const saveDropAlpha = 1 - Math.exp(-delta * 16.0);
      r.modelRoot.position.y = THREE.MathUtils.lerp(r.modelRoot.position.y, -0.25, saveDropAlpha);
      r.setAnimState('goalie_save');
      r.updateAnimation(delta, true, null, stickObstacles, this.id);
    } else if (this.missTimer > 0) {
      // High miss drops underneath the shot; low miss hesitates high then drops late behind it
      const missTargetY = this.missHigh
        ? -0.2
        : missPhase < 0.26
          ? -0.04
          : -0.18;
      const missDropAlpha = 1 - Math.exp(-delta * (this.missHigh ? 18.0 : 12.0));
      r.modelRoot.position.y = THREE.MathUtils.lerp(r.modelRoot.position.y, missTargetY, missDropAlpha);
      r.setAnimState('goalie_idle');
      r.updateAnimation(delta, true, null, stickObstacles, this.id);
    } else {
      const breathe = Math.sin(this.idlePhase) * (0.012 + this.threatBlend * 0.01);
      const slideBounce = Math.abs(Math.sin(this.idlePhase * 2.2)) * Math.min(0.03, Math.abs(this.velZ) * 0.008);
      const crouchY = -this.threatBlend * 0.085 - this.postSealBlend * 0.065 + breathe + slideBounce;
      const recoverAlpha = 1 - Math.exp(-delta * (this.saveRecoveryTimer > 0 ? 5.5 : 10.0));
      r.modelRoot.position.y = THREE.MathUtils.lerp(r.modelRoot.position.y, crouchY, recoverAlpha);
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
    missPhase: number;
    missSideSign: number;
    missHigh: boolean;
    missGlove: boolean;
  } {
    return {
      barrierVisible: this.barrierMesh.visible,
      barrierScaleY: this.barrierMesh.scale.y,
      mirrorVisible: this.mirrorCloneGroup.visible,
      stunVisible: this.stunStars.visible,
      missPhase: this.missTimer > 0 ? 1 - this.missTimer / this.missDuration : -1,
      missSideSign: this.missSideSign,
      missHigh: this.missHigh,
      missGlove: this.missGlove,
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
    stickObstacles?: readonly StickObstacle[],
    missPhase = -1,
    missSideSign = 1,
    missHigh = false,
    missGlove = true
  ): void {
    this.rig.root.position.set(x, y, z);
    this.rig.root.rotation.y = yaw;
    this.rig.modelRoot.position.y = modelY;
    this.rig.modelRoot.rotation.set(0, 0, 0);
    const auraMat = this.rig.auraMesh.material as THREE.MeshBasicMaterial;
    auraMat.opacity = auraOpacity;
    this.rig.auraMesh.visible = auraOpacity > 0.005;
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
    this.rig.setGoalieMissPose(missPhase, missSideSign, missHigh, missGlove);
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
    const missPhase = this.missTimer > 0 ? 1 - this.missTimer / this.missDuration : -1;
    this.rig.setGoalieMissPose(missPhase, this.missSideSign, this.missHigh, this.missGlove);
    this.rig.modelRoot.position.y = this.butterflyTimer > 0 ? -0.25 : -this.threatBlend * 0.085;
    this.rig.modelRoot.rotation.set(this.recoilTilt, 0, this.diveLeanZ);
    this.rig.updateAnimation(0, this.stunTimer <= 0, null, stickObstacles, this.id);
  }
}
