import type { Puck } from './Puck';
import type { Skater } from './Skater';

export type TacticalPhase = 'breakout' | 'rush' | 'cycle' | 'powerplay' | 'forecheck' | 'neutral' | 'dzone';

export interface TacticsContext {
  /** Our skaters on the ice minus theirs. */
  manpower: number;
  /** Two forecheckers deep when chasing the game, one deep and a wall behind when protecting a lead. */
  aggressive: boolean;
}

/** A place in a formation. `u` runs toward the net we attack (blue line 7.1, goal line 26); `z` is across the rink. */
interface Slot {
  u: number;
  z: number;
  /** Which players belong here: forwards, defensemen, or anyone. */
  want: 'F' | 'D' | 'any';
  /** Defensive slots pick up the nearest opponent around them. */
  marks: boolean;
}

interface TeamPlan {
  phase: TacticalPhase;
  /** Skater leading the play: the puck carrier, or the one skater sent at the puck. */
  leadId: string | null;
  slots: Slot[];
  slotCount: number;
  assigned: Map<string, number>;
  reassignTimer: number;
  /** Side of the ice the puck is on, held steady while the puck is near the middle. */
  strong: 1 | -1;
  hasPuck: boolean;
  looseTimer: number;
}

const ZONE_U = 7.1;
const REASSIGN_SEC = 0.55;

const createPlan = (): TeamPlan => ({
  phase: 'neutral',
  leadId: null,
  slots: Array.from({ length: 6 }, () => ({ u: 0, z: 0, want: 'any', marks: false })),
  slotCount: 0,
  assigned: new Map(),
  reassignTimer: 0,
  strong: 1,
  hasPuck: false,
  looseTimer: 0,
});

/**
 * Picks a formation for each team from where the puck is and who has it, then gives every skater a slot in it.
 * Call `update` once per team per step, before asking for individual positions.
 */
export class TeamTactics {
  private readonly plans = { home: createPlan(), away: createPlan() };
  private readonly free: Skater[] = [];
  private readonly picked: number[] = [];
  private readonly best: number[] = [];
  private readonly used: boolean[] = [];
  private bestCost = Infinity;

  public getPhase(side: 'home' | 'away'): TacticalPhase {
    return this.plans[side].phase;
  }

  public isLead(skater: Skater): boolean {
    return this.plans[skater.side].leadId === skater.id;
  }

  /** Writes the skater's formation target in world coordinates; false when the skater has no slot. */
  public getTarget(skater: Skater, opponents: Skater[], out: { x: number; z: number }): boolean {
    const plan = this.plans[skater.side];
    const index = plan.assigned.get(skater.id);
    if (index === undefined || index >= plan.slotCount) return false;
    const dir = skater.side === 'home' ? 1 : -1;
    const slot = plan.slots[index];
    out.x = slot.u * dir;
    out.z = slot.z;
    if (slot.marks) {
      let mark: Skater | null = null;
      let markDist = 4.6;
      for (const opp of opponents) {
        if (opp.inPenaltyBox || opp.knockdownTimer > 0) continue;
        const d = Math.hypot(opp.pos.x - out.x, opp.pos.z - out.z);
        if (d < markDist) {
          markDist = d;
          mark = opp;
        }
      }
      if (mark) {
        // Stand between the man and our net, a stick length away
        const toNetX = -26 * dir - mark.pos.x;
        const toNetZ = -mark.pos.z;
        const d = Math.hypot(toNetX, toNetZ) || 1;
        const gap = Math.min(1.5, d * 0.3);
        out.x = out.x * 0.35 + (mark.pos.x + (toNetX / d) * gap) * 0.65;
        out.z = out.z * 0.35 + (mark.pos.z + (toNetZ / d) * gap) * 0.65;
      }
    }
    return true;
  }

