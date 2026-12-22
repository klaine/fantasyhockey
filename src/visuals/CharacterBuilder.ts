import { FaceRig, type Mood } from './FaceRig';
import { bakeBody, buildCurvedBadge, buildHockeyBody } from './HockeyBody';
import { BODY_SHAPES, SkatingPose, type ActionKind, type BodyShape } from './SkatingPose';
import * as THREE from 'three';
import { RoundedBoxGeometry } from 'three/examples/jsm/geometries/RoundedBoxGeometry.js';
import { MATCH_CONFIG, RINK_DIMENSIONS } from '../config/settings';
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
  ref_faceoff: { legs: 1, torso: 0.9 },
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
  // Soft edges, so brows, beards and trinkets catch the light like the rest of the body
  box: new RoundedBoxGeometry(1, 1, 1, 1, 0.16),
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
      const bangs = fringe(hairMat, 0.1);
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
      const bangs = fringe(hairMat, 0.7);
      g.add(cap, bangs);
      for (const sx of [-1, 1]) {
        const temple = new THREE.Mesh(sharedGeo.sphere, hairMat);
        temple.scale.set(0.18, 0.26, 0.2);
        temple.position.set(sx * 0.36, 0.4, 0.18);
        const bow = new THREE.Mesh(sharedGeo.box, tieMat);
        bow.scale.set(0.11, 0.17, 0.17);
        bow.position.set(sx * 0.47, 0.43, -0.02);
        const tail = strand(hairMat, [[sx * 0.44, 0.44, -0.02], [sx * 0.6, 0.38, -0.03], [sx * 0.66, 0.16, -0.02], [sx * 0.58, -0.1, 0.02]], 0.12, 0.04);
        g.add(temple, bow, tail);
      }
      break;
    }

    case 'long_wave': {
      const crown = new THREE.Mesh(sharedGeo.sphere, hairMat);
      crown.scale.set(0.82, 0.56, 0.82);
      crown.position.set(0, 0.48, -0.04);
      const backFlow = new THREE.Group();
      for (let i = 0; i < 5; i++) {
        const x = (i - 2) * 0.155;
        const z = -0.33 + Math.abs(x) * 0.35;
        backFlow.add(strand(hairMat, [[x, 0.5, z], [x * 1.05, 0.2, z - 0.06], [x * 1.1, -0.06, z - 0.01], [x * 0.95, -0.22 + Math.abs(x) * 0.2, z + 0.03]], 0.13, 0.04));
      }
      const bangs = fringe(hairMat, -0.8);
      g.add(crown, backFlow, bangs);
      for (const sx of [-1, 1]) {
        const sideWave = strand(hairMat, [[sx * 0.36, 0.54, 0.16], [sx * 0.41, 0.32, 0.15], [sx * 0.37, 0.12, 0.17], [sx * 0.42, -0.08, 0.13]], 0.105, 0.03);
        g.add(sideWave);
      }
      break;
    }

    case 'ponytail': {
      const cap = new THREE.Mesh(sharedGeo.sphere, hairMat);
      cap.scale.set(0.8, 0.52, 0.8);
      cap.position.set(0, 0.49, -0.02);
      // Swept bangs + temple framing locks so hair color pops from the front too!
      const bangs = fringe(hairMat, 0.8);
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
      const tail = strand(hairMat, [[0.14, 0.46, -0.36], [0.2, 0.42, -0.52], [0.25, 0.16, -0.58], [0.2, -0.14, -0.48]], 0.13, 0.035);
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
        const lock = strand(hairMat, [[sx * 0.36, 0.4, -0.02], [sx * 0.42, 0.2, -0.04], [sx * 0.37, 0, -0.08], [sx * 0.4, -0.16, -0.02]], 0.12, 0.03);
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

type P3 = readonly [number, number, number];

/** A tapered lock of hair along a curve, `flat` making it wider than it is deep. */
function strand(mat: THREE.Material, points: readonly P3[], from: number, to: number, flat = 1): THREE.Mesh {
  const curve = new THREE.CatmullRomCurve3(points.map((p) => new THREE.Vector3(...p)));
  const rings = 9;
  const around = 8;
  const geo = new THREE.TubeGeometry(curve, rings, 1, around);
  const pos = geo.attributes.position;
  const mid = new THREE.Vector3();
  for (let i = 0; i <= rings; i++) {
    const t = i / rings;
    curve.getPointAt(t, mid);
    // Closed at the root, fullest a third of the way down
    const r = i === 0 ? 0.001 : THREE.MathUtils.lerp(from, to, t) * (0.86 + 0.14 * Math.sin(Math.min(1, t * 1.6) * Math.PI));
    for (let j = 0; j <= around; j++) {
      const o = i * (around + 1) + j;
      pos.setXYZ(o, mid.x + (pos.getX(o) - mid.x) * r * flat, mid.y + (pos.getY(o) - mid.y) * r, mid.z + (pos.getZ(o) - mid.z) * r);
    }
  }
  geo.computeVertexNormals();
  const mesh = new THREE.Mesh(geo, mat);
  const tip = new THREE.Mesh(sharedGeo.sphere, mat);
  tip.scale.set(to * 2 * flat, to * 2, to * 2);
  tip.position.set(...points[points.length - 1]);
  mesh.add(tip);
  return mesh;
}

/** Hair swept across the forehead under a hat; `sweep` leans it to one side. */
function fringe(mat: THREE.Material, sweep: number): THREE.Group {
  const g = new THREE.Group();
  for (let i = 0; i < 5; i++) {
    const x = (i - 2) * 0.125;
    const z = 0.4 - Math.abs(x) * 0.34;
    g.add(strand(mat, [[x - sweep * 0.1, 0.62, z - 0.05], [x, 0.55, z], [x + sweep * 0.12, 0.475 + Math.abs(x) * 0.05, z - 0.005]], 0.085, 0.035));
  }
  return g;
}

/**
 * Builds unique sculpted facial features (eyes, eyebrows, nose/snout, cheeks/scars/warpaint/goggles, facial hair).
 */
function buildUniqueFace(char: Pick<CharacterSpec, 'appearance' | 'hairColor' | 'skinTone'>, isTroll: boolean, isElf: boolean, rig: FaceRig): THREE.Group {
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

  if (!isElf && !isTroll) {
    for (const sx of [-1, 1]) {
      const ear = new THREE.Mesh(sharedGeo.sphere, skinMat);
      ear.scale.set(0.07, 0.15, 0.11);
      ear.position.set(sx * 0.385, 0.33, 0.02);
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
    // Jaw line, moustache and a layered beard that comes to a point
    const chin = new THREE.Mesh(sharedGeo.sphere, hairMat);
    chin.scale.set(0.5, 0.26, 0.26);
    chin.position.set(0, 0.08, faceZ - 0.08);
    g.add(chin);
    for (let i = 0; i < 5; i++) {
      const x = (i - 2) * 0.09;
      const drop = -0.2 + Math.abs(x) * 0.75;
      g.add(strand(hairMat, [[x * 1.25, 0.14, faceZ - 0.03 - Math.abs(x) * 0.3], [x * 1.1, 0, faceZ + 0.02 - Math.abs(x) * 0.3], [x * 0.5, drop, faceZ - 0.01]], 0.085, 0.022));
    }
    for (const sx of [-1, 1]) {
      g.add(strand(hairMat, [[sx * 0.01, 0.225, faceZ + 0.06], [sx * 0.1, 0.205, faceZ + 0.055], [sx * 0.19, 0.14, faceZ + 0.01]], 0.045, 0.02));
    }
  } else if (fh === 'braided_beard') {
    for (const sx of [-0.12, 0.12]) {
      const braid = new THREE.Group();
      for (let i = 0; i < 4; i++) {
        const knot = new THREE.Mesh(sharedGeo.sphere, hairMat);
        knot.scale.set(0.155 - i * 0.016, 0.13, 0.14 - i * 0.014);
        knot.position.set(sx + (i % 2 ? 0.012 : -0.012), 0.11 - i * 0.095, faceZ - 0.01 + i * 0.006);
        braid.add(knot);
      }
      const ring = new THREE.Mesh(sharedGeo.cyl, makeMat('#d8a93c', 0.3, 0.7));
      ring.scale.set(0.095, 0.045, 0.095);
      ring.position.set(sx, -0.225, faceZ + 0.01);
      braid.add(ring, strand(hairMat, [[sx, -0.22, faceZ + 0.01], [sx, -0.27, faceZ + 0.012], [sx, -0.32, faceZ + 0.01]], 0.045, 0.012));
      g.add(strand(hairMat, [[Math.sign(sx) * 0.01, 0.225, faceZ + 0.06], [sx * 0.9, 0.2, faceZ + 0.05], [sx * 1.3, 0.12, faceZ + 0.01]], 0.045, 0.03));
      g.add(braid);
    }
  } else if (fh === 'handlebar') {
    for (const sx of [-1, 1]) {
      const stache = strand(hairMat, [[sx * 0.005, 0.222, faceZ + 0.065], [sx * 0.1, 0.2, faceZ + 0.06], [sx * 0.2, 0.2, faceZ + 0.015], [sx * 0.245, 0.265, faceZ - 0.01]], 0.05, 0.014);
      g.add(stache);
    }
  } else if (fh === 'goatee') {
    const chin = strand(hairMat, [[0, 0.13, faceZ + 0.01], [0, 0.05, faceZ + 0.03], [0, -0.07, faceZ + 0.035]], 0.075, 0.018);
    g.add(chin);
  } else if (fh === 'stubble') {
    // A shadow on the jaw rather than a slab of hair
    const shade = `#${new THREE.Color(char.skinTone).lerp(new THREE.Color(char.hairColor), 0.42).getHexString()}`;
    const jaw = new THREE.Mesh(sharedGeo.sphere, makeMat(shade, 0.9));
    jaw.scale.set(0.52, 0.26, 0.24);
    jaw.position.set(0, 0.125, faceZ - 0.14);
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
        const wing = new THREE.Group();
        for (let i = 0; i < 4; i++) {
          const x = sx * (0.42 + i * 0.012);
          const len = 0.52 - i * 0.1;
          wing.add(strand(wingMat, [[x, 0.62 - i * 0.045, 0.06 - i * 0.03], [x + sx * 0.05, 0.62 + len * 0.45, -0.04 - i * 0.075], [x + sx * 0.03, 0.6 + len, -0.2 - i * 0.09]], 0.075, 0.018, 0.55));
        }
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

/** Grip to heel, before the player's own scale. About chin height, so the blade stays close enough to handle a puck. */
const SKATER_STICK_LEN = 1.24;
const GOALIE_STICK_LEN = 0.98;
/** How far the blade opens from square to the shaft: flat on the ice at a skater's normal shaft angle. */
const SKATER_LIE = 0.6;
const GOALIE_LIE = 0.78;

/** A piece of curved blade between two points (0 heel .. 1 toe), curving toward the forehand (-Z). */
function bladePart(from: number, to: number, len: number, height: number, curve: number, thick: number): THREE.BufferGeometry {
  const geo = new THREE.BoxGeometry(1, 1, 1, 6, 2, 1);
  const pos = geo.attributes.position;
  for (let i = 0; i < pos.count; i++) {
    const u = THREE.MathUtils.lerp(from, to, pos.getX(i) + 0.5);
    // Slim at the heel, full in the middle, rounded off at the toe
    const h = height * Math.min(1, 0.72 + u * 0.9) * Math.sqrt(Math.max(0.12, 1 - Math.pow(Math.max(0, u - 0.72) / 0.3, 2)));
    pos.setXYZ(i, u * len, pos.getY(i) * h, pos.getZ(i) * thick * (1 - u * 0.35) - curve * u * u);
  }
  geo.computeVertexNormals();
  return geo;
}

/**
 * Hockey stick with the top hand's grip at the origin and the shaft along +Y. The forehand face looks toward -Z.
 */
function buildSculptedHockeyStick(
  shaftColor: string,
  tapeColor: string,
  length: number,
  isGoalie: boolean,
  isRightHanded = false,
  bandColor = tapeColor
): THREE.Group {
  const stick = new THREE.Group();
  const shaftMat = makeMat(shaftColor, 0.45, 0.08);
  const tapeMat = makeMat(tapeColor, 0.9, 0.02);
  const butt = isGoalie ? 0.26 : 0.17;
  const add = (geo: THREE.BufferGeometry, mat: THREE.Material, x: number, y: number, z: number): THREE.Mesh => {
    const mesh = new THREE.Mesh(geo, mat);
    mesh.position.set(x, y, z);
    stick.add(mesh);
    return mesh;
  };

  const total = length + butt;
  add(new RoundedBoxGeometry(0.058, total, 0.044, 1, 0.014), shaftMat, 0, total / 2 - butt, 0);
  // Taped grip with a knob on the end, and two painted bands low on the shaft
  add(new RoundedBoxGeometry(0.066, 0.3, 0.052, 1, 0.016), tapeMat, 0, 0.15 - butt, 0);
  add(new RoundedBoxGeometry(0.086, 0.045, 0.072, 1, 0.02), tapeMat, 0, -butt, 0);
  const band = makeMat(bandColor, 0.5, 0.05);
  add(new RoundedBoxGeometry(0.0625, 0.13, 0.0485, 1, 0.014), band, 0, length * 0.62, 0);
  add(new RoundedBoxGeometry(0.0625, 0.03, 0.0485, 1, 0.01), band, 0, length * 0.62 + 0.11, 0);
  if (isGoalie) add(new RoundedBoxGeometry(0.16, length * 0.45, 0.058, 1, 0.02), shaftMat, 0, length * 0.74, 0);

  // Mirrored for right- and left-handed players
  const dir = isRightHanded ? -1 : 1;
  const len = isGoalie ? 0.54 : 0.43;
  const height = isGoalie ? 0.15 : 0.115;
  const curve = isGoalie ? 0.04 : 0.075;
  const lie = isGoalie ? GOALIE_LIE : SKATER_LIE;
  const blade = new THREE.Group();
  blade.position.set(0, length - 0.015, 0);
  // Along the ice, up toward the grip, and out of the forehand
  const along = new THREE.Vector3(dir * Math.cos(lie), Math.sin(lie), 0);
  const up = new THREE.Vector3(dir * Math.sin(lie), -Math.cos(lie), 0);
  blade.quaternion.setFromRotationMatrix(
    new THREE.Matrix4().makeBasis(along, up.multiplyScalar(-dir), new THREE.Vector3(0, 0, 1))
  );
  blade.add(new THREE.Mesh(bladePart(-0.04, 0.24, len, height, curve, 0.042), shaftMat));
  blade.add(new THREE.Mesh(bladePart(0.24, 0.92, len, height, curve, 0.05), tapeMat));
  blade.add(new THREE.Mesh(bladePart(0.92, 1, len, height, curve, 0.044), shaftMat));
  stick.add(blade);

  // Middle of the blade, where the puck is played
  const bladePocket = new THREE.Object3D();
  bladePocket.name = 'blade_pocket';
  bladePocket.position.copy(along).multiplyScalar(len * 0.56).add(blade.position);
  bladePocket.position.z = -curve * 0.3;
  stick.add(bladePocket);
  return stick;
}

const SKATE_BLADE_DROP = 0.094;

/** Cuts a side profile (x = forward, y = up) out of a rounded slab `width` wide. */
function slab(points: readonly (readonly [number, number])[], width: number, bevel: number): THREE.BufferGeometry {
  const shape = new THREE.Shape(points.map(([z, y]) => new THREE.Vector2(z, y)));
  const depth = width - bevel * 2;
  const geo = new THREE.ExtrudeGeometry(shape, {
    depth, bevelEnabled: bevel > 0, bevelSize: bevel, bevelThickness: bevel, bevelSegments: 2, curveSegments: 4, steps: 1,
  });
  // Shape X runs forward (+Z), the slab's thickness across (+X)
  geo.translate(0, 0, -depth / 2);
  geo.rotateY(-Math.PI / 2);
  return geo;
}

interface SkateParts { boot: THREE.BufferGeometry; stripe: THREE.BufferGeometry; holder: THREE.BufferGeometry; steel: THREE.BufferGeometry }
let skateParts: SkateParts | null = null;

/** Boot, side stripe, blade holder with its open middle, and a steel runner that curves up at both ends. */
function skateGeometry(): SkateParts {
  skateParts ??= {
    boot: slab(
      [[-0.165, 0.03], [-0.175, 0.1], [-0.15, 0.185], [-0.035, 0.19], [0.02, 0.165], [0.09, 0.105], [0.17, 0.075], [0.19, 0.03]],
      0.2, 0.03
    ),
    stripe: slab([[-0.12, 0.05], [-0.1, 0.09], [0.03, 0.075], [0.11, 0.045], [0.1, 0.03], [-0.02, 0.05]], 0.214, 0.004),
    holder: slab(
      [[-0.17, 0.005], [-0.15, -0.06], [0.16, -0.06], [0.2, 0.005], [0.09, 0.005], [0.06, -0.036], [-0.05, -0.036], [-0.075, 0.005]],
      0.075, 0.006
    ),
    steel: slab(
      [[-0.2, -0.052], [-0.185, -0.08], [-0.13, -SKATE_BLADE_DROP], [0.15, -SKATE_BLADE_DROP], [0.215, -0.078], [0.235, -0.05]],
      0.026, 0
    ),
  };
  return skateParts;
}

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

    const parts = skateGeometry();
    skate.add(
      new THREE.Mesh(parts.boot, bootMat),
      new THREE.Mesh(parts.stripe, laceMat),
      new THREE.Mesh(parts.holder, holderMat),
      new THREE.Mesh(parts.steel, steelMat)
    );
    const toeCap = new THREE.Mesh(sharedGeo.sphere, makeMat('#2b3342', 0.28, 0.2));
    toeCap.scale.set(0.2, 0.125, 0.17);
    toeCap.position.set(0, 0.054, 0.17);
    // Padded collar and tongue
    const collar = new THREE.Mesh(sharedGeo.sphere, holderMat);
    collar.scale.set(0.19, 0.075, 0.2);
    collar.position.set(0, 0.205, -0.075);
    const tongue = new THREE.Mesh(new RoundedBoxGeometry(0.115, 0.13, 0.04, 2, 0.018), laceMat);
    tongue.position.set(0, 0.215, 0.03);
    tongue.rotation.x = 0.35;
    skate.add(toeCap, collar, tongue);
    for (let i = 0; i < 3; i++) {
      const lace = new THREE.Mesh(new RoundedBoxGeometry(0.12, 0.016, 0.022, 1, 0.007), holderMat);
      lace.position.set(0, 0.178 - i * 0.027, 0.055 + i * 0.036);
      lace.rotation.x = 0.6;
      skate.add(lace);
    }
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
  /** Puts the blade against the carried puck. Call after the puck has moved. */
  alignStickToPuck: (puckWorld: THREE.Vector3) => void;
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
    shotRootPos.copy(root.position);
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
  const tmpDesiredPocket = new THREE.Vector3();
  const tmpReachDir = new THREE.Vector3();
  const tmpToe = new THREE.Vector3();
  /** 0..1: how firmly the stick has settled on a carried puck. */
  let carryHold = 0;
  /** Where the shooter stood at contact: the swing travels along with them. */
  const shotRootPos = new THREE.Vector3();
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
  const STICK_LOCAL_LEN = twoHandedStick ? SKATER_STICK_LEN : GOALIE_STICK_LEN;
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

  /** Closes the bottom hand round the shaft, `grip` below the top hand, sliding along it when the arm is too short. */
  const lockBottomHand = (grip: number, boneScale: number): void => {
    if (!hasTwoHandChains || smoothedGripBlend <= 0.02 || !stickMount || !handRightBone) return;
    if (!chestBone || !offUpperArm || !offLowerArm || !offHandBone) return;
    handRightBone.getWorldPosition(tmpHandWorld);
    tmpTipWorld.set(0, STICK_LOCAL_LEN, 0).applyMatrix4(stickMount.matrixWorld);
    tmpShaftDir.subVectors(tmpTipWorld, tmpHandWorld);
    const shaftLen = tmpShaftDir.length();
    if (shaftLen <= 0.05) return;
    tmpShaftDir.divideScalar(shaftLen);

    offUpperArm.getWorldPosition(tmpOffShoulder);
    offLowerArm.getWorldPosition(tmpOffElbow);
    offHandBone.getWorldPosition(tmpOffHandPos);
    const armReach = (tmpOffShoulder.distanceTo(tmpOffElbow) + tmpOffElbow.distanceTo(tmpOffHandPos)) * 0.95;
    let at = grip * boneScale;
    tmpShoulderRel.subVectors(tmpOffShoulder, tmpHandWorld);
    const sClosest = tmpShoulderRel.dot(tmpShaftDir);
    const perpSq = Math.max(0, tmpShoulderRel.lengthSq() - sClosest * sClosest);
    const maxReachSq = armReach * armReach;
    if (perpSq + (at - sClosest) * (at - sClosest) > maxReachSq) {
      const halfChord = Math.sqrt(Math.max(0, maxReachSq - perpSq));
      at = THREE.MathUtils.clamp(at, sClosest - halfChord, sClosest + halfChord);
    }
    tmpGripWorld.copy(tmpHandWorld).addScaledVector(tmpShaftDir, THREE.MathUtils.clamp(at, 0.2 * boneScale, 0.56 * boneScale));
    chestBone.getWorldQuaternion(tmpChestQuat);
    tmpPoleWorld.set(bladeSideSign * 0.85, -0.35, -0.45).normalize().applyQuaternion(tmpChestQuat);
    solveTwoBoneArmIK(offUpperArm, offLowerArm, offHandBone, tmpGripWorld, tmpPoleWorld, smoothedGripBlend);
  };

  /** Furthest the toe turns away from the line of the shaft before it would lift off the ice. */
  const MAX_TOE_TURN = 1.02;

  /**
   * Puts the middle of the blade on `pocket`, toe along `toe` (horizontal). The stick is rigid: the top hand gives
   * and takes from its preferred spot in `tmpTopHandTarget` (world) instead of the shaft stretching.
   */
  const holdBladeAt = (pocket: THREE.Vector3, toe: THREE.Vector3, blend: number): void => {
    if (!stickMount || !handRightBone || !bladePocketNode || !chestBone || !topUpperArm || !topLowerArm) return;
    handRightBone.matrixWorld.decompose(tmpHandWorld, tmpHandQuat, tmpHandScale);
    const boneScale = (tmpHandScale.x + tmpHandScale.y + tmpHandScale.z) / 3;
    const local = bladePocketNode.position;
    const len = local.length() * boneScale;

    // Hand: right distance from the blade, as near as possible to where it wants to be
    let hx = tmpTopHandTarget.x - pocket.x;
    let hz = tmpTopHandTarget.z - pocket.z;
    const flat = Math.hypot(hx, hz) || 1;
    hx /= flat;
    hz /= flat;
    const wantY = pocket.y + Math.sqrt(Math.max(0, len * len - flat * flat));
    const y = THREE.MathUtils.clamp(wantY, tmpTopHandTarget.y - 0.14, tmpTopHandTarget.y + 0.16);
    const out = Math.sqrt(Math.max(0.01, len * len - (y - pocket.y) * (y - pocket.y)));
    tmpTopHandTarget.set(pocket.x + hx * out, y, pocket.z + hz * out);
    chestBone.getWorldQuaternion(tmpChestQuat);
    tmpPoleWorld.set(-bladeSideSign * 0.85, -0.35, -0.45).normalize().applyQuaternion(tmpChestQuat);
    solveTwoBoneArmIK(topUpperArm, topLowerArm, handRightBone, tmpTopHandTarget, tmpPoleWorld, blend);
    handRightBone.matrixWorld.decompose(tmpHandWorld, tmpHandQuat, tmpHandScale);

    // Aim: the blade leaves the shaft at an angle, so the shaft points a little to the heel side of the pocket
    tmpWorldDir.subVectors(pocket, tmpHandWorld);
    // Too far away: keep the blade on the ice at full stretch, short of the pocket, rather than lifting it
    const span = Math.hypot(tmpWorldDir.x, tmpWorldDir.z);
    const maxSpan = Math.sqrt(Math.max(0.01, len * len * 1.08 - tmpWorldDir.y * tmpWorldDir.y));
    if (span > maxSpan) {
      tmpWorldDir.x *= maxSpan / span;
      tmpWorldDir.z *= maxSpan / span;
    }
    const dist = tmpWorldDir.length();
    if (dist < 0.05) return;
    tmpWorldDir.divideScalar(dist);
    const line = Math.atan2(tmpWorldDir.x, tmpWorldDir.z);
    let turn = Math.atan2(toe.x, toe.z) - line;
    turn = Math.atan2(Math.sin(turn), Math.cos(turn));
    turn = line + THREE.MathUtils.clamp(turn, -MAX_TOE_TURN, MAX_TOE_TURN);
    tmpBladeHintWorld.set(Math.sin(turn), 0, Math.cos(turn));
    tmpReachDir.copy(tmpBladeHintWorld).addScaledVector(tmpWorldDir, -tmpBladeHintWorld.dot(tmpWorldDir)).normalize();
    const off = Math.atan2(Math.abs(local.x), local.y);
    tmpWorldDir.multiplyScalar(Math.cos(off)).addScaledVector(tmpReachDir, -Math.sin(off)).normalize();
    computeLocalStickQuat(tmpWorldDir, tmpBladeHintWorld, tmpHandQuat, tmpTargetQuat);
    stickMount.quaternion.slerp(tmpTargetQuat, blend);
    stickMount.scale.y = THREE.MathUtils.lerp(stickMount.scale.y, THREE.MathUtils.clamp(dist / len, 0.94, 1.08), blend);
    stickMount.updateMatrixWorld(true);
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
      carryHold = hasPuck ? Math.min(1, carryHold + (delta > 0 ? delta * 9 : 1)) : 0;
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
            // The blade leaves with the puck at once: fast off the contact point, then easing up into the finish
            const t = THREE.MathUtils.clamp(shootAnimTime / 0.26, 0, 1);
            const eased = 1 - Math.pow(1 - t, 2.6);
            const follow = FOLLOW_THROUGH[shotKind];
            const backhand = shotKind === 'backhand';
            const gap = MATCH_CONFIG.puckRadius + 0.02;
            const rightX = shotContactDir.z;
            const rightZ = -shotContactDir.x;
            const forward = eased * follow.reach - gap;
            const across = eased * eased * -bladeSideSign * 0.34 * follow.across;
            const lift = eased * eased * follow.lift;
            const low = Math.max(ICE_BLADE_FLOOR_Y, shotContactPos.y > RINK_DIMENSIONS.iceY + 0.14 ? shotContactPos.y - 0.035 : 0);
            tmpDesiredPocket.set(
              shotContactPos.x + root.position.x - shotRootPos.x + shotContactDir.x * forward + rightX * across,
              low + lift,
              shotContactPos.z + root.position.z - shotRootPos.z + shotContactDir.z * forward + rightZ * across
            );
            // Square to the shot at contact, then the wrists roll the toe round to where it went
            const roll = eased * (shotKind === 'pass' ? 0.5 : 1.1);
            tmpToe
              .set(rightX, 0, rightZ)
              .multiplyScalar(bladeSideSign * Math.cos(roll))
              .addScaledVector(shotContactDir, Math.sin(roll) * (backhand ? 0.6 : 1));
            if (chestBone) {
              const top = -bladeSideSign;
              tmpTopHandTarget
                .set(THREE.MathUtils.lerp(top * 0.2, top * 0.12, eased), THREE.MathUtils.lerp(-0.06, 0.06, eased), THREE.MathUtils.lerp(0.24, 0.4, eased))
                .applyMatrix4(chestBone.matrixWorld);
            }
            // Straight onto the puck for the first frames, however far back the stick was
            holdBladeAt(tmpDesiredPocket, tmpToe, shootAnimTime <= 0.04 || delta <= 0 ? 1 : 1 - Math.exp(-delta * 38));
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
        if (reachTargetWorld && twoHandedStick && chestBone) {
          // Show the blade to the puck: face open toward it, hands out in front to give with the pass
          tmpToe.set(reachTargetWorld.x - root.position.x, 0, reachTargetWorld.z - root.position.z);
          const line = Math.atan2(tmpToe.x, tmpToe.z) + bladeSideSign * 0.8;
          tmpToe.set(Math.sin(line), 0, Math.cos(line));
          tmpDesiredPocket.set(reachTargetWorld.x, ICE_BLADE_FLOOR_Y, reachTargetWorld.z);
          tmpTopHandTarget.set(-bladeSideSign * 0.18, -0.04, 0.32).applyMatrix4(chestBone.matrixWorld);
          holdBladeAt(tmpDesiredPocket, tmpToe, delta > 0 ? 1 - Math.exp(-delta * 16) : 1);
        } else if (!twoHandedStick && chestBone && bladePocketNode) {
          // Goalie: blade flat across the ice in front of the skates, unless that hand is busy making a save
          const busy = Math.max(goalieReachGlove ? 0 : goalieReachBlend, missBlend);
          const w = bladeTipLocal.z;
          tmpToe.set(bladeSideSign, 0, 0.12).normalize().applyQuaternion(tmpRootQuat);
          tmpDesiredPocket.set(bladeSideSign * 0.02 * w, 0, 0.68 * w).applyMatrix4(root.matrixWorld);
          tmpDesiredPocket.y = ICE_BLADE_FLOOR_Y;
          tmpTopHandTarget.set(-bladeSideSign * 0.42, -0.26, 0.3).applyMatrix4(chestBone.matrixWorld);
          holdBladeAt(tmpDesiredPocket, tmpToe, (1 - busy) * (delta > 0 ? 1 - Math.exp(-delta * 30) : 1));
        } else {
        if (reachTargetWorld) {
          tmpTargetWorld.copy(reachTargetWorld);
          tmpBladeHintWorld.set(0, 1, 0.26).normalize().applyQuaternion(tmpRootQuat);
        } else {
          if (twoHandedStick) tmpBladeHintWorld.set(bladeSideSign * 0.8, 0, 0.6).applyQuaternion(tmpRootQuat);
          // Single-source-of-truth stickhandling cradle when carrying the puck (puck rides this blade!)
          tmpTargetWorld.copy(bladeTipLocal);
          if (hasPuck && twoHandedStick) {
            tmpTargetWorld.x += Math.sin(strideSwayTime * 4.4) * 0.14;
            tmpTargetWorld.z += Math.cos(strideSwayTime * 4.4) * 0.04;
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

      if (stickAdjusted) stickMount.updateMatrixWorld(true);
      // The bottom hand slides down the shaft for slap-shot leverage
      lockBottomHand(windupCharge > 0.02 ? THREE.MathUtils.lerp(0.44, 0.56, windupCharge) : 0.44, boneScale);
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
   * Puts the blade against the carried puck, on the side the player is pushing it from. Runs after puck physics, so the
   * stick always meets the puck where it really is.
   */
  const alignStickToPuck = (puckWorld: THREE.Vector3): void => {
    if (!stickMount || !handRightBone || !bladePocketNode || !chestBone || !body || !hasTwoHandChains) return;
    root.updateMatrixWorld(true);
    const m = body.motion;
    const gap = MATCH_CONFIG.puckRadius + 0.03;
    const b = bladeSideSign;

    // Work in the direction the player faces, or toward the puck when it is swung round the back
    const yaw = root.rotation.y;
    let round = Math.atan2(puckWorld.x - root.position.x, puckWorld.z - root.position.z) - yaw;
    round = Math.atan2(Math.sin(round), Math.cos(round));
    const face = yaw + round - THREE.MathUtils.clamp(round, -1.2, 1.2);
    const sin = Math.sin(face);
    const cos = Math.cos(face);
    const toLine = (out: THREE.Vector3, x: number, z: number): THREE.Vector3 => out.set(x * cos + z * sin, 0, -x * sin + z * cos);

    // Toe turns from straight across (pushing forward) to straight ahead (pushing sideways)
    const a = m.bladeAngle;
    toLine(tmpToe, b * Math.cos(a), Math.sin(a));
    toLine(tmpDesiredPocket, -b * Math.sin(a), Math.cos(a)).multiplyScalar(-m.bladeSide * gap);
    const air = puckWorld.y - RINK_DIMENSIONS.iceY - 0.14;
    if (air > 0) tmpDesiredPocket.multiplyScalar(0.4);
    tmpDesiredPocket.add(puckWorld);
    tmpDesiredPocket.y = air > 0 ? puckWorld.y - 0.05 : ICE_BLADE_FLOOR_Y + m.bladeLift;

    // The hands drift with the puck, less than the blade does
    const side = (puckWorld.x - root.position.x) * cos - (puckWorld.z - root.position.z) * sin;
    tmpTopHandTarget.set(-b * 0.2 + side * 0.3, -0.06, 0.24).applyMatrix4(chestBone.matrixWorld);
    holdBladeAt(tmpDesiredPocket, tmpToe, carryHold);
    handRightBone.getWorldScale(tmpHandScale);
    lockBottomHand(0.5, tmpHandScale.x);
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
    // Too small to read in the blurred reflection
    frontBadge.userData.viewOnly = true;
    backBadge.userData.viewOnly = true;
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
      cage.position.set(0, 0.35, 0);
      // Bars that wrap round the face, in a heavier frame
      const bar = (radius: number, arc: number, thick: number): THREE.Mesh =>
        new THREE.Mesh(new THREE.TorusGeometry(radius, thick, 5, 12, arc).rotateZ(Math.PI / 2 - arc / 2), wireMat);
      for (const by of [-0.17, -0.06, 0.05, 0.16]) {
        const edge = Math.abs(by) > 0.15;
        const h = bar(0.475 - Math.abs(by) * 0.12, 1.75, edge ? 0.017 : 0.011);
        h.rotation.x = Math.PI / 2;
        h.position.y = by;
        cage.add(h);
      }
      for (const turn of [-0.8, -0.34, 0.34, 0.8]) {
        const v = bar(0.475, 0.74, Math.abs(turn) > 0.5 ? 0.017 : 0.011);
        v.rotation.set(0, turn - Math.PI / 2, -Math.PI / 2, 'YXZ');
        cage.add(v);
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
    const tapeColor = team.factionType === 'elf' ? '#17402a' : '#181e28';
    const stickMesh = buildSculptedHockeyStick(
      stickColor, tapeColor, isGoalie ? GOALIE_STICK_LEN : SKATER_STICK_LEN, isGoalie, isRightHanded, team.primaryColor
    );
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

const OFFICIAL: Omit<CharacterSpec, 'stats' | 'skill'> = {
  id: 'official', name: 'Official', number: 0, role: 'C', handedness: 'L', archetype: 'Official',
  heightScale: 1, widthScale: 1, skinTone: '#e8b996', hairColor: '#4a3323',
  appearance: {
    modelKey: 'rogue', hairStyle: 'short_crop', headgear: 'knit_beanie', faceFeature: 'fierce_brows',
    facialHair: 'handlebar', eyeColor: '#3f78a8',
  },
};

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

  const blackMat = makeMat('#151a24', 0.42, 0.1);
  const face = new FaceRig();
  removeStockBody(modelScene);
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

  // Head, moustache, black helmet and a whistle on a cord
  const headBone = cloned.bones.get('head');
  if (headBone) {
    const skinMat = makeMat(OFFICIAL.skinTone, 0.78, 0.03);
    const neck = new THREE.Mesh(sharedGeo.cyl, skinMat);
    neck.scale.set(0.28, 0.24, 0.28);
    neck.position.y = 0.08;
    const skull = new THREE.Mesh(sharedGeo.skull, skinMat);
    skull.scale.set(1, 0.98, 0.96);
    skull.position.y = 0.36;
    const shell = new THREE.Mesh(sharedGeo.sphere, blackMat);
    shell.scale.set(0.87, 0.62, 0.92);
    shell.position.set(0, 0.61, -0.02);
    const brim = new THREE.Mesh(new RoundedBoxGeometry(0.56, 0.05, 0.16, 2, 0.02), blackMat);
    brim.position.set(0, 0.56, 0.38);
    brim.rotation.x = 0.15;
    const ridge = new THREE.Mesh(new RoundedBoxGeometry(0.2, 0.06, 0.66, 2, 0.028), makeMat('#ff5e1a', 0.45, 0.1));
    ridge.position.set(0, 0.89, -0.05);
    headBone.add(neck, skull, buildUniqueFace(OFFICIAL, false, false, face), buildHairStyle('short_crop', OFFICIAL.hairColor, '#ff5e1a'), shell, brim, ridge);
    for (const sx of [-1, 1]) {
      const guard = new THREE.Mesh(new RoundedBoxGeometry(0.07, 0.24, 0.24, 2, 0.03), blackMat);
      guard.position.set(sx * 0.4, 0.42, 0);
      headBone.add(guard);
    }
  }
  const refChest = getBone(cloned.bones, 'chest');
  if (refChest) {
    const steel = makeMat('#dfe8f2', 0.25, 0.85);
    const cord = strand(makeMat('#ff5e1a', 0.7), [[-0.16, 0.42, 0.2], [-0.1, 0.24, 0.33], [0, 0.13, 0.365]], 0.016, 0.014);
    const cord2 = strand(makeMat('#ff5e1a', 0.7), [[0.16, 0.42, 0.2], [0.1, 0.24, 0.33], [0, 0.13, 0.365]], 0.016, 0.014);
    const whistle = new THREE.Mesh(sharedGeo.cyl, steel);
    whistle.scale.set(0.085, 0.05, 0.085);
    whistle.rotation.z = Math.PI / 2;
    whistle.position.set(0, 0.1, 0.375);
    refChest.add(cord, cord2, whistle);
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
    BODY_SHAPES.official,
    face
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

  bakeBody(modelRoot, modelRoot, [], `coach|${coach.visualType}|${team.id}`, false);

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
