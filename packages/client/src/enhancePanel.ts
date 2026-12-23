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
  equipmentWithItem,
  levelDamage,
  parseRuneId,
  runeCount,
  runeEffect,
  runeId,
  runeName,
  runeRollProblem,
} from '@mmo/shared';
import type { Affix, Bag, CharacterClass, EnhanceMap, Equipment, EquipSlot, GemId, ItemId, RunePouch } from '@mmo/shared';
import { SmithPanel } from './smithPanel';
import type { ItemTooltip } from './itemTooltip';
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
function button(className: string, label: string, click: () => void): HTMLButtonElement {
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
type ForgeEntry =
  | { kind: 'equipped'; slot: EquipSlot; item: ItemId; enhance: number; gem?: GemId }
  | { kind: 'bag'; index: number; item: ItemId; count: number; enhance: number; gem?: GemId };
interface PendingUnequip {
  slot: EquipSlot;
  item: ItemId;
  enhance: number;
  origin: 'enhance' | 'gems';
  token: number;
  before: ({ item: ItemId; enhance: number; count: number } | null)[];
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
  private readonly submit = button('forge-submit', '强化装备', () => this.primary());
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
  private unequipToken = 0;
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
    this.search.oninput = () => { this.query = this.search.value; this.renderList(); };
    tools.append(this.search);
    const filters = block('forge-filters');
    for (const [key, label] of [['all', '全部'], ['equipped', '已穿戴'], ['bag', '背包']] as const) {
      const filter = button('forge-filter', label, () => {
        if (this.scope === key) return;
        this.scope = key; this.renderFilters(); this.renderList();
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
    this.unequipping = undefined;
    this.opener = document.activeElement instanceof HTMLElement ? document.activeElement : null;
    this.element.hidden = false;
    this.render();
    this.closeButton.focus({ preventScroll: true });
  }
  hide(): void {
    if (!this.open) return;
    this.tooltip.hide();
    this.element.hidden = true;
    if (this.opener?.isConnected) this.opener.focus({ preventScroll: true });
  }
  inventory(bag: Bag, gear: Equipment, enhances: EnhanceMap = {}, weaponGem?: GemId): void {
    const selected = this.selectedIndex;
    const original = selected === undefined ? undefined : this.bag.slots[selected]?.item;
    const pending = this.unequipping;
    const gemsSelected = pending?.origin === 'gems' ? this.smith.isEquippedSelected(pending.slot, pending.item) : false;
    this.bag = bag;
    this.gear = gear;
    this.enhances = enhances;
    this.weaponGem = weaponGem;
    this.renderedSelection = undefined;
    let unequipped = false;
    if (pending && gear[pending.slot] !== pending.item) {
      const moved = this.findUnequipped(pending, bag);
      this.unequipping = undefined;
      if (moved !== undefined) {
        unequipped = true;
        this.result = null;
        const stillSelected = pending.origin === 'gems'
          ? gemsSelected
          : this.selectedEquipped === pending.slot;
        if (pending.origin === 'gems') {
          this.smith.feedback('', true);
          if (stillSelected) this.smith.selectBag(moved);
        } else if (stillSelected) {
          this.selectedIndex = moved;
          this.selectedEquipped = undefined;
          this.element.dataset.page = 'detail';
        }
      }
    }
    if (selected !== undefined && this.stackAt(selected)?.item !== original) this.clearSelection();
    if (this.selectedEquipped && !this.entryFor(this.selectedEquipped)) {
      if (unequipped && this.selectedIndex !== undefined) this.selectedEquipped = undefined;
      else if (!this.unequipping) this.clearSelection();
    }
    if (this.open) this.render();
  }
  private findUnequipped(pending: PendingUnequip, bag: Bag): number | undefined {
    for (let index = 0; index < bag.slots.length; index++) {
      const stack = bag.slots[index];
      if (!stack || stack.item !== pending.item || (stack.enhance ?? 0) !== pending.enhance) continue;
      const before = pending.before[index];
      if (!before || before.item !== stack.item || before.enhance !== pending.enhance || before.count !== stack.count) return index;
    }
    for (let index = 0; index < bag.slots.length; index++) {
      const stack = bag.slots[index];
      if (stack?.item === pending.item && (stack.enhance ?? 0) === pending.enhance) return index;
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
  private entryFor(slot: EquipSlot): ForgeEntry | undefined {
    const item = this.gear[slot];
    if (!item || !ITEMS[item].slot || !this.classId || !canEquipClass(this.classId, item)) return;
    return { kind: 'equipped', slot, item, enhance: this.enhances[slot] ?? 0,
      ...(slot === 'mainHand' && this.weaponGem ? { gem: this.weaponGem } : {}) };
  }
  private selectedEntry(): ForgeEntry | undefined {
    if (this.selectedEquipped) return this.entryFor(this.selectedEquipped);
    const index = this.selectedIndex;
    if (index === undefined) return;
    const stack = this.stackAt(index);
    if (!stack) return;
    return { kind: 'bag', index, item: stack.item, count: stack.count, enhance: stack.enhance ?? 0,
      ...(stack.gem ? { gem: stack.gem } : {}) };
  }
  private select(index: number): void {
    if (!this.stackAt(index)) return;
    this.selectedIndex = index;
    this.selectedEquipped = undefined;
    this.result = null;
    this.element.dataset.page = 'detail';
    this.render();
    if (this.back.getClientRects().length) this.back.focus({ preventScroll: true });
  }
  private selectEquipped(slot: EquipSlot): void {
    if (!this.entryFor(slot)) return;
    this.selectedEquipped = slot;
    this.selectedIndex = undefined;
    this.result = null;
    this.element.dataset.page = 'detail';
    this.render();
    if (this.back.getClientRects().length) this.back.focus({ preventScroll: true });
  }
  private primary(): void {
    if (this.selectedEquipped) {
      const item = this.gear[this.selectedEquipped];
      if (item) this.requestUnequip(this.selectedEquipped, item, 'enhance');
      return;
    }
    this.enhance();
  }
  private requestUnequip(slot: EquipSlot, item: ItemId, origin: 'enhance' | 'gems'): void {
    if (this.phase !== 'idle' || this.blocked || this.unequipping || !this.classId) return;
    if (!canEquipClass(this.classId, item)) return;
    const enhance = this.enhances[slot] ?? 0;
    if (bagRoom(this.bag, item, enhance) <= 0) {
      if (origin === 'gems') this.smith.feedback('行囊已满，请先腾出一格再卸下武器。', false);
      else this.feedback('行囊已满，请先腾出一格再卸下装备。', false);
      return;
    }
    const token = ++this.unequipToken;
    this.unequipping = {
      slot, item, enhance, origin, token,
      before: this.bag.slots.map(s => s ? { item: s.item, enhance: s.enhance ?? 0, count: s.count } : null),
    };
    this.result = null;
    if (origin === 'gems') this.smith.feedback('正在卸下装备，请稍候…', true);
    this.onUnequip(slot, item);
    setTimeout(() => {
      if (this.unequipping?.token !== token) return;
      this.unequipping = undefined;
      if (!this.open) return;
      if (origin === 'gems') this.smith.feedback('卸下没有完成，请确认行囊有空位并保持站定。', false);
      else this.result = { text: '卸下没有完成，请确认行囊有空位并保持站定。', tone: 'error' };
      this.render();
    }, 4000);
    if (this.open) this.render();
  }
  private enhance(): void {
    if (this.phase !== 'idle' || this.blocked || this.selectedIndex === undefined) return;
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
    this.tooltip.hide();
    this.element.dataset.page = page === 'enhance' ? 'list' : page;
    this.render();
  }
  private rollRunes(recipe: string): void {
    if (this.runePending || this.phase !== 'idle' || this.blocked) return;
    if (runeRollProblem(this.bag, this.level, recipe)) return;
    this.runeMessage = null;
    this.onRollRunes(recipe);
  }
  private chooseRune(pick: number): void {
    if (this.runePending || this.phase !== 'idle' || this.blocked || !this.offer) return;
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
    const busy = this.runePending || this.phase !== 'idle' || this.blocked;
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
        bag: this.bag, role: this.classId!, busy: this.phase !== 'idle' || this.blocked || this.runePending,
        gear: this.gear, enhances: this.enhances, equippedGem: this.weaponGem,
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
      const stack = this.stackAt(index);
      if (!stack) continue;
      entries.push({ kind: 'bag', index, item: stack.item, count: stack.count, enhance: stack.enhance ?? 0,
        ...(stack.gem ? { gem: stack.gem } : {}) });
    }
    return entries;
  }

  private groupedEntries(): Map<EquipSlot, ForgeEntry[]> {
    const query = this.query.trim().toLowerCase();
    const groups = new Map<EquipSlot, ForgeEntry[]>();
    for (const entry of this.entries()) {
      if (this.scope === 'equipped' && entry.kind !== 'equipped') continue;
      if (this.scope === 'bag' && entry.kind !== 'bag') continue;
      if (query) {
        const def = ITEMS[entry.item];
        const haystack = `${def.name} ${SLOT_NAMES[def.slot!]}`.toLowerCase();
        if (!haystack.includes(query)) continue;
      }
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
    const key = `${selectionKey}:${entry.gem ?? ''}:${this.mode}:${have}:${item}:${from}:${this.level}:${this.bag.gold}:${this.phase}:${this.blocked}:${this.result?.text ?? ''}:${equipped ? `${room}:${pending ? this.unequipping?.token ?? 0 : 0}` : ''}`;
    if (this.renderedSelection !== key) {
      this.renderedSelection = key;
      this.tooltip.hide();
      const hero = block('forge-hero');
      const card = (level: number, label: string): HTMLElement => {
        const node = block('forge-item-card');
        node.dataset.quality = def.quality;
        const art = block('forge-item-art');
        art.append(itemIcon(item));
        this.tooltip.bind(art, () => ({ item, enhance: level, ...(entry.gem ? { gem: entry.gem } : {}) }));
        art.setAttribute('aria-label', enhanceName(def.name, level));
        node.append(uiText('forge-caption', label), art,
          uiText('forge-item-name', enhanceName(def.name, level)), uiText('forge-quality', QUALITY_NAMES[def.quality]));
        return node;
      };
      hero.append(card(from, '当前'), uiText('forge-upgrade-arrow', '›'), card(target, atMax ? '已满级' : '强化后'));
      const previewGear = equipmentWithItem(this.gear, item);
      const before = combatStats(previewGear, {}, { ...this.enhances, [def.slot!]: from }, this.classId, this.level);
      const afterEnhance = { ...this.enhances, [def.slot!]: target };
      const after = combatStats(previewGear, {}, afterEnhance, this.classId, this.level);
      const stats = block('forge-comparison');
      for (const { label, value } of itemAttributes(item)) {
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
    const busy = this.phase !== 'idle' || this.blocked;
    if (equipped) {
      this.submit.disabled = busy || atMax || !!this.unequipping || !room;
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
          : `已穿戴 · 本次成功率 ${percent(chance)}。点击「卸下并继续强化」会自动卸下并选中它。`)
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
      const nodes = [...this.element.querySelectorAll<HTMLElement>('button:not(:disabled), [tabindex="0"]')]
        .filter(e => e.getClientRects().length);
      const index = nodes.indexOf(document.activeElement as HTMLElement);
      if (event.shiftKey ? index <= 0 : index === nodes.length - 1) {
        event.preventDefault(); nodes[event.shiftKey ? nodes.length - 1 : 0]?.focus();
      }
    }
    event.stopPropagation();
  }
}
