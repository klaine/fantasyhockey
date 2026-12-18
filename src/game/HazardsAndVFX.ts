import * as THREE from 'three';
import { RINK_DIMENSIONS } from '../config/settings';
import type { StickObstacle } from './Physics';
import type { IceModifierSample, Skater } from './Skater';

export type IcePatchKind = 'frost_ribbon' | 'molasses' | 'mucus' | 'snot_slush' | 'stink_cloud';

interface IcePatch {
  kind: IcePatchKind;
  ownerSide: 'home' | 'away';
  x: number;
  z: number;
  radius: number;
  timer: number;
  maxTimer: number;
  mesh: THREE.Mesh;
}

interface GiftBoxEntity {
  ownerSide: 'home' | 'away';
  x: number;
  z: number;
  timer: number;
  mesh: THREE.Group;
}

interface RingBurst {
  mesh: THREE.Mesh;
  age: number;
  life: number;
  maxScale: number;
}

interface TetherBeam {
  line: THREE.Line;
  age: number;
  life: number;
}

interface SparkParticle {
  mesh: THREE.Mesh;
  vel: THREE.Vector3;
  age: number;
  life: number;
}

interface DecoyPuck {
  pos: THREE.Vector3;
  vel: THREE.Vector3;
  timer: number;
  mesh: THREE.Mesh;
}

interface ReindeerRunner {
  mesh: THREE.Group;
  x: number;
  z: number;
  speedX: number;
  phase: number;
}

function buildSpectralReindeer(): THREE.Group {
  const g = new THREE.Group();
  const mat = new THREE.MeshBasicMaterial({
    color: '#64ffd6',
    transparent: true,
    opacity: 0.78,
    depthWrite: false,
  });
  const body = new THREE.Mesh(new THREE.BoxGeometry(1.35, 0.52, 0.45), mat);
  body.position.y = 1.05;
  const neck = new THREE.Mesh(new THREE.BoxGeometry(0.28, 0.55, 0.26), mat);
  neck.position.set(0.62, 1.42, 0);
  neck.rotation.z = -0.35;
  const head = new THREE.Mesh(new THREE.BoxGeometry(0.46, 0.24, 0.24), mat);
  head.position.set(0.84, 1.64, 0);
  g.add(body, neck, head);

  for (const sz of [-0.14, 0.14]) {
    const antler = new THREE.Mesh(new THREE.ConeGeometry(0.05, 0.55, 5), mat);
    antler.position.set(0.76, 1.98, sz);
    antler.rotation.x = sz * 2.2;
    g.add(antler);
  }
  for (const sx of [-0.45, 0.45]) {
    for (const sz of [-0.14, 0.14]) {
      const leg = new THREE.Mesh(new THREE.BoxGeometry(0.1, 0.82, 0.1), mat);
      leg.position.set(sx, 0.42, sz);
      g.add(leg);
    }
  }
  return g;
}

function buildMiniSantaSleigh(): THREE.Group {
  const g = new THREE.Group();
  const redMat = new THREE.MeshStandardMaterial({
    color: '#d41c2c',
    emissive: '#ff4238',
    emissiveIntensity: 0.7,
    roughness: 0.35,
  });
  const goldMat = new THREE.MeshStandardMaterial({
    color: '#ffda66',
    emissive: '#ffba38',
    emissiveIntensity: 1.4,
    metalness: 0.7,
    roughness: 0.25,
  });

  const hull = new THREE.Mesh(new THREE.BoxGeometry(2.4, 0.75, 1.25), redMat);
  hull.position.y = 0.5;
  g.add(hull);

  for (const sz of [-0.62, 0.62]) {
    const runner = new THREE.Mesh(new THREE.BoxGeometry(2.9, 0.1, 0.1), goldMat);
    runner.position.set(0.15, 0.08, sz);
    g.add(runner);
  }

  // Mini glowing lead reindeer out front
  const lead = buildSpectralReindeer();
  lead.position.set(2.8, -0.2, 0);
  lead.scale.setScalar(0.75);
  const nose = new THREE.Mesh(
    new THREE.SphereGeometry(0.12, 8, 8),
    new THREE.MeshBasicMaterial({ color: '#ff2424' })
  );
  nose.position.set(3.62, 1.05, 0);
  g.add(lead, nose);

  return g;
}

