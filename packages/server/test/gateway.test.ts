import { once } from 'node:events';
import type { Worker } from 'node:worker_threads';
import { WebSocket } from 'ws';
import { describe, expect, it, vi } from 'vitest';
import { decodeServerPacket, decodeSnapshot, emptyMap, encodeSnapshot } from '@mmo/shared';
import type { SnapshotFrame } from '@mmo/shared';
import { Gateway } from '../src/gateway';
import { GatewayBridge, GatewayMetrics, type ToGateway } from '../src/gatewayBridge';
import type { Peer } from '../src/socketEndpoint';
import { WorldProfile } from '../src/metrics';
import { World } from '../src/world';
import type { WorldCompute } from '../src/compute';
import { SnapshotPlanner } from '../src/snapshots';

const totals = () => ({ bytes: 0, sentSnapshots: 0, skippedSnapshots: 0, slowDisconnects: 0, controlMessages: 0, controlWrites: 0 });
const turn = () => new Promise<void>(resolve => setImmediate(resolve));

function channel(earlyAck = false) {
  const peers: Peer[] = [], posts: ToGateway[] = [], wire = totals(), metrics = new GatewayMetrics();
  const message = vi.fn(), closed = vi.fn(), profile = new WorldProfile();
  const bridge = new GatewayBridge(peer => {
    peers.push(peer);
    return { message, closed };
  }, msg => posts.push(msg), wire, metrics, profile, earlyAck);
  bridge.receive({ type: 'inputs', events: [{ event: 'open', id: 1 }, { event: 'open', id: 2 }] });
  return { peers, posts, wire, metrics, bridge, message, closed, profile };
}

