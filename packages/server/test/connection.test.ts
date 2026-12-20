import { WebSocket } from 'ws';
import { describe, expect, it } from 'vitest';
import { CHAT_VERSION, decodeServerPacket, defaultAppearance, emptyMap } from '@mmo/shared';
import type { ChatDestination, ServerMsg } from '@mmo/shared';
import { createConnection, encodeControl, SNAPSHOT_DROP_BYTES } from '../src/connection';
import { WorldProfile } from '../src/metrics';
import { World } from '../src/world';

const publicMessage = { t: 'chatMessage', channel: 'world', id: 1, from: '甲', time: 1, text: '集合', faction: 'stonewatch' } as const;

function isText(data: unknown, options: unknown): boolean {
  return typeof data === 'string' || (typeof options === 'object' && options !== null && 'binary' in options && options.binary === false);
}

function peer(world: World, name: string, characterId: number) {
  const messages: ServerMsg[] = [];
  const socket = {
    readyState: WebSocket.OPEN as WebSocket['readyState'],
    bufferedAmount: 0,
    terminate() { this.readyState = WebSocket.CLOSED; },
    send(data: unknown) { messages.push(JSON.parse(String(data)) as ServerMsg); },
  };
  const conn = createConnection(socket, CHAT_VERSION);
  const id = world.join(name, conn, 0, { x: 30, z: 30 }, undefined, undefined, undefined,
    { characterId, faction: 'stonewatch', appearance: defaultAppearance('male') });
  messages.length = 0;
  return { id, socket, messages, conn };
}

