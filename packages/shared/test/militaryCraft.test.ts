import { describe, expect, it, vi } from 'vitest';
import {
  ARMOR_SERIES, BAG_SIZE, CHARACTER_CLASSES, CLASS_SERIES, CLASS_SETS, EQUIPMENT_SETS, EQUIPMENT_DROP_POOLS,
  ITEMS, MERIT_OFFERS, MILITARY_GRADES, SCAVENGER_ITEMS, SET_PIECE_SLOTS, TREASURE_LOOT,
  bagTotals, copyBag, canEquip, craftMilitary, decodeClientMsg, enhanceCost, exchangeMerit, militaryQuote, militarySource,
  militarySteelDrop, newVillageAssets, prepareDiscard, readBag, runeSockets, warehouseTransfer,
  type Bag, type MilitaryCraft, type MilitaryCrafter,
} from '../src';

const player = (bag: Bag): MilitaryCrafter => ({ classId: 'adventurer', rank: 15, level: 1, merit: 40, bag });
const direct: MilitaryCraft = { t: 'militaryCraft', item: 'mil_adventurer_7_head', requestId: 1 };
const base = { index: 0, item: 'mil_adventurer_1_head', enhance: 9, rune: 'critRate_3' } as const;

describe('军装的授衔与等级边界', () => {
  it('逐一校验四职业七档五个部位，升阶不降甲，强化按六阶', () => {
    for (const [i, role] of CHARACTER_CLASSES.entries()) {
      const other = CHARACTER_CLASSES[(i + 1) % 4];
      for (const [n, grade] of MILITARY_GRADES.entries()) {
        const suit = EQUIPMENT_SETS[CLASS_SETS[role][n]!];
        expect(suit.requiredLevel).toBeUndefined();
        let total = 0;
        for (const slot of SET_PIECE_SLOTS) {
          const id = suit.items[slot], d = ITEMS[id];
          expect(canEquip(role, 30, id)).toBe(false);
          expect(d.requiredLevel).toBeUndefined();
          expect(canEquip(role, 30, id, grade.rank - 1)).toBe(false);
          expect(canEquip(role, 30, id, 16)).toBe(false);
          expect(canEquip(role, 1, id, grade.rank)).toBe(true);
          expect(canEquip(role, 30, id, 15)).toBe(true);
          expect(canEquip(other, 30, id, 15)).toBe(false);
          expect(enhanceCost(id, 10)).toBe(enhanceCost('dragonspawn_head', 10));
          expect(runeSockets(id)).toBe(1);
          expect(d.discardable).toBe(false);
          expect(Number.isInteger(d.armor)).toBe(true);
          if (slot === 'chest') expect(d.attributes?.strength).toBe(2);
          if (slot === 'legs') expect(d.attributes?.strength).toBe(grade.tier >= 4 ? 2 : 1);
          if (n) expect(d.armor).toBeGreaterThanOrEqual(ITEMS[EQUIPMENT_SETS[CLASS_SETS[role][n - 1]!].items[slot]].armor!);
          total += d.armor!;
        }
        expect(total).toBe(grade.armor[i]);
      }
    }
    expect(canEquip('knight', 30, 'shield_5')).toBe(true);
    expect(canEquip('mage', 25, 'sundrake_head')).toBe(true);
    expect(canEquip('mage', 30, 'dragon_cloth')).toBe(true);
  });

  it('列兵全套护甲介于一、二阶散件之间，下士对齐三阶，少尉与少校保留对应改制原件护甲', () => {
    for (const role of CHARACTER_CLASSES) {
      const armor = CLASS_SERIES[role].map(id => SET_PIECE_SLOTS.reduce((total, slot) =>
        total + ITEMS[ARMOR_SERIES[id].items[slot]].armor!, 0));
      const military = CLASS_SETS[role].map(id => EQUIPMENT_SETS[id].armorTotal!);
      expect(military[0]).toBe((armor[0] + armor[1]) / 2);
      expect(military.slice(1, 4)).toEqual([armor[2], armor[4], armor[5]]);
    }
  });

  it('拾荒者共用双孔，兑换和穿戴都要 25 级和列兵，军装不进通用池', () => {
    for (const item of SCAVENGER_ITEMS) {
      expect(runeSockets(item)).toBe(2);
      for (const role of CHARACTER_CLASSES) {
        expect(canEquip(role, 25, item)).toBe(false);
        expect(canEquip(role, 24, item, 15)).toBe(false);
        expect(exchangeMerit(readBag({}), 70, item, role, 25)).toBeNull();
        expect(exchangeMerit(readBag({}), 70, item, role, 25, 0)?.merit).toBe(0);
      }
    }
    for (const item of [...Object.values(EQUIPMENT_DROP_POOLS).flat(), ...TREASURE_LOOT,
      ...MERIT_OFFERS.flatMap(o => o.items.map(x => x.item))]) {
      expect(ITEMS[item].set?.startsWith('mil_')).toBeFalsy();
      expect(ITEMS[item].series).toBeUndefined();
      expect(item).not.toBe('military_steel');
    }
  });
});

