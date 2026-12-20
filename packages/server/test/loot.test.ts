import { describe, expect, it } from 'vitest';
import {
  bagTotals, DROP_LIFETIME_MS,
  defaultAppearance,
  DROP_PICKUP_DELAY_MS,
  emptyMap,
  EQUIPMENT_DROP_POOLS,
  GOLD_DROP_MAX,
  GOLD_DROP_MIN,
  ITEM_IDS, runeId,
  ITEMS,
  LOOT_RESERVE_MS,
  MAP_LAYOUT_VERSION,
  GAME_PROTOCOL_VERSION,
  MONSTER_RESPAWN_MAX_MS,
  PARTY_LOOT_PRIORITY_MS,
  PICKUP_RADIUS,
  PLAYER_MAX_HP,
  PLAYER_RESPAWN_MS,
  POTION_COOLDOWN_MS,
  POTION_HEAL,
  REGEN_DELAY_MS,
  SWORD_DROP_CHANCE,
  TICK_MS,
} from '@mmo/shared';
import type { DropInfo, Inventory, ServerMsg } from '@mmo/shared';
import { World } from '../src/world';
import type { Connection } from '../src/world';

class FakeConn implements Connection {
  readonly messages: ServerMsg[] = [];
  send(msg: ServerMsg): void {
    this.messages.push(msg);
  }
  take(): ServerMsg[] {
    return this.messages.splice(0);
  }
}

/** 带时钟的世界，方便按 tick 或按毫秒推进。 */
class Sim {
  now = 0;
  constructor(readonly world: World) {}

  tick(n = 1): void {
    for (let i = 0; i < n; i++) {
      this.now += TICK_MS;
      this.world.tick(this.now);
    }
  }

  runMs(ms: number): void {
    this.tick(Math.round(ms / TICK_MS));
  }

  runUntil(condition: () => boolean, maxMs: number): boolean {
    const deadline = this.now + maxMs;
    while (this.now < deadline) {
      if (condition()) return true;
      this.tick();
    }
    return condition();
  }
}

/** 依次返回给定的值，用完之后一直返回最后一个。 */
function sequence(...values: number[]): () => number {
  let i = 0;
  return () => values[Math.min(i++, values.length - 1)];
}

function enteredDrops(msgs: ServerMsg[]): DropInfo[] {
  return msgs.flatMap((m) => (m.t === 'enter' ? m.entities.filter((e) => e.kind === 'drop') : []));
}

function leftIds(msgs: ServerMsg[]): number[] {
  return msgs.flatMap((m) => (m.t === 'leave' ? m.ids : []));
}

function inventories(msgs: ServerMsg[]): Inventory[] {
  return msgs.flatMap((m) => (m.t === 'inv' ? [bagTotals(m)] : []));
}

function snapIds(msgs: ServerMsg[]): number[] {
  return msgs.flatMap((m) => (m.t === 'snap' ? m.entities.map((e) => e[0]) : []));
}

// 这些测试都放在离地图中心的安全区很远的地方。

