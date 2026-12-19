import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { Hud } from '../src/hud';
import { setupHud } from './hudFixture';

const chromiumPath = process.env.MMO_AUTH_TEST_CHROMIUM;

describe.skipIf(!chromiumPath)('游戏内右键菜单', () => {
  let fixture: Awaited<ReturnType<typeof setupHud>>;
  beforeAll(async () => { fixture = await setupHud(chromiumPath!); }, 30_000);
  afterAll(async () => { await fixture?.browser.close(); });

  it('日志、快捷操作、动态菜单和独立弹窗拦截浏览器菜单，游戏右键操作仍然生效', async () => {
    const { page, handle } = await fixture.open(1440, 900, false);
    try {
      await handle.evaluate((hud: Hud) => {
        hud.enterPlayer({ name: '林间游侠', classId: 'archer', level: 30 }, 'male');
        hud.setHp(98, 100);
        hud.setMana(100, 100);
        hud.chat.start('林间游侠', () => true);
        hud.setInventory({ gold: 10, slots: [{ item: 'potion', count: 2 }, null] }, { mainHand: 'pistol_1' });
      hud.setFirearm({ rounds: 2, reloadUntil: null }, 0);
        hud.showTarget('同伴', 80, 100, { kind: 'player', id: 3, portrait: 'male', faction: 'stonewatch', hostile: false });
        hud.quest.hidden = false;
        hud.quest.innerHTML = '<button class="quest-toggle"><strong>冒险日志</strong></button>' +
          '<div class="quest-content"><div class="quest-story">林边警报</div><button class="quest-story-action">与导师交谈</button></div>';
      });
      // 有些快捷菜单会停止冒泡，在捕获阶段保存事件，等处理结束再读取消状态。
      const log = await page.evaluateHandle(() => {
        const events: MouseEvent[] = [];
        window.addEventListener('contextmenu', event => events.push(event), true);
        return events;
      });
      const rightClick = async (selector: string) => {
        await page.locator(selector).first().click({ button: 'right', timeout: 3000 });
        expect(await log.evaluate((events: MouseEvent[]) => events.splice(0).map(e => e.defaultPrevented)), selector).toEqual([true]);
      };
      for (const selector of ['.quest-toggle strong', '.quest-story', '.quest-story-action', '.minimap', '.chat-open', '.hud-bag', '.party-toggle'])
        await rightClick(selector);
      await rightClick('.target-avatar-action');
      expect(await page.locator('#target-player-menu').isVisible()).toBe(true);
      await page.keyboard.press('Escape');
      for (const selector of ['.action-slots .action-slot', '.mouse-slot']) {
        await rightClick(selector);
        expect(await page.locator('dialog.action-editor[open]').count()).toBe(1);
        await page.keyboard.press('Escape');
      }
      await handle.evaluate((hud: Hud) => hud.toggleBag());
      await rightClick('#bag-panel .pack-cell.empty');
      await rightClick('#bag-panel .pack-cell[data-index="0"]');
      await rightClick('.bag-context-action');
      await page.keyboard.press('Escape');
      await handle.evaluate((hud: Hud) => { hud.closeBag(); hud.openShop(); });
      await rightClick('#shop-title');
      await handle.evaluate((hud: Hud) => {
        hud.closeShop();
        document.querySelector<HTMLDialogElement>('#game-menu')!.showModal();
      });
      await rightClick('#menu-title');
    } finally { await page.close(); }
  }, 20_000);

  it('只给编辑区保留浏览器菜单，退出和重进世界时切换拦截范围', async () => {
    const { page, handle } = await fixture.open(1366, 768, false);
    try {
      const result = await handle.evaluate((hud: Hud) => {
        const blocked = (selector: string) => !document.querySelector(selector)!.dispatchEvent(
          new MouseEvent('contextmenu', { button: 2, bubbles: true, cancelable: true }));
        const inputs = ['#chat-text', '#chat-recipient', '.party-panel input[type=text]', '#discard-count', '#game-menu input[type=password]'];
        const controls = ['.party-panel input[type=checkbox]', '#camera-zoom', '#game-menu input[type=radio]', '.duel-dialog'];
        const wrong = [...inputs.filter(blocked), ...controls.filter(selector => !blocked(selector))];
        hud.hide();
        const outside = blocked('body');
        hud.show();
        return { wrong, outside, back: blocked('body') };
      });
      expect(result).toEqual({ wrong: [], outside: false, back: true });
    } finally { await page.close(); }
  });
});
