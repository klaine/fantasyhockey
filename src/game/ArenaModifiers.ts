import * as THREE from 'three';
import { RINK_DIMENSIONS } from '../config/settings';
import {
  resolveMatchModifierSpecs,
  type ArenaModifierId,
  type ArenaModifierSpec,
  type MatchRinkShape,
  type WorldKicker,
  type WorldObstacle,
} from '../config/modifiers';
import type { StickObstacle } from './Physics';
import type { HazardsAndVFX } from './HazardsAndVFX';

interface KickerVisual {
  spec: WorldKicker;
  root: THREE.Group;
  springTop?: THREE.Object3D;
  glowMat?: THREE.MeshBasicMaterial;
  chevronMats: THREE.MeshBasicMaterial[];
  steamTimer: number;
  burstTimer: number;
  wasErupting: boolean;
}

interface ObstacleVisual {
  spec: WorldObstacle;
  root: THREE.Group;
  spinner?: THREE.Object3D;
  ringMat?: THREE.MeshBasicMaterial;
  accentMat?: THREE.MeshStandardMaterial;
  baseScale: THREE.Vector3;
}

function buildWedgeGeometry(length: number, width: number, height: number): THREE.BufferGeometry {
  const shape = new THREE.Shape();
  // Local profile in (X = forward along launch, Y = up)
  shape.moveTo(-length / 2, 0);
  shape.lineTo(length / 2, 0);
  shape.lineTo(length / 2, height);
  shape.closePath();
  const geo = new THREE.ExtrudeGeometry(shape, {
    depth: width,
    bevelEnabled: false,
  });
  // Center extrusion along Z so width spans [-width/2, +width/2]
  geo.translate(0, 0, -width / 2);
  geo.computeVertexNormals();
  return geo;
}

/**
 * Manages procedural 3D meshes, idle/eruption animations, hit flashes, and runtime physics descriptors
 * for both teams' selected physical arena modifiers.
 */
export class ArenaModifiers {
  public readonly group = new THREE.Group();

  private homeModId: ArenaModifierId = 'none';
  private awayModId: ArenaModifierId = 'none';
  private homeModSpec: ArenaModifierSpec | null = null;
  private awayModSpec: ArenaModifierSpec | null = null;
  private activeShape: MatchRinkShape | null = null;
  private kickers: WorldKicker[] = [];
  private obstacles: WorldObstacle[] = [];
  private kickerVisuals: KickerVisual[] = [];
  private obstacleVisuals: ObstacleVisual[] = [];
  private elapsed = 0;

  // Shared reusable geometries to avoid churn
  private readonly chevronGeo = new THREE.PlaneGeometry(0.45, 0.9);
  private readonly ringGeo = new THREE.RingGeometry(0.75, 0.95, 24);
  private readonly prismGeo = new THREE.OctahedronGeometry(0.54, 0);
  private readonly crystalBaseGeo = new THREE.CylinderGeometry(0.55, 0.68, 0.24, 8);
  private readonly boulderGeo = new THREE.DodecahedronGeometry(0.78, 1);
  private readonly bellDomeGeo = new THREE.SphereGeometry(0.68, 16, 12, 0, Math.PI * 2, 0, Math.PI * 0.68);
  private readonly bellBaseGeo = new THREE.CylinderGeometry(0.74, 0.78, 0.26, 20);
  private readonly pillarGeo = new THREE.CylinderGeometry(0.56, 0.62, 1.0, 14);
  private readonly shieldGeo = new THREE.CylinderGeometry(0.46, 0.46, 0.1, 14);
  private readonly bossGeo = new THREE.SphereGeometry(0.14, 10, 8);
  private readonly springCoilGeo = new THREE.TorusGeometry(0.65, 0.08, 8, 18);
  private readonly ventPoolGeo = new THREE.CircleGeometry(0.68, 16);

  private readonly sharedGeos = new Set<THREE.BufferGeometry>([
    this.chevronGeo,
    this.ringGeo,
    this.prismGeo,
    this.crystalBaseGeo,
    this.boulderGeo,
    this.bellDomeGeo,
    this.bellBaseGeo,
    this.pillarGeo,
    this.shieldGeo,
    this.bossGeo,
    this.springCoilGeo,
    this.ventPoolGeo,
  ]);

