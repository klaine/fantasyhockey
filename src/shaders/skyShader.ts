import * as THREE from 'three';

export interface SkyPalette {
  duskHorizon: string;
  duskMid: string;
  duskZenith: string;
  blueHorizon: string;
  blueMid: string;
  blueZenith: string;
  nightHorizon: string;
  nightMid: string;
  nightZenith: string;
  auroraGlowTint: string;
  moonHaloTint: string;
}

export interface SkySystem {
  group: THREE.Group;
  setPalette: (palette: SkyPalette) => void;
  update: (elapsed: number, auroraIntensity: number, nightFactor: number) => void;
}

const SKY_VERTEX = /* glsl */ `
  varying vec3 vWorldDir;

  void main() {
    vec4 worldPos = modelMatrix * vec4(position, 1.0);
    vWorldDir = normalize(position);
    gl_Position = projectionMatrix * viewMatrix * worldPos;
  }
`;

const SKY_FRAGMENT = /* glsl */ `
  uniform float uTime;
  uniform float uAuroraGlow;
  uniform float uNight; // 0.0 = Arctic Kaamos Dusk, 0.5 = Blue Hour, 1.0 = Deep Polar Night
  uniform vec3 uMoonDir;
  uniform vec3 uSunDir;
  uniform vec3 uDuskHorizon;
  uniform vec3 uDuskMid;
  uniform vec3 uDuskZenith;
  uniform vec3 uBlueHorizon;
  uniform vec3 uBlueMid;
  uniform vec3 uBlueZenith;
  uniform vec3 uNightHorizon;
  uniform vec3 uNightMid;
  uniform vec3 uNightZenith;
  uniform vec3 uAuroraGlowTint;
  uniform vec3 uMoonHaloTint;

  varying vec3 vWorldDir;

  float hash31(vec3 p) {
    p = fract(p * vec3(443.8975, 397.2973, 491.1871));
    p += dot(p.zxy, p.yxz + 19.19);
    return fract((p.x + p.y) * p.z);
  }

  float starLayer(vec3 dir, float scale, float threshold, float time) {
    vec3 p = dir * scale;
    vec3 id = floor(p);
    vec3 f = fract(p) - 0.5;
    float h = hash31(id);
    if (h < threshold) return 0.0;

    vec3 offset = (vec3(hash31(id + 1.1), hash31(id + 2.3), hash31(id + 3.7)) - 0.5) * 0.65;
    float d = length(f - offset);
    float core = smoothstep(0.11, 0.012, d);
    float twinkle = 0.62 + 0.38 * sin(time * (1.8 + fract(h * 17.3) * 3.5) + h * 62.83);
    float brightness = smoothstep(threshold, 1.0, h);
    return core * twinkle * (0.45 + 0.95 * brightness);
  }

  void main() {
    vec3 dir = normalize(vWorldDir);
    float h = clamp(dir.y, 0.0, 1.0);

    // 1. Arctic Kaamos Dusk palette (0.0)
    vec3 duskHorizon = uDuskHorizon;
    vec3 duskMid = uDuskMid;
    vec3 duskZenith = uDuskZenith;

    // 2. Nordic Blue Hour palette (0.5)
    vec3 blueHorizon = uBlueHorizon;
    vec3 blueMid = uBlueMid;
    vec3 blueZenith = uBlueZenith;

    // 3. Deep Polar Night palette (1.0)
    vec3 nightHorizon = uNightHorizon;
    vec3 nightMid = uNightMid;
    vec3 nightZenith = uNightZenith;

    float t1 = smoothstep(0.0, 0.5, uNight);
    float t2 = smoothstep(0.5, 1.0, uNight);

    vec3 horizonCol = mix(mix(duskHorizon, blueHorizon, t1), nightHorizon, t2);
    vec3 midSkyCol = mix(mix(duskMid, blueMid, t1), nightMid, t2);
    vec3 zenithCol = mix(mix(duskZenith, blueZenith, t1), nightZenith, t2);

    vec3 col = mix(horizonCol, midSkyCol, smoothstep(0.0, 0.26, h));
    col = mix(col, zenithCol, smoothstep(0.24, 0.85, h));

    // Low Arctic twilight sun glow hugging the horizon at dusk (fades cleanly by blue hour)
    float duskWeight = 1.0 - smoothstep(0.0, 0.65, uNight);
    if (duskWeight > 0.001) {
      vec3 sunDir = normalize(uSunDir);
      float sunDot = max(dot(dir, sunDir), 0.0001);
      float horizonGlow = exp(-h * 7.5);
      float sunBloom = pow(sunDot, 10.0) * 0.55 + pow(sunDot, 48.0) * 0.42;
      col += vec3(1.0, 0.56, 0.32) * sunBloom * duskWeight;
      col += vec3(0.85, 0.42, 0.48) * horizonGlow * 0.22 * duskWeight;
    }

    // Subtle northern aurora atmospheric bounce on horizon
    float nightVis = smoothstep(0.18, 0.82, uNight);
    float northFactor = smoothstep(-0.2, 0.95, -dir.z);
    float horizonBand = exp(-abs(h - 0.14) * 6.5);
    col += uAuroraGlowTint * northFactor * horizonBand * uAuroraGlow * 0.55 * nightVis;

    // Subtle winter Milky Way haze ribbon
    float galacticDot = dot(dir, normalize(vec3(0.58, 0.35, -0.73)));
    float galactic = exp(-(galacticDot * galacticDot) * 14.0);
    col += vec3(0.032, 0.048, 0.09) * galactic * smoothstep(0.05, 0.4, h) * nightVis;

    // Multi-scale crisp twinkling stars (emerge smoothly from dusk into polar night)
    float starVis = smoothstep(0.25, 0.85, uNight);
    if (starVis > 0.005) {
      float starFade = smoothstep(0.02, 0.18, h) * starVis;
      float s1 = starLayer(dir, 145.0, 0.982, uTime);
      float s2 = starLayer(dir, 196.0, 0.985, uTime * 1.25);
      float s3 = starLayer(dir, 74.0, 0.990, uTime * 0.85);

      float temp = hash31(floor(dir * 145.0) + 9.2);
      vec3 starTint = mix(vec3(0.75, 0.89, 1.0), vec3(1.0, 0.94, 0.82), temp);
      col += starTint * (s1 * 1.25 + s2 * 0.72) * starFade;
      col += vec3(0.94, 0.97, 1.0) * s3 * 1.65 * starFade;
    }

    // Luminous Arctic Winter Moon with delicate icy halo (NaN-safe pow)
    float moonVis = 0.28 + 0.72 * smoothstep(0.2, 0.85, uNight);
    vec3 moonDir = normalize(uMoonDir);
    float moonDot = max(dot(dir, moonDir), 0.0001);
    float moonDisc = smoothstep(0.9988, 0.99925, moonDot);
    float moonInnerHalo = pow(moonDot, 240.0) * 0.34;
    float moonOuterHalo = pow(moonDot, 32.0) * 0.11;

    float crater = 0.88 + 0.12 * sin(dir.x * 260.0) * cos(dir.y * 230.0);
    col += vec3(0.92, 0.96, 1.0) * moonDisc * 1.05 * crater * moonVis;
    col += uMoonHaloTint * moonInnerHalo * moonVis;
    col += uMoonHaloTint * 0.42 * moonOuterHalo * moonVis;

    gl_FragColor = vec4(col, 1.0);
  }
`;

