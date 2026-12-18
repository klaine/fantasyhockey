import * as THREE from 'three';
import { RINK_DIMENSIONS } from '../config/settings';
import type { AssetFactory } from '../core/AssetFactory';

function createRoundedRectShape(length: number, width: number, radius: number): THREE.Shape {
  const hw = length / 2;
  const hh = width / 2;
  const r = Math.min(radius, hw, hh);
  const s = new THREE.Shape();
  s.moveTo(-hw + r, -hh);
  s.lineTo(hw - r, -hh);
  s.absarc(hw - r, -hh + r, r, -Math.PI / 2, 0, false);
  s.lineTo(hw, hh - r);
  s.absarc(hw - r, hh - r, r, 0, Math.PI / 2, false);
  s.lineTo(-hw + r, hh);
  s.absarc(-hw + r, hh - r, r, Math.PI / 2, Math.PI, false);
  s.lineTo(-hw, -hh + r);
  s.absarc(-hw + r, -hh + r, r, Math.PI, Math.PI * 1.5, false);
  return s;
}

function buildExtrudedWallAlongPoints(
  points: THREE.Vector2[],
  yBottom: number,
  yTop: number,
  closed = true,
  flipSide = false
): THREE.BufferGeometry {
  const positions: number[] = [];
  const uvs: number[] = [];
  const indices: number[] = [];

  const count = points.length;
  let totalLen = 0;
  const cumLen = [0];
  for (let i = 1; i < count; i++) {
    totalLen += points[i].distanceTo(points[i - 1]);
    cumLen.push(totalLen);
  }
  if (closed) {
    totalLen += points[0].distanceTo(points[count - 1]);
  }

  const segCount = closed ? count : count - 1;
  for (let i = 0; i <= segCount; i++) {
    const pt = points[i % count];
    const u = i === segCount && closed ? 1 : cumLen[i] / Math.max(totalLen, 0.001);
    positions.push(pt.x, yBottom, pt.y);
    uvs.push(u, 0);
    positions.push(pt.x, yTop, pt.y);
    uvs.push(u, 1);
  }

  for (let i = 0; i < segCount; i++) {
    const a = i * 2;
    const b = i * 2 + 1;
    const c = (i + 1) * 2;
    const d = (i + 1) * 2 + 1;
    if (!flipSide) {
      indices.push(a, c, b, b, c, d);
    } else {
      indices.push(a, b, c, b, d, c);
    }
  }

  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
  geo.setAttribute('uv', new THREE.Float32BufferAttribute(uvs, 2));
  geo.setIndex(indices);
  geo.computeVertexNormals();
  return geo;
}

function createNetTexture(): THREE.CanvasTexture {
  const size = 128;
  const canvas = document.createElement('canvas');
  canvas.width = size;
  canvas.height = size;
  const ctx = canvas.getContext('2d')!;
  ctx.clearRect(0, 0, size, size);
  ctx.strokeStyle = 'rgba(235, 244, 255, 0.85)';
  ctx.lineWidth = 4;

  // Crisp hockey net diamond mesh
  for (let i = -size; i <= size * 2; i += 22) {
    ctx.beginPath();
    ctx.moveTo(i, 0);
    ctx.lineTo(i + size, size);
    ctx.moveTo(i + size, 0);
    ctx.lineTo(i, size);
    ctx.stroke();
  }

  const tex = new THREE.CanvasTexture(canvas);
  tex.wrapS = THREE.RepeatWrapping;
  tex.wrapT = THREE.RepeatWrapping;
  tex.repeat.set(3.5, 2.2);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.needsUpdate = true;
  return tex;
}

