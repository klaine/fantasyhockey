import type { BodyMotionSample, SkatingPose } from '../visuals/SkatingPose';
import * as THREE from 'three';
import type { RigAnimState } from '../visuals/CharacterBuilder';
import type { CoachManager } from './CoachManager';
import type { Goalie } from './Goalie';
import type { ActiveCoachVfxContext, HazardsAndVFX, ReplayVfxEvent } from './HazardsAndVFX';
import type { StickObstacle } from './Physics';
import type { Puck } from './Puck';
import type { Referee } from './Referee';
import { SKATER_VFX_FLAG, type Skater } from './Skater';

export type ReplayCameraMode =
  | 'broadcast'
  | 'puck_cam'
  | 'goal_cam'
  | 'overhead'
  | 'corner_cam'
  | 'free_orbit';

export type ReplaySpeed = 0.25 | 0.5 | 1 | 2;

export interface ReplaySkaterSample {
  x: number;
  y: number;
  z: number;
  yaw: number;
  modelY: number;
  modelRotX: number;
  anim: RigAnimState;
  windup: number;
  auraOpacity: number;
  auraColor: string;
  vfxFlags: number;
  orbColor: string;
  hasPuck: boolean;
  modelRotY: number;
  modelRotZ: number;
  motion: BodyMotionSample;
}

export interface ReplayGoalieSample {
  motion: BodyMotionSample;
  x: number;
  y: number;
  z: number;
  yaw: number;
  modelY: number;
  anim: 'goalie_idle' | 'goalie_save' | 'stun';
  auraOpacity: number;
  barrierVisible: boolean;
  barrierScaleY: number;
  mirrorVisible: boolean;
  stunVisible: boolean;
  missPhase?: number;
  missSideSign?: number;
  missHigh?: boolean;
  missGlove?: boolean;
  reach?: { x: number; y: number; z: number; glove: boolean };
}

export interface ReplayFrame {
  t: number;
  period: number;
  clockSec: number;
  homeScore: number;
  awayScore: number;
  puckX: number;
  puckY: number;
  puckZ: number;
  puckVx: number;
  puckVy: number;
  puckVz: number;
  puckMagic: 0 | 1 | 2 | 3 | 4;
  puckHasOwner: boolean;
  skaters: ReplaySkaterSample[];
  goalies: ReplayGoalieSample[];
  refX: number;
  refY: number;
  refZ: number;
  refYaw: number;
  refAnim: RigAnimState;
  homeCoachCast: boolean;
  awayCoachCast: boolean;
  auroraBoost: number;
  snowBoost: number;
  windForceX: number;
  auroraActive: boolean;
  drumbeatSide: 'home' | 'away' | null;
  refCharmActive: boolean;
}

interface TimestampedVfxEvent {
  t: number;
  ev: ReplayVfxEvent;
}

export interface GoalReplayMeta {
  id: number;
  label: string;
  shortLabel: string;
  scoringSide: 'home' | 'away';
  netSide: 'west' | 'east';
  scorerName: string;
  scorerNum: number;
  teamShort: string;
  teamColor: string;
  period: number;
  clockSec: number;
  homeScore: number;
  awayScore: number;
  goalTimeOffset: number;
  durationSec: number;
}

interface StoredGoalClip {
  meta: GoalReplayMeta;
  goalRecordTime: number;
  frames: ReplayFrame[];
  events: TimestampedVfxEvent[];
}

export interface ReplayHUDSnapshot {
  active: boolean;
  available: boolean;
  rollingDurationSec: number;
  clipKey: string; // 'last30' or `goal:${id}`
  clipTitle: string;
  clipSubtitle: string;
  clipAccent: string;
  playheadSec: number;
  durationSec: number;
  trimStartSec: number;
  trimEndSec: number;
  goalMarkerSec: number | null;
  playing: boolean;
  speed: ReplaySpeed;
  cameraMode: ReplayCameraMode;
  recordedPeriod: number;
  recordedClockSec: number;
  recordedHomeScore: number;
  recordedAwayScore: number;
  goals: GoalReplayMeta[];
}

export interface ReplayCameraSample {
  puckX: number;
  puckY: number;
  puckZ: number;
  puckVx: number;
  puckVz: number;
  focusNetSide: 'west' | 'east';
}

const SAMPLE_INTERVAL = 1 / 30; // 30 Hz smooth capture
const MAX_ROLLING_SEC = 30.2;
const VFX_PREWARM_SEC = 11.5; // Keep extra 11.5s of hazard/spell spawns so ice patches & gifts exist at clip start
const GOAL_PRE_ROLL_SEC = 8.0;
const GOAL_POST_ROLL_SEC = 2.2;
const MAX_STORED_GOALS = 20;

const NOOP_GIFT = () => {};
const NOOP_REINDEER = () => {};

const captureBody = (body: SkatingPose | null): BodyMotionSample =>
  body ? body.captureMotion() : { action: 'none', values: [] };

function lerpAngle(a: number, b: number, t: number): number {
  let diff = b - a;
  while (diff > Math.PI) diff -= Math.PI * 2;
  while (diff < -Math.PI) diff += Math.PI * 2;
  return a + diff * t;
}