export function createSkySystem(): SkySystem {
  const group = new THREE.Group();
  const moonDir = new THREE.Vector3(0.36, 0.37, -0.86).normalize();
  const sunDir = new THREE.Vector3(-0.62, 0.09, -0.78).normalize();

  const uniforms = {
    uTime: { value: 0 },
    uAuroraGlow: { value: 1.0 },
    uNight: { value: 0.92 },
    uMoonDir: { value: moonDir },
    uSunDir: { value: sunDir },
    uDuskHorizon: { value: new THREE.Color(0.68, 0.38, 0.32) },
    uDuskMid: { value: new THREE.Color(0.22, 0.28, 0.48) },
    uDuskZenith: { value: new THREE.Color(0.08, 0.16, 0.34) },
    uBlueHorizon: { value: new THREE.Color(0.18, 0.24, 0.42) },
    uBlueMid: { value: new THREE.Color(0.065, 0.125, 0.28) },
    uBlueZenith: { value: new THREE.Color(0.022, 0.048, 0.13) },
    uNightHorizon: { value: new THREE.Color(0.055, 0.11, 0.21) },
    uNightMid: { value: new THREE.Color(0.025, 0.052, 0.125) },
    uNightZenith: { value: new THREE.Color(0.008, 0.015, 0.042) },
    uAuroraGlowTint: { value: new THREE.Color(0.02, 0.11, 0.10) },
    uMoonHaloTint: { value: new THREE.Color(0.52, 0.74, 1.0) },
  };

  const skyGeo = new THREE.SphereGeometry(360, 48, 32);
  const skyMat = new THREE.ShaderMaterial({
    vertexShader: SKY_VERTEX,
    fragmentShader: SKY_FRAGMENT,
    uniforms,
    side: THREE.BackSide,
    depthWrite: false,
    fog: false,
  });

  const skyMesh = new THREE.Mesh(skyGeo, skyMat);
  group.add(skyMesh);

  return {
    group,
    setPalette(palette: SkyPalette) {
      uniforms.uDuskHorizon.value.set(palette.duskHorizon);
      uniforms.uDuskMid.value.set(palette.duskMid);
      uniforms.uDuskZenith.value.set(palette.duskZenith);
      uniforms.uBlueHorizon.value.set(palette.blueHorizon);
      uniforms.uBlueMid.value.set(palette.blueMid);
      uniforms.uBlueZenith.value.set(palette.blueZenith);
      uniforms.uNightHorizon.value.set(palette.nightHorizon);
      uniforms.uNightMid.value.set(palette.nightMid);
      uniforms.uNightZenith.value.set(palette.nightZenith);
      uniforms.uAuroraGlowTint.value.set(palette.auroraGlowTint);
      uniforms.uMoonHaloTint.value.set(palette.moonHaloTint);
    },
    update(elapsed: number, auroraIntensity: number, nightFactor: number) {
      uniforms.uTime.value = elapsed;
      uniforms.uAuroraGlow.value = auroraIntensity;
      uniforms.uNight.value = nightFactor;
    },
  };
}
