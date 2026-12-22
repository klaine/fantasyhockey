import * as THREE from 'three';

export type Mood = 'calm' | 'focused' | 'fierce' | 'happy' | 'dazed';

/** lids 0 open..1 shut, brow lift and inward tilt, mouth height and width. */
const MOODS: Record<Mood, { lids: number; lift: number; tilt: number; mouthH: number; mouthW: number }> = {
  calm: { lids: 0.28, lift: 0, tilt: 0, mouthH: 1, mouthW: 1 },
  focused: { lids: 0.4, lift: -0.02, tilt: 0.16, mouthH: 0.9, mouthW: 0.9 },
  fierce: { lids: 0.34, lift: -0.035, tilt: 0.38, mouthH: 3.2, mouthW: 1.1 },
  happy: { lids: 0.2, lift: 0.045, tilt: -0.2, mouthH: 3.6, mouthW: 1.5 },
  dazed: { lids: 0.66, lift: 0.03, tilt: -0.3, mouthH: 2.8, mouthW: 0.7 },
};

/** The moving parts of a face: eyelids, brows, mouth and gaze. */
export class FaceRig {
  public readonly lids = new THREE.Bone();
  public readonly gaze = new THREE.Bone();
  public readonly mouth = new THREE.Bone();
  public readonly brows: { bone: THREE.Bone; side: number; y: number; tilt: number }[] = [];
  private readonly now = { ...MOODS.calm };
  private blinkIn = 1 + Math.random() * 4;
  private glanceIn = Math.random() * 3;
  private glance = 0;

  public addBrow(side: number, x: number, y: number, z: number, tilt: number): THREE.Bone {
    const bone = new THREE.Bone();
    bone.position.set(x, y, z);
    bone.rotation.z = tilt;
    this.brows.push({ bone, side, y, tilt });
    return bone;
  }

  public update(delta: number, mood: Mood): void {
    const target = MOODS[mood];
    const ease = 1 - Math.exp(-delta * 12);
    const n = this.now;
    for (const key of ['lids', 'lift', 'tilt', 'mouthH', 'mouthW'] as const) n[key] += (target[key] - n[key]) * ease;

    this.blinkIn -= delta;
    if (this.blinkIn < -0.13) this.blinkIn = 1.6 + Math.random() * 3.6;
    const blink = this.blinkIn < 0 ? Math.sin((-this.blinkIn / 0.13) * Math.PI) : 0;
    this.lids.scale.y = Math.max(0.02, n.lids + (1 - n.lids) * blink);

    this.glanceIn -= delta;
    if (this.glanceIn < 0) {
      this.glanceIn = 0.7 + Math.random() * 2.4;
      this.glance = (Math.random() - 0.5) * 0.05;
    }
    this.gaze.position.x += (this.glance - this.gaze.position.x) * (1 - Math.exp(-delta * 22));

    for (const b of this.brows) {
      b.bone.position.y = b.y + n.lift;
      b.bone.rotation.z = b.tilt - b.side * n.tilt * -1;
    }
    this.mouth.scale.set(n.mouthW, n.mouthH, 1);
  }
}
