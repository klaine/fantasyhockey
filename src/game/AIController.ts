import * as THREE from 'three';
import type { MatchRinkShape, WorldObstacle } from '../config/modifiers';
import type { Skater } from './Skater';
import type { Puck } from './Puck';
import { TeamTactics } from './TeamTactics';
import {
  getBlueLineX,
  getGoalLineX,
  isSkaterInAttackZone,
  sampleRinkHalfWidthAtX,
} from './Physics';

export interface ArenaAIContext {
  shape?: MatchRinkShape | null;
  obstacles?: readonly WorldObstacle[];
}

export interface OffsideAIContext {
  offsidesEnabled: boolean;
  puckInAttackZone: boolean;
  delayedOffsideActive: boolean;
}

export interface GameStateAIContext {
  /** Our skaters on the ice minus theirs. */
  manpower: number;
  /** Their goalie is on the bench: any clear lane is a scoring chance. */
  enemyNetEmpty: boolean;
  /** Alone against the goalie in a shootout. */
  breakaway?: boolean;
}

export interface AIDecision {
  moveX: number;
  moveZ: number;
  faceX: number | null;
  faceZ: number | null;
  sprint: boolean;
  shoot: boolean;
  slapShot: boolean;
  passTo: Skater | null;
  saucerPass: boolean;
  trick: boolean;
  check: boolean;
  poke: boolean;
  sweepTrip: boolean;
  useSkill: boolean;
  /** Send the puck to open ice at this world point: a dump-in or a penalty-kill clear. */
  dumpTo: { x: number; z: number } | null;
}

const emptyDecision = (): AIDecision => ({
  moveX: 0,
  moveZ: 0,
  faceX: null,
  faceZ: null,
  sprint: false,
  shoot: false,
  slapShot: false,
  passTo: null,
  saucerPass: false,
  trick: false,
  check: false,
  poke: false,
  sweepTrip: false,
  useSkill: false,
  dumpTo: null,
});

export class AIController {
  /** A decision to do nothing, for players whose moves are scripted. */
  public idleDecision(): AIDecision {
    return emptyDecision();
  }

  private readonly thinkCooldowns = new Map<string, number>();
  private readonly giveAndGoTimers = new Map<string, number>();
  /** Carriers working the wall: true while heading low, false while coming back up. */
  private readonly cyclingLow = new Map<string, boolean>();
  /** Side of the net each breakaway shooter fakes toward before cutting back. */
  private readonly fakeSide = new Map<string, number>();
  private readonly anchor = { x: 0, z: 0 };
  public readonly tactics = new TeamTactics();

