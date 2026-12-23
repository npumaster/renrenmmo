import { afterEach, expect, it, vi } from 'vitest';
import { CardPicker } from '../src/cardPicker';

afterEach(() => vi.unstubAllGlobals());

function setup() {
  class Stub extends EventTarget {
    children: Stub[] = [];
    className = '';
    textContent = '';
    disabled = false;
    tabIndex = -1;
    type = '';
    focused = false;
    scrollIntoView = vi.fn();
    readonly dataset: Record<string, string> = {};
    readonly attributes = new Map<string, string>();
    onclick: (() => void) | null = null;
    onkeydown: ((event: KeyboardEvent) => void) | null = null;
    constructor(readonly tagName: string) { super(); }
    setAttribute(name: string, value: string): void { this.attributes.set(name, value); }
    getAttribute(name: string): string | null { return this.attributes.get(name) ?? null; }
    append(...nodes: Stub[]): void { this.children.push(...nodes); }
    replaceChildren(...nodes: Stub[]): void { this.children = nodes; }
    focus(): void { this.focused = true; }
  }
  vi.stubGlobal('document', { createElement: (tag: string) => new Stub(tag) });
  const control = new CardPicker('职业', 'profession-cards');
  control.setOptions([
    { value: 'adventurer', label: '战士', note: '近战爆发 · 锁甲', glyph: '⚔' },
    { value: 'knight', label: '骑士', note: '团队守护 · 板甲', glyph: '♜' },
    { value: 'mage', label: '法师', note: '元素爆发 · 布甲', glyph: '✦' },
  ]);
  control.value = 'adventurer';
  control.onChange = vi.fn();
  const fieldset = control.element as unknown as Stub;
  const cards = () => fieldset.children[1]!.children as Stub[];
  const card = (value: string) => cards().find(node => node.dataset.value === value)!;
  const key = (value: string, name: string) => {
    const event = Object.assign(new Event('keydown', { bubbles: true, cancelable: true }), { key: name });
    card(value).onkeydown!.call(card(value), event as KeyboardEvent);
    return event;
  };
  return { control, fieldset, cards, card, key, Stub };
}

it('卡片按钮显示图标与说明，并用单选状态同步选中项', () => {
  const { control, fieldset, card } = setup();
  expect(fieldset.className).toBe('choice-cards profession-cards');
  expect(fieldset.children[0]!.tagName).toBe('legend');
  const grid = fieldset.children[1]!;
  expect(grid.className).toBe('choice-cards-grid');
  expect(grid.getAttribute('role')).toBe('radiogroup');
  expect(grid.getAttribute('aria-label')).toBe('职业');
  expect(card('adventurer').getAttribute('role')).toBe('radio');
  expect(card('adventurer').getAttribute('aria-checked')).toBe('true');
  expect(card('knight').getAttribute('aria-checked')).toBe('false');
  expect(card('knight').tabIndex).toBe(-1);
  expect(card('adventurer').tabIndex).toBe(0);
  const [glyph, content] = card('adventurer').children;
  expect(glyph!.textContent).toBe('⚔');
  expect(glyph!.getAttribute('aria-hidden')).toBe('true');
  expect(content!.children.map((child: { textContent: string }) => child.textContent)).toEqual(['战士', '近战爆发 · 锁甲']);

  card('knight').onclick!();
  expect(control.value).toBe('knight');
  expect(control.onChange).toHaveBeenCalledTimes(1);
  expect(card('knight').getAttribute('aria-checked')).toBe('true');
  expect(card('adventurer').getAttribute('aria-checked')).toBe('false');
  card('knight').onclick!();
  expect(control.onChange).toHaveBeenCalledTimes(1);
  control.value = 'mage';
  expect(control.onChange).toHaveBeenCalledTimes(1);

  control.setOptions([{ value: 'regular', label: '常规', figure: true }]);
  const bodyCard = card('regular');
  expect(bodyCard.getAttribute('aria-checked')).toBe('true');
  expect(bodyCard.children[0]!.children[0]!.className).toBe('body-figure');
});

it('方向键切换并聚焦相邻卡片，禁用时不能更改选择', () => {
  const { control, card, key } = setup();
  const right = key('adventurer', 'ArrowRight');
  expect(right.defaultPrevented).toBe(true);
  expect(control.value).toBe('knight');
  expect(card('knight').focused).toBe(true);
  expect(card('knight').scrollIntoView).toHaveBeenCalledWith({ block: 'nearest', inline: 'nearest' });
  expect(control.onChange).toHaveBeenLastCalledWith('knight');
  key('knight', 'ArrowLeft');
  expect(control.value).toBe('adventurer');
  key('adventurer', 'ArrowLeft');
  expect(control.value).toBe('mage');
  key('mage', 'Home');
  expect(control.value).toBe('adventurer');
  key('adventurer', 'End');
  expect(control.value).toBe('mage');
  expect(key('mage', 'ArrowDown').defaultPrevented).toBe(true);
  expect(control.value).toBe('adventurer');

  control.disabled = true;
  const blocked = key('adventurer', 'ArrowRight');
  expect(blocked.defaultPrevented).toBe(false);
  card('knight').onclick!();
  expect(control.value).toBe('adventurer');
  expect(control.onChange).toHaveBeenCalledTimes(6);
});
