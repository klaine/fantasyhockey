import * as THREE from 'three';
import { RINK_DIMENSIONS } from '../config/settings';
import type {
  MatchRinkShape,
  RinkHalfShapeSpec,
  WorldKicker,
  WorldObstacle,
} from '../config/modifiers';

export interface RinkBounceResult {
  hitBoard: boolean;
  hitGlass: boolean;
  hitPost: boolean;
  hitNet: boolean;
  impactSpeed: number;
  normalX: number;
  normalZ: number;
}

export interface ModifierObstacleHit {
  hit: boolean;
  obstacleId: string | null;
  kind: WorldObstacle['kind'] | null;
  impactSpeed: number;
  normalX: number;
  normalZ: number;
  contactX: number;
  contactZ: number;
}

export interface KickerContactResult {
  onRamp: boolean;
  rampY: number;
  triggerLaunch: boolean;
  launchVy: number;
  boostX: number;
  boostZ: number;
  kickerId: string | null;
  kickerKind: WorldKicker['kind'] | null;
}

export interface GoalCheckResult {
  scored: boolean;
  /** 'west' means puck entered west net (-26m), so East team (away/home attacking -X) scored */
  netSide: 'west' | 'east' | null;
}

const HW = RINK_DIMENSIONS.length / 2; // 30
const HH = RINK_DIMENSIONS.width / 2;  // 14
const CR = RINK_DIMENSIONS.cornerRadius; // 8.5
const GOAL_X = HW - RINK_DIMENSIONS.goalLineOffset; // 26.0
const BLUE_LINE_X = HW - RINK_DIMENSIONS.blueLineFromEnd; // 7.14
const NEUTRAL_DOT_X = BLUE_LINE_X - RINK_DIMENSIONS.neutralDotFromBlue; // 5.64
const BLUE_LINE_HALF_WIDTH = 0.16; // matches 0.32m painted blue line in AssetFactory
const SKATER_OFFSIDE_MARGIN = 0.46; // matches skater radius so trailing skate on blue line stays ONSIDE
const SKATER_TAGUP_MARGIN = 0.36; // skate touches back onto/behind the blue line
const PUCK_EXIT_HYSTERESIS = 0.35; // prevents stick-turn / lateral D-pass jitter from triggering fake re-entry
const GOAL_HALF_W = RINK_DIMENSIONS.goalWidth / 2;  // 0.915
const GOAL_H = RINK_DIMENSIONS.goalHeight;          // 1.22
const GOAL_DEPTH = RINK_DIMENSIONS.goalDepth;       // 1.12
const ICE_Y = RINK_DIMENSIONS.iceY;
let activeStickBoundShape: MatchRinkShape | undefined;

/** Sets the global rink shape used by stick anti-clipping when no explicit shape argument is passed. */
export function setStickBoundShape(shape: MatchRinkShape | null | undefined): void {
  activeStickBoundShape = shape && !shape.isStandard ? shape : undefined;
}

function smoothstep01(t: number): number {
  const c = t < 0 ? 0 : t > 1 ? 1 : t;
  return c * c * (3 - 2 * c);
}

/** Returns the shape spec governing the half containing `x` (home = x < 0, away = x >= 0). */
export function getHalfShapeSpec(x: number, shape?: MatchRinkShape): RinkHalfShapeSpec | null {
  if (!shape || shape.isStandard) return null;
  return x < 0 ? shape.home : shape.away;
}

/**
 * Computes inward side-board inset (meters >= 0) at world coordinate `x` for pinch/wave rink shapes.
 * Guaranteed 0 at x = 0 and near the corners so halves join seamlessly with no steps or snags.
 */
export function sampleSideWallInsetAtX(x: number, shape?: MatchRinkShape): number {
  if (!shape || shape.isStandard) return 0;
  const spec = x < 0 ? shape.home : shape.away;
  if (spec.kind === 'standard') return 0;

  const u = Math.abs(x);
  let inset = 0;

  if (spec.pinchDepth > 0) {
    // Smooth hourglass pinch peaking around |x| = 8.5m, tapering cleanly to 0 at x=0 and |x|=19m
    const env =
      u < 8.5
        ? smoothstep01(u / 8.5)
        : 1 - smoothstep01((u - 8.5) / 10.5);
    inset += spec.pinchDepth * env;
  }

  if (spec.waveAmp > 0 && spec.waveFreq > 0) {
    // Smooth cave-alcove undulations along the straight side wall (|x| in [0, 21.0])
    if (u < 21.0) {
      const span = 21.0;
      const env = Math.sin((u / span) * Math.PI);
      const wave = 0.5 - 0.5 * Math.cos((u / span) * Math.PI * 2 * spec.waveFreq);
      inset += spec.waveAmp * env * wave;
    }
  }

  return Math.max(0, Math.min(4.6, inset));
}

/** World half-width (positive Z distance from center line to inner side dasher board) at world X. */
export function sampleRinkHalfWidthAtX(x: number, shape?: MatchRinkShape): number {
  return HH - sampleSideWallInsetAtX(x, shape);
}

/**
 * Generates closed CCW contour points in (x, z) matching the exact analytic rink bounds.
 * Used by `Rink.ts` so visual boards, glass, garland, and ice match physics identically.
 */
