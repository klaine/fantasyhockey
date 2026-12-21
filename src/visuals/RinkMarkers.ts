import * as THREE from 'three';
import { RINK_DIMENSIONS } from '../config/settings';

export class RinkMarkers {
  public readonly group: THREE.Group;

  private readonly theme: 'home' | 'away';
  private readonly activeRing: THREE.Mesh;
  private readonly activeRingMat: THREE.MeshBasicMaterial;
  private readonly activeRingBack: THREE.Mesh;
  private readonly puckHaloRing: THREE.Mesh;
  private readonly puckHaloMat: THREE.MeshBasicMaterial;
  private readonly activeArrow: THREE.Mesh;
  private readonly activeArrowBack: THREE.Mesh;
  private readonly activeArrowMat: THREE.MeshBasicMaterial;
  private readonly passTargetRing: THREE.Mesh;
  private readonly passTargetMat: THREE.MeshBasicMaterial;
  private readonly chargeArcMesh: THREE.Mesh;
  private readonly chargeArcMat: THREE.MeshBasicMaterial;
  private readonly aimChevron: THREE.Mesh;
  private readonly aimChevronMat: THREE.MeshBasicMaterial;

  // Mouse ice cursor reticle & crisp ribbon aim guideline
  private readonly mouseReticle: THREE.Group;
  private readonly aimLine: THREE.Mesh;
  private readonly aimLineMat: THREE.MeshBasicMaterial;

