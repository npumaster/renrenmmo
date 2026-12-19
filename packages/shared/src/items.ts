import { CLASS_INFO, type CharacterClass } from './classes';
import type { AttributePoints } from './attributes';
import { ATTACK_RANGE, CLIENT_ATTACK_RANGE, CLIENT_HOLD_RANGE, CLIENT_PISTOL_HOLD_RANGE, CLIENT_PISTOL_RANGE,
  CLIENT_STAFF_HOLD_RANGE, CLIENT_STAFF_RANGE, ENHANCE_EARLY_MAX, ENHANCE_MAX, EQUIPMENT_DROP_TIERS, PISTOL_MAGAZINE_SIZE, PISTOL_RANGE, PISTOL_RELOAD_MS,
  PLAYER_ATTACK_DAMAGE, PLAYER_ATTACK_INTERVAL_MS, POTION_HEAL, SET_SPELL_POWER_CAP, STAFF_RANGE,
  STAFF_STILL_MS } from './constants';
import { RUNE_KIND_NAMES, AFFIX_KINDS, AFFIX_CAPS, BASE_CRIT_DAMAGE, BASE_CRIT_RATE, affixValue, readAffixList } from './affixes';
import type { Affix, AffixKind } from './affixes';
import { ARMOR_SERIES, CLASS_SERIES, SET_PIECE_SLOTS, WARRIOR_SERIES_IDS, setStatBonuses, setEffects, hasSetEffect, EQUIPMENT_SETS, MILITARY_SET_IDS } from './sets';
import { MILITARY_RANKS } from './militaryRanks';
import type { SetId, ArmorSeriesId } from './sets';

export const BAG_SIZE = 40;
export const EQUIP_SLOTS = ['head', 'chest', 'hands', 'mainHand', 'offHand', 'legs', 'feet'] as const;
export type EquipSlot = (typeof EQUIP_SLOTS)[number];
export const SLOT_NAMES: Record<EquipSlot, string> = {
  head: '头部',
  chest: '胸部',
  hands: '手部',
  mainHand: '主手',
  offHand: '副手',
  legs: '腿部',
  feet: '足部',
};
export const ARMOR_SLOTS = ['head', 'chest', 'hands', 'legs', 'feet'] as const;
export type ArmorSlot = (typeof ARMOR_SLOTS)[number];
export type ArmorMaterial = 'cloth' | 'leather' | 'plate' | 'mail';
export type MeleeWeaponKind = 'blade' | 'axe' | 'hammer';
export type WeaponKind = MeleeWeaponKind | 'pistol' | 'staff' | 'bow';
export type Quality = 'common' | 'fine' | 'rare' | 'legendary';
export const QUALITY_NAMES = { common: '普通', fine: '精良', rare: '稀有', legendary: '传奇' } as const;
export const DRAGON_LEGENDARIES = ['dragon_blade', 'dragon_axe', 'dragon_hammer', 'dragon_pistol', 'dragon_shield', 'dragon_plate', 'dragon_bow', 'dragon_mace', 'dragon_staff', 'dragon_mail', 'dragon_cloth', 'dragon_leather'] as const;
export type DragonLegendary = typeof DRAGON_LEGENDARIES[number];
/** 军装和拾荒者使用独立的套装编号，旧职业散件的编号不变。 */
export type SetItemId = `${SetId}_${ArmorSlot}`;
export const GEM_COLORS = ['red', 'green', 'blue'] as const;
export type GemId = `gem_${typeof GEM_COLORS[number]}_${1 | 2 | 3}`;
export interface WeaponSocket { gem?: GemId }
export const GEM_NAMES = { red: '红宝石', green: '绿宝石', blue: '蓝宝石' };
export const GEM_STATS = { red: '力量', green: '敏捷', blue: '智慧' };
export type RuneDrop = `rune_${AffixKind}_${1 | 2}`;
export type ItemId =
  | 'wood_log' | 'firewood'
  | 'iron_ore' | 'forge_ingot' | 'raw_gem' | GemId | RuneDrop
  | DragonLegendary
  | `${'bow' | 'knight_blade' | 'knight_hammer'}_${1 | 2 | 3 | 4 | 5 | 6 | 7}`
  | 'shield_15' | 'shield_20' | 'dawn_blade' | 'dawn_bow' | 'dawn_staff' | 'mail_chest_4'
  | 'apprentice_pistol' | 'mana_potion' | 'greater_mana_potion'
  | `mage_pistol_${2 | 3 | 4 | 5 | 6 | 7}`
  | `mage_staff_${1 | 2 | 3 | 4 | 5 | 6 | 7}`
  | SetItemId
  | `${ArmorSeriesId}_${ArmorSlot}`
  | 'military_steel'
  | 'gold'
  | 'potion'
  | 'battle_sigil'
  | 'sword'
  | 'bandage'
  | 'greater_potion'
  | 'carrot'
  | 'coin_relic'
  | 'iron_key'
  | 'gold_key'
  | 'chalice'
  | 'old_book'
  | 'spellbook'
  | 'scroll'
  | 'sealed_scroll'
  | 'bottle'
  | 'small_bottles'
  | 'pouch'
  | 'rope'
  | 'chain'
  | 'whetstone'
  | 'torch'
  | 'candle'
  | 'metal_bucket'
  | 'wooden_bucket'
  | 'iron_pot'
  | 'bronze_vase'
  | 'royal_vase'
  | 'mug'
  | 'cutlery'
  | 'adventurer_bag'
  | `${MeleeWeaponKind}_${1 | 2 | 3 | 4 | 5 | 6 | 7}`
  | `pistol_${1 | 2 | 3 | 4 | 5 | 6 | 7}`
  | `shield_${1 | 2 | 3 | 4 | 5}`
  | `${ArmorMaterial}_${ArmorSlot}_${1 | 2}`
  | 'cloth_hands_3' | 'leather_feet_3' | 'plate_head_3'
  | 'cloth_chest_4' | 'leather_chest_4' | 'plate_chest_4'
  | 'rations' | 'concentrated_potion' | 'treasure_scroll' | 'fire_resist_potion'
  | 'refined_iron' | 'guard_bone' | 'rift_crystal' | 'dragon_ember';

/** PvP 战败时可能损失的普通补给；钥匙、材料和高级药剂不在其中。 */
export const PVP_LOSS_SUPPLIES = ['potion', 'bandage', 'rations', 'carrot', 'battle_sigil', 'mana_potion'] as const satisfies readonly ItemId[];

/** 法杖的静态法伤、回蓝、站定共鸣与法术射程加成。 */
export interface StaffWeaponSpec {
  readonly spellPower: number;
  readonly manaRegen: number;
  readonly stillSpellPower: number;
  readonly stillMs: number;
  readonly spellRange: number;
}

export interface ItemDef {
  readonly id: ItemId;
  readonly name: string;
  readonly quality: Quality;
  readonly tier: number;
  /** 旧打造等级，保留原有图标和掉落分组，不能用于穿戴校验。 */
  readonly craftLevel?: number;
  /** 实际穿戴门槛。持有、交易、强化和预览不受等级限制。 */
  readonly requiredLevel?: number;
  readonly stackSize: number;
  readonly mining?: true;
  readonly forestry?: true;
  /** 只用于地面显示和分配，拾取直接进入符文袋。 */
  readonly runeDrop?: Affix;
  readonly maxCount: number;
  readonly usable: boolean;
  readonly slot?: EquipSlot;
  /** 随物品定义生效，不写进格子，不受强化或符文影响。 */
  readonly attributes?: Readonly<AttributePoints>;
  /** 职业硬绑定；省略表示不限职业。 */
  readonly classOnly?: CharacterClass;
  /** 散件仅共享外观与掉落档位。 */
  readonly series?: ArmorSeriesId;
  /** 仅套装需要军衔。 */
  readonly set?: SetId;
  /** 装备的符文孔上限，职业军装为一孔。 */
  readonly maxAffixes?: 1;
  readonly material?: ArmorMaterial;
  readonly weapon?: { readonly kind: WeaponKind; readonly damage: number; readonly interval: number;
    readonly range?: number; readonly magazineSize?: number; readonly reloadMs?: number;
    readonly brokenMonsterBonus?: number };
  /** 仅魔铳具有，满层星火强化下一次射击技能。 */
  readonly sparkBonus?: number;
  readonly staffWeapon?: StaffWeaponSpec;
  readonly armor?: number;
  /** 仅在主动营火休息时每秒额外恢复的生命。 */
  readonly regen?: number;
  readonly heal?: number;
  readonly manaRestore?: number;
  readonly discardable?: boolean;
  readonly useEffect?: 'rations' | 'treasure' | 'fireResist';
  readonly description?: string;
  readonly buyPrice?: number;
  readonly sellPrice?: number;
}

