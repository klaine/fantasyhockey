import * as THREE from 'three';

export interface SkySystem {
  group: THREE.Group;
  update: (elapsed: number, auroraIntensity: number) => void;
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
  uniform vec3 uMoonDir;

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

    // Polar night sky gradient
    vec3 horizonCol = vec3(0.055, 0.11, 0.21);
    vec3 midSkyCol = vec3(0.025, 0.052, 0.125);
    vec3 zenithCol = vec3(0.008, 0.015, 0.042);

    vec3 col = mix(horizonCol, midSkyCol, smoothstep(0.0, 0.26, h));
    col = mix(col, zenithCol, smoothstep(0.24, 0.85, h));

    // Subtle northern aurora atmospheric bounce on horizon
    float northFactor = smoothstep(-0.2, 0.95, -dir.z);
    float horizonBand = exp(-abs(h - 0.14) * 6.5);
    col += vec3(0.02, 0.11, 0.10) * northFactor * horizonBand * uAuroraGlow * 0.55;

    // Subtle winter Milky Way haze ribbon
    float galacticDot = dot(dir, normalize(vec3(0.58, 0.35, -0.73)));
    float galactic = exp(-(galacticDot * galacticDot) * 14.0);
    col += vec3(0.032, 0.048, 0.09) * galactic * smoothstep(0.05, 0.4, h);

    // Multi-scale crisp twinkling stars
    float starFade = smoothstep(0.02, 0.18, h);
    float s1 = starLayer(dir, 145.0, 0.982, uTime);
    float s2 = starLayer(dir, 265.0, 0.986, uTime * 1.25);
    float s3 = starLayer(dir, 74.0, 0.990, uTime * 0.85);

    // Star color temperature tints (icy blue, crisp white, warm gold)
    float temp = hash31(floor(dir * 145.0) + 9.2);
    vec3 starTint = mix(vec3(0.75, 0.89, 1.0), vec3(1.0, 0.94, 0.82), temp);
    col += starTint * (s1 * 1.25 + s2 * 0.72) * starFade;
    col += vec3(0.94, 0.97, 1.0) * s3 * 1.65 * starFade;

    // Luminous Arctic Winter Moon with delicate icy halo (NaN-safe pow)
    vec3 moonDir = normalize(uMoonDir);
    float moonDot = max(dot(dir, moonDir), 0.0001);
    float moonDisc = smoothstep(0.9988, 0.99925, moonDot);
    float moonInnerHalo = pow(moonDot, 240.0) * 0.34;
    float moonOuterHalo = pow(moonDot, 32.0) * 0.11;

    float crater = 0.88 + 0.12 * sin(dir.x * 260.0) * cos(dir.y * 230.0);
    col += vec3(0.92, 0.96, 1.0) * moonDisc * 1.05 * crater;
    col += vec3(0.52, 0.74, 1.0) * moonInnerHalo;
    col += vec3(0.20, 0.38, 0.68) * moonOuterHalo;

    gl_FragColor = vec4(col, 1.0);
  }
`;

export function createSkySystem(): SkySystem {
  const group = new THREE.Group();
  // Positioned gracefully upper-right-north so it never washes out the top-left title badge
  const moonDir = new THREE.Vector3(0.36, 0.37, -0.86).normalize();

  const uniforms = {
    uTime: { value: 0 },
    uAuroraGlow: { value: 1.0 },
    uMoonDir: { value: moonDir },
  };

  const skyGeo = new THREE.SphereGeometry(260, 48, 32);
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
    update(elapsed: number, auroraIntensity: number) {
      uniforms.uTime.value = elapsed;
      uniforms.uAuroraGlow.value = auroraIntensity;
    },
  };
}