  constructor(theme: 'home' | 'away' = 'home') {
    this.theme = theme;
    this.group = new THREE.Group();
    const y = RINK_DIMENSIONS.iceY + 0.022;
    const isAway = theme === 'away';

    // 1. High-contrast controlled player indicator ring (dark outline backing + vivid red for P1 / blue for P2)
    const primaryColor = isAway ? '#1a75ff' : '#ff2436';
    const arrowColor = isAway ? '#4da3ff' : '#ff4757';
    const chevronColor = isAway ? '#2d8cff' : '#ff2e3d';

    const backRingGeo = new THREE.RingGeometry(0.56, 0.92, 32);
    backRingGeo.rotateX(-Math.PI / 2);
    this.activeRingBack = new THREE.Mesh(
      backRingGeo,
      new THREE.MeshBasicMaterial({
        color: '#050a14',
        transparent: true,
        opacity: 0.72,
        depthWrite: false,
      })
    );
    this.activeRingBack.position.y = y;
    this.activeRingBack.renderOrder = 3;

    const ringGeo = new THREE.RingGeometry(0.62, 0.86, 32);
    ringGeo.rotateX(-Math.PI / 2);
    this.activeRingMat = new THREE.MeshBasicMaterial({
      color: primaryColor,
      transparent: true,
      opacity: 0.98,
      depthWrite: false,
    });
    this.activeRing = new THREE.Mesh(ringGeo, this.activeRingMat);
    this.activeRing.position.y = y + 0.004;
    this.activeRing.renderOrder = 4;

    // Bright inner rim shown when carrying the puck so possession reads immediately without losing team color
    const puckHaloGeo = new THREE.RingGeometry(0.58, 0.65, 32);
    puckHaloGeo.rotateX(-Math.PI / 2);
    this.puckHaloMat = new THREE.MeshBasicMaterial({
      color: '#ffffff',
      transparent: true,
      opacity: 0.95,
      depthWrite: false,
    });
    this.puckHaloRing = new THREE.Mesh(puckHaloGeo, this.puckHaloMat);
    this.puckHaloRing.position.y = y + 0.007;
    this.puckHaloRing.renderOrder = 5;
    this.puckHaloRing.visible = false;

    // Direction arrow pointing in skater facing direction (with dark outline backing for snow/ice contrast)
    const arrowBackShape = new THREE.Shape();
    arrowBackShape.moveTo(0, 0.44);
    arrowBackShape.lineTo(-0.27, -0.14);
    arrowBackShape.lineTo(0.27, -0.14);
    arrowBackShape.closePath();
    const arrowBackGeo = new THREE.ShapeGeometry(arrowBackShape);
    arrowBackGeo.rotateX(-Math.PI / 2);
    this.activeArrowBack = new THREE.Mesh(
      arrowBackGeo,
      new THREE.MeshBasicMaterial({
        color: '#050a14',
        transparent: true,
        opacity: 0.72,
        depthWrite: false,
        side: THREE.DoubleSide,
      })
    );
    this.activeArrowBack.position.y = y + 0.005;
    this.activeArrowBack.renderOrder = 4;

    const arrowShape = new THREE.Shape();
    arrowShape.moveTo(0, 0.36);
    arrowShape.lineTo(-0.2, -0.09);
    arrowShape.lineTo(0.2, -0.09);
    arrowShape.closePath();
    const arrowGeo = new THREE.ShapeGeometry(arrowShape);
    arrowGeo.rotateX(-Math.PI / 2);
    this.activeArrowMat = new THREE.MeshBasicMaterial({
      color: arrowColor,
      transparent: true,
      opacity: 0.98,
      depthWrite: false,
      side: THREE.DoubleSide,
    });
    this.activeArrow = new THREE.Mesh(arrowGeo, this.activeArrowMat);
    this.activeArrow.position.y = y + 0.008;
    this.activeArrow.renderOrder = 5;

    // 2. Pass target highlight ring under best teammate
    const passGeo = new THREE.RingGeometry(0.56, 0.75, 6);
    passGeo.rotateX(-Math.PI / 2);
    this.passTargetMat = new THREE.MeshBasicMaterial({
      color: isAway ? '#38b6ff' : '#ff6b78',
      transparent: true,
      opacity: 0.88,
      depthWrite: false,
    });
    this.passTargetRing = new THREE.Mesh(passGeo, this.passTargetMat);
    this.passTargetRing.position.y = y + 0.004;
    this.passTargetRing.renderOrder = 4;
    this.passTargetRing.visible = false;

    // 3. Slap-shot radial charge ring
    const chargeGeo = new THREE.RingGeometry(0.94, 1.14, 32);
    chargeGeo.rotateX(-Math.PI / 2);
    this.chargeArcMat = new THREE.MeshBasicMaterial({
      color: '#ff9038',
      transparent: true,
      opacity: 0,
      depthWrite: false,
    });
    this.chargeArcMesh = new THREE.Mesh(chargeGeo, this.chargeArcMat);
    this.chargeArcMesh.position.y = y + 0.009;
    this.chargeArcMesh.renderOrder = 5;

    // 4. Overhead floating diamond above controlled skater
    const chevGeo = new THREE.OctahedronGeometry(0.18, 0);
    this.aimChevronMat = new THREE.MeshBasicMaterial({
      color: chevronColor,
    });
    this.aimChevron = new THREE.Mesh(chevGeo, this.aimChevronMat);
    this.aimChevron.position.y = 2.48;

    // 5. Mouse ice reticle (high-contrast dark backing + glowing ring + center dot on the ice)
    this.mouseReticle = new THREE.Group();
    const retBackGeo = new THREE.RingGeometry(0.26, 0.5, 22);
    retBackGeo.rotateX(-Math.PI / 2);
    const retBack = new THREE.Mesh(
      retBackGeo,
      new THREE.MeshBasicMaterial({
        color: '#071429',
        transparent: true,
        opacity: 0.55,
        depthWrite: false,
      })
    );
    const retOuterGeo = new THREE.RingGeometry(0.32, 0.44, 22);
    retOuterGeo.rotateX(-Math.PI / 2);
    const retOuter = new THREE.Mesh(
      retOuterGeo,
      new THREE.MeshBasicMaterial({
        color: '#00f5c4',
        transparent: true,
        opacity: 0.95,
        depthWrite: false,
      })
    );
    retOuter.position.y = 0.005;
    const retDotGeo = new THREE.CircleGeometry(0.11, 12);
    retDotGeo.rotateX(-Math.PI / 2);
    const retDot = new THREE.Mesh(
      retDotGeo,
      new THREE.MeshBasicMaterial({
        color: '#ffffff',
        transparent: true,
        opacity: 0.96,
        depthWrite: false,
      })
    );
    retDot.position.y = 0.008;
    this.mouseReticle.add(retBack, retOuter, retDot);
    this.mouseReticle.position.y = y + 0.018;
    this.mouseReticle.renderOrder = 6;
    this.mouseReticle.visible = false;

    // 6. Crisp translucent ground ribbon guideline from player toward mouse cursor (reads on every GPU!)
    const aimGeo = new THREE.PlaneGeometry(0.1, 1.0);
    aimGeo.rotateX(-Math.PI / 2);
    this.aimLineMat = new THREE.MeshBasicMaterial({
      color: '#7efce0',
      transparent: true,
      opacity: 0.34,
      depthWrite: false,
    });
    this.aimLine = new THREE.Mesh(aimGeo, this.aimLineMat);
    this.aimLine.visible = false;

    this.group.add(
      this.activeRingBack,
      this.activeRing,
      this.puckHaloRing,
      this.activeArrowBack,
      this.activeArrow,
      this.passTargetRing,
      this.chargeArcMesh,
      this.aimChevron,
      this.mouseReticle,
      this.aimLine
    );
  }

