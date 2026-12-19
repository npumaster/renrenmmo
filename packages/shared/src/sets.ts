import { MILITARY_STYLES } from './militaryStyles';
import { CHARACTER_CLASSES } from './classes';
import type { CharacterClass } from './classes';
import { PICKUP_RADIUS } from './constants';
import type { ArmorSlot, Equipment, ItemId } from './items';

/** 套装只覆盖五个防具位；武器和副手不参与计数。 */
export const SET_PIECE_SLOTS = ['head', 'chest', 'hands', 'legs', 'feet'] as const satisfies readonly ArmorSlot[];
export type SetPieceSlot = (typeof SET_PIECE_SLOTS)[number];

export const WARRIOR_SERIES_IDS = ['pioneer', 'garrison', 'windstalker', 'breaker', 'oathkeeper', 'dragonspawn'] as const;
/** 法师与战士的六档散件同阶同掉率，但走独立的职业掉落池。 */
export const MAGE_SERIES_IDS = ['firststar', 'frostwhisper', 'firefly', 'riftweaver', 'moonveil', 'sundrake'] as const;
export const KNIGHT_SERIES_IDS = ['squire', 'silverguard', 'bulwark', 'templar', 'dawn', 'dragonvow'] as const;
export const ARCHER_SERIES_IDS = ['woodland', 'scout', 'gale', 'shadow', 'falcon', 'dragonfang'] as const;
export const CLASS_SERIES = { adventurer: WARRIOR_SERIES_IDS, mage: MAGE_SERIES_IDS,
  knight: KNIGHT_SERIES_IDS, archer: ARCHER_SERIES_IDS } as const;
export const ARMOR_SERIES_IDS = [...WARRIOR_SERIES_IDS, ...MAGE_SERIES_IDS, ...KNIGHT_SERIES_IDS, ...ARCHER_SERIES_IDS] as const;
export type ArmorSeriesId = typeof ARMOR_SERIES_IDS[number];

/** 军装只按军衔分档。列兵护甲介于一、二阶散件之间，下士对齐三阶散件。
 * 每件的累计费用，跨档升阶只收差额。数组按战士、骑士、法师、游侠排列。 */
export const MILITARY_GRADES = [
  { tier: 1, rank: 0, steel: 1, merit: 0, gold: 50, armor: [72, 84, 54, 60], names: ['列兵突击', '列兵守卫', '列兵秘法', '列兵斥候'] },
  { tier: 2, rank: 2, steel: 2, merit: 2, gold: 100, armor: [96, 108, 72, 84], names: ['士官猛攻', '士官铁壁', '士官星辉', '士官猎风'] },
  { tier: 3, rank: 5, steel: 4, merit: 5, gold: 180, armor: [120, 144, 96, 108], names: ['尉官破军', '尉官圣盾', '尉官奥术', '尉官追猎'] },
  { tier: 4, rank: 8, steel: 6, merit: 10, gold: 280, armor: [144, 168, 120, 132], names: ['校官征服', '校官守誓', '校官裂界', '校官苍鹰'] },
  { tier: 5, rank: 11, steel: 8, merit: 20, gold: 420, armor: [147, 171, 122, 135], names: ['将军战神', '将军圣堂', '将军星辰', '将军神射'] },
  { tier: 6, rank: 14, steel: 10, merit: 30, gold: 600, armor: [150, 175, 125, 137], names: ['元帅龙魂', '元帅龙誓', '元帅曜龙', '元帅龙牙'] },
  { tier: 7, rank: 15, steel: 12, merit: 40, gold: 800, armor: [153, 178, 127, 140], names: ['大元帅·战神', '大元帅·圣裁', '大元帅·天启', '大元帅·逐日'] },
] as const;
export type MilitaryTier = typeof MILITARY_GRADES[number]['tier'];
export type MilitarySetId = `mil_${CharacterClass}_${MilitaryTier}`;
export type SetId = MilitarySetId | 'scavenger';
function classSets() {
  const sets = {} as Record<CharacterClass, readonly MilitarySetId[]>;
  for (const role of CHARACTER_CLASSES) sets[role] = MILITARY_GRADES.map(g => `mil_${role}_${g.tier}` as const);
  return sets;
}
export const CLASS_SETS = classSets();
export const MILITARY_SET_IDS = CHARACTER_CLASSES.flatMap(role => CLASS_SETS[role]);
export const SET_IDS: readonly SetId[] = [...MILITARY_SET_IDS, 'scavenger'];

