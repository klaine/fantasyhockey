import * as THREE from 'three';
import { RINK_DIMENSIONS } from '../config/settings';
import type { TeamId } from '../config/teams';
import type { AssetFactory } from '../core/AssetFactory';

/**
 * Elliptical distance normalized around the 60m x 28m regulation rink & village square:
 * - rNorm < 1.0 covers the flat 43m x 27.5m village core (rink + walkways + chalets)
 */
export function getSquareNormalizedRadius(x: number, z: number): number {
  return Math.hypot(x / 43.0, z / 27.5);
}

/**
 * Deterministic Lapland terrain heightfield with organic ridged snowdrifts and sweeping fells:
 * - Level core under the 60m x 28m rink & immediate cobblestone walkways
 * - Natural wind-carved snowdrifts around the square shoulder (replacing sphere mounds!)
 * - Sweeping rounded Lapland fells ("tunturi") rising smoothly out to 230m
 */
export function getTerrainHeight(x: number, z: number): number {
  const norm = getSquareNormalizedRadius(x, z);

  // Perfectly level core for the 60m x 28m hockey rink & immediate walkways
  if (norm < 0.86) {
    return 0;
  }

  // Organic wind-carved snowdrift shoulder around the square edge & behind cottages
  const innerT = THREE.MathUtils.smoothstep(norm, 0.86, 1.32);
  const driftRidge =
    (Math.sin(x * 0.13 + Math.cos(z * 0.09) * 1.4) * 0.5 + 0.5) * 0.65 +
    (Math.cos(x * 0.075 - z * 0.11) * 0.5 + 0.5) * 0.45;
  const snowDrifts = driftRidge * innerT * 0.72;

  const dist = Math.hypot(x, z);
  const outerT = THREE.MathUtils.smoothstep(norm, 1.22, 3.55);
  const northRidgeBoost = THREE.MathUtils.smoothstep(-z, -25, 130) * 0.6 + 0.65;
  const fellShape =
    (Math.sin(x * 0.025 + 0.6) * Math.cos(z * 0.022 - 0.4) * 0.5 + 0.5) * 19.5 +
    (Math.cos(x * 0.044 - z * 0.036) * 0.5 + 0.5) * 8.2 +
    (Math.sin(x * 0.09 + z * 0.08) * 0.5 + 0.5) * 1.8 +
    Math.max(0, dist - 82) * 0.18;

  // Keep a graceful valley pass opening toward south-east for the overview camera
  const passDip =
    Math.exp(-Math.pow(Math.atan2(z, x) - 0.82, 2) * 4.5) *
    THREE.MathUtils.smoothstep(norm, 1.15, 2.4) *
    7.5;

  return Math.max(0, snowDrifts + outerT * fellShape * northRidgeBoost - passDip * 0.45);
}

/**
 * Biome-specific outer landscape heightfield:
 * - Guaranteed identical to `getTerrainHeight` inside `norm <= 1.24` so every building,
 *   bench, lamp, stall, and spectator stays perfectly grounded across all 4 arenas!
 * - Smoothly transforms the surrounding hills, fjords, plateaus, and crater walls beyond `norm > 1.24`.
 */
