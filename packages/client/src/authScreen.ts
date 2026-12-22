import { normalizeUsername, PASSWORD_MAX_LENGTH, PASSWORD_MIN_LENGTH, USERNAME_MAX_LENGTH } from '@mmo/shared';
import type { AuthOutcome } from './api';
import { authProblems, capsLockActive } from './authState';
import type { AuthField, AuthInput, AuthMode } from './authState';

export type AuthView = AuthMode | 'resume' | 'reconnect' | 'creation' | 'ended';
type NoticeTone = 'info' | 'error';
const SLOW_ENTRY_MS = 30_000;
const LABELS: Record<AuthView, string> = {
  login: '登录游戏', register: '创建账号', resume: '进入世界', reconnect: '', creation: '确认并进入', ended: '重新进入',
};
const HEADINGS: Record<AuthView, [string, string]> = {
  login: ['欢迎归来', '登录账号，继续你的河谷冒险。'],
  register: ['开启新的冒险', '创建账号后，即可选择阵营与人物造型。'],
  resume: ['继续你的旅程', '行囊已备好，河谷正等待你的归来。'],
  reconnect: ['正在重连', '连接恢复后将自动进入游戏。'],
  creation: ['', ''],
  ended: ['旅程暂歇', '处理下方提示后，再次踏入人人大陆。'],
};

/** 账号入口只管理表单和提示，进入世界与会话生命周期仍由 main 管理。 */
export class AuthScreen {
  onAuthenticate?: (mode: AuthMode, input: AuthInput) => void;
  onEnter?: () => void;
  onCancelReconnect?: () => void;
  onCreate?: () => void;
  onSwitchAccount?: () => void;
  onReload?: () => void;
  view: AuthView = 'login';
  busy = false;

  private readonly form: HTMLFormElement;
  private readonly fields: HTMLElement;
  private readonly inputs: Record<AuthField, HTMLInputElement>;
  private readonly errors: Record<AuthField, HTMLElement>;
  private readonly modes: HTMLElement;
  private readonly modeButtons: HTMLButtonElement[];
  private readonly reveals: HTMLButtonElement[];
  private readonly primary: HTMLButtonElement;
  private primaryLabel = LABELS.login;
  private readonly secondary: HTMLButtonElement;
  private readonly reload: HTMLButtonElement;
  private readonly message: HTMLElement;
  private readonly welcome: HTMLElement;
  private readonly guide: HTMLDetailsElement;
  private readonly heading: HTMLElement;
  private readonly title: HTMLElement;
  private readonly description: HTMLElement;
  private readonly confirmField: HTMLElement;
  private readonly passwordHint: HTMLElement;
  private readonly caps: HTMLElement;
  private readonly slow: HTMLElement;
  private slowTimer: ReturnType<typeof setTimeout> | undefined;
  private composing = false;
  private compositionEndedAt = -Infinity;

