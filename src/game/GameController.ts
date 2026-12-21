import * as THREE from 'three';
import { MATCH_CONFIG, RINK_DIMENSIONS } from '../config/settings';
import type { ArenaModifierId } from '../config/modifiers';
import { TEAMS, type TeamId, type TeamSpec } from '../config/teams';
import type { CameraRig } from '../core/CameraRig';
import type { RinkHandle } from '../world/Rink';
import type { CrowdSystem } from '../visuals/CrowdSystem';
import { RinkMarkers } from '../visuals/RinkMarkers';
import { LineupGallery, type LineupFocusId, type LineupPoseId } from '../visuals/LineupGallery';
import { SoundEngine } from '../audio/SoundEngine';
import { InputManager, RemotePlayerInput, type MouseControlMode, type PlayerInputFrame } from './InputManager';
import type { ControllerSide, RemoteInputState } from '../controller/protocol';
import { Puck } from './Puck';
import { Skater, type TrickType } from './Skater';
import { Goalie } from './Goalie';
import { Referee } from './Referee';
import { CoachManager } from './CoachManager';
import { HazardsAndVFX } from './HazardsAndVFX';
import { ArenaModifiers } from './ArenaModifiers';
import { AIController } from './AIController';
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
  shots: number;
  saves: number;
  hits: number;
  faceoffsWon: number;
  ppGoals: number;
}

export interface MatchHUDSnapshot {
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
  stats: { home: TeamBoxscore; away: TeamBoxscore };
  replay: ReplayHUDSnapshot;
}

export class GameController {
  public readonly group = new THREE.Group();
  public readonly sound = new SoundEngine();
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
  private homeGoalie!: Goalie;
  private awayGoalie!: Goalie;
  private controlledSkater!: Skater;
  private awayControlledSkater!: Skater;
  private readonly actorsGroup = new THREE.Group();

