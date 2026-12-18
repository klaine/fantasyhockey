import * as THREE from 'three';
import type { AssetFactory } from '../core/AssetFactory';

/**
 * Deterministic Lapland terrain heightfield:
 * - Flat snow-packed basin across the village square (radius < 22m)
 * - Gentle snowbanks around the square perimeter (22m - 34m)
 * - Sweeping rounded Lapland fells ("tunturi") rising around the valley out to 170m
 */
export function getTerrainHeight(x: number, z: number): number {
  const dist = Math.hypot(x, z);

  // Perfectly level core for the hockey rink & immediate walkways
  if (dist < 18.5) {
    return 0;
  }

  // Soft snowbank shoulder around the cottages
  const innerT = THREE.MathUtils.smoothstep(dist, 18.5, 32);
  const microUndulation =
    (Math.sin(x * 0.14) * Math.cos(z * 0.13) * 0.35 +
      Math.sin(x * 0.07 - z * 0.09) * 0.4) *
    innerT;

  // Dramatic Lapland fells enclosing the horizon (taller to the north/west for scenic Aurora framing)
  const outerT = THREE.MathUtils.smoothstep(dist, 30, 115);
  const northRidgeBoost = THREE.MathUtils.smoothstep(-z, -20, 95) * 0.55 + 0.65;
  const fellShape =
    (Math.sin(x * 0.032 + 0.6) * Math.cos(z * 0.028 - 0.4) * 0.5 + 0.5) * 14.5 +
    (Math.cos(x * 0.055 - z * 0.042) * 0.5 + 0.5) * 6.2 +
    Math.max(0, dist - 52) * 0.16;

  // Keep a gentle valley pass opening slightly toward south-east so overview camera never clips
  const passDip =
    Math.exp(-Math.pow(Math.atan2(z, x) - 0.85, 2) * 4.5) *
    THREE.MathUtils.smoothstep(dist, 28, 70) *
    5.5;

  return Math.max(0, microUndulation + outerT * fellShape * northRidgeBoost - passDip * 0.45);
}

export function createTerrain(assets: AssetFactory): THREE.Group {
  const group = new THREE.Group();

  // 1. Main Lapland snow terrain mesh
  const size = 340;
  const segments = 150;
  const terrainGeo = new THREE.PlaneGeometry(size, size, segments, segments);
  terrainGeo.rotateX(-Math.PI / 2);

  const pos = terrainGeo.attributes.position;
  const colors = new Float32Array(pos.count * 3);
  const tmpColor = new THREE.Color();

  for (let i = 0; i < pos.count; i++) {
    const x = pos.getX(i);
    const z = pos.getZ(i);
    const y = getTerrainHeight(x, z);
    pos.setY(i, y);

    // Subtle elevation & slope shading: cozy crisp white on crests, cool Arctic blue in troughs
    const dist = Math.hypot(x, z);
    const heightBlend = THREE.MathUtils.clamp(y / 18, 0, 1);
    if (dist < 24) {
      tmpColor.set('#dbe9f8');
    } else {
      tmpColor.set('#c4daf0').lerp(new THREE.Color('#eef6ff'), heightBlend * 0.72);
    }
    colors[i * 3] = tmpColor.r;
    colors[i * 3 + 1] = tmpColor.g;
    colors[i * 3 + 2] = tmpColor.b;
  }

  terrainGeo.setAttribute('color', new THREE.BufferAttribute(colors, 3));
  terrainGeo.computeVertexNormals();

  const snowMat = new THREE.MeshStandardMaterial({
    map: assets.textures.snowColor,
    bumpMap: assets.textures.snowBump,
    bumpScale: 0.22,
    vertexColors: true,
    roughness: 0.72,
    metalness: 0.04,
  });

  const terrainMesh = new THREE.Mesh(terrainGeo, snowMat);
  terrainMesh.receiveShadow = true;
  group.add(terrainMesh);

  // 2. Village Square Cobblestone Apron (peeking cleanly around the rink walkways)
  const cobbleShape = new THREE.Shape();
  const rx = 20.5;
  const rz = 14.2;
  const segs = 48;
  for (let i = 0; i <= segs; i++) {
    const a = (i / segs) * Math.PI * 2;
    const wobble = 1 + Math.sin(a * 5) * 0.035 + Math.cos(a * 3 + 1.1) * 0.03;
    const px = Math.cos(a) * rx * wobble;
    const py = Math.sin(a) * rz * wobble;
    if (i === 0) cobbleShape.moveTo(px, py);
    else cobbleShape.lineTo(px, py);
  }

  const cobbleGeo = new THREE.ShapeGeometry(cobbleShape, 24);
  cobbleGeo.rotateX(-Math.PI / 2);

  // Scale UVs smoothly for world-space tiling
  const uv = cobbleGeo.attributes.uv;
  for (let i = 0; i < uv.count; i++) {
    uv.setXY(i, uv.getX(i) * 0.06, uv.getY(i) * 0.06);
  }

  const cobbleMat = new THREE.MeshStandardMaterial({
    map: assets.textures.cobbleColor,
    bumpMap: assets.textures.cobbleBump,
    bumpScale: 0.14,
    roughness: 0.85,
    metalness: 0.05,
    polygonOffset: true,
    polygonOffsetFactor: -1,
  });

  const cobbleMesh = new THREE.Mesh(cobbleGeo, cobbleMat);
  cobbleMesh.position.y = 0.015;
  cobbleMesh.receiveShadow = true;
  group.add(cobbleMesh);

  // 3. Sculpted snow mounds / drifts tucked organically along the square edge
  const moundGeo = new THREE.SphereGeometry(1, 14, 10);
  const moundMat = new THREE.MeshStandardMaterial({
    color: '#e5f0fc',
    map: assets.textures.snowColor,
    bumpMap: assets.textures.snowBump,
    bumpScale: 0.16,
    roughness: 0.68,
    metalness: 0.05,
  });

  // Placed safely outside the rink footprint (|x| > 13.5, |z| > 8.2) & away from lampposts
  const moundPlacements: [number, number, number, number, number][] = [
    [-18.8, 5.4, 2.6, 0.56, 2.0],
    [-19.2, -5.8, 2.5, 0.54, 2.1],
    [19.0, -5.8, 2.7, 0.58, 2.1],
    [18.8, 5.2, 2.5, 0.52, 1.9],
    [-0.5, -12.4, 3.6, 0.58, 1.8],
    [6.6, -12.6, 3.1, 0.56, 1.8],
    [-7.2, -12.5, 3.1, 0.54, 1.8],
    [-21.2, -1.2, 3.4, 0.78, 2.5],
    [21.4, 1.2, 3.3, 0.76, 2.6],
    [-11.6, 13.8, 3.2, 0.62, 2.2],
    [11.4, 14.2, 3.4, 0.6, 2.3],
  ];

  const moundInst = new THREE.InstancedMesh(moundGeo, moundMat, moundPlacements.length);
  moundInst.receiveShadow = true;
  moundInst.castShadow = true;
  const dummy = new THREE.Object3D();
  moundPlacements.forEach(([x, z, sx, sy, sz], i) => {
    dummy.position.set(x, getTerrainHeight(x, z) - sy * 0.18, z);
    dummy.scale.set(sx, sy, sz);
    dummy.rotation.set(0, i * 0.7, 0);
    dummy.updateMatrix();
    moundInst.setMatrixAt(i, dummy.matrix);
  });
  moundInst.instanceMatrix.needsUpdate = true;
  group.add(moundInst);

  return group;
}
