import type { Skater, TrickType } from './Skater';

export type TrickShot = 'spinorama' | 'between_legs' | 'michigan' | 'toedrag_flip';

export interface TrickShotSpec {
  label: string;
  color: string;
  /** Seconds from the button press until the puck leaves the blade. */
  windup: number;
  /** 0..1 how much it delays and misleads the goalie. */
  deception: number;
  power: number;
  /** Aim error compared with a wrist shot. */
  spread: number;
  /** Height over the goal line in metres. */
  height: number;
  /** Chance to lose the puck before hands, pressure and tired legs count. */
  risk: number;
  /** Metres from the net beyond which the shot loses power, accuracy and disguise. */
  range: number;
}

export const TRICK_SHOTS: Record<TrickShot, TrickShotSpec> = {
  // The safe one: moves the puck out of a defender's lane
  toedrag_flip: {
    label: 'TOE-DRAG SNIPE', color: '#6ef7c8', windup: 0.16,
    deception: 0.2, power: 1, spread: 1.05, height: 0.74, risk: 0.13, range: 14,
  },
  // Hides the puck from the goalie, but not from a defender's stick
  spinorama: {
    label: 'SPIN-O-RAMA', color: '#5cf2ff', windup: 0.26,
    deception: 0.55, power: 0.92, spread: 1.3, height: 0.45, risk: 0.22, range: 6.5,
  },
  between_legs: {
    label: 'BETWEEN THE LEGS', color: '#ff7ad9', windup: 0.2,
    deception: 0.72, power: 0.97, spread: 1.25, height: 0.86, risk: 0.26, range: 9,
  },
  // Over the goalie's shoulder, from close in only
  michigan: {
    label: 'MICHIGAN', color: '#ffbf47', windup: 0.3,
    deception: 0.95, power: 0.88, spread: 1, height: 1.04, risk: 0.33, range: 6,
  },
};

/** The deke a player just made decides which trick shot follows it. */
export function trickShotAfter(deke: TrickType): TrickShot | null {
  switch (deke) {
    case 'toedrag_left':
    case 'toedrag_right':
      return 'toedrag_flip';
    case 'spin':
      return 'spinorama';
    case 'pullback':
      return 'between_legs';
    case 'airflip':
      return 'michigan';
    default:
      return null;
  }
}

/** Chance that the shooter loses the puck instead of getting the shot away. */
export function fumbleChance(trick: TrickShot, skater: Skater, nearestOpponent: number): number {
  const pressure = Math.max(0, 1 - nearestOpponent / 2.6) * 0.22;
  const risk = TRICK_SHOTS[trick].risk - skater.spec.stats.trickiness * 0.018 + pressure + (1 - skater.stamina) * 0.1;
  return Math.max(0.02, Math.min(0.6, risk));
}

/** The trick an AI shooter would try from here, or null for an ordinary shot. */
export function pickAiTrick(skater: Skater, distToNet: number, nearestOpponent: number, alone: boolean): TrickShot | null {
  const hands = skater.spec.stats.trickiness;
  if (Math.random() > 0.03 + hands * 0.022) return null;
  if (nearestOpponent < 2.4) return 'toedrag_flip';
  if (alone && distToNet < 5.5 && hands >= 7 && Math.random() < 0.35) return 'michigan';
  if (alone && distToNet < 10) return hands >= 6 && Math.random() < 0.4 ? 'between_legs' : 'spinorama';
  return 'toedrag_flip';
}
