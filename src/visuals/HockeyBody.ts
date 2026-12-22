import * as THREE from 'three';
import { RoundedBoxGeometry } from 'three/examples/jsm/geometries/RoundedBoxGeometry.js';
import type { BodyShape } from './SkatingPose';
import { LIGHT_BODY_LAYERS } from '../core/layers';

/** Colours and options for one player's body and equipment. */
export interface BodyKit {
  jersey: string;
  stripe: string;
  accent: string;
  pants: string;
  gloves: string;
  skin: string;
  style: 'nordic' | 'sami' | 'elf' | 'troll' | 'official';
  isGoalie: boolean;
  /** +1 when the stick is held in the left hand slot (right-handed shot), -1 otherwise. */
  stickHandSide: 1 | -1;
}

type MakeMat = (color: string, roughness?: number, metalness?: number, emissive?: string, glow?: number) => THREE.Material;
type Profile = readonly (readonly [y: number, radius: number])[];
/** Colour bands from the start of a profile: each runs up to `to`. */
type Bands = readonly (readonly [to: number, color: string])[];

const SEGMENTS = 14;
const THIGH = 0.227;
const SHIN = 0.148;
const UPPER_ARM = 0.242;
const FOREARM = 0.26;
/** Front of the torso at jersey-number height, before the body's own width is applied. */
const TORSO_RADIUS = 0.385;
const TORSO_DEPTH = 0.8;
/** Chest protector and arm pads make goalies this much wider. */
const GOALIE_PADDING = 1.1;

const roundedCache = new Map<string, THREE.BufferGeometry>();
function rounded(w: number, h: number, d: number, r: number): THREE.BufferGeometry {
  const key = `${w}|${h}|${d}|${r}`;
  let geo = roundedCache.get(key);
  if (!geo) {
    geo = new RoundedBoxGeometry(w, h, d, 2, r);
    roundedCache.set(key, geo);
  }
  return geo;
}
const ball = new THREE.SphereGeometry(1, 14, 10);

function radiusAt(profile: Profile, y: number): number {
  for (let i = 1; i < profile.length; i++) {
    const [y0, r0] = profile[i - 1];
    const [y1, r1] = profile[i];
    if (y <= y1) return THREE.MathUtils.lerp(r0, r1, THREE.MathUtils.clamp((y - y0) / (y1 - y0), 0, 1));
  }
  return profile[profile.length - 1][1];
}

/** One surface of revolution per colour band, so stripes stay crisp at any distance. */
function bandedTube(profile: Profile, bands: Bands, mat: (color: string) => THREE.Material): THREE.Group {
  const group = new THREE.Group();
  let from = profile[0][0];
  for (const [to, color] of bands) {
    const points = [new THREE.Vector2(radiusAt(profile, from), from)];
    for (const [y, r] of profile) if (y > from + 1e-3 && y < to - 1e-3) points.push(new THREE.Vector2(r, y));
    points.push(new THREE.Vector2(radiusAt(profile, to), to));
    group.add(new THREE.Mesh(new THREE.LatheGeometry(points, SEGMENTS), mat(color)));
    from = to;
  }
  return group;
}

/** A number badge that wraps around the jersey instead of floating in front of it. */
export function buildCurvedBadge(width: number, height: number, shape: BodyShape, isGoalie: boolean): THREE.BufferGeometry {
  const geo = new THREE.PlaneGeometry(width, height, 10, 1);
  const pos = geo.attributes.position;
  const pads = isGoalie ? GOALIE_PADDING : 1;
  const rx = TORSO_RADIUS * shape.frame * pads;
  const rz = TORSO_RADIUS * TORSO_DEPTH * shape.bulk * pads;
  for (let i = 0; i < pos.count; i++) {
    const t = pos.getX(i) / rx;
    pos.setZ(i, rz * Math.sqrt(Math.max(0, 1 - t * t)) + 0.012);
  }
  geo.computeVertexNormals();
  return geo;
}

/**
 * Builds a hockey body on the shared skeleton: jersey, padded pants, socks, gloves, and goalie equipment.
 * Limb parts are laid out along their bone; everything else is placed in the skeleton's rest pose (model space).
 */