export function buildRinkContourPoints(
  shape?: MatchRinkShape | null,
  extraExpand = 0
): THREE.Vector2[] {
  const hw = HW + extraExpand;
  const hh = HH + extraExpand;
  const pts: THREE.Vector2[] = [];

  const getCorner = (signX: -1 | 1) => {
    const spec = shape ? (signX < 0 ? shape.home : shape.away) : null;
    if (spec && spec.chamferSize > 0) {
      return { chamfer: Math.min(hw - 1, hh - 1, spec.chamferSize + extraExpand * 0.414), radius: 0 };
    }
    const baseR = spec ? spec.cornerRadius : CR;
    return { chamfer: 0, radius: Math.min(hw - 0.5, hh - 0.5, baseR + extraExpand) };
  };

  const east = getCorner(1);
  const west = getCorner(-1);

  const pushCorner = (
    signX: -1 | 1,
    signZ: -1 | 1,
    startAngle: number,
    endAngle: number,
    spec: { chamfer: number; radius: number }
  ) => {
    if (spec.chamfer > 0) {
      const c = spec.chamfer;
      if (signX > 0 && signZ < 0) {
        pts.push(new THREE.Vector2(hw - c, -hh), new THREE.Vector2(hw, -hh + c));
      } else if (signX > 0 && signZ > 0) {
        pts.push(new THREE.Vector2(hw, hh - c), new THREE.Vector2(hw - c, hh));
      } else if (signX < 0 && signZ > 0) {
        pts.push(new THREE.Vector2(-hw + c, hh), new THREE.Vector2(-hw, hh - c));
      } else {
        pts.push(new THREE.Vector2(-hw, -hh + c), new THREE.Vector2(-hw + c, -hh));
      }
      return;
    }
    const r = spec.radius;
    const cx = signX * (hw - r);
    const cz = signZ * (hh - r);
    const segs = 22;
    for (let i = 0; i <= segs; i++) {
      const a = startAngle + ((endAngle - startAngle) * i) / segs;
      pts.push(new THREE.Vector2(cx + Math.cos(a) * r, cz + Math.sin(a) * r));
    }
  };

  const sampleSide = (x0: number, x1: number, signZ: -1 | 1) => {
    const steps = 44;
    for (let i = 1; i < steps; i++) {
      const x = x0 + ((x1 - x0) * i) / steps;
      const inset = shape ? sampleSideWallInsetAtX(x, shape) : 0;
      pts.push(new THREE.Vector2(x, signZ * (hh - inset)));
    }
  };

  const westX = west.chamfer > 0 ? -hw + west.chamfer : -hw + west.radius;
  const eastX = east.chamfer > 0 ? hw - east.chamfer : hw - east.radius;

  // Walk CCW in (x, z): North edge (-Z) -> East end -> South edge (+Z) -> West end
  sampleSide(westX, eastX, -1);
  pushCorner(1, -1, -Math.PI / 2, 0, east);
  pushCorner(1, 1, 0, Math.PI / 2, east);
  sampleSide(eastX, westX, 1);
  pushCorner(-1, 1, Math.PI / 2, Math.PI, west);
  pushCorner(-1, -1, Math.PI, Math.PI * 1.5, west);

  return pts;
}

/**
 * Keeps a circle of `radius` inside the rink (standard 60m×28m rounded rectangle, or morphed half-shapes).
 * Reflects velocity with restitution `restitution` and reports impact speed & surface normal.
 */