  constructor() {
    this.ringGeo.rotateX(-Math.PI / 2);
    this.chevronGeo.rotateX(-Math.PI / 2);
    this.springCoilGeo.rotateX(-Math.PI / 2);
    this.ventPoolGeo.rotateX(-Math.PI / 2);
    this.shieldGeo.rotateZ(Math.PI / 2);
  }

  public getHomeModifierId(): ArenaModifierId {
    return this.homeModId;
  }

  public getAwayModifierId(): ArenaModifierId {
    return this.awayModId;
  }

  public getActiveShape(): MatchRinkShape | null {
    return this.activeShape;
  }

  public getKickers(): readonly WorldKicker[] {
    return this.kickers;
  }

  public getObstacles(): readonly WorldObstacle[] {
    return this.obstacles;
  }

  public getActiveBannerText(): string {
    const names: string[] = [];
    if (this.homeModSpec && this.homeModSpec.id !== 'none') names.push(this.homeModSpec.name);
    if (this.awayModSpec && this.awayModSpec.id !== 'none') names.push(this.awayModSpec.name);
    return names.join(' × ');
  }

  /** Rebuilds all active modifier meshes & physics descriptors when selection changes. */
  public configure(homeModId: ArenaModifierId, awayModId: ArenaModifierId): boolean {
    if (this.homeModId === homeModId && this.awayModId === awayModId && this.activeShape !== null) {
      return false;
    }
    this.homeModId = homeModId;
    this.awayModId = awayModId;
    this.clearMeshes();

    const resolved = resolveMatchModifierSpecs(homeModId, awayModId);
    this.homeModSpec = resolved.homeMod;
    this.awayModSpec = resolved.awayMod;
    this.activeShape = resolved.shape;
    this.kickers = resolved.kickers;
    this.obstacles = resolved.obstacles;
    this.elapsed = 0;

    for (const k of this.kickers) {
      const vis = this.buildKickerVisual(k);
      this.kickerVisuals.push(vis);
      this.group.add(vis.root);
    }
    for (const o of this.obstacles) {
      const vis = this.buildObstacleVisual(o);
      this.obstacleVisuals.push(vis);
      this.group.add(vis.root);
    }
    return true;
  }

  public resetTimers(): void {
    this.elapsed = 0;
    for (const kv of this.kickerVisuals) {
      kv.spec.eruptionActive = false;
      kv.spec.eruptionTelegraph = false;
      kv.spec.pulse = 0;
      kv.burstTimer = 0;
      kv.wasErupting = false;
    }
    for (const ov of this.obstacleVisuals) {
      ov.spec.flash = 0;
    }
  }

  public appendSolidObstacles(out: StickObstacle[]): void {
    const iceY = RINK_DIMENSIONS.iceY;
    for (let i = 0; i < this.obstacles.length; i++) {
      const o = this.obstacles[i];
      out.push({
        x: o.x,
        z: o.z,
        radius: o.radius + 0.04,
        maxY: iceY + o.height,
        id: o.id,
      });
    }
  }

  public triggerKickerLaunch(kickerId: string, hazards?: HazardsAndVFX): void {
    const kv = this.kickerVisuals.find((v) => v.spec.id === kickerId);
    if (!kv) return;
    kv.spec.pulse = 1.0;
    if (!hazards) return;
    const { x, z, color, kind } = kv.spec;
    if (kind === 'spring_pad') {
      hazards.spawnRingBurst(x, z, '#ffe066', 2.4, 0.42, 2);
      hazards.spawnSparks(x, RINK_DIMENSIONS.iceY + 0.45, z, '#ffd166', 10, 6.0);
    } else if (kind === 'aurora_ridge') {
      hazards.spawnRingBurst(x, z, '#46f2b5', 2.3, 0.36, 1);
      hazards.spawnSparks(x, RINK_DIMENSIONS.iceY + 0.4, z, '#64ffd6', 8, 5.4);
    } else if (kind === 'geyser') {
      hazards.spawnSteamCloud(x, z, 1.4, 7, '#d6ff9e');
      hazards.spawnRingBurst(x, z, '#a8ff38', 2.6, 0.45, 2);
    } else {
      hazards.spawnSteamCloud(x, z, 1.1, 5, '#ffeede');
      hazards.spawnRingBurst(x, z, color, 2.0, 0.35, 1);
    }
  }

