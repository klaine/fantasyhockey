import * as THREE from 'three';
import { QUALITY_PRESETS, type QualityLevel } from '../config/settings';
import type { AssetFactory } from '../core/AssetFactory';

export interface ParticleThemeConfig {
  snowColor: string;
  smokeColor: string;
  emberColor: string;
  steamColor: string;
  chimneyTops: THREE.Vector3[];
  brazierPositions: THREE.Vector3[];
  steamSources: THREE.Vector3[];
}

export interface ParticleSystems {
  group: THREE.Group;
  setQuality: (level: QualityLevel) => void;
  setPixelRatio: (ratio: number) => void;
  setTheme: (cfg: ParticleThemeConfig) => void;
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
    // Flakes right in front of the lens would hide the play
    vAlpha *= smoothstep(8.0, 19.0, -mvPosition.z);
    gl_PointSize = aScale * uPixelRatio * (185.0 / max(-mvPosition.z, 1.0));
    gl_Position = projectionMatrix * mvPosition;
  }
`;

const SNOW_FRAGMENT = /* glsl */ `
  uniform sampler2D uSprite;
  uniform vec3 uColor;
  varying float vAlpha;

  void main() {
    if (vAlpha <= 0.005) discard;
    vec4 tex = texture2D(uSprite, gl_PointCoord);
    float alpha = tex.a * vAlpha;
    if (alpha < 0.02) discard;
    gl_FragColor = vec4(uColor, alpha);
  }