export function resolveRinkBounds(
  pos: THREE.Vector3,
  vel: THREE.Vector3,
  radius: number,
  restitution: number,
  isPuck = false,
  shape?: MatchRinkShape
): RinkBounceResult {
  const res: RinkBounceResult = {
    hitBoard: false,
    hitGlass: false,
    hitPost: false,
    hitNet: false,
    impactSpeed: 0,
    normalX: 0,
    normalZ: 0,
  };

  const halfSpec = getHalfShapeSpec(pos.x, shape);
  const restScale = halfSpec ? halfSpec.restitutionMult : 1.0;
  const effRest = Math.min(isPuck ? 1.16 : 0.9, restitution * (isPuck ? restScale : 0.5 + 0.5 * restScale));
  const tangentBoost = halfSpec ? halfSpec.tangentBoost : 0;

  const applyBounce = (nx: number, nz: number) => {
    const vn = vel.x * nx + vel.z * nz;
    if (vn < 0) {
      res.impactSpeed = Math.max(res.impactSpeed, -vn);
      vel.x -= (1 + effRest) * vn * nx;
      vel.z -= (1 + effRest) * vn * nz;
      if (tangentBoost > 0 && isPuck) {
        // Subtle tangential rail boost for Toy-Track Oval / Aurora Pinch / Pinball Corners
        const tx = -nz;
        const tz = nx;
        const vt = vel.x * tx + vel.z * tz;
        vel.x += tx * vt * tangentBoost * 0.25;
        vel.z += tz * vt * tangentBoost * 0.25;
      }
      res.hitBoard = true;
      res.hitGlass = isPuck && pos.y > ICE_Y + RINK_DIMENSIONS.boardHeight;
      res.normalX = nx;
      res.normalZ = nz;
    }
  };

  const chamfer = halfSpec && halfSpec.chamferSize > 0 ? halfSpec.chamferSize : 0;
  const cornerR = halfSpec ? (chamfer > 0 ? 0 : halfSpec.cornerRadius) : CR;
  const maxX = HW - radius;

  // 1. Check chamfered corners (Nordic Viking Pinball Corners)
  if (chamfer > 0) {
    const sx = pos.x < 0 ? -1 : 1;
    const sz = pos.z < 0 ? -1 : 1;
    const ax = sx * (HW - chamfer);
    const az = sz * HH;
    // Outward diagonal normal pointing into corner void is (sx, sz)/sqrt(2), inward is (-sx, -sz)/sqrt(2)
    const invS2 = 0.70710678;
    const distPast = (pos.x - ax) * (sx * invS2) + (pos.z - az) * (sz * invS2);
    if (distPast > -radius) {
      // Only apply inside the corner region
      if (Math.abs(pos.x) > HW - chamfer - radius && Math.abs(pos.z) > HH - chamfer - radius) {
        const push = distPast + radius;
        const nx = -sx * invS2;
        const nz = -sz * invS2;
        pos.x += nx * push;
        pos.z += nz * push;
        applyBounce(nx, nz);
      }
    }
  } else {
    // 2. Rounded quarter-circle corners (standard 8.5m, Toy-Track Oval 13m, Cave 7.8m)
    const innerX = HW - cornerR;
    const innerZ = HH - cornerR;
    const maxR = Math.max(0.2, cornerR - radius);
    if (Math.abs(pos.x) > innerX && Math.abs(pos.z) > innerZ) {
      const cx = Math.sign(pos.x) * innerX;
      const cz = Math.sign(pos.z) * innerZ;
      const dx = pos.x - cx;
      const dz = pos.z - cz;
      const dist = Math.hypot(dx, dz);
      if (dist > maxR && dist > 1e-5) {
        const nx = -dx / dist;
        const nz = -dz / dist;
        pos.x = cx - nx * maxR;
        pos.z = cz - nz * maxR;
        applyBounce(nx, nz);
      }
    }
  }

  // 3. Straight end boards (±X)
  if (pos.x > maxX) {
    pos.x = maxX;
    applyBounce(-1, 0);
  } else if (pos.x < -maxX) {
    pos.x = -maxX;
    applyBounce(1, 0);
  }

  // 4. Side boards (±Z), accounting for smooth pinch/cave wall insets
  const useCurvedSide = shape && !shape.isStandard;
  const maxZAtX = (useCurvedSide ? sampleRinkHalfWidthAtX(pos.x, shape) : HH) - radius;
  if (Math.abs(pos.z) > maxZAtX) {
    const sz = pos.z >= 0 ? 1 : -1;
    let nx = 0;
    let nz = -sz;
    if (useCurvedSide) {
      const h = 0.1;
      const slope =
        (sampleRinkHalfWidthAtX(pos.x + h, shape) - sampleRinkHalfWidthAtX(pos.x - h, shape)) /
        (2 * h);
      // Wall is z = sz * halfW(x), so inward normal is proportional to (sz * slope, -sz)
      const tx = sz * slope;
      const tz = -sz;
      const invLen = 1 / Math.hypot(tx, tz);
      nx = tx * invLen;
      nz = tz * invLen;
    }
    const pen = Math.abs(pos.z) - maxZAtX;
    pos.x += nx * pen;
    pos.z += nz * pen;
    // Clamp Z cleanly just in case normal tilted X significantly
    const newMaxZ = (useCurvedSide ? sampleRinkHalfWidthAtX(pos.x, shape) : HH) - radius;
    if (Math.abs(pos.z) > newMaxZ) {
      pos.z = sz * newMaxZ;
    }
    applyBounce(nx, nz);
  }

  return res;
}

/**
 * Resolves solid/bouncy circular arena modifier obstacles against a skater or puck.
 */
export function resolveModifierObstacles(
  pos: THREE.Vector3,
  vel: THREE.Vector3,
  radius: number,
  obstacles: readonly WorldObstacle[],
  isPuck = false
): ModifierObstacleHit {
  const hit: ModifierObstacleHit = {
    hit: false,
    obstacleId: null,
    kind: null,
    impactSpeed: 0,
    normalX: 0,
    normalZ: 0,
    contactX: 0,
    contactZ: 0,
  };
  if (obstacles.length === 0) return hit;

  for (let i = 0; i < obstacles.length; i++) {
    const obs = obstacles[i];
    // Allow high airborne lobs/jumps to clear over the top of the obstacle!
    if (pos.y > ICE_Y + obs.height + radius * 0.65) continue;

    const dx = pos.x - obs.x;
    const dz = pos.z - obs.z;
    const minSep = obs.radius + radius;
    const distSq = dx * dx + dz * dz;
    if (distSq >= minSep * minSep) continue;

    const dist = Math.sqrt(distSq);
    const nx = dist > 1e-4 ? dx / dist : 1;
    const nz = dist > 1e-4 ? dz / dist : 0;
    pos.x = obs.x + nx * minSep;
    pos.z = obs.z + nz * minSep;

    const vn = vel.x * nx + vel.z * nz;
    if (vn < 0) {
      const impact = -vn;
      const rest = isPuck ? obs.puckRestitution : obs.skaterRestitution;
      vel.x -= (1 + rest) * vn * nx;
      vel.z -= (1 + rest) * vn * nz;

      // Extra arcade pinball kick on sleigh-bell bumpers & aurora prisms for lively feel
      if (isPuck && (obs.kind === 'bell' || obs.kind === 'prism') && impact > 2.2) {
        const kick = obs.kind === 'bell' ? 3.2 : 2.2;
        vel.x += nx * kick;
        vel.z += nz * kick;
      }

      // Slight erratic deflection angle on Troll Moss-Rock boulders
      if (isPuck && obs.randomDeflect > 0 && impact > 1.5) {
        const ang = (Math.random() - 0.5) * 2 * obs.randomDeflect;
        const cs = Math.cos(ang);
        const sn = Math.sin(ang);
        const vx = vel.x;
        const vz = vel.z;
        vel.x = vx * cs - vz * sn;
        vel.z = vx * sn + vz * cs;
      }

      if (impact > hit.impactSpeed) {
        hit.hit = true;
        hit.obstacleId = obs.id;
        hit.kind = obs.kind;
        hit.impactSpeed = impact;
        hit.normalX = nx;
        hit.normalZ = nz;
        hit.contactX = obs.x + nx * obs.radius;
        hit.contactZ = obs.z + nz * obs.radius;
      }
    } else if (!hit.hit) {
      hit.hit = true;
      hit.obstacleId = obs.id;
      hit.kind = obs.kind;
      hit.normalX = nx;
      hit.normalZ = nz;
      hit.contactX = obs.x + nx * obs.radius;
      hit.contactZ = obs.z + nz * obs.radius;
    }
  }

  return hit;
}

