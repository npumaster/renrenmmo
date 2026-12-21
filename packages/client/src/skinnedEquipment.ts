import * as THREE from 'three';
import { outfitTargetBoneName } from './equipmentModels';

export interface EquipmentBinding { original: THREE.SkinnedMesh; bones: THREE.Bone[] }

/** 先校验整个部件再创建副本，不能只挂上一片肩甲就宣布整件衣服已经遮住身体。 */
export function equipmentBindings(target: THREE.Object3D, source: THREE.Object3D, parts: readonly string[]): EquipmentBinding[] | null {
  const result: EquipmentBinding[] = [];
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
      const sourceRoot = skeleton.bones[0].name;
      const bones: THREE.Bone[] = [];
      for (const bone of skeleton.bones) {
        const targetBone = target.getObjectByName(outfitTargetBoneName(bone.name, sourceRoot));
        if (!(targetBone instanceof THREE.Bone)) return null;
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
