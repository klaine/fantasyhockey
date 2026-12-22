import * as THREE from 'three';
import { RINK_DIMENSIONS } from '../config/settings';

function createCanvas(width: number, height: number): [HTMLCanvasElement, CanvasRenderingContext2D] {
  const canvas = document.createElement('canvas');
  canvas.width = width;
  canvas.height = height;
  const ctx = canvas.getContext('2d')!;
  return [canvas, ctx];
}

function mulberry32(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a |= 0;
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/**
 * Generates a true tangent-space RGB Normal Map from a grayscale height canvas using a Sobel filter.
 * Dramatically sharper and more realistic PBR surface micro-shading than bumpMap alone.
 */
function heightCanvasToNormalCanvas(heightCanvas: HTMLCanvasElement, strength = 2.6): HTMLCanvasElement {
  const w = heightCanvas.width;
  const h = heightCanvas.height;
  const srcCtx = heightCanvas.getContext('2d')!;
  const src = srcCtx.getImageData(0, 0, w, h).data;

  const [outCanvas, outCtx] = createCanvas(w, h);
  const outImg = outCtx.createImageData(w, h);
  const dst = outImg.data;

  for (let y = 0; y < h; y++) {
    const yPrev = (y === 0 ? h - 1 : y - 1) * w;
    const yCurr = y * w;
    const yNext = (y === h - 1 ? 0 : y + 1) * w;
    for (let x = 0; x < w; x++) {
      const xPrev = x === 0 ? w - 1 : x - 1;
      const xNext = x === w - 1 ? 0 : x + 1;
      const tl = src[(yPrev + xPrev) * 4];
      const t = src[(yPrev + x) * 4];
      const tr = src[(yPrev + xNext) * 4];
      const l = src[(yCurr + xPrev) * 4];
      const r = src[(yCurr + xNext) * 4];
      const bl = src[(yNext + xPrev) * 4];
      const b = src[(yNext + x) * 4];
      const br = src[(yNext + xNext) * 4];

      const inv255 = strength / 255.0;
      const dx = (tr + 2 * r + br - (tl + 2 * l + bl)) * inv255;
      const dy = (bl + 2 * b + br - (tl + 2 * t + tr)) * inv255;
      const invLen = 1.0 / Math.sqrt(dx * dx + dy * dy + 1.0);

      const idx = (yCurr + x) * 4;
      dst[idx] = Math.round((-dx * invLen * 0.5 + 0.5) * 255);
      dst[idx + 1] = Math.round((-dy * invLen * 0.5 + 0.5) * 255);
      dst[idx + 2] = Math.round((invLen * 0.5 + 0.5) * 255);
      dst[idx + 3] = 255;
    }
  }

  outCtx.putImageData(outImg, 0, 0);
  return outCanvas;
}

export interface TextureBundle {
  snowColor: THREE.CanvasTexture;
  snowNormal: THREE.CanvasTexture;
  snowRoughness: THREE.CanvasTexture;
  timberColor: THREE.CanvasTexture;
  timberNormal: THREE.CanvasTexture;
  timberRoughness: THREE.CanvasTexture;
  shingleColor: THREE.CanvasTexture;
  shingleNormal: THREE.CanvasTexture;
  stoneColor: THREE.CanvasTexture;
  stoneNormal: THREE.CanvasTexture;
  cobbleColor: THREE.CanvasTexture;
  cobbleNormal: THREE.CanvasTexture;
  cobbleRoughness: THREE.CanvasTexture;
  pineNeedleColor: THREE.CanvasTexture;
  pineNeedleNormal: THREE.CanvasTexture;
  windowGlow: THREE.CanvasTexture;
  rinkLinesColor: THREE.CanvasTexture;
  iceScratchRoughness: THREE.CanvasTexture;
  iceScratchNormal: THREE.CanvasTexture;
  boardWoodColor: THREE.CanvasTexture;
  boardWoodNormal: THREE.CanvasTexture;
  softGlowSprite: THREE.CanvasTexture;
  snowflakeSprite: THREE.CanvasTexture;
}

export class AssetFactory {
  public readonly textures: TextureBundle;

  constructor() {
    const snow = this.buildSnowTextures();
    const timber = this.buildTimberTextures();
    const shingle = this.buildShingleTextures();
    const stone = this.buildStoneTextures();
    const cobble = this.buildCobbleTextures();
    const pine = this.buildPineNeedleTextures();
    const iceScratches = this.buildIceScratchTextures();
    const board = this.buildBoardWoodTextures();

    this.textures = {
      snowColor: snow.color,
      snowNormal: snow.normal,
      snowRoughness: snow.roughness,
      timberColor: timber.color,
      timberNormal: timber.normal,
      timberRoughness: timber.roughness,
      shingleColor: shingle.color,
      shingleNormal: shingle.normal,
      stoneColor: stone.color,
      stoneNormal: stone.normal,
      cobbleColor: cobble.color,
      cobbleNormal: cobble.normal,
      cobbleRoughness: cobble.roughness,
      pineNeedleColor: pine.color,
      pineNeedleNormal: pine.normal,
      windowGlow: this.buildWindowGlowTexture(),
      rinkLinesColor: this.buildRinkLinesTexture(),
      iceScratchRoughness: iceScratches.roughness,
      iceScratchNormal: iceScratches.normal,
      boardWoodColor: board.color,
      boardWoodNormal: board.normal,
      softGlowSprite: this.buildSoftGlowSprite(),
      snowflakeSprite: this.buildSnowflakeSprite(),
    };
  }

  private configureRepeat(
    tex: THREE.CanvasTexture,
    rx: number,
    ry: number,
    srgb = true
  ): THREE.CanvasTexture {
    tex.wrapS = THREE.RepeatWrapping;
    tex.wrapT = THREE.RepeatWrapping;
    tex.repeat.set(rx, ry);
    tex.anisotropy = 8;
    if (srgb) {
      tex.colorSpace = THREE.SRGBColorSpace;
    }
    tex.needsUpdate = true;
    return tex;
  }

  private buildSnowTextures(): {
    color: THREE.CanvasTexture;
    normal: THREE.CanvasTexture;
    roughness: THREE.CanvasTexture;
  } {
    const size = 512;
    const [cCanvas, cCtx] = createCanvas(size, size);
    const [hCanvas, hCtx] = createCanvas(size, size);
    const [rCanvas, rCtx] = createCanvas(size, size);
    const rand = mulberry32(101);

    cCtx.fillStyle = '#dfe9f5';
    cCtx.fillRect(0, 0, size, size);
    hCtx.fillStyle = '#808080';
    hCtx.fillRect(0, 0, size, size);
    rCtx.fillStyle = '#e0e0e0';
    rCtx.fillRect(0, 0, size, size);

    // Gentle, soft wind-swept powder snow swells (low contrast, velvety roll-off)
    for (let i = 0; i < 85; i++) {
      const x = rand() * size;
      const y = rand() * size;
      const rx = 44 + rand() * 96;
      const ry = 22 + rand() * 48;
      const isCrest = rand() > 0.48;

      hCtx.save();
      hCtx.translate(x, y);
      hCtx.rotate(0.24 + (rand() - 0.5) * 0.35);
      hCtx.scale(1, ry / rx);
      const gradH = hCtx.createRadialGradient(0, 0, 4, 0, 0, rx);
      gradH.addColorStop(0, isCrest ? 'rgba(164,164,164,0.16)' : 'rgba(96,96,96,0.14)');
      gradH.addColorStop(1, 'rgba(128,128,128,0)');
      hCtx.fillStyle = gradH;
      hCtx.beginPath();
      hCtx.arc(0, 0, rx, 0, Math.PI * 2);
      hCtx.fill();
      hCtx.restore();

      cCtx.save();
      cCtx.translate(x, y);
      cCtx.rotate(0.24 + (rand() - 0.5) * 0.35);
      cCtx.scale(1, ry / rx);
      const gradC = cCtx.createRadialGradient(0, 0, 4, 0, 0, rx);
      gradC.addColorStop(0, isCrest ? 'rgba(248,252,255,0.12)' : 'rgba(196,214,236,0.09)');
      gradC.addColorStop(1, 'rgba(223,233,245,0)');
      cCtx.fillStyle = gradC;
      cCtx.beginPath();
      cCtx.arc(0, 0, rx, 0, Math.PI * 2);
      cCtx.fill();
      cCtx.restore();

      rCtx.fillStyle = isCrest ? 'rgba(218,218,218,0.1)' : 'rgba(244,244,244,0.1)';
      rCtx.beginPath();
      rCtx.ellipse(x, y, rx * 0.7, ry * 0.7, 0.24, 0, Math.PI * 2);
      rCtx.fill();
    }

    // Very subtle micro-grain (softened so Sobel normal map stays plush rather than noisy)
    for (let i = 0; i < 2400; i++) {
      const x = rand() * size;
      const y = rand() * size;
      const v = rand();
      cCtx.fillStyle = v > 0.85 ? 'rgba(255,255,255,0.22)' : 'rgba(202,218,238,0.1)';
      cCtx.fillRect(x, y, 1.5, 1.5);
      const hVal = Math.floor(122 + rand() * 12);
      hCtx.fillStyle = `rgb(${hVal},${hVal},${hVal})`;
      hCtx.fillRect(x, y, 2.0, 2.0);
    }

    const nCanvas = heightCanvasToNormalCanvas(hCanvas, 1.05);
    return {
      color: this.configureRepeat(new THREE.CanvasTexture(cCanvas), 14, 14, true),
      normal: this.configureRepeat(new THREE.CanvasTexture(nCanvas), 14, 14, false),
      roughness: this.configureRepeat(new THREE.CanvasTexture(rCanvas), 14, 14, false),
    };
  }

  private buildTimberTextures(): {
    color: THREE.CanvasTexture;
    normal: THREE.CanvasTexture;
    roughness: THREE.CanvasTexture;
  } {
    const size = 512;
    const [cCanvas, cCtx] = createCanvas(size, size);
    const [hCanvas, hCtx] = createCanvas(size, size);
    const [rCanvas, rCtx] = createCanvas(size, size);
    const rand = mulberry32(202);

    const logCount = 8;
    const logH = size / logCount;

    for (let row = 0; row < logCount; row++) {
      const y0 = row * logH;
      const shade = (rand() - 0.5) * 22;

      const gradC = cCtx.createLinearGradient(0, y0, 0, y0 + logH);
      gradC.addColorStop(0.0, '#180f09');
      gradC.addColorStop(0.14, `rgb(${64 + shade}, ${42 + shade * 0.6}, ${26 + shade * 0.4})`);
      gradC.addColorStop(0.42, `rgb(${98 + shade}, ${66 + shade * 0.6}, ${42 + shade * 0.4})`);
      gradC.addColorStop(0.75, `rgb(${78 + shade}, ${52 + shade * 0.6}, ${32 + shade * 0.4})`);
      gradC.addColorStop(0.94, `rgb(${38 + shade * 0.4}, ${24 + shade * 0.3}, ${15 + shade * 0.2})`);
      gradC.addColorStop(1.0, '#110a06');
      cCtx.fillStyle = gradC;
      cCtx.fillRect(0, y0, size, logH);

      const gradH = hCtx.createLinearGradient(0, y0, 0, y0 + logH);
      gradH.addColorStop(0.0, '#0a0a0a');
      gradH.addColorStop(0.18, '#b5b5b5');
      gradH.addColorStop(0.5, '#f2f2f2');
      gradH.addColorStop(0.84, '#929292');
      gradH.addColorStop(1.0, '#080808');
      hCtx.fillStyle = gradH;
      hCtx.fillRect(0, y0, size, logH);

      rCtx.fillStyle = `rgb(${195 + Math.floor(rand() * 35)}, ${195 + Math.floor(rand() * 35)}, ${195 + Math.floor(rand() * 35)})`;
      rCtx.fillRect(0, y0, size, logH);

      // Deep weathered grain cracks & fibrous bark streaks
      for (let g = 0; g < 55; g++) {
        const gy = y0 + 4 + rand() * (logH - 8);
        const darkCrack = rand() > 0.35;
        cCtx.strokeStyle = darkCrack ? 'rgba(22,12,6,0.34)' : 'rgba(155,118,84,0.16)';
        cCtx.lineWidth = 0.8 + rand() * 1.8;
        cCtx.beginPath();
        cCtx.moveTo(0, gy);
        cCtx.bezierCurveTo(
          size * 0.3,
          gy + (rand() - 0.5) * 7,
          size * 0.7,
          gy + (rand() - 0.5) * 7,
          size,
          gy
        );
        cCtx.stroke();

        hCtx.strokeStyle = darkCrack ? 'rgba(30,30,30,0.45)' : 'rgba(220,220,220,0.22)';
        hCtx.lineWidth = 1.0;
        hCtx.beginPath();
        hCtx.moveTo(0, gy);
        hCtx.lineTo(size, gy);
        hCtx.stroke();
      }

      // Wood knots
      for (let k = 0; k < 3; k++) {
        const kx = rand() * size;
        const ky = y0 + 12 + rand() * (logH - 24);
        cCtx.fillStyle = 'rgba(26,14,7,0.55)';
        cCtx.beginPath();
        cCtx.ellipse(kx, ky, 7 + rand() * 8, 3.5 + rand() * 3, 0, 0, Math.PI * 2);
        cCtx.fill();
        hCtx.fillStyle = 'rgba(45,45,45,0.6)';
        hCtx.beginPath();
        hCtx.ellipse(kx, ky, 7, 3.5, 0, 0, Math.PI * 2);
        hCtx.fill();
      }

      // Frosted moss/snow chinking in the log joint
      cCtx.fillStyle = 'rgba(195, 214, 236, 0.32)';
      cCtx.fillRect(0, y0 + logH - 4, size, 3);
      rCtx.fillStyle = '#888888';
      rCtx.fillRect(0, y0 + logH - 4, size, 3);
    }

    const nCanvas = heightCanvasToNormalCanvas(hCanvas, 3.6);
    return {
      color: this.configureRepeat(new THREE.CanvasTexture(cCanvas), 2, 1.5, true),
      normal: this.configureRepeat(new THREE.CanvasTexture(nCanvas), 2, 1.5, false),
      roughness: this.configureRepeat(new THREE.CanvasTexture(rCanvas), 2, 1.5, false),
    };
  }

  private buildShingleTextures(): { color: THREE.CanvasTexture; normal: THREE.CanvasTexture } {
    const size = 512;
    const [cCanvas, cCtx] = createCanvas(size, size);
    const [hCanvas, hCtx] = createCanvas(size, size);
    const rand = mulberry32(252);

    cCtx.fillStyle = '#1e2430';
    cCtx.fillRect(0, 0, size, size);
    hCtx.fillStyle = '#202020';
    hCtx.fillRect(0, 0, size, size);

    const rows = 12;
    const cols = 10;
    const rh = size / rows;
    const cw = size / cols;

    for (let r = 0; r < rows; r++) {
      const offset = (r % 2) * (cw * 0.5);
      for (let c = -1; c <= cols; c++) {
        const x = c * cw + offset;
        const y = r * rh;
        const lum = 36 + Math.floor(rand() * 24);
        const gradC = cCtx.createLinearGradient(0, y, 0, y + rh);
        gradC.addColorStop(0, `rgb(${lum - 8}, ${lum - 4}, ${lum + 6})`);
        gradC.addColorStop(0.8, `rgb(${lum + 6}, ${lum + 10}, ${lum + 18})`);
        gradC.addColorStop(1, '#11151d');
        cCtx.fillStyle = gradC;
        cCtx.fillRect(x + 2, y + 1, cw - 3, rh - 2);

        const gradH = hCtx.createLinearGradient(0, y, 0, y + rh);
        gradH.addColorStop(0, '#555555');
        gradH.addColorStop(0.85, '#e2e2e2');
        gradH.addColorStop(1, '#181818');
        hCtx.fillStyle = gradH;
        hCtx.fillRect(x + 2, y + 1, cw - 3, rh - 2);

        // Subtle frost dusting on shingle bottom edge
        if (rand() > 0.45) {
          cCtx.fillStyle = `rgba(205, 224, 245, ${0.08 + rand() * 0.16})`;
          cCtx.fillRect(x + 3, y + rh - 7, cw - 5, 4);
        }
      }
    }

    const nCanvas = heightCanvasToNormalCanvas(hCanvas, 3.2);
    return {
      color: this.configureRepeat(new THREE.CanvasTexture(cCanvas), 3, 2, true),
      normal: this.configureRepeat(new THREE.CanvasTexture(nCanvas), 3, 2, false),
    };
  }

  private buildStoneTextures(): { color: THREE.CanvasTexture; normal: THREE.CanvasTexture } {
    const size = 512;
    const [cCanvas, cCtx] = createCanvas(size, size);
    const [hCanvas, hCtx] = createCanvas(size, size);
    const rand = mulberry32(303);

    cCtx.fillStyle = '#2c3544';
    cCtx.fillRect(0, 0, size, size);
    hCtx.fillStyle = '#181818';
    hCtx.fillRect(0, 0, size, size);

    const rows = 9;
    const rowH = size / rows;
    for (let r = 0; r < rows; r++) {
      let x = -rand() * 24;
      const y = r * rowH;
      while (x < size) {
        const w = 42 + rand() * 56;
        const h = rowH - 5;
        const lum = 62 + Math.floor(rand() * 44);
        const warmShift = Math.floor((rand() - 0.5) * 14);
        cCtx.fillStyle = `rgb(${lum + warmShift}, ${lum + 4}, ${lum + 14})`;
        hCtx.fillStyle = `rgb(${155 + Math.floor(rand() * 80)}, ${155 + Math.floor(rand() * 80)}, ${155 + Math.floor(rand() * 80)})`;

        cCtx.beginPath();
        cCtx.roundRect(x + 3, y + 3, w - 6, h - 2, 8);
        cCtx.fill();

        hCtx.beginPath();
        hCtx.roundRect(x + 3, y + 3, w - 6, h - 2, 8);
        hCtx.fill();

        // Mineral speckles inside stone
        for (let s = 0; s < 14; s++) {
          const sx = x + 6 + rand() * Math.max(4, w - 12);
          const sy = y + 6 + rand() * Math.max(4, h - 10);
          cCtx.fillStyle = rand() > 0.5 ? 'rgba(20,24,32,0.28)' : 'rgba(205,220,238,0.18)';
          cCtx.fillRect(sx, sy, 3, 2);
          hCtx.fillStyle = rand() > 0.5 ? 'rgba(60,60,60,0.35)' : 'rgba(235,235,235,0.25)';
          hCtx.fillRect(sx, sy, 3, 2);
        }

        // Frost rim on upper stone edge
        cCtx.fillStyle = 'rgba(215, 232, 250, 0.24)';
        cCtx.fillRect(x + 8, y + 4, Math.max(4, w - 16), 3);

        x += w;
      }
    }

    const nCanvas = heightCanvasToNormalCanvas(hCanvas, 4.0);
    return {
      color: this.configureRepeat(new THREE.CanvasTexture(cCanvas), 2, 2, true),
      normal: this.configureRepeat(new THREE.CanvasTexture(nCanvas), 2, 2, false),
    };
  }

  private buildCobbleTextures(): {
    color: THREE.CanvasTexture;
    normal: THREE.CanvasTexture;
    roughness: THREE.CanvasTexture;
  } {
    const size = 512;
    const [cCanvas, cCtx] = createCanvas(size, size);
    const [hCanvas, hCtx] = createCanvas(size, size);
    const [rCanvas, rCtx] = createCanvas(size, size);
    const rand = mulberry32(404);

    // Packed snowy frost mortar in crevices
    cCtx.fillStyle = '#adc2d8';
    cCtx.fillRect(0, 0, size, size);
    hCtx.fillStyle = '#282828';
    hCtx.fillRect(0, 0, size, size);
    rCtx.fillStyle = '#dcdcdc';
    rCtx.fillRect(0, 0, size, size);

    const rows = 11;
    const cols = 11;
    const cellW = size / cols;
    const cellH = size / rows;

    for (let r = 0; r < rows; r++) {
      for (let c = 0; c < cols; c++) {
        const offsetX = (r % 2) * (cellW * 0.5);
        const cx = (c * cellW + offsetX) % size;
        const cy = r * cellH;
        const w = cellW * (0.76 + rand() * 0.14);
        const h = cellH * (0.72 + rand() * 0.14);
        const tone = 56 + Math.floor(rand() * 38);
        const hue = Math.floor((rand() - 0.5) * 10);

        cCtx.fillStyle = `rgb(${tone + hue}, ${tone + 5}, ${tone + 15})`;
        cCtx.beginPath();
        cCtx.roundRect(cx + 3, cy + 3, w, h, 8);
        cCtx.fill();

        const hTone = 175 + Math.floor(rand() * 70);
        hCtx.fillStyle = `rgb(${hTone}, ${hTone}, ${hTone})`;
        hCtx.beginPath();
        hCtx.roundRect(cx + 3, cy + 3, w, h, 8);
        hCtx.fill();

        // Damp/icy cobble tops catch realistic moonlight & warm lantern reflections!
        const rTone = 85 + Math.floor(rand() * 75);
        rCtx.fillStyle = `rgb(${rTone}, ${rTone}, ${rTone})`;
        rCtx.beginPath();
        rCtx.roundRect(cx + 4, cy + 4, w - 2, h - 2, 7);
        rCtx.fill();
      }
    }

    const nCanvas = heightCanvasToNormalCanvas(hCanvas, 3.8);
    return {
      color: this.configureRepeat(new THREE.CanvasTexture(cCanvas), 14, 10, true),
      normal: this.configureRepeat(new THREE.CanvasTexture(nCanvas), 14, 10, false),
      roughness: this.configureRepeat(new THREE.CanvasTexture(rCanvas), 14, 10, false),
    };
  }

  private buildPineNeedleTextures(): { color: THREE.CanvasTexture; normal: THREE.CanvasTexture } {
    const size = 256;
    const [cCanvas, cCtx] = createCanvas(size, size);
    const [hCanvas, hCtx] = createCanvas(size, size);
    const rand = mulberry32(616);

    cCtx.fillStyle = '#0e2418';
    cCtx.fillRect(0, 0, size, size);
    hCtx.fillStyle = '#404040';
    hCtx.fillRect(0, 0, size, size);

    // Dense overlapping pine needle clusters & drooping twig fans
    for (let i = 0; i < 620; i++) {
      const x = rand() * size;
      const y = rand() * size;
      const len = 10 + rand() * 18;
      const ang = Math.PI * 0.5 + (rand() - 0.5) * 1.15;
      const g = 34 + Math.floor(rand() * 44);
      const b = 24 + Math.floor(rand() * 24);
      const r = 14 + Math.floor(rand() * 18);

      cCtx.strokeStyle = `rgb(${r}, ${g}, ${b})`;
      cCtx.lineWidth = 1.6 + rand() * 1.6;
      cCtx.beginPath();
      cCtx.moveTo(x, y);
      cCtx.lineTo(x + Math.cos(ang) * len, y + Math.sin(ang) * len);
      cCtx.stroke();

      const hv = 110 + Math.floor(rand() * 135);
      hCtx.strokeStyle = `rgb(${hv}, ${hv}, ${hv})`;
      hCtx.lineWidth = 1.8;
      hCtx.beginPath();
      hCtx.moveTo(x, y);
      hCtx.lineTo(x + Math.cos(ang) * len, y + Math.sin(ang) * len);
      hCtx.stroke();
    }

    const nCanvas = heightCanvasToNormalCanvas(hCanvas, 3.2);
    return {
      color: this.configureRepeat(new THREE.CanvasTexture(cCanvas), 3, 2, true),
      normal: this.configureRepeat(new THREE.CanvasTexture(nCanvas), 3, 2, false),
    };
  }

  private buildWindowGlowTexture(): THREE.CanvasTexture {
    const size = 256;
    const [canvas, ctx] = createCanvas(size, size);

    // Richer, moody warm cottage interior (less flat neon yellow, more cozy room depth + curtains)
    const grad = ctx.createRadialGradient(
      size * 0.5,
      size * 0.65,
      12,
      size * 0.5,
      size * 0.52,
      size * 0.72
    );
    grad.addColorStop(0, '#ffefc4');
    grad.addColorStop(0.38, '#f0a647');
    grad.addColorStop(0.76, '#a95119');
    grad.addColorStop(1, '#3d1909');
    ctx.fillStyle = grad;
    ctx.fillRect(0, 0, size, size);

    // Subtle interior curtain & ceiling beam silhouettes for believable depth
    ctx.fillStyle = 'rgba(42, 16, 8, 0.45)';
    ctx.beginPath();
    ctx.moveTo(0, 0);
    ctx.lineTo(54, 0);
    ctx.quadraticCurveTo(38, size * 0.48, 22, size);
    ctx.lineTo(0, size);
    ctx.closePath();
    ctx.fill();

    ctx.beginPath();
    ctx.moveTo(size, 0);
    ctx.lineTo(size - 54, 0);
    ctx.quadraticCurveTo(size - 38, size * 0.48, size - 22, size);
    ctx.lineTo(size, size);
    ctx.closePath();
    ctx.fill();

    // Subtle frosted condensation near the lower corners of each pane
    const frostGrad = ctx.createLinearGradient(0, size * 0.78, 0, size);
    frostGrad.addColorStop(0, 'rgba(185, 215, 245, 0)');
    frostGrad.addColorStop(1, 'rgba(185, 215, 245, 0.34)');
    ctx.fillStyle = frostGrad;
    ctx.fillRect(0, size * 0.78, size, size * 0.22);

    // Timber window mullions (2x3 Nordic leaded panes)
    ctx.fillStyle = '#22140c';
    ctx.fillRect(0, 0, size, 12);
    ctx.fillRect(0, size - 12, size, 12);
    ctx.fillRect(0, 0, 12, size);
    ctx.fillRect(size - 12, 0, 12, size);
    ctx.fillRect(size * 0.5 - 5, 0, 10, size);
    ctx.fillRect(0, size * 0.36 - 4, size, 8);
    ctx.fillRect(0, size * 0.68 - 4, size, 8);

    const tex = new THREE.CanvasTexture(canvas);
    tex.colorSpace = THREE.SRGBColorSpace;
    tex.anisotropy = 4;
    tex.needsUpdate = true;
    return tex;
  }

  private buildRinkLinesTexture(): THREE.CanvasTexture {
    const W = 2048;
    const H = 1024;
    const [canvas, ctx] = createCanvas(W, H);
    const rand = mulberry32(777);

    const {
      length: L,
      width: RW,
      goalLineOffset,
      blueLineFromEnd,
      faceoffCircleRadius,
      faceoffDotFromGoal,
      faceoffDotOffsetZ,
      neutralDotFromBlue,
      creaseRadius,
    } = RINK_DIMENSIONS;

    const sx = W / L;
    const sz = H / RW;
    const toPxX = (mx: number) => (mx + L / 2) * sx;
    const toPxZ = (mz: number) => (mz + RW / 2) * sz;

    const drawCircleMeters = (mx: number, mz: number, rMeters: number) => {
      ctx.beginPath();
      ctx.ellipse(toPxX(mx), toPxZ(mz), rMeters * sx, rMeters * sz, 0, 0, Math.PI * 2);
    };

    const bgGrad = ctx.createRadialGradient(W * 0.5, H * 0.5, 80, W * 0.5, H * 0.5, W * 0.62);
    // Whiter towards the ends, where the arena light is weaker, so the whole sheet looks evenly floodlit
    bgGrad.addColorStop(0, '#dfe9f1');
    bgGrad.addColorStop(0.5, '#e8f0f6');
    bgGrad.addColorStop(1, '#fafcff');
    ctx.fillStyle = bgGrad;
    ctx.fillRect(0, 0, W, H);

    // Organic frozen ice depth cloudiness & Zamboni-pass subtle lanes
    for (let i = 0; i < 160; i++) {
      const x = rand() * W;
      const y = rand() * H;
      const r = 45 + rand() * 145;
      const g = ctx.createRadialGradient(x, y, 4, x, y, r);
      g.addColorStop(0, rand() > 0.5 ? 'rgba(255,255,255,0.16)' : 'rgba(150,186,216,0.12)');
      g.addColorStop(1, 'rgba(205,228,245,0)');
      ctx.fillStyle = g;
      ctx.fillRect(x - r, y - r, r * 2, r * 2);
    }

    const redLine = 'rgba(188, 18, 34, 0.96)';
    const blueLine = 'rgba(14, 66, 172, 0.95)';
    const creaseFill = 'rgba(84, 162, 224, 0.58)';

    const goalX = L / 2 - goalLineOffset;
    const goalLinePxW = Math.max(4, 0.08 * sx);
    ctx.fillStyle = redLine;
    ctx.fillRect(toPxX(-goalX) - goalLinePxW / 2, 0, goalLinePxW, H);
    ctx.fillRect(toPxX(goalX) - goalLinePxW / 2, 0, goalLinePxW, H);

    ctx.strokeStyle = redLine;
    ctx.lineWidth = Math.max(3, 0.06 * sx);
    for (const sign of [-1, 1]) {
      const xGoal = sign * goalX;
      const xEnd = sign * (L / 2);
      for (const zSign of [-1, 1]) {
        ctx.beginPath();
        ctx.moveTo(toPxX(xGoal), toPxZ(zSign * 3.35));
        ctx.lineTo(toPxX(xEnd), toPxZ(zSign * 4.25));
        ctx.stroke();
      }
    }

    const blueX = L / 2 - blueLineFromEnd;
    const blueLinePxW = Math.max(10, 0.32 * sx);
    ctx.fillStyle = blueLine;
    ctx.fillRect(toPxX(-blueX) - blueLinePxW / 2, 0, blueLinePxW, H);
    ctx.fillRect(toPxX(blueX) - blueLinePxW / 2, 0, blueLinePxW, H);

    ctx.fillStyle = redLine;
    ctx.fillRect(toPxX(0) - blueLinePxW / 2, 0, blueLinePxW, H);
    ctx.fillStyle = '#ddebf6';
    for (let mz = -RW / 2 + 0.8; mz < RW / 2 - 0.8; mz += 1.6) {
      ctx.fillRect(toPxX(0) - blueLinePxW * 0.25, toPxZ(mz), blueLinePxW * 0.5, 0.72 * sz);
    }

    ctx.strokeStyle = blueLine;
    ctx.lineWidth = Math.max(4, 0.08 * sx);
    drawCircleMeters(0, 0, faceoffCircleRadius);
    ctx.stroke();

    // Stylized Lapland Snowflake Emblem centered inside the 4.5 m center circle
    ctx.save();
    ctx.translate(toPxX(0), toPxZ(0));
    ctx.scale(sx, sz);
    ctx.strokeStyle = 'rgba(40, 126, 164, 0.58)';
    ctx.lineWidth = 0.16;
    ctx.lineCap = 'round';
    for (let a = 0; a < 6; a++) {
      ctx.save();
      ctx.rotate((a * Math.PI) / 3);
      ctx.beginPath();
      ctx.moveTo(0, 0.45);
      ctx.lineTo(0, 3.25);
      ctx.moveTo(0, 1.75);
      ctx.lineTo(0.72, 2.45);
      ctx.moveTo(0, 1.75);
      ctx.lineTo(-0.72, 2.45);
      ctx.moveTo(0, 2.55);
      ctx.lineTo(0.45, 3.0);
      ctx.moveTo(0, 2.55);
      ctx.lineTo(-0.45, 3.0);
      ctx.stroke();
      ctx.restore();
    }
    ctx.fillStyle = '#c88028';
    ctx.beginPath();
    ctx.arc(0, 0, 0.35, 0, Math.PI * 2);
    ctx.fill();
    ctx.restore();

    const endFaceoffX = goalX - faceoffDotFromGoal;
    const endCircles: [number, number][] = [
      [-endFaceoffX, -faceoffDotOffsetZ],
      [-endFaceoffX, faceoffDotOffsetZ],
      [endFaceoffX, -faceoffDotOffsetZ],
      [endFaceoffX, faceoffDotOffsetZ],
    ];
    for (const [cx, cz] of endCircles) {
      ctx.strokeStyle = redLine;
      ctx.lineWidth = Math.max(3, 0.07 * sx);
      drawCircleMeters(cx, cz, faceoffCircleRadius);
      ctx.stroke();

      ctx.fillStyle = redLine;
      drawCircleMeters(cx, cz, 0.32);
      ctx.fill();

      ctx.lineWidth = Math.max(3, 0.06 * sx);
      for (const zSide of [-1, 1]) {
        for (const dx of [-0.85, 0.85]) {
          ctx.beginPath();
          ctx.moveTo(toPxX(cx + dx), toPxZ(cz + zSide * faceoffCircleRadius));
          ctx.lineTo(toPxX(cx + dx), toPxZ(cz + zSide * (faceoffCircleRadius + 0.65)));
          ctx.stroke();
        }
      }

      for (const xSide of [-1, 1]) {
        for (const zSide of [-1, 1]) {
          const lx = cx + xSide * 0.65;
          const lz = cz + zSide * 0.45;
          ctx.beginPath();
          ctx.moveTo(toPxX(lx + xSide * 0.8), toPxZ(lz));
          ctx.lineTo(toPxX(lx), toPxZ(lz));
          ctx.lineTo(toPxX(lx), toPxZ(lz + zSide * 0.7));
          ctx.stroke();
        }
      }
    }

    const neutralDotX = blueX - neutralDotFromBlue;
    const neutralDots: [number, number][] = [
      [-neutralDotX, -faceoffDotOffsetZ],
      [-neutralDotX, faceoffDotOffsetZ],
      [neutralDotX, -faceoffDotOffsetZ],
      [neutralDotX, faceoffDotOffsetZ],
    ];
    ctx.fillStyle = redLine;
    for (const [dx, dz] of neutralDots) {
      drawCircleMeters(dx, dz, 0.32);
      ctx.fill();
    }

    const drawCrease = (gx: number, dir: 1 | -1) => {
      ctx.save();
      ctx.fillStyle = creaseFill;
      ctx.strokeStyle = redLine;
      ctx.lineWidth = Math.max(3, 0.06 * sx);
      ctx.beginPath();
      ctx.ellipse(
        toPxX(gx),
        toPxZ(0),
        creaseRadius * sx,
        creaseRadius * sz,
        0,
        dir > 0 ? -Math.PI * 0.5 : Math.PI * 0.5,
        dir > 0 ? Math.PI * 0.5 : Math.PI * 1.5
      );
      ctx.closePath();
      ctx.fill();
      ctx.stroke();
      ctx.restore();
    };
    drawCrease(-goalX, 1);
    drawCrease(goalX, -1);

    // Subtle shaved-ice frost clouds near creases & faceoff circles
    for (const [fx, fz] of [...endCircles, [-goalX + 1.5, 0], [goalX - 1.5, 0]] as [number, number][]) {
      const g = ctx.createRadialGradient(toPxX(fx), toPxZ(fz), 6, toPxX(fx), toPxZ(fz), 95);
      g.addColorStop(0, 'rgba(242, 249, 255, 0.25)');
      g.addColorStop(1, 'rgba(242, 249, 255, 0)');
      ctx.fillStyle = g;
      ctx.beginPath();
      ctx.arc(toPxX(fx), toPxZ(fz), 95, 0, Math.PI * 2);
      ctx.fill();
    }

    ctx.fillStyle = 'rgba(222, 238, 250, 0.05)';
    ctx.fillRect(0, 0, W, H);

    const tex = new THREE.CanvasTexture(canvas);
    tex.colorSpace = THREE.SRGBColorSpace;
    tex.anisotropy = 16;
    tex.needsUpdate = true;
    return tex;
  }

  private buildIceScratchTextures(): {
    roughness: THREE.CanvasTexture;
    normal: THREE.CanvasTexture;
  } {
    const size = 1024;
    const [rCanvas, rCtx] = createCanvas(size, size);
    const [hCanvas, hCtx] = createCanvas(size, size);
    const rand = mulberry32(909);

    rCtx.fillStyle = 'rgb(64, 64, 64)';
    rCtx.fillRect(0, 0, size, size);
    hCtx.fillStyle = 'rgb(128, 128, 128)';
    hCtx.fillRect(0, 0, size, size);

    // Wrap-drawn frost clouds eliminate tiling grid seams across the ice sheet
    for (let i = 0; i < 95; i++) {
      const x = rand() * size;
      const y = rand() * size;
      const r = 30 + rand() * 95;
      for (const ox of [-size, 0, size]) {
        const px = x + ox;
        if (px + r < 0 || px - r > size) continue;
        for (const oy of [-size, 0, size]) {
          const py = y + oy;
          if (py + r < 0 || py - r > size) continue;
          const g = rCtx.createRadialGradient(px, py, 4, px, py, r);
          g.addColorStop(0, 'rgba(145, 145, 145, 0.36)');
          g.addColorStop(1, 'rgba(64, 64, 64, 0)');
          rCtx.fillStyle = g;
          rCtx.fillRect(px - r, py - r, r * 2, r * 2);
        }
      }
    }

    for (let i = 0; i < 1200; i++) {
      const cx = rand() * size;
      const cy = rand() * size;
      const rad = 32 + rand() * 210;
      const a0 = rand() * Math.PI * 2;
      const span = 0.22 + rand() * 0.78;
      const alpha = 0.16 + rand() * 0.44;

      rCtx.strokeStyle = `rgba(232, 232, 232, ${alpha})`;
      rCtx.lineWidth = 0.7 + rand() * 1.4;
      rCtx.beginPath();
      rCtx.arc(cx, cy, rad, a0, a0 + span);
      rCtx.stroke();

      hCtx.strokeStyle = `rgba(215, 215, 215, ${alpha * 0.75})`;
      hCtx.lineWidth = 0.9 + rand() * 1.1;
      hCtx.beginPath();
      hCtx.arc(cx, cy, rad, a0, a0 + span);
      hCtx.stroke();
    }

    const nCanvas = heightCanvasToNormalCanvas(hCanvas, 1.8);
    return {
      roughness: this.configureRepeat(new THREE.CanvasTexture(rCanvas), 4.5, 2.2, false),
      normal: this.configureRepeat(new THREE.CanvasTexture(nCanvas), 4.5, 2.2, false),
    };
  }

  private buildBoardWoodTextures(): { color: THREE.CanvasTexture; normal: THREE.CanvasTexture } {
    const size = 512;
    const [canvas, ctx] = createCanvas(size, size);
    const [hCanvas, hCtx] = createCanvas(size, size);
    const rand = mulberry32(515);

    ctx.fillStyle = '#dde6f0';
    ctx.fillRect(0, 0, size, size);
    hCtx.fillStyle = '#c8c8c8';
    hCtx.fillRect(0, 0, size, size);

    for (let x = 0; x < size; x += 128) {
      ctx.fillStyle = 'rgba(72, 92, 114, 0.34)';
      ctx.fillRect(x, 0, 3, size);
      hCtx.fillStyle = '#404040';
      hCtx.fillRect(x, 0, 3, size);
    }

    for (let i = 0; i < 140; i++) {
      const x = rand() * size;
      const y = size * (0.38 + rand() * 0.52);
      ctx.fillStyle = `rgba(28, 34, 44, ${0.14 + rand() * 0.32})`;
      ctx.beginPath();
      ctx.ellipse(x, y, 4 + rand() * 11, 1.5 + rand() * 3.2, (rand() - 0.5) * 0.4, 0, Math.PI * 2);
      ctx.fill();
      hCtx.fillStyle = 'rgba(90, 90, 90, 0.35)';
      hCtx.beginPath();
      hCtx.ellipse(x, y, 5, 2, 0, 0, Math.PI * 2);
      hCtx.fill();
    }

    ctx.fillStyle = '#dba434';
    ctx.fillRect(0, size * 0.84, size, size * 0.16);
    ctx.fillStyle = 'rgba(45, 32, 10, 0.3)';
    ctx.fillRect(0, size * 0.84, size, 4);
    hCtx.fillStyle = '#e5e5e5';
    hCtx.fillRect(0, size * 0.84, size, size * 0.16);

    ctx.fillStyle = '#8e222c';
    ctx.fillRect(0, 0, size, size * 0.08);

    const nCanvas = heightCanvasToNormalCanvas(hCanvas, 2.2);
    const color = new THREE.CanvasTexture(canvas);
    color.wrapS = THREE.RepeatWrapping;
    color.wrapT = THREE.ClampToEdgeWrapping;
    color.repeat.set(20, 1);
    color.colorSpace = THREE.SRGBColorSpace;
    color.anisotropy = 8;
    color.needsUpdate = true;

    const normal = new THREE.CanvasTexture(nCanvas);
    normal.wrapS = THREE.RepeatWrapping;
    normal.wrapT = THREE.ClampToEdgeWrapping;
    normal.repeat.set(20, 1);
    normal.anisotropy = 8;
    normal.needsUpdate = true;

    return { color, normal };
  }

  private buildSoftGlowSprite(): THREE.CanvasTexture {
    const size = 128;
    const [canvas, ctx] = createCanvas(size, size);
    const g = ctx.createRadialGradient(size / 2, size / 2, 0, size / 2, size / 2, size / 2);
    g.addColorStop(0, 'rgba(255, 255, 255, 1.0)');
    g.addColorStop(0.28, 'rgba(255, 240, 210, 0.55)');
    g.addColorStop(0.65, 'rgba(255, 190, 110, 0.15)');
    g.addColorStop(1, 'rgba(255, 160, 80, 0.0)');
    ctx.fillStyle = g;
    ctx.fillRect(0, 0, size, size);

    const tex = new THREE.CanvasTexture(canvas);
    tex.colorSpace = THREE.SRGBColorSpace;
    tex.needsUpdate = true;
    return tex;
  }

  private buildSnowflakeSprite(): THREE.CanvasTexture {
    const size = 64;
    const [canvas, ctx] = createCanvas(size, size);
    const g = ctx.createRadialGradient(size / 2, size / 2, 1, size / 2, size / 2, size / 2);
    g.addColorStop(0, 'rgba(255, 255, 255, 1.0)');
    g.addColorStop(0.42, 'rgba(230, 244, 255, 0.78)');
    g.addColorStop(1, 'rgba(210, 232, 255, 0.0)');
    ctx.fillStyle = g;
    ctx.fillRect(0, 0, size, size);

    const tex = new THREE.CanvasTexture(canvas);
    tex.colorSpace = THREE.SRGBColorSpace;
    tex.needsUpdate = true;
    return tex;
  }
}
