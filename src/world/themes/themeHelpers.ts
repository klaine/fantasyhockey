import * as THREE from 'three';

export interface ThemeSurroundingsResult {
  group: THREE.Group;
  chimneyTops: THREE.Vector3[];
  brazierPositions: THREE.Vector3[];
  steamSources: THREE.Vector3[];
  update: (elapsed: number) => void;
}

/** Shared perimeter coordinates matching the safe clear zones around the 60m x 28m rink. */
export const PERIMETER_BUILDING_SLOTS: {
  x: number;
  z: number;
  rotY: number;
  scale: number;
  isGrand?: boolean;
}[] = [
  { x: 19.5, z: -24.5, rotY: -0.22, scale: 1.24, isGrand: true },
  { x: -4.5, z: -25.8, rotY: 0.06, scale: 1.0 },
  { x: -22.5, z: -24.0, rotY: 0.34, scale: 0.96 },
  { x: -39.5, z: -4.0, rotY: 1.48, scale: 1.06 },
  { x: -36.5, z: 13.5, rotY: 2.05, scale: 0.92 },
  { x: -20.0, z: 24.5, rotY: 2.82, scale: 0.94 },
  { x: -1.5, z: 25.5, rotY: 3.12, scale: 0.98 },
  { x: 38.5, z: -12.0, rotY: -1.18, scale: 0.96 },
  { x: 40.5, z: 3.5, rotY: -1.62, scale: 1.0 },
];

export const PERIMETER_LAMP_COORDS: [number, number][] = [
  [-33.2, -5.8], // 0: West-North
  [-33.2, 5.8], // 1: West-South
  [33.2, -5.8], // 2: East-North
  [33.2, 5.8], // 3: East-South
  [-22.0, 18.2], // 4: South-West
  [-7.5, 18.8], // 5: South-Center-W
  [7.5, 18.8], // 6: South-Center-E
  [22.0, 18.2], // 7: South-East
  [23.0, -18.2], // 8: North-East
  [10.5, -18.8], // 9: North-Center-E
  [-10.5, -18.8], // 10: North-Center-W
  [-23.5, -18.2], // 11: North-West
];

export const PERIMETER_BRAZIER_COORDS: [number, number][] = [
  [31.0, 17.5],
  [-30.5, 17.2],
  [29.5, -18.2],
];

export const PERIMETER_STALL_COORDS: [number, number, number][] = [
  [32.5, 15.8, -2.25],
  [-31.5, 15.0, 2.18],
];

export const PERIMETER_BENCH_COORDS: [number, number, number][] = [
  [-15.5, 17.6, Math.PI],
  [15.5, 17.6, Math.PI],
  [-32.4, -1.2, Math.PI / 2],
  [32.4, 0.6, -Math.PI / 2],
  [-27.8, -15.6, 0.58],
  [27.4, -16.0, -0.55],
];

export const PERIMETER_LANDMARK_POS = { x: -34.0, z: -17.5 };

export const PERIMETER_PROP_COORDS: [number, number, number][] = [
  [28.2, 18.8, -2.4],
  [-29.2, -16.8, 0.7],
];

export function createStripedTexture(
  colorA: string,
  colorB: string,
  colorC?: string,
  snowTop = true,
  stripes = 8
): THREE.CanvasTexture {
  const canvas = document.createElement('canvas');
  canvas.width = 256;
  canvas.height = 128;
  const ctx = canvas.getContext('2d')!;
  const sw = canvas.width / stripes;
  for (let i = 0; i < stripes; i++) {
    if (colorC) {
      ctx.fillStyle = i % 3 === 0 ? colorA : i % 3 === 1 ? colorB : colorC;
    } else {
      ctx.fillStyle = i % 2 === 0 ? colorA : colorB;
    }
    ctx.fillRect(i * sw, 0, sw + 0.5, canvas.height);
  }
  if (snowTop) {
    const g = ctx.createLinearGradient(0, 0, 0, 44);
    g.addColorStop(0, 'rgba(220,235,250,0.68)');
    g.addColorStop(1, 'rgba(220,235,250,0)');
    ctx.fillStyle = g;
    ctx.fillRect(0, 0, canvas.width, 44);
  }
  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.needsUpdate = true;
  return tex;
}

