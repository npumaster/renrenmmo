import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';
import { expect, it } from 'vitest';
import type { MilitaryCraft, MilitaryRequest, MilitaryStatus } from '@mmo/shared';
import type { MilitaryPanel } from '../src/militaryPanel';
import { clientStyles } from './fontFixture';

const chromiumPath = process.env.MMO_AUTH_TEST_CHROMIUM;
declare const MilitaryUI: typeof import('../src/militaryPanel');
interface Fixture { panel: MilitaryPanel; requests: (MilitaryRequest | MilitaryCraft)[]; status: MilitaryStatus }

it.skipIf(!chromiumPath)('电脑和手机军需按领取时军衔展示，等待回执时不重复提交，跨周查榜可重试', async () => {
  const { build } = await import('vite');
  const output = await build({
    root: fileURLToPath(new URL('..', import.meta.url)), configFile: false, publicDir: false, logLevel: 'error',
    build: { write: false, lib: { entry: 'src/militaryPanel.ts', formats: ['iife'], name: 'MilitaryUI' } },
  });
  const bundle = Array.isArray(output) ? output[0] : output;
  if (!('output' in bundle)) throw Error('未生成军衔组件');
  const css = clientStyles();
  const { chromium } = createRequire(new URL('../../../tools/models/package.json', import.meta.url))('playwright-core');
  const browser = await chromium.launch({ executablePath: chromiumPath,
    args: ['--no-sandbox', '--use-angle=swiftshader', '--enable-unsafe-swiftshader'] });
  try {
    for (const [width, height] of [[390, 844], [844, 390], [1280, 800]]) {
      const mobile = width < 1000, activate = mobile ? 'tap' : 'click';
      const page = await browser.newPage({ viewport: { width, height }, isMobile: mobile, hasTouch: mobile });
      await page.setContent('<meta name="viewport" content="width=device-width,initial-scale=1">');
      const now = Date.now();
      await page.clock.install({ time: now });
      await page.clock.pauseAt(now + 60_000);
      await page.addStyleTag({ content: css });
      await page.addScriptTag({ content: bundle.output[0].code });
      const fixture = await page.evaluateHandle((): Fixture => {
        const requests: (MilitaryRequest | MilitaryCraft)[] = [];
        const hud = { onBeforePanelOpen: null, closePanels() {}, hideItemTooltip() {}, setExternalPanel() {} };
        const panel = new MilitaryUI.MilitaryPanel(hud, msg => { requests.push(msg); return true; }, () => {});
        panel.show('career');
        const status: MilitaryStatus = { rank: 7, total: 875, combat: 200, week: '2026-12-14',
          current: { total: 30, transport: 0, combat: 30, opponents: 3, claimed: false },
          history: { total: 0, transport: 0, combat: 0 } };
        return { panel, requests, status };
      });
      const content = page.locator('.military-content');
      expect(await content.innerText()).toContain('正在读取军功记录');
      const hero = page.locator('.military-hero');
      const grade = page.getByLabel('军装档位');
      const source = page.getByLabel('选择制作方式和行囊原件');
      const confirm = page.locator('.uniform-confirm');
      await fixture.evaluate(({ panel, status }: Fixture) => {
        panel.setPlayer('adventurer', 30);
        panel.setNear(true);
        panel.setMerit(2);
        panel.setInventory({ gold: 100, slots: [{ item: 'military_steel', count: 2 }] }, {});
        panel.update({ ...status, rank: undefined, total: 0, combat: 0,
          current: { ...status.current, total: 0, combat: 0, opponents: 0 } });
      });
      expect(await hero.innerText()).toContain('未授衔');
      expect(await hero.innerText()).toContain('0 / 1');
      expect(await hero.locator('.rank-emblem').count()).toBe(0);
      await page.locator('[data-page=supply]')[activate]();
      expect(await page.locator('.military-claim').isDisabled()).toBe(true);
      expect(await content.locator('.military-item').count()).toBe(0);
      await page.locator('[data-page=armory]')[activate]();
      expect(await content.innerText()).toContain('未授衔');
      expect(await grade.inputValue()).toBe('0');
      expect(await grade.textContent()).not.toMatch(/级|undefined/);
      expect(await confirm.isDisabled()).toBe(true);
      await fixture.evaluate(({ panel, status }: Fixture) => {
        panel.setPlayer('adventurer', 1);
        panel.update({ ...status, rank: 2, total: 100, combat: 30 });
      });
      expect(await grade.inputValue()).toBe('1');
      expect(await content.locator('.uniform-ready').innerText()).toBe('需要下士 · 当前下士');
      expect(await content.locator('.uniform-totals').textContent()).toContain('全套护甲 96');
      expect(await confirm.isEnabled()).toBe(true);
      await fixture.evaluate(({ panel, status }: Fixture) => {
        panel.update({ ...status, rank: 0, total: 30, combat: 30 });
      });
      expect(await grade.inputValue()).toBe('0');
      expect(await content.locator('.uniform-ready').innerText()).toBe('需要列兵 · 当前列兵');
      expect(await content.locator('.uniform-totals').textContent()).toContain('全套护甲 72');
      expect(await confirm.isEnabled()).toBe(true);
      await page.locator('[data-page=career]')[activate]();
      expect(await hero.innerText()).toContain('列兵');
      expect(await hero.innerText()).toContain('30 / 40');
      expect(await hero.locator('.rank-emblem').count()).toBe(1);
      await page.locator('[data-page=supply]')[activate]();
      expect(await page.locator('.military-claim').isEnabled()).toBe(true);
      await page.locator('[data-page=career]')[activate]();
      await fixture.evaluate(({ panel, status }: Fixture) => panel.update({ ...status, rank: 5, total: 460 }));
      expect(await hero.innerText()).toContain('460 / 540');
      expect(await hero.innerText()).toContain('还需 80 军功');
      await fixture.evaluate(({ panel, status }: Fixture) => panel.update(status));
      expect(await content.innerText()).toContain('上尉');
      await page.locator('.military-ranks summary')[activate]();
      expect(await page.locator('.military-ranks .military-line').count()).toBe(16);
      expect(await page.locator('.military-ranks').innerText()).toContain('军装制作、升阶、改制和穿戴只看职业和军衔');
      await page.locator('[data-page=supply]')[activate]();
      const claim = page.locator('.military-claim');
      const counts = content.locator('.military-item b');
      expect(await counts.allTextContents()).toEqual(['× 2', '× 2', '× 3']);
      await claim[activate]();
      await fixture.evaluate(({ panel, status }: Fixture) => panel.update(status));
      expect(await claim.isDisabled()).toBe(true);
      expect(await fixture.evaluate(({ requests }: Fixture) => requests)).toEqual([{ t: 'claimMilitary', week: '2026-12-14' }]);
      await fixture.evaluate(({ panel, status }: Fixture) => {
        status.current.claimed = true;
        status.current.claimedRank = status.rank;
        panel.update(status, '本周军需补给已放入行囊。');
        Object.assign(status, { rank: 8, total: 885, combat: 210 });
        panel.update(status);
      });
      expect(await claim.textContent()).toBe('本周已领取');
      expect(await content.innerText()).toContain('上尉 · 领取时军衔');
      expect(await counts.allTextContents()).toEqual(['× 2', '× 2', '× 3']);
      expect(await content.evaluate((el: HTMLElement) =>
        el.scrollWidth <= el.clientWidth + 1 && el.scrollHeight <= el.clientHeight + 1)).toBe(true);
      await fixture.evaluate(({ panel, status }: Fixture) => {
        delete status.current.claimedRank;
        panel.update(status);
      });
      expect(await claim.textContent()).toBe('本周已领取');
      expect(await counts.count()).toBe(0);
      await page.locator('[data-page=board]')[activate]();
      const queries = () => fixture.evaluate(({ requests }: Fixture) => requests.filter(r => r.t === 'militaryBoard').length);
      expect(await queries()).toBe(1);
      await fixture.evaluate(({ panel, status }: Fixture) => {
        const board = { rows: [], place: null }, boards = { total: board, transport: board, combat: board };
        const old = { week: status.week, faction: 'stonewatch' as const, boards };
        panel.ranking(old);
        panel.update({ ...status, week: '2026-12-21',
          current: { total: 0, transport: 0, combat: 0, opponents: 0, claimed: false } });
        panel.ranking(old);
      });
      expect(await queries()).toBe(2);
      expect(await content.innerText()).toContain('正在读取周榜');
      await page.clock.fastForward(1500);
      expect(await queries()).toBe(3);
      await page.clock.fastForward(3000);
      expect(await queries()).toBe(3);
      expect(await content.innerText()).toContain('请点击刷新');
      await page.getByText('刷新', { exact: true })[activate]();
      expect(await content.innerText()).toContain('正在读取周榜');
      await fixture.evaluate(({ panel }: Fixture) => {
        const board = { rows: [], place: null };
        panel.ranking({ week: '2026-12-21', faction: 'stonewatch', boards: { total: board, transport: board, combat: board } });
      });
      await page.clock.fastForward(3000);
      expect(await queries()).toBe(4);
      expect(await content.innerText()).toContain('本周暂无记录');
      await page.locator('[data-page=supply]')[activate]();
      expect(await counts.allTextContents()).toEqual(['× 2', '× 2', '× 4']);
      expect(await claim.textContent()).toBe('还需 30 军功');
      expect(await page.locator('.military-message').textContent()).toBe('');
      await fixture.evaluate(({ panel }: Fixture) => {
        panel.setMerit(40);
        panel.setInventory({ gold: 900, slots: [{ item: 'military_steel', count: 12 },
          { item: 'mil_adventurer_1_chest', count: 1, enhance: 5 },
          { item: 'dragonspawn_chest', count: 1, enhance: 8 },
          { item: 'breaker_chest', count: 1, enhance: 8 }] }, {});
      });
      await page.locator('[data-page=armory]')[activate]();
      expect(await grade.inputValue()).toBe('3');
      expect(await content.locator('.uniform-parts button').count()).toBe(5);
      const piece = content.locator('.uniform-piece'), totals = content.locator('.uniform-totals');
      expect(await piece.textContent()).toContain('力量 +2');
      expect(await totals.textContent()).toContain('力量 +5 · 敏捷 +2');
      expect(await confirm.textContent()).toBe('确认制作');
      if (height < 500) expect(await confirm.evaluate((el: HTMLElement) =>
        el.getBoundingClientRect().bottom <= el.closest('.military-content')!.getBoundingClientRect().bottom)).toBe(true);
      await grade.selectOption('0');
      await source.selectOption('3');
      const cost = content.locator('.uniform-cost');
      expect(await cost.innerText()).toContain('消耗原件 · 免费改制');
      expect(await cost.locator('.level-warning').innerText()).toBe('基础护甲：原件 36 → 新件 24（降低 12）');
      expect(await content.innerText()).toContain('消耗所选原件，在原格继承强化和符文。');
      expect(await confirm.isEnabled()).toBe(true);
      expect(await confirm.evaluate((el: HTMLElement) => {
        const note = el.parentElement!.querySelector('.uniform-cost .level-warning')!.getBoundingClientRect();
        const bounds = el.closest('.military-content')!.getBoundingClientRect();
        return note.top >= bounds.top && note.bottom <= el.getBoundingClientRect().top && note.right <= bounds.right;
      }), `${width}×${height}`).toBe(true);
      await source.selectOption('');
      expect(await cost.innerText()).not.toContain('基础护甲');
      await grade.selectOption('6');
      expect(await content.innerText()).toContain('需要大元帅 · 当前少校');
      expect(await confirm.isDisabled()).toBe(true);
      expect(await content.evaluate((el: HTMLElement) => el.scrollWidth <= el.clientWidth + 1)).toBe(true);
      await grade.selectOption('3');
      await source.selectOption('1');
      expect(await confirm.textContent()).toBe('确认升阶');
      expect(await cost.textContent()).toContain('金币 900/230');
      await source.selectOption('2');
      expect(await confirm.textContent()).toBe('确认改制');
      expect(await cost.textContent()).toBe('消耗原件 · 免费改制');
      await fixture.evaluate(({ panel }: Fixture) => panel.setInventory({ gold: 900, slots: [] }, {}));
      expect(await confirm.isDisabled()).toBe(true);
      expect(await content.innerText()).toContain('原件已变化');
      await fixture.evaluate(({ panel }: Fixture) => panel.setInventory({ gold: 900, slots: [
        { item: 'dragonspawn_chest', count: 1, enhance: 8 }] }, {}));
      await source.selectOption('0');
      await confirm[activate]();
      expect(await confirm.isDisabled()).toBe(true);
      expect(await fixture.evaluate(({ requests }: Fixture) => requests.filter(r => r.t === 'militaryCraft'))).toEqual([
        { t: 'militaryCraft', item: 'mil_adventurer_4_chest', requestId: 1,
          source: { index: 0, item: 'dragonspawn_chest', enhance: 8, rune: null } },
      ]);
      await fixture.evaluate(({ panel }: Fixture) => {
        panel.close();
        panel.show('armory');
        panel.crafted({ t: 'militaryCraftResult', requestId: 2, ok: true, text: '错误回执' });
      });
      expect(await confirm.isDisabled()).toBe(true);
      const pressed = await confirm.boundingBox();
      await fixture.evaluate(({ panel }: Fixture) => {
        panel.crafted({ t: 'militaryCraftResult', requestId: 1, ok: true, text: '改制完成' });
        panel.setInventory({ gold: 900, slots: [
          { item: 'mil_adventurer_4_chest', count: 1, enhance: 8 },
          { item: 'mil_adventurer_1_chest', count: 1, enhance: 5 },
          { item: 'military_steel', count: 12 },
        ] }, {});
      });
      expect(await page.locator('.military-message').textContent()).toBe('改制完成');
      // 模拟第一次点击已经收到成功回执，第二次仍落在原坐标。资源足以再付费做一件。
      const x = pressed.x + pressed.width / 2, y = pressed.y + pressed.height / 2;
      if (mobile) await page.touchscreen.tap(x, y);
      else await page.mouse.click(x, y);
      await page.clock.fastForward(2000);
      const orders = () => fixture.evaluate(({ requests }: Fixture) => requests.filter(r => r.t === 'militaryCraft'));
      expect(await orders()).toHaveLength(1);
      expect(await source.inputValue()).toBe('choose');
      expect(await confirm.isDisabled()).toBe(true);
      await fixture.evaluate(({ panel }: Fixture) => { panel.close(); panel.show('armory'); });
      expect(await confirm.isDisabled()).toBe(true);
      await source.selectOption('1');
      expect(await confirm.textContent()).toBe('确认升阶');
      await confirm[activate]();
      await fixture.evaluate(({ panel }: Fixture) => {
        panel.crafted({ t: 'militaryCraftResult', requestId: 2, ok: false, text: '请先脱战并站定。' });
      });
      expect(await source.inputValue()).toBe('1');
      await confirm[activate]();
      await fixture.evaluate(({ panel }: Fixture) => {
        panel.crafted({ t: 'militaryCraftResult', requestId: 3, ok: true, text: '升阶完成' });
        panel.setMerit(30);
      });
      expect(await confirm.isDisabled()).toBe(true);
      expect(await source.inputValue()).toBe('choose');
      await source.selectOption('');
      expect(await confirm.textContent()).toBe('确认制作');
      await confirm[activate]();
      expect((await orders()).at(-1)).toEqual({ t: 'militaryCraft', requestId: 4, item: 'mil_adventurer_4_chest' });
      await fixture.evaluate(({ panel }: Fixture) => {
        panel.crafted({ t: 'militaryCraftResult', requestId: 4, ok: true, text: '制作完成' });
      });
      expect(await confirm.isDisabled()).toBe(true);
      await page.locator('.uniform-parts button[aria-pressed=true]')[activate]();
      expect(await confirm.isDisabled()).toBe(true);
      await page.locator('.uniform-parts button').first()[activate]();
      expect(await confirm.isEnabled()).toBe(true);
      expect(await piece.textContent()).toContain('力量 +1');
      await fixture.evaluate(({ panel }: Fixture) => panel.setPlayer('archer', 30));
      expect(await piece.textContent()).toContain('敏捷 +1');
      expect(await totals.textContent()).toContain('力量 +4 · 敏捷 +3');
      await fixture.evaluate(({ panel }: Fixture) => panel.setPlayer('mage', 30));
      expect(await piece.textContent()).toContain('智慧 +1');
      expect(await totals.textContent()).toContain('力量 +4 · 敏捷 +1 · 智慧 +2');
      await grade.selectOption('0');
      expect(await totals.textContent()).toContain('力量 +3 · 敏捷 +1 · 智慧 +2');
      for (const row of [piece, totals]) {
        expect(await row.evaluate(async (el: HTMLElement) => {
          await document.fonts.ready;
          el.scrollIntoView({ block: 'nearest' });
          const r = el.getBoundingClientRect();
          return el.scrollWidth <= el.clientWidth && r.top >= 0 && r.bottom <= innerHeight &&
            el.contains(document.elementFromPoint(r.left + r.width / 2, r.bottom - 4));
        }), `${width}×${height}`).toBe(true);
      }
      expect(await orders()).toHaveLength(4);
      await page.close();
    }
  } finally { await browser.close(); }
}, 40000);
