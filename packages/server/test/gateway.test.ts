import { once } from 'node:events';
import type { Worker } from 'node:worker_threads';
import { WebSocket } from 'ws';
import { describe, expect, it, vi } from 'vitest';
import { decodeServerPacket, decodeSnapshot, emptyMap, encodeSnapshot } from '@mmo/shared';
import type { SnapshotFrame } from '@mmo/shared';
import { Gateway } from '../src/gateway';
import { GatewayBridge, GatewayMetrics, type ToGateway } from '../src/gatewayBridge';
import type { Peer } from '../src/socketEndpoint';
import { World } from '../src/world';

const totals = () => ({ bytes: 0, sentSnapshots: 0, skippedSnapshots: 0, slowDisconnects: 0, controlMessages: 0, controlWrites: 0 });
const turn = () => new Promise<void>(resolve => setImmediate(resolve));

function channel() {
  const peers: Peer[] = [], posts: ToGateway[] = [], wire = totals(), metrics = new GatewayMetrics();
  const message = vi.fn(), closed = vi.fn();
  const bridge = new GatewayBridge(peer => {
    peers.push(peer);
    return { message, closed };
  }, msg => posts.push(msg), wire, metrics);
  bridge.receive({ type: 'inputs', events: [{ event: 'open', id: 1 }, { event: 'open', id: 2 }] });
  return { peers, posts, wire, metrics, bridge, message, closed };
}

