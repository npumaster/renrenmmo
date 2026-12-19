import { rankEmblem, rankRequirement } from './militaryBadge';
import {
  affixValue, EQUIPMENT_SETS, meetsRank,
  ATTRIBUTE_KEYS, attributeStats, equipmentAttributes,
  CLASS_NAMES, attackDamage, matchesEquipped, SPARK_MAX_STACKS, SPARK_LIFETIME_MS,
  canEquipClass,
  combatStats,
  enhanceBonuses,
  enhanceName,
  equipmentAffixesWithItem,
  equipmentWithItem,
  isTwoHanded,
  EQUIP_SLOTS,
  ITEMS,
  PLAYER_ATTACK_DAMAGE,
  levelDamage,
  QUALITY_NAMES,
  setInfoFor,
  SLOT_NAMES,
} from '@mmo/shared';
import type { Affix, AffixMap, AttributePoints, CharacterClass, EnhanceMap, Equipment, EquipSlot, GemId, ItemId, Quality } from '@mmo/shared';
import { ATTRIBUTE_LABELS, itemAttributes, itemIcon, uiText, weaponRangeLabel } from './ui';
import { weaponEnchantment } from './enchantments';

const HOVER_DELAY_MS = 120;
const POINTER_OFFSET = 16;
const EDGE_GAP = 8;
const TOOLTIP_ID = 'item-tooltip';

export type ItemTooltipTone = 'good' | 'bad' | 'muted';

export interface ItemTooltipStat {
  tone?: ItemTooltipTone;
  label: string;
  value: string;
}

export interface ItemTooltipComparison {
  label: string;
  before: string;
  after: string;
  delta: string;
  tone: Exclude<ItemTooltipTone, 'muted'>;
}

export interface ItemTooltipSet {
  name: string;
  pieces: number;
  total: number;
  progress: string;
  bonuses: readonly { pieces: number; name: string; description: string; active: boolean }[];
}

export interface ItemTooltipModel {
  item: ItemId;
  name: string;
  quality: Quality;
  meta: string;
  count?: string;
  stackSize?: string;
  status?: string;
  set?: ItemTooltipSet;
  stats: ItemTooltipStat[];
  description?: string;
  comparisons: ItemTooltipComparison[];
  buyPrice?: string;
  sellPrice?: string;
}

export interface ItemTooltipRequest {
  item: ItemId;
  count?: number;
  /** 只有人物纸娃娃和动作栏当前武器才是真正穿在身上的这一件。 */
  equipped?: boolean;
  /** 这件装备携带的随机词条。 */
  affixes?: readonly Affix[];
  /** 这件装备的铁匠强化等级。 */
  enhance?: number;
  gem?: GemId;
}

const AFFIX_LABELS = { critRate: '暴击率', critDamage: '暴击伤害', lifesteal: '吸血', thorns: '反甲', threat: '仇恨' } as const;

/** 试穿按所选格的强化和符文预览，即使同款也可能改变战斗属性。 */
export function equipmentPreview(equipment: Equipment, affixes: AffixMap, enhances: EnhanceMap,
  candidate?: ItemTooltipRequest, gem?: GemId) {
  const slot = candidate && ITEMS[candidate.item].slot;
  if (!candidate || !slot || candidate.equipped || matchesEquipped(equipment, affixes, enhances, candidate, { gem }))
    return { equipment, affixes, enhances, gem, slot: undefined };
  const next = equipmentWithItem(equipment, candidate.item);
  const levels = { ...enhances };
  for (const key of EQUIP_SLOTS) if (!next[key]) delete levels[key];
  if (candidate.enhance) levels[slot] = candidate.enhance;
  else delete levels[slot];
  return {
    equipment: next,
    gem: slot === 'mainHand' ? candidate.gem : next.mainHand ? gem : undefined,
    affixes: equipmentAffixesWithItem(equipment, affixes, candidate.item, candidate.affixes),
    enhances: levels, slot,
  };
}

export function equipmentSlotTooltipRequest(
  slot: EquipSlot,
  equipment: Equipment,
  candidate?: ItemId,
  affixes: AffixMap = {},
  candidateAffixes?: readonly Affix[],
  enhances: EnhanceMap = {},
  candidateEnhance = 0, equippedGem?: GemId, candidateGem?: GemId,
): ItemTooltipRequest | null {
  const preview = equipmentPreview(equipment, affixes, enhances,
    candidate && { item: candidate, affixes: candidateAffixes, enhance: candidateEnhance, gem: candidateGem }, equippedGem);
  const item = preview.equipment[slot];
  if (!item) return null;
  const itemAffixes = preview.affixes[slot];
  const level = preview.enhances[slot];
  const gem = slot === 'mainHand' && preview.gem;
  return { item, ...(gem && { gem }), equipped: preview.slot !== slot, ...(itemAffixes ? { affixes: itemAffixes } : {}), ...(level ? { enhance: level } : {}) };
}

