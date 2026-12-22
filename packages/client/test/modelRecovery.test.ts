import { Bone, BoxGeometry, Float32BufferAttribute, Group, Mesh, MeshStandardMaterial, Skeleton, SkinnedMesh, Uint16BufferAttribute } from 'three';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { defaultAppearance } from '@mmo/shared';
import type { MonsterKind } from '@mmo/shared';
import { CharacterAssets, EntityView } from '../src/entities';
import { loadItemModel } from '../src/drops';
import type { ItemAssets } from '../src/drops';
import { wornModelRef } from '../src/equipmentModels';
import { loadModelSource } from '../src/modelSources';

vi.mock('../src/modelSources', () => ({ loadModelSource: vi.fn() }));
const load = vi.mocked(loadModelSource, { partial: true });
const wolf = 'monster_wolf.glb', slime = 'monster_slime.glb', thorn = 'monster_slimeThorn.glb', rose = 'monster_slimeRose.glb';
const views: EntityView[] = [];

class LabelElement {
  style = {}; classList = { toggle() {} }; parentNode = null;
  ownerDocument = { defaultView: { Element: LabelElement } };
  setAttribute() {} append() {} appendChild() {} remove() {}
}

beforeEach(() => {
  vi.useFakeTimers();
  vi.stubGlobal('document', { createElement: () => new LabelElement(), createTextNode: (data: string) => ({ data }) });
  vi.spyOn(console, 'warn').mockImplementation(() => {});
  load.mockReset();
});
afterEach(() => {
  for (const view of views.splice(0)) view.dispose();
  vi.useRealTimers(); vi.restoreAllMocks(); vi.unstubAllGlobals();
});

function source(file: string) {
  const scene = new Group(), mesh = new Mesh(new BoxGeometry(), new MeshStandardMaterial());
  mesh.name = file;
  scene.add(mesh);
  if (file.startsWith('characters-v2/')) {
    const hair = new Group(), hand = new Group(), bone = new Bone();
    hair.name = `Hair_${file.includes('_female') ? 'female' : 'male'}${file.includes('_teen') ? '-teen' : ''}`;
    hand.name = 'Weapon_R';
    bone.name = 'Hips';
    scene.add(hair, hand, bone);
  }
  return { scene, animations: [] };
}

function spawn(assets: CharacterAssets, monsterKind: MonsterKind, level: number) {
  const view = new EntityView({ id: views.length + 1, kind: 'monster', monsterKind, level,
    name: monsterKind, hp: 50, maxHp: 50 }, false, assets, {});
  views.push(view);
  return view;
}

it('游侠背物资时暂时隐藏箭袋，交付或丢下物资后恢复同一件箭袋', async () => {
  load.mockImplementation(async (_, file) => {
    const model = source(file);
    if (file.startsWith('characters-v2/')) {
      const spine = new Bone(), hand = new Bone();
      spine.name = 'spine_02'; hand.name = 'Shield_L';
      model.scene.add(spine, hand);
    }
    return model;
  });
  const view = new EntityView({ id: 1, kind: 'player', name: '护送', classId: 'archer',
    hp: 10, maxHp: 10, appearance: defaultAppearance('male') }, false, new CharacterAssets(), {});
  views.push(view);
  view.setEquipment({ mainHand: 'bow_1' });
  await vi.advanceTimersByTimeAsync(0);
  view.installPendingOutfit();
  await vi.advanceTimersByTimeAsync(0);
  view.installPendingEquipment(1);
  const cargo = new Group();
  view.setRelicBag(true, () => cargo);
  await vi.advanceTimersByTimeAsync(0);
  const quiver = view['quiver']!;
  expect(quiver.visible).toBe(false);
  expect(cargo.parent).toBe(quiver.parent);
  view.setRelicBag(false, () => undefined);
  expect(cargo.parent).toBeNull();
  expect(quiver.visible).toBe(true);
  view.setRelicBag(true, () => cargo);
  expect(quiver.visible).toBe(false);
  view.setRelicBag(false, () => undefined);
  expect(view['quiver']).toBe(quiver);
  expect(quiver.visible).toBe(true);
  view.setEquipment({});
  expect(quiver.parent).toBeNull();
});

