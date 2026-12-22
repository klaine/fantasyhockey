import * as THREE from 'three';
import { RINK_DIMENSIONS } from '../config/settings';

/** Things a player can do that a lesson may be waiting for. */
export type TutorialEvent =
  | 'gate'
  | 'pass'
  | 'onNet'
  | 'slapOnNet'
  | 'trick'
  | 'check'
  | 'poke'
  | 'skill'
  | 'spell'
  | 'faceoff'
  | 'goal';

interface Spot {
  x: number;
  z: number;
}

export interface TutorialLesson {
  title: string;
  /** `{shoot}`-style names are swapped for the key or button of the device in use. */
  how: string;
  event: TutorialEvent;
  goal: number;
  start: Spot;
  /** A teammate standing ready for a pass. */
  mate?: Spot;
  /** An opponent who has the puck. */
  opponent?: Spot;
}

export const TUTORIAL_LESSONS: readonly TutorialLesson[] = [
  {
    title: 'Skating',
    how: 'Steer with {steer} through the glowing rings. Hold {sprint} to sprint.',
    event: 'gate',
    goal: 4,
    start: { x: -8, z: 0 },
  },
  {
    title: 'Passing',
    how: 'Face your teammate and tap {pass}. You take over whoever has the puck, so pass it back.',
    event: 'pass',
    goal: 3,
    start: { x: -3, z: -4 },
    mate: { x: 5, z: 4 },
  },
  {
    title: 'Wrist shot',
    how: 'Tap {shoot} to put the puck on net. Steer up or down to pick a side.',
    event: 'onNet',
    goal: 2,
    start: { x: 15, z: -3 },
  },
  {
    title: 'Slap shot',
    how: 'Hold {shoot} to wind up, then let go. It is harder, but slower to get away.',
    event: 'slapOnNet',
    goal: 1,
    start: { x: 11, z: 2 },
  },
  {
    title: 'Deke and trick shot',
    how: 'Press {deke}, then quickly tap {shoot}. How you steer during the deke picks the trick.',
    event: 'trick',
    goal: 2,
    start: { x: 13, z: 0 },
  },
  {
    title: 'Body check',
    how: 'Without the puck, skate at the opponent and press {shoot} to knock them down.',
    event: 'check',
    goal: 1,
    start: { x: -4, z: 0 },
    opponent: { x: 4, z: 0 },
  },
  {
    title: 'Poke check',
    how: 'Get close with your stick near the puck and tap {pass} to poke it loose. Safer than a hit.',
    event: 'poke',
    goal: 1,
    start: { x: -4, z: 0 },
    opponent: { x: 4, z: 0 },
  },
  {
    title: 'Character skill',
    how: 'Every player has their own skill. Press {skill} to use it, then it has to recharge.',
    event: 'skill',
    goal: 1,
    start: { x: 2, z: 0 },
  },
  {
    title: 'Coach spell',
    how: 'Good play fills the coach meter. It is full now: cast a spell with {spell}.',
    event: 'spell',
    goal: 1,
    start: { x: 2, z: 0 },
  },
  {
    title: 'Faceoff',
    how: 'Wait for the puck to drop, then tap {shoot} or {pass}. Too early and you lose the draw.',
    event: 'faceoff',
    goal: 1,
    start: { x: 0, z: 0 },
  },
  {
    title: 'Beat the goalie',
    how: 'Put it together: skate in and score. Cut across the net or use a trick shot.',
    event: 'goal',
    goal: 1,
    start: { x: 1, z: 0 },
  },
];

const GATES: readonly Spot[] = [
  { x: -1, z: -5 },
  { x: 7, z: 5 },
  { x: 14, z: -4 },
  { x: 4, z: 0 },
];
const GATE_RADIUS = 1.6;
const PASSED_PAUSE_SEC = 1.6;

/** Progress through the lessons. GameController sets up each drill and reports what the player did. */
export class Tutorial {
  public count = 0;
  public state: 'active' | 'passed' | 'complete' = 'active';
  public timer = 0;
  public hint = '';
  /** Seconds until the drill is set up again, or null while it is running. */
  public resetIn: number | null = null;
  /** How long nobody has had the puck. */
  public looseFor = 0;
  public sincePoke = 99;
  public opponentHadPuck = false;
  public lastPasser: string | null = null;
  public patrol = 1;
  public readonly gate = new THREE.Group();
  private readonly gateBeam: THREE.Mesh;

  constructor(public index: number) {
    this.index = THREE.MathUtils.clamp(index, 0, TUTORIAL_LESSONS.length - 1);
    const mat = new THREE.MeshBasicMaterial({ color: '#ffd466', transparent: true, opacity: 0.9, depthWrite: false });
    const ring = new THREE.Mesh(new THREE.RingGeometry(GATE_RADIUS - 0.22, GATE_RADIUS, 48).rotateX(-Math.PI / 2), mat);
    const beamMat = mat.clone();
    beamMat.opacity = 0.16;
    beamMat.side = THREE.DoubleSide;
    this.gateBeam = new THREE.Mesh(
      new THREE.CylinderGeometry(GATE_RADIUS, GATE_RADIUS, 1.6, 40, 1, true).translate(0, 0.8, 0),
      beamMat
    );
    this.gate.add(ring, this.gateBeam);
    this.gate.visible = false;
  }

  public get lesson(): TutorialLesson {
    return TUTORIAL_LESSONS[this.index];
  }

  /** Returns true when this finished the lesson. */
  public note(event: TutorialEvent): boolean {
    if (this.state !== 'active' || event !== this.lesson.event) return false;
    this.count++;
    this.hint = '';
    if (this.count < this.lesson.goal) return false;
    this.state = 'passed';
    this.timer = PASSED_PAUSE_SEC;
    return true;
  }

  public goTo(index: number): void {
    this.index = THREE.MathUtils.clamp(index, 0, TUTORIAL_LESSONS.length - 1);
    this.state = 'active';
    this.count = 0;
    this.hint = '';
  }

  /** Moves on once a lesson is passed. The last one stays open for free practice. */
  public advance(): void {
    if (this.index === TUTORIAL_LESSONS.length - 1) this.state = 'complete';
    else this.goTo(this.index + 1);
  }

  /** Shows the next ring and returns true when the skater reaches it. */
  public stepGate(x: number, z: number, elapsed: number): boolean {
    const spot = GATES[this.count];
    this.gate.visible = this.lesson.event === 'gate' && this.state === 'active' && spot !== undefined;
    if (!this.gate.visible) return false;
    this.gate.position.set(spot.x, RINK_DIMENSIONS.iceY + 0.03, spot.z);
    this.gateBeam.scale.y = 1 + Math.sin(elapsed * 4) * 0.18;
    return Math.hypot(x - spot.x, z - spot.z) < GATE_RADIUS;
  }

  public dispose(): void {
    this.gate.removeFromParent();
    this.gate.traverse((o) => {
      if (o instanceof THREE.Mesh) {
        o.geometry.dispose();
        (o.material as THREE.Material).dispose();
      }
    });
  }
}
