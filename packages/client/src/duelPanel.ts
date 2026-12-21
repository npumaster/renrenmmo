import { duelResultText } from '@mmo/shared';
import type { DuelRequest, DuelState } from '@mmo/shared';

/** 邀请独立于当前选中目标；切换头像不能让正在等待的邀请丢失。 */
export class DuelPanel {
  readonly element = document.createElement('section');
  private readonly text = document.createElement('p');
  private readonly feedback = document.createElement('p');
  private readonly timer = document.createElement('span');
  private readonly action = document.createElement('button');
  private readonly dialog = document.createElement('dialog');
  private readonly invitation = document.createElement('p');
  private readonly countdown = document.createElement('p');
  private readonly accept = document.createElement('button');
  private readonly decline = document.createElement('button');
  private state: DuelState | null = null;
  private waiting = false;
  private displayedId = 0;
  private resultUntil = 0;
  private errorUntil = 0;
  private seconds = -1;

  constructor(private readonly send: (m: DuelRequest) => boolean,
    private readonly canOpen: () => boolean, private readonly modal: (open: boolean) => void) {
    this.element.className = 'duel-status'; this.element.hidden = true;
    this.element.setAttribute('aria-label', '单挑状态'); this.text.setAttribute('role', 'status');
    this.feedback.className = 'duel-feedback'; this.feedback.hidden = true; this.feedback.setAttribute('role', 'status');
    const copy = document.createElement('div'); copy.className = 'duel-copy'; copy.append(this.text, this.feedback);
    this.timer.className = 'duel-timer'; this.action.type = 'button';
    this.action.onclick = () => this.act();
    this.element.append(copy, this.timer, this.action);
    this.dialog.className = 'game-panel duel-dialog';
    this.dialog.setAttribute('aria-labelledby', 'duel-invite-title');
    const title = document.createElement('h2'); title.id = 'duel-invite-title'; title.textContent = '单挑邀请';
    const rules = document.createElement('p'); rules.className = 'duel-rules';
    rules.textContent = '切磋至 1 点生命即分胜负，不掉落物品。结束时恢复开局血量，主动使用的道具照常消耗。';
    this.accept.type = this.decline.type = 'button';
    this.accept.textContent = '同意'; this.decline.textContent = '拒绝'; this.decline.autofocus = true;
    this.accept.onclick = () => this.reply(true); this.decline.onclick = () => this.reply(false);
    const buttons = document.createElement('div'); buttons.className = 'duel-actions'; buttons.append(this.decline, this.accept);
    this.dialog.append(title, this.invitation, rules, this.countdown, buttons);
    this.dialog.addEventListener('keydown', ev => ev.stopPropagation());
    this.dialog.addEventListener('cancel', ev => { ev.preventDefault(); this.reply(false); });
    document.body.append(this.dialog);
  }

  receive(state: DuelState): void {
    this.closeDialog(); this.state = state; this.waiting = false; this.seconds = -1;
    this.feedback.hidden = true; this.errorUntil = 0; this.timer.textContent = '';
    this.element.hidden = false; this.action.disabled = this.accept.disabled = this.decline.disabled = false;
    if (state.phase === 'ended') {
      this.text.textContent = duelResultText(state);
      this.timer.textContent = ''; this.action.hidden = true;
      this.resultUntil = performance.now() + 6000;
    } else {
      this.resultUntil = 0; this.action.hidden = false;
      this.text.textContent = state.phase === 'active' ? `正在与 ${state.opponentName} 单挑`
        : state.incoming ? `${state.opponentName} 邀请你单挑` : `等待 ${state.opponentName} 接受单挑`;
      this.action.textContent = state.phase === 'active' ? '认输' : state.incoming ? '查看邀请' : '撤销邀请';
      this.invitation.textContent = `${state.opponentName} 希望与你切磋。`;
    }
  }

  error(text: string): void {
    this.waiting = false; this.action.disabled = this.accept.disabled = this.decline.disabled = false;
    this.element.hidden = false;
    this.errorUntil = performance.now() + 6000;
    // 撤销与接受可能交错；失败回执只提示操作失败，不能覆盖可靠状态里的当前单挑或胜负。
    if (this.state) {
      this.feedback.textContent = text; this.feedback.hidden = false;
    } else this.text.textContent = text;
    if (!this.state || this.state.phase === 'ended') {
      this.action.hidden = true; this.timer.textContent = ''; this.resultUntil = this.errorUntil;
    }
  }

  frame(now: number): void {
    if (this.errorUntil && performance.now() >= this.errorUntil) { this.feedback.hidden = true; this.errorUntil = 0; }
    const state = this.state;
    if (!state || state.phase === 'ended') {
      if (this.resultUntil && performance.now() >= this.resultUntil) {
        this.resultUntil = 0;
        this.element.hidden = true;
      }
      return;
    }
    const seconds = Math.max(0, Math.ceil((state.until - now) / 1000));
    if (seconds !== this.seconds) {
      this.seconds = seconds;
      this.timer.textContent = state.phase === 'active'
        ? `${Math.floor(seconds / 60)}:${String(seconds % 60).padStart(2, '0')}` : `${seconds} 秒`;
      this.countdown.textContent = seconds ? `邀请将在 ${seconds} 秒后失效` : '正在确认邀请是否已过期…';
    }
    this.accept.disabled = this.waiting || seconds === 0;
    if (state.phase === 'pending' && state.incoming && state.duelId !== this.displayedId && seconds && this.canOpen()) this.openDialog();
  }

  reset(): void {
    this.closeDialog(); this.state = null; this.element.hidden = true;
    this.feedback.hidden = true; this.errorUntil = 0;
    this.displayedId = 0; this.resultUntil = 0; this.waiting = false;
  }

  private openDialog(): void {
    if (!this.canOpen() || this.dialog.open || this.state?.phase !== 'pending' || !this.state.incoming) return;
    this.displayedId = this.state.duelId;
    this.modal(true); this.dialog.showModal();
  }

  private closeDialog(): void {
    if (!this.dialog.open) return;
    this.dialog.close(); this.modal(false);
  }

  private act(): void {
    const s = this.state;
    if (!s || this.waiting) return;
    if (s.phase === 'pending' && s.incoming) this.openDialog();
    else if (s.phase === 'active' || s.phase === 'pending')
      this.submit({ t: s.phase === 'active' ? 'duelSurrender' : 'duelCancel', duelId: s.duelId });
  }

  private reply(accept: boolean): void {
    const s = this.state;
    if (!s || s.phase !== 'pending' || !s.incoming || this.waiting || (accept && this.accept.disabled)) return;
    this.submit({ t: 'duelReply', duelId: s.duelId, accept });
    this.closeDialog();
  }

  private submit(msg: DuelRequest): void {
    this.waiting = true; this.action.disabled = this.accept.disabled = this.decline.disabled = true;
    if (!this.send(msg)) this.error('连接已断开，单挑操作未发送。');
  }
}
