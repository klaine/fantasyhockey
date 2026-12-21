import * as THREE from 'three';
import type { TeamId } from '../../config/teams';
import type { AssetFactory } from '../../core/AssetFactory';
import { getBiomeTerrainHeight } from '../Terrain';

export interface TerrainLandformsResult {
  group: THREE.Group;
  update: (elapsed: number) => void;
}

function seededRand(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a |= 0;
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/**
 * Builds natural outer landscape features (fjords, ice floes, sea stacks, glacial mirror lakes,
 * standing stones, bog marsh water, glowing slime pools, jagged crags, and exposed root arches)
 * placed strictly outside the village building ring while keeping the SE camera corridor clear!
 */
export function createTerrainLandforms(
  biome: Exclude<TeamId, 'santa'>,
  assets: AssetFactory
): TerrainLandformsResult {
  const group = new THREE.Group();
  const animatedFlotsam: { obj: THREE.Object3D; baseY: number; phase: number; amp: number }[] = [];
  const pulsingMats: { mat: THREE.MeshStandardMaterial; base: number; amp: number; speed: number }[] = [];

  if (biome === 'nordic') {
    const rand = seededRand(401);

    // 1. Reflective icy dark Nordic fjord cove filling the carved northern basin
    const fjordMat = new THREE.MeshPhysicalMaterial({
      color: '#0c2436',
      roughness: 0.14,
      metalness: 0.15,
      clearcoat: 1.0,
      clearcoatRoughness: 0.08,
      reflectivity: 0.95,
    });
    const fjordWater = new THREE.Mesh(new THREE.CircleGeometry(108, 40), fjordMat);
    fjordWater.rotation.x = -Math.PI / 2;
    fjordWater.position.set(0, -0.32, -88);
    fjordWater.scale.set(1.18, 0.72, 1.0);
    group.add(fjordWater);

    // 2. Drifting polygonal pale sea-ice floes across the fjord cove
    const floeMat = new THREE.MeshStandardMaterial({
      color: '#d4e8f7',
      map: assets.textures.snowColor,
      normalMap: assets.textures.snowNormal,
      roughness: 0.56,
      metalness: 0.06,
    });
    for (let i = 0; i < 24; i++) {
      const fx = (rand() - 0.5) * 140;
      const fz = -48 - rand() * 88;
      const r = 1.9 + rand() * 4.2;
      const floe = new THREE.Mesh(new THREE.CylinderGeometry(r, r * 1.12, 0.24, 6), floeMat);
      floe.position.set(fx, -0.22, fz);
      floe.rotation.y = rand() * Math.PI * 2;
      floe.scale.set(1.0 + rand() * 0.55, 1, 0.75 + rand() * 0.55);
      floe.receiveShadow = true;
      group.add(floe);
      animatedFlotsam.push({ obj: floe, baseY: -0.22, phase: rand() * Math.PI * 2, amp: 0.045 });
    }

    // 3. Layered angular basalt sea stacks & fjord cliff buttresses
    const basaltMat = new THREE.MeshStandardMaterial({
      map: assets.textures.stoneColor,
      normalMap: assets.textures.stoneNormal,
      normalScale: new THREE.Vector2(1.5, 1.5),
      color: '#344152',
      roughness: 0.86,
      metalness: 0.08,
    });
    const capSnowMat = new THREE.MeshStandardMaterial({
      color: '#dae8f7',
      map: assets.textures.snowColor,
      roughness: 0.74,
    });

    const stackGeo = new THREE.CylinderGeometry(0.62, 1.18, 1.0, 6);
    const capGeo = new THREE.CylinderGeometry(0.55, 0.68, 0.14, 6);
    const stackSpecs: { x: number; z: number; rx: number; h: number; rz: number }[] = [];

    // Ring of craggy slate buttresses on north, west & east horizons (keep SE camera open!)
    const ringCount = 26;
    for (let i = 0; i < ringCount; i++) {
      const a = (i / ringCount) * Math.PI * 2;
      // Skip SE camera corridor around angle +0.82 rad
      if (Math.abs(Math.atan2(Math.sin(a - 0.82), Math.cos(a - 0.82))) < 0.5) continue;
      const rad = 112 + rand() * 68;
      const sx = Math.cos(a) * rad * 1.08;
      const sz = Math.sin(a) * rad * 0.92;
      stackSpecs.push({
        x: sx,
        z: sz,
        rx: 7.5 + rand() * 9.5,
        h: 22 + rand() * 34,
        rz: 7.5 + rand() * 9.5,
      });
    }
    // Closer rocky basalt outcrops framing the shoreline shoulders
    for (const [ox, oz, s] of [
      [-52, -32, 1.1],
      [54, -34, 1.2],
      [-58, 18, 0.95],
      [60, -14, 1.05],
      [-28, -56, 1.3],
      [34, -58, 1.25],
    ] as [number, number, number][]) {
      stackSpecs.push({ x: ox, z: oz, rx: 4.5 * s, h: 7.5 * s, rz: 4.2 * s });
    }

    const stackInst = new THREE.InstancedMesh(stackGeo, basaltMat, stackSpecs.length);
    const capInst = new THREE.InstancedMesh(capGeo, capSnowMat, stackSpecs.length);
    stackInst.castShadow = true;
    stackInst.receiveShadow = true;
    const dummy = new THREE.Object3D();

    stackSpecs.forEach((st, i) => {
      const gy = getBiomeTerrainHeight(st.x, st.z, 'nordic');
      dummy.position.set(st.x, gy + st.h * 0.36, st.z);
      dummy.rotation.set((rand() - 0.5) * 0.14, rand() * Math.PI, (rand() - 0.5) * 0.14);
      dummy.scale.set(st.rx, st.h, st.rz);
      dummy.updateMatrix();
      stackInst.setMatrixAt(i, dummy.matrix);

      dummy.position.set(st.x, gy + st.h * 0.85, st.z);
      dummy.scale.set(st.rx * 0.98, 1.6 + rand() * 1.4, st.rz * 0.98);
      dummy.updateMatrix();
      capInst.setMatrixAt(i, dummy.matrix);
    });
    stackInst.instanceMatrix.needsUpdate = true;
    capInst.instanceMatrix.needsUpdate = true;
    group.add(stackInst, capInst);

    // 4. Timber shoreline mooring pilings peeking out of the northern cove
    const pilingMat = new THREE.MeshStandardMaterial({
      map: assets.textures.timberColor,
      color: '#40342b',
      roughness: 0.92,
    });
    for (let i = 0; i < 10; i++) {
      const px = -22 + i * 5.2;
      const pz = -48 - Math.sin(i * 0.7) * 4.5;
      const piling = new THREE.Mesh(new THREE.CylinderGeometry(0.28, 0.34, 3.6, 6), pilingMat);
      piling.position.set(px, 0.45, pz);
      piling.rotation.z = (rand() - 0.5) * 0.12;
      piling.castShadow = true;
      group.add(piling);
    }
  } else if (biome === 'sami') {
    const rand = seededRand(707);

    // 1. Crystalline frozen glacial mirror lakes flanking the NW & NE tundra basins
    const mirrorIceMat = new THREE.MeshPhysicalMaterial({
      color: '#1b6f82',
      emissive: '#0c3b4a',
      emissiveIntensity: 0.42,
      roughness: 0.05,
      metalness: 0.25,
      clearcoat: 1.0,
      clearcoatRoughness: 0.03,
      reflectivity: 1.0,
    });

    for (const [lx, lz, rx, rz] of [
      [-62, -52, 34, 24],
      [66, -50, 36, 24],
    ] as [number, number, number, number][]) {
      const lake = new THREE.Mesh(new THREE.CircleGeometry(1, 32), mirrorIceMat);
      lake.rotation.x = -Math.PI / 2;
      lake.position.set(lx, -0.08, lz);
      lake.scale.set(rx, rz, 1);
      group.add(lake);
    }

    // 2. Faceted translucent glacial ice spires clustered around the lakes & outer ridges
    const iceSpireMat = new THREE.MeshPhysicalMaterial({
      color: '#88eefc',
      emissive: '#1e8a9c',
      emissiveIntensity: 0.48,
      roughness: 0.12,
      metalness: 0.1,
      clearcoat: 1.0,
      transparent: true,
      opacity: 0.86,
    });
    const spireGeo = new THREE.ConeGeometry(1.0, 1.0, 5);
    const spireSpecs: { x: number; z: number; r: number; h: number; tilt: number }[] = [];

    for (let i = 0; i < 42; i++) {
      const a = (i / 42) * Math.PI * 2;
      if (Math.abs(Math.atan2(Math.sin(a - 0.82), Math.cos(a - 0.82))) < 0.48) continue;
      const rad = i < 20 ? 52 + rand() * 34 : 96 + rand() * 68;
      spireSpecs.push({
        x: Math.cos(a) * rad * 1.12,
        z: Math.sin(a) * rad * 0.9,
        r: 1.2 + rand() * 2.8,
        h: i < 20 ? 4.5 + rand() * 8.5 : 10 + rand() * 19,
        tilt: (rand() - 0.5) * 0.34,
      });
    }

    const spireInst = new THREE.InstancedMesh(spireGeo, iceSpireMat, spireSpecs.length);
    const dummy = new THREE.Object3D();
    spireSpecs.forEach((sp, i) => {
      const gy = getBiomeTerrainHeight(sp.x, sp.z, 'sami');
      dummy.position.set(sp.x, gy + sp.h * 0.42, sp.z);
      dummy.rotation.set((rand() - 0.5) * 0.25, rand() * Math.PI * 2, sp.tilt);
      dummy.scale.set(sp.r, sp.h, sp.r * (0.75 + rand() * 0.45));
      dummy.updateMatrix();
      spireInst.setMatrixAt(i, dummy.matrix);
    });
    spireInst.instanceMatrix.needsUpdate = true;
    group.add(spireInst);

    // 3. Sacred towering Seita standing-stone monoliths along the open tundra shoulders
    const seitaMat = new THREE.MeshStandardMaterial({
      map: assets.textures.stoneColor,
      normalMap: assets.textures.stoneNormal,
      color: '#6b7e84',
      roughness: 0.88,
    });
    const runeMat = new THREE.MeshStandardMaterial({
      color: '#9cffea',
      emissive: '#3ef2b8',
      emissiveIntensity: 2.0,
      roughness: 0.2,
    });
    pulsingMats.push({ mat: runeMat, base: 1.9, amp: 0.65, speed: 1.3 });

    for (const [mx, mz, h] of [
      [-46, -24, 6.2],
      [48, -26, 6.8],
      [-42, 24, 5.4],
      [-18, -46, 7.6],
      [22, -48, 7.2],
      [-78, -14, 8.8],
      [78, -12, 9.2],
    ] as [number, number, number][]) {
      const gy = getBiomeTerrainHeight(mx, mz, 'sami');
      const stone = new THREE.Mesh(new THREE.DodecahedronGeometry(1.4, 0), seitaMat);
      stone.scale.set(0.85, h * 0.55, 0.52);
      stone.position.set(mx, gy + h * 0.36, mz);
      stone.rotation.y = Math.atan2(-mx, -mz);
      stone.castShadow = true;

      const band = new THREE.Mesh(new THREE.TorusGeometry(0.95, 0.06, 6, 12), runeMat);
      band.position.set(mx, gy + h * 0.44, mz);
      band.rotation.x = Math.PI / 2;
      group.add(stone, band);
    }
  } else {
    // trolls: dark murky peat-marsh moat, glowing lime slime pools, jagged mossy crags & exposed roots!
    const rand = seededRand(909);

    // 1. Dark murky reflective swamp water sheet wrapping the outer bog crater floor
    const bogWaterMat = new THREE.MeshPhysicalMaterial({
      color: '#1b2e16',
      roughness: 0.16,
      metalness: 0.1,
      clearcoat: 0.95,
      clearcoatRoughness: 0.12,
    });
    const bogShape = new THREE.Shape();
    bogShape.absellipse(0, 0, 120, 92, 0, Math.PI * 2, false, 0);
    const innerHole = new THREE.Path();
    innerHole.absellipse(0, 0, 50, 32, 0, Math.PI * 2, true, 0);
    bogShape.holes.push(innerHole);
    const bogGeo = new THREE.ShapeGeometry(bogShape, 40);
    bogGeo.rotateX(-Math.PI / 2);
    const bogWater = new THREE.Mesh(bogGeo, bogWaterMat);
    bogWater.position.y = 0.02;
    group.add(bogWater);

    // 2. Pulsing glowing lime-green swamp-gas rim pools tucked around the marsh banks
    const slimePoolMat = new THREE.MeshStandardMaterial({
      color: '#9cf52c',
      emissive: '#76db18',
      emissiveIntensity: 1.55,
      roughness: 0.14,
      transparent: true,
      opacity: 0.88,
    });
    pulsingMats.push({ mat: slimePoolMat, base: 1.55, amp: 0.45, speed: 1.7 });

    const poolCoords: [number, number, number][] = [
      [-48, -28, 6.2],
      [49, -30, 6.8],
      [-54, 6, 5.4],
      [56, -8, 5.8],
      [-26, -38, 6.4],
      [18, -40, 7.0],
      [-32, 34, 5.5],
      [4, 38, 5.2],
    ];
    for (const [px, pz, pr] of poolCoords) {
      const pool = new THREE.Mesh(new THREE.CircleGeometry(pr, 16), slimePoolMat);
      pool.rotation.x = -Math.PI / 2;
      pool.position.set(px, 0.06, pz);
      pool.scale.set(1.25, 0.85, 1);
      group.add(pool);
    }

    // 3. Jagged mossy limestone/basalt crater-wall spires ringing the bog hollow
    const cragMat = new THREE.MeshStandardMaterial({
      map: assets.textures.stoneColor,
      normalMap: assets.textures.stoneNormal,
      color: '#485239',
      roughness: 0.94,
    });
    const cragGeo = new THREE.ConeGeometry(1.0, 1.0, 6);
    const cragSpecs: { x: number; z: number; r: number; h: number }[] = [];
    for (let i = 0; i < 36; i++) {
      const a = (i / 36) * Math.PI * 2;
      if (Math.abs(Math.atan2(Math.sin(a - 0.82), Math.cos(a - 0.82))) < 0.52) continue;
      const rad = 98 + rand() * 72;
      cragSpecs.push({
        x: Math.cos(a) * rad * 1.1,
        z: Math.sin(a) * rad * 0.9,
        r: 6.5 + rand() * 9.5,
        h: 18 + rand() * 36,
      });
    }
    const cragInst = new THREE.InstancedMesh(cragGeo, cragMat, cragSpecs.length);
    cragInst.castShadow = true;
    cragInst.receiveShadow = true;
    const dummy = new THREE.Object3D();
    cragSpecs.forEach((c, i) => {
      const gy = getBiomeTerrainHeight(c.x, c.z, 'trolls');
      dummy.position.set(c.x, gy + c.h * 0.36, c.z);
      dummy.rotation.set((rand() - 0.5) * 0.22, rand() * Math.PI * 2, (rand() - 0.5) * 0.22);
      dummy.scale.set(c.r, c.h, c.r * (0.7 + rand() * 0.5));
      dummy.updateMatrix();
      cragInst.setMatrixAt(i, dummy.matrix);
    });
    cragInst.instanceMatrix.needsUpdate = true;
    group.add(cragInst);

    // 4. Massive exposed gnarled bog-tree root arches curving across the marsh shoulders
    const rootMat = new THREE.MeshStandardMaterial({
      map: assets.textures.timberColor,
      normalMap: assets.textures.timberNormal,
      color: '#31281d',
      roughness: 0.96,
    });
    for (const [rx, rz, rotY, sc] of [
      [-48, -18, 0.7, 1.3],
      [48, -22, -0.8, 1.4],
      [-52, 16, 1.8, 1.15],
      [12, -38, 0.1, 1.5],
      [-14, -40, -0.3, 1.35],
      [-16, 36, 2.8, 1.2],
    ] as [number, number, number, number][]) {
      const gy = getBiomeTerrainHeight(rx, rz, 'trolls');
      const arch = new THREE.Mesh(new THREE.TorusGeometry(4.2 * sc, 0.55 * sc, 6, 14, Math.PI), rootMat);
      arch.position.set(rx, gy - 0.3, rz);
      arch.rotation.y = rotY;
      arch.castShadow = true;
      group.add(arch);
    }

    // 5. Giant rotting stepping-stone / driftwood marsh pads hugging the bog banks
    const padMat = new THREE.MeshStandardMaterial({ color: '#453e2f', roughness: 0.94 });
    for (let i = 0; i < 16; i++) {
      const a = (i / 16) * Math.PI * 2;
      if (Math.abs(Math.atan2(Math.sin(a - 0.82), Math.cos(a - 0.82))) < 0.65) continue;
      const px = Math.cos(a) * 53;
      const pz = Math.sin(a) * 35;
      const pad = new THREE.Mesh(new THREE.CylinderGeometry(1.4, 1.65, 0.38, 7), padMat);
      pad.position.set(px, 0.08, pz);
      pad.rotation.y = rand() * Math.PI;
      group.add(pad);
    }
  }

  return {
    group,
    update(elapsed: number) {
      for (const fl of animatedFlotsam) {
        fl.obj.position.y = fl.baseY + Math.sin(elapsed * 0.9 + fl.phase) * fl.amp;
      }
      for (const pm of pulsingMats) {
        pm.mat.emissiveIntensity = pm.base + Math.sin(elapsed * pm.speed) * pm.amp;
      }
    },
  };
}
