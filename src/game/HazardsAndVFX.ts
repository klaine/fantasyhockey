import * as THREE from 'three';
import { MATCH_CONFIG, RINK_DIMENSIONS } from '../config/settings';
import { resolveRinkBounds, resolveSkaterGoalCageCollision, type StickObstacle } from './Physics';
import type { IceModifierSample, Skater } from './Skater';

export type IcePatchKind = 'frost_ribbon' | 'molasses' | 'mucus' | 'snot_slush' | 'stink_cloud';

export type ReplayVfxEvent =
  | { kind: 'clear' }
  | { kind: 'melt_patches'; side: 'home' | 'away'; cx: number; cz: number; radius: number }
  | {
      kind: 'ice_patch';
      patchKind: IcePatchKind;
      ownerSide: 'home' | 'away';
      x: number;
      z: number;
      radius: number;
      duration: number;
    }
  | {
      kind: 'gift_barrage';
      ownerSide: 'home' | 'away';
      positions: Array<{ x: number; z: number }>;
    }
  | { kind: 'consume_gift'; x: number; z: number; isFriendly: boolean }
  | { kind: 'reindeer'; ownerSide: 'home' | 'away' }
  | { kind: 'sleigh'; ownerSide: 'home' | 'away' }
  | { kind: 'stinky_fish'; x: number; z: number; duration: number; ownerSide: 'home' | 'away' }
  | { kind: 'decoy_puck'; x: number; z: number; vx: number; vz: number }
  | {
      kind: 'ring_burst';
      x: number;
      z: number;
      color: string;
      maxScale: number;
      life: number;
      count: number;
      yOffset: number;
    }
  | {
      kind: 'tether';
      fromX: number;
      fromY: number;
      fromZ: number;
      toX: number;
      toY: number;
      toZ: number;
      color: string;
      life: number;
      radius: number;
      withLoop: boolean;
    }
  | {
      kind: 'energy_pillar';
      x: number;
      z: number;
      color: string;
      radius: number;
      maxHeight: number;
      life: number;
    }
  | {
      kind: 'directional_cone';
      x: number;
      z: number;
      yaw: number;
      color: string;
      maxLen: number;
      width: number;
      life: number;
    }
  | { kind: 'steam_cloud'; x: number; z: number; spread: number; count: number; color: string }
  | { kind: 'jingle_bells'; x: number; z: number; count: number }
  | { kind: 'afterimage'; x: number; z: number; yaw: number; color: string }
  | { kind: 'firework_burst'; x: number; y: number; z: number; primary: string }
  | { kind: 'quake'; x: number; z: number }
  | {
      kind: 'sparks';
      x: number;
      y: number;
      z: number;
      color: string;
      count: number;
      speed: number;
      gravity: number;
    }
  | { kind: 'goal_light'; netSide: 'west' | 'east'; duration: number };

export interface ActiveCoachVfxContext {
  windForceX: number;
  auroraActive: boolean;
  drumbeatSide: 'home' | 'away' | null;
  refCharmActive: boolean;
  refX: number;
  refZ: number;
}

interface IcePatch {
  kind: IcePatchKind;
  ownerSide: 'home' | 'away';
  x: number;
  z: number;
  radius: number;
  timer: number;
  maxTimer: number;
  group: THREE.Group;
  phase: number;
  bubbleAccum: number;
}

interface GiftBoxEntity {
  ownerSide: 'home' | 'away';
  startX: number;
  startZ: number;
  x: number;
  z: number;
  dropProgress: number; // 0..1 parabolic drop from sky
  timer: number;
  mesh: THREE.Group;
}

interface RingBurst {
  mesh: THREE.Mesh;
  age: number;
  life: number;
  maxScale: number;
  startOpacity: number;
  delay: number;
  follow?: THREE.Vector3;
}

interface EnergyBeam {
  group: THREE.Group;
  age: number;
  life: number;
}

interface EnergyPillar {
  mesh: THREE.Mesh;
  age: number;
  life: number;
  maxHeight: number;
}

interface DirectionalConeVfx {
  group: THREE.Group;
  age: number;
  life: number;
  maxLen: number;
}

interface FloatingPropVfx {
  mesh: THREE.Object3D;
  vel: THREE.Vector3;
  rotVel: THREE.Vector3;
  gravity: number;
  growRate: number;
  age: number;
  life: number;
  baseOpacity: number;
}

interface SparkParticle {
  mesh: THREE.Mesh;
  vel: THREE.Vector3;
  age: number;
  life: number;
  gravity: number;
}

interface DecoyPuck {
  pos: THREE.Vector3;
  vel: THREE.Vector3;
  timer: number;
  group: THREE.Group;
  trailAccum: number;
}

interface ReindeerRunner {
  mesh: THREE.Group;
  legs: THREE.Object3D[];
  x: number;
  z: number;
  speedX: number;
  phase: number;
  sparkAccum: number;
}

interface WindStreak {
  mesh: THREE.Mesh;
  x: number;
  y: number;
  z: number;
  speed: number;
}

function buildSpectralReindeer(): { group: THREE.Group; legs: THREE.Object3D[] } {
  const g = new THREE.Group();
  const bodyMat = new THREE.MeshBasicMaterial({
    color: '#64ffd6',
    transparent: true,
    opacity: 0.82,
    depthWrite: false,
  });
  const glowMat = new THREE.MeshBasicMaterial({
    color: '#c4fff0',
    transparent: true,
    opacity: 0.92,
    depthWrite: false,
  });

  // Sleek sculpted torso, chest, haunch, neck & head
  const body = new THREE.Mesh(new THREE.CapsuleGeometry(0.24, 0.92, 6, 10), bodyMat);
  body.rotation.z = Math.PI / 2;
  body.position.set(0, 1.08, 0);

  const neck = new THREE.Mesh(new THREE.CylinderGeometry(0.11, 0.17, 0.62, 8), bodyMat);
  neck.position.set(0.62, 1.44, 0);
  neck.rotation.z = -0.38;

  const head = new THREE.Mesh(new THREE.CapsuleGeometry(0.11, 0.24, 5, 8), glowMat);
  head.rotation.z = Math.PI / 2 - 0.15;
  head.position.set(0.86, 1.68, 0);

  const tail = new THREE.Mesh(new THREE.ConeGeometry(0.08, 0.28, 6), glowMat);
  tail.position.set(-0.68, 1.18, 0);
  tail.rotation.z = 0.85;

  g.add(body, neck, head, tail);

  // Branching radiant spirit antlers
  for (const sz of [-0.12, 0.12]) {
    const main = new THREE.Mesh(new THREE.ConeGeometry(0.045, 0.68, 5), glowMat);
    main.position.set(0.76, 2.04, sz);
    main.rotation.x = sz * 3.4;
    main.rotation.z = 0.22;
    const tine = new THREE.Mesh(new THREE.ConeGeometry(0.03, 0.34, 5), glowMat);
    tine.position.set(0.86, 2.16, sz * 1.65);
    tine.rotation.x = sz * 2.2;
    tine.rotation.z = -0.42;
    g.add(main, tine);
  }

  // 4 articulated galloping legs
  const legs: THREE.Object3D[] = [];
  const legGeo = new THREE.CylinderGeometry(0.055, 0.04, 0.86, 6);
  legGeo.translate(0, -0.43, 0);
  for (const sx of [-0.44, 0.44]) {
    for (const sz of [-0.14, 0.14]) {
      const leg = new THREE.Mesh(legGeo, bodyMat);
      leg.position.set(sx, 0.92, sz);
      g.add(leg);
      legs.push(leg);
    }
  }

  // Subtle aurora trail ribbon behind hooves
  const wake = new THREE.Mesh(
    new THREE.PlaneGeometry(1.9, 0.52),
    new THREE.MeshBasicMaterial({
      color: '#52ffe0',
      transparent: true,
      opacity: 0.35,
      depthWrite: false,
      side: THREE.DoubleSide,
    })
  );
  wake.rotation.x = -Math.PI / 2;
  wake.position.set(-1.1, 0.06, 0);
  g.add(wake);

  return { group: g, legs };
}

function buildMiniSantaSleigh(): THREE.Group {
  const g = new THREE.Group();
  const redMat = new THREE.MeshStandardMaterial({
    color: '#d41c2c',
    emissive: '#ff4238',
    emissiveIntensity: 0.85,
    roughness: 0.32,
  });
  const goldMat = new THREE.MeshStandardMaterial({
    color: '#ffdf70',
    emissive: '#ffba38',
    emissiveIntensity: 1.65,
    metalness: 0.72,
    roughness: 0.22,
  });
  const glowLampMat = new THREE.MeshBasicMaterial({ color: '#fff3a8' });

  // Sleigh hull & curved backrest
  const hull = new THREE.Mesh(new THREE.BoxGeometry(2.55, 0.78, 1.38), redMat);
  hull.position.y = 0.56;
  const backrest = new THREE.Mesh(new THREE.BoxGeometry(0.32, 0.72, 1.4), redMat);
  backrest.position.set(-1.15, 1.05, 0);
  backrest.rotation.z = 0.25;
  const trim = new THREE.Mesh(new THREE.BoxGeometry(2.65, 0.12, 1.46), goldMat);
  trim.position.y = 0.94;
  g.add(hull, backrest, trim);

  // Overflowing toy sack
  const sack = new THREE.Mesh(
    new THREE.SphereGeometry(0.62, 10, 8),
    new THREE.MeshStandardMaterial({ color: '#8f5d32', roughness: 0.85 })
  );
  sack.position.set(-0.55, 1.18, 0);
  sack.scale.set(1.1, 0.95, 1.0);
  g.add(sack);

  // Gleaming golden sleigh runners + curled front tips + lanterns
  for (const sz of [-0.66, 0.66]) {
    const runner = new THREE.Mesh(new THREE.BoxGeometry(3.2, 0.11, 0.11), goldMat);
    runner.position.set(0.2, 0.08, sz);
    const curl = new THREE.Mesh(new THREE.TorusGeometry(0.24, 0.055, 6, 12, Math.PI), goldMat);
    curl.position.set(1.8, 0.32, sz);
    curl.rotation.z = -Math.PI / 2;
    const lamp = new THREE.Mesh(new THREE.SphereGeometry(0.14, 8, 8), glowLampMat);
    lamp.position.set(1.32, 0.92, sz * 0.85);
    g.add(runner, curl, lamp);
  }

  // Twin glowing lead reindeer out front with Rudolph's blazing red nose!
  for (let i = 0; i < 2; i++) {
    const { group: deer } = buildSpectralReindeer();
    deer.position.set(2.85 + i * 1.6, -0.25, i === 0 ? -0.35 : 0.35);
    deer.scale.setScalar(0.74);
    g.add(deer);
  }
  const nose = new THREE.Mesh(
    new THREE.SphereGeometry(0.14, 8, 8),
    new THREE.MeshBasicMaterial({ color: '#ff2828' })
  );
  nose.position.set(5.15, 1.02, 0.35);
  g.add(nose);

  return g;
}

