import type { TeamId } from './teams';

export type ArenaModifierCategory = 'rink_shape' | 'kicker' | 'obstacle';

export type ArenaModifierId =
  | 'none'
  // Nordic Ironblades
  | 'nordic_pinball_corners'
  | 'nordic_sauna_kickers'
  | 'nordic_shield_bollards'
  // Sápmi Aurora Runners
  | 'sami_aurora_pinch'
  | 'sami_wind_ridge_pipes'
  | 'sami_prism_bouncers'
  // Team Santa
  | 'santa_toy_track_oval'
  | 'santa_spring_pads'
  | 'santa_bumper_bells'
  // Peikko Snotgurgles
  | 'trolls_cave_alcoves'
  | 'trolls_geyser_kickers'
  | 'trolls_moss_boulders';

export type RinkShapeKind =
  | 'standard'
  | 'pinball_corners'
  | 'aurora_pinch'
  | 'toy_track_oval'
  | 'cave_alcoves';

export type KickerKind = 'wood_ramp' | 'aurora_ridge' | 'spring_pad' | 'geyser';
export type ObstacleKind = 'timber' | 'prism' | 'bell' | 'boulder';

export interface RinkHalfShapeSpec {
  kind: RinkShapeKind;
  /** Corner radius in meters (default 8.5). */
  cornerRadius: number;
  /** If > 0, replaces rounded corners with a 45° chamfer cut of this length along X/Z. */
  chamferSize: number;
  /** Max inward pinch on side boards near blue line / mid-zone (meters). */
  pinchDepth: number;
  /** Amplitude of smooth sinusoidal wall protrusions (meters). */
  waveAmp: number;
  /** Number of wave cycles across the straight side wall of this half. */
  waveFreq: number;
  /** Board puck restitution multiplier (default 1.0). */
  restitutionMult: number;
  /** Optional tangential speed preservation / boost factor on board scrape. */
  tangentBoost: number;
  /** Theme accent color for trim on modified boards. */
  trimColor: string;
}

export interface KickerLocalSpec {
  /** Positive magnitude from center X (mirrored to -X for home, +X for away). */
  offsetX: number;
  /** Z position on ice (meters). */
  z: number;
  width: number;
  length: number;
  /** Orientation angle in radians (0 = faces +X; mirrored automatically for home/away). */
  yaw: number;
  height: number;
  /** Minimum upward launch speed (m/s) for skaters entering the kicker. */
  skaterLaunchVy: number;
  /** Minimum upward launch speed (m/s) for pucks entering the kicker. */
  puckLaunchVy: number;
  /** Forward horizontal speed boost (m/s) along kicker facing direction. */
  forwardBoost: number;
  kind: KickerKind;
  /** Optional periodic eruption period in seconds (e.g., Geyser Bog Kickers). */
  periodicBurstSec?: number;
  /** Optional per-pad re-trigger cooldown (seconds). */
  cooldownSec?: number;
  color: string;
}

export interface ObstacleLocalSpec {
  /** Positive magnitude from center X (mirrored to -X for home, +X for away). */
  offsetX: number;
  /** Z position on ice (meters). */
  z: number;
  radius: number;
  height: number;
  puckRestitution: number;
  skaterRestitution: number;
  /** Slight random angular deflection on puck impact (radians). */
  randomDeflect?: number;
  kind: ObstacleKind;
  color: string;
  accentColor: string;
}

export interface ArenaModifierSpec {
  id: ArenaModifierId;
  teamId: TeamId | null;
  name: string;
  shortDesc: string;
  category: ArenaModifierCategory | 'none';
  categoryLabel: string;
  icon: string;
  color: string;
  shape?: RinkHalfShapeSpec;
  kickers?: KickerLocalSpec[];
  obstacles?: ObstacleLocalSpec[];
}

/** Resolved world-space kicker placed for a specific match side. */
export interface WorldKicker {
  id: string;
  side: 'home' | 'away';
  x: number;
  z: number;
  width: number;
  length: number;
  yaw: number;
  dirX: number;
  dirZ: number;
  height: number;
  skaterLaunchVy: number;
  puckLaunchVy: number;
  forwardBoost: number;
  kind: KickerKind;
  periodicBurstSec: number;
  cooldownSec: number;
  color: string;
  /** Live runtime state (updated by ArenaModifiers). */
  eruptionActive: boolean;
  eruptionTelegraph: boolean;
  /** Triggered spring/pulse animation timer (0..1). */
  pulse: number;
}

