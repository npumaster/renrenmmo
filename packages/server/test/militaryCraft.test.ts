import { describe, expect, it } from 'vitest';
import {
  BAG_SIZE, CHARACTER_CLASSES, CLASS_SETS, EQUIPMENT_SETS, ITEMS, MILITARY_GRADES, MILITARY_RANKS, SET_PIECE_SLOTS,
  activeSetBonuses, bagTotals, defaultAppearance, emptyMap, mentorPosition, militarySource, newVillageAssets,
  playerMaxHp, totalXpForLevel, type BagStack, type Equipment, type MilitaryCraft, type ServerMsg,
} from '@mmo/shared';
import { World, type WorldPersistence } from '../src/world';
import { planReshape, replacement } from '../src/reshape';

const craft: MilitaryCraft = { t: 'militaryCraft', item: 'mil_adventurer_4_head', requestId: 1 };
const military = (id: number, total: number) => ({
  totals: [{ id, total, combat: total }], results: [], open: [], recent: [],
});
const rune = { kind: 'critRate', tier: 2 } as const;
function setup({ total = 880, level = 25, gear = {}, slots = [], far = false }:
  { total?: number; level?: number; gear?: Equipment; slots?: BagStack[]; far?: boolean } = {}) {
  const messages: ServerMsg[] = [], transfers: Parameters<WorldPersistence['transfer']>[] = [];
  const world = new World(emptyMap(256), () => .99, {
    save() {}, transfer(...args) { transfers.push(args); },
  });
  world.military.ledger.restore(military(5, total));
  const mentor = mentorPosition(world.map.size, 'stonewatch');
  const id = world.join('制衣测试', { send: m => messages.push(m) }, 0, far ? { x: 60, z: 60 } : mentor, undefined,
    { gold: 1000 }, null, { characterId: 5, appearance: defaultAppearance('male'), classId: 'adventurer',
      faction: 'stonewatch', xp: totalXpForLevel(level), equipment: gear,
      equipmentAffixes: { head: [rune] }, equipmentEnhance: { head: 8 },
      assets: { ...newVillageAssets(), merit: 50, earned: 500 }, slots });
  const player = world['players'].get(id)!;
  function confirm() { transfers.shift()![3]('saved', 20000); }
  return { player, id, world, messages, transfers, confirm };
}