export class HazardsAndVFX {
  public readonly group = new THREE.Group();

  private readonly patches: IcePatch[] = [];
  private readonly gifts: GiftBoxEntity[] = [];
  private readonly rings: RingBurst[] = [];
  private readonly tethers: TetherBeam[] = [];
  private readonly sparks: SparkParticle[] = [];
  private decoy: DecoyPuck | null = null;

  // Spectral Reindeer Stampede state
  private reindeer: ReindeerRunner[] = [];
  private reindeerOwnerSide: 'home' | 'away' | null = null;
  private reindeerTimer = 0;

  // Santa Sleigh Flyby state
  private readonly sleighGroup: THREE.Group;
  private sleighTimer = 0;
  private sleighDir = 1;

  // Stinky Fish prop for Troll Referee distraction
  private readonly stinkyFishGroup: THREE.Group;
  private stinkyFishTimer = 0;

  private readonly sparkGeo = new THREE.BoxGeometry(0.12, 0.12, 0.12);
  private readonly ringGeo = (() => {
    const g = new THREE.RingGeometry(0.72, 1.0, 28);
    g.rotateX(-Math.PI / 2);
    return g;
  })();

  constructor() {
    this.sleighGroup = buildMiniSantaSleigh();
    this.sleighGroup.visible = false;
    this.group.add(this.sleighGroup);

    // Build comical glowing stinky herring fish
    this.stinkyFishGroup = new THREE.Group();
    const fishMat = new THREE.MeshStandardMaterial({
      color: '#7da85c',
      emissive: '#76e026',
      emissiveIntensity: 0.9,
      roughness: 0.3,
    });
    const body = new THREE.Mesh(new THREE.SphereGeometry(0.32, 10, 8), fishMat);
    body.scale.set(1.8, 0.45, 0.72);
    const tail = new THREE.Mesh(new THREE.ConeGeometry(0.24, 0.35, 6), fishMat);
    tail.rotation.z = Math.PI / 2;
    tail.position.x = -0.6;
    this.stinkyFishGroup.add(body, tail);
    this.stinkyFishGroup.visible = false;
    this.group.add(this.stinkyFishGroup);
  }

  public clearAll(): void {
    for (const p of this.patches) this.group.remove(p.mesh);
    this.patches.length = 0;
    for (const g of this.gifts) this.group.remove(g.mesh);
    this.gifts.length = 0;
    for (const r of this.reindeer) this.group.remove(r.mesh);
    this.reindeer.length = 0;
    this.reindeerTimer = 0;
    this.sleighTimer = 0;
    this.sleighGroup.visible = false;
    this.stinkyFishTimer = 0;
    this.stinkyFishGroup.visible = false;
    if (this.decoy) {
      this.group.remove(this.decoy.mesh);
      this.decoy = null;
    }
  }

  /** Appends all active solid on-ice arena objects so hockey sticks deflect around them instead of clipping through. */
  public appendSolidObstacles(out: StickObstacle[]): void {
    const iceY = RINK_DIMENSIONS.iceY;
    for (let i = 0; i < this.gifts.length; i++) {
      const g = this.gifts[i];
      out.push({ x: g.x, z: g.z, radius: 0.48, maxY: iceY + 0.92, id: `gift_${i}` });
    }
    for (let i = 0; i < this.reindeer.length; i++) {
      const r = this.reindeer[i];
      out.push({ x: r.x, z: r.z, radius: 0.65, maxY: iceY + 1.8, id: `reindeer_${i}` });
    }
    if (this.stinkyFishTimer > 0 && this.stinkyFishGroup.visible) {
      out.push({
        x: this.stinkyFishGroup.position.x,
        z: this.stinkyFishGroup.position.z,
        radius: 0.45,
        maxY: iceY + 0.55,
        id: 'stinky_fish',
      });
    }
  }

