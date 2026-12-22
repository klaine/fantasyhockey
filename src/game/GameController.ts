import type { ActionKind, SkatingPose } from '../visuals/SkatingPose';
import * as THREE from 'three';
import { MATCH_CONFIG, RINK_DIMENSIONS } from '../config/settings';
import type { ArenaModifierId } from '../config/modifiers';
import { TEAMS, type TeamId, type TeamSpec } from '../config/teams';
import type { CameraRig } from '../core/CameraRig';
import type { RinkHandle } from '../world/Rink';
import { showInIce } from '../world/IceSurface';
import type { CrowdSystem } from '../visuals/CrowdSystem';
import { RinkMarkers } from '../visuals/RinkMarkers';
import { LineupGallery, type LineupFocusId, type LineupPoseId } from '../visuals/LineupGallery';
import { SoundEngine } from '../audio/SoundEngine';
import { InputManager, RemotePlayerInput, type MouseControlMode, type PlayerInputFrame } from './InputManager';
import type { ControllerSide, RemoteInputState } from '../controller/protocol';
import { Puck } from './Puck';
import { Skater, type TrickType } from './Skater';
import { TRICK_SHOTS, fumbleChance, pickAiTrick, type TrickShot } from './TrickShots';
import { Faceoff } from './Faceoff';
import { Goalie, OFF_ICE_Y, OFF_ICE_Z } from './Goalie';
import { Shootout } from './Shootout';
import { Tutorial, type TutorialEvent } from './Tutorial';
import { Referee, type FoulKind } from './Referee';
import { CoachManager } from './CoachManager';
import { HazardsAndVFX } from './HazardsAndVFX';
import { ArenaModifiers } from './ArenaModifiers';
import { AIController, type AIDecision } from './AIController';
import {
  applyBobble,
  cleanReceptionChance,
  computeScreen,
  LOOSE_BLADE_MARGIN, STICK_ON_PUCK,
  looseReach,
  resolveShotTraffic,
} from './PuckContact';
import {
  ReplayManager,
  type ReplayCameraMode,
  type ReplayHUDSnapshot,
  type ReplaySpeed,
} from './ReplayManager';
import {
  getBlueLineX,
  getGoalLineX,
  getNeutralFaceoffDotX,
  hasPuckExitedAttackZone,
  hasSkaterTaggedUp,
  isNearBoards,
  isPuckEnteringAttackZone,
  isSkaterInAttackZone,
  resolveRinkBounds,
  resolveSkaterGoalCageCollision,
  setStickBoundShape,
  type GoalCheckResult,
  type StickObstacle,
} from './Physics';

export type MatchPhase =
  | 'menu'
  | 'showcase'
  | 'lineup'
  | 'replay'
  | 'faceoff'
  | 'playing'
  | 'goal'
  | 'period_break'
  | 'finished';
type ResumableMatchPhase = 'faceoff' | 'playing' | 'goal' | 'period_break';
export type DifficultyLevel = 'rookie' | 'pro' | 'legend';

/** Long enough to enjoy the celebration, and for the replay clip to finish recording. */
const AUTO_REPLAY_DELAY_SEC = 2.6;

export interface MatchSettings {
  homeTeamId: TeamId;
  awayTeamId: TeamId;
  difficulty: DifficultyLevel;
  rulesEnabled: boolean; // true = Lapland League Rules (Ref calls tripping/boarding), false = No-Ref Chaos
  offsidesEnabled: boolean; // true = Blue-line offsides are ruled & AI stays onside
  icingEnabled: boolean; // true = Icing whistle on untouched clears from behind center red line
  periodDurationSec: number;
  homeModifierId: ArenaModifierId;
  awayModifierId: ArenaModifierId;
}

export interface SkaterHUDSnapshot {
  name: string;
  number: number;
  role: string;
  archetype: string;
  stamina: number;
  skillName: string;
  skillDesc: string;
  skillCooldown: number;
  skillMaxCooldown: number;
  skillActive: boolean;
  skillColor: string;
  hasPuck: boolean;
}

export interface TeamBoxscore {
  /** Shots on goal: saves by the other goalie plus goals. */
  shots: number;
  /** Every shot taken, including wide and blocked ones. */
  attempts: number;
  blocks: number;
  saves: number;
  hits: number;
  faceoffsWon: number;
  ppGoals: number;
}

export interface MatchHUDSnapshot {
  /** The current replay started by itself and ends by itself. */
  autoReplay: boolean;
  /** Trick shot that a tap on Shoot would give right now. */
  readyTrick: { label: string; color: string } | null;
  phase: MatchPhase;
  canResumeMatch: boolean;
  homeTeam: TeamSpec;
  awayTeam: TeamSpec;
  homeScore: number;
  awayScore: number;
  period: number;
  clockSec: number;
  homePenaltySec: number;
  awayPenaltySec: number;
  controlledSkater: SkaterHUDSnapshot | null;
  homePhoneActive: boolean;
  awayHumanActive: boolean;
  awayControlledSkater: SkaterHUDSnapshot | null;
  homeCoachMeter: number;
  awayCoachMeter: number;
  bannerTitle: string;
  bannerSub: string;
  bannerColor: string;
  bannerVisible: boolean;
  cameraMode: 'broadcast' | 'action' | 'off';
  mouseMode: MouseControlMode;
  muted: boolean;
  offsidesEnabled: boolean;
  icingEnabled: boolean;
  delayedPenaltySide: 'home' | 'away' | null;
  delayedOffsideSide: 'home' | 'away' | null;
  delayedIcingSide: 'home' | 'away' | null;
  refStatusText: string;
  /** Attempts so far (true = goal) while a shootout is on. */
  shootout: { home: boolean[]; away: boolean[] } | null;
  tutorial: {
    index: number;
    count: number;
    goal: number;
    state: 'active' | 'passed' | 'complete';
    hint: string;
  } | null;
  /** Home may pull the goalie now: trailing in the last period. 'pulled' once they have. */
  goaliePull: 'available' | 'pulled' | null;
  /** Best three players by points, once the match is over. */
  topScorers: { name: string; number: number; team: string; goals: number; assists: number }[];
  stats: { home: TeamBoxscore; away: TeamBoxscore };
  replay: ReplayHUDSnapshot;
}

/** Time a shooter has to finish a shootout attempt. */
const SHOOTOUT_ATTEMPT_SEC = 12;
/** A hit on a player who had the puck this recently is still a fair check. */
const INTERFERENCE_GRACE_SEC = 0.9;

export class GameController {
  public readonly group = new THREE.Group();
  public readonly sound = new SoundEngine();
  /** Show each goal again before the next faceoff. */
  public autoReplayEnabled = true;
  private autoReplay: { goalAt: number; end: number; age: number; cut: boolean } | null = null;
  private replayGoalId: number | null = null;
  private goalScorer: Skater | null = null;
  /** A goalie is harder to fool with the trick they have just seen. */
  private readonly lastTrick: Record<'home' | 'away', TrickShot | null> = { home: null, away: null };
  private skipHeld = false;
  private freezeLeft = 0;
  /** Counted for tuning. */
  private trickShots = 0;
  private trickFumbles = 0;
  private trickGoals = 0;
  private slowLeft = 0;
  private freezeCooldown = 0;
  private ambienceTimer = 0;
  private readonly strideHalf = new WeakMap<SkatingPose, number>();
  public readonly input: InputManager;
  public readonly awayInput = new RemotePlayerInput();
  public readonly coachManager = new CoachManager();
  public readonly hazards = new HazardsAndVFX();
  public readonly arenaModifiers = new ArenaModifiers();
  private readonly replayHazards = new HazardsAndVFX();
  public readonly replay = new ReplayManager();

  private readonly puck = new Puck();
  private readonly referee = new Referee();
  private readonly markers = new RinkMarkers('home');
  private readonly awayMarkers = new RinkMarkers('away');
  private readonly lineupGallery = new LineupGallery();
  private readonly ai = new AIController();

  private readonly rink: RinkHandle;
  private readonly cameraRig: CameraRig;
  private readonly crowd: CrowdSystem;

  private homeTeam: TeamSpec = TEAMS.santa;
  private awayTeam: TeamSpec = TEAMS.trolls;
  private settings: MatchSettings = {
    homeTeamId: 'santa',
    awayTeamId: 'trolls',
    difficulty: 'pro',
    rulesEnabled: true,
    offsidesEnabled: true,
    icingEnabled: true,
    periodDurationSec: MATCH_CONFIG.periodDurationSec,
    homeModifierId: 'none',
    awayModifierId: 'none',
  };

  private homeSkaters: Skater[] = [];
  private awaySkaters: Skater[] = [];
  /** Everyone built for this match, reserves last. `homeSkaters`/`awaySkaters` are the ones taking part right now. */
  private homeRoster: Skater[] = [];
  private awayRoster: Skater[] = [];
  private readonly pullWanted = { home: false, away: false };
  private readonly faceoff = new Faceoff();
  private shootout: Shootout | null = null;
  private tutorial: Tutorial | null = null;
  private lastShotSlap = false;
  public assists = 0;
  private playClock = 0;
  /** When each skater last had the puck, on `playClock`. */
  private readonly lastCarried = new Map<string, number>();
  /** Latest skaters to control the puck in the current possession, newest last; the source of assists. */
  private touchChain: Skater[] = [];
  private readonly points = new Map<Skater, { goals: number; assists: number }>();
  private homeGoalie!: Goalie;
  private awayGoalie!: Goalie;
  private controlledSkater!: Skater;
  private awayControlledSkater!: Skater;
  private readonly actorsGroup = new THREE.Group();

  public phase: MatchPhase = 'menu';
  /** Hands the home team to the AI as well (AI-vs-AI). Used by `npm run simulate` to tune gameplay from data. */
  public autoPlay = false;
  public onHapticEvent: ((kind: 'goal' | 'hit' | 'whistle') => void) | null = null;
  public onRinkGeometryChanged: (() => void) | null = null;
  /** Fresh ice for a new match, or a sweep from end to end between periods. */
  public onIceResurfaced: ((sweeping: boolean) => void) | null = null;
  private sprayTick = 0;
  private readonly bladeTrace = new WeakMap<SkatingPose, [THREE.Vector3, THREE.Vector3]>();
  private readonly tmpFootL = new THREE.Vector3();
  private readonly tmpFootR = new THREE.Vector3();
  private readonly crowding: number[] = [];
  public onHomeTeamChanged: ((teamId: TeamId) => void) | null = null;
  private pausedPhase: ResumableMatchPhase | null = null;
  private pausedCameraMode: 'broadcast' | 'action' = 'broadcast';
  private replayReturnPhase: MatchPhase = 'playing';
  private replayReturnCamMode: 'broadcast' | 'action' | 'off' = 'broadcast';
  private homeScore = 0;
  private awayScore = 0;
  private readonly boxscore: { home: TeamBoxscore; away: TeamBoxscore } = {
    home: { shots: 0, attempts: 0, blocks: 0, saves: 0, hits: 0, faceoffsWon: 0, ppGoals: 0 },
    away: { shots: 0, attempts: 0, blocks: 0, saves: 0, hits: 0, faceoffsWon: 0, ppGoals: 0 },
  };
  private period = 1;
  private clockSec = MATCH_CONFIG.periodDurationSec;
  private phaseTimer = 0;
  private faceoffDot = new THREE.Vector2(0, 0);

  private bannerTitle = '';
  private bannerSub = '';
  private bannerColor = '#ffd466';
  private bannerTimer = 0;

  private scoreboardDirty = true;
  private lastScoreboardSec = -1;
  private aiCoachThinkTimer = 4;

  // Blue-line offside tracking state
  private puckInAttackZone: Record<'home' | 'away', boolean> = { home: false, away: false };
  private delayedOffsideSide: 'home' | 'away' | null = null;
  private ownerWasOffsideAtPickup = false;
  private pendingIcing: { side: 'home' | 'away'; originZ: number } | null = null;

  // Brief one-timer shot-release buffer so slightly early releases execute on arrival
  private oneTimerBuffer: Record<'home' | 'away', { timer: number; aimX: number; aimZ: number; mouseX: number; mouseZ: number; useMouse: boolean }> = {
    home: { timer: 0, aimX: 0, aimZ: 0, mouseX: 0, mouseZ: 0, useMouse: false },
    away: { timer: 0, aimX: 0, aimZ: 0, mouseX: 0, mouseZ: 0, useMouse: false },
  };

  /** Receptions that got away; reported by `npm run simulate`. */
  public dumps = 0;
  public goaliePulls = 0;
  public readonly bobbles = { target: 0, friendly: 0, loose: 0 };
  private readonly tmpVec = new THREE.Vector3();
  private readonly tmpVec2 = new THREE.Vector3();
  private readonly puckStepStart = new THREE.Vector3();
  private readonly tmpAvoid = new THREE.Vector2();
  private readonly stickObstacles: StickObstacle[] = [];
  private homePhoneConnected = false;
  private lastIsPortrait = typeof window !== 'undefined' ? window.innerHeight > window.innerWidth : false;

  constructor(
    rink: RinkHandle,
    cameraRig: CameraRig,
    crowd: CrowdSystem,
    canvas: HTMLCanvasElement,
    camera: THREE.PerspectiveCamera
  ) {
    this.rink = rink;
    this.cameraRig = cameraRig;
    this.crowd = crowd;
    this.input = new InputManager(canvas, camera);

    this.awayMarkers.setVisible(false);
    this.replayHazards.group.visible = false;
    this.hazards.eventRecorder = (ev) => {
      if (this.isActiveMatchPhase(this.phase)) {
        this.replay.recordVfxEvent(ev);
      }
    };
    this.group.add(
      this.actorsGroup,
      this.puck.group,
      this.referee.group,
      this.coachManager.group,
      this.hazards.group,
      this.arenaModifiers.group,
      this.replayHazards.group,
      this.markers.group,
      this.awayMarkers.group,
      this.lineupGallery.group
    );

    // Pre-populate the ice with a lively initial lineup visible behind the main menu!
    showInIce(this.puck.group);
    showInIce(this.referee.group);
    this.buildMatchEntities(this.settings);
    this.setPhase('menu');

    const syncOrientationCamera = () => {
      const isPortrait = window.innerHeight > window.innerWidth;
      if (isPortrait === this.lastIsPortrait) return;
      this.lastIsPortrait = isPortrait;
      const inMatch =
        this.phase !== 'menu' &&
        this.phase !== 'showcase' &&
        this.phase !== 'lineup' &&
        this.phase !== 'replay';
      if (inMatch) {
        this.cameraRig.setMatchCameraMode(isPortrait ? 'action' : 'broadcast');
      } else if (this.pausedPhase !== null) {
        this.pausedCameraMode = isPortrait ? 'action' : 'broadcast';
      }
    };
    window.addEventListener('resize', syncOrientationCamera);
    window.addEventListener('orientationchange', syncOrientationCamera);
  }

  private getPreferredMatchCamera(): 'broadcast' | 'action' {
    return window.innerHeight > window.innerWidth ? 'action' : 'broadcast';
  }

  public getSettings(): MatchSettings {
    return { ...this.settings };
  }

  public startMatch(newSettings: MatchSettings): void {
    this.sound.unlock();
    this.pausedPhase = null;
    this.pausedCameraMode = 'broadcast';
    this.replay.clearMatchHistory();
    this.settings = { ...newSettings };
    this.homeScore = 0;
    this.awayScore = 0;
    this.boxscore.home = { shots: 0, attempts: 0, blocks: 0, saves: 0, hits: 0, faceoffsWon: 0, ppGoals: 0 };
    this.boxscore.away = { shots: 0, attempts: 0, blocks: 0, saves: 0, hits: 0, faceoffsWon: 0, ppGoals: 0 };
    this.period = 1;
    this.onIceResurfaced?.(false);
    this.clockSec = this.settings.periodDurationSec;
    this.aiCoachThinkTimer = 4;
    this.crowd.resetMood();
    this.lastTrick.home = this.lastTrick.away = null;
    this.autoReplay = null;
    this.replayGoalId = null;
    this.goalScorer = null;
    this.referee.resetMatchState();
    this.buildMatchEntities(this.settings);
    this.setMatchActorsVisible(true);
    this.lineupGallery.setVisible(false);
    this.rink.setPropsVisible(false);
    this.markers.setVisible(true);
    this.awayMarkers.setVisible(this.awayInput.isConnected());
    this.lastIsPortrait = window.innerHeight > window.innerWidth;
    this.cameraRig.setMatchCameraMode(this.getPreferredMatchCamera());
    this.input.resetTransientState();
    this.awayInput.resetTransientState();
    this.input.enabled = true;
    this.awayInput.enabled = true;
    const modText = this.arenaModifiers.getActiveBannerText();
    this.startFaceoff(
      0,
      0,
      `${this.homeTeam.shortName} vs ${this.awayTeam.shortName}`,
      modText ? `1ST PERIOD · ${modText}` : '1ST PERIOD FACEOFF'
    );
  }

  /** Starts the hands-on lessons at `index`, with the chosen teams and no referee. */
  public startTutorial(index: number, homeTeamId: TeamId, awayTeamId: TeamId): void {
    this.startMatch({
      homeTeamId,
      awayTeamId,
      difficulty: 'rookie',
      rulesEnabled: false,
      offsidesEnabled: false,
      icingEnabled: false,
      periodDurationSec: MATCH_CONFIG.periodDurationSec,
      homeModifierId: 'none',
      awayModifierId: 'none',
    });
    this.tutorial = new Tutorial(index);
    this.group.add(this.tutorial.gate);
    this.setupDrill();
  }

  public goToLesson(index: number): void {
    if (!this.tutorial || !this.isActiveMatchPhase(this.phase)) return;
    this.tutorial.goTo(index);
    this.setupDrill();
  }

  public exitTutorial(): void {
    this.tutorial?.dispose();
    this.tutorial = null;
    this.openMenu();
    this.pausedPhase = null;
  }

  /** Live-previews the selected home team's surrounding arena theme on the main menu. */
  public previewHomeTeam(teamId: TeamId): void {
    this.onHomeTeamChanged?.(teamId);
  }

  /** Live-previews selected arena modifiers on the background rink while on the main menu. */
  public previewArenaModifiers(homeModId: ArenaModifierId, awayModId: ArenaModifierId): void {
    const changed = this.arenaModifiers.configure(homeModId, awayModId);
    const shape = this.arenaModifiers.getActiveShape();
    this.rink.applyRinkShape(shape);
    setStickBoundShape(shape);
    if (changed) {
      this.onRinkGeometryChanged?.();
    }
  }

  public enterShowcaseMode(): void {
    this.setMatchActorsVisible(true);
    this.lineupGallery.setVisible(false);
    this.setPhase('showcase');
    this.input.enabled = false;
    this.awayInput.enabled = false;
    this.markers.setVisible(false);
    this.awayMarkers.setVisible(false);
    this.cameraRig.goToPreset('overview');
  }

  public enterLineupMode(initialFocus: LineupFocusId = 'all'): void {
    this.setMatchActorsVisible(false);
    this.rink.setPropsVisible(false);
    this.lineupGallery.setVisible(true);
    this.setPhase('lineup');
    this.input.enabled = false;
    this.awayInput.enabled = false;
    this.markers.setVisible(false);
    this.awayMarkers.setVisible(false);
    this.focusLineup(initialFocus);
  }

  public focusLineup(focus: LineupFocusId): void {
    const cam = this.lineupGallery.getFocusCamera(focus);
    this.cameraRig.transitionTo(cam.pos, cam.target, cam.fov);
  }

  public setLineupPose(pose: LineupPoseId): void {
    this.lineupGallery.setPose(pose);
  }

  private isActiveMatchPhase(phase: MatchPhase): phase is ResumableMatchPhase {
    return (
      phase === 'faceoff' ||
      phase === 'playing' ||
      phase === 'goal' ||
      phase === 'period_break'
    );
  }

  public canResumeMatch(): boolean {
    return this.pausedPhase !== null;
  }

  public resumeMatch(): void {
    if (!this.pausedPhase) return;
    const nextPhase = this.pausedPhase;
    this.pausedPhase = null;
    this.sound.unlock();
    this.setMatchActorsVisible(true);
    this.lineupGallery.setVisible(false);
    this.rink.setPropsVisible(false);
    this.markers.setVisible(true);
    this.awayMarkers.setVisible(this.awayInput.isConnected());
    this.cameraRig.setMatchCameraMode(this.pausedCameraMode);
    this.input.resetTransientState();
    this.awayInput.resetTransientState();
    this.input.enabled = true;
    this.awayInput.enabled = true;
    this.setPhase(nextPhase);
  }

  public openMenu(): void {
    if (this.phase === 'replay') {
      this.autoReplay = null;
      this.cleanupReplayVisuals();
    } else if (this.isActiveMatchPhase(this.phase)) {
      this.pausedPhase = this.phase;
      const curCam = this.cameraRig.getMatchCameraMode();
      this.pausedCameraMode = curCam === 'action' ? 'action' : 'broadcast';
    } else if (this.phase === 'finished') {
      this.pausedPhase = null;
    }
    this.setMatchActorsVisible(true);
    this.lineupGallery.setVisible(false);
    this.setPhase('menu');
    this.input.enabled = false;
    this.awayInput.enabled = false;
    this.markers.setVisible(false);
    this.awayMarkers.setVisible(false);
    this.cameraRig.goToPreset('overview');
  }

  public startReplayLast30(initialCam?: ReplayCameraMode): boolean {
    const started = this.replay.startLast30Replay(initialCam);
    return this.enterReplayCommon(started);
  }

  public startGoalReplay(goalId?: number, initialCam: ReplayCameraMode = 'puck_cam'): boolean {
    const targetId = goalId ?? this.replay.getLatestGoalId();
    if (targetId === null) return this.startReplayLast30(initialCam);
    const started = this.replay.startGoalReplay(targetId, initialCam);
    return this.enterReplayCommon(started);
  }

  /** Slows game time for a moment around big hits and goals. Returns the time the match should advance. */
  public warpTime(delta: number): number {
    if (this.phase !== 'playing' && this.phase !== 'goal') {
      this.freezeLeft = this.slowLeft = 0;
      return delta;
    }
    this.freezeCooldown = Math.max(0, this.freezeCooldown - delta);
    const frozen = Math.min(this.freezeLeft, delta);
    this.freezeLeft -= frozen;
    const slow = Math.min(this.slowLeft, delta - frozen);
    this.slowLeft -= slow;
    return frozen * 0.05 + slow * 0.35 + (delta - frozen - slow);
  }

  /** Freeze and camera jolt for a hit, 0..1. */
  private feelImpact(strength: number): void {
    this.cameraRig.punch(0.35 + strength * 0.65);
    if (this.freezeCooldown > 0) return;
    this.freezeLeft = 0.045 + strength * 0.06;
    this.freezeCooldown = 0.8;
  }

  /** Shows the goal again from two angles. Any button skips it. */
  private startAutoReplay(): boolean {
    const id = this.replayGoalId;
    this.replayGoalId = null;
    if (id === null || !this.autoReplayEnabled || !this.startGoalReplay(id, 'puck_cam')) return false;
    const goalAt = this.replay.getGoalMetas().find((g) => g.id === id)?.goalTimeOffset ?? 0;
    const end = goalAt + 0.9;
    this.replay.playOnce(goalAt - 3, end);
    this.replay.setSpeed(1);
    this.autoReplay = { goalAt, end: this.replay.getTrimState().endSec, age: 0, cut: false };
    this.phaseTimer = 0;
    return true;
  }

  private stepAutoReplay(delta: number): void {
    const auto = this.autoReplay;
    if (!auto) return;
    auto.age += delta;
    const at = this.replay.getTrimState().playheadSec;
    if (!auto.cut && at >= auto.goalAt - 1) {
      auto.cut = true;
      this.replay.setSpeed(0.5);
      this.setReplayCamera('goal_cam');
    }
    if (at >= auto.end - 0.001 || auto.age > 12) this.exitReplay();
  }

  /** Leaves an automatic replay early; ignores presses left over from the goal itself. */
  public skipAutoReplay(): void {
    if (this.autoReplay && this.autoReplay.age > 0.4) this.exitReplay();
  }

  /** Turns an automatic replay into a normal one with all its controls. */
  public takeOverReplay(): void {
    if (!this.autoReplay) return;
    this.autoReplay = null;
    this.replay.playLooped();
  }

  private enterReplayCommon(started: boolean): boolean {
    if (!started) return false;
    if (this.phase !== 'replay') {
      this.replayReturnPhase = this.phase;
      this.replayReturnCamMode = this.cameraRig.getMatchCameraMode();
    }
    this.setMatchActorsVisible(true);
    this.hazards.group.visible = false;
    this.replayHazards.group.visible = true;
    this.lineupGallery.setVisible(false);
    this.rink.setPropsVisible(false);
    this.markers.setVisible(false);
    this.awayMarkers.setVisible(false);
    this.input.enabled = false;
    this.awayInput.enabled = false;
    this.cameraRig.setReplayCameraMode(this.replay.getCameraMode(), true);
    this.setPhase('replay');
    // Immediately apply initial frame so camera snaps cleanly onto the opening moment
    this.stepReplayVisuals(0);
    return true;
  }

  private cleanupReplayVisuals(): void {
    this.replay.stopReplay();
    this.replayHazards.clearAll(false);
    this.replayHazards.group.visible = false;
    this.cameraRig.setReplayCameraMode(null);
    const allSkaters = [...this.homeRoster, ...this.awayRoster];
    this.rebuildStickObstacles(allSkaters);
    for (const s of allSkaters) s.restoreLivePose(this.stickObstacles);
    this.homeGoalie?.restoreLivePose(this.stickObstacles);
    this.awayGoalie?.restoreLivePose(this.stickObstacles);
    this.referee.restoreLivePose();
    this.puck.restoreLivePose();
    this.coachManager.restoreLiveState();
    this.hazards.group.visible = true;
  }

  public exitReplay(): void {
    if (this.phase !== 'replay') return;
    this.autoReplay = null;
    this.replayGoalId = null;
    this.cleanupReplayVisuals();

    const returnTo = this.replayReturnPhase;
    if (returnTo === 'menu' || returnTo === 'showcase' || returnTo === 'lineup') {
      this.setMatchActorsVisible(true);
      this.lineupGallery.setVisible(false);
      this.setPhase('menu');
      this.input.enabled = false;
      this.awayInput.enabled = false;
      this.markers.setVisible(false);
      this.awayMarkers.setVisible(false);
      this.cameraRig.goToPreset('overview');
      return;
    }

    this.setMatchActorsVisible(true);
    this.markers.setVisible(returnTo !== 'finished');
    this.awayMarkers.setVisible(returnTo !== 'finished' && this.awayInput.isConnected());
    this.cameraRig.setMatchCameraMode(this.replayReturnCamMode === 'action' ? 'action' : 'broadcast');
    this.input.resetTransientState();
    this.awayInput.resetTransientState();
    this.input.enabled = true;
    this.awayInput.enabled = true;
    this.setPhase(returnTo);
  }

  public setReplayCamera(mode: ReplayCameraMode): void {
    this.replay.setCameraMode(mode);
    if (this.phase === 'replay') {
      this.cameraRig.setReplayCameraMode(mode, mode !== 'free_orbit');
    }
  }

  public cycleReplayCamera(): void {
    const next = this.replay.cycleCameraMode();
    if (this.phase === 'replay') {
      this.cameraRig.setReplayCameraMode(next, next !== 'free_orbit');
    }
  }

  public toggleReplayPlayPause(): void {
    this.replay.togglePlayPause();
  }

  public setReplaySpeed(speed: ReplaySpeed): void {
    this.replay.setSpeed(speed);
  }

  public seekReplay(sec: number): void {
    this.replay.seekTo(sec);
    if (this.phase === 'replay') {
      this.stepReplayVisuals(0);
    }
  }

  public skipReplay(deltaSec: number): void {
    this.replay.skipBy(deltaSec);
    if (this.phase === 'replay') {
      this.stepReplayVisuals(0);
    }
  }

  public setReplayTrimStart(sec: number): void {
    this.replay.setTrimStart(sec);
    if (this.phase === 'replay') {
      this.stepReplayVisuals(0);
    }
  }

  public setReplayTrimEnd(sec: number): void {
    this.replay.setTrimEnd(sec);
    if (this.phase === 'replay') {
      this.stepReplayVisuals(0);
    }
  }

  public resetReplayTrim(): void {
    this.replay.resetTrim();
  }

  public stepReplayExportFrame(delta: number): void {
    if (this.phase !== 'replay') return;
    if (delta > 0) {
      this.rink.update(delta);
      this.crowd.update(performance.now() * 0.001, delta);
    }
    this.stepReplayVisuals(delta, true);
  }

