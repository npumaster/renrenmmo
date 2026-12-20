import type { ServerMsg } from '@mmo/shared';
import { DISCONNECT_BYTES, encodeControl, SNAPSHOT_DROP_BYTES, type Encoded, type WireStats } from './connection';
import { Durations, type WorldProfile } from './metrics';
import type { Accept, Intent, Peer, Receiver } from './socketEndpoint';

export type Incoming = { id: number; event: 'open' | 'close' } |
  { id: number; event: 'input'; msg: Intent; receivedAt: number };
export interface Writes {
  type: 'write';
  serial: number;
  // 每两项为连接号、指令。非负指令索引本批控制消息，负值为二进制段的相反长度。
  ops: Int32Array<ArrayBuffer>;
  controls: Encoded[];
  frames: Uint8Array<ArrayBuffer>;
  snapshots: number;
  written?: Uint8Array<SharedArrayBuffer>;
}
export type ToGateway = Writes | { type: 'close'; id: number; code: number; reason: string } |
  { type: 'consumed'; count: number } | { type: 'statsRead' } | { type: 'stop' };
export type FromGateway = { type: 'ready'; port: number } | { type: 'inputs'; events: Incoming[] } |
  { type: 'ack'; serial: number; sent?: Uint8Array<ArrayBuffer>; wire: Required<WireStats>; began?: number; ended?: number } |
  { type: 'stats'; buffered: number; wire: Required<WireStats>; rejected: number };

interface Remote {
  open: boolean;
  queued: number;
  serial: number;
  slot: number;
  latest?: Receipt;
  snapshotSlot: number;
  receiver: Receiver;
}
interface Receipt {
  peers: Remote[];
  costs: number[];
  callbacks: ((sent: boolean) => void)[];
  size: number;
  start: number;
  posted: number;
  written?: Uint8Array<SharedArrayBuffer>;
}
const MAX_PENDING = 32 << 20;
const MAX_BATCHES = 256;
const MAX_COMMANDS = 4096;
export const LEAVE_BATCH_SIZE = 32;
export const LEAVE_BATCH_MS = 4;

export class GatewayMetrics {
  readonly ack = new Durations();
  readonly batchWait = new Durations();
  readonly queue = new Durations();
  readonly write = new Durations();
  readonly returnWait = new Durations();
  readonly input = new Durations();
  readonly counts = { batches: 0, bytesInFlight: 0, peakBytes: 0, rejected: 0, overloadCloses: 0, restarts: 0 };
}

/** 每个线程实例独占一条通道。世界线程只保存逻辑连接，不把实体或 socket 交给对方。 */
export class GatewayBridge {
  private readonly peers = new Map<number, Remote>();
  private readonly incoming: Incoming[][] = [];
  private cursor = 0;
  private closes = 0;
  private resume?: NodeJS.Immediate;
  private readonly pending = new Map<number, Receipt>();
  private readonly indexes = new Map<Encoded, number>();
  private lastMessage?: ServerMsg;
  private lastData?: Encoded;
  private lastIndex = 0;
  private ops = new Int32Array(MAX_COMMANDS * 2);
  private readonly freeFlags: Uint8Array<SharedArrayBuffer>[] = [];
  private used = 0;
  private readonly frames: Uint8Array[] = [];
  private frameSize = 0;
  private serial = 0;
  private current?: Receipt;
  private scheduled?: NodeJS.Immediate;
  private stopped = false;
  private lastWire: Required<WireStats> = { bytes: 0, skippedSnapshots: 0, slowDisconnects: 0,
    sentSnapshots: 0, controlWrites: 0, controlMessages: 0 };
  private rejected = 0;
  buffered = 0;

  constructor(private readonly accept: Accept, private readonly post: (msg: ToGateway) => void,
    private readonly wire: Required<WireStats>, private readonly metrics: GatewayMetrics,
    private readonly profile?: WorldProfile, private readonly earlyAck = false) {}

