import type { QuestRect } from './questLayout';

const GAP = 8;
const MIN_BODY_HEIGHT = 56; // 一个完整的 44px 操作按钮，加上下各 6px 留白。
interface ViewSize { width: number; height: number }
interface VisualView { height: number; offsetTop: number; scale?: number }

/** 兼容两种软键盘模式；转屏或缩放本身不应被误判为键盘。 */
export function partyKeyboardVisible(before: ViewSize | null, current: ViewSize, visual?: VisualView): boolean {
  if (!before) return false;
  const resized = Math.abs(before.width - current.width) < 1 && before.height - current.height > 80;
  const inset = visual && Math.abs((visual.scale ?? 1) - 1) < .01
    ? current.height - visual.height : 0;
  return resized || inset > 80;
}

/** 上方头像决定起点，下方聊天和动作栏只限制高度，不能把队伍挤到它们下面。 */
export function partyPlacement(
  bounds: QuestRect, anchor: QuestRect, width: number, maxHeight: number,
  above: readonly QuestRect[], below: readonly QuestRect[], statusHeight = 0, minHeight = 48,
): QuestRect {
  width = Math.max(0, Math.min(width, bounds.right - bounds.left));
  const left = Math.max(bounds.left, Math.min(anchor.left, bounds.right - width));
  const right = left + width;
  const overlaps = (r: QuestRect): boolean => r.right > left && r.left < right && r.bottom > r.top;
  minHeight = Math.min(minHeight, Math.max(0, bounds.bottom - bounds.top));
  const reserve = statusHeight ? statusHeight + GAP : 0;
  const floor = Math.max(bounds.top + minHeight, bounds.bottom - reserve);
  const preferred = Math.max(bounds.top, anchor.bottom + GAP, ...above.filter(overlaps).map(r => r.bottom + GAP));
  const top = Math.min(preferred, floor - minHeight);
  const bottom = Math.min(floor, top + maxHeight, ...below.filter(r => overlaps(r) && r.bottom > top).map(r => r.top - GAP - reserve));
  // 极小视口也保留完整入口；聊天会先按这份预留空间缩短，内容在面板内滚动。
  return { left, right, top, bottom: Math.max(top + minHeight, bottom) };
}

/** 聊天记录优先显示最近 20 条，空间不足时只限制可见高度。 */
export function partyChatLimit(chatBottom: number, controlsHeight: number, partyBottom: number, statusHeight: number, scale: number): number {
  return Math.max(0, (chatBottom - controlsHeight - partyBottom - GAP - (statusHeight ? statusHeight + GAP : 0)) / scale);
}

/** 页面级 HUD 布局，与头像/聊天的实际高度同步，不按是否手机猜坐标。 */
export class PartyLayout {
  private frame = 0;
  private focusViewport: ViewSize | null = null;
  private readonly player: HTMLElement;
  private readonly status: HTMLElement;
  private readonly header: HTMLElement;
  private readonly tabs: HTMLElement;
  private readonly chat: HTMLElement;
  private readonly chatLog: HTMLElement;
  private readonly bottom: HTMLElement;
  private readonly above: HTMLElement[];
  private readonly below: HTMLElement[];

  constructor(private readonly hud: HTMLElement, private readonly panel: HTMLElement) {
    this.player = hud.querySelector<HTMLElement>('.unit-player')!;
    this.status = hud.querySelector<HTMLElement>('.set-status')!;
    this.header = panel.querySelector<HTMLElement>('.party-header')!;
    this.tabs = panel.querySelector<HTMLElement>('.party-tabs')!;
    this.chat = hud.querySelector<HTMLElement>('.chat-panel')!;
    this.chatLog = this.chat.querySelector<HTMLElement>('.chat-log')!;
    this.bottom = hud.querySelector<HTMLElement>('.hud-bottom')!;
    this.above = [...hud.querySelectorAll<HTMLElement>('.unit-target, .boss-status, .duel-status')];
    this.below = [...hud.querySelectorAll<HTMLElement>('.hud-dock, .hud-firearm, .hud-status, .touch-stick')];
    const observed = [panel, this.player, this.status, this.chat, ...this.above, ...this.below];
    const sizes = new ResizeObserver(this.schedule);
    for (const el of [hud, ...observed]) sizes.observe(el);
    const attrs = new MutationObserver(this.schedule);
    for (const el of [hud, this.player.parentElement!, this.bottom]) {
      attrs.observe(el, { attributes: true, attributeFilter: ['hidden', 'class', 'style'] });
    }
    for (const el of observed) attrs.observe(el, { attributes: true, attributeFilter: ['hidden', 'class'] });
    window.addEventListener('resize', this.schedule);
    window.visualViewport?.addEventListener('resize', this.schedule);
    window.visualViewport?.addEventListener('scroll', this.schedule);
    panel.addEventListener('focusin', event => {
      if (event.target instanceof HTMLInputElement && event.target.type !== 'checkbox') {
        this.focusViewport ??= { width: innerWidth, height: innerHeight };
      }
      this.schedule();
    });
    panel.addEventListener('focusout', this.schedule);
    this.schedule();
  }

