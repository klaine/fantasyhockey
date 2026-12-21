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
    const renderTarget = new THREE.WebGLRenderTarget(
      window.innerWidth,
      window.innerHeight,
      {
        type: THREE.HalfFloatType,
        samples: this.diagnostics.isSoftware ? 0 : isMobileTouch ? 2 : 4,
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

  public markShadowsDirty(): void {
    this.renderer.shadowMap.needsUpdate = true;
  }

  public setQuality(level: QualityLevel): void {
    this.quality = level;
    const cfg = QUALITY_PRESETS[level];
    const pr = Math.min(window.devicePixelRatio || 1, cfg.pixelRatioCap);

    this.renderer.setPixelRatio(pr);
    this.composer.setPixelRatio(pr);
    this.bloomPass.strength = cfg.bloomStrength;
    this.bloomPass.radius = cfg.bloomRadius;
    this.bloomPass.threshold = cfg.bloomThreshold;
    this.useComposer = cfg.bloomEnabled;
    document.body.classList.toggle('quality-low', level === 'low');
    this.renderer.shadowMap.needsUpdate = true;

    this.resize();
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
    const cfg = QUALITY_PRESETS[this.quality];
    const pr = Math.min(window.devicePixelRatio || 1, cfg.pixelRatioCap);
    this.renderer.setPixelRatio(pr);
    this.composer.setPixelRatio(pr);
    this.resize();
  }

  public resize(): void {
    if (this.renderOverride) return;
    const width = Math.max(1, window.innerWidth);
    const height = Math.max(1, window.innerHeight);
    this.camera.aspect = width / height;
    this.camera.updateProjectionMatrix();

    this.renderer.setSize(width, height, false);
    if (this.useComposer) {
      const cfg = QUALITY_PRESETS[this.quality];
      const pr = Math.min(window.devicePixelRatio || 1, cfg.pixelRatioCap);
      this.composer.setSize(width, height);
      const bloomScale = this.quality === 'medium' ? 0.5 : 1.0;
      this.bloomPass.setSize(
        Math.max(1, Math.floor(width * pr * bloomScale)),
        Math.max(1, Math.floor(height * pr * bloomScale))
      );
    }
  }

  public render(): void {
    if (this.useComposer) {
      this.composer.render();
    } else {
      this.renderer.render(this.scene, this.camera);
    }
  }
}
