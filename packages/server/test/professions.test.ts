import { randomUUID } from 'node:crypto';
import { Client } from 'pg';
import { describe, expect, it } from 'vitest';
import {
  BAG_SIZE, CHARACTER_CLASSES, ITEM_IDS, ITEMS, SKILLS, TICK_MS, levelDamage, canEquipClass, defaultAppearance, emptyMap, maxMana, playerMaxHp, totalXpForLevel,
} from '@mmo/shared';
import type { CharacterClass, Equipment, ServerMsg } from '@mmo/shared';
import { CharacterStore } from '../src/characters';
import { claimParcel, confirmReshape, planReshape, replacement } from '../src/reshape';
import { World } from '../src/world';

function setup(classId: CharacterClass, equipment: Equipment) {
  const messages: ServerMsg[] = [];
  const world = new World(emptyMap(256), () => .99, undefined, undefined, () => .99, () => .99, () => .99);
  const id = world.join('职业验证', { send: m => messages.push(m) }, 0, { x: 80.5, z: 80.5 }, undefined,
    { battle_sigil: 2 }, null, { characterId: 1, classId, faction: 'stonewatch', appearance: defaultAppearance('male'),
      xp: totalXpForLevel(30), equipment });
  const target = world.spawnMonster(81.5, 80.5, 'demon', 30);
  const m = world['monstersById'].get(target)!;
  m.maxHp = m.hp = 10000;
  world.setTarget(id, target, 1, false, true);
  return { world, id, p: world['players'].get(id)!, m, messages };
}

