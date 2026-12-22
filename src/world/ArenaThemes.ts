import * as THREE from 'three';
import type { TeamId } from '../config/teams';
import { mergeStatic } from '../core/mergeStatic';
import type { AssetFactory } from '../core/AssetFactory';
import type { SkyPalette, SkySystem } from '../shaders/skyShader';
import type { AuroraPalette, AuroraSystem } from '../shaders/auroraShader';
import type { LightingSystem, LightingThemeConfig } from './Lighting';
import type { TerrainSystem, TerrainThemeConfig } from './Terrain';
import type { ForestSystem, ForestThemeConfig } from './Forest';
import type { ParticleSystems } from './Particles';
import type { ThemeSurroundingsResult } from './themes/themeHelpers';
import { createNordicTheme } from './themes/nordicTheme';
import { createSamiTheme } from './themes/samiTheme';
import { createTrollsTheme } from './themes/trollsTheme';
import { createTerrainLandforms, type TerrainLandformsResult } from './themes/terrainLandforms';

export type ArenaThemeId = TeamId;

export interface ArenaThemeMeta {
  id: ArenaThemeId;
  shortLabel: string;
  arenaName: string;
  eyebrow: string;
  subtitle: string;
  sky: SkyPalette;
  aurora: AuroraPalette;
  lighting: LightingThemeConfig;
  terrain: TerrainThemeConfig;
  forest: ForestThemeConfig;
  particles: {
    snowColor: string;
    smokeColor: string;
    emberColor: string;
    steamColor: string;
  };
}