  private stepReplayVisuals(delta: number, exportStep = false): void {
    const allSkaters = [...this.homeRoster, ...this.awayRoster];
    this.rebuildStickObstacles(allSkaters);
    const sample = this.replay.updatePlayback(
      delta,
      allSkaters,
      [this.homeGoalie, this.awayGoalie],
      this.referee,
      this.puck,
      this.coachManager,
      this.replayHazards,
      this.stickObstacles,
      (netSide, duration) => {
        this.rink.triggerGoalLight(netSide, duration);
      },
      exportStep
    );
    if (sample) {
      this.cameraRig.setReplayFocus(
        sample.puckX,
        sample.puckY,
        sample.puckZ,
        sample.puckVx,
        sample.puckVz,
        sample.focusNetSide,
        delta
      );
    }
  }

  private recordReplaySample(delta: number): void {
    const allSkaters = [...this.homeRoster, ...this.awayRoster];
    const homeAura = this.coachManager.getTeamAura('home');
    this.replay.recordStep(
      delta,
      this.period,
      this.clockSec,
      this.homeScore,
      this.awayScore,
      allSkaters,
      [this.homeGoalie, this.awayGoalie],
      this.referee,
      this.puck,
      this.coachManager,
      {
        windForceX: homeAura.windForceX,
        auroraActive: this.coachManager.isAuroraSurgeActive(),
        drumbeatSide: this.coachManager.getActiveDrumbeatSide(),
        refCharmActive: this.referee.charmTimer > 0,
        refX: this.referee.pos.x,
        refZ: this.referee.pos.z,
      }
    );
  }

  public setPhoneInput(side: ControllerSide, state: RemoteInputState | null): void {
    if (state) {
      const pressed = state.shoot || state.pass;
      if (pressed && !this.skipHeld) this.skipAutoReplay();
      this.skipHeld = pressed;
    }
    if (side === 'home') {
      this.homePhoneConnected = state !== null;
      this.input.setRemoteInput(state);
    } else {
      this.awayInput.setState(state);
      const inMatch =
        this.phase !== 'menu' &&
        this.phase !== 'showcase' &&
        this.phase !== 'lineup' &&
        this.phase !== 'replay';
      this.awayMarkers.setVisible(inMatch && state !== null);
    }
  }

  public setTouchInput(state: RemoteInputState | null): void {
    this.input.setTouchInput(state);
  }

  public setTouchMode(active: boolean): void {
    this.input.setTouchMode(active);
  }

  private setMatchActorsVisible(visible: boolean): void {
    this.actorsGroup.visible = visible;
    this.puck.group.visible = visible;
    this.referee.group.visible = visible;
    this.coachManager.group.visible = visible;
    this.hazards.group.visible = visible;
    this.arenaModifiers.group.visible = visible;
  }

  public toggleCameraMode(): void {
    const cur = this.cameraRig.getMatchCameraMode();
    if (cur === 'broadcast') this.cameraRig.setMatchCameraMode('action');
    else this.cameraRig.setMatchCameraMode('broadcast');
  }

  public cycleMouseMode(): void {
    const order: MouseControlMode[] = ['steer', 'aim', 'off'];
    const idx = order.indexOf(this.input.mouseMode);
    this.input.mouseMode = order[(idx + 1) % order.length];
  }

  public toggleMute(): void {
    this.sound.setMuted(!this.sound.muted);
  }

  public toggleOffsides(): void {
    this.setOffsidesEnabled(!this.settings.offsidesEnabled);
  }

  public setOffsidesEnabled(enabled: boolean): void {
    this.settings.offsidesEnabled = enabled;
    this.resetOffsideState(this.puck.pos.x);
  }

  public toggleIcing(): void {
    this.setIcingEnabled(!this.settings.icingEnabled);
  }

  public setIcingEnabled(enabled: boolean): void {
    this.settings.icingEnabled = enabled;
    if (!enabled) this.pendingIcing = null;
  }

  private resetOffsideState(puckX: number): void {
    this.puckInAttackZone.home = isPuckEnteringAttackZone(puckX, 'home');
    this.puckInAttackZone.away = isPuckEnteringAttackZone(puckX, 'away');
    this.delayedOffsideSide = null;
    this.ownerWasOffsideAtPickup = false;
    this.pendingIcing = null;
    this.referee.setDelayedOffside(null);
  }

  private setPuckOwner(skater: Skater): void {
    if (this.touchChain[0]?.side !== skater.side) this.touchChain.length = 0;
    if (this.touchChain[this.touchChain.length - 1] !== skater) this.touchChain.push(skater);
    if (this.touchChain.length > 6) this.touchChain.shift();
    this.ownerWasOffsideAtPickup =
      !this.puckInAttackZone[skater.side] && isSkaterInAttackZone(skater.pos.x, skater.side);
    this.puck.owner = skater;
    this.puck.lastTouchSide = skater.side;
    this.puck.lastCarrierId = skater.id;
    // Clear puck flight magic modifiers whenever possession changes cleanly
    this.puck.auroraCurveTimer = 0;
    this.puck.auroraCurveSide = null;
    this.puck.crackerBlast = false;
    this.puck.shotTimer = 0;
    this.puck.heldTimer = 0;
  }

  public triggerHomeCoachSpell(tier: 1 | 2 | 3): void {
    if (this.phase !== 'playing') return;
    this.executeCoachSpell('home', tier);
  }

  private setPhase(next: MatchPhase): void {
    this.phase = next;
    if (next === 'finished') {
      this.pausedPhase = null;
    }
    this.scoreboardDirty = true;
  }

  private showBanner(title: string, sub: string, color = '#ffd466', duration = 2.4): void {
    this.bannerTitle = title;
    this.bannerSub = sub;
    this.bannerColor = color;
    this.bannerTimer = duration;
  }

  private buildMatchEntities(cfg: MatchSettings): void {
    for (const s of this.homeRoster) s.rig.mixer.uncacheRoot(s.rig.modelRoot);
    for (const s of this.awayRoster) s.rig.mixer.uncacheRoot(s.rig.modelRoot);
    if (this.homeGoalie) this.homeGoalie.rig.mixer.uncacheRoot(this.homeGoalie.rig.modelRoot);
    if (this.awayGoalie) this.awayGoalie.rig.mixer.uncacheRoot(this.awayGoalie.rig.modelRoot);
    this.actorsGroup.clear();
    this.hazards.clearAll();
    const modChanged = this.arenaModifiers.configure(cfg.homeModifierId, cfg.awayModifierId);
    this.arenaModifiers.resetTimers();
    const activeShape = this.arenaModifiers.getActiveShape();
    this.rink.applyRinkShape(activeShape);
    setStickBoundShape(activeShape);
    if (modChanged) {
      this.onRinkGeometryChanged?.();
    }
    this.homeSkaters = [];
    this.awaySkaters = [];

    this.homeTeam = TEAMS[cfg.homeTeamId];
    this.onHomeTeamChanged?.(cfg.homeTeamId);
    const baseAway = TEAMS[cfg.awayTeamId];
    this.awayTeam = { ...baseAway, ...baseAway.awayKit };
    this.crowd.setTeamColors(this.homeTeam.primaryColor, this.awayTeam.primaryColor);
    this.coachManager.setupTeams(this.homeTeam, this.awayTeam);

    for (const char of this.homeTeam.roster) {
      if (char.role === 'G') {
        this.homeGoalie = new Goalie('home', this.homeTeam, char);
        this.actorsGroup.add(this.homeGoalie.group);
        showInIce(this.homeGoalie.group);
      } else {
        const s = new Skater('home', this.homeTeam, char);
        this.homeSkaters.push(s);
        this.actorsGroup.add(s.group);
        showInIce(s.group);
      }
    }

    for (const char of this.awayTeam.roster) {
      if (char.role === 'G') {
        this.awayGoalie = new Goalie('away', this.awayTeam, char);
        this.actorsGroup.add(this.awayGoalie.group);
        showInIce(this.awayGoalie.group);
      } else {
        const s = new Skater('away', this.awayTeam, char);
        this.awaySkaters.push(s);
        this.actorsGroup.add(s.group);
        showInIce(s.group);
      }
    }

    this.homeRoster = [...this.homeSkaters, this.buildReserve('home', this.homeTeam)];
    this.awayRoster = [...this.awaySkaters, this.buildReserve('away', this.awayTeam)];
    this.pullWanted.home = false;
    this.pullWanted.away = false;
    this.shootout = null;
    this.tutorial?.dispose();
    this.tutorial = null;
    this.touchChain.length = 0;
    this.points.clear();
    this.lastCarried.clear();
    this.playClock = 0;
    this.assists = 0;
    this.goaliePulls = 0;
    this.dumps = 0;

    // Default controlled players are Centers
    this.controlledSkater =
      this.homeSkaters.find((s) => s.spec.role === 'C') ?? this.homeSkaters[0];
    this.awayControlledSkater =
      this.awaySkaters.find((s) => s.spec.role === 'C') ?? this.awaySkaters[0];

    this.arrangeFaceoffLineup(0, 0);
    this.puck.resetTo(0, 0);
    this.resetOffsideState(0);
    this.scoreboardDirty = true;
  }

  /** The sixth skater who comes on when the goalie is pulled. */
  private buildReserve(side: 'home' | 'away', team: TeamSpec): Skater {
    const base = team.roster.find((c) => c.role === 'RW') ?? team.roster[0];
    const reserve = new Skater(side, team, { ...base, id: `${base.id}_reserve`, name: 'Extra Attacker', number: 98 });
    this.actorsGroup.add(reserve.group);
    showInIce(reserve.group);
    this.parkOffIce(reserve);
    return reserve;
  }

  private parkOffIce(s: Skater): void {
    s.vel.set(0, 0, 0);
    s.pos.set(0, OFF_ICE_Y, OFF_ICE_Z);
    s.syncTransform();
  }

  private countPenalties(side: 'home' | 'away'): number {
    return (side === 'home' ? this.homeSkaters : this.awaySkaters).filter((s) => s.inPenaltyBox).length;
  }

  private canPullGoalie(side: 'home' | 'away'): boolean {
    const lead = (this.homeScore - this.awayScore) * (side === 'home' ? 1 : -1);
    return !this.shootout && lead < 0 && this.period === MATCH_CONFIG.totalPeriods;
  }

  /** Player command: pull the home goalie for a sixth skater, or call them back at the next whistle. */
  public toggleHomeGoaliePull(): void {
    if (this.phase !== 'playing' && this.phase !== 'faceoff') return;
    if (this.pullWanted.home) {
      this.pullWanted.home = false;
      if (this.homeGoalie.duty !== 'in') this.showBanner('GOALIE RETURNS', 'Back in net at the next whistle', '#7ceeff', 1.6);
    } else if (this.canPullGoalie('home')) {
      this.pullGoalie('home');
    }
  }

  private pullGoalie(side: 'home' | 'away'): void {
    const goalie = side === 'home' ? this.homeGoalie : this.awayGoalie;
    if (goalie.holdingPuck) return;
    this.pullWanted[side] = true;
    this.goaliePulls++;
    if (this.phase === 'playing' && goalie.duty === 'in') goalie.duty = 'leaving';
    const team = side === 'home' ? this.homeTeam : this.awayTeam;
    this.showBanner('GOALIE PULLED!', `${team.shortName} sends out a sixth skater · Empty net!`, '#ffae42', 2);
  }

  private addReserve(side: 'home' | 'away'): Skater {
    const active = side === 'home' ? this.homeSkaters : this.awaySkaters;
    const roster = side === 'home' ? this.homeRoster : this.awayRoster;
    const reserve = roster[roster.length - 1];
    if (!active.includes(reserve)) active.push(reserve);
    return reserve;
  }

  /** At a whistle: put goalies back in, or line up with six skaters if a team still wants to gamble. */
  private settleGoalies(dotX: number): void {
    for (const side of ['home', 'away'] as const) {
      const roster = side === 'home' ? this.homeRoster : this.awayRoster;
      const reserve = roster[roster.length - 1];
      const aiCoach = side === 'home' ? this.autoPlay : !this.awayInput.isConnected();
      const ownZone = dotX * (side === 'home' ? 1 : -1) < -8;
      if (!this.canPullGoalie(side) || (aiCoach && ownZone)) this.pullWanted[side] = false;
      if (this.pullWanted[side]) {
        this.addReserve(side);
        continue;
      }
      const active = side === 'home' ? this.homeSkaters : this.awaySkaters;
      const index = active.indexOf(reserve);
      if (index >= 0) active.splice(index, 1);
      if (reserve.inPenaltyBox) {
        const server = active.find((s) => !s.inPenaltyBox);
        if (server) {
          server.inPenaltyBox = true;
          server.penaltyTimer = reserve.penaltyTimer;
        }
      }
      reserve.inPenaltyBox = false;
      reserve.penaltyTimer = 0;
      this.parkOffIce(reserve);
    }
  }

  /** AI teams gamble late: earlier when two goals down, and never with the puck near their own net. */
  private updateGoaliePulls(delta: number): void {
    for (const goalie of [this.homeGoalie, this.awayGoalie]) {
      const side = goalie.side;
      if (goalie.duty === 'leaving' && goalie.skateToBench(delta, this.stickObstacles)) {
        const reserve = this.addReserve(side);
        reserve.resetAt(side === 'home' ? -1.8 : 1.8, RINK_DIMENSIONS.width / 2 - 1.4, Math.PI);
      }
      const aiCoach = side === 'home' ? this.autoPlay : !this.awayInput.isConnected();
      if (!aiCoach || goalie.duty !== 'in' || this.pullWanted[side] || !this.canPullGoalie(side)) continue;
      const deficit = Math.abs(this.homeScore - this.awayScore);
      if (deficit > 2 || this.clockSec > (deficit === 2 ? 32 : 22)) continue;
      const safe = this.puck.pos.x * goalie.forwardDirX > 0 && this.puck.owner?.side === side;
      if (safe) this.pullGoalie(side);
    }
  }

  /** Rebuilds the per-frame solid obstacle list so hockey sticks never pass through players, goalies, ref, puck, or props. */
  private rebuildStickObstacles(allSkaters: Skater[]): void {
    const out = this.stickObstacles;
    out.length = 0;
    const iceY = RINK_DIMENSIONS.iceY;

    for (let i = 0; i < allSkaters.length; i++) {
      const s = allSkaters[i];
      if (s.inPenaltyBox) continue;
      out.push({
        x: s.pos.x,
        z: s.pos.z,
        radius: MATCH_CONFIG.skaterRadius + 0.04,
        maxY: iceY + 1.85,
        id: s.id,
      });
    }

    for (const g of [this.homeGoalie, this.awayGoalie]) {
      if (!g || g.duty !== 'in') continue;
      out.push({
        x: g.pos.x,
        z: g.pos.z,
        radius: MATCH_CONFIG.goalieRadius + 0.05,
        maxY: iceY + 1.9,
        id: g.id,
      });
      // Solid goalie crease barriers (Frost Crease Wall & Wrapped Gift Wall)
      if (
        g.skillActiveTimer > 0 &&
        (g.spec.skill.id === 'frost_crease_barrier' || g.spec.skill.id === 'wrapped_gift_wall')
      ) {
        const bx = g.defendedNetX + g.forwardDirX * 1.6;
        out.push(
          { x: bx, z: -0.5, radius: 0.44, maxY: iceY + 0.85, id: `${g.id}_barA` },
          { x: bx, z: 0.5, radius: 0.44, maxY: iceY + 0.85, id: `${g.id}_barB` }
        );
      }
    }

    // Referee
    out.push({
      x: this.referee.pos.x,
      z: this.referee.pos.z,
      radius: 0.46,
      maxY: iceY + 1.85,
      id: 'referee',
    });

    // Puck (non-owning sticks stop cleanly at the puck rim instead of clipping straight through it!)
    if (this.puck.pos.y < iceY + 0.35) {
      out.push({
        x: this.puck.pos.x,
        z: this.puck.pos.z,
        radius: MATCH_CONFIG.puckRadius,
        maxY: this.puck.pos.y + 0.09,
        id: 'puck',
      });
    }

    // Solid arena props (gift barrage boxes, reindeer stampede runners, stinky fish)
    this.hazards.appendSolidObstacles(out);
    // Solid team-unique physical modifier obstacles (shield bollards, prisms, bells, boulders)
    this.arenaModifiers.appendSolidObstacles(out);
  }

  private startFaceoff(dotX: number, dotZ: number, title: string, sub: string): void {
    this.faceoffDot.set(dotX, dotZ);
    this.setPhase('faceoff');
    this.phaseTimer = MATCH_CONFIG.faceoffSetupSec;
    this.touchChain.length = 0;
    this.settleGoalies(dotX);
    this.arrangeFaceoffLineup(dotX, dotZ);
    for (const g of [this.homeGoalie, this.awayGoalie]) if (this.pullWanted[g.side]) g.takeOffIce();
    this.puck.resetTo(dotX, dotZ, 0.85);
    this.resetOffsideState(dotX);
    this.referee.resetForFaceoff(dotX, dotZ);
    this.showBanner(title, sub, '#7ceeff', 1.6);
    // The home stands get going when their team is on top, or needs a push late in a close game
    const late = this.period >= MATCH_CONFIG.totalPeriods && this.clockSec < 60 && Math.abs(this.homeScore - this.awayScore) <= 1;
    if (this.crowd.getMomentum() > 0.35 || late) this.sound.playStompClap();
    this.controlledSkater = this.pickFaceoffTaker(this.homeSkaters);
    this.awayControlledSkater = this.pickFaceoffTaker(this.awaySkaters);
    this.faceoff.start(MATCH_CONFIG.faceoffSetupSec);
    if (this.autoPlay) this.faceoff.setAiReaction('home', this.controlledSkater, 'pro');
    if (!this.awayInput.isConnected() || this.tutorial) {
      this.faceoff.setAiReaction('away', this.awayControlledSkater, this.settings.difficulty);
    }
  }

  /** The center takes the draw, or a winger when the center is in the Naughty Box. */
  private pickFaceoffTaker(skaters: Skater[]): Skater {
    const active = skaters.filter((s) => !s.inPenaltyBox);
    return (
      active.find((s) => s.spec.role === 'C') ??
      active.find((s) => s.spec.role === 'LW' || s.spec.role === 'RW') ??
      active[0] ??
      skaters[0]
    );
  }

  private arrangeFaceoffLineup(dotX: number, dotZ: number): void {
    const placeTeam = (skaters: Skater[], dir: 1 | -1) => {
      const yaw = dir > 0 ? Math.PI / 2 : -Math.PI / 2;
      const taker = this.pickFaceoffTaker(skaters);
      for (const s of skaters) {
        if (s.inPenaltyBox) {
          s.pos.set(s.side === 'home' ? -0.9 : 0.9, RINK_DIMENSIONS.iceY, RINK_DIMENSIONS.width / 2 + 0.95);
          s.vel.set(0, 0, 0);
          s.yaw = Math.PI;
          s.knockdownTimer = 0;
          s.stunTimer = 0;
          s.windupCharge = 0;
          s.syncTransform();
          continue;
        }
        let ox = 0;
        let oz = 0;
        switch (s.spec.role) {
          case 'C':
            ox = -dir * 1.4;
            oz = 0;
            break;
          case 'LW':
            ox = -dir * 2.8;
            oz = -4.2;
            break;
          case 'RW':
            ox = -dir * 2.8;
            oz = 4.2;
            break;
          case 'LD':
            ox = -dir * 7.5;
            oz = -3.8;
            break;
          case 'RD':
            ox = -dir * 7.5;
            oz = 3.8;
            break;
        }
        if (s === taker) {
          ox = -dir * 1.4;
          oz = 0;
        } else if (s === this.homeRoster[this.homeRoster.length - 1] || s === this.awayRoster[this.awayRoster.length - 1]) {
          // Extra attacker lines up behind the draw
          ox = -dir * 5;
          oz = 0;
        }
        const x = THREE.MathUtils.clamp(dotX + ox, -23.5, 23.5);
        const z = THREE.MathUtils.clamp(dotZ + oz, -11.5, 11.5);
        s.resetAt(x, z, yaw);
      }
    };

    placeTeam(this.homeSkaters, 1);
    placeTeam(this.awaySkaters, -1);
    this.homeGoalie.resetToCrease();
    this.awayGoalie.resetToCrease();
  }

