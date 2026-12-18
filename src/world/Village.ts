import * as THREE from 'three';
import type { AssetFactory } from '../core/AssetFactory';
import { getTerrainHeight } from './Terrain';

export interface VillageBuildResult {
  group: THREE.Group;
  chimneyTops: THREE.Vector3[];
  lightAnchors: THREE.Vector3[];
}

interface ChaletSpec {
  x: number;
  z: number;
  rotY: number;
  width: number;
  depth: number;
  wallHeight: number;
  roofHeight: number;
  wallTint: string;
  hasSpire?: boolean;
  hasChimney?: boolean;
}

function createAwningTexture(): THREE.CanvasTexture {
  const canvas = document.createElement('canvas');
  canvas.width = 256;
  canvas.height = 128;
  const ctx = canvas.getContext('2d')!;
  const stripes = 8;
  const sw = canvas.width / stripes;
  for (let i = 0; i < stripes; i++) {
    ctx.fillStyle = i % 2 === 0 ? '#a8222d' : '#f2e5d0';
    ctx.fillRect(i * sw, 0, sw, canvas.height);
  }
  // Subtle frost along upper edge
  const g = ctx.createLinearGradient(0, 0, 0, 42);
  g.addColorStop(0, 'rgba(235,245,255,0.65)');
  g.addColorStop(1, 'rgba(235,245,255,0)');
  ctx.fillStyle = g;
  ctx.fillRect(0, 0, canvas.width, 42);

  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.needsUpdate = true;
  return tex;
}

