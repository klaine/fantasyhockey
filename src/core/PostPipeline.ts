import * as THREE from 'three';
import { FullScreenQuad } from 'three/examples/jsm/postprocessing/Pass.js';
import { UnrealBloomPass } from 'three/examples/jsm/postprocessing/UnrealBloomPass.js';

const BLUR_X = new THREE.Vector2(1, 0);
const BLUR_Y = new THREE.Vector2(0, 1);

/**
 * Scene -> glow -> screen. Same picture as three's EffectComposer with a bloom and an output pass, but the multisampled
 * image is resolved only once and everything after that is one draw onto the canvas. With the composer those steps cost
 * more than the scene itself on dense screens.
 */
export class PostPipeline {
  public readonly target: THREE.WebGLRenderTarget;
  /** Holds the glow settings, blur targets and materials; its own `render` is not used. */
  public readonly glow: UnrealBloomPass;
  public glowEnabled = true;
  private readonly quad = new FullScreenQuad();
  private readonly output: THREE.ShaderMaterial;
  private readonly clearColor = new THREE.Color();

  constructor(private readonly renderer: THREE.WebGLRenderer, samples: number) {
    this.target = new THREE.WebGLRenderTarget(4, 4, {
      type: THREE.HalfFloatType,
      samples,
      // Nothing reads the depth afterwards
      resolveDepthBuffer: false,
    });
    this.glow = new UnrealBloomPass(new THREE.Vector2(4, 4), 0, 0, 1);
    this.output = new THREE.ShaderMaterial({
      uniforms: {
        tScene: { value: this.target.texture },
        tGlow: { value: this.glow.renderTargetsHorizontal[0].texture },
        uGlow: { value: 1 },
      },
      vertexShader: /* glsl */ `
        varying vec2 vUv;
        void main() {
          vUv = uv;
          gl_Position = vec4(position.xy, 0.0, 1.0);
        }`,
      fragmentShader: /* glsl */ `
        uniform sampler2D tScene;
        uniform sampler2D tGlow;
        uniform float uGlow;
        varying vec2 vUv;
        void main() {
          vec4 glow = texture2D(tGlow, vUv);
          gl_FragColor = vec4(texture2D(tScene, vUv).rgb + glow.rgb * glow.a * uGlow, 1.0);
          #include <tonemapping_fragment>
          #include <colorspace_fragment>
        }`,
      depthTest: false,
      depthWrite: false,
    });
  }

  public setSize(width: number, height: number, samples: number): void {
    if (this.target.samples !== samples) {
      this.target.samples = samples;
      this.target.dispose();
    }
    this.target.setSize(width, height);
  }

  public render(scene: THREE.Scene, camera: THREE.Camera): void {
    const r = this.renderer;
    r.setRenderTarget(this.target);
    r.render(scene, camera);
    if (this.glowEnabled) this.renderGlow();
    this.output.uniforms.uGlow.value = this.glowEnabled ? 1 : 0;
    r.setRenderTarget(null);
    this.draw(this.output);
  }

  private draw(material: THREE.Material): void {
    this.quad.material = material;
    this.quad.render(this.renderer);
  }

  /** The steps of UnrealBloomPass up to the point where it would blend onto the scene. */
  private renderGlow(): void {
    const r = this.renderer;
    const p = this.glow;
    r.getClearColor(this.clearColor);
    const clearAlpha = r.getClearAlpha();
    r.setClearColor(0x000000, 0);

    const high = p.highPassUniforms as Record<string, THREE.IUniform>;
    high.tDiffuse.value = this.target.texture;
    high.luminosityThreshold.value = p.threshold;
    r.setRenderTarget(p.renderTargetBright);
    this.draw(p.materialHighPassFilter);

    let input = p.renderTargetBright;
    for (let i = 0; i < p.nMips; i++) {
      const blur = p.separableBlurMaterials[i];
      blur.uniforms.colorTexture.value = input.texture;
      blur.uniforms.direction.value = BLUR_X;
      r.setRenderTarget(p.renderTargetsHorizontal[i]);
      this.draw(blur);
      blur.uniforms.colorTexture.value = p.renderTargetsHorizontal[i].texture;
      blur.uniforms.direction.value = BLUR_Y;
      r.setRenderTarget(p.renderTargetsVertical[i]);
      this.draw(blur);
      input = p.renderTargetsVertical[i];
    }

    p.compositeMaterial.uniforms.bloomStrength.value = p.strength;
    p.compositeMaterial.uniforms.bloomRadius.value = p.radius;
    r.setRenderTarget(p.renderTargetsHorizontal[0]);
    this.draw(p.compositeMaterial);
    r.setClearColor(this.clearColor, clearAlpha);
  }
}