function cloneFrame(src: ReplayFrame): ReplayFrame {
  return {
    ...src,
    skaters: src.skaters.map((s) => ({ ...s })),
    goalies: src.goalies.map((g) => ({ ...g })),
  };
}

export class ReplayManager {
  private rollingFrames: ReplayFrame[] = [];
  private rollingEvents: TimestampedVfxEvent[] = [];
  private recordTime = 0;
  private sampleAccum = 0;

  private goalClips: StoredGoalClip[] = [];
  private goalMetasCache: GoalReplayMeta[] = [];
  private goalMetasDirty = false;
  private nextGoalId = 1;
  private pendingGoalClipId: number | null = null;
  private pendingGoalCaptureUntil = 0;

  // Active playback state
  public active = false;
  private loop = true;
  private playbackFrames: ReplayFrame[] = [];
  private playbackEvents: TimestampedVfxEvent[] = [];
  private playbackEventCursor = 0;
  private needsVfxRebuild = true;
  private activeClipKey = 'last30';
  private activeClipTitle = 'LAST 30 SECONDS';
  private activeClipSubtitle = 'Live Match Highlight';
  private activeClipAccent = '#6ef7c8';
  private activeGoalMarkerSec: number | null = null;
  private activeFocusNet: 'west' | 'east' = 'east';

  private playheadSec = 0;
  private trimStartSec = 0;
  private trimEndSec = 0;
  private playing = true;
  private speed: ReplaySpeed = 0.5;
  private cameraMode: ReplayCameraMode = 'broadcast';
  private needsTrailReset = true;

  private lastPeriod = 1;
  private lastClockSec = 120;
  private lastHomeScore = 0;
  private lastAwayScore = 0;

  private readonly tmpCameraSample: ReplayCameraSample = {
    puckX: 0,
    puckY: 0.16,
    puckZ: 0,
    puckVx: 0,
    puckVz: 0,
    focusNetSide: 'east',
  };

  private readonly tmpReplayShotPos = new THREE.Vector3();
  private readonly tmpPuck = new THREE.Vector3();
  private readonly tmpCoachCtx: ActiveCoachVfxContext = {
    windForceX: 0,
    auroraActive: false,
    drumbeatSide: null,
    refCharmActive: false,
    refX: 0,
    refZ: 0,
  };

  public clearMatchHistory(): void {
    this.rollingFrames = [];
    this.rollingEvents = [];
    this.goalClips = [];
    this.goalMetasCache = [];
    this.goalMetasDirty = false;
    this.recordTime = 0;
    this.sampleAccum = 0;
    this.nextGoalId = 1;
    this.pendingGoalClipId = null;
    this.pendingGoalCaptureUntil = 0;
    this.active = false;
    this.playbackFrames = [];
    this.playbackEvents = [];
    this.playbackEventCursor = 0;
    this.needsVfxRebuild = true;
    this.playheadSec = 0;
  }

  public hasFrames(): boolean {
    return this.rollingFrames.length >= 2 || this.goalClips.length > 0;
  }

  public getRollingDurationSec(): number {
    if (this.rollingFrames.length < 2) return 0;
    const first = this.rollingFrames[0].t;
    const last = this.rollingFrames[this.rollingFrames.length - 1].t;
    return Math.max(0, last - first);
  }

  public getLatestGoalId(): number | null {
    if (this.goalClips.length === 0) return null;
    return this.goalClips[this.goalClips.length - 1].meta.id;
  }

  public getGoalMetas(): GoalReplayMeta[] {
    if (this.goalMetasDirty) {
      this.goalMetasCache = this.goalClips.map((c) => c.meta);
      this.goalMetasDirty = false;
    }
    return this.goalMetasCache;
  }

  public recordVfxEvent(ev: ReplayVfxEvent): void {
    this.rollingEvents.push({ t: this.recordTime, ev });
    const cutoff = this.recordTime - (MAX_ROLLING_SEC + VFX_PREWARM_SEC);
    while (this.rollingEvents.length > 0 && this.rollingEvents[0].t < cutoff) {
      this.rollingEvents.shift();
    }
  }

  public recordStep(
    delta: number,
    period: number,
    clockSec: number,
    homeScore: number,
    awayScore: number,
    skaters: readonly Skater[],
    goalies: readonly Goalie[],
    referee: Referee,
    puck: Puck,
    coachManager: CoachManager,
    coachCtx: ActiveCoachVfxContext
  ): void {
    this.recordTime += delta;
    this.sampleAccum += delta;
    if (this.rollingFrames.length > 0 && this.sampleAccum < SAMPLE_INTERVAL) {
      return;
    }
    this.sampleAccum = this.sampleAccum % SAMPLE_INTERVAL;

    const frame = this.captureFrame(
      this.recordTime,
      period,
      clockSec,
      homeScore,
      awayScore,
      skaters,
      goalies,
      referee,
      puck,
      coachManager,
      coachCtx
    );

    this.rollingFrames.push(frame);
    const cutoff = this.recordTime - MAX_ROLLING_SEC;
    while (this.rollingFrames.length > 2 && this.rollingFrames[0].t < cutoff) {
      this.rollingFrames.shift();
    }

    const evCutoff = this.recordTime - (MAX_ROLLING_SEC + VFX_PREWARM_SEC);
    while (this.rollingEvents.length > 0 && this.rollingEvents[0].t < evCutoff) {
      this.rollingEvents.shift();
    }

    // Extend freshly scored goal clip incrementally (one frame clone instead of re-cloning all ~300 frames!)
    if (this.pendingGoalClipId !== null) {
      this.appendFrameToGoalClip(this.pendingGoalClipId, frame);
      if (this.recordTime >= this.pendingGoalCaptureUntil) {
        this.pendingGoalClipId = null;
      }
    }
  }

