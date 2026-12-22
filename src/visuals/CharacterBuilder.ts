import { FaceRig, type Mood } from './FaceRig';
import { bakeBody, buildCurvedBadge, buildHockeyBody } from './HockeyBody';
import { BODY_SHAPES, SkatingPose, type ActionKind, type BodyShape } from './SkatingPose';
import * as THREE from 'three';
import { RINK_DIMENSIONS } from '../config/settings';
import { constrainStickTipWorld, type StickObstacle } from '../game/Physics';
import type {
  CharacterSpec,
  CoachSpec,
  FaceFeatureId,
  FacialHairId,
  HairStyleId,
  HeadgearVariantId,
  TeamSpec,
} from '../config/teams';
import { ModelLibrary, type KayKitModelKey } from '../core/ModelLibrary';

export type RigAnimState =
  | 'idle'
  | 'skate'
  | 'sprint'
  | 'windup'
  | 'shoot'
  | 'poke'
  | 'sweep'
  | 'check'
  | 'spin'
  | 'dodge_left'
  | 'dodge_right'
  | 'knockdown'
  | 'fall_front'
  | 'getup'
  | 'getup_front'
  | 'slump'
  | 'getup_slump'
  | 'stun'
  | 'celebrate'
  | 'penalty_sit'
  | 'goalie_idle'
  | 'goalie_save'
  | 'ref_penalty'
  | 'ref_goal'
  | 'ref_faceoff'
  | 'ref_distracted'
  | 'coach_idle'
  | 'coach_cast';

const ANIM_CLIP_MAP: Record<RigAnimState, { clip: string; loop: boolean; timeScale: number; start?: number }> = {
  idle: { clip: '2H_Melee_Idle', loop: true, timeScale: 1.0 },
  skate: { clip: 'Running_A', loop: true, timeScale: 1.05 },
  sprint: { clip: 'Running_B', loop: true, timeScale: 1.25 },
  windup: { clip: '2H_Melee_Idle', loop: true, timeScale: 1.0 },
  shoot: { clip: '2H_Melee_Attack_Slice', loop: false, timeScale: 2.2 },
  poke: { clip: '2H_Melee_Attack_Stab', loop: false, timeScale: 2.1 },
  sweep: { clip: '1H_Melee_Attack_Slice_Horizontal', loop: false, timeScale: 1.85 },
  check: { clip: 'Dodge_Forward', loop: false, timeScale: 1.65 },
  spin: { clip: '2H_Melee_Attack_Spin', loop: true, timeScale: 1.9 },
  dodge_left: { clip: 'Dodge_Left', loop: false, timeScale: 1.9 },
  dodge_right: { clip: 'Dodge_Right', loop: false, timeScale: 1.9 },
  knockdown: { clip: 'Death_A', loop: false, timeScale: 1.45 },
  fall_front: { clip: 'Death_B', loop: false, timeScale: 3.6, start: 0.95 },
  getup: { clip: 'Lie_StandUp', loop: false, timeScale: 2.4 },
  getup_front: { clip: '2H_Melee_Idle', loop: true, timeScale: 1 },
  slump: { clip: 'Sit_Floor_Down', loop: false, timeScale: 2.2 },
  getup_slump: { clip: 'Sit_Floor_StandUp', loop: false, timeScale: 2.2 },
  stun: { clip: 'Hit_A', loop: true, timeScale: 1.1 },
  celebrate: { clip: 'Cheer', loop: true, timeScale: 1.2 },
  penalty_sit: { clip: 'Sit_Chair_Idle', loop: true, timeScale: 1.0 },
  goalie_idle: { clip: 'Blocking', loop: true, timeScale: 1.0 },
  goalie_save: { clip: 'Block_Hit', loop: false, timeScale: 1.6 },
  ref_penalty: { clip: 'Spellcast_Raise', loop: true, timeScale: 0.9 },
  ref_goal: { clip: 'Spellcast_Shoot', loop: true, timeScale: 1.0 },
  ref_faceoff: { clip: 'Interact', loop: true, timeScale: 1.0 },
  ref_distracted: { clip: 'Hit_B', loop: true, timeScale: 1.0 },
  coach_idle: { clip: 'Idle', loop: true, timeScale: 0.95 },
  coach_cast: { clip: 'Spellcast_Long', loop: true, timeScale: 1.25 },
};

/** How much of the body the skating pose drives in each state; the clip keeps the rest. Unlisted states are all clip. */
const POSE_WEIGHTS: Partial<Record<RigAnimState, { legs: number; torso: number }>> = {
  idle: { legs: 1, torso: 1 },
  skate: { legs: 1, torso: 1 },
  sprint: { legs: 1, torso: 1 },
  windup: { legs: 1, torso: 1 },
  shoot: { legs: 1, torso: 1 },
  poke: { legs: 1, torso: 1 },
  sweep: { legs: 1, torso: 0.5 },
  check: { legs: 1, torso: 1 },
  dodge_left: { legs: 1, torso: 0.7 },
  dodge_right: { legs: 1, torso: 0.7 },
  stun: { legs: 1, torso: 0.2 },
  celebrate: { legs: 1, torso: 0.1 },
  getup_front: { legs: 1, torso: 1 },
  goalie_idle: { legs: 1, torso: 1 },
  goalie_save: { legs: 1, torso: 1 },
  ref_penalty: { legs: 1, torso: 0 },
  ref_goal: { legs: 1, torso: 0 },
  ref_faceoff: { legs: 0.6, torso: 0 },
  ref_distracted: { legs: 1, torso: 0 },
};

function moodFor(state: RigAnimState | null, windup: number, hasPuck: boolean): Mood {
  switch (state) {
    case 'celebrate':
      return 'happy';
    case 'knockdown':
    case 'fall_front':
    case 'slump':
    case 'getup':
    case 'getup_front':
    case 'getup_slump':
    case 'stun':
      return 'dazed';
    case 'shoot':
    case 'check':
    case 'goalie_save':
      return 'fierce';
    default:
      return windup > 0.1 ? 'fierce' : hasPuck || state === 'sprint' ? 'focused' : 'calm';
  }
}

/** Stick follow-through per shot: how far it carries along the shot line, how high, and across which way. */
const FOLLOW_THROUGH: Record<ActionKind, { reach: number; lift: number; across: number }> = {
  none: { reach: 0.78, lift: 0.62, across: 1 },
  wrist: { reach: 0.82, lift: 0.5, across: 1 },
  snap: { reach: 0.55, lift: 0.26, across: 0.6 },
  slap: { reach: 0.96, lift: 1.0, across: 1.3 },
  backhand: { reach: 0.7, lift: 0.8, across: -1 },
  onetimer: { reach: 1.0, lift: 0.7, across: 1.4 },
  pass: { reach: 0.5, lift: 0.05, across: 0.6 },
  check: { reach: 0.78, lift: 0.62, across: 1 },
  poke: { reach: 0.78, lift: 0.62, across: 1 },
  rise: { reach: 0.78, lift: 0.62, across: 1 },
};

const HIDE_WEAPON_NAMES = new Set([
  '1H_Axe',
  '1H_Axe_Offhand',
  '2H_Axe',
  'Mug',
  'Barbarian_Round_Shield',
  '1H_Sword',
  '1H_Sword_Offhand',
  '2H_Sword',
  'Badge_Shield',
  'Rectangle_Shield',
  'Round_Shield',
  'Spike_Shield',
  '1H_Wand',
  '2H_Staff',
  'Spellbook',
  'Spellbook_open',
  'Knife',
  'Knife_Offhand',
  '1H_Crossbow',
  '2H_Crossbow',
  'Throwable',
]);

const sharedGeo = {
  box: new THREE.BoxGeometry(1, 1, 1),
  cyl: new THREE.CylinderGeometry(0.5, 0.5, 1, 10),
  sphere: new THREE.SphereGeometry(0.5, 12, 10),
  cone: new THREE.ConeGeometry(0.5, 1, 10),
  shadowDisc: (() => {
    const g = new THREE.CircleGeometry(0.64, 18);
    g.rotateX(-Math.PI / 2);
    return g;
  })(),
  auraRing: (() => {
    const g = new THREE.RingGeometry(0.5, 0.72, 24);
    g.rotateX(-Math.PI / 2);
    return g;
  })(),
  badgeFront: new THREE.PlaneGeometry(0.42, 0.42),
  badgeBack: new THREE.PlaneGeometry(0.46, 0.46),
  skull: new THREE.SphereGeometry(0.39, 18, 14),
  starTip: new THREE.OctahedronGeometry(0.16, 0),
};

const materialCache = new Map<string, THREE.MeshStandardMaterial>();
const badgeTextureCache = new Map<string, THREE.CanvasTexture>();

let cachedShadowMat: THREE.MeshBasicMaterial | null = null;
/** The soft disc under each player: the whole shadow without live shadows, a contact shade with them. */
export function setContactShadow(opacity: number): void {
  getSoftShadowMat().opacity = opacity;
}
function getSoftShadowMat(): THREE.MeshBasicMaterial {
  if (cachedShadowMat) return cachedShadowMat;
  const c = document.createElement('canvas');
  c.width = 64;
  c.height = 64;
  const ctx = c.getContext('2d')!;
  const g = ctx.createRadialGradient(32, 32, 4, 32, 32, 30);
  g.addColorStop(0, 'rgba(7, 18, 38, 0.56)');
  g.addColorStop(0.55, 'rgba(7, 18, 38, 0.30)');
  g.addColorStop(1, 'rgba(7, 18, 38, 0)');
  ctx.fillStyle = g;
  ctx.fillRect(0, 0, 64, 64);
  const tex = new THREE.CanvasTexture(c);
  tex.needsUpdate = true;
  cachedShadowMat = new THREE.MeshBasicMaterial({
    map: tex,
    transparent: true,
    depthWrite: false,
  });
  return cachedShadowMat;
}

function makeMat(
  color: string,
  roughness = 0.72,
  metalness = 0.08,
  emissive?: string,
  emissiveIntensity = 0,
  doubleSide = false
): THREE.MeshStandardMaterial {
  const key = `${color}|${roughness}|${metalness}|${emissive ?? ''}|${emissiveIntensity}|${doubleSide ? '2' : '1'}`;
  const cached = materialCache.get(key);
  if (cached) return cached;
  const mat = new THREE.MeshStandardMaterial({
    color,
    roughness,
    metalness,
    emissive: emissive ? new THREE.Color(emissive) : new THREE.Color('#000000'),
    emissiveIntensity,
    side: doubleSide ? THREE.DoubleSide : THREE.FrontSide,
  });
  materialCache.set(key, mat);
  return mat;
}

function createJerseyBadgeTexture(
  num: number,
  bgHex: string,
  stripeHex: string,
  textHex: string,
  isSami = false
): THREE.CanvasTexture {
  const key = `${num}|${bgHex}|${stripeHex}|${textHex}|${isSami ? 1 : 0}`;
  const cached = badgeTextureCache.get(key);
  if (cached) return cached;
  const c = document.createElement('canvas');
  c.width = 128;
  c.height = 128;
  const ctx = c.getContext('2d')!;
  ctx.fillStyle = bgHex;
  ctx.fillRect(0, 0, 128, 128);

  if (isSami) {
    // Ornate Sámi duodji woven crest with crimson, sunburst gold & white zigzag bands
    ctx.fillStyle = stripeHex;
    ctx.fillRect(0, 0, 128, 22);
    ctx.fillRect(0, 102, 128, 26);

    ctx.fillStyle = '#f7c942';
    ctx.fillRect(0, 22, 128, 7);
    ctx.fillRect(0, 95, 128, 7);

    // Woven diamond zigzag embroidery along top & bottom trim
    ctx.fillStyle = '#fff6dc';
    for (let x = 8; x < 128; x += 16) {
      ctx.beginPath();
      ctx.moveTo(x, 4);
      ctx.lineTo(x + 6, 11);
      ctx.lineTo(x, 18);
      ctx.lineTo(x - 6, 11);
      ctx.closePath();
      ctx.fill();

      ctx.beginPath();
      ctx.moveTo(x, 108);
      ctx.lineTo(x + 6, 115);
      ctx.lineTo(x, 122);
      ctx.lineTo(x - 6, 115);
      ctx.closePath();
      ctx.fill();
    }

    // Gold vertical embroidered framing lines
    ctx.strokeStyle = '#f7c942';
    ctx.lineWidth = 4;
    ctx.strokeRect(4, 4, 120, 120);
  } else {
    ctx.fillStyle = stripeHex;
    ctx.fillRect(0, 98, 128, 16);
    ctx.fillRect(0, 12, 128, 10);
  }

  ctx.fillStyle = textHex;
  ctx.font = 'bold 56px sans-serif';
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.fillText(String(num), 64, 62);
  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.needsUpdate = true;
  badgeTextureCache.set(key, tex);
  return tex;
}

let cachedSamiBandTex: THREE.CanvasTexture | null = null;
function getSamiGaktiBandTexture(): THREE.CanvasTexture {
  if (cachedSamiBandTex) return cachedSamiBandTex;
  const c = document.createElement('canvas');
  c.width = 256;
  c.height = 64;
  const ctx = c.getContext('2d')!;

  // Rich crimson woven base
  ctx.fillStyle = '#d42235';
  ctx.fillRect(0, 0, 256, 64);

  // Sunburst gold top & bottom borders
  ctx.fillStyle = '#f7c942';
  ctx.fillRect(0, 0, 256, 10);
  ctx.fillRect(0, 54, 256, 10);

  // Crisp snow-white inner piping
  ctx.fillStyle = '#fff8e8';
  ctx.fillRect(0, 11, 256, 4);
  ctx.fillRect(0, 49, 256, 4);

  // Repeating Sámi duodji diamond & aurora-mint star weave
  for (let x = 16; x < 256; x += 32) {
    ctx.fillStyle = '#f7c942';
    ctx.beginPath();
    ctx.moveTo(x, 17);
    ctx.lineTo(x + 12, 32);
    ctx.lineTo(x, 47);
    ctx.lineTo(x - 12, 32);
    ctx.closePath();
    ctx.fill();

    ctx.fillStyle = '#2ee8b2';
    ctx.beginPath();
    ctx.moveTo(x, 23);
    ctx.lineTo(x + 6, 32);
    ctx.lineTo(x, 41);
    ctx.lineTo(x - 6, 32);
    ctx.closePath();
    ctx.fill();

    ctx.fillStyle = '#fff8e8';
    ctx.fillRect(x + 14, 29, 4, 6);
  }

  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.wrapS = THREE.RepeatWrapping;
  tex.wrapT = THREE.ClampToEdgeWrapping;
  tex.repeat.set(3, 1);
  tex.needsUpdate = true;
  cachedSamiBandTex = tex;
  return tex;
}

const samiHemGeo = new THREE.CylinderGeometry(0.41, 0.56, 0.25, 16, 1, true);
const samiBeltGeo = new THREE.CylinderGeometry(0.42, 0.43, 0.14, 16, 1, true);
const samiCuffGeo = new THREE.CylinderGeometry(0.145, 0.155, 0.13, 12, 1, true);
const samiLegWrapGeo = new THREE.CylinderGeometry(0.152, 0.144, 0.11, 12, 1, true);

/**
 * Attaches traditional decorative Sámi gákti embroidery, shoulder yokes, hammered-silver risku brooch,
 * studded boagán waist sash with hanging tassels, flared woven tunic hem, embroidered cuffs & vuoddagat leg wraps!
 */
let cachedSamiBandMat: THREE.MeshStandardMaterial | null = null;
function attachSamiGaktiDecorations(
  bones: Map<string, THREE.Object3D>,
  isGoalie: boolean,
  isCoach = false
): void {
  if (!cachedSamiBandMat) {
    cachedSamiBandMat = new THREE.MeshStandardMaterial({
      map: getSamiGaktiBandTexture(),
      roughness: 0.62,
      metalness: 0.08,
      side: THREE.DoubleSide,
    });
  }
  const wovenBandMat = cachedSamiBandMat;
  const crimsonMat = makeMat('#d42235', 0.64);
  const goldMat = makeMat('#f7c942', 0.34, 0.48);
  const silverMat = makeMat('#e9f2fc', 0.2, 0.9);
  const auroraTrimMat = makeMat('#3ce8b5', 0.45, 0.15, '#22b88c', 0.25);

  const chestBone = getBone(bones, 'chest');
  if (chestBone) {
    // 1. Ornate embroidered shoulder yokes (crimson + gold duodji straps sitting cleanly on the shoulders)
    for (const sx of [-1, 1]) {
      const yoke = new THREE.Mesh(sharedGeo.box, crimsonMat);
      yoke.scale.set(0.15, 0.075, 0.52);
      yoke.position.set(sx * 0.31, 0.33, 0);
      yoke.rotation.z = sx * -0.18;

      const goldPipe = new THREE.Mesh(sharedGeo.box, goldMat);
      goldPipe.scale.set(0.175, 0.038, 0.56);
      goldPipe.position.set(sx * 0.31, 0.355, 0);
      goldPipe.rotation.z = sx * -0.18;

      const shoulderBead = new THREE.Mesh(sharedGeo.sphere, auroraTrimMat);
      shoulderBead.scale.setScalar(0.075);
      shoulderBead.position.set(sx * 0.36, 0.35, 0.22);
      chestBone.add(yoke, goldPipe, shoulderBead);
    }

    // 2. Traditional V-collar plastron + gleaming hammered-silver Risku brooch tucked cleanly on upper chest below chin!
    for (const sx of [-1, 1]) {
      const lapel = new THREE.Mesh(sharedGeo.box, crimsonMat);
      lapel.scale.set(0.075, 0.22, 0.05);
      lapel.position.set(sx * 0.1, 0.22, 0.33);
      lapel.rotation.z = sx * 0.36;
      const lapelGold = new THREE.Mesh(sharedGeo.box, goldMat);
      lapelGold.scale.set(0.028, 0.23, 0.058);
      lapelGold.position.set(sx * 0.13, 0.22, 0.335);
      lapelGold.rotation.z = sx * 0.36;
      chestBone.add(lapel, lapelGold);
    }

    const riskuGroup = new THREE.Group();
    riskuGroup.position.set(0, 0.25, 0.365);
    const riskuDisc = new THREE.Mesh(sharedGeo.cyl, silverMat);
    riskuDisc.rotation.x = Math.PI / 2;
    riskuDisc.scale.set(0.135, 0.032, 0.135);
    const riskuGem = new THREE.Mesh(sharedGeo.sphere, goldMat);
    riskuGem.scale.set(0.058, 0.058, 0.04);
    riskuGem.position.z = 0.02;
    riskuGroup.add(riskuDisc, riskuGem);
    // 3 little hammered-silver pendant charms hanging below the risku brooch
    for (const cx of [-0.05, 0, 0.05]) {
      const charm = new THREE.Mesh(sharedGeo.sphere, silverMat);
      charm.scale.set(0.032, 0.048, 0.018);
      charm.position.set(cx, -0.085 - (cx === 0 ? 0.014 : 0), 0.014);
      riskuGroup.add(charm);
    }
    chestBone.add(riskuGroup);

    // Everything from the waist down hangs from the hips on players, whose backs bend while skating
    const hipsBone = isCoach ? undefined : getBone(bones, 'hips');
    const waist = hipsBone ? new THREE.Group() : chestBone;
    if (hipsBone) {
      waist.position.y = 0.3;
      waist.scale.set(0.95, 1, 0.82);
      hipsBone.add(waist);
    }

    // 3. Wide woven Boagán waist sash studded with gleaming silver/gold concho plates + hanging tassels!
    const belt = new THREE.Mesh(samiBeltGeo, wovenBandMat);
    belt.position.set(0, -0.1, 0);
    waist.add(belt);

    for (let i = 0; i < 6; i++) {
      const ang = (i / 6) * Math.PI * 2;
      const stud = new THREE.Mesh(sharedGeo.box, i % 2 === 0 ? silverMat : goldMat);
      stud.scale.set(0.085, 0.085, 0.035);
      stud.position.set(Math.sin(ang) * 0.435, -0.1, Math.cos(ang) * 0.435);
      stud.rotation.y = ang;
      waist.add(stud);
    }

    // Twin festive hanging braided hip tassels
    for (let t = 0; t < 2; t++) {
      const cord = new THREE.Mesh(sharedGeo.cyl, t === 0 ? crimsonMat : goldMat);
      cord.scale.set(0.038, 0.26, 0.038);
      cord.position.set(-0.42 - t * 0.04, -0.25, 0.14 - t * 0.08);
      cord.rotation.z = -0.16;
      const pom = new THREE.Mesh(sharedGeo.sphere, t === 0 ? goldMat : auroraTrimMat);
      pom.scale.setScalar(0.085);
      pom.position.set(-0.44 - t * 0.04, -0.39, 0.14 - t * 0.08);
      waist.add(cord, pom);
    }

    // 4. Flared decorative gákti tunic hem skirt (woven crimson/gold/white diamond trim!)
    const hemSkirt = new THREE.Mesh(samiHemGeo, wovenBandMat);
    hemSkirt.position.set(0, isCoach ? -0.24 : -0.25, 0);
    if (isCoach) hemSkirt.scale.set(1.12, 1.2, 1.12);
    waist.add(hemSkirt);
  }

  // 5. Embroidered crimson-and-gold wrist cuffs on both lower arms
  for (const armName of ['lowerarm.l', 'lowerarm.r']) {
    const armBone = getBone(bones, armName);
    if (!armBone) continue;
    const cuff = new THREE.Mesh(samiCuffGeo, wovenBandMat);
    cuff.position.set(0, 0.16, 0);
    armBone.add(cuff);
  }

  // 6. Traditional woven vuoddagat leg bindings on field skaters' reindeer-hide leggings!
  if (!isGoalie && !isCoach) {
    for (const legName of ['lowerleg.l', 'lowerleg.r']) {
      const legBone = getBone(bones, legName);
      if (!legBone) continue;
      const wrap = new THREE.Mesh(samiLegWrapGeo, wovenBandMat);
      wrap.position.set(0, 0.075, 0);
      legBone.add(wrap);
    }
  }
}

