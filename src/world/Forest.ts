import * as THREE from 'three';
import type { TeamId } from '../config/teams';
import type { AssetFactory } from '../core/AssetFactory';
import { getBiomeTerrainHeight, getSquareNormalizedRadius, getTerrainHeight } from './Terrain';

export interface ForestThemeConfig {
  biomeId: TeamId;
  trunkColor: string;
  palette: [string, string, string, string];
  snowAmount: number;
  snowTintA: string;
  snowTintB: string;
  showDistantCabins: boolean;
}

export interface ForestSystem {
  group: THREE.Group;
  setTheme: (cfg: ForestThemeConfig) => void;
  update: (elapsed: number) => void;
}

function mulberry32(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a |= 0;
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/**
 * Procedurally sculpts a multi-whorl, shaggy, drooping Lapland spruce crown into a single BufferGeometry:
 * - 7 overlapping irregular branch whorls with 6-9 drooping bough lobes each
 * - Jagged branch-tip hems so silhouettes read as organic evergreens rather than smooth cones
 * - Baked vertex ambient occlusion (deep shadow core -> sunlit outer pine needles)
 */
export function createShaggySpruceCrownGeometry(whorlCount = 7, height = 7.4, baseRadius = 2.15): THREE.BufferGeometry {
  const positions: number[] = [];
  const uvs: number[] = [];
  const colors: number[] = [];
  const indices: number[] = [];

  const radialSegs = 20;
  const ringSegs = 4; // apex -> upper -> mid -> lower drooping hem -> tucked underside
  let vertexOffset = 0;

  const innerCol = new THREE.Color('#0c2117');
  const outerCol = new THREE.Color('#27543b');
  const tmpCol = new THREE.Color();

  for (let w = 0; w < whorlCount; w++) {
    const tW = w / (whorlCount - 1); // 0 bottom .. 1 top
    const whorlBaseY = 1.05 + tW * (height - 1.35);
    const whorlH = THREE.MathUtils.lerp(2.25, 1.45, tW);
    const maxR = baseRadius * Math.pow(1 - tW * 0.86, 0.92);
    const lobes = Math.max(5, Math.round(9 - tW * 3.5));
    const seed = w * 2.37 + 0.65;

    for (let j = 0; j <= ringSegs; j++) {
      const v = j / ringSegs; // 0 = top peak of whorl, 0.75 = outer drooping tip, 1.0 = tucked underside
      const isUnderside = j === ringSegs;
      const rFactor = isUnderside ? 0.32 : Math.pow(v / 0.75, 0.95);
      const yProfile = isUnderside
        ? 0.08
        : 1.0 - Math.pow(v / 0.75, 1.15) * 0.92;

      for (let i = 0; i <= radialSegs; i++) {
        const u = i / radialSegs;
        const angle = u * Math.PI * 2;

        // Organic branch lobe clustering + secondary twig raggedness
        const lobeWave =
          Math.sin(angle * lobes + seed) * 0.24 +
          Math.cos(angle * (lobes * 2 - 1) - seed * 1.4) * 0.11 +
          Math.sin(angle * 3.0 + seed * 0.5) * 0.08;

        const r = maxR * rFactor * (1.0 + lobeWave * Math.min(1, rFactor * 1.25));

        // Heavy Arctic snow bends outer branch tips gracefully downward
        const droop = isUnderside
          ? 0.0
          : Math.pow(rFactor, 1.8) * (0.34 + 0.18 * Math.max(0, lobeWave));
        const hemJitter = isUnderside
          ? 0.0
          : Math.sin(angle * (lobes * 2 + 1) + seed) * 0.09 * rFactor;

        const px = Math.cos(angle) * r;
        const pz = Math.sin(angle) * r;
        const py = whorlBaseY + yProfile * whorlH - droop + hemJitter;

        positions.push(px, py, pz);
        uvs.push(u * 2.5, v * 1.4 + tW);

        // Baked AO: dark shadowed underside & interior, brighter tips & upper canopy
        const ao = isUnderside ? 0.18 : THREE.MathUtils.clamp(0.28 + rFactor * 0.52 + tW * 0.28, 0, 1);
        tmpCol.copy(innerCol).lerp(outerCol, ao);
        colors.push(tmpCol.r, tmpCol.g, tmpCol.b);
      }
    }

    const rowStride = radialSegs + 1;
    for (let j = 0; j < ringSegs; j++) {
      for (let i = 0; i < radialSegs; i++) {
        const a = vertexOffset + j * rowStride + i;
        const b = a + 1;
        const c = a + rowStride;
        const d = c + 1;
        indices.push(a, c, b, b, c, d);
      }
    }
    vertexOffset += (ringSegs + 1) * rowStride;
  }

  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
  geo.setAttribute('uv', new THREE.Float32BufferAttribute(uvs, 2));
  geo.setAttribute('color', new THREE.Float32BufferAttribute(colors, 3));
  geo.setIndex(indices);
  geo.computeVertexNormals();
  return geo;
}

/**
 * Enhances a spruce foliage PBR material with:
 * 1. Per-tree organic wind sway in the vertex shader
 * 2. World-normal top-down snow accumulation in the fragment shader (snow clings naturally to shaggy bough tops!)
 */
export function applySpruceSnowAndWindShader(
  mat: THREE.MeshStandardMaterial,
  timeUniform: { value: number },
  snowAmount: number | { value: number } = 0.62,
  snowTintAUniform: { value: THREE.Color } = { value: new THREE.Color(0.76, 0.85, 0.96) },
  snowTintBUniform: { value: THREE.Color } = { value: new THREE.Color(0.92, 0.96, 1.0) }
): void {
  const snowAmountUniform =
    typeof snowAmount === 'number' ? { value: snowAmount } : snowAmount;
  mat.onBeforeCompile = (shader) => {
    shader.uniforms.uWindTime = timeUniform;
    shader.uniforms.uSnowAmount = snowAmountUniform;
    shader.uniforms.uSnowTintA = snowTintAUniform;
    shader.uniforms.uSnowTintB = snowTintBUniform;

    shader.vertexShader = shader.vertexShader
      .replace(
        '#include <common>',
        `#include <common>
        uniform float uWindTime;
        varying vec3 vSpruceWorldPos;
        varying vec3 vSpruceWorldNormal;`
      )
      .replace(
        '#include <begin_vertex>',
        `#include <begin_vertex>
        float spruceHeightRatio = clamp((position.y - 1.0) / 7.5, 0.0, 1.0);
        float spruceBend = spruceHeightRatio * spruceHeightRatio;
        #ifdef USE_INSTANCING
          float windPhase = instanceMatrix[3].x * 0.21 + instanceMatrix[3].z * 0.17;
        #else
          float windPhase = 0.7;
        #endif
        transformed.x += sin(uWindTime * 1.12 + windPhase) * 0.22 * spruceBend;
        transformed.z += cos(uWindTime * 0.84 + windPhase * 1.3) * 0.14 * spruceBend;`
      )
      .replace(
        '#include <worldpos_vertex>',
        `#include <worldpos_vertex>
        #ifdef USE_INSTANCING
          vSpruceWorldPos = (modelMatrix * instanceMatrix * vec4(transformed, 1.0)).xyz;
          mat3 spInstN = mat3(instanceMatrix);
          vec3 spInv = vec3(
            1.0 / max(dot(spInstN[0], spInstN[0]), 1e-4),
            1.0 / max(dot(spInstN[1], spInstN[1]), 1e-4),
            1.0 / max(dot(spInstN[2], spInstN[2]), 1e-4)
          );
          mat3 spInvT = mat3(spInstN[0] * spInv.x, spInstN[1] * spInv.y, spInstN[2] * spInv.z);
          vSpruceWorldNormal = normalize(mat3(modelMatrix) * spInvT * objectNormal);
        #else
          vSpruceWorldPos = (modelMatrix * vec4(transformed, 1.0)).xyz;
          vSpruceWorldNormal = normalize(mat3(modelMatrix) * objectNormal);
        #endif`
      );

    shader.fragmentShader = shader.fragmentShader
      .replace(
        '#include <common>',
        `#include <common>
        uniform float uSnowAmount;
        uniform vec3 uSnowTintA;
        uniform vec3 uSnowTintB;
        varying vec3 vSpruceWorldPos;
        varying vec3 vSpruceWorldNormal;
        float spruceHash(vec2 p) {
          p = fract(p * vec2(123.34, 456.21));
          p += dot(p, p + 45.32);
          return fract(p.x * p.y);
        }
        float spruceNoise(vec2 p) {
          vec2 i = floor(p);
          vec2 f = fract(p);
          vec2 u = f * f * (3.0 - 2.0 * f);
          return mix(
            mix(spruceHash(i), spruceHash(i + vec2(1.0, 0.0)), u.x),
            mix(spruceHash(i + vec2(0.0, 1.0)), spruceHash(i + vec2(1.0, 1.0)), u.x),
            u.y
          );
        }`
      )
      .replace(
        '#include <color_fragment>',
        `#include <color_fragment>
        float nSnow = spruceNoise(vSpruceWorldPos.xz * 1.35 + vSpruceWorldPos.y * 0.45);
        float nFine = spruceNoise(vSpruceWorldPos.xz * 4.5 - vSpruceWorldPos.y * 1.2);
        float upDot = vSpruceWorldNormal.y;
        float snowThreshold = 1.0 - uSnowAmount;
        float snowMask = smoothstep(snowThreshold - 0.16, snowThreshold + 0.22, upDot + (nSnow - 0.45) * 0.36 + (nFine - 0.5) * 0.14);
        vec3 snowTint = mix(uSnowTintA, uSnowTintB, nFine);
        diffuseColor.rgb = mix(diffuseColor.rgb, snowTint, snowMask * 0.92);`
      )
      .replace(
        '#include <roughnessmap_fragment>',
        `#include <roughnessmap_fragment>
        float rSnowMask = smoothstep(0.32, 0.68, vSpruceWorldNormal.y);
        roughnessFactor = mix(roughnessFactor, 0.62, rSnowMask * 0.7);`
      );
  };
}

const WEDGES = 10;

export function createForest(assets: AssetFactory): ForestSystem {
  const group = new THREE.Group();
  const rand = mulberry32(2026);
  const windTimeUniform = { value: 0 };

  // Collect valid tree placements in concentric Lapland forest rings outside the expanded 60m square
  const trees: {
    x: number;
    y: number;
    z: number;
    scale: number;
    scaleY: number;
    rotY: number;
    tiltX: number;
    tiltZ: number;
  }[] = [];
  const targetCount = 420;
  let attempts = 0;

  while (trees.length < targetCount && attempts < 3600) {
    attempts++;
    const angle = rand() * Math.PI * 2;
    const radius = 32.0 + Math.pow(rand(), 1.1) * 145;
    const x = Math.cos(angle) * radius;
    const z = Math.sin(angle) * radius;

    if (getSquareNormalizedRadius(x, z) < 1.16) continue;
    // Keep immediate south-east overview camera corridor clear
    if (x > 20 && x < 58 && z > 20 && z < 62) continue;

    let tooClose = false;
    for (let i = Math.max(0, trees.length - 55); i < trees.length; i++) {
      const dx = trees[i].x - x;
      const dz = trees[i].z - z;
      if (dx * dx + dz * dz < 15.0) {
        tooClose = true;
        break;
      }
    }
    if (tooClose) continue;

    const y = getTerrainHeight(x, z);
    const scale = 0.78 + rand() * 0.95;
    trees.push({
      x,
      y,
      z,
      scale,
      scaleY: scale * (0.9 + rand() * 0.32),
      rotY: rand() * Math.PI * 2,
      tiltX: (rand() - 0.5) * 0.06,
      tiltZ: (rand() - 0.5) * 0.06,
    });
  }

  const trunkGeo = new THREE.CylinderGeometry(0.14, 0.34, 2.5, 8);
  trunkGeo.translate(0, 1.25, 0);
  const trunkMat = new THREE.MeshStandardMaterial({
    map: assets.textures.timberColor,
    normalMap: assets.textures.timberNormal,
    normalScale: new THREE.Vector2(0.8, 0.8),
    color: '#4a3222',
    roughness: 0.94,
  });

  const crownGeo = createShaggySpruceCrownGeometry(7, 7.6, 2.25);
  const crownMat = new THREE.MeshStandardMaterial({
    map: assets.textures.pineNeedleColor,
    normalMap: assets.textures.pineNeedleNormal,
    normalScale: new THREE.Vector2(1.1, 1.1),
    vertexColors: true,
    roughness: 0.88,
    metalness: 0.03,
  });
  const snowAmountUniform = { value: 0.64 };
  const snowTintAUniform = { value: new THREE.Color(0.76, 0.85, 0.96) };
  const snowTintBUniform = { value: new THREE.Color(0.92, 0.96, 1.0) };
  applySpruceSnowAndWindShader(crownMat, windTimeUniform, snowAmountUniform, snowTintAUniform, snowTintBUniform);

  // One set of trees per direction from the rink, so the ones behind the camera are skipped
  const wedges: { trunks: THREE.InstancedMesh; crowns: THREE.InstancedMesh; trees: number[] }[] = [];
  const byWedge: number[][] = Array.from({ length: WEDGES }, () => []);
  trees.forEach((tr, i) => {
    const turn = Math.atan2(tr.z, tr.x) / (Math.PI * 2) + 0.5;
    byWedge[Math.min(WEDGES - 1, Math.floor(turn * WEDGES))].push(i);
  });
  for (const list of byWedge) {
    if (list.length === 0) continue;
    const trunks = new THREE.InstancedMesh(trunkGeo, trunkMat, list.length);
    const crowns = new THREE.InstancedMesh(crownGeo, crownMat, list.length);
    trunks.castShadow = true;
    crowns.castShadow = true;
    crowns.receiveShadow = true;
    wedges.push({ trunks, crowns, trees: list });
    group.add(trunks, crowns);
  }

  const dummy = new THREE.Object3D();
  const pinePalette = [
    new THREE.Color('#c8e2d2'),
    new THREE.Color('#d6ece0'),
    new THREE.Color('#b6d4c4'),
    new THREE.Color('#e0f0e6'),
  ];

  /** `groundAt` returns null where no tree should stand. */
  const plant = (palette: readonly THREE.Color[], groundAt: (i: number) => number | null): void => {
    for (const { trunks, crowns, trees: list } of wedges) {
      list.forEach((i, slot) => {
        const tr = trees[i];
        const y = groundAt(i);
        dummy.position.set(tr.x, (y ?? 0) - 0.22, tr.z);
        dummy.rotation.set(tr.tiltX, tr.rotY, tr.tiltZ);
        if (y === null) dummy.scale.set(0, 0, 0);
        else dummy.scale.set(tr.scale, tr.scaleY, tr.scale);
        dummy.updateMatrix();
        trunks.setMatrixAt(slot, dummy.matrix);
        crowns.setMatrixAt(slot, dummy.matrix);
        crowns.setColorAt(slot, palette[i % 4]);
      });
      trunks.instanceMatrix.needsUpdate = true;
      crowns.instanceMatrix.needsUpdate = true;
      if (crowns.instanceColor) crowns.instanceColor.needsUpdate = true;
      trunks.computeBoundingSphere();
      crowns.computeBoundingSphere();
    }
  };
  plant(pinePalette, (i) => trees[i].y);

  // Distant cozy silhouette hillside cabins perched on the snowy Lapland fells
  const distantCabins: [number, number, number][] = [
    [-86, -104, 0.58],
    [68, -118, -0.45],
    [-116, -38, 1.15],
    [108, -58, -1.0],
  ];
  const distWallMat = new THREE.MeshStandardMaterial({
    map: assets.textures.timberColor,
    color: '#3e291c',
    roughness: 0.92,
  });
  const distSnowMat = new THREE.MeshStandardMaterial({
    color: '#dcebfa',
    map: assets.textures.snowColor,
    roughness: 0.72,
  });
  const distWinMat = new THREE.MeshStandardMaterial({
    color: '#ffe29c',
    emissive: '#ffad44',
    emissiveIntensity: 1.9,
    roughness: 0.3,
  });

  const cabinsGroup = new THREE.Group();
  for (const [dx, dz, rotY] of distantCabins) {
    const dy = getTerrainHeight(dx, dz);
    const cabin = new THREE.Group();
    cabin.position.set(dx, dy - 0.2, dz);
    cabin.rotation.y = rotY;

    const body = new THREE.Mesh(new THREE.BoxGeometry(3.8, 2.4, 3.2), distWallMat);
    body.position.y = 1.2;
    const roof = new THREE.Mesh(new THREE.ConeGeometry(3.2, 2.1, 4), distSnowMat);
    roof.rotation.y = Math.PI / 4;
    roof.position.y = 3.35;
    const win = new THREE.Mesh(new THREE.PlaneGeometry(0.95, 0.85), distWinMat);
    win.position.set(0, 1.35, 1.62);

    cabin.add(body, roof, win);
    cabinsGroup.add(cabin);
  }
  group.add(cabinsGroup);

  const tmpPaletteColors = [
    new THREE.Color(),
    new THREE.Color(),
    new THREE.Color(),
    new THREE.Color(),
  ];

  return {
    group,
    setTheme(cfg: ForestThemeConfig) {
      trunkMat.color.set(cfg.trunkColor);
      snowAmountUniform.value = cfg.snowAmount;
      snowTintAUniform.value.set(cfg.snowTintA);
      snowTintBUniform.value.set(cfg.snowTintB);
      cabinsGroup.visible = cfg.showDistantCabins;
      for (let p = 0; p < 4; p++) {
        tmpPaletteColors[p].set(cfg.palette[p]);
      }
      plant(tmpPaletteColors, (i) => {
        const gy = getBiomeTerrainHeight(trees[i].x, trees[i].z, cfg.biomeId);
        // Hide trees that would sit submerged inside fjord coves, mirror lakes, or bog marsh channels
        const submerged =
          (cfg.biomeId === 'nordic' && gy < -0.15) ||
          (cfg.biomeId === 'sami' && gy < 0.02) ||
          (cfg.biomeId === 'trolls' && gy < 0.14);
        return submerged ? null : gy;
      });
    },
    update(elapsed: number) {
      windTimeUniform.value = elapsed;
    },
  };
}
