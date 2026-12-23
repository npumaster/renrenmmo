import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { putInBag, readBag, type Bag, type VillageMessage } from '@mmo/shared';
import type { Hud } from '../src/hud';
import { setupHud } from './hudFixture';

declare const HudUI: typeof import('./hudBrowser');
const chromiumPath = process.env.MMO_AUTH_TEST_CHROMIUM;
const deposit = '.village-store[data-side="deposit"]';
const withdraw = '.village-store[data-side="withdraw"]';
const potion = deposit + ' button.pack-cell[data-index="0"]';

describe.skipIf(!chromiumPath)('仓库和铁匠的鼠标与触屏操作', () => {
  let fixture: Awaited<ReturnType<typeof setupHud>>;
  beforeAll(async () => { fixture = await setupHud(chromiumPath!); }, 30_000);
  afterAll(async () => { await fixture?.browser.close(); });

  async function open(width: number, height: number, mobile: boolean) {
    const { page, handle } = await fixture.open(width, height, mobile);
    page.setDefaultTimeout(3500);
    const bag = readBag({ gold: 100 });
    putInBag(bag, 'potion', 12);
    putInBag(bag, 'iron_ore', 15);
    putInBag(bag, 'blade_1', 1, [{ kind: 'critRate', tier: 1 }], 2, 'gem_green_1');
    const ui = await handle.evaluateHandle((hud: Hud, bag: Bag) => {
      hud.enterPlayer({ name: '铁匠学徒', classId: 'adventurer', level: 30 }, 'male');
      const messages: VillageMessage[] = [];
      const bank = new HudUI.VillagePanel(hud, msg => messages.push(msg));
      bank.inventory(bag);
      bank.open('bank');
      bank.warehouse({ gold: 0, slots: [{ item: 'potion', count: 5 }] });
      const forge = new HudUI.EnhancePanel(hud.itemTooltip);
      document.getElementById('hud')!.append(forge.element);
      const enhanced: number[] = [];
      forge.onEnhance = index => enhanced.push(index);
      forge.onUnequip = () => {
        const after = structuredClone(bag);
        after.slots[3] = { item: 'blade_1', count: 1, enhance: 2, gem: 'gem_red_1' };
        forge.inventory(after, {});
      };
      return { messages, enhanced, showForge() {
        bank.close();
        hud.itemTooltip.setEquipment({ mainHand: 'blade_1' }, {}, { mainHand: 2 }, 'gem_red_1');
        forge.inventory(bag, { mainHand: 'blade_1' }, { mainHand: 2 }, 'gem_red_1');
        forge.show('adventurer');
      } };
    }, bag);
    return {
      page,
      requests: () => ui.evaluate(({ messages }: { messages: VillageMessage[] }) => messages.filter(m => m.t === 'warehouse')),
      enhanced: () => ui.evaluate((ui: { enhanced: number[] }) => ui.enhanced),
      showForge: () => ui.evaluate((ui: { showForge(): void }) => ui.showForge()),
    };
  }

  it.each([[480, 320], [568, 320], [600, 320], [844, 390], [390, 844], [320, 568]])('%i×%i 触屏连点只选中，数量和强化操作可达', async (w, h) => {
    const { page, requests, showForge } = await open(w, h, true);
    try {
      const cell = await page.locator(potion).boundingBox();
      const tap = () => page.touchscreen.tap(cell.x + cell.width / 2, cell.y + cell.height / 2);
      await tap();
      await tap();
      expect(await requests()).toEqual([]);
      expect(await page.locator(potion).getAttribute('aria-pressed')).toBe('true');
      const grid = await page.locator(deposit + ' .village-grid').boundingBox();
      const next = await page.locator(deposit + ' button.pack-cell[data-index="1"]').boundingBox();
      expect(cell.x + cell.width).toBeLessThanOrEqual(next.x);
      expect(cell.y + cell.height).toBeLessThanOrEqual(grid.y + grid.height);
      expect(await page.locator(withdraw).isVisible()).toBe(w > h && w >= 540);
      await page.locator('.village-amount input').fill('4');
      await page.locator('.village-transfer').tap();
      expect(await requests()).toEqual([expect.objectContaining({ item: 'potion', direction: 'deposit', index: 0, count: 4 })]);

      await showForge();
      await page.locator('.forge-recipe[data-kind="equipped"]').tap();
      const detail = await page.locator('.forge-detail').boundingBox();
      expect(detail.height).toBeGreaterThanOrEqual(80);
      const button = page.locator('.forge-actions .forge-submit');
      expect(await button.textContent()).toContain('卸下');
      await button.tap({ trial: true });
    } finally { await page.close(); }
  }, 15_000);

  it('横屏选中仓库物品后转为竖屏，保留原栏、数量和取回方向', async () => {
    const { page, requests } = await open(844, 390, true);
    try {
      await page.locator(withdraw + ' button.pack-cell').tap();
      await page.locator('.village-amount input').fill('3');
      await page.setViewportSize({ width: 390, height: 844 });
      await page.locator('.village-side-tabs').waitFor();
      expect(await page.locator(withdraw + ' button.pack-cell[aria-pressed="true"]').isVisible()).toBe(true);
      await page.locator('.village-transfer').tap();
      expect(await requests()).toEqual([expect.objectContaining({ direction: 'withdraw', item: 'potion', index: 0, count: 3 })]);
    } finally { await page.close(); }
  }, 10_000);

  it('在卸下保护期按住，按钮恢复后松开不能强化，重新点击才提交到正确格子', async () => {
    const { page, showForge, enhanced } = await open(1280, 800, false);
    try {
      const now = Date.now();
      await page.clock.install({ time: now });
      await page.clock.pauseAt(now + 60_000);
      await showForge();
      await page.locator('.forge-recipe[data-kind="equipped"]').click();
      const button = page.locator('.forge-actions .forge-submit');
      await button.click();
      expect(await button.isDisabled()).toBe(true);
      const box = await button.boundingBox();
      await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
      await page.mouse.down();
      await page.clock.fastForward(500);
      expect(await button.isEnabled()).toBe(true);
      await page.mouse.up();
      expect(await enhanced()).toEqual([]);
      await button.click();
      expect(await enhanced()).toEqual([3]);
    } finally { await page.close(); }
  }, 10_000);

  it.each(['双击', '拖动'])('鼠标%s仅提交一次整组存入，保留原格', async gesture => {
    const { page, requests } = await open(1280, 800, false);
    try {
      const source = page.locator(potion);
      if (gesture === '双击') await source.dblclick();
      else await source.dragTo(page.locator(withdraw + ' .village-grid'));
      expect(await requests()).toEqual([expect.objectContaining({ direction: 'deposit', item: 'potion', index: 0, count: 12 })]);
    } finally { await page.close(); }
  }, 10_000);

  it('铁匠预览保留词条和装备对比，筛掉当前选择后不能继续强化', async () => {
    const { page, showForge } = await open(1280, 800, false);
    try {
      await showForge();
      await page.locator('.forge-recipe[data-kind="bag"]').click();
      expect(await page.locator('.forge-comparison').textContent()).toContain('暴击率 +2%');
      expect(await page.locator('.forge-comparison').textContent()).toContain('绿宝石');
      await page.locator('.forge-item-art').first().hover();
      const tooltip = page.locator('.item-tooltip:visible');
      await tooltip.waitFor();
      expect(await tooltip.textContent()).toContain('暴击率+2%');
      expect(await tooltip.textContent()).toContain('5% → 7%');
      await page.locator('.forge-search').fill('不存在');
      expect(await page.locator('.forge-recipe').count()).toBe(0);
      expect(await page.locator('.forge-actions .forge-submit').isDisabled()).toBe(true);
      await page.locator('.forge-pages button').nth(2).click();
      expect(await page.locator('.smith-weapon').last().textContent()).toContain('暴击率 +2%');
    } finally { await page.close(); }
  }, 10_000);
});