  public update(delta: number, elapsed: number): void {
    this.rink.update(delta);
    const isActiveMatch = this.isActiveMatchPhase(this.phase);
    this.crowd.update(elapsed, delta);
    if (this.phase !== 'replay') {
      this.coachManager.update(delta, elapsed, isActiveMatch);
    }

    if ((isActiveMatch || this.phase === 'finished') && this.bannerTimer > 0) {
      this.bannerTimer = Math.max(0, this.bannerTimer - delta);
    }

    if (this.phase === 'lineup') {
      this.lineupGallery.update(delta);
      return;
    }

    if (this.phase === 'replay') {
      this.stepReplayVisuals(delta);
      this.stepAutoReplay(delta);
      return;
    }

    if (this.phase === 'menu' || this.phase === 'showcase') {
      this.arenaModifiers.update(delta, this.hazards, false);
      this.hazards.update(delta, elapsed, [], () => {}, () => {});
      this.updateScoreboardIfNeeded();
      return;
    }

    const camMode = this.cameraRig.getMatchCameraMode();
    const inputFrame = this.input.poll(
      delta,
      camMode,
      this.controlledSkater?.pos.x ?? 0,
      this.controlledSkater?.pos.z ?? 0
    );
    const awayHuman = this.awayInput.isConnected() && !this.tutorial;
    const awayFrame = awayHuman ? this.awayInput.poll(delta, camMode) : null;

    if (inputFrame.pausePressed || awayFrame?.pausePressed) {
      this.openMenu();
      return;
    }

    // Faceoff countdown & puck drop
    if (this.phase === 'faceoff') {
      this.phaseTimer -= delta;
      this.referee.heldPuck =
        !this.shootout && this.faceoff.dropHeight >= 1
          ? this.tmpVec.set(this.faceoffDot.x, RINK_DIMENSIONS.iceY + 0.92, this.faceoffDot.y - 0.08)
          : null;
      this.referee.update(delta, this.faceoffDot.x, this.faceoffDot.y, true);
      this.referee.heldPuck = null;
      this.cameraRig.setFollowTarget(this.faceoffDot.x, 0.5, this.faceoffDot.y);
      this.puck.pos.set(
        this.faceoffDot.x,
        RINK_DIMENSIONS.iceY + (this.shootout ? 0.03 : Math.max(0.03, this.faceoff.dropHeight * 0.85)),
        this.faceoffDot.y
      );
      this.puck.update(0.001);
      const faceoffSkaters = [...this.homeSkaters, ...this.awaySkaters];
      this.rebuildStickObstacles(faceoffSkaters);
      for (const s of faceoffSkaters) {
        s.rig.body?.standReady(delta, 0.8);
        // The two centres put their blades down on their own side of the dot, clear of the referee
        const toDot = this.faceoffDot.x - s.pos.x;
        const atDot = !this.shootout && Math.hypot(toDot, this.faceoffDot.y - s.pos.z) < 1.8;
        const blade = atDot
          ? this.tmpVec.set(this.faceoffDot.x - Math.sign(toDot) * 0.2, RINK_DIMENSIONS.iceY, this.faceoffDot.y + 0.12)
          : null;
        s.rig.updateAnimation(delta, !s.inPenaltyBox, blade, this.stickObstacles, s.id, false);
      }
      for (const g of [this.homeGoalie, this.awayGoalie]) {
        g.rig.body?.standReady(delta, 0.4);
        g.rig.updateAnimation(delta, true, null, this.stickObstacles, g.id, false);
      }

      if (this.shootout) {
        if (this.phaseTimer <= 0) {
          this.sound.playWhistle();
          this.onHapticEvent?.('whistle');
          this.puck.resetTo(this.faceoffDot.x, this.faceoffDot.y, 0.05);
          this.shootout.state = 'live';
          this.shootout.timer = SHOOTOUT_ATTEMPT_SEC;
          this.shootout.shotTaken = false;
          this.setPhase('playing');
        }
      } else {
        const wasDropped = this.faceoff.dropped;
        const result = this.faceoff.update(delta, {
          home: this.autoPlay ? null : inputFrame.shootHeld || inputFrame.passHeld,
          away: awayFrame ? awayFrame.shootHeld || awayFrame.passHeld : null,
        });
        if (this.faceoff.dropped && !wasDropped) {
          this.sound.playWhistle();
          this.onHapticEvent?.('whistle');
        }
        if (result) {
          this.puck.resetTo(this.faceoffDot.x, this.faceoffDot.y, 0.12);
          // The winner draws the puck back to their own side
          this.puck.vel.set(result.winner === 'home' ? -5.5 : 5.5, 0, (Math.random() - 0.5) * 3.0);
          this.boxscore[result.winner].faceoffsWon++;
          if (this.tutorial) {
            if (result.winner === 'home') this.noteTutorial('faceoff');
            else this.tutorial.hint = result.early.home ? 'Too early. Wait until the puck drops.' : 'Too slow. Tap as soon as it drops.';
            this.tutorial.resetIn = 1.5;
          }
          if (!this.autoPlay && !awayHuman) {
            if (result.winner === 'home') this.showBanner('FACEOFF WON!', 'Clean draw back to your side', '#8dffb0', 1);
            else if (result.early.home) this.showBanner('TOO EARLY!', 'Wait for the puck to drop', '#ffb060', 1.3);
            else this.showBanner('FACEOFF LOST', 'Tap shoot or pass as the puck drops', '#ffb060', 1.3);
          }
          this.setPhase('playing');
        }
      }
      this.recordReplaySample(delta);
      this.updateScoreboardIfNeeded();
      return;
    }

    // Goal celebration state
    if (this.phase === 'goal') {
      this.phaseTimer -= delta;
      this.puck.update(delta, 0, 0, 1.0, {
        shape: this.arenaModifiers.getActiveShape(),
        kickers: this.arenaModifiers.getKickers(),
        obstacles: this.arenaModifiers.getObstacles(),
      });
      const allSkaters = [...this.homeSkaters, ...this.awaySkaters];
      this.rebuildStickObstacles(allSkaters);
      const scoringSideGoal: 'home' | 'away' = this.puck.pos.x >= 0 ? 'home' : 'away';
      const celebFocusX = THREE.MathUtils.clamp(this.puck.pos.x * 0.78, -22, 22);
      const celebFocusZ = THREE.MathUtils.clamp(this.puck.pos.z * 0.65, -8, 8);
      for (const s of allSkaters) {
        let mx = 0;
        let mz = 0;
        // Scoring teammates organically glide toward the scorer / net huddle while celebrating!
        if (s.side === scoringSideGoal && !s.inPenaltyBox && s.canAct) {
          const dx = celebFocusX - s.pos.x;
          const dz = celebFocusZ - s.pos.z;
          const d = Math.hypot(dx, dz);
          if (d > 3.2 && d < 28) {
            mx = (dx / d) * 0.52;
            mz = (dz / d) * 0.52;
          }
        }
        s.update(
          delta,
          mx,
          mz,
          false,
          false,
          { speedMult: 1, gripMult: 1, slipSpin: false, windX: 0, windZ: 0 },
          1.0,
          this.stickObstacles,
          null,
          {
            shape: this.arenaModifiers.getActiveShape(),
            kickers: this.arenaModifiers.getKickers(),
            obstacles: this.arenaModifiers.getObstacles(),
          }
        );
      }
      this.resolveCombatAndCollisions(allSkaters, false);
      this.hazards.update(delta, elapsed, allSkaters, () => {}, () => {});
      this.arenaModifiers.update(delta, this.hazards, false);
      this.referee.update(delta, this.puck.pos.x, this.puck.pos.z, false);
      // Close in on the scorer while the teammates arrive
      const star = this.goalScorer?.pos ?? this.puck.pos;
      this.cameraRig.setFollowTarget(
        (star.x * 0.6 + this.puck.pos.x * 0.4) * 0.92,
        1.0,
        star.z * 0.6 + this.puck.pos.z * 0.4,
        this.goalScorer ? 4 : 9
      );

      if (this.phaseTimer <= MATCH_CONFIG.goalCelebrationSec - AUTO_REPLAY_DELAY_SEC && this.replayGoalId !== null) {
        this.recordReplaySample(delta);
        if (this.startAutoReplay()) return;
      }
      if (this.phaseTimer <= 0) {
        // Sudden-death overtime ends immediately on goal!
        if (this.shootout) {
          this.advanceShootout();
        } else if (this.period > MATCH_CONFIG.totalPeriods) {
          this.setPhase('finished');
          this.showBanner(
            this.homeScore > this.awayScore ? `${this.homeTeam.shortName} WINS IN OT!` : `${this.awayTeam.shortName} WINS IN OT!`,
            `Final Score ${this.homeScore} – ${this.awayScore}`,
            '#ffd466',
            10
          );
        } else {
          this.hazards.clearAll();
          this.startFaceoff(0, 0, 'CENTER ICE FACEOFF', `Period ${this.period}`);
        }
      }
      this.recordReplaySample(delta);
      this.updateScoreboardIfNeeded();
      return;
    }

    // Period intermission state
    if (this.phase === 'period_break') {
      this.phaseTimer -= delta;
      if (this.phaseTimer <= 0) {
        this.hazards.clearAll();
        const label =
          this.period > MATCH_CONFIG.totalPeriods
            ? 'SUDDEN-DEATH OVERTIME!'
            : `PERIOD ${this.period}`;
        this.startFaceoff(0, 0, label, 'DROP THE PUCK!');
      }
      this.updateScoreboardIfNeeded();
      return;
    }

    if (this.phase === 'finished') {
      this.updateScoreboardIfNeeded();
      return;
    }

    // ====================== ACTIVE PLAYING PHASE ======================
    if (!this.shootout && !this.tutorial) {
      this.clockSec = Math.max(0, this.clockSec - delta);
      if (this.clockSec <= 0) {
        this.handlePeriodEnd();
        return;
      }
      this.updateGoaliePulls(delta);
    }
    this.playClock += delta;
    if (this.puck.owner) this.lastCarried.set(this.puck.owner.id, this.playClock);

    const allSkaters = [...this.homeSkaters, ...this.awaySkaters];

    // Release penalized players once their Naughty Box timer finishes
    for (const s of allSkaters) {
      if (s.inPenaltyBox && s.penaltyTimer <= 0) {
        s.inPenaltyBox = false;
        s.resetAt(s.side === 'home' ? -1.5 : 1.5, RINK_DIMENSIONS.width / 2 - 1.2, Math.PI);
        this.showBanner('POWER PLAY OVER!', `${s.spec.name} leaps out of the Naughty Box!`, '#7ceeff', 1.8);
      }
    }

    // Ensure controlled skaters are never stuck in penalty box; auto-switch on possession
    if (this.controlledSkater.inPenaltyBox) {
      const avail = this.homeSkaters.find((s) => !s.inPenaltyBox);
      if (avail) this.controlledSkater = avail;
    }
    if (this.puck.owner && this.puck.owner.side === 'home') {
      const ownerSkater = this.homeSkaters.find((s) => s.id === this.puck.owner?.id);
      if (ownerSkater && !ownerSkater.inPenaltyBox) {
        this.controlledSkater = ownerSkater;
      }
    } else if (inputFrame.switchPlayerPressed) {
      this.switchToNearestSkater('home');
    }

    if (awayHuman && awayFrame) {
      if (this.awayControlledSkater.inPenaltyBox) {
        const avail = this.awaySkaters.find((s) => !s.inPenaltyBox);
        if (avail) this.awayControlledSkater = avail;
      }
      if (this.puck.owner && this.puck.owner.side === 'away') {
        const ownerSkater = this.awaySkaters.find((s) => s.id === this.puck.owner?.id);
        if (ownerSkater && !ownerSkater.inPenaltyBox) {
          this.awayControlledSkater = ownerSkater;
        }
      } else if (awayFrame.switchPlayerPressed) {
        this.switchToNearestSkater('away');
      }
    }

    // Trigger Coach Spells (Home P1 + Away P2 or AI Coach brain)
    if (this.shootout) {
      // Coaches only watch
    } else if (inputFrame.coachSpellPressed !== 0) {
      this.executeCoachSpell('home', inputFrame.coachSpellPressed);
    }
    if (this.shootout || this.tutorial) {
      // One shooter, one goalie, no spells
    } else if (awayHuman && awayFrame) {
      if (awayFrame.coachSpellPressed !== 0) {
        this.executeCoachSpell('away', awayFrame.coachSpellPressed);
      }
    } else if (!this.autoPlay) {
      this.aiCoachThinkTimer -= delta;
      if (this.aiCoachThinkTimer <= 0) {
        const baseInterval =
          this.settings.difficulty === 'legend' ? 3.2 : this.settings.difficulty === 'pro' ? 4.8 : 7.0;
        const castScale =
          this.settings.difficulty === 'legend' ? 1.1 : this.settings.difficulty === 'pro' ? 0.85 : 0.55;
        this.aiCoachThinkTimer = baseInterval + Math.random() * 2.5;
        const awayMeter = this.coachManager.getMeter('away');
        const tryTier = (tier: 1 | 2 | 3) => {
          const sp = this.awayTeam.coach.spells[tier - 1];
          if (
            !this.settings.rulesEnabled &&
            (sp.id === 'nice_list_charm' || sp.id === 'stinky_fish_distraction')
          ) {
            return;
          }
          this.executeCoachSpell('away', tier);
        };
        if (awayMeter >= 100 && Math.random() < 0.72 * castScale) {
          tryTier(3);
        } else if (awayMeter >= 65 && Math.random() < 0.45 * castScale) {
          tryTier(2);
        } else if (awayMeter >= 35 && Math.random() < 0.35 * castScale) {
          tryTier(1);
        }
      }
    }

    const homeAura = this.coachManager.getTeamAura('home');
    const awayAura = this.coachManager.getTeamAura('away');

    // Apply team-wide Coach Aura knockdown immunity
    for (const s of this.homeSkaters) {
      if (homeAura.knockdownImmune) s.knockdownImmuneTimer = Math.max(s.knockdownImmuneTimer, 0.25);
    }
    for (const s of this.awaySkaters) {
      if (awayAura.knockdownImmune) s.knockdownImmuneTimer = Math.max(s.knockdownImmuneTimer, 0.25);
    }

    // Track puck carrier beating a defenseman for stylized trick-shot opportunities
    if (this.puck.owner) {
      const ownerList = this.puck.owner.side === 'home' ? this.homeSkaters : this.awaySkaters;
      const carrier = ownerList.find((s) => s.id === this.puck.owner?.id);
      if (carrier) this.updateBeatDefenderWindow(carrier);
    }

    this.stepTrickShots(delta, allSkaters, { home: homeAura, away: awayAura });

    // 1. Update Controlled Player Inputs (P1 Home + optional P2 Away)
    if (this.oneTimerBuffer.home.timer > 0) {
      this.oneTimerBuffer.home.timer = Math.max(0, this.oneTimerBuffer.home.timer - delta);
    }
    if (this.oneTimerBuffer.away.timer > 0) {
      this.oneTimerBuffer.away.timer = Math.max(0, this.oneTimerBuffer.away.timer - delta);
    }
    const ctrl = this.controlledSkater;
    const ctrlHasPuck = this.puck.owner?.id === ctrl.id;
    if (this.autoPlay) ctrl.windupCharge = 0;
    else if (this.homeSkaters.includes(ctrl)) this.applyHumanSkaterActions(ctrl, inputFrame, homeAura, this.homeSkaters);

    const awayCtrl = this.awayControlledSkater;
    const awayCtrlHasPuck = awayHuman && this.puck.owner?.id === awayCtrl.id;
    if (awayHuman && awayFrame) {
      if (this.awaySkaters.includes(awayCtrl)) this.applyHumanSkaterActions(awayCtrl, awayFrame, awayAura, this.awaySkaters);
    } else if (awayCtrl) {
      awayCtrl.windupCharge = 0;
    }

    // 2. Step All Skaters (Human Players + AI Teammates + AI Opponents)
    const manpower =
      this.homeSkaters.filter((s) => !s.inPenaltyBox).length - this.awaySkaters.filter((s) => !s.inPenaltyBox).length;
    for (const side of ['home', 'away'] as const) {
      const lead = (this.homeScore - this.awayScore) * (side === 'home' ? 1 : -1);
      const late = this.period >= MATCH_CONFIG.totalPeriods;
      this.ai.tactics.update(side, side === 'home' ? this.homeSkaters : this.awaySkaters, this.puck, delta, {
        manpower: side === 'home' ? manpower : -manpower,
        aggressive: lead < 0 || (lead === 0 && !late) || (lead === 1 && this.period === 1),
      });
    }
    this.rebuildStickObstacles(allSkaters);
    for (const s of allSkaters) {
      const aura = s.side === 'home' ? homeAura : awayAura;
      const surface = this.hazards.sampleIceSurface(
        s.pos.x,
        s.pos.z,
        s.side,
        s.team.factionType === 'troll',
        aura.windForceX,
        0
      );

      let moveX = 0;
      let moveZ = 0;
      let sprint = false;

      const isHomeHuman = !this.autoPlay && s.id === ctrl.id;
      const isAwayHuman = awayHuman && awayFrame !== null && s.id === awayCtrl.id;
      const activeHumanFrame = isHomeHuman ? inputFrame : isAwayHuman ? awayFrame : null;

      if (activeHumanFrame) {
        moveX = activeHumanFrame.moveX;
        moveZ = activeHumanFrame.moveZ;
        sprint = activeHumanFrame.sprint;

        // Gentle pass-lane reception assist: if a friendly pass is flying right toward you,
        // subtly guide into the pass lane unless you're deliberately skating away
        if (this.puck.passTargetId === s.id && !this.puck.owner && this.puck.passTimer > 0) {
          const dxP = this.puck.pos.x - s.pos.x;
          const dzP = this.puck.pos.z - s.pos.z;
          const dP = Math.hypot(dxP, dzP);
          if (dP > 0.6 && dP < 7.5 && Math.hypot(moveX, moveZ) < 0.35) {
            moveX = (dxP / dP) * 0.72;
            moveZ = (dzP / dP) * 0.72;
          }
        }
      } else {
        const mates = s.side === 'home' ? this.homeSkaters : this.awaySkaters;
        const opps = s.side === 'home' ? this.awaySkaters : this.homeSkaters;
        const isHumanTeam = s.side === 'home' || this.awayInput.isConnected();
        const aiDiff = isHumanTeam ? 'pro' : this.settings.difficulty;
        const dec = this.tutorial ? this.drillDecision(this.tutorial, s) : this.ai.computeDecision(
          s,
          mates,
          opps,
          this.puck,
          delta,
          aiDiff,
          {
            offsidesEnabled: this.settings.offsidesEnabled,
            puckInAttackZone: this.puckInAttackZone[s.side],
            delayedOffsideActive: this.delayedOffsideSide === s.side,
          },
          {
            shape: this.arenaModifiers.getActiveShape(),
            obstacles: this.arenaModifiers.getObstacles(),
          },
          {
            manpower: s.side === 'home' ? manpower : -manpower,
            enemyNetEmpty: (s.side === 'home' ? this.awayGoalie : this.homeGoalie).duty !== 'in',
            breakaway: this.shootout !== null,
          }
        );
        moveX = dec.moveX;
        moveZ = dec.moveZ;
        sprint = dec.sprint;

        // Blend enemy ice-hazard & reindeer stampede avoidance into AI steering (scaled by difficulty)
        if (!s.isBoulderRolling && s.owlLeapTimer <= 0 && !dec.shoot && !dec.passTo) {
          this.hazards.computeHazardAvoidance(
            s.pos.x,
            s.pos.z,
            s.side,
            s.team.factionType === 'troll',
            this.tmpAvoid
          );
          if (this.tmpAvoid.lengthSq() > 0.001) {
            const avoidScale = aiDiff === 'legend' ? 0.92 : aiDiff === 'pro' ? 0.56 : 0.28;
            moveX += this.tmpAvoid.x * avoidScale;
            moveZ += this.tmpAvoid.y * avoidScale;
            const mLen = Math.hypot(moveX, moveZ);
            if (mLen > 1) {
              moveX /= mLen;
              moveZ /= mLen;
            }
          }
        }

        // Smoothly pivot stopped off-ball AI skaters so they keep their chest open to the puck!
        if (Math.hypot(moveX, moveZ) < 0.08 && dec.faceX !== null && dec.faceZ !== null && s.canAct) {
          const desiredYaw = Math.atan2(dec.faceX - s.pos.x, dec.faceZ - s.pos.z);
          let diff = desiredYaw - s.yaw;
          while (diff > Math.PI) diff -= Math.PI * 2;
          while (diff < -Math.PI) diff += Math.PI * 2;
          s.yaw += diff * (1 - Math.exp(-delta * 6.5));
        }

        if (dec.useSkill) this.tryActivateSkaterSkill(s);
        if (s.pendingTrick) {
          // Busy with the shot
        } else if (dec.shoot && this.puck.owner?.id === s.id && this.tryAiTrick(s, dec)) {
          s.beatDefenderTimer = 0;
        } else if (dec.shoot && this.puck.owner?.id === s.id) {
          this.fireShot(s, dec.moveX, dec.moveZ, dec.slapShot, dec.slapShot ? 0.78 : 0, aura);
        } else if (dec.passTo && this.puck.owner?.id === s.id) {
          this.firePass(s, dec.passTo, dec.saucerPass, aura);
        } else if (dec.dumpTo && this.puck.owner?.id === s.id) {
          this.firePass(s, null, false, aura, dec.dumpTo.x - s.pos.x, dec.dumpTo.z - s.pos.z, 0.6);
          this.dumps++;
        } else if (dec.trick && this.puck.owner?.id === s.id) {
          this.executePlayerTrick(s, dec.moveX, dec.moveZ);
        } else if (dec.check) {
          s.startCheckLunge();
        } else if (dec.poke) {
          s.startPoke(dec.sweepTrip);
        }
      }

      // Fair speed scaling: in 2P PvP both human players & their AI teammates get symmetric speeds!
      let roleSpeedScale = aura.speedBonus;
      if (isHomeHuman || isAwayHuman) {
        roleSpeedScale *= 1.06; // crisp responsive player feel
      } else if (s.side === 'away' && !awayHuman && !this.autoPlay) {
        const aiScale =
          this.settings.difficulty === 'rookie'
            ? 0.78
            : this.settings.difficulty === 'pro'
              ? 0.88
              : 0.98;
        roleSpeedScale *= aiScale;
      } else {
        // Teammate AI skates smoothly to keep up with human rushes
        roleSpeedScale *= 0.96;
      }

      const isDefender = s.spec.role === 'LD' || s.spec.role === 'RD';
      const backSkateTarget = !activeHumanFrame && isDefender ? this.puck.pos : null;
      const { hardBrake, hitBoardHard, slipSpun, landed } = s.update(
        delta,
        moveX,
        moveZ,
        sprint,
        this.puck.owner?.id === s.id,
        surface,
        roleSpeedScale,
        this.stickObstacles,
        backSkateTarget,
        {
          shape: this.arenaModifiers.getActiveShape(),
          kickers: this.arenaModifiers.getKickers(),
          obstacles: this.arenaModifiers.getObstacles(),
          onKickerLaunch: (kickerId, kind) => {
            this.arenaModifiers.triggerKickerLaunch(kickerId, this.hazards);
            this.sound.playKickerLaunch(kind, isHomeHuman || isAwayHuman ? 1.0 : 0.65);
            if (isHomeHuman || isAwayHuman) this.cameraRig.addShake(0.14);
          },
          onObstacleHit: (obsId, kind, cx, cz, impact) => {
            if (impact > 2.8) {
              this.arenaModifiers.triggerObstacleHit(obsId, cx, cz, impact / 12, this.hazards);
              this.sound.playBumperHit(kind, Math.min(1, impact / 14));
              if (isHomeHuman || isAwayHuman) this.cameraRig.addShake(Math.min(0.24, impact * 0.015));
            }
          },
        }
      );
      s.applyHeadLook(this.puck.pos.x, this.puck.pos.z, delta);
      this.sprayFromBlades(s);
      if (landed) {
        this.hazards.spawnSnow(s.pos.x, s.pos.z, 0, 0, 14, 3.2);
        if (isHomeHuman || isAwayHuman) this.sound.playIceScrape(s.pos.x / 30);
      }

      if (hardBrake && Math.random() < 0.45) {
        this.hazards.spawnSnow(s.pos.x, s.pos.z, s.vel.x, s.vel.z, 8, 4.2);
        this.sound.playIceScrape(s.pos.x / 30, isHomeHuman || isAwayHuman ? 1 : 0.45);
      }
      if (slipSpun) {
        this.sound.playIceScrape();
        this.hazards.spawnRingBurst(s.pos.x, s.pos.z, '#b8f5ff', 1.9, 0.35, 1, 0.038, s.pos);
        this.hazards.spawnSparks(s.pos.x, RINK_DIMENSIONS.iceY + 0.25, s.pos.z, '#c4ff52', 8, 4.4);
      }
      if (hitBoardHard) {
        if (s.isBoulderRolling) {
          this.sound.playQuakeBoom();
          this.cameraRig.addShake(0.4);
          this.hazards.spawnRingBurst(s.pos.x, s.pos.z, '#9cf52c', 3.6, 0.45, 1, 0.038, s.pos);
          this.hazards.spawnSparks(s.pos.x, RINK_DIMENSIONS.iceY + 0.7, s.pos.z, '#d4f6ff', 12, 6.2);
        } else {
          this.sound.playBoardHit(0.75, s.pos.x / 30, true);
          this.cameraRig.addShake(0.22);
        }
      }

      // Per-skater Frost-Trail Surge overlapping crystalline ice ribbon!
      if (s.skillActiveTimer > 0 && s.spec.skill.id === 'frost_trail_surge') {
        s.frostTrailAccum += delta;
        if (s.frostTrailAccum > 0.2) {
          s.frostTrailAccum = 0;
          this.hazards.spawnIcePatch('frost_ribbon', s.side, s.pos.x, s.pos.z, 1.45, 3.6);
          this.hazards.spawnSparks(s.pos.x, RINK_DIMENSIONS.iceY + 0.2, s.pos.z, '#9cf2ff', 3, 2.8);
        }
      }

      // Continuous flashy trail particles during active movement skills & ice spin-outs
      s.vfxTrailAccum += delta;
      if (s.vfxTrailAccum > 0.075) {
        if (s.skillActiveTimer > 0 && s.spec.skill.id === 'sleigh_bell_warp') {
          s.vfxTrailAccum = 0;
          this.hazards.spawnSparks(s.pos.x, RINK_DIMENSIONS.iceY + 0.5, s.pos.z, '#ffe46e', 3, 3.2, 4.5);
          if (Math.random() < 0.28) {
            this.hazards.spawnAfterimage(s.pos.x, s.pos.z, s.yaw, '#ffe375');
          }
        } else if (s.isStagRushing) {
          s.vfxTrailAccum = 0;
          this.hazards.spawnSparks(s.pos.x, RINK_DIMENSIONS.iceY + 0.22, s.pos.z, '#64ffd6', 3, 3.6, 5.5);
        } else if (s.isBoulderRolling) {
          s.vfxTrailAccum = 0;
          this.hazards.spawnSparks(s.pos.x, RINK_DIMENSIONS.iceY + 0.28, s.pos.z, '#b8f0ff', 4, 4.2, 7.0);
        } else if (s.isRibbonSpinActive) {
          s.vfxTrailAccum = 0;
          this.hazards.spawnSparks(
            s.pos.x,
            RINK_DIMENSIONS.iceY + 0.75,
            s.pos.z,
            Math.random() < 0.5 ? '#ff4264' : '#ffe066',
            3,
            3.8,
            4.0
          );
        } else if (s.owlLeapTimer > 0) {
          s.vfxTrailAccum = 0;
          this.hazards.spawnSparks(s.pos.x, RINK_DIMENSIONS.iceY + 0.9, s.pos.z, '#b488ff', 3, 3.0, 2.5);
        } else if (s.slipSpinTimer > 0) {
          s.vfxTrailAccum = 0;
          this.hazards.spawnSparks(s.pos.x, RINK_DIMENSIONS.iceY + 0.12, s.pos.z, '#d8f6ff', 2, 2.8, 6.5);
        }
      }
    }

    // 3. Resolve Skater-vs-Skater Collisions, Body Checks, Pokes & Tripping!
    this.resolveCombatAndCollisions(allSkaters);

    // 3b. Gentle tape-to-tape homing on active passes + visual stick-reach targeting!
    this.updatePassGuidanceAndStickReach(allSkaters, delta);

    // 4. Resolve Loose Puck Pickups (including swept-segment stick-reach pass catching!)
    this.resolvePuckPickups(allSkaters, homeAura, awayAura);

    // 5. Save puck position before step so goalies can intercept along the full swept shot trajectory!
    const puckFrameStart = this.puckStepStart.copy(this.puck.pos);
    const puckSlush = this.hazards.getPuckSlushDrag(this.puck.pos.x, this.puck.pos.z, this.puck.lastTouchSide);
    const { bounce, goal: rawGoal } = this.puck.update(delta, homeAura.windForceX * 0.45, 0, puckSlush, {
      shape: this.arenaModifiers.getActiveShape(),
      kickers: this.arenaModifiers.getKickers(),
      obstacles: this.arenaModifiers.getObstacles(),
      onKickerLaunch: (kickerId, kind) => {
        this.arenaModifiers.triggerKickerLaunch(kickerId, this.hazards);
        this.sound.playKickerLaunch(kind, 0.72);
      },
      onObstacleHit: (obsId, kind, cx, cz, impact) => {
        this.arenaModifiers.triggerObstacleHit(obsId, cx, cz, impact / 18, this.hazards);
        if (impact > 2.2) {
          this.sound.playBumperHit(kind, Math.min(1, impact / 18));
        }
      },
    });

    // 5b. Bodies and sticks in the shooting lane: blocks, deflections and tips
    const contact = resolveShotTraffic(this.puck, puckFrameStart, allSkaters);
    const goal: GoalCheckResult = contact ? { scored: false, netSide: null } : rawGoal;
    if (contact) {
      puckFrameStart.copy(this.puck.pos);
      const pan = contact.x / 30;
      if (contact.kind === 'block') {
        this.sound.playBoardHit(0.45, pan);
        this.crowd.boostExcitement(0.2);
      } else {
        this.sound.playPass(0.6, pan);
      }
      if (contact.kind === 'block' && contact.skater.side !== contact.shooterSide) {
        this.boxscore[contact.skater.side].blocks++;
        this.coachManager.addMeter(contact.skater.side, 3);
      }
      this.hazards.spawnSparks(contact.x, this.puck.pos.y + 0.05, contact.z, '#e6f6ff', 7, 3.6);
    }

    // Enchanted puck live flight sparkles (Comet, Cracker, Ricochet Muck, Aurora Curve)
    if (!this.puck.owner) {
      if (this.puck.cometTimer > 0 && Math.random() < 0.72) {
        this.hazards.spawnSparks(this.puck.pos.x, this.puck.pos.y + 0.08, this.puck.pos.z, '#ffaa38', 2, 3.5, 4.5);
      } else if (this.puck.crackerBlast && Math.random() < 0.65) {
        this.hazards.spawnSparks(this.puck.pos.x, this.puck.pos.y + 0.08, this.puck.pos.z, '#ff5c42', 2, 3.8, 5.0);
      } else if (this.puck.ricochetTimer > 0 && Math.random() < 0.45) {
        this.hazards.spawnSparks(this.puck.pos.x, this.puck.pos.y + 0.08, this.puck.pos.z, '#a6ff38', 2, 2.8, 5.5);
      } else if (this.puck.auroraCurveTimer > 0 && Math.random() < 0.55) {
        this.hazards.spawnSparks(this.puck.pos.x, this.puck.pos.y + 0.08, this.puck.pos.z, '#64ffd6', 2, 2.6, 3.0);
      }
    }

    if (bounce.hitPost) {
      this.sound.playPostPing(this.puck.pos.x / 30);
      this.sound.playCrowdOoh();
      this.cameraRig.punch(0.45);
      this.onHapticEvent?.('hit');
      this.hazards.spawnSparks(this.puck.pos.x, this.puck.pos.y, this.puck.pos.z, '#ffd975', 12, 5.8);
      this.hazards.spawnRingBurst(this.puck.pos.x, this.puck.pos.z, '#ffd975', 2.4, 0.38);
      this.crowd.boostExcitement(0.55);
    } else if (bounce.hitBoard && bounce.impactSpeed > 6) {
      this.sound.playBoardHit(
        Math.min(1, bounce.impactSpeed / 20),
        this.puck.pos.x / 30,
        this.puck.pos.y > RINK_DIMENSIONS.iceY + 0.9
      );
    }

    if (bounce.hitBoard || bounce.hitPost) {
      // Allow goalies to defend rebound chances immediately after a post/board deflection!
      this.homeGoalie.shotPassThroughTimer = 0;
      this.awayGoalie.shotPassThroughTimer = 0;
      if (this.puck.ricochetTimer > 0 && bounce.impactSpeed > 4.5) {
        this.sound.playSlimeSplat();
        this.hazards.spawnRingBurst(this.puck.pos.x, this.puck.pos.z, '#a6ff38', 2.6, 0.36);
        this.hazards.spawnSparks(this.puck.pos.x, this.puck.pos.y + 0.12, this.puck.pos.z, '#b8ff42', 10, 5.5);
        this.cameraRig.addShake(0.14);
      }
      if (this.puck.crackerBlast && bounce.impactSpeed > 10) {
        this.puck.crackerBlast = false;
        this.sound.playFireworkPop();
        this.hazards.spawnFireworkBurst(this.puck.pos.x, this.puck.pos.y + 0.35, this.puck.pos.z, '#ff5247');
        this.cameraRig.addShake(0.35);
      }
    }

    // 6. Update Both Goalies BEFORE goal trigger — if a goalie saves the swept shot, cancel goal.scored!
    let shotSavedByGoalie = false;
    const decoyPos = this.hazards.getDecoyPosition();
    this.rebuildStickObstacles(allSkaters);
    const liveShotSide = this.puck.shotTimer > 0 ? this.puck.lastTouchSide : null;
    for (const goalie of [this.homeGoalie, this.awayGoalie]) {
      if (goalie.duty !== 'in') continue;
      const shooter = this.shootout ? (this.homeSkaters[0] ?? this.awaySkaters[0]) : null;
      // One on one, a sharp cut across the slot freezes the goalie the way a screen does
      goalie.screen = shooter
        ? Math.min(0.55, Math.abs(shooter.vel.z) / 11)
        : computeScreen(this.puck, goalie.pos, allSkaters);
      if (liveShotSide && liveShotSide !== goalie.side) goalie.screen = Math.max(goalie.screen, this.puck.deception);
      const gDiff =
        this.awayInput.isConnected() ? 'pro' : goalie.side === 'away' ? this.settings.difficulty : 'pro';
      const gOut = goalie.update(delta, this.puck, decoyPos, gDiff, puckFrameStart, this.stickObstacles);
      if (gOut.saved) {
        shotSavedByGoalie = true;
        // Only stopping an opponent's shot is a save; gathering a loose puck is not
        if (liveShotSide && liveShotSide !== goalie.side) {
          this.boxscore[goalie.side].saves++;
          this.boxscore[liveShotSide].shots++;
        }
        this.sound.playGoalieSave(goalie.pos.x / 30);
        if (Math.hypot(this.puck.vel.x, this.puck.vel.z) > 10) {
          if (goalie.side === 'home') this.sound.playCrowdCheer(0.8);
          else this.sound.playCrowdOoh();
          this.crowd.swingMomentum(goalie.side, 0.05);
        }
        this.crowd.boostExcitement(0.65, false, goalie.side);
        this.coachManager.addMeter(goalie.side, 8);
        this.hazards.spawnSparks(goalie.pos.x, RINK_DIMENSIONS.iceY + 0.6, goalie.pos.z, '#8ce8ff', 10, 5.2);
        if (gOut.caught) {
          this.hazards.spawnRingBurst(goalie.pos.x, goalie.pos.z, '#6ef7c8', 2.4, 0.4, 1, 0.038, goalie.pos);
          const isHumanGoalie = goalie.side === 'home' || this.awayInput.isConnected();
          if (isHumanGoalie) {
            this.showBanner(
              'GLOVE CATCH!',
              'PASS/SHOOT: Open Play · SKILL/Wait: Freeze for Faceoff',
              '#6ef7c8',
              1.9
            );
          }
        }
      } else if (gOut.iceSpray) {
        this.hazards.spawnSnow(goalie.pos.x, goalie.pos.z, 0, 0, 9, 2.6);
      }
      if (gOut.crackerHit) {
        this.sound.playFireworkPop();
        this.hazards.spawnFireworkBurst(goalie.pos.x, RINK_DIMENSIONS.iceY + 1.0, goalie.pos.z, '#ff5247');
        this.cameraRig.addShake(0.42);
        this.showBanner('CRACKER BOOM!', `${goalie.spec.name} blasted & stunned in the crease!`, '#ff7d38', 1.6);
      }
      if (gOut.skillTriggered) {
        const gSkill = goalie.spec.skill;
        if (gSkill.id === 'frost_crease_barrier') {
          this.sound.playBlinkShimmer();
          this.hazards.spawnRingBurst(goalie.pos.x + goalie.forwardDirX * 1.1, 0, '#88e3ff', 3.8, 0.55, 2);
          this.hazards.spawnSparks(goalie.pos.x + goalie.forwardDirX * 1.1, RINK_DIMENSIONS.iceY + 0.7, 0, '#ccf8ff', 14, 5.5);
        } else if (gSkill.id === 'wrapped_gift_wall') {
          this.sound.playJingleChime();
          this.hazards.spawnRingBurst(goalie.pos.x + goalie.forwardDirX * 1.1, 0, '#ff4d5e', 3.6, 0.5, 2);
          this.hazards.spawnSparks(goalie.pos.x + goalie.forwardDirX * 1.1, RINK_DIMENSIONS.iceY + 0.8, 0, '#ffe066', 14, 5.8);
        } else if (gSkill.id === 'aurora_mirror') {
          this.sound.playBlinkShimmer();
          this.hazards.spawnEnergyPillar(goalie.pos.x, -goalie.pos.z * 0.92, '#45f5c0', 0.75, 4.5, 0.6);
          this.hazards.spawnRingBurst(goalie.pos.x, -goalie.pos.z * 0.92, '#45f5c0', 3.4, 0.5, 2);
        }
      }
      if (gOut.belchTriggered) {
        this.sound.playBelch();
        const belchYaw = goalie.forwardDirX > 0 ? Math.PI / 2 : -Math.PI / 2;
        this.hazards.spawnDirectionalCone(goalie.pos.x, goalie.pos.z, belchYaw, '#94f530', 6.8, 3.8, 0.78);
        this.hazards.spawnRingBurst(goalie.pos.x, goalie.pos.z, '#94f530', 6.5, 0.7, 2, 0.038, goalie.pos);
        this.hazards.spawnSteamCloud(goalie.pos.x + goalie.forwardDirX * 2.2, goalie.pos.z, 2.2, 7, '#a8ff47');
        this.cameraRig.addShake(0.32);

        // Blow nearby enemy attackers out of the crease too!
        const enemies = goalie.side === 'home' ? this.awaySkaters : this.homeSkaters;
        for (const opp of enemies) {
          if (opp.inPenaltyBox) continue;
          const dx = opp.pos.x - goalie.pos.x;
          const dz = opp.pos.z - goalie.pos.z;
          const d = Math.hypot(dx, dz);
          if (d < 6.8 && dx * goalie.forwardDirX > -0.5) {
            const nx = d > 0.01 ? dx / d : goalie.forwardDirX;
            const nz = d > 0.01 ? dz / d : 0;
            if (opp.applyKnockdown(nx * 10.5, nz * 8.5, 1.15)) {
              if (this.puck.owner?.id === opp.id) {
                this.puck.releaseWithImpulse(goalie.forwardDirX * 14, 2.4, (Math.random() - 0.5) * 5, goalie.side, goalie.id, 0.3);
              }
            }
          }
        }
        this.showBanner('TUNDRA BELCH!', `${goalie.spec.name} blasts pucks & attackers clear!`, '#a4ff3d', 1.6);
      }
    }

    // 6a. Handle Goalie holding the puck: open the game (pass/clear) OR cover/freeze for defensive-zone faceoff!
    for (const goalie of [this.homeGoalie, this.awayGoalie]) {
      if (!this.shootout && !this.tutorial && goalie.holdingPuck && this.puck.owner?.id === goalie.id) {
        if (this.handleGoaliePossession(goalie, goalie.side === 'home' ? (this.autoPlay ? null : inputFrame) : awayFrame)) {
          return;
        }
      }
    }

    // 6b. Re-enforce skater-vs-goalie solid separation after goalies slide laterally in their crease
    this.resolveSkaterGoalieCollisions(allSkaters, false);
    for (const s of allSkaters) {
      if (!s.inPenaltyBox) s.syncTransform();
    }

    // 6b+. Visually lock the puck-carrier's stick blade & hands onto the final carried puck position
    if (this.puck.owner) {
      const carrier = allSkaters.find((s) => s.id === this.puck.owner?.id);
      if (carrier) {
        carrier.alignStickToPuck(this.puck.pos);
      }
    }

    if (this.shootout) {
      if (this.updateShootout(delta, shotSavedByGoalie, goal)) return;
    } else if (this.tutorial) {
      if (this.updateTutorial(this.tutorial, delta, elapsed, shotSavedByGoalie, goal)) return;
    } else {
      // 6b. Evaluate Offsides BEFORE awarding a goal so an offside entry or delayed-offside shot is waved off!
      if (this.evaluateOffsides(shotSavedByGoalie ? null : goal)) return;

      // 6c. Evaluate Hybrid Icing (waves off on goal, goalie save/play, touch, or shorthanded clear)
      if (this.evaluateIcing(shotSavedByGoalie, goal)) return;
    }

    // 7. Handle Goal Scored IMMEDIATELY (unless goalie just robbed the shot!)
    if (!this.shootout && !this.tutorial && goal.scored && goal.netSide && !shotSavedByGoalie) {
      this.handleGoalScored(goal.netSide);
      return;
    }

    // Re-run swept pass reception right AFTER puck movement so fast passes never tunnel past a reaching stick!
    this.resolvePuckPickups(allSkaters, homeAura, awayAura);

    // Re-check delayed offside immediately in case an attacking skater just touched the puck in the zone
    if (!this.shootout && this.evaluateOffsides(null)) {
      return;
    }

    // 8. Check Delayed Penalty Whistle (fires when offending team touches or saves the puck!)
    if (this.referee.delayedPenaltySide) {
      const penSide = this.referee.delayedPenaltySide;
      const offendingSkaterOwns = this.puck.owner && this.puck.owner.side === penSide;
      const offendingGoalieSaved =
        shotSavedByGoalie && this.puck.lastTouchSide === penSide;
      if (offendingSkaterOwns || offendingGoalieSaved) {
        this.enforceDelayedPenalty();
        return;
      }
    }

    // 9. Update Hazards (Gifts, Reindeer Stampede, Sleigh, Patches)
    this.arenaModifiers.update(delta, this.hazards, false);
    this.hazards.update(
      delta,
      elapsed,
      allSkaters,
      (skater, isFriendly) => {
        if (isFriendly) {
          skater.speedBuffTimer = Math.max(skater.speedBuffTimer, 4.5);
          skater.stamina = 1.0;
          skater.knockdownImmuneTimer = Math.max(skater.knockdownImmuneTimer, 3.0);
          this.sound.playSkillCast(680);
        } else if (!skater.isAirborne) {
          // Jack-in-the-Box surprise! (airborne players jump cleanly over it)
          if (skater.applyKnockdown((Math.random() - 0.5) * 9, (Math.random() - 0.5) * 9, 1.35)) {
            if (this.puck.owner?.id === skater.id) {
              this.puck.releaseWithImpulse((Math.random() - 0.5) * 6, 2.2, (Math.random() - 0.5) * 6, skater.side, skater.id, 0.35);
            }
            this.sound.playBodyCheck();
          }
        }
      },
      (skater) => {
        if (skater.isAirborne) return false;
        if (skater.applyKnockdown(0, (Math.random() > 0.5 ? 1 : -1) * 9.5, 1.4)) {
          if (this.puck.owner?.id === skater.id) {
            this.puck.releaseWithImpulse((Math.random() - 0.5) * 6, 2.5, (Math.random() - 0.5) * 6, skater.side, skater.id, 0.35);
          }
          this.sound.playBodyCheck();
          this.cameraRig.addShake(0.3);
          return true;
        }
        return false;
      },
      {
        windForceX: homeAura.windForceX,
        auroraActive: this.coachManager.isAuroraSurgeActive(),
        drumbeatSide: this.coachManager.getActiveDrumbeatSide(),
        refCharmActive: this.referee.charmTimer > 0,
        refX: this.referee.pos.x,
        refZ: this.referee.pos.z,
      }
    );

    // 10. Update Referee, On-Ice Markers & Camera Follow
    this.referee.update(delta, this.puck.pos.x, this.puck.pos.z, false);

    const passTarget = ctrlHasPuck
      ? this.findBestPassTarget(
          ctrl,
          this.homeSkaters,
          inputFrame.aimX,
          inputFrame.aimZ,
          inputFrame.usingMouseAim ? { x: inputFrame.mouseWorldX, z: inputFrame.mouseWorldZ } : null
        )
      : null;
    this.markers.update(
      elapsed,
      ctrl.pos.x,
      ctrl.pos.z,
      ctrl.yaw,
      ctrlHasPuck,
      ctrl.windupCharge,
      passTarget ? { x: passTarget.pos.x, z: passTarget.pos.z } : null,
      inputFrame.usingMouseAim ? { x: inputFrame.mouseWorldX, z: inputFrame.mouseWorldZ } : null,
      ctrlHasPuck && inputFrame.passHeld ? inputFrame.passCharge : 0
    );

    this.awayMarkers.setVisible(awayHuman);
    if (awayHuman && awayFrame && awayCtrl) {
      const awayPassTarget = awayCtrlHasPuck
        ? this.findBestPassTarget(awayCtrl, this.awaySkaters, awayFrame.aimX, awayFrame.aimZ, null)
        : null;
      this.awayMarkers.update(
        elapsed,
        awayCtrl.pos.x,
        awayCtrl.pos.z,
        awayCtrl.yaw,
        awayCtrlHasPuck,
        awayCtrl.windupCharge,
        awayPassTarget ? { x: awayPassTarget.pos.x, z: awayPassTarget.pos.z } : null,
        null,
        awayCtrlHasPuck && awayFrame.passHeld ? awayFrame.passCharge : 0
      );
    }

    // Smooth camera focus blends puck + controlled skater(s)
    const camX =
      awayHuman && awayCtrl
        ? this.puck.pos.x * 0.64 + (ctrl.pos.x + awayCtrl.pos.x) * 0.18
        : this.puck.pos.x * 0.72 + ctrl.pos.x * 0.28;
    const camZ =
      awayHuman && awayCtrl
        ? this.puck.pos.z * 0.64 + (ctrl.pos.z + awayCtrl.pos.z) * 0.18
        : this.puck.pos.z * 0.72 + ctrl.pos.z * 0.28;
    if (this.shootout) this.cameraRig.setFollowTarget(this.puck.pos.x, 0.8, this.puck.pos.z, 5);
    else this.cameraRig.setFollowTarget(camX, 0.8, camZ, this.measurePlaySpread(camX, camZ));

    this.recordReplaySample(delta);
    this.updateScoreboardIfNeeded();
  }