  public notifyGoalScored(info: {
    scoringSide: 'home' | 'away';
    netSide: 'west' | 'east';
    scorerName: string;
    scorerNum: number;
    teamShort: string;
    teamColor: string;
    period: number;
    clockSec: number;
    homeScore: number;
    awayScore: number;
  }): number {
    const id = this.nextGoalId++;
    const pNames = ['1ST', '2ND', '3RD'];
    const pStr =
      info.period <= 3
        ? (pNames[info.period - 1] ?? 'FINAL')
        : info.period === 4
          ? 'OT'
          : `${info.period - 3}OT`;
    const mins = Math.floor(Math.max(0, info.clockSec) / 60);
    const secs = Math.floor(Math.max(0, info.clockSec) % 60);
    const clkStr = `${String(mins).padStart(2, '0')}:${String(secs).padStart(2, '0')}`;

    const clip: StoredGoalClip = {
      meta: {
        id,
        label: `Goal #${id} · ${info.teamShort} #${info.scorerNum} ${info.scorerName} (${pStr} ${clkStr})`,
        shortLabel: `Goal ${id} · ${info.teamShort}`,
        scoringSide: info.scoringSide,
        netSide: info.netSide,
        scorerName: info.scorerName,
        scorerNum: info.scorerNum,
        teamShort: info.teamShort,
        teamColor: info.teamColor,
        period: info.period,
        clockSec: info.clockSec,
        homeScore: info.homeScore,
        awayScore: info.awayScore,
        goalTimeOffset: 0,
        durationSec: 0,
      },
      goalRecordTime: this.recordTime,
      frames: [],
      events: [],
    };

    this.goalClips.push(clip);
    if (this.goalClips.length > MAX_STORED_GOALS) {
      this.goalClips.shift();
    }
    this.goalMetasDirty = true;

    this.pendingGoalClipId = id;
    this.pendingGoalCaptureUntil = this.recordTime + GOAL_POST_ROLL_SEC;
    this.refreshGoalClipFrames(id);
    return id;
  }

  private appendFrameToGoalClip(goalId: number, frame: ReplayFrame): void {
    const clip = this.goalClips.find((c) => c.meta.id === goalId);
    if (!clip) return;
    clip.frames.push(cloneFrame(frame));
    const startT = clip.frames[0].t;
    const endT = frame.t;
    clip.meta.durationSec = Math.max(0.1, endT - startT);
    clip.meta.goalTimeOffset = THREE.MathUtils.clamp(
      clip.goalRecordTime - startT,
      0,
      clip.meta.durationSec
    );
    // Append any newly recorded VFX events since the clip's last snapshotted event
    const lastEvT = clip.events.length > 0 ? clip.events[clip.events.length - 1].t : startT - VFX_PREWARM_SEC;
    for (let i = this.rollingEvents.length - 1; i >= 0; i--) {
      const ev = this.rollingEvents[i];
      if (ev.t <= lastEvT) break;
      if (ev.t <= endT) {
        clip.events.push(ev);
      }
    }
    if (clip.events.length > 1 && clip.events[clip.events.length - 1].t < clip.events[clip.events.length - 2].t) {
      clip.events.sort((a, b) => a.t - b.t);
    }
    this.goalMetasDirty = true;
  }

  private refreshGoalClipFrames(goalId: number): void {
    const clip = this.goalClips.find((c) => c.meta.id === goalId);
    if (!clip || this.rollingFrames.length === 0) return;

    const minT = clip.goalRecordTime - GOAL_PRE_ROLL_SEC;
    const maxT = clip.goalRecordTime + GOAL_POST_ROLL_SEC;
    const slice: ReplayFrame[] = [];
    for (let i = 0; i < this.rollingFrames.length; i++) {
      const f = this.rollingFrames[i];
      if (f.t >= minT && f.t <= maxT) {
        slice.push(cloneFrame(f));
      }
    }
    if (slice.length === 0) {
      slice.push(cloneFrame(this.rollingFrames[this.rollingFrames.length - 1]));
    }
    clip.frames = slice;
    const startT = slice[0].t;
    const endT = slice[slice.length - 1].t;
    clip.meta.durationSec = Math.max(0.1, endT - startT);
    clip.meta.goalTimeOffset = THREE.MathUtils.clamp(
      clip.goalRecordTime - startT,
      0,
      clip.meta.durationSec
    );

    // Snapshot all VFX/spell events in [startT - VFX_PREWARM_SEC, endT]
    const evMinT = startT - VFX_PREWARM_SEC;
    const evSlice: TimestampedVfxEvent[] = [];
    for (let i = 0; i < this.rollingEvents.length; i++) {
      const item = this.rollingEvents[i];
      if (item.t >= evMinT && item.t <= endT) {
        evSlice.push(item);
      }
    }
    clip.events = evSlice;
  }