export function getBiomeTerrainHeight(x: number, z: number, biome: TeamId): number {
  const baseH = getTerrainHeight(x, z);
  if (biome === 'santa') return baseH;

  const norm = getSquareNormalizedRadius(x, z);
  if (norm <= 1.24) return baseH;

  const blend = THREE.MathUtils.smoothstep(norm, 1.24, 2.05);
  const dist = Math.hypot(x, z);
  const angle = Math.atan2(z, x);
  // Keep SE overview camera corridor gently lowered so sightlines stay sweeping & open
  const sePass = Math.exp(-Math.pow(angle - 0.82, 2) * 4.2) * THREE.MathUtils.smoothstep(norm, 1.24, 2.5);

  if (biome === 'nordic') {
    // Dramatic steep basalt fjord canyon & angular cliff peaks plunging into a northern sea cove
    const fjordWall = THREE.MathUtils.smoothstep(norm, 2.05, 3.6);
    const crag =
      Math.abs(Math.sin(x * 0.022 + 0.5)) * 18.0 +
      Math.abs(Math.cos(z * 0.026 - 0.3)) * 14.5 +
      Math.sin(x * 0.068 - z * 0.055) * 3.8;
    // Carved icy fjord channel curving behind the north-west and north-east shoulders
    const isNorthCove =
      THREE.MathUtils.smoothstep(-z, 18, 52) *
      (1.0 - THREE.MathUtils.smoothstep(Math.abs(x), 88, 128)) *
      THREE.MathUtils.smoothstep(dist, 56, 82) *
      (1.0 - THREE.MathUtils.smoothstep(dist, 125, 165));
    const coveFloor = -2.1;
    const fjordRidge = Math.max(0, baseH * 1.12 + fjordWall * crag * 1.15 - sePass * 16.0);
    const targetH = THREE.MathUtils.lerp(fjordRidge, coveFloor, isNorthCove * 0.92);
    return THREE.MathUtils.lerp(baseH, targetH, blend);
  }

  if (biome === 'sami') {
    // Wide-open low-profile arctic tundra plateau & terraced glacial valleys so aurora dominates the sky
    const plateauStep =
      (Math.sin(x * 0.018 + 0.9) * Math.cos(z * 0.019 - 0.5) * 0.5 + 0.5) * 9.5 +
      (Math.cos(x * 0.042 + z * 0.031) * 0.5 + 0.5) * 3.4;
    const terraced = Math.floor(plateauStep / 2.2) * 2.2 + (plateauStep % 2.2) * 0.35;
    const distantRim = Math.max(0, dist - 135) * 0.22;
    // Shallow glacial mirror lake pockets flanking NW & NE
    const nwPocket = Math.exp(-(Math.pow((x + 62) / 28, 2) + Math.pow((z + 52) / 22, 2)));
    const nePocket = Math.exp(-(Math.pow((x - 66) / 30, 2) + Math.pow((z + 50) / 22, 2)));
    const lakeDip = Math.min(1, nwPocket + nePocket);
    const tundraH = Math.max(0, terraced + distantRim - sePass * 5.0);
    const targetH = THREE.MathUtils.lerp(tundraH, -0.55, lakeDip * 0.9);
    return THREE.MathUtils.lerp(baseH, targetH, blend);
  }

  // trolls: sunken hummocky peat-bog basin ringed by steep jagged mossy crater walls
  const hummocks =
    (Math.sin(x * 0.075 + 1.2) * Math.cos(z * 0.07 - 0.4) * 0.5 + 0.5) * 1.9 +
    (Math.cos(x * 0.13 - z * 0.11) * 0.5 + 0.5) * 0.85;
  const craterWall = THREE.MathUtils.smoothstep(norm, 1.9, 3.8);
  const spireNoise =
    Math.abs(Math.sin(x * 0.032 - 0.7)) * 16.5 +
    Math.abs(Math.cos(z * 0.029 + 0.9)) * 15.0 +
    Math.sin(x * 0.08 + z * 0.065) * 4.2;
  // Shallow marsh channel encircling outer valley floor before the steep crater walls
  const marshRing =
    THREE.MathUtils.smoothstep(norm, 1.32, 1.56) *
    (1.0 - THREE.MathUtils.smoothstep(norm, 1.72, 2.05)) *
    (1.0 - sePass * 0.95);
  const targetH = Math.max(
    -0.85,
    hummocks * 0.55 + craterWall * (baseH * 1.08 + spireNoise * 1.2) - sePass * 14.0 - marshRing * 2.1
  );
  return THREE.MathUtils.lerp(baseH, targetH, blend);
}

