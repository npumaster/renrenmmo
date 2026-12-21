import { afterEach, describe, expect, it, vi } from 'vitest';
import { attributeStats, EMPTY_ALLOCATION, equipmentAttributes, readBag, type AttributeState } from '@mmo/shared';
import { BagPanel } from '../src/bag';
import { Hud } from '../src/hud';
import { equipmentPreview } from '../src/itemTooltip';
import { setupHud } from './hudFixture';

afterEach(() => vi.unstubAllGlobals());

describe('穿戴请求确认', () => {
  it('等待回执时保留详情高度，恢复操作后交回布局计算', () => {
    const panel = setup().hud['bag'];
    const detail = panel['detail'];
    Object.defineProperty(detail, 'offsetHeight', { value: 165 });
    panel['pendingEquip'] = 1;
    panel['render']();
    expect(detail.style.minHeight).toBe('165px');
    panel.finishEquip(1);
    panel['render']();
    expect(detail.style.minHeight).toBe('');
  });

  function equipPanel() {
    const bag: BagPanel = Object.create(BagPanel.prototype);
    const send = vi.fn(() => true);
    const slots = readBag({}, [{ item: 'mage_staff_1', count: 1, enhance: 10 }]);
    Object.assign(bag, {
      classId: 'mage', level: 1, alive: true, nextEquipId: 1, onEquip: send, bag: slots, element: { hidden: true },
      tooltip: { setEquipment: vi.fn(), setAllocation: vi.fn(), hide: vi.fn() }, notice: { textContent: '' },
      discardDialog: { pending: false, inventory: vi.fn(), close: vi.fn(), reset: vi.fn() },
      strength: {}, dexterity: {}, intelligence: {},
      attributes: { clearDraft: vi.fn(), disconnect: vi.fn() }, preview: { hide: vi.fn() },
    });
    const equip = () => bag['requestEquip']('mage_staff_1', 0);
    return { bag, slots, send, equip };
  }

  it('重复点击、关面板、无关背包刷新与过期回执都不会再次穿戴', () => {
    const { bag, slots, send, equip } = equipPanel();
    equip();
    equip();
    bag.hide();
    bag.setInventory({ ...slots, gold: 100 }, { mainHand: 'mage_staff_1' });
    bag.finishEquip(2, 'busy');
    equip();
    expect(send.mock.calls).toEqual([['mage_staff_1', 0, 1]]);
    bag.finishEquip(1);
    expect(bag['busy']).toBe(false);
    equip();
    bag.finishEquip(1);
    expect(bag['busy']).toBe(true);
    expect(send).toHaveBeenLastCalledWith('mage_staff_1', 0, 2);
  });

  it('发送失败、服务器拒绝和断线均解除等待，断线后不重放', () => {
    const { bag, send, equip } = equipPanel();
    send.mockReturnValueOnce(false);
    equip();
    expect(bag['busy']).toBe(false);
    expect(bag['notice'].textContent).toContain('未发送');
    equip();
    bag.finishEquip(2, 'busy');
    expect(bag['busy']).toBe(false);
    expect(bag['notice'].textContent).toContain('正在保存');
    equip();
    bag.resetBagRequests();
    expect(bag['busy']).toBe(false);
    expect(send).toHaveBeenCalledTimes(3);
  });
});

it('混穿进度列出计入的高阶件数，每个效果只标在实际生效的档位', () => {
  const panel = setup().hud['bag'];
  const setSummary = document.createElement('div');
  Object.assign(panel, { level: 30, stats: document.createElement('div'), setSummary });
  panel['renderStats'](equipmentPreview({
    head: 'mil_mage_1_head', chest: 'mil_mage_7_chest', hands: 'mil_mage_5_hands',
    legs: 'mil_mage_4_legs', feet: 'mil_mage_2_feet',
  }, {}, {}));
  const rows = Array.from(setSummary.children, row => Array.from(row.children, part => part.textContent));
  expect(rows).toEqual([
    ['列兵秘法 5/5（含高阶 4 件）', '已生效 5 件'],
    ['士官星辉 4/5（含高阶 3 件）', '已生效 4 件'],
    ['校官裂界 3/5（含高阶 2 件）'],
    ['将军星辰 2/5（含高阶 1 件）', '已生效 2 件'],
    ['大元帅·天启 1/5'],
  ]);
  panel['renderStats'](equipmentPreview({ head: 'mil_mage_1_head' }, {}, {}, { item: 'mil_mage_7_chest' }));
  expect(setSummary.children[0].children[1].textContent).toBe('试穿预览 2 件');
});