  public startLast30Replay(initialCam?: ReplayCameraMode): boolean {
    if (this.rollingFrames.length < 2) return false;
    this.playbackFrames = this.rollingFrames.map(cloneFrame);
    const startT = this.playbackFrames[0].t;
    const endT = this.playbackFrames[this.playbackFrames.length - 1].t;
    this.playbackEvents = this.rollingEvents.filter(
      (e) => e.t >= startT - VFX_PREWARM_SEC && e.t <= endT
    );
    const dur = this.getPlaybackDuration();
    this.activeClipKey = 'last30';
    this.activeClipTitle = `LAST ${Math.min(30, Math.max(1, Math.round(dur)))} SECONDS`;
    this.activeClipSubtitle = 'Rolling Match Replay · Scrub or switch angles anytime';
    this.activeClipAccent = '#6ef7c8';
    this.activeGoalMarkerSec = null;
    const lastF = this.playbackFrames[this.playbackFrames.length - 1];
    this.activeFocusNet = lastF.puckX >= 0 ? 'east' : 'west';
    this.playheadSec = 0;
    this.trimStartSec = 0;
    this.trimEndSec = dur;
    this.playing = true;
    this.speed = 1;
    if (initialCam) this.cameraMode = initialCam;
    this.active = true;
    this.needsTrailReset = true;
    this.needsVfxRebuild = true;
    return true;
  }

  public startGoalReplay(goalId: number, initialCam: ReplayCameraMode = 'puck_cam'): boolean {
    if (this.pendingGoalClipId === goalId) {
      this.refreshGoalClipFrames(goalId);
    }
    const clip = this.goalClips.find((c) => c.meta.id === goalId);
    if (!clip || clip.frames.length < 2) return false;

    this.playbackFrames = clip.frames;
    this.playbackEvents = clip.events;
    this.activeClipKey = `goal:${clip.meta.id}`;
    this.activeClipTitle = `GOAL #${clip.meta.id} · ${clip.meta.teamShort}`;
    this.activeClipSubtitle = `#${clip.meta.scorerNum} ${clip.meta.scorerName} · ${clip.meta.homeScore} – ${clip.meta.awayScore}`;
    this.activeClipAccent = clip.meta.teamColor;
    this.activeGoalMarkerSec = clip.meta.goalTimeOffset;
    this.activeFocusNet = clip.meta.netSide;
    this.playheadSec = 0;
    this.trimStartSec = 0;
    this.trimEndSec = this.getPlaybackDuration();
    this.playing = true;
    this.speed = 0.5; // Dramatic broadcast slow-mo default for goal replays!
    this.cameraMode = initialCam;
    this.active = true;
    this.needsTrailReset = true;
    this.needsVfxRebuild = true;
    return true;
  }

  /** Plays part of the clip once and then holds the last frame. */
  public playOnce(fromSec: number, toSec: number): void {
    const dur = this.getPlaybackDuration();
    this.trimStartSec = THREE.MathUtils.clamp(fromSec, 0, dur);
    this.trimEndSec = THREE.MathUtils.clamp(toSec, this.trimStartSec, dur);
    this.loop = false;
    this.seekTo(this.trimStartSec);
  }

  /** Back to the whole clip on repeat. */
  public playLooped(): void {
    this.loop = true;
    this.resetTrim();
  }

  public stopReplay(): void {
    this.loop = true;
    this.active = false;
    this.playbackFrames = [];
    this.playbackEvents = [];
    this.playbackEventCursor = 0;
    this.needsTrailReset = true;
    this.needsVfxRebuild = true;
  }

  public togglePlayPause(): void {
    this.playing = !this.playing;
  }

  public setPlaying(playing: boolean): void {
    this.playing = playing;
  }

  public setSpeed(speed: ReplaySpeed): void {
    this.speed = speed;
  }

  public setCameraMode(mode: ReplayCameraMode): void {
    this.cameraMode = mode;
  }

  public cycleCameraMode(): ReplayCameraMode {
    const order: ReplayCameraMode[] = [
      'broadcast',
      'puck_cam',
      'goal_cam',
      'overhead',
      'corner_cam',
      'free_orbit',
    ];
    const idx = order.indexOf(this.cameraMode);
    this.cameraMode = order[(idx + 1) % order.length];
    return this.cameraMode;
  }

  public getCameraMode(): ReplayCameraMode {
    return this.cameraMode;
  }

  public seekTo(sec: number): void {
    const dur = this.getPlaybackDuration();
    this.playheadSec = THREE.MathUtils.clamp(sec, 0, dur);
    this.needsTrailReset = true;
    this.needsVfxRebuild = true;
  }