const GEAR_LEVELS = [1, 5, 10, 15, 20, 25, 30, 30] as const;
const ARMOR_WEIGHTS = [2, 4, 1, 3, 2] as const;
const MELEE_BONUS = {
  blade: [6, 9, 13, 17, 22, 26, 30, 34],
  axe: [11, 15, 20, 26, 31, 37, 42, 47],
  hammer: [16, 21, 28, 34, 41, 47, 54, 61],
} as const;

export const ARMOR_CLASS = { mail: 'adventurer', plate: 'knight', cloth: 'mage', leather: 'archer' } as const;
export const STARTING_ITEMS: Record<CharacterClass, readonly ItemId[]> = {
  adventurer: ['blade_1'], knight: ['knight_blade_1', 'shield_1'], archer: ['bow_1'], mage: ['mage_staff_1'],
};
export const SHIELD_TIERS = ['shield_1', 'shield_2', 'shield_3', 'shield_15', 'shield_20', 'shield_4', 'shield_5'] as const;

/** 军装按档位保留原固定属性；其他装备按穿戴等级分配，避免受旧阶号影响。 */
function gearAttributes(item: ItemDef): AttributePoints {
  const { slot, classOnly: role, requiredLevel: level = 1 } = item;
  const military = item.set && item.set !== 'scavenger';
  const legendary = item.quality === 'legendary';
  const bonus = { strength: 0, dexterity: 0, intelligence: 0 };
  if (slot === 'mainHand') {
    const primary = role === 'mage' ? 'intelligence' : role === 'archer' ? 'dexterity' : 'strength';
    bonus[primary] = role === 'knight' ? (legendary ? 3 : level >= 20 ? 2 : 1)
      : legendary ? 5 : 1 + Math.floor(level / 10);
  } else if (slot === 'offHand') bonus.strength = level >= 30 ? 2 : 1;
  else if (slot === 'chest') bonus.strength = legendary ? 3 : military || level >= 15 ? 2 : 1;
  else if (slot === 'legs') bonus.strength = (military ? item.tier >= 4 : level >= 25) ? 2 : 1;
  else if (role === 'mage' && slot !== 'feet') bonus.intelligence = 1;
  else if (slot === 'head' && role !== 'archer') bonus.strength = 1;
  else bonus.dexterity = 1;
  return bonus;
}

