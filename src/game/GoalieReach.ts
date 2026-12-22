import * as THREE from 'three';

/** Part of the goalie that met the puck. */
export type SavePart = 'glove' | 'blocker' | 'pad' | 'stick' | 'body';

interface Limb {
  part: 'glove' | 'blocker' | 'pad';
  /** Side of the body this limb belongs to: +1 / -1 along the goalie's local X. */
  sign: number;
  x: number;
  y: number;
  restX: number;
  restY: number;
  halfW: number;
  halfH: number;
}

const REACTION_SEC = { rookie: 0.25, pro: 0.15, legend: 0.11 } as const;
const READ_ERROR_M = { rookie: 0.24, pro: 0.12, legend: 0.08 } as const;
const LIMB_SPEED = { rookie: 3.1, pro: 4.3, legend: 5.2 } as const;
const MAX_ARM_REACH = 0.98;
const MAX_PAD_REACH = 0.94;

/**
 * Glove, blocker and pads as moving targets in the goalie's own plane (x = local sideways, y = height above ice).
 * After a reaction delay they travel toward where the goalie believes the shot will cross. A save happens
 * only when a limb is really there, so quick releases, screens, tips and cross-crease passes beat a goalie
 * for the reasons they do in hockey.
 */
export class GoalieReach {
  public readonly limbs: Limb[];
  /** Limb currently stretching for the shot, or null while the shot is unread. */
  public active: Limb | null = null;
  private flightId = -1;
  private reactTimer = 0;
  private errX = 0;
  private errY = 0;

  constructor(gloveSign: number, widthScale: number) {
    const w = widthScale;
    const arm = (part: 'glove' | 'blocker', sign: number): Limb => ({
      part, sign, x: sign * 0.45 * w, y: 0.78, restX: sign * 0.45 * w, restY: 0.78, halfW: 0.2, halfH: 0.21,
    });
    const pad = (sign: number): Limb => ({
      part: 'pad', sign, x: sign * 0.3 * w, y: 0.24, restX: sign * 0.3 * w, restY: 0.24, halfW: 0.2, halfH: 0.31,
    });
    this.limbs = [arm('glove', gloveSign), arm('blocker', -gloveSign), pad(1), pad(-1)];
  }

  public reset(): void {
    this.active = null;
    this.flightId = -1;
    this.reactTimer = 0;
    for (const l of this.limbs) {
      l.x = l.restX;
      l.y = l.restY;
    }
  }

  /** True once the goalie has reacted to the current shot. */
  public get hasRead(): boolean {
    return this.active !== null;
  }

  /**
   * @param threat predicted crossing point in local coordinates, or null when nothing is coming
   * @param slow 0..1 limb speed multiplier (comet pucks, stun, recovery)
   */
  public update(
    delta: number,
    threat: { x: number; y: number } | null,
    flightId: number,
    difficulty: 'rookie' | 'pro' | 'legend',
    screen: number,
    quickness: number,
    slow: number
  ): void {
    if (!threat) {
      this.active = null;
      this.flightId = -1;
    } else if (flightId !== this.flightId) {
      this.flightId = flightId;
      this.active = null;
      this.reactTimer = REACTION_SEC[difficulty] * (0.8 + Math.random() * 0.4) + screen * 0.17;
      const err = READ_ERROR_M[difficulty] * (1 + screen * 0.8);
      this.errX = (Math.random() + Math.random() - 1) * err;
      this.errY = (Math.random() + Math.random() - 1) * err;
    } else if (this.reactTimer > 0) {
      this.reactTimer -= delta;
    }

    const step = LIMB_SPEED[difficulty] * (0.8 + quickness * 0.035) * slow * delta;
    if (threat && this.reactTimer <= 0) {
      // The read sharpens as the puck gets closer
      const settle = Math.exp(-delta * 3);
      this.errX *= settle;
      this.errY *= settle;
      const tx = threat.x + this.errX;
      const ty = Math.max(0.05, threat.y + this.errY);
      const side = tx >= 0 ? 1 : -1;
      const low = ty < 0.5;
      this.active = this.limbs.find((l) => l.sign === side && (l.part === 'pad') === low) ?? null;
      for (const l of this.limbs) {
        if (l === this.active) {
          const reach = l.part === 'pad' ? MAX_PAD_REACH : MAX_ARM_REACH;
          const goalY = l.part === 'pad' ? 0.17 : THREE.MathUtils.clamp(ty, 0.3, 1.45);
          moveLimb(l, THREE.MathUtils.clamp(tx, -reach, reach), goalY, step);
        } else {
          moveLimb(l, l.restX, l.restY, step * 0.4);
        }
      }
    } else {
      for (const l of this.limbs) moveLimb(l, l.restX, l.restY, step * 0.55);
    }
  }

  /** Which part stops a puck crossing at local (x, y)? Null means it is past the goalie. */
  public test(x: number, y: number, bodyRadius: number, fiveHoleOpen: boolean): SavePart | null {
    if (y < 1.24 && Math.abs(x) <= bodyRadius) {
      return fiveHoleOpen && y < 0.26 && Math.abs(x) < 0.12 ? null : 'body';
    }
    for (const l of this.limbs) {
      if (Math.abs(x - l.x) <= l.halfW && Math.abs(y - l.y) <= l.halfH) return l.part;
    }
    return y < 0.1 && Math.abs(x) < 0.46 ? 'stick' : null;
  }
}

function moveLimb(l: Limb, x: number, y: number, step: number): void {
  const dx = x - l.x;
  const dy = y - l.y;
  const d = Math.hypot(dx, dy);
  if (d <= step || d < 1e-5) {
    l.x = x;
    l.y = y;
  } else {
    l.x += (dx / d) * step;
    l.y += (dy / d) * step;
  }
}