  public triggerObstacleHit(
    obstacleId: string,
    contactX: number,
    contactZ: number,
    intensity: number,
    hazards?: HazardsAndVFX
  ): void {
    const ov = this.obstacleVisuals.find((v) => v.spec.id === obstacleId);
    if (!ov) return;
    ov.spec.flash = Math.min(1.0, Math.max(ov.spec.flash, 0.55 + intensity * 0.45));
    if (!hazards) return;
    const y = RINK_DIMENSIONS.iceY + 0.55;
    if (ov.spec.kind === 'prism') {
      hazards.spawnSparks(contactX, y, contactZ, '#6ef7ff', 10, 6.2);
      hazards.spawnRingBurst(ov.spec.x, ov.spec.z, '#9e78ff', 2.1, 0.32, 1);
    } else if (ov.spec.kind === 'bell') {
      hazards.spawnSparks(contactX, y, contactZ, '#ffd95e', 12, 6.5);
      hazards.spawnRingBurst(ov.spec.x, ov.spec.z, '#ffcf54', 2.4, 0.38, 1);
    } else if (ov.spec.kind === 'boulder') {
      hazards.spawnSparks(contactX, y, contactZ, '#9af538', 7, 4.2);
    } else {
      hazards.spawnSparks(contactX, y, contactZ, '#ffd29a', 6, 4.0);
    }
  }

  public update(delta: number, hazards?: HazardsAndVFX, lowQuality = false): void {
    this.elapsed += delta;
    const iceY = RINK_DIMENSIONS.iceY;

    for (const kv of this.kickerVisuals) {
      const k = kv.spec;
      if (k.pulse > 0) {
        k.pulse = Math.max(0, kv.spec.pulse - delta * 3.4);
      }

      // Spring pad animated pop/rebound
      if (kv.springTop) {
        const bounce = k.pulse > 0 ? Math.sin(k.pulse * Math.PI * 2.5) * 0.24 * k.pulse : 0;
        kv.springTop.position.y = k.height + bounce;
      }

      // Flowing chevron glow wave
      for (let i = 0; i < kv.chevronMats.length; i++) {
        const phase = this.elapsed * 4.5 - i * 1.1;
        const glow = 0.45 + 0.55 * (0.5 + 0.5 * Math.sin(phase));
        kv.chevronMats[i].opacity = Math.min(1, glow + k.pulse * 0.4);
      }

      // Periodic Geyser eruption cycle (10s period: 1.0s telegraph -> 1.1s eruption)
      if (k.kind === 'geyser' && k.periodicBurstSec > 0) {
        kv.burstTimer = (kv.burstTimer + delta) % k.periodicBurstSec;
        const t = kv.burstTimer;
        k.eruptionTelegraph = t >= k.periodicBurstSec - 1.1 && t < k.periodicBurstSec;
        k.eruptionActive = t >= 0 && t < 1.1;
        if (k.eruptionActive && !kv.wasErupting && hazards) {
          hazards.spawnSteamCloud(k.x, k.z, 1.5, lowQuality ? 4 : 9, '#cfff75');
          hazards.spawnRingBurst(k.x, k.z, '#aaff2b', 3.0, 0.55, 2);
        }
        kv.wasErupting = k.eruptionActive;

        if (kv.glowMat) {
          if (k.eruptionActive) {
            kv.glowMat.color.set('#d8ff4f');
            kv.glowMat.opacity = 0.92;
          } else if (k.eruptionTelegraph) {
            kv.glowMat.color.set('#9cf52c');
            kv.glowMat.opacity = 0.5 + 0.4 * Math.sin(this.elapsed * 22);
          } else {
            kv.glowMat.color.set('#6da82a');
            kv.glowMat.opacity = 0.42 + 0.14 * Math.sin(this.elapsed * 3.5);
          }
        }
      }

      // Ambient steam puffs on sauna kickers & geysers
      if ((k.kind === 'wood_ramp' || k.kind === 'geyser') && hazards && !lowQuality) {
        kv.steamTimer -= delta;
        if (kv.steamTimer <= 0) {
          kv.steamTimer = k.eruptionTelegraph ? 0.25 : 1.45 + Math.random() * 0.7;
          hazards.spawnSteamCloud(
            k.x + k.dirX * (k.length * 0.25),
            k.z + k.dirZ * (k.length * 0.25),
            0.55,
            k.eruptionTelegraph ? 3 : 2,
            k.kind === 'geyser' ? '#caff80' : '#fff3e6'
          );
        }
      }
    }

    for (const ov of this.obstacleVisuals) {
      const o = ov.spec;
      if (o.flash > 0) {
        o.flash = Math.max(0, o.flash - delta * 3.2);
      }

      // Subtle squash/punch scale on bumper hits
      const punch = o.flash > 0 ? 1 + Math.sin(o.flash * Math.PI) * 0.16 : 1;
      ov.root.scale.set(
        ov.baseScale.x * punch,
        ov.baseScale.y * (1 + (punch - 1) * 0.4),
        ov.baseScale.z * punch
      );

      if (ov.spinner) {
        ov.spinner.rotation.y += delta * (1.6 + o.flash * 6.0);
        ov.spinner.position.y = iceY + 0.88 + Math.sin(this.elapsed * 2.6 + o.x) * 0.09;
      }
      if (ov.ringMat) {
        ov.ringMat.opacity = Math.min(1, 0.28 + o.flash * 0.72);
      }
      if (ov.accentMat) {
        ov.accentMat.emissiveIntensity = (o.kind === 'prism' ? 0.75 : 0.28) + o.flash * 2.2;
      }
    }
  }

