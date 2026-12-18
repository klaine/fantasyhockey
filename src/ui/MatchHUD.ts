import { TEAMS, TEAM_ORDER, type TeamId } from '../config/teams';
import type { DifficultyLevel, GameController, MatchHUDSnapshot } from '../game/GameController';
import type { LineupFocusId, LineupPoseId } from '../visuals/LineupGallery';

export class MatchHUD {
  private readonly controller: GameController;
  private readonly root: HTMLElement;

  // Menu state
  private selectedHome: TeamId = 'santa';
  private selectedAway: TeamId = 'trolls';
  private selectedDifficulty: DifficultyLevel = 'pro';
  private rulesEnabled = true;

  // Cached DOM references
  private menuEl!: HTMLElement;
  private hudEl!: HTMLElement;
  private showcaseBarEl!: HTMLElement;
  private lineupBarEl!: HTMLElement;
  private bannerEl!: HTMLElement;
  private bannerTitleEl!: HTMLElement;
  private bannerSubEl!: HTMLElement;
  private finishActionsEl!: HTMLElement;

  // Scorebug refs
  private sbHomeName!: HTMLElement;
  private sbAwayName!: HTMLElement;
  private sbHomeScore!: HTMLElement;
  private sbAwayScore!: HTMLElement;
  private sbHomeSwatch!: HTMLElement;
  private sbAwaySwatch!: HTMLElement;
  private sbClock!: HTMLElement;
  private sbPeriod!: HTMLElement;
  private sbPowerPlay!: HTMLElement;
  private sbRefStatus!: HTMLElement;
  private btnCamToggle!: HTMLButtonElement;
  private btnMouseToggle!: HTMLButtonElement;
  private btnMute!: HTMLButtonElement;

  // Player card refs
  private plNum!: HTMLElement;
  private plName!: HTMLElement;
  private plRole!: HTMLElement;
  private plStaminaFill!: HTMLElement;
  private plSkillName!: HTMLElement;
  private plSkillStatus!: HTMLElement;
  private plSkillBadge!: HTMLElement;

  // Coach bar refs
  private coachNameEl!: HTMLElement;
  private coachMeterFill!: HTMLElement;
  private coachMeterPct!: HTMLElement;
  private spellBtns: HTMLButtonElement[] = [];

  constructor(controller: GameController) {
    this.controller = controller;
    this.root = document.getElementById('game-ui-root')!;
    this.buildDOM();
    this.renderTeamPreview();
  }

