import * as THREE from 'three';
import type { AssetFactory } from '../../core/AssetFactory';
import { getBiomeTerrainHeight, getTerrainHeight } from '../Terrain';
import {
  PERIMETER_BENCH_COORDS,
  PERIMETER_BRAZIER_COORDS,
  PERIMETER_BUILDING_SLOTS,
  PERIMETER_LAMP_COORDS,
  PERIMETER_LANDMARK_POS,
  PERIMETER_PROP_COORDS,
  PERIMETER_STALL_COORDS,
  addPennantCatenaries,
  createCatenaryStrandPairs,
  createStripedTexture,
  type ThemeSurroundingsResult,
} from './themeHelpers';

/**
 * Peikko Frozen Bog — Surroundings for the Peikko Snotgurgles:
 * - Colossal Bubbling Bog-Cauldron & twisted deadwood arch surrounded by giant bioluminescent toadstools
 * - Crooked peat-and-boulder Troll Burrows with tilted mossy roofs & glowing chartreuse cave windows
 * - Bog-brew & stinky-herring shanties, gnarled willow-wisp lantern posts, acid-green swamp-gas braziers & spore garlands
 */
export function createTrollsTheme(assets: AssetFactory): ThemeSurroundingsResult {
  const group = new THREE.Group();
  const chimneyTops: THREE.Vector3[] = [];
  const brazierPositions: THREE.Vector3[] = [];
  const steamSources: THREE.Vector3[] = [];
  const lightAnchors: THREE.Vector3[] = [];
  const animatedFlames: { flame: THREE.Mesh; halo: THREE.Sprite; seed: number; baseHalo: number }[] = [];
  const cauldronBubbles: { mesh: THREE.Mesh; baseY: number; phase: number; speed: number }[] = [];

  const bogStoneMat = new THREE.MeshStandardMaterial({
    map: assets.textures.stoneColor,
    normalMap: assets.textures.stoneNormal,
    color: '#4f5746',
    roughness: 0.94,
  });
  const peatMat = new THREE.MeshStandardMaterial({
    color: '#342c22',
    roughness: 0.97,
  });
  const mossRoofMat = new THREE.MeshStandardMaterial({
    map: assets.textures.pineNeedleColor,
    normalMap: assets.textures.pineNeedleNormal,
    color: '#476829',
    roughness: 0.94,
  });
  const gnarledWoodMat = new THREE.MeshStandardMaterial({
    map: assets.textures.timberColor,
    normalMap: assets.textures.timberNormal,
    color: '#383026',
    roughness: 0.95,
  });
  const ironMat = new THREE.MeshStandardMaterial({
    color: '#1b201e',
    roughness: 0.48,
    metalness: 0.72,
  });
  const boneMat = new THREE.MeshStandardMaterial({
    color: '#d4ccb8',
    roughness: 0.78,
  });
  const slimeMat = new THREE.MeshStandardMaterial({
    color: '#d6ff7a',
    emissive: '#89e823',
    emissiveIntensity: 3.1,
    roughness: 0.16,
  });
  const amberSicklyMat = new THREE.MeshStandardMaterial({
    color: '#f2f09a',
    emissive: '#b5d624',
    emissiveIntensity: 2.2,
    roughness: 0.25,
  });
  const shroomCapMat = new THREE.MeshStandardMaterial({
    color: '#6b328a',
    emissive: '#3e1a5e',
    emissiveIntensity: 0.85,
    roughness: 0.62,
  });
  const shroomStemMat = new THREE.MeshStandardMaterial({
    color: '#bdb496',
    roughness: 0.88,
  });
  const limeHaloMat = new THREE.SpriteMaterial({
    map: assets.textures.softGlowSprite,
    color: '#98f22c',
    transparent: true,
    opacity: 0.74,
    blending: THREE.AdditiveBlending,
    depthWrite: false,
  });
  const purpleHaloMat = new THREE.SpriteMaterial({
    map: assets.textures.softGlowSprite,
    color: '#a85cff',
    transparent: true,
    opacity: 0.52,
    blending: THREE.AdditiveBlending,
    depthWrite: false,
  });
  const slimePoolMat = new THREE.MeshBasicMaterial({
    map: assets.textures.softGlowSprite,
    color: '#88f028',
    transparent: true,
    opacity: 0.28,
    blending: THREE.AdditiveBlending,
    depthWrite: false,
  });

  const buildMushroomCluster = (scale = 1.0, addHalo = false): THREE.Group => {
    const cluster = new THREE.Group();
    const specs: [number, number, number, number, number][] = [
      [0, 0, 1.35, 0.72, 0.12],
      [0.62, 0.25, 0.85, 0.48, -0.22],
      [-0.52, 0.3, 0.65, 0.38, 0.28],
    ];
    for (const [ox, oz, h, capR, tilt] of specs) {
      const m = new THREE.Group();
      m.position.set(ox * scale, 0, oz * scale);
      m.rotation.z = tilt;
      const stem = new THREE.Mesh(
        new THREE.CylinderGeometry(capR * 0.2 * scale, capR * 0.3 * scale, h * scale, 7),
        shroomStemMat
      );
      stem.position.y = h * 0.5 * scale;
      stem.castShadow = true;
      const cap = new THREE.Mesh(
        new THREE.SphereGeometry(capR * scale, 10, 7, 0, Math.PI * 2, 0, Math.PI * 0.58),
        shroomCapMat
      );
      cap.position.y = h * 0.86 * scale;
      cap.castShadow = true;
      // Glowing spots
      for (let s = 0; s < 4; s++) {
        const a = (s / 4) * Math.PI * 2 + ox;
        const spot = new THREE.Mesh(new THREE.SphereGeometry(capR * 0.14 * scale, 6, 5), slimeMat);
        spot.position.set(
          Math.cos(a) * capR * 0.56 * scale,
          h * 0.96 * scale + capR * 0.22 * scale,
          Math.sin(a) * capR * 0.56 * scale
        );
        m.add(spot);
      }
      m.add(stem, cap);
      cluster.add(m);
    }
    if (addHalo) {
      const halo = new THREE.Sprite(purpleHaloMat);
      halo.position.y = 1.6 * scale;
      halo.scale.set(3.2 * scale, 3.2 * scale, 1);
      cluster.add(halo);
    }
    return cluster;
  };

  // 1. Hero Landmark: Colossal Bubbling Bog-Cauldron & Twisted Spine-Tree
  const lx = PERIMETER_LANDMARK_POS.x;
  const lz = PERIMETER_LANDMARK_POS.z;
  const landmark = new THREE.Group();
  landmark.position.set(lx, getTerrainHeight(lx, lz), lz);
  landmark.rotation.y = 0.62;

  // Glowing hearth mound
  const mound = new THREE.Mesh(new THREE.CylinderGeometry(3.8, 4.4, 0.9, 10), bogStoneMat);
  mound.position.y = 0.45;
  mound.receiveShadow = true;
  landmark.add(mound);

  // Under-cauldron glowing slime coals
  const coals = new THREE.Mesh(new THREE.CylinderGeometry(2.6, 2.9, 0.55, 10), slimeMat);
  coals.position.y = 1.1;
  landmark.add(coals);

  // Giant black iron cauldron
  const cauldron = new THREE.Mesh(
    new THREE.SphereGeometry(2.85, 14, 12, 0, Math.PI * 2, Math.PI * 0.34, Math.PI * 0.66),
    ironMat
  );
  cauldron.position.y = 3.55;
  cauldron.castShadow = true;
  cauldron.receiveShadow = true;
  const cauldronRim = new THREE.Mesh(new THREE.TorusGeometry(2.5, 0.24, 8, 18), ironMat);
  cauldronRim.rotation.x = Math.PI / 2;
  cauldronRim.position.y = 4.95;
  landmark.add(cauldron, cauldronRim);

  // Bubbling glowing green brew surface
  const brew = new THREE.Mesh(new THREE.CircleGeometry(2.38, 16), slimeMat);
  brew.rotation.x = -Math.PI / 2;
  brew.position.y = 4.82;
  landmark.add(brew);

  for (let i = 0; i < 8; i++) {
    const a = (i / 8) * Math.PI * 2;
    const r = 0.4 + (i % 3) * 0.62;
    const bub = new THREE.Mesh(new THREE.SphereGeometry(0.24 + (i % 3) * 0.1, 8, 6), slimeMat);
    bub.position.set(Math.cos(a) * r, 4.85, Math.sin(a) * r);
    landmark.add(bub);
    cauldronBubbles.push({ mesh: bub, baseY: 4.85, phase: i * 1.1, speed: 1.8 + (i % 4) * 0.45 });
  }

  // Towering gnarled dead-tree arch rising behind the cauldron
  for (const side of [-1, 1]) {
    const trunk = new THREE.Mesh(new THREE.CylinderGeometry(0.32, 0.72, 9.6, 7), gnarledWoodMat);
    trunk.position.set(side * 3.1, 4.8, -1.6);
    trunk.rotation.z = side * 0.26;
    trunk.rotation.x = 0.1;
    trunk.castShadow = true;
    landmark.add(trunk);

    const horn = new THREE.Mesh(new THREE.ConeGeometry(0.28, 2.2, 6), boneMat);
    horn.position.set(side * 1.65, 9.2, -1.1);
    horn.rotation.z = -side * 0.85;
    landmark.add(horn);
  }
  const crossBone = new THREE.Mesh(new THREE.CylinderGeometry(0.26, 0.26, 4.4, 7), gnarledWoodMat);
  crossBone.rotation.z = Math.PI / 2;
  crossBone.position.set(0, 9.2, -1.2);
  landmark.add(crossBone);

  // Giant glowing mushroom clusters guarding the cauldron base
  const mA = buildMushroomCluster(1.9, true);
  mA.position.set(-3.4, 0.2, 2.0);
  const mB = buildMushroomCluster(1.5, true);
  mB.position.set(3.2, 0.2, 1.8);
  landmark.add(mA, mB);

  const cauldronHalo = new THREE.Sprite(limeHaloMat);
  cauldronHalo.position.y = 5.6;
  cauldronHalo.scale.set(7.6, 7.6, 1);
  landmark.add(cauldronHalo);

  group.add(landmark);
  landmark.updateMatrixWorld(true);
  steamSources.push(new THREE.Vector3(0, 5.2, 0).applyMatrix4(landmark.matrixWorld));
  brazierPositions.push(new THREE.Vector3(0, 4.9, 0).applyMatrix4(landmark.matrixWorld));

  // 2. Crooked Mossy Troll Burrows & Peat Bog-Shacks
  PERIMETER_BUILDING_SLOTS.forEach((slot, idx) => {
    const y = getTerrainHeight(slot.x, slot.z) - 0.18;
    const h = new THREE.Group();
    const s = (slot.isGrand ? 1.18 : 0.96) * Math.min(1.06, slot.scale);

    // Hulking rounded peat/boulder burrow body
    const base = new THREE.Mesh(
      new THREE.CylinderGeometry(3.1 * s, 3.6 * s, 3.1 * s, 9),
      idx % 2 === 0 ? bogStoneMat : peatMat
    );
    base.position.y = 1.55 * s;
    base.rotation.z = ((idx % 3) - 1) * 0.04;
    base.castShadow = true;
    base.receiveShadow = true;
    h.add(base);

    // Skewed mossy overhanging cone roof
    const roof = new THREE.Mesh(
      new THREE.ConeGeometry(4.15 * s, 3.8 * s, 9),
      mossRoofMat
    );
    roof.position.set(((idx % 2) * 2 - 1) * 0.28, 4.55 * s, 0);
    roof.rotation.z = ((idx % 2) * 2 - 1) * 0.09;
    roof.castShadow = true;
    h.add(roof);

    // Crooked chimney puffing swamp smoke
    const chH = 2.6 * s;
    const ch = new THREE.Mesh(new THREE.CylinderGeometry(0.46 * s, 0.62 * s, chH, 7), bogStoneMat);
    ch.position.set(1.25 * s, 4.8 * s, -0.8 * s);
    ch.rotation.z = -0.18;
    ch.castShadow = true;
    h.add(ch);

    // Glowing oval cave doorway + bone arch charm
    const doorZ = 3.05 * s;
    const doorFrame = new THREE.Mesh(new THREE.TorusGeometry(0.95 * s, 0.22 * s, 6, 12, Math.PI), gnarledWoodMat);
    doorFrame.position.set(0, 1.0 * s, doorZ);
    const doorGlow = new THREE.Mesh(new THREE.CircleGeometry(0.86 * s, 10, 0, Math.PI), amberSicklyMat);
    doorGlow.position.set(0, 1.0 * s, doorZ + 0.05);
    const skullCharm = new THREE.Mesh(new THREE.DodecahedronGeometry(0.24 * s, 0), boneMat);
    skullCharm.position.set(0, 2.08 * s, doorZ + 0.14);
    h.add(doorFrame, doorGlow, skullCharm);

    // Glowing chartreuse side windows
    for (const side of [-1, 1]) {
      const win = new THREE.Mesh(new THREE.CircleGeometry(0.54 * s, 8), slimeMat);
      win.position.set(side * 2.1 * s, 1.9 * s, 2.3 * s);
      win.rotation.y = side * 0.65;
      h.add(win);
    }

    // Little toadstools sprouting beside the doorway
    const m = buildMushroomCluster(0.75 * s, false);
    m.position.set(2.2 * s, 0.0, 2.1 * s);
    h.add(m);

    // Eerie green ground spill
    const spill = new THREE.Mesh(new THREE.CircleGeometry(3.4 * s, 14), slimePoolMat);
    spill.rotation.x = -Math.PI / 2;
    spill.position.set(0, 0.045, doorZ + 1.4);
    h.add(spill);

    h.position.set(slot.x, y, slot.z);
    h.rotation.y = slot.rotY;
    h.updateMatrixWorld(true);
    group.add(h);
    chimneyTops.push(new THREE.Vector3(1.5 * s, 6.0 * s, -0.8 * s).applyMatrix4(h.matrixWorld));
    lightAnchors.push(new THREE.Vector3(0, 3.2 * s, doorZ + 0.5).applyMatrix4(h.matrixWorld));
  });

  // 3. Gnarled Bog-Branch Will-o'-Wisp Lantern Posts
  const lampAnchors: THREE.Vector3[] = [];
  for (const [px, pz] of PERIMETER_LAMP_COORDS) {
    const post = new THREE.Group();
    const py = getTerrainHeight(px, pz);
    post.position.set(px, py, pz);

    const pole = new THREE.Mesh(new THREE.CylinderGeometry(0.09, 0.17, 4.3, 6), gnarledWoodMat);
    pole.position.y = 2.15;
    pole.rotation.z = ((Math.round(px) % 3) - 1) * 0.07;
    pole.castShadow = true;

    const arm = new THREE.Mesh(new THREE.CylinderGeometry(0.06, 0.09, 1.05, 5), gnarledWoodMat);
    arm.position.set(0.38, 4.08, 0);
    arm.rotation.z = -1.25;

    const wisp = new THREE.Mesh(new THREE.OctahedronGeometry(0.24, 1), slimeMat);
    wisp.position.set(0.72, 3.8, 0);

    const halo = new THREE.Sprite(limeHaloMat);
    halo.position.set(0.72, 3.8, 0);
    halo.scale.set(2.8, 2.8, 1);

    const pool = new THREE.Mesh(new THREE.CircleGeometry(2.7, 14), slimePoolMat);
    pool.rotation.x = -Math.PI / 2;
    pool.position.y = 0.045;

    post.add(pole, arm, wisp, halo, pool);
    group.add(post);
    lampAnchors.push(new THREE.Vector3(px + 0.35, py + 4.05, pz));
  }

  // 4. Swamp-Gas Acid-Green Braziers
  PERIMETER_BRAZIER_COORDS.forEach(([bx, bz], idx) => {
    const b = new THREE.Group();
    const by = getTerrainHeight(bx, bz);
    b.position.set(bx, by, bz);

    const plinth = new THREE.Mesh(new THREE.CylinderGeometry(0.65, 0.85, 0.55, 7), bogStoneMat);
    plinth.position.y = 0.275;
    plinth.castShadow = true;
    const bowl = new THREE.Mesh(new THREE.CylinderGeometry(0.72, 0.42, 0.52, 8), ironMat);
    bowl.position.y = 0.78;
    const flame = new THREE.Mesh(new THREE.ConeGeometry(0.38, 1.02, 6), slimeMat);
    flame.position.y = 1.4;
    const halo = new THREE.Sprite(limeHaloMat);
    halo.position.y = 1.42;
    halo.scale.set(3.2, 3.2, 1);
    const pool = new THREE.Mesh(new THREE.CircleGeometry(3.6, 16), slimePoolMat);
    pool.rotation.x = -Math.PI / 2;
    pool.position.y = 0.05;

    b.add(plinth, bowl, flame, halo, pool);
    group.add(b);
    brazierPositions.push(new THREE.Vector3(bx, by + 1.25, bz));
    animatedFlames.push({ flame, halo, seed: idx * 2.3 + 0.5, baseHalo: 3.2 });
  });

  // 5. Overhead Vine Strands with Mossy/Purple Pennants & Glowing Spore Pods
  const wirePairs = createCatenaryStrandPairs(lampAnchors, lightAnchors);
  addPennantCatenaries(
    group,
    wirePairs,
    '#2a3622',
    ['#4c752b', '#5d2f7a', '#36312a', '#7aa838'],
    ['#98f22c', '#b86bff', '#d4ff6b'],
    0.135,
    1.05,
    0.075
  );

  // 6. Bog-Brew & Stinky Herring Shanties
  const awningTex = createStripedTexture('#4c752b', '#4d2b63', '#2e2a23', false, 8);
  const awningMat = new THREE.MeshStandardMaterial({ map: awningTex, roughness: 0.9 });
  for (const [sx, sz, sRot] of PERIMETER_STALL_COORDS) {
    const stall = new THREE.Group();
    stall.position.set(sx, getTerrainHeight(sx, sz), sz);
    stall.rotation.y = sRot;

    const counter = new THREE.Mesh(new THREE.BoxGeometry(3.5, 1.05, 1.8), gnarledWoodMat);
    counter.position.y = 0.525;
    counter.castShadow = true;
    const roof = new THREE.Mesh(new THREE.BoxGeometry(4.0, 0.14, 2.7), awningMat);
    roof.position.set(0, 2.65, 0.1);
    roof.rotation.set(0.24, 0, 0.05);
    roof.castShadow = true;
    for (const px of [-1.5, 1.5]) {
      for (const pz of [-0.75, 0.75]) {
        const post = new THREE.Mesh(new THREE.CylinderGeometry(0.08, 0.11, 2.65, 6), gnarledWoodMat);
        post.position.set(px, 1.32, pz);
        stall.add(post);
      }
    }
    // Overflowing slime barrel
    const barrel = new THREE.Mesh(new THREE.CylinderGeometry(0.38, 0.4, 0.88, 9), gnarledWoodMat);
    barrel.position.set(2.1, 0.44, 0.2);
    const gooTop = new THREE.Mesh(new THREE.CircleGeometry(0.35, 9), slimeMat);
    gooTop.rotation.x = -Math.PI / 2;
    gooTop.position.set(2.1, 0.89, 0.2);
    // Glowing potion jar
    const jar = new THREE.Mesh(new THREE.CylinderGeometry(0.18, 0.24, 0.42, 8), slimeMat);
    jar.position.set(-0.6, 1.28, 0.15);

    stall.add(counter, roof, barrel, gooTop, jar);
    group.add(stall);
    stall.updateMatrixWorld(true);
    steamSources.push(new THREE.Vector3(2.1, 1.0, 0.2).applyMatrix4(stall.matrixWorld));
  }

  // 7. Mossy Log Benches
  for (const [bx, bz, bRot] of PERIMETER_BENCH_COORDS) {
    const bench = new THREE.Group();
    bench.position.set(bx, getTerrainHeight(bx, bz), bz);
    bench.rotation.y = bRot;
    const log = new THREE.Mesh(new THREE.CylinderGeometry(0.28, 0.3, 2.35, 7), gnarledWoodMat);
    log.rotation.z = Math.PI / 2;
    log.position.y = 0.42;
    log.castShadow = true;
    const moss = new THREE.Mesh(new THREE.BoxGeometry(1.1, 0.08, 0.38), mossRoofMat);
    moss.position.set(-0.35, 0.68, 0);
    bench.add(log, moss);
    group.add(bench);
  }

  // 8. Giant Glowing Mushroom & Mossy Eye-Boulder Trolls (replace snowmen!)
  for (const [rx, rz, rRot] of PERIMETER_PROP_COORDS) {
    const prop = new THREE.Group();
    prop.position.set(rx, getTerrainHeight(rx, rz), rz);
    prop.rotation.y = rRot;

    const rock = new THREE.Mesh(new THREE.DodecahedronGeometry(0.95, 1), bogStoneMat);
    rock.scale.set(1.05, 1.25, 0.85);
    rock.position.y = 0.9;
    rock.castShadow = true;
    const cap = new THREE.Mesh(new THREE.SphereGeometry(0.76, 8, 6, 0, Math.PI * 2, 0, Math.PI * 0.5), mossRoofMat);
    cap.position.y = 1.65;

    for (const ex of [-0.26, 0.26]) {
      const eye = new THREE.Mesh(new THREE.SphereGeometry(0.11, 7, 6), slimeMat);
      eye.position.set(ex, 1.22, 0.72);
      prop.add(eye);
    }

    const sideShrooms = buildMushroomCluster(0.72, true);
    sideShrooms.position.set(1.15, 0, 0.3);

    prop.add(rock, cap, sideShrooms);
    group.add(prop);
  }

  // 9. Distant Jagged Bog-Spires & Giant Toadstool Silhouettes
  const distantSpires: [number, number, number][] = [
    [-86, -104, 0.58],
    [68, -118, -0.45],
    [-116, -38, 1.15],
    [108, -58, -1.0],
  ];
  for (const [dx, dz, rotY] of distantSpires) {
    const dy = getBiomeTerrainHeight(dx, dz, 'trolls');
    const spire = new THREE.Group();
    spire.position.set(dx, dy - 0.3, dz);
    spire.rotation.y = rotY;
    const rock = new THREE.Mesh(new THREE.ConeGeometry(2.6, 8.5, 6), bogStoneMat);
    rock.position.y = 4.25;
    const m = buildMushroomCluster(2.2, false);
    m.position.set(2.8, 0, 1.6);
    spire.add(rock, m);
    group.add(spire);
  }

  return {
    group,
    chimneyTops,
    brazierPositions,
    steamSources,
    update(elapsed: number) {
      for (const item of animatedFlames) {
        const flicker =
          0.88 +
          Math.sin(elapsed * 8.6 + item.seed) * 0.16 +
          Math.cos(elapsed * 15.2 + item.seed) * 0.1;
        item.flame.scale.set(0.92 + (flicker - 0.88) * 0.5, flicker, 0.92 + (flicker - 0.88) * 0.5);
        item.flame.rotation.y = elapsed * 2.5 + item.seed;
        item.halo.scale.set(item.baseHalo * flicker, item.baseHalo * flicker, 1);
      }
      for (const b of cauldronBubbles) {
        const wave = Math.sin(elapsed * b.speed + b.phase);
        b.mesh.position.y = b.baseY + Math.max(0, wave) * 0.38;
        const s = 0.65 + (wave * 0.5 + 0.5) * 0.72;
        b.mesh.scale.setScalar(s);
      }
      const capPulse = 0.72 + Math.sin(elapsed * 1.4) * 0.22;
      shroomCapMat.emissiveIntensity = capPulse;
    },
  };
}