/**
 * Evaluates whether a skater or puck is crossing a jump kicker / ramp / spring pad.
 * Returns ramp elevation and launch impulse when conditions are met.
 */
export function sampleKickerContact(
  pos: THREE.Vector3,
  vel: THREE.Vector3,
  radius: number,
  kickers: readonly WorldKicker[],
  isPuck: boolean,
  canTriggerLaunch: boolean
): KickerContactResult {
  const out: KickerContactResult = {
    onRamp: false,
    rampY: ICE_Y,
    triggerLaunch: false,
    launchVy: 0,
    boostX: 0,
    boostZ: 0,
    kickerId: null,
    kickerKind: null,
  };
  if (kickers.length === 0) return out;

  for (let i = 0; i < kickers.length; i++) {
    const k = kickers[i];
    const relX = pos.x - k.x;
    const relZ = pos.z - k.z;
    // Transform into kicker local space: localF along facing dir, localS sideways
    const localF = relX * k.dirX + relZ * k.dirZ;
    const localS = -relX * k.dirZ + relZ * k.dirX;
    const halfL = k.length * 0.5 + radius * 0.45;
    const halfW = k.width * 0.5 + radius * 0.45;
    if (Math.abs(localF) > halfL || Math.abs(localS) > halfW) continue;

    // Progress along ramp from entry (-halfL) to lip (+halfL)
    const prog = THREE.MathUtils.clamp((localF + k.length * 0.5) / k.length, 0, 1);
    const isFlatPad = k.kind === 'spring_pad';
    const rampHeight = isFlatPad ? k.height : prog * k.height;
    const rampY = ICE_Y + rampHeight;

    out.onRamp = true;
    out.rampY = Math.max(out.rampY, rampY);
    out.kickerId = k.id;
    out.kickerKind = k.kind;

    if (!canTriggerLaunch) continue;

    const hSpeed = Math.hypot(vel.x, vel.z);
    const forwardSpeed = vel.x * k.dirX + vel.z * k.dirZ;
    const minSpeed = isFlatPad ? 1.2 : isPuck ? 3.2 : 2.6;
    const eruptionBoost = k.eruptionActive ? 1.48 : 1.0;

    // Erupting geyser launches even stationary/slow players passing over it!
    if (k.eruptionActive && k.kind === 'geyser') {
      out.triggerLaunch = true;
      out.launchVy = (isPuck ? k.puckLaunchVy : k.skaterLaunchVy) * eruptionBoost;
      out.boostX = k.dirX * k.forwardBoost * 0.7;
      out.boostZ = k.dirZ * k.forwardBoost * 0.7;
      return out;
    }

    if (isFlatPad) {
      if (hSpeed >= minSpeed || isPuck) {
        out.triggerLaunch = true;
        out.launchVy = isPuck ? k.puckLaunchVy : k.skaterLaunchVy;
        out.boostX = k.dirX * k.forwardBoost;
        out.boostZ = k.dirZ * k.forwardBoost;
        return out;
      }
    } else if (prog >= 0.45 && (forwardSpeed >= minSpeed || (k.kind === 'aurora_ridge' && hSpeed >= minSpeed))) {
      const speedScale = THREE.MathUtils.clamp(hSpeed / 12.0, 0.72, 1.32);
      out.triggerLaunch = true;
      out.launchVy = (isPuck ? k.puckLaunchVy : k.skaterLaunchVy) * speedScale * eruptionBoost;
      out.boostX = k.dirX * k.forwardBoost;
      out.boostZ = k.dirZ * k.forwardBoost;
      return out;
    }
  }

  return out;
}

/**
 * Keeps skaters out of the solid goal cages (outer shell collision) while allowing them to skate behind the net!
 */
