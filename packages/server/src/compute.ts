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
type SyncResult = { batch: SyncBatch; elapsed: number };
interface SyncChannel { readonly status: Status; run(input: SyncInput, done: SyncDone): void }
type Status = 'idle' | 'busy' | 'offline';
export interface WorldCompute {
  readonly pathCapacity: number;
  readonly hasPaths: boolean;
  readonly sync?: SyncChannel;
  readonly syncAlt?: SyncChannel;
  readonly workerViews?: boolean;
  submit(jobs: PathJob[], done: PathDone, valid?: (job: PathJob) => boolean): void;
}

/** 每条线程至多占有一个批次。尚未派发的任务留在主线程，允许新意图使其失效。 */
class Lane<I, O> {
  private worker?: Worker;
  private done?: (value: O | null) => void;
  private stopped = false;
  private retry?: NodeJS.Timeout;

  constructor(private readonly role: 'path' | 'sync', private readonly map?: GameMap,
    private readonly shard = 0, private readonly count = 1, private readonly stride = 1) { this.start(); }

  get status(): Status { return !this.worker ? 'offline' : this.done ? 'busy' : 'idle'; }
  get activeMs(): number { return this.worker?.performance.eventLoopUtilization().active ?? 0; }

  private start(): void {
    const worker = new Worker(new URL('./worker.mjs', import.meta.url), {
      workerData: { role: this.role, map: this.map, shard: this.shard, count: this.count, stride: this.stride },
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

/** 两组采样和编码可以重叠，但投递必须共享主线程时间，按分片轮转。 */
class Deliveries {
  private readonly ready: ((limit: number) => number)[] = [];
  private scheduled?: NodeJS.Immediate;
  private stopped = false;
  private perRecipient = 0;
  nextTick = Infinity;
  readonly compute = new Durations();
  readonly roundTrip = new Durations();
  readonly queue = new Durations();
  readonly pack = new Durations();

  enqueue(part: (limit: number) => number): void {
    if (this.stopped) return;
    this.ready.push(part);
    this.scheduled ??= setImmediate(this.drain);
  }

  private readonly drain = () => {
    let start = performance.now();
    // 每轮先推进一个完整批次。若首批也按剩余时间缩小，持续高负载会让快照饿死。
    const deadline = Math.min(start + 15, this.nextTick);
    let limit = 256;
    do {
      const next = this.ready.shift()!;
      const remaining = next(limit);
      const end = performance.now();
      if (remaining > 0) {
        this.ready.push(next);
        const cost = (end - start) / limit;
        this.perRecipient = this.perRecipient ? this.perRecipient * .75 + cost * .25 : cost;
      }
      start = end;
      limit = Math.min(256, Math.floor((deadline - start) / (this.perRecipient || .02)));
    } while (this.ready.length && limit >= 64);
    this.scheduled = this.ready.length && !this.stopped ? setImmediate(this.drain) : undefined;
  };

  close(): void {
    this.stopped = true;
    clearImmediate(this.scheduled);
    this.ready.length = 0;
  }
}

class SyncPool {
  private readonly lanes: Lane<PackedFrame, SyncResult>[];
  private readonly buffer = new FrameBuffer();
  private active = false;

  constructor(count: number, private readonly deliveries: Deliveries, stride: number) {
    this.lanes = Array.from({ length: count }, (_, shard) => new Lane('sync', undefined, shard, count, stride));
  }

  get activeMs(): number[] { return this.lanes.map(lane => lane.activeMs); }

  get status(): Status {
    // 任一分片还在读取时，即使另一线程已退出也不能提前切到下一帧。
    if (this.active) return 'busy';
    return this.lanes.some(lane => lane.status === 'offline') ? 'offline' : 'idle';
  }

  run(input: SyncInput, done: SyncDone): void {
    if (this.status !== 'idle') throw new Error('同步分组尚未交付完成');
    this.active = true;
    const start = performance.now();
    const frame = this.buffer.pack(input);
    const sent = performance.now();
    this.deliveries.pack.add(sent - start);
    let remaining = this.lanes.length;
    for (const lane of this.lanes) lane.run(frame, result => {
      const received = performance.now();
      if (result) {
        this.deliveries.compute.add(result.elapsed);
        this.deliveries.roundTrip.add(received - sent);
      }
      let offset = 0;
      this.deliveries.enqueue(limit => {
        const batch = result?.batch;
        this.deliveries.queue.add(performance.now() - received);
        const size = batch?.recipients.length ?? 0;
        const end = Math.min(offset + limit, size);
        const part = !batch || (offset === 0 && end === size)
          ? batch : { ...batch, recipients: batch.recipients.slice(offset, end) };
        offset = end;
        if (end === size) remaining--;
        this.active = remaining > 0;
        // 非末片退出也要通知发布者，不能把部分成功当作整组提交。
        done(part ?? null, this.active);
        return size - end;
      });
    });
  }

  close(): void {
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
  readonly deliveries = new Deliveries();
  readonly sync?: SyncPool;
  readonly syncAlt?: SyncPool;
  constructor(map: GameMap, pathCount: number, syncCount: number, private readonly batchSize = PATH_BATCH,
    stagger = false, readonly workerViews = false) {
    this.paths = Array.from({ length: pathCount }, () => new Lane('path', map));
    if (stagger && syncCount >= 2) {
      this.sync = new SyncPool(Math.ceil(syncCount / 2), this.deliveries, 2);
      this.syncAlt = new SyncPool(Math.floor(syncCount / 2), this.deliveries, 2);
    } else if (syncCount) this.sync = new SyncPool(syncCount, this.deliveries, 1);
  }
  get pathCapacity(): number {
    // 每个在线线程至多预留两批，避免快线程算完还要等下一个 50ms 模拟步。
    const slots = this.paths.reduce((n, lane) => n + (lane.status === 'idle' ? 3 : lane.status === 'busy' ? 2 : 0), 0);
    return Math.max(0, slots * this.batchSize - this.waiting);
  }
  get hasPaths(): boolean { return this.paths.some(lane => lane.status !== 'offline'); }
  get workerActiveMs() {
    return { path: this.paths.map(lane => lane.activeMs), sync: this.sync?.activeMs ?? [], syncAlt: this.syncAlt?.activeMs ?? [] };
  }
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
  close(): void {
    this.deliveries.close();
    this.sync?.close();
    this.syncAlt?.close();
    for (const lane of this.paths) lane.close();
  }
}