export class HazardsAndVFX {
  public readonly group = new THREE.Group();

  private readonly patches: IcePatch[] = [];
  private readonly gifts: GiftBoxEntity[] = [];
  private readonly rings: RingBurst[] = [];
  private readonly beams: EnergyBeam[] = [];
  private readonly pillars: EnergyPillar[] = [];
  private readonly cones: DirectionalConeVfx[] = [];
  private readonly props: FloatingPropVfx[] = [];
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

  // Stinky Fish prop for Troll Referee distraction (with parabolic toss + orbiting flies!)
  private readonly stinkyFishGroup: THREE.Group;
  private readonly fishFlies: THREE.Group;
  private stinkyFishTimer = 0;
  private fishDropProgress = 1;
  private readonly fishStart = new THREE.Vector3();
  private readonly fishTarget = new THREE.Vector3();

  // Rink-wide Coach Spell ambient VFX
  private readonly windStreaks: WindStreak[] = [];
  private readonly auroraCurtains: THREE.Mesh[] = [];
  private readonly refCharmHalo: THREE.Group;
  private drumPulseAccum = 0;

  // Shared geometries for high performance
  private readonly sparkGeo = new THREE.OctahedronGeometry(0.11, 0);
  private readonly puffGeo = new THREE.SphereGeometry(0.45, 10, 8);
  private readonly iceChunkGeo = new THREE.DodecahedronGeometry(0.18, 0);
  private readonly ringGeo = (() => {
    const g = new THREE.RingGeometry(0.7, 1.0, 32);
    g.rotateX(-Math.PI / 2);
    return g;
  })();
  private readonly discGeo = (() => {
    const g = new THREE.CircleGeometry(1, 24);
    g.rotateX(-Math.PI / 2);
    return g;
  })();
  private readonly bellGeo = new THREE.SphereGeometry(0.17, 8, 8);
  private readonly sharedGeoSet: Set<THREE.BufferGeometry>;
  private readonly sparkMatCache = new Map<string, THREE.MeshBasicMaterial>();
  private readonly sparkMatSet = new Set<THREE.Material>();
  private readonly reindeerHitCooldown = new Map<string, number>();
  private readonly iceCarveGeo = (() => {
    const g = new THREE.PlaneGeometry(0.11, 1.0);
    g.rotateX(-Math.PI / 2);
    return g;
  })();
  private readonly iceCarves: { mesh: THREE.Mesh; mat: THREE.MeshBasicMaterial; age: number; life: number }[] = [];
  private iceCarveCursor = 0;
  private readonly tmpIceSample: IceModifierSample = {
    speedMult: 1.0,
    gripMult: 1.0,
    slipSpin: false,
    windX: 0,
    windZ: 0,
  };

  private readonly tmpVecA = new THREE.Vector3();
  private readonly tmpVecB = new THREE.Vector3();

  public eventRecorder: ((ev: ReplayVfxEvent) => void) | null = null;
  private suppressRecording = false;

  private recordEmit(ev: ReplayVfxEvent): void {
    if (this.eventRecorder && !this.suppressRecording) {
      this.eventRecorder(ev);
    }
  }

  constructor() {
    this.sharedGeoSet = new Set([
      this.sparkGeo,
      this.puffGeo,
      this.iceChunkGeo,
      this.ringGeo,
      this.discGeo,
      this.bellGeo,
      this.iceCarveGeo,
    ]);
    this.sleighGroup = buildMiniSantaSleigh();
    this.sleighGroup.visible = false;
    this.group.add(this.sleighGroup);

    // Build comical glowing stinky herring fish + orbiting buzzing green flies
    this.stinkyFishGroup = new THREE.Group();
    const fishMat = new THREE.MeshStandardMaterial({
      color: '#7da85c',
      emissive: '#76e026',
      emissiveIntensity: 1.05,
      roughness: 0.28,
    });
    const body = new THREE.Mesh(new THREE.SphereGeometry(0.32, 10, 8), fishMat);
    body.scale.set(1.85, 0.48, 0.72);
    const tail = new THREE.Mesh(new THREE.ConeGeometry(0.24, 0.36, 6), fishMat);
    tail.rotation.z = Math.PI / 2;
    tail.position.x = -0.62;
    const eye = new THREE.Mesh(new THREE.SphereGeometry(0.07, 6, 6), new THREE.MeshBasicMaterial({ color: '#ffffff' }));
    eye.position.set(0.38, 0.08, 0.16);
    this.stinkyFishGroup.add(body, tail, eye);

    this.fishFlies = new THREE.Group();
    const flyGeo = new THREE.SphereGeometry(0.055, 6, 6);
    const flyMat = new THREE.MeshBasicMaterial({ color: '#c4ff3d' });
    for (let i = 0; i < 4; i++) {
      const a = (i / 4) * Math.PI * 2;
      const fly = new THREE.Mesh(flyGeo, flyMat);
      fly.position.set(Math.cos(a) * 0.55, 0.45 + (i % 2) * 0.22, Math.sin(a) * 0.55);
      this.fishFlies.add(fly);
    }
    this.stinkyFishGroup.add(this.fishFlies);
    this.stinkyFishGroup.visible = false;
    this.group.add(this.stinkyFishGroup);

    // Pre-build reusable Arctic Tailwind wind-streak ribbons
    const windGeo = new THREE.BoxGeometry(3.8, 0.045, 0.16);
    for (let i = 0; i < 18; i++) {
      const mat = new THREE.MeshBasicMaterial({
        color: i % 2 === 0 ? '#a8ecff' : '#e6f9ff',
        transparent: true,
        opacity: 0.55,
        depthWrite: false,
      });
      const mesh = new THREE.Mesh(windGeo, mat);
      mesh.visible = false;
      this.group.add(mesh);
      this.windStreaks.push({
        mesh,
        x: (Math.random() - 0.5) * 54,
        y: RINK_DIMENSIONS.iceY + 0.55 + Math.random() * 2.8,
        z: (Math.random() - 0.5) * 24,
        speed: 22 + Math.random() * 14,
      });
    }

    // Pre-build shimmering Aurora Borealis Surge on-ice light curtains
    const curtainGeo = new THREE.PlaneGeometry(18, 7.5, 1, 1);
    for (let i = 0; i < 4; i++) {
      const mat = new THREE.MeshBasicMaterial({
        color: i % 2 === 0 ? '#46f5c0' : '#8b78ff',
        transparent: true,
        opacity: 0,
        depthWrite: false,
        side: THREE.DoubleSide,
      });
      const m = new THREE.Mesh(curtainGeo, mat);
      m.position.set(-15 + i * 10, 4.4, -4 + (i % 2) * 8);
      m.rotation.y = (i - 1.5) * 0.35;
      m.visible = false;
      this.group.add(m);
      this.auroraCurtains.push(m);
    }

    // Nice List Charm golden halo following the Referee
    this.refCharmHalo = new THREE.Group();
    const haloRing = new THREE.Mesh(
      new THREE.TorusGeometry(0.45, 0.05, 6, 20),
      new THREE.MeshBasicMaterial({ color: '#ffe478', transparent: true, opacity: 0.9, depthWrite: false })
    );
    haloRing.rotation.x = Math.PI / 2;
    this.refCharmHalo.add(haloRing);
    for (let i = 0; i < 4; i++) {
      const a = (i / 4) * Math.PI * 2;
      const st = new THREE.Mesh(this.sparkGeo, new THREE.MeshBasicMaterial({ color: '#fff0a6' }));
      st.position.set(Math.cos(a) * 0.65, -0.35, Math.sin(a) * 0.65);
      this.refCharmHalo.add(st);
    }
    this.refCharmHalo.visible = false;
    this.group.add(this.refCharmHalo);
  }

  private disposeObjectTree(root: THREE.Object3D): void {
    root.traverse((obj) => {
      const mesh = obj as THREE.Mesh;
      if (!mesh.isMesh) return;
      if (mesh.geometry && !this.sharedGeoSet.has(mesh.geometry)) {
        mesh.geometry.dispose();
      }
      const mats = Array.isArray(mesh.material) ? mesh.material : [mesh.material];
      for (const mat of mats) {
        if (!mat) continue;
        // Skip cached shared spark materials
        if (this.sparkMatSet.has(mat)) {
          continue;
        }
        mat.dispose();
      }
    });
  }