  private buildKickerVisual(k: WorldKicker): KickerVisual {
    const root = new THREE.Group();
    const iceY = RINK_DIMENSIONS.iceY;
    root.position.set(k.x, iceY, k.z);
    // Note: in Three.js, rotating around +Y by -yaw maps local +X to (cos(yaw), 0, sin(yaw))
    root.rotation.y = -k.yaw;

    const chevronMats: THREE.MeshBasicMaterial[] = [];
    let springTop: THREE.Object3D | undefined;
    let glowMat: THREE.MeshBasicMaterial | undefined;

    if (k.kind === 'spring_pad') {
      // Wrapped-gift springboard pad
      const baseMat = new THREE.MeshStandardMaterial({
        color: '#b82534',
        roughness: 0.45,
        metalness: 0.12,
      });
      const base = new THREE.Mesh(
        new THREE.BoxGeometry(k.length * 0.92, 0.12, k.width * 0.92),
        baseMat
      );
      base.position.y = 0.06;
      base.receiveShadow = true;
      root.add(base);

      const coilMat = new THREE.MeshStandardMaterial({
        color: '#e6ebf2',
        metalness: 0.85,
        roughness: 0.22,
      });
      for (let i = 0; i < 2; i++) {
        const coil = new THREE.Mesh(this.springCoilGeo, coilMat);
        coil.position.y = 0.14 + i * 0.1;
        coil.scale.setScalar(0.85);
        root.add(coil);
      }

      const topGroup = new THREE.Group();
      topGroup.position.y = k.height;
      const topMat = new THREE.MeshStandardMaterial({
        color: k.color,
        emissive: '#ff9d2e',
        emissiveIntensity: 0.2,
        roughness: 0.35,
      });
      const topPlate = new THREE.Mesh(new THREE.BoxGeometry(k.length, 0.12, k.width), topMat);
      topPlate.castShadow = true;
      topPlate.receiveShadow = true;
      topGroup.add(topPlate);

      const ribbonMat = new THREE.MeshStandardMaterial({
        color: '#ffd659',
        emissive: '#ffb82e',
        emissiveIntensity: 0.25,
        roughness: 0.28,
        metalness: 0.55,
      });
      const ribA = new THREE.Mesh(new THREE.BoxGeometry(k.length + 0.04, 0.135, 0.36), ribbonMat);
      const ribB = new THREE.Mesh(new THREE.BoxGeometry(0.36, 0.135, k.width + 0.04), ribbonMat);
      topGroup.add(ribA, ribB);
      root.add(topGroup);
      springTop = topGroup;
    } else {
      // Wedge launch ramp (wood_ramp, aurora_ridge, geyser)
      const wedgeGeo = buildWedgeGeometry(k.length, k.width, k.height);
      const bodyColor =
        k.kind === 'wood_ramp'
          ? '#a86b35'
          : k.kind === 'aurora_ridge'
          ? '#d6f4ff'
          : '#5a6e42';
      const wedgeMat = new THREE.MeshStandardMaterial({
        color: bodyColor,
        roughness: k.kind === 'aurora_ridge' ? 0.28 : 0.72,
        metalness: k.kind === 'aurora_ridge' ? 0.15 : 0.06,
      });
      const wedge = new THREE.Mesh(wedgeGeo, wedgeMat);
      wedge.castShadow = true;
      wedge.receiveShadow = true;
      root.add(wedge);

      // Glowing side rails for instant visual clarity from broadcast cam
      const railGeo = buildWedgeGeometry(k.length, 0.14, k.height + 0.06);
      const railMat = new THREE.MeshStandardMaterial({
        color: k.color,
        emissive: k.color,
        emissiveIntensity: k.kind === 'aurora_ridge' ? 0.85 : 0.45,
        roughness: 0.3,
      });
      const railL = new THREE.Mesh(railGeo, railMat);
      railL.position.z = -k.width * 0.5 - 0.05;
      const railR = new THREE.Mesh(railGeo, railMat);
      railR.position.z = k.width * 0.5 + 0.05;
      root.add(railL, railR);

      // Animated directional chevron pads sloping along the wedge face
      const slopeAng = Math.atan2(k.height, k.length);
      for (let i = 0; i < 3; i++) {
        const mat = new THREE.MeshBasicMaterial({
          color: k.kind === 'geyser' ? '#c8ff4a' : k.kind === 'aurora_ridge' ? '#70ffe2' : '#ffe394',
          transparent: true,
          opacity: 0.75,
          side: THREE.DoubleSide,
          depthWrite: false,
        });
        chevronMats.push(mat);
        const strip = new THREE.Mesh(this.chevronGeo, mat);
        const frac = 0.24 + i * 0.26;
        strip.position.set(
          -k.length * 0.5 + k.length * frac,
          k.height * frac + 0.025,
          0
        );
        strip.rotation.z = slopeAng;
        root.add(strip);
      }

      if (k.kind === 'geyser') {
        glowMat = new THREE.MeshBasicMaterial({
          color: '#6da82a',
          transparent: true,
          opacity: 0.5,
          depthWrite: false,
        });
        const vent = new THREE.Mesh(this.ventPoolGeo, glowMat);
        vent.position.set(k.length * 0.28, k.height * 0.78 + 0.04, 0);
        vent.scale.setScalar(k.width * 0.26);
        vent.rotation.z = slopeAng;
        root.add(vent);
      }
    }

    // Subtle ground glow ring under every kicker so shadows & readability pop
    const groundMat = new THREE.MeshBasicMaterial({
      color: k.color,
      transparent: true,
      opacity: 0.24,
      depthWrite: false,
    });
    const groundRing = new THREE.Mesh(this.ringGeo, groundMat);
    groundRing.position.y = 0.015;
    groundRing.scale.set(k.length * 0.62, 1, k.width * 0.62);
    root.add(groundRing);

    return {
      spec: k,
      root,
      springTop,
      glowMat,
      chevronMats,
      steamTimer: 0.6 + Math.random() * 0.8,
      burstTimer: k.kind === 'geyser' ? 3.5 : 0,
      wasErupting: false,
    };
  }

