import {
  BAG_SIZE,
  ENHANCE_MAX,
  RUNE_IDS,
  RUNE_RECIPES,
  ITEMS,
  QUALITY_NAMES,
  SLOT_NAMES,
  bagRoom,
  bagTotals,
  canEquip,
  canEquipClass,
  combatStats,
  enhanceChance,
  enhanceCost, enhanceBonuses, ingotCost,
  enhanceName,
  levelDamage,
  matchesEquipped,
  parseRuneId,
  runeCount,
  runeEffect,
  runeId,
  runeName,
  runeRollProblem,
  sameAffixes,
} from '@mmo/shared';
import type { Affix, AffixMap, Bag, BagStack, CharacterClass, EnhanceMap, Equipment, EquipSlot, GemId, ItemId, RunePouch } from '@mmo/shared';
import { SmithPanel } from './smithPanel';
import { equipmentPreview, type ItemTooltip } from './itemTooltip';
import { rankRequirement } from './militaryBadge';
import { itemAttributes, itemIcon, uiIcon, uiText } from './ui';

export type ForgePhase = 'idle' | 'confirming' | 'settling' | 'uncertain';
/** 服务器确认过的候选符文；没有候选时为 null。 */
export type RuneOffer = { offerId: number; recipe: string; candidates: readonly Affix[] };

function block(className: string, tag = 'div'): HTMLElement {
  const element = document.createElement(tag);
  element.className = className;
  return element;
}
function button(className: string, label: string, click: (event: MouseEvent) => void): HTMLButtonElement {
  const element = document.createElement('button');
  element.type = 'button';
  element.className = className;
  element.textContent = label;
  element.onclick = click;
  return element;
}
function percent(value: number): string {
  return `${Number((value * 100).toFixed(1))}%`;
}
const FORGE_SLOT_ORDER: readonly EquipSlot[] = ['mainHand', 'offHand', 'head', 'chest', 'hands', 'legs', 'feet'];
type ForgeScope = 'all' | 'equipped' | 'bag';
type ForgeItem = Pick<BagStack, 'item' | 'affixes' | 'gem'> & { enhance: number };
type WornEntry = ForgeItem & { kind: 'equipped'; slot: EquipSlot };
type ForgeEntry = WornEntry | (ForgeItem & { kind: 'bag'; index: number });
interface PendingUnequip extends WornEntry {
  origin: 'enhance' | 'gems';
  before: Set<number>;
  follow: boolean;
}

function sameGear(stack: BagStack | null, entry: ForgeItem): boolean {
  return stack?.item === entry.item && (stack.enhance ?? 0) === entry.enhance &&
    stack.gem === entry.gem && sameAffixes(stack.affixes, entry.affixes);
}

/** 铁匠四页共用提交等待状态。强化列表直接对应真实背包格。 */
export class EnhancePanel {
  readonly element = block('forge-panel game-panel', 'section');
  onClose: () => void = () => {};
  readonly smith = new SmithPanel();
  private readonly method = block('smith-colors forge-method');
  private mode: 'ingot' | 'gold' = 'gold';
  private readonly guarantee = uiText('forge-guarantee', '');
  onEnhance: (index: number, item: ItemId, target: number, mode: 'gold' | 'ingot') => void = () => {};
  onRollRunes: (recipe: string) => void = () => {};
  onChooseRune: (offerId: number, pick: number) => void = () => {};
  onBag: () => void = () => {};
  onUnequip: (slot: EquipSlot, item: ItemId) => void = () => {};
  private readonly wallet = uiText('forge-wallet-value', '0');
  private readonly levelText = uiText('forge-player-level', '');
  private readonly search = document.createElement('input');
  private readonly filterButtons = new Map<ForgeScope, HTMLButtonElement>();
  private readonly list = block('forge-list');
  private readonly detail = block('forge-detail');
  private readonly status = block('forge-status');
  private readonly cost = uiText('forge-cost', '');
  private readonly submit = this.createSubmit();
  private readonly back = button('forge-back', '‹ 装备列表', () => this.showList());
  private readonly pageTabs = new Map<'enhance' | 'runes' | 'smelt' | 'gems', HTMLButtonElement>();
  private readonly runePage = block('forge-runes');
  private readonly runeStatus = uiText('forge-status', '');
  private readonly runeOfferBox = block('forge-rune-offer');
  private readonly runePouchBox = block('forge-rune-pouch');
  private readonly runeRecipes = new Map<string, {
    button: HTMLButtonElement; level: HTMLElement; gold: HTMLElement;
    materials: { item: ItemId; count: number; row: HTMLElement; amount: HTMLElement }[];
  }>();
  private pouch: RunePouch = {};
  private offer: RuneOffer | null = null;
  private runePending = false;
  private runeMessage: { text: string; tone: string } | null = null;
  private renderedOfferId = -1;
  private renderedPouchKey = '';
  private readonly closeButton = button('panel-close', '', () => this.onClose());
  private bag: Bag = { gold: 0, slots: [] };
  private gear: Equipment = {};
  private affixes: AffixMap = {};
  private enhances: EnhanceMap = {};
  private weaponGem?: GemId;
  private classId?: CharacterClass;
  private level = 1;
  private rank?: number;
  private phase: ForgePhase = 'idle';
  private blocked = false;
  private result: { text: string; tone: string } | null = null;
  private selectedIndex: number | undefined;
  private selectedEquipped: EquipSlot | undefined;
  private scope: ForgeScope = 'all';
  private query = '';
  private unequipping?: PendingUnequip;
  private unequipTimer?: ReturnType<typeof setTimeout>;
  private opener: HTMLElement | null = null;
  private renderedSelection: string | undefined;