  public clearAll(recordEvent = true): void {
    if (recordEvent) this.recordEmit({ kind: 'clear' });
    for (const p of this.patches) {
      this.group.remove(p.group);
      this.disposeObjectTree(p.group);
    }
    this.patches.length = 0;
    for (const g of this.gifts) {
      this.group.remove(g.mesh);
      this.disposeObjectTree(g.mesh);
    }
    this.gifts.length = 0;
    for (const r of this.rings) {
      this.group.remove(r.mesh);
      this.disposeObjectTree(r.mesh);
    }
    this.rings.length = 0;
    for (const sp of this.sparks) this.group.remove(sp.mesh);
    this.sparks.length = 0;
    for (const r of this.reindeer) {
      this.group.remove(r.mesh);
      this.disposeObjectTree(r.mesh);
    }
    this.reindeer.length = 0;
    for (const b of this.beams) {
      this.group.remove(b.group);
      this.disposeObjectTree(b.group);
    }
    this.beams.length = 0;
    for (const pl of this.pillars) {
      this.group.remove(pl.mesh);
      this.disposeObjectTree(pl.mesh);
    }
    this.pillars.length = 0;
    for (const c of this.cones) {
      this.group.remove(c.group);
      this.disposeObjectTree(c.group);
    }
    this.cones.length = 0;
    for (const pr of this.props) {
      this.group.remove(pr.mesh);
      this.disposeObjectTree(pr.mesh);
    }
    this.props.length = 0;
    this.reindeerTimer = 0;
    this.sleighTimer = 0;
    this.sleighGroup.visible = false;
    this.stinkyFishTimer = 0;
    this.stinkyFishGroup.visible = false;
    this.refCharmHalo.visible = false;
    for (const w of this.windStreaks) w.mesh.visible = false;
    for (const c of this.auroraCurtains) c.visible = false;
    for (const sc of this.iceCarves) {
      sc.age = sc.life;
      sc.mesh.visible = false;
    }
    if (this.decoy) {
      this.group.remove(this.decoy.group);
      this.disposeObjectTree(this.decoy.group);
      this.decoy = null;
    }
  }

  /** Appends all active solid on-ice arena objects so hockey sticks deflect around them instead of clipping through. */
  public appendSolidObstacles(out: StickObstacle[]): void {
    const iceY = RINK_DIMENSIONS.iceY;
    for (let i = 0; i < this.gifts.length; i++) {
      const g = this.gifts[i];
      if (g.dropProgress < 0.85) continue;
      out.push({ x: g.x, z: g.z, radius: 0.48, maxY: iceY + 0.92, id: `gift_${i}` });
    }
    for (let i = 0; i < this.reindeer.length; i++) {
      const r = this.reindeer[i];
      out.push({ x: r.x, z: r.z, radius: 0.65, maxY: iceY + 1.8, id: `reindeer_${i}` });
    }
    if (this.stinkyFishTimer > 0 && this.stinkyFishGroup.visible && this.fishDropProgress >= 0.9) {
      out.push({
        x: this.stinkyFishGroup.position.x,
        z: this.stinkyFishGroup.position.z,
        radius: 0.45,
        maxY: iceY + 0.55,
        id: 'stinky_fish',
      });
    }
  }

  public meltEnemyPatches(cleanserSide: 'home' | 'away', cx: number, cz: number, radius: number): number {
    this.recordEmit({ kind: 'melt_patches', side: cleanserSide, cx, cz, radius });
    const prevSup = this.suppressRecording;
    this.suppressRecording = true;
    let melted = 0;
    for (let i = this.patches.length - 1; i >= 0; i--) {
      const p = this.patches[i];
      if (p.ownerSide !== cleanserSide && Math.hypot(p.x - cx, p.z - cz) <= radius + p.radius) {
        this.spawnSteamCloud(p.x, p.z, p.radius * 0.6, 5, '#ffe8cc');
        this.spawnRingBurst(p.x, p.z, '#ffbe6b', p.radius * 1.25, 0.45);
        this.group.remove(p.group);
        this.disposeObjectTree(p.group);
        this.patches.splice(i, 1);
        melted++;
      }
    }
    this.suppressRecording = prevSup;
    return melted;
  }

  public spawnIcePatch(
    kind: IcePatchKind,
    ownerSide: 'home' | 'away',
    x: number,
    z: number,
    radius: number,
    duration: number
  ): void {
    this.recordEmit({ kind: 'ice_patch', patchKind: kind, ownerSide, x, z, radius, duration });
    // Clamp center cleanly inside rounded rink boards so patches never spill outside the ice!
    this.tmpVecA.set(x, RINK_DIMENSIONS.iceY, z);
    this.tmpVecB.set(0, 0, 0);
    const margin = Math.min(radius * 0.45, 1.4);
    resolveRinkBounds(this.tmpVecA, this.tmpVecB, margin, 0, false);
    const px = this.tmpVecA.x;
    const pz = this.tmpVecA.z;

    const patchGroup = new THREE.Group();
    patchGroup.position.set(px, RINK_DIMENSIONS.iceY, pz);

    if (kind === 'stink_cloud') {
      // Multi-puff swirling 3D volumetric swamp-gas cloud!
      const coreMat = new THREE.MeshBasicMaterial({
        color: '#82d828',
        transparent: true,
        opacity: 0.36,
        depthWrite: false,
      });
      const outerMat = new THREE.MeshBasicMaterial({
        color: '#64b020',
        transparent: true,
        opacity: 0.28,
        depthWrite: false,
      });
      const centerPuff = new THREE.Mesh(this.puffGeo, coreMat);
      centerPuff.scale.set(radius * 1.15, radius * 0.62, radius * 1.15);
      centerPuff.position.y = 1.1;
      patchGroup.add(centerPuff);

      for (let i = 0; i < 5; i++) {
        const a = (i / 5) * Math.PI * 2;
        const puff = new THREE.Mesh(this.puffGeo, outerMat);
        const s = radius * (0.68 + (i % 2) * 0.16);
        puff.scale.set(s, s * 0.56, s);
        puff.position.set(Math.cos(a) * radius * 0.48, 0.92 + (i % 3) * 0.26, Math.sin(a) * radius * 0.48);
        patchGroup.add(puff);
      }

      const groundRing = new THREE.Mesh(
        this.ringGeo,
        new THREE.MeshBasicMaterial({
          color: '#a8ff3d',
          transparent: true,
          opacity: 0.48,
          depthWrite: false,
          side: THREE.DoubleSide,
        })
      );
      groundRing.scale.setScalar(radius);
      groundRing.position.y = 0.025;
      patchGroup.add(groundRing);
    } else if (kind === 'frost_ribbon') {
      // Crystalline shimmering slick-ice strip with sharp frost glint & outer ice ring
      const base = new THREE.Mesh(
        this.discGeo,
        new THREE.MeshBasicMaterial({
          color: '#7ceeff',
          transparent: true,
          opacity: 0.52,
          depthWrite: false,
        })
      );
      base.scale.setScalar(radius);
      base.position.y = 0.016;
      const rim = new THREE.Mesh(
        this.ringGeo,
        new THREE.MeshBasicMaterial({
          color: '#e0fbff',
          transparent: true,
          opacity: 0.78,
          depthWrite: false,
          side: THREE.DoubleSide,
        })
      );
      rim.scale.setScalar(radius * 1.02);
      rim.position.y = 0.022;
      patchGroup.add(base, rim);

      // Tiny crystalline ice shards sparkling along the frost patch
      const shardMat = new THREE.MeshBasicMaterial({
        color: '#c8f8ff',
        transparent: true,
        opacity: 0.85,
        depthWrite: false,
      });
      for (let i = 0; i < 3; i++) {
        const a = Math.random() * Math.PI * 2;
        const shard = new THREE.Mesh(this.sparkGeo, shardMat);
        shard.scale.set(0.7, 1.8, 0.7);
        shard.position.set(Math.cos(a) * radius * 0.55, 0.12, Math.sin(a) * radius * 0.55);
        patchGroup.add(shard);
      }
    } else if (kind === 'molasses') {
      // Glossy amber gingerbread syrup with sticky inner swirl sheen
      const base = new THREE.Mesh(
        this.discGeo,
        new THREE.MeshBasicMaterial({
          color: '#8f4710',
          transparent: true,
          opacity: 0.72,
          depthWrite: false,
        })
      );
      base.scale.setScalar(radius);
      base.position.y = 0.016;
      const swirl = new THREE.Mesh(
        this.ringGeo,
        new THREE.MeshBasicMaterial({
          color: '#d98434',
          transparent: true,
          opacity: 0.65,
          depthWrite: false,
          side: THREE.DoubleSide,
        })
      );
      swirl.scale.setScalar(radius * 0.68);
      swirl.position.y = 0.022;
      const outer = new THREE.Mesh(
        this.ringGeo,
        new THREE.MeshBasicMaterial({
          color: '#522507',
          transparent: true,
          opacity: 0.78,
          depthWrite: false,
          side: THREE.DoubleSide,
        })
      );
      outer.scale.setScalar(radius * 1.02);
      outer.position.y = 0.02;
      patchGroup.add(base, swirl, outer);
    } else {
      // Mucus Splat or Snot-Slush Mire: glowing neon-green glossy puddle + organic splatter lobes!
      const isMire = kind === 'snot_slush';
      const mainMat = new THREE.MeshBasicMaterial({
        color: isMire ? '#5ad418' : '#8cf520',
        transparent: true,
        opacity: isMire ? 0.54 : 0.66,
        depthWrite: false,
      });
      const rimMat = new THREE.MeshBasicMaterial({
        color: '#c4ff52',
        transparent: true,
        opacity: 0.74,
        depthWrite: false,
        side: THREE.DoubleSide,
      });
      const base = new THREE.Mesh(this.discGeo, mainMat);
      base.scale.setScalar(radius);
      base.position.y = 0.016;
      const rim = new THREE.Mesh(this.ringGeo, rimMat);
      rim.scale.setScalar(radius * 1.01);
      rim.position.y = 0.022;
      patchGroup.add(base, rim);

      // Organic splatter blobs around edge
      for (let i = 0; i < 4; i++) {
        const a = (i / 4) * Math.PI * 2 + Math.random() * 0.6;
        const lobe = new THREE.Mesh(this.discGeo, mainMat);
        lobe.scale.setScalar(radius * (0.28 + Math.random() * 0.16));
        lobe.position.set(Math.cos(a) * radius * 0.78, 0.015, Math.sin(a) * radius * 0.78);
        patchGroup.add(lobe);
      }
    }

    this.group.add(patchGroup);
    this.patches.push({
      kind,
      ownerSide,
      x: px,
      z: pz,
      radius,
      timer: duration,
      maxTimer: duration,
      group: patchGroup,
      phase: Math.random() * Math.PI * 2,
      bubbleAccum: 0,
    });
  }