export function createGeometricBandTexture(
  bg: string,
  band1: string,
  band2: string,
  accent: string
): THREE.CanvasTexture {
  const canvas = document.createElement('canvas');
  canvas.width = 256;
  canvas.height = 256;
  const ctx = canvas.getContext('2d')!;
  ctx.fillStyle = bg;
  ctx.fillRect(0, 0, 256, 256);

  // Subtle vertical woven hide/wool shading
  for (let x = 0; x < 256; x += 6) {
    ctx.fillStyle = x % 12 === 0 ? 'rgba(255,255,255,0.03)' : 'rgba(0,0,0,0.04)';
    ctx.fillRect(x, 0, 3, 256);
  }

  // Horizontal Sámi geometric bands along lower-mid skirt
  ctx.fillStyle = band1;
  ctx.fillRect(0, 146, 256, 28);
  ctx.fillStyle = band2;
  ctx.fillRect(0, 174, 256, 16);
  ctx.fillStyle = accent;
  ctx.fillRect(0, 190, 256, 8);
  ctx.fillStyle = band1;
  ctx.fillRect(0, 212, 256, 18);

  // Diamond motifs
  ctx.fillStyle = accent;
  for (let i = 0; i < 8; i++) {
    const cx = i * 32 + 16;
    const cy = 160;
    ctx.beginPath();
    ctx.moveTo(cx, cy - 9);
    ctx.lineTo(cx + 9, cy);
    ctx.lineTo(cx, cy + 9);
    ctx.lineTo(cx - 9, cy);
    ctx.closePath();
    ctx.fill();
  }

  // Upper trim near smoke hole
  ctx.fillStyle = band2;
  ctx.fillRect(0, 28, 256, 10);
  ctx.fillStyle = accent;
  ctx.fillRect(0, 38, 256, 6);

  const tex = new THREE.CanvasTexture(canvas);
  tex.wrapS = THREE.RepeatWrapping;
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.needsUpdate = true;
  return tex;
}

export function createCatenaryStrandPairs(
  lampAnchors: THREE.Vector3[],
  buildingAnchors: THREE.Vector3[]
): [THREE.Vector3, THREE.Vector3][] {
  const pairs: [THREE.Vector3, THREE.Vector3][] = [
    [lampAnchors[0], lampAnchors[1]],
    [lampAnchors[1], lampAnchors[4]],
    [lampAnchors[4], lampAnchors[5]],
    [lampAnchors[5], lampAnchors[6]],
    [lampAnchors[6], lampAnchors[7]],
    [lampAnchors[7], lampAnchors[3]],
    [lampAnchors[3], lampAnchors[2]],
    [lampAnchors[2], lampAnchors[8]],
    [lampAnchors[8], lampAnchors[9]],
    [lampAnchors[9], lampAnchors[10]],
    [lampAnchors[10], lampAnchors[11]],
    [lampAnchors[11], lampAnchors[0]],
  ];

  if (buildingAnchors.length >= 9) {
    pairs.push(
      [buildingAnchors[0], lampAnchors[8]],
      [buildingAnchors[1], lampAnchors[10]],
      [buildingAnchors[2], lampAnchors[11]],
      [buildingAnchors[3], lampAnchors[0]],
      [buildingAnchors[4], lampAnchors[1]],
      [buildingAnchors[5], lampAnchors[4]],
      [buildingAnchors[6], lampAnchors[5]],
      [buildingAnchors[7], lampAnchors[2]],
      [buildingAnchors[8], lampAnchors[3]]
    );
  }

  return pairs;
}

