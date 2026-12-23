import { afterEach, expect, it, vi } from 'vitest';
import { CLOSE_CLIENT_TIMEOUT, CLOSE_MAP_MISMATCH, encodeSnapshot, GAME_PROTOCOL_VERSION, MAP_LAYOUT_VERSION } from '@mmo/shared';
import { DayClock } from '../src/dayClock';
import { Net } from '../src/net';

afterEach(() => {
  vi.unstubAllGlobals();
  vi.useRealTimers();
});

function connected() {
  vi.useFakeTimers();
  class Socket {
    static OPEN = 1;
    static current: Socket;
    readyState = 1;
    onopen!: () => void;
    onmessage!: (event: { data: string }) => void;
    onclose!: (event: { code: number }) => void;
    close = vi.fn();
    messages: { t: string; c?: number }[] = [];
    constructor() { Socket.current = this; }
    send(data: string) { this.messages.push(JSON.parse(data)); }
    receive(message: object) { this.onmessage({ data: JSON.stringify(message) }); }
  }
  vi.stubGlobal('WebSocket', Socket);
  vi.stubGlobal('location', { protocol: 'https:', host: 'localhost' });
  const net = new Net(), onClose = vi.fn(), entryId = '0'.repeat(32);
  net.onClose = onClose;
  net.connect('测试', entryId, true);
  const socket = Socket.current;
  const open = () => {
    socket.onopen();
    socket.receive({ t: 'welcome', selfId: 1, seed: 1, serverTime: 1, dayPhaseMs: 0,
      protocolVersion: GAME_PROTOCOL_VERSION, mapVersion: MAP_LAYOUT_VERSION });
  };
  return { net, socket, onClose, open, entryId };
}

it('断网时挂起连接探测，回前台后旧的 pong 不能掩盖失效连接', () => {
  const { net, socket, onClose, open, entryId } = connected();
  open();
  expect(socket.messages[0]).toMatchObject({ t: 'join', entryId, reconnect: true, token: '测试' });
  const c = socket.messages[1].c;
  net.setForeground(false);
  vi.advanceTimersByTime(90000);
  expect(onClose).not.toHaveBeenCalled();
  expect(socket.messages).toHaveLength(2);
  net.setForeground(true);
  net.setForeground(true);
  socket.receive({ t: 'pong', c, s: 10 });
  vi.advanceTimersByTime(5999);
  expect(onClose).not.toHaveBeenCalled();
  vi.advanceTimersByTime(1);
  expect(socket.close).toHaveBeenCalledExactlyOnceWith(CLOSE_CLIENT_TIMEOUT);
  expect(onClose).toHaveBeenCalledExactlyOnceWith(CLOSE_CLIENT_TIMEOUT);
  socket.onclose({ code: 1006 });
  expect(onClose).toHaveBeenCalledOnce();
  expect(vi.getTimerCount()).toBe(0);
});

it('唤醒时只保留一个探测计时器，正常回复后继续游戏，主动离开不触发重连', () => {
  const { net, socket, onClose, open } = connected();
  open();
  net.setForeground(false);
  vi.advanceTimersByTime(45000);
  const before = socket.messages.length;
  net.setForeground(true);
  net.setForeground(true);
  expect(socket.messages).toHaveLength(before + 1);
  const ping = socket.messages.at(-1)!;
  vi.advanceTimersByTime(30);
  socket.receive({ t: 'pong', c: ping.c, s: 46000 });
  vi.advanceTimersByTime(8000);
  expect(net.rtt).toBe(30);
  expect(onClose).not.toHaveBeenCalled();
  net.close();
  socket.onclose({ code: 1006 });
  vi.advanceTimersByTime(60000);
  expect(onClose).not.toHaveBeenCalled();
  expect(vi.getTimerCount()).toBe(0);
});

it('前台失去应答会主动结束半开连接', () => {
  const { onClose, open } = connected();
  open();
  vi.advanceTimersByTime(15000);
  expect(onClose).not.toHaveBeenCalled();
  vi.advanceTimersByTime(2000);
  expect(onClose).toHaveBeenCalledExactlyOnceWith(CLOSE_CLIENT_TIMEOUT);
});