describe('职业战斗', () => {
  it('离场只保留有效冷却，每步最多回收 64 人，轮转期间重登按本人最新记录恢复', () => {
    const w = new World(emptyMap(256));
    const join = (characterId: number, now: number) => w.join('行者', { send() {} }, now, undefined, undefined, {}, null,
      { characterId, classId: 'knight', faction: 'stonewatch', appearance: defaultAppearance('male'), xp: 0 });
    w.leave(join(100, 0));
    expect(w['skillHistory'].size).toBe(0);
    for (let i = 1; i <= 67; i++) {
      const id = join(i, 0), p = w['players'].get(id)!;
      p.skillCooldowns.jump = 50;
      if (i === 67) p.profession.pursuitReady = 150;
      w.leave(id);
    }
    w.tick(50);
    expect(w['skillHistory'].size).toBe(3);
    const renew = join(65, 50);
    expect(w['players'].get(renew)!.skillCooldowns.jump).toBeUndefined();
    w['players'].get(renew)!.skillCooldowns.jump = 300;
    w.leave(renew);
    w.tick(100);
    expect(w['skillHistory'].size).toBe(2);
    const restored = w['players'].get(join(67, 100))!;
    expect(restored.profession.pursuitReady).toBe(150);
    expect(w['players'].get(join(65, 100))!.skillCooldowns.jump).toBe(300);
    expect(w['skillHistory'].size).toBe(0);
  });

  it('PvP 箭雨第一波后断线，重连不补打余下三波，专注和冷却不回退', () => {
    const world = new World(emptyMap(256), () => .99);
    const profile = { xp: totalXpForLevel(30), appearance: defaultAppearance('male') };
    const id = world.join('游侠', { send() {} }, 0, { x: 80.5, z: 80.5 }, undefined, {}, null, {
      ...profile, characterId: 1, classId: 'archer', faction: 'stonewatch', equipment: { mainHand: 'bow_7' },
    });
    const hits: number[] = [];
    const foe = world.join('骑士', { send(msg) {
      if (msg.t === 'hit' && msg.skillFx?.technique === 'arrowRain') hits.push(msg.damage);
    } }, 0, { x: 85.5, z: 80.5 }, undefined, {}, null, {
      ...profile, characterId: 2, classId: 'knight', faction: 'tidebound',
    });
    world.setTarget(id, foe, 1, false, true);
    expect(world.useSkill(id, 'arrowRain', 0)).toBe(true);
    for (let t = TICK_MS; t < 850; t += TICK_MS) world.tick(t);
    expect(hits).toHaveLength(1);
    world.disconnect(id, 850);
    for (let t = 850; t < 5000; t += TICK_MS) world.tick(t);
    expect(world.canLeave(id, 5000)).toBe(false);
    const messages: ServerMsg[] = [];
    world.reconnect(id, { send: msg => messages.push(msg) }, 5000);
    expect(messages).toContainEqual({ t: 'focusState', focus: 55 });
    expect(messages.find(m => m.t === 'skillState')).toMatchObject({ cooldowns: { arrowRain: 45000 } });
    for (let t = 5000; t <= 6000; t += TICK_MS) world.tick(t);
    expect(hits).toHaveLength(1);
  });

  it.each(['whirlwind', 'flurry'] as const)('直接换连接也停止 %s，清除旋转减速并保留冷却', skill => {
    const { world, id, p, m } = skill === 'whirlwind'
      ? setup('adventurer', { mainHand: 'axe_7' }) : setup('archer', { mainHand: 'bow_7' });
    expect(world.useSkill(id, skill, 0)).toBe(true);
    const hp = m.hp;
    const messages: ServerMsg[] = [];
    world.reconnect(id, { send: msg => messages.push(msg) }, 100);
    expect(p.profession.sequence).toBeUndefined();
    expect(p.profession.spin).toBeUndefined();
    expect(messages.find(msg => msg.t === 'skillState')).toMatchObject({
      effects: [], cooldowns: { [skill]: SKILLS[skill].cooldownMs },
    });
    for (const t of [500, 1000, 1500]) world['tickTechnique'](p, t);
    expect(m.hp).toBe(hp);
  });

  it('服药后立刻持弓普攻，保留治疗、消耗和补给冷却', () => {
    const { world, id, p, messages } = setup('archer', { mainHand: 'bow_1' });
    p.bag.slots[1] = { item: 'potion', count: 2 };
    p.hp = 1;
    p.nextPotionAt = 0;
    expect(world.useItem(id, 'potion', 1000)).toBe(true);
    world['playerAttack'](p, 1020);
    expect(messages).toContainEqual(expect.objectContaining({ t: 'heal', id, source: 'potion' }));
    expect(messages).toContainEqual(expect.objectContaining({ t: 'hit', from: id, shot: expect.objectContaining({ bow: true }) }));
    expect(world.useItem(id, 'potion', 1100)).toBe(false);
    expect(world.getPlayer(id)?.items.potion).toBe(1);
    expect(p.hp).toBe(1 + ITEMS.potion.heal!);
  });

  it('持弓连射按实际结算段编号，服务器延迟处理两段时仍各有段号', () => {
    const { world, id, p, messages } = setup('archer', { mainHand: 'bow_7' });
    expect(world.useSkill(id, 'flurry', 0)).toBe(true);
    world['tickTechnique'](p, 810);
    world['tickTechnique'](p, 860);
    const hits = messages.filter(m => m.t === 'hit' && m.from === id);
    expect(hits.map(m => m.t === 'hit' && m.skillFx?.flurryIndex)).toEqual([0, 1, 2]);
    expect(p.focus).toBe(70);
  });

  it('游侠的连射逐次校验目标，后跃中断连射，消耗只结算一次', () => {
    const { world, id, p, m } = setup('archer', { mainHand: 'bow_7' });
    p.focus = 29;
    expect(world.useSkill(id, 'flurry', 0)).toBe(false);
    expect(p.skillCooldowns.flurry).toBeUndefined();
    p.focus = 100;
    expect(world.useSkill(id, 'flurry', 0)).toBe(true);
    const first = m.hp;
    expect(first).toBeLessThan(m.maxHp);
    world['tickTechnique'](p, 400);
    const second = m.hp;
    expect(second).toBeLessThan(first);
    expect(p.focus).toBe(70);
    expect(world.useSkill(id, 'backstep', 401, { x: 1, z: 0 })).toBe(true);
    expect(p.motion!.to.x).toBeLessThan(p.x);
    world['tickTechnique'](p, 800);
    expect(m.hp).toBe(second);
    expect(p.profession.sequence).toBeUndefined();
  });
  it('箭雨在固定落点逐波结算，移出后无伤害', () => {
    const { world, id, p, m } = setup('archer', { mainHand: 'bow_7' });
    expect(world.useSkill(id, 'arrowRain', 0)).toBe(true);
    expect(m.hp).toBe(m.maxHp);
    world['tickTechnique'](p, 750);
    const first = m.hp;
    expect(first).toBeLessThan(m.maxHp);
    m.x += 9;
    world['tickTechnique'](p, 1500);
    expect(m.hp).toBe(first);
  });
  it('盾击要求盾牌，命中普通怪后眩晕，群体嘲讽保留目标上限', () => {
    const empty = setup('knight', { mainHand: 'knight_blade_1' });
    expect(empty.world.useSkill(empty.id, 'shieldBash', 0)).toBe(false);
    expect(empty.messages.at(-1)).toMatchObject({ reason: 'weapon' });
    const { world, id, m } = setup('knight', { mainHand: 'knight_blade_1', offHand: 'shield_1' });
    expect(world.useSkill(id, 'shieldBash', 0)).toBe(true);
    expect(m.stunnedUntil).toBe(1000);
    for (let i = 0; i < 7; i++) world.spawnMonster(81.5, 81.5 + .5 * i, 'demon', 30);
    expect(world.useSkill(id, 'taunt', 500)).toBe(true);
    expect([...world['monstersById'].values()].filter(t => t.tauntBy === id)).toHaveLength(5);
  });
  it('骑士护盾先吸收伤害，不屈意志在倒地及重登后仍遵守 90 秒冷却', () => {
    const { world, id, m, p } = setup('knight', { mainHand: 'knight_blade_1', offHand: 'shield_1' });
    expect(world.useSkill(id, 'pledge', 0)).toBe(true);
    p.hp = 5;
    world['dealDamage'](m, p, 10, 1);
    expect(p.hp).toBe(5);
    expect(p.profession.survivalReady).toBeUndefined();
    world['dealDamage'](m, p, 5000, 10);
    expect(p.hp).toBe(1);
    expect(p.profession.survivalReady).toBe(90010);
    world['dealDamage'](m, p, 5000, 2500);
    expect(p.dead).toBe(true);
    expect(p.profession.survivalReady).toBe(90010);
    world.leave(id);
    const next = world.join('职业验证', { send: () => {} }, 3000, { x: 80.5, z: 80.5 }, 50, {}, null,
      { characterId: 1, classId: 'knight', faction: 'stonewatch', appearance: defaultAppearance('male'), xp: totalXpForLevel(30) });
    const live = world['players'].get(next)!;
    expect(live.profession.survivalReady).toBe(90010);
    expect(live.profession.shields).toBeUndefined();
    world['dealDamage'](m, live, 5000, 4000);
    expect(live.dead).toBe(true);
  });

  it('战士旋风斩三次结算，跨职业技能不能偷用', () => {
    const { world, id, m, p } = setup('adventurer', { mainHand: 'blade_7' });
    expect(world.useSkill(id, 'taunt', 0)).toBe(false);
    expect(world.useSkill(id, 'whirlwind', 0)).toBe(true);
    const first = m.hp;
    for (const t of [500, 1000, 1500]) world['tickTechnique'](p, t);
    expect(first).toBeLessThan(m.maxHp);
    expect(m.maxHp - m.hp).toBe(3 * (m.maxHp - first));
    expect(p.profession.sequence).toBeUndefined();
  });
  it('法师满蓝时不浪费回流，星辰陨落只在读条结束后生效', () => {
    const { world, id, p, m, messages } = setup('mage', { mainHand: 'mage_staff_7' });
    expect(p.mana).toBe(maxMana('mage', 30) + 8);
    expect(world.useSkill(id, 'manaFlow', 0)).toBe(false);
    expect(messages.at(-1)).toMatchObject({ reason: 'manaFull' });
    expect(world.useSkill(id, 'starfall', 0)).toBe(true);
    expect(m.hp).toBe(m.maxHp);
    world.tick(SKILLS.starfall.castMs!);
    expect(m.hp).toBeLessThan(m.maxHp);
    expect(p.mageCast).toBeUndefined();
  });
});

