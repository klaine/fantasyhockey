import * as THREE from 'three';
import { RINK_DIMENSIONS } from '../config/settings';

export interface RinkBounceResult {
  hitBoard: boolean;
  hitGlass: boolean;
  hitPost: boolean;
  hitNet: boolean;
  impactSpeed: number;
  normalX: number;
  normalZ: number;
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

/**
 * Keeps a circle of `radius` inside the rounded rectangle rink (60m x 28m, cornerRadius 8.5m).
 * Reflects velocity with restitution `restitution` and reports impact speed & surface normal.
 */
export function resolveRinkBounds(
  pos: THREE.Vector3,
  vel: THREE.Vector3,
  radius: number,
  restitution: number,
  isPuck = false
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

  const innerX = HW - CR; // 21.5
  const innerZ = HH - CR; // 5.5
  const maxX = HW - radius;
  const maxZ = HH - radius;
  const maxR = CR - radius;

  // Check corner quarter-circles first
  if (Math.abs(pos.x) > innerX && Math.abs(pos.z) > innerZ) {
    const cx = Math.sign(pos.x) * innerX;
    const cz = Math.sign(pos.z) * innerZ;
    const dx = pos.x - cx;
    const dz = pos.z - cz;
    const dist = Math.hypot(dx, dz);
    if (dist > maxR && dist > 1e-5) {
      const nx = -dx / dist; // inward normal
      const nz = -dz / dist;
      pos.x = cx - nx * maxR;
      pos.z = cz - nz * maxR;
      const vn = vel.x * nx + vel.z * nz;
      if (vn < 0) {
        res.impactSpeed = -vn;
        vel.x -= (1 + restitution) * vn * nx;
        vel.z -= (1 + restitution) * vn * nz;
        res.hitBoard = true;
        res.hitGlass = isPuck && pos.y > ICE_Y + RINK_DIMENSIONS.boardHeight;
        res.normalX = nx;
        res.normalZ = nz;
      }
    }
  } else {
    // Straight side and end boards
    if (pos.x > maxX) {
      pos.x = maxX;
      if (vel.x > 0) {
        res.impactSpeed = Math.max(res.impactSpeed, vel.x);
        vel.x = -vel.x * restitution;
        res.hitBoard = true;
        res.hitGlass = isPuck && pos.y > ICE_Y + RINK_DIMENSIONS.boardHeight;
        res.normalX = -1;
      }
    } else if (pos.x < -maxX) {
      pos.x = -maxX;
      if (vel.x < 0) {
        res.impactSpeed = Math.max(res.impactSpeed, -vel.x);
        vel.x = -vel.x * restitution;
        res.hitBoard = true;
        res.hitGlass = isPuck && pos.y > ICE_Y + RINK_DIMENSIONS.boardHeight;
        res.normalX = 1;
      }
    }

    if (pos.z > maxZ) {
      pos.z = maxZ;
      if (vel.z > 0) {
        res.impactSpeed = Math.max(res.impactSpeed, vel.z);
        vel.z = -vel.z * restitution;
        res.hitBoard = true;
        res.hitGlass = isPuck && pos.y > ICE_Y + RINK_DIMENSIONS.boardHeight;
        res.normalZ = -1;
      }
    } else if (pos.z < -maxZ) {
      pos.z = -maxZ;
      if (vel.z < 0) {
        res.impactSpeed = Math.max(res.impactSpeed, -vel.z);
        vel.z = -vel.z * restitution;
        res.hitBoard = true;
        res.hitGlass = isPuck && pos.y > ICE_Y + RINK_DIMENSIONS.boardHeight;
        res.normalZ = 1;
      }
    }
  }

  return res;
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
  excludeId2?: string
): void {
  const handInsideRink =
    Math.abs(handPos.x) <= RINK_DIMENSIONS.length / 2 - 0.05 &&
    Math.abs(handPos.z) <= RINK_DIMENSIONS.width / 2 - 0.05;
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
      resolveRinkBounds(tipPos, tmpStickVel, 0.1, 0, false);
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
      resolveRinkBounds(tipPos, tmpStickVel, 0.1, 0, false);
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