export function buildHockeyBody(
  modelScene: THREE.Object3D,
  getBone: (name: string) => THREE.Object3D | undefined,
  shape: BodyShape,
  kit: BodyKit,
  makeMat: MakeMat
): void {
  modelScene.updateMatrixWorld(true);
  const toModel = modelScene.matrixWorld.clone().invert();
  const cloth = (color: string): THREE.Material => makeMat(color, 0.78, 0.03);
  const leather = (color: string): THREE.Material => makeMat(color, 0.52, 0.06);

  /** Adds a part whose own coordinates run along the bone. */
  const along = (boneName: string, part: THREE.Object3D): void => {
    getBone(boneName)?.add(part);
  };
  /** Adds a part positioned in the rest pose. */
  const place = (boneName: string, part: THREE.Object3D): void => {
    const bone = getBone(boneName);
    if (!bone) return;
    const inBone = toModel.clone().multiply(bone.matrixWorld).invert();
    part.applyMatrix4(inBone);
    bone.add(part);
  };
  const block = (
    w: number, h: number, d: number, r: number, mat: THREE.Material, x: number, y: number, z: number
  ): THREE.Mesh => {
    const mesh = new THREE.Mesh(rounded(w, h, d, r), mat);
    mesh.position.set(x, y, z);
    return mesh;
  };
  const blob = (sx: number, sy: number, sz: number, mat: THREE.Material, x: number, y: number, z: number): THREE.Mesh => {
    const mesh = new THREE.Mesh(ball, mat);
    mesh.scale.set(sx, sy, sz);
    mesh.position.set(x, y, z);
    return mesh;
  };

  const { bulk, limb, frame } = shape;
  const pads = kit.isGoalie ? GOALIE_PADDING : 1;

  // --- Torso ---
  const torsoProfile: Profile = [
    [0.47, 0.4], [0.56, 0.385], [0.76, 0.375], [0.94, TORSO_RADIUS], [1.07, 0.38], [1.17, 0.31], [1.24, 0.2], [1.28, 0.13],
  ];
  const torso =
    kit.style === 'official'
      ? stripedTorso(torsoProfile, cloth)
      : bandedTube(
          torsoProfile,
          kit.style === 'troll'
            ? [[0.53, kit.stripe], [1.28, kit.jersey]]
            : [[0.51, kit.jersey], [0.57, kit.stripe], [0.6, kit.accent], [0.655, kit.stripe], [1.19, kit.jersey], [1.28, kit.stripe]],
          cloth
        );
  torso.scale.set(frame * pads, 1, TORSO_DEPTH * bulk * pads);
  torso.traverse((o) => (o.userData.torso = true));
  place('chest', torso);
  if (shape.belly > 0) {
    const belly = blob(0.31 * frame, 0.25, 0.17 + shape.belly * 0.16, cloth(kit.jersey), 0, 0.68, 0.17);
    belly.userData.torso = true;
    place('chest', belly);
  }

  // --- Hips and padded pants ---
  const hips = bandedTube([[0.3, 0.2], [0.36, 0.29], [0.48, 0.32], [0.62, 0.3]], [[0.62, kit.pants]], cloth);
  hips.scale.set(frame, 1, 0.82 * bulk);
  place('hips', hips);

  const thigh = THIGH * shape.thigh;
  const shin = SHIN * shape.shin;
  const arm = shape.arm;
  const sock = kit.style === 'troll' ? kit.stripe : kit.style === 'official' ? kit.pants : kit.jersey;

  for (const [suffix, side] of [['l', 1], ['r', -1]] as const) {
    // Breezers: wide, square at the knee, with a stripe down the outside
    const leg = bandedTube(
      [[-0.05, 0.12], [0, 0.165], [thigh * 0.45, 0.172], [thigh * 0.84, 0.165], [thigh * 0.86, 0.1]],
      [[thigh * 0.77, kit.pants], [thigh * 0.86, kit.style === 'official' ? kit.pants : kit.accent]],
      cloth
    );
    leg.scale.set(limb, 1, limb * 1.06);
    along(`upperleg.${suffix}`, leg);
    along(`upperleg.${suffix}`, blob(0.105 * limb, 0.12, 0.105 * limb, cloth(sock), 0, thigh * 0.93, 0));

    // Hockey socks over shin guards
    const s = shin;
    const lower = bandedTube(
      [[-0.09, 0.09], [-0.03, 0.125], [s * 0.35, 0.128], [s * 0.8, 0.1], [s + 0.03, 0.088]],
      kit.style === 'official'
        ? [[s + 0.03, kit.pants]]
        : kit.style === 'elf'
          ? [[s * 0.12, kit.jersey], [s * 0.3, '#f7f4ee'], [s * 0.48, kit.jersey], [s * 0.66, '#f7f4ee'], [s * 0.84, kit.jersey], [s + 0.03, '#f7f4ee']]
          : [[s * 0.2, sock], [s * 0.38, kit.accent], [s * 0.62, kit.style === 'troll' ? kit.jersey : kit.stripe], [s * 0.78, kit.accent], [s + 0.03, sock]],
      cloth
    );
    lower.scale.set(limb, 1, limb * 1.08);
    along(`lowerleg.${suffix}`, lower);
    along(`lowerleg.${suffix}`, blob(0.095 * limb, 0.1, 0.07, cloth(sock), 0, -0.01, -0.085 * limb));

    // --- Sleeves ---
    const shoulder = blob(0.17 * limb * pads, 0.165 * limb * pads, 0.17 * limb * pads, cloth(kit.style === 'official' ? '#f2f4f7' : kit.jersey), 0, 0.045, 0);
    along(`upperarm.${suffix}`, shoulder);
    const bare = kit.style === 'troll';
    const upper = bandedTube(
      [[0, 0.15], [0.12 * arm, 0.138], [UPPER_ARM * arm, 0.118], [UPPER_ARM * arm + 0.03, 0.09]],
      bare
        ? [[0.17 * arm, kit.jersey], [0.2 * arm, kit.accent], [UPPER_ARM * arm + 0.03, kit.skin]]
        : [[UPPER_ARM * arm + 0.03, kit.style === 'official' ? '#f2f4f7' : kit.jersey]],
      cloth
    );
    upper.scale.set(limb * pads, 1, limb * pads);
    along(`upperarm.${suffix}`, upper);
    const f = FOREARM * arm;
    const lowerArm = bandedTube(
      kit.style === 'official'
        ? [[-0.05, 0.08], [0, 0.118], [f * 0.5, 0.11], [f * 0.95, 0.092], [f * 1.02, 0.07]]
        : [[-0.05, 0.08], [0, 0.118], [f * 0.5, 0.112], [f * 0.8, 0.09]],
      bare
        ? [[f * 0.8, kit.skin]]
        : kit.style === 'official'
          ? [[f * 0.2, '#f2f4f7'], [f * 0.42, '#151a24'], [f * 0.86, '#f2f4f7'], [f * 1.02, '#151a24']]
          : [[f * 0.14, kit.jersey], [f * 0.27, kit.accent], [f * 0.46, kit.stripe], [f * 0.58, kit.accent], [f * 0.8, kit.jersey]],
      cloth
    );
    lowerArm.scale.set(limb * pads, 1, limb * pads);
    along(`lowerarm.${suffix}`, lowerArm);

    // --- Hands ---
    const isStickHand = side === kit.stickHandSide;
    if (kit.style === 'official') {
      const skin = leather(kit.skin);
      place(`hand.${suffix}`, block(0.17, 0.09, 0.16, 0.04, skin, side * 0.82, 1.09, 0));
      place(`hand.${suffix}`, block(0.12, 0.075, 0.15, 0.034, skin, side * 0.94, 1.07, 0));
      place(`hand.${suffix}`, block(0.12, 0.055, 0.055, 0.025, skin, side * 0.85, 1.06, 0.1));
    } else {
      const glove = leather(kit.gloves);
      const trim = leather(kit.accent);
      const cuff = bandedTube([[f * 0.6, 0.1], [f * 0.66, 0.125], [f + 0.02, 0.148], [f + 0.035, 0.09]], [[f * 0.8, kit.accent], [f + 0.035, kit.gloves]], leather);
      cuff.scale.set(limb, 1, limb);
      along(`lowerarm.${suffix}`, cuff);
      const h = Math.max(1, limb);
      place(`hand.${suffix}`, block(0.17 * h, 0.17 * h, 0.21 * h, 0.05, glove, side * 0.83, 1.09, 0));
      if (kit.isGoalie && isStickHand) {
        // Blocker: a flat board on the back of the hand
        place(`hand.${suffix}`, block(0.4, 0.075, 0.3, 0.035, leather(kit.stripe), side * 0.79, 1.225, 0));
        place(`hand.${suffix}`, block(0.3, 0.03, 0.2, 0.014, trim, side * 0.79, 1.265, 0));
      } else if (kit.isGoalie) {
        // Catching glove: open pocket with a padded rim and a laced web
        const rim = new THREE.Mesh(new THREE.TorusGeometry(0.185, 0.038, 6, 16), glove);
        rim.rotation.x = Math.PI / 2;
        rim.position.set(side * 0.91, 1.0, 0);
        place(`hand.${suffix}`, rim);
        place(`hand.${suffix}`, blob(0.215, 0.1, 0.2, glove, side * 0.9, 1.05, 0));
        place(`hand.${suffix}`, blob(0.165, 0.07, 0.15, leather('#2a2018'), side * 0.91, 1.0, 0));
        place(`hand.${suffix}`, block(0.13, 0.09, 0.2, 0.04, trim, side * 1.05, 1.03, 0.1));
        place(`hand.${suffix}`, block(0.12, 0.08, 0.32, 0.035, trim, side * 0.72, 1.12, 0));
      } else {
        // Padded finger rolls across the back, fingers wrapped round the shaft
        for (let i = 0; i < 3; i++) {
          place(`hand.${suffix}`, block(0.052, 0.06, 0.2 * h, 0.022, i === 1 ? trim : glove, side * (0.775 + i * 0.058), 1.09 + 0.095 * h, 0));
        }
        place(`hand.${suffix}`, block(0.075, 0.15 * h, 0.19 * h, 0.034, glove, side * (0.915 + 0.02 * h), 1.06, 0));
        place(`hand.${suffix}`, block(0.13, 0.07, 0.07, 0.03, glove, side * 0.85, 1.045, 0.115 * h));
      }
    }

    if (kit.isGoalie) {
      // Leg pads: from above the knee down over the skate, with knee rolls and a contrasting edge
      const len = shin + 0.36;
      const mid = shin * 0.5 - 0.035;
      const face = leather(kit.stripe);
      const edge = leather(kit.accent);
      const z = -0.155 * limb;
      along(`lowerleg.${suffix}`, block(0.33, len, 0.13, 0.055, face, 0, mid, z));
      along(`lowerleg.${suffix}`, block(0.055, len * 0.92, 0.15, 0.025, edge, 0.145, mid, z));
      along(`lowerleg.${suffix}`, block(0.055, len * 0.92, 0.15, 0.025, edge, -0.145, mid, z));
      for (const y of [-0.13, -0.045, 0.04]) {
        along(`lowerleg.${suffix}`, block(0.25, 0.062, 0.05, 0.024, leather(kit.jersey), 0, y, z - 0.07));
      }
    }
  }

  addTeamTouches(kit, shape, place, along, blob, block, makeMat);
}