function defineItems(): Record<ItemId, ItemDef> {
  const table = {} as Record<ItemId, ItemDef>;
  const add = (id: ItemId, name: string, extra: Partial<ItemDef>) => {
    const stackSize = extra.stackSize ?? (extra.heal || extra.manaRestore || extra.useEffect ? 20 : 1);
    table[id] = {
      id,
      name,
      tier: 1,
      quality: 'common',
      stackSize,
      maxCount: BAG_SIZE * stackSize,
      usable: !!(extra.heal || extra.manaRestore || extra.useEffect),
      ...(extra.slot && !extra.set ? { requiredLevel: GEAR_LEVELS[(extra.tier ?? 1) - 1] } : {}),
      ...extra,
    };
  };
  const timber = { forestry:true, stackSize:99 } as const;
  add('wood_log','原木',{ ...timber, description:'在林场砍伐获得。到野外营火旁可将 1 根原木劈成 2 份木柴。' });
  add('firewood','木柴',{ ...timber, description:'在野外营火旁消耗 1 份木柴点火，双方玩家均可休息，火焰持续 10 分钟。' });
  const mineral = { mining: true, stackSize: 99 } as const;
  add('iron_ore', '铁矿石', { ...mineral, description: '野外采矿获得。每 3 个可在本村铁匠处冶炼为 1 个锻铁锭。' });
  add('forge_ingot', '锻铁锭', { ...mineral, quality: 'fine', description: '用于主手武器保成强化和升级矿镐。' });
  add('raw_gem', '宝石原石', { ...mineral, quality: 'rare', description: '采矿时偶尔获得，可在本村铁匠处切割。' });
  for (const color of GEM_COLORS) for (const tier of [1, 2, 3] as const) {
    add(`gem_${color}_${tier}`, GEM_NAMES[color] + ['','Ⅰ','Ⅱ','Ⅲ'][tier], {
      ...mineral, quality: tier === 3 ? 'rare' : 'fine', tier,
      description: `镶嵌到${color === 'blue' ? '法师' : '主手'}武器，${GEM_STATS[color]} +${tier}。可在本村铁匠处免费拆卸。`,
    });
  }
  for (const kind of AFFIX_KINDS) for (const tier of [1, 2] as const) {
    const name = RUNE_KIND_NAMES[kind];
    add(`rune_${kind}_${tier}`, name + '符文' + (tier === 1 ? 'Ⅰ' : 'Ⅱ'),
      { runeDrop: { kind, tier }, quality: tier === 1 ? 'fine' : 'rare', discardable: false });
  }
  add('gold', '金币', { maxCount: 999_999_999 });
  add('potion', '治疗药水', { heal: POTION_HEAL, buyPrice: 15, sellPrice: 5 });
  add('battle_sigil', '战技徽记', {
    stackSize: 99,
    buyPrice: 4,
    sellPrice: 1,
    description: '镌有古老战纹，施展旋风斩或神圣壁垒时消耗一枚。',
  });
  add('sword', '青铜剑', {
    slot: 'mainHand',
    weapon: { kind: 'blade', damage: 8, interval: PLAYER_ATTACK_INTERVAL_MS },
    buyPrice: 100,
    sellPrice: 25,
  });
  // 已发布的魔铳保留存档编号和外观映射。职业归属统一由武器类型决定。
  const sparkPistols = [
    { name: '初星魔铳', damage: 11, reloadMs: 1800, quality: 'common', sparkBonus: .08 },
    { name: '霜语魔铳', damage: 15, reloadMs: 1750, quality: 'fine', sparkBonus: .10 },
    { name: '流萤魔铳', damage: 20, reloadMs: 1700, quality: 'fine', sparkBonus: .12 },
    { name: '裂界魔铳', damage: 25, reloadMs: 1650, quality: 'rare', sparkBonus: .14 },
    { name: '月幕魔铳', damage: 30, reloadMs: 1600, quality: 'rare', sparkBonus: .16 },
    { name: '曜龙魔铳', damage: 36, reloadMs: 1500, quality: 'rare', sparkBonus: .18 },
    { name: '终焰魔铳', damage: 41, reloadMs: 1400, quality: 'rare', sparkBonus: .22 },
  ] as const;
  sparkPistols.forEach((spec, i) => add(i === 0 ? 'apprentice_pistol' : `mage_pistol_${(i + 1) as 2 | 3 | 4 | 5 | 6 | 7}`, spec.name, {
    tier: i + 1, quality: spec.quality, slot: 'mainHand', sparkBonus: spec.sparkBonus,
    ...(i === 0 ? { buyPrice: 120 } : { craftLevel: GEAR_LEVELS[i] }),
    sellPrice: [30, 30, 50, 80, 110, 150, 200][i], discardable: true,
    weapon: { kind: 'pistol', damage: spec.damage, interval: 900, range: PISTOL_RANGE,
      magazineSize: PISTOL_MAGAZINE_SIZE, reloadMs: spec.reloadMs },
    description: '游侠魔铳。普攻造成伤害积攒星火，满 3 层强化下一次射击技能。8 秒未命中清空，换弹保留。',
  }));
  const staffs = [
    { name: '初星法杖', level: 1, damage: 11, interval: 1250, quality: 'common' as Quality, spellPower: .04, manaRegen: .5,
      stillSpellPower: .03, spellRange: 1, buyPrice: 80, sellPrice: 15 },
    { name: '霜语法杖', level: 5, damage: 14, interval: 1200, quality: 'fine' as Quality, spellPower: .06, manaRegen: .75,
      stillSpellPower: .04, spellRange: 1, sellPrice: 30 },
    { name: '流萤法杖', level: 10, damage: 18, interval: 1150, quality: 'fine' as Quality, spellPower: .08, manaRegen: 1,
      stillSpellPower: .05, spellRange: 1, sellPrice: 50 },
    { name: '裂界法杖', level: 15, damage: 23, interval: 1150, quality: 'rare' as Quality, spellPower: .10, manaRegen: 1.25,
      stillSpellPower: .06, spellRange: 2, sellPrice: 80 },
    { name: '月幕法杖', level: 20, damage: 26, interval: 1100, quality: 'rare' as Quality, spellPower: .12, manaRegen: 1.5,
      stillSpellPower: .07, spellRange: 2, sellPrice: 110 },
    { name: '曜龙法杖', level: 25, damage: 31, interval: 1100, quality: 'rare' as Quality, spellPower: .15, manaRegen: 2,
      stillSpellPower: .08, spellRange: 2, sellPrice: 150 },
    { name: '星穹法杖', level: 30, damage: 33, interval: 1050, quality: 'rare' as Quality, spellPower: .18, manaRegen: 2.5,
      stillSpellPower: .10, spellRange: 2, sellPrice: 200 },
  ] as const;
  staffs.forEach((spec, i) => add(`mage_staff_${(i + 1) as 1 | 2 | 3 | 4 | 5 | 6 | 7}`, spec.name, {
    tier: i + 1, craftLevel: spec.level, quality: spec.quality, slot: 'mainHand', classOnly: 'mage',
    ...('buyPrice' in spec ? { buyPrice: spec.buyPrice } : {}),
    sellPrice: spec.sellPrice, discardable: true,
    weapon: { kind: 'staff', damage: spec.damage, interval: spec.interval, range: STAFF_RANGE },
    staffWeapon: { spellPower: spec.spellPower, manaRegen: spec.manaRegen,
      stillSpellPower: spec.stillSpellPower, stillMs: STAFF_STILL_MS, spellRange: spec.spellRange },
    description: `法师双手法杖。星辉弹射程 ${STAFF_RANGE} 米，无需换弹。装备后法术射程增加 ${spec.spellRange} 米。站定 ${STAFF_STILL_MS / 1000} 秒获得星穹共鸣，额外提高法术伤害。`,
  }));
  add('mana_potion', '法力药水', { manaRestore: 40, buyPrice: 20, sellPrice: 6, description: '恢复 40 点法力，仅法师可用；与生命补给共用 5 秒冷却。' });
  add('greater_mana_potion', '强效法力药水', { quality: 'fine', manaRestore: 80, buyPrice: 45, sellPrice: 14, description: '恢复 80 点法力，仅法师可用；与生命补给共用 5 秒冷却。' });
  add('pistol_1', '工坊手枪', {
    slot: 'mainHand',
    weapon: { kind: 'pistol', damage: 11, interval: 800, range: PISTOL_RANGE,
      magazineSize: PISTOL_MAGAZINE_SIZE, reloadMs: PISTOL_RELOAD_MS },
    buyPrice: 120, sellPrice: 30,
    description: '双手持握的工坊火器。无限备弹，弹匣打空后自动换弹，移动不中断；不能同时装备盾牌。',
  });
  const pistols = [
    { name: '巡路手枪', level: 5, damage: 15, interval: 800, reloadMs: 1900, quality: 'common' },
    { name: '护卫手枪', level: 10, damage: 20, interval: 800, reloadMs: 1850, quality: 'fine' },
    { name: '哨卫短铳', level: 15, damage: 25, interval: 800, reloadMs: 1800, quality: 'fine' },
    { name: '守誓手铳', level: 20, damage: 30, interval: 800, reloadMs: 1750, quality: 'rare' },
    { name: '斥候快铳', level: 25, damage: 36, interval: 800, reloadMs: 1400, quality: 'rare' },
    { name: '裂隙重铳', level: 30, damage: 41, interval: 750, reloadMs: 1650, quality: 'rare' },
  ] as const;
  pistols.forEach((spec, i) => add(`pistol_${(i + 2) as 2 | 3 | 4 | 5 | 6 | 7}`, spec.name, {
    tier: i + 2, craftLevel: spec.level, quality: spec.quality, slot: 'mainHand', sellPrice: 40 + i * 22,
    weapon: { kind: 'pistol', damage: spec.damage, interval: spec.interval, range: PISTOL_RANGE,
      magazineSize: PISTOL_MAGAZINE_SIZE, reloadMs: spec.reloadMs },
    description: '双手持握的工坊火器。无限备弹，可移动换弹；不能同时装备盾牌。',
  }));
  const weapons = {
    blade: ['巡路短剑', '细钢佩剑', '碧纹长剑', '赤焰军刀', '霜星之刃'],
    axe: ['林卫手斧', '镶铁战斧', '荒牙月斧', '烬锋裂斧', '苍狼之牙'],
    hammer: ['矿卫战镐', '铸铁方锤', '山脊战锤', '熔心重锤', '雷鸣之誓'],
  };
  for (const kind of ['blade', 'axe', 'hammer'] as const) {
    const interval = { blade: 700, axe: 900, hammer: 1100 }[kind];
    for (const tier of [1, 2, 3, 4, 5] as const) {
      const damage = MELEE_BONUS[kind][tier - 1]!;
      add(`${kind}_${tier}`, weapons[kind][tier - 1], {
        tier,
        slot: 'mainHand',
        quality: tier >= 4 ? 'rare' : tier >= 2 ? 'fine' : 'common',
        weapon: { kind, damage, interval },
        buyPrice: tier === 1 ? 80 : kind === 'axe' && tier === 3 ? 240 : undefined,
        sellPrice: 16 * tier,
      });
    }
    for (const [tier, level, name] of [
      [6, 25, { blade: '守桥长剑', axe: '裂痕战斧', hammer: '哨站重锤' }[kind]],
      [7, 30, { blade: '裂隙誓刃', axe: '余烬战斧', hammer: '裂隙战锤' }[kind]],
    ] as const) {
      add(`${kind}_${tier}`, name, {
        tier, craftLevel: level, slot: 'mainHand', quality: 'rare', sellPrice: 20 * tier,
        weapon: { kind, damage: MELEE_BONUS[kind][tier - 1]!, interval,
          ...(kind === 'axe' ? { brokenMonsterBonus: 0.1 } : {}) },
      });
    }
  }
  const bows = ['白蜡短弓', '绿荫猎弓', '风语长弓', '暮影猎弓', '苍鹰之翼', '龙牙战弓', '裂隙追风弓'];
  const crests = ['见习', '白银', '铁壁', '圣堂', '黎明', '龙誓', '王庭'];
  for (const tier of [1, 2, 3, 4, 5, 6, 7] as const) {
    const i = tier - 1;
    const base = { slot: 'mainHand', tier, quality: tier === 1 ? 'common' : tier <= 3 ? 'fine' : 'rare',
      sellPrice: tier * 16, ...(tier === 1 ? { buyPrice: 80 } : {}) } as const;
    add(`bow_${tier}`, bows[i]!, { ...base, classOnly: 'archer',
      weapon: { kind: 'bow', damage: [11, 15, 20, 25, 30, 36, 41][i]!, interval: 900, range: 12 } });
    add(`knight_blade_${tier}`, crests[i] + '佩剑', { ...base, classOnly: 'knight',
      weapon: { kind: 'blade', damage: MELEE_BONUS.blade[i]!, interval: 700 } });
    add(`knight_hammer_${tier}`, crests[i] + '权锤', { ...base, classOnly: 'knight',
      weapon: { kind: 'hammer', damage: MELEE_BONUS.axe[i]!, interval: 900 } });
  }
  add('shield_15', '圣堂方盾', { slot: 'offHand', tier: 4, quality: 'rare', armor: 23, sellPrice: 50 });
  add('shield_20', '晨光重盾', { slot: 'offHand', tier: 5, quality: 'rare', armor: 26, sellPrice: 55 });
  // 保留原黎明塔盾的稀有品质和 10 级门槛，也对新玩家开放同级掉落及兑换。
  for (const [id, source, name] of [
    ['dawn_blade','blade_3','黎明大剑'], ['dawn_bow','bow_3','黎明长弓'], ['dawn_staff','mage_staff_3','黎明法杖'],
  ] as const) {
    const template = table[source];
    add(id, name, { slot:'mainHand', tier:3, quality:'rare', classOnly:template.classOnly, sellPrice:48,
      weapon:{ ...template.weapon!, damage:template.weapon!.damage+1 }, staffWeapon:template.staffWeapon });
  }
  const sets = {
    mail: { names: ['行军', '戍卫'], parts: ['锁盔', '锁甲', '护腕', '锁裤', '战靴'] },
    cloth: { names: ['旅法', '星纹'], parts: ['兜帽', '法衣', '护腕', '长裤', '软靴'] },
    leather: { names: ['斥候', '苍隼'], parts: ['皮帽', '皮甲', '手套', '护腿', '猎靴'] },
    plate: { names: ['铁卫', '狮心'], parts: ['战盔', '胸铠', '护手', '腿铠', '战靴'] },
  };
  for (const material of ['cloth', 'leather', 'plate', 'mail'] as const) {
    for (const tier of [1, 2] as const) {
      ARMOR_SLOTS.forEach((slot, i) => {
        const weight = ARMOR_WEIGHTS[i]!;
        add(`${material}_${slot}_${tier}`, sets[material].names[tier - 1] + sets[material].parts[i], {
          tier,
          slot,
          material,
          quality: tier === 2 ? 'fine' : 'common',
          armor: weight * { cloth: [2, 3], leather: [3, 4], plate: [4, 6], mail: [3, 5] }[material][tier - 1]!,
          regen: { cloth: 1, leather: 0.5, plate: 0, mail: .25 }[material] * tier,
          buyPrice: tier === 1 ? 12 + 8 * weight : undefined,
          sellPrice: (4 + weight * 2) * tier,
        });
      });
    }
  }
  add('shield_1', '橡木圆盾', { slot: 'offHand', armor: 6, buyPrice: 45, sellPrice: 12 });
  add('shield_2', '铁箍鸢盾', { tier: 2, quality: 'fine', slot: 'offHand', armor: 12, sellPrice: 26 });
  add('shield_3', '黎明塔盾', { tier: 3, quality: 'rare', slot: 'offHand', armor: 20, sellPrice: 45 });
  add('shield_4', '守桥鸢盾', { tier: 4, craftLevel: 25, requiredLevel: 25, quality: 'fine', slot: 'offHand', armor: 28, sellPrice: 60 });
  add('shield_5', '遗迹塔盾', { tier: 5, craftLevel: 30, requiredLevel: 30, quality: 'rare', slot: 'offHand', armor: 34, sellPrice: 75 });
  const advancedArmor = [
    ['cloth_hands_3', '灰烬法护腕', 'cloth', 'hands', 25, 'fine', 11, 3],
    ['leather_feet_3', '裂纹猎靴', 'leather', 'feet', 25, 'fine', 24, 1.5],
    ['plate_head_3', '守桥战盔', 'plate', 'head', 25, 'fine', 27, 0],
    ['cloth_chest_4', '余烬法袍', 'cloth', 'chest', 30, 'rare', 45, 5],
    ['leather_chest_4', '影痕皮甲', 'leather', 'chest', 30, 'rare', 52, 2],
    ['mail_chest_4', '河谷战锁', 'mail', 'chest', 30, 'rare', 56, 1],
    ['plate_chest_4', '裂隙胸铠', 'plate', 'chest', 30, 'rare', 60, 0],
  ] as const;
  for (const [id, name, material, slot, requiredLevel, quality, armor, regen] of advancedArmor) {
    add(id, name, { tier: requiredLevel === 25 ? 3 : 4, craftLevel: requiredLevel, requiredLevel, quality,
      slot, material, armor, regen, sellPrice: requiredLevel * 2 });
  }
  // 布皮混搭的套装：五个部位按材质分别取布/皮模型，不需要新素材。
  const scavenger = [
    ['scavenger_head', '拾荒者布帽', 'cloth', 'head', 7, 3],
    ['scavenger_chest', '拾荒者皮甲', 'leather', 'chest', 18, 1.5],
    ['scavenger_hands', '拾荒者布腕', 'cloth', 'hands', 4, 3],
    ['scavenger_legs', '拾荒者皮裤', 'leather', 'legs', 11, 1.5],
    ['scavenger_feet', '拾荒者布靴', 'cloth', 'feet', 6, 3],
  ] as const;
  for (const [id, name, material, slot, armor, regen] of scavenger) {
    add(id, name, {
      tier: 3, craftLevel: 25, requiredLevel: EQUIPMENT_SETS.scavenger.requiredLevel, quality: 'fine', slot, material, armor, regen, sellPrice: 50,
      set: 'scavenger',
      description: '拾荒者套装：3 件拾取半径 +2 米；5 件每拾取 6 次掉落获得 1 枚战技徽记和 5 金币。',
    });
  }
  // 战士从二阶起每件提供 0.4 点主动休息加成，避免近战失血拖长连续练级。
  const setArmor = [
    { set: 'pioneer', material: 'cloth', quality: 'common', tier: 1, parts: ['兜帽', '旅装', '护手', '长裤', '软靴'],
      armorTotal: 60, regen: 0.2, buy: [20, 35, 20, 30, 20], sell: [10, 15, 10, 12, 10] },
    { set: 'garrison', material: 'plate', quality: 'fine', tier: 2, craftLevel: 5,
      parts: ['战盔', '胸铠', '护手', '腿铠', '战靴'], armorTotal: 84, regen: 0.4, sell: [20, 25, 18, 24, 20] },
    { set: 'windstalker', material: 'leather', quality: 'fine', tier: 3, craftLevel: 10,
      parts: ['皮帽', '皮甲', '手套', '护腿', '猎靴'], armorTotal: 96, regen: 0.4, sell: [24, 30, 20, 28, 24] },
    { set: 'breaker', material: 'plate', quality: 'rare', tier: 4, craftLevel: 15,
      parts: ['战盔', '胸铠', '护手', '腿铠', '战靴'], armorTotal: 108, regen: 0.4, sell: [28, 36, 24, 32, 28] },
    { set: 'oathkeeper', material: 'plate', quality: 'rare', tier: 5, craftLevel: 20,
      parts: ['头盔', '胸甲', '护手', '腿甲', '战靴'], armorTotal: 120, regen: 0.4, sell: [36, 44, 30, 40, 36] },
    { set: 'dragonspawn', material: 'plate', quality: 'rare', tier: 6, craftLevel: 25,
      parts: ['头盔', '胸甲', '护手', '腿甲', '战靴'], armorTotal: 144, regen: 0.4, sell: [44, 52, 38, 48, 44] },
    // 法师六套：全部布甲，护甲低于同阶战士套，靠回复、护盾和法术效果补足。
    { set: 'firststar', material: 'cloth', quality: 'common', tier: 1,
      parts: ['兜帽', '法衣', '护腕', '长裤', '软靴'], armorTotal: 48, regen: 0.4,
      buy: [20, 35, 20, 30, 20], sell: [10, 15, 10, 12, 10] },
    { set: 'frostwhisper', material: 'cloth', quality: 'fine', tier: 2, craftLevel: 5,
      parts: ['头冠', '法衣', '护腕', '长裤', '软靴'], armorTotal: 60, regen: 0.5,
      sell: [20, 25, 18, 24, 20] },
    { set: 'firefly', material: 'cloth', quality: 'fine', tier: 3, craftLevel: 10,
      parts: ['兜帽', '法袍', '手套', '护腿', '步履'], armorTotal: 72, regen: 0.5,
      sell: [24, 30, 20, 28, 24] },
    { set: 'riftweaver', material: 'cloth', quality: 'rare', tier: 4, craftLevel: 15,
      parts: ['面纱', '法袍', '护手', '腿衣', '行靴'], armorTotal: 84, regen: 0.6,
      sell: [28, 36, 24, 32, 28] },
    { set: 'moonveil', material: 'cloth', quality: 'rare', tier: 5, craftLevel: 20,
      parts: ['头纱', '法衣', '护手', '长裤', '软靴'], armorTotal: 96, regen: 0.8,
      sell: [36, 44, 30, 40, 36] },
    { set: 'sundrake', material: 'cloth', quality: 'rare', tier: 6, craftLevel: 25,
      parts: ['头冠', '法袍', '护手', '腿衣', '软靴'], armorTotal: 120, regen: 1.0,
      sell: [44, 52, 38, 48, 44] },
  ] as const;
  for (const spec of setArmor) {
    const name = ARMOR_SERIES[spec.set].name;
    const warrior = WARRIOR_SERIES_IDS.some(set => set === spec.set);
    const parts = warrior ? sets.mail.parts : spec.parts;
    SET_PIECE_SLOTS.forEach((slot, i) => {
      const price = 'buy' in spec ? spec.buy[i]! : undefined;
      add(`${spec.set}_${slot}` as ItemId, name + parts[i], {
        series: spec.set, tier: spec.tier, craftLevel: 'craftLevel' in spec ? spec.craftLevel : undefined,
        quality: spec.quality, slot, material: warrior ? 'mail' : spec.material, armor: spec.armorTotal / 12 * ARMOR_WEIGHTS[i]!,
        regen: spec.regen,
        ...(price === undefined ? {} : { buyPrice: price }),
        sellPrice: spec.sell[i]!,
      });
    });
  }
  for (const role of ['knight', 'archer'] as const) {
    const material = role === 'knight' ? 'plate' : 'leather';
    CLASS_SERIES[role].forEach((set, n) => {
      const suit = ARMOR_SERIES[set];
      const total = (role === 'knight' ? [72, 96, 108, 120, 144, 168] : [48, 72, 84, 96, 108, 132])[n]!;
      SET_PIECE_SLOTS.forEach((slot, i) => {
        const source = table[ARMOR_SERIES[WARRIOR_SERIES_IDS[n]!].items[slot]];
        add(suit.items[slot], suit.name + sets[material].parts[i], {
          series: set, slot, material, tier: n + 1, quality: suit.quality, sellPrice: source.sellPrice,
          buyPrice: source.buyPrice, armor: total * ARMOR_WEIGHTS[i]! / 12, regen: role === 'archer' ? .4 : .2,
        });
      });
    });
  }
  // 每 12 点按原部位权重分配，余数也按固定次序增加，保证升阶时任何部位都不降甲。
  const armorOrder = [1, 3, 0, 4, 1, 2, 3, 1, 4, 0, 3, 1];
  for (const set of MILITARY_SET_IDS) {
    const suit = EQUIPMENT_SETS[set], total = suit.armorTotal!;
    SET_PIECE_SLOTS.forEach((slot, i) => {
      const source = table[ARMOR_SERIES[suit.effectKey!].items[slot]], material = source.material!;
      const armor = Math.floor(total / 12) * ARMOR_WEIGHTS[i]! + armorOrder.slice(0, total % 12).filter(x => x === i).length;
      add(suit.items[slot], suit.name + sets[material].parts[i], {
        set, slot, material, armor, regen: source.regen, maxAffixes: 1, tier: suit.tier, quality: suit.quality,
        classOnly: suit.classOnly, sellPrice: 1, discardable: false,
        description: suit.description,
      });
    });
  }
  add('military_steel', '军用钢锭', { quality: 'fine', stackSize: 99, sellPrice: 2,
    description: '15 级及以上野怪有几率掉落。在本村战团导师处制作或升阶军衔套装。' });
  add('bandage', '亚麻绷带', { heal: 20, buyPrice: 6, sellPrice: 2 });
  add('greater_potion', '强效治疗药水', { tier: 2, quality: 'fine', heal: 65, sellPrice: 14 });
  add('rations', '行军口粮', { useEffect: 'rations', buyPrice: 18, sellPrice: 5,
    description: '脱战后食用，移动中持续恢复生命，受击后中断。' });
  add('concentrated_potion', '浓缩治疗药', { quality: 'fine', heal: 90, sellPrice: 22 });
  add('treasure_scroll', '寻宝卷轴', { quality: 'fine', useEffect: 'treasure', sellPrice: 20,
    description: '标记最近一处可开启的已刷新宝箱。没有目标时不会消耗。' });
  add('fire_resist_potion', '抗灼药剂', { quality: 'fine', useEffect: 'fireResist', buyPrice: 90, sellPrice: 22,
    description: '30 秒内降低高阶裂隙恶魔灼热伤害的 30%。' });
  add('refined_iron', '精铁矿', { stackSize: 20, sellPrice: 8, description: '用钢制矿镐在铁心洲采集，也可从铁锁箱或巨龙奖励中获得。精雕符文每次需要 2 份。' });
  add('guard_bone', '守军骨片', { quality: 'fine', stackSize: 20, sellPrice: 12,
    description: '击败骷髅幽魂或参与巨龙挑战获得，精雕符文每次需要 2 份。' });
  add('rift_crystal', '裂隙结晶', { quality: 'fine', stackSize: 20, sellPrice: 16,
    description: '刻精雕符文需要 1 份，刻龙纹符文需要 3 份。' });
  add('dragon_ember', '龙心余烬', { quality: 'rare', stackSize: 20, sellPrice: 20,
    description: '来自高阶讨伐、每周悬赏和巨龙挑战，龙纹符文每次需要 2 份。' });

  // 野外杂物与珍藏品可堆叠，不占用稀缺的装备格。它们不带战斗属性，
  // 但让怪物掉落不再只是装备；卖价是它们的主要用途。
  const trade = (
    id: ItemId,
    name: string,
    quality: Quality,
    stackSize: number,
    sellPrice: number,
    description: string,
  ) => add(id, name, { quality, stackSize, sellPrice, description });
  add('carrot', '田园胡萝卜', {
    stackSize: 20,
    heal: 8,
    sellPrice: 1,
    description: '新鲜的野外食物，可以恢复少量生命。',
  });
  trade('iron_key', '旧铁钥匙', 'common', 10, 3, '开启野外铁锁箱时消耗一把。');
  trade('old_book', '旧旅行笔记', 'common', 5, 3, '记着褪色的路线和旅人传闻。');
  trade('scroll', '手抄卷轴', 'common', 10, 4, '写满难以辨认的手抄文字。');
  trade('bottle', '旧玻璃瓶', 'common', 20, 1, '炼金术师会收购的空瓶。');
  trade('pouch', '旅人皮袋', 'common', 10, 2, '结实的小皮袋，可以换些金币。');
  trade('rope', '麻绳卷', 'common', 10, 2, '冒险者总能给它找到用途。');
  trade('whetstone', '磨刀石', 'common', 10, 4, '粗刻符文每次需要 3 份，也可用于补给委托。');
  trade('candle', '黄铜烛台', 'common', 10, 3, '能为旅店的夜晚增添一点光亮。');
  trade('wooden_bucket', '箍木水桶', 'common', 5, 3, '村庄中常见的结实水桶。');
  trade('mug', '旧木杯', 'common', 10, 2, '杯沿已被岁月磨得光滑。');
  trade('cutlery', '旧餐刀', 'common', 10, 2, '刀口已钝，但仍有回收价值。');
  trade('adventurer_bag', '旅行背囊', 'common', 5, 4, '布面缝补过多次，背带依然牢固。');

  trade('coin_relic', '古币小堆', 'fine', 10, 12, '不再流通的古老铸币，收藏家愿意高价收购。');
  trade('gold_key', '镀金秘钥', 'fine', 10, 15, '开启野外珍藏箱时消耗一把。');
  trade('chalice', '白银圣杯', 'fine', 5, 18, '精心抛光的仪式器皿。');
  trade('spellbook', '铜扣秘典', 'fine', 5, 14, '封面的铜扣锁着无人能读懂的符文。');
  trade('small_bottles', '炼金瓶组', 'fine', 10, 8, '成套的小药瓶，玻璃完好无损。');
  trade('chain', '锻造铁链', 'fine', 5, 10, '来自野外掉落或宝箱，粗刻符文每次需要 2 份。');
  trade('torch', '卫队火把', 'fine', 10, 8, '金属灯篮能在风雨中保住火苗。');
  trade('metal_bucket', '铸铁水桶', 'fine', 5, 7, '厚重耐用，金属表面有新鲜敲打痕。');
  trade('iron_pot', '炼金铁釜', 'fine', 5, 7, '釜底残留着奇怪的药草气味。');
  trade('bronze_vase', '铜纹花瓶', 'fine', 5, 11, '深色釉面下隐约可见铜质纹路。');

  trade('sealed_scroll', '封印卷轴', 'rare', 5, 22, '蜡封仍然完整，没人知道里面记载了什么。');
  trade('royal_vase', '王庭彩釉瓶', 'rare', 5, 28, '保存完好的王庭陈设，十分罕见。');
  const dragon = { quality: 'legendary', tier: 8, sellPrice: 185, description: '南三桥远古巨龙专属战利品。' } as const;
  add('dragon_blade', '烬冠誓刃', { ...dragon, slot: 'mainHand', weapon: { kind: 'blade', damage: MELEE_BONUS.blade[7], interval: 700 } });
  add('dragon_axe', '断翼龙斧', { ...dragon, slot: 'mainHand', weapon: { kind: 'axe', damage: MELEE_BONUS.axe[7], interval: 900, brokenMonsterBonus: .1 } });
  add('dragon_hammer', '封印雷锤', { ...dragon, slot: 'mainHand', weapon: { kind: 'hammer', damage: MELEE_BONUS.hammer[7], interval: 1100 } });
  add('dragon_pistol', '龙息手铳', { ...dragon, slot: 'mainHand', weapon: { kind: 'pistol', damage: 47, interval: 750,
    range: PISTOL_RANGE, magazineSize: PISTOL_MAGAZINE_SIZE, reloadMs: 1500 } });
  add('dragon_shield', '南境守护之盾', { ...dragon, slot: 'offHand', armor: 40 });
  add('dragon_plate', '余烬龙鳞胸铠', { ...dragon, slot: 'chest', material: 'plate', armor: 68 });
  add('dragon_bow', '龙魂之弓', { ...dragon, slot: 'mainHand', classOnly: 'archer', weapon: { kind: 'bow', damage: 47, range: 12, interval: 900 } });
  add('dragon_mace', '龙誓圣锤', { ...dragon, slot: 'mainHand', classOnly: 'knight', weapon: { kind: 'hammer', damage: 47, interval: 900 } });
  add('dragon_staff', '龙星法杖', { ...dragon, slot: 'mainHand', classOnly: 'mage', weapon: { kind: 'staff', damage: 39, interval: 1050, range: STAFF_RANGE },
    staffWeapon: { ...table.mage_staff_7.staffWeapon!, spellPower: .13 } });
  add('dragon_mail', '余烬龙环锁甲', { ...dragon, slot: 'chest', material: 'mail', armor: 60 });
  add('dragon_cloth', '余烬龙纹法衣', { ...dragon, slot: 'chest', material: 'cloth', armor: 48, regen: 5 });
  add('dragon_leather', '余烬龙影皮甲', { ...dragon, slot: 'chest', material: 'leather', armor: 55, regen: 2 });
  for (const d of Object.values(table)) {
    if (!d.slot) continue;
    if (d.set !== 'scavenger' && !d.classOnly) {
      const classOnly = d.material ? ARMOR_CLASS[d.material] : d.slot === 'offHand' || d.id === 'sword' ? 'knight'
        : d.weapon?.kind === 'pistol' ? 'archer' : d.weapon?.kind === 'staff' ? 'mage' : 'adventurer';
      table[d.id] = { ...d, classOnly };
    }
    table[d.id] = { ...table[d.id], attributes: gearAttributes(table[d.id]) };
  }
  return table;
}

