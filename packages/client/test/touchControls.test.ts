import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { Hud } from '../src/hud';
import { setupHud } from './hudFixture';

declare const HudUI: typeof import('./hudBrowser');
const chromium = process.env.MMO_AUTH_TEST_CHROMIUM;
type Finger = { x: number; y: number; id: number };

describe.skipIf(!chromium)('手机横屏多点触摸', () => {
  let fixture: Awaited<ReturnType<typeof setupHud>>;
  beforeAll(async () => { fixture = await setupHud(chromium!); }, 30_000);
  afterAll(async () => { await fixture?.browser.close(); });

  async function open(width = 844, height = 390) {
    const { page, handle } = await fixture.open(width, height, true);
    const events = await handle.evaluateHandle((hud: Hud) => {
      hud.enterPlayer({ name: '游侠', classId: 'archer', level: 30 }, 'male');
      hud.setHp(90, 100);
      hud.setMana(100, 100);
      hud.chat.start('游侠', () => true);
      return HudUI.mountTouch(hud);
    });
    const read = () => events.evaluate((log: string[]) => log.splice(0));
    const client = await page.context().newCDPSession(page);
    const touch = (phase: 'Start' | 'Move' | 'End' | 'Cancel', ...touchPoints: Finger[]) =>
      client.send('Input.dispatchTouchEvent', { type: 'touch' + phase, touchPoints });
    const point = async (selector: string, id: number, dx = 0): Promise<Finger> => {
      const box = await page.locator(selector).boundingBox();
      return { id, x: box.x + box.width / 2 + dx, y: box.y + box.height / 2 };
    };
    const left = await point('.virtual-joystick', 1, 30);
    const attack = await point('.touch-attack', 2);
    return { page, handle, point, left, attack, touch, read };
  }

  const holdCases = [[844, 390, true], [844, 390, false], [568, 320, true], [568, 320, false]] as const;
  it.each(holdCases)('%i×%i 移动和普攻独立捕获，摇杆先按下并先松开 %s', async (width, height, leftFirst) => {
    const { page, handle, touch, read, left, attack } = await open(width, height);
    try {
      const [first, second] = leftFirst ? [left, attack] : [attack, left];
      await touch('Start', first);
      await touch('Start', first, second);
      expect(await read()).toEqual(leftFirst ? ['walk', 'start'] : ['start', 'walk']);
      const tick = () => handle.evaluate((hud: Hud) => {
        const now = performance.now() + 510;
        hud.touch.tickAttack(now);
        hud.touch.tickAttack(now + 100);
      });
      await tick();
      expect(await read()).toEqual(['hold']);
      await touch('End', first);
      expect(await read()).toEqual(leftFirst ? ['stop'] : ['release']);
      if (leftFirst) {
        await handle.evaluate((hud: Hud) => hud.touch.tickAttack(performance.now() + 1100));
        expect(await read()).toEqual(['hold']);
      } else {
        await touch('Move', { ...left, x: left.x - 80 });
        await tick();
        expect(await read()).toEqual(['walk']);
      }
      await touch('End');
      expect(await read()).toEqual(leftFirst ? ['release'] : ['stop']);
      expect(await page.locator('.virtual-joystick').isVisible()).toBe(true);
      expect(await page.locator('.held, .virtual-joystick.active').count()).toBe(0);
    } finally { await page.close(); }
  }, 15_000);

  it('摇杆按住时右指翻页、跳跃、翻滚、释放快捷格、交互均只触发一次', async () => {
    const { page, handle, touch, point, read, left } = await open();
    try {
      await touch('Start', left);
      for (const selector of ['.touch-page', '.action-slot[data-slot="8"]', '.touch-dodge', '.touch-jump', '.touch-interact']) {
        const right = await point(selector, 2);
        await touch('Start', left, right);
        await touch('End', right);
      }
      await touch('End');
      expect(await read()).toEqual(['walk', 'jump', 'dodge', 'jump', 'interact', 'stop']);
      await handle.evaluate((hud: Hud) => hud.setSkillState({ cooldowns: { jump: performance.now() + 8000 }, effects: [] }));
      expect(await page.locator('.touch-jump').isDisabled()).toBe(true);
      expect(await page.locator('.touch-jump .hud-skill-seconds').textContent()).toBe('8');
      expect(await page.locator('[data-slot="8"] .hud-skill-seconds').textContent()).toBe('8');
      await page.locator('.touch-interact').tap();
      expect(await read()).toEqual(['interact']);
      await page.locator('.touch-more').tap();
      await page.locator('.action-edit').tap();
      expect(await page.locator('.action-editor-slot').count()).toBe(10);
    } finally { await page.close(); }
  }, 15_000);

  it('只有两个场景触点参与缩放，左侧空白拖动不点地，按键滑出不穿透', async () => {
    const { page, touch, point, read, left } = await open();
    try {
      const a = { x: 315, y: 195, id: 1 }, b = { x: 545, y: 195, id: 2 };
      await touch('Start', a);
      await touch('Move', { ...a, x: 250 });
      await touch('End');
      expect(await read()).toEqual([]);
      await touch('Start', left);
      await touch('Start', left, b);
      await touch('Move', left, { ...b, x: 610 });
      await touch('End');
      expect(await read()).toEqual(['walk', 'rotate', 'stop']);
      await touch('Start', a, b);
      await touch('Move', { ...a, x: 270 }, { ...b, x: 605 });
      await touch('End');
      const zoom = await read();
      expect(zoom.length).toBeGreaterThan(0);
      expect(new Set(zoom)).toEqual(new Set(['zoom']));
      await touch('Start', await point('.touch-dodge', 1));
      await touch('Move', a);
      await touch('End');
      expect(await read()).toEqual([]);
      await touch('Start', a);
      await touch('End');
      expect(await read()).toEqual(['pick']);
    } finally { await page.close(); }
  }, 15_000);

  it('转镜头后第二指落在场景改为缩放，落在摇杆则继续转动和走位', async () => {
    const { page, touch, read, left } = await open();
    try {
      const start = { id: 2, x: 540, y: 190 };
      const drag = { ...start, x: 585 }, end = { ...start, x: 645 };
      for (const x of [275, 455]) {
        const scene = { id: 1, x, y: 190 };
        await touch('Start', start);
        await touch('Move', drag);
        expect(await read()).toEqual(['rotate']);
        await touch('Start', drag, scene);
        await touch('Move', end, scene);
        await touch('End');
        const events = await read();
        expect(events.length).toBeGreaterThan(0);
        expect(new Set(events)).toEqual(new Set(['zoom']));
      }
      await touch('Start', start);
      await touch('Move', drag);
      await touch('Start', drag, left);
      await touch('Move', end, left);
      await touch('End');
      expect(await read()).toEqual(['rotate', 'walk', 'rotate', 'stop']);
    } finally { await page.close(); }
  }, 15_000);

  it('翻页保留角色自定义绑定，固定动作不占格，关闭编辑器和切换角色后状态正确', async () => {
    const { page, handle, read } = await open();
    try {
      await handle.evaluate((hud: Hud) => {
        const old = Array(10).fill(null);
        old[4] = { kind: 'skill', id: 'jump' };
        old[8] = { kind: 'skill', id: 'dodge' };
        Object.defineProperty(window, 'localStorage', { value: {
          getItem: (key: string) => key.endsWith(':archer:小弓') ? JSON.stringify(old) : null,
          setItem: () => { document.body.dataset.written = '1'; },
        } });
        hud.enterPlayer({ name: '小弓', level: 30, classId: 'archer' }, 'male');
      });
      await page.locator('.action-slot[data-slot="4"]').tap();
      await page.locator('.touch-dodge').tap();
      await page.locator('.touch-page').tap();
      await page.locator('.action-slot[data-slot="8"]').tap();
      await page.locator('.touch-jump').tap();
      expect(await read()).toEqual(['jump', 'dodge', 'dodge', 'jump']);
      await page.locator('.touch-more').tap();
      await page.locator('.action-edit').tap();
      await page.keyboard.press('Escape');
      expect(await page.locator('.touch-page').textContent()).toBe('2/2');
      await handle.evaluate((hud: Hud) => hud.enterPlayer({name: '小法', level: 30, classId: 'mage'}, 'male'));
      expect(await page.locator('.touch-page').textContent()).toBe('1/2');
      expect(await page.locator('body').getAttribute('data-written')).toBeNull();
    } finally { await page.close(); }
  }, 15_000);

  it('聊天与背包可直接打开，聚焦聊天输入时不会触发战斗按钮', async () => {
    const { page, touch, point, read, left } = await open();
    try {
      const chat = await point('.chat-open', 2);
      await touch('Start', left, chat);
      await touch('End', chat);
      await touch('End');
      expect(await page.locator('#chat-text').isVisible()).toBe(true);
      expect(await page.locator('.touch-attack').isVisible()).toBe(false);
      await page.locator('.chat-close').tap();
      await page.locator('.hud-bag').tap();
      expect(await page.locator('#bag-panel').isVisible()).toBe(true);
      expect(await read()).toEqual(['walk', 'stop']);
    } finally { await page.close(); }
  }, 15_000);

  it.each(['取消触摸', '打开背包', '转屏'])('%s 后释放摇杆和连打，不再续报', async action => {
    const { page, handle, touch, read, left, attack } = await open();
    try {
      await touch('Start', left, attack);
      expect(await read()).toEqual(['walk', 'start']);
      if (action === '取消触摸') await touch('Cancel');
      if (action === '打开背包') await handle.evaluate((hud: Hud) => hud.toggleBag());
      if (action === '转屏') {
        await page.setViewportSize({ width: 390, height: 844 });
        await page.waitForFunction(() => !document.querySelector('.held'));
      }
      await handle.evaluate((hud: Hud) => hud.touch.tickAttack(performance.now() + 1000));
      expect((await read()).sort()).toEqual(['release', 'stop']);
    } finally { await page.close(); }
  }, 15_000);
});