  constructor(private readonly tooltip: ItemTooltip) {
    this.element.hidden = true;
    this.element.dataset.page = 'list';
    this.element.setAttribute('role', 'dialog');
    this.element.setAttribute('aria-modal', 'true');
    this.element.setAttribute('aria-labelledby', 'forge-title');
    const header = block('forge-header');
    const emblem = block('forge-emblem');
    emblem.append(itemIcon('hammer_2'));
    const titles = block('forge-titles');
    const title = block('forge-title', 'h2');
    title.id = 'forge-title';
    title.textContent = '铁匠工坊';
    titles.append(uiText('forge-eyebrow', '冶炼 · 锻造与镶嵌'), title);
    const account = block('forge-account');
    const coins = block('forge-wallet');
    coins.append(itemIcon('gold'), this.wallet);
    account.append(this.levelText, coins);
    this.closeButton.setAttribute('aria-label', '关闭铁匠工坊');
    this.closeButton.append(uiIcon('close'));
    header.append(emblem, titles, account, this.closeButton);

    const workspace = block('forge-workspace');
    const sidebar = block('forge-sidebar');
    this.list.setAttribute('aria-label', '可强化的装备');
    const tools = block('forge-sidebar-tools');
    this.search.type = 'search';
    this.search.className = 'forge-search';
    this.search.placeholder = '查找装备名称';
    this.search.setAttribute('aria-label', '查找可强化装备');
    this.search.autocomplete = 'off';
    this.search.oninput = () => { this.query = this.search.value; this.filterChanged(); };
    tools.append(this.search);
    const filters = block('forge-filters');
    for (const [key, label] of [['all', '全部'], ['equipped', '已穿戴'], ['bag', '背包']] as const) {
      const filter = button('forge-filter', label, () => {
        if (this.scope === key) return;
        this.scope = key; this.renderFilters(); this.filterChanged();
      });
      this.filterButtons.set(key, filter);
      filters.append(filter);
    }
    tools.append(filters);
    sidebar.append(uiText('forge-section-title', '选择装备'), tools, this.list,
      uiText('forge-list-note', '按部位分组，已穿戴的装备排在前面。最高强化至 +10，失败不破碎。'));
    const right = block('forge-right');
    this.back.setAttribute('aria-label', '返回装备列表');
    const footer = block('forge-footer');
    this.status.setAttribute('role', 'status');
    this.status.setAttribute('aria-live', 'polite');
    const actions = block('forge-actions');
    const price = block('forge-price');
    price.append(uiText('forge-caption', '强化费用'), this.cost);
    actions.append(price, this.submit);
    for (const [key, text] of [['gold','金币强化'], ['ingot','锻铁锭保成']] as const) {
      this.method.append(button('forge-page-tab', text, () => {
        if (this.phase !== 'idle') return;
        this.mode = key; this.result = null;
        this.renderDetail();
      }));
    }
    footer.append(this.method, this.status, actions, this.guarantee);
    right.append(this.back, this.detail, footer);

    const pages = block('forge-pages');
    pages.setAttribute('aria-label', '铁匠工坊页面');
    for (const [key, label] of [['smelt', '冶炼'], ['enhance', '强化'], ['gems','宝石'], ['runes', '符文']] as const) {
      const tab = button('forge-page-tab', label, () => this.showPage(key));
      pages.append(tab);
      this.pageTabs.set(key, tab);
    }
    this.buildRunes();

    workspace.append(sidebar, right, this.runePage, this.smith.element);
    this.element.append(header, pages, workspace);
    this.element.addEventListener('keydown', event => this.keydown(event));
    this.smith.onUnequip = (slot, item) => this.requestUnequip(slot, item, 'gems');
  }

