import * as THREE from 'three';
import { RINK_DIMENSIONS } from '../config/settings';
import type { AssetFactory } from '../core/AssetFactory';

/**
 * Elliptical distance normalized around the 60m x 28m regulation rink & village square:
 * - rNorm < 1.0 covers the flat 43m x 27m village core (rink + walkways + chalets)
 */
export function getSquareNormalizedRadius(x: number, z: number): number {
  return Math.hypot(x / 43.0, z / 27.5);
}

/**
 * Deterministic Lapland terrain heightfield:
 * - Level snow-packed elliptical basin across the village square
 * - Gentle snowbanks around the chalet perimeter
 * - Sweeping rounded Lapland fells ("tunturi") rising smoothly out to 230m
 */
export function getTerrainHeight(x: number, z: number): number {
  const norm = getSquareNormalizedRadius(x, z);

  // Perfectly level core for the 60m x 28m hockey rink & immediate village square
  if (norm < 0.92) {
    return 0;
  }

  const innerT = THREE.MathUtils.smoothstep(norm, 0.92, 1.38);
  const microUndulation =
    (Math.sin(x * 0.11) * Math.cos(z * 0.1) * 0.4 +
      Math.sin(x * 0.055 - z * 0.07) * 0.45) *
    innerT;

  const dist = Math.hypot(x, z);
  const outerT = THREE.MathUtils.smoothstep(norm, 1.25, 3.6);
  const northRidgeBoost = THREE.MathUtils.smoothstep(-z, -25, 130) * 0.6 + 0.65;
  const fellShape =
    (Math.sin(x * 0.025 + 0.6) * Math.cos(z * 0.022 - 0.4) * 0.5 + 0.5) * 19.0 +
    (Math.cos(x * 0.044 - z * 0.036) * 0.5 + 0.5) * 8.0 +
    Math.max(0, dist - 82) * 0.18;

  // Keep a graceful valley pass opening toward south-east for the overview camera
  const passDip =
    Math.exp(-Math.pow(Math.atan2(z, x) - 0.82, 2) * 4.5) *
    THREE.MathUtils.smoothstep(norm, 1.15, 2.4) *
    7.5;

  return Math.max(0, microUndulation + outerT * fellShape * northRidgeBoost - passDip * 0.45);
}