  public skipBy(deltaSec: number): void {
    const next = THREE.MathUtils.clamp(
      this.playheadSec + deltaSec,
      this.trimStartSec,
      this.trimEndSec
    );
    this.seekTo(next);
  }

  public setTrimStart(sec: number): void {
    const dur = this.getPlaybackDuration();
    const minSpan = Math.min(0.4, dur);
    this.trimStartSec = THREE.MathUtils.clamp(sec, 0, Math.max(0, this.trimEndSec - minSpan));
    if (this.playheadSec < this.trimStartSec) {
      this.seekTo(this.trimStartSec);
    }
  }

  public setTrimEnd(sec: number): void {
    const dur = this.getPlaybackDuration();
    const minSpan = Math.min(0.4, dur);
    this.trimEndSec = THREE.MathUtils.clamp(sec, Math.min(dur, this.trimStartSec + minSpan), dur);
    if (this.playheadSec > this.trimEndSec) {
      this.seekTo(this.trimEndSec);
    }
  }

  public resetTrim(): void {
    this.trimStartSec = 0;
    this.trimEndSec = this.getPlaybackDuration();
  }

  public getTrimState(): {
    startSec: number;
    endSec: number;
    speed: ReplaySpeed;
    clipTitle: string;
    wasPlaying: boolean;
    playheadSec: number;
  } {
    return {
      startSec: this.trimStartSec,
      endSec: this.trimEndSec,
      speed: this.speed,
      clipTitle: this.activeClipTitle,
      wasPlaying: this.playing,
      playheadSec: this.playheadSec,
    };
  }

  public getPlaybackDuration(): number {
    if (this.playbackFrames.length < 2) return 0;
    const startT = this.playbackFrames[0].t;
    const endT = this.playbackFrames[this.playbackFrames.length - 1].t;
    return Math.max(0.05, endT - startT);
  }

  /**
   * Rebuilds the replay VFX scene cleanly up to `targetT` when starting, looping, or scrubbing,
   * so already-active ice patches, gift drops, reindeer, sleigh flybys, and spells are visible immediately!
   */
  private rebuildVfxToTime(
    targetT: number,
    replayHazards: HazardsAndVFX,
    coachCtx: ActiveCoachVfxContext,
    onGoalLight?: (netSide: 'west' | 'east', duration: number) => void
  ): void {
    replayHazards.clearAll(false);
    const events = this.playbackEvents;
    const minRelevantT = targetT - VFX_PREWARM_SEC;

    let idx = 0;
    while (idx < events.length && events[idx].t < minRelevantT) {
      idx++;
    }

    let simT = idx < events.length ? Math.min(events[idx].t, targetT) : targetT;
    const maxStep = 0.06;

    while (idx < events.length && events[idx].t <= targetT) {
      const nextT = events[idx].t;
      while (simT < nextT) {
        const dt = Math.min(maxStep, nextT - simT);
        simT += dt;
        replayHazards.update(dt, simT, [], NOOP_GIFT, NOOP_REINDEER);
      }
      const ev = events[idx].ev;
      if (ev.kind === 'goal_light') {
        const rem = ev.duration - (targetT - events[idx].t);
        if (rem > 0.1 && onGoalLight) onGoalLight(ev.netSide, rem);
      } else {
        // Skip ephemeral tiny sparks from >1.2s ago during fast-forward pre-warm to keep scrubbing snappy
        const age = targetT - events[idx].t;
        if (ev.kind !== 'sparks' || age < 1.1) {
          replayHazards.applyReplayEvent(ev);
        }
      }
      idx++;
    }

    // Advance remaining delta to exact targetT
    while (simT < targetT) {
      const dt = Math.min(maxStep, targetT - simT);
      simT += dt;
      replayHazards.update(dt, simT, [], NOOP_GIFT, NOOP_REINDEER, simT >= targetT - 0.001 ? coachCtx : undefined);
    }
    // Apply ambient coach context at the exact frame (wind streaks, aurora curtains, ref charm halo)
    replayHazards.update(0.001, targetT, [], NOOP_GIFT, NOOP_REINDEER, coachCtx);

    this.playbackEventCursor = idx;
    this.needsVfxRebuild = false;
  }