  /** 符文页节点只创建一次，库存与候选变化只改文字和可用状态。 */
  private buildRunes(): void {
    const recipes = block('forge-rune-recipes');
    for (const recipe of RUNE_RECIPES) {
      const card = block('forge-rune-recipe');
      const head = block('forge-rune-recipe-head');
      const level = uiText('forge-level-need', '');
      head.append(uiText('forge-section-title', recipe.name), level);
      const cost = block('forge-requirements');
      const materials: { item: ItemId; count: number; row: HTMLElement; amount: HTMLElement }[] = [];
      for (const { item, count } of recipe.materials) {
        const row = block('forge-material');
        const art = block('forge-material-icon');
        art.append(itemIcon(item));
        this.tooltip.bind(art, () => ({ item }));
        art.setAttribute('aria-label', ITEMS[item].name);
        const amount = uiText('forge-material-amount', '');
        row.append(art, uiText('forge-material-name', ITEMS[item].name), amount);
        cost.append(row);
        materials.push({ item, count, row, amount });
      }
      const gold = uiText('forge-gold-need', '');
      cost.append(gold);
      const roll = button('forge-submit', '刻符文', () => this.rollRunes(recipe.id));
      card.append(head, uiText('forge-rune-recipe-note', recipe.description), cost, roll);
      recipes.append(card);
      this.runeRecipes.set(recipe.id, { button: roll, level, gold, materials });
    }
    this.runeStatus.setAttribute('role', 'status');
    this.runeStatus.setAttribute('aria-live', 'polite');
    this.runePage.append(
      uiText('forge-runes-intro', '刻符文：按配方付一次材料，刻出三个候选，三选一存进符文袋。重新刻会作废当前候选，材料不退。符文袋不占背包格子，镶嵌与拆卸在背包里免费完成。'),
      this.runeStatus, recipes, this.runeOfferBox, this.runePouchBox,
    );
  }

  get open(): boolean { return !this.element.hidden; }
  show(classId: CharacterClass): void {
    if (this.open) return;
    if (this.classId !== classId) {
      this.classId = classId;
      this.clearSelection();
    }
    this.scope = 'all';
    this.query = '';
    this.search.value = '';
    this.opener = document.activeElement instanceof HTMLElement ? document.activeElement : null;
    this.element.hidden = false;
    this.render();
    this.closeButton.focus({ preventScroll: true });
  }
  hide(): void {
    if (!this.open) return;
    if (this.unequipping) this.unequipping.follow = false;
    this.tooltip.hide();
    this.element.hidden = true;
    if (this.opener?.isConnected) this.opener.focus({ preventScroll: true });
  }
  inventory(bag: Bag, gear: Equipment, enhances: EnhanceMap = {}, weaponGem?: GemId, affixes: AffixMap = {}): void {
    const selected = this.selectedEntry();
    const pending = this.unequipping;
    this.bag = bag;
    this.gear = gear;
    this.enhances = enhances;
    this.weaponGem = weaponGem;
    this.affixes = affixes;
    this.renderedSelection = undefined;
    if (pending && !matchesEquipped(gear, affixes, enhances, pending, { gem: weaponGem })) {
      this.finishUnequip(pending);
    }
    if (selected?.kind === 'bag' && this.stackAt(selected.index)?.item !== selected.item) this.clearSelection();
    if (selected?.kind === 'equipped' && this.selectedEquipped &&
        !matchesEquipped(gear, affixes, enhances, selected, { gem: weaponGem })) this.clearSelection();
    if (this.open) this.render();
  }

