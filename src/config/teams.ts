export type TeamId = 'nordic' | 'sami' | 'santa' | 'trolls';
export type PlayerRole = 'G' | 'LD' | 'RD' | 'LW' | 'C' | 'RW';

export type BaseModelKey = 'barbarian' | 'knight' | 'mage' | 'rogue' | 'rogue_hooded';

export type HairStyleId =
  | 'braids'
  | 'pigtails'
  | 'long_wave'
  | 'ponytail'
  | 'mohawk'
  | 'curly_puff'
  | 'viking_mane'
  | 'topknot'
  | 'shaggy_moss'
  | 'short_crop';

export type FacialHairId =
  | 'none'
  | 'full_beard'
  | 'braided_beard'
  | 'handlebar'
  | 'goatee'
  | 'stubble'
  | 'troll_tusks'
  | 'big_fangs';

export type FaceFeatureId =
  | 'rosy_cheeks'
  | 'fierce_brows'
  | 'freckles'
  | 'aurora_paint'
  | 'battle_scar'
  | 'workshop_goggles'
  | 'big_snout'
  | 'cyclops_brow'
  | 'happy_grin';

export type HeadgearVariantId =
  | 'viking_horns'
  | 'knight_visor'
  | 'valkyrie_wings'
  | 'fur_ushanka'
  | 'knit_beanie'
  | 'four_winds_crown'
  | 'beaded_band'
  | 'owl_feather_cap'
  | 'aurora_hood'
  | 'tonttu_classic'
  | 'tonttu_green_trim'
  | 'tonttu_striped'
  | 'tonttu_jester_bells'
  | 'tonttu_star_tip'
  | 'ram_horns'
  | 'broken_horn'
  | 'moss_crown'
  | 'iron_pot'
  | 'shroom_cap'
  | 'spiky_horns';

export interface CharacterAppearance {
  modelKey: BaseModelKey;
  hairStyle: HairStyleId;
  facialHair: FacialHairId;
  faceFeature: FaceFeatureId;
  eyeColor: string;
  headgear: HeadgearVariantId;
}

export type SkillId =
  // Nordic Humans
  | 'frost_crease_barrier'
  | 'sauna_loyly_burst'
  | 'valkyrie_shock_check'
  | 'birch_split_fake'
  | 'sisu_rally'
  | 'frost_trail_surge'
  // Sami Natives
  | 'aurora_mirror'
  | 'lasso_puck_snatch'
  | 'stag_rush'
  | 'harmonic_pulse'
  | 'aurora_blink_deke'
  | 'owl_swoop_onetimer'
  // Santa's Team (Joulutontut)
  | 'wrapped_gift_wall'
  | 'molasses_glaze'
  | 'jingle_bell_ring'
  | 'ribbon_spin_storm'
  | 'sleigh_bell_warp'
  | 'christmas_cracker_slap'
  // Trolls / Snotgurgles
  | 'tundra_belch'
  | 'mucus_splat'
  | 'avalanche_slam'
  | 'stink_cloud_shroud'
  | 'slime_lash_steal'
  | 'ricochet_boulder_slap';

export type CoachSpellId =
  // Nordic
  | 'sauna_steam_aura'
  | 'arctic_tailwind'
  | 'horn_of_pohjola'
  // Sami
  | 'drumbeat_cadence'
  | 'aurora_borealis_surge'
  | 'spectral_reindeer_stampede'
  // Santa
  | 'nice_list_charm'
  | 'gift_drop_barrage'
  | 'hyper_sleigh_flyby'
  // Trolls
  | 'stinky_fish_distraction'
  | 'snot_slush_mire'
  | 'troll_stomp_quake';

export interface CharacterStats {
  speed: number;
  accel: number;
  shotPower: number;
  passing: number;
  checking: number;
  balance: number;
  trickiness: number;
}

export interface CharacterSkillSpec {
  id: SkillId;
  name: string;
  shortDesc: string;
  cooldownSec: number;
  durationSec: number;
  color: string;
}

export interface CharacterSpec {
  id: string;
  name: string;
  number: number;
  role: PlayerRole;
  handedness: 'L' | 'R';
  archetype: string;
  heightScale: number;
  widthScale: number;
  skinTone: string;
  hairColor: string;
  appearance: CharacterAppearance;
  stats: CharacterStats;
  skill: CharacterSkillSpec;
}

export interface CoachSpellSpec {
  id: CoachSpellId;
  tier: 1 | 2 | 3;
  name: string;
  cost: number;
  durationSec: number;
  shortDesc: string;
  color: string;
}