  public spawnGiftBarrage(
    ownerSide: 'home' | 'away',
    presetPositions?: Array<{ x: number; z: number }>
  ): void {
    const colors = ['#d42032', '#1d783d', '#2466bf', '#e6a622', '#a82a7a'];
    const coachX = ownerSide === 'home' ? -8.8 : 8.8;
    const coachZ = -(RINK_DIMENSIONS.width / 2) - 0.8;
    const positions: Array<{ x: number; z: number }> = [];

    const count = presetPositions ? presetPositions.length : 5;
    for (let i = 0; i < count; i++) {
      let x: number;
      let z: number;
      if (presetPositions) {
        x = presetPositions[i].x;
        z = presetPositions[i].z;
      } else {
        // Keep gifts cleanly inside the ice and outside goal creases
        this.tmpVecA.set((Math.random() - 0.5) * 34, RINK_DIMENSIONS.iceY, (Math.random() - 0.5) * 18);
        this.tmpVecB.set(0, 0, 0);
        resolveRinkBounds(this.tmpVecA, this.tmpVecB, 1.4, 0, false);
        resolveSkaterGoalCageCollision(this.tmpVecA, this.tmpVecB, 2.2);
        x = this.tmpVecA.x;
        z = this.tmpVecA.z;
      }
      positions.push({ x, z });

      const boxGroup = new THREE.Group();
      const box = new THREE.Mesh(
        new THREE.BoxGeometry(0.78, 0.78, 0.78),
        new THREE.MeshStandardMaterial({
          color: colors[i % colors.length],
          roughness: 0.42,
        })
      );
      const ribbonMat = new THREE.MeshStandardMaterial({
        color: '#ffe070',
        emissive: '#ffba38',
        emissiveIntensity: 0.72,
      });
      const r1 = new THREE.Mesh(new THREE.BoxGeometry(0.82, 0.14, 0.82), ribbonMat);
      const r2 = new THREE.Mesh(new THREE.BoxGeometry(0.14, 0.82, 0.82), ribbonMat);
      const r3 = new THREE.Mesh(new THREE.BoxGeometry(0.82, 0.82, 0.14), ribbonMat);
      // Festive 3D bow on top
      for (const s of [-1, 1]) {
        const loop = new THREE.Mesh(new THREE.TorusGeometry(0.13, 0.035, 6, 12), ribbonMat);
        loop.position.set(s * 0.11, 0.46, 0);
        loop.rotation.z = s * -0.35;
        boxGroup.add(loop);
      }
      boxGroup.add(box, r1, r2, r3);
      boxGroup.position.set(coachX, 3.2, coachZ);
      this.group.add(boxGroup);
      this.gifts.push({
        ownerSide,
        startX: coachX,
        startZ: coachZ,
        x,
        z,
        dropProgress: -i * 0.12, // staggered rapid toss!
        timer: 11.5,
        mesh: boxGroup,
      });
    }
    this.recordEmit({ kind: 'gift_barrage', ownerSide, positions });
  }

  public spawnReindeerStampede(ownerSide: 'home' | 'away'): void {
    this.recordEmit({ kind: 'reindeer', ownerSide });
    for (const r of this.reindeer) {
      this.group.remove(r.mesh);
      this.disposeObjectTree(r.mesh);
    }
    this.reindeer.length = 0;
    this.reindeerHitCooldown.clear();
    this.reindeerOwnerSide = ownerSide;
    this.reindeerTimer = 6.2;

    const dir = ownerSide === 'home' ? 1 : -1;
    for (let i = 0; i < 6; i++) {
      const { group: mesh, legs } = buildSpectralReindeer();
      const startX = -dir * (26 + i * 3.5);
      const z = -9.5 + i * 3.8;
      mesh.position.set(startX, RINK_DIMENSIONS.iceY, z);
      mesh.rotation.y = dir > 0 ? 0 : Math.PI;
      this.group.add(mesh);
      this.reindeer.push({
        mesh,
        legs,
        x: startX,
        z,
        speedX: dir * (13.8 + (i % 3) * 1.6),
        phase: i * 1.1,
        sparkAccum: 0,
      });
    }
  }

  public spawnSleighFlyby(ownerSide: 'home' | 'away'): void {
    this.recordEmit({ kind: 'sleigh', ownerSide });
    this.sleighDir = ownerSide === 'home' ? 1 : -1;
    this.sleighTimer = 3.8;
    this.sleighGroup.visible = true;
    this.sleighGroup.position.set(-this.sleighDir * 36, 7.2, 0);
    this.sleighGroup.rotation.y = this.sleighDir > 0 ? 0 : Math.PI;
  }

  public spawnStinkyFish(x: number, z: number, duration: number, ownerSide: 'home' | 'away' = 'away'): void {
    this.recordEmit({ kind: 'stinky_fish', x, z, duration, ownerSide });
    this.stinkyFishTimer = duration;
    this.stinkyFishGroup.visible = true;
    const coachX = ownerSide === 'home' ? -8.8 : 8.8;
    const coachZ = -(RINK_DIMENSIONS.width / 2) - 0.6;
    this.fishStart.set(coachX, 1.8, coachZ);
    this.fishTarget.set(x, RINK_DIMENSIONS.iceY + 0.16, z);
    this.fishDropProgress = 0;
    this.stinkyFishGroup.position.copy(this.fishStart);
  }

  public spawnDecoyPuck(x: number, z: number, vx: number, vz: number): void {
    this.recordEmit({ kind: 'decoy_puck', x, z, vx, vz });
    if (this.decoy) {
      this.group.remove(this.decoy.group);
      this.disposeObjectTree(this.decoy.group);
    }
    const g = new THREE.Group();
    const mesh = new THREE.Mesh(
      new THREE.CylinderGeometry(0.14, 0.14, 0.055, 14),
      new THREE.MeshStandardMaterial({
        color: '#e6f8ff',
        emissive: '#7ce4ff',
        emissiveIntensity: 2.2,
      })
    );
    const halo = new THREE.Mesh(
      this.ringGeo,
      new THREE.MeshBasicMaterial({
        color: '#9eeeff',
        transparent: true,
        opacity: 0.78,
        depthWrite: false,
        side: THREE.DoubleSide,
      })
    );
    halo.scale.setScalar(0.36);
    halo.position.y = -0.01;
    g.add(mesh, halo);
    g.position.set(x, RINK_DIMENSIONS.iceY + 0.035, z);
    this.group.add(g);

    this.decoy = {
      pos: new THREE.Vector3(x, RINK_DIMENSIONS.iceY + 0.035, z),
      vel: new THREE.Vector3(vx, 0, vz),
      timer: 2.3,
      group: g,
      trailAccum: 0,
    };
  }

  public getDecoyPosition(): THREE.Vector3 | null {
    return this.decoy ? this.decoy.pos : null;
  }

  public spawnRingBurst(
    x: number,
    z: number,
    color: string,
    maxScale = 4.2,
    life = 0.55,
    count = 1,
    yOffset = 0.038,
    follow?: THREE.Vector3
  ): void {
    this.recordEmit({ kind: 'ring_burst', x, z, color, maxScale, life, count, yOffset });
    for (let i = 0; i < count; i++) {
      const mat = new THREE.MeshBasicMaterial({
        color,
        transparent: true,
        opacity: 0.92,
        depthWrite: false,
        side: THREE.DoubleSide,
      });
      const mesh = new THREE.Mesh(this.ringGeo, mat);
      mesh.position.set(x, RINK_DIMENSIONS.iceY + yOffset + i * 0.015, z);
      mesh.scale.setScalar(0.3);
      mesh.visible = i === 0;
      this.group.add(mesh);
      this.rings.push({
        mesh,
        age: 0,
        life: life * (1 + i * 0.14),
        maxScale: maxScale * (1 - i * 0.14),
        startOpacity: 0.92,
        delay: i * 0.09,
        follow,
      });
    }
  }

