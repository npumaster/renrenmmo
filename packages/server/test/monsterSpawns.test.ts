import { describe, expect, it } from 'vitest';
import {
  defaultAppearance, ELITE_MONSTER_COUNT, emptyMap, generateMap, inStarterRegion, isWalkable, MONSTER_COUNT,
  MONSTER_AGGRO_RADIUS, MONSTER_AMBIENT, MONSTER_RESPAWN_MIN_MS, MONSTER_RESPAWN_MAX_MS,
  MONSTERS, monsterPopulation, monsterXpMilli, Pathfinder, questSnapshot, readQuestState,
  MONSTER_HABITAT_RADIUS, REGULAR_MONSTER_KINDS, SAFE_ZONE_RADIUS, STARTER_HIGH_LEVEL_MARGIN, STARTER_MONSTERS,
  riverBank, Terrain, TICK_MS, totalXpForLevel, villagePositions, WILD_MONSTER_COUNT,
} from '@mmo/shared';
import type { ServerMsg } from '@mmo/shared';
import { MonsterHabitatPlanner, planMonsterSpawns } from '../src/monsterSpawns';
import { World } from '../src/world';

const excludedTerrain = new Set<number>([Terrain.Road, Terrain.Village, Terrain.Bridge, Terrain.Water]);

describe('双村和外围怪物规划', () => {
  it.each([20261127, 20261201, 1, 42, 20261203])('种子 %i 的完整配额、等级梯度、陆路可达性和安全间距', seed => {
    const map = generateMap(seed), { spawns, habitats } = new MonsterHabitatPlanner(map).plan(MONSTER_COUNT);
    const houses = map.obstacles.filter(o => o.kind === 'house');
    const villages = villagePositions(map.size);
    expect(MONSTER_COUNT).toBe(446);
    expect(spawns).toHaveLength(MONSTER_COUNT);
    const margin = MONSTER_AGGRO_RADIUS + Math.max(...Object.values(MONSTER_AMBIENT).map(a=>a.radius));
    const sites = map.sites!.objects.filter(o=>o.kind==='hearth' || o.kind==='timber');
    const away = (p:{x:number;z:number})=>sites.every(o=>(p.x-o.at.x)**2+(p.z-o.at.z)**2 > margin**2);
    expect(spawns.every(away)).toBe(true);
    expect([...habitats.values()].every(h=>h.points.every(away))).toBe(true);
    const starters = spawns.filter(s => s.starterVillage);
    expect(starters).toHaveLength(60);
    const elites = spawns.filter(s => s.elite);
    expect(ELITE_MONSTER_COUNT).toBe(80);
    expect(elites).toHaveLength(ELITE_MONSTER_COUNT);
    // 旧版 1–30 级实际分布，包含新手怪。10 级在两岸新手区，也要逐级扩到四倍。
    const original = [20, 20, 20, 14, 14, 14, 6, 5, 5, 5, 6, 5, 5, 5, 6, 6, 6, 6, 6, 6, ...Array(10).fill(2)];
    for (const [index, before] of original.entries()) {
      const level = index + 1;
      const members = spawns.filter(s => s.level === level);
      expect(members, `${level} 级`).toHaveLength(level >= 10 ? before * 4 : before);
      expect(members.every(s => !!s.elite === (level > 20))).toBe(true);
      if (level > 10) {
        expect(members.filter(s => riverBank(map, s.x, s.z) === 'west')).toHaveLength(members.length / 2);
      }
    }
    for (const spawn of spawns) {
      expect(houses.some(o => spawn.x >= o.x && spawn.x < o.x + o.w
        && spawn.z >= o.z && spawn.z < o.z + o.d), `怪物出生在房屋内：${spawn.x},${spawn.z}`).toBe(false);
      expect(inStarterRegion(map, spawn.x, spawn.z), `${spawn.kind} ${spawn.level} 级的区域`).toBe(spawn.level <= 10);
      if (spawn.level > 10) {
        const habitat = habitats.get(spawn.habitatId!)!;
        expect(habitat.points.every(p => !inStarterRegion(map, p.x, p.z)
          && riverBank(map, p.x, p.z) === riverBank(map, spawn.x, spawn.z))).toBe(true);
      }
    }
    for (const kind of REGULAR_MONSTER_KINDS) {
      expect(spawns.filter(s => s.kind === kind && !s.starterVillage && !s.elite)).toHaveLength(MONSTERS[kind].count);
    }
    expect(spawns.filter(s => s.kind === 'wolf')).toHaveLength(60);
    expect(spawns.filter(s => s.kind === 'slime')).toHaveLength(42);
    const blocked = map.blocked.slice();
    map.terrain.forEach((terrain, i) => { if (terrain === Terrain.Bridge || terrain === Terrain.Water) blocked[i] = 1; });
    const land = new Pathfinder({ ...map, blocked });
    for (const village of villages) {
      const own = starters.filter(s => s.starterVillage === village.faction);
      expect(own).toHaveLength(30);
      expect(own.filter(s => Math.hypot(s.x - village.x, s.z - village.z) <= 40).length).toBeGreaterThanOrEqual(6);
      for (const config of STARTER_MONSTERS) for (const side of [-1, 1]) {
        const half = own.filter(s => s.kind === config.kind && Math.sign(s.z - village.z) === side);
        expect(half).toHaveLength(config.perVillage / 2);
        const definition = MONSTERS[config.kind];
        for (let level = definition.minLevel; level <= definition.maxLevel; level++) {
          expect(half.filter(s => s.level === level)).toHaveLength(config.perVillage / 6);
        }
        half.sort((a, b) => Math.hypot(a.x - village.x, a.z - village.z) - Math.hypot(b.x - village.x, b.z - village.z));
        expect(half.map(s => s.level)).toEqual(half.map(s => s.level).sort());
        for (const point of half) {
          const d = Math.hypot(point.x - village.x, point.z - village.z);
          expect(d).toBeGreaterThanOrEqual(config.minRadius);
          expect(d).toBeLessThanOrEqual(config.maxRadius);
          expect(land.findPath(village.x + .5, village.z + .5, point.x, point.z, map.size ** 2)).not.toBeNull();
          expect([Terrain.Road, Terrain.Village, Terrain.Bridge, Terrain.Water]).not.toContain(map.terrain[Math.floor(point.z) * map.size + Math.floor(point.x)]);
        }
      }
    }
    for (const [i, point] of spawns.entries()) {
      const habitat = habitats.get(point.habitatId!)!;
      expect(habitat.points).toContainEqual({ x: point.x, z: point.z });
      // 满配额且无人时也必须有可替换位置，不能把固定刷怪变成永久缺怪。
      const alternative = habitat.points.find(p => (p.x !== point.x || p.z !== point.z) && spawns.every((other, j) => {
        if (i === j) return true;
        const margin = (point.starterVillage && other.level >= 7) || (other.starterVillage && point.level >= 7) ? STARTER_HIGH_LEVEL_MARGIN : 8;
        return Math.hypot(p.x - other.x, p.z - other.z) >= margin;
      }));
      expect(alternative, `没有替换位置：${point.habitatId} (${point.x}, ${point.z})`).toBeDefined();
      expect(isWalkable(map, point.x, point.z)).toBe(true);
      for (const v of villages) expect(Math.hypot(point.x - v.x, point.z - v.z)).toBeGreaterThanOrEqual(SAFE_ZONE_RADIUS + 6);
      for (const object of map.sites!.objects) expect(Math.hypot(point.x - object.at.x, point.z - object.at.z)).toBeGreaterThanOrEqual(2);
      const tooClose = spawns.slice(i + 1).find(other => Math.hypot(point.x - other.x, point.z - other.z) < 8);
      expect(tooClose, `驻点过近：${point.x},${point.z}`).toBeUndefined();
      if (point.level >= 7) {
        expect(starters.some(s => Math.hypot(point.x - s.x, point.z - s.z) < STARTER_HIGH_LEVEL_MARGIN)).toBe(false);
      }
    }
    for (const habitat of habitats.values()) {
      expect(habitat.points.some(point => houses.some(o => point.x >= o.x && point.x < o.x + o.w && point.z >= o.z && point.z < o.z + o.d))).toBe(false);
      expect(habitat.points.every(p => isWalkable(map, p.x, p.z)
        && !excludedTerrain.has(map.terrain[Math.floor(p.z) * map.size + Math.floor(p.x)])
        && villages.every(v => Math.hypot(p.x - v.x, p.z - v.z) >= SAFE_ZONE_RADIUS + 6)
        && map.sites!.objects.every(o => Math.hypot(p.x - o.at.x, p.z - o.at.z) >= 2))).toBe(true);
    }
    expect(planMonsterSpawns(map, MONSTER_COUNT)).toEqual(spawns);
  }, 15_000);

  it('各岸 223 只怪物按五个等级段均分，两岸新手区各有十只 10 级蛮牛', () => {
    const map = generateMap(20261127), all = planMonsterSpawns(map, MONSTER_COUNT);
    for (const bank of ['west', 'east']) {
      const spawns = all.filter(p => riverBank(map, p.x, p.z) === bank);
      expect(spawns).toHaveLength(223);
      expect([[1, 6], [7, 9], [10, 10], [11, 20], [21, 30]].map(([lo, hi]) =>
        spawns.filter(s => s.level >= lo && s.level <= hi).length)).toEqual([51, 8, 10, 114, 40]);
      expect(spawns.every(s => inStarterRegion(map, s.x, s.z) === (s.level <= 10))).toBe(true);
      expect(spawns.filter(s => s.level === 10).every(s => s.kind === 'bull')).toBe(true);
    }
  });

  it('局部栖息地固定在初始区域，候选点不会跨河、跨桥或越过隔离墙', () => {
    const map = emptyMap(128);
    for (let z = 0; z < map.size; z++) { map.blocked[z * map.size + 60] = 1; map.terrain[z * map.size + 60] = Terrain.Water; }
    map.blocked[20 * map.size + 60] = 0;
    map.terrain[20 * map.size + 60] = Terrain.Bridge;
    const origin = { x: 50.5, z: 20.5 }, planner = new MonsterHabitatPlanner(map), habitat = planner.local(origin);
    expect(habitat.points.length).toBeGreaterThan(0);
    expect(habitat.points.every(p => p.x < 60 && Math.hypot(p.x - origin.x, p.z - origin.z) <= MONSTER_HABITAT_RADIUS)).toBe(true);
  });

  it('限量生成时按野外、新手、精锐的顺序分配，超额请求不增加怪物', () => {
    const planner = new MonsterHabitatPlanner(generateMap(20261127));
    expect(WILD_MONSTER_COUNT).toBe(306);
    for (const count of [0, 58, 120, 121, 305, 306, 307, 366, 367, 446, 500]) {
      const { spawns } = planner.plan(count);
      expect(spawns).toHaveLength(Math.min(count, MONSTER_COUNT));
      expect(spawns.filter(s => s.starterVillage)).toHaveLength(Math.max(0, Math.min(count - 306, 60)));
      expect(spawns.filter(s => s.elite)).toHaveLength(Math.max(0, Math.min(count - 366, 80)));
    }
  }, 15_000);

  it('不把小地图的缺额补到其他区域', () => {
    const small = planMonsterSpawns(emptyMap(128), MONSTER_COUNT);
    expect(small.length).toBeLessThanOrEqual(monsterPopulation(1));
    expect(small.filter(s => s.starterVillage === 'tidebound')).toHaveLength(0);
    const closed = emptyMap(256);
    closed.blocked.fill(1);
    expect(planMonsterSpawns(closed, MONSTER_COUNT)).toEqual([]);
    expect(planMonsterSpawns(closed, -1)).toEqual([]);
  });

  it.each(['wolf', 'slime'] as const)('新增 %s 正常结算主线、委托、经验和掉落，60–90 秒后在固定栖息地换点复活', kind => {
    const map = generateMap(20261127), plan = planMonsterSpawns(map, MONSTER_COUNT);
    const world = new World(map, () => 0);
    expect(world.spawnMonsters(MONSTER_COUNT)).toBe(plan.length);
    const index = plan.findIndex(s => s.starterVillage === 'stonewatch' && s.kind === kind);
    const point = plan[index], monsterId = index + 1;
    const quests = readQuestState({ storyChapter: kind === 'wolf' ? 0 : 1,
      contractLevels: [kind === 'wolf' ? 2 : 5, 10, 10, 10, 10], active: [{ slot: 0, offerId: 1, count: 0 }] }, 10);
    let characterId = 1;
    while (questSnapshot(quests, characterId).offers[0].target !== kind) characterId++;
    const messages: ServerMsg[] = [];
    const xp = totalXpForLevel(10);
    const player = world.join('练级验收', { send: msg => messages.push(msg) }, 0, point, undefined, {}, 'blade_5', {
      characterId, faction: 'stonewatch', appearance: defaultAppearance('male'), xp, quests,
    });
    world.setTarget(player, monsterId);
    let now = 0;
    while (!world.getMonster(monsterId)!.dead && now < 5000) world.tick(now += TICK_MS);
    expect(world.getMonster(monsterId)!.dead).toBe(true);
    const killedAt = now;
    const milli = monsterXpMilli(point.level, false, 10);
    expect(world.getPlayer(player)).toMatchObject({ xp: xp + Math.floor(milli / 1000),
      quests: { xpRemainder: milli % 1000, storyCount: 1, active: [{ count: 1 }] } });
    for (let i = 0; i < 20; i++) world.tick(now += TICK_MS);
    expect(world.stats.hits).toBeGreaterThan(0);
    expect(world.stats.pickedUp).toBeGreaterThan(0);
    expect(messages.some(m => m.t === 'inv' && m.gold > 0)).toBe(true);
    world.leave(player);
    const deadline = world.getMonster(monsterId)!.respawnAt;
    expect(deadline - killedAt).toBeGreaterThanOrEqual(MONSTER_RESPAWN_MIN_MS);
    expect(deadline - killedAt).toBeLessThanOrEqual(MONSTER_RESPAWN_MAX_MS);
    while (now + TICK_MS < deadline) world.tick(now += TICK_MS);
    expect(world.getMonster(monsterId)!.dead).toBe(true);
    while (world.getMonster(monsterId)!.dead && now < deadline + 10_000) world.tick(now += TICK_MS);
    const respawned = world.getMonster(monsterId)!;
    expect(respawned).toMatchObject({ dead: false, inWorld: true, level: point.level, habitatId: point.habitatId });
    expect({ x: respawned.x, z: respawned.z }).not.toEqual({ x: point.x, z: point.z });
    const habitat = new MonsterHabitatPlanner(map).plan(MONSTER_COUNT).habitats.get(point.habitatId!)!;
    expect(habitat.points).toContainEqual({ x: respawned.x, z: respawned.z });
  });
});
