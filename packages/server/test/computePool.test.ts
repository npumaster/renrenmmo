import { describe, expect, it } from 'vitest';
import { decodeSnapshot, emptyMap, STATE_IDLE } from '@mmo/shared';
import { ComputePool, type PathJob } from '../src/compute';
import { Durations } from '../src/metrics';
import { SnapshotPlanner, type SyncBatch, type SyncInput } from '../src/snapshots';
import { FrameBuffer, unpackFrame } from '../src/syncFrame';

function frame(seq: number): SyncInput {
  return {
    seq, time: seq * 100, cols: 4,
    actors: Array.from({ length: 110 }, (_, i) => ({
      snap: [i + 1, 20 + i / 100 + (i === 2 ? seq : 0), 22, STATE_IDLE, 90000],
      player: i !== 109, cell: 0,
      viewer: i >= 108 ? undefined : {
        base: seq - 1, stable: seq !== 1, revision: 3, target: 107, attacker: 106, duel: 108,
      },
    })),
  };
}

function recipients(batches: SyncBatch[]) {
  return batches.flatMap(b => b.recipients.map(r => ({
    id: r.id, revision: r.revision, keep: r.keep,
    ids: b.ids.slice(r.first, r.first + r.count),
    bytes: b.bytes.slice(r.offset, r.offset + r.length),
  }))).sort((a, b) => a.id - b.id);
}