  private applyHumanSkaterActions(
    ctrl: Skater,
    frame: PlayerInputFrame,
    aura: ReturnType<CoachManager['getTeamAura']>,
    teamSkaters: Skater[]
  ): void {
    const ctrlHasPuck = this.puck.owner?.id === ctrl.id;

    // Show slap-shot wind-up while holding shoot button with puck
    ctrl.windupCharge = ctrlHasPuck && frame.shootHeld ? frame.shootCharge : 0;

    if (!ctrl.canAct) return;

    // Unique character skill [Q / E / Phone Skill]
    if (frame.skillPressed) {
      this.tryActivateSkaterSkill(ctrl);
    }

    // Committed to a trick shot until the puck is away
    if (ctrl.pendingTrick) return;

    if (ctrlHasPuck) {
      // A tap right after a deke: the deke decides which trick shot it becomes
      if (frame.shootReleased && !frame.wasSlapShot && ctrl.readyTrick && this.canTrickShot(ctrl)) {
        // Steering chose the trick, so it does not aim the shot; the mouse still does when it points at the net
        const netX = getGoalLineX() * (ctrl.side === 'home' ? 1 : -1);
        const onNet = frame.usingMouseAim && Math.abs(frame.mouseWorldX - netX) < 11.5 && Math.abs(frame.mouseWorldZ) < 4.5;
        this.beginTrick(ctrl, ctrl.readyTrick, onNet ? { x: frame.mouseWorldX, z: frame.mouseWorldZ } : null);
      }
      // Shoot (Wrist vs Slap Shot!)
      else if (frame.shootReleased) {
        this.fireShot(
          ctrl,
          frame.aimX,
          frame.aimZ,
          frame.wasSlapShot,
          frame.shootCharge,
          aura,
          frame.usingMouseAim ? { x: frame.mouseWorldX, z: frame.mouseWorldZ } : null
        );
      }
      // Pass (Tap = Crisp Pass, Hold = Charged Faster Saucer Pass!)
      else if (frame.passReleased) {
        const target = this.findBestPassTarget(
          ctrl,
          teamSkaters,
          frame.aimX,
          frame.aimZ,
          frame.usingMouseAim ? { x: frame.mouseWorldX, z: frame.mouseWorldZ } : null
        );
        this.firePass(
          ctrl,
          target,
          frame.wasSaucerPass,
          aura,
          frame.aimX,
          frame.aimZ,
          frame.passCharge
        );
      }
      // Tricks / Dekes!
      else if (frame.trickPressed) {
        this.executePlayerTrick(ctrl, frame.moveX, frame.moveZ);
      }
    } else {
      // Suppress defensive check-lunge when timing a one-timer on an incoming pass!
      const incomingPassDist =
        this.puck.passTargetId === ctrl.id
          ? Math.hypot(this.puck.pos.x - ctrl.pos.x, this.puck.pos.z - ctrl.pos.z)
          : Infinity;
      const preparingOneTimer = incomingPassDist < 7.0 && this.puck.passTimer > 0;
      const otBuf = this.oneTimerBuffer[ctrl.side];

      // Defense actions: Check / Poke / Sweep-Trip
      if (frame.checkPressed && !preparingOneTimer) {
        if (frame.usingMouseAim) {
          ctrl.yaw = Math.atan2(frame.aimX, frame.aimZ);
        }
        if (ctrl.startCheckLunge()) {
          this.sound.playIceScrape();
        }
      }
      if (frame.sweepTripPressed) {
        if (frame.usingMouseAim) ctrl.yaw = Math.atan2(frame.aimX, frame.aimZ);
        ctrl.startPoke(true);
      } else if (frame.pokePressed) {
        if (frame.usingMouseAim) ctrl.yaw = Math.atan2(frame.aimX, frame.aimZ);
        ctrl.startPoke(false);
      }

      // Queue brief one-timer buffer on shoot release when pass is incoming
      if (frame.shootReleased && this.puck.passTargetId === ctrl.id && incomingPassDist < 9.5) {
        otBuf.timer = 0.18;
        otBuf.aimX = frame.aimX;
        otBuf.aimZ = frame.aimZ;
        otBuf.mouseX = frame.mouseWorldX;
        otBuf.mouseZ = frame.mouseWorldZ;
        otBuf.useMouse = frame.usingMouseAim;
      }

      // One-timer execution if a pass is flying within reach (either fresh release or buffered!)
      if (
        (frame.shootReleased || otBuf.timer > 0) &&
        this.puck.passTargetId === ctrl.id &&
        incomingPassDist < 2.35 &&
        this.puck.pos.y < RINK_DIMENSIONS.iceY + 0.82
      ) {
        const useBuf = !frame.shootReleased && otBuf.timer > 0;
        otBuf.timer = 0;
        this.puck.passTargetId = null;
        this.puck.passTimer = 0;
        this.fireShot(
          ctrl,
          useBuf ? otBuf.aimX : frame.aimX,
          useBuf ? otBuf.aimZ : frame.aimZ,
          true,
          0.9,
          aura,
          (useBuf ? otBuf.useMouse : frame.usingMouseAim)
            ? { x: useBuf ? otBuf.mouseX : frame.mouseWorldX, z: useBuf ? otBuf.mouseZ : frame.mouseWorldZ }
            : null
        );
        this.showBanner('ONE-TIMER BLAST!', `${ctrl.spec.name} rips it on arrival!`, '#ffd466', 1.2);
      }
    }
  }

  private isOnBreakaway(skater: Skater): boolean {
    const attackDir = skater.side === 'home' ? 1 : -1;
    const opps = skater.side === 'home' ? this.awaySkaters : this.homeSkaters;
    const skaterProg = skater.pos.x * attackDir;
    for (const opp of opps) {
      if (opp.inPenaltyBox || opp.knockdownTimer > 0) continue;
      const oppProg = opp.pos.x * attackDir;
      const dz = Math.abs(opp.pos.z - skater.pos.z);
      // Only count defenders actually in the lane between shooter and the goal!
      if (oppProg > skaterProg + 1.0 && dz < 6.2) {
        return false;
      }
      if (oppProg > skaterProg - 0.5 && dz < 2.1) {
        return false;
      }
    }
    return true;
  }

  private updateBeatDefenderWindow(carrier: Skater): void {
    const attackDir = carrier.side === 'home' ? 1 : -1;
    const opps = carrier.side === 'home' ? this.awaySkaters : this.homeSkaters;
    const carrierProg = carrier.pos.x * attackDir;

    for (const opp of opps) {
      if (opp.inPenaltyBox || opp.knockdownTimer > 0) {
        carrier.defendersAheadIds.delete(opp.id);
        continue;
      }
      const dx = opp.pos.x * attackDir - carrierProg;
      const dz = Math.abs(opp.pos.z - carrier.pos.z);

      if (dx > 0.1 && dx < 5.0 && dz < 6.0) {
        carrier.defendersAheadIds.add(opp.id);
      } else if (carrier.defendersAheadIds.has(opp.id) && dx <= 0.25 && dx > -5.5 && dz < 6.5) {
        carrier.defendersAheadIds.delete(opp.id);
        carrier.beatDefenderTimer = 3.2;
      } else if (dz > 8.5 || dx < -8.0) {
        carrier.defendersAheadIds.delete(opp.id);
      }
    }
  }

  private fireShot(
    skater: Skater,
    aimX: number,
    aimZ: number,
    isSlapShot: boolean,
    charge: number,
    aura: ReturnType<CoachManager['getTeamAura']>,
    mouseTarget: { x: number; z: number } | null = null,
    trick: TrickShot | null = null,
    deception = 0
  ): void {
    const attackDir = skater.side === 'home' ? 1 : -1;
    const targetNetX = attackDir * getGoalLineX();
    const targetGoalie = skater.side === 'home' ? this.awayGoalie : this.homeGoalie;

    // Pick aim direction:
    // - If mouse cursor is active, aim precisely toward the mouse reticle (with smart corner assist when aiming near enemy net!)
    // - Otherwise, pick open corner opposite goalie or player keyboard Up/Down corner aim.
    const inFrontOfTargetNet = (targetNetX - skater.pos.x) * attackDir > 0.3;
    let aimCornerZ = targetGoalie.duty !== 'in' ? 0 : targetGoalie.pos.z >= 0 ? -0.68 : 0.68;
    // The puck leaves from the blade, which can be a metre to the side of the body
    const fromPuck = (targetNetX - this.puck.pos.x) * attackDir > 0.3;
    const fromX = fromPuck ? this.puck.pos.x : skater.pos.x;
    const fromZ = fromPuck ? this.puck.pos.z : skater.pos.z;
    let dirX = targetNetX - fromX;
    let dirZ = aimCornerZ - fromZ;

    if (mouseTarget) {
      const pointingAtEnemyZone = (mouseTarget.x - skater.pos.x) * attackDir > 0.5;
      const nearEnemyNet =
        Math.abs(mouseTarget.x - targetNetX) < 11.5 && Math.abs(mouseTarget.z) < 4.5;
      if (inFrontOfTargetNet && pointingAtEnemyZone && nearEnemyNet) {
        // Precision mouse corner snipe! Clamp slightly inside the ±0.915m posts so corner clicks score cleanly
        aimCornerZ = THREE.MathUtils.clamp(mouseTarget.z * 0.55, -0.76, 0.76);
        dirX = targetNetX - fromX;
        dirZ = aimCornerZ - fromZ;
      } else {
        // Free directional shot/clear directly toward the mouse cursor anywhere on the ice!
        dirX = mouseTarget.x - skater.pos.x;
        dirZ = mouseTarget.z - skater.pos.z;
      }
    } else if (!inFrontOfTargetNet) {
      // Behind the goal line: center/clear toward free aim direction or slot instead of hitting the back netting
      if (Math.hypot(aimX, aimZ) > 0.25) {
        dirX = aimX * 16;
        dirZ = aimZ * 16;
      } else {
        dirX = targetNetX - attackDir * 5.0 - skater.pos.x;
        dirZ = -skater.pos.z;
      }
    } else {
      if (Math.abs(aimZ) > 0.25) {
        aimCornerZ = THREE.MathUtils.clamp(aimZ * 0.74, -0.74, 0.74);
        dirZ = aimCornerZ - fromZ;
      }
      if (Math.hypot(aimX, aimZ) > 0.35 && Math.sign(aimX) === -attackDir && Math.abs(aimX) > 0.65) {
        dirX = aimX * 16;
        dirZ = aimZ * 16;
      }
    }
    const len = Math.hypot(dirX, dirZ) || 1;
    dirX /= len;
    dirZ /= len;

    const powerStat = skater.spec.stats.shotPower;
    let speed = isSlapShot
      ? (19.5 + powerStat * 0.85 + charge * 6.5) * aura.shotPowerBonus
      : (16.5 + powerStat * 0.72) * aura.shotPowerBonus;

    // Keep elevation cleanly under the 1.22m crossbar so well-aimed shots bury top-shelf instead of sailing over!
    const distToNet = Math.hypot(targetNetX - skater.pos.x, aimCornerZ - skater.pos.z);
    let desiredHeight = isSlapShot ? 0.62 + charge * 0.34 : 0.35 + Math.random() * 0.42;

    let spreadScale = 1;
    if (trick) {
      const spec = TRICK_SHOTS[trick];
      const over = Math.max(0, distToNet - spec.range);
      speed *= spec.power * Math.max(0.6, 1 - over * 0.05);
      desiredHeight = spec.height;
      spreadScale = spec.spread * (1 + over * 0.2);
      this.sound.playTrickShot(skater.pos.x / 30);
      this.hazards.spawnRingBurst(skater.pos.x, skater.pos.z, spec.color, 3.8, 0.55, 2, 0.038, skater.pos);
      this.hazards.spawnSparks(skater.pos.x, RINK_DIMENSIONS.iceY + 0.75, skater.pos.z, spec.color, 22, 7.2);
      this.cameraRig.addShake(0.2);
      this.coachManager.addMeter(skater.side, 4);
      this.crowd.boostExcitement(0.6, false, skater.side);
      this.showBanner(`${spec.label}!`, `#${skater.spec.number} ${skater.spec.name}`, spec.color, 1.05);
    }

    const flightTime = distToNet / Math.max(speed, 12);
    let liftY = THREE.MathUtils.clamp(
      (desiredHeight + 0.5 * 14.5 * flightTime * flightTime) / Math.max(flightTime, 0.16),
      1.2,
      4.4
    );

    // Special character shot modifiers!
    if (skater.crackerShotReady) {
      speed *= 1.38;
      this.puck.crackerBlast = true;
      skater.crackerShotReady = false;
      this.sound.playFireworkPop();
      this.hazards.spawnFireworkBurst(skater.pos.x, RINK_DIMENSIONS.iceY + 0.65, skater.pos.z, '#ff6438');
      this.cameraRig.addShake(0.4);
    }
    if (skater.ricochetShotReady) {
      this.puck.ricochetTimer = 4.6;
      skater.ricochetShotReady = false;
      this.sound.playSlimeSplat();
      this.hazards.spawnRingBurst(skater.pos.x, skater.pos.z, '#a6ff38', 3.4, 0.45, 2, 0.038, skater.pos);
      this.hazards.spawnSparks(skater.pos.x, RINK_DIMENSIONS.iceY + 0.5, skater.pos.z, '#a6ff38', 16, 6.5);
    }
    if (skater.owlSwoopReady || aura.auroraCurveActive) {
      this.puck.auroraCurveSide = skater.side;
      this.puck.auroraCurveTimer = 2.8;
      if (skater.owlSwoopReady) {
        speed *= 1.26;
        liftY = 3.1;
        skater.owlSwoopReady = false;
        this.sound.playBlinkShimmer();
        this.hazards.spawnRingBurst(skater.pos.x, skater.pos.z, '#a882ff', 3.8, 0.48, 2, 0.038, skater.pos);
        this.hazards.spawnSparks(skater.pos.x, RINK_DIMENSIONS.iceY + 0.9, skater.pos.z, '#b894ff', 16, 6.2);
      }
    }
    if (this.puck.cometTimer > 0 && (!this.puck.cometSide || this.puck.cometSide === skater.side)) {
      speed *= 1.3;
      this.hazards.spawnRingBurst(skater.pos.x, skater.pos.z, '#ffaa38', 3.6, 0.45, 1, 0.038, skater.pos);
      this.hazards.spawnSparks(skater.pos.x, RINK_DIMENSIONS.iceY + 0.5, skater.pos.z, '#ffba42', 14, 7.2);
    }

    // Shots spread with distance, slap power, fatigue and hands, so corners are earned by getting closer
    const spread =
      (0.034 - powerStat * 0.0014 + (isSlapShot ? 0.01 : 0)) * (1.25 - 0.25 * skater.stamina) +
      Math.max(0, distToNet - 9) * 0.0012;
    const wobble = (Math.random() + Math.random() - 1) * spread * spreadScale * 2.2;
    const cosW = Math.cos(wobble);
    const sinW = Math.sin(wobble);
    const aimedX = dirX;
    dirX = aimedX * cosW - dirZ * sinW;
    dirZ = aimedX * sinW + dirZ * cosW;

    const kind = this.pickShotKind(skater, dirX, dirZ, isSlapShot, distToNet);
    skater.yaw = Math.atan2(dirX, dirZ);
    skater.shotFollowThrough = kind === 'slap' || kind === 'onetimer' ? 0.44 : kind === 'snap' ? 0.24 : 0.32;
    skater.windupCharge = 0;
    skater.triggerShotContact(this.puck.pos, dirX, dirZ, kind);

    this.puck.releaseWithImpulse(dirX * speed, liftY, dirZ * speed, skater.side, skater.id, 0.26);
    this.armPotentialIcing(skater);
    this.puck.shotTimer = 2;
    this.puck.trickShot = trick;
    this.puck.deception = deception;
    this.boxscore[skater.side].attempts++;
    this.lastShotSlap = isSlapShot;
    this.sound.playShot(isSlapShot, skater.pos.x / 30);
    this.coachManager.addMeter(skater.side, isSlapShot ? 6 : 4);
    if (isSlapShot && charge > 0.65) {
      this.cameraRig.addShake(0.2);
      this.hazards.spawnSparks(this.puck.pos.x, RINK_DIMENSIONS.iceY + 0.15, this.puck.pos.z, '#ffe49e', 8, 4.5);
    }
  }

  private nearestOpponentDist(skater: Skater): number {
    let best = Infinity;
    for (const o of skater.side === 'home' ? this.awaySkaters : this.homeSkaters) {
      if (o.inPenaltyBox || o.knockdownTimer > 0) continue;
      best = Math.min(best, Math.hypot(o.pos.x - skater.pos.x, o.pos.z - skater.pos.z));
    }
    return best;
  }

  /** Trick shots need a net to aim at and nothing else going on. */
  private canTrickShot(skater: Skater): boolean {
    const ahead = getGoalLineX() - skater.pos.x * (skater.side === 'home' ? 1 : -1);
    return (
      ahead > 1 &&
      Math.hypot(ahead, skater.pos.z) < 19.5 &&
      !skater.isBoulderRolling &&
      !skater.isRibbonSpinActive &&
      !skater.isAirborne
    );
  }

  private beginTrick(s: Skater, trick: TrickShot, mouse: { x: number; z: number } | null): void {
    const spec = TRICK_SHOTS[trick];
    const dist = Math.hypot(getGoalLineX() - Math.abs(s.pos.x), s.pos.z);
    const deception =
      spec.deception * (this.lastTrick[s.side] === trick ? 0.45 : 1) * Math.max(0.2, 1 - Math.max(0, dist - spec.range) * 0.2);
    this.lastTrick[s.side] = trick;
    s.beginTrickShot(trick, deception, mouse);
    const goalie = s.side === 'home' ? this.awayGoalie : this.homeGoalie;
    const nerves = this.awayInput.isConnected() || goalie.side === 'home' ? 'pro' : this.settings.difficulty;
    // The goalie leans the way the puck is being shown
    const shown = Math.sign(this.puck.pos.z - s.pos.z) || 1;
    goalie.buyFake(shown, deception, spec.windup + 0.12, nerves);
  }

