import { describe, expect, it, vi } from 'vitest';
import {
  DROP_PICKUP_DELAY_MS,
  PICKUP_RADIUS,
  TICK_MS, totalXpForLevel,
  defaultAppearance,
  emptyMap,
} from '@mmo/shared';
import type { Equipment, ServerMsg } from '@mmo/shared';
import { World } from '../src/world';

const SCAVENGER: Equipment = {
  head: 'scavenger_head',
  chest: 'scavenger_chest',
  hands: 'scavenger_hands',
  legs: 'scavenger_legs',
  feet: 'scavenger_feet',
};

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
}

function join(world: World, gear: Equipment) {
  world.military.ledger.restore({ totals: [{ id: 7, total: 2, combat: 0 }], results: [], open: [], recent: [] });
  const messages: ServerMsg[] = [];
  const id = world.join('scavenger', { send: (msg) => messages.push(msg) }, 0, { x: 40.5, z: 40.5 }, 100, {}, null, {
    characterId: 7, xp: totalXpForLevel(25),
    faction: 'stonewatch',
    appearance: defaultAppearance('male'),
    equipment: gear,
  });
  return { id, messages };
}

describe('拾荒者套装效果', () => {
  it('跨格角拾取时涵盖最大套装范围，重叠的堆分别移除，空格跳过查询', () => {
    const world = new World(emptyMap(256)), sim = new Sim(world);
    const { id } = join(world, SCAVENGER);
    const player = world['players'].get(id)!;
    player.x = player.z = 30.5;
    world['view'].afterMove(player);
    world.join('远处', { send() {} }, 0, { x: 180, z: 180 });
    const query = vi.spyOn(world['dropGrid'], 'near');
    world.spawnDrop('gold', 5, 32.5, 32.5, 0);
    world.spawnDrop('gold', 2, 32.6, 32.6, 200);
    sim.runMs(DROP_PICKUP_DELAY_MS + 50);
    expect(world.getPlayer(id)!.items).toEqual({ gold: 5 });
    expect(world['pickupCells'].size).toBe(4);
    sim.runMs(200);
    expect(world.getPlayer(id)!.items).toEqual({ gold: 7 });
    expect(world['pickupCells'].size).toBe(0);
    expect(query.mock.calls.every(([x, z]) => x === 30.5 && z === 30.5)).toBe(true);
  });

  it('3 件把 2 米外的掉落吸进背包，没穿套装时捡不到', () => {
    const world = new World(emptyMap(256));
    const sim = new Sim(world);
    const { id } = join(world, { head: 'scavenger_head', chest: 'scavenger_chest', hands: 'scavenger_hands' });
    world.spawnDrop('gold', 5, 42.5, 40.5, sim.now);
    expect(Math.hypot(2, 0)).toBeGreaterThan(PICKUP_RADIUS);
    sim.runMs(DROP_PICKUP_DELAY_MS + 200);
    expect(world.getPlayer(id)!.items).toEqual({ gold: 5 });
  });

  it('没穿 3 件时同样的 2 米掉落留在地上', () => {
    const world = new World(emptyMap(256));
    const sim = new Sim(world);
    const { id } = join(world, { head: 'scavenger_head', chest: 'scavenger_chest' });
    world.spawnDrop('gold', 5, 42.5, 40.5, sim.now);
    sim.runMs(DROP_PICKUP_DELAY_MS + 1000);
    expect(world.getPlayer(id)!.items).toEqual({});
    expect(world.dropCount).toBe(1);
  });

  it('卸装和穿回第三件后，拾取计划与实际拾取都使用最新的已确认半径', () => {
    const world = new World(emptyMap(256)), sim = new Sim(world);
    const { id } = join(world, { head: 'scavenger_head', chest: 'scavenger_chest', hands: 'scavenger_hands' });
    world.spawnDrop('gold', 5, 42.5, 40.5, sim.now);
    sim.tick();
    expect(world.unequip(id, 'hands')).toBe(true);
    sim.runMs(DROP_PICKUP_DELAY_MS + 100);
    expect(world.dropCount).toBe(1);
    expect(world.equip(id, 'scavenger_hands')).toBe(true);
    sim.tick();
    expect(world.getPlayer(id)!.items).toEqual({ gold: 5 });
  });

  it('5 件每 6 次拾取给 1 枚战技徽记和 5 金币', () => {
    const world = new World(emptyMap(256));
    const sim = new Sim(world);
    const { id } = join(world, SCAVENGER);
    for (let i = 0; i < 6; i++) world.spawnDrop('gold', 1, 40.4 + i * 0.1, 40.5, sim.now);
    sim.runMs(DROP_PICKUP_DELAY_MS + 200);
    expect(world.getPlayer(id)!.items).toEqual({ gold: 11, battle_sigil: 1 });
    expect(world.dropCount).toBe(0);
  });

  it('奖励落在脚边的那一份不再计入下一次拾取', () => {
    const world = new World(emptyMap(256));
    const sim = new Sim(world);
    const { id } = join(world, SCAVENGER);
    // 先捡一份标记为奖励的掉落，再捡 5 份普通掉落；奖励若计数就会立刻凑满 6 次。
    world.spawnDrop('gold', 2, 40.5, 40.5, sim.now, undefined, true);
    sim.runMs(DROP_PICKUP_DELAY_MS + 100);
    for (let i = 0; i < 5; i++) world.spawnDrop('gold', 1, 40.4 + i * 0.1, 40.5, sim.now);
    sim.runMs(DROP_PICKUP_DELAY_MS + 200);
    expect(world.getPlayer(id)!.items).toEqual({ gold: 7 });
    expect(world.dropCount).toBe(0);
  });

  it('不足 5 件时只吸不计数，没有额外奖励', () => {
    const world = new World(emptyMap(256));
    const sim = new Sim(world);
    const { id } = join(world, { head: 'scavenger_head', chest: 'scavenger_chest', hands: 'scavenger_hands' });
    for (let i = 0; i < 6; i++) world.spawnDrop('gold', 1, 40.4 + i * 0.1, 40.5, sim.now);
    sim.runMs(DROP_PICKUP_DELAY_MS + 200);
    expect(world.getPlayer(id)!.items).toEqual({ gold: 6 });
  });
});
