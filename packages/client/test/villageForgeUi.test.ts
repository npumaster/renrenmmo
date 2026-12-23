import { afterEach, describe, expect, it, vi } from 'vitest';
import { ITEMS, putInBag, readBag } from '@mmo/shared';
import type { Bag, EnhanceMap, Equipment, GemId } from '@mmo/shared';
import { EnhancePanel } from '../src/enhancePanel';
import { SmithPanel } from '../src/smithPanel';
import { VillagePanel } from '../src/villagePanel';

const fakeElement = () => ({ hidden: true, dataset: {} as DOMStringMap }) as unknown as HTMLElement;

function enhancePanel(init: Record<string, unknown> = {}): EnhancePanel {
  const panel: EnhancePanel = Object.create(EnhancePanel.prototype);
  Object.assign(panel, {
    element: fakeElement(), classId: 'adventurer', level: 10, rank: undefined, phase: 'idle', blocked: false,
    result: null, selectedIndex: undefined, selectedEquipped: undefined, scope: 'all', query: '', mode: 'gold',
    unequipping: undefined, affixes: {}, onUnequip: vi.fn(), onEnhance: vi.fn(), onBag: vi.fn(),
    bag: readBag({ gold: 0 }), gear: {}, enhances: {}, weaponGem: undefined,
  }, init);
  return panel;
}

afterEach(() => { vi.useRealTimers(); });

