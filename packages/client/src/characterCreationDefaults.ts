import { ARMOR_SERIES, CLASS_SERIES, STARTING_ITEMS, defaultAppearance } from '@mmo/shared';
import type { Appearance, CharacterClass, Equipment, SkinTone } from '@mmo/shared';

export const DEFAULT_CREATION_SKIN_TONE: SkinTone = 'skin-2';

/** 新角色显式保存浅米色；旧角色缺少肤色时仍沿用按名字还原的颜色。 */
export function defaultCreationAppearance(): Appearance & { skinTone: SkinTone } {
  return { ...defaultAppearance('male'), skinTone: DEFAULT_CREATION_SKIN_TONE };
}

/** 创建角色预览不穿护甲，直接露出基础身体以查看体型和肤色；重塑时仍试穿对应职业装备。 */
export function creationPreviewEquipment(classId: CharacterClass, reshaping = false): Equipment {
  const [mainHand, offHand] = STARTING_ITEMS[classId];
  const weapon: Equipment = mainHand ? { mainHand, ...(offHand ? { offHand } : {}) } : {};
  if (!reshaping) return weapon;
  return { ...ARMOR_SERIES[CLASS_SERIES[classId][0]].items, ...weapon };
}
