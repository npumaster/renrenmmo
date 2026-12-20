import { describe, expect, it, vi } from 'vitest';
import { randomUUID } from 'node:crypto';
import { Client } from 'pg';
import { defaultAppearance, bridgeById, villagePosition, DROP_LIFETIME_MS, generateMap, isWalkable, maxMana, playerMaxHp, readQuestState, SPAWN_RADIUS, Terrain, totalXpForLevel } from '@mmo/shared';
import type { Inventory, ItemId, ServerMsg } from '@mmo/shared';
import { CharacterStore, spawnFromSave } from '../src/characters';
import type { CharacterState, Queryable, SavedCharacter } from '../src/characters';
import { World } from '../src/world';

/** 库里的一行。items 是 jsonb 解析之后的值，可能是任何形状；weapon 是一段文字或者空。 */
interface Row {
  x: number;
  z: number;
  hp: number | null;
  items: unknown;
  weapon?: string | null;
  bag_slots?: unknown;
  profession_parcel?: unknown[];
  profession_pending?: boolean;
  row_version?: string;
}

/**
 * 内存里的假数据库，只认 CharacterStore 用到的两条语句。
 * 可以让下一次写入失败，或者把查询卡住，用来排出特定的先后顺序。
 */
class FakeDb implements Queryable {
  /** null 表示这个角色还没进过游戏（位置是空的）。 */
  readonly rows = new Map<number, Row | null>();
  updates = 0;
  failNextUpdate = false;
  /** 设置后，下一条语句会等到 release 被调用才真正执行。 */
  private gate: Promise<void> | null = null;
  private openGate: () => void = () => {};

  holdNext(): void {
    this.gate = new Promise((resolve) => (this.openGate = resolve));
  }

  release(): void {
    this.openGate();
  }

  async query(text: string, params: unknown[]): Promise<{ rows: Record<string, unknown>[] }> {
    if (text.startsWith('SELECT')) {
      // 和真实数据库一样：结果是语句执行那一刻的数据，之后才返回给调用方。
      const row = this.rows.get(params[0] as number);
      const result =
        row === undefined
          ? []
          : [
              {
                ...row,
                x: row?.x ?? null,
                z: row?.z ?? null,
                hp: row?.hp ?? null,
                items: row?.items ?? {},
                weapon: row?.weapon ?? null,
              },
            ];
      await this.wait();
      return { rows: result };
    }
    await this.wait();
    if (this.failNextUpdate) {
      this.failNextUpdate = false;
      throw new Error('connection lost');
    }
    const [ids, xs, zs, hps, items, weapons] = params as [
      number[],
      number[],
      number[],
      number[],
      string[],
      (string | null)[],
    ];
    ids.forEach((id, i) => {
      // 背包是按 JSON 文本传进来的，库里存的是解析之后的值。
      const previous = this.rows.get(id);
      if (previous === undefined) return;
      const row: Row = { ...previous, x: xs[i], z: zs[i], hp: hps[i], items: JSON.parse(items[i]) };
      if (previous?.row_version !== undefined) {
        row.bag_slots = JSON.parse((params[7] as string[])[i]);
        row.row_version = String(Number(previous.row_version) + 1);
      }
      // 空手的行不带 weapon，这样只关心位置、血量和背包的断言不用每次都写上它。
      if (weapons[i] !== null) row.weapon = weapons[i];
      else delete row.weapon;
      this.rows.set(id, row);
    });
    this.updates++;
    return { rows: [] };
  }

  private async wait(): Promise<void> {
    const gate = this.gate;
    this.gate = null;
    await gate;
  }
}

function state(x: number, z: number, hp: number, items: Inventory = {}, weapon: ItemId | null = null): CharacterState {
  return { x, z, hp, items, weapon, mana: 0 };
}

function saved(
  x: number,
  z: number,
  hp: number | null,
  items: Inventory = {},
  weapon: ItemId | null = null,
): SavedCharacter {
  return { x, z, hp, items, weapon, mana: 0, xp: 0, quests: readQuestState(undefined, 1) };
}

function setup() {
  const db = new FakeDb();
  db.rows.set(1, null);
  db.rows.set(2, { x: 10, z: 20, hp: 80, items: {} });
  db.rows.set(3, { x: 1, z: 2, hp: null, items: {} });
  db.rows.set(4, { x: 5, z: 6, hp: 50, items: { gold: 12, potion: 2 } });
  return { db, store: new CharacterStore(db) };
}

