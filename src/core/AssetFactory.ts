import * as THREE from 'three';

function createCanvas(width: number, height: number): [HTMLCanvasElement, CanvasRenderingContext2D] {
  const canvas = document.createElement('canvas');
  canvas.width = width;
  canvas.height = height;
  const ctx = canvas.getContext('2d')!;
  return [canvas, ctx];
}

// Deterministic seeded PRNG for consistent crisp procedural textures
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

export interface TextureBundle {
  snowColor: THREE.CanvasTexture;
  snowBump: THREE.CanvasTexture;
  timberColor: THREE.CanvasTexture;
  timberBump: THREE.CanvasTexture;
  stoneColor: THREE.CanvasTexture;
  stoneBump: THREE.CanvasTexture;
  cobbleColor: THREE.CanvasTexture;
  cobbleBump: THREE.CanvasTexture;
  windowGlow: THREE.CanvasTexture;
  rinkLinesColor: THREE.CanvasTexture;
  iceScratchRoughness: THREE.CanvasTexture;
  iceScratchBump: THREE.CanvasTexture;
  boardWoodColor: THREE.CanvasTexture;
  softGlowSprite: THREE.CanvasTexture;
  snowflakeSprite: THREE.CanvasTexture;
}

export class AssetFactory {
  public readonly textures: TextureBundle;

  constructor() {
    const snow = this.buildSnowTextures();
    const timber = this.buildTimberTextures();
    const stone = this.buildStoneTextures();
    const cobble = this.buildCobbleTextures();
    const iceScratches = this.buildIceScratchTextures();

    this.textures = {
      snowColor: snow.color,
      snowBump: snow.bump,
      timberColor: timber.color,
      timberBump: timber.bump,
      stoneColor: stone.color,
      stoneBump: stone.bump,
      cobbleColor: cobble.color,
      cobbleBump: cobble.bump,
      windowGlow: this.buildWindowGlowTexture(),
      rinkLinesColor: this.buildRinkLinesTexture(),
      iceScratchRoughness: iceScratches.roughness,
      iceScratchBump: iceScratches.bump,
      boardWoodColor: this.buildBoardWoodTexture(),
      softGlowSprite: this.buildSoftGlowSprite(),
      snowflakeSprite: this.buildSnowflakeSprite(),
    };
  }