  public updatePlayback(
    delta: number,
    skaters: readonly Skater[],
    goalies: readonly Goalie[],
    referee: Referee,
    puck: Puck,
    coachManager: CoachManager,
    replayHazards: HazardsAndVFX,
    stickObstacles: readonly StickObstacle[],
    onGoalLight?: (netSide: 'west' | 'east', duration: number) => void,
    exportStep = false
  ): ReplayCameraSample | null {
    if (!this.active || this.playbackFrames.length < 2) return null;

    const dur = this.getPlaybackDuration();
    const rangeStart = THREE.MathUtils.clamp(this.trimStartSec, 0, dur);
    const rangeEnd = THREE.MathUtils.clamp(this.trimEndSec, rangeStart, dur);

    if (exportStep) {
      this.playheadSec = THREE.MathUtils.clamp(
        this.playheadSec + delta * this.speed,
        rangeStart,
        rangeEnd
      );
    } else if (this.playing) {
      this.playheadSec += delta * this.speed;
      if (!this.loop) {
        this.playheadSec = THREE.MathUtils.clamp(this.playheadSec, rangeStart, rangeEnd);
      } else if (this.playheadSec < rangeStart || this.playheadSec >= rangeEnd) {
        this.playheadSec = rangeStart;
        this.needsTrailReset = true;
        this.needsVfxRebuild = true;
      }
    }

    const startT = this.playbackFrames[0].t;
    const targetT = startT + this.playheadSec;

    // Binary search for bracketing frames [lo, hi]
    let lo = 0;
    let hi = this.playbackFrames.length - 1;
    while (lo + 1 < hi) {
      const mid = (lo + hi) >> 1;
      if (this.playbackFrames[mid].t <= targetT) lo = mid;
      else hi = mid;
    }

    const fA = this.playbackFrames[lo];
    const fB = this.playbackFrames[hi];
    const span = Math.max(1e-5, fB.t - fA.t);
    const alpha = THREE.MathUtils.clamp((targetT - fA.t) / span, 0, 1);
    const useFrame = alpha < 0.5 ? fA : fB;

    const animDelta = exportStep || this.playing ? delta * this.speed : 0;

    // Interpolate skaters + per-skater 3D skill VFX
    const puckXPre = THREE.MathUtils.lerp(fA.puckX, fB.puckX, alpha);
    const puckYPre = THREE.MathUtils.lerp(fA.puckY, fB.puckY, alpha);
    const puckZPre = THREE.MathUtils.lerp(fA.puckZ, fB.puckZ, alpha);
    const puckVxPre = THREE.MathUtils.lerp(fA.puckVx, fB.puckVx, alpha);
    const puckVzPre = THREE.MathUtils.lerp(fA.puckVz, fB.puckVz, alpha);
    const skCount = Math.min(skaters.length, fA.skaters.length, fB.skaters.length);
    for (let i = 0; i < skCount; i++) {
      const a = fA.skaters[i];
      const b = fB.skaters[i];
      const use = alpha < 0.5 ? a : b;
      const sx = THREE.MathUtils.lerp(a.x, b.x, alpha);
      const sy = THREE.MathUtils.lerp(a.y, b.y, alpha);
      const sz = THREE.MathUtils.lerp(a.z, b.z, alpha);
      if (use.anim === 'shoot' && skaters[i].rig.getAnimState() !== 'shoot') {
        const dxP = puckXPre - sx;
        const dzP = puckZPre - sz;
        if (dxP * dxP + dzP * dzP < 7.8) {
          this.tmpReplayShotPos.set(puckXPre, puckYPre, puckZPre);
          skaters[i].rig.setShotContact(
            this.tmpReplayShotPos,
            Math.hypot(puckVxPre, puckVzPre) > 1.0 ? puckVxPre : Math.sin(lerpAngle(a.yaw, b.yaw, alpha)),
            Math.hypot(puckVxPre, puckVzPre) > 1.0 ? puckVzPre : Math.cos(lerpAngle(a.yaw, b.yaw, alpha)),
            b.motion.action === 'none' ? 'wrist' : b.motion.action
          );
        }
      }
      skaters[i].applyReplayPose(
        sx,
        sy,
        sz,
        lerpAngle(a.yaw, b.yaw, alpha),
        THREE.MathUtils.lerp(a.modelY, b.modelY, alpha),
        lerpAngle(a.modelRotX, b.modelRotX, alpha),
        use.anim,
        THREE.MathUtils.lerp(a.windup, b.windup, alpha),
        THREE.MathUtils.lerp(a.auraOpacity, b.auraOpacity, alpha),
        use.auraColor,
        use.vfxFlags,
        use.orbColor,
        use.hasPuck,
        animDelta,
        stickObstacles,
        {
          a: a.motion,
          b: b.motion,
          alpha,
          rotY: lerpAngle(a.modelRotY, b.modelRotY, alpha),
          rotZ: lerpAngle(a.modelRotZ, b.modelRotZ, alpha),
        }
      );
    }

    // Interpolate goalies + crease barriers / aurora mirror clone
    const gCount = Math.min(goalies.length, fA.goalies.length, fB.goalies.length);
    for (let i = 0; i < gCount; i++) {
      const a = fA.goalies[i];
      const b = fB.goalies[i];
      const use = alpha < 0.5 ? a : b;
      const aMiss = a.missPhase ?? -1;
      const bMiss = b.missPhase ?? -1;
      const missPhase =
        aMiss >= 0 && bMiss >= 0 && bMiss >= aMiss
          ? THREE.MathUtils.lerp(aMiss, bMiss, alpha)
          : use.missPhase ?? -1;
      goalies[i].applyReplayPose(
        THREE.MathUtils.lerp(a.x, b.x, alpha),
        THREE.MathUtils.lerp(a.y, b.y, alpha),
        THREE.MathUtils.lerp(a.z, b.z, alpha),
        lerpAngle(a.yaw, b.yaw, alpha),
        THREE.MathUtils.lerp(a.modelY, b.modelY, alpha),
        use.anim,
        THREE.MathUtils.lerp(a.auraOpacity, b.auraOpacity, alpha),
        use.barrierVisible,
        THREE.MathUtils.lerp(a.barrierScaleY, b.barrierScaleY, alpha),
        use.mirrorVisible,
        use.stunVisible,
        animDelta,
        stickObstacles,
        missPhase,
        use.missSideSign ?? 1,
        use.missHigh ?? false,
        use.missGlove ?? true,
        use.reach,
        { a: a.motion, b: b.motion, alpha }
      );
    }

    // Interpolate referee
    const refX = THREE.MathUtils.lerp(fA.refX, fB.refX, alpha);
    const refY = THREE.MathUtils.lerp(fA.refY, fB.refY, alpha);
    const refZ = THREE.MathUtils.lerp(fA.refZ, fB.refZ, alpha);
    referee.applyReplayPose(
      refX,
      refY,
      refZ,
      lerpAngle(fA.refYaw, fB.refYaw, alpha),
      useFrame.refAnim,
      animDelta
    );

    // Sync bench coach animations & sky/snow spell boosts
    coachManager.applyReplayState(
      useFrame.homeCoachCast,
      useFrame.awayCoachCast,
      THREE.MathUtils.lerp(fA.auroraBoost, fB.auroraBoost, alpha),
      THREE.MathUtils.lerp(fA.snowBoost, fB.snowBoost, alpha),
      animDelta
    );

    // Sync rink-wide spells, hazards, fireworks, sleigh, reindeer, ice patches & particles!
    this.tmpCoachCtx.windForceX = useFrame.windForceX;
    this.tmpCoachCtx.auroraActive = useFrame.auroraActive;
    this.tmpCoachCtx.drumbeatSide = useFrame.drumbeatSide;
    this.tmpCoachCtx.refCharmActive = useFrame.refCharmActive;
    this.tmpCoachCtx.refX = refX;
    this.tmpCoachCtx.refZ = refZ;

    if (this.needsVfxRebuild) {
      this.rebuildVfxToTime(targetT, replayHazards, this.tmpCoachCtx, onGoalLight);
    } else {
      while (
        this.playbackEventCursor < this.playbackEvents.length &&
        this.playbackEvents[this.playbackEventCursor].t <= targetT
      ) {
        const ev = this.playbackEvents[this.playbackEventCursor].ev;
        if (ev.kind === 'goal_light') {
          if (onGoalLight) onGoalLight(ev.netSide, ev.duration);
        } else {
          replayHazards.applyReplayEvent(ev);
        }
        this.playbackEventCursor++;
      }
      if (animDelta > 0) {
        let rem = Math.min(0.25, animDelta);
        while (rem > 1e-4) {
          const step = Math.min(0.06, rem);
          replayHazards.update(step, targetT - rem + step, [], NOOP_GIFT, NOOP_REINDEER, this.tmpCoachCtx);
          rem -= step;
        }
      }
    }

    // Interpolate puck
    const puckX = THREE.MathUtils.lerp(fA.puckX, fB.puckX, alpha);
    const puckY = THREE.MathUtils.lerp(fA.puckY, fB.puckY, alpha);
    const puckZ = THREE.MathUtils.lerp(fA.puckZ, fB.puckZ, alpha);
    const puckVx = THREE.MathUtils.lerp(fA.puckVx, fB.puckVx, alpha);
    const puckVy = THREE.MathUtils.lerp(fA.puckVy, fB.puckVy, alpha);
    const puckVz = THREE.MathUtils.lerp(fA.puckVz, fB.puckVz, alpha);

    puck.applyReplayPose(
      puckX,
      puckY,
      puckZ,
      puckVx,
      puckVy,
      puckVz,
      useFrame.puckMagic,
      useFrame.puckHasOwner,
      this.needsTrailReset
    );

    // Visually lock the puck-carrier's stick blade onto the interpolated replay puck
    for (let i = 0; i < skCount; i++) {
      const use = alpha < 0.5 ? fA.skaters[i] : fB.skaters[i];
      if (
        use.hasPuck &&
        use.windup <= 0.04 &&
        (use.vfxFlags & SKATER_VFX_FLAG.BOULDER) === 0 &&
        use.anim !== 'shoot' &&
        use.anim !== 'knockdown' &&
        use.anim !== 'stun' &&
        use.anim !== 'sweep' &&
        use.anim !== 'poke'
      ) {
        // The replayed puck only moves the model; `puck.pos` still holds the live match
        skaters[i].rig.alignStickToPuck(this.tmpPuck.set(puckX, puckY, puckZ));
        break;
      }
    }
    this.needsTrailReset = false;

    this.lastPeriod = useFrame.period;
    this.lastClockSec = useFrame.clockSec;
    this.lastHomeScore = useFrame.homeScore;
    this.lastAwayScore = useFrame.awayScore;

    // For rolling 30s replay, aim Goal Cam at whichever net the puck is currently nearest
    const focusNet: 'west' | 'east' =
      this.activeClipKey === 'last30' ? (puckX >= 0 ? 'east' : 'west') : this.activeFocusNet;

    this.tmpCameraSample.puckX = puckX;
    this.tmpCameraSample.puckY = puckY;
    this.tmpCameraSample.puckZ = puckZ;
    this.tmpCameraSample.puckVx = puckVx;
    this.tmpCameraSample.puckVz = puckVz;
    this.tmpCameraSample.focusNetSide = focusNet;
    return this.tmpCameraSample;
  }

