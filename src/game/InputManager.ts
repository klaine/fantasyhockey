import * as THREE from 'three';
import { MATCH_CONFIG, RINK_DIMENSIONS } from '../config/settings';
import type { RemoteInputState } from '../controller/protocol';

export type MouseControlMode = 'steer' | 'aim' | 'off';

export interface PlayerInputFrame {
  moveX: number; // -1..1 world X/Z skating input
  moveZ: number;
  aimX: number;  // unit or 0 aiming direction in world X/Z (mouse or keyboard)
  aimZ: number;
  mouseWorldX: number;
  mouseWorldZ: number;
  usingMouseAim: boolean;
  sprint: boolean;

  // Offense: Shot (tap = wrist, hold = slap). Defense: Body Check
  shootHeld: boolean;
  shootCharge: number; // 0..1 when charging slap shot
  shootReleased: boolean;
  wasSlapShot: boolean;
  checkPressed: boolean;

  // Offense: Pass (tap = crisp pass, hold = charged faster saucer pass). Defense: Poke (tap) / Sweep Trip (hold)
  passHeld: boolean;
  passCharge: number; // 0..1 when charging a snap/saucer pass
  passReleased: boolean;
  wasSaucerPass: boolean;
  pokePressed: boolean;
  sweepTripPressed: boolean;

  // Tricks / Dekes & Switch Player
  trickPressed: boolean;
  switchPlayerPressed: boolean;

  // Unique Character Skill
  skillPressed: boolean;

  // Coach Spells (1, 2, 3)
  coachSpellPressed: 0 | 1 | 2 | 3;

  // Pause / Menu
  pausePressed: boolean;
}

export class InputManager {
  private readonly canvas: HTMLCanvasElement;
  private readonly camera: THREE.PerspectiveCamera;
  private readonly raycaster = new THREE.Raycaster();
  private readonly icePlane = new THREE.Plane(new THREE.Vector3(0, 1, 0), -RINK_DIMENSIONS.iceY);
  private readonly mouseNdc = new THREE.Vector2();
  private readonly hitPoint = new THREE.Vector3();

  private readonly keysDown = new Set<string>();
  private mouseLeftDown = false;
  private mouseRightDown = false;
  private mouseMiddleDown = false;
  private mouseMiddleTrickQueued = false;
  private mouseWheelSwitch = false;
  private mouseActiveOnCanvas = false;
  private mouseWorldX = 0;
  private mouseWorldZ = 0;
  private lastMouseInteractTime = -10;

  // Snapshot aim at pass-press time so skating past the mouse cursor during click-release never flips a pass backward!
  private passSnapAimX = 0;
  private passSnapAimZ = 0;
  private passSnapMouseX = 0;
  private passSnapMouseZ = 0;
  private passSnapUsingMouse = false;

  private shootHoldTime = 0;
  private passHoldTime = 0;
  private prevShootDown = false;
  private prevPassDown = false;
  private prevTrickDown = false;
  private prevSkillDown = false;
  private prevSwitchDown = false;
  private prevSpellButtons = [false, false, false];
  private prevPauseDown = false;

  public enabled = true;
  public mouseMode: MouseControlMode = 'steer';
  private remoteInput: RemoteInputState | null = null;
  private touchInput: RemoteInputState | null = null;
  private ignoreMouseInput = false;
  private lastTouchEventTime = -10;

  public setRemoteInput(state: RemoteInputState | null): void {
    this.remoteInput = state;
  }

  public setTouchInput(state: RemoteInputState | null): void {
    this.touchInput = state;
  }

  public setTouchMode(active: boolean): void {
    this.ignoreMouseInput = active;
    if (active) {
      this.mouseLeftDown = false;
      this.mouseRightDown = false;
      this.mouseMiddleDown = false;
      this.mouseMiddleTrickQueued = false;
      this.mouseActiveOnCanvas = false;
    }
  }

