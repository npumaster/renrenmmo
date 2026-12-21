export interface QuestRect {
  left: number;
  top: number;
  right: number;
  bottom: number;
}

const GAP = 8;
const MIN_HEIGHT = 48;

/** 留下完整按钮的操作空间；右侧不足时，从可见 HUD 的边缘寻找空位。 */
export function questPlacement(
  bounds: QuestRect,
  width: number,
  maxHeight: number,
  preferred: { left: number; top: number },
  occupied: readonly QuestRect[],
  minHeight = MIN_HEIGHT,
): QuestRect | null {
  if (width <= 0 || maxHeight <= 0 || bounds.right - bounds.left < width) return null;
  const obstacles = occupied.filter(r => r.right > r.left && r.bottom > r.top).map(r => ({
    left: r.left - GAP, right: r.right + GAP, top: r.top - GAP, bottom: r.bottom + GAP,
  }));
  const clampX = (left: number): number => Math.max(bounds.left, Math.min(bounds.right - width, left));
  const at = (left: number, top: number): QuestRect | null => {
    if (top < bounds.top || top >= bounds.bottom) return null;
    const right = left + width;
    let bottom = Math.min(bounds.bottom, top + maxHeight);
    for (const r of obstacles) {
      if (right <= r.left || left >= r.right || top >= r.bottom) continue;
      if (top >= r.top) return null;
      bottom = Math.min(bottom, r.top);
    }
    return bottom > top ? { left, right, top, bottom } : null;
  };
  const preferredLeft = clampX(preferred.left);
  const primary = at(preferredLeft, preferred.top);
  const height = (r: QuestRect): number => r.bottom - r.top;
  if (primary && height(primary) >= minHeight) return primary;

  const xs = new Set([bounds.left, bounds.right - width, preferredLeft]);
  const ys = new Set([bounds.top, preferred.top]);
  for (const r of obstacles) {
    xs.add(clampX(r.left - width));
    xs.add(clampX(r.right));
    ys.add(r.bottom);
  }
  const distance = (r: QuestRect): number => Math.abs(r.left - preferredLeft) + Math.abs(r.top - preferred.top);
  let best: QuestRect | null = null;
  let fallback = primary;
  for (const left of xs) for (const top of ys) {
    const candidate = at(left, top);
    if (!candidate) continue;
    if (!fallback || height(candidate) > height(fallback)) fallback = candidate;
    if (height(candidate) < minHeight) continue;
    if (!best || distance(candidate) < distance(best) ||
        distance(candidate) === distance(best) && height(candidate) > height(best)) best = candidate;
  }
  return best ?? fallback;
}

/** 与 HUD 同属页面生命周期，只在布局或可视视口变化后集中测量一次。 */
export class QuestTrackerLayout {
  private frame = 0;
  private promptResize = 0;
  private readonly obstacles: HTMLElement[];
  private readonly minimap: HTMLElement;
  private readonly units: HTMLElement;
  private readonly bottom: HTMLElement;
  private readonly chatLog: HTMLElement;

  constructor(private readonly hud: HTMLElement, private readonly tracker: HTMLElement, private readonly prompt: HTMLElement) {
    this.obstacles = [...hud.querySelectorAll<HTMLElement>(
      '.unit-frame, .minimap, .minimap-period, .boss-status, .duel-status, .hud-dock, .hud-firearm, .chat-panel, .hud-status, .party-panel, .set-status, .touch-stick, .touch-actions, .touch-page, .action-utilities',
    )];
    this.minimap = hud.querySelector<HTMLElement>('.minimap')!;
    this.units = hud.querySelector<HTMLElement>('.hud-units')!;
    this.bottom = hud.querySelector<HTMLElement>('.hud-bottom')!;
    this.chatLog = hud.querySelector<HTMLElement>('.chat-log')!;
    const sizes = new ResizeObserver(entries => {
      // 按钮换行、提示变长和进度条出现都会改变上沿，在这次绘制前就让出空间。
      if (entries.some(entry => entry.target === prompt)) {
        cancelAnimationFrame(this.frame);
        this.update();
      } else this.schedule();
    });
    // 日志宽度取决于视口和 HUD，不能观察并在同一轮回调里改写日志自身的高度。
    for (const element of [hud, prompt, ...this.obstacles]) sizes.observe(element);
    const attributes = new MutationObserver(this.schedule);
    for (const element of [hud, this.bottom]) {
      attributes.observe(element, { attributes: true, attributeFilter: ['class', 'hidden', 'style'] });
    }
    for (const element of [tracker, prompt, ...this.obstacles]) {
      attributes.observe(element, { attributes: true, attributeFilter: ['class', 'hidden'] });
    }
    for (const element of hud.querySelectorAll('.party-panel, .set-status')) {
      attributes.observe(element, { attributes: true, attributeFilter: ['class', 'hidden', 'style'] });
    }
    document.fonts?.addEventListener('loadingdone', this.schedule);
    window.addEventListener('resize', this.schedule);
    window.visualViewport?.addEventListener('resize', this.schedule);
    window.visualViewport?.addEventListener('scroll', this.schedule);
    this.schedule();
  }

  private readonly schedule = (): void => {
    if (!this.frame) this.frame = requestAnimationFrame(this.update);
  };

