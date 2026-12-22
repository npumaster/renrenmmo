import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';
import { expect, it } from 'vitest';
import { CLOSE_REPLACED, MAP_SIZE, villagePosition } from '@mmo/shared';

interface Socket {
  onMessage(callback: (data: string) => void): void;
  send(data: string): void;
  close(options: { code: number }): Promise<void>;
}

const executablePath = process.env.MMO_AUTH_TEST_CHROMIUM;

it.skipIf(!executablePath)('触屏本村首次预下载，离线重连时不再等待，顶号后不再重试', async () => {
  const { chromium } = createRequire(new URL('../../../tools/models/package.json', import.meta.url))('playwright-core');
  const { createServer } = await import('vite');
  const server = await createServer({
    root: fileURLToPath(new URL('..', import.meta.url)), logLevel: 'error',
    server: { host: '127.0.0.1', port: 0, hmr: false, watch: null },
  });
  const browser = await chromium.launch({ executablePath, args: ['--no-sandbox', '--no-proxy-server',
    '--use-angle=swiftshader', '--enable-unsafe-swiftshader'] });
  try {
    await server.listen();
    const page = await browser.newPage({ viewport: { width: 568, height: 320 }, isMobile: true, hasTouch: true });
    const errors: string[] = [], joins: { entryId: string; reconnect?: true }[] = [], sockets: Socket[] = [];
    const { x, z } = villagePosition(MAP_SIZE, 'stonewatch');
    let ready = 0, documents = 0;
    page.on('pageerror', (error: Error) => errors.push(error.message));
    page.on('request', (req: { isNavigationRequest(): boolean }) => { if (req.isNavigationRequest()) documents++; });
    await page.addInitScript(() => {
      localStorage.setItem('mmo25d.session', JSON.stringify({ name: '旅人', token: 'test' }));
      localStorage.setItem('mmo25d.settings', JSON.stringify({ muted: true, autoAttack: false, quality: 'low' }));
    });
    await page.routeWebSocket('**/ws', (ws: Socket) => {
      sockets.push(ws);
      ws.onMessage(raw => {
        const msg = JSON.parse(raw);
        if (msg.t === 'join') {
          joins.push({ entryId: msg.entryId, reconnect: msg.reconnect });
          const selfId = joins.length;
          ws.send(JSON.stringify({ t: 'welcome', selfId, seed: 20261127, serverTime: 1, dayPhaseMs: 0,
            mapVersion: msg.mapVersion, protocolVersion: msg.protocolVersion }));
          ws.send(JSON.stringify({ t: 'enter', entities: [
            { id: selfId, name: '旅人', kind: 'player', state: 0, hp: 100, maxHp: 100, x, z, level: 1,
              appearance: { model: 'male', body: 'superhero', hair: 'simple-parted' }, faction: 'stonewatch', classId: 'adventurer' },
          ] }));
        }
        if (msg.t === 'ping') ws.send(JSON.stringify({ t: 'pong', c: msg.c, s: msg.c }));
        if (msg.t === 'syncReady') ready++;
      });
    });
    await page.goto(server.resolvedUrls!.local[0] + '?profile=1');
    await page.locator('#primary-button:enabled').click();
    await expect.poll(() => ready, { timeout: 60000 }).toBe(1);
    expect(await page.locator('#profile-overlay').textContent()).toContain('preload ');
    await page.context().setOffline(true);
    await sockets[0].close({ code: 1001 });
    await page.locator('#overlay[data-view=reconnect]').waitFor();
    await page.waitForTimeout(1700);
    expect(sockets).toHaveLength(1);
    expect(await page.locator('#app canvas[data-renderer]').count()).toBe(0);
    const cancel = page.locator('#secondary-button');
    expect(await cancel.textContent()).toBe('取消重连');
    await cancel.click({ trial: true });
    await page.context().setOffline(false);
    await expect.poll(() => ready, { timeout: 60000 }).toBe(2);
    expect(await page.locator('#profile-overlay').textContent()).not.toContain('preload ');
    expect(joins[0].entryId).toMatch(/^[0-9a-f]{32}$/);
    expect(joins[0].reconnect).toBeUndefined();
    expect(joins[1]).toEqual({ entryId: joins[0].entryId, reconnect: true });
    expect(await page.locator('#app canvas[data-renderer]').count()).toBe(1);
    expect(documents).toBe(1);
    await sockets[1].close({ code: CLOSE_REPLACED });
    await page.locator('#overlay[data-view=ended]').waitFor();
    await page.waitForTimeout(1700);
    expect(await page.locator('#overlay-message').textContent()).toContain('别处');
    expect(sockets).toHaveLength(2);
    expect(errors).toEqual([]);
  } finally {
    await browser.close();
    await server.close();
  }
}, 150000);
