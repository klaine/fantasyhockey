import { TUTORIAL_LESSONS } from '../game/Tutorial';
import QRCode from 'qrcode';
import {
  CLASSIC_ICE_MODIFIER,
  TEAM_MODIFIERS,
  getArenaModifierSpec,
  type ArenaModifierId,
} from '../config/modifiers';
import { TEAMS, TEAM_ORDER, type TeamId } from '../config/teams';
import { ARENA_THEMES } from '../world/ArenaThemes';
import type { HostBridgeStatus, PhoneHostBridge } from '../controller/PhoneHostBridge';
import { buildControllerUrl } from '../controller/protocol';
import type { DifficultyLevel, GameController, MatchHUDSnapshot } from '../game/GameController';
import type { ReplayExportHooks } from '../game/ReplayExporter';
import type { ReplayCameraMode, ReplaySpeed } from '../game/ReplayManager';
import type { LineupFocusId, LineupPoseId } from '../visuals/LineupGallery';
import { TouchControls } from './TouchControls';

const TUTORIAL_KEY = 'kc_tutorial';

/** Lessons finished so far, or null for someone who has never tried the tutorial. */
function loadTutorialProgress(): number | null {
  try {
    const stored = window.localStorage.getItem(TUTORIAL_KEY);
    return stored === null ? null : Number(stored) || 0;
  } catch {
    return null;
  }
}

function saveTutorialProgress(done: number): void {
  try {
    window.localStorage.setItem(TUTORIAL_KEY, String(Math.max(done, loadTutorialProgress() ?? 0)));
  } catch {
    // Private browsing: progress lasts for this visit only
  }
}

/** What each control is called on the device in use. */
const CONTROL_NAMES: Record<'keys' | 'touch' | 'phone', Record<string, string[]>> = {
  keys: {
    steer: ['Mouse', 'WASD'],
    sprint: ['Shift'],
    shoot: ['Space', 'Left-click'],
    pass: ['K', 'Right-click'],
    deke: ['L', 'Middle-click'],
    skill: ['Q'],
    spell: ['1', '2', '3'],
  },
  touch: {
    steer: ['the left stick'],
    sprint: ['SPR'],
    shoot: ['the red button'],
    pass: ['the green button'],
    deke: ['TRK'],
    skill: ['SKL'],
    spell: ['1', '2', '3'],
  },
  phone: {
    steer: ['the stick'],
    sprint: ['Sprint'],
    shoot: ['Shoot'],
    pass: ['Pass'],
    deke: ['Trick'],
    skill: ['Skill'],
    spell: ['1', '2', '3'],
  },
};

export class MatchHUD {
  private readonly controller: GameController;
  private readonly phoneBridge: PhoneHostBridge;
  private readonly replayExportHooks: ReplayExportHooks | null;
  private readonly root: HTMLElement;

  // Menu state
  private selectedHome: TeamId = 'santa';
  private selectedAway: TeamId = 'trolls';
  private selectedHomeModifier: ArenaModifierId = 'none';
  private selectedAwayModifier: ArenaModifierId = 'none';
  private awayModifierManual = false;
  private selectedDifficulty: DifficultyLevel = 'pro';
  private rulesEnabled = true;
  private offsidesEnabled = true;
  private icingEnabled = true;
  private autoSprintEnabled = (() => {
    try {
      const stored = window.localStorage.getItem('kc_auto_sprint');
      return stored === null ? true : stored === '1';
    } catch {
      return true;
    }
  })();
  private selectedPeriodSec = 120;
  private lastModalOpener: HTMLElement | null = null;

  // Cached DOM references
  private menuEl!: HTMLElement;
  private resumeBarEl!: HTMLElement;
  private resumeMetaEl!: HTMLElement;
  private btnResumeMatch!: HTMLButtonElement;
  private btnResumeReplay30!: HTMLButtonElement;
  private btnResumeReplayGoal!: HTMLButtonElement;
  private btnPlayMatch!: HTMLButtonElement;
  private hudEl!: HTMLElement;
  private replayHudEl!: HTMLElement;
  private autoReplayShown = false;
  private showcaseBarEl!: HTMLElement;
  private lineupBarEl!: HTMLElement;
  private bannerEl!: HTMLElement;
  private bannerTitleEl!: HTMLElement;
  private bannerSubEl!: HTMLElement;
  private goalReplayActionsEl!: HTMLElement;
  private finishActionsEl!: HTMLElement;
  private btnFinishReplay!: HTMLButtonElement;
  private lastResumeSig = '';

  // Replay overlay refs
  private rpTitleEl!: HTMLElement;
  private rpSubEl!: HTMLElement;
  private rpScoreEl!: HTMLElement;
  private rpClipsEl!: HTMLElement;
  private rpTimeCurEl!: HTMLElement;
  private rpTimeDurEl!: HTMLElement;
  private rpScrubberWrapEl!: HTMLElement;
  private rpScrubberEl!: HTMLInputElement;
  private rpTrimDimLeftEl!: HTMLElement;
  private rpTrimDimRightEl!: HTMLElement;
  private rpTrimWindowEl!: HTMLElement;
  private rpTrimInEl!: HTMLElement;
  private rpTrimOutEl!: HTMLElement;
  private rpTrimSummaryEl!: HTMLElement;
  private rpExportBtn!: HTMLButtonElement;
  private rpExportProgressEl!: HTMLElement;
  private rpExportFillEl!: HTMLElement;
  private rpExportStatusEl!: HTMLElement;
  private rpExportCancelBtn!: HTMLButtonElement;
  private rpGoalMarkerEl!: HTMLElement;
  private rpPlayBtn!: HTMLButtonElement;
  private rpFreeOrbitHintEl!: HTMLElement;
  private rpCamBtns: HTMLButtonElement[] = [];
  private rpSpeedBtns: HTMLButtonElement[] = [];
  private isScrubbingReplay = false;
  private draggingTrimHandle: 'in' | 'out' | null = null;
  private replayExportAbort: AbortController | null = null;
  private lastReplayClipsSig = '';
  private lastReplayMetaSig = '';
  private lastReplayTimeSig = '';
  private lastReplayTrimSig = '';
  private lastReplayControlsSig = '';
  private lastReplayDuration = 0;
  private lastReplayPlayhead = 0;
  private rpTrimRowEl!: HTMLElement;
  private btnRpTrimToggle!: HTMLButtonElement;
  private dossierModalEl!: HTMLElement;
  private dossierContentEl!: HTMLElement;
  private controlsModalEl!: HTMLElement;
  private h2hStatsEl!: HTMLElement;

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
  private sbOffside!: HTMLElement;
  private sbRefStatus!: HTMLElement;
  private btnOffsidesToggle!: HTMLButtonElement;
  private btnIcingToggle!: HTMLButtonElement;
  private goaliePullBtns!: HTMLButtonElement[];
  private btnReplayHud!: HTMLButtonElement;
  private btnCamToggle!: HTMLButtonElement;
  private btnMouseToggle!: HTMLButtonElement;
  private btnMute!: HTMLButtonElement;
  private btnPhoneMenu!: HTMLButtonElement;
  private btnPhoneHud!: HTMLButtonElement;
  private sbMetaEl!: HTMLElement;
  private btnTouchMore!: HTMLButtonElement;
  private touchMoreMenuEl!: HTMLElement;
  private btnTmCam!: HTMLButtonElement;
  private btnTmOffsides!: HTMLButtonElement;
  private btnTmIcing!: HTMLButtonElement;
  private btnTmAutoSprint!: HTMLButtonElement;
  private btnTmPhone!: HTMLButtonElement;

  // Phone pairing modal refs
  private phoneModalEl!: HTMLElement;
  private phoneQrCanvas!: HTMLCanvasElement;
  private phoneStatusDot!: HTMLElement;
  private phoneStatusText!: HTMLElement;
  private phoneRoomCodeEl!: HTMLElement;
  private phoneUrlInput!: HTMLInputElement;
  private phoneLocalhostTip!: HTMLElement;
  private phoneCopyBtn!: HTMLButtonElement;
  private phoneSwapBtn!: HTMLButtonElement;
  private phoneDisconnectBtn!: HTMLButtonElement;
  private phoneSlotHomeEl!: HTMLElement;
  private phoneSlotAwayEl!: HTMLElement;
  private awayPickerLabelEl!: HTMLElement;
  private p2CardEl!: HTMLElement;
  private p2Num!: HTMLElement;
  private p2Name!: HTMLElement;
  private p2Role!: HTMLElement;
  private p2StaminaFill!: HTMLElement;
  private p2SkillName!: HTMLElement;
  private p2SkillStatus!: HTMLElement;
  private p2SkillBadge!: HTMLElement;
  private p2CoachPct!: HTMLElement;
  private phoneBaseUrl: string;
  private lastRenderedQrUrl = '';
  private cameraBarEl: Element | null = null;
  private titleBadgeEl: Element | null = null;
  private lastTutorialSig = '';
  private tutorialIndex = 0;
  private lastHudSig = '';
  private lastCoachTeamId = '';
  private exportHideTimer: number | null = null;
  private phoneUrlTimer: number | null = null;
  private readonly touchControls: TouchControls;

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

  constructor(
    controller: GameController,
    phoneBridge: PhoneHostBridge,
    replayExportHooks: ReplayExportHooks | null = null
  ) {
    this.controller = controller;
    this.phoneBridge = phoneBridge;
    this.replayExportHooks = replayExportHooks;
    this.root = document.getElementById('game-ui-root')!;
    this.phoneBaseUrl = `${window.location.origin}${window.location.pathname}`;
    this.buildDOM();
    this.touchControls = new TouchControls(
      this.root,
      (state) => this.controller.setTouchInput(state),
      (active) => this.controller.setTouchMode(active)
    );
    this.touchControls.setAutoSprint(this.autoSprintEnabled);
    this.syncAutoSprintUI();
    this.controller.setTouchMode(this.touchControls.isActive());
    this.renderTeamPreview();
    this.phoneBridge.onStatusChange((status) => this.syncPhoneStatus(status));
  }