  constructor(canvas: HTMLCanvasElement, camera: THREE.PerspectiveCamera) {
    this.canvas = canvas;
    this.camera = camera;

    window.addEventListener('keydown', this.onKeyDown);
    window.addEventListener('keyup', this.onKeyUp);
    window.addEventListener('blur', this.onBlur);

    window.addEventListener('mousemove', this.onMouseMove);
    canvas.addEventListener('mousedown', this.onMouseDown);
    window.addEventListener('mouseup', this.onMouseUp);
    canvas.addEventListener('auxclick', this.onAuxClick);
    canvas.addEventListener('contextmenu', this.onContextMenu);
    canvas.addEventListener('wheel', this.onWheel, { passive: true });
    window.addEventListener('touchstart', this.onTouchStart, { passive: true });
  }

  private onTouchStart = () => {
    this.lastTouchEventTime = performance.now() * 0.001;
    this.mouseActiveOnCanvas = false;
    this.mouseLeftDown = false;
    this.mouseRightDown = false;
  };

  private isSyntheticMouseBlocked(): boolean {
    if (this.ignoreMouseInput) return true;
    return performance.now() * 0.001 - this.lastTouchEventTime < 0.85;
  }

  private onKeyDown = (e: KeyboardEvent) => {
    if (
      ['Space', 'ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight', 'Tab'].includes(e.code) &&
      this.enabled
    ) {
      e.preventDefault();
    }
    this.keysDown.add(e.code);
  };

  private onKeyUp = (e: KeyboardEvent) => {
    this.keysDown.delete(e.code);
  };

  private onMouseMove = (e: MouseEvent) => {
    if (this.isSyntheticMouseBlocked()) return;
    const rect = this.canvas.getBoundingClientRect();
    if (rect.width <= 0 || rect.height <= 0) return;
    this.mouseNdc.x = ((e.clientX - rect.left) / rect.width) * 2 - 1;
    this.mouseNdc.y = -((e.clientY - rect.top) / rect.height) * 2 + 1;
    this.mouseActiveOnCanvas =
      e.clientX >= rect.left &&
      e.clientX <= rect.right &&
      e.clientY >= rect.top &&
      e.clientY <= rect.bottom;
    if (this.mouseActiveOnCanvas) {
      this.lastMouseInteractTime = performance.now() * 0.001;
    }
  };

  private onMouseDown = (e: MouseEvent) => {
    if (!this.enabled || this.mouseMode === 'off' || this.isSyntheticMouseBlocked()) return;
    if (e.target !== this.canvas) return;
    this.onMouseMove(e);
    this.lastMouseInteractTime = performance.now() * 0.001;
    if (e.button === 0) this.mouseLeftDown = true;
    else if (e.button === 2) this.mouseRightDown = true;
    else if (e.button === 1) {
      e.preventDefault();
      this.mouseMiddleDown = true;
      this.mouseMiddleTrickQueued = true;
    }
  };

  private onMouseUp = (e: MouseEvent) => {
    if (e.button === 0) this.mouseLeftDown = false;
    else if (e.button === 2) this.mouseRightDown = false;
    else if (e.button === 1) this.mouseMiddleDown = false;
  };

  private onAuxClick = (e: MouseEvent) => {
    if (this.enabled && this.mouseMode !== 'off' && e.button === 1) {
      e.preventDefault();
    }
  };

  private onContextMenu = (e: MouseEvent) => {
    if (this.enabled && this.mouseMode !== 'off') {
      e.preventDefault();
    }
  };

  private onWheel = () => {
    if (this.enabled && this.mouseMode !== 'off') {
      this.mouseWheelSwitch = true;
    }
  };

  private onBlur = () => {
    this.keysDown.clear();
    this.mouseLeftDown = false;
    this.mouseRightDown = false;
    this.mouseMiddleDown = false;
    this.mouseMiddleTrickQueued = false;
    this.shootHoldTime = 0;
    this.passHoldTime = 0;
  };

