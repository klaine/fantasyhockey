import * as THREE from 'three';
import { OrbitControls } from 'three/examples/jsm/controls/OrbitControls.js';
import { CAMERA_PRESETS, RINK_DIMENSIONS, type CameraPresetId } from '../config/settings';
import type { ReplayCameraMode } from '../game/ReplayManager';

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
  private replayMode: ReplayCameraMode | null = null;
  private replayPuckPos = new THREE.Vector3(0, RINK_DIMENSIONS.iceY + 0.05, 0);
  private replaySmoothDir = new THREE.Vector2(1, 0);
  private replayFocusNet: 'west' | 'east' = 'east';
  private replayCornerSignZ = 1;
  private replaySnapNext = false;

  private desiredPos = new THREE.Vector3();
  private desiredTarget = new THREE.Vector3();
  private followFocus = new THREE.Vector3(0, 0.5, 0);
  private followSpread = 9;
  /** 0 = tight on the play, 1 = pulled back. Eases slowly so the picture never pumps. */
  private wideness = 0.6;
  private shakeIntensity = 0;
  private shakeTime = 0;
  private punchAmount = 0;
  private lastMatchAspect = 0;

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

  private computeAdaptiveMatchFov(mode: 'broadcast' | 'action'): number {
    const base = CAMERA_PRESETS[mode].fov;
    const aspect = Math.max(0.4, this.camera.aspect || 16 / 9);
    if (mode === 'action') {
      if (aspect >= 1.15) return base;
      // Preserve cross-ice visibility on portrait phones/tablets without harsh fisheye
      const t = THREE.MathUtils.clamp((1.15 - aspect) / 0.7, 0, 1);
      return THREE.MathUtils.lerp(base, 68, t);
    }
    if (aspect >= 1.25) return base;
    const t = THREE.MathUtils.clamp((1.25 - aspect) / 0.8, 0, 1);
    return THREE.MathUtils.lerp(base, 64, t);
  }

  public setMatchCameraMode(mode: 'off' | 'broadcast' | 'action'): void {
    this.replayMode = null;
    this.matchMode = mode;
    this.controls.enabled = mode === 'off';
    if (mode !== 'off') {
      this.isTransitioning = false;
      this.activePreset = mode;
      this.camera.fov = this.computeAdaptiveMatchFov(mode);
      this.lastMatchAspect = this.camera.aspect;
      this.camera.updateProjectionMatrix();
    }
  }

  public getMatchCameraMode(): 'off' | 'broadcast' | 'action' {
    return this.matchMode;
  }

  public setReplayCameraMode(mode: ReplayCameraMode | null, snap = true): void {
    const prevMode = this.replayMode;
    this.replayMode = mode;
    if (!mode) {
      this.controls.enabled = this.matchMode === 'off';
      return;
    }
    this.isTransitioning = false;
    this.replaySnapNext = snap;
    if (mode === 'free_orbit') {
      this.controls.enabled = true;
      this.camera.fov = 48;
      this.camera.updateProjectionMatrix();
      if (prevMode !== 'free_orbit' || snap) {
        const px = THREE.MathUtils.clamp(this.replayPuckPos.x, -26, 26);
        const pz = THREE.MathUtils.clamp(this.replayPuckPos.z, -12, 12);
        this.controls.target.set(px, 0.85, pz);
        this.camera.position.set(px * 0.72, 13.5, Math.min(26.0, pz + 16.5));
        this.controls.update();
      }
      return;
    }

    this.controls.enabled = false;
    const fovMap: Record<Exclude<ReplayCameraMode, 'free_orbit'>, number> = {
      broadcast: 44,
      puck_cam: 52,
      goal_cam: 60,
      overhead: 48,
      corner_cam: 50,
    };
    this.camera.fov = fovMap[mode];
    this.camera.updateProjectionMatrix();
  }

  public setReplayFocus(
    puckX: number,
    puckY: number,
    puckZ: number,
    puckVx: number,
    puckVz: number,
    focusNet: 'west' | 'east',
    delta = 1 / 60
  ): void {
    this.replayPuckPos.set(puckX, puckY, puckZ);
    this.replayFocusNet = focusNet;
    const spd = Math.hypot(puckVx, puckVz);
    if (spd > 1.8) {
      const nx = puckVx / spd;
      const nz = puckVz / spd;
      const smoothAlpha = 1 - Math.exp(-Math.max(0.001, delta) * 7.5);
      this.replaySmoothDir.x = THREE.MathUtils.lerp(this.replaySmoothDir.x, nx, smoothAlpha);
      this.replaySmoothDir.y = THREE.MathUtils.lerp(this.replaySmoothDir.y, nz, smoothAlpha);
      const dLen = this.replaySmoothDir.length();
      if (dLen > 1e-4) this.replaySmoothDir.divideScalar(dLen);
    }
    if (Math.abs(puckZ) > 3.2) {
      this.replayCornerSignZ = puckZ >= 0 ? -1 : 1; // Opposite corner gives unobstructed cross-slot view
    }
  }

  /** `spread` is the radius around the target that should stay in the picture, in metres. */
  public setFollowTarget(x: number, y: number, z: number, spread = 9): void {
    this.followFocus.set(x, y, z);
    this.followSpread = spread;
  }

  public addShake(amount: number): void {
    this.shakeIntensity = Math.min(1.2, Math.max(this.shakeIntensity, amount));
  }

  /** Jolts the picture toward the action for a moment. */
  public punch(amount: number): void {
    this.punchAmount = Math.min(1, Math.max(this.punchAmount, amount));
  }

  private applyPunch(delta: number): void {
    if (this.matchMode === 'off' || this.replayMode) this.punchAmount = 0;
    const zoom = 1 + this.punchAmount * 0.09;
    this.punchAmount = this.punchAmount < 0.01 ? 0 : this.punchAmount * Math.exp(-delta * 7);
    if (this.camera.zoom === zoom) return;
    this.camera.zoom = zoom;
    this.camera.updateProjectionMatrix();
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
    this.replayMode = null;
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
    this.transitionDuration = 1.25;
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
    this.applyPunch(delta);
    if (this.replayMode) {
      if (this.replayMode === 'free_orbit') {
        this.controls.target.x = THREE.MathUtils.clamp(this.controls.target.x, -36, 36);
        this.controls.target.z = THREE.MathUtils.clamp(this.controls.target.z, -24, 24);
        this.controls.target.y = THREE.MathUtils.clamp(this.controls.target.y, 0.3, 28);
        if (this.camera.position.y < 0.75) this.camera.position.y = 0.75;
        this.controls.update();
        return;
      }

      const px = this.replayPuckPos.x;
      const py = this.replayPuckPos.y;
      const pz = this.replayPuckPos.z;
      const netSign = this.replayFocusNet === 'east' ? 1 : -1;
      const goalX = netSign * (RINK_DIMENSIONS.length / 2 - RINK_DIMENSIONS.goalLineOffset); // ±26

      if (this.replayMode === 'broadcast') {
        const fx = THREE.MathUtils.clamp(px, -23, 23);
        const fz = THREE.MathUtils.clamp(pz, -10, 10);
        const zoneZoom = THREE.MathUtils.smoothstep(Math.abs(fx), 10, 20) * 3.2;
        this.desiredPos.set(fx * 0.62, 18.8 - zoneZoom * 0.35, 28.4 + fz * 0.36 - zoneZoom);
        this.desiredTarget.set(fx * 0.85, 0.85, fz * 0.48 - 1.0);
      } else if (this.replayMode === 'puck_cam') {
        const dx = this.replaySmoothDir.x;
        const dz = this.replaySmoothDir.y;
        const backDist = 8.8;
        let cx = THREE.MathUtils.clamp(px - dx * backDist, -28.6, 28.6);
        let cz = THREE.MathUtils.clamp(pz - dz * backDist + 1.6, -12.8, 12.8);
        // Clamp cleanly inside rounded 8.5m rink corners so camera never clips outside glass
        const cX0 = 21.5;
        const cZ0 = 5.5;
        const maxR = 7.4;
        if (Math.abs(cx) > cX0 && Math.abs(cz) > cZ0) {
          const sx = Math.sign(cx);
          const sz = Math.sign(cz);
          const ox = cx - sx * cX0;
          const oz = cz - sz * cZ0;
          const od = Math.hypot(ox, oz);
          if (od > maxR && od > 1e-4) {
            cx = sx * cX0 + (ox / od) * maxR;
            cz = sz * cZ0 + (oz / od) * maxR;
          }
        }
        this.desiredPos.set(cx, 3.35 + Math.max(0, py - RINK_DIMENSIONS.iceY) * 0.4, cz);
        this.desiredTarget.set(px + dx * 2.2, Math.max(0.55, py + 0.3), pz + dz * 2.2);
      } else if (this.replayMode === 'goal_cam') {
        // Inside the net mouth in front of the sloped spine bar looking straight out through the crease!
        this.desiredPos.set(goalX + netSign * 0.6, RINK_DIMENSIONS.iceY + 1.0, THREE.MathUtils.clamp(-pz * 0.08, -0.45, 0.45));
        const lookX = THREE.MathUtils.clamp(px, goalX - netSign * 22, goalX - netSign * 1.2);
        this.desiredTarget.set(lookX, Math.max(0.45, py + 0.22), THREE.MathUtils.clamp(pz * 0.88, -11, 11));
      } else if (this.replayMode === 'overhead') {
        const fx = THREE.MathUtils.clamp(px * 0.9, -22, 22);
        const fz = THREE.MathUtils.clamp(pz * 0.72, -8, 8);
        this.desiredPos.set(fx, 25.5, fz + 2.6);
        this.desiredTarget.set(fx, 0.2, fz * 0.92);
      } else {
        // corner_cam: cleanly inside rounded corner glass looking across the slot & crease
        const invSqrt2 = 0.7071;
        const cornerX = netSign * (21.5 + invSqrt2 * 7.5);
        const cornerZ = this.replayCornerSignZ * (5.5 + invSqrt2 * 7.5);
        this.desiredPos.set(cornerX, 3.25, cornerZ);
        this.desiredTarget.set(
          THREE.MathUtils.lerp(px, goalX - netSign * 4.5, 0.28),
          Math.max(0.65, py + 0.32),
          THREE.MathUtils.lerp(pz, 0, 0.24)
        );
      }

      if (this.replaySnapNext) {
        this.camera.position.copy(this.desiredPos);
        this.controls.target.copy(this.desiredTarget);
        this.replaySnapNext = false;
      } else {
        const alpha = 1 - Math.exp(-delta * 6.5);
        this.camera.position.lerp(this.desiredPos, alpha);
        this.controls.target.lerp(this.desiredTarget, alpha);
      }
      this.applyShakeLookAt(delta);
      return;
    }

    if (this.matchMode === 'broadcast') {
      if (Math.abs(this.camera.aspect - this.lastMatchAspect) > 0.01) {
        this.camera.fov = this.computeAdaptiveMatchFov('broadcast');
        this.lastMatchAspect = this.camera.aspect;
        this.camera.updateProjectionMatrix();
      }
      // Elevated side broadcast cam clearing south floodlight halos while looking over rink, benches & aurora
      const fx = THREE.MathUtils.clamp(this.followFocus.x, -23, 23);
      const fz = THREE.MathUtils.clamp(this.followFocus.z, -11, 11);
      const wide = THREE.MathUtils.smoothstep(this.followSpread, 5, 15);
      // Open up quickly for a long pass, close in again gently
      const rate = wide > this.wideness ? 2.4 : 0.9;
      this.wideness += (wide - this.wideness) * (1 - Math.exp(-delta * rate));
      const portraitPull = THREE.MathUtils.clamp((1.0 - this.camera.aspect) * 14, 0, 8);

      this.desiredPos.set(
        fx * 0.76,
        THREE.MathUtils.lerp(11.0, 16.6, this.wideness) + portraitPull * 0.55,
        THREE.MathUtils.lerp(17.6, 24.8, this.wideness) + portraitPull + fz * 0.5
      );
      // Stops short of the end boards, so the picture shows ice rather than what is behind the net
      this.desiredTarget.set(fx * 0.87, 0.85, fz * 0.74 - 0.5);

      const alpha = 1 - Math.exp(-delta * 5.2);
      this.camera.position.lerp(this.desiredPos, alpha);
      this.controls.target.lerp(this.desiredTarget, alpha);
      this.applyShakeLookAt(delta);
      return;
    }

    if (this.matchMode === 'action') {
      if (Math.abs(this.camera.aspect - this.lastMatchAspect) > 0.01) {
        this.camera.fov = this.computeAdaptiveMatchFov('action');
        this.lastMatchAspect = this.camera.aspect;
        this.camera.updateProjectionMatrix();
      }
      // Dynamic end-to-end camera clamped clear of west village chalets/trees
      // Pull back & elevate smoothly in portrait mode so the full rink width stays readable
      const portraitFactor = THREE.MathUtils.clamp((1.05 - this.camera.aspect) / 0.6, 0, 1);
      const fx = THREE.MathUtils.clamp(this.followFocus.x, -24, 24);
      const fz = THREE.MathUtils.clamp(this.followFocus.z, -10, 10);
      const camX = Math.max(-39.5, fx - (22.5 + portraitFactor * 6.5));
      const liftForDeepZone = THREE.MathUtils.smoothstep(-fx, 8, 24) * 3.8;
      this.desiredPos.set(camX, 13.8 + portraitFactor * 4.8 + liftForDeepZone, fz * (0.58 - portraitFactor * 0.16));
      this.desiredTarget.set(fx + 9.0, 0.9, fz * 0.42);

      const alpha = 1 - Math.exp(-delta * 5.0);
      this.camera.position.lerp(this.desiredPos, alpha);
      this.controls.target.lerp(this.desiredTarget, alpha);
      this.applyShakeLookAt(delta);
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

  private applyShakeLookAt(delta: number): void {
    if (this.shakeIntensity > 0.004) {
      this.shakeTime += delta * 42;
      const sx = Math.sin(this.shakeTime * 1.3) * this.shakeIntensity * 0.55;
      const sy = Math.cos(this.shakeTime * 1.9) * this.shakeIntensity * 0.42;
      // Apply transient offset directly to lookAt so the lerped camera position never accumulates drift!
      this.camera.lookAt(
        this.controls.target.x + sx,
        this.controls.target.y + sy,
        this.controls.target.z
      );
      this.shakeIntensity = Math.max(0, this.shakeIntensity - delta * 2.4);
    } else {
      this.camera.lookAt(this.controls.target);
    }
  }
}
