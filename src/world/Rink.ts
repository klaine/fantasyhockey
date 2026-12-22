import * as THREE from 'three';
import { RINK_DIMENSIONS } from '../config/settings';
import type { MatchRinkShape } from '../config/modifiers';
import type { AssetFactory } from '../core/AssetFactory';
import { mergeStatic } from '../core/mergeStatic';
import { applyIceBaseShader, applyIceSurfaceShader, showInIce } from './IceSurface';
import { buildRinkContourPoints } from '../game/Physics';

function createRoundedRectShape(length: number, width: number, radius: number): THREE.Shape {
  const hw = length / 2;
  const hh = width / 2;
  const r = Math.min(radius, hw, hh);
  const s = new THREE.Shape();
  s.moveTo(-hw + r, -hh);
  s.lineTo(hw - r, -hh);
  s.absarc(hw - r, -hh + r, r, -Math.PI / 2, 0, false);
  s.lineTo(hw, hh - r);
  s.absarc(hw - r, hh - r, r, 0, Math.PI / 2, false);
  s.lineTo(-hw + r, hh);
  s.absarc(-hw + r, hh - r, r, Math.PI / 2, Math.PI, false);
  s.lineTo(-hw, -hh + r);
  s.absarc(-hw + r, -hh + r, r, Math.PI, Math.PI * 1.5, false);
  return s;
}

function buildExtrudedWallAlongPoints(
  points: THREE.Vector2[],
  yBottom: number,
  yTop: number,
  closed = true,
  flipSide = false
): THREE.BufferGeometry {
  const positions: number[] = [];
  const uvs: number[] = [];
  const indices: number[] = [];

  const count = points.length;
  let totalLen = 0;
  const cumLen = [0];
  for (let i = 1; i < count; i++) {
    totalLen += points[i].distanceTo(points[i - 1]);
    cumLen.push(totalLen);
  }
  if (closed) {
    totalLen += points[0].distanceTo(points[count - 1]);
  }

  const segCount = closed ? count : count - 1;
  for (let i = 0; i <= segCount; i++) {
    const pt = points[i % count];
    const u = i === segCount && closed ? 1 : cumLen[i] / Math.max(totalLen, 0.001);
    positions.push(pt.x, yBottom, pt.y);
    uvs.push(u, 0);
    positions.push(pt.x, yTop, pt.y);
    uvs.push(u, 1);
  }

  for (let i = 0; i < segCount; i++) {
    const a = i * 2;
    const b = i * 2 + 1;
    const c = (i + 1) * 2;
    const d = (i + 1) * 2 + 1;
    if (!flipSide) {
      indices.push(a, c, b, b, c, d);
    } else {
      indices.push(a, b, c, b, d, c);
    }
  }

  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
  geo.setAttribute('uv', new THREE.Float32BufferAttribute(uvs, 2));
  geo.setIndex(indices);
  geo.computeVertexNormals();
  return geo;
}

function createNetTexture(): THREE.CanvasTexture {
  const size = 128;
  const canvas = document.createElement('canvas');
  canvas.width = size;
  canvas.height = size;
  const ctx = canvas.getContext('2d')!;
  ctx.clearRect(0, 0, size, size);
  ctx.strokeStyle = 'rgba(235, 244, 255, 0.85)';
  ctx.lineWidth = 4;

  for (let i = -size; i <= size * 2; i += 22) {
    ctx.beginPath();
    ctx.moveTo(i, 0);
    ctx.lineTo(i + size, size);
    ctx.moveTo(i + size, 0);
    ctx.lineTo(i, size);
    ctx.stroke();
  }

  const tex = new THREE.CanvasTexture(canvas);
  tex.wrapS = THREE.RepeatWrapping;
  tex.wrapT = THREE.RepeatWrapping;
  tex.repeat.set(3.5, 2.2);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.needsUpdate = true;
  return tex;
}

export interface ScoreboardState {
  homeName: string;
  awayName: string;
  homeScore: number;
  awayScore: number;
  homeColor: string;
  awayColor: string;
  clockSec: number;
  period: number;
  bannerText?: string;
}

export interface RinkHandle {
  group: THREE.Group;
  updateScoreboard: (state: ScoreboardState) => void;
  triggerGoalLight: (netSide: 'west' | 'east', duration?: number) => void;
  setPropsVisible: (visible: boolean) => void;
  applyRinkShape: (shape: MatchRinkShape | null) => void;
  /** Fades the light towers between the broadcast camera and the ice so they never cover play. */
  setNearTowersFaded: (faded: boolean) => void;
  update: (delta: number) => void;
}

interface ScoreboardCanvasHandle {
  texture: THREE.CanvasTexture;
  draw: (state: ScoreboardState) => void;
}