type TooltipOwner = object | string | number;
type Placement =
  | { kind: 'pointer'; x: number; y: number }
  | { kind: 'element'; element: HTMLElement };

interface TooltipState {
  owner: TooltipOwner;
  request: ItemTooltipRequest;
  placement: Placement;
}

function number(value: number, digits = 1): string {
  return String(Number(value.toFixed(digits)));
}

function signed(value: number, suffix = '', digits = 1): string {
  const rounded = Number(value.toFixed(digits));
  return `${rounded > 0 ? '+' : ''}${number(rounded, digits)}${suffix}`;
}

function reduction(armor: number): number {
  return (100 * armor) / (100 + armor);
}

/** 换装前后分别计算整套装备的有效总值，避免把超出敏捷上限的部分算作收益。 */
function attributeChanges(equipment: Equipment, gem: GemId | undefined, preview: ReturnType<typeof equipmentPreview>,
  level: number, classId?: CharacterClass, allocation?: AttributePoints): ItemTooltipComparison[] {
  if (!preview.slot || !classId || !allocation) return [];
  const totals = (gear: Equipment, socket?: GemId) =>
    attributeStats(classId, level, allocation, equipmentAttributes(classId, allocation, gear, socket)).total;
  const before = totals(equipment, gem), after = totals(preview.equipment, preview.gem);
  return ATTRIBUTE_KEYS.filter(key => before[key] !== after[key]).map(key => ({
    label: ATTRIBUTE_LABELS[key], before: String(before[key]), after: String(after[key]),
    delta: signed(after[key] - before[key]), tone: after[key] > before[key] ? 'good' : 'bad',
  }));
}

function category(item: ItemId): string {
  const def = ITEMS[item];
  if (item === 'gold') return '货币';
  if (def.slot) return SLOT_NAMES[def.slot];
  return def.usable ? '补给' : '战利品';
}