describe('spawnFromSave', () => {
  const walkable = () => true;

  it('没有存档时位置和血量都交给世界决定', () => {
    expect(spawnFromSave(null, walkable)).toEqual({});
  });

  it('有存档时回到原来的位置和血量', () => {
    expect(spawnFromSave(saved(10, 20, 37), walkable)).toEqual({ spawn: { x: 10, z: 20 }, hp: 37 });
  });

  it('存档里没有血量时只恢复位置', () => {
    expect(spawnFromSave(saved(10, 20, null), walkable)).toEqual({ spawn: { x: 10, z: 20 }, hp: undefined });
  });

  it('下线时是死亡状态，再上线时在出生点满血复活', () => {
    expect(spawnFromSave(saved(10, 20, 0), walkable)).toEqual({});
  });

  it('存的位置不可走时只保留血量', () => {
    expect(spawnFromSave(saved(10, 20, 37), () => false)).toEqual({ spawn: undefined, hp: 37 });
  });

  it('旧存档落在河里时回村，落在桥上时继续原地游玩', () => {
    const map = generateMap(20261127);
    const world = new World(map, () => 0.5);
    const water = map.terrain.findIndex((surface) => surface === Terrain.Water);
    const wall = map.obstacles.find((obstacle) => obstacle.kind === 'wall')!;
    const bridge = bridgeById(map, 'middle')!;
    const home = villagePosition(map.size, 'stonewatch');
    const conn = { send() {} };
    const positions = [
      { x: water % map.size + 0.5, z: Math.floor(water / map.size) + 0.5, resumes: false },
      { x: wall.x + 0.5, z: wall.z + 0.5, resumes: false },
      { x: bridge.x + bridge.w / 2, z: bridge.z + bridge.d / 2, resumes: true },
    ];
    for (const { x, z, resumes } of positions) {
      const previous: SavedCharacter = { x, z, hp: 37, items: { potion: 2, gold: 12 }, weapon: 'sword' };
      const { spawn, hp } = spawnFromSave(previous, (a, b) => isWalkable(map, a, b));
      const player = world.getPlayer(world.join('旧角色', conn, 0, spawn, hp, previous.items, previous.weapon))!;
      expect(player).toMatchObject({ hp: 37, items: previous.items, weapon: 'sword' });
      if (resumes) expect(player).toMatchObject({ x, z });
      else expect(Math.hypot(player.x - home.x, player.z - home.z)).toBeLessThanOrEqual(SPAWN_RADIUS);
    }
  });
});

