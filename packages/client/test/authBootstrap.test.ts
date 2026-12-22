import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';
import { expect, it } from 'vitest';

const html = readFileSync(new URL('../index.html', import.meta.url), 'utf8');
const form = html.match(/<form\b[^>]*\bid="auth-form"[^>]*>[\s\S]*?<\/form>/)![0];

it('账号表单的原生提交不能把密码放进网址参数', () => {
  expect(form.slice(0, form.indexOf('>') + 1)).toMatch(/\bmethod="post"/i);
});

it('静态账号输入和操作默认禁用，脚本未启动时不会收集凭据', () => {
  const controls = [...form.matchAll(/<(?:input|button)\b[^>]*>/g)].map(match => match[0]);
  expect(controls.length).toBeGreaterThan(0);
  for (const control of controls) expect(control).toMatch(/\sdisabled(?:\s|=|\/?>)/);
  expect(form).toMatch(/<noscript>[\s\S]*JavaScript[\s\S]*<\/noscript>/);
});

// 浏览器验收复用素材工具的 Playwright，普通 pnpm test 不要求安装浏览器。
// MMO_AUTH_TEST_CHROMIUM=/path/to/chromium pnpm exec vitest run packages/client/test/authBootstrap.test.ts
const chromiumPath = process.env.MMO_AUTH_TEST_CHROMIUM;
interface RequestInfo {
  url(): string;
  method(): string;
  isNavigationRequest(): boolean;
  postData(): string | null;
}
interface RouteInfo {
  request(): RequestInfo;
  fulfill(response: { status: number; contentType: string; body: string }): Promise<void>;
  abort(error: string): Promise<void>;
}

it.skipIf(!chromiumPath)('登录前和继续游戏页面空闲时不取场景代码，提交后先加载代码，收到 welcome 才加载场景', async () => {
  const { chromium } = createRequire(new URL('../../../tools/models/package.json', import.meta.url))('playwright-core');
  const { createServer } = await import('vite');
  const server = await createServer({
    root: fileURLToPath(new URL('..', import.meta.url)), logLevel: 'error',
    server: { host: '127.0.0.1', port: 0, hmr: false, watch: null },
  });
  const browser = await chromium.launch({ executablePath: chromiumPath, args: ['--no-sandbox'] });
  try {
    await server.listen();
    const page = await browser.newPage();
    const paths: string[] = [], errors: string[] = [];
    page.on('request', (req: RequestInfo) => paths.push(new URL(req.url()).pathname));
    page.on('pageerror', (error: Error) => errors.push(error.message));
    let joined = false;
    await page.routeWebSocket('**/ws', (ws: { onMessage(fn: (data: string) => void): void }) => {
      ws.onMessage(data => { if (JSON.parse(data).t === 'join') joined = true; });
    });
    let accept!: () => void;
    const response = new Promise<void>(resolve => { accept = resolve; });
    await page.route('**/api/login', async (route: RouteInfo) => {
      await response;
      await route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ name: '旅人', token: 'test' }) });
    });
    const gameCode = () => paths.filter(path => /\/(gameEntry|game|hud|entities)\.ts$/.test(path));
    const world = () => paths.filter(path => /\.glb$|\/mapWorker\.ts$/.test(path));
    await page.goto(server.resolvedUrls!.local[0], { waitUntil: 'networkidle' });
    await page.locator('#primary-button').click();
    expect(gameCode()).toEqual([]);
    expect(world()).toEqual([]);
    await page.locator('#username-input').fill('旅人');
    await page.locator('#password-input').fill('test-password');
    const prefetch = page.waitForRequest((req: RequestInfo) => new URL(req.url()).pathname === '/src/gameEntry.ts');
    await page.locator('#primary-button').click();
    await prefetch;
    expect(joined).toBe(false);
    expect(world()).toEqual([]);
    accept();
    await expect.poll(() => joined, { timeout: 15000 }).toBe(true);
    await page.waitForLoadState('networkidle');
    expect(gameCode()).toContain('/src/game.ts');
    expect(world()).toEqual([]);
    paths.length = 0;
    await page.reload({ waitUntil: 'networkidle' });
    await page.locator('#overlay[data-view=resume]').waitFor();
    expect(gameCode()).toEqual([]);
    expect(world()).toEqual([]);
    expect(errors).toEqual([]);
  } finally {
    await browser.close();
    await server.close();
  }
}, 45000);

for (const scenario of ['禁用 JavaScript', '入口脚本加载失败']) {
  it.skipIf(!chromiumPath)(`${scenario}时点击与回车不能提交，原生提交也不携带凭据`, async () => {
    const { chromium } = createRequire(new URL('../../../tools/models/package.json', import.meta.url))('playwright-core');
    const browser = await chromium.launch({ executablePath: chromiumPath, headless: true, args: ['--no-sandbox'] });
    try {
      const context = await browser.newContext({ javaScriptEnabled: scenario !== '禁用 JavaScript' });
      const page = await context.newPage();
      const navigations: RequestInfo[] = [];
      let entryFailed = false;
      await page.route('**/*', (route: RouteInfo) => {
        const request = route.request();
        if (request.isNavigationRequest()) {
          navigations.push(request);
          return route.fulfill({ status: 200, contentType: 'text/html', body: request.method() === 'GET' ? html : '测试结束' });
        }
        if (new URL(request.url()).pathname === '/src/main.ts') entryFailed = true;
        return route.abort('failed');
      });
      await page.goto('http://auth.test/', { waitUntil: 'load' });
      expect(entryFailed).toBe(scenario === '入口脚本加载失败');
      for (const id of ['username-input', 'password-input', 'confirm-password-input', 'primary-button']) {
        expect(await page.locator('#' + id).isDisabled()).toBe(true);
      }
      if (scenario === '禁用 JavaScript') expect(await page.locator('noscript').innerText()).toContain('启用 JavaScript');
      const button = page.locator('#primary-button');
      await button.scrollIntoViewIfNeeded();
      const rect = await button.boundingBox();
      await page.mouse.click(rect.x + rect.width / 2, rect.y + rect.height / 2);
      await page.keyboard.press('Enter');
      await page.waitForTimeout(50);
      expect(navigations).toHaveLength(1);

      // 绕过按钮直接触发原生提交，验证禁用字段不会被浏览器序列化。
      const submitted = page.waitForRequest((request: RequestInfo) => request.isNavigationRequest() && request.method() === 'POST');
      await page.evaluate(() => {
        const root = document.querySelector<HTMLFormElement>('#auth-form')!;
        for (const input of root.querySelectorAll('input')) input.value = '仅供回归测试';
        root.requestSubmit();
      });
      const request = await submitted;
      expect(request.postData() ?? '').toBe('');
      for (const navigation of navigations) expect(new URL(navigation.url()).search).toBe('');
    } finally {
      await browser.close();
    }
  }, 15_000);
}