/** 只生成可测试的数据，DOM 提示框和背包详情共用相同的权威物品定义。 */
export function buildItemTooltip(
  request: ItemTooltipRequest,
  equipment: Equipment = {},
  level = 1,
  equippedAffixes: AffixMap = {},
  equippedEnhance: EnhanceMap = {},
  classId?: CharacterClass,
  rank?: number,
  equippedGem?: GemId,
  allocation?: AttributePoints,
): ItemTooltipModel {
  const { item } = request;
  const def = ITEMS[item];
  const enhance = request.enhance ?? 0;
  const bonus = enhanceBonuses(enhance);
  const wrongClass = def.slot && classId && !canEquipClass(classId, item);
  const preview = equipmentPreview(equipment, equippedAffixes, equippedEnhance, wrongClass ? undefined : request, equippedGem);
  const setInfo = setInfoFor(item, preview.equipment);
  const stats: ItemTooltipStat[] = [];
  if (def.weapon) stats.push({ label: '宝石孔', value: request.gem ? ITEMS[request.gem].name : '空' });
  if (def.classOnly) stats.push({label:'职业', value:CLASS_NAMES[def.classOnly]});
  stats.push(...itemAttributes(item));
  for (const affix of request.affixes ?? []) {
    stats.push({ label: AFFIX_LABELS[affix.kind], value: `+${Math.round(affixValue(affix) * 100)}%` });
  }
  const enchantment = weaponEnchantment(item);
  if (enchantment) stats.push({ label: '附魔', value: enchantment.name });
  if (def.weapon) {
    stats.push({ label: '攻击力', value: `+${attackDamage(item, enhance) - PLAYER_ATTACK_DAMAGE}` });
    stats.push({ label: '攻击间隔', value: `${number(def.weapon.interval / 1000, 2)} 秒` });
    const range = weaponRangeLabel(item, level, classId);
    if (range) stats.push({ label: '射程', value: range });
    if (def.weapon.magazineSize) stats.push({ label: '弹匣', value: `${def.weapon.magazineSize} 发 · 无限备用弹药` });
    if (def.weapon.reloadMs) stats.push({ label: '换弹时间', value: `${def.weapon.reloadMs / 1000} 秒` });
    if (isTwoHanded(def)) {
      const legacy = request.equipped && equipment.mainHand === item && equipment.offHand;
      stats.push({ label: '双手', value: legacy ? '原有盾牌保留，换装后不可再搭配' : '占用主手，装备时清空副手' });
    } else if (def.classOnly === 'knight') {
      stats.push({ label: '单手', value: '可搭配盾牌' });
    }
  }
  if (def.armor) stats.push({ label: '护甲', value: `+${Math.round(def.armor * (1 + bonus.armor))}` });
  if (def.regen) stats.push({ label: '休息加成', value: `+${number(def.regen, 2)}/秒` });
  if (def.sparkBonus) {
    stats.push({ label: '星火过载', value: `普攻造成伤害积 1 层，持续 ${SPARK_LIFETIME_MS / 1000} 秒。满 ${SPARK_MAX_STACKS} 层后下一次射击技能伤害 +${Math.round(def.sparkBonus * 100)}%` });
  }
  if (def.staffWeapon) {
    stats.push({ label: '法术伤害', value: `+${number((def.staffWeapon.spellPower + bonus.spellPower) * 100)}%` });
    stats.push({ label: '法力回复', value: `+${number(def.staffWeapon.manaRegen)}/秒` });
    stats.push({ label: '星穹共鸣', value: `站定 ${number(def.staffWeapon.stillMs / 1000)} 秒后法术伤害 +${Math.round(def.staffWeapon.stillSpellPower * 100)}%` });
    stats.push({ label: '法术射程', value: `+${def.staffWeapon.spellRange} 米` });
  }
  if (def.manaRestore) stats.push({ label: '使用效果', value: `恢复 ${def.manaRestore} 点法力 · 仅法师` });
  if (def.heal) {
    stats.push({
      label: '使用效果',
      value: `${item === 'bandage' ? '脱战站定后' : ''}恢复 ${def.heal} 点生命`,
    });
  }
  if (def.useEffect) stats.push({ label: '使用效果', value: def.description ?? '使用后生效' });
  if (def.requiredLevel) stats.push({ label: '需求等级', value: `${def.requiredLevel} 级`,
    ...(level < def.requiredLevel ? { tone: 'bad' as const } : {}) });
  if (def.set) stats.push({ label: '军衔', value: rankRequirement(item, rank),
    ...(!meetsRank(item, rank) ? { tone: 'bad' as const } : {}) });
  if (def.weapon?.brokenMonsterBonus) stats.push({ label: '破甲伤害', value: `+${Math.round(def.weapon.brokenMonsterBonus * 100)}%` });

  let status: string | undefined;
  const comparisons = attributeChanges(equipment, equippedGem, preview, level, classId, allocation);
  if (def.slot) {
    if (request.equipped) status = '当前已装备';
    else if (wrongClass) status = '当前职业不可穿戴';
    else if (!preview.slot) status = '已装备同款';
    else {
      const before = combatStats(equipment, equippedAffixes, equippedEnhance, classId, level);
      const after = combatStats(preview.equipment, preview.affixes, preview.enhances, classId, level);
      const values = [
        {
          label: '攻击力', before: levelDamage(before.damage, level), after: levelDamage(after.damage, level),
          format: (value: number) => number(value), suffix: '', lowerIsBetter: false,
        },
        {
          label: '攻击间隔', before: before.interval / 1000, after: after.interval / 1000,
          format: (value: number) => `${number(value, 2)}秒`, suffix: '秒', lowerIsBetter: true,
        },
        {
          label: '法术伤害', before: before.mage.spellPower * 100, after: after.mage.spellPower * 100,
          format: (value: number) => `${number(value)}%`, suffix: '%', lowerIsBetter: false,
        },
        {
          label: '减伤', before: reduction(before.armor), after: reduction(after.armor),
          format: (value: number) => `${number(value)}%`, suffix: '%', lowerIsBetter: false,
        },
        {
          label: '休息加成', before: before.campHealBonus, after: after.campHealBonus,
          format: (value: number) => `${number(value, 2)}/秒`, suffix: '/秒', lowerIsBetter: false,
        },
      ];
      for (const [label, key, digits] of [
        ['暴击率', 'critRate', 0], ['暴击伤害', 'critDamage', 0], ['吸血', 'lifesteal', 0], ['反甲', 'thorns', 0],
      ] as const) {
        values.push({
          label,
          before: before[key] * 100, after: after[key] * 100,
          format: (value: number) => `${number(value, digits)}%`, suffix: '%', lowerIsBetter: false,
        });
      }
      for (const value of values) {
        const delta = value.after - value.before;
        if (Math.abs(delta) < 0.001) continue;
        const better = value.lowerIsBetter ? delta < 0 : delta > 0;
        comparisons.push({
          label: value.label,
          before: value.format(value.before),
          after: value.format(value.after),
          delta: signed(delta, value.suffix, value.suffix.endsWith('秒') ? 2 : 1),
          tone: better ? 'good' : 'bad',
        });
      }
      if (preview.gem !== equippedGem) {
        const before = equippedGem ? ITEMS[equippedGem].name : '空';
        const after = preview.gem ? ITEMS[preview.gem].name : '空';
        status = `宝石孔：${before} → ${after}`;
      } else if (!comparisons.length) status = '战斗属性无变化';
    }
  }

  return {
    item,
    name: enhanceName(def.name, enhance),
    quality: def.quality,
    meta: `${QUALITY_NAMES[def.quality]} · ${def.tier} 阶 · ${category(item)}`,
    ...(request.count === undefined ? {} : { count: request.count.toLocaleString('zh-CN') }),
    ...(def.stackSize <= 1 ? {} : { stackSize: String(def.stackSize) }),
    ...(status ? { status } : {}),
    stats,
    ...(def.description ? { description: def.description } : {}),
    ...(setInfo ? {
      set: {
        name: setInfo.name,
        pieces: setInfo.pieces,
        total: setInfo.total,
        progress: setInfo.progress,
        bonuses: setInfo.bonuses.map(bonus => ({
          pieces: bonus.pieces,
          name: bonus.name,
          description: bonus.description,
          active: bonus.active,
        })),
      },
    } : {}),
    comparisons,
    ...(def.buyPrice === undefined ? {} : { buyPrice: `${def.buyPrice.toLocaleString('zh-CN')} 金币` }),
    ...(def.sellPrice === undefined ? {} : { sellPrice: `${def.sellPrice.toLocaleString('zh-CN')} 金币` }),
  };
}

