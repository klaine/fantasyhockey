import * as THREE from 'three';
import { EffectComposer } from 'three/examples/jsm/postprocessing/EffectComposer.js';
import { RenderPass } from 'three/examples/jsm/postprocessing/RenderPass.js';
import { UnrealBloomPass } from 'three/examples/jsm/postprocessing/UnrealBloomPass.js';
import { OutputPass } from 'three/examples/jsm/postprocessing/OutputPass.js';
import { QUALITY_PRESETS, type QualityLevel } from '../config/settings';

export interface RendererDiagnostics {
  rendererName: string;
  isSoftware: boolean;
}

/** Most pixels High starts out drawing; about 2560 x 1700. */
const PIXEL_BUDGET = 4.4e6;
const MIN_RESOLUTION_SCALE = 0.62;
const TUNE_STEP = 0.86;
const TUNE_WINDOW_SEC = 1.5;
const TUNE_SETTLE_SEC = 3;
const SLOW_FRAME_SEC = 1 / 50;

export class Engine {
  public readonly canvas: HTMLCanvasElement;
  public readonly renderer: THREE.WebGLRenderer;
  public readonly scene: THREE.Scene;
  public readonly camera: THREE.PerspectiveCamera;
  public readonly composer: EffectComposer;
  public readonly bloomPass: UnrealBloomPass;
  public readonly diagnostics: RendererDiagnostics;
  private quality: QualityLevel = 'high';
  private useComposer = true;
  private hasRendered = false;
  private pipelineRequest = 0;
  private playLight: THREE.Light | null = null;
  private playRoot: THREE.Object3D | null = null;
  private playShadowsOn = true;
  private playShadowsDue = false;
  private inMirror = false;
  private readonly bakedLights: THREE.Light[] = [];
  private readonly casters: THREE.Object3D[] = [];
  /** Off-screen passes that must be ready before the main image, such as the ice reflection. */
  public beforeRender: (() => void) | null = null;
  private resolutionScale = 1;
  private tuneTime = 0;
  private tuneFrames = 0;
  private slowBefore = 0;
  private tuningDone = false;
  private readonly maxSamples: number;
  /** Told whenever the canvas resolution changes, so point sprites keep their size on screen. */
  public onPixelRatio: ((ratio: number) => void) | null = null;
  private renderOverride: { width: number; height: number } | null = null;

  constructor(canvas: HTMLCanvasElement) {
    this.canvas = canvas;

    this.renderer = new THREE.WebGLRenderer({
      canvas,
      antialias: true,
      powerPreference: 'high-performance',
    });
    this.renderer.shadowMap.enabled = true;
    this.renderer.shadowMap.type = THREE.PCFSoftShadowMap;
    // Static moonlight + static buildings/trees: bake shadows once instead of re-rendering 60x/sec
    this.renderer.shadowMap.autoUpdate = false;
    this.renderer.shadowMap.needsUpdate = true;
    this.splitShadowPass();

    this.renderer.toneMapping = THREE.ACESFilmicToneMapping;
    this.renderer.toneMappingExposure = 1.12;
    this.renderer.outputColorSpace = THREE.SRGBColorSpace;

    this.diagnostics = this.detectRendererDiagnostics();

    this.scene = new THREE.Scene();
    this.scene.background = new THREE.Color('#040814');
    this.scene.fog = new THREE.FogExp2('#081326', 0.0052);
    this.scene.environment = this.buildArcticEnvironmentMap();
    this.scene.environmentIntensity = 0.85;

    this.camera = new THREE.PerspectiveCamera(
      48,
      window.innerWidth / window.innerHeight,
      0.25,
      650
    );

    // Auto-select Low on CPU software rasterizers, Medium on mobile/touch GPUs, High on desktop GPUs
    const isCoarsePointer = window.matchMedia?.('(pointer: coarse)').matches ?? false;
    const isCompactTouch =
      navigator.maxTouchPoints > 0 && Math.min(window.innerWidth, window.innerHeight) <= 1024;
    const isMobileTouch = isCoarsePointer || isCompactTouch;

    // Avoid wasting VRAM/bandwidth with 4x MSAA on software or mobile GPUs
    this.maxSamples = this.diagnostics.isSoftware ? 0 : isMobileTouch ? 2 : 4;
    const renderTarget = new THREE.WebGLRenderTarget(
      window.innerWidth,
      window.innerHeight,
      {
        type: THREE.HalfFloatType,
        samples: this.maxSamples,
      }
    );

    this.composer = new EffectComposer(this.renderer, renderTarget);
    const renderPass = new RenderPass(this.scene, this.camera);
    this.composer.addPass(renderPass);

    const cfg = QUALITY_PRESETS[this.quality];
    this.bloomPass = new UnrealBloomPass(
      new THREE.Vector2(window.innerWidth, window.innerHeight),
      cfg.bloomStrength,
      cfg.bloomRadius,
      cfg.bloomThreshold
    );
    this.composer.addPass(this.bloomPass);

    const outputPass = new OutputPass();
    this.composer.addPass(outputPass);

    this.setQuality(this.diagnostics.isSoftware ? 'low' : isMobileTouch ? 'medium' : 'high');
    this.resize();
  }