describe('聊天连接的发送缓冲', () => {
  it('拥堵和关闭时跳过编码，预编码投递仍复核缓冲，可靠消息按顺序交付', async () => {
    const profile = new WorldProfile(), packets: string[] = [];
    const ws = { readyState: WebSocket.OPEN as WebSocket['readyState'], bufferedAmount: SNAPSHOT_DROP_BYTES + 1,
      send(data: unknown) { packets.push(String(data)); }, terminate() { this.readyState = WebSocket.CLOSED; } };
    const conn = createConnection(ws, undefined, undefined, true, undefined, profile);
    for (let i = 0; i < 1000; i++) conn.send({ t: 'threatState', id: i, targetId: 1, tauntUntil: 0, top: [], you: null });
    expect(profile.encodeControl.calls).toBe(0);
    expect(packets).toHaveLength(0);
    const shared = { t: 'heal', id: 1, amount: 2 } as const;
    const healthy: string[] = [];
    const fast = createConnection({ ...ws, bufferedAmount: 0, send(data: unknown) { healthy.push(String(data)); } });
    const reliable: ServerMsg[] = [
      { t: 'enter', entities: [] }, { t: 'equipment', id: 1, equipment: {} },
      { t: 'inv', gold: 15, slots: [], equipment: {} }, { t: 'skillError', skill: 'jump', reason: 'cooldown' },
      { t: 'leave', ids: [1] },
    ];
    conn.send(shared); fast.send(shared);
    for (const msg of reliable) { conn.send(msg); conn.sendEncoded(encodeControl(shared)); }
    await new Promise(resolve => setImmediate(resolve));
    expect(packets.flatMap(decodeServerPacket)).toEqual(reliable);
    expect(healthy.flatMap(decodeServerPacket)).toEqual([shared]);
    ws.readyState = WebSocket.CLOSED;
    conn.send({ t: 'leave', ids: [2] });
    expect(profile.encodeControl.calls).toBe(reliable.length);
  });

  it('分开计量排队、控制帧与快照，拒收的快照不能计作写入', () => {
    const profile = new WorldProfile();
    const packets: unknown[] = [];
    const ws = { readyState: WebSocket.OPEN, bufferedAmount: 0,
      send(data: unknown) { packets.push(data); }, terminate() {} };
    const conn = createConnection(ws, undefined, undefined, true, undefined, profile);
    for (let i = 0; i < 32; i++) {
      conn.send({ t: 'leave', ids: [i + 1] });
      if (i === 31) ws.bufferedAmount = 2 << 20;
      expect(conn.sendSnapshot!(new Uint8Array([i]))).toBe(i < 31);
    }
    expect(packets).toHaveLength(63);
    expect(profile.controlWait.read().count).toBe(1);
    expect(profile.read()).toMatchObject({
      controlWrite: { calls: 32, count: 1 }, packControl: { calls: 32, count: 1 },
      snapshotWrite: { calls: 31, count: 1 }, encodeControl: { calls: 32, count: 1 },
    });
  });

  it('拥堵丢弃命中特效时，受击者的反击提示仍可靠交付且保留目标序号', async () => {
    const packets: string[] = [];
    const conn = createConnection({ readyState: WebSocket.OPEN, bufferedAmount: 2 << 20,
      send: (data: unknown) => packets.push(String(data)), terminate() {} }, undefined, undefined, true);
    conn.send({ t: 'hit', from: 7, to: 1, damage: 8 });
    conn.send({ t: 'retaliationHint', from: 7, time: 1000, targetSeq: 3 });
    await new Promise<void>(resolve => setImmediate(resolve));
    expect(packets.flatMap(decodeServerPacket)).toEqual([{ t: 'retaliationHint', from: 7, time: 1000, targetSeq: 3 }]);
  });
  it('拥堵时丢弃仇恨条，但保留普攻目标变更', () => {
    const { conn, socket, messages } = peer(new World(emptyMap(256)), '团员', 1);
    socket.bufferedAmount = 2 << 20;
    conn.send({ t: 'threatState', id: 5, targetId: 1, tauntUntil: 0, top: [], you: null });
    conn.send({ t: 'monsterTarget', id: 5, targetId: null });
    expect(messages).toEqual([{ t: 'monsterTarget', id: 5, targetId: null }]);
  });

  it('积压丢掉射击表现时仍按顺序交付弹量与换弹完成状态', async () => {
    const packets: string[] = [];
    const ws = { readyState: WebSocket.OPEN, bufferedAmount: 2 << 20, send: (data: unknown) => packets.push(String(data)), terminate() {} };
    const conn = createConnection(ws, undefined, undefined, true);
    conn.send({ t: 'firearmState', rounds: 0, reloadUntil: null });
    conn.send({ t: 'hit', from: 1, to: 2, damage: 20, shot: { origin: { x: 0, z: 0 }, target: { x: 8, z: 0 }, interval: 800 } });
    conn.send({ t: 'attackMiss', id: 1, direction: { x: 1, z: 0 }, shot: { interval: 800 } });
    conn.send({ t: 'reloadPose', id: 1, until: 2000 });
    conn.send({ t: 'firearmState', rounds: 8, reloadUntil: null });
    conn.send({ t: 'reloadPose', id: 1, until: null, completed: true });
    await new Promise<void>(resolve => setImmediate(resolve));
    expect(packets.flatMap(decodeServerPacket)).toEqual([
      { t: 'firearmState', rounds: 0, reloadUntil: null },
      { t: 'reloadPose', id: 1, until: 2000 },
      { t: 'firearmState', rounds: 8, reloadUntil: null },
      { t: 'reloadPose', id: 1, until: null, completed: true },
    ]);
  });

  it('大量连接的可靠广播分轮交付，快照仍能提前提交自身控制消息且不会重复', async () => {
    const packets: (string | Uint8Array)[][] = Array.from({ length: 300 }, () => []);
    const connections = packets.map((out, id) => {
      const conn = createConnection({ readyState: WebSocket.OPEN, bufferedAmount: 0,
        send: (data: string | Uint8Array) => out.push(data), terminate() {} }, undefined, undefined, true);
      conn.send({ t: 'reloadPose', id, until: 2000 });
      return conn;
    });
    const frame = new Uint8Array([1, 2]);
    connections[299].sendSnapshot!(frame);
    expect(decodeServerPacket(packets[299][0] as string)).toEqual([{ t: 'reloadPose', id: 299, until: 2000 }]);
    expect(packets[299][1]).toBe(frame);
    await new Promise<void>(resolve => setImmediate(resolve));
    const sent = () => packets.filter(out => out.length > 0).length;
    expect(sent()).toBeGreaterThan(1);
    expect(sent()).toBeLessThan(300);
    for (let i = 0; i < 300 && sent() < 300; i++) await new Promise<void>(resolve => setImmediate(resolve));
    expect(sent()).toBe(300);
    for (const [id, out] of packets.entries()) {
      expect(out).toHaveLength(id === 299 ? 2 : 1);
      expect(decodeServerPacket(out[0] as string)).toEqual([{ t: 'reloadPose', id, until: 2000 }]);
    }
  });
  it('只为相同的公共聊天序列复用文本帧，不同阵营和不同快照边界独立合批', async () => {
    const stats = { bytes: 0, skippedSnapshots: 0, slowDisconnects: 0 };
    const frame = new Uint8Array([1, 2]);
    const outputs: (string | Uint8Array)[][] = [[], [], [], []];
    const peers = outputs.map(out => createConnection({ readyState: WebSocket.OPEN, bufferedAmount: 0, terminate() {},
      send(data: string | Uint8Array, options?: unknown) {
        expect(isText(data, options)).toBe(data !== frame);
        out.push(data);
      } }, CHAT_VERSION, stats, true));
    const alliance = { ...publicMessage, channel: 'alliance', id: 2, text: '向东，"过桥"' } as const;
    const end = { ...publicMessage, id: 3 };
    for (const conn of peers) conn.send(publicMessage);
    peers[3].sendSnapshot!(frame);
    for (const i of [0, 1, 3]) peers[i].send(alliance);
    for (const conn of peers) conn.send(end);
    for (const conn of peers) conn.sendSnapshot!(frame);
    expect(Buffer.isBuffer(outputs[0][0])).toBe(true);
    expect(outputs[0][0]).toBe(outputs[1][0]);
    const all = JSON.stringify([publicMessage, alliance, end]);
    const world = JSON.stringify([publicMessage, end]);
    const first = JSON.stringify(publicMessage);
    const rest = JSON.stringify([alliance, end]);
    expect(outputs.map(out => out.map(packet => packet === frame ? '快照' : String(packet)))).toEqual([
      [all, '快照'], [all, '快照'], [world, '快照'], [first, '快照', rest, '快照'],
    ]);
    expect(stats).toMatchObject({ controlWrites: 5, controlMessages: 11, sentSnapshots: 5,
      bytes: Buffer.byteLength(all + all + world + first + rest) + 5 * frame.byteLength });
    await new Promise<void>(resolve => setImmediate(resolve));
    peers[0].send(publicMessage);
    peers[0].send(alliance);
    peers[0].send(end);
    peers[0].sendSnapshot!(frame);
    expect(outputs[0][2]).not.toBe(outputs[0][0]);
    expect(String(outputs[0][2])).toBe(all);
  });

  it('回执立即调度前后的群聊段，场景消息不乱序，混合批次只写一次', async () => {
    const packets: string[] = [];
    const counts = { bytes: 0, skippedSnapshots: 0, slowDisconnects: 0 };
    const conn = createConnection({ readyState: WebSocket.OPEN, bufferedAmount: 0, terminate() {},
      send(data: unknown) { packets.push(String(data)); } }, CHAT_VERSION, counts, true,
      { cork() {}, uncork() {} });
    const sequence: ServerMsg[] = [publicMessage, { ...publicMessage, id: 2, channel: 'alliance' },
      { t: 'leave', ids: [3] }, { ...publicMessage, id: 3, requestId: 9 },
      { ...publicMessage, id: 4 }, { ...publicMessage, id: 5 }];
    for (const msg of sequence) conn.send(msg);
    await new Promise<void>(resolve => setImmediate(resolve));
    expect(packets).toEqual([JSON.stringify(sequence)]);
    expect(counts).toMatchObject({ controlWrites: 1, controlMessages: sequence.length, bytes: Buffer.byteLength(packets[0]) });
  });

  it('群聊仍按累计消息字节达到 64 KiB 时提交，下一批单独检查背压', () => {
    const packets: string[] = [];
    const stats = { bytes: 0, skippedSnapshots: 0, slowDisconnects: 0, sentSnapshots: 0, controlWrites: 0, controlMessages: 0 };
    const ws = { readyState: WebSocket.OPEN, bufferedAmount: 0, terminate() {}, send(data: unknown) { packets.push(String(data)); } };
    const conn = createConnection(ws, CHAT_VERSION, stats, true);
    const size = Buffer.byteLength(JSON.stringify(publicMessage));
    const n = Math.ceil(64 * 1024 / size);
    for (let i = 0; i < n - 1; i++) conn.send(publicMessage);
    expect(packets).toHaveLength(0);
    conn.send(publicMessage);
    expect(packets).toHaveLength(1);
    expect(JSON.parse(packets[0])).toHaveLength(n);
    ws.bufferedAmount = 2 << 20;
    conn.send(publicMessage);
    conn.send({ t: 'hit', from: 1, to: 2, damage: 1 });
    expect(conn.sendSnapshot!(new Uint8Array(1))).toBe(false);
    expect(packets[1]).toBe(JSON.stringify(publicMessage));
    expect(stats).toMatchObject({ controlWrites: 2, controlMessages: n + 1, bytes: (n + 1) * size + n + 1,
      skippedSnapshots: 1, sentSnapshots: 0 });
  });

  it('不合批时逐条记数，抛错的控制写入不计数', () => {
    const stats = { bytes: 0, skippedSnapshots: 0, slowDisconnects: 0 };
    let fail = false;
    const conn = createConnection({ readyState: WebSocket.OPEN, bufferedAmount: 0, terminate() {},
      send() { if (fail) throw new Error('写入失败'); } }, CHAT_VERSION, stats);
    conn.send(publicMessage);
    fail = true;
    expect(() => conn.send(publicMessage)).toThrow('写入失败');
    expect(stats).toMatchObject({ controlWrites: 1, controlMessages: 1, bytes: Buffer.byteLength(JSON.stringify(publicMessage)) });
  });

  it('群聊可合并进快照前的写入，无快照时也会投递，发送失败仍解除合并', async () => {
    const events: string[] = [];
    let fail = false;
    const stats = { bytes: 0, skippedSnapshots: 0, slowDisconnects: 0 };
    const ws = { readyState: WebSocket.OPEN, bufferedAmount: 0, terminate() {},
      send(data: string | Uint8Array, options?: unknown) {
        const text = isText(data, options);
        if (fail && !text) throw new Error('写入失败');
        events.push(text ? decodeServerPacket(String(data)).map(m => m.t).join(',') : '快照');
      } };
    const conn = createConnection(ws, CHAT_VERSION, stats, true,
      { cork() { events.push('开始'); }, uncork() { events.push('结束'); } });
    conn.send(publicMessage);
    conn.send({ t: 'enter', entities: [] });
    conn.sendSnapshot!(new Uint8Array(1));
    expect(events).toEqual(['开始', 'chatMessage,enter', '快照', '结束']);
    conn.send({ ...publicMessage, id: 2, channel: 'alliance' });
    await new Promise(resolve => setTimeout(resolve, 130));
    await new Promise<void>(resolve => setImmediate(resolve));
    expect(events.slice(4)).toEqual(['chatMessage']);
    conn.send(publicMessage);
    fail = true;
    expect(() => conn.sendSnapshot!(new Uint8Array(1))).toThrow('写入失败');
    fail = false;
    expect(events.at(-1)).toBe('结束');
    expect(stats).toMatchObject({ sentSnapshots: 1, controlWrites: 3, controlMessages: 4 });
  });

  it('同一轮的可靠消息一起发，在二进制快照前提交，慢连接也不会丢掉后续离场消息', async () => {
    const packets: (string | Uint8Array)[] = [];
    const ws = { readyState: WebSocket.OPEN, bufferedAmount: 0, send: (data: string | Uint8Array) => packets.push(data), terminate() {} };
    const counts = { bytes: 0, skippedSnapshots: 0, slowDisconnects: 0 };
    const conn = createConnection(ws, CHAT_VERSION, counts, true);
    conn.send({ t: 'enter', entities: [] });
    conn.send({ t: 'equipment', id: 1, equipment: {} });
    expect(packets).toHaveLength(0);
    const frame = new Uint8Array([1, 2]);
    expect(conn.sendSnapshot!(frame)).toBe(true);
    expect(decodeServerPacket(packets[0] as string).map(m => m.t)).toEqual(['enter', 'equipment']);
    expect(packets[1]).toBe(frame);
    ws.bufferedAmount = 2 << 20;
    conn.send({ t: 'leave', ids: [1] });
    expect(conn.sendSnapshot!(frame)).toBe(false);
    await Promise.resolve();
    expect(decodeServerPacket(packets[2] as string)).toEqual([{ t: 'leave', ids: [1] }]);
    expect(counts).toMatchObject({ skippedSnapshots: 1, bytes: Buffer.byteLength(packets[0] as string) + 2 + Buffer.byteLength(packets[2] as string) });
  });

  const say = (world: World, id: number, dest: ChatDestination) => world.chat.send(id, 1,
    { t: 'chatSend', requestId: 1, text: '集合', ...dest }, 0, async () => 202);

  it('轻度拥堵可以丢快照，发送回执和对方收到的私聊仍会送达', async () => {
    const world = new World(emptyMap(256));
    const a = peer(world, '甲方', 101), b = peer(world, '乙方', 202);
    a.messages.length = 0;
    a.socket.bufferedAmount = b.socket.bufferedAmount = 2 << 20;
    a.conn.send({ t: 'snap', time: 1, entities: [] });
    expect(a.messages).toEqual([]);
    await say(world, a.id, { channel: 'whisper', to: '乙方' });
    expect(a.messages).toEqual([expect.objectContaining({ t: 'chatMessage', requestId: 1 })]);
    expect(b.messages).toEqual([expect.objectContaining({ t: 'chatMessage', from: '甲方' })]);
  });

  it('发送方超过硬上限时立即断开，即使下一次检查前缓冲已下降也不会空等回执', async () => {
    const world = new World(emptyMap(256));
    const a = peer(world, '甲方', 101), b = peer(world, '乙方', 202);
    a.socket.bufferedAmount = 9 << 20;
    await say(world, a.id, { channel: 'world' });
    a.socket.bufferedAmount = 0;
    expect(a.socket.readyState).toBe(WebSocket.CLOSED);
    expect(a.conn.chatVersion).toBe(CHAT_VERSION);
    expect(b.messages).toEqual([]);
  });

  it('收件方超过硬上限时，发送方得到对应请求的失败回执', async () => {
    const world = new World(emptyMap(256));
    const a = peer(world, '甲方', 101), b = peer(world, '乙方', 202);
    a.messages.length = 0;
    b.socket.bufferedAmount = 9 << 20;
    await say(world, a.id, { channel: 'whisper', to: '乙方' });
    expect(b.socket.readyState).toBe(WebSocket.CLOSED);
    expect(b.messages).toEqual([]);
    expect(a.messages).toEqual([{ t: 'chatError', requestId: 1, reason: 'unavailable' }]);
  });
});
