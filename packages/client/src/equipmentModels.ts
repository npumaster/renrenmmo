import { ARMOR_SERIES, EQUIPMENT_SETS, MILITARY_STYLES, ITEMS } from '@mmo/shared';
import type { ArmorSlot, AvatarModel, DragonLegendary, EquipSlot, ItemId } from '@mmo/shared';
import { militaryTint } from './militaryFabric';
import catalog from './outfitCatalog.json';

export type OutfitStyle = 'peasant' | 'ranger' | 'wizard' | 'knight' | 'mail';
// 名字兼容旧模型与 NPC；玩家将这些分区显示为原素材皮肤，而不是纯色衣服。
export const BASE_BODY_LAYERS = ['Shirt', 'UpperSleeves', 'LowerSleeves', 'Hands', 'Pants', 'Boots'] as const;
export type BodyLayer = typeof BASE_BODY_LAYERS[number];
// 各套胸甲和上衣只替换躯干；完整手臂由 Arms 模块替换，不能随胸甲一起隐藏。
export const COVERED_LAYERS: Partial<Record<EquipSlot, readonly BodyLayer[]>> = {
  chest: ['Shirt'], hands: ['UpperSleeves', 'LowerSleeves', 'Hands'], legs: ['Pants'], feet: ['Boots'],
};

export interface ItemModelRef {
  readonly file: string;
  /** 必须整组加载的服装节点；掉落、图标与穿戴使用同一套组合。 */
  readonly parts?: readonly string[];
}

export interface WornModelRef extends ItemModelRef {
  readonly parts: readonly string[];
  readonly covers: readonly BodyLayer[];
}

const DRAGON_ART: Partial<Record<ItemId, ItemId>> = {
  dragon_blade: 'blade_5', dragon_axe: 'axe_7', dragon_hammer: 'hammer_7', dragon_pistol: 'pistol_7',
  dragon_bow: 'bow_7', dragon_mace: 'hammer_7', dragon_staff: 'mage_staff_7',
  dragon_cloth: 'cloth_chest_4', dragon_mail: 'mail_chest_2', dragon_leather: 'leather_chest_4',
  dragon_shield: 'shield_3', dragon_plate: 'plate_chest_4',
} satisfies Record<DragonLegendary, ItemId>;

/** 套装专属染色：仍复用同一套 GLB，只覆盖材质颜色，不新增美术资源。 */
const ITEM_TINT: Partial<Record<ItemId, [number, number, number]>> = {
  mage_staff_1: [1, 1, 1], mage_staff_2: [1, 1, 1], mage_staff_3: [1, 1, 1], mage_staff_4: [1, 1, 1],
  mage_staff_5: [1, 1, 1], mage_staff_6: [1, 1, 1], mage_staff_7: [1, 1, 1],
  scavenger_head: [0.64, 0.76, 1.14],
  scavenger_chest: [1.16, 0.94, 0.64],
  scavenger_hands: [0.64, 0.76, 1.14],
  scavenger_legs: [1.16, 0.94, 0.64],
  scavenger_feet: [0.64, 0.76, 1.14],
};

/** 同一件战利品的背包照片、握点、衣甲分区与地面造型都来自同一套真实素材。 */
export function equipmentArt(id: ItemId): ItemId {
  if (id === 'dawn_bow') return 'bow_3';
  if (id === 'dawn_blade') return 'blade_3';
  if (id === 'dawn_staff') return 'mage_staff_3';
  if (id === 'mail_chest_4') return 'mail_chest_2';
  if (id === 'apprentice_pistol') return 'pistol_1';
  const magePistol = /^mage_pistol_([2-7])$/.exec(id);
  if (magePistol) return `pistol_${magePistol[1]}` as ItemId;
  if (id.startsWith('knight_')) return id.slice(7) as ItemId;
  if (id === 'shield_15') return 'shield_2';
  if (id === 'shield_20') return 'shield_3';
  return DRAGON_ART[id] ?? id;
}

/** NPC 的农夫服仅用于外观，不对应玩家的物品或装备格。 */
export function npcOutfitRef(model: AvatarModel): WornModelRef {
  return {
    file: `${catalog.directory}/${model}_peasant.glb`,
    parts: ['chest', 'hands', 'legs', 'feet'].map(slot => `Outfit_${slot}`),
    covers: BASE_BODY_LAYERS,
  };
}

