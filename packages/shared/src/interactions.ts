import type { ItemId } from './items';
import { ARMOR_SERIES, SET_PIECE_SLOTS } from './sets';

export const INTERACTION_RANGE = 3;
export const CLIENT_INTERACTION_RANGE = 2.5;
export const CHEST_OPEN_MS = 3000;
export const CHEST_EXCLUSIVE_MS = 30_000;
export const CHEST_LOOT_LIFETIME_MS = 120_000;
export const CAMP_HEAL_FRACTION = 0.02;
/** 本村和营火休息每秒的回复量。基础值先取整，装备加成保留到百分之一点。 */
export function campHealPerSecond(maxHp: number, bonus: number): number {
  return Math.max(1, Math.floor(maxHp * CAMP_HEAL_FRACTION)) + Math.round(bonus * 100) / 100;
}

/** 珍藏箱平均套装件数；独立于普通怪的固定套装掉率。 */
const TREASURE_SET_AVERAGE = 1.6;

export const CHEST_KINDS = ['supply', 'iron', 'treasure'] as const;
export type ChestKind = (typeof CHEST_KINDS)[number];
export const CHESTS: Readonly<Record<ChestKind, { key: ItemId | null; cooldownMs: number }>> = {
  supply: { key: null, cooldownMs: 180_000 },
  iron: { key: 'iron_key', cooldownMs: 300_000 },
  treasure: { key: 'gold_key', cooldownMs: 600_000 },
};
export interface ChestReward {
  item: ItemId;
  count: number;
}

/** 由交互系统提供独立随机源，不能复用怪物掉落的随机序列。 */
export function chestRewards(kind: ChestKind, random: () => number): ChestReward[] {
  const gold = (min: number, max: number) => min + Math.floor(random() * (max - min + 1));
  if (kind === 'supply') {
    const rewards: ChestReward[] = [
      { item: 'gold', count: gold(10, 20) },
      { item: 'potion', count: 1 },
      { item: 'whetstone', count: 1 },
    ];
    if (random() < 0.25) rewards.push({ item: 'iron_key', count: 1 });
    return rewards;
  }
  if (kind === 'iron') {
    const rewards: ChestReward[] = [
      { item: 'gold', count: gold(30, 50) },
      { item: 'potion', count: 2 },
      { item: 'whetstone', count: 2 },
      { item: 'chain', count: 1 },
      { item: 'refined_iron', count: 1 },
    ];
    if (random() < 0.2) rewards.push({ item: 'gold_key', count: 1 });
    if (random() < 0.05) rewards.push({ item: 'pistol_2', count: 1 });
    if (random() < 0.08) rewards.push({ item: 'treasure_scroll', count: 1 });
    return rewards;
  }
  const equipment: readonly ItemId[] = ['blade_2', 'axe_2', 'hammer_2', 'shield_2'];
  const rewards: ChestReward[] = [
    { item: 'gold', count: gold(80, 120) },
    { item: 'greater_potion', count: 2 },
    { item: 'chain', count: 2 },
    { item: equipment[Math.floor(random() * equipment.length)]!, count: 1 },
  ];
  if (random() < 0.05) rewards.push({ item: 'pistol_3', count: 1 });
  if (random() < 0.3) rewards.push({ item: 'concentrated_potion', count: 1 });
  // 珍藏箱固定平均每箱 1.6 件：先保证 1 件，再用 60% 的概率补第二件。
  let setRolls = TREASURE_SET_AVERAGE;
  while (setRolls > 0) {
    if (random() < Math.min(1, setRolls)) {
      const set = random() < 0.5 ? 'garrison' : 'windstalker';
      const slot = SET_PIECE_SLOTS[Math.floor(random() * SET_PIECE_SLOTS.length)]!;
      rewards.push({ item: ARMOR_SERIES[set].items[slot], count: 1 });
    }
    setRolls -= 1;
  }
  return rewards;
}
