import * as THREE from 'three';
import { QUALITY_PRESETS, type QualityLevel } from '../config/settings';
import type { AssetFactory } from '../core/AssetFactory';

export interface ParticleSystems {
  group: THREE.Group;
  setQuality: (level: QualityLevel) => void;
  update: (elapsed: number, delta: number, snowIntensity: number) => void;
}

const SNOW_VERTEX = /* glsl */ `
  attribute float aScale;
  attribute float aSpeed;
  attribute float aPhase;

  uniform float uTime;
  uniform float uPixelRatio;
  uniform float uHeight;
  uniform float uOpacity;

  varying float vAlpha;

  void main() {
    vec3 pos = position;

    // Seamless vertical fall wrapping within [0, uHeight]
    float fall = mod(pos.y - uTime * aSpeed, uHeight);
    pos.y = fall;

    // Gentle swirling Arctic breeze
    pos.x += sin(uTime * 0.55 + aPhase + pos.y * 0.14) * 1.35 + sin(uTime * 0.22) * 1.1;
    pos.z += cos(uTime * 0.48 + aPhase * 1.3 + pos.y * 0.12) * 1.15;

    // Soft fade near ground and top wrap boundary
    float edgeFade = smoothstep(0.0, 2.2, fall) * smoothstep(uHeight, uHeight - 3.5, fall);
    vAlpha = edgeFade * uOpacity;

    vec4 mvPosition = modelViewMatrix * vec4(pos, 1.0);
    gl_PointSize = aScale * uPixelRatio * (185.0 / max(-mvPosition.z, 1.0));
    gl_Position = projectionMatrix * mvPosition;
  }
`;

const SNOW_FRAGMENT = /* glsl */ `
  uniform sampler2D uSprite;
  varying float vAlpha;

  void main() {
    if (vAlpha <= 0.005) discard;
    vec4 tex = texture2D(uSprite, gl_PointCoord);
    float alpha = tex.a * vAlpha;
    if (alpha < 0.02) discard;
    gl_FragColor = vec4(vec3(0.92, 0.96, 1.0), alpha);
  }
`;

interface SmokePuff {
  origin: THREE.Vector3;
  age: number;
  life: number;
  driftSeed: number;
}

interface EmberSpark {
  origin: THREE.Vector3;
  age: number;
  life: number;
  seed: number;
}