function createScoreboardTexture(): THREE.CanvasTexture {
  const canvas = document.createElement('canvas');
  canvas.width = 512;
  canvas.height = 256;
  const ctx = canvas.getContext('2d')!;

  ctx.fillStyle = '#121928';
  ctx.fillRect(0, 0, 512, 256);

  // Brass ornate inner border
  ctx.strokeStyle = '#c8923e';
  ctx.lineWidth = 8;
  ctx.strokeRect(10, 10, 492, 236);

  // Header
  ctx.fillStyle = '#f8e6bd';
  ctx.font = 'bold 26px Georgia, serif';
  ctx.textAlign = 'center';
  ctx.fillText('KORVATUNTURI CLASSIC', 256, 48);

  // Period clock box
  ctx.fillStyle = '#090d16';
  ctx.fillRect(184, 64, 144, 58);
  ctx.strokeStyle = '#53739e';
  ctx.lineWidth = 3;
  ctx.strokeRect(184, 64, 144, 58);
  ctx.fillStyle = '#ffbe55';
  ctx.font = 'bold 38px monospace';
  ctx.fillText('08:24', 256, 105);

  // Home & Guest scores
  ctx.fillStyle = '#8ef5d0';
  ctx.font = 'bold 22px sans-serif';
  ctx.fillText('ELVES', 102, 148);
  ctx.fillStyle = '#ffb178';
  ctx.fillText('AURORA', 410, 148);

  ctx.fillStyle = '#090d16';
  ctx.fillRect(54, 160, 96, 68);
  ctx.fillRect(362, 160, 96, 68);

  ctx.fillStyle = '#ffe082';
  ctx.font = 'bold 52px monospace';
  ctx.fillText('3', 102, 212);
  ctx.fillText('2', 410, 212);

  ctx.fillStyle = '#9bb7db';
  ctx.font = 'bold 20px sans-serif';
  ctx.fillText('3RD PERIOD', 256, 200);

  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.needsUpdate = true;
  return tex;
}

function buildHockeyGoal(netTex: THREE.CanvasTexture): THREE.Group {
  const goal = new THREE.Group();
  const w = 1.88; // goal mouth width (Z)
  const h = 1.24; // crossbar height (Y)
  const depth = 1.05; // back depth (X)

  const pipeMat = new THREE.MeshStandardMaterial({
    color: '#c82430',
    roughness: 0.34,
    metalness: 0.45,
  });

  const postGeo = new THREE.CylinderGeometry(0.036, 0.036, h, 10);
  const leftPost = new THREE.Mesh(postGeo, pipeMat);
  leftPost.position.set(0, h / 2, -w / 2);
  leftPost.castShadow = true;

  const rightPost = new THREE.Mesh(postGeo, pipeMat);
  rightPost.position.set(0, h / 2, w / 2);
  rightPost.castShadow = true;

  const crossbarGeo = new THREE.CylinderGeometry(0.036, 0.036, w + 0.04, 10);
  crossbarGeo.rotateX(Math.PI / 2);
  const crossbar = new THREE.Mesh(crossbarGeo, pipeMat);
  crossbar.position.set(0, h, 0);
  crossbar.castShadow = true;

  // Curved top and bottom back frame bars
  const makeArchTube = (y: number, d: number, radius = 0.028) => {
    const curve = new THREE.CatmullRomCurve3([
      new THREE.Vector3(0, y, -w / 2),
      new THREE.Vector3(-d * 0.72, y, -w * 0.46),
      new THREE.Vector3(-d, y, 0),
      new THREE.Vector3(-d * 0.72, y, w * 0.46),
      new THREE.Vector3(0, y, w / 2),
    ]);
    return new THREE.Mesh(new THREE.TubeGeometry(curve, 20, radius, 8, false), pipeMat);
  };

  const baseSkirt = makeArchTube(0.04, depth, 0.032);
  const topFrame = makeArchTube(h - 0.06, depth * 0.62, 0.026);
  const centerSpine = new THREE.Mesh(
    new THREE.TubeGeometry(
      new THREE.CatmullRomCurve3([
        new THREE.Vector3(0, h, 0),
        new THREE.Vector3(-depth * 0.64, h - 0.06, 0),
        new THREE.Vector3(-depth, 0.04, 0),
      ]),
      12,
      0.022,
      8,
      false
    ),
    pipeMat
  );

  // Draped netting shell
  const netMat = new THREE.MeshStandardMaterial({
    map: netTex,
    alphaMap: netTex,
    color: '#eef6ff',
    transparent: true,
    opacity: 0.88,
    side: THREE.DoubleSide,
    roughness: 0.9,
    depthWrite: false,
  });

  // Back wall curved mesh
  const netPts: THREE.Vector2[] = [
    new THREE.Vector2(0, -w / 2),
    new THREE.Vector2(-depth * 0.72, -w * 0.46),
    new THREE.Vector2(-depth, 0),
    new THREE.Vector2(-depth * 0.72, w * 0.46),
    new THREE.Vector2(0, w / 2),
  ];
  const backNetGeo = buildExtrudedWallAlongPoints(netPts, 0.04, h - 0.06, false, false);
  const backNet = new THREE.Mesh(backNetGeo, netMat);

  // Top roof netting
  const roofNetGeo = new THREE.PlaneGeometry(depth * 0.75, w * 0.95);
  roofNetGeo.rotateX(-Math.PI / 2);
  const roofNet = new THREE.Mesh(roofNetGeo, netMat);
  roofNet.position.set(-depth * 0.38, h - 0.04, 0);

  goal.add(leftPost, rightPost, crossbar, baseSkirt, topFrame, centerSpine, backNet, roofNet);
  return goal;
}