function stripedTorso(profile: Profile, mat: (color: string) => THREE.Material): THREE.Group {
  const group = new THREE.Group();
  const points = profile.map(([y, r]) => new THREE.Vector2(r, y));
  const wedges = 18;
  for (let i = 0; i < wedges; i++) {
    const step = (Math.PI * 2) / wedges;
    group.add(new THREE.Mesh(new THREE.LatheGeometry(points, 1, i * step, step), mat(i % 2 ? '#151a24' : '#f2f4f7')));
  }
  return group;
}

type Attach = (bone: string, part: THREE.Object3D) => void;
type Shape = (a: number, b: number, c: number, mat: THREE.Material, x: number, y: number, z: number) => THREE.Mesh;
type Block = (
  w: number, h: number, d: number, r: number, mat: THREE.Material, x: number, y: number, z: number
) => THREE.Mesh;

/** What makes each team recognisable from across the rink. */
function addTeamTouches(
  kit: BodyKit, shape: BodyShape, place: Attach, along: Attach, blob: Shape, block: Block, makeMat: MakeMat
): void {
  const { frame, limb, bulk } = shape;
  if (kit.style === 'nordic') {
    // Fur collar and riveted steel shoulders
    const fur = makeMat('#8a7058', 0.95, 0);
    for (let i = 0; i < 11; i++) {
      // Open at the throat, so it reads as a collar and not a beard
      const a = 0.85 + (i / 10) * (Math.PI * 2 - 1.7);
      place('chest', blob(0.085, 0.07, 0.085, fur, Math.sin(a) * 0.25 * frame, 1.2 + (i % 2) * 0.015, Math.cos(a) * 0.2 * bulk));
    }
    const iron = makeMat('#a8bacf', 0.32, 0.78);
    for (const s of ['l', 'r']) {
      along(`upperarm.${s}`, blob(0.185 * limb, 0.11, 0.185 * limb, iron, 0, 0.03, 0));
      along(`upperarm.${s}`, blob(0.172 * limb, 0.07, 0.172 * limb, iron, 0, 0.125, 0));
    }
  } else if (kit.style === 'elf') {
    // Santa trim: white fur at the hem and cuffs, belt and buttons
    const fur = makeMat('#fbf8f2', 0.95, 0);
    for (let i = 0; i < 16; i++) {
      const a = (i / 16) * Math.PI * 2;
      place('hips', blob(0.08, 0.055, 0.07, fur, Math.sin(a) * 0.395 * frame, 0.475, Math.cos(a) * 0.32 * bulk));
    }
    const gold = makeMat('#ffcb52', 0.3, 0.7);
    if (!kit.isGoalie) place('chest', block(0.13, 0.1, 0.03, 0.012, gold, 0, 0.62, 0.312 * bulk));
    for (const s of ['l', 'r']) along(`lowerarm.${s}`, blob(0.125 * limb, 0.04, 0.125 * limb, fur, 0, 0.15 * shape.arm, 0));
  } else if (kit.style === 'troll') {
    // Mossy fur mantle, bone spikes and stitched patches
    const moss = makeMat('#3d4a26', 0.98, 0);
    for (let i = 0; i < 13; i++) {
      const a = (i / 13) * Math.PI * 2;
      const clump = blob(0.12, 0.1, 0.12, moss, Math.sin(a) * 0.3 * frame, 1.19 - (i % 2) * 0.03, Math.cos(a) * 0.23 * bulk);
      clump.rotation.set(Math.cos(a) * 0.4, a, i);
      place('chest', clump);
    }
    const bone = makeMat('#e8dcbc', 0.5, 0);
    for (const [s, side] of [['l', 1], ['r', -1]] as const) {
      for (let i = 0; i < 3; i++) {
        const spike = new THREE.Mesh(new THREE.ConeGeometry(0.04, 0.17 - i * 0.025, 7), bone);
        spike.position.set(side * (0.25 + i * 0.085) * frame, 1.31 - i * 0.035, -0.02);
        spike.rotation.z = side * (-0.25 - i * 0.28);
        place(i === 2 ? `upperarm.${s}` : 'chest', spike);
      }
      along(`lowerarm.${s}`, blob(0.128 * limb, 0.028, 0.128 * limb, makeMat('#4a3524', 0.7, 0), 0, 0.1, 0));
    }
    const patch = block(0.14, 0.12, 0.02, 0.008, makeMat('#6b5a3a', 0.9, 0), 0.24 * frame, 0.66, 0.27 * bulk);
    patch.rotation.set(0, 0.7, 0.15);
    place('chest', patch);
  }
}

