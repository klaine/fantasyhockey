import * as THREE from 'three';
import type { Skater } from './Skater';
import type { Puck } from './Puck';
import { getGoalLineX } from './Physics';

export interface AIDecision {
  moveX: number;
  moveZ: number;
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
}

const emptyDecision = (): AIDecision => ({
  moveX: 0,
  moveZ: 0,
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
});

export class AIController {
  private readonly thinkCooldowns = new Map<string, number>();

  public computeDecision(
    skater: Skater,
    teammates: Skater[],
    opponents: Skater[],
    puck: Puck,
    delta: number,
    difficulty: 'rookie' | 'pro' | 'legend'
  ): AIDecision {
    const dec = emptyDecision();
    if (!skater.canAct) return dec;

    const cd = Math.max(0, (this.thinkCooldowns.get(skater.id) ?? 0) - delta);
    this.thinkCooldowns.set(skater.id, cd);

    const attackDir = skater.side === 'home' ? 1 : -1; // Home shoots at +26, Away shoots at -26
    const enemyNetX = attackDir * getGoalLineX();
    const ownNetX = -attackDir * getGoalLineX();
    const hasPuck = puck.owner?.id === skater.id;
    const teamHasPuck = puck.owner?.side === skater.side;
    const aggro = difficulty === 'legend' ? 1.15 : difficulty === 'pro' ? 0.92 : 0.7;

    // 1. PUCK CARRIER LOGIC
    if (hasPuck) {
      const distToNet = Math.hypot(enemyNetX - skater.pos.x, -skater.pos.z);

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

      // Trigger offensive character skill when pressured or entering slot!
      if (skater.skillCooldown <= 0 && cd <= 0) {
        const wantSkill =
          (closestOppDist < 4.5 &&
            ['aurora_blink_deke', 'ribbon_spin_storm', 'sleigh_bell_warp', 'frost_trail_surge', 'birch_split_fake', 'sisu_rally', 'stink_cloud_shroud', 'harmonic_pulse'].includes(
              skater.spec.skill.id
            )) ||
          (distToNet < 16 &&
            ['christmas_cracker_slap', 'ricochet_boulder_slap', 'owl_swoop_onetimer'].includes(
              skater.spec.skill.id
            ));
        if (wantSkill && Math.random() < 0.45 * aggro) {
          dec.useSkill = true;
          this.thinkCooldowns.set(skater.id, 0.8);
        }
      }

      // Shooting decision when in scoring range
      if (distToNet < 15.5 && cd <= 0) {
        const shootProb = distToNet < 9 ? 0.45 * aggro : 0.16 * aggro;
        if (Math.random() < shootProb) {
          dec.moveX = enemyNetX - skater.pos.x;
          dec.moveZ = (Math.random() - 0.5) * 1.4 - skater.pos.z;
          dec.shoot = true;
          dec.slapShot = distToNet > 10.5 && closestOppDist > 3.2;
          this.thinkCooldowns.set(skater.id, 0.55);
          return dec;
        }
      }

      // Passing decision if pressured or teammate has a cleaner lane ahead
      if (cd <= 0 && (closestOppDist < 3.6 || Math.random() < 0.07 * aggro)) {
        let bestMate: Skater | null = null;
        let bestScore = -999;
        for (const mate of teammates) {
          if (mate.id === skater.id || mate.inPenaltyBox || mate.knockdownTimer > 0) continue;
          const forwardGain = (mate.pos.x - skater.pos.x) * attackDir;
          const dMate = Math.hypot(mate.pos.x - skater.pos.x, mate.pos.z - skater.pos.z);
          if (dMate < 4 || dMate > 26) continue;
          const score = forwardGain * 1.4 - Math.abs(mate.pos.z) * 0.25 - dMate * 0.2;
          if (score > bestScore && forwardGain > -2) {
            bestScore = score;
            bestMate = mate;
          }
        }
        if (bestMate && (closestOppDist < 3.4 || bestScore > 4.5)) {
          dec.passTo = bestMate;
          dec.saucerPass = closestOppDist < 2.8;
          this.thinkCooldowns.set(skater.id, 0.5);
          return dec;
        }
      }

      // Perform a trick / deke when defender closes in head-on!
      if (closestOpp && closestOppDist < 3.1 && skater.trickCooldown <= 0 && Math.random() < 0.28 * aggro) {
        dec.trick = true;
        this.thinkCooldowns.set(skater.id, 0.45);
      }

      // Drive smoothly toward the slot while weaving slightly away from nearest defender
      let aimX = enemyNetX - attackDir * 5.2;
      let aimZ = THREE.MathUtils.clamp(skater.pos.z * 0.65, -4.5, 4.5);
      if (closestOpp && closestOppDist < 5.0) {
        const evadeZ = skater.pos.z >= closestOpp.pos.z ? 3.5 : -3.5;
        aimZ = THREE.MathUtils.clamp(aimZ + evadeZ, -10.5, 10.5);
      }
      const dx = aimX - skater.pos.x;
      const dz = aimZ - skater.pos.z;
      const d = Math.hypot(dx, dz) || 1;
      dec.moveX = dx / d;
      dec.moveZ = dz / d;
      dec.sprint = difficulty === 'legend' && distToNet > 18 && skater.stamina > 0.45;
      return dec;
    }

    // 2. CHASING LOOSE PUCK OR FORECHECKING OPPONENT CARRIER
    // Determine if this skater is the closest non-penalized teammate to the puck
    let myDist = Math.hypot(puck.pos.x - skater.pos.x, puck.pos.z - skater.pos.z);
    let closerCount = 0;
    for (const mate of teammates) {
      if (mate.id === skater.id || mate.inPenaltyBox || mate.knockdownTimer > 0) continue;
      const d = Math.hypot(puck.pos.x - mate.pos.x, puck.pos.z - mate.pos.z);
      if (d < myDist) closerCount++;
    }

    const shouldChase = (!teamHasPuck && closerCount === 0) || (!puck.owner && closerCount === 0);

    if (shouldChase) {
      const leadX = puck.pos.x + puck.vel.x * 0.16;
      const leadZ = puck.pos.z + puck.vel.z * 0.16;
      const dx = leadX - skater.pos.x;
      const dz = leadZ - skater.pos.z;
      const d = Math.hypot(dx, dz) || 1;
      dec.moveX = dx / d;
      dec.moveZ = dz / d;
      dec.sprint = difficulty === 'legend' && d > 11 && skater.stamina > 0.5;

      // Defensive combat if an opponent holds the puck nearby (frame-rate independent & toned down!)
      if (puck.owner && puck.owner.side !== skater.side && cd <= 0) {
        const checkDiff = difficulty === 'legend' ? 0.85 : difficulty === 'pro' ? 0.5 : 0.25;
        const checkRatePerSec = (0.22 + skater.spec.stats.checking * 0.045) * checkDiff;
        const pokeRatePerSec = 0.65 * aggro;
        const skillRatePerSec = 0.32 * aggro;

        if (d < 1.95 && skater.checkCooldown <= 0 && Math.random() < checkRatePerSec * delta) {
          dec.check = true;
          this.thinkCooldowns.set(skater.id, difficulty === 'rookie' ? 3.2 : difficulty === 'pro' ? 2.4 : 1.7);
        } else if (d < 2.0 && skater.pokeCooldown <= 0 && Math.random() < pokeRatePerSec * delta) {
          dec.poke = true;
          dec.sweepTrip = skater.team.factionType === 'troll' ? Math.random() < 0.2 : Math.random() < 0.06;
          this.thinkCooldowns.set(skater.id, 1.35);
        } else if (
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
      return dec;
    }

    // 3. TACTICAL ROLE SUPPORT POSITIONING
    let anchorX = 0;
    let anchorZ = 0;
    const puckZoneX = THREE.MathUtils.clamp(puck.pos.x, -22, 22);

    switch (skater.spec.role) {
      case 'LD':
        anchorX = teamHasPuck
          ? THREE.MathUtils.clamp(puckZoneX - attackDir * 10, -20, 18)
          : THREE.MathUtils.clamp(ownNetX + attackDir * 9.5 + puckZoneX * 0.22, -22, 22);
        anchorZ = -6.2;
        break;
      case 'RD':
        anchorX = teamHasPuck
          ? THREE.MathUtils.clamp(puckZoneX - attackDir * 10, -20, 18)
          : THREE.MathUtils.clamp(ownNetX + attackDir * 9.5 + puckZoneX * 0.22, -22, 22);
        anchorZ = 6.2;
        break;
      case 'LW':
        anchorX = teamHasPuck
          ? THREE.MathUtils.clamp(puckZoneX + attackDir * 9.5, -22, 22.5)
          : THREE.MathUtils.clamp(puckZoneX - attackDir * 3.5, -20, 20);
        anchorZ = -8.0;
        break;
      case 'RW':
        anchorX = teamHasPuck
          ? THREE.MathUtils.clamp(puckZoneX + attackDir * 9.5, -22, 22.5)
          : THREE.MathUtils.clamp(puckZoneX - attackDir * 3.5, -20, 20);
        anchorZ = 8.0;
        break;
      case 'C':
      default:
        anchorX = teamHasPuck
          ? THREE.MathUtils.clamp(puckZoneX + attackDir * 6.5, -21, 21.5)
          : THREE.MathUtils.clamp(puckZoneX - attackDir * 5.0, -21, 21);
        anchorZ = THREE.MathUtils.clamp(-puck.pos.z * 0.4, -5.5, 5.5);
        break;
    }

    const dx = anchorX - skater.pos.x;
    const dz = anchorZ - skater.pos.z;
    const dist = Math.hypot(dx, dz);
    if (dist > 1.1) {
      dec.moveX = dx / dist;
      dec.moveZ = dz / dist;
      dec.sprint = false;
    }

    return dec;
  }
}
