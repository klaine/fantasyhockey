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
    decorations.brazierPositions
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
    forest,
    particles.group
  );

  // Runtime atmosphere state
  let auroraIntensity = 1.05;
  let snowIntensity = 0.85;

  const setQuality = (level: QualityLevel) => {
    engine.setQuality(level);
    lighting.setQuality(level);
    particles.setQuality(level);
  };

  const overlay = new Overlay({
    onPresetSelect: (preset) => cameraRig.goToPreset(preset),
    onAuroraChange: (val) => {
      auroraIntensity = val;
    },
    onSnowChange: (val) => {
      snowIntensity = val;
    },
    onAutoOrbitToggle: (enabled) => cameraRig.setAutoOrbit(enabled),
    onQualityChange: setQuality,
  });

  window.addEventListener('resize', () => engine.resize());

  // Render loop
  const clock = new THREE.Clock();
  let firstFrameDone = false;

  const animate = () => {
    requestAnimationFrame(animate);
    const delta = Math.min(clock.getDelta(), 0.05);
    const elapsed = clock.elapsedTime;

    cameraRig.update(delta);
    sky.update(elapsed, auroraIntensity);
    aurora.update(elapsed, auroraIntensity);
    lighting.update(elapsed, auroraIntensity);
    christmasTree.update(elapsed);
    decorations.update(elapsed);
    particles.update(elapsed, delta, snowIntensity);

    engine.render();

    if (!firstFrameDone) {
      firstFrameDone = true;
      requestAnimationFrame(() => overlay.hideLoading());
    }
  };

  animate();
}

bootstrap();