  private buildDOM(): void {
    this.root.innerHTML = `
      <!-- TEAM SELECT / MAIN MENU OVERLAY -->
      <div class="menu-overlay" id="menu-overlay">
        <div class="menu-card">
          <div class="menu-header">
            <span class="menu-eyebrow">LAPLAND FANTASY HOCKEY</span>
            <h1 class="menu-title">Korvatunturi Clash</h1>
          </div>

          <div class="resume-bar hidden" id="resume-bar">
            <div class="resume-bar-info">
              <span class="resume-pill">PAUSED</span>
              <span class="resume-meta" id="resume-meta">SANTA 0 – 0 TROLLS · 1ST 02:00</span>
              <span class="resume-hint">
                <span class="hint-desktop">Esc to resume</span>
                <span class="hint-touch">Tap Resume to continue</span>
              </span>
            </div>
            <div class="resume-bar-actions">
              <button class="btn-secondary btn-sm hidden" id="btn-resume-replay-goal">🎬 Last Goal</button>
              <button class="btn-secondary btn-sm hidden" id="btn-resume-replay-30">🎬 Replay 30s</button>
              <button class="btn-primary btn-resume" id="btn-resume-match">▶ RESUME</button>
            </div>
          </div>

          <div class="matchup-stage">
            <section class="team-card" id="home-picker-col">
              <div class="team-card-top">
                <span class="picker-side-badge home">HOME · P1</span>
                <div class="team-grid" id="home-team-grid"></div>
              </div>
              <div class="team-card-body" id="home-team-summary"></div>
              <div class="mod-picker" id="home-mod-picker">
                <div class="mod-picker-head">
                  <span class="mod-picker-label" id="home-arena-label">HOME · Korvatunturi Square</span>
                  <span class="mod-picker-active" id="home-mod-active-name">Classic Ice</span>
                </div>
                <div class="mod-chip-row" id="home-mod-grid"></div>
                <div class="mod-picker-desc" id="home-mod-desc"></div>
              </div>
              <button type="button" class="team-dossier-btn" data-dossier="home">
                Roster &amp; Spells <span aria-hidden="true">↗</span>
              </button>
            </section>

            <div class="matchup-center">
              <span class="matchup-vs">VS</span>
              <div class="h2h-stats" id="h2h-stats"></div>
            </div>

            <section class="team-card" id="away-picker-col">
              <div class="team-card-top">
                <span class="picker-side-badge away" id="away-picker-label">AWAY · AI</span>
                <div class="team-grid" id="away-team-grid"></div>
              </div>
              <div class="team-card-body" id="away-team-summary"></div>
              <div class="mod-picker" id="away-mod-picker">
                <div class="mod-picker-head">
                  <span class="mod-picker-label">ARENA MODIFIER · EAST HALF</span>
                  <span class="mod-picker-active" id="away-mod-active-name">Classic Ice</span>
                </div>
                <div class="mod-chip-row" id="away-mod-grid"></div>
                <div class="mod-picker-desc" id="away-mod-desc"></div>
              </div>
              <button type="button" class="team-dossier-btn" data-dossier="away">
                Roster &amp; Spells <span aria-hidden="true">↗</span>
              </button>
            </section>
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
              <span>Rules</span>
              <div class="opt-pills" id="rules-pills">
                <button data-rules="league" class="active" title="Lapland League rules (ref calls penalties)">League</button>
                <button data-rules="chaos" title="No-Ref Chaos (no penalties)">No-Ref</button>
              </div>
            </div>
            <div class="opt-group">
              <span>Offsides</span>
              <div class="opt-pills" id="offsides-pills">
                <button data-offsides="on" class="active">On</button>
                <button data-offsides="off">Off</button>
              </div>
            </div>
            <div class="opt-group">
              <span>Icing</span>
              <div class="opt-pills" id="icing-pills">
                <button data-icing="on" class="active">On</button>
                <button data-icing="off">Off</button>
              </div>
            </div>
            <div class="opt-group">
              <span>Goal Replays</span>
              <div class="opt-pills" id="autoreplay-pills">
                <button data-autoreplay="on" class="active" title="Show each goal again before the next faceoff">On</button>
                <button data-autoreplay="off">Off</button>
              </div>
            </div>
            <div class="opt-group opt-touch-only">
              <span>Auto-Sprint</span>
              <div class="opt-pills" id="autosprint-pills">
                <button data-autosprint="on" class="active">On</button>
                <button data-autosprint="off">Off</button>
              </div>
            </div>
            <div class="opt-group">
              <span>Period</span>
              <div class="opt-pills" id="period-pills">
                <button data-period="60">1 min</button>
                <button data-period="120" class="active">2 min</button>
                <button data-period="180">3 min</button>
              </div>
            </div>
          </div>

          <div class="menu-actions">
            <button class="btn-primary btn-drop-puck" id="btn-play-match">DROP THE PUCK</button>
            <div class="menu-secondary-row">
              <button class="btn-ghost btn-tutorial" id="btn-tutorial">Tutorial</button>
              <button class="btn-ghost btn-phone" id="btn-phone-menu">📱 Phone Controllers</button>
              <button class="btn-ghost" id="btn-inspect-lineup">Inspect Models</button>
              <button class="btn-ghost" id="btn-explore-village">Explore Village</button>
              <button class="btn-ghost menu-controls-btn" id="btn-controls-help">Controls</button>
            </div>
          </div>
        </div>
      </div>

      <!-- TEAM ROSTER & SPELLS DOSSIER MODAL -->
      <div class="sub-modal hidden" id="dossier-modal" role="dialog" aria-modal="true" aria-label="Team Roster and Spells">
        <div class="sub-modal-card dossier-modal-card">
          <button type="button" class="phone-modal-close" id="btn-dossier-close" aria-label="Close">✕</button>
          <div id="dossier-modal-content"></div>
        </div>
      </div>

      <!-- CONTROLS HELP MODAL -->
      <div class="sub-modal hidden" id="controls-modal" role="dialog" aria-modal="true" aria-label="Game Controls">
        <div class="sub-modal-card controls-modal-card">
          <button type="button" class="phone-modal-close" id="btn-controls-close" aria-label="Close">✕</button>
          <span class="menu-eyebrow">DESKTOP CONTROLS</span>
          <h2 class="sub-modal-title">How to Play</h2>
          <div class="controls-grid">
            <div><b>Mouse / WASD</b><span>Steer &amp; Aim</span></div>
            <div><b>Shift</b><span>Sprint</span></div>
            <div><b>Left-Click / Space</b><span>Wrist (tap) · Slap (hold) · Check</span></div>
            <div><b>Right-Click / K</b><span>Pass (tap) · Saucer (hold) · Poke/Trip</span></div>
            <div><b>Middle-Click / L</b><span>Deke</span></div>
            <div><b>Q</b><span>Character Skill</span></div>
            <div><b>1 · 2 · 3</b><span>Coach Spells</span></div>
            <div><b>Wheel / Tab</b><span>Switch Skater</span></div>
            <div><b>R</b><span>Instant Replay</span></div>
            <div><b>Esc</b><span>Pause / Menu</span></div>
          </div>
          <h3 class="trick-guide-title">Trick shots: deke, then tap Shoot</h3>
          <p class="trick-guide-note">The way you steer during the deke picks the shot. Bigger tricks fool the goalie more, but you can lose the puck, above all with a defender close. The same trick twice in a row works less well.</p>
          <div class="controls-grid trick-guide">
            <div><b>Sideways</b><span>Toe-Drag Snipe · safest</span></div>
            <div><b>No steering</b><span>Spin-O-Rama · hides the puck</span></div>
            <div><b>Pull back</b><span>Between the Legs · quick and high</span></div>
            <div><b>Straight ahead</b><span>Michigan · close in, riskiest</span></div>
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
        <div class="lineup-hint">
          <span class="hint-desktop">Drag to orbit 360° · Scroll to zoom right into faces · Right-drag to pan along the line</span>
          <span class="hint-touch">Drag to orbit 360° · Pinch to zoom in · Two-finger drag to pan</span>
        </div>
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
          <div class="sb-meta" id="sb-meta">
            <span class="sb-ref" id="sb-ref-status">Ref: Watching</span>
            <span class="sb-pp hidden" id="sb-pp">PP 0:15</span>
            <span class="sb-offside hidden" id="sb-offside">DELAYED OFFSIDE</span>
          </div>
          <div class="sb-tools">
            <button class="hud-icon-btn btn-replay-hud" id="btn-replay-hud" title="Instant Replay (Past 30s & Goals) [R]" aria-label="Instant Replay">🎬 <span class="sb-btn-label">Replay</span></button>
            <button class="hud-icon-btn btn-phone-hud" id="btn-phone-hud" title="Connect Phone Controller (QR Code)">📱 Phone</button>
            <button class="hud-icon-btn" id="btn-offsides-toggle" title="Toggle Offsides Rule (On / Off)">Offsides: On</button>
            <button class="hud-icon-btn" id="btn-icing-toggle" title="Toggle Icing Rule (On / Off)">Icing: On</button>
            <button class="hud-icon-btn hidden" id="btn-goalie-pull" title="Swap the goalie for a sixth skater [G]">Pull Goalie</button>
            <button class="hud-icon-btn" id="btn-mouse-toggle" title="Cycle Mouse Control: Steer+Aim / Aim Only / Keyboard Only">Mouse: Steer</button>
            <button class="hud-icon-btn" id="btn-cam-toggle" title="Toggle Broadcast / End Camera">Cam: Side</button>
            <button class="hud-icon-btn" id="btn-mute-toggle" title="Toggle Sound">🔊</button>
            <button class="hud-icon-btn" id="btn-menu-open" title="Menu">Menu</button>
            <button class="hud-icon-btn btn-touch-more" id="btn-touch-more" title="Match Options" aria-expanded="false" aria-controls="touch-more-menu" aria-label="Match Options">⋯</button>
          </div>
        </div>

        <!-- Compact Touch Overflow Menu -->
        <div class="touch-more-menu hidden" id="touch-more-menu" role="menu">
          <button type="button" class="tm-item" id="tm-cam" role="menuitem">Cam: Side</button>
          <button type="button" class="tm-item" id="tm-offsides" role="menuitem">Offsides: On</button>
          <button type="button" class="tm-item" id="tm-icing" role="menuitem">Icing: On</button>
          <button type="button" class="tm-item hidden" id="tm-goalie-pull" role="menuitem">Pull Goalie</button>
          <button type="button" class="tm-item" id="tm-autosprint" role="menuitem">Auto-Sprint: On</button>
          <button type="button" class="tm-item" id="tm-phone" role="menuitem">📱 Phone (1P/2P)</button>
          <button type="button" class="tm-item tm-item-primary" id="tm-menu" role="menuitem">⏸ Pause / Menu</button>
        </div>

        <!-- Center Event Banner -->
        <div class="event-banner hidden" id="event-banner" role="status" aria-live="polite">
          <div class="banner-title" id="banner-title">GOAL!</div>
          <div class="banner-sub" id="banner-sub">Scored by #10</div>
          <div class="goal-replay-actions hidden" id="goal-replay-actions">
            <button class="btn-secondary btn-sm btn-goal-replay" id="btn-goal-replay">🎬 Watch Goal Replay [R]</button>
          </div>
          <div class="finish-boxscore hidden" id="finish-boxscore"></div>
          <div class="finish-actions hidden" id="finish-actions">
            <button class="btn-primary btn-sm" id="btn-rematch">Play Rematch</button>
            <button class="btn-secondary btn-sm" id="btn-finish-replay">🎬 Replay Highlights</button>
            <button class="btn-secondary btn-sm" id="btn-finish-menu">Change Teams</button>
          </div>
        </div>

        <!-- Top Right (2P Mode Only): Player 2 Away Active Skater & Coach Meter -->
        <div class="skater-card p2-skater-card hidden" id="p2-skater-card">
          <div class="p2-card-tag">
            <span>P2 · AWAY (PHONE)</span>
            <span class="p2-coach-tag">Coach <b id="p2-coach-pct">35%</b></span>
          </div>
          <div class="skater-head">
            <span class="skater-num p2-num" id="p2-num">#99</span>
            <div>
              <div class="skater-name" id="p2-name">Player 2</div>
              <div class="skater-role" id="p2-role">C · Away</div>
            </div>
          </div>
          <div class="stamina-bar">
            <div class="stamina-fill p2-stamina" id="p2-stamina-fill"></div>
          </div>
          <div class="skill-row" id="p2-skill-badge">
            <span class="keycap p2-keycap">P2</span>
            <span class="skill-name" id="p2-skill-name">Skill</span>
            <span class="skill-status" id="p2-skill-status">READY</span>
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

        <div class="tutorial-card hidden" id="tutorial-card" role="region" aria-label="Tutorial">
          <div class="tut-head">
            <span class="tut-step" id="tut-step"></span>
            <b class="tut-title" id="tut-title"></b>
            <span class="tut-pips" id="tut-pips"></span>
          </div>
          <p class="tut-how" id="tut-how" aria-live="polite"></p>
          <p class="tut-hint" id="tut-hint" aria-live="polite"></p>
          <div class="tut-actions">
            <button type="button" class="btn-ghost" id="tut-back">Back</button>
            <button type="button" class="btn-ghost" id="tut-skip">Skip</button>
            <button type="button" class="btn-primary btn-sm hidden" id="tut-play">PLAY A MATCH</button>
            <button type="button" class="btn-ghost" id="tut-exit">Exit</button>
          </div>
        </div>

        <div class="trick-chip hidden" id="trick-chip"><b>SHOOT</b><span id="trick-chip-name"></span></div>

        <!-- Bottom Center: Compact Key Legend -->
        <div class="hud-keys-strip">
          <span><b>Mouse/WASD</b> Steer</span>
          <span><b>Shift</b> Sprint</span>
          <span><b>LMB/Space</b> Shot/Check</span>
          <span><b>RMB/K</b> Pass/Poke</span>
          <span><b>MMB/L</b> Deke, then Shot = Trick</span>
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
            <span class="coach-tier-tick" style="left:35%" aria-hidden="true"></span>
            <span class="coach-tier-tick" style="left:65%" aria-hidden="true"></span>
            <span class="coach-tier-tick" style="left:100%" aria-hidden="true"></span>
          </div>
          <div class="coach-spells" id="coach-spells">
            <button class="spell-btn" data-tier="1"></button>
            <button class="spell-btn" data-tier="2"></button>
            <button class="spell-btn" data-tier="3"></button>
          </div>
        </div>
      </div>

      <div class="replay-wipe" id="replay-wipe" aria-hidden="true"></div>

      <!-- INSTANT REPLAY BROADCAST OVERLAY -->
      <div class="replay-hud hidden" id="replay-hud">
        <div class="replay-topbar">
          <div class="replay-badge-card">
            <div class="replay-live-pill"><span class="replay-rec-dot"></span>INSTANT REPLAY</div>
            <div class="replay-clip-meta">
              <div class="replay-clip-title" id="rp-title">LAST 30 SECONDS</div>
              <div class="replay-clip-sub" id="rp-sub">Rolling Match Highlight</div>
            </div>
            <div class="replay-score-pill" id="rp-score">SANTA 0 – 0 TROLLS · 1ST 02:00</div>
          </div>

          <div class="replay-clips-bar" id="rp-clips-list"></div>
        </div>

        <div class="replay-auto-bar">
          <button id="btn-auto-angles">All Angles<span class="rp-key">C</span></button>
          <button id="btn-auto-skip">Skip<span class="rp-key">Space</span></button>
        </div>

        <div class="replay-dock">
          <div class="replay-cam-row">
            <span class="replay-row-label">CAMERA</span>
            <div class="replay-pills" id="rp-cam-pills">
              <button data-rcam="broadcast" class="active"><span class="rp-key">1</span>Broadcast</button>
              <button data-rcam="puck_cam"><span class="rp-key">2</span>Puck Chase</button>
              <button data-rcam="goal_cam"><span class="rp-key">3</span>Goal Cam</button>
              <button data-rcam="overhead"><span class="rp-key">4</span>Overhead</button>
              <button data-rcam="corner_cam"><span class="rp-key">5</span>Corner</button>
              <button data-rcam="free_orbit"><span class="rp-key">6</span>Free Orbit</button>
            </div>
            <span class="replay-orbit-hint hidden" id="rp-orbit-hint">
              <span class="hint-desktop">Drag to orbit 360° · Scroll to zoom · Right-drag to pan</span>
              <span class="hint-touch">Drag to orbit 360° · Pinch to zoom · Two-finger drag to pan</span>
            </span>
          </div>

          <div class="replay-timeline-row">
            <span class="replay-time" id="rp-time-cur">00:00.0</span>
            <div class="replay-scrubber-wrap" id="rp-scrubber-wrap">
              <div class="rp-trim-dim left" id="rp-trim-dim-left"></div>
              <div class="rp-trim-dim right" id="rp-trim-dim-right"></div>
              <div class="rp-trim-window" id="rp-trim-window"></div>
              <input type="range" id="rp-scrubber" class="replay-scrubber" min="0" max="1000" step="1" value="0" />
              <div class="replay-goal-marker hidden" id="rp-goal-marker" title="Goal Moment"></div>
              <div class="rp-trim-handle in" id="rp-trim-in" title="Drag Trim In marker (or press [)"><span>[</span></div>
              <div class="rp-trim-handle out" id="rp-trim-out" title="Drag Trim Out marker (or press ])"><span>]</span></div>
            </div>
            <span class="replay-time" id="rp-time-dur">00:30.0</span>
          </div>

          <div class="replay-trim-row" id="rp-trim-row">
            <div class="replay-trim-tools">
              <span class="replay-row-label">TRIM</span>
              <button class="rp-mini-btn" id="btn-rp-set-in" title="Set Trim In at current playhead ([)">Set In [</button>
              <button class="rp-mini-btn" id="btn-rp-set-out" title="Set Trim Out at current playhead (])">Set Out ]</button>
              <button class="rp-mini-btn" id="btn-rp-trim-reset" title="Reset trim markers to full clip">Reset</button>
              <span class="replay-trim-summary" id="rp-trim-summary">00:00.0 – 00:30.0 (30.0s)</span>
            </div>

            <div class="replay-export-tools">
              <div class="rp-export-progress hidden" id="rp-export-progress">
                <div class="rp-export-bar"><div class="rp-export-fill" id="rp-export-fill"></div></div>
                <span class="rp-export-status" id="rp-export-status">Encoding 720p MP4…</span>
                <button class="rp-mini-btn rp-cancel-btn" id="btn-rp-cancel-export">Cancel</button>
              </div>
              <button class="rp-btn rp-btn-export" id="btn-rp-export" title="Render & download trimmed clip as 1280×720 4 Mbps 30p MP4">
                💾 Save 720p MP4
              </button>
            </div>
          </div>

          <div class="replay-transport-row">
            <div class="replay-transport-group">
              <button class="rp-btn" id="btn-rp-back5" title="Back 5 seconds (Left Arrow = -2s)">⏮ -5s</button>
              <button class="rp-btn rp-btn-play" id="btn-rp-play" title="Play / Pause [Space]">⏸ Pause</button>
              <button class="rp-btn" id="btn-rp-fwd5" title="Forward 5 seconds (Right Arrow = +2s)">+5s ⏭</button>
            </div>

            <div class="replay-speed-group">
              <span class="replay-row-label">SPEED</span>
              <div class="replay-pills" id="rp-speed-pills">
                <button data-rspeed="0.25">0.25×</button>
                <button data-rspeed="0.5" class="active">0.5×</button>
                <button data-rspeed="1">1×</button>
                <button data-rspeed="2">2×</button>
              </div>
            </div>

            <button class="rp-btn rp-trim-toggle" id="btn-rp-trim-toggle" type="button" aria-expanded="false">✂ Trim / Save ▾</button>

            <button class="btn-primary btn-sm" id="btn-rp-exit" title="Exit Replay [Esc / R]">✕ Exit Replay</button>
          </div>
        </div>
      </div>

      <!-- PHONE CONTROLLER QR PAIRING MODAL -->
      <div class="phone-modal hidden" id="phone-modal" role="dialog" aria-modal="true" aria-labelledby="phone-modal-title">
        <div class="phone-modal-card">
          <button class="phone-modal-close" id="btn-phone-close" title="Close">✕</button>
          <div class="phone-modal-header">
            <span class="menu-eyebrow">SERVERLESS WEBRTC · 1P &amp; 2P COUCH PLAY</span>
            <h2 class="phone-modal-title" id="phone-modal-title">Phone Controllers</h2>
            <p class="phone-modal-sub">Scan with 1 phone for solo play (or PC vs Phone), or scan with 2 phones for 2P Couch Hockey!</p>
          </div>

          <div class="phone-status-pill">
            <span class="phone-status-dot" id="phone-status-dot"></span>
            <span id="phone-status-text">Ready to pair</span>
          </div>

          <div class="phone-slots-grid">
            <div class="phone-slot-box home" id="phone-slot-home">
              <span class="phone-slot-tag">P1 · HOME</span>
              <span class="phone-slot-state">Keyboard / Mouse</span>
            </div>
            <div class="phone-slot-box away" id="phone-slot-away">
              <span class="phone-slot-tag">P2 · AWAY</span>
              <span class="phone-slot-state">AI Opponent</span>
            </div>
          </div>

          <div class="phone-qr-stage">
            <div class="phone-qr-frame">
              <canvas id="phone-qr-canvas" width="212" height="212"></canvas>
            </div>
            <div class="phone-qr-details">
              <div class="phone-code-label">ROOM CODE</div>
              <div class="phone-code-value" id="phone-room-code">-----</div>
              <div class="phone-modal-actions">
                <button class="btn-secondary btn-sm" id="btn-phone-copy">Copy Link</button>
                <button class="btn-secondary btn-sm hidden" id="btn-phone-swap">⇄ Move to Away</button>
                <button class="btn-secondary btn-sm" id="btn-phone-regen">New Code</button>
                <button class="btn-secondary btn-sm btn-danger hidden" id="btn-phone-disconnect">Disconnect</button>
              </div>
              <p class="phone-controls-note">
                1st phone joins <b>Home</b>, 2nd joins <b>Away</b>. Tap the <b>HOME / AWAY</b> pill on any phone (or click Swap) to switch sides anytime!
              </p>
            </div>
          </div>

          <div class="phone-localhost-tip hidden" id="phone-localhost-tip">
            <div class="phone-tip-title">Testing locally?</div>
            <p>
              <code>localhost</code> cannot be opened from your phone, and mobile WebRTC requires <b>HTTPS</b>.
              Deploy to GitHub Pages (works out of the box), or enter an HTTPS dev URL below to update the QR code:
            </p>
            <input
              type="url"
              id="phone-url-input"
              class="phone-url-input"
              placeholder="https://your-site.github.io/fantasyhockey/"
              spellcheck="false"
            />
          </div>
        </div>
      </div>
    `;

    // Query cached DOM nodes
    this.menuEl = document.getElementById('menu-overlay')!;
    this.resumeBarEl = document.getElementById('resume-bar')!;
    this.resumeMetaEl = document.getElementById('resume-meta')!;
    this.btnResumeMatch = document.getElementById('btn-resume-match') as HTMLButtonElement;
    this.btnResumeReplay30 = document.getElementById('btn-resume-replay-30') as HTMLButtonElement;
    this.btnResumeReplayGoal = document.getElementById('btn-resume-replay-goal') as HTMLButtonElement;
    this.btnPlayMatch = document.getElementById('btn-play-match') as HTMLButtonElement;
    this.hudEl = document.getElementById('match-hud')!;
    this.replayHudEl = document.getElementById('replay-hud')!;
    this.showcaseBarEl = document.getElementById('showcase-return')!;
    this.lineupBarEl = document.getElementById('lineup-bar')!;
    this.bannerEl = document.getElementById('event-banner')!;
    this.bannerTitleEl = document.getElementById('banner-title')!;
    this.bannerSubEl = document.getElementById('banner-sub')!;
    this.goalReplayActionsEl = document.getElementById('goal-replay-actions')!;
    this.finishActionsEl = document.getElementById('finish-actions')!;
    this.btnFinishReplay = document.getElementById('btn-finish-replay') as HTMLButtonElement;

    this.rpTitleEl = document.getElementById('rp-title')!;
    this.rpSubEl = document.getElementById('rp-sub')!;
    this.rpScoreEl = document.getElementById('rp-score')!;
    this.rpClipsEl = document.getElementById('rp-clips-list')!;
    this.rpTimeCurEl = document.getElementById('rp-time-cur')!;
    this.rpTimeDurEl = document.getElementById('rp-time-dur')!;
    this.rpScrubberWrapEl = document.getElementById('rp-scrubber-wrap')!;
    this.rpScrubberEl = document.getElementById('rp-scrubber') as HTMLInputElement;
    this.rpTrimDimLeftEl = document.getElementById('rp-trim-dim-left')!;
    this.rpTrimDimRightEl = document.getElementById('rp-trim-dim-right')!;
    this.rpTrimWindowEl = document.getElementById('rp-trim-window')!;
    this.rpTrimInEl = document.getElementById('rp-trim-in')!;
    this.rpTrimOutEl = document.getElementById('rp-trim-out')!;
    this.rpTrimSummaryEl = document.getElementById('rp-trim-summary')!;
    this.rpExportBtn = document.getElementById('btn-rp-export') as HTMLButtonElement;
    this.rpExportProgressEl = document.getElementById('rp-export-progress')!;
    this.rpExportFillEl = document.getElementById('rp-export-fill')!;
    this.rpExportStatusEl = document.getElementById('rp-export-status')!;
    this.rpExportCancelBtn = document.getElementById('btn-rp-cancel-export') as HTMLButtonElement;
    this.rpGoalMarkerEl = document.getElementById('rp-goal-marker')!;
    this.rpPlayBtn = document.getElementById('btn-rp-play') as HTMLButtonElement;
    this.rpFreeOrbitHintEl = document.getElementById('rp-orbit-hint')!;
    this.rpCamBtns = Array.from(document.querySelectorAll<HTMLButtonElement>('#rp-cam-pills button'));
    this.rpSpeedBtns = Array.from(document.querySelectorAll<HTMLButtonElement>('#rp-speed-pills button'));
    this.rpTrimRowEl = document.getElementById('rp-trim-row')!;
    this.btnRpTrimToggle = document.getElementById('btn-rp-trim-toggle') as HTMLButtonElement;
    this.dossierModalEl = document.getElementById('dossier-modal')!;
    this.dossierContentEl = document.getElementById('dossier-modal-content')!;
    this.controlsModalEl = document.getElementById('controls-modal')!;
    this.h2hStatsEl = document.getElementById('h2h-stats')!;

    this.sbHomeName = document.getElementById('sb-home-name')!;
    this.sbAwayName = document.getElementById('sb-away-name')!;
    this.sbHomeScore = document.getElementById('sb-home-score')!;
    this.sbAwayScore = document.getElementById('sb-away-score')!;
    this.sbHomeSwatch = document.getElementById('sb-home-swatch')!;
    this.sbAwaySwatch = document.getElementById('sb-away-swatch')!;
    this.sbClock = document.getElementById('sb-clock')!;
    this.sbPeriod = document.getElementById('sb-period')!;
    this.sbPowerPlay = document.getElementById('sb-pp')!;
    this.sbOffside = document.getElementById('sb-offside')!;
    this.sbRefStatus = document.getElementById('sb-ref-status')!;
    this.btnOffsidesToggle = document.getElementById('btn-offsides-toggle') as HTMLButtonElement;
    this.btnIcingToggle = document.getElementById('btn-icing-toggle') as HTMLButtonElement;
    this.btnReplayHud = document.getElementById('btn-replay-hud') as HTMLButtonElement;
    this.btnCamToggle = document.getElementById('btn-cam-toggle') as HTMLButtonElement;
    this.btnMouseToggle = document.getElementById('btn-mouse-toggle') as HTMLButtonElement;
    this.btnMute = document.getElementById('btn-mute-toggle') as HTMLButtonElement;
    this.btnPhoneMenu = document.getElementById('btn-phone-menu') as HTMLButtonElement;
    this.btnPhoneHud = document.getElementById('btn-phone-hud') as HTMLButtonElement;
    this.sbMetaEl = document.getElementById('sb-meta')!;
    this.btnTouchMore = document.getElementById('btn-touch-more') as HTMLButtonElement;
    this.touchMoreMenuEl = document.getElementById('touch-more-menu')!;
    this.btnTmCam = document.getElementById('tm-cam') as HTMLButtonElement;
    this.btnTmOffsides = document.getElementById('tm-offsides') as HTMLButtonElement;
    this.btnTmIcing = document.getElementById('tm-icing') as HTMLButtonElement;
    this.btnTmAutoSprint = document.getElementById('tm-autosprint') as HTMLButtonElement;
    this.btnTmPhone = document.getElementById('tm-phone') as HTMLButtonElement;

    this.phoneModalEl = document.getElementById('phone-modal')!;
    this.phoneQrCanvas = document.getElementById('phone-qr-canvas') as HTMLCanvasElement;
    this.phoneStatusDot = document.getElementById('phone-status-dot')!;
    this.phoneStatusText = document.getElementById('phone-status-text')!;
    this.phoneRoomCodeEl = document.getElementById('phone-room-code')!;
    this.phoneUrlInput = document.getElementById('phone-url-input') as HTMLInputElement;
    this.phoneLocalhostTip = document.getElementById('phone-localhost-tip')!;
    this.phoneCopyBtn = document.getElementById('btn-phone-copy') as HTMLButtonElement;
    this.phoneSwapBtn = document.getElementById('btn-phone-swap') as HTMLButtonElement;
    this.phoneDisconnectBtn = document.getElementById('btn-phone-disconnect') as HTMLButtonElement;
    this.phoneSlotHomeEl = document.getElementById('phone-slot-home')!;
    this.phoneSlotAwayEl = document.getElementById('phone-slot-away')!;
    this.awayPickerLabelEl = document.getElementById('away-picker-label')!;

    this.p2CardEl = document.getElementById('p2-skater-card')!;
    this.p2Num = document.getElementById('p2-num')!;
    this.p2Name = document.getElementById('p2-name')!;
    this.p2Role = document.getElementById('p2-role')!;
    this.p2StaminaFill = document.getElementById('p2-stamina-fill')!;
    this.p2SkillName = document.getElementById('p2-skill-name')!;
    this.p2SkillStatus = document.getElementById('p2-skill-status')!;
    this.p2SkillBadge = document.getElementById('p2-skill-badge')!;
    this.p2CoachPct = document.getElementById('p2-coach-pct')!;
    this.cameraBarEl = document.querySelector('.camera-bar');
    this.titleBadgeEl = document.querySelector('.title-badge');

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

    // Team Roster & Spells modal (keeps main menu clean on desktop, tablet, and phone)
    document.querySelectorAll<HTMLButtonElement>('.team-dossier-btn').forEach((btn) => {
      btn.addEventListener('click', () => {
        const side = btn.dataset.dossier === 'away' ? 'away' : 'home';
        this.openTeamDossier(side);
      });
    });
    document.getElementById('btn-dossier-close')!.addEventListener('click', () => {
      this.dossierModalEl.classList.add('hidden');
    });
    this.dossierModalEl.addEventListener('click', (e) => {
      if (e.target === this.dossierModalEl) this.dossierModalEl.classList.add('hidden');
    });

    // Desktop controls popover modal
    document.getElementById('btn-controls-help')!.addEventListener('click', () => {
      this.controlsModalEl.classList.remove('hidden');
    });
    document.getElementById('btn-controls-close')!.addEventListener('click', () => {
      this.controlsModalEl.classList.add('hidden');
    });
    this.controlsModalEl.addEventListener('click', (e) => {
      if (e.target === this.controlsModalEl) this.controlsModalEl.classList.add('hidden');
    });

    // Collapsible trim/export drawer in compact replay view
    this.btnRpTrimToggle.addEventListener('click', () => {
      const open = this.rpTrimRowEl.classList.toggle('trim-open');
      this.btnRpTrimToggle.setAttribute('aria-expanded', String(open));
      this.btnRpTrimToggle.textContent = open ? '✂ Hide Trim ▴' : '✂ Trim / Save ▾';
    });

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
          if (side === 'home') {
            this.selectedHome = id;
            this.selectedHomeModifier = 'none';
            if (!this.awayModifierManual) this.selectedAwayModifier = 'none';
            this.controller.previewHomeTeam(id);
          } else {
            this.selectedAway = id;
            this.selectedAwayModifier = 'none';
            this.awayModifierManual = false;
          }
          this.renderTeamPreview();
          this.controller.previewArenaModifiers(
            this.selectedHomeModifier,
            this.selectedAwayModifier
          );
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
    document.querySelectorAll<HTMLButtonElement>('#offsides-pills button').forEach((btn) => {
      btn.addEventListener('click', () => {
        const enabled = btn.dataset.offsides === 'on';
        this.syncOffsidesMenuPills(enabled);
        this.controller.setOffsidesEnabled(enabled);
      });
    });
    document.querySelectorAll<HTMLButtonElement>('#icing-pills button').forEach((btn) => {
      btn.addEventListener('click', () => {
        const enabled = btn.dataset.icing === 'on';
        this.syncIcingMenuPills(enabled);
        this.controller.setIcingEnabled(enabled);
      });
    });
    let savedReplays: string | null = null;
    try {
      savedReplays = localStorage.getItem('kc_auto_replay');
    } catch {
      // Ignore storage access errors
    }
    const setAutoReplays = (on: boolean): void => {
      this.controller.autoReplayEnabled = on;
      document.querySelectorAll<HTMLButtonElement>('#autoreplay-pills button').forEach((b) => {
        b.classList.toggle('active', (b.dataset.autoreplay === 'on') === on);
      });
    };
    setAutoReplays(savedReplays !== '0');
    document.querySelectorAll<HTMLButtonElement>('#autoreplay-pills button').forEach((btn) => {
      btn.addEventListener('click', () => {
        const on = btn.dataset.autoreplay === 'on';
        setAutoReplays(on);
        try {
          localStorage.setItem('kc_auto_replay', on ? '1' : '0');
        } catch {
          // Ignore storage access errors
        }
      });
    });
    document.getElementById('btn-auto-skip')!.addEventListener('click', () => this.controller.skipAutoReplay());
    document.getElementById('btn-auto-angles')!.addEventListener('click', () => this.controller.takeOverReplay());
    document.querySelectorAll<HTMLButtonElement>('#autosprint-pills button').forEach((btn) => {
      btn.addEventListener('click', () => {
        this.setAutoSprintEnabled(btn.dataset.autosprint === 'on');
      });
    });
    document.querySelectorAll<HTMLButtonElement>('#period-pills button').forEach((btn) => {
      btn.addEventListener('click', () => {
        const sec = Number(btn.dataset.period);
        if (sec === 60 || sec === 120 || sec === 180) {
          this.selectedPeriodSec = sec;
          document.querySelectorAll('#period-pills button').forEach((b) => b.classList.toggle('active', b === btn));
        }
      });
    });

    // Main actions
    this.btnResumeMatch.addEventListener('click', () => {
      this.controller.resumeMatch();
    });
    this.btnResumeReplay30.addEventListener('click', () => {
      this.controller.startReplayLast30();
    });
    this.btnResumeReplayGoal.addEventListener('click', () => {
      this.controller.startGoalReplay();
    });
    this.btnPlayMatch.addEventListener('click', () => {
      this.startConfiguredMatch();
    });
    document.getElementById('btn-tutorial')!.addEventListener('click', () => {
      const done = loadTutorialProgress() ?? 0;
      saveTutorialProgress(0);
      this.controller.startTutorial(done < TUTORIAL_LESSONS.length ? done : 0, this.selectedHome, this.selectedAway);
    });
    // Blur after each click, or Space would press the button again instead of shooting
    const onTutorialButton = (id: string, action: () => void) => {
      const btn = document.getElementById(id) as HTMLButtonElement;
      btn.addEventListener('click', () => {
        btn.blur();
        action();
      });
    };
    onTutorialButton('tut-back', () => this.controller.goToLesson(this.tutorialIndex - 1));
    onTutorialButton('tut-skip', () => this.controller.goToLesson(this.tutorialIndex + 1));
    onTutorialButton('tut-play', () => this.startConfiguredMatch());
    onTutorialButton('tut-exit', () => this.controller.exitTutorial());
    this.syncTutorialButton();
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
    document.getElementById('btn-goal-replay')!.addEventListener('click', () => {
      this.controller.startGoalReplay();
    });
    this.btnFinishReplay.addEventListener('click', () => {
      if (!this.controller.startGoalReplay()) {
        this.controller.startReplayLast30();
      }
    });
    document.getElementById('btn-finish-menu')!.addEventListener('click', () => {
      this.controller.openMenu();
    });

    // Scorebug tools
    this.btnReplayHud.addEventListener('click', () => {
      if (this.controller.phase === 'goal') {
        this.controller.startGoalReplay();
      } else {
        this.controller.startReplayLast30();
      }
    });
    this.btnOffsidesToggle.addEventListener('click', () => {
      this.controller.toggleOffsides();
      this.syncOffsidesMenuPills(this.controller.getSettings().offsidesEnabled);
    });
    this.goaliePullBtns = ['btn-goalie-pull', 'tm-goalie-pull'].map(
      (id) => document.getElementById(id) as HTMLButtonElement
    );
    for (const btn of this.goaliePullBtns) {
      btn.addEventListener('click', () => {
        this.controller.toggleHomeGoaliePull();
        btn.blur();
      });
    }
    this.btnIcingToggle.addEventListener('click', () => {
      this.controller.toggleIcing();
      this.syncIcingMenuPills(this.controller.getSettings().icingEnabled);
    });
    this.btnMouseToggle.addEventListener('click', () => this.controller.cycleMouseMode());
    this.btnCamToggle.addEventListener('click', () => this.controller.toggleCameraMode());
    this.btnMute.addEventListener('click', () => this.controller.toggleMute());
    document.getElementById('btn-menu-open')!.addEventListener('click', () => this.controller.openMenu());

    const closeTouchMore = () => {
      this.touchMoreMenuEl.classList.add('hidden');
      this.btnTouchMore.setAttribute('aria-expanded', 'false');
    };
    this.btnTouchMore.addEventListener('click', (e) => {
      e.stopPropagation();
      const willOpen = this.touchMoreMenuEl.classList.contains('hidden');
      this.touchMoreMenuEl.classList.toggle('hidden', !willOpen);
      this.btnTouchMore.setAttribute('aria-expanded', String(willOpen));
    });
    document.addEventListener('pointerdown', (e) => {
      if (
        !this.touchMoreMenuEl.classList.contains('hidden') &&
        !this.touchMoreMenuEl.contains(e.target as Node) &&
        e.target !== this.btnTouchMore
      ) {
        closeTouchMore();
      }
    });
    this.btnTmCam.addEventListener('click', () => {
      this.controller.toggleCameraMode();
      closeTouchMore();
    });
    this.btnTmOffsides.addEventListener('click', () => {
      this.controller.toggleOffsides();
      this.syncOffsidesMenuPills(this.controller.getSettings().offsidesEnabled);
      closeTouchMore();
    });
    this.btnTmIcing.addEventListener('click', () => {
      this.controller.toggleIcing();
      this.syncIcingMenuPills(this.controller.getSettings().icingEnabled);
      closeTouchMore();
    });
    this.btnTmAutoSprint.addEventListener('click', () => {
      this.setAutoSprintEnabled(!this.autoSprintEnabled);
      closeTouchMore();
    });
    this.btnTmPhone.addEventListener('click', () => {
      closeTouchMore();
      this.openPhoneModal();
    });
    document.getElementById('tm-menu')!.addEventListener('click', () => {
      closeTouchMore();
      this.controller.openMenu();
    });

    // Instant Replay Controls
    this.rpCamBtns.forEach((btn) => {
      btn.addEventListener('click', () => {
        const mode = btn.dataset.rcam as ReplayCameraMode;
        this.controller.setReplayCamera(mode);
      });
    });
    this.rpSpeedBtns.forEach((btn) => {
      btn.addEventListener('click', () => {
        const speed = Number(btn.dataset.rspeed) as ReplaySpeed;
        this.controller.setReplaySpeed(speed);
      });
    });
    this.rpPlayBtn.addEventListener('click', () => {
      this.controller.toggleReplayPlayPause();
    });
    document.getElementById('btn-rp-back5')!.addEventListener('click', () => {
      this.controller.skipReplay(-5);
    });
    document.getElementById('btn-rp-fwd5')!.addEventListener('click', () => {
      this.controller.skipReplay(5);
    });
    document.getElementById('btn-rp-exit')!.addEventListener('click', () => {
      if (this.replayExportAbort) {
        this.replayExportAbort.abort();
      }
      this.controller.exitReplay();
    });
    this.rpScrubberEl.addEventListener('pointerdown', () => {
      if (this.replayExportAbort) return;
      this.isScrubbingReplay = true;
    });
    const updateTrimFromPointer = (clientX: number, handle: 'in' | 'out') => {
      const rect = this.rpScrubberWrapEl.getBoundingClientRect();
      if (rect.width <= 0) return;
      const frac = Math.max(0, Math.min(1, (clientX - rect.left) / rect.width));
      const sec = frac * this.lastReplayDuration;
      if (handle === 'in') this.controller.setReplayTrimStart(sec);
      else this.controller.setReplayTrimEnd(sec);
    };
    const bindTrimHandle = (el: HTMLElement, handle: 'in' | 'out') => {
      el.addEventListener('pointerdown', (e) => {
        if (this.replayExportAbort) return;
        e.preventDefault();
        e.stopPropagation();
        this.draggingTrimHandle = handle;
        el.classList.add('dragging');
        if (el.setPointerCapture) {
          try {
            el.setPointerCapture(e.pointerId);
          } catch {
            // Ignore synthetic events
          }
        }
        updateTrimFromPointer(e.clientX, handle);
      });
      el.addEventListener('pointermove', (e) => {
        if (this.draggingTrimHandle === handle) {
          updateTrimFromPointer(e.clientX, handle);
        }
      });
    };
    bindTrimHandle(this.rpTrimInEl, 'in');
    bindTrimHandle(this.rpTrimOutEl, 'out');
    const endDrag = () => {
      this.isScrubbingReplay = false;
      if (this.draggingTrimHandle) {
        this.rpTrimInEl.classList.remove('dragging');
        this.rpTrimOutEl.classList.remove('dragging');
        this.draggingTrimHandle = null;
      }
    };
    window.addEventListener('pointerup', endDrag);
    window.addEventListener('pointercancel', endDrag);
    this.rpTrimInEl.addEventListener('lostpointercapture', endDrag);
    this.rpTrimOutEl.addEventListener('lostpointercapture', endDrag);
    this.rpScrubberEl.addEventListener('input', () => {
      if (this.replayExportAbort) return;
      const frac = Number(this.rpScrubberEl.value) / 1000;
      this.controller.seekReplay(frac * this.lastReplayDuration);
    });
    document.getElementById('btn-rp-set-in')!.addEventListener('click', () => {
      if (!this.replayExportAbort) this.controller.setReplayTrimStart(this.lastReplayPlayhead);
    });
    document.getElementById('btn-rp-set-out')!.addEventListener('click', () => {
      if (!this.replayExportAbort) this.controller.setReplayTrimEnd(this.lastReplayPlayhead);
    });
    document.getElementById('btn-rp-trim-reset')!.addEventListener('click', () => {
      if (!this.replayExportAbort) this.controller.resetReplayTrim();
    });
    this.rpExportBtn.addEventListener('click', () => {
      void this.startReplayVideoExport();
    });
    this.rpExportCancelBtn.addEventListener('click', () => {
      this.replayExportAbort?.abort();
    });

    // Phone Controller modal triggers
    this.btnPhoneMenu.addEventListener('click', () => this.openPhoneModal());
    this.btnPhoneHud.addEventListener('click', () => this.openPhoneModal());
    document.getElementById('btn-phone-close')!.addEventListener('click', () => this.closePhoneModal());
    this.phoneModalEl.addEventListener('click', (e) => {
      if (e.target === this.phoneModalEl) this.closePhoneModal();
    });
    window.addEventListener('keydown', (e) => {
      const target = e.target as HTMLElement | null;
      if (target && (target.tagName === 'INPUT' || target.tagName === 'TEXTAREA')) return;

      if (e.code === 'Escape' && !e.repeat) {
        if (!this.dossierModalEl.classList.contains('hidden')) {
          this.dossierModalEl.classList.add('hidden');
          return;
        }
        if (!this.controlsModalEl.classList.contains('hidden')) {
          this.controlsModalEl.classList.add('hidden');
          return;
        }
        if (!this.phoneModalEl.classList.contains('hidden')) {
          this.closePhoneModal();
          return;
        }
        if (this.controller.phase === 'replay') {
          e.preventDefault();
          if (this.replayExportAbort) {
            this.replayExportAbort.abort();
            return;
          }
          this.controller.exitReplay();
          return;
        }
        if (this.controller.phase === 'menu' && this.controller.canResumeMatch()) {
          this.controller.resumeMatch();
        }
        return;
      }

      if (!this.phoneModalEl.classList.contains('hidden')) return;

      if (this.controller.phase === 'replay' && this.autoReplayShown) {
        if (e.repeat) return;
        if (e.code === 'KeyC') this.controller.takeOverReplay();
        else if (e.code === 'Space' || e.code === 'Enter' || e.code === 'KeyR') {
          e.preventDefault();
          this.controller.skipAutoReplay();
        }
        return;
      }

      if (this.controller.phase === 'replay') {
        if (this.replayExportAbort) return;
        if (e.code === 'KeyR' && !e.repeat) {
          e.preventDefault();
          this.controller.exitReplay();
        } else if (e.code === 'Space' && !e.repeat && target?.tagName !== 'BUTTON') {
          e.preventDefault();
          this.controller.toggleReplayPlayPause();
        } else if (e.code === 'BracketLeft' && !e.repeat) {
          e.preventDefault();
          this.controller.setReplayTrimStart(this.lastReplayPlayhead);
        } else if (e.code === 'BracketRight' && !e.repeat) {
          e.preventDefault();
          this.controller.setReplayTrimEnd(this.lastReplayPlayhead);
        } else if (e.code === 'KeyC' && !e.repeat) {
          e.preventDefault();
          this.controller.cycleReplayCamera();
        } else if (e.code === 'ArrowLeft') {
          e.preventDefault();
          this.controller.skipReplay(-2);
        } else if (e.code === 'ArrowRight') {
          e.preventDefault();
          this.controller.skipReplay(2);
        } else if (!e.repeat) {
          const camByDigit: Record<string, ReplayCameraMode> = {
            Digit1: 'broadcast',
            Digit2: 'puck_cam',
            Digit3: 'goal_cam',
            Digit4: 'overhead',
            Digit5: 'corner_cam',
            Digit6: 'free_orbit',
          };
          const chosen = camByDigit[e.code];
          if (chosen) {
            e.preventDefault();
            this.controller.setReplayCamera(chosen);
          }
        }
        return;
      }

      if (e.code === 'KeyG' && !e.repeat) this.controller.toggleHomeGoaliePull();
      if (e.code === 'KeyR' && !e.repeat) {
        const p = this.controller.phase;
        if (p === 'goal') {
          this.controller.startGoalReplay();
        } else if (p === 'playing' || p === 'faceoff' || p === 'period_break' || p === 'finished') {
          this.controller.startReplayLast30();
        }
      }
    });

    const isLocalHost =
      window.location.hostname === 'localhost' ||
      window.location.hostname === '127.0.0.1' ||
      window.location.protocol !== 'https:';
    this.phoneLocalhostTip.classList.toggle('hidden', !isLocalHost);
    this.phoneUrlInput.value = this.phoneBaseUrl;
    this.phoneUrlInput.addEventListener('input', () => {
      if (this.phoneUrlTimer !== null) clearTimeout(this.phoneUrlTimer);
      this.phoneUrlTimer = window.setTimeout(() => {
        this.phoneUrlTimer = null;
        const val = this.phoneUrlInput.value.trim();
        if (!val) {
          this.phoneBaseUrl = `${window.location.origin}${window.location.pathname}`;
          this.phoneUrlInput.style.borderColor = '';
          this.renderQrCode(this.phoneBridge.getStatus().roomCode);
          return;
        }
        try {
          const parsed = new URL(val);
          if (parsed.protocol === 'http:' || parsed.protocol === 'https:') {
            this.phoneBaseUrl = val;
            this.phoneUrlInput.style.borderColor = '';
            this.renderQrCode(this.phoneBridge.getStatus().roomCode);
          } else {
            this.phoneUrlInput.style.borderColor = '#ff6f7d';
          }
        } catch {
          this.phoneUrlInput.style.borderColor = '#ff6f7d';
        }
      }, 160);
    });

    this.phoneCopyBtn.addEventListener('click', async () => {
      const url = this.getControllerPairUrl(this.phoneBridge.getStatus().roomCode);
      try {
        await navigator.clipboard.writeText(url);
        this.phoneCopyBtn.textContent = 'Copied!';
        setTimeout(() => {
          this.phoneCopyBtn.textContent = 'Copy Link';
        }, 1600);
      } catch {
        window.prompt('Copy phone controller link:', url);
      }
    });

    this.phoneSwapBtn.addEventListener('click', () => {
      this.phoneBridge.swapSides();
    });

    document.getElementById('btn-phone-regen')!.addEventListener('click', () => {
      this.phoneBridge.regenerateRoom();
    });

    this.phoneDisconnectBtn.addEventListener('click', () => {
      void this.phoneBridge.stop();
    });

    // Clickable Coach Spell buttons (in addition to keys 1/2/3)
    this.spellBtns.forEach((btn) => {
      btn.addEventListener('click', () => {
        const tier = Number(btn.dataset.tier) as 1 | 2 | 3;
        this.controller.triggerHomeCoachSpell(tier);
      });
    });
  }

