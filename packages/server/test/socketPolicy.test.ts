import { once } from 'node:events';
import { createServer } from 'node:http';
import type { AddressInfo } from 'node:net';
import { afterEach, expect, it, vi } from 'vitest';
import { WebSocket } from 'ws';
import { CLOSE_AUTH_FAILED, CLOSE_REPLACED } from '@mmo/shared';
import { socketEndpoint } from '../src/socketEndpoint';
import { DisconnectLog, serverCloseReason, SocketPolicy } from '../src/socketPolicy';

afterEach(() => { vi.restoreAllMocks(); vi.useRealTimers(); });

function burst(policy: SocketPolicy, at: number, count: number): number {
  let accepted = 0;
  while (accepted < count && policy.allow(at)) accepted++;
  return accepted;
}

it('网络停顿后可接收积压的移动操作，补收额度有期限和上限', () => {
  const policy = new SocketPolicy();
  expect(policy.allow(0)).toBe(true);
  // 12 次按下松开及 4 次校时，曾在收到第 41 条时误断开。
  expect(burst(policy, 4000, 52)).toBe(52);
  expect(burst(policy, 5000, 41)).toBe(40);
  expect(burst(policy, 9000, 121)).toBe(120);
  expect(burst(policy, 9100, 4)).toBe(3);
});

it('初次输入和稳定连接不放宽每秒 30 条、突发 40 条的限制', () => {
  const policy = new SocketPolicy();
  expect(burst(policy, 8000, 41)).toBe(40);
  expect(burst(policy, 9000, 31)).toBe(30);
  expect(burst(policy, 10000, 31)).toBe(30);
  for (let i = 11; i < 21; i++) expect(policy.allow(i * 1000)).toBe(true);
  expect(burst(policy, 20000, 40)).toBe(39);
});

it('漏回一次协议心跳可恢复，连续两次没有应答才断线', () => {
  const policy = new SocketPolicy();
  expect(policy.shouldPing()).toBe(true);
  expect(policy.shouldPing()).toBe(true);
  policy.alive();
  expect(policy.shouldPing()).toBe(true);
  expect(policy.shouldPing()).toBe(true);
  expect(policy.shouldPing()).toBe(false);
});

it('日志按关闭码与服务端原因汇总，不输出原始文案', () => {
  const info = vi.spyOn(console, 'info').mockImplementation(() => {});
  const log = new DisconnectLog();
  log.record(1006, 'heartbeat_timeout');
  log.record(1006, 'heartbeat_timeout');
  log.record(1006);
  log.record(CLOSE_REPLACED, serverCloseReason(CLOSE_REPLACED, '其他文字'));
  log.record(CLOSE_AUTH_FAILED, serverCloseReason(CLOSE_AUTH_FAILED, '私有信息'));
  log.flush();
  log.flush();
  expect(info.mock.calls.flat()).toEqual([
    '[ws] 断开 code=1006 reason=heartbeat_timeout count=2',
    '[ws] 断开 code=1006 reason=transport count=1',
    '[ws] 断开 code=4002 reason=replaced count=1',
    '[ws] 断开 code=4001 reason=auth_failed count=1',
  ]);
});

it('真实连接收到游戏心跳仍存活，静默连接超时只离场一次', async () => {
  vi.useFakeTimers({ toFake: ['setInterval', 'clearInterval'] });
  const info = vi.spyOn(console, 'info').mockImplementation(() => {});
  const server = createServer().listen(0, '127.0.0.1');
  await once(server, 'listening');
  const closed = vi.fn();
  const endpoint = socketEndpoint(server, peer => ({
    closed, message(msg) {
      if (msg.t === 'ping') peer.conn.send({ t: 'pong', c: msg.c, s: 1 });
    },
  }), { bytes: 0, skippedSnapshots: 0, slowDisconnects: 0 });
  const url = 'ws://127.0.0.1:' + (server.address() as AddressInfo).port + '/ws';
  const silent = new WebSocket(url, { autoPong: false });
  const active = new WebSocket(url, { autoPong: false });
  try {
    await Promise.all([once(silent, 'open'), once(active, 'open')]);
    for (let i = 0; i < 2; i++) {
      const probe = Promise.all([once(silent, 'ping'), once(active, 'ping')]);
      vi.advanceTimersByTime(30000);
      await probe;
      active.send(JSON.stringify({ t: 'ping', c: i }));
      await once(active, 'message');
      expect(closed).not.toHaveBeenCalled();
    }
    const detected = Promise.all([once(silent, 'close'), once(active, 'ping')]);
    vi.advanceTimersByTime(30000);
    await detected;
    expect(active.readyState).toBe(WebSocket.OPEN);
    await vi.waitFor(() => expect(closed).toHaveBeenCalledTimes(1));
    vi.advanceTimersByTime(5000);
    expect(info).toHaveBeenCalledWith('[ws] 断开 code=1006 reason=heartbeat_timeout count=1');
  } finally {
    const stopped = once(endpoint.wss, 'close');
    endpoint.close();
    active.terminate(); silent.terminate();
    await stopped;
    server.close();
  }
});
