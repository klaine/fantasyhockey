import * as THREE from 'three';
import { Engine } from './core/Engine';
import { CameraRig } from './core/CameraRig';
import { AssetFactory } from './core/AssetFactory';
import { ModelLibrary } from './core/ModelLibrary';
import { createSkySystem } from './shaders/skyShader';
import { createAuroraSystem } from './shaders/auroraShader';
import { createLightingSystem } from './world/Lighting';
import { createTerrain } from './world/Terrain';
import { createHockeyRink } from './world/Rink';
import { createVillage } from './world/Village';
import { createChristmasTree } from './world/ChristmasTree';
import { createDecorations } from './world/Decorations';
import { createForest } from './world/Forest';
import { createParticleSystems } from './world/Particles';
import { ArenaThemeManager } from './world/ArenaThemes';
import { CrowdSystem } from './visuals/CrowdSystem';
import { mergeStatic } from './core/mergeStatic';
import { setContactShadow } from './visuals/CharacterBuilder';
import { IceMirror, SkateMarks } from './world/IceSurface';
import { REFLECT_LAYER } from './core/layers';
import { GameController } from './game/GameController';
import { Overlay } from './ui/Overlay';
import { MatchHUD } from './ui/MatchHUD';
import { PhoneHostBridge } from './controller/PhoneHostBridge';
import type { ReplayExportHooks } from './game/ReplayExporter';
import type { QualityLevel } from './config/settings';

/** Longest stretch simulated in one frame; anything longer (tab switch, hitch) is skipped. */
const MAX_FRAME_SEC = 0.125;
const MAX_SIM_STEP_SEC = 1 / 60;

