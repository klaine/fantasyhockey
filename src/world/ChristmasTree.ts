import * as THREE from 'three';
import type { AssetFactory } from '../core/AssetFactory';
import { getTerrainHeight } from './Terrain';
import { applySpruceSnowAndWindShader, createShaggySpruceCrownGeometry } from './Forest';

export interface ChristmasTreeSystem {
  group: THREE.Group;
  update: (elapsed: number) => void;
}

export function createChristmasTree(assets: AssetFactory): ChristmasTreeSystem {
  const group = new THREE.Group();
  const tx = -34.0;
  const tz = -17.5;
  group.position.set(tx, getTerrainHeight(tx, tz), tz);
  group.scale.setScalar(1.25);

  const windUniform = { value: 0 };

  // 1. Stone Ring Planter & Thick Bark Trunk
  const planter = new THREE.Mesh(
    new THREE.CylinderGeometry(2.2, 2.42, 0.58, 16),
    new THREE.MeshStandardMaterial({
      map: assets.textures.stoneColor,
      normalMap: assets.textures.stoneNormal,
      normalScale: new THREE.Vector2(1.2, 1.2),
      roughness: 0.9,
    })
  );
  planter.position.y = 0.29;
  planter.castShadow = true;
  planter.receiveShadow = true;
  group.add(planter);

  // Snow cap rim on the stone planter
  const planterRim = new THREE.Mesh(
    new THREE.TorusGeometry(2.22, 0.14, 8, 24),
    new THREE.MeshStandardMaterial({
      color: '#e5f0fc',
      map: assets.textures.snowColor,
      normalMap: assets.textures.snowNormal,
      roughness: 0.68,
    })
  );
  planterRim.rotation.x = Math.PI / 2;
  planterRim.position.y = 0.6;
  group.add(planterRim);

  const trunk = new THREE.Mesh(
    new THREE.CylinderGeometry(0.32, 0.54, 3.0, 10),
    new THREE.MeshStandardMaterial({
      map: assets.textures.timberColor,
      normalMap: assets.textures.timberNormal,
      color: '#4c3220',
      roughness: 0.92,
    })
  );
  trunk.position.y = 1.5;
  trunk.castShadow = true;
  group.add(trunk);

  // 2. Lush 9-Whorl Organic Shaggy Nordic Spruce Crown with Natural Top-Down Snow Dusting
  const crownGeo = createShaggySpruceCrownGeometry(9, 9.8, 3.45);
  const crownMat = new THREE.MeshStandardMaterial({
    map: assets.textures.pineNeedleColor,
    normalMap: assets.textures.pineNeedleNormal,
    normalScale: new THREE.Vector2(1.2, 1.2),
    vertexColors: true,
    roughness: 0.86,
    metalness: 0.04,
  });
  applySpruceSnowAndWindShader(crownMat, windUniform, 0.52);

  const crownMesh = new THREE.Mesh(crownGeo, crownMat);
  crownMesh.castShadow = true;
  crownMesh.receiveShadow = true;
  group.add(crownMesh);

  // 3. Spiral Glowing Fairy Lights draped organically around the drooping boughs
  const bulbCount = 180;
  const bulbGeo = new THREE.SphereGeometry(0.062, 7, 7);
  const bulbMat = new THREE.MeshBasicMaterial({
    color: '#ffffff',
  });
  const bulbInst = new THREE.InstancedMesh(bulbGeo, bulbMat, bulbCount);

  const bulbPalette = [
    new THREE.Color('#ffd074').multiplyScalar(2.4),
    new THREE.Color('#ff9c4a').multiplyScalar(2.4),
    new THREE.Color('#fff2c4').multiplyScalar(2.2),
    new THREE.Color('#70f0d6').multiplyScalar(2.3),
    new THREE.Color('#ff6e72').multiplyScalar(2.4),
  ];
  const dummy = new THREE.Object3D();

  for (let i = 0; i < bulbCount; i++) {
    const t = i / (bulbCount - 1);
    const y = 1.4 + t * 9.0;
    const radius = Math.pow(1 - t * 0.9, 0.92) * 3.38;
    const angle = t * Math.PI * 16.5 + (i % 2) * 0.22;
    const rJitter = 0.92 + Math.sin(angle * 6.0) * 0.1;

    dummy.position.set(Math.cos(angle) * radius * rJitter, y, Math.sin(angle) * radius * rJitter);
    dummy.scale.setScalar(0.82 + (i % 3) * 0.16);
    dummy.updateMatrix();
    bulbInst.setMatrixAt(i, dummy.matrix);
    bulbInst.setColorAt(i, bulbPalette[i % bulbPalette.length]);
  }
  bulbInst.instanceMatrix.needsUpdate = true;
  if (bulbInst.instanceColor) bulbInst.instanceColor.needsUpdate = true;
  group.add(bulbInst);

  // 4. Reflective Metallic Bauble Ornaments catching the new HDR environment map
  const baubleCount = 72;
  const baubleGeo = new THREE.SphereGeometry(0.135, 12, 12);
  const baubleMat = new THREE.MeshStandardMaterial({
    color: '#ffffff',
    roughness: 0.14,
    metalness: 0.92,
  });
  const baubleInst = new THREE.InstancedMesh(baubleGeo, baubleMat, baubleCount);
  const baubleColors = [
    new THREE.Color('#e0a63a'),
    new THREE.Color('#b82430'),
    new THREE.Color('#248c74'),
    new THREE.Color('#d9e4f5'),
  ];

  for (let i = 0; i < baubleCount; i++) {
    const t = (i + 0.5) / baubleCount;
    const y = 1.7 + t * 8.1;
    const radius = Math.pow(1 - t * 0.88, 0.92) * 3.16;
    const angle = i * 2.39996;
    dummy.position.set(Math.cos(angle) * radius, y, Math.sin(angle) * radius);
    dummy.scale.setScalar(0.84 + (i % 4) * 0.11);
    dummy.updateMatrix();
    baubleInst.setMatrixAt(i, dummy.matrix);
    baubleInst.setColorAt(i, baubleColors[i % baubleColors.length]);
  }
  baubleInst.instanceMatrix.needsUpdate = true;
  if (baubleInst.instanceColor) baubleInst.instanceColor.needsUpdate = true;
  group.add(baubleInst);

  // 5. Radiant Sculpted Golden Star Topper
  const starGroup = new THREE.Group();
  starGroup.position.y = 10.95;

  const starMat = new THREE.MeshStandardMaterial({
    color: '#fff4c2',
    emissive: '#ffc94d',
    emissiveIntensity: 3.4,
    roughness: 0.18,
    metalness: 0.65,
  });
  const starOctaA = new THREE.Mesh(new THREE.OctahedronGeometry(0.54, 0), starMat);
  starOctaA.scale.set(0.45, 1.35, 0.45);
  const starOctaB = new THREE.Mesh(new THREE.OctahedronGeometry(0.54, 0), starMat);
  starOctaB.scale.set(1.35, 0.45, 0.45);
  const starOctaC = new THREE.Mesh(new THREE.OctahedronGeometry(0.54, 0), starMat);
  starOctaC.scale.set(0.45, 0.45, 1.35);

  const starHalo = new THREE.Sprite(
    new THREE.SpriteMaterial({
      map: assets.textures.softGlowSprite,
      color: '#ffd670',
      transparent: true,
      opacity: 0.85,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
    })
  );
  starHalo.scale.set(3.8, 3.8, 1);

  starGroup.add(starOctaA, starOctaB, starOctaC, starHalo);
  group.add(starGroup);

  // 6. Wrapped Christmas Gift Boxes around the Stone Planter
  const gifts: [number, number, number, number, number, string, string][] = [
    [2.35, 0.95, 0.78, 0.68, 0.78, '#9e202b', '#e5b852'],
    [1.65, 1.9, 0.64, 0.52, 0.72, '#1a5c49', '#e8d8bc'],
    [2.65, -0.4, 0.7, 0.6, 0.66, '#224680', '#f0be5b'],
    [-2.15, 1.25, 0.82, 0.64, 0.7, '#b27b26', '#8c1d28'],
    [0.4, 2.4, 0.88, 0.58, 0.68, '#8a1f2c', '#e6effa'],
  ];

  for (const [gx, gz, gw, gh, gd, boxCol, ribCol] of gifts) {
    const gift = new THREE.Group();
    gift.position.set(gx, gh / 2, gz);
    gift.rotation.y = gx * 0.8 + gz;
    const box = new THREE.Mesh(
      new THREE.BoxGeometry(gw, gh, gd),
      new THREE.MeshStandardMaterial({ color: boxCol, roughness: 0.68 })
    );
    box.castShadow = true;
    box.receiveShadow = true;

    const ribMat = new THREE.MeshStandardMaterial({
      color: ribCol,
      roughness: 0.3,
      metalness: 0.55,
    });
    const rib1 = new THREE.Mesh(new THREE.BoxGeometry(gw + 0.03, gh + 0.03, 0.1), ribMat);
    const rib2 = new THREE.Mesh(new THREE.BoxGeometry(0.1, gh + 0.03, gd + 0.03), ribMat);
    gift.add(box, rib1, rib2);
    group.add(gift);
  }

  return {
    group,
    update(elapsed: number) {
      windUniform.value = elapsed * 0.65;
      starGroup.rotation.y = elapsed * 0.42;
      const pulse = 1 + Math.sin(elapsed * 2.2) * 0.07;
      starHalo.scale.set(3.8 * pulse, 3.8 * pulse, 1);
    },
  };
}
