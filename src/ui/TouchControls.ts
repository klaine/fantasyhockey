import { createNeutralRemoteInput, type RemoteInputState } from '../controller/protocol';

export function isTouchDevice(): boolean {
  if (typeof window === 'undefined') return false;
  const coarse = window.matchMedia?.('(pointer: coarse)').matches ?? false;
  const compactTouch =
    typeof navigator !== 'undefined' &&
    navigator.maxTouchPoints > 0 &&
    Math.min(window.innerWidth, window.innerHeight) <= 1024;
  return coarse || compactTouch;
}

/**
 * Lightweight on-screen virtual gamepad for playing Korvatunturi Clash directly
 * on phones & tablets (separate from the WebRTC ?controller= companion app).
 */
export class TouchControls {
  public readonly el: HTMLElement;
  private readonly stickZone: HTMLElement;
  private readonly stickKnob: HTMLElement;
  private readonly onChange: (state: RemoteInputState) => void;
  private readonly state: RemoteInputState = createNeutralRemoteInput();

  private stickPointerId: number | null = null;
  private stickOriginX = 0;
  private stickOriginY = 0;
  private readonly maxRadius = 46;
  private active = false;
  private enabled = false;
  private lastVisibleRequested = false;
  private readonly onActiveChange?: (active: boolean) => void;

  constructor(
    parent: HTMLElement,
    onChange: (state: RemoteInputState) => void,
    onActiveChange?: (active: boolean) => void
  ) {
    this.onChange = onChange;
    this.onActiveChange = onActiveChange;
    this.el = document.createElement('div');
    this.el.className = 'mobile-touch-controls hidden';
    this.el.setAttribute('aria-label', 'On-screen touch controls');
    this.el.innerHTML = `
      <div class="mtc-rotate-hint" id="mtc-rotate-hint">
        <span>↻ Rotate sideways for wider ice view</span>
        <button type="button" class="mtc-rotate-x" aria-label="Dismiss rotate hint">✕</button>
      </div>
      <div class="mtc-left">
        <div class="mtc-stick-zone" id="mtc-stick-zone">
          <div class="mtc-stick-ring">
            <div class="mtc-stick-knob" id="mtc-stick-knob"></div>
          </div>
        </div>
      </div>
      <div class="mtc-right">
        <div class="mtc-top-row">
          <button type="button" class="mtc-pill" data-mtc="sprint">SPR</button>
          <button type="button" class="mtc-pill" data-mtc="switchPlayer">⇄ SW</button>
        </div>
        <div class="mtc-diamond">
          <button type="button" class="mtc-btn mtc-trick" data-mtc="trick">TRK</button>
          <button type="button" class="mtc-btn mtc-skill" data-mtc="skill">SKL</button>
          <button type="button" class="mtc-btn mtc-pass" data-mtc="pass">PASS</button>
          <button type="button" class="mtc-btn mtc-shoot" data-mtc="shoot">SHOT</button>
        </div>
      </div>
    `;
    parent.appendChild(this.el);

    this.stickZone = this.el.querySelector('#mtc-stick-zone')!;
    this.stickKnob = this.el.querySelector('#mtc-stick-knob')!;

    const hint = this.el.querySelector('#mtc-rotate-hint')!;
    this.el.querySelector('.mtc-rotate-x')?.addEventListener('click', () => {
      hint.classList.add('dismissed');
    });

    this.active = isTouchDevice();
    document.body.classList.toggle('is-touch-device', this.active);

    const syncDeviceClass = () => {
      const next = isTouchDevice();
      if (next !== this.active) {
        this.active = next;
        document.body.classList.toggle('is-touch-device', this.active);
        this.onActiveChange?.(this.active);
        this.setVisible(this.lastVisibleRequested);
      }
    };
    window.matchMedia?.('(pointer: coarse)').addEventListener?.('change', syncDeviceClass);
    window.addEventListener('resize', syncDeviceClass);
    window.addEventListener('orientationchange', syncDeviceClass);

    this.bindStick();
    this.bindButtons();
  }

  public isActive(): boolean {
    return this.active;
  }

  public setVisible(visible: boolean): void {
    this.lastVisibleRequested = visible;
    const show = this.active && visible;
    if (show === this.enabled) return;
    this.enabled = show;
    this.el.classList.toggle('hidden', !show);
    if (!show) {
      this.resetAll();
    }
  }

  private emit(): void {
    this.onChange({ ...this.state });
  }

