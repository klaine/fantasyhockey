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

export interface TouchSpellHUD {
  tier: 1 | 2 | 3;
  name: string;
  cost: number;
  color: string;
  ready: boolean;
}

export interface TouchHUDState {
  skaterNum: number;
  skaterName: string;
  stamina: number; // 0..100
  hasPuck: boolean;
  /** A tap on the shoot button would start a trick shot. */
  trickReady: boolean;
  skillName: string;
  skillCooldown: number;
  skillMaxCooldown: number;
  skillActive: boolean;
  skillColor: string;
  coachMeter: number; // 0..100
  spells: TouchSpellHUD[];
}

/**
 * Ergonomic on-screen virtual gamepad for playing Korvatunturi Clash directly
 * on phones & tablets (separate from the WebRTC ?controller= companion app).
 * Hosts floating thumbstick, live stamina, skill cooldown fill, contextual
 * offense/defense labels, and coach spell pills so desktop corner cards stay hidden.
 */
export class TouchControls {
  public readonly el: HTMLElement;
  private readonly stickZone: HTMLElement;
  private readonly stickBase: HTMLElement;
  private readonly stickKnob: HTMLElement;
  private readonly skaterTagEl: HTMLElement;
  private readonly skaterNameEl: HTMLElement;
  private readonly autoStaminaFillEl: HTMLElement;
  private readonly staminaFillEl: HTMLElement;
  private readonly skillBtnEl: HTMLButtonElement;
  private readonly skillMainEl: HTMLElement;
  private readonly skillSubEl: HTMLElement;
  private readonly passMainEl: HTMLElement;
  private readonly shootMainEl: HTMLElement;
  private readonly coachFillEl: HTMLElement;
  private readonly coachPctEl: HTMLElement;
  private readonly spellRefs: {
    el: HTMLButtonElement;
    nameEl: HTMLElement;
    costEl: HTMLElement;
  }[];

  private readonly onChange: (state: RemoteInputState) => void;
  private readonly onActiveChange?: (active: boolean) => void;
  private readonly state: RemoteInputState = createNeutralRemoteInput();

  private stickPointerId: number | null = null;
  private stickOriginX = 0;
  private stickOriginY = 0;
  private activeRadius = 46;
  private autoSprint = true;
  private active = false;
  private enabled = false;
  private lastVisibleRequested = false;
  private lastHasPuck: boolean | null = null;
  private lastTrickReady = false;
  private lastSpellNames = ['', '', ''];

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
        <div class="mtc-skater-chip" id="mtc-skater-chip">
          <span id="mtc-skater-name">#10 Skater</span>
          <span class="mtc-auto-stamina"><i id="mtc-auto-stamina-fill"></i></span>
        </div>
        <div class="mtc-stick-zone" id="mtc-stick-zone">
          <div class="mtc-stick-base" id="mtc-stick-base">
            <div class="mtc-stick-ring"></div>
            <div class="mtc-stick-knob" id="mtc-stick-knob"></div>
          </div>
        </div>
      </div>

      <div class="mtc-right">
        <div class="mtc-coach-cluster" aria-label="Coach spells">
          <div class="mtc-spells-row">
            <button type="button" class="mtc-spell-btn" data-mtc="spell1" aria-label="Coach spell 1">
              <span class="mtc-spell-tier">1</span>
              <span class="mtc-spell-name">Spell 1</span>
              <span class="mtc-spell-cost">35%</span>
            </button>
            <button type="button" class="mtc-spell-btn" data-mtc="spell2" aria-label="Coach spell 2">
              <span class="mtc-spell-tier">2</span>
              <span class="mtc-spell-name">Spell 2</span>
              <span class="mtc-spell-cost">65%</span>
            </button>
            <button type="button" class="mtc-spell-btn" data-mtc="spell3" aria-label="Coach spell 3">
              <span class="mtc-spell-tier">3</span>
              <span class="mtc-spell-name">Spell 3</span>
              <span class="mtc-spell-cost">100%</span>
            </button>
          </div>
          <div class="mtc-coach-meter-row">
            <div class="mtc-coach-bar">
              <div class="mtc-coach-fill" id="mtc-coach-fill"></div>
              <span class="mtc-coach-tick" style="left:35%" aria-hidden="true"></span>
              <span class="mtc-coach-tick" style="left:65%" aria-hidden="true"></span>
            </div>
            <span class="mtc-coach-pct" id="mtc-coach-pct">0%</span>
          </div>
        </div>

        <div class="mtc-top-row">
          <button type="button" class="mtc-pill mtc-sprint-pill" data-mtc="sprint">
            <span class="mtc-pill-label">⚡ SPR</span>
            <span class="mtc-stamina-mini"><i id="mtc-stamina-fill"></i></span>
          </button>
          <button type="button" class="mtc-pill mtc-switch-pill" data-mtc="switchPlayer">⇄ SW</button>
        </div>