  public computeDecision(
    skater: Skater,
    teammates: Skater[],
    opponents: Skater[],
    puck: Puck,
    delta: number,
    difficulty: 'rookie' | 'pro' | 'legend',
    offside: OffsideAIContext = {
      offsidesEnabled: false,
      puckInAttackZone: true,
      delayedOffsideActive: false,
    },
    arena?: ArenaAIContext,
    state: GameStateAIContext = { manpower: 0, enemyNetEmpty: false }
  ): AIDecision {
    const dec = emptyDecision();
    if (!skater.canAct) return dec;
    const applyArenaAvoid = (d: AIDecision): AIDecision => {
      if (d.shoot) return d;
      const obstacles = arena?.obstacles;
      if (obstacles && obstacles.length > 0 && Math.hypot(d.moveX, d.moveZ) > 0.05) {
        let ax = 0;
        let az = 0;
        for (let i = 0; i < obstacles.length; i++) {
          const o = obstacles[i];
          const ox = skater.pos.x - o.x;
          const oz = skater.pos.z - o.z;
          const dist = Math.hypot(ox, oz);
          const avoidR = o.radius + 2.1;
          if (dist < avoidR && dist > 0.05) {
            const push = (1 - dist / avoidR) * 1.9;
            ax += (ox / dist) * push;
            az += (oz / dist) * push;
          }
        }
        if (ax !== 0 || az !== 0) {
          d.moveX += ax;
          d.moveZ += az;
        }
      }
      if (arena?.shape && !arena.shape.isStandard) {
        const halfW = sampleRinkHalfWidthAtX(skater.pos.x + d.moveX * 2.0, arena.shape) - 1.1;
        if (Math.abs(skater.pos.z) > halfW && Math.sign(d.moveZ) === Math.sign(skater.pos.z)) {
          d.moveZ = -Math.sign(skater.pos.z) * Math.max(0.45, Math.abs(d.moveZ));
        }
      }
      return d;
    };
    // Default puck-facing hint so stopped off-ball players keep their chest open to play
    dec.faceX = puck.pos.x;
    dec.faceZ = puck.pos.z;
    const prevGG = this.giveAndGoTimers.get(skater.id) ?? 0;
    if (prevGG > 0) this.giveAndGoTimers.set(skater.id, Math.max(0, prevGG - delta));

    const cd = Math.max(0, (this.thinkCooldowns.get(skater.id) ?? 0) - delta);
    this.thinkCooldowns.set(skater.id, cd);

    const attackDir = skater.side === 'home' ? 1 : -1; // Home shoots at +26, Away shoots at -26
    const enemyNetX = attackDir * getGoalLineX();
    const blueLineX = getBlueLineX();
    const safeHoldU = blueLineX - 1.2; // ~5.94m: crisp blue-line hold position
    const strictGuardU = blueLineX - 0.55; // ~6.59m: predictive braking threshold
    const tagUpTargetU = blueLineX - 1.3; // ~5.84m: target when skating back out to tag up
    const needOffsideGuard =
      offside.offsidesEnabled && (!offside.puckInAttackZone || offside.delayedOffsideActive);

    const hasPuck = puck.owner?.id === skater.id;
    const teamHasPuck = puck.owner?.side === skater.side;
    const enemyHasPuck = puck.owner !== null && puck.owner.side !== skater.side;
    const isDefenseman = skater.spec.role === 'LD' || skater.spec.role === 'RD';
    const aggro = difficulty === 'legend' ? 1.15 : difficulty === 'pro' ? 0.92 : 0.7;
    const skaterU = skater.pos.x * attackDir;
    const skaterVelU = skater.vel.x * attackDir;

    const applyBlueLineSafetyGuard = (d: AIDecision): AIDecision => {
      if (!needOffsideGuard || hasPuck) return d;

      const predictedU = skaterU + Math.max(0, skaterVelU) * 0.24;
      if (skaterU > blueLineX - 0.35) {
        // Too close to or across the blue line: actively push back onside
        d.moveX = -attackDir;
        d.sprint = false;
        d.check = false;
        d.useSkill = false;
      } else if (predictedU > strictGuardU) {
        // Momentum would carry skater over the blue line: hockey-stop brake while keeping lateral glide
        const brakeStrength = THREE.MathUtils.clamp((predictedU - strictGuardU) / 0.75, 0.45, 1.0);
        d.moveX = -attackDir * brakeStrength;
        d.sprint = false;
        d.check = false;
        d.useSkill = false;
      } else if (skaterU > safeHoldU && d.moveX * attackDir > 0) {
        // Hold right along the blue line instead of crossing prematurely
        d.moveX = 0;
        d.sprint = false;
      }
      return d;
    };

    // 1. PUCK CARRIER LOGIC
    if (hasPuck) {
      const distToNet = Math.hypot(enemyNetX - skater.pos.x, -skater.pos.z);

      if (state.breakaway) {
        // Come in wide to one side, cut hard across the slot, then shoot behind the sliding goalie
        let side = this.fakeSide.get(skater.id) ?? 0;
        if (!side || distToNet > 18) {
          side = side || (Math.random() < 0.5 ? -1 : 1);
          this.fakeSide.set(skater.id, side);
        }
        const cutting = distToNet < 9.5;
        const targetZ = cutting ? -side * 2.6 : side * 2.2;
        const targetX = enemyNetX - attackDir * (cutting ? 4.4 : 8.5);
        const dx = targetX - skater.pos.x;
        const dz = targetZ - skater.pos.z;
        const d = Math.hypot(dx, dz) || 1;
        dec.moveX = dx / d;
        dec.moveZ = dz / d;
        const across = skater.vel.z * -side;
        const rate = distToNet < 5.2 ? 8 : cutting && across > 1.6 && distToNet < 7.7 ? 3 : 0;
        if (rate > 0 && Math.random() < 1 - Math.exp(-delta * rate)) {
          dec.shoot = true;
          this.fakeSide.delete(skater.id);
        }
        return dec;
      }

      // Check if any active teammate is currently offside inside the attacking zone
      let hasOffsideTeammate = false;
      if (offside.offsidesEnabled && !offside.puckInAttackZone) {
        for (const mate of teammates) {
          if (mate.id === skater.id || mate.inPenaltyBox) continue;
          if (isSkaterInAttackZone(mate.pos.x, skater.side)) {
            hasOffsideTeammate = true;
            break;
          }
        }
      }
      const delayingEntryForOffside = hasOffsideTeammate && skaterU > blueLineX - 3.8;

      // Find closest threat opponent
      let closestOpp: Skater | null = null;
      let closestOppDist = 999;
      for (const opp of opponents) {
        if (opp.inPenaltyBox || opp.knockdownTimer > 0) continue;
        const d = Math.hypot(opp.pos.x - skater.pos.x, opp.pos.z - skater.pos.z);
        if (d < closestOppDist) {
          closestOppDist = d;
          closestOpp = opp;
        }
      }

      // Trigger offensive character skill when pressured or entering slot (delta-scaled hazard rate!)
      if (skater.skillCooldown <= 0 && cd <= 0 && !delayingEntryForOffside) {
        const wantSkill =
          (closestOppDist < 4.5 &&
            ['aurora_blink_deke', 'ribbon_spin_storm', 'sleigh_bell_warp', 'frost_trail_surge', 'birch_split_fake', 'sisu_rally', 'stink_cloud_shroud', 'harmonic_pulse'].includes(
              skater.spec.skill.id
            )) ||
          (distToNet < 16 &&
            ['christmas_cracker_slap', 'ricochet_boulder_slap', 'owl_swoop_onetimer'].includes(
              skater.spec.skill.id
            ));
        if (wantSkill && Math.random() < 1 - Math.exp(-delta * 1.45 * aggro)) {
          dec.useSkill = true;
          this.thinkCooldowns.set(skater.id, 0.8);
        }
      }

      // Shooting decision when in front of the goal line & in scoring range (avoid behind-net or acute-angle shots)
      const inFrontOfGoalLine = (enemyNetX - skater.pos.x) * attackDir > 1.2;
      const badAngleNearEnd = Math.abs(enemyNetX - skater.pos.x) < 4.0 && Math.abs(skater.pos.z) > 7.5;
      const settledInZone = !needOffsideGuard && skaterU > blueLineX + 0.4;
      const onPoint = isDefenseman && settledInZone && skaterU < 14.5;
      const laneTraffic = this.countLaneTraffic(skater, enemyNetX, opponents);
      const maxShotDist = state.enemyNetEmpty && skaterU > 0.5 ? 40 : onPoint ? 18.5 : 15.5;
      if (inFrontOfGoalLine && !badAngleNearEnd && distToNet < maxShotDist && cd <= 0 && !hasOffsideTeammate) {
        // Quick ray-circle check so AI avoids blasting shots straight into a nearby modifier obstacle
        let blockedByProp = false;
        if (arena?.obstacles && arena.obstacles.length > 0) {
          const sdx = enemyNetX - skater.pos.x;
          const sdz = -skater.pos.z;
          const sLen = Math.hypot(sdx, sdz) || 1;
          const rx = sdx / sLen;
          const rz = sdz / sLen;
          for (let i = 0; i < arena.obstacles.length; i++) {
            const o = arena.obstacles[i];
            const tx = o.x - skater.pos.x;
            const tz = o.z - skater.pos.z;
            const proj = tx * rx + tz * rz;
            if (proj <= 0.3 || proj >= sLen) continue;
            const perp = Math.abs(tx * -rz + tz * rx);
            if (perp < o.radius + 0.32) {
              blockedByProp = true;
              break;
            }
          }
        }
        let shootRate = distToNet < 9 ? 2.6 * aggro : (onPoint ? 1.25 : 1.05) * aggro;
        if (state.manpower > 0) shootRate *= 1.5;
        if (state.enemyNetEmpty) shootRate = 4;
        // Shooting into shin pads starts a rush the other way
        if (laneTraffic > 0) shootRate *= distToNet < 6 ? 0.7 : 0.35;
        else if (distToNet < 13) shootRate *= 1.5;
        if (!blockedByProp && Math.random() < 1 - Math.exp(-delta * shootRate)) {
          dec.moveX = enemyNetX - skater.pos.x;
          // Higher difficulties pick corners more tightly instead of firing dead center
          const cornerBias = skater.pos.z >= 0 ? -0.58 : 0.58;
          const spread = difficulty === 'legend' ? 0.35 : difficulty === 'pro' ? 0.85 : 1.4;
          dec.moveZ = cornerBias + (Math.random() - 0.5) * spread - skater.pos.z;
          dec.shoot = true;
          dec.slapShot = distToNet > 10.5 && closestOppDist > (onPoint ? 2.2 : 3.2);
          this.thinkCooldowns.set(skater.id, 0.55);
          return dec;
        }
      }

      // Passing decision if pressured or teammate has a cleaner lane ahead
      // Settle the puck before moving it again, unless a checker is right there
      const quick = state.manpower > 0 && settledInZone ? 0.65 : 1;
      const settled = puck.heldTimer > (closestOppDist < 2.2 ? 0.45 : closestOppDist < 3.6 ? 0.9 : 1.3) * quick;
      const ownDanger = this.scoringDanger(skater, enemyNetX);
      if (cd <= 0 && settled && (closestOppDist < 3.0 || delayingEntryForOffside || Math.random() < 1 - Math.exp(-delta * (settledInZone ? 0.8 : 0.45) * aggro))) {
        let bestMate: Skater | null = null;
        let bestScore = -999;
        for (const mate of teammates) {
          if (mate.id === skater.id || mate.inPenaltyBox || mate.knockdownTimer > 0 || mate.stunTimer > 0) continue;
          // Never pass into an offside teammate when offsides are ruled!
          if (
            offside.offsidesEnabled &&
            !offside.puckInAttackZone &&
            isSkaterInAttackZone(mate.pos.x, skater.side)
          ) {
            continue;
          }
          const pdx = mate.pos.x - skater.pos.x;
          const pdz = mate.pos.z - skater.pos.z;
          const forwardGain = pdx * attackDir;
          const dMate = Math.hypot(pdx, pdz);
          // Once set up in the zone the puck must not come back out over the line
          if (settledInZone && mate.pos.x * attackDir < blueLineX + 0.8) continue;
          if (dMate < 4 || dMate > 26) continue;

          // Penalize blocked pass lanes & tightly covered receivers
          const lenSq = Math.max(0.01, pdx * pdx + pdz * pdz);
          let lanePenalty = 0;
          let receiverCovered = false;
          let receiverSpace = 6;
          for (const opp of opponents) {
            if (opp.inPenaltyBox || opp.knockdownTimer > 0) continue;
            const dRec = Math.hypot(opp.pos.x - mate.pos.x, opp.pos.z - mate.pos.z);
            if (dRec < 2.4) receiverCovered = true;
            receiverSpace = Math.min(receiverSpace, dRec);
            const tProj = THREE.MathUtils.clamp(
              ((opp.pos.x - skater.pos.x) * pdx + (opp.pos.z - skater.pos.z) * pdz) / lenSq,
              0.08,
              0.92
            );
            const cx = skater.pos.x + pdx * tProj;
            const cz = skater.pos.z + pdz * tProj;
            const dLine = Math.hypot(opp.pos.x - cx, opp.pos.z - cz);
            if (dLine < 1.35) lanePenalty += 14;
            else if (dLine < 2.1) lanePenalty += 4;
          }
          const score = settledInZone
            ? // In the zone a pass is worth the better shot or the extra room it buys
              (this.scoringDanger(mate, enemyNetX) - ownDanger) * 0.8 +
              receiverSpace * 1.1 -
              dMate * 0.12 -
              lanePenalty -
              (receiverCovered ? 5 : 0)
            : forwardGain * 1.4 -
              Math.abs(mate.pos.z) * 0.25 -
              dMate * 0.2 -
              lanePenalty -
              (receiverCovered ? 4.5 : 0);
          const minGain = settledInZone ? -99 : delayingEntryForOffside ? -10 : skaterU < -blueLineX ? -5 : -2;
          if (score > bestScore && forwardGain > minGain) {
            bestScore = score;
            bestMate = mate;
          }
        }
        if (bestMate && ((closestOppDist < 3.0 && bestScore > (settledInZone ? -2 : -9)) || delayingEntryForOffside || bestScore > (settledInZone ? (state.manpower > 0 ? 3 : 4.6) : 4.5))) {
          dec.passTo = bestMate;
          dec.saucerPass = closestOppDist < 2.8;
          this.thinkCooldowns.set(skater.id, 0.5);
          // Brief give-and-go cut forward into open ice after releasing a pass!
          if (!delayingEntryForOffside) {
            this.giveAndGoTimers.set(skater.id, 1.15);
          }
          return dec;
        }
      }

      // Nothing open: clear it on the penalty kill, or dump it deep past a set blue line
      if (cd <= 0 && settled && !delayingEntryForOffside) {
        const clearing = state.manpower < 0 && skaterU < 0 && closestOppDist < 5;
        const facingWall =
          skaterU > 0.6 &&
          skaterU < blueLineX + 0.6 &&
          !settledInZone &&
          this.countDefendersAhead(skater, attackDir, opponents) >= 2;
        if (clearing || (facingWall && Math.random() < 1 - Math.exp(-delta * 1.6))) {
          dec.dumpTo = {
            x: attackDir * 27,
            z: clearing ? Math.sign(skater.pos.z || 1) * 10.5 : -Math.sign(skater.pos.z || 1) * 10,
          };
          this.thinkCooldowns.set(skater.id, 0.6);
          return dec;
        }
      }

      // Perform a trick / deke when defender closes in head-on (delta-scaled)!
      if (closestOpp && closestOppDist < 3.1 && skater.trickCooldown <= 0 && Math.random() < 1 - Math.exp(-delta * 1.1 * aggro)) {
        dec.trick = true;
        this.thinkCooldowns.set(skater.id, 0.45);
      }

      // If a teammate is still offside inside the attacking zone, curl along the blue line to let them tag up!
      if (delayingEntryForOffside && closestOppDist > 2.6) {
        const holdX = attackDir * (blueLineX - 2.3);
        const targetZ =
          closestOpp && closestOppDist < 5.5
            ? THREE.MathUtils.clamp(skater.pos.z + (skater.pos.z >= closestOpp.pos.z ? 4.5 : -4.5), -10.5, 10.5)
            : skater.pos.z >= 0
              ? -5.5
              : 5.5;
        const dx = holdX - skater.pos.x;
        const dz = targetZ - skater.pos.z;
        const d = Math.hypot(dx, dz) || 1;
        dec.moveX = dx / d;
        dec.moveZ = dz / d;
        dec.sprint = false;
        return applyArenaAvoid(dec);
      }

      // Drive smoothly toward the slot while weaving slightly away from nearest defender
      let aimX = enemyNetX - attackDir * 5.2;
      let aimZ = THREE.MathUtils.clamp(skater.pos.z * 0.65, -4.5, 4.5);
      if (closestOpp && closestOppDist < 5.0) {
        const evadeZ = skater.pos.z >= closestOpp.pos.z ? 3.5 : -3.5;
        aimZ = THREE.MathUtils.clamp(aimZ + evadeZ, -10.5, 10.5);
      }
      if (onPoint) {
        // Walk the blue line toward the middle to open a shooting lane
        aimX = attackDir * (blueLineX + 3.2);
        aimZ = laneTraffic > 0 ? -Math.sign(skater.pos.z || 1) * 5 : skater.pos.z * 0.3;
      } else if (settledInZone && closestOpp && closestOppDist < 3.4 && Math.abs(skater.pos.z) > 3) {
        // Middle is closed: protect the puck and cycle down the wall and back up
        const wall = Math.sign(skater.pos.z);
        let low = this.cyclingLow.get(skater.id) ?? skaterU < 18;
        if (skaterU > 23) low = false;
        else if (skaterU < 14) low = true;
        this.cyclingLow.set(skater.id, low);
        aimX = attackDir * (low ? 24.5 : 12.5);
        aimZ = wall * (low ? 9 : 8.5);
      }
      const dx = aimX - skater.pos.x;
      const dz = aimZ - skater.pos.z;
      const d = Math.hypot(dx, dz) || 1;
      dec.moveX = dx / d;
      dec.moveZ = dz / d;
      dec.sprint = difficulty === 'legend' && distToNet > 18 && skater.stamina > 0.45;
      return applyArenaAvoid(dec);
    }

    // 1b. IMMEDIATE TAG-UP WHEN ALREADY INSIDE ATTACKING ZONE WHILE OFFSIDE RISK IS ACTIVE
    if (needOffsideGuard && skaterU > blueLineX - 0.15) {
      const targetX = attackDir * tagUpTargetU;
      let targetZ = skater.pos.z;
      // On delayed offside, steer around the loose puck so we don't accidentally touch it while tagging up
      if (offside.delayedOffsideActive) {
        const dPuck = Math.hypot(puck.pos.x - skater.pos.x, puck.pos.z - skater.pos.z);
        if (dPuck < 3.6) {
          const dodgeDir = skater.pos.z >= puck.pos.z ? 1 : -1;
          targetZ = THREE.MathUtils.clamp(skater.pos.z + dodgeDir * 2.8, -11.5, 11.5);
        }
      }
      const dx = targetX - skater.pos.x;
      const dz = targetZ - skater.pos.z;
      const d = Math.hypot(dx, dz) || 1;
      dec.moveX = dx / d;
      dec.moveZ = dz / d;
      dec.sprint =
        (offside.delayedOffsideActive || teamHasPuck || skaterU > blueLineX + 2.2) &&
        skater.stamina > 0.22;
      return dec;
    }

    // 2. CHASING LOOSE PUCK OR FORECHECKING OPPONENT CARRIER
    const canChasePuck = !(offside.offsidesEnabled && offside.delayedOffsideActive);
    const shouldChase = canChasePuck && !teamHasPuck && this.tactics.isLead(skater);

    if (shouldChase) {
      let leadX = puck.pos.x + puck.vel.x * 0.16;
      const leadZ = puck.pos.z + puck.vel.z * 0.16;
      // When offsides are enabled and puck hasn't entered attacking zone, don't race ahead of the blue line!
      if (needOffsideGuard && leadX * attackDir > blueLineX - 0.8) {
        leadX = attackDir * (blueLineX - 0.8);
      }
      const dx = leadX - skater.pos.x;
      const dz = leadZ - skater.pos.z;
      const d = Math.hypot(dx, dz) || 1;
      dec.moveX = dx / d;
      dec.moveZ = dz / d;
      dec.sprint = d > (difficulty === 'legend' ? 6 : difficulty === 'pro' ? 9 : 13) && skater.stamina > 0.5;

      // Defensive combat if an opponent holds the puck nearby (frame-rate independent & toned down!)
      const safeForForwardLunge = !needOffsideGuard || skaterU < blueLineX - 2.4;
      if (puck.owner && puck.owner.side !== skater.side && cd <= 0) {
        const checkDiff = difficulty === 'legend' ? 0.85 : difficulty === 'pro' ? 0.5 : 0.25;
        const checkRatePerSec = (0.22 + skater.spec.stats.checking * 0.045) * checkDiff;
        const pokeRatePerSec = 0.65 * aggro;
        const skillRatePerSec = 0.32 * aggro;

        if (
          safeForForwardLunge &&
          d < 1.95 &&
          skater.checkCooldown <= 0 &&
          Math.random() < checkRatePerSec * delta
        ) {
          dec.check = true;
          this.thinkCooldowns.set(skater.id, difficulty === 'rookie' ? 3.2 : difficulty === 'pro' ? 2.4 : 1.7);
        } else if (d < 2.0 && skater.pokeCooldown <= 0 && Math.random() < pokeRatePerSec * delta) {
          dec.poke = true;
          dec.sweepTrip = skater.team.factionType === 'troll' ? Math.random() < 0.2 : Math.random() < 0.06;
          this.thinkCooldowns.set(skater.id, 1.35);
        } else if (
          safeForForwardLunge &&
          d < 4.8 &&
          skater.skillCooldown <= 0 &&
          ['lasso_puck_snatch', 'slime_lash_steal', 'jingle_bell_ring', 'sauna_loyly_burst', 'valkyrie_shock_check', 'stag_rush', 'avalanche_slam', 'mucus_splat', 'molasses_glaze'].includes(
            skater.spec.skill.id
          ) &&
          Math.random() < skillRatePerSec * delta
        ) {
          dec.useSkill = true;
          this.thinkCooldowns.set(skater.id, 2.2);
        }
      }
      return applyArenaAvoid(applyBlueLineSafetyGuard(dec));
    }

    // 3. FORMATION SLOT from the team's current system, plus a burst forward right after a give-and-go pass
    const ggActive = (this.giveAndGoTimers.get(skater.id) ?? 0) > 0 && teamHasPuck;
    if (!this.tactics.getTarget(skater, opponents, this.anchor)) {
      this.anchor.x = puck.pos.x - attackDir * 7;
      this.anchor.z = 0;
    }
    let anchorX = this.anchor.x;
    const anchorZ = this.anchor.z;
    if (ggActive && skaterU < blueLineX) {
      anchorX = THREE.MathUtils.clamp(skater.pos.x + attackDir * 6.0, -22, 22.5);
    }

    // Hold the attacking blue line until the puck enters the zone (or delayed offside clears)!
    if (needOffsideGuard && anchorX * attackDir > safeHoldU) {
      anchorX = attackDir * safeHoldU;
    }

    let dx = anchorX - skater.pos.x;
    let dz = anchorZ - skater.pos.z;
    // Lightweight teammate spacing repulsion so off-ball players keep crisp passing triangles
    for (const mate of teammates) {
      if (mate.id === skater.id || mate.inPenaltyBox) continue;
      const sx = skater.pos.x - mate.pos.x;
      const sz = skater.pos.z - mate.pos.z;
      const sd = Math.hypot(sx, sz);
      if (sd < 3.4 && sd > 0.05) {
        const push = (1 - sd / 3.4) * 2.2;
        dx += (sx / sd) * push;
        dz += (sz / sd) * push;
      }
    }

    const dist = Math.hypot(dx, dz);
    if (dist > 1.05) {
      dec.moveX = dx / dist;
      dec.moveZ = dz / dist;
      // Hurry back on defense; join the attack only with gas in the tank
      const recovering = enemyHasPuck && anchorX * attackDir < skaterU - 3;
      const joining = teamHasPuck && dist > 8 && anchorX * attackDir > skaterU;
      dec.sprint =
        (ggActive && skater.stamina > 0.4) ||
        (recovering && skater.stamina > 0.26) ||
        (joining && skater.stamina > 0.45);
    }

    return applyArenaAvoid(applyBlueLineSafetyGuard(dec));
  }