  private buildDOM(): void {
    this.root.innerHTML = `
      <!-- TEAM SELECT / MAIN MENU OVERLAY -->
      <div class="menu-overlay" id="menu-overlay">
        <div class="menu-card">
          <div class="menu-header">
            <span class="menu-eyebrow">LAPLAND FANTASY ICE HOCKEY</span>
            <h1 class="menu-title">Korvatunturi Clash</h1>
            <p class="menu-subtitle">6 Unique Characters + Rinkside Coach Spells · Passing · Wrist &amp; Slap Shots · Tricks · Checking &amp; Tripping</p>
          </div>

          <div class="team-pickers">
            <div class="picker-col">
              <div class="picker-label">YOUR TEAM (HOME)</div>
              <div class="team-grid" id="home-team-grid"></div>
              <div class="team-preview" id="home-team-preview"></div>
            </div>
            <div class="picker-vs">VS</div>
            <div class="picker-col">
              <div class="picker-label">OPPONENT (AWAY)</div>
              <div class="team-grid" id="away-team-grid"></div>
              <div class="team-preview" id="away-team-preview"></div>
            </div>
          </div>

          <div class="menu-options">
            <div class="opt-group">
              <span>Difficulty</span>
              <div class="opt-pills" id="diff-pills">
                <button data-diff="rookie">Rookie</button>
                <button data-diff="pro" class="active">Pro</button>
                <button data-diff="legend">Legend</button>
              </div>
            </div>
            <div class="opt-group">
              <span>Referee Rules</span>
              <div class="opt-pills" id="rules-pills">
                <button data-rules="league" class="active">Lapland League</button>
                <button data-rules="chaos">No-Ref Chaos</button>
              </div>
            </div>
          </div>

          <div class="menu-actions">
            <button class="btn-primary" id="btn-play-match">DROP THE PUCK</button>
            <button class="btn-secondary" id="btn-inspect-lineup">Inspect All 24 Models</button>
            <button class="btn-secondary" id="btn-explore-village">Explore Village</button>
          </div>

          <div class="menu-controls-summary">
            <span><b>Mouse / WASD</b> Steer &amp; Aim</span>
            <span><b>Shift</b> Sprint</span>
            <span><b>Left-Click / Space</b> Wrist (tap) · Slap (hold) · Check</span>
            <span><b>Right-Click / K</b> Pass / Saucer · Poke / Trip</span>
            <span><b>L</b> Trick/Deke</span>
            <span><b>Q</b> Skill</span>
            <span><b>1 2 3</b> Coach Spells</span>
            <span><b>Wheel / Tab</b> Switch</span>
          </div>
        </div>
      </div>

      <!-- SHOWCASE BACK BUTTON -->
      <div class="showcase-return hidden" id="showcase-return">
        <button class="btn-primary btn-sm" id="btn-return-menu">🏒 Play Hockey Match</button>
      </div>

      <!-- LINEUP MODEL INSPECTOR BAR -->
      <div class="lineup-bar hidden" id="lineup-bar">
        <div class="lineup-row">
          <span class="lineup-tag">LINEUP INSPECTOR</span>
          <div class="lineup-pills" id="lineup-focus-pills">
            <button data-focus="all" class="active">All 4 Teams</button>
            <button data-focus="santa">Team Santa</button>
            <button data-focus="nordic">Nordic</button>
            <button data-focus="sami">Sápmi</button>
            <button data-focus="trolls">Trolls</button>
            <button data-focus="ref">Referee</button>
          </div>
          <div class="lineup-pills" id="lineup-pose-pills">
            <button data-pose="idle" class="active">Idle</button>
            <button data-pose="skate">Skate</button>
            <button data-pose="cheer">Cheer</button>
            <button data-pose="shoot">Shot</button>
          </div>
          <button class="btn-primary btn-sm" id="btn-lineup-back">← Back to Menu</button>
        </div>
        <div class="lineup-hint">Drag to orbit 360° · Scroll to zoom right into faces · Right-drag to pan along the line</div>
      </div>

      <!-- LIVE BROADCAST MATCH HUD -->
      <div class="match-hud hidden" id="match-hud">
        <!-- Top Scorebug -->
        <div class="scorebug">
          <div class="sb-team sb-home">
            <span class="sb-swatch" id="sb-home-swatch"></span>
            <span class="sb-name" id="sb-home-name">SANTA</span>
            <span class="sb-score" id="sb-home-score">0</span>
          </div>
          <div class="sb-center">
            <div class="sb-clock" id="sb-clock">02:00</div>
            <div class="sb-period" id="sb-period">1ST</div>
          </div>
          <div class="sb-team sb-away">
            <span class="sb-score" id="sb-away-score">0</span>
            <span class="sb-name" id="sb-away-name">TROLLS</span>
            <span class="sb-swatch" id="sb-away-swatch"></span>
          </div>
          <div class="sb-meta">
            <span class="sb-ref" id="sb-ref-status">Ref: Watching</span>
            <span class="sb-pp hidden" id="sb-pp">PP 0:15</span>
          </div>
          <div class="sb-tools">
            <button class="hud-icon-btn" id="btn-mouse-toggle" title="Cycle Mouse Control: Steer+Aim / Aim Only / Keyboard Only">Mouse: Steer</button>
            <button class="hud-icon-btn" id="btn-cam-toggle" title="Toggle Broadcast / End Camera">Cam: Side</button>
            <button class="hud-icon-btn" id="btn-mute-toggle" title="Toggle Sound">🔊</button>
            <button class="hud-icon-btn" id="btn-menu-open" title="Menu">Menu</button>
          </div>
        </div>

        <!-- Center Event Banner -->
        <div class="event-banner hidden" id="event-banner">
          <div class="banner-title" id="banner-title">GOAL!</div>
          <div class="banner-sub" id="banner-sub">Scored by #10</div>
          <div class="finish-actions hidden" id="finish-actions">
            <button class="btn-primary btn-sm" id="btn-rematch">Play Rematch</button>
            <button class="btn-secondary btn-sm" id="btn-finish-menu">Change Teams</button>
          </div>
        </div>

        <!-- Bottom Left: Active Skater & Unique Skill Card -->
        <div class="skater-card">
          <div class="skater-head">
            <span class="skater-num" id="pl-num">#10</span>
            <div>
              <div class="skater-name" id="pl-name">Tähti Star-Sprinter</div>
              <div class="skater-role" id="pl-role">C · Warp Speedster</div>
            </div>
          </div>
          <div class="stamina-label-row">
            <span>Stamina</span>
            <span><b>Shift</b> Sprint</span>
          </div>
          <div class="stamina-bar">
            <div class="stamina-fill" id="pl-stamina-fill"></div>
          </div>
          <div class="skill-row" id="pl-skill-badge">
            <span class="keycap">Q</span>
            <span class="skill-name" id="pl-skill-name">Sleigh-Bell Warp</span>
            <span class="skill-status" id="pl-skill-status">READY</span>
          </div>
        </div>

        <!-- Bottom Center: Compact Key Legend -->
        <div class="hud-keys-strip">
          <span><b>Mouse/WASD</b> Steer</span>
          <span><b>Shift</b> Sprint</span>
          <span><b>LMB/Space</b> Shot/Check</span>
          <span><b>RMB/K</b> Pass/Poke</span>
          <span><b>L</b> Trick</span>
          <span><b>Q</b> Skill</span>
          <span><b>Wheel/Tab</b> Switch</span>
        </div>

        <!-- Bottom Right: Rinkside Coach & 3 Spells -->
        <div class="coach-card">
          <div class="coach-top">
            <span class="coach-name" id="coach-name">Joulupukki (Santa)</span>
            <span class="coach-pct" id="coach-pct">35%</span>
          </div>
          <div class="coach-meter">
            <div class="coach-meter-fill" id="coach-meter-fill"></div>
          </div>
          <div class="coach-spells" id="coach-spells">
            <button class="spell-btn" data-tier="1"></button>
            <button class="spell-btn" data-tier="2"></button>
            <button class="spell-btn" data-tier="3"></button>
          </div>
        </div>
      </div>
    `;

    // Query cached DOM nodes
    this.menuEl = document.getElementById('menu-overlay')!;
    this.hudEl = document.getElementById('match-hud')!;
    this.showcaseBarEl = document.getElementById('showcase-return')!;
    this.lineupBarEl = document.getElementById('lineup-bar')!;
    this.bannerEl = document.getElementById('event-banner')!;
    this.bannerTitleEl = document.getElementById('banner-title')!;
    this.bannerSubEl = document.getElementById('banner-sub')!;
    this.finishActionsEl = document.getElementById('finish-actions')!;

    this.sbHomeName = document.getElementById('sb-home-name')!;
    this.sbAwayName = document.getElementById('sb-away-name')!;
    this.sbHomeScore = document.getElementById('sb-home-score')!;
    this.sbAwayScore = document.getElementById('sb-away-score')!;
    this.sbHomeSwatch = document.getElementById('sb-home-swatch')!;
    this.sbAwaySwatch = document.getElementById('sb-away-swatch')!;
    this.sbClock = document.getElementById('sb-clock')!;
    this.sbPeriod = document.getElementById('sb-period')!;
    this.sbPowerPlay = document.getElementById('sb-pp')!;
    this.sbRefStatus = document.getElementById('sb-ref-status')!;
    this.btnCamToggle = document.getElementById('btn-cam-toggle') as HTMLButtonElement;
    this.btnMouseToggle = document.getElementById('btn-mouse-toggle') as HTMLButtonElement;
    this.btnMute = document.getElementById('btn-mute-toggle') as HTMLButtonElement;

    this.plNum = document.getElementById('pl-num')!;
    this.plName = document.getElementById('pl-name')!;
    this.plRole = document.getElementById('pl-role')!;
    this.plStaminaFill = document.getElementById('pl-stamina-fill')!;
    this.plSkillName = document.getElementById('pl-skill-name')!;
    this.plSkillStatus = document.getElementById('pl-skill-status')!;
    this.plSkillBadge = document.getElementById('pl-skill-badge')!;

    this.coachNameEl = document.getElementById('coach-name')!;
    this.coachMeterFill = document.getElementById('coach-meter-fill')!;
    this.coachMeterPct = document.getElementById('coach-pct')!;
    this.spellBtns = Array.from(document.querySelectorAll<HTMLButtonElement>('.spell-btn'));

    // Build team selector grids
    const buildGrid = (containerId: string, side: 'home' | 'away') => {
      const container = document.getElementById(containerId)!;
      for (const id of TEAM_ORDER) {
        const t = TEAMS[id];
        const btn = document.createElement('button');
        btn.className = 'team-chip';
        btn.dataset.team = id;
        btn.innerHTML = `<span class="chip-dot" style="background:${t.primaryColor};border-color:${t.accentColor}"></span><span>${t.shortName}</span>`;
        btn.addEventListener('click', () => {
          if (side === 'home') this.selectedHome = id;
          else this.selectedAway = id;
          this.renderTeamPreview();
        });
        container.appendChild(btn);
      }
    };
    buildGrid('home-team-grid', 'home');
    buildGrid('away-team-grid', 'away');

    // Difficulty & Rules toggles
    document.querySelectorAll<HTMLButtonElement>('#diff-pills button').forEach((btn) => {
      btn.addEventListener('click', () => {
        this.selectedDifficulty = (btn.dataset.diff as DifficultyLevel) || 'pro';
        document.querySelectorAll('#diff-pills button').forEach((b) => b.classList.toggle('active', b === btn));
      });
    });
    document.querySelectorAll<HTMLButtonElement>('#rules-pills button').forEach((btn) => {
      btn.addEventListener('click', () => {
        this.rulesEnabled = btn.dataset.rules === 'league';
        document.querySelectorAll('#rules-pills button').forEach((b) => b.classList.toggle('active', b === btn));
      });
    });

    // Main actions
    document.getElementById('btn-play-match')!.addEventListener('click', () => {
      this.startConfiguredMatch();
    });
    document.getElementById('btn-inspect-lineup')!.addEventListener('click', () => {
      this.controller.enterLineupMode('all');
    });
    document.getElementById('btn-lineup-back')!.addEventListener('click', () => {
      this.controller.openMenu();
    });
    document.querySelectorAll<HTMLButtonElement>('#lineup-focus-pills button').forEach((btn) => {
      btn.addEventListener('click', () => {
        const focus = btn.dataset.focus as LineupFocusId;
        document.querySelectorAll('#lineup-focus-pills button').forEach((b) => b.classList.toggle('active', b === btn));
        this.controller.focusLineup(focus);
      });
    });
    document.querySelectorAll<HTMLButtonElement>('#lineup-pose-pills button').forEach((btn) => {
      btn.addEventListener('click', () => {
        const pose = btn.dataset.pose as LineupPoseId;
        document.querySelectorAll('#lineup-pose-pills button').forEach((b) => b.classList.toggle('active', b === btn));
        this.controller.setLineupPose(pose);
      });
    });
    document.getElementById('btn-explore-village')!.addEventListener('click', () => {
      this.controller.enterShowcaseMode();
    });
    document.getElementById('btn-return-menu')!.addEventListener('click', () => {
      this.controller.openMenu();
    });
    document.getElementById('btn-rematch')!.addEventListener('click', () => {
      this.startConfiguredMatch();
    });
    document.getElementById('btn-finish-menu')!.addEventListener('click', () => {
      this.controller.openMenu();
    });

    // Scorebug tools
    this.btnMouseToggle.addEventListener('click', () => this.controller.cycleMouseMode());
    this.btnCamToggle.addEventListener('click', () => this.controller.toggleCameraMode());
    this.btnMute.addEventListener('click', () => this.controller.toggleMute());
    document.getElementById('btn-menu-open')!.addEventListener('click', () => this.controller.openMenu());

    // Clickable Coach Spell buttons (in addition to keys 1/2/3)
    this.spellBtns.forEach((btn) => {
      btn.addEventListener('click', () => {
        const tier = Number(btn.dataset.tier) as 1 | 2 | 3;
        this.controller.triggerHomeCoachSpell(tier);
      });
    });
  }

