export const CONTROLLER_APP_ID = 'korvatunturi-clash-phone-ctrl-v1';
export const CONTROLLER_QUERY_PARAM = 'controller';

export type ControllerSide = 'home' | 'away';

export const CTRL_BTN = {
  SHOOT: 1 << 0,
  PASS: 1 << 1,
  TRICK: 1 << 2,
  SKILL: 1 << 3,
  SWITCH: 1 << 4,
  SPRINT: 1 << 5,
  SPELL1: 1 << 6,
  SPELL2: 1 << 7,
  SPELL3: 1 << 8,
  PAUSE: 1 << 9,
} as const;

export interface RemoteInputState {
  moveX: number; // -1..1 screen left/right
  moveY: number; // -1..1 screen up/down
  shoot: boolean;
  pass: boolean;
  trick: boolean;
  skill: boolean;
  switchPlayer: boolean;
  sprint: boolean;
  spell1: boolean;
  spell2: boolean;
  spell3: boolean;
  pause: boolean;
}

export interface ControllerInputPacket {
  /** Stick X (-1..1) */
  x: number;
  /** Stick Y (-1..1) */
  y: number;
  /** Button bitmask (CTRL_BTN) */
  b: number;
  /** Monotonic packet sequence number */
  s: number;
  [key: string]: number;
}

export interface ControllerRolePacket {
  side: ControllerSide | 'full';
  [key: string]: string;
}

export interface ControllerSpellInfo {
  tier: 1 | 2 | 3;
  name: string;
  cost: number;
  color: string;
  ready: boolean;
  [key: string]: string | number | boolean;
}

export interface ControllerTelemetryPacket {
  assignedSide: ControllerSide;
  phase: string;
  homeName: string;
  awayName: string;
  homeScore: number;
  awayScore: number;
  period?: number;
  clockSec?: number;
  powerPlay?: string;
  homeColor: string;
  awayColor: string;
  myTeamName: string;
  myTeamColor: string;
  myCoachName: string;
  skaterNum: number;
  skaterName: string;
  skillName: string;
  skillReady: boolean;
  skillActive: boolean;
  skillCooldown: number;
  skillColor: string;
  stamina: number;
  hasPuck?: boolean;
  coachMeter: number;
  spells: ControllerSpellInfo[];
  [key: string]: string | number | boolean | ControllerSpellInfo[] | undefined;
}

export interface ControllerHapticPacket {
  kind: 'goal' | 'hit' | 'whistle';
  [key: string]: string;
}

const ROOM_ALPHABET = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';

export function generateRoomCode(length = 5): string {
  const bytes = new Uint8Array(length);
  if (typeof crypto !== 'undefined' && crypto.getRandomValues) {
    crypto.getRandomValues(bytes);
  } else {
    for (let i = 0; i < length; i++) {
      bytes[i] = Math.floor(Math.random() * 256);
    }
  }
  let out = '';
  for (let i = 0; i < length; i++) {
    out += ROOM_ALPHABET[bytes[i] % ROOM_ALPHABET.length];
  }
  return out;
}

export function normalizeRoomCode(raw: string): string {
  return raw.trim().toUpperCase().replace(/[^A-Z0-9]/g, '').slice(0, 12);
}

export function getControllerRoomFromLocation(): string | null {
  const params = new URLSearchParams(window.location.search);
  const code = params.get(CONTROLLER_QUERY_PARAM);
  if (!code) return null;
  const normalized = normalizeRoomCode(code);
  return normalized.length >= 3 ? normalized : null;
}

export function buildControllerUrl(baseOriginAndPath: string, roomCode: string): string {
  const url = new URL(baseOriginAndPath, window.location.href);
  url.searchParams.set(CONTROLLER_QUERY_PARAM, normalizeRoomCode(roomCode));
  return url.toString();
}

export function createNeutralRemoteInput(): RemoteInputState {
  return {
    moveX: 0,
    moveY: 0,
    shoot: false,
    pass: false,
    trick: false,
    skill: false,
    switchPlayer: false,
    sprint: false,
    spell1: false,
    spell2: false,
    spell3: false,
    pause: false,
  };
}

export function decodeInputPacket(pkt: ControllerInputPacket): RemoteInputState {
  const x = typeof pkt.x === 'number' && Number.isFinite(pkt.x) ? Math.max(-1, Math.min(1, pkt.x)) : 0;
  const y = typeof pkt.y === 'number' && Number.isFinite(pkt.y) ? Math.max(-1, Math.min(1, pkt.y)) : 0;
  const b = typeof pkt.b === 'number' ? pkt.b | 0 : 0;
  return {
    moveX: x,
    moveY: y,
    shoot: (b & CTRL_BTN.SHOOT) !== 0,
    pass: (b & CTRL_BTN.PASS) !== 0,
    trick: (b & CTRL_BTN.TRICK) !== 0,
    skill: (b & CTRL_BTN.SKILL) !== 0,
    switchPlayer: (b & CTRL_BTN.SWITCH) !== 0,
    sprint: (b & CTRL_BTN.SPRINT) !== 0,
    spell1: (b & CTRL_BTN.SPELL1) !== 0,
    spell2: (b & CTRL_BTN.SPELL2) !== 0,
    spell3: (b & CTRL_BTN.SPELL3) !== 0,
    pause: (b & CTRL_BTN.PAUSE) !== 0,
  };
}
