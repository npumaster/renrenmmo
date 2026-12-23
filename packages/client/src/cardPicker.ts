export interface CardOption {
  value: string;
  label: string;
  note?: string;
  glyph?: string;
  figure?: boolean;
}

/** 角色创建页的卡片式单选组：鼠标、触摸与方向键共用同一份选择状态。 */
export class CardPicker {
  readonly element = document.createElement('fieldset');
  onChange?: (value: string) => void;
  private readonly legend = document.createElement('legend');
  private readonly grid = document.createElement('div');
  private readonly buttons = new Map<string, HTMLButtonElement>();
  private options: CardOption[] = [];
  private selected = '';

  constructor(label: string, className = '') {
    this.element.className = `choice-cards ${className}`.trim();
    this.legend.textContent = label;
    this.grid.className = 'choice-cards-grid';
    this.grid.setAttribute('role', 'radiogroup');
    this.grid.setAttribute('aria-label', label);
    this.element.append(this.legend, this.grid);
  }

  get value(): string { return this.selected; }
  set value(value: string) { this.setValue(value); }
  get disabled(): boolean { return this.element.disabled; }
  set disabled(disabled: boolean) { this.element.disabled = disabled; }

  setOptions(options: readonly CardOption[]): void {
    this.options = options.map(option => ({ ...option }));
    this.buttons.clear();
    const cards: HTMLButtonElement[] = [];
    for (const option of this.options) {
      const button = document.createElement('button');
      button.type = 'button';
      button.className = 'choice-card';
      button.dataset.value = option.value;
      button.setAttribute('role', 'radio');
      if (option.glyph !== undefined) {
        const glyph = document.createElement('span');
        glyph.className = 'choice-card-glyph';
        glyph.setAttribute('aria-hidden', 'true');
        glyph.textContent = option.glyph;
        button.append(glyph);
      }
      const content = document.createElement('span');
      content.className = 'choice-card-content';
      if (option.figure) {
        const figure = document.createElement('span');
        figure.className = 'body-figure';
        figure.setAttribute('aria-hidden', 'true');
        content.append(figure);
      }
      const label = document.createElement('span');
      label.className = 'choice-card-label';
      label.textContent = option.label;
      content.append(label);
      if (option.note) {
        const note = document.createElement('span');
        note.className = 'choice-card-note';
        note.textContent = option.note;
        content.append(note);
      }
      button.append(content);
      button.onclick = () => this.choose(option.value, false);
      button.onkeydown = event => this.keyDown(event, option.value);
      this.buttons.set(option.value, button);
      cards.push(button);
    }
    this.grid.replaceChildren(...cards);
    if (!this.options.some(option => option.value === this.selected)) this.selected = this.options[0]?.value ?? '';
    this.render();
  }

  setValue(value: string): void {
    this.selected = this.options.some(option => option.value === value) ? value : '';
    this.render();
  }

  focus(): void {
    const button = this.buttons.get(this.selected) ?? this.buttons.values().next().value;
    button?.focus({ preventScroll: true });
    button?.scrollIntoView({ block: 'nearest', inline: 'nearest' });
  }

  private render(): void {
    const hasSelection = this.options.some(option => option.value === this.selected);
    for (const option of this.options) {
      const button = this.buttons.get(option.value)!;
      const checked = option.value === this.selected;
      button.setAttribute('aria-checked', String(checked));
      button.tabIndex = (hasSelection ? checked : option === this.options[0]) ? 0 : -1;
    }
  }

  private choose(value: string, focus: boolean): void {
    if (this.element.disabled || !this.options.some(option => option.value === value)) return;
    if (value !== this.selected) {
      this.selected = value;
      this.render();
      this.onChange?.(value);
    }
    if (focus) this.focus();
  }

  private keyDown(event: KeyboardEvent, value: string): void {
    if (this.element.disabled) return;
    if (!['ArrowLeft', 'ArrowUp', 'ArrowRight', 'ArrowDown', 'Home', 'End'].includes(event.key)) return;
    event.preventDefault();
    const values = this.options.map(option => option.value);
    const index = values.indexOf(value);
    if (!values.length || index < 0) return;
    const next = event.key === 'Home' ? 0 : event.key === 'End' ? values.length - 1
      : event.key === 'ArrowLeft' || event.key === 'ArrowUp'
        ? (index - 1 + values.length) % values.length : (index + 1) % values.length;
    this.choose(values[next]!, true);
  }
}
