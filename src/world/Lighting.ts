import * as THREE from 'three';
import { QUALITY_PRESETS, type QualityLevel } from '../config/settings';

export interface LightingThemeConfig {
  duskHemiSky: string;
  blueHemiSky: string;
  nightHemiSky: string;
  duskHemiGround: string;
  blueHemiGround: string;
  nightHemiGround: string;
  duskDirColor: string;
  blueDirColor: string;
  nightDirColor: string;
  duskFogColor: string;
  blueFogColor: string;
  nightFogColor: string;
  fogDensity: number;
  auroraLightColor: string;
  rinkLightColor: string;
  landmarkLightColor: string;
  landmarkLightIntensity: number;
  brazierLightColorA: string;
  brazierLightColorB: string;
}

export interface LightingSystem {
  group: THREE.Group;
  moonLight: THREE.DirectionalLight;
  setQuality: (level: QualityLevel) => void;
  setTheme: (cfg: LightingThemeConfig, scene: THREE.Scene) => void;
  update: (
    elapsed: number,
    auroraIntensity: number,
    nightFactor: number,
    scene: THREE.Scene
  ) => void;
}

export function createLightingSystem(): LightingSystem {
  const group = new THREE.Group();

  // 1. Arctic sky/snow hemisphere fill (interpolates dynamically with time of day)
  const hemiLight = new THREE.HemisphereLight('#4775b8', '#15253d', 0.88);
  group.add(hemiLight);

  // 2. Primary Directional Light aligned with visible sky moon & PMREM specular key (0.36, 0.37, -0.86)
  const moonLight = new THREE.DirectionalLight('#a8ceff', 1.35);
  moonLight.position.set(36, 46, -82);
  moonLight.castShadow = true;
  moonLight.shadow.mapSize.set(2048, 2048);
  moonLight.shadow.camera.near = 10;
  moonLight.shadow.camera.far = 190;
  const d = 66;
  moonLight.shadow.camera.left = -d;
  moonLight.shadow.camera.right = d;
  moonLight.shadow.camera.top = d;
  moonLight.shadow.camera.bottom = -d;
  moonLight.shadow.bias = -0.00055;
  moonLight.shadow.normalBias = 0.04;
  group.add(moonLight);

  // 3. Subtle emerald-teal Aurora directional wash from the north
  const auroraLight = new THREE.DirectionalLight('#3af2b5', 0.42);
  auroraLight.position.set(12, 42, -75);
  group.add(auroraLight);

  // 4. Three balanced warm stadium light pools spanning the full 60m regulation ice sheet
  const rinkLightWest = new THREE.PointLight('#ffbe6b', 56, 50, 1.45);
  rinkLightWest.position.set(-20.0, 11.2, 0);
  group.add(rinkLightWest);

  const rinkLightCenter = new THREE.PointLight('#ffc878', 60, 52, 1.45);
  rinkLightCenter.position.set(0.0, 11.8, 0);
  group.add(rinkLightCenter);

  const rinkLightEast = new THREE.PointLight('#ffbe6b', 56, 50, 1.45);
  rinkLightEast.position.set(20.0, 11.2, 0);
  group.add(rinkLightEast);

  // 5. Giant Christmas Tree warm golden glow
  const treeLight = new THREE.PointLight('#ffad4a', 46, 28, 1.55);
  treeLight.position.set(-34.0, 6.8, -17.5);
  group.add(treeLight);

  // 6. Cozy market square & brazier warm flickering accent lights
  const brazierLightA = new THREE.PointLight('#ff7e2e', 24, 20, 1.65);
  brazierLightA.position.set(31.0, 2.0, 17.5);
  group.add(brazierLightA);

  const brazierLightB = new THREE.PointLight('#ff8436', 22, 19, 1.65);
  brazierLightB.position.set(-30.5, 2.0, 17.2);
  group.add(brazierLightB);

  // Pre-allocated color endpoints for zero GC allocation inside the animation loop
  const duskHemiSky = new THREE.Color('#9fb8e2');
  const blueHemiSky = new THREE.Color('#6387c4');
  const nightHemiSky = new THREE.Color('#4775b8');

  const duskHemiGround = new THREE.Color('#5a5473');
  const blueHemiGround = new THREE.Color('#273a5c');
  const nightHemiGround = new THREE.Color('#15253d');

  const duskDirColor = new THREE.Color('#ffbe92');
  const blueDirColor = new THREE.Color('#b6ccfa');
  const nightDirColor = new THREE.Color('#a8ceff');

  const duskFogColor = new THREE.Color('#4d465c');
  const blueFogColor = new THREE.Color('#192846');
  const nightFogColor = new THREE.Color('#081326');
  let landmarkBaseIntensity = 46;

  const tmpColor = new THREE.Color();

  return {
    group,
    moonLight,
    setQuality(level: QualityLevel) {
      const size = QUALITY_PRESETS[level].shadowMapSize;
      if (moonLight.shadow.mapSize.width !== size) {
        moonLight.shadow.mapSize.set(size, size);
        moonLight.shadow.map?.dispose();
        moonLight.shadow.map = null;
      }
    },
    setTheme(cfg: LightingThemeConfig, scene: THREE.Scene) {
      duskHemiSky.set(cfg.duskHemiSky);
      blueHemiSky.set(cfg.blueHemiSky);
      nightHemiSky.set(cfg.nightHemiSky);
      duskHemiGround.set(cfg.duskHemiGround);
      blueHemiGround.set(cfg.blueHemiGround);
      nightHemiGround.set(cfg.nightHemiGround);
      duskDirColor.set(cfg.duskDirColor);
      blueDirColor.set(cfg.blueDirColor);
      nightDirColor.set(cfg.nightDirColor);
      duskFogColor.set(cfg.duskFogColor);
      blueFogColor.set(cfg.blueFogColor);
      nightFogColor.set(cfg.nightFogColor);
      auroraLight.color.set(cfg.auroraLightColor);
      rinkLightWest.color.set(cfg.rinkLightColor);
      rinkLightCenter.color.set(cfg.rinkLightColor);
      rinkLightEast.color.set(cfg.rinkLightColor);
      treeLight.color.set(cfg.landmarkLightColor);
      landmarkBaseIntensity = cfg.landmarkLightIntensity;
      brazierLightA.color.set(cfg.brazierLightColorA);
      brazierLightB.color.set(cfg.brazierLightColorB);
      if (scene.fog instanceof THREE.FogExp2) {
        scene.fog.density = cfg.fogDensity;
      }
    },
    update(
      elapsed: number,
      auroraIntensity: number,
      nightFactor: number,
      scene: THREE.Scene
    ) {
      const t1 = THREE.MathUtils.smoothstep(nightFactor, 0.0, 0.5);
      const t2 = THREE.MathUtils.smoothstep(nightFactor, 0.5, 1.0);

      // Hemisphere sky & ground bounce
      hemiLight.color.copy(duskHemiSky).lerp(blueHemiSky, t1).lerp(nightHemiSky, t2);
      hemiLight.groundColor
        .copy(duskHemiGround)
        .lerp(blueHemiGround, t1)
        .lerp(nightHemiGround, t2);
      hemiLight.intensity = THREE.MathUtils.lerp(1.55, 0.88, THREE.MathUtils.smoothstep(nightFactor, 0, 0.9));

      // Primary directional light (low Arctic dusk sun -> crisp moonlight)
      moonLight.color.copy(duskDirColor).lerp(blueDirColor, t1).lerp(nightDirColor, t2);
      moonLight.intensity = THREE.MathUtils.lerp(2.05, 1.35, THREE.MathUtils.smoothstep(nightFactor, 0, 0.85));
      // Soften cool polar-night IBL reflections slightly during warm Kaamos dusk
      scene.environmentIntensity = THREE.MathUtils.lerp(0.55, 0.88, THREE.MathUtils.smoothstep(nightFactor, 0.1, 0.85));

      // Fog & scene background tint match the horizon seamlessly
      if (scene.fog instanceof THREE.FogExp2) {
        tmpColor.copy(duskFogColor).lerp(blueFogColor, t1).lerp(nightFogColor, t2);
        scene.fog.color.copy(tmpColor);
        if (scene.background instanceof THREE.Color) {
          scene.background.copy(tmpColor);
        }
      }

      // Warm village & rink stadium lights glow softly in dusk and shine brilliantly as night falls
      const lampScale = THREE.MathUtils.lerp(0.55, 1.0, THREE.MathUtils.smoothstep(nightFactor, 0.1, 0.75));
      rinkLightWest.intensity = 56 * lampScale;
      rinkLightCenter.intensity = 60 * lampScale;
      rinkLightEast.intensity = 56 * lampScale;
      treeLight.intensity = landmarkBaseIntensity * lampScale;

      // Subtle aurora pulsing tint on snow and ice (strongest in polar night)
      const auroraNightVis = THREE.MathUtils.smoothstep(nightFactor, 0.18, 0.82);
      const auroraPulse = 0.8 + 0.2 * Math.sin(elapsed * 0.7) * Math.cos(elapsed * 0.37);
      auroraLight.intensity = 0.44 * auroraIntensity * auroraPulse * auroraNightVis;

      // Brazier firelight flicker
      brazierLightA.intensity =
        (23.5 + Math.sin(elapsed * 7.3) * 2.8 + Math.cos(elapsed * 13.1) * 1.4) *
        (0.7 + 0.3 * lampScale);
      brazierLightB.intensity =
        (21.5 + Math.cos(elapsed * 6.7 + 1.2) * 2.4 + Math.sin(elapsed * 11.9) * 1.3) *
        (0.7 + 0.3 * lampScale);
    },
  };
}
