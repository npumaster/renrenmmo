import { CharacterPreview } from './characterPreview';
import {
  CHARACTER_CLASSES, CLASS_NAMES, CLASS_INFO, CLASS_SKILLS, ITEMS, PASSIVES, SKILLS, SKILL_DESCRIPTIONS, availableHairstyles, AVATAR_HAIRSTYLES, AVATAR_MODELS, BODY_TYPES, BODY_TYPE_NAMES, bodyAvailable,
  BASE_ATTRIBUTES, FACTIONS, FACTION_NAMES, MODEL_NAMES, VILLAGE_NAMES,
  skinToneFor, matchingHairstyle,
} from '@mmo/shared';
import type { ReshapeOffer, AvatarModel, CharacterProfile, Faction, CharacterClass } from '@mmo/shared';
import type { CharacterAssets } from './entities';
import { factionCrest, uiText } from './ui';
import { SkinPicker } from './skinPicker';
import { CardPicker } from './cardPicker';
import { creationPreviewEquipment, DEFAULT_CREATION_SKIN_TONE, defaultCreationAppearance, resolveCreationFaction } from './characterCreationDefaults';
import type { CreationFactionChoice } from './characterCreationDefaults';

const RESHAPE_CONFIRM_DELAY_MS = 500;

const OATHS: Record<Faction, string> = {
  stonewatch: '我们守着山口，也守着身后的家园。',
  tidebound: '渡口连接群村，潮帆之下皆是同盟。',
};

function element<K extends keyof HTMLElementTagNameMap>(tag: K, className?: string): HTMLElementTagNameMap[K] {
  const node = document.createElement(tag);
  if (className) node.className = className;
  return node;
}

/** 选角和游戏共用同一个模型缓存，预览只绘制当前选择。 */
export class CharacterEditor {
  private readonly factionButtons = new Map<CreationFactionChoice, HTMLButtonElement>();
  private readonly profession = new CardPicker('职业', 'profession-cards');
  private readonly model = new CardPicker('人物模型', 'model-cards');
  private readonly body = new CardPicker('体型', 'body-cards');
  private readonly hair = new CardPicker('发型', 'hair-cards');
  private readonly skin = new SkinPicker();
  private readonly preview = new CharacterPreview();
  private readonly fields = element('div', 'avatar-fields');
  private faction: CreationFactionChoice = 'random';
  private confirmedFaction?: Faction;
  private appearance = defaultCreationAppearance();
  private name = '';
  private readonly info = element('section', 'profession-card');
  private offer?: ReshapeOffer;
  private readonly confirmation = document.querySelector<HTMLDialogElement>('#reshape-confirm')!;
  private readonly accept = this.confirmation.querySelector<HTMLButtonElement>('#reshape-accept')!;
  private enableConfirmTimer?: ReturnType<typeof setTimeout>;
  get reshaping(): boolean { return !!this.offer; }

  /** 确认期间仍会收到断线或新预览，提交时只认弹窗里展示的那次选择。 */
  requestChoice(submit: (selection: CharacterProfile) => void): void {
    const dialog = this.confirmation;
    if (this.root.hidden || dialog.open || this.profession.disabled) return;
    // 保存失败时仍提交第一次确认的阵营。重新选阵营或打开新一轮创建页才重新抽取。
    this.confirmedFaction ??= resolveCreationFaction(this.faction);
    const selection: CharacterProfile = {
      classId: this.profession.value as CharacterClass,
      faction: this.confirmedFaction,
      appearance: { ...this.appearance },
    };
    const offer = this.offer;
    if (!offer) { submit(selection); return; }
    const role = selection.classId!;
    const result = offer.roles[role];
    dialog.querySelector('.reshape-emblem')!.replaceChildren(factionCrest(offer.profile.faction));
    dialog.querySelector('#reshape-identity')!.textContent = `${this.name} · ${FACTION_NAMES[offer.profile.faction]}`;
    dialog.querySelector('#reshape-title span')!.textContent = CLASS_NAMES[role];
    dialog.querySelector('#reshape-gear')!.textContent = String(result.changes.length);
    dialog.querySelector('#reshape-runes')!.textContent = String(result.returned);
    dialog.querySelector('#reshape-waiting')!.textContent = String(result.waiting);
    dialog.querySelector<HTMLElement>('#reshape-overflow')!.hidden = !result.waiting;
    // 防止打开面板的连点直接确认不可撤销的职业选择。返回和关闭始终可用。
    this.accept.disabled = true;
    // 禁用期间按住、启用后松手也会触发 click。键盘和辅助技术激活时 detail 为 0。
    let pressedWhenEnabled = false;
    this.accept.onpointerdown = () => { pressedWhenEnabled = !this.accept.disabled; };
    this.accept.onclick = event => {
      if (!dialog.open || this.accept.disabled) return;
      if (event.detail > 0 && !pressedWhenEnabled) return;
      this.dismissConfirmation();
      if (this.offer === offer && this.profession.value === role) submit(selection);
    };
    dialog.showModal();
    this.enableConfirmTimer = setTimeout(() => {
      this.accept.disabled = false;
    }, RESHAPE_CONFIRM_DELAY_MS);
  }

