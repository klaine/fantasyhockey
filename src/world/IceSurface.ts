import * as THREE from 'three';
import { RINK_DIMENSIONS } from '../config/settings';
import { REFLECT_LAYER } from '../core/layers';

const { length, width, iceY } = RINK_DIMENSIONS;

export function showInIce(root: THREE.Object3D): void {
  root.traverse((o) => {
    const mat = (o as THREE.Mesh).isMesh ? (o as THREE.Mesh).material : null;
    // Players bring their own light body for this
    if (o.userData.viewOnly) return;
    // Ground discs, nets and auras lie on the ice or blur into it
    if (mat && !Array.isArray(mat) && mat.transparent) return;
    o.layers.enable(REFLECT_LAYER);
  });
}

const emptyTexture = new THREE.DataTexture(new Uint8Array([0, 0, 0, 0]), 1, 1);
emptyTexture.needsUpdate = true;

const uniforms = {
  uCuts: { value: emptyTexture as THREE.Texture },
  uMirror: { value: emptyTexture as THREE.Texture },
  uMirrorMatrix: { value: new THREE.Matrix4() },
  uMirrorStrength: { value: 0 },
};

/** Shadows of roofs and light poles stay as a hint; at full strength they compete with the players' own. */
const softMoonShadows = (fragment: string): string =>
  fragment.replace(
    '#include <lights_fragment_begin>',
    THREE.ShaderChunk.lights_fragment_begin.replace(
      'directionalLightShadow.shadowIntensity',
      'directionalLightShadow.shadowIntensity * 0.3'
    )
  );
/** Keeps the arena light from burning a white glare spot into the sheet. */
const SOFT_GLARE = '#include <lights_fragment_end>\nreflectedLight.directSpecular *= 0.22;';

/** How much of the clear frosted layer lies over the painted lines, and its tint. */
const FROST = 0.15;
const FROST_TINT = new THREE.Color('#d8f0ff');
/** The sheet is painted a little below the surface that players and reflections use. */
export const PAINT_DEPTH = 0.04;

/**
 * The whole ice sheet in one draw: painted lines, frost, skate cuts and mirrored players. The frost reuses the light that
 * already falls on the paint; as a second lit layer it cost as much as everything else on the rink together.
 * Expects UVs that span the whole sheet.
 */
export function applyIceShader(mat: THREE.MeshStandardMaterial, scratches: THREE.Texture): void {
  mat.normalMap = scratches;
  // Only the frost is scratched, so the paint sees that share of it
  mat.normalScale.setScalar(0.45 * FROST);
  mat.onBeforeCompile = (shader) => {
    Object.assign(shader.uniforms, uniforms);
    shader.vertexShader = shader.vertexShader
      .replace(
        '#include <common>',
        '#include <common>\nuniform mat4 uMirrorMatrix;\nvarying vec2 vSheetUv;\nvarying vec4 vMirrorUv;'
      )
      .replace(
        '#include <begin_vertex>',
        `#include <begin_vertex>
        vSheetUv = uv;
        vec4 surfacePoint = modelMatrix * vec4(position, 1.0);
        surfacePoint.y += ${PAINT_DEPTH.toFixed(3)};
        vMirrorUv = uMirrorMatrix * surfacePoint;`
      );
    const tint = FROST_TINT.toArray().map((c) => c.toFixed(4)).join(', ');
    shader.fragmentShader = softMoonShadows(shader.fragmentShader)
      .replace(
        '#include <common>',
        `#include <common>
        uniform sampler2D uCuts;
        uniform sampler2D uMirror;
        uniform float uMirrorStrength;
        varying vec2 vSheetUv;
        varying vec4 vMirrorUv;`
      )
      .replace('#include <lights_fragment_end>', SOFT_GLARE)
      .replace(
        '#include <opaque_fragment>',
        `#include <opaque_fragment>
        {
          vec3 lightIn = (reflectedLight.directDiffuse + reflectedLight.indirectDiffuse) / max(diffuseColor.rgb, vec3(0.002));
          vec3 ice = mix(gl_FragColor.rgb, lightIn * vec3(${tint}), ${FROST.toFixed(3)});

          // Shaved ice sits in the cuts and catches the same light as the sheet
          float cut = texture2D(uCuts, vSheetUv).r;
          ice = mix(ice, lightIn * vec3(0.97, 0.99, 1.0), cut * 0.62);

          // Mirrored players and boards, stronger at a low angle and scattered where the ice is cut up
          if (uMirrorStrength > 0.0) {
            float facing = saturate(dot(normalize(vNormal), normalize(vViewPosition)));
            float k = uMirrorStrength * (0.17 + 0.62 * pow(1.0 - facing, 3.0)) * (1.0 - cut * 0.7);
            vec2 muv = vMirrorUv.xy / vMirrorUv.w + (normal.xy - normalize(vNormal).xy) * ${(0.012 / FROST).toFixed(3)};
            vec4 mirror = texture2D(uMirror, muv, 1.0);
            ice = ice * (1.0 - mirror.a * k) + mirror.rgb * k;
          }
          gl_FragColor.rgb = ice;
        }`
      );
  };
}