function naturallyFocusable(element: HTMLElement): boolean {
  return element.matches('button, a[href], input, select, textarea, summary, [tabindex]');
}

/** 全游戏共用一个提示框，避免面板与场景各自留下互相遮挡的浮层。 */
export class ItemTooltip {
  readonly element = document.createElement('aside');
  private equipment: Equipment = {};
  private affixes: AffixMap = {};
  private gem?: GemId;
  private allocation?: AttributePoints;
  private enhances: EnhanceMap = {};
  private classId?: CharacterClass;
  private level = 1;
  private rank?: number;

  setRank(rank?: number): void { this.rank = rank; this.hide(); }
  private active?: TooltipState;
  private pending?: TooltipState;
  private timer?: number;
  private describedElement?: HTMLElement;
  private readonly boundRequests = new WeakMap<HTMLElement, () => ItemTooltipRequest | null>();

  constructor() {
    this.element.id = TOOLTIP_ID;
    this.element.className = 'item-tooltip';
    this.element.setAttribute('role', 'tooltip');
    this.element.hidden = true;
    document.body.append(this.element);
    document.fonts?.addEventListener('loadingdone', () => {
      if (this.active) this.position(this.active.placement);
    });
    window.addEventListener('resize', this.hideAll);
    window.addEventListener('scroll', this.hideAll, true);
    document.addEventListener('keydown', this.onKeyDown, true);
  }

  setEquipment(equipment: Equipment, affixes: AffixMap = {}, enhances: EnhanceMap = {}, gem?: GemId): void {
    this.gem = gem;
    this.equipment = { ...equipment };
    this.affixes = { ...affixes };
    this.enhances = { ...enhances };
    this.refresh();
  }

  setPlayer(level: number, classId: CharacterClass): void {
    this.level = level;
    this.classId = classId;
    this.refresh();
  }

  setAllocation(allocation?: AttributePoints): void {
    this.allocation = allocation;
    this.refresh();
  }

  attributeChanges(preview: ReturnType<typeof equipmentPreview>): ItemTooltipComparison[] {
    return attributeChanges(this.equipment, this.gem, preview, this.level, this.classId, this.allocation);
  }