function createTaperedCurvedConeGeometry(
  curve: THREE.CatmullRomCurve3,
  baseRadius: number,
  tipRadius: number,
  tubularSegments = 16,
  radialSegments = 14
): THREE.BufferGeometry {
  const frames = curve.computeFrenetFrames(tubularSegments, false);
  const positions: number[] = [];
  const uvs: number[] = [];
  const indices: number[] = [];

  for (let i = 0; i <= tubularSegments; i++) {
    const t = i / tubularSegments;
    const center = curve.getPointAt(t);
    // Smooth natural felt taper: snug at base, slender & slightly pinched toward drooping tip
    const r = THREE.MathUtils.lerp(baseRadius, tipRadius, Math.pow(t, 0.88));
    const N = frames.normals[i];
    const B = frames.binormals[i];
    for (let j = 0; j <= radialSegments; j++) {
      const a = (j / radialSegments) * Math.PI * 2;
      const cosA = Math.cos(a);
      const sinA = Math.sin(a);
      const vx = center.x + r * (cosA * N.x + sinA * B.x);
      const vy = center.y + r * (cosA * N.y + sinA * B.y);
      const vz = center.z + r * (cosA * N.z + sinA * B.z);
      positions.push(vx, vy, vz);
      uvs.push(j / radialSegments, t);
    }
  }

  const ringVerts = radialSegments + 1;
  for (let i = 0; i < tubularSegments; i++) {
    for (let j = 0; j < radialSegments; j++) {
      const a = i * ringVerts + j;
      const b = (i + 1) * ringVerts + j;
      const c = (i + 1) * ringVerts + (j + 1);
      const d = i * ringVerts + (j + 1);
      // Outward-facing CCW winding so the red felt cone is never backface-culled
      indices.push(a, d, b, b, d, c);
    }
  }

  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
  geo.setAttribute('uv', new THREE.Float32BufferAttribute(uvs, 2));
  geo.setIndex(indices);
  geo.computeVertexNormals();
  return geo;
}

const tonttuConeGeo = createTaperedCurvedConeGeometry(
  new THREE.CatmullRomCurve3([
    new THREE.Vector3(0, 0.6, 0.02),
    new THREE.Vector3(0, 1.02, -0.04),
    new THREE.Vector3(0.06, 1.38, -0.22),
    new THREE.Vector3(0.16, 1.48, -0.52),
  ]),
  0.42,
  0.035,
  16,
  14
);
const tonttuCuffGeo = (() => {
  const g = new THREE.TorusGeometry(0.41, 0.095, 8, 18);
  g.rotateX(Math.PI / 2);
  return g;
})();

function createCandyStripeTexture(): THREE.CanvasTexture {
  const c = document.createElement('canvas');
  c.width = 128;
  c.height = 128;
  const ctx = c.getContext('2d')!;
  ctx.fillStyle = '#d61e2e';
  ctx.fillRect(0, 0, 128, 128);
  ctx.fillStyle = '#f8fbff';
  for (let y = 0; y < 128; y += 32) {
    ctx.fillRect(0, y, 128, 14);
  }
  const tex = new THREE.CanvasTexture(c);
  tex.wrapS = THREE.RepeatWrapping;
  tex.wrapT = THREE.RepeatWrapping;
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.needsUpdate = true;
  return tex;
}

let cachedCandyStripeMat: THREE.MeshStandardMaterial | null = null;
function getCandyStripeMat(): THREE.MeshStandardMaterial {
  if (!cachedCandyStripeMat) {
    cachedCandyStripeMat = new THREE.MeshStandardMaterial({
      map: createCandyStripeTexture(),
      roughness: 0.78,
      side: THREE.DoubleSide,
    });
  }
  return cachedCandyStripeMat;
}

/**
 * Builds an authentic Finnish tonttuhattu with optional color/stripe/jester/star variants!
 */
function buildTonttuHattu(
  variant: 'classic' | 'green_trim' | 'striped' | 'jester_bells' | 'star_tip' | 'santa'
): THREE.Group {
  const hat = new THREE.Group();
  const redFeltMat =
    variant === 'striped'
      ? getCandyStripeMat()
      : makeMat('#d61e2e', 0.78, 0.02, undefined, 0, true);

  const cuffMat =
    variant === 'green_trim'
      ? makeMat('#1f7a3e', 0.85, 0.02)
      : makeMat('#f7faff', 0.9, 0.02);
  const bellMat = makeMat('#ffd452', 0.25, 0.8, '#ffba30', 0.65);

  const cuff = new THREE.Mesh(tonttuCuffGeo, cuffMat);
  cuff.position.set(0, 0.62, 0.02);
  hat.add(cuff);

  if (variant === 'jester_bells') {
    // Playful twin drooping elf cones with two gleaming brass bells!
    for (const sx of [-1, 1]) {
      const sub = new THREE.Mesh(tonttuConeGeo, sx > 0 ? redFeltMat : makeMat('#1c6b3a', 0.8));
      sub.scale.set(0.84, 0.92, 0.84);
      sub.rotation.z = sx * -0.32;
      sub.rotation.y = sx * 0.45;
      hat.add(sub);

      const bell = new THREE.Mesh(sharedGeo.sphere, bellMat);
      bell.scale.setScalar(0.18);
      bell.position.set(sx * 0.56, 1.24, -0.32);
      hat.add(bell);
    }
    return hat;
  }

  const cone = new THREE.Mesh(tonttuConeGeo, redFeltMat);
  hat.add(cone);

  if (variant === 'star_tip') {
    const star = new THREE.Mesh(
      sharedGeo.starTip,
      makeMat('#ffe578', 0.2, 0.5, '#ffca38', 1.4)
    );
    star.position.set(0.17, 1.46, -0.55);
    hat.add(star);
  } else {
    const isBell = variant !== 'santa';
    const tipProp = new THREE.Mesh(sharedGeo.sphere, isBell ? bellMat : makeMat('#f7faff', 0.9));
    tipProp.scale.setScalar(isBell ? 0.18 : 0.24);
    tipProp.position.set(0.17, 1.46, -0.55);
    hat.add(tipProp);
  }

  return hat;
}

/**
 * Builds 10 distinct sculpted 3D hairstyles mounted cleanly on the KayKit head bone.
 */
function buildHairStyle(style: HairStyleId, hairHex: string, accentHex: string): THREE.Group {
  const g = new THREE.Group();
  const hairMat = makeMat(hairHex, 0.84, 0.04);
  const tieMat = makeMat(accentHex, 0.55, 0.15);

  switch (style) {
    case 'braids': {
      // Twin thick braids draping down left/right cheeks + front bangs & temple hair
      const cap = new THREE.Mesh(sharedGeo.sphere, hairMat);
      cap.scale.set(0.8, 0.54, 0.8);
      cap.position.set(0, 0.48, -0.02);
      const bangs = new THREE.Mesh(sharedGeo.box, hairMat);
      bangs.scale.set(0.62, 0.16, 0.18);
      bangs.position.set(0, 0.52, 0.34);
      g.add(cap, bangs);
      for (const sx of [-1, 1]) {
        for (let seg = 0; seg < 4; seg++) {
          const bead = new THREE.Mesh(sharedGeo.sphere, hairMat);
          bead.scale.set(0.18 - seg * 0.015, 0.18, 0.18 - seg * 0.015);
          bead.position.set(sx * (0.37 + seg * 0.02), 0.36 - seg * 0.17, 0.14 - seg * 0.02);
          g.add(bead);
        }
        const tie = new THREE.Mesh(sharedGeo.cyl, tieMat);
        tie.scale.set(0.12, 0.06, 0.12);
        tie.position.set(sx * 0.42, -0.22, 0.08);
        g.add(tie);
      }
      break;
    }

    case 'pigtails': {
      const cap = new THREE.Mesh(sharedGeo.sphere, hairMat);
      cap.scale.set(0.8, 0.52, 0.8);
      cap.position.set(0, 0.48, -0.02);
      // Lush swept bangs + side temple curls clearly visible below any hat cuff!
      const bangs = new THREE.Mesh(sharedGeo.box, hairMat);
      bangs.scale.set(0.62, 0.16, 0.2);
      bangs.position.set(0, 0.51, 0.34);
      bangs.rotation.z = 0.08;
      g.add(cap, bangs);
      for (const sx of [-1, 1]) {
        const temple = new THREE.Mesh(sharedGeo.sphere, hairMat);
        temple.scale.set(0.18, 0.26, 0.2);
        temple.position.set(sx * 0.36, 0.4, 0.18);
        const bow = new THREE.Mesh(sharedGeo.box, tieMat);
        bow.scale.set(0.16, 0.16, 0.16);
        bow.position.set(sx * 0.45, 0.44, -0.02);
        const tail = new THREE.Mesh(sharedGeo.cone, hairMat);
        tail.scale.set(0.28, 0.58, 0.28);
        tail.rotation.z = sx * 0.58;
        tail.rotation.x = Math.PI;
        tail.position.set(sx * 0.58, 0.24, -0.02);
        g.add(temple, bow, tail);
      }
      break;
    }

    case 'long_wave': {
      const crown = new THREE.Mesh(sharedGeo.sphere, hairMat);
      crown.scale.set(0.82, 0.56, 0.82);
      crown.position.set(0, 0.48, -0.04);
      const backFlow = new THREE.Mesh(sharedGeo.box, hairMat);
      backFlow.scale.set(0.74, 0.78, 0.3);
      backFlow.position.set(0, 0.12, -0.34);
      backFlow.rotation.x = 0.16;
      const bangs = new THREE.Mesh(sharedGeo.box, hairMat);
      bangs.scale.set(0.62, 0.17, 0.2);
      bangs.position.set(0.04, 0.52, 0.34);
      bangs.rotation.z = -0.12;
      g.add(crown, backFlow, bangs);
      for (const sx of [-1, 1]) {
        const sideWave = new THREE.Mesh(sharedGeo.box, hairMat);
        sideWave.scale.set(0.16, 0.56, 0.22);
        sideWave.position.set(sx * 0.38, 0.24, 0.08);
        g.add(sideWave);
      }
      break;
    }

    case 'ponytail': {
      const cap = new THREE.Mesh(sharedGeo.sphere, hairMat);
      cap.scale.set(0.8, 0.52, 0.8);
      cap.position.set(0, 0.49, -0.02);
      // Swept bangs + temple framing locks so hair color pops from the front too!
      const bangs = new THREE.Mesh(sharedGeo.box, hairMat);
      bangs.scale.set(0.6, 0.16, 0.2);
      bangs.position.set(-0.04, 0.52, 0.34);
      bangs.rotation.z = 0.12;
      for (const sx of [-1, 1]) {
        const lock = new THREE.Mesh(sharedGeo.sphere, hairMat);
        lock.scale.set(0.16, 0.28, 0.2);
        lock.position.set(sx * 0.36, 0.38, 0.16);
        g.add(lock);
      }
      const tie = new THREE.Mesh(sharedGeo.cyl, tieMat);
      tie.scale.set(0.18, 0.08, 0.18);
      tie.position.set(0.16, 0.44, -0.38);
      tie.rotation.x = 0.9;
      const tail = new THREE.Mesh(sharedGeo.cone, hairMat);
      tail.scale.set(0.3, 0.66, 0.28);
      tail.position.set(0.24, 0.18, -0.46);
      tail.rotation.x = Math.PI - 0.3;
      tail.rotation.z = 0.25;
      g.add(cap, bangs, tie, tail);
      break;
    }

    case 'mohawk': {
      // Bold spiky fringe peeking out right beneath the hat cuff + sideburn tufts + top mohawk spikes!
      for (let i = 0; i < 5; i++) {
        const spike = new THREE.Mesh(sharedGeo.cone, hairMat);
        spike.scale.set(0.18, 0.36 - i * 0.02, 0.2);
        spike.position.set(0, 0.72 - i * 0.05, 0.26 - i * 0.15);
        spike.rotation.x = -0.25 - i * 0.2;
        g.add(spike);
      }
      for (const sx of [-0.2, 0, 0.2]) {
        const frontSpike = new THREE.Mesh(sharedGeo.cone, hairMat);
        frontSpike.scale.set(0.15, 0.26, 0.16);
        frontSpike.position.set(sx, 0.52, 0.37);
        frontSpike.rotation.x = 1.05;
        frontSpike.rotation.z = -sx * 0.8;
        g.add(frontSpike);
      }
      for (const sx of [-1, 1]) {
        const sideburn = new THREE.Mesh(sharedGeo.box, hairMat);
        sideburn.scale.set(0.14, 0.26, 0.2);
        sideburn.position.set(sx * 0.37, 0.38, 0.12);
        g.add(sideburn);
      }
      break;
    }

    case 'curly_puff': {
      const offsets: [number, number, number][] = [
        [0, 0.62, 0.16],
        [-0.28, 0.56, 0.14],
        [0.28, 0.56, 0.14],
        [-0.36, 0.42, -0.04],
        [0.36, 0.42, -0.04],
        [0, 0.56, -0.26],
        [-0.22, 0.46, -0.28],
        [0.22, 0.46, -0.28],
      ];
      for (const [ox, oy, oz] of offsets) {
        const puff = new THREE.Mesh(sharedGeo.sphere, hairMat);
        puff.scale.setScalar(0.32);
        puff.position.set(ox, oy, oz);
        g.add(puff);
      }
      break;
    }

    case 'viking_mane': {
      const back = new THREE.Mesh(sharedGeo.sphere, hairMat);
      back.scale.set(0.84, 0.74, 0.72);
      back.position.set(0, 0.34, -0.18);
      for (const sx of [-1, 1]) {
        const lock = new THREE.Mesh(sharedGeo.cone, hairMat);
        lock.scale.set(0.24, 0.54, 0.24);
        lock.rotation.x = Math.PI;
        lock.position.set(sx * 0.36, 0.12, -0.14);
        g.add(lock);
      }
      g.add(back);
      break;
    }

    case 'topknot': {
      const cap = new THREE.Mesh(sharedGeo.sphere, hairMat);
      cap.scale.set(0.72, 0.44, 0.74);
      cap.position.set(0, 0.5, -0.02);
      const bun = new THREE.Mesh(sharedGeo.sphere, hairMat);
      bun.scale.setScalar(0.26);
      bun.position.set(0, 0.84, -0.08);
      const band = new THREE.Mesh(sharedGeo.cyl, tieMat);
      band.scale.set(0.22, 0.07, 0.22);
      band.position.set(0, 0.72, -0.06);
      g.add(cap, bun, band);
      break;
    }

    case 'shaggy_moss': {
      const tufts: [number, number, number, number][] = [
        [0, 0.66, 0.12, 0.36],
        [-0.32, 0.52, -0.06, 0.32],
        [0.32, 0.52, -0.06, 0.32],
        [0, 0.5, -0.32, 0.42],
        [-0.24, 0.34, -0.34, 0.28],
        [0.24, 0.34, -0.34, 0.28],
      ];
      for (const [tx, ty, tz, s] of tufts) {
        const tuft = new THREE.Mesh(sharedGeo.sphere, hairMat);
        tuft.scale.set(s, s * 0.82, s);
        tuft.position.set(tx, ty, tz);
        g.add(tuft);
      }
      break;
    }

    case 'short_crop':
    default: {
      const crop = new THREE.Mesh(sharedGeo.sphere, hairMat);
      crop.scale.set(0.74, 0.46, 0.76);
      crop.position.set(0, 0.52, -0.02);
      const tuft = new THREE.Mesh(sharedGeo.box, hairMat);
      tuft.scale.set(0.32, 0.14, 0.22);
      tuft.position.set(0, 0.62, 0.28);
      tuft.rotation.x = 0.2;
      g.add(crop, tuft);
      break;
    }
  }

  return g;
}

/**
 * Builds unique sculpted facial features (eyes, eyebrows, nose/snout, cheeks/scars/warpaint/goggles, facial hair).
 */