  private finishUnequip(pending: PendingUnequip): void {
    this.unequipping = undefined;
    clearTimeout(this.unequipTimer);
    // 同一位置将出现付费强化或镶嵌按钮。回包快于第二击时也要吞掉这一轮连点。
    this.unequipTimer = setTimeout(() => {
      this.unequipTimer = undefined;
      if (this.open) this.render();
    }, 500);
    const gems = pending.origin === 'gems';
    if (gems) this.smith.feedback('', true);
    if (!pending.follow || this.gear[pending.slot] || this.element.dataset.page !== (gems ? 'gems' : 'detail')) return;
    // 只接续唯一新增的同属性装备，不能回退到之前就在行囊里的同款。
    const moved: number[] = [];
    this.bag.slots.forEach((stack, index) => {
      if (!pending.before.has(index) && sameGear(stack, pending)) moved.push(index);
    });
    if (moved.length !== 1) return;
    if (gems) {
      if (this.smith.isEquippedSelected(pending.slot, pending.item)) this.smith.selectBag(moved[0]);
    } else if (this.selectedEquipped === pending.slot) {
      this.selectedEquipped = undefined;
      this.selectedIndex = moved[0];
      if (this.scope === 'equipped') this.scope = 'bag';
      this.result = null;
    }
  }
  progression(level: number, rank?: number): void {
    if (this.level === level && this.rank === rank) return;
    this.level = level;
    this.rank = rank;
    if (this.open) this.render();
  }
  activity(phase: ForgePhase, blocked: boolean): void {
    if (this.phase === phase && this.blocked === blocked) return;
    this.phase = phase;
    this.blocked = blocked;
    if (this.open) this.render();
  }
  feedback(text: string, success: boolean): void {
    this.result = { text, tone: success ? 'success' : 'error' };
    if (this.open) this.render();
  }
  private showList(): void {
    if (this.unequipping) this.unequipping.follow = false;
    this.tooltip.hide();
    this.element.dataset.page = 'list';
    this.list.querySelector<HTMLElement>('.forge-recipe[aria-pressed="true"]')?.focus({ preventScroll: true });
  }
  private clearSelection(): void {
    this.selectedIndex = undefined;
    this.selectedEquipped = undefined;
    this.renderedSelection = undefined;
    this.result = null;
    if (this.element.dataset.page === 'detail') this.element.dataset.page = 'list';
  }
  // 强化使用背包原格。职业限制与服务器一致，穿戴等级和军衔只用于提醒。
  private stackAt(index: number) {
    const stack = this.bag.slots[index];
    return stack && this.classId && canEquipClass(this.classId, stack.item) ? stack : undefined;
  }
  private entryFor(slot: EquipSlot): WornEntry | undefined {
    const item = this.gear[slot];
    if (!item || !ITEMS[item].slot || !this.classId || !canEquipClass(this.classId, item)) return;
    return { kind: 'equipped', slot, item, enhance: this.enhances[slot] ?? 0,
      affixes: this.affixes[slot], gem: slot === 'mainHand' ? this.weaponGem : undefined };
  }
  private bagEntry(index: number): ForgeEntry | undefined {
    const stack = this.stackAt(index);
    if (!stack) return;
    return { kind: 'bag', index, item: stack.item, enhance: stack.enhance ?? 0,
      gem: stack.gem, affixes: stack.affixes };
  }
  private selectedEntry(): ForgeEntry | undefined {
    if (this.selectedEquipped) return this.entryFor(this.selectedEquipped);
    if (this.selectedIndex !== undefined) return this.bagEntry(this.selectedIndex);
  }
  private select(index: number): void {
    if (!this.stackAt(index)) return;
    if (this.unequipping) this.unequipping.follow = false;
    this.selectedIndex = index;
    this.selectedEquipped = undefined;
    this.result = null;
    this.element.dataset.page = 'detail';
    this.render();
    if (this.back.getClientRects().length) this.back.focus({ preventScroll: true });
  }
  private selectEquipped(slot: EquipSlot): void {
    if (!this.entryFor(slot)) return;
    if (this.unequipping && this.selectedEquipped !== slot) this.unequipping.follow = false;
    this.selectedEquipped = slot;
    this.selectedIndex = undefined;
    this.result = null;
    this.element.dataset.page = 'detail';
    this.render();
    if (this.back.getClientRects().length) this.back.focus({ preventScroll: true });
  }
  private createSubmit(): HTMLButtonElement {
    // 按住禁用按钮，等回包保护结束后再松开也可能触发 click。键盘激活的 detail 为 0。
    let readyOnPress = false;
    const submit = button('forge-submit', '强化装备', event => {
      const ready = event.detail === 0 || readyOnPress;
      readyOnPress = false;
      if (ready && !submit.disabled) this.primary();
    });
    submit.onpointerdown = () => { readyOnPress = !submit.disabled; };
    return submit;
  }
  private primary(): void {
    if (this.selectedEquipped) {
      const item = this.gear[this.selectedEquipped];
      if (item) this.requestUnequip(this.selectedEquipped, item, 'enhance');
      return;
    }
    this.enhance();
  }
  private get busy(): boolean {
    return this.phase !== 'idle' || this.blocked || this.runePending || this.unequipTimer !== undefined;
  }
  private requestUnequip(slot: EquipSlot, item: ItemId, origin: 'enhance' | 'gems'): void {
    if (this.busy) return;
    const entry = this.entryFor(slot);
    if (!entry || entry.item !== item) return;
    if (bagRoom(this.bag, item, entry.enhance) <= 0) {
      if (origin === 'gems') this.smith.feedback('行囊已满，请先腾出一格再卸下武器。', false);
      else this.feedback('行囊已满，请先腾出一格再卸下装备。', false);
      return;
    }
    const before = new Set<number>();
    this.bag.slots.forEach((stack, index) => { if (sameGear(stack, entry)) before.add(index); });
    const pending: PendingUnequip = { ...entry, origin, before, follow: true };
    this.unequipping = pending;
    this.result = null;
    if (origin === 'gems') this.smith.feedback('正在卸下装备，请稍候…', true);
    this.unequipTimer = setTimeout(() => {
      this.unequipTimer = undefined;
      this.unequipping = undefined;
      const text = '卸下没有完成，请确认行囊有空位并保持站定。';
      if (origin === 'gems') this.smith.feedback(pending.follow ? text : '', false);
      else if (pending.follow) this.result = { text, tone: 'error' };
      if (this.open) this.render();
    }, 4000);
    this.onUnequip(slot, item);
    if (this.open) this.render();
  }
  private enhance(): void {
    if (this.busy || this.selectedIndex === undefined) return;
    const stack = this.stackAt(this.selectedIndex);
    if (!stack) return;
    const target = (stack.enhance ?? 0) + 1;
    if (target > ENHANCE_MAX) return;
    if (this.mode === 'ingot') {
      const cost = ingotCost(stack.item, target);
      if (!cost || (bagTotals(this.bag).forge_ingot ?? 0) < cost) return;
    } else if (this.bag.gold < enhanceCost(stack.item, target)) return;
    this.result = null;
    this.onEnhance(this.selectedIndex, stack.item, target, this.mode);
  }
  private showPage(page: 'enhance' | 'runes' | 'smelt' | 'gems'): void {
    if (this.unequipping) this.unequipping.follow = false;
    this.tooltip.hide();
    this.element.dataset.page = page === 'enhance' ? 'list' : page;
    this.render();
  }
  private rollRunes(recipe: string): void {
    if (this.busy) return;
    if (runeRollProblem(this.bag, this.level, recipe)) return;
    this.runeMessage = null;
    this.onRollRunes(recipe);
  }
  private chooseRune(pick: number): void {
    if (this.busy || !this.offer) return;
    this.runeMessage = null;
    this.onChooseRune(this.offer.offerId, pick);
  }
  runes(pouch: RunePouch, offer: RuneOffer | null, pending: boolean): void {
    this.pouch = pouch;
    this.offer = offer;
    this.runePending = pending;
    if (this.open) this.renderRunes();
  }
  runeFeedback(text: string, success: boolean): void {
    this.runeMessage = { text, tone: success ? 'success' : 'error' };
    if (this.open) this.renderRunes();
  }
  private renderRunes(): void {
    const busy = this.busy;
    const totals = bagTotals(this.bag);
    for (const recipe of RUNE_RECIPES) {
      const row = this.runeRecipes.get(recipe.id)!;
      const problem = runeRollProblem(this.bag, this.level, recipe.id);
      row.level.textContent = `等级 ${this.level} / ${recipe.level}${this.level < recipe.level ? ' · 等级不足' : ' · 已满足'}`;
      row.level.dataset.missing = String(this.level < recipe.level);
      row.gold.textContent = `${this.bag.gold} / ${recipe.gold} 金币${this.bag.gold < recipe.gold ? ` · 缺 ${recipe.gold - this.bag.gold}` : ' · 已备齐'}`;
      row.gold.dataset.missing = String(this.bag.gold < recipe.gold);
      for (const material of row.materials) {
        const owned = totals[material.item] ?? 0;
        material.amount.textContent = `${owned} / ${material.count}`;
        material.row.dataset.missing = String(owned < material.count);
      }
      row.button.disabled = busy || !!problem;
      row.button.textContent = this.runePending ? '正在刻…'
        : problem === 'level' ? '等级不足' : problem === 'gold' ? '金币不足'
        : problem === 'materials' ? '材料不足' : '刻符文';
    }
    const offerId = this.offer?.offerId ?? 0;
    if (offerId !== this.renderedOfferId) {
      this.renderedOfferId = offerId;
      this.runeOfferBox.replaceChildren();
      if (this.offer) {
        const list = block('forge-rune-candidates');
        this.offer.candidates.forEach((affix, pick) => {
          const card = block('forge-rune-candidate');
          card.append(uiText('rune-name', runeName(affix)), uiText('rune-effect', runeEffect(affix)));
          card.append(button('armory-action primary', '保存', () => this.chooseRune(pick)));
          list.append(card);
        });
        this.runeOfferBox.append(uiText('forge-section-title', '本次刻出的候选 · 三选一'), list,
          uiText('forge-list-note', '保存一枚后其余作废；重新刻会作废当前候选，材料不退。'));
      } else {
        this.runeOfferBox.append(uiText('detail-note', '还没有候选：在上方选一个配方刻一次。'));
      }
    }
    for (const keep of this.runeOfferBox.querySelectorAll('button')) keep.disabled = busy;
    const owned = RUNE_IDS.map((id) => parseRuneId(id)!).filter((affix) => runeCount(this.pouch, affix) > 0);
    const pouchKey = owned.map((affix) => `${runeId(affix)}:${runeCount(this.pouch, affix)}`).join(',');
    if (pouchKey !== this.renderedPouchKey) {
      this.renderedPouchKey = pouchKey;
      this.runePouchBox.replaceChildren(uiText('forge-section-title', '符文袋'));
      if (!owned.length) this.runePouchBox.append(uiText('detail-note', '符文袋是空的。'));
      else {
        const list = block('forge-rune-pouch-list');
        for (const affix of owned)
          list.append(uiText('rune-chip', `${runeName(affix)} · ${runeEffect(affix)} ×${runeCount(this.pouch, affix)}`));
        this.runePouchBox.append(list,
          uiText('forge-list-note', '在背包里选中一件装备即可镶嵌或拆卸，镶嵌免费、随时可换。'));
      }
    }
    const message = this.runeMessage?.text
      ?? (this.runePending ? '正在等待铁匠刻出候选，请勿重复操作。'
        : this.offer ? '选一枚保存进符文袋，或重新刻一次。' : '选择一个配方开始刻符文。');
    if (this.runeStatus.textContent !== message) this.runeStatus.textContent = message;
    this.runeStatus.dataset.tone = this.runeMessage?.tone ?? (this.runePending ? 'pending' : 'muted');
  }