  /** 给 DOM 物品入口接入鼠标悬停与键盘焦点；触摸产生的焦点不会弹提示。 */
  bind(element: HTMLElement, request: () => ItemTooltipRequest | null, focusable = true): void {
    this.boundRequests.set(element, request);
    if (focusable && !naturallyFocusable(element)) element.tabIndex = 0;
    element.addEventListener('pointerenter', event => {
      if (!this.finePointer(event)) return;
      const value = request();
      if (value) this.hover(element, value, event.clientX, event.clientY);
    });
    element.addEventListener('pointermove', event => {
      if (!this.finePointer(event)) return;
      const value = request();
      if (value) this.hover(element, value, event.clientX, event.clientY);
    });
    element.addEventListener('pointerleave', () => this.hide(element));
    element.addEventListener('pointerdown', () => this.hide(element));
    element.addEventListener('contextmenu', () => this.hide(element));
    element.addEventListener('dragstart', () => this.hide(element));
    element.addEventListener('focus', () => {
      // 鼠标和触摸点击也会聚焦按钮，只有键盘焦点环出现时才补一份焦点提示。
      queueMicrotask(() => {
        if (!element.matches(':focus-visible')) return;
        const value = request();
        if (value) this.show({ owner: element, request: value, placement: { kind: 'element', element } });
      });
    });
    element.addEventListener('blur', () => this.hide(element));
  }

  hover(owner: TooltipOwner, request: ItemTooltipRequest, x: number, y: number): void {
    const placement: Placement = { kind: 'pointer', x, y };
    if (this.active?.owner === owner) {
      const changed = this.active.request.item !== request.item ||
        this.active.request.count !== request.count || this.active.request.equipped !== request.equipped ||
        this.active.request.enhance !== request.enhance || this.active.request.gem !== request.gem;
      this.active = { owner, request, placement };
      if (changed) this.render(request);
      this.position(placement);
      return;
    }
    if (this.pending?.owner === owner) {
      this.pending = { owner, request, placement };
      return;
    }
    this.hide();
    this.pending = { owner, request, placement };
    this.timer = window.setTimeout(() => {
      const pending = this.pending;
      this.pending = undefined;
      this.timer = undefined;
      if (pending) this.show(pending);
    }, HOVER_DELAY_MS);
  }

  hide(owner?: TooltipOwner): void {
    if (owner !== undefined && this.pending?.owner !== owner && this.active?.owner !== owner) return;
    if (this.timer !== undefined) window.clearTimeout(this.timer);
    this.timer = undefined;
    this.pending = undefined;
    this.active = undefined;
    this.element.hidden = true;
    this.removeDescription();
  }

  readonly hideAll = (): void => this.hide();

  private finePointer(event: PointerEvent): boolean {
    return event.buttons === 0 && (event.pointerType === 'mouse' || event.pointerType === 'pen');
  }

  private show(state: TooltipState): void {
    this.hide();
    this.active = state;
    this.render(state.request);
    if (state.owner instanceof HTMLElement) this.addDescription(state.owner);
    this.element.style.visibility = 'hidden';
    this.element.hidden = false;
    this.position(state.placement);
    this.element.style.visibility = '';
  }

  private refresh(): void {
    if (!this.active) return;
    if (this.active.owner instanceof HTMLElement) {
      const request = this.boundRequests.get(this.active.owner)?.();
      if (!request) {
        this.hide();
        return;
      }
      this.active = { ...this.active, request };
    }
    this.render(this.active.request);
    this.position(this.active.placement);
  }