  public getHUDSnapshot(): ReplayHUDSnapshot {
    return {
      active: this.active,
      available: this.hasFrames(),
      rollingDurationSec: this.getRollingDurationSec(),
      clipKey: this.activeClipKey,
      clipTitle: this.activeClipTitle,
      clipSubtitle: this.activeClipSubtitle,
      clipAccent: this.activeClipAccent,
      playheadSec: this.playheadSec,
      durationSec: this.getPlaybackDuration(),
      trimStartSec: this.trimStartSec,
      trimEndSec: this.trimEndSec,
      goalMarkerSec: this.activeGoalMarkerSec,
      playing: this.playing,
      speed: this.speed,
      cameraMode: this.cameraMode,
      recordedPeriod: this.lastPeriod,
      recordedClockSec: this.lastClockSec,
      recordedHomeScore: this.lastHomeScore,
      recordedAwayScore: this.lastAwayScore,
      goals: this.getGoalMetas(),
    };
  }

  private captureFrame(
    t: number,
    period: number,
    clockSec: number,
    homeScore: number,
    awayScore: number,
    skaters: readonly Skater[],
    goalies: readonly Goalie[],
    referee: Referee,
    puck: Puck,
    coachManager: CoachManager,
    coachCtx: ActiveCoachVfxContext
  ): ReplayFrame {
    const skaterSamples: ReplaySkaterSample[] = new Array(skaters.length);
    for (let i = 0; i < skaters.length; i++) {
      const s = skaters[i];
      const auraMat = s.rig.auraMesh.material as THREE.MeshBasicMaterial;
      const vfxState = s.getReplayVfxState();
      skaterSamples[i] = {
        x: s.pos.x,
        y: s.pos.y,
        z: s.pos.z,
        yaw: s.yaw,
        modelY: s.rig.modelRoot.position.y,
        modelRotX: s.rig.modelRoot.rotation.x,
        anim: s.rig.getAnimState(),
        windup: s.windupCharge,
        auraOpacity: auraMat.opacity,
        auraColor: vfxState.auraColor,
        vfxFlags: vfxState.vfxFlags,
        orbColor: vfxState.orbColor,
        hasPuck: puck.owner?.id === s.id,
        modelRotY: s.rig.modelRoot.rotation.y,
        modelRotZ: s.rig.modelRoot.rotation.z,
        motion: captureBody(s.rig.body),
      };
    }

    const goalieSamples: ReplayGoalieSample[] = new Array(goalies.length);
    for (let i = 0; i < goalies.length; i++) {
      const g = goalies[i];
      const auraMat = g.rig.auraMesh.material as THREE.MeshBasicMaterial;
      const extras = g.getReplayExtras();
      const rawAnim = g.rig.getAnimState();
      const gAnim: 'goalie_idle' | 'goalie_save' | 'stun' =
        rawAnim === 'goalie_save' || rawAnim === 'stun' ? rawAnim : 'goalie_idle';
      goalieSamples[i] = {
        x: g.pos.x,
        y: g.pos.y,
        z: g.pos.z,
        yaw: g.yaw,
        modelY: g.rig.modelRoot.position.y,
        anim: gAnim,
        auraOpacity: auraMat.opacity,
        barrierVisible: extras.barrierVisible,
        barrierScaleY: extras.barrierScaleY,
        mirrorVisible: extras.mirrorVisible,
        stunVisible: extras.stunVisible,
        missPhase: extras.missPhase,
        missSideSign: extras.missSideSign,
        missHigh: extras.missHigh,
        missGlove: extras.missGlove,
        reach: extras.reach,
        motion: captureBody(g.rig.body),
      };
    }

    const coachState = coachManager.getReplayState();

    return {
      t,
      period,
      clockSec,
      homeScore,
      awayScore,
      puckX: puck.pos.x,
      puckY: puck.pos.y,
      puckZ: puck.pos.z,
      puckVx: puck.vel.x,
      puckVy: puck.vel.y,
      puckVz: puck.vel.z,
      puckMagic: puck.getMagicMode(),
      puckHasOwner: puck.owner !== null,
      skaters: skaterSamples,
      goalies: goalieSamples,
      refX: referee.pos.x,
      refY: referee.pos.y,
      refZ: referee.pos.z,
      refYaw: referee.yaw,
      refAnim: referee.rig.getAnimState(),
      homeCoachCast: coachState.homeCast,
      awayCoachCast: coachState.awayCast,
      auroraBoost: coachState.auroraBoost,
      snowBoost: coachState.snowBoost,
      windForceX: coachCtx.windForceX,
      auroraActive: coachCtx.auroraActive,
      drumbeatSide: coachCtx.drumbeatSide,
      refCharmActive: coachCtx.refCharmActive,
    };
  }
}