function buildChalet(
  spec: ChaletSpec,
  assets: AssetFactory,
  sharedMats: {
    stone: THREE.MeshStandardMaterial;
    snow: THREE.MeshStandardMaterial;
    darkTimber: THREE.MeshStandardMaterial;
    window: THREE.MeshStandardMaterial;
    roofTrim: THREE.MeshStandardMaterial;
    icicle: THREE.MeshPhysicalMaterial;
    wreath: THREE.MeshStandardMaterial;
    redAccent: THREE.MeshStandardMaterial;
    glowSprite: THREE.SpriteMaterial;
  }
): { mesh: THREE.Group; chimneyLocalTop?: THREE.Vector3; eaveLocalAnchor: THREE.Vector3 } {
  const g = new THREE.Group();
  const { width: w, depth: d, wallHeight: h, roofHeight: rh } = spec;

  const wallMat = new THREE.MeshStandardMaterial({
    map: assets.textures.timberColor,
    bumpMap: assets.textures.timberBump,
    bumpScale: 0.14,
    color: spec.wallTint,
    roughness: 0.86,
  });

  // 1. Chunky Stone Foundation
  const foundH = 0.72;
  const foundation = new THREE.Mesh(
    new THREE.BoxGeometry(w + 0.34, foundH, d + 0.34),
    sharedMats.stone
  );
  foundation.position.y = foundH / 2;
  foundation.castShadow = true;
  foundation.receiveShadow = true;
  g.add(foundation);

  // 2. Main Log Cabin Body
  const body = new THREE.Mesh(new THREE.BoxGeometry(w, h, d), wallMat);
  body.position.y = foundH + h / 2;
  body.castShadow = true;
  body.receiveShadow = true;
  g.add(body);

  // Protruding notched corner log ends (signature Lapland log cabin silhouette)
  const logGeoX = new THREE.CylinderGeometry(0.14, 0.14, w + 0.65, 7);
  logGeoX.rotateZ(Math.PI / 2);
  const logGeoZ = new THREE.CylinderGeometry(0.14, 0.14, d + 0.65, 7);
  logGeoZ.rotateX(Math.PI / 2);
  const logRows = Math.max(4, Math.floor(h / 0.55));
  for (let r = 0; r < logRows; r++) {
    const ly = foundH + 0.28 + r * (h / logRows);
    for (const sz of [-d / 2 + 0.08, d / 2 - 0.08]) {
      const lx = new THREE.Mesh(logGeoX, sharedMats.darkTimber);
      lx.position.set(0, ly, sz);
      g.add(lx);
    }
    for (const sx of [-w / 2 + 0.08, w / 2 - 0.08]) {
      const lz = new THREE.Mesh(logGeoZ, sharedMats.darkTimber);
      lz.position.set(sx, ly + 0.18, 0);
      g.add(lz);
    }
  }

  // 3. Steeply Pitched Gable Roof + Thick Sculpted Snow Blanket
  const roofBaseY = foundH + h;
  const overhangX = 0.85;
  const overhangZ = 0.85;

  // Triangular front & back gable walls
  const gableShape = new THREE.Shape();
  gableShape.moveTo(-w / 2, 0);
  gableShape.lineTo(w / 2, 0);
  gableShape.lineTo(0, rh);
  gableShape.closePath();

  const gableGeo = new THREE.ExtrudeGeometry(gableShape, {
    depth: d,
    bevelEnabled: false,
  });
  gableGeo.translate(0, 0, -d / 2);
  const gableMesh = new THREE.Mesh(gableGeo, wallMat);
  gableMesh.position.y = roofBaseY;
  gableMesh.castShadow = true;
  gableMesh.receiveShadow = true;
  g.add(gableMesh);

  // Sloped timber roof slabs + thick rounded snow pillows on both slopes
  const halfSpan = w / 2 + overhangX;
  const slopeLen = Math.hypot(halfSpan, rh);
  const slopeAngle = Math.atan2(rh, halfSpan);
  const roofDepth = d + overhangZ * 2;

  for (const side of [-1, 1]) {
    const timberSlab = new THREE.Mesh(
      new THREE.BoxGeometry(slopeLen + 0.2, 0.22, roofDepth),
      sharedMats.darkTimber
    );
    timberSlab.position.set(
      side * (halfSpan * 0.5 - 0.05),
      roofBaseY + rh * 0.5 + 0.04,
      0
    );
    timberSlab.rotation.z = -side * slopeAngle;
    timberSlab.castShadow = true;
    timberSlab.receiveShadow = true;
    g.add(timberSlab);

    // Thick cozy snow blanket overhanging the eaves
    const snowSlab = new THREE.Mesh(
      new THREE.BoxGeometry(slopeLen + 0.32, 0.36, roofDepth + 0.22),
      sharedMats.snow
    );
    snowSlab.position.set(
      side * (halfSpan * 0.5 - 0.02),
      roofBaseY + rh * 0.5 + 0.28,
      0
    );
    snowSlab.rotation.z = -side * slopeAngle;
    snowSlab.castShadow = true;
    snowSlab.receiveShadow = true;
    g.add(snowSlab);

    // Sparkling icicles along the lower roof eave
    const eaveX = side * (w / 2 + overhangX * 0.82);
    const eaveY = roofBaseY - 0.14;
    const icicleCount = Math.floor(roofDepth / 0.85);
    for (let i = 0; i < icicleCount; i++) {
      const iz = -roofDepth / 2 + 0.45 + i * (roofDepth / icicleCount);
      const len = 0.28 + ((i * 37) % 10) * 0.036;
      const icicle = new THREE.Mesh(
        new THREE.ConeGeometry(0.045, len, 5),
        sharedMats.icicle
      );
      icicle.rotation.x = Math.PI;
      icicle.position.set(eaveX, eaveY - len / 2, iz);
      g.add(icicle);
    }
  }

  // Snow ridge cap along roof peak
  const ridgeCap = new THREE.Mesh(
    new THREE.CylinderGeometry(0.28, 0.32, roofDepth + 0.24, 8),
    sharedMats.snow
  );
  ridgeCap.rotation.x = Math.PI / 2;
  ridgeCap.position.set(0, roofBaseY + rh + 0.28, 0);
  g.add(ridgeCap);

  // Fantasy crooked wooden spire on grand lodge
  if (spec.hasSpire) {
    const spireGroup = new THREE.Group();
    spireGroup.position.set(0, roofBaseY + rh + 0.1, -d * 0.15);

    const towerBase = new THREE.Mesh(
      new THREE.CylinderGeometry(0.72, 0.88, 1.85, 8),
      sharedMats.darkTimber
    );
    towerBase.position.y = 0.92;
    towerBase.castShadow = true;

    // Glowing lantern windows around the spire belfry
    const belfryGlow = new THREE.Mesh(
      new THREE.CylinderGeometry(0.62, 0.62, 0.68, 8),
      sharedMats.window
    );
    belfryGlow.position.y = 1.4;

    const spireCone = new THREE.Mesh(
      new THREE.ConeGeometry(1.18, 2.7, 8),
      sharedMats.roofTrim
    );
    spireCone.position.y = 3.05;
    spireCone.castShadow = true;

    const spireSnow = new THREE.Mesh(
      new THREE.ConeGeometry(1.06, 2.25, 8),
      sharedMats.snow
    );
    spireSnow.position.y = 3.35;

    spireGroup.add(towerBase, belfryGlow, spireCone, spireSnow);
    g.add(spireGroup);
  }

  // 4. Warm Glowing Leaded-Glass Windows + Snowy Sills
  const addWindow = (wx: number, wy: number, wz: number, rotY: number, ww = 1.05, wh = 1.15) => {
    const winGroup = new THREE.Group();
    winGroup.position.set(wx, wy, wz);
    winGroup.rotation.y = rotY;

    const frame = new THREE.Mesh(
      new THREE.BoxGeometry(ww + 0.18, wh + 0.18, 0.14),
      sharedMats.darkTimber
    );
    const pane = new THREE.Mesh(new THREE.PlaneGeometry(ww, wh), sharedMats.window);
    pane.position.z = 0.08;

    const sill = new THREE.Mesh(
      new THREE.BoxGeometry(ww + 0.34, 0.12, 0.28),
      sharedMats.darkTimber
    );
    sill.position.set(0, -wh / 2 - 0.08, 0.08);

    const sillSnow = new THREE.Mesh(
      new THREE.BoxGeometry(ww + 0.3, 0.11, 0.24),
      sharedMats.snow
    );
    sillSnow.position.set(0, -wh / 2 + 0.01, 0.1);

    winGroup.add(frame, pane, sill, sillSnow);
    g.add(winGroup);
  };

  // Front facade windows + heavy timber door with festive wreath & porch lantern
  const frontZ = d / 2 + 0.04;
  const winY = foundH + h * 0.54;
  addWindow(-w * 0.31, winY, frontZ, 0, 1.05, 1.12);
  addWindow(w * 0.31, winY, frontZ, 0, 1.05, 1.12);

  // Upper gable attic window (cozy golden round/arched glow)
  addWindow(0, roofBaseY + rh * 0.44, frontZ, 0, 0.92, 0.98);

  // Side windows
  addWindow(w / 2 + 0.04, winY, -d * 0.2, Math.PI / 2, 1.05, 1.08);
  addWindow(w / 2 + 0.04, winY, d * 0.22, Math.PI / 2, 1.05, 1.08);
  addWindow(-w / 2 - 0.04, winY, -d * 0.2, -Math.PI / 2, 1.05, 1.08);
  addWindow(-w / 2 - 0.04, winY, d * 0.22, -Math.PI / 2, 1.05, 1.08);

  // Timber front door + festive wreath + warm porch lantern
  const doorH = 2.05;
  const doorW = 1.08;
  const door = new THREE.Mesh(
    new THREE.BoxGeometry(doorW, doorH, 0.14),
    sharedMats.darkTimber
  );
  door.position.set(0, foundH + doorH / 2, frontZ);
  g.add(door);

  // Christmas wreath on front door
  const wreath = new THREE.Mesh(
    new THREE.TorusGeometry(0.26, 0.075, 7, 14),
    sharedMats.wreath
  );
  wreath.position.set(0, foundH + 1.38, frontZ + 0.11);
  g.add(wreath);

  const bow = new THREE.Mesh(new THREE.BoxGeometry(0.16, 0.12, 0.08), sharedMats.redAccent);
  bow.position.set(0, foundH + 1.14, frontZ + 0.14);
  g.add(bow);

  // Front porch canopy + warm hanging lantern
  const porchRoof = new THREE.Mesh(
    new THREE.BoxGeometry(2.1, 0.14, 1.15),
    sharedMats.darkTimber
  );
  porchRoof.position.set(0, foundH + doorH + 0.36, frontZ + 0.52);
  porchRoof.rotation.x = 0.24;
  porchRoof.castShadow = true;

  const porchSnow = new THREE.Mesh(
    new THREE.BoxGeometry(2.18, 0.22, 1.2),
    sharedMats.snow
  );
  porchSnow.position.set(0, foundH + doorH + 0.5, frontZ + 0.54);
  porchSnow.rotation.x = 0.24;
  g.add(porchRoof, porchSnow);

  const porchLantern = new THREE.Mesh(
    new THREE.CylinderGeometry(0.11, 0.09, 0.24, 6),
    sharedMats.window
  );
  porchLantern.position.set(0.76, foundH + doorH - 0.1, frontZ + 0.72);
  g.add(porchLantern);

  const lanternGlow = new THREE.Sprite(sharedMats.glowSprite);
  lanternGlow.position.copy(porchLantern.position);
  lanternGlow.scale.set(1.75, 1.75, 1);
  g.add(lanternGlow);

  // Soft warm snow ground-spill glow decal in front of the cottage windows
  const groundSpill = new THREE.Mesh(
    new THREE.CircleGeometry(w * 0.62, 18),
    new THREE.MeshBasicMaterial({
      map: assets.textures.softGlowSprite,
      color: '#ffae4d',
      transparent: true,
      opacity: 0.28,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
    })
  );
  groundSpill.rotation.x = -Math.PI / 2;
  groundSpill.position.set(0, 0.04, frontZ + 1.9);
  g.add(groundSpill);

  // 5. Stone Chimney
  let chimneyLocalTop: THREE.Vector3 | undefined;
  if (spec.hasChimney !== false) {
    const chH = rh + 1.35;
    const chX = w * 0.24;
    const chZ = -d * 0.18;
    const chimney = new THREE.Mesh(
      new THREE.BoxGeometry(0.95, chH, 0.95),
      sharedMats.stone
    );
    chimney.position.set(chX, roofBaseY + chH / 2 - 0.2, chZ);
    chimney.castShadow = true;

    const rim = new THREE.Mesh(
      new THREE.BoxGeometry(1.14, 0.2, 1.14),
      sharedMats.stone
    );
    rim.position.set(chX, roofBaseY + chH - 0.22, chZ);

    const chSnow = new THREE.Mesh(
      new THREE.BoxGeometry(1.12, 0.14, 1.12),
      sharedMats.snow
    );
    chSnow.position.set(chX, roofBaseY + chH - 0.08, chZ);

    g.add(chimney, rim, chSnow);
    chimneyLocalTop = new THREE.Vector3(chX, roofBaseY + chH + 0.05, chZ);
  }

  const eaveLocalAnchor = new THREE.Vector3(0, roofBaseY + 0.1, frontZ + overhangZ * 0.7);
  return { mesh: g, chimneyLocalTop, eaveLocalAnchor };
}