export function createParticleSystems(
  assets: AssetFactory,
  chimneyTops: THREE.Vector3[],
  brazierPositions: THREE.Vector3[],
  steamSources: THREE.Vector3[] = []
): ParticleSystems {
  const group = new THREE.Group();

  // 1. GPU-Driven Winter Snowfall covering the full 60m regulation rink & square
  const maxSnowCount = 3400;
  const volumeW = 136;
  const volumeD = 104;
  const volumeH = 44;

  const snowPositions = new Float32Array(maxSnowCount * 3);
  const snowScales = new Float32Array(maxSnowCount);
  const snowSpeeds = new Float32Array(maxSnowCount);
  const snowPhases = new Float32Array(maxSnowCount);

  for (let i = 0; i < maxSnowCount; i++) {
    snowPositions[i * 3] = (Math.random() - 0.5) * volumeW;
    snowPositions[i * 3 + 1] = Math.random() * volumeH;
    snowPositions[i * 3 + 2] = (Math.random() - 0.5) * volumeD;
    snowScales[i] = 0.75 + Math.random() * 1.45;
    snowSpeeds[i] = 1.15 + Math.random() * 1.65;
    snowPhases[i] = Math.random() * Math.PI * 2;
  }

  const snowGeo = new THREE.BufferGeometry();
  snowGeo.setAttribute('position', new THREE.BufferAttribute(snowPositions, 3));
  snowGeo.setAttribute('aScale', new THREE.BufferAttribute(snowScales, 1));
  snowGeo.setAttribute('aSpeed', new THREE.BufferAttribute(snowSpeeds, 1));
  snowGeo.setAttribute('aPhase', new THREE.BufferAttribute(snowPhases, 1));

  const snowMat = new THREE.ShaderMaterial({
    vertexShader: SNOW_VERTEX,
    fragmentShader: SNOW_FRAGMENT,
    uniforms: {
      uTime: { value: 0 },
      uPixelRatio: { value: Math.min(window.devicePixelRatio || 1, 2) },
      uHeight: { value: volumeH },
      uOpacity: { value: 0.78 },
      uSprite: { value: assets.textures.snowflakeSprite },
    },
    transparent: true,
    depthWrite: false,
  });

  const snowPoints = new THREE.Points(snowGeo, snowMat);
  snowPoints.frustumCulled = false;
  group.add(snowPoints);

  // 2. Cozy Rising Chimney Smoke Wisps
  const puffsPerChimney = 12;
  const smokePuffs: SmokePuff[] = [];
  for (const top of chimneyTops) {
    for (let i = 0; i < puffsPerChimney; i++) {
      const life = 4.5 + Math.random() * 2.5;
      smokePuffs.push({
        origin: top.clone(),
        age: (i / puffsPerChimney) * life,
        life,
        driftSeed: Math.random() * Math.PI * 2,
      });
    }
  }

  const smokeCount = smokePuffs.length;
  const smokePosArr = new Float32Array(smokeCount * 3);
  const smokeGeo = new THREE.BufferGeometry();
  smokeGeo.setAttribute('position', new THREE.BufferAttribute(smokePosArr, 3));

  const smokeMat = new THREE.PointsMaterial({
    map: assets.textures.snowflakeSprite,
    color: '#a8bdd8',
    size: 2.1,
    transparent: true,
    opacity: 0.22,
    depthWrite: false,
  });
  const smokePoints = new THREE.Points(smokeGeo, smokeMat);
  smokePoints.frustumCulled = false;
  group.add(smokePoints);

  // 3. Brazier Floating Glowing Embers
  const sparksPerBrazier = 18;
  const embers: EmberSpark[] = [];
  for (const pos of brazierPositions) {
    for (let i = 0; i < sparksPerBrazier; i++) {
      const life = 1.6 + Math.random() * 1.4;
      embers.push({
        origin: pos.clone(),
        age: Math.random() * life,
        life,
        seed: Math.random() * Math.PI * 2,
      });
    }
  }

  const emberCount = embers.length;
  const emberPosArr = new Float32Array(emberCount * 3);
  const emberGeo = new THREE.BufferGeometry();
  emberGeo.setAttribute('position', new THREE.BufferAttribute(emberPosArr, 3));

  const emberMat = new THREE.PointsMaterial({
    map: assets.textures.softGlowSprite,
    color: '#ff9d3b',
    size: 0.38,
    transparent: true,
    opacity: 0.92,
    blending: THREE.AdditiveBlending,
    depthWrite: false,
  });
  const emberPoints = new THREE.Points(emberGeo, emberMat);
  emberPoints.frustumCulled = false;
  group.add(emberPoints);

  // 4. Delicate Hot-Cocoa / Glögi Steam Wisps rising from the market stall urns
  const wispsPerUrn = 10;
  const steamWisps: SmokePuff[] = [];
  for (const src of steamSources) {
    for (let i = 0; i < wispsPerUrn; i++) {
      const life = 2.2 + Math.random() * 1.1;
      steamWisps.push({
        origin: src.clone(),
        age: (i / wispsPerUrn) * life,
        life,
        driftSeed: Math.random() * Math.PI * 2,
      });
    }
  }
  const steamCount = steamWisps.length;
  const steamPosArr = new Float32Array(steamCount * 3);
  const steamGeo = new THREE.BufferGeometry();
  steamGeo.setAttribute('position', new THREE.BufferAttribute(steamPosArr, 3));
  const steamMat = new THREE.PointsMaterial({
    map: assets.textures.snowflakeSprite,
    color: '#e8f1ff',
    size: 0.65,
    transparent: true,
    opacity: 0.26,
    depthWrite: false,
  });
  const steamPoints = new THREE.Points(steamGeo, steamMat);
  steamPoints.frustumCulled = false;
  group.add(steamPoints);

  let qualitySnowFactor = 1.0;

  return {
    group,
    setQuality(level: QualityLevel) {
      const cfg = QUALITY_PRESETS[level];
      qualitySnowFactor = cfg.snowFactor;
      snowMat.uniforms.uPixelRatio.value = Math.min(
        window.devicePixelRatio || 1,
        cfg.pixelRatioCap
      );
    },
    update(elapsed: number, delta: number, snowIntensity: number) {
      // Snowfall update
      const drawCount = Math.floor(
        maxSnowCount * qualitySnowFactor * THREE.MathUtils.clamp(snowIntensity, 0, 1.5) * 0.67
      );
      snowGeo.setDrawRange(0, Math.min(maxSnowCount, drawCount));
      snowMat.uniforms.uTime.value = elapsed;
      snowMat.uniforms.uOpacity.value = THREE.MathUtils.clamp(snowIntensity * 0.85, 0, 0.92);

      // Chimney smoke update
      const smokePos = smokeGeo.attributes.position as THREE.BufferAttribute;
      for (let i = 0; i < smokeCount; i++) {
        const p = smokePuffs[i];
        p.age += delta;
        if (p.age > p.life) p.age -= p.life;
        const t = p.age / p.life;
        const rise = t * 5.8;
        const swayX = Math.sin(elapsed * 0.7 + p.driftSeed + t * 3.0) * (0.25 + t * 0.95) + t * 1.4;
        const swayZ = Math.cos(elapsed * 0.6 + p.driftSeed + t * 2.5) * (0.2 + t * 0.65);
        smokePos.setXYZ(i, p.origin.x + swayX, p.origin.y + rise, p.origin.z + swayZ);
      }
      smokePos.needsUpdate = true;

      // Brazier embers update
      const emberPos = emberGeo.attributes.position as THREE.BufferAttribute;
      for (let i = 0; i < emberCount; i++) {
        const e = embers[i];
        e.age += delta;
        if (e.age > e.life) e.age -= e.life;
        const t = e.age / e.life;
        const rise = t * 2.6;
        const swirlR = 0.14 + t * 0.32;
        const sx = Math.cos(elapsed * 3.2 + e.seed + t * 4.0) * swirlR;
        const sz = Math.sin(elapsed * 2.9 + e.seed + t * 4.0) * swirlR;
        emberPos.setXYZ(i, e.origin.x + sx, e.origin.y + rise, e.origin.z + sz);
      }
      emberPos.needsUpdate = true;

      // Hot-cocoa steam wisps update
      if (steamCount > 0) {
        const steamPos = steamGeo.attributes.position as THREE.BufferAttribute;
        for (let i = 0; i < steamCount; i++) {
          const s = steamWisps[i];
          s.age += delta;
          if (s.age > s.life) s.age -= s.life;
          const t = s.age / s.life;
          const rise = t * 1.65;
          const sx = Math.sin(elapsed * 2.2 + s.driftSeed + t * 3.5) * (0.06 + t * 0.22);
          const sz = Math.cos(elapsed * 1.9 + s.driftSeed + t * 3.0) * (0.06 + t * 0.22);
          steamPos.setXYZ(i, s.origin.x + sx, s.origin.y + rise, s.origin.z + sz);
        }
        steamPos.needsUpdate = true;
      }
    },
  };
}
