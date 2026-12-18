import * as THREE from 'three';
import type { AssetFactory } from '../core/AssetFactory';
import { getTerrainHeight } from './Terrain';

export interface DecorationsResult {
  group: THREE.Group;
  brazierPositions: THREE.Vector3[];
  update: (elapsed: number) => void;
}

interface SharedLampAssets {
  baseGeo: THREE.CylinderGeometry;
  poleGeo: THREE.CylinderGeometry;
  lanternGeo: THREE.CylinderGeometry;
  capGeo: THREE.ConeGeometry;
  capSnowGeo: THREE.ConeGeometry;
  wreathGeo: THREE.TorusGeometry;
  poolGeo: THREE.CircleGeometry;
  wreathMat: THREE.MeshStandardMaterial;
  haloMat: THREE.SpriteMaterial;
  poolMat: THREE.MeshBasicMaterial;
}

function buildLamppost(
  shared: SharedLampAssets,
  ironMat: THREE.MeshStandardMaterial,
  snowMat: THREE.MeshStandardMaterial,
  bulbMat: THREE.MeshStandardMaterial
): { group: THREE.Group; topAnchor: THREE.Vector3 } {
  const lp = new THREE.Group();

  const base = new THREE.Mesh(shared.baseGeo, ironMat);
  base.position.y = 0.275;
  base.castShadow = true;

  const pole = new THREE.Mesh(shared.poleGeo, ironMat);
  pole.position.y = 2.35;
  pole.castShadow = true;

  const lanternBody = new THREE.Mesh(shared.lanternGeo, bulbMat);
  lanternBody.position.y = 4.48;

  const cap = new THREE.Mesh(shared.capGeo, ironMat);
  cap.position.y = 4.82;

  const capSnow = new THREE.Mesh(shared.capSnowGeo, snowMat);
  capSnow.position.y = 4.9;

  const wreath = new THREE.Mesh(shared.wreathGeo, shared.wreathMat);
  wreath.rotation.x = Math.PI / 2;
  wreath.position.y = 3.72;

  const halo = new THREE.Sprite(shared.haloMat);
  halo.position.y = 4.48;
  halo.scale.set(2.5, 2.5, 1);

  const pool = new THREE.Mesh(shared.poolGeo, shared.poolMat);
  pool.rotation.x = -Math.PI / 2;
  pool.position.y = 0.046;

  lp.add(base, pole, lanternBody, cap, capSnow, wreath, halo, pool);
  return { group: lp, topAnchor: new THREE.Vector3(0, 4.18, 0) };
}

interface SharedBrazierAssets {
  plinthGeo: THREE.CylinderGeometry;
  bowlGeo: THREE.CylinderGeometry;
  coalsGeo: THREE.SphereGeometry;
  flameGeo: THREE.ConeGeometry;
  poolGeo: THREE.CircleGeometry;
  coalsMat: THREE.MeshStandardMaterial;
  flameMat: THREE.MeshStandardMaterial;
  haloMat: THREE.SpriteMaterial;
  poolMat: THREE.MeshBasicMaterial;
}

function buildBrazier(
  shared: SharedBrazierAssets,
  ironMat: THREE.MeshStandardMaterial,
  stoneMat: THREE.MeshStandardMaterial
): { group: THREE.Group; flameMesh: THREE.Mesh; halo: THREE.Sprite } {
  const b = new THREE.Group();

  const plinth = new THREE.Mesh(shared.plinthGeo, stoneMat);
  plinth.position.y = 0.21;
  plinth.castShadow = true;
  plinth.receiveShadow = true;

  const bowl = new THREE.Mesh(shared.bowlGeo, ironMat);
  bowl.position.y = 0.66;
  bowl.castShadow = true;

  const coals = new THREE.Mesh(shared.coalsGeo, shared.coalsMat);
  coals.scale.set(1, 0.45, 1);
  coals.position.y = 0.88;

  const flameMesh = new THREE.Mesh(shared.flameGeo, shared.flameMat);
  flameMesh.position.y = 1.24;

  const halo = new THREE.Sprite(shared.haloMat);
  halo.position.y = 1.22;
  halo.scale.set(2.8, 2.8, 1);

  const groundPool = new THREE.Mesh(shared.poolGeo, shared.poolMat);
  groundPool.rotation.x = -Math.PI / 2;
  groundPool.position.y = 0.052;

  b.add(plinth, bowl, coals, flameMesh, halo, groundPool);
  return { group: b, flameMesh, halo };
}