  public update(side: 'home' | 'away', mates: Skater[], puck: Puck, delta: number, ctx: TacticsContext): void {
    const plan = this.plans[side];
    const dir = side === 'home' ? 1 : -1;
    const u = puck.pos.x * dir;
    if (Math.abs(puck.pos.z) > 1.6) plan.strong = puck.pos.z > 0 ? 1 : -1;

    // Possession survives passes and shots; a truly loose puck belongs to nobody after a moment
    if (puck.owner) {
      plan.hasPuck = puck.owner.side === side;
      plan.looseTimer = 0;
    } else if (puck.passTimer > 0 || puck.shotTimer > 0) {
      plan.hasPuck = puck.lastTouchSide === side;
      plan.looseTimer = 0;
    } else {
      plan.looseTimer += delta;
      if (plan.looseTimer > 0.5) plan.hasPuck = false;
    }

    // Small overlaps between zones stop the formation flickering at the blue lines
    let phase: TacticalPhase;
    if (plan.hasPuck) {
      const inZone = u > (plan.phase === 'cycle' || plan.phase === 'powerplay' ? ZONE_U - 0.4 : ZONE_U + 0.4);
      const deep = u < (plan.phase === 'breakout' ? -ZONE_U + 1 : -ZONE_U - 0.6);
      phase = inZone ? (ctx.manpower > 0 ? 'powerplay' : 'cycle') : deep ? 'breakout' : 'rush';
    } else {
      const attacking = u > (plan.phase === 'forecheck' ? ZONE_U - 1.5 : ZONE_U + 0.5);
      const defending = u < (plan.phase === 'dzone' ? -ZONE_U + 1.5 : -ZONE_U + 0.2);
      phase = attacking ? 'forecheck' : defending ? 'dzone' : 'neutral';
    }

    let leadId: string | null = null;
    if (puck.owner?.side === side) {
      leadId = puck.owner.id;
    } else if (puck.passTargetId && plan.hasPuck) {
      leadId = puck.passTargetId;
    } else {
      let bestDist = Infinity;
      for (const s of mates) {
        if (!s.canAct) continue;
        const d =
          Math.hypot(puck.pos.x + puck.vel.x * 0.3 - s.pos.x, puck.pos.z + puck.vel.z * 0.3 - s.pos.z) -
          (s.id === plan.leadId ? 1.2 : 0);
        if (d < bestDist) {
          bestDist = d;
          leadId = s.id;
        }
      }
    }

    plan.reassignTimer -= delta;
    const changed = phase !== plan.phase || leadId !== plan.leadId;
    plan.phase = phase;
    plan.leadId = leadId;
    this.layOut(plan, u, puck.pos.z, ctx);
    if (changed || plan.reassignTimer <= 0) {
      plan.reassignTimer = REASSIGN_SEC;
      this.assign(plan, mates, dir);
    }
  }

