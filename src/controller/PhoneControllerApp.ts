import { joinRoom, type MessageAction, type Room } from 'trystero';
import {
  CONTROLLER_APP_ID,
  CTRL_BTN,
  type ControllerHapticPacket,
  type ControllerInputPacket,
  type ControllerRolePacket,
  type ControllerSide,
  type ControllerTelemetryPacket,
  normalizeRoomCode,
} from './protocol';

type WakeLockSentinelLike = {
  release: () => Promise<void>;
};

export function mountPhoneController(initialRoomCode: string): void {
  const roomCode = normalizeRoomCode(initialRoomCode);
  document.title = `Controller (${roomCode}) — Korvatunturi Clash`;
  document.body.classList.add('phone-controller-mode');

  const appEl = document.getElementById('app');
  if (!appEl) return;

  appEl.innerHTML = `
    <div class="pc-root" id="pc-root">
      <div class="pc-rotate-banner" id="pc-rotate-banner">
        <span>↻ Rotate phone sideways (landscape) for the best hockey controls</span>
        <button class="pc-rotate-dismiss" id="pc-rotate-dismiss" type="button">✕</button>
      </div>

      <header class="pc-topbar">
        <div class="pc-status-group">
          <span class="pc-dot connecting" id="pc-dot"></span>
          <span class="pc-status-text" id="pc-status-text">Connecting…</span>
          <span class="pc-room-pill">ROOM ${roomCode}</span>
          <button class="pc-side-pill home" id="pc-side-btn" type="button" title="Tap to switch Home / Away">
            P1 · HOME ⇄
          </button>
        </div>

        <div class="pc-match-info" id="pc-match-info">
          <span class="pc-score-line" id="pc-score-line">Waiting for match…</span>
          <span class="pc-skater-line" id="pc-skater-line">Korvatunturi Clash</span>
        </div>

        <div class="pc-top-actions">
          <button class="pc-mini-btn" id="pc-btn-autosprint" type="button" title="Toggle Auto-Sprint (full stick = sprint)">⚡ Auto</button>
          <button class="pc-mini-btn" id="pc-btn-pause" type="button" data-btn="${CTRL_BTN.PAUSE}">Menu</button>
          <button class="pc-mini-btn" id="pc-btn-fs" type="button">⛶ Full</button>
        </div>
      </header>

      <div class="pc-coach-strip" id="pc-coach-strip">
        <div class="pc-coach-meter-wrap">
          <span class="pc-coach-label">COACH</span>
          <div class="pc-coach-bar"><div class="pc-coach-fill" id="pc-coach-fill"></div></div>
          <span class="pc-coach-pct" id="pc-coach-pct">0%</span>
        </div>
        <div class="pc-spells-row">
          <button class="pc-spell-btn" id="pc-spell-1" type="button" data-btn="${CTRL_BTN.SPELL1}">
            <span class="pc-spell-num">1</span>
            <span class="pc-spell-name">Spell 1</span>
            <span class="pc-spell-cost">35%</span>
          </button>
          <button class="pc-spell-btn" id="pc-spell-2" type="button" data-btn="${CTRL_BTN.SPELL2}">
            <span class="pc-spell-num">2</span>
            <span class="pc-spell-name">Spell 2</span>
            <span class="pc-spell-cost">65%</span>
          </button>
          <button class="pc-spell-btn" id="pc-spell-3" type="button" data-btn="${CTRL_BTN.SPELL3}">
            <span class="pc-spell-num">3</span>
            <span class="pc-spell-name">Spell 3</span>
            <span class="pc-spell-cost">100%</span>
          </button>
        </div>
      </div>

      <main class="pc-deck">
        <!-- LEFT SIDE: SPRINT BUMPER + VIRTUAL ANALOG THUMBSTICK -->
        <section class="pc-left-side">
          <div class="pc-shoulder-row">
            <button class="pc-shoulder-btn pc-sprint-btn" id="pc-btn-sprint" type="button" data-btn="${CTRL_BTN.SPRINT}">
              <span>⚡ SPRINT</span>
              <span class="pc-stamina-mini"><i id="pc-stamina-fill"></i></span>
            </button>
            <div class="pc-auto-stamina-wrap" id="pc-auto-stamina-wrap">
              <span>STAMINA</span>
              <span class="pc-stamina-mini"><i id="pc-auto-stamina-fill"></i></span>
            </div>
          </div>
          <div class="pc-stick-zone" id="pc-stick-zone">
            <div class="pc-stick-base" id="pc-stick-base">
              <div class="pc-stick-ring"></div>
              <div class="pc-stick-cross"></div>
              <div class="pc-stick-knob" id="pc-stick-knob"></div>
            </div>
            <span class="pc-stick-hint">SKATE / AIM</span>
          </div>
        </section>

        <!-- RIGHT SIDE: SWITCH BUMPER + ARCADE ACTION DIAMOND -->
        <section class="pc-right-side">
          <div class="pc-shoulder-row pc-shoulder-right">
            <button class="pc-shoulder-btn pc-switch-btn" id="pc-btn-switch" type="button" data-btn="${CTRL_BTN.SWITCH}">
              ⇄ SWITCH SKATER
            </button>
          </div>

          <div class="pc-buttons-diamond">
            <button class="pc-action-btn pc-btn-trick" id="pc-btn-trick" type="button" data-btn="${CTRL_BTN.TRICK}">
              <span class="pc-btn-main">TRICK</span>
              <span class="pc-btn-sub">then Shoot</span>
            </button>

            <button class="pc-action-btn pc-btn-skill" id="pc-btn-skill" type="button" data-btn="${CTRL_BTN.SKILL}">
              <span class="pc-btn-main" id="pc-skill-label">SKILL</span>
              <span class="pc-btn-sub" id="pc-skill-sub">Ready</span>
            </button>

            <button class="pc-action-btn pc-btn-pass" id="pc-btn-pass" type="button" data-btn="${CTRL_BTN.PASS}">
              <span class="pc-btn-main" id="pc-pass-main">PASS</span>
              <span class="pc-btn-sub" id="pc-pass-sub">Saucer / Poke</span>
            </button>

            <button class="pc-action-btn pc-btn-shoot" id="pc-btn-shoot" type="button" data-btn="${CTRL_BTN.SHOOT}">
              <span class="pc-btn-main" id="pc-shoot-main">SHOOT</span>
              <span class="pc-btn-sub" id="pc-shoot-sub">Slap / Check</span>
            </button>
          </div>
        </section>
      </main>

      <div class="pc-secure-warning hidden" id="pc-secure-warning">
        <div class="pc-warning-card">
          <h2>HTTPS Required for Phone Pairing</h2>
          <p>
            Mobile browsers restrict WebRTC &amp; WebCrypto on plain <code>http://</code> LAN addresses.
            Open the game over <b>HTTPS</b> (such as GitHub Pages or a local HTTPS tunnel) and scan the QR code again.
          </p>
        </div>
      </div>
    </div>
  `;

  // Prevent accidental pinch-zoom, double-tap zoom, context menus, and selection
  const preventDefault = (e: Event) => e.preventDefault();
  document.addEventListener('contextmenu', preventDefault);
  document.addEventListener('gesturestart', preventDefault);
  document.addEventListener('gesturechange', preventDefault);
  document.addEventListener('gestureend', preventDefault);
  document.addEventListener('dblclick', preventDefault);
  let lastTouchEndMs = 0;
  document.addEventListener(
    'touchend',
    (e: TouchEvent) => {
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

  const rootEl = document.getElementById('pc-root')!;
  const dotEl = document.getElementById('pc-dot')!;
  const statusTextEl = document.getElementById('pc-status-text')!;
  const sideBtnEl = document.getElementById('pc-side-btn') as HTMLButtonElement;
  const scoreLineEl = document.getElementById('pc-score-line')!;
  const skaterLineEl = document.getElementById('pc-skater-line')!;
  const coachFillEl = document.getElementById('pc-coach-fill')!;
  const coachPctEl = document.getElementById('pc-coach-pct')!;
  const staminaFillEl = document.getElementById('pc-stamina-fill')!;
  const autoStaminaFillEl = document.getElementById('pc-auto-stamina-fill')!;
  const autoSprintBtnEl = document.getElementById('pc-btn-autosprint') as HTMLButtonElement;
  let autoSprint = (() => {
    try {
      const stored = window.localStorage.getItem('kc_pc_autosprint');
      return stored === null ? true : stored === '1';
    } catch {
      return true;
    }
  })();
  let stickAutoSprinting = false;
  const syncAutoSprintUI = () => {
    rootEl.classList.toggle('auto-sprint', autoSprint);
    autoSprintBtnEl.textContent = autoSprint ? '⚡ Auto' : '⚡ Manual';
    autoSprintBtnEl.classList.toggle('active', autoSprint);
  };
  syncAutoSprintUI();
  autoSprintBtnEl.addEventListener('click', () => {
    autoSprint = !autoSprint;
    try {
      window.localStorage.setItem('kc_pc_autosprint', autoSprint ? '1' : '0');
    } catch {
      // Ignore storage errors
    }
    if (!autoSprint) {
      stickAutoSprinting = false;
      stickBase.classList.remove('sprinting');
    }
    syncAutoSprintUI();
    sendInputNow();
  });
  const skillBtnEl = document.getElementById('pc-btn-skill')!;
  const skillLabelEl = document.getElementById('pc-skill-label')!;
  const skillSubEl = document.getElementById('pc-skill-sub')!;
  const passMainEl = document.getElementById('pc-pass-main')!;
  const passSubEl = document.getElementById('pc-pass-sub')!;
  const shootMainEl = document.getElementById('pc-shoot-main')!;
  const shootSubEl = document.getElementById('pc-shoot-sub')!;
  let lastSkillMaxCd = 1;
  let lastHasPuck: boolean | null = null;
  const spellEls = [
    document.getElementById('pc-spell-1')!,
    document.getElementById('pc-spell-2')!,
    document.getElementById('pc-spell-3')!,
  ];
  const spellRefs = spellEls.map((el) => ({
    el,
    nameEl: el.querySelector('.pc-spell-name'),
    costEl: el.querySelector('.pc-spell-cost'),
  }));
  // Pre-build score line DOM nodes to avoid innerHTML parsing and XSS from WebRTC telemetry
  scoreLineEl.textContent = '';
  const homeNameSpan = document.createElement('span');
  const homeScoreBold = document.createElement('b');
  const scoreSep = document.createTextNode(' - ');
  const awayScoreBold = document.createElement('b');
  const awayNameSpan = document.createElement('span');
  scoreLineEl.append(homeNameSpan, document.createTextNode(' '), homeScoreBold, scoreSep, awayScoreBold, document.createTextNode(' '), awayNameSpan);
  let scoreLineReady = false;
  const safeHexColor = (val: string, fallback: string): string =>
    /^#[0-9a-fA-F]{3,8}$/.test(val) ? val : fallback;
  const rotateBannerEl = document.getElementById('pc-rotate-banner')!;
  const secureWarningEl = document.getElementById('pc-secure-warning')!;

  document.getElementById('pc-rotate-dismiss')?.addEventListener('click', () => {
    rotateBannerEl.classList.add('dismissed');
  });

  // Wake Lock & Fullscreen helpers
  let wakeLock: WakeLockSentinelLike | null = null;
  const requestWakeLock = async () => {
    try {
      const nav = navigator as Navigator & {
        wakeLock?: { request: (type: 'screen') => Promise<WakeLockSentinelLike> };
      };
      if (nav.wakeLock && !wakeLock) {
        wakeLock = await nav.wakeLock.request('screen');
      }
    } catch {
      // Wake lock unsupported or declined
    }
  };

  const releaseAllInputs = () => {
    stickPointerId = null;
    resetStickVisual();
    activePointersPerBit.forEach((ptrs) => ptrs.clear());
    actionButtons.forEach((b) => b.classList.remove('pressed'));
    if (buttonMask !== 0) {
      buttonMask = 0;
    }
    sendInputNow();
  };

  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState === 'visible') {
      wakeLock = null;
      void requestWakeLock();
    } else {
      releaseAllInputs();
    }
  });
  window.addEventListener('pagehide', releaseAllInputs);
  window.addEventListener('blur', releaseAllInputs);

  const vibrate = (pattern: number | number[]) => {
    if (typeof navigator !== 'undefined' && typeof navigator.vibrate === 'function') {
      try {
        navigator.vibrate(pattern);
      } catch {
        // Ignore on unsupported browsers (iOS Safari)
      }
    }
  };

  const fsBtn = document.getElementById('pc-btn-fs') as HTMLButtonElement;
  if (typeof document.documentElement.requestFullscreen !== 'function') {
    fsBtn.style.display = 'none';
  }
  const syncFsLabel = () => {
    fsBtn.textContent = document.fullscreenElement ? '✕ Exit' : '⛶ Full';
  };
  document.addEventListener('fullscreenchange', syncFsLabel);
  fsBtn.addEventListener('click', async () => {
    void requestWakeLock();
    try {
      if (!document.fullscreenElement) {
        await document.documentElement.requestFullscreen();
        const orient = screen.orientation as ScreenOrientation & { lock?: (mode: string) => Promise<void> };
        if (orient && typeof orient.lock === 'function') {
          await orient.lock('landscape').catch(() => {});
        }
      } else {
        await document.exitFullscreen();
      }
      syncFsLabel();
    } catch {
      // Fullscreen unavailable on iOS Safari without PWA
    }
  });

  if (!window.isSecureContext) {
    dotEl.className = 'pc-dot error';
    statusTextEl.textContent = 'HTTPS required';
    secureWarningEl.classList.remove('hidden');
    return;
  }

  // Controller state
  let stickX = 0;
  let stickY = 0;
  let buttonMask = 0;
  let packetSeq = 0;
  let lastSentX = 0;
  let lastSentY = 0;
  let lastSentMask = 0;
  let lastSendMs = 0;

  // Trystero connection
  let room: Room | null = null;
  let inputAction: MessageAction<ControllerInputPacket> | null = null;
  let roleAction: MessageAction<ControllerRolePacket> | null = null;
  let hostConnected = false;
  let hostPeerId: string | null = null;
  let assignedSide: ControllerSide = 'home';
  let lastTeamName = '';
  let roomFull = false;

  const applyAssignedSide = (side: ControllerSide, teamName?: string) => {
    assignedSide = side;
    if (teamName !== undefined) lastTeamName = teamName;
    rootEl.dataset.side = side;
    sideBtnEl.className = `pc-side-pill ${side}`;
    const label = side === 'home' ? 'P1 · HOME' : 'P2 · AWAY';
    const shownTeam = teamName ?? lastTeamName;
    sideBtnEl.textContent = shownTeam ? `${label} (${shownTeam}) ⇄` : `${label} ⇄`;
  };
  applyAssignedSide('home');

  sideBtnEl.addEventListener('click', () => {
    if (!roleAction || !hostConnected || !hostPeerId) return;
    const desired: ControllerSide = assignedSide === 'home' ? 'away' : 'home';
    vibrate(14);
    void roleAction.send({ side: desired }, { target: hostPeerId }).catch(() => {});
  });

  const setStatus = (state: 'connecting' | 'connected' | 'error', text: string) => {
    dotEl.className = `pc-dot ${state}`;
    statusTextEl.textContent = text;
    rootEl.classList.toggle('connected', state === 'connected');
  };

  const sendInputNow = () => {
    if (!inputAction || !hostConnected || !hostPeerId || roomFull) return;
    const qx = Math.round(stickX * 1000) / 1000;
    const qy = Math.round(stickY * 1000) / 1000;
    const effMask = buttonMask | (autoSprint && stickAutoSprinting ? CTRL_BTN.SPRINT : 0);
    packetSeq += 1;
    lastSentX = qx;
    lastSentY = qy;
    lastSentMask = effMask;
    lastSendMs = performance.now();
    void inputAction
      .send({ x: qx, y: qy, b: effMask, s: packetSeq }, { target: hostPeerId })
      .catch(() => {});
  };

  const applyTelemetry = (t: ControllerTelemetryPacket) => {
    if (roomFull) return;
    applyAssignedSide(t.assignedSide, t.myTeamName);
    if (!scoreLineReady) {
      scoreLineReady = true;
    }
    homeNameSpan.textContent = t.homeName;
    homeNameSpan.style.color = safeHexColor(t.homeColor, '#7ceeff');
    homeScoreBold.textContent = String(t.homeScore);
    awayScoreBold.textContent = String(t.awayScore);
    awayNameSpan.textContent = t.awayName;
    awayNameSpan.style.color = safeHexColor(t.awayColor, '#ff9ec2');
    if (t.skaterName) {
      const clk =
        typeof t.clockSec === 'number' && typeof t.period === 'number' && t.phase !== 'menu'
          ? ` · P${t.period} ${Math.floor(t.clockSec / 60)}:${String(t.clockSec % 60).padStart(2, '0')}`
          : '';
      const pp = t.powerPlay ? ` · ${t.powerPlay}` : '';
      skaterLineEl.textContent = `#${t.skaterNum} ${t.skaterName}${clk}${pp}`;
    } else {
      skaterLineEl.textContent = t.phase === 'menu' ? 'In Main Menu' : 'Korvatunturi Clash';
    }

    const stamPct = `${Math.max(0, Math.min(100, t.stamina))}%`;
    staminaFillEl.style.width = stamPct;
    autoStaminaFillEl.style.width = stamPct;

    if (typeof t.hasPuck === 'boolean' && t.hasPuck !== lastHasPuck) {
      lastHasPuck = t.hasPuck;
      shootMainEl.textContent = t.hasPuck ? 'SHOOT' : 'CHECK';
      shootSubEl.textContent = t.hasPuck ? 'Hold: Slap' : 'Body Check';
      passMainEl.textContent = t.hasPuck ? 'PASS' : 'POKE';
      passSubEl.textContent = t.hasPuck ? 'Hold: Saucer' : 'Hold: Trip';
    }

    // Update Skill button with cooldown progress fill
    if (t.skillCooldown > lastSkillMaxCd) lastSkillMaxCd = t.skillCooldown;
    skillLabelEl.textContent = t.skillName.length > 14 ? `${t.skillName.slice(0, 13)}…` : t.skillName;
    if (t.skillActive) {
      skillSubEl.textContent = 'ACTIVE!';
      skillBtnEl.classList.add('ready');
      skillBtnEl.style.setProperty('--skill-fill', '100%');
    } else if (t.skillReady) {
      skillSubEl.textContent = 'READY';
      skillBtnEl.classList.add('ready');
      skillBtnEl.style.setProperty('--skill-fill', '100%');
      lastSkillMaxCd = Math.max(1, lastSkillMaxCd);
    } else {
      skillSubEl.textContent = `${t.skillCooldown.toFixed(1)}s`;
      skillBtnEl.classList.remove('ready');
      const pct = Math.max(0, Math.min(100, (1 - t.skillCooldown / Math.max(1, lastSkillMaxCd)) * 100));
      skillBtnEl.style.setProperty('--skill-fill', `${Math.round(pct)}%`);
    }
    skillBtnEl.style.setProperty('--skill-color', safeHexColor(t.skillColor, '#6ef7c8'));

    // Coach meter & spells
    coachFillEl.style.width = `${Math.max(0, Math.min(100, t.coachMeter))}%`;
    coachPctEl.textContent = `${t.coachMeter}%`;
    t.spells.forEach((sp, i) => {
      const ref = spellRefs[i];
      if (!ref) return;
      ref.el.classList.toggle('ready', sp.ready);
      ref.el.style.borderColor = sp.ready ? safeHexColor(sp.color, '#6ef7c8') : 'rgba(164, 212, 255, 0.2)';
      if (ref.nameEl) ref.nameEl.textContent = sp.name;
      if (ref.costEl) ref.costEl.textContent = `${sp.cost}%`;
    });
  };

  try {
    setStatus('connecting', 'Searching for PC…');
    room = joinRoom(
      {
        appId: CONTROLLER_APP_ID,
        identity: 'none',
        relayConfig: { warnOnRelayFailure: false },
      },
      roomCode
    );

    inputAction = room.makeAction<ControllerInputPacket>('ctrlInput');
    const telemetryAction = room.makeAction<ControllerTelemetryPacket>('ctrlHud');
    const hapticAction = room.makeAction<ControllerHapticPacket>('ctrlHaptic');
    roleAction = room.makeAction<ControllerRolePacket>('ctrlRole');

    roleAction.onMessage((pkt, { peerId }) => {
      if (pkt.side === 'full') {
        roomFull = true;
        hostConnected = false;
        setStatus('error', 'Room full (2/2 players)');
        skaterLineEl.textContent = 'Wait for a player to leave or create a new room.';
        sideBtnEl.textContent = 'FULL (2/2)';
        sideBtnEl.disabled = true;
      } else if (pkt.side === 'home' || pkt.side === 'away') {
        const wasConnected = hostConnected;
        hostPeerId = peerId;
        roomFull = false;
        hostConnected = true;
        sideBtnEl.disabled = false;
        applyAssignedSide(pkt.side);
        if (!wasConnected) {
          setStatus('connected', 'Connected to PC');
          vibrate([20, 40, 25]);
          sendInputNow();
        }
      }
    });

    room.onPeerJoin(() => {
      if (!hostConnected && !roomFull) {
        setStatus('connecting', 'Waiting for host slot…');
      }
    });

    room.onPeerLeave(({ peerId }) => {
      if (hostPeerId && peerId === hostPeerId) {
        hostPeerId = null;
        hostConnected = false;
        setStatus('connecting', 'Reconnecting to PC…');
      } else if (Object.keys(room?.getPeers() ?? {}).length === 0) {
        hostPeerId = null;
        hostConnected = false;
        setStatus('connecting', 'Reconnecting to PC…');
      }
    });

    room.onError((err) => {
      if (err.code === 'relay-failed' && !hostConnected) {
        setStatus('error', 'Relay error — check internet');
      }
    });

    telemetryAction.onMessage((pkt, { peerId }) => {
      if (!hostPeerId) {
        hostPeerId = peerId;
        hostConnected = true;
        setStatus('connected', 'Connected to PC');
      }
      applyTelemetry(pkt);
    });

    hapticAction.onMessage((pkt) => {
      if (pkt.kind === 'goal') vibrate([45, 55, 85]);
      else if (pkt.kind === 'hit') vibrate(28);
      else vibrate(18);
    });
  } catch {
    setStatus('error', 'WebRTC connection failed');
  }

  // ================= MULTI-TOUCH VIRTUAL THUMBSTICK =================
  const stickZone = document.getElementById('pc-stick-zone')!;
  const stickBase = document.getElementById('pc-stick-base')!;
  const stickKnob = document.getElementById('pc-stick-knob')!;

  let stickPointerId: number | null = null;
  let stickOriginX = 0;
  let stickOriginY = 0;
  let maxRadius = 56;
  const deadzone = 0.08;

  const resetStickVisual = () => {
    stickBase.style.left = '';
    stickBase.style.top = '';
    stickBase.classList.remove('active', 'sprinting');
    stickKnob.style.transform = 'translate(-50%, -50%)';
    stickX = 0;
    stickY = 0;
    stickAutoSprinting = false;
    sendInputNow();
  };

  const updateStickFromPoint = (clientX: number, clientY: number) => {
    const dx = clientX - stickOriginX;
    const dy = clientY - stickOriginY;
    const dist = Math.hypot(dx, dy);
    const clamped = Math.min(dist, maxRadius);
    const angle = Math.atan2(dy, dx);
    const nx = clamped * Math.cos(angle);
    const ny = clamped * Math.sin(angle);

    stickKnob.style.transform = `translate(calc(-50% + ${nx.toFixed(1)}px), calc(-50% + ${ny.toFixed(1)}px))`;

    const norm = clamped / maxRadius;
    if (norm < deadzone) {
      stickX = 0;
      stickY = 0;
      stickAutoSprinting = false;
      stickBase.classList.remove('sprinting');
    } else {
      const scaled = (norm - deadzone) / (1 - deadzone);
      stickX = Math.cos(angle) * scaled;
      stickY = Math.sin(angle) * scaled;
      stickAutoSprinting = autoSprint && norm >= 0.78;
      stickBase.classList.toggle('sprinting', stickAutoSprinting);
    }
  };

  stickZone.addEventListener('pointerdown', (e: PointerEvent) => {
    e.preventDefault();
    void requestWakeLock();
    if (stickPointerId !== null) return;
    stickPointerId = e.pointerId;
    stickZone.setPointerCapture(e.pointerId);

    const rect = stickZone.getBoundingClientRect();
    maxRadius = Math.max(32, Math.min(58, Math.min(rect.width, rect.height) * 0.32));
    const pad = Math.min(Math.max(48, maxRadius + 8), rect.width * 0.5, rect.height * 0.5);
    const localX = Math.max(pad, Math.min(rect.width - pad, e.clientX - rect.left));
    const localY = Math.max(pad, Math.min(rect.height - pad, e.clientY - rect.top));
    stickOriginX = rect.left + localX;
    stickOriginY = rect.top + localY;

    stickBase.style.left = `${localX}px`;
    stickBase.style.top = `${localY}px`;
    stickBase.classList.add('active');
    updateStickFromPoint(e.clientX, e.clientY);
    sendInputNow();
  });

  stickZone.addEventListener('pointermove', (e: PointerEvent) => {
    if (e.pointerId !== stickPointerId) return;
    e.preventDefault();
    updateStickFromPoint(e.clientX, e.clientY);
  });

  const endStick = (e: PointerEvent) => {
    if (e.pointerId !== stickPointerId) return;
    stickPointerId = null;
    resetStickVisual();
  };
  stickZone.addEventListener('pointerup', endStick);
  stickZone.addEventListener('pointercancel', endStick);
  stickZone.addEventListener('lostpointercapture', endStick);

  // ================= MULTI-TOUCH ACTION BUTTONS =================
  const actionButtons = Array.from(document.querySelectorAll<HTMLButtonElement>('[data-btn]'));
  const activePointersPerBit = new Map<number, Set<number>>();

  const recomputeButtonMask = () => {
    let next = 0;
    activePointersPerBit.forEach((ptrs, bit) => {
      if (ptrs.size > 0) next |= bit;
    });
    if (next !== buttonMask) {
      buttonMask = next;
      sendInputNow();
    }
  };

  actionButtons.forEach((btn) => {
    const bit = Number(btn.dataset.btn);
    if (!bit) return;
    const ptrSet = new Set<number>();
    activePointersPerBit.set(bit, ptrSet);

    const releasePointer = (pointerId: number) => {
      if (!ptrSet.has(pointerId)) return;
      ptrSet.delete(pointerId);
      if (ptrSet.size === 0) {
        btn.classList.remove('pressed');
      }
      recomputeButtonMask();
    };

    btn.addEventListener('pointerdown', (e: PointerEvent) => {
      e.preventDefault();
      void requestWakeLock();
      try {
        btn.setPointerCapture(e.pointerId);
      } catch {
        // Ignore synthetic events without active pointer
      }
      if (ptrSet.size === 0) {
        btn.classList.add('pressed');
        vibrate(10);
      }
      ptrSet.add(e.pointerId);
      recomputeButtonMask();
    });

    btn.addEventListener('pointerup', (e: PointerEvent) => {
      e.preventDefault();
      releasePointer(e.pointerId);
    });
    btn.addEventListener('pointercancel', (e: PointerEvent) => {
      releasePointer(e.pointerId);
    });
    btn.addEventListener('lostpointercapture', (e: PointerEvent) => {
      releasePointer(e.pointerId);
    });
  });

  // Smooth ~60 Hz pump for stick deltas + heartbeat while active
  const pump = () => {
    requestAnimationFrame(pump);
    if (document.hidden || !hostConnected || !inputAction) return;

    const now = performance.now();
    const dx = Math.abs(stickX - lastSentX);
    const dy = Math.abs(stickY - lastSentY);
    const effMask = buttonMask | (autoSprint && stickAutoSprinting ? CTRL_BTN.SPRINT : 0);
    const anyInput = Math.abs(stickX) > 0.01 || Math.abs(stickY) > 0.01 || effMask !== 0;
    const changed = dx > 0.008 || dy > 0.008 || effMask !== lastSentMask;
    const heartbeatDue = anyInput && now - lastSendMs >= 300;

    if ((changed && now - lastSendMs >= 12) || heartbeatDue) {
      sendInputNow();
    }
  };
  requestAnimationFrame(pump);

  window.addEventListener('beforeunload', () => {
    stickX = 0;
    stickY = 0;
    buttonMask = 0;
    sendInputNow();
    void room?.leave();
  });
}