/** Resolved world-space solid/bouncy obstacle placed for a specific match side. */
export interface WorldObstacle {
  id: string;
  side: 'home' | 'away';
  x: number;
  z: number;
  radius: number;
  height: number;
  puckRestitution: number;
  skaterRestitution: number;
  randomDeflect: number;
  kind: ObstacleKind;
  color: string;
  accentColor: string;
  /** Hit flash timer (0..1). */
  flash: number;
}

/** Combined rink shape config for both halves (home = x < 0, away = x > 0). */
export interface MatchRinkShape {
  home: RinkHalfShapeSpec;
  away: RinkHalfShapeSpec;
  isStandard: boolean;
}

export const STANDARD_HALF_SHAPE: RinkHalfShapeSpec = {
  kind: 'standard',
  cornerRadius: 8.5,
  chamferSize: 0,
  pinchDepth: 0,
  waveAmp: 0,
  waveFreq: 0,
  restitutionMult: 1.0,
  tangentBoost: 0,
  trimColor: '#9c2832',
};

export const CLASSIC_ICE_MODIFIER: ArenaModifierSpec = {
  id: 'none',
  teamId: null,
  name: 'Classic Ice',
  shortDesc: 'Standard 60×28 m regulation rink with no physical modifiers.',
  category: 'none',
  categoryLabel: 'STD',
  icon: '❄',
  color: '#7cd8ff',
};

export const TEAM_MODIFIERS: Record<
  TeamId,
  [ArenaModifierSpec, ArenaModifierSpec, ArenaModifierSpec]