describe('分片同步与后台寻路', () => {
  it('共享帧复用时，断开连接的角色不会继承上一帧的观察者字段', () => {
    const buffer = new FrameBuffer();
    const input = frame(1);
    const first = buffer.pack(input);
    input.actors[0].viewer = undefined;
    const second = buffer.pack(input);
    expect(second.rows.buffer).toBe(first.rows.buffer);
    for (let i = 0; i < 4; i++) {
      const copy = unpackFrame(second, i, 4);
      expect(copy.actors[0].viewer).toBeUndefined();
      expect(copy.actors.map(a => a.snap)).toEqual(input.actors.map(a => a.snap));
      expect(copy.actors.filter(a => a.viewer).map(a => a.snap[0]))
        .toEqual(input.actors.filter(a => a.viewer && a.snap[0] % 4 === i).map(a => a.snap[0]));
    }
  });

  it('真实线程的分片、跨片邻居及增量快照与单线程逐字节一致', async () => {
    const pool = new ComputePool(emptyMap(), 0, 2);
    const reference = new SnapshotPlanner();
    try {
      for (const seq of [1, 2, 3]) {
        const input = frame(seq);
        // 静止的 2 号只补发一次，且能跨分片送到 1 号。
        input.actors[1].refresh = seq === 2;
        const results: SyncBatch[] = [];
        await new Promise<void>((resolve, reject) => {
          pool.sync!.run(input, (batch, more) => {
            if (!batch) return reject(new Error('同步线程异常退出'));
            results.push(batch);
            if (!more) resolve();
          });
          expect(pool.sync!.status).toBe('busy');
        });
        expect(pool.sync!.status).toBe('idle');
        expect(results).toHaveLength(2);
        expect(recipients(results)).toEqual(recipients([reference.build(input)]));
        const first = decodeSnapshot(recipients(results)[0].bytes)!;
        expect(first.entities.some(s => s[0] === 2)).toBe(seq !== 3);
      }
    } finally { pool.close(); }
  }, 15000);

  it('预算耗尽仍推进首批，未完成的分片排在其他就绪分片之后', async () => {
    const pool = new ComputePool(emptyMap(), 0, 0);
    try {
      pool.deliveries.nextTick = 0;
      const order: number[] = [];
      await new Promise<void>(resolve => {
        for (const id of [1, 2, 3]) {
          let remaining = 512;
          pool.deliveries.enqueue(limit => {
            order.push(id);
            remaining -= limit;
            if (order.length === 6) resolve();
            return remaining;
          });
        }
      });
      expect(order).toEqual([1, 2, 3, 1, 2, 3]);
    } finally { pool.close(); }
  });

  it('同一分片分轮交付，最后一个连接前保持忙碌且不会漏发或重发', async () => {
    const pool = new ComputePool(emptyMap(), 0, 1);
    try {
      const results: SyncBatch[] = [];
      const input = frame(1);
      for (let i = 111; i <= 270; i++) {
        input.actors.push({ ...input.actors[0], snap: [i, 20, 22, STATE_IDLE, 100] });
      }
      await new Promise<void>((resolve, reject) => {
        pool.sync!.run(input, (batch, more) => {
          if (!batch || pool.sync!.status !== (more ? 'busy' : 'idle')) return reject(new Error('分批投递状态错误'));
          results.push(batch);
          if (!more) resolve();
        });
      });
      expect(results.map(b => b.recipients.length)).toEqual([256, 12]);
      expect(recipients(results)).toEqual(recipients([new SnapshotPlanner().build(input)]));
    } finally { pool.close(); }
  }, 15000);

  it('奇偶组可同时持有不同世界帧，组内分片各有负载，增量和完整邻居与独立基准一致', async () => {
    const pool = new ComputePool(emptyMap(), 0, 4, 32, true);
    const plans = [new SnapshotPlanner(), new SnapshotPlanner()];
    try {
      for (const seq of [1, 2, 3]) {
        await Promise.all([pool.sync!, pool.syncAlt!].map(async (channel, phase) => {
          const input = frame(seq);
          input.time += phase * 50;
          for (const actor of input.actors) {
            if (actor.snap[0] % 2 !== phase) actor.viewer = undefined;
            actor.snap[1] += phase;
          }
          const results: SyncBatch[] = [];
          await new Promise<void>((resolve, reject) => {
            channel.run(input, (batch, more) => {
              if (!batch) return reject(new Error('同步线程异常退出'));
              results.push(batch);
              if (!more) resolve();
            });
            expect(() => channel.run(input, () => {})).toThrow(/尚未交付/);
          });
          expect(results.map(b => b.recipients.length)).toEqual([27, 27]);
          expect(recipients(results)).toEqual(recipients([plans[phase].build(input)]));
        }));
      }
      expect(pool.deliveries.compute.read().count).toBe(12);
    } finally { pool.close(); }
  }, 15000);

  it('空闲线程立即接续排队批次，过期命令不再提交，容量最终归还', async () => {
    const pool = new ComputePool(emptyMap(), 1, 0, 2);
    try {
      const jobs: PathJob[] = Array.from({ length: pool.pathCapacity }, (_, i) => ({
        id: i + 1, seq: 1, from: { x: 10, z: 10 }, to: { x: 15, z: 15 },
      }));
      expect(jobs).toHaveLength(6);
      let cancelled = false;
      const done: number[] = [];
      await new Promise<void>((resolve, reject) => {
        pool.submit(jobs, (_, results) => {
          if (!results) return reject(new Error('寻路线程异常退出'));
          done.push(...results.map(r => r.id));
          if (done.includes(6)) resolve();
        }, job => !(cancelled && job.id === 3));
        cancelled = true;
        expect(pool.pathCapacity).toBe(0);
      });
      expect(done).toEqual([1, 2, 4, 5, 6]);
      expect(pool.pathCapacity).toBe(6);
      expect(pool.pathCompute.read().count).toBe(3);
    } finally { pool.close(); }
  }, 15000);

  it('区分秒级事务等待和毫秒级模拟延迟', () => {
    const times = new Durations();
    for (const ms of [0, 24.2, 1000, 1000.1, 47903]) times.add(ms);
    expect(times.histogram()).toEqual([[0, 1], [25, 1], [1000, 1], [1010, 1], [47910, 1]]);
    expect(times.read()).toMatchObject({ p99: 47910, max: 47903 });
  });
});