export function resolveSkaterGoalCageCollision(
  pos: THREE.Vector3,
  vel: THREE.Vector3,
  radius: number
): void {
  for (const sign of [-1, 1] as const) {
    // West goal occupies x in [-27.12, -26.0], East goal occupies [26.0, 27.12]
    const minX = sign < 0 ? -GOAL_X - GOAL_DEPTH : GOAL_X;
    const maxX = sign < 0 ? -GOAL_X : GOAL_X + GOAL_DEPTH;
    const minZ = -GOAL_HALF_W;
    const maxZ = GOAL_HALF_W;

    const closestX = THREE.MathUtils.clamp(pos.x, minX, maxX);
    const closestZ = THREE.MathUtils.clamp(pos.z, minZ, maxZ);
    const dx = pos.x - closestX;
    const dz = pos.z - closestZ;
    const distSq = dx * dx + dz * dz;

    if (distSq < radius * radius) {
      const dist = Math.sqrt(distSq);
      if (dist > 1e-4) {
        const nx = dx / dist;
        const nz = dz / dist;
        pos.x = closestX + nx * radius;
        pos.z = closestZ + nz * radius;
        const vn = vel.x * nx + vel.z * nz;
        if (vn < 0) {
          vel.x -= 1.25 * vn * nx;
          vel.z -= 1.25 * vn * nz;
        }
      } else {
        // Inside AABB fallback: push out toward center ice & damp inward velocity
        pos.x = sign < 0 ? maxX + radius : minX - radius;
        if ((sign < 0 && vel.x < 0) || (sign > 0 && vel.x > 0)) {
          vel.x = -vel.x * 0.25;
        }
      }
    }
  }
}

/**
 * Puck-vs-Goal physics:
 * - Metallic goal posts & crossbar bounce (with crisp ping flag!)
 * - Back/side net catches puck inside goal mouth or deflects shots hitting the outside back of the net.
 * - Detects clean goal-line crossing through the mouth (`|z| < 0.915`, `y < ICE_Y + 1.22`).
 */