  private render(): void {
    const page = this.element.dataset.page ?? 'list';
    const onRunes = page === 'runes';
    const work = page === 'smelt' || page === 'gems';
    if (work) {
      this.smith.render(page, {
        bag: this.bag, role: this.classId!, busy: this.busy,
        gear: this.gear, enhances: this.enhances, affixes: this.affixes, equippedGem: this.weaponGem,
        unequipping: !!this.unequipping,
      });
    }
    for (const [key, tab] of this.pageTabs) tab.setAttribute('aria-pressed', String(key === (onRunes || work ? page : 'enhance')));
    this.renderRunes();
    this.renderFilters();
    this.wallet.textContent = this.bag.gold.toLocaleString('zh-CN');
    this.levelText.textContent = `角色等级 ${this.level}`;
    this.renderList();
    if (!onRunes && !work) this.renderDetail();
    else this.renderedSelection = undefined;
  }

  private renderFilters(): void {
    for (const [key, button] of this.filterButtons) button.setAttribute('aria-pressed', String(key === this.scope));
  }

  private entries(): ForgeEntry[] {
    if (!this.classId) return [];
    const entries: ForgeEntry[] = [];
    for (const slot of FORGE_SLOT_ORDER) {
      const entry = this.entryFor(slot);
      if (entry) entries.push(entry);
    }
    for (let index = 0; index < BAG_SIZE; index++) {
      const entry = this.bagEntry(index);
      if (entry) entries.push(entry);
    }
    return entries;
  }

