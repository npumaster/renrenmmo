import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import * as THREE from 'three';
import { defaultAppearance, SKIN_TONES } from '@mmo/shared';
import type { Equipment, ItemId } from '@mmo/shared';
import { CharacterAssets, EntityView } from '../src/entities';
import { CrowdShadows, PLAYER_SHADOW_LAYER } from '../src/crowdShadows';
import { BASE_BODY_LAYERS, npcOutfitRef, wornModelRef } from '../src/equipmentModels';

class ElementStub {
  style = {}; classList = { toggle() {}, add() {}, remove() {} }; parentNode = null;
  ownerDocument = { defaultView: { Element: ElementStub } };
  setAttribute() {} append() {} appendChild() {} remove() {}
}
beforeEach(() => vi.stubGlobal('document', { createElement: () => new ElementStub(), createTextNode: (data: string) => ({ data }) }));
afterEach(() => { vi.restoreAllMocks(); vi.unstubAllGlobals(); });

function model() { return { scene: new THREE.Group(), height: 1.8, animations: [] as THREE.AnimationClip[] }; }

function fixture() {
  const body = model(), skinMap = new THREE.Texture(), bone = new THREE.Bone(); bone.name = 'root'; body.scene.add(bone);
  // 皮肤材质排在旧衣物分区之后，验证贴图查找不依赖 GLB 内部遍历顺序。
  for (const name of [...BASE_BODY_LAYERS, 'Skin']) {
    const material = new THREE.MeshStandardMaterial(); material.name = name;
    if (name === 'Skin' || name === 'Hands') material.map = skinMap;
    const mesh = new THREE.Mesh(new THREE.BoxGeometry(), material); mesh.name = name; body.scene.add(mesh);
  }
  function part(scene: THREE.Object3D, name: string, missingBone = false) {
    const group = new THREE.Group(); group.name = name; scene.add(group);
    const geometry = new THREE.BufferGeometry();
    geometry.setAttribute('position', new THREE.Float32BufferAttribute([0, 0, 0], 3));
    geometry.setAttribute('skinIndex', new THREE.Uint16BufferAttribute([0, 0, 0, 0], 4));
    geometry.setAttribute('skinWeight', new THREE.Float32BufferAttribute([1, 0, 0, 0], 4));
    const material = new THREE.MeshStandardMaterial(); material.name = 'MI_Knight_Cloth';
    const mesh = new THREE.SkinnedMesh(geometry, material), sourceBone = new THREE.Bone();
    sourceBone.name = missingBone ? 'missing' : 'root';
    mesh.bind(new THREE.Skeleton([sourceBone])); group.add(mesh);
    return { geometry, material };
  }
  const assets = new CharacterAssets();
  vi.spyOn(assets, 'cached').mockImplementation(() => ({ model: body, hair: null, anchor: 'male' }));
  vi.spyOn(assets, 'cachedEquipment').mockReturnValue(null);
  const load = vi.fn<CharacterAssets['loadEquipment']>().mockResolvedValue(null);
  vi.spyOn(assets, 'watchEquipment').mockImplementation((item, avatar, show) => {
    const cached = assets.cachedEquipment(item, avatar);
    if (cached) show(cached);
    else void load(item, avatar).then(source => { if (source) show(source); });
    return undefined;
  });
  vi.spyOn(assets, 'cachedNpcOutfit').mockReturnValue(null);
  const loadNpc = vi.spyOn(assets, 'loadNpcOutfit').mockResolvedValue(null);
  function gear(id: ItemId, missingBone = false) {
    const source = model(), ref = wornModelRef(id, 'male')!;
    const resources = ref.parts.map(name => part(source.scene, name, missingBone));
    return { source: { model: source, parts: ref.parts, covers: ref.covers }, resources };
  }
  function create(kind: 'player' | 'npc' = 'player', isSelf = true) {
    return new EntityView({ id: 1, kind, name: '换装验证', hp: 100, maxHp: 100,
      appearance: { ...defaultAppearance('male'), skinTone: 'skin-3' } }, isSelf, assets, {});
  }
  function npcOutfit(missingBone = false) {
    const source = model(), ref = npcOutfitRef('male');
    const resources = ref.parts.map(name => part(source.scene, name, missingBone));
    for (const { material } of resources) {
      material.name = 'MI_Peasant_Cloth';
      material.color.setHex(0x8d6a45);
      material.roughness = .81;
    }
    return { source: { model: source, parts: ref.parts, covers: ref.covers }, resources };
  }
  return { body, skinMap, assets, load, loadNpc, gear, npcOutfit, create };
}