function buildUniqueFace(char: CharacterSpec, isTroll: boolean, isElf: boolean, rig: FaceRig): THREE.Group {
  const g = new THREE.Group();
  g.add(rig.lids, rig.gaze, rig.mouth);
  const app = char.appearance;
  const hairMat = makeMat(char.hairColor, 0.84);
  const skinMat = makeMat(char.skinTone, 0.78);
  const scleraMat = makeMat('#f8fbff', 0.25);
  const irisMat = makeMat(
    app.eyeColor,
    0.2,
    0.1,
    isTroll ? app.eyeColor : undefined,
    isTroll ? 1.3 : 0
  );
  const pupilMat = makeMat('#0d121a', 0.15);

  const faceZ = 0.37;

  rig.lids.position.y = 0.44;

  // 1. Eyes (sclera + colored iris + pupil!)
  for (const sx of [-1, 1]) {
    const sclera = new THREE.Mesh(sharedGeo.sphere, scleraMat);
    sclera.scale.set(0.14, 0.14, 0.08);
    sclera.position.set(sx * 0.15, 0.36, faceZ);

    const iris = new THREE.Mesh(sharedGeo.sphere, irisMat);
    iris.scale.set(0.09, 0.09, 0.06);
    iris.position.set(sx * 0.15, 0.36, faceZ + 0.032);

    const pupil = new THREE.Mesh(sharedGeo.sphere, pupilMat);
    pupil.scale.set(0.048, 0.048, 0.04);
    pupil.position.set(sx * 0.15, 0.36, faceZ + 0.052);
    const glint = new THREE.Mesh(sharedGeo.sphere, scleraMat);
    glint.scale.setScalar(0.02);
    glint.position.set(sx * 0.15 + 0.018, 0.385, faceZ + 0.068);
    rig.gaze.add(iris, pupil, glint);

    // Upper lid hangs from the top of the eye; scaling it down shuts the eye
    const lid = new THREE.Mesh(sharedGeo.sphere, skinMat);
    lid.scale.set(0.165, 0.16, 0.135);
    lid.position.set(sx * 0.15, -0.08, faceZ + 0.008);
    rig.lids.add(lid);
    g.add(sclera);

    // Expressive eyebrows
    if (app.faceFeature !== 'cyclops_brow') {
      const brow = new THREE.Mesh(sharedGeo.box, hairMat);
      brow.scale.set(0.16, 0.045, 0.06);
      const tilt =
        app.faceFeature === 'fierce_brows'
          ? sx * -0.28
          : app.faceFeature === 'happy_grin'
            ? sx * 0.16
            : sx * -0.06;
      const browBone = rig.addBrow(sx, sx * 0.15, 0.465, faceZ + 0.03, tilt);
      browBone.add(brow);
      g.add(browBone);
    }
  }

  // Pointy elf ears or big troll ears!
  if (isElf || isTroll) {
    for (const sx of [-1, 1]) {
      const ear = new THREE.Mesh(sharedGeo.cone, skinMat);
      ear.scale.set(isTroll ? 0.14 : 0.1, isTroll ? 0.34 : 0.24, 0.1);
      ear.position.set(sx * 0.42, 0.34, 0.02);
      ear.rotation.z = sx * -1.25;
      g.add(ear);
    }
  }

  // 2. Nose / Snout
  if (app.faceFeature === 'big_snout' || isTroll) {
    const snout = new THREE.Mesh(sharedGeo.sphere, skinMat);
    snout.scale.set(0.24, 0.18, 0.24);
    snout.position.set(0, 0.27, faceZ + 0.06);
    g.add(snout);
  } else {
    const nose = new THREE.Mesh(sharedGeo.sphere, skinMat);
    nose.scale.set(0.1, 0.1, 0.12);
    nose.position.set(0, 0.28, faceZ + 0.04);
    g.add(nose);
  }

  // 3. Signature Face Feature
  const feat: FaceFeatureId = app.faceFeature;
  if (feat === 'rosy_cheeks') {
    const blushMat = makeMat('#f06c7a', 0.85);
    for (const sx of [-1, 1]) {
      const cheek = new THREE.Mesh(sharedGeo.sphere, blushMat);
      cheek.scale.set(0.12, 0.08, 0.05);
      cheek.position.set(sx * 0.22, 0.26, faceZ + 0.01);
      g.add(cheek);
    }
  } else if (feat === 'freckles') {
    const freckleMat = makeMat('#a8623e', 0.85);
    for (const sx of [-1, 1]) {
      for (const ox of [-0.04, 0.04]) {
        const dot = new THREE.Mesh(sharedGeo.sphere, freckleMat);
        dot.scale.setScalar(0.032);
        dot.position.set(sx * 0.21 + ox, 0.26 + Math.abs(ox) * 0.3, faceZ + 0.03);
        g.add(dot);
      }
    }
  } else if (feat === 'aurora_paint') {
    const paintMat = makeMat('#46f2b5', 0.3, 0.1, '#32e8a8', 0.9);
    for (const sx of [-1, 1]) {
      const stripe = new THREE.Mesh(sharedGeo.box, paintMat);
      stripe.scale.set(0.13, 0.035, 0.04);
      stripe.position.set(sx * 0.21, 0.26, faceZ + 0.03);
      stripe.rotation.z = sx * -0.18;
      g.add(stripe);
    }
  } else if (feat === 'battle_scar') {
    const scar = new THREE.Mesh(sharedGeo.box, makeMat('#9c363e', 0.75));
    scar.scale.set(0.035, 0.24, 0.04);
    scar.position.set(0.16, 0.35, faceZ + 0.045);
    scar.rotation.z = 0.28;
    g.add(scar);
  } else if (feat === 'workshop_goggles') {
    const brassMat = makeMat('#d49a38', 0.32, 0.78);
    const lensMat = makeMat('#6be8ff', 0.15, 0.2, '#42d4ff', 0.85);
    for (const sx of [-1, 1]) {
      const rim = new THREE.Mesh(sharedGeo.cyl, brassMat);
      rim.scale.set(0.19, 0.08, 0.19);
      rim.rotation.x = Math.PI / 2;
      rim.position.set(sx * 0.15, 0.37, faceZ + 0.05);
      const lens = new THREE.Mesh(sharedGeo.cyl, lensMat);
      lens.scale.set(0.14, 0.09, 0.14);
      lens.rotation.x = Math.PI / 2;
      lens.position.set(sx * 0.15, 0.37, faceZ + 0.055);
      g.add(rim, lens);
    }
    const bridge = new THREE.Mesh(sharedGeo.box, brassMat);
    bridge.scale.set(0.14, 0.04, 0.05);
    bridge.position.set(0, 0.37, faceZ + 0.07);
    g.add(bridge);
  } else if (feat === 'cyclops_brow') {
    const uni = new THREE.Mesh(sharedGeo.box, hairMat);
    uni.scale.set(0.42, 0.065, 0.08);
    uni.position.set(0, 0.49, faceZ + 0.035);
    g.add(uni);
  }

  // Mouth / Grin
  const mouth = new THREE.Mesh(
    sharedGeo.box,
    makeMat(feat === 'happy_grin' ? '#f5f8ff' : '#5e2c2a', 0.6)
  );
  mouth.scale.set(feat === 'happy_grin' ? 0.2 : 0.15, feat === 'happy_grin' ? 0.055 : 0.032, 0.04);
  rig.mouth.position.set(0, 0.17, faceZ + 0.01);
  rig.mouth.add(mouth);

  // 4. Facial Hair / Tusks
  const fh: FacialHairId = app.facialHair;
  if (fh === 'full_beard') {
    const beard = new THREE.Mesh(sharedGeo.cone, hairMat);
    beard.scale.set(0.5, 0.44, 0.34);
    beard.rotation.x = Math.PI;
    beard.position.set(0, 0.06, faceZ - 0.04);
    g.add(beard);
  } else if (fh === 'braided_beard') {
    for (const sx of [-0.12, 0.12]) {
      const braid = new THREE.Mesh(sharedGeo.cone, hairMat);
      braid.scale.set(0.22, 0.52, 0.2);
      braid.rotation.x = Math.PI;
      braid.position.set(sx, 0.02, faceZ - 0.02);
      g.add(braid);
    }
  } else if (fh === 'handlebar') {
    for (const sx of [-1, 1]) {
      const stache = new THREE.Mesh(sharedGeo.box, hairMat);
      stache.scale.set(0.2, 0.06, 0.08);
      stache.position.set(sx * 0.11, 0.21, faceZ + 0.05);
      stache.rotation.z = sx * -0.22;
      g.add(stache);
    }
  } else if (fh === 'goatee') {
    const chin = new THREE.Mesh(sharedGeo.cone, hairMat);
    chin.scale.set(0.2, 0.24, 0.18);
    chin.rotation.x = Math.PI;
    chin.position.set(0, 0.08, faceZ + 0.01);
    g.add(chin);
  } else if (fh === 'stubble') {
    const jaw = new THREE.Mesh(sharedGeo.box, hairMat);
    jaw.scale.set(0.42, 0.12, 0.16);
    jaw.position.set(0, 0.13, faceZ - 0.02);
    g.add(jaw);
  } else if (fh === 'troll_tusks' || fh === 'big_fangs') {
    const boneMat = makeMat('#f0e5c8', 0.48);
    const sz = fh === 'big_fangs' ? 1.45 : 1.0;
    for (const sx of [-1, 1]) {
      const tusk = new THREE.Mesh(sharedGeo.cone, boneMat);
      tusk.scale.set(0.075 * sz, 0.2 * sz, 0.075 * sz);
      tusk.position.set(sx * 0.16, 0.2, faceZ + 0.06);
      tusk.rotation.z = sx * -0.18;
      g.add(tusk);
    }
  }

  return g;
}

/**
 * Builds all 20 unique faction headgear variants directly on the head bone.
 */
function buildHeadgearVariant(
  variant: HeadgearVariantId,
  team: TeamSpec
): THREE.Group {
  const g = new THREE.Group();
  const primaryMat = makeMat(team.primaryColor, 0.72);
  const secondaryMat = makeMat(team.secondaryColor, 0.72);
  const accentMat = makeMat(team.accentColor, 0.45, 0.25);
  const boneMat = makeMat('#ece2c5', 0.5);

  switch (variant) {
    case 'tonttu_classic':
      return buildTonttuHattu('classic');
    case 'tonttu_green_trim':
      return buildTonttuHattu('green_trim');
    case 'tonttu_striped':
      return buildTonttuHattu('striped');
    case 'tonttu_jester_bells':
      return buildTonttuHattu('jester_bells');
    case 'tonttu_star_tip':
      return buildTonttuHattu('star_tip');

    case 'viking_horns': {
      const dome = new THREE.Mesh(sharedGeo.sphere, makeMat('#3a485c', 0.4, 0.6));
      dome.scale.set(0.84, 0.56, 0.84);
      dome.position.y = 0.62;
      const rim = new THREE.Mesh(tonttuCuffGeo, makeMat('#7d8fa6', 0.35, 0.72));
      rim.scale.set(1.04, 0.55, 1.04);
      rim.position.y = 0.54;
      g.add(dome, rim);
      for (const sx of [-1, 1]) {
        const horn = new THREE.Mesh(sharedGeo.cone, boneMat);
        horn.scale.set(0.16, 0.48, 0.16);
        horn.position.set(sx * 0.46, 0.8, 0.02);
        horn.rotation.z = sx * -0.78;
        g.add(horn);
      }
      break;
    }

    case 'knight_visor': {
      const helm = new THREE.Mesh(sharedGeo.sphere, makeMat(team.helmetColor, 0.35, 0.65));
      helm.scale.set(0.85, 0.58, 0.86);
      helm.position.y = 0.62;
      const crest = new THREE.Mesh(sharedGeo.box, accentMat);
      crest.scale.set(0.1, 0.24, 0.54);
      crest.position.set(0, 0.9, -0.04);
      g.add(helm, crest);
      break;
    }

    case 'valkyrie_wings': {
      const helm = new THREE.Mesh(sharedGeo.sphere, makeMat('#c8d8ea', 0.3, 0.75));
      helm.scale.set(0.84, 0.56, 0.84);
      helm.position.y = 0.62;
      g.add(helm);
      const wingMat = makeMat('#f5f9ff', 0.55);
      for (const sx of [-1, 1]) {
        const wing = new THREE.Mesh(sharedGeo.box, wingMat);
        wing.scale.set(0.07, 0.44, 0.24);
        wing.position.set(sx * 0.46, 0.78, -0.08);
        wing.rotation.z = sx * -0.42;
        wing.rotation.x = -0.35;
        g.add(wing);
      }
      break;
    }

    case 'fur_ushanka': {
      const furMat = makeMat('#5a4232', 0.92);
      const top = new THREE.Mesh(sharedGeo.cyl, primaryMat);
      top.scale.set(0.82, 0.34, 0.82);
      top.position.y = 0.74;
      const frontFur = new THREE.Mesh(sharedGeo.box, furMat);
      frontFur.scale.set(0.56, 0.22, 0.14);
      frontFur.position.set(0, 0.72, 0.38);
      g.add(top, frontFur);
      for (const sx of [-1, 1]) {
        const flap = new THREE.Mesh(sharedGeo.box, furMat);
        flap.scale.set(0.14, 0.38, 0.22);
        flap.position.set(sx * 0.44, 0.52, -0.02);
        g.add(flap);
      }
      break;
    }

    case 'knit_beanie': {
      const cuff = new THREE.Mesh(tonttuCuffGeo, secondaryMat);
      cuff.position.set(0, 0.58, 0);
      const dome = new THREE.Mesh(sharedGeo.sphere, primaryMat);
      dome.scale.set(0.76, 0.52, 0.76);
      dome.position.y = 0.68;
      const pom = new THREE.Mesh(sharedGeo.sphere, accentMat);
      pom.scale.setScalar(0.24);
      pom.position.y = 0.98;
      g.add(cuff, dome, pom);
      break;
    }

    case 'four_winds_crown': {
      // Iconic decorative Sámi Four-Winds Hat (Čiehgahpir): crimson-and-gold headband + 4 flared points + gold tassel!
      const goldTrim = makeMat('#f7c942', 0.35, 0.45);
      const furTrim = makeMat('#f2ece0', 0.9);
      const band = new THREE.Mesh(sharedGeo.cyl, secondaryMat);
      band.scale.set(0.84, 0.16, 0.84);
      band.position.y = 0.61;
      const goldBand = new THREE.Mesh(sharedGeo.cyl, goldTrim);
      goldBand.scale.set(0.86, 0.055, 0.86);
      goldBand.position.y = 0.67;
      const furRim = new THREE.Mesh(tonttuCuffGeo, furTrim);
      furRim.scale.set(0.98, 0.55, 0.98);
      furRim.position.y = 0.55;
      const crownBase = new THREE.Mesh(sharedGeo.box, primaryMat);
      crownBase.scale.set(0.66, 0.28, 0.66);
      crownBase.position.y = 0.81;
      crownBase.rotation.y = Math.PI / 4;
      g.add(furRim, band, goldBand, crownBase);

      // 4 iconic flared star-points of the Four Winds tipped with crimson & gold!
      for (let i = 0; i < 4; i++) {
        const ang = (i * Math.PI) / 2 + Math.PI / 4;
        const pt = new THREE.Mesh(sharedGeo.cone, primaryMat);
        pt.scale.set(0.28, 0.42, 0.28);
        pt.position.set(Math.sin(ang) * 0.34, 0.92, Math.cos(ang) * 0.34);
        pt.rotation.z = -Math.sin(ang) * 0.72;
        pt.rotation.x = Math.cos(ang) * 0.72;
        const tip = new THREE.Mesh(sharedGeo.sphere, i % 2 === 0 ? secondaryMat : goldTrim);
        tip.scale.setScalar(0.11);
        tip.position.set(Math.sin(ang) * 0.47, 1.04, Math.cos(ang) * 0.47);
        g.add(pt, tip);
      }

      const tassel = new THREE.Mesh(sharedGeo.sphere, goldTrim);
      tassel.scale.setScalar(0.16);
      tassel.position.y = 1.05;
      g.add(tassel);
      break;
    }

    case 'beaded_band': {
      // Ornate beaded Sámi duodji headband with colorful forehead beads, silver medallion & twin side bead-tassels!
      const silverMat = makeMat('#e9f2fc', 0.2, 0.9);
      const auroraMat = makeMat('#3ce8b5', 0.35, 0.2, '#22b88c', 0.25);
      const band = new THREE.Mesh(tonttuCuffGeo, secondaryMat);
      band.scale.set(1.03, 0.78, 1.03);
      band.position.y = 0.59;
      const goldStripe = new THREE.Mesh(tonttuCuffGeo, accentMat);
      goldStripe.scale.set(1.05, 0.28, 1.05);
      goldStripe.position.y = 0.61;
      const medallion = new THREE.Mesh(sharedGeo.cyl, silverMat);
      medallion.rotation.x = Math.PI / 2;
      medallion.scale.set(0.17, 0.04, 0.17);
      medallion.position.set(0, 0.61, 0.42);
      const gem = new THREE.Mesh(sharedGeo.sphere, auroraMat);
      gem.scale.setScalar(0.085);
      gem.position.set(0, 0.61, 0.45);
      g.add(band, goldStripe, medallion, gem);

      // Colorful woven beads across front + hanging temple bead cords
      for (const sx of [-1, 1]) {
        const b1 = new THREE.Mesh(sharedGeo.sphere, accentMat);
        b1.scale.setScalar(0.075);
        b1.position.set(sx * 0.16, 0.61, 0.4);
        const b2 = new THREE.Mesh(sharedGeo.sphere, auroraMat);
        b2.scale.setScalar(0.07);
        b2.position.set(sx * 0.29, 0.6, 0.32);
        const cord = new THREE.Mesh(sharedGeo.cyl, secondaryMat);
        cord.scale.set(0.04, 0.28, 0.04);
        cord.position.set(sx * 0.42, 0.42, 0.06);
        const drop = new THREE.Mesh(sharedGeo.sphere, accentMat);
        drop.scale.setScalar(0.09);
        drop.position.set(sx * 0.42, 0.26, 0.06);
        g.add(b1, b2, cord, drop);
      }
      break;
    }

    case 'owl_feather_cap': {
      // Snowy reindeer-fur Sámi cap with woven crimson/gold band, silver front brooch & layered owl feathers!
      const cap = new THREE.Mesh(sharedGeo.sphere, makeMat('#f2f6fa', 0.85));
      cap.scale.set(0.84, 0.54, 0.84);
      cap.position.y = 0.64;
      const redBand = new THREE.Mesh(tonttuCuffGeo, secondaryMat);
      redBand.scale.set(1.02, 0.62, 1.02);
      redBand.position.y = 0.57;
      const goldPipe = new THREE.Mesh(tonttuCuffGeo, accentMat);
      goldPipe.scale.set(1.04, 0.24, 1.04);
      goldPipe.position.y = 0.61;
      const brooch = new THREE.Mesh(sharedGeo.sphere, makeMat('#e9f2fc', 0.2, 0.9));
      brooch.scale.set(0.11, 0.11, 0.06);
      brooch.position.set(0, 0.6, 0.43);
      g.add(cap, redBand, goldPipe, brooch);

      for (const sx of [-1, 1]) {
        const featherMain = new THREE.Mesh(sharedGeo.box, accentMat);
        featherMain.scale.set(0.065, 0.42, 0.16);
        featherMain.position.set(sx * 0.41, 0.83, -0.1);
        featherMain.rotation.z = sx * -0.55;
        featherMain.rotation.x = -0.42;
        const featherWhite = new THREE.Mesh(sharedGeo.box, makeMat('#ffffff', 0.7));
        featherWhite.scale.set(0.055, 0.34, 0.13);
        featherWhite.position.set(sx * 0.35, 0.9, -0.2);
        featherWhite.rotation.z = sx * -0.34;
        featherWhite.rotation.x = -0.58;
        g.add(featherMain, featherWhite);
      }
      break;
    }

    case 'aurora_hood': {
      // Embroidered aurora-teal Sámi hood with crimson/gold duodji brow trim, aurora glow piping & silver clasp!
      const trim = new THREE.Mesh(tonttuCuffGeo, makeMat('#46f2b5', 0.45, 0.15, '#26b884', 0.32));
      trim.scale.set(1.03, 0.62, 1.03);
      trim.position.set(0, 0.62, 0);
      const redTrim = new THREE.Mesh(tonttuCuffGeo, secondaryMat);
      redTrim.scale.set(1.04, 0.36, 1.04);
      redTrim.position.set(0, 0.56, 0);
      const goldEdge = new THREE.Mesh(tonttuCuffGeo, accentMat);
      goldEdge.scale.set(1.06, 0.18, 1.06);
      goldEdge.position.set(0, 0.67, 0);
      const hood = new THREE.Mesh(sharedGeo.sphere, primaryMat);
      hood.scale.set(0.88, 0.66, 0.88);
      hood.position.set(0, 0.7, -0.06);
      const crest = new THREE.Mesh(sharedGeo.sphere, accentMat);
      crest.scale.setScalar(0.12);
      crest.position.set(0, 0.64, 0.43);
      g.add(trim, redTrim, goldEdge, hood, crest);
      break;
    }

    case 'ram_horns': {
      for (const sx of [-1, 1]) {
        const h1 = new THREE.Mesh(sharedGeo.cone, boneMat);
        h1.scale.set(0.2, 0.44, 0.2);
        h1.position.set(sx * 0.44, 0.72, -0.04);
        h1.rotation.z = sx * -1.1;
        const h2 = new THREE.Mesh(sharedGeo.cone, boneMat);
        h2.scale.set(0.15, 0.36, 0.15);
        h2.position.set(sx * 0.56, 0.58, 0.12);
        h2.rotation.x = 1.1;
        g.add(h1, h2);
      }
      break;
    }

    case 'broken_horn': {
      const fullHorn = new THREE.Mesh(sharedGeo.cone, boneMat);
      fullHorn.scale.set(0.18, 0.48, 0.18);
      fullHorn.position.set(-0.38, 0.78, 0.04);
      fullHorn.rotation.z = 0.52;
      const stub = new THREE.Mesh(sharedGeo.cyl, boneMat);
      stub.scale.set(0.16, 0.18, 0.16);
      stub.position.set(0.36, 0.68, 0.04);
      stub.rotation.z = -0.5;
      g.add(fullHorn, stub);
      break;
    }

    case 'moss_crown': {
      const ring = new THREE.Mesh(tonttuCuffGeo, makeMat('#3b5922', 0.9));
      ring.position.y = 0.66;
      g.add(ring);
      for (const sx of [-0.32, 0, 0.32]) {
        const spike = new THREE.Mesh(sharedGeo.cone, makeMat('#98f22c', 0.35, 0.1, '#84e81c', 0.8));
        spike.scale.set(0.12, 0.38, 0.12);
        spike.position.set(sx, 0.88, 0.16 - Math.abs(sx) * 0.3);
        g.add(spike);
      }
      break;
    }

    case 'iron_pot': {
      const potMat = makeMat('#343c47', 0.42, 0.75);
      const pot = new THREE.Mesh(sharedGeo.cyl, potMat);
      pot.scale.set(0.84, 0.44, 0.84);
      pot.position.y = 0.74;
      const rim = new THREE.Mesh(tonttuCuffGeo, potMat);
      rim.scale.set(1.12, 0.8, 1.12);
      rim.position.y = 0.56;
      g.add(pot, rim);
      break;
    }

    case 'shroom_cap': {
      const cap = new THREE.Mesh(sharedGeo.sphere, makeMat('#8c2e38', 0.72));
      cap.scale.set(0.96, 0.44, 0.96);
      cap.position.y = 0.74;
      g.add(cap);
      const spotMat = makeMat('#f4ead2', 0.85);
      for (const [sx, sz] of [[-0.26, 0.22], [0.24, 0.18], [0, -0.28], [0.18, -0.18]]) {
        const spot = new THREE.Mesh(sharedGeo.sphere, spotMat);
        spot.scale.setScalar(0.14);
        spot.position.set(sx, 0.88, sz);
        g.add(spot);
      }
      break;
    }

    case 'spiky_horns':
    default: {
      for (const sx of [-1, 1]) {
        const horn = new THREE.Mesh(sharedGeo.cone, boneMat);
        horn.scale.set(0.14, 0.42, 0.14);
        horn.position.set(sx * 0.34, 0.78, 0.08);
        horn.rotation.z = sx * -0.4;
        g.add(horn);
      }
      break;
    }
  }

  return g;
}