  /** Opponents standing in the way of a shot from `skater` to the middle of the net. */
  private countLaneTraffic(skater: Skater, netX: number, opponents: Skater[]): number {
    const dx = netX - skater.pos.x;
    const dz = -skater.pos.z;
    const len = Math.hypot(dx, dz) || 1;
    let count = 0;
    for (const opp of opponents) {
      if (opp.inPenaltyBox || opp.knockdownTimer > 0) continue;
      const along = ((opp.pos.x - skater.pos.x) * dx + (opp.pos.z - skater.pos.z) * dz) / len;
      if (along < 0.6 || along > len - 0.5) continue;
      const off = Math.abs((opp.pos.x - skater.pos.x) * dz - (opp.pos.z - skater.pos.z) * dx) / len;
      if (off < 0.75) count++;
    }
    return count;
  }

  private countDefendersAhead(skater: Skater, attackDir: number, opponents: Skater[]): number {
    let count = 0;
    for (const opp of opponents) {
      if (opp.inPenaltyBox || opp.knockdownTimer > 0) continue;
      const ahead = (opp.pos.x - skater.pos.x) * attackDir;
      if (ahead > 0 && ahead < 8 && Math.abs(opp.pos.z - skater.pos.z) < 5.5) count++;
    }
    return count;
  }

  /** 0..14: how dangerous a shot from here would be, from distance and angle. */
  private scoringDanger(skater: Skater, netX: number): number {
    const depth = Math.abs(netX - skater.pos.x);
    const dist = Math.hypot(depth, skater.pos.z);
    const angle = depth / Math.max(dist, 0.1);
    return Math.max(0, 16 - dist) * angle;
  }
}