  private matchesFilter(entry: ForgeEntry): boolean {
    if (this.scope !== 'all' && entry.kind !== this.scope) return false;
    const query = this.query.trim().toLowerCase();
    if (!query) return true;
    const def = ITEMS[entry.item];
    return (def.name + ' ' + SLOT_NAMES[def.slot!]).toLowerCase().includes(query);
  }
  private filterChanged(): void {
    const selected = this.selectedEntry();
    if (selected && !this.matchesFilter(selected)) {
      this.clearSelection();
      this.tooltip.hide();
      this.renderDetail();
    }
    this.renderList();
  }
  private groupedEntries(): Map<EquipSlot, ForgeEntry[]> {
    const groups = new Map<EquipSlot, ForgeEntry[]>();
    for (const entry of this.entries()) {
      if (!this.matchesFilter(entry)) continue;
      const slot = ITEMS[entry.item].slot!;
      const list = groups.get(slot) ?? [];
      list.push(entry);
      groups.set(slot, list);
    }
    for (const list of groups.values()) {
      list.sort((a, b) => {
        if (a.kind !== b.kind) return a.kind === 'equipped' ? -1 : 1;
        if (a.enhance !== b.enhance) return b.enhance - a.enhance;
        if (a.kind === 'bag' && b.kind === 'bag') return a.index - b.index;
        return 0;
      });
    }
    const ordered = new Map<EquipSlot, ForgeEntry[]>();
    for (const slot of FORGE_SLOT_ORDER) {
      const list = groups.get(slot);
      if (list?.length) ordered.set(slot, list);
    }
    return ordered;
  }

  private entryPressed(entry: ForgeEntry): boolean {
    return entry.kind === 'equipped'
      ? this.selectedEquipped === entry.slot
      : this.selectedIndex === entry.index;
  }

  private renderList(): void {
    const scroll = this.list.scrollTop;
    const groups = this.groupedEntries();
    this.list.replaceChildren();
    if (!groups.size) {
      const query = this.query.trim();
      this.list.append(uiText('forge-list-note', query ? `没有找到“${query}”`
        : this.scope === 'equipped' ? '身上没有可强化的本职业装备。'
        : this.scope === 'bag' ? '行囊里没有适合当前职业的装备。'
        : '没有适合当前职业的装备。'));
      this.list.scrollTop = 0;
      return;
    }
    for (const [slot, entries] of groups) {
      const group = block('forge-slot-group');
      const head = block('forge-slot-head');
      head.append(uiText('forge-slot-name', SLOT_NAMES[slot]), uiText('forge-slot-count', String(entries.length)));
      group.append(head);
      for (const entry of entries) {
        const def = ITEMS[entry.item];
        const row = button('forge-recipe', '', () => {
          if (entry.kind === 'equipped') this.selectEquipped(entry.slot);
          else this.select(entry.index);
        });
        row.dataset.kind = entry.kind;
        row.dataset.slot = slot;
        if (entry.kind === 'bag') row.dataset.index = String(entry.index);
        row.dataset.recipe = entry.kind === 'bag' ? String(entry.index) : entry.slot;
        row.dataset.ready = String(entry.enhance < ENHANCE_MAX);
        row.setAttribute('aria-pressed', String(this.entryPressed(entry)));
        const icon = block('forge-recipe-icon');
        icon.dataset.quality = def.quality;
        icon.append(itemIcon(entry.item));
        const content = block('forge-recipe-copy');
        const nameRow = block('forge-recipe-name-row');
        const name = uiText('forge-recipe-name', enhanceName(def.name, entry.enhance));
        const tag = uiText('forge-equip-tag', entry.kind === 'equipped' ? '已穿戴' : '背包');
        tag.dataset.kind = entry.kind;
        nameRow.append(name, tag);
        const requirement = uiText('forge-recipe-level', '');
        const requirements = [SLOT_NAMES[def.slot!]];
        if (def.requiredLevel !== undefined) requirements.push(`${def.requiredLevel} 级穿戴`);
        if (def.set) requirements.push((def.requiredLevel === undefined ? '穿戴' : '') + rankRequirement(entry.item, this.rank));
        if (entry.gem) requirements.push(ITEMS[entry.gem].name);
        requirement.textContent = requirements.join(' · ');
        requirement.classList.toggle('level-warning', !canEquip(this.classId!, this.level, entry.item, this.rank));
        const state = uiText('forge-recipe-state', '');
        const target = entry.enhance + 1;
        state.textContent = target > ENHANCE_MAX ? '已满 +10' : def.weapon
          ? `金币 ${percent(enhanceChance(target))} · 保成 ${ingotCost(entry.item, target)} 锭`
          : `下次成功率 ${percent(enhanceChance(target))}`;
        content.append(nameRow, requirement, state);
        row.append(icon, content, uiText('forge-recipe-arrow', '›'));
        group.append(row);
      }
      this.list.append(group);
    }
    this.list.scrollTop = scroll;
  }