export function resolvePuckGoalInteraction(
  prevPos: THREE.Vector3,
  pos: THREE.Vector3,
  vel: THREE.Vector3,
  radius: number,
  extraBounce = 0
): { bounce: RinkBounceResult; goal: GoalCheckResult } {
  const bounce: RinkBounceResult = {
    hitBoard: false,
    hitGlass: false,
    hitPost: false,
    hitNet: false,
    impactSpeed: 0,
    normalX: 0,
    normalZ: 0,
  };
  const goal: GoalCheckResult = { scored: false, netSide: null };

  const postR = 0.065 + radius;
  const postRestitution = Math.min(0.95, 0.72 + extraBounce);

  for (const sign of [-1, 1] as const) {
    const gx = sign * GOAL_X; // -26 or +26
    const backX = sign * (GOAL_X + GOAL_DEPTH); // -27.12 or +27.12
    const netSide: 'west' | 'east' = sign < 0 ? 'west' : 'east';

    // 1. Check the two vertical front goal posts
    if (pos.y <= ICE_Y + GOAL_H + 0.08) {
      for (const zSign of [-1, 1]) {
        const pz = zSign * GOAL_HALF_W;
        const dx = pos.x - gx;
        const dz = pos.z - pz;
        const d = Math.hypot(dx, dz);
        if (d < postR && d > 1e-5) {
          const nx = dx / d;
          const nz = dz / d;
          pos.x = gx + nx * postR;
          pos.z = pz + nz * postR;
          const vn = vel.x * nx + vel.z * nz;
          if (vn < 0) {
            bounce.hitPost = true;
            bounce.impactSpeed = Math.max(bounce.impactSpeed, -vn);
            vel.x -= (1 + postRestitution) * vn * nx;
            vel.z -= (1 + postRestitution) * vn * nz;
          }
        }
      }
    }

    // 2. Check horizontal crossbar
    if (Math.abs(pos.z) <= GOAL_HALF_W + radius) {
      const dx = pos.x - gx;
      const dy = pos.y - (ICE_Y + GOAL_H);
      const d = Math.hypot(dx, dy);
      if (d < postR && d > 1e-5) {
        const nx = dx / d;
        const ny = dy / d;
        pos.x = gx + nx * postR;
        pos.y = ICE_Y + GOAL_H + ny * postR;
        const vn = vel.x * nx + vel.y * ny;
        if (vn < 0) {
          bounce.hitPost = true;
          bounce.impactSpeed = Math.max(bounce.impactSpeed, -vn);
          vel.x -= (1 + postRestitution) * vn * nx;
          vel.y -= (1 + postRestitution) * vn * ny;
        }
      }
    }

    // 3. Exact interpolated goal-line crossing check from the FRONT into the open mouth
    const crossingGoalLine =
      sign < 0
        ? prevPos.x >= gx && pos.x < gx
        : prevPos.x <= gx && pos.x > gx;

    if (crossingGoalLine) {
      const denom = pos.x - prevPos.x;
      const t = Math.abs(denom) > 1e-6 ? THREE.MathUtils.clamp((gx - prevPos.x) / denom, 0, 1) : 1;
      const crossZ = THREE.MathUtils.lerp(prevPos.z, pos.z, t);
      const crossY = THREE.MathUtils.lerp(prevPos.y, pos.y, t);
      if (
        Math.abs(crossZ) < GOAL_HALF_W - radius * 0.15 &&
        crossY < ICE_Y + GOAL_H - radius * 0.1
      ) {
        goal.scored = true;
        goal.netSide = netSide;
      }
    }

    // 4. Keep puck inside/outside the net mesh (soft net damping, NEVER blocking the open front mouth!)
    const minX = Math.min(gx, backX);
    const maxX = Math.max(gx, backX);
    const behindGoalLine = sign < 0 ? pos.x < gx : pos.x > gx;
    const insideDepth =
      behindGoalLine &&
      (sign < 0 ? pos.x >= backX - radius : pos.x <= backX + radius);
    const insideWidth = Math.abs(pos.z) <= GOAL_HALF_W + radius;
    const insideHeight = pos.y <= ICE_Y + GOAL_H + radius;

    if (insideDepth && insideWidth && insideHeight) {
      const wasInsideNet =
        prevPos.x >= minX &&
        prevPos.x <= maxX &&
        Math.abs(prevPos.z) < GOAL_HALF_W &&
        prevPos.y < ICE_Y + GOAL_H;

      const cameFromFrontMouth =
        (sign < 0 ? prevPos.x >= gx : prevPos.x <= gx) &&
        Math.abs(prevPos.z) < GOAL_HALF_W &&
        prevPos.y < ICE_Y + GOAL_H;

      if (wasInsideNet || goal.scored || cameFromFrontMouth) {
        // If puck entered cleanly from the front mouth and somehow missed exact crossing, register goal!
        if (cameFromFrontMouth && !goal.scored && Math.abs(pos.z) < GOAL_HALF_W && pos.y < ICE_Y + GOAL_H) {
          goal.scored = true;
          goal.netSide = netSide;
        }
        // Trap inside net with realistic mesh cushioning
        if (sign < 0 && pos.x < backX + radius) {
          pos.x = backX + radius;
          vel.x = Math.abs(vel.x) * 0.14;
          vel.z *= 0.45;
          bounce.hitNet = true;
        } else if (sign > 0 && pos.x > backX - radius) {
          pos.x = backX - radius;
          vel.x = -Math.abs(vel.x) * 0.14;
          vel.z *= 0.45;
          bounce.hitNet = true;
        }
        if (Math.abs(pos.z) > GOAL_HALF_W - radius) {
          pos.z = Math.sign(pos.z) * (GOAL_HALF_W - radius);
          vel.z = -vel.z * 0.18;
          bounce.hitNet = true;
        }
        if (pos.y > ICE_Y + GOAL_H - radius) {
          pos.y = ICE_Y + GOAL_H - radius;
          vel.y = -Math.abs(vel.y) * 0.15;
          bounce.hitNet = true;
        }
      } else {
        // Puck genuinely hit the OUTSIDE of the back/side/top netting -> deflect gently off exterior
        const cameFromBehind = sign < 0 ? prevPos.x <= backX : prevPos.x >= backX;
        const cameFromTop = prevPos.y >= ICE_Y + GOAL_H;
        if (cameFromBehind) {
          pos.x = sign < 0 ? backX - radius : backX + radius;
          vel.x = sign * Math.abs(vel.x) * 0.28;
          bounce.hitNet = true;
        } else if (cameFromTop) {
          pos.y = ICE_Y + GOAL_H + radius;
          vel.y = Math.abs(vel.y) * 0.25;
          bounce.hitNet = true;
        } else {
          // Came from side of net (only when prevPos was actually outside ±GOAL_HALF_W!)
          const zDir = prevPos.z >= 0 ? 1 : -1;
          pos.z = zDir * (GOAL_HALF_W + radius);
          vel.z = zDir * Math.abs(vel.z) * 0.3;
          bounce.hitNet = true;
        }
      }
    }
  }

  return { bounce, goal };
}

export function checkCarriedPuckGoal(prevPos: THREE.Vector3, pos: THREE.Vector3): GoalCheckResult {
  for (const sign of [-1, 1] as const) {
    const gx = sign * GOAL_X;
    const crossed = sign < 0 ? prevPos.x >= gx && pos.x < gx : prevPos.x <= gx && pos.x > gx;
    if (crossed) {
      const dx = pos.x - prevPos.x;
      const t = Math.abs(dx) > 1e-5 ? THREE.MathUtils.clamp((gx - prevPos.x) / dx, 0, 1) : 1;
      const crossZ = THREE.MathUtils.lerp(prevPos.z, pos.z, t);
      const crossY = THREE.MathUtils.lerp(prevPos.y, pos.y, t);
      if (Math.abs(crossZ) < GOAL_HALF_W - 0.04 && crossY < ICE_Y + GOAL_H) {
        return { scored: true, netSide: sign < 0 ? 'west' : 'east' };
      }
    }
  }
  return { scored: false, netSide: null };
}

export interface StickObstacle {
  x: number;
  z: number;
  radius: number;
  maxY: number;
  id?: string;
}

const tmpStickVel = new THREE.Vector3();
const tmpMidPt = new THREE.Vector3();

function pushOutCylinderXZ(
  pt: THREE.Vector3,
  handPos: THREE.Vector3,
  obs: StickObstacle,
  margin: number
): boolean {
  if (pt.y > obs.maxY) return false;
  const dx = pt.x - obs.x;
  const dz = pt.z - obs.z;
  const minR = obs.radius + margin;
  const distSq = dx * dx + dz * dz;
  if (distSq >= minR * minR) return false;

  const dist = Math.sqrt(distSq);
  if (dist > 1e-4) {
    pt.x = obs.x + (dx / dist) * minR;
    pt.z = obs.z + (dz / dist) * minR;
  } else {
    const hx = handPos.x - obs.x;
    const hz = handPos.z - obs.z;
    const hd = Math.hypot(hx, hz) || 1;
    pt.x = obs.x + (hx / hd) * minR;
    pt.z = obs.z + (hz / hd) * minR;
  }
  return true;
}