/* ------------------------------------------------------------------------------------------------ */

let sharedMaterial: THREE.MeshStandardMaterial | null = null;

/** One material for every player: colour, roughness, metalness and glow all come from the vertices. */
function getBodyMaterial(): THREE.MeshStandardMaterial {
  if (sharedMaterial) return sharedMaterial;
  const mat = new THREE.MeshStandardMaterial({ vertexColors: true });
  mat.onBeforeCompile = (shader) => {
    shader.vertexShader = shader.vertexShader
      .replace('#include <common>', '#include <common>\nattribute vec2 surf;\nattribute vec3 glow;\nvarying vec2 vSurf;\nvarying vec3 vGlow;')
      .replace('#include <begin_vertex>', '#include <begin_vertex>\nvSurf = surf;\nvGlow = glow;');
    shader.fragmentShader = shader.fragmentShader
      .replace('#include <common>', '#include <common>\nvarying vec2 vSurf;\nvarying vec3 vGlow;')
      .replace('#include <roughnessmap_fragment>', 'float roughnessFactor = vSurf.x;')
      .replace('#include <metalnessmap_fragment>', 'float metalnessFactor = vSurf.y;')
      .replace(
        '#include <emissivemap_fragment>',
        // Cool rim from the sky behind, so players stand out from the ice and from each other
        `totalEmissiveRadiance += vGlow;
        float rim = pow(1.0 - saturate(dot(normal, normalize(vViewPosition))), 3.0);
        float skyward = 0.35 + 0.65 * saturate((vec4(normal, 0.0) * viewMatrix).y + 0.35);
        totalEmissiveRadiance += vec3(0.30, 0.42, 0.58) * rim * skyward;`
      );
  };
  sharedMaterial = mat;
  return mat;
}

