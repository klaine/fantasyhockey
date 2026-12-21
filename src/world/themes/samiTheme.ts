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
  createGeometricBandTexture,
  createStripedTexture,
  type ThemeSurroundingsResult,
} from './themeHelpers';

/**
 * Sápmi Aurora Camp — Surroundings for the Sápmi Aurora Runners:
 * - Monumental Ceremonial Noaidi Lavvu with glowing floating aurora spirit rings & Sieidi altar
 * - Ring of conical Sámi lavvu tents with gákti woven bands & dome-shaped turf goahti lodges
 * - Antler-crown spirit lanterns, teal/crimson/gold woven pennants, sculpted reindeer totems & stone fire rings
 */
export function createSamiTheme(assets: AssetFactory): ThemeSurroundingsResult {
  const group = new THREE.Group();
  const chimneyTops: THREE.Vector3[] = [];
  const brazierPositions: THREE.Vector3[] = [];
  const steamSources: THREE.Vector3[] = [];
  const lightAnchors: THREE.Vector3[] = [];
  const animatedFlames: { flame: THREE.Mesh; halo: THREE.Sprite; seed: number; baseHalo: number }[] = [];
  const spiritRings: THREE.Mesh[] = [];
  let spiritOrb: THREE.Mesh | null = null;
  let spiritHalo: THREE.Sprite | null = null;

  const lavvuTealTex = createGeometricBandTexture('#153d4a', '#d92638', '#f7c942', '#46f2b5');
  const lavvuCreamTex = createGeometricBandTexture('#dfd6c4', '#0e7a8c', '#d92638', '#f7c942');
  const lavvuGrandTex = createGeometricBandTexture('#0d5968', '#d92638', '#f7c942', '#fff0b3');

  const lavvuTealMat = new THREE.MeshStandardMaterial({
    map: lavvuTealTex,
    roughness: 0.9,
    side: THREE.DoubleSide,
  });
  const lavvuCreamMat = new THREE.MeshStandardMaterial({
    map: lavvuCreamTex,
    roughness: 0.92,
    side: THREE.DoubleSide,
  });
  const lavvuGrandMat = new THREE.MeshStandardMaterial({
    map: lavvuGrandTex,
    roughness: 0.85,
    side: THREE.DoubleSide,
  });
  const cedarPoleMat = new THREE.MeshStandardMaterial({
    map: assets.textures.timberColor,
    normalMap: assets.textures.timberNormal,
    color: '#7a5a3a',
    roughness: 0.88,
  });
  const antlerMat = new THREE.MeshStandardMaterial({
    color: '#e5ddd0',
    roughness: 0.68,
    metalness: 0.05,
  });
  const stoneMat = new THREE.MeshStandardMaterial({
    map: assets.textures.stoneColor,
    normalMap: assets.textures.stoneNormal,
    color: '#7a8a90',
    roughness: 0.88,
  });
  const snowMat = new THREE.MeshStandardMaterial({
    color: '#eaf4fb',
    map: assets.textures.snowColor,
    normalMap: assets.textures.snowNormal,
    roughness: 0.72,
  });
  const turfMat = new THREE.MeshStandardMaterial({
    color: '#3e544d',
    roughness: 0.96,
  });
  const auroraTealMat = new THREE.MeshStandardMaterial({
    color: '#d8fff4',
    emissive: '#3ef2b8',
    emissiveIntensity: 3.1,
    roughness: 0.15,
  });
  const goldGlowMat = new THREE.MeshStandardMaterial({
    color: '#fff4cf',
    emissive: '#f7c942',
    emissiveIntensity: 2.8,
    roughness: 0.2,
  });
  const crimsonMat = new THREE.MeshStandardMaterial({
    color: '#d92638',
    roughness: 0.72,
  });
  const goldAccentMat = new THREE.MeshStandardMaterial({
    color: '#f7c942',
    roughness: 0.36,
    metalness: 0.45,
  });
  const warmDoorMat = new THREE.MeshStandardMaterial({
    color: '#ffe5a3',
    emissive: '#ffa83a',
    emissiveIntensity: 2.1,
    roughness: 0.3,
  });
  const auroraHaloMat = new THREE.SpriteMaterial({
    map: assets.textures.softGlowSprite,
    color: '#4cf7c2',
    transparent: true,
    opacity: 0.72,
    blending: THREE.AdditiveBlending,
    depthWrite: false,
  });
  const goldHaloMat = new THREE.SpriteMaterial({
    map: assets.textures.softGlowSprite,
    color: '#ffd666',
    transparent: true,
    opacity: 0.72,
    blending: THREE.AdditiveBlending,
    depthWrite: false,
  });
  const warmPoolMat = new THREE.MeshBasicMaterial({
    map: assets.textures.softGlowSprite,
    color: '#ffbe55',
    transparent: true,
    opacity: 0.26,
    blending: THREE.AdditiveBlending,
    depthWrite: false,
  });
  const auroraPoolMat = new THREE.MeshBasicMaterial({
    map: assets.textures.softGlowSprite,
    color: '#46f2b5',
    transparent: true,
    opacity: 0.24,
    blending: THREE.AdditiveBlending,
    depthWrite: false,
  });

  const buildAntlerPair = (scale = 1.0): THREE.Group => {
    const pair = new THREE.Group();
    for (const side of [-1, 1]) {
      const mainBeam = new THREE.Mesh(
        new THREE.CylinderGeometry(0.03 * scale, 0.055 * scale, 1.05 * scale, 6),
        antlerMat
      );
      mainBeam.position.set(side * 0.32 * scale, 0.42 * scale, 0);
      mainBeam.rotation.z = -side * 0.65;
      const tineA = new THREE.Mesh(
        new THREE.CylinderGeometry(0.018 * scale, 0.032 * scale, 0.52 * scale, 5),
        antlerMat
      );
      tineA.position.set(side * 0.5 * scale, 0.72 * scale, 0.08 * scale);
      tineA.rotation.set(0.35, 0, -side * 0.32);
      const tineB = new THREE.Mesh(
        new THREE.CylinderGeometry(0.016 * scale, 0.028 * scale, 0.42 * scale, 5),
        antlerMat
      );
      tineB.position.set(side * 0.26 * scale, 0.78 * scale, -0.06 * scale);
      tineB.rotation.set(-0.25, 0, -side * 0.14);
      pair.add(mainBeam, tineA, tineB);
    }
    return pair;
  };

  const buildLavvu = (
    radius: number,
    height: number,
    mat: THREE.Material,
    poleCount = 10
  ): THREE.Group => {
    const g = new THREE.Group();

    // Base stone ring anchor
    const ring = new THREE.Mesh(
      new THREE.TorusGeometry(radius * 0.98, 0.18, 6, 16),
      stoneMat
    );
    ring.rotation.x = Math.PI / 2;
    ring.position.y = 0.1;
    g.add(ring);

    // Conical woven lavvu canvas (open slightly at apex for smoke hole)
    const tent = new THREE.Mesh(
      new THREE.CylinderGeometry(radius * 0.12, radius, height, 14, 1, true),
      mat
    );
    tent.position.y = height * 0.5;
    tent.castShadow = true;
    tent.receiveShadow = true;
    g.add(tent);

    // Projecting criss-crossed cedar poles emerging out the smoke hole
    for (let i = 0; i < poleCount; i++) {
      const a = (i / poleCount) * Math.PI * 2;
      const pole = new THREE.Mesh(
        new THREE.CylinderGeometry(0.04, 0.075, height + 2.35, 5),
        cedarPoleMat
      );
      const midR = radius * 0.48;
      pole.position.set(Math.cos(a) * midR, (height + 1.2) * 0.5, Math.sin(a) * midR);
      pole.lookAt(0, height + 0.9, 0);
      pole.rotateX(Math.PI / 2);
      g.add(pole);
    }

    // Warm glowing doorway flap facing +Z
    const door = new THREE.Mesh(new THREE.ConeGeometry(radius * 0.28, height * 0.36, 4), warmDoorMat);
    door.position.set(0, height * 0.18, radius * 0.78);
    door.rotation.x = -0.35;
    door.rotation.y = Math.PI / 4;
    g.add(door);

    const doorTrim = new THREE.Mesh(new THREE.BoxGeometry(radius * 0.42, 0.12, 0.16), crimsonMat);
    doorTrim.position.set(0, height * 0.34, radius * 0.72);
    g.add(doorTrim);

    // Warm ground spill outside the doorway
    const spill = new THREE.Mesh(new THREE.CircleGeometry(radius * 0.95, 16), warmPoolMat);
    spill.rotation.x = -Math.PI / 2;
    spill.position.set(0, 0.045, radius * 0.95);
    g.add(spill);

    return g;
  };

  // 1. Hero Landmark: Monumental Ceremonial Noaidi Lavvu & Aurora Spirit Totem
  const lx = PERIMETER_LANDMARK_POS.x;
  const lz = PERIMETER_LANDMARK_POS.z;
  const landmark = new THREE.Group();
  landmark.position.set(lx, getTerrainHeight(lx, lz), lz);
  landmark.rotation.y = 0.62;

  const grandLavvu = buildLavvu(4.6, 10.6, lavvuGrandMat, 14);
  landmark.add(grandLavvu);

  // Floating rotating aurora spirit rings crowning the smoke hole!
  const ringA = new THREE.Mesh(new THREE.TorusGeometry(2.3, 0.08, 8, 28), auroraTealMat);
  ringA.position.y = 12.6;
  const ringB = new THREE.Mesh(new THREE.TorusGeometry(1.55, 0.06, 8, 24), goldGlowMat);
  ringB.position.y = 12.6;
  spiritRings.push(ringA, ringB);
  landmark.add(ringA, ringB);

  spiritOrb = new THREE.Mesh(new THREE.OctahedronGeometry(0.65, 0), auroraTealMat);
  spiritOrb.position.y = 12.6;
  landmark.add(spiritOrb);

  spiritHalo = new THREE.Sprite(auroraHaloMat);
  spiritHalo.position.y = 12.6;
  spiritHalo.scale.set(6.4, 6.4, 1);
  landmark.add(spiritHalo);

  // Sacred Sieidi boulder altar & giant antler frame flanking the entrance
  const sieidi = new THREE.Mesh(new THREE.DodecahedronGeometry(1.15, 0), stoneMat);
  sieidi.scale.set(1.2, 1.35, 0.9);
  sieidi.position.set(3.9, 1.0, 2.8);
  sieidi.castShadow = true;
  const altarAntlers = buildAntlerPair(1.9);
  altarAntlers.position.set(3.9, 2.0, 2.8);
  altarAntlers.rotation.y = -0.5;
  const altarGlow = new THREE.Sprite(auroraHaloMat);
  altarGlow.position.set(3.9, 1.7, 3.1);
  altarGlow.scale.set(3.0, 3.0, 1);
  landmark.add(sieidi, altarAntlers, altarGlow);

  group.add(landmark);
  landmark.updateMatrixWorld(true);
  chimneyTops.push(new THREE.Vector3(0, 11.2, 0).applyMatrix4(landmark.matrixWorld));

  // 2. Perimeter Lavvu Tents & Dome Turf Goahti Lodges
  PERIMETER_BUILDING_SLOTS.forEach((slot, idx) => {
    const y = getTerrainHeight(slot.x, slot.z) - 0.1;
    let bldg: THREE.Group;
    let smokeLocal: THREE.Vector3;
    let eaveLocal: THREE.Vector3;

    if (idx % 3 === 1 && !slot.isGrand) {
      // Dome-shaped turf-and-timber Goahti lodge
      bldg = new THREE.Group();
      const domeR = 3.2 * slot.scale;
      const dome = new THREE.Mesh(
        new THREE.SphereGeometry(domeR, 14, 10, 0, Math.PI * 2, 0, Math.PI / 2),
        turfMat
      );
      dome.scale.set(1.12, 0.92, 0.95);
      dome.castShadow = true;
      dome.receiveShadow = true;
      const snowCap = new THREE.Mesh(
        new THREE.SphereGeometry(domeR * 0.98, 12, 8, 0, Math.PI * 2, 0, Math.PI * 0.36),
        snowMat
      );
      snowCap.scale.set(1.12, 0.96, 0.95);
      snowCap.position.y = 0.08;
      const doorway = new THREE.Mesh(new THREE.BoxGeometry(1.5, 1.9, 1.1), cedarPoleMat);
      doorway.position.set(0, 0.95, domeR * 0.86);
      const glow = new THREE.Mesh(new THREE.PlaneGeometry(1.05, 1.5), warmDoorMat);
      glow.position.set(0, 0.85, domeR * 0.86 + 0.56);
      const smokePipe = new THREE.Mesh(new THREE.CylinderGeometry(0.32, 0.42, 1.1, 8), stoneMat);
      smokePipe.position.y = domeR * 0.9;
      bldg.add(dome, snowCap, doorway, glow, smokePipe);
      smokeLocal = new THREE.Vector3(0, domeR * 0.9 + 0.6, 0);
      eaveLocal = new THREE.Vector3(0, 2.35, domeR * 0.95);
    } else {
      const r = (slot.isGrand ? 3.85 : 2.95) * Math.min(1.08, slot.scale);
      const h = (slot.isGrand ? 7.8 : 5.9) * Math.min(1.08, slot.scale);
      bldg = buildLavvu(r, h, idx % 2 === 0 ? lavvuTealMat : lavvuCreamMat, slot.isGrand ? 12 : 8);
      smokeLocal = new THREE.Vector3(0, h + 0.5, 0);
      eaveLocal = new THREE.Vector3(0, h * 0.56, r * 0.55);
    }

    bldg.position.set(slot.x, y, slot.z);
    bldg.rotation.y = slot.rotY;
    bldg.updateMatrixWorld(true);
    group.add(bldg);
    chimneyTops.push(smokeLocal.clone().applyMatrix4(bldg.matrixWorld));
    lightAnchors.push(eaveLocal.clone().applyMatrix4(bldg.matrixWorld));
  });

  // 3. Antler-Crown Spirit Lantern Posts
  const lampAnchors: THREE.Vector3[] = [];
  for (const [px, pz] of PERIMETER_LAMP_COORDS) {
    const post = new THREE.Group();
    const py = getTerrainHeight(px, pz);
    post.position.set(px, py, pz);

    const base = new THREE.Mesh(new THREE.CylinderGeometry(0.24, 0.34, 0.45, 7), stoneMat);
    base.position.y = 0.225;
    const pole = new THREE.Mesh(new THREE.CylinderGeometry(0.065, 0.1, 4.1, 7), cedarPoleMat);
    pole.position.y = 2.3;
    pole.castShadow = true;

    const antlers = buildAntlerPair(0.95);
    antlers.position.y = 4.0;
    antlers.rotation.y = Math.atan2(-px, -pz);

    const orb = new THREE.Mesh(
      new THREE.OctahedronGeometry(0.24, 1),
      (Math.round(px + pz) & 1) === 0 ? auroraTealMat : goldGlowMat
    );
    orb.position.y = 4.55;

    const halo = new THREE.Sprite((Math.round(px + pz) & 1) === 0 ? auroraHaloMat : goldHaloMat);
    halo.position.y = 4.55;
    halo.scale.set(2.7, 2.7, 1);

    const band = new THREE.Mesh(new THREE.CylinderGeometry(0.105, 0.11, 0.28, 8), crimsonMat);
    band.position.y = 3.2;

    const pool = new THREE.Mesh(
      new THREE.CircleGeometry(2.6, 14),
      (Math.round(px + pz) & 1) === 0 ? auroraPoolMat : warmPoolMat
    );
    pool.rotation.x = -Math.PI / 2;
    pool.position.y = 0.045;

    post.add(base, pole, antlers, orb, halo, band, pool);
    group.add(post);
    lampAnchors.push(new THREE.Vector3(px, py + 4.25, pz));
  }

  // 4. Sacred Stone Campfire Rings at the Corners
  PERIMETER_BRAZIER_COORDS.forEach(([bx, bz], idx) => {
    const f = new THREE.Group();
    const by = getTerrainHeight(bx, bz);
    f.position.set(bx, by, bz);

    for (let i = 0; i < 8; i++) {
      const a = (i / 8) * Math.PI * 2;
      const rock = new THREE.Mesh(new THREE.DodecahedronGeometry(0.26, 0), stoneMat);
      rock.position.set(Math.cos(a) * 0.72, 0.18, Math.sin(a) * 0.72);
      rock.castShadow = true;
      f.add(rock);
    }

    const flame = new THREE.Mesh(new THREE.ConeGeometry(0.36, 0.96, 6), goldGlowMat);
    flame.position.y = 0.68;
    const halo = new THREE.Sprite(goldHaloMat);
    halo.position.y = 0.92;
    halo.scale.set(3.1, 3.1, 1);
    const pool = new THREE.Mesh(new THREE.CircleGeometry(3.4, 16), warmPoolMat);
    pool.rotation.x = -Math.PI / 2;
    pool.position.y = 0.05;

    f.add(flame, halo, pool);
    group.add(f);
    brazierPositions.push(new THREE.Vector3(bx, by + 0.85, bz));
    animatedFlames.push({ flame, halo, seed: idx * 1.9 + 0.4, baseHalo: 3.1 });
  });

  // 5. Woven Sámi Pennant Strands & Aurora Orbs
  const wirePairs = createCatenaryStrandPairs(lampAnchors, lightAnchors);
  addPennantCatenaries(
    group,
    wirePairs,
    '#2a221d',
    ['#0e7a8c', '#d92638', '#f7c942', '#3ef2b8'],
    ['#46f2b5', '#ffd866', '#67d8ff', '#e49cff'],
    0.105,
    1.08,
    0.07
  );

  // 6. Duodji Craft & Coffee Stalls
  const awningTex = createStripedTexture('#0e7a8c', '#d92638', '#f7c942', true, 9);
  const awningMat = new THREE.MeshStandardMaterial({ map: awningTex, roughness: 0.85 });
  for (const [sx, sz, sRot] of PERIMETER_STALL_COORDS) {
    const stall = new THREE.Group();
    stall.position.set(sx, getTerrainHeight(sx, sz), sz);
    stall.rotation.y = sRot;

    const counter = new THREE.Mesh(new THREE.BoxGeometry(3.4, 1.05, 1.75), cedarPoleMat);
    counter.position.y = 0.525;
    counter.castShadow = true;
    const roof = new THREE.Mesh(new THREE.BoxGeometry(3.9, 0.12, 2.6), awningMat);
    roof.position.set(0, 2.65, 0.08);
    roof.rotation.x = 0.22;
    roof.castShadow = true;
    for (const px of [-1.52, 1.52]) {
      for (const pz of [-0.75, 0.75]) {
        const post = new THREE.Mesh(new THREE.CylinderGeometry(0.06, 0.08, 2.6, 6), cedarPoleMat);
        post.position.set(px, 1.32, pz);
        stall.add(post);
      }
    }
    // Painted Shaman drum hanging on the stall post
    const drum = new THREE.Mesh(new THREE.CylinderGeometry(0.32, 0.32, 0.09, 14), lavvuCreamMat);
    drum.rotation.x = Math.PI / 2;
    drum.position.set(1.2, 1.75, 0.85);
    const pot = new THREE.Mesh(new THREE.CylinderGeometry(0.18, 0.22, 0.42, 10), goldAccentMat);
    pot.position.set(-0.6, 1.28, 0.12);
    const orb = new THREE.Mesh(new THREE.OctahedronGeometry(0.16, 0), auroraTealMat);
    orb.position.set(0, 2.18, 0.35);

    stall.add(counter, roof, drum, pot, orb);
    group.add(stall);
    stall.updateMatrixWorld(true);
    steamSources.push(new THREE.Vector3(-0.6, 1.58, 0.12).applyMatrix4(stall.matrixWorld));
  }

  // 7. Timber & Pelt Benches
  for (const [bx, bz, bRot] of PERIMETER_BENCH_COORDS) {
    const bench = new THREE.Group();
    bench.position.set(bx, getTerrainHeight(bx, bz), bz);
    bench.rotation.y = bRot;
    const seat = new THREE.Mesh(new THREE.CylinderGeometry(0.24, 0.26, 2.2, 7), cedarPoleMat);
    seat.rotation.z = Math.PI / 2;
    seat.position.y = 0.44;
    seat.castShadow = true;
    const pelt = new THREE.Mesh(new THREE.BoxGeometry(1.15, 0.06, 0.42), lavvuCreamMat);
    pelt.position.set(0.2, 0.67, 0);
    for (const lxOff of [-0.75, 0.75]) {
      const leg = new THREE.Mesh(new THREE.CylinderGeometry(0.08, 0.1, 0.44, 6), cedarPoleMat);
      leg.position.set(lxOff, 0.22, 0);
      bench.add(leg);
    }
    bench.add(seat, pelt);
    group.add(bench);
  }

  // 8. Sculpted Reindeer Spirit Totems (replace snowmen!)
  for (const [rx, rz, rRot] of PERIMETER_PROP_COORDS) {
    const totem = new THREE.Group();
    totem.position.set(rx, getTerrainHeight(rx, rz), rz);
    totem.rotation.y = rRot;

    const plinth = new THREE.Mesh(new THREE.CylinderGeometry(0.7, 0.9, 0.35, 8), stoneMat);
    plinth.position.y = 0.175;
    const body = new THREE.Mesh(new THREE.BoxGeometry(0.42, 0.48, 1.2), cedarPoleMat);
    body.position.y = 1.05;
    body.castShadow = true;
    for (const [sx, sz] of [[-0.14, 0.42], [0.14, 0.42], [-0.14, -0.42], [0.14, -0.42]] as [number, number][]) {
      const leg = new THREE.Mesh(new THREE.CylinderGeometry(0.05, 0.04, 0.85, 5), cedarPoleMat);
      leg.position.set(sx, 0.52, sz);
      totem.add(leg);
    }
    const neck = new THREE.Mesh(new THREE.BoxGeometry(0.26, 0.62, 0.28), cedarPoleMat);
    neck.position.set(0, 1.48, 0.52);
    neck.rotation.x = 0.45;
    const head = new THREE.Mesh(new THREE.BoxGeometry(0.24, 0.24, 0.46), antlerMat);
    head.position.set(0, 1.78, 0.72);
    const antlers = buildAntlerPair(0.82);
    antlers.position.set(0, 1.88, 0.64);
    const halo = new THREE.Sprite(auroraHaloMat);
    halo.position.set(0, 2.3, 0.64);
    halo.scale.set(2.0, 2.0, 1);

    totem.add(plinth, body, neck, head, antlers, halo);
    group.add(totem);
  }

  // 9. Distant Fell Lavvu Silhouettes
  const distantLavvus: [number, number, number][] = [
    [-86, -104, 0.58],
    [68, -118, -0.45],
    [-116, -38, 1.15],
    [108, -58, -1.0],
  ];
  for (const [dx, dz, rotY] of distantLavvus) {
    const dy = getBiomeTerrainHeight(dx, dz, 'sami');
    const tent = buildLavvu(2.8, 6.2, lavvuTealMat, 6);
    tent.position.set(dx, dy - 0.2, dz);
    tent.rotation.y = rotY;
    group.add(tent);
  }

  return {
    group,
    chimneyTops,
    brazierPositions,
    steamSources,
    update(elapsed: number) {
      for (const item of animatedFlames) {
        const flicker =
          0.9 +
          Math.sin(elapsed * 7.6 + item.seed) * 0.13 +
          Math.cos(elapsed * 12.9 + item.seed) * 0.08;
        item.flame.scale.set(0.95 + (flicker - 0.9) * 0.4, flicker, 0.95 + (flicker - 0.9) * 0.4);
        item.halo.scale.set(item.baseHalo * flicker, item.baseHalo * flicker, 1);
      }
      if (spiritRings.length >= 2) {
        spiritRings[0].rotation.x = Math.PI * 0.42 + Math.sin(elapsed * 0.7) * 0.22;
        spiritRings[0].rotation.y = elapsed * 0.5;
        spiritRings[1].rotation.x = Math.PI * 0.58 + Math.cos(elapsed * 0.9) * 0.28;
        spiritRings[1].rotation.y = -elapsed * 0.72;
      }
      if (spiritOrb && spiritHalo) {
        const bob = Math.sin(elapsed * 1.6) * 0.22;
        spiritOrb.position.y = 12.6 + bob;
        spiritOrb.rotation.y = elapsed * 0.9;
        const p = 1.0 + Math.sin(elapsed * 2.1) * 0.1;
        spiritHalo.position.y = 12.6 + bob;
        spiritHalo.scale.set(6.4 * p, 6.4 * p, 1);
      }
    },
  };
}
