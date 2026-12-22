import * as THREE from 'three';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';

const SAMPLE_TIMES = [0, 0.83, 2.9, 7.7];

/**
 * Joins meshes under `root` that share a material and never move into one mesh each. Anything `animate` moves, scales
 * or hides at the sampled times is left alone, as is everything instanced or
 * skinned. Transparent meshes only merge on request, because they can then no longer be sorted by distance.
 */
export function mergeStatic(
  root: THREE.Object3D,
  animate?: (elapsed: number) => void,
  includeTransparent = false
): void {
  root.updateMatrixWorld(true);
  const moving = new Set<THREE.Object3D>();
  if (animate) {
    const before = new Map<THREE.Object3D, string>();
    const stamp = (o: THREE.Object3D): string => {
      o.updateMatrix();
      return `${o.visible}|${o.matrix.elements.join()}`;
    };
    for (const t of SAMPLE_TIMES) {
      animate(t);
      root.traverse((o) => {
        const now = stamp(o);
        const old = before.get(o);
        if (old === undefined) before.set(o, now);
        else if (old !== now) moving.add(o);
      });
    }
    root.updateMatrixWorld(true);
  }

  const toRoot = root.matrixWorld.clone().invert();
  const groups = new Map<string, THREE.Mesh[]>();
  const collect = (o: THREE.Object3D): void => {
    if (moving.has(o) || !o.visible || o.userData.keepSeparate) return;
    for (const child of o.children) collect(child);
    const mesh = o as THREE.Mesh;
    if (!mesh.isMesh || mesh === root || (mesh as THREE.InstancedMesh).isInstancedMesh || (mesh as THREE.SkinnedMesh).isSkinnedMesh) return;
    const mat = mesh.material;
    if (Array.isArray(mat) || (mat.transparent && !includeTransparent) || mesh.renderOrder !== 0 || mesh.layers.mask !== 1) return;
    if (mesh.children.length > 0 || Object.keys(mesh.geometry.morphAttributes).length > 0) return;
    const attrs = Object.entries(mesh.geometry.attributes)
      .map(([name, a]) => `${name}${a.itemSize}${a.array.constructor.name}${a.normalized}`)
      .sort()
      .join();
    const key = `${mat.uuid}|${mesh.castShadow}|${mesh.receiveShadow}|${attrs}`;
    const list = groups.get(key);
    if (list) list.push(mesh);
    else groups.set(key, [mesh]);
  };
  collect(root);

  const uses = new Map<THREE.BufferGeometry, number>();
  root.traverse((o) => {
    const g = (o as THREE.Mesh).geometry;
    if (g) uses.set(g, (uses.get(g) ?? 0) + 1);
  });

  const local = new THREE.Matrix4();
  for (const list of groups.values()) {
    if (list.length < 2) continue;
    const parts = list.map((mesh) => {
      local.multiplyMatrices(toRoot, mesh.matrixWorld);
      const g = mesh.geometry.index ? mesh.geometry.clone() : withIndex(mesh.geometry.clone());
      g.applyMatrix4(local);
      if (local.determinant() < 0) flipWinding(g);
      return g;
    });
    const geometry = mergeGeometries(parts, false);
    for (const p of parts) p.dispose();
    if (!geometry) continue;
    const merged = new THREE.Mesh(geometry, list[0].material);
    merged.name = 'merged_static';
    merged.castShadow = list[0].castShadow;
    merged.receiveShadow = list[0].receiveShadow;
    for (const mesh of list) {
      mesh.removeFromParent();
      const left = (uses.get(mesh.geometry) ?? 1) - 1;
      uses.set(mesh.geometry, left);
      if (left === 0) mesh.geometry.dispose();
    }
    root.add(merged);
  }
}

function withIndex(g: THREE.BufferGeometry): THREE.BufferGeometry {
  const index = new Array<number>(g.attributes.position.count);
  for (let i = 0; i < index.length; i++) index[i] = i;
  g.setIndex(index);
  return g;
}

function flipWinding(g: THREE.BufferGeometry): void {
  const index = g.index!;
  for (let i = 0; i < index.count; i += 3) {
    const a = index.getX(i);
    index.setX(i, index.getX(i + 1));
    index.setX(i + 1, a);
  }
}