export const ITEMS: Readonly<Record<ItemId, ItemDef>> = defineItems();
export function isGem(id: unknown): id is GemId {
  return typeof id === 'string' && /^gem_(red|green|blue)_[123]$/.test(id);
}
export function weaponGem(item: ItemId | undefined, gem: unknown): GemId | undefined {
  if (!item || !ITEMS[item]?.weapon || !isGem(gem)) return;
  if (gem.startsWith('gem_blue') && ITEMS[item].classOnly !== 'mage') return;
  return gem;
}
export const ITEM_IDS = Object.keys(ITEMS) as ItemId[];
/** 装备不再进随机杂物池，改由 equipmentDrop 按怪物等级分档掉落。 */
export const FIELD_LOOT = ITEM_IDS.filter(
  (id) => !ITEMS[id].mining && !ITEMS[id].forestry && !ITEMS[id].runeDrop && id !== 'gold' && id !== 'sword' && id !== 'potion' && id !== 'battle_sigil' &&
    !id.startsWith('pistol_') && !ITEMS[id].craftLevel && !ITEMS[id].slot &&
    !['rations', 'refined_iron', 'mana_potion'].includes(id) && ITEMS[id].quality === 'common',
);
export const TREASURE_LOOT = ITEM_IDS.filter((id) => !ITEMS[id].mining && !ITEMS[id].forestry && !ITEMS[id].runeDrop && id !== 'battle_sigil' &&
  !ITEMS[id].craftLevel && !ITEMS[id].slot && !['mana_potion', 'greater_mana_potion', 'concentrated_potion', 'treasure_scroll', 'fire_resist_potion',
    'guard_bone', 'rift_crystal', 'dragon_ember', 'military_steel'].includes(id) && (ITEMS[id].quality === 'fine' || ITEMS[id].quality === 'rare'));