  public phase: MatchPhase = 'menu';
  public onHapticEvent: ((kind: 'goal' | 'hit' | 'whistle') => void) | null = null;
  public onRinkGeometryChanged: (() => void) | null = null;
  public onHomeTeamChanged: ((teamId: TeamId) => void) | null = null;
  private pausedPhase: ResumableMatchPhase | null = null;
  private pausedCameraMode: 'broadcast' | 'action' = 'broadcast';
  private replayReturnPhase: MatchPhase = 'playing';
  private replayReturnCamMode: 'broadcast' | 'action' | 'off' = 'broadcast';
  private homeScore = 0;
  private awayScore = 0;
  private readonly boxscore: { home: TeamBoxscore; away: TeamBoxscore } = {
    home: { shots: 0, saves: 0, hits: 0, faceoffsWon: 0, ppGoals: 0 },
    away: { shots: 0, saves: 0, hits: 0, faceoffsWon: 0, ppGoals: 0 },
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

  private readonly tmpVec = new THREE.Vector3();
  private readonly tmpVec2 = new THREE.Vector3();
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
    this.boxscore.home = { shots: 0, saves: 0, hits: 0, faceoffsWon: 0, ppGoals: 0 };
    this.boxscore.away = { shots: 0, saves: 0, hits: 0, faceoffsWon: 0, ppGoals: 0 };
    this.period = 1;
    this.clockSec = this.settings.periodDurationSec;
    this.aiCoachThinkTimer = 4;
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
    const allSkaters = [...this.homeSkaters, ...this.awaySkaters];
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
    const allSkaters = [...this.homeSkaters, ...this.awaySkaters];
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
    const allSkaters = [...this.homeSkaters, ...this.awaySkaters];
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
    this.ownerWasOffsideAtPickup =
      !this.puckInAttackZone[skater.side] && isSkaterInAttackZone(skater.pos.x, skater.side);
    this.puck.owner = skater;
    this.puck.lastTouchSide = skater.side;
    this.puck.lastCarrierId = skater.id;
    // Clear puck flight magic modifiers whenever possession changes cleanly
    this.puck.auroraCurveTimer = 0;
    this.puck.auroraCurveSide = null;
    this.puck.crackerBlast = false;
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
    for (const s of this.homeSkaters) s.rig.mixer.uncacheRoot(s.rig.modelRoot);
    for (const s of this.awaySkaters) s.rig.mixer.uncacheRoot(s.rig.modelRoot);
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
      } else {
        const s = new Skater('home', this.homeTeam, char);
        this.homeSkaters.push(s);
        this.actorsGroup.add(s.group);
      }
    }

    for (const char of this.awayTeam.roster) {
      if (char.role === 'G') {
        this.awayGoalie = new Goalie('away', this.awayTeam, char);
        this.actorsGroup.add(this.awayGoalie.group);
      } else {
        const s = new Skater('away', this.awayTeam, char);
        this.awaySkaters.push(s);
        this.actorsGroup.add(s.group);
      }
    }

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
      if (!g) continue;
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
    this.arrangeFaceoffLineup(dotX, dotZ);
    this.puck.resetTo(dotX, dotZ, 0.85);
    this.resetOffsideState(dotX);
    this.referee.resetForFaceoff(dotX, dotZ);
    this.showBanner(title, sub, '#7ceeff', 1.6);
    // Select home & away centers (or first active skater if center is in Naughty Box!)
    const activeHome = this.homeSkaters.filter((s) => !s.inPenaltyBox);
    this.controlledSkater =
      activeHome.find((s) => s.spec.role === 'C') ?? activeHome[0] ?? this.homeSkaters[0];
    const activeAway = this.awaySkaters.filter((s) => !s.inPenaltyBox);
    this.awayControlledSkater =
      activeAway.find((s) => s.spec.role === 'C') ?? activeAway[0] ?? this.awaySkaters[0];
  }

  private arrangeFaceoffLineup(dotX: number, dotZ: number): void {
    const placeTeam = (skaters: Skater[], dir: 1 | -1) => {
      const yaw = dir > 0 ? Math.PI / 2 : -Math.PI / 2;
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
    const awayHuman = this.awayInput.isConnected();
    const awayFrame = awayHuman ? this.awayInput.poll(delta, camMode) : null;

    if (inputFrame.pausePressed || awayFrame?.pausePressed) {
      this.openMenu();
      return;
    }

    // Faceoff countdown & puck drop
    if (this.phase === 'faceoff') {
      this.phaseTimer -= delta;
      this.referee.update(delta, this.faceoffDot.x, this.faceoffDot.y, true);
      this.cameraRig.setFollowTarget(this.faceoffDot.x, 0.5, this.faceoffDot.y);
      this.puck.pos.set(
        this.faceoffDot.x,
        RINK_DIMENSIONS.iceY + Math.max(0.03, (this.phaseTimer / MATCH_CONFIG.faceoffSetupSec) * 0.85),
        this.faceoffDot.y
      );
      this.puck.update(0.001);
      const faceoffSkaters = [...this.homeSkaters, ...this.awaySkaters];
      this.rebuildStickObstacles(faceoffSkaters);
      for (const s of faceoffSkaters) {
        s.rig.updateAnimation(delta, !s.inPenaltyBox, null, this.stickObstacles, s.id, false);
      }
      for (const g of [this.homeGoalie, this.awayGoalie]) {
        g.rig.updateAnimation(delta, true, null, this.stickObstacles, g.id, false);
      }

      if (this.phaseTimer <= 0) {
        this.sound.playWhistle();
        this.onHapticEvent?.('whistle');
        this.puck.resetTo(this.faceoffDot.x, this.faceoffDot.y, 0.12);
        // Quick faceoff draw win nudge (contested by difficulty-scaled AI draw in 1P mode!)
        const homeDraw = inputFrame.shootHeld || inputFrame.passHeld;
        const aiDrawChance =
          this.settings.difficulty === 'legend' ? 0.68 : this.settings.difficulty === 'pro' ? 0.48 : 0.25;
        const awayDraw = awayHuman
          ? Boolean(awayFrame && (awayFrame.shootHeld || awayFrame.passHeld))
          : Math.random() < aiDrawChance;
        if (homeDraw && !awayDraw) {
          this.puck.vel.set(-5.5, 0, (Math.random() - 0.5) * 3.0);
          this.boxscore.home.faceoffsWon++;
        } else if (awayDraw && !homeDraw) {
          this.puck.vel.set(5.5, 0, (Math.random() - 0.5) * 3.0);
          this.boxscore.away.faceoffsWon++;
        } else {
          this.puck.vel.set((Math.random() - 0.5) * 4.0, 0, (Math.random() - 0.5) * 3.5);
        }
        this.setPhase('playing');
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
      this.cameraRig.setFollowTarget(this.puck.pos.x * 0.85, 1.0, this.puck.pos.z * 0.6);

      if (this.phaseTimer <= 0) {
        // Sudden-death overtime ends immediately on goal!
        if (this.period > MATCH_CONFIG.totalPeriods) {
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
    this.clockSec = Math.max(0, this.clockSec - delta);
    if (this.clockSec <= 0) {
      this.handlePeriodEnd();
      return;
    }

    const allSkaters = [...this.homeSkaters, ...this.awaySkaters];

    // Release penalized players once their 15s Naughty Box timer finishes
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
    if (inputFrame.coachSpellPressed !== 0) {
      this.executeCoachSpell('home', inputFrame.coachSpellPressed);
    }
    if (awayHuman && awayFrame) {
      if (awayFrame.coachSpellPressed !== 0) {
        this.executeCoachSpell('away', awayFrame.coachSpellPressed);
      }
    } else {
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

    // 1. Update Controlled Player Inputs (P1 Home + optional P2 Away)
    if (this.oneTimerBuffer.home.timer > 0) {
      this.oneTimerBuffer.home.timer = Math.max(0, this.oneTimerBuffer.home.timer - delta);
    }
    if (this.oneTimerBuffer.away.timer > 0) {
      this.oneTimerBuffer.away.timer = Math.max(0, this.oneTimerBuffer.away.timer - delta);
    }
    const ctrl = this.controlledSkater;
    const ctrlHasPuck = this.puck.owner?.id === ctrl.id;
    this.applyHumanSkaterActions(ctrl, inputFrame, homeAura, this.homeSkaters);

    const awayCtrl = this.awayControlledSkater;
    const awayCtrlHasPuck = awayHuman && this.puck.owner?.id === awayCtrl.id;
    if (awayHuman && awayFrame) {
      this.applyHumanSkaterActions(awayCtrl, awayFrame, awayAura, this.awaySkaters);
    } else if (awayCtrl) {
      awayCtrl.windupCharge = 0;
    }

    // 2. Step All Skaters (Human Players + AI Teammates + AI Opponents)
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

      const isHomeHuman = s.id === ctrl.id;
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
        const dec = this.ai.computeDecision(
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
        if (dec.shoot && this.puck.owner?.id === s.id) {
          this.fireShot(s, dec.moveX, dec.moveZ, dec.slapShot, dec.slapShot ? 0.78 : 0, aura);
        } else if (dec.passTo && this.puck.owner?.id === s.id) {
          this.firePass(s, dec.passTo, dec.saucerPass, aura);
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
      } else if (s.side === 'away' && !awayHuman) {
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
      if (landed) {
        this.hazards.spawnSparks(s.pos.x, RINK_DIMENSIONS.iceY + 0.08, s.pos.z, '#e8f6ff', 5, 3.2);
        if (isHomeHuman || isAwayHuman) this.sound.playIceScrape();
      }

      if (hardBrake && Math.random() < 0.45) {
        this.hazards.spawnSparks(s.pos.x, RINK_DIMENSIONS.iceY + 0.08, s.pos.z, '#e8f6ff', 3, 2.8);
        this.hazards.spawnIceCarve(s.pos.x, s.pos.z, s.yaw + Math.PI * 0.5, 0.95);
        if (isHomeHuman || isAwayHuman) this.sound.playIceScrape();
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
          this.sound.playBoardHit(0.75);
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
    const puckFrameStart = this.tmpVec.copy(this.puck.pos);
    const puckSlush = this.hazards.getPuckSlushDrag(this.puck.pos.x, this.puck.pos.z, this.puck.lastTouchSide);
    const { bounce, goal } = this.puck.update(delta, homeAura.windForceX * 0.45, 0, puckSlush, {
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
      this.onHapticEvent?.('hit');
      this.hazards.spawnSparks(this.puck.pos.x, this.puck.pos.y, this.puck.pos.z, '#ffd975', 12, 5.8);
      this.hazards.spawnRingBurst(this.puck.pos.x, this.puck.pos.z, '#ffd975', 2.4, 0.38);
      this.crowd.boostExcitement(0.55);
    } else if (bounce.hitBoard && bounce.impactSpeed > 6) {
      this.sound.playBoardHit(Math.min(1, bounce.impactSpeed / 20), this.puck.pos.x / 30);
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
    for (const goalie of [this.homeGoalie, this.awayGoalie]) {
      const gDiff =
        this.awayInput.isConnected() ? 'pro' : goalie.side === 'away' ? this.settings.difficulty : 'pro';
      const gOut = goalie.update(delta, this.puck, decoyPos, gDiff, puckFrameStart, this.stickObstacles);
      if (gOut.saved) {
        shotSavedByGoalie = true;
        this.boxscore[goalie.side].saves++;
        this.sound.playGoalieSave(goalie.pos.x / 30);
        if (Math.hypot(this.puck.vel.x, this.puck.vel.z) > 10) {
          this.sound.playCrowdCheer(0.65);
        }
        this.crowd.boostExcitement(0.65);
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
        this.hazards.spawnSparks(goalie.pos.x, RINK_DIMENSIONS.iceY + 0.08, goalie.pos.z, '#e6f6ff', 3, 2.8, 6.5);
        this.hazards.spawnIceCarve(goalie.pos.x, goalie.pos.z, goalie.yaw + Math.PI * 0.5, 1.05);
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
      if (goalie.holdingPuck && this.puck.owner?.id === goalie.id) {
        if (this.handleGoaliePossession(goalie, goalie.side === 'home' ? inputFrame : awayFrame)) {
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
        carrier.alignStickToPuck(this.puck.pos, this.stickObstacles);
      }
    }

    // 6b. Evaluate Offsides BEFORE awarding a goal so an offside entry or delayed-offside shot is waved off!
    if (this.evaluateOffsides(shotSavedByGoalie ? null : goal)) {
      return;
    }

    // 6c. Evaluate Hybrid Icing (waves off on goal, goalie save/play, touch, or shorthanded clear)
    if (this.evaluateIcing(shotSavedByGoalie, goal)) {
      return;
    }

    // 7. Handle Goal Scored IMMEDIATELY (unless goalie just robbed the shot!)
    if (goal.scored && goal.netSide && !shotSavedByGoalie) {
      this.handleGoalScored(goal.netSide);
      return;
    }

    // Re-run swept pass reception right AFTER puck movement so fast passes never tunnel past a reaching stick!
    this.resolvePuckPickups(allSkaters, homeAura, awayAura);

    // Re-check delayed offside immediately in case an attacking skater just touched the puck in the zone
    if (this.evaluateOffsides(null)) {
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
    this.cameraRig.setFollowTarget(camX, 0.8, camZ);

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

    if (ctrlHasPuck) {
      // Shoot (Wrist vs Slap Shot!)
      if (frame.shootReleased) {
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
    mouseTarget: { x: number; z: number } | null = null
  ): void {
    const attackDir = skater.side === 'home' ? 1 : -1;
    const targetNetX = attackDir * getGoalLineX();
    const targetGoalie = skater.side === 'home' ? this.awayGoalie : this.homeGoalie;

    // Pick aim direction:
    // - If mouse cursor is active, aim precisely toward the mouse reticle (with smart corner assist when aiming near enemy net!)
    // - Otherwise, pick open corner opposite goalie or player keyboard Up/Down corner aim.
    const inFrontOfTargetNet = (targetNetX - skater.pos.x) * attackDir > 0.3;
    let aimCornerZ = targetGoalie.pos.z >= 0 ? -0.68 : 0.68;
    let dirX = targetNetX - skater.pos.x;
    let dirZ = aimCornerZ - skater.pos.z;

    if (mouseTarget) {
      const pointingAtEnemyZone = (mouseTarget.x - skater.pos.x) * attackDir > 0.5;
      const nearEnemyNet =
        Math.abs(mouseTarget.x - targetNetX) < 11.5 && Math.abs(mouseTarget.z) < 4.5;
      if (inFrontOfTargetNet && pointingAtEnemyZone && nearEnemyNet) {
        // Precision mouse corner snipe! Clamp slightly inside the ±0.915m posts so corner clicks score cleanly
        aimCornerZ = THREE.MathUtils.clamp(mouseTarget.z * 0.55, -0.76, 0.76);
        dirX = targetNetX - skater.pos.x;
        dirZ = aimCornerZ - skater.pos.z;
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
        dirZ = aimCornerZ - skater.pos.z;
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

    // 50%+ stylized Trick Shot on a breakaway/breakthrough OR right after beating a defenseman!
    const onBreakaway = this.isOnBreakaway(skater);
    const beatDefender = skater.beatDefenderTimer > 0;
    const trickEligible =
      inFrontOfTargetNet &&
      distToNet > 1.5 &&
      distToNet < 19.5 &&
      !skater.isBoulderRolling &&
      skater.owlLeapTimer <= 0 &&
      (onBreakaway || beatDefender);
    if (trickEligible && Math.random() < 0.55) {
      const variants = ['spinorama', 'between_legs', 'michigan', 'toedrag_flip'] as const;
      const chosen = variants[Math.floor(Math.random() * variants.length)];
      const sideSign = skater.pos.z >= 0 ? -1 : 1;
      skater.startTrickShot(chosen, sideSign);
      skater.beatDefenderTimer = 0;

      const fxColor =
        chosen === 'spinorama'
          ? '#5cf2ff'
          : chosen === 'between_legs'
            ? '#ff7ad9'
            : chosen === 'michigan'
              ? '#ffbf47'
              : '#6ef7c8';
      const label =
        chosen === 'spinorama'
          ? 'SPIN-O-RAMA!'
          : chosen === 'between_legs'
            ? 'BETWEEN THE LEGS!'
            : chosen === 'michigan'
              ? 'MICHIGAN SCOOP!'
              : 'TOE-DRAG SNIPE!';

      if (chosen === 'spinorama') {
        speed *= 1.1;
      } else if (chosen === 'between_legs') {
        speed *= 1.12;
        desiredHeight = Math.max(desiredHeight, 0.86);
      } else if (chosen === 'michigan') {
        speed *= 1.14;
        desiredHeight = 0.96;
      } else {
        speed *= 1.09;
        desiredHeight = Math.max(desiredHeight, 0.78);
      }

      this.sound.playTrickShot(skater.pos.x / 30);
      this.hazards.spawnRingBurst(skater.pos.x, skater.pos.z, fxColor, 3.8, 0.55, 2, 0.038, skater.pos);
      this.hazards.spawnSparks(skater.pos.x, RINK_DIMENSIONS.iceY + 0.75, skater.pos.z, fxColor, 22, 7.2);
      this.cameraRig.addShake(0.26);
      this.coachManager.addMeter(skater.side, 4);
      this.crowd.boostExcitement(0.58);
      this.showBanner(label, `#${skater.spec.number} ${skater.spec.name}`, fxColor, 1.05);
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

    skater.yaw = Math.atan2(dirX, dirZ);
    skater.shotFollowThrough = 0.28;
    skater.windupCharge = 0;
    skater.triggerShotContact(this.puck.pos, dirX, dirZ, isSlapShot);

    this.puck.releaseWithImpulse(dirX * speed, liftY, dirZ * speed, skater.side, skater.id, 0.26);
    this.armPotentialIcing(skater);
    this.boxscore[skater.side].shots++;
    this.sound.playShot(isSlapShot, skater.pos.x / 30);
    this.coachManager.addMeter(skater.side, isSlapShot ? 6 : 4);
    if (isSlapShot && charge > 0.65) {
      this.cameraRig.addShake(0.2);
      this.hazards.spawnSparks(this.puck.pos.x, RINK_DIMENSIONS.iceY + 0.15, this.puck.pos.z, '#ffe49e', 8, 4.5);
    }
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
    skater.triggerShotContact(this.puck.pos, dirX, dirZ, false);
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
    }

    if (skater.startTrick(type)) {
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

  private resolveSkaterGoalieCollisions(allSkaters: Skater[], playBumpFeedback: boolean): void {
    const goalies = [this.homeGoalie, this.awayGoalie];
    for (let i = 0; i < allSkaters.length; i++) {
      const s = allSkaters[i];
      if (s.inPenaltyBox) continue;
      const rS = this.getSkaterBodyRadius(s);

      for (let gIdx = 0; gIdx < goalies.length; gIdx++) {
        const g = goalies[gIdx];
        if (!g) continue;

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
      this.resolveSkaterGoalieCollisions(allSkaters, evaluateCombat && iter === 0);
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

    if (atkPower * skillMult > defResist * 1.12) {
      const knockSpeed = 8.4 * skillMult;
      const knocked = victim.applyKnockdown(nx * knockSpeed, nz * knockSpeed, isBoulder ? 1.35 : 1.1);
      if (knocked) {
        // Brief anti-stunlock protection so you never get chain-checked right after getting up
        victim.knockdownImmuneTimer = Math.max(victim.knockdownImmuneTimer, 2.5);
        this.boxscore[attacker.side].hits++;
        this.sound.playBodyCheck(victim.pos.x / 30);
        this.sound.playCrowdCheer(0.5);
        this.onHapticEvent?.('hit');
        this.cameraRig.addShake(attacker.shockCheckReady || isBoulder ? 0.42 : 0.28);
        this.crowd.boostExcitement(0.68);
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
        const halfL = RINK_DIMENSIONS.length * 0.5;
        const halfW = RINK_DIMENSIONS.width * 0.5;
        const cr = RINK_DIMENSIONS.cornerRadius;
        const inCornerX = Math.max(0, Math.abs(victim.pos.x) - (halfL - cr));
        const inCornerZ = Math.max(0, Math.abs(victim.pos.z) - (halfW - cr));
        const distToCornerBoard = inCornerX > 0 && inCornerZ > 0 ? cr - Math.hypot(inCornerX, inCornerZ) : Infinity;
        const nearBoards =
          Math.abs(victim.pos.x) > halfL - 2.5 ||
          Math.abs(victim.pos.z) > halfW - 1.8 ||
          distToCornerBoard < 1.8;
        if (nearBoards && atkPower * skillMult > defResist * 1.4) {
          const inStink =
            this.hazards.isPointInStinkCloud(victim.pos.x, victim.pos.z) ||
            this.hazards.isPointInStinkCloud(this.referee.pos.x, this.referee.pos.z);
          const foul = this.referee.evaluateFoul(
            attacker.side,
            attacker.id,
            victim.pos.x,
            victim.pos.z,
            'BOARDING',
            inStink,
            this.settings.rulesEnabled
          );
          if (foul.called) {
            this.showBanner('DELAYED PENALTY — BOARDING!', `Ref arm is up against ${attacker.spec.name}!`, '#ff6a38', 2.0);
          } else if (foul.ignoredReason) {
            this.showBanner('NO CALL!', foul.ignoredReason, '#a6ff45', 1.6);
          }
        }
      }
      // Boulder roll & Stag Rush keep bowling through multiple enemies instead of stopping after the first hit!
      if (!isBoulder && !isStag) {
        attacker.checkLungeTimer = 0;
      }
    }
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
        const inStink =
          this.hazards.isPointInStinkCloud(target.pos.x, target.pos.z) ||
          this.hazards.isPointInStinkCloud(this.referee.pos.x, this.referee.pos.z);
        const foul = this.referee.evaluateFoul(
          poker.side,
          poker.id,
          target.pos.x,
          target.pos.z,
          'TRIPPING',
          inStink,
          this.settings.rulesEnabled
        );
        if (foul.called) {
          this.showBanner('DELAYED PENALTY — TRIPPING!', `${poker.spec.name} caught sweeping skates!`, '#ff6a38', 2.0);
        } else if (foul.ignoredReason) {
          this.showBanner('REF MISSED THE TRIP!', foul.ignoredReason, '#a6ff45', 1.8);
        }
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
        s.id === this.controlledSkater?.id || (awayHuman && s.id === this.awayControlledSkater?.id);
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
        s.reachTarget = this.puck.pos;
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

      // Non-controlled AI skaters avoid intentionally grabbing a loose puck inside the attacking zone
      // while their team is tagging up on a delayed offside!
      const isHumanControlled =
        s.id === this.controlledSkater?.id || (awayHuman && s.id === this.awayControlledSkater?.id);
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
        ? 2.45 + drumBonus
        : isFriendlyPass
          ? 2.05 + drumBonus
          : 1.32;

      s.getBladeWorldPosition(this.tmpVec);
      const dBody = this.pointToPuckSegmentDist(s.pos.x, s.pos.z);
      const dBlade = this.pointToPuckSegmentDist(this.tmpVec.x, this.tmpVec.z);
      const d = Math.min(dBody, dBlade);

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
      scorers.find((s) => s.id === this.puck.lastCarrierId) ??
      scorers[0];

    this.replay.notifyGoalScored({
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
    const scoringActive = scorers.filter((s) => !s.inPenaltyBox).length;
    const concedingActive = concedingSkaters.filter((s) => !s.inPenaltyBox).length;
    if (scoringActive > concedingActive) {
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

    this.rink.triggerGoalLight(netSide, 3.6);
    this.replay.recordVfxEvent({ kind: 'goal_light', netSide, duration: 3.6 });
    this.referee.signalGoal(netSide === 'east' ? getGoalLineX() : -getGoalLineX());
    this.sound.playGoalHorn();
    this.crowd.boostExcitement(1.0, true);
    this.cameraRig.addShake(0.55);
    this.coachManager.addMeter(scoringSide, 22);
    this.coachManager.addMeter(scoringSide === 'home' ? 'away' : 'home', 14);
    this.hazards.spawnFireworkBurst(this.puck.pos.x, RINK_DIMENSIONS.iceY + 1.0, this.puck.pos.z, scoringTeam.accentColor);
    this.hazards.spawnEnergyPillar(this.puck.pos.x, this.puck.pos.z, scoringTeam.accentColor, 1.35, 7.5, 0.95);

    this.setPhase('goal');
    this.phaseTimer = MATCH_CONFIG.goalCelebrationSec;
    this.showBanner(
      `GOAL! ${scoringTeam.shortName}!`,
      `Scored by #${shooter.spec.number} ${shooter.spec.name}`,
      scoringTeam.accentColor,
      3.3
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
    const myActive = (skater.side === 'home' ? this.homeSkaters : this.awaySkaters).filter(
      (s) => !s.inPenaltyBox
    ).length;
    const oppActive = (skater.side === 'home' ? this.awaySkaters : this.homeSkaters).filter(
      (s) => !s.inPenaltyBox
    ).length;
    if (myActive < oppActive) {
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

  private handlePeriodEnd(): void {
    this.sound.playWhistle();
    if (this.period < MATCH_CONFIG.totalPeriods) {
      this.period++;
      this.clockSec = this.settings.periodDurationSec;
      this.setPhase('period_break');
      this.phaseTimer = 2.6;
      this.showBanner(`END OF PERIOD ${this.period - 1}`, `Get ready for Period ${this.period}!`, '#ffd466', 2.5);
    } else if (this.homeScore === this.awayScore) {
      this.period++;
      const otRound = this.period - MATCH_CONFIG.totalPeriods;
      const otLabel = otRound === 1 ? 'OT' : `${otRound}OT`;
      this.clockSec = MATCH_CONFIG.overtimeDurationSec;
      this.setPhase('period_break');
      this.phaseTimer = 2.8;
      this.showBanner(
        otRound === 1 ? 'TIED AFTER 3 PERIODS!' : `STILL TIED — ${otLabel}!`,
        `Sudden-Death Lapland ${otLabel} · Next Goal Wins!`,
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
      bannerVisible: this.bannerTimer > 0 || this.phase === 'finished',
      cameraMode: this.cameraRig.getMatchCameraMode(),
      mouseMode: this.input.mouseMode,
      muted: this.sound.muted,
      offsidesEnabled: this.settings.offsidesEnabled,
      icingEnabled: this.settings.icingEnabled,
      delayedPenaltySide: this.referee.delayedPenaltySide,
      delayedOffsideSide: this.delayedOffsideSide,
      delayedIcingSide: this.pendingIcing?.side ?? null,
      refStatusText,
      stats: { home: this.boxscore.home, away: this.boxscore.away },
      replay: this.replay.getHUDSnapshot(),
    };
  }
}
