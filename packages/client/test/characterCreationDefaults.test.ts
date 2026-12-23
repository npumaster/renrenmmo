import { expect, it } from 'vitest';
import { ARMOR_SERIES, CHARACTER_CLASSES, CLASS_SERIES, STARTING_ITEMS, defaultAppearance, skinToneFor } from '@mmo/shared';
import { creationPreviewEquipment, defaultCreationAppearance, resolveCreationFaction } from '../src/characterCreationDefaults';

it('新角色始终使用浅米初始肤色，旧角色仍按名字还原原肤色', () => {
  const created = defaultCreationAppearance();
  expect(created.skinTone).toBe('skin-2');
  for (const name of ['冒险者', 'Alice', 'Bob']) {
    expect(skinToneFor(name, created)).toBe('skin-2');
  }
  expect(defaultAppearance('male').skinTone).toBeUndefined();
});

it('创建角色预览不穿护甲，只保留入门武器；重塑时继续试穿职业装备', () => {
  for (const classId of CHARACTER_CLASSES) {
    const [mainHand, offHand] = STARTING_ITEMS[classId];
    const created = creationPreviewEquipment(classId);
    expect(created.mainHand).toBe(mainHand);
    expect(created.offHand).toBe(offHand);
    for (const slot of ['head', 'chest', 'hands', 'legs', 'feet'] as const) {
      expect(created[slot], `${classId} 的 ${slot}`).toBeUndefined();
    }
    expect(creationPreviewEquipment(classId, true))
      .toEqual({ ...ARMOR_SERIES[CLASS_SERIES[classId][0]].items, mainHand, offHand });
  }
});

it('随机阵营默认按等概率在两个阵营间分配，指定阵营保持不变', () => {
  expect(resolveCreationFaction('random', () => 0)).toBe('stonewatch');
  expect(resolveCreationFaction('random', () => 0.4999)).toBe('stonewatch');
  expect(resolveCreationFaction('random', () => 0.5)).toBe('tidebound');
  expect(resolveCreationFaction('random', () => 0.9999)).toBe('tidebound');
  expect(resolveCreationFaction('stonewatch', () => 0.99)).toBe('stonewatch');
  expect(resolveCreationFaction('tidebound', () => 0)).toBe('tidebound');
});
