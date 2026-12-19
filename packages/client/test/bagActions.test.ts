import { describe, expect, it } from 'vitest';
import { equipmentContextActions, itemContextActions } from '../src/bagActions';
import type { Bag, ItemId } from '@mmo/shared';

const bag: Bag = {
  gold: 20,
  slots: [{ item: 'potion', count: 2 }, { item: 'axe_1', count: 1 }, { item: 'old_book', count: 3 }],
};

describe('背包右键操作', () => {
  it('按物品类型显示穿戴、使用和查看详情，商店关闭时不出售', () => {
    expect(itemContextActions({ bag, gear: {}, item: 'axe_1', alive: true, canUse: true, trading: false })
      .map(action => action.id)).toEqual(['equip', 'detail', 'move', 'discard']);
    expect(itemContextActions({ bag, gear: {}, item: 'potion', alive: true, canUse: true, trading: false })
      .map(action => action.id)).toEqual(['use', 'shortcut', 'detail', 'move', 'discard']);
    expect(itemContextActions({ bag, gear: {}, item: 'old_book', alive: true, canUse: true, trading: false })
      .map(action => action.id)).toEqual(['detail', 'move', 'discard']);
  });

  it('多件同款法杖的右键穿戴按实际选中格比较强化和符文', () => {
    const plain = { item: 'mage_staff_7', count: 1, enhance: 5 } as const;
    const bag = { gold: 0, slots: [plain, { ...plain, enhance: 8 },
      { ...plain, affixes: [{ kind: 'lifesteal', tier: 1 } as const] }] };
    const action = (index: number) => itemContextActions({ bag, index, item: plain.item,
      gear: { mainHand: plain.item }, enhances: { mainHand: 5 }, classId: 'mage', level: 30,
      alive: true, canUse: false, trading: false })[0];
    expect(action(0)).toMatchObject({ enabled: false, reason: '已装备同款' });
    expect(action(1)).toMatchObject({ id: 'equip', enabled: true });
    expect(action(2)).toMatchObject({ id: 'equip', enabled: true });
  });

  it('商店开启时仅给可出售物品增加单件出售，并保留其他操作', () => {
    const actions = itemContextActions({ bag, gear: {}, item: 'potion', alive: true, canUse: true, trading: true });
    expect(actions.map(action => action.id)).toEqual(['use', 'shortcut', 'sell', 'detail', 'move', 'discard']);
    expect(actions.find(action => action.id === 'sell')).toMatchObject({ label: '出售 1 件', enabled: true });
  });

  it('倒地、冷却、同款已穿戴和背包已满时给出禁用原因', () => {
    expect(itemContextActions({ bag, gear: {}, item: 'potion', alive: true, canUse: false,
      canUseReason: '生命已满', trading: false })[0]).toMatchObject({ enabled: false, reason: '生命已满' });
    expect(itemContextActions({ bag, gear: { mainHand: 'axe_1' }, item: 'axe_1', alive: true, canUse: true,
      trading: false })[0]).toMatchObject({ enabled: false, reason: '已装备同款' });
    expect(itemContextActions({ bag, gear: {}, item: 'axe_1', alive: false, canUse: true, trading: true })
      .filter(action => action.id !== 'detail').every(action => !action.enabled)).toBe(true);

    const full: Bag = { gold: 0, slots: Array.from({ length: 40 }, () => ({ item: 'sword', count: 1 })) };
    expect(equipmentContextActions({ bag: full, gear: { mainHand: 'axe_1' }, slot: 'mainHand', alive: true })[0])
      .toMatchObject({ id: 'unequip', enabled: false, reason: '背包已满' });
  });
});

it('未达等级仍可查看和整理，升级后右键立即允许穿戴，职业限制保持', () => {
  const options = { bag: { gold: 0, slots: [{ item: 'blade_5' as const, count: 1 }] },
    gear: {}, item: 'blade_5' as const, alive: true, canUse: false, trading: false };
  const locked = itemContextActions({ ...options, level: 19 });
  expect(locked[0]).toMatchObject({ id: 'equip', enabled: false, reason: '需要 20 级' });
  expect(locked.find(a => a.id === 'detail')?.enabled).toBe(true);
  expect(locked.find(a => a.id === 'move')?.enabled).toBe(true);
  expect(itemContextActions({ ...options, level: 20 })[0].enabled).toBe(true);
  expect(itemContextActions({ ...options, level: 30, classId: 'mage' })[0].enabled).toBe(false);
});

it('军装穿戴只检查职业和军衔，拾荒者与巨龙传奇仍有等级门槛', () => {
  const equip = (item: ItemId, level: number, rank?: number) => itemContextActions({
    bag: { gold: 0, slots: [{ item, count: 1 }] }, gear: {}, item, classId: 'adventurer',
    level, rank, alive: true, canUse: false, trading: false,
  })[0];
  expect(equip('mil_adventurer_1_chest', 30)).toMatchObject({ enabled: false, reason: '需要列兵 · 当前未授衔' });
  expect(equip('mil_adventurer_1_chest', 1, 0).enabled).toBe(true);
  expect(equip('mil_adventurer_7_chest', 1, 15).enabled).toBe(true);
  expect(equip('mil_mage_1_chest', 30, 15)).toMatchObject({ enabled: false, reason: '当前职业不可穿戴' });
  expect(equip('scavenger_chest', 24, 0)).toMatchObject({ enabled: false, reason: '需要 25 级' });
  expect(equip('scavenger_chest', 25)).toMatchObject({ enabled: false, reason: '需要列兵 · 当前未授衔' });
  expect(equip('scavenger_chest', 25, 0).enabled).toBe(true);
  expect(equip('dragon_mail', 29, 15)).toMatchObject({ enabled: false, reason: '需要 30 级' });
  expect(equip('dragon_mail', 30).enabled).toBe(true);
});