export type SetPieceCount = 2 | 3 | 4 | 5;
export const SCAVENGER_ITEMS = [
  'scavenger_head', 'scavenger_chest', 'scavenger_hands', 'scavenger_legs', 'scavenger_feet',
] as const satisfies readonly ItemId[];
export const SCAVENGER_PICKUP_BONUS = 2;
export const SCAVENGER_PICKUPS_PER_REWARD = 6;
export const SCAVENGER_REWARD_SIGILS = 1;
export const SCAVENGER_REWARD_GOLD = 5;

/** 套装说明、触发提示与持续状态共用名称，保留协议中的旧效果编号。 */
export const SET_FX_LABELS = {
  ambush: '伏击',
  block: '格挡',
  windExtra: '疾风追击',
  windHaste: '翻滚加速',
  breakerSpread: '碎甲连锁',
  oathShield: '誓约护盾',
  lastStand: '不屈誓约',
  dragonBlood: '龙血觉醒',
  firstStar: '初焰',
  frostRing: '霜环',
  spellEcho: '流萤回响',
  riftEcho: '裂界回响',
  moonRevive: '月幕回生',
  sundrake: '曜龙觉醒',
} as const;
export type SetFxKind = keyof typeof SET_FX_LABELS;

export interface SetEffectDef {
  readonly pieces: SetPieceCount;
  readonly name: string;
  readonly text: string;
}

export interface SetGlowDef {
  /** 基础自发光强度；Ⅰ 阶不发光。 */
  readonly intensity: number;
  /** 发光层数：基础层之外，5 件套再额外加一层。 */
  readonly layers: number;
  readonly color: number;
  readonly particles: number;
  /** 0 无地面环，1 单环，2 双环。 */
  readonly rings: 0 | 1 | 2;
}

interface ArmorSeries {
  readonly id: ArmorSeriesId;
  readonly name: string;
  readonly tier: 1 | 2 | 3 | 4 | 5 | 6;
  readonly levelRange: readonly [number, number];
  readonly dropChance: number;
  readonly color: number;
  readonly quality: 'common' | 'fine' | 'rare';
  readonly items: Readonly<Record<SetPieceSlot, ItemId>>;
}

export interface EquipmentSetDef {
  readonly id: SetId;
  readonly name: string;
  readonly tier: 0 | MilitaryTier;
  readonly requiredRank: number;
  readonly requiredLevel?: number;
  readonly classOnly?: CharacterClass;
  readonly armorTotal?: number;
  readonly effectKey?: ArmorSeriesId;
  readonly quality: 'common' | 'fine' | 'rare' | 'legendary';
  readonly description: string;
  readonly color: number;
  readonly glow: SetGlowDef;
  readonly items: Readonly<Record<SetPieceSlot, ItemId>>;
  readonly effects: readonly SetEffectDef[];
}

const slots = (set: SetId | ArmorSeriesId): Record<SetPieceSlot, ItemId> => ({
  head: `${set}_head` as ItemId,
  chest: `${set}_chest` as ItemId,
  hands: `${set}_hands` as ItemId,
  legs: `${set}_legs` as ItemId,
  feet: `${set}_feet` as ItemId,
});