function buildHockeyStick(): THREE.Group {
  const stick = new THREE.Group();
  const woodMat = new THREE.MeshStandardMaterial({ color: '#a8713e', roughness: 0.65 });
  const tapeMat = new THREE.MeshStandardMaterial({ color: '#1b2029', roughness: 0.85 });

  const shaft = new THREE.Mesh(new THREE.BoxGeometry(0.032, 1.48, 0.02), woodMat);
  shaft.position.y = 0.74;
  shaft.castShadow = true;

  const grip = new THREE.Mesh(new THREE.BoxGeometry(0.036, 0.16, 0.024), tapeMat);
  grip.position.y = 1.4;

  const blade = new THREE.Mesh(new THREE.BoxGeometry(0.28, 0.065, 0.016), tapeMat);
  blade.position.set(0.12, 0.035, 0.012);
  blade.rotation.z = -0.14;
  blade.rotation.y = 0.12;
  blade.castShadow = true;

  stick.add(shaft, grip, blade);
  return stick;
}

function buildFloodlightTower(assets: AssetFactory): THREE.Group {
  const tower = new THREE.Group();

  const poleMat = new THREE.MeshStandardMaterial({
    map: assets.textures.timberColor,
    bumpMap: assets.textures.timberBump,
    bumpScale: 0.08,
    color: '#704b30',
    roughness: 0.86,
  });
  const ironMat = new THREE.MeshStandardMaterial({
    color: '#222b38',
    roughness: 0.45,
    metalness: 0.75,
  });
  const bulbMat = new THREE.MeshStandardMaterial({
    color: '#fff5d6',
    emissive: '#ffbf63',
    emissiveIntensity: 3.4,
    roughness: 0.15,
  });
  const snowMat = new THREE.MeshStandardMaterial({
    color: '#eaf3ff',
    roughness: 0.72,
  });

  // Stone base plinth
  const plinth = new THREE.Mesh(
    new THREE.CylinderGeometry(0.32, 0.42, 0.55, 8),
    new THREE.MeshStandardMaterial({
      map: assets.textures.stoneColor,
      roughness: 0.9,
    })
  );
  plinth.position.y = 0.275;
  plinth.castShadow = true;
  plinth.receiveShadow = true;
  tower.add(plinth);

  // Main sturdy timber post
  const poleH = 7.4;
  const pole = new THREE.Mesh(new THREE.CylinderGeometry(0.13, 0.2, poleH, 10), poleMat);
  pole.position.y = poleH / 2 + 0.35;
  pole.castShadow = true;
  tower.add(pole);

  // Decorative Nordic wooden cross-brace & snow-topped cap
  const crossArm = new THREE.Mesh(new THREE.BoxGeometry(0.16, 0.18, 1.55), poleMat);
  crossArm.position.set(0.12, poleH - 0.1, 0);
  crossArm.castShadow = true;
  tower.add(crossArm);

  const armSnow = new THREE.Mesh(new THREE.BoxGeometry(0.19, 0.09, 1.58), snowMat);
  armSnow.position.set(0.12, poleH + 0.02, 0);
  tower.add(armSnow);

  // Dual angled vintage stadium lamp housings
  for (const dz of [-0.48, 0.48]) {
    const housing = new THREE.Group();
    housing.position.set(0.32, poleH - 0.22, dz);
    housing.rotation.z = -0.58;

    const hood = new THREE.Mesh(new THREE.BoxGeometry(0.36, 0.24, 0.42), ironMat);
    const lens = new THREE.Mesh(new THREE.PlaneGeometry(0.34, 0.3), bulbMat);
    lens.rotation.y = Math.PI / 2;
    lens.position.x = 0.185;

    const halo = new THREE.Sprite(
      new THREE.SpriteMaterial({
        map: assets.textures.softGlowSprite,
        color: '#ffd285',
        transparent: true,
        opacity: 0.72,
        blending: THREE.AdditiveBlending,
        depthWrite: false,
      })
    );
    halo.position.set(0.35, -0.04, 0);
    halo.scale.set(2.8, 2.8, 1);

    housing.add(hood, lens, halo);
    tower.add(housing);
  }

  return tower;
}

