import * as THREE from 'three';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import { RINK_DIMENSIONS, type QualityLevel } from '../config/settings';
import type { AssetFactory } from '../core/AssetFactory';
import { getTerrainHeight } from '../world/Terrain';

interface SpectatorData {
  baseX: number;
  baseY: number;
  baseZ: number;
  facingYaw: number;
  phase: number;
  scale: number;
  allegiance: 'home' | 'away' | 'neutral';
  hatColor: THREE.Color;
  skinColor: THREE.Color;
}

/**
 * Computes signed distance outside the regulation rounded-rectangle ice sheet
 * (positive = outside the ice boards, negative = inside the rink).
 */
function signedDistanceOutsideRink(x: number, z: number): number {
  const hw = RINK_DIMENSIONS.length / 2; // 30.0
  const hh = RINK_DIMENSIONS.width / 2;  // 14.0
  const r = RINK_DIMENSIONS.cornerRadius; // 8.5
  const qx = Math.abs(x) - (hw - r);
  const qz = Math.abs(z) - (hh - r);
  const outsideDist = Math.hypot(Math.max(qx, 0), Math.max(qz, 0));
  const insideDist = Math.min(Math.max(qx, qz), 0);
  return outsideDist + insideDist - r;
}

/**
 * Generates points spaced evenly along an offset contour strictly outside the rounded rink boards.
 */
function sampleRinkOuterPerimeter(offsetMeters: number, totalPoints: number): { x: number; z: number; nx: number; nz: number }[] {
  const hw = RINK_DIMENSIONS.length / 2;
  const hh = RINK_DIMENSIONS.width / 2;
  const r = RINK_DIMENSIONS.cornerRadius + offsetMeters;
  const innerX = hw - RINK_DIMENSIONS.cornerRadius; // 21.5
  const innerZ = hh - RINK_DIMENSIONS.cornerRadius; // 5.5

  const shape = new THREE.Shape();
  shape.moveTo(-innerX, -(innerZ + r));
  shape.lineTo(innerX, -(innerZ + r));
  shape.absarc(innerX, -innerZ, r, -Math.PI / 2, 0, false);
  shape.lineTo(innerX + r, innerZ);
  shape.absarc(innerX, innerZ, r, 0, Math.PI / 2, false);
  shape.lineTo(-innerX, innerZ + r);
  shape.absarc(-innerX, innerZ, r, Math.PI / 2, Math.PI, false);
  shape.lineTo(-(innerX + r), -innerZ);
  shape.absarc(-innerX, -innerZ, r, Math.PI, Math.PI * 1.5, false);

  const pts = shape.getSpacedPoints(totalPoints);
  const result: { x: number; z: number; nx: number; nz: number }[] = [];
  for (let i = 0; i < totalPoints; i++) {
    const p = pts[i];
    // Inward normal pointing toward rink center
    const cx = THREE.MathUtils.clamp(p.x, -innerX, innerX);
    const cz = THREE.MathUtils.clamp(p.y, -innerZ, innerZ);
    const dx = cx - p.x;
    const dz = cz - p.y;
    const d = Math.hypot(dx, dz) || 1;
    result.push({ x: p.x, z: p.y, nx: dx / d, nz: dz / d });
  }
  return result;
}

export class CrowdSystem {
  public readonly group = new THREE.Group();

  private readonly maxCount: number;
  private readonly spectators: SpectatorData[] = [];

  private readonly bodyInst: THREE.InstancedMesh;
  private readonly headInst: THREE.InstancedMesh;
  private readonly hatInst: THREE.InstancedMesh;
  private readonly armLInst: THREE.InstancedMesh;
  private readonly armRInst: THREE.InstancedMesh;

  private readonly dummy = new THREE.Object3D();
  private readonly tmpColor = new THREE.Color();
  private activeCount = 340;
  /** How worked up each side's fans are right now, 0..1. */
  private readonly heat = { home: 0.14, away: 0.14 };
  /** Which way the match is swinging: -1 away .. 1 home. */
  private momentum = 0;
  private tension = 0;
  private waveTimer = 0;