  private openPhoneModal(): void {
    this.lastModalOpener = document.activeElement as HTMLElement | null;
    this.phoneModalEl.classList.remove('hidden');
    if (this.phoneBridge.getStatus().kind === 'idle') {
      this.phoneBridge.start();
    }
    this.renderQrCode(this.phoneBridge.getStatus().roomCode);
    document.getElementById('btn-phone-close')?.focus();
  }

  private closePhoneModal(): void {
    this.phoneModalEl.classList.add('hidden');
    this.lastModalOpener?.focus();
    this.lastModalOpener = null;
  }

  private getControllerPairUrl(roomCode: string): string {
    try {
      return buildControllerUrl(this.phoneBaseUrl, roomCode);
    } catch {
      return buildControllerUrl(`${window.location.origin}${window.location.pathname}`, roomCode);
    }
  }

  private renderQrCode(roomCode: string): void {
    const url = this.getControllerPairUrl(roomCode);
    if (url === this.lastRenderedQrUrl) return;
    this.lastRenderedQrUrl = url;
    void QRCode.toCanvas(this.phoneQrCanvas, url, {
      width: 212,
      margin: 2,
      color: {
        dark: '#071124',
        light: '#ffffff',
      },
      errorCorrectionLevel: 'M',
    }).catch(() => {});
  }