  public meltEnemyPatches(cleanserSide: 'home' | 'away', cx: number, cz: number, radius: number): void {
    for (let i = this.patches.length - 1; i >= 0; i--) {
      const p = this.patches[i];
      if (p.ownerSide !== cleanserSide && Math.hypot(p.x - cx, p.z - cz) <= radius + p.radius) {
        this.group.remove(p.mesh);
        this.patches.splice(i, 1);
      }
    }
  }

  public spawnIcePatch(
    kind: IcePatchKind,
    ownerSide: 'home' | 'away',
    x: number,
    z: number,
    radius: number,
    duration: number
  ): void {
    const colorMap: Record<IcePatchKind, string> = {
      frost_ribbon: '#7ceeff',
      molasses: '#9e5316',
      mucus: '#8cf520',
      snot_slush: '#66d91a',
      stink_cloud: '#72b82a',
    };
    const isCloud = kind === 'stink_cloud';
    const geo = isCloud
      ? new THREE.SphereGeometry(radius, 14, 10)
      : (() => {
          const g = new THREE.CircleGeometry(radius, 22);
          g.rotateX(-Math.PI / 2);
          return g;
        })();

    const mat = new THREE.MeshBasicMaterial({
      color: colorMap[kind],
      transparent: true,
      opacity: isCloud ? 0.34 : 0.56,
      depthWrite: false,
    });
    const mesh = new THREE.Mesh(geo, mat);
    mesh.position.set(x, isCloud ? RINK_DIMENSIONS.iceY + 1.15 : RINK_DIMENSIONS.iceY + 0.015, z);
    if (isCloud) mesh.scale.set(1, 0.52, 1);
    this.group.add(mesh);

    this.patches.push({
      kind,
      ownerSide,
      x,
      z,
      radius,
      timer: duration,
      maxTimer: duration,
      mesh,
    });
  }

  public spawnGiftBarrage(ownerSide: 'home' | 'away'): void {
    const colors = ['#d42032', '#1d783d', '#2466bf', '#e6a622', '#a82a7a'];
    for (let i = 0; i < 5; i++) {
      const x = (Math.random() - 0.5) * 34;
      const z = (Math.random() - 0.5) * 18;
      const boxGroup = new THREE.Group();
      const box = new THREE.Mesh(
        new THREE.BoxGeometry(0.76, 0.76, 0.76),
        new THREE.MeshStandardMaterial({
          color: colors[i % colors.length],
          roughness: 0.45,
        })
      );
      const ribbonMat = new THREE.MeshStandardMaterial({
        color: '#ffe070',
        emissive: '#ffba38',
        emissiveIntensity: 0.55,
      });
      const r1 = new THREE.Mesh(new THREE.BoxGeometry(0.8, 0.14, 0.8), ribbonMat);
      const r2 = new THREE.Mesh(new THREE.BoxGeometry(0.14, 0.8, 0.8), ribbonMat);
      boxGroup.add(box, r1, r2);
      boxGroup.position.set(x, RINK_DIMENSIONS.iceY + 0.42, z);
      this.group.add(boxGroup);
      this.gifts.push({ ownerSide, x, z, timer: 11, mesh: boxGroup });
    }
  }

  public spawnReindeerStampede(ownerSide: 'home' | 'away'): void {
    for (const r of this.reindeer) this.group.remove(r.mesh);
    this.reindeer.length = 0;
    this.reindeerOwnerSide = ownerSide;
    this.reindeerTimer = 6.2;

    const dir = ownerSide === 'home' ? 1 : -1;
    for (let i = 0; i < 6; i++) {
      const mesh = buildSpectralReindeer();
      const startX = -dir * (26 + i * 3.5);
      const z = -9.5 + i * 3.8;
      mesh.position.set(startX, RINK_DIMENSIONS.iceY, z);
      mesh.rotation.y = dir > 0 ? 0 : Math.PI;
      this.group.add(mesh);
      this.reindeer.push({
        mesh,
        x: startX,
        z,
        speedX: dir * (13.5 + (i % 3) * 1.6),
        phase: i * 1.1,
      });
    }
  }