describe('CharacterStore', () => {
  it('经验与任务会和普通存档、幂等掉落交易一起写入', async () => {
    const batchParams: unknown[][] = [];
    const transferParams: unknown[][] = [];
    const db: Queryable = {
      async query(sql, params) {
        if (sql.startsWith('WITH reserved')) {
          transferParams.push(params);
          return { rows: [{ settled_at: 1234 }] };
        }
        batchParams.push(params);
        return { rows: [] };
      },
    };
    const store = new CharacterStore(db);
    const quests = readQuestState({
      storyChapter: 2, storyCount: 3, contractRevisions: [0, 1, 0, 0, 0], contractVariants: [0, 1, 0, 0, 0],
      active: [{ slot: 1, offerId: 7, count: 3 }],
    }, 2);
    store.markDirty(1, { ...state(5, 6, 90), xp: 777, quests });
    await store.flush();
    expect((batchParams[0][9] as number[])[0]).toBe(777);
    expect(JSON.parse((batchParams[0][10] as string[])[0])).toEqual(quests);

    store.queueLoot(1, { ...state(7, 8, 80), xp: 888, quests }, { kind: 'inventory' }, () => {});
    await store.flush();
    expect(transferParams[0][14]).toBe(888);
    expect(JSON.parse(transferParams[0][15] as string)).toEqual(quests);
  });

  it('备用委托选择与已接进度在存档副本及重新读取后保持一致', async () => {
    let row: Record<string, unknown> = { ...state(5, 6, 90) };
    const db: Queryable = { async query(sql, params) {
      if (sql.startsWith('SELECT')) return { rows: [row] };
      row = { ...row, xp: (params[9] as number[])[0], quests: JSON.parse((params[10] as string[])[0]) };
      return { rows: [] };
    } };
    const store = new CharacterStore(db);
    const quests = readQuestState({ contractRevisions: [0, 1, 0, 0, 0], contractVariants: [0, 1, 0, 0, 0],
      active: [{ slot: 1, offerId: 7, count: 3 }] }, 15);
    const expected = structuredClone(quests);
    store.markDirty(1, { ...state(5, 6, 90), quests });
    quests.contractVariants[1] = 0;
    quests.active[0].count = 9;
    expect((await store.load(1))?.quests).toEqual(expected);
    await store.flush();
    expect((await new CharacterStore(db).load(1))?.quests).toEqual(expected);
  });

  it('下线批次的法力、专注和宝石按角色对齐，周期状态不能改写已冻结的经验与任务', async () => {
    const writes: unknown[][] = [];
    const store = new CharacterStore({ async query(_sql, params) {
      writes.push(params);
      return { rows: [] };
    } });
    const quests = readQuestState({ xpRemainder: 123 }, 1);
    store.markDirty(8, { ...state(1, 2, 70), xp: 9, quests, focus: 0, mana: 12.5, weaponGem: 'gem_blue_2' });
    store.markDirty(3, { ...state(3, 4, 60), mana: undefined, xp: -1 });
    const latest = { ...state(5, 6, 50), xp: 20, quests: readQuestState(undefined, 1), mana: 13.75 };
    store.markVitals(8, latest);
    await store.flushOnShutdown();
    expect(writes).toHaveLength(1);
    const [params] = writes;
    expect(params[0]).toEqual([8, 3]);
    expect(params[1]).toEqual([5, 3]);
    expect(params[9]).toEqual([9, 0]);
    expect(JSON.parse((params[10] as string[])[0])).toEqual(quests);
    expect(params[12]).toEqual([13.75, 0]);
    expect(params[15]).toEqual([0, 100]);
    expect(params[16]).toEqual(['gem_blue_2', null]);
  });

  it('下线快照等到北京时间周一零点才写入时仍刷新周悬赏', async () => {
    const clock = vi.spyOn(Date, 'now').mockReturnValue(Date.parse('2026-12-20T23:59:59+08:00'));
    try {
      const quests = readQuestState(undefined, 1);
      const store = new CharacterStore({ async query(_sql, params) {
        const saved = JSON.parse((params[10] as string[])[0]);
        expect(saved.weekly.week).toBe('2026-12-21');
        expect(saved).toEqual(readQuestState(quests, 1));
        return { rows: [] };
      } });
      store.markDirty(1, { ...state(1, 2, 70), quests });
      clock.mockReturnValue(Date.parse('2026-12-21T00:00:00+08:00'));
      await store.flush();
    } finally {
      clock.mockRestore();
    }
  });

  it('读档与周期存档都按永久点、穿戴和主手宝石保留有效生命与小数法力', async () => {
    const hp = playerMaxHp(10, 'mage') + 6, mana = maxMana('mage', 10) + 12;
    const row = { ...state(5, 6, hp), xp: totalXpForLevel(10), class_id: 'mage', mana: mana - .25,
      strength_points: 2, dexterity_points: 0, intelligence_points: 3, attribute_revision: 1,
      equipment: { mainHand: 'mage_staff_1', chest: 'cloth_chest_1' }, weapon_gem: 'gem_blue_2' };
    const store = new CharacterStore({ async query() { return { rows: [row] }; } });
    expect(await store.load(1)).toMatchObject({ hp, mana: mana - .25, weaponGem: 'gem_blue_2',
      attributes: { strength: 2, dexterity: 0, intelligence: 3, revision: 1 } });
    store.markVitals(1, { x: 6, z: 7, hp: hp + 50, mana: mana + 50 });
    expect(await store.load(1)).toMatchObject({ hp, mana, x: 6, z: 7 });
  });

  it('未写回的状态仍从数据库取得已确认的阵营与造型，保留旧版发型', async () => {
    const appearance = { model: 'female', body: 'superhero', hair: 'retired-hairstyle' };
    const row = { ...state(5, 6, 100), faction: 'stonewatch', appearance };
    const store = new CharacterStore({ async query() { return { rows: [row] }; } });
    const profile = { faction: 'stonewatch', appearance };
    expect(await store.load(1)).toMatchObject({ profile, hp: 100 });
    store.markDirty(1, state(8, 9, 50, { gold: 7 }));
    expect(await store.load(1)).toMatchObject({ profile, x: 8, z: 9, hp: 50, items: { gold: 7 } });
  });

  it('清理过期战利品时保护尚待确认的拾取和交易凭据', async () => {
    const batches: unknown[][] = [];
    const confirmedIds: string[] = [];
    const store = new CharacterStore({
      async query(sql, params) {
        if (sql.startsWith('WITH reserved')) return { rows: [{ settled_at: 20 }] };
        batches.push(params);
        return { rows: [] };
      },
    });
    const confirm = (id: string) => { confirmedIds.push(id); };
    store.queueLoot(1, state(7, 10, 72, { gold: 1 }), { kind: 'pickup', key: '旧掉落', before: 1, count: 1 }, confirm);
    store.queueLoot(2, state(8, 10, 0), { kind: 'death', stacks: [] }, confirm);
    await store.pruneExpiredLoot(DROP_LIFETIME_MS + 35);
    await store.flush();
    await store.pruneExpiredLoot(DROP_LIFETIME_MS + 40);
    expect(confirmedIds).toHaveLength(2);
    expect(batches).toEqual([[DROP_LIFETIME_MS + 35, ['旧掉落'], confirmedIds], [DROP_LIFETIME_MS + 40, [], []]]);
  });

  it('分开计量等候取批、本批派发、写库和回调，原确认时长不含回调执行', async () => {
    let now = 100;
    const clock = vi.spyOn(performance, 'now').mockImplementation(() => now);
    try {
      const store = new CharacterStore({ async query() {
        now += 7;
        return { rows: [{ settled_at: 20 }] };
      } });
      for (let i = 0; i < 2; i++) store.queueLoot(1, state(6, 10, 75), { kind: 'inventory' }, () => { now += 3; });
      now += 15;
      await store.flush();
      expect(store.transferBatchWait.histogram()).toEqual([[15, 2]]);
      expect(store.transferDispatch.histogram()).toEqual([[0, 1], [10, 1]]);
      expect(store.transferQueue.histogram()).toEqual([[15, 1], [25, 1]]);
      expect(store.transferWrite.histogram()).toEqual([[7, 2]]);
      expect(store.transferWait.histogram()).toEqual([[22, 1], [32, 1]]);
      expect(store.transferConfirm.histogram()).toEqual([[3, 2]]);
    } finally { clock.mockRestore(); }
  });

  it('战利品交易结果丢失后，用同一标识重试，再写入较新的普通存档', async () => {
    const transferIds: unknown[] = [];
    const saves: unknown[] = [];
    const store = new CharacterStore({
      async query(sql, params) {
        if (sql.startsWith('WITH reserved')) {
          transferIds.push(params[0]);
          if (transferIds.length === 1) throw new Error('提交后连接断开');
          return { rows: [{ settled_at: 20 }] };
        }
        saves.push(params[1]);
        return { rows: [] };
      },
    });
    let confirmations = 0;
    store.markDirty(1, state(6, 10, 72, { gold: 9 }, 'sword'));
    store.queueLoot(1, state(7, 10, 0), { kind: 'death', stacks: [] }, () => { confirmations++; });
    store.markDirty(1, state(9, 10, 100));
    await expect(store.flush()).rejects.toThrow('提交后连接断开');
    expect(store.transferWrite.read().count).toBe(1);
    expect(store.transferConfirm.read().count).toBe(0);
    expect(saves).toEqual([]);
    expect(confirmations).toBe(0);
    await store.flush();
    expect(transferIds).toEqual([transferIds[0], transferIds[0]]);
    expect(saves).toEqual([[9]]);
    expect(confirmations).toBe(1);
    expect(store.pendingCount).toBe(0);
  });

  it('区分没进过游戏的角色、有存档的角色和不存在的角色', async () => {
    const { store } = setup();
    expect(await store.load(1)).toBeNull();
    expect(await store.load(2)).toEqual(saved(10, 20, 80));
    expect(await store.load(99)).toBeUndefined();
  });

  it('加血量这一列之前存的角色，读出来血量是 null', async () => {
    const { store } = setup();
    expect(await store.load(3)).toEqual(saved(1, 2, null));
  });

  it('flush 把记下的位置和血量批量写进库，同一个角色只保留最新的', async () => {
    const { db, store } = setup();
    store.markDirty(1, state(1, 1, 100));
    store.markDirty(1, state(5, 6, 90));
    store.markDirty(2, state(7, 8, 3));
    expect(store.pendingCount).toBe(2);
    await store.flush();
    expect(db.updates).toBe(1);
    expect(db.rows.get(1)).toEqual({ x: 5, z: 6, hp: 90, items: {} });
    expect(db.rows.get(2)).toEqual({ x: 7, z: 8, hp: 3, items: {} });
    expect(store.pendingCount).toBe(0);
  });

  it('没有待写的数据时 flush 不访问数据库', async () => {
    const { db, store } = setup();
    await store.flush();
    expect(db.updates).toBe(0);
  });

  it('还没写进库的位置在读取时优先于库里的旧值', async () => {
    const { store } = setup();
    store.markDirty(2, state(30, 40, 55));
    expect(await store.load(2)).toEqual(saved(30, 40, 55));
  });

  it('待领角色在下线写入期间重登，读到最后一份行囊和写完后的行版本', async () => {
    const { db, store } = setup();
    const gear = { item: 'mil_knight_4_head', count: 1, enhance: 8 };
    db.rows.set(2, { ...state(10, 20, 80), profession_parcel: [gear], row_version: '31' });
    store.markDirty(2, state(30, 40, 55, { sword: 40 }));
    db.holdNext();
    const writing = store.flush();
    store.markDirty(2, state(31, 41, 55, { sword: 39 }, 'sword'));
    const loading = store.load(2, { canClaimParcel: () => true, flush: () => store.flush() });
    // 让读取先返回旧数据，再放行被暂停的写入。
    await new Promise(resolve => setImmediate(resolve));
    db.release();
    await writing;
    expect(await loading).toMatchObject({
      x: 31, z: 41, items: { sword: 39 }, weapon: 'sword', parcel: { items: [gear], version: '33' },
    });
    expect(store.pendingCount).toBe(0);
  });

  it('下线写入失败时保留行囊和待领物品，恢复后重登再补领', async () => {
    const { db, store } = setup();
    const parcel = [{ item: 'mil_knight_4_head', count: 1 }];
    db.rows.set(2, { ...state(10, 20, 80), profession_parcel: parcel, row_version: '41' });
    store.markDirty(2, state(31, 41, 55, { sword: 39 }));
    db.failNextUpdate = true;
    // 和服务器的定时存档一样，写入失败由存档层记录并安排重试。
    const entry = { canClaimParcel: () => true, flush: () => store.flush().catch(() => {}) };
    await expect(store.load(2, entry)).rejects.toThrow('存档');
    expect(store.pendingCount).toBe(1);
    expect(db.rows.get(2)).toMatchObject({ row_version: '41', profession_parcel: parcel });
    expect(await store.load(2, entry)).toMatchObject({
      items: { sword: 39 }, parcel: { items: parcel, version: '42' },
    });
    expect(store.pendingCount).toBe(0);
  });

  it('读档期间刚写入退装凭据，随后又有下线存档时不会错过待领物品', async () => {
    const { db, store } = setup();
    const parcel = [{ item: 'mil_knight_4_head', count: 1 }];
    db.holdNext();
    const loading = store.load(2, { canClaimParcel: () => true, flush: () => store.flush() });
    // 查询拿到了没有待领物品的旧行，返回前退装已落库，随后角色下线。
    store.markDirty(2, state(30, 40, 55));
    await store.flush();
    db.rows.set(2, { ...db.rows.get(2)!, profession_parcel: parcel, row_version: '45' });
    store.markDirty(2, state(31, 41, 55, { sword: 39 }));
    db.release();
    expect(await loading).toMatchObject({
      items: { sword: 39 }, parcel: { items: parcel, version: '46' },
    });
    expect(store.pendingCount).toBe(0);
  });

  it('原实体重连、无待领物品或等待职业重塑时不提前写回存档', async () => {
    const { db, store } = setup();
    const parcel = [{ item: 'mil_knight_4_head', count: 1 }];
    const row = { ...state(10, 20, 80), profession_parcel: parcel, row_version: '51' };
    db.rows.set(2, row);
    db.rows.set(3, { ...row, profession_parcel: [] });
    db.rows.set(4, { ...row, profession_pending: true });
    for (const id of [2, 3, 4]) {
      store.markDirty(id, state(30, 40, 55));
      const loaded = await store.load(id, { canClaimParcel: () => id !== 2, flush: () => store.flush() });
      expect(loaded?.parcel).toBeUndefined();
    }
    expect(db.updates).toBe(0);
    expect(store.pendingCount).toBe(3);
  });

  it('写库进行中读取，拿到的也是正在写的新位置', async () => {
    const { db, store } = setup();
    store.markDirty(2, state(30, 40, 55));
    db.holdNext();
    const flushing = store.flush();
    expect(await store.load(2)).toEqual(saved(30, 40, 55));
    db.release();
    await flushing;
    expect(await store.load(2)).toEqual(saved(30, 40, 55));
  });

  it('读取期间刚好有一批写完时会重读，不会拿到写入前的旧值', async () => {
    const { db, store } = setup();
    db.holdNext();
    const loading = store.load(2); // 已经读到旧值 (10, 20)，但结果还没返回
    store.markDirty(2, state(30, 40, 55));
    await store.flush();
    db.release();
    expect(await loading).toEqual(saved(30, 40, 55));
  });

  it('写库失败时抛出错误并保留数据，下次 flush 重试', async () => {
    const { db, store } = setup();
    store.markDirty(2, state(30, 40, 55, { gold: 9 }));
    db.failNextUpdate = true;
    await expect(store.flush()).rejects.toThrow('connection lost');
    expect(store.pendingCount).toBe(1);
    expect(db.rows.get(2)).toEqual({ x: 10, z: 20, hp: 80, items: {} });
    expect(await store.load(2)).toEqual(saved(30, 40, 55, { gold: 9 }));

    await store.flush();
    expect(db.rows.get(2)).toEqual({ x: 30, z: 40, hp: 55, items: { gold: 9 } });
    expect(store.pendingCount).toBe(0);
  });

  it('写库失败期间有更新的位置时，重试写的是更新的那个', async () => {
    const { db, store } = setup();
    store.markDirty(2, state(30, 40, 55));
    db.failNextUpdate = true;
    db.holdNext();
    const failing = store.flush();
    store.markDirty(2, state(50, 60, 0));
    db.release();
    await expect(failing).rejects.toThrow();

    await store.flush();
    expect(db.rows.get(2)).toEqual({ x: 50, z: 60, hp: 0, items: {} });
  });

  it('同时调用多次 flush 时按顺序写，后记下的位置不会被先写的覆盖', async () => {
    const { db, store } = setup();
    store.markDirty(2, state(30, 40, 55));
    db.holdNext();
    const first = store.flush();
    store.markDirty(2, state(50, 60, 0));
    const second = store.flush();
    db.release();
    await Promise.all([first, second]);
    expect(db.updates).toBe(2);
    expect(db.rows.get(2)).toEqual({ x: 50, z: 60, hp: 0, items: {} });
  });
});

