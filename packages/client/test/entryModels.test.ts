import { afterEach, describe, expect, it, vi } from 'vitest';
import { GLTFLoader, type GLTF } from 'three/addons/loaders/GLTFLoader.js';
import { defaultAppearance, MAP_SIZE, villagePosition, type CharacterInfo, type MonsterKind } from '@mmo/shared';
import { prepareEntryModels, PROP_PACKS, protectedEntryView, queueRemainingProps, takeSceneModel } from '../src/entryModels';

vi.mock('../src/drops', () => ({ loadItemModel: vi.fn(async () => null) }));

const self: CharacterInfo = { ...villagePosition(MAP_SIZE, 'stonewatch'), id: 1, kind: 'player', name: '玩家',
  state: 0, level: 1, hp: 10, maxHp: 10 };
const village = { self, monsters: [] };

function characters() {
  return {
    load: vi.fn(async () => null),
    loadNpcOutfit: vi.fn(async () => null),
    loadCreature: vi.fn(async () => null),
  };
}

function monster(id: number, monsterKind: MonsterKind, level: number): CharacterInfo {
  return { id, kind: 'monster', monsterKind, level, hp: 10, maxHp: 10, name: '怪物', x: self.x + 16, z: self.z, state: 0 };
}

afterEach(() => {
  vi.useRealTimers();
  vi.restoreAllMocks();
});

