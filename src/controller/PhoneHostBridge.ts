import { joinRoom, type MessageAction, type Room } from 'trystero';
import type { MatchHUDSnapshot } from '../game/GameController';
import {
  CONTROLLER_APP_ID,
  type ControllerHapticPacket,
  type ControllerInputPacket,
  type ControllerRolePacket,
  type ControllerSide,
  type ControllerTelemetryPacket,
  type RemoteInputState,
  createNeutralRemoteInput,
  decodeInputPacket,
  generateRoomCode,
  normalizeRoomCode,
} from './protocol';

export type HostBridgeStatusKind = 'idle' | 'connecting' | 'waiting' | 'connected' | 'error';

export interface HostBridgeStatus {
  kind: HostBridgeStatusKind;
  roomCode: string;
  connectedPeers: number;
  homePeerId: string | null;
  awayPeerId: string | null;
  errorMessage: string | null;
}

export class PhoneHostBridge {
  private room: Room | null = null;
  private roomCode: string = generateRoomCode(5);
  private statusKind: HostBridgeStatusKind = 'idle';
  private errorMessage: string | null = null;

  private readonly peers = new Set<string>();
  private readonly peerSide = new Map<string, ControllerSide>();
  private readonly lastSeqByPeer = new Map<string, number>();
  private readonly staleTimers = new Map<string, ReturnType<typeof setTimeout>>();

  private telemetryAction: MessageAction<ControllerTelemetryPacket> | null = null;
  private hapticAction: MessageAction<ControllerHapticPacket> | null = null;
  private roleAction: MessageAction<ControllerRolePacket> | null = null;

  private lastTelemetrySentMs = 0;
  private lastHomeScore = -1;
  private lastAwayScore = -1;
  private lastSnapshot: MatchHUDSnapshot | null = null;

  private readonly onSideInputUpdate: (side: ControllerSide, state: RemoteInputState | null) => void;
  private readonly statusListeners = new Set<(status: HostBridgeStatus) => void>();

  constructor(onSideInputUpdate: (side: ControllerSide, state: RemoteInputState | null) => void) {
    this.onSideInputUpdate = onSideInputUpdate;
  }

  public getPeerForSide(side: ControllerSide): string | null {
    for (const [peerId, assigned] of this.peerSide.entries()) {
      if (assigned === side) return peerId;
    }
    return null;
  }

  public getStatus(): HostBridgeStatus {
    return {
      kind: this.statusKind,
      roomCode: this.roomCode,
      connectedPeers: this.peers.size,
      homePeerId: this.getPeerForSide('home'),
      awayPeerId: this.getPeerForSide('away'),
      errorMessage: this.errorMessage,
    };
  }

  public onStatusChange(listener: (status: HostBridgeStatus) => void): () => void {
    this.statusListeners.add(listener);
    listener(this.getStatus());
    return () => {
      this.statusListeners.delete(listener);
    };
  }

  private emitStatus(): void {
    const snap = this.getStatus();
    this.statusListeners.forEach((fn) => fn(snap));
  }