  /**
   * Spawns a thick glowing 3D cylindrical energy beam (Lasso, Slime-Lash, Blink Ribbon, Rally Link)
   * with optional target halo ring so it pops crisply at any camera angle!
   */
  public spawnTether(
    from: THREE.Vector3,
    to: THREE.Vector3,
    color: string,
    life = 0.38,
    radius = 0.065,
    withLoop = false
  ): void {
    this.recordEmit({
      kind: 'tether',
      fromX: from.x,
      fromY: from.y,
      fromZ: from.z,
      toX: to.x,
      toY: to.y,
      toZ: to.z,
      color,
      life,
      radius,
      withLoop,
    });
    const start = new THREE.Vector3(from.x, from.y + 0.72, from.z);
    const end = new THREE.Vector3(to.x, to.y + 0.28, to.z);
    const dir = new THREE.Vector3().subVectors(end, start);
    const len = dir.length();
    if (len < 0.05) return;

    const g = new THREE.Group();
    const coreMat = new THREE.MeshBasicMaterial({
      color: '#ffffff',
      transparent: true,
      opacity: 0.95,
      depthWrite: false,
    });
    const outerMat = new THREE.MeshBasicMaterial({
      color,
      transparent: true,
      opacity: 0.72,
      depthWrite: false,
    });

    const coreGeo = new THREE.CylinderGeometry(radius * 0.45, radius * 0.45, len, 6);
    const outerGeo = new THREE.CylinderGeometry(radius, radius * 1.15, len, 8);
    const core = new THREE.Mesh(coreGeo, coreMat);
    const outer = new THREE.Mesh(outerGeo, outerMat);

    const mid = new THREE.Vector3().addVectors(start, end).multiplyScalar(0.5);
    const quat = new THREE.Quaternion().setFromUnitVectors(new THREE.Vector3(0, 1, 0), dir.normalize());
    core.position.copy(mid);
    core.quaternion.copy(quat);
    outer.position.copy(mid);
    outer.quaternion.copy(quat);
    g.add(outer, core);

    if (withLoop) {
      const loop = new THREE.Mesh(
        new THREE.TorusGeometry(0.42, radius * 0.85, 6, 18),
        outerMat.clone()
      );
      loop.rotation.x = Math.PI / 2;
      loop.position.set(end.x, RINK_DIMENSIONS.iceY + 0.14, end.z);
      g.add(loop);
    }

    this.group.add(g);
    this.beams.push({ group: g, age: 0, life });
  }

  /** Glowing translucent vertical light pillar erupting skyward! */
  public spawnEnergyPillar(x: number, z: number, color: string, radius = 0.85, maxHeight = 5.5, life = 0.65): void {
    this.recordEmit({ kind: 'energy_pillar', x, z, color, radius, maxHeight, life });
    const geo = new THREE.CylinderGeometry(radius * 0.72, radius, 1, 16, 1, true);
    geo.translate(0, 0.5, 0);
    const mat = new THREE.MeshBasicMaterial({
      color,
      transparent: true,
      opacity: 0.56,
      depthWrite: false,
      side: THREE.DoubleSide,
    });
    const mesh = new THREE.Mesh(geo, mat);
    mesh.position.set(x, RINK_DIMENSIONS.iceY + 0.02, z);
    mesh.scale.set(1, 0.2, 1);
    this.group.add(mesh);
    this.pillars.push({ mesh, age: 0, life, maxHeight });
  }

  /** Sweeping forward 3D cone wave (Valkyrie Frost Shockwave & Tundra Belch Gust!) */
  public spawnDirectionalCone(
    x: number,
    z: number,
    yaw: number,
    color: string,
    maxLen = 5.6,
    width = 2.6,
    life = 0.6
  ): void {
    this.recordEmit({ kind: 'directional_cone', x, z, yaw, color, maxLen, width, life });
    const g = new THREE.Group();
    g.position.set(x, RINK_DIMENSIONS.iceY + 0.75, z);
    g.rotation.y = yaw;

    const coneGeo = new THREE.ConeGeometry(width * 0.5, 1, 14, 1, true);
    coneGeo.translate(0, -0.5, 0);
    coneGeo.rotateX(Math.PI / 2); // apex at origin, widens toward +Z!
    const mat = new THREE.MeshBasicMaterial({
      color,
      transparent: true,
      opacity: 0.52,
      depthWrite: false,
      side: THREE.DoubleSide,
    });
    const cone = new THREE.Mesh(coneGeo, mat);
    g.add(cone);

    // 2 bright expanding shock-rings marching down the cone
    for (let i = 0; i < 2; i++) {
      const r = new THREE.Mesh(
        new THREE.TorusGeometry(width * (0.24 + i * 0.16), 0.07, 6, 16),
        new THREE.MeshBasicMaterial({
          color,
          transparent: true,
          opacity: 0.85,
          depthWrite: false,
        })
      );
      r.position.z = 0.45 + i * 0.35;
      g.add(r);
    }

    this.group.add(g);
    this.cones.push({ group: g, age: 0, life, maxLen });
  }

  /** Billowing warm steam clouds (Sauna Löyly Burst, Sauna Aura, melted hazards) */
  public spawnSteamCloud(x: number, z: number, spread = 2.4, count = 8, color = '#fff2df'): void {
    this.recordEmit({ kind: 'steam_cloud', x, z, spread, count, color });
    if (this.props.length > 90) return;
    for (let i = 0; i < count; i++) {
      const mat = new THREE.MeshBasicMaterial({
        color,
        transparent: true,
        opacity: 0.54,
        depthWrite: false,
      });
      const mesh = new THREE.Mesh(this.puffGeo, mat);
      const ang = Math.random() * Math.PI * 2;
      const dist = Math.random() * spread;
      mesh.position.set(
        x + Math.cos(ang) * dist,
        RINK_DIMENSIONS.iceY + 0.35 + Math.random() * 0.5,
        z + Math.sin(ang) * dist
      );
      mesh.scale.setScalar(0.65 + Math.random() * 0.65);
      this.group.add(mesh);
      this.props.push({
        mesh,
        vel: new THREE.Vector3(Math.cos(ang) * (1.2 + Math.random() * 1.4), 1.8 + Math.random() * 1.8, Math.sin(ang) * (1.2 + Math.random() * 1.4)),
        rotVel: new THREE.Vector3(0, 1.2, 0),
        gravity: -0.6,
        growRate: 1.6,
        age: 0,
        life: 0.75 + Math.random() * 0.45,
        baseOpacity: 0.54,
      });
    }
  }

  /** Expanding festive orbiting golden bells for Jingle-Bell Shock! */
  public spawnJingleBells(x: number, z: number, count = 6): void {
    this.recordEmit({ kind: 'jingle_bells', x, z, count });
    const bellMat = new THREE.MeshBasicMaterial({ color: '#ffe464', transparent: true, opacity: 0.95 });
    for (let i = 0; i < count; i++) {
      const ang = (i / count) * Math.PI * 2;
      const mesh = new THREE.Mesh(this.bellGeo, bellMat.clone());
      mesh.position.set(x + Math.cos(ang) * 0.7, RINK_DIMENSIONS.iceY + 1.15, z + Math.sin(ang) * 0.7);
      this.group.add(mesh);
      this.props.push({
        mesh,
        vel: new THREE.Vector3(Math.cos(ang) * 5.2, 2.2, Math.sin(ang) * 5.2),
        rotVel: new THREE.Vector3(5, 8, 4),
        gravity: 5.5,
        growRate: 0,
        age: 0,
        life: 0.68,
        baseOpacity: 0.95,
      });
    }
  }

  /** Shimmering holographic skater afterimage (Aurora Blink-Deke!) */
  public spawnAfterimage(x: number, z: number, yaw: number, color = '#46f2b5'): void {
    this.recordEmit({ kind: 'afterimage', x, z, yaw, color });
    const g = new THREE.Group();
    const mat = new THREE.MeshBasicMaterial({
      color,
      transparent: true,
      opacity: 0.68,
      depthWrite: false,
    });
    const body = new THREE.Mesh(new THREE.CapsuleGeometry(0.32, 0.78, 6, 10), mat);
    body.position.y = 0.92;
    const head = new THREE.Mesh(new THREE.SphereGeometry(0.24, 10, 8), mat);
    head.position.y = 1.56;
    g.add(body, head);
    g.position.set(x, RINK_DIMENSIONS.iceY, z);
    g.rotation.y = yaw;
    this.group.add(g);
    this.props.push({
      mesh: g,
      vel: new THREE.Vector3(0, 0.35, 0),
      rotVel: new THREE.Vector3(0, 0, 0),
      gravity: 0,
      growRate: 0.35,
      age: 0,
      life: 0.55,
      baseOpacity: 0.68,
    });
  }

  /** Festive multi-color firework detonation (Christmas Cracker Slap & Jack-in-the-Box!) */
  public spawnFireworkBurst(x: number, y: number, z: number, primary = '#ff5247'): void {
    this.recordEmit({ kind: 'firework_burst', x, y, z, primary });
    const prevSup = this.suppressRecording;
    this.suppressRecording = true;
    this.spawnRingBurst(x, z, primary, 4.4, 0.52, 2);
    this.spawnRingBurst(x, z, '#ffe066', 3.2, 0.42, 1, 0.14);
    this.spawnSparks(x, y, z, primary, 14, 8.2);
    this.spawnSparks(x, y, z, '#ffe466', 12, 7.2);
    this.spawnSparks(x, y, z, '#66f2ff', 8, 6.4);
    this.suppressRecording = prevSup;
  }

  /** Seismic ice-crack star + flying ice chunks + triple quake rings (Troll-Stomp Quake!) */
  public spawnQuakeEffects(x: number, z: number): void {
    this.recordEmit({ kind: 'quake', x, z });
    const prevSup = this.suppressRecording;
    this.suppressRecording = true;
    this.spawnRingBurst(x, z, '#c4ff4d', 16.0, 0.85, 3);
    this.spawnEnergyPillar(x, z, '#9af538', 1.4, 8.0, 0.75);
    this.suppressRecording = prevSup;

    // Popping jagged ice chunks across the rink
    const chunkMat = new THREE.MeshBasicMaterial({ color: '#d4f6ff', transparent: true, opacity: 0.92 });
    for (let i = 0; i < 18; i++) {
      const chunk = new THREE.Mesh(this.iceChunkGeo, chunkMat.clone());
      const rx = (Math.random() - 0.5) * 34;
      const rz = (Math.random() - 0.5) * 18;
      chunk.position.set(rx, RINK_DIMENSIONS.iceY + 0.15, rz);
      chunk.scale.setScalar(0.8 + Math.random() * 1.1);
      this.group.add(chunk);
      this.props.push({
        mesh: chunk,
        vel: new THREE.Vector3((Math.random() - 0.5) * 3.5, 4.5 + Math.random() * 4.2, (Math.random() - 0.5) * 3.5),
        rotVel: new THREE.Vector3(6, 8, 5),
        gravity: 12.5,
        growRate: 0,
        age: 0,
        life: 0.95 + Math.random() * 0.35,
        baseOpacity: 0.92,
      });
    }
  }