describe('首次触屏进场预下载', () => {
  it('本人尚未入场、已离开、身处野外或敌村时均不额外等待', () => {
    expect(protectedEntryView(MAP_SIZE, 1, [])).toBeUndefined();
    expect(protectedEntryView(MAP_SIZE, 1, [
      { t: 'enter', entities: [self] }, { t: 'leave', ids: [1] },
    ])).toBeUndefined();
    for (const player of [{ ...self, x: self.x + 60 }, { ...self, faction: 'tidebound' as const }]) {
      expect(protectedEntryView(MAP_SIZE, 1, [{ t: 'enter', entities: [player] }])).toBeUndefined();
    }
  });

  it('同一批只准备本人的造型和最近四种可见怪物模型，等级换色共用，等级换形分开', async () => {
    const loader = vi.spyOn(GLTFLoader.prototype, 'loadAsync').mockImplementation(async () => ({} as GLTF));
    const assets = characters(), progress = vi.fn();
    const appearance = defaultAppearance('female', 'teen');
    const view = protectedEntryView(MAP_SIZE, 1, [
      { t: 'enter', entities: [{ ...self, id: 2, appearance: defaultAppearance('male') }, self, monster(3, 'wolf', 1),
        { ...monster(7, 'bull', 10), x: self.x + 20 }, monster(8, 'mushroom', 7)] },
      { t: 'leave', ids: [8] },
      { t: 'enter', entities: [{ ...self, appearance }, monster(4, 'wolf', 2),
        monster(5, 'slime', 4), monster(6, 'slime', 5), monster(9, 'slime', 6)] },
    ]);
    const models = await prepareEntryModels(assets, {}, view!, () => true, progress);
    expect(assets.load).toHaveBeenCalledExactlyOnceWith(appearance);
    expect(assets.loadNpcOutfit).toHaveBeenCalledExactlyOnceWith('male');
    expect(assets.loadCreature.mock.calls).toHaveLength(4);
    expect(assets.loadCreature).toHaveBeenCalledWith('wolf', 1);
    expect(assets.loadCreature).toHaveBeenCalledWith('slime', 4);
    expect(assets.loadCreature).toHaveBeenCalledWith('slime', 5);
    expect(assets.loadCreature).toHaveBeenCalledWith('slime', 6);
    const totalJobs = progress.mock.calls.length - 1;
    expect(progress).toHaveBeenCalledWith(0, totalJobs);
    expect(progress).toHaveBeenLastCalledWith(totalJobs, totalJobs);
    expect(models.has('village/interiors.glb')).toBe(false);
    const total = loader.mock.calls.length;
    for (const pack of PROP_PACKS) {
      const file = `props/${pack}.glb`;
      const ready = models.get(file);
      expect(ready).toBeDefined();
      expect(takeSceneModel(file, models)).toBe(ready);
      expect(models.has(file)).toBe(false);
    }
    expect(loader).toHaveBeenCalledTimes(total);
    await takeSceneModel('props/core.glb', models);
    expect(loader).toHaveBeenCalledTimes(total + 1);
  });

  it('最多三项并行，时间耗尽时交出仍在下载的模型，不重复下载或继续报告进度', async () => {
    vi.useFakeTimers();
    let release!: (value: GLTF) => void;
    const slow = new Promise<GLTF>(resolve => { release = resolve; });
    const loader = vi.spyOn(GLTFLoader.prototype, 'loadAsync').mockReturnValue(slow);
    const progress = vi.fn();
    const finished = vi.fn();
    const result = prepareEntryModels(characters(), {}, village, () => true, progress);
    void result.then(finished);
    await vi.advanceTimersByTimeAsync(0);
    expect(loader).toHaveBeenCalledTimes(3);
    await vi.advanceTimersByTimeAsync(2499);
    expect(finished).not.toHaveBeenCalled();
    await vi.advanceTimersByTimeAsync(1);
    const ready = takeSceneModel('village/exteriors.glb', await result);
    expect(ready).toBe(slow);
    const calls = progress.mock.calls.length;
    release({} as GLTF);
    await vi.advanceTimersByTimeAsync(10);
    expect(progress).toHaveBeenCalledTimes(calls);
    expect(loader).toHaveBeenCalledTimes(3);
    expect(vi.getTimerCount()).toBe(0);
  });

  it('仅在预下载已到基础道具时补齐后续包，不等待装配，也不重发已开始的请求', async () => {
    const loader = vi.spyOn(GLTFLoader.prototype, 'loadAsync').mockResolvedValue({} as GLTF);
    const market = Promise.resolve({} as GLTF);
    const models = new Map<string, Promise<GLTF>>();
    queueRemainingProps(models);
    expect(loader).not.toHaveBeenCalled();
    models.set('props/core.glb', Promise.resolve({} as GLTF));
    models.set('props/market.glb', market);
    queueRemainingProps(models);
    expect(loader.mock.calls.map(([url]) => url.split('/').pop())).toEqual(['smith.glb', 'camp.glb']);
    await takeSceneModel('props/core.glb', models);
    expect(takeSceneModel('props/market.glb', models)).toBe(market);
    await takeSceneModel('props/smith.glb', models);
    await takeSceneModel('props/camp.glb', models);
    expect(loader).toHaveBeenCalledTimes(2);
    expect(models.size).toBe(0);
  });

  it('可选场景包失败不拖累其他包，真正需要时可以重新加载', async () => {
    const loader = vi.spyOn(GLTFLoader.prototype, 'loadAsync').mockImplementation(async () => ({} as GLTF))
      .mockRejectedValueOnce(new Error('网络中断'));
    const models = await prepareEntryModels(characters(), {}, village, () => true, vi.fn());
    expect(models.has('village/exteriors.glb')).toBe(false);
    expect(models.has('props/core.glb')).toBe(true);
    await takeSceneModel('village/exteriors.glb', models);
    expect(loader.mock.calls.filter(([url]) => url.endsWith('village/exteriors.glb'))).toHaveLength(2);
  });

  it('进场取消后停止排队，迟到结果不能写入下一次登录的页面', async () => {
    const loader = vi.spyOn(GLTFLoader.prototype, 'loadAsync').mockResolvedValue({} as GLTF);
    const progress = vi.fn();
    let current = true;
    const entry = prepareEntryModels(characters(), {}, village, () => current, progress);
    current = false;
    await entry;
    expect(loader).toHaveBeenCalledTimes(2);
    expect(progress).toHaveBeenCalledTimes(1);
  });
});
