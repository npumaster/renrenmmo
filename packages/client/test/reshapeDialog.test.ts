import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';
import { defaultAppearance } from '@mmo/shared';
import type { ReshapeOffer } from '@mmo/shared';
import { expect, it } from 'vitest';

// 与账号入口测试共用可选的 Chromium。只访问本地页面，游戏连接在浏览器内拦截。
const chromiumPath = process.env.MMO_AUTH_TEST_CHROMIUM;
interface GameSocket {
  onMessage(handler: (message: string) => void): void;
  send(message: string): void;
  close(): Promise<void>;
}

async function startEditor() {
  const { chromium } = createRequire(new URL('../../../tools/models/package.json', import.meta.url))('playwright-core');
  const { createServer } = await import('vite');
  // 与登录测试共用项目配置，避免并行启动时因配置不同而清掉对方的依赖缓存。
  const server = await createServer({
    root: fileURLToPath(new URL('..', import.meta.url)), logLevel: 'error',
    server: { host: '127.0.0.1', port: 0, hmr: false, watch: null },
  });
  const browser = await chromium.launch({ executablePath: chromiumPath, args: ['--no-sandbox', '--disable-webgl'] });
  await server.listen();
  return { browser, server, url: server.resolvedUrls!.local[0] };
}

it.skipIf(!chromiumPath)('职业重塑在游戏内核对，取消、重复确认和断线均不会误提交，新角色直接创建', async () => {
  const { browser, server, url } = await startEditor();
  try {
    const page = await browser.newPage();
    // 暂停页面时钟，精确验证连点保护的边界，不依赖测试机速度。
    const now = Date.now();
    await page.clock.install({ time: now });
    await page.clock.pauseAt(now + 60_000);
    const messages: unknown[] = [];
    const native: string[] = [];
    page.on('dialog', (dialog: { type(): string; dismiss(): Promise<void> }) => {
      native.push(dialog.type());
      return dialog.dismiss();
    });
    const empty = { changes: [], returned: 0, waiting: 0 };
    const reshape: ReshapeOffer = {
      profile: { faction: 'stonewatch', classId: 'adventurer', appearance: defaultAppearance('female') },
      roles: { adventurer: empty, knight: empty, mage: empty, archer: {
        changes: [{ item: 'blade_1', next: 'bow_1', level: 3, source: '穿戴' }], returned: 2, waiting: 3,
      } },
    };
    let socket: GameSocket;
    let oldCharacter = true;
    await page.routeWebSocket('**/ws', (ws: GameSocket) => {
      socket = ws;
      ws.onMessage(raw => {
        const message = JSON.parse(raw);
        if (message.t === 'join') ws.send(JSON.stringify({ t: 'createCharacter', reshape: oldCharacter ? reshape : undefined }));
        else if (message.t !== 'ping') messages.push(message);
      });
    });
    await page.addInitScript(() => localStorage.setItem('mmo25d.session', JSON.stringify({ name: '旅人', token: 'test' })));
    await page.goto(url);
    const primary = page.locator('#primary-button');
    const dialog = page.locator('#reshape-confirm');
    const accept = page.locator('#reshape-accept');
    const classCard = (value: string) => page.locator(`#character-creation .profession-cards [data-value="${value}"]`);
    const archer = classCard('archer');
    await primary.click();
    await archer.click();
    expect(await page.locator('#character-creation .avatar-factions').isVisible()).toBe(false);
    expect(await page.locator('#character-creation .model-cards').isVisible()).toBe(false);
    expect(await archer.getAttribute('aria-checked')).toBe('true');
    expect(await page.locator('.profession-attributes').textContent()).toBe('力量 7　敏捷 15　智慧 7');
    expect(await page.locator('.profession-card').textContent()).toContain('加点确认后无法重置');
    await primary.click();
    expect(await dialog.isVisible()).toBe(true);
    expect(await page.locator('#reshape-title').textContent()).toContain('游侠');
    expect(await dialog.locator('strong').allTextContents()).toEqual(['1', '2', '3']);
    expect(await page.locator('#reshape-overflow').isVisible()).toBe(true);
    expect(await page.evaluate(() => document.activeElement?.id)).toBe('reshape-back');
    for (const [width, height] of [[844, 390], [640, 320], [1024, 480]]) {
      await page.setViewportSize({ width, height });
      const from = await primary.boundingBox(), to = await accept.boundingBox();
      expect(to.x, `${width}×${height} 的确认键应避开核对按钮`).toBeGreaterThan(from.x + from.width);
    }
    await page.clock.fastForward(300);
    await page.keyboard.press('Escape');
    expect(await page.evaluate(() => document.activeElement?.id)).toBe('primary-button');
    await primary.click();
    await page.clock.fastForward(200); // 前一次弹窗的计时器不能提前解锁这次确认。
    expect(await accept.isDisabled()).toBe(true);
    await page.locator('#reshape-back').click();
    expect(await archer.getAttribute('aria-checked')).toBe('true');
    expect(messages).toEqual([]);

    await classCard('knight').click();
    expect(await classCard('knight').getAttribute('aria-checked')).toBe('true');
    expect(await page.locator('.profession-attributes').textContent()).toBe('力量 11　敏捷 11　智慧 7');
    await primary.click();
    expect(await page.locator('#reshape-overflow').isVisible()).toBe(false);
    await page.clock.fastForward(499);
    expect(await accept.isDisabled()).toBe(true);
    await accept.evaluate((button: HTMLButtonElement) => button.click());
    expect(await dialog.isVisible()).toBe(true);
    const box = await accept.boundingBox();
    await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
    await page.mouse.down();
    await page.clock.fastForward(1);
    expect(await accept.isEnabled()).toBe(true);
    await page.mouse.up();
    expect(await dialog.isVisible()).toBe(true);
    expect(messages).toEqual([]);
    await page.mouse.dblclick(box.x + box.width / 2, box.y + box.height / 2);
    await expect.poll(() => messages).toEqual([{ t: 'confirmProfession', classId: 'knight' }]);
    socket!.send(JSON.stringify({ t: 'creationError' }));
    await primary.click();
    await socket!.close();
    await page.locator('#overlay[data-view=resume]').waitFor();
    expect(await dialog.isVisible()).toBe(false);

    oldCharacter = false;
    await primary.click();
    await archer.waitFor();
    await primary.click();
    await expect.poll(() => messages).toEqual([
      { t: 'confirmProfession', classId: 'knight' }, expect.objectContaining({ t: 'chooseCharacter' }),
    ]);
    expect(native).toEqual([]);
  } finally {
    await browser.close();
    await server.close();
  }
}, 30_000);