export const ARENA_THEMES: Record<ArenaThemeId, ArenaThemeMeta> = {
  santa: {
    id: 'santa',
    shortLabel: 'Santa',
    arenaName: 'Korvatunturi Square',
    eyebrow: 'LAPLAND · CHRISTMAS VILLAGE',
    subtitle: 'Christmas Village',
    sky: {
      duskHorizon: '#ad6152',
      duskMid: '#38477a',
      duskZenith: '#142957',
      blueHorizon: '#2e3d6b',
      blueMid: '#102047',
      blueZenith: '#060c21',
      nightHorizon: '#0e1c36',
      nightMid: '#060d20',
      nightZenith: '#02040b',
      auroraGlowTint: '#051c1a',
      moonHaloTint: '#85bdff',
    },
    aurora: {
      bottomColor: '#1ff094',
      midColor: '#1abde0',
      topColor: '#8f3df2',
      intensityMult: 1.0,
    },
    lighting: {
      duskHemiSky: '#9fb8e2',
      blueHemiSky: '#6387c4',
      nightHemiSky: '#4775b8',
      duskHemiGround: '#5a5473',
      blueHemiGround: '#273a5c',
      nightHemiGround: '#15253d',
      duskDirColor: '#ffbe92',
      blueDirColor: '#b6ccfa',
      nightDirColor: '#a8ceff',
      duskFogColor: '#4d465c',
      blueFogColor: '#192846',
      nightFogColor: '#081326',
      fogDensity: 0.0052,
      auroraLightColor: '#3af2b5',
      rinkLightColor: '#ffc878',
      landmarkLightColor: '#ffad4a',
      landmarkLightIntensity: 46,
      brazierLightColorA: '#ff7e2e',
      brazierLightColorB: '#ff8436',
    },
    terrain: {
      biomeId: 'santa',
      snowTint: '#ffffff',
      cobbleTint: '#ffffff',
      cobbleCreepColor: '#d6e6f7',
      cobbleMossColor: '#486634',
      cobbleMossStrength: 0.0,
      boulderTint: '#ffffff',
      boulderCapColor: '#d9e8fa',
      sparkleColor: '#d9f2ff',
      sparkleStrength: 0.72,
      valleyColor: '#cadcf0',
      valleyStrength: 0.0,
      ridgeColor: '#eef6ff',
      rockColor: '#5d6b7c',
      rockStrength: 0.14,
      frostCoverage: 1.0,
    },
    forest: {
      biomeId: 'santa',
      trunkColor: '#4a3222',
      palette: ['#c8e2d2', '#d6ece0', '#b6d4c4', '#e0f0e6'],
      snowAmount: 0.64,
      snowTintA: '#c2d9f5',
      snowTintB: '#ebf5ff',
      showDistantCabins: true,
    },
    particles: {
      snowColor: '#ebf5ff',
      smokeColor: '#a8bdd8',
      emberColor: '#ff9d3b',
      steamColor: '#e8f1ff',
    },
  },

  nordic: {
    id: 'nordic',
    shortLabel: 'Nordic',
    arenaName: 'Pohjola Sauna Hall',
    eyebrow: 'IRONFJORD · TIMBER & STEAM',
    subtitle: 'Nordic Forge Village',
    sky: {
      duskHorizon: '#8a6c68',
      duskMid: '#2d3f64',
      duskZenith: '#111f3d',
      blueHorizon: '#2a3d5a',
      blueMid: '#122238',
      blueZenith: '#070f1d',
      nightHorizon: '#122134',
      nightMid: '#070f1c',
      nightZenith: '#03060e',
      auroraGlowTint: '#091f2e',
      moonHaloTint: '#a6d2ff',
    },
    aurora: {
      bottomColor: '#56c2ff',
      midColor: '#7be0f5',
      topColor: '#ffd480',
      intensityMult: 0.92,
    },
    lighting: {
      duskHemiSky: '#8faac9',
      blueHemiSky: '#5878a3',
      nightHemiSky: '#3f638f',
      duskHemiGround: '#4a4e61',
      blueHemiGround: '#243045',
      nightHemiGround: '#141e2e',
      duskDirColor: '#ffc8a0',
      blueDirColor: '#b0c8eb',
      nightDirColor: '#9ec4f0',
      duskFogColor: '#3f4252',
      blueFogColor: '#192538',
      nightFogColor: '#0a1421',
      fogDensity: 0.0056,
      auroraLightColor: '#6bcaff',
      rinkLightColor: '#ffb570',
      landmarkLightColor: '#ff8a2e',
      landmarkLightIntensity: 68,
      brazierLightColorA: '#ff7b24',
      brazierLightColorB: '#ff9638',
    },
    terrain: {
      biomeId: 'nordic',
      snowTint: '#dfe9f4',
      cobbleTint: '#7a8a9c',
      cobbleCreepColor: '#b5c8dc',
      cobbleMossColor: '#3a4a58',
      cobbleMossStrength: 0.25,
      boulderTint: '#6c7c8f',
      boulderCapColor: '#bfd0e4',
      sparkleColor: '#d2e8ff',
      sparkleStrength: 0.52,
      valleyColor: '#506173',
      valleyStrength: 0.58,
      ridgeColor: '#d5e4f4',
      rockColor: '#253140',
      rockStrength: 0.96,
      frostCoverage: 0.72,
    },
    forest: {
      biomeId: 'nordic',
      trunkColor: '#3d3733',
      palette: ['#a6bec7', '#b8cdd4', '#94b0ba', '#c8d9df'],
      snowAmount: 0.44,
      snowTintA: '#b8cbe0',
      snowTintB: '#e3edf8',
      showDistantCabins: false,
    },
    particles: {
      snowColor: '#e4f0ff',
      smokeColor: '#c0cfde',
      emberColor: '#ff8f2e',
      steamColor: '#f0f6ff',
    },
  },

  sami: {
    id: 'sami',
    shortLabel: 'Sápmi',
    arenaName: 'Sápmi Aurora Camp',
    eyebrow: 'TUNDRA FELL · NORTHERN LIGHTS',
    subtitle: 'Sámi Lavvu Camp',
    sky: {
      duskHorizon: '#8a5068',
      duskMid: '#24486e',
      duskZenith: '#0a2040',
      blueHorizon: '#16455c',
      blueMid: '#0a2640',
      blueZenith: '#040e24',
      nightHorizon: '#092433',
      nightMid: '#041224',
      nightZenith: '#020612',
      auroraGlowTint: '#0c3b36',
      moonHaloTint: '#6af5d6',
    },
    aurora: {
      bottomColor: '#2bffb8',
      midColor: '#26d9ff',
      topColor: '#c859ff',
      intensityMult: 1.48,
    },
    lighting: {
      duskHemiSky: '#82c4cf',
      blueHemiSky: '#4296b0',
      nightHemiSky: '#2d7d99',
      duskHemiGround: '#3e5363',
      blueHemiGround: '#1a3647',
      nightHemiGround: '#102433',
      duskDirColor: '#ffd4b8',
      blueDirColor: '#9ee8f5',
      nightDirColor: '#8ae8f2',
      duskFogColor: '#364454',
      blueFogColor: '#112a3d',
      nightFogColor: '#061926',
      fogDensity: 0.0046,
      auroraLightColor: '#46f2b5',
      rinkLightColor: '#ffe0a3',
      landmarkLightColor: '#46f2b5',
      landmarkLightIntensity: 62,
      brazierLightColorA: '#ffd254',
      brazierLightColorB: '#46f2b5',
    },
    terrain: {
      biomeId: 'sami',
      snowTint: '#ebf7fc',
      cobbleTint: '#9eb6c2',
      cobbleCreepColor: '#d4eff7',
      cobbleMossColor: '#4e6f78',
      cobbleMossStrength: 0.16,
      boulderTint: '#8ba2ab',
      boulderCapColor: '#dff5fc',
      sparkleColor: '#8cffdc',
      sparkleStrength: 0.98,
      valleyColor: '#a6cdd9',
      valleyStrength: 0.44,
      ridgeColor: '#e8fbff',
      rockColor: '#3d5c69',
      rockStrength: 0.62,
      frostCoverage: 1.0,
    },
    forest: {
      biomeId: 'sami',
      trunkColor: '#5c4b3b',
      palette: ['#c2eae2', '#d2f2ec', '#addcd6', '#e0f7f3'],
      snowAmount: 0.78,
      snowTintA: '#c6eef2',
      snowTintB: '#f0fcff',
      showDistantCabins: false,
    },
    particles: {
      snowColor: '#d4fff5',
      smokeColor: '#a6cad6',
      emberColor: '#ffd254',
      steamColor: '#e3f9ff',
    },
  },

  trolls: {
    id: 'trolls',
    shortLabel: 'Trolls',
    arenaName: 'Peikko Frozen Bog',
    eyebrow: 'MOSSY HOLLOW · SWAMP MIST',
    subtitle: 'Troll Bog Sanctuary',
    sky: {
      duskHorizon: '#635c42',
      duskMid: '#2f3842',
      duskZenith: '#141a24',
      blueHorizon: '#2b3830',
      blueMid: '#162124',
      blueZenith: '#0a0f14',
      nightHorizon: '#16241b',
      nightMid: '#0b1414',
      nightZenith: '#05080b',
      auroraGlowTint: '#1a360d',
      moonHaloTint: '#a8f06a',
    },
    aurora: {
      bottomColor: '#98f22c',
      midColor: '#52c44d',
      topColor: '#9b4dff',
      intensityMult: 1.18,
    },
    lighting: {
      duskHemiSky: '#8c9c6b',
      blueHemiSky: '#586e4c',
      nightHemiSky: '#3b5236',
      duskHemiGround: '#3d3b2c',
      blueHemiGround: '#21261a',
      nightHemiGround: '#141a10',
      duskDirColor: '#d9d48c',
      blueDirColor: '#a4bf92',
      nightDirColor: '#96b884',
      duskFogColor: '#3a3f2f',
      blueFogColor: '#1b2619',
      nightFogColor: '#0e170d',
      fogDensity: 0.0074,
      auroraLightColor: '#98f22c',
      rinkLightColor: '#d8f09c',
      landmarkLightColor: '#98f22c',
      landmarkLightIntensity: 70,
      brazierLightColorA: '#98f22c',
      brazierLightColorB: '#b86bff',
    },
    terrain: {
      biomeId: 'trolls',
      snowTint: '#6c7c56',
      cobbleTint: '#545944',
      cobbleCreepColor: '#5d7346',
      cobbleMossColor: '#324a1e',
      cobbleMossStrength: 0.72,
      boulderTint: '#4f5741',
      boulderCapColor: '#5a733f',
      sparkleColor: '#aaff4d',
      sparkleStrength: 0.36,
      valleyColor: '#26331b',
      valleyStrength: 0.92,
      ridgeColor: '#6d7d59',
      rockColor: '#323828',
      rockStrength: 0.92,
      frostCoverage: 0.25,
    },
    forest: {
      biomeId: 'trolls',
      trunkColor: '#332c20',
      palette: ['#6e7a52', '#5b6b42', '#7e8a5c', '#52613b'],
      snowAmount: 0.2,
      snowTintA: '#7a9163',
      snowTintB: '#9eb086',
      showDistantCabins: false,
    },
    particles: {
      snowColor: '#baff6b',
      smokeColor: '#7c9466',
      emberColor: '#98f22c',
      steamColor: '#b4eb73',
    },
  },
};

