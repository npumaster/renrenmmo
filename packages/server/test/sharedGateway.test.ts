import { once } from 'node:events';
import { createServer } from 'node:http';
import type { AddressInfo } from 'node:net';
import type { Worker } from 'node:worker_threads';
import { gzipSync } from 'node:zlib';
import { afterEach, expect, it, vi } from 'vitest';
import { WebSocket } from 'ws';
import { loadConfig } from '../src/config';
import { Gateway } from '../src/gateway';
import { createHttpHandler, type HttpDeps } from '../src/http';

afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllEnvs();
});

it('默认直连，同端口网关仅限回环地址，不能误开分端口或提前确认', () => {
  vi.spyOn(process, 'loadEnvFile').mockImplementation(() => {});
  vi.stubEnv('DATABASE_URL', 'test').stubEnv('REDIS_URL', 'test');
  vi.stubEnv('HOST', '::1').stubEnv('PORT', '5173').stubEnv('MAX_PLAYERS', '3000');
  vi.stubEnv('WS_GATEWAY_PORT', '0').stubEnv('WS_GATEWAY_SHARED_PORT', undefined).stubEnv('WS_GATEWAY_EARLY_ACK', '0');
  expect(loadConfig().gatewaySharedPort).toBe(false);
  vi.stubEnv('WS_GATEWAY_SHARED_PORT', '1');
  expect(loadConfig()).toMatchObject({ host: '::1', port: 5173, maxPlayers: 3000, gatewaySharedPort: true });
  vi.stubEnv('HOST', '0.0.0.0');
  expect(loadConfig).toThrow(/回环/);
  vi.stubEnv('HOST', '127.0.0.1').stubEnv('WS_GATEWAY_EARLY_ACK', '1');
  expect(loadConfig).toThrow(/提前确认/);
  vi.stubEnv('WS_GATEWAY_EARLY_ACK', '0').stubEnv('WS_GATEWAY_PORT', '18081');
  expect(loadConfig).toThrow(/独立端口/);
  vi.stubEnv('WS_GATEWAY_SHARED_PORT', '0');
  expect(loadConfig().gatewayPort).toBe(18081);
});

it('原端口支持 HTTP 和 WebSocket，网关线程重启后仍能访问同一服务', async () => {
  const auth: HttpDeps['auth'] = {
    register: vi.fn(), login: vi.fn().mockResolvedValue({ ok: true, name: '旅人', token: 'test' }),
    logout: vi.fn(), changePassword: vi.fn(),
  };
  const body = Buffer.from('游戏入口');
  const handler = createHttpHandler({
    auth, stats: histograms => ({ histograms }),
    staticFiles: new Map([['/', { body, gzip: gzipSync(body), type: 'text/html', etag: '"v1"', immutable: false }]]),
  });
  const server = createServer(handler).listen(0, '127.0.0.1');
  await once(server, 'listening');
  const httpPort = (server.address() as AddressInfo).port;
  const gateway = new Gateway(0, 8, peer => ({
    message(msg) { if (msg.t === 'ping') peer.conn.send({ t: 'pong', c: msg.c, s: 5 }); },
    closed() {},
  }), { bytes: 0, skippedSnapshots: 0, slowDisconnects: 0, sentSnapshots: 0, controlWrites: 0, controlMessages: 0 });
  try {
    await gateway.listen({ host: '127.0.0.1', httpPort });
    const base = 'http://127.0.0.1:' + gateway.stats.port;
    expect(gateway.stats).toMatchObject({ sharedPort: true, earlyAck: false, online: true });
    for (let attempt = 0; attempt < 2; attempt++) {
      const page = await fetch(base);
      expect(page.headers.get('content-encoding')).toBe('gzip');
      expect(await page.text()).toBe('游戏入口');
      expect((await fetch(base, { headers: { 'if-none-match': '"v1"' } })).status).toBe(304);
      expect((await fetch(base, { method: 'HEAD' })).headers.get('etag')).toBe('"v1"');
      expect(await (await fetch(base + '/stats?hist=1')).json()).toEqual({ histograms: true });
      const socket = new WebSocket(base.replace('http:', 'ws:') + '/ws');
      try {
        await once(socket, 'open');
        socket.send(JSON.stringify({ t: 'ping', c: 42 }));
        const [reply] = await once(socket, 'message');
        expect(JSON.parse(reply.toString())).toEqual({ t: 'pong', c: 42, s: 5 });
      } finally { socket.terminate(); }
      if (!attempt) {
        await (gateway as unknown as { worker: Worker }).worker.terminate();
        await vi.waitFor(() => expect(gateway.stats).toMatchObject({ online: true, restarts: 1 }), { timeout: 7000 });
      }
    }
    const login = (password: string) => fetch(base + '/api/login', {
      method: 'POST', body: JSON.stringify({ username: '旅人', password }),
    });
    expect((await login('x'.repeat(3000))).status).toBe(400);
    expect(auth.login).not.toHaveBeenCalled();
    expect(await (await login('test-password')).json()).toEqual({ name: '旅人', token: 'test' });
    expect(auth.login).toHaveBeenCalledWith('旅人', 'test-password');
    expect((await fetch(base + '/api/logout', { method: 'POST', headers: { authorization: 'Bearer test' } })).status).toBe(204);
    expect(auth.logout).toHaveBeenCalledWith('test');
    server.close();
    await once(server, 'close');
    expect((await fetch(base + '/stats')).status).toBe(503);
  } finally {
    gateway.close();
    if (server.listening) server.close();
  }
}, 15000);