it('连接握手或入场停滞会超时，等待玩家选角不受入场时限影响', () => {
  const { socket, onClose } = connected();
  vi.advanceTimersByTime(30000);
  expect(onClose).toHaveBeenCalledExactlyOnceWith(CLOSE_CLIENT_TIMEOUT);
  socket.onopen();
  expect(socket.messages).toHaveLength(0);
  const editor = connected();
  editor.socket.onopen();
  editor.socket.receive({ t: 'createCharacter' });
  for (let i = 0; i < 40; i++) {
    vi.advanceTimersByTime(1000);
    editor.socket.receive({ t: 'pong', c: performance.now(), s: 1 });
  }
  expect(editor.onClose).not.toHaveBeenCalled();
  editor.net.close();
});

it('自动重连发现协议不符后，迟到的异常断线和欢迎包不能改变入场结果', () => {
  const { net, socket, onClose } = connected();
  net.onMessage = vi.fn();
  const welcome = { t: 'welcome', selfId: 1, seed: 1, serverTime: 1, dayPhaseMs: 0,
    mapVersion: MAP_LAYOUT_VERSION, protocolVersion: GAME_PROTOCOL_VERSION };
  socket.onopen();
  socket.receive({ ...welcome, protocolVersion: GAME_PROTOCOL_VERSION - 1 });
  expect(socket.close).toHaveBeenCalledExactlyOnceWith(CLOSE_MAP_MISMATCH, expect.any(String));
  expect(onClose).toHaveBeenCalledExactlyOnceWith(CLOSE_MAP_MISMATCH);
  socket.receive(welcome);
  socket.onclose({ code: 1006 });
  vi.advanceTimersByTime(60000);
  expect(onClose).toHaveBeenCalledExactlyOnceWith(CLOSE_MAP_MISMATCH);
  expect(net.onMessage).not.toHaveBeenCalled();
  expect(vi.getTimerCount()).toBe(0);
});

it('协议升级拒绝旧欢迎包，不需要改变地图布局版本', () => {
  expect(GAME_PROTOCOL_VERSION).toBe(50);
  const welcome = { t: 'welcome', selfId: 1, seed: 1, serverTime: 1, mapVersion: MAP_LAYOUT_VERSION,
    protocolVersion: GAME_PROTOCOL_VERSION, dayPhaseMs: 0 };
  for (const invalid of [{ protocolVersion: undefined }, { protocolVersion: GAME_PROTOCOL_VERSION - 1 },
    { mapVersion: MAP_LAYOUT_VERSION - 1 }, ...[undefined, null, '0', -1, 3600000].map(dayPhaseMs => ({ dayPhaseMs }))]) {
    const { net, socket, onClose } = connected();
    net.onMessage = vi.fn();
    socket.onopen();
    socket.receive({ ...welcome, ...invalid });
    expect(onClose).toHaveBeenCalledExactlyOnceWith(CLOSE_MAP_MISMATCH);
    expect(net.onMessage).not.toHaveBeenCalled();
    expect(vi.getTimerCount()).toBe(0);
  }
  const { net, open } = connected();
  net.onMessage = vi.fn();
  open();
  expect(net.dayPhase()).toBeLessThan(500);
  expect(net.onMessage).toHaveBeenCalledTimes(1);
  net.close();
});

it('缺少首个基线时只请求一次关键帧，关键帧之后独立恢复增量', () => {
  class Socket {
    static OPEN = 1;
    static current: Socket;
    readyState = 1;
    sent: string[] = [];
    close = vi.fn();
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
  net.close();
});

it('玩家和怪物显示时钟只使用有效快照，空增量也能对时，重连后不沿用旧延迟', () => {
  class Socket {
    static OPEN = 1;
    static current: Socket;
    readyState = 1;
    send = vi.fn();
    close = vi.fn();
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
    expect(net.playerTime()).toBe(930);
    expect(net.serverNow()).toBe(1080);
    now.mockReturnValue(1300);
    old.frame(3, 2, 1200);
    expect(net.monsterTime()).toBeLessThanOrEqual(1000);
    expect(net.playerTime()).toBeLessThanOrEqual(1000);
    net.connect('重连');
    expect(old.close).toHaveBeenCalledOnce();
    old.frame(4, 0, 1300);
    Socket.current.frame(1, 0, 1295);
    expect(net.monsterTime()).toBe(1150);
    expect(net.playerTime()).toBe(1150);
  } finally { net.close(); now.mockRestore(); }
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
    close = vi.fn();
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