  constructor(private readonly overlay: HTMLElement) {
    const find = <T extends HTMLElement>(selector: string) => overlay.querySelector<T>(selector)!;
    this.form = find('#auth-form');
    this.fields = find('#login-fields');
    this.inputs = { username: find('#username-input'), password: find('#password-input'), confirmPassword: find('#confirm-password-input') };
    this.errors = { username: find('#username-error'), password: find('#password-error'), confirmPassword: find('#confirm-password-error') };
    this.modes = find('#auth-modes');
    this.modeButtons = [...this.modes.querySelectorAll<HTMLButtonElement>('button')];
    this.reveals = [...overlay.querySelectorAll<HTMLButtonElement>('.auth-reveal')];
    this.primary = find('#primary-button');
    this.secondary = find('#secondary-button');
    this.reload = find('#auth-reload');
    this.message = find('#overlay-message');
    this.welcome = find('#welcome-back');
    this.guide = find('#controls-guide');
    this.heading = find('#auth-heading');
    this.title = find('#auth-title');
    this.description = find('#auth-description');
    this.confirmField = find('#confirm-password-field');
    this.passwordHint = find('#password-hint');
    this.caps = find('#auth-caps');
    this.slow = find('#auth-slow');
    // maxLength 按 UTF-16 计数；最终字符数仍以 shared 中的 Unicode 规则为准。
    this.inputs.username.maxLength = USERNAME_MAX_LENGTH * 2;
    this.inputs.password.maxLength = this.inputs.confirmPassword.maxLength = PASSWORD_MAX_LENGTH;
    this.passwordHint.textContent = `${PASSWORD_MIN_LENGTH}–${PASSWORD_MAX_LENGTH} 位，请妥善保管你的密码。`;

    this.form.addEventListener('submit', event => {
      event.preventDefault();
      if (this.busy || this.view === 'reconnect' || this.composing || performance.now() - this.compositionEndedAt < 50) return;
      if (this.view === 'resume') this.onEnter?.();
      else if (this.view === 'creation') this.onCreate?.();
      else if (this.view === 'ended') this.onReload?.();
      else this.authenticate(this.view);
    });
    this.fields.addEventListener('compositionstart', () => { this.composing = true; });
    this.fields.addEventListener('compositionend', () => {
      this.composing = false;
      this.compositionEndedAt = performance.now();
    });
    this.fields.addEventListener('keydown', event => {
      if (event.key === 'Enter' && (event.isComposing || event.keyCode === 229 || this.composing || performance.now() - this.compositionEndedAt < 50)) {
        event.preventDefault();
      }
    });
    for (const field of Object.keys(this.inputs) as AuthField[]) {
      const input = this.inputs[field];
      input.addEventListener('input', () => {
        this.setFieldError(field);
        if (field === 'password') this.setFieldError('confirmPassword');
        if (this.message.dataset.tone === 'error') this.setMessage('');
      });
      if (field !== 'username') {
        const updateCaps = (event: KeyboardEvent) => { this.caps.hidden = !capsLockActive(event); };
        input.addEventListener('keydown', updateCaps);
        input.addEventListener('keyup', updateCaps);
        input.addEventListener('blur', () => { this.caps.hidden = true; });
      }
    }
    for (const button of this.modeButtons) button.addEventListener('click', () => {
      if (!this.busy && button.dataset.authMode !== this.view) this.show(button.dataset.authMode as AuthMode);
    });
    for (const button of this.reveals) button.addEventListener('click', () => {
      const input = find<HTMLInputElement>(`#${button.getAttribute('aria-controls')}`);
      const visible = input.type === 'password';
      input.type = visible ? 'text' : 'password';
      button.textContent = visible ? '隐藏' : '显示';
      button.setAttribute('aria-pressed', String(visible));
      button.setAttribute('aria-label', `${visible ? '隐藏' : '显示'}${input === this.inputs.password ? '密码' : '确认密码'}`);
    });
    this.secondary.addEventListener('click', () => {
      if (this.view === 'reconnect') this.onCancelReconnect?.();
      else if (!this.busy) this.onSwitchAccount?.();
    });
    this.reload.addEventListener('click', () => this.onReload?.());
  }

  show(view: AuthView, options: { name?: string; message?: string; tone?: NoticeTone; reshaping?: boolean } = {}): void {
    this.view = view;
    this.overlay.hidden = false;
    this.overlay.dataset.view = view;
    this.overlay.classList.toggle('creating', view === 'creation');
    const credentialView = view === 'login' || view === 'register';
    this.fields.hidden = this.modes.hidden = !credentialView;
    this.confirmField.hidden = this.passwordHint.hidden = view !== 'register';
    this.inputs.password.autocomplete = view === 'register' ? 'new-password' : 'current-password';
    this.welcome.hidden = view !== 'resume';
    this.welcome.textContent = options.name ?? '';
    this.heading.hidden = view === 'creation';
    this.guide.hidden = view === 'creation' || view === 'reconnect';
    this.primary.hidden = view === 'reconnect';
    this.guide.open = false;
    this.secondary.hidden = credentialView;
    this.secondary.textContent = view === 'reconnect' ? '取消重连' : view === 'creation' ? '换个账号' : '切换账号';
    const [title, description] = HEADINGS[view];
    this.title.textContent = title;
    this.description.textContent = description;
    this.primaryLabel = options.reshaping ? '核对重塑信息' : LABELS[view];
    const creationLabel = options.reshaping ? '角色重塑' : '创建角色';
    this.form.setAttribute('aria-label', credentialView ? view === 'login' ? '账号登录' : '注册账号' : view === 'creation' ? creationLabel : title);
    for (const button of this.modeButtons) button.setAttribute('aria-pressed', String(button.dataset.authMode === view));
    this.clearPasswords();
    for (const field of Object.keys(this.inputs) as AuthField[]) this.setFieldError(field);
    this.setBusy(false);
    this.setMessage(options.message ?? '', options.tone);
  }