export function createTerrain(assets: AssetFactory): THREE.Group {
  const group = new THREE.Group();

  // 1. Main Lapland snow terrain mesh (460m x 460m)
  const size = 460;
  const segments = 160;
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

    const norm = getSquareNormalizedRadius(x, z);
    const heightBlend = THREE.MathUtils.clamp(y / 24, 0, 1);
    if (norm < 1.05) {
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
    bumpScale: 0.24,
    vertexColors: true,
    roughness: 0.72,
    metalness: 0.04,
  });

  // View-dependent crystalline snow sparkle glints as the camera orbits
  snowMat.onBeforeCompile = (shader) => {
    shader.vertexShader = shader.vertexShader
      .replace(
        '#include <common>',
        `#include <common>
        varying vec3 vSnowWorldPos;`
      )
      .replace(
        '#include <worldpos_vertex>',
        `#include <worldpos_vertex>
        vSnowWorldPos = (modelMatrix * vec4(transformed, 1.0)).xyz;`
      );

    shader.fragmentShader = shader.fragmentShader
      .replace(
        '#include <common>',
        `#include <common>
        varying vec3 vSnowWorldPos;
        float snowHash21(vec2 p) {
          p = fract(p * vec2(127.1, 311.7));
          p += dot(p, p + 34.5);
          return fract(p.x * p.y);
        }`
      )
      .replace(
        '#include <dithering_fragment>',
        `vec3 viewDirSnow = normalize(cameraPosition - vSnowWorldPos);
        float camDistSnow = length(cameraPosition - vSnowWorldPos);
        float distFade = 1.0 - smoothstep(18.0, 72.0, camDistSnow);
        vec2 cell = floor(vSnowWorldPos.xz * 7.5);
        float h1 = snowHash21(cell);
        float h2 = snowHash21(cell + 19.3);
        vec3 facetNormal = normalize(vec3((h1 - 0.5) * 1.4, 1.0, (h2 - 0.5) * 1.4));
        float align = max(dot(facetNormal, normalize(viewDirSnow + vec3(-0.35, 0.75, -0.35))), 0.0);
        float sparkle = step(0.965, h1) * smoothstep(0.986, 0.9985, align) * distFade;
        gl_FragColor.rgb += vec3(0.85, 0.95, 1.0) * sparkle * 0.95;
        #include <dithering_fragment>`
      );
  };

  const terrainMesh = new THREE.Mesh(terrainGeo, snowMat);
  terrainMesh.receiveShadow = true;
  group.add(terrainMesh);

  // 2. Expanded Village Square Cobblestone Apron with a clean cutout hole for the 60m x 28m rink
  const cobbleShape = new THREE.Shape();
  const rx = 38.5;
  const rz = 22.8;
  const segs = 64;
  for (let i = 0; i <= segs; i++) {
    const a = (i / segs) * Math.PI * 2;
    const wobble = 1 + Math.sin(a * 5) * 0.025 + Math.cos(a * 3 + 1.1) * 0.022;
    const px = Math.cos(a) * rx * wobble;
    const py = Math.sin(a) * rz * wobble;
    if (i === 0) cobbleShape.moveTo(px, py);
    else cobbleShape.lineTo(px, py);
  }

  // Punch the exact rounded-rectangle rink footprint out of the cobblestone apron
  const hw = RINK_DIMENSIONS.length / 2 - 0.1;
  const hh = RINK_DIMENSIONS.width / 2 - 0.1;
  const cr = RINK_DIMENSIONS.cornerRadius - 0.1;
  const rinkHole = new THREE.Path();
  rinkHole.moveTo(-hw + cr, -hh);
  rinkHole.lineTo(hw - cr, -hh);
  rinkHole.absarc(hw - cr, -hh + cr, cr, -Math.PI / 2, 0, false);
  rinkHole.lineTo(hw, hh - cr);
  rinkHole.absarc(hw - cr, hh - cr, cr, 0, Math.PI / 2, false);
  rinkHole.lineTo(-hw + cr, hh);
  rinkHole.absarc(-hw + cr, hh - cr, cr, Math.PI / 2, Math.PI, false);
  rinkHole.lineTo(-hw, -hh + cr);
  rinkHole.absarc(-hw + cr, -hh + cr, cr, Math.PI, Math.PI * 1.5, false);
  cobbleShape.holes.push(rinkHole);

  const cobbleGeo = new THREE.ShapeGeometry(cobbleShape, 28);
  cobbleGeo.rotateX(-Math.PI / 2);

  const uv = cobbleGeo.attributes.uv;
  for (let i = 0; i < uv.count; i++) {
    uv.setXY(i, uv.getX(i) * 0.032, uv.getY(i) * 0.045);
  }

  const cobbleMat = new THREE.MeshStandardMaterial({
    map: assets.textures.cobbleColor,
    bumpMap: assets.textures.cobbleBump,
    bumpScale: 0.14,
    roughness: 0.85,
    metalness: 0.05,
  });

  const cobbleMesh = new THREE.Mesh(cobbleGeo, cobbleMat);
  cobbleMesh.position.y = 0.025;
  cobbleMesh.receiveShadow = true;
  group.add(cobbleMesh);

  // 3. Sculpted snow drifts tucked safely outside the 60m x 28m rink & lampposts
  const moundGeo = new THREE.SphereGeometry(1, 14, 10);
  const moundMat = new THREE.MeshStandardMaterial({
    color: '#e5f0fc',
    map: assets.textures.snowColor,
    bumpMap: assets.textures.snowBump,
    bumpScale: 0.16,
    roughness: 0.68,
    metalness: 0.05,
  });

  const moundPlacements: [number, number, number, number, number][] = [
    [-36.5, 9.5, 3.4, 0.68, 2.5],
    [-36.8, -10.5, 3.2, 0.64, 2.4],
    [36.8, -9.8, 3.5, 0.72, 2.6],
    [36.4, 8.8, 3.2, 0.64, 2.4],
    [-16.0, -19.8, 4.4, 0.66, 2.2],
    [16.5, -19.8, 4.2, 0.68, 2.2],
    [-21.5, 21.8, 4.5, 0.72, 2.6],
    [22.5, 22.0, 4.4, 0.7, 2.5],
    [0.0, 22.8, 4.8, 0.68, 2.4],
    [-39.0, 0.5, 3.8, 0.82, 3.0],
    [39.2, -0.8, 3.8, 0.8, 3.0],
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