export async function bootstrapDesktop(): Promise<void> {
  const canvas = document.getElementById('scene-canvas') as HTMLCanvasElement | null;
  if (!canvas) {
    throw new Error('Missing #scene-canvas element');
  }

  // Kick off GLB downloads immediately while building procedural 2D canvas textures in parallel
  const loadingFillEl = document.getElementById('loading-bar-fill');
  const loadingStatusEl = document.getElementById('loading-status');
  const modelsPromise = ModelLibrary.loadAll((frac, done, total) => {
    const pct = Math.max(4, Math.min(95, Math.round(frac * 95)));
    if (loadingFillEl) {
      loadingFillEl.classList.add('determinate');
      loadingFillEl.style.width = `${pct}%`;
    }
    if (loadingStatusEl) {
      loadingStatusEl.textContent = `Loading characters ${done}/${total} (${Math.round(frac * 100)}%)…`;
    }
  });
  const assets = new AssetFactory();
  await modelsPromise;
  if (loadingFillEl) loadingFillEl.style.width = '98%';
  if (loadingStatusEl) loadingStatusEl.textContent = 'Forging ice, timber, and Northern Lights…';

  const engine = new Engine(canvas);
  const cameraRig = new CameraRig(engine.camera, canvas);

  // Assemble the Lapland Fantasy Village world
  const sky = createSkySystem();
  const aurora = createAuroraSystem();
  const lighting = createLightingSystem();
  const terrain = createTerrain(assets);
  const rink = createHockeyRink(assets);
  const village = createVillage(assets);
  const christmasTree = createChristmasTree(assets);
  const decorations = createDecorations(assets, village.lightAnchors);
  const forest = createForest(assets);
  const particles = createParticleSystems(
    assets,
    village.chimneyTops,
    decorations.brazierPositions,
    village.steamSources
  );

  // Instanced cheering spectator crowd + wooden south bleachers
  const crowd = new CrowdSystem(assets);

  // Korvatunturi Clash Fantasy Hockey Game Controller
  const game = new GameController(rink, cameraRig, crowd, canvas, engine.camera);
  game.onRinkGeometryChanged = () => engine.markShadowsDirty();

  // Living ice: skate marks, reflections and player shadows
  const skateMarks = new SkateMarks();
  const iceMirror = new IceMirror();
  let iceDelta = 0;
  game.onIceResurfaced = (sweeping) => skateMarks.resurface(sweeping);
  engine.setPlayShadows(lighting.playLight, game.group);
  engine.beforeRender = () => {
    engine.withoutShadowPass(() => {
      skateMarks.render(engine.renderer, iceDelta);
      iceMirror.render(engine.renderer, engine.scene, engine.camera);
    });
    iceDelta = 0;
  };

  // Serverless WebRTC 2P Phone Controller bridge (Trystero — supports Home P1 & Away P2!)
  const phoneBridge = new PhoneHostBridge((side, remoteState) => {
    game.setPhoneInput(side, remoteState);
  });
  game.onHapticEvent = (kind) => phoneBridge.sendHaptic(kind);

  const santaGroup = new THREE.Group();
  santaGroup.add(village.group, christmasTree.group, decorations.group);
  mergeStatic(santaGroup, (t) => {
    christmasTree.update(t);
    decorations.update(t);
  });

  const titleEyebrowEl = document.querySelector<HTMLElement>('.title-eyebrow');
  const titleMainEl = document.querySelector<HTMLElement>('.title-main');

  const arenaThemes = new ArenaThemeManager({
    scene: engine.scene,
    assets,
    sky,
    aurora,
    lighting,
    terrain,
    forest,
    particles,
    santaGroup,
    santaSources: {
      chimneyTops: village.chimneyTops,
      brazierPositions: decorations.brazierPositions,
      steamSources: village.steamSources,
    },
    onThemeChanged: (meta) => {
      if (titleEyebrowEl) titleEyebrowEl.textContent = meta.eyebrow;
      if (titleMainEl) titleMainEl.textContent = meta.arenaName;
      engine.markShadowsDirty();
    },
  });

  // Track whether the user manually overrode the arena theme in the Atmosphere panel
  let arenaThemeOverride: 'auto' | 'santa' | 'nordic' | 'sami' | 'trolls' = 'auto';
  let currentHomeTeam: 'santa' | 'nordic' | 'sami' | 'trolls' = 'santa';
  const syncArenaTheme = () => {
    arenaThemes.setTheme(arenaThemeOverride === 'auto' ? currentHomeTeam : arenaThemeOverride);
  };

  engine.scene.add(
    sky.group,
    aurora.group,
    lighting.group,
    terrain.group,
    rink.group,
    santaGroup,
    arenaThemes.group,
    forest.group,
    particles.group,
    crowd.group,
    game.group
  );
  engine.scene.traverse((o) => {
    if ((o as THREE.Light).isLight) o.layers.enable(REFLECT_LAYER);
  });

  game.onHomeTeamChanged = (teamId) => {
    currentHomeTeam = teamId;
    syncArenaTheme();
  };

  // Runtime atmosphere state
  let timeOfDay = 0.92;
  let auroraIntensity = 1.05;
  let snowIntensity = 0.85;

  engine.onPixelRatio = (ratio) => particles.setPixelRatio(ratio);
  const setQuality = (level: QualityLevel) => {
    engine.setQuality(level);
    lighting.setQuality(level);
    particles.setQuality(level);
    crowd.setQuality(level);
    skateMarks.setResolution(level === 'high' ? 4096 : level === 'medium' ? 2048 : 1024);
    iceMirror.setEnabled(level === 'high');
    setContactShadow(level === 'low' ? 1 : 0.6);
  };

  const overlay = new Overlay({
    onPresetSelect: (preset) => cameraRig.goToPreset(preset),
    onTimeOfDayChange: (val) => {
      timeOfDay = val;
    },
    onAuroraChange: (val) => {
      auroraIntensity = val;
    },
    onSnowChange: (val) => {
      snowIntensity = val;
    },
    onAutoOrbitToggle: (enabled) => cameraRig.setAutoOrbit(enabled),
    onQualityChange: setQuality,
    onArenaThemeChange: (mode) => {
      arenaThemeOverride = mode;
      syncArenaTheme();
    },
  });

  let isExportingReplay = false;
  let savedExportState: ReturnType<typeof game.replay.getTrimState> | null = null;
  let elapsed = 0;

  const updateWorld = (dt: number) => {
    const boostedAurora = auroraIntensity + game.coachManager.auroraBoostAmount;
    const effectiveAurora =
      boostedAurora *
      THREE.MathUtils.lerp(0.14, 1.0, THREE.MathUtils.smoothstep(timeOfDay, 0.16, 0.78));
    const effectiveSnow = snowIntensity + game.coachManager.snowBoostAmount;

    cameraRig.update(dt > 0 ? dt : 0.001);
    sky.update(elapsed, effectiveAurora, timeOfDay);
    aurora.update(elapsed, effectiveAurora);
    lighting.update(elapsed, boostedAurora, timeOfDay, engine.scene);
    if (arenaThemes.getActiveTheme() === 'santa') {
      christmasTree.update(elapsed);
      decorations.update(elapsed);
    } else {
      arenaThemes.update(elapsed);
    }
    forest.update(elapsed);
    particles.update(elapsed, dt, effectiveSnow);
  };

  const replayExportHooks: ReplayExportHooks = {
    beginExport: (width, height, trimStartSec) => {
      isExportingReplay = true;
      savedExportState = game.replay.getTrimState();
      engine.setRenderOverride(width, height);
      game.replay.setPlaying(false);
      game.seekReplay(trimStartSec);
      const camMode = game.replay.getCameraMode();
      cameraRig.setReplayCameraMode(camMode, camMode !== 'free_orbit');
    },
    renderFrame: (dt) => {
      if (dt > 0) elapsed += dt;
      game.stepReplayExportFrame(dt);
      updateWorld(dt);
      engine.render();

      return { sourceCanvas: engine.canvas, snapshot: game.getHUDSnapshot() };
    },
    endExport: () => {
      engine.clearRenderOverride();
      if (savedExportState) {
        game.seekReplay(savedExportState.playheadSec);
        game.replay.setPlaying(savedExportState.wasPlaying);
        savedExportState = null;
      }
      isExportingReplay = false;
    },
  };

  const matchHud = new MatchHUD(game, phoneBridge, replayExportHooks);

  const initialQuality = engine.getQuality();
  setQuality(initialQuality);
  overlay.setQualityUI(initialQuality);
  overlay.setRendererInfo(engine.diagnostics.rendererName);

  let resizeRaf = 0;
  let orientTimer: number | null = null;
  const scheduleResize = () => {
    if (resizeRaf) return;
    resizeRaf = requestAnimationFrame(() => {
      resizeRaf = 0;
      engine.resize();
    });
  };
  window.addEventListener('resize', scheduleResize);
  window.visualViewport?.addEventListener('resize', scheduleResize);
  window.addEventListener('orientationchange', () => {
    scheduleResize();
    if (orientTimer !== null) clearTimeout(orientTimer);
    orientTimer = window.setTimeout(() => {
      orientTimer = null;
      scheduleResize();
    }, 220);
  });

  const cutIce = skateMarks.cut.bind(skateMarks);
  const clock = new THREE.Clock();
  let firstFrameDone = false;
  let frameCount = 0;
  let fpsAccum = 0;
  let lowFpsTicks = 0;
  let fpsPromptShown = false;

  const animate = () => {
    requestAnimationFrame(animate);
    if (document.hidden || isExportingReplay) {
      clock.getDelta();
      return;
    }

    const rawDelta = clock.getDelta();
    const delta = Math.min(rawDelta, MAX_FRAME_SEC);

    // Split long frames into steps of at most 1/60 s: the match keeps real-time speed at low frame rates,
    // and physics never sees a larger step than the one gameplay is tuned for.
    const gameDelta = game.warpTime(delta);
    const steps = Math.max(1, Math.ceil(gameDelta / MAX_SIM_STEP_SEC - 0.05));
    for (let i = 0; i < steps; i++) {
      elapsed += gameDelta / steps;
      game.update(gameDelta / steps, elapsed);
    }
    game.updateAmbience(delta);
    rink.setNearTowersFaded(
      engine.camera.position.z > 11 && !['menu', 'showcase', 'lineup'].includes(game.phase)
    );
    updateWorld(delta);
    iceDelta = delta;
    engine.render();
    game.traceSkates(cutIce);

    // Sync HUD snapshot & live phone controller telemetry
    const hudSnapshot = game.getHUDSnapshot();
    matchHud.sync(hudSnapshot);
    phoneBridge.syncHUD(hudSnapshot);

    engine.tuneResolution(rawDelta);
    frameCount++;
    fpsAccum += rawDelta;
    if (fpsAccum >= 0.5) {
      const fps = frameCount / fpsAccum;
      overlay.setPerfStats(fps);
      if (firstFrameDone && !fpsPromptShown && !engine.canTuneResolution && engine.getQuality() !== 'low') {
        if (fps < 26) {
          lowFpsTicks++;
          if (lowFpsTicks >= 8) {
            fpsPromptShown = true;
            overlay.showLowQualitySuggestion(() => {
              setQuality('low');
              overlay.setQualityUI('low');
            });
          }
        } else {
          lowFpsTicks = 0;
        }
      }
      frameCount = 0;
      fpsAccum = 0;
    }

    if (!firstFrameDone) {
      firstFrameDone = true;
      overlay.setLoadingProgress(1, 'Ready!');
      requestAnimationFrame(() => overlay.hideLoading());
    }
  };

  animate();
}