describe('CharacterStore 的背包', () => {
  it('读出存档里的背包', async () => {
    const { store } = setup();
    expect(await store.load(4)).toEqual(saved(5, 6, 50, { gold: 12, potion: 2 }));
  });

  it('背包和位置、血量在同一批里写进库', async () => {
    const { db, store } = setup();
    store.markDirty(2, state(7, 8, 60, { gold: 30, potion: 1 }));
    store.markDirty(4, state(5, 6, 50, {}));
    await store.flush();
    expect(db.updates).toBe(1);
    expect(db.rows.get(2)).toEqual({ x: 7, z: 8, hp: 60, items: { gold: 30, potion: 1 } });
    expect(db.rows.get(4)).toEqual({ x: 5, z: 6, hp: 50, items: {} });
    expect(await store.load(2)).toEqual(saved(7, 8, 60, { gold: 30, potion: 1 }));
  });

  it('记下之后再改原来的背包对象，不影响要写的内容', async () => {
    const { db, store } = setup();
    const items: Inventory = { gold: 5 };
    store.markDirty(2, state(7, 8, 60, items));
    items.gold = 999;
    await store.flush();
    expect(db.rows.get(2)!.items).toEqual({ gold: 5 });
  });

  it('库里的背包有不认识的物品或不合法的数量时，只留下合法的部分', async () => {
    const { db, store } = setup();
    db.rows.set(5, { x: 1, z: 1, hp: 10, items: { gold: 7.9, potion: -3, wand: 1, __proto__: 4 } });
    db.rows.set(6, { x: 1, z: 1, hp: 10, items: { gold: '12', potion: 1e12 } });
    db.rows.set(7, { x: 1, z: 1, hp: 10, items: 'broken' });
    expect((await store.load(5))!.items).toEqual({ gold: 7 });
    expect((await store.load(6))!.items).toEqual({ potion: 20 });
    expect((await store.load(7))!.items).toEqual({});
  });
});

