import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';
import { expect, it, vi } from 'vitest';
import { attributeStats, EMPTY_ALLOCATION, STATE_IDLE, type AddAttributes, type AttributeState } from '@mmo/shared';
import type { AttributePanel } from '../src/attributePanel';
import { EntityView } from '../src/entities';
import { Game } from '../src/game';
import type { Hud } from '../src/hud';
import { setupHud } from './hudFixture';

const chromiumPath = process.env.MMO_AUTH_TEST_CHROMIUM;
declare const AttributesUI: typeof import('../src/attributePanel');
interface Fixture { panel: AttributePanel; sent: AddAttributes[] }

it('加力量仅刷新本人和目标生命上限，经验更新不抹掉加成，跨级只提示新获得点数', () => {
  const game: Game = Object.create(Game.prototype);
  const hud = { characterLevel: 10, setHp: vi.fn(), setTargetHp: vi.fn(), setAttributes: vi.fn(),
    setBanner: vi.fn(), setProgression: vi.fn() };
  const view = { setMaxHp: vi.fn(), setLevel: vi.fn() };
  const selfView = { setMaxHp: vi.fn(), setLevel: vi.fn() };
  const remote = { view, kind: 'player', hp: 42, maxHp: 99 };
  const play = vi.fn();
  Object.assign(game, {
    selfId: 1, selfClass: 'mage', selfHp: 55, selfMaxHp: 99, selfView, selectedId: 2, hud, sound: { play },
    remotes: new Map([[2, remote]]), targetHonor: vi.fn(), relics: {}, interactions: { progression: vi.fn() },
    military: { setPlayer: vi.fn() },
  });
  const allocation = { ...EMPTY_ALLOCATION, strength: 3, revision: 1 };
  const state: AttributeState = { t: 'attributeState', classId: 'mage', level: 10,
    allocation, ...attributeStats('mage', 10, allocation) };
  game.handleMessage(state);
  expect(hud.setAttributes).toHaveBeenCalledWith(state);
  expect(selfView.setMaxHp).toHaveBeenCalledWith(105, 55);
  game.handleMessage({ t: 'progression', xp: 11700, level: 10 });
  expect(hud.setHp).toHaveBeenLastCalledWith(55, 105);
  game.handleMessage({ t: 'maxHpChanged', id: 2, maxHp: 115 });
  expect(remote.maxHp).toBe(115);
  expect(hud.setTargetHp).toHaveBeenCalledWith(42, 115);
  expect(view.setMaxHp).toHaveBeenCalledWith(115, 42);
  expect(view.setLevel).not.toHaveBeenCalled();
  expect(play).not.toHaveBeenCalled();
  expect(hud.setBanner).not.toHaveBeenCalled();
  game.handleMessage({ t: 'level', id: 1, level: 13, maxHp: 109 });
  expect(selfView.setMaxHp).toHaveBeenLastCalledWith(109, 55);
  expect(play).toHaveBeenCalledExactlyOnceWith('levelUp');
  expect(hud.setBanner).toHaveBeenCalledWith(expect.stringContaining('获得 3 点自由属性点'));
});

it('换装同步头像和头顶血条，卸装截断不打断导航或采集，额外掉血仍会打断', () => {
  const game: Game = Object.create(Game.prototype);
  const hpFill = { style: { transform: '' } };
  const selfView = Object.assign(Object.create(EntityView.prototype), { maxHp: 152, hpFill });
  const setHp = vi.fn(), interrupt = vi.fn(), cancelApproach = vi.fn();
  Object.assign(game, {
    selfId: 1, selfDead: false, selfHp: 152, selfMaxHp: 152, selfView,
    hud: { setHp }, local: { onServerState() {} }, net: { serverNow: () => 10 },
    quest: { interrupt }, interactions: { cancelApproach },
  });
  const cap = (maxHp: number) => game.handleMessage({ t: 'maxHpChanged', id: 1, maxHp });
  const snap = (hp: number) => game.handleMessage({ t: 'snap', time: 10, entities: [[1, 0, 0, STATE_IDLE, hp]] });
  cap(160);
  expect(hpFill.style.transform).toBe('scaleX(0.95)');
  expect(setHp).toHaveBeenLastCalledWith(152, 160);
  snap(160);
  cap(152);
  expect(setHp).toHaveBeenLastCalledWith(152, 152);
  snap(152);
  expect(hpFill.style.transform).toBe('scaleX(1)');
  expect(interrupt).not.toHaveBeenCalled();
  expect(cancelApproach).not.toHaveBeenCalled();
  cap(150);
  snap(147);
  expect(hpFill.style.transform).toBe('scaleX(0.98)');
  expect(interrupt).toHaveBeenCalledTimes(1);
  expect(cancelApproach).toHaveBeenCalledTimes(1);
});

