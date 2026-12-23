import { CLASS_NAMES, isMageSpell, SKILLS, SKILL_IDS, skillForClass } from '@mmo/shared';
import type { CharacterClass, SkillId } from '@mmo/shared';
import type { ActionAvailability } from './actionBar';
import { actionIcons, skillDescription, skillLabel, unavailableSkill } from './actionBar';
import { uiIcon, uiText, updateText } from './ui';

export type MouseSlot = 0 | 1;
export type MouseAction = { kind: 'attack' } | { kind: 'skill'; id: SkillId };

export const MOUSE_ACTION_ATTACK: MouseAction = { kind: 'attack' };
export const DEFAULT_MOUSE_ACTIONS: readonly [MouseAction, MouseAction] = [MOUSE_ACTION_ATTACK, MOUSE_ACTION_ATTACK];
const MOUSE_STORAGE_PREFIX = 'renrenmmo:mouseskills:v1:';
const slotNames = ['左键', '右键'] as const;

export function readMouseAction(value: unknown): MouseAction | null {
  if (!value || typeof value !== 'object') return null;
  const action = value as { kind?: unknown; id?: unknown };
  if (action.kind === 'attack' && action.id === undefined) return MOUSE_ACTION_ATTACK;
  if (action.kind === 'skill' && typeof action.id === 'string' && (SKILL_IDS as readonly string[]).includes(action.id)) {
    return { kind: 'skill', id: action.id as SkillId };
  }
  return null;
}

// 恢复旧绑定和编辑新绑定共用规则，冷却、法力与徽记只影响释放。
function canBind(action: MouseAction, classId: CharacterClass, level: number): boolean {
  return action.kind === 'attack' || (skillForClass(classId, action.id) && level >= SKILLS[action.id].level);
}

export function readMouseActions(value: unknown, classId: CharacterClass, level: number): [MouseAction, MouseAction] {
  if (!Array.isArray(value) || value.length !== 2) return [...DEFAULT_MOUSE_ACTIONS];
  const first = readMouseAction(value[0]);
  const second = readMouseAction(value[1]);
  if (!first || !second || !canBind(first, classId, level) || !canBind(second, classId, level)) return [...DEFAULT_MOUSE_ACTIONS];
  return [first, second];
}

const icon = (action: MouseAction) => uiIcon(actionIcons[action.kind === 'attack' ? 'attack' : action.id]);
const sameAction = (a: MouseAction, b: MouseAction) =>
  a.kind === 'attack' ? b.kind === 'attack' : b.kind === 'skill' && a.id === b.id;

function actionStats(action: MouseAction, detail = false): string {
  if (action.kind === 'attack') return '不消耗法力或徽记';
  const skill = SKILLS[action.id];
  const cooldown = `${skill.cooldownMs / 1000} 秒冷却`;
  // 法师的完整技能说明已经包含法力消耗。
  if (detail && skill.manaCost) return cooldown;
  const cost = skill.focusCost ? `${skill.focusCost} 专注` : skill.manaCost ? `${skill.manaCost} 法力` : skill.cost ? `${skill.cost} 枚战技徽记` : '无消耗';
  return `${cooldown} · ${cost}`;
}

function actionDescription(action: MouseAction, pistol: boolean): string {
  if (action.kind === 'attack') return '按当前武器的冷却时间出手，手枪射击消耗子弹。点中商人、掉落物或场景交互点时优先交互。';
  return skillDescription(action.id, pistol);
}

/** 模式二的两个鼠标技能槽。绑定和快捷键一样只保存意图，实际释放仍由 Game 处理。 */
export class MouseSkillBar {
  readonly element = document.createElement('div');
  readonly editor = document.createElement('dialog');
  onActivate?: (slot: MouseSlot, action: MouseAction) => void;
  private pistol = false;
  private label(action: MouseAction): string {
    return action.kind === 'attack' ? '普通攻击' : skillLabel(action.id, this.pistol);
  }
  setPistol(pistol: boolean): void {
    if (this.pistol === pistol) return;
    this.pistol = pistol;
    this.render();
    if (this.editor.open) this.refreshUnlocks?.(true);
  }
  private readonly buttons: { button: HTMLButtonElement; seconds: HTMLElement }[] = [];
  private readonly edit = document.createElement('button');
  private actions: [MouseAction, MouseAction] = [...DEFAULT_MOUSE_ACTIONS];
  private storageKey = '';
  private classId: CharacterClass = 'adventurer';
  private mode: 'mouse' | 'wasd' = 'wasd';
  private state: ActionAvailability = { hp: 0, maxHp: 1, level: 1, items: {}, cooldowns: {}, potionReadyAt: 0 };
  private refreshUnlocks?: (bindingsChanged: boolean) => void;