function setup() {
  // 仅替代 DOM 容器；HUD 法力更新、背包可用性与详情按钮均执行实际代码。
  class Element {
    children: Element[] = [];
    className = '';
    textContent = '';
    disabled = false;
    dataset: Record<string, string> = {};
    style: Record<string, string> = {};
    setAttribute() {}
    append(...children: Element[]) { this.children.push(...children); }
    replaceChildren(...children: Element[]) { this.children = children; }
  }
  vi.stubGlobal('document', { createElement: () => new Element(), createElementNS: () => new Element() });
  const bag: BagPanel = Object.create(BagPanel.prototype);
  const detail = new Element(), closeMenu = vi.fn();
  Object.assign(bag, {
    classId: 'mage', alive: true, canHeal: false, canUseOther: false, canRestoreMana: false,
    canHealReason: '生命已满', bag: readBag({ mana_potion: 3 }), gear: {},
    choice: { item: 'mana_potion', index: 0 }, element: { hidden: false }, detail,
    discardDialog: { pending: false, close: vi.fn() }, closeContextMenu: closeMenu,
    attributes: { setAlive: vi.fn(), update: vi.fn() }, tooltip: { setAllocation: vi.fn() },
    strength: new Element(), dexterity: new Element(), intelligence: new Element(),
    render: () => bag['renderDetail'](equipmentPreview({}, {}, {})),
  });
  const hud: Hud = Object.create(Hud.prototype);
  Object.assign(hud, {
    classId: 'mage', mana: 0, maxMana: 100, currentHp: 100, maxHp: 100,
    potionReadyAt: 0, level: 15, currentItems: { mana_potion: 3 }, skillCooldowns: {},
    manaBar: new Element(), manaText: new Element(), manaFill: new Element(), attributeButton: new Element(),
    player: { element: { classList: { toggle() {} } } }, bag,
    actionBar: { update: vi.fn() }, touch: { update: vi.fn() },
  });
  const button = () => detail.children.find(node => node.className === 'armory-actions')!.children[0];
  const update = (mana: number, cooling = false) => {
    Reflect.set(hud, 'potionReadyAt', cooling ? performance.now() + 5000 : 0);
    hud.setMana(mana, 100);
  };
  return { update, button, closeMenu, hud };
}

it('游侠背包显示三项总值，宝石加成遵守敏捷上限', () => {
  const { hud } = setup();
  const bag = hud['bag'];
  const allocation = { ...EMPTY_ALLOCATION, strength: 2, dexterity: 11 };
  const sync = (dexterity: number) => hud.setAttributes({
    t: 'attributeState', classId: 'archer', level: 15, allocation,
    ...attributeStats('archer', 15, allocation, { strength: 0, dexterity, intelligence: 0 }),
  });
  sync(2);
  expect(bag['strength'].textContent).toBe('9');
  expect(bag['dexterity'].textContent).toBe('27');
  sync(0);
  expect(bag['dexterity'].textContent).toBe('26');
  expect(bag['intelligence'].textContent).toBe('7');
});