function createGraniteBoulderGeometry(): THREE.BufferGeometry {
  const geo = new THREE.IcosahedronGeometry(1, 2);
  const pos = geo.attributes.position;
  for (let i = 0; i < pos.count; i++) {
    const x = pos.getX(i);
    const y = pos.getY(i);
    const z = pos.getZ(i);
    const noise =
      Math.sin(x * 3.1 + y * 2.4) * 0.16 +
      Math.cos(y * 3.7 - z * 2.9) * 0.14 +
      Math.sin(z * 4.2 + x * 1.9) * 0.1;
    const scale = 1.0 + noise;
    // Slightly flatten bottom so boulders look bedded naturally into the frozen ground
    const yScaled = y < 0 ? y * scale * 0.62 : y * scale * 0.82;
    pos.setXYZ(i, x * scale, yScaled, z * scale);
  }
  geo.computeVertexNormals();
  return geo;
}

export interface TerrainThemeConfig {
  biomeId: TeamId;
  snowTint: string;
  cobbleTint: string;
  cobbleCreepColor: string;
  cobbleMossColor: string;
  cobbleMossStrength: number;
  boulderTint: string;
  boulderCapColor: string;
  sparkleColor: string;
  sparkleStrength: number;
  valleyColor: string;
  valleyStrength: number;
  ridgeColor: string;
  rockColor: string;
  rockStrength: number;
  frostCoverage: number;
}

export interface TerrainSystem {
  group: THREE.Group;
  setTheme: (cfg: TerrainThemeConfig) => void;
}