  /** Lets go of trick shots whose windup is over, or loses them. */
  private stepTrickShots(delta: number, skaters: Skater[], auras: Record<'home' | 'away', ReturnType<CoachManager['getTeamAura']>>): void {
    for (const s of skaters) {
      const plan = s.pendingTrick;
      if (!plan) continue;
      if (this.puck.owner?.id !== s.id || !s.canAct) {
        s.pendingTrick = null;
        continue;
      }
      plan.timer -= delta;
      if (plan.timer > 0) continue;
      s.pendingTrick = null;
      if (Math.random() < fumbleChance(plan.type, s, this.nearestOpponentDist(s))) {
        this.puck.releaseWithImpulse(s.vel.x * 0.8, 0.6, s.vel.z * 0.8, s.side, s.id, 0.1);
        applyBobble(this.puck, s);
        this.trickFumbles++;
        if (this.tutorial) this.tutorial.hint = 'You lost the handle. That is the risk of a trick, so try again.';
        this.sound.playPass(0.2, s.pos.x / 30);
        this.sound.playCrowdOoh();
        this.showBanner('LOST THE HANDLE!', `#${s.spec.number} ${s.spec.name}`, '#ffb38a', 1);
        continue;
      }
      this.trickShots++;
      this.noteTutorial('trick');
      this.fireShot(s, 0, 0, false, 0, auras[s.side], plan.mouse, plan.type, plan.deception);
    }
  }

  /** Names the shot from the situation, which decides how the body follows through. */
  private pickShotKind(skater: Skater, dirX: number, dirZ: number, slap: boolean, distToNet: number): ActionKind {
    if (slap) return 'slap';
    // Straight off a pass, before the puck has settled on the blade
    if (this.puck.heldTimer < 0.2 && distToNet > 4) return 'onetimer';
    const bladeSide = skater.spec.handedness === 'R' ? -1 : 1;
    const across = (dirX * Math.cos(skater.yaw) - dirZ * Math.sin(skater.yaw)) * bladeSide;
    if (across > 0.45) return 'backhand';
    return distToNet < 7 ? 'snap' : 'wrist';
  }

  private firePass(
    skater: Skater,
    target: Skater | null,
    isSaucer: boolean,
    aura: ReturnType<CoachManager['getTeamAura']>,
    fallbackAimX = 0,
    fallbackAimZ = 0,
    passCharge = 0
  ): void {
    const charge = THREE.MathUtils.clamp(passCharge, 0, 1);
    const hasFallback = Math.hypot(fallbackAimX, fallbackAimZ) > 0.2;
    let dirX = hasFallback ? fallbackAimX : Math.sin(skater.yaw);
    let dirZ = hasFallback ? fallbackAimZ : Math.cos(skater.yaw);
    const initLen = Math.hypot(dirX, dirZ) || 1;
    dirX /= initLen;
    dirZ /= initLen;

    // Ensure release position starts cleanly inside the rink & outside goal cages so passes never bounce back off a board/post on frame 0!
    this.tmpVec.set(0, 0, 0);
    resolveRinkBounds(
      this.puck.pos,
      this.tmpVec,
      MATCH_CONFIG.puckRadius + 0.14,
      0,
      false,
      this.arenaModifiers.getActiveShape() ?? undefined
    );
    resolveSkaterGoalCageCollision(this.puck.pos, this.tmpVec, MATCH_CONFIG.puckRadius + 0.12);

    let dist = 10;
    if (target) {
      dist = Math.hypot(target.pos.x - this.puck.pos.x, target.pos.z - this.puck.pos.z) || 1;
    }

    const baseSpeed = THREE.MathUtils.clamp(
      11.5 + dist * 0.48 + skater.spec.stats.passing * 0.38,
      12.5,
      22.5
    );
    const speed =
      THREE.MathUtils.clamp(baseSpeed * (1 + charge * 0.58) + charge * 3.0, 12.5, 34.0) *
      aura.passSpeedBonus;

    if (target) {
      const flightTime = THREE.MathUtils.clamp(dist / Math.max(speed, 10), 0.05, 0.65);
      // True skater-to-target forward vector (guaranteed to point forward even if blade tip is already close to target!)
      const fwdToTargetX = target.pos.x - skater.pos.x;
      const fwdToTargetZ = target.pos.z - skater.pos.z;
      const fwdLen = Math.hypot(fwdToTargetX, fwdToTargetZ) || 1;
      const fwdNx = fwdToTargetX / fwdLen;
      const fwdNz = fwdToTargetZ / fwdLen;

      let leadX = target.pos.x + target.vel.x * flightTime * 0.62;
      let leadZ = target.pos.z + target.vel.z * flightTime * 0.62;

      // Guard 1: if receiver is skating back toward passer, never let lead prediction pull behind target!
      let dx = leadX - this.puck.pos.x;
      let dz = leadZ - this.puck.pos.z;
      if (dx * fwdNx + dz * fwdNz <= 0.15) {
        leadX = target.pos.x;
        leadZ = target.pos.z;
        dx = leadX - this.puck.pos.x;
        dz = leadZ - this.puck.pos.z;
      }

      // Guard 2: if passer's blade was already level with or slightly past a close teammate,
      // push the puck gently FORWARD in the skater-to-target direction instead of firing backward!
      const lDist = Math.hypot(dx, dz);
      if (lDist < 0.35 || dx * fwdNx + dz * fwdNz <= 0.15 * lDist) {
        dirX = fwdNx;
        dirZ = fwdNz;
      } else {
        dirX = dx / lDist;
        dirZ = dz / lDist;
      }
      this.puck.passTargetId = target.id;
      this.puck.passTimer = Math.max(1.35, flightTime + 0.65);
    }

    const liftY = isSaucer ? THREE.MathUtils.lerp(2.75, 3.65, charge) : 0.08;

    skater.yaw = Math.atan2(dirX, dirZ);
    skater.shotFollowThrough = 0.17 + charge * 0.12;
    skater.triggerShotContact(this.puck.pos, dirX, dirZ, 'pass');
    // Sync prevPos at release and apply short grace timer so trailing teammates or adjacent bodies cannot snatch the pass backward on frame 0!
    this.puck.prevPos.copy(this.puck.pos);
    this.puck.releaseWithImpulse(dirX * speed, liftY, dirZ * speed, skater.side, skater.id, 0);
    this.armPotentialIcing(skater);
    this.puck.passSourceId = skater.id;
    this.puck.passSourceCooldown = 0.36;
    this.puck.passGraceTimer = 0.11;
    this.sound.playPass(charge);
    if (charge >= 0.35) {
      this.hazards.spawnSparks(
        this.puck.pos.x,
        RINK_DIMENSIONS.iceY + 0.12,
        this.puck.pos.z,
        charge > 0.78 ? '#88ffff' : '#5cf2c8',
        Math.round(5 + charge * 7),
        3.6 + charge * 2.8
      );
    }
    this.coachManager.addMeter(skater.side, 2.5 + charge * 1.0);

    // If a human player passed to a teammate, immediately switch control to the receiver!
    if (target && !target.inPenaltyBox) {
      if (skater.side === 'home') {
        this.controlledSkater = target;
      } else if (skater.side === 'away' && this.awayInput.isConnected()) {
        this.awayControlledSkater = target;
      }
    }
  }

  private tryAiTrick(s: Skater, dec: { slapShot: boolean }): boolean {
    if (dec.slapShot || !this.canTrickShot(s)) return false;
    const alone = this.isOnBreakaway(s);
    if (!alone && s.beatDefenderTimer <= 0) return false;
    const ahead = getGoalLineX() - Math.abs(s.pos.x);
    const trick = pickAiTrick(s, Math.hypot(ahead, s.pos.z), this.nearestOpponentDist(s), alone);
    // Aims where the goalie is not, rather than at a corner picked before the fake
    if (trick) this.beginTrick(s, trick, null);
    return trick !== null;
  }

  private executePlayerTrick(skater: Skater, moveX: number, moveZ: number): void {
    // Pick trick flavor from input relative to velocity direction (avoids fast yaw snapping collapsing latDot!)
    const speed = Math.hypot(skater.vel.x, skater.vel.z);
    const refX = speed > 1.8 ? skater.vel.x / speed : Math.sin(skater.yaw);
    const refZ = speed > 1.8 ? skater.vel.z / speed : Math.cos(skater.yaw);
    const rightX = -refZ;
    const rightZ = refX;
    const latDot = moveX * rightX + moveZ * rightZ;
    const fwdDot = moveX * refX + moveZ * refZ;

    let type: TrickType = 'spin';
    if (Math.abs(latDot) > 0.36) {
      type = latDot > 0 ? 'toedrag_right' : 'toedrag_left';
    } else if (fwdDot > 0.72) {
      type = 'airflip';
    } else if (fwdDot < -0.4) {
      type = 'pullback';
    }

    if (skater.startTrick(type)) {
      // Colour of the trick shot that a tap on Shoot would now give
      const human = skater === this.controlledSkater ? !this.autoPlay : skater === this.awayControlledSkater && this.awayInput.isConnected();
      if (human && skater.readyTrick && this.canTrickShot(skater)) {
        this.hazards.spawnRingBurst(skater.pos.x, skater.pos.z, TRICK_SHOTS[skater.readyTrick].color, 2.2, 0.5, 1, 0.038, skater.pos);
      }
      this.sound.playIceScrape();
      this.hazards.spawnSparks(skater.pos.x, RINK_DIMENSIONS.iceY + 0.15, skater.pos.z, skater.team.accentColor, 7, 3.8);

      // Check if trick fooled a nearby defender -> bonus Crowd Hype & Coach Meter!
      const opps = skater.side === 'home' ? this.awaySkaters : this.homeSkaters;
      for (const opp of opps) {
        if (!opp.inPenaltyBox && Math.hypot(opp.pos.x - skater.pos.x, opp.pos.z - skater.pos.z) < 3.4) {
          skater.beatDefenderTimer = 2.6;
          this.coachManager.addMeter(skater.side, 8);
          this.crowd.boostExcitement(0.62);
          break;
        }
      }
    }
  }

  private tryActivateSkaterSkill(skater: Skater): void {
    if (!skater.canAct || skater.skillCooldown > 0) return;

    const sk = skater.spec.skill;
    skater.skillCooldown = sk.cooldownSec;
    skater.skillActiveTimer = sk.durationSec;

    const mates = skater.side === 'home' ? this.homeSkaters : this.awaySkaters;
    const opps = skater.side === 'home' ? this.awaySkaters : this.homeSkaters;
    const fx = Math.sin(skater.yaw);
    const fz = Math.cos(skater.yaw);

    this.hazards.spawnRingBurst(skater.pos.x, skater.pos.z, sk.color, 4.8, 0.58, 2, 0.038, skater.pos);
    this.coachManager.addMeter(skater.side, 5);

    switch (sk.id) {
      // --- NORDIC HUMANS ---
      case 'sauna_loyly_burst':
        this.sound.playSteamBurst();
        this.hazards.meltEnemyPatches(skater.side, skater.pos.x, skater.pos.z, 7.2);
        this.hazards.spawnSteamCloud(skater.pos.x, skater.pos.z, 3.2, 12, '#fff0db');
        this.hazards.spawnRingBurst(skater.pos.x, skater.pos.z, '#ffae52', 6.4, 0.68, 3, 0.038, skater.pos);
        this.hazards.spawnSparks(skater.pos.x, RINK_DIMENSIONS.iceY + 0.9, skater.pos.z, '#ffcf8f', 22, 7.2);
        this.cameraRig.addShake(0.28);
        for (const opp of opps) {
          if (opp.inPenaltyBox) continue;
          const dx = opp.pos.x - skater.pos.x;
          const dz = opp.pos.z - skater.pos.z;
          const d = Math.hypot(dx, dz);
          if (d < 5.2 && d > 0.01) {
            if (opp.applyKnockdown((dx / d) * 10.5, (dz / d) * 10.5, 1.15)) {
              // Dislodge puck cleanly whenever an opponent is blasted off their skates!
              if (this.puck.owner?.id === opp.id) {
                this.puck.releaseWithImpulse((dx / d) * 8.0, 2.0, (dz / d) * 8.0, skater.side, skater.id, 0.3);
              }
            }
          }
        }
        break;

      case 'valkyrie_shock_check':
        this.sound.playSkillCast(440);
        skater.shockCheckReady = true;
        skater.shockCheckTimer = sk.durationSec;
        skater.checkCooldown = 0;
        skater.startCheckLunge(true);
        this.hazards.spawnDirectionalCone(skater.pos.x, skater.pos.z, skater.yaw, '#7cc8ff', 5.4, 2.8, 0.56);
        this.hazards.spawnSparks(skater.pos.x, RINK_DIMENSIONS.iceY + 0.8, skater.pos.z, '#b8f2ff', 16, 6.4);
        // Immediate frost shockwave stagger in front cone!
        for (const opp of opps) {
          if (opp.inPenaltyBox || opp.knockdownTimer > 0) continue;
          const dx = opp.pos.x - skater.pos.x;
          const dz = opp.pos.z - skater.pos.z;
          const d = Math.hypot(dx, dz);
          if (d < 4.4 && d > 0.01) {
            const dot = (dx * fx + dz * fz) / d;
            if (dot > 0.45) {
              opp.slowDebuffTimer = Math.max(opp.slowDebuffTimer, 1.8);
              opp.vel.x += (dx / d) * 5.2;
              opp.vel.z += (dz / d) * 5.2;
            }
          }
        }
        break;

      case 'birch_split_fake': {
        this.sound.playBlinkShimmer();
        const attackDir = skater.side === 'home' ? 1 : -1;
        const enemyNetX = attackDir * getGoalLineX();
        // Aim decoy toward the opposite corner of the net from Mikko so it genuinely pulls the goalie out of position!
        const decoyTargetZ = skater.pos.z >= 0 ? -4.2 : 4.2;
        let dx = enemyNetX - skater.pos.x;
        let dz = decoyTargetZ - skater.pos.z;
        const len = Math.hypot(dx, dz) || 1;
        dx /= len;
        dz /= len;
        this.hazards.spawnDecoyPuck(skater.pos.x, skater.pos.z, dx * 20, dz * 20);
        this.hazards.spawnSparks(skater.pos.x, RINK_DIMENSIONS.iceY + 0.35, skater.pos.z, '#d8f1ff', 16, 5.8);
        break;
      }

      case 'sisu_rally':
        this.sound.playHornBlast();
        this.hazards.spawnEnergyPillar(skater.pos.x, skater.pos.z, '#ffd166', 1.15, 6.5, 0.78);
        this.hazards.spawnRingBurst(skater.pos.x, skater.pos.z, '#ffd166', 9.5, 0.72, 3, 0.038, skater.pos);
        this.hazards.spawnSparks(skater.pos.x, RINK_DIMENSIONS.iceY + 1.0, skater.pos.z, '#ffe48a', 20, 6.8);
        for (const m of mates) {
          if (m.inPenaltyBox) continue;
          if (Math.hypot(m.pos.x - skater.pos.x, m.pos.z - skater.pos.z) < 12.5) {
            m.stamina = 1.0;
            m.slowDebuffTimer = 0; // True Finnish Sisu shakes off slows!
            m.speedBuffTimer = Math.max(m.speedBuffTimer, 5.0);
            m.unTrippableTimer = Math.max(m.unTrippableTimer, 5.2);
            if (m.id !== skater.id) {
              this.hazards.spawnTether(skater.pos, m.pos, '#ffd466', 0.55, 0.065, false);
              this.hazards.spawnRingBurst(m.pos.x, m.pos.z, '#ffd466', 2.8, 0.45, 1, 0.038, m.pos);
            }
          }
        }
        break;

      case 'frost_trail_surge':
        this.sound.playIceScrape();
        this.sound.playSkillCast(640);
        skater.speedBuffTimer = Math.max(skater.speedBuffTimer, 2.8);
        skater.frostTrailAccum = 0;
        skater.vel.x += fx * 4.2;
        skater.vel.z += fz * 4.2;
        this.hazards.spawnIcePatch('frost_ribbon', skater.side, skater.pos.x, skater.pos.z, 1.5, 3.8);
        this.hazards.spawnSparks(skater.pos.x, RINK_DIMENSIONS.iceY + 0.4, skater.pos.z, '#7ceeff', 18, 6.4);
        break;

      // --- SÁMI NATIVES ---
      case 'lasso_puck_snatch': {
        this.sound.playLassoWhip();
        const dPuck = Math.hypot(this.puck.pos.x - skater.pos.x, this.puck.pos.z - skater.pos.z);
        if (dPuck < 7.6 && this.puck.pos.y < RINK_DIMENSIONS.iceY + 1.4 && this.puck.owner?.id !== skater.id) {
          this.hazards.spawnTether(skater.pos, this.puck.pos, '#f2bd3d', 0.46, 0.08, true);
          this.hazards.spawnRingBurst(this.puck.pos.x, this.puck.pos.z, '#f2bd3d', 2.8, 0.4);
          this.hazards.spawnSparks(this.puck.pos.x, RINK_DIMENSIONS.iceY + 0.35, this.puck.pos.z, '#ffe478', 16, 6.2);
          if (this.puck.owner) {
            const victim = opps.find((o) => o.id === this.puck.owner?.id);
            if (victim) victim.slowDebuffTimer = Math.max(victim.slowDebuffTimer, 1.2);
          }
          this.setPuckOwner(skater);
          this.puck.passTargetId = null;
          this.puck.passTimer = 0;
          this.puck.pickupCooldown = 0.28;
        } else {
          // Visual forward whip attempt + 55% cooldown refund if puck was out of range!
          this.tmpVec2.set(skater.pos.x + fx * 5.2, RINK_DIMENSIONS.iceY + 0.1, skater.pos.z + fz * 5.2);
          this.hazards.spawnTether(skater.pos, this.tmpVec2, '#f2bd3d', 0.3, 0.06, true);
          skater.skillCooldown = sk.cooldownSec * 0.45;
        }
        break;
      }

      case 'stag_rush':
        this.sound.playHornBlast();
        skater.knockdownImmuneTimer = Math.max(skater.knockdownImmuneTimer, 2.4);
        skater.unTrippableTimer = Math.max(skater.unTrippableTimer, 2.4);
        skater.vel.x = fx * 9.8;
        skater.vel.z = fz * 9.8;
        this.hazards.spawnEnergyPillar(skater.pos.x, skater.pos.z, '#6bf7ce', 0.95, 5.2, 0.55);
        this.hazards.spawnSparks(skater.pos.x, RINK_DIMENSIONS.iceY + 0.65, skater.pos.z, '#64ffd6', 20, 7.0);
        break;

      case 'harmonic_pulse':
        this.sound.playJingleChime();
        this.hazards.spawnRingBurst(skater.pos.x, skater.pos.z, '#52e8ff', 7.4, 0.72, 3, 0.038, skater.pos);
        this.hazards.spawnEnergyPillar(skater.pos.x, skater.pos.z, '#46f2b5', 1.1, 4.8, 0.65);
        this.hazards.spawnSparks(skater.pos.x, RINK_DIMENSIONS.iceY + 0.85, skater.pos.z, '#6efce0', 22, 6.4, 3.0);
        for (const opp of opps) {
          if (opp.inPenaltyBox) continue;
          if (Math.hypot(opp.pos.x - skater.pos.x, opp.pos.z - skater.pos.z) < 7.0) {
            opp.slowDebuffTimer = Math.max(opp.slowDebuffTimer, 3.6);
            // Genuinely disrupt enemy poke-checks & sweeps!
            opp.pokeTimer = 0;
            opp.sweepTripTimer = 0;
            opp.pokeCooldown = Math.max(opp.pokeCooldown, 2.5);
            this.hazards.spawnRingBurst(opp.pos.x, opp.pos.z, '#52e8ff', 2.2, 0.42, 1, 0.038, opp.pos);
          }
        }
        break;

      case 'aurora_blink_deke': {
        this.sound.playBlinkShimmer();
        const startPos = skater.pos.clone();
        const carryingPuck = this.puck.owner?.id === skater.id;

        // Ice-safe stepped blink: respects rounded rink corners AND never clips inside/through goal cages!
        const steps = 8;
        const stepDist = 3.8 / steps;
        this.tmpVec2.set(0, 0, 0);
        for (let i = 0; i < steps; i++) {
          skater.pos.x += fx * stepDist;
          skater.pos.z += fz * stepDist;
          resolveRinkBounds(
            skater.pos,
            this.tmpVec2,
            MATCH_CONFIG.skaterRadius,
            0,
            false,
            this.arenaModifiers.getActiveShape() ?? undefined
          );
          resolveSkaterGoalCageCollision(skater.pos, this.tmpVec2, MATCH_CONFIG.skaterRadius);
        }
        // Lightweight local separation so blinking skater never lands inside another skater/goalie without mid-loop global solve
        const blinkR = this.getSkaterBodyRadius(skater);
        for (const other of [...this.homeSkaters, ...this.awaySkaters]) {
          if (other.id === skater.id || other.inPenaltyBox) continue;
          const minSep = blinkR + this.getSkaterBodyRadius(other) + 0.08;
          const bx = skater.pos.x - other.pos.x;
          const bz = skater.pos.z - other.pos.z;
          const bd = Math.hypot(bx, bz);
          if (bd < minSep) {
            const nx = bd > 1e-4 ? bx / bd : fx;
            const nz = bd > 1e-4 ? bz / bd : fz;
            skater.pos.x = other.pos.x + nx * minSep;
            skater.pos.z = other.pos.z + nz * minSep;
          }
        }
        for (const g of [this.homeGoalie, this.awayGoalie]) {
          const minSep = blinkR + MATCH_CONFIG.goalieRadius + 0.1;
          const bx = skater.pos.x - g.pos.x;
          const bz = skater.pos.z - g.pos.z;
          const bd = Math.hypot(bx, bz);
          if (bd < minSep) {
            const nx = bd > 1e-4 ? bx / bd : g.forwardDirX;
            const nz = bd > 1e-4 ? bz / bd : 0;
            skater.pos.x = g.pos.x + nx * minSep;
            skater.pos.z = g.pos.z + nz * minSep;
          }
        }
        resolveRinkBounds(
          skater.pos,
          this.tmpVec2,
          blinkR,
          0,
          false,
          this.arenaModifiers.getActiveShape() ?? undefined
        );
        resolveSkaterGoalCageCollision(skater.pos, this.tmpVec2, blinkR);
        skater.knockdownImmuneTimer = Math.max(skater.knockdownImmuneTimer, 0.5);
        skater.unTrippableTimer = Math.max(skater.unTrippableTimer, 0.5);
        skater.vel.x = fx * Math.max(Math.hypot(skater.vel.x, skater.vel.z), skater.maxSpeed * 1.15);
        skater.vel.z = fz * Math.max(Math.hypot(skater.vel.x, skater.vel.z), skater.maxSpeed * 1.15);
        skater.syncTransform();

        // Keep carried puck cleanly synced to Jovnna's blade after phase-blink!
        if (carryingPuck) {
          skater.getBladeWorldPosition(this.puck.pos);
          this.puck.prevPos.copy(this.puck.pos);
        }

        this.hazards.spawnAfterimage(startPos.x, startPos.z, skater.yaw, '#46f2b5');
        this.hazards.spawnTether(startPos, skater.pos, '#46f2b5', 0.48, 0.11, false);
        this.hazards.spawnEnergyPillar(skater.pos.x, skater.pos.z, '#46f2b5', 0.85, 5.4, 0.52);
        this.hazards.spawnRingBurst(skater.pos.x, skater.pos.z, '#7cffd8', 3.8, 0.48, 2, 0.038, skater.pos);
        this.hazards.spawnSparks(skater.pos.x, RINK_DIMENSIONS.iceY + 0.8, skater.pos.z, '#52ffd0', 20, 6.8);
        break;
      }

      case 'owl_swoop_onetimer':
        this.sound.playBlinkShimmer();
        skater.owlSwoopReady = true;
        skater.owlLeapTimer = 0.72; // Graceful aerial glide right over ice puddles!
        skater.vel.x = fx * Math.max(skater.maxSpeed * 1.25, Math.hypot(skater.vel.x, skater.vel.z) + 3.2);
        skater.vel.z = fz * Math.max(skater.maxSpeed * 1.25, Math.hypot(skater.vel.x, skater.vel.z) + 3.2);
        this.hazards.spawnRingBurst(skater.pos.x, skater.pos.z, '#9b7dff', 4.2, 0.52, 2, 0.038, skater.pos);
        this.hazards.spawnSparks(skater.pos.x, RINK_DIMENSIONS.iceY + 0.9, skater.pos.z, '#b894ff', 18, 6.2, 3.0);
        break;

      // --- SANTA'S JOULUTONTUT ---
      case 'molasses_glaze':
        this.sound.playSlimeSplat();
        this.hazards.spawnIcePatch('molasses', skater.side, skater.pos.x - fx * 1.1, skater.pos.z - fz * 1.1, 3.8, 7.5);
        this.hazards.spawnSparks(skater.pos.x - fx * 1.1, RINK_DIMENSIONS.iceY + 0.25, skater.pos.z - fz * 1.1, '#d98434', 16, 5.2);
        break;

      case 'jingle_bell_ring':
        this.sound.playJingleChime();
        this.hazards.spawnJingleBells(skater.pos.x, skater.pos.z, 6);
        this.hazards.spawnRingBurst(skater.pos.x, skater.pos.z, '#ffd857', 6.2, 0.65, 3, 0.038, skater.pos);
        this.hazards.spawnSparks(skater.pos.x, RINK_DIMENSIONS.iceY + 1.0, skater.pos.z, '#ffe878', 22, 6.8);
        for (const opp of opps) {
          if (opp.inPenaltyBox) continue;
          if (Math.hypot(opp.pos.x - skater.pos.x, opp.pos.z - skater.pos.z) < 5.4) {
            opp.stunTimer = Math.max(opp.stunTimer, 1.45);
            this.hazards.spawnRingBurst(opp.pos.x, opp.pos.z, '#ffe464', 2.2, 0.42, 1, 0.038, opp.pos);
            if (this.puck.owner?.id === opp.id) {
              this.puck.releaseWithImpulse((Math.random() - 0.5) * 6, 1.8, (Math.random() - 0.5) * 6, opp.side, opp.id, 0.35);
            }
          }
        }
        break;

      case 'ribbon_spin_storm':
        this.sound.playJingleChime();
        skater.knockdownImmuneTimer = Math.max(skater.knockdownImmuneTimer, 2.0);
        skater.unTrippableTimer = Math.max(skater.unTrippableTimer, 2.0);
        skater.trickCooldown = 0;
        skater.startTrick('spin');
        this.hazards.spawnRingBurst(skater.pos.x, skater.pos.z, '#ff4d72', 4.6, 0.55, 2, 0.038, skater.pos);
        this.hazards.spawnSparks(skater.pos.x, RINK_DIMENSIONS.iceY + 0.85, skater.pos.z, '#ffe066', 18, 6.4);
        break;

      case 'sleigh_bell_warp':
        this.sound.playJingleChime();
        skater.speedBuffTimer = Math.max(skater.speedBuffTimer, 3.5);
        skater.stamina = 1.0;
        this.hazards.spawnEnergyPillar(skater.pos.x, skater.pos.z, '#ffe375', 0.9, 5.5, 0.58);
        this.hazards.spawnSparks(skater.pos.x, RINK_DIMENSIONS.iceY + 0.8, skater.pos.z, '#ffe878', 22, 7.2);
        break;

      case 'christmas_cracker_slap':
        this.sound.playFireworkPop();
        skater.crackerShotReady = true;
        this.hazards.spawnFireworkBurst(skater.pos.x, RINK_DIMENSIONS.iceY + 0.85, skater.pos.z, '#ff7d38');
        break;

      // --- TROLLS / SNOTGURGLES ---
      case 'mucus_splat': {
        this.sound.playSlimeSplat();
        const tx = skater.pos.x + fx * 2.4;
        const tz = skater.pos.z + fz * 2.4;
        this.tmpVec2.set(tx, RINK_DIMENSIONS.iceY + 0.1, tz);
        this.hazards.spawnTether(skater.pos, this.tmpVec2, '#9cf52c', 0.34, 0.085, true);
        this.hazards.spawnIcePatch('mucus', skater.side, tx, tz, 3.0, 7.5);
        this.hazards.spawnSparks(tx, RINK_DIMENSIONS.iceY + 0.25, tz, '#b8ff42', 16, 5.6);
        break;
      }

      case 'avalanche_slam':
        this.sound.playQuakeBoom();
        skater.knockdownImmuneTimer = Math.max(skater.knockdownImmuneTimer, 2.2);
        skater.unTrippableTimer = Math.max(skater.unTrippableTimer, 2.2);
        skater.checkLungeTimer = 2.0;
        skater.vel.x = fx * 10.4;
        skater.vel.z = fz * 10.4;
        this.cameraRig.addShake(0.28);
        this.hazards.spawnRingBurst(skater.pos.x, skater.pos.z, '#8ed438', 5.2, 0.58, 2, 0.038, skater.pos);
        this.hazards.spawnSparks(skater.pos.x, RINK_DIMENSIONS.iceY + 0.7, skater.pos.z, '#c8f4ff', 20, 6.8);
        break;

      case 'stink_cloud_shroud':
        this.sound.playBelch();
        this.hazards.spawnIcePatch('stink_cloud', skater.side, skater.pos.x, skater.pos.z, 4.6, 6.0);
        this.hazards.spawnSteamCloud(skater.pos.x, skater.pos.z, 3.0, 10, '#8fe82c');
        this.referee.blindedTimer = Math.max(this.referee.blindedTimer, 3.0);
        break;

      case 'slime_lash_steal': {
        this.sound.playSlimeSplat();
        const dPuck = Math.hypot(this.puck.pos.x - skater.pos.x, this.puck.pos.z - skater.pos.z);
        if (dPuck < 7.0 && this.puck.pos.y < RINK_DIMENSIONS.iceY + 1.4 && this.puck.owner?.id !== skater.id) {
          this.hazards.spawnTether(skater.pos, this.puck.pos, '#a6ff38', 0.46, 0.095, true);
          this.hazards.spawnRingBurst(this.puck.pos.x, this.puck.pos.z, '#a6ff38', 2.8, 0.42);
          this.hazards.spawnSparks(this.puck.pos.x, RINK_DIMENSIONS.iceY + 0.35, this.puck.pos.z, '#b8ff42', 16, 6.2);
          if (this.puck.owner) {
            const victim = opps.find((o) => o.id === this.puck.owner?.id);
            if (victim) victim.slowDebuffTimer = Math.max(victim.slowDebuffTimer, 2.8);
          }
          this.setPuckOwner(skater);
          this.puck.passTargetId = null;
          this.puck.passTimer = 0;
          this.puck.pickupCooldown = 0.28;
        } else {
          this.tmpVec2.set(skater.pos.x + fx * 4.8, RINK_DIMENSIONS.iceY + 0.1, skater.pos.z + fz * 4.8);
          this.hazards.spawnTether(skater.pos, this.tmpVec2, '#a6ff38', 0.3, 0.075, true);
          skater.skillCooldown = sk.cooldownSec * 0.45;
        }
        break;
      }

      case 'ricochet_boulder_slap':
        this.sound.playSlimeSplat();
        skater.ricochetShotReady = true;
        this.hazards.spawnRingBurst(skater.pos.x, skater.pos.z, '#b8ff47', 4.4, 0.52, 2, 0.038, skater.pos);
        this.hazards.spawnSparks(skater.pos.x, RINK_DIMENSIONS.iceY + 0.7, skater.pos.z, '#b8ff47', 18, 6.5);
        break;
    }

    if (
      skater.id === this.controlledSkater.id ||
      (this.awayInput.isConnected() && skater.id === this.awayControlledSkater?.id)
    ) {
      this.showBanner(sk.name.toUpperCase(), sk.shortDesc, sk.color, 1.5);
    }
  }

