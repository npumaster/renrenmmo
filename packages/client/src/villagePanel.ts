import { rankRequirement } from './militaryBadge';
import {
  QUALITY_NAMES,
  SLOT_NAMES,
  meetsRank,
  canEquipClass,
  ITEMS,
  MERIT_OFFERS,
  WAREHOUSE_BASE_SIZE,
  WAREHOUSE_CATEGORIES,
  WAREHOUSE_CATEGORY_NAMES,
  WAREHOUSE_MAX_SIZE,
  bagCapacity,
  enhanceName,
  honorTitle,
  warehouseCategory,
  warehouseSlotPrice,
  warehouseTransfer,
  exchangeMerit,
  warehouseUpgradeProblem,
} from '@mmo/shared';
import type { Bag, ItemId, VillageMessage, WarehouseCategory, WarehouseRequest } from '@mmo/shared';
import type { Hud } from './hud';
import { itemIcon, uiIcon, uiText } from './ui';

function btn(text: string, use: () => void): HTMLButtonElement {
  const b = document.createElement('button');
  b.type = 'button'; b.textContent = text; b.onclick = use;
  return b;
}

type StorageSide = WarehouseRequest['direction'];
const SIDE_NAMES: Record<StorageSide, string> = { deposit: '行囊', withdraw: '仓库' };
const SIDE_PLACEHOLDERS: Record<StorageSide, string> = { deposit: '查找行囊物品', withdraw: '查找仓库物品' };
interface StoreView {
  section: HTMLElement;
  title: HTMLElement;
  meta: HTMLElement;
  gold: HTMLButtonElement;
  search: HTMLInputElement;
  cats: Record<WarehouseCategory, HTMLButtonElement>;
  grid: HTMLDivElement;
  expand: HTMLButtonElement;
}
interface Selected {
  item: ItemId;
  side: StorageSide;
  index?: number;
  expectedEnhance?: number;
}
interface Dragging extends Selected {
  count: number;
}

export class VillagePanel {
  readonly element = document.createElement('dialog');
  private readonly eyebrow = uiText('village-eyebrow', '仓库管理员');
  private readonly title = document.createElement('h2');
  private readonly meritSummary = uiText('village-merit-summary', '');
  private readonly sideTabs = document.createElement('div');
  private readonly storage = document.createElement('div');
  private readonly stores: Record<StorageSide, StoreView>;
  private readonly list = document.createElement('div');
  private readonly action = document.createElement('div');
  private readonly actionInfo = document.createElement('div');
  private readonly actionControls = document.createElement('div');
  private readonly amountWrap = document.createElement('label');
  private readonly status = document.createElement('p');
  private readonly amount = document.createElement('input');
  private readonly transfer = btn('', () => this.submit());
  private readonly all = btn('全部', () => {
    this.amount.value = String(this.available());
    this.updateActionControls();
  });
  private bag: Bag = { gold: 0, slots: [] };
  private bank?: Bag;
  private balance = 0;
  private earned = 0;
  private filters: Record<StorageSide, WarehouseCategory> = { deposit: 'all', withdraw: 'all' };
  private queries: Record<StorageSide, string> = { deposit: '', withdraw: '' };
  private side: StorageSide = 'deposit';
  private selected?: Selected;
  private dragging?: Dragging;
  private waiting = false;
  private opener: HTMLElement | null = null;
  mode: 'bank' | 'merit' | null = null;
  constructor(private readonly hud: Hud, private readonly send: (m: VillageMessage) => void) {
    this.element.className = 'game-panel story-dialog village-panel';
    this.element.setAttribute('aria-labelledby', 'village-panel-title');
    const header = document.createElement('header');
    header.className = 'panel-header village-header';
    const heading = document.createElement('div');
    heading.className = 'village-heading';
    this.title.className = 'panel-title';
    this.title.id = 'village-panel-title';
    heading.append(this.eyebrow, this.title);
    const close = btn('', () => this.close());
    close.setAttribute('aria-label', '关闭'); close.className = 'panel-close'; close.append(uiIcon('close'));
    header.append(heading, close);
    this.meritSummary.className = 'village-tabs village-merit-summary';
    this.sideTabs.className = 'village-tabs village-side-tabs';
    this.storage.className = 'village-storage';
    this.list.className = 'village-list';
    this.action.className = 'village-action';
    this.action.setAttribute('data-active', 'false');
    this.actionInfo.className = 'village-action-info';
    this.actionControls.className = 'village-action-controls';
    this.transfer.className = 'village-transfer';
    this.all.className = 'village-all';
    this.amountWrap.className = 'village-amount';
    this.amount.type = 'number'; this.amount.min = '1'; this.amount.step = '1'; this.amount.inputMode = 'numeric';
    this.amount.setAttribute('aria-label', '转移数量');
    this.amount.oninput = () => {
      const max = this.available();
      if (max > 0 && this.amount.valueAsNumber > max) this.amount.value = String(max);
      this.updateActionControls();
    };
    this.amount.addEventListener('keydown', ev => {
      if (ev.key === 'Enter') { ev.preventDefault(); this.submit(); }
    });
    this.amountWrap.append(uiText('village-amount-label', '数量'), this.amount);
    this.actionControls.append(this.amountWrap, this.all, this.transfer);
    this.action.append(this.actionInfo, this.actionControls);
    this.stores = {
      deposit: this.createStore('deposit'),
      withdraw: this.createStore('withdraw'),
    };
    this.storage.append(this.stores.deposit.section, this.stores.withdraw.section);
    this.status.className = 'story-dialog-status village-status'; this.status.setAttribute('role', 'status');
    this.status.setAttribute('aria-live', 'polite');
    this.element.append(header, this.sideTabs, this.meritSummary, this.storage, this.list, this.action, this.status);
    this.element.addEventListener('cancel', e => { e.preventDefault(); this.close(); });
    this.element.addEventListener('keydown', e => e.stopPropagation());
    document.body.append(this.element);
  }

