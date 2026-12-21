import * as THREE from 'three';
import { outfitTargetBoneName } from './equipmentModels';

export interface EquipmentBinding { original: THREE.SkinnedMesh; bones: THREE.Bone[] }

// 身体更换时会创建新的模型根。只索引绑定时已存在的骨架，换装增加的挂件不能覆盖同名关节。
const rigs = new WeakMap<THREE.Object3D, Map<string, THREE.Bone | null>>();
const jointNames = new WeakMap<THREE.Skeleton, string[]>();

interface Palette { geometry: THREE.BufferGeometry; joints: number[] }
const palettes = new WeakMap<THREE.BufferGeometry, Palette | null>();

/** 保留每个顶点的四个索引（包括零权重项），只缩小绘制时上传的矩阵表。 */
function compactPalette(source: THREE.BufferGeometry, count: number): Palette | null {
  const attr = source.attributes.skinIndex;
  if (count > 256 || attr.normalized || attr.itemSize !== 4 || attr.count !== source.attributes.position.count ||
      Object.keys(source.morphAttributes).length) return null;
  const indices = new Uint8Array(attr.count * 4);
  const slots = new Int16Array(count).fill(-1), joints: number[] = [];
  for (let i = 0; i < attr.count; i++) for (let c = 0; c < 4; c++) {
    const id = attr.getComponent(i, c);
    if (!Number.isInteger(id) || id < 0 || id >= count) return null;
    if (slots[id] < 0) {
      slots[id] = joints.length;
      joints.push(id);
    }
    indices[i * 4 + c] = slots[id];
  }
  if (!joints.length || joints.length === count) return null;
  const geometry = new THREE.BufferGeometry();
  geometry.attributes = { ...source.attributes, skinIndex: new THREE.BufferAttribute(indices, 4) };
  geometry.setIndex(source.index);
  geometry.groups = source.groups;
  geometry.setDrawRange(source.drawRange.start, source.drawRange.count);
  function release(): void {
    source.removeEventListener('dispose', release);
    palettes.delete(source);
    geometry.attributes = { skinIndex: geometry.attributes.skinIndex };
    geometry.setIndex(null);
    geometry.dispose();
  }
  source.addEventListener('dispose', release);
  return { geometry, joints };
}

/** 全套装备校验通过后再压缩。即使复用索引，每个部件仍使用自己的逆绑定矩阵和角色骨骼。 */
export function equipmentSkin({ original, bones }: EquipmentBinding) {
  const source = original.geometry;
  let palette = palettes.get(source);
  if (palette === undefined) {
    palette = compactPalette(source, bones.length);
    palettes.set(source, palette);
  }
  const inverses = original.skeleton.boneInverses;
  if (palette && palette.joints.every(i => i < bones.length)) {
    return {
      geometry: palette.geometry,
      skeleton: new THREE.Skeleton(palette.joints.map(i => bones[i]), palette.joints.map(i => inverses[i].clone())),
    };
  }
  return { geometry: source, skeleton: new THREE.Skeleton(bones, inverses.map(m => m.clone())) };
}

function bodyNodes(target: THREE.Object3D): Map<string, THREE.Bone | null> {
  const cached = rigs.get(target);
  if (cached) return cached;
  const index = new Map<string, THREE.Bone | null>();
  target.traverse(node => {
    // 保留 getObjectByName 的首个命中规则，但不持有可被卸下的发型、背包等对象。
    if (node.name && !index.has(node.name)) index.set(node.name, node instanceof THREE.Bone ? node : null);
  });
  rigs.set(target, index);
  return index;
}

/** 先校验整个部件再创建副本，不能只挂上一片肩甲就宣布整件衣服已经遮住身体。 */
export function equipmentBindings(target: THREE.Object3D, source: THREE.Object3D, parts: readonly string[]): EquipmentBinding[] | null {
  const result: EquipmentBinding[] = [];
  const nodes = bodyNodes(target);
  for (const part of parts) {
    const wrapper = source.getObjectByName(part);
    if (!wrapper) return null;
    const meshes: THREE.Mesh[] = [];
    wrapper.traverse(child => { if (child instanceof THREE.Mesh) meshes.push(child); });
    if (!meshes.length) return null;
    for (const original of meshes) {
      if (!(original instanceof THREE.SkinnedMesh)) return null;
      const skeleton = original.skeleton;
      if (!skeleton?.bones.length || skeleton.bones.length !== skeleton.boneInverses.length ||
        !original.geometry.getAttribute('position') || !original.geometry.getAttribute('skinIndex') ||
        !original.geometry.getAttribute('skinWeight')) return null;
      const materials = Array.isArray(original.material) ? original.material : [original.material];
      if (!materials.length || materials.some(material => !(material instanceof THREE.MeshStandardMaterial))) return null;
      let names = jointNames.get(skeleton);
      if (!names) {
        const root = skeleton.bones[0].name;
        names = skeleton.bones.map(bone => outfitTargetBoneName(bone.name, root));
        jointNames.set(skeleton, names);
      }
      const bones: THREE.Bone[] = [];
      for (const name of names) {
        const targetBone = nodes.get(name);
        if (!targetBone) return null;
        bones.push(targetBone);
      }
      result.push({ original, bones });
    }
  }
  return result.length ? result : null;
}

/** 只释放实例在渲染时创建的骨骼纹理，共享的几何体和材质由各自所有者管理。 */
export function disposeSkeletons(root: THREE.Object3D): void {
  const skeletons = new Set<THREE.Skeleton>();
  root.traverse(child => { if (child instanceof THREE.SkinnedMesh) skeletons.add(child.skeleton); });
  for (const skeleton of skeletons) skeleton.dispose();
}

/** 纯骨骼分支没有物体可绘制。Three.js 仍逐帧更新隐藏骨骼的世界矩阵和蒙皮。 */
export function skipBareBones(root: THREE.Object3D): () => void {
  const skipped = new Set<THREE.Object3D>();
  // 异步挂载物可能加到任意关节，只恢复通往这个关节的分支。
  function reveal({ target }: { target: THREE.Object3D }): void {
    for (let node: THREE.Object3D | null = target; node && skipped.delete(node); node = node.parent) {
      node.visible = true;
      node.removeEventListener('childadded', reveal);
    }
  }

  function visit(node: THREE.Object3D): boolean {
    let bare = node instanceof THREE.Bone && node.visible;
    for (const child of node.children) if (!visit(child)) bare = false;
    if (bare) {
      skipped.add(node);
      node.visible = false;
      node.addEventListener('childadded', reveal);
    }
    return bare;
  }
  visit(root);
  return () => {
    for (const node of skipped) {
      node.visible = true;
      node.removeEventListener('childadded', reveal);
    }
    skipped.clear();
  };
}
