import * as THREE from 'three';
import type { RigAnimState } from '../visuals/CharacterBuilder';
import type { Goalie } from './Goalie';
import type { Puck } from './Puck';
import type { Referee } from './Referee';
import type { Skater } from './Skater';
import type { StickObstacle } from './Physics';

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
  hasPuck: boolean;
}

export interface ReplayGoalieSample {
  x: number;
  y: number;
  z: number;
  yaw: number;
  modelY: number;
  anim: 'goalie_idle' | 'goalie_save' | 'stun';
  auraOpacity: number;
  barrierVisible: boolean;
  mirrorVisible: boolean;
  stunVisible: boolean;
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
const GOAL_PRE_ROLL_SEC = 8.0;
const GOAL_POST_ROLL_SEC = 2.2;
const MAX_STORED_GOALS = 20;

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
  private recordTime = 0;
  private sampleAccum = 0;

  private goalClips: StoredGoalClip[] = [];
  private nextGoalId = 1;
  private pendingGoalClipId: number | null = null;
  private pendingGoalCaptureUntil = 0;

  // Active playback state
  public active = false;
  private playbackFrames: ReplayFrame[] = [];
  private activeClipKey = 'last30';
  private activeClipTitle = 'LAST 30 SECONDS';
  private activeClipSubtitle = 'Live Match Highlight';
  private activeClipAccent = '#6ef7c8';
  private activeGoalMarkerSec: number | null = null;
  private activeFocusNet: 'west' | 'east' = 'east';

  private playheadSec = 0;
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

  public clearMatchHistory(): void {
    this.rollingFrames = [];
    this.goalClips = [];
    this.recordTime = 0;
    this.sampleAccum = 0;
    this.nextGoalId = 1;
    this.pendingGoalClipId = null;
    this.pendingGoalCaptureUntil = 0;
    this.active = false;
    this.playbackFrames = [];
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
    return this.goalClips.map((c) => c.meta);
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
    puck: Puck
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
      puck
    );

    this.rollingFrames.push(frame);
    const cutoff = this.recordTime - MAX_ROLLING_SEC;
    while (this.rollingFrames.length > 2 && this.rollingFrames[0].t < cutoff) {
      this.rollingFrames.shift();
    }

    // Keep extending a freshly scored goal clip through its brief celebration window
    if (this.pendingGoalClipId !== null) {
      this.refreshGoalClipFrames(this.pendingGoalClipId);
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
    const pNames = ['1ST', '2ND', '3RD', 'OT'];
    const pStr = pNames[Math.min(info.period - 1, 3)] ?? 'OT';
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
    };

    this.goalClips.push(clip);
    if (this.goalClips.length > MAX_STORED_GOALS) {
      this.goalClips.shift();
    }