  private readonly schedule = (): void => {
    if (!this.frame) this.frame = requestAnimationFrame(this.update);
  };

  private readonly update = (): void => {
    this.frame = 0;
    const visible = !this.hud.hidden && !this.panel.hidden && getComputedStyle(this.panel).visibility !== 'hidden';
    const expanded = visible && this.panel.classList.contains('expanded');
    this.hud.classList.toggle('party-expanded', expanded);
    if (!expanded || !this.panel.contains(document.activeElement)) this.focusViewport = null;
    const viewport = window.visualViewport;
    const keyboard = partyKeyboardVisible(this.focusViewport, { width: innerWidth, height: innerHeight }, viewport ?? undefined);
    this.hud.classList.toggle('party-keyboard', keyboard);
    if (!visible) { this.chat.style.removeProperty('--party-chat-limit'); return; }
    const player = this.player.getBoundingClientRect();
    const css = getComputedStyle(this.panel);
    // 套装状态保持原宽度，折叠队伍时仍需为两者中较宽的那个避让。
    const status = this.status.hidden || keyboard ? null : this.status.getBoundingClientRect();
    const width = Math.max(this.panel.getBoundingClientRect().width, status?.width ?? 0);
    const bounds: QuestRect = {
      left: (viewport?.offsetLeft ?? 0) + GAP, right: (viewport?.offsetLeft ?? 0) + (viewport?.width ?? innerWidth) - GAP,
      top: (viewport?.offsetTop ?? 0) + GAP, bottom: (viewport?.offsetTop ?? 0) + (viewport?.height ?? innerHeight) - GAP,
    };
    const statusHeight = status?.height ?? 0;
    const above = rects(this.above), below = rects(this.below);
    const anchor = keyboard ? { ...bounds, left: player.left, bottom: bounds.top - GAP } : player;
    const flowHeader = getComputedStyle(this.header).position === 'absolute' ? 0 : this.header.getBoundingClientRect().height;
    const minHeight = expanded ? flowHeader + this.tabs.getBoundingClientRect().height + 3 + MIN_BODY_HEIGHT
      : this.header.getBoundingClientRect().height + 2;
    const maxHeight = parseFloat(css.getPropertyValue('--party-max-height'));
    const reserved = partyPlacement(bounds, anchor, width, minHeight, above, below, statusHeight, minHeight);
    if (keyboard) this.chat.style.removeProperty('--party-chat-limit');
    else {
      const chat = this.chat.getBoundingClientRect();
      const controls = chat.height - this.chatLog.getBoundingClientRect().height;
      // 手机横屏的聊天入口和换弹并排，记录从入口向上伸展，底栏按实际像素布局。
      const beside = getComputedStyle(this.chat).position === 'absolute';
      const chatBottom = beside ? chat.bottom : Math.min(this.bottom.getBoundingClientRect().bottom, bounds.bottom,
        ...below.filter(r => r.left < chat.right && r.right > chat.left).map(r => r.top - GAP));
      const scale = beside ? 1 : parseFloat(css.getPropertyValue('--hud-scale')) || 1;
      const limit = `${partyChatLimit(chatBottom, controls, reserved.bottom, statusHeight, scale)}px`;
      if (this.chat.style.getPropertyValue('--party-chat-limit') !== limit) this.chat.style.setProperty('--party-chat-limit', limit);
    }
    const layout = partyPlacement(bounds, anchor, width, maxHeight, above, [...below, ...rects([this.chat])], statusHeight, minHeight);
    set(this.panel, 'left', `${layout.left}px`);
    set(this.panel, 'top', `${layout.top}px`);
    set(this.panel, 'maxHeight', `${layout.bottom - layout.top}px`);
    set(this.status, 'left', `${layout.left}px`);
    set(this.status, 'top', `${this.panel.getBoundingClientRect().bottom + GAP}px`);
    set(this.status, 'bottom', 'auto');
    if (keyboard && document.activeElement instanceof HTMLElement) {
      const active = document.activeElement, rect = active.getBoundingClientRect();
      const body = active.closest<HTMLElement>('.party-body');
      if (body) {
        const clip = body.getBoundingClientRect();
        if (rect.bottom > clip.bottom - GAP) body.scrollTop += rect.bottom - clip.bottom + GAP;
        else if (rect.top < clip.top + GAP) body.scrollTop -= clip.top + GAP - rect.top;
      }
    }
  };
}

function rects(elements: readonly HTMLElement[]): QuestRect[] {
  return elements.filter(el => el.getBoundingClientRect().height > 0 && getComputedStyle(el).visibility !== 'hidden')
    .map(el => el.getBoundingClientRect());
}
function set(el: HTMLElement, property: 'left' | 'top' | 'bottom' | 'maxHeight', value: string): void {
  if (el.style[property] !== value) el.style[property] = value;
}
