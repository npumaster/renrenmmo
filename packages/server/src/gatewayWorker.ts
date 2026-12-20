import { createServer } from 'node:http';
import { parentPort, workerData } from 'node:worker_threads';
import type { FromGateway, Incoming, ToGateway, Writes } from './gatewayBridge';
import { forwardHttp, type SharedGateway } from './gatewayHttp';
import { socketEndpoint, type SocketPeer } from './socketEndpoint';

const port = parentPort!;
const { listenPort, limit, shared } = workerData as { listenPort: number; limit: number; shared?: SharedGateway };
const peers = new Map<number, SocketPeer>();
const wire = { bytes: 0, skippedSnapshots: 0, slowDisconnects: 0, sentSnapshots: 0, controlWrites: 0, controlMessages: 0 };
let next = 0, outstanding = 0, rejected = 0;
let inputs: Incoming[] = [];
let scheduled: NodeJS.Immediate | undefined;
const MAX_INPUTS = 32768;

function post(msg: FromGateway): void {
  port.postMessage(msg, msg.type === 'ack' && msg.sent ? [msg.sent.buffer] : []);
}

function flush(): void {
  clearImmediate(scheduled);
  scheduled = undefined;
  if (!inputs.length) return;
  post({ type: 'inputs', events: inputs });
  inputs = [];
}

function enqueue(event: Incoming): void {
  outstanding++;
  inputs.push(event);
  if (inputs.length >= 256) flush();
  else scheduled ??= setImmediate(flush);
}

// 只有普通 HTTP 走内部转发。升级后的连接始终由本线程直接读写。
const server = createServer(shared ? forwardHttp(shared.httpPort) : (_, res) => { res.writeHead(404); res.end(); });
const endpoint = socketEndpoint(server, peer => {
  // 达到上限后只允许已登记连接的关闭通知，避免在世界中留下永久在线的角色。
  if (outstanding >= MAX_INPUTS || next >= 0x7fffffff) {
    rejected++;
    peer.close(1013, 'overload');
    return { message() {}, closed() {} };
  }
  const id = ++next;
  peers.set(id, peer);
  enqueue({ event: 'open', id });
  return {
    message(msg, receivedAt) {
      if (outstanding >= MAX_INPUTS) {
        rejected++;
        peer.close(1013, 'overload');
      } else enqueue({ event: 'input', id, msg, receivedAt });
    },
    closed() {
      peers.delete(id);
      enqueue({ event: 'close', id });
    },
  };
}, wire, undefined, limit);

function write({ serial, ops, controls, frames, snapshots, written }: Writes): void {
  const began = performance.now();
  const sent = !written && snapshots ? new Uint8Array(snapshots) : undefined;
  let at = 0, slot = 0;
  for (let i = 0; i < ops.length; i += 2) {
    const peer = peers.get(ops[i]), code = ops[i + 1];
    if (code >= 0) {
      peer?.conn.sendEncoded(controls[code]);
    } else {
      const end = at - code;
      // 断开的连接也要消费段长和确认槽，不能让下一位收到它的数据。
      if (peer?.conn.sendSnapshot!(frames.subarray(at, end))) {
        // sendSnapshot 已先刷新可靠消息，再将二进制帧交给 ws；排入线程队列不算成功。
        if (written) Atomics.store(written, slot, 1);
        else sent![slot] = 1;
      }
      slot++;
      at = end;
    }
  }
  post({ type: 'ack', serial, sent, wire, began, ended: performance.now() });
}

let reporting = false;
const stats = setInterval(() => {
  if (reporting) return;
  reporting = true;
  post({ type: 'stats', wire, buffered: endpoint.bufferedBytes, rejected });
}, 250);
port.on('message', (msg: ToGateway) => {
  switch (msg.type) {
    case 'write': write(msg); break;
    case 'consumed': outstanding -= msg.count; break;
    case 'statsRead': reporting = false; break;
    case 'close': peers.get(msg.id)?.close(msg.code, msg.reason); break;
    case 'stop':
      clearInterval(stats);
      endpoint.close();
      server.close(() => port.close());
      break;
  }
});
server.listen(listenPort, shared?.host ?? '127.0.0.1', () => {
  const address = server.address();
  if (!address || typeof address === 'string') throw new Error('网关监听失败');
  post({ type: 'ready', port: address.port });
});
