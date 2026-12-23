import { DayClock } from './dayClock';
import { MonsterClock, SnapshotClock } from './interpolation';
import { VALLEY_DAY_MS, CHAT_VERSION, CLOSE_CLIENT_TIMEOUT, CLOSE_MAP_MISMATCH, decodeServerPacket,
  decodeSnapshot, encode, GAME_PROTOCOL_VERSION, MAP_LAYOUT_VERSION, WS_PATH } from '@mmo/shared';
import type { ClientMsg, ServerMsg } from '@mmo/shared';

interface ClockSample {
  rtt: number;
  offset: number;
}

const FAST_PINGS = 5;
const FAST_PING_MS = 200;
const PING_MS = 1000;
const MAX_SAMPLES = 10;
const ENTRY_TIMEOUT_MS = 30_000;
const SILENT_MS = 10_000;
const PROBE_MS = 6000;

/**
 * 和游戏服务器的 WebSocket 连接。
 *
 * 除了收发消息，还通过 ping/pong 估算延迟和服务器时钟：
 * 插值其他玩家时需要知道“现在服务器时间是多少”。
 */
export class Net {
  /** 最近一次测到的往返延迟（毫秒）。 */
  rtt = 0;
  onMessage: (msg: ServerMsg) => void = () => {};
  /** code 是 WebSocket 关闭码，用来区分会话过期、地图更新等断开原因。 */
  onClose: (code: number) => void = () => {};

  private ws: WebSocket | null = null;
  private offset = 0;
  private readonly sky = new DayClock();
  private players = new SnapshotClock();
  private monsters = new MonsterClock();
  private samples: ClockSample[] = [];
  private pingTimer: ReturnType<typeof setTimeout> | undefined;
  private entryTimer?: ReturnType<typeof setTimeout>;
  private lastPong = 0;
  private probeAt?: number;
  private foreground = true;
  private pingsSent = 0;

  connect(token: string, entryId?: string, reconnect = false): void {
    // 始终连同源地址：开发时由 Vite 代理到游戏服务器，上线时由反向代理转发。
    const protocol = location.protocol === 'https:' ? 'wss' : 'ws';
    if (this.ws) this.close();
    let ws: WebSocket;
    try {
      ws = new WebSocket(`${protocol}://${location.host}${WS_PATH}`);
    } catch {
      this.onClose(1006);
      return;
    }
    ws.binaryType = 'arraybuffer';
    let lastFrame = 0;
    let awaitingKeyframe = false;
    this.ws = ws;
    this.players = new SnapshotClock();
    this.monsters = new MonsterClock();
    this.samples = [];
    this.pingsSent = 0;
    this.probeAt = undefined;
    // 覆盖握手卡住、已经打开却迟迟收不到入场结果两种情况。
    this.entryTimer = setTimeout(() => {
      if (this.ws === ws) this.fail(CLOSE_CLIENT_TIMEOUT);
    }, ENTRY_TIMEOUT_MS);

    ws.onopen = () => {
      if (this.ws !== ws) return;
      this.send({ t: 'join', token, mapVersion: MAP_LAYOUT_VERSION, chatVersion: CHAT_VERSION, protocolVersion: GAME_PROTOCOL_VERSION,
        entryId, reconnect: reconnect || undefined });
      this.lastPong = performance.now();
      this.ping();
    };
    ws.onmessage = (ev) => {
      if (this.ws !== ws) return;
      if (ev.data instanceof ArrayBuffer) {
        const frame = decodeSnapshot(new Uint8Array(ev.data));
        if (!frame || (frame.base !== 0 && frame.base !== lastFrame)) {
          if (!awaitingKeyframe) this.send({ t: 'syncReady' });
          awaitingKeyframe = true;
          lastFrame = 0;
          return;
        }
        lastFrame = frame.seq;
        awaitingKeyframe = false;
        const serverNow = this.serverNow();
        this.players.observe(frame.time, serverNow);
        this.monsters.observe(frame.time, serverNow);
        this.onMessage({ t: 'snap', time: frame.time, entities: frame.entities });
        return;
      }
      if (typeof ev.data !== 'string') return;
      for (const msg of decodeServerPacket(ev.data)) {
        if (msg.t === 'pong') { this.onPong(msg.c, msg.s); continue; }
        if (msg.t === 'welcome' || msg.t === 'createCharacter') clearTimeout(this.entryTimer);
        if (msg.t === 'welcome') {
          if (msg.mapVersion !== MAP_LAYOUT_VERSION || msg.protocolVersion !== GAME_PROTOCOL_VERSION ||
              !Number.isFinite(msg.serverTime) || !Number.isFinite(msg.dayPhaseMs) ||
              msg.dayPhaseMs < 0 || msg.dayPhaseMs >= VALLEY_DAY_MS) {
            this.fail(CLOSE_MAP_MISMATCH);
            return;
          }
          if (this.samples.length === 0) this.offset = msg.serverTime - performance.now();
          this.sky.align(msg.dayPhaseMs, msg.serverTime);
        }
        this.onMessage(msg);
      }
    };
    ws.onclose = (ev) => {
      if (this.ws !== ws) return;
      this.detach();
      this.onClose(ev.code);
    };
  }

