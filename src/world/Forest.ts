import * as THREE from 'three';
import type { AssetFactory } from '../core/AssetFactory';
import { getSquareNormalizedRadius, getTerrainHeight } from './Terrain';

function mulberry32(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a |= 0;
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

export interface ForestSystem {
  group: THREE.Group;
  update: (elapsed: number) => void;
}

function applyWindSway(mat: THREE.MeshStandardMaterial, timeUniform: { value: number }): void {
  mat.onBeforeCompile = (shader) => {
    shader.uniforms.uWindTime = timeUniform;
    shader.vertexShader = shader.vertexShader
      .replace(
        '#include <common>',
        `#include <common>
        uniform float uWindTime;`
      )
      .replace(
        '#include <begin_vertex>',
        `#include <begin_vertex>
        #ifdef USE_INSTANCING
          float windPhase = instanceMatrix[3].x * 0.21 + instanceMatrix[3].z * 0.17;
          float heightRatio = clamp((position.y - 1.1) / 6.5, 0.0, 1.0);
          float bend = heightRatio * heightRatio;
          transformed.x += sin(uWindTime * 1.15 + windPhase) * 0.22 * bend;
          transformed.z += cos(uWindTime * 0.85 + windPhase * 1.3) * 0.14 * bend;
        #endif`
      );
  };
}

export function createForest(assets: AssetFactory): ForestSystem {
  const group = new THREE.Group();
  const rand = mulberry32(2026);
  const windTimeUniform = { value: 0 };

  // Collect valid tree placements in concentric Lapland forest rings outside the expanded 60m square
  const trees: { x: number; y: number; z: number; scale: number; rotY: number; tiltX: number; tiltZ: number }[] = [];
  const targetCount = 420;
  let attempts = 0;

  while (trees.length < targetCount && attempts < 3600) {
    attempts++;
    const angle = rand() * Math.PI * 2;
    const radius = 32.0 + Math.pow(rand(), 1.1) * 145;
    const x = Math.cos(angle) * radius;
    const z = Math.sin(angle) * radius;

    // Stay strictly outside the elliptical village square & chalet perimeter
    if (getSquareNormalizedRadius(x, z) < 1.14) continue;

    // Keep immediate south-east overview camera corridor airy and unobstructed
    if (x > 20 && x < 56 && z > 20 && z < 60) continue;

    // Minimum spacing between nearby trees
    let tooClose = false;
    for (let i = Math.max(0, trees.length - 55); i < trees.length; i++) {
      const dx = trees[i].x - x;
      const dz = trees[i].z - z;
      if (dx * dx + dz * dz < 14.5) {
        tooClose = true;
        break;
      }
    }
    if (tooClose) continue;

    const y = getTerrainHeight(x, z);
    const scale = 0.8 + rand() * 1.05;
    trees.push({
      x,
      y,
      z,
      scale,
      rotY: rand() * Math.PI * 2,
      tiltX: (rand() - 0.5) * 0.07,
      tiltZ: (rand() - 0.5) * 0.07,
    });
  }

  const count = trees.length;

  // Build all 300+ snow-laden Nordic spruce trees in only 5 InstancedMesh draw calls
  const trunkGeo = new THREE.CylinderGeometry(0.16, 0.28, 1.9, 6);
  trunkGeo.translate(0, 0.95, 0);
  const trunkMat = new THREE.MeshStandardMaterial({ color: '#3b2719', roughness: 0.95 });

  const tier1Geo = new THREE.ConeGeometry(1.95, 3.1, 8);
  tier1Geo.translate(0, 2.75, 0);
  const tier2Geo = new THREE.ConeGeometry(1.52, 2.75, 8);
  tier2Geo.translate(0, 4.55, 0);
  const tier3Geo = new THREE.ConeGeometry(1.05, 2.35, 8);
  tier3Geo.translate(0, 6.2, 0);

  const foliageMat = new THREE.MeshStandardMaterial({
    color: '#133524',
    roughness: 0.9,
    metalness: 0.03,
  });
  applyWindSway(foliageMat, windTimeUniform);

  // Combined sculpted snow cap silhouettes on upper boughs
  const snowCap1Geo = new THREE.ConeGeometry(1.56, 1.65, 8);
  snowCap1Geo.translate(0, 3.55, 0);
  const snowCap2Geo = new THREE.ConeGeometry(1.22, 1.5, 8);
  snowCap2Geo.translate(0, 5.25, 0);
  const snowCap3Geo = new THREE.ConeGeometry(0.86, 1.4, 8);
  snowCap3Geo.translate(0, 6.72, 0);

  const snowMat = new THREE.MeshStandardMaterial({
    color: '#dcebfa',
    map: assets.textures.snowColor,
    roughness: 0.72,
  });
  const swaySnowMat = snowMat.clone();
  applyWindSway(swaySnowMat, windTimeUniform);

  const trunkInst = new THREE.InstancedMesh(trunkGeo, trunkMat, count);
  const t1Inst = new THREE.InstancedMesh(tier1Geo, foliageMat, count);
  const t2Inst = new THREE.InstancedMesh(tier2Geo, foliageMat, count);
  const t3Inst = new THREE.InstancedMesh(tier3Geo, foliageMat, count);
  const s1Inst = new THREE.InstancedMesh(snowCap1Geo, swaySnowMat, count);
  const s2Inst = new THREE.InstancedMesh(snowCap2Geo, swaySnowMat, count);
  const s3Inst = new THREE.InstancedMesh(snowCap3Geo, swaySnowMat, count);

  // Only closest inner-ring trees need shadow casting? InstancedMesh casts globally; enable on main cones
  t1Inst.castShadow = true;
  t1Inst.receiveShadow = true;
  t2Inst.castShadow = true;
  t2Inst.receiveShadow = true;
  t3Inst.castShadow = true;
  s1Inst.receiveShadow = true;
  s2Inst.receiveShadow = true;
  s3Inst.receiveShadow = true;

  const dummy = new THREE.Object3D();
  const pinePalette = [
    new THREE.Color('#133725'),
    new THREE.Color('#18422d'),
    new THREE.Color('#0f2d20'),
    new THREE.Color('#1b4934'),
  ];

  trees.forEach((tr, i) => {
    dummy.position.set(tr.x, tr.y - 0.15, tr.z);
    dummy.rotation.set(tr.tiltX, tr.rotY, tr.tiltZ);
    dummy.scale.set(tr.scale * (0.9 + (i % 3) * 0.08), tr.scale * (0.95 + (i % 5) * 0.06), tr.scale);
    dummy.updateMatrix();

    trunkInst.setMatrixAt(i, dummy.matrix);
    t1Inst.setMatrixAt(i, dummy.matrix);
    t2Inst.setMatrixAt(i, dummy.matrix);
    t3Inst.setMatrixAt(i, dummy.matrix);
    s1Inst.setMatrixAt(i, dummy.matrix);
    s2Inst.setMatrixAt(i, dummy.matrix);
    s3Inst.setMatrixAt(i, dummy.matrix);

    const col = pinePalette[i % pinePalette.length];
    t1Inst.setColorAt(i, col);
    t2Inst.setColorAt(i, col);
    t3Inst.setColorAt(i, col);
  });

  for (const inst of [trunkInst, t1Inst, t2Inst, t3Inst, s1Inst, s2Inst, s3Inst]) {
    inst.instanceMatrix.needsUpdate = true;
    if (inst.instanceColor) inst.instanceColor.needsUpdate = true;
    group.add(inst);
  }

  // Distant cozy silhouette hillside cabins perched on the snowy Lapland fells
  const distantCabins: [number, number, number][] = [
    [-86, -104, 0.58],
    [68, -118, -0.45],
    [-116, -38, 1.15],
    [108, -58, -1.0],
  ];
  const distWallMat = new THREE.MeshStandardMaterial({ color: '#3b261a', roughness: 0.92 });
  const distWinMat = new THREE.MeshStandardMaterial({
    color: '#ffe29c',
    emissive: '#ffad44',
    emissiveIntensity: 1.9,
    roughness: 0.3,
  });

  for (const [dx, dz, rotY] of distantCabins) {
    const dy = getTerrainHeight(dx, dz);
    const cabin = new THREE.Group();
    cabin.position.set(dx, dy - 0.2, dz);
    cabin.rotation.y = rotY;

    const body = new THREE.Mesh(new THREE.BoxGeometry(3.8, 2.4, 3.2), distWallMat);
    body.position.y = 1.2;
    const roof = new THREE.Mesh(new THREE.ConeGeometry(3.2, 2.1, 4), snowMat);
    roof.rotation.y = Math.PI / 4;
    roof.position.y = 3.35;
    const win = new THREE.Mesh(new THREE.PlaneGeometry(0.95, 0.85), distWinMat);
    win.position.set(0, 1.35, 1.62);

    cabin.add(body, roof, win);
    group.add(cabin);
  }

  return {
    group,
    update(elapsed: number) {
      windTimeUniform.value = elapsed;
    },
  };
}