  /**
   * Generates a procedural Arctic HDR PMREM environment map (polar sky + aurora zenith + warm village horizon)
   * so all PBR materials (ice, snow, metal, glass, damp stone) receive authentic image-based reflections.
   */
  private buildArcticEnvironmentMap(): THREE.Texture {
    const pmrem = new THREE.PMREMGenerator(this.renderer);

    const envScene = new THREE.Scene();
    const domeGeo = new THREE.SphereGeometry(50, 32, 20);
    const domeMat = new THREE.ShaderMaterial({
      side: THREE.BackSide,
      vertexShader: /* glsl */ `
        varying vec3 vDir;
        void main() {
          vDir = normalize(position);
          gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
        }
      `,
      fragmentShader: /* glsl */ `
        varying vec3 vDir;
        void main() {
          vec3 d = normalize(vDir);
          float h = d.y;
          vec3 ground = vec3(0.08, 0.13, 0.22);
          vec3 horizon = vec3(0.18, 0.27, 0.44);
          vec3 zenith = vec3(0.03, 0.06, 0.14);
          vec3 col = h >= 0.0
            ? mix(horizon, zenith, smoothstep(0.0, 0.75, h))
            : mix(horizon, ground, smoothstep(0.0, -0.5, h));

          // Aurora emerald-cyan reflection band in the northern sky
          float north = smoothstep(-0.1, 0.9, -d.z);
          float auroraBand = exp(-pow(h - 0.34, 2.0) * 18.0);
          col += vec3(0.14, 0.72, 0.56) * north * auroraBand * 1.1;

          // Subtle warm golden village glow ring near horizon
          float warmRing = exp(-pow(h - 0.04, 2.0) * 45.0);
          col += vec3(0.75, 0.45, 0.18) * warmRing * 0.65;

          // Crisp moonlight specular key highlight
          vec3 moonD = normalize(vec3(0.36, 0.37, -0.86));
          float moonSpec = pow(max(dot(d, moonD), 0.0001), 42.0);
          col += vec3(0.85, 0.92, 1.0) * moonSpec * 2.4;

          gl_FragColor = vec4(col, 1.0);
        }
      `,
    });

    envScene.add(new THREE.Mesh(domeGeo, domeMat));
    const rt = pmrem.fromScene(envScene, 0.035);
    domeGeo.dispose();
    domeMat.dispose();
    pmrem.dispose();
    return rt.texture;
  }