  private placePrompt(bounds: QuestRect, map: QuestRect, preferredTop: number, occupied: QuestRect[], chat?: QuestRect): void {
    const panel = this.prompt;
    let shift = '', chatLimit = '', heightLimit = '';
    // 以固定下沿还原未平移、未限高时的位置，避免下一帧因面板变矮又撤销避让。
    const height = panel.scrollHeight + panel.offsetHeight - panel.clientHeight;
    const top = panel.offsetTop + panel.offsetHeight - height;
    const narrowPortrait = matchMedia('(pointer: coarse) and (orientation: portrait) and (max-width: 359px)').matches;
    if (!panel.hidden && height && (narrowPortrait ||
        (top < preferredTop && matchMedia('(pointer: coarse) and (orientation: landscape)').matches))) {
      const { width } = panel.getBoundingClientRect();
      const preferred = { left: narrowPortrait ? panel.offsetLeft : map.left - GAP - width, top };
      // 聊天入口和编辑栏始终保留，只有可滚动的记录能临时让出空间。
      const controls = chat && {
        left: chat.left, right: chat.right, bottom: chat.bottom,
        top: chat.top + this.chatLog.getBoundingClientRect().height,
      };
      const obstacles = controls ? occupied.map(r => r === chat ? controls : r) : occupied;
      const slot = questPlacement(bounds, width, height, preferred, obstacles, height);
      if (slot) {
        shift = `${slot.left - panel.offsetLeft}px ${slot.top - panel.offsetTop}px`;
        const room = Math.floor(slot.bottom - slot.top);
        if (room < height) heightLimit = `${room}px`;
        if (controls && slot.left < controls.right && slot.right > controls.left && slot.bottom <= controls.top)
          chatLimit = `${Math.max(0, controls.top - GAP - slot.bottom)}px`;
      }
    }
    // 只有没有完整空位时才滚动。下一帧再改被观察元素的高度，避免 ResizeObserver 循环。
    cancelAnimationFrame(this.promptResize);
    if (panel.style.maxHeight !== heightLimit) this.promptResize = requestAnimationFrame(() => {
      panel.style.maxHeight = heightLimit;
      panel.scrollTop = heightLimit ? panel.scrollHeight : 0;
    });
    if (panel.style.translate !== shift) panel.style.translate = shift;
    if (this.chatLog.style.getPropertyValue('--prompt-chat-limit') !== chatLimit)
      this.chatLog.style.setProperty('--prompt-chat-limit', chatLimit);
  }

  private readonly update = (): void => {
    this.frame = 0;
    if (this.hud.hidden || this.hud.classList.contains('panel-open')) return;
    const css = getComputedStyle(this.tracker);
    const width = this.tracker.getBoundingClientRect().width;
    const map = this.minimap.getBoundingClientRect();
    const units = this.units.getBoundingClientRect();
    const bottom = this.bottom.getBoundingClientRect();
    const viewport = window.visualViewport;
    const bounds: QuestRect = {
      left: Math.max(units.left, (viewport?.offsetLeft ?? 0) + GAP),
      right: Math.min(map.right, (viewport?.offsetLeft ?? 0) + (viewport?.width ?? innerWidth) - GAP),
      top: Math.max(map.top, (viewport?.offsetTop ?? 0) + GAP),
      bottom: Math.min(bottom.bottom, (viewport?.offsetTop ?? 0) + (viewport?.height ?? innerHeight) - GAP),
    };
    const occupied: QuestRect[] = [];
    let chat: QuestRect | undefined;
    let preferredTop = map.bottom + 13;
    for (const element of this.obstacles) {
      const rect = element.getBoundingClientRect();
      // 键盘会隐藏整个动作栏；仅检查换弹控件自身的 hidden 无法识别这种情况。
      if (rect.width <= 0 || rect.height <= 0 || getComputedStyle(element).visibility === 'hidden') continue;
      occupied.push(rect);
      if (element.classList.contains('chat-panel')) chat = rect;
      if (element.classList.contains('minimap-period')) preferredTop = Math.max(preferredTop, rect.bottom + GAP);
    }
    this.placePrompt(bounds, map, preferredTop, occupied, chat);
    if (this.tracker.hidden) return;
    const prompt = this.prompt.getBoundingClientRect();
    const layout = questPlacement(bounds, width, parseFloat(css.getPropertyValue('--quest-max-height')),
      { left: bounds.right - width, top: preferredTop }, occupied);
    // 临时操作条只压缩日志，不把日志挪到角色身上。至少留完整一行，否则等操作结束再恢复。
    if (layout && prompt.height > 0 && prompt.left < layout.right + GAP && prompt.right > layout.left - GAP &&
        prompt.bottom > layout.top - GAP) {
      layout.bottom = Math.min(layout.bottom, prompt.top - GAP);
    }
    const hidden = prompt.height > 0 && (!layout || layout.bottom - layout.top < MIN_HEIGHT);
    this.tracker.style.visibility = hidden ? 'hidden' : '';
    if (hidden || !layout) return;
    const set = (property: 'left' | 'right' | 'top' | 'maxHeight', value: string): void => {
      if (this.tracker.style[property] !== value) this.tracker.style[property] = value;
    };
    set('left', `${layout.left}px`);
    set('right', 'auto');
    set('top', `${layout.top}px`);
    set('maxHeight', `${layout.bottom - layout.top}px`);
  };
}