// 旧职业外观只决定散件的造型、等级和掉落，不再参与套装计数。
const seriesLooks: Record<ArmorSeriesId, [string, number]> = {
  pioneer: ['拓荒者', 0xd8c7a4],
  garrison: ['守备军', 0x9aa7b3],
  windstalker: ['猎风者', 0x79bfa7],
  breaker: ['破军者', 0xd07a45],
  oathkeeper: ['守誓者', 0xd8b25f],
  dragonspawn: ['龙裔', 0xa83b36],
  firststar: ['初星', 0xd9d2b8],
  frostwhisper: ['霜语', 0x75c7e8],
  firefly: ['流萤', 0x6fd6c4],
  riftweaver: ['裂界', 0x9b78d6],
  moonveil: ['月幕', 0x9fb8e8],
  sundrake: ['曜龙', 0xd25b3f],
  squire: ['见习骑士', 0xa8b5bc],
  silverguard: ['白银卫士', 0xb1d7ff],
  bulwark: ['铁壁骑士', 0x63a0f0],
  templar: ['圣堂守卫', 0xffdb8a],
  dawn: ['黎明圣盾', 0xffcd57],
  dragonvow: ['龙誓骑士', 0xf9a53e],
  woodland: ['林地猎人', 0x91c577],
  scout: ['荒野斥候', 0xe5b370],
  gale: ['游侠之风', 0x50d5ad],
  shadow: ['暗影猎手', 0xb2a2fb],
  falcon: ['苍鹰守望', 0x8bcfea],
  dragonfang: ['龙牙游侠', 0xff7846],
};
function armorSeries() {
  const result = {} as Record<ArmorSeriesId, ArmorSeries>;
  for (const role of CHARACTER_CLASSES) CLASS_SERIES[role].forEach((id, i) => {
    const [name, color] = seriesLooks[id];
    result[id] = { id, name, color, tier: (i + 1) as ArmorSeries['tier'], items: slots(id),
      quality: i === 0 ? 'common' : i < 3 ? 'fine' : 'rare',
      levelRange: [Math.max(1, i * 5), i === 5 ? 30 : i * 5 + 4],
      dropChance: [.4, .3, .16, .06, .02, .015][i]! };
  });
  return result;
}
export const ARMOR_SERIES = armorSeries();

const effectsByKey: Partial<Record<ArmorSeriesId, readonly SetEffectDef[]>> = {
  breaker: [
    { pieces: 2, name: '乘隙', text: '对破甲目标造成的伤害 +8%。' },
    { pieces: 4, name: '裂甲', text: '破甲打击的破甲持续时间 +2 秒。' },
    { pieces: 5, name: SET_FX_LABELS.breakerSpread, text: '对破甲目标造成伤害时，25% 概率让 4 米内另一个敌人破甲 3 秒，6 秒冷却；切磋中不扩散。' },
  ],
  oathkeeper: [
    { pieces: 2, name: '守桥誓约', text: '受到首领和精锐的伤害 -8%。' },
    { pieces: 4, name: SET_FX_LABELS.oathShield, text: '每 12 秒获得可吸收 6% 最大生命的护盾，持续 10 秒，不叠加。' },
    { pieces: 5, name: SET_FX_LABELS.lastStand, text: '受到致命伤害时免疫本次伤害，生命恢复到 15%，并获得 2 秒 30% 减伤；90 秒冷却。只对 PvE 生效，切磋和 PvP 不触发。' },
  ],
  dragonspawn: [
    { pieces: 2, name: '龙血', text: '吸血 +3%。' },
    { pieces: 4, name: '逆鳞', text: '反甲伤害 +50%，反甲造成的破甲 +1 秒。' },
    { pieces: 5, name: SET_FX_LABELS.dragonBlood, text: '生命低于 35% 时进入 6 秒龙血：吸血 +8%、反甲 +100%、攻击间隔 -10%；60 秒冷却。PvP 效果减半，切磋不触发。' },
  ],
  riftweaver: [
    { pieces: 2, name: '裂界', text: '奥术爆破伤害 +10%。' },
    { pieces: 4, name: '扩界', text: '奥术爆破半径 +0.5 米，目标上限 +1。' },
    { pieces: 5, name: SET_FX_LABELS.riftEcho, text: '奥术爆破命中至少 2 个敌人时，按各目标实际扣血的 25% 追加一次伤害，PvP 为 20%。护盾全额吸收时该目标不受回响伤害。回响不暴击，不触发吸血、反甲和词条。' },
  ],
  moonveil: [
    { pieces: 2, name: '月幕', text: '护甲 +12%。' },
    { pieces: 4, name: '月之护盾', text: '奥术护盾的吸收量 +8% 最大生命，持续时间 +1 秒。' },
    { pieces: 5, name: SET_FX_LABELS.moonRevive, text: '受到致命伤害时，若法力 ≥30，消耗 30 法力，免疫本次伤害并恢复到 20% 最大生命；90 秒冷却。只对 PvE 生效，切磋和 PvP 不触发。' },
  ],
  sundrake: [
    { pieces: 2, name: '曜龙鳞光', text: '法术伤害 +6%。' },
    { pieces: 4, name: '低焰', text: '生命低于 50% 时，法术伤害 +8%。' },
    { pieces: 5, name: SET_FX_LABELS.sundrake, text: '受到伤害后仍存活且生命低于 35% 时，进入 6 秒曜龙：法术伤害 +20%、法力消耗 -50%、法术暴击率 +10%；60 秒冷却。PvP 效果减半，切磋不触发。' },
  ],
  templar: [
    { pieces: 2, name: '初显', text: '护甲 +12%。' },
    { pieces: 4, name: '共鸣', text: '伤害仇恨 +15%。' },
    { pieces: 5, name: '觉醒', text: '圣光冲击伤害 +20%。' },
  ],
  dawn: [
    { pieces: 2, name: '初显', text: '护甲 +15%。' },
    { pieces: 4, name: '共鸣', text: '营火休息时生命回复 +4/秒。' },
    { pieces: 5, name: '觉醒', text: '守护誓言和神圣壁垒吸收量 +20%。' },
  ],
  dragonvow: [
    { pieces: 2, name: '初显', text: '首领减伤 8%。' },
    { pieces: 4, name: '共鸣', text: '护甲 +16%。' },
    { pieces: 5, name: '觉醒', text: '盾击伤害 +25%。' },
  ],
  shadow: [
    { pieces: 2, name: '初显', text: '暴击率 +5%。' },
    { pieces: 4, name: '共鸣', text: '暴击伤害 +10%。' },
    { pieces: 5, name: '觉醒', text: '疾风连射伤害 +15%。' },
  ],
  falcon: [
    { pieces: 2, name: '初显', text: '护甲 +10%。' },
    { pieces: 4, name: '共鸣', text: '标记时长 +2 秒。' },
    { pieces: 5, name: '觉醒', text: '猎人印记增伤额外提高 5 个百分点。' },
  ],
  dragonfang: [
    { pieces: 2, name: '初显', text: '吸血 +3%。' },
    { pieces: 4, name: '共鸣', text: '普攻额外恢复 2 专注。' },
    { pieces: 5, name: '觉醒', text: '弓、手枪和魔铳的普通攻击间隔缩短 10%。' },
  ],
};