export interface ArenaThemeDeps {
  scene: THREE.Scene;
  assets: AssetFactory;
  sky: SkySystem;
  aurora: AuroraSystem;
  lighting: LightingSystem;
  terrain: TerrainSystem;
  forest: ForestSystem;
  particles: ParticleSystems;
  santaGroup: THREE.Group;
  santaSources: {
    chimneyTops: THREE.Vector3[];
    brazierPositions: THREE.Vector3[];
    steamSources: THREE.Vector3[];
  };
  onThemeChanged?: (meta: ArenaThemeMeta) => void;
}

export class ArenaThemeManager {
  private readonly root = new THREE.Group();
  private readonly deps: ArenaThemeDeps;
  private readonly cache = new Map<ArenaThemeId, ThemeSurroundingsResult>();
  private readonly landformCache = new Map<ArenaThemeId, TerrainLandformsResult>();
  private activeId: ArenaThemeId = 'santa';

  constructor(deps: ArenaThemeDeps) {
    this.deps = deps;
  }

  public get group(): THREE.Group {
    return this.root;
  }

  public getActiveTheme(): ArenaThemeId {
    return this.activeId;
  }

  public getActiveMeta(): ArenaThemeMeta {
    return ARENA_THEMES[this.activeId];
  }

  private getOrBuildTheme(id: Exclude<ArenaThemeId, 'santa'>): ThemeSurroundingsResult {
    const existing = this.cache.get(id);
    if (existing) return existing;

    const built =
      id === 'nordic'
        ? createNordicTheme(this.deps.assets)
        : id === 'sami'
          ? createSamiTheme(this.deps.assets)
          : createTrollsTheme(this.deps.assets);

    mergeStatic(built.group, built.update);
    this.cache.set(id, built);
    this.root.add(built.group);

    const landforms = createTerrainLandforms(id, this.deps.assets);
    mergeStatic(landforms.group, landforms.update);
    this.landformCache.set(id, landforms);
    this.root.add(landforms.group);
    return built;
  }