it('怪物进场复用仍在下载和已解析的预载模型，换色不重复请求', async () => {
  load.mockImplementation(async (_, file) => source(file));
  const assets = new CharacterAssets();
  const pending = assets.loadCreature('wolf', 1);
  const first = spawn(assets, 'wolf', 2);
  await pending;
  await vi.advanceTimersByTimeAsync(0);
  const second = spawn(assets, 'wolf', 3);
  for (const view of [first, second]) expect(view.root.getObjectByName(wolf)).toBeDefined();
  expect(load.mock.calls.map(([, file]) => file)).toEqual([wolf]);
  expect(vi.getTimerCount()).toBe(0);
});

it('灰脊狼首次加载失败，同一视野内的新旧实体共享下一次请求并一起恢复', async () => {
  load.mockRejectedValueOnce(new Error('503')).mockResolvedValue(source(wolf));
  const assets = new CharacterAssets(), first = spawn(assets, 'wolf', 2);
  await vi.advanceTimersByTimeAsync(0);
  expect(first.root.getObjectByName(wolf)).toBeUndefined();
  const second = spawn(assets, 'wolf', 3);
  await vi.advanceTimersByTimeAsync(999);
  expect(load).toHaveBeenCalledTimes(1);
  await vi.advanceTimersByTimeAsync(1);
  for (const view of [first, second]) expect(view.root.getObjectByName(wolf)).toBeDefined();
  expect(load.mock.calls.map(([, file]) => file)).toEqual([wolf, wolf]);
  expect(vi.getTimerCount()).toBe(0);
});

it('换发型时保留同一身体和旧头发，新发型到达后才替换并释放旧材质', async () => {
  const slow = 'hair/buns.glb';
  let available = false;
  load.mockImplementation(async (_, file) => {
    if (file === slow && !available) throw new Error('503');
    return source(file);
  });
  const appearance = defaultAppearance('female'), assets = new CharacterAssets();
  const view = new EntityView({ id: 1, kind: 'player', name: '换发型', hp: 1, maxHp: 1, appearance }, false, assets, {});
  views.push(view);
  await vi.advanceTimersByTimeAsync(0);
  view.installPendingOutfit();
  const body = view.root.getObjectByName('characters-v2/human_female.glb');
  const oldHair = view.root.getObjectByName('hair/long.glb') as Mesh<BoxGeometry, MeshStandardMaterial>;
  const release = vi.spyOn(oldHair.material, 'dispose');
  view.setAppearance({ ...appearance, hair: 'buns' });
  await vi.advanceTimersByTimeAsync(0);
  expect(view.installPendingOutfit()).toBe(false);
  expect(view.root.getObjectByName('characters-v2/human_female.glb')).toBe(body);
  expect(view.root.getObjectByName('hair/long.glb')).toBe(oldHair);
  expect(release).not.toHaveBeenCalled();
  available = true;
  await vi.advanceTimersByTimeAsync(1000);
  expect(view.installPendingOutfit()).toBe(true);
  expect(view.root.getObjectByName('characters-v2/human_female.glb')).toBe(body);
  expect(view.root.getObjectByName('hair/long.glb')).toBeUndefined();
  expect(view.root.getObjectByName(slow)).toBeDefined();
  expect(release).toHaveBeenCalledOnce();
});