function militarySets() {
  const sets = {} as Record<MilitarySetId, EquipmentSetDef>;
  CHARACTER_CLASSES.forEach((role, roleIndex) => MILITARY_GRADES.forEach((grade, i) => {
    const id = CLASS_SETS[role][i]!;
    const effectKey = CLASS_SERIES[role][grade.tier <= 2 ? 3 : grade.tier === 3 ? 4 : 5];
    const style = MILITARY_STYLES[i]!;
    sets[id] = { id, tier: grade.tier, name: grade.names[roleIndex]!, classOnly: role,
      requiredRank: grade.rank, armorTotal: grade.armor[roleIndex]!,
      quality: 'rare', items: slots(id), color: style.base, glow: style.glow,
      description: style.name + '军装 · 角色绑定', effectKey, effects: effectsByKey[effectKey]! };
  }));
  return sets;
}

export const EQUIPMENT_SETS: Readonly<Record<SetId, EquipmentSetDef>> = {
  ...militarySets(),
  scavenger: {
    id: 'scavenger', name: '拾荒者', tier: 0, requiredLevel: 25, requiredRank: 0, quality: 'fine',
    description: '收集战场遗留物资的布皮混搭防具。', color: 0x8c9b74,
    glow: { intensity: 0, layers: 0, color: 0x8c9b74, particles: 0, rings: 0 },
    items: slots('scavenger'),
    effects: [
      { pieces: 3, name: '捡漏', text: '拾取半径 +2 米（1.2 → 3.2 米）；仍需视线可达。' },
      { pieces: 5, name: '破烂换饷', text: '每拾取 6 次普通掉落，获得 1 枚战技徽记和 5 金币。' },
    ],
  },
};

const ITEM_TO_SET = new Map<ItemId, SetId>();
for (const id of SET_IDS) {
  for (const slot of SET_PIECE_SLOTS) ITEM_TO_SET.set(EQUIPMENT_SETS[id].items[slot], id);
}

