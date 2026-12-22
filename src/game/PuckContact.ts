import * as THREE from 'three';
import { RINK_DIMENSIONS } from '../config/settings';
import { getGoalLineX } from './Physics';
import type { Puck } from './Puck';
import type { Skater } from './Skater';

/** Above this speed a loose puck can bounce off a stick instead of settling on it. */
const ALWAYS_CLEAN_SPEED = 9;
/** Only pucks still travelling at least this fast are blocked or tipped; slower ones are simply picked up. */
const MIN_TRAFFIC_SPEED = 11;

/** How much closer an unplanned puck must come to the blade than to the body to be gathered. */
export const LOOSE_BLADE_MARGIN = 0.6;
/** An approaching puck counts as on the stick once it is this close to the blade (m). */
export const STICK_ON_PUCK = 0.5;

const blade = new THREE.Vector3();

export type ReceptionKind = 'target' | 'friendly' | 'loose';

/** How far a skater can gather a puck nobody passed to them: generous when it is slow, a stick blade when it is hot. */
export function looseReach(puckSpeed: number): number {
  return THREE.MathUtils.lerp(1.32, 0.74, THREE.MathUtils.smoothstep(puckSpeed, 8, 20));
}

/** Probability (0..1) that `skater` controls the puck cleanly on contact, from speed, body angle and skill. */
export function cleanReceptionChance(
  skater: Skater,
  puckVel: THREE.Vector3,
  kind: ReceptionKind,
  isHuman: boolean
): number {
  const relX = puckVel.x - skater.vel.x * 0.6;
  const relZ = puckVel.z - skater.vel.z * 0.6;
  const rel = Math.hypot(relX, relZ);
  if (rel < ALWAYS_CLEAN_SPEED) return 1;

  const hands = (skater.spec.stats.passing + skater.spec.stats.trickiness) / 20;
  let limit = 9.5 + hands * 7.5 + (kind === 'target' ? 5.5 : kind === 'friendly' ? 2.5 : 0) + (isHuman ? 2 : 0);
  // Facing the puck is easy; taking it off the back skate is not
  const facing = -(relX * Math.sin(skater.yaw) + relZ * Math.cos(skater.yaw)) / rel;
  limit *= THREE.MathUtils.lerp(0.72, 1.05, THREE.MathUtils.smoothstep(facing, -0.7, 0.5));
  limit *= 0.86 + 0.14 * skater.stamina;
  return THREE.MathUtils.clamp(1 - (rel - limit) / 9, 0.08, 1);
}

/** The puck hops off the blade: most of its speed dies and it spills near the skater, up for grabs. */
export function applyBobble(puck: Puck, skater: Skater): void {
  const speed = Math.hypot(puck.vel.x, puck.vel.z) || 1;
  const side = Math.random() < 0.5 ? -1 : 1;
  const spill = (1.6 + Math.random() * 2.2) * side;
  const nx = puck.vel.x / speed;
  const nz = puck.vel.z / speed;
  const vx = skater.vel.x * 0.7 + puck.vel.x * 0.2 - nz * spill;
  const vz = skater.vel.z * 0.7 + puck.vel.z * 0.2 + nx * spill;
  puck.deflect(vx, 0.7, vz, skater.side, skater.id);
  puck.shotTimer = 0;
  puck.pickupCooldown = 0.1;
  puck.fumbledById = skater.id;
  puck.fumbledTimer = 0.32;
}

export interface TrafficContact {
  kind: 'block' | 'tip' | 'stick';
  skater: Skater;
  shooterSide: 'home' | 'away' | null;
  x: number;
  z: number;
}

/**
 * Tests a shot's path during this step (`start` -> puck.pos) against every body and blade in the lane.
 * Each skater gets one chance per flight. Applies the deflection and returns the first contact, or null.
 */
