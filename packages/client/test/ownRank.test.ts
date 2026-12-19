import { fileURLToPath } from 'node:url';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { MILITARY_RANKS } from '@mmo/shared';
import type { EnhancePanel } from '../src/enhancePanel';
import type { Hud } from '../src/hud';
import { setupHud } from './hudFixture';

const chromiumPath = process.env.MMO_AUTH_TEST_CHROMIUM;
declare const ForgeUI: typeof import('../src/enhancePanel');

describe.skipIf(!chromiumPath)('本人军衔', () => {
  let fixture: Awaited<ReturnType<typeof setupHud>>;
  beforeAll(async () => { fixture = await setupHud(chromiumPath!); }, 30_000);
  afterAll(async () => { await fixture?.browser.close(); });

  it('低等级授衔后背包可直接穿军装，铁匠只提醒穿戴条件，拾荒者仍显示等级', async () => {
    const { build } = await import('vite');
    const output = await build({
      root: fileURLToPath(new URL('..', import.meta.url)), configFile: false, publicDir: false, logLevel: 'error',
      build: { write: false, lib: { entry: 'src/enhancePanel.ts', formats: ['iife'], name: 'ForgeUI' } },
    });
    const bundle = Array.isArray(output) ? output[0] : output;
    if (!('output' in bundle)) throw Error('未生成铁匠面板');
    for (const [width, height] of [[1280, 800], [390, 844], [844, 390]]) {
      const mobile = width < 1000, activate = mobile ? 'tap' : 'click';
      const { page, handle } = await fixture.open(width, height, mobile);
      await page.addScriptTag({ content: bundle.output[0].code });
      const state = await handle.evaluateHandle((hud: Hud) => {
        hud.enterPlayer({ name: '新兵', classId: 'adventurer', level: 1 }, 'male');
        hud.setHp(100, 100);
        hud.setRank(undefined);
        const bag = { gold: 100, slots: [{ item: 'mil_adventurer_1_chest' as const, count: 1 },
          { item: 'scavenger_chest' as const, count: 1 }, { item: 'dragon_mail' as const, count: 1 }] };
        const forge = new ForgeUI.EnhancePanel(hud.itemTooltip);
        document.body.append(forge.element);
        forge.inventory(bag, {});
        forge.show(hud.characterClass);
        hud.setInventory(bag, {});
        const sent: string[] = [];
        hud.onEquip = item => { sent.push(item); return true; };
        return { hud, forge, sent };
      });
      const rows = page.locator('.forge-recipe-level');
      expect(await rows.allTextContents()).toEqual([
        '胸部 · 穿戴需要列兵 · 当前未授衔', '胸部 · 25 级穿戴 · 需要列兵 · 当前未授衔', '胸部 · 30 级穿戴',
      ]);
      expect(await page.locator('.forge-recipe-level.level-warning').count()).toBe(3);
      expect(await rows.evaluateAll((els: HTMLElement[]) => els.every(el => el.scrollWidth <= el.clientWidth + 1))).toBe(true);
      await page.locator('.forge-recipe').first()[activate]();
      expect(await page.locator('.forge-actions .forge-submit').isEnabled()).toBe(true);
      if (await page.locator('.forge-back').isVisible()) await page.locator('.forge-back')[activate]();
      await state.evaluate(({ forge }: { forge: EnhancePanel }) => forge.progression(1, 0));
      expect(await rows.first().innerText()).toBe('胸部 · 穿戴需要列兵 · 当前列兵');
      expect(await page.locator('.forge-recipe-level.level-warning').count()).toBe(2);
      await state.evaluate(({ hud, forge }: { hud: Hud; forge: EnhancePanel }) => {
        forge.hide();
        hud.toggleBag();
      });
      if (width < height) await page.locator('.armory-tab[data-tab="pack"]').tap();
      const cell = page.locator('.armory-pack .pack-cell[data-index="0"]');
      expect(await cell.locator('.level-lock').count()).toBe(0);
      await cell[activate]();
      expect(await page.getByRole('button', { name: '军衔不足' }).isDisabled()).toBe(true);
      await handle.evaluate((hud: Hud) => hud.setRank(0));
      const detail = page.locator('.item-detail-name');
      expect(await detail.textContent()).toContain('需要列兵 · 当前列兵');
      expect(await detail.textContent()).not.toMatch(/undefined|级/);
      await page.getByRole('button', { name: '确认装备' })[activate]();
      expect(await state.evaluate(({ sent }: { sent: string[] }) => sent)).toEqual(['mil_adventurer_1_chest']);
      await page.close();
    }
  }, 30_000);

  it('头像与背包同步显示未授衔和全部军衔，重登清除旧徽章', async () => {
    const { page, handle } = await fixture.open(390, 844, true);
    const result = await handle.evaluate(async (hud: Hud, count: number) => {
      const root = document.querySelector<HTMLElement>('#hud')!;
      const player = root.querySelector('.unit-player .own-rank')!;
      const bag = root.querySelector('.armory-identity .own-rank')!;
      const read = () => {
        if (player.innerHTML !== bag.innerHTML || player.querySelectorAll('svg').length !== 1) {
          throw Error('两处军衔不一致或徽章数量错误');
        }
        return player.textContent;
      };
      hud.setRank(undefined);
      hud.enterPlayer({ name: '新兵', classId: 'archer', level: 30 }, 'female');
      hud.setOwnHonor('战团先锋 · 功勋 330');
      hud.toggleBag();
      const first = read();
      const empty = player.querySelector('svg')!.innerHTML;
      const ranks = [], icons = new Set([empty]);
      for (let rank = 0; rank < count; rank++) {
        hud.setRank(rank);
        hud.setRank(rank);
        ranks.push(read());
        icons.add(player.querySelector('svg')!.innerHTML);
      }
      const honor = root.querySelector('.armory-honor')!.textContent;
      hud.closeBag();
      hud.setRank(0);
      hud.toggleBag();
      const reopened = read();
      hud.closeBag();
      hud.hide();
      const cleared = [player.innerHTML, bag.innerHTML];
      hud.enterPlayer({ name: '新角色', classId: 'adventurer', level: 30 }, 'male');
      hud.show();
      hud.setRank(undefined);
      const next = read(), restored = bag.querySelector('svg')!.innerHTML === empty;
      hud.setRank(15);
      hud.setInventory({ gold: 99887, slots: [] }, { head: 'mil_adventurer_7_head', chest: 'mil_adventurer_7_chest' });
      hud.showTarget('同伴', 80, 123, { kind: 'player', id: 2, portrait: 'male', faction: 'stonewatch', hostile: false, duelling: true });
      hud.setTargetHonor('大元帅 · 战团先锋');
      hud.duel.receive({ phase: 'active', duelId: 1, opponentId: 2, opponentName: '同伴', until: 300000 });
      await new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve)));
      const rect = (s: string) => root.querySelector(s)!.getBoundingClientRect();
      const duelClear = rect('.duel-status').top >= rect('.unit-target').bottom;
      hud.toggleBag();
      // 只填布局测试所需的文字，避免加载捏脸和装备模型。
      root.querySelector('.armory-name')!.textContent = '边境的星辰守护者一二三四五六七八';
      root.querySelector('.armory-home')!.textContent = '战士 · 石溪守望 · 石溪村';
      return { first, ranks, icons: icons.size, honor, reopened, cleared, next, restored, duelClear,
        target: !!root.querySelector('.unit-target .own-rank') };
    }, MILITARY_RANKS.length);
    expect(result).toEqual({
      first: '未授衔', ranks: MILITARY_RANKS.map(r => r.name), icons: MILITARY_RANKS.length + 1,
      honor: '战团先锋 · 功勋 330', reopened: '列兵', cleared: ['', ''], next: '未授衔', restored: true,
      duelClear: true, target: false,
    });
    for (const [width, height] of [[390, 844], [844, 390]]) {
      await page.setViewportSize({ width, height });
      expect(await page.evaluate(() => {
        const rect = (s: string) => document.querySelector(s)!.getBoundingClientRect();
        const rank = rect('.armory-identity .own-rank');
        return rank.width > 0 && rank.left >= rect('.armory-name').right && rank.right <= rect('.armory-identity').right
          && rank.bottom <= rect('.armory-affiliation').top && rect('.duel-status').bottom <= rank.top
          && rect('.gear-sets').bottom <= rect('.armory-character').bottom;
      }), width + '×' + height).toBe(true);
    }
    await page.close();
  }, 20_000);

  it.each([
    { phase: 'pending', gold: 6000 },
    { phase: 'active', gold: 1_000_000 },
  ] as const)('单挑 $phase 时点击军衔按钮上沿和中心都只打开军衔面板', async ({ phase, gold }) => {
    const { page, handle } = await fixture.open(768, 600, false);
    const actions = await handle.evaluateHandle((hud: Hud, state: { phase: 'pending' | 'active'; gold: number }) => {
      const calls: string[] = [];
      hud.onMilitary = () => calls.push('military');
      hud.onDuel = msg => { calls.push(msg.t); return true; };
      hud.setInventory({ gold: state.gold, slots: [] }, {});
      const duel = { duelId: 1, opponentId: 2, opponentName: '边境的星辰守护者一二三四五六七八' };
      hud.duel.receive(state.phase === 'pending'
        ? { ...duel, phase: 'pending', incoming: false, until: 15_000 }
        : { ...duel, phase: 'active', until: 180_000 });
      hud.duel.frame(0);
      hud.toggleBag();
      return calls;
    }, { phase, gold });
    for (const width of [768, 800]) {
      await page.setViewportSize({ width, height: 600 });
      const button = await page.locator('.military-open').boundingBox();
      const x = button.x + button.width / 2;
      // 直接点屏幕坐标，避免定位器等待遮挡消失后才点击。
      await page.mouse.click(x, button.y + 4);
      await page.mouse.click(x, button.y + button.height / 2);
      expect(await actions.evaluate((calls: string[]) => calls.splice(0))).toEqual(['military', 'military']);
      const status = await page.locator('.duel-status').boundingBox();
      expect(status.y + status.height).toBeLessThanOrEqual(button.y);
    }
    await page.close();
  }, 20_000);

  it('手机横屏打开背包后出现多行单挑提示，军衔和物品操作仍可点，提示关闭后还原', async () => {
    const { page, handle } = await fixture.open(844, 390, true);
    const events = await handle.evaluateHandle((hud: Hud) => {
      const calls: string[] = [];
      hud.onMilitary = () => calls.push('military');
      hud.onDuel = msg => { calls.push(msg.t); return true; };
      hud.onUsePotion = item => calls.push(String(item));
      hud.setHp(50, 100);
      hud.setInventory({ gold: 6000, slots: [{ item: 'potion', count: 3 }] }, {});
      hud.toggleBag();
      return calls;
    });
    const bag = page.locator('#bag-panel');
    const initial = await bag.boundingBox();
    await handle.evaluate((hud: Hud) => {
      hud.duel.receive({ phase: 'active', duelId: 1, opponentId: 2, opponentName: '边境的星辰守护者一二三四五六七八', until: 180_000 });
      hud.duel.frame(0);
      hud.duel.error('连接已断开，单挑操作未发送。');
    });
    const status = await page.locator('.duel-status').boundingBox();
    expect((await bag.boundingBox()).y).toBeGreaterThanOrEqual(status.y + status.height);
    await page.locator('.military-open').tap();
    await page.locator('.pack-cell').first().tap();
    const use = await page.locator('.armory-actions .primary').boundingBox();
    expect(use.y + use.height).toBeLessThanOrEqual(390);
    await page.touchscreen.tap(use.x + use.width / 2, use.y + use.height / 2);
    expect(await events.jsonValue()).toEqual(['military', 'potion']);
    await handle.evaluate((hud: Hud) => hud.duel.reset());
    expect((await bag.boundingBox()).y).toBe(initial.y);
    await page.close();
  }, 20_000);
});
