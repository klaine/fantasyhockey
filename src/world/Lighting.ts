import * as THREE from 'three';
import { QUALITY_PRESETS, type QualityLevel } from '../config/settings';

export interface LightingSystem {
  group: THREE.Group;
  moonLight: THREE.DirectionalLight;
  setQuality: (level: QualityLevel) => void;
  update: (elapsed: number, auroraIntensity: number) => void;
}

export function createLightingSystem(): LightingSystem {
  const group = new THREE.Group();

  // 1. Arctic polar-night sky/snow hemisphere fill
  const hemiLight = new THREE.HemisphereLight('#4775b8', '#15253d', 0.88);
  group.add(hemiLight);

  // 2. Crisp silver-blue Moonlight (Primary shadow-casting light covering the full 60m square)
  const moonLight = new THREE.DirectionalLight('#a8ceff', 1.35);
  moonLight.position.set(-48, 56, -54);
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
  const rinkLightWest = new THREE.PointLight('#ffbe6b', 72, 44, 1.45);
  rinkLightWest.position.set(-20.0, 9.2, 0);
  group.add(rinkLightWest);

  const rinkLightCenter = new THREE.PointLight('#ffc878', 78, 46, 1.45);
  rinkLightCenter.position.set(0.0, 9.8, 0);
  group.add(rinkLightCenter);

  const rinkLightEast = new THREE.PointLight('#ffbe6b', 72, 44, 1.45);
  rinkLightEast.position.set(20.0, 9.2, 0);
  group.add(rinkLightEast);

  // 5. Giant Christmas Tree warm golden glow (anchored at NW square corner)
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
    update(elapsed: number, auroraIntensity: number) {
      const auroraPulse = 0.8 + 0.2 * Math.sin(elapsed * 0.7) * Math.cos(elapsed * 0.37);
      auroraLight.intensity = 0.44 * auroraIntensity * auroraPulse;

      brazierLightA.intensity =
        23.5 + Math.sin(elapsed * 7.3) * 2.8 + Math.cos(elapsed * 13.1) * 1.4;
      brazierLightB.intensity =
        21.5 + Math.cos(elapsed * 6.7 + 1.2) * 2.4 + Math.sin(elapsed * 11.9) * 1.3;
    },
  };
}