describe('CharacterStore 的武器', () => {
  it('手里的武器和背包一起写进库，再读出来还是它', async () => {
    const { db, store } = setup();
    store.markDirty(2, state(7, 8, 60, { gold: 3 }, 'sword'));
    await store.flush();
    expect(db.rows.get(2)).toEqual({ x: 7, z: 8, hp: 60, items: { gold: 3 }, weapon: 'sword' });
    expect(await store.load(2)).toEqual(saved(7, 8, 60, { gold: 3 }, 'sword'));
  });

  it('收起武器之后，库里的武器变回空', async () => {
    const { db, store } = setup();
    db.rows.set(5, { x: 1, z: 1, hp: 10, items: {}, weapon: 'sword' });
    expect((await store.load(5))!.weapon).toBe('sword');
    store.markDirty(5, state(1, 1, 10, { sword: 1 }, null));
    // 还没写进库时，读到的也是空手。
    expect(await store.load(5)).toEqual(saved(1, 1, 10, { sword: 1 }, null));
    await store.flush();
    expect(db.rows.get(5)).toEqual({ x: 1, z: 1, hp: 10, items: { sword: 1 } });
    expect((await store.load(5))!.weapon).toBeNull();
  });

  it('加武器这一列之前存的角色，读出来是空手', async () => {
    const { store } = setup();
    expect((await store.load(4))!.weapon).toBeNull();
  });

  it('库里的武器不是物品表里的武器时，当作空手', async () => {
    const { db, store } = setup();
    db.rows.set(5, { x: 1, z: 1, hp: 10, items: {}, weapon: 'wand' });
    db.rows.set(6, { x: 1, z: 1, hp: 10, items: {}, weapon: 'potion' });
    db.rows.set(7, { x: 1, z: 1, hp: 10, items: {}, weapon: '' });
    for (const id of [5, 6, 7]) expect((await store.load(id))!.weapon).toBeNull();
  });
});

