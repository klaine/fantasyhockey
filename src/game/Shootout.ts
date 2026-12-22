type Side = 'home' | 'away';

const ROUNDS = 3;

/** Score keeping for a shootout: three rounds, ended early once decided, then one round at a time. */
export class Shootout {
  public readonly attempts: Record<Side, boolean[]> = { home: [], away: [] };
  public shooting: Side = 'home';
  public state: 'ready' | 'live' | 'done' = 'ready';
  public timer = 0;
  public shotTaken = false;

  public goals(side: Side): number {
    return this.attempts[side].filter(Boolean).length;
  }

  public record(scored: boolean): void {
    this.attempts[this.shooting].push(scored);
    this.shooting = this.shooting === 'home' ? 'away' : 'home';
  }

  /** The winner once the other side cannot catch up any more, or null. */
  public getWinner(): Side | null {
    const { home, away } = this.attempts;
    const rounds = Math.max(ROUNDS, home.length, away.length);
    const h = this.goals('home');
    const a = this.goals('away');
    if (h > a + rounds - away.length) return 'home';
    if (a > h + rounds - home.length) return 'away';
    return null;
  }

  /** Which of `count` ranked shooters takes this side's next attempt. */
  public nextShooter(count: number): number {
    return this.attempts[this.shooting].length % count;
  }
}