describe('战团导师和军装存档', () => {
  it('四职业 1 级达到各档最低军衔即可制作并穿齐五件，费用和激活档位与重连后一致', () => {
    for (const role of CHARACTER_CLASSES) for (const grade of MILITARY_GRADES) {
      const world = new World(emptyMap(256), () => .99);
      const total = MILITARY_RANKS[grade.rank].total;
      world.military.ledger.restore(military(5, total));
      const set = CLASS_SETS[role][grade.tier - 1]!, gear = EQUIPMENT_SETS[set].items;
      const messages: ServerMsg[] = [], conn = { send: (m: ServerMsg) => messages.push(m) };
      const id = world.join('军装试制', conn, 0, mentorPosition(world.map.size, 'stonewatch'), undefined,
        { gold: grade.gold * 5, military_steel: grade.steel * 5 }, null, {
          characterId: 5, appearance: defaultAppearance('male'), classId: role, faction: 'stonewatch',
          xp: 0, assets: { ...newVillageAssets(), merit: grade.merit * 5, earned: 500 },
        });
      const p = world['players'].get(id)!;
      expect(p.publishedLevel).toBe(1);
      expect(p.military?.rank).toBe(grade.rank);
      for (const [i, slot] of SET_PIECE_SLOTS.entries()) {
        const item = gear[slot], requestId = i + 1;
        world.militaryCraft(id, { t: 'militaryCraft', item, requestId }, 10000 + i);
        expect(messages).toContainEqual(expect.objectContaining({ t: 'militaryCraftResult', requestId, ok: true }));
        expect(world.equip(id, item, p.bag.slots.findIndex(s => s?.item === item), requestId)).toBe(true);
        expect(activeSetBonuses(p.publishedEquipment)).toEqual(
          [2, 4, 5].filter(n => n <= i + 1).map(pieces => ({ set, pieces })));
      }
      expect(bagTotals(p.bag)).toEqual({});
      expect(p.publishedMerit).toEqual({ balance: 0, earned: 500 });
      const { armor } = p.stats;
      messages.length = 0;
      world.reconnect(id, { send: conn.send }, 12000);
      expect(messages.find(m => m.t === 'inv')).toMatchObject({ equipment: gear, gold: 0 });
      expect(messages.find(m => m.t === 'militaryStatus')).toMatchObject({ status: { total, rank: grade.rank } });
      expect(p.stats.armor).toBe(armor);
      expect(activeSetBonuses(p.publishedEquipment)).toEqual([2, 4, 5].map(pieces => ({ set, pieces })));
    }
  });

  it('未提交不发布，重复制作请求和在途操作不重复扣费，确认后只改可用功勋', () => {
    const s = setup({ slots: [{ item: 'military_steel', count: 12 }] });
    s.messages.length = 0;
    for (let i = 0; i < 2; i++) s.world.militaryCraft(s.id, craft, 10000);
    expect(s.messages).toEqual([]);
    expect(s.transfers).toHaveLength(1);
    const [, state, change] = s.transfers[0];
    expect(state.items).toMatchObject({ gold: 720, military_steel: 6, mil_adventurer_4_head: 1 });
    expect(change).toMatchObject({ kind: 'village', assets: { merit: 40, earned: 500 } });
    expect(s.player.publishedMerit).toMatchObject({ balance: 50, earned: 500 });
    expect(s.world.growth.totals).toEqual({});
    s.world.militaryCraft(s.id, { ...craft, requestId: 2 }, 10001);
    expect(s.messages.at(-1)).toMatchObject({ t: 'militaryCraftResult', ok: false, requestId: 2 });
    s.confirm();
    s.world.militaryCraft(s.id, craft, 10002);
    expect(s.transfers).toHaveLength(0);
    expect(s.messages.filter(m => m.t === 'militaryCraftResult' && m.ok)).toEqual([
      expect.objectContaining({ requestId: 1, text: expect.stringContaining(ITEMS[craft.item].name) })]);
    expect(s.messages.filter(m => m.t === 'inv')).toHaveLength(1);
    expect(s.player.publishedMerit).toEqual({ balance: 40, earned: 500 });
    expect(s.world.growth.totals['adventurer:20-29']).toEqual({
      'items.militaryCraft': 1, 'gear.militaryCraft.4': 1, 'goldOut.militaryCraft': 280,
    });
    expect(s.world.military.ledger.status(5, Date.now())).toMatchObject({ total: 880, combat: 880 });
    expect(s.world.equip(s.id, craft.item, 1, 8)).toBe(true);
    expect(s.player.publishedEquipment.head).toBeUndefined();
    s.confirm();
    expect(s.player.publishedEquipment.head).toBe(craft.item);
  });

  it.each([
    { total: 879, item: craft.item, series: 'dragonspawn_head', lower: 'mil_adventurer_1_head', reason: '少校' },
    { total: 3000, item: 'mil_mage_4_head', series: 'sundrake_head', lower: 'mil_mage_1_head', reason: '职业' },
  ] as const)('满级也不能绕过 $reason 要求穿戴、制作、改制或升阶 $item', ({ total, item, series, lower, reason }) => {
    const slots: BagStack[] = [{ item, count: 1 }, { item: series, count: 1, enhance: 5, affixes: [rune] },
      { item: lower, count: 1 }, { item: 'military_steel', count: 6 }];
    const s = setup({ level: 30, total, slots });
    expect(s.world.equip(s.id, item, 0, 1)).toBe(false);
    expect(s.messages.at(-1)).toMatchObject({ t: 'equipError', requestId: 1, reason: 'unavailable' });
    const sources = [undefined, militarySource(slots[1], 1), militarySource(slots[2], 2)];
    for (const [i, source] of sources.entries()) {
      const requestId = i + 1;
      s.world.militaryCraft(s.id, { ...craft, item, requestId, source }, 10000);
      const reply = s.messages.at(-1);
      expect(reply).toMatchObject({ t: 'militaryCraftResult', requestId, ok: false, text: expect.stringContaining(reason) });
      if (reply?.t === 'militaryCraftResult') expect(reply.text).not.toMatch(/等级|\d+\s*级/);
    }
    expect(s.player.bag.slots.slice(0, slots.length)).toEqual(slots);
    expect(s.player.bag.gold).toBe(1000);
    expect(s.player.assets.merit).toBe(50);
    expect(s.transfers).toHaveLength(0);
  });

  it('达到军衔仍须在本村导师旁站定才能改制', () => {
    const slots: BagStack[] = [{ item: 'dragonspawn_head', count: 1 }];
    for (const far of [false, true]) {
      const s = setup({ level: 1, far, slots });
      if (!far) s.player.moving = true;
      s.world.militaryCraft(s.id, { ...craft, source: militarySource(slots[0], 0) }, 10000);
      expect(s.messages.at(-1)).toMatchObject({ t: 'militaryCraftResult', ok: false,
        text: expect.stringContaining(far ? '导师' : '站定') });
      expect(s.transfers).toHaveLength(0);
    }
  });

  it('1 级可将尚不能穿戴的散件免费改制、补差升阶，原格强化和符文不变', () => {
    const s = setup({ level: 1, slots: [{ item: 'breaker_head', count: 1, enhance: 10, affixes: [rune] },
      { item: 'military_steel', count: 5 }] });
    expect(s.world.equip(s.id, 'breaker_head', 0, 1)).toBe(false);
    s.world.militaryCraft(s.id, { ...craft, item: 'mil_adventurer_1_head',
      source: militarySource(s.player.bag.slots[0]!, 0) }, 10000);
    s.confirm();
    expect(bagTotals(s.player.bag)).toEqual({ gold: 1000, military_steel: 5, mil_adventurer_1_head: 1 });
    expect(s.player.publishedMerit.balance).toBe(50);
    expect(s.player.bag.slots[0]?.item).toBe('mil_adventurer_1_head');
    s.world.militaryCraft(s.id, { ...craft, requestId: 2, source: militarySource(s.player.bag.slots[0]!, 0) }, 10001);
    s.confirm();
    expect(s.player.bag.gold).toBe(770);
    expect(s.player.publishedMerit.balance).toBe(40);
    expect(s.world.growth.totals['adventurer:1-9']).toEqual({
      'items.militaryCraft': 2, 'gear.militaryCraft.1': 1, 'gear.militaryCraft.4': 1, 'goldOut.militaryCraft': 230,
    });
    expect(s.player.bag.slots[0]).toEqual({ item: craft.item, count: 1, enhance: 10, affixes: [rune] });
    expect(s.player.bag.slots[1]).toBeNull();
    expect(s.world.equip(s.id, craft.item, 0, 2)).toBe(true);
    s.confirm();
    expect(s.player.publishedEquipment.head).toBe(craft.item);
  });

  it.each([1, 30])('%i 级未授衔不能制作或穿戴列兵套装', level => {
    const item = 'mil_adventurer_1_head';
    const s = setup({ level, total: 0, slots: [{ item, count: 1 }, { item: 'military_steel', count: 5 }] });
    expect(s.world.equip(s.id, item, 0, 1)).toBe(false);
    s.world.militaryCraft(s.id, { ...craft, item }, 10000);
    expect(s.messages.at(-1)).toMatchObject({ t: 'militaryCraftResult', ok: false, text: expect.stringContaining('列兵') });
    expect(s.transfers).toHaveLength(0);
  });

  it('1 级未授衔的列兵军装退回后，首笔军功确认即可重新穿戴', () => {
    const item = 'mil_adventurer_1_head';
    const s = setup({ level: 1, total: 0, gear: { head: item } });
    const hp = playerMaxHp(1);
    expect(s.player).toMatchObject({ hp, maxHp: hp });
    expect(s.messages.find(m => m.t === 'attributeState')).toMatchObject({ maxHp: hp, equipment: { strength: 0 } });
    expect(s.transfers[0][1].hp).toBe(hp);
    s.confirm();
    const reward = s.world.military.ledger.reserve(s.player, 'escort', Date.now());
    expect(s.world.equip(s.id, item, 0, 1)).toBe(false);
    s.world.military.confirm(reward);
    expect(s.world.equip(s.id, item, 0, 2)).toBe(true);
    s.confirm();
    expect(s.player).toMatchObject({ hp, maxHp: hp + 2 });
    expect(s.player.publishedEquipment.head).toBe(item);
    expect(s.player.publishedEnhance.head).toBe(8);
    expect(s.player.publishedAffixes.head).toEqual([rune]);
  });

  it.each([
    { item: 'dragonspawn_head', level: 25, total: 0 },
    { item: 'dragon_mail', level: 30, total: 0 },
    { item: 'scavenger_head', level: 25, total: 1 },
  ] as const)('$item 新穿戴仍需已确认的 $level 级，军衔和未发布的升级不能代替等级', ({ item, level, total }) => {
    const slots = [{ item, count: 1 }];
    const low = setup({ level: level - 1, total: 3000, slots });
    low.player.level = level;
    expect(low.world.equip(low.id, item, 0, 1)).toBe(false);
    expect(low.transfers).toHaveLength(0);
    const ready = setup({ level, total, slots });
    expect(ready.world.equip(ready.id, item, 0, 1)).toBe(true);
  });

  it.each([
    { level: 30, total: 40, item: craft.item },
    { level: 30, total: 0, item: 'mil_adventurer_1_head' },
    { level: 30, total: 3000, item: 'mil_mage_1_head' },
    { level: 30, total: 0, item: 'scavenger_head' },
    { level: 24, total: 3000, item: 'scavenger_head' },
  ] as const)('$level 级 $total 军功退回 $item，满包转待领，重连不重复发放', ({ level, total, item }) => {
    for (const full of [false, true]) {
      const slots: BagStack[] = full ? Array.from({ length: BAG_SIZE }, () => ({ item: 'sword', count: 1 })) : [];
      const s = setup({ level, total, slots, gear: { head: item, chest: 'dragonspawn_chest' } });
      const expected = { item, count: 1, enhance: 8, affixes: [rune] };
      expect(s.player.publishedEquipment).toEqual({ chest: 'dragonspawn_chest' });
      expect(s.player.equipmentAffixes).toEqual({});
      expect(s.player.equipmentEnhance).toEqual({});
      expect(s.messages.some(m => m.t === 'inv')).toBe(false);
      expect(s.transfers[0][2]).toMatchObject({ kind: 'inventory', returnedGear: full ? [expected] : [] });
      expect(s.player.bag.slots[0]).toEqual(full ? slots[0] : expected);
      const messages: ServerMsg[] = [];
      s.world.reconnect(s.id, { send: m => messages.push(m) }, 8000);
      expect(s.transfers).toHaveLength(1);
      s.confirm();
      expect(messages.filter(m => m.t === 'inv')).toHaveLength(1);
      expect(messages.find(m => m.t === 'villageHint')?.text).toContain(full ? '待领区' : '退回行囊');
      if (!full) expect(s.world.equip(s.id, item, 0, 1)).toBe(false);
    }
  });

  it('1 级读档和重连保留达标军装的强化、符文及固定属性，不触发退装事务', () => {
    const gear = { head: craft.item, chest: 'mil_adventurer_4_chest', legs: 'mil_adventurer_4_legs' } as const;
    const s = setup({ level: 1, gear });
    s.world.disconnect(s.id, 100);
    s.world.reconnect(s.id, { send: m => s.messages.push(m) }, 200);
    expect(s.transfers).toHaveLength(0);
    expect(s.player.publishedEquipment).toEqual(gear);
    expect(s.player.publishedEnhance.head).toBe(8);
    expect(s.player.publishedAffixes.head).toEqual([rune]);
    expect(s.player.equipmentPoints.strength).toBe(5);
    expect(s.player.maxHp).toBe(playerMaxHp(1) + 10);
  });

  it('1 级重塑按新职业同档替换，按军衔保留军装，未领取物品仍保留', () => {
    expect(replacement('dragonspawn_head', 'mage')).toBe('sundrake_head');
    expect(replacement('mil_adventurer_7_chest', 'knight')).toBe('mil_knight_7_chest');
    const original = { items: { sword: BAG_SIZE }, hp: 100, x: 20, z: 20, xp: 0, weapon: null,
      equipment: { head: craft.item }, equipmentAffixes: { head: [rune] }, equipmentEnhance: { head: 8 },
      parcel: { items: [{ item: 'pioneer_head' as const, count: 1 }], version:'10' } };
    expect(planReshape(original, 'mage', 0).parcel).toEqual([...original.parcel.items,
      { item: 'mil_mage_4_head', count: 1, enhance: 8, affixes: [rune] }]);
    const qualified = planReshape(original, 'mage', 8);
    expect(qualified.equipment).toEqual({ head: 'mil_mage_4_head' });
    expect(qualified.enhance).toEqual({ head: 8 });
    expect(qualified.parcel).toEqual(original.parcel.items);
    expect(planReshape({ ...original, equipment: { head: 'scavenger_head' } }, 'mage', 8).equipment).toEqual({});
  });

  it('跨档混穿只触发对应件数的效果，卸掉关键件后立即清盾', () => {
    const s = setup({ total: 3000, level: 30, gear: { ...EQUIPMENT_SETS.mil_adventurer_3.items,
      head: 'mil_adventurer_7_head', chest: 'mil_adventurer_6_chest', feet: 'mil_adventurer_2_feet' } });
    expect(s.player.stats.lifesteal).toBeGreaterThanOrEqual(.03);
    s.world.tick(50);
    expect(s.player.setRuntime.oathShield).toBeGreaterThan(0);
    expect(s.messages).toContainEqual(expect.objectContaining({ t: 'setFx', set: 'mil_adventurer_3', effect: 'oathShield' }));
    expect(s.world.unequip(s.id, 'hands')).toBe(true);
    s.confirm();
    expect(s.player.setRuntime.oathShield).toBe(0);
    expect(s.messages.filter(m => m.t === 'setState').at(-1)).toEqual({ t:'setState', id:s.id, effects:[] });
  });

  it('15 级以上掉落钢锭沿用精锐整批归属', () => {
    let steelCalls = 0;
    const rolled = new World(emptyMap(256), () => .99, undefined, undefined, undefined, undefined,
      undefined, undefined, undefined, undefined, undefined, undefined, () => { steelCalls++; return 0; });
    const id = rolled.join('参与者', {send(){}}, 0, { x: 40, z: 41 }, undefined, {}, null,
      {characterId:55, faction:'stonewatch', appearance:defaultAppearance('male')});
    const p = rolled['players'].get(id)!;
    const monster = rolled.spawnMonster(40, 41, 'demon', 25, undefined, true);
    const m = rolled['monstersById'].get(monster)!;
    rolled['recordMonsterHit'](m, p, 300, 990);
    rolled['dropLoot'](m, 1000);
    const drops = Array.from(rolled['drops'].values());
    const steel = drops.find(d => d.item === 'military_steel');
    expect(steel?.count).toBe(4);
    expect(steelCalls).toBe(2); // 判定和散落距离均不占用原有掉落序列。
    expect(steel?.reservedFor?.characterId).toBe(55);
    expect(steel?.reservedFor).toEqual(drops.find(d => d.item === 'gold')?.reservedFor);
  });
});
