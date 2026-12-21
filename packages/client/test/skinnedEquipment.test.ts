import * as THREE from 'three';
import { readFileSync } from 'node:fs';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import { describe, expect, it, vi } from 'vitest';
import { disposeSkeletons, equipmentBindings, equipmentSkin, skipBareBones } from '../src/skinnedEquipment';
import { lodInput } from '../src/playerLod';
import { simplifyPlayer } from '../src/playerLodSimplify';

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
  it('同一身体只索引一次，换人后不共用骨骼；缓存命中后仍校验整件装备', () => {
    const { target, source, bones, shoulders } = fixture();
    const parts = ['Outfit_chest', 'Outfit_shoulders'];
    const traverse = vi.spyOn(target, 'traverse');
    const first = equipmentBindings(target, source, parts)!;
    expect(equipmentBindings(target, source, parts)![0].bones[0]).toBe(bones[0]);
    expect(traverse).toHaveBeenCalledOnce();
    const other = fixture();
    const a = equipmentSkin(first[0]), b = equipmentSkin(equipmentBindings(other.target, source, parts)![0]);
    expect(a.geometry).toBe(b.geometry);
    expect(a.skeleton.bones[0]).toBe(bones[0]);
    expect(b.skeleton.bones[0]).toBe(other.bones[0]);
    expect(a.skeleton.boneInverses[0]).not.toBe(b.skeleton.boneInverses[0]);
    const free = vi.spyOn(a.geometry, 'dispose');
    const sourceGeometry = first[0].original.geometry;
    sourceGeometry.dispose();
    expect(free).toHaveBeenCalledOnce();
    expect(equipmentSkin(first[0]).geometry).not.toBe(a.geometry);
    sourceGeometry.dispose();
    expect(free).toHaveBeenCalledOnce();
    shoulders.geometry.deleteAttribute('skinWeight');
    expect(equipmentBindings(target, source, parts)).toBeNull();
  });

  it.each(['male', 'female'])('%s 全部服装逐顶点保持关节、权重和逆绑定矩阵，源几何体不变', async model => {
    const loader = new GLTFLoader().register(parser => {
      parser.loadTextureImage = async () => new THREE.Texture();
      return { name: 'test-texture' };
    });
    let before = 0, after = 0;
    for (const style of ['knight', 'mail', 'wizard', 'ranger', 'peasant']) {
      const file = new URL('../public/models/outfits-v2/' + model + '_' + style + '.glb', import.meta.url);
      const { scene } = await loader.parseAsync(Uint8Array.from(readFileSync(file)).buffer, '');
      scene.traverse(original => {
        if (!(original instanceof THREE.SkinnedMesh)) return;
        const bones = original.skeleton.bones;
        const source = original.geometry, indices = source.attributes.skinIndex;
        const { geometry, skeleton } = equipmentSkin({ original, bones });
        before += bones.length; after += skeleton.bones.length;
        expect(geometry.index).toBe(source.index);
        expect(geometry.attributes.skinWeight).toBe(source.attributes.skinWeight);
        expect(geometry.attributes.position).toBe(source.attributes.position);
        expect(source.attributes.skinIndex).toBe(indices);
        const remap = skeleton.bones.map(bone => bones.indexOf(bone));
        expect(skeleton.boneInverses.every((m, i) => m.equals(original.skeleton.boneInverses[remap[i]]))).toBe(true);
        let mismatches = 0;
        for (let i = 0; i < indices.count; i++) for (let c = 0; c < 4; c++) {
          const slot = geometry.attributes.skinIndex.getComponent(i, c);
          if (remap[slot] !== indices.getComponent(i, c)) mismatches++;
        }
        expect(mismatches).toBe(0);
      });
    }
    expect(after).toBeGreaterThan(0);
    expect(after).toBeLessThan(before);
  });

  it.each(['male', 'female'])('%s 五套服装的远景索引只使用原有顶点，紧凑矩阵表不改变减面结果', async model => {
    const loader = new GLTFLoader().register(parser => {
      parser.loadTextureImage = async () => new THREE.Texture();
      return { name: 'test-texture' };
    });
    for (const style of ['knight', 'mail', 'wizard', 'ranger', 'peasant']) {
      const file = new URL('../public/models/outfits-v2/' + model + '_' + style + '.glb', import.meta.url);
      const { scene } = await loader.parseAsync(Uint8Array.from(readFileSync(file)).buffer, '');
      const parts: THREE.SkinnedMesh[] = [];
      scene.traverse(mesh => { if (mesh instanceof THREE.SkinnedMesh) parts.push(mesh); });
      let saved = 0;
      for (const original of parts) {
        const { geometry } = equipmentSkin({ original, bones: original.skeleton.bones });
        const input = lodInput(geometry);
        if (!input) continue;
        const reduced = await simplifyPlayer(input);
        if (!reduced) continue;
        const source = await simplifyPlayer(lodInput(original.geometry)!);
        expect(reduced.length).toBe(source?.length);
        expect(reduced.every((index, i) => index === source![i] && index < geometry.attributes.position.count)).toBe(true);
        saved += input.indices.length - reduced.length;
      }
      expect(saved, style).toBeGreaterThan(0);
    }
  });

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
