import type { Server } from 'node:http';
import { WebSocket, WebSocketServer } from 'ws';
import { decodeClientMsg, WS_PATH } from '@mmo/shared';
import { createConnection, type WireStats } from './connection';
import type { Connection } from './entity';
import type { WorldProfile } from './metrics';
import { DisconnectLog, serverCloseReason, SocketPolicy } from './socketPolicy';

export interface Peer {
  readonly open: boolean;
  readonly conn: Connection;
  close(code: number, reason: string): void;
}

export type Intent = NonNullable<ReturnType<typeof decodeClientMsg>>;
export interface Receiver {
  message(msg: Intent, receivedAt: number): void;
  /** 整个网关失效时先同步解除操作权，随后由分批的 closed 完成离场。 */
  lost?(at: number): void;
  closed(): void;
}
export type Accept = (peer: Peer) => Receiver;
export type SocketPeer = Peer & { conn: ReturnType<typeof createConnection> };

/** 两条路径共用收包校验和心跳。移动时间来自服务器接收时刻，不能把跨线程等待算作按键时间。 */
export function socketEndpoint(server: Server, accept: (peer: SocketPeer) => Receiver,
  stats: WireStats, profile?: WorldProfile, limit = Infinity) {
  const wss = new WebSocketServer({ server, path: WS_PATH, maxPayload: 1024 });
  const policies = new WeakMap<WebSocket, SocketPolicy>();
  const log = new DisconnectLog();
  const reports = setInterval(() => log.flush(), 5000);
  wss.once('close', () => { clearInterval(reports); log.flush(); });
  wss.on('connection', (ws, { socket }) => {
    const policy = new SocketPolicy();
    policies.set(ws, policy);
    ws.on('error', () => { policy.cause ??= 'socket_error'; ws.terminate(); });
    ws.on('close', code => log.record(code, policy.cause));
    if (wss.clients.size > limit) { policy.cause = 'connection_limit'; ws.terminate(); return; }
    const receiver = accept({
      get open() { return ws.readyState === WebSocket.OPEN; },
      conn: createConnection(ws, undefined, stats, true, socket, profile, () => { policy.cause = 'slow_client'; }),
      close(code, reason) {
        policy.cause ??= serverCloseReason(code, reason);
        ws.close(code, reason);
      },
    });
    ws.on('pong', () => policy.alive());
    ws.on('close', () => receiver.closed());
    ws.on('message', (data, binary) => {
      if (ws.readyState !== WebSocket.OPEN) return;
      const now = performance.now();
      if (!policy.allow(now)) { policy.cause = 'rate_limit'; ws.close(1008, 'rate limit'); return; }
      if (binary) return;
      const at = profile?.decodeInput.start() ?? -1;
      const msg = decodeClientMsg(data.toString());
      profile?.decodeInput.finish(at);
      if (msg?.t === 'ping') policy.alive();
      if (msg) receiver.message(msg, now);
    });
  });
  const heartbeat = setInterval(() => {
    for (const ws of wss.clients) {
      if (ws.readyState !== WebSocket.OPEN) continue;
      const policy = policies.get(ws)!;
      if (!policy.shouldPing()) { policy.cause = 'heartbeat_timeout'; ws.terminate(); continue; }
      ws.ping();
    }
  }, 30000);
  return {
    wss,
    get bufferedBytes() {
      let bytes = 0;
      for (const ws of wss.clients) bytes += ws.bufferedAmount;
      return bytes;
    },
    close() {
      clearInterval(heartbeat);
      for (const ws of wss.clients) {
        policies.get(ws)!.cause ??= 'shutdown';
        ws.close(1001, 'server shutting down');
      }
      wss.close();
    },
  };
}
