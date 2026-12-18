import * as THREE from 'three';
import { OrbitControls } from 'three/examples/jsm/controls/OrbitControls.js';
import { CAMERA_PRESETS, type CameraPresetId } from '../config/settings';

export class CameraRig {
  public readonly controls: OrbitControls;
  private readonly camera: THREE.PerspectiveCamera;

  private isTransitioning = false;
  private transitionProgress = 0;
  private transitionDuration = 1.25;
  private startPos = new THREE.Vector3();
  private endPos = new THREE.Vector3();
  private startTarget = new THREE.Vector3();
  private endTarget = new THREE.Vector3();
  private startFov = 46;
  private endFov = 46;

  public autoOrbit = false;
  private activePreset: CameraPresetId = 'overview';
  private matchMode: 'off' | 'broadcast' | 'action' = 'off';

  private desiredPos = new THREE.Vector3();
  private desiredTarget = new THREE.Vector3();
  private followFocus = new THREE.Vector3(0, 0.5, 0);
  private shakeIntensity = 0;
  private shakeTime = 0;

  constructor(camera: THREE.PerspectiveCamera, domElement: HTMLElement) {
    this.camera = camera;
    this.controls = new OrbitControls(camera, domElement);
    this.controls.enableDamping = true;
    this.controls.dampingFactor = 0.06;
    this.controls.rotateSpeed = 0.65;
    this.controls.panSpeed = 0.65;
    this.controls.zoomSpeed = 0.85;
    this.controls.minDistance = 2.4;
    this.controls.maxDistance = 122;
    this.controls.minPolarAngle = 0.14;
    this.controls.maxPolarAngle = Math.PI * 0.485;
    this.controls.autoRotateSpeed = 0.42;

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

  public setMatchCameraMode(mode: 'off' | 'broadcast' | 'action'): void {
    this.matchMode = mode;
    this.controls.enabled = mode === 'off';
    if (mode !== 'off') {
      this.isTransitioning = false;
      this.activePreset = mode;
      const preset = CAMERA_PRESETS[mode];
      this.camera.fov = preset.fov;
      this.camera.updateProjectionMatrix();
    }
  }

  public getMatchCameraMode(): 'off' | 'broadcast' | 'action' {
    return this.matchMode;
  }

  public setFollowTarget(x: number, y: number, z: number): void {
    this.followFocus.set(x, y, z);
  }

  public addShake(amount: number): void {
    this.shakeIntensity = Math.min(1.2, Math.max(this.shakeIntensity, amount));
  }

  public transitionTo(pos: THREE.Vector3, target: THREE.Vector3, fov = 44): void {
    this.matchMode = 'off';
    this.controls.enabled = true;
    this.startPos.copy(this.camera.position);
    this.endPos.copy(pos);
    this.startTarget.copy(this.controls.target);
    this.endTarget.copy(target);
    this.startFov = this.camera.fov;
    this.endFov = fov;
    this.transitionProgress = 0;
    this.transitionDuration = 0.85;
    this.isTransitioning = true;
  }

  public goToPreset(id: CameraPresetId): void {
    const preset = CAMERA_PRESETS[id];
    if (!preset) return;
    this.activePreset = id;

    if (id === 'broadcast' || id === 'action') {
      this.setMatchCameraMode(id);
      return;
    }

    this.matchMode = 'off';
    this.controls.enabled = true;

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
    if (this.matchMode === 'broadcast') {
      // Elevated side broadcast cam from south bleachers looking north over rink, benches & aurora
      const fx = THREE.MathUtils.clamp(this.followFocus.x, -22, 22);
      const fz = THREE.MathUtils.clamp(this.followFocus.z, -10, 10);
      const zoneZoom = Math.abs(fx) > 14 ? 2.4 : 0;

      this.desiredPos.set(fx * 0.62, 18.8 - zoneZoom * 0.5, 29.8 + fz * 0.36 - zoneZoom);
      this.desiredTarget.set(fx * 0.82, 0.85, fz * 0.45 - 1.2);

      const alpha = 1 - Math.exp(-delta * 5.2);
      this.camera.position.lerp(this.desiredPos, alpha);
      this.controls.target.lerp(this.desiredTarget, alpha);
      this.applyShake(delta);
      this.camera.lookAt(this.controls.target);
      return;
    }

    if (this.matchMode === 'action') {
      // Dynamic end-to-end camera behind the home attacking direction (+X)
      const fx = THREE.MathUtils.clamp(this.followFocus.x, -24, 24);
      const fz = THREE.MathUtils.clamp(this.followFocus.z, -10, 10);
      this.desiredPos.set(fx - 22.5, 13.8, fz * 0.58);
      this.desiredTarget.set(fx + 9.0, 0.9, fz * 0.48);

      const alpha = 1 - Math.exp(-delta * 5.0);
      this.camera.position.lerp(this.desiredPos, alpha);
      this.controls.target.lerp(this.desiredTarget, alpha);
      this.applyShake(delta);
      this.camera.lookAt(this.controls.target);
      return;
    }

    if (this.isTransitioning) {
      this.transitionProgress = Math.min(
        1,
        this.transitionProgress + delta / this.transitionDuration
      );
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

    this.controls.target.x = THREE.MathUtils.clamp(this.controls.target.x, -52, 52);
    this.controls.target.z = THREE.MathUtils.clamp(this.controls.target.z, -76, 48);
    this.controls.target.y = THREE.MathUtils.clamp(this.controls.target.y, 0.5, 34);

    if (this.camera.position.y < 1.3) {
      this.camera.position.y = 1.3;
    }

    this.controls.update();
  }

  private applyShake(delta: number): void {
    if (this.shakeIntensity > 0.004) {
      this.shakeTime += delta * 42;
      const sx = Math.sin(this.shakeTime * 1.3) * this.shakeIntensity * 0.55;
      const sy = Math.cos(this.shakeTime * 1.9) * this.shakeIntensity * 0.42;
      this.camera.position.x += sx;
      this.camera.position.y += sy;
      this.shakeIntensity = Math.max(0, this.shakeIntensity - delta * 2.4);
    }
  }
}
