import type { ControlMode } from './settings';

function pendingKey(name: string): string {
  return 'renrenmmo:control-intro:' + name.normalize('NFKC').toLowerCase();
}

/** 只记录新建角色尚未确认的提示；实际操作模式沿用浏览器的系统设置。 */
export class ControlIntro {
  private readonly memoryPending = new Set<string>();
  private activeKey: string | null = null;
  private readonly wasd: HTMLInputElement;
  private readonly accept: HTMLButtonElement;

  constructor(
    private readonly dialog: HTMLDialogElement,
    private readonly setPanel: (open: boolean) => void,
    confirm: (mode: ControlMode) => void,
  ) {
    this.wasd = dialog.querySelector<HTMLInputElement>('input[value="wasd"]')!;
    this.accept = dialog.querySelector<HTMLButtonElement>('#control-accept')!;
    dialog.oncancel = event => event.preventDefault();
    dialog.onkeydown = event => {
      event.stopPropagation();
      if (event.repeat && (event.key === 'Enter' || event.key === ' ')) event.preventDefault();
    };
    dialog.onchange = () => this.updateLabel();
    this.accept.onclick = () => {
      if (!this.activeKey || !dialog.open) return;
      confirm(this.wasd.checked ? 'wasd' : 'mouse');
      this.memoryPending.delete(this.activeKey);
      try { localStorage.removeItem(this.activeKey); } catch { /* 本页已确认 */ }
      this.close();
    };
  }

  private updateLabel(): void {
    this.accept.textContent = this.wasd.checked ? '确认使用 WASD 走位' : '确认使用鼠标走位';
  }

  markNew(name: string): void {
    const key = pendingKey(name);
    try { localStorage.setItem(key, '1'); } catch { this.memoryPending.add(key); }
  }

  showIfPending(name: string): void {
    const key = pendingKey(name);
    if (!this.memoryPending.has(key)) {
      try { if (localStorage.getItem(key) !== '1') return; } catch { return; }
    }
    this.activeKey = key;
    this.wasd.checked = true;
    this.updateLabel();
    this.dialog.showModal();
    this.setPanel(true);
  }

  close(): void {
    if (!this.activeKey) return;
    this.activeKey = null;
    this.dialog.close();
    this.setPanel(false);
  }
}