`;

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
      uColor: { value: new THREE.Color(0.92, 0.96, 1.0) },
      uSprite: { value: assets.textures.snowflakeSprite },
    },
    transparent: true,
    depthWrite: false,
  });

  const snowPoints = new THREE.Points(snowGeo, snowMat);
  snowPoints.frustumCulled = false;
  group.add(snowPoints);

  // Shared GPU plume vertex/fragment shaders (smooth fade-in/out + growth, zero CPU upload!)
  const makePlumeMat = (
    tex: THREE.Texture,
    colorHex: string,
    baseOpacity: number,
    sizeStart: number,
    sizeEnd: number,
    riseH: number,
    swayX: number,
    swayZ: number,
    driftX: number,
    additive = false
  ) =>
    new THREE.ShaderMaterial({
      uniforms: {
        uTime: { value: 0 },
        uMap: { value: tex },
        uColor: { value: new THREE.Color(colorHex) },
        uOpacity: { value: baseOpacity },
        uSizeStart: { value: sizeStart },
        uSizeEnd: { value: sizeEnd },
        uRise: { value: riseH },
        uSwayX: { value: swayX },
        uSwayZ: { value: swayZ },
        uDriftX: { value: driftX },
        uPixelRatio: { value: Math.min(window.devicePixelRatio || 1, 2) },
      },
      vertexShader: /* glsl */ `
        attribute float aLife;
        attribute float aSeed;
        attribute float aPhase;
        uniform float uTime;
        uniform float uSizeStart;
        uniform float uSizeEnd;
        uniform float uRise;
        uniform float uSwayX;
        uniform float uSwayZ;
        uniform float uDriftX;
        uniform float uPixelRatio;
        varying float vAlpha;
        void main() {
          float age = mod(uTime + aPhase * aLife, aLife);
          float t = clamp(age / aLife, 0.0, 1.0);
          vec3 p = position;
          p.y += t * uRise;
          p.x += sin(uTime * 0.85 + aSeed + t * 3.2) * (uSwayX * (0.3 + t * 0.9)) + t * uDriftX;
          p.z += cos(uTime * 0.75 + aSeed + t * 2.8) * (uSwayZ * (0.3 + t * 0.9));
          vec4 mv = modelViewMatrix * vec4(p, 1.0);
          gl_Position = projectionMatrix * mv;
          float sz = mix(uSizeStart, uSizeEnd, t);
          gl_PointSize = clamp((sz * 220.0 * uPixelRatio) / max(-mv.z, 1.0), 1.5, 64.0);
          vAlpha = smoothstep(0.0, 0.16, t) * (1.0 - smoothstep(0.68, 1.0, t));
        }
      `,
      fragmentShader: /* glsl */ `
        uniform sampler2D uMap;
        uniform vec3 uColor;
        uniform float uOpacity;
        varying float vAlpha;
        void main() {
          vec4 tex = texture2D(uMap, gl_PointCoord);
          float a = tex.a * uOpacity * vAlpha;
          if (a < 0.008) discard;
          gl_FragColor = vec4(uColor * tex.rgb, a);
        }
      `,
      transparent: true,
      depthWrite: false,
      blending: additive ? THREE.AdditiveBlending : THREE.NormalBlending,
    });

  const buildGpuPlume = (
    sources: THREE.Vector3[],
    perSource: number,
    minLife: number,
    maxLife: number
  ): THREE.BufferGeometry => {
    const count = sources.length * perSource;
    const pos = new Float32Array(count * 3);
    const life = new Float32Array(count);
    const seed = new Float32Array(count);
    const phase = new Float32Array(count);
    let idx = 0;
    for (const src of sources) {
      for (let i = 0; i < perSource; i++) {
        pos[idx * 3] = src.x;
        pos[idx * 3 + 1] = src.y;
        pos[idx * 3 + 2] = src.z;
        life[idx] = minLife + Math.random() * (maxLife - minLife);
        seed[idx] = Math.random() * Math.PI * 2;
        phase[idx] = i / perSource;
        idx++;
      }
    }
    const geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.BufferAttribute(pos, 3));
    geo.setAttribute('aLife', new THREE.BufferAttribute(life, 1));
    geo.setAttribute('aSeed', new THREE.BufferAttribute(seed, 1));
    geo.setAttribute('aPhase', new THREE.BufferAttribute(phase, 1));
    return geo;
  };

  // 2. Cozy Rising Chimney Smoke Wisps (GPU-animated, zero popping!)
  let smokeGeo = buildGpuPlume(chimneyTops, 12, 4.5, 7.0);
  const smokeMat = makePlumeMat(assets.textures.snowflakeSprite, '#a8bdd8', 0.24, 1.35, 3.1, 5.8, 0.95, 0.65, 1.4);
  const smokePoints = new THREE.Points(smokeGeo, smokeMat);
  smokePoints.frustumCulled = false;
  group.add(smokePoints);

  // 3. Brazier Floating Glowing Embers (GPU-animated additive sparks!)
  let emberGeo = buildGpuPlume(brazierPositions, 18, 1.6, 3.0);
  const emberMat = makePlumeMat(assets.textures.softGlowSprite, '#ff9d3b', 0.95, 0.42, 0.14, 2.6, 0.34, 0.34, 0.1, true);
  const emberPoints = new THREE.Points(emberGeo, emberMat);
  emberPoints.frustumCulled = false;
  group.add(emberPoints);

  // 4. Delicate Hot-Cocoa / Glögi Steam Wisps rising from the market stall urns
  let steamGeo = buildGpuPlume(steamSources, 10, 2.2, 3.3);
  const steamMat = makePlumeMat(assets.textures.snowflakeSprite, '#e8f1ff', 0.28, 0.42, 0.98, 1.65, 0.22, 0.22, 0.08);
  const steamPoints = new THREE.Points(steamGeo, steamMat);
  steamPoints.frustumCulled = false;
  group.add(steamPoints);

  let qualitySnowFactor = 1.0;

  return {
    group,
    setQuality(level: QualityLevel) {
      const cfg = QUALITY_PRESETS[level];
      qualitySnowFactor = cfg.snowFactor;
    },
    setPixelRatio(pr: number) {
      snowMat.uniforms.uPixelRatio.value = pr;
      smokeMat.uniforms.uPixelRatio.value = pr;
      emberMat.uniforms.uPixelRatio.value = pr;
      steamMat.uniforms.uPixelRatio.value = pr;
    },
    setTheme(cfg: ParticleThemeConfig) {
      snowMat.uniforms.uColor.value.set(cfg.snowColor);
      smokeMat.uniforms.uColor.value.set(cfg.smokeColor);
      emberMat.uniforms.uColor.value.set(cfg.emberColor);
      steamMat.uniforms.uColor.value.set(cfg.steamColor);

      const nextSmoke = buildGpuPlume(cfg.chimneyTops, 12, 4.5, 7.0);
      smokePoints.geometry = nextSmoke;
      smokeGeo.dispose();
      smokeGeo = nextSmoke;

      const nextEmber = buildGpuPlume(cfg.brazierPositions, 18, 1.6, 3.0);
      emberPoints.geometry = nextEmber;
      emberGeo.dispose();
      emberGeo = nextEmber;

      const nextSteam = buildGpuPlume(cfg.steamSources, 10, 2.2, 3.3);
      steamPoints.geometry = nextSteam;
      steamGeo.dispose();
      steamGeo = nextSteam;
    },
    update(elapsed: number, _delta: number, snowIntensity: number) {
      const drawCount = Math.floor(
        maxSnowCount * qualitySnowFactor * THREE.MathUtils.clamp(snowIntensity, 0, 1.5) * 0.67
      );
      snowGeo.setDrawRange(0, Math.min(maxSnowCount, drawCount));
      snowMat.uniforms.uTime.value = elapsed;
      snowMat.uniforms.uOpacity.value = THREE.MathUtils.clamp(snowIntensity * 0.85, 0, 0.92);
      smokeMat.uniforms.uTime.value = elapsed;
      emberMat.uniforms.uTime.value = elapsed;
      steamMat.uniforms.uTime.value = elapsed;
    },
  };
}