        <div class="mtc-arc">
          <button type="button" class="mtc-btn mtc-trick" data-mtc="trick">
            <span class="mtc-btn-main">TRK</span>
            <span class="mtc-btn-sub">+ Shot</span>
          </button>
          <button type="button" class="mtc-btn mtc-skill" id="mtc-btn-skill" data-mtc="skill">
            <span class="mtc-btn-main" id="mtc-skill-main">SKL</span>
            <span class="mtc-btn-sub" id="mtc-skill-sub">RDY</span>
          </button>
          <button type="button" class="mtc-btn mtc-pass" data-mtc="pass">
            <span class="mtc-btn-main" id="mtc-pass-main">POKE</span>
          </button>
          <button type="button" class="mtc-btn mtc-shoot" data-mtc="shoot">
            <span class="mtc-btn-main" id="mtc-shoot-main">CHK</span>
          </button>
        </div>
      </div>
    `;
    parent.appendChild(this.el);

    this.stickZone = this.el.querySelector('#mtc-stick-zone')!;
    this.stickBase = this.el.querySelector('#mtc-stick-base')!;
    this.stickKnob = this.el.querySelector('#mtc-stick-knob')!;
    this.skaterTagEl = this.el.querySelector('#mtc-skater-chip')!;
    this.skaterNameEl = this.el.querySelector('#mtc-skater-name')!;
    this.autoStaminaFillEl = this.el.querySelector('#mtc-auto-stamina-fill')!;
    this.staminaFillEl = this.el.querySelector('#mtc-stamina-fill')!;
    this.skillBtnEl = this.el.querySelector('#mtc-btn-skill')!;
    this.skillMainEl = this.el.querySelector('#mtc-skill-main')!;
    this.skillSubEl = this.el.querySelector('#mtc-skill-sub')!;
    this.passMainEl = this.el.querySelector('#mtc-pass-main')!;
    this.shootMainEl = this.el.querySelector('#mtc-shoot-main')!;
    this.coachFillEl = this.el.querySelector('#mtc-coach-fill')!;
    this.coachPctEl = this.el.querySelector('#mtc-coach-pct')!;
    this.spellRefs = Array.from(this.el.querySelectorAll<HTMLButtonElement>('.mtc-spell-btn')).map(
      (el) => ({
        el,
        nameEl: el.querySelector('.mtc-spell-name')!,
        costEl: el.querySelector('.mtc-spell-cost')!,
      })
    );

    const hint = this.el.querySelector('#mtc-rotate-hint')!;
    this.el.querySelector('.mtc-rotate-x')?.addEventListener('click', () => {
      hint.classList.add('dismissed');
    });

    this.active = isTouchDevice();
    document.body.classList.toggle('is-touch-device', this.active);
    this.el.classList.toggle('auto-sprint', this.autoSprint);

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

    document.addEventListener('visibilitychange', () => {
      if (document.hidden) this.resetAll();
    });
    window.addEventListener('blur', () => this.resetAll());

    // Prevent accidental iOS/iPadOS double-tap zoom on non-interactive chrome & fast gameplay taps
    let lastTouchEndMs = 0;
    document.addEventListener(
      'touchend',
      (e: TouchEvent) => {
        if (!this.active) return;
        const target = e.target as Element | null;
        if (target?.closest('button, input, a, select, textarea, [role="button"]')) return;
        const now = performance.now();
        if (now - lastTouchEndMs <= 320 && e.touches.length === 0) {
          e.preventDefault();
        }
        lastTouchEndMs = now;
      },
      { passive: false }
    );
    document.addEventListener('dblclick', (e: MouseEvent) => {
      if (this.active) e.preventDefault();
    });

    this.bindStick();
    this.bindButtons();
  }

  public setAutoSprint(enabled: boolean): void {
    this.autoSprint = enabled;
    this.el.classList.toggle('auto-sprint', enabled);
    if (enabled) {
      // Clear any lingering manual button press state
      this.el.querySelector('.mtc-sprint-pill')?.classList.remove('pressed');
      this.state.sprint = false;
      this.stickBase.classList.remove('sprinting');
      this.emit();
    }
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

  public updateHUD(hud: TouchHUDState): void {
    if (!this.active) return;

    const shortSkater = hud.skaterName.split(' ')[0] || hud.skaterName;
    this.skaterNameEl.textContent = hud.skaterNum > 0 ? `#${hud.skaterNum} ${shortSkater}` : '';
    this.skaterTagEl.classList.toggle('hidden', hud.skaterNum <= 0);

    const stam = Math.max(0, Math.min(100, Math.round(hud.stamina)));
    this.staminaFillEl.style.width = `${stam}%`;
    this.autoStaminaFillEl.style.width = `${stam}%`;

    if (hud.trickReady !== this.lastTrickReady) {
      this.lastTrickReady = hud.trickReady;
      this.el.classList.toggle('trick-ready', hud.trickReady);
    }
    if (hud.hasPuck !== this.lastHasPuck) {
      this.lastHasPuck = hud.hasPuck;
      this.shootMainEl.textContent = hud.hasPuck ? 'SHOT' : 'CHK';
      this.passMainEl.textContent = hud.hasPuck ? 'PASS' : 'POKE';
      this.el.classList.toggle('has-puck', hud.hasPuck);
    }