  // Continuous integrated animation phases (prevents frequency-modulation strobing/flicker!)
  private hopPhase = 0;
  private armPhase = 0;
  private swayPhase = 0;
  private calmAccum = 0;

  private homeColor = new THREE.Color('#c41e2e');
  private awayColor = new THREE.Color('#4c752b');

  constructor(assets: AssetFactory) {
    // 1. Build two snow-dusted 3-tier wooden bleachers on the south rinkside (flanking the penalty box)
    const timberMat = new THREE.MeshStandardMaterial({
      map: assets.textures.timberColor,
      normalMap: assets.textures.timberNormal,
      roughnessMap: assets.textures.timberRoughness,
      color: '#785032',
      roughness: 0.88,
    });
    const snowMat = new THREE.MeshStandardMaterial({
      color: '#e5f0fc',
      map: assets.textures.snowColor,
      normalMap: assets.textures.snowNormal,
      roughness: 0.74,
    });

    // Merge all static bleacher timber & snow frost geometries into 2 draw calls total (down from ~30!)
    const timberParts: THREE.BufferGeometry[] = [];
    const snowParts: THREE.BufferGeometry[] = [];
    const pushBox = (
      arr: THREE.BufferGeometry[],
      w: number,
      h: number,
      d: number,
      x: number,
      y: number,
      z: number
    ) => {
      const g = new THREE.BoxGeometry(w, h, d);
      g.translate(x, y, z);
      arr.push(g);
    };
    for (const centerX of [-11.2, 11.2]) {
      const width = 14.5;
      const baseZ = 16.0;
      for (let tier = 0; tier < 3; tier++) {
        const y = 0.45 + tier * 0.68;
        const z = baseZ + tier * 0.92;
        pushBox(timberParts, width, 0.14, 0.68, centerX, y, z);
        pushBox(snowParts, width, 0.05, 0.14, centerX, y + 0.08, z + 0.28);
        for (const px of [-width * 0.44, 0, width * 0.44]) {
          pushBox(timberParts, 0.16, y, 0.16, centerX + px, y * 0.5, z);
        }
      }
      pushBox(timberParts, width, 0.12, 0.12, centerX, 2.7, baseZ + 2.32);
    }
    const mergedTimberGeo = mergeGeometries(timberParts, false);
    if (mergedTimberGeo) {
      const timberMesh = new THREE.Mesh(mergedTimberGeo, timberMat);
      timberMesh.castShadow = true;
      timberMesh.receiveShadow = true;
      this.group.add(timberMesh);
    }
    const mergedSnowGeo = mergeGeometries(snowParts, false);
    if (mergedSnowGeo) {
      this.group.add(new THREE.Mesh(mergedSnowGeo, snowMat));
    }
    timberParts.forEach((g) => g.dispose());
    snowParts.forEach((g) => g.dispose());

    // 2. Populate spectator slots strictly outside the regulation rounded rink boards!
    const skinTones = ['#f2cab0', '#e8bc9c', '#f5d2ba', '#dfb090', '#7c9658'];
    const neutralHats = ['#c42634', '#265c9c', '#297a48', '#d99832', '#6b4294', '#d8e4f2'];

    const pushSpec = (
      x: number,
      y: number,
      z: number,
      facingYaw: number,
      allegianceBias?: 'home' | 'away',
      skipSpacingCheck = false
    ) => {
      // HARD GUARANTEE: never place any spectator inside or touching the rink dasher boards!
      if (signedDistanceOutsideRink(x, z) < 0.95) return;

      // Prevent Z-fighting / overlapping spectators
      if (!skipSpacingCheck) {
        for (const existing of this.spectators) {
          if (Math.hypot(existing.baseX - x, existing.baseZ - z) < 0.68) return;
        }
      }

      const r = Math.random();
      const allegiance: 'home' | 'away' | 'neutral' =
        allegianceBias && r < 0.72
          ? allegianceBias
          : r < 0.36
            ? 'home'
            : r < 0.72
              ? 'away'
              : 'neutral';

      this.spectators.push({
        baseX: x,
        baseY: y,
        baseZ: z,
        facingYaw,
        phase: Math.random() * Math.PI * 2,
        scale: 0.86 + Math.random() * 0.22,
        allegiance,
        hatColor: new THREE.Color(neutralHats[Math.floor(Math.random() * neutralHats.length)]),
        skinColor: new THREE.Color(skinTones[Math.floor(Math.random() * skinTones.length)]),
      });
    };

    // A) South bleacher seats (2 bleachers × 3 tiers × 20 spectators = 120)
    for (const bx of [-11.2, 11.2]) {
      const bias = bx < 0 ? 'home' : 'away';
      for (let tier = 0; tier < 3; tier++) {
        const y = 0.52 + tier * 0.68;
        const z = 16.0 + tier * 0.92;
        for (let s = 0; s < 20; s++) {
          const x = bx - 6.6 + (s / 19) * 13.2;
          pushSpec(x, y, z, Math.PI, bias, true);
        }
      }
    }

    // B) Standing fans following the EXACT rounded-rectangle rink exterior contour (2 neat rows!)
    for (const row of [0, 1]) {
      const offset = 1.2 + row * 1.1; // strictly outside outer boards (0.26m thick)
      const perimeterPts = sampleRinkOuterPerimeter(offset, row === 0 ? 150 : 120);
      for (const pt of perimeterPts) {
        // Skip south bleachers & south penalty box zone (z > 13.5 && |x| < 19.5)
        if (pt.z > 13.2 && Math.abs(pt.x) < 19.5) continue;
        // Skip covered north player benches & scoreboard (z < -13.2 && |x| < 14.5)
        if (pt.z < -13.2 && Math.abs(pt.x) < 14.8) continue;

        const jx = pt.x + (Math.random() - 0.5) * 0.24;
        const jz = pt.z + (Math.random() - 0.5) * 0.24;
        const y = Math.max(0.05, getTerrainHeight(jx, jz));
        const yaw = Math.atan2(pt.nx, pt.nz);
        pushSpec(jx, y, jz, yaw, jx < 0 ? 'home' : 'away');
      }
    }

    // C) Extra cozy spectators standing behind the north player benches & scoreboard (z in -18.2..-20.2)
    for (let i = 0; i < 36; i++) {
      const x = -14.0 + (i / 35) * 28.0 + (Math.random() - 0.5) * 0.3;
      const z = -18.3 - (i % 2) * 1.1;
      const y = Math.max(0.05, getTerrainHeight(x, z));
      pushSpec(x, y, z, 0, x < 0 ? 'home' : 'away');
    }

    this.maxCount = this.spectators.length;
    this.activeCount = this.maxCount;

    // 3. Create 5 ultra-efficient InstancedMeshes (all spectators rendered in 5 draw calls!)
    const bodyGeo = new THREE.CylinderGeometry(0.24, 0.3, 0.92, 7);
    bodyGeo.translate(0, 0.46, 0);
    const headGeo = new THREE.SphereGeometry(0.2, 8, 7);
    headGeo.translate(0, 1.12, 0);
    const hatGeo = new THREE.ConeGeometry(0.22, 0.36, 7);
    hatGeo.translate(0, 1.38, 0);
    const armGeo = new THREE.BoxGeometry(0.11, 0.44, 0.11);
    armGeo.translate(0, 0.22, 0);

    const stdMat = new THREE.MeshStandardMaterial({ roughness: 0.84, metalness: 0.04 });
    const headMat = new THREE.MeshStandardMaterial({ roughness: 0.8 });
    const hatMat = new THREE.MeshStandardMaterial({ roughness: 0.86 });

    this.bodyInst = new THREE.InstancedMesh(bodyGeo, stdMat, this.maxCount);
    this.headInst = new THREE.InstancedMesh(headGeo, headMat, this.maxCount);
    this.hatInst = new THREE.InstancedMesh(hatGeo, hatMat, this.maxCount);
    this.armLInst = new THREE.InstancedMesh(armGeo, stdMat, this.maxCount);
    this.armRInst = new THREE.InstancedMesh(armGeo, stdMat, this.maxCount);

    for (const inst of [this.bodyInst, this.headInst, this.hatInst, this.armLInst, this.armRInst]) {
      inst.frustumCulled = false;
      this.group.add(inst);
    }

    this.applyColors();
    this.update(0, 0.016);
  }