const MAX_CUTS = 512;
/** Cuts are drawn in batches, because the texture's mip levels are rebuilt after every batch. */
const FLUSH_FRAMES = 5;
const SWEEP_SEC = 2.2;

/** Skate marks that stay on the ice until it is resurfaced. */
export class SkateMarks {
  private target: THREE.WebGLRenderTarget;
  private readonly scene = new THREE.Scene();
  private readonly camera = new THREE.OrthographicCamera(-length / 2, length / 2, width / 2, -width / 2, -1, 1);
  private readonly corners = new Float32Array(MAX_CUTS * 4 * 2);
  private readonly shades = new Float32Array(MAX_CUTS * 4 * 2);
  private readonly geometry = new THREE.BufferGeometry();
  private readonly cuts: THREE.Mesh;
  private readonly eraser: THREE.Mesh;
  private count = 0;
  private frames = 0;
  private sweep = 1;
  private sweptTo = 1;
  private wipeAll = true;

  constructor() {
    this.target = this.makeTarget(2048);
    const index: number[] = [];
    for (let i = 0; i < MAX_CUTS; i++) index.push(i * 4, i * 4 + 1, i * 4 + 2, i * 4 + 1, i * 4 + 3, i * 4 + 2);
    this.geometry.setIndex(index);
    this.geometry.setAttribute('spot', new THREE.BufferAttribute(this.corners, 2).setUsage(THREE.DynamicDrawUsage));
    this.geometry.setAttribute('shade', new THREE.BufferAttribute(this.shades, 2).setUsage(THREE.DynamicDrawUsage));
    const cutMat = new THREE.ShaderMaterial({
      vertexShader: /* glsl */ `
        attribute vec2 spot;
        attribute vec2 shade;
        varying vec2 vShade;
        void main() {
          vShade = shade;
          gl_Position = projectionMatrix * viewMatrix * vec4(spot, 0.0, 1.0);
        }`,
      fragmentShader: /* glsl */ `
        varying vec2 vShade;
        void main() {
          gl_FragColor = vec4(1.0, 1.0, 1.0, vShade.x * (1.0 - vShade.y * vShade.y));
        }`,
      transparent: true,
      depthTest: false,
      depthWrite: false,
      side: THREE.DoubleSide,
    });
    this.cuts = new THREE.Mesh(this.geometry, cutMat);
    this.cuts.frustumCulled = false;
    this.eraser = new THREE.Mesh(
      new THREE.PlaneGeometry(1, 1),
      new THREE.MeshBasicMaterial({ color: '#000000', depthTest: false, depthWrite: false })
    );
    this.scene.add(this.eraser, this.cuts);
  }

  private makeTarget(size: number): THREE.WebGLRenderTarget {
    return new THREE.WebGLRenderTarget(size, Math.round(size / 2), {
      format: THREE.RedFormat,
      type: THREE.UnsignedByteType,
      depthBuffer: false,
      generateMipmaps: true,
      minFilter: THREE.LinearMipmapLinearFilter,
      anisotropy: 8,
    });
  }

  public setResolution(size: number): void {
    if (this.target.width === size) return;
    this.target.dispose();
    this.target = this.makeTarget(size);
    this.wipeAll = true;
  }

  /** One blade moved over the ice. World X/Z, blade width in metres, strength 0..1. */
  public cut(x0: number, z0: number, x1: number, z1: number, bladeWidth: number, strength: number): void {
    if (this.count >= MAX_CUTS) return;
    const dx = x1 - x0;
    const dz = z1 - z0;
    const len = Math.hypot(dx, dz);
    if (len < 1e-4) return;
    const nx = (-dz / len) * bladeWidth;
    const nz = (dx / len) * bladeWidth;
    const o = this.count * 8;
    const c = this.corners;
    // The texture's V axis runs against world Z
    c[o] = x0 + nx;
    c[o + 1] = -(z0 + nz);
    c[o + 2] = x0 - nx;
    c[o + 3] = -(z0 - nz);
    c[o + 4] = x1 + nx;
    c[o + 5] = -(z1 + nz);
    c[o + 6] = x1 - nx;
    c[o + 7] = -(z1 - nz);
    for (let i = 0; i < 4; i++) {
      this.shades[o + i * 2] = strength;
      this.shades[o + i * 2 + 1] = i % 2 === 0 ? 1 : -1;
    }
    this.count++;
  }