describe('铁匠强化装备列表', () => {
  it('同时列出已穿戴和行囊装备，按部位分组、已穿戴优先、强化等级降序', () => {
    const bag = readBag({ gold: 0 });
    putInBag(bag, 'blade_1', 1);
    putInBag(bag, 'blade_1', 1, undefined, 3);
    putInBag(bag, 'mil_adventurer_1_chest', 1);
    const panel = enhancePanel({
      bag,
      gear: { mainHand: 'blade_1', chest: 'mil_adventurer_1_chest' },
      enhances: { mainHand: 2 },
      weaponGem: 'gem_red_1' as GemId,
    });
    const all = panel['entries']();
    expect(all).toHaveLength(5);
    const equippedHand = all.find(e => e.kind === 'equipped' && e.slot === 'mainHand');
    expect(equippedHand).toMatchObject({ item: 'blade_1', enhance: 2, gem: 'gem_red_1' });
    const equippedChest = all.find(e => e.kind === 'equipped' && e.slot === 'chest');
    expect(equippedChest?.gem).toBeUndefined();
    expect(all.find(e => e.kind === 'bag' && e.index === 0)?.gem).toBeUndefined();

    const groups = panel['groupedEntries']();
    expect([...groups.keys()]).toEqual(['mainHand', 'chest']);
    const hands = groups.get('mainHand')!;
    expect(hands.map(e => e.kind === 'equipped' ? e.slot : `bag:${e.enhance}`))
      .toEqual(['mainHand', 'bag:3', 'bag:0']);
    const chests = groups.get('chest')!;
    expect(chests.map(e => e.kind)).toEqual(['equipped', 'bag']);
  });

  it('筛选、搜索只保留符合项，已穿戴装备的宝石只从主手读取', () => {
    const bag = readBag({ gold: 0 });
    putInBag(bag, 'blade_1', 1);
    putInBag(bag, 'mil_adventurer_1_chest', 1);
    const panel = enhancePanel({
      bag,
      gear: { mainHand: 'blade_1', chest: 'mil_adventurer_1_chest' },
      enhances: {},
      weaponGem: 'gem_red_1' as GemId,
    });
    panel['scope'] = 'equipped';
    expect(panel['entries']().filter(e => e.kind === 'equipped')).toHaveLength(2);
    expect(panel['groupedEntries']().get('mainHand')?.every(e => e.kind === 'equipped')).toBe(true);
    expect(panel['groupedEntries']().get('chest')?.every(e => e.kind === 'equipped')).toBe(true);

    panel['scope'] = 'bag';
    expect([...panel['groupedEntries']().values()].flat().every(e => e.kind === 'bag')).toBe(true);

    panel['scope'] = 'all';
    const name = ITEMS.mil_adventurer_1_chest.name.slice(0, 2);
    panel['query'] = name;
    const groups = panel['groupedEntries']();
    expect([...groups.keys()]).toEqual(['chest']);
    expect(groups.get('chest')?.map(e => e.kind)).toEqual(['equipped', 'bag']);
  });

  it('已穿戴装备行囊满时不发卸下请求，并给出提示', () => {
    const full: Bag = { gold: 0, slots: Array.from({ length: 40 }, () => ({ item: 'blade_1' as const, count: 1 })) };
    const panel = enhancePanel({
      bag: full, gear: { mainHand: 'blade_1' }, enhances: { mainHand: 1 }, selectedEquipped: 'mainHand',
    });
    panel['requestUnequip']('mainHand', 'blade_1', 'enhance');
    expect(panel['onUnequip']).not.toHaveBeenCalled();
    expect(panel['unequipping']).toBeUndefined();
    expect(panel['result']?.tone).toBe('error');
    expect(panel['result']?.text).toContain('行囊已满');
  });

  it('卸下后只选中新增且强化、宝石和词条相同的那件，快速连点不能扣费', () => {
    vi.useFakeTimers();
    const bag = readBag({ gold: 100 });
    const affixes = [{ kind: 'critRate', tier: 1 }] as const;
    putInBag(bag, 'blade_1', 1, affixes, 2, 'gem_red_1');
    const panel = enhancePanel({
      element: Object.assign(fakeElement(), { dataset: { page: 'detail' } }),
      bag, gear: { mainHand: 'blade_1' }, enhances: { mainHand: 2 },
      selectedEquipped: 'mainHand', scope: 'equipped', weaponGem: 'gem_red_1', affixes: { mainHand: affixes },
    });
    panel['primary']();
    panel['primary']();
    expect(panel['onUnequip']).toHaveBeenCalledExactlyOnceWith('mainHand', 'blade_1');
    expect(panel['unequipping']).toMatchObject({ slot: 'mainHand', origin: 'enhance' });

    const after = structuredClone(bag);
    putInBag(after, 'blade_1', 1, affixes, 2, 'gem_green_1');
    putInBag(after, 'blade_1', 1, undefined, 2, 'gem_red_1');
    putInBag(after, 'blade_1', 1, affixes, 1, 'gem_red_1');
    putInBag(after, 'blade_1', 1, affixes, 2, 'gem_red_1');
    vi.advanceTimersByTime(80);
    panel.inventory(after, {}, {});
    expect(panel['unequipping']).toBeUndefined();
    expect(panel['selectedEquipped']).toBeUndefined();
    expect(panel['selectedEntry']()).toMatchObject({ index: 4, affixes, gem: 'gem_red_1' });
    expect(panel['scope']).toBe('bag');
    expect(panel.element.dataset.page).toBe('detail');
    vi.advanceTimersByTime(499);
    panel['primary']();
    expect(panel['onEnhance']).not.toHaveBeenCalled();
    vi.advanceTimersByTime(1);
    panel['primary']();
    expect(panel['onEnhance']).toHaveBeenCalledExactlyOnceWith(4, 'blade_1', 3, 'gold');
    expect(vi.getTimerCount()).toBe(0);
  });

  it.each([0, 2])('新增 %i 件完全匹配的装备时不猜测格子，也不选中行囊里的旧装备', count => {
    vi.useFakeTimers();
    const bag = readBag({ gold: 100 });
    putInBag(bag, 'blade_1', 1);
    const panel = enhancePanel({ bag, gear: { mainHand: 'blade_1' }, selectedEquipped: 'mainHand' });
    panel.element.dataset.page = 'detail';
    panel['primary']();
    const after = structuredClone(bag);
    if (count) putInBag(after, 'blade_1', count);
    panel.inventory(after, {});
    vi.advanceTimersByTime(500);
    expect(panel['selectedEntry']()).toBeUndefined();
    expect(panel.element.dataset.page).toBe('list');
    panel['primary']();
    expect(panel['onEnhance']).not.toHaveBeenCalled();
  });

  it('等待卸下时切换页签，迟到的背包更新不能切回原详情', () => {
    vi.useFakeTimers();
    const panel = enhancePanel({
      gear: { mainHand: 'blade_1' }, selectedEquipped: 'mainHand', tooltip: { hide: vi.fn() }, render: vi.fn(),
    });
    panel.element.dataset.page = 'detail';
    panel['primary']();
    panel['showPage']('gems');
    const after = readBag({ gold: 100 });
    putInBag(after, 'blade_1', 1);
    panel.inventory(after, {});
    expect(panel.element.dataset.page).toBe('gems');
    expect(panel['selectedEntry']()).toBeUndefined();
  });

  it('宝石页卸下成功后把选中状态交给行囊里那把武器并清除等待反馈', () => {
    vi.useFakeTimers();
    const bag = readBag({ gold: 0 });
    const smith = {
      pick: { kind: 'equipped', slot: 'mainHand' } as const,
      ctx: { gear: { mainHand: 'blade_1' } },
      isEquippedSelected: vi.fn(() => true),
      feedback: vi.fn(),
      selectBag: vi.fn(),
    };
    const panel = enhancePanel({
      element: Object.assign(fakeElement(), { dataset: { page: 'gems' } }),
      bag, gear: { mainHand: 'blade_1' }, enhances: { mainHand: 1 }, smith,
    });
    panel['requestUnequip']('mainHand', 'blade_1', 'gems');
    expect(panel['onUnequip']).toHaveBeenCalledWith('mainHand', 'blade_1');
    expect(smith.feedback).toHaveBeenCalledWith('正在卸下装备，请稍候…', true);

    const after = readBag({ gold: 0 });
    putInBag(after, 'blade_1', 1, undefined, 1);
    panel.inventory(after, {});
    expect(panel['unequipping']).toBeUndefined();
    expect(smith.feedback).toHaveBeenLastCalledWith('', true);
    expect(smith.selectBag).toHaveBeenCalledWith(0);
  });

  it('卸下等待超时后解除锁定，可以重新发起请求', () => {
    vi.useFakeTimers();
    const bag = readBag({ gold: 0 });
    putInBag(bag, 'blade_1', 1);
    const panel = enhancePanel({
      bag, gear: { mainHand: 'blade_1' }, enhances: { mainHand: 1 }, selectedEquipped: 'mainHand',
    });
    panel['requestUnequip']('mainHand', 'blade_1', 'enhance');
    expect(panel['unequipping']).toBeDefined();
    vi.advanceTimersByTime(4000);
    expect(panel['unequipping']).toBeUndefined();
    panel['requestUnequip']('mainHand', 'blade_1', 'enhance');
    expect(panel['onUnequip']).toHaveBeenCalledTimes(2);
  });

  it('换装导致已穿戴装备不再存在时清除失效选择', () => {
    const bag = readBag({ gold: 0 });
    const panel = enhancePanel({
      element: Object.assign(fakeElement(), { dataset: { page: 'detail' } }),
      bag, gear: { mainHand: 'blade_1' }, enhances: {}, selectedEquipped: 'mainHand',
    });
    panel.inventory(bag, {}, {});
    expect(panel['selectedEquipped']).toBeUndefined();
    expect(panel.element.dataset.page).toBe('list');
  });
});