describe('怪物掉落', () => {
  /** 玩家站在怪物东边一个单位的地方把它打死。怪物贴着玩家，不会移动。 */
  function killMonster(lootRandom: () => number, blockedCells: [number, number][] = []) {
    const map = emptyMap(256);
    for (const [cx, cz] of blockedCells) map.blocked[cz * 256 + cx] = 1;
    const world = new World(map, lootRandom, undefined, undefined, Math.random, () => 0, () => 1);
    const sim = new Sim(world);
    const monsterId = world.spawnMonster(100.5, 100.5);
    const conn = new FakeConn();
    const playerId = world.join('a', conn, 0, { x: 101.5, z: 100.5 });
    world.setTarget(playerId, monsterId);
    expect(sim.runUntil(() => world.getMonster(monsterId)!.dead, 10000)).toBe(true);
    return { world, sim, monsterId, playerId, conn };
  }

  it('怪物死后在尸体旁边掉一堆金币，看得到的玩家收到 enter', () => {
    // 依次是：金币数量、方向、距离、是否掉药水、是否掉剑（序列用完后一直是最后一个数）。
    // 方向 0.5 是正西，玩家在东边够不着。
    const { world, sim, conn } = killMonster(sequence(0.999, 0.5, 0.5, 0.9));
    const drops = enteredDrops(conn.take());
    expect(drops).toEqual([{ id: expect.any(Number), kind: 'drop', x: 99.65, z: 100.5, item: 'gold', count: GOLD_DROP_MAX }]);
    expect(world.dropCount).toBe(1);
    expect(world.stats.dropped).toBe(1);

    // 地上的物品不出现在快照里。
    sim.tick(4);
    const msgs = conn.take();
    expect(snapIds(msgs).length).toBeGreaterThan(0);
    expect(snapIds(msgs)).not.toContain(drops[0].id);
  });

  it('金币数量在上下限之间', () => {
    const least = killMonster(sequence(0, 0.5, 0.5, 0.9));
    expect(enteredDrops(least.conn.take())[0].count).toBe(GOLD_DROP_MIN);
    const most = killMonster(sequence(0.999999, 0.5, 0.5, 0.9));
    expect(enteredDrops(most.conn.take())[0].count).toBe(GOLD_DROP_MAX);
  });

  it('运气好时还会掉一瓶药水，落在尸体的另一侧', () => {
    const { world, conn } = killMonster(sequence(0, 0.5, 0.5, 0.1, 0.5));
    const drops = enteredDrops(conn.take());
    expect(drops).toEqual([
      { id: expect.any(Number), kind: 'drop', x: 99.65, z: 100.5, item: 'gold', count: GOLD_DROP_MIN },
      { id: expect.any(Number), kind: 'drop', x: 101.35, z: 100.5, item: 'potion', count: 1 },
    ]);
    expect(world.dropCount).toBe(2);
  });

  it('运气很好时掉一把剑，落在和金币、药水都不同的方向上；掉落不带词条', () => {
    // 依次是：金币数量、方向、金币的距离、是否掉药水、药水的距离、是否掉剑、剑的距离。
    const { world, conn } = killMonster(sequence(0, 0.5, 0.5, 0.1, 0.5, SWORD_DROP_CHANCE - 0.001, 0.5));
    expect(enteredDrops(conn.take())).toEqual([
      { id: expect.any(Number), kind: 'drop', x: 99.65, z: 100.5, item: 'gold', count: GOLD_DROP_MIN },
      { id: expect.any(Number), kind: 'drop', x: 101.35, z: 100.5, item: 'potion', count: 1 },
      { id: expect.any(Number), kind: 'drop', x: 100.5, z: 99.65, item: 'sword', count: 1 },
    ]);
    expect(world.dropCount).toBe(3);
  });

  it('掉不掉剑和掉不掉药水互不影响；刚好等于概率时不掉', () => {
    const swordOnly = killMonster(sequence(0, 0.5, 0.5, 0.9, 0, 0.5));
    expect(enteredDrops(swordOnly.conn.take()).map((d) => d.item)).toEqual(['gold', 'sword']);
    const unlucky = killMonster(sequence(0, 0.5, 0.5, 0.9, SWORD_DROP_CHANCE, 0.9));
    expect(enteredDrops(unlucky.conn.take()).map((d) => d.item)).toEqual(['gold']);
  });

  it('本来要落在墙里时，改成落在尸体的位置', () => {
    // 怪物西边的格子 (99, 100) 是墙。
    const { conn } = killMonster(sequence(0, 0.5, 0.5, 0.9), [[99, 100]]);
    expect(enteredDrops(conn.take())).toEqual([
      { id: expect.any(Number), kind: 'drop', x: 100.5, z: 100.5, item: 'gold', count: GOLD_DROP_MIN },
    ]);
  });

  it('散落坐标取到两位小数后跨进墙内时，回退到可走的尸体位置并能拾取', () => {
    const map = emptyMap(256);
    map.blocked[100 * map.size + 101] = 1;
    // 朝正东 0.50301 米，原始 x = 100.99801，保留两位小数就进了 101 格。
    const world = new World(map, sequence(.9, 0, .0043, .99));
    const conn = new FakeConn();
    const player = world.join('a', conn, 0, { x: 100.5, z: 100.5 });
    const id = world.spawnMonster(100.495, 100.5);
    world['dropLoot'](world['monsters'].find(m => m.id === id)!, 0);
    const [gold] = enteredDrops(conn.take());
    expect(gold).toMatchObject({ x: 100.5, z: 100.5, item: 'gold' });
    expect(world.moveTo(player, gold.x, gold.z)).toBe(true);
    new Sim(world).runMs(DROP_PICKUP_DELAY_MS + TICK_MS);
    expect(world.getPlayer(player)!.items.gold).toBe(gold.count);
  });

  it('贴墙的尸体回退点取整后会越过墙角时，站在原地就能拾取', () => {
    const map = emptyMap(256);
    // 正东和正南都是墙。斜对面的 (101, 101) 可走，但不能从尸体处直接穿过去。
    map.blocked[100 * map.size + 101] = 1;
    map.blocked[101 * map.size + 100] = 1;
    const point = { x: 100.999, z: 100.999 };
    const world = new World(map, sequence(.99, 0, .01, .99));
    const sim = new Sim(world);
    const monster = world.spawnMonster(point.x, point.z);
    const conn = new FakeConn();
    const player = world.join('a', conn, 0, point);
    world.setTarget(player, monster);
    expect(sim.runUntil(() => world.getMonster(monster)!.dead, 10000)).toBe(true);
    const [drop] = enteredDrops(conn.take());
    expect(drop).toMatchObject({ ...point, item: 'gold' });
    sim.runMs(DROP_PICKUP_DELAY_MS - TICK_MS);
    expect(world.getPlayer(player)!.items.gold ?? 0).toBe(0);
    sim.tick();
    expect(world.getPlayer(player)).toMatchObject({ ...point, items: { gold: drop.count } });
    expect(leftIds(conn.take())).toContain(drop.id);
  });

  it('怪物重生后再被打死，会再掉一次', () => {
    // 每次死亡依次读取金币、方向、距离、药水、剑、杂物池、徽记，最后是装备档位与法力药水；这里两次都设为不掉。
    const { world, sim, monsterId, playerId } = killMonster(sequence(0, 0.5, 0.5, 0.9, 0.9, 0.9, 0.9, 0.9, 0.9,
      0, 0.5, 0.5, 0.9, 0.9, 0.9, 0.9, 0.9, 0.9));
    expect(sim.runUntil(() => !world.getMonster(monsterId)!.dead, MONSTER_RESPAWN_MAX_MS + 1000)).toBe(true);
    const respawned = world.getMonster(monsterId)!;
    world.moveTo(playerId, respawned.x, respawned.z);
    world.setTarget(playerId, monsterId);
    expect(sim.runUntil(() => world.getMonster(monsterId)!.dead, 30000)).toBe(true);
    expect(world.stats.dropped).toBe(2);
    // 第一轮掉落在 60 秒后已过期，不能因为怪物重生重新发布旧战利品。
    expect(world.dropCount).toBe(1);
  });

  it('装备按怪物等级分档：低级怪只掉低阶装备，高级怪不掉青铜剑和低阶装备', () => {
    const dropped = (kind: 'wolf' | 'demon', level: number) => {
      const world = new World(emptyMap(256), () => 0);
      const id = world.spawnMonster(100.5, 100.5, kind, level);
      world['dropLoot'](world['monsters'].find((m) => m.id === id)!, 0);
      return [...world['drops'].values()].map((drop) => drop.item);
    };
    const inTier = (items: readonly string[], tier: keyof typeof EQUIPMENT_DROP_POOLS) =>
      items.some((item) => EQUIPMENT_DROP_POOLS[tier].includes(item as never));

    const low = dropped('wolf', 1);
    expect(low).toContain('sword');
    expect(inTier(low, 1)).toBe(true);
    for (const tier of [2, 3, 4, 5, 6, 7] as const) expect(inTier(low, tier)).toBe(false);

    const high = dropped('demon', 20);
    expect(high).not.toContain('sword');
    for (const tier of [1, 2, 3] as const) expect(inTier(high, tier)).toBe(false);
    expect(inTier(high, 4)).toBe(true);
  });
});