function getBone(bones: Map<string, THREE.Object3D>, name: string): THREE.Object3D | undefined {
  return bones.get(name) ?? bones.get(name.toLowerCase().replace(/[^a-z0-9]/g, ''));
}

/**
 * Builds a clean, bold sculpted hockey stick (butt tape, tapered shaft, goalie paddle optional,
 * angled heel & curved taped blade) with grip origin at (0,0,0) and shaft pointing along +Y!
 */
function buildSculptedHockeyStick(
  shaftColor: string,
  tapeColor: string,
  length: number,
  isGoalie: boolean,
  isRightHanded = false
): THREE.Group {
  const stick = new THREE.Group();
  const shaftMat = makeMat(shaftColor, 0.55, 0.08);
  const tapeMat = makeMat(tapeColor, 0.85, 0.04);

  // Butt end extends -0.26 behind grip; shaft runs to +length
  const totalLen = length + 0.26;
  const shaft = new THREE.Mesh(sharedGeo.box, shaftMat);
  shaft.scale.set(0.068, totalLen, 0.052);
  shaft.position.set(0, totalLen * 0.5 - 0.26, 0);
  stick.add(shaft);

  // Grip tape at butt end
  const buttTape = new THREE.Mesh(sharedGeo.box, tapeMat);
  buttTape.scale.set(0.078, 0.24, 0.062);
  buttTape.position.set(0, -0.13, 0);
  stick.add(buttTape);

  // Goalie wide flat paddle near heel
  if (isGoalie) {
    const paddle = new THREE.Mesh(sharedGeo.box, shaftMat);
    paddle.scale.set(0.16, length * 0.45, 0.064);
    paddle.position.set(0, length * 0.74, 0);
    stick.add(paddle);
  }

  // Curved hockey blade angled cleanly off the heel at y = +length (mirrored for right- vs left-handed!)
  const dir = isRightHanded ? -1 : 1;
  const bladeLen = isGoalie ? 0.54 : 0.44;
  const bladeH = isGoalie ? 0.14 : 0.1;
  const bladeLie = 0.78; // classic ~135 deg hockey stick lie so blade sits flat on ice in skating stance
  const blade = new THREE.Mesh(sharedGeo.box, tapeMat);
  blade.scale.set(bladeLen, bladeH, 0.042);
  blade.position.set(
    dir * bladeLen * 0.44 * Math.cos(bladeLie),
    length + bladeLen * 0.44 * Math.sin(bladeLie) - bladeH * 0.35,
    0.015
  );
  blade.rotation.z = dir * bladeLie;
  blade.rotation.y = dir * 0.12;
  stick.add(blade);

  // Sweet-spot puck pocket right on the front face of the hockey blade for realistic puck cradling
  const bladePocket = new THREE.Object3D();
  bladePocket.name = 'blade_pocket';
  bladePocket.position.set(
    blade.position.x + dir * 0.04,
    blade.position.y + 0.03,
    0.015
  );
  stick.add(bladePocket);

  return stick;
}

const SKATE_BLADE_DROP = 0.094;

/**
 * Attaches properly aligned hockey skates to KayKit `foot.l` and `foot.r` bones.
 * KayKit foot bones point ~136° down-forward along local +Y in rest pose, so we cancel
 * each foot bone's rest orientation relative to `modelScene` and center the boot + holder + steel
 * blade cleanly around the actual foot mesh sole.
 */
function attachIceSkates(
  modelScene: THREE.Object3D,
  bones: Map<string, THREE.Object3D>,
  accentHex: string
): void {
  modelScene.updateMatrixWorld(true);
  const invModelWorld = modelScene.matrixWorld.clone().invert();

  const bootMat = makeMat('#161b24', 0.46, 0.22);
  const holderMat = makeMat('#edf3fa', 0.36, 0.12);
  const steelMat = makeMat('#e8f2fc', 0.14, 0.94);
  const laceMat = makeMat(accentHex, 0.55, 0.12);

  const footInModel = new THREE.Matrix4();
  const invFootInModel = new THREE.Matrix4();
  const restPos = new THREE.Vector3();
  const restQuat = new THREE.Quaternion();
  const restScale = new THREE.Vector3();
  const soleCenterInModel = new THREE.Vector3();

  for (const footName of ['foot.l', 'foot.r']) {
    const footBone = getBone(bones, footName);
    if (!footBone) continue;

    footInModel.multiplyMatrices(invModelWorld, footBone.matrixWorld);
    footInModel.decompose(restPos, restQuat, restScale);
    invFootInModel.copy(footInModel).invert();

    // Foot mesh sole in rest pose sits at y = 0, centered at z = +0.065 (heel -0.131, toe +0.264)
    soleCenterInModel.set(restPos.x, 0, 0.065);

    const skate = new THREE.Group();
    skate.position.copy(soleCenterInModel).applyMatrix4(invFootInModel);
    skate.quaternion.copy(restQuat).invert();

    // Molded hockey skate boot wrapping snugly over the KayKit foot
    const bootBase = new THREE.Mesh(sharedGeo.box, bootMat);
    bootBase.scale.set(0.268, 0.118, 0.435);
    bootBase.position.set(0, 0.059, 0.006);

    const toeCap = new THREE.Mesh(sharedGeo.sphere, bootMat);
    toeCap.scale.set(0.262, 0.112, 0.16);
    toeCap.position.set(0, 0.056, 0.188);

    const ankleCuff = new THREE.Mesh(sharedGeo.box, bootMat);
    ankleCuff.scale.set(0.246, 0.088, 0.22);
    ankleCuff.position.set(0, 0.136, -0.072);

    const sideTrim = new THREE.Mesh(sharedGeo.box, laceMat);
    sideTrim.scale.set(0.276, 0.028, 0.27);
    sideTrim.position.set(0, 0.044, -0.02);

    const laceStrip = new THREE.Mesh(sharedGeo.box, laceMat);
    laceStrip.scale.set(0.11, 0.032, 0.185);
    laceStrip.position.set(0, 0.126, 0.058);
    laceStrip.rotation.x = 0.3;

    // Tuuk-style white blade chassis (top plate, twin towers, lower blade clamp)
    const holderTop = new THREE.Mesh(sharedGeo.box, holderMat);
    holderTop.scale.set(0.14, 0.022, 0.36);
    holderTop.position.set(0, -0.011, 0.005);

    const frontTower = new THREE.Mesh(sharedGeo.box, holderMat);
    frontTower.scale.set(0.068, 0.054, 0.085);
    frontTower.position.set(0, -0.036, 0.125);

    const rearTower = new THREE.Mesh(sharedGeo.box, holderMat);
    rearTower.scale.set(0.068, 0.054, 0.085);
    rearTower.position.set(0, -0.036, -0.115);

    const lowerBridge = new THREE.Mesh(sharedGeo.box, holderMat);
    lowerBridge.scale.set(0.052, 0.022, 0.37);
    lowerBridge.position.set(0, -0.058, 0.005);

    // Polished steel runner blade resting flush at y = -SKATE_BLADE_DROP (-0.094)
    const runner = new THREE.Mesh(sharedGeo.box, steelMat);
    runner.scale.set(0.026, 0.036, 0.455);
    runner.position.set(0, -0.076, 0.01);

    skate.add(
      bootBase,
      toeCap,
      ankleCuff,
      sideTrim,
      laceStrip,
      holderTop,
      frontTower,
      rearTower,
      lowerBridge,
      runner
    );
    footBone.add(skate);
  }
}

export interface GoalieMissPose {
  /** 0..1 progress through the whiff animation (0 = puck crossing plane, 1 = recovered). <0 = inactive. */
  phase: number;
  /** Goalie local X side (+1 = left side of torso, -1 = right side of torso). */
  sideSign: number;
  /** True when the shot went high (arm/glove/blocker drops low underneath it). */
  isHigh: boolean;
  /** True when the shot beat the glove/trapper side; false = stick/blocker side. */
  isGloveSide: boolean;
}

export interface ArticulatedRig {
  root: THREE.Group;
  modelRoot: THREE.Object3D;
  mixer: THREE.AnimationMixer;
  shadowMesh: THREE.Mesh;
  auraMesh: THREE.Mesh;
  bladeTipLocal: THREE.Vector3;
  handRightBone: THREE.Object3D | null;
  headBone: THREE.Object3D | null;
  chestBone: THREE.Object3D | null;
  stickMount: THREE.Group | null;
  /** Legs, hips and torso; null for coaches, who stand behind the boards. */
  body: SkatingPose | null;
  getBladePocketWorld: (out: THREE.Vector3) => boolean;
  getAnimState: () => RigAnimState;
  setAnimState: (state: RigAnimState, speedScale?: number) => void;
  setGoalieMissPose: (phase: number, sideSign: number, isHigh: boolean, isGloveSide: boolean) => void;
  /** Stretches the glove (or blocker) arm toward a world point; null eases it back. */
  setGoalieReach: (target: THREE.Vector3 | null, isGlove: boolean) => void;
  setShotContact: (
    puckWorld: THREE.Vector3,
    dirX: number,
    dirZ: number,
    kind: ActionKind
  ) => void;
  alignStickToPuck: (
    puckWorld: THREE.Vector3,
    stickObstacles?: readonly StickObstacle[],
    ownerId?: string
  ) => void;
  updateAnimation: (
    delta: number,
    alignStickToIce?: boolean,
    reachTargetWorld?: THREE.Vector3 | null,
    stickObstacles?: readonly StickObstacle[],
    ownerId?: string,
    ignorePuckCollision?: boolean,
    windupCharge?: number
  ) => void;
}

function selectModelForCharacter(_team: TeamSpec, char: CharacterSpec): KayKitModelKey {
  return char.appearance.modelKey;
}