  public setTeamColors(homeHex: string, awayHex: string): void {
    this.homeColor.set(homeHex);
    this.awayColor.set(awayHex);
    this.applyColors();
  }

  public setQuality(level: QualityLevel): void {
    const ratio = level === 'low' ? 0.45 : level === 'medium' ? 0.72 : 1.0;
    this.activeCount = Math.max(80, Math.floor(this.maxCount * ratio));
    this.bodyInst.count = this.activeCount;
    this.headInst.count = this.activeCount;
    this.hatInst.count = this.activeCount;
    this.armLInst.count = this.activeCount;
    this.armRInst.count = this.activeCount;
  }

  /** Excites the stands. With a side, the other side's fans react much less. */
  public boostExcitement(amount: number, triggerWave = false, side?: 'home' | 'away'): void {
    for (const fans of ['home', 'away'] as const) {
      const share = side && side !== fans ? amount * 0.35 : amount;
      this.heat[fans] = Math.min(1, Math.max(this.heat[fans], share));
    }
    if (triggerWave) this.waveTimer = 4.5;
  }

  /** Something went well for a side: its fans stay livelier for the next half minute or so. */
  public swingMomentum(side: 'home' | 'away', amount: number): void {
    this.momentum = THREE.MathUtils.clamp(this.momentum + (side === 'home' ? amount : -amount), -1, 1);
  }