  public start(customCode?: string): void {
    if (this.room && !customCode) return;

    if (!window.isSecureContext) {
      this.statusKind = 'error';
      this.errorMessage = 'WebRTC phone pairing requires HTTPS or localhost (Secure Context).';
      this.emitStatus();
      return;
    }

    if (this.room) {
      void this.stop(true);
    }

    if (customCode) {
      const normalized = normalizeRoomCode(customCode);
      if (normalized.length >= 3) {
        this.roomCode = normalized;
      }
    }

    this.errorMessage = null;
    this.statusKind = 'connecting';
    this.emitStatus();

    try {
      const room = joinRoom(
        {
          appId: CONTROLLER_APP_ID,
          identity: 'none',
          relayConfig: { warnOnRelayFailure: false },
        },
        this.roomCode
      );
      this.room = room;

      const inputAction = room.makeAction<ControllerInputPacket>('ctrlInput');
      this.telemetryAction = room.makeAction<ControllerTelemetryPacket>('ctrlHud');
      this.hapticAction = room.makeAction<ControllerHapticPacket>('ctrlHaptic');
      this.roleAction = room.makeAction<ControllerRolePacket>('ctrlRole');

      void room.ready
        .then(() => {
          if (this.room !== room) return;
          if (this.peers.size === 0 && this.statusKind === 'connecting') {
            this.statusKind = 'waiting';
            this.emitStatus();
          }
        })
        .catch((err) => {
          if (this.room !== room) return;
          this.statusKind = 'error';
          this.errorMessage = err instanceof Error ? err.message : 'Failed to connect to signaling relays.';
          this.emitStatus();
        });

      room.onPeerJoin(({ peerId }) => {
        if (this.room !== room) return;
        this.lastSeqByPeer.delete(peerId);

        // Assign first free slot: Home first, then Away. Reject 3rd+ peer as full.
        const homeTaken = this.getPeerForSide('home') !== null;
        const awayTaken = this.getPeerForSide('away') !== null;
        let assigned: ControllerSide;
        if (!homeTaken) {
          assigned = 'home';
        } else if (!awayTaken) {
          assigned = 'away';
        } else {
          this.notifyPeerRole(peerId, 'full');
          return;
        }

        this.peers.add(peerId);
        this.peerSide.set(peerId, assigned);
        this.onSideInputUpdate(assigned, createNeutralRemoteInput());
        this.statusKind = 'connected';
        this.errorMessage = null;
        this.emitStatus();

        this.notifyPeerRole(peerId, assigned);
        if (this.lastSnapshot) {
          this.pushTelemetryForPeer(this.lastSnapshot, peerId, assigned);
        }
      });

      room.onPeerLeave(({ peerId }) => {
        if (this.room !== room) return;
        const oldSide = this.peerSide.get(peerId);
        this.peers.delete(peerId);
        this.peerSide.delete(peerId);
        this.lastSeqByPeer.delete(peerId);
        this.clearStaleTimer(peerId);

        if (oldSide && this.getPeerForSide(oldSide) === null) {
          this.onSideInputUpdate(oldSide, null);
        }

        if (this.peers.size === 0) {
          this.statusKind = 'waiting';
        }
        this.emitStatus();
      });

      room.onError((err) => {
        if (this.room !== room) return;
        if (err.code === 'relay-failed' && this.peers.size === 0) {
          this.statusKind = 'error';
          this.errorMessage = 'Could not reach public signaling relays. Check internet connection.';
          this.emitStatus();
        }
      });

      // Allow a phone to request switching between Home and Away
      this.roleAction.onMessage((pkt, { peerId }) => {
        if (this.room !== room) return;
        if (pkt.side === 'home' || pkt.side === 'away') {
          this.assignPeerToSide(peerId, pkt.side);
        }
      });

      inputAction.onMessage((pkt, { peerId }) => {
        if (this.room !== room) return;
        const side = this.peerSide.get(peerId);
        if (!side) return;

        const seq = typeof pkt.s === 'number' && Number.isFinite(pkt.s) ? pkt.s : 0;
        const prevSeq = this.lastSeqByPeer.get(peerId);
        if (prevSeq !== undefined && seq <= prevSeq && prevSeq - seq < 200) {
          return;
        }
        this.lastSeqByPeer.set(peerId, seq);
        this.onSideInputUpdate(side, decodeInputPacket(pkt));
        this.bumpStaleTimer(peerId);
      });
    } catch (err) {
      this.statusKind = 'error';
      this.errorMessage = err instanceof Error ? err.message : 'Unable to start phone controller room.';
      this.emitStatus();
    }
  }

  /** Assigns a connected phone to Home or Away. If another phone occupies that slot, cleanly swaps them! */
  public assignPeerToSide(peerId: string, targetSide: ControllerSide): void {
    if (!this.peers.has(peerId)) return;
    const currentSide = this.peerSide.get(peerId);
    if (currentSide === targetSide) {
      this.notifyPeerRole(peerId, targetSide);
      return;
    }

    const otherPeerOnTarget = this.getPeerForSide(targetSide);
    this.peerSide.set(peerId, targetSide);
    this.onSideInputUpdate(targetSide, createNeutralRemoteInput());

    if (otherPeerOnTarget && otherPeerOnTarget !== peerId && currentSide) {
      // Swap the two phones!
      this.peerSide.set(otherPeerOnTarget, currentSide);
      this.onSideInputUpdate(currentSide, createNeutralRemoteInput());
      this.notifyPeerRole(otherPeerOnTarget, currentSide);
      if (this.lastSnapshot) {
        this.pushTelemetryForPeer(this.lastSnapshot, otherPeerOnTarget, currentSide);
      }
    } else if (currentSide && this.getPeerForSide(currentSide) === null) {
      // Old side is now unowned by a phone (reverts to PC keyboard/mouse for Home, or AI for Away)
      this.onSideInputUpdate(currentSide, null);
    }

    this.notifyPeerRole(peerId, targetSide);
    if (this.lastSnapshot) {
      this.pushTelemetryForPeer(this.lastSnapshot, peerId, targetSide);
    }
    this.emitStatus();
  }

  /** Swaps Home and Away phones (or moves the single connected phone to the opposite team). */
  public swapSides(): void {
    const homePeer = this.getPeerForSide('home');
    const awayPeer = this.getPeerForSide('away');
    if (homePeer) {
      this.assignPeerToSide(homePeer, 'away');
    } else if (awayPeer) {
      this.assignPeerToSide(awayPeer, 'home');
    }
  }

  private notifyPeerRole(peerId: string, side: ControllerSide | 'full'): void {
    if (!this.roleAction) return;
    void this.roleAction.send({ side }, { target: peerId }).catch(() => {});
  }

  public regenerateRoom(): void {
    const nextCode = generateRoomCode(5);
    this.roomCode = nextCode;
    this.start(nextCode);
  }

