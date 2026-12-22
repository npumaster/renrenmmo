import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';
import { expect, it } from 'vitest';

// 只在显式指定支持 Vulkan SwiftShader 的本地 Chromium 时运行。整场回归另见 pnpm render:profile。
const executablePath = process.env.MMO_WEBGPU_TEST_CHROMIUM;
interface Socket {
  onMessage(callback: (raw: string) => void): void;
  send(data: string): void;
}

it.skipIf(!executablePath)('WebGPU 初始化失败时自动回退，运行中丢失设备可重新进入，默认入口不加载实验分包', async () => {
  const { chromium } = createRequire(new URL('../../../tools/models/package.json', import.meta.url))('playwright-core');
  const { createServer } = await import('vite');
  const server = await createServer({
    root: fileURLToPath(new URL('..', import.meta.url)), logLevel: 'error',
    server: { host: '127.0.0.1', port: 0, hmr: false, watch: null },
  });
  const browser = await chromium.launch({ executablePath, args: ['--no-sandbox', '--no-proxy-server',
    '--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--enable-unsafe-webgpu',
    '--enable-features=Vulkan', '--use-vulkan=swiftshader'] });
  try {
    await server.listen();
    const page = await browser.newPage({ viewport: { width: 568, height: 320 }, isMobile: true, hasTouch: true });
    page.setDefaultTimeout(60_000);
    const errors: string[] = [], requests: string[] = [], fallbacks: string[] = [];
    page.on('pageerror', (error: Error) => errors.push(error.message));
    page.on('console', (msg: { type(): string; text(): string }) => {
      if (msg.type() === 'error' && !msg.text().startsWith('WebGPU 已中断')) errors.push(msg.text());
      if (msg.type() === 'warning' && msg.text().startsWith('WebGPU 初始化失败')) fallbacks.push(msg.text());
      else if (msg.type() === 'warning' && /THREE\.|Shader/.test(msg.text())) errors.push(msg.text());
    });
    page.on('request', (req: { url(): string }) => {
      const path = new URL(req.url()).pathname;
      if (path.includes('/src/webgpu/') || path.includes('three_webgpu')) requests.push(path);
    });
    await page.addInitScript(() => {
      if (!sessionStorage.getItem('started')) {
        localStorage.setItem('mmo25d.session', JSON.stringify({ name: '旅人', token: 'test' }));
        localStorage.setItem('mmo25d.settings', JSON.stringify({ muted: true, quality: 'low', autoAttack: false }));
        sessionStorage.setItem('started', '1');
      }
      const fault = new URLSearchParams(location.search).get('fault');
      if (fault === 'canvas') {
        GPUCanvasContext.prototype.configure = () => { throw new Error('模拟画布配置失败'); };
      }
      const make = GPUAdapter.prototype.requestDevice;
      GPUAdapter.prototype.requestDevice = async function (options) {
        const device = await make.call(this, options);
        const destroy = device.destroy.bind(device);
        device.destroy = () => { document.body.dataset.gpuReleased = 'yes'; destroy(); };
        const loss = new Promise<GPUDeviceLostInfo>(resolve => {
          if (fault === 'lost') return resolve({ reason: 'unknown', message: '初始化时设备已失效' } as GPUDeviceLostInfo);
          addEventListener('simulate-loss', () => resolve({ reason: 'unknown', message: '模拟设备丢失' } as GPUDeviceLostInfo), { once: true });
        });
        Object.defineProperty(device, 'lost', { value: Promise.race([device.lost, loss]) });
        return device;
      };
    });
    await page.routeWebSocket('**/ws', (ws: Socket) => ws.onMessage(raw => {
      const msg = JSON.parse(raw);
      if (msg.t === 'join') {
        ws.send(JSON.stringify({ t: 'welcome', selfId: 1, seed: 20261127, dayPhaseMs: 1350000, serverTime: 1,
          mapVersion: msg.mapVersion, protocolVersion: msg.protocolVersion }));
        ws.send(JSON.stringify({ t: 'enter', entities: [
          { id: 1, name: '旅人', kind: 'player', state: 0, hp: 100, maxHp: 100, x: 361, z: 170, level: 35,
            appearance: { model: 'male', body: 'superhero', hair: 'simple-parted' }, faction: 'stonewatch',
            classId: 'adventurer', equipment: { mainHand: 'dragon_blade', chest: 'mil_adventurer_7_chest' } },
          { id: 2, name: '狼', monsterKind: 'wolf', kind: 'monster', state: 0, x: 364, z: 170, level: 3, hp: 100, maxHp: 100 },
        ] }));
      }
      if (msg.t === 'ping') ws.send(JSON.stringify({ t: 'pong', c: msg.c, s: msg.c }));
    }));
    const origin = server.resolvedUrls!.local[0];
    await page.goto(origin + '?profile=1&renderer=webgpu#world');
    const enter = page.locator('#primary-button:enabled');
    await enter.waitFor();
    expect(requests).toEqual([]);
    const join = async (kind: string) => {
      await enter.click();
      await page.waitForFunction(() => document.querySelector('#profile-overlay')?.textContent?.includes('fps') ||
        document.querySelector('#overlay[data-view=ended]'), null, { polling: 250 });
      expect(errors).toEqual([]);
      expect(await page.locator('#app canvas[data-renderer]').getAttribute('data-renderer')).toBe(kind);
      const profile = await page.locator('#profile-overlay').textContent();
      expect(profile).toContain(kind === 'webgpu' ? 'WebGPU' : 'WebGL2');
      expect(profile).toMatch(/calls [1-9]\d* +tris [1-9]/);
      await page.locator('.unit-player .unit-portrait.has-unit-portrait').waitFor({ state: 'attached' });
    };
    await join('webgpu');
    expect(requests.length).toBeGreaterThan(0);
    await page.evaluate(() => dispatchEvent(new Event('simulate-loss')));
    await page.locator('#overlay[data-view=ended]').waitFor();
    expect(await page.locator('#overlay-message').textContent()).toContain('WebGL 2');
    expect(page.url()).toBe(origin + '?profile=1#world');
    await page.waitForFunction(() => !document.querySelector('#app canvas[data-renderer]'));
    requests.length = 0;
    await Promise.all([page.waitForEvent('load'), enter.click()]);
    await page.locator('#overlay[data-view=resume]').waitFor();
    await join('webgl');
    expect(requests).toEqual([]);
    expect(fallbacks).toEqual([]);
    for (const fault of ['lost', 'canvas']) {
      await page.goto(origin + '?profile=1&renderer=webgpu&fault=' + fault);
      await join('webgl');
      expect(fallbacks.splice(0)).toHaveLength(1);
      expect(await page.locator('body').getAttribute('data-gpu-released')).toBe('yes');
    }
    expect(errors).toEqual([]);
  } finally {
    await browser.close();
    await server.close();
  }
}, 180_000);
