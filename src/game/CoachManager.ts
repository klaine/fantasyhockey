import * as THREE from 'three';
import { RINK_DIMENSIONS } from '../config/settings';
import type { CoachSpellSpec, TeamSpec } from '../config/teams';
import { buildCoachRig, type ArticulatedRig } from '../visuals/CharacterBuilder';

export interface ActiveTeamAura {
  speedBonus: number;
  passSpeedBonus: number;
  shotPowerBonus: number;
  auroraCurveActive: boolean;
  knockdownImmune: boolean;
  windForceX: number;
}

interface CoachActor {
  side: 'home' | 'away';
  team: TeamSpec;
  meter: number; // 0..100
  castAnimTimer: number;
  rig: ArticulatedRig;
  activeSpells: Map<string, number>;
}

export class CoachManager {
  public readonly group = new THREE.Group();
  private home!: CoachActor;
  private away!: CoachActor;

  public auroraBoostAmount = 0; // feeds directly into auroraShader & Lighting!
  public snowBoostAmount = 0;   // feeds into snowfall intensity during Arctic Tailwind!

  public setupTeams(homeTeam: TeamSpec, awayTeam: TeamSpec): void {
    if (this.home) this.home.rig.mixer.uncacheRoot(this.home.rig.modelRoot);
    if (this.away) this.away.rig.mixer.uncacheRoot(this.away.rig.modelRoot);
    this.group.clear();
    const northBenchZ = -(RINK_DIMENSIONS.width / 2) - 0.78; // right at the north dasher boards overlooking the ice

    const homeRig = buildCoachRig(homeTeam.coach, homeTeam);
    homeRig.root.position.set(-8.8, 0.24, northBenchZ);
    homeRig.root.rotation.y = 0; // face south (+Z) onto ice
    this.group.add(homeRig.root);

    const awayRig = buildCoachRig(awayTeam.coach, awayTeam);
    awayRig.root.position.set(8.8, 0.24, northBenchZ);
    awayRig.root.rotation.y = 0;
    this.group.add(awayRig.root);

    this.home = {
      side: 'home',
      team: homeTeam,
      meter: 30,
      castAnimTimer: 0,
      rig: homeRig,
      activeSpells: new Map(),
    };
    this.away = {
      side: 'away',
      team: awayTeam,
      meter: 30,
      castAnimTimer: 0,
      rig: awayRig,
      activeSpells: new Map(),
    };
    this.auroraBoostAmount = 0;
    this.snowBoostAmount = 0;
  }

  public addMeter(side: 'home' | 'away', amount: number): void {
    const actor = side === 'home' ? this.home : this.away;
    if (!actor) return;
    actor.meter = Math.min(100, actor.meter + amount);
  }

  public getMeter(side: 'home' | 'away'): number {
    return (side === 'home' ? this.home : this.away)?.meter ?? 0;
  }

  public getActiveDrumbeatSide(): 'home' | 'away' | null {
    if ((this.home?.activeSpells.get('drumbeat_cadence') ?? 0) > 0) return 'home';
    if ((this.away?.activeSpells.get('drumbeat_cadence') ?? 0) > 0) return 'away';
    return null;
  }

  public isAuroraSurgeActive(): boolean {
    return (
      (this.home?.activeSpells.get('aurora_borealis_surge') ?? 0) > 0 ||
      (this.away?.activeSpells.get('aurora_borealis_surge') ?? 0) > 0
    );
  }

  public tryCastSpell(side: 'home' | 'away', tier: 1 | 2 | 3): CoachSpellSpec | null {
    const actor = side === 'home' ? this.home : this.away;
    if (!actor) return null;
    const spell = actor.team.coach.spells[tier - 1];
    if (!spell || actor.meter < spell.cost) return null;

    actor.meter = Math.max(0, actor.meter - spell.cost);
    actor.castAnimTimer = 1.8;
    actor.activeSpells.set(spell.id, spell.durationSec);
    return spell;
  }

  public getTeamAura(side: 'home' | 'away'): ActiveTeamAura {
    const actor = side === 'home' ? this.home : this.away;
    const opp = side === 'home' ? this.away : this.home;
    const aura: ActiveTeamAura = {
      speedBonus: 1.0,
      passSpeedBonus: 1.0,
      shotPowerBonus: 1.0,
      auroraCurveActive: false,
      knockdownImmune: false,
      windForceX: 0,
    };
    if (!actor || !opp) return aura;

    if ((actor.activeSpells.get('sauna_steam_aura') ?? 0) > 0) {
      aura.speedBonus *= 1.22;
    }
    if ((actor.activeSpells.get('horn_of_pohjola') ?? 0) > 0) {
      aura.shotPowerBonus *= 1.32;
      aura.knockdownImmune = true;
    }
    if ((actor.activeSpells.get('drumbeat_cadence') ?? 0) > 0) {
      aura.passSpeedBonus *= 1.35;
    }
    if ((actor.activeSpells.get('aurora_borealis_surge') ?? 0) > 0) {
      aura.auroraCurveActive = true;
    }

    // Arctic Tailwind blows toward opponent net!
    if ((this.home.activeSpells.get('arctic_tailwind') ?? 0) > 0) {
      aura.windForceX += 7.5;
    }
    if ((this.away.activeSpells.get('arctic_tailwind') ?? 0) > 0) {
      aura.windForceX -= 7.5;
    }

    return aura;
  }

