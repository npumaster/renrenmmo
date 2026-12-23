import { plantPatch } from './ecology';
import { Biome, merchantPosition, mentorPosition, mulberry32, Terrain, villagePositions, warehousePosition } from '@mmo/shared';
import type { GameMap, Point } from '@mmo/shared';
import type { Scenery } from './scenery';

type Bounds = { x: number; z: number; w: number; d: number };

/** 房内和门口也有可行走格，不能仅用 blocked 排除木地板。按格索引，落脚时不遍历场景。 */
export function reservedGround(map: GameMap): ReadonlySet<number> {
  const reserved = new Set<number>();
  function reserve({ x, z, w, d }: Bounds) {
    for (let row = Math.max(0, Math.floor(z)); row < Math.min(z+d, map.size); row++) {
      for (let col = Math.max(0, Math.floor(x)); col < Math.min(x+w, map.size); col++) reserved.add(row * map.size + col);
    }
  }
  function around({ x, z }: Point, r: number) { reserve({ x: x-r, z: z-r, w: 2*r, d: 2*r }); }
  for (const item of map.obstacles) if (item.kind === 'house' || item.kind === 'stall') reserve(item);
  for (const { faction } of villagePositions(map.size)) {
    around(merchantPosition(map.size, faction), 1.5);
    around(warehousePosition(map.size, faction), 1.5);
    around(mentorPosition(map.size, faction), 1);
  }
  for (const item of map.sites?.objects ?? []) { around(item, 1); around(item.at, .7); }
  for (const item of map.sites?.story ?? []) around(item, 1);
  for (const item of map.sites?.props ?? []) around(item, .45);
  for (const site of map.expansion?.discoveries ?? []) around(site, 3);
  return reserved;
}

export function addGroundCover(...args: Parameters<typeof groundCoverRows>): void {
  const rows = groundCoverRows(...args);
  while (!rows.next().done) { /* 独立小图一次建完。 */ }
}

/** 分行暂停时仍沿用同一个随机序列，路肩、岸边和林下的取样与一次建完相同。 */
export function* groundCoverRows(scenery: Scenery, map: GameMap, reserved: ReadonlySet<number>, cover: Uint8Array,
  bounds: Bounds = { x: 0, z: 0, w: map.size, d: map.size }): Generator<void> {
  const { size, terrain, blocked } = map;
  const random = mulberry32(map.seed ^ 0xd5078a2 ^ Math.imul(bounds.x, 73856093) ^ Math.imul(bounds.z, 19349663));
  const offsets = [-1, 1, -size, size];
  for (let z = Math.max(1, bounds.z); z < Math.min(size-1, bounds.z+bounds.d); z++) {
    for (let x = Math.max(1, bounds.x); x < Math.min(size-1, bounds.x+bounds.w); x++) {
      const i = z*size + x;
      if (blocked[i] || reserved.has(i)) continue;
      const kind = terrain[i];
      const forest = kind === Terrain.Forest;
      const bank = kind === Terrain.Bank;
      const biome = map.expansion?.biomes[i];
      if (bank || forest || kind === Terrain.Meadow || kind === Terrain.Grass || (kind === Terrain.Stone && map.expansion))
        plantPatch(scenery, map.seed, x, z, cover[i*4]/255, cover[i*4+1]/255, cover[i*4+2]/255, bank,
          biome===Biome.Rift || biome===Biome.Waste || biome===Biome.Canyon || biome===Biome.Mountain);
      if (!bank && !forest && kind !== Terrain.Grass && kind !== Terrain.Meadow && kind !== Terrain.Village) continue;
      const shoulder = offsets.some(offset => terrain[i+offset] === Terrain.Road);
      const roots = forest && offsets.some(offset => blocked[i+offset]);
      const chance = bank ? .24 : shoulder ? .23 : roots ? .33 : forest ? .024 : 0;
      if (!chance || random() >= chance) continue;
      // 相邻路肩复用相同的草和圆石，按 16 米批次改变林下植物。
      const variant = ((x >> 4) + (z >> 4) + map.seed) & 1;
      const yaw = random() * Math.PI * 2;
      const px = x + .3 + .4 * random(), pz = z + .3 + .4 * random();
      if (bank || shoulder) {
        const count = bank ? 3 : 1 + Number(random() < .35);
        for (let n = 0; n < count; n++) {
          const r = (.09 + .17*random()) * (bank ? 1 : .78);
          scenery.addNature('gravel', 'Pebble_Round_2',
            [px + (random()-.5)*.48, -.012, pz + (random()-.5)*.48],
            [r, r*(.26 + random()*.18), r*.8], yaw+n*1.93);
        }
      }
      if ((bank || shoulder) && random() < .34) continue;
      const plant = !forest ? 'Grass_Common_Short' : roots && !variant ? 'Bush_Long_1' : 'Fern_2';
      const h = (forest ? .36 : bank ? .33 : .25) * (.6 + .57*random());
      scenery.addNature('plant', plant, [px, 0, pz], [h, h, h], yaw);
    }
    if (z % 4 === 3) yield;
  }
}