  private configureRepeat(tex: THREE.CanvasTexture, rx: number, ry: number, srgb = true): THREE.CanvasTexture {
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

  private buildSnowTextures(): { color: THREE.CanvasTexture; bump: THREE.CanvasTexture } {
    const size = 512;
    const [cCanvas, cCtx] = createCanvas(size, size);
    const [bCanvas, bCtx] = createCanvas(size, size);
    const rand = mulberry32(101);

    // Subtle cool-white snow base
    cCtx.fillStyle = '#dce8f7';
    cCtx.fillRect(0, 0, size, size);

    bCtx.fillStyle = '#808080';
    bCtx.fillRect(0, 0, size, size);

    // Soft wind-drifted ripples
    for (let i = 0; i < 95; i++) {
      const x = rand() * size;
      const y = rand() * size;
      const r = 24 + rand() * 72;
      const isLight = rand() > 0.45;
      const gradC = cCtx.createRadialGradient(x, y, 2, x, y, r);
      gradC.addColorStop(0, isLight ? 'rgba(248,252,255,0.22)' : 'rgba(170,198,230,0.16)');
      gradC.addColorStop(1, 'rgba(220,232,247,0)');
      cCtx.fillStyle = gradC;
      cCtx.fillRect(x - r, y - r, r * 2, r * 2);

      const gradB = bCtx.createRadialGradient(x, y, 2, x, y, r);
      gradB.addColorStop(0, isLight ? 'rgba(205,205,205,0.28)' : 'rgba(65,65,65,0.28)');
      gradB.addColorStop(1, 'rgba(128,128,128,0)');
      bCtx.fillStyle = gradB;
      bCtx.fillRect(x - r, y - r, r * 2, r * 2);
    }

    // Crisp micro-crystalline sparkles in snow grain
    for (let i = 0; i < 4200; i++) {
      const x = rand() * size;
      const y = rand() * size;
      const v = rand();
      cCtx.fillStyle = v > 0.85 ? 'rgba(255,255,255,0.65)' : 'rgba(190,214,240,0.24)';
      cCtx.fillRect(x, y, 1.5, 1.5);

      const bVal = Math.floor(105 + rand() * 55);
      bCtx.fillStyle = `rgb(${bVal},${bVal},${bVal})`;
      bCtx.fillRect(x, y, 2, 2);
    }

    return {
      color: this.configureRepeat(new THREE.CanvasTexture(cCanvas), 14, 14, true),
      bump: this.configureRepeat(new THREE.CanvasTexture(bCanvas), 14, 14, false),
    };
  }

  private buildTimberTextures(): { color: THREE.CanvasTexture; bump: THREE.CanvasTexture } {
    const size = 512;
    const [cCanvas, cCtx] = createCanvas(size, size);
    const [bCanvas, bCtx] = createCanvas(size, size);
    const rand = mulberry32(202);

    const logCount = 8;
    const logH = size / logCount;

    for (let row = 0; row < logCount; row++) {
      const y0 = row * logH;
      const shadeShift = (rand() - 0.5) * 18;

      // Cylindrical log shading
      const gradC = cCtx.createLinearGradient(0, y0, 0, y0 + logH);
      gradC.addColorStop(0.0, `rgb(${52 + shadeShift}, ${32 + shadeShift * 0.6}, ${20 + shadeShift * 0.4})`);
      gradC.addColorStop(0.24, `rgb(${102 + shadeShift}, ${66 + shadeShift * 0.6}, ${40 + shadeShift * 0.4})`);
      gradC.addColorStop(0.55, `rgb(${116 + shadeShift}, ${76 + shadeShift * 0.6}, ${46 + shadeShift * 0.4})`);
      gradC.addColorStop(0.88, `rgb(${68 + shadeShift}, ${42 + shadeShift * 0.6}, ${25 + shadeShift * 0.4})`);
      gradC.addColorStop(1.0, '#20130b');
      cCtx.fillStyle = gradC;
      cCtx.fillRect(0, y0, size, logH);

      const gradB = bCtx.createLinearGradient(0, y0, 0, y0 + logH);
      gradB.addColorStop(0.0, '#181818');
      gradB.addColorStop(0.22, '#c8c8c8');
      gradB.addColorStop(0.5, '#f0f0f0');
      gradB.addColorStop(0.82, '#9a9a9a');
      gradB.addColorStop(1.0, '#101010');
      bCtx.fillStyle = gradB;
      bCtx.fillRect(0, y0, size, logH);

      // Wood grain streaks
      for (let g = 0; g < 36; g++) {
        const gy = y0 + 5 + rand() * (logH - 10);
        cCtx.strokeStyle = rand() > 0.5 ? 'rgba(35,18,8,0.22)' : 'rgba(175,130,88,0.12)';
        cCtx.lineWidth = 1 + rand() * 1.8;
        cCtx.beginPath();
        cCtx.moveTo(0, gy);
        cCtx.bezierCurveTo(
          size * 0.33,
          gy + (rand() - 0.5) * 6,
          size * 0.66,
          gy + (rand() - 0.5) * 6,
          size,
          gy
        );
        cCtx.stroke();

        bCtx.strokeStyle = 'rgba(70,70,70,0.22)';
        bCtx.lineWidth = 1;
        bCtx.beginPath();
        bCtx.moveTo(0, gy);
        bCtx.lineTo(size, gy);
        bCtx.stroke();
      }

      // Frosty chinking highlight in log seam
      cCtx.fillStyle = 'rgba(205, 224, 245, 0.28)';
      cCtx.fillRect(0, y0 + logH - 3, size, 2.5);
    }

    return {
      color: this.configureRepeat(new THREE.CanvasTexture(cCanvas), 2, 1.5, true),
      bump: this.configureRepeat(new THREE.CanvasTexture(bCanvas), 2, 1.5, false),
    };
  }

  private buildStoneTextures(): { color: THREE.CanvasTexture; bump: THREE.CanvasTexture } {
    const size = 512;
    const [cCanvas, cCtx] = createCanvas(size, size);
    const [bCanvas, bCtx] = createCanvas(size, size);
    const rand = mulberry32(303);

    cCtx.fillStyle = '#394558';
    cCtx.fillRect(0, 0, size, size);
    bCtx.fillStyle = '#242424';
    bCtx.fillRect(0, 0, size, size);

    const rows = 9;
    const rowH = size / rows;
    for (let r = 0; r < rows; r++) {
      let x = -rand() * 24;
      const y = r * rowH;
      while (x < size) {
        const w = 44 + rand() * 54;
        const h = rowH - 5;
        const lum = 72 + Math.floor(rand() * 44);
        const blueTint = Math.floor(rand() * 18);
        cCtx.fillStyle = `rgb(${lum}, ${lum + 5}, ${lum + 14 + blueTint})`;
        bCtx.fillStyle = `rgb(${150 + Math.floor(rand() * 75)}, ${150 + Math.floor(rand() * 75)}, ${150 + Math.floor(rand() * 75)})`;

        cCtx.beginPath();
        cCtx.roundRect(x + 3, y + 3, w - 6, h - 2, 7);
        cCtx.fill();

        bCtx.beginPath();
        bCtx.roundRect(x + 3, y + 3, w - 6, h - 2, 7);
        bCtx.fill();

        // Frost highlight on top edge of stone
        cCtx.fillStyle = 'rgba(215, 232, 250, 0.25)';
        cCtx.fillRect(x + 8, y + 4, w - 16, 3);

        x += w;
      }
    }

    return {
      color: this.configureRepeat(new THREE.CanvasTexture(cCanvas), 2, 2, true),
      bump: this.configureRepeat(new THREE.CanvasTexture(bCanvas), 2, 2, false),
    };
  }

  private buildCobbleTextures(): { color: THREE.CanvasTexture; bump: THREE.CanvasTexture } {
    const size = 512;
    const [cCanvas, cCtx] = createCanvas(size, size);
    const [bCanvas, bCtx] = createCanvas(size, size);
    const rand = mulberry32(404);

    // Snow-filled mortar between cobblestones
    cCtx.fillStyle = '#c8dbf0';
    cCtx.fillRect(0, 0, size, size);
    bCtx.fillStyle = '#404040';
    bCtx.fillRect(0, 0, size, size);

    const rows = 10;
    const cols = 10;
    const cellW = size / cols;
    const cellH = size / rows;

    for (let r = 0; r < rows; r++) {
      for (let c = 0; c < cols; c++) {
        const offsetX = (r % 2) * (cellW * 0.5);
        const cx = (c * cellW + offsetX) % size;
        const cy = r * cellH;
        const w = cellW * (0.76 + rand() * 0.12);
        const h = cellH * (0.72 + rand() * 0.14);
        const tone = 72 + Math.floor(rand() * 34);

        cCtx.fillStyle = `rgb(${tone}, ${tone + 6}, ${tone + 18})`;
        cCtx.beginPath();
        cCtx.roundRect(cx + 4, cy + 4, w, h, 8);
        cCtx.fill();

        const bTone = 170 + Math.floor(rand() * 65);
        bCtx.fillStyle = `rgb(${bTone}, ${bTone}, ${bTone})`;
        bCtx.beginPath();
        bCtx.roundRect(cx + 4, cy + 4, w, h, 8);
        bCtx.fill();
      }
    }

    return {
      color: this.configureRepeat(new THREE.CanvasTexture(cCanvas), 6, 6, true),
      bump: this.configureRepeat(new THREE.CanvasTexture(bCanvas), 6, 6, false),
    };
  }

  private buildWindowGlowTexture(): THREE.CanvasTexture {
    const size = 256;
    const [canvas, ctx] = createCanvas(size, size);

    // Warm golden hearth interior gradient
    const grad = ctx.createRadialGradient(
      size * 0.5,
      size * 0.58,
      14,
      size * 0.5,
      size * 0.5,
      size * 0.68
    );
    grad.addColorStop(0, '#fff4cf');
    grad.addColorStop(0.45, '#ffbe59');
    grad.addColorStop(0.82, '#e37e26');
    grad.addColorStop(1, '#7c3412');
    ctx.fillStyle = grad;
    ctx.fillRect(0, 0, size, size);

    // Soft frost corners inside panes
    ctx.fillStyle = 'rgba(195, 228, 255, 0.2)';
    ctx.fillRect(0, 0, size, 18);
    ctx.fillRect(0, size - 22, size, 22);

    // Timber window mullions (2x2 leaded panes)
    ctx.fillStyle = '#2b190f';
    ctx.fillRect(0, 0, size, 14);
    ctx.fillRect(0, size - 14, size, 14);
    ctx.fillRect(0, 0, 14, size);
    ctx.fillRect(size - 14, 0, 14, size);
    ctx.fillRect(size * 0.5 - 6, 0, 12, size);
    ctx.fillRect(0, size * 0.5 - 6, size, 12);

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

    // Cool translucent frozen ice under-base
    const bgGrad = ctx.createRadialGradient(W * 0.5, H * 0.5, 80, W * 0.5, H * 0.5, W * 0.62);
    bgGrad.addColorStop(0, '#ddeef9');
    bgGrad.addColorStop(0.7, '#cfe4f4');
    bgGrad.addColorStop(1, '#bed6ea');
    ctx.fillStyle = bgGrad;
    ctx.fillRect(0, 0, W, H);

    // Organic frozen ice cloudiness layers beneath paint
    for (let i = 0; i < 120; i++) {
      const x = rand() * W;
      const y = rand() * H;
      const r = 45 + rand() * 140;
      const g = ctx.createRadialGradient(x, y, 4, x, y, r);
      g.addColorStop(0, rand() > 0.5 ? 'rgba(255,255,255,0.16)' : 'rgba(145,186,220,0.13)');
      g.addColorStop(1, 'rgba(205,228,245,0)');
      ctx.fillStyle = g;
      ctx.fillRect(x - r, y - r, r * 2, r * 2);
    }

    const redLine = 'rgba(186, 36, 48, 0.78)';
    const blueLine = 'rgba(34, 92, 178, 0.76)';
    const creaseFill = 'rgba(104, 176, 232, 0.52)';

    // Goal lines
    const goalX1 = W * 0.115;
    const goalX2 = W * 0.885;
    ctx.fillStyle = redLine;
    ctx.fillRect(goalX1 - 4, 0, 8, H);
    ctx.fillRect(goalX2 - 4, 0, 8, H);

    // Blue lines
    const blueX1 = W * 0.355;
    const blueX2 = W * 0.645;
    ctx.fillStyle = blueLine;
    ctx.fillRect(blueX1 - 12, 0, 24, H);
    ctx.fillRect(blueX2 - 12, 0, 24, H);

    // Center red line (dashed stylized)
    ctx.fillStyle = redLine;
    ctx.fillRect(W * 0.5 - 12, 0, 24, H);
    ctx.fillStyle = '#e2f1fb';
    for (let y = 30; y < H; y += 64) {
      ctx.fillRect(W * 0.5 - 6, y, 12, 26);
    }

    // Center ice circle
    ctx.strokeStyle = blueLine;
    ctx.lineWidth = 10;
    ctx.beginPath();
    ctx.arc(W * 0.5, H * 0.5, 148, 0, Math.PI * 2);
    ctx.stroke();

    // Stylized Lapland Snowflake Emblem at center ice
    ctx.save();
    ctx.translate(W * 0.5, H * 0.5);
    ctx.strokeStyle = 'rgba(42, 134, 172, 0.65)';
    ctx.lineWidth = 8;
    ctx.lineCap = 'round';
    for (let a = 0; a < 6; a++) {
      ctx.save();
      ctx.rotate((a * Math.PI) / 3);
      ctx.beginPath();
      ctx.moveTo(0, 14);
      ctx.lineTo(0, 108);
      ctx.moveTo(0, 56);
      ctx.lineTo(24, 80);
      ctx.moveTo(0, 56);
      ctx.lineTo(-24, 80);
      ctx.moveTo(0, 84);
      ctx.lineTo(15, 98);
      ctx.moveTo(0, 84);
      ctx.lineTo(-15, 98);
      ctx.stroke();
      ctx.restore();
    }
    // Center dot (warm golden-amber fantasy touch)
    ctx.fillStyle = '#d48b2c';
    ctx.beginPath();
    ctx.arc(0, 0, 18, 0, Math.PI * 2);
    ctx.fill();
    ctx.restore();

    // 4 End-zone faceoff circles
    const circles = [
      [W * 0.225, H * 0.26],
      [W * 0.225, H * 0.74],
      [W * 0.775, H * 0.26],
      [W * 0.775, H * 0.74],
    ];
    for (const [cx, cy] of circles) {
      ctx.strokeStyle = redLine;
      ctx.lineWidth = 8;
      ctx.beginPath();
      ctx.arc(cx, cy, 118, 0, Math.PI * 2);
      ctx.stroke();

      ctx.fillStyle = redLine;
      ctx.beginPath();
      ctx.arc(cx, cy, 14, 0, Math.PI * 2);
      ctx.fill();

      // Hash marks
      ctx.lineWidth = 6;
      for (const side of [-1, 1]) {
        for (const dx of [-24, 24]) {
          ctx.beginPath();
          ctx.moveTo(cx + dx, cy + side * 118);
          ctx.lineTo(cx + dx, cy + side * 140);
          ctx.stroke();
        }
      }
    }

    // Neutral zone faceoff dots
    const neutralDots = [
      [W * 0.415, H * 0.26],
      [W * 0.415, H * 0.74],
      [W * 0.585, H * 0.26],
      [W * 0.585, H * 0.74],
    ];
    ctx.fillStyle = redLine;
    for (const [dx, dy] of neutralDots) {
      ctx.beginPath();
      ctx.arc(dx, dy, 12, 0, Math.PI * 2);
      ctx.fill();
    }

    // Goal creases
    const drawCrease = (gx: number, dir: number) => {
      ctx.save();
      ctx.fillStyle = creaseFill;
      ctx.strokeStyle = redLine;
      ctx.lineWidth = 7;
      ctx.beginPath();
      ctx.arc(gx, H * 0.5, 88, dir > 0 ? -Math.PI * 0.5 : Math.PI * 0.5, dir > 0 ? Math.PI * 0.5 : Math.PI * 1.5);
      ctx.closePath();
      ctx.fill();
      ctx.stroke();
      ctx.restore();
    };
    drawCrease(goalX1, 1);
    drawCrease(goalX2, -1);

    // Subtle frozen sheen veil over the painted markings so they look embedded UNDER ice
    ctx.fillStyle = 'rgba(222, 238, 250, 0.24)';
    ctx.fillRect(0, 0, W, H);

    const tex = new THREE.CanvasTexture(canvas);
    tex.colorSpace = THREE.SRGBColorSpace;
    tex.anisotropy = 16;
    tex.needsUpdate = true;
    return tex;
  }

  private buildIceScratchTextures(): {
    roughness: THREE.CanvasTexture;
    bump: THREE.CanvasTexture;
  } {
    const size = 1024;
    const [rCanvas, rCtx] = createCanvas(size, size);
    const [bCanvas, bCtx] = createCanvas(size, size);
    const rand = mulberry32(909);

    // Base glossy wet/polished ice (dark = smoother in roughness map)
    rCtx.fillStyle = 'rgb(28, 28, 28)';
    rCtx.fillRect(0, 0, size, size);

    bCtx.fillStyle = 'rgb(128, 128, 128)';
    bCtx.fillRect(0, 0, size, size);

    // Frosty snow-spray patches (higher roughness where skates stop/turn)
    for (let i = 0; i < 85; i++) {
      const x = rand() * size;
      const y = rand() * size;
      const r = 30 + rand() * 95;
      const g = rCtx.createRadialGradient(x, y, 4, x, y, r);
      g.addColorStop(0, 'rgba(135, 135, 135, 0.36)');
      g.addColorStop(1, 'rgba(28, 28, 28, 0)');
      rCtx.fillStyle = g;
      rCtx.fillRect(x - r, y - r, r * 2, r * 2);
    }

    // Hundreds of curved skate blade carvings
    for (let i = 0; i < 950; i++) {
      const cx = rand() * size;
      const cy = rand() * size;
      const rad = 35 + rand() * 210;
      const a0 = rand() * Math.PI * 2;
      const span = 0.22 + rand() * 0.78;
      const alpha = 0.14 + rand() * 0.42;

      rCtx.strokeStyle = `rgba(225, 225, 225, ${alpha})`;
      rCtx.lineWidth = 0.7 + rand() * 1.4;
      rCtx.beginPath();
      rCtx.arc(cx, cy, rad, a0, a0 + span);
      rCtx.stroke();

      bCtx.strokeStyle = `rgba(210, 210, 210, ${alpha * 0.7})`;
      bCtx.lineWidth = 0.8 + rand() * 1.1;
      bCtx.beginPath();
      bCtx.arc(cx, cy, rad, a0, a0 + span);
      bCtx.stroke();
    }

    return {
      roughness: this.configureRepeat(new THREE.CanvasTexture(rCanvas), 2, 1.2, false),
      bump: this.configureRepeat(new THREE.CanvasTexture(bCanvas), 2, 1.2, false),
    };
  }

  private buildBoardWoodTexture(): THREE.CanvasTexture {
    const size = 512;
    const [canvas, ctx] = createCanvas(size, size);
    const rand = mulberry32(515);

    ctx.fillStyle = '#e7edf5';
    ctx.fillRect(0, 0, size, size);

    // Subtle vertical dasher board panel joints & scuffs
    for (let x = 0; x < size; x += 128) {
      ctx.fillStyle = 'rgba(90, 110, 132, 0.22)';
      ctx.fillRect(x, 0, 3, size);
    }

    // Puck marks near the lower half of the boards
    for (let i = 0; i < 110; i++) {
      const x = rand() * size;
      const y = size * (0.42 + rand() * 0.48);
      ctx.fillStyle = `rgba(34, 40, 50, ${0.12 + rand() * 0.28})`;
      ctx.beginPath();
      ctx.ellipse(x, y, 4 + rand() * 10, 1.5 + rand() * 3, (rand() - 0.5) * 0.4, 0, Math.PI * 2);
      ctx.fill();
    }

    // Yellow kickplate at bottom
    ctx.fillStyle = '#e2ad38';
    ctx.fillRect(0, size * 0.84, size, size * 0.16);
    ctx.fillStyle = 'rgba(60, 42, 12, 0.25)';
    ctx.fillRect(0, size * 0.84, size, 4);

    // Classic blue/crimson top rail trim
    ctx.fillStyle = '#9c252f';
    ctx.fillRect(0, 0, size, size * 0.08);

    const tex = new THREE.CanvasTexture(canvas);
    tex.wrapS = THREE.RepeatWrapping;
    tex.wrapT = THREE.ClampToEdgeWrapping;
    tex.repeat.set(10, 1);
    tex.colorSpace = THREE.SRGBColorSpace;
    tex.anisotropy = 8;
    tex.needsUpdate = true;
    return tex;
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
