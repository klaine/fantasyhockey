import './style.css';
import * as THREE from 'three';
import { Engine } from './core/Engine';
import { CameraRig } from './core/CameraRig';
import { AssetFactory } from './core/AssetFactory';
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
import { Overlay } from './ui/Overlay';
import type { QualityLevel } from './config/settings';

function bootstrap(): void {
  const canvas = document.getElementById('scene-canvas') as HTMLCanvasElement | null;
  if (!canvas) {
    throw new Error('Missing #scene-canvas element');
  }

  const engine = new Engine(canvas);
  const cameraRig = new CameraRig(engine.camera, canvas);
  const assets = new AssetFactory();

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

  engine.scene.add(
    sky.group,
    aurora.group,
    lighting.group,
    terrain,
    rink,
    village.group,
    christmasTree.group,
    decorations.group,
    forest.group,
    particles.group
  );

  // Runtime atmosphere state
  let timeOfDay = 0.92;
  let auroraIntensity = 1.05;
  let snowIntensity = 0.85;

  const setQuality = (level: QualityLevel) => {
    engine.setQuality(level);
    lighting.setQuality(level);
    particles.setQuality(level);
    engine.markShadowsDirty();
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
  });

  // Sync initial quality tier (auto-Low on software WebGL, High on GPU) & show active renderer
  const initialQuality = engine.getQuality();
  setQuality(initialQuality);
  overlay.setQualityUI(initialQuality);
  overlay.setRendererInfo(engine.diagnostics.rendererName);

  window.addEventListener('resize', () => engine.resize());

  // Render loop (pauses cleanly when tab is hidden to use 0% background CPU)
  const clock = new THREE.Clock();
  let firstFrameDone = false;
  let frameCount = 0;
  let fpsAccum = 0;
  let elapsed = 0;

  const animate = () => {
    requestAnimationFrame(animate);
    if (document.hidden) {
      clock.getDelta();
      return;
    }

    const rawDelta = clock.getDelta();
    const delta = Math.min(rawDelta, 0.05);
    elapsed += delta;

    const effectiveAurora =
      auroraIntensity *
      THREE.MathUtils.lerp(0.14, 1.0, THREE.MathUtils.smoothstep(timeOfDay, 0.16, 0.78));

    cameraRig.update(delta);
    sky.update(elapsed, effectiveAurora, timeOfDay);
    aurora.update(elapsed, effectiveAurora);
    lighting.update(elapsed, auroraIntensity, timeOfDay, engine.scene);
    christmasTree.update(elapsed);
    decorations.update(elapsed);
    forest.update(elapsed);
    particles.update(elapsed, delta, snowIntensity);

    engine.render();

    frameCount++;
    fpsAccum += rawDelta;
    if (fpsAccum >= 0.5) {
      overlay.setPerfStats(frameCount / fpsAccum);
      frameCount = 0;
      fpsAccum = 0;
    }

    if (!firstFrameDone) {
      firstFrameDone = true;
      requestAnimationFrame(() => overlay.hideLoading());
    }
  };

  animate();
}

bootstrap();