describe('独立网关', () => {
  it('网关跳过 1000 条积压仇恨条的编码，混合广播仍保持可靠顺序和独立额度', async () => {
    const { peers: [slow, fast], posts, bridge, profile, metrics } = channel();
    slow.conn.sendSnapshotAsync!(new Uint8Array(1 << 20), () => {});
    const before = metrics.counts.bytesInFlight;
    for (let i = 0; i < 1000; i++) slow.conn.send({ t: 'threatState', id: i, targetId: 1, tauntUntil: 0, top: [], you: null });
    expect(profile.encodeControl.calls).toBe(0);
    expect(metrics.counts.bytesInFlight).toBe(before);
    const hit = { t: 'hit', from: 1, to: 2, damage: 3 } as const;
    const leave = { t: 'leave' as const, ids: [1] };
    fast.conn.send(hit); slow.conn.send(hit); fast.conn.send(hit);
    slow.conn.send(leave); fast.conn.send(leave);
    fast.conn.sendSnapshotAsync!(new Uint8Array(10), () => {});
    await turn();
    const batches = posts.filter(p => p.type === 'write');
    expect(batches).toHaveLength(2);
    expect(batches[1].controls.map(d => JSON.parse(d.text))).toEqual([hit, leave]);
    expect([...batches[1].ops]).toEqual([2, 0, 2, 0, 1, 1, 2, 1, 2, -10]);
    bridge.stop();
    expect(metrics.counts.bytesInFlight).toBe(0);
  });

  it.each([true, false])('积压先提交快照再补采，网关立即写入 %s，未写入的不能提前确认', async written => {
    const planner = new SnapshotPlanner(), releases: (() => void)[] = [], frames: number[] = [];
    const posts: Extract<ToGateway, { type: 'write' }>[] = [], metrics = new GatewayMetrics();
    const workers: WorldCompute = { hasPaths: false, pathCapacity: 0, submit() {}, sync: {
      status: 'idle', run(input, done) {
        if (input.seq === 2) expect(posts).toHaveLength(1);
        const batch = planner.build(input);
        frames.push(batch.recipients.filter(r => decodeSnapshot(batch.bytes.subarray(r.offset, r.offset + r.length))!.base).length);
        releases.push(() => done(batch));
      },
    } };
    const w = new World(emptyMap(256), () => .5, undefined, workers);
    const bridge = new GatewayBridge(peer => {
      w.join('行者', peer.conn, 0, { x: 100, z: 100 });
      return { message() {}, closed() {} };
    }, post => {
      if (post.type !== 'write' || !post.snapshots) return;
      posts.push(post);
      if (written) for (let i = 0; i < post.snapshots; i++) Atomics.store(post.written!, i, 1);
    }, totals(), metrics, undefined, true);
    bridge.receive({ type: 'inputs', events: Array.from({ length: 32 }, (_, id) => ({ id, event: 'open' })) });
    await turn();
    for (let t = 50; t <= 200; t += 50) w.tick(t);
    releases[0](); releases[0]();
    expect(frames).toEqual([0]);
    await turn();
    expect(frames).toEqual([0, written ? 30 : 0]);
    expect(w.syncStats).toMatchObject({ gatewayCatchups: 1, unpostedSnapshots: 0,
      earlyConfirmed: written ? 30 : 0, unconfirmedBases: written ? 0 : 32 });
    const first = posts[0];
    first.written!.fill(1);
    bridge.receive({ type: 'ack', serial: first.serial, wire: totals() });
    bridge.receive({ type: 'ack', serial: first.serial, wire: totals() });
    releases[1]();
    bridge.stop();
    expect(metrics.counts.bytesInFlight).toBe(0);
  });

  it.each([
    ['keyboard', false], ['keyboard', true], ['joystick', false], ['joystick', true],
  ] as const)('%s 同向续报和停步延迟到模拟步之后 %s，100 毫秒只走 0.60 米', (input, delayed) => {
    const world = new World(emptyMap(256)), stopped: number[] = [];
    const id = world.join('行者', { send(m) { if (m.t === 'moveStopped') stopped.push(m.x); } }, 0, { x:100, z:100 });
    const bridge = new GatewayBridge(() => ({
      message(msg, at) {
        if (msg.t === 'moveTo') world.moveTo(id, msg.x, msg.z, at, msg.keyboard || msg.joystick);
        if (msg.t === 'target') world.setTarget(id, msg.id, msg.seq, msg.stopMove, msg.manual, at);
      },
      closed() {},
    }), () => {}, totals(), new GatewayMetrics());
    const move = { t:'moveTo', [input]:true, x:104, z:100 } as const;
    bridge.receive({ type:'inputs', events:[{ id:1, event:'open' }, { id:1, event:'input', msg:move, receivedAt:0 }] });
    world.tick(50);
    if (delayed) world.tick(100);
    bridge.receive({ type:'inputs', events:[
      { id:1, event:'input', msg:move, receivedAt:70 },
      { id:1, event:'input', msg:{ t:'target', id:0, seq:5, stopMove:true }, receivedAt:100 },
    ] });
    if (!delayed) world.tick(100);
    world.tick(150); world.tick(200);
    bridge.stop();
    expect(stopped).toHaveLength(1);
    expect(stopped[0]).toBeCloseTo(100.6, 8);
  });

  it('一条广播只过一次线程边界，状态按提交时固定，分片内各连接分别确认', async () => {
    const { peers: [a, b], posts, wire, metrics, bridge } = channel();
    const shared = { t: 'leave' as const, ids: [10] };
    const doneA = vi.fn(), doneB = vi.fn(), buffer = new Uint8Array([0, 1, 2, 3]);
    a.conn.send(shared); b.conn.send(shared);
    shared.ids.push(11);
    a.conn.sendSnapshotAsync!(buffer.subarray(1, 3), doneA);
    b.conn.sendSnapshotAsync!(buffer.subarray(3), doneB);
    expect(a.conn.snapshotPendingPost!(doneA)).toBe(true);
    expect(a.conn.snapshotPendingPost!(doneB)).toBe(false);
    await turn();
    expect(a.conn.snapshotPendingPost!(doneA)).toBe(false);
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

  it('广播跨批后重建索引，同内容的不同对象不复用原索引', async () => {
    const { peers: [a], bridge, posts } = channel();
    const msg = { t: 'leave' as const, ids: [1] };
    a.conn.send({ ...msg });
    for (let i = 0; i < 4096; i++) a.conn.send(msg);
    await turn();
    const writes = posts.filter(m => m.type === 'write');
    expect(writes.map(b => b.controls.length)).toEqual([2, 1]);
    expect([...writes[1].ops]).toEqual([1, 0]);
    bridge.stop();
  });

  it('共享写入只确认对应连接和槽，回执前不归还额度，复用前清零，线程退出不补成功', async () => {
    const { peers: [a, b], posts, bridge, metrics } = channel(true);
    const first = vi.fn(), other = vi.fn(), next = vi.fn();
    a.conn.sendSnapshotAsync!(Uint8Array.of(1), first);
    b.conn.sendSnapshotAsync!(Uint8Array.of(2), other);
    expect(a.conn.snapshotWritten!(first)).toBe(false);
    await turn();
    const batch = posts.find(m => m.type === 'write')!;
    Atomics.store(batch.written!, 0, 1);
    expect(a.conn.snapshotWritten!(first)).toBe(true);
    expect(a.conn.snapshotWritten!(other)).toBe(false);
    expect(b.conn.snapshotWritten!(other)).toBe(false);
    expect(metrics.counts.bytesInFlight).toBe(18);
    expect(first).not.toHaveBeenCalled();
    const began = performance.now();
    bridge.receive({ type: 'ack', serial: batch.serial, wire: totals(), began, ended: began });
    for (const stage of [metrics.batchWait, metrics.queue, metrics.write, metrics.returnWait]) expect(stage.read().count).toBe(1);
    expect(first.mock.calls).toEqual([[true]]);
    expect(other.mock.calls).toEqual([[false]]);
    a.conn.sendSnapshotAsync!(Uint8Array.of(3), next);
    await turn();
    const second = posts.filter(m => m.type === 'write')[1];
    expect(second.written).toBe(batch.written);
    expect(a.conn.snapshotWritten!(next)).toBe(false);
    Atomics.store(second.written!, 0, 1);
    expect(a.conn.snapshotWritten!(first)).toBe(false);
    bridge.stop();
    expect(next.mock.calls).toEqual([[false]]);
    expect(metrics.counts.bytesInFlight).toBe(0);
  });

  it('回执未消费也能用已写入的基线，关键帧请求和未写入仍优先，旧回执不覆盖新投递', async () => {
    const { peers: [a], posts, bridge } = channel(true);
    const w = new World(emptyMap());
    const id = w.join('甲', a.conn, 0, { x: 70, z: 70 });
    const step = async (n: number) => {
      w.tick(n - 50); w.tick(n);
      await turn();
      return posts.filter(m => m.type === 'write').at(-1)!;
    };
    const one = await step(100);
    Atomics.store(one.written!, 0, 1);
    const two = await step(200);
    expect(decodeSnapshot(two.frames)?.base).toBe(1);
    Atomics.store(two.written!, 0, 1);
    w.requestKeyframe(id);
    const three = await step(300);
    expect(decodeSnapshot(three.frames)?.base).toBe(0);
    bridge.receive({ type: 'ack', serial: one.serial, wire: totals() });
    bridge.receive({ type: 'ack', serial: two.serial, wire: totals() });
    const four = await step(400);
    expect(decodeSnapshot(four.frames)?.base).toBe(0);
    expect(w.syncStats).toMatchObject({ earlyConfirmed: 1, unconfirmedBases: 1 });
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

  it.each([0, 2])('故障立即停止所有输入和操作，每人清理耗时 %i ms 时分轮离场且不误删重连玩家', async cost => {
    let now = 850;
    const clock = vi.spyOn(performance, 'now').mockImplementation(() => now);
    try {
      const w = new World(emptyMap(256)), metrics = new GatewayMetrics(), peers: Peer[] = [];
      const stopped: number[] = [], saved: number[] = [], message = vi.fn(), failed = vi.fn();
      const bridge = new GatewayBridge(peer => {
        peers.push(peer);
        const id = w.join('行者' + peers.length, peer.conn, 0, { x: 70, z: 70 });
        return {
          message,
          lost(at: number) { stopped.push(at); w.disconnect(id, at); },
          closed() {
            if (w.canLeave(id, now)) {
              saved.push(id);
              w.leave(id);
            }
            now += cost;
          },
        };
      }, () => {}, totals(), metrics);
      bridge.receive({ type: 'inputs', events: Array.from({ length: 33 }, (_, id) => ({ id, event: 'open' })) });
      peers[0].conn.sendSnapshotAsync!(new Uint8Array(8), failed);
      await turn();
      peers[32].conn.sendSnapshotAsync!(new Uint8Array(8), failed);
      bridge.stop(); bridge.stop();
      expect(peers.every(p => !p.open)).toBe(true);
      expect(stopped).toEqual(Array(33).fill(850));
      expect(saved).toHaveLength(cost ? 2 : 32);
      expect(metrics.counts.bytesInFlight).toBe(0);
      bridge.receive({ type: 'ack', serial: 1, sent: Uint8Array.of(1), wire: totals() });
      bridge.receive({ type: 'inputs', events: [{ id: 32, event: 'input', receivedAt: 850, msg: { t: 'ping', c: 0 } }] });
      expect(failed.mock.calls).toEqual([[false], [false]]);
      expect(message).not.toHaveBeenCalled();
      w.reconnect(33, { send() {} }, now);
      for (let i = 0; i < 17; i++) await turn();
      expect(saved).toEqual(Array.from({ length: 32 }, (_, i) => i + 1));
      expect(w.playerCount).toBe(1);
      expect(w.moveTo(33, 72, 70, now)).toBe(true);
    } finally { clock.mockRestore(); }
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

  it.each([false, true])('真实网关过滤非法输入、控制先于快照，线程退出断开旧连接并在原端口恢复，提前确认 %s', async earlyAck => {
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
    }), wire, undefined, earlyAck);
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