/**
 * 各档装备的掉落池。1、2 阶是商店同款与精制防具，3 阶以上只有武器、盾牌和 25/30 级防具；
 * 青铜剑和工坊手枪仍然只在商店出售。
 */
export type EquipmentDropTier = (typeof EQUIPMENT_DROP_TIERS)[number]['tier'];
const meleeOf = (tier: number) => (['blade', 'axe', 'hammer', 'knight_blade', 'knight_hammer', 'bow'] as const).map((kind) => `${kind}_${tier}` as ItemId);
const armorOf = (tier: 1 | 2) => ITEM_IDS.filter((id) => ITEMS[id].material && !ITEMS[id].set && !ITEMS[id].series && ITEMS[id].tier === tier);
export const EQUIPMENT_DROP_POOLS: Readonly<Record<EquipmentDropTier, readonly ItemId[]>> = {
  1: [...meleeOf(1), 'shield_1', 'mage_staff_1', ...armorOf(1)],
  2: [...meleeOf(2), 'pistol_2', 'mage_pistol_2', 'mage_staff_2', 'shield_2', ...armorOf(2)],
  3: [...meleeOf(3), 'pistol_3', 'mage_pistol_3', 'mage_staff_3', 'shield_3', 'dawn_blade', 'dawn_staff', 'dawn_bow'],
  4: [...meleeOf(4), 'pistol_4', 'mage_pistol_4', 'mage_staff_4', 'shield_15'],
  5: [...meleeOf(5), 'pistol_5', 'mage_pistol_5', 'mage_staff_5', 'shield_20'],
  6: [...meleeOf(6), 'pistol_6', 'mage_pistol_6', 'mage_staff_6', 'shield_4', 'cloth_hands_3', 'leather_feet_3', 'plate_head_3'],
  7: [...meleeOf(7), 'pistol_7', 'mage_pistol_7', 'mage_staff_7', 'shield_5', 'cloth_chest_4', 'leather_chest_4', 'plate_chest_4', 'mail_chest_4'],
};

