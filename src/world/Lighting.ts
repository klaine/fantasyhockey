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
  const hemiLight = new THREE.HemisphereLight('#4775b8', '#15253d', 0.85);
  group.add(hemiLight);

  // 2. Crisp silver-blue Moonlight (Primary shadow-casting light)
  const moonLight = new THREE.DirectionalLight('#a8ceff', 1.35);
  moonLight.position.set(-34, 42, -38);
  moonLight.castShadow = true;
  moonLight.shadow.mapSize.set(2048, 2048);
  moonLight.shadow.camera.near = 6;
  moonLight.shadow.camera.far = 125;
  const d = 40;
  moonLight.shadow.camera.left = -d;
  moonLight.shadow.camera.right = d;
  moonLight.shadow.camera.top = d;
  moonLight.shadow.camera.bottom = -d;
  moonLight.shadow.bias = -0.0006;
  moonLight.shadow.normalBias = 0.03;
  group.add(moonLight);

  // 3. Subtle emerald-teal Aurora directional wash from the north
  const auroraLight = new THREE.DirectionalLight('#3af2b5', 0.42);
  auroraLight.position.set(10, 32, -55);
  group.add(auroraLight);

  // 4. Warm golden pools over the ice hockey rink (matching the 4 rink floodlight towers)
  // Using 2 strategic warm overhead lights + subtle corner accents keeps frame rate silky smooth
  const rinkLightWest = new THREE.PointLight('#ffbe6b', 42, 28, 1.55);
  rinkLightWest.position.set(-7.5, 6.2, 0);
  group.add(rinkLightWest);

  const rinkLightEast = new THREE.PointLight('#ffbe6b', 42, 28, 1.55);
  rinkLightEast.position.set(7.5, 6.2, 0);
  group.add(rinkLightEast);

  // 5. Giant Christmas Tree warm golden glow
  const treeLight = new THREE.PointLight('#ffad4a', 32, 22, 1.6);
  treeLight.position.set(-18.5, 5.2, -9.5);
  group.add(treeLight);

  // 6. Cozy market square & brazier warm flickering accent lights
  const brazierLightA = new THREE.PointLight('#ff7e2e', 18, 16, 1.7);
  brazierLightA.position.set(14.8, 1.8, 9.8);
  group.add(brazierLightA);

  const brazierLightB = new THREE.PointLight('#ff8436', 16, 15, 1.7);
  brazierLightB.position.set(-14.6, 1.8, 9.6);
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
      // Subtle aurora pulsing tint on snow and ice
      const auroraPulse = 0.8 + 0.2 * Math.sin(elapsed * 0.7) * Math.cos(elapsed * 0.37);
      auroraLight.intensity = 0.44 * auroraIntensity * auroraPulse;

      // Gentle firelight flicker on the village braziers
      brazierLightA.intensity =
        17.5 + Math.sin(elapsed * 7.3) * 2.2 + Math.cos(elapsed * 13.1) * 1.2;
      brazierLightB.intensity =
        15.5 + Math.cos(elapsed * 6.7 + 1.2) * 2.0 + Math.sin(elapsed * 11.9) * 1.1;
    },
  };
}