export type SetCounts = Readonly<Record<SetId, number>>;

export function emptySetCounts(): Record<SetId, number> {
  const counts = {} as Record<SetId, number>;
  for (const id of SET_IDS) counts[id] = 0;
  return counts;
}

export function setForItem(item: ItemId | undefined): SetId | undefined {
  return item ? ITEM_TO_SET.get(item) : undefined;
}

/** 只统计五个防具位，混搭时每套分别计数。 */
export function setCounts(gear: Equipment): Record<SetId, number> {
  const counts = emptySetCounts();
  for (const slot of SET_PIECE_SLOTS) {
    const id = setForItem(gear[slot]);
    if (id) counts[id]++;
  }
  return counts;
}

export type MilitaryThreshold = 2 | 4 | 5;
export type SetEffects = Partial<Record<MilitaryThreshold, EquipmentSetDef>>;

/** 每个阈值单独选同职业第 N 高的军装。不能把五件效果倒推成同档二件、四件。 */
export function setEffects(gear: Equipment): SetEffects {
  const byClass = new Map<CharacterClass, EquipmentSetDef[]>();
  for (const slot of SET_PIECE_SLOTS) {
    const id = setForItem(gear[slot]);
    if (!id || id === 'scavenger') continue;
    const def = EQUIPMENT_SETS[id], role = def.classOnly!;
    let group = byClass.get(role);
    if (!group) byClass.set(role, group = []);
    group.push(def);
  }
  const result: SetEffects = {};
  for (const group of byClass.values()) {
    group.sort((a, b) => b.tier - a.tier);
    for (const n of [2, 4, 5] as const) {
      const candidate = group[n - 1];
      if (candidate && candidate.tier > (result[n]?.tier ?? 0)) result[n] = candidate;
    }
  }
  return result;
}

export function hasSetEffect(active: SetEffects, key: ArmorSeriesId, pieces: MilitaryThreshold): boolean {
  return active[pieces]?.effectKey === key;
}

export function activeSetBonuses(gear: Equipment): { set: SetId; pieces: SetPieceCount }[] {
  const sources = setEffects(gear), active: { set: SetId; pieces: SetPieceCount }[] = [];
  for (const pieces of [2, 4, 5] as const) {
    const source = sources[pieces];
    if (source) active.push({ set: source.id, pieces });
  }
  const count = setPieces(gear, 'scavenger');
  for (const pieces of [3, 5] as const) if (count >= pieces) active.push({ set: 'scavenger', pieces });
  return active;
}

/** 高阶可计入低阶的件数，但只点亮实际结算的那一档。 */
export function qualifyingPieces(gear: Equipment, id: SetId): number {
  const def = EQUIPMENT_SETS[id];
  return SET_PIECE_SLOTS.filter(slot => {
    const other = setForItem(gear[slot]);
    return other && EQUIPMENT_SETS[other].classOnly === def.classOnly && EQUIPMENT_SETS[other].tier >= def.tier;
  }).length;
}

export const setOf = setForItem;
export function setPieces(gear: Equipment, id: SetId): number {
  let count = 0;
  for (const slot of SET_PIECE_SLOTS) if (setForItem(gear[slot]) === id) count++;
  return count;
}
/** 高阶计入进度时注明折算件数，以免将低档 5/5 误读为穿齐五件同名装备。 */
export function setProgress(gear: Equipment, id: SetId) {
  const pieces = qualifyingPieces(gear, id), higher = pieces - setPieces(gear, id);
  const total = SET_PIECE_SLOTS.length;
  const progress = pieces + '/' + total + (higher ? '（含高阶 ' + higher + ' 件）' : '');
  return { pieces, total, progress } as const;
}

export function setInfoFor(item: ItemId, gear: Equipment) {
  const id = setForItem(item);
  if (!id) return null;
  const def = EQUIPMENT_SETS[id], active = activeSetBonuses(gear);
  return { id, name: def.name, ...setProgress(gear, id),
    bonuses: def.effects.map(effect => ({ pieces: effect.pieces, name: effect.name,
      description: effect.text, active: active.some(b => b.set === id && b.pieces === effect.pieces) })) };
}