  private layOut(plan: TeamPlan, u: number, puckZ: number, ctx: TacticsContext): void {
    const s = plan.strong;
    plan.slotCount = 0;
    const add = (su: number, sz: number, want: Slot['want'], marks = false): void => {
      if (plan.slotCount >= plan.slots.length) return;
      const slot = plan.slots[plan.slotCount++];
      slot.u = Math.max(-23.6, Math.min(24, su));
      slot.z = Math.max(-11.6, Math.min(11.6, sz));
      slot.want = want;
      slot.marks = marks;
    };

    // Slots are listed most important first, so a short-handed team simply drops the last ones
    switch (plan.phase) {
      case 'breakout':
        add(-22.4, -s * 5, 'D'); // partner for the D-to-D pass
        add(-13.5, s * 11, 'F'); // winger on the wall
        add(-15, s * 2.5, 'F'); // center swinging low
        add(-3, -s * 7.5, 'F'); // stretch man
        break;
      case 'rush':
        add(u + 4, -s * 7, 'F');
        add(u + 3, Math.abs(puckZ) > 4 ? -s * 0.5 : s * 7.5, 'F');
        add(u - 5.5, s * 2.5, 'any');
        add(u - 9, -s * 4, 'D');
        break;
      case 'cycle':
        add(23, -s * 0.8, 'F'); // screens the goalie and hunts rebounds
        add(10, s * 6, 'D');
        if (u > 17) add(16.5, s * 4, 'F');
        else add(22.3, s * 8.2, 'F');
        add(10.4, -s * 5.2, 'D');
        break;
      case 'powerplay': {
        // Umbrella: point, two flanks, a bumper in the middle and a screen. The carrier fills the nearest spot.
        add(23, -s * 0.8, 'F');
        const spots: [number, number, Slot['want']][] = [
          [16.5, 8, 'F'],
          [16.5, -8, 'F'],
          [10.6, 0, 'D'],
          [18, s * 1.6, 'any'],
        ];
        let skip = 0;
        let skipDist = Infinity;
        spots.forEach(([su, sz], i) => {
          const d = Math.hypot(su - u, sz - puckZ);
          if (d < skipDist) {
            skipDist = d;
            skip = i;
          }
        });
        spots.forEach(([su, sz, want], i) => {
          if (i !== skip) add(su, sz, want);
        });
        break;
      }
      case 'forecheck':
        if (ctx.manpower < 0) {
          add(4, s * 3.5, 'F');
          add(-6, s * 3.2, 'D');
          add(-6, -s * 3.2, 'D');
        } else if (ctx.aggressive) {
          // 2-1-2
          add(Math.min(22, u + 1), -s * 3.5, 'F');
          add(8.4, s * 6, 'D');
          add(13.5, 0, 'F');
          add(7.6, -s * 4.5, 'D');
        } else {
          // 1-2-2
          add(11.5, s * 6.5, 'F');
          add(1.5, s * 4.5, 'D');
          add(10, -s * 4, 'F');
          add(0, -s * 4.5, 'D');
        }
        break;
      case 'neutral':
        add(u - 9, s * 3.6, 'D', true);
        add(u - 9.5, -s * 4, 'D', true);
        add(u - 4.5, -s * 3.5, 'F');
        add(u - 4, s * 6, 'F');
        break;
      case 'dzone':
        if (ctx.manpower < 0) {
          // Tight box
          add(-22.8, -s * 0.9, 'D', true);
          add(-19, s * 2.6, 'D');
          add(-14.5, -s * 1.5, 'F');
        } else {
          add(-23, -s * 0.6, 'D', true); // net front
          add(-19.5, s * 3, 'any', true); // low slot support
          add(-12.8, s * 6, 'F', true); // strong-side point
          add(-15.5, -s * 3.5, 'F', true); // weak-side slot
        }
        break;
    }
    // Sixth attacker when the goalie is pulled
    if (ctx.manpower > 0 || plan.slotCount < 5) add(plan.hasPuck ? 21 : u - 6, plan.hasPuck ? -s * 5 : 0, 'any');
  }

  /** Cheapest way to fill the slots by distance and position, keeping skaters where they are when it is close. */
  private assign(plan: TeamPlan, mates: Skater[], dir: number): void {
    const free = this.free;
    free.length = 0;
    for (const s of mates) if (!s.inPenaltyBox && s.id !== plan.leadId) free.push(s);
    const n = Math.min(free.length, plan.slotCount);
    this.bestCost = Infinity;
    this.picked.length = 0;
    this.used.length = 0;
    this.search(plan, dir, 0, n, 0);
    plan.assigned.clear();
    for (let i = 0; i < n; i++) plan.assigned.set(free[i].id, this.best[i]);
  }

  private search(plan: TeamPlan, dir: number, depth: number, n: number, cost: number): void {
    if (cost >= this.bestCost) return;
    if (depth === n) {
      this.bestCost = cost;
      for (let i = 0; i < n; i++) this.best[i] = this.picked[i];
      return;
    }
    const s = this.free[depth];
    const isD = s.spec.role === 'LD' || s.spec.role === 'RD';
    for (let i = 0; i < n; i++) {
      if (this.used[i]) continue;
      const slot = plan.slots[i];
      let c = Math.hypot(slot.u * dir - s.pos.x, slot.z - s.pos.z);
      if (slot.want === 'F' && isD) c += 8;
      if (slot.want === 'D' && !isD) c += 8;
      if (plan.assigned.get(s.id) === i) c -= 2;
      this.used[i] = true;
      this.picked[depth] = i;
      this.search(plan, dir, depth + 1, n, cost + c + 2);
      this.used[i] = false;
    }
  }
}
