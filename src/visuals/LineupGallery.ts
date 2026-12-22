import * as THREE from 'three';
import { RINK_DIMENSIONS } from '../config/settings';
import { TEAMS, TEAM_ORDER, type TeamId } from '../config/teams';
import type { StickObstacle } from '../game/Physics';
import {
  buildCharacterRig,
  buildCoachRig,
  buildRefereeRig,
  type ArticulatedRig,
  type RigAnimState,
} from './CharacterBuilder';

export type LineupFocusId = 'all' | TeamId | 'ref';
export type LineupPoseId = 'idle' | 'skate' | 'cheer' | 'shoot';

interface LineupEntry {
  id: string;
  rig: ArticulatedRig;
  isCoach: boolean;
  isRef: boolean;
  isGoalie: boolean;
}

function createLabelSprite(title: string, subtitle: string, accentHex: string): THREE.Sprite {
  const c = document.createElement('canvas');
  c.width = 400;
  c.height = 96;
  const ctx = c.getContext('2d')!;

  ctx.fillStyle = 'rgba(7, 15, 32, 0.86)';
  ctx.beginPath();
  ctx.roundRect(6, 8, 388, 80, 14);
  ctx.fill();

  ctx.strokeStyle = accentHex;
  ctx.lineWidth = 4;
  ctx.stroke();

  ctx.fillStyle = '#ffffff';
  ctx.font = 'bold 24px Inter, sans-serif';
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.fillText(title, 200, 36, 368);

  ctx.fillStyle = accentHex;
  ctx.font = '600 17px Inter, sans-serif';
  ctx.fillText(subtitle, 200, 66, 368);

  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.needsUpdate = true;
  const mat = new THREE.SpriteMaterial({ map: tex, transparent: true, depthTest: false });
  const sprite = new THREE.Sprite(mat);
  sprite.scale.set(1.56, 0.38, 1);
  sprite.renderOrder = 20;
  return sprite;
}

function createTeamBannerSprite(teamName: string, colorHex: string): THREE.Sprite {
  const c = document.createElement('canvas');
  c.width = 640;
  c.height = 96;
  const ctx = c.getContext('2d')!;

  ctx.fillStyle = 'rgba(7, 15, 32, 0.88)';
  ctx.beginPath();
  ctx.roundRect(8, 8, 624, 80, 16);
  ctx.fill();
  ctx.strokeStyle = colorHex;
  ctx.lineWidth = 5;
  ctx.stroke();

  ctx.fillStyle = colorHex;
  ctx.font = 'bold 28px Georgia, serif';
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.fillText(teamName.toUpperCase(), 320, 48, 592);

  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.needsUpdate = true;
  const mat = new THREE.SpriteMaterial({ map: tex, transparent: true, depthTest: false });
  const sprite = new THREE.Sprite(mat);
  sprite.scale.set(5.4, 0.82, 1);
  sprite.renderOrder = 22;
  return sprite;
}

/**
 * Full 29-character side-by-side inspection lineup across center ice:
 * All 4 teams (Coach + G + LD + RD + LW + C + RW) + Referee, with crisp front fill lighting
 * and floating nameplates for close-up inspection of models, hair, faces, and headgear!
 */
export class LineupGallery {
  public readonly group = new THREE.Group();
  private readonly entries: LineupEntry[] = [];
  private readonly stickObstacles: StickObstacle[] = [];
  private readonly teamCenters = new Map<TeamId, number>();
  private built = false;
  private currentPose: LineupPoseId = 'idle';

  constructor() {
    this.group.visible = false;
  }