  public update(delta: number, _elapsed: number, tickGameplay = true): void {
    let auroraTarget = 0;
    let snowTarget = 0;

    for (const actor of [this.home, this.away]) {
      if (!actor) continue;
      if (tickGameplay) {
        // Gentle passive meter trickle so matches always feel lively
        actor.meter = Math.min(100, actor.meter + delta * 2.1);

        for (const [id, rem] of actor.activeSpells.entries()) {
          const next = rem - delta;
          if (next <= 0) actor.activeSpells.delete(id);
          else actor.activeSpells.set(id, next);
        }
      }

      if ((actor.activeSpells.get('aurora_borealis_surge') ?? 0) > 0) {
        auroraTarget = 1.45;
      }
      if ((actor.activeSpells.get('arctic_tailwind') ?? 0) > 0) {
        snowTarget = 0.85;
      }

      // Expressive Rinkside Coach Skeletal Animation!
      const auraMat = actor.rig.auraMesh.material as THREE.MeshBasicMaterial;
      if (actor.castAnimTimer > 0) {
        if (tickGameplay) {
          actor.castAnimTimer = Math.max(0, actor.castAnimTimer - delta);
        }
        actor.rig.setAnimState('coach_cast');
        auraMat.opacity = 0.72;
        actor.rig.auraMesh.rotation.z += delta * 3.5;
      } else {
        actor.rig.setAnimState('coach_idle');
        auraMat.opacity = 0;
      }
      actor.rig.updateAnimation(delta, false);
    }

    this.auroraBoostAmount = THREE.MathUtils.lerp(this.auroraBoostAmount, auroraTarget, delta * 2.2);
    this.snowBoostAmount = THREE.MathUtils.lerp(this.snowBoostAmount, snowTarget, delta * 2.2);
  }

  private savedLiveAuroraBoost: number | null = null;
  private savedLiveSnowBoost: number | null = null;

  public getReplayState(): {
    homeCast: boolean;
    awayCast: boolean;
    auroraBoost: number;
    snowBoost: number;
  } {
    return {
      homeCast: (this.home?.castAnimTimer ?? 0) > 0,
      awayCast: (this.away?.castAnimTimer ?? 0) > 0,
      auroraBoost: this.auroraBoostAmount,
      snowBoost: this.snowBoostAmount,
    };
  }

  public applyReplayState(
    homeCast: boolean,
    awayCast: boolean,
    auroraBoost: number,
    snowBoost: number,
    animDelta: number
  ): void {
    if (this.savedLiveAuroraBoost === null) {
      this.savedLiveAuroraBoost = this.auroraBoostAmount;
      this.savedLiveSnowBoost = this.snowBoostAmount;
    }
    this.auroraBoostAmount = auroraBoost;
    this.snowBoostAmount = snowBoost;

    const pairs: Array<[CoachActor | undefined, boolean]> = [
      [this.home, homeCast],
      [this.away, awayCast],
    ];
    for (const [actor, casting] of pairs) {
      if (!actor) continue;
      const auraMat = actor.rig.auraMesh.material as THREE.MeshBasicMaterial;
      if (casting) {
        actor.rig.setAnimState('coach_cast');
        auraMat.opacity = 0.72;
        actor.rig.auraMesh.visible = true;
        if (animDelta > 0) actor.rig.auraMesh.rotation.z += animDelta * 3.5;
      } else {
        actor.rig.setAnimState('coach_idle');
        auraMat.opacity = 0;
        actor.rig.auraMesh.visible = false;
      }
      actor.rig.updateAnimation(animDelta, false);
    }
  }

  public restoreLiveState(): void {
    if (this.savedLiveAuroraBoost !== null) {
      this.auroraBoostAmount = this.savedLiveAuroraBoost;
      this.snowBoostAmount = this.savedLiveSnowBoost ?? 0;
      this.savedLiveAuroraBoost = null;
      this.savedLiveSnowBoost = null;
    }
    for (const actor of [this.home, this.away]) {
      if (!actor) continue;
      const auraMat = actor.rig.auraMesh.material as THREE.MeshBasicMaterial;
      const casting = actor.castAnimTimer > 0;
      actor.rig.setAnimState(casting ? 'coach_cast' : 'coach_idle');
      auraMat.opacity = casting ? 0.72 : 0;
      actor.rig.auraMesh.visible = casting;
      actor.rig.updateAnimation(0, false);
    }
  }
}