/**
 * Analytical rigid-body stick collision solver:
 * Prevents hockey stick blades AND mid-shafts from penetrating the ice floor, rounded dasher boards,
 * hockey goals, loose puck, other skaters/goalies/referee, or solid arena objects (gifts, crease barriers).
 * When blocked horizontally by a wall, goal, player, or prop, naturally lifts the blade upward
 * along the obstacle while preserving rigid stick length instead of sinking into the ice or clipping through!
 */
export function constrainStickTipWorld(
  handPos: THREE.Vector3,
  tipPos: THREE.Vector3,
  stickLen: number,
  iceFloorY: number,
  ownerId?: string,
  obstacles?: readonly StickObstacle[],
  excludeId2?: string,
  shape?: MatchRinkShape
): void {
  const effShape = shape ?? activeStickBoundShape;
  const halfWAtHand =
    effShape && !effShape.isStandard ? sampleRinkHalfWidthAtX(handPos.x, effShape) : RINK_DIMENSIONS.width / 2;
  const handInsideRink =
    Math.abs(handPos.x) <= RINK_DIMENSIONS.length / 2 - 0.05 &&
    Math.abs(handPos.z) <= halfWAtHand - 0.05;
  const handInSouthPenaltyBox = !handInsideRink && handPos.z > RINK_DIMENSIONS.width / 2;
  let blockedHoriz = false;

  // 2 solver passes guarantee resolving one obstacle never shoves the stick into a wall, goal, or another player.
  for (let pass = 0; pass < 2; pass++) {
    // 1. Ice floor clamp
    if (tipPos.y < iceFloorY) {
      tipPos.y = iceFloorY;
    }

    // 2. Keep stick tip strictly inside the rounded rink dasher boards (0.10m clearance),
    //    or keep penalty-box skaters strictly on the outside of the south glass!
    tmpStickVel.set(0, 0, 0);
    if (handInsideRink) {
      const bx0 = tipPos.x;
      const bz0 = tipPos.z;
      resolveRinkBounds(tipPos, tmpStickVel, 0.1, 0, false, effShape);
      if ((tipPos.x - bx0) * (tipPos.x - bx0) + (tipPos.z - bz0) * (tipPos.z - bz0) > 1e-6) {
        blockedHoriz = true;
      }
    } else if (handInSouthPenaltyBox && tipPos.z < RINK_DIMENSIONS.width / 2 + 0.12) {
      tipPos.z = RINK_DIMENSIONS.width / 2 + 0.12;
      blockedHoriz = true;
    }

    // 3. Push BOTH stick tip and mid-shaft cleanly outside both hockey goal cages
    if (tipPos.y < ICE_Y + GOAL_H + 0.12) {
      const gx0 = tipPos.x;
      const gz0 = tipPos.z;
      resolveSkaterGoalCageCollision(tipPos, tmpStickVel, 0.14);
      if ((tipPos.x - gx0) * (tipPos.x - gx0) + (tipPos.z - gz0) * (tipPos.z - gz0) > 1e-6) {
        blockedHoriz = true;
      }
    }
    tmpMidPt.lerpVectors(handPos, tipPos, 0.58);
    if (tmpMidPt.y < ICE_Y + GOAL_H + 0.1) {
      const mx0 = tmpMidPt.x;
      const mz0 = tmpMidPt.z;
      resolveSkaterGoalCageCollision(tmpMidPt, tmpStickVel, 0.1);
      const mdx = tmpMidPt.x - mx0;
      const mdz = tmpMidPt.z - mz0;
      if (mdx * mdx + mdz * mdz > 1e-6) {
        tipPos.x += mdx * 1.45;
        tipPos.z += mdz * 1.45;
        blockedHoriz = true;
      }
    }

    // 4. Push stick tip & mid-shaft outside other skaters, goalies, referee, puck & solid arena objects
    if (obstacles && obstacles.length > 0) {
      for (let i = 0; i < obstacles.length; i++) {
        const obs = obstacles[i];
        if ((ownerId && obs.id === ownerId) || (excludeId2 && obs.id === excludeId2)) continue;

        // Blade tip clearance (tighter 0.035m rim for small puck so blade rests flush, 0.08m for bodies/props)
        const tipMargin = obs.id === 'puck' ? 0.035 : 0.08;
        if (pushOutCylinderXZ(tipPos, handPos, obs, tipMargin)) {
          blockedHoriz = true;
        }

        // Mid-shaft clearance against taller bodies & solid props (never pushes shaft on flat puck)
        if (obs.id !== 'puck') {
          tmpMidPt.lerpVectors(handPos, tipPos, 0.58);
          const mx0 = tmpMidPt.x;
          const mz0 = tmpMidPt.z;
          if (pushOutCylinderXZ(tmpMidPt, handPos, obs, 0.05)) {
            tipPos.x += (tmpMidPt.x - mx0) * 1.35;
            tipPos.z += (tmpMidPt.z - mz0) * 1.35;
            blockedHoriz = true;
          }
        }
      }
    }

    // 5. Re-enforce rink bounds & goal cage after obstacle push-out
    if (handInsideRink) {
      const bx0 = tipPos.x;
      const bz0 = tipPos.z;
      resolveRinkBounds(tipPos, tmpStickVel, 0.1, 0, false, effShape);
      if ((tipPos.x - bx0) * (tipPos.x - bx0) + (tipPos.z - bz0) * (tipPos.z - bz0) > 1e-6) {
        blockedHoriz = true;
      }
    } else if (handInSouthPenaltyBox && tipPos.z < RINK_DIMENSIONS.width / 2 + 0.12) {
      tipPos.z = RINK_DIMENSIONS.width / 2 + 0.12;
      blockedHoriz = true;
    }
    if (tipPos.y < ICE_Y + GOAL_H + 0.12) {
      const gx0 = tipPos.x;
      const gz0 = tipPos.z;
      resolveSkaterGoalCageCollision(tipPos, tmpStickVel, 0.14);
      if ((tipPos.x - gx0) * (tipPos.x - gx0) + (tipPos.z - gz0) * (tipPos.z - gz0) > 1e-6) {
        blockedHoriz = true;
      }
    }

    // 6. Preserve rigid stick length WITHOUT ever dipping below iceFloorY:
    //    - In open ice (not blocked horizontally), slide the blade smoothly outward on the ice floor!
    //    - When genuinely jammed horizontally against a board/goal/player, lift the blade UP along the obstacle!
    const dx = tipPos.x - handPos.x;
    const dz = tipPos.z - handPos.z;
    const hDist = Math.hypot(dx, dz);
    const dyDown = Math.max(0, handPos.y - iceFloorY);
    const minHorizForFloor = dyDown < stickLen ? Math.sqrt(Math.max(0, stickLen * stickLen - dyDown * dyDown)) : 0;

    if (hDist < minHorizForFloor) {
      if (!blockedHoriz && tipPos.y <= iceFloorY + 0.02) {
        // Open ice: glide outward along the floor at rigid stick length instead of flipping overhead!
        const dirX = hDist > 1e-4 ? dx / hDist : 1;
        const dirZ = hDist > 1e-4 ? dz / hDist : 0;
        tipPos.x = handPos.x + dirX * minHorizForFloor;
        tipPos.z = handPos.z + dirZ * minHorizForFloor;
        tipPos.y = Math.max(tipPos.y, iceFloorY);
      } else if (blockedHoriz) {
        // Jammed horizontally against wall/goal/player -> lift blade up naturally!
        const reqDy = Math.sqrt(Math.max(0, stickLen * stickLen - hDist * hDist));
        tipPos.y = Math.max(tipPos.y, handPos.y + Math.min(reqDy, stickLen * 0.72));
      }
    } else if (tipPos.y < iceFloorY) {
      tipPos.y = iceFloorY;
    }
  }
}