const bakedGeometry = new Map<string, { full: THREE.BufferGeometry; light: THREE.BufferGeometry }>();
/** Vertices closer than this become one in the light body, which only shadows and the blurred reflection use. */
const LIGHT_CELL = 0.05;
/** Around the hips, wide enough for any pose with the stick at full reach. */
const BODY_BOUNDS = new THREE.Sphere(new THREE.Vector3(0, 0.9, 0), 3.4);

/**
 * Merges every plain rigid part under `modelRoot` into one skinned mesh, so a whole player costs a single draw call.
 * Textured, transparent and double-sided parts are left alone. `extraBones` are moving nodes that are not skeleton
 * bones, such as the stick. Players on the ice also get a light body for moving shadows and the reflection.
 */
export function bakeBody(
  modelRoot: THREE.Object3D,
  modelScene: THREE.Object3D,
  extraBones: readonly THREE.Object3D[],
  cacheKey: string,
  onIce = true
): void {
  modelRoot.updateMatrixWorld(true);
  const bones: THREE.Object3D[] = [];
  const parts: THREE.Mesh[] = [];
  modelRoot.traverse((o) => {
    if ((o as THREE.Bone).isBone || extraBones.includes(o)) bones.push(o);
    const mesh = o as THREE.Mesh;
    if (!mesh.isMesh || (mesh as THREE.SkinnedMesh).isSkinnedMesh || !mesh.visible) return;
    const mat = mesh.material as THREE.MeshStandardMaterial;
    if (!mat.isMeshStandardMaterial || mat.map || mat.transparent || mat.side !== THREE.FrontSide) return;
    parts.push(mesh);
  });
  const indexOf = new Map(bones.map((b, i) => [b, i]));

  let geometry = bakedGeometry.get(cacheKey);
  if (!geometry) {
    const full = mergeParts(parts, indexOf, bones, modelRoot, modelScene);
    geometry = { full, light: lighten(full, LIGHT_CELL) };
    bakedGeometry.set(cacheKey, geometry);
  }
  for (const part of parts) part.removeFromParent();

  const body = new THREE.SkinnedMesh(geometry.full, getBodyMaterial());
  body.name = 'hockey_body';
  body.userData.viewOnly = true;
  const light = new THREE.SkinnedMesh(geometry.light, getBodyMaterial());
  light.name = 'hockey_body_light';
  light.layers.mask = LIGHT_BODY_LAYERS;
  light.userData.liveShadow = true;
  const skeleton = new THREE.Skeleton(bones as THREE.Bone[]);
  for (const mesh of onIce ? [body, light] : [body]) {
    mesh.receiveShadow = true;
    mesh.boundingSphere = BODY_BOUNDS;
    modelRoot.add(mesh);
    mesh.updateMatrixWorld(true);
    mesh.bind(skeleton);
  }
}