function createDynamicScoreboard(): ScoreboardCanvasHandle {
  const canvas = document.createElement('canvas');
  canvas.width = 512;
  canvas.height = 256;
  const ctx = canvas.getContext('2d')!;
  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;

  const draw = (state: ScoreboardState) => {
    ctx.fillStyle = '#121928';
    ctx.fillRect(0, 0, 512, 256);

    ctx.strokeStyle = '#c8923e';
    ctx.lineWidth = 8;
    ctx.strokeRect(10, 10, 492, 236);

    ctx.fillStyle = state.bannerText ? '#ffd975' : '#f8e6bd';
    ctx.font = 'bold 24px Georgia, serif';
    ctx.textAlign = 'center';
    ctx.fillText(state.bannerText ?? 'KORVATUNTURI CLASH', 256, 46);

    ctx.fillStyle = '#090d16';
    ctx.fillRect(178, 62, 156, 58);
    ctx.strokeStyle = '#53739e';
    ctx.lineWidth = 3;
    ctx.strokeRect(178, 62, 156, 58);

    const mins = Math.floor(Math.max(0, state.clockSec) / 60);
    const secs = Math.floor(Math.max(0, state.clockSec) % 60);
    const clockStr = `${String(mins).padStart(2, '0')}:${String(secs).padStart(2, '0')}`;
    ctx.fillStyle = '#ffbe55';
    ctx.font = 'bold 38px monospace';
    ctx.fillText(clockStr, 256, 104);

    ctx.fillStyle = state.homeColor;
    ctx.font = 'bold 21px sans-serif';
    ctx.fillText(state.homeName.slice(0, 9), 102, 148);
    ctx.fillStyle = state.awayColor;
    ctx.fillText(state.awayName.slice(0, 9), 410, 148);

    ctx.fillStyle = '#090d16';
    ctx.fillRect(54, 160, 96, 68);
    ctx.fillRect(362, 160, 96, 68);
    ctx.strokeStyle = state.homeColor;
    ctx.lineWidth = 2;
    ctx.strokeRect(54, 160, 96, 68);
    ctx.strokeStyle = state.awayColor;
    ctx.strokeRect(362, 160, 96, 68);

    ctx.fillStyle = '#ffe082';
    ctx.font = 'bold 52px monospace';
    ctx.fillText(String(state.homeScore), 102, 212);
    ctx.fillText(String(state.awayScore), 410, 212);

    const periodLabels = ['1ST PERIOD', '2ND PERIOD', '3RD PERIOD'];
    ctx.fillStyle = '#9bb7db';
    ctx.font = 'bold 19px sans-serif';
    const periodText =
      state.period <= 3
        ? (periodLabels[state.period - 1] ?? 'FINAL')
        : state.period === 4
          ? 'OVERTIME'
          : `${state.period - 3}OT`;
    ctx.fillText(periodText, 256, 200);

    tex.needsUpdate = true;
  };

  draw({
    homeName: 'SANTA',
    awayName: 'TROLLS',
    homeScore: 0,
    awayScore: 0,
    homeColor: '#ff7a86',
    awayColor: '#a6f266',
    clockSec: 120,
    period: 1,
  });

  return { texture: tex, draw };
}

/**
 * Regulation IIHF / NHL Ice Hockey Goal:
 * 1.83 m (6 ft) mouth width × 1.22 m (4 ft) height × 1.12 m (44 in) depth
 */
function buildHockeyGoal(netTex: THREE.CanvasTexture): THREE.Group {
  const goal = new THREE.Group();
  const w = 1.83;
  const h = 1.22;
  const depth = 1.12;

  const pipeMat = new THREE.MeshStandardMaterial({
    color: '#c82430',
    roughness: 0.34,
    metalness: 0.45,
  });

  const postGeo = new THREE.CylinderGeometry(0.036, 0.036, h, 10);
  const leftPost = new THREE.Mesh(postGeo, pipeMat);
  leftPost.position.set(0, h / 2, -w / 2);
  leftPost.castShadow = true;

  const rightPost = new THREE.Mesh(postGeo, pipeMat);
  rightPost.position.set(0, h / 2, w / 2);
  rightPost.castShadow = true;

  const crossbarGeo = new THREE.CylinderGeometry(0.036, 0.036, w + 0.04, 10);
  crossbarGeo.rotateX(Math.PI / 2);
  const crossbar = new THREE.Mesh(crossbarGeo, pipeMat);
  crossbar.position.set(0, h, 0);
  crossbar.castShadow = true;

  const makeArchTube = (y: number, d: number, radius = 0.028) => {
    const curve = new THREE.CatmullRomCurve3([
      new THREE.Vector3(0, y, -w / 2),
      new THREE.Vector3(-d * 0.72, y, -w * 0.46),
      new THREE.Vector3(-d, y, 0),
      new THREE.Vector3(-d * 0.72, y, w * 0.46),
      new THREE.Vector3(0, y, w / 2),
    ]);
    return new THREE.Mesh(new THREE.TubeGeometry(curve, 20, radius, 8, false), pipeMat);
  };

  const baseSkirt = makeArchTube(0.04, depth, 0.032);
  const topFrame = makeArchTube(h - 0.06, depth * 0.62, 0.026);
  const centerSpine = new THREE.Mesh(
    new THREE.TubeGeometry(
      new THREE.CatmullRomCurve3([
        new THREE.Vector3(0, h, 0),
        new THREE.Vector3(-depth * 0.64, h - 0.06, 0),
        new THREE.Vector3(-depth, 0.04, 0),
      ]),
      12,
      0.022,
      8,
      false
    ),
    pipeMat
  );

  const netMat = new THREE.MeshStandardMaterial({
    map: netTex,
    alphaMap: netTex,
    color: '#eef6ff',
    transparent: true,
    opacity: 0.88,
    side: THREE.DoubleSide,
    roughness: 0.9,
    depthWrite: false,
  });

  // Build sloped net mesh following topFrame at the top and baseSkirt at the bottom
  const backNetPos: number[] = [];
  const backNetUv: number[] = [];
  const backNetIdx: number[] = [];
  const bottomPts: [number, number, number][] = [
    [0, 0.04, -w / 2],
    [-depth * 0.72, 0.04, -w * 0.46],
    [-depth, 0.04, 0],
    [-depth * 0.72, 0.04, w * 0.46],
    [0, 0.04, w / 2],
  ];
  const topD = depth * 0.62;
  const topPts: [number, number, number][] = [
    [0, h - 0.06, -w / 2],
    [-topD * 0.72, h - 0.06, -w * 0.46],
    [-topD, h - 0.06, 0],
    [-topD * 0.72, h - 0.06, w * 0.46],
    [0, h - 0.06, w / 2],
  ];
  for (let i = 0; i < bottomPts.length; i++) {
    const u = i / (bottomPts.length - 1);
    backNetPos.push(...bottomPts[i], ...topPts[i]);
    backNetUv.push(u * 2.5, 0, u * 2.5, 1.2);
    if (i < bottomPts.length - 1) {
      const b0 = i * 2;
      const t0 = b0 + 1;
      const b1 = b0 + 2;
      const t1 = b0 + 3;
      backNetIdx.push(b0, b1, t1, b0, t1, t0);
    }
  }
  const backNetGeo = new THREE.BufferGeometry();
  backNetGeo.setAttribute('position', new THREE.Float32BufferAttribute(backNetPos, 3));
  backNetGeo.setAttribute('uv', new THREE.Float32BufferAttribute(backNetUv, 2));
  backNetGeo.setIndex(backNetIdx);
  backNetGeo.computeVertexNormals();
  const backNet = new THREE.Mesh(backNetGeo, netMat);

  const roofNetGeo = new THREE.PlaneGeometry(topD * 1.02, w * 0.95);
  roofNetGeo.rotateX(-Math.PI / 2);
  const roofNet = new THREE.Mesh(roofNetGeo, netMat);
  roofNet.position.set(-topD * 0.5, h - 0.05, 0);

  goal.add(leftPost, rightPost, crossbar, baseSkirt, topFrame, centerSpine, backNet, roofNet);
  return goal;
}