  private renderDetail(): void {
    const entry = this.selectedEntry();
    if (!entry) {
      this.renderedSelection = undefined;
      this.detail.replaceChildren(uiText('detail-note', '从左侧选择一件装备开始强化，已穿戴的装备也可以直接选。'));
      this.method.hidden = true; this.guarantee.textContent = '';
      this.cost.textContent = '—';
      this.status.textContent = '';
      this.status.dataset.tone = 'muted';
      this.submit.textContent = '强化装备';
      this.submit.disabled = true;
      this.element.setAttribute('aria-busy', 'false');
      return;
    }
    const item = entry.item;
    const def = ITEMS[item];
    const from = entry.enhance;
    const target = Math.min(ENHANCE_MAX, from + 1);
    const atMax = from >= ENHANCE_MAX;
    const equipped = entry.kind === 'equipped';
    const gold = atMax ? 0 : enhanceCost(item, target);
    if (!def.weapon) this.mode = 'gold';
    const material = this.mode === 'ingot';
    this.method.hidden = !def.weapon || atMax;
    Array.from(this.method.children).forEach((el, i) => el.setAttribute('aria-pressed', String(i === Number(material))));
    const required = material ? ingotCost(item, target) : gold;
    const have = material ? bagTotals(this.bag).forge_ingot ?? 0 : this.bag.gold;
    const currency = material ? '锻铁锭' : '金币';
    const chance = atMax ? 0 : material ? 1 : enhanceChance(target);
    this.guarantee.textContent = atMax ? '' : material ? '锻铁锭保成 · 仅消耗锻铁锭' :
      target === 1 ? '首次强化必定成功' : '金币强化失败时有 50% 概率降 1 级，装备不会破碎。';
    const pending = equipped && this.unequipping?.slot === entry.slot;
    const room = !equipped || bagRoom(this.bag, item, from) > 0;
    const selectionKey = equipped ? `equipped:${entry.slot}` : `bag:${entry.index}`;
    // inventory() 已使旧的装备预览失效，按钮等待状态不需要重建卡片。
    const key = [selectionKey, this.mode, this.level, pending].join(':');
    if (this.renderedSelection !== key) {
      this.renderedSelection = key;
      this.tooltip.hide();
      const hero = block('forge-hero');
      const card = (level: number, label: string): HTMLElement => {
        const node = block('forge-item-card');
        node.dataset.quality = def.quality;
        const art = block('forge-item-art');
        art.append(itemIcon(item));
        this.tooltip.bind(art, () => ({ item, enhance: level, gem: entry.gem, affixes: entry.affixes,
          equipped: equipped && level === from }));
        art.setAttribute('aria-label', enhanceName(def.name, level));
        node.append(uiText('forge-caption', label), art,
          uiText('forge-item-name', enhanceName(def.name, level)), uiText('forge-quality', QUALITY_NAMES[def.quality]));
        return node;
      };
      hero.append(card(from, '当前'), uiText('forge-upgrade-arrow', '›'), card(target, atMax ? '已满级' : '强化后'));
      const preview = equipmentPreview(this.gear, this.affixes, this.enhances, entry, this.weaponGem);
      const before = combatStats(preview.equipment, preview.affixes, preview.enhances, this.classId, this.level);
      const afterEnhance = { ...preview.enhances, [def.slot!]: target };
      const after = combatStats(preview.equipment, preview.affixes, afterEnhance, this.classId, this.level);
      const stats = block('forge-comparison');
      const fixed: { label: string; value: string }[] = itemAttributes(item);
      if (entry.gem) fixed.push({ label: '宝石孔', value: ITEMS[entry.gem].name });
      for (const affix of entry.affixes ?? []) fixed.push({ label: '词条', value: runeEffect(affix) });
      for (const { label, value } of fixed) {
        const row = block('forge-stat');
        row.append(uiText('', label), uiText('forge-stat-values', value), uiText('forge-stat-delta', '不变'));
        stats.append(row);
      }
      for (const [label, a, b, unit, lower] of [
        ['武器加伤', def.weapon ? enhanceBonuses(from).damage * 100 : 0, def.weapon ? enhanceBonuses(target).damage * 100 : 0, '%', false],
        ['攻击', levelDamage(before.damage, this.level), levelDamage(after.damage, this.level), '', false],
        ['攻击间隔', before.interval / 1000, after.interval / 1000, '秒', true],
        ['护甲', before.armor, after.armor, '', false],
        ['法术伤害', before.mage.spellPower * 100, after.mage.spellPower * 100, '%', false],
        ['法力回复', before.mage.manaRegen, after.mage.manaRegen, '/秒', false],
      ] as const) {
        if (!a && !b) continue;
        const delta = Number((b - a).toFixed(2));
        const row = block('forge-stat');
        row.append(uiText('', label), uiText('forge-stat-values', `${Number(a.toFixed(2))}${unit} → ${Number(b.toFixed(2))}${unit}`),
          uiText('forge-stat-delta', delta === 0 ? '不变' : `${delta > 0 ? '+' : ''}${delta}${unit}`));
        row.dataset.improved = String(lower ? delta < 0 : delta > 0);
        stats.append(row);
      }
      const requirements = block('forge-requirements');
      const head = block('forge-requirements-head');
      const stateTag = uiText('forge-equip-tag', equipped ? '已穿戴' : '行囊');
      stateTag.dataset.kind = entry.kind;
      head.append(uiText('forge-section-title', '强化信息'), stateTag);
      const levelNeed = uiText('forge-level-need', `目标强化 +${target} / +${ENHANCE_MAX}`);
      const chanceNeed = uiText('forge-gold-need', atMax ? '已经强化到 +10。' : `成功率 ${percent(chance)}${material ? ' · 必定成功' : target > 1 ? ` · 失败 50% 降 1 级、50% 保持` : ' · +0 失败保持'}`);
      const goldNeed = uiText('forge-gold-need', atMax ? '' : `${have} / ${required} ${currency}${have < required ? ` · 缺 ${required - have}` : ' · 已备齐'}`);
      goldNeed.dataset.missing = String(!atMax && have < required);
      requirements.append(head, levelNeed, chanceNeed, goldNeed);
      if (equipped) {
        const note = pending ? '正在卸下装备，请稍候…'
          : !room ? '这件装备正穿戴在身上，但行囊已满。请先腾出一格，再卸下强化。'
          : '这件装备正穿戴在身上。点击下方「卸下并继续强化」，会自动卸下并选中它。';
        requirements.append(uiText('forge-equip-note', note));
        if (!room && !pending) requirements.append(button('forge-secondary', '打开背包整理', () => this.onBag()));
      }
      this.detail.replaceChildren(hero, stats, requirements);
    }
    this.cost.textContent = atMax ? '已满级' : `${required} ${currency}`;
    const busy = this.busy;
    if (equipped) {
      this.submit.disabled = busy || atMax || !room;
      this.submit.textContent = pending ? '正在卸下…'
        : busy ? '请稍候…' : atMax ? '已强化到 +10' : !room ? '行囊已满' : '卸下并继续强化';
    } else {
      this.submit.disabled = busy || atMax || have < required;
      this.submit.textContent = this.phase === 'confirming' ? '正在确认…'
        : this.phase === 'settling' ? '正在强化…' : this.phase === 'uncertain' ? '等待确认…'
        : this.blocked ? '请稍候…' : atMax ? '已强化到 +10' : material ? '保成强化' : '金币强化';
    }
    const message = pending ? '正在卸下装备，请稍候…'
      : this.phase === 'confirming' ? '正在等待铁匠确认，请勿重复操作。'
      : this.phase === 'settling' ? '正在结算费用与强化结果，请稍候。'
      : this.phase === 'uncertain' ? '确认时间较长，请等待服务器结果；不会自动重复提交。'
      : this.result?.text ?? (this.blocked ? '请先结束当前交互。'
        : atMax ? '已经强化到 +10，无需继续强化。'
        : equipped ? (!room ? '行囊已满，腾出一格后才能卸下装备。'
          : `已穿戴 · 成功率 ${percent(chance)} · 卸下后再确认强化`)
        : have < required ? `${currency}不足，还差 ${required - have}。`
        : material ? `必定成功 · 持有 ${have} 锭 · 保留符文和宝石`
        : `本次成功率 ${percent(chance)}。失败会按概率降 1 级或保持，不会破碎。`);
    if (this.status.textContent !== message) this.status.textContent = message;
    const tone = busy || pending ? 'pending' : this.result?.tone ?? (atMax ? 'muted' : equipped && !room ? 'error' : 'ready');
    this.status.dataset.tone = tone;
    this.element.setAttribute('aria-busy', String(busy || pending));
  }

  private keydown(event: KeyboardEvent): void {
    if (event.key === 'Escape') {
      event.preventDefault(); event.stopPropagation(); this.onClose();
    } else if (event.key === 'Tab') {
      const nodes = [...this.element.querySelectorAll<HTMLElement>('button:not(:disabled), input:not(:disabled), [tabindex="0"]')]
        .filter(e => e.getClientRects().length);
      const index = nodes.indexOf(document.activeElement as HTMLElement);
      if (event.shiftKey ? index <= 0 : index === nodes.length - 1) {
        event.preventDefault(); nodes[event.shiftKey ? nodes.length - 1 : 0]?.focus();
      }
    }
    event.stopPropagation();
  }
}