function createRigController(
  root: THREE.Group,
  modelRoot: THREE.Object3D,
  animRoot: THREE.Object3D,
  clips: Map<string, THREE.AnimationClip>,
  bones: Map<string, THREE.Object3D>,
  shadowMesh: THREE.Mesh,
  auraMesh: THREE.Mesh,
  bladeTipLocal: THREE.Vector3,
  stickMount: THREE.Group | null,
  initialAnim: RigAnimState,
  stickHandBoneOverride?: THREE.Object3D | null,
  isRightHanded = false,
  twoHandedStick = false,
  shape: BodyShape | null = null,
  face: FaceRig | null = null
): ArticulatedRig {
  const mixer = new THREE.AnimationMixer(animRoot);
  const actions = new Map<string, THREE.AnimationAction>();
  let currentState: RigAnimState | null = null;
  let currentAction: THREE.AnimationAction | null = null;

  const handRightBone = stickHandBoneOverride ?? getBone(bones, 'handslot.r') ?? null;
  const bladePocketNode = stickMount?.getObjectByName('blade_pocket') ?? null;
  const bladeSideSign = isRightHanded ? -1 : 1;
  // Two-handed stick arm bone chains:
  // Left-shot (isRightHanded=false): top hand = Right (-X), bottom hand = Left (+X)
  // Right-shot (isRightHanded=true): top hand = Left (+X), bottom hand = Right (-X)
  const chestBone = getBone(bones, 'chest') ?? null;
  const headBone = getBone(bones, 'head') ?? null;
  const topSideSuffix = isRightHanded ? 'l' : 'r';
  const offSideSuffix = isRightHanded ? 'r' : 'l';
  const topUpperArm = getBone(bones, `upperarm.${topSideSuffix}`) ?? null;
  const topLowerArm = getBone(bones, `lowerarm.${topSideSuffix}`) ?? null;
  const offUpperArm = getBone(bones, `upperarm.${offSideSuffix}`) ?? null;
  const offLowerArm = getBone(bones, `lowerarm.${offSideSuffix}`) ?? null;
  const offHandBone = getBone(bones, `handslot.${offSideSuffix}`) ?? null;
  const hasTwoHandChains = Boolean(
    twoHandedStick &&
      chestBone &&
      topUpperArm &&
      topLowerArm &&
      handRightBone &&
      offUpperArm &&
      offLowerArm &&
      offHandBone
  );
  const body = shape ? new SkatingPose((name) => getBone(bones, name), shape, bladeSideSign) : null;
  let smoothedGripBlend = hasTwoHandChains ? 0.92 : 0;
  let strideSwayTime = 0;
  let shootAnimTime = 0;
  let shotContactActive = false;
  let shotKind: ActionKind = 'wrist';
  const shotContactPos = new THREE.Vector3();
  const shotContactDir = new THREE.Vector3(0, 0, 1);
  const setShotContact = (
    puckWorld: THREE.Vector3,
    dirX: number,
    dirZ: number,
    kind: ActionKind
  ): void => {
    shotContactActive = true;
    shotKind = kind;
    if (body) {
      body.motion.action = kind;
      body.motion.actionTime = 0;
    }
    shootAnimTime = 0;
    shotContactPos.copy(puckWorld);
    const len = Math.hypot(dirX, dirZ);
    if (len > 1e-4) {
      shotContactDir.set(dirX / len, 0, dirZ / len);
    } else {
      shotContactDir.set(0, 0, 1);
    }
  };
  const goalieMissPose: GoalieMissPose = {
    phase: -1,
    sideSign: 1,
    isHigh: false,
    isGloveSide: true,
  };
  const setGoalieMissPose = (
    phase: number,
    sideSign: number,
    isHigh: boolean,
    isGloveSide: boolean
  ): void => {
    goalieMissPose.phase = phase;
    goalieMissPose.sideSign = sideSign >= 0 ? 1 : -1;
    goalieMissPose.isHigh = isHigh;
    goalieMissPose.isGloveSide = isGloveSide;
  };

  const goalieReachTarget = new THREE.Vector3();
  let goalieReachGlove = true;
  let goalieReachWanted = false;
  let goalieReachBlend = 0;
  const setGoalieReach = (target: THREE.Vector3 | null, isGlove: boolean): void => {
    goalieReachWanted = target !== null;
    if (!target) return;
    goalieReachTarget.copy(target);
    goalieReachGlove = isGlove;
  };

  const tmpHandWorld = new THREE.Vector3();
  const tmpHandScale = new THREE.Vector3();
  const tmpHandQuat = new THREE.Quaternion();
  const tmpRootQuat = new THREE.Quaternion();
  const tmpChestQuat = new THREE.Quaternion();
  const tmpTargetWorld = new THREE.Vector3();
  const tmpTipWorld = new THREE.Vector3();
  const tmpWorldDir = new THREE.Vector3();
  const tmpBladeHintWorld = new THREE.Vector3();
  const tmpBasisX = new THREE.Vector3();
  const tmpBasisZ = new THREE.Vector3();
  const tmpBasisMat = new THREE.Matrix4();
  const tmpWorldQuat = new THREE.Quaternion();
  const tmpInvQuat = new THREE.Quaternion();
  const tmpTargetQuat = new THREE.Quaternion();
  const tmpSwingQuat = new THREE.Quaternion().setFromEuler(new THREE.Euler(0.35, 0, 0));
  // Pre-allocated scratch math for 2-bone analytical arm IK
  const tmpTopHandTarget = new THREE.Vector3();
  const tmpGripWorld = new THREE.Vector3();
  const tmpPoleWorld = new THREE.Vector3();
  const tmpShaftDir = new THREE.Vector3();
  const tmpOffShoulder = new THREE.Vector3();
  const tmpOffElbow = new THREE.Vector3();
  const tmpOffHandPos = new THREE.Vector3();
  const tmpShoulderRel = new THREE.Vector3();
  const tmpPocketWorld = new THREE.Vector3();
  const tmpDesiredPocket = new THREE.Vector3();
  const tmpPocketErr = new THREE.Vector3();
  const tmpReachDir = new THREE.Vector3();
  const ikS = new THREE.Vector3();
  const ikE = new THREE.Vector3();
  const ikH = new THREE.Vector3();
  const ikToT = new THREE.Vector3();
  const ikDirT = new THREE.Vector3();
  const ikBendDir = new THREE.Vector3();
  const ikCurDir = new THREE.Vector3();
  const ikDesiredUpper = new THREE.Vector3();
  const ikDesiredLower = new THREE.Vector3();
  const ikDeltaQuat = new THREE.Quaternion();
  const ikBoneWorldQ = new THREE.Quaternion();
  const ikParentWorldQ = new THREE.Quaternion();
  const ikParentInvQ = new THREE.Quaternion();
  const ikTargetLocalQ = new THREE.Quaternion();
  const STICK_LOCAL_LEN = 1.48;
  const ICE_BLADE_FLOOR_Y = RINK_DIMENSIONS.iceY + 0.055;

  const solveTwoBoneArmIK = (
    upperArm: THREE.Object3D,
    lowerArm: THREE.Object3D,
    handBone: THREE.Object3D,
    targetWorld: THREE.Vector3,
    poleWorld: THREE.Vector3,
    blend: number
  ): void => {
    if (blend <= 0.005 || !upperArm.parent) return;

    upperArm.getWorldPosition(ikS);
    lowerArm.getWorldPosition(ikE);
    handBone.getWorldPosition(ikH);

    const a = ikS.distanceTo(ikE);
    const b = ikE.distanceTo(ikH);
    if (a < 1e-4 || b < 1e-4) return;

    ikToT.subVectors(targetWorld, ikS);
    const rawDist = ikToT.length();
    if (rawDist < 1e-4) return;
    ikDirT.copy(ikToT).divideScalar(rawDist);

    const minReach = Math.abs(a - b) + 0.015;
    const maxReach = (a + b) * 0.985;
    const d = THREE.MathUtils.clamp(rawDist, minReach, maxReach);

    const cosAlpha = THREE.MathUtils.clamp((a * a + d * d - b * b) / (2 * a * d), -1, 1);
    const sinAlpha = Math.sqrt(Math.max(0, 1 - cosAlpha * cosAlpha));

    ikBendDir.copy(poleWorld).addScaledVector(ikDirT, -poleWorld.dot(ikDirT));
    if (ikBendDir.lengthSq() < 1e-6) {
      ikBendDir.set(0, -1, 0).addScaledVector(ikDirT, ikDirT.y);
      if (ikBendDir.lengthSq() < 1e-6) ikBendDir.set(1, 0, 0);
    }
    ikBendDir.normalize();

    ikDesiredUpper
      .copy(ikDirT)
      .multiplyScalar(cosAlpha)
      .addScaledVector(ikBendDir, sinAlpha)
      .normalize();

    ikCurDir.subVectors(ikE, ikS);
    if (ikCurDir.lengthSq() < 1e-6) return;
    ikCurDir.normalize();
    ikDeltaQuat.setFromUnitVectors(ikCurDir, ikDesiredUpper);
    upperArm.getWorldQuaternion(ikBoneWorldQ);
    upperArm.parent.getWorldQuaternion(ikParentWorldQ);
    ikParentInvQ.copy(ikParentWorldQ).invert();
    ikTargetLocalQ.copy(ikParentInvQ).multiply(ikDeltaQuat).multiply(ikBoneWorldQ);
    upperArm.quaternion.slerp(ikTargetLocalQ, blend);
    upperArm.updateMatrixWorld(true);

    lowerArm.getWorldPosition(ikE);
    handBone.getWorldPosition(ikH);
    ikCurDir.subVectors(ikH, ikE);
    ikDesiredLower.subVectors(targetWorld, ikE);
    if (ikCurDir.lengthSq() < 1e-6 || ikDesiredLower.lengthSq() < 1e-6) return;
    ikCurDir.normalize();
    ikDesiredLower.normalize();

    ikDeltaQuat.setFromUnitVectors(ikCurDir, ikDesiredLower);
    lowerArm.getWorldQuaternion(ikBoneWorldQ);
    upperArm.getWorldQuaternion(ikParentWorldQ);
    ikParentInvQ.copy(ikParentWorldQ).invert();
    ikTargetLocalQ.copy(ikParentInvQ).multiply(ikDeltaQuat).multiply(ikBoneWorldQ);
    lowerArm.quaternion.slerp(ikTargetLocalQ, blend);
    // The stick is aimed from the hand, so the hand has to be where this just put it
    lowerArm.updateMatrixWorld(true);
  };

  // Builds a local stickMount quaternion whose +Y points along worldDir and whose blade plane
  // (bladeSideSign * +X) aligns with bladeHintWorld so the hockey blade never flips or twists randomly.
  const computeLocalStickQuat = (
    worldDir: THREE.Vector3,
    bladeHintWorld: THREE.Vector3,
    handWorldQuat: THREE.Quaternion,
    outLocalQuat: THREE.Quaternion
  ): void => {
    tmpBasisX.copy(bladeHintWorld).addScaledVector(worldDir, -bladeHintWorld.dot(worldDir));
    if (tmpBasisX.lengthSq() < 1e-6) {
      tmpBasisX.set(0, 1, 0).addScaledVector(worldDir, -worldDir.y);
      if (tmpBasisX.lengthSq() < 1e-6) tmpBasisX.set(1, 0, 0);
    }
    tmpBasisX.normalize().multiplyScalar(bladeSideSign);
    tmpBasisZ.crossVectors(tmpBasisX, worldDir).normalize();
    tmpBasisX.crossVectors(worldDir, tmpBasisZ).normalize();
    tmpBasisMat.makeBasis(tmpBasisX, worldDir, tmpBasisZ);
    tmpWorldQuat.setFromRotationMatrix(tmpBasisMat);
    tmpInvQuat.copy(handWorldQuat).invert();
    outLocalQuat.copy(tmpInvQuat).multiply(tmpWorldQuat);
  };

  const getAction = (clipName: string): THREE.AnimationAction | null => {
    let act = actions.get(clipName);
    if (!act) {
      const clip = clips.get(clipName) ?? clips.get('Idle');
      if (!clip) return null;
      act = mixer.clipAction(clip);
      actions.set(clipName, act);
    }
    return act;
  };

  const setAnimState = (state: RigAnimState, speedScale = 1.0) => {
    const cfg = ANIM_CLIP_MAP[state];
    const nextAction = getAction(cfg.clip);
    if (!nextAction) return;

    nextAction.timeScale = cfg.timeScale * speedScale;

    if (state === currentState && currentAction === nextAction) {
      return;
    }

    nextAction.setLoop(cfg.loop ? THREE.LoopRepeat : THREE.LoopOnce, cfg.loop ? Infinity : 1);
    nextAction.clampWhenFinished = !cfg.loop;

    const isStrideSwap =
      (currentState === 'skate' && state === 'sprint') ||
      (currentState === 'sprint' && state === 'skate');
    if (isStrideSwap && currentAction) {
      // Sync normalized stride phase between skate & sprint so hitting Sprint never hitches the legs!
      const prevDur = currentAction.getClip().duration || 1;
      const nextDur = nextAction.getClip().duration || 1;
      const normPhase = (currentAction.time % prevDur) / prevDur;
      nextAction.reset();
      nextAction.time = normPhase * nextDur;
    } else {
      nextAction.reset();
      nextAction.time = cfg.start ?? 0;
    }
    nextAction.play();

    if (currentAction && currentAction !== nextAction) {
      const isSnappy =
        state === 'poke' ||
        state === 'sweep' ||
        state === 'check' ||
        state === 'shoot' ||
        state === 'dodge_left' ||
        state === 'dodge_right';
      const isLocomotion =
        (state === 'idle' || state === 'skate' || state === 'sprint') &&
        (currentState === 'idle' || currentState === 'skate' || currentState === 'sprint');
      const fadeDur = isSnappy ? 0.08 : isLocomotion ? 0.24 : 0.15;
      currentAction.crossFadeTo(nextAction, fadeDur, false);
    }
    currentAction = nextAction;
    currentState = state;
    if (body) {
      if (state === 'check' || state === 'poke' || state === 'getup_front') {
        body.motion.action = state === 'getup_front' ? 'rise' : state;
        body.motion.actionTime = 0;
      } else if (state !== 'shoot') {
        body.motion.action = 'none';
      }
    }
  };

  const cachedBladePocket = new THREE.Vector3();
  let bladePocketCachedFrame = false;

  const updateAnimation = (
    delta: number,
    alignStickToIce = false,
    reachTargetWorld: THREE.Vector3 | null = null,
    stickObstacles?: readonly StickObstacle[],
    ownerId?: string,
    ignorePuckCollision = false,
    windupCharge = 0
  ) => {
    bladePocketCachedFrame = false;
    if (body) {
      const m = body.motion;
      m.windup = windupCharge;
      if (!body.externalPhase) m.actionTime += delta;
      body.advancePhase(delta);
      body.beforeClips();
      if (currentAction && (currentState === 'skate' || currentState === 'sprint')) {
        // Free arms pump in time with the legs
        currentAction.timeScale = 0;
        currentAction.time = m.phase * currentAction.getClip().duration;
      }
    }
    face?.update(delta, moodFor(currentState, windupCharge, ignorePuckCollision));
    mixer.update(delta);
    if (body) {
      const w = currentState ? POSE_WEIGHTS[currentState] : undefined;
      const inNet = currentState === 'goalie_idle' || currentState === 'goalie_save';
      body.apply(delta, w?.legs ?? 0, w?.torso ?? 0, inNet);
    }

    // Goalie ready stance: stick hand low by the pads, glove open at the side, for either handedness
    const goalieReady = !twoHandedStick && (currentState === 'goalie_idle' || currentState === 'goalie_save');
    if (goalieReady && chestBone && topUpperArm && topLowerArm && handRightBone && offUpperArm && offLowerArm && offHandBone) {
      root.updateMatrixWorld(true);
      chestBone.getWorldQuaternion(tmpChestQuat);
      const stickSide = -bladeSideSign;
      tmpTopHandTarget.set(stickSide * 0.46, -0.24, 0.26).applyMatrix4(chestBone.matrixWorld);
      tmpPoleWorld.set(stickSide * 0.7, -0.3, -0.65).normalize().applyQuaternion(tmpChestQuat);
      solveTwoBoneArmIK(topUpperArm, topLowerArm, handRightBone, tmpTopHandTarget, tmpPoleWorld, 1);
      tmpTopHandTarget.set(-stickSide * 0.56, -0.08, 0.3).applyMatrix4(chestBone.matrixWorld);
      tmpPoleWorld.set(-stickSide * 0.6, -0.7, -0.4).normalize().applyQuaternion(tmpChestQuat);
      solveTwoBoneArmIK(offUpperArm, offLowerArm, offHandBone, tmpTopHandTarget, tmpPoleWorld, 1);
    }

    // Goalie whiff/miss arm IK: visibly pulls the glove/blocker/stick OUT of the puck's path
    // right as the shot crosses, then swings wide/late behind the passed puck before recovering!
    const missActive = !twoHandedStick && goalieMissPose.phase >= 0 && goalieMissPose.phase < 1;
    const missPhase = missActive ? goalieMissPose.phase : 1;
    const missBlend = missActive
      ? missPhase < 0.56
        ? 1
        : 1 - THREE.MathUtils.smoothstep(missPhase, 0.56, 1.0)
      : 0;
    const missLateReach = missActive ? THREE.MathUtils.smoothstep(missPhase, 0.24, 0.52) : 0;
    if (missBlend > 0.01 && chestBone) {
      root.updateMatrixWorld(true);
      chestBone.getWorldQuaternion(tmpChestQuat);
      const isGloveMiss = goalieMissPose.isGloveSide;
      const missUpper = isGloveMiss ? offUpperArm : topUpperArm;
      const missLower = isGloveMiss ? offLowerArm : topLowerArm;
      const missHand = isGloveMiss ? offHandBone : handRightBone;
      const missSideX = goalieMissPose.sideSign;
      if (missUpper && missLower && missHand) {
        // Immediate clearance opposite the shot height so puck NEVER ghosts through glove/arm,
        // transitioning into a desperate late swipe toward the shot after it has already passed.
        const clearX = missSideX * (isGloveMiss ? 0.28 : 0.24);
        const reachX = missSideX * (isGloveMiss ? 0.72 : 0.66);
        const clearY = goalieMissPose.isHigh ? -0.38 : 0.36;
        const reachY = goalieMissPose.isHigh ? 0.22 : -0.18;
        const clearZ = goalieMissPose.isHigh ? 0.14 : 0.2;
        const reachZ = 0.42;

        tmpTopHandTarget
          .set(
            THREE.MathUtils.lerp(clearX, reachX, missLateReach),
            THREE.MathUtils.lerp(clearY, reachY, missLateReach),
            THREE.MathUtils.lerp(clearZ, reachZ, missLateReach)
          )
          .applyMatrix4(chestBone.matrixWorld);

        tmpPoleWorld
          .set(missSideX * 0.75, goalieMissPose.isHigh ? -0.65 : 0.45, -0.45)
          .normalize()
          .applyQuaternion(tmpChestQuat);

        solveTwoBoneArmIK(missUpper, missLower, missHand, tmpTopHandTarget, tmpPoleWorld, missBlend);
        missUpper.updateMatrixWorld(true);
      }

      // On glove-side misses, pull the stick/blocker hand slightly across to stay balanced & clear of center
      const otherUpper = isGloveMiss ? topUpperArm : offUpperArm;
      const otherLower = isGloveMiss ? topLowerArm : offLowerArm;
      const otherHand = isGloveMiss ? handRightBone : offHandBone;
      if (otherUpper && otherLower && otherHand) {
        const oppSideX = -missSideX;
        tmpTopHandTarget
          .set(oppSideX * 0.34, goalieMissPose.isHigh ? -0.14 : 0.08, 0.26)
          .applyMatrix4(chestBone.matrixWorld);
        tmpPoleWorld
          .set(oppSideX * 0.8, -0.4, -0.4)
          .normalize()
          .applyQuaternion(tmpChestQuat);
        solveTwoBoneArmIK(
          otherUpper,
          otherLower,
          otherHand,
          tmpTopHandTarget,
          tmpPoleWorld,
          missBlend * 0.55
        );
        otherUpper.updateMatrixWorld(true);
      }
    }

    // Goalie save reach: the hand goes to the exact spot gameplay is testing the puck against
    if (!twoHandedStick) {
      goalieReachBlend = THREE.MathUtils.lerp(
        goalieReachBlend,
        goalieReachWanted && !missActive ? 1 : 0,
        1 - Math.exp(-delta * (goalieReachWanted ? 26 : 7))
      );
      const upper = goalieReachGlove ? offUpperArm : topUpperArm;
      const lower = goalieReachGlove ? offLowerArm : topLowerArm;
      const hand = goalieReachGlove ? offHandBone : handRightBone;
      if (goalieReachBlend > 0.01 && chestBone && upper && lower && hand) {
        root.updateMatrixWorld(true);
        chestBone.getWorldQuaternion(tmpChestQuat);
        tmpPoleWorld.set(0, -0.6, -0.6).normalize().applyQuaternion(tmpChestQuat);
        solveTwoBoneArmIK(upper, lower, hand, goalieReachTarget, tmpPoleWorld, goalieReachBlend);
        upper.updateMatrixWorld(true);
      }
    }

    // Rigid Full-Scene Stick Orientation & Collision Constraint:
    // Keeps blade properly oriented in skating, slap-shot windup, shot follow-through & pokes,
    // while preventing penetration into the ice floor, boards, goals, puck, or other players!
    if (stickMount && handRightBone) {
      root.updateMatrixWorld(true);
      strideSwayTime += delta;

      // Track elapsed shot follow-through time for a dynamic down-and-up strike arc!
      if (currentState === 'shoot') {
        shootAnimTime = Math.min(0.32, shootAnimTime + delta);
      } else {
        shootAnimTime = 0;
        shotContactActive = false;
      }

      // Determine desired two-handed hockey stick grip strength:
      // - 1.0 locked grip whenever carrying the puck, winding up, shooting, or deking
      // - Releases bottom hand naturally on pokes, sweeps, off-puck sprints, celebrations & knockdowns
      const hasPuck = ignorePuckCollision;
      let targetGripBlend = 0;
      if (hasTwoHandChains) {
        if (windupCharge > 0.02 || currentState === 'shoot') {
          targetGripBlend = 1.0;
        } else if (
          currentState === 'poke' ||
          currentState === 'sweep' ||
          currentState === 'knockdown' ||
          currentState === 'stun' ||
          currentState === 'celebrate' ||
          currentState === 'penalty_sit' ||
          currentState === 'spin'
        ) {
          targetGripBlend = 0;
        } else if (hasPuck) {
          targetGripBlend = 1.0;
        } else if (currentState === 'check') {
          targetGripBlend = 0.72;
        } else if (currentState === 'sprint') {
          // Authentic one-handed top-knob sprint when chasing off-puck!
          targetGripBlend = 0.25;
        } else {
          targetGripBlend = 0.94;
        }
      }
      const gripAlpha = delta > 0 ? 1 - Math.exp(-delta * 14) : 1;
      smoothedGripBlend = THREE.MathUtils.lerp(smoothedGripBlend, targetGripBlend, gripAlpha);

      // Phase 1: Position the top hand via 2-bone IK into an athletic hockey grip in front of the hip/torso
      // (stops the Running_A/B arm swing from whipping the stick wildly while skating or carrying the puck!)
      if (hasTwoHandChains && smoothedGripBlend > 0.02 && chestBone && topUpperArm && topLowerArm) {
        chestBone.getWorldQuaternion(tmpChestQuat);
        const topSideSign = -bladeSideSign;
        const swayAmp = hasPuck ? 0.022 : currentState === 'skate' || currentState === 'sprint' ? 0.036 : 0.012;
        const swayX = Math.sin(strideSwayTime * 7.2) * swayAmp;
        const swayY = Math.cos(strideSwayTime * 7.2) * swayAmp * 0.55;

        if (windupCharge > 0.02) {
          const c = THREE.MathUtils.clamp(windupCharge, 0, 1);
          tmpTopHandTarget.set(
            THREE.MathUtils.lerp(topSideSign * 0.16, bladeSideSign * 0.14, c),
            THREE.MathUtils.lerp(-0.02, 0.12, c),
            THREE.MathUtils.lerp(0.32, 0.2, c)
          );
        } else if (currentState === 'shoot') {
          if (shotContactActive) {
            const impactDur = shotKind === 'slap' ? 0.09 : 0.075;
            const fT = THREE.MathUtils.clamp((shootAnimTime - impactDur) / 0.18, 0, 1);
            // Drive top hand slightly forward through puck impact, then lift into follow-through
            tmpTopHandTarget.set(
              THREE.MathUtils.lerp(topSideSign * 0.15, topSideSign * 0.22, fT),
              THREE.MathUtils.lerp(-0.04, 0.08, fT),
              THREE.MathUtils.lerp(0.38, 0.44, fT)
            );
          } else {
            tmpTopHandTarget.set(topSideSign * 0.2, 0.06, 0.42);
          }
        } else if (currentState === 'dodge_left') {
          tmpTopHandTarget.set(topSideSign * 0.14 + 0.12, -0.04, 0.34);
        } else if (currentState === 'dodge_right') {
          tmpTopHandTarget.set(topSideSign * 0.14 - 0.12, -0.04, 0.34);
        } else if (hasPuck) {
          // Tight, low, controlled two-handed puck-handling stance
          tmpTopHandTarget.set(topSideSign * 0.15 + swayX, -0.04 + swayY, 0.34);
        } else {
          tmpTopHandTarget.set(topSideSign * 0.17 + swayX, 0.01 + swayY, 0.32);
        }
        tmpTopHandTarget.applyMatrix4(chestBone.matrixWorld);

        tmpPoleWorld
          .set(topSideSign * 0.85, -0.35, -0.45)
          .normalize()
          .applyQuaternion(tmpChestQuat);
        solveTwoBoneArmIK(
          topUpperArm,
          topLowerArm,
          handRightBone,
          tmpTopHandTarget,
          tmpPoleWorld,
          smoothedGripBlend
        );
      }

      handRightBone.matrixWorld.decompose(tmpHandWorld, tmpHandQuat, tmpHandScale);
      root.getWorldQuaternion(tmpRootQuat);
      const boneScale = (tmpHandScale.x + tmpHandScale.y + tmpHandScale.z) / 3;
      const worldStickLen = STICK_LOCAL_LEN * Math.max(0.25, boneScale);
      const excludeId2 =
        ignorePuckCollision || reachTargetWorld || currentState === 'shoot' ? 'puck' : undefined;

      // Default blade-plane hint in world space: world +Y keeps blade vertical and flat along the ice!
      tmpBladeHintWorld.set(0, 1, 0);

      if (missBlend > 0.01 && !goalieMissPose.isGloveSide && !goalieMissPose.isHigh) {
        // Low stick-side miss: lift and pull the stick blade off the ice during the whiff window
        // so the puck cleanly slides underneath instead of clipping through the paddle/blade!
        const liftFactor = missBlend * (1 - missLateReach * 0.75);
        tmpTargetWorld
          .set(
            bladeSideSign * THREE.MathUtils.lerp(0.22, 0.58, missLateReach),
            THREE.MathUtils.lerp(0.08, 0.72, liftFactor),
            THREE.MathUtils.lerp(0.86, 0.48, liftFactor)
          )
          .applyMatrix4(root.matrixWorld);
        tmpBladeHintWorld.set(0, 1, 0.2).normalize().applyQuaternion(tmpRootQuat);

        constrainStickTipWorld(
          tmpHandWorld,
          tmpTargetWorld,
          worldStickLen,
          ICE_BLADE_FLOOR_Y,
          ownerId,
          stickObstacles,
          excludeId2
        );

        tmpWorldDir.subVectors(tmpTargetWorld, tmpHandWorld);
        if (tmpWorldDir.lengthSq() > 1e-4) {
          tmpWorldDir.normalize();
          computeLocalStickQuat(tmpWorldDir, tmpBladeHintWorld, tmpHandQuat, tmpTargetQuat);
          stickMount.quaternion.slerp(tmpTargetQuat, delta > 0 ? 1 - Math.exp(-delta * 32) : 1);
        }
        stickMount.scale.y = THREE.MathUtils.lerp(stickMount.scale.y, 1.0, delta > 0 ? 1 - Math.exp(-delta * 16) : 1);
      } else if (windupCharge > 0.02) {
        // Authentic circular hockey slap-shot backswing on the player's blade side:
        // Sweeps out around the hip and cocks back/up behind the shoulder with dot(shaft, hint) === 0!
        const c = THREE.MathUtils.clamp(windupCharge, 0, 1);
        const theta = THREE.MathUtils.lerp(-0.68, -3.72, Math.pow(c, 0.82));
        const side =
          bladeSideSign *
          THREE.MathUtils.clamp(
            0.44 + 0.34 * Math.sin(Math.min(1, c * 1.25) * Math.PI) + 0.1 * c,
            0.38,
            0.84
          );
        const planeScale = Math.sqrt(Math.max(0.08, 1 - side * side));
        tmpWorldDir
          .set(side, Math.sin(theta) * planeScale, Math.cos(theta) * planeScale)
          .normalize()
          .applyQuaternion(tmpRootQuat);

        tmpTargetWorld.copy(tmpHandWorld).addScaledVector(tmpWorldDir, worldStickLen);

        constrainStickTipWorld(
          tmpHandWorld,
          tmpTargetWorld,
          worldStickLen,
          ICE_BLADE_FLOOR_Y,
          ownerId,
          stickObstacles,
          'puck'
        );

        tmpWorldDir.subVectors(tmpTargetWorld, tmpHandWorld);
        if (tmpWorldDir.lengthSq() > 1e-4) {
          tmpWorldDir.normalize();
          // Blade hint stays 90° ahead of the shaft in the forward swing direction (zero flip/twist!)
          tmpBladeHintWorld
            .set(0, Math.cos(theta), -Math.sin(theta))
            .normalize()
            .applyQuaternion(tmpRootQuat);
          computeLocalStickQuat(tmpWorldDir, tmpBladeHintWorld, tmpHandQuat, tmpTargetQuat);
          stickMount.quaternion.slerp(tmpTargetQuat, delta > 0 ? 1 - Math.exp(-delta * 24) : 1);
        }
        stickMount.scale.y = THREE.MathUtils.lerp(stickMount.scale.y, 1.0, delta > 0 ? 1 - Math.exp(-delta * 16) : 1);
      } else if (currentState === 'shoot' || currentState === 'poke') {
        // Dynamic puck-locked strike arc (zero launch delay!) or extended one-handed poke check
        if (currentState === 'shoot') {
          if (shotContactActive) {
            const impactDur = shotKind === 'slap' ? 0.09 : 0.075;
            const followT = THREE.MathUtils.clamp((shootAnimTime - impactDur) / 0.19, 0, 1);
            const easedFollow = 1 - Math.pow(1 - followT, 2.2);

            // Base contact spot right behind the puck along the shot line so the blade face slaps it squarely
            const backOffset = shotKind === 'slap' ? 0.065 : 0.05;
            const contactY = Math.max(
              ICE_BLADE_FLOOR_Y,
              shotContactPos.y > RINK_DIMENSIONS.iceY + 0.14
                ? shotContactPos.y - 0.035
                : ICE_BLADE_FLOOR_Y
            );
            tmpDesiredPocket.set(
              shotContactPos.x - shotContactDir.x * backOffset,
              contactY,
              shotContactPos.z - shotContactDir.z * backOffset
            );

            // Gently lean top hand toward the puck on stretched one-timers / off-center shots
            if (followT < 0.35 && hasTwoHandChains && chestBone && topUpperArm && topLowerArm) {
              const localPocketEst = bladePocketNode
                ? Math.max(STICK_LOCAL_LEN, bladePocketNode.position.length()) * Math.max(0.25, boneScale)
                : worldStickLen;
              const dHand = tmpHandWorld.distanceTo(tmpDesiredPocket);
              if (dHand > localPocketEst * 0.94) {
                const pullAmt = THREE.MathUtils.clamp(
                  (dHand - localPocketEst * 0.94) / 0.5,
                  0,
                  0.22
                ) * (1 - followT / 0.35);
                tmpReachDir.subVectors(tmpDesiredPocket, tmpHandWorld);
                if (tmpReachDir.lengthSq() > 1e-5) {
                  tmpReachDir.normalize();
                  tmpTopHandTarget.copy(tmpHandWorld).addScaledVector(tmpReachDir, pullAmt);
                  chestBone.getWorldQuaternion(tmpChestQuat);
                  const topSideSign = -bladeSideSign;
                  tmpPoleWorld
                    .set(topSideSign * 0.85, -0.35, -0.45)
                    .normalize()
                    .applyQuaternion(tmpChestQuat);
                  solveTwoBoneArmIK(
                    topUpperArm,
                    topLowerArm,
                    handRightBone,
                    tmpTopHandTarget,
                    tmpPoleWorld,
                    smoothedGripBlend
                  );
                  topUpperArm.updateMatrixWorld(true);
                  handRightBone.matrixWorld.decompose(tmpHandWorld, tmpHandQuat, tmpHandScale);
                }
              }
            }

            if (shootAnimTime <= impactDur) {
              // Phase A: Drive the curved blade pocket directly onto the exact puck contact point!
              tmpTargetWorld.copy(tmpDesiredPocket);
              tmpBladeHintWorld.set(0, 1, 0.2).normalize().applyQuaternion(tmpRootQuat);
              const localPocketLen = bladePocketNode
                ? Math.max(STICK_LOCAL_LEN, bladePocketNode.position.length()) * Math.max(0.25, boneScale)
                : worldStickLen;

              tmpWorldDir.subVectors(tmpDesiredPocket, tmpHandWorld);
              const p1Dist = tmpWorldDir.length();
              if (p1Dist > 0.04) {
                tmpWorldDir.divideScalar(p1Dist);
                computeLocalStickQuat(tmpWorldDir, tmpBladeHintWorld, tmpHandQuat, stickMount.quaternion);
                stickMount.scale.y = THREE.MathUtils.clamp(p1Dist / Math.max(0.1, localPocketLen), 0.88, 1.4);
                stickMount.updateMatrixWorld(true);

                // Cancel exact curved blade-pocket offset so the taped face strikes dead-on the puck!
                if (bladePocketNode) {
                  bladePocketNode.getWorldPosition(tmpPocketWorld);
                  tmpPocketErr.subVectors(tmpDesiredPocket, tmpPocketWorld);
                  tmpTipWorld.set(0, STICK_LOCAL_LEN, 0).applyMatrix4(stickMount.matrixWorld);
                  tmpTargetWorld.copy(tmpTipWorld).add(tmpPocketErr);
                }
              }

              constrainStickTipWorld(
                tmpHandWorld,
                tmpTargetWorld,
                worldStickLen * 1.4,
                Math.min(ICE_BLADE_FLOOR_Y, tmpDesiredPocket.y),
                ownerId,
                stickObstacles,
                'puck'
              );

              tmpWorldDir.subVectors(tmpTargetWorld, tmpHandWorld);
              const p2Dist = tmpWorldDir.length();
              if (p2Dist > 0.04) {
                tmpWorldDir.divideScalar(p2Dist);
                computeLocalStickQuat(tmpWorldDir, tmpBladeHintWorld, tmpHandQuat, tmpTargetQuat);
                // Snap immediately on first impact frames so backswings strike straight through the puck
                const blend = shootAnimTime <= 0.048 ? 1.0 : delta > 0 ? 1 - Math.exp(-delta * 42) : 1;
                stickMount.quaternion.slerp(tmpTargetQuat, blend);
                const targetLenScale = THREE.MathUtils.clamp(p2Dist / Math.max(0.1, worldStickLen), 0.88, 1.4);
                stickMount.scale.y = THREE.MathUtils.lerp(stickMount.scale.y, targetLenScale, blend);
              }
            } else {
              // Phase B: Sweep smoothly forward & up from the exact contact point along the shot line
              const crossRightX = -shotContactDir.z;
              const crossRightZ = shotContactDir.x;
              const follow = FOLLOW_THROUGH[shotKind];
              const sweepFwd = easedFollow * follow.reach;
              const sweepLift = easedFollow * follow.lift;
              const sweepAcross = easedFollow * -bladeSideSign * 0.34 * follow.across;
              tmpTargetWorld.set(
                tmpDesiredPocket.x + shotContactDir.x * sweepFwd + crossRightX * sweepAcross,
                Math.max(ICE_BLADE_FLOOR_Y, tmpDesiredPocket.y + sweepLift),
                tmpDesiredPocket.z + shotContactDir.z * sweepFwd + crossRightZ * sweepAcross
              );
              tmpBladeHintWorld
                .set(0, 1, 0.2 - 0.56 * easedFollow)
                .normalize()
                .applyQuaternion(tmpRootQuat);

              constrainStickTipWorld(
                tmpHandWorld,
                tmpTargetWorld,
                worldStickLen,
                ICE_BLADE_FLOOR_Y,
                ownerId,
                stickObstacles,
                'puck'
              );

              tmpWorldDir.subVectors(tmpTargetWorld, tmpHandWorld);
              if (tmpWorldDir.lengthSq() > 1e-4) {
                tmpWorldDir.normalize();
                computeLocalStickQuat(tmpWorldDir, tmpBladeHintWorld, tmpHandQuat, tmpTargetQuat);
                stickMount.quaternion.slerp(tmpTargetQuat, delta > 0 ? 1 - Math.exp(-delta * 26) : 1);
              }
              stickMount.scale.y = THREE.MathUtils.lerp(
                stickMount.scale.y,
                1.0,
                delta > 0 ? 1 - Math.exp(-delta * 16) : 1
              );
            }
          } else {
            // Fallback strike arc (e.g., legacy replays without stored shot contact) starting low on the ice
            const arcT = THREE.MathUtils.clamp(shootAnimTime / 0.24, 0, 1);
            const easedArc = 1 - Math.pow(1 - arcT, 3);
            const shootTheta = THREE.MathUtils.lerp(-0.62, 0.72, easedArc);
            const acrossSide = THREE.MathUtils.lerp(bladeSideSign * 0.2, -bladeSideSign * 0.4, easedArc);
            tmpWorldDir
              .set(acrossSide, Math.sin(shootTheta) * 0.92, Math.cos(shootTheta) * 0.92)
              .normalize()
              .applyQuaternion(tmpRootQuat);
            tmpTargetWorld.copy(tmpHandWorld).addScaledVector(tmpWorldDir, worldStickLen);
            tmpBladeHintWorld
              .set(0, Math.cos(shootTheta), -Math.sin(shootTheta) - 0.26 * easedArc)
              .normalize()
              .applyQuaternion(tmpRootQuat);

            constrainStickTipWorld(
              tmpHandWorld,
              tmpTargetWorld,
              worldStickLen,
              ICE_BLADE_FLOOR_Y,
              ownerId,
              stickObstacles,
              'puck'
            );

            tmpWorldDir.subVectors(tmpTargetWorld, tmpHandWorld);
            if (tmpWorldDir.lengthSq() > 1e-4) {
              tmpWorldDir.normalize();
              computeLocalStickQuat(tmpWorldDir, tmpBladeHintWorld, tmpHandQuat, tmpTargetQuat);
              stickMount.quaternion.slerp(tmpTargetQuat, delta > 0 ? 1 - Math.exp(-delta * 26) : 1);
            }
            stickMount.scale.y = THREE.MathUtils.lerp(
              stickMount.scale.y,
              1.0,
              delta > 0 ? 1 - Math.exp(-delta * 16) : 1
            );
          }
        } else {
          tmpTargetWorld.set(bladeSideSign * 0.14, 0.14, 1.48).applyMatrix4(root.matrixWorld);

          constrainStickTipWorld(
            tmpHandWorld,
            tmpTargetWorld,
            worldStickLen,
            ICE_BLADE_FLOOR_Y,
            ownerId,
            stickObstacles,
            excludeId2
          );

          tmpWorldDir.subVectors(tmpTargetWorld, tmpHandWorld);
          if (tmpWorldDir.lengthSq() > 1e-4) {
            tmpWorldDir.normalize();
            computeLocalStickQuat(tmpWorldDir, tmpBladeHintWorld, tmpHandQuat, tmpTargetQuat);
            stickMount.quaternion.slerp(tmpTargetQuat, delta > 0 ? 1 - Math.exp(-delta * 26) : 1);
          }
          stickMount.scale.y = THREE.MathUtils.lerp(
            stickMount.scale.y,
            1.0,
            delta > 0 ? 1 - Math.exp(-delta * 16) : 1
          );
        }
      } else if (alignStickToIce || reachTargetWorld) {
        if (reachTargetWorld) {
          tmpTargetWorld.copy(reachTargetWorld);
          // Softly cup blade forward when reaching to catch an incoming pass
          tmpBladeHintWorld.set(0, 1, 0.26).normalize().applyQuaternion(tmpRootQuat);
        } else {
          // Single-source-of-truth stickhandling cradle when carrying the puck (puck rides this blade!)
          tmpTargetWorld.copy(bladeTipLocal);
          if (hasPuck && twoHandedStick) {
            tmpTargetWorld.x += Math.sin(strideSwayTime * 4.4) * 0.14;
            tmpTargetWorld.z += Math.cos(strideSwayTime * 4.4) * 0.04;
            // Subtle forward blade cupping keeps puck trapped on the ice
            tmpBladeHintWorld.set(0, 1, 0.22).normalize().applyQuaternion(tmpRootQuat);
          } else if (currentState === 'sprint' && !hasPuck) {
            // Trail blade slightly behind/side when sprinting off-puck with one hand on the knob
            tmpTargetWorld.x += bladeSideSign * 0.34;
            tmpTargetWorld.z -= 0.26;
          }
          tmpTargetWorld.applyMatrix4(root.matrixWorld);
        }
        tmpTargetWorld.y = Math.max(ICE_BLADE_FLOOR_Y, tmpTargetWorld.y);

        // Slide horizontally to rigid stick floor-contact distance first
        let hx = tmpTargetWorld.x - tmpHandWorld.x;
        let hz = tmpTargetWorld.z - tmpHandWorld.z;
        const hDist = Math.hypot(hx, hz);
        if (hDist > 1e-4) {
          hx /= hDist;
          hz /= hDist;
        } else {
          hx = Math.sin(root.rotation.y);
          hz = Math.cos(root.rotation.y);
        }

        const dy = Math.max(0, tmpHandWorld.y - ICE_BLADE_FLOOR_Y);
        if (dy < worldStickLen) {
          const minHorizForFloor = Math.sqrt(Math.max(0.01, worldStickLen * worldStickLen - dy * dy));
          const desiredHoriz = reachTargetWorld ? Math.max(minHorizForFloor, hDist) : minHorizForFloor;
          tmpTargetWorld.set(
            tmpHandWorld.x + hx * desiredHoriz,
            ICE_BLADE_FLOOR_Y,
            tmpHandWorld.z + hz * desiredHoriz
          );
        }

        // Constrain target against ice floor, dasher boards, goals, puck, other players & props!
        constrainStickTipWorld(
          tmpHandWorld,
          tmpTargetWorld,
          worldStickLen,
          ICE_BLADE_FLOOR_Y,
          ownerId,
          stickObstacles,
          excludeId2
        );

        tmpWorldDir.subVectors(tmpTargetWorld, tmpHandWorld);
        const reachDist = tmpWorldDir.length();
        if (reachDist > 0.01) {
          tmpWorldDir.divideScalar(reachDist);
          computeLocalStickQuat(tmpWorldDir, tmpBladeHintWorld, tmpHandQuat, tmpTargetQuat);
          stickMount.quaternion.slerp(tmpTargetQuat, delta > 0 ? 1 - Math.exp(-delta * 26) : 1);

          const desiredLenScale =
            reachTargetWorld && reachDist > worldStickLen
              ? THREE.MathUtils.clamp(reachDist / worldStickLen, 1.0, 1.3)
              : 1.0;
          stickMount.scale.y = THREE.MathUtils.lerp(
            stickMount.scale.y,
            desiredLenScale,
            delta > 0 ? 1 - Math.exp(-delta * 18) : 1
          );
        }
      } else {
        // Free swing poses (sweeps, spins, knockdowns, celebrations)
        stickMount.scale.y = THREE.MathUtils.lerp(stickMount.scale.y, 1.0, delta > 0 ? 1 - Math.exp(-delta * 14) : 1);
        stickMount.quaternion.slerp(tmpSwingQuat, delta > 0 ? 1 - Math.exp(-delta * 12) : 1);
      }

      // Final hard non-penetration pass on the actual post-slerp world stick tip:
      // Guarantees zero clipping into ice, boards, goal cages, puck, players, or props even on rapid turns!
      stickMount.updateMatrixWorld(true);
      const activeStickLen = worldStickLen * Math.max(0.5, stickMount.scale.y);
      tmpTipWorld.set(0, STICK_LOCAL_LEN, 0).applyMatrix4(stickMount.matrixWorld);
      const origX = tmpTipWorld.x;
      const origY = tmpTipWorld.y;
      const origZ = tmpTipWorld.z;

      constrainStickTipWorld(
        tmpHandWorld,
        tmpTipWorld,
        activeStickLen,
        ICE_BLADE_FLOOR_Y,
        ownerId,
        stickObstacles,
        windupCharge > 0.02 ? 'puck' : excludeId2
      );

      let stickAdjusted = false;
      if (
        Math.abs(tmpTipWorld.x - origX) > 0.004 ||
        Math.abs(tmpTipWorld.y - origY) > 0.004 ||
        Math.abs(tmpTipWorld.z - origZ) > 0.004
      ) {
        tmpWorldDir.subVectors(tmpTipWorld, tmpHandWorld);
        if (tmpWorldDir.lengthSq() > 1e-4) {
          tmpWorldDir.normalize();
          computeLocalStickQuat(tmpWorldDir, tmpBladeHintWorld, tmpHandQuat, stickMount.quaternion);
          stickAdjusted = true;
        }
      }

      // Phase 2: Lock the bottom hand onto the constrained hockey stick shaft via analytical 2-bone IK!
      if (hasTwoHandChains && smoothedGripBlend > 0.02 && chestBone && offUpperArm && offLowerArm && offHandBone) {
        if (stickAdjusted) stickMount.updateMatrixWorld(true);
        handRightBone.getWorldPosition(tmpHandWorld);
        tmpTipWorld.set(0, STICK_LOCAL_LEN, 0).applyMatrix4(stickMount.matrixWorld);
        tmpShaftDir.subVectors(tmpTipWorld, tmpHandWorld);
        const shaftLen = tmpShaftDir.length();
        if (shaftLen > 0.05) {
          tmpShaftDir.divideScalar(shaftLen);

          offUpperArm.getWorldPosition(tmpOffShoulder);
          offLowerArm.getWorldPosition(tmpOffElbow);
          offHandBone.getWorldPosition(tmpOffHandPos);
          const armReach =
            (tmpOffShoulder.distanceTo(tmpOffElbow) + tmpOffElbow.distanceTo(tmpOffHandPos)) * 0.95;

          const minGrip = 0.2 * boneScale;
          const maxGrip = 0.46 * boneScale;
          // Slide bottom hand lower down the shaft for slap-shot leverage!
          let prefGrip = (windupCharge > 0.02 ? THREE.MathUtils.lerp(0.33, 0.43, windupCharge) : hasPuck ? 0.33 : 0.31) * boneScale;

          // Keep grip point within bottom arm's physical reach by sliding cleanly along the shaft if needed
          tmpShoulderRel.subVectors(tmpOffShoulder, tmpHandWorld);
          const sClosest = tmpShoulderRel.dot(tmpShaftDir);
          const perpSq = Math.max(0, tmpShoulderRel.lengthSq() - sClosest * sClosest);
          const maxReachSq = armReach * armReach;
          if (perpSq + (prefGrip - sClosest) * (prefGrip - sClosest) > maxReachSq) {
            const halfChord = Math.sqrt(Math.max(0, maxReachSq - perpSq));
            prefGrip = THREE.MathUtils.clamp(
              prefGrip,
              sClosest - halfChord,
              sClosest + halfChord
            );
          }
          const finalGrip = THREE.MathUtils.clamp(prefGrip, minGrip, maxGrip);
          tmpGripWorld.copy(tmpHandWorld).addScaledVector(tmpShaftDir, finalGrip);

          chestBone.getWorldQuaternion(tmpChestQuat);
          tmpPoleWorld
            .set(bladeSideSign * 0.85, -0.35, -0.45)
            .normalize()
            .applyQuaternion(tmpChestQuat);

          solveTwoBoneArmIK(
            offUpperArm,
            offLowerArm,
            offHandBone,
            tmpGripWorld,
            tmpPoleWorld,
            smoothedGripBlend
          );
        }
      }
      if (bladePocketNode) {
        bladePocketNode.getWorldPosition(cachedBladePocket);
        bladePocketCachedFrame = true;
      }
    }
  };

  setAnimState(initialAnim);
  mixer.update(0.01);

  const getBladePocketWorld = (out: THREE.Vector3): boolean => {
    if (!bladePocketNode) return false;
    if (bladePocketCachedFrame) {
      out.copy(cachedBladePocket);
      return true;
    }
    root.updateMatrixWorld(true);
    bladePocketNode.getWorldPosition(cachedBladePocket);
    bladePocketCachedFrame = true;
    out.copy(cachedBladePocket);
    return true;
  };

  /**
   * Aligns the rendered 3D hockey stick blade and lower-hand 2-bone IK directly onto the
   * final world position of the carried puck AFTER physics, chest twist, collisions, and
   * board/goal clamping — without mutating `cachedBladePocket` so puck movement stays unchanged.
   */
  const alignStickToPuck = (
    puckWorld: THREE.Vector3,
    stickObstacles?: readonly StickObstacle[],
    ownerId?: string
  ): void => {
    if (!stickMount || !handRightBone || !bladePocketNode || !twoHandedStick) return;

    root.updateMatrixWorld(true);
    handRightBone.matrixWorld.decompose(tmpHandWorld, tmpHandQuat, tmpHandScale);
    root.getWorldQuaternion(tmpRootQuat);

    const boneScale = (tmpHandScale.x + tmpHandScale.y + tmpHandScale.z) / 3;
    const worldStickLen = STICK_LOCAL_LEN * Math.max(0.25, boneScale);
    const localPocketLen = Math.max(STICK_LOCAL_LEN, bladePocketNode.position.length());
    const worldPocketLen = localPocketLen * Math.max(0.25, boneScale);

    // Offset blade pocket slightly behind/inside the puck radially so the puck rests against
    // the taped front face of the blade instead of embedding inside the wood!
    let radX = puckWorld.x - root.position.x;
    let radZ = puckWorld.z - root.position.z;
    const radDist = Math.hypot(radX, radZ);
    if (radDist > 0.04) {
      radX /= radDist;
      radZ /= radDist;
    } else {
      radX = Math.sin(root.rotation.y);
      radZ = Math.cos(root.rotation.y);
    }

    const isAirborne = puckWorld.y > RINK_DIMENSIONS.iceY + 0.14;
    const backOffset = isAirborne ? 0.03 : 0.055;
    tmpDesiredPocket.set(
      puckWorld.x - radX * backOffset,
      isAirborne ? Math.max(ICE_BLADE_FLOOR_Y, puckWorld.y - 0.035) : ICE_BLADE_FLOOR_Y,
      puckWorld.z - radZ * backOffset
    );

    // Gently extend/lean the top hand toward wide dekes, orbits, or catch-in pucks
    // so both arms visibly drive the stick toward the puck!
    const handToPocketDist = tmpHandWorld.distanceTo(tmpDesiredPocket);
    if (
      hasTwoHandChains &&
      smoothedGripBlend > 0.02 &&
      chestBone &&
      topUpperArm &&
      topLowerArm &&
      handToPocketDist > worldPocketLen * 0.96
    ) {
      const pullAmt = THREE.MathUtils.clamp(
        (handToPocketDist - worldPocketLen * 0.96) / 0.55,
        0,
        0.18
      );
      tmpReachDir.subVectors(tmpDesiredPocket, tmpHandWorld);
      if (tmpReachDir.lengthSq() > 1e-5) {
        tmpReachDir.normalize();
        tmpTopHandTarget.copy(tmpHandWorld).addScaledVector(tmpReachDir, pullAmt);
        chestBone.getWorldQuaternion(tmpChestQuat);
        const topSideSign = -bladeSideSign;
        tmpPoleWorld
          .set(topSideSign * 0.85, -0.35, -0.45)
          .normalize()
          .applyQuaternion(tmpChestQuat);
        solveTwoBoneArmIK(
          topUpperArm,
          topLowerArm,
          handRightBone,
          tmpTopHandTarget,
          tmpPoleWorld,
          smoothedGripBlend * 0.85
        );
        topUpperArm.updateMatrixWorld(true);
        handRightBone.matrixWorld.decompose(tmpHandWorld, tmpHandQuat, tmpHandScale);
      }
    }

    // Cup blade forward on ice or scoop underneath airborne flips
    if (isAirborne) {
      tmpBladeHintWorld.set(0, 1, 0.36).normalize().applyQuaternion(tmpRootQuat);
    } else {
      tmpBladeHintWorld.set(0, 1, 0.22).normalize().applyQuaternion(tmpRootQuat);
    }

    // Pass 1: Aim stick toward desired pocket with clean reach scale (clamped so it never looks rubbery)
    tmpWorldDir.subVectors(tmpDesiredPocket, tmpHandWorld);
    const pass1Dist = tmpWorldDir.length();
    if (pass1Dist < 0.05) return;
    tmpWorldDir.divideScalar(pass1Dist);
    computeLocalStickQuat(tmpWorldDir, tmpBladeHintWorld, tmpHandQuat, stickMount.quaternion);
    stickMount.scale.y = THREE.MathUtils.clamp(pass1Dist / Math.max(0.1, worldPocketLen), 0.86, 1.32);
    stickMount.updateMatrixWorld(true);

    // Pass 2: Measure actual curved `blade_pocket` world position and cancel its exact lateral/heel offset!
    bladePocketNode.getWorldPosition(tmpPocketWorld);
    tmpPocketErr.subVectors(tmpDesiredPocket, tmpPocketWorld);
    tmpTipWorld.set(0, STICK_LOCAL_LEN, 0).applyMatrix4(stickMount.matrixWorld);
    tmpTargetWorld.copy(tmpTipWorld).add(tmpPocketErr);

    const floorY = isAirborne ? ICE_BLADE_FLOOR_Y : Math.min(ICE_BLADE_FLOOR_Y, tmpDesiredPocket.y);
    constrainStickTipWorld(
      tmpHandWorld,
      tmpTargetWorld,
      worldStickLen * 1.32,
      floorY,
      ownerId,
      stickObstacles,
      'puck'
    );

    tmpWorldDir.subVectors(tmpTargetWorld, tmpHandWorld);
    const pass2Dist = tmpWorldDir.length();
    if (pass2Dist > 0.05) {
      tmpWorldDir.divideScalar(pass2Dist);
      computeLocalStickQuat(tmpWorldDir, tmpBladeHintWorld, tmpHandQuat, stickMount.quaternion);
      stickMount.scale.y = THREE.MathUtils.clamp(pass2Dist / Math.max(0.1, worldStickLen), 0.86, 1.32);
      stickMount.updateMatrixWorld(true);
    }

    // Lock the bottom hand onto the adjusted hockey stick shaft via analytical 2-bone IK
    if (hasTwoHandChains && smoothedGripBlend > 0.02 && chestBone && offUpperArm && offLowerArm && offHandBone) {
      handRightBone.getWorldPosition(tmpHandWorld);
      tmpTipWorld.set(0, STICK_LOCAL_LEN, 0).applyMatrix4(stickMount.matrixWorld);
      tmpShaftDir.subVectors(tmpTipWorld, tmpHandWorld);
      const shaftLen = tmpShaftDir.length();
      if (shaftLen > 0.05) {
        tmpShaftDir.divideScalar(shaftLen);

        offUpperArm.getWorldPosition(tmpOffShoulder);
        offLowerArm.getWorldPosition(tmpOffElbow);
        offHandBone.getWorldPosition(tmpOffHandPos);
        const armReach =
          (tmpOffShoulder.distanceTo(tmpOffElbow) + tmpOffElbow.distanceTo(tmpOffHandPos)) * 0.95;

        const minGrip = 0.2 * boneScale;
        const maxGrip = 0.46 * boneScale;
        let prefGrip = 0.33 * boneScale;

        tmpShoulderRel.subVectors(tmpOffShoulder, tmpHandWorld);
        const sClosest = tmpShoulderRel.dot(tmpShaftDir);
        const perpSq = Math.max(0, tmpShoulderRel.lengthSq() - sClosest * sClosest);
        const maxReachSq = armReach * armReach;
        if (perpSq + (prefGrip - sClosest) * (prefGrip - sClosest) > maxReachSq) {
          const halfChord = Math.sqrt(Math.max(0, maxReachSq - perpSq));
          prefGrip = THREE.MathUtils.clamp(prefGrip, sClosest - halfChord, sClosest + halfChord);
        }
        const finalGrip = THREE.MathUtils.clamp(prefGrip, minGrip, maxGrip);
        tmpGripWorld.copy(tmpHandWorld).addScaledVector(tmpShaftDir, finalGrip);

        chestBone.getWorldQuaternion(tmpChestQuat);
        tmpPoleWorld
          .set(bladeSideSign * 0.85, -0.35, -0.45)
          .normalize()
          .applyQuaternion(tmpChestQuat);

        solveTwoBoneArmIK(
          offUpperArm,
          offLowerArm,
          offHandBone,
          tmpGripWorld,
          tmpPoleWorld,
          smoothedGripBlend
        );
      }
    }
  };

  return {
    root,
    modelRoot,
    mixer,
    shadowMesh,
    auraMesh,
    bladeTipLocal,
    handRightBone,
    headBone,
    chestBone,
    stickMount,
    body,
    getBladePocketWorld,
    getAnimState: () => currentState ?? initialAnim,
    setAnimState,
    setGoalieMissPose,
    setGoalieReach,
    setShotContact,
    alignStickToPuck,
    updateAnimation,
  };
}