function buildHockeyStick(): THREE.Group {
  const stick = new THREE.Group();
  const woodMat = new THREE.MeshStandardMaterial({ color: '#a8713e', roughness: 0.65 });
  const tapeMat = new THREE.MeshStandardMaterial({ color: '#1b2029', roughness: 0.85 });

  const shaft = new THREE.Mesh(new THREE.BoxGeometry(0.032, 1.52, 0.02), woodMat);
  shaft.position.y = 0.76;

  const grip = new THREE.Mesh(new THREE.BoxGeometry(0.036, 0.16, 0.024), tapeMat);
  grip.position.y = 1.44;

  const blade = new THREE.Mesh(new THREE.BoxGeometry(0.28, 0.065, 0.016), tapeMat);
  blade.position.set(0.12, 0.035, 0.012);
  blade.rotation.z = -0.14;
  blade.rotation.y = 0.12;

  stick.add(shaft, grip, blade);
  return stick;
}

function createVolumetricBeamMaterial(): THREE.ShaderMaterial {
  return new THREE.ShaderMaterial({
    transparent: true,
    depthWrite: false,
    blending: THREE.AdditiveBlending,
    side: THREE.FrontSide,
    vertexShader: /* glsl */ `
      varying vec2 vUv;
      varying vec3 vNormalView;
      varying vec3 vViewDir;

      void main() {
        vUv = uv;
        vec4 mvPos = modelViewMatrix * vec4(position, 1.0);
        vNormalView = normalize(normalMatrix * normal);
        vViewDir = normalize(-mvPos.xyz);
        gl_Position = projectionMatrix * mvPos;
      }
    `,
    fragmentShader: /* glsl */ `
      varying vec2 vUv;
      varying vec3 vNormalView;
      varying vec3 vViewDir;

      void main() {
        // Soft edge falloff so volumetric light cone never shows hard geometric cone sides
        float fresnel = pow(max(abs(dot(vNormalView, vViewDir)), 0.0001), 1.9);
        // Strongest near the lamp lens (vUv.y = 1), smoothly dissolving down onto the ice (vUv.y = 0)
        float lengthFade = smoothstep(0.0, 0.85, vUv.y) * smoothstep(1.0, 0.9, vUv.y);
        float alpha = fresnel * lengthFade * 0.11;
        gl_FragColor = vec4(1.0, 0.82, 0.52, alpha);
      }
    `,
  });
}

interface SharedTowerAssets {
  poleMat: THREE.MeshStandardMaterial;
  ironMat: THREE.MeshStandardMaterial;
  bulbMat: THREE.MeshStandardMaterial;
  snowMat: THREE.MeshStandardMaterial;
  stoneMat: THREE.MeshStandardMaterial;
  haloMat: THREE.SpriteMaterial;
  plinthGeo: THREE.CylinderGeometry;
  collarGeo: THREE.CylinderGeometry;
  poleGeo: THREE.CylinderGeometry;
  strutGeo: THREE.CylinderGeometry;
  crossArmGeo: THREE.BoxGeometry;
  armSnowGeo: THREE.BoxGeometry;
  hoodGeo: THREE.BoxGeometry;
  lensGeo: THREE.PlaneGeometry;
  beamGeo: THREE.ConeGeometry;
}

function buildFloodlightTower(
  shared: SharedTowerAssets,
  beamMat: THREE.ShaderMaterial
): THREE.Group {
  const tower = new THREE.Group();
  const poleH = 9.6;

  const plinth = new THREE.Mesh(shared.plinthGeo, shared.stoneMat);
  plinth.position.y = 0.325;
  plinth.castShadow = true;
  plinth.receiveShadow = true;
  tower.add(plinth);

  const collar = new THREE.Mesh(shared.collarGeo, shared.ironMat);
  collar.position.y = 0.72;
  tower.add(collar);

  const pole = new THREE.Mesh(shared.poleGeo, shared.poleMat);
  pole.position.y = poleH / 2 + 0.35;
  pole.castShadow = true;
  tower.add(pole);

  for (const dx of [-0.62, 0.62]) {
    const strut = new THREE.Mesh(shared.strutGeo, shared.ironMat);
    strut.position.set(dx * 0.55, poleH - 0.48, 0.1);
    strut.rotation.z = dx > 0 ? -0.62 : 0.62;
    tower.add(strut);
  }

  const crossArm = new THREE.Mesh(shared.crossArmGeo, shared.ironMat);
  crossArm.position.set(0, poleH - 0.1, 0.14);
  crossArm.castShadow = true;
  tower.add(crossArm);

  const armSnow = new THREE.Mesh(shared.armSnowGeo, shared.snowMat);
  armSnow.position.set(0, poleH + 0.03, 0.14);
  tower.add(armSnow);

  for (const dx of [-0.64, 0.64]) {
    const housing = new THREE.Group();
    housing.position.set(dx, poleH - 0.22, 0.38);
    housing.rotation.x = 0.54;

    const hood = new THREE.Mesh(shared.hoodGeo, shared.ironMat);
    const lens = new THREE.Mesh(shared.lensGeo, shared.bulbMat);
    lens.position.z = 0.215;

    const halo = new THREE.Sprite(shared.haloMat);
    halo.position.set(0, -0.04, 0.4);
    halo.scale.set(3.0, 3.0, 1);

    housing.add(hood, lens, halo);
    tower.add(housing);
  }

  const beamMesh = new THREE.Mesh(shared.beamGeo, beamMat);
  beamMesh.position.set(0, poleH - 0.25, 0.42);
  beamMesh.rotation.x = 0.54;
  tower.add(beamMesh);

  return tower;
}

