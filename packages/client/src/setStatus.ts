import { EQUIPMENT_SETS, SET_FX_LABELS } from '@mmo/shared';
import type { SetFxKind, SetId } from '@mmo/shared';

export interface SetStateEffect {
  set: SetId;
  effect: SetFxKind;
  until: number;
}

export interface SetStateView {
  shield?: number;
  effects: SetStateEffect[];
}

/**
 * HUD 左上角的套装状态条：护盾值、持续效果和一次性触发提示。
 * 时间全部由服务器给的 until 换算，客户端不自己推算冷却。
 */
export class SetStatusPanel {
  readonly element = document.createElement('section');
  private readonly name = document.createElement('span');
  private readonly shield = document.createElement('span');
  private readonly effects = document.createElement('div');
  private readonly flashRow = document.createElement('div');
  private state: SetStateView = { effects: [] };
  private flashUntil = 0;
  private lastSignature = '';

  constructor() {
    this.element.className = 'set-status';
    this.element.hidden = true;
    this.element.setAttribute('aria-live', 'polite');
    this.name.className = 'set-status-name';
    this.shield.className = 'set-status-shield';
    this.effects.className = 'set-status-effects';
    this.flashRow.className = 'set-status-flash';
    this.element.append(this.name, this.shield, this.effects, this.flashRow);
  }

  setState(state: SetStateView): void {
    this.state = { effects: state.effects.map(effect => ({ ...effect })), ...(state.shield ? { shield: state.shield } : {}) };
  }

  flash(effect: SetFxKind, amount?: number): void {
    this.flashRow.textContent = SET_FX_LABELS[effect] + (amount ? ` ${Math.round(amount)}` : '');
    this.flashRow.dataset.effect = effect;
    this.flashUntil = performance.now() + 1400;
    this.element.hidden = false;
  }

  reset(): void {
    this.state = { effects: [] };
    this.flashUntil = 0;
    this.flashRow.textContent = '';
    this.element.hidden = true;
    this.lastSignature = '';
  }

  update(now: number, serverNow: number): void {
    const effects = this.state.effects.filter(effect => effect.until > serverNow);
    const shield = this.state.shield;
    const signature = `${shield ?? ''}|${effects.map(effect => `${effect.set}:${effect.effect}:${Math.ceil((effect.until - serverNow) / 1000)}`).join(',')}`;
    if (signature !== this.lastSignature) {
      this.lastSignature = signature;
      this.name.textContent = effects.length ? EQUIPMENT_SETS[effects[0]!.set].name : '';
      this.shield.textContent = shield ? `${SET_FX_LABELS.oathShield} ${Math.round(shield)}` : '';
      this.effects.replaceChildren(...effects.map(effect => {
        const chip = document.createElement('span');
        chip.className = 'set-status-chip';
        chip.dataset.set = effect.set;
        chip.dataset.effect = effect.effect;
        const seconds = Math.max(0, Math.ceil((effect.until - serverNow) / 1000));
        chip.textContent = `${SET_FX_LABELS[effect.effect]} ${seconds}s`;
        return chip;
      }));
    }
    // 护盾状态已含名称和剩余值，不再并排显示触发时的初始数值。
    if (this.flashRow.textContent && (now >= this.flashUntil || (shield && this.flashRow.dataset.effect === 'oathShield'))) {
      this.flashRow.textContent = '';
      this.flashRow.dataset.effect = '';
    }
    // 重复写入 hidden 也会触发队伍和冒险日志的布局观察器。
    const hidden = !this.name.textContent && !this.shield.textContent && !this.effects.childElementCount && !this.flashRow.textContent;
    if (this.element.hidden !== hidden) this.element.hidden = hidden;
  }
}