/**
 * Builds and dresses a real rigged CC0 KayKit character as a Lapland Fantasy Hockey player or goalie!
 */
function removeStockBody(modelScene: THREE.Object3D, keepHead = false): void {
  const stock: THREE.Object3D[] = [];
  modelScene.traverse((o) => {
    if ((o as THREE.SkinnedMesh).isSkinnedMesh && !(keepHead && o.name.includes('_Head'))) stock.push(o);
  });
  for (const o of stock) o.removeFromParent();
}

export function buildCharacterRig(team: TeamSpec, char: CharacterSpec): ArticulatedRig {
  const root = new THREE.Group();
  const isGoalie = char.role === 'G';

  const modelKey = selectModelForCharacter(team, char);
  const cloned = ModelLibrary.clone(modelKey);
  const modelScene = cloned.scene;
  const modelRoot = new THREE.Group();

  // Base KayKit height is ~2.18m -> scale to authentic regulation 1.68m..2.02m skaters!
  const baseScale = 0.78;
  const scaleY = baseScale * char.heightScale;
  modelScene.scale.set(baseScale * char.widthScale, scaleY, baseScale * char.widthScale);
  // Lift by exact skate blade drop so steel runners rest flush on top of the ice surface!
  modelScene.position.y = SKATE_BLADE_DROP * scaleY;
  modelRoot.add(modelScene);
  root.add(modelRoot);

  // Hide all default medieval hats/helmets/capes so each character wears their unique custom headgear & hair!
  for (const [name, obj] of cloned.bones) {
    if (
      HIDE_WEAPON_NAMES.has(name) ||
      name.endsWith('_Cape') ||
      name === 'Mage_Hat' ||
      name === 'Barbarian_Hat' ||
      name === 'Knight_Helmet'
    ) {
      obj.visible = false;
    }
  }

  // The KayKit meshes are medieval tunics: keep the skeleton and clips, replace everything you can see
  removeStockBody(modelScene);
  const shape = BODY_SHAPES[team.factionType];
  const pantsColor =
    team.pantsColor ??
    (team.factionType === 'troll'
      ? '#363228'
      : team.factionType === 'sami'
        ? '#d4bf9e' // Warm reindeer-buckskin tundra leggings, distinctly contrasting Nordic dark navy!
        : '#1b2434');
  const skinMat = makeMat(char.skinTone, 0.78, 0.03);
  buildHockeyBody(
    modelScene,
    (name) => getBone(cloned.bones, name),
    shape,
    {
      jersey: team.primaryColor,
      stripe: team.secondaryColor,
      accent: team.accentColor,
      pants: pantsColor,
      gloves: team.helmetColor,
      skin: char.skinTone,
      style: team.factionType,
      isGoalie,
      stickHandSide: char.handedness === 'R' ? 1 : -1,
    },
    makeMat
  );

  // Attach numbered hockey jersey chest & back crest onto the real `chest` bone!
  const chestBone = cloned.bones.get('chest');
  if (chestBone) {
    const numTex = createJerseyBadgeTexture(
      char.number,
      team.primaryColor,
      team.secondaryColor,
      team.jerseyTextColor,
      team.factionType === 'sami'
    );
    const badgeMat = new THREE.MeshStandardMaterial({ map: numTex, roughness: 0.72 });
    const frontBadge = new THREE.Mesh(buildCurvedBadge(0.4, 0.4, shape, isGoalie), badgeMat);
    frontBadge.position.set(0, -0.06, 0);
    const backBadge = new THREE.Mesh(buildCurvedBadge(0.44, 0.44, shape, isGoalie), badgeMat);
    backBadge.position.set(0, -0.04, 0);
    backBadge.rotation.y = Math.PI;
    chestBone.add(frontBadge, backBadge);

    // Troll glowing slime shoulder patch
    if (team.factionType === 'troll') {
      const slimeMat = makeMat('#92f52a', 0.25, 0.05, '#7ee81c', 0.9);
      const glob = new THREE.Mesh(sharedGeo.sphere, slimeMat);
      glob.scale.set(0.24, 0.16, 0.22);
      glob.position.set(0.32, 0.34, 0.04);
      chestBone.add(glob);
    }
  }

  // Ornate traditional Sámi gákti embroidery, risku brooch, studded sash, flared hem & vuoddagat leg wraps!
  if (team.factionType === 'sami') {
    attachSamiGaktiDecorations(cloned.bones, isGoalie, false);
  }

  const face = new FaceRig();
  // Mount a clean, smooth KayKit-proportioned sculpted head + unique face, hair color/style & headgear on `head` bone!
  const headBone = getBone(cloned.bones, 'head');
  if (headBone) {
    const isTroll = team.factionType === 'troll';
    const isElf = team.factionType === 'elf';

    // Smooth stylized neck + head base (matches KayKit's exact proportions with zero leftover baked hair!)
    const neck = new THREE.Mesh(sharedGeo.cyl, skinMat);
    neck.scale.set(0.28, 0.24, 0.28);
    neck.position.set(0, 0.08, 0);

    const skull = new THREE.Mesh(sharedGeo.skull, skinMat);
    skull.scale.set(isTroll ? 1.08 : 1.0, isTroll ? 0.96 : 0.98, 0.96);
    skull.position.set(0, 0.36, 0);
    headBone.add(neck, skull);

    headBone.add(
      buildUniqueFace(char, isTroll, isElf, face),
      buildHairStyle(char.appearance.hairStyle, char.hairColor, team.accentColor),
      buildHeadgearVariant(char.appearance.headgear, team)
    );

    // Authentic wireframe hockey goalie cage mask (thin chrome bars framing eyes cleanly!)
    if (isGoalie) {
      const wireMat = makeMat('#e4eef8', 0.22, 0.9);
      const cage = new THREE.Group();
      cage.position.set(0, 0.35, 0.46);
      // 3 crisp vertical cage bars
      for (const bx of [-0.14, 0, 0.14]) {
        const vBar = new THREE.Mesh(sharedGeo.cyl, wireMat);
        vBar.scale.set(0.022, 0.32, 0.022);
        vBar.position.set(bx, 0, 0.02 - Math.abs(bx) * 0.18);
        cage.add(vBar);
      }
      // 2 crisp horizontal cage bars
      for (const by of [-0.08, 0.08]) {
        const hBar = new THREE.Mesh(sharedGeo.box, wireMat);
        hBar.scale.set(0.36, 0.022, 0.022);
        hBar.position.set(0, by, 0.015);
        cage.add(hBar);
      }
      headBone.add(cage);
    }
  }

  const isRightHanded = char.handedness === 'R';

  // Ice Skates attached directly to `foot.l` and `foot.r` bones!
  attachIceSkates(modelScene, cloned.bones, team.accentColor);

  // Sculpted Hockey Stick mounted on `handslot.l` (Right-shot, playing from right) or `handslot.r` (Left-shot)!
  let stickMount: THREE.Group | null = null;
  const stickHandBone = getBone(cloned.bones, isRightHanded ? 'handslot.l' : 'handslot.r') ?? null;
  if (stickHandBone) {
    stickMount = new THREE.Group();
    const stickColor =
      team.factionType === 'elf'
        ? '#e82c3e'
        : team.factionType === 'troll'
          ? '#6e4e2e'
          : team.factionType === 'sami'
            ? '#d9a04e'
            : '#c28344';
    const tapeColor = team.factionType === 'elf' ? '#ffffff' : '#181e28';
    const stickMesh = buildSculptedHockeyStick(stickColor, tapeColor, 1.48, isGoalie, isRightHanded);
    stickMount.add(stickMesh);
    stickHandBone.add(stickMount);
  }

  bakeBody(modelRoot, modelScene, stickMount ? [stickMount] : [], `${char.id}|${team.primaryColor}`);

  // Soft radial contact shadow + skill aura ring
  const shadowMesh = new THREE.Mesh(sharedGeo.shadowDisc, getSoftShadowMat());
  shadowMesh.position.y = 0.008;
  shadowMesh.scale.setScalar(char.widthScale * (isGoalie ? 1.25 : 1.0));
  root.add(shadowMesh);

  const auraMesh = new THREE.Mesh(
    sharedGeo.auraRing,
    new THREE.MeshBasicMaterial({
      color: char.skill.color,
      transparent: true,
      opacity: 0,
      depthWrite: false,
      side: THREE.DoubleSide,
    })
  );
  auraMesh.position.y = 0.02;
  auraMesh.visible = false;
  auraMesh.scale.setScalar(char.widthScale * 1.15);
  root.add(auraMesh);

  // Left-shot ('L') carries blade on local +X (player's left); Right-shot ('R') plays from local -X (player's right)!
  const bladeSideSign = isRightHanded ? -1 : 1;
  const bladeTipLocal = new THREE.Vector3(
    isGoalie ? 0 : bladeSideSign * 0.24 * char.widthScale,
    0.05,
    0.96 * char.widthScale
  );

  return createRigController(
    root,
    modelRoot,
    modelScene,
    cloned.clips,
    cloned.bones,
    shadowMesh,
    auraMesh,
    bladeTipLocal,
    stickMount,
    isGoalie ? 'goalie_idle' : 'idle',
    stickHandBone,
    isRightHanded,
    !isGoalie,
    shape,
    face
  );
}