it.skipIf(!chromiumPath)('打开背包直接看到力量、敏捷和智慧，换角色不沿用旧值', async () => {
  const fixture = await setupHud(chromiumPath!);
  try {
    const allocation = { ...EMPTY_ALLOCATION, strength: 3, dexterity: 5, revision: 1 };
    const state: AttributeState = { t: 'attributeState', classId: 'mage', level: 30, allocation,
      ...attributeStats('mage', 30, allocation) };
    for (const [width, height] of [[1366, 768], [390, 844], [844, 390], [640, 320]]) {
      const { page, handle } = await fixture.open(width, height, width < 1000);
      await handle.evaluate((hud: Hud, msg: AttributeState) => {
        hud.enterPlayer({ name: '星辉', level: msg.level, classId: msg.classId }, 'female');
        hud.setMana(186.75, msg.maxMana);
        hud.setAttributes(msg);
        hud.toggleBag();
      }, state);
      const summary = page.locator('.armory-summary');
      expect(await summary.textContent()).toBe('力量10敏捷12智慧15');
      expect(await summary.evaluate(async (row: HTMLElement) => {
        await document.fonts.ready;
        const rect = row.getBoundingClientRect();
        return rect.height > 0 && rect.top >= 0 && rect.bottom <= innerHeight && row.scrollWidth <= row.clientWidth &&
          [...row.children].every(el => {
            const r = el.getBoundingClientRect();
            return row.contains(document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2));
          });
      }), `${width}×${height}`).toBe(true);
      await handle.evaluate((hud: Hud) => hud.setMana(0, 187));
      expect(await summary.textContent()).toBe('力量10敏捷12智慧15');
      expect(await page.locator('.mage-mana-text').textContent()).toBe('法力 0 / 187');
      if (width === 640) {
        const scroll = await handle.evaluate((hud: Hud) => {
          const column = document.querySelector<HTMLElement>('.armory-character')!;
          column.scrollTop = column.scrollHeight;
          const before = column.scrollTop;
          hud.closeBag();
          hud.toggleBag();
          return { before, after: column.scrollTop };
        });
        expect(scroll.before).toBeGreaterThan(0);
        expect(scroll.after).toBe(0);
      }
      await handle.evaluate((hud: Hud) => {
        hud.closeBag();
        hud.resetBagRequests();
        hud.hide();
        hud.show();
        hud.enterPlayer({ name: '新兵', level: 1, classId: 'adventurer' }, 'male');
        hud.toggleBag();
      });
      expect(await summary.textContent()).toBe('力量—敏捷—智慧—');
      await handle.evaluate((hud: Hud, msg: AttributeState) => hud.setAttributes(msg), {
        t: 'attributeState', classId: 'adventurer', level: 1, allocation: EMPTY_ALLOCATION,
        ...attributeStats('adventurer', 1, EMPTY_ALLOCATION),
      });
      expect(await summary.textContent()).toBe('力量15敏捷7智慧7');
      await page.close();
    }
  } finally { await fixture.browser.close(); }
}, 30_000);

