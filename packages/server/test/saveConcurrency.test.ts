import { setImmediate } from 'node:timers/promises';
import { describe, expect, it, vi } from 'vitest';
import { CharacterStore } from '../src/characters';
import type { LootTransfer } from '../src/pvpLoot';

const state = { x: 1, z: 2, hp: 70, mana: 31.5, items: { gold: 1 }, weapon: null };
const inventory = { kind: 'inventory' } as const;
const receipt = { rows: [{ settled_at: 123 }] };

function gate() {
  let release!: () => void;
  const wait = new Promise<void>(resolve => { release = resolve; });
  return { wait, release };
}

describe('背包事务有界并行', () => {
  it.each([[undefined, 4], [1, 1], [0, 1], [20, 8]] as const)('并发配置 %s 最多占用 %i 个名额', async (limit, expected) => {
    const pause = gate();
    let active = 0, peak = 0;
    const store = new CharacterStore({ async query() {
      peak = Math.max(peak, ++active);
      await pause.wait;
      active--;
      return receipt;
    } }, limit);
    for (let id = 1; id <= 12; id++) store.queueLoot(id, state, inventory, () => {});
    const writing = store.flush();
    expect(active).toBe(expected);
    expect(store.pendingLootCount).toBe(12);
    expect(store.transferQueue.read().count).toBe(expected);
    pause.release();
    await writing;
    expect(peak).toBe(expected);
    expect(store.pendingCount).toBe(0);
    expect(store.transferQueue.read().count).toBe(12);
    expect(store.transferWait.read().count).toBe(12);
    expect(store.transferWrite.read().count).toBe(12);
  });

  it('派发计时包含同角色的前序等待和失败重试，写入按次、确认按成功计时', async () => {
    let now = 0, calls = 0;
    const clock = vi.spyOn(performance, 'now').mockImplementation(() => now);
    try {
      const store = new CharacterStore({ async query() {
        now += 5;
        if (++calls === 2) throw new Error('写入失败');
        return receipt;
      } });
      for (let i = 0; i < 2; i++) store.queueLoot(1, state, inventory, () => {});
      now = 10;
      await expect(store.flush()).rejects.toThrow('写入失败');
      now = 40;
      await store.flush();
      expect(store.transferQueue.histogram()).toEqual([[10, 1], [15, 1], [40, 1]]);
      expect(store.transferWrite.histogram()).toEqual([[5, 3]]);
      expect(store.transferWait.histogram()).toEqual([[15, 1], [45, 1]]);
    } finally {
      clock.mockRestore();
    }
  });

  it('同角色按序确认，空出的名额先让给其他角色，迟到的确认不清新快照或重试凭据', async () => {
    const slow = gate(), started: number[] = [], done: number[] = [], tokens: unknown[] = [];
    let protectedIds: unknown[] = [];
    const store = new CharacterStore({ async query(sql, params) {
      if (sql.startsWith('WITH expired')) { protectedIds = params[2] as unknown[]; return { rows: [] }; }
      if (sql.startsWith('SELECT')) return { rows: [state] };
      started.push(Number(params[2]));
      tokens.push(params[0]);
      if (params[1] === 1) await slow.wait;
      return receipt;
    } }, 2);
    for (const [id, x] of [[1, 11], [1, 12], [2, 21], [2, 22], [3, 31]]) {
      store.queueLoot(id, { ...state, x }, inventory, () => done.push(x));
    }
    const writing = store.flush();
    await setImmediate();
    expect(started).toEqual([11, 21, 31, 22]);
    expect(done).toEqual([21, 31, 22]);
    store.queueLoot(1, { ...state, x: 13 }, inventory, () => done.push(13));
    await store.pruneExpiredLoot(123);
    expect(protectedIds).toHaveLength(3);
    expect(protectedIds[0]).toBe(tokens[0]);
    slow.release();
    await writing;
    expect(done).toEqual([21, 31, 22, 11, 12]);
    expect(store.pendingLootCount).toBe(1);
    expect(await store.load(1)).toMatchObject({ x: 13 });
    await store.flush();
    expect(done.at(-1)).toBe(13);
    expect(tokens.slice(-2)).toEqual(protectedIds.slice(1));
  });

  it('连接异常立即停止派发，等在途成功后才重试；下线快照不越过未知提交', async () => {
    const slow = gate(), attempts: unknown[][] = [], done: number[] = [];
    const store = new CharacterStore({ async query(sql, params) {
      if (!sql.startsWith('WITH reserved')) {
        expect(params[0]).toEqual([1]);
        expect(params[1]).toEqual([91]);
        done.push(99);
        return { rows: [] };
      }
      attempts.push(params);
      if (attempts.length === 1) throw Object.assign(new Error('连接中断'), { code: '08006' });
      if (params[1] === 2) await slow.wait;
      return receipt;
    } }, 2);
    for (const id of [1, 2, 3]) store.queueLoot(id, state, inventory, () => done.push(id));
    const failure = expect(store.flush()).rejects.toThrow('连接中断');
    store.markDirty(1, { ...state, x: 91 });
    const retry = store.flush();
    await setImmediate();
    expect(attempts).toHaveLength(2);
    expect(done).toEqual([]);
    expect(store.pendingLootCount).toBe(3);
    slow.release();
    await failure;
    await retry;
    expect(attempts.map(row => row[1])).toEqual([1, 2, 1, 3]);
    expect(attempts[2]).toEqual(attempts[0]);
    expect(done).toEqual([2, 1, 3, 99]);
    expect(store.transferWrite.read().count).toBe(4);
    expect(store.transferWait.read().count).toBe(3);
    expect(store.saveStats.failedFlushes).toBe(1);
  });

  it('坏行阻挡本角色后续操作和周期存档；下一轮入队的事务不会饿死其他角色的普通存档', async () => {
    let invalid = true;
    const writes: number[] = [];
    const store = new CharacterStore({ async query(sql, params) {
      if (!sql.startsWith('WITH reserved')) {
        writes.push(...params[0] as number[]);
        return { rows: [] };
      }
      writes.push(Number(params[2]));
      if (params[2] === 11 && invalid) throw Object.assign(new Error('坏行'), { code: '23514' });
      return receipt;
    } });
    for (const x of [11, 12]) store.queueLoot(1, { ...state, x }, inventory, () => {});
    store.queueLoot(2, { ...state, x: 21 }, inventory, () => {
      store.queueLoot(2, { ...state, x: 22 }, inventory, () => {});
      store.markDirty(2, state);
    });
    store.markVitals(1, state);
    store.markVitals(3, state);
    await expect(store.flush()).rejects.toThrow('坏行');
    expect(writes).toEqual([11, 21, 3]);
    expect(store.pendingLootCount).toBe(3);
    invalid = false;
    await store.flush();
    expect(writes).toEqual([11, 21, 3, 11, 22, 12, 2, 1]);
    expect(store.pendingCount).toBe(0);
  });

  it('军功、退装和宝箱串行，冲突撤销后续背包；只有普通事务省去共享表写入', async () => {
    const calls: number[] = [], done: number[] = [];
    const store = new CharacterStore({ async query(sql, params) {
      const id = Number(params[1]);
      expect(done).toEqual(calls);
      calls.push(id);
      expect(sql).toContain('ON CONFLICT (id) DO NOTHING');
      expect(sql).toContain('FROM pvp_loot_transfers WHERE id = $1');
      if (id === 1 || id === 5) {
        expect(sql).not.toMatch(/pvp_drops|military_events|world_chests|dragon_rewards|apply_relic_change/);
        expect(sql).toContain('FROM reserved WHERE characters.id = $2');
        expect(params[28]).toBe(31.5);
        const placeholders = new Set([...sql.matchAll(/\$(\d+)/g)].map(m => Number(m[1])));
        expect(placeholders).toEqual(new Set(params.map((_, i) => i + 1)));
      } else {
        expect(sql).toContain('INSERT INTO military_events');
        expect(sql).toContain('profession_parcel || $35');
      }
      return id === 4 ? { rows: [] } : receipt;
    } });
    const queue = (id: number, transfer: LootTransfer) => store.queueLoot(id, state, transfer, () => done.push(id));
    queue(1, inventory);
    queue(2, { kind: 'inventory', military: [{
      id: 2, faction: 'stonewatch', name: '乙', week: '本周', source: 'weekly', at: 10, points: 1,
    }] });
    queue(3, { kind: 'inventory', returnedGear: [{ item: 'sword', count: 1 }] });
    queue(4, { kind: 'chest', worldKey: '河谷', objectId: '宝箱', generation: 0, cooldownMs: 10, stacks: [] });
    queue(5, inventory);
    queue(4, inventory);
    store.onChestConflict = id => done.push(id);
    await store.flush();
    expect(done).toEqual([1, 2, 3, 4, 5]);
    expect(store.pendingCount).toBe(0);
  });

  it('关服排空确认回调新产生的奖励，写入失败时保留原凭据并向上报告', async () => {
    const attempts: unknown[] = [];
    const store = new CharacterStore({ async query(_sql, params) {
      attempts.push(params[0]);
      if (attempts.length === 2) throw new Error('连接中断');
      return receipt;
    } });
    let paid = 0;
    store.queueLoot(1, state, inventory, () => {
      store.queueLoot(1, state, inventory, () => { paid++; });
    });
    await expect(store.flushOnShutdown()).rejects.toThrow('连接中断');
    expect(store.pendingLootCount).toBe(1);
    expect(paid).toBe(0);
    await store.flushOnShutdown();
    expect(attempts[1]).toBe(attempts[2]);
    expect(store.pendingCount).toBe(0);
    expect(paid).toBe(1);
  });

  it('读档期间只因本角色的确认重读，其他角色并发提交不影响重登', async () => {
    const pause = gate(), reads = [0, 0, 0];
    const store = new CharacterStore({ async query(sql, params) {
      if (!sql.startsWith('SELECT')) return receipt;
      const x = ++reads[Number(params[0])];
      await pause.wait;
      return { rows: [{ ...state, x }] };
    } });
    const first = store.load(1), other = store.load(2);
    store.queueLoot(1, { ...state, x: 2 }, inventory, () => {});
    store.queueLoot(3, state, inventory, () => {});
    await store.flush();
    pause.release();
    expect((await first)?.x).toBe(2);
    expect((await other)?.x).toBe(1);
    expect(reads).toEqual([0, 2, 1]);
  });
});
