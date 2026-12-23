import {
  bagRoom, bagTotals, canEquipClass, enhanceName, gemCost, GEM_COLORS, GEM_NAMES, GEM_STATS,
  ITEMS, ORE_PER_INGOT, PICKAXE_COST, prepareSmith, runeEffect, weaponGem,
} from '@mmo/shared';
import type { Affix, AffixMap, Bag, CharacterClass, EnhanceMap, Equipment, EquipSlot, GemId, ItemId, Pickaxe, SmithAction } from '@mmo/shared';
import { itemIcon, uiText } from './ui';

function block(className: string, tag = 'div'): HTMLElement {
  const element = document.createElement(tag);
  element.className = className;
  return element;
}
function line(parent: HTMLElement, label: string, text: string, item?: ItemId) {
  const row = block('smith-line');
  if (item) row.append(itemIcon(item));
  const copy = block('smith-line-copy');
  copy.append(uiText('smith-name', label), uiText('smith-note', text));
  row.append(copy);
  parent.append(row);
  return row;
}

export interface SmithRenderContext {
  bag: Bag;
  role: CharacterClass;
  busy: boolean;
  gear: Equipment;
  enhances: EnhanceMap;
  affixes?: AffixMap;
  equippedGem?: GemId;
  unequipping?: boolean;
}
type WeaponPick = { kind: 'equipped'; slot: EquipSlot } | { kind: 'bag'; index: number };
interface WeaponOption {
  pick: WeaponPick;
  item: ItemId;
  enhance: number;
  gem?: GemId;
  affixes?: readonly Affix[];
}

