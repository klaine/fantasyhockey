import * as THREE from 'three';
import type { AssetFactory } from '../core/AssetFactory';
import { getTerrainHeight } from './Terrain';

export interface VillageBuildResult {
  group: THREE.Group;
  chimneyTops: THREE.Vector3[];
  lightAnchors: THREE.Vector3[];
  steamSources: THREE.Vector3[];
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

interface InstanceBuckets {
  logs: THREE.Matrix4[];
  icicles: THREE.Matrix4[];
  winFrames: THREE.Matrix4[];
  winPanes: THREE.Matrix4[];
  winSills: THREE.Matrix4[];
  winSillSnows: THREE.Matrix4[];
  firewood: THREE.Matrix4[];
}

function createAwningTexture(): THREE.CanvasTexture {
  const canvas = document.createElement('canvas');
  canvas.width = 256;
  canvas.height = 128;
  const ctx = canvas.getContext('2d')!;
  const stripes = 8;
  const sw = canvas.width / stripes;
  for (let i = 0; i < stripes; i++) {
    ctx.fillStyle = i % 2 === 0 ? '#8c222a' : '#dfd2bc';
    ctx.fillRect(i * sw, 0, sw, canvas.height);
  }
  const g = ctx.createLinearGradient(0, 0, 0, 48);
  g.addColorStop(0, 'rgba(228,238,250,0.72)');
  g.addColorStop(1, 'rgba(228,238,250,0)');
  ctx.fillStyle = g;
  ctx.fillRect(0, 0, canvas.width, 48);

  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.needsUpdate = true;
  return tex;
}

/**
 * Creates an organically sculpted uneven snowdrift slab for chalet roofs
 * (replaces flat rigid rectangular snow blocks).
 */
function createSculptedRoofSnowGeometry(width: number, thickness: number, depth: number, seed: number): THREE.BufferGeometry {
  const geo = new THREE.BoxGeometry(width, thickness, depth, 8, 2, 10);
  const pos = geo.attributes.position;
  for (let i = 0; i < pos.count; i++) {
    const x = pos.getX(i);
    const y = pos.getY(i);
    const z = pos.getZ(i);
    const nx = x / (width * 0.5); // -1..1
    const nz = z / (depth * 0.5); // -1..1
    const edgeSoften = (1.0 - nx * nx * 0.35) * (1.0 - nz * nz * 0.25);

    if (y > 0) {
      const drift =
        Math.sin(x * 1.15 + seed) * Math.cos(z * 0.85 - seed) * 0.11 +
        Math.cos(x * 2.1 - z * 1.6 + seed * 1.7) * 0.05;
      pos.setY(i, y * (0.78 + edgeSoften * 0.45) + drift);
    } else {
      // Slightly uneven snow lip overhanging the shingles
      const droop = Math.sin(z * 1.8 + seed) * 0.04;
      pos.setY(i, y + droop);
    }
  }
  geo.computeVertexNormals();
  return geo;
}

function pushLocalMatrix(
  target: THREE.Matrix4[],
  parentWorld: THREE.Matrix4,
  pos: THREE.Vector3,
  euler: THREE.Euler,
  scale: THREE.Vector3
): void {
  const local = new THREE.Matrix4().compose(
    pos,
    new THREE.Quaternion().setFromEuler(euler),
    scale
  );
  target.push(new THREE.Matrix4().multiplyMatrices(parentWorld, local));
}

function buildChalet(
  spec: ChaletSpec,
  seed: number,
  worldMatrix: THREE.Matrix4,
  buckets: InstanceBuckets,
  assets: AssetFactory,
  sharedMats: {
    stone: THREE.MeshStandardMaterial;
    snow: THREE.MeshStandardMaterial;
    shingle: THREE.MeshStandardMaterial;
    darkTimber: THREE.MeshStandardMaterial;
    window: THREE.MeshPhysicalMaterial;
    roofTrim: THREE.MeshStandardMaterial;
    wreath: THREE.MeshStandardMaterial;
    redAccent: THREE.MeshStandardMaterial;
    glowSprite: THREE.SpriteMaterial;
    groundSpill: THREE.MeshBasicMaterial;
  }
): { mesh: THREE.Group; chimneyLocalTop?: THREE.Vector3; eaveLocalAnchor: THREE.Vector3 } {
  const g = new THREE.Group();
  const { width: w, depth: d, wallHeight: h, roofHeight: rh } = spec;

  const wallMat = new THREE.MeshStandardMaterial({
    map: assets.textures.timberColor,
    normalMap: assets.textures.timberNormal,
    normalScale: new THREE.Vector2(1.3, 1.3),
    roughnessMap: assets.textures.timberRoughness,
    color: spec.wallTint,
    roughness: 0.88,
  });

  // 1. Chunky Fieldstone Foundation with corbeled sill lip
  const foundH = 0.78;
  const foundation = new THREE.Mesh(
    new THREE.BoxGeometry(w + 0.38, foundH, d + 0.38),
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

  // Protruding notched corner logs batched into a single InstancedMesh across all chalets
  const logRows = Math.max(4, Math.floor(h / 0.56));
  const rotLogX = new THREE.Euler(0, 0, Math.PI / 2);
  const rotLogZ = new THREE.Euler(Math.PI / 2, 0, 0);
  for (let r = 0; r < logRows; r++) {
    const ly = foundH + 0.28 + r * (h / logRows);
    for (const sz of [-d / 2 + 0.08, d / 2 - 0.08]) {
      pushLocalMatrix(
        buckets.logs,
        worldMatrix,
        new THREE.Vector3(0, ly, sz),
        rotLogX,
        new THREE.Vector3(1, w + 0.72, 1)
      );
    }
    for (const sx of [-w / 2 + 0.08, w / 2 - 0.08]) {
      pushLocalMatrix(
        buckets.logs,
        worldMatrix,
        new THREE.Vector3(sx, ly + 0.18, 0),
        rotLogZ,
        new THREE.Vector3(1, d + 0.72, 1)
      );
    }
  }

  // 3. Steeply Pitched Gable Roof with Dark Slate Shingles + Sculpted Uneven Snow Blanket
  const roofBaseY = foundH + h;
  const overhangX = 0.92;
  const overhangZ = 0.95;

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

  const halfSpan = w / 2 + overhangX;
  const slopeLen = Math.hypot(halfSpan, rh);
  const slopeAngle = Math.atan2(rh, halfSpan);
  const roofDepth = d + overhangZ * 2;
  const icicleRot = new THREE.Euler(Math.PI, 0, 0);

  for (const side of [-1, 1]) {
    // Weathered dark shingle roof deck visible along the overhanging eaves
    const shingleSlab = new THREE.Mesh(
      new THREE.BoxGeometry(slopeLen + 0.25, 0.22, roofDepth),
      sharedMats.shingle
    );
    shingleSlab.position.set(
      side * (halfSpan * 0.5 - 0.04),
      roofBaseY + rh * 0.5 + 0.04,
      0
    );
    shingleSlab.rotation.z = -side * slopeAngle;
    shingleSlab.castShadow = true;
    shingleSlab.receiveShadow = true;
    g.add(shingleSlab);

    // Sculpted uneven snow blanket recessed slightly back from the lowest shingle lip so dark roof shingles peek out!
    const snowGeo = createSculptedRoofSnowGeometry(
      slopeLen * 0.94,
      0.34,
      roofDepth * 0.97,
      seed + side * 2.1
    );
    const snowSlab = new THREE.Mesh(snowGeo, sharedMats.snow);
    snowSlab.position.set(
      side * (halfSpan * 0.46),
      roofBaseY + rh * 0.53 + 0.25,
      0
    );
    snowSlab.rotation.z = -side * slopeAngle;
    snowSlab.castShadow = true;
    snowSlab.receiveShadow = true;
    g.add(snowSlab);

    // Carved dark timber bargeboards framing the front & back roof gable edges
    for (const gz of [-roofDepth / 2 + 0.08, roofDepth / 2 - 0.08]) {
      const barge = new THREE.Mesh(
        new THREE.BoxGeometry(slopeLen + 0.35, 0.28, 0.14),
        sharedMats.darkTimber
      );
      barge.position.set(
        side * (halfSpan * 0.5 - 0.04),
        roofBaseY + rh * 0.5 - 0.04,
        gz
      );
      barge.rotation.z = -side * slopeAngle;
      g.add(barge);
    }

    // Sparkling frosted icicles along the lower roof eave
    const eaveX = side * (w / 2 + overhangX * 0.86);
    const eaveY = roofBaseY - 0.16;
    const icicleCount = Math.floor(roofDepth / 0.95);
    for (let i = 0; i < icicleCount; i++) {
      const iz = -roofDepth / 2 + 0.45 + i * (roofDepth / icicleCount);
      const len = 0.26 + ((i * 37) % 10) * 0.036;
      pushLocalMatrix(
        buckets.icicles,
        worldMatrix,
        new THREE.Vector3(eaveX, eaveY - len / 2, iz),
        icicleRot,
        new THREE.Vector3(1, len, 1)
      );
    }
  }

  // Timber ridge beam + organic snow crest along roof peak
  const ridgeBeam = new THREE.Mesh(
    new THREE.BoxGeometry(0.24, 0.28, roofDepth + 0.48),
    sharedMats.darkTimber
  );
  ridgeBeam.position.set(0, roofBaseY + rh + 0.08, 0);
  g.add(ridgeBeam);

  const ridgeSnowGeo = createSculptedRoofSnowGeometry(0.62, 0.26, roofDepth + 0.12, seed + 5.4);
  const ridgeSnow = new THREE.Mesh(ridgeSnowGeo, sharedMats.snow);
  ridgeSnow.position.set(0, roofBaseY + rh + 0.28, 0);
  g.add(ridgeSnow);

  // Fantasy wooden turret / spire on the grand workshop lodge
  if (spec.hasSpire) {
    const spireGroup = new THREE.Group();
    spireGroup.position.set(0, roofBaseY + rh + 0.1, -d * 0.15);

    const towerBase = new THREE.Mesh(
      new THREE.CylinderGeometry(0.74, 0.92, 1.9, 8),
      sharedMats.darkTimber
    );
    towerBase.position.y = 0.95;
    towerBase.castShadow = true;

    const belfryGlow = new THREE.Mesh(
      new THREE.CylinderGeometry(0.64, 0.64, 0.68, 8),
      sharedMats.window
    );
    belfryGlow.position.y = 1.42;

    const spireCone = new THREE.Mesh(
      new THREE.ConeGeometry(1.22, 2.8, 8),
      sharedMats.shingle
    );
    spireCone.position.y = 3.1;
    spireCone.castShadow = true;

    const spireSnow = new THREE.Mesh(
      new THREE.ConeGeometry(1.04, 2.15, 8),
      sharedMats.snow
    );
    spireSnow.position.y = 3.45;

    spireGroup.add(towerBase, belfryGlow, spireCone, spireSnow);
    g.add(spireGroup);
  }

  // 4. Deep Recessed Reflective Windows + Snowy Sills (batched via InstancedMesh)
  const addWindow = (wx: number, wy: number, wz: number, rotY: number, ww = 1.05, wh = 1.15) => {
    const winWorld = new THREE.Matrix4().multiplyMatrices(
      worldMatrix,
      new THREE.Matrix4().compose(
        new THREE.Vector3(wx, wy, wz),
        new THREE.Quaternion().setFromEuler(new THREE.Euler(0, rotY, 0)),
        new THREE.Vector3(1, 1, 1)
      )
    );
    const idRot = new THREE.Euler(0, 0, 0);

    // Deeper timber casing for architectural relief
    pushLocalMatrix(
      buckets.winFrames,
      winWorld,
      new THREE.Vector3(0, 0, 0.02),
      idRot,
      new THREE.Vector3(ww + 0.24, wh + 0.24, 0.22)
    );
    pushLocalMatrix(
      buckets.winPanes,
      winWorld,
      new THREE.Vector3(0, 0, 0.135),
      idRot,
      new THREE.Vector3(ww, wh, 1)
    );
    pushLocalMatrix(
      buckets.winSills,
      winWorld,
      new THREE.Vector3(0, -wh / 2 - 0.1, 0.12),
      idRot,
      new THREE.Vector3(ww + 0.4, 0.13, 0.34)
    );
    pushLocalMatrix(
      buckets.winSillSnows,
      winWorld,
      new THREE.Vector3(0, -wh / 2 - 0.01, 0.15),
      idRot,
      new THREE.Vector3(ww + 0.34, 0.1, 0.28)
    );
  };

  const frontZ = d / 2 + 0.04;
  const winY = foundH + h * 0.54;
  addWindow(-w * 0.31, winY, frontZ, 0, 1.05, 1.12);
  addWindow(w * 0.31, winY, frontZ, 0, 1.05, 1.12);
  addWindow(0, roofBaseY + rh * 0.44, frontZ, 0, 0.92, 0.98);
  addWindow(w / 2 + 0.04, winY, -d * 0.2, Math.PI / 2, 1.05, 1.08);
  addWindow(w / 2 + 0.04, winY, d * 0.22, Math.PI / 2, 1.05, 1.08);
  addWindow(-w / 2 - 0.04, winY, -d * 0.2, -Math.PI / 2, 1.05, 1.08);
  addWindow(-w / 2 - 0.04, winY, d * 0.22, -Math.PI / 2, 1.05, 1.08);

  // Heavy Timber Front Door + Festive Wreath + Timber Porch with Knee Braces & Steps
  const doorH = 2.08;
  const doorW = 1.1;
  const doorFrame = new THREE.Mesh(
    new THREE.BoxGeometry(doorW + 0.26, doorH + 0.18, 0.2),
    sharedMats.darkTimber
  );
  doorFrame.position.set(0, foundH + doorH / 2 + 0.04, frontZ + 0.02);
  g.add(doorFrame);

  const door = new THREE.Mesh(
    new THREE.BoxGeometry(doorW, doorH, 0.14),
    wallMat
  );
  door.position.set(0, foundH + doorH / 2, frontZ + 0.06);
  g.add(door);

  // Stone porch steps leading down to the snow
  const step1 = new THREE.Mesh(new THREE.BoxGeometry(2.0, 0.38, 1.2), sharedMats.stone);
  step1.position.set(0, 0.58, frontZ + 0.65);
  step1.receiveShadow = true;
  const step2 = new THREE.Mesh(new THREE.BoxGeometry(2.2, 0.34, 1.65), sharedMats.stone);
  step2.position.set(0, 0.22, frontZ + 0.82);
  step2.receiveShadow = true;
  g.add(step1, step2);

  const wreath = new THREE.Mesh(
    new THREE.TorusGeometry(0.26, 0.075, 7, 14),
    sharedMats.wreath
  );
  wreath.position.set(0, foundH + 1.4, frontZ + 0.16);
  g.add(wreath);

  const bow = new THREE.Mesh(new THREE.BoxGeometry(0.16, 0.12, 0.08), sharedMats.redAccent);
  bow.position.set(0, foundH + 1.16, frontZ + 0.19);
  g.add(bow);

  // Porch canopy + diagonal timber knee braces + sculpted snow cap
  const porchRoof = new THREE.Mesh(
    new THREE.BoxGeometry(2.35, 0.14, 1.35),
    sharedMats.shingle
  );
  porchRoof.position.set(0, foundH + doorH + 0.4, frontZ + 0.6);
  porchRoof.rotation.x = 0.24;
  porchRoof.castShadow = true;

  const porchSnowGeo = createSculptedRoofSnowGeometry(2.3, 0.2, 1.25, seed + 8.2);
  const porchSnow = new THREE.Mesh(porchSnowGeo, sharedMats.snow);
  porchSnow.position.set(0, foundH + doorH + 0.54, frontZ + 0.6);
  porchSnow.rotation.x = 0.24;

  // Porch support posts + angled knee braces
  for (const sx of [-0.98, 0.98]) {
    const post = new THREE.Mesh(new THREE.BoxGeometry(0.13, 2.25, 0.13), sharedMats.darkTimber);
    post.position.set(sx, foundH + 1.12, frontZ + 1.12);
    post.castShadow = true;
    const brace = new THREE.Mesh(new THREE.BoxGeometry(0.09, 0.62, 0.09), sharedMats.darkTimber);
    brace.position.set(sx, foundH + doorH - 0.04, frontZ + 0.9);
    brace.rotation.x = 0.72;
    g.add(post, brace);
  }
  g.add(porchRoof, porchSnow);

  // Stacked firewood pile tucked neatly beside the porch (batched via InstancedMesh)
  const fwRot = new THREE.Euler(0, 0, Math.PI / 2);
  for (let row = 0; row < 3; row++) {
    const cols = 4 - row;
    for (let c = 0; c < cols; c++) {
      const fx = w * 0.32 + (c - (cols - 1) * 0.5) * 0.19;
      const fy = foundH + 0.1 + row * 0.15;
      pushLocalMatrix(
        buckets.firewood,
        worldMatrix,
        new THREE.Vector3(fx, fy, frontZ + 0.34),
        fwRot,
        new THREE.Vector3(0.085, 0.56, 0.085)
      );
    }
  }

  const porchLantern = new THREE.Mesh(
    new THREE.CylinderGeometry(0.11, 0.09, 0.24, 6),
    sharedMats.window
  );
  porchLantern.position.set(0.76, foundH + doorH - 0.12, frontZ + 0.85);
  g.add(porchLantern);

  const lanternGlow = new THREE.Sprite(sharedMats.glowSprite);
  lanternGlow.position.copy(porchLantern.position);
  lanternGlow.scale.set(1.65, 1.65, 1);
  g.add(lanternGlow);

  const groundSpill = new THREE.Mesh(
    new THREE.CircleGeometry(w * 0.62, 18),
    sharedMats.groundSpill
  );
  groundSpill.rotation.x = -Math.PI / 2;
  groundSpill.position.set(0, 0.04, frontZ + 1.9);
  g.add(groundSpill);

  // 5. Stone Chimney with corbeled crown
  let chimneyLocalTop: THREE.Vector3 | undefined;
  if (spec.hasChimney !== false) {
    const chH = rh + 1.45;
    const chX = w * 0.24;
    const chZ = -d * 0.18;
    const chimney = new THREE.Mesh(
      new THREE.BoxGeometry(0.98, chH, 0.98),
      sharedMats.stone
    );
    chimney.position.set(chX, roofBaseY + chH / 2 - 0.2, chZ);
    chimney.castShadow = true;

    const rim = new THREE.Mesh(
      new THREE.BoxGeometry(1.18, 0.22, 1.18),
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

  const eaveLocalAnchor = new THREE.Vector3(0, roofBaseY + 0.1, frontZ + overhangZ * 0.72);
  return { mesh: g, chimneyLocalTop, eaveLocalAnchor };
}

/**
 * Authentic Finnish Lapland slanted split-rail pine fence ("riukuaita")
 */
function buildLaplandFenceSegment(
  pStart: THREE.Vector3,
  pEnd: THREE.Vector3,
  timberMat: THREE.MeshStandardMaterial,
  snowMat: THREE.MeshStandardMaterial
): THREE.Group {
  const fence = new THREE.Group();
  const dir = new THREE.Vector3().subVectors(pEnd, pStart);
  const length = dir.length();
  const segments = Math.max(2, Math.round(length / 2.2));
  const yaw = Math.atan2(dir.x, dir.z);

  const postGeo = new THREE.CylinderGeometry(0.055, 0.07, 1.32, 6);
  const railGeo = new THREE.CylinderGeometry(0.042, 0.05, 2.85, 6);
  railGeo.rotateX(Math.PI / 2);

  for (let i = 0; i <= segments; i++) {
    const t = i / segments;
    const x = THREE.MathUtils.lerp(pStart.x, pEnd.x, t);
    const z = THREE.MathUtils.lerp(pStart.z, pEnd.z, t);
    const y = getTerrainHeight(x, z);

    // Paired slanted upright stakes
    for (const side of [-0.07, 0.07]) {
      const stake = new THREE.Mesh(postGeo, timberMat);
      stake.position.set(
        x + Math.cos(yaw) * side,
        y + 0.62,
        z - Math.sin(yaw) * side
      );
      stake.rotation.z = side * 0.6;
      stake.castShadow = true;
      fence.add(stake);
    }

    // Slanted diagonal pine rails between stakes
    if (i < segments) {
      const tMid = (i + 0.5) / segments;
      const mx = THREE.MathUtils.lerp(pStart.x, pEnd.x, tMid);
      const mz = THREE.MathUtils.lerp(pStart.z, pEnd.z, tMid);
      const my = getTerrainHeight(mx, mz);

      for (const rowY of [0.46, 0.84]) {
        const rail = new THREE.Mesh(railGeo, timberMat);
        rail.position.set(mx, my + rowY, mz);
        rail.rotation.order = 'YXZ';
        rail.rotation.y = yaw;
        rail.rotation.x = 0.24; // signature Lapland diagonal slant!
        rail.castShadow = true;
        fence.add(rail);
      }

      // Thin snow crest dusted along the upper rail
      const railSnow = new THREE.Mesh(
        new THREE.BoxGeometry(0.08, 0.06, 2.35),
        snowMat
      );
      railSnow.position.set(mx, my + 0.91, mz);
      railSnow.rotation.order = 'YXZ';
      railSnow.rotation.y = yaw;
      railSnow.rotation.x = 0.24;
      fence.add(railSnow);
    }
  }

  return fence;
}

function buildMarketStall(
  assets: AssetFactory,
  awningTex: THREE.CanvasTexture,
  sharedMats: {
    darkTimber: THREE.MeshStandardMaterial;
    snow: THREE.MeshStandardMaterial;
    window: THREE.MeshPhysicalMaterial;
    glowSprite: THREE.SpriteMaterial;
  }
): THREE.Group {
  const stall = new THREE.Group();

  const counterMat = new THREE.MeshStandardMaterial({
    map: assets.textures.timberColor,
    normalMap: assets.textures.timberNormal,
    roughnessMap: assets.textures.timberRoughness,
    color: '#845736',
    roughness: 0.86,
  });

  const counter = new THREE.Mesh(new THREE.BoxGeometry(3.4, 1.1, 1.8), counterMat);
  counter.position.y = 0.55;
  counter.castShadow = true;
  counter.receiveShadow = true;

  const counterTop = new THREE.Mesh(new THREE.BoxGeometry(3.6, 0.1, 2.05), sharedMats.darkTimber);
  counterTop.position.y = 1.12;
  stall.add(counter, counterTop);

  for (const sx of [-1.55, 1.55]) {
    for (const sz of [-0.78, 0.78]) {
      const post = new THREE.Mesh(new THREE.BoxGeometry(0.14, 2.55, 0.14), sharedMats.darkTimber);
      post.position.set(sx, 1.35, sz);
      post.castShadow = true;
      stall.add(post);
    }
  }

  const awning = new THREE.Mesh(
    new THREE.BoxGeometry(3.9, 0.12, 2.65),
    new THREE.MeshStandardMaterial({ map: awningTex, roughness: 0.85 })
  );
  awning.position.set(0, 2.72, 0.1);
  awning.rotation.x = 0.22;
  awning.castShadow = true;

  const awningSnow = new THREE.Mesh(
    createSculptedRoofSnowGeometry(3.82, 0.18, 2.15, 3.1),
    sharedMats.snow
  );
  awningSnow.position.set(0, 2.86, -0.06);
  awningSnow.rotation.x = 0.22;

  const lantern = new THREE.Mesh(
    new THREE.SphereGeometry(0.14, 8, 8),
    sharedMats.window
  );
  lantern.position.set(0, 2.25, 0.35);

  const halo = new THREE.Sprite(sharedMats.glowSprite);
  halo.position.copy(lantern.position);
  halo.scale.set(2.0, 2.0, 1);

  const barrelMat = new THREE.MeshStandardMaterial({
    map: assets.textures.timberColor,
    normalMap: assets.textures.timberNormal,
    color: '#6b4428',
    roughness: 0.88,
  });
  const barrel = new THREE.Mesh(new THREE.CylinderGeometry(0.32, 0.34, 0.78, 12), barrelMat);
  barrel.position.set(2.1, 0.39, 0.3);
  barrel.castShadow = true;

  const urn = new THREE.Mesh(
    new THREE.CylinderGeometry(0.18, 0.2, 0.44, 12),
    new THREE.MeshStandardMaterial({ color: '#c48a44', roughness: 0.24, metalness: 0.86 })
  );
  urn.position.set(-0.6, 1.38, 0.15);

  stall.add(awning, awningSnow, lantern, halo, barrel, urn);
  return stall;
}

function createLumpySnowballGeometry(radius: number, seed: number): THREE.BufferGeometry {
  const geo = new THREE.IcosahedronGeometry(radius, 2);
  const pos = geo.attributes.position;
  for (let i = 0; i < pos.count; i++) {
    const x = pos.getX(i);
    const y = pos.getY(i);
    const z = pos.getZ(i);
    const bump =
      1.0 +
      Math.sin(x * 7.0 + seed) * 0.055 +
      Math.cos(y * 8.0 - z * 6.0 + seed) * 0.045;
    pos.setXYZ(i, x * bump, y * bump * 0.94, z * bump);
  }
  geo.computeVertexNormals();
  return geo;
}

function buildSnowman(snowMat: THREE.MeshStandardMaterial, twigMat: THREE.MeshStandardMaterial): THREE.Group {
  const sm = new THREE.Group();
  const base = new THREE.Mesh(createLumpySnowballGeometry(0.54, 1.1), snowMat);
  base.position.y = 0.46;
  base.castShadow = true;

  const mid = new THREE.Mesh(createLumpySnowballGeometry(0.38, 2.3), snowMat);
  mid.position.y = 1.14;
  mid.castShadow = true;

  const head = new THREE.Mesh(createLumpySnowballGeometry(0.25, 3.7), snowMat);
  head.position.y = 1.66;
  head.castShadow = true;

  // Natural birch twig arms
  for (const side of [-1, 1]) {
    const arm = new THREE.Mesh(new THREE.CylinderGeometry(0.018, 0.028, 0.65, 5), twigMat);
    arm.position.set(side * 0.54, 1.24, 0.04);
    arm.rotation.z = side * -1.18;
    arm.rotation.y = side * 0.25;
    sm.add(arm);
  }

  const carrot = new THREE.Mesh(
    new THREE.ConeGeometry(0.038, 0.22, 6),
    new THREE.MeshStandardMaterial({ color: '#d45d1e', roughness: 0.78 })
  );
  carrot.rotation.x = Math.PI / 2;
  carrot.position.set(0, 1.66, 0.28);

  const scarf = new THREE.Mesh(
    new THREE.TorusGeometry(0.23, 0.06, 7, 14),
    new THREE.MeshStandardMaterial({ color: '#9c222c', roughness: 0.92 })
  );
  scarf.rotation.x = Math.PI / 2;
  scarf.position.y = 1.44;

  const hatMat = new THREE.MeshStandardMaterial({ color: '#1b2029', roughness: 0.88 });
  const brim = new THREE.Mesh(new THREE.CylinderGeometry(0.3, 0.3, 0.038, 12), hatMat);
  brim.position.y = 1.88;
  const crown = new THREE.Mesh(new THREE.CylinderGeometry(0.19, 0.21, 0.32, 12), hatMat);
  crown.position.y = 2.05;

  sm.add(base, mid, head, carrot, scarf, brim, crown);
  return sm;
}

function buildSquareBench(
  timberMat: THREE.MeshStandardMaterial,
  snowMat: THREE.MeshStandardMaterial,
  ironMat: THREE.MeshStandardMaterial
): THREE.Group {
  const bench = new THREE.Group();

  for (const sx of [-0.95, 0.95]) {
    const legFront = new THREE.Mesh(new THREE.BoxGeometry(0.08, 0.48, 0.08), ironMat);
    legFront.position.set(sx, 0.24, 0.22);
    const legBack = new THREE.Mesh(new THREE.BoxGeometry(0.08, 0.92, 0.08), ironMat);
    legBack.position.set(sx, 0.46, -0.24);
    const armrest = new THREE.Mesh(new THREE.BoxGeometry(0.09, 0.06, 0.52), ironMat);
    armrest.position.set(sx, 0.64, -0.01);
    bench.add(legFront, legBack, armrest);
  }

  const seat = new THREE.Mesh(new THREE.BoxGeometry(2.2, 0.08, 0.52), timberMat);
  seat.position.set(0, 0.48, 0.0);
  seat.castShadow = true;
  seat.receiveShadow = true;

  const back = new THREE.Mesh(new THREE.BoxGeometry(2.2, 0.34, 0.07), timberMat);
  back.position.set(0, 0.78, -0.24);
  back.rotation.x = -0.14;
  back.castShadow = true;

  const topSnow = new THREE.Mesh(new THREE.BoxGeometry(2.16, 0.08, 0.13), snowMat);
  topSnow.position.set(0, 0.96, -0.26);

  const seatSnow = new THREE.Mesh(new THREE.BoxGeometry(0.68, 0.06, 0.36), snowMat);
  seatSnow.position.set(-0.62, 0.54, 0.02);

  bench.add(seat, back, topSnow, seatSnow);
  return bench;
}

function makeInstanced(
  geo: THREE.BufferGeometry,
  mat: THREE.Material,
  matrices: THREE.Matrix4[]
): THREE.InstancedMesh {
  const inst = new THREE.InstancedMesh(geo, mat, matrices.length);
  for (let i = 0; i < matrices.length; i++) {
    inst.setMatrixAt(i, matrices[i]);
  }
  inst.instanceMatrix.needsUpdate = true;
  return inst;
}

export function createVillage(assets: AssetFactory): VillageBuildResult {
  const group = new THREE.Group();
  const chimneyTops: THREE.Vector3[] = [];
  const lightAnchors: THREE.Vector3[] = [];
  const steamSources: THREE.Vector3[] = [];

  const buckets: InstanceBuckets = {
    logs: [],
    icicles: [],
    winFrames: [],
    winPanes: [],
    winSills: [],
    winSillSnows: [],
    firewood: [],
  };

  const sharedMats = {
    stone: new THREE.MeshStandardMaterial({
      map: assets.textures.stoneColor,
      normalMap: assets.textures.stoneNormal,
      normalScale: new THREE.Vector2(1.4, 1.4),
      roughness: 0.88,
    }),
    snow: new THREE.MeshStandardMaterial({
      color: '#e8f1fb',
      map: assets.textures.snowColor,
      normalMap: assets.textures.snowNormal,
      normalScale: new THREE.Vector2(0.35, 0.35),
      roughnessMap: assets.textures.snowRoughness,
      roughness: 0.76,
    }),
    shingle: new THREE.MeshStandardMaterial({
      map: assets.textures.shingleColor,
      normalMap: assets.textures.shingleNormal,
      normalScale: new THREE.Vector2(1.3, 1.3),
      roughness: 0.78,
      metalness: 0.08,
    }),
    darkTimber: new THREE.MeshStandardMaterial({
      map: assets.textures.timberColor,
      normalMap: assets.textures.timberNormal,
      normalScale: new THREE.Vector2(1.1, 1.1),
      color: '#462d1c',
      roughness: 0.9,
    }),
    // Glossy clearcoat glass over warm curtained interior glow (catches sky reflections!)
    window: new THREE.MeshPhysicalMaterial({
      map: assets.textures.windowGlow,
      emissiveMap: assets.textures.windowGlow,
      emissive: '#ffb654',
      emissiveIntensity: 1.85,
      roughness: 0.08,
      metalness: 0.12,
      clearcoat: 1.0,
      clearcoatRoughness: 0.08,
      reflectivity: 0.95,
    }),
    roofTrim: new THREE.MeshStandardMaterial({
      color: '#253347',
      roughness: 0.74,
    }),
    wreath: new THREE.MeshStandardMaterial({
      map: assets.textures.pineNeedleColor,
      normalMap: assets.textures.pineNeedleNormal,
      color: '#215435',
      roughness: 0.9,
    }),
    redAccent: new THREE.MeshStandardMaterial({
      color: '#a8222d',
      roughness: 0.65,
    }),
    glowSprite: new THREE.SpriteMaterial({
      map: assets.textures.softGlowSprite,
      color: '#ffba5c',
      transparent: true,
      opacity: 0.65,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
    }),
    groundSpill: new THREE.MeshBasicMaterial({
      map: assets.textures.softGlowSprite,
      color: '#ffaa44',
      transparent: true,
      opacity: 0.24,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
    }),
  };

  const icicleMat = new THREE.MeshPhysicalMaterial({
    color: '#c8ecff',
    roughness: 0.08,
    metalness: 0.05,
    clearcoat: 0.95,
    clearcoatRoughness: 0.06,
    reflectivity: 0.95,
    envMapIntensity: 1.1,
    transparent: true,
    opacity: 0.72,
  });

  const firewoodMat = new THREE.MeshStandardMaterial({
    map: assets.textures.timberColor,
    normalMap: assets.textures.timberNormal,
    color: '#8f643e',
    roughness: 0.92,
  });

  const chalets: ChaletSpec[] = [
    {
      x: 19.5,
      z: -24.5,
      rotY: -0.22,
      width: 9.6,
      depth: 6.8,
      wallHeight: 4.5,
      roofHeight: 4.1,
      wallTint: '#8a5d3b',
      hasSpire: true,
      hasChimney: true,
    },
    {
      x: -4.5,
      z: -25.8,
      rotY: 0.06,
      width: 7.2,
      depth: 5.6,
      wallHeight: 3.5,
      roofHeight: 3.3,
      wallTint: '#7f322e',
      hasChimney: true,
    },
    {
      x: -22.5,
      z: -24.0,
      rotY: 0.34,
      width: 6.8,
      depth: 5.4,
      wallHeight: 3.3,
      roofHeight: 3.2,
      wallTint: '#7d593e',
      hasChimney: true,
    },
    {
      x: -39.5,
      z: -4.0,
      rotY: 1.48,
      width: 7.6,
      depth: 5.8,
      wallHeight: 3.6,
      roofHeight: 3.4,
      wallTint: '#6c4d36',
      hasChimney: true,
    },
    {
      x: -36.5,
      z: 13.5,
      rotY: 2.05,
      width: 6.6,
      depth: 5.2,
      wallHeight: 3.2,
      roofHeight: 3.1,
      wallTint: '#843b33',
      hasChimney: true,
    },
    {
      x: -20.0,
      z: 24.5,
      rotY: 2.82,
      width: 6.8,
      depth: 5.4,
      wallHeight: 3.2,
      roofHeight: 3.0,
      wallTint: '#765137',
      hasChimney: true,
    },
    {
      x: -1.5,
      z: 25.5,
      rotY: 3.12,
      width: 7.2,
      depth: 5.4,
      wallHeight: 3.3,
      roofHeight: 3.1,
      wallTint: '#724f37',
      hasChimney: true,
    },
    {
      x: 38.5,
      z: -12.0,
      rotY: -1.18,
      width: 6.8,
      depth: 5.4,
      wallHeight: 3.4,
      roofHeight: 3.2,
      wallTint: '#7e5a3e',
      hasChimney: true,
    },
    {
      x: 40.5,
      z: 3.5,
      rotY: -1.62,
      width: 7.2,
      depth: 5.6,
      wallHeight: 3.4,
      roofHeight: 3.2,
      wallTint: '#823630',
      hasChimney: true,
    },
  ];

  chalets.forEach((spec, idx) => {
    const groundY = getTerrainHeight(spec.x, spec.z);
    const worldMatrix = new THREE.Matrix4().compose(
      new THREE.Vector3(spec.x, groundY - 0.14, spec.z),
      new THREE.Quaternion().setFromEuler(new THREE.Euler(0, spec.rotY, 0)),
      new THREE.Vector3(1, 1, 1)
    );

    const built = buildChalet(spec, idx * 1.9 + 0.7, worldMatrix, buckets, assets, sharedMats);
    built.mesh.position.set(spec.x, groundY - 0.14, spec.z);
    built.mesh.rotation.y = spec.rotY;
    built.mesh.updateMatrixWorld(true);
    group.add(built.mesh);

    if (built.chimneyLocalTop) {
      chimneyTops.push(built.chimneyLocalTop.clone().applyMatrix4(worldMatrix));
    }
    lightAnchors.push(built.eaveLocalAnchor.clone().applyMatrix4(worldMatrix));
  });

  // Commit all batched chalet sub-elements in just 7 InstancedMesh draw calls
  group.add(
    makeInstanced(new THREE.CylinderGeometry(0.14, 0.14, 1, 7), sharedMats.darkTimber, buckets.logs),
    makeInstanced(new THREE.ConeGeometry(0.045, 1, 5), icicleMat, buckets.icicles),
    makeInstanced(new THREE.BoxGeometry(1, 1, 1), sharedMats.darkTimber, buckets.winFrames),
    makeInstanced(new THREE.PlaneGeometry(1, 1), sharedMats.window, buckets.winPanes),
    makeInstanced(new THREE.BoxGeometry(1, 1, 1), sharedMats.darkTimber, buckets.winSills),
    makeInstanced(new THREE.BoxGeometry(1, 1, 1), sharedMats.snow, buckets.winSillSnows),
    makeInstanced(new THREE.CylinderGeometry(1, 1, 1, 6), firewoodMat, buckets.firewood)
  );

  // Authentic Lapland slanted split-rail wooden fences ("riukuaita") framing outer snowy paths
  const fenceRuns: [THREE.Vector3, THREE.Vector3][] = [
    [new THREE.Vector3(8.0, 0, 23.5), new THREE.Vector3(21.0, 0, 21.8)],
    [new THREE.Vector3(-13.5, 0, 23.8), new THREE.Vector3(-6.8, 0, 24.4)],
    [new THREE.Vector3(26.5, 0, -21.8), new THREE.Vector3(34.5, 0, -17.5)],
    [new THREE.Vector3(-14.5, 0, -24.0), new THREE.Vector3(-9.0, 0, -24.5)],
  ];
  for (const [fA, fB] of fenceRuns) {
    group.add(buildLaplandFenceSegment(fA, fB, sharedMats.darkTimber, sharedMats.snow));
  }

  // Two Festive Market Stalls (Hot Glögi / Cocoa & Skate Rental)
  const awningTex = createAwningTexture();
  const urnLocalTop = new THREE.Vector3(-0.6, 1.66, 0.15);

  const stallA = buildMarketStall(assets, awningTex, sharedMats);
  stallA.position.set(32.5, getTerrainHeight(32.5, 15.8), 15.8);
  stallA.rotation.y = -2.25;
  stallA.updateMatrixWorld(true);
  group.add(stallA);
  steamSources.push(urnLocalTop.clone().applyMatrix4(stallA.matrixWorld));

  const stallB = buildMarketStall(assets, awningTex, sharedMats);
  stallB.position.set(-31.5, getTerrainHeight(-31.5, 15.0), 15.0);
  stallB.rotation.y = 2.18;
  stallB.updateMatrixWorld(true);
  group.add(stallB);
  steamSources.push(urnLocalTop.clone().applyMatrix4(stallB.matrixWorld));

  // Six Snow-Dusted Wooden Square Benches along the cobblestone walkways
  const ironBenchMat = new THREE.MeshStandardMaterial({
    color: '#1c2430',
    roughness: 0.34,
    metalness: 0.85,
  });
  const benchPlacements: [number, number, number][] = [
    [-15.5, 17.6, Math.PI],
    [15.5, 17.6, Math.PI],
    [-32.4, -1.2, Math.PI / 2],
    [32.4, 0.6, -Math.PI / 2],
    [-27.8, -15.6, 0.58],
    [27.4, -16.0, -0.55],
  ];
  for (const [bx, bz, rotY] of benchPlacements) {
    const bench = buildSquareBench(sharedMats.darkTimber, sharedMats.snow, ironBenchMat);
    bench.position.set(bx, getTerrainHeight(bx, bz), bz);
    bench.rotation.y = rotY;
    group.add(bench);
  }

  // Two Hand-Packed Rough Snowmen with Birch Twig Arms
  const sm1 = buildSnowman(sharedMats.snow, sharedMats.darkTimber);
  sm1.position.set(28.2, getTerrainHeight(28.2, 18.8), 18.8);
  sm1.rotation.y = -2.4;
  group.add(sm1);

  const sm2 = buildSnowman(sharedMats.snow, sharedMats.darkTimber);
  sm2.position.set(-29.2, getTerrainHeight(-29.2, -16.8), -16.8);
  sm2.rotation.y = 0.7;
  sm2.scale.setScalar(0.92);
  group.add(sm2);

  return { group, chimneyTops, lightAnchors, steamSources };
}