  private createStore(side: StorageSide): StoreView {
    const section = document.createElement('section');
    section.className = 'village-store';
    section.setAttribute('data-side', side);
    const header = document.createElement('header');
    header.className = 'village-store-head';
    const copy = document.createElement('div');
    copy.className = 'village-store-copy';
    const title = uiText('village-store-title', SIDE_NAMES[side]);
    const meta = uiText('village-store-meta', '');
    copy.append(title, meta);
    const gold = btn('', () => this.selectGold(side));
    gold.className = 'village-gold';
    gold.setAttribute('aria-label', side === 'deposit' ? '行囊金币，点击选择' : '仓库金币，点击选择');
    gold.append(itemIcon('gold'), uiText('village-gold-count', '0'));
    this.hud.itemTooltip?.bind(gold, () => {
      const bag = this.bagFor(side);
      return bag ? { item: 'gold', count: bag.gold } : null;
    });
    header.append(copy, gold);
    const tools = document.createElement('div');
    tools.className = 'village-store-tools';
    const search = document.createElement('input');
    search.type = 'search'; search.className = 'village-search';
    search.placeholder = SIDE_PLACEHOLDERS[side];
    search.setAttribute('aria-label', SIDE_PLACEHOLDERS[side]);
    search.autocomplete = 'off';
    search.oninput = () => {
      this.queries[side] = search.value;
      if (this.selected?.side === side) this.clampSelection();
      this.renderStore(side);
      this.syncSelection();
      this.renderAction();
    };
    tools.append(search);
    const expand = btn('', () => this.buyWarehouseSlot());
    expand.className = 'village-expand';
    if (side === 'withdraw') tools.append(expand);
    const cats = document.createElement('div');
    cats.className = 'village-cats';
    cats.setAttribute('role', 'group');
    cats.setAttribute('aria-label', SIDE_NAMES[side] + '分类');
    const buttons = {} as Record<WarehouseCategory, HTMLButtonElement>;
    for (const category of WAREHOUSE_CATEGORIES) {
      const b = btn('', () => {
        if (this.filters[side] === category) return;
        this.filters[side] = category;
        if (this.selected?.side === side) this.clearSelection();
        this.status.textContent = this.storageHint(side);
        this.render();
      });
      b.className = 'village-cat';
      buttons[category] = b;
      cats.append(b);
    }
    const grid = document.createElement('div');
    grid.className = 'pack-grid village-grid';
    grid.ariaLabel = side === 'deposit' ? '行囊格子' : '仓库格子';
    section.append(header, tools, cats, grid);
    section.addEventListener('dragover', ev => {
      if (!this.dragging || this.dragging.side === side || this.waiting) return;
      ev.preventDefault();
      if (ev.dataTransfer) ev.dataTransfer.dropEffect = 'move';
      section.classList.add('drag-target');
    });
    section.addEventListener('dragleave', ev => {
      if (!section.contains(ev.relatedTarget as Node | null)) section.classList.remove('drag-target');
    });
    section.addEventListener('drop', ev => {
      ev.preventDefault();
      section.classList.remove('drag-target');
      const drag = this.dragging;
      this.dragging = undefined;
      this.clearDragMarks();
      if (!drag || drag.side === side || this.waiting) return;
      this.transferDragged(drag);
    });
    gold.addEventListener('dragstart', ev => {
      const bag = this.bagFor(side);
      if (this.waiting || !bag?.gold) { ev.preventDefault(); return; }
      this.beginDrag(ev, gold, { item: 'gold', side, count: bag.gold });
    });
    gold.addEventListener('dragend', () => this.endDrag());
    return { section, title, meta, gold, search, cats: buttons, grid, expand };
  }