describe('格子、装备与旧角色', () => {
  it.runIf(process.env.MMO_TEST_DATABASE_URL)('写入成功后丢失回执，新连接仍能读取装备，重试不会重复扣除物品', async () => {
    const connectionString = process.env.MMO_TEST_DATABASE_URL;
    const writer = new Client({ connectionString }), reader = new Client({ connectionString });
    const name = '存档验收' + randomUUID().replaceAll('-', '');
    let accountId: number | undefined;
    try {
      await writer.connect();
      await reader.connect();
      const created = await writer.query(
        `WITH a AS (INSERT INTO accounts (username, password_hash) VALUES ($1, $2) RETURNING id)
         INSERT INTO characters (account_id, name, x, z) SELECT id, $1, 60, 60 FROM a RETURNING id, account_id`,
        [name, randomUUID()]);
      const characterId = created.rows[0].id;
      accountId = created.rows[0].account_id;
      let loseAck = true, confirmations = 0;
      const store = new CharacterStore({ async query(sql, params) {
        const result = await writer.query(sql, params);
        if (loseAck) { loseAck = false; throw new Error('模拟回执丢失'); }
        return result;
      } });
      const quests = readQuestState({ storyVersion: 1, storyAccepted: true }, 1);
      quests.xpRemainder = 375;
      store.queueLoot(characterId, { ...state(61, 62, 83, { gold: 9, potion: 1 }, 'sword'), xp: 11, quests },
        { kind: 'inventory' }, () => { confirmations++; });
      await expect(store.flush()).rejects.toThrow('模拟回执丢失');
      expect(confirmations).toBe(0);
      const next = new CharacterStore(reader);
      expect(await next.load(characterId)).toMatchObject({
        x: 61, items: { gold: 9, potion: 1 }, equipment: { mainHand: 'sword' },
        xp: 11, quests: { xpRemainder: 375, rewardVersion: 1, legacyStory: 0 },
      });
      store.markVitals(characterId, { x: 63, z: 64, hp: 79 });
      await store.flush();
      expect(confirmations).toBe(1);
      expect((await reader.query('SELECT id FROM pvp_loot_transfers WHERE character_id=$1', [characterId])).rowCount).toBe(1);
      expect(await next.load(characterId)).toMatchObject({
        x: 63, z: 64, hp: 79, items: { gold: 9, potion: 1 }, equipment: { mainHand: 'sword' },
        xp: 11, quests: { xpRemainder: 375, rewardVersion: 1, legacyStory: 0 },
      });
    } finally {
      try {
        if (accountId !== undefined) await writer.query('DELETE FROM accounts WHERE id=$1 AND username=$2', [accountId, name]);
      } finally { await Promise.allSettled([writer.end(), reader.end()]); }
    }
  });

  it('普通装备写错后沿用同一凭据，重连只看到已确认的装备，位置批次只写位置与血量', async () => {
    const ids: unknown[] = [], writes: string[] = [];
    const store = new CharacterStore({ async query(sql, params) {
      if (sql.startsWith('WITH reserved')) {
        ids.push(params[0]);
        if (ids.length === 1) throw new Error('连接中断');
        return { rows: [{ settled_at: 500 }] };
      }
      writes.push(sql);
      return { rows: [] };
    } });
    const w = new World(generateMap(20261127), () => 0.5, {
      save: (id, s) => store.markDirty(id, s),
      transfer: (id, s, change, cb) => store.queueLoot(id, s, change, cb),
    });
    const spawn = { x: 60.5, z: 60.5 };
    const heard: ServerMsg[] = [];
    const conn = { send: (m: ServerMsg) => heard.push(m) };
    const id = w.join('旅人', conn, 0, spawn, 80, { sword: 1 }, null, { characterId: 1, faction: 'stonewatch', appearance: defaultAppearance('male'), classId:'knight' });
    heard.length = 0;
    expect(w.equip(id, 'sword')).toBe(true);
    await expect(store.flush()).rejects.toThrow('连接中断');
    w.disconnect(id); w.reconnect(id, conn, 100);
    const entered = heard.flatMap(m => m.t === 'enter' ? m.entities : []).find(e => e.id === id);
    expect(entered).toBeDefined();
    expect(entered).not.toHaveProperty('equipment');
    expect(heard.some(m => m.t === 'inv' || m.t === 'equipment')).toBe(false);
    store.markVitals(id, { x: 61, z: 62, hp: 78 });
    await store.flush();
    expect(ids).toEqual([ids[0], ids[0]]);
    expect(heard.filter(m => m.t === 'inv')).toMatchObject([{ equipment: { mainHand: 'sword' } }]);
    expect(heard.filter(m => m.t === 'equipment')).toHaveLength(1);
    expect(writes).toHaveLength(1);
    expect(writes[0]).not.toMatch(/equipment|bag_slots|weapon|items/);
    expect(store.pendingCount).toBe(0);
  });

  it('旧剑与已穿戴的主手各自保留，重试写入时冻结空格、堆叠与所有装备', async () => {
    let writes: unknown[] | undefined;
    let fail = true;
    const legacy = { x: 4, z: 7, hp: 85, items: { gold: 28, potion: 20, sword: 5 }, weapon: 'sword' };
    const db: Queryable = { async query(sql, args) {
      if (sql.startsWith('SELECT')) return { rows: [legacy] };
      if (fail) { fail = false; throw new Error('模拟掉线'); }
      writes = args;
      return { rows: [] };
    } };
    const store = new CharacterStore(db);
    const saved = await store.load(9);
    expect(saved).toMatchObject(legacy);
    const world = new World(generateMap(20261127));
    const id = world.join('旅人', { send() {} }, 0, { x: 4, z: 7 }, 85, saved!.items, saved!.weapon);
    const current = world.getPlayer(id)!;
    expect(current.slots.map(s => s?.count)).toEqual([20, 1, 1, 1, 1, 1]);
    expect(current.equipment).toEqual({ mainHand: 'sword' });
    current.slots[3] = null;
    current.equipment.chest = 'leather_chest_2';
    current.items.sword = 4;
    store.markDirty(9, current);
    current.slots[0]!.count = 4;
    delete current.equipment.chest;
    await expect(store.flush()).rejects.toThrow('模拟掉线');
    await store.flush();
    expect(JSON.parse((writes![7] as string[])[0]).map((s: {count:number}|null) => s?.count)).toEqual([20,1,1,undefined,1,1]);
    expect(JSON.parse((writes![8] as string[])[0])).toEqual({ mainHand: 'sword', chest: 'leather_chest_2' });
  });
});