function bodyMaterial(view: EntityView, layer: string) {
  return (view.root.getObjectByName(layer) as THREE.Mesh<THREE.BufferGeometry, THREE.MeshStandardMaterial>).material;
}
function bodyVisible(view: EntityView, layer: string) {
  return bodyMaterial(view, layer).visible;
}
async function settled() { await Promise.resolve(); await Promise.resolve(); }

describe('基础身体与服务器装备的显示分层', () => {
  it('简化投影按矩阵槽位比较，站定和只缩小数量时无需上传', () => {
    const shadows = new CrowdShadows(), attr = shadows.mesh.instanceMatrix;
    const a = new THREE.Group(), b = new THREE.Group(), c = new THREE.Group();
    a.position.x = 1.23; b.position.x = 4.56; c.position.x = 7.89;
    function draw(...people: THREE.Group[]) {
      attr.clearUpdateRanges();
      shadows.begin();
      for (const actor of people) shadows.add(actor, 1.8);
      shadows.finish();
      expect(shadows.mesh.count).toBe(people.length);
      return attr.updateRanges;
    }
    expect(draw(a, b, c)).toEqual([{ start: 0, count: 48 }]);
    expect(draw(a, b, c)).toEqual([]);
    b.position.z += .25;
    expect(draw(a, b, c)).toEqual([{ start: 16, count: 16 }]);
    expect(draw(a, b)).toEqual([]);
    expect(draw(a, c)).toEqual([{ start: 16, count: 16 }]);
    expect(draw()).toEqual([]);
    expect(shadows.mesh.visible).toBe(false);
    shadows.dispose();
  });

  it('同帧装上四件防具只生成最终的身体索引，快速换装和卸下不会套用旧遮盖', () => {
    const f = fixture(), view = f.create();
    const update = vi.fn(), dispose = vi.fn();
    Reflect.set(view, 'bodyBatch', { update, dispose });
    vi.mocked(f.assets.cachedEquipment).mockImplementation(id => f.gear(id).source);
    const gear = { chest: 'mail_chest_2', hands: 'mail_hands_2', feet: 'mail_feet_2', legs: 'mail_legs_2' } as const;
    view.setEquipment(gear);
    expect(update).not.toHaveBeenCalled();
    view.update(0);
    const hidden = Object.values(gear).flatMap(item => wornModelRef(item, 'male')!.covers);
    expect(update).toHaveBeenCalledExactlyOnceWith(new Set(hidden));
    update.mockClear();
    view.setEquipment({ hands: gear.hands });
    view.setEquipment({ chest: gear.chest });
    view.setEquipment({});
    view.update(0);
    view.update(.016);
    expect(update).toHaveBeenCalledExactlyOnceWith(new Set());
    view.setEquipment(gear);
    view.dispose();
    expect(dispose).toHaveBeenCalledOnce();
    expect(Reflect.get(view, 'pendingBodyLayers')).toBeUndefined();
  });

  it('同款不同顺序到达共用合批几何体，卸下主片时恢复其他槽位，最后离场才释放', () => {
    const f = fixture();
    const chest = f.gear('plate_chest_1').source, hands = f.gear('plate_hands_1').source;
    const primary = chest.model.scene.getObjectByName('Outfit_chest')!.children[0] as THREE.SkinnedMesh;
    const secondary = hands.model.scene.getObjectByName('Outfit_hands')!.children[0] as THREE.SkinnedMesh;
    secondary.material = primary.material;
    for (const part of [primary, secondary]) part.geometry.setIndex([0, 0, 0]);
    vi.mocked(f.assets.cachedEquipment).mockImplementation(id => id === 'plate_chest_1' ? chest : hands);
    const a = f.create(), b = f.create('player', false);
    a.setEquipment({ hands: 'plate_hands_1' });
    a.setEquipment({ chest: 'plate_chest_1', hands: 'plate_hands_1' });
    b.installPendingOutfit();
    b.setEquipment({ chest: 'plate_chest_1', hands: 'plate_hands_1' });
    b.installPendingEquipment(2);
    const main = (v: EntityView) => v.root.getObjectByName('item_plate_chest_1')!.children[0] as THREE.SkinnedMesh;
    const sleeve = a.root.getObjectByName('item_plate_hands_1')!.children[0] as THREE.SkinnedMesh;
    const source = sleeve.geometry;
    a.update(0); b.update(0);
    const shared = main(a).geometry;
    expect(shared.index!.count).toBe(6);
    expect(main(b).geometry).toBe(shared);
    expect(main(a).skeleton).not.toBe(main(b).skeleton);
    expect(main(a).material).not.toBe(main(b).material);
    expect(sleeve.visible).toBe(false);
    const free = vi.spyOn(shared, 'dispose');
    const freeSkeleton = vi.spyOn(main(a).skeleton, 'dispose');
    a.update(.1);
    expect(freeSkeleton).not.toHaveBeenCalled();
    a.setEquipment({ hands: 'plate_hands_1' });
    expect(sleeve.visible).toBe(true);
    expect(sleeve.geometry).toBe(source);
    expect(freeSkeleton).toHaveBeenCalledOnce();
    expect(free).not.toHaveBeenCalled();
    a.dispose(); b.dispose();
    expect(free).toHaveBeenCalledOnce();
    expect(primary.geometry.index!.count).toBe(3);
    expect(secondary.geometry.index!.count).toBe(3);
  });

  it('流畅档只简化非重点站立玩家的投影，异步装备、画质切换和离场没有残留', async () => {
    const f = fixture(), shadows = new CrowdShadows();
    const remote = f.create('player', false), self = f.create(), npc = f.create('npc');
    for (const view of [remote, self, npc]) view.setReducedDetail(true);
    function render() {
      shadows.begin();
      for (const view of [remote, self, npc]) view.updateShadow(shadows);
      shadows.finish();
      return shadows.mesh.count;
    }
    const unlit = new THREE.Mesh();
    remote.root.add(unlit);
    expect(render()).toBe(0);
    remote.installPendingOutfit();
    remote.place(5, 7);
    expect(render()).toBe(1);
    expect(shadows.mesh.layers.isEnabled(0)).toBe(false);
    expect(shadows.mesh.layers.isEnabled(PLAYER_SHADOW_LAYER)).toBe(true);
    const matrix = new THREE.Matrix4();
    shadows.mesh.getMatrixAt(0, matrix);
    expect(matrix.elements[12]).toBe(5);
    expect(matrix.elements[13]).toBeCloseTo(remote.height / 2);
    expect(matrix.elements[14]).toBe(7);
    const skin = remote.root.getObjectByName('Skin')!;
    expect(skin.visible && skin.receiveShadow && !skin.castShadow).toBe(true);
    expect(self.root.getObjectByName('Skin')!.castShadow).toBe(true);
    expect(npc.root.getObjectByName('Skin')!.castShadow).toBe(true);
    f.load.mockResolvedValue(f.gear('plate_chest_1').source);
    remote.setEquipment({ chest: 'plate_chest_1' });
    await settled();
    expect(remote.installPendingEquipment(1)).toBe(1);
    const armor = remote.root.getObjectByName('item_plate_chest_1')!.children[0];
    expect(render()).toBe(1);
    expect(armor.castShadow).toBe(false);
    remote.setForeground(true);
    expect(render()).toBe(0);
    expect(skin.castShadow && armor.castShadow && !unlit.castShadow).toBe(true);
    remote.setForeground(false);
    remote.setReducedDetail(false);
    expect(render()).toBe(0);
    remote.setReducedDetail(true);
    expect(render()).toBe(1);
    remote.setResting(true);
    expect(render()).toBe(0);
    remote.setResting(false);
    expect(render()).toBe(1);
    remote.setDead(true);
    expect(render()).toBe(0);
    expect(skin.castShadow && armor.castShadow).toBe(true);
    remote.setDead(false);
    expect(render()).toBe(1);
    remote.dispose(); self.dispose(); npc.dispose();
    shadows.begin(); shadows.finish();
    expect(shadows.mesh.visible).toBe(false);
    shadows.dispose();
  });

  it('只有 NPC 加载农夫服，保留原材质且不占装备格，多个 NPC 独立绑定', async () => {
    const f = fixture(), outfit = f.npcOutfit(), player = f.create();
    expect(f.loadNpc).not.toHaveBeenCalled();
    f.loadNpc.mockResolvedValue(outfit.source);
    const npc = f.create('npc');
    for (const layer of BASE_BODY_LAYERS) expect(bodyVisible(npc, layer)).toBe(true);
    await settled();
    const group = npc.root.getObjectByName('npc_outfit')!;
    expect(group.children).toHaveLength(4);
    expect(npc.equipmentCount).toBe(0);
    expect(player.root.getObjectByName('npc_outfit')).toBeUndefined();
    for (const layer of BASE_BODY_LAYERS) {
      expect(bodyVisible(npc, layer)).toBe(false);
      expect(bodyVisible(player, layer)).toBe(true);
    }
    expect(bodyVisible(npc, 'Skin')).toBe(true);
    const mesh = group.children[0] as THREE.SkinnedMesh<THREE.BufferGeometry, THREE.MeshStandardMaterial>;
    const source = outfit.resources[0]!;
    expect(mesh.material).not.toBe(source.material);
    expect(mesh.material.color.equals(source.material.color)).toBe(true);
    expect(mesh.material.roughness).toBe(.81);
    expect(mesh.material.userData.entityEquipment).toBe(false);
    vi.mocked(f.assets.cachedNpcOutfit).mockReturnValue(outfit.source);
    const other = f.create('npc');
    const otherMesh = other.root.getObjectByName('npc_outfit')!.children[0] as THREE.SkinnedMesh;
    expect(otherMesh.skeleton).not.toBe(mesh.skeleton);
    expect(otherMesh.material).not.toBe(mesh.material);
    expect(f.loadNpc).toHaveBeenCalledTimes(1);
    const dispose = vi.spyOn(source.material, 'dispose');
    npc.dispose();
    expect(dispose).not.toHaveBeenCalled();
    expect(bodyVisible(other, 'Shirt')).toBe(false);
    player.dispose(); other.dispose();
  });

  it.each(['加载失败', '缺少裤装', '缺少骨骼'])('NPC 农夫服%s时保留完整基础身体', async failure => {
    const f = fixture(), outfit = f.npcOutfit(failure === '缺少骨骼');
    if (failure === '缺少裤装') outfit.source.model.scene.getObjectByName('Outfit_legs')!.removeFromParent();
    f.loadNpc.mockResolvedValue(failure === '加载失败' ? null : outfit.source);
    const npc = f.create('npc'); await settled();
    expect(npc.root.getObjectByName('npc_outfit')).toBeUndefined();
    for (const layer of BASE_BODY_LAYERS) expect(bodyVisible(npc, layer)).toBe(true);
    npc.dispose();
  });

  it('NPC 切换体型或销毁后，迟到的农夫服不能挂到旧身体上', async () => {
    const f = fixture(), outfit = f.npcOutfit();
    const pending: Array<(source: typeof outfit.source) => void> = [];
    f.loadNpc.mockImplementation(() => new Promise(resolve => pending.push(resolve)));
    const npc = f.create('npc');
    npc.setAppearance(defaultAppearance('male', 'teen'));
    pending[0]!(outfit.source); await settled();
    expect(npc.root.getObjectByName('npc_outfit')).toBeUndefined();
    pending[1]!(outfit.source); await settled();
    expect(npc.root.getObjectByName('npc_outfit')).toBeDefined();
    npc.setAppearance(defaultAppearance('male'));
    for (const layer of BASE_BODY_LAYERS) expect(bodyVisible(npc, layer)).toBe(true);
    npc.dispose(); pending[2]!(outfit.source); await settled();
    expect(npc.root.getObjectByName('npc_outfit')).toBeUndefined();
  });

  it('其他玩家远近切换与画质切换沿用同一身体、发型和盔甲，远处仍可换装、换肤色', async () => {
    const f = fixture(), hair = model(), anchor = new THREE.Group();
    anchor.name = 'Hair_male'; hair.scene.name = '玩家发型';
    f.body.scene.add(anchor);
    vi.mocked(f.assets.cached).mockReturnValue({ model: f.body, hair, anchor: 'male' });
    f.load.mockResolvedValue(f.gear('plate_chest_1').source);
    const view = f.create('player', false);
    view.setEquipment({ chest: 'plate_chest_1' });
    expect(view.inForeground).toBe(false);
    expect(view.root.getObjectByProperty('isMesh', true)).toBeUndefined();
    expect(view.installPendingOutfit()).toBe(true);
    await settled();
    expect(view.root.getObjectByName('item_plate_chest_1')).toBeUndefined();
    expect(view.installPendingEquipment(1)).toBe(1);
    const body = view.root.getObjectByName('Skin'), style = view.root.getObjectByName('玩家发型');
    const armor = view.root.getObjectByName('item_plate_chest_1');
    expect(body).toBeDefined(); expect(style).toBeDefined(); expect(armor).toBeDefined();
    for (const near of [true, false, true, false]) {
      view.setPose(near ? 2 : 48, 0, true);
      view.setForeground(near); view.setReducedDetail(!near); view.update(.1);
      expect(view.root.getObjectByName('Skin')).toBe(body);
      expect(view.root.getObjectByName('玩家发型')).toBe(style);
      expect(view.root.getObjectByName('item_plate_chest_1')).toBe(armor);
      expect(view.installPendingOutfit()).toBe(false);
    }
    view.setAppearance({ ...view.characterAppearance, skinTone: 'skin-8' });
    expect(bodyMaterial(view, 'Skin').color.getHex()).toBe(SKIN_TONES['skin-8'].tint);
    view.setEquipment({});
    expect(bodyVisible(view, 'Shirt')).toBe(true);
    expect(view.root.getObjectByName('item_plate_chest_1')).toBeUndefined();
    view.dispose();
  });

  it('新角色直接显示原皮肤；胸甲只遮躯干，卸装恢复完整基础身体', async () => {
    const f = fixture(), view = f.create();
    expect(view.equipmentCount).toBe(0);
    for (const layer of [...BASE_BODY_LAYERS, 'Skin']) {
      const material = bodyMaterial(view, layer);
      expect(material.visible).toBe(true);
      expect(material.map).toBe(f.skinMap);
      expect(material.color.getHex()).toBe(SKIN_TONES['skin-3'].tint);
      expect(material.roughness).toBe(.5);
      expect(material.metalness).toBe(0);
    }
    f.load.mockResolvedValue(f.gear('plate_chest_1').source);
    view.setEquipment({ chest: 'plate_chest_1' });
    expect(bodyVisible(view, 'Shirt')).toBe(true);
    await settled();
    expect(bodyVisible(view, 'Shirt')).toBe(false);
    for (const layer of ['UpperSleeves', 'LowerSleeves', 'Hands']) {
      expect(bodyVisible(view, layer)).toBe(true);
      expect(bodyMaterial(view, layer).color.getHex()).toBe(SKIN_TONES['skin-3'].tint);
    }
    expect(view.root.getObjectByName('item_plate_chest_1')).toBeDefined();
    view.setEquipment({});
    for (const layer of BASE_BODY_LAYERS) expect(bodyVisible(view, layer)).toBe(true);
    expect(view.equipmentCount).toBe(0);
    view.dispose();
  });

  it('远端穿戴件已下载但尚未挂载时，换装、换身体和离场均取消旧队列', () => {
    const f = fixture(), view = f.create('player', false);
    vi.mocked(f.assets.cachedEquipment).mockImplementation(item => f.gear(item).source);
    view.setEquipment({ chest: 'plate_chest_1', hands: 'plate_hands_1' });
    view.installPendingOutfit();
    expect(view.installPendingEquipment(0)).toBe(0);
    view.setEquipment({ chest: 'cloth_chest_1' });
    view.setAppearance(defaultAppearance('male', 'teen'));
    view.installPendingOutfit();
    expect(view.installPendingEquipment(4)).toBe(1);
    expect(view.root.getObjectByName('item_cloth_chest_1')).toBeDefined();
    expect(view.root.getObjectByName('item_plate_chest_1')).toBeUndefined();
    expect(view.root.getObjectByName('item_plate_hands_1')).toBeUndefined();
    view.setEquipment({ chest: 'plate_chest_1' });
    view.dispose();
    expect(view.installPendingEquipment(4)).toBe(0);
  });

  it('同时换体型和发型时沿用旧身体的装备，完整新造型到达后用新身体挂最新穿戴', () => {
    const f = fixture(), view = f.create('player', false);
    const equipment = vi.mocked(f.assets.cachedEquipment).mockImplementation(item => f.gear(item).source);
    view.setEquipment({ chest: 'plate_chest_1' });
    view.installPendingOutfit(); view.installPendingEquipment(2);
    const oldBody = view.root.getObjectByName('Skin'), oldChest = view.root.getObjectByName('item_plate_chest_1');
    vi.mocked(f.assets.cached).mockReturnValue(null);
    let ready!: Parameters<CharacterAssets['watchPlayerOutfit']>[1];
    vi.spyOn(f.assets, 'watchPlayerOutfit').mockImplementation((_appearance, show) => { ready = show; return () => {}; });
    view.setAppearance(defaultAppearance('female'));
    const other = { ...f.body, scene: f.body.scene.clone(true) };
    ready({ model: other, hair: null, anchor: 'female' });
    expect(view.installPendingOutfit()).toBe(false);
    expect(view.root.getObjectByName('Skin')).toBe(oldBody);
    expect(view.root.getObjectByName('item_plate_chest_1')).toBe(oldChest);
    view.setEquipment({ hands: 'plate_hands_1' });
    expect(view.installPendingEquipment(2)).toBe(1);
    expect(equipment).toHaveBeenLastCalledWith('plate_hands_1', 'male');
    ready({ model: other, hair: model(), anchor: 'female' });
    expect(view.installPendingOutfit()).toBe(true);
    expect(view.installPendingEquipment(2)).toBe(1);
    expect(equipment).toHaveBeenLastCalledWith('plate_hands_1', 'female');
    expect(view.root.getObjectByName('Skin')).not.toBe(oldBody);
    expect(view.root.getObjectByName('item_plate_chest_1')).toBeUndefined();
    expect(view.root.getObjectByName('item_plate_hands_1')).toBeDefined();
    view.dispose();
  });

  it('装备缺骨骼时保留完整皮肤，不隐藏躯干或手脚', async () => {
    const f = fixture();
    const view = f.create();
    for (const layer of ['UpperSleeves', 'LowerSleeves', 'Hands']) expect(bodyVisible(view, layer)).toBe(true);
    f.load.mockResolvedValue(f.gear('plate_chest_1', true).source);
    view.setEquipment({ chest: 'plate_chest_1' }); await settled();
    for (const layer of BASE_BODY_LAYERS) expect(bodyVisible(view, layer)).toBe(true);
    expect(view.root.getObjectByName('item_plate_chest_1')).toBeUndefined();
    view.dispose();
  });

  it('快速 A→B→A 换装只挂最新结果，死亡掉装后迟到结果也不能回挂', async () => {
    const f = fixture(), view = f.create(), sourceA = f.gear('plate_chest_1').source, sourceB = f.gear('cloth_chest_1').source;
    const pending: Array<(source: typeof sourceA) => void> = [];
    f.load.mockImplementation(() => new Promise(resolve => pending.push(resolve)));
    view.setEquipment({ chest: 'plate_chest_1' }); view.setEquipment({ chest: 'cloth_chest_1' }); view.setEquipment({ chest: 'plate_chest_1' });
    pending[2]!(sourceA); await settled(); pending[0]!(sourceA); pending[1]!(sourceB); await settled();
    const armor: THREE.Object3D[] = []; view.root.traverse(node => { if (node.name.startsWith('item_')) armor.push(node); });
    expect(armor.map(node => node.name)).toEqual(['item_plate_chest_1']);
    view.setEquipment({ chest: 'cloth_chest_1' }); view.setDead(true); view.setEquipment({});
    pending[3]!(sourceB); await settled();
    expect(view.root.getObjectByName('item_cloth_chest_1')).toBeUndefined();
    view.setDead(false);
    for (const layer of BASE_BODY_LAYERS) expect(bodyVisible(view, layer)).toBe(true);
    view.dispose();
  });

  it('胸甲缺少肩甲时整件拒绝挂载，手套加载失败仍保留完整手臂和双手', async () => {
    const f = fixture(), view = f.create(), chest = f.gear('plate_chest_2');
    chest.source.model.scene.getObjectByName('Outfit_shoulders_spike')!.removeFromParent();
    f.load.mockImplementation(async item => item === 'plate_chest_2' ? chest.source : null);
    view.setEquipment({ chest: 'plate_chest_2', hands: 'plate_hands_2' }); await settled();
    expect(view.root.getObjectByName('item_plate_chest_2')).toBeUndefined();
    for (const layer of BASE_BODY_LAYERS) expect(bodyVisible(view, layer)).toBe(true);
    view.dispose();
  });

  it('身体晚到时使用最新装备，不能恢复加载期间已卸下的物品', async () => {
    const f = fixture();
    vi.mocked(f.assets.cached).mockReturnValue(null);
    let finish!: (outfit: { model: typeof f.body; hair: null; anchor: string }) => void;
    vi.spyOn(f.assets, 'watchPlayerOutfit').mockImplementation((_appearance, show) => {
      finish = show; return () => {};
    });
    const source = f.gear('plate_chest_1').source;
    vi.mocked(f.assets.cachedEquipment).mockReturnValue(source);
    const view = f.create();
    view.setEquipment({ chest: 'plate_chest_2' });
    view.setEquipment({});
    view.setEquipment({ chest: 'plate_chest_1' });
    finish({ model: f.body, hair: null, anchor: 'male' }); await settled();
    expect(bodyVisible(view, 'Shirt')).toBe(false);
    expect(bodyVisible(view, 'Hands')).toBe(true);
    expect(view.root.getObjectByName('item_plate_chest_1')).toBeDefined();
    expect(view.root.getObjectByName('item_plate_chest_2')).toBeUndefined();
    view.dispose();
  });

  it('混穿后逐部位卸装只恢复对应身体，全部卸下时皮肤完整', async () => {
    const f = fixture(), view = f.create();
    f.load.mockImplementation(async item => f.gear(item).source);
    const gear: Equipment = { chest: 'plate_chest_2', hands: 'leather_hands_1', legs: 'cloth_legs_1', feet: 'plate_feet_2' };
    view.setEquipment(gear); await settled();
    for (const layer of BASE_BODY_LAYERS) expect(bodyVisible(view, layer)).toBe(false);
    delete gear.hands;
    view.setEquipment(gear);
    for (const layer of ['UpperSleeves', 'LowerSleeves', 'Hands']) expect(bodyVisible(view, layer)).toBe(true);
    for (const layer of ['Shirt', 'Pants', 'Boots']) expect(bodyVisible(view, layer)).toBe(false);
    delete gear.legs;
    view.setEquipment(gear);
    expect(bodyVisible(view, 'Pants')).toBe(true);
    expect(bodyVisible(view, 'Boots')).toBe(false);
    view.setEquipment({});
    for (const layer of BASE_BODY_LAYERS) expect(bodyVisible(view, layer)).toBe(true);
    expect(view.equipmentCount).toBe(0);
    view.dispose();
  });

  it('修改肤色同步全身与被遮盖分区，换装和受击结束不会还原旧肤色；NPC 与源素材不变', async () => {
    const f = fixture(), view = f.create(), npc = f.create('npc');
    const npcShirt = bodyMaterial(npc, 'Shirt'), npcColor = npcShirt.color.getHex();
    expect(npcShirt.map).toBeNull();
    f.load.mockResolvedValue(f.gear('plate_chest_1').source);
    view.setEquipment({ chest: 'plate_chest_1' }); await settled();
    view.setAppearance({ ...view.characterAppearance, skinTone: 'skin-8' });
    view.setEquipment({});
    view.reactToHit(); view.update(.3);
    for (const layer of [...BASE_BODY_LAYERS, 'Skin']) {
      expect(bodyMaterial(view, layer).color.getHex()).toBe(SKIN_TONES['skin-8'].tint);
      expect(bodyMaterial(view, layer).map).toBe(f.skinMap);
      expect(bodyVisible(view, layer)).toBe(true);
    }
    expect(npcShirt.color.getHex()).toBe(npcColor);
    expect(npcShirt.map).toBeNull();
    const original = (f.body.scene.getObjectByName('Shirt') as THREE.Mesh<THREE.BufferGeometry, THREE.MeshStandardMaterial>).material;
    expect(original.map).toBeNull();
    expect(original.color.getHex()).toBe(0xffffff);
    expect(original.userData.entitySkin).toBeUndefined();
    view.dispose(); npc.dispose();
  });

  it('切换体型和销毁使旧请求失效，释放实例不损坏共享源素材', async () => {
    const f = fixture(), view = f.create(), gear = f.gear('plate_chest_1');
    const dispose = vi.spyOn(gear.resources[0]!.material, 'dispose');
    const pending: Array<(value: typeof gear.source) => void> = [];
    f.load.mockImplementation(() => new Promise(resolve => pending.push(resolve)));
    view.setEquipment({ chest: 'plate_chest_1' });
    view.setAppearance(defaultAppearance('male', 'teen'));
    pending[0]!(gear.source); await settled();
    expect(view.root.getObjectByName('item_plate_chest_1')).toBeUndefined();
    pending[1]!(gear.source); await settled();
    expect(view.root.getObjectByName('item_plate_chest_1')).toBeDefined();
    view.setEquipment({ chest: 'plate_chest_2' }); view.dispose();
    pending[2]!(gear.source); await settled();
    expect(view.root.getObjectByName('item_plate_chest_2')).toBeUndefined();
    expect(dispose).not.toHaveBeenCalled();
  });
});