  public setVisible(visible: boolean): void {
    this.group.visible = visible;
  }

  public update(
    elapsed: number,
    playerX: number,
    playerZ: number,
    facingYaw: number,
    hasPuck: boolean,
    shootCharge: number,
    passTarget: { x: number; z: number } | null,
    mouseAimPoint?: { x: number; z: number } | null,
    passCharge = 0
  ): void {
    const pulse = 1 + Math.sin(elapsed * 6) * 0.04;
    this.activeRingBack.position.x = playerX;
    this.activeRingBack.position.z = playerZ;
    this.activeRingBack.scale.setScalar(pulse);
    this.activeRing.position.x = playerX;
    this.activeRing.position.z = playerZ;
    this.activeRing.scale.setScalar(pulse);
    this.activeRingMat.color.set(
      this.theme === 'away'
        ? hasPuck
          ? '#00a2ff'
          : '#1a75ff'
        : hasPuck
          ? '#ff1a2b'
          : '#ff3344'
    );
    this.puckHaloRing.visible = hasPuck;
    if (hasPuck) {
      this.puckHaloRing.position.x = playerX;
      this.puckHaloRing.position.z = playerZ;
      this.puckHaloRing.scale.setScalar(pulse);
      this.puckHaloMat.opacity = 0.8 + Math.sin(elapsed * 10) * 0.18;
    }

    const sinY = Math.sin(facingYaw);
    const cosY = Math.cos(facingYaw);
    this.activeArrowBack.position.x = playerX + sinY * 1.06;
    this.activeArrowBack.position.z = playerZ + cosY * 1.06;
    this.activeArrowBack.rotation.y = facingYaw + Math.PI;
    this.activeArrow.position.x = playerX + sinY * 1.06;
    this.activeArrow.position.z = playerZ + cosY * 1.06;
    this.activeArrow.rotation.y = facingYaw + Math.PI;
    this.activeArrowMat.color.set(
      this.theme === 'away'
        ? hasPuck
          ? '#66c2ff'
          : '#2d8cff'
        : hasPuck
          ? '#ff6673'
          : '#ff3344'
    );

    this.aimChevron.position.set(
      playerX,
      2.38 + Math.sin(elapsed * 5.2) * 0.12,
      playerZ
    );
    this.aimChevron.rotation.y = elapsed * 2.4;
    this.aimChevronMat.color.set(this.theme === 'away' ? '#2d8cff' : '#ff2e3d');

    if (shootCharge > 0.02 && hasPuck) {
      this.chargeArcMesh.visible = true;
      this.chargeArcMesh.position.x = playerX;
      this.chargeArcMesh.position.z = playerZ;
      this.chargeArcMesh.scale.setScalar(0.75 + shootCharge * 0.45);
      this.chargeArcMat.opacity = 0.35 + shootCharge * 0.65;
      this.chargeArcMat.color.set(shootCharge > 0.78 ? '#ff3b3b' : '#ffaa3b');
    } else if (passCharge > 0.02 && hasPuck) {
      this.chargeArcMesh.visible = true;
      this.chargeArcMesh.position.x = playerX;
      this.chargeArcMesh.position.z = playerZ;
      this.chargeArcMesh.scale.setScalar(0.78 + passCharge * 0.46);
      this.chargeArcMat.opacity = 0.38 + passCharge * 0.62;
      this.chargeArcMat.color.set(passCharge > 0.78 ? '#88ffff' : '#4df2c2');
    } else {
      this.chargeArcMesh.visible = false;
    }

    if (passTarget && hasPuck) {
      this.passTargetRing.visible = true;
      this.passTargetRing.position.x = passTarget.x;
      this.passTargetRing.position.z = passTarget.z;
      const chargeBoost = passCharge > 0.02 ? passCharge : 0;
      this.passTargetRing.rotation.y = elapsed * (2.2 + chargeBoost * 5.5);
      this.passTargetRing.scale.setScalar(
        1 + chargeBoost * 0.28 + Math.sin(elapsed * (6 + chargeBoost * 10)) * 0.05
      );
      this.passTargetMat.opacity = 0.8 + chargeBoost * 0.2;
      this.passTargetMat.color.set(
        chargeBoost > 0.75
          ? '#a6ffff'
          : chargeBoost > 0.05
            ? '#52ffce'
            : this.theme === 'away'
              ? '#38b6ff'
              : '#ff6b78'
      );
    } else {
      this.passTargetRing.visible = false;
    }

    // Update mouse ice reticle & guideline
    if (mouseAimPoint) {
      const y = RINK_DIMENSIONS.iceY + 0.03;
      this.mouseReticle.visible = true;
      this.mouseReticle.position.x = mouseAimPoint.x;
      this.mouseReticle.position.z = mouseAimPoint.z;
      this.mouseReticle.rotation.y = elapsed * 1.8;

      const retOuterMat = (this.mouseReticle.children[1] as THREE.Mesh).material as THREE.MeshBasicMaterial;
      retOuterMat.color.set(
        hasPuck && passCharge > 0.05 ? '#66fff0' : hasPuck ? '#ffcf33' : '#00f5c4'
      );

      const dist = Math.hypot(mouseAimPoint.x - playerX, mouseAimPoint.z - playerZ);
      this.aimLine.visible = dist > 1.2;
      if (this.aimLine.visible) {
        this.aimLineMat.color.set(
          hasPuck && passCharge > 0.05 ? '#66fff0' : hasPuck ? '#ffd866' : '#7efce0'
        );
        this.aimLineMat.opacity =
          hasPuck && passCharge > 0.05 ? 0.48 + passCharge * 0.32 : hasPuck ? 0.38 : 0.22;
        const startOff = 0.9;
        const endOff = 0.38;
        const segLen = Math.max(0.1, dist - startOff - endOff);
        const ux = (mouseAimPoint.x - playerX) / dist;
        const uz = (mouseAimPoint.z - playerZ) / dist;
        const midX = playerX + ux * (startOff + segLen * 0.5);
        const midZ = playerZ + uz * (startOff + segLen * 0.5);
        this.aimLine.position.set(midX, y, midZ);
        this.aimLine.rotation.y = Math.atan2(ux, uz);
        this.aimLine.scale.set(hasPuck && passCharge > 0.05 ? 1.45 : 1.0, 1, segLen);
      }
    } else {
      this.mouseReticle.visible = false;
      this.aimLine.visible = false;
    }
  }
}
