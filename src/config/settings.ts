import * as THREE from 'three';

export type QualityLevel = 'low' | 'medium' | 'high';
export type CameraPresetId = 'overview' | 'rinkside' | 'square' | 'aurora';

export interface QualityConfig {
  pixelRatioCap: number;
  shadowMapSize: number;
  bloomEnabled: boolean;
  bloomStrength: number;
  bloomRadius: number;
  bloomThreshold: number;
  snowFactor: number;
}

export const QUALITY_PRESETS: Record<QualityLevel, QualityConfig> = {
  low: {
    pixelRatioCap: 1.0,
    shadowMapSize: 1024,
    bloomEnabled: false,
    bloomStrength: 0.28,
    bloomRadius: 0.38,
    bloomThreshold: 0.88,
    snowFactor: 0.45,
  },
  medium: {
    pixelRatioCap: 1.5,
    shadowMapSize: 1536,
    bloomEnabled: true,
    bloomStrength: 0.36,
    bloomRadius: 0.44,
    bloomThreshold: 0.84,
    snowFactor: 0.75,
  },
  high: {
    pixelRatioCap: 2.0,
    shadowMapSize: 2048,
    bloomEnabled: true,
    bloomStrength: 0.42,
    bloomRadius: 0.5,
    bloomThreshold: 0.82,
    snowFactor: 1.0,
  },
};

export interface CameraPreset {
  id: CameraPresetId;
  label: string;
  position: THREE.Vector3;
  target: THREE.Vector3;
  fov: number;
}

export const CAMERA_PRESETS: Record<CameraPresetId, CameraPreset> = {
  overview: {
    id: 'overview',
    label: 'Village Overview',
    position: new THREE.Vector3(26.5, 12.2, 29.0),
    target: new THREE.Vector3(-1.5, 4.6, -4.5),
    fov: 48,
  },
  rinkside: {
    id: 'rinkside',
    label: 'Rinkside Ice',
    position: new THREE.Vector3(11.4, 2.45, 5.4),
    target: new THREE.Vector3(-8.2, 2.35, -3.4),
    fov: 52,
  },
  square: {
    id: 'square',
    label: 'Market Square',
    position: new THREE.Vector3(22.0, 3.6, 15.6),
    target: new THREE.Vector3(-3.5, 3.4, -3.5),
    fov: 49,
  },
  aurora: {
    id: 'aurora',
    label: 'Aurora Vista',
    position: new THREE.Vector3(11.5, 5.2, 24.0),
    target: new THREE.Vector3(-2.5, 13.5, -26.0),
    fov: 54,
  },
};

export const RINK_DIMENSIONS = {
  length: 26, // X axis (-13 to +13)
  width: 15, // Z axis (-7.5 to +7.5)
  cornerRadius: 3.6,
  boardHeight: 1.15,
  glassHeight: 1.25,
  iceY: 0.08,
};
