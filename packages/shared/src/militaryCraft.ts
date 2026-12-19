import { bagTotals, putInBag, takeFromBag } from './bag';
import type { Bag, BagStack } from './bag';
import type { CharacterClass } from './classes';
import { BAG_SIZE, ITEMS, canEquip, isItemId, sanitizeEnhance } from './items';
import type { ItemId } from './items';
import { MILITARY_RANKS } from './militaryRanks';
import { copyBag } from './relics';
import { RUNE_IDS, runeId } from './runes';
import type { RuneId } from './runes';
import { ARMOR_SERIES, EQUIPMENT_SETS, MILITARY_GRADES } from './sets';

export const STEEL_DROPS = [
  { min: 15, max: 19, chance: .06, count: 1 },
  { min: 20, max: 24, chance: .02, count: 3 },
  { min: 25, max: 30, chance: .015, count: 4 },
] as const;
export function militarySteelDrop(level: number, random: () => number): number {
  const band = STEEL_DROPS.find(b => b.min <= level && level <= b.max);
  return band && random() < band.chance ? band.count : 0;
}

export interface MilitarySource {
  index: number;
  item: ItemId;
  enhance: number;
  rune: RuneId | null;
}

export interface MilitaryCraft {
  t: 'militaryCraft';
  requestId: number;
  item: ItemId;
  source?: MilitarySource;
}
export interface MilitaryCraftResult {
  t: 'militaryCraftResult';
  requestId: number;
  ok: boolean;
  text: string;
}

export function militaryGrade(item: ItemId) {
  const set = ITEMS[item].set;
  if (set && set !== 'scavenger') return MILITARY_GRADES[EQUIPMENT_SETS[set].tier - 1];
}

export function militaryQuote(item: ItemId, source?: ItemId) {
  const target = militaryGrade(item);
  if (!target) return null;
  const { steel, merit, gold } = target;
  if (!source) return { action: '制作', steel, merit, gold };
  const old = ITEMS[source], next = ITEMS[item];
  if (old.classOnly !== next.classOnly || old.slot !== next.slot) return null;
  if (old.series) {
    const tier = ARMOR_SERIES[old.series].tier;
    if ((tier === 4 ? 1 : tier === 5 ? 3 : tier === 6 ? 4 : 0) !== target.tier) return null;
    return { action: '改制', steel: 0, merit: 0, gold: 0 };
  }
  const from = militaryGrade(source);
  if (!from || from.tier >= target.tier) return null;
  return { action: '升阶', steel: steel - from.steel, merit: merit - from.merit, gold: gold - from.gold };
}

export function militarySource(stack: BagStack, index: number): MilitarySource {
  return { item: stack.item, index, enhance: stack.enhance ?? 0, rune: stack.affixes?.[0] ? runeId(stack.affixes[0]) : null };
}

export function readMilitaryCraft(m: Record<string, unknown>): MilitaryCraft | null {
  const { requestId, item, source } = m;
  if (typeof requestId !== 'number' || !Number.isSafeInteger(requestId) || requestId < 1 ||
    !isItemId(item) || !militaryGrade(item) || Object.keys(m).length !== (source === undefined ? 3 : 4)) return null;
  const request: MilitaryCraft = { t: 'militaryCraft', requestId, item };
  if (source === undefined) return request;
  if (!source || typeof source !== 'object' || Array.isArray(source) || Object.keys(source).length !== 4) return null;
  const { item: old, index, enhance, rune } = source as Partial<MilitarySource>;
  if (!isItemId(old) || !militaryQuote(item, old) || typeof index !== 'number' || !Number.isSafeInteger(index) ||
    index < 0 || index >= BAG_SIZE || enhance === undefined || sanitizeEnhance(enhance) !== enhance ||
    (rune !== null && (!rune || !RUNE_IDS.includes(rune)))) return null;
  return { ...request, source: { item: old, index, enhance, rune } };
}

export interface MilitaryCrafter {
  bag: Bag;
  merit: number;
  classId: CharacterClass;
  level: number;
  rank?: number;
}

/** 预检和服务端都针对完整快照结算。任何失败都不改变原行囊和功勋。 */
export function craftMilitary(player: MilitaryCrafter, order: Pick<MilitaryCraft, 'item' | 'source'>) {
  const { item, source } = order;
  const grade = militaryGrade(item), cost = militaryQuote(item, source?.item);
  if (!grade || !cost) return '军装配方不匹配。';
  if (!canEquip(player.classId, player.level, item, player.rank)) {
    if (ITEMS[item].classOnly !== player.classId) return '只能制作本职业的军装。';
    return '需达到' + MILITARY_RANKS[grade.rank].name + '及以上军衔。';
  }
  const old = source && player.bag.slots[source.index];
  if (source) {
    if (!old || old.count !== 1 || old.item !== source.item || (old.enhance ?? 0) !== source.enhance ||
      militarySource(old, source.index).rune !== source.rune) return '原件已变化，请重新选择。';
    if ((old.affixes?.length ?? 0) > 1) return '军装只有一个符文孔，请先拆下一枚符文。';
  }
  if ((bagTotals(player.bag).military_steel ?? 0) < cost.steel) return '军用钢锭不足。';
  if (player.merit < cost.merit) return '功勋不足。';
  if (player.bag.gold < cost.gold) return '金币不足。';
  const bag = copyBag(player.bag);
  if (cost.steel && !takeFromBag(bag, 'military_steel', cost.steel)) return '军用钢锭不足。';
  bag.gold -= cost.gold;
  if (source && old) bag.slots[source.index] = { ...old, item };
  else if (!putInBag(bag, item, 1)) return '行囊已满。';
  return { bag, merit: player.merit - cost.merit, action: cost.action };
}