// 每次只在所属职业的普通装备中抽一次，避免绕过职业散件的独立掉率。
function equipmentDropPool(tier: EquipmentDropTier, classId: CharacterClass): readonly ItemId[] {
  return EQUIPMENT_DROP_POOLS[tier].filter(id => !ITEMS[id].set && canEquipClass(classId, id));
}

/** 怪物等级对应的散件阶位，超出散件掉落区间时无匹配。 */
export function seriesForLevel(level: number, classId: CharacterClass = 'adventurer'): ArmorSeriesId | null {
  // 保留最低档兜底行为，各阶上限从散件表读取。
  return CLASS_SERIES[classId].find(id => level <= ARMOR_SERIES[id].levelRange[1]) ?? null;
}

/**
 * 怪物等级决定它能掉哪些档位；roll 依次扣掉各档概率，命中后从该档池里等概率取一件。
 * 职业散件用独立的 setRandom 单独判定，概率来自该档的 dropChance；没有命中时，
 * 通用装备的随机序列保持原样。散件和普通池均只抽取所属职业可用的装备。
 */
export function equipmentDrop(level: number, random: () => number, setRandom: () => number = () => 1,
  classId: CharacterClass = 'adventurer'): ItemId | null {
  const setId = seriesForLevel(level, classId);
  if (setId) {
    if (setRandom() < ARMOR_SERIES[setId].dropChance) {
      const slot = SET_PIECE_SLOTS[Math.floor(setRandom() * SET_PIECE_SLOTS.length)]!;
      return ARMOR_SERIES[setId].items[slot];
    }
  }
  let roll = random();
  for (const band of EQUIPMENT_DROP_TIERS) {
    if (level < band.minLevel || level > band.maxLevel) continue;
    if (roll < band.chance) {
      const pool = equipmentDropPool(band.tier, classId);
      return pool[Math.floor(random() * pool.length)]!;
    }
    roll -= band.chance;
  }
  return null;
}
export function isItemId(value: unknown): value is ItemId {
  return typeof value === 'string' && Object.hasOwn(ITEMS, value);
}
export function isEquipSlot(value: unknown): value is EquipSlot {
  return EQUIP_SLOTS.some((slot) => slot === value);
}
export type Inventory = Partial<Record<ItemId, number>>;
export type Equipment = Partial<Record<EquipSlot, ItemId>>;
/** 装备位词条与装备位平行保存：Equipment 仍是物品 ID 映射，词条单独一份。 */
export type AffixMap = Partial<Record<EquipSlot, readonly Affix[]>>;
/** 已穿戴装备的强化等级，和 Equipment/AffixMap 分槽平行保存。 */
export type EnhanceMap = Partial<Record<EquipSlot, number>>;

