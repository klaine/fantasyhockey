import * as THREE from 'three';

export type QualityLevel = 'low' | 'medium' | 'high';
export type CameraPresetId = 'broadcast' | 'action' | 'overview' | 'rinkside' | 'square' | 'aurora';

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
  broadcast: {
    id: 'broadcast',
    label: 'Broadcast Cam',
    position: new THREE.Vector3(0.0, 20.5, 31.0),
    target: new THREE.Vector3(0.0, 1.0, -1.5),
    fov: 44,
  },
  action: {
    id: 'action',
    label: 'Action End-Cam',
    position: new THREE.Vector3(-34.0, 16.5, 0.0),
    target: new THREE.Vector3(4.0, 1.0, 0.0),
    fov: 50,
  },
  overview: {
    id: 'overview',
    label: 'Village Overview',
    position: new THREE.Vector3(44.0, 21.0, 48.0),
    target: new THREE.Vector3(-1.5, 4.5, -5.0),
    fov: 48,
  },
  rinkside: {
    id: 'rinkside',
    label: 'Rinkside Ice',
    position: new THREE.Vector3(28.8, 3.05, 8.6),
    target: new THREE.Vector3(-18.0, 2.2, -1.5),
    fov: 52,
  },
  square: {
    id: 'square',
    label: 'Market Square',
    position: new THREE.Vector3(36.5, 5.2, 27.5),
    target: new THREE.Vector3(-5.0, 3.8, -4.5),
    fov: 50,
  },
  aurora: {
    id: 'aurora',
    label: 'Aurora Vista',
    position: new THREE.Vector3(19.0, 6.8, 38.5),
    target: new THREE.Vector3(-3.0, 19.5, -46.0),
    fov: 54,
  },
};

/**
 * Real regulation IIHF / Finnish Liiga ice hockey rink dimensions (1 unit = 1 meter):
 * - 60.0 m length × 28.0 m width (modern IIHF / Liiga standard)
 * - 8.5 m corner radius
 * - 4.0 m behind each goal line (goal lines at x = ±26.0 m)
 * - 22.86 m from end boards to blue lines (blue lines at x = ±7.14 m, neutral zone 14.28 m)
 * - 4.5 m faceoff circle radius, 1.80 m goal crease radius
 * - 1.07 m dasher board height, 2.1 m protective end glass
 */
export const RINK_DIMENSIONS = {
  length: 60.0,
  width: 28.0,
  cornerRadius: 8.5,
  goalLineOffset: 4.0, // from end boards -> goal line at ±26.0m
  blueLineFromEnd: 22.86, // from end boards -> blue line at ±7.14m
  faceoffCircleRadius: 4.5,
  faceoffDotFromGoal: 6.0, // x = ±20.0m
  faceoffDotOffsetZ: 7.0, // z = ±7.0m
  neutralDotFromBlue: 1.5, // x = ±5.64m
  creaseRadius: 1.8,
  boardHeight: 1.07,
  glassHeight: 2.1,
  iceY: 0.14,
  goalWidth: 1.83,
  goalHeight: 1.22,
  goalDepth: 1.12,
};

export const MATCH_CONFIG = {
  periodDurationSec: 120, // 2-minute snappy arcade periods
  overtimeDurationSec: 90, // 90-second sudden-death OT rounds
  totalPeriods: 3,
  penaltyDurationSec: 15, // 15-second Naughty Box power play
  goalCelebrationSec: 3.4,
  faceoffSetupSec: 1.6,
  slapShotThresholdSec: 0.22,
  slapShotMaxChargeSec: 0.92,
  passChargeStartSec: 0.12,
  passMaxChargeSec: 0.78,
  saucerThresholdSec: 0.24,
  skaterRadius: 0.46,
  goalieRadius: 0.56,
  puckRadius: 0.12, // slightly generous visual/gameplay scale on 60m rink
};