  open(mode: 'bank' | 'merit'): void {
    if (this.element.open) return;
    this.hud.itemTooltip?.hide();
    this.mode = mode; this.opener = document.activeElement instanceof HTMLElement ? document.activeElement : null;
    this.side = 'deposit'; this.selected = undefined; this.dragging = undefined; this.bank = undefined;
    this.filters = { deposit: 'all', withdraw: 'all' };
    this.queries = { deposit: '', withdraw: '' };
    for (const side of ['deposit', 'withdraw'] as const) this.stores[side].search.value = '';
    this.amount.value = '';
    this.waiting = mode === 'bank'; this.status.textContent = this.waiting ? '正在读取仓库…' : '';
    this.hud.closeShop(); this.hud.closeBag();
    this.element.showModal(); this.attachTooltip(); this.hud.setExternalPanel(true);
    this.render();
    if (mode === 'bank') this.send({ t: 'openWarehouse' });
  }
  close(): void {
    if (!this.mode) return;
    this.hud.itemTooltip?.hide();
    this.detachTooltip();
    this.element.close(); this.mode = null; this.bank = undefined; this.selected = undefined; this.dragging = undefined;
    this.amount.value = '';
    this.hud.setExternalPanel(false);
    if (this.opener?.isConnected) this.opener.focus({ preventScroll: true });
  }
  private attachTooltip(): void {
    const tooltip = this.hud.itemTooltip?.element;
    if (tooltip) this.element.append(tooltip);
  }
  private detachTooltip(): void {
    const tooltip = this.hud.itemTooltip?.element;
    if (tooltip?.parentElement === this.element) document.body.append(tooltip);
  }
  private bagFor(side: StorageSide): Bag | undefined {
    return side === 'deposit' ? this.bag : this.bank;
  }
  private available(): number {
    const from = this.selected && this.bagFor(this.selected.side);
    if (!this.selected || !from) return 0;
    const { index, item } = this.selected;
    if (item === 'gold') return from.gold;
    const stack = index === undefined ? undefined : from.slots[index];
    return stack?.item === item ? stack.count : 0;
  }
  private buildRequest(count: number): WarehouseRequest | undefined {
    if (!this.selected || !this.bank) return;
    if (!Number.isSafeInteger(count) || count < 1) return;
    const { item, index, side } = this.selected;
    const request: WarehouseRequest = {
      t: 'warehouse', direction: side, item, count,
      ...(index === undefined ? {} : { index }),
      ...(item === 'gold' ? {} : { expectedEnhance: this.selected.expectedEnhance }),
    };
    if (warehouseTransfer(this.bag, this.bank, request)) return request;
  }
  private request(): WarehouseRequest | undefined {
    return this.buildRequest(this.amount.valueAsNumber);
  }
  private submit(): void {
    const request = this.request();
    if (this.waiting || !request) return;
    this.sendTransfer(request);
  }
  private sendTransfer(request: WarehouseRequest): void {
    if (this.waiting) return;
    this.waiting = true;
    this.status.textContent = request.direction === 'deposit' ? '正在存入仓库…' : '正在取回行囊…';
    this.render();
    this.send(request);
  }
  private capacity(): number {
    return this.bank?.capacity ?? WAREHOUSE_BASE_SIZE;
  }
  private storageHint(side: StorageSide = this.side): string {
    return side === 'withdraw' ? '选择仓库物品后取回行囊。' : '选择行囊物品后存入仓库。';
  }
  private buyWarehouseSlot(): void {
    if (this.waiting || this.mode !== 'bank' || !this.bank) return;
    if (warehouseUpgradeProblem(this.bag.gold, this.capacity())) return;
    this.waiting = true;
    this.status.textContent = '正在扩容仓库…';
    this.render();
    this.send({ t: 'buyWarehouseSlot' });
  }
  private selectGold(side: StorageSide): void {
    if (this.waiting) return;
    const bag = this.bagFor(side);
    if (!bag?.gold) return;
    this.selected = { item: 'gold', side };
    this.amount.value = '1';
    this.syncSelection();
    this.renderAction();
  }
  private selectItem(side: StorageSide, item: ItemId, index: number): void {
    if (this.waiting) return;
    const stack = this.bagFor(side)?.slots[index];
    if (!stack || stack.item !== item) return;
    this.selected = { item, side, index, expectedEnhance: stack.enhance ?? 0 };
    this.amount.value = '1';
    this.syncSelection();
    this.renderAction();
  }
  private clearSelection(): void {
    this.selected = undefined;
    this.amount.value = '';
    this.syncSelection();
  }
  private clampSelection(): void {
    if (!this.selected) return;
    const from = this.bagFor(this.selected.side);
    if (!from) { this.clearSelection(); return; }
    if (this.selected.item === 'gold') {
      if (from.gold <= 0) { this.clearSelection(); return; }
      if (this.amount.valueAsNumber > from.gold) this.amount.value = String(from.gold);
      return;
    }
    const stack = this.selected.index === undefined ? undefined : from.slots[this.selected.index];
    if (!stack || stack.item !== this.selected.item || (stack.enhance ?? 0) !== this.selected.expectedEnhance ||
      !this.matches(this.selected.side, this.selected.item)) {
      this.clearSelection();
      return;
    }
    if (this.amount.valueAsNumber > stack.count) this.amount.value = String(stack.count);
  }
  inventory(bag: Bag): void {
    this.bag = bag;
    if (this.mode) {
      if (this.mode === 'bank') this.clampSelection();
      this.render();
    }
  }
  warehouse(bag: Bag): void {
    if (this.mode !== 'bank') return;
    const first = !this.bank;
    this.bank = bag; this.waiting = false; this.clampSelection();
    this.status.textContent = first ? this.storageHint() : '存取已确认。';
    this.render();
  }
  merit(balance: number, earned: number): void {
    this.balance = balance; this.earned = earned;
    if (this.mode === 'merit') { this.waiting = false; this.render(); }
  }
  hint(text: string): void { if (this.mode) { this.waiting = false; this.status.textContent = text; this.render(); } }