  private dismissConfirmation(): void {
    clearTimeout(this.enableConfirmTimer);
    this.accept.onpointerdown = null;
    this.accept.onclick = null;
    if (this.confirmation.open) this.confirmation.close();
  }

  constructor(private readonly root: HTMLElement, private readonly assets: CharacterAssets) {
    const cancel = () => this.dismissConfirmation();
    this.confirmation.querySelector<HTMLButtonElement>('#reshape-back')!.onclick = cancel;
    this.confirmation.querySelector<HTMLButtonElement>('.panel-close')!.onclick = cancel;
    this.confirmation.oncancel = cancel;
    this.confirmation.onkeydown = event => {
      event.stopPropagation();
      if (event.repeat && (event.key === 'Enter' || event.key === ' ')) event.preventDefault();
    };
    const heading = element('h2');
    heading.textContent = '创建角色';
    const factions = element('div', 'avatar-factions');
    factions.setAttribute('role', 'group');
    factions.setAttribute('aria-label', '阵营');
    const factionChoices: CreationFactionChoice[] = ['random', ...FACTIONS];
    for (const faction of factionChoices) {
      const button = element('button');
      button.type = 'button';
      button.dataset.faction = faction;
      const title = element('strong');
      const identity = element('span', 'faction-identity');
      if (faction === 'random') {
        title.textContent = '随机';
        identity.append(title, uiText('faction-village', '进入游戏时随机选择阵营'));
        const mark = element('span', 'faction-random-mark');
        mark.setAttribute('aria-hidden', 'true');
        mark.textContent = '?';
        button.append(mark, identity);
      } else {
        title.textContent = FACTION_NAMES[faction];
        identity.append(title, uiText('faction-village', VILLAGE_NAMES[faction]));
        button.append(factionCrest(faction), identity, uiText('faction-oath', OATHS[faction]));
      }
      button.addEventListener('click', () => this.selectFaction(faction));
      this.factionButtons.set(faction, button);
      factions.append(button);
    }
    this.profession.setOptions(CHARACTER_CLASSES.map(value => ({
      value, label: CLASS_NAMES[value], note: CLASS_INFO[value].role, glyph: CLASS_INFO[value].symbol,
    })));
    this.profession.value = 'adventurer';
    this.model.setOptions(AVATAR_MODELS.filter(model => BODY_TYPES.some(body => bodyAvailable(model, body)))
      .map(value => ({ value, label: MODEL_NAMES[value], glyph: MODEL_NAMES[value].slice(0, 1) })));
    this.model.onChange = (value) => {
      const model = AVATAR_MODELS.find((id) => id === value);
      if (model) this.selectModel(model);
    };
    this.body.onChange = (value) => {
      const body = BODY_TYPES.find((type) => type === value);
      if (body) {
        this.appearance.body = body;
        this.appearance.hair = matchingHairstyle(this.appearance.model, body, this.appearance.hair);
        this.updateHairChoices();
      }
      this.updatePreview();
    };
    this.hair.onChange = (value) => {
      this.appearance.hair = value;
      this.updatePreview();
    };
    this.skin.onChange = skinTone => {
      this.appearance.skinTone = skinTone;
      this.updatePreview();
    };

    const options = element('div', 'avatar-options');
    const header = element('div', 'avatar-heading');
    const note = element('p', 'avatar-note');
    const identity = element('div', 'avatar-identity-row');

    this.profession.onChange = () => this.updatePreview();
    identity.append(this.model.element, this.body.element);
    header.append(heading, note);
    this.fields.append(factions, this.profession.element, this.info, identity, this.hair.element, this.skin.element);
    options.append(this.preview.surface, this.fields);
    this.root.append(header, options);
  }