describe('制作、升阶、改制与保管', () => {
  it('校验每一档费用，跨档与逐档总价一致，所有散件只能改制到指定档位', () => {
    for (const role of CHARACTER_CLASSES) for (const slot of SET_PIECE_SLOTS) {
      const old = CLASS_SERIES[role].map(id => ARMOR_SERIES[id].items[slot]);
      const grades = CLASS_SETS[role].map(id => EQUIPMENT_SETS[id].items[slot]);
      for (const [index, id] of grades.entries()) {
        const { steel, merit, gold } = MILITARY_GRADES[index]!;
        expect(militaryQuote(id)).toEqual({ action: '制作', steel, merit, gold });
        for (const [i, source] of old.entries()) {
          expect(militaryQuote(id, source)).toEqual([0, 0, 0, 1, 3, 4][i] === index + 1
            ? { action: '改制', steel: 0, merit: 0, gold: 0 } : null);
        }
        for (const [i, source] of grades.entries()) {
          const from = MILITARY_GRADES[i]!;
          expect(militaryQuote(id, source)).toEqual(i < index
            ? { action: '升阶', steel: steel - from.steel, merit: merit - from.merit, gold: gold - from.gold } : null);
        }
      }
    }
  });

  it('先扣钢锭再检查剩余格，失败不动原包，军装可存仓不可丢弃', () => {
    const bag = readBag({ gold: 800, military_steel: 12, sword: BAG_SIZE - 1 });
    const result = craftMilitary(player(bag), direct);
    if (typeof result === 'string') throw Error(result);
    expect(result.merit).toBe(0);
    expect(bagTotals(result.bag)).toEqual({ sword: BAG_SIZE - 1, mil_adventurer_7_head: 1 });
    expect(bagTotals(bag)).toEqual({ sword: BAG_SIZE - 1, military_steel: 12, gold: 800 });
    const index = result.bag.slots.findIndex(x => x?.item === direct.item);
    expect(prepareDiscard(result.bag, { index, item: direct.item, count: 1, expectedCount: 1 })).toBeNull();
    const bank = newVillageAssets().bank;
    const deposit = warehouseTransfer(result.bag, bank, { t:'warehouse', direction:'deposit', item:direct.item, count:1, index });
    expect(deposit?.bank.slots[0]?.item).toBe(direct.item);
    for (const invalid of [{ merit: 39 }, { rank: 14 }, { rank: undefined }, { classId: 'archer' as const },
      { bag: readBag({ gold: 799, military_steel: 12 }) }, { bag: readBag({ gold: 800, military_steel: 11 }) },
      { bag: readBag({ gold: 800, military_steel: 13, sword: BAG_SIZE - 1 }) }]) {
      const input = { ...player(bag), ...invalid };
      const before = { ...input, bag: copyBag(input.bag) };
      expect(typeof craftMilitary(input, direct)).toBe('string');
      expect(input).toEqual(before);
    }
  });

  it('同格改制和升阶都继承强化与符文，拒绝陈旧原件和双符文', () => {
    const affixes = [{ kind: 'critRate', tier: 3 }] as const;
    const bag = readBag({ gold: 750 }, [{ item: 'breaker_head', count: 1, enhance: 9, affixes },
      { item: 'military_steel', count: 11 }]);
    const source = militarySource(bag.slots[0]!, 0);
    const order = { item: base.item, source };
    expect(craftMilitary({ ...player(bag), level: 30, rank: undefined }, order)).toContain('列兵');
    expect(craftMilitary({ ...player(bag), rank: 0, merit: 0 }, order)).toMatchObject({ merit: 0, action: '改制' });
    const converted = craftMilitary(player(bag), order);
    if (typeof converted === 'string') throw Error(converted);
    expect(craftMilitary({ ...player(converted.bag), rank: 14 }, { ...direct, source: base })).toContain('大元帅');
    const upgraded = craftMilitary(player(converted.bag), { ...direct, source: base });
    expect(upgraded).toMatchObject({ action: '升阶', merit: 0,
      bag: { gold: 0, slots: [{ item: direct.item, count: 1, enhance: 9, affixes }, null] } });
    expect(craftMilitary(player(bag), { ...order, source: { ...source, rune: null } })).toContain('变化');
    expect(craftMilitary(player(bag), { ...order, source: { ...source, enhance: 8 } })).toContain('变化');
    bag.slots[0]!.affixes = [...affixes, { kind: 'thorns', tier: 1 }];
    expect(craftMilitary(player(bag), order)).toContain('拆下');
  });

  it('客户端只提交目标、请求号和原件快照，拒绝额外参数、降档和越界索引', () => {
    const decode = (v: unknown) => decodeClientMsg(JSON.stringify(v));
    expect(decode(direct)).toEqual(direct);
    expect(decode({ ...direct, source: base })).toEqual({ ...direct, source: base });
    for (const bad of [{ item: 'breaker_head' }, { item: 'scavenger_head' }, { requestId: 0 }, { requestId: .5 },
      { rank: 15 }, { steel: 0 }, { merit: 5 }, { source: null }, { source: {} }]) expect(decode({ ...direct, ...bad })).toBeNull();
    for (const bad of [{ item: 'mil_mage_1_head' }, { item: 'mil_adventurer_7_head' }, { item: 'mil_adventurer_1_feet' },
      { item: 'dragonspawn_head' }, { index: -1 }, { index: BAG_SIZE }, { index: .5 }, { enhance: 11 },
      { rune: 'thorns_4' }, { rune: undefined }, { count: 1 }])
      expect(decode({ ...direct, source: { ...base, ...bad } })).toBeNull();
  });

  it('军用钢锭掉率按怪物等级分段，不改变其他随机序列', () => {
    const roll = vi.fn(() => 0);
    expect(militarySteelDrop(14, roll)).toBe(0);
    expect(militarySteelDrop(31, roll)).toBe(0);
    expect(roll).not.toHaveBeenCalled();
    for (const [low, high, chance, count] of [[15, 19, .06, 1], [20, 24, .02, 3], [25, 30, .015, 4]]) {
      expect(militarySteelDrop(low, () => chance - .00001)).toBe(count);
      expect(militarySteelDrop(high, () => chance)).toBe(0);
    }
    expect(ITEMS.military_steel.stackSize).toBe(99);
  });
});
