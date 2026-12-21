import * as THREE from 'three';

export interface AuroraPalette {
  bottomColor: string;
  midColor: string;
  topColor: string;
  intensityMult: number;
}

export interface AuroraSystem {
  group: THREE.Group;
  setPalette: (palette: AuroraPalette) => void;
  update: (elapsed: number, intensity: number) => void;
}

const AURORA_VERTEX = /* glsl */ `
  uniform float uTime;
  uniform float uSeed;

  varying vec2 vUv;

  void main() {
    vUv = uv;
    vec3 pos = position;

    // Smooth undulating geomagnetic ribbon wave (gentle so ribbon never folds or creases)
    float phase = uv.x * 6.2 + uSeed * 6.2831;
    float sway = sin(phase + uTime * 0.22) * 4.0 + cos(phase * 1.7 - uTime * 0.15) * 2.1;
    float lift = sin(uv.x * 4.2 - uTime * 0.16 + uSeed) * 2.2;

    pos.z += sway * (0.4 + uv.y * 0.6);
    pos.y += lift * uv.y;

    gl_Position = projectionMatrix * modelViewMatrix * vec4(pos, 1.0);
  }
`;

const AURORA_FRAGMENT = /* glsl */ `
  uniform float uTime;
  uniform float uIntensity;
  uniform float uSeed;
  uniform vec3 uColorBottom;
  uniform vec3 uColorMid;
  uniform vec3 uColorTop;

  varying vec2 vUv;

  float hash21(vec2 p) {
    p = fract(p * vec2(234.34, 435.345));
    p += dot(p, p + 34.23);
    return fract(p.x * p.y);
  }

  float noise(vec2 p) {
    vec2 i = floor(p);
    vec2 f = fract(p);
    vec2 u = f * f * (3.0 - 2.0 * f);
    return mix(
      mix(hash21(i + vec2(0.0, 0.0)), hash21(i + vec2(1.0, 0.0)), u.x),
      mix(hash21(i + vec2(0.0, 1.0)), hash21(i + vec2(1.0, 1.0)), u.x),
      u.y
    );
  }

  float fbm(vec2 p) {
    float v = 0.0;
    float a = 0.5;
    mat2 rot = mat2(0.8, 0.6, -0.6, 0.8);
    for (int i = 0; i < 3; i++) {
      v += a * noise(p);
      p = rot * p * 2.02;
      a *= 0.5;
    }
    return v;
  }

  void main() {
    if (uIntensity < 0.01) discard;
    // Seamless sinusoidal horizontal fade (clamped strictly > 0 to avoid pow(0.0, y) NaN in GLSL/D3D)
    float sinEdge = max(sin(clamp(vUv.x, 0.0, 1.0) * 3.14159265), 0.0);
    float edgeFade = sinEdge > 0.0001 ? pow(sinEdge, 1.7) : 0.0;

    // Classic Aurora Borealis vertical profile: glowing lower arc, feathery high-altitude fade
    float bottomEdge = smoothstep(0.0, 0.24, vUv.y);
    float topRemain = max(1.0 - vUv.y, 0.0);
    float topFade = topRemain > 0.0001 ? pow(topRemain, 2.15) : 0.0;
    float verticalProfile = bottomEdge * topFade;

    // Silky vertical geomagnetic ray striations
    float drift = uTime * 0.075 + uSeed * 4.3;
    float largeCurtain = fbm(vec2(vUv.x * 9.0 + drift, vUv.y * 0.9 - uTime * 0.04));
    float fineStreaks =
      0.5 + 0.5 * sin(vUv.x * 58.0 + largeCurtain * 5.2 + uTime * 0.45) * 0.65 +
      0.35 * noise(vec2(vUv.x * 34.0 - drift * 1.4, vUv.y * 1.6 + uSeed));

    float curtain = smoothstep(0.18, 0.86, largeCurtain * 0.68 + fineStreaks * 0.36);

    // Emerald green base -> luminous arctic cyan mid -> soft violet/magenta crown
    float colorWave = fbm(vec2(vUv.x * 4.5 - uTime * 0.035, vUv.y * 1.8 + uSeed));
    vec3 col = mix(uColorBottom, uColorMid, smoothstep(0.16, 0.52, vUv.y + colorWave * 0.14));
    col = mix(col, uColorTop, smoothstep(0.46, 0.88, vUv.y + colorWave * 0.12));

    // Keep radiance refined so aurora shimmers crisply without washing into white bloom blobs
    float alpha = edgeFade * verticalProfile * curtain * 0.46 * uIntensity;
    vec3 finalCol = col * (0.82 + 0.28 * (1.0 - vUv.y));

    gl_FragColor = vec4(finalCol, alpha);
  }
`;