  private executeCoachSpell(side: 'home' | 'away', tier: 1 | 2 | 3): void {
    const spell = this.coachManager.tryCastSpell(side, tier);
    if (!spell) return;
    if (side === 'home') this.noteTutorial('spell');

    const team = side === 'home' ? this.homeTeam : this.awayTeam;
    const mates = side === 'home' ? this.homeSkaters : this.awaySkaters;
    const opps = side === 'home' ? this.awaySkaters : this.homeSkaters;
    const coachX = side === 'home' ? -8.8 : 8.8;
    const coachZ = -(RINK_DIMENSIONS.width / 2) + 0.6;

    this.sound.playCoachSpell();
    this.crowd.boostExcitement(0.86, tier === 3);
    this.hazards.spawnEnergyPillar(coachX, coachZ, spell.color, 1.2, 8.0, 0.9);
    this.hazards.spawnRingBurst(coachX, coachZ, spell.color, 10.0, 0.75, 2);
    this.showBanner(
      `${team.coach.name.toUpperCase()}: ${spell.name.toUpperCase()}!`,
      spell.shortDesc,
      spell.color,
      2.6
    );

    switch (spell.id) {
      case 'sauna_steam_aura':
        this.sound.playSteamBurst();
        this.hazards.meltEnemyPatches(side, 0, 0, 40);
        this.hazards.spawnSteamCloud(0, 0, 14.0, 18, '#fff0d8');
        for (const m of mates) {
          m.stamina = 1.0;
          m.slowDebuffTimer = 0;
          m.speedBuffTimer = Math.max(m.speedBuffTimer, 8.0);
          this.hazards.spawnRingBurst(m.pos.x, m.pos.z, '#ffae52', 3.4, 0.55, 1, 0.038, m.pos);
        }
        break;

      case 'arctic_tailwind':
        this.sound.playSteamBurst();
        this.hazards.spawnRingBurst(0, 0, '#7cd8ff', 14.0, 0.8, 2);
        break;

      case 'horn_of_pohjola':
        this.sound.playHornBlast();
        this.hazards.meltEnemyPatches(side, 0, 0, 40);
        this.cameraRig.addShake(0.52);
        this.hazards.spawnRingBurst(coachX, coachZ, '#ffd466', 22.0, 0.95, 3);
        for (const m of mates) {
          m.stamina = 1.0;
          m.slowDebuffTimer = 0;
          m.knockdownImmuneTimer = Math.max(m.knockdownImmuneTimer, 10.0);
          this.hazards.spawnEnergyPillar(m.pos.x, m.pos.z, '#ffd466', 0.85, 5.2, 0.75);
        }
        break;

      case 'drumbeat_cadence':
        this.sound.playJingleChime();
        for (const m of mates) {
          this.hazards.spawnRingBurst(m.pos.x, m.pos.z, '#f2bd3d', 3.5, 0.55, 2, 0.038, m.pos);
        }
        break;

      case 'aurora_borealis_surge':
        this.sound.playBlinkShimmer();
        this.hazards.spawnRingBurst(0, 0, '#46f2b5', 16.0, 0.9, 3);
        this.hazards.spawnSparks(0, 3.2, 0, '#7efce0', 26, 9.0, 2.5);
        break;

      case 'spectral_reindeer_stampede':
        this.sound.playHornBlast();
        this.hazards.spawnReindeerStampede(side);
        this.cameraRig.addShake(0.42);
        break;

      case 'nice_list_charm':
        this.sound.playJingleChime();
        this.referee.charmBySanta(side, 10.0);
        this.hazards.spawnRingBurst(this.referee.pos.x, this.referee.pos.z, '#ffe078', 4.5, 0.65, 2, 0.038, this.referee.pos);
        this.hazards.spawnSparks(this.referee.pos.x, RINK_DIMENSIONS.iceY + 1.5, this.referee.pos.z, '#ffe878', 18, 5.5);
        break;

      case 'gift_drop_barrage':
        this.sound.playJingleChime();
        this.hazards.spawnGiftBarrage(side);
        break;

      case 'hyper_sleigh_flyby':
        this.sound.playJingleChime();
        this.hazards.spawnSleighFlyby(side);
        this.puck.cometTimer = 9.5;
        this.puck.cometSide = side;
        this.hazards.spawnFireworkBurst(this.puck.pos.x, RINK_DIMENSIONS.iceY + 0.5, this.puck.pos.z, '#ffba42');
        break;

      case 'stinky_fish_distraction': {
        this.sound.playSlimeSplat();
        const fx = (Math.random() - 0.5) * 10;
        const fz = (Math.random() - 0.5) * 8;
        this.hazards.spawnStinkyFish(fx, fz, 8.0, side);
        this.referee.distractWithFish(fx, fz, 8.0);
        break;
      }

      case 'snot_slush_mire': {
        this.sound.playSlimeSplat();
        const enemyZoneX = side === 'home' ? 16.5 : -16.5;
        this.hazards.spawnIcePatch('snot_slush', side, enemyZoneX, -3.5, 6.2, 8.5);
        this.hazards.spawnIcePatch('snot_slush', side, enemyZoneX, 3.5, 6.2, 8.5);
        this.hazards.spawnRingBurst(enemyZoneX, 0, '#7be820', 9.5, 0.68, 2);
        this.hazards.spawnSparks(enemyZoneX, RINK_DIMENSIONS.iceY + 0.4, 0, '#a8ff3d', 24, 7.5);
        break;
      }

      case 'troll_stomp_quake':
        this.cameraRig.addShake(1.1);
        this.sound.playQuakeBoom();
        this.hazards.spawnQuakeEffects(0, 0);
        for (const opp of opps) {
          if (!opp.inPenaltyBox && opp.applyTrip(1.7)) {
            this.hazards.spawnRingBurst(opp.pos.x, opp.pos.z, '#c4ff4d', 3.0, 0.45, 1, 0.038, opp.pos);
            if (this.puck.owner?.id === opp.id) {
              this.puck.releaseWithImpulse((Math.random() - 0.5) * 8, 3.2, (Math.random() - 0.5) * 8, opp.side, opp.id, 0.35);
            }
          }
        }
        break;
    }
  }

  private getSkaterBodyRadius(skater: Skater): number {
    return MATCH_CONFIG.skaterRadius * THREE.MathUtils.clamp(skater.spec.widthScale, 0.92, 1.28);
  }

  private getGoalieBodyRadius(goalie: Goalie): number {
    return MATCH_CONFIG.goalieRadius * THREE.MathUtils.clamp(goalie.spec.widthScale, 0.96, 1.32);
  }

  private resolveSkaterGoalieCollisions(allSkaters: Skater[], playBumpFeedback: boolean, evaluateFouls = false): void {
    const goalies = [this.homeGoalie, this.awayGoalie];
    for (let i = 0; i < allSkaters.length; i++) {
      const s = allSkaters[i];
      if (s.inPenaltyBox) continue;
      const rS = this.getSkaterBodyRadius(s);

      for (let gIdx = 0; gIdx < goalies.length; gIdx++) {
        const g = goalies[gIdx];
        if (!g || g.duty !== 'in') continue;

        // 1. Solid goalie body / pads collision (goalie stays anchored in crease; skater deflects cleanly around)
        const rG = this.getGoalieBodyRadius(g);
        const minSep = rS + rG;
        let dx = s.pos.x - g.pos.x;
        let dz = s.pos.z - g.pos.z;
        const dist = Math.hypot(dx, dz);

        if (dist < minSep) {
          let nx: number;
          let nz: number;
          if (dist > 1e-4) {
            nx = dx / dist;
            nz = dz / dist;
          } else {
            // Exact center overlap fallback: push straight out toward the slot
            nx = g.forwardDirX;
            nz = 0;
          }
          s.pos.x = g.pos.x + nx * minSep;
          s.pos.z = g.pos.z + nz * minSep;

          const vn = s.vel.x * nx + s.vel.z * nz;
          if (vn < 0) {
            const impact = -vn;
            const bounce = 0.28;
            s.vel.x -= (1 + bounce) * vn * nx;
            s.vel.z -= (1 + bounce) * vn * nz;
            if (evaluateFouls && impact > 7.5 && s.side !== g.side && s.canAct) {
              this.callFoul(s, g.pos.x, g.pos.z, 'GOALIE INTERFERENCE', `${s.spec.name} ran into the goalie!`);
            }
            if (playBumpFeedback && impact > 5.8) {
              this.sound.playBoardHit(Math.min(0.65, impact / 16));
              this.hazards.spawnSparks(
                g.pos.x + nx * rG,
                RINK_DIMENSIONS.iceY + 0.6,
                g.pos.z + nz * rG,
                '#d8f0ff',
                5,
                3.6
              );
            }
          }

          resolveRinkBounds(
            s.pos,
            s.vel,
            rS,
            0.25,
            false,
            this.arenaModifiers.getActiveShape() ?? undefined
          );
          resolveSkaterGoalCageCollision(s.pos, s.vel, rS);
        }

        // 2. Solid active goalie crease barriers (Frost Crease Wall & Wrapped Gift Wall)
        if (
          s.side !== g.side &&
          g.skillActiveTimer > 0 &&
          (g.spec.skill.id === 'frost_crease_barrier' || g.spec.skill.id === 'wrapped_gift_wall')
        ) {
          const bx = g.defendedNetX + g.forwardDirX * 1.6;
          const minX = bx - 0.28;
          const maxX = bx + 0.28;
          const minZ = -1.05;
          const maxZ = 1.05;
          const cx = THREE.MathUtils.clamp(s.pos.x, minX, maxX);
          const cz = THREE.MathUtils.clamp(s.pos.z, minZ, maxZ);
          dx = s.pos.x - cx;
          dz = s.pos.z - cz;
          const dWall = Math.hypot(dx, dz);
          if (dWall < rS) {
            const nx = dWall > 1e-4 ? dx / dWall : g.forwardDirX;
            const nz = dWall > 1e-4 ? dz / dWall : 0;
            s.pos.x = cx + nx * rS;
            s.pos.z = cz + nz * rS;
            const vn = s.vel.x * nx + s.vel.z * nz;
            if (vn < 0) {
              s.vel.x -= 1.3 * vn * nx;
              s.vel.z -= 1.3 * vn * nz;
            }
            resolveRinkBounds(
              s.pos,
              s.vel,
              rS,
              0.25,
              false,
              this.arenaModifiers.getActiveShape() ?? undefined
            );
            resolveSkaterGoalCageCollision(s.pos, s.vel, rS);
          }
        }
      }
    }
  }

  private resolveCombatAndCollisions(allSkaters: Skater[], evaluateCombat = true): void {
    // 1. Evaluate body checks & stick actions once before solid velocity impulses damp impact speed
    if (evaluateCombat) {
      for (let i = 0; i < allSkaters.length; i++) {
        const a = allSkaters[i];
        if (a.inPenaltyBox) continue;
        const rA = this.getSkaterBodyRadius(a);

        for (let j = i + 1; j < allSkaters.length; j++) {
          const b = allSkaters[j];
          if (b.inPenaltyBox || a.side === b.side) continue;

          const dx = b.pos.x - a.pos.x;
          const dz = b.pos.z - a.pos.z;
          const dist = Math.hypot(dx, dz);
          const minSep = rA + this.getSkaterBodyRadius(b) + 0.08;

          if (dist < minSep && dist > 1e-4) {
            const nx = dx / dist;
            const nz = dz / dist;
            this.evaluateBodyCheck(a, b, nx, nz);
            this.evaluateBodyCheck(b, a, -nx, -nz);
          }

          if (dist < 2.25) {
            this.evaluateStickAction(a, b, dist);
            this.evaluateStickAction(b, a, dist);
          }
        }
      }
    }

    // 2. Multi-pass solid body solver: skaters can never skate through other skaters or goalies!
    const solverIterations = 3;
    for (let iter = 0; iter < solverIterations; iter++) {
      for (let i = 0; i < allSkaters.length; i++) {
        const a = allSkaters[i];
        if (a.inPenaltyBox) continue;
        const rA = this.getSkaterBodyRadius(a);
        const invMassA = 1 / Math.max(0.65, a.weight);

        for (let j = i + 1; j < allSkaters.length; j++) {
          const b = allSkaters[j];
          if (b.inPenaltyBox) continue;
          const rB = this.getSkaterBodyRadius(b);
          const minSep = rA + rB;

          const dx = b.pos.x - a.pos.x;
          const dz = b.pos.z - a.pos.z;
          const dist = Math.hypot(dx, dz);

          if (dist < minSep) {
            let nx: number;
            let nz: number;
            if (dist > 1e-4) {
              nx = dx / dist;
              nz = dz / dist;
            } else {
              nx = Math.sin(a.yaw) || 1;
              nz = Math.cos(a.yaw) || 0;
              const nLen = Math.hypot(nx, nz) || 1;
              nx /= nLen;
              nz /= nLen;
            }

            const invMassB = 1 / Math.max(0.65, b.weight);
            const invMassSum = invMassA + invMassB;
            const overlap = minSep - dist;
            const pushA = (overlap * invMassA) / invMassSum;
            const pushB = (overlap * invMassB) / invMassSum;

            a.pos.x -= nx * pushA;
            a.pos.z -= nz * pushA;
            b.pos.x += nx * pushB;
            b.pos.z += nz * pushB;

            // Cancel inward relative velocity with crisp solid shoulder-bump restitution (first pass only to avoid pileup jitter)
            if (iter === 0) {
              const rvx = b.vel.x - a.vel.x;
              const rvz = b.vel.z - a.vel.z;
              const vn = rvx * nx + rvz * nz;
              if (vn < 0) {
                const restitution = 0.22;
                const jImpulse = (-(1 + restitution) * vn) / invMassSum;
                a.vel.x -= nx * jImpulse * invMassA;
                a.vel.z -= nz * jImpulse * invMassA;
                b.vel.x += nx * jImpulse * invMassB;
                b.vel.z += nz * jImpulse * invMassB;
              }
            }

            // Keep separated skaters strictly inside rounded/morphed rink boards & outside goal cages
            resolveRinkBounds(
              a.pos,
              a.vel,
              rA,
              0.25,
              false,
              this.arenaModifiers.getActiveShape() ?? undefined
            );
            resolveSkaterGoalCageCollision(a.pos, a.vel, rA);
            resolveRinkBounds(
              b.pos,
              b.vel,
              rB,
              0.25,
              false,
              this.arenaModifiers.getActiveShape() ?? undefined
            );
            resolveSkaterGoalCageCollision(b.pos, b.vel, rB);
          }
        }
      }

      // Solid Skater-vs-Goalie & Crease Barrier collision inside each solver pass
      this.resolveSkaterGoalieCollisions(allSkaters, evaluateCombat && iter === 0, evaluateCombat && iter === 0);
    }

    // 3. Immediately sync visual transforms so meshes never overlap even for a single frame
    for (let i = 0; i < allSkaters.length; i++) {
      const s = allSkaters[i];
      if (!s.inPenaltyBox) {
        s.syncTransform();
      }
    }
  }

  private evaluateBodyCheck(attacker: Skater, victim: Skater, nx: number, nz: number): void {
    if (!attacker.canAct) return;
    const isStag = attacker.isStagRushing;
    const isBoulder = attacker.isBoulderRolling;
    const isChecking = attacker.checkLungeTimer > 0 || isStag || isBoulder;
    if (!isChecking || victim.knockdownTimer > 0) return;

    // Ribbon Spin-Storm deflects incoming body checks with festive sparkles!
    if (victim.isRibbonSpinActive) {
      attacker.vel.x = -nx * 6.5;
      attacker.vel.z = -nz * 6.5;
      attacker.checkLungeTimer = 0;
      this.sound.playJingleChime();
      this.hazards.spawnRingBurst(victim.pos.x, victim.pos.z, '#ff6b8b', 3.0, 0.36, 1, 0.038, victim.pos);
      this.hazards.spawnSparks(victim.pos.x, RINK_DIMENSIONS.iceY + 0.85, victim.pos.z, '#ffe066', 12, 5.8);
      return;
    }

    const atkPower =
      (attacker.spec.stats.checking * 0.8 + Math.hypot(attacker.vel.x, attacker.vel.z) * 0.55) * attacker.weight;
    const defResist = victim.spec.stats.balance * 0.72 * victim.weight;
    const skillMult = attacker.shockCheckReady ? 1.65 : isBoulder ? 1.7 : isStag ? 1.48 : 1.0;

    // In a lesson every clean hit drops them, however small the hitter
    if (this.tutorial || atkPower * skillMult > defResist * 1.12) {
      const knockSpeed = 8.4 * skillMult;
      const knocked = victim.applyKnockdown(nx * knockSpeed, nz * knockSpeed, isBoulder ? 1.35 : 1.1);
      if (knocked) {
        // Brief anti-stunlock protection so you never get chain-checked right after getting up
        victim.knockdownImmuneTimer = Math.max(victim.knockdownImmuneTimer, 2.5);
        attacker.jolt(-nx, -nz, 2.2);
        this.boxscore[attacker.side].hits++;
        if (attacker.side === 'home') this.noteTutorial('check');
        const force = THREE.MathUtils.clamp((atkPower * skillMult) / (defResist * 1.12) - 1, 0, 1);
        const human = [attacker, victim].some(
          (s) =>
            (!this.autoPlay && s === this.controlledSkater) ||
            (this.awayInput.isConnected() && s === this.awayControlledSkater)
        );
        const onBoards = isNearBoards(victim.pos.x, victim.pos.z, 1.9, this.arenaModifiers.getActiveShape() ?? undefined);
        // Hits far from the play should not stop it
        if (human || (force > 0.45 && victim.pos.distanceTo(this.puck.pos) < 7)) this.feelImpact(force);
        this.sound.playBodyCheck(victim.pos.x / 30, 0.5 + force * 0.5, onBoards);
        this.sound.playCrowdCheer(0.5 + force * 0.6);
        this.onHapticEvent?.('hit');
        this.cameraRig.addShake(attacker.shockCheckReady || isBoulder ? 0.42 : 0.2 + force * 0.2);
        this.crowd.boostExcitement(0.5 + force * 0.3, false, attacker.side);
        this.crowd.swingMomentum(attacker.side, 0.06 + force * 0.08);
        this.hazards.spawnSnow(victim.pos.x, victim.pos.z, nx * 6, nz * 6, 6 + Math.round(force * 10), 3 + force * 2);
        this.coachManager.addMeter(attacker.side, 6);
        this.hazards.spawnSparks(victim.pos.x, RINK_DIMENSIONS.iceY + 0.8, victim.pos.z, '#e8f4ff', 14, 5.8);

        if (attacker.shockCheckReady) {
          attacker.shockCheckReady = false;
          attacker.shockCheckTimer = 0;
          this.sound.playQuakeBoom();
          this.hazards.spawnRingBurst(victim.pos.x, victim.pos.z, '#7cc8ff', 5.8, 0.58, 3, 0.038, victim.pos);
          this.hazards.spawnEnergyPillar(victim.pos.x, victim.pos.z, '#7cc8ff', 0.9, 4.8, 0.55);
          this.hazards.spawnSparks(victim.pos.x, RINK_DIMENSIONS.iceY + 0.9, victim.pos.z, '#b8f2ff', 20, 7.2);
        } else if (isBoulder) {
          this.hazards.spawnRingBurst(victim.pos.x, victim.pos.z, '#9cf52c', 4.6, 0.48, 2, 0.038, victim.pos);
        } else if (isStag) {
          this.hazards.spawnRingBurst(victim.pos.x, victim.pos.z, '#6bf7ce', 4.4, 0.46, 2, 0.038, victim.pos);
        }

        if (this.puck.owner?.id === victim.id) {
          this.puck.releaseWithImpulse(
            nx * 6.8 + (Math.random() - 0.5) * 4,
            1.7,
            nz * 6.8 + (Math.random() - 0.5) * 4,
            victim.side,
            victim.id,
            0.35
          );
        }

        // Check for BOARDING penalty if smashed violently right against the rounded rink boards (corners included!)
        if (onBoards && atkPower * skillMult > defResist * 1.4) {
          this.callFoul(attacker, victim.pos.x, victim.pos.z, 'BOARDING', `${attacker.spec.name} drove them into the boards!`);
        } else if (
          !isBoulder &&
          !isStag &&
          this.playClock - (this.lastCarried.get(victim.id) ?? -9) > INTERFERENCE_GRACE_SEC &&
          this.puck.passTargetId !== victim.id &&
          victim.pos.distanceTo(this.puck.pos) > 3
        ) {
          this.callFoul(attacker, victim.pos.x, victim.pos.z, 'INTERFERENCE', `${attacker.spec.name} hit a player without the puck!`);
        }
      }
      // Boulder roll & Stag Rush keep bowling through multiple enemies instead of stopping after the first hit!
      if (!isBoulder && !isStag) {
        attacker.checkLungeTimer = 0;
      }
    } else if (victim.joltReady) {
      // Not enough to floor them: the victim rocks and the hitter bounces off
      victim.jolt(nx, nz, 4.2);
      attacker.jolt(-nx, -nz, 3);
    }
  }

  /** Reports a foul to the referee, who may miss it, and shows the outcome. */
  private callFoul(offender: Skater, x: number, z: number, reason: FoulKind, detail: string): void {
    if (this.shootout) return;
    const inStink =
      this.hazards.isPointInStinkCloud(x, z) ||
      this.hazards.isPointInStinkCloud(this.referee.pos.x, this.referee.pos.z);
    const foul = this.referee.evaluateFoul(offender.side, offender.id, x, z, reason, inStink, this.settings.rulesEnabled);
    if (foul.called) this.showBanner(`DELAYED PENALTY — ${reason}!`, detail, '#ff6a38', 2.0);
    else if (foul.ignoredReason) this.showBanner('NO CALL!', foul.ignoredReason, '#a6ff45', 1.6);
  }

  private evaluateStickAction(poker: Skater, target: Skater, dist: number): void {
    if (!poker.canAct || (poker.pokeTimer <= 0 && poker.sweepTripTimer <= 0)) return;
    if (target.knockdownTimer > 0) return;
    // Airborne players (kicker jumps / Owl-Swoop) are immune to ground pokes & sweep trips
    if (target.isAirborne) return;

    // Must be generally facing target
    const fx = Math.sin(poker.yaw);
    const fz = Math.cos(poker.yaw);
    const dx = target.pos.x - poker.pos.x;
    const dz = target.pos.z - poker.pos.z;
    const dot = (dx * fx + dz * fz) / Math.max(dist, 0.01);
    if (dot < 0.32) return;

    // Ribbon Spin-Storm shields the puck from poke checks & sweep trips!
    if (target.isRibbonSpinActive && dist < 2.05) {
      this.hazards.spawnSparks(target.pos.x, RINK_DIMENSIONS.iceY + 0.7, target.pos.z, '#ff6b8b', 8, 4.8);
      poker.pokeTimer = 0;
      poker.sweepTripTimer = 0;
      return;
    }

    // Clean poke-check steals or knocks puck loose (scaled slightly by checking vs trickiness/balance, deflects laterally!)
    const pokeReach = 1.72 + poker.spec.stats.checking * 0.032;
    if (this.puck.owner?.id === target.id && dist < pokeReach && target.trickType !== 'airflip') {
      const resist = (target.spec.stats.trickiness + target.spec.stats.balance) * 0.015;
      const pokeSuccess = Math.random() < THREE.MathUtils.clamp(0.92 + poker.spec.stats.checking * 0.02 - resist, 0.55, 0.98);
      if (pokeSuccess) {
        const rightX = -fz;
        const rightZ = fx;
        const sideSign = (dx * rightX + dz * rightZ) >= 0 ? 1 : -1;
        // Deflect puck laterally away from victim's stride rather than straight ahead into a breakaway
        const defX = fx * 4.4 + rightX * sideSign * 5.8;
        const defZ = fz * 4.4 + rightZ * sideSign * 5.8;
        this.puck.releaseWithImpulse(defX, 0.4, defZ, poker.side, poker.id, 0.26);
        this.sound.playPass();
      } else if (Math.random() < 0.4) {
        this.callFoul(poker, target.pos.x, target.pos.z, 'SLASHING', `${poker.spec.name} chopped the hands!`);
      }
      poker.pokeTimer = 0;
      if (poker.sweepTripTimer <= 0) return;
    }

    // Sweep-trip trips victim into a spin-fall and risks a Tripping Penalty!
    if (poker.sweepTripTimer > 0 && dist < 1.85) {
      if (target.applyTrip(1.55)) {
        this.sound.playBodyCheck();
        this.hazards.spawnSparks(target.pos.x, RINK_DIMENSIONS.iceY + 0.15, target.pos.z, '#ffffff', 9, 4.2);
        if (this.puck.owner?.id === target.id) {
          this.puck.releaseWithImpulse(fx * 5, 1.2, fz * 5, poker.side, poker.id, 0.32);
        }
        this.callFoul(poker, target.pos.x, target.pos.z, 'TRIPPING', `${poker.spec.name} caught sweeping skates!`);
      }
      poker.sweepTripTimer = 0;
    }
  }

