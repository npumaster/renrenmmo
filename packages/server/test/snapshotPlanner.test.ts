import { describe, expect, it } from 'vitest';
import { AOI_CELL_SIZE, encodeSnapshot, MAX_VISIBLE_PLAYERS, mulberry32, snapshotByteLength, writeSnapshot } from '@mmo/shared';
import type { SnapEntity } from '@mmo/shared';
import { SnapshotPlanner } from '../src/snapshots';
import type { SyncActor } from '../src/snapshots';

const actor = (id: number, x: number, z: number): SyncActor => ({ snap: [id, x, z, 0, 100], cell: 0, player: true });

/** 同格对照：直接全排序，独立核对格心截断、老邻居加权与输出顺序。 */
function reference(self: SyncActor, players: SyncActor[], seq: number, old: Set<number>) {
  const [id, x, z] = self.snap;
  const { duel, target, attacker } = self.viewer!;
  const selected = new Set([duel!, target, attacker]);
  if ((seq + id) % 5 !== 0) {
    for (const other of old) {
      if (selected.size === MAX_VISIBLE_PLAYERS) break;
      selected.add(other);
    }
  }
  const micro = AOI_CELL_SIZE / 8;
  const cx = (Math.floor(x / micro) + .5) * micro, cz = (Math.floor(z / micro) + .5) * micro;
  const center = ([, a, b]: SnapEntity) => (a - cx) ** 2 + (b - cz) ** 2;
  const score = ([other, a, b]: SnapEntity) => Math.sqrt((a - x) ** 2 + (b - z) ** 2) - (old.has(other) ? 2 : 0);
  const all = players.map(a => a.snap).sort((a, b) => center(a) - center(b) || a[0] - b[0]);
  const ranked = all.filter(([other], i) => i < MAX_VISIBLE_PLAYERS * 2 || old.has(other))
    .sort((a, b) => score(a) - score(b) || a[0] - b[0]);
  for (const [other] of ranked) {
    if (selected.size === MAX_VISIBLE_PLAYERS) break;
    if (other !== id) selected.add(other);
  }
  return selected;
}

describe('分片观察者快照', () => {
  it('同格、同分与跨小格重选均与全排序的名单、顺序和字节一致', () => {
    const planner = new SnapshotPlanner(), random = mulberry32(71);
    const previous = new Map<number, Set<number>>();
    for (let seq = 1; seq <= 11; seq++) {
      const time = seq * 100;
      const actors = Array.from({ length: 321 }, (_, i) => {
        const coord = () => seq === 1 ? 2 : Math.floor(random() * AOI_CELL_SIZE);
        const a = actor(i + 1, coord(), coord());
        if (i < 8) a.viewer = { revision: i, base: 0, target: 300, attacker: seq % 2 ? 300 : 301, duel: 310 + seq };
        return a;
      }).reverse();
      const byId = new Map(actors.map(a => [a.snap[0], a]));
      const batch = planner.build({ seq, time, cols: 2, actors });
      expect(batch.recipients.map(r => r.id)).toEqual([8, 7, 6, 5, 4, 3, 2, 1]);
      for (const r of batch.recipients) {
        const self = byId.get(r.id)!;
        const expected = reference(self, actors, seq, previous.get(r.id) ?? new Set());
        previous.set(r.id, expected);
        expect([...batch.ids.subarray(r.first, r.first + r.count)]).toEqual([...expected]);
        const entities = [self.snap, ...Array.from(expected, id => byId.get(id)!.snap)];
        expect(batch.bytes.subarray(r.offset, r.offset + r.length)).toEqual(encodeSnapshot({ seq, time, base: 0, entities }));
      }
    }
  });

  it('合包可转移，跨格替换与稳定名单各用自己的基线，怪物不占玩家名额', () => {
    const planner = new SnapshotPlanner();
    const a = actor(1, 0, 1), b = actor(2, 1, 1), c = actor(3, 2, 1);
    const monster = { ...actor(4, 1, 3), player: false };
    a.viewer = { revision: 7, base: 0, target: 4, attacker: 0 };
    b.viewer = { revision: 8, base: 0, target: 1, attacker: 1 };
    const build = (seq: number, actors: SyncActor[]) => planner.build({ seq, time: seq * 100, cols: 4, actors });
    const first = build(1, [a, b, c, monster]);
    structuredClone(first, { transfer: [first.bytes.buffer as ArrayBuffer, first.ids.buffer as ArrayBuffer] });
    a.viewer = { ...a.viewer, base: 1, stable: true };
    b.viewer = { ...b.viewer, base: 0, stable: true };
    const hurt = { ...monster, snap: [4, 1, 3, 0, 78000] as SnapEntity };
    const second = build(2, [a, b, c, hurt]);
    expect(second.recipients[0]).toMatchObject({ keep: true, count: 0, offset: 0, first: 0 });
    const delta = encodeSnapshot({ seq: 2, time: 200, base: 1, entities: [a.snap, hurt.snap] });
    const key = encodeSnapshot({ seq: 2, time: 200, base: 0, entities: [b.snap, a.snap, c.snap, hurt.snap] });
    expect(second.recipients[1]).toMatchObject({ keep: false, count: 2, offset: delta.length, first: 0 });
    expect([...second.ids]).toEqual([1, 3]);
    a.viewer.base = b.viewer.base = 2;
    const third = build(3, [a, b, { ...c, cell: 3 }, hurt, actor(5, 3, 1)]);
    expect([...third.ids]).toEqual([2, 5, 1, 5]);
    expect(third.bytes.subarray(0, third.recipients[0].length)).toEqual(encodeSnapshot({
      seq: 3, base: 2, time: 300, entities: [a.snap, [5, 3, 1, 0, 100]],
    }));
    expect([...second.bytes]).toEqual([...delta, ...key]);
  });

  it('非零偏移写入清空保留位，不覆盖前后字节', () => {
    const frame = { seq: 1, time: 0, base: 0, entities: [actor(1, 0, 1).snap] };
    const bytes = new Uint8Array(snapshotByteLength(1) + 4).fill(255);
    writeSnapshot(new DataView(bytes.buffer, 1), 2, frame);
    expect([...bytes]).toEqual([255, 255, 255, ...encodeSnapshot(frame), 255]);
  });
});
