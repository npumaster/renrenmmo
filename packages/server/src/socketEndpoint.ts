import type { Server } from 'node:http';
import { WebSocket, WebSocketServer } from 'ws';
import { decodeClientMsg, WS_PATH } from '@mmo/shared';
import { createConnection, type WireStats } from './connection';
import type { Connection } from './entity';
import type { WorldProfile } from './metrics';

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
  const waiting = new WeakSet<WebSocket>();
  wss.on('connection', (ws, { socket }) => {
    ws.on('error', () => ws.terminate());
    if (wss.clients.size > limit) { ws.terminate(); return; }
    const receiver = accept({
      get open() { return ws.readyState === WebSocket.OPEN; },
      conn: createConnection(ws, undefined, stats, true, socket, profile),
      close(code, reason) { ws.close(code, reason); },
    });
    let tokens = 40, last = performance.now();
    ws.on('pong', () => waiting.delete(ws));
    ws.on('close', () => receiver.closed());
    ws.on('message', (data, binary) => {
      if (ws.readyState !== WebSocket.OPEN) return;
      const now = performance.now();
      tokens = Math.min(40, tokens + (now - last) * 30 / 1000);
      last = now;
      if (tokens < 1) { ws.close(1008, 'rate limit'); return; }
      tokens--;
      if (binary) return;
      const at = profile?.decodeInput.start() ?? -1;
      const msg = decodeClientMsg(data.toString());
      profile?.decodeInput.finish(at);
      if (msg) receiver.message(msg, now);
    });
  });
  const heartbeat = setInterval(() => {
    for (const ws of wss.clients) {
      if (waiting.has(ws)) { ws.terminate(); continue; }
      waiting.add(ws);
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
      for (const ws of wss.clients) ws.close(1001, 'server shutting down');
      wss.close();
    },
  };
}