export function addPennantCatenaries(
  group: THREE.Group,
  wirePairs: [THREE.Vector3, THREE.Vector3][],
  wireColor: string,
  pennantPalette: string[],
  orbColors: string[],
  sagFactor = 0.1,
  pennantScale = 1.0,
  orbSize = 0.068
): { animatedMeshes: THREE.Object3D[] } {
  const wireMat = new THREE.MeshStandardMaterial({ color: wireColor, roughness: 0.9 });
  const pennantMats: THREE.Matrix4[] = [];
  const pennantColorIdx: number[] = [];
  const orbPts: THREE.Vector3[] = [];
  const dummy = new THREE.Object3D();

  for (const [pA, pB] of wirePairs) {
    const dist = pA.distanceTo(pB);
    const sag = Math.min(1.6, dist * sagFactor);
    const mid = pA.clone().lerp(pB, 0.5);
    mid.y -= sag;

    const curve = new THREE.CatmullRomCurve3([pA, mid, pB]);
    const wireGeo = new THREE.TubeGeometry(curve, 12, 0.02, 5, false);
    group.add(new THREE.Mesh(wireGeo, wireMat));

    const flagCount = Math.max(4, Math.floor(dist / 1.35));
    for (let i = 1; i < flagCount; i++) {
      const t = i / flagCount;
      const pt = curve.getPointAt(t);
      const tan = curve.getTangentAt(t);
      dummy.position.set(pt.x, pt.y - 0.18 * pennantScale, pt.z);
      dummy.rotation.set(0.06 * ((i % 2) * 2 - 1), Math.atan2(tan.x, tan.z) + Math.PI / 2, 0);
      dummy.scale.setScalar(pennantScale);
      dummy.updateMatrix();
      pennantMats.push(dummy.matrix.clone());
      pennantColorIdx.push((i + Math.round(pA.x)) % pennantPalette.length);
    }

    const orbCount = Math.max(4, Math.floor(dist / 1.6));
    for (let i = 1; i < orbCount; i++) {
      const pt = curve.getPointAt(i / orbCount);
      pt.y -= 0.05;
      orbPts.push(pt);
    }
  }

  // Triangular pennant geometry hanging downward
  const flagGeo = new THREE.BufferGeometry();
  flagGeo.setAttribute(
    'position',
    new THREE.Float32BufferAttribute(
      [-0.22, 0.18, 0, 0.22, 0.18, 0, 0, -0.26, 0],
      3
    )
  );
  flagGeo.computeVertexNormals();
  const flagMat = new THREE.MeshStandardMaterial({
    color: '#ffffff',
    roughness: 0.78,
    side: THREE.DoubleSide,
  });

  const flagInst = new THREE.InstancedMesh(flagGeo, flagMat, pennantMats.length);
  const c = new THREE.Color();
  for (let i = 0; i < pennantMats.length; i++) {
    flagInst.setMatrixAt(i, pennantMats[i]);
    const idx = Math.abs(pennantColorIdx[i]) % pennantPalette.length;
    c.set(pennantPalette[idx]);
    flagInst.setColorAt(i, c);
  }
  flagInst.instanceMatrix.needsUpdate = true;
  if (flagInst.instanceColor) flagInst.instanceColor.needsUpdate = true;
  group.add(flagInst);

  // Glowing orbs / lanterns along the same strands
  const orbGeo = new THREE.SphereGeometry(orbSize, 7, 7);
  const orbMat = new THREE.MeshBasicMaterial({ color: '#ffffff' });
  const orbInst = new THREE.InstancedMesh(orbGeo, orbMat, orbPts.length);
  for (let i = 0; i < orbPts.length; i++) {
    dummy.position.copy(orbPts[i]);
    dummy.rotation.set(0, 0, 0);
    dummy.scale.setScalar(0.85 + (i % 3) * 0.16);
    dummy.updateMatrix();
    orbInst.setMatrixAt(i, dummy.matrix);
    c.set(orbColors[i % orbColors.length]).multiplyScalar(2.35);
    orbInst.setColorAt(i, c);
  }
  orbInst.instanceMatrix.needsUpdate = true;
  if (orbInst.instanceColor) orbInst.instanceColor.needsUpdate = true;
  group.add(orbInst);

  return { animatedMeshes: [flagInst] };
}
