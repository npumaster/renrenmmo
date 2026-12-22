import { WebSocket } from 'ws';
import { encode, SNAPSHOT_EVERY_TICKS, TICK_MS } from '@mmo/shared';
import type { CHAT_VERSION, ServerMsg } from '@mmo/shared';
import type { Connection } from './entity';
import type { WorldProfile } from './metrics';

export const SNAPSHOT_DROP_BYTES = 1 << 20;
export const DISCONNECT_BYTES = 8 << 20;
const TEXT_FRAME = { binary: false } as const;

// 同一条广播发给很多玩家时只序列化一次。
export interface Encoded { text: string; size: number; publicChat: boolean; scene: boolean; transient: boolean }
const encoded = new WeakMap<ServerMsg, Encoded>();

export function isTransient(msg: ServerMsg): boolean {
  return msg.t === 'snap' || msg.t === 'threatState' || msg.t === 'hit' || msg.t === 'heal' || msg.t === 'attackMiss';
}

/** 排队时固定内容，避免跨线程传递仍会被模拟修改的对象。 */
export function encodeControl(msg: ServerMsg, profile?: WorldProfile): Encoded {
  let data = encoded.get(msg);
  if (!data) {
    const at = profile?.encodeControl.start() ?? -1;
    const text = encode(msg);
    const publicChat = msg.t === 'chatMessage' && msg.requestId === undefined &&
      (msg.channel === 'world' || msg.channel === 'alliance');
    const scene = msg.t === 'enter' || msg.t === 'leave' || msg.t === 'combatTarget' ||
      msg.t === 'monsterTarget' || msg.t === 'threatState';
    data = { text, size: Buffer.byteLength(text), publicChat, scene, transient: isTransient(msg) };
    encoded.set(msg, data);
    profile?.encodeControl.finish(at);
  }
  return data;
}

// 同步广播时，只有前缀和本条消息都相同的收件人才能共享这一段。混合批次仍按原顺序拼接。
interface ChatRun { text: string; packet?: Buffer }
const chatRuns = new Map<Encoded, Map<ChatRun | undefined, ChatRun>>();
function appendChat(prefix: ChatRun | undefined, message: Encoded): ChatRun {
  let runs = chatRuns.get(message);
  if (!runs) {
    // 只在本轮事件循环中查找前缀。后续仅由尚未发送的连接保留各自需要的段。
    if (!chatRuns.size) setImmediate(() => chatRuns.clear());
    runs = new Map();
    chatRuns.set(message, runs);
  }
  let run = runs.get(prefix);
  if (!run) {
    run = { text: prefix ? prefix.text + ',' + message.text : message.text };
    runs.set(prefix, run);
  }
  return run;
}

const pendingFlushes = new Set<() => void>();
let flushScheduled = false;
const broadcasts = new Set<() => void>();
let broadcastTimer: NodeJS.Timeout | undefined;

// 群聊和非回执的场景广播可随下一条控制消息或快照发出。无快照时最多聚合一个快照周期。
function scheduleBroadcast(flush: () => void): void {
  broadcasts.add(flush);
  broadcastTimer ??= setTimeout(() => {
    broadcastTimer = undefined;
    for (const send of broadcasts) scheduleFlush(send);
    broadcasts.clear();
  }, TICK_MS * SNAPSHOT_EVERY_TICKS);
}

/** 千人团战不能用一整轮微任务连续写 socket，否则计时器无法推进模拟。 */
function scheduleFlush(flush: () => void): void {
  pendingFlushes.add(flush);
  if (flushScheduled) return;
  flushScheduled = true;
  setImmediate(flushControls);
}

function flushControls(): void {
  const deadline = performance.now() + 4;
  let count = 0;
  for (const flush of pendingFlushes) {
    pendingFlushes.delete(flush);
    flush();
    if (++count >= 128 || performance.now() >= deadline) break;
  }
  if (pendingFlushes.size) setImmediate(flushControls);
  else flushScheduled = false;
}

export interface WireStats {
  bytes: number;
  skippedSnapshots: number;
  slowDisconnects: number;
  sentSnapshots?: number;
  controlWrites?: number;
  controlMessages?: number;
}