export function sanitizeEnhance(value: unknown): number {
  if (typeof value !== 'number' || !Number.isFinite(value)) return 0;
  const level = Math.trunc(value);
  return level <= 0 ? 0 : Math.min(ENHANCE_MAX, level);
}

/** 品质决定词条档位上限：普通 1 档、精良 2 档、稀有与传奇 3 档。 */
export function affixMaxTier(item: ItemId): 1 | 2 | 3 {
  const quality = ITEMS[item].quality;
  return quality === 'common' ? 1 : quality === 'fine' ? 2 : 3;
}
/** 读存档或协议里的词条；非装备、非法值与超量一律丢弃。 */
export function readAffixes(value: unknown, item: ItemId): Affix[] {
  return ITEMS[item].slot ? readAffixList(value, affixMaxTier(item), ITEMS[item].maxAffixes) : [];
}
/** 读整份装备位词条：只保留当前穿着的装备位，其余一律丢弃。 */
export function readAffixMap(value: unknown, gear: Equipment): AffixMap {
  const map: AffixMap = {};
  if (!value || typeof value !== 'object') return map;
  for (const slot of EQUIP_SLOTS) {
    const item = gear[slot];
    if (!item) continue;
    const affixes = readAffixes((value as Record<string, unknown>)[slot], item);
    if (affixes.length) map[slot] = affixes;
  }
  return map;
}

/** 试穿和正式换装共用副手互斥规则；背包容量由 prepareEquipFromBag 校验。 */
export function equipmentWithItem(gear: Equipment, item: ItemId): Equipment {
  const result = { ...gear };
  const slot = ITEMS[item].slot;
  if (!slot) return result;
  const twoHanded = isTwoHanded(ITEMS[item]);
  if (twoHanded) delete result.offHand;
  if (slot === 'offHand' && result.mainHand && isTwoHanded(ITEMS[result.mainHand]!)) delete result.mainHand;
  result[slot] = item;
  return result;
}
/** 战士近战装备占用双手，骑士的单手剑和锤可以与盾牌组合。 */
export function isTwoHandedMelee(def: ItemDef): boolean {
  return !!def.weapon && def.classOnly === 'adventurer';
}
export function isTwoHanded(def: ItemDef): boolean {
  return def.weapon?.kind === 'bow' || def.weapon?.kind === 'pistol' || def.weapon?.kind === 'staff' || isTwoHandedMelee(def);
}

/** 词条跟随装备位搬运：换上的格子词条进装备位，被互斥替下的装备位词条清掉。 */
export function equipmentAffixesWithItem(gear: Equipment, affixes: AffixMap, item: ItemId,
  itemAffixes: readonly Affix[] = []): AffixMap {
  const result: AffixMap = { ...affixes };
  const slot = ITEMS[item].slot;
  if (!slot) return result;
  const next = equipmentWithItem(gear, item);
  for (const key of EQUIP_SLOTS) if (!next[key]) delete result[key];
  if (itemAffixes.length) result[slot] = [...itemAffixes];
  else delete result[slot];
  return result;
}

export function isPistol(gear: Equipment): boolean {
  return !!gear.mainHand && ITEMS[gear.mainHand].weapon?.kind === 'pistol';
}
export function isStaff(gear: Equipment): boolean {
  return !!gear.mainHand && ITEMS[gear.mainHand].weapon?.kind === 'staff';
}
export function staffSpec(gear: Equipment): StaffWeaponSpec | null {
  const item = gear.mainHand;
  return item ? ITEMS[item].staffWeapon ?? null : null;
}

export function isBow(gear: Equipment): boolean {
  return !!gear.mainHand && ITEMS[gear.mainHand].weapon?.kind === 'bow';
}
export function isRangerWeapon(gear: Equipment): boolean {
  return isBow(gear) || isPistol(gear);
}