function createRibbonGeometry(
  curve: THREE.CatmullRomCurve3,
  height: number,
  segmentsU = 128,
  segmentsV = 20
): THREE.BufferGeometry {
  const positions: number[] = [];
  const uvs: number[] = [];
  const indices: number[] = [];

  for (let i = 0; i <= segmentsU; i++) {
    const u = i / segmentsU;
    const basePt = curve.getPoint(u);
    for (let j = 0; j <= segmentsV; j++) {
      const v = j / segmentsV;
      const leanZ = -v * v * 6.0;
      positions.push(basePt.x, basePt.y + v * height, basePt.z + leanZ);
      uvs.push(u, v);
    }
  }

  for (let i = 0; i < segmentsU; i++) {
    for (let j = 0; j < segmentsV; j++) {
      const a = i * (segmentsV + 1) + j;
      const b = (i + 1) * (segmentsV + 1) + j;
      const c = (i + 1) * (segmentsV + 1) + (j + 1);
      const d = i * (segmentsV + 1) + (j + 1);
      indices.push(a, b, d, b, c, d);
    }
  }

  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
  geo.setAttribute('uv', new THREE.Float32BufferAttribute(uvs, 2));
  geo.setIndex(indices);
  return geo;
}

export function createAuroraSystem(): AuroraSystem {
  const group = new THREE.Group();
  const materials: THREE.ShaderMaterial[] = [];

  // Sweeping non-overlapping northern sky arcs cleanly visible above the expanded Lapland fells
  const ribbonConfigs = [
    {
      points: [
        new THREE.Vector3(-220, 48, -142),
        new THREE.Vector3(-105, 56, -175),
        new THREE.Vector3(0, 52, -168),
        new THREE.Vector3(110, 58, -180),
        new THREE.Vector3(220, 48, -142),
      ],
      height: 74,
      seed: 0.18,
    },
    {
      points: [
        new THREE.Vector3(-190, 60, -198),
        new THREE.Vector3(-62, 68, -208),
        new THREE.Vector3(54, 65, -214),
        new THREE.Vector3(182, 62, -194),
      ],
      height: 78,
      seed: 1.52,
    },
    {
      points: [
        new THREE.Vector3(-150, 64, -118),
        new THREE.Vector3(-36, 72, -126),
        new THREE.Vector3(68, 68, -120),
        new THREE.Vector3(165, 62, -138),
      ],
      height: 60,
      seed: 2.84,
    },
  ];

  for (const cfg of ribbonConfigs) {
    const curve = new THREE.CatmullRomCurve3(cfg.points);
    const geo = createRibbonGeometry(curve, cfg.height);
    const mat = new THREE.ShaderMaterial({
      vertexShader: AURORA_VERTEX,
      fragmentShader: AURORA_FRAGMENT,
      uniforms: {
        uTime: { value: 0 },
        uIntensity: { value: 1.05 },
        uSeed: { value: cfg.seed },
        uColorBottom: { value: new THREE.Color(0.12, 0.94, 0.58) },
        uColorMid: { value: new THREE.Color(0.10, 0.74, 0.88) },
        uColorTop: { value: new THREE.Color(0.56, 0.24, 0.95) },
      },
      transparent: true,
      depthWrite: false,
      blending: THREE.AdditiveBlending,
      side: THREE.DoubleSide,
      fog: false,
    });

    const mesh = new THREE.Mesh(geo, mat);
    mesh.renderOrder = 2;
    group.add(mesh);
    materials.push(mat);
  }

  let intensityMult = 1.0;

  return {
    group,
    setPalette(palette: AuroraPalette) {
      intensityMult = palette.intensityMult;
      for (const mat of materials) {
        mat.uniforms.uColorBottom.value.set(palette.bottomColor);
        mat.uniforms.uColorMid.value.set(palette.midColor);
        mat.uniforms.uColorTop.value.set(palette.topColor);
      }
    },
    update(elapsed: number, intensity: number) {
      const scaled = intensity * intensityMult;
      for (const mat of materials) {
        mat.uniforms.uTime.value = elapsed;
        mat.uniforms.uIntensity.value = scaled;
      }
    },
  };
}