const chromiumPath = process.env.MMO_AUTH_TEST_CHROMIUM;
it.skipIf(!chromiumPath)('桌面悬浮与横竖屏触摸试穿都显示实际属性变化，人物摘要只随确认更新', async () => {
  const fixture = await setupHud(chromiumPath!);
  const state = (dexterity: number): AttributeState => {
    const allocation = { ...EMPTY_ALLOCATION, dexterity };
    const bonus = equipmentAttributes('archer', allocation, { mainHand: 'bow_1' }, 'gem_red_3');
    return { t: 'attributeState', classId: 'archer', level: 30, allocation, weaponGem: 'gem_red_3',
      ...attributeStats('archer', 30, allocation, bonus) };
  };
  try {
    for (const [width, height] of [[1366, 768], [390, 844], [844, 390]]) {
      const mobile = width < 1000;
      const { page, handle } = await fixture.open(width, height, mobile);
      await handle.evaluate((hud: Hud, msg: AttributeState) => {
        hud.enterPlayer({ name: '游侠', level: msg.level, classId: msg.classId }, 'female');
        hud.setInventory({ gold: 0, slots: [{ item: 'bow_1', count: 1, gem: 'gem_green_3' }] },
          { mainHand: 'bow_1' }, undefined, {}, {}, {}, 'gem_red_3');
        hud.setAttributes(msg);
        hud.toggleBag();
      }, state(10));
      if (width < height) await page.locator('.armory-tab[data-tab="pack"]').tap();
      const cell = page.locator('.armory-pack .pack-cell[data-index="0"]');
      if (!mobile) {
        await cell.hover();
        const popup = page.locator('#item-tooltip');
        await popup.waitFor({ state: 'visible' });
        expect(await popup.textContent()).toContain('敏捷26 → 27+1');
      }
      await cell[mobile ? 'tap' : 'click']();
      const detail = page.locator('.item-detail-name');
      const summary = page.locator('.armory-summary');
      expect(await detail.textContent()).toContain('敏捷 +1');
      expect(await detail.textContent()).toContain('装备后变化 · 力量 10 → 7 · 敏捷 26 → 27');
      expect(await summary.textContent()).toBe('力量10敏捷26智慧7');
      expect(await page.locator('#item-tooltip').isVisible()).toBe(false);
      expect(await detail.evaluate(async (el: HTMLElement) => {
        await document.fonts.ready;
        el.scrollIntoView({ block: 'nearest' });
        const rect = el.getBoundingClientRect();
        return rect.top >= 0 && rect.bottom <= innerHeight && el.scrollWidth <= el.clientWidth &&
          el.contains(document.elementFromPoint(rect.left + rect.width / 2, rect.bottom - 5));
      }), `${width}×${height}`).toBe(true);
      await handle.evaluate((hud: Hud, msg: AttributeState) => hud.setAttributes(msg), state(11));
      expect(await detail.textContent()).not.toContain('敏捷 26 → 27');
      expect(await summary.textContent()).toBe('力量10敏捷27智慧7');
      await handle.evaluate((hud: Hud) => hud.setInventory({ gold: 0, slots: [] }, { mainHand: 'bow_1' },
        undefined, {}, {}, {}, 'gem_green_3'));
      expect(await summary.textContent()).toBe('力量10敏捷27智慧7');
      await page.close();
    }
  } finally { await fixture.browser.close(); }
}, 30_000);

it('智慧包含已确认的加点和蓝宝石加成，不随法力消耗变化', () => {
  const { hud } = setup();
  const allocation = { ...EMPTY_ALLOCATION, intelligence: 4 };
  const sync = (intelligence: number) => hud.setAttributes({
    t: 'attributeState', classId: 'mage', level: 15, allocation,
    ...attributeStats('mage', 15, allocation, { strength: 0, dexterity: 0, intelligence }),
  });
  sync(3);
  hud.setMana(0, 156);
  expect(hud['bag']['intelligence'].textContent).toBe('22');
  sync(0);
  expect(hud['bag']['intelligence'].textContent).toBe('19');
});

describe('已打开的法力药水详情', () => {
  it('法力仅在展示时保留最多两位小数', () => {
    const { hud, update } = setup();
    for (const [mana, label] of [[94.5, '94.5'], [94.749999999, '94.75'], [100, '100']] as const) {
      update(mana);
      expect(hud['manaText'].textContent).toBe(`法力 ${label} / 100`);
      expect(hud['mana']).toBe(mana);
    }
  });

  it('仅法力改变也刷新按钮，满法力与缺法力可来回切换且清理旧菜单', () => {
    const s = setup();
    s.update(100);
    expect(s.button()).toMatchObject({ textContent: '法力已满', disabled: true });
    s.closeMenu.mockClear();
    s.update(50);
    expect(s.button()).toMatchObject({ textContent: '使用', disabled: false });
    expect(s.closeMenu).toHaveBeenCalledOnce();
    s.update(100);
    expect(s.button()).toMatchObject({ textContent: '法力已满', disabled: true });
    const button = s.button();
    s.update(100);
    expect(s.button()).toBe(button);
  });
  it('冷却与法力同时改变时按同一份最新状态渲染', () => {
    const s = setup();
    s.update(50, true);
    expect(s.button().disabled).toBe(true);
    s.update(100, false);
    expect(s.button()).toMatchObject({ textContent: '法力已满', disabled: true });
    s.update(50, true);
    expect(s.button()).toMatchObject({ textContent: '使用', disabled: true });
    s.update(50, false);
    expect(s.button()).toMatchObject({ textContent: '使用', disabled: false });
  });
});