  public spawnSparks(
    x: number,
    y: number,
    z: number,
    color: string,
    count = 12,
    speed = 5.5,
    gravity = 9.5
  ): void {
    this.recordEmit({ kind: 'sparks', x, y, z, color, count, speed, gravity });
    if (this.sparks.length > 220) return;
    const key = color.toLowerCase();
    let mat = this.sparkMatCache.get(key);
    if (!mat) {
      mat = new THREE.MeshBasicMaterial({ color });
      this.sparkMatCache.set(key, mat);
      this.sparkMatSet.add(mat);
    }
    for (let i = 0; i < count; i++) {
      const mesh = new THREE.Mesh(this.sparkGeo, mat);
      mesh.position.set(x, y, z);
      const ang = Math.random() * Math.PI * 2;
      const spd = speed * (0.4 + Math.random() * 0.85);
      const vel = new THREE.Vector3(
        Math.cos(ang) * spd,
        1.5 + Math.random() * (speed * 0.78),
        Math.sin(ang) * spd
      );
      this.group.add(mesh);
      this.sparks.push({ mesh, vel, age: 0, life: 0.42 + Math.random() * 0.36, gravity });
    }
  }

  /**
   * Stamps a thin fading white skate-cut mark onto the ice using a bounded 48-decal ring buffer.
   */
  public spawnIceCarve(x: number, z: number, yaw: number, length = 1.15): void {
    const MAX_CARVES = 48;
    const life = 3.2;
    let slot: { mesh: THREE.Mesh; mat: THREE.MeshBasicMaterial; age: number; life: number };
    if (this.iceCarves.length < MAX_CARVES) {
      const mat = new THREE.MeshBasicMaterial({
        color: '#eef8ff',
        transparent: true,
        opacity: 0.34,
        depthWrite: false,
      });
      const mesh = new THREE.Mesh(this.iceCarveGeo, mat);
      mesh.position.y = RINK_DIMENSIONS.iceY + 0.005;
      this.group.add(mesh);
      slot = { mesh, mat, age: 0, life };
      this.iceCarves.push(slot);
    } else {
      slot = this.iceCarves[this.iceCarveCursor % MAX_CARVES];
      this.iceCarveCursor = (this.iceCarveCursor + 1) % MAX_CARVES;
      slot.age = 0;
      slot.life = life;
    }
    slot.mesh.position.set(x, RINK_DIMENSIONS.iceY + 0.005, z);
    slot.mesh.rotation.y = yaw;
    slot.mesh.scale.set(1, 1, THREE.MathUtils.clamp(length, 0.5, 2.1));
    slot.mat.opacity = 0.34;
    slot.mesh.visible = true;
  }

  public isPointInStinkCloud(x: number, z: number): boolean {
    for (const p of this.patches) {
      if (p.kind === 'stink_cloud' && Math.hypot(x - p.x, z - p.z) <= p.radius + 1.5) {
        return true;
      }
    }
    return false;
  }

  /**
   * Computes a lightweight repulsion steering vector away from enemy ice hazards and reindeer stampedes.
   */
  public computeHazardAvoidance(
    x: number,
    z: number,
    skaterSide: 'home' | 'away',
    _isTroll: boolean,
    out: THREE.Vector2
  ): void {
    out.set(0, 0);
    for (const p of this.patches) {
      if (p.ownerSide === skaterSide) continue;
      if (p.kind === 'stink_cloud') continue;
      const avoidR = p.radius + 1.35;
      const dx = x - p.x;
      const dz = z - p.z;
      const d = Math.hypot(dx, dz);
      if (d < avoidR && d > 0.01) {
        const w = (1 - d / avoidR) * 0.95;
        out.x += (dx / d) * w;
        out.y += (dz / d) * w;
      }
    }
    if (this.reindeerTimer > 0 && this.reindeerOwnerSide !== skaterSide) {
      for (const r of this.reindeer) {
        const dx = x - r.x;
        const dz = z - r.z;
        const d = Math.hypot(dx, dz);
        if (d < 3.6 && d > 0.01) {
          const w = (1 - d / 3.6) * 1.45;
          out.x += (dx / d) * w;
          out.y += (dz / d) * w;
        }
      }
    }
  }

  public sampleIceSurface(
    x: number,
    z: number,
    skaterSide: 'home' | 'away',
    _isTroll: boolean,
    windX: number,
    windZ: number
  ): IceModifierSample {
    const out = this.tmpIceSample;
    out.speedMult = 1.0;
    out.gripMult = 1.0;
    out.slipSpin = false;
    out.windX = windX;
    out.windZ = windZ;

    for (const p of this.patches) {
      if (Math.hypot(x - p.x, z - p.z) > p.radius) continue;
      if (p.kind === 'molasses' && p.ownerSide !== skaterSide) {
        out.speedMult = Math.min(out.speedMult, 0.65);
        out.gripMult = Math.min(out.gripMult, 0.85);
      } else if (p.kind === 'snot_slush' && p.ownerSide !== skaterSide) {
        out.speedMult = Math.min(out.speedMult, 0.72);
        out.gripMult = Math.min(out.gripMult, 0.68);
      } else if (p.kind === 'mucus' && p.ownerSide !== skaterSide) {
        out.slipSpin = true;
        out.gripMult = Math.min(out.gripMult, 0.25);
      } else if (p.kind === 'frost_ribbon') {
        if (p.ownerSide !== skaterSide) {
          out.gripMult = Math.min(out.gripMult, 0.22);
          out.slipSpin = true;
        } else {
          // Friendly Frost-Trail ice ribbon gives teammates a crisp glide boost!
          out.speedMult = Math.max(out.speedMult, 1.14);
        }
      }
    }
    return out;
  }

  public getPuckSlushDrag(x: number, z: number, lastTouchSide: 'home' | 'away' | null = null): number {
    for (const p of this.patches) {
      if (
        (p.kind === 'molasses' || p.kind === 'snot_slush') &&
        Math.hypot(x - p.x, z - p.z) <= p.radius
      ) {
        if (lastTouchSide && p.ownerSide === lastTouchSide) return 1.12;
        return 2.75;
      }
    }
    return 1.0;
  }

  public applyReplayEvent(ev: ReplayVfxEvent): void {
    const prevSup = this.suppressRecording;
    this.suppressRecording = true;
    switch (ev.kind) {
      case 'clear':
        this.clearAll(false);
        break;
      case 'melt_patches':
        this.meltEnemyPatches(ev.side, ev.cx, ev.cz, ev.radius);
        break;
      case 'ice_patch':
        this.spawnIcePatch(ev.patchKind, ev.ownerSide, ev.x, ev.z, ev.radius, ev.duration);
        break;
      case 'gift_barrage':
        this.spawnGiftBarrage(ev.ownerSide, ev.positions);
        break;
      case 'consume_gift': {
        let bestIdx = -1;
        let bestDist = 2.5;
        for (let i = 0; i < this.gifts.length; i++) {
          const d = Math.hypot(this.gifts[i].x - ev.x, this.gifts[i].z - ev.z);
          if (d < bestDist) {
            bestDist = d;
            bestIdx = i;
          }
        }
        if (bestIdx >= 0) {
          this.group.remove(this.gifts[bestIdx].mesh);
          this.disposeObjectTree(this.gifts[bestIdx].mesh);
          this.gifts.splice(bestIdx, 1);
        }
        if (ev.isFriendly) {
          this.spawnRingBurst(ev.x, ev.z, '#ffe070', 3.4, 0.5, 2);
          this.spawnSparks(ev.x, RINK_DIMENSIONS.iceY + 0.6, ev.z, '#ffe878', 16, 6.8);
        } else {
          this.spawnFireworkBurst(ev.x, RINK_DIMENSIONS.iceY + 0.7, ev.z, '#ff4258');
        }
        break;
      }
      case 'reindeer':
        this.spawnReindeerStampede(ev.ownerSide);
        break;
      case 'sleigh':
        this.spawnSleighFlyby(ev.ownerSide);
        break;
      case 'stinky_fish':
        this.spawnStinkyFish(ev.x, ev.z, ev.duration, ev.ownerSide);
        break;
      case 'decoy_puck':
        this.spawnDecoyPuck(ev.x, ev.z, ev.vx, ev.vz);
        break;
      case 'ring_burst':
        this.spawnRingBurst(ev.x, ev.z, ev.color, ev.maxScale, ev.life, ev.count, ev.yOffset);
        break;
      case 'tether':
        this.tmpVecA.set(ev.fromX, ev.fromY, ev.fromZ);
        this.tmpVecB.set(ev.toX, ev.toY, ev.toZ);
        this.spawnTether(this.tmpVecA, this.tmpVecB, ev.color, ev.life, ev.radius, ev.withLoop);
        break;
      case 'energy_pillar':
        this.spawnEnergyPillar(ev.x, ev.z, ev.color, ev.radius, ev.maxHeight, ev.life);
        break;
      case 'directional_cone':
        this.spawnDirectionalCone(ev.x, ev.z, ev.yaw, ev.color, ev.maxLen, ev.width, ev.life);
        break;
      case 'steam_cloud':
        this.spawnSteamCloud(ev.x, ev.z, ev.spread, ev.count, ev.color);
        break;
      case 'jingle_bells':
        this.spawnJingleBells(ev.x, ev.z, ev.count);
        break;
      case 'afterimage':
        this.spawnAfterimage(ev.x, ev.z, ev.yaw, ev.color);
        break;
      case 'firework_burst':
        this.spawnFireworkBurst(ev.x, ev.y, ev.z, ev.primary);
        break;
      case 'quake':
        this.spawnQuakeEffects(ev.x, ev.z);
        break;
      case 'sparks':
        this.spawnSparks(ev.x, ev.y, ev.z, ev.color, ev.count, ev.speed, ev.gravity);
        break;
      case 'goal_light':
        break;
    }
    this.suppressRecording = prevSup;
  }