  constructor() {
    this.element.className = 'mouse-skills';
    this.element.setAttribute('aria-label', '鼠标技能');
    for (const slot of [0, 1] as const) {
      const button = document.createElement('button');
      button.type = 'button';
      button.className = 'hud-button action-slot mouse-slot';
      button.dataset.mouseSlot = String(slot);
      button.onclick = () => this.activate(slot);
      button.oncontextmenu = event => { event.preventDefault(); this.openEditor(slot); };
      const seconds = uiText('hud-skill-seconds', '');
      this.buttons.push({ button, seconds });
      this.element.append(button);
    }
    this.edit.type = 'button';
    this.edit.className = 'hud-button mouse-edit';
    this.edit.append(uiIcon('settings'), uiText('hud-action-label', '鼠标键'));
    this.edit.title = '设置鼠标左右键技能';
    this.edit.onclick = () => this.openEditor();
    this.element.append(this.edit);
    this.editor.className = 'action-editor game-panel mouse-editor';
    this.editor.setAttribute('aria-label', '设置鼠标技能');
    this.editor.addEventListener('click', event => { if (event.target === this.editor) this.editor.close(); });
    this.render();
  }

  /** 只在本人入场时读取，必须使用同一角色的服务器职业和等级。 */
  setCharacter(name: string, classId: CharacterClass, level: number): void {
    if (this.editor.open) this.editor.close();
    this.storageKey = MOUSE_STORAGE_PREFIX + name.normalize('NFKC').toLowerCase();
    this.classId = classId;
    this.state = { ...this.state, level };
    let saved: string | null = null;
    try {
      saved = localStorage.getItem(this.storageKey);
      this.actions = readMouseActions(JSON.parse(saved ?? 'null'), classId, level);
    } catch {
      this.actions = [...DEFAULT_MOUSE_ACTIONS];
    }
    if (saved !== null && saved !== JSON.stringify(this.actions)) this.save();
    this.render();
  }

  clearCharacter(): void {
    if (this.editor.open) this.editor.close();
    this.storageKey = '';
    this.actions = [...DEFAULT_MOUSE_ACTIONS];
    this.render();
  }

  setControlMode(mode: 'mouse' | 'wasd'): void {
    this.mode = mode;
    this.element.hidden = mode !== 'wasd';
    if (mode === 'mouse') this.editor.close();
  }

  get controlMode(): 'mouse' | 'wasd' { return this.mode; }

  actionAt(slot: MouseSlot): MouseAction { return this.actions[slot]; }

  update(state: ActionAvailability, now: number): void {
    const levelChanged = state.level !== this.state.level;
    this.state = state;
    if (levelChanged) {
      const reset = this.actions.some(action => !canBind(action, this.classId, state.level));
      if (reset) {
        this.actions = [...DEFAULT_MOUSE_ACTIONS];
        this.save();
        this.renderSlots();
      }
      if (this.editor.open) this.refreshUnlocks?.(reset);
    }
    this.buttons.forEach(({ button, seconds }, index) => {
      const action = this.actions[index as MouseSlot];
      const reason = this.unavailable(action, now);
      const until = action.kind === 'skill'
        ? Math.max(state.cooldowns[action.id] ?? 0, isMageSpell(action.id) ? state.spellReadyAt ?? 0 : 0)
        : 0;
      const left = Math.max(0, until - now);
      const duration = action.kind === 'skill' ? SKILLS[action.id].cooldownMs : 0;
      button.classList.toggle('unavailable', !!reason);
      button.classList.toggle('cooling', left > 0);
      button.style.setProperty('--cooldown', duration ? `${Math.min(100, left / duration * 100)}%` : '0%');
      const countdown = left ? String(Math.ceil(left / 1000)) : '';
      updateText(seconds, countdown);
      const title = `${slotNames[index]} · ${this.label(action)}${reason ? ` ${reason}` : ''}`;
      if (button.title !== title) { button.title = title; button.setAttribute('aria-label', title); }
      if (button.getAttribute('aria-disabled') !== String(!!reason)) button.setAttribute('aria-disabled', String(!!reason));
    });
  }

  private unavailable(action: MouseAction, now: number): string {
    const state = this.state;
    if (state.hp <= 0) return '倒地时不能使用';
    return action.kind === 'skill' ? unavailableSkill(action.id, this.classId, state, now) : '';
  }

  private activate(slot: MouseSlot): void {
    if (this.editor.open || this.mode !== 'wasd') return;
    const action = this.actions[slot];
    if (!this.unavailable(action, performance.now())) this.onActivate?.(slot, action);
  }