  private syncPhoneStatus(status: HostBridgeStatus): void {
    this.phoneRoomCodeEl.textContent = status.roomCode;
    if (!this.phoneModalEl.classList.contains('hidden')) {
      this.renderQrCode(status.roomCode);
    }

    const connected = status.kind === 'connected';
    const active = status.kind !== 'idle';
    const hasHomePhone = status.homePeerId !== null;
    const hasAwayPhone = status.awayPeerId !== null;
    const is2P = hasAwayPhone;

    this.phoneDisconnectBtn.classList.toggle('hidden', !active);
    this.phoneSwapBtn.classList.toggle('hidden', !connected);
    this.btnPhoneMenu.classList.toggle('connected', connected);
    this.btnPhoneHud.classList.toggle('connected', connected);

    // Update 2P Slot Boxes
    this.phoneSlotHomeEl.classList.toggle('active', hasHomePhone);
    this.phoneSlotAwayEl.classList.toggle('active', hasAwayPhone);
    const homeStateEl = this.phoneSlotHomeEl.querySelector('.phone-slot-state');
    const awayStateEl = this.phoneSlotAwayEl.querySelector('.phone-slot-state');
    if (homeStateEl) {
      homeStateEl.textContent = hasHomePhone ? '📱 Phone Connected' : 'Keyboard / Mouse';
    }
    if (awayStateEl) {
      awayStateEl.textContent = hasAwayPhone ? '📱 Phone Connected' : 'AI Opponent';
    }

    if (hasHomePhone && hasAwayPhone) {
      this.phoneSwapBtn.textContent = '⇄ Swap P1 / P2';
    } else if (hasHomePhone) {
      this.phoneSwapBtn.textContent = '→ Move Phone to Away (2P)';
    } else if (hasAwayPhone) {
      this.phoneSwapBtn.textContent = '← Move Phone to Home (1P)';
    }

    // Update Main Menu Away Label & Phone Buttons
    this.awayPickerLabelEl.textContent = is2P ? 'AWAY · P2 PHONE' : 'AWAY · AI';
    this.awayPickerLabelEl.classList.toggle('p2-active', is2P);

    if (hasHomePhone && hasAwayPhone) {
      this.btnPhoneMenu.textContent = '📱 2P Phones Connected';
      this.btnPhoneHud.textContent = '📱 2P Live';
    } else if (hasAwayPhone) {
      this.btnPhoneMenu.textContent = '📱 PC vs Phone (2P)';
      this.btnPhoneHud.textContent = '📱 2P Live';
    } else if (hasHomePhone) {
      this.btnPhoneMenu.textContent = '📱 Phone Connected (P1)';
      this.btnPhoneHud.textContent = '📱 P1 Live';
    } else {
      this.btnPhoneMenu.textContent = '📱 Phone Controllers (1P/2P)';
      this.btnPhoneHud.textContent = '📱 Phone';
    }

    this.phoneStatusDot.className = `phone-status-dot ${status.kind}`;
    if (status.kind === 'idle') {
      this.phoneStatusText.textContent = 'Inactive — open modal to start pairing';
    } else if (status.kind === 'connecting') {
      this.phoneStatusText.textContent = 'Connecting to public relays…';
    } else if (status.kind === 'waiting') {
      this.phoneStatusText.textContent = 'Waiting for phone(s) to scan QR code…';
    } else if (status.kind === 'connected') {
      if (hasHomePhone && hasAwayPhone) {
        this.phoneStatusText.textContent = '2P Couch Hockey Ready! Home vs Away phones live';
      } else if (hasAwayPhone) {
        this.phoneStatusText.textContent = '2P Ready! PC (Home) vs Phone (Away)';
      } else {
        this.phoneStatusText.textContent = '1 phone paired (Home) — scan with a 2nd phone for 2P!';
      }
    } else {
      this.phoneStatusText.textContent = status.errorMessage ?? 'Connection error';
    }
  }