describe('拾取', () => {
  it('跨格等距时仍按永久角色编号分配，地图边缘过期和持久化掉落清理后没有残留候选格', () => {
    const w = new World(emptyMap(256));
    const joinAt = (characterId: number, x: number) => w.join('旅人', new FakeConn(), 0, { x, z: 64 }, 100, {}, null,
      { characterId, faction: 'stonewatch', appearance: defaultAppearance('male') });
    const first = joinAt(9, 63.5), second = joinAt(5, 64.5);
    w.spawnDrop('gold', 2, 64, 64, 0);
    w.spawnDrop('gold', 1, .5, .5, 0);
    w.restoreLoot({ key: '边缘', item: 'gold', count: 1, ownerId: 9, x: 255, z: 255, settledAt: 0 });
    w.tick(DROP_PICKUP_DELAY_MS + TICK_MS);
    expect(w.getPlayer(first)!.items).toEqual({});
    expect(w.getPlayer(second)!.items).toEqual({ gold: 2 });
    expect(w['pickupCells'].size).toBe(2);
    w.tick(DROP_LIFETIME_MS + TICK_MS);
    expect(w.dropCount).toBe(0);
    expect(w['pickupCells'].size).toBe(0);
  });

  function setup(blockedCells: [number, number][] = []) {
    const map = emptyMap(256);
    for (const [cx, cz] of blockedCells) map.blocked[cz * 256 + cx] = 1;
    const world = new World(map);
    return { world, sim: new Sim(world) };
  }

  it('贴墙的原地掉落取整后不可走时，保留实际可达坐标', () => {
    const { world, sim } = setup([[41, 40]]);
    const conn = new FakeConn();
    const id = world.join('a', conn, 0, { x: 40.5, z: 40.5 });
    world.spawnDrop('cloth_legs_1', 1, 40.999, 40.5, 0);
    const [drop] = enteredDrops(conn.take());
    expect(drop.x).toBeLessThan(41);
    expect(world.moveTo(id, drop.x, drop.z)).toBe(true);
    sim.runMs(DROP_PICKUP_DELAY_MS + TICK_MS);
    expect(world.getPlayer(id)!.items.cloth_legs_1).toBe(1);
  });

  it('每一种物品都能按 enter 给出的坐标接近、入包并离开视野', () => {
    const { world, sim } = setup();
    for (const item of ITEM_IDS) {
      const conn = new FakeConn();
      const id = world.join('拾取测试', conn, sim.now, { x: 45.5, z: 40.5 });
      const dropId = world.spawnDrop(item, 1, 50.5, 40.5, sim.now);
      const [drop] = enteredDrops(conn.take());
      expect(world.moveTo(id, drop.x, drop.z), item).toBe(true);
      expect(sim.runUntil(() => world.dropCount === 0, 3000), item).toBe(true);
      const rune = ITEMS[item].runeDrop;
      if (rune) expect(world.getPlayer(id)!.runes[runeId(rune)], item).toBe(1);
      else expect(world.getPlayer(id)!.items[item], item).toBe(1);
      expect(leftIds(conn.take()), item).toContain(dropId);
      world.leave(id);
    }
  });

  it('走到物品旁边自动捡起：背包增加，物品从所有人的视野里消失', () => {
    const { world, sim } = setup();
    const a = new FakeConn();
    const b = new FakeConn();
    const idA = world.join('a', a, 0, { x: 45.5, z: 40.5 });
    world.join('b', b, 0, { x: 60.5, z: 40.5 });
    const dropId = world.spawnDrop('gold', 5, 50.5, 40.5, sim.now);
    expect(enteredDrops(a.take())).toEqual([{ id: dropId, kind: 'drop', x: 50.5, z: 40.5, item: 'gold', count: 5 }]);
    expect(enteredDrops(b.take()).map((d) => d.id)).toEqual([dropId]);

    // 离得远时捡不到。
    sim.runMs(1000);
    expect(world.dropCount).toBe(1);

    world.moveTo(idA, 50.5, 40.5);
    expect(sim.runUntil(() => world.dropCount === 0, 3000)).toBe(true);
    // 进入拾取半径的那个 tick 就捡起来了，不用走到正上方。
    const p = world.getPlayer(idA)!;
    expect(50.5 - p.x).toBeLessThanOrEqual(PICKUP_RADIUS);
    expect(50.5 - p.x).toBeGreaterThan(PICKUP_RADIUS - 0.5);
    expect(p.items).toEqual({ gold: 5 });
    expect(world.stats.pickedUp).toBe(1);

    const msgsA = a.take();
    expect(leftIds(msgsA)).toEqual([dropId]);
    expect(inventories(msgsA)).toEqual([{ gold: 5 }]);
    const msgsB = b.take();
    expect(leftIds(msgsB)).toEqual([dropId]);
    expect(inventories(msgsB)).toEqual([]);
  });

  it('同一种物品的数量累加', () => {
    const { world, sim } = setup();
    const conn = new FakeConn();
    const id = world.join('a', conn, 0, { x: 40.5, z: 40.5 }, undefined, { gold: 10 });
    world.spawnDrop('gold', 5, 40.5, 40.5, sim.now);
    world.spawnDrop('gold', 2, 41, 40.5, sim.now);
    world.spawnDrop('potion', 1, 40.5, 41, sim.now);
    sim.runMs(DROP_PICKUP_DELAY_MS);
    expect(world.getPlayer(id)!.items).toEqual({ gold: 17, potion: 1 });
    // 同一个 tick 捡起的几样东西只发一次背包。
    expect(inventories(conn.take())).toEqual([{ gold: 10 }, { gold: 17, potion: 1 }]);
  });

  it('刚掉下来的物品要等一小会儿才能捡', () => {
    const { world, sim } = setup();
    const id = world.join('a', new FakeConn(), 0, { x: 40.5, z: 40.5 });
    world.spawnDrop('gold', 5, 40.5, 40.5, sim.now);
    sim.runMs(DROP_PICKUP_DELAY_MS - TICK_MS);
    expect(world.getPlayer(id)!.items).toEqual({});
    sim.tick();
    expect(world.getPlayer(id)!.items).toEqual({ gold: 5 });
  });

  it('两个人抢同一堆，先到的拿走，后到的什么也没有', () => {
    const { world, sim } = setup();
    const idA = world.join('a', new FakeConn(), 0, { x: 47.5, z: 40.5 });
    const idB = world.join('b', new FakeConn(), 0, { x: 56.5, z: 40.5 });
    world.spawnDrop('gold', 5, 50.5, 40.5, sim.now);
    world.moveTo(idA, 50.5, 40.5);
    world.moveTo(idB, 50.5, 40.5);
    sim.runMs(3000);
    expect(world.getPlayer(idA)!.items).toEqual({ gold: 5 });
    expect(world.getPlayer(idB)!.items).toEqual({});
    expect(world.stats.pickedUp).toBe(1);
  });

  it('隔着墙捡不到', () => {
    // 格子 (50, 40) 是墙，玩家和物品分别贴在它的两边，直线距离 1.15。
    const { world, sim } = setup([[50, 40]]);
    const id = world.join('a', new FakeConn(), 0, { x: 49.9, z: 40.5 });
    world.spawnDrop('gold', 5, 51.05, 40.5, sim.now);
    sim.runMs(2000);
    expect(world.getPlayer(id)!.items).toEqual({});
    expect(world.dropCount).toBe(1);
  });

  it('这种物品带满了就留在地上，用掉一个之后才捡得起来', () => {
    const { world, sim } = setup();
    const max = ITEMS.potion.maxCount;
    const conn = new FakeConn();
    const id = world.join('a', conn, 0, { x: 40.5, z: 40.5 }, 50, { potion: max });
    world.spawnDrop('potion', 1, 40.5, 40.5, sim.now);
    sim.runMs(POTION_COOLDOWN_MS);
    expect(world.dropCount).toBe(1);
    expect(world.getPlayer(id)!.items).toEqual({ potion: max });

    expect(world.useItem(id, 'potion', sim.now)).toBe(true);
    expect(world.getPlayer(id)!.items).toEqual({ potion: max - 1 });
    sim.tick();
    expect(world.dropCount).toBe(0);
    expect(world.getPlayer(id)!.items).toEqual({ potion: max });
  });

  it('死了的玩家捡不了东西；复活之后背包还在', () => {
    const { world, sim } = setup();
    for (const [x, z] of [
      [41.5, 40.5],
      [39.5, 40.5],
      [40.5, 41.5],
      [40.5, 39.5],
    ]) {
      world.spawnMonster(x, z);
    }
    const id = world.join('a', new FakeConn(), 0, { x: 40.5, z: 40.5 }, undefined, { gold: 7 });
    expect(sim.runUntil(() => world.getPlayer(id)!.dead, 20000)).toBe(true);

    world.spawnDrop('gold', 5, 40.5, 40.5, sim.now);
    sim.runMs(PLAYER_RESPAWN_MS - TICK_MS);
    expect(world.getPlayer(id)).toMatchObject({ dead: true, items: { gold: 7 } });
    expect(world.dropCount).toBe(1);

    sim.tick();
    expect(world.getPlayer(id)).toMatchObject({ dead: false, items: { gold: 7 } });
  });

  it('没人捡的物品过一段时间自己消失，看得到的玩家收到 leave', () => {
    const { world, sim } = setup();
    const conn = new FakeConn();
    world.join('a', conn, 0, { x: 40.5, z: 40.5 });
    const first = world.spawnDrop('gold', 5, 50.5, 40.5, sim.now);
    sim.runMs(1000);
    const second = world.spawnDrop('potion', 1, 52.5, 40.5, sim.now);
    conn.take();

    sim.runMs(DROP_LIFETIME_MS - 1000 - TICK_MS);
    expect(world.dropCount).toBe(2);
    sim.tick();
    expect(world.dropCount).toBe(1);
    expect(leftIds(conn.take())).toEqual([first]);

    sim.runMs(1000);
    expect(world.dropCount).toBe(0);
    expect(leftIds(conn.take())).toEqual([second]);
    expect(world.stats.pickedUp).toBe(0);
  });

  it('物品和别的实体一样按视野下发：上线时看到附近的，走近时出现，走远时消失', () => {
    const { world, sim } = setup();
    // 物品在格子 x = 3（96–128）。
    const dropId = world.spawnDrop('gold', 5, 97.5, 40.5, sim.now);
    const near = new FakeConn();
    world.join('near', near, 0, { x: 90.5, z: 40.5 });
    expect(enteredDrops(near.take()).map((d) => d.id)).toEqual([dropId]);

    // 另一个玩家在格子 x = 1，一开始看不到；走到格子 x = 2 时看到，走回去又看不到。
    const far = new FakeConn();
    const farId = world.join('far', far, 0, { x: 60.5, z: 40.5 });
    expect(enteredDrops(far.take())).toEqual([]);
    world.moveTo(farId, 66.5, 40.5);
    sim.runMs(2000);
    expect(enteredDrops(far.take())).toEqual([{ id: dropId, kind: 'drop', x: 97.5, z: 40.5, item: 'gold', count: 5 }]);
    world.moveTo(farId, 60.5, 40.5);
    sim.runMs(2000);
    expect(leftIds(far.take())).toContain(dropId);
  });

  it('两个人同时够得着时，离得近的人先捡', () => {
    const { world, sim } = setup();
    // 先入场的人排在遍历顺序前面；按距离决定先后之后，他离得远就捡不到。
    const farId = world.join('far', new FakeConn(), 0, { x: 39.8, z: 40.5 });
    const nearId = world.join('near', new FakeConn(), 0, { x: 40.2, z: 40.5 });
    world.spawnDrop('gold', 5, 40.5, 40.5, sim.now);
    sim.runMs(DROP_PICKUP_DELAY_MS + TICK_MS);

    expect(world.getPlayer(farId)!.items.gold ?? 0).toBe(0);
    expect(world.getPlayer(nearId)!.items.gold).toBe(5);
    expect(world.dropCount).toBe(0);
  });

  it('新掉落和中途入场均按观察者下发个人资格和公开时间，不泄露达标名单', () => {
    const { world } = setup();
    const owner = new FakeConn(), outsider = new FakeConn(), mate = new FakeConn();
    const point = { x: 40.5, z: 40.5 };
    const ownerId = world.join('owner', owner, 0, { x: 45.5, z: point.z });
    world.join('outsider', outsider, 0, point);
    const mateId = world.join('mate', mate, 0, { x: 98.5, z: point.z });
    const until = 100 + LOOT_RESERVE_MS, partyPublicAt = 100 + PARTY_LOOT_PRIORITY_MS;
    world.spawnDrop('gold', 5, point.x, point.z, 100, undefined, false, [ownerId, mateId], { characterId: ownerId, until });
    expect(enteredDrops(owner.take())[0]).toMatchObject({ pickupPriority: 'owner', partyPublicAt, reservedFor: { until } });
    const [outside] = enteredDrops(outsider.take());
    expect(outside.partyPublicAt).toBe(partyPublicAt);
    expect(outside.pickupPriority).toBeUndefined();
    expect(outside).not.toHaveProperty('partyEligibleIds');
    world.restoreLoot({ ...point, key: 'dragon', count: 1, item: 'hammer_5', ownerId, settledAt: 100,
      publicAt: 100, partyEligibleIds: [ownerId, mateId], partyPublicAt });
    // 全员拾取时持久化记录的 ownerId 只用于记账。
    expect(enteredDrops(owner.take())[0]).toMatchObject({ pickupPriority: 'eligible', partyPublicAt });
    expect(enteredDrops(mate.take())).toHaveLength(0);
    expect(world.moveTo(mateId, point.x, point.z, 100)).toBe(true);
    const sim = new Sim(world);
    sim.runMs(1000);
    expect(enteredDrops(mate.take()).map(d => d.pickupPriority)).toEqual(['eligible', 'eligible']);
    const again = new FakeConn();
    world.reconnect(ownerId, again, sim.now);
    expect(enteredDrops(again.take()).map(d => [d.pickupPriority, d.partyPublicAt]))
      .toEqual([['owner', partyPublicAt], ['eligible', partyPublicAt]]);
  });

  it('进入已有掉落的视野按永久角色编号标明个人优先权，并保留私有掉落的可见范围', () => {
    const { world } = setup();
    const owner = new FakeConn(), other = new FakeConn();
    const point = { x: 40.5, z: 40.5 };
    const stack = { ...point, item: 'gold' as const, count: 1, ownerId: 1234, settledAt: 0, expiresAt: 60_000 };
    world.restoreLoot({ ...stack, key: 'public', publicAt: 30_000 });
    world.restoreLoot({ ...stack, key: 'private', publicAt: stack.expiresAt });
    world.join('owner', owner, 1000, point, undefined, {}, null,
      { characterId: stack.ownerId, faction: 'stonewatch', appearance: defaultAppearance('male') });
    world.join('other', other, 1000, point);
    expect(enteredDrops(owner.take())).toMatchObject([{ pickupPriority: 'owner', publicAt: 30_000 }, { ownerOnly: true }]);
    const visible = enteredDrops(other.take());
    expect(visible).toMatchObject([{ publicAt: 30_000 }]);
    expect(visible[0].pickupPriority).toBeUndefined();
  });

  it('归属人独占窗口、达标者名单和公开时间按顺序生效', () => {
    const { world, sim } = setup();
    const ownerId = world.join('owner', new FakeConn(), 0, { x: 40.5, z: 40.5 });
    const mateId = world.join('mate', new FakeConn(), 0, { x: 40.5, z: 40.5 });
    const outsiderId = world.join('outsider', new FakeConn(), 0, { x: 40.5, z: 40.5 });
    const eligible = [ownerId, mateId].map(id => world['players'].get(id)!.characterId);
    // 归属人先站远，让队友和名单外的人先够得着。
    Object.assign(world['players'].get(ownerId)!, { x: 60.5 });
    world.spawnDrop('gold', 5, 40.5, 40.5, sim.now, undefined, false, eligible,
      { characterId: eligible[0]!, until: sim.now + LOOT_RESERVE_MS });
    sim.runMs(DROP_PICKUP_DELAY_MS + TICK_MS);
    expect(world.dropCount).toBe(1);

    Object.assign(world['players'].get(ownerId)!, { x: 40.5 });
    sim.tick();
    expect(world.dropCount).toBe(0);
    expect(world.getPlayer(ownerId)!.items.gold).toBe(5);

    // 到点后名单里的队友能捡，名单外的人还不行。
    Object.assign(world['players'].get(ownerId)!, { x: 60.5 });
    world.spawnDrop('gold', 3, 40.5, 40.5, sim.now, undefined, false, eligible,
      { characterId: eligible[0]!, until: sim.now + LOOT_RESERVE_MS });
    sim.runMs(LOOT_RESERVE_MS + TICK_MS);
    expect(world.dropCount).toBe(0);
    expect(world.getPlayer(mateId)!.items.gold).toBe(3);

    // 名单外的人要等 30 秒后。
    Object.assign(world['players'].get(mateId)!, { x: 60.5 });
    world.spawnDrop('gold', 2, 40.5, 40.5, sim.now, undefined, false, eligible);
    sim.runMs(PARTY_LOOT_PRIORITY_MS - TICK_MS);
    expect(world.dropCount).toBe(1);
    sim.tick();
    expect(world.dropCount).toBe(0);
    expect(world.getPlayer(outsiderId)!.items.gold).toBe(2);
  });

  it('同一 tick 多人够得着时，归属人优先于距离', () => {
    const { world, sim } = setup();
    const farId = world.join('far', new FakeConn(), 0, { x: 39.8, z: 40.5 });
    const nearId = world.join('near', new FakeConn(), 0, { x: 40.2, z: 40.5 });
    const farCharacter = world['players'].get(farId)!.characterId;
    world.spawnDrop('gold', 5, 40.5, 40.5, sim.now, undefined, false,
      [farCharacter, world['players'].get(nearId)!.characterId],
      { characterId: farCharacter, until: sim.now + LOOT_RESERVE_MS });
    sim.runMs(DROP_PICKUP_DELAY_MS + TICK_MS);

    expect(world.getPlayer(nearId)!.items.gold ?? 0).toBe(0);
    expect(world.getPlayer(farId)!.items.gold).toBe(5);
    expect(world.dropCount).toBe(0);
  });
});