/** 客户端提前停步，鹰眼同时扩展服务端和客户端的射程。 */
export function attackProfile(gear: Equipment, level = 1) {
  const eagleEye = level >= 20 ? 1 : 0;
  if (isBow(gear)) {
    const range = 12 + eagleEye;
    return { range, stopRange: range - .5, holdRange: range - .2 };
  }
  if (isStaff(gear)) return { range: STAFF_RANGE, stopRange: CLIENT_STAFF_RANGE, holdRange: CLIENT_STAFF_HOLD_RANGE };
  return isPistol(gear)
    ? { range: PISTOL_RANGE + eagleEye, stopRange: CLIENT_PISTOL_RANGE + eagleEye, holdRange: CLIENT_PISTOL_HOLD_RANGE + eagleEye }
    : { range: ATTACK_RANGE, stopRange: CLIENT_ATTACK_RANGE, holdRange: CLIENT_HOLD_RANGE };
}
export function sanitizeInventory(value: unknown): Inventory {
  const out: Inventory = {};
  if (!value || typeof value !== 'object') return out;
  for (const id of ITEM_IDS) {
    const n = (value as Inventory)[id];
    if (typeof n === 'number' && Number.isFinite(n) && n >= 1)
      out[id] = Math.min(ITEMS[id].maxCount, Math.floor(n));
  }
  return out;
}
export function sameInventory(a: Inventory, b: Inventory): boolean {
  return ITEM_IDS.every((id) => (a[id] ?? 0) === (b[id] ?? 0));
}
export function sanitizeWeapon(value: unknown): ItemId | null {
  return isItemId(value) && ITEMS[value].weapon ? value : null;
}
export function readEquipment(value: unknown, oldWeapon?: unknown): Equipment {
  const gear: Equipment = {};
  if (!value || typeof value !== 'object') {
    const weapon = sanitizeWeapon(oldWeapon);
    return weapon ? { mainHand: weapon } : {};
  }
  for (const slot of EQUIP_SLOTS) {
    const item = (value as Equipment)[slot];
    if (isItemId(item) && ITEMS[item].slot === slot) gear[slot] = item;
  }
  return gear;
}
/** 强化按段累加。法伤是加法加成，武器仅放大装备提供的攻击。 */
export function enhanceBonuses(value: number) {
  const level = sanitizeEnhance(value);
  const early = Math.min(level, ENHANCE_EARLY_MAX), late = level - early;
  return {
    damage: (2 * early + 4 * late) / 100,
    armor: (early + 3 * late) / 100,
    spellPower: (early + 3 * late) / 200,
  };
}

export function attackDamage(weapon: ItemId | null, enhance = 0, classId: CharacterClass = 'adventurer'): number {
  const base = weapon ? (ITEMS[weapon].weapon?.damage ?? 0) : 0;
  const weaponDamage = Math.round(base * (1 + enhanceBonuses(enhance).damage));
  return Math.round((PLAYER_ATTACK_DAMAGE + weaponDamage) * CLASS_INFO[classId].attack);
}
export function combatStats(gear: Equipment, affixes: AffixMap = {}, enhance: EnhanceMap = {}, classId: CharacterClass = 'adventurer', level = 1) {
  const weapon = gear.mainHand ?? null;
  let armor = 0;
  let campHealBonus = 0;
  let critRate = BASE_CRIT_RATE;
  let critDamage = BASE_CRIT_DAMAGE;
  let lifesteal = 0;
  let thorns = 0;
  const effects = setEffects(gear);
  const setStats = setStatBonuses(gear, effects);
  const mage = { ...setStats.mage };
  for (const slot of EQUIP_SLOTS) {
    const id = gear[slot];
    if (!id) continue;
    const bonus = enhanceBonuses(enhance[slot] ?? 0);
    armor += (ITEMS[id].armor ?? 0) * (1 + bonus.armor);
    campHealBonus += ITEMS[id].regen ?? 0;
    const staffWeapon = ITEMS[id].staffWeapon;
    if (staffWeapon) {
      mage.spellPower += staffWeapon.spellPower + bonus.spellPower;
      mage.manaRegen += staffWeapon.manaRegen;
    }
    for (const affix of affixes[slot] ?? []) {
      const value = affixValue(affix);
      if (affix.kind === 'critRate') critRate += value;
      else if (affix.kind === 'critDamage') critDamage += value;
      else if (affix.kind === 'lifesteal') lifesteal += value;
      // 仇恨符文只影响怪物目标，不进战斗属性。
      else if (affix.kind === 'thorns') thorns += value;
    }
  }
  if (hasSetEffect(effects, 'shadow', 4)) critDamage += .1;
  if (classId === 'archer' && level >= 20) critRate += .05;
  if (classId === 'mage' && level >= 25) mage.spellCritRate += .05;
  armor = Math.round(armor * setStats.armorMultiplier * CLASS_INFO[classId].armor);
  campHealBonus += setStats.regen;
  critRate += setStats.critRate;
  lifesteal += setStats.lifesteal;
  thorns *= setStats.thornsMultiplier;
  mage.spellPower = Math.min(SET_SPELL_POWER_CAP, mage.spellPower);
  return {
    damage: attackDamage(weapon, weapon ? enhance.mainHand ?? 0 : 0, classId),
    interval: ((weapon && ITEMS[weapon].weapon?.interval) || PLAYER_ATTACK_INTERVAL_MS) * (hasSetEffect(effects, 'dragonfang', 5) && isRangerWeapon(gear) ? .9 : 1),
    armor,
    campHealBonus,
    critRate: Math.min(AFFIX_CAPS.critRate, critRate),
    critDamage: Math.min(AFFIX_CAPS.critDamage, critDamage),
    lifesteal: Math.min(AFFIX_CAPS.lifesteal, lifesteal),
    thorns: Math.min(AFFIX_CAPS.thorns, thorns),
    mage,
  };
}
export function armoredDamage(raw: number, armor: number): number {
  return Math.max(1, Math.round((raw * 100) / (100 + armor)));
}
export function carriedItems(items: Inventory, gear: Equipment): Inventory {
  const total = { ...items };
  for (const id of Object.values(gear)) total[id] = (total[id] ?? 0) + 1;
  return total;
}

/** 拾取与交易不限制职业；所有穿戴和试穿入口共用此判定。 */
export function canEquipClass(classId: CharacterClass, item: ItemId): boolean {
  const def = ITEMS[item];
  if (!def.slot) return false;
  if (def.classOnly) return def.classOnly === classId;
  return def.set === 'scavenger';
}

/** 未授衔时不能穿任何一件套装。列兵的编号为零，不能当作缺省值。 */
export function meetsRank(item: ItemId, rank?: number): boolean {
  const set = ITEMS[item].set;
  return !set || (rank !== undefined && Number.isSafeInteger(rank) && rank < MILITARY_RANKS.length &&
    rank >= EQUIPMENT_SETS[set].requiredRank);
}

export function canEquip(classId: CharacterClass, level: number, item: ItemId, rank?: number): boolean {
  const requiredLevel = ITEMS[item].requiredLevel;
  return canEquipClass(classId, item) && meetsRank(item, rank) &&
    (requiredLevel === undefined || level >= requiredLevel);
}

/** 职业散件维持原来的前四档重复件过滤。 */
export function duplicateSeriesChance(item: ItemId): number {
  const series = ITEMS[item].series;
  const tier = series ? ARMOR_SERIES[series].tier : 0;
  return tier >= 1 && tier <= 4 ? .2 : 1;
}

// ---- 法师武器掉落 ----
/** 以怪物等级决定阶位：1–4 Ⅰ、5–9 Ⅱ……30 以上 Ⅶ。 */
export function mageWeaponTierForLevel(level: number): number {
  return Math.max(1, Math.min(7, Math.floor(Math.max(1, level) / 5) + 1 || 1));
}
export const MAGE_WEAPON_DROP_CHANCES = [.01, .008, .006, .004, .0025, .0015, .0008] as const;
export const ELITE_MAGE_WEAPON_DROP_MULTIPLIER = 5;
export const ANCIENT_DRAGON_MAGE_WEAPON_CHANCE = .02;

/**
 * 一次法师额外掉落判定，命中时只出对应阶级的法杖。
 * 只由“击杀贡献里有在线法师”路径调用，和普通掉落随机序列彼此独立。
 */
export function rollMageWeaponDrop(level: number, random: () => number = Math.random,
  elite = false, dragon = false): ItemId | null {
  if (dragon) {
    return random() < ANCIENT_DRAGON_MAGE_WEAPON_CHANCE ? 'mage_staff_7' : null;
  }
  const tier = mageWeaponTierForLevel(level);
  const chance = MAGE_WEAPON_DROP_CHANCES[tier - 1]! * (elite ? ELITE_MAGE_WEAPON_DROP_MULTIPLIER : 1);
  if (random() >= chance) return null;
  return `mage_staff_${tier}` as ItemId;
}