  /**
   * Drives visual stick-reaching toward incoming passes and gentle tape-to-tape pass magnetism!
   */
  private updatePassGuidanceAndStickReach(allSkaters: Skater[], delta: number): void {
    for (const s of allSkaters) {
      s.reachTarget = null;
    }
    if (this.puck.owner) return;

    const pSpeed = Math.hypot(this.puck.vel.x, this.puck.vel.z);

    // 1. Subtle tape-to-tape pass homing toward the intended receiver's blade while pass is in flight
    if (this.puck.passTargetId && this.puck.passTimer > 0 && pSpeed > 2.5) {
      const receiver = allSkaters.find((s) => s.id === this.puck.passTargetId);
      if (receiver && receiver.canAct) {
        // Home gently toward the receiver's short-horizon lead point so led passes stay ahead of fast skaters!
        const dx = receiver.pos.x + receiver.vel.x * 0.12 - this.puck.pos.x;
        const dz = receiver.pos.z + receiver.vel.z * 0.12 - this.puck.pos.z;
        const dist = Math.hypot(dx, dz);
        if (dist > 0.35 && dist < 14) {
          const desiredVx = (dx / dist) * pSpeed;
          const desiredVz = (dz / dist) * pSpeed;
          const dot = (this.puck.vel.x * dx + this.puck.vel.z * dz) / (pSpeed * dist);
          if (dot > 0.25) {
            const steer = 1 - Math.exp(-delta * (dist < 4.5 ? 5.2 : 2.6));
            this.puck.vel.x = THREE.MathUtils.lerp(this.puck.vel.x, desiredVx, steer);
            this.puck.vel.z = THREE.MathUtils.lerp(this.puck.vel.z, desiredVz, steer);
          }
        }
      }
    }

    // 2. Make nearby skaters visually REACH OUT with their hockey sticks to catch an incoming pass!
    const awayHuman = this.awayInput.isConnected();
    for (const s of allSkaters) {
      if (!s.canAct || s.id === this.puck.passSourceId) continue;
      // Non-controlled skaters lift their sticks during their own team's delayed offside while tagging up!
      const isHumanControlled =
        (!this.autoPlay && s.id === this.controlledSkater?.id) || (awayHuman && s.id === this.awayControlledSkater?.id);
      if (
        !isHumanControlled &&
        this.settings.offsidesEnabled &&
        this.delayedOffsideSide === s.side &&
        this.puckInAttackZone[s.side]
      ) {
        continue;
      }
      const isPassTarget = s.id === this.puck.passTargetId && this.puck.passTimer > 0;
      const isFriendlyPass =
        this.puck.passTimer > 0 && this.puck.lastTouchSide === s.side;
      const reachSight = isPassTarget ? 4.4 : isFriendlyPass ? 3.2 : 2.2;

      const d = Math.hypot(this.puck.pos.x - s.pos.x, this.puck.pos.z - s.pos.z);
      if (d < reachSight && this.puck.pos.y < RINK_DIMENSIONS.iceY + 1.1) {
        s.reachForPuck(this.puck.pos, this.puck.vel);
        // Turn receiver slightly to meet the incoming pass cleanly
        if (isPassTarget && d < 3.6) {
          const aimYaw = Math.atan2(this.puck.pos.x - s.pos.x, this.puck.pos.z - s.pos.z);
          let diff = aimYaw - s.yaw;
          while (diff > Math.PI) diff -= Math.PI * 2;
          while (diff < -Math.PI) diff += Math.PI * 2;
          s.yaw += diff * Math.min(1, delta * 9.0);
        }
      }
    }
  }

  /**
   * Computes minimum 2D distance from point (px, pz) to puck movement segment (prevPos -> pos).
   */
  private pointToPuckSegmentDist(px: number, pz: number): number {
    const ax = this.puck.prevPos.x;
    const az = this.puck.prevPos.z;
    const bx = this.puck.pos.x;
    const bz = this.puck.pos.z;
    const abx = bx - ax;
    const abz = bz - az;
    const abLenSq = abx * abx + abz * abz;
    if (abLenSq < 1e-6) {
      return Math.hypot(px - bx, pz - bz);
    }
    const t = THREE.MathUtils.clamp(((px - ax) * abx + (pz - az) * abz) / abLenSq, 0, 1);
    const cx = ax + abx * t;
    const cz = az + abz * t;
    return Math.hypot(px - cx, pz - cz);
  }

  private resolvePuckPickups(
    allSkaters: Skater[],
    homeAura: ReturnType<CoachManager['getTeamAura']>,
    awayAura: ReturnType<CoachManager['getTeamAura']>
  ): void {
    if (this.puck.owner || this.puck.pickupCooldown > 0) return;
    if (this.puck.pos.y > RINK_DIMENSIONS.iceY + 1.05) return;

    let best: Skater | null = null;
    let bestScore = Infinity;

    const pSpeed = Math.hypot(this.puck.vel.x, this.puck.vel.z);
    const awayHuman = this.awayInput.isConnected();

    for (const s of allSkaters) {
      if (!s.canAct) continue;
      // Passer doesn't immediately re-grab their own pass
      if (s.id === this.puck.passSourceId && this.puck.passSourceCooldown > 0) continue;
      if (s.id === this.puck.fumbledById) continue;

      // Non-controlled AI skaters avoid intentionally grabbing a loose puck inside the attacking zone
      // while their team is tagging up on a delayed offside!
      const isHumanControlled =
        (!this.autoPlay && s.id === this.controlledSkater?.id) || (awayHuman && s.id === this.awayControlledSkater?.id);
      if (
        !isHumanControlled &&
        this.settings.offsidesEnabled &&
        this.delayedOffsideSide === s.side &&
        this.puckInAttackZone[s.side]
      ) {
        continue;
      }

      const aura = s.side === 'home' ? homeAura : awayAura;
      const drumBonus = aura.passSpeedBonus > 1.1 ? 0.35 : 0;

      const isPassTarget = s.id === this.puck.passTargetId && this.puck.passTimer > 0;
      const isFriendlyPass =
        this.puck.passTimer > 0 && this.puck.lastTouchSide === s.side;

      // During the brief release grace window, ONLY the intended pass receiver can catch the puck
      // so trailing teammates or nearby bodies never snatch a forward pass backward on frame 0!
      if (this.puck.passGraceTimer > 0 && !isPassTarget) continue;

      // Let high saucer passes clear non-target defenders' sticks near the apex!
      if (!isPassTarget && this.puck.passTimer > 0 && this.puck.pos.y > RINK_DIMENSIONS.iceY + 0.42) continue;

      // Only boost/allow intended pass catch when puck is actually heading toward the receiver (avoid board-rebound vacuum)
      if (isPassTarget && pSpeed > 4.0) {
        const toRx = s.pos.x - this.puck.pos.x;
        const toRz = s.pos.z - this.puck.pos.z;
        const distR = Math.hypot(toRx, toRz);
        if (distR > 1.35 && (toRx * this.puck.vel.x + toRz * this.puck.vel.z) / (distR * pSpeed) < -0.15) {
          continue;
        }
      }

      // Never let a trailing teammate behind a moving forward pass vacuum the puck backward!
      if (isFriendlyPass && !isPassTarget && pSpeed > 3.5) {
        const relX = s.pos.x - this.puck.pos.x;
        const relZ = s.pos.z - this.puck.pos.z;
        const aheadDot = relX * this.puck.vel.x + relZ * this.puck.vel.z;
        if (aheadDot < 0) continue;
      }

      // Generous stick-reach reception radius when catching a pass!
      const reachRadius = isPassTarget
        ? 1.75 + drumBonus
        : isFriendlyPass
          ? 1.5 + drumBonus
          : looseReach(pSpeed);

      s.getBladeWorldPosition(this.tmpVec);
      const dBody = this.pointToPuckSegmentDist(s.pos.x, s.pos.z);
      const dBlade = this.pointToPuckSegmentDist(this.tmpVec.x, this.tmpVec.z);
      // A puck nobody meant for them has to come closer to the blade itself
      const d = Math.min(dBody, isPassTarget || isFriendlyPass ? dBlade : dBlade + LOOSE_BLADE_MARGIN);

      // Let it come: while the puck is still closing on the blade, nobody has it until it gets there
      const closing =
        (this.tmpVec.x - this.puck.pos.x) * (this.puck.vel.x - s.vel.x) +
        (this.tmpVec.z - this.puck.pos.z) * (this.puck.vel.z - s.vel.z);
      if (closing > 0 && Math.min(dBody, dBlade) > STICK_ON_PUCK) continue;

      if (d <= reachRadius) {
        // Prioritize intended pass target strongly so passes land crisply on the receiver!
        const priorityScore = d - (isPassTarget ? 0.9 : isFriendlyPass ? 0.35 : 0);
        if (priorityScore < bestScore) {
          bestScore = priorityScore;
          best = s;
        }
      }
    }

    if (best) {
      const wasPassCatch =
        this.puck.passTimer > 0 && this.puck.lastTouchSide === best.side;
      const isHuman =
        (!this.autoPlay && best.id === this.controlledSkater?.id) ||
        (awayHuman && best.id === this.awayControlledSkater?.id);
      const kind =
        best.id === this.puck.passTargetId && this.puck.passTimer > 0 ? 'target' : wasPassCatch ? 'friendly' : 'loose';
      if (Math.random() > cleanReceptionChance(best, this.puck.vel, kind, isHuman)) {
        applyBobble(this.puck, best);
        this.bobbles[kind]++;
        this.sound.playPass(0.2, this.puck.pos.x / 30);
        this.hazards.spawnSparks(this.puck.pos.x, RINK_DIMENSIONS.iceY + 0.08, this.puck.pos.z, '#e6f6ff', 4, 2.4);
        return;
      }
      this.setPuckOwner(best);
      this.puck.passTargetId = null;
      this.puck.passSourceId = null;
      this.puck.passTimer = 0;
      this.puck.crackerBlast = false;
      this.sound.playPass();

      if (wasPassCatch) {
        best.triggerPassCatch(this.puck.pos);
        this.hazards.spawnSparks(
          this.puck.pos.x,
          RINK_DIMENSIONS.iceY + 0.08,
          this.puck.pos.z,
          '#d6f3ff',
          6,
          2.6
        );
      }
    }
  }

  private findBestPassTarget(
    passer: Skater,
    teammates: Skater[],
    aimX: number,
    aimZ: number,
    mouseTarget: { x: number; z: number } | null = null
  ): Skater | null {
    const useAim = Math.hypot(aimX, aimZ) > 0.25;
    const dirX = useAim ? aimX : Math.sin(passer.yaw);
    const dirZ = useAim ? aimZ : Math.cos(passer.yaw);
    const dLen = Math.hypot(dirX, dirZ) || 1;
    const nx = dirX / dLen;
    const nz = dirZ / dLen;

    let best: Skater | null = null;
    let bestScore = -999;
    for (const mate of teammates) {
      if (mate.id === passer.id || mate.inPenaltyBox || mate.knockdownTimer > 0) continue;
      const dx = mate.pos.x - passer.pos.x;
      const dz = mate.pos.z - passer.pos.z;
      const dist = Math.hypot(dx, dz);
      if (dist < 0.75 || dist > 36) continue;
      const align = (dx * nx + dz * nz) / dist;
      let score = align * 3.0 - dist * 0.03;
      let directCursorHover = false;
      // Bonus if mouse cursor is hovering directly over this teammate!
      if (mouseTarget) {
        const dCursor = Math.hypot(mate.pos.x - mouseTarget.x, mate.pos.z - mouseTarget.z);
        score += Math.max(0, 3.0 - dCursor * 0.45);
        directCursorHover = dCursor < 2.4 && align > -0.2;
      }
      if (score > bestScore && (align > 0.15 || directCursorHover)) {
        bestScore = score;
        best = mate;
      }
    }
    return best;
  }

  private switchToNearestSkater(side: 'home' | 'away'): void {
    const pool = side === 'home' ? this.homeSkaters : this.awaySkaters;
    const current = side === 'home' ? this.controlledSkater : this.awayControlledSkater;
    let best: Skater | null = null;
    let bestDist = 999;
    for (const s of pool) {
      if (s.inPenaltyBox || s.id === current?.id) continue;
      const d = Math.hypot(this.puck.pos.x - s.pos.x, this.puck.pos.z - s.pos.z);
      if (d < bestDist) {
        bestDist = d;
        best = s;
      }
    }
    if (best) {
      if (side === 'home') this.controlledSkater = best;
      else this.awayControlledSkater = best;
    }
  }

  private handleGoalScored(netSide: 'west' | 'east'): void {
    // West net (-26m) is defended by Home -> Away scored! East net (+26m) -> Home scored!
    const scoringSide: 'home' | 'away' = netSide === 'east' ? 'home' : 'away';
    if (scoringSide === 'home') this.homeScore++;
    else this.awayScore++;

    const scoringTeam = scoringSide === 'home' ? this.homeTeam : this.awayTeam;
    const scorers = scoringSide === 'home' ? this.homeSkaters : this.awaySkaters;
    const shooter =
      scorers.find((s) => s.id === this.puck.lastShooterId) ??
      // Off an opponent: credit the last player of the scoring team to touch the puck, as real scorers do
      scorers.find((s) => s.id === this.puck.lastTouchBy[scoringSide]) ??
      scorers.reduce((a, b) =>
        a.pos.distanceToSquared(this.puck.pos) <= b.pos.distanceToSquared(this.puck.pos) ? a : b
      );
    this.boxscore[scoringSide].shots++;

    // Up to two assists: the last teammates to control the puck before the scorer
    const helpers: Skater[] = [];
    for (let i = this.touchChain.length - 1; i >= 0 && helpers.length < 2; i--) {
      const s = this.touchChain[i];
      if (s.side === scoringSide && s !== shooter && !helpers.includes(s)) helpers.push(s);
    }
    const credit = (s: Skater, kind: 'goals' | 'assists'): number => {
      const p = this.points.get(s) ?? { goals: 0, assists: 0 };
      p[kind]++;
      this.points.set(s, p);
      return p[kind];
    };
    const goalNumber = credit(shooter, 'goals');
    for (const h of helpers) credit(h, 'assists');
    this.assists += helpers.length;

    this.goalScorer = shooter;
    this.replayGoalId = this.replay.notifyGoalScored({
      scoringSide,
      netSide,
      scorerName: shooter.spec.name,
      scorerNum: shooter.spec.number,
      teamShort: scoringTeam.shortName,
      teamColor: scoringTeam.accentColor,
      period: this.period,
      clockSec: this.clockSec,
      homeScore: this.homeScore,
      awayScore: this.awayScore,
    });

    for (const s of scorers) s.triggerCelebration(3.2);

    // Classic hockey rule: only a POWER-PLAY goal (scoring team has more skaters) releases conceding team's earliest penalty!
    const concedingSkaters = scoringSide === 'home' ? this.awaySkaters : this.homeSkaters;
    const concedingSide = scoringSide === 'home' ? 'away' : 'home';
    const emptyNet = (concedingSide === 'home' ? this.homeGoalie : this.awayGoalie).duty !== 'in';
    if (this.countPenalties(concedingSide) > this.countPenalties(scoringSide)) {
      this.boxscore[scoringSide].ppGoals++;
      let earliestPen: Skater | null = null;
      for (const cs of concedingSkaters) {
        if (cs.inPenaltyBox && (!earliestPen || cs.penaltyTimer < earliestPen.penaltyTimer)) {
          earliestPen = cs;
        }
      }
      if (earliestPen) {
        earliestPen.inPenaltyBox = false;
        earliestPen.penaltyTimer = 0;
        earliestPen.resetAt(
          earliestPen.side === 'home' ? -1.5 : 1.5,
          RINK_DIMENSIONS.width / 2 - 1.2,
          Math.PI
        );
      }
    }

    const trick = this.puck.trickShot ? TRICK_SHOTS[this.puck.trickShot].label : '';
    if (trick) {
      this.trickGoals++;
      this.crowd.swingMomentum(scoringSide, 0.2);
      this.coachManager.addMeter(scoringSide, 10);
    }
    const assistText = helpers.length
      ? `Assists: ${helpers.map((h) => `#${h.spec.number} ${h.spec.name}`).join(', ')}`
      : 'Unassisted';
    this.celebrateGoal(
      netSide,
      `${emptyNet ? 'EMPTY-NET GOAL' : 'GOAL'}! ${scoringTeam.shortName}!`,
      `#${shooter.spec.number} ${shooter.spec.name}${goalNumber > 1 ? ` (${goalNumber})` : ''} · ${trick ? `${trick} · ` : ''}${assistText}`
    );
  }

  /** Lights, horn, fireworks and the goal phase, shared by normal and shootout goals. */
  private celebrateGoal(netSide: 'west' | 'east', title: string, sub: string): void {
    const scoringSide = netSide === 'east' ? 'home' : 'away';
    const color = (scoringSide === 'home' ? this.homeTeam : this.awayTeam).accentColor;
    this.rink.triggerGoalLight(netSide, 3.6);
    this.replay.recordVfxEvent({ kind: 'goal_light', netSide, duration: 3.6 });
    this.referee.signalGoal(netSide === 'east' ? getGoalLineX() : -getGoalLineX());
    this.sound.playGoalHorn(scoringSide === 'home');
    this.crowd.boostExcitement(1.0, scoringSide === 'home', scoringSide);
    this.crowd.deflate(scoringSide === 'home' ? 'away' : 'home');
    this.crowd.swingMomentum(scoringSide, 0.55);
    this.cameraRig.addShake(0.55);
    this.cameraRig.punch(1);
    this.freezeLeft = 0.07;
    this.slowLeft = 0.6;
    this.coachManager.addMeter(scoringSide, 22);
    this.coachManager.addMeter(scoringSide === 'home' ? 'away' : 'home', 14);
    this.hazards.spawnFireworkBurst(this.puck.pos.x, RINK_DIMENSIONS.iceY + 1.0, this.puck.pos.z, color);
    this.hazards.spawnEnergyPillar(this.puck.pos.x, this.puck.pos.z, color, 1.35, 7.5, 0.95);

    this.setPhase('goal');
    this.phaseTimer = MATCH_CONFIG.goalCelebrationSec;
    this.showBanner(title, sub, color, 3.3);
  }

  private noteTutorial(event: TutorialEvent): void {
    if (!this.tutorial?.note(event)) return;
    this.sound.playJingleChime();
    this.sound.playCrowdCheer(0.7);
    this.crowd.boostExcitement(0.8, false, 'home');
    this.hazards.spawnRingBurst(this.controlledSkater.pos.x, this.controlledSkater.pos.z, '#6ef7c8', 3.2, 0.6, 2);
  }

  /** Puts players and puck in place for the current lesson, keeping what has been done so far. */
  private setupDrill(): void {
    const t = this.tutorial;
    if (!t) return;
    const { lesson } = t;
    const pick = (roster: Skater[], role: string) => roster.find((s) => s.spec.role === role) ?? roster[0];
    const me = pick(this.homeRoster, 'C');
    const mate = lesson.mate ? pick(this.homeRoster, 'RW') : null;
    const opponent = lesson.opponent || lesson.event === 'faceoff' ? pick(this.awayRoster, 'C') : null;
    for (const s of [...this.homeRoster, ...this.awayRoster]) if (s !== me && s !== mate && s !== opponent) this.parkOffIce(s);
    this.homeSkaters = mate ? [me, mate] : [me];
    this.awaySkaters = opponent ? [opponent] : [];
    this.controlledSkater = me;
    if (opponent) this.awayControlledSkater = opponent;
    this.freezeLeft = this.slowLeft = 0;
    this.hazards.clearAll();
    this.lastTrick.home = null;
    t.resetIn = null;
    t.looseFor = 0;
    t.sincePoke = 99;
    t.opponentHadPuck = false;
    t.lastPasser = null;
    t.gate.visible = false;
    me.skillCooldown = 0;
    if (lesson.event === 'spell') this.coachManager.addMeter('home', 100);

    if (lesson.event === 'faceoff') {
      this.startFaceoff(0, 0, '', '');
      return;
    }
    this.homeGoalie.resetToCrease();
    this.awayGoalie.resetToCrease();
    this.touchChain.length = 0;
    this.resetOffsideState(0);
    this.referee.resetForFaceoff(lesson.start.x - 5, -9);
    me.resetAt(lesson.start.x, lesson.start.z, Math.PI / 2);
    me.stamina = 1;
    if (mate && lesson.mate) {
      mate.resetAt(lesson.mate.x, lesson.mate.z, Math.atan2(me.pos.x - lesson.mate.x, me.pos.z - lesson.mate.z));
      me.yaw = Math.atan2(lesson.mate.x - me.pos.x, lesson.mate.z - me.pos.z);
    }
    if (opponent && lesson.opponent) opponent.resetAt(lesson.opponent.x, lesson.opponent.z, 0);
    const carrier = lesson.opponent && opponent ? opponent : me;
    this.puck.resetTo(carrier.pos.x + Math.sin(carrier.yaw) * 0.8, carrier.pos.z + Math.cos(carrier.yaw) * 0.8);
    this.setPuckOwner(carrier);
    this.setPhase('playing');
  }

  /** Teammates wait for the pass; the opponent carries the puck slowly from side to side. */
  private drillDecision(t: Tutorial, s: Skater): AIDecision {
    const dec = this.ai.idleDecision();
    dec.faceX = this.controlledSkater.pos.x;
    dec.faceZ = this.controlledSkater.pos.z;
    if (s.side === 'away' && this.puck.owner?.id === s.id) {
      if (Math.abs(s.pos.z) > 5) t.patrol = -Math.sign(s.pos.z);
      dec.moveZ = t.patrol * 0.4;
      dec.moveX = THREE.MathUtils.clamp((4 - s.pos.x) * 0.2, -0.3, 0.3);
    }
    return dec;
  }

  /** Watches the drill; returns true when it has been set up again. */
  private updateTutorial(t: Tutorial, delta: number, elapsed: number, saved: boolean, goal: GoalCheckResult): boolean {
    const me = this.controlledSkater;
    const owner = this.puck.owner;
    const { event } = t.lesson;

    if (t.state === 'passed') {
      t.timer -= delta;
      if (t.timer <= 0) {
        t.advance();
        this.setupDrill();
        return true;
      }
    }
    if (t.resetIn !== null) {
      t.resetIn -= delta;
      if (t.resetIn <= 0 && t.state !== 'passed') {
        this.setupDrill();
        return true;
      }
    }

    if (t.stepGate(me.pos.x, me.pos.z, elapsed)) this.noteTutorial('gate');
    if (event === 'skill' && me.skillCooldown > 0) this.noteTutorial('skill');

    // A pass counts when a different teammate ends up with the puck
    if (owner?.side === 'home' && owner !== this.homeGoalie) {
      if (t.lastPasser && t.lastPasser !== owner.id) this.noteTutorial('pass');
      t.lastPasser = owner.id;
    }

    t.sincePoke = me.pokeTimer > 0 ? 0 : t.sincePoke + delta;
    const opponentHas = owner?.side === 'away' && owner !== this.awayGoalie;
    if (t.opponentHadPuck && !opponentHas) {
      if (t.sincePoke < 0.5) this.noteTutorial('poke');
      else if (event === 'poke') t.hint = 'That works too, but this time tap the poke button near the puck.';
      t.resetIn ??= 1.8;
    }
    t.opponentHadPuck = opponentHas;

    const scored = goal.scored && !saved;
    if (t.resetIn === null && (scored || saved || this.homeGoalie.holdingPuck || this.awayGoalie.holdingPuck)) {
      t.resetIn = 1.5;
      const attacking = this.puck.pos.x > 0;
      if (attacking && (scored || saved)) {
        this.noteTutorial('onNet');
        if (this.lastShotSlap) this.noteTutorial('slapOnNet');
        else if (event === 'slapOnNet') t.hint = 'That was a wrist shot. Hold the button longer.';
      }
      if (attacking && scored) {
        this.rink.triggerGoalLight('east', 1.4);
        this.sound.playGoalHorn(true);
        this.hazards.spawnFireworkBurst(this.puck.pos.x, RINK_DIMENSIONS.iceY + 1, this.puck.pos.z, this.homeTeam.accentColor);
        this.noteTutorial('goal');
      } else if (event === 'goal') t.hint = 'Saved! Make the goalie move first, then shoot.';
    }

    // Bring back a puck that got away. An opponent who fell keeps the player waiting only a moment.
    t.looseFor = owner ? 0 : t.looseFor + delta;
    if (t.looseFor > 4) t.resetIn ??= 0;
    return false;
  }

  private startShootout(): void {
    this.shootout = new Shootout();
    this.pullWanted.home = false;
    this.pullWanted.away = false;
    this.hazards.clearAll();
    for (const s of [...this.homeRoster, ...this.awayRoster]) {
      s.inPenaltyBox = false;
      s.penaltyTimer = 0;
    }
    this.startShootoutAttempt();
  }

  /** Clears the ice except for the next shooter and the two goalies. */
  private startShootoutAttempt(): void {
    const so = this.shootout;
    if (!so) return;
    this.goalScorer = null;
    const side = so.shooting;
    const dir = side === 'home' ? 1 : -1;
    const team = side === 'home' ? this.homeTeam : this.awayTeam;
    const ranked = (side === 'home' ? this.homeRoster : this.awayRoster)
      .slice(0, -1)
      .sort(
        (a, b) =>
          b.spec.stats.shotPower + b.spec.stats.trickiness - (a.spec.stats.shotPower + a.spec.stats.trickiness)
      );
    const shooter = ranked[so.nextShooter(ranked.length)];
    for (const s of [...this.homeRoster, ...this.awayRoster]) if (s !== shooter) this.parkOffIce(s);
    this.homeSkaters = side === 'home' ? [shooter] : [];
    this.awaySkaters = side === 'away' ? [shooter] : [];
    if (side === 'home') this.controlledSkater = shooter;
    else this.awayControlledSkater = shooter;

    shooter.resetAt(-dir * 1.8, 0, dir > 0 ? Math.PI / 2 : -Math.PI / 2);
    shooter.stamina = 1;
    this.homeGoalie.resetToCrease();
    this.awayGoalie.resetToCrease();
    this.hazards.clearAll();
    this.faceoffDot.set(0, 0);
    this.puck.resetTo(0, 0, 0.05);
    this.touchChain.length = 0;
    this.resetOffsideState(0);
    this.referee.resetForFaceoff(0, 0);
    so.state = 'ready';
    this.setPhase('faceoff');
    this.phaseTimer = MATCH_CONFIG.faceoffSetupSec;
    this.showBanner(
      `SHOOTOUT · ${team.shortName}`,
      `#${shooter.spec.number} ${shooter.spec.name} · ${this.homeTeam.shortName} ${so.goals('home')} – ${so.goals('away')} ${this.awayTeam.shortName}`,
      team.accentColor,
      1.8
    );
  }

  /** Watches a live attempt; returns true when it ends in a goal or the next one is set up. */
  private updateShootout(delta: number, saved: boolean, goal: GoalCheckResult): boolean {
    const so = this.shootout;
    if (!so) return false;
    so.timer -= delta;
    if (so.state === 'done') {
      if (so.timer > 0) return false;
      this.advanceShootout();
      return true;
    }

    const side = so.shooting;
    const dir = side === 'home' ? 1 : -1;
    const goalie = side === 'home' ? this.awayGoalie : this.homeGoalie;
    const attackedNet = side === 'home' ? 'east' : 'west';
    if (this.puck.shotTimer > 0) so.shotTaken = true;

    if (goal.scored && goal.netSide === attackedNet && !saved) {
      const team = side === 'home' ? this.homeTeam : this.awayTeam;
      const shooter = side === 'home' ? this.homeSkaters[0] : this.awaySkaters[0];
      so.record(true);
      so.state = 'done';
      shooter.triggerCelebration(3.2);
      this.celebrateGoal(attackedNet, `${team.shortName} SCORES!`, `#${shooter.spec.number} ${shooter.spec.name} beats the goalie`);
      return true;
    }

    let miss = '';
    if (saved || goalie.holdingPuck) miss = 'SAVED!';
    else if (goal.scored) miss = 'NO GOAL!';
    else if (this.puck.pos.x * dir > getGoalLineX() + 0.2) miss = 'WIDE!';
    // One shot only: the attempt is over once the puck comes back or dies
    else if (so.shotTaken && !this.puck.owner && this.puck.vel.x * dir < 0.6) miss = 'NO GOAL!';
    else if (so.timer <= 0) miss = 'OUT OF TIME!';
    if (miss) {
      so.record(false);
      so.state = 'done';
      so.timer = 1.4;
      this.showBanner(miss, `${goalie.spec.name} wins the duel`, '#7ceeff', 1.4);
    }
    return false;
  }

  private advanceShootout(): void {
    const so = this.shootout;
    if (!so) return;
    const winner = so.getWinner();
    if (!winner) {
      this.startShootoutAttempt();
      return;
    }
    // The shootout winner gets one extra goal in the final score
    if (winner === 'home') this.homeScore++;
    else this.awayScore++;
    this.homeSkaters = this.homeRoster.slice(0, -1);
    this.awaySkaters = this.awayRoster.slice(0, -1);
    this.arrangeFaceoffLineup(0, 0);
    this.puck.resetTo(0, 0);
    this.setPhase('finished');
    this.sound.playGoalHorn();
    this.crowd.boostExcitement(1.0, true);
    const team = winner === 'home' ? this.homeTeam : this.awayTeam;
    this.showBanner(
      `${team.shortName} WINS THE SHOOTOUT!`,
      `Shootout ${so.goals('home')} – ${so.goals('away')} · Final Score ${this.homeScore} – ${this.awayScore}`,
      team.accentColor,
      12
    );
  }