  private render(): void {
    this.renderSlots();
    this.update(this.state, performance.now());
  }

  private renderSlots(): void {
    this.buttons.forEach(({ button, seconds }, index) => {
      const action = this.actions[index as MouseSlot];
      button.replaceChildren(icon(action), uiText('hud-key', slotNames[index]), seconds,
        uiText('hud-action-label', this.label(action)));
      button.setAttribute('aria-keyshortcuts', index === 0 ? 'MouseLeft' : 'MouseRight');
    });
  }

  private save(): void {
    if (!this.storageKey) return;
    try { localStorage.setItem(this.storageKey, JSON.stringify(this.actions)); }
    catch { /* 隐私模式仍保留本次会话的设置。 */ }
  }

  private openEditor(selected: MouseSlot = 0): void {
    if (!this.storageKey || this.mode !== 'wasd' || this.editor.open) return;
    const body = document.createElement('div'); body.className = 'action-editor-body';
    const close = document.createElement('button'); close.type = 'button'; close.textContent = '完成';
    close.onclick = () => this.editor.close();
    const header = document.createElement('div'); header.className = 'action-editor-header';
    const level = uiText('mouse-editor-level', '');
    header.append(uiText('panel-title', '设置鼠标技能'), level, close);

    const slots = document.createElement('div'); slots.className = 'action-editor-slots';
    const slotButtons = slotNames.map((_, index) => {
      const choice = document.createElement('button'); choice.type = 'button'; choice.className = 'action-editor-slot';
      choice.onclick = () => { selected = index as MouseSlot; refreshBindings(); };
      slots.append(choice);
      return choice;
    });

    const description = document.createElement('div'); description.className = 'action-binding-description';
    const describe = (action: MouseAction) => {
      description.replaceChildren(uiText('mouse-detail-name', this.label(action)), uiText('mouse-detail-stats', actionStats(action, true)),
        uiText('mouse-detail-text', actionDescription(action, this.pistol)));
    };
    const choices = document.createElement('div'); choices.className = 'action-editor-choices';
    const options: MouseAction[] = [
      MOUSE_ACTION_ATTACK,
      ...SKILL_IDS.filter(id => skillForClass(this.classId, id))
        .sort((a, b) => SKILLS[a].level - SKILLS[b].level)
        .map(id => ({ kind: 'skill' as const, id })),
    ];
    const entries = options.map(action => {
      const button = document.createElement('button'); button.type = 'button'; button.className = 'action-editor-choice';
      const text = uiText('action-editor-choice-text', '');
      const name = uiText('action-editor-choice-name', this.label(action));
      const bound = uiText('mouse-bound', '');
      const status = uiText('action-choice-level', '');
      text.append(name, bound, status);
      button.append(icon(action), text);
      button.onpointerenter = button.onfocus = () => describe(action);
      button.onpointerleave = button.onblur = () => describe(this.actions[selected]);
      button.onclick = () => {
        if (!this.editor.open || !canBind(action, this.classId, this.state.level)) return;
        this.actions[selected] = action;
        this.save(); this.render(); refreshBindings();
      };
      choices.append(button);
      return { action, button, bound, status, name };
    });

    const refreshBindings = () => {
      slotButtons.forEach((button, i) => {
        const action = this.actions[i];
        button.setAttribute('aria-pressed', String(i === selected));
        button.replaceChildren(icon(action), uiText('action-editor-slot-label', `${slotNames[i]} · ${this.label(action)}`));
      });
      for (const { action, bound, name } of entries) {
        name.textContent = this.label(action);
        bound.textContent = slotNames.filter((_, i) => sameAction(this.actions[i], action)).join(' · ');
      }
      describe(this.actions[selected]);
    };
    // 升级只更新解锁状态，保留当前槽位、预览、焦点和滚动位置。
    this.refreshUnlocks = bindingsChanged => {
      level.textContent = `${CLASS_NAMES[this.classId]} · ${this.state.level} 级`;
      for (const { action, button, status } of entries) {
        button.disabled = !canBind(action, this.classId, this.state.level);
        if (button.disabled && action.kind === 'skill') {
          status.replaceChildren(uiIcon('lock'), uiText('', `${SKILLS[action.id].level} 级解锁`));
        } else status.replaceChildren(uiText('', actionStats(action)));
      }
      if (bindingsChanged) refreshBindings();
    };
    this.refreshUnlocks(true);
    body.append(header, uiText('action-editor-help', '先选择左键或右键，再点击下方技能进行绑定。'), slots, choices, description);
    this.editor.replaceChildren(body);
    this.editor.showModal();
  }
}