  public update(
    delta: number,
    elapsed: number,
    allSkaters: Skater[],
    onGiftTrigger: (skater: Skater, isFriendly: boolean) => void,
    onReindeerHit: (skater: Skater) => boolean | void,
    coachCtx?: ActiveCoachVfxContext
  ): void {
    const prevSup = this.suppressRecording;
    this.suppressRecording = true;
    // 1. Update Ice Patches (with animated bubbles, stink swirl & frost glints!)
    for (let i = this.patches.length - 1; i >= 0; i--) {
      const p = this.patches[i];
      p.timer -= delta;
      if (p.timer <= 0) {
        this.group.remove(p.group);
        this.disposeObjectTree(p.group);
        this.patches.splice(i, 1);
      } else {
        const fade = Math.min(1, p.timer / 1.15);
        if (p.kind === 'stink_cloud') {
          p.group.rotation.y += delta * 0.9;
          p.group.children.forEach((child, idx) => {
            if (idx > 0 && idx < 6) {
              child.position.y = 0.92 + Math.sin(elapsed * 2.8 + p.phase + idx) * 0.22;
            }
          });
        } else if (p.kind === 'snot_slush' || p.kind === 'mucus') {
          p.bubbleAccum += delta;
          if (p.bubbleAccum > (p.kind === 'snot_slush' ? 0.22 : 0.45)) {
            p.bubbleAccum = 0;
            const ang = Math.random() * Math.PI * 2;
            const r = Math.random() * p.radius * 0.78;
            this.spawnSparks(
              p.x + Math.cos(ang) * r,
              RINK_DIMENSIONS.iceY + 0.14,
              p.z + Math.sin(ang) * r,
              '#b8ff42',
              2,
              2.1,
              5.0
            );
          }
        } else if (p.kind === 'frost_ribbon') {
          p.group.rotation.y += delta * 0.45;
        }
        p.group.traverse((obj) => {
          const m = (obj as THREE.Mesh).material as THREE.MeshBasicMaterial | undefined;
          if (m && m.transparent) {
            if (m.userData.baseOpacity === undefined) m.userData.baseOpacity = m.opacity;
            m.opacity = m.userData.baseOpacity * fade;
          }
        });
      }
    }

    // 2. Update Gift Boxes (parabolic drop from Santa + collisions!)
    for (let i = this.gifts.length - 1; i >= 0; i--) {
      const g = this.gifts[i];
      g.timer -= delta;

      if (g.dropProgress < 1) {
        g.dropProgress = Math.min(1, g.dropProgress + delta * 1.45);
        const t = Math.max(0, g.dropProgress);
        const arcY = RINK_DIMENSIONS.iceY + 0.44 + Math.sin(t * Math.PI) * 5.6;
        g.mesh.position.set(
          THREE.MathUtils.lerp(g.startX, g.x, t),
          arcY,
          THREE.MathUtils.lerp(g.startZ, g.z, t)
        );
        g.mesh.rotation.y += delta * 7.5;
        g.mesh.rotation.z = Math.sin(t * Math.PI) * 0.45;
        if (g.dropProgress >= 1) {
          g.mesh.rotation.z = 0;
          this.spawnRingBurst(g.x, g.z, '#ffe070', 2.2, 0.42);
          this.spawnSparks(g.x, RINK_DIMENSIONS.iceY + 0.3, g.z, '#ffffff', 6, 3.2);
        }
        continue;
      }

      g.mesh.rotation.y += delta * 2.4;
      g.mesh.position.set(g.x, RINK_DIMENSIONS.iceY + 0.42 + Math.sin(elapsed * 4.5 + i) * 0.1, g.z);

      let triggered = false;
      for (const s of allSkaters) {
        if (s.inPenaltyBox) continue;
        if (Math.hypot(s.pos.x - g.x, s.pos.z - g.z) < 1.02) {
          const isFriendly = s.side === g.ownerSide;
          onGiftTrigger(s, isFriendly);
          if (this.eventRecorder) {
            this.eventRecorder({ kind: 'consume_gift', x: g.x, z: g.z, isFriendly });
          }
          if (isFriendly) {
            this.spawnRingBurst(g.x, g.z, '#ffe070', 3.4, 0.5, 2);
            this.spawnSparks(g.x, RINK_DIMENSIONS.iceY + 0.6, g.z, '#ffe878', 16, 6.8);
          } else {
            this.spawnFireworkBurst(g.x, RINK_DIMENSIONS.iceY + 0.7, g.z, '#ff4258');
          }
          triggered = true;
          break;
        }
      }

      if (triggered || g.timer <= 0) {
        this.group.remove(g.mesh);
        this.disposeObjectTree(g.mesh);
        this.gifts.splice(i, 1);
      }
    }

    // 3. Spectral Reindeer Stampede (animated galloping legs + aurora hoof sparks!)
    if (this.reindeerTimer > 0) {
      this.reindeerTimer -= delta;
      for (const r of this.reindeer) {
        r.x += r.speedX * delta;
        r.phase += delta * 12;
        const hop = Math.abs(Math.sin(r.phase));
        r.mesh.position.set(r.x, RINK_DIMENSIONS.iceY + hop * 0.34, r.z);
        r.mesh.rotation.z = Math.sin(r.phase) * 0.1;

        // Animate galloping front/back legs
        if (r.legs.length === 4) {
          const swing = Math.sin(r.phase) * 0.62;
          r.legs[0].rotation.z = -swing;
          r.legs[1].rotation.z = -swing * 0.85;
          r.legs[2].rotation.z = swing;
          r.legs[3].rotation.z = swing * 0.85;
        }

        r.sparkAccum += delta;
        if (r.sparkAccum > 0.14 && Math.abs(r.x) < 28) {
          r.sparkAccum = 0;
          this.spawnSparks(r.x, RINK_DIMENSIONS.iceY + 0.2, r.z, '#64ffd6', 2, 2.8, 4.5);
        }

        for (const s of allSkaters) {
          if (s.inPenaltyBox || s.knockdownTimer > 0) continue;
          if (Math.hypot(s.pos.x - r.x, s.pos.z - r.z) < 1.4) {
            if (s.side !== this.reindeerOwnerSide) {
              if (s.knockdownImmuneTimer > 0) continue;
              const cd = this.reindeerHitCooldown.get(s.id) ?? 0;
              if (elapsed < cd) continue;
              const hitApplied = onReindeerHit(s);
              if (hitApplied !== false) {
                this.reindeerHitCooldown.set(s.id, elapsed + 0.65);
                this.spawnRingBurst(s.pos.x, s.pos.z, '#64ffd6', 3.4, 0.45, 1, 0.038, s.pos);
              }
            } else {
              s.speedBuffTimer = Math.max(s.speedBuffTimer, 1.5);
            }
          }
        }
      }
      if (this.reindeerTimer <= 0) {
        for (const r of this.reindeer) {
          this.group.remove(r.mesh);
          this.disposeObjectTree(r.mesh);
        }
        this.reindeer.length = 0;
      }
    }

    // 4. Santa's Sleigh Flyby (rich golden stardust rain!)
    for (let i = 0; i < this.iceCarves.length; i++) {
      const sc = this.iceCarves[i];
      if (!sc.mesh.visible) continue;
      sc.age += delta;
      if (sc.age >= sc.life) {
        sc.mesh.visible = false;
      } else {
        sc.mat.opacity = 0.34 * (1 - sc.age / sc.life);
      }
    }
    if (this.sleighTimer > 0) {
      this.sleighTimer -= delta;
      this.sleighGroup.position.x += this.sleighDir * 22 * delta;
      this.sleighGroup.position.y = 6.8 + Math.sin(elapsed * 4.5) * 0.55;
      this.sleighGroup.rotation.z = Math.cos(elapsed * 4.5) * 0.08 * this.sleighDir;
      if (Math.random() < 0.72) {
        this.spawnSparks(
          this.sleighGroup.position.x - this.sleighDir * 1.2,
          this.sleighGroup.position.y - 0.2,
          this.sleighGroup.position.z + (Math.random() - 0.5) * 1.8,
          Math.random() < 0.5 ? '#ffe26a' : '#ff6852',
          3,
          3.2,
          4.2
        );
      }
      if (this.sleighTimer <= 0) {
        this.sleighGroup.visible = false;
      }
    }

    // 5. Stinky Fish arc toss & flopping wiggle with orbiting flies
    if (this.stinkyFishTimer > 0) {
      this.stinkyFishTimer -= delta;
      if (this.fishDropProgress < 1) {
        this.fishDropProgress = Math.min(1, this.fishDropProgress + delta * 1.65);
        const t = this.fishDropProgress;
        this.stinkyFishGroup.position.lerpVectors(this.fishStart, this.fishTarget, t);
        this.stinkyFishGroup.position.y += Math.sin(t * Math.PI) * 3.8;
        this.stinkyFishGroup.rotation.z += delta * 10;
        if (this.fishDropProgress >= 1) {
          this.stinkyFishGroup.rotation.z = 0;
          this.spawnRingBurst(this.fishTarget.x, this.fishTarget.z, '#94f235', 2.8, 0.5);
        }
      } else {
        this.stinkyFishGroup.rotation.y = Math.sin(elapsed * 12) * 0.45;
        this.fishFlies.rotation.y += delta * 5.2;
        if (Math.random() < 0.28) {
          this.spawnSparks(
            this.stinkyFishGroup.position.x,
            RINK_DIMENSIONS.iceY + 0.35,
            this.stinkyFishGroup.position.z,
            '#94f235',
            1,
            2.1,
            -1.2
          );
        }
      }
      if (this.stinkyFishTimer <= 0) {
        this.stinkyFishGroup.visible = false;
      }
    }

    // 6. Decoy Snow-Puck (now bounces cleanly off rounded rink boards + frost trail!)
    if (this.decoy) {
      this.decoy.timer -= delta;
      this.decoy.pos.addScaledVector(this.decoy.vel, delta);
      this.decoy.vel.multiplyScalar(Math.exp(-0.48 * delta));
      resolveRinkBounds(this.decoy.pos, this.decoy.vel, MATCH_CONFIG.puckRadius, 0.72, true);
      this.decoy.group.position.copy(this.decoy.pos);
      this.decoy.group.rotation.y += delta * 6.0;
      this.decoy.trailAccum += delta;
      if (this.decoy.trailAccum > 0.08) {
        this.decoy.trailAccum = 0;
        this.spawnSparks(this.decoy.pos.x, RINK_DIMENSIONS.iceY + 0.08, this.decoy.pos.z, '#b8f4ff', 2, 1.8, 4.0);
      }
      if (this.decoy.timer <= 0) {
        this.spawnSparks(this.decoy.pos.x, RINK_DIMENSIONS.iceY + 0.15, this.decoy.pos.z, '#d4f6ff', 8, 3.8);
        this.group.remove(this.decoy.group);
        this.disposeObjectTree(this.decoy.group);
        this.decoy = null;
      }
    }

    // 7. Coach Spell Rink-Wide Ambient Effects
    if (coachCtx) {
      // Arctic Tailwind howling wind ribbons!
      const windActive = Math.abs(coachCtx.windForceX) > 0.5;
      const windDir = Math.sign(coachCtx.windForceX) || 1;
      for (const w of this.windStreaks) {
        w.mesh.visible = windActive;
        if (windActive) {
          w.x += windDir * w.speed * delta;
          if (w.x > 30) w.x = -30;
          if (w.x < -30) w.x = 30;
          w.mesh.position.set(w.x, w.y + Math.sin(elapsed * 5 + w.z) * 0.18, w.z);
        }
      }

      // Aurora Borealis Surge on-ice light curtains!
      for (let i = 0; i < this.auroraCurtains.length; i++) {
        const c = this.auroraCurtains[i];
        c.visible = coachCtx.auroraActive;
        if (coachCtx.auroraActive) {
          const mat = c.material as THREE.MeshBasicMaterial;
          mat.opacity = 0.14 + Math.sin(elapsed * 3.5 + i * 1.4) * 0.06;
          c.position.y = 4.5 + Math.sin(elapsed * 2.2 + i) * 0.45;
        }
      }

      // Drumbeat Cadence rhythmic golden waves across center ice!
      if (coachCtx.drumbeatSide) {
        this.drumPulseAccum += delta;
        if (this.drumPulseAccum > 0.95) {
          this.drumPulseAccum = 0;
          const cx = coachCtx.drumbeatSide === 'home' ? -8.8 : 8.8;
          this.spawnRingBurst(cx, -(RINK_DIMENSIONS.width / 2) + 1.5, '#f2bd3d', 14.0, 0.85, 1);
        }
      } else {
        this.drumPulseAccum = 0.7;
      }

      // Nice List Charm golden halo orbiting the Referee!
      this.refCharmHalo.visible = coachCtx.refCharmActive;
      if (coachCtx.refCharmActive) {
        this.refCharmHalo.position.set(coachCtx.refX, RINK_DIMENSIONS.iceY + 2.08, coachCtx.refZ);
        this.refCharmHalo.rotation.y += delta * 4.5;
      }
    }

    // 8. Expanding Rings
    for (let i = this.rings.length - 1; i >= 0; i--) {
      const r = this.rings[i];
      if (r.follow) {
        r.mesh.position.x = r.follow.x;
        r.mesh.position.z = r.follow.z;
      }
      if (r.delay > 0) {
        r.delay -= delta;
        if (r.delay <= 0) r.mesh.visible = true;
        continue;
      }
      r.age += delta;
      const t = r.age / r.life;
      if (t >= 1) {
        this.group.remove(r.mesh);
        (r.mesh.material as THREE.Material).dispose();
        this.rings.splice(i, 1);
      } else {
        const eased = 1 - Math.pow(1 - t, 2);
        r.mesh.scale.setScalar(0.32 + eased * r.maxScale);
        (r.mesh.material as THREE.MeshBasicMaterial).opacity = (1 - t) * r.startOpacity;
      }
    }

    // 9. 3D Sculpted Beams (Lasso / Slime-Lash / Blink Ribbon / Rally Links)
    for (let i = this.beams.length - 1; i >= 0; i--) {
      const b = this.beams[i];
      b.age += delta;
      const t = b.age / b.life;
      if (t >= 1) {
        this.group.remove(b.group);
        b.group.traverse((obj) => {
          const m = obj as THREE.Mesh;
          if (m.geometry) m.geometry.dispose();
          if (m.material) (m.material as THREE.Material).dispose();
        });
        this.beams.splice(i, 1);
      } else {
        const alpha = 1 - t;
        b.group.traverse((obj) => {
          const mat = (obj as THREE.Mesh).material as THREE.MeshBasicMaterial | undefined;
          if (mat && mat.transparent) mat.opacity = alpha * 0.88;
        });
      }
    }

    // 10. Vertical Energy Pillars
    for (let i = this.pillars.length - 1; i >= 0; i--) {
      const pl = this.pillars[i];
      pl.age += delta;
      const t = pl.age / pl.life;
      if (t >= 1) {
        this.group.remove(pl.mesh);
        pl.mesh.geometry.dispose();
        (pl.mesh.material as THREE.Material).dispose();
        this.pillars.splice(i, 1);
      } else {
        const rise = Math.sin(Math.min(1, t * 2.2) * Math.PI * 0.5);
        const shrink = 1 - t * 0.35;
        pl.mesh.scale.set(shrink, Math.max(0.1, rise * pl.maxHeight), shrink);
        (pl.mesh.material as THREE.MeshBasicMaterial).opacity = (1 - t) * 0.56;
      }
    }

    // 11. Directional Cones (Valkyrie Frost Wave & Tundra Belch Gust)
    for (let i = this.cones.length - 1; i >= 0; i--) {
      const c = this.cones[i];
      c.age += delta;
      const t = c.age / c.life;
      if (t >= 1) {
        this.group.remove(c.group);
        c.group.traverse((obj) => {
          const m = obj as THREE.Mesh;
          if (m.geometry) m.geometry.dispose();
          if (m.material) (m.material as THREE.Material).dispose();
        });
        this.cones.splice(i, 1);
      } else {
        const len = 0.4 + Math.sin(t * Math.PI * 0.5) * c.maxLen;
        c.group.scale.set(0.6 + t * 0.65, 0.6 + t * 0.65, len);
        c.group.traverse((obj) => {
          const mat = (obj as THREE.Mesh).material as THREE.MeshBasicMaterial | undefined;
          if (mat && mat.transparent) mat.opacity = (1 - t) * 0.58;
        });
      }
    }

    // 12. Floating / Rising 3D VFX Props (Steam, Bells, Ice Chunks, Afterimages)
    for (let i = this.props.length - 1; i >= 0; i--) {
      const pr = this.props[i];
      pr.age += delta;
      const t = pr.age / pr.life;
      if (t >= 1) {
        this.group.remove(pr.mesh);
        this.disposeObjectTree(pr.mesh);
        this.props.splice(i, 1);
      } else {
        pr.vel.y -= pr.gravity * delta;
        pr.mesh.position.addScaledVector(pr.vel, delta);
        if (pr.mesh.position.y < RINK_DIMENSIONS.iceY + 0.1 && pr.vel.y < 0) {
          pr.mesh.position.y = RINK_DIMENSIONS.iceY + 0.1;
          pr.vel.y = -pr.vel.y * 0.35;
        }
        pr.mesh.rotation.x += pr.rotVel.x * delta;
        pr.mesh.rotation.y += pr.rotVel.y * delta;
        pr.mesh.rotation.z += pr.rotVel.z * delta;
        if (pr.growRate !== 0) {
          pr.mesh.scale.addScalar(pr.growRate * delta);
        }
        const alpha = (1 - t) * pr.baseOpacity;
        pr.mesh.traverse((obj) => {
          const mat = (obj as THREE.Mesh).material as THREE.MeshBasicMaterial | undefined;
          if (mat && mat.transparent) mat.opacity = alpha;
        });
      }
    }

    // 13. Sparks & ice spray
    for (let i = this.sparks.length - 1; i >= 0; i--) {
      const sp = this.sparks[i];
      sp.age += delta;
      if (sp.age >= sp.life) {
        this.group.remove(sp.mesh);
        this.sparks.splice(i, 1);
      } else {
        sp.vel.y -= sp.gravity * delta;
        sp.mesh.position.addScaledVector(sp.vel, delta);
        if (sp.mesh.position.y < RINK_DIMENSIONS.iceY + 0.04 && sp.vel.y < 0) {
          sp.mesh.position.y = RINK_DIMENSIONS.iceY + 0.04;
          sp.vel.y = -sp.vel.y * 0.35;
        }
        const s = 1 - sp.age / sp.life;
        sp.mesh.scale.setScalar(s);
        sp.mesh.rotation.x += delta * 8;
        sp.mesh.rotation.y += delta * 10;
      }
    }
    this.suppressRecording = prevSup;
  }
}
