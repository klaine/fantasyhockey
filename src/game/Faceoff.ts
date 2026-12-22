import type { Skater } from './Skater';

type Side = 'home' | 'away';
type Difficulty = 'rookie' | 'pro' | 'legend';

/** Press this long before the drop and it still counts as perfect timing. */
const ANTICIPATION_SEC = 0.07;
const EARLY_PENALTY_SEC = 0.44;
const GIVE_UP_SEC = 0.6;
const AI_REACTION_SEC = { rookie: 0.48, pro: 0.36, legend: 0.27 } as const;

export interface FaceoffResult {
  winner: Side;
  /** Sides that jumped before the puck was dropped. */
  early: Record<Side, boolean>;
}

/**
 * A timed draw. The drop comes at a random moment; whoever plays the puck first after it wins.
 * Swinging before the drop costs time, so mashing the button loses to waiting for it.
 */
export class Faceoff {
  public dropped = false;
  private untilDrop = 1;
  private sinceDrop = 0;
  private readonly held: Record<Side, boolean> = { home: true, away: true };
  private readonly early: Record<Side, boolean> = { home: false, away: false };
  private readonly response: Record<Side, number | null> = { home: null, away: null };

  public start(setupSec: number): void {
    this.dropped = false;
    this.untilDrop = setupSec * (0.65 + Math.random() * 0.6);
    this.sinceDrop = 0;
    for (const side of ['home', 'away'] as const) {
      // A button still held from the last play is not a swing at the puck
      this.held[side] = true;
      this.early[side] = false;
      this.response[side] = null;
    }
  }

  /** 1 while the referee holds the puck, falling to 0 as it hits the ice. */
  public get dropHeight(): number {
    return Math.max(0, Math.min(1, this.untilDrop / 0.14));
  }

  public setAiReaction(side: Side, center: Skater, difficulty: Difficulty): void {
    const skill = (center.spec.stats.trickiness - 7) * 0.012;
    this.response[side] = AI_REACTION_SEC[difficulty] - skill + (Math.random() + Math.random() - 1) * 0.13;
  }

  /** `buttons` is the draw button state for each human side, or null when the AI takes that draw. */
  public update(delta: number, buttons: Record<Side, boolean | null>): FaceoffResult | null {
    if (this.dropped) this.sinceDrop += delta;
    else this.untilDrop -= delta;

    for (const side of ['home', 'away'] as const) {
      const down = buttons[side];
      if (down === null) continue;
      const pressed = down && !this.held[side];
      this.held[side] = down;
      if (!pressed || this.response[side] !== null) continue;
      if (this.dropped) {
        this.response[side] = this.sinceDrop + (this.early[side] ? EARLY_PENALTY_SEC : 0);
      } else if (this.untilDrop <= ANTICIPATION_SEC) {
        this.response[side] = this.early[side] ? EARLY_PENALTY_SEC : 0.02;
      } else {
        this.early[side] = true;
      }
    }
    if (!this.dropped) {
      if (this.untilDrop <= 0) this.dropped = true;
      return null;
    }

    const home = this.response.home ?? (this.sinceDrop > GIVE_UP_SEC ? 9 : Infinity);
    const away = this.response.away ?? (this.sinceDrop > GIVE_UP_SEC ? 9 : Infinity);
    if (this.sinceDrop < Math.min(home, away)) {
      if (this.sinceDrop <= GIVE_UP_SEC + 0.3) return null;
    }
    const winner: Side = home === away ? (Math.random() < 0.5 ? 'home' : 'away') : home < away ? 'home' : 'away';
    return { winner, early: { ...this.early } };
  }
}