export function getGoalLineX(): number {
  return GOAL_X;
}

export function getBlueLineX(): number {
  return BLUE_LINE_X;
}

export function getNeutralFaceoffDotX(): number {
  return NEUTRAL_DOT_X;
}

/** True when puck has completely crossed the inner edge of `side`'s attacking blue line. */
export function isPuckEnteringAttackZone(puckX: number, side: 'home' | 'away'): boolean {
  const dir = side === 'home' ? 1 : -1;
  return puckX * dir > BLUE_LINE_X + BLUE_LINE_HALF_WIDTH;
}

/** True when puck has completely exited `side`'s attacking zone back into neutral ice. */
export function hasPuckExitedAttackZone(puckX: number, side: 'home' | 'away'): boolean {
  const dir = side === 'home' ? 1 : -1;
  return puckX * dir < BLUE_LINE_X - BLUE_LINE_HALF_WIDTH - PUCK_EXIT_HYSTERESIS;
}

/** True when a skater is strictly past `side`'s attacking blue line (potentially offside). */
export function isSkaterInAttackZone(skaterX: number, side: 'home' | 'away'): boolean {
  const dir = side === 'home' ? 1 : -1;
  return skaterX * dir > BLUE_LINE_X + BLUE_LINE_HALF_WIDTH + SKATER_OFFSIDE_MARGIN;
}

/** True when a skater has touched/cleared back onto or behind `side`'s attacking blue line. */
export function hasSkaterTaggedUp(skaterX: number, side: 'home' | 'away'): boolean {
  const dir = side === 'home' ? 1 : -1;
  return skaterX * dir <= BLUE_LINE_X + BLUE_LINE_HALF_WIDTH + SKATER_TAGUP_MARGIN;
}

const nearBoardsPos = new THREE.Vector3();
const nearBoardsVel = new THREE.Vector3();

/** True when (x, z) is within `margin` meters of the boards, corners and custom rink shapes included. */
export function isNearBoards(x: number, z: number, margin: number, shape?: MatchRinkShape): boolean {
  nearBoardsPos.set(x, ICE_Y, z);
  nearBoardsVel.set(0, 0, 0);
  resolveRinkBounds(nearBoardsPos, nearBoardsVel, margin, 0, false, shape);
  return Math.abs(nearBoardsPos.x - x) > 1e-4 || Math.abs(nearBoardsPos.z - z) > 1e-4;
}