  private detectRendererDiagnostics(): RendererDiagnostics {
    const gl = this.renderer.getContext();
    let raw = String(gl.getParameter(gl.RENDERER) || 'Unknown WebGL');
    const debugExt = gl.getExtension('WEBGL_debug_renderer_info');
    if (debugExt) {
      const unmasked = gl.getParameter(debugExt.UNMASKED_RENDERER_WEBGL);
      if (typeof unmasked === 'string' && unmasked.length > 0) {
        raw = unmasked;
      }
    }

    const isSoftware = /swiftshader|llvmpipe|software|basic render driver|subzero/i.test(raw);

    // Shorten verbose ANGLE strings for clean HUD display
    let shortName = raw;
    const angleMatch = raw.match(/ANGLE \([^,]+,\s*([^,()]+)/i);
    if (angleMatch && angleMatch[1]) {
      shortName = angleMatch[1].trim();
    }
    if (shortName.length > 34) {
      shortName = shortName.slice(0, 33) + '…';
    }

    return {
      rendererName: isSoftware ? `${shortName} (CPU)` : shortName,
      isSoftware,
    };
  }

  /**
   * Village shadows are baked once, but players need theirs every frame. This wraps three's shadow pass so that one
   * light redraws only the meshes flagged `userData.liveShadow` under one root, and the baked lights never see them.
   */
  private splitShadowPass(): void {
    const shadowMap = this.renderer.shadowMap;
    const draw = shadowMap.render.bind(shadowMap);
    shadowMap.render = (lights, scene, camera) => {
      if (this.inMirror) return;
      this.bakedLights.length = 0;
      let live: THREE.Light | null = null;
      for (const l of lights) {
        if (l === this.playLight) live = l;
        else this.bakedLights.push(l);
      }
      draw(this.bakedLights, scene, camera);
      if (!live || !this.playRoot || !this.playShadowsDue) return;
      this.playShadowsDue = false;

      this.casters.length = 0;
      if (this.playShadowsOn) {
        this.playRoot.traverseVisible((o) => {
          if (o.userData.liveShadow) {
            o.castShadow = true;
            this.casters.push(o);
          }
        });
      }
      this.bakedLights.length = 0;
      this.bakedLights.push(live);
      shadowMap.needsUpdate = true;
      // Only this root is searched for casters, so the type is wider than what the pass needs
      draw(this.bakedLights, this.playRoot as THREE.Scene, camera);
      for (const o of this.casters) o.castShadow = false;
    };
  }

  public setPlayShadows(light: THREE.Light, root: THREE.Object3D): void {
    this.playLight = light;
    this.playRoot = root;
  }

  /** Runs `draw` without touching any shadow map. */
  public withoutShadowPass(draw: () => void): void {
    this.inMirror = true;
    draw();
    this.inMirror = false;
  }

  public markShadowsDirty(): void {
    this.renderer.shadowMap.needsUpdate = true;
  }

  public setQuality(level: QualityLevel): void {
    this.quality = level;
    this.playShadowsOn = level !== 'low';
    const cfg = QUALITY_PRESETS[level];
    this.resolutionScale = 1;
    this.restartTuning(false);
    this.bloomPass.strength = cfg.bloomStrength;
    this.bloomPass.radius = cfg.bloomRadius;
    this.bloomPass.threshold = cfg.bloomThreshold;
    this.switchPipeline(cfg.bloomEnabled);
    document.body.classList.toggle('quality-low', level === 'low');
    this.renderer.shadowMap.needsUpdate = true;

    this.resize();
  }

  /**
   * Drawing straight to the screen needs its own variant of every material's shader. Building them all in one
   * frame froze the game for seconds, so keep the composer (without bloom) until they are ready in the background.
   */
  private switchPipeline(composer: boolean): void {
    const request = ++this.pipelineRequest;
    this.bloomPass.enabled = composer;
    if (composer || !this.hasRendered) {
      this.useComposer = composer;
      return;
    }
    if (!this.useComposer) return;
    void this.renderer
      .compileAsync(this.scene, this.camera)
      .catch(() => undefined)
      .then(() => {
        if (request !== this.pipelineRequest) return;
        this.useComposer = false;
        this.resize();
      });
  }

  public getQuality(): QualityLevel {
    return this.quality;
  }

  public setRenderOverride(width: number, height: number): void {
    this.renderOverride = { width, height };
    this.renderer.setPixelRatio(1);
    this.composer.setPixelRatio(1);
    this.camera.aspect = width / height;
    this.camera.updateProjectionMatrix();
    this.renderer.setSize(width, height, false);
    if (this.useComposer) {
      this.composer.setSize(width, height);
      const bloomScale = this.quality === 'medium' ? 0.5 : 1.0;
      this.bloomPass.setSize(
        Math.max(1, Math.floor(width * bloomScale)),
        Math.max(1, Math.floor(height * bloomScale))
      );
    }
  }

  public clearRenderOverride(): void {
    this.renderOverride = null;
    this.resize();
  }

  public resize(): void {
    if (this.renderOverride) return;
    const width = Math.max(1, window.innerWidth);
    const height = Math.max(1, window.innerHeight);
    this.camera.aspect = width / height;
    this.camera.updateProjectionMatrix();

    const pr = this.pixelRatioFor(width, height);
    this.renderer.setPixelRatio(pr);
    this.renderer.setSize(width, height, false);
    if (this.useComposer) {
      // Dense pixels hide jagged edges on their own, so they need fewer samples each
      const samples = pr >= 1.4 ? Math.min(2, this.maxSamples) : this.maxSamples;
      for (const target of [this.composer.renderTarget1, this.composer.renderTarget2]) {
        if (target.samples === samples) continue;
        target.samples = samples;
        target.dispose();
      }
      this.composer.setPixelRatio(pr);
      this.composer.setSize(width, height);
      // Glow is a blur: sizing it in CSS pixels looks the same on every screen and costs far less on dense ones
      const bloomScale = (this.quality === 'medium' ? 0.5 : 1.0) * Math.min(1, pr);
      this.bloomPass.setSize(
        Math.max(1, Math.floor(width * bloomScale)),
        Math.max(1, Math.floor(height * bloomScale))
      );
    }
    this.onPixelRatio?.(pr);
  }

  private pixelRatioFor(width: number, height: number): number {
    const full = Math.min(window.devicePixelRatio || 1, QUALITY_PRESETS[this.quality].pixelRatioCap);
    const affordable = Math.max(1, Math.sqrt(PIXEL_BUDGET / (width * height)));
    return Math.min(full, affordable) * this.resolutionScale;
  }

  private restartTuning(settled: boolean): void {
    this.tuneTime = settled ? 0 : -TUNE_SETTLE_SEC;
    this.tuneFrames = 0;
    this.slowBefore = 0;
    if (!settled) this.tuningDone = false;
  }

  /** True while a lower resolution may still fix a low frame rate. */
  public get canTuneResolution(): boolean {
    return !this.tuningDone && this.resolutionScale > MIN_RESOLUTION_SCALE;
  }

  /**
   * Lowers the resolution step by step while frames are slow. A step that does not help is undone and ends the search,
   * because then something other than the number of pixels is the limit.
   */
  public tuneResolution(frameSec: number): void {
    if (this.renderOverride || this.tuningDone) return;
    // A long gap is a hitch or a hidden tab, not the cost of drawing
    if (frameSec > 0.5) return;
    this.tuneTime += frameSec;
    if (this.tuneTime <= 0) return;
    this.tuneFrames++;
    if (this.tuneTime < TUNE_WINDOW_SEC) return;
    const average = this.tuneTime / this.tuneFrames;
    const before = this.slowBefore;
    this.restartTuning(true);
    if (before > 0 && average > before * 0.94) {
      this.resolutionScale /= TUNE_STEP;
      this.tuningDone = true;
      this.resize();
    } else if (average > SLOW_FRAME_SEC && this.resolutionScale > MIN_RESOLUTION_SCALE) {
      this.slowBefore = average;
      this.resolutionScale *= TUNE_STEP;
      this.resize();
    }
  }

  public render(): void {
    this.hasRendered = true;
    this.playShadowsDue = true;
    this.beforeRender?.();
    if (this.useComposer) {
      this.composer.render();
    } else {
      this.renderer.render(this.scene, this.camera);
    }
  }
}