export function createHockeyRink(assets: AssetFactory): RinkHandle {
  const group = new THREE.Group();
  const { length, width, cornerRadius, goalLineOffset, boardHeight, glassHeight, iceY } =
    RINK_DIMENSIONS;
  const hw = length / 2;
  const hh = width / 2;

  // 1–5. Dynamic Rink Surface, Dasher Boards, Garland & End Glass (rebuilt cleanly when shape modifiers change)
  const boardThickness = 0.26;
  const surfaceGroup = new THREE.Group();
  group.add(surfaceGroup);

  const baseIceMat = new THREE.MeshStandardMaterial({
    map: assets.textures.rinkLinesColor,
    color: '#e4e8ec',
    roughness: 0.62,
    metalness: 0.02,
    envMapIntensity: 0.42,
  });
  const topIceMat = new THREE.MeshPhysicalMaterial({
    color: '#d8f0ff',
    roughness: 0.9,
    roughnessMap: assets.textures.iceScratchRoughness,
    normalMap: assets.textures.iceScratchNormal,
    normalScale: new THREE.Vector2(0.45, 0.45),
    metalness: 0.02,
    clearcoat: 0.34,
    clearcoatRoughness: 0.34,
    reflectivity: 0.42,
    envMapIntensity: 0.42,
    transparent: true,
    opacity: 0.15,
    depthWrite: false,
  });
  applyIceBaseShader(baseIceMat);
  applyIceSurfaceShader(topIceMat);
  const innerBoardMat = new THREE.MeshStandardMaterial({
    map: assets.textures.boardWoodColor,
    normalMap: assets.textures.boardWoodNormal,
    normalScale: new THREE.Vector2(0.85, 0.85),
    roughness: 0.42,
    metalness: 0.06,
  });
  const outerBoardMat = new THREE.MeshStandardMaterial({
    map: assets.textures.timberColor,
    normalMap: assets.textures.timberNormal,
    normalScale: new THREE.Vector2(1.1, 1.1),
    roughnessMap: assets.textures.timberRoughness,
    color: '#885d3c',
    roughness: 0.85,
  });
  const capMat = new THREE.MeshStandardMaterial({
    color: '#9c2832',
    roughness: 0.5,
  });
  const garlandMat = new THREE.MeshStandardMaterial({
    color: '#1b472b',
    roughness: 0.92,
  });
  const bulbCount = 176;
  const bulbGeo = new THREE.SphereGeometry(0.048, 6, 6);
  const bulbMat = new THREE.MeshBasicMaterial({
    color: new THREE.Color('#ffcf78').multiplyScalar(2.3),
  });
  const glassMat = new THREE.MeshPhysicalMaterial({
    color: '#cbe8ff',
    roughness: 0.12,
    metalness: 0.05,
    clearcoat: 0.9,
    clearcoatRoughness: 0.08,
    reflectivity: 0.9,
    envMapIntensity: 1.0,
    transparent: true,
    opacity: 0.28,
    side: THREE.DoubleSide,
    depthWrite: false,
  });
  const stanchionMat = new THREE.MeshStandardMaterial({
    color: '#2e3a4c',
    roughness: 0.42,
    metalness: 0.72,
  });
  const stanchionGeo = new THREE.BoxGeometry(0.065, glassHeight + 0.08, 0.065);

  const sharedMats = new Set<THREE.Material>([
    baseIceMat,
    topIceMat,
    innerBoardMat,
    outerBoardMat,
    capMat,
    garlandMat,
    bulbMat,
    glassMat,
    stanchionMat,
  ]);
  const sharedGeos = new Set<THREE.BufferGeometry>([bulbGeo, stanchionGeo]);

  let currentShapeKey = '';

  const disposeSurfaceGroup = () => {
    surfaceGroup.traverse((obj) => {
      if ((obj as THREE.Mesh).isMesh) {
        const mesh = obj as THREE.Mesh;
        if (mesh.geometry && !sharedGeos.has(mesh.geometry)) {
          mesh.geometry.dispose();
        }
        const m = mesh.material;
        if (m && !Array.isArray(m) && !sharedMats.has(m)) {
          m.dispose();
        }
      }
    });
    surfaceGroup.clear();
  };

  const makeShapeFromContour = (pts: THREE.Vector2[]): THREE.Shape => {
    const s = new THREE.Shape();
    for (let i = 0; i < pts.length; i++) {
      // ShapeGeometry rotated -PI/2 around X maps (x, y) -> (x, 0, -y), so pass (x, -z)
      if (i === 0) s.moveTo(pts[i].x, -pts[i].y);
      else s.lineTo(pts[i].x, -pts[i].y);
    }
    s.closePath();
    return s;
  };

  const buildHalfTrimAccent = (
    innerPts: THREE.Vector2[],
    signX: -1 | 1,
    colorHex: string,
    kind: string
  ) => {
    const isBouncy = kind === 'pinball_corners' || kind === 'toy_track_oval';
    const trimMat = new THREE.MeshStandardMaterial({
      color: colorHex,
      emissive: colorHex,
      emissiveIntensity: kind === 'aurora_pinch' ? 0.65 : isBouncy ? 0.42 : 0.28,
      roughness: kind === 'cave_alcoves' ? 0.85 : 0.3,
      metalness: kind === 'pinball_corners' ? 0.72 : 0.18,
    });
    // Build a continuous bumper/trim rail hugging every contiguous segment belonging to this half
    const segs: THREE.Vector2[][] = [];
    let current: THREE.Vector2[] = [];
    const n = innerPts.length;
    for (let i = 0; i <= n; i++) {
      const p = innerPts[i % n];
      const insideHalf = signX < 0 ? p.x <= 0.4 : p.x >= -0.4;
      if (insideHalf) {
        current.push(p);
      } else if (current.length > 1) {
        segs.push(current);
        current = [];
      } else {
        current = [];
      }
    }
    if (current.length > 1) segs.push(current);

    for (const seg of segs) {
      const railGeo = buildExtrudedWallAlongPoints(
        seg,
        boardHeight - 0.14,
        boardHeight + 0.11,
        false,
        true
      );
      const railMesh = new THREE.Mesh(railGeo, trimMat);
      surfaceGroup.add(railMesh);
      // Add subtle lower glow band right above ice for clear rebound readability
      const lowGeo = buildExtrudedWallAlongPoints(
        seg,
        iceY + 0.04,
        iceY + 0.2,
        false,
        true
      );
      const lowMesh = new THREE.Mesh(lowGeo, trimMat);
      surfaceGroup.add(lowMesh);
    }
  };

  const rebuildRinkSurface = (shape: MatchRinkShape | null) => {
    const key =
      shape && !shape.isStandard ? `${shape.home.kind}_${shape.away.kind}` : 'standard_standard';
    if (key === currentShapeKey) return;
    currentShapeKey = key;
    disposeSurfaceGroup();

    const useCustom = shape && !shape.isStandard;
    const innerPoints = useCustom
      ? buildRinkContourPoints(shape, 0)
      : createRoundedRectShape(length, width, cornerRadius).getSpacedPoints(140);
    const outerPoints = useCustom
      ? buildRinkContourPoints(shape, boardThickness)
      : createRoundedRectShape(
          length + boardThickness * 2,
          width + boardThickness * 2,
          cornerRadius + boardThickness
        ).getSpacedPoints(140);

    // 1. Base ice & top clearcoat ice with world-anchored UVs so painted lines never distort
    const iceShape = useCustom
      ? makeShapeFromContour(innerPoints)
      : createRoundedRectShape(length, width, cornerRadius);
    const baseIceGeo = new THREE.ShapeGeometry(iceShape, useCustom ? 1 : 28);
    baseIceGeo.rotateX(-Math.PI / 2);

    const posAttr = baseIceGeo.attributes.position;
    const uvAttr = baseIceGeo.attributes.uv;
    for (let i = 0; i < posAttr.count; i++) {
      const x = posAttr.getX(i);
      const z = posAttr.getZ(i);
      uvAttr.setXY(i, (x + hw) / length, 1 - (z + hh) / width);
    }
    const baseIceMesh = new THREE.Mesh(baseIceGeo, baseIceMat);
    baseIceMesh.position.y = iceY - 0.04;
    baseIceMesh.receiveShadow = true;
    surfaceGroup.add(baseIceMesh);

    const topIceGeo = baseIceGeo.clone();
    const topIceMesh = new THREE.Mesh(topIceGeo, topIceMat);
    topIceMesh.position.y = iceY;
    topIceMesh.receiveShadow = true;
    surfaceGroup.add(topIceMesh);

    // 2. Inner & outer dasher walls
    const innerWallGeo = buildExtrudedWallAlongPoints(innerPoints, 0.02, boardHeight, true, true);
    const innerWallMesh = new THREE.Mesh(innerWallGeo, innerBoardMat);
    innerWallMesh.castShadow = true;
    innerWallMesh.receiveShadow = true;
    showInIce(innerWallMesh);
    surfaceGroup.add(innerWallMesh);

    const outerWallGeo = buildExtrudedWallAlongPoints(outerPoints, 0.0, boardHeight, true, false);
    const outerWallMesh = new THREE.Mesh(outerWallGeo, outerBoardMat);
    outerWallMesh.castShadow = true;
    outerWallMesh.receiveShadow = true;
    surfaceGroup.add(outerWallMesh);

    // 3. Dasher cap rail
    const capOuterPts = useCustom
      ? buildRinkContourPoints(shape, boardThickness * 1.15)
      : null;
    const capInnerPts = useCustom
      ? buildRinkContourPoints(shape, -0.04)
      : null;
    const capShape = capOuterPts
      ? makeShapeFromContour(capOuterPts)
      : createRoundedRectShape(
          length + boardThickness * 2.15,
          width + boardThickness * 2.15,
          cornerRadius + boardThickness * 1.1
        );
    const capHole = capInnerPts
      ? makeShapeFromContour(capInnerPts)
      : createRoundedRectShape(length - 0.04, width - 0.04, cornerRadius - 0.04);
    capShape.holes.push(capHole);
    const capGeo = new THREE.ExtrudeGeometry(capShape, {
      depth: 0.08,
      bevelEnabled: false,
      curveSegments: useCustom ? 1 : 28,
    });
    capGeo.rotateX(-Math.PI / 2);
    const capMesh = new THREE.Mesh(capGeo, capMat);
    capMesh.position.y = boardHeight;
    capMesh.castShadow = true;
    capMesh.receiveShadow = true;
    showInIce(capMesh);
    surfaceGroup.add(capMesh);

    // Accent trim on any modified half boards
    if (useCustom && shape) {
      if (shape.home.kind !== 'standard') {
        buildHalfTrimAccent(innerPoints, -1, shape.home.trimColor, shape.home.kind);
      }
      if (shape.away.kind !== 'standard') {
        buildHalfTrimAccent(innerPoints, 1, shape.away.trimColor, shape.away.kind);
      }
    }

    // 4. Festive pine garland & fairy lights following the exact outer contour
    const garlandPoints3D = outerPoints.map((p, i) => {
      const sag = Math.abs(Math.sin(i * 0.42)) * 0.14;
      const prev = outerPoints[(i - 1 + outerPoints.length) % outerPoints.length];
      const next = outerPoints[(i + 1) % outerPoints.length];
      const tx = next.x - prev.x;
      const tz = next.y - prev.y;
      const tLen = Math.hypot(tx, tz) || 1;
      // Outward offset (~0.12m) along CCW contour normal
      const nx = -tz / tLen;
      const nz = tx / tLen;
      const sign = nx * p.x + nz * p.y >= 0 ? 1 : -1;
      return new THREE.Vector3(
        p.x + nx * sign * 0.12,
        boardHeight - 0.16 - sag,
        p.y + nz * sign * 0.12
      );
    });
    const garlandCurve = new THREE.CatmullRomCurve3(garlandPoints3D, true);
    const garlandGeo = new THREE.TubeGeometry(garlandCurve, 220, 0.085, 7, true);
    const garlandMesh = new THREE.Mesh(garlandGeo, garlandMat);
    garlandMesh.castShadow = true;
    surfaceGroup.add(garlandMesh);

    const bulbInst = new THREE.InstancedMesh(bulbGeo, bulbMat, bulbCount);
    const dummy = new THREE.Object3D();
    for (let i = 0; i < bulbCount; i++) {
      const pt = garlandCurve.getPointAt(i / bulbCount);
      const outDir = new THREE.Vector3(pt.x, 0, pt.z).normalize();
      dummy.position.copy(pt).addScaledVector(outDir, 0.08);
      dummy.scale.setScalar(0.85 + (i % 3) * 0.14);
      dummy.updateMatrix();
      bulbInst.setMatrixAt(i, dummy.matrix);
    }
    bulbInst.instanceMatrix.needsUpdate = true;
    surfaceGroup.add(bulbInst);

    // 5. End-zone protective glass & stanchions wrapping cleanly around both ends
    const buildEndGlass = (sign: 1 | -1) => {
      const endPts: THREE.Vector2[] = [];
      const halfSpec = useCustom && shape ? (sign < 0 ? shape.home : shape.away) : null;

      if (halfSpec && halfSpec.chamferSize > 0) {
        const c = halfSpec.chamferSize + 0.04;
        const ox = hw + 0.1;
        const oz = hh + 0.1;
        endPts.push(
          new THREE.Vector2(sign * (ox - c), oz),
          new THREE.Vector2(sign * ox, oz - c),
          new THREE.Vector2(sign * ox, -oz + c),
          new THREE.Vector2(sign * (ox - c), -oz)
        );
      } else {
        const rBase = halfSpec ? halfSpec.cornerRadius : cornerRadius;
        const r = rBase + 0.1;
        const straightHalfZ = Math.max(0.2, hh - rBase);
        const cornerCenterX = sign * (hw - rBase);

        const cornerSteps = 14;
        for (let i = 0; i <= cornerSteps; i++) {
          const a = (i / cornerSteps) * (Math.PI / 2);
          endPts.push(
            new THREE.Vector2(cornerCenterX + sign * Math.sin(a) * r, straightHalfZ + Math.cos(a) * r)
          );
        }
        const endSteps = 8;
        for (let i = 1; i < endSteps; i++) {
          const t = i / endSteps;
          endPts.push(
            new THREE.Vector2(sign * (hw + 0.1), THREE.MathUtils.lerp(straightHalfZ, -straightHalfZ, t))
          );
        }
        for (let i = 0; i <= cornerSteps; i++) {
          const a = (i / cornerSteps) * (Math.PI / 2);
          endPts.push(
            new THREE.Vector2(cornerCenterX + sign * Math.cos(a) * r, -straightHalfZ - Math.sin(a) * r)
          );
        }
      }

      const glassGeo = buildExtrudedWallAlongPoints(
        endPts,
        boardHeight + 0.06,
        boardHeight + 0.06 + glassHeight,
        false,
        sign > 0
      );
      const glassMesh = new THREE.Mesh(glassGeo, glassMat);
      surfaceGroup.add(glassMesh);

      const stanchionMatrices: THREE.Matrix4[] = [];
      const sDummy = new THREE.Object3D();
      const step = endPts.length <= 6 ? 1 : 3;
      const lookX = sign * (hw - 8.5);
      for (let i = 0; i < endPts.length; i += step) {
        const pt = endPts[i];
        sDummy.position.set(pt.x, boardHeight + 0.06 + glassHeight / 2, pt.y);
        sDummy.lookAt(lookX, sDummy.position.y, 0);
        sDummy.updateMatrix();
        stanchionMatrices.push(sDummy.matrix.clone());
      }
      const stanchionInst = new THREE.InstancedMesh(
        stanchionGeo,
        stanchionMat,
        stanchionMatrices.length
      );
      for (let i = 0; i < stanchionMatrices.length; i++) {
        stanchionInst.setMatrixAt(i, stanchionMatrices[i]);
      }
      stanchionInst.instanceMatrix.needsUpdate = true;
      surfaceGroup.add(stanchionInst);
    };

    buildEndGlass(1);
    buildEndGlass(-1);
  };

  rebuildRinkSurface(null);

  // 6. Two Regulation Hockey Goals seated EXACTLY on the 4.0m goal lines (x = ±26.0m)
  const netTex = createNetTexture();
  const goalLineX = hw - goalLineOffset;

  const westGoal = buildHockeyGoal(netTex);
  westGoal.position.set(-goalLineX, iceY, 0);
  mergeStatic(westGoal);
  showInIce(westGoal);
  group.add(westGoal);

  const eastGoal = buildHockeyGoal(netTex);
  eastGoal.position.set(goalLineX, iceY, 0);
  eastGoal.rotation.y = Math.PI;
  mergeStatic(eastGoal);
  showInIce(eastGoal);
  group.add(eastGoal);

  // 6b. Red Rotating Goal Lamps mounted behind both nets
  const buildGoalLamp = (xPos: number) => {
    const lampGroup = new THREE.Group();
    lampGroup.position.set(xPos, boardHeight + 0.32, 0);
    const stand = new THREE.Mesh(
      new THREE.CylinderGeometry(0.05, 0.07, 0.42, 8),
      stanchionMat
    );
    stand.position.y = -0.15;
    const domeMat = new THREE.MeshStandardMaterial({
      color: '#6b1015',
      emissive: '#ff1a24',
      emissiveIntensity: 0.15,
      roughness: 0.2,
    });
    const dome = new THREE.Mesh(new THREE.CylinderGeometry(0.14, 0.16, 0.24, 12), domeMat);
    dome.position.y = 0.12;
    lampGroup.add(stand, dome);
    group.add(lampGroup);
    return { domeMat, timer: 0 };
  };
  // Only one lamp flashes at a time, so both share a light that moves to the net that was scored on
  const lampGlow = new THREE.PointLight('#ff2233', 0, 16, 1.5);
  group.add(lampGlow);
  const westLamp = buildGoalLamp(-hw - 0.16);
  const eastLamp = buildGoalLamp(hw + 0.16);

  // 7. Six Stadium-Spaced Timber Floodlight Towers along the North & South Rink Sides (shared assets!)
  const beamMat = createVolumetricBeamMaterial();
  const beamLen = 11.5;
  const sharedBeamGeo = new THREE.ConeGeometry(4.4, beamLen, 20, 1, true);
  sharedBeamGeo.translate(0, -beamLen / 2, 0);
  sharedBeamGeo.rotateX(-Math.PI / 2);
  const sharedTower: SharedTowerAssets = {
    poleMat: new THREE.MeshStandardMaterial({
      map: assets.textures.timberColor,
      normalMap: assets.textures.timberNormal,
      normalScale: new THREE.Vector2(1.0, 1.0),
      roughnessMap: assets.textures.timberRoughness,
      color: '#6b4930',
      roughness: 0.86,
    }),
    ironMat: new THREE.MeshStandardMaterial({ color: '#202834', roughness: 0.36, metalness: 0.85 }),
    bulbMat: new THREE.MeshStandardMaterial({
      color: '#fff5d6',
      emissive: '#ffbf63',
      emissiveIntensity: 3.1,
      roughness: 0.15,
    }),
    snowMat: new THREE.MeshStandardMaterial({
      color: '#eaf3ff',
      map: assets.textures.snowColor,
      normalMap: assets.textures.snowNormal,
      roughness: 0.72,
    }),
    stoneMat: new THREE.MeshStandardMaterial({
      map: assets.textures.stoneColor,
      normalMap: assets.textures.stoneNormal,
      roughness: 0.9,
    }),
    haloMat: new THREE.SpriteMaterial({
      map: assets.textures.softGlowSprite,
      color: '#ffd285',
      transparent: true,
      opacity: 0.65,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
    }),
    plinthGeo: new THREE.CylinderGeometry(0.36, 0.48, 0.65, 8),
    collarGeo: new THREE.CylinderGeometry(0.28, 0.32, 0.25, 10),
    poleGeo: new THREE.CylinderGeometry(0.14, 0.23, 9.6, 10),
    strutGeo: new THREE.CylinderGeometry(0.025, 0.025, 1.05, 6),
    crossArmGeo: new THREE.BoxGeometry(2.1, 0.2, 0.2),
    armSnowGeo: new THREE.BoxGeometry(2.12, 0.08, 0.22),
    hoodGeo: new THREE.BoxGeometry(0.48, 0.26, 0.42),
    lensGeo: new THREE.PlaneGeometry(0.38, 0.32),
    beamGeo: sharedBeamGeo,
  };
  const towerConfigs: { pos: [number, number]; aimX: number }[] = [
    { pos: [-21.5, -15.4], aimX: -17.5 },
    { pos: [0.0, -15.8], aimX: 0.0 },
    { pos: [21.5, -15.4], aimX: 17.5 },
    { pos: [-21.5, 15.4], aimX: -17.5 },
    { pos: [0.0, 15.8], aimX: 0.0 },
    { pos: [21.5, 15.4], aimX: 17.5 },
  ];
  // South towers stand between the broadcast camera and the ice, so they get their own fadeable materials
  const fadeable = <M extends THREE.Material>(mat: M): M => {
    const clone = mat.clone() as M;
    clone.transparent = true;
    return clone;
  };
  const nearTower: SharedTowerAssets = {
    ...sharedTower,
    poleMat: fadeable(sharedTower.poleMat),
    ironMat: fadeable(sharedTower.ironMat),
    bulbMat: fadeable(sharedTower.bulbMat),
    snowMat: fadeable(sharedTower.snowMat),
    stoneMat: fadeable(sharedTower.stoneMat),
    haloMat: fadeable(sharedTower.haloMat),
  };
  const nearTowerMats: { mat: THREE.Material; base: number }[] = [
    nearTower.poleMat,
    nearTower.ironMat,
    nearTower.bulbMat,
    nearTower.snowMat,
    nearTower.stoneMat,
    nearTower.haloMat,
  ].map((mat) => ({ mat, base: mat.opacity }));
  let nearTowerFade = 1;
  let nearTowerFadeTarget = 1;
  for (const { pos: [tx, tz], aimX } of towerConfigs) {
    const tower = buildFloodlightTower(tz > 0 ? nearTower : sharedTower, beamMat);
    tower.position.set(tx, 0, tz);
    // Aim local +Z directly inward toward each tower's zone on the ice
    tower.lookAt(aimX, 0, 0);
    if (tz > 0) mergeStatic(tower, undefined, true);
    group.add(tower);
  }

  // 8. Regulation-Scale Covered Wooden Player Benches + Rustic Scoreboard along North Rinkside
  const timberMat = new THREE.MeshStandardMaterial({
    map: assets.textures.timberColor,
    normalMap: assets.textures.timberNormal,
    normalScale: new THREE.Vector2(1.0, 1.0),
    roughnessMap: assets.textures.timberRoughness,
    color: '#7a5234',
    roughness: 0.86,
  });
  const snowRoofMat = new THREE.MeshStandardMaterial({
    color: '#e8f3ff',
    map: assets.textures.snowColor,
    normalMap: assets.textures.snowNormal,
    normalScale: new THREE.Vector2(0.35, 0.35),
    roughness: 0.74,
  });

  // Two 9.0m covered player benches flanking center ice on the north side
  for (const sideX of [-8.8, 8.8]) {
    const benchGroup = new THREE.Group();
    benchGroup.position.set(sideX, 0, -hh - 1.35);

    const benchW = 9.0;
    const backWall = new THREE.Mesh(new THREE.BoxGeometry(benchW, 2.25, 0.18), timberMat);
    backWall.position.set(0, 1.12, -0.75);
    backWall.castShadow = true;
    backWall.receiveShadow = true;

    const seat = new THREE.Mesh(new THREE.BoxGeometry(benchW - 0.3, 0.12, 0.5), timberMat);
    seat.position.set(0, 0.48, -0.32);

    for (const px of [-benchW / 2 + 0.2, 0, benchW / 2 - 0.2]) {
      const p = new THREE.Mesh(new THREE.BoxGeometry(0.15, 2.4, 0.15), timberMat);
      p.position.set(px, 1.2, 0.55);
      p.castShadow = true;
      benchGroup.add(p);
    }

    const roof = new THREE.Mesh(new THREE.BoxGeometry(benchW + 0.5, 0.15, 1.85), timberMat);
    roof.position.set(0, 2.48, -0.08);
    roof.rotation.x = -0.18;
    roof.castShadow = true;

    const roofSnow = new THREE.Mesh(new THREE.BoxGeometry(benchW + 0.6, 0.24, 1.92), snowRoofMat);
    roofSnow.position.set(0, 2.65, -0.08);
    roofSnow.rotation.x = -0.18;

    benchGroup.add(backWall, seat, roof, roofSnow);
    group.add(benchGroup);
  }

  // Grand Rustic Fantasy Lapland Scoreboard centered between the two benches
  const sbGroup = new THREE.Group();
  sbGroup.position.set(0, 0, -hh - 1.7);
  for (const px of [-2.2, 2.2]) {
    const post = new THREE.Mesh(new THREE.CylinderGeometry(0.14, 0.18, 5.8, 8), timberMat);
    post.position.set(px, 2.9, 0);
    post.castShadow = true;
    sbGroup.add(post);
  }
  const sbFrame = new THREE.Mesh(new THREE.BoxGeometry(5.2, 2.6, 0.34), timberMat);
  sbFrame.position.set(0, 4.25, 0);
  sbFrame.castShadow = true;

  const scoreboard = createDynamicScoreboard();
  const sbFace = new THREE.Mesh(
    new THREE.PlaneGeometry(4.8, 2.25),
    new THREE.MeshStandardMaterial({
      map: scoreboard.texture,
      emissiveMap: scoreboard.texture,
      emissive: '#ffffff',
      emissiveIntensity: 0.95,
      roughness: 0.3,
    })
  );
  sbFace.position.set(0, 4.25, 0.18);

  const sbRoofL = new THREE.Mesh(new THREE.BoxGeometry(3.0, 0.16, 0.92), snowRoofMat);
  sbRoofL.position.set(-1.32, 5.9, 0);
  sbRoofL.rotation.z = 0.28;
  const sbRoofR = new THREE.Mesh(new THREE.BoxGeometry(3.0, 0.16, 0.92), snowRoofMat);
  sbRoofR.position.set(1.32, 5.9, 0);
  sbRoofR.rotation.z = -0.28;

  sbGroup.add(sbFrame, sbFace, sbRoofL, sbRoofR);
  group.add(sbGroup);

  // 8b. Compact Wooden "Naughty Box" (Penalty Box) tucked beside south-center boards
  const penaltyBox = new THREE.Group();
  penaltyBox.position.set(0, 0, hh + 0.95);
  const pbFloor = new THREE.Mesh(new THREE.BoxGeometry(4.2, 0.14, 1.35), timberMat);
  pbFloor.position.y = 0.07;
  const pbSeat = new THREE.Mesh(new THREE.BoxGeometry(3.8, 0.1, 0.45), timberMat);
  pbSeat.position.set(0, 0.46, 0.35);
  const pbBack = new THREE.Mesh(new THREE.BoxGeometry(4.2, 1.05, 0.14), timberMat);
  pbBack.position.set(0, 0.52, 0.68);
  penaltyBox.add(pbFloor, pbSeat, pbBack);
  group.add(penaltyBox);

  // 9. On-Ice Showcase Props (hidden during live matches)
  const propsGroup = new THREE.Group();
  const puckGeo = new THREE.CylinderGeometry(0.06, 0.06, 0.025, 12);
  const puckMat = new THREE.MeshStandardMaterial({ color: '#14171d', roughness: 0.45 });
  const puckCoords: [number, number][] = [
    [0.0, 0.0],
    [-20.0, 7.0],
    [-22.5, -1.2],
    [20.0, -7.0],
    [23.2, 0.9],
    [5.64, 7.0],
  ];
  for (const [px, pz] of puckCoords) {
    const puck = new THREE.Mesh(puckGeo, puckMat);
    puck.position.set(px, iceY + 0.015, pz);
    propsGroup.add(puck);
  }

  const stick1 = buildHockeyStick();
  stick1.position.set(-6.4, iceY, -hh + 0.28);
  stick1.rotation.set(-0.22, 0.4, 0.14);
  propsGroup.add(stick1);

  const stick2 = buildHockeyStick();
  stick2.position.set(-5.8, iceY, -hh + 0.32);
  stick2.rotation.set(-0.26, -0.35, -0.18);
  propsGroup.add(stick2);

  const stick3 = buildHockeyStick();
  stick3.position.set(11.4, iceY, hh - 0.3);
  stick3.rotation.set(0.24, 2.6, 0.12);
  propsGroup.add(stick3);
  group.add(propsGroup);

  // Benches, towers and scoreboard never move; the ice, boards and hideable props are rebuilt or toggled on their own
  for (const part of [surfaceGroup, propsGroup, westGoal, eastGoal]) part.userData.keepSeparate = true;
  mergeStatic(group);

  let lampPulse = 0;

  return {
    group,
    updateScoreboard(state: ScoreboardState) {
      scoreboard.draw(state);
    },
    triggerGoalLight(netSide: 'west' | 'east', duration = 3.5) {
      const side = netSide === 'west' ? -1 : 1;
      (side < 0 ? westLamp : eastLamp).timer = duration;
      lampGlow.position.set(side * (hw + 0.16), boardHeight + 0.62, 0);
    },
    setPropsVisible(visible: boolean) {
      propsGroup.visible = visible;
    },
    applyRinkShape(shape: MatchRinkShape | null) {
      rebuildRinkSurface(shape);
    },
    setNearTowersFaded(faded: boolean) {
      nearTowerFadeTarget = faded ? 0.1 : 1;
    },
    update(delta: number) {
      if (nearTowerFade !== nearTowerFadeTarget) {
        nearTowerFade = THREE.MathUtils.lerp(nearTowerFade, nearTowerFadeTarget, 1 - Math.exp(-delta * 5));
        if (Math.abs(nearTowerFade - nearTowerFadeTarget) < 0.005) nearTowerFade = nearTowerFadeTarget;
        for (const { mat, base } of nearTowerMats) mat.opacity = base * nearTowerFade;
      }
      lampPulse += delta * 15;
      lampGlow.intensity = 0;
      for (const lamp of [westLamp, eastLamp]) {
        if (lamp.timer > 0) {
          lamp.timer = Math.max(0, lamp.timer - delta);
          const flash = 0.55 + 0.45 * Math.sin(lampPulse);
          lamp.domeMat.emissiveIntensity = 0.8 + flash * 5.0;
          lampGlow.intensity = 14 + flash * 38;
        } else {
          lamp.domeMat.emissiveIntensity = 0.15;
        }
      }
    },
  };
}