  public spawnSleighFlyby(ownerSide: 'home' | 'away'): void {
    this.sleighDir = ownerSide === 'home' ? 1 : -1;
    this.sleighTimer = 3.8;
    this.sleighGroup.visible = true;
    this.sleighGroup.position.set(-this.sleighDir * 36, 7.2, 0);
    this.sleighGroup.rotation.y = this.sleighDir > 0 ? 0 : Math.PI;
  }

  public spawnStinkyFish(x: number, z: number, duration: number): void {
    this.stinkyFishTimer = duration;
    this.stinkyFishGroup.visible = true;
    this.stinkyFishGroup.position.set(x, RINK_DIMENSIONS.iceY + 0.16, z);
  }

  public spawnDecoyPuck(x: number, z: number, vx: number, vz: number): void {
    if (this.decoy) this.group.remove(this.decoy.mesh);
    const mesh = new THREE.Mesh(
      new THREE.CylinderGeometry(0.13, 0.13, 0.05, 12),
      new THREE.MeshStandardMaterial({
        color: '#dff4ff',
        emissive: '#8ce0ff',
        emissiveIntensity: 1.4,
      })
    );
    mesh.position.set(x, RINK_DIMENSIONS.iceY + 0.03, z);
    this.group.add(mesh);
    this.decoy = {
      pos: new THREE.Vector3(x, RINK_DIMENSIONS.iceY + 0.03, z),
      vel: new THREE.Vector3(vx, 0, vz),
      timer: 2.1,
      mesh,
    };
  }

  public getDecoyPosition(): THREE.Vector3 | null {
    return this.decoy ? this.decoy.pos : null;
  }

  public spawnRingBurst(x: number, z: number, color: string, maxScale = 4.2, life = 0.55): void {
    const mat = new THREE.MeshBasicMaterial({
      color,
      transparent: true,
      opacity: 0.9,
      depthWrite: false,
      side: THREE.DoubleSide,
    });
    const mesh = new THREE.Mesh(this.ringGeo, mat);
    mesh.position.set(x, RINK_DIMENSIONS.iceY + 0.035, z);
    mesh.scale.setScalar(0.35);
    this.group.add(mesh);
    this.rings.push({ mesh, age: 0, life, maxScale });
  }

  public spawnTether(from: THREE.Vector3, to: THREE.Vector3, color: string, life = 0.32): void {
    const pts = [
      new THREE.Vector3(from.x, from.y + 0.65, from.z),
      new THREE.Vector3(to.x, to.y + 0.25, to.z),
    ];
    const geo = new THREE.BufferGeometry().setFromPoints(pts);
    const mat = new THREE.LineBasicMaterial({ color, transparent: true, opacity: 0.95 });
    const line = new THREE.Line(geo, mat);
    this.group.add(line);
    this.tethers.push({ line, age: 0, life });
  }

  public spawnSparks(x: number, y: number, z: number, color: string, count = 12, speed = 5.5): void {
    // Keep total sparks capped for 60 FPS
    if (this.sparks.length > 140) return;
    const mat = new THREE.MeshBasicMaterial({ color });
    for (let i = 0; i < count; i++) {
      const mesh = new THREE.Mesh(this.sparkGeo, mat);
      mesh.position.set(x, y, z);
      const ang = Math.random() * Math.PI * 2;
      const spd = speed * (0.4 + Math.random() * 0.8);
      const vel = new THREE.Vector3(
        Math.cos(ang) * spd,
        1.5 + Math.random() * (speed * 0.75),
        Math.sin(ang) * spd
      );
      this.group.add(mesh);
      this.sparks.push({ mesh, vel, age: 0, life: 0.45 + Math.random() * 0.35 });
    }
  }