  /** Takes the air out of one side's fans. */
  public deflate(side: 'home' | 'away'): void {
    this.heat[side] = 0;
  }

  /** 0..1 how much is at stake in the current play. */
  public setTension(tension: number): void {
    this.tension = tension;
  }

  public getMomentum(): number {
    return this.momentum;
  }

  /** 0..1 loudness of the stands; the home side has more voices. */
  public getEnergy(): number {
    return this.heat.home * 0.65 + this.heat.away * 0.35;
  }

  public resetMood(): void {
    this.momentum = 0;
    this.tension = 0;
    this.heat.home = this.heat.away = 0.3;
  }

  private restingHeat(side: 'home' | 'away'): number {
    const swing = side === 'home' ? this.momentum : -this.momentum;
    return THREE.MathUtils.clamp(0.14 + swing * (swing > 0 ? 0.26 : 0.1) + this.tension * 0.2, 0.03, 0.6);
  }

  private applyColors(): void {
    const neutralCoats = ['#314766', '#5e3c2c', '#2b5244', '#69343e', '#455166'];
    for (let i = 0; i < this.maxCount; i++) {
      const s = this.spectators[i];
      if (s.allegiance === 'home') {
        this.tmpColor.copy(this.homeColor).offsetHSL(0, 0, Math.sin(i * 3.1) * 0.06);
      } else if (s.allegiance === 'away') {
        this.tmpColor.copy(this.awayColor).offsetHSL(0, 0, Math.cos(i * 2.7) * 0.06);
      } else {
        this.tmpColor.set(neutralCoats[i % neutralCoats.length]);
      }

      this.bodyInst.setColorAt(i, this.tmpColor);
      this.armLInst.setColorAt(i, this.tmpColor);
      this.armRInst.setColorAt(i, this.tmpColor);
      this.headInst.setColorAt(i, s.skinColor);
      this.hatInst.setColorAt(i, s.allegiance === 'neutral' ? s.hatColor : this.tmpColor);
    }

    for (const inst of [this.bodyInst, this.headInst, this.hatInst, this.armLInst, this.armRInst]) {
      if (inst.instanceColor) inst.instanceColor.needsUpdate = true;
    }
  }