  private syncOffsidesMenuPills(enabled: boolean): void {
    this.offsidesEnabled = enabled;
    document.querySelectorAll<HTMLButtonElement>('#offsides-pills button').forEach((b) => {
      b.classList.toggle('active', (b.dataset.offsides === 'on') === enabled);
    });
  }

  private syncIcingMenuPills(enabled: boolean): void {
    this.icingEnabled = enabled;
    document.querySelectorAll<HTMLButtonElement>('#icing-pills button').forEach((b) => {
      b.classList.toggle('active', (b.dataset.icing === 'on') === enabled);
    });
  }

  private setAutoSprintEnabled(enabled: boolean): void {
    this.autoSprintEnabled = enabled;
    try {
      window.localStorage.setItem('kc_auto_sprint', enabled ? '1' : '0');
    } catch {
      // Ignore storage errors
    }
    this.touchControls.setAutoSprint(enabled);
    this.syncAutoSprintUI();
  }

  private syncAutoSprintUI(): void {
    document.querySelectorAll<HTMLButtonElement>('#autosprint-pills button').forEach((b) => {
      b.classList.toggle('active', (b.dataset.autosprint === 'on') === this.autoSprintEnabled);
    });
    this.btnTmAutoSprint.textContent = this.autoSprintEnabled ? 'Auto-Sprint: On' : 'Auto-Sprint: Off';
    this.btnTmAutoSprint.classList.toggle('is-active', this.autoSprintEnabled);
  }

  private syncTutorialButton(): void {
    const btn = document.getElementById('btn-tutorial')!;
    const done = loadTutorialProgress();
    const total = TUTORIAL_LESSONS.length;
    btn.classList.toggle('is-new', done === null);
    btn.textContent =
      done === null ? 'New here? Tutorial' : done >= total ? 'Tutorial ✓' : done > 0 ? `Tutorial ${done}/${total}` : 'Tutorial';
  }