/**
 * Builds the rigged CC0 Lapland Referee (striped jersey, orange armbands, ice skates, live hand signals!).
 */
export function buildRefereeRig(): ArticulatedRig {
  const root = new THREE.Group();
  const cloned = ModelLibrary.clone('rogue');
  const modelScene = cloned.scene;
  const modelRoot = new THREE.Group();
  const refScale = 0.78;
  modelScene.scale.setScalar(refScale);
  modelScene.position.y = SKATE_BLADE_DROP * refScale;
  modelRoot.add(modelScene);
  root.add(modelRoot);

  for (const [name, obj] of cloned.bones) {
    if (HIDE_WEAPON_NAMES.has(name) || name.endsWith('_Cape')) {
      obj.visible = false;
    }
  }

  const blackMat = makeMat('#151a24', 0.8);
  removeStockBody(modelScene, true);
  buildHockeyBody(
    modelScene,
    (name) => getBone(cloned.bones, name),
    BODY_SHAPES.official,
    {
      jersey: '#f2f4f7',
      stripe: '#151a24',
      accent: '#ff5e1a',
      pants: '#151a24',
      gloves: '#151a24',
      skin: '#e8b996',
      style: 'official',
      isGoalie: false,
      stickHandSide: 1,
    },
    makeMat
  );

  // Glowing orange referee armbands on upper arms
  const bandMat = makeMat('#ff5e1a', 0.45, 0.1, '#ff4800', 0.4);
  for (const armName of ['upperarm.l', 'upperarm.r']) {
    const armBone = getBone(cloned.bones, armName);
    if (!armBone) continue;
    const band = new THREE.Mesh(sharedGeo.cyl, bandMat);
    band.scale.set(0.32, 0.14, 0.32);
    band.position.y = 0.14;
    armBone.add(band);
  }

  // Dark referee winter cap on head bone
  const headBone = cloned.bones.get('head');
  if (headBone) {
    const cap = new THREE.Mesh(sharedGeo.sphere, blackMat);
    cap.scale.set(0.94, 0.5, 0.94);
    cap.position.y = 0.66;
    headBone.add(cap);
  }

  attachIceSkates(modelScene, cloned.bones, '#ff5e1a');
  bakeBody(modelRoot, modelScene, [], 'referee');

  const shadowMesh = new THREE.Mesh(
    sharedGeo.shadowDisc,
    getSoftShadowMat()
  );
  shadowMesh.position.y = 0.008;
  root.add(shadowMesh);

  const auraMesh = new THREE.Mesh(
    sharedGeo.auraRing,
    new THREE.MeshBasicMaterial({ color: '#ff6a26', transparent: true, opacity: 0, depthWrite: false })
  );
  auraMesh.position.y = 0.02;
  root.add(auraMesh);

  return createRigController(
    root,
    modelRoot,
    modelScene,
    cloned.clips,
    cloned.bones,
    shadowMesh,
    auraMesh,
    new THREE.Vector3(0, 0.05, 0.8),
    null,
    'idle',
    null,
    false,
    false,
    BODY_SHAPES.official
  );
}

