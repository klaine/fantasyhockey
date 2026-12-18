import * as THREE from 'three';
import { OrbitControls } from 'three/examples/jsm/controls/OrbitControls.js';
import { CAMERA_PRESETS, type CameraPresetId } from '../config/settings';

export class CameraRig {
  public readonly controls: OrbitControls;
  private readonly camera: THREE.PerspectiveCamera;

  private isTransitioning = false;
  private transitionProgress = 0;
  private transitionDuration = 1.45;
  private startPos = new THREE.Vector3();
  private endPos = new THREE.Vector3();
  private startTarget = new THREE.Vector3();
  private endTarget = new THREE.Vector3();
  private startFov = 46;
  private endFov = 46;

  public autoOrbit = false;
  private activePreset: CameraPresetId = 'overview';

  constructor(camera: THREE.PerspectiveCamera, domElement: HTMLElement) {
    this.camera = camera;
    this.controls = new OrbitControls(camera, domElement);
    this.controls.enableDamping = true;
    this.controls.dampingFactor = 0.06;
    this.controls.rotateSpeed = 0.65;
    this.controls.panSpeed = 0.65;
    this.controls.zoomSpeed = 0.85;
    this.controls.minDistance = 8.0;
    this.controls.maxDistance = 122;
    this.controls.minPolarAngle = 0.14;
    this.controls.maxPolarAngle = Math.PI * 0.485;
    this.controls.autoRotateSpeed = 0.42;

    // Cancel camera preset lerp if the user drags manually
    this.controls.addEventListener('start', () => {
      this.isTransitioning = false;
    });

    const initial = CAMERA_PRESETS.overview;
    this.camera.position.copy(initial.position);
    this.camera.fov = initial.fov;
    this.camera.updateProjectionMatrix();
    this.controls.target.copy(initial.target);
    this.controls.update();
  }

  public goToPreset(id: CameraPresetId): void {
    const preset = CAMERA_PRESETS[id];
    if (!preset) return;
    this.activePreset = id;

    this.startPos.copy(this.camera.position);
    this.endPos.copy(preset.position);
    this.startTarget.copy(this.controls.target);
    this.endTarget.copy(preset.target);
    this.startFov = this.camera.fov;
    this.endFov = preset.fov;

    this.transitionProgress = 0;
    this.isTransitioning = true;
  }

  public getActivePreset(): CameraPresetId {
    return this.activePreset;
  }

  public setAutoOrbit(enabled: boolean): void {
    this.autoOrbit = enabled;
    this.controls.autoRotate = enabled;
  }

  public update(delta: number): void {
    if (this.isTransitioning) {
      this.transitionProgress = Math.min(
        1,
        this.transitionProgress + delta / this.transitionDuration
      );
      // Cubic ease-in-out
      const t =
        this.transitionProgress < 0.5
          ? 4 * this.transitionProgress * this.transitionProgress * this.transitionProgress
          : 1 - Math.pow(-2 * this.transitionProgress + 2, 3) / 2;

      this.camera.position.lerpVectors(this.startPos, this.endPos, t);
      this.controls.target.lerpVectors(this.startTarget, this.endTarget, t);
      this.camera.fov = THREE.MathUtils.lerp(this.startFov, this.endFov, t);
      this.camera.updateProjectionMatrix();

      if (this.transitionProgress >= 1) {
        this.isTransitioning = false;
      }
    }

    // Clamp target within the village square so panning never drifts underground or outside fells
    this.controls.target.x = THREE.MathUtils.clamp(this.controls.target.x, -52, 52);
    this.controls.target.z = THREE.MathUtils.clamp(this.controls.target.z, -76, 48);
    this.controls.target.y = THREE.MathUtils.clamp(this.controls.target.y, 0.5, 34);

    // Keep camera safely above snow
    if (this.camera.position.y < 1.3) {
      this.camera.position.y = 1.3;
    }

    this.controls.update();
  }
}