describe('背包和药水', () => {
  function setup() {
    const world = new World(emptyMap(256));
    return { world, sim: new Sim(world) };
  }

  it('带着存档的背包进入世界，一上线就收到背包内容', () => {
    const { world } = setup();
    const conn = new FakeConn();
    const saved = { gold: 12, potion: 2 };
    const id = world.join('a', conn, 0, { x: 40.5, z: 40.5 }, undefined, saved);
    expect(conn.take().slice(0, 2)).toEqual([
      { t: 'welcome', selfId: id, seed: 0, mapVersion: MAP_LAYOUT_VERSION, protocolVersion: GAME_PROTOCOL_VERSION, serverTime: 0, dayPhaseMs: expect.any(Number) },
      { t: 'inv', gold: 12, slots: [{ item: 'potion', count: 2 }], equipment: {} },
    ]);

    // 拿到的是拷贝，改它不影响世界里的背包；世界也不会改传进去的存档。
    const state = world.getPlayer(id)!;
    state.items.gold = 999;
    expect(world.getPlayer(id)!.items).toEqual({ gold: 12, potion: 2 });
    world.spawnDrop('gold', 1, 40.5, 40.5, 0);
    world.tick(DROP_PICKUP_DELAY_MS);
    expect(world.getPlayer(id)!.items).toEqual({ gold: 13, potion: 2 });
    expect(saved).toEqual({ gold: 12, potion: 2 });
  });

  it('存档里不合法的物品和数量会被去掉', () => {
    const { world } = setup();
    const id = world.join('a', new FakeConn(), 0, { x: 40.5, z: 40.5 }, undefined, {
      gold: 3.7,
      potion: 9999,
      wand: 1,
    } as never);
    expect(world.getPlayer(id)!.items).toEqual({ gold: 3, potion: ITEMS.potion.maxCount });
  });

  it('喝药水回血：消耗一瓶，周围的人都看到回血，之后进入冷却', () => {
    const { world, sim } = setup();
    const a = new FakeConn();
    const b = new FakeConn();
    const id = world.join('a', a, 0, { x: 40.5, z: 40.5 }, 30, { potion: 3 });
    world.join('b', b, 0, { x: 45.5, z: 40.5 });
    sim.runMs(POTION_COOLDOWN_MS);
    a.take();
    b.take();

    expect(world.useItem(id, 'potion', sim.now)).toBe(true);
    expect(world.getPlayer(id)).toMatchObject({ hp: 30 + POTION_HEAL, items: { potion: 2 } });
    const heal: ServerMsg = { t: 'heal', id, amount: POTION_HEAL, source: 'potion' };
    expect(a.take()).toEqual([{ t: 'inv', gold: 0, slots: [{ item: 'potion', count: 2 }], equipment: {} }, heal]);
    expect(b.take()).toEqual([heal]);

    // 冷却期间喝不了，也不消耗药水。
    sim.runMs(POTION_COOLDOWN_MS - TICK_MS);
    expect(world.useItem(id, 'potion', sim.now)).toBe(false);
    expect(world.getPlayer(id)!.items).toEqual({ potion: 2 });
    sim.tick();

    // 回血不会超过上限，飘字的数字是实际回的量。
    const before = world.getPlayer(id)!.hp;
    expect(before).toBeGreaterThan(PLAYER_MAX_HP - POTION_HEAL);
    expect(before).toBeLessThan(PLAYER_MAX_HP);
    expect(world.useItem(id, 'potion', sim.now)).toBe(true);
    expect(world.getPlayer(id)).toMatchObject({ hp: PLAYER_MAX_HP, items: { potion: 1 } });
    expect(a.take()).toContainEqual({ t: 'heal', id, amount: PLAYER_MAX_HP - before, source: 'potion' });
  });

  it.each([
    ['greater_potion', 'potion'], ['concentrated_potion', 'potion'],
    ['carrot', undefined], ['bandage', undefined], ['rations', undefined],
  ] as const)('使用 %s 时只给治疗药水标记喝药动作', (item, source) => {
    const { world, sim } = setup();
    const a = new FakeConn();
    const id = world.join('a', a, 0, { x: 40.5, z: 40.5 }, 30, { [item]: 1 });
    sim.runMs(Math.max(POTION_COOLDOWN_MS, REGEN_DELAY_MS));
    a.take();
    expect(world.useItem(id, item, sim.now)).toBe(true);
    if (item === 'rations') sim.runMs(1000);
    const heal = a.take().find(m => m.t === 'heal');
    expect(heal?.amount).toBeGreaterThan(0);
    expect(heal?.source).toBe(source);
  });

  it('刚上线要先等一轮冷却，不能靠重新登录连着喝', () => {
    const { world, sim } = setup();
    const id = world.join('a', new FakeConn(), 0, { x: 40.5, z: 40.5 }, 30, { potion: 3 });
    sim.runMs(POTION_COOLDOWN_MS - TICK_MS);
    expect(world.useItem(id, 'potion', sim.now)).toBe(false);
    sim.tick();
    expect(world.useItem(id, 'potion', sim.now)).toBe(true);
  });

  it('满血、没有药水、已经死亡时都喝不了；金币不能使用', () => {
    const { world, sim } = setup();
    const full = world.join('full', new FakeConn(), 0, { x: 40.5, z: 40.5 }, undefined, { potion: 1 });
    const empty = world.join('empty', new FakeConn(), 0, { x: 40.5, z: 40.5 }, 30);
    const rich = world.join('rich', new FakeConn(), 0, { x: 40.5, z: 40.5 }, 30, { gold: 100 });
    sim.runMs(POTION_COOLDOWN_MS);

    expect(world.useItem(full, 'potion', sim.now)).toBe(false);
    expect(world.getPlayer(full)!.items).toEqual({ potion: 1 });
    expect(world.useItem(empty, 'potion', sim.now)).toBe(false);
    expect(world.useItem(rich, 'gold', sim.now)).toBe(false);
    expect(world.getPlayer(rich)).toMatchObject({ hp: 30, items: { gold: 100 } });
    expect(world.useItem(9999, 'potion', sim.now)).toBe(false);
  });

  it('死了之后不能喝药水', () => {
    const { world, sim } = setup();
    for (const [x, z] of [
      [41.5, 40.5],
      [39.5, 40.5],
      [40.5, 41.5],
      [40.5, 39.5],
    ]) {
      world.spawnMonster(x, z);
    }
    const id = world.join('a', new FakeConn(), 0, { x: 40.5, z: 40.5 }, undefined, { potion: 2 });
    expect(sim.runUntil(() => world.getPlayer(id)!.dead, 20000)).toBe(true);
    // 把时间往后拨，排除“只是因为还在冷却”这种可能。
    expect(world.useItem(id, 'potion', sim.now + POTION_COOLDOWN_MS)).toBe(false);
    expect(world.getPlayer(id)).toMatchObject({ hp: 0, dead: true, items: { potion: 2 } });
  });
});