  public ensureBuilt(): void {
    if (this.built) return;
    this.built = true;

    const y = RINK_DIMENSIONS.iceY;
    const lineupZ = -3.8; // placed slightly north of center so camera at z=13.5 stays cleanly IN FRONT of the south floodlight poles!
    const withinTeamStep = 1.28;
    const betweenTeamGap = 1.9;
    const teamSpan = withinTeamStep * 6;
    const totalSpan = teamSpan * 4 + betweenTeamGap * 3;
    let cursorX = -totalSpan / 2;

    // Soft glare-free directional front fill (lights faces cleanly without blowing out ice specular!)
    const frontFill = new THREE.DirectionalLight('#fff2de', 0.85);
    frontFill.position.set(0, 8, 22);
    this.group.add(frontFill);

    for (const teamId of TEAM_ORDER) {
      const team = TEAMS[teamId];
      const startX = cursorX;
      const centerX = startX + teamSpan / 2;
      this.teamCenters.set(teamId, centerX);

      // Team header banner floating cleanly above the 7-character group
      const banner = createTeamBannerSprite(team.name, team.accentColor);
      banner.position.set(centerX, y + 3.65, lineupZ);
      this.group.add(banner);

      // 1. Coach at the left of each team line
      const coachRig = buildCoachRig(team.coach, team);
      coachRig.root.position.set(cursorX, y, lineupZ);
      coachRig.root.rotation.y = 0; // face south (+Z) straight at viewer
      this.group.add(coachRig.root);
      const coachLabel = createLabelSprite(team.coach.name, 'COACH', team.accentColor);
      coachLabel.position.set(cursorX, y + 2.84, lineupZ);
      this.group.add(coachLabel);
      const coachId = `coach_${teamId}`;
      this.entries.push({ id: coachId, rig: coachRig, isCoach: true, isRef: false, isGoalie: false });
      this.stickObstacles.push({ x: cursorX, z: lineupZ, radius: 0.44, maxY: y + 1.9, id: coachId });
      cursorX += withinTeamStep;

      // 2. All 6 unique team characters (G, LD, RD, LW, C, RW)
      for (let i = 0; i < team.roster.length; i++) {
        const char = team.roster[i];
        const rig = buildCharacterRig(team, char);
        rig.root.position.set(cursorX, y, lineupZ);
        rig.root.rotation.y = 0;
        this.group.add(rig.root);

        const label = createLabelSprite(
          `#${char.number} ${char.name}`,
          `${char.role} · ${char.archetype}`,
          team.accentColor
        );
        // Stagger alternating nameplate heights so full names never overlap adjacent badges!
        label.position.set(cursorX, y + (i % 2 === 0 ? 2.42 : 2.84), lineupZ);
        this.group.add(label);

        const entryId = `${teamId}_${char.id}`;
        this.entries.push({
          id: entryId,
          rig,
          isCoach: false,
          isRef: false,
          isGoalie: char.role === 'G',
        });
        this.stickObstacles.push({
          x: cursorX,
          z: lineupZ,
          radius: char.role === 'G' ? 0.46 : 0.4,
          maxY: y + 1.85,
          id: entryId,
        });
        cursorX += withinTeamStep;
      }

      cursorX += betweenTeamGap - withinTeamStep;
    }

    // 3. Lapland Referee standing front-and-center slightly forward of the grand line
    const refRig = buildRefereeRig();
    refRig.root.position.set(0, y, lineupZ + 2.4);
    refRig.root.rotation.y = 0;
    this.group.add(refRig.root);
    const refLabel = createLabelSprite('Referee', 'OFFICIAL', '#ff7b3b');
    refLabel.position.set(0, y + 2.35, lineupZ + 2.4);
    this.group.add(refLabel);
    this.entries.push({ id: 'lineup_ref', rig: refRig, isCoach: false, isRef: true, isGoalie: false });
    this.stickObstacles.push({ x: 0, z: lineupZ + 2.4, radius: 0.42, maxY: y + 1.85, id: 'lineup_ref' });

    this.setPose('idle');
  }

  public setVisible(visible: boolean): void {
    if (visible) this.ensureBuilt();
    this.group.visible = visible;
  }

  public setPose(pose: LineupPoseId): void {
    this.currentPose = pose;
    for (const e of this.entries) {
      let anim: RigAnimState = 'idle';
      if (pose === 'idle') {
        anim = e.isCoach ? 'coach_idle' : e.isRef ? 'coach_idle' : e.isGoalie ? 'goalie_idle' : 'idle';
      } else if (pose === 'skate') {
        anim = e.isCoach ? 'coach_cast' : 'skate';
      } else if (pose === 'cheer') {
        anim = e.isCoach ? 'coach_cast' : e.isRef ? 'ref_goal' : 'celebrate';
      } else if (pose === 'shoot') {
        anim = e.isCoach ? 'coach_cast' : e.isRef ? 'ref_penalty' : e.isGoalie ? 'goalie_save' : 'shoot';
      }
      e.rig.setAnimState(anim, 1.0);
      const motion = e.rig.body?.motion;
      if (motion) {
        motion.speed = pose === 'skate' ? 6 : 0;
        motion.effort = pose === 'skate' ? 0.95 : 0;
        motion.butterfly = pose === 'shoot' && e.isGoalie ? 1 : 0;
      }
    }
  }

  public getFocusCamera(focus: LineupFocusId): { pos: THREE.Vector3; target: THREE.Vector3; fov: number } {
    this.ensureBuilt();
    const lineupZ = -3.8;
    if (focus === 'all') {
      // Positioned cleanly IN FRONT of the south floodlight poles (z = 13.4) showing all 4 teams unclipped!
      return {
        pos: new THREE.Vector3(0, 6.2, 13.4),
        target: new THREE.Vector3(0, 1.35, lineupZ),
        fov: 68,
      };
    }
    if (focus === 'ref') {
      return {
        pos: new THREE.Vector3(0, 1.85, lineupZ + 6.4),
        target: new THREE.Vector3(0, 1.15, lineupZ + 2.4),
        fov: 40,
      };
    }
    const cx = this.teamCenters.get(focus) ?? 0;
    return {
      pos: new THREE.Vector3(cx, 2.35, lineupZ + 9.8),
      target: new THREE.Vector3(cx, 1.25, lineupZ),
      fov: 44,
    };
  }

  public update(delta: number): void {
    if (!this.group.visible) return;
    const alignStick = this.currentPose === 'idle' || this.currentPose === 'skate';
    for (const e of this.entries) {
      e.rig.updateAnimation(delta, !e.isCoach && !e.isRef && alignStick, null, this.stickObstacles, e.id);
    }
  }
}