/** 工作台同时列出身上和行囊里的武器。真正提交仍使用服务器校验的真实行囊格。 */
export class SmithPanel {
  readonly element = document.createElement('div');
  pickaxe: Pickaxe = 'bronze';
  send?: (request: SmithAction) => void;
  onUnequip?: (slot: EquipSlot, item: ItemId) => void;
  // 首次打开默认选中身上武器；原选择失效后必须由玩家重新选取。
  private pick?: WeaponPick | null;
  private color: typeof GEM_COLORS[number] = 'red';
  private page = '';
  private ctx?: SmithRenderContext;
  private readonly status = uiText('forge-status', '');
  constructor() {
    this.element.className = 'forge-runes smith-panel';
    this.status.setAttribute('role', 'status');
  }
  feedback(text: string, ok: boolean): void {
    this.status.textContent = text;
    this.status.dataset.tone = ok ? 'success' : 'error';
  }
  isEquippedSelected(slot: EquipSlot, item: ItemId): boolean {
    return this.pick?.kind === 'equipped' && this.pick.slot === slot && this.ctx?.gear[slot] === item;
  }
  selectBag(index: number): void {
    this.pick = { kind: 'bag', index };
  }
  private weaponOptions(ctx: SmithRenderContext): WeaponOption[] {
    const options: WeaponOption[] = [];
    const main = ctx.gear.mainHand;
    if (main && ITEMS[main].weapon && canEquipClass(ctx.role, main)) {
      options.push({ pick: { kind: 'equipped', slot: 'mainHand' }, item: main, enhance: ctx.enhances.mainHand ?? 0,
        gem: ctx.equippedGem, affixes: ctx.affixes?.mainHand });
    }
    ctx.bag.slots.forEach((stack, index) => {
      if (!stack || !ITEMS[stack.item].weapon || !canEquipClass(ctx.role, stack.item)) return;
      options.push({ pick: { kind: 'bag', index }, item: stack.item, enhance: stack.enhance ?? 0,
        gem: stack.gem, affixes: stack.affixes });
    });
    return options;
  }
  render(page: string, ctx: SmithRenderContext): void {
    if (page !== 'gems' && page !== 'smelt') return;
    const scroll = this.page === page ? this.element.scrollTop : 0;
    const weaponScroll = this.element.querySelector('.smith-weapon-list')?.scrollTop ?? 0;
    if (page !== this.page) this.feedback('', true);
    this.page = page;
    this.ctx = ctx;
    const { bag, busy } = ctx;
    const totals = bagTotals(bag);
    const count = (item: ItemId) => totals[item] ?? 0;
    const refresh = () => this.render(page, ctx);
    const action = (row: HTMLElement, label: string, req: SmithAction) => {
      const b = document.createElement('button');
      b.className = 'forge-submit'; b.type = 'button'; b.textContent = label;
      const test = prepareSmith(bag, this.pickaxe, req);
      b.disabled = busy || typeof test === 'string';
      if (typeof test === 'string') b.title = test;
      b.onclick = () => {
        if (busy || b.disabled) return;
        this.feedback('正在等待铁匠确认…', true);
        this.send?.(req);
      };
      row.append(b);
    };
    this.element.replaceChildren(this.status);
    if (page === 'smelt') {
      const card = block('smith-card');
      const ore = count('iron_ore'), ingots = count('forge_ingot');
      const max = Math.floor(ore / ORE_PER_INGOT);
      const row = line(card, '冶炼锻铁锭', '每 ' + ORE_PER_INGOT + ' 个铁矿石炼成 1 锭 · 持有铁矿石 ' + ore, 'forge_ingot');
      action(row, '炼 1 锭', { action: 'smelt', count: 1 });
      action(row, '全部炼制 ×' + max, { action: 'smelt', count: max });
      const steel = this.pickaxe === 'steel';
      const pick = line(card, steel ? '钢制矿镐' : '青铜矿镐',
        steel ? '可采集普通矿、富矿和精铁矿' : '锻铁锭 ' + ingots + ' / ' + PICKAXE_COST + ' · 升级后解锁富矿和精铁矿');
      const img = document.createElement('img');
      img.src = import.meta.env.BASE_URL + 'ui/pickaxe_' + this.pickaxe + '.webp';
      img.alt = ''; pick.prepend(img);
      if (!steel) action(pick, '升级钢镐', { action: 'upgrade' });
      line(card, '普通铁矿脉 · 个人', '每处 3 个铁矿石，15 分钟刷新。额外获得宝石原石的概率为 5%。', 'iron_ore');
      line(card, '富铁矿脉 · 共享', '每处 9 个铁矿石，20 分钟刷新。额外获得宝石原石的概率为 20%。', 'raw_gem');
      line(card, '铁心洲精铁矿 · 阵营争夺', '需钢制矿镐。外围每处 1 份，40 分钟刷新。中央每次 2 份，20 分钟刷新。', 'refined_iron');
      this.element.append(card, uiText('forge-runes-intro', '打开大地图选择矿脉导航。靠近矿脉后点击采集，电脑端也可按 F 采集，移动和受伤会打断采集。'));
    } else {
      const layout = block('smith-gems');
      const cut = block('smith-card');
      const colors = block('smith-colors');
      for (const color of GEM_COLORS) {
        const b = document.createElement('button');
        b.type = 'button'; b.className = 'forge-page-tab';
        b.setAttribute('aria-pressed', String(color === this.color));
        b.append(itemIcon(`gem_${color}_1`), GEM_NAMES[color]);
        b.onclick = () => { this.color = color; refresh(); };
        colors.append(b);
      }
      cut.append(uiText('forge-section-title', '宝石切割'), colors, uiText('forge-runes-intro', '原石 ×' + count('raw_gem') +
        ' · 成功率 100% · 蓝宝石仅限法师武器 · 有效敏捷上限 27'));
      for (const tier of [1, 2, 3] as const) {
        const gem: GemId = `gem_${this.color}_${tier}`;
        const row = line(cut, ITEMS[gem].name + ' · ' + GEM_STATS[this.color] + ' +' + tier,
          '消耗 ' + gemCost(gem) + ' 原石 · 持有 ' + count(gem), gem);
        action(row, '切割', { action: 'cut', gem });
      }

      const socket = block('smith-card');
      socket.append(uiText('forge-section-title', '武器镶嵌 · 独立一孔 · 免费拆卸'));
      const options = this.weaponOptions(ctx);
      const match = (pick: WeaponPick, option: WeaponOption) => pick.kind === 'equipped'
        ? option.pick.kind === 'equipped' && option.pick.slot === pick.slot
        : option.pick.kind === 'bag' && option.pick.index === pick.index;
      const pick = this.pick;
      const active = pick === undefined ? options[0] : pick && options.find(option => match(pick, option));
      if (pick !== undefined || active) this.pick = active?.pick ?? null;
      if (!options.length) {
        socket.append(uiText('forge-runes-intro', '行囊和身上都没有适合当前职业的武器。'));
      } else {
        const list = block('smith-weapon-list');
        list.setAttribute('role', 'listbox');
        list.setAttribute('aria-label', '选择镶嵌武器');
        for (const option of options) {
          const def = ITEMS[option.item];
          const chosen = active === option;
          const b = document.createElement('button');
          b.type = 'button'; b.className = 'smith-weapon'; b.dataset.quality = def.quality;
          b.setAttribute('role', 'option');
          b.setAttribute('aria-selected', String(chosen));
          b.setAttribute('aria-pressed', String(chosen));
          const icon = block('smith-weapon-icon');
          icon.append(itemIcon(option.item));
          const copy = block('smith-weapon-copy');
          const nameRow = block('smith-weapon-name-row');
          const tag = uiText('forge-equip-tag', option.pick.kind === 'equipped' ? '已穿戴' : '行囊');
          tag.dataset.kind = option.pick.kind;
          nameRow.append(uiText('smith-weapon-name', enhanceName(def.name, option.enhance)), tag);
          const gem = option.gem ? ITEMS[option.gem].name : '空孔 · 可镶嵌宝石';
          copy.append(nameRow, uiText('smith-weapon-meta', [gem, ...(option.affixes ?? []).map(runeEffect)].join(' · ')));
          b.append(icon, copy);
          b.onclick = () => { this.pick = option.pick; refresh(); };
          list.append(b);
        }
        socket.append(list);

        const detail = block('smith-socket');
        if (!active) {
          detail.append(uiText('smith-socket-note', '请选择要操作的武器。'));
        } else if (active.pick.kind === 'equipped') {
          const slot = active.pick.slot;
          const room = bagRoom(ctx.bag, active.item, active.enhance) > 0;
          const note = ctx.unequipping ? '正在卸下武器，请稍候…'
            : !room ? '这把武器正穿戴在身上，但行囊已满。请先腾出一格再卸下。'
            : `这把武器正穿戴在身上${active.gem ? '，当前宝石：' + ITEMS[active.gem].name : ''}。卸下后才能镶嵌或拆卸宝石。`;
          detail.append(uiText('smith-socket-note', note));
          const b = document.createElement('button');
          b.type = 'button'; b.className = 'forge-submit';
          b.disabled = busy || !!ctx.unequipping || !room;
          b.textContent = ctx.unequipping ? '正在卸下…' : !room ? '行囊已满' : '卸下并继续';
          b.onclick = () => {
            if (b.disabled) return;
            this.feedback('正在卸下武器，请稍候…', true);
            this.onUnequip?.(slot, active.item);
          };
          detail.append(b);
        } else {
          const index = active.pick.index;
          const stack = bag.slots[index]!;
          const base = { index, item: stack.item, enhance: stack.enhance ?? 0 };
          if (stack.gem) {
            const row = line(detail, ITEMS[stack.gem].name, '拆卸需行囊空间', stack.gem);
            action(row, '拆卸', { action: 'remove', ...base, gem: stack.gem });
          } else {
            const gems = bag.slots.flatMap(s => {
              const gem = weaponGem(stack.item, s?.item);
              return gem ? [gem] : [];
            });
            if (!gems.length) detail.append(uiText('forge-runes-intro', '暂无适用宝石，可在左侧切割。'));
            for (const gem of new Set(gems)) {
              const row = line(detail, ITEMS[gem].name, ITEMS[gem].description!, gem);
              action(row, '镶嵌', { action: 'socket', ...base, gem });
            }
          }
        }
        socket.append(detail);
      }
      layout.append(cut, socket);
      this.element.append(layout);
      const list = socket.querySelector('.smith-weapon-list');
      if (list) list.scrollTop = weaponScroll;
    }
    this.element.scrollTop = scroll;
  }
}