  close(): void {
    this.detach()?.close();
  }

  private detach(): WebSocket | null {
    const ws = this.ws;
    this.ws = null;
    clearTimeout(this.entryTimer);
    clearTimeout(this.pingTimer);
    return ws;
  }

  /** 本地已确认的错误立即上报，关闭握手失败时迟到的 1006 不能覆盖版本不匹配等原因。 */
  private fail(code: typeof CLOSE_MAP_MISMATCH | typeof CLOSE_CLIENT_TIMEOUT): void {
    const ws = this.detach();
    if (!ws) return;
    if (code === CLOSE_MAP_MISMATCH) ws.close(code, '游戏版本不一致，请刷新');
    else ws.close(code);
    this.onClose(code);
  }

  /** 手机唤醒时旧连接可能仍显示 OPEN。只接受此次探测之后的应答，忽略后台积压的 pong。 */
  setForeground(active: boolean): void {
    this.foreground = active;
    if (!active) {
      this.probeAt = undefined;
      clearTimeout(this.pingTimer);
    } else if (this.ws && this.ws.readyState === WebSocket.OPEN && this.probeAt === undefined) {
      this.probeAt = performance.now();
      clearTimeout(this.pingTimer);
      this.ping();
    }
  }

  send(msg: ClientMsg): boolean {
    if (this.ws?.readyState !== WebSocket.OPEN) return false;
    this.ws.send(encode(msg));
    return true;
  }

  /** 估算的当前服务器时间（毫秒，和快照里的 time 是同一个时钟）。 */
  serverNow(): number {
    return performance.now() + this.offset;
  }

  playerTime(): number {
    const now = performance.now();
    return this.players.sample(now, now + this.offset);
  }

  /** 怪物入场和逐帧插值共用。战斗和校时仍用 serverNow。 */
  monsterTime(): number {
    const now = performance.now();
    return this.monsters.sample(now, now + this.offset);
  }

  dayPhase(): number {
    const now = performance.now();
    return this.sky.sample(now, now + this.offset);
  }

  private ping(): void {
    if (!this.foreground) return;
    const now = performance.now();
    if (this.probeAt !== undefined && now - this.probeAt >= PROBE_MS) {
      this.fail(CLOSE_CLIENT_TIMEOUT);
      return;
    }
    if (now - this.lastPong >= SILENT_MS) this.probeAt ??= now;
    this.send({ t: 'ping', c: now });
    this.pingsSent++;
    const interval = this.pingsSent < FAST_PINGS ? FAST_PING_MS : PING_MS;
    const delay = this.probeAt === undefined ? interval : Math.min(interval, this.probeAt + PROBE_MS - now);
    this.pingTimer = setTimeout(() => this.ping(), delay);
  }

  private onPong(clientSentAt: number, serverTime: number): void {
    const now = performance.now();
    const rtt = now - clientSentAt;
    if (!(rtt >= 0) || !Number.isFinite(rtt) || !Number.isFinite(serverTime)) return;
    this.lastPong = now;
    if (this.probeAt !== undefined && clientSentAt >= this.probeAt) this.probeAt = undefined;
    this.rtt = rtt;
    // 假设去程和回程一样长，服务器收到 ping 的时刻对应本地的 (发送时刻 + rtt / 2)。
    this.samples.push({ rtt, offset: serverTime + rtt / 2 - now });
    if (this.samples.length > MAX_SAMPLES) this.samples.shift();
    // 延迟最小的那次测量受网络抖动影响最小，用它的结果。
    let best = this.samples[0];
    for (const s of this.samples) if (s.rtt < best.rtt) best = s;
    this.offset = best.offset;
  }
}