  private render(request: ItemTooltipRequest): void {
    if (request.equipped && ITEMS[request.item].weapon) request = { ...request, gem: this.gem };
    const model = buildItemTooltip(request, this.equipment, this.level, this.affixes, this.enhances,
      this.classId, this.rank, this.gem, this.allocation);
    this.element.dataset.quality = model.quality;
    if (model.set) this.element.dataset.set = 'true';
    else delete this.element.dataset.set;
    const header = document.createElement('header');
    const heading = document.createElement('div');
    heading.className = 'item-tooltip-heading';
    heading.append(uiText('item-tooltip-name', model.name), uiText('item-tooltip-meta', model.meta));
    header.append(itemIcon(model.item), heading);

    const facts = document.createElement('dl');
    facts.className = 'item-tooltip-facts';
    const fact = (label: string, value: string, tone?: ItemTooltipTone) => {
      const row = document.createElement('div');
      if (tone) row.dataset.tone = tone;
      const term = document.createElement('dt');
      term.textContent = label;
      const description = document.createElement('dd');
      description.textContent = value;
      row.append(term, description);
      facts.append(row);
    };
    if (model.count !== undefined) fact('数量', model.count);
    if (model.stackSize !== undefined) fact('堆叠上限', model.stackSize);
    for (const stat of model.stats) fact(stat.label, stat.value, stat.tone);
    if (model.status) fact('装备状态', model.status, 'muted');

    const content: Node[] = [header];
    if (facts.childElementCount) content.push(facts);
    if (model.description) content.push(uiText('item-tooltip-description', model.description));
    if (model.set) {
      const section = document.createElement('section');
      section.className = 'item-tooltip-set';
      const title = document.createElement('h4');
      title.textContent = `${model.set.name}套装 · ${model.set.progress}`;
      const set = ITEMS[request.item].set;
      if (set) title.prepend(rankEmblem(EQUIPMENT_SETS[set].requiredRank));
      section.append(title);
      for (const bonus of model.set.bonuses) {
        const row = document.createElement('div');
        row.dataset.active = bonus.active ? 'true' : 'false';
        row.append(
          uiText('item-tooltip-set-label', `${bonus.pieces} 件 · ${bonus.name}`),
          uiText('item-tooltip-set-desc', bonus.description),
        );
        section.append(row);
      }
      content.push(section);
    }
    if (model.comparisons.length) {
      const section = document.createElement('section');
      section.className = 'item-tooltip-comparison';
      const title = document.createElement('h4');
      title.textContent = '装备后变化';
      section.append(title);
      for (const comparison of model.comparisons) {
        const row = document.createElement('div');
        row.dataset.tone = comparison.tone;
        row.append(
          uiText('item-tooltip-compare-label', comparison.label),
          uiText('item-tooltip-compare-values', `${comparison.before} → ${comparison.after}`),
          uiText('item-tooltip-compare-delta', comparison.delta),
        );
        section.append(row);
      }
      content.push(section);
    }
    if (model.buyPrice || model.sellPrice) {
      const prices = document.createElement('footer');
      prices.className = 'item-tooltip-prices';
      if (model.buyPrice) prices.append(uiText('item-tooltip-price', `商店买价 ${model.buyPrice}`));
      if (model.sellPrice) prices.append(uiText('item-tooltip-price', `商店售价 ${model.sellPrice}`));
      content.push(prices);
    }
    this.element.replaceChildren(...content);
  }

  private position(placement: Placement): void {
    if (this.element.hidden) return;
    const bounds = this.element.getBoundingClientRect();
    let left: number;
    let top: number;
    if (placement.kind === 'pointer') {
      left = placement.x + POINTER_OFFSET;
      top = placement.y + POINTER_OFFSET;
      if (left + bounds.width > window.innerWidth - EDGE_GAP) left = placement.x - bounds.width - POINTER_OFFSET;
      if (top + bounds.height > window.innerHeight - EDGE_GAP) top = placement.y - bounds.height - POINTER_OFFSET;
    } else {
      const anchor = placement.element.getBoundingClientRect();
      left = anchor.right + EDGE_GAP;
      top = anchor.top;
      if (left + bounds.width > window.innerWidth - EDGE_GAP) left = anchor.left - bounds.width - EDGE_GAP;
      if (top + bounds.height > window.innerHeight - EDGE_GAP) top = anchor.bottom - bounds.height;
    }
    const maxLeft = Math.max(EDGE_GAP, window.innerWidth - bounds.width - EDGE_GAP);
    const maxTop = Math.max(EDGE_GAP, window.innerHeight - bounds.height - EDGE_GAP);
    this.element.style.left = `${Math.max(EDGE_GAP, Math.min(left, maxLeft))}px`;
    this.element.style.top = `${Math.max(EDGE_GAP, Math.min(top, maxTop))}px`;
  }

  private addDescription(element: HTMLElement): void {
    this.removeDescription();
    const ids = new Set((element.getAttribute('aria-describedby') ?? '').split(/\s+/).filter(Boolean));
    ids.add(TOOLTIP_ID);
    element.setAttribute('aria-describedby', [...ids].join(' '));
    this.describedElement = element;
  }

  private removeDescription(): void {
    const element = this.describedElement;
    this.describedElement = undefined;
    if (!element) return;
    const ids = (element.getAttribute('aria-describedby') ?? '').split(/\s+/).filter(id => id && id !== TOOLTIP_ID);
    if (ids.length) element.setAttribute('aria-describedby', ids.join(' '));
    else element.removeAttribute('aria-describedby');
  }

  private readonly onKeyDown = (event: KeyboardEvent): void => {
    if (event.key !== 'Escape' || !this.active) return;
    event.preventDefault();
    event.stopPropagation();
    this.hide();
  };
}