  public setTheme(id: ArenaThemeId): void {
    if (id === this.activeId) return;
    this.activeId = id;
    const meta = ARENA_THEMES[id];

    // Toggle Santa's existing Christmas village vs. cached alternative theme groups
    this.deps.santaGroup.visible = id === 'santa';
    for (const [key, bundle] of this.cache) {
      bundle.group.visible = key === id;
    }
    for (const [key, lf] of this.landformCache) {
      lf.group.visible = key === id;
    }

    let sources = this.deps.santaSources;
    if (id !== 'santa') {
      const bundle = this.getOrBuildTheme(id);
      bundle.group.visible = true;
      const lf = this.landformCache.get(id);
      if (lf) lf.group.visible = true;
      sources = {
        chimneyTops: bundle.chimneyTops,
        brazierPositions: bundle.brazierPositions,
        steamSources: bundle.steamSources,
      };
    }

    this.deps.sky.setPalette(meta.sky);
    this.deps.aurora.setPalette(meta.aurora);
    this.deps.lighting.setTheme(meta.lighting, this.deps.scene);
    this.deps.terrain.setTheme(meta.terrain);
    this.deps.forest.setTheme(meta.forest);
    this.deps.particles.setTheme({
      ...meta.particles,
      chimneyTops: sources.chimneyTops,
      brazierPositions: sources.brazierPositions,
      steamSources: sources.steamSources,
    });

    this.deps.onThemeChanged?.(meta);
  }

  public update(elapsed: number): void {
    if (this.activeId === 'santa') return;
    this.cache.get(this.activeId)?.update(elapsed);
    this.landformCache.get(this.activeId)?.update(elapsed);
  }
}