  /** Clean ice. `sweeping` clears it from end to end like a resurfacing machine. */
  public resurface(sweeping: boolean): void {
    if (sweeping) {
      this.sweep = 0;
      this.sweptTo = 0;
    } else {
      this.wipeAll = true;
      this.count = 0;
    }
  }

  public render(renderer: THREE.WebGLRenderer, delta: number): void {
    if (this.sweep < 1) this.sweep = Math.min(1, this.sweep + delta / SWEEP_SEC);
    const sweeping = this.sweptTo < 1;
    if (++this.frames < FLUSH_FRAMES && !this.wipeAll) return;
    if (this.count === 0 && !sweeping && !this.wipeAll) return;
    this.frames = 0;

    this.eraser.visible = sweeping || this.wipeAll;
    if (this.wipeAll) {
      this.eraser.position.set(0, 0, 0);
      this.eraser.scale.set(length, width, 1);
    } else if (sweeping) {
      this.eraser.position.set(-length / 2 + (this.sweep * length) / 2, 0, 0);
      this.eraser.scale.set(Math.max(0.001, this.sweep * length), width, 1);
      this.sweptTo = this.sweep;
    }
    this.wipeAll = false;
    this.cuts.visible = this.count > 0;
    this.geometry.setDrawRange(0, this.count * 6);
    this.geometry.attributes.spot.needsUpdate = true;
    this.geometry.attributes.shade.needsUpdate = true;

    const previous = renderer.getRenderTarget();
    const autoClear = renderer.autoClear;
    renderer.autoClear = false;
    renderer.setRenderTarget(this.target);
    renderer.render(this.scene, this.camera);
    renderer.setRenderTarget(previous);
    renderer.autoClear = autoClear;
    this.count = 0;
    uniforms.uCuts.value = this.target.texture;
  }
}

/** The reflection is blurred anyway, so a third of the resolution is plenty. */
const MIRROR_SCALE = 0.33;

/** Draws everything on REFLECT_LAYER mirrored in the ice, small and soft. */
export class IceMirror {
  private readonly camera = new THREE.PerspectiveCamera();
  private readonly target = new THREE.WebGLRenderTarget(4, 4, {
    type: THREE.HalfFloatType,
    samples: 4,
    generateMipmaps: true,
    minFilter: THREE.LinearMipmapLinearFilter,
  });
  private readonly look = new THREE.Vector3();
  private readonly size = new THREE.Vector2();
  private readonly clearColor = new THREE.Color();
  private enabled = false;

  constructor() {
    this.camera.layers.set(REFLECT_LAYER);
  }

  public setEnabled(enabled: boolean): void {
    this.enabled = enabled;
    uniforms.uMirrorStrength.value = enabled ? 1 : 0;
  }

  public render(renderer: THREE.WebGLRenderer, scene: THREE.Scene, view: THREE.PerspectiveCamera): void {
    if (!this.enabled) return;
    renderer.getDrawingBufferSize(this.size);
    const w = Math.max(4, Math.round(this.size.x * MIRROR_SCALE));
    const h = Math.max(4, Math.round(this.size.y * MIRROR_SCALE));
    if (this.target.width !== w || this.target.height !== h) this.target.setSize(w, h);

    view.updateMatrixWorld();
    const cam = this.camera;
    cam.position.set(view.position.x, 2 * iceY - view.position.y, view.position.z);
    view.getWorldDirection(this.look);
    this.look.set(cam.position.x + this.look.x, cam.position.y - this.look.y, cam.position.z + this.look.z);
    cam.up.set(0, 1, 0).applyQuaternion(view.quaternion);
    cam.up.y *= -1;
    cam.lookAt(this.look);
    cam.near = view.near;
    cam.far = 120;
    cam.fov = view.fov;
    cam.aspect = view.aspect;
    cam.updateProjectionMatrix();
    cam.updateMatrixWorld();
    uniforms.uMirrorMatrix.value
      .set(0.5, 0, 0, 0.5, 0, 0.5, 0, 0.5, 0, 0, 0.5, 0.5, 0, 0, 0, 1)
      .multiply(cam.projectionMatrix)
      .multiply(cam.matrixWorldInverse);
    // The ice samples this texture, so it must not be bound while the mirror itself is drawn
    uniforms.uMirror.value = emptyTexture;

    const background = scene.background;
    const alpha = renderer.getClearAlpha();
    renderer.getClearColor(this.clearColor);
    const previous = renderer.getRenderTarget();
    scene.background = null;
    renderer.setClearColor(0x000000, 0);
    renderer.setRenderTarget(this.target);
    renderer.clear();
    renderer.render(scene, cam);
    renderer.setRenderTarget(previous);
    renderer.setClearColor(this.clearColor, alpha);
    scene.background = background;
    uniforms.uMirror.value = this.target.texture;
  }
}
