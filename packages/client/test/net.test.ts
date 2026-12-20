import { afterEach, expect, it, vi } from 'vitest';
import { CLOSE_MAP_MISMATCH, encodeSnapshot, GAME_PROTOCOL_VERSION, MAP_LAYOUT_VERSION } from '@mmo/shared';
import { DayClock } from '../src/dayClock';
import { Net } from '../src/net';

afterEach(() => vi.unstubAllGlobals());

it('协议升级拒绝旧欢迎包，不需要改变地图布局版本', () => {
  expect(GAME_PROTOCOL_VERSION).toBe(50);
  class Socket {
    static OPEN = 1;
    static current: Socket;
    readyState = 1;
    onmessage!: (event: { data: string }) => void;
    close = vi.fn();
    send() {}
    constructor() { Socket.current = this; }
  }
  vi.stubGlobal('WebSocket', Socket);
  vi.stubGlobal('location', { protocol: 'http:', host: 'localhost' });
  const net = new Net(), accepted = vi.fn(); net.onMessage = accepted; net.connect('测试');
  const welcome = { t: 'welcome', selfId: 1, seed: 1, serverTime: 1, mapVersion: MAP_LAYOUT_VERSION };
  Socket.current.onmessage({ data: JSON.stringify(welcome) });
  expect(Socket.current.close).toHaveBeenCalledWith(CLOSE_MAP_MISMATCH, expect.any(String));
  expect(accepted).not.toHaveBeenCalled();
  Socket.current.onmessage({ data: JSON.stringify({ ...welcome, protocolVersion: GAME_PROTOCOL_VERSION - 1 }) });
  expect(Socket.current.close).toHaveBeenCalledTimes(2);
  expect(Socket.current.close).toHaveBeenCalledWith(CLOSE_MAP_MISMATCH, expect.any(String));
  expect(accepted).not.toHaveBeenCalled();
  for (const dayPhaseMs of [undefined, null, '0', -1, 3600000]) {
    Socket.current.onmessage({ data: JSON.stringify({ ...welcome, protocolVersion: GAME_PROTOCOL_VERSION, dayPhaseMs }) });
  }
  expect(accepted).not.toHaveBeenCalled();
  expect(Socket.current.close).toHaveBeenCalledTimes(7);
  Socket.current.onmessage({ data: JSON.stringify({ ...welcome, protocolVersion: GAME_PROTOCOL_VERSION, dayPhaseMs: 0 }) });
  expect(net.dayPhase()).toBeLessThan(500);
  expect(accepted).toHaveBeenCalledTimes(1);
});

it('缺少首个基线时只请求一次关键帧，关键帧之后独立恢复增量', () => {
  class Socket {
    static OPEN = 1;
    static current: Socket;
    readyState = 1;
    sent: string[] = [];
    onmessage!: (event: { data: ArrayBuffer }) => void;
    constructor() { Socket.current = this; }
    send(data: string) { this.sent.push(JSON.parse(data).t); }
    frame(seq: number, base: number) {
      this.onmessage({ data: encodeSnapshot({ seq, base, time: seq * 100, entities: [[1, seq, 1, 0, 100]] }).buffer });
    }
  }
  vi.stubGlobal('WebSocket', Socket);
  vi.stubGlobal('location', { protocol: 'http:', host: 'localhost' });
  const net = new Net(), times: number[] = [];
  net.onMessage = m => { if (m.t === 'snap') times.push(m.time); };
  net.connect('测试');
  const socket = Socket.current;
  socket.frame(2, 1); socket.frame(3, 2);
  expect(socket.sent).toEqual(['syncReady']);
  expect(times).toEqual([]);
  socket.frame(4, 0); socket.frame(5, 4);
  socket.frame(8, 7); socket.frame(9, 8); socket.frame(10, 0);
  expect(times).toEqual([400, 500, 1000]);
  expect(socket.sent).toEqual(['syncReady', 'syncReady']);
});

it('怪物显示时钟只使用有效快照，空增量也能对时，重连后不沿用旧延迟', () => {
  class Socket {
    static OPEN = 1;
    static current: Socket;
    readyState = 1;
    send = vi.fn();
    onmessage!: (event: { data: ArrayBuffer }) => void;
    constructor() { Socket.current = this; }
    frame(seq: number, base: number, time: number) {
      this.onmessage({ data: encodeSnapshot({ seq, base, time, entities: [] }).buffer });
    }
  }
  vi.stubGlobal('WebSocket', Socket);
  vi.stubGlobal('location', { protocol: 'http:', host: 'localhost' });
  const net = new Net(), now = vi.spyOn(performance, 'now').mockReturnValue(1080);
  try {
    net.connect('第一次');
    const old = Socket.current;
    old.frame(1, 0, 1000);
    expect(net.monsterTime()).toBe(860);
    expect(net.serverNow()).toBe(1080);
    now.mockReturnValue(1300);
    old.frame(3, 2, 1200);
    expect(net.monsterTime()).toBeLessThanOrEqual(1000);
    net.connect('重连');
    old.frame(4, 0, 1300);
    Socket.current.frame(1, 0, 1295);
    expect(net.monsterTime()).toBe(1150);
  } finally { now.mockRestore(); }
});

it('跨整点的校时沿最近方向平滑修正，后台恢复和重新入场直接对齐', () => {
  const sky = new DayClock();
  sky.align(3_599_950, 109);
  expect(sky.sample(0, 109)).toBe(3_599_950);
  expect(sky.sample(100, 224)).toBe(60);
  expect(sky.sample(200, 324)).toBe(165);
  expect(sky.sample(300, 100)).toBe(255);
  expect(sky.sample(3600300, 3600340)).toBe(181);
  sky.align(300_000, 900_000);
  expect(sky.sample(3600320, 900_013)).toBe(300_013);
});

it('重连丢弃旧连接的校时样本、晚到的天色和断开事件', () => {
  class Socket {
    static current: Socket;
    onmessage!: (event: { data: string }) => void;
    onclose!: (event: { code: number }) => void;
    constructor() { Socket.current = this; }
    receive(value: object) { this.onmessage({ data: JSON.stringify(value) }); }
  }
  vi.stubGlobal('WebSocket', Socket);
  vi.stubGlobal('location', { protocol: 'http:', host: 'localhost' });
  const net = new Net();
  net.onClose = vi.fn();
  const now = vi.spyOn(performance, 'now').mockReturnValue(2000);
  try {
    const welcome = {t:'welcome',selfId:1,seed:1,mapVersion:MAP_LAYOUT_VERSION,protocolVersion:GAME_PROTOCOL_VERSION};
    net.connect('第一条连接');
    const old = Socket.current;
    old.receive({ ...welcome,serverTime:5_000_000,dayPhaseMs:3_599_900 });
    old.receive({t:'pong',c:1996,s:5_000_000});
    expect(net.dayPhase()).toBe(3_599_902);
    net.connect('重新入场');
    Socket.current.receive({...welcome,serverTime:3_000,dayPhaseMs:77});
    old.receive({...welcome,serverTime:335_000,dayPhaseMs:237_000});
    old.receive({t:'pong',c:1999,s:9_999_999});
    old.onclose({code:1000});
    expect(net.onClose).not.toHaveBeenCalled();
    expect(net.serverNow()).toBe(3000);
    expect(net.dayPhase()).toBe(77);
    now.mockReturnValue(2100);
    expect(net.dayPhase()).toBe(177);
  } finally { now.mockRestore(); }
});