  private resetAll(): void {
    this.stickPointerId = null;
    this.state.moveX = 0;
    this.state.moveY = 0;
    this.state.shoot = false;
    this.state.pass = false;
    this.state.trick = false;
    this.state.skill = false;
    this.state.switchPlayer = false;
    this.state.sprint = false;
    this.state.spell1 = false;
    this.state.spell2 = false;
    this.state.spell3 = false;
    this.state.pause = false;
    this.stickKnob.style.transform = 'translate3d(0, 0, 0)';
    this.el.querySelectorAll('.pressed').forEach((b) => b.classList.remove('pressed'));
    this.emit();
  }

  private updateStick(clientX: number, clientY: number): void {
    const ringRect = this.stickZone.querySelector('.mtc-stick-ring')?.getBoundingClientRect();
    const knobRect = this.stickKnob.getBoundingClientRect();
    const maxR =
      ringRect && ringRect.width > 0
        ? Math.max(24, (ringRect.width - knobRect.width * 0.5) * 0.5)
        : this.maxRadius;
    let dx = clientX - this.stickOriginX;
    let dy = clientY - this.stickOriginY;
    const dist = Math.hypot(dx, dy);
    if (dist > maxR) {
      dx = (dx / dist) * maxR;
      dy = (dy / dist) * maxR;
    }
    this.stickKnob.style.transform = `translate3d(${dx}px, ${dy}px, 0)`;
    const norm = Math.min(1, dist / maxR);
    const deadzone = 0.08;
    if (norm < deadzone) {
      this.state.moveX = 0;
      this.state.moveY = 0;
    } else {
      const scale = (norm - deadzone) / (1 - deadzone);
      const angle = Math.atan2(dy, dx);
      this.state.moveX = Math.cos(angle) * scale;
      this.state.moveY = Math.sin(angle) * scale;
    }
    this.emit();
  }

  private bindStick(): void {
    this.stickZone.addEventListener('pointerdown', (e: PointerEvent) => {
      if (!this.enabled || this.stickPointerId !== null) return;
      e.preventDefault();
      this.stickPointerId = e.pointerId;
      const rect = this.stickZone.getBoundingClientRect();
      this.stickOriginX = rect.left + rect.width * 0.5;
      this.stickOriginY = rect.top + rect.height * 0.5;
      try {
        this.stickZone.setPointerCapture(e.pointerId);
      } catch {
        // Ignore synthetic pointer events
      }
      this.updateStick(e.clientX, e.clientY);
    });

    this.stickZone.addEventListener('pointermove', (e: PointerEvent) => {
      if (e.pointerId !== this.stickPointerId) return;
      e.preventDefault();
      this.updateStick(e.clientX, e.clientY);
    });

    const end = (e: PointerEvent) => {
      if (e.pointerId !== this.stickPointerId) return;
      this.stickPointerId = null;
      this.state.moveX = 0;
      this.state.moveY = 0;
      this.stickKnob.style.transform = 'translate3d(0, 0, 0)';
      this.emit();
    };
    this.stickZone.addEventListener('pointerup', end);
    this.stickZone.addEventListener('pointercancel', end);
    this.stickZone.addEventListener('lostpointercapture', end);
  }

  private bindButtons(): void {
    const btns = Array.from(this.el.querySelectorAll<HTMLButtonElement>('[data-mtc]'));
    for (const btn of btns) {
      const key = btn.dataset.mtc as keyof Pick<
        RemoteInputState,
        'shoot' | 'pass' | 'trick' | 'skill' | 'switchPlayer' | 'sprint'
      >;
      if (!key) continue;
      const ptrs = new Set<number>();

      const release = (id: number) => {
        if (!ptrs.delete(id)) return;
        if (ptrs.size === 0) {
          btn.classList.remove('pressed');
          this.state[key] = false;
          this.emit();
        }
      };

      btn.addEventListener('pointerdown', (e: PointerEvent) => {
        if (!this.enabled) return;
        e.preventDefault();
        try {
          btn.setPointerCapture(e.pointerId);
        } catch {
          // Ignore synthetic pointer events
        }
        if (ptrs.size === 0) {
          btn.classList.add('pressed');
          this.state[key] = true;
          if (typeof navigator.vibrate === 'function') {
            try {
              navigator.vibrate(8);
            } catch {
              // Ignore unsupported vibrate
            }
          }
          this.emit();
        }
        ptrs.add(e.pointerId);
      });

      btn.addEventListener('pointerup', (e) => release(e.pointerId));
      btn.addEventListener('pointercancel', (e) => release(e.pointerId));
      btn.addEventListener('lostpointercapture', (e) => release(e.pointerId));
    }
  }
}