  private syncTutorial(snap: MatchHUDSnapshot, homePhoneActive: boolean): void {
    const t = snap.tutorial;
    const device = homePhoneActive ? 'phone' : this.touchControls.isActive() ? 'touch' : 'keys';
    const sig = t ? `${t.index}|${t.count}|${t.state}|${t.hint}|${device}` : '';
    if (sig === this.lastTutorialSig) return;
    this.lastTutorialSig = sig;
    document.body.classList.toggle('in-tutorial', t !== null);
    document.getElementById('tutorial-card')!.classList.toggle('hidden', !t);
    if (!t) return;

    this.tutorialIndex = t.index;
    const lesson = TUTORIAL_LESSONS[t.index];
    const last = t.index === TUTORIAL_LESSONS.length - 1;
    const complete = t.state === 'complete';
    if (t.state !== 'active') {
      saveTutorialProgress(t.index + 1);
      this.syncTutorialButton();
    }
    document.getElementById('tutorial-card')!.classList.toggle('passed', t.state !== 'active');
    document.getElementById('tut-step')!.textContent = `${t.index + 1} / ${TUTORIAL_LESSONS.length}`;
    document.getElementById('tut-title')!.textContent =
      complete ? 'You are ready to play' : t.state === 'passed' ? 'Well done!' : lesson.title;
    const pips = document.getElementById('tut-pips')!;
    pips.replaceChildren(
      ...Array.from({ length: complete ? 0 : t.goal }, (_, i) => {
        const pip = document.createElement('i');
        pip.classList.toggle('on', i < t.count);
        return pip;
      })
    );
    const how = document.getElementById('tut-how')!;
    const text = complete ? 'That is everything. Keep practising here, or drop the puck for real.' : lesson.how;
    how.replaceChildren(
      ...text.split(/\{(\w+)\}/).flatMap((part, i): (Node | string)[] => {
        if (i % 2 === 0) return [part];
        return CONTROL_NAMES[device][part].flatMap((name, n) => {
          const key = document.createElement('kbd');
          key.textContent = name;
          return n === 0 ? [key] : [' or ', key];
        });
      })
    );
    document.getElementById('tut-hint')!.textContent = t.hint;
    (document.getElementById('tut-back') as HTMLButtonElement).disabled = t.index === 0;
    document.getElementById('tut-skip')!.classList.toggle('hidden', last);
    document.getElementById('tut-play')!.classList.toggle('hidden', !complete);
  }

  private startConfiguredMatch(): void {
    const awayMod: ArenaModifierId =
      this.selectedHomeModifier === 'none' && !this.awayModifierManual
        ? 'none'
        : this.selectedAwayModifier;
    this.controller.startMatch({
      homeTeamId: this.selectedHome,
      awayTeamId: this.selectedAway,
      difficulty: this.selectedDifficulty,
      rulesEnabled: this.rulesEnabled,
      offsidesEnabled: this.offsidesEnabled,
      icingEnabled: this.icingEnabled,
      periodDurationSec: this.selectedPeriodSec,
      homeModifierId: this.selectedHomeModifier,
      awayModifierId: awayMod,
    });
  }

  private openTeamDossier(side: 'home' | 'away'): void {
    const teamId = side === 'home' ? this.selectedHome : this.selectedAway;
    const t = TEAMS[teamId];

    const spellsHtml = t.coach.spells
      .map(
        (sp) => `
        <div class="tp-spell-item" style="--skill-accent:${sp.color}">
          <div class="tp-spell-head">
            <span class="tp-tier-badge" style="border-color:${sp.color};color:${sp.color}">${sp.tier}</span>
            <span class="tp-spell-name">${sp.name}</span>
            <span class="tp-skill-meta">${sp.cost}% · ${sp.durationSec}s</span>
          </div>
          <div class="tp-skill-desc">${sp.shortDesc}</div>
        </div>
      `
      )
      .join('');

    const rosterHtml = t.roster
      .map((c) => {
        const isGoalie = c.role === 'G';
        const triggerLabel = isGoalie ? 'AUTO' : 'Q';
        const statItems = [
          { k: 'SPD', v: c.stats.speed },
          { k: 'SHT', v: c.stats.shotPower },
          { k: 'PAS', v: c.stats.passing },
          { k: 'CHK', v: c.stats.checking },
          { k: 'TRK', v: c.stats.trickiness },
        ]
          .map((st) => `<span class="tp-stat-item${st.v >= 9 ? ' high' : ''}">${st.k} <b>${st.v}</b></span>`)
          .join('');

        return `
          <div class="tp-player-card" style="--skill-accent:${c.skill.color}">
            <div class="tp-player-top">
              <span class="tp-role-pill${isGoalie ? ' goalie' : ''}">${c.role}</span>
              <span class="tp-player-num">#${c.number}</span>
              <span class="tp-player-name">${c.name}</span>
              <span class="tp-player-arch">${c.archetype} · ${c.handedness}</span>
            </div>
            <div class="tp-player-stats">${statItems}</div>
            <div class="tp-player-skill">
              <div class="tp-player-skill-head">
                <span class="tp-trigger-tag${isGoalie ? ' auto' : ''}">${triggerLabel}</span>
                <span class="tp-player-skill-name" style="color:${c.skill.color}">${c.skill.name}</span>
                <span class="tp-skill-meta">CD ${c.skill.cooldownSec}s · ${c.skill.durationSec}s</span>
              </div>
              <div class="tp-skill-desc">${c.skill.shortDesc}</div>
            </div>
          </div>
        `;
      })
      .join('');

    this.dossierContentEl.innerHTML = `
      <div class="dossier-head" style="--team-accent:${t.accentColor}">
        <span class="menu-eyebrow">${side === 'home' ? 'HOME · P1' : 'AWAY'}</span>
        <h2 class="sub-modal-title" style="color:${t.accentColor}">${t.name}</h2>
        <p class="dossier-tag">${t.tagline}</p>
      </div>
      <div class="dossier-body">
        <div class="tp-section">
          <div class="tp-section-title">
            <span>COACH SPELLS</span>
            <span class="tp-coach-id">${t.coach.name} · <em>${t.coach.title}</em></span>
          </div>
          <div class="tp-spells-list">${spellsHtml}</div>
        </div>
        <div class="tp-section">
          <div class="tp-section-title">
            <span>PHYSICAL ARENA MODIFIERS</span>
            <span class="tp-roster-count">Choose 1 per match</span>
          </div>
          <div class="tp-spells-list">
            ${TEAM_MODIFIERS[teamId]
              .map(
                (m) => `
              <div class="tp-spell-item" style="--skill-accent:${m.color}">
                <div class="tp-spell-head">
                  <span class="tp-tier-badge" style="border-color:${m.color};color:${m.color}">${m.categoryLabel}</span>
                  <span class="tp-spell-name">${m.icon} ${m.name}</span>
                </div>
                <div class="tp-skill-desc">${m.shortDesc}</div>
              </div>`
              )
              .join('')}
          </div>
        </div>
        <div class="tp-section">
          <div class="tp-section-title">
            <span>ROSTER &amp; SKILLS</span>
            <span class="tp-roster-count">6 Players</span>
          </div>
          <div class="tp-roster-list dossier-roster-grid">${rosterHtml}</div>
        </div>
      </div>
    `;
    this.dossierModalEl.classList.remove('hidden');
  }

  private renderTeamPreview(): void {
    const avg = (t: (typeof TEAMS)[TeamId], pick: (s: (typeof t.roster)[number]['stats']) => number): number => {
      const total = t.roster.reduce((sum, c) => sum + pick(c.stats), 0);
      return Math.round((total / t.roster.length) * 10) / 10;
    };

    const syncCol = (colId: string, gridId: string, summaryId: string, chosenId: TeamId) => {
      document.querySelectorAll<HTMLButtonElement>(`#${gridId} .team-chip`).forEach((b) => {
        b.classList.toggle('active', b.dataset.team === chosenId);
      });
      const t = TEAMS[chosenId];
      const col = document.getElementById(colId)!;
      col.style.setProperty('--team-primary', t.primaryColor);
      col.style.setProperty('--team-accent', t.accentColor);

      const overall =
        Math.round(
          ((avg(t, (s) => s.speed) +
            avg(t, (s) => s.shotPower) +
            avg(t, (s) => s.passing) +
            avg(t, (s) => s.checking) +
            avg(t, (s) => s.trickiness)) /
            5) *
            10
        );

      const summary = document.getElementById(summaryId)!;
      summary.innerHTML = `
        <div class="tc-identity">
          <div class="tc-name-row">
            <h2 class="tc-name" style="color:${t.accentColor}">${t.name}</h2>
            <span class="tc-ovr" title="Team overall rating">${overall}</span>
          </div>
          <p class="tc-tag">${t.tagline}</p>
        </div>
        <div class="tc-coach-chip">
          <span class="tc-coach-label">COACH</span>
          <span class="tc-coach-name">${t.coach.name}</span>
          <span class="tc-coach-spells">3 Spells</span>
        </div>
      `;
    };

    syncCol('home-picker-col', 'home-team-grid', 'home-team-summary', this.selectedHome);
    syncCol('away-picker-col', 'away-team-grid', 'away-team-summary', this.selectedAway);
    const homeArenaEl = document.getElementById('home-arena-label');
    if (homeArenaEl) {
      homeArenaEl.textContent = `HOME · ${ARENA_THEMES[this.selectedHome].arenaName}`;
    }

    const renderModPicker = (
      side: 'home' | 'away',
      teamId: TeamId,
      selectedModId: ArenaModifierId
    ) => {
      const grid = document.getElementById(`${side}-mod-grid`);
      const activeEl = document.getElementById(`${side}-mod-active-name`);
      const descEl = document.getElementById(`${side}-mod-desc`);
      if (!grid || !activeEl || !descEl) return;

      const options = [CLASSIC_ICE_MODIFIER, ...TEAM_MODIFIERS[teamId]];
      grid.innerHTML = '';
      for (const opt of options) {
        const btn = document.createElement('button');
        btn.type = 'button';
        btn.className = 'mod-chip';
        if (opt.id === selectedModId) btn.classList.add('active');
        btn.style.setProperty('--mod-accent', opt.color);
        btn.title = `${opt.name}: ${opt.shortDesc}`;
        btn.innerHTML = `<span class="mod-chip-icon">${opt.icon}</span><span class="mod-chip-cat">${opt.categoryLabel}</span>`;
        btn.addEventListener('click', () => {
          if (side === 'home') {
            this.selectedHomeModifier = opt.id;
            // Keep AI on Classic Ice if player chooses no modifiers (Classic Ice)
            if (opt.id === 'none' && !this.awayModifierManual) {
              this.selectedAwayModifier = 'none';
            }
          } else {
            this.selectedAwayModifier = opt.id;
            this.awayModifierManual = opt.id !== 'none';
          }
          this.renderTeamPreview();
          this.controller.previewArenaModifiers(
            this.selectedHomeModifier,
            this.selectedAwayModifier
          );
        });
        grid.appendChild(btn);
      }

      const active = getArenaModifierSpec(selectedModId);
      activeEl.textContent = active.name;
      activeEl.style.color = active.color;
      descEl.textContent = active.shortDesc;
    };

    renderModPicker('home', this.selectedHome, this.selectedHomeModifier);
    renderModPicker('away', this.selectedAway, this.selectedAwayModifier);

    // Center Head-to-Head comparison bars
    const ht = TEAMS[this.selectedHome];
    const at = TEAMS[this.selectedAway];
    const metrics: { label: string; h: number; a: number }[] = [
      { label: 'SPD', h: avg(ht, (s) => s.speed), a: avg(at, (s) => s.speed) },
      { label: 'SHT', h: avg(ht, (s) => s.shotPower), a: avg(at, (s) => s.shotPower) },
      { label: 'PAS', h: avg(ht, (s) => s.passing), a: avg(at, (s) => s.passing) },
      { label: 'CHK', h: avg(ht, (s) => s.checking), a: avg(at, (s) => s.checking) },
      { label: 'TRK', h: avg(ht, (s) => s.trickiness), a: avg(at, (s) => s.trickiness) },
    ];
    this.h2hStatsEl.innerHTML = metrics
      .map(
        (m) => `
        <div class="h2h-row">
          <span class="h2h-val left${m.h > m.a ? ' lead' : ''}">${m.h.toFixed(1)}</span>
          <div class="h2h-track left"><span style="width:${Math.min(100, m.h * 10)}%;background:${ht.accentColor}"></span></div>
          <span class="h2h-label">${m.label}</span>
          <div class="h2h-track right"><span style="width:${Math.min(100, m.a * 10)}%;background:${at.accentColor}"></span></div>
          <span class="h2h-val right${m.a > m.h ? ' lead' : ''}">${m.a.toFixed(1)}</span>
        </div>
      `
      )
      .join('');
  }

