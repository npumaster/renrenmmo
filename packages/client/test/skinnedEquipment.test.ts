import * as THREE from 'three';
import { describe, expect, it, vi } from 'vitest';
import { disposeSkeletons, equipmentBindings, skipBareBones } from '../src/skinnedEquipment';

function fixture() {
  const target = new THREE.Group(), source = new THREE.Group();
  const names = ['root', 'spine_01', 'upperarm_l', 'lowerarm_l', 'hand_l'];
  const bones = names.map(name => { const bone = new THREE.Bone(); bone.name = name; target.add(bone); return bone; });
  function part(name: string) {
    const group = new THREE.Group(); group.name = name; source.add(group);
    const geometry = new THREE.BufferGeometry();
    geometry.setAttribute('position', new THREE.Float32BufferAttribute([0, 0, 0], 3));
    geometry.setAttribute('skinIndex', new THREE.Uint16BufferAttribute([0, 0, 0, 0], 4));
    geometry.setAttribute('skinWeight', new THREE.Float32BufferAttribute([1, 0, 0, 0], 4));
    const mesh = new THREE.SkinnedMesh<THREE.BufferGeometry, THREE.Material>(geometry, new THREE.MeshStandardMaterial());
    const sourceBones = names.map(name => { const bone = new THREE.Bone(); bone.name = `${name}_3`; return bone; });
    mesh.bind(new THREE.Skeleton(sourceBones));
    group.add(mesh);
    return mesh;
  }
  const chest = part('Outfit_chest'), shoulders = part('Outfit_shoulders');
  return { target, source, bones, chest, shoulders };
}

describe('纯骨骼分支', () => {
  it('不参与绘制遍历的关节仍参与蒙皮，挂上新物件后立即恢复整条路径', () => {
    const model = new THREE.Group(), hand = new THREE.Bone(), finger = new THREE.Bone(), foot = new THREE.Bone();
    model.add(hand, foot);
    hand.add(finger);
    const skeleton = new THREE.Skeleton([hand, finger, foot]);
    const restore = skipBareBones(model);
    const visible = () => {
      const nodes: THREE.Object3D[] = [];
      model.traverseVisible(node => nodes.push(node));
      return nodes;
    };
    expect(visible()).toEqual([model]);
    model.position.x = 1;
    hand.position.y = 2;
    finger.position.z = 3;
    model.updateMatrixWorld();
    skeleton.update();
    expect([...skeleton.boneMatrices!.slice(28, 31)]).toEqual([1, 2, 3]);
    const item = new THREE.Mesh();
    finger.add(item);
    expect(visible()).toEqual([model, hand, finger, item]);
    expect(foot.visible).toBe(false);
    restore();
    expect(foot.visible).toBe(true);
  });

  it('已有挂件和原本就隐藏的分支不受影响，释放时解绑监听', () => {
    const model = new THREE.Group(), a = new THREE.Bone(), b = new THREE.Bone(), c = new THREE.Bone();
    model.add(a, b, c);
    a.add(new THREE.Mesh());
    b.visible = false;
    const restore = skipBareBones(model);
    expect([a.visible, b.visible, c.visible]).toEqual([true, false, false]);
    restore();
    expect([a.visible, b.visible, c.visible]).toEqual([true, false, true]);
    c.visible = false;
    c.add(new THREE.Mesh());
    expect(c.visible).toBe(false);
  });
});

describe('蒙皮装备完整性', () => {
  it('胸甲和肩甲所有子网格都映射到当前人物骨骼，保留原骨骼数字', () => {
    const { target, source, bones, chest, shoulders } = fixture();
    expect(equipmentBindings(target, source, ['Outfit_chest', 'Outfit_shoulders']))
      .toEqual([{ original: chest, bones }, { original: shoulders, bones }]);
    expect(chest.skeleton.bones[1].name).toBe('spine_01_3');
    expect(target.children).toHaveLength(bones.length);
  });

  it.each(['missing-part', 'empty-part', 'missing-bone', 'not-bone', 'missing-weights', 'wrong-material', 'static-mesh'])(
    '第二个部件不完整时整件装备拒绝绑定：%s', reason => {
      const { target, source, shoulders } = fixture();
      const wrapper = source.getObjectByName('Outfit_shoulders')!;
      if (reason === 'missing-part') wrapper.removeFromParent();
      if (reason === 'empty-part') wrapper.clear();
      if (reason === 'missing-bone') shoulders.skeleton.bones.at(-1)!.name = 'missing_3';
      if (reason === 'not-bone') {
        target.getObjectByName('hand_l')!.removeFromParent();
        const invalid = new THREE.Object3D(); invalid.name = 'hand_l'; target.add(invalid);
      }
      if (reason === 'missing-weights') shoulders.geometry.deleteAttribute('skinWeight');
      if (reason === 'wrong-material') shoulders.material = new THREE.MeshBasicMaterial();
      if (reason === 'static-mesh') { wrapper.clear(); wrapper.add(new THREE.Mesh()); }
      expect(equipmentBindings(target, source, ['Outfit_chest', 'Outfit_shoulders'])).toBeNull();
      expect(target.children.some(child => child instanceof THREE.Mesh)).toBe(false);
    },
  );

  it('移除实例只释放自己的骨骼纹理，同一骨架只释放一次', () => {
    const { source, chest, shoulders } = fixture();
    shoulders.skeleton = chest.skeleton;
    chest.skeleton.computeBoneTexture();
    const texture = chest.skeleton.boneTexture!;
    const textureDispose = vi.spyOn(texture, 'dispose');
    const skeletonDispose = vi.spyOn(chest.skeleton, 'dispose');
    const geometryDispose = vi.spyOn(chest.geometry, 'dispose');
    const materialDispose = vi.spyOn(chest.material as THREE.Material, 'dispose');
    disposeSkeletons(source);
    expect(skeletonDispose).toHaveBeenCalledTimes(1);
    expect(textureDispose).toHaveBeenCalledTimes(1);
    expect(chest.skeleton.boneTexture).toBeNull();
    expect(geometryDispose).not.toHaveBeenCalled();
    expect(materialDispose).not.toHaveBeenCalled();
  });
});