  hide(): void {
    this.clearWait();
    this.clearPasswords();
    this.overlay.hidden = true;
  }

  resetCredentials(name = ''): void {
    this.inputs.username.value = name;
    this.clearPasswords();
  }

  focusCredentials(): void {
    (this.inputs.username.value ? this.inputs.password : this.inputs.username).focus();
  }

  setBusy(value: boolean, text?: string, allowReload = false): void {
    this.busy = value;
    this.form.setAttribute('aria-busy', String(value));
    this.primary.disabled = value;
    this.secondary.disabled = value && this.view !== 'reconnect';
    this.reload.disabled = !value || !allowReload;
    this.primary.textContent = value ? '请稍候…' : this.primaryLabel;
    for (const [field, input] of Object.entries(this.inputs)) input.disabled = value || (field === 'confirmPassword' && this.view !== 'register');
    for (const button of [...this.modeButtons, ...this.reveals]) button.disabled = value;
    this.clearWait();
    if (text !== undefined) this.setMessage(text);
    if (value && allowReload) this.slowTimer = setTimeout(() => { this.slow.hidden = false; }, SLOW_ENTRY_MS);
  }

  setMessage(text: string, tone: NoticeTone = 'info'): void {
    this.message.textContent = text;
    this.message.dataset.tone = tone;
  }

  showError(outcome: Extract<AuthOutcome, { ok: false }>): void {
    this.setBusy(false);
    const field = outcome.error === 'username_taken' || outcome.error === 'invalid_username' ? 'username'
      : outcome.error === 'invalid_password' ? 'password' : null;
    if (field) {
      this.setMessage('');
      this.setFieldError(field, outcome.message);
      this.inputs[field].focus();
    } else {
      this.setMessage(outcome.message, 'error');
      if (outcome.error === 'bad_credentials') this.inputs.password.focus();
    }
  }

  private authenticate(mode: AuthMode): void {
    const input: AuthInput = {
      username: normalizeUsername(this.inputs.username.value),
      password: this.inputs.password.value,
      confirmPassword: this.inputs.confirmPassword.value,
    };
    const errors = authProblems(mode, input);
    for (const field of Object.keys(this.inputs) as AuthField[]) this.setFieldError(field, errors[field]);
    const first = (Object.keys(errors) as AuthField[])[0];
    if (first) { this.inputs[first].focus(); return; }
    this.inputs.username.value = input.username;
    this.onAuthenticate?.(mode, input);
  }

  private setFieldError(field: AuthField, message = ''): void {
    this.errors[field].textContent = message;
    this.errors[field].hidden = !message;
    if (message) this.inputs[field].setAttribute('aria-invalid', 'true');
    else this.inputs[field].removeAttribute('aria-invalid');
  }

  private clearPasswords(): void {
    this.composing = false;
    this.compositionEndedAt = -Infinity;
    for (const input of [this.inputs.password, this.inputs.confirmPassword]) { input.value = ''; input.type = 'password'; }
    for (const button of this.reveals) {
      button.textContent = '显示';
      button.setAttribute('aria-pressed', 'false');
      button.setAttribute('aria-label', button.getAttribute('aria-controls') === 'password-input' ? '显示密码' : '显示确认密码');
    }
    this.caps.hidden = true;
  }

  private clearWait(): void {
    clearTimeout(this.slowTimer);
    this.slowTimer = undefined;
    this.slow.hidden = true;
  }
}