it.each(['自动重试', '其他视图载入'] as const)('装备失败后通过%s恢复，只补挂仍在穿戴的角色和部位', async recovery => {
  const weapon = recovery === '自动重试' ? 'blade_5' : 'axe_4';
  const chest = 'plate_chest_1', ref = wornModelRef(chest, 'female')!;
  const weaponFile = `item_${weapon}.glb`;
  let available = false;
  load.mockImplementation(async (_, file) => {
    if (!available && (file === ref.file || file === weaponFile)) throw new Error('503');
    const model = source(file);
    if (file === ref.file) {
      const bone = new Bone(); bone.name = 'Hips'; model.scene.add(bone);
      for (const name of ref.parts) {
        const geometry = new BoxGeometry();
        const count = geometry.getAttribute('position').count;
        geometry.setAttribute('skinIndex', new Uint16BufferAttribute(new Uint16Array(count * 4), 4));
        geometry.setAttribute('skinWeight', new Float32BufferAttribute(Array.from({ length: count * 4 }, (_, i) => +(i % 4 === 0)), 4));
        const mesh = new SkinnedMesh(geometry, new MeshStandardMaterial());
        mesh.name = name; mesh.bind(new Skeleton([bone])); model.scene.add(mesh);
      }
    }
    return model;
  });
  const assets = new CharacterAssets(), items: ItemAssets = {}, appearance = defaultAppearance('female');
  for (let id = 1; id <= 3; id++) {
    const view = new EntityView({ id, kind: 'player', name: '装备恢复', hp: 1, maxHp: 1, appearance }, false, assets, items);
    view.setEquipment({ mainHand: weapon, chest }); views.push(view);
  }
  await vi.advanceTimersByTimeAsync(0);
  for (const view of views) view.installPendingOutfit();
  await vi.advanceTimersByTimeAsync(0);
  const [wearing, removed, left] = views;
  removed!.setEquipment({}); left!.dispose();
  for (const file of [ref.file, weaponFile]) expect(load.mock.calls.filter(call => call[1] === file)).toHaveLength(1);
  available = true;
  if (recovery === '自动重试') await vi.advanceTimersByTimeAsync(1000);
  else await Promise.all([assets.loadEquipment(chest, 'female'), loadItemModel(items, weapon)]);
  for (const file of [ref.file, weaponFile]) expect(load.mock.calls.filter(call => call[1] === file)).toHaveLength(2);
  expect(wearing!.root.getObjectByName('item_' + weapon)).toBeUndefined();
  expect(wearing!.installPendingEquipment(1)).toBe(1);
  expect(wearing!.installPendingEquipment(1)).toBe(1);
  expect(wearing!.root.getObjectByName('item_' + weapon)).toBeDefined();
  expect(wearing!.root.getObjectByName('item_' + chest)).toBeDefined();
  expect(removed!.installPendingEquipment(4)).toBe(0);
  expect(left!.installPendingEquipment(4)).toBe(0);
  expect(vi.getTimerCount()).toBe(0);
});

it('尖刺软泥先显示同种基础模型，网络恢复后原地替换成六级造型', async () => {
  load.mockRejectedValueOnce(new Error('503')).mockImplementation(async (_, file) => source(file));
  const assets = new CharacterAssets(), first = spawn(assets, 'slime', 6);
  await vi.advanceTimersByTimeAsync(0);
  const later = spawn(assets, 'slime', 6);
  for (const view of [first, later]) {
    expect(view.root.getObjectByName(slime)).toBeDefined();
    expect(view.root.getObjectByName(thorn)).toBeUndefined();
  }
  await vi.advanceTimersByTimeAsync(1000);
  for (const view of [first, later]) {
    expect(view.root.getObjectByName(thorn)).toBeDefined();
    expect(view.root.getObjectByName(slime)).toBeUndefined();
  }
  expect(load.mock.calls.map(([, file]) => file)).toEqual([thorn, slime, thorn]);
});

it('低阶模型迟于六级模型到达时，只交付给仍然需要它的四级软泥', async () => {
  let finishBase!: (model: ReturnType<typeof source>) => void;
  const slowBase = new Promise<ReturnType<typeof source>>(resolve => { finishBase = resolve; });
  load.mockRejectedValueOnce(new Error('503')).mockImplementation(async (_, file) => file === slime ? slowBase : source(file));
  const assets = new CharacterAssets(), higher = spawn(assets, 'slime', 6);
  await vi.advanceTimersByTimeAsync(0);
  const lower = spawn(assets, 'slime', 4);
  await vi.advanceTimersByTimeAsync(1000);
  expect(higher.root.getObjectByName(thorn)).toBeDefined();
  finishBase(source(slime));
  await vi.advanceTimersByTimeAsync(0);
  expect(higher.root.getObjectByName(slime)).toBeUndefined();
  expect(lower.root.getObjectByName(slime)).toBeDefined();
  expect(load.mock.calls.map(([, file]) => file)).toEqual([thorn, slime, thorn]);
});