export function createDecorations(
  assets: AssetFactory,
  villageLightAnchors: THREE.Vector3[]
): DecorationsResult {
  const group = new THREE.Group();
  const brazierPositions: THREE.Vector3[] = [];
  const animatedFlames: { flame: THREE.Mesh; halo: THREE.Sprite; seed: number }[] = [];

  const ironMat = new THREE.MeshStandardMaterial({
    color: '#1b222e',
    roughness: 0.34,
    metalness: 0.86,
  });
  const snowMat = new THREE.MeshStandardMaterial({
    color: '#e6f0fc',
    map: assets.textures.snowColor,
    normalMap: assets.textures.snowNormal,
    roughness: 0.7,
  });
  const stoneMat = new THREE.MeshStandardMaterial({
    map: assets.textures.stoneColor,
    normalMap: assets.textures.stoneNormal,
    normalScale: new THREE.Vector2(1.3, 1.3),
    roughness: 0.88,
  });
  const bulbMat = new THREE.MeshStandardMaterial({
    color: '#fff7dd',
    emissive: '#ffbd58',
    emissiveIntensity: 3.1,
    roughness: 0.2,
  });

  // 1. Ornate Nordic Lampposts framing the expanded 60m x 28m square walkways
  const lampCoords: [number, number][] = [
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

  const sharedLamp: SharedLampAssets = {
    baseGeo: new THREE.CylinderGeometry(0.16, 0.24, 0.55, 8),
    poleGeo: new THREE.CylinderGeometry(0.065, 0.1, 3.85, 8),
    lanternGeo: new THREE.CylinderGeometry(0.22, 0.14, 0.46, 6),
    capGeo: new THREE.ConeGeometry(0.32, 0.26, 6),
    capSnowGeo: new THREE.ConeGeometry(0.29, 0.16, 6),
    wreathGeo: new THREE.TorusGeometry(0.16, 0.06, 6, 10),
    poolGeo: new THREE.CircleGeometry(2.6, 16),
    wreathMat: new THREE.MeshStandardMaterial({ color: '#1a4c2d', roughness: 0.9 }),
    haloMat: new THREE.SpriteMaterial({
      map: assets.textures.softGlowSprite,
      color: '#ffc668',
      transparent: true,
      opacity: 0.8,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
    }),
    poolMat: new THREE.MeshBasicMaterial({
      map: assets.textures.softGlowSprite,
      color: '#ffae4c',
      transparent: true,
      opacity: 0.3,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
    }),
  };

  const lampAnchors: THREE.Vector3[] = [];
  for (const [lx, lz] of lampCoords) {
    const built = buildLamppost(sharedLamp, ironMat, snowMat, bulbMat);
    const ly = getTerrainHeight(lx, lz);
    built.group.position.set(lx, ly, lz);
    group.add(built.group);
    lampAnchors.push(new THREE.Vector3(lx, ly + built.topAnchor.y, lz));
  }

  // 2. Glowing Wood-Fire Braziers on the Square
  const sharedBrazier: SharedBrazierAssets = {
    plinthGeo: new THREE.CylinderGeometry(0.54, 0.68, 0.42, 8),
    bowlGeo: new THREE.CylinderGeometry(0.58, 0.34, 0.48, 10),
    coalsGeo: new THREE.SphereGeometry(0.42, 10, 8),
    flameGeo: new THREE.ConeGeometry(0.32, 0.82, 7),
    poolGeo: new THREE.CircleGeometry(3.1, 18),
    coalsMat: new THREE.MeshStandardMaterial({
      color: '#ff6e26',
      emissive: '#ff5214',
      emissiveIntensity: 3.4,
      roughness: 0.7,
    }),
    flameMat: new THREE.MeshStandardMaterial({
      color: '#fff1a6',
      emissive: '#ff8a24',
      emissiveIntensity: 4.2,
      transparent: true,
      opacity: 0.9,
      roughness: 0.2,
    }),
    haloMat: new THREE.SpriteMaterial({
      map: assets.textures.softGlowSprite,
      color: '#ff9638',
      transparent: true,
      opacity: 0.75,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
    }),
    poolMat: new THREE.MeshBasicMaterial({
      map: assets.textures.softGlowSprite,
      color: '#ff8a30',
      transparent: true,
      opacity: 0.34,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
    }),
  };

  const brazierCoords: [number, number][] = [
    [31.0, 17.5],
    [-30.5, 17.2],
    [29.5, -18.2],
  ];
  brazierCoords.forEach(([bx, bz], idx) => {
    const built = buildBrazier(sharedBrazier, ironMat, stoneMat);
    const by = getTerrainHeight(bx, bz);
    built.group.position.set(bx, by, bz);
    group.add(built.group);
    brazierPositions.push(new THREE.Vector3(bx, by + 1.15, bz));
    animatedFlames.push({ flame: built.flameMesh, halo: built.halo, seed: idx * 2.1 });
  });

  // 3. Catenary Festive Fairy Light Strands strung across the expanded square
  const wirePairs: [THREE.Vector3, THREE.Vector3][] = [
    // Perimeter ring connecting lampposts around the square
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
    // Cross-strands tying chalets into the lamppost network
    ...(villageLightAnchors.length >= 9
      ? ([
          [villageLightAnchors[0], lampAnchors[8]],
          [villageLightAnchors[1], lampAnchors[10]],
          [villageLightAnchors[2], lampAnchors[11]],
          [villageLightAnchors[3], lampAnchors[0]],
          [villageLightAnchors[4], lampAnchors[1]],
          [villageLightAnchors[5], lampAnchors[4]],
          [villageLightAnchors[6], lampAnchors[5]],
          [villageLightAnchors[7], lampAnchors[2]],
          [villageLightAnchors[8], lampAnchors[3]],
        ] as [THREE.Vector3, THREE.Vector3][])
      : []),
  ];

  const wireMat = new THREE.MeshStandardMaterial({ color: '#1b2330', roughness: 0.9 });
  const bulbPoints: THREE.Vector3[] = [];

  for (const [pA, pB] of wirePairs) {
    const dist = pA.distanceTo(pB);
    const sag = Math.min(1.65, dist * 0.11);
    const mid = pA.clone().lerp(pB, 0.5);
    mid.y -= sag;

    const curve = new THREE.CatmullRomCurve3([pA, mid, pB]);
    const wireGeo = new THREE.TubeGeometry(curve, 14, 0.018, 5, false);
    group.add(new THREE.Mesh(wireGeo, wireMat));

    const bulbsOnStrand = Math.max(6, Math.floor(dist / 0.88));
    for (let i = 1; i < bulbsOnStrand; i++) {
      const pt = curve.getPointAt(i / bulbsOnStrand);
      pt.y -= 0.06;
      bulbPoints.push(pt);
    }
  }

  // Render all overhead festive string bulbs in 1 single InstancedMesh draw call
  const fairyGeo = new THREE.SphereGeometry(0.058, 7, 7);
  const fairyMat = new THREE.MeshBasicMaterial({
    color: '#ffffff',
  });
  const fairyInst = new THREE.InstancedMesh(fairyGeo, fairyMat, bulbPoints.length);
  const dummy = new THREE.Object3D();
  const warmPalette = [
    new THREE.Color('#ffd373').multiplyScalar(2.4),
    new THREE.Color('#ffaa44').multiplyScalar(2.4),
    new THREE.Color('#fff0bd').multiplyScalar(2.2),
    new THREE.Color('#ffbd62').multiplyScalar(2.35),
  ];

  bulbPoints.forEach((pt, i) => {
    dummy.position.copy(pt);
    dummy.scale.setScalar(0.85 + (i % 3) * 0.14);
    dummy.updateMatrix();
    fairyInst.setMatrixAt(i, dummy.matrix);
    fairyInst.setColorAt(i, warmPalette[i % warmPalette.length]);
  });
  fairyInst.instanceMatrix.needsUpdate = true;
  if (fairyInst.instanceColor) fairyInst.instanceColor.needsUpdate = true;
  group.add(fairyInst);

  return {
    group,
    brazierPositions,
    update(elapsed: number) {
      for (const item of animatedFlames) {
        const flicker =
          0.88 +
          Math.sin(elapsed * 8.2 + item.seed) * 0.14 +
          Math.cos(elapsed * 14.5 + item.seed) * 0.08;
        item.flame.scale.set(0.92 + (flicker - 0.88) * 0.5, flicker, 0.92 + (flicker - 0.88) * 0.5);
        item.flame.rotation.y = elapsed * 2.4 + item.seed;
        item.halo.scale.set(2.6 * flicker, 2.6 * flicker, 1);
      }
    },
  };
}