  /** Clears transient holds/clicks and latches held pause inputs so resuming from menu never fires stray actions. */
  public resetTransientState(): void {
    this.mouseLeftDown = false;
    this.mouseRightDown = false;
    this.mouseMiddleDown = false;
    this.mouseMiddleTrickQueued = false;
    this.mouseWheelSwitch = false;
    this.shootHoldTime = 0;
    this.passHoldTime = 0;
    this.prevShootDown = false;
    this.prevPassDown = false;
    this.prevTrickDown = false;
    this.prevSkillDown = false;
    this.prevSwitchDown = false;
    this.prevSpellButtons = [false, false, false];
    this.prevPauseDown = this.keysDown.has('Escape') || Boolean(this.remoteInput?.pause);
  }

  private updateMouseWorldPoint(): boolean {
    if (
      !this.enabled ||
      this.mouseMode === 'off' ||
      !this.mouseActiveOnCanvas ||
      this.isSyntheticMouseBlocked()
    ) {
      return false;
    }
    this.raycaster.setFromCamera(this.mouseNdc, this.camera);
    const hit = this.raycaster.ray.intersectPlane(this.icePlane, this.hitPoint);
    if (!hit) return false;
    const hw = RINK_DIMENSIONS.length / 2;
    const hh = RINK_DIMENSIONS.width / 2;
    this.mouseWorldX = THREE.MathUtils.clamp(this.hitPoint.x, -hw, hw);
    this.mouseWorldZ = THREE.MathUtils.clamp(this.hitPoint.z, -hh, hh);
    return true;
  }