it('换级或离开视野后，旧模型请求完成时不会挂回实体', async () => {
  let finish!: (model: ReturnType<typeof source>) => void;
  const slow = new Promise<ReturnType<typeof source>>(resolve => { finish = resolve; });
  load.mockImplementation(async (_, file) => file === thorn ? slow : source(file));
  const assets = new CharacterAssets(), changed = spawn(assets, 'slime', 6), left = spawn(assets, 'slime', 6);
  changed.setLevel(5);
  left.dispose();
  const returned = spawn(assets, 'slime', 6);
  finish(source(thorn));
  await vi.advanceTimersByTimeAsync(0);
  expect(changed.root.getObjectByName(rose)).toBeDefined();
  expect(changed.root.getObjectByName(thorn)).toBeUndefined();
  expect(left.root.getObjectByName(thorn)).toBeUndefined();
  expect(returned.root.getObjectByName(thorn)).toBeDefined();
  expect(load.mock.calls.map(([, file]) => file)).toEqual([thorn, rose]);
  expect(vi.getTimerCount()).toBe(0);
});

it('持续失败时同一文件逐步延长重试间隔，最后一个实体离场即停止重试', async () => {
  load.mockRejectedValue(new Error('503'));
  const assets = new CharacterAssets(), first = spawn(assets, 'wolf', 1), second = spawn(assets, 'wolf', 2);
  await vi.advanceTimersByTimeAsync(1000);
  first.dispose();
  await vi.advanceTimersByTimeAsync(1999);
  expect(load).toHaveBeenCalledTimes(2);
  await vi.advanceTimersByTimeAsync(1);
  expect(load).toHaveBeenCalledTimes(3);
  second.dispose();
  await vi.advanceTimersByTimeAsync(60_000);
  expect(load).toHaveBeenCalledTimes(3);
  expect(vi.getTimerCount()).toBe(0);
});

it('发型失败时先显示真实身体，重试只补头发；期间离场会撤销挂载', async () => {
  let failed = false;
  load.mockImplementation(async (_, file) => {
    if (file.startsWith('hair/') && !failed) { failed = true; throw new Error('503'); }
    return source(file);
  });
  const assets = new CharacterAssets(), appearance = defaultAppearance('female');
  const enter = (id: number) => new EntityView({ id, kind: 'player', name: '远处玩家', hp: 40, maxHp: 40, appearance }, false, assets, {});
  const first = enter(1), second = enter(2), left = enter(3);
  views.push(first, second, left);
  await vi.advanceTimersByTimeAsync(0);
  for (const view of [first, second]) expect(view.installPendingOutfit()).toBe(true);
  const bodyFile = 'characters-v2/human_female.glb';
  const original = [first, second].map(view => view.root.getObjectByName(bodyFile));
  expect(original.every(Boolean)).toBe(true);
  expect(first.root.getObjectByName('hair/long.glb')).toBeUndefined();
  left.dispose();
  await vi.advanceTimersByTimeAsync(1000);
  const paths = load.mock.calls.map(([, file]) => file);
  expect(paths.filter(file => file.startsWith('hair/'))).toHaveLength(2);
  const bodies = paths.filter(file => file.startsWith('characters-v2/'));
  expect(bodies).toHaveLength(1);
  for (const [i, view] of [first, second].entries()) {
    expect(view.installPendingOutfit()).toBe(true);
    expect(view.root.getObjectByName(bodyFile)).toBe(original[i]);
    expect(view.root.getObjectByName('hair/long.glb')).toBeDefined();
  }
  expect(left.installPendingOutfit()).toBe(false);
});

it('等待入场时修订体型或离场，只挂载仍然有效的身体', async () => {
  let finishBody!: (value: ReturnType<typeof source>) => void;
  const late = new Promise<ReturnType<typeof source>>(resolve => { finishBody = resolve; });
  load.mockImplementation(async (_, file) => file.endsWith('/human_male.glb') ? late : source(file));
  const assets = new CharacterAssets();
  const view = new EntityView({ id: 1, kind: 'player', name: '换造型', hp: 40, maxHp: 40,
    appearance: defaultAppearance('male', 'superhero') }, false, assets, {});
  views.push(view);
  view.setAppearance(defaultAppearance('female', 'superhero'));
  await vi.advanceTimersByTimeAsync(0);
  expect(view.installPendingOutfit()).toBe(true);
  finishBody(source('旧身体'));
  await vi.advanceTimersByTimeAsync(0);
  expect(view.root.getObjectByName('characters-v2/human_female.glb')).toBeDefined();
  expect(view.root.getObjectByName('旧身体')).toBeUndefined();
  expect(view.installPendingOutfit()).toBe(false);
  view.setAppearance(defaultAppearance('male', 'superhero'));
  view.dispose();
  expect(view.installPendingOutfit()).toBe(false);
});