describe('旧角色一次重塑', () => {
  it('按重塑前后的实际生命上限换算血量，新法师获得法杖法力，同职业不补蓝', () => {
    const saved = { x: 50, z: 50, items: {}, weapon: 'blade_1' as const, weaponGem: 'gem_red_1' as const,
      attributes: { strength: 3, dexterity: 0, intelligence: 0, revision: 1 }, xp: totalXpForLevel(10),
      hp: playerMaxHp(10) + 10, profile: { faction: 'stonewatch' as const, appearance: defaultAppearance('male') } };
    const converted = planReshape(saved, 'mage');
    expect(converted).toMatchObject({ equipment: { mainHand: 'mage_staff_1' }, weaponGem: 'gem_red_1',
      hp: playerMaxHp(10, 'mage') + 8, mana: maxMana('mage', 10) + 2 });
    expect(planReshape({ ...saved, hp: 0 }, 'mage').hp).toBe(0);
    expect(planReshape({ ...saved, profile: { ...saved.profile, classId: 'mage' },
      weapon: 'mage_staff_1', mana: 55.25 }, 'mage').mana).toBe(55.25);
  });

  it('转换的装备必须由所选职业穿戴，套装和传奇保持品质，非装备原样保留', () => {
    for (const role of CHARACTER_CLASSES) for (const item of ITEM_IDS) {
      const next = replacement(item, role);
      if (!ITEMS[item].slot) { expect(next).toBe(item); continue; }
      expect(canEquipClass(role, next), item + ' => ' + next).toBe(true);
      if (ITEMS[item].set || ITEMS[item].quality === 'legendary') expect(ITEMS[next].quality).toBe(ITEMS[item].quality);
    }
  });
  it.runIf(process.env.MMO_TEST_DATABASE_URL)('并发确认只写一次历史，满背包的副手及强化待领，仓库、符文和金币不丢失', async () => {
    const connectionString = process.env.MMO_TEST_DATABASE_URL;
    const a = new Client({ connectionString }), b = new Client({ connectionString });
    let accountId: number | undefined;
    try {
      await a.connect();
      await b.connect();
      const name = '重塑验收' + randomUUID().replaceAll('-', '');
      const slots = Array.from({ length: 40 }, () => ({ item: 'potion', count: 20 }));
      const result = await a.query(`WITH owner AS (INSERT INTO accounts(username,password_hash) VALUES ($1,$2) RETURNING id)
        INSERT INTO characters(account_id,name,x,z,faction,appearance,profession_pending,items,bag_slots,equipment,
          equipment_enhance,equipment_affixes,warehouse_slots,warehouse_gold)
        SELECT id,$1,60,60,'stonewatch',$3,true,'{"gold":57}',$4,'{"mainHand":"sword","offHand":"shield_3"}',
        '{"mainHand":2,"offHand":7}','{"mainHand":[{"kind":"critRate","tier":1}]}',
        '[{"item":"shield_1","count":1,"enhance":4}]',31 FROM owner RETURNING id, account_id`,
        [name, randomUUID(), JSON.stringify(defaultAppearance('male')), JSON.stringify(slots)]);
      const id = result.rows[0].id;
      accountId = result.rows[0].account_id;
      const store = new CharacterStore(a), saved = (await store.load(id))!;
      expect(planReshape(saved, 'archer').preview).toMatchObject({ waiting: 1, returned: 1 });
      const confirmed = await Promise.allSettled([confirmReshape(a, id, saved, 'archer'), confirmReshape(b, id, saved, 'archer')]);
      expect(confirmed.filter(r => r.status === 'fulfilled'), JSON.stringify(confirmed)).toHaveLength(1);
      const updated = (await store.load(id))!;
      expect(updated.reshapeVersion).toBeUndefined();
      expect(updated).toMatchObject({ equipment: { mainHand: 'bow_1' }, equipmentEnhance: { mainHand: 2 },
        items: { gold: 57 }, runes: { critRate_1: 1 }, profile: { classId: 'archer' } });
      expect(updated.assets?.bank.slots[0]).toMatchObject({ item: 'bow_1', enhance: 4 });
      expect(updated.assets?.bank.gold).toBe(31);
      const history = await a.query('SELECT original FROM profession_history WHERE character_id=$1', [id]);
      expect(history.rows).toHaveLength(1);
      expect(history.rows[0].original.equipment.offHand).toBe('shield_3');
      // 行囊满时只补发独立符文，保留装备和更新后的行版本。重复处理同一份读档不能多发。
      await a.query(`UPDATE characters SET profession_parcel=profession_parcel || '[{"rune":"critRate_2"}]'::jsonb WHERE id=$1`, [id]);
      const full = (await store.load(id))!;
      const oldVersion = full.parcel!.version;
      await claimParcel(a, id, full);
      expect(full.parcel!.version).not.toBe(oldVersion);
      expect(full.parcel).toEqual((await store.load(id))!.parcel);
      await claimParcel(a, id, full);
      expect(full.runes?.critRate_2).toBe(1);
      await a.query('UPDATE characters SET bag_slots=bag_slots - 0 WHERE id=$1', [id]);
      const next = (await store.load(id))!, concurrent = (await store.load(id))!;
      const claims = await Promise.allSettled([claimParcel(a, id, next), claimParcel(b, id, concurrent)]);
      expect(claims.filter(r => r.status === 'fulfilled')).toHaveLength(1);
      const final = (await store.load(id))!;
      expect(final.runes?.critRate_2).toBe(1);
      expect(final.parcel).toBeUndefined();
      expect(final.slots?.filter(s => s?.item === 'dawn_bow')).toEqual([{ item: 'dawn_bow', count: 1, enhance: 7 }]);
    } finally {
      if (accountId) await a.query('DELETE FROM accounts WHERE id=$1', [accountId]);
      await Promise.all([a.end(), b.end()]);
    }
  });
});
describe('游侠持枪战斗', () => {
  it.each(['powerShot', 'multiShot', 'flurry', 'arrowRain'] as const)('%s 只扣一发和一次专注，整次技能共享星火', skill => {
    const { world, p, id, m, messages } = setup('archer', { mainHand: 'mage_pistol_7' });
    Object.assign(p.firearm, { rounds: 1, charge: 3, chargeUntil: 101 });
    const before = p.focus;
    expect(world.useSkill(id, skill, 100)).toBe(true);
    expect(messages).toContainEqual(expect.objectContaining({ t: 'technique', skill, weapon: 'pistol', overcharge: true }));
    expect(p.firearm).toMatchObject({ rounds: 0, charge: 0, chargeUntil: null });
    for (const t of [500, 850, 900, 1600, 2350, 3100]) world['tickTechnique'](p, t);
    expect(p.firearm.rounds).toBe(0);
    expect(p.focus).toBe(before - SKILLS[skill].focusCost!);
    const [n, power] = { powerShot: [1, 1.5], multiShot: [1, 1.1], flurry: [3, .75], arrowRain: [4, .55] }[skill];
    expect(m.maxHp - m.hp).toBe(n! * Math.round(levelDamage(p.stats.damage, p.level) * power! * 1.22));
    const hits = messages.filter(msg => msg.t === 'hit' && msg.skillFx?.overcharge);
    expect(hits).toHaveLength(n!);
    if (skill === 'flurry') expect(hits.map(msg => msg.t === 'hit' && msg.skillFx?.pistolShot)).toEqual(['primary', 'extra', 'extra']);
    for (const msg of hits) if (msg.t === 'hit') expect(msg.skillFx?.flurryIndex).toBeUndefined();
  });

  it('同一发多重射击按目标区分 PvP 星火加成，副目标只补弹道', () => {
    const { world, p, id, m, messages } = setup('archer', { mainHand: 'mage_pistol_7' });
    const enemy = world.join('对手', { send() {} }, 0, { x: 83.5, z: 80.5 }, undefined, {}, null,
      { characterId: 2, classId: 'archer', faction: 'tidebound', xp: totalXpForLevel(30), appearance: defaultAppearance('male') });
    Object.assign(p.firearm, { rounds: 5, charge: 3, chargeUntil: 8000 });
    expect(world.useSkill(id, 'multiShot', 0)).toBe(true);
    const base = levelDamage(p.stats.damage, p.level) * 1.1;
    expect(p.firearm.rounds).toBe(4);
    expect(m.maxHp - m.hp).toBe(Math.round(base * 1.22));
    const hit = messages.find(msg => msg.t === 'hit' && msg.to === enemy);
    expect(hit).toMatchObject({ damage: Math.round(base * .75 * (1 + .22 * .6)), skillFx: { pistolShot: 'extra' } });
  });

  it('空匣、装填、用药、射程或专注不足均不能收费，也不占用冷却', () => {
    const { world, id, p, m, messages } = setup('archer', { mainHand: 'mage_pistol_4' });
    Object.assign(p.firearm, { charge: 3, chargeUntil: 8000 });
    const reject = (reason: string) => {
      const firearm = { ...p.firearm }, focus = p.focus;
      expect(world.useSkill(id, 'powerShot', 100)).toBe(false);
      expect(messages.at(-1)).toMatchObject({ t: 'skillError', reason });
      expect(p.firearm).toEqual(firearm);
      expect(p.focus).toBe(focus);
      expect(p.skillCooldowns.powerShot).toBeUndefined();
      expect(p.profession.globalUntil).toBeUndefined();
    };
    reject('ammo');
    p.firearm.reloadUntil = 2000;
    reject('reloading');
    p.firearm.reloadUntil = null;
    p.firearm.rounds = 8;
    p.firearmBlockedUntil = 800;
    reject('busy');
    p.firearmBlockedUntil = 0;
    m.x += 13;
    reject('range');
    m.x -= 13;
    p.focus = 0;
    reject('focus');
  });

  it.each(['flurry', 'arrowRain'] as const)('%s 切换同款主手立即取消余段，不能借用新装备属性或返还消耗', skill => {
    const { world, id, p, m } = setup('archer', { mainHand: 'mage_pistol_7' });
    Object.assign(p.firearm, { rounds: 8, charge: 3, chargeUntil: 8000 });
    p.bag.slots[1] = { item: 'mage_pistol_7', count: 1, enhance: 10 };
    expect(world.useSkill(id, skill, 0)).toBe(true);
    const hp = m.hp;
    // 拒绝的换装不应中断正在施放的技能。
    expect(world.equip(id, 'mage_pistol_6', 1)).toBe(false);
    expect(p.profession.sequence?.sparkBonus).toBe(.22);
    expect(world.equip(id, 'mage_pistol_7', 1)).toBe(true);
    expect(p.equipmentEnhance.mainHand).toBe(10);
    expect(p.profession.sequence).toBeUndefined();
    for (const t of [400, 750, 800, 1500, 2250, 3000]) world['tickTechnique'](p, t);
    expect(m.hp).toBe(hp);
    expect(p.focus).toBe(100 - SKILLS[skill].focusCost!);
    expect(p.firearm).toMatchObject({ rounds: 7, charge: 0 });
    expect(p.skillCooldowns[skill]).toBe(SKILLS[skill].cooldownMs);
  });

  it('连射间隙卸下并重新装备原主手，不能复活未结算的段数', () => {
    const { world, id, p, m } = setup('archer', { mainHand: 'mage_pistol_7' });
    p.firearm.rounds = 8;
    expect(world.useSkill(id, 'flurry', 0)).toBe(true);
    const hp = m.hp;
    expect(world.unequip(id, 'mainHand', 'mage_pistol_7')).toBe(true);
    expect(world.equip(id, 'mage_pistol_7')).toBe(true);
    world['tickTechnique'](p, 400);
    expect(m.hp).toBe(hp);
    expect(p.profession.sequence).toBeUndefined();
  });

  it('满包法师从指定格换上同款法杖，强化与符文跟随原件，重登保持一致', () => {
    const { world, id, p } = setup('mage', { mainHand: 'mage_staff_7' });
    p.equipmentEnhance.mainHand = 1;
    p.equipmentAffixes.mainHand = [{ kind: 'critRate', tier: 1 }];
    const first = { item: 'mage_staff_7', count: 1, enhance: 1 } as const;
    p.bag.slots = Array.from({ length: BAG_SIZE }, () => ({ ...first }));
    const next = { item: 'mage_staff_7', count: 1, enhance: 10, affixes: [{ kind: 'lifesteal', tier: 2 }] } as const;
    p.bag.slots[27] = next;
    expect(world.equip(id, next.item, 27)).toBe(true);
    const saved = world.getSaveState(id)!;
    expect(saved.slots[27]).toEqual({ ...first, affixes: [{ kind: 'critRate', tier: 1 }] });
    expect(saved.slots[0]).toEqual(first);
    expect(saved.equipmentAffixes.mainHand).toEqual(next.affixes);
    expect(saved.equipmentEnhance.mainHand).toBe(10);
    const copy = world.join('重读', { send() {} }, 0, undefined, saved.hp, saved.items, null, {
      ...saved, characterId: 2, classId: 'mage', faction: 'stonewatch', appearance: defaultAppearance('male'),
    });
    expect(world.getSaveState(copy)).toMatchObject({ slots: saved.slots, equipment: saved.equipment,
      equipmentEnhance: saved.equipmentEnhance, equipmentAffixes: saved.equipmentAffixes });
  });

  it('同款换装只在存档确认后回执一次，重放和迟到请求不会换回旧装备', () => {
    const messages: ServerMsg[] = [];
    const commits: (() => void)[] = [];
    const world = new World(emptyMap(256), () => .99, {
      save() {},
      transfer(_characterId, _state, _change, confirm) { commits.push(() => confirm('equip', 1)); },
    });
    const item = 'mage_staff_1';
    const id = world.join('穿戴确认', { send: msg => messages.push(msg) }, 0, undefined, undefined, {}, null, {
      characterId: 1, classId: 'mage', faction: 'stonewatch', appearance: defaultAppearance('male'),
      equipment: { mainHand: item }, equipmentEnhance: { mainHand: 1 }, slots: [{ item, count: 1, enhance: 10 }],
    });
    messages.length = 0;
    expect(world.equip(id, item, 0, 2)).toBe(true);
    expect(world.equip(id, item, 0, 2)).toBe(false);
    expect(world.equip(id, item, 0, 3)).toBe(false);
    expect(messages).toEqual([{ t: 'equipError', requestId: 3, reason: 'busy' }]);
    expect(commits).toHaveLength(1);
    commits.shift()!();
    expect(world.equip(id, item, 0, 2)).toBe(false);
    expect(world.equip(id, item, 0, 1)).toBe(false);
    expect(world.getSaveState(id)).toMatchObject({ equipmentEnhance: { mainHand: 10 }, slots: [{ item, enhance: 1 }] });
    world.sortInventory(id);
    const updates = messages.filter(m => m.t === 'inv');
    expect(updates.map(m => m.equipRequestId)).toEqual([2, undefined]);
    expect(updates[0]?.equipmentEnhance?.mainHand).toBe(10);
    expect(world.equip(id, item, 1, 4)).toBe(false);
    expect(messages.at(-1)).toEqual({ t: 'equipError', requestId: 4, reason: 'unavailable' });

    // 切换连接时，原连接的存档仍应生效，但不把旧请求号带给新客户端。
    expect(world.equip(id, item, 0, 5)).toBe(true);
    const next: ServerMsg[] = [];
    world.reconnect(id, { send: msg => next.push(msg) }, 1);
    commits.shift()!();
    expect(next.filter(m => m.t === 'inv').at(-1)?.equipmentEnhance?.mainHand).toBe(1);
    expect(next.some(m => m.t === 'inv' && m.equipRequestId !== undefined)).toBe(false);
    expect(world.equip(id, item, 0, 1)).toBe(true);
    commits.shift()!();
    expect(next.filter(m => m.t === 'inv').at(-1)?.equipRequestId).toBe(1);
  });

  it('标记与后跃不扣弹，不触发过载', () => {
    const { world, p, id } = setup('archer', { mainHand: 'mage_pistol_3' });
    Object.assign(p.firearm, { rounds: 0, charge: 3, chargeUntil: 8000 });
    expect(world.useSkill(id, 'mark', 0)).toBe(true);
    expect(world.useSkill(id, 'backstep', 500, { x: 1, z: 0 })).toBe(true);
    expect(p.firearm).toMatchObject({ charge: 3, rounds: 0 });
  });

  it.each(['pistol_7', 'mage_pistol_7', 'bow_7'] as const)('%s 普攻命中恢复专注，仅魔铳积攒星火', mainHand => {
    const { world, p, m } = setup('archer', { mainHand });
    p.focus = 0;
    p.firearm.rounds = 8;
    for (const t of [0, 1000, 2000, 3000]) world['playerAttack'](p, t);
    expect(m.hp).toBeLessThan(m.maxHp);
    expect(p.focus).toBe(24);
    expect(p.firearm.rounds).toBe(mainHand === 'bow_7' ? 8 : 4);
    expect(p.firearm.charge).toBe(mainHand === 'mage_pistol_7' ? 3 : 0);
    if (mainHand !== 'mage_pistol_7') return;
    expect(p.firearm.chargeUntil).toBe(11000);
    expect(world.reload(p.id, 4000)).toBe(true);
    world['updateFirearm'](p, 5500);
    expect(p.firearm).toMatchObject({ rounds: 8, charge: 3, reloadUntil: null });
    world['updateFirearm'](p, 11000);
    expect(p.firearm).toMatchObject({ charge: 0, chargeUntil: null });
  });

  it('两个模拟步之间手动命中，8 秒边界从一层重新计算', () => {
    const { world, id, p } = setup('archer', { mainHand: 'mage_pistol_4' });
    Object.assign(p.firearm, { rounds: 8, charge: 2, chargeUntil: 8000 });
    world.attackInput(id, true, 8000);
    expect(p.firearm).toMatchObject({ charge: 1, chargeUntil: 16000, rounds: 7 });
  });

  it('过期星火即使未轮到刷新也不能增伤，切换主手与重连都清空', () => {
    const { world, id, p, messages } = setup('archer', { mainHand: 'apprentice_pistol' });
    Object.assign(p.firearm, { rounds: 8, charge: 3, chargeUntil: 100 });
    expect(world.useSkill(id, 'powerShot', 100)).toBe(true);
    expect(messages.find(msg => msg.t === 'technique')).not.toHaveProperty('overcharge');
    expect(p.firearm).toMatchObject({ charge: 0, chargeUntil: null });
    Object.assign(p.firearm, { charge: 3, chargeUntil: 9000 });
    world.disconnect(id, 2100);
    expect(p.firearm.charge).toBe(0);
    world.reconnect(id, { send: msg => messages.push(msg) }, 2200);
    expect(messages.filter(msg => msg.t === 'firearmState').at(-1)).toMatchObject({ charge: 0, chargeUntil: null });
    Object.assign(p.firearm, { charge: 2, chargeUntil: 9000 });
    expect(world.unequip(id, 'mainHand', 'apprentice_pistol')).toBe(true);
    expect(p.firearm.charge).toBe(0);
  });
});