export function createHockeyRink(assets: AssetFactory): THREE.Group {
  const group = new THREE.Group();
  const { length, width, cornerRadius, boardHeight, glassHeight, iceY } = RINK_DIMENSIONS;

  // 1. Base Ice Layer with Painted Markings (embedded visually below the clearcoat ice)
  const iceShape = createRoundedRectShape(length, width, cornerRadius);
  const baseIceGeo = new THREE.ShapeGeometry(iceShape, 20);
  baseIceGeo.rotateX(-Math.PI / 2);

  // Normalize UVs cleanly across the exact rink bounding box [-length/2..length/2, -width/2..width/2]
  const posAttr = baseIceGeo.attributes.position;
  const uvAttr = baseIceGeo.attributes.uv;
  for (let i = 0; i < posAttr.count; i++) {
    const x = posAttr.getX(i);
    const z = posAttr.getZ(i);
    uvAttr.setXY(i, (x + length / 2) / length, 1 - (z + width / 2) / width);
  }

  const baseIceMat = new THREE.MeshStandardMaterial({
    map: assets.textures.rinkLinesColor,
    roughness: 0.42,
    metalness: 0.08,
  });
  const baseIceMesh = new THREE.Mesh(baseIceGeo, baseIceMat);
  baseIceMesh.position.y = iceY - 0.03;
  baseIceMesh.receiveShadow = true;
  group.add(baseIceMesh);

  // 2. Glossy Skate-Scratched Clearcoat Surface Ice Layer
  const topIceGeo = baseIceGeo.clone();
  const topIceMat = new THREE.MeshPhysicalMaterial({
    color: '#d8f0ff',
    roughness: 0.24,
    roughnessMap: assets.textures.iceScratchRoughness,
    bumpMap: assets.textures.iceScratchBump,
    bumpScale: 0.025,
    metalness: 0.06,
    clearcoat: 1.0,
    clearcoatRoughness: 0.14,
    reflectivity: 0.96,
    transparent: true,
    opacity: 0.46,
  });
  const topIceMesh = new THREE.Mesh(topIceGeo, topIceMat);
  topIceMesh.position.y = iceY;
  topIceMesh.receiveShadow = true;
  group.add(topIceMesh);

  // 3. Continuous Rounded Dasher Boards (inner white scuffed wall + outer rustic timber cladding + top rail)
  const boardThickness = 0.24;
  const innerPoints = iceShape.getSpacedPoints(88);
  const outerShape = createRoundedRectShape(
    length + boardThickness * 2,
    width + boardThickness * 2,
    cornerRadius + boardThickness
  );
  const outerPoints = outerShape.getSpacedPoints(88);

  // Inner white scuffed rink boards
  const innerWallGeo = buildExtrudedWallAlongPoints(innerPoints, 0.02, boardHeight, true, true);
  const innerBoardMat = new THREE.MeshStandardMaterial({
    map: assets.textures.boardWoodColor,
    roughness: 0.48,
    metalness: 0.05,
  });
  const innerWallMesh = new THREE.Mesh(innerWallGeo, innerBoardMat);
  innerWallMesh.castShadow = true;
  innerWallMesh.receiveShadow = true;
  group.add(innerWallMesh);

  // Outer Nordic spruce plank cladding
  const outerWallGeo = buildExtrudedWallAlongPoints(outerPoints, 0.0, boardHeight, true, false);
  const outerBoardMat = new THREE.MeshStandardMaterial({
    map: assets.textures.timberColor,
    bumpMap: assets.textures.timberBump,
    bumpScale: 0.08,
    color: '#885d3c',
    roughness: 0.85,
  });
  const outerWallMesh = new THREE.Mesh(outerWallGeo, outerBoardMat);
  outerWallMesh.castShadow = true;
  outerWallMesh.receiveShadow = true;
  group.add(outerWallMesh);

  // Top dasher cap rail (extruded flat ribbon ring)
  const capShape = createRoundedRectShape(
    length + boardThickness * 2.15,
    width + boardThickness * 2.15,
    cornerRadius + boardThickness * 1.1
  );
  const capHole = createRoundedRectShape(length - 0.04, width - 0.04, cornerRadius - 0.04);
  capShape.holes.push(capHole);
  const capGeo = new THREE.ExtrudeGeometry(capShape, { depth: 0.08, bevelEnabled: false });
  capGeo.rotateX(-Math.PI / 2);
  const capMat = new THREE.MeshStandardMaterial({
    color: '#9c2832',
    roughness: 0.5,
  });
  const capMesh = new THREE.Mesh(capGeo, capMat);
  capMesh.position.y = boardHeight;
  capMesh.castShadow = true;
  capMesh.receiveShadow = true;
  group.add(capMesh);

  // 4. Festive Pine Garland & Warm Fairy Lights wrapped around exterior boards
  const garlandPoints3D = outerPoints.map((p, i) => {
    const sag = Math.abs(Math.sin(i * 0.45)) * 0.14;
    return new THREE.Vector3(p.x * 1.008, boardHeight - 0.18 - sag, p.y * 1.008);
  });
  const garlandCurve = new THREE.CatmullRomCurve3(garlandPoints3D, true);
  const garlandGeo = new THREE.TubeGeometry(garlandCurve, 132, 0.085, 7, true);
  const garlandMat = new THREE.MeshStandardMaterial({
    color: '#1b472b',
    roughness: 0.92,
  });
  const garlandMesh = new THREE.Mesh(garlandGeo, garlandMat);
  garlandMesh.castShadow = true;
  group.add(garlandMesh);

  // Instanced miniature warm bulbs embedded along the rink garland
  const bulbCount = 96;
  const bulbGeo = new THREE.SphereGeometry(0.042, 6, 6);
  const bulbMat = new THREE.MeshStandardMaterial({
    color: '#fff4cf',
    emissive: '#ffb84d',
    emissiveIntensity: 3.0,
    roughness: 0.2,
  });
  const bulbInst = new THREE.InstancedMesh(bulbGeo, bulbMat, bulbCount);
  const dummy = new THREE.Object3D();
  for (let i = 0; i < bulbCount; i++) {
    const pt = garlandCurve.getPointAt(i / bulbCount);
    const outDir = new THREE.Vector3(pt.x, 0, pt.z).normalize();
    dummy.position.copy(pt).addScaledVector(outDir, 0.075);
    dummy.scale.setScalar(0.85 + (i % 3) * 0.14);
    dummy.updateMatrix();
    bulbInst.setMatrixAt(i, dummy.matrix);
  }
  bulbInst.instanceMatrix.needsUpdate = true;
  group.add(bulbInst);

  // 5. End-Zone Protective Acrylic Glass & Stanchions (at East & West ends)
  const glassMat = new THREE.MeshPhysicalMaterial({
    color: '#cbe8ff',
    roughness: 0.14,
    metalness: 0.05,
    transmission: 0.55,
    transparent: true,
    opacity: 0.34,
    side: THREE.DoubleSide,
    depthWrite: false,
  });
  const stanchionMat = new THREE.MeshStandardMaterial({
    color: '#2e3a4c',
    roughness: 0.42,
    metalness: 0.72,
  });
  const stanchionGeo = new THREE.BoxGeometry(0.06, glassHeight + 0.08, 0.06);

  // Extract the two end-zone arcs (|x| >= 6.8)
  const buildEndGlass = (sign: 1 | -1) => {
    const endPts: THREE.Vector2[] = [];
    const total = innerPoints.length;
    // Sample monotonically along the end arc
    for (let i = 0; i <= 32; i++) {
      const t = i / 32; // -1 to +1 along Z
      const angle = (t - 0.5) * Math.PI;
      const hw = length / 2;
      const hh = width / 2;
      const r = cornerRadius;
      let px: number;
      let pz: number;
      if (Math.abs(angle) < Math.PI * 0.25) {
        // Straight end boards
        px = sign * (hw + 0.08);
        pz = Math.tan(angle) * (hh - r);
      } else {
        // Rounded corner into side wall
        const zSign = angle > 0 ? 1 : -1;
        const cornerT = (Math.abs(angle) - Math.PI * 0.25) / (Math.PI * 0.25);
        const cornerA = cornerT * (Math.PI * 0.5);
        px = sign * (hw - r + Math.cos(cornerA) * (r + 0.08));
        pz = zSign * (hh - r + Math.sin(cornerA) * (r + 0.08));
      }
      endPts.push(new THREE.Vector2(px, pz));
    }
    void total;

    const glassGeo = buildExtrudedWallAlongPoints(
      endPts,
      boardHeight + 0.06,
      boardHeight + 0.06 + glassHeight,
      false,
      sign < 0
    );
    const glassMesh = new THREE.Mesh(glassGeo, glassMat);
    group.add(glassMesh);

    // Stanchion posts spaced cleanly along the glass
    for (let i = 0; i < endPts.length; i += 4) {
      const pt = endPts[i];
      const post = new THREE.Mesh(stanchionGeo, stanchionMat);
      post.position.set(pt.x, boardHeight + 0.06 + glassHeight / 2, pt.y);
      post.lookAt(0, post.position.y, 0);
      group.add(post);
    }
  };

  buildEndGlass(1);
  buildEndGlass(-1);

  // 6. Two Detailed Ice Hockey Goals
  const netTex = createNetTexture();
  const westGoal = buildHockeyGoal(netTex);
  westGoal.position.set(-10.1, iceY, 0);
  group.add(westGoal);

  const eastGoal = buildHockeyGoal(netTex);
  eastGoal.position.set(10.1, iceY, 0);
  eastGoal.rotation.y = Math.PI;
  group.add(eastGoal);

  // 7. Four Rustic Timber Floodlight Towers at Rink Corners
  const towerPositions: [number, number][] = [
    [-11.8, -7.8],
    [11.8, -7.8],
    [-11.8, 7.8],
    [11.8, 7.8],
  ];
  for (const [tx, tz] of towerPositions) {
    const tower = buildFloodlightTower(assets);
    tower.position.set(tx, 0, tz);
    // Point light hoods directly toward center of the ice
    tower.rotation.y = Math.atan2(-tz, -tx);
    group.add(tower);
  }

  // 8. Covered Wooden Player Benches + Rustic Scoreboard along North Rinkside
  const timberMat = new THREE.MeshStandardMaterial({
    map: assets.textures.timberColor,
    bumpMap: assets.textures.timberBump,
    bumpScale: 0.09,
    color: '#7a5234',
    roughness: 0.86,
  });
  const snowRoofMat = new THREE.MeshStandardMaterial({
    color: '#e8f3ff',
    map: assets.textures.snowColor,
    bumpMap: assets.textures.snowBump,
    bumpScale: 0.14,
    roughness: 0.68,
  });

  for (const sideX of [-4.2, 4.2]) {
    const benchGroup = new THREE.Group();
    benchGroup.position.set(sideX, 0, -8.55);

    // Back wall & seat
    const backWall = new THREE.Mesh(new THREE.BoxGeometry(4.4, 2.2, 0.16), timberMat);
    backWall.position.set(0, 1.1, -0.62);
    backWall.castShadow = true;
    backWall.receiveShadow = true;

    const seat = new THREE.Mesh(new THREE.BoxGeometry(4.2, 0.1, 0.45), timberMat);
    seat.position.set(0, 0.48, -0.25);

    // Side posts
    for (const px of [-2.05, 2.05]) {
      const p = new THREE.Mesh(new THREE.BoxGeometry(0.14, 2.35, 0.14), timberMat);
      p.position.set(px, 1.18, 0.45);
      p.castShadow = true;
      benchGroup.add(p);
    }

    // Sloped roof + thick snow pillow
    const roof = new THREE.Mesh(new THREE.BoxGeometry(4.8, 0.14, 1.65), timberMat);
    roof.position.set(0, 2.42, -0.05);
    roof.rotation.x = -0.18;
    roof.castShadow = true;

    const roofSnow = new THREE.Mesh(new THREE.BoxGeometry(4.85, 0.22, 1.72), snowRoofMat);
    roofSnow.position.set(0, 2.57, -0.05);
    roofSnow.rotation.x = -0.18;

    benchGroup.add(backWall, seat, roof, roofSnow);
    group.add(benchGroup);
  }

  // Rustic Fantasy Lapland Scoreboard between the benches
  const sbGroup = new THREE.Group();
  sbGroup.position.set(0, 0, -8.75);
  for (const px of [-1.45, 1.45]) {
    const post = new THREE.Mesh(new THREE.CylinderGeometry(0.11, 0.14, 4.6, 8), timberMat);
    post.position.set(px, 2.3, 0);
    post.castShadow = true;
    sbGroup.add(post);
  }
  const sbFrame = new THREE.Mesh(new THREE.BoxGeometry(3.55, 1.85, 0.28), timberMat);
  sbFrame.position.set(0, 3.35, 0);
  sbFrame.castShadow = true;

  const sbTex = createScoreboardTexture();
  const sbFace = new THREE.Mesh(
    new THREE.PlaneGeometry(3.25, 1.58),
    new THREE.MeshStandardMaterial({
      map: sbTex,
      emissiveMap: sbTex,
      emissive: '#ffffff',
      emissiveIntensity: 0.95,
      roughness: 0.3,
    })
  );
  sbFace.position.set(0, 3.35, 0.15);

  // Snow-capped peaked mini gable roof over the scoreboard
  const sbRoofL = new THREE.Mesh(new THREE.BoxGeometry(2.1, 0.14, 0.72), snowRoofMat);
  sbRoofL.position.set(-0.92, 4.54, 0);
  sbRoofL.rotation.z = 0.28;
  const sbRoofR = new THREE.Mesh(new THREE.BoxGeometry(2.1, 0.14, 0.72), snowRoofMat);
  sbRoofR.position.set(0.92, 4.54, 0);
  sbRoofR.rotation.z = -0.28;

  sbGroup.add(sbFrame, sbFace, sbRoofL, sbRoofR);
  group.add(sbGroup);

  // 9. On-Ice Props: Pucks & Leaned Hockey Sticks
  const puckGeo = new THREE.CylinderGeometry(0.06, 0.06, 0.025, 12);
  const puckMat = new THREE.MeshStandardMaterial({ color: '#14171d', roughness: 0.45 });
  const puckCoords: [number, number][] = [
    [0.12, -0.05],
    [-6.2, 2.4],
    [-8.4, -0.8],
    [7.5, 1.9],
    [9.1, -0.6],
  ];
  for (const [px, pz] of puckCoords) {
    const puck = new THREE.Mesh(puckGeo, puckMat);
    puck.position.set(px, iceY + 0.015, pz);
    group.add(puck);
  }

  // Hockey sticks leaned casually against boards & benches
  const stick1 = buildHockeyStick();
  stick1.position.set(-3.1, iceY, -7.2);
  stick1.rotation.set(-0.22, 0.4, 0.14);
  group.add(stick1);

  const stick2 = buildHockeyStick();
  stick2.position.set(-2.65, iceY, -7.15);
  stick2.rotation.set(-0.26, -0.35, -0.18);
  group.add(stick2);

  const stick3 = buildHockeyStick();
  stick3.position.set(5.4, iceY, 7.12);
  stick3.rotation.set(0.24, 2.6, 0.12);
  group.add(stick3);

  return group;
}
