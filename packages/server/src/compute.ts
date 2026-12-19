import { Worker } from 'node:worker_threads';
import type { GameMap, Point } from '@mmo/shared';
import { errorText } from './errors';
import { Durations } from './metrics';
import { FrameBuffer, type PackedFrame } from './syncFrame';
import type { SyncBatch, SyncInput } from './snapshots';

export interface PathJob { id: number; seq: number; from: Point; to: Point }
export interface PathResult extends PathJob { path: Point[] | null }
export const PATH_BATCH = 32;
type PathDone = (batch: PathJob[], result: PathResult[] | null) => void;
type SyncDone = (out: SyncBatch | null, more?: boolean) => void;
type Status = 'idle' | 'busy' | 'offline';
export interface WorldCompute {
  readonly pathCapacity: number;
  readonly hasPaths: boolean;
  readonly sync?: { readonly status: Status; run(input: SyncInput, done: SyncDone): void };
  submit(jobs: PathJob[], done: PathDone, valid?: (job: PathJob) => boolean): void;
}

/** 每条线程至多占有一个批次。尚未派发的任务留在主线程，允许新意图使其失效。 */
class Lane<I, O> {
  private worker?: Worker;
  private done?: (value: O | null) => void;
  private stopped = false;
  private retry?: NodeJS.Timeout;

  constructor(private readonly role: 'path' | 'sync', private readonly map?: GameMap,
    private readonly shard = 0, private readonly count = 1) { this.start(); }

  get status(): Status { return !this.worker ? 'offline' : this.done ? 'busy' : 'idle'; }

  private start(): void {
    const worker = new Worker(new URL('./worker.mjs', import.meta.url), {
      workerData: { role: this.role, map: this.map, shard: this.shard, count: this.count },
    });
    this.worker = worker;
    worker.on('message', (result: O) => {
      if (this.stopped) return;
      const done = this.done;
      this.done = undefined;
      done?.(result);
    });
    worker.on('error', err => console.error(`[计算线程] ${this.role}：${errorText(err)}`));
    worker.on('exit', () => {
      this.worker = undefined;
      const done = this.done;
      this.done = undefined;
      if (!this.stopped) {
        done?.(null);
        this.retry = setTimeout(() => this.start(), 1000);
      }
    });
  }

  run(input: I, done: (value: O | null) => void): void {
    this.done = done;
    this.worker!.postMessage(input);
  }

  close(): void {
    this.stopped = true;
    clearTimeout(this.retry);
    void this.worker?.terminate();
  }
}

class SyncPool {
  private readonly lanes: Lane<PackedFrame, SyncBatch>[];
  private readonly buffer = new FrameBuffer();
  private active = false;
  private stopped = false;
  private delivery?: NodeJS.Immediate;

  constructor(count: number) {
    this.lanes = Array.from({ length: count }, (_, shard) => new Lane('sync', undefined, shard, count));
  }

  get status(): Status {
    // 任一分片还在读取时，即使另一线程已退出也不能提前切到下一帧。
    if (this.active) return 'busy';
    return this.lanes.some(lane => lane.status === 'offline') ? 'offline' : 'idle';
  }

  run(input: SyncInput, done: SyncDone): void {
    this.active = true;
    const frame = this.buffer.pack(input);
    let remaining = this.lanes.length;
    // 多个分片常在同一次事件循环里同时返回。共用一个发送预算，给寻路、存档和模拟留出轮次。
    const ready: SyncBatch[] = [];
    let offset = 0;
    const sendPart = () => {
      const batch = ready[0];
      if (!batch) {
        this.active = false;
        done(null, false);
        return false;
      }
      const end = Math.min(offset + 256, batch.recipients.length);
      const part = offset === 0 && end === batch.recipients.length
        ? batch : { ...batch, recipients: batch.recipients.slice(offset, end) };
      offset = end;
      if (offset === batch.recipients.length) {
        ready.shift();
        offset = 0;
      }
      this.active = remaining > 0 || ready.length > 0;
      done(part, this.active);
      return ready.length > 0 && !this.stopped;
    };
    const deliver = () => {
      this.delivery = undefined;
      // 第一批尚未用掉 15 ms 时可接续一批，避免每次都和整轮控制消息争抢事件循环。
      const start = performance.now();
      if (!sendPart()) return;
      if (performance.now() - start < 15 && !sendPart()) return;
      this.delivery = setImmediate(deliver);
    };
    for (const lane of this.lanes) lane.run(frame, batch => {
      remaining--;
      if (batch) ready.push(batch);
      if (!this.delivery && (ready.length || !remaining)) this.delivery = setImmediate(deliver);
    });
  }

  close(): void {
    this.stopped = true;
    clearImmediate(this.delivery);
    for (const lane of this.lanes) lane.close();
  }
}

interface PathRequest {
  jobs: PathJob[];
  next: number;
  done: PathDone;
  valid?: (job: PathJob) => boolean;
  queuedAt: number;
}

export class ComputePool implements WorldCompute {
  private readonly paths: Lane<PathJob[], { paths: PathResult[]; elapsed: number }>[];
  private readonly pending: PathRequest[] = [];
  private waiting = 0;
  readonly pathQueue = new Durations();
  readonly pathCompute = new Durations();
  readonly pathRoundTrip = new Durations();
  readonly sync?: SyncPool;
  constructor(map: GameMap, pathCount: number, syncCount: number, private readonly batchSize = PATH_BATCH) {
    this.paths = Array.from({ length: pathCount }, () => new Lane('path', map));
    if (syncCount) this.sync = new SyncPool(syncCount);
  }
  get pathCapacity(): number {
    // 每个在线线程至多预留两批，避免快线程算完还要等下一个 50ms 模拟步。
    const slots = this.paths.reduce((n, lane) => n + (lane.status === 'idle' ? 3 : lane.status === 'busy' ? 2 : 0), 0);
    return Math.max(0, slots * this.batchSize - this.waiting);
  }
  get hasPaths(): boolean { return this.paths.some(lane => lane.status !== 'offline'); }
  submit(jobs: PathJob[], done: PathDone, valid?: (job: PathJob) => boolean): void {
    this.waiting += jobs.length;
    this.pending.push({ jobs, next: 0, done, valid, queuedAt: performance.now() });
    this.dispatch();
  }

  private dispatch(): void {
    if (!this.hasPaths) {
      this.waiting = 0;
      for (const req of this.pending.splice(0)) req.done(req.jobs.slice(req.next), null);
      return;
    }
    for (const lane of this.paths) {
      if (!this.waiting) break;
      if (lane.status !== 'idle') continue;
      while (this.pending.length) {
        const req = this.pending[0], batch: PathJob[] = [];
        while (req.next < req.jobs.length && batch.length < this.batchSize) {
          const job = req.jobs[req.next++];
          this.waiting--;
          if (!req.valid || req.valid(job)) batch.push(job);
        }
        if (req.next === req.jobs.length) this.pending.shift();
        if (!batch.length) continue;
        const started = performance.now();
        this.pathQueue.add(started - req.queuedAt);
        lane.run(batch, result => {
          this.pathRoundTrip.add(performance.now() - started);
          if (result) this.pathCompute.add(result.elapsed);
          req.done(batch, result?.paths ?? null);
          this.dispatch();
        });
        break;
      }
    }
  }
  close(): void { this.sync?.close(); for (const lane of this.paths) lane.close(); }
}