  public sync(snap: MatchHUDSnapshot): void {
    const isMenu = snap.phase === 'menu';
    const isShowcase = snap.phase === 'showcase';
    const isLineup = snap.phase === 'lineup';
    const isReplay = snap.phase === 'replay';
    const inMatch = !isMenu && !isShowcase && !isLineup && !isReplay;

    const homePhoneActive =
      snap.homePhoneActive || this.phoneBridge.getStatus().homePeerId !== null;
    this.menuEl.classList.toggle('hidden', !isMenu);
    this.showcaseBarEl.classList.toggle('hidden', !isShowcase);
    this.lineupBarEl.classList.toggle('hidden', !isLineup);
    this.replayHudEl.classList.toggle('hidden', !isReplay);
    if (snap.autoReplay !== this.autoReplayShown) {
      // Wipe the picture in the scoring team's colour when cutting to the replay and back
      if (snap.autoReplay || !isReplay) {
        const wipe = document.getElementById('replay-wipe')!;
        if (snap.autoReplay) wipe.style.setProperty('--wipe', snap.replay.clipAccent);
        wipe.classList.remove('run');
        void wipe.offsetWidth;
        wipe.classList.add('run');
      }
      this.autoReplayShown = snap.autoReplay;
      this.replayHudEl.classList.toggle('auto', snap.autoReplay);
    }
    this.hudEl.classList.toggle('hidden', !inMatch);
    if (!inMatch) {
      this.touchMoreMenuEl.classList.add('hidden');
      this.btnTouchMore.setAttribute('aria-expanded', 'false');
    }
    this.touchControls.setVisible(inMatch && !homePhoneActive);
    document.body.classList.toggle('has-home-phone', homePhoneActive);
    document.body.classList.toggle('in-match-mouse', inMatch && !this.touchControls.isActive() && !homePhoneActive && snap.mouseMode !== 'off');

    this.syncTutorial(snap, homePhoneActive);

    // Sync paused-match resume bar when returning to menu mid-game
    const mins = Math.floor(Math.max(0, snap.clockSec) / 60);
    const secs = Math.floor(Math.max(0, snap.clockSec) % 60);
    const clockStr = `${String(mins).padStart(2, '0')}:${String(secs).padStart(2, '0')}`;
    const pNames = ['1ST', '2ND', '3RD'];
    const periodStr = snap.shootout
      ? 'SO'
      : snap.period <= 3
        ? (pNames[snap.period - 1] ?? 'FINAL')
        : snap.period === 4
          ? 'OT'
          : `${snap.period - 3}OT`;
    const resumeSig = `${snap.canResumeMatch}|${snap.tutorial?.index ?? ''}|${snap.homeTeam.shortName}|${snap.awayTeam.shortName}|${snap.homeScore}|${snap.awayScore}|${periodStr}|${clockStr}|${snap.replay.available}|${snap.replay.goals.length}`;
    if (resumeSig !== this.lastResumeSig) {
      this.lastResumeSig = resumeSig;
      this.resumeBarEl.classList.toggle('hidden', !snap.canResumeMatch);
      if (snap.canResumeMatch) {
        this.resumeMetaEl.textContent = snap.tutorial
          ? `Tutorial · ${TUTORIAL_LESSONS[snap.tutorial.index].title}`
          : `${snap.homeTeam.shortName} ${snap.homeScore} – ${snap.awayScore} ${snap.awayTeam.shortName} · ${periodStr} ${clockStr}`;
        this.btnResumeReplay30.classList.toggle('hidden', !snap.replay.available);
        this.btnResumeReplayGoal.classList.toggle('hidden', snap.replay.goals.length === 0);
        this.btnPlayMatch.textContent = 'START NEW MATCH';
        this.btnPlayMatch.classList.remove('btn-primary');
        this.btnPlayMatch.classList.add('btn-secondary');
      } else {
        this.btnPlayMatch.textContent = 'DROP THE PUCK';
        this.btnPlayMatch.classList.add('btn-primary');
        this.btnPlayMatch.classList.remove('btn-secondary');
      }
    }

    // Hide scenic camera bar during live match, lineup inspector & replay so HUD stays clean
    const hideChrome = inMatch || isMenu || isLineup || isReplay;
    this.cameraBarEl?.classList.toggle('hidden-in-match', hideChrome);
    this.titleBadgeEl?.classList.toggle('hidden-in-match', hideChrome);
    document.body.classList.toggle('hide-atmosphere-compact', hideChrome);

    if (isReplay) {
      this.syncReplayHUD(snap);
      return;
    }

    if (!inMatch) return;

    const pl = snap.controlledSkater;
    const p2 = snap.awayControlledSkater;
    const coach = snap.homeTeam.coach;
    const plStam = pl ? Math.round(pl.stamina * 100) : 0;
    const plCd = pl ? (pl.skillActive ? 'A' : pl.skillCooldown <= 0.05 ? 'R' : pl.skillCooldown.toFixed(1)) : '';
    const p2Stam = p2 ? Math.round(p2.stamina * 100) : 0;
    const p2Cd = p2 ? (p2.skillActive ? 'A' : p2.skillCooldown <= 0.05 ? 'R' : p2.skillCooldown.toFixed(1)) : '';
    const coachPct = Math.floor(snap.homeCoachMeter);
    const activePenCeil = Math.ceil(Math.max(snap.homePenaltySec, snap.awayPenaltySec));
    const hudSig = `${snap.homeTeam.id}|${snap.awayTeam.id}|${snap.homeScore}|${snap.awayScore}|${clockStr}|${periodStr}|${snap.refStatusText}|${activePenCeil}|${snap.awayPenaltySec > snap.homePenaltySec ? 1 : 0}|${snap.delayedOffsideSide ?? ''}|${snap.delayedIcingSide ?? ''}|${snap.delayedPenaltySide ?? ''}|${snap.replay.available ? 1 : 0}|${snap.offsidesEnabled ? 1 : 0}|${snap.icingEnabled ? 1 : 0}|${snap.mouseMode}|${snap.cameraMode}|${snap.muted ? 1 : 0}|${snap.bannerVisible ? `${snap.bannerTitle}|${snap.bannerSub}|${snap.bannerColor}|${snap.phase}` : ''}|${pl?.number ?? 0}|${plStam}|${plCd}|${pl?.hasPuck ? 1 : 0}|${snap.awayHumanActive ? 1 : 0}|${p2?.number ?? 0}|${p2Stam}|${p2Cd}|${Math.floor(snap.awayCoachMeter)}|${coachPct}|${homePhoneActive ? 1 : 0}|${snap.goaliePull ?? ''}|${snap.readyTrick?.label ?? ''}|${snap.shootout ? `${snap.shootout.home}/${snap.shootout.away}` : ''}`;
    if (hudSig === this.lastHudSig) return;
    this.lastHudSig = hudSig;

    // Scorebug
    this.sbHomeName.textContent = snap.homeTeam.shortName;
    this.sbAwayName.textContent = snap.awayTeam.shortName;
    this.sbHomeScore.textContent = String(snap.homeScore);
    this.sbAwayScore.textContent = String(snap.awayScore);
    this.sbHomeSwatch.style.background = snap.homeTeam.primaryColor;
    this.sbAwaySwatch.style.background = snap.awayTeam.primaryColor;

    this.sbClock.textContent = clockStr;
    this.sbPeriod.textContent = periodStr;
    this.sbRefStatus.textContent = snap.shootout ? 'Shootout' : `Ref: ${snap.refStatusText}`;

    const activePen = Math.max(snap.homePenaltySec, snap.awayPenaltySec);
    if (snap.shootout) {
      const marks = (list: boolean[]) => list.map((goal) => (goal ? '●' : '○')).join('') || '–';
      this.sbPowerPlay.textContent = `${marks(snap.shootout.home)} | ${marks(snap.shootout.away)}`;
      this.sbPowerPlay.classList.remove('hidden');
    } else if (activePen > 0.1) {
      const ppSide = snap.awayPenaltySec > snap.homePenaltySec ? snap.homeTeam.shortName : snap.awayTeam.shortName;
      this.sbPowerPlay.textContent = `PP ${ppSide} ${Math.ceil(activePen)}s`;
      this.sbPowerPlay.classList.remove('hidden');
    } else {
      this.sbPowerPlay.classList.add('hidden');
    }

    if (snap.delayedOffsideSide) {
      const offSideName =
        snap.delayedOffsideSide === 'home' ? snap.homeTeam.shortName : snap.awayTeam.shortName;
      this.sbOffside.textContent = `DELAYED OFFSIDE · ${offSideName}`;
      this.sbOffside.classList.remove('hidden');
    } else if (snap.delayedIcingSide) {
      const icingSideName =
        snap.delayedIcingSide === 'home' ? snap.homeTeam.shortName : snap.awayTeam.shortName;
      this.sbOffside.textContent = `ICING · ${icingSideName}`;
      this.sbOffside.classList.remove('hidden');
    } else if (snap.delayedPenaltySide) {
      const penSideName =
        snap.delayedPenaltySide === 'home' ? snap.homeTeam.shortName : snap.awayTeam.shortName;
      this.sbOffside.textContent = `DELAYED PENALTY · ${penSideName}`;
      this.sbOffside.classList.remove('hidden');
    } else {
      this.sbOffside.classList.add('hidden');
    }

    const trickChip = document.getElementById('trick-chip')!;
    trickChip.classList.toggle('hidden', !snap.readyTrick);
    if (snap.readyTrick) {
      trickChip.style.setProperty('--trick', snap.readyTrick.color);
      document.getElementById('trick-chip-name')!.textContent = snap.readyTrick.label;
    }
    this.btnReplayHud.disabled = !snap.replay.available;
    this.btnOffsidesToggle.textContent = snap.offsidesEnabled ? 'Offsides: On' : 'Offsides: Off';
    this.btnOffsidesToggle.classList.toggle('is-active', snap.offsidesEnabled);
    this.btnTmOffsides.textContent = this.btnOffsidesToggle.textContent;
    this.btnTmOffsides.classList.toggle('is-active', snap.offsidesEnabled);
    this.btnIcingToggle.textContent = snap.icingEnabled ? 'Icing: On' : 'Icing: Off';
    this.btnIcingToggle.classList.toggle('is-active', snap.icingEnabled);
    this.btnTmIcing.textContent = this.btnIcingToggle.textContent;
    this.btnTmIcing.classList.toggle('is-active', snap.icingEnabled);
    this.btnMouseToggle.textContent =
      snap.mouseMode === 'steer'
        ? 'Mouse: Steer'
        : snap.mouseMode === 'aim'
          ? 'Mouse: Aim'
          : 'Mouse: Off';
    this.btnCamToggle.textContent = snap.cameraMode === 'action' ? 'Cam: End' : 'Cam: Side';
    this.btnTmCam.textContent = this.btnCamToggle.textContent;
    this.btnTmPhone.textContent = this.btnPhoneHud.textContent;
    this.btnMute.textContent = snap.muted ? '🔇' : '🔊';
    this.btnMute.setAttribute('aria-pressed', String(snap.muted));
    this.btnMute.setAttribute('aria-label', snap.muted ? 'Unmute audio' : 'Mute audio');

    for (const btn of this.goaliePullBtns) {
      btn.classList.toggle('hidden', !snap.goaliePull);
      btn.textContent = snap.goaliePull === 'pulled' ? 'Goalie: Out' : 'Pull Goalie';
      btn.classList.toggle('is-active', snap.goaliePull === 'pulled');
    }

    const hasMetaAlert =
      snap.shootout !== null ||
      activePen > 0.1 ||
      Boolean(snap.delayedOffsideSide) ||
      Boolean(snap.delayedIcingSide) ||
      Boolean(snap.delayedPenaltySide) ||
      (snap.refStatusText !== 'Watching Play' && snap.refStatusText !== 'No-Ref Chaos');
    this.sbMetaEl.classList.toggle('has-alert', hasMetaAlert);

    this.touchControls.updateHUD({
      skaterNum: pl?.number ?? 0,
      skaterName: pl?.name ?? '',
      stamina: pl ? pl.stamina * 100 : 100,
      hasPuck: Boolean(pl?.hasPuck),
      trickReady: snap.readyTrick !== null,
      skillName: pl?.skillName ?? 'Skill',
      skillCooldown: pl?.skillCooldown ?? 0,
      skillMaxCooldown: pl?.skillMaxCooldown ?? 1,
      skillActive: Boolean(pl?.skillActive),
      skillColor: pl?.skillColor ?? '#ffd466',
      coachMeter: snap.homeCoachMeter,
      spells: coach.spells.map((sp) => ({
        tier: sp.tier,
        name: sp.name,
        cost: sp.cost,
        color: sp.color,
        ready: snap.homeCoachMeter >= sp.cost,
      })),
    });

    // Banner (use sleek slim top toast during live play so center ice & goalie stay unobstructed!)
    this.bannerEl.classList.toggle('hidden', !snap.bannerVisible);
    const isMajorBanner =
      snap.phase === 'goal' || snap.phase === 'finished' || snap.phase === 'period_break';
    this.bannerEl.classList.toggle('banner-compact', !isMajorBanner);
    if (snap.bannerVisible) {
      this.bannerTitleEl.textContent = snap.bannerTitle;
      this.bannerTitleEl.style.color = snap.bannerColor;
      this.bannerSubEl.textContent = snap.bannerSub;
      this.goalReplayActionsEl.classList.toggle(
        'hidden',
        snap.phase !== 'goal' || !snap.replay.available
      );
      this.finishActionsEl.classList.toggle('hidden', snap.phase !== 'finished');
      const boxEl = document.getElementById('finish-boxscore');
      if (boxEl) {
        boxEl.classList.toggle('hidden', snap.phase !== 'finished');
        if (snap.phase === 'finished') {
          const hs = snap.stats.home;
          const as = snap.stats.away;
          const rows: [string, number, number][] = [
            ['SOG', hs.shots, as.shots],
            ['Saves', hs.saves, as.saves],
            ['Blocked', hs.blocks, as.blocks],
            ['Hits', hs.hits, as.hits],
            ['FO Won', hs.faceoffsWon, as.faceoffsWon],
            ['PP Goals', hs.ppGoals, as.ppGoals],
          ];
          boxEl.innerHTML = '';
          const hdr = document.createElement('div');
          hdr.className = 'bs-row bs-head';
          for (const txt of [snap.homeTeam.shortName, 'STAT', snap.awayTeam.shortName]) {
            const sp = document.createElement('span');
            sp.textContent = txt;
            hdr.appendChild(sp);
          }
          boxEl.appendChild(hdr);
          for (const [label, hv, av] of rows) {
            const row = document.createElement('div');
            row.className = 'bs-row';
            const l = document.createElement('b');
            l.textContent = String(hv);
            const m = document.createElement('span');
            m.textContent = label;
            const r = document.createElement('b');
            r.textContent = String(av);
            row.append(l, m, r);
            boxEl.appendChild(row);
          }
          for (const p of snap.topScorers) {
            const line = document.createElement('div');
            line.className = 'bs-scorer';
            line.textContent = `★ #${p.number} ${p.name} (${p.team}) · ${p.goals} G, ${p.assists} A`;
            boxEl.appendChild(line);
          }
        }
      }
      this.btnFinishReplay.classList.toggle('hidden', !snap.replay.available);
    }

    // Active Skater Card
    if (pl) {
      this.plNum.textContent = `#${pl.number}`;
      this.plName.textContent = pl.name;
      this.plRole.textContent = `${pl.role} · ${pl.archetype}`;
      this.plStaminaFill.style.width = `${Math.round(pl.stamina * 100)}%`;
      this.plSkillName.textContent = pl.skillName;
      this.plSkillBadge.title = pl.skillDesc;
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
      const plFill =
        pl.skillActive || pl.skillCooldown <= 0.05
          ? 1
          : Math.max(0, Math.min(1, 1 - pl.skillCooldown / Math.max(0.1, pl.skillMaxCooldown)));
      this.plSkillBadge.style.setProperty('--skill-fill', `${Math.round(plFill * 100)}%`);
      this.plSkillBadge.style.setProperty('--skill-color', pl.skillColor);
    }

    // P2 Away Skater Card (2P Couch Mode)
    this.p2CardEl.classList.toggle('hidden', !snap.awayHumanActive || !p2);
    if (snap.awayHumanActive && p2) {
      this.p2Num.textContent = `#${p2.number}`;
      this.p2Name.textContent = p2.name;
      this.p2Role.textContent = `${p2.role} · ${p2.archetype}`;
      this.p2StaminaFill.style.width = `${Math.round(p2.stamina * 100)}%`;
      this.p2SkillName.textContent = p2.skillName;
      this.p2SkillBadge.title = p2.skillDesc;
      this.p2CoachPct.textContent = `${Math.floor(snap.awayCoachMeter)}%`;
      if (p2.skillActive) {
        this.p2SkillStatus.textContent = 'ACTIVE!';
        this.p2SkillBadge.classList.add('ready');
      } else if (p2.skillCooldown <= 0.05) {
        this.p2SkillStatus.textContent = 'READY';
        this.p2SkillBadge.classList.add('ready');
      } else {
        this.p2SkillStatus.textContent = `${p2.skillCooldown.toFixed(1)}s`;
        this.p2SkillBadge.classList.remove('ready');
      }
      this.p2SkillBadge.style.borderColor =
        p2.skillCooldown <= 0.05 || p2.skillActive ? p2.skillColor : 'rgba(255, 118, 168, 0.25)';
    }

    // Coach Meter & 3 Spells (build inner DOM once per team change — zero per-frame innerHTML!)
    this.coachNameEl.textContent = `${coach.name}`;
    this.coachMeterFill.style.width = `${Math.round(snap.homeCoachMeter)}%`;
    this.coachMeterPct.textContent = `${coachPct}%`;

    const teamChanged = this.lastCoachTeamId !== snap.homeTeam.id;
    if (teamChanged) this.lastCoachTeamId = snap.homeTeam.id;
    coach.spells.forEach((sp, idx) => {
      const btn = this.spellBtns[idx];
      if (!btn) return;
      if (teamChanged) {
        btn.textContent = '';
        const keycap = document.createElement('span');
        keycap.className = 'keycap';
        keycap.textContent = String(sp.tier);
        const label = document.createElement('span');
        label.className = 'sp-label';
        label.textContent = sp.name;
        const cost = document.createElement('span');
        cost.className = 'sp-cost';
        cost.textContent = `${sp.cost}%`;
        btn.append(keycap, label, cost);
        btn.title = `${sp.name} (${sp.cost}%): ${sp.shortDesc}`;
      }
      const ready = snap.homeCoachMeter >= sp.cost;
      btn.classList.toggle('ready', ready);
      btn.style.borderColor = ready ? sp.color : 'rgba(164,212,255,0.15)';
    });
  }