export function itemModelRef(id: ItemId): ItemModelRef {
  const def = ITEMS[id];
  // 青铜剑来自 Fantasy Props，手枪来自 Ultimate Gun Pack，其余武器与盾来自 Medieval Weapons。
  if (def.weapon || def.slot === 'offHand') return { file: `item_${equipmentArt(id)}.glb` };
  if (def.material && def.slot) {
    return wornModelRef(id, 'male')!;
  }
  // 卷起的 Quaternius 卷轴比程序拼出的布卷更接近绷带在地上的轮廓。
  if (id === 'military_steel') return { file: 'item_refined_iron.glb' };
  if (id === 'bandage') return { file: 'item_scroll.glb' };
  return { file: `item_${id}.glb` };
}

export function wornModelRef(id: ItemId, model: AvatarModel): WornModelRef | null {
  const def = ITEMS[id];
  if (!def.material || !def.slot) return null;
  const definition = catalog.armor[def.material];
  // 法师套装没有帽子，沿用同包的兜帽；骑士头部使用真正的盔甲。
  const style = def.slot === 'head' ? definition.headStyle : definition.style;
  const parts = def.slot === 'chest' ? definition.chestParts[def.tier >= 2 ? 1 : 0]! : [def.slot as ArmorSlot];
  return {
    file: `${catalog.directory}/${model}_${style}.glb`,
    parts: parts.map(part => `Outfit_${part}`),
    covers: COVERED_LAYERS[def.slot] ?? [],
  };
}

const WEAPON_TINT: readonly [number, number, number][] = [
  [1.04, 0.91, 0.72], [1.02, 1.03, 1.07], [0.78, 1.02, 0.90], [1.10, 0.75, 0.62], [0.75, 0.98, 1.15],
  [1.12, 0.88, 0.68], [0.76, 1.05, 1.15],
];

/** 只改变 Quaternius 原材质的色调，不改变或生成网格。 */
export function equipmentTint(id: ItemId): [number, number, number] {
  const def = ITEMS[id];
  if (def.quality === 'legendary') return [1.28, .93, .55];
  const fixed = ITEM_TINT[id];
  if (fixed) return [fixed[0], fixed[1], fixed[2]];
  if (def.set && def.set !== 'scavenger') return militaryTint(MILITARY_STYLES[def.tier - 1]!.base);
  // 原有职业散件保留染色。
  if (def.series || def.set) {
    const source: [number, number, number] = def.material
      ? [...catalog.armor[def.material].tints[def.tier >= 2 ? 1 : 0]!] as [number, number, number]
      : [1, 1, 1];
    const color = def.series ? ARMOR_SERIES[def.series].color : EQUIPMENT_SETS[def.set!].color;
    const tint = [((color >> 16) & 255) / 255, ((color >> 8) & 255) / 255, (color & 255) / 255] as const;
    const mix = .22 + (def.tier ?? 1) * .035;
    return [
      source[0] * (1 - mix) + tint[0] * mix * 1.15,
      source[1] * (1 - mix) + tint[1] * mix * 1.15,
      source[2] * (1 - mix) + tint[2] * mix * 1.15,
    ];
  }
  if (def.material) {
    const tint = catalog.armor[def.material].tints[def.tier >= 2 ? 1 : 0]!;
    return [tint[0]!, tint[1]!, tint[2]!];
  }
  if (def.weapon) return WEAPON_TINT[Math.min(WEAPON_TINT.length, def.tier) - 1]!;  if (def.slot === 'offHand') return def.tier >= 5 ? [0.72, 1.02, 1.16] : def.tier >= 3 ? [1.08, 0.96, 0.70] : def.tier === 2 ? [0.91, 1.02, 1.08] : [1, 1, 1];
  return [1, 1, 1];
}

/** 模块服装里裸露的手臂使用独立皮肤材质，不能跟随护甲染色或金属化。 */
export function isOutfitSkinMaterial(name: string): boolean {
  return /^MI_Regular_(?:Male|Female)$/.test(name);
}

/**
 * 一个 GLB 中合并了多套同名骨架，GLTFLoader 会从第二套起给节点追加 `_1`、`_2`。
 * 后缀以该套骨架的 root 名为准，不能直接用正则删末尾数字，否则会破坏原名 `spine_01`。
 */
export function outfitTargetBoneName(name: string, rootName: string): string {
  const suffix = /^root(_\d+)$/.exec(rootName)?.[1];
  return suffix && name.endsWith(suffix) ? name.slice(0, -suffix.length) : name;
}