function buildMarketStall(
  assets: AssetFactory,
  awningTex: THREE.CanvasTexture,
  sharedMats: {
    darkTimber: THREE.MeshStandardMaterial;
    snow: THREE.MeshStandardMaterial;
    window: THREE.MeshStandardMaterial;
    glowSprite: THREE.SpriteMaterial;
  }
): THREE.Group {
  const stall = new THREE.Group();

  const counterMat = new THREE.MeshStandardMaterial({
    map: assets.textures.timberColor,
    color: '#8e5f3b',
    roughness: 0.85,
  });

  // Base booth & counter
  const counter = new THREE.Mesh(new THREE.BoxGeometry(3.4, 1.1, 1.8), counterMat);
  counter.position.y = 0.55;
  counter.castShadow = true;
  counter.receiveShadow = true;

  const counterTop = new THREE.Mesh(new THREE.BoxGeometry(3.6, 0.1, 2.05), sharedMats.darkTimber);
  counterTop.position.y = 1.12;
  stall.add(counter, counterTop);

  // Corner posts
  for (const sx of [-1.55, 1.55]) {
    for (const sz of [-0.78, 0.78]) {
      const post = new THREE.Mesh(new THREE.BoxGeometry(0.14, 2.55, 0.14), sharedMats.darkTimber);
      post.position.set(sx, 1.35, sz);
      post.castShadow = true;
      stall.add(post);
    }
  }

  // Striped festive awning with snow cap
  const awning = new THREE.Mesh(
    new THREE.BoxGeometry(3.9, 0.12, 2.65),
    new THREE.MeshStandardMaterial({ map: awningTex, roughness: 0.82 })
  );
  awning.position.set(0, 2.72, 0.1);
  awning.rotation.x = 0.22;
  awning.castShadow = true;

  const awningSnow = new THREE.Mesh(
    new THREE.BoxGeometry(3.85, 0.18, 2.2),
    sharedMats.snow
  );
  awningSnow.position.set(0, 2.86, -0.06);
  awningSnow.rotation.x = 0.22;

  // Hanging warm glowing lantern inside the cocoa stall
  const lantern = new THREE.Mesh(
    new THREE.SphereGeometry(0.14, 8, 8),
    sharedMats.window
  );
  lantern.position.set(0, 2.25, 0.35);

  const halo = new THREE.Sprite(sharedMats.glowSprite);
  halo.position.copy(lantern.position);
  halo.scale.set(2.1, 2.1, 1);

  // Cozy wooden barrels & hot cocoa urn on counter
  const barrelMat = new THREE.MeshStandardMaterial({ color: '#6b4428', roughness: 0.88 });
  const barrel = new THREE.Mesh(new THREE.CylinderGeometry(0.32, 0.34, 0.78, 10), barrelMat);
  barrel.position.set(2.1, 0.39, 0.3);
  barrel.castShadow = true;

  const urn = new THREE.Mesh(
    new THREE.CylinderGeometry(0.18, 0.2, 0.44, 10),
    new THREE.MeshStandardMaterial({ color: '#b57b3c', roughness: 0.35, metalness: 0.72 })
  );
  urn.position.set(-0.6, 1.38, 0.15);

  stall.add(awning, awningSnow, lantern, halo, barrel, urn);
  return stall;
}