describe('铁匠宝石武器选择', () => {
  const bag: Bag = { gold: 0, slots: [
    { item: 'blade_1', count: 1, enhance: 1, gem: 'gem_green_1' },
    { item: 'bow_1', count: 1 },
    { item: 'mil_adventurer_1_chest', count: 1 },
  ] };
  const ctx = {
    bag, role: 'adventurer' as const, busy: false,
    gear: { mainHand: 'blade_1' } as Equipment, enhances: { mainHand: 2 } as EnhanceMap,
    equippedGem: 'gem_red_1' as GemId,
  };

  it('同时列出已穿戴主手武器和行囊中本职业可用的武器', () => {
    const smith: SmithPanel = Object.create(SmithPanel.prototype);
    const options = smith['weaponOptions'](ctx);
    expect(options).toHaveLength(2);
    expect(options[0]).toMatchObject({ pick: { kind: 'equipped', slot: 'mainHand' }, item: 'blade_1',
      enhance: 2, gem: 'gem_red_1' });
    expect(options[1]).toMatchObject({ pick: { kind: 'bag', index: 0 }, item: 'blade_1', enhance: 1, gem: 'gem_green_1' });
  });

  it('卸下后切到行囊武器，不再认为已穿戴主手被选中', () => {
    const smith: SmithPanel = Object.create(SmithPanel.prototype);
    Object.assign(smith, { pick: { kind: 'equipped', slot: 'mainHand' }, ctx });
    expect(smith.isEquippedSelected('mainHand', 'blade_1')).toBe(true);
    expect(smith.isEquippedSelected('mainHand', 'blade_2')).toBe(false);
    smith.selectBag(0);
    expect(smith.isEquippedSelected('mainHand', 'blade_1')).toBe(false);
    expect(smith['pick']).toEqual({ kind: 'bag', index: 0 });
  });
});