  open(name: string, offer?: ReshapeOffer): void {
    this.dismissConfirmation();
    this.offer = offer;
    this.confirmedFaction = undefined;
    this.root.classList.toggle('reshaping', !!offer);
    this.root.querySelector('.avatar-note')!.textContent = offer
      ? '升级后可重新选择一次职业。保留等级、阵营、造型和进度。确认前请核对装备变化，试穿仅供预览。'
      : '确认后职业固定，造型可回本村修改。预览仅作展示，首次向导师接令可领取入门武器。';
    this.root.querySelector('h2')!.textContent = offer ? '角色重塑 · 选择职业' : '创建角色';
    if (offer) {
      this.faction = offer.profile.faction;
      this.appearance = { ...offer.profile.appearance, skinTone: skinToneFor(name, offer.profile.appearance) };
      this.profession.value = offer.profile.classId ?? 'adventurer';
    } else {
      this.faction = 'random';
      this.profession.value = 'adventurer';
    }
    this.setBusy(false);
    if (!offer && this.name !== name) this.appearance.skinTone = DEFAULT_CREATION_SKIN_TONE;
    this.name = name;
    this.skin.setValue(this.appearance.skinTone);
    this.root.hidden = false;
    this.selectFaction(this.faction);
    this.selectModel(this.appearance.model);
    this.fields.scrollTop = 0;
  }

  close(): void {
    this.dismissConfirmation();
    this.root.hidden = true;
    this.preview.hide();
  }

  setBusy(busy: boolean): void {
    for (const button of this.factionButtons.values()) button.disabled = busy || this.reshaping;
    this.profession.disabled = busy;
    this.model.disabled = this.body.disabled = this.hair.disabled = busy || this.reshaping;
    this.skin.setBusy(busy || this.reshaping);
  }

  private selectFaction(faction: CreationFactionChoice): void {
    if (this.faction !== faction) this.confirmedFaction = undefined;
    this.faction = faction;
    for (const [id, button] of this.factionButtons) button.setAttribute('aria-pressed', String(id === faction));
  }

  private selectModel(model: AvatarModel): void {
    const choices = BODY_TYPES.filter((body) => bodyAvailable(model, body));
    const body = choices.includes(this.appearance.body) ? this.appearance.body : choices[0];
    this.appearance = { ...this.appearance, model, body };
    this.appearance.hair = matchingHairstyle(model, body, this.appearance.hair);
    this.model.value = model;
    this.body.setOptions(choices.map(value => ({ value, label: BODY_TYPE_NAMES[value], figure: true })));
    this.body.value = body;
    this.updateHairChoices();
    this.updatePreview();
  }

  private updateHairChoices(): void {
    const names: Readonly<Record<string, string>> = AVATAR_HAIRSTYLES;
    const choices = availableHairstyles(this.appearance.model, this.appearance.body);
    this.hair.setOptions(choices.map(value => ({ value, label: names[value] ?? value })));
    this.hair.value = this.appearance.hair;
  }

  private updatePreview(): void {
    const id = this.profession.value as CharacterClass;
    const role = CLASS_INFO[id];
    const base = BASE_ATTRIBUTES[id];
    const hint = '力量增加生命上限，敏捷提高对怪普攻命中率' + (id === 'mage' ? '，智慧增加法力上限' : '');
    this.info.replaceChildren(uiText('profession-title', `${role.symbol} ${role.role} · 难度${role.difficulty}`),
      uiText('profession-style', role.style),
      uiText('profession-attributes', `力量 ${base.strength}　敏捷 ${base.dexterity}　智慧 ${base.intelligence}`),
      uiText('profession-style', hint + '。加点确认后无法重置。'));
    if (this.offer) {
      const result = this.offer.roles[id];
      const changes = element('details');
      changes.open = true;
      const label = element('summary');
      label.textContent = `装备调整 ${result.changes.length} 件 · 返还符文 ${result.returned} 枚`;
      changes.append(label);
      for (const c of result.changes) changes.append(uiText('profession-line',
        `${c.source} · ${ITEMS[c.item].name} → ${ITEMS[c.next].name}${c.level ? ' +' + c.level : ''}`));
      if (result.waiting) changes.append(uiText('profession-line', `背包或符文袋已满，${result.waiting} 件待领。腾出空间后重新登录领取。`));
      this.info.append(changes);
    }
    const detail = element('details');
    const summary = element('summary');
    summary.textContent = '技能与被动 · 查看职业成长';
    detail.append(summary);
    for (const skill of CLASS_SKILLS[id]) detail.append(uiText('profession-line',
      `${SKILLS[skill].level}级 · ${SKILLS[skill].name}　${SKILL_DESCRIPTIONS[skill]}`));
    for (const p of PASSIVES[id]) detail.append(uiText('profession-line', `${p.level}级 · ${p.name}（被动）　${p.text}`));
    const demo = element('button');
    demo.type = 'button'; demo.textContent = '预览动作';
    demo.onclick = () => this.preview.demonstrate(CLASS_SKILLS[id][0]);
    this.info.prepend(demo);
    this.info.append(detail);
    this.preview.setEquipment(creationPreviewEquipment(id, !!this.offer));
    this.preview.show(this.name, { ...this.appearance }, this.assets, {}, id);
  }
}