/**
 * Builds the 4 rigged CC0 Rinkside Coaches (Santa Claus, Noaidi Elder, Coach Väinö, Kräk-Mamma)!
 */
export function buildCoachRig(coach: CoachSpec, team: TeamSpec): ArticulatedRig {
  const root = new THREE.Group();
  const isSanta = coach.visualType === 'santa_claus';
  const isNoaidi = coach.visualType === 'noaidi_elder';
  const isTroll = coach.visualType === 'troll_matriarch';

  const modelKey: KayKitModelKey = isSanta || isNoaidi ? 'mage' : 'barbarian';
  const cloned = ModelLibrary.clone(modelKey);
  const modelRoot = cloned.scene;
  const scale = isTroll ? 1.05 : isSanta ? 0.94 : 0.88;
  modelRoot.scale.setScalar(scale);
  root.add(modelRoot);

  for (const [name, obj] of cloned.bones) {
    if (HIDE_WEAPON_NAMES.has(name)) {
      // Keep Mage's 2H_Staff for Noaidi Elder!
      if (isNoaidi && name === '2H_Staff') continue;
      obj.visible = false;
    }
  }

  const coatColor = isSanta
    ? '#bf1a28'
    : isTroll
      ? '#49632c'
      : isNoaidi
        ? '#0e7a8c'
        : '#283d54';
  const coatMat = makeMat(coatColor, 0.76);
  const furMat = makeMat('#f5f8ff', 0.9);

  modelRoot.traverse((obj) => {
    if (!(obj as THREE.Mesh).isMesh) return;
    const mesh = obj as THREE.Mesh;
    if (mesh.name.includes('_Body') || mesh.name.includes('_Arm') || mesh.name.endsWith('_Cape')) {
      mesh.material = coatMat;
    } else if (mesh.name === 'Mage_Hat') {
      // Hide wide wizard hat for both Santa (tonttuhattu) and Noaidi Elder (Sámi ceremonial crown!)
      mesh.visible = false;
    } else if (mesh.name.includes('_Head')) {
      if (isSanta) {
        // Replace Mage's dark-brown-haired head with a clean warm Santa head + snowy white curls!
        mesh.visible = false;
      } else if (isTroll) {
        const origMat = Array.isArray(mesh.material) ? mesh.material[0] : mesh.material;
        const m = (origMat as THREE.MeshStandardMaterial).clone();
        m.color.set('#8db860');
        mesh.material = m;
      }
    }
  });

  const headBone = getBone(cloned.bones, 'head');
  const rightHand = getBone(cloned.bones, 'handslot.r');
  const leftHand = getBone(cloned.bones, 'handslot.l');

  if (isSanta) {
    const mHat = getBone(cloned.bones, 'Mage_Hat');
    if (mHat) mHat.visible = false;
    if (headBone) {
      const santaSkin = makeMat('#f5c9ae', 0.78);
      const skull = new THREE.Mesh(new THREE.SphereGeometry(0.4, 18, 14), santaSkin);
      skull.position.set(0, 0.36, 0);
      headBone.add(skull);

      // Merry twinkling blue Santa eyes, white brows & rosy cheeks
      for (const sx of [-1, 1]) {
        const eye = new THREE.Mesh(sharedGeo.sphere, makeMat('#2478d6', 0.2));
        eye.scale.set(0.09, 0.09, 0.06);
        eye.position.set(sx * 0.15, 0.39, 0.38);
        const brow = new THREE.Mesh(sharedGeo.box, furMat);
        brow.scale.set(0.16, 0.055, 0.06);
        brow.position.set(sx * 0.15, 0.48, 0.39);
        const cheek = new THREE.Mesh(sharedGeo.sphere, makeMat('#f06c7a', 0.85));
        cheek.scale.set(0.13, 0.09, 0.06);
        cheek.position.set(sx * 0.23, 0.29, 0.37);
        headBone.add(eye, brow, cheek);
      }
      const nose = new THREE.Mesh(sharedGeo.sphere, makeMat('#f29c94', 0.75));
      nose.scale.set(0.13, 0.11, 0.13);
      nose.position.set(0, 0.31, 0.42);
      headBone.add(nose);

      // Lush multi-puff fluffy white Santa beard + mustache!
      const beardGroup = new THREE.Group();
      const puffs: [number, number, number, number][] = [
        [0, 0.08, 0.36, 0.42],
        [-0.18, 0.14, 0.32, 0.32],
        [0.18, 0.14, 0.32, 0.32],
        [0, -0.06, 0.33, 0.34],
        [-0.14, 0.22, 0.42, 0.22],
        [0.14, 0.22, 0.42, 0.22],
      ];
      for (const [px, py, pz, s] of puffs) {
        const p = new THREE.Mesh(sharedGeo.sphere, furMat);
        p.scale.setScalar(s);
        p.position.set(px, py, pz);
        beardGroup.add(p);
      }
      headBone.add(beardGroup, buildHairStyle('curly_puff', '#f5f8ff', '#d61e2e'), buildTonttuHattu('santa'));
    }
    if (rightHand) {
      const lantern = new THREE.Mesh(
        sharedGeo.sphere,
        makeMat('#ffe599', 0.2, 0.1, '#ffba42', 3.0)
      );
      lantern.scale.setScalar(0.28);
      lantern.position.set(0, 0.22, 0);
      rightHand.add(lantern);
    }
    // Santa's overflowing gift sack beside him at the bench!
    const sack = new THREE.Mesh(sharedGeo.sphere, makeMat('#8c5b32', 0.9));
    sack.scale.set(0.75, 0.92, 0.64);
    sack.position.set(-0.95, 0.45, 0.1);
    const gift = new THREE.Mesh(sharedGeo.box, makeMat('#1f7d42', 0.55));
    gift.scale.set(0.32, 0.32, 0.32);
    gift.position.set(-0.9, 0.95, 0.14);
    gift.rotation.z = 0.22;
    root.add(sack, gift);
  } else if (isNoaidi) {
    const mHat = getBone(cloned.bones, 'Mage_Hat');
    if (mHat) mHat.visible = false;
    // Full ornate ceremonial Sámi gákti decorations (risku brooch, woven shoulder yokes, studded sash, flared hem & cuffs!)
    attachSamiGaktiDecorations(cloned.bones, false, true);
    if (headBone) {
      headBone.add(buildHeadgearVariant('four_winds_crown', team));
    }
    if (leftHand) {
      const drum = new THREE.Mesh(sharedGeo.cyl, makeMat('#e3cfa6', 0.82));
      drum.scale.set(0.56, 0.1, 0.46);
      drum.rotation.x = Math.PI / 2;
      const sunCross = new THREE.Mesh(sharedGeo.box, makeMat('#c92634', 0.65));
      sunCross.scale.set(0.34, 0.04, 0.12);
      sunCross.position.set(0, 0, 0.06);
      leftHand.add(drum, sunCross);
    }
    if (rightHand) {
      const orb = new THREE.Mesh(
        sharedGeo.sphere,
        makeMat('#7cffd8', 0.15, 0.1, '#46f2b5', 2.8)
      );
      orb.scale.setScalar(0.24);
      orb.position.set(0, 1.25, 0);
      rightHand.add(orb);
    }
  } else if (isTroll) {
    const bHat = cloned.bones.get('Barbarian_Hat');
    if (bHat) bHat.visible = false;
    if (headBone) {
      const hornMat = makeMat('#dcd2b8', 0.55);
      for (const sx of [-1, 1]) {
        const horn = new THREE.Mesh(sharedGeo.cone, hornMat);
        horn.scale.set(0.18, 0.48, 0.18);
        horn.position.set(sx * 0.42, 0.74, 0);
        horn.rotation.z = sx * -0.55;
        headBone.add(horn);
      }
    }
    if (rightHand) {
      const club = new THREE.Mesh(sharedGeo.cyl, makeMat('#4f3822', 0.9));
      club.scale.set(0.2, 1.5, 0.2);
      club.position.set(0, 0.6, 0);
      rightHand.add(club);
    }
    // Bubbling green cauldron next to Kräk-Mamma
    const cauldron = new THREE.Mesh(sharedGeo.sphere, makeMat('#1f232c', 0.7));
    cauldron.scale.set(0.82, 0.7, 0.82);
    cauldron.position.set(1.0, 0.36, 0.14);
    const brew = new THREE.Mesh(sharedGeo.cyl, makeMat('#8ef528', 0.2, 0.1, '#84f01d', 2.4));
    brew.scale.set(0.68, 0.08, 0.68);
    brew.position.set(1.0, 0.68, 0.14);
    root.add(cauldron, brew);
  } else {
    // Coach Väinö (Sauna Master): birch vihta + wooden sauna bucket
    if (rightHand) {
      const vihta = new THREE.Mesh(sharedGeo.cone, makeMat('#2b6935', 0.88));
      vihta.scale.set(0.36, 0.68, 0.36);
      vihta.position.set(0, 0.35, 0);
      rightHand.add(vihta);
    }
    const bucket = new THREE.Mesh(sharedGeo.cyl, makeMat('#9c6b3b', 0.85));
    bucket.scale.set(0.46, 0.48, 0.46);
    bucket.position.set(-0.92, 0.24, 0.14);
    root.add(bucket);
  }

  const shadowMesh = new THREE.Mesh(sharedGeo.shadowDisc, getSoftShadowMat());
  shadowMesh.position.y = 0.008;
  root.add(shadowMesh);

  const auraMesh = new THREE.Mesh(
    sharedGeo.auraRing,
    new THREE.MeshBasicMaterial({ color: team.accentColor, transparent: true, opacity: 0, depthWrite: false })
  );
  auraMesh.position.y = 0.02;
  auraMesh.visible = false;
  root.add(auraMesh);

  return createRigController(
    root,
    modelRoot,
    modelRoot,
    cloned.clips,
    cloned.bones,
    shadowMesh,
    auraMesh,
    new THREE.Vector3(0, 0.05, 0.8),
    null,
    'coach_idle'
  );
}