  public isPointInStinkCloud(x: number, z: number): boolean {
    for (const p of this.patches) {
      if (p.kind === 'stink_cloud' && Math.hypot(x - p.x, z - p.z) <= p.radius + 1.5) {
        return true;
      }
    }
    return false;
  }

  public sampleIceSurface(
    x: number,
    z: number,
    skaterSide: 'home' | 'away',
    isTroll: boolean,
    windX: number,
    windZ: number
  ): IceModifierSample {
    const out: IceModifierSample = {
      speedMult: 1.0,
      gripMult: 1.0,
      slipSpin: false,
      windX,
      windZ,
    };

    for (const p of this.patches) {
      if (Math.hypot(x - p.x, z - p.z) > p.radius) continue;
      if (p.kind === 'molasses' && p.ownerSide !== skaterSide) {
        out.speedMult = Math.min(out.speedMult, 0.72);
      } else if (p.kind === 'snot_slush' && !isTroll && p.ownerSide !== skaterSide) {
        out.speedMult = Math.min(out.speedMult, 0.76);
        out.gripMult = Math.min(out.gripMult, 0.72);
      } else if (p.kind === 'mucus' && !isTroll && p.ownerSide !== skaterSide) {
        out.slipSpin = true;
        out.gripMult = 0.45;
      } else if (p.kind === 'frost_ribbon' && p.ownerSide !== skaterSide) {
        out.gripMult = 0.35;
        out.slipSpin = true;
      }
    }
    return out;
  }

  public getPuckSlushDrag(x: number, z: number): number {
    for (const p of this.patches) {
      if ((p.kind === 'molasses' || p.kind === 'snot_slush') && Math.hypot(x - p.x, z - p.z) <= p.radius) {
        return 2.6;
      }
    }
    return 1.0;
  }