function buildSnowman(snowMat: THREE.MeshStandardMaterial): THREE.Group {
  const sm = new THREE.Group();
  const base = new THREE.Mesh(new THREE.SphereGeometry(0.55, 12, 10), snowMat);
  base.position.y = 0.48;
  base.castShadow = true;

  const mid = new THREE.Mesh(new THREE.SphereGeometry(0.39, 12, 10), snowMat);
  mid.position.y = 1.18;
  mid.castShadow = true;

  const head = new THREE.Mesh(new THREE.SphereGeometry(0.26, 12, 10), snowMat);
  head.position.y = 1.72;
  head.castShadow = true;

  const carrot = new THREE.Mesh(
    new THREE.ConeGeometry(0.045, 0.26, 6),
    new THREE.MeshStandardMaterial({ color: '#ee6f24', roughness: 0.7 })
  );
  carrot.rotation.x = Math.PI / 2;
  carrot.position.set(0, 1.72, 0.31);

  const scarf = new THREE.Mesh(
    new THREE.TorusGeometry(0.24, 0.065, 6, 12),
    new THREE.MeshStandardMaterial({ color: '#b82530', roughness: 0.85 })
  );
  scarf.rotation.x = Math.PI / 2;
  scarf.position.y = 1.48;

  const hatMat = new THREE.MeshStandardMaterial({ color: '#1b2230', roughness: 0.8 });
  const brim = new THREE.Mesh(new THREE.CylinderGeometry(0.32, 0.32, 0.04, 10), hatMat);
  brim.position.y = 1.94;
  const crown = new THREE.Mesh(new THREE.CylinderGeometry(0.2, 0.22, 0.34, 10), hatMat);
  crown.position.y = 2.12;

  sm.add(base, mid, head, carrot, scarf, brim, crown);
  return sm;
}