> = {
  nordic: [
    {
      id: 'nordic_pinball_corners',
      teamId: 'nordic',
      name: 'Viking Pinball Corners',
      shortDesc: 'Angled iron-banded deflector corners that rocket bank passes straight into the slot.',
      category: 'rink_shape',
      categoryLabel: 'SHAPE',
      icon: '◩',
      color: '#e59f4d',
      shape: {
        kind: 'pinball_corners',
        cornerRadius: 0,
        chamferSize: 9.2,
        pinchDepth: 0,
        waveAmp: 0,
        waveFreq: 0,
        restitutionMult: 1.38,
        tangentBoost: 0.08,
        trimColor: '#c97b2c',
      },
    },
    {
      id: 'nordic_sauna_kickers',
      teamId: 'nordic',
      name: 'Sauna Steam Kickers',
      shortDesc: 'Birch-wood wing ramps venting warm steam to launch skaters & soaring saucer shots.',
      category: 'kicker',
      categoryLabel: 'KICK',
      icon: '↗',
      color: '#ff9d4a',
      kickers: [
        {
          offsetX: 9.5,
          z: -7.6,
          width: 3.1,
          length: 4.0,
          yaw: 0,
          height: 0.56,
          skaterLaunchVy: 6.8,
          puckLaunchVy: 6.0,
          forwardBoost: 3.4,
          kind: 'wood_ramp',
          cooldownSec: 0.7,
          color: '#d48d46',
        },
        {
          offsetX: 9.5,
          z: 7.6,
          width: 3.1,
          length: 4.0,
          yaw: 0,
          height: 0.56,
          skaterLaunchVy: 6.8,
          puckLaunchVy: 6.0,
          forwardBoost: 3.4,
          kind: 'wood_ramp',
          cooldownSec: 0.7,
          color: '#d48d46',
        },
      ],
    },
    {
      id: 'nordic_shield_bollards',
      teamId: 'nordic',
      name: 'Shield-Wall Bollards',
      shortDesc: 'Two carved timber shield pillars flanking the high wing elbows for screens & caroms.',
      category: 'obstacle',
      categoryLabel: 'PROP',
      icon: '🛡',
      color: '#88c9f2',
      obstacles: [
        {
          offsetX: 11.2,
          z: -6.4,
          radius: 0.68,
          height: 1.05,
          puckRestitution: 0.92,
          skaterRestitution: 0.45,
          kind: 'timber',
          color: '#754e30',
          accentColor: '#d9a441',
        },
        {
          offsetX: 11.2,
          z: 6.4,
          radius: 0.68,
          height: 1.05,
          puckRestitution: 0.92,
          skaterRestitution: 0.45,
          kind: 'timber',
          color: '#754e30',
          accentColor: '#d9a441',
        },
      ],
    },
  ],
  sami: [
    {
      id: 'sami_aurora_pinch',
      teamId: 'sami',
      name: 'Hourglass Aurora Pinch',
      shortDesc: 'Pinches the side boards inward near the blue line for a blistering midfield funnel.',
      category: 'rink_shape',
      categoryLabel: 'SHAPE',
      icon: '⧖',
      color: '#46f2b5',
      shape: {
        kind: 'aurora_pinch',
        cornerRadius: 8.5,
        chamferSize: 0,
        pinchDepth: 3.6,
        waveAmp: 0,
        waveFreq: 0,
        restitutionMult: 1.06,
        tangentBoost: 0.1,
        trimColor: '#37e6b2',
      },
    },
    {
      id: 'sami_wind_ridge_pipes',
      teamId: 'sami',
      name: 'Wind-Ridge Half-Pipes',
      shortDesc: 'Snow-banked wing kickers glowing with northern lights for speed-boosted aerial cuts.',
      category: 'kicker',
      categoryLabel: 'KICK',
      icon: '≈',
      color: '#64ffd6',
      kickers: [
        {
          offsetX: 4.8,
          z: -9.8,
          width: 2.8,
          length: 4.8,
          yaw: 0.14,
          height: 0.5,
          skaterLaunchVy: 5.9,
          puckLaunchVy: 5.2,
          forwardBoost: 5.6,
          kind: 'aurora_ridge',
          cooldownSec: 0.65,
          color: '#44f5c4',
        },
        {
          offsetX: 4.8,
          z: 9.8,
          width: 2.8,
          length: 4.8,
          yaw: -0.14,
          height: 0.5,
          skaterLaunchVy: 5.9,
          puckLaunchVy: 5.2,
          forwardBoost: 5.6,
          kind: 'aurora_ridge',
          cooldownSec: 0.65,
          color: '#44f5c4',
        },
      ],
    },
    {
      id: 'sami_prism_bouncers',
      teamId: 'sami',
      name: 'Aurora Prism Bouncers',
      shortDesc: 'Floating crystal prisms that refract puck shots into super-elastic diagonal lasers.',
      category: 'obstacle',
      categoryLabel: 'PROP',
      icon: '◆',
      color: '#7ef9ff',
      obstacles: [
        {
          offsetX: 10.5,
          z: -6.2,
          radius: 0.62,
          height: 1.45,
          puckRestitution: 1.18,
          skaterRestitution: 0.55,
          kind: 'prism',
          color: '#4beeff',
          accentColor: '#9c78ff',
        },
        {
          offsetX: 10.5,
          z: 6.2,
          radius: 0.62,
          height: 1.45,
          puckRestitution: 1.18,
          skaterRestitution: 0.55,
          kind: 'prism',
          color: '#4beeff',
          accentColor: '#9c78ff',
        },
      ],
    },
  ],
  santa: [
    {
      id: 'santa_toy_track_oval',
      teamId: 'santa',
      name: 'Toy-Track Oval',
      shortDesc: 'Sweeping sled-oval corners trimmed in candy-cane rails that preserve speed around the net.',
      category: 'rink_shape',
      categoryLabel: 'SHAPE',
      icon: '◯',
      color: '#ff5c5c',
      shape: {
        kind: 'toy_track_oval',
        cornerRadius: 13.0,
        chamferSize: 0,
        pinchDepth: 0,
        waveAmp: 0,
        waveFreq: 0,
        restitutionMult: 1.24,
        tangentBoost: 0.2,
        trimColor: '#e63946',
      },
    },
    {
      id: 'santa_spring_pads',
      teamId: 'santa',
      name: 'Elf Spring-Pad Kickers',
      shortDesc: 'Wrapped-gift springboards that boing skaters high overhead and lob low shots.',
      category: 'kicker',
      categoryLabel: 'KICK',
      icon: '⇪',
      color: '#ffd166',
      kickers: [
        {
          offsetX: 12.6,
          z: -5.2,
          width: 2.6,
          length: 2.6,
          yaw: 0,
          height: 0.34,
          skaterLaunchVy: 9.0,
          puckLaunchVy: 8.2,
          forwardBoost: 2.2,
          kind: 'spring_pad',
          cooldownSec: 0.95,
          color: '#ff4d5a',
        },
        {
          offsetX: 12.6,
          z: 5.2,
          width: 2.6,
          length: 2.6,
          yaw: 0,
          height: 0.34,
          skaterLaunchVy: 9.0,
          puckLaunchVy: 8.2,
          forwardBoost: 2.2,
          kind: 'spring_pad',
          cooldownSec: 0.95,
          color: '#ff4d5a',
        },
      ],
    },
    {
      id: 'santa_bumper_bells',
      teamId: 'santa',
      name: 'Chimney Bumper Bells',
      shortDesc: 'Oversized brass sleigh-bell bumpers flanking the mid-slot that chime & kick wide.',
      category: 'obstacle',
      categoryLabel: 'PROP',
      icon: '🔔',
      color: '#ffcf54',
      obstacles: [
        {
          offsetX: 15.0,
          z: -7.8,
          radius: 0.72,
          height: 1.12,
          puckRestitution: 1.14,
          skaterRestitution: 0.82,
          kind: 'bell',
          color: '#f2b838',
          accentColor: '#d93838',
        },
        {
          offsetX: 15.0,
          z: 7.8,
          radius: 0.72,
          height: 1.12,
          puckRestitution: 1.14,
          skaterRestitution: 0.82,
          kind: 'bell',
          color: '#f2b838',
          accentColor: '#d93838',
        },
      ],
    },
  ],
  trolls: [
    {
      id: 'trolls_cave_alcoves',
      teamId: 'trolls',
      name: 'Jagged Cave Alcoves',
      shortDesc: 'Mossy stone wall waves jutting along the boards for wild, unpredictable caroms.',
      category: 'rink_shape',
      categoryLabel: 'SHAPE',
      icon: '∿',
      color: '#9af538',
      shape: {
        kind: 'cave_alcoves',
        cornerRadius: 7.8,
        chamferSize: 0,
        pinchDepth: 0,
        waveAmp: 1.55,
        waveFreq: 2.0,
        restitutionMult: 1.18,
        tangentBoost: 0,
        trimColor: '#6f9b32',
      },
    },
    {
      id: 'trolls_geyser_kickers',
      teamId: 'trolls',
      name: 'Geyser Bog Kickers',
      shortDesc: 'Swamp ramps that erupt every 10s with a green steam warning for mega geyser hops.',
      category: 'kicker',
      categoryLabel: 'KICK',
      icon: '♨',
      color: '#b4ff38',
      kickers: [
        {
          offsetX: 8.2,
          z: -6.4,
          width: 3.0,
          length: 3.6,
          yaw: 0,
          height: 0.52,
          skaterLaunchVy: 6.4,
          puckLaunchVy: 5.8,
          forwardBoost: 2.8,
          kind: 'geyser',
          periodicBurstSec: 10.0,
          cooldownSec: 0.8,
          color: '#7da832',
        },
        {
          offsetX: 8.2,
          z: 6.4,
          width: 3.0,
          length: 3.6,
          yaw: 0,
          height: 0.52,
          skaterLaunchVy: 6.4,
          puckLaunchVy: 5.8,
          forwardBoost: 2.8,
          kind: 'geyser',
          periodicBurstSec: 10.0,
          cooldownSec: 0.8,
          color: '#7da832',
        },
      ],
    },
    {
      id: 'trolls_moss_boulders',
      teamId: 'trolls',
      name: 'Moss-Rock Dividers',
      shortDesc: 'Heavy mossy granite boulders creating bruiser cover & erratic ricochet deflections.',
      category: 'obstacle',
      categoryLabel: 'PROP',
      icon: '🪨',
      color: '#88b352',
      obstacles: [
        {
          offsetX: 12.2,
          z: -6.8,
          radius: 0.84,
          height: 1.05,
          puckRestitution: 0.96,
          skaterRestitution: 0.36,
          randomDeflect: 0.24,
          kind: 'boulder',
          color: '#5f6956',
          accentColor: '#7eb83b',
        },
        {
          offsetX: 12.2,
          z: 6.8,
          radius: 0.84,
          height: 1.05,
          puckRestitution: 0.96,
          skaterRestitution: 0.36,
          randomDeflect: 0.24,
          kind: 'boulder',
          color: '#5f6956',
          accentColor: '#7eb83b',
        },
      ],
    },
  ],
};

