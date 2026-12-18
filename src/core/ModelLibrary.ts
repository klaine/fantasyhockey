import * as THREE from 'three';
import { GLTFLoader, type GLTF } from 'three/examples/jsm/loaders/GLTFLoader.js';
import * as SkeletonUtils from 'three/examples/jsm/utils/SkeletonUtils.js';

export type KayKitModelKey = 'barbarian' | 'knight' | 'mage' | 'rogue' | 'rogue_hooded';

const MODEL_PATHS: Record<KayKitModelKey, string> = {
  barbarian: './models/Barbarian.glb',
  knight: './models/Knight.glb',
  mage: './models/Mage.glb',
  rogue: './models/Rogue.glb',
  rogue_hooded: './models/Rogue_Hooded.glb',
};

export interface ClonedKayKitRig {
  scene: THREE.Object3D;
  clips: Map<string, THREE.AnimationClip>;
  bones: Map<string, THREE.Object3D>;
  meshes: Map<string, THREE.Mesh>;
}

/**
 * Loads and caches the CC0 KayKit Adventurers rigged GLB character models once,
 * providing fast SkeletonUtils clones with indexed bone sockets and 76 skeletal animations.
 */
export class ModelLibrary {
  private static readonly cache = new Map<KayKitModelKey, GLTF>();
  private static loaded = false;

  public static async loadAll(): Promise<void> {
    if (this.loaded) return;
    const loader = new GLTFLoader();
    const entries = Object.entries(MODEL_PATHS) as [KayKitModelKey, string][];

    await Promise.all(
      entries.map(
        ([key, path]) =>
          new Promise<void>((resolve, reject) => {
            loader.load(
              path,
              (gltf) => {
                this.cache.set(key, gltf);
                resolve();
              },
              undefined,
              (err) => {
                console.error(`Failed to load CC0 model ${path}:`, err);
                reject(err);
              }
            );
          })
      )
    );
    this.loaded = true;
  }

  public static clone(key: KayKitModelKey): ClonedKayKitRig {
    const gltf = this.cache.get(key);
    if (!gltf) {
      throw new Error(`ModelLibrary: "${key}" not loaded. Call ModelLibrary.loadAll() first.`);
    }

    const scene = SkeletonUtils.clone(gltf.scene);
    const bones = new Map<string, THREE.Object3D>();
    const meshes = new Map<string, THREE.Mesh>();

    scene.traverse((obj) => {
      if (obj.name) {
        bones.set(obj.name, obj);
        // Three.js GLTFLoader strips dots from node names (e.g. "handslot.r" -> "handslotr")
        const normalized = obj.name.toLowerCase().replace(/[^a-z0-9]/g, '');
        if (!bones.has(normalized)) {
          bones.set(normalized, obj);
        }
      }
      if ((obj as THREE.Mesh).isMesh) {
        const m = obj as THREE.Mesh;
        m.frustumCulled = false; // prevent skinned mesh popping at screen edges
        if (m.name) meshes.set(m.name, m);
      }
    });

    const clips = new Map<string, THREE.AnimationClip>();
    for (const clip of gltf.animations) {
      clips.set(clip.name, clip);
    }

    return { scene, clips, bones, meshes };
  }
}