it.skipIf(!chromiumPath)('永久加点只撤销草稿，防连点且只响应对应回执，横竖屏触摸均可用', async () => {
  const { build } = await import('vite');
  const output = await build({
    root: fileURLToPath(new URL('..', import.meta.url)), configFile: false, publicDir: false, logLevel: 'error',
    build: { write: false, lib: { entry: 'src/attributePanel.ts', formats: ['iife'], name: 'AttributesUI' } },
  });
  const bundle = Array.isArray(output) ? output[0] : output;
  if (!('output' in bundle)) throw Error('未生成属性组件');
  const css = readFileSync(new URL('../src/style.css', import.meta.url), 'utf8');
  const { chromium } = createRequire(new URL('../../../tools/models/package.json', import.meta.url))('playwright-core');
  const browser = await chromium.launch({ executablePath: chromiumPath,
    args: ['--no-sandbox', '--use-angle=swiftshader', '--enable-unsafe-swiftshader'] });
  try {
    for (const [width, height] of [[390, 844], [844, 390], [640, 320], [1280, 800]]) {
      const mobile = width < 1000, activate = mobile ? 'tap' : 'click';
      const page = await browser.newPage({ viewport: { width, height }, isMobile: mobile, hasTouch: mobile });
      await page.setContent('<meta name="viewport" content="width=device-width,initial-scale=1"><main class="armory" data-tab="attributes"></main>');
      const now = Date.now();
      await page.clock.install({ time: now });
      await page.clock.pauseAt(now + 60_000);
      await page.addStyleTag({ content: css });
      await page.addScriptTag({ content: bundle.output[0].code });
      const fixture = await page.evaluateHandle((): Fixture => {
        const sent: AddAttributes[] = [];
        const panel = new AttributesUI.AttributePanel();
        panel.onSubmit = msg => { sent.push(msg); return true; };
        document.querySelector('main')!.append(panel.element);
        return { panel, sent };
      });
      const state = (dexterity: number, revision: number, requestId?: number, strength = 0): AttributeState => {
        const allocation = { ...EMPTY_ALLOCATION, strength, dexterity, revision };
        return { t: 'attributeState', level: 30, classId: 'archer', allocation, requestId,
          ...attributeStats('archer', 30, allocation) };
      };
      const update = (msg: AttributeState) => fixture.evaluate((f: Fixture, m: AttributeState) => f.panel.update(m), msg);
      const sent = () => fixture.evaluate((f: Fixture) => f.sent);
      const plus = page.getByRole('button', { name: '增加敏捷', exact: true });
      const less = page.getByRole('button', { name: '撤销本次增加的敏捷' });
      const review = page.locator('.attribute-review');
      const accept = page.locator('.attribute-accept');
      const dialog = page.locator('.attribute-confirm');
      await update(state(11, 1));
      expect(await less.isDisabled()).toBe(true);
      expect(await page.getByRole('button', { name: '增加智慧', exact: true }).isDisabled()).toBe(true);
      await plus[activate]();
      expect(await plus.isDisabled()).toBe(true);
      expect(await page.locator('.attribute-free').textContent()).toBe('可用 17 点');
      await less[activate]();
      expect(await less.isDisabled()).toBe(true);
      expect(await review.isDisabled()).toBe(true);
      await plus[activate]();
      await review[activate]();
      expect(await page.evaluate(() => document.activeElement?.textContent)).toBe('返回修改');
      expect(await dialog.textContent()).toContain('无法撤销');
      await page.clock.fastForward(300);
      await page.keyboard.press('Escape');
      await review[activate]();
      await page.clock.fastForward(499);
      expect(await accept.isDisabled()).toBe(true);
      const box = await accept.boundingBox();
      const from = await review.boundingBox();
      expect(box.x + box.width).toBeLessThan(from.x);
      expect(box.y + box.height).toBeLessThanOrEqual(height);
      await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
      await page.mouse.down();
      await page.clock.fastForward(1);
      await page.mouse.up();
      expect(await sent()).toEqual([]);
      expect(await accept.isEnabled()).toBe(true);
      await page.keyboard.press('ArrowLeft');
      expect(await page.evaluate(() => document.activeElement?.textContent)).toBe('永久分配');
      await page.keyboard.press('ArrowRight');
      expect(await page.evaluate(() => document.activeElement?.textContent)).toBe('返回修改');
      await accept[activate]();
      expect(await sent()).toEqual([{ t: 'addAttributes', requestId: 1, revision: 1,
        increase: { strength: 0, dexterity: 1, intelligence: 0 } }]);
      await fixture.evaluate((f: Fixture) => { f.panel.clearDraft(); f.panel.error(9, '过时的回执'); });
      await update(state(11, 1));
      expect(await plus.isDisabled()).toBe(true);
      await update(state(12, 2, 1));
      expect(await less.isDisabled()).toBe(true);
      expect(await plus.isDisabled()).toBe(true);
      const strength = page.getByRole('button', { name: '增加力量', exact: true });
      await strength[activate]();
      await review[activate]();
      await fixture.evaluate((f: Fixture) => f.panel.setAlive(false));
      expect(await dialog.isVisible()).toBe(false);
      expect(await review.isDisabled()).toBe(true);
      await fixture.evaluate((f: Fixture) => f.panel.setAlive(true));
      await review[activate]();
      await update(state(12, 3, undefined, 1));
      expect(await dialog.isVisible()).toBe(false);
      expect(await review.isDisabled()).toBe(true);
      await strength[activate]();
      await review[activate]();
      await page.clock.fastForward(500);
      await accept[activate]();
      await fixture.evaluate((f: Fixture) => f.panel.error(2, '请先脱战。'));
      expect(await page.locator('.attribute-notice').textContent()).toBe('请先脱战。');
      expect(await review.isDisabled()).toBe(false);
      await review[activate]();
      await fixture.evaluate((f: Fixture) => f.panel.disconnect());
      await page.clock.fastForward(600);
      expect(await dialog.isVisible()).toBe(false);
      expect(await sent()).toHaveLength(2);
      expect(await strength.isDisabled()).toBe(true);
      // 同一永久版本也可能收到迟到的换装结果，旧预览与它的 500 毫秒计时都要失效。
      const before = state(11, 4);
      const equipped: AttributeState = { ...before, weaponGem: 'gem_green_1',
        ...attributeStats('archer', 30, before.allocation, { strength: 0, dexterity: 1, intelligence: 0 }) };
      await update(before);
      await plus[activate]();
      await review[activate]();
      expect(await dialog.textContent()).toContain('156 → 162');
      await page.clock.fastForward(300);
      await update(equipped);
      expect(await dialog.isVisible()).toBe(false);
      expect(await page.locator('.attribute-notice').textContent()).toContain('重新核对');
      expect(await page.locator('[data-attribute="dexterity"] .attribute-detail').textContent())
        .toContain('永久 +11→+12 · 装备 +1→+0');
      expect(await less.isEnabled()).toBe(true);
      await review[activate]();
      await page.clock.fastForward(250);
      expect(await accept.isDisabled()).toBe(true);
      expect(await dialog.textContent()).not.toContain('156 → 162');
      expect(await dialog.textContent()).toContain('替代装备加成，当前命中值不变');
      await update({ ...equipped });
      expect(await dialog.isVisible()).toBe(true);
      // 主手宝石不变，仅更换胸甲也需要重新确认。
      await update({ ...equipped, ...attributeStats('archer', 30, before.allocation,
        { strength: 2, dexterity: 1, intelligence: 0 }) });
      expect(await dialog.isVisible()).toBe(false);
      await update(equipped);
      await review[activate]();
      await page.clock.fastForward(510);
      expect(await sent()).toHaveLength(2);
      await accept[activate]();
      expect((await sent()).at(-1)).toMatchObject({ t: 'addAttributes', revision: 4,
        expectedGem: 'gem_green_1', expectedEquipment: equipped.equipment, increase: { dexterity: 1 } });
      await page.close();
    }
  } finally { await browser.close(); }
}, 30_000);