export function createTerrain(assets: AssetFactory): TerrainSystem {
  const group = new THREE.Group();

  // 1. Main Lapland snow terrain mesh (460m x 460m, crisp vertex detail)
  const size = 460;
  const segments = 128;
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
    const microTint = Math.sin(x * 0.11) * Math.cos(z * 0.11) * 0.04;
    if (norm < 1.05) {
      tmpColor.set('#ddeaf7');
    } else {
      tmpColor.set('#cadcf0').lerp(new THREE.Color('#eef6ff'), heightBlend * 0.72 + microTint * 0.5);
    }
    colors[i * 3] = tmpColor.r;
    colors[i * 3 + 1] = tmpColor.g;
    colors[i * 3 + 2] = tmpColor.b;
  }

  terrainGeo.setAttribute('color', new THREE.BufferAttribute(colors, 3));
  terrainGeo.computeVertexNormals();

  const snowMat = new THREE.MeshStandardMaterial({
    map: assets.textures.snowColor,
    normalMap: assets.textures.snowNormal,
    normalScale: new THREE.Vector2(0.38, 0.38),
    roughnessMap: assets.textures.snowRoughness,
    vertexColors: true,
    roughness: 0.94,
    metalness: 0.02,
  });

  const sparkleColorUniform = { value: new THREE.Color(0.85, 0.95, 1.0) };
  const sparkleStrengthUniform = { value: 0.72 };
  const snowCreepColorUniform = { value: new THREE.Color(0.84, 0.9, 0.97) };
  const cobbleMossColorUniform = { value: new THREE.Color(0.24, 0.34, 0.16) };
  const cobbleMossStrengthUniform = { value: 0.0 };
  const boulderCapColorUniform = { value: new THREE.Color(0.85, 0.91, 0.98) };
  const valleyColorUniform = { value: new THREE.Color('#cadcf0') };
  const valleyStrengthUniform = { value: 0.0 };
  const ridgeColorUniform = { value: new THREE.Color('#eef6ff') };
  const rockColorUniform = { value: new THREE.Color('#5a6778') };
  const rockStrengthUniform = { value: 0.12 };
  const frostCoverageUniform = { value: 1.0 };

  // View-dependent crystalline sparkle + multi-layer slope rock / valley peat / frost shader
  snowMat.onBeforeCompile = (shader) => {
    shader.uniforms.uSparkleColor = sparkleColorUniform;
    shader.uniforms.uSparkleStrength = sparkleStrengthUniform;
    shader.uniforms.uValleyColor = valleyColorUniform;
    shader.uniforms.uValleyStrength = valleyStrengthUniform;
    shader.uniforms.uRidgeColor = ridgeColorUniform;
    shader.uniforms.uRockColor = rockColorUniform;
    shader.uniforms.uRockStrength = rockStrengthUniform;
    shader.uniforms.uFrostCoverage = frostCoverageUniform;
    shader.vertexShader = shader.vertexShader
      .replace(
        '#include <common>',
        `#include <common>
        varying vec3 vSnowWorldPos;
        varying vec3 vTerrainWorldNormal;`
      )
      .replace(
        '#include <worldpos_vertex>',
        `#include <worldpos_vertex>
        vSnowWorldPos = (modelMatrix * vec4(transformed, 1.0)).xyz;
        vTerrainWorldNormal = normalize(mat3(modelMatrix) * objectNormal);`
      );

    shader.fragmentShader = shader.fragmentShader
      .replace(
        '#include <common>',
        `#include <common>
        uniform vec3 uSparkleColor;
        uniform float uSparkleStrength;
        uniform vec3 uValleyColor;
        uniform float uValleyStrength;
        uniform vec3 uRidgeColor;
        uniform vec3 uRockColor;
        uniform float uRockStrength;
        uniform float uFrostCoverage;
        varying vec3 vSnowWorldPos;
        varying vec3 vTerrainWorldNormal;
        float snowHash21(vec2 p) {
          p = fract(p * vec2(127.1, 311.7));
          p += dot(p, p + 34.5);
          return fract(p.x * p.y);
        }
        float terrainNoise(vec2 p) {
          vec2 i = floor(p);
          vec2 f = fract(p);
          vec2 u = f * f * (3.0 - 2.0 * f);
          return mix(
            mix(snowHash21(i), snowHash21(i + vec2(1.0, 0.0)), u.x),
            mix(snowHash21(i + vec2(0.0, 1.0)), snowHash21(i + vec2(1.0, 1.0)), u.x),
            u.y
          );
        }`
      )
      .replace(
        '#include <color_fragment>',
        `#include <color_fragment>
        float macroN = terrainNoise(vSnowWorldPos.xz * 0.075);
        float medN = terrainNoise(vSnowWorldPos.xz * 0.24 + 4.3);
        float patchMix = macroN * 0.68 + medN * 0.32;
        float outerFade = smoothstep(0.95, 1.48, length(vec2(vSnowWorldPos.x / 43.0, vSnowWorldPos.z / 27.5)));
        float lowMask = (1.0 - smoothstep(-0.4, 9.5, vSnowWorldPos.y)) * outerFade;
        float ridgeMask = smoothstep(7.0, 26.0, vSnowWorldPos.y);
        float strata = 0.85 + 0.15 * sin(vSnowWorldPos.y * 1.45 + macroN * 3.0);
        float steepness = 1.0 - clamp(vTerrainWorldNormal.y, 0.0, 1.0);
        float rockMask = smoothstep(0.11, 0.34, steepness + (patchMix - 0.5) * 0.14) * uRockStrength;
        vec3 baseGround = mix(diffuseColor.rgb, uValleyColor, lowMask * uValleyStrength * (0.55 + patchMix * 0.45));
        baseGround = mix(baseGround, uRidgeColor, ridgeMask * uFrostCoverage * 0.65);
        diffuseColor.rgb = mix(baseGround, uRockColor * strata, rockMask);`
      )
      .replace(
        '#include <fog_fragment>',
        `vec3 viewDirSnow = normalize(cameraPosition - vSnowWorldPos);
        float camDistSnow = length(cameraPosition - vSnowWorldPos);
        float distFade = 1.0 - smoothstep(18.0, 68.0, camDistSnow);
        vec2 cell = floor(vSnowWorldPos.xz * 7.5);
        float h1 = snowHash21(cell);
        float h2 = snowHash21(cell + 19.3);
        vec3 facetNormal = normalize(vec3((h1 - 0.5) * 1.4, 1.0, (h2 - 0.5) * 1.4));
        float align = max(dot(facetNormal, normalize(viewDirSnow + vec3(0.36, 0.46, -0.82))), 0.0);
        float sparkle = step(0.968, h1) * smoothstep(0.986, 0.9985, align) * distFade;
        gl_FragColor.rgb += uSparkleColor * sparkle * uSparkleStrength;
        #include <fog_fragment>`
      );
  };

  const terrainMesh = new THREE.Mesh(terrainGeo, snowMat);
  terrainMesh.receiveShadow = true;
  group.add(terrainMesh);

  // 2. Organically Snow-Feathered Village Cobblestone Apron (zero hard geometric sticker edge!)
  const cobbleShape = new THREE.Shape();
  const rx = 41.0;
  const rz = 24.5;
  const segs = 64;
  for (let i = 0; i <= segs; i++) {
    const a = (i / segs) * Math.PI * 2;
    const px = Math.cos(a) * rx;
    const py = Math.sin(a) * rz;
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
    uv.setXY(i, uv.getX(i) * 0.036, uv.getY(i) * 0.05);
  }

  const cobbleMat = new THREE.MeshStandardMaterial({
    map: assets.textures.cobbleColor,
    normalMap: assets.textures.cobbleNormal,
    normalScale: new THREE.Vector2(1.35, 1.35),
    roughnessMap: assets.textures.cobbleRoughness,
    roughness: 0.78,
    metalness: 0.08,
    transparent: true,
    depthWrite: false,
  });

  // Noise-dithered organic snow feathering along outer plaza edges + frosty snow patches across cobbles
  cobbleMat.onBeforeCompile = (shader) => {
    shader.uniforms.uCreepColor = snowCreepColorUniform;
    shader.uniforms.uMossColor = cobbleMossColorUniform;
    shader.uniforms.uMossStrength = cobbleMossStrengthUniform;
    shader.vertexShader = shader.vertexShader
      .replace(
        '#include <common>',
        `#include <common>
        uniform vec3 uCreepColor;
        uniform vec3 uMossColor;
        uniform float uMossStrength;
        varying vec3 vCobbleWorldPos;`
      )
      .replace(
        '#include <worldpos_vertex>',
        `#include <worldpos_vertex>
        vCobbleWorldPos = (modelMatrix * vec4(transformed, 1.0)).xyz;`
      );

    shader.fragmentShader = shader.fragmentShader
      .replace(
        '#include <common>',
        `#include <common>
        uniform vec3 uCreepColor;
        uniform vec3 uMossColor;
        uniform float uMossStrength;
        varying vec3 vCobbleWorldPos;
        float cobbleHash(vec2 p) {
          p = fract(p * vec2(234.34, 435.345));
          p += dot(p, p + 34.23);
          return fract(p.x * p.y);
        }
        float cobbleNoise(vec2 p) {
          vec2 i = floor(p);
          vec2 f = fract(p);
          vec2 u = f * f * (3.0 - 2.0 * f);
          return mix(
            mix(cobbleHash(i), cobbleHash(i + vec2(1.0, 0.0)), u.x),
            mix(cobbleHash(i + vec2(0.0, 1.0)), cobbleHash(i + vec2(1.0, 1.0)), u.x),
            u.y
          );
        }`
      )
      .replace(
        '#include <color_fragment>',
        `#include <color_fragment>
        float ellipDist = length(vec2(vCobbleWorldPos.x / 37.5, vCobbleWorldPos.z / 21.8));
        float nBig = cobbleNoise(vCobbleWorldPos.xz * 0.18);
        float nSmall = cobbleNoise(vCobbleWorldPos.xz * 0.85);
        float snowCreep = smoothstep(0.68, 1.04, ellipDist + (nBig - 0.5) * 0.34 + (nSmall - 0.5) * 0.14);
        // Subtle wind-blown snow patches even across the walkway stones
        float snowPatch = smoothstep(0.58, 0.82, nBig * 0.72 + nSmall * 0.28) * 0.45;
        float mossPatch = smoothstep(0.42, 0.72, nBig * 0.6 + nSmall * 0.4) * uMossStrength;
        diffuseColor.rgb = mix(diffuseColor.rgb, uMossColor, mossPatch);
        diffuseColor.rgb = mix(diffuseColor.rgb, uCreepColor, max(snowCreep * 0.55, snowPatch));
        diffuseColor.a *= (1.0 - snowCreep);`
      );
  };

  const cobbleMesh = new THREE.Mesh(cobbleGeo, cobbleMat);
  cobbleMesh.position.y = 0.028;
  cobbleMesh.receiveShadow = true;
  group.add(cobbleMesh);

  // 3. Natural Frost-Dusted Granite Lapland Boulders embedded along snowbanks & fell edges
  const boulderGeo = createGraniteBoulderGeometry();
  const boulderMat = new THREE.MeshStandardMaterial({
    map: assets.textures.stoneColor,
    normalMap: assets.textures.stoneNormal,
    normalScale: new THREE.Vector2(1.5, 1.5),
    roughness: 0.88,
    metalness: 0.06,
  });

  // Top-down snow cap shader on granite boulders
  boulderMat.onBeforeCompile = (shader) => {
    shader.uniforms.uCapColor = boulderCapColorUniform;
    shader.vertexShader = shader.vertexShader
      .replace(
        '#include <common>',
        `#include <common>
        uniform vec3 uCapColor;
        varying vec3 vBoulderNormal;`
      )
      .replace(
        '#include <worldpos_vertex>',
        `#include <worldpos_vertex>
        #ifdef USE_INSTANCING
          mat3 instN = mat3(instanceMatrix);
          vec3 sInv = vec3(
            1.0 / max(dot(instN[0], instN[0]), 1e-4),
            1.0 / max(dot(instN[1], instN[1]), 1e-4),
            1.0 / max(dot(instN[2], instN[2]), 1e-4)
          );
          mat3 invT = mat3(instN[0] * sInv.x, instN[1] * sInv.y, instN[2] * sInv.z);
          vBoulderNormal = normalize(mat3(modelMatrix) * invT * objectNormal);
        #else
          vBoulderNormal = normalize(mat3(modelMatrix) * objectNormal);
        #endif`
      );
    shader.fragmentShader = shader.fragmentShader
      .replace(
        '#include <common>',
        `#include <common>
        uniform vec3 uCapColor;
        varying vec3 vBoulderNormal;`
      )
      .replace(
        '#include <color_fragment>',
        `#include <color_fragment>
        float topSnow = smoothstep(0.45, 0.78, vBoulderNormal.y);
        diffuseColor.rgb = mix(diffuseColor.rgb, uCapColor, topSnow * 0.92);`
      );
  };

  const boulderPlacements: [number, number, number, number, number][] = [
    [-37.5, 10.5, 1.45, 0.95, 1.25],
    [-39.2, 8.8, 0.9, 0.65, 0.85],
    [37.2, 11.2, 1.35, 0.9, 1.15],
    [39.0, 9.6, 0.82, 0.58, 0.78],
    [-25.8, 20.6, 1.55, 1.0, 1.3],
    [-23.6, 21.5, 0.92, 0.62, 0.88],
    [22.4, 21.8, 1.42, 0.88, 1.22],
    [24.4, 20.9, 0.85, 0.56, 0.82],
    [-37.0, -13.2, 1.4, 0.95, 1.2],
    [34.5, -18.5, 1.6, 1.05, 1.35],
    [10.2, -23.5, 1.3, 0.82, 1.1],
    [-14.5, -24.2, 1.45, 0.92, 1.25],
    [-46.0, -24.0, 2.4, 1.65, 2.1],
    [48.5, -26.0, 2.6, 1.8, 2.2],
    [-52.0, 18.0, 2.3, 1.5, 1.9],
    [54.0, -4.0, 2.5, 1.7, 2.0],
    [-16.0, -48.0, 3.2, 2.1, 2.6],
    [22.0, -56.0, 3.5, 2.2, 2.8],
    [-44.0, -52.0, 2.9, 1.9, 2.4],
    [45.0, -48.0, 3.1, 2.0, 2.5],
  ];

  const boulderInst = new THREE.InstancedMesh(boulderGeo, boulderMat, boulderPlacements.length);
  boulderInst.castShadow = true;
  boulderInst.receiveShadow = true;
  const dummy = new THREE.Object3D();
  boulderPlacements.forEach(([x, z, sx, sy, sz], i) => {
    dummy.position.set(x, getTerrainHeight(x, z) + sy * 0.2, z);
    dummy.rotation.set((i % 3) * 0.12, i * 1.17, ((i + 1) % 3) * 0.09);
    dummy.scale.set(sx, sy, sz);
    dummy.updateMatrix();
    boulderInst.setMatrixAt(i, dummy.matrix);
  });
  boulderInst.instanceMatrix.needsUpdate = true;
  group.add(boulderInst);

  // Cache vertex positions & normals per biome so switching back is an instant buffer copy!
  const geomCache = new Map<TeamId, { pos: Float32Array; norm: Float32Array }>();
  geomCache.set('santa', {
    pos: new Float32Array((terrainGeo.attributes.position as THREE.BufferAttribute).array),
    norm: new Float32Array((terrainGeo.attributes.normal as THREE.BufferAttribute).array),
  });
  let currentBiome: TeamId = 'santa';

  const applyBiomeHeightfield = (biome: TeamId) => {
    if (biome === currentBiome) return;
    currentBiome = biome;
    let cached = geomCache.get(biome);
    const posAttr = terrainGeo.attributes.position as THREE.BufferAttribute;
    const normAttr = terrainGeo.attributes.normal as THREE.BufferAttribute;
    if (!cached) {
      for (let i = 0; i < posAttr.count; i++) {
        const x = posAttr.getX(i);
        const z = posAttr.getZ(i);
        posAttr.setY(i, getBiomeTerrainHeight(x, z, biome));
      }
      posAttr.needsUpdate = true;
      terrainGeo.computeVertexNormals();
      cached = {
        pos: new Float32Array(posAttr.array),
        norm: new Float32Array(normAttr.array),
      };
      geomCache.set(biome, cached);
    } else {
      (posAttr.array as Float32Array).set(cached.pos);
      (normAttr.array as Float32Array).set(cached.norm);
      posAttr.needsUpdate = true;
      normAttr.needsUpdate = true;
    }

    // Re-seat the perimeter granite boulders cleanly onto the active biome terrain
    boulderPlacements.forEach(([x, z, sx, sy, sz], i) => {
      dummy.position.set(x, getBiomeTerrainHeight(x, z, biome) + sy * 0.2, z);
      dummy.rotation.set((i % 3) * 0.12, i * 1.17, ((i + 1) % 3) * 0.09);
      dummy.scale.set(sx, sy, sz);
      dummy.updateMatrix();
      boulderInst.setMatrixAt(i, dummy.matrix);
    });
    boulderInst.instanceMatrix.needsUpdate = true;
  };

  return {
    group,
    setTheme(cfg: TerrainThemeConfig) {
      snowMat.color.set(cfg.snowTint);
      cobbleMat.color.set(cfg.cobbleTint);
      snowCreepColorUniform.value.set(cfg.cobbleCreepColor);
      cobbleMossColorUniform.value.set(cfg.cobbleMossColor);
      cobbleMossStrengthUniform.value = cfg.cobbleMossStrength;
      boulderMat.color.set(cfg.boulderTint);
      boulderCapColorUniform.value.set(cfg.boulderCapColor);
      sparkleColorUniform.value.set(cfg.sparkleColor);
      sparkleStrengthUniform.value = cfg.sparkleStrength;
      valleyColorUniform.value.set(cfg.valleyColor);
      valleyStrengthUniform.value = cfg.valleyStrength;
      ridgeColorUniform.value.set(cfg.ridgeColor);
      rockColorUniform.value.set(cfg.rockColor);
      rockStrengthUniform.value = cfg.rockStrength;
      frostCoverageUniform.value = cfg.frostCoverage;
      applyBiomeHeightfield(cfg.biomeId);
    },
  };
}