export function createVillage(assets: AssetFactory): VillageBuildResult {
  const group = new THREE.Group();
  const chimneyTops: THREE.Vector3[] = [];
  const lightAnchors: THREE.Vector3[] = [];

  const sharedMats = {
    stone: new THREE.MeshStandardMaterial({
      map: assets.textures.stoneColor,
      bumpMap: assets.textures.stoneBump,
      bumpScale: 0.15,
      roughness: 0.9,
    }),
    snow: new THREE.MeshStandardMaterial({
      color: '#eaf4ff',
      map: assets.textures.snowColor,
      bumpMap: assets.textures.snowBump,
      bumpScale: 0.14,
      roughness: 0.66,
    }),
    darkTimber: new THREE.MeshStandardMaterial({
      map: assets.textures.timberColor,
      color: '#4f3320',
      roughness: 0.9,
    }),
    window: new THREE.MeshStandardMaterial({
      map: assets.textures.windowGlow,
      emissiveMap: assets.textures.windowGlow,
      emissive: '#ffbe61',
      emissiveIntensity: 2.35,
      roughness: 0.22,
    }),
    roofTrim: new THREE.MeshStandardMaterial({
      color: '#2b3d54',
      roughness: 0.72,
    }),
    icicle: new THREE.MeshPhysicalMaterial({
      color: '#c8ecff',
      roughness: 0.08,
      metalness: 0.05,
      transmission: 0.65,
      transparent: true,
      opacity: 0.75,
    }),
    wreath: new THREE.MeshStandardMaterial({
      color: '#1b4f2e',
      roughness: 0.9,
    }),
    redAccent: new THREE.MeshStandardMaterial({
      color: '#c62834',
      roughness: 0.6,
    }),
    glowSprite: new THREE.SpriteMaterial({
      map: assets.textures.softGlowSprite,
      color: '#ffbe62',
      transparent: true,
      opacity: 0.72,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
    }),
  };

  // 9 Stylized Fantasy Lapland Chalets framing the expanded 60m x 28m regulation rink square
  const chalets: ChaletSpec[] = [
    // Grand Santa's Workshop / Inn Lodge on the North-East square edge
    {
      x: 19.5,
      z: -24.5,
      rotY: -0.22,
      width: 9.6,
      depth: 6.8,
      wallHeight: 4.5,
      roofHeight: 4.1,
      wallTint: '#9a6842',
      hasSpire: true,
      hasChimney: true,
    },
    // North-Center Cozy Bakery Cottage
    {
      x: -4.5,
      z: -25.8,
      rotY: 0.06,
      width: 7.2,
      depth: 5.6,
      wallHeight: 3.5,
      roofHeight: 3.3,
      wallTint: '#8e3834',
      hasChimney: true,
    },
    // North-West Chalet framing the Christmas Tree
    {
      x: -22.5,
      z: -24.0,
      rotY: 0.34,
      width: 6.8,
      depth: 5.4,
      wallHeight: 3.3,
      roofHeight: 3.2,
      wallTint: '#8a6244',
      hasChimney: true,
    },
    // Far-West Timber Tavern facing the west hockey goal
    {
      x: -39.5,
      z: -4.0,
      rotY: 1.48,
      width: 7.6,
      depth: 5.8,
      wallHeight: 3.6,
      roofHeight: 3.4,
      wallTint: '#78563c',
      hasChimney: true,
    },
    // West-South Toymaker Cottage
    {
      x: -36.5,
      z: 13.5,
      rotY: 2.05,
      width: 6.6,
      depth: 5.2,
      wallHeight: 3.2,
      roofHeight: 3.1,
      wallTint: '#94433a',
      hasChimney: true,
    },
    // South-West Cozy Cabin
    {
      x: -20.0,
      z: 24.5,
      rotY: 2.82,
      width: 6.8,
      depth: 5.4,
      wallHeight: 3.2,
      roofHeight: 3.0,
      wallTint: '#845a3d',
      hasChimney: true,
    },
    // South-Center Lodge
    {
      x: -1.5,
      z: 25.5,
      rotY: 3.12,
      width: 7.2,
      depth: 5.4,
      wallHeight: 3.3,
      roofHeight: 3.1,
      wallTint: '#7f583d',
      hasChimney: true,
    },
    // East-North Craft Chalet
    {
      x: 38.5,
      z: -12.0,
      rotY: -1.18,
      width: 6.8,
      depth: 5.4,
      wallHeight: 3.4,
      roofHeight: 3.2,
      wallTint: '#8d6546',
      hasChimney: true,
    },
    // East-Center Chalet facing the east hockey goal
    {
      x: 40.5,
      z: 3.5,
      rotY: -1.62,
      width: 7.2,
      depth: 5.6,
      wallHeight: 3.4,
      roofHeight: 3.2,
      wallTint: '#913c36',
      hasChimney: true,
    },
  ];

  for (const spec of chalets) {
    const built = buildChalet(spec, assets, sharedMats);
    const groundY = getTerrainHeight(spec.x, spec.z);
    built.mesh.position.set(spec.x, groundY - 0.12, spec.z);
    built.mesh.rotation.y = spec.rotY;
    built.mesh.updateMatrixWorld(true);
    group.add(built.mesh);

    if (built.chimneyLocalTop) {
      const worldTop = built.chimneyLocalTop.clone().applyMatrix4(built.mesh.matrixWorld);
      chimneyTops.push(worldTop);
    }
    const worldAnchor = built.eaveLocalAnchor.clone().applyMatrix4(built.mesh.matrixWorld);
    lightAnchors.push(worldAnchor);
  }

  // Two Festive Market Stalls (Hot Glögi / Cocoa & Skate Rental)
  const awningTex = createAwningTexture();
  const stallA = buildMarketStall(assets, awningTex, sharedMats);
  stallA.position.set(32.5, getTerrainHeight(32.5, 15.8), 15.8);
  stallA.rotation.y = -2.25;
  group.add(stallA);

  const stallB = buildMarketStall(assets, awningTex, sharedMats);
  stallB.position.set(-31.5, getTerrainHeight(-31.5, 15.0), 15.0);
  stallB.rotation.y = 2.18;
  group.add(stallB);

  // Two Cheerful Snowmen welcoming visitors to the square
  const sm1 = buildSnowman(sharedMats.snow);
  sm1.position.set(28.2, getTerrainHeight(28.2, 18.8), 18.8);
  sm1.rotation.y = -2.4;
  group.add(sm1);

  const sm2 = buildSnowman(sharedMats.snow);
  sm2.position.set(-29.2, getTerrainHeight(-29.2, -16.8), -16.8);
  sm2.rotation.y = 0.7;
  sm2.scale.setScalar(0.92);
  group.add(sm2);

  return { group, chimneyTops, lightAnchors };
}