  public update(_elapsed: number, delta: number): void {
    this.momentum *= Math.exp(-delta * 0.03);
    for (const side of ['home', 'away'] as const) {
      this.heat[side] = THREE.MathUtils.lerp(this.heat[side], this.restingHeat(side), Math.min(1, delta * 0.65));
    }
    if (this.waveTimer > 0) this.waveTimer = Math.max(0, this.waveTimer - delta);

    const ex = Math.max(this.heat.home, this.heat.away);
    const neutralHeat = (this.heat.home + this.heat.away) / 2;

    // Smoothly integrate animation phases (never multiply elapsed by a changing frequency!)
    this.hopPhase += delta * (2.2 + ex * 5.6);
    this.armPhase += delta * (3.6 + ex * 7.2);
    this.swayPhase += delta * 1.9;

    // Throttle GPU instanceMatrix re-uploads to ~24Hz when crowd is calm
    if (ex < 0.25 && this.waveTimer <= 0) {
      this.calmAccum += delta;
      if (this.calmAccum < 1 / 24) return;
      this.calmAccum = 0;
    } else {
      this.calmAccum = 0;
    }

    const waveX = this.waveTimer > 0 ? (4.5 - this.waveTimer) * 18 - 32 : -999;

    for (let i = 0; i < this.activeCount; i++) {
      const s = this.spectators[i];

      // Stadium wave pulse sweeping left-to-right across the arena
      const waveDist = Math.abs(s.baseX - waveX);
      const waveBoost = waveDist < 6.0 ? Math.cos((waveDist / 6.0) * (Math.PI / 2)) : 0;

      const own = s.allegiance === 'neutral' ? neutralHeat : this.heat[s.allegiance];
      const energy = Math.min(1.0, own + waveBoost * 0.85);
      const hop = Math.max(0, Math.sin(this.hopPhase + s.phase)) * (0.03 + energy * 0.28);
      const sway = Math.sin(this.swayPhase + s.phase) * 0.05;

      // Body / Head / Hat share root transform
      this.dummy.position.set(s.baseX, s.baseY + hop, s.baseZ);
      this.dummy.rotation.set(0, s.facingYaw + sway, 0);
      this.dummy.scale.setScalar(s.scale);
      this.dummy.updateMatrix();

      this.bodyInst.setMatrixAt(i, this.dummy.matrix);

      // Smoothly interpolate arm cheer elevation (no sudden snapping threshold!)
      const sinY = Math.sin(s.facingYaw);
      const cosY = Math.cos(s.facingYaw);
      const rightX = cosY * 0.27 * s.scale;
      const rightZ = -sinY * 0.27 * s.scale;

      const cheerBlend = THREE.MathUtils.smoothstep(energy, 0.2, 0.62);
      const restAngle = Math.PI * 0.86 + Math.sin(this.swayPhase + s.phase) * 0.05;
      const cheerAngle = 0.28 + Math.sin(this.armPhase + s.phase) * 0.36;
      const armRaise = THREE.MathUtils.lerp(restAngle, cheerAngle, cheerBlend);

      this.dummy.position.set(
        s.baseX - rightX,
        s.baseY + hop + 0.84 * s.scale,
        s.baseZ - rightZ
      );
      this.dummy.rotation.set(0, s.facingYaw, armRaise);
      this.dummy.updateMatrix();
      this.armLInst.setMatrixAt(i, this.dummy.matrix);

      this.dummy.position.set(
        s.baseX + rightX,
        s.baseY + hop + 0.84 * s.scale,
        s.baseZ + rightZ
      );
      this.dummy.rotation.set(0, s.facingYaw, -armRaise);
      this.dummy.updateMatrix();
      this.armRInst.setMatrixAt(i, this.dummy.matrix);
    }

    // Share bodyInst transform buffer directly with headInst & hatInst (3× less upload!)
    this.headInst.instanceMatrix = this.bodyInst.instanceMatrix;
    this.hatInst.instanceMatrix = this.bodyInst.instanceMatrix;
    this.bodyInst.instanceMatrix.needsUpdate = true;
    this.armLInst.instanceMatrix.needsUpdate = true;
    this.armRInst.instanceMatrix.needsUpdate = true;
  }
}