  public update(
    delta: number,
    elapsed: number,
    allSkaters: Skater[],
    onGiftTrigger: (skater: Skater, isFriendly: boolean) => void,
    onReindeerHit: (skater: Skater) => void
  ): void {
    // 1. Update Ice Patches
    for (let i = this.patches.length - 1; i >= 0; i--) {
      const p = this.patches[i];
      p.timer -= delta;
      if (p.timer <= 0) {
        this.group.remove(p.mesh);
        this.patches.splice(i, 1);
      } else {
        const fade = Math.min(1, p.timer / 1.2);
        const mat = p.mesh.material as THREE.MeshBasicMaterial;
        mat.opacity = (p.kind === 'stink_cloud' ? 0.34 : 0.56) * fade;
      }
    }

    // 2. Update Gift Boxes & Collisions
    for (let i = this.gifts.length - 1; i >= 0; i--) {
      const g = this.gifts[i];
      g.timer -= delta;
      g.mesh.rotation.y += delta * 2.2;
      g.mesh.position.y = RINK_DIMENSIONS.iceY + 0.42 + Math.sin(elapsed * 4.5 + i) * 0.09;

      let triggered = false;
      for (const s of allSkaters) {
        if (s.inPenaltyBox) continue;
        if (Math.hypot(s.pos.x - g.x, s.pos.z - g.z) < 0.98) {
          const isFriendly = s.side === g.ownerSide;
          onGiftTrigger(s, isFriendly);
          this.spawnSparks(g.x, RINK_DIMENSIONS.iceY + 0.5, g.z, isFriendly ? '#ffe070' : '#ff4d5e', 14, 6.5);
          triggered = true;
          break;
        }
      }

      if (triggered || g.timer <= 0) {
        this.group.remove(g.mesh);
        this.gifts.splice(i, 1);
      }
    }

    // 3. Spectral Reindeer Stampede
    if (this.reindeerTimer > 0) {
      this.reindeerTimer -= delta;
      for (const r of this.reindeer) {
        r.x += r.speedX * delta;
        r.phase += delta * 11;
        r.mesh.position.set(r.x, RINK_DIMENSIONS.iceY + Math.abs(Math.sin(r.phase)) * 0.32, r.z);
        r.mesh.rotation.z = Math.sin(r.phase) * 0.08;

        for (const s of allSkaters) {
          if (s.inPenaltyBox || s.knockdownTimer > 0) continue;
          if (Math.hypot(s.pos.x - r.x, s.pos.z - r.z) < 1.35) {
            if (s.side !== this.reindeerOwnerSide) {
              onReindeerHit(s);
            } else {
              s.speedBuffTimer = Math.max(s.speedBuffTimer, 1.2);
            }
          }
        }
      }
      if (this.reindeerTimer <= 0) {
        for (const r of this.reindeer) this.group.remove(r.mesh);
        this.reindeer.length = 0;
      }
    }

    // 4. Santa's Sleigh Flyby
    if (this.sleighTimer > 0) {
      this.sleighTimer -= delta;
      this.sleighGroup.position.x += this.sleighDir * 22 * delta;
      this.sleighGroup.position.y = 6.8 + Math.sin(elapsed * 4) * 0.5;
      if (Math.random() < 0.45) {
        this.spawnSparks(
          this.sleighGroup.position.x,
          this.sleighGroup.position.y - 0.3,
          this.sleighGroup.position.z + (Math.random() - 0.5) * 1.4,
          '#ffd662',
          2,
          2.6
        );
      }
      if (this.sleighTimer <= 0) {
        this.sleighGroup.visible = false;
      }
    }

    // 5. Stinky Fish wiggle
    if (this.stinkyFishTimer > 0) {
      this.stinkyFishTimer -= delta;
      this.stinkyFishGroup.rotation.y = Math.sin(elapsed * 12) * 0.4;
      if (Math.random() < 0.2) {
        this.spawnSparks(
          this.stinkyFishGroup.position.x,
          RINK_DIMENSIONS.iceY + 0.3,
          this.stinkyFishGroup.position.z,
          '#94f235',
          1,
          1.8
        );
      }
      if (this.stinkyFishTimer <= 0) {
        this.stinkyFishGroup.visible = false;
      }
    }

    // 6. Decoy Snow-Puck
    if (this.decoy) {
      this.decoy.timer -= delta;
      this.decoy.pos.addScaledVector(this.decoy.vel, delta);
      this.decoy.vel.multiplyScalar(Math.exp(-0.5 * delta));
      this.decoy.mesh.position.copy(this.decoy.pos);
      if (this.decoy.timer <= 0) {
        this.group.remove(this.decoy.mesh);
        this.decoy = null;
      }
    }

    // 7. Expanding Rings
    for (let i = this.rings.length - 1; i >= 0; i--) {
      const r = this.rings[i];
      r.age += delta;
      const t = r.age / r.life;
      if (t >= 1) {
        this.group.remove(r.mesh);
        this.rings.splice(i, 1);
      } else {
        r.mesh.scale.setScalar(0.35 + t * r.maxScale);
        (r.mesh.material as THREE.MeshBasicMaterial).opacity = (1 - t) * 0.85;
      }
    }

    // 8. Tether beams (Lasso / Slime-Lash)
    for (let i = this.tethers.length - 1; i >= 0; i--) {
      const tb = this.tethers[i];
      tb.age += delta;
      if (tb.age >= tb.life) {
        this.group.remove(tb.line);
        tb.line.geometry.dispose();
        this.tethers.splice(i, 1);
      } else {
        (tb.line.material as THREE.LineBasicMaterial).opacity = 1 - tb.age / tb.life;
      }
    }

    // 9. Sparks & ice spray
    for (let i = this.sparks.length - 1; i >= 0; i--) {
      const sp = this.sparks[i];
      sp.age += delta;
      if (sp.age >= sp.life) {
        this.group.remove(sp.mesh);
        this.sparks.splice(i, 1);
      } else {
        sp.vel.y -= 9.5 * delta;
        sp.mesh.position.addScaledVector(sp.vel, delta);
        const s = 1 - sp.age / sp.life;
        sp.mesh.scale.setScalar(s);
      }
    }
  }
}
