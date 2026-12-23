import { SKIN_TONE_IDS, SKIN_TONES } from '@mmo/shared';
import type { SkinTone } from '@mmo/shared';

/** 两个造型入口共用色板，键盘选择与触摸点击提交同一预设编号。 */
export class SkinPicker {
  readonly element = document.createElement('fieldset');
  onChange?: (skinTone: SkinTone) => void;
  private readonly label = document.createElement('legend');
  private readonly buttons = new Map<SkinTone, HTMLButtonElement>();
  private value: SkinTone = 'skin-1';

  constructor() {
    this.element.className = 'skin-picker';
    const grid = document.createElement('div');
    grid.className = 'skin-options';
    grid.setAttribute('role', 'radiogroup');
    grid.setAttribute('aria-label', '肤色');
    for (const [index, id] of SKIN_TONE_IDS.entries()) {
      const button = document.createElement('button');
      button.type = 'button';
      button.dataset.skinTone = id;
      button.setAttribute('role', 'radio');
      button.setAttribute('aria-label', SKIN_TONES[id].name);
      button.title = SKIN_TONES[id].name;
      button.style.setProperty('--skin-tint', '#' + SKIN_TONES[id].tint.toString(16).padStart(6, '0'));
      const swatch = document.createElement('span');
      swatch.className = 'skin-swatch';
      swatch.setAttribute('aria-hidden', 'true');
      button.append(swatch);
      button.onclick = () => this.choose(id);
      button.onkeydown = event => {
        const offsets: Record<string, number> = { ArrowLeft: -1, ArrowRight: 1, ArrowUp: -4, ArrowDown: 4 };
        const offset = Object.hasOwn(offsets, event.key) ? offsets[event.key] : undefined;
        const next = event.key === 'Home' ? 0 : event.key === 'End' ? SKIN_TONE_IDS.length - 1
          : offset === undefined ? undefined : (index + offset + SKIN_TONE_IDS.length) % SKIN_TONE_IDS.length;
        if (next === undefined) return;
        event.preventDefault();
        const selected = SKIN_TONE_IDS[next];
        this.choose(selected);
        const target = this.buttons.get(selected);
        target?.focus({ preventScroll: true });
        target?.scrollIntoView({ block: 'nearest', inline: 'nearest' });
      };
      this.buttons.set(id, button);
      grid.append(button);
    }
    this.element.append(this.label, grid);
    this.setValue(this.value);
  }

  setValue(id: SkinTone): void {
    this.value = id;
    this.label.textContent = `肤色 · ${SKIN_TONES[id].name}`;
    for (const [key, button] of this.buttons) {
      button.setAttribute('aria-checked', String(key === id));
      button.tabIndex = key === id ? 0 : -1;
    }
  }

  setBusy(busy: boolean): void { this.element.disabled = busy; }

  private choose(id: SkinTone): void {
    if (this.element.disabled || id === this.value) return;
    this.setValue(id);
    this.onChange?.(id);
  }
}