/** Joins nearby vertices that share a bone, a colour and a rough direction, and drops the triangles that collapse. */
function lighten(full: THREE.BufferGeometry, cell: number): THREE.BufferGeometry {
  const { position, normal, color, glow, surf, skinIndex, skinWeight } = full.attributes;
  const clusters = new Map<string, number>();
  const remap = new Uint32Array(position.count);
  const first: number[] = [];
  const sums: number[][] = [];
  for (let i = 0; i < position.count; i++) {
    const [x, y, z] = [position.getX(i), position.getY(i), position.getZ(i)];
    const [nx, ny, nz] = [normal.getX(i), normal.getY(i), normal.getZ(i)];
    const key = [
      Math.round(x / cell), Math.round(y / cell), Math.round(z / cell),
      // Opposite sides stay apart, so thin things like the stick keep their thickness
      (nx > 0 ? 1 : 0) + (ny > 0 ? 2 : 0) + (nz > 0 ? 4 : 0),
      skinIndex.getX(i),
      Math.round(color.getX(i) * 31), Math.round(color.getY(i) * 31), Math.round(color.getZ(i) * 31),
    ].join();
    let c = clusters.get(key);
    if (c === undefined) {
      c = first.length;
      clusters.set(key, c);
      first.push(i);
      sums.push([0, 0, 0, 0, 0, 0, 0]);
    }
    remap[i] = c;
    const s = sums[c];
    s[0] += x; s[1] += y; s[2] += z; s[3] += nx; s[4] += ny; s[5] += nz; s[6]++;
  }

  const count = first.length;
  const outPosition = new Float32Array(count * 3);
  const outNormal = new Float32Array(count * 3);
  const v = new THREE.Vector3();
  sums.forEach((s, c) => {
    v.set(s[0], s[1], s[2]).divideScalar(s[6]).toArray(outPosition, c * 3);
    v.set(s[3], s[4], s[5]).normalize().toArray(outNormal, c * 3);
  });
  const pick = (src: THREE.BufferAttribute | THREE.InterleavedBufferAttribute, out: Float32Array | Uint16Array): THREE.BufferAttribute => {
    const n = src.itemSize;
    first.forEach((i, c) => {
      for (let k = 0; k < n; k++) out[c * n + k] = src.getComponent(i, k);
    });
    return new THREE.BufferAttribute(out, n);
  };

  const index: number[] = [];
  const src = full.index!;
  for (let i = 0; i < src.count; i += 3) {
    const [a, b, c] = [remap[src.getX(i)], remap[src.getX(i + 1)], remap[src.getX(i + 2)]];
    if (a !== b && b !== c && a !== c) index.push(a, b, c);
  }

  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.BufferAttribute(outPosition, 3));
  geo.setAttribute('normal', new THREE.BufferAttribute(outNormal, 3));
  geo.setAttribute('color', pick(color, new Float32Array(count * 3)));
  geo.setAttribute('glow', pick(glow, new Float32Array(count * 3)));
  geo.setAttribute('surf', pick(surf, new Float32Array(count * 2)));
  geo.setAttribute('skinIndex', pick(skinIndex, new Uint16Array(count * 4)));
  geo.setAttribute('skinWeight', pick(skinWeight, new Float32Array(count * 4)));
  geo.setIndex(index);
  return geo;
}