    const ready = hud.skillCooldown <= 0.05 && !hud.skillActive;
    const fill =
      hud.skillActive || ready
        ? 1
        : Math.max(0, Math.min(1, 1 - hud.skillCooldown / Math.max(0.1, hud.skillMaxCooldown)));
    this.skillBtnEl.style.setProperty('--skill-fill', `${Math.round(fill * 100)}%`);
    this.skillBtnEl.style.setProperty('--skill-color', hud.skillColor || '#ffd466');
    this.skillBtnEl.classList.toggle('ready', ready || hud.skillActive);
    this.skillBtnEl.classList.toggle('active', hud.skillActive);
    this.skillMainEl.textContent = 'SKL';
    this.skillSubEl.textContent = hud.skillActive
      ? 'ACT!'
      : ready
        ? 'RDY'
        : `${hud.skillCooldown.toFixed(1)}s`;
    this.skillBtnEl.setAttribute('aria-label', `${hud.skillName}: ${this.skillSubEl.textContent}`);

    const meter = Math.max(0, Math.min(100, Math.floor(hud.coachMeter)));
    this.coachFillEl.style.width = `${meter}%`;
    this.coachPctEl.textContent = `${meter}%`;

    for (let i = 0; i < this.spellRefs.length; i++) {
      const ref = this.spellRefs[i];
      const sp = hud.spells[i];
      if (!sp) continue;
      if (this.lastSpellNames[i] !== sp.name) {
        this.lastSpellNames[i] = sp.name;
        ref.nameEl.textContent = sp.name;
        ref.costEl.textContent = `${sp.cost}%`;
        ref.el.setAttribute('aria-label', `Spell ${sp.tier}: ${sp.name} (${sp.cost}%)`);
      }
      ref.el.classList.toggle('ready', sp.ready);
      ref.el.style.setProperty('--spell-color', sp.color);
    }
  }

  private emit(): void {
    this.onChange({ ...this.state });
  }

  private resetStickVisual(): void {
    this.stickBase.style.left = '';
    this.stickBase.style.top = '';
    this.stickBase.classList.remove('active', 'sprinting');
    this.stickKnob.style.transform = 'translate3d(-50%, -50%, 0)';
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
    this.resetStickVisual();
    this.el.querySelectorAll('.pressed').forEach((b) => b.classList.remove('pressed'));
    this.emit();
  }

  private updateStick(clientX: number, clientY: number): void {
    const maxR = this.activeRadius;
    let dx = clientX - this.stickOriginX;
    let dy = clientY - this.stickOriginY;
    const dist = Math.hypot(dx, dy);
    if (dist > maxR) {
      dx = (dx / dist) * maxR;
      dy = (dy / dist) * maxR;
    }
    this.stickKnob.style.transform = `translate3d(calc(-50% + ${dx.toFixed(1)}px), calc(-50% + ${dy.toFixed(1)}px), 0)`;
    const norm = Math.min(1, dist / maxR);
    const deadzone = 0.08;
    if (norm < deadzone) {
      this.state.moveX = 0;
      this.state.moveY = 0;
      if (this.autoSprint) {
        this.state.sprint = false;
        this.stickBase.classList.remove('sprinting');
      }
    } else {
      const scale = (norm - deadzone) / (1 - deadzone);
      const angle = Math.atan2(dy, dx);
      this.state.moveX = Math.cos(angle) * scale;
      this.state.moveY = Math.sin(angle) * scale;
      if (this.autoSprint) {
        const shouldSprint = norm >= 0.78;
        this.state.sprint = shouldSprint;
        this.stickBase.classList.toggle('sprinting', shouldSprint);
      }
    }
    this.emit();
  }

  private bindStick(): void {
    this.stickZone.addEventListener('pointerdown', (e: PointerEvent) => {
      if (!this.enabled || this.stickPointerId !== null) return;
      e.preventDefault();
      this.stickPointerId = e.pointerId;
      try {
        this.stickZone.setPointerCapture(e.pointerId);
      } catch {
        // Ignore synthetic pointer events
      }

      const rect = this.stickZone.getBoundingClientRect();
      const baseW = this.stickBase.offsetWidth || 104;
      this.activeRadius = Math.max(30, Math.min(54, baseW * 0.44));
      const pad = Math.min(baseW * 0.5 + 4, rect.width * 0.5, rect.height * 0.5);
      const localX = Math.max(pad, Math.min(rect.width - pad, e.clientX - rect.left));
      const localY = Math.max(pad, Math.min(rect.height - pad, e.clientY - rect.top));

      this.stickOriginX = rect.left + localX;
      this.stickOriginY = rect.top + localY;
      this.stickBase.style.left = `${localX}px`;
      this.stickBase.style.top = `${localY}px`;
      this.stickBase.classList.add('active');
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
      if (this.autoSprint) this.state.sprint = false;
      this.resetStickVisual();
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
        'shoot' | 'pass' | 'trick' | 'skill' | 'switchPlayer' | 'sprint' | 'spell1' | 'spell2' | 'spell3'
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
              navigator.vibrate(key === 'spell1' || key === 'spell2' || key === 'spell3' ? 14 : 8);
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