it.skipIf(!chromiumPath)('创建页只滚动选项，键盘选中项可见，重试保留随机阵营并允许改选', async () => {
  const { browser, server, url } = await startEditor();
  try {
    const page = await browser.newPage({ isMobile: true, hasTouch: true, viewport: { width: 844, height: 390 } });
    const submitted: string[] = [];
    await page.routeWebSocket('**/ws', (ws: GameSocket) => ws.onMessage(raw => {
      const msg = JSON.parse(raw);
      if (msg.t === 'join') ws.send(JSON.stringify({ t: 'createCharacter' }));
      if (msg.t === 'chooseCharacter') {
        submitted.push(msg.faction);
        ws.send(JSON.stringify({ t: 'creationError' }));
      }
    }));
    await page.addInitScript(() => localStorage.setItem('mmo25d.session', JSON.stringify({ name: '旅人', token: 'test' })));
    await page.goto(url);
    await page.locator('#primary-button').tap();
    const fields = page.locator('#character-creation .avatar-fields');
    await fields.waitFor();
    expect(await fields.locator('[data-faction=random]').getAttribute('aria-pressed')).toBe('true');
    await page.evaluate(() => document.fonts.ready);
    for (const [width, height] of [[844, 390], [568, 320], [390, 844], [561, 521], [800, 521], [1366, 768]]) {
      await page.setViewportSize({ width, height });
      const result = await fields.evaluate((list: HTMLElement) => {
        const preview = document.querySelector('#character-creation .avatar-preview')!;
        const primary = document.querySelector('#primary-button')!;
        const visible = (el: Element) => {
          const r = el.getBoundingClientRect();
          return r.width > 0 && r.height > 0 &&
            el.contains(document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2));
        };
        list.scrollTop = 0;
        const start = preview.getBoundingClientRect();
        const first = visible(list.querySelector('[data-faction=random]')!) &&
          visible(list.querySelector('.profession-cards button')!);
        list.scrollTop = list.scrollHeight;
        const end = preview.getBoundingClientRect();
        return {
          first, last: visible(list.querySelector('.skin-options button:last-child')!),
          fixed: start.top === end.top && start.left === end.left && visible(preview),
          usable: start.height >= 120 && list.clientHeight >= 120 && list.scrollWidth <= list.clientWidth,
          confirm: visible(primary),
        };
      });
      expect(result, `${width}×${height}`).toEqual({ first: true, last: true, fixed: true, usable: true, confirm: true });
    }

    await fields.locator('.hair-cards button').first().focus();
    await page.keyboard.press('End');
    expect(await fields.locator('.hair-cards button').last().evaluate((el: HTMLElement) => {
      const r = el.getBoundingClientRect();
      return el === document.activeElement && el.getAttribute('aria-checked') === 'true' &&
        el.contains(document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2));
    })).toBe(true);

    const submit = async (draw: number) => {
      const count = submitted.length;
      await page.locator('#primary-button:enabled').evaluate((button: HTMLButtonElement, random: number) => {
        const original = Math.random;
        try { Math.random = () => random; button.click(); } finally { Math.random = original; }
      }, draw);
      await expect.poll(() => submitted.length).toBe(count + 1);
      await page.locator('#primary-button:enabled').waitFor();
    };
    await submit(0);
    await submit(0.99);
    await fields.locator('[data-faction=tidebound]').tap();
    await submit(0);
    await fields.locator('[data-faction=random]').tap();
    await submit(0.99);
    expect(submitted).toEqual(['stonewatch', 'stonewatch', 'tidebound', 'tidebound']);
  } finally {
    await browser.close();
    await server.close();
  }
}, 30_000);