  receive(msg: Exclude<FromGateway, { type: 'ready' }>): void {
    if (this.stopped) return;
    if (msg.type === 'inputs') {
      this.incoming.push(msg.events);
      if (this.closes < LEAVE_BATCH_SIZE) this.drainInputs();
      return;
    }
    if (msg.type === 'ack' && !this.pending.has(msg.serial)) return;
    // 实际写入计数只取线程增量，不能用排队条数代替。新线程从零计数。
    for (const name of Object.keys(this.lastWire) as (keyof WireStats)[]) {
      this.wire[name] += msg.wire[name] - this.lastWire[name];
    }
    this.lastWire = msg.wire;
    if (msg.type === 'stats') {
      this.buffered = msg.buffered;
      this.metrics.counts.rejected += msg.rejected - this.rejected;
      this.rejected = msg.rejected;
      this.post({ type: 'statsRead' });
    } else {
      const receipt = this.pending.get(msg.serial)!;
      this.pending.delete(msg.serial);
      const now = performance.now();
      this.metrics.ack.add(now - receipt.start);
      if (this.profile && msg.began !== undefined && msg.ended !== undefined) {
        this.metrics.batchWait.add(receipt.posted - receipt.start);
        this.metrics.queue.add(msg.began - receipt.posted);
        this.metrics.write.add(msg.ended - msg.began);
        this.metrics.returnWait.add(now - msg.ended);
      }
      this.release(receipt, receipt.written ?? msg.sent);
      // 只回收当前通道已收到回执的槽。旧线程失效时连池一起丢弃。
      if (receipt.written) this.freeFlags.push(receipt.written);
    }
  }

  private drainInputs(): void {
    // 集中离场会同步清理视野、战斗与存档。限制每轮离场数，后续输入不能越过之前的断线。
    while (this.incoming.length && this.closes < LEAVE_BATCH_SIZE) {
      const events = this.incoming[0];
      while (this.cursor < events.length && this.closes < LEAVE_BATCH_SIZE) {
        const event = events[this.cursor++];
        const peer = this.peers.get(event.id);
        if (event.event === 'open') this.connect(event.id);
        else if (event.event === 'close') {
          this.peers.delete(event.id);
          if (peer) { peer.open = false; peer.receiver.closed(); }
          this.closes++;
          this.resume ??= setImmediate(() => {
            this.resume = undefined;
            this.closes = 0;
            this.drainInputs();
          });
        } else if (event.event === 'input' && peer?.open) {
          this.metrics.input.add(performance.now() - event.receivedAt);
          peer.receiver.message(event.msg, event.receivedAt);
        }
      }
      if (this.cursor === events.length) {
        this.incoming.shift();
        this.cursor = 0;
        this.post({ type: 'consumed', count: events.length });
      }
    }
  }

  private connect(id: number): void {
    const peer: Remote = { open: true, queued: 0, serial: -1, slot: 0, snapshotSlot: 0, receiver: undefined! };
    const close = (code: number, reason: string) => {
      if (!peer.open) return;
      peer.open = false;
      this.flush();
      this.post({ type: 'close', id, code, reason });
    };
    const endpoint: Peer = {
      get open() { return peer.open; },
      close,
      conn: {
        canSend: () => peer.open,
        snapshotPendingPost: complete => this.current?.callbacks[peer.snapshotSlot] === complete,
        snapshotWritten: this.earlyAck ? complete => {
          const batch = peer.latest;
          return !!(peer.open && batch?.written && batch.callbacks[peer.snapshotSlot] === complete &&
            Atomics.load(batch.written, peer.snapshotSlot) === 1);
        } : undefined,
        send: msg => {
          if (!peer.open) return;
          const sample = this.profile?.inTick ? this.profile.tickEnqueue : this.profile?.outsideEnqueue;
          const at = sample?.start() ?? -1;
          // 同一对象连续广播时复用本批索引；背压和额度始终逐个连接计算。
          const repeated = msg === this.lastMessage;
          const data = repeated ? this.lastData! : encodeControl(msg, this.profile);
          if (data.transient && peer.queued > SNAPSHOT_DROP_BYTES) { sample?.finish(at); return; }
          const receipt = this.reserve(peer, data.size);
          if (!receipt) {
            if (!data.transient) {
              this.metrics.counts.overloadCloses++;
              this.wire.slowDisconnects++;
              close(1013, 'overload');
            }
            sample?.finish(at);
            return;
          }
          if (!repeated) {
            let index = this.indexes.get(data);
            if (index === undefined) { index = this.indexes.size; this.indexes.set(data, index); }
            this.lastMessage = msg;
            this.lastData = data;
            this.lastIndex = index;
          }
          this.append(id, this.lastIndex, receipt);
          sample?.finish(at);
        },
        sendSnapshotAsync: (bytes, complete) => {
          const receipt = peer.open && peer.queued <= SNAPSHOT_DROP_BYTES && this.reserve(peer, bytes.byteLength);
          if (!receipt) { this.wire.skippedSnapshots++; complete(false); return; }
          // 投递可能发生在 setImmediate 内。只在有快照时提前结束本轮，避免多等一轮模拟。
          if (!receipt.callbacks.length) queueMicrotask(() => {
            if (this.current === receipt && !this.stopped) this.flush();
          });
          if (this.earlyAck) peer.latest = receipt;
          peer.snapshotSlot = receipt.callbacks.length;
          receipt.callbacks.push(complete);
          this.frames.push(bytes);
          this.frameSize += bytes.length;
          this.append(id, -bytes.length, receipt);
        },
      },
    };
    peer.receiver = this.accept(endpoint);
    this.peers.set(id, peer);
  }