const MODIFIER_BY_ID = new Map<ArenaModifierId, ArenaModifierSpec>();
MODIFIER_BY_ID.set('none', CLASSIC_ICE_MODIFIER);
for (const teamId of Object.keys(TEAM_MODIFIERS) as TeamId[]) {
  for (const mod of TEAM_MODIFIERS[teamId]) {
    MODIFIER_BY_ID.set(mod.id, mod);
  }
}

export function getArenaModifierSpec(id: ArenaModifierId | undefined | null): ArenaModifierSpec {
  if (!id) return CLASSIC_ICE_MODIFIER;
  return MODIFIER_BY_ID.get(id) ?? CLASSIC_ICE_MODIFIER;
}

export interface ResolvedMatchModifiers {
  homeMod: ArenaModifierSpec;
  awayMod: ArenaModifierSpec;
  shape: MatchRinkShape;
  kickers: WorldKicker[];
  obstacles: WorldObstacle[];
}

export function resolveMatchModifierSpecs(
  homeModId: ArenaModifierId | undefined,
  awayModId: ArenaModifierId | undefined
): ResolvedMatchModifiers {
  const homeMod = getArenaModifierSpec(homeModId);
  const awayMod = getArenaModifierSpec(awayModId);

  const homeShape = homeMod.shape ?? STANDARD_HALF_SHAPE;
  const awayShape = awayMod.shape ?? STANDARD_HALF_SHAPE;
  const shape: MatchRinkShape = {
    home: homeShape,
    away: awayShape,
    isStandard: homeShape.kind === 'standard' && awayShape.kind === 'standard',
  };

  const kickers: WorldKicker[] = [];
  const obstacles: WorldObstacle[] = [];

  const pushSideProps = (side: 'home' | 'away', mod: ArenaModifierSpec) => {
    // Home owns the West (-X) half, facing inward (+X). Away owns the East (+X) half, facing inward (-X).
    const signX = side === 'home' ? -1 : 1;
    const baseYaw = side === 'home' ? 0 : Math.PI;
    const yawMirror = side === 'home' ? 1 : -1;

    if (mod.kickers) {
      mod.kickers.forEach((k, idx) => {
        const yaw = baseYaw + k.yaw * yawMirror;
        kickers.push({
          id: `${side}_kicker_${idx}`,
          side,
          x: signX * k.offsetX,
          z: k.z,
          width: k.width,
          length: k.length,
          yaw,
          dirX: Math.cos(yaw),
          dirZ: Math.sin(yaw),
          height: k.height,
          skaterLaunchVy: k.skaterLaunchVy,
          puckLaunchVy: k.puckLaunchVy,
          forwardBoost: k.forwardBoost,
          kind: k.kind,
          periodicBurstSec: k.periodicBurstSec ?? 0,
          cooldownSec: k.cooldownSec ?? 0.75,
          color: k.color,
          eruptionActive: false,
          eruptionTelegraph: false,
          pulse: 0,
        });
      });
    }

    if (mod.obstacles) {
      mod.obstacles.forEach((o, idx) => {
        obstacles.push({
          id: `${side}_obs_${idx}`,
          side,
          x: signX * o.offsetX,
          z: o.z,
          radius: o.radius,
          height: o.height,
          puckRestitution: o.puckRestitution,
          skaterRestitution: o.skaterRestitution,
          randomDeflect: o.randomDeflect ?? 0,
          kind: o.kind,
          color: o.color,
          accentColor: o.accentColor,
          flash: 0,
        });
      });
    }
  };

  pushSideProps('home', homeMod);
  pushSideProps('away', awayMod);

  return { homeMod, awayMod, shape, kickers, obstacles };
}