export function pickupRadiusFor(gear: Equipment): number {
  return PICKUP_RADIUS + (setPieces(gear, 'scavenger') >= 3 ? SCAVENGER_PICKUP_BONUS : 0);
}

export function creditScavengerPickup(gear: Equipment, count: number): { count: number; reward: boolean } {
  if (setPieces(gear, 'scavenger') < 5) return { count, reward: false };
  const next = (count || 0) + 1;
  return next >= SCAVENGER_PICKUPS_PER_REWARD ? { count: 0, reward: true } : { count: next, reward: false };
}

/** 只返回能直接并入 combatStats 的被动；触发式效果由服务器维护。 */
export interface MageSetBonuses {
  /** 攻击法术的加算增伤，例如 0.06 表示 +6%。 */
  spellPower: number;
  /** 只作用于法术的额外暴击率。 */
  spellCritRate: number;
  /** 只作用于法术的额外暴击伤害倍率。 */
  spellCritDamage: number;
  /** 每秒额外法力回复。 */
  manaRegen: number;
  /** 法力药水恢复量倍率加成，例如 0.2 表示 +20%。 */
  manaPotionBonus: number;
  /** 只作用于奥术爆破的加算增伤。 */
  burstPower: number;
}

export function emptyMageSetBonuses(): MageSetBonuses {
  return { spellPower: 0, spellCritRate: 0, spellCritDamage: 0, manaRegen: 0, manaPotionBonus: 0, burstPower: 0 };
}

export function setStatBonuses(gear: Equipment, effects = setEffects(gear)): {
  armorMultiplier: number; regen: number; critRate: number; lifesteal: number; thornsMultiplier: number;
  mage: MageSetBonuses;
} {
  let armorMultiplier = 1, regen = 0, critRate = 0, lifesteal = 0, thornsMultiplier = 1;
  const mage = emptyMageSetBonuses();

  if (hasSetEffect(effects, 'templar', 2)) armorMultiplier *= 1.12;
  if (hasSetEffect(effects, 'dawn', 2)) armorMultiplier *= 1.15;
  if (hasSetEffect(effects, 'dawn', 4)) regen += 4;
  if (hasSetEffect(effects, 'dragonvow', 4)) armorMultiplier *= 1.16;

  if (hasSetEffect(effects, 'shadow', 2)) critRate += .05;
  if (hasSetEffect(effects, 'falcon', 2)) armorMultiplier *= 1.1;
  if (hasSetEffect(effects, 'dragonfang', 2)) lifesteal += .03;

  if (hasSetEffect(effects, 'dragonspawn', 2)) lifesteal += 0.03;
  if (hasSetEffect(effects, 'dragonspawn', 4)) thornsMultiplier *= 1.5;

  if (hasSetEffect(effects, 'riftweaver', 2)) mage.burstPower += 0.1;
  if (hasSetEffect(effects, 'moonveil', 2)) armorMultiplier *= 1.12;
  if (hasSetEffect(effects, 'sundrake', 2)) mage.spellPower += 0.06;
  return { armorMultiplier, regen, critRate, lifesteal, thornsMultiplier, mage };
}

export interface SetTooltipLine {
  readonly set: SetId;
  readonly name: string;
  readonly pieces: number;
  readonly total: 5;
  readonly text: string;
  readonly active: boolean;
  readonly kind: 'header' | 'effect';
}

/** 提示框按套装分组；同一套的 2/4/5 件效果逐条给出，未达到的也能看到。 */
export function setTooltipLines(gear: Equipment): SetTooltipLine[] {
  const counts = setCounts(gear), active = activeSetBonuses(gear), lines: SetTooltipLine[] = [];
  for (const id of SET_IDS) {
    if (!counts[id]) continue;
    const { pieces, total, progress } = setProgress(gear, id);
    const def = EQUIPMENT_SETS[id];
    lines.push({ set: id, name: def.name, pieces, total, text: `${def.name} ${progress}`, active: pieces >= 5, kind: 'header' });
    for (const effect of def.effects) {
      lines.push({ set: id, name: effect.name, pieces: effect.pieces, total: 5, text: effect.text,
        active: active.some(b => b.set === id && b.pieces === effect.pieces), kind: 'effect' });
    }
  }
  return lines;
}