    this.pendingGoalClipId = id;
    this.pendingGoalCaptureUntil = this.recordTime + GOAL_POST_ROLL_SEC;
    this.refreshGoalClipFrames(id);
    return id;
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
  }

  public startLast30Replay(initialCam?: ReplayCameraMode): boolean {
    if (this.rollingFrames.length < 2) return false;
    this.playbackFrames = this.rollingFrames.map(cloneFrame);
    const dur = this.getPlaybackDuration();
    this.activeClipKey = 'last30';
    this.activeClipTitle = `LAST ${Math.min(30, Math.max(1, Math.round(dur)))} SECONDS`;
    this.activeClipSubtitle = 'Rolling Match Replay · Scrub or switch angles anytime';
    this.activeClipAccent = '#6ef7c8';
    this.activeGoalMarkerSec = null;
    const lastF = this.playbackFrames[this.playbackFrames.length - 1];
    this.activeFocusNet = lastF.puckX >= 0 ? 'east' : 'west';
    this.playheadSec = 0;
    this.playing = true;
    this.speed = 1;
    if (initialCam) this.cameraMode = initialCam;
    this.active = true;
    this.needsTrailReset = true;
    return true;
  }

  public startGoalReplay(goalId: number, initialCam: ReplayCameraMode = 'puck_cam'): boolean {
    if (this.pendingGoalClipId === goalId) {
      this.refreshGoalClipFrames(goalId);
    }
    const clip = this.goalClips.find((c) => c.meta.id === goalId);
    if (!clip || clip.frames.length < 2) return false;

    this.playbackFrames = clip.frames;
    this.activeClipKey = `goal:${clip.meta.id}`;
    this.activeClipTitle = `GOAL #${clip.meta.id} · ${clip.meta.teamShort}`;
    this.activeClipSubtitle = `#${clip.meta.scorerNum} ${clip.meta.scorerName} · ${clip.meta.homeScore} – ${clip.meta.awayScore}`;
    this.activeClipAccent = clip.meta.teamColor;
    this.activeGoalMarkerSec = clip.meta.goalTimeOffset;
    this.activeFocusNet = clip.meta.netSide;
    this.playheadSec = 0;
    this.playing = true;
    this.speed = 0.5; // Dramatic broadcast slow-mo default for goal replays!
    this.cameraMode = initialCam;
    this.active = true;
    this.needsTrailReset = true;
    return true;
  }

  public stopReplay(): void {
    this.active = false;
    this.playbackFrames = [];
    this.needsTrailReset = true;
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
  }

  public skipBy(deltaSec: number): void {
    this.seekTo(this.playheadSec + deltaSec);
  }

  public getPlaybackDuration(): number {
    if (this.playbackFrames.length < 2) return 0;
    const startT = this.playbackFrames[0].t;
    const endT = this.playbackFrames[this.playbackFrames.length - 1].t;
    return Math.max(0.05, endT - startT);
  }

  public updatePlayback(
    delta: number,
    skaters: readonly Skater[],
    goalies: readonly Goalie[],
    referee: Referee,
    puck: Puck,
    stickObstacles: readonly StickObstacle[]
  ): ReplayCameraSample | null {
    if (!this.active || this.playbackFrames.length < 2) return null;

    const dur = this.getPlaybackDuration();
    if (this.playing) {
      this.playheadSec += delta * this.speed;
      if (this.playheadSec >= dur) {
        this.playheadSec = 0;
        this.needsTrailReset = true;
      }
    }

    const startT = this.playbackFrames[0].t;
    const targetT = startT + this.playheadSec;

    // Binary search for bracketing frames [idxA, idxB]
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

    const animDelta = this.playing ? delta * this.speed : 0;

    // Interpolate skaters
    const skCount = Math.min(skaters.length, fA.skaters.length, fB.skaters.length);
    for (let i = 0; i < skCount; i++) {
      const a = fA.skaters[i];
      const b = fB.skaters[i];
      const use = alpha < 0.5 ? a : b;
      skaters[i].applyReplayPose(
        THREE.MathUtils.lerp(a.x, b.x, alpha),
        THREE.MathUtils.lerp(a.y, b.y, alpha),
        THREE.MathUtils.lerp(a.z, b.z, alpha),
        lerpAngle(a.yaw, b.yaw, alpha),
        THREE.MathUtils.lerp(a.modelY, b.modelY, alpha),
        lerpAngle(a.modelRotX, b.modelRotX, alpha),
        use.anim,
        THREE.MathUtils.lerp(a.windup, b.windup, alpha),
        THREE.MathUtils.lerp(a.auraOpacity, b.auraOpacity, alpha),
        use.hasPuck,
        animDelta,
        stickObstacles
      );
    }

    // Interpolate goalies
    const gCount = Math.min(goalies.length, fA.goalies.length, fB.goalies.length);
    for (let i = 0; i < gCount; i++) {
      const a = fA.goalies[i];
      const b = fB.goalies[i];
      const use = alpha < 0.5 ? a : b;
      goalies[i].applyReplayPose(
        THREE.MathUtils.lerp(a.x, b.x, alpha),
        THREE.MathUtils.lerp(a.y, b.y, alpha),
        THREE.MathUtils.lerp(a.z, b.z, alpha),
        lerpAngle(a.yaw, b.yaw, alpha),
        THREE.MathUtils.lerp(a.modelY, b.modelY, alpha),
        use.anim,
        THREE.MathUtils.lerp(a.auraOpacity, b.auraOpacity, alpha),
        use.barrierVisible,
        use.mirrorVisible,
        use.stunVisible,
        animDelta,
        stickObstacles
      );
    }

    // Interpolate referee
    referee.applyReplayPose(
      THREE.MathUtils.lerp(fA.refX, fB.refX, alpha),
      THREE.MathUtils.lerp(fA.refY, fB.refY, alpha),
      THREE.MathUtils.lerp(fA.refZ, fB.refZ, alpha),
      lerpAngle(fA.refYaw, fB.refYaw, alpha),
      alpha < 0.5 ? fA.refAnim : fB.refAnim,
      animDelta
    );

    // Interpolate puck
    const puckX = THREE.MathUtils.lerp(fA.puckX, fB.puckX, alpha);
    const puckY = THREE.MathUtils.lerp(fA.puckY, fB.puckY, alpha);
    const puckZ = THREE.MathUtils.lerp(fA.puckZ, fB.puckZ, alpha);
    const puckVx = THREE.MathUtils.lerp(fA.puckVx, fB.puckVx, alpha);
    const puckVy = THREE.MathUtils.lerp(fA.puckVy, fB.puckVy, alpha);
    const puckVz = THREE.MathUtils.lerp(fA.puckVz, fB.puckVz, alpha);
    const useFrame = alpha < 0.5 ? fA : fB;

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
    puck: Puck
  ): ReplayFrame {
    const skaterSamples: ReplaySkaterSample[] = new Array(skaters.length);
    for (let i = 0; i < skaters.length; i++) {
      const s = skaters[i];
      const auraMat = s.rig.auraMesh.material as THREE.MeshBasicMaterial;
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
        hasPuck: puck.owner?.id === s.id,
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
        mirrorVisible: extras.mirrorVisible,
        stunVisible: extras.stunVisible,
      };
    }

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
    };
  }
}