  public poll(
    delta: number,
    cameraMode: 'broadcast' | 'action' | 'off',
    playerX = 0,
    playerZ = 0
  ): PlayerInputFrame {
    let rawX = 0;
    let rawY = 0; // screen up/down (-1 up, +1 down)

    if (this.enabled) {
      if (this.keysDown.has('KeyA') || this.keysDown.has('ArrowLeft')) rawX -= 1;
      if (this.keysDown.has('KeyD') || this.keysDown.has('ArrowRight')) rawX += 1;
      if (this.keysDown.has('KeyW') || this.keysDown.has('ArrowUp')) rawY -= 1;
      if (this.keysDown.has('KeyS') || this.keysDown.has('ArrowDown')) rawY += 1;
    }

    // Optional Gamepad polling
    let gpShoot = false;
    let gpPass = false;
    let gpTrick = false;
    let gpSkill = false;
    let gpSwitch = false;
    let gpSprint = false;
    let gpPause = false;
    const gpSpells: [boolean, boolean, boolean] = [false, false, false];

    const pads = navigator.getGamepads ? navigator.getGamepads() : [];
    const gp = pads[0];
    if (gp && this.enabled) {
      const deadzone = 0.18;
      const gx = gp.axes[0] ?? 0;
      const gy = gp.axes[1] ?? 0;
      const gLen = Math.hypot(gx, gy);
      if (gLen > deadzone) {
        const scaled = Math.min(1, (gLen - deadzone) / (1 - deadzone));
        rawX = (gx / gLen) * scaled;
        rawY = (gy / gLen) * scaled;
      }

      gpPass = Boolean(gp.buttons[0]?.pressed);
      gpShoot = Boolean(gp.buttons[1]?.pressed || (gp.buttons[7]?.value ?? 0) > 0.45);
      gpTrick = Boolean(gp.buttons[2]?.pressed || gp.buttons[5]?.pressed);
      gpSkill = Boolean(gp.buttons[3]?.pressed);
      gpSwitch = Boolean(gp.buttons[4]?.pressed);
      gpSprint = Boolean((gp.buttons[6]?.value ?? 0) > 0.35 || gp.buttons[10]?.pressed);
      gpSpells[0] = Boolean(gp.buttons[14]?.pressed);
      gpSpells[1] = Boolean(gp.buttons[12]?.pressed);
      gpSpells[2] = Boolean(gp.buttons[15]?.pressed);
      gpPause = Boolean(gp.buttons[9]?.pressed);
    }

    // Optional Remote Phone Controller or On-Screen Mobile Touch Controls
    const altInput = this.enabled ? (this.remoteInput ?? this.touchInput) : null;
    if (altInput) {
      const altStickLen = Math.hypot(altInput.moveX, altInput.moveY);
      if (altStickLen > 0.04) {
        rawX = altInput.moveX;
        rawY = altInput.moveY;
      }
      if (altInput.shoot) gpShoot = true;
      if (altInput.pass) gpPass = true;
      if (altInput.trick) gpTrick = true;
      if (altInput.skill) gpSkill = true;
      if (altInput.switchPlayer) gpSwitch = true;
      if (altInput.sprint) gpSprint = true;
      if (altInput.spell1) gpSpells[0] = true;
      if (altInput.spell2) gpSpells[1] = true;
      if (altInput.spell3) gpSpells[2] = true;
      if (altInput.pause) gpPause = true;
    }

    // Normalize keyboard/gamepad vector
    const keyLen = Math.hypot(rawX, rawY);
    if (keyLen > 1) {
      rawX /= keyLen;
      rawY /= keyLen;
    }

    // Map screen-space input to world X/Z depending on camera orientation
    let moveX = rawX;
    let moveZ = rawY;
    if (cameraMode === 'action') {
      moveX = -rawY;
      moveZ = rawX;
    }

    // Raycast mouse onto the ice sheet for aiming & steering!
    const hasMouseHit = this.updateMouseWorldPoint();
    let aimX = moveX;
    let aimZ = moveZ;
    let usingMouseAim = false;

    const mouseActionsAllowed = this.enabled && this.mouseMode !== 'off';
    const mouseButtonActive = mouseActionsAllowed && (this.mouseLeftDown || this.mouseRightDown);
    const mouseMovedRecently = performance.now() * 0.001 - this.lastMouseInteractTime < 0.45;
    // When skating with WASD/Arrows, ignore an idle/abandoned mouse cursor behind the skater unless mouse was moved or clicked!
    const allowMouseAimThisFrame =
      hasMouseHit && (keyLen < 0.05 || mouseButtonActive || mouseMovedRecently);

    if (hasMouseHit) {
      const dx = this.mouseWorldX - playerX;
      const dz = this.mouseWorldZ - playerZ;
      const dist = Math.hypot(dx, dz);

      if (allowMouseAimThisFrame && dist > 0.25) {
        aimX = dx / dist;
        aimZ = dz / dist;
        usingMouseAim = true;
      }

      // Mouse Steering: skate smoothly toward the cursor when no keyboard/gamepad/phone/touch move keys are held!
      const allowMouseSteer = !altInput || mouseButtonActive || mouseMovedRecently;
      if (this.mouseMode === 'steer' && keyLen < 0.05 && allowMouseSteer) {
        const stopRadius = 0.75;
        const fullSpeedRadius = 3.2;
        if (dist > stopRadius) {
          const throttle = THREE.MathUtils.clamp(
            (dist - stopRadius) / (fullSpeedRadius - stopRadius),
            0.18,
            1.0
          );
          moveX = (dx / dist) * throttle;
          moveZ = (dz / dist) * throttle;
        }
      }
    }

    const shootDown =
      this.enabled &&
      (this.keysDown.has('Space') ||
        this.keysDown.has('KeyJ') ||
        gpShoot ||
        (mouseActionsAllowed && this.mouseLeftDown));
    const passDown =
      this.enabled &&
      (this.keysDown.has('KeyK') || gpPass || (mouseActionsAllowed && this.mouseRightDown));
    const trickDown =
      this.enabled &&
      (this.keysDown.has('KeyL') ||
        gpTrick ||
        (mouseActionsAllowed && (this.mouseMiddleDown || this.mouseMiddleTrickQueued)));
    const skillDown =
      this.enabled && (this.keysDown.has('KeyQ') || this.keysDown.has('KeyE') || gpSkill);
    const switchDown =
      this.enabled &&
      (this.keysDown.has('Tab') || this.keysDown.has('KeyC') || gpSwitch || this.mouseWheelSwitch);
    const sprint =
      this.enabled &&
      (this.keysDown.has('ShiftLeft') ||
        this.keysDown.has('ShiftRight') ||
        gpSprint);
    const pauseDown = this.enabled && (this.keysDown.has('Escape') || gpPause);

    this.mouseWheelSwitch = false;
    this.mouseMiddleTrickQueued = false;

    // Shoot tap-vs-hold charge
    let shootReleased = false;
    let wasSlapShot = false;
    let shootCharge = 0;
    const checkPressed = shootDown && !this.prevShootDown;

    if (shootDown) {
      this.shootHoldTime += delta;
      if (this.shootHoldTime >= MATCH_CONFIG.slapShotThresholdSec) {
        shootCharge = Math.min(
          1,
          (this.shootHoldTime - MATCH_CONFIG.slapShotThresholdSec) /
            (MATCH_CONFIG.slapShotMaxChargeSec - MATCH_CONFIG.slapShotThresholdSec)
        );
      }
    } else if (this.prevShootDown) {
      shootReleased = true;
      wasSlapShot = this.shootHoldTime >= MATCH_CONFIG.slapShotThresholdSec;
      shootCharge = wasSlapShot
        ? Math.min(
            1,
            (this.shootHoldTime - MATCH_CONFIG.slapShotThresholdSec) /
              (MATCH_CONFIG.slapShotMaxChargeSec - MATCH_CONFIG.slapShotThresholdSec)
          )
        : 0;
      this.shootHoldTime = 0;
    }

    // Pass / Poke / Sweep-Trip tap-vs-hold (holding charges a faster, snappier saucer pass)
    let passReleased = false;
    let wasSaucerPass = false;
    let passCharge = 0;
    let pokePressed = false;
    let sweepTripPressed = false;

    const computePassCharge = (holdSec: number): number => {
      if (holdSec < MATCH_CONFIG.passChargeStartSec) return 0;
      return Math.min(
        1,
        (holdSec - MATCH_CONFIG.passChargeStartSec) /
          (MATCH_CONFIG.passMaxChargeSec - MATCH_CONFIG.passChargeStartSec)
      );
    };

    let outAimX = aimX;
    let outAimZ = aimZ;
    let outMouseWorldX = this.mouseWorldX;
    let outMouseWorldZ = this.mouseWorldZ;
    let outUsingMouseAim = usingMouseAim;

    if (passDown) {
      const prevT = this.passHoldTime;
      this.passHoldTime += delta;
      passCharge = computePassCharge(this.passHoldTime);
      if (prevT === 0) {
        pokePressed = true;
        // Snapshot the aim direction when Pass is pressed so skating past the cursor during a quick tap never reverses it!
        this.passSnapAimX = aimX;
        this.passSnapAimZ = aimZ;
        this.passSnapMouseX = this.mouseWorldX;
        this.passSnapMouseZ = this.mouseWorldZ;
        this.passSnapUsingMouse = usingMouseAim;
      }
      if (prevT < 0.22 && this.passHoldTime >= 0.22) {
        sweepTripPressed = true;
      }
    } else if (this.prevPassDown) {
      passReleased = true;
      wasSaucerPass = this.passHoldTime >= MATCH_CONFIG.saucerThresholdSec;
      passCharge = computePassCharge(this.passHoldTime);
      // Preserve press-time forward aim if the skater glided past a stationary cursor while passing/charging (mouse-aim only)
      const mouseMoved =
        Math.hypot(this.mouseWorldX - this.passSnapMouseX, this.mouseWorldZ - this.passSnapMouseZ) > 0.75;
      if (this.passSnapUsingMouse && !mouseMoved && Math.hypot(this.passSnapAimX, this.passSnapAimZ) > 0.25) {
        const dotSnap = aimX * this.passSnapAimX + aimZ * this.passSnapAimZ;
        if (dotSnap < 0.2 || Math.hypot(aimX, aimZ) < 0.25) {
          outAimX = this.passSnapAimX;
          outAimZ = this.passSnapAimZ;
          outMouseWorldX = this.passSnapMouseX;
          outMouseWorldZ = this.passSnapMouseZ;
          outUsingMouseAim = this.passSnapUsingMouse;
        }
      }
      this.passHoldTime = 0;
    }

    const trickPressed = trickDown && !this.prevTrickDown;
    const skillPressed = skillDown && !this.prevSkillDown;
    const switchPlayerPressed = switchDown && !this.prevSwitchDown;
    const pausePressed = pauseDown && !this.prevPauseDown;

    let coachSpellPressed: 0 | 1 | 2 | 3 = 0;
    const spellDowns = [
      this.enabled && (this.keysDown.has('Digit1') || gpSpells[0]),
      this.enabled && (this.keysDown.has('Digit2') || gpSpells[1]),
      this.enabled && (this.keysDown.has('Digit3') || gpSpells[2]),
    ];
    for (let i = 0; i < 3; i++) {
      if (spellDowns[i] && !this.prevSpellButtons[i]) {
        coachSpellPressed = (i + 1) as 1 | 2 | 3;
      }
      this.prevSpellButtons[i] = spellDowns[i];
    }

    this.prevShootDown = shootDown;
    this.prevPassDown = passDown;
    this.prevTrickDown = trickDown;
    this.prevSkillDown = skillDown;
    this.prevSwitchDown = switchDown;
    this.prevPauseDown = pauseDown;

    return {
      moveX,
      moveZ,
      aimX: outAimX,
      aimZ: outAimZ,
      mouseWorldX: outMouseWorldX,
      mouseWorldZ: outMouseWorldZ,
      usingMouseAim: outUsingMouseAim,
      sprint,
      shootHeld: shootDown,
      shootCharge,
      shootReleased,
      wasSlapShot,
      checkPressed,
      passHeld: passDown,
      passCharge,
      passReleased,
      wasSaucerPass,
      pokePressed,
      sweepTripPressed,
      trickPressed,
      switchPlayerPressed,
      skillPressed,
      coachSpellPressed,
      pausePressed,
    };
  }
}