  public async stop(silent = false): Promise<void> {
    this.clearAllStaleTimers();
    this.onSideInputUpdate('home', null);
    this.onSideInputUpdate('away', null);
    this.peers.clear();
    this.peerSide.clear();
    this.lastSeqByPeer.clear();
    this.telemetryAction = null;
    this.hapticAction = null;
    this.roleAction = null;
    const prev = this.room;
    this.room = null;
    if (!silent) {
      this.statusKind = 'idle';
      this.errorMessage = null;
      this.emitStatus();
    }
    if (prev) {
      try {
        await prev.leave();
      } catch {
        // Ignore leave errors during teardown
      }
    }
  }

  public syncHUD(snap: MatchHUDSnapshot): void {
    this.lastSnapshot = snap;
    if (!this.room || this.peers.size === 0) {
      this.lastHomeScore = snap.homeScore;
      this.lastAwayScore = snap.awayScore;
      return;
    }

    // Trigger haptic burst when a goal is scored
    if (
      this.lastHomeScore >= 0 &&
      (snap.homeScore > this.lastHomeScore || snap.awayScore > this.lastAwayScore)
    ) {
      this.sendHaptic('goal');
    }
    this.lastHomeScore = snap.homeScore;
    this.lastAwayScore = snap.awayScore;

    const now = performance.now();
    if (now - this.lastTelemetrySentMs < 180) return;
    this.lastTelemetrySentMs = now;

    this.peerSide.forEach((side, peerId) => {
      this.pushTelemetryForPeer(snap, peerId, side);
    });
  }

  private pushTelemetryForPeer(
    snap: MatchHUDSnapshot,
    peerId: string,
    side: ControllerSide
  ): void {
    if (!this.telemetryAction) return;
    const isHome = side === 'home';
    const pl = isHome ? snap.controlledSkater : snap.awayControlledSkater;
    const team = isHome ? snap.homeTeam : snap.awayTeam;
    const coachMeter = isHome ? snap.homeCoachMeter : snap.awayCoachMeter;
    const coach = team.coach;

    const activePen = Math.max(snap.homePenaltySec, snap.awayPenaltySec);
    const powerPlay =
      activePen > 0.1
        ? `PP ${snap.awayPenaltySec > snap.homePenaltySec ? snap.homeTeam.shortName : snap.awayTeam.shortName} ${Math.ceil(activePen)}s`
        : '';

    const pkt: ControllerTelemetryPacket = {
      assignedSide: side,
      phase: snap.phase,
      homeName: snap.homeTeam.shortName,
      awayName: snap.awayTeam.shortName,
      homeScore: snap.homeScore,
      awayScore: snap.awayScore,
      period: snap.period,
      clockSec: Math.max(0, Math.floor(snap.clockSec)),
      powerPlay,
      homeColor: snap.homeTeam.primaryColor,
      awayColor: snap.awayTeam.primaryColor,
      myTeamName: team.shortName,
      myTeamColor: team.accentColor,
      myCoachName: coach.name,
      skaterNum: pl?.number ?? 0,
      skaterName: pl?.name ?? '',
      skillName: pl?.skillName ?? 'Skill',
      skillReady: Boolean(pl && pl.skillCooldown <= 0.05 && !pl.skillActive),
      skillActive: Boolean(pl?.skillActive),
      skillCooldown: pl ? Math.round(pl.skillCooldown * 10) / 10 : 0,
      skillColor: pl?.skillColor ?? '#6ef7c8',
      stamina: pl ? Math.round(pl.stamina * 100) : 100,
      hasPuck: Boolean(pl?.hasPuck),
      coachMeter: Math.floor(coachMeter),
      spells: coach.spells.map((sp) => ({
        tier: sp.tier,
        name: sp.name,
        cost: sp.cost,
        color: sp.color,
        ready: coachMeter >= sp.cost,
      })),
    };
    void this.telemetryAction.send(pkt, { target: peerId }).catch(() => {
      // Transient send failures are safe to ignore for telemetry
    });
  }

  public sendHaptic(kind: 'goal' | 'hit' | 'whistle'): void {
    if (!this.hapticAction || this.peers.size === 0) return;
    void this.hapticAction.send({ kind }).catch(() => {});
  }

  private bumpStaleTimer(peerId: string): void {
    this.clearStaleTimer(peerId);
    const timer = setTimeout(() => {
      const side = this.peerSide.get(peerId);
      if (side) {
        this.onSideInputUpdate(side, createNeutralRemoteInput());
      }
    }, 900);
    this.staleTimers.set(peerId, timer);
  }

  private clearStaleTimer(peerId: string): void {
    const prev = this.staleTimers.get(peerId);
    if (prev !== undefined) {
      clearTimeout(prev);
      this.staleTimers.delete(peerId);
    }
  }

  private clearAllStaleTimers(): void {
    this.staleTimers.forEach((timer) => clearTimeout(timer));
    this.staleTimers.clear();
  }
}