export interface CoachSpec {
  id: string;
  name: string;
  title: string;
  visualType: 'sauna_master' | 'noaidi_elder' | 'santa_claus' | 'troll_matriarch';
  spells: [CoachSpellSpec, CoachSpellSpec, CoachSpellSpec];
}

export interface TeamSpec {
  id: TeamId;
  name: string;
  shortName: string;
  tagline: string;
  factionType: 'nordic' | 'sami' | 'elf' | 'troll';
  primaryColor: string;
  secondaryColor: string;
  accentColor: string;
  helmetColor: string;
  jerseyTextColor: string;
  pantsColor?: string;
  awayKit: {
    primaryColor: string;
    secondaryColor: string;
    accentColor: string;
    helmetColor: string;
    jerseyTextColor: string;
    pantsColor: string;
  };
  coach: CoachSpec;
  roster: [
    CharacterSpec,
    CharacterSpec,
    CharacterSpec,
    CharacterSpec,
    CharacterSpec,
    CharacterSpec,
  ];
}

export const TEAMS: Record<TeamId, TeamSpec> = {
  nordic: {
    id: 'nordic',
    name: 'Nordic Ironblades',
    shortName: 'NORDIC',
    tagline: 'Sauna-forged grit, heavy timber checks & birch-blade snipes',
    factionType: 'nordic',
    primaryColor: '#283d54',
    secondaryColor: '#e9eff7',
    accentColor: '#e87d2e',
    helmetColor: '#243245',
    jerseyTextColor: '#ffffff',
    awayKit: {
      primaryColor: '#edf2f8',
      secondaryColor: '#1f3552',
      accentColor: '#f06c1f',
      helmetColor: '#f2f6fb',
      jerseyTextColor: '#1b2d44',
      pantsColor: '#1e2f46',
    },
    coach: {
      id: 'coach_vaino',
      name: 'Coach Väinö',
      title: 'Old Sauna Master',
      visualType: 'sauna_master',
      spells: [
        {
          id: 'sauna_steam_aura',
          tier: 1,
          name: 'Sauna Löyly Aura',
          cost: 35,
          durationSec: 8,
          shortDesc: '+22% team speed, stamina refill & melts hazards',
          color: '#ffae52',
        },
        {
          id: 'arctic_tailwind',
          tier: 2,
          name: 'Arctic Tailwind',
          cost: 65,
          durationSec: 7.5,
          shortDesc: "Howling wind sweeps the puck & skaters toward the opponent's end",
          color: '#7cd8ff',
        },
        {
          id: 'horn_of_pohjola',
          tier: 3,
          name: 'Horn of Pohjola',
          cost: 100,
          durationSec: 10,
          shortDesc: 'Unstoppable knockdown immunity & thunderous slap shots',
          color: '#ffd466',
        },
      ],
    },
    roster: [
      {
        id: 'nordic_g',
        name: 'Ilmari "Ice Wall"',
        number: 30,
        role: 'G',
        handedness: 'L',
        archetype: 'Stand-Up Wall',
        heightScale: 1.08,
        widthScale: 1.18,
        skinTone: '#f0c7a8',
        hairColor: '#dfd8c8',
        appearance: {
          modelKey: 'knight',
          hairStyle: 'viking_mane',
          facialHair: 'full_beard',
          faceFeature: 'fierce_brows',
          eyeColor: '#56c2ff',
          headgear: 'knight_visor',
        },
        stats: { speed: 6, accel: 6, shotPower: 5, passing: 7, checking: 8, balance: 10, trickiness: 5 },
        skill: {
          id: 'frost_crease_barrier',
          name: 'Frost Crease Wall',
          shortDesc: 'Raises crystalline ice shield across the crease front',
          cooldownSec: 12,
          durationSec: 3.5,
          color: '#88e3ff',
        },
      },
      {
        id: 'nordic_ld',
        name: 'Sisu-Pekka',
        number: 4,
        role: 'LD',
        handedness: 'L',
        archetype: 'Sauna Bruiser',
        heightScale: 1.06,
        widthScale: 1.14,
        skinTone: '#e8b996',
        hairColor: '#7a4b2a',
        appearance: {
          modelKey: 'barbarian',
          hairStyle: 'short_crop',
          facialHair: 'braided_beard',
          faceFeature: 'rosy_cheeks',
          eyeColor: '#6b8e4e',
          headgear: 'fur_ushanka',
        },
        stats: { speed: 7, accel: 7, shotPower: 8, passing: 7, checking: 9, balance: 9, trickiness: 5 },
        skill: {
          id: 'sauna_loyly_burst',
          name: 'Sauna Löyly Burst',
          shortDesc: 'Steam ring melts traps & blasts nearby attackers away',
          cooldownSec: 10,
          durationSec: 1.2,
          color: '#ffb464',
        },
      },
      {
        id: 'nordic_rd',
        name: 'Astrid Shield-Skater',
        number: 7,
        role: 'RD',
        handedness: 'R',
        archetype: 'Two-Way Enforcer',
        heightScale: 1.02,
        widthScale: 1.04,
        skinTone: '#f5d0b5',
        hairColor: '#efc862',
        appearance: {
          modelKey: 'knight',
          hairStyle: 'braids',
          facialHair: 'none',
          faceFeature: 'battle_scar',
          eyeColor: '#3f92d6',
          headgear: 'valkyrie_wings',
        },
        stats: { speed: 8, accel: 8, shotPower: 8, passing: 8, checking: 9, balance: 8, trickiness: 6 },
        skill: {
          id: 'valkyrie_shock_check',
          name: 'Valkyrie Shock-Check',
          shortDesc: 'Frost shockwave lunge with massive knockback',
          cooldownSec: 11,
          durationSec: 3.0,
          color: '#7cc8ff',
        },
      },
      {
        id: 'nordic_lw',
        name: 'Mikko Birchblade',
        number: 19,
        role: 'LW',
        handedness: 'L',
        archetype: 'Playmaker',
        heightScale: 0.99,
        widthScale: 0.98,
        skinTone: '#eec2a0',
        hairColor: '#4c3220',
        appearance: {
          modelKey: 'rogue',
          hairStyle: 'ponytail',
          facialHair: 'handlebar',
          faceFeature: 'happy_grin',
          eyeColor: '#499e63',
          headgear: 'knit_beanie',
        },
        stats: { speed: 8, accel: 8, shotPower: 7, passing: 10, checking: 6, balance: 7, trickiness: 8 },
        skill: {
          id: 'birch_split_fake',
          name: 'Birch-Split Decoy',
          shortDesc: 'Launches a phantom snow-puck decoy to fool goalies & AI',
          cooldownSec: 10,
          durationSec: 2.0,
          color: '#d8f1ff',
        },
      },
      {
        id: 'nordic_c',
        name: 'Kalevi the Captain',
        number: 11,
        role: 'C',
        handedness: 'R',
        archetype: 'Grit Leader',
        heightScale: 1.04,
        widthScale: 1.06,
        skinTone: '#eabfa0',
        hairColor: '#b85028',
        appearance: {
          modelKey: 'barbarian',
          hairStyle: 'viking_mane',
          facialHair: 'full_beard',
          faceFeature: 'fierce_brows',
          eyeColor: '#d99a32',
          headgear: 'viking_horns',
        },
        stats: { speed: 8, accel: 8, shotPower: 9, passing: 8, checking: 8, balance: 9, trickiness: 7 },
        skill: {
          id: 'sisu_rally',
          name: 'Sisu Rally',
          shortDesc: 'Golden aura boosts nearby teammates & blocks tripping',
          cooldownSec: 13,
          durationSec: 5.0,
          color: '#ffd166',
        },
      },
      {
        id: 'nordic_rw',
        name: 'Freja Snowrunner',
        number: 27,
        role: 'RW',
        handedness: 'R',
        archetype: 'Speed Sniper',
        heightScale: 0.97,
        widthScale: 0.93,
        skinTone: '#f9d8c0',
        hairColor: '#f6e7b8',
        appearance: {
          modelKey: 'rogue',
          hairStyle: 'long_wave',
          facialHair: 'none',
          faceFeature: 'freckles',
          eyeColor: '#5ecbff',
          headgear: 'knit_beanie',
        },
        stats: { speed: 10, accel: 9, shotPower: 9, passing: 7, checking: 6, balance: 6, trickiness: 8 },
        skill: {
          id: 'frost_trail_surge',
          name: 'Frost-Trail Surge',
          shortDesc: 'Blazing turbo dash leaving a slick ice ribbon behind',
          cooldownSec: 10,
          durationSec: 2.8,
          color: '#6ce5ff',
        },
      },
    ],
  },

  sami: {
    id: 'sami',
    name: 'Sápmi Aurora Runners',
    shortName: 'SÁPMI',
    tagline: 'Swift tundra skaters weaving lasso steals & Northern Lights magic',
    factionType: 'sami',
    primaryColor: '#0e7a8c',
    secondaryColor: '#d92638',
    accentColor: '#f7c942',
    helmetColor: '#0b5f70',
    jerseyTextColor: '#fff5cc',
    awayKit: {
      primaryColor: '#f5f1e6',
      secondaryColor: '#0b6b7d',
      accentColor: '#d92638',
      helmetColor: '#f5f1e6',
      jerseyTextColor: '#0b5868',
      pantsColor: '#125464',
    },
    coach: {
      id: 'coach_noaidi',
      name: 'Noaidi Elder',
      title: 'Aurora Drum Seer',
      visualType: 'noaidi_elder',
      spells: [
        {
          id: 'drumbeat_cadence',
          tier: 1,
          name: 'Drumbeat Cadence',
          cost: 35,
          durationSec: 9,
          shortDesc: '+35% pass speed & magnetic stick reception aura',
          color: '#f2bd3d',
        },
        {
          id: 'aurora_borealis_surge',
          tier: 2,
          name: 'Aurora Borealis Surge',
          cost: 65,
          durationSec: 8.5,
          shortDesc: 'Flares the sky — shots curve magnetically toward net corners',
          color: '#46f2b5',
        },
        {
          id: 'spectral_reindeer_stampede',
          tier: 3,
          name: 'Spectral Reindeer Stampede',
          cost: 100,
          durationSec: 6.5,
          shortDesc: '6 glowing spirit-reindeer gallop across center ice scattering foes',
          color: '#7efce0',
        },
      ],
    },
    roster: [
      {
        id: 'sami_g',
        name: 'Áilu Glacier-Eye',
        number: 1,
        role: 'G',
        handedness: 'R',
        archetype: 'Reflex Butterfly',
        heightScale: 1.0,
        widthScale: 1.04,
        skinTone: '#e6b896',
        hairColor: '#1d1716',
        appearance: {
          modelKey: 'knight',
          hairStyle: 'ponytail',
          facialHair: 'goatee',
          faceFeature: 'aurora_paint',
          eyeColor: '#3af2b5',
          headgear: 'four_winds_crown',
        },
        stats: { speed: 8, accel: 9, shotPower: 6, passing: 8, checking: 5, balance: 7, trickiness: 8 },
        skill: {
          id: 'aurora_mirror',
          name: 'Aurora Mirror',
          shortDesc: 'Shimmering afterimage guards both posts simultaneously',
          cooldownSec: 12,
          durationSec: 3.0,
          color: '#45f5c0',
        },
      },
      {
        id: 'sami_ld',
        name: 'Biret Suohpan',
        number: 5,
        role: 'LD',
        handedness: 'L',
        archetype: 'Lasso Sweeper',
        heightScale: 0.98,
        widthScale: 0.95,
        skinTone: '#dfb08e',
        hairColor: '#36231a',
        appearance: {
          modelKey: 'rogue',
          hairStyle: 'braids',
          facialHair: 'none',
          faceFeature: 'aurora_paint',
          eyeColor: '#d99a32',
          headgear: 'beaded_band',
        },
        stats: { speed: 9, accel: 9, shotPower: 6, passing: 9, checking: 6, balance: 7, trickiness: 9 },
        skill: {
          id: 'lasso_puck_snatch',
          name: 'Suohpan Lasso',
          shortDesc: 'Whips a glowing braided lasso to yank the puck from 7.6m away',
          cooldownSec: 9,
          durationSec: 0.8,
          color: '#f2bd3d',
        },
      },
      {
        id: 'sami_rd',
        name: 'Nils Tundra-Stride',
        number: 8,
        role: 'RD',
        handedness: 'R',
        archetype: 'Mobile Rusher',
        heightScale: 1.03,
        widthScale: 1.04,
        skinTone: '#d9a988',
        hairColor: '#281d18',
        appearance: {
          modelKey: 'barbarian',
          hairStyle: 'short_crop',
          facialHair: 'stubble',
          faceFeature: 'fierce_brows',
          eyeColor: '#4f3a29',
          headgear: 'four_winds_crown',
        },
        stats: { speed: 9, accel: 9, shotPower: 7, passing: 8, checking: 8, balance: 8, trickiness: 7 },
        skill: {
          id: 'stag_rush',
          name: 'Stag Rush',
          shortDesc: 'Swift antler-aura charge shrugging off hits & knocking foes wide',
          cooldownSec: 10,
          durationSec: 2.2,
          color: '#6bf7ce',
        },
      },
      {
        id: 'sami_lw',
        name: 'Máret Joik-Weaver',
        number: 14,
        role: 'LW',
        handedness: 'L',
        archetype: 'Harmonic Trickster',
        heightScale: 0.95,
        widthScale: 0.92,
        skinTone: '#ebbca0',
        hairColor: '#4a2326',
        appearance: {
          modelKey: 'mage',
          hairStyle: 'long_wave',
          facialHair: 'none',
          faceFeature: 'rosy_cheeks',
          eyeColor: '#7a7cff',
          headgear: 'aurora_hood',
        },
        stats: { speed: 9, accel: 10, shotPower: 7, passing: 9, checking: 5, balance: 6, trickiness: 10 },
        skill: {
          id: 'harmonic_pulse',
          name: 'Joik Harmonic Wave',
          shortDesc: 'Emerald melody ring slows nearby enemies & disrupts pokes',
          cooldownSec: 11,
          durationSec: 3.5,
          color: '#52e8ff',
        },
      },
      {
        id: 'sami_c',
        name: 'Jovnna Star-Runner',
        number: 99,
        role: 'C',
        handedness: 'L',
        archetype: 'Phase Deker',
        heightScale: 0.99,
        widthScale: 0.95,
        skinTone: '#e5b796',
        hairColor: '#15151a',
        appearance: {
          modelKey: 'rogue',
          hairStyle: 'topknot',
          facialHair: 'none',
          faceFeature: 'aurora_paint',
          eyeColor: '#46f2b5',
          headgear: 'four_winds_crown',
        },
        stats: { speed: 10, accel: 10, shotPower: 8, passing: 9, checking: 5, balance: 6, trickiness: 10 },
        skill: {
          id: 'aurora_blink_deke',
          name: 'Aurora Blink-Deke',
          shortDesc: 'Instant 3.8m shimmering phase-dash past any defender',
          cooldownSec: 9,
          durationSec: 0.5,
          color: '#46f2b5',
        },
      },
      {
        id: 'sami_rw',
        name: 'Sunná Snow-Owl',
        number: 22,
        role: 'RW',
        handedness: 'R',
        archetype: 'Aerial Finisher',
        heightScale: 0.94,
        widthScale: 0.91,
        skinTone: '#f0c5aa',
        hairColor: '#8d8b96',
        appearance: {
          modelKey: 'rogue',
          hairStyle: 'pigtails',
          facialHair: 'none',
          faceFeature: 'freckles',
          eyeColor: '#f2c13d',
          headgear: 'owl_feather_cap',
        },
        stats: { speed: 9, accel: 9, shotPower: 9, passing: 8, checking: 5, balance: 6, trickiness: 9 },
        skill: {
          id: 'owl_swoop_onetimer',
          name: 'Owl-Swoop Laser',
          shortDesc: 'Leaping curved snipe that locks onto the upper net corner',
          cooldownSec: 10,
          durationSec: 1.5,
          color: '#9b7dff',
        },
      },
    ],
  },

  santa: {
    id: 'santa',
    name: 'Team Santa',
    shortName: 'SANTA',
    tagline: 'Hyper-nimble workshop elves armed with toys, bells & Santa’s sleigh',
    factionType: 'elf',
    primaryColor: '#c41e2e',
    secondaryColor: '#1c6b3a',
    accentColor: '#ffcb52',
    helmetColor: '#c41e2e',
    jerseyTextColor: '#fff5d6',
    awayKit: {
      primaryColor: '#f7f4ee',
      secondaryColor: '#b81b2a',
      accentColor: '#1c7a40',
      helmetColor: '#f7f4ee',
      jerseyTextColor: '#a61625',
      pantsColor: '#175430',
    },
    coach: {
      id: 'coach_santa',
      name: 'Joulupukki (Santa)',
      title: 'Chief Toymaker & Coach',
      visualType: 'santa_claus',
      spells: [
        {
          id: 'nice_list_charm',
          tier: 1,
          name: 'Nice List Charm',
          cost: 35,
          durationSec: 10,
          shortDesc: 'Charms the Ref: elves get foul immunity & enemies get watched',
          color: '#ffe078',
        },
        {
          id: 'gift_drop_barrage',
          tier: 2,
          name: 'Gift Drop Barrage',
          cost: 65,
          durationSec: 11,
          shortDesc: 'Hurls 5 presents: buffs for elves, Jack-in-the-Box traps for foes!',
          color: '#ff5266',
        },
        {
          id: 'hyper_sleigh_flyby',
          tier: 3,
          name: 'Ho-Ho-Hyper Sleigh',
          cost: 100,
          durationSec: 9,
          shortDesc: 'Sleigh rockets overhead, turning the puck into a blazing Comet!',
          color: '#ffba42',
        },
      ],
    },
    roster: [
      {
        id: 'santa_g',
        name: 'Pate Chimney-Plug',
        number: 25,
        role: 'G',
        handedness: 'L',
        archetype: 'Acrobatic Elf',
        heightScale: 0.86,
        widthScale: 0.98,
        skinTone: '#f7cfb5',
        hairColor: '#eff2f7',
        appearance: {
          modelKey: 'knight',
          hairStyle: 'curly_puff',
          facialHair: 'full_beard',
          faceFeature: 'rosy_cheeks',
          eyeColor: '#48a4f2',
          headgear: 'tonttu_classic',
        },
        stats: { speed: 9, accel: 10, shotPower: 6, passing: 8, checking: 4, balance: 6, trickiness: 9 },
        skill: {
          id: 'wrapped_gift_wall',
          name: 'Wrapped-Gift Wall',
          shortDesc: 'Drops giant stacked presents in the crease to physically block shots',
          cooldownSec: 12,
          durationSec: 4.0,
          color: '#ff4d5e',
        },
      },
      {
        id: 'santa_ld',
        name: 'Pipari Gingerbread',
        number: 12,
        role: 'LD',
        handedness: 'L',
        archetype: 'Sticky Defender',
        heightScale: 0.84,
        widthScale: 0.94,
        skinTone: '#e8b692',
        hairColor: '#9c4c22',
        appearance: {
          modelKey: 'barbarian',
          hairStyle: 'curly_puff',
          facialHair: 'goatee',
          faceFeature: 'freckles',
          eyeColor: '#694426',
          headgear: 'tonttu_green_trim',
        },
        stats: { speed: 8, accel: 9, shotPower: 7, passing: 8, checking: 6, balance: 7, trickiness: 8 },
        skill: {
          id: 'molasses_glaze',
          name: 'Molasses Glaze',
          shortDesc: 'Spills sticky gingerbread syrup that heavily slows foes',
          cooldownSec: 10,
          durationSec: 7.0,
          color: '#c47428',
        },
      },
      {
        id: 'santa_rd',
        name: 'Kello-Kalle',
        number: 24,
        role: 'RD',
        handedness: 'R',
        archetype: 'Bell Disruptor',
        heightScale: 0.84,
        widthScale: 0.9,
        skinTone: '#f5ccb0',
        hairColor: '#d99c38',
        appearance: {
          modelKey: 'rogue',
          hairStyle: 'mohawk',
          facialHair: 'handlebar',
          faceFeature: 'happy_grin',
          eyeColor: '#36b864',
          headgear: 'tonttu_jester_bells',
        },
        stats: { speed: 9, accel: 9, shotPower: 7, passing: 8, checking: 6, balance: 6, trickiness: 8 },
        skill: {
          id: 'jingle_bell_ring',
          name: 'Jingle-Bell Shock',
          shortDesc: 'Sonic festive chime stuns & dazes nearby enemies',
          cooldownSec: 10,
          durationSec: 1.4,
          color: '#ffd857',
        },
      },
      {
        id: 'santa_lw',
        name: 'Rusetti Ribbon',
        number: 77,
        role: 'LW',
        handedness: 'R',
        archetype: 'Spin Trickster',
        heightScale: 0.81,
        widthScale: 0.86,
        skinTone: '#fad7c0',
        hairColor: '#a82c24',
        appearance: {
          modelKey: 'mage',
          hairStyle: 'pigtails',
          facialHair: 'none',
          faceFeature: 'rosy_cheeks',
          eyeColor: '#48b8ff',
          headgear: 'tonttu_striped',
        },
        stats: { speed: 10, accel: 10, shotPower: 7, passing: 9, checking: 4, balance: 5, trickiness: 10 },
        skill: {
          id: 'ribbon_spin_storm',
          name: 'Ribbon Spin-Storm',
          shortDesc: 'Invulnerable hyper Spin-O-Rama shielding the puck past checks',
          cooldownSec: 9,
          durationSec: 2.0,
          color: '#ff6b8b',
        },
      },
      {
        id: 'santa_c',
        name: 'Tähti Star-Sprinter',
        number: 10,
        role: 'C',
        handedness: 'L',
        archetype: 'Warp Speedster',
        heightScale: 0.82,
        widthScale: 0.86,
        skinTone: '#f6d0b6',
        hairColor: '#f5d264',
        appearance: {
          modelKey: 'rogue',
          hairStyle: 'ponytail',
          facialHair: 'none',
          faceFeature: 'happy_grin',
          eyeColor: '#33d9b8',
          headgear: 'tonttu_star_tip',
        },
        stats: { speed: 10, accel: 10, shotPower: 8, passing: 9, checking: 4, balance: 5, trickiness: 9 },
        skill: {
          id: 'sleigh_bell_warp',
          name: 'Sleigh-Bell Warp',
          shortDesc: 'Sparkling warp speed with razor-sharp zero-drift turns',
          cooldownSec: 9,
          durationSec: 3.5,
          color: '#ffe375',
        },
      },
      {
        id: 'santa_rw',
        name: 'Paukku Cracker',
        number: 88,
        role: 'RW',
        handedness: 'R',
        archetype: 'Gadget Sniper',
        heightScale: 0.83,
        widthScale: 0.88,
        skinTone: '#f2c5a6',
        hairColor: '#e85d24',
        appearance: {
          modelKey: 'mage',
          hairStyle: 'mohawk',
          facialHair: 'stubble',
          faceFeature: 'workshop_goggles',
          eyeColor: '#f0a426',
          headgear: 'tonttu_classic',
        },
        stats: { speed: 9, accel: 9, shotPower: 10, passing: 7, checking: 5, balance: 5, trickiness: 8 },
        skill: {
          id: 'christmas_cracker_slap',
          name: 'Cracker Slap-Boom',
          shortDesc: 'Explosive spark-laced shot that blasts past or knocks back goalies',
          cooldownSec: 11,
          durationSec: 3.0,
          color: '#ff7d38',
        },
      },
    ],
  },

  trolls: {
    id: 'trolls',
    name: 'Peikko Snotgurgles',
    shortName: 'TROLLS',
    tagline: 'Hulking swamp trolls, mucus traps, bone-clubs & filthy referee bribes',
    factionType: 'troll',
    primaryColor: '#4c752b',
    secondaryColor: '#36312a',
    accentColor: '#98f22c',
    helmetColor: '#3a4a2b',
    jerseyTextColor: '#d2ff75',
    awayKit: {
      primaryColor: '#dcd6e6',
      secondaryColor: '#5d2f7a',
      accentColor: '#b86bff',
      helmetColor: '#4b2663',
      jerseyTextColor: '#2a1438',
      pantsColor: '#3a1f4f',
    },
    coach: {
      id: 'coach_krakmamma',
      name: 'Kräk-Mamma',
      title: 'Grand Swamp-Troll Boss',
      visualType: 'troll_matriarch',
      spells: [
        {
          id: 'stinky_fish_distraction',
          tier: 1,
          name: 'Stinky Fish Bribe',
          cost: 35,
          durationSec: 8,
          shortDesc: 'Tosses rotten herring onto ice — Ref gets distracted ignoring fouls!',
          color: '#a8f042',
        },
        {
          id: 'snot_slush_mire',
          tier: 2,
          name: 'Snot-Slush Mire',
          cost: 65,
          durationSec: 8.5,
          shortDesc: 'Floods enemy zone with bubbling green bog-snot slowing non-trolls',
          color: '#7be820',
        },
        {
          id: 'troll_stomp_quake',
          tier: 3,
          name: 'Troll-Stomp Quake',
          cost: 100,
          durationSec: 3.5,
          shortDesc: 'Earthquake slams the boards, knocking loose pucks & tripping foes!',
          color: '#c4ff4d',
        },
      ],
    },
    roster: [
      {
        id: 'troll_g',
        name: 'Gorgul Belly-Blocker',
        number: 0,
        role: 'G',
        handedness: 'R',
        archetype: 'Colossal Blocker',
        heightScale: 1.18,
        widthScale: 1.36,
        skinTone: '#6f8752',
        hairColor: '#2a331f',
        appearance: {
          modelKey: 'barbarian',
          hairStyle: 'shaggy_moss',
          facialHair: 'big_fangs',
          faceFeature: 'big_snout',
          eyeColor: '#ffdf38',
          headgear: 'iron_pot',
        },
        stats: { speed: 6, accel: 6, shotPower: 7, passing: 5, checking: 10, balance: 10, trickiness: 4 },
        skill: {
          id: 'tundra_belch',
          name: 'Tundra Belch Gust',
          shortDesc: 'Massive green burp cone blows pucks & attackers out of the crease',
          cooldownSec: 11,
          durationSec: 1.2,
          color: '#9af538',
        },
      },
      {
        id: 'troll_ld',
        name: 'Snot-Snout',
        number: 66,
        role: 'LD',
        handedness: 'L',
        archetype: 'Slime Trapper',
        heightScale: 1.06,
        widthScale: 1.2,
        skinTone: '#82a354',
        hairColor: '#507024',
        appearance: {
          modelKey: 'mage',
          hairStyle: 'mohawk',
          facialHair: 'troll_tusks',
          faceFeature: 'big_snout',
          eyeColor: '#a6ff24',
          headgear: 'shroom_cap',
        },
        stats: { speed: 6, accel: 6, shotPower: 8, passing: 6, checking: 9, balance: 9, trickiness: 6 },
        skill: {
          id: 'mucus_splat',
          name: 'Mucus Splat',
          shortDesc: 'Launches a glowing snot puddle that spins out enemy skaters',
          cooldownSec: 9,
          durationSec: 7.5,
          color: '#9cf52c',
        },
      },
      {
        id: 'troll_rd',
        name: 'Boulder-Back',
        number: 99,
        role: 'RD',
        handedness: 'R',
        archetype: 'Wrecking Ball',
        heightScale: 1.15,
        widthScale: 1.28,
        skinTone: '#5e704c',
        hairColor: '#363b30',
        appearance: {
          modelKey: 'knight',
          hairStyle: 'shaggy_moss',
          facialHair: 'big_fangs',
          faceFeature: 'cyclops_brow',
          eyeColor: '#ff7b24',
          headgear: 'ram_horns',
        },
        stats: { speed: 6, accel: 6, shotPower: 9, passing: 5, checking: 10, balance: 10, trickiness: 4 },
        skill: {
          id: 'avalanche_slam',
          name: 'Avalanche Slam',
          shortDesc: 'Tucks into a rolling moss boulder bowling through everyone',
          cooldownSec: 11,
          durationSec: 2.0,
          color: '#7da64b',
        },
      },
      {
        id: 'troll_lw',
        name: 'Bog-Snitch',
        number: 13,
        role: 'LW',
        handedness: 'L',
        archetype: 'Sneaky Goblin',
        heightScale: 0.92,
        widthScale: 1.0,
        skinTone: '#90ad5c',
        hairColor: '#394f1c',
        appearance: {
          modelKey: 'rogue',
          hairStyle: 'pigtails',
          facialHair: 'troll_tusks',
          faceFeature: 'fierce_brows',
          eyeColor: '#eaff38',
          headgear: 'spiky_horns',
        },
        stats: { speed: 9, accel: 9, shotPower: 7, passing: 8, checking: 7, balance: 6, trickiness: 9 },
        skill: {
          id: 'stink_cloud_shroud',
          name: 'Stink-Cloud Shroud',
          shortDesc: 'Murky swamp gas blinds the Referee & obscures defenders',
          cooldownSec: 12,
          durationSec: 5.5,
          color: '#8bd42a',
        },
      },
      {
        id: 'troll_c',
        name: 'Gurgle-King',
        number: 42,
        role: 'C',
        handedness: 'R',
        archetype: 'Slime Bruiser',
        heightScale: 1.12,
        widthScale: 1.24,
        skinTone: '#6d8a47',
        hairColor: '#232919',
        appearance: {
          modelKey: 'barbarian',
          hairStyle: 'viking_mane',
          facialHair: 'braided_beard',
          faceFeature: 'battle_scar',
          eyeColor: '#98ff2b',
          headgear: 'moss_crown',
        },
        stats: { speed: 7, accel: 7, shotPower: 9, passing: 7, checking: 10, balance: 9, trickiness: 6 },
        skill: {
          id: 'slime_lash_steal',
          name: 'Slime-Lash Steal',
          shortDesc: 'Stretchy goo lash slows target & yanks the puck away',
          cooldownSec: 10,
          durationSec: 0.9,
          color: '#a8ff3d',
        },
      },
      {
        id: 'troll_rw',
        name: 'Moss-Tosser',
        number: 71,
        role: 'RW',
        handedness: 'L',
        archetype: 'Pinball Shooter',
        heightScale: 1.05,
        widthScale: 1.14,
        skinTone: '#7a9454',
        hairColor: '#5e782c',
        appearance: {
          modelKey: 'rogue_hooded',
          hairStyle: 'curly_puff',
          facialHair: 'troll_tusks',
          faceFeature: 'cyclops_brow',
          eyeColor: '#c8ff3d',
          headgear: 'broken_horn',
        },
        stats: { speed: 7, accel: 7, shotPower: 10, passing: 6, checking: 9, balance: 9, trickiness: 6 },
        skill: {
          id: 'ricochet_boulder_slap',
          name: 'Ricochet Muck-Slap',
          shortDesc: 'Coats puck in bouncy troll goo for chaotic high-speed ricochets',
          cooldownSec: 10,
          durationSec: 4.0,
          color: '#b8ff47',
        },
      },
    ],
  },
};

export const TEAM_ORDER: TeamId[] = ['santa', 'nordic', 'sami', 'trolls'];
