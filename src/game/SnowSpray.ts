import * as THREE from 'three';
import { RINK_DIMENSIONS } from '../config/settings';

const MAX = 900;
const FLOOR = RINK_DIMENSIONS.iceY + 0.02;

let seed = 1;
/** Own random numbers, so that cosmetic snow never changes how a seeded match plays out. */
const rand = (): number => {
  seed = (seed * 16807) % 2147483647;
  return seed / 2147483647;
};

/** Every flake and puff of shaved ice on the rink, in a single draw call. */
export class SnowSpray {
  public readonly points: THREE.Points;
  private readonly position = new Float32Array(MAX * 3);
  private readonly tint = new Float32Array(MAX * 4);
  private readonly size = new Float32Array(MAX);
  private readonly velocity = new Float32Array(MAX * 3);
  private readonly age = new Float32Array(MAX).fill(1);
  private readonly life = new Float32Array(MAX).fill(1);
  private readonly puff = new Uint8Array(MAX);
  private cursor = 0;
  private live = 0;

  constructor() {
    const geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.BufferAttribute(this.position, 3).setUsage(THREE.DynamicDrawUsage));
    geo.setAttribute('color', new THREE.BufferAttribute(this.tint, 4).setUsage(THREE.DynamicDrawUsage));
    geo.setAttribute('grain', new THREE.BufferAttribute(this.size, 1).setUsage(THREE.DynamicDrawUsage));
    const mat = new THREE.PointsMaterial({ size: 1, vertexColors: true, transparent: true, depthWrite: false });
    mat.onBeforeCompile = (shader) => {
      shader.vertexShader = shader.vertexShader
        .replace('#include <common>', '#include <common>\nattribute float grain;')
        .replace('gl_PointSize = size;', 'gl_PointSize = size * grain;');
      shader.fragmentShader = shader.fragmentShader.replace(
        '#include <color_fragment>',
        `#include <color_fragment>
        float edge = length(gl_PointCoord - 0.5) * 2.0;
        diffuseColor.a *= 1.0 - smoothstep(0.25, 1.0, edge);`
      );
    };
    this.points = new THREE.Points(geo, mat);
    this.points.frustumCulled = false;
    this.points.visible = false;
  }

  /** Sprays along (dx, dz), mostly low and fanned out, with a few hanging puffs of powder. */
  public emit(x: number, z: number, dx: number, dz: number, count: number, power: number): void {
    const len = Math.hypot(dx, dz);
    const base = len > 1e-3 ? Math.atan2(dz, dx) : 0;
    const fan = len > 1e-3 ? 0.75 : Math.PI;
    for (let n = 0; n < count; n++) {
      const i = this.cursor;
      this.cursor = (this.cursor + 1) % MAX;
      const isPuff = rand() < 0.3;
      const a = base + (rand() + rand() - 1) * fan;
      const v = power * (isPuff ? 0.25 + rand() * 0.3 : 0.45 + rand() * 0.75);
      this.puff[i] = isPuff ? 1 : 0;
      this.position[i * 3] = x + Math.cos(a) * 0.15 + (rand() - 0.5) * 0.3;
      this.position[i * 3 + 1] = FLOOR + rand() * 0.06;
      this.position[i * 3 + 2] = z + Math.sin(a) * 0.15 + (rand() - 0.5) * 0.3;
      this.velocity[i * 3] = Math.cos(a) * v;
      this.velocity[i * 3 + 1] = power * (isPuff ? 0.12 + rand() * 0.12 : 0.18 + rand() * 0.42);
      this.velocity[i * 3 + 2] = Math.sin(a) * v;
      this.size[i] = isPuff ? 0.22 + rand() * 0.2 : 0.05 + rand() * 0.07;
      this.age[i] = 0;
      this.life[i] = isPuff ? 0.45 + rand() * 0.4 : 0.35 + rand() * 0.4;
      this.tint[i * 4] = 0.86;
      this.tint[i * 4 + 1] = 0.93;
      this.tint[i * 4 + 2] = 1;
      this.tint[i * 4 + 3] = 0;
    }
    this.live = 1;
  }

  public clear(): void {
    this.age.fill(1);
    this.life.fill(1);
    this.live = 0;
    this.points.visible = false;
  }

  public update(delta: number): void {
    if (this.live === 0) return;
    let live = 0;
    for (let i = 0; i < MAX; i++) {
      if (this.age[i] >= this.life[i]) {
        this.tint[i * 4 + 3] = 0;
        continue;
      }
      live++;
      this.age[i] += delta;
      const isPuff = this.puff[i] === 1;
      const drag = Math.exp(-delta * (isPuff ? 4.5 : 1.6));
      const o = i * 3;
      this.velocity[o] *= drag;
      this.velocity[o + 2] *= drag;
      this.velocity[o + 1] -= (isPuff ? 0.9 : 8.5) * delta;
      this.position[o] += this.velocity[o] * delta;
      this.position[o + 1] += this.velocity[o + 1] * delta;
      this.position[o + 2] += this.velocity[o + 2] * delta;
      if (this.position[o + 1] < FLOOR) {
        this.position[o + 1] = FLOOR;
        this.velocity[o] *= 0.6;
        this.velocity[o + 1] = 0;
        this.velocity[o + 2] *= 0.6;
      }
      if (isPuff) this.size[i] += delta * 0.55;
      const t = Math.min(1, this.age[i] / this.life[i]);
      this.tint[i * 4 + 3] = (1 - t) * (isPuff ? 0.34 : 0.95);
    }
    this.live = live;
    this.points.visible = live > 0;
    const attrs = this.points.geometry.attributes;
    attrs.position.needsUpdate = true;
    attrs.color.needsUpdate = true;
    attrs.grain.needsUpdate = true;
  }
}