  private startConfiguredMatch(): void {
    this.controller.startMatch({
      homeTeamId: this.selectedHome,
      awayTeamId: this.selectedAway,
      difficulty: this.selectedDifficulty,
      rulesEnabled: this.rulesEnabled,
      periodDurationSec: 120,
    });
  }

  private renderTeamPreview(): void {
    const syncCol = (gridId: string, previewId: string, chosenId: TeamId) => {
      document.querySelectorAll<HTMLButtonElement>(`#${gridId} .team-chip`).forEach((b) => {
        b.classList.toggle('active', b.dataset.team === chosenId);
      });
      const t = TEAMS[chosenId];
      const preview = document.getElementById(previewId)!;
      preview.innerHTML = `
        <div class="tp-name" style="color:${t.accentColor}">${t.name}</div>
        <div class="tp-tag">${t.tagline}</div>
        <div class="tp-coach"><b>Coach:</b> ${t.coach.name} (${t.coach.title})</div>
        <div class="tp-roster">
          ${t.roster.map((c) => `<span><b>${c.role}</b> ${c.name.split(' ')[0]} · <i>${c.skill.name}</i></span>`).join('')}
        </div>
      `;
    };
    syncCol('home-team-grid', 'home-team-preview', this.selectedHome);
    syncCol('away-team-grid', 'away-team-preview', this.selectedAway);
  }