  private buildObstacleVisual(o: WorldObstacle): ObstacleVisual {
    const root = new THREE.Group();
    const iceY = RINK_DIMENSIONS.iceY;
    root.position.set(o.x, iceY, o.z);

    let spinner: THREE.Object3D | undefined;
    const ringMat = new THREE.MeshBasicMaterial({
      color: o.accentColor,
      transparent: true,
      opacity: 0.34,
      depthWrite: false,
    });
    const ring = new THREE.Mesh(this.ringGeo, ringMat);
    ring.position.y = 0.018;
    ring.scale.setScalar(o.radius * 1.32);
    root.add(ring);

    let accentMat: THREE.MeshStandardMaterial | undefined;

    if (o.kind === 'timber') {
      // Nordic Shield-Wall Bollard
      const postMat = new THREE.MeshStandardMaterial({
        color: o.color,
        roughness: 0.78,
        metalness: 0.08,
      });
      const post = new THREE.Mesh(this.pillarGeo, postMat);
      post.scale.set(o.radius / 0.6, o.height, o.radius / 0.6);
      post.position.y = o.height * 0.5;
      post.castShadow = true;
      post.receiveShadow = true;
      root.add(post);

      accentMat = new THREE.MeshStandardMaterial({
        color: o.accentColor,
        emissive: o.accentColor,
        emissiveIntensity: 0.25,
        roughness: 0.35,
        metalness: 0.68,
      });
      for (const sx of [-1, 1]) {
        const shield = new THREE.Mesh(this.shieldGeo, accentMat);
        shield.position.set(sx * (o.radius - 0.03), o.height * 0.56, 0);
        shield.castShadow = true;
        root.add(shield);
        const boss = new THREE.Mesh(this.bossGeo, accentMat);
        boss.position.set(sx * (o.radius + 0.05), o.height * 0.56, 0);
        root.add(boss);
      }
    } else if (o.kind === 'prism') {
      // Sápmi Aurora Prism Bouncer
      const baseMat = new THREE.MeshStandardMaterial({
        color: '#2d3f54',
        roughness: 0.68,
        metalness: 0.25,
      });
      const base = new THREE.Mesh(this.crystalBaseGeo, baseMat);
      base.position.y = 0.12;
      base.castShadow = true;
      base.receiveShadow = true;
      root.add(base);

      accentMat = new THREE.MeshStandardMaterial({
        color: o.color,
        emissive: o.color,
        emissiveIntensity: 0.75,
        roughness: 0.15,
        metalness: 0.3,
        transparent: true,
        opacity: 0.9,
      });
      const prism = new THREE.Mesh(this.prismGeo, accentMat);
      prism.position.y = iceY + 0.88;
      prism.scale.set(o.radius / 0.54, 1.35, o.radius / 0.54);
      prism.castShadow = true;
      root.add(prism);
      spinner = prism;
    } else if (o.kind === 'bell') {
      // Santa Chimney Bumper Bell
      const baseMat = new THREE.MeshStandardMaterial({
        color: o.accentColor,
        roughness: 0.42,
        metalness: 0.15,
      });
      const base = new THREE.Mesh(this.bellBaseGeo, baseMat);
      base.position.y = 0.13;
      base.scale.set(o.radius / 0.72, 1, o.radius / 0.72);
      base.castShadow = true;
      base.receiveShadow = true;
      root.add(base);

      accentMat = new THREE.MeshStandardMaterial({
        color: o.color,
        emissive: o.color,
        emissiveIntensity: 0.28,
        roughness: 0.22,
        metalness: 0.82,
      });
      const dome = new THREE.Mesh(this.bellDomeGeo, accentMat);
      dome.position.y = 0.26;
      dome.scale.set(o.radius / 0.68, 1.12, o.radius / 0.68);
      dome.castShadow = true;
      root.add(dome);
    } else {
      // Troll Moss-Rock Divider
      const rockMat = new THREE.MeshStandardMaterial({
        color: o.color,
        roughness: 0.92,
        metalness: 0.04,
      });
      const rock = new THREE.Mesh(this.boulderGeo, rockMat);
      rock.scale.set(o.radius / 0.74, (o.height / 1.0) * 0.78, o.radius / 0.74);
      rock.position.y = o.height * 0.42;
      rock.rotation.set(0.25, o.x * 0.4, 0.15);
      rock.castShadow = true;
      rock.receiveShadow = true;
      root.add(rock);

      accentMat = new THREE.MeshStandardMaterial({
        color: o.accentColor,
        emissive: o.accentColor,
        emissiveIntensity: 0.22,
        roughness: 0.95,
      });
      const mossCap = new THREE.Mesh(this.bellBaseGeo, accentMat);
      mossCap.scale.set(o.radius * 0.72, 0.42, o.radius * 0.72);
      mossCap.position.y = o.height * 0.72;
      root.add(mossCap);
    }

    return {
      spec: o,
      root,
      spinner,
      ringMat,
      accentMat,
      baseScale: new THREE.Vector3(1, 1, 1),
    };
  }

  private clearMeshes(): void {
    this.group.traverse((obj) => {
      if ((obj as THREE.Mesh).isMesh) {
        const mesh = obj as THREE.Mesh;
        if (mesh.geometry && !this.sharedGeos.has(mesh.geometry)) {
          mesh.geometry.dispose();
        }
        const m = mesh.material;
        if (m && !Array.isArray(m)) {
          m.dispose();
        }
      }
    });
    this.group.clear();
    this.kickerVisuals = [];
    this.obstacleVisuals = [];
    this.kickers = [];
    this.obstacles = [];
  }

  public dispose(): void {
    this.clearMeshes();
    for (const g of this.sharedGeos) g.dispose();
  }
}
