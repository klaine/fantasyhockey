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
 * Pohjola Sauna Hall — Surroundings for the Nordic Ironblades:
 * - Dark tarred-timber & slate-navy longhouses with carved dragon-prow gables & round shield emblems
 * - Towering Grand Log Sauna & Ironforge Beacon Tower belching steam and roaring flame
 * - Birch-whisk (vihta) & forge-ale market stalls, iron torch standards, runestone cairns & pennant banners
 */
export function createNordicTheme(assets: AssetFactory): ThemeSurroundingsResult {
  const group = new THREE.Group();
  const chimneyTops: THREE.Vector3[] = [];
  const brazierPositions: THREE.Vector3[] = [];
  const steamSources: THREE.Vector3[] = [];
  const lightAnchors: THREE.Vector3[] = [];
  const animatedFlames: { flame: THREE.Mesh; halo: THREE.Sprite; seed: number; baseHalo: number }[] = [];
  let runeHalo: THREE.Sprite | null = null;
  let runeRing: THREE.Mesh | null = null;

  const tarredTimberMat = new THREE.MeshStandardMaterial({
    map: assets.textures.timberColor,
    normalMap: assets.textures.timberNormal,
    normalScale: new THREE.Vector2(1.4, 1.4),
    roughnessMap: assets.textures.timberRoughness,
    color: '#3c3a44',
    roughness: 0.88,
  });
  const warmLogMat = new THREE.MeshStandardMaterial({
    map: assets.textures.timberColor,
    normalMap: assets.textures.timberNormal,
    normalScale: new THREE.Vector2(1.25, 1.25),
    color: '#5a4332',
    roughness: 0.86,
  });
  const slateBlueMat = new THREE.MeshStandardMaterial({
    map: assets.textures.shingleColor,
    normalMap: assets.textures.shingleNormal,
    normalScale: new THREE.Vector2(1.3, 1.3),
    color: '#2c4663',
    roughness: 0.72,
    metalness: 0.14,
  });
  const graniteMat = new THREE.MeshStandardMaterial({
    map: assets.textures.stoneColor,
    normalMap: assets.textures.stoneNormal,
    normalScale: new THREE.Vector2(1.45, 1.45),
    color: '#6b7788',
    roughness: 0.86,
  });
  const snowMat = new THREE.MeshStandardMaterial({
    color: '#d8e6f6',
    map: assets.textures.snowColor,
    normalMap: assets.textures.snowNormal,
    roughness: 0.76,
  });
  const ironMat = new THREE.MeshStandardMaterial({
    color: '#1e2530',
    roughness: 0.34,
    metalness: 0.88,
  });
  const amberAccentMat = new THREE.MeshStandardMaterial({
    color: '#e87d2e',
    roughness: 0.48,
    metalness: 0.25,
  });
  const birchMat = new THREE.MeshStandardMaterial({
    color: '#dce0df',
    roughness: 0.88,
  });
  const windowMat = new THREE.MeshPhysicalMaterial({
    map: assets.textures.windowGlow,
    emissiveMap: assets.textures.windowGlow,
    emissive: '#ff9638',
    emissiveIntensity: 2.0,
    roughness: 0.1,
    metalness: 0.1,
    clearcoat: 0.9,
  });
  const frostRuneMat = new THREE.MeshStandardMaterial({
    color: '#cceeff',
    emissive: '#6ad4ff',
    emissiveIntensity: 2.8,
    roughness: 0.2,
  });
  const flameMat = new THREE.MeshStandardMaterial({
    color: '#fff1b5',
    emissive: '#ff7d24',
    emissiveIntensity: 4.1,
    transparent: true,
    opacity: 0.92,
    roughness: 0.2,
  });
  const emberHaloMat = new THREE.SpriteMaterial({
    map: assets.textures.softGlowSprite,
    color: '#ff9c42',
    transparent: true,
    opacity: 0.8,
    blending: THREE.AdditiveBlending,
    depthWrite: false,
  });
  const frostGlowSpriteMat = new THREE.SpriteMaterial({
    map: assets.textures.softGlowSprite,
    color: '#7cd8ff',
    transparent: true,
    opacity: 0.65,
    blending: THREE.AdditiveBlending,
    depthWrite: false,
  });
  const warmPoolMat = new THREE.MeshBasicMaterial({
    map: assets.textures.softGlowSprite,
    color: '#ff9236',
    transparent: true,
    opacity: 0.26,
    blending: THREE.AdditiveBlending,
    depthWrite: false,
  });

  // 1. Hero Landmark: Grand Pohjola Log Sauna Tower & Ironforge Beacon
  const landmark = new THREE.Group();
  const lx = PERIMETER_LANDMARK_POS.x;
  const lz = PERIMETER_LANDMARK_POS.z;
  landmark.position.set(lx, getTerrainHeight(lx, lz), lz);
  landmark.rotation.y = 0.65;

  const basePlinth = new THREE.Mesh(new THREE.CylinderGeometry(3.2, 3.6, 1.35, 8), graniteMat);
  basePlinth.position.y = 0.675;
  basePlinth.castShadow = true;
  basePlinth.receiveShadow = true;
  landmark.add(basePlinth);

  const lowerTower = new THREE.Mesh(new THREE.CylinderGeometry(2.55, 2.85, 4.2, 8), tarredTimberMat);
  lowerTower.position.y = 3.45;
  lowerTower.castShadow = true;
  lowerTower.receiveShadow = true;
  landmark.add(lowerTower);

  // Iron reinforcing bands around the sauna tower
  for (const by of [2.1, 3.8, 5.2]) {
    const band = new THREE.Mesh(new THREE.TorusGeometry(2.74 - (by - 2.1) * 0.06, 0.1, 6, 8), ironMat);
    band.rotation.x = Math.PI / 2;
    band.position.y = by;
    landmark.add(band);
  }

  // Glowing narrow forge windows around the tower
  for (let i = 0; i < 6; i++) {
    const a = (i / 6) * Math.PI * 2;
    const win = new THREE.Mesh(new THREE.BoxGeometry(0.66, 1.15, 0.16), windowMat);
    win.position.set(Math.sin(a) * 2.66, 3.7, Math.cos(a) * 2.66);
    win.rotation.y = a;
    landmark.add(win);
  }

  // Overhanging upper lookout deck with slate-blue shingled skirt roof
  const skirtRoof = new THREE.Mesh(new THREE.ConeGeometry(3.9, 2.2, 8), slateBlueMat);
  skirtRoof.position.y = 6.2;
  skirtRoof.castShadow = true;
  landmark.add(skirtRoof);

  const upperCore = new THREE.Mesh(new THREE.CylinderGeometry(1.72, 1.9, 3.6, 8), warmLogMat);
  upperCore.position.y = 8.0;
  upperCore.castShadow = true;
  landmark.add(upperCore);

  // Four timber corner pillars supporting the open iron beacon canopy
  for (let i = 0; i < 4; i++) {
    const a = (i / 4) * Math.PI * 2 + Math.PI / 4;
    const post = new THREE.Mesh(new THREE.BoxGeometry(0.28, 3.2, 0.28), ironMat);
    post.position.set(Math.cos(a) * 1.65, 11.1, Math.sin(a) * 1.65);
    post.castShadow = true;
    landmark.add(post);
  }

  // Open Iron Beacon Bowl blazing at the summit!
  const beaconBowl = new THREE.Mesh(new THREE.CylinderGeometry(1.55, 0.92, 1.05, 8), ironMat);
  beaconBowl.position.y = 10.2;
  beaconBowl.castShadow = true;
  landmark.add(beaconBowl);

  const beaconFlame = new THREE.Mesh(new THREE.ConeGeometry(1.05, 2.5, 7), flameMat);
  beaconFlame.position.y = 11.75;
  landmark.add(beaconFlame);

  const beaconHalo = new THREE.Sprite(emberHaloMat);
  beaconHalo.position.y = 11.9;
  beaconHalo.scale.set(6.5, 6.5, 1);
  landmark.add(beaconHalo);
  animatedFlames.push({ flame: beaconFlame, halo: beaconHalo, seed: 0.4, baseHalo: 6.5 });

  // Sauna steam stone chimney rising off the side
  const towerChimney = new THREE.Mesh(new THREE.BoxGeometry(1.15, 7.6, 1.15), graniteMat);
  towerChimney.position.set(2.55, 4.9, -1.35);
  towerChimney.castShadow = true;
  landmark.add(towerChimney);

  const saunaCap = new THREE.Mesh(new THREE.BoxGeometry(1.42, 0.26, 1.42), ironMat);
  saunaCap.position.set(2.55, 8.8, -1.35);
  landmark.add(saunaCap);

  // Two steaming cedar soaking tubs (palju) beside the tower
  for (const [tx, tz] of [[-3.3, 1.8], [1.9, 3.1]] as [number, number][]) {
    const tub = new THREE.Mesh(new THREE.CylinderGeometry(1.05, 0.98, 0.92, 14), warmLogMat);
    tub.position.set(tx, 0.46, tz);
    tub.castShadow = true;
    const hoop = new THREE.Mesh(new THREE.TorusGeometry(1.04, 0.045, 6, 14), ironMat);
    hoop.rotation.x = Math.PI / 2;
    hoop.position.set(tx, 0.68, tz);
    const water = new THREE.Mesh(
      new THREE.CircleGeometry(0.95, 14),
      new THREE.MeshPhysicalMaterial({ color: '#3b8ea8', roughness: 0.08, clearcoat: 1.0 })
    );
    water.rotation.x = -Math.PI / 2;
    water.position.set(tx, 0.89, tz);
    landmark.add(tub, hoop, water);
    landmark.updateMatrixWorld(true);
    steamSources.push(new THREE.Vector3(tx, 1.05, tz).applyMatrix4(landmark.matrixWorld));
  }

  // Stacked birch firewood shelter beside the landmark
  const woodPile = new THREE.Group();
  woodPile.position.set(-2.9, 0.35, -1.9);
  for (let r = 0; r < 3; r++) {
    for (let c = 0; c < 4 - r; c++) {
      const log = new THREE.Mesh(new THREE.CylinderGeometry(0.14, 0.14, 1.25, 6), birchMat);
      log.rotation.z = Math.PI / 2;
      log.position.set(0, r * 0.24, (c - (3 - r) * 0.5) * 0.3);
      woodPile.add(log);
    }
  }
  landmark.add(woodPile);

  // Subtle floating frost-compass ring around the upper beacon
  runeRing = new THREE.Mesh(new THREE.TorusGeometry(2.15, 0.045, 6, 24), frostRuneMat);
  runeRing.rotation.x = Math.PI / 2;
  runeRing.position.y = 10.6;
  landmark.add(runeRing);

  runeHalo = new THREE.Sprite(frostGlowSpriteMat);
  runeHalo.position.y = 10.6;
  runeHalo.scale.set(4.5, 4.5, 1);
  landmark.add(runeHalo);

  group.add(landmark);
  landmark.updateMatrixWorld(true);
  chimneyTops.push(new THREE.Vector3(2.55, 9.0, -1.35).applyMatrix4(landmark.matrixWorld));
  brazierPositions.push(new THREE.Vector3(0, 11.4, 0).applyMatrix4(landmark.matrixWorld));

  // 2. Tarred-Pine Nordic Longhouses & Sauna Lodges around the perimeter
  const buildLonghouse = (scale: number, isGrand: boolean): { mesh: THREE.Group; chimneyLocal: THREE.Vector3; eaveLocal: THREE.Vector3 } => {
    const h = new THREE.Group();
    const w = (isGrand ? 7.8 : 6.6) * Math.min(1.1, scale);
    const d = (isGrand ? 5.6 : 4.8) * Math.min(1.1, scale);
    const wallH = isGrand ? 3.8 : 3.0;
    const roofH = isGrand ? 3.6 : 2.9;

    const stoneBase = new THREE.Mesh(new THREE.BoxGeometry(w + 0.4, 0.85, d + 0.4), graniteMat);
    stoneBase.position.y = 0.425;
    stoneBase.castShadow = true;
    stoneBase.receiveShadow = true;
    h.add(stoneBase);

    const walls = new THREE.Mesh(new THREE.BoxGeometry(w, wallH, d), isGrand ? warmLogMat : tarredTimberMat);
    walls.position.y = 0.85 + wallH / 2;
    walls.castShadow = true;
    walls.receiveShadow = true;
    h.add(walls);

    // Gable wall prism
    const gableShape = new THREE.Shape();
    gableShape.moveTo(-w / 2, 0);
    gableShape.lineTo(w / 2, 0);
    gableShape.lineTo(0, roofH);
    gableShape.closePath();
    const gableGeo = new THREE.ExtrudeGeometry(gableShape, { depth: d, bevelEnabled: false });
    gableGeo.translate(0, 0, -d / 2);
    const gable = new THREE.Mesh(gableGeo, tarredTimberMat);
    gable.position.y = 0.85 + wallH;
    gable.castShadow = true;
    h.add(gable);

    // Steep slate-blue shingled roof slopes with snow ridge
    const halfSpan = w / 2 + 0.85;
    const slopeLen = Math.hypot(halfSpan, roofH);
    const slopeAngle = Math.atan2(roofH, halfSpan);
    const roofD = d + 1.65;
    for (const side of [-1, 1]) {
      const slope = new THREE.Mesh(new THREE.BoxGeometry(slopeLen + 0.25, 0.24, roofD), slateBlueMat);
      slope.position.set(side * (halfSpan * 0.48), 0.85 + wallH + roofH * 0.5, 0);
      slope.rotation.z = -side * slopeAngle;
      slope.castShadow = true;
      slope.receiveShadow = true;
      h.add(slope);

      const snowCap = new THREE.Mesh(new THREE.BoxGeometry(slopeLen * 0.78, 0.16, roofD * 0.94), snowMat);
      snowCap.position.set(side * (halfSpan * 0.44), 0.85 + wallH + roofH * 0.54 + 0.18, 0);
      snowCap.rotation.z = -side * slopeAngle;
      h.add(snowCap);
    }

    // Signature Nordic crossed-horn / dragon-prow ridge finials
    for (const gz of [-roofD / 2 + 0.08, roofD / 2 - 0.08]) {
      for (const side of [-1, 1]) {
        const finial = new THREE.Mesh(new THREE.BoxGeometry(0.18, 1.35, 0.14), ironMat);
        finial.position.set(side * 0.34, 0.85 + wallH + roofH + 0.32, gz);
        finial.rotation.z = -side * 0.58;
        h.add(finial);
      }
    }

    // Glowing forge-amber windows
    const frontZ = d / 2 + 0.05;
    for (const wx of [-w * 0.3, w * 0.3]) {
      const win = new THREE.Mesh(new THREE.PlaneGeometry(1.0, 1.05), windowMat);
      win.position.set(wx, 0.85 + wallH * 0.52, frontZ + 0.04);
      const frame = new THREE.Mesh(new THREE.BoxGeometry(1.22, 1.26, 0.14), ironMat);
      frame.position.set(wx, 0.85 + wallH * 0.52, frontZ - 0.02);
      h.add(frame, win);
    }
    // Gable window
    const topWin = new THREE.Mesh(new THREE.PlaneGeometry(0.88, 0.92), windowMat);
    topWin.position.set(0, 0.85 + wallH + roofH * 0.38, frontZ + 0.04);
    h.add(topWin);

    // Heavy iron-banded front door + round Nordic painted shield emblem (replaces wreath!)
    const door = new THREE.Mesh(new THREE.BoxGeometry(1.2, 2.05, 0.14), warmLogMat);
    door.position.set(0, 0.85 + 1.02, frontZ + 0.02);
    const shield = new THREE.Mesh(new THREE.CylinderGeometry(0.42, 0.42, 0.09, 12), slateBlueMat);
    shield.rotation.x = Math.PI / 2;
    shield.position.set(0, 0.85 + 1.48, frontZ + 0.14);
    const shieldBoss = new THREE.Mesh(new THREE.SphereGeometry(0.14, 8, 8), amberAccentMat);
    shieldBoss.position.set(0, 0.85 + 1.48, frontZ + 0.19);
    const shieldRim = new THREE.Mesh(new THREE.TorusGeometry(0.42, 0.045, 6, 14), ironMat);
    shieldRim.position.set(0, 0.85 + 1.48, frontZ + 0.15);
    h.add(door, shield, shieldBoss, shieldRim);

    // Warm ground spill
    const spill = new THREE.Mesh(new THREE.CircleGeometry(w * 0.55, 16), warmPoolMat);
    spill.rotation.x = -Math.PI / 2;
    spill.position.set(0, 0.05, frontZ + 1.6);
    h.add(spill);

    // Heavy granite sauna chimney
    const chH = roofH + 1.5;
    const chX = w * 0.25;
    const chZ = -d * 0.16;
    const chimney = new THREE.Mesh(new THREE.BoxGeometry(1.05, chH, 1.05), graniteMat);
    chimney.position.set(chX, 0.85 + wallH + chH * 0.42, chZ);
    chimney.castShadow = true;
    const cap = new THREE.Mesh(new THREE.BoxGeometry(1.28, 0.2, 1.28), ironMat);
    cap.position.set(chX, 0.85 + wallH + chH * 0.92, chZ);
    h.add(chimney, cap);

    // Twin hanging amber lanterns on the facade
    for (const sx of [-w * 0.42, w * 0.42]) {
      const lan = new THREE.Mesh(new THREE.BoxGeometry(0.24, 0.34, 0.24), windowMat);
      lan.position.set(sx, 0.85 + wallH * 0.88, frontZ + 0.38);
      h.add(lan);
    }

    return {
      mesh: h,
      chimneyLocal: new THREE.Vector3(chX, 0.85 + wallH + chH * 0.98, chZ),
      eaveLocal: new THREE.Vector3(0, 0.85 + wallH + 0.15, frontZ + 0.7),
    };
  };

  PERIMETER_BUILDING_SLOTS.forEach((slot) => {
    const built = buildLonghouse(slot.scale, !!slot.isGrand);
    const y = getTerrainHeight(slot.x, slot.z) - 0.14;
    built.mesh.position.set(slot.x, y, slot.z);
    built.mesh.rotation.y = slot.rotY;
    built.mesh.updateMatrixWorld(true);
    group.add(built.mesh);
    chimneyTops.push(built.chimneyLocal.clone().applyMatrix4(built.mesh.matrixWorld));
    lightAnchors.push(built.eaveLocal.clone().applyMatrix4(built.mesh.matrixWorld));
  });

  // 3. Iron Forge Torch Posts around the rink walkways
  const lampAnchors: THREE.Vector3[] = [];
  const poleGeo = new THREE.CylinderGeometry(0.08, 0.13, 4.1, 6);
  const lampBaseGeo = new THREE.CylinderGeometry(0.22, 0.34, 0.55, 6);
  const cageGeo = new THREE.CylinderGeometry(0.28, 0.16, 0.46, 6);
  const torchFlameGeo = new THREE.ConeGeometry(0.18, 0.55, 6);
  const lampPoolGeo = new THREE.CircleGeometry(2.6, 14);

  for (const [lxPos, lzPos] of PERIMETER_LAMP_COORDS) {
    const post = new THREE.Group();
    const py = getTerrainHeight(lxPos, lzPos);
    post.position.set(lxPos, py, lzPos);

    const base = new THREE.Mesh(lampBaseGeo, graniteMat);
    base.position.y = 0.275;
    base.castShadow = true;
    const pole = new THREE.Mesh(poleGeo, ironMat);
    pole.position.y = 2.4;
    pole.castShadow = true;
    const cage = new THREE.Mesh(cageGeo, ironMat);
    cage.position.y = 4.55;
    const flame = new THREE.Mesh(torchFlameGeo, flameMat);
    flame.position.y = 4.92;
    const halo = new THREE.Sprite(emberHaloMat);
    halo.position.y = 4.82;
    halo.scale.set(2.5, 2.5, 1);
    const banner = new THREE.Mesh(new THREE.BoxGeometry(0.36, 0.95, 0.04), slateBlueMat);
    banner.position.set(0.28, 3.55, 0);
    const trim = new THREE.Mesh(new THREE.BoxGeometry(0.38, 0.14, 0.05), amberAccentMat);
    trim.position.set(0.28, 3.16, 0);
    const pool = new THREE.Mesh(lampPoolGeo, warmPoolMat);
    pool.rotation.x = -Math.PI / 2;
    pool.position.y = 0.045;

    post.add(base, pole, cage, flame, halo, banner, trim, pool);
    group.add(post);
    lampAnchors.push(new THREE.Vector3(lxPos, py + 4.35, lzPos));
    animatedFlames.push({ flame, halo, seed: lxPos * 0.3 + lzPos * 0.2, baseHalo: 2.5 });
  }

  // 4. Square Iron Forge Braziers at the plaza corners
  PERIMETER_BRAZIER_COORDS.forEach(([bx, bz], idx) => {
    const b = new THREE.Group();
    const by = getTerrainHeight(bx, bz);
    b.position.set(bx, by, bz);

    const plinth = new THREE.Mesh(new THREE.BoxGeometry(1.18, 0.45, 1.18), graniteMat);
    plinth.position.y = 0.225;
    plinth.castShadow = true;
    const pit = new THREE.Mesh(new THREE.BoxGeometry(1.02, 0.52, 1.02), ironMat);
    pit.position.y = 0.68;
    pit.castShadow = true;
    const flame = new THREE.Mesh(new THREE.ConeGeometry(0.4, 1.05, 6), flameMat);
    flame.position.y = 1.32;
    const halo = new THREE.Sprite(emberHaloMat);
    halo.position.y = 1.32;
    halo.scale.set(3.2, 3.2, 1);
    const pool = new THREE.Mesh(new THREE.CircleGeometry(3.4, 16), warmPoolMat);
    pool.rotation.x = -Math.PI / 2;
    pool.position.y = 0.05;

    b.add(plinth, pit, flame, halo, pool);
    group.add(b);
    brazierPositions.push(new THREE.Vector3(bx, by + 1.25, bz));
    animatedFlames.push({ flame, halo, seed: idx * 2.4 + 1.0, baseHalo: 3.2 });
  });

  // 5. Steel-wire Catenaries with Navy / Frost / Forge-Amber Pennants
  const wirePairs = createCatenaryStrandPairs(lampAnchors, lightAnchors);
  addPennantCatenaries(
    group,
    wirePairs,
    '#1b232e',
    ['#283d54', '#e87d2e', '#d6e4f2', '#395575'],
    ['#ffae52', '#ffd28a', '#7cd8ff'],
    0.095,
    1.12,
    0.062
  );

  // 6. Nordic Market Stalls (Birch-Whisk & Forge-Ale)
  const awningTex = createStripedTexture('#243850', '#d8dee6', '#d87028', true, 9);
  const awningMat = new THREE.MeshStandardMaterial({ map: awningTex, roughness: 0.85 });
  for (const [sx, sz, sRot] of PERIMETER_STALL_COORDS) {
    const stall = new THREE.Group();
    stall.position.set(sx, getTerrainHeight(sx, sz), sz);
    stall.rotation.y = sRot;

    const counter = new THREE.Mesh(new THREE.BoxGeometry(3.5, 1.12, 1.8), tarredTimberMat);
    counter.position.y = 0.56;
    counter.castShadow = true;
    const roof = new THREE.Mesh(new THREE.BoxGeometry(4.0, 0.14, 2.7), awningMat);
    roof.position.set(0, 2.74, 0.08);
    roof.rotation.x = 0.22;
    roof.castShadow = true;
    for (const px of [-1.55, 1.55]) {
      for (const pz of [-0.78, 0.78]) {
        const post = new THREE.Mesh(new THREE.BoxGeometry(0.15, 2.55, 0.15), ironMat);
        post.position.set(px, 1.32, pz);
        stall.add(post);
      }
    }
    const barrel = new THREE.Mesh(new THREE.CylinderGeometry(0.36, 0.38, 0.84, 10), warmLogMat);
    barrel.position.set(2.15, 0.42, 0.2);
    const kettle = new THREE.Mesh(new THREE.SphereGeometry(0.28, 10, 8), ironMat);
    kettle.position.set(-0.65, 1.35, 0.15);
    const lamp = new THREE.Mesh(new THREE.BoxGeometry(0.24, 0.32, 0.24), windowMat);
    lamp.position.set(0, 2.24, 0.35);

    stall.add(counter, roof, barrel, kettle, lamp);
    group.add(stall);
    stall.updateMatrixWorld(true);
    steamSources.push(new THREE.Vector3(-0.65, 1.65, 0.15).applyMatrix4(stall.matrixWorld));
  }

  // 7. Rugged Timber Benches
  for (const [bx, bz, bRot] of PERIMETER_BENCH_COORDS) {
    const bench = new THREE.Group();
    bench.position.set(bx, getTerrainHeight(bx, bz), bz);
    bench.rotation.y = bRot;
    const seat = new THREE.Mesh(new THREE.BoxGeometry(2.3, 0.12, 0.56), warmLogMat);
    seat.position.y = 0.48;
    seat.castShadow = true;
    for (const lxOff of [-0.88, 0.88]) {
      const leg = new THREE.Mesh(new THREE.BoxGeometry(0.18, 0.48, 0.48), graniteMat);
      leg.position.set(lxOff, 0.24, 0);
      bench.add(leg);
    }
    const snowTop = new THREE.Mesh(new THREE.BoxGeometry(0.8, 0.05, 0.4), snowMat);
    snowTop.position.set(-0.55, 0.56, 0);
    bench.add(seat, snowTop);
    group.add(bench);
  }

  // 8. Carved Nordic Runestone Monuments (replace snowmen!)
  for (const [rx, rz, rRot] of PERIMETER_PROP_COORDS) {
    const mon = new THREE.Group();
    mon.position.set(rx, getTerrainHeight(rx, rz), rz);
    mon.rotation.y = rRot;

    const stone = new THREE.Mesh(new THREE.DodecahedronGeometry(0.85, 0), graniteMat);
    stone.scale.set(0.95, 2.05, 0.52);
    stone.position.y = 1.15;
    stone.castShadow = true;

    const rune = new THREE.Mesh(new THREE.BoxGeometry(0.12, 1.35, 0.48), frostRuneMat);
    rune.position.set(0, 1.18, 0.04);
    const crossRune = new THREE.Mesh(new THREE.BoxGeometry(0.62, 0.1, 0.48), frostRuneMat);
    crossRune.position.set(0, 1.48, 0.04);

    const halo = new THREE.Sprite(frostGlowSpriteMat);
    halo.position.set(0, 1.25, 0.12);
    halo.scale.set(2.4, 2.4, 1);

    mon.add(stone, rune, crossRune, halo);
    group.add(mon);
  }

  // 9. Distant Nordic Watchtower Silhouettes on the Fells
  const distantTowers: [number, number, number][] = [
    [-86, -104, 0.58],
    [68, -118, -0.45],
    [-116, -38, 1.15],
    [108, -58, -1.0],
  ];
  for (const [dx, dz, rotY] of distantTowers) {
    const dy = getBiomeTerrainHeight(dx, dz, 'nordic');
    const tower = new THREE.Group();
    tower.position.set(dx, dy - 0.3, dz);
    tower.rotation.y = rotY;
    const shaft = new THREE.Mesh(new THREE.CylinderGeometry(1.8, 2.3, 6.2, 6), graniteMat);
    shaft.position.y = 3.1;
    const roof = new THREE.Mesh(new THREE.ConeGeometry(2.6, 2.8, 6), slateBlueMat);
    roof.position.y = 7.4;
    const slit = new THREE.Mesh(new THREE.BoxGeometry(0.8, 1.1, 0.2), windowMat);
    slit.position.set(0, 4.6, 1.9);
    tower.add(shaft, roof, slit);
    group.add(tower);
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
          Math.sin(elapsed * 8.0 + item.seed) * 0.12 +
          Math.cos(elapsed * 13.8 + item.seed) * 0.08;
        item.flame.scale.set(0.94 + (flicker - 0.9) * 0.45, flicker, 0.94 + (flicker - 0.9) * 0.45);
        item.flame.rotation.y = elapsed * 2.1 + item.seed;
        item.halo.scale.set(item.baseHalo * flicker, item.baseHalo * flicker, 1);
      }
      if (runeRing) {
        runeRing.rotation.z = elapsed * 0.35;
        runeRing.position.y = 10.6 + Math.sin(elapsed * 1.4) * 0.14;
      }
      if (runeHalo) {
        const p = 1.0 + Math.sin(elapsed * 2.0) * 0.08;
        runeHalo.scale.set(4.5 * p, 4.5 * p, 1);
      }
    },
  };
}