/** Standalone input state machine for a remote WebRTC phone player (e.g. Player 2 / Away in 2P Couch mode). */
export class RemotePlayerInput {
  private state: RemoteInputState | null = null;
  private shootHoldTime = 0;
  private passHoldTime = 0;
  private prevShootDown = false;
  private prevPassDown = false;
  private prevTrickDown = false;
  private prevSkillDown = false;
  private prevSwitchDown = false;
  private prevSpellButtons = [false, false, false];
  private prevPauseDown = false;
  private passSnapAimX = 0;
  private passSnapAimZ = 0;

  public enabled = true;

  public isConnected(): boolean {
    return this.state !== null;
  }

  public setState(state: RemoteInputState | null): void {
    this.state = state;
    if (!state) {
      this.resetHolds();
    }
  }

  private resetHolds(): void {
    this.shootHoldTime = 0;
    this.passHoldTime = 0;
    this.prevShootDown = false;
    this.prevPassDown = false;
    this.prevTrickDown = false;
    this.prevSkillDown = false;
    this.prevSwitchDown = false;
    this.prevSpellButtons = [false, false, false];
    this.prevPauseDown = false;
  }

  public resetTransientState(): void {
    this.resetHolds();
    this.prevPauseDown = Boolean(this.state?.pause);
  }