  private evaluateOffsides(pendingGoal: GoalCheckResult | null): boolean {
    if (!this.settings.offsidesEnabled) {
      if (this.delayedOffsideSide) {
        this.delayedOffsideSide = null;
        this.referee.setDelayedOffside(null);
      }
      return false;
    }

    if (!this.puck.owner) {
      this.ownerWasOffsideAtPickup = false;
    } else if (this.ownerWasOffsideAtPickup) {
      const ownerPool = this.puck.owner.side === 'home' ? this.homeSkaters : this.awaySkaters;
      const ownerSkater = ownerPool.find((s) => s.id === this.puck.owner?.id);
      if (ownerSkater && hasSkaterTaggedUp(ownerSkater.pos.x, ownerSkater.side)) {
        this.ownerWasOffsideAtPickup = false;
      }
    }

    for (const side of ['home', 'away'] as const) {
      const teamSkaters = side === 'home' ? this.homeSkaters : this.awaySkaters;
      const wasInZone = this.puckInAttackZone[side];

      if (wasInZone) {
        if (hasPuckExitedAttackZone(this.puck.pos.x, side)) {
          this.puckInAttackZone[side] = false;
          if (this.delayedOffsideSide === side) {
            this.delayedOffsideSide = null;
            this.referee.setDelayedOffside(null);
          }
        }
      } else if (isPuckEnteringAttackZone(this.puck.pos.x, side)) {
        const enteredByAttackingTeam = this.puck.owner
          ? this.puck.owner.side === side
          : this.puck.lastTouchSide === side;
        const carriedBySide = this.puck.owner?.side === side;
        const ownerSkater = carriedBySide
          ? teamSkaters.find((s) => s.id === this.puck.owner?.id)
          : undefined;

        // If a skater's body is still outside the blue line and only their stick blade poked across
        // (e.g. pivoting to pass down to a defenseman), don't treat it as a zone re-entry yet!
        if (carriedBySide && ownerSkater && !isSkaterInAttackZone(ownerSkater.pos.x, side) && this.puck.pos.x * (side === 'home' ? 1 : -1) < getBlueLineX() + 0.72) {
          continue;
        }

        this.puckInAttackZone[side] = true;

        if (enteredByAttackingTeam) {
          const offsideSkater = teamSkaters.find((s) => {
            if (s.inPenaltyBox) return false;
            // Hockey carry-in exception: carrier who controlled the puck while onside isn't offside by themselves
            if (carriedBySide && s.id === this.puck.owner?.id && !this.ownerWasOffsideAtPickup) {
              return false;
            }
            return isSkaterInAttackZone(s.pos.x, side);
          });

          if (offsideSkater) {
            // Only blow an immediate whistle if the carrier themselves has crossed into the zone;
            // otherwise (e.g. pass/reach along the blue line to a D-man) issue a Delayed Offside so play stays fair!
            const carrierCrossedIn =
              carriedBySide && ownerSkater && isSkaterInAttackZone(ownerSkater.pos.x, side);
            if (carrierCrossedIn) {
              this.enforceOffside(side, offsideSkater, false);
              return true;
            }
            this.delayedOffsideSide = side;
            this.referee.setDelayedOffside(side);
            this.showBanner('DELAYED OFFSIDE', 'Tag up across the blue line!', '#ffaa44', 1.35);
          }
        }
      }

      if (this.delayedOffsideSide === side) {
        const offsideSkater = teamSkaters.find(
          (s) => !s.inPenaltyBox && !hasSkaterTaggedUp(s.pos.x, side)
        );
        if (!offsideSkater) {
          // Every attacking skater tagged up back to the blue line -> Delayed offside cleared!
          this.delayedOffsideSide = null;
          this.referee.setDelayedOffside(null);
        } else {
          // If an attacking player touches/takes the puck inside the zone -> immediate offside whistle!
          if (this.puck.owner && this.puck.owner.side === side && this.puckInAttackZone[side]) {
            const delayOwner = teamSkaters.find((s) => s.id === this.puck.owner?.id);
            if (!delayOwner || isSkaterInAttackZone(delayOwner.pos.x, side)) {
              this.enforceOffside(side, offsideSkater, false);
              return true;
            }
          }
          // A goal cannot be scored directly on a delayed offside!
          const attackedNet = side === 'home' ? 'east' : 'west';
          if (pendingGoal?.scored && pendingGoal.netSide === attackedNet) {
            this.enforceOffside(side, offsideSkater, true);
            return true;
          }
        }
      }
    }

    return false;
  }

  private handleGoaliePossession(goalie: Goalie, humanFrame: PlayerInputFrame | null): boolean {
    const side = goalie.side;
    if (this.touchChain[0]?.side !== side) this.touchChain.length = 0;
    const isHumanTeam = humanFrame !== null;
    const fwd = goalie.forwardDirX;
    const teammates = side === 'home' ? this.homeSkaters : this.awaySkaters;
    const opps = side === 'home' ? this.awaySkaters : this.homeSkaters;
    const aura = this.coachManager.getTeamAura(side);

    // Helper: pick best open teammate in front of crease for an outlet pass
    const pickOutletTarget = (): Skater | null => {
      let best: Skater | null = null;
      let bestScore = -Infinity;
      for (const mate of teammates) {
        if (!mate.canAct) continue;
        const dx = (mate.pos.x - goalie.pos.x) * fwd;
        if (dx < 1.2 || dx > 26) continue;
        const dist = Math.hypot(mate.pos.x - goalie.pos.x, mate.pos.z - goalie.pos.z);
        let minOppDist = 99;
        for (const opp of opps) {
          if (opp.inPenaltyBox) continue;
          const od = Math.hypot(opp.pos.x - mate.pos.x, opp.pos.z - mate.pos.z);
          if (od < minOppDist) minOppDist = od;
        }
        const score = minOppDist * 2.2 - dist * 0.25 + (mate.spec.role === 'LD' || mate.spec.role === 'RD' ? 2.5 : 0);
        if (score > bestScore) {
          bestScore = score;
          best = mate;
        }
      }
      return best;
    };

    const openPlayWithPass = () => {
      const target = pickOutletTarget();
      goalie.releaseHeldPuck(0.8);
      if (target) {
        const dx = target.pos.x - goalie.pos.x;
        const dz = target.pos.z - goalie.pos.z;
        const d = Math.hypot(dx, dz) || 1;
        const speed = THREE.MathUtils.clamp(12.5 + d * 0.45, 13.5, 22.5) * aura.passSpeedBonus;
        goalie.yaw = Math.atan2(dx, dz);
        this.puck.pos.set(goalie.pos.x + fwd * 0.85, RINK_DIMENSIONS.iceY + 0.1, goalie.pos.z);
        this.puck.prevPos.copy(this.puck.pos);
        this.puck.releaseWithImpulse((dx / d) * speed, 0.55, (dz / d) * speed, side, goalie.id, 0.22);
        this.puck.passTargetId = target.id;
        this.puck.passSourceId = goalie.id;
        this.puck.passSourceCooldown = 0.45;
        this.puck.passGraceTimer = 0.35;
        this.puck.passTimer = 1.6;
        this.sound.playPass(goalie.pos.x / 30);
      } else {
        openPlayWithClear();
      }
    };

    const openPlayWithClear = () => {
      goalie.releaseHeldPuck(0.8);
      const aimZ = humanFrame && Math.abs(humanFrame.moveZ) > 0.2 ? Math.sign(humanFrame.moveZ) : goalie.pos.z >= 0 ? 1 : -1;
      const vx = fwd * 18.5;
      const vz = aimZ * 8.5;
      goalie.yaw = Math.atan2(vx, vz);
      this.puck.pos.set(goalie.pos.x + fwd * 0.9, RINK_DIMENSIONS.iceY + 0.14, goalie.pos.z);
      this.puck.prevPos.copy(this.puck.pos);
      this.puck.releaseWithImpulse(vx, 3.2, vz, side, goalie.id, 0.22);
      this.sound.playShot(false, goalie.pos.x / 30);
    };

    const freezeForFaceoff = () => {
      goalie.startCoverFreeze();
      goalie.releaseHeldPuck(0.4);
      this.sound.playWhistle();
      this.crowd.boostExcitement(0.45);
      const team = side === 'home' ? this.homeTeam : this.awayTeam;
      const zoneDotX = side === 'home' ? -20 : 20;
      const zoneDotZ = this.puck.pos.z >= 0 ? 7 : -7;
      this.startFaceoff(
        zoneDotX,
        zoneDotZ,
        'PUCK FROZEN!',
        `${goalie.spec.name} (${team.shortName}) covers the puck · Defensive Zone Faceoff`
      );
    };

    if (isHumanTeam) {
      // Brief grace window so inputs pressed right as the shot landed don't accidentally auto-pass on frame 1
      if (goalie.holdTimer >= 0.22) {
        if (humanFrame.passReleased || humanFrame.pokePressed) {
          openPlayWithPass();
          return false;
        }
        if (humanFrame.shootReleased || humanFrame.checkPressed) {
          openPlayWithClear();
          return false;
        }
        if (humanFrame.skillPressed || humanFrame.trickPressed) {
          freezeForFaceoff();
          return true;
        }
      }
      if (goalie.holdTimer >= 2.6) {
        freezeForFaceoff();
        return true;
      }
      return false;
    }

    // AI Goalie realistic decision after brief glove-catch pause
    if (goalie.holdTimer < goalie.holdDecisionTime) return false;

    let pressureNear = 0;
    let closeThreat = false;
    for (const opp of opps) {
      if (opp.inPenaltyBox || opp.knockdownTimer > 0) continue;
      const d = Math.hypot(opp.pos.x - goalie.pos.x, opp.pos.z - goalie.pos.z);
      if (d < 6.5) pressureNear++;
      if (d < 3.6) closeThreat = true;
    }
    const target = pickOutletTarget();
    if (!target || closeThreat || (pressureNear >= 2 && Math.random() < 0.65)) {
      freezeForFaceoff();
      return true;
    }
    openPlayWithPass();
    return false;
  }

  private armPotentialIcing(skater: Skater): void {
    if (!this.settings.icingEnabled) {
      this.pendingIcing = null;
      return;
    }
    const attackDir = skater.side === 'home' ? 1 : -1;
    // Must be released from behind center red line (own half)
    if (skater.pos.x * attackDir >= -0.2) {
      this.pendingIcing = null;
      return;
    }
    // Shorthanded / penalty-kill exemption (no icing while down a skater in the Naughty Box!)
    const other = skater.side === 'home' ? 'away' : 'home';
    if (this.countPenalties(skater.side) > this.countPenalties(other)) {
      this.pendingIcing = null;
      return;
    }
    this.pendingIcing = { side: skater.side, originZ: skater.pos.z };
  }

  private evaluateIcing(shotSavedByGoalie: boolean, pendingGoal: GoalCheckResult): boolean {
    if (!this.settings.icingEnabled) {
      this.pendingIcing = null;
      return false;
    }
    const ic = this.pendingIcing;
    if (!ic) return false;

    // Wave off immediately if puck goes straight into the net, goalie stops/touches it, or anyone takes possession
    if (pendingGoal.scored || shotSavedByGoalie || this.puck.owner) {
      this.pendingIcing = null;
      return false;
    }

    const attackDir = ic.side === 'home' ? 1 : -1;
    const puckXProg = this.puck.pos.x * attackDir;
    // Wave off if deflected off the opposing team or stalls short of the goal line
    if (this.puck.lastTouchSide && this.puck.lastTouchSide !== ic.side) {
      this.pendingIcing = null;
      return false;
    }
    if (Math.hypot(this.puck.vel.x, this.puck.vel.z) < 0.8 && puckXProg < getGoalLineX() - 0.5) {
      this.pendingIcing = null;
      return false;
    }

    // Trigger hybrid icing race check when untouched puck crosses the opposing goal line
    if (puckXProg >= getGoalLineX()) {
      const targetLineX = attackDir * getGoalLineX();
      const attackers = ic.side === 'home' ? this.homeSkaters : this.awaySkaters;
      const defenders = ic.side === 'home' ? this.awaySkaters : this.homeSkaters;

      let bestAttDist = Infinity;
      for (const a of attackers) {
        if (a.inPenaltyBox || a.knockdownTimer > 0) continue;
        const d = Math.abs(targetLineX - a.pos.x);
        if (d < bestAttDist) bestAttDist = d;
      }
      let bestDefDist = Infinity;
      for (const df of defenders) {
        if (df.inPenaltyBox || df.knockdownTimer > 0) continue;
        const d = Math.abs(targetLineX - df.pos.x);
        if (d < bestDefDist) bestDefDist = d;
      }

      // If attacking skater clearly wins the race to the end-zone, wave off icing!
      if (bestAttDist + 0.8 < bestDefDist) {
        this.pendingIcing = null;
        return false;
      }

      // Call Icing! Faceoff goes back to offending team's defensive zone dot on the originating side
      const team = ic.side === 'home' ? this.homeTeam : this.awayTeam;
      const zoneDotX = ic.side === 'home' ? -20 : 20;
      const zoneDotZ = ic.originZ >= 0 ? RINK_DIMENSIONS.faceoffDotOffsetZ : -RINK_DIMENSIONS.faceoffDotOffsetZ;
      this.pendingIcing = null;
      this.sound.playWhistle();
      this.crowd.boostExcitement(0.32);
      this.startFaceoff(
        zoneDotX,
        zoneDotZ,
        'ICING!',
        `${team.shortName} iced the puck · Defensive Zone Faceoff`
      );
      return true;
    }

    return false;
  }

  private enforceOffside(side: 'home' | 'away', offender: Skater | null, wavedOffGoal: boolean): void {
    // If a delayed penalty is already pending, call the penalty instead of silently dropping it
    if (this.referee.delayedPenaltySide && !wavedOffGoal) {
      this.enforceDelayedPenalty();
      return;
    }

    const team = side === 'home' ? this.homeTeam : this.awayTeam;
    const attackDir = side === 'home' ? 1 : -1;
    const neutralDotX = attackDir * getNeutralFaceoffDotX();
    const neutralDotZ =
      this.puck.pos.z >= 0 ? RINK_DIMENSIONS.faceoffDotOffsetZ : -RINK_DIMENSIONS.faceoffDotOffsetZ;

    this.sound.playWhistle();
    this.crowd.boostExcitement(0.35);

    const title = wavedOffGoal ? 'OFFSIDE — NO GOAL!' : 'OFFSIDE!';
    const sub = offender
      ? `${team.shortName} (#${offender.spec.number} ${offender.spec.name}) across blue line early · Neutral Zone Faceoff`
      : `${team.shortName} across blue line before puck · Neutral Zone Faceoff`;

    this.startFaceoff(neutralDotX, neutralDotZ, title, sub);
    if (wavedOffGoal) {
      this.showBanner(title, sub, '#ff8a4c', 1.9);
    }
  }

  private enforceDelayedPenalty(): void {
    const side = this.referee.delayedPenaltySide;
    const offenderId = this.referee.delayedPenaltyOffenderId;
    const reason = this.referee.delayedPenaltyReason;
    if (!side) return;

    const pool = side === 'home' ? this.homeSkaters : this.awaySkaters;
    const alreadyInBox = pool.filter((s) => s.inPenaltyBox).length;
    const available = pool.filter((s) => !s.inPenaltyBox);
    const offender = available.find((s) => s.id === offenderId) ?? available[0];
    if (offender && alreadyInBox < 2) {
      offender.inPenaltyBox = true;
      offender.penaltyTimer = MATCH_CONFIG.penaltyDurationSec;
    }

    this.sound.playWhistle();
    this.crowd.boostExcitement(0.75);
    const zoneDotX = side === 'home' ? -20 : 20;
    const zoneDotZ = this.puck.pos.z >= 0 ? 7 : -7;
    this.startFaceoff(
      zoneDotX,
      zoneDotZ,
      `PENALTY: ${reason}!`,
      `${offender ? offender.spec.name : side.toUpperCase()} → ${MATCH_CONFIG.penaltyDurationSec}s Naughty Box (Power Play!)`
    );
  }

  /** Radius in metres around the camera focus that holds the puck and most of the players in the play. */
  private measurePlaySpread(x: number, z: number): number {
    const d = this.crowding;
    d.length = 0;
    for (const s of this.homeSkaters) d.push(Math.hypot((s.pos.x - x) * 0.8, s.pos.z - z));
    for (const s of this.awaySkaters) d.push(Math.hypot((s.pos.x - x) * 0.8, s.pos.z - z));
    d.sort((a, b) => a - b);
    const most = d[Math.min(6, d.length - 1)] ?? 9;
    const puck = Math.hypot(this.puck.pos.x - x, this.puck.pos.z - z);
    return Math.max(most, puck) + Math.hypot(this.puck.vel.x, this.puck.vel.z) * 0.1;
  }

  /** Shaved ice for as long as a skater digs in, thrown the way they were heading. */
  private sprayFromBlades(s: Skater): void {
    const m = s.rig.body?.motion;
    if (!m) return;
    const speed = Math.hypot(s.vel.x, s.vel.z);
    if (speed < 2.5) return;
    const stopping = m.brake > 0.3;
    const carving = Math.abs(m.turn) > 0.45 && speed > 6;
    if (!stopping && !carving) return;
    this.sprayTick = (this.sprayTick + 1) % 3;
    if (this.sprayTick !== 0) return;
    this.hazards.spawnSnow(s.pos.x, s.pos.z, s.vel.x, s.vel.z, stopping ? 7 : 2, speed * (stopping ? 0.6 : 0.3));
  }

  /** Feeds the crowd and the skating sounds. Call once per drawn frame. */
  public updateAmbience(delta: number): void {
    const inMatch = this.isActiveMatchPhase(this.phase) || this.phase === 'finished' || this.phase === 'replay';
    if (this.phase === 'playing') {
      const zone = THREE.MathUtils.smoothstep(Math.abs(this.puck.pos.x), 9, 24) * 0.55;
      const shot = this.puck.shotTimer > 0 && !this.puck.owner ? 0.25 : 0;
      const late = this.period >= MATCH_CONFIG.totalPeriods && this.clockSec < 40 && Math.abs(this.homeScore - this.awayScore) <= 1;
      this.crowd.setTension(Math.min(1, zone + shot + (late ? 0.35 : 0) + (this.shootout ? 0.5 : 0)));
    } else {
      this.crowd.setTension(0);
    }
    // Strides follow the feet, so they also match a slow-motion replay
    const ear = this.phase === 'replay' ? this.puck.pos : (this.controlledSkater?.pos ?? this.puck.pos);
    if (this.phase === 'playing' || this.phase === 'goal' || this.phase === 'replay') {
      for (const s of this.homeSkaters) this.hearStride(s, ear);
      for (const s of this.awaySkaters) this.hearStride(s, ear);
    }
    this.ambienceTimer -= delta;
    if (this.ambienceTimer > 0) return;
    this.ambienceTimer = 0.08;
    const me = this.phase === 'playing' ? this.controlledSkater : null;
    const speed = me && !me.isAirborne ? Math.hypot(me.vel.x, me.vel.z) : 0;
    const quiet = this.phase === 'replay' ? 0.55 : 1;
    this.sound.setAmbience(inMatch ? quiet : 0, this.crowd.getEnergy(), Math.min(1, speed / 11), (me?.pos.x ?? 0) / 30);
  }

  private hearStride(s: Skater, ear: THREE.Vector3): void {
    const body = s.rig.body;
    if (!body || s.inPenaltyBox) return;
    const m = body.motion;
    const half = m.phase < 0.5 ? 0 : 1;
    const before = this.strideHalf.get(body);
    this.strideHalf.set(body, half);
    if (before === undefined || before === half || m.effort < 0.25 || m.speed < 1.5 || s.isAirborne) return;
    const near = 1 - Math.hypot(s.pos.x - ear.x, s.pos.z - ear.z) / 16;
    if (near > 0.1) this.sound.playStride(near * near * (0.4 + m.effort * 0.6), s.pos.x / 30);
  }

  /** Reports every blade stroke since the last drawn frame, for the marks on the ice. */
  public traceSkates(cut: (x0: number, z0: number, x1: number, z1: number, width: number, strength: number) => void): void {
    const live = this.phase === 'playing' || this.phase === 'goal' || this.phase === 'faceoff';
    for (const s of this.homeSkaters) this.traceBlades(s.rig.body, live, cut);
    for (const s of this.awaySkaters) this.traceBlades(s.rig.body, live, cut);
    if (this.homeGoalie) this.traceBlades(this.homeGoalie.rig.body, live, cut);
    if (this.awayGoalie) this.traceBlades(this.awayGoalie.rig.body, live, cut);
  }

  private traceBlades(
    body: SkatingPose | null,
    live: boolean,
    cut: (x0: number, z0: number, x1: number, z1: number, width: number, strength: number) => void
  ): void {
    if (!body) return;
    let last = this.bladeTrace.get(body);
    if (!last) {
      last = [new THREE.Vector3(NaN, 0, 0), new THREE.Vector3(NaN, 0, 0)];
      this.bladeTrace.set(body, last);
    }
    const left = body.footWorld(0, this.tmpFootL);
    const right = body.footWorld(1, this.tmpFootR);
    const low = Math.min(left.y, right.y);
    for (let i = 0; i < 2; i++) {
      const foot = i === 0 ? left : right;
      const from = last[i];
      const step = Math.hypot(foot.x - from.x, foot.z - from.z);
      // NaN (no earlier frame) and teleports both fail the length test
      if (live && step > 0.004 && step < 1.2 && low < RINK_DIMENSIONS.iceY + 0.4 && foot.y < low + 0.05) {
        const scrape = body.motion.brake;
        cut(from.x, from.z, foot.x, foot.z, 0.022 + scrape * 0.1, 0.32 + scrape * 0.3);
        from.copy(foot);
      } else if (!(step <= 0.004)) {
        from.copy(foot);
      }
    }
  }

  private handlePeriodEnd(): void {
    this.sound.playWhistle();
    if (this.period < MATCH_CONFIG.totalPeriods) {
      this.period++;
      this.clockSec = this.settings.periodDurationSec;
      this.setPhase('period_break');
      this.onIceResurfaced?.(true);
      this.phaseTimer = 2.6;
      this.showBanner(`END OF PERIOD ${this.period - 1}`, `Get ready for Period ${this.period}!`, '#ffd466', 2.5);
    } else if (this.homeScore === this.awayScore && this.period > MATCH_CONFIG.totalPeriods) {
      this.startShootout();
    } else if (this.homeScore === this.awayScore) {
      this.period++;
      this.clockSec = MATCH_CONFIG.overtimeDurationSec;
      this.setPhase('period_break');
      this.onIceResurfaced?.(true);
      this.phaseTimer = 2.8;
      this.showBanner(
        'TIED AFTER 3 PERIODS!',
        'Sudden-Death Lapland OT · Next Goal Wins, then a Shootout!',
        '#7ceeff',
        2.7
      );
    } else {
      this.setPhase('finished');
      this.crowd.boostExcitement(1.0, true);
      this.sound.playGoalHorn();
      const winner = this.homeScore > this.awayScore ? this.homeTeam : this.awayTeam;
      this.showBanner(
        `${winner.name.toUpperCase()} WINS!`,
        `Final Score: ${this.homeTeam.shortName} ${this.homeScore} – ${this.awayScore} ${this.awayTeam.shortName}`,
        winner.accentColor,
        12
      );
    }
  }

  private updateScoreboardIfNeeded(): void {
    const wholeSec = Math.ceil(this.clockSec);
    if (!this.scoreboardDirty && wholeSec === this.lastScoreboardSec) return;
    this.scoreboardDirty = false;
    this.lastScoreboardSec = wholeSec;

    this.rink.updateScoreboard({
      homeName: this.homeTeam.shortName,
      awayName: this.awayTeam.shortName,
      homeScore: this.homeScore,
      awayScore: this.awayScore,
      homeColor: this.homeTeam.accentColor,
      awayColor: this.awayTeam.accentColor,
      clockSec: this.clockSec,
      period: this.period,
      bannerText: this.phase === 'goal' ? '★ GOAL! ★' : undefined,
    });
  }

  private getTopScorers(): MatchHUDSnapshot['topScorers'] {
    return [...this.points]
      .sort(([, a], [, b]) => b.goals + b.assists - a.goals - a.assists || b.goals - a.goals)
      .slice(0, 3)
      .map(([s, p]) => ({ name: s.spec.name, number: s.spec.number, team: s.team.shortName, ...p }));
  }

  public getHUDSnapshot(): MatchHUDSnapshot {
    let homePen = 0;
    for (let i = 0; i < this.homeSkaters.length; i++) {
      const s = this.homeSkaters[i];
      if (s.inPenaltyBox && s.penaltyTimer > homePen) homePen = s.penaltyTimer;
    }
    let awayPen = 0;
    for (let i = 0; i < this.awaySkaters.length; i++) {
      const s = this.awaySkaters[i];
      if (s.inPenaltyBox && s.penaltyTimer > awayPen) awayPen = s.penaltyTimer;
    }
    const ctrl = this.controlledSkater;

    let refStatusText = 'Watching Play';
    if (!this.settings.rulesEnabled) {
      refStatusText = this.delayedOffsideSide ? 'Delayed Offside!' : 'No-Ref Chaos';
    } else if (this.referee.distractedByFishTimer > 0) refStatusText = 'Distracted by Fish!';
    else if (this.referee.blindedTimer > 0) refStatusText = 'Blinded by Stink!';
    else if (this.referee.charmedBySide) {
      const chTeam = this.referee.charmedBySide === 'home' ? this.homeTeam : this.awayTeam;
      refStatusText = `Charmed by ${chTeam.shortName}!`;
    }
    else if (this.referee.delayedPenaltySide) refStatusText = 'Delayed Penalty!';
    else if (this.delayedOffsideSide) refStatusText = 'Delayed Offside!';
    else if (this.pendingIcing) refStatusText = 'Icing!';

    const toSkaterSnapshot = (s: Skater | undefined): SkaterHUDSnapshot | null =>
      s
        ? {
            name: s.spec.name,
            number: s.spec.number,
            role: s.spec.role,
            archetype: s.spec.archetype,
            stamina: s.stamina,
            skillName: s.spec.skill.name,
            skillDesc: s.spec.skill.shortDesc,
            skillCooldown: s.skillCooldown,
            skillMaxCooldown: s.spec.skill.cooldownSec,
            skillActive: s.skillActiveTimer > 0,
            skillColor: s.spec.skill.color,
            hasPuck: this.puck.owner?.id === s.id,
          }
        : null;

    return {
      phase: this.phase,
      canResumeMatch: this.pausedPhase !== null,
      homeTeam: this.homeTeam,
      awayTeam: this.awayTeam,
      homeScore: this.homeScore,
      awayScore: this.awayScore,
      period: this.period,
      clockSec: this.clockSec,
      homePenaltySec: homePen,
      awayPenaltySec: awayPen,
      controlledSkater: toSkaterSnapshot(ctrl),
      homePhoneActive: this.homePhoneConnected,
      awayHumanActive: this.awayInput.isConnected(),
      awayControlledSkater: toSkaterSnapshot(this.awayControlledSkater),
      homeCoachMeter: this.coachManager.getMeter('home'),
      awayCoachMeter: this.coachManager.getMeter('away'),
      bannerTitle: this.bannerTitle,
      bannerSub: this.bannerSub,
      bannerColor: this.bannerColor,
      bannerVisible: !this.tutorial && this.bannerTimer > 0 || this.phase === 'finished',
      cameraMode: this.cameraRig.getMatchCameraMode(),
      mouseMode: this.input.mouseMode,
      muted: this.sound.muted,
      offsidesEnabled: this.settings.offsidesEnabled,
      icingEnabled: this.settings.icingEnabled,
      delayedPenaltySide: this.referee.delayedPenaltySide,
      delayedOffsideSide: this.delayedOffsideSide,
      delayedIcingSide: this.pendingIcing?.side ?? null,
      refStatusText,
      shootout: this.shootout ? this.shootout.attempts : null,
      tutorial: this.tutorial
        ? {
            index: this.tutorial.index,
            count: this.tutorial.count,
            goal: this.tutorial.lesson.goal,
            state: this.tutorial.state,
            hint: this.tutorial.hint,
          }
        : null,
      goaliePull: this.pullWanted.home ? 'pulled' : this.phase === 'playing' && this.canPullGoalie('home') ? 'available' : null,
      topScorers: this.phase === 'finished' ? this.getTopScorers() : [],
      stats: { home: this.boxscore.home, away: this.boxscore.away },
      replay: this.replay.getHUDSnapshot(),
      autoReplay: this.autoReplay !== null,
      readyTrick:
        this.phase === 'playing' && ctrl?.readyTrick && this.puck.owner?.id === ctrl.id && this.canTrickShot(ctrl)
          ? { label: TRICK_SHOTS[ctrl.readyTrick].label, color: TRICK_SHOTS[ctrl.readyTrick].color }
          : null,
    };
  }
}