describe('仓库面板筛选与转移请求', () => {
  function bankPanel() {
    const bag = readBag({ gold: 500 });
    putInBag(bag, 'potion', 12);
    putInBag(bag, 'iron_ore', 23);
    putInBag(bag, 'blade_1', 1, undefined, 5);
    const bank = { gold: 30, capacity: 60, slots: Array.from({ length: 60 }, () => null) } as unknown as Bag;
    const panel: VillagePanel = Object.create(VillagePanel.prototype);
    Object.assign(panel, {
      bag, bank,
      filters: { deposit: 'all', withdraw: 'all' },
      queries: { deposit: '', withdraw: '' },
    });
    return { panel, bag, bank };
  }

  it('左右两侧各自按分类和名称/描述搜索', () => {
    const { panel } = bankPanel();
    expect(panel['matches']('deposit', 'potion')).toBe(true);
    panel['filters'].deposit = 'supply';
    expect(panel['matches']('deposit', 'potion')).toBe(true);
    expect(panel['matches']('deposit', 'iron_ore')).toBe(false);
    panel['filters'].withdraw = 'all';
    panel['queries'].withdraw = '药';
    expect(panel['matches']('withdraw', 'potion')).toBe(true);
    expect(panel['matches']('withdraw', 'iron_ore')).toBe(false);
    panel['queries'].withdraw = '不存在的物品';
    expect(panel['matches']('withdraw', 'potion')).toBe(false);
  });

  it('多件堆叠和金币按填写数量提交，强化装备只能整件转移', () => {
    const { panel, bag } = bankPanel();
    panel['selected'] = { item: 'potion', side: 'deposit', index: 0, expectedEnhance: 0 };
    expect(panel['buildRequest'](5)).toMatchObject({ t: 'warehouse', direction: 'deposit', item: 'potion', count: 5, index: 0 });
    expect(panel['buildRequest'](13)).toBeUndefined();
    expect(panel['buildRequest'](0)).toBeUndefined();

    panel['selected'] = { item: 'blade_1', side: 'deposit', index: 2, expectedEnhance: 5 };
    expect(panel['buildRequest'](1)).toMatchObject({ item: 'blade_1', count: 1, expectedEnhance: 5 });
    expect(panel['buildRequest'](2)).toBeUndefined();

    panel['selected'] = { item: 'gold', side: 'deposit' };
    const gold = panel['buildRequest'](120);
    expect(gold).toMatchObject({ direction: 'deposit', item: 'gold', count: 120 });
    expect(gold).not.toHaveProperty('index');
    expect(gold).not.toHaveProperty('expectedEnhance');
    expect(panel['buildRequest'](bag.gold + 1)).toBeUndefined();
  });
});