  public poll(delta: number, cameraMode: 'broadcast' | 'action' | 'off'): PlayerInputFrame {
    const s = this.enabled ? this.state : null;

    let rawX = s ? s.moveX : 0;
    let rawY = s ? s.moveY : 0;
    const len = Math.hypot(rawX, rawY);
    if (len > 1) {
      rawX /= len;
      rawY /= len;
    } else if (len < 0.04) {
      rawX = 0;
      rawY = 0;
    }

    let moveX = rawX;
    let moveZ = rawY;
    if (cameraMode === 'action') {
      moveX = -rawY;
      moveZ = rawX;
    }

    const aimX = moveX;
    const aimZ = moveZ;

    const shootDown = Boolean(s?.shoot);
    const passDown = Boolean(s?.pass);
    const trickDown = Boolean(s?.trick);
    const skillDown = Boolean(s?.skill);
    const switchDown = Boolean(s?.switchPlayer);
    const sprint = Boolean(s?.sprint);
    const pauseDown = Boolean(s?.pause);

    let shootReleased = false;
    let wasSlapShot = false;
    let shootCharge = 0;
    const checkPressed = shootDown && !this.prevShootDown;

    if (shootDown) {
      this.shootHoldTime += delta;
      if (this.shootHoldTime >= MATCH_CONFIG.slapShotThresholdSec) {
        shootCharge = Math.min(
          1,
          (this.shootHoldTime - MATCH_CONFIG.slapShotThresholdSec) /
            (MATCH_CONFIG.slapShotMaxChargeSec - MATCH_CONFIG.slapShotThresholdSec)
        );
      }
    } else if (this.prevShootDown) {
      shootReleased = true;
      wasSlapShot = this.shootHoldTime >= MATCH_CONFIG.slapShotThresholdSec;
      shootCharge = wasSlapShot
        ? Math.min(
            1,
            (this.shootHoldTime - MATCH_CONFIG.slapShotThresholdSec) /
              (MATCH_CONFIG.slapShotMaxChargeSec - MATCH_CONFIG.slapShotThresholdSec)
          )
        : 0;
      this.shootHoldTime = 0;
    }

    let passReleased = false;
    let wasSaucerPass = false;
    let passCharge = 0;
    let pokePressed = false;
    let sweepTripPressed = false;
    let outAimX = aimX;
    let outAimZ = aimZ;

    const computePassCharge = (holdSec: number): number => {
      if (holdSec < MATCH_CONFIG.passChargeStartSec) return 0;
      return Math.min(
        1,
        (holdSec - MATCH_CONFIG.passChargeStartSec) /
          (MATCH_CONFIG.passMaxChargeSec - MATCH_CONFIG.passChargeStartSec)
      );
    };

    if (passDown) {
      const prevT = this.passHoldTime;
      this.passHoldTime += delta;
      passCharge = computePassCharge(this.passHoldTime);
      if (prevT === 0) {
        pokePressed = true;
        this.passSnapAimX = aimX;
        this.passSnapAimZ = aimZ;
      }
      if (prevT < 0.22 && this.passHoldTime >= 0.22) {
        sweepTripPressed = true;
      }
    } else if (this.prevPassDown) {
      passReleased = true;
      wasSaucerPass = this.passHoldTime >= MATCH_CONFIG.saucerThresholdSec;
      passCharge = computePassCharge(this.passHoldTime);
      if (Math.hypot(this.passSnapAimX, this.passSnapAimZ) > 0.25 && Math.hypot(aimX, aimZ) < 0.25) {
        outAimX = this.passSnapAimX;
        outAimZ = this.passSnapAimZ;
      }
      this.passHoldTime = 0;
    }

    const trickPressed = trickDown && !this.prevTrickDown;
    const skillPressed = skillDown && !this.prevSkillDown;
    const switchPlayerPressed = switchDown && !this.prevSwitchDown;
    const pausePressed = pauseDown && !this.prevPauseDown;

    let coachSpellPressed: 0 | 1 | 2 | 3 = 0;
    const spellDowns = [Boolean(s?.spell1), Boolean(s?.spell2), Boolean(s?.spell3)];
    for (let i = 0; i < 3; i++) {
      if (spellDowns[i] && !this.prevSpellButtons[i]) {
        coachSpellPressed = (i + 1) as 1 | 2 | 3;
      }
      this.prevSpellButtons[i] = spellDowns[i];
    }

    this.prevShootDown = shootDown;
    this.prevPassDown = passDown;
    this.prevTrickDown = trickDown;
    this.prevSkillDown = skillDown;
    this.prevSwitchDown = switchDown;
    this.prevPauseDown = pauseDown;

    return {
      moveX,
      moveZ,
      aimX: outAimX,
      aimZ: outAimZ,
      mouseWorldX: 0,
      mouseWorldZ: 0,
      usingMouseAim: false,
      sprint,
      shootHeld: shootDown,
      shootCharge,
      shootReleased,
      wasSlapShot,
      checkPressed,
      passHeld: passDown,
      passCharge,
      passReleased,
      wasSaucerPass,
      pokePressed,
      sweepTripPressed,
      trickPressed,
      switchPlayerPressed,
      skillPressed,
      coachSpellPressed,
      pausePressed,
    };
  }
}