export function createConnection(
  ws: Pick<WebSocket, 'readyState' | 'bufferedAmount' | 'terminate' | 'send'>,
  chatVersion?: typeof CHAT_VERSION,
  stats?: WireStats,
  batchControls = false,
  socket?: Pick<import('node:net').Socket, 'cork' | 'uncork'>,
  profile?: WorldProfile,
  onSlowDisconnect?: () => void,
): Connection & { sendEncoded(data: Encoded): void } {
  const pending: string[] = [];
  let chatTail: ChatRun | undefined;
  let count = 0;
  let queued = 0;
  let queuedAt = -1;
  function recordControls(messages: number, bytes: number): void {
    if (!stats) return;
    stats.bytes += bytes;
    stats.controlWrites = (stats.controlWrites ?? 0) + 1;
    stats.controlMessages = (stats.controlMessages ?? 0) + messages;
  }
  function flush(): void {
    // 快照会主动提前提交该连接的控制消息，删除已排队回调，避免重复占用发送额度。
    pendingFlushes.delete(flush);
    broadcasts.delete(flush);
    if (!pending.length) return;
    if (ws.readyState === WebSocket.OPEN) {
      if (queuedAt >= 0) profile!.controlWait.add(performance.now() - queuedAt);
      const packAt = profile?.packControl.start() ?? -1;
      let data: string | Buffer;
      if (chatTail && pending.length === 1) {
        // 公共群聊整批只编码一次 UTF-8；明确指定文本帧，不能让客户端当作二进制快照。
        chatTail.packet ??= Buffer.from(count === 1 ? chatTail.text : '[' + chatTail.text + ']');
        data = chatTail.packet;
      } else {
        data = count === 1 ? pending[0] : '[' + pending.join(',') + ']';
      }
      profile?.packControl.finish(packAt);
      const writeAt = profile?.controlWrite.start() ?? -1;
      if (typeof data === 'string') ws.send(data);
      else ws.send(data, TEXT_FRAME);
      profile?.controlWrite.finish(writeAt);
      recordControls(count, queued + (count === 1 ? 0 : count + 1));
    }
    pending.length = 0;
    chatTail = undefined;
    count = 0;
    queued = 0;
  }
  function canSend(): boolean {
    if (ws.readyState !== WebSocket.OPEN) return false;
    if (ws.bufferedAmount + queued <= DISCONNECT_BYTES) return true;
    // 连可靠回执也无法排队时立即断开，让对端结束本次会话。
    if (stats) stats.slowDisconnects++;
    onSlowDisconnect?.();
    ws.terminate();
    return false;
  }

  return {
    chatVersion,
    canSend,
    sendSnapshot(bytes) {
      if (!canSend()) return false;
      const stream = pending.length ? socket : undefined;
      stream?.cork();
      try {
        if (pending.length) flush();
        if (ws.bufferedAmount > SNAPSHOT_DROP_BYTES) {
          if (stats) stats.skippedSnapshots++;
          return false;
        }
        const writeAt = profile?.snapshotWrite.start() ?? -1;
        ws.send(bytes);
        profile?.snapshotWrite.finish(writeAt);
        if (stats) {
          stats.bytes += bytes.byteLength;
          stats.sentSnapshots = (stats.sentSnapshots ?? 0) + 1;
        }
        return true;
      } finally {
        if (stream) {
          const at = profile?.uncork.start() ?? -1;
          stream.uncork();
          profile?.uncork.finish(at);
        }
      }
    },
    send(msg) {
      if (!canSend() || (isTransient(msg) && ws.bufferedAmount + queued > SNAPSHOT_DROP_BYTES)) return;
      enqueue(encodeControl(msg, profile));
    },
    sendEncoded(data) {
      // 网关在实际写出端按 socket 缓冲复核，不能只看跨线程在途额度。
      if (!canSend() || (data.transient && ws.bufferedAmount + queued > SNAPSHOT_DROP_BYTES)) return;
      enqueue(data);
    },
  };

  function enqueue(data: Encoded): void {
    if (!batchControls) {
      ws.send(data.text);
      recordControls(1, data.size);
      return;
    }
    if (profile && !count) queuedAt = profile.queueStart();
    if (data.publicChat) {
      const run = appendChat(chatTail, data);
      if (chatTail) pending[pending.length - 1] = run.text;
      else pending.push(run.text);
      chatTail = run;
    } else {
      chatTail = undefined;
      pending.push(data.text);
    }
    count++;
    queued += data.size;
    if (queued >= 64 * 1024) flush();
    else if (data.publicChat || (socket && data.scene)) {
      // 队列非空时已有广播或更早的普通调度，不必为每条群聊再次入队。
      if (count === 1) scheduleBroadcast(flush);
    } else scheduleFlush(flush);
  }
}