function mergeParts(
  parts: readonly THREE.Mesh[],
  indexOf: Map<THREE.Object3D, number>,
  bones: readonly THREE.Object3D[],
  modelRoot: THREE.Object3D,
  modelScene: THREE.Object3D
): THREE.BufferGeometry {
  let vertices = 0;
  let indices = 0;
  for (const p of parts) {
    vertices += p.geometry.attributes.position.count;
    indices += p.geometry.index?.count ?? p.geometry.attributes.position.count;
  }
  const position = new Float32Array(vertices * 3);
  const normal = new Float32Array(vertices * 3);
  const color = new Float32Array(vertices * 3);
  const glow = new Float32Array(vertices * 3);
  const surf = new Float32Array(vertices * 2);
  const skinIndex = new Uint16Array(vertices * 4);
  const skinWeight = new Float32Array(vertices * 4);
  const index = new Uint32Array(indices);

  const find = (name: string): number =>
    bones.findIndex((b) => b.name.toLowerCase().replace(/[^a-z0-9]/g, '') === name);
  const chest = find('chest');
  const spine = find('spine');
  const hips = find('hips');
  // The merged mesh hangs under the root, whose own scale must not count twice
  const toRoot = modelRoot.matrixWorld.clone().invert();
  const toModel = modelScene.matrixWorld.clone().invert().multiply(modelRoot.matrixWorld);
  const partToRoot = new THREE.Matrix4();
  const v = new THREE.Vector3();
  const nm = new THREE.Matrix3();
  let vo = 0;
  let io = 0;

  for (const p of parts) {
    let owner: THREE.Object3D | null = p.parent;
    while (owner && !indexOf.has(owner)) owner = owner.parent;
    const bone = owner ? indexOf.get(owner)! : hips;
    const mat = p.material as THREE.MeshStandardMaterial;
    const pos = p.geometry.attributes.position;
    const nor = p.geometry.attributes.normal;
    partToRoot.multiplyMatrices(toRoot, p.matrixWorld);
    nm.getNormalMatrix(partToRoot);
    for (let i = 0; i < pos.count; i++) {
      const o = vo + i;
      v.fromBufferAttribute(pos, i).applyMatrix4(partToRoot).toArray(position, o * 3);
      if (p.userData.torso) {
        // The jersey bends with the back instead of folding at one joint
        const y = v.applyMatrix4(toModel).y;
        const upper = THREE.MathUtils.smoothstep(y, 0.58, 0.78);
        const lower = 1 - THREE.MathUtils.smoothstep(y, 0.46, 0.62);
        skinIndex.set([chest, spine, hips, 0], o * 4);
        skinWeight.set([upper, Math.max(0, 1 - upper - lower), lower, 0], o * 4);
      } else {
        skinIndex[o * 4] = bone;
        skinWeight[o * 4] = 1;
      }
      v.fromBufferAttribute(nor, i).applyMatrix3(nm).normalize().toArray(normal, o * 3);
      mat.color.toArray(color, o * 3);
      glow[o * 3] = mat.emissive.r * mat.emissiveIntensity;
      glow[o * 3 + 1] = mat.emissive.g * mat.emissiveIntensity;
      glow[o * 3 + 2] = mat.emissive.b * mat.emissiveIntensity;
      surf[o * 2] = mat.roughness;
      surf[o * 2 + 1] = mat.metalness;
    }
    const src = p.geometry.index;
    const count = src?.count ?? pos.count;
    for (let i = 0; i < count; i++) index[io + i] = vo + (src ? src.getX(i) : i);
    vo += pos.count;
    io += count;
  }

  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.BufferAttribute(position, 3));
  geo.setAttribute('normal', new THREE.BufferAttribute(normal, 3));
  geo.setAttribute('color', new THREE.BufferAttribute(color, 3));
  geo.setAttribute('glow', new THREE.BufferAttribute(glow, 3));
  geo.setAttribute('surf', new THREE.BufferAttribute(surf, 2));
  geo.setAttribute('skinIndex', new THREE.BufferAttribute(skinIndex, 4));
  geo.setAttribute('skinWeight', new THREE.BufferAttribute(skinWeight, 4));
  geo.setIndex(new THREE.BufferAttribute(index, 1));
  return geo;
}
