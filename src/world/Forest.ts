import * as THREE from 'three';
import type { AssetFactory } from '../core/AssetFactory';
import { getTerrainHeight } from './Terrain';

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

export function createForest(assets: AssetFactory): THREE.Group {
  const group = new THREE.Group();
  const rand = mulberry32(2026);

  // Collect valid tree placements in concentric Lapland forest rings around the village
  const trees: { x: number; y: number; z: number; scale: number; rotY: number; tiltX: number; tiltZ: number }[] = [];
  const targetCount = 310;
  let attempts = 0;

  while (trees.length < targetCount && attempts < 2400) {
    attempts++;
    const angle = rand() * Math.PI * 2;
    // Biased radial distribution: lush treeline right behind cottages, fading into distant fells
    const radius = 25.5 + Math.pow(rand(), 1.15) * 95;
    const x = Math.cos(angle) * radius;
    const z = Math.sin(angle) * radius;

    // Keep immediate south-east overview camera corridor airy and unobstructed
    if (x > 10 && x < 34 && z > 12 && z < 38) continue;
    // Keep clear of chalet footprints
    if (Math.hypot(x - 11.5, z + 16.8) < 8.5) continue;
    if (Math.hypot(x + 3.2, z + 18.2) < 7.2) continue;
    if (Math.hypot(x + 23.5, z + 13.5) < 7.0) continue;
    if (Math.hypot(x + 22.2, z - 1.5) < 7.2) continue;
    if (Math.hypot(x + 16.2, z - 15.8) < 6.8) continue;
    if (Math.hypot(x - 22.8, z + 4.2) < 6.8) continue;
    if (Math.hypot(x + 2.4, z - 17.8) < 6.8) continue;

    // Minimum spacing between nearby trees
    let tooClose = false;
    for (let i = Math.max(0, trees.length - 45); i < trees.length; i++) {
      const dx = trees[i].x - x;
      const dz = trees[i].z - z;
      if (dx * dx + dz * dz < 11.5) {
        tooClose = true;
        break;
      }
    }
    if (tooClose) continue;

    const y = getTerrainHeight(x, z);
    const scale = 0.72 + rand() * 0.92;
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

  const trunkInst = new THREE.InstancedMesh(trunkGeo, trunkMat, count);
  const t1Inst = new THREE.InstancedMesh(tier1Geo, foliageMat, count);
  const t2Inst = new THREE.InstancedMesh(tier2Geo, foliageMat, count);
  const t3Inst = new THREE.InstancedMesh(tier3Geo, foliageMat, count);
  const s1Inst = new THREE.InstancedMesh(snowCap1Geo, snowMat, count);
  const s2Inst = new THREE.InstancedMesh(snowCap2Geo, snowMat, count);
  const s3Inst = new THREE.InstancedMesh(snowCap3Geo, snowMat, count);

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
    [-58, -68, 0.6],
    [46, -82, -0.45],
    [-82, -26, 1.15],
    [76, -42, -1.0],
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

  return group;
}