export function resolveShotTraffic(puck: Puck, start: THREE.Vector3, skaters: Skater[]): TrafficContact | null {
  if (puck.owner || puck.shotTimer <= 0 || puck.crackerBlast || puck.cometTimer > 0) return null;
  const vx = puck.vel.x;
  const vz = puck.vel.z;
  const speed = Math.hypot(vx, vz);
  if (speed < MIN_TRAFFIC_SPEED) return null;

  const abx = puck.pos.x - start.x;
  const abz = puck.pos.z - start.z;
  const lenSq = abx * abx + abz * abz;
  if (lenSq < 1e-6) return null;

  let hit: Skater | null = null;
  let hitT = Infinity;
  let hitKind: TrafficContact['kind'] = 'block';

  for (const s of skaters) {
    if (s.inPenaltyBox || s.id === puck.lastShooterId || s.owlLeapTimer > 0) continue;
    if (puck.contactedIds.has(s.id)) continue;
    const mate = s.side === puck.lastTouchSide;

    const t = THREE.MathUtils.clamp(((s.pos.x - start.x) * abx + (s.pos.z - start.z) * abz) / lenSq, 0, 1);
    const y = THREE.MathUtils.lerp(start.y, puck.pos.y, t) - RINK_DIMENSIONS.iceY;
    const bodyDist = Math.hypot(start.x + abx * t - s.pos.x, start.z + abz * t - s.pos.z);
    const bodyTop = s.knockdownTimer > 0 ? 0.45 : 1.5 * s.spec.heightScale;
    if (bodyDist < 0.34 * s.spec.widthScale + 0.1 && y < bodyTop) {
      puck.contactedIds.add(s.id);
      // Teammates usually get out of the way; defenders usually do not
      if (Math.random() < (mate ? 0.22 : 0.85) && t < hitT) {
        hit = s;
        hitT = t;
        hitKind = 'block';
      }
      continue;
    }

    if (!s.canAct || y > 0.55) continue;
    s.getBladeWorldPosition(blade);
    const tb = THREE.MathUtils.clamp(((blade.x - start.x) * abx + (blade.z - start.z) * abz) / lenSq, 0, 1);
    const bladeDist = Math.hypot(start.x + abx * tb - blade.x, start.z + abz * tb - blade.z);
    if (bladeDist > (mate ? 0.55 : 0.36)) continue;
    puck.contactedIds.add(s.id);
    const netX = Math.sign(vx) * getGoalLineX();
    const nearNet = Math.abs(netX - s.pos.x) < 9 && Math.abs(s.pos.z) < 6;
    const chance = mate ? (nearNet ? 0.3 + s.spec.stats.trickiness * 0.045 : 0) : 0.34;
    if (Math.random() < chance && tb < hitT) {
      hit = s;
      hitT = tb;
      hitKind = mate ? 'tip' : 'stick';
    }
  }
  if (!hit) return null;

  const shooterSide = puck.lastTouchSide;
  const x = start.x + abx * hitT;
  const z = start.z + abz * hitT;
  const y = THREE.MathUtils.lerp(start.y, puck.pos.y, hitT);
  puck.pos.set(x, y, z);
  puck.prevPos.copy(puck.pos);

  if (hitKind === 'tip') {
    // Redirect toward a fresh corner: the goalie has to read the shot all over again
    const dx = Math.sign(vx) * getGoalLineX() - x;
    const dz = (Math.random() * 2 - 1) * 1.05 - z;
    const d = Math.hypot(dx, dz) || 1;
    const out = speed * 0.88;
    puck.deflect((dx / d) * out, 0.4 + Math.random() * 3, (dz / d) * out, hit.side, hit.id);
    puck.lastShooterId = hit.id;
    puck.shotTimer = 1.2;
  } else if (hitKind === 'stick') {
    const turn = (Math.random() < 0.5 ? -1 : 1) * (0.25 + Math.random() * 0.5);
    const c = Math.cos(turn) * 0.62;
    const s = Math.sin(turn) * 0.62;
    puck.deflect(vx * c - vz * s, 1.2 + Math.random() * 2, vx * s + vz * c, hit.side, hit.id);
    puck.shotTimer = 0;
  } else {
    // Off the shin pads: which side of the body it hit decides where it goes
    const nx = -vz / speed;
    const nz = vx / speed;
    const off = (x - hit.pos.x) * nx + (z - hit.pos.z) * nz;
    const lateral = THREE.MathUtils.clamp(off * 14, -5, 5) + (Math.random() - 0.5) * 3;
    const back = -0.14 * speed;
    puck.deflect((vx / speed) * back + nx * lateral, 0.9, (vz / speed) * back + nz * lateral, hit.side, hit.id);
    puck.shotTimer = 0;
    hit.vel.multiplyScalar(0.6);
  }
  puck.contactedIds.add(hit.id);
  puck.pickupCooldown = 0.12;
  return { kind: hitKind, skater: hit, shooterSide, x, z };
}

/** 0..1: how much bodies between puck and goalie hide the release from the goalie. */
export function computeScreen(puck: Puck, goaliePos: THREE.Vector3, skaters: Skater[]): number {
  const dx = goaliePos.x - puck.pos.x;
  const dz = goaliePos.z - puck.pos.z;
  const len = Math.hypot(dx, dz);
  if (len < 3 || len > 22) return 0;
  let screen = 0;
  for (const s of skaters) {
    if (s.inPenaltyBox || s.knockdownTimer > 0 || s.id === puck.owner?.id || s.id === puck.lastShooterId) continue;
    const along = ((s.pos.x - puck.pos.x) * dx + (s.pos.z - puck.pos.z) * dz) / len;
    if (along < 1 || along > len - 0.6) continue;
    const off = Math.abs((s.pos.x - puck.pos.x) * dz - (s.pos.z - puck.pos.z) * dx) / len;
    // A body close to the goalie hides far more than one close to the shooter
    screen += Math.max(0, 1 - off / 0.75) * THREE.MathUtils.lerp(0.35, 1, along / len);
  }
  return Math.min(1, screen);
}