  private beginDrag(ev: DragEvent, source: HTMLElement, pick: Dragging): void {
    this.dragging = pick;
    source.classList.add('drag-source');
    if (ev.dataTransfer) {
      ev.dataTransfer.effectAllowed = 'move';
      ev.dataTransfer.setData('text/plain', pick.item);
    }
  }
  private endDrag(): void {
    this.dragging = undefined;
    this.clearDragMarks();
  }
  private clearDragMarks(): void {
    for (const element of this.storage.querySelectorAll('.drag-source,.drag-target')) {
      element.classList.remove('drag-source', 'drag-target');
    }
    for (const store of Object.values(this.stores)) {
      store.gold.classList.remove('drag-source');
      store.section.classList.remove('drag-target');
    }
  }
  private addDragSource(cell: HTMLButtonElement, side: StorageSide, item: ItemId, index: number, count: number, expectedEnhance: number): void {
    cell.draggable = !this.waiting;
    if (this.waiting) return;
    cell.addEventListener('dragstart', ev => this.beginDrag(ev, cell, { item, side, index, count, expectedEnhance }));
    cell.addEventListener('dragend', () => this.endDrag());
  }
  private transferDragged(drag: Dragging): void {
    this.selected = { item: drag.item, side: drag.side,
      ...(drag.index === undefined ? {} : { index: drag.index, expectedEnhance: drag.expectedEnhance }) };
    this.amount.value = String(drag.count);
    const request = this.buildRequest(drag.count);
    if (!request) {
      this.status.textContent = drag.side === 'deposit' ? '仓库剩余空间不足，物品没有移动。' : '行囊剩余空间不足，物品没有移动。';
      this.render();
      return;
    }
    this.sendTransfer(request);
  }
  private matches(side: StorageSide, item: ItemId): boolean {
    const category = this.filters[side];
    if (category !== 'all' && warehouseCategory(item) !== category) return false;
    const query = this.queries[side].trim().toLowerCase();
    if (!query) return true;
    const def = ITEMS[item];
    return def.name.toLowerCase().includes(query) ||
      def.description?.toLowerCase().includes(query) === true;
  }
  private syncSelection(): void {
    const selected = this.selected;
    for (const side of ['deposit', 'withdraw'] as const) {
      const store = this.stores[side];
      store.gold.ariaPressed = String(!!selected && selected.item === 'gold' && selected.side === side);
    }
    for (const cell of this.storage.querySelectorAll<HTMLElement>('.pack-cell[data-side][data-index]')) {
      const pressed = !!selected && selected.side === cell.dataset.side &&
        selected.index !== undefined && selected.index === Number(cell.dataset.index);
      cell.ariaPressed = String(pressed);
    }
  }
  private renderStore(side: StorageSide): void {
    const store = this.stores[side];
    const bag = this.bagFor(side);
    const capacity = side === 'deposit' ? bagCapacity(this.bag) : this.capacity();
    const count = bag?.slots.filter(Boolean).length ?? 0;
    store.title.textContent = SIDE_NAMES[side];
    store.meta.textContent = `${count} / ${capacity} 格`;
    store.gold.draggable = !!bag && bag.gold > 0 && !this.waiting;
    store.gold.disabled = this.waiting || !bag;
    store.gold.replaceChildren(itemIcon('gold'), uiText('village-gold-count', bag ? `${bag.gold.toLocaleString('zh-CN')}` : '—'));
    store.gold.setAttribute('aria-label',
      `${SIDE_NAMES[side]}金币 ${bag ? bag.gold.toLocaleString('zh-CN') : '未读取'}，点击选择`);
    for (const category of WAREHOUSE_CATEGORIES) {
      const b = store.cats[category];
      const total = bag ? bag.slots.filter(stack => stack && warehouseCategory(stack.item) === category).length : 0;
      const label = WAREHOUSE_CATEGORY_NAMES[category];
      b.textContent = category !== 'all' && total ? `${label} ${total}` : label;
      b.setAttribute('aria-pressed', String(this.filters[side] === category));
      b.disabled = !bag || this.waiting;
    }
    if (side === 'withdraw') {
      const current = this.capacity();
      const price = warehouseSlotPrice(current);
      const problem = warehouseUpgradeProblem(this.bag.gold, current);
      store.expand.disabled = this.waiting || !this.bank || problem !== null;
      store.expand.textContent = problem === 'max' ? `仓库已满 ${WAREHOUSE_MAX_SIZE} 格`
        : problem === 'gold' ? `扩容 ${price} 金 · 金币不足` : `扩容 1 格 · ${price} 金`;
      store.expand.title = problem === 'max' ? `仓库已达到 ${WAREHOUSE_MAX_SIZE} 格上限`
        : problem === 'gold' ? `金币不足，还差 ${price - this.bag.gold} 金币`
        : `仓库容量 ${current} → ${current + 1} 格，从行囊金币扣除`;
      store.expand.setAttribute('aria-label',
        problem === 'max' ? '仓库已满' : `购买一格仓库格子，需要 ${price} 金币`);
    }
    this.renderGrid(side, store, bag, capacity);
  }
  private renderGrid(side: StorageSide, store: StoreView, bag: Bag | undefined, capacity: number): void {
    const active = document.activeElement;
    const focusIndex = active instanceof HTMLElement && store.grid.contains(active) &&
      active.dataset.side === side ? active.dataset.index : undefined;
    const scroll = store.grid.scrollTop;
    store.grid.replaceChildren();
    if (!bag) {
      store.grid.append(uiText('pack-empty', side === 'withdraw' ? '正在读取仓库…' : ''));
      return;
    }
    const query = this.queries[side].trim();
    const filtered = this.filters[side] !== 'all' || !!query;
    let shown = 0;
    for (let index = 0; index < capacity; index++) {
      const stack = bag.slots[index];
      if (filtered && (!stack || !this.matches(side, stack.item))) continue;
      if (!stack) {
        const empty = document.createElement('div');
        empty.className = 'pack-cell empty'; empty.dataset.index = String(index); empty.dataset.side = side;
        empty.setAttribute('aria-hidden', 'true');
        store.grid.append(empty);
        shown++;
        continue;
      }
      const item = stack.item;
      const name = enhanceName(ITEMS[item].name, stack.enhance ?? 0);
      const cell = document.createElement('button');
      cell.type = 'button'; cell.className = 'pack-cell';
      cell.dataset.quality = ITEMS[item].quality;
      cell.dataset.index = String(index); cell.dataset.side = side;
      cell.setAttribute('aria-label', `${index + 1}，${name} ×${stack.count}${stack.gem ? '，宝石 ' + ITEMS[stack.gem].name : ''}`);
      cell.title = `${name} ×${stack.count}`;
      cell.ariaPressed = String(this.selected?.side === side && this.selected.index === index);
      cell.disabled = this.waiting;
      cell.append(itemIcon(item));
      if (stack.enhance) cell.append(uiText('enhance-badge', `+${stack.enhance}`));
      if (stack.gem) {
        const gem = document.createElement('span');
        gem.className = 'village-gem-dot';
        gem.dataset.gem = stack.gem;
        gem.title = ITEMS[stack.gem].name;
        cell.append(gem);
      }
      if (stack.count > 1) cell.append(uiText('stack-count', String(stack.count)));
      cell.onclick = () => this.selectItem(side, item, index);
      cell.oncontextmenu = ev => {
        ev.preventDefault();
        this.selectItem(side, item, index);
      };
      cell.addEventListener('dblclick', ev => {
        ev.preventDefault();
        if (this.waiting) return;
        this.selected = { item, side, index, expectedEnhance: stack.enhance ?? 0 };
        this.amount.value = String(stack.count);
        const request = this.buildRequest(stack.count);
        if (!request) {
          this.syncSelection();
          this.renderAction();
          this.status.textContent = side === 'deposit' ? '仓库剩余空间不足，无法整组存入。' : '行囊剩余空间不足，无法整组取回。';
          return;
        }
        this.sendTransfer(request);
      });
      this.hud.itemTooltip?.bind(cell, () => ({
        item, count: stack.count, gem: stack.gem, ...(stack.affixes?.length ? { affixes: stack.affixes } : {}),
        ...(stack.enhance ? { enhance: stack.enhance } : {}),
      }));
      this.addDragSource(cell, side, item, index, stack.count, stack.enhance ?? 0);
      store.grid.append(cell);
      shown++;
    }
    if (!shown) {
      const message = query ? `没有找到“${query}”` : this.filters[side] === 'all'
        ? '这里还没有物品' : `没有${WAREHOUSE_CATEGORY_NAMES[this.filters[side]]}物品`;
      store.grid.append(uiText('pack-empty', message));
    }
    store.grid.scrollTop = scroll;
    if (focusIndex !== undefined) {
      store.grid.querySelector<HTMLElement>(`[data-side="${side}"][data-index="${focusIndex}"]`)?.focus({ preventScroll: true });
    }
  }
  private updateActionControls(): void {
    const selected = this.selected;
    const available = this.available();
    if (!selected || !available) return;
    const single = selected.item !== 'gold' && available === 1;
    this.amountWrap.hidden = single;
    this.all.hidden = single;
    this.amount.max = String(available);
    this.amount.disabled = this.waiting || single;
    this.all.disabled = this.waiting || single || available <= 1;
    this.transfer.textContent = selected.side === 'deposit' ? '存入仓库' : '取回行囊';
    const count = this.amount.valueAsNumber;
    const validCount = Number.isSafeInteger(count) && count >= 1 && count <= available;
    const request = validCount ? this.buildRequest(count) : undefined;
    this.transfer.disabled = this.waiting || !request;
    this.transfer.title = this.waiting ? '正在等待服务器确认'
      : !validCount ? `请输入 1–${available} 之间的数量`
      : !request ? (selected.side === 'deposit' ? '仓库剩余空间不足' : '行囊剩余空间不足') : '';
    const warning = this.actionInfo.querySelector<HTMLElement>('.village-action-warning');
    if (warning) {
      const text = this.waiting ? '正在等待服务器确认…'
        : !validCount ? `请输入 1–${available} 之间的数量`
        : !request ? (selected.side === 'deposit' ? '仓库剩余空间不足' : '行囊剩余空间不足') : '';
      warning.textContent = text;
      warning.hidden = !text;
    }
  }
  private renderAction(): void {
    const selected = this.selected;
    const available = this.available();
    if (!selected || !available) {
      this.action.setAttribute('data-active', 'false');
      this.action.removeAttribute('data-side');
      this.actionInfo.replaceChildren(uiText('village-action-hint',
        '点选物品后在这里存入或取出；电脑端双击物品可整组转移，也可以把物品拖到对侧。'));
      this.actionControls.hidden = true;
      return;
    }
    this.action.setAttribute('data-active', 'true');
    this.action.setAttribute('data-side', selected.side);
    const def = ITEMS[selected.item];
    const stack = selected.item === 'gold' || selected.index === undefined
      ? undefined : this.bagFor(selected.side)?.slots[selected.index];
    const enhance = stack?.enhance ?? 0;
    const iconWrap = document.createElement('span');
    iconWrap.className = 'village-action-icon';
    iconWrap.dataset.quality = def.quality;
    iconWrap.append(itemIcon(selected.item));
    const copy = document.createElement('div');
    copy.className = 'village-action-copy';
    const meta = [SIDE_NAMES[selected.side], `×${available}`, QUALITY_NAMES[def.quality]];
    if (def.slot) meta.push(SLOT_NAMES[def.slot]);
    if (stack?.gem) meta.push('宝石 ' + ITEMS[stack.gem].name);
    const warning = uiText('village-action-warning', '');
    warning.hidden = true;
    copy.append(
      uiText('village-action-name', enhanceName(def.name, enhance)),
      uiText('village-action-meta', meta.join(' · ')),
      warning,
    );
    this.actionInfo.replaceChildren(iconWrap, copy);
    this.actionControls.hidden = false;
    this.updateActionControls();
  }
  private renderMerit(): void {
    this.list.replaceChildren();
    this.meritSummary.textContent = '可用 ' + this.balance + ' · 累计 ' + this.earned +
      (honorTitle(this.earned) ? ' · ' + honorTitle(this.earned) : '');
    for (const o of MERIT_OFFERS) {
      const item = o.items[0].item;
      const { characterClass, characterLevel } = this.hud;
      const need = ITEMS[item].requiredLevel;
      if (need && !canEquipClass(characterClass, item)) continue;
      const name = o.items.map(i => ITEMS[i.item].name + (i.count > 1 ? ' ×' + i.count : '')).join('、');
      const b = btn(name + '  ·  ' + o.cost + ' 功勋', () => {
        if (this.waiting) return;
        this.waiting = true; this.render(); this.send({ t: 'meritExchange', offer: o.id });
      });
      b.prepend(itemIcon(item));
      if (need) b.append(uiText(need > characterLevel ? 'merit-level level-warning' : 'merit-level', `${need} 级`));
      if (ITEMS[item].set) b.append(uiText(meetsRank(item, this.hud.militaryRank) ? 'merit-level' : 'merit-level level-warning',
        rankRequirement(item, this.hud.militaryRank)));
      b.disabled = this.waiting || !exchangeMerit(this.bag, this.balance, o.id, characterClass, characterLevel, this.hud.militaryRank);
      this.hud.itemTooltip?.bind(b, () => ({ item }));
      this.list.append(b);
    }
  }
  private render(): void {
    this.hud.itemTooltip?.hide();
    const active = document.activeElement;
    const focus = active instanceof HTMLElement && this.storage.contains(active) &&
      active.dataset.side && active.dataset.index !== undefined
      ? { side: active.dataset.side as StorageSide, index: active.dataset.index } : null;
    const scrolls = {
      deposit: this.stores.deposit.grid.scrollTop,
      withdraw: this.stores.withdraw.grid.scrollTop,
      storage: this.storage.scrollTop,
    };
    const bank = this.mode === 'bank';
    this.storage.hidden = !bank;
    this.storage.setAttribute('data-side', this.side);
    this.list.hidden = bank;
    this.meritSummary.hidden = bank;
    this.sideTabs.hidden = !bank;
    this.action.hidden = !bank;
    this.sideTabs.replaceChildren();
    if (this.mode === 'merit') {
      this.eyebrow.textContent = '战团导师';
      this.title.textContent = '战团功勋';
      this.renderMerit();
      return;
    }
    this.eyebrow.textContent = '仓库管理员';
    this.title.textContent = '个人仓库';
    this.list.replaceChildren();
    for (const side of ['deposit', 'withdraw'] as const) {
      const bag = this.bagFor(side);
      const capacity = side === 'deposit' ? bagCapacity(this.bag) : this.capacity();
      const count = bag?.slots.filter(Boolean).length ?? 0;
      const b = btn(`${SIDE_NAMES[side]} ${count}/${capacity}`, () => {
        if (this.side === side) return;
        this.side = side; this.clearSelection();
        this.status.textContent = this.storageHint(side);
        this.render();
      });
      b.setAttribute('aria-pressed', String(side === this.side));
      this.sideTabs.append(b);
    }
    this.renderStore('deposit');
    this.renderStore('withdraw');
    this.renderAction();
    this.stores.deposit.grid.scrollTop = scrolls.deposit;
    this.stores.withdraw.grid.scrollTop = scrolls.withdraw;
    this.storage.scrollTop = scrolls.storage;
    if (focus) {
      const cell = this.storage.querySelector<HTMLElement>(
        `[data-side="${focus.side}"][data-index="${focus.index}"]`);
      if (cell) cell.focus({ preventScroll: true });
    }
  }
  levelChanged(): void {
    if (this.mode === 'merit') this.render();
  }
  dispose(): void { this.close(); this.element.remove(); }
}