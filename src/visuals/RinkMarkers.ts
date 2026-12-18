import * as THREE from 'three';
import { RINK_DIMENSIONS } from '../config/settings';

export class RinkMarkers {
  public readonly group: THREE.Group;

  private readonly theme: 'home' | 'away';
  private readonly activeRing: THREE.Mesh;
  private readonly activeArrow: THREE.Mesh;
  private readonly passTargetRing: THREE.Mesh;
  private readonly chargeArcMesh: THREE.Mesh;
  private readonly chargeArcMat: THREE.MeshBasicMaterial;
  private readonly aimChevron: THREE.Mesh;

  // Mouse ice cursor reticle & subtle aim line
  private readonly mouseReticle: THREE.Group;
  private readonly aimLine: THREE.Line;
  private readonly aimLinePos: Float32Array;

  constructor(theme: 'home' | 'away' = 'home') {
    this.theme = theme;
    this.group = new THREE.Group();
    const y = RINK_DIMENSIONS.iceY + 0.022;
    const isAway = theme === 'away';

    // 1. Controlled player outer ice ring
    const ringGeo = new THREE.RingGeometry(0.64, 0.82, 28);
    ringGeo.rotateX(-Math.PI / 2);
    this.activeRing = new THREE.Mesh(
      ringGeo,
      new THREE.MeshBasicMaterial({
        color: isAway ? '#ff6b9d' : '#ffd166',
        transparent: true,
        opacity: 0.9,
        depthWrite: false,
      })
    );
    this.activeRing.position.y = y;

    // Direction arrow pointing in skater facing direction
    const arrowShape = new THREE.Shape();
    arrowShape.moveTo(0, 0.34);
    arrowShape.lineTo(-0.2, -0.1);
    arrowShape.lineTo(0.2, -0.1);
    arrowShape.closePath();
    const arrowGeo = new THREE.ShapeGeometry(arrowShape);
    arrowGeo.rotateX(-Math.PI / 2);
    this.activeArrow = new THREE.Mesh(
      arrowGeo,
      new THREE.MeshBasicMaterial({
        color: isAway ? '#ff8fb8' : '#ffe48f',
        transparent: true,
        opacity: 0.92,
        depthWrite: false,
        side: THREE.DoubleSide,
      })
    );
    this.activeArrow.position.y = y + 0.004;

    // 2. Pass target highlight ring under best teammate
    const passGeo = new THREE.RingGeometry(0.56, 0.72, 6);
    passGeo.rotateX(-Math.PI / 2);
    this.passTargetRing = new THREE.Mesh(
      passGeo,
      new THREE.MeshBasicMaterial({
        color: isAway ? '#ff85c0' : '#5cf2c8',
        transparent: true,
        opacity: 0.75,
        depthWrite: false,
      })
    );
    this.passTargetRing.position.y = y;
    this.passTargetRing.visible = false;

    // 3. Slap-shot radial charge ring
    const chargeGeo = new THREE.RingGeometry(0.88, 1.08, 28);
    chargeGeo.rotateX(-Math.PI / 2);
    this.chargeArcMat = new THREE.MeshBasicMaterial({
      color: '#ff9038',
      transparent: true,
      opacity: 0,
      depthWrite: false,
    });
    this.chargeArcMesh = new THREE.Mesh(chargeGeo, this.chargeArcMat);
    this.chargeArcMesh.position.y = y + 0.006;

    // 4. Overhead floating diamond above controlled skater
    const chevGeo = new THREE.OctahedronGeometry(0.16, 0);
    this.aimChevron = new THREE.Mesh(
      chevGeo,
      new THREE.MeshBasicMaterial({
        color: isAway ? '#ff6ea1' : '#ffdf75',
      })
    );
    this.aimChevron.position.y = 2.45;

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

    // 6. Subtle aim guideline from player toward mouse cursor
    this.aimLinePos = new Float32Array(6);
    const aimLineGeo = new THREE.BufferGeometry();
    aimLineGeo.setAttribute('position', new THREE.BufferAttribute(this.aimLinePos, 3));
    this.aimLine = new THREE.Line(
      aimLineGeo,
      new THREE.LineBasicMaterial({
        color: '#7efce0',
        transparent: true,
        opacity: 0.32,
        depthWrite: false,
      })
    );
    this.aimLine.frustumCulled = false;
    this.aimLine.visible = false;

    this.group.add(
      this.activeRing,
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
    this.activeRing.position.x = playerX;
    this.activeRing.position.z = playerZ;
    this.activeRing.scale.setScalar(pulse);
    (this.activeRing.material as THREE.MeshBasicMaterial).color.set(
      this.theme === 'away'
        ? hasPuck
          ? '#ff9248'
          : '#ff5e9d'
        : hasPuck
          ? '#ffd45e'
          : '#6be5ff'
    );

    const sinY = Math.sin(facingYaw);
    const cosY = Math.cos(facingYaw);
    this.activeArrow.position.x = playerX + sinY * 1.02;
    this.activeArrow.position.z = playerZ + cosY * 1.02;
    this.activeArrow.rotation.y = facingYaw + Math.PI;

    this.aimChevron.position.set(
      playerX,
      2.35 + Math.sin(elapsed * 5.2) * 0.12,
      playerZ
    );
    this.aimChevron.rotation.y = elapsed * 2.4;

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
      const ptMat = this.passTargetRing.material as THREE.MeshBasicMaterial;
      ptMat.opacity = 0.72 + chargeBoost * 0.28;
      ptMat.color.set(
        chargeBoost > 0.75
          ? '#a6ffff'
          : chargeBoost > 0.05
            ? '#52ffce'
            : this.theme === 'away'
              ? '#ff85c0'
              : '#5cf2c8'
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
      this.aimLine.visible = dist > 1.1;
      if (this.aimLine.visible) {
        const lineMat = this.aimLine.material as THREE.LineBasicMaterial;
        lineMat.color.set(
          hasPuck && passCharge > 0.05 ? '#66fff0' : hasPuck ? '#ffd866' : '#7efce0'
        );
        lineMat.opacity =
          hasPuck && passCharge > 0.05 ? 0.55 + passCharge * 0.35 : hasPuck ? 0.45 : 0.24;
        // Start slightly outside player ring, end at cursor
        const ux = (mouseAimPoint.x - playerX) / dist;
        const uz = (mouseAimPoint.z - playerZ) / dist;
        this.aimLinePos[0] = playerX + ux * 0.9;
        this.aimLinePos[1] = y;
        this.aimLinePos[2] = playerZ + uz * 0.9;
        this.aimLinePos[3] = mouseAimPoint.x;
        this.aimLinePos[4] = y;
        this.aimLinePos[5] = mouseAimPoint.z;
        (this.aimLine.geometry.attributes.position as THREE.BufferAttribute).needsUpdate = true;
      }
    } else {
      this.mouseReticle.visible = false;
      this.aimLine.visible = false;
    }
  }
}