describe('独立网关', () => {
  it('一条广播只过一次线程边界，状态按提交时固定，分片内各连接分别确认', async () => {
    const { peers: [a, b], posts, wire, metrics, bridge } = channel();
    const shared = { t: 'leave' as const, ids: [10] };
    const doneA = vi.fn(), doneB = vi.fn(), buffer = new Uint8Array([0, 1, 2, 3]);
    a.conn.send(shared); b.conn.send(shared);
    shared.ids.push(11);
    a.conn.sendSnapshotAsync!(buffer.subarray(1, 3), doneA);
    b.conn.sendSnapshotAsync!(buffer.subarray(3), doneB);
    await turn();
    const batch = posts.find(msg => msg.type === 'write')!;
    expect(batch.controls).toHaveLength(1);
    expect(JSON.parse(batch.controls[0].text)).toEqual({ t: 'leave', ids: [10] });
    expect([...batch.ops]).toEqual([1, 0, 2, 0, 1, -2, 2, -1]);
    expect([...batch.frames]).toEqual([1, 2, 3]);
    expect(wire.sentSnapshots).toBe(0);
    expect(doneA).not.toHaveBeenCalled();
    const ack = { type: 'ack' as const, serial: batch.serial, sent: Uint8Array.of(0, 1),
      wire: { ...totals(), sentSnapshots: 1, skippedSnapshots: 1 } };
    bridge.receive(ack);
    bridge.receive(ack);
    expect(doneA.mock.calls).toEqual([[false]]);
    expect(doneB.mock.calls).toEqual([[true]]);
    expect(wire).toEqual(ack.wire);
    expect(metrics.counts.bytesInFlight).toBe(0);
    bridge.stop();
  });

  it('多个在途批次各自归还连接额度，整条通道满时不再排队', async () => {
    const { peers: [a, b], bridge, posts, metrics } = channel();
    const done = vi.fn();
    for (let i = 0; i < 256; i++) {
      a.conn.sendSnapshotAsync!(Uint8Array.of(i), done);
      b.conn.sendSnapshotAsync!(Uint8Array.of(i), done);
      await Promise.resolve();
    }
    expect(metrics.counts).toMatchObject({ batches: 256, bytesInFlight: 256 * 18 });
    a.conn.sendSnapshotAsync!(Uint8Array.of(1), done);
    expect(done.mock.calls).toEqual([[false]]);
    const first = posts.find(p => p.type === 'write')!;
    bridge.receive({ type: 'ack', serial: first.serial, sent: Uint8Array.of(1, 1), wire: totals() });
    expect(metrics.counts.bytesInFlight).toBe(255 * 18);
    b.conn.sendSnapshotAsync!(Uint8Array.of(2), done);
    await turn();
    expect(metrics.counts).toMatchObject({ batches: 257, bytesInFlight: 255 * 18 + 9 });
    bridge.stop();
    expect(done).toHaveBeenCalledTimes(514);
    expect(metrics.counts.bytesInFlight).toBe(0);
  });

  it('慢连接先丢快照，可靠消息超限断开，仅保留其他连接；停机清理未确认批次', () => {
    const { peers: [slow, fast], bridge, wire, message, closed, metrics } = channel();
    const pending = vi.fn(), skipped = vi.fn();
    slow.conn.sendSnapshotAsync!(new Uint8Array(1 << 20), pending);
    slow.conn.sendSnapshotAsync!(Uint8Array.of(1), skipped);
    expect(skipped.mock.calls).toEqual([[false]]);
    expect(wire.skippedSnapshots).toBe(1);
    const large = { t: 'leave' as const, ids: Array(10000).fill(1234567) };
    for (let i = 0; i < 120; i++) slow.conn.send(large);
    expect(slow.open).toBe(false);
    expect(fast.open).toBe(true);
    expect(wire.slowDisconnects).toBe(1);
    const input = { event: 'input' as const, msg: { t: 'ping' as const, c: 3 }, receivedAt: 10 };
    bridge.receive({ type: 'inputs', events: [{ ...input, id: 1 }, { ...input, id: 2 }] });
    expect(message.mock.calls).toEqual([[input.msg, 10]]);
    fast.conn.sendSnapshotAsync!(Uint8Array.of(1), pending);
    bridge.stop(); bridge.stop();
    expect(closed).toHaveBeenCalledTimes(2);
    expect(pending.mock.calls).toEqual([[false], [false]]);
    expect(metrics.counts.bytesInFlight).toBe(0);
  });

  it('集中断开分轮清理，后续输入保持顺序且处理结束才归还入站额度', async () => {
    const { bridge, closed, message, posts } = channel();
    const ids = Array.from({ length: 33 }, (_, i) => 3 + i);
    bridge.receive({ type: 'inputs', events: ids.map(id => ({ id, event: 'open' })) });
    posts.length = 0;
    bridge.receive({ type: 'inputs', events: ids.map(id => ({ id, event: 'close' })) });
    bridge.receive({ type: 'inputs', events: [{ event: 'input', id: 1, receivedAt: 12, msg: { t: 'ping', c: 1 } }] });
    expect(closed).toHaveBeenCalledTimes(32);
    expect(message).not.toHaveBeenCalled();
    expect(posts).toHaveLength(0);
    await turn();
    expect(closed).toHaveBeenCalledTimes(33);
    expect(message).toHaveBeenCalledTimes(1);
    expect(posts).toEqual([{ type: 'consumed', count: 33 }, { type: 'consumed', count: 1 }]);
    bridge.stop();
  });

  it('未确认、慢连接拒收、请求关键帧和顶号后迟到确认均不能推进新连接基线', () => {
    const w = new World(emptyMap()), frames: SnapshotFrame[] = [], acks: ((sent: boolean) => void)[] = [];
    const conn = () => ({
      send() {},
      sendSnapshotAsync(bytes: Uint8Array, done: (sent: boolean) => void) {
        frames.push(decodeSnapshot(bytes)!);
        acks.push(done);
      },
    });
    const id = w.join('甲', conn(), 0, { x: 70, z: 70 });
    const step = (n: number) => { w.tick(n - 50); w.tick(n); };
    step(100); step(200);
    acks[0](true); acks[1](false);
    step(300); acks[2](true);
    step(400); w.requestKeyframe(id); acks[3](true);
    step(500); w.reconnect(id, conn(), 501); acks[4](true);
    step(600); acks[5](true); step(700);
    expect(frames.map(f => f.base)).toEqual([0, 0, 0, 3, 0, 0, 6]);
    expect(w.syncStats.unconfirmedBases).toBe(1);
  });

  it('真实网关过滤非法输入、控制先于快照，线程退出断开旧连接并在原端口恢复', async () => {
    const wire = totals(), closed = vi.fn(), done = vi.fn(), message = vi.fn();
    const frame = encodeSnapshot({ seq: 1, base: 0, time: 100, entities: [[1, 10, 10, 0, 80]] });
    const gateway = new Gateway(0, 8, peer => ({
      message(msg) {
        message(msg);
        peer.conn.send({ t: 'leave', ids: [2] });
        peer.conn.send({ t: 'enter', entities: [] });
        peer.conn.sendSnapshotAsync!(frame, done);
      },
      closed,
    }), wire);
    const sockets: WebSocket[] = [];
    try {
      await gateway.listen();
      const url = `ws://127.0.0.1:${gateway.stats.port}/ws`;
      for (let i = 0; i < 2; i++) {
        const ws = new WebSocket(url), packets: unknown[] = [];
        sockets.push(ws);
        ws.on('message', (raw, binary) => packets.push(binary ? decodeSnapshot(raw as Buffer) : decodeServerPacket(raw.toString())));
        await once(ws, 'open');
        ws.send('no');
        ws.send(Buffer.from('{"t":"ping","c":2}'));
        ws.send('{"t":"ping","c":1}');
        await vi.waitFor(() => {
          expect(packets).toHaveLength(2);
          expect(done).toHaveBeenCalledTimes(i + 1);
        });
        expect(packets).toEqual([[{ t: 'leave', ids: [2] }, { t: 'enter', entities: [] }], decodeSnapshot(frame)]);
        expect(message).toHaveBeenCalledTimes(i + 1);
        expect(done).toHaveBeenLastCalledWith(true);
        expect(wire.sentSnapshots).toBe(i + 1);
        if (i === 0) {
          await (gateway as unknown as { worker: Worker }).worker.terminate();
          await vi.waitFor(() => {
            expect(gateway.stats).toMatchObject({ online: true, restarts: 1, bytesInFlight: 0 });
            expect(closed).toHaveBeenCalledTimes(1);
          }, { timeout: 7000 });
        }
      }
    } finally {
      for (const ws of sockets) ws.terminate();
      gateway.close();
    }
  }, 15000);
});