  public sync(snap: MatchHUDSnapshot): void {
    const isMenu = snap.phase === 'menu';
    const isShowcase = snap.phase === 'showcase';
    const isLineup = snap.phase === 'lineup';
    const inMatch = !isMenu && !isShowcase && !isLineup;

    this.menuEl.classList.toggle('hidden', !isMenu);
    this.showcaseBarEl.classList.toggle('hidden', !isShowcase);
    this.lineupBarEl.classList.toggle('hidden', !isLineup);
    this.hudEl.classList.toggle('hidden', !inMatch);
    document.body.classList.toggle('in-match-mouse', inMatch && snap.mouseMode !== 'off');

    // Hide scenic camera bar during live match & lineup inspector so bottom HUD stays super clean
    const camBar = document.querySelector('.camera-bar');
    const titleBadge = document.querySelector('.title-badge');
    camBar?.classList.toggle('hidden-in-match', inMatch || isMenu || isLineup);
    titleBadge?.classList.toggle('hidden-in-match', inMatch || isMenu || isLineup);

    if (!inMatch) return;

    // Scorebug
    this.sbHomeName.textContent = snap.homeTeam.shortName;
    this.sbAwayName.textContent = snap.awayTeam.shortName;
    this.sbHomeScore.textContent = String(snap.homeScore);
    this.sbAwayScore.textContent = String(snap.awayScore);
    this.sbHomeSwatch.style.background = snap.homeTeam.primaryColor;
    this.sbAwaySwatch.style.background = snap.awayTeam.primaryColor;

    const mins = Math.floor(Math.max(0, snap.clockSec) / 60);
    const secs = Math.floor(Math.max(0, snap.clockSec) % 60);
    this.sbClock.textContent = `${String(mins).padStart(2, '0')}:${String(secs).padStart(2, '0')}`;
    const pNames = ['1ST', '2ND', '3RD', 'OT'];
    this.sbPeriod.textContent = pNames[Math.min(snap.period - 1, 3)] ?? 'FINAL';
    this.sbRefStatus.textContent = `Ref: ${snap.refStatusText}`;

    const activePen = Math.max(snap.homePenaltySec, snap.awayPenaltySec);
    if (activePen > 0.1) {
      const ppSide = snap.awayPenaltySec > snap.homePenaltySec ? snap.homeTeam.shortName : snap.awayTeam.shortName;
      this.sbPowerPlay.textContent = `PP ${ppSide} ${Math.ceil(activePen)}s`;
      this.sbPowerPlay.classList.remove('hidden');
    } else {
      this.sbPowerPlay.classList.add('hidden');
    }

    this.btnMouseToggle.textContent =
      snap.mouseMode === 'steer'
        ? 'Mouse: Steer'
        : snap.mouseMode === 'aim'
          ? 'Mouse: Aim'
          : 'Mouse: Off';
    this.btnCamToggle.textContent = snap.cameraMode === 'action' ? 'Cam: End' : 'Cam: Side';
    this.btnMute.textContent = snap.muted ? '🔇' : '🔊';

    // Banner
    this.bannerEl.classList.toggle('hidden', !snap.bannerVisible);
    if (snap.bannerVisible) {
      this.bannerTitleEl.textContent = snap.bannerTitle;
      this.bannerTitleEl.style.color = snap.bannerColor;
      this.bannerSubEl.textContent = snap.bannerSub;
      this.finishActionsEl.classList.toggle('hidden', snap.phase !== 'finished');
    }

    // Active Skater Card
    const pl = snap.controlledSkater;
    if (pl) {
      this.plNum.textContent = `#${pl.number}`;
      this.plName.textContent = pl.name;
      this.plRole.textContent = `${pl.role} · ${pl.archetype}`;
      this.plStaminaFill.style.width = `${Math.round(pl.stamina * 100)}%`;
      this.plSkillName.textContent = pl.skillName;
      if (pl.skillActive) {
        this.plSkillStatus.textContent = 'ACTIVE!';
        this.plSkillBadge.classList.add('ready');
      } else if (pl.skillCooldown <= 0.05) {
        this.plSkillStatus.textContent = 'READY';
        this.plSkillBadge.classList.add('ready');
      } else {
        this.plSkillStatus.textContent = `${pl.skillCooldown.toFixed(1)}s`;
        this.plSkillBadge.classList.remove('ready');
      }
      this.plSkillBadge.style.borderColor = pl.skillCooldown <= 0.05 || pl.skillActive ? pl.skillColor : 'rgba(164,212,255,0.18)';
    }

    // Coach Meter & 3 Spells
    const coach = snap.homeTeam.coach;
    this.coachNameEl.textContent = `${coach.name}`;
    this.coachMeterFill.style.width = `${Math.round(snap.homeCoachMeter)}%`;
    this.coachMeterPct.textContent = `${Math.floor(snap.homeCoachMeter)}%`;

    coach.spells.forEach((sp, idx) => {
      const btn = this.spellBtns[idx];
      if (!btn) return;
      const ready = snap.homeCoachMeter >= sp.cost;
      btn.classList.toggle('ready', ready);
      btn.title = `${sp.name} (${sp.cost}%): ${sp.shortDesc}`;
      btn.innerHTML = `<span class="keycap">${sp.tier}</span><span class="sp-label">${sp.name}</span><span class="sp-cost">${sp.cost}%</span>`;
      btn.style.borderColor = ready ? sp.color : 'rgba(164,212,255,0.15)';
    });
  }
}