  private reserve(peer: Remote, size: number): Receipt | undefined {
    const counts = this.metrics.counts;
    // 按每个收件人的逻辑字节收费，即使同一条广播只过一次线程边界。
    size += 8;
    if (peer.queued + size > DISCONNECT_BYTES || counts.bytesInFlight + size > MAX_PENDING ||
        this.pending.size >= MAX_BATCHES) return;
    if (!this.current) {
      this.current = { peers: [], costs: [], callbacks: [], size: 0, start: performance.now(), posted: 0 };
      this.scheduled = setImmediate(() => this.flush());
    }
    const batch = this.current;
    batch.size += size;
    // 同一轮的聊天、场景广播和快照复用额度槽，归还时不用逐条遍历或按连接号重新查询。
    if (peer.serial !== this.serial) {
      peer.serial = this.serial;
      peer.slot = batch.peers.length;
      batch.peers.push(peer);
      batch.costs.push(size);
    } else batch.costs[peer.slot] += size;
    peer.queued += size;
    counts.bytesInFlight += size;
    counts.peakBytes = Math.max(counts.peakBytes, counts.bytesInFlight);
    return batch;
  }

  private append(id: number, code: number, batch: Receipt): void {
    this.ops[this.used++] = id;
    this.ops[this.used++] = code;
    if (this.used === this.ops.length || batch.size >= 512 * 1024) this.flush();
  }

  private flush(): void {
    const receipt = this.current;
    if (!receipt) return;
    clearImmediate(this.scheduled);
    this.current = undefined;
    const packAt = this.profile?.gatewayPack.start() ?? -1;
    // 多个连接可能引用同一分片的不同子段，不能转移原缓冲使其余连接失效。
    const frames = new Uint8Array(this.frameSize);
    let at = 0;
    for (const frame of this.frames) { frames.set(frame, at); at += frame.length; }
    const serial = ++this.serial;
    this.pending.set(serial, receipt);
    this.metrics.counts.batches++;
    const small = this.used < this.ops.length / 2;
    const ops = small ? this.ops.slice(0, this.used) : this.ops.subarray(0, this.used);
    if (!small) this.ops = new Int32Array(MAX_COMMANDS * 2);
    const snapshots = receipt.callbacks.length;
    if (this.earlyAck && snapshots) {
      const flags = this.freeFlags.pop();
      receipt.written = flags ? flags.fill(0, 0, snapshots) : new Uint8Array(new SharedArrayBuffer(MAX_COMMANDS));
    }
    const controls = [...this.indexes.keys()];
    this.profile?.gatewayPack.finish(packAt);
    const postAt = this.profile?.gatewayPost.start() ?? -1;
    if (this.profile) receipt.posted = performance.now();
    this.post({ type: 'write', serial, ops, frames, controls, snapshots, written: receipt.written });
    this.profile?.gatewayPost.finish(postAt);
    this.used = this.frames.length = this.frameSize = 0;
    this.lastMessage = this.lastData = undefined;
    this.indexes.clear();
  }

  private release(receipt: Receipt, sent?: Uint8Array): void {
    this.metrics.counts.bytesInFlight -= receipt.size;
    for (let i = 0; i < receipt.peers.length; i++) {
      const peer = receipt.peers[i];
      peer.queued -= receipt.costs[i];
      if (peer.latest === receipt) peer.latest = undefined;
    }
    receipt.callbacks.forEach((done, index) => done(sent?.[index] === 1));
  }

  stop(): void {
    if (this.stopped) return;
    this.stopped = true;
    const at = performance.now();
    clearImmediate(this.scheduled);
    clearImmediate(this.resume);
    this.incoming.length = 0;
    for (const peer of this.peers.values()) peer.open = false;
    if (this.current) this.release(this.current);
    this.current = undefined;
    this.frames.length = this.freeFlags.length = 0;
    this.indexes.clear();
    this.lastMessage = this.lastData = undefined;
    for (const receipt of this.pending.values()) this.release(receipt);
    this.pending.clear();
    // 先一并解除操作权。旧连接的 PvP、组队和遗迹计时不受排队次序影响。
    for (const peer of this.peers.values()) peer.receiver.lost?.(at);
    const remaining = this.peers.entries();
    const drain = () => {
      const start = performance.now();
      let count = 0;
      for (const [id, peer] of remaining) {
        this.peers.delete(id);
        peer.receiver.closed();
        if (++count >= LEAVE_BATCH_SIZE || performance.now() - start >= LEAVE_BATCH_MS) break;
      }
      if (this.peers.size) setImmediate(drain);
    };
    drain();
  }
}