  private formatReplayTime(sec: number): string {
    const clamped = Math.max(0, sec);
    const m = Math.floor(clamped / 60);
    const s = Math.floor(clamped % 60);
    const tenths = Math.floor((clamped * 10) % 10);
    return `${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')}.${tenths}`;
  }

  private async startReplayVideoExport(): Promise<void> {
    if (this.replayExportAbort || !this.replayExportHooks) return;
    const trim = this.controller.replay.getTrimState();
    const abort = new AbortController();
    this.replayExportAbort = abort;

    if (this.exportHideTimer !== null) {
      clearTimeout(this.exportHideTimer);
      this.exportHideTimer = null;
    }
    this.rpExportBtn.disabled = true;
    this.rpExportProgressEl.classList.remove('hidden');
    this.rpExportFillEl.style.width = '2%';
    this.rpExportStatusEl.textContent = 'Preparing 720p MP4 encoder…';

    try {
      const { exportReplayClipToMP4 } = await import('../game/ReplayExporter');
      const result = await exportReplayClipToMP4(this.replayExportHooks, {
        trimStartSec: trim.startSec,
        trimEndSec: trim.endSec,
        speed: trim.speed,
        clipTitle: trim.clipTitle,
        signal: abort.signal,
        onProgress: (p) => {
          this.rpExportFillEl.style.width = `${p.percent}%`;
          this.rpExportStatusEl.textContent = p.statusText;
        },
      });
      this.rpExportFillEl.style.width = '100%';
      this.rpExportStatusEl.textContent = `Saved ${result.ext.toUpperCase()} (${(result.sizeBytes / (1024 * 1024)).toFixed(1)} MB)`;
      this.exportHideTimer = window.setTimeout(() => {
        this.exportHideTimer = null;
        if (!this.replayExportAbort) {
          this.rpExportProgressEl.classList.add('hidden');
        }
      }, 2800);
    } catch (err) {
      const isAbort = err instanceof DOMException && err.name === 'AbortError';
      if (isAbort) {
        this.rpExportProgressEl.classList.add('hidden');
      } else {
        this.rpExportStatusEl.textContent =
          err instanceof Error ? err.message : 'Replay export failed.';
        this.exportHideTimer = window.setTimeout(() => {
          this.exportHideTimer = null;
          if (!this.replayExportAbort) {
            this.rpExportProgressEl.classList.add('hidden');
          }
        }, 4000);
      }
    } finally {
      this.replayExportAbort = null;
      this.rpExportBtn.disabled = false;
    }
  }

  private syncReplayHUD(snap: MatchHUDSnapshot): void {
    const rp = snap.replay;
    this.lastReplayDuration = Math.max(0.05, rp.durationSec);
    this.lastReplayPlayhead = rp.playheadSec;

    const rMins = Math.floor(Math.max(0, rp.recordedClockSec) / 60);
    const rSecs = Math.floor(Math.max(0, rp.recordedClockSec) % 60);
    const metaSig = `${rp.clipTitle}|${rp.clipAccent}|${rp.clipSubtitle}|${rp.recordedHomeScore}|${rp.recordedAwayScore}|${rp.recordedPeriod}|${rMins}:${rSecs}`;
    if (metaSig !== this.lastReplayMetaSig) {
      this.lastReplayMetaSig = metaSig;
      this.rpTitleEl.textContent = rp.clipTitle;
      this.rpTitleEl.style.color = rp.clipAccent;
      this.rpSubEl.textContent = rp.clipSubtitle;
      const pNames = ['1ST', '2ND', '3RD'];
      const rPer =
        rp.recordedPeriod <= 3
          ? (pNames[rp.recordedPeriod - 1] ?? 'FINAL')
          : rp.recordedPeriod === 4
            ? 'OT'
            : `${rp.recordedPeriod - 3}OT`;
      this.rpScoreEl.textContent = `${snap.homeTeam.shortName} ${rp.recordedHomeScore} – ${rp.recordedAwayScore} ${snap.awayTeam.shortName} · ${rPer} ${String(rMins).padStart(2, '0')}:${String(rSecs).padStart(2, '0')}`;
    }

    const curText = this.formatReplayTime(rp.playheadSec);
    const durText = this.formatReplayTime(rp.durationSec);
    const fracVal = Math.round(Math.max(0, Math.min(1, rp.playheadSec / this.lastReplayDuration)) * 1000);
    const timeSig = `${curText}|${durText}|${fracVal}|${this.isScrubbingReplay ? 1 : 0}`;
    if (timeSig !== this.lastReplayTimeSig) {
      this.lastReplayTimeSig = timeSig;
      this.rpTimeCurEl.textContent = curText;
      this.rpTimeDurEl.textContent = durText;
      if (!this.isScrubbingReplay) {
        this.rpScrubberEl.value = String(fracVal);
      }
    }

    // Update draggable trim markers & active trim highlight window only when changed
    const trimSig = `${rp.trimStartSec.toFixed(2)}|${rp.trimEndSec.toFixed(2)}|${this.lastReplayDuration.toFixed(2)}|${rp.speed}|${rp.goalMarkerSec?.toFixed(2) ?? 'n'}|${this.replayExportHooks ? 1 : 0}`;
    if (trimSig !== this.lastReplayTrimSig) {
      this.lastReplayTrimSig = trimSig;
      const inPct = Math.max(0, Math.min(100, (rp.trimStartSec / this.lastReplayDuration) * 100));
      const outPct = Math.max(inPct, Math.min(100, (rp.trimEndSec / this.lastReplayDuration) * 100));
      this.rpTrimDimLeftEl.style.width = `${inPct}%`;
      this.rpTrimDimRightEl.style.width = `${100 - outPct}%`;
      this.rpTrimWindowEl.style.left = `${inPct}%`;
      this.rpTrimWindowEl.style.width = `${Math.max(0.5, outPct - inPct)}%`;
      this.rpTrimInEl.style.left = `${inPct}%`;
      this.rpTrimOutEl.style.left = `${outPct}%`;

      const spanSec = Math.max(0.1, rp.trimEndSec - rp.trimStartSec);
      const outVideoSec = spanSec / Math.max(0.25, rp.speed);
      const speedNote = rp.speed !== 1 ? ` → ${outVideoSec.toFixed(1)}s @ ${rp.speed}×` : '';
      this.rpTrimSummaryEl.textContent = `${this.formatReplayTime(rp.trimStartSec)} – ${this.formatReplayTime(rp.trimEndSec)} (${spanSec.toFixed(1)}s${speedNote})`;
      this.rpExportBtn.classList.toggle('hidden', this.replayExportHooks === null);

      if (rp.goalMarkerSec !== null && rp.durationSec > 0.05) {
        const pct = Math.max(0, Math.min(100, (rp.goalMarkerSec / rp.durationSec) * 100));
        this.rpGoalMarkerEl.style.left = `${pct}%`;
        this.rpGoalMarkerEl.classList.remove('hidden');
      } else {
        this.rpGoalMarkerEl.classList.add('hidden');
      }
    }

    const controlsSig = `${rp.playing ? 1 : 0}|${rp.cameraMode}|${rp.speed}`;
    if (controlsSig !== this.lastReplayControlsSig) {
      this.lastReplayControlsSig = controlsSig;
      this.rpPlayBtn.textContent = rp.playing ? '⏸ Pause' : '▶ Play';
      for (const btn of this.rpCamBtns) {
        btn.classList.toggle('active', btn.dataset.rcam === rp.cameraMode);
      }
      this.rpFreeOrbitHintEl.classList.toggle('hidden', rp.cameraMode !== 'free_orbit');
      for (const btn of this.rpSpeedBtns) {
        btn.classList.toggle('active', Number(btn.dataset.rspeed) === rp.speed);
      }
    }

    // Rebuild clip switcher pills only when clip list or active clip changes
    const clipsSig = `${rp.clipKey}|${Math.round(rp.rollingDurationSec)}|${rp.goals.map((g) => `${g.id}:${g.shortLabel}`).join(',')}`;
    if (clipsSig !== this.lastReplayClipsSig) {
      this.lastReplayClipsSig = clipsSig;
      this.rpClipsEl.innerHTML = '';

      const last30Btn = document.createElement('button');
      last30Btn.className = `rp-clip-pill${rp.clipKey === 'last30' ? ' active' : ''}`;
      last30Btn.textContent = `⏱ Last ${Math.min(30, Math.max(1, Math.round(rp.rollingDurationSec)))}s`;
      last30Btn.addEventListener('click', () => {
        this.controller.startReplayLast30(this.controller.replay.getCameraMode());
      });
      this.rpClipsEl.appendChild(last30Btn);

      for (const g of rp.goals) {
        const btn = document.createElement('button');
        btn.className = `rp-clip-pill goal-clip${rp.clipKey === `goal:${g.id}` ? ' active' : ''}`;
        btn.title = g.label;
        const dot = document.createElement('span');
        dot.className = 'rp-goal-dot';
        dot.style.background = g.teamColor;
        btn.append(dot, document.createTextNode(g.shortLabel));
        btn.addEventListener('click', () => {
          this.controller.startGoalReplay(g.id, this.controller.replay.getCameraMode());
        });
        this.rpClipsEl.appendChild(btn);
      }
    }
  }
}
