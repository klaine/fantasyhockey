import * as THREE from 'three';
import type { AssetFactory } from '../core/AssetFactory';
import { getTerrainHeight } from './Terrain';

export interface ChristmasTreeSystem {
  group: THREE.Group;
  update: (elapsed: number) => void;
}

export function createChristmasTree(assets: AssetFactory): ChristmasTreeSystem {
  const group = new THREE.Group();
  const tx = -34.0;
  const tz = -17.5;
  group.position.set(tx, getTerrainHeight(tx, tz), tz);
  group.scale.setScalar(1.22);

  // 1. Thick Spruce Trunk & Stone Ring Planter
  const planter = new THREE.Mesh(
    new THREE.CylinderGeometry(2.15, 2.35, 0.55, 14),
    new THREE.MeshStandardMaterial({
      map: assets.textures.stoneColor,
      bumpMap: assets.textures.stoneBump,
      bumpScale: 0.14,
      roughness: 0.9,
    })
  );
  planter.position.y = 0.275;
  planter.castShadow = true;
  planter.receiveShadow = true;
  group.add(planter);

  const trunk = new THREE.Mesh(
    new THREE.CylinderGeometry(0.32, 0.52, 3.2, 10),
    new THREE.MeshStandardMaterial({
      map: assets.textures.timberColor,
      color: '#4c3220',
      roughness: 0.92,
    })
  );
  trunk.position.y = 1.6;
  trunk.castShadow = true;
  group.add(trunk);

  // 2. Seven Layered Lush Snow-Dusted Pine Bough Tiers
  const foliageMat = new THREE.MeshStandardMaterial({
    color: '#143c27',
    roughness: 0.88,
    metalness: 0.04,
  });
  const snowTierMat = new THREE.MeshStandardMaterial({
    color: '#e8f3ff',
    map: assets.textures.snowColor,
    roughness: 0.68,
  });

  const tiers = [
    { y: 2.35, r: 3.4, h: 2.6 },
    { y: 3.75, r: 2.95, h: 2.45 },
    { y: 5.1, r: 2.5, h: 2.3 },
    { y: 6.35, r: 2.05, h: 2.15 },
    { y: 7.5, r: 1.6, h: 1.95 },
    { y: 8.55, r: 1.18, h: 1.75 },
    { y: 9.5, r: 0.78, h: 1.55 },
  ];

  tiers.forEach((tier, idx) => {
    const cone = new THREE.Mesh(new THREE.ConeGeometry(tier.r, tier.h, 11), foliageMat);
    cone.position.y = tier.y;
    cone.rotation.y = idx * 0.48;
    cone.castShadow = true;
    cone.receiveShadow = true;
    group.add(cone);

    // Sculpted snow cap draped over upper part of each bough tier
    const snowCap = new THREE.Mesh(
      new THREE.ConeGeometry(tier.r * 0.82, tier.h * 0.58, 11),
      snowTierMat
    );
    snowCap.position.y = tier.y + tier.h * 0.24;
    snowCap.rotation.y = idx * 0.48 + 0.14;
    snowCap.receiveShadow = true;
    group.add(snowCap);
  });

  // 3. Spiral Glowing Fairy Lights (InstancedMesh)
  const bulbCount = 156;
  const bulbGeo = new THREE.SphereGeometry(0.068, 7, 7);
  const bulbMat = new THREE.MeshStandardMaterial({
    color: '#ffffff',
    emissive: '#ffffff',
    emissiveIntensity: 3.2,
    roughness: 0.15,
  });
  const bulbInst = new THREE.InstancedMesh(bulbGeo, bulbMat, bulbCount);

  const bulbPalette = [
    new THREE.Color('#ffca62'),
    new THREE.Color('#ff8e42'),
    new THREE.Color('#ffefad'),
    new THREE.Color('#5ef2d6'),
    new THREE.Color('#ff5a65'),
  ];
  const dummy = new THREE.Object3D();

  for (let i = 0; i < bulbCount; i++) {
    const t = i / (bulbCount - 1);
    const y = 1.45 + t * 8.6;
    const radius = (1 - t * 0.92) * 3.32;
    const angle = t * Math.PI * 15.5 + (i % 2) * 0.25;

    dummy.position.set(Math.cos(angle) * radius, y, Math.sin(angle) * radius);
    dummy.scale.setScalar(0.85 + (i % 3) * 0.16);
    dummy.updateMatrix();
    bulbInst.setMatrixAt(i, dummy.matrix);
    bulbInst.setColorAt(i, bulbPalette[i % bulbPalette.length]);
  }
  bulbInst.instanceMatrix.needsUpdate = true;
  if (bulbInst.instanceColor) bulbInst.instanceColor.needsUpdate = true;
  group.add(bulbInst);

  // 4. Reflective Metallic Bauble Ornaments (InstancedMesh)
  const baubleCount = 64;
  const baubleGeo = new THREE.SphereGeometry(0.14, 10, 10);
  const baubleMat = new THREE.MeshStandardMaterial({
    color: '#ffffff',
    roughness: 0.22,
    metalness: 0.85,
  });
  const baubleInst = new THREE.InstancedMesh(baubleGeo, baubleMat, baubleCount);
  const baubleColors = [
    new THREE.Color('#e0a63a'),
    new THREE.Color('#c82834'),
    new THREE.Color('#2ca889'),
    new THREE.Color('#d9e4f5'),
  ];

  for (let i = 0; i < baubleCount; i++) {
    const t = (i + 0.5) / baubleCount;
    const y = 1.7 + t * 7.8;
    const radius = (1 - t * 0.9) * 3.18;
    const angle = i * 2.39996; // Golden angle distribution
    dummy.position.set(Math.cos(angle) * radius, y, Math.sin(angle) * radius);
    dummy.scale.setScalar(0.85 + (i % 4) * 0.12);
    dummy.updateMatrix();
    baubleInst.setMatrixAt(i, dummy.matrix);
    baubleInst.setColorAt(i, baubleColors[i % baubleColors.length]);
  }
  baubleInst.instanceMatrix.needsUpdate = true;
  if (baubleInst.instanceColor) baubleInst.instanceColor.needsUpdate = true;
  group.add(baubleInst);

  // 5. Radiant Fantasy Golden Star Topper
  const starGroup = new THREE.Group();
  starGroup.position.y = 10.62;

  const starMat = new THREE.MeshStandardMaterial({
    color: '#fff6c7',
    emissive: '#ffc94d',
    emissiveIntensity: 3.8,
    roughness: 0.15,
    metalness: 0.4,
  });
  const starOctaA = new THREE.Mesh(new THREE.OctahedronGeometry(0.55, 0), starMat);
  starOctaA.scale.set(0.55, 1.3, 0.55);
  const starOctaB = new THREE.Mesh(new THREE.OctahedronGeometry(0.55, 0), starMat);
  starOctaB.scale.set(1.3, 0.55, 0.55);
  const starOctaC = new THREE.Mesh(new THREE.OctahedronGeometry(0.55, 0), starMat);
  starOctaC.scale.set(0.55, 0.55, 1.3);

  const starHalo = new THREE.Sprite(
    new THREE.SpriteMaterial({
      map: assets.textures.softGlowSprite,
      color: '#ffd670',
      transparent: true,
      opacity: 0.9,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
    })
  );
  starHalo.scale.set(3.8, 3.8, 1);

  starGroup.add(starOctaA, starOctaB, starOctaC, starHalo);
  group.add(starGroup);

  // 6. Wrapped Christmas Gift Boxes around the Tree Planter
  const gifts: [number, number, number, number, number, string, string][] = [
    [2.3, 0.9, 0.8, 0.72, 0.8, '#b82532', '#f5c762'],
    [1.6, 1.85, 0.65, 0.55, 0.75, '#1d6e58', '#f0e2c6'],
    [2.6, -0.4, 0.72, 0.62, 0.68, '#285296', '#ffcb6b'],
    [-2.1, 1.2, 0.85, 0.68, 0.72, '#c78c2e', '#9c202c'],
    [0.4, 2.35, 0.92, 0.62, 0.7, '#9c2332', '#eef5ff'],
  ];

  for (const [gx, gz, gw, gh, gd, boxCol, ribCol] of gifts) {
    const gift = new THREE.Group();
    gift.position.set(gx, gh / 2, gz);
    gift.rotation.y = gx * 0.8 + gz;
    const box = new THREE.Mesh(
      new THREE.BoxGeometry(gw, gh, gd),
      new THREE.MeshStandardMaterial({ color: boxCol, roughness: 0.6 })
    );
    box.castShadow = true;
    box.receiveShadow = true;

    const ribMat = new THREE.MeshStandardMaterial({
      color: ribCol,
      roughness: 0.35,
      metalness: 0.45,
    });
    const rib1 = new THREE.Mesh(new THREE.BoxGeometry(gw + 0.03, gh + 0.03, 0.11), ribMat);
    const rib2 = new THREE.Mesh(new THREE.BoxGeometry(0.11, gh + 0.03, gd + 0.03), ribMat);
    gift.add(box, rib1, rib2);
    group.add(gift);
  }

  return {
    group,
    update(elapsed: number) {
      starGroup.rotation.y = elapsed * 0.45;
      const pulse = 1 + Math.sin(elapsed * 2.2) * 0.08;
      starHalo.scale.set(3.8 * pulse, 3.8 * pulse, 1);
    },
  };
}
