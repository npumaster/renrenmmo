import { describe, expect, it } from 'vitest';
import { defaultAppearance, emptyMap, totalXpForLevel } from '@mmo/shared';
import type { ServerMsg } from '@mmo/shared';
import { CharacterStore } from '../src/characters';
import { World } from '../src/world';

const state = { x: 60, z: 62, hp: 100, mana: 94.5, items: { gold: 1 }, weapon: null };
const invalid = (code = '22P02') => Object.assign(new Error('数据校验失败'), { code });

describe('存档失败隔离', () => {
  it.each([['mage_staff_1', 94.5], ['mage_staff_2', 94.75], ['mage_staff_4', 95.25]] as const)(
    '%s 回蓝后拾取写入失败，战士仍能消耗徽记，法师确认后恢复施法', async (mainHand, mana) => {
      const attempts: unknown[][] = [];
      let failing = true;
      const store = new CharacterStore({ async query(sql, args) {
        expect(sql).toMatch(/^WITH reserved/);
        if (args[1] === 1) {
          attempts.push(args);
          if (failing) throw invalid();
        }
        return { rows: [{ settled_at: 1000 }] };
      } });
      const world = new World(emptyMap(256), () => .5, {
        save: (id, save) => store.markDirty(id, save),
        transfer: (id, save, action, done) => store.queueLoot(id, save, action, done),
      });
      const messages: ServerMsg[] = [];
      const profile = { faction: 'stonewatch' as const, xp: totalXpForLevel(15), appearance: defaultAppearance('female') };
      const mage = world.join('法师', { send: m => messages.push(m) }, 0, { x: 80, z: 80 }, 100, {}, null,
        { ...profile, characterId: 1, classId: 'mage', equipment: { mainHand }, mana: 92 });
      const fighter = world.join('战士', { send() {} }, 0, { x: 85, z: 80 }, 100, {}, null,
        { ...profile, characterId: 2, classId: 'adventurer', xp:totalXpForLevel(30), equipment:{mainHand:'blade_1'} });
      world.spawnMonster(86,80);
      messages.length = 0;
      world['players'].get(mage)!.lastCombatAt = 0;
      world.spawnDrop('gold', 1, 80, 80, 0);
      world.spawnDrop('battle_sigil', 1, 85, 80, 0);
      world.tick(1000);
      expect(world.getVitals(mage)?.mana).toBe(mana);
      expect(store.pendingLootCount).toBe(2);
      await expect(store.flush()).rejects.toThrow('数据校验失败');
      expect(store.pendingLootCount).toBe(1);
      expect(world.useSkill(fighter, 'whirlwind', 1100)).toBe(true);
      expect(world.useSkill(mage, 'arcaneShield', 1100)).toBe(false);
      expect(messages.at(-1)).toMatchObject({ reason: 'busy', busyReason: 'saving' });
      await expect(store.flush()).rejects.toThrow('数据校验失败');
      expect(world.getPlayer(fighter)!.items.battle_sigil).toBeUndefined();
      expect(world.useSkill(mage, 'arcaneShield', 6000)).toBe(false);
      expect(messages.at(-1)).toMatchObject({ reason: 'busy', busyReason: 'delayed' });
      expect(messages.some(m => m.t === 'inv')).toBe(false);
      expect(store.saveStats.failedFlushes).toBe(2);
      failing = false;
      await store.flush();
      expect(attempts[0][28]).toBe(mana);
      expect(attempts).toEqual([attempts[0], attempts[0], attempts[0]]);
      expect(messages.filter(m => m.t === 'inv')).toHaveLength(1);
      expect(world.useSkill(mage, 'arcaneShield', 6001)).toBe(true);
      expect(world.getSaveState(mage)?.mana).toBe(mana - 25);
      expect(store.saveStats).toMatchObject({ failingForMs: 0, oldestPendingTransferMs: 0 });
      expect(store.pendingCount).toBe(0);
    });

  it('同角色与同一掉落堆的依赖向后传递，普通快照不能越过未确认的事务', async () => {
    let failing = true;
    const writes: string[] = [];
    const store = new CharacterStore({ async query(sql, args) {
      if (sql.startsWith('WITH reserved')) {
        if (args[1] === 1 && failing) throw invalid();
        return { rows: [{ settled_at: 1 }] };
      }
      writes.push('快照' + args[0]);
      return { rows: [] };
    } });
    const pickup = { kind: 'pickup' as const, key: '同一堆', before: 2, count: 1 };
    store.queueLoot(1, state, { kind: 'inventory' }, () => writes.push('背包1'));
    store.queueLoot(1, state, pickup, () => writes.push('拾取1'));
    store.queueLoot(2, state, { ...pickup, before: 1 }, () => writes.push('拾取2'));
    store.queueLoot(2, state, { kind: 'inventory' }, () => writes.push('背包2'));
    store.queueLoot(3, state, { ...pickup, key: '另一堆' }, () => writes.push('拾取3'));
    store.markDirty(1, state);
    store.markVitals(2, state);
    store.markDirty(3, state);
    store.markVitals(4, state);
    await expect(store.flush()).rejects.toThrow();
    expect(writes).toEqual(['拾取3', '快照3', '快照4']);
    expect(store.pendingLootCount).toBe(4);
    failing = false;
    await store.flush();
    expect(writes.slice(3)).toEqual(['背包1', '拾取1', '拾取2', '背包2', '快照1', '快照2']);
    expect(store.pendingCount).toBe(0);
  });

  it.each(['markDirty', 'markVitals'] as const)('%s 只重试失败行，保留后来的状态', async mark => {
    const saved: number[] = [];
    const store = new CharacterStore({ async query(_sql, params) {
      if ((params[3] as number[]).includes(-1)) throw invalid('23514');
      saved.push(...params[0] as number[]);
      return { rows: [] };
    } });
    for (const id of [1, 2, 3]) store[mark](id, { ...state, hp: id === 2 ? -1 : 100 });
    await expect(store.flush()).rejects.toThrow();
    expect(saved).toEqual([1, 3]);
    expect(store.pendingCount).toBe(1);
    store[mark](2, state);
    await store.flush();
    expect(saved).toEqual([1, 3, 2]);
    expect(store.pendingCount).toBe(0);
  });

  it('单连接写入遇到连接异常停止本轮，不能把未确认的提交当作单行拒绝', async () => {
    let attempts = 0;
    const store = new CharacterStore({ async query() { attempts++; throw invalid('08006'); } }, 1);
    for (const id of [1, 2]) store.queueLoot(id, state, { kind: 'inventory' }, () => {});
    await expect(store.flush()).rejects.toThrow();
    expect(attempts).toBe(1);
    expect(store.pendingLootCount).toBe(2);
  });

  it('完整存档失败期间的旧定期存档，不能覆盖重试前更新的位置和法力', async () => {
    const writes: unknown[][] = [];
    const store = new CharacterStore({ async query(_sql, params) {
      writes.push(params);
      if (writes.length === 1) throw invalid();
      return { rows: [] };
    } });
    store.markDirty(1, state);
    const first = store.flush();
    store.markVitals(1, { ...state, x: 61, mana: 94.75 });
    await expect(first).rejects.toThrow();
    store.markVitals(1, { ...state, x: 62, mana: 95.25 });
    await store.flush();
    expect(writes).toHaveLength(2);
    expect(writes[1][1]).toEqual([62]);
    expect(writes[1][12]).toEqual([95.25]);
  });

  it('遗迹轮次、巨龙击杀与领奖不能越序，独立角色可继续保存', async () => {
    let failing = true;
    const confirmed: string[] = [];
    const store = new CharacterStore({ async query(sql) {
      if (failing && (sql.startsWith('WITH advanced') || sql.startsWith('SELECT apply_relic_change'))) throw invalid();
      return { rows: [{ settled_at: 1 }] };
    } });
    const change = { key: '北一桥', before: 0, stock: 3, guard: false, nextRefill: 1000 };
    store.queueRelic(change, () => confirmed.push('遗迹'));
    store.queueLoot(1, state, { kind: 'relic', change: { ...change, before: 1 } }, () => confirmed.push('交付'));
    const dragon = { worldKey: '南一桥', encounter: 1 };
    store.queueDragonBattle({ ...dragon, defeatedAt: 1, rewards: [], candidates: [], contributors: [],
      equipment: 'blade_5', equipmentAffixes: [], ownerCharacterId: null, mageDrop: null,
      drop: { ownerId: 2, x: 1, z: 1, item: 'blade_5', count: 1 } }, () => confirmed.push('巨龙'));
    store.queueLoot(2, state, { ...dragon, kind: 'dragon', stacks: [] }, () => confirmed.push('领奖'));
    store.queueLoot(3, state, { kind: 'inventory' }, () => confirmed.push('拾取'));
    await expect(store.flush()).rejects.toThrow();
    expect(confirmed).toEqual(['拾取']);
    failing = false;
    await store.flush();
    expect(confirmed).toEqual(['拾取', '遗迹', '交付', '巨龙', '领奖']);
  });
});
