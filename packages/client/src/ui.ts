import { ATTRIBUTE_KEYS, MILITARY_STYLES, MILITARY_STEEL_FILTER, CLASS_NAMES, ITEMS, isTwoHanded, attackDamage, attackProfile, canEquipClass, enhanceBonuses, PLAYER_ATTACK_DAMAGE } from '@mmo/shared';
import type { CharacterClass, Faction, ItemId } from '@mmo/shared';
import { equipmentIcon } from './equipmentIcons';
import { weaponEnchantment } from './enchantments';
import stonewatch from './assets/stonewatch.svg';
import tidebound from './assets/tidebound.svg';

type UiIcon = ItemId | import('@mmo/shared').SkillId
  | 'fire-bolt' | 'frost-spell' | 'arcane-shield' | 'arcane-burst'
  | 'charged-strike' | 'guard' | 'battle-fury' | 'dodge' | 'armor-break' | 'repel' | 'target' | 'jump'
  | 'head' | 'chest' | 'hands' | 'mainHand' | 'offHand' | 'legs' | 'feet'
  | 'crest' | 'bag' | 'sound' | 'mute' | 'fist' | 'shop' | 'close' | 'skull' | 'settings' | 'chat' | 'lock' | 'rotate-left' | 'rotate-right';

export const FACTION_CRESTS: Record<Faction, string> = { stonewatch, tidebound };

export function factionCrest(faction: Faction): HTMLImageElement {
  const image = document.createElement('img');
  image.className = 'faction-crest';
  image.src = FACTION_CRESTS[faction];
  image.alt = '';
  return image;
}

/** 创建一枚来自本地 SVG 精灵图的图标。 */
export function uiIcon(name: UiIcon, extraClass = ''): SVGSVGElement {
  const icon = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
  icon.classList.add('ui-icon', `ui-icon-${name}`);
  if (extraClass) icon.classList.add(extraClass);
  icon.setAttribute('viewBox', name === 'crest' ? '0 0 64 64' : name === 'close' ? '0 0 24 24' : '0 0 32 32');
  icon.setAttribute('aria-hidden', 'true');
  icon.setAttribute('focusable', 'false');

  const use = document.createElementNS('http://www.w3.org/2000/svg', 'use');
  use.setAttribute('href', `${import.meta.env.BASE_URL}ui/icons.svg#${name}`);
  icon.append(use);
  return icon;
}

// 图集按 tools/models/build-items.mjs 中的顺序排布，基础三件仍用手工 SVG 图标。
const QUATERNIUS_ATLAS_ITEMS: readonly ItemId[] = [
  'greater_potion', 'carrot', 'iron_key', 'old_book', 'scroll', 'bottle', 'pouch', 'rope',
  'whetstone', 'candle', 'wooden_bucket', 'mug', 'cutlery', 'adventurer_bag', 'coin_relic', 'gold_key',
  'chalice', 'spellbook', 'small_bottles', 'chain', 'torch', 'metal_bucket', 'iron_pot', 'bronze_vase',
  'sealed_scroll', 'royal_vase', 'battle_sigil',
];
const ADVANCED_ITEM_ICONS: readonly ItemId[] = [
  'rations', 'concentrated_potion', 'treasure_scroll', 'fire_resist_potion',
  'refined_iron', 'guard_bone', 'rift_crystal', 'dragon_ember',
];

export function itemIcon(item: ItemId): HTMLElement {
  const icon = document.createElement('span');
  icon.className = `item-icon ${item}`;
  const def = ITEMS[item];
  if (def.set && def.set !== 'scavenger') {
    const style = MILITARY_STYLES[def.tier - 1]!;
    icon.style.setProperty('--uniform-base', '#' + style.base.toString(16).padStart(6, '0'));
    icon.style.setProperty('--uniform-trim', '#' + style.trim.toString(16).padStart(6, '0'));
    icon.style.setProperty('--uniform-filter', style.iconFilter);
    icon.classList.add('uniform-art');
  }
  const sprite = equipmentIcon(item);
  if (ITEMS[item].quality === 'legendary') icon.classList.add('legendary-art');
  if (sprite && sprite.index === undefined) {
    const art = document.createElement('img');
    art.className = 'quaternius-pistol-art';
    art.src = `${import.meta.env.BASE_URL}ui/${sprite.file}`;
    art.alt = '';
    icon.append(art);
    return icon;
  }
  if (sprite && sprite.index !== undefined) {
    const art = document.createElement('span');
    art.className = sprite.file === 'quaternius-weapons.webp' ? 'quaternius-weapon-art' : 'quaternius-outfit-art';
    art.style.backgroundPosition = `${(sprite.index % 6) * 20}% ${Math.floor(sprite.index / 6) * 25}%`;
    icon.append(art);
    return icon;
  }
  if (item === 'mana_potion' || item === 'greater_mana_potion') {
    const art = document.createElement('span'); art.className = 'mage-item-art';
    art.style.backgroundPosition = item === 'mana_potion' ? '0 0' : '100% 0'; icon.append(art); return icon;
  }
  const advanced = ADVANCED_ITEM_ICONS.indexOf(item === 'military_steel' ? 'refined_iron' : item);
  if (advanced >= 0) {
    const art = document.createElement('span');
    art.className = 'advanced-item-art';
    if (item === 'military_steel') art.style.filter = MILITARY_STEEL_FILTER;
    art.style.backgroundPosition = `${advanced * 100 / 7}% 0`;
    icon.append(art);
    return icon;
  }
  // 绷带复用同一 Quaternius 卷轴模型的图标，不再保留旧程序化图集。
  const visual = item === 'bandage' ? 'scroll' : item;
  const quaternius = QUATERNIUS_ATLAS_ITEMS.indexOf(visual);
  if (quaternius >= 0) {
    const art = document.createElement('span');
    art.className = 'quaternius-item-art';
    art.style.backgroundPosition = `${(quaternius % 8) * 100 / 7}% ${Math.floor(quaternius / 8) * 100 / 3}%`;
    icon.append(art);
    return icon;
  }
  icon.append(uiIcon(item));
  return icon;
}

export function weaponRangeLabel(item: ItemId, level: number, classId?: CharacterClass): string | undefined {
  const base = ITEMS[item].weapon?.range;
  if (!base) return;
  const range = classId === 'archer' && canEquipClass(classId, item)
    ? attackProfile({ mainHand: item }, level).range : base;
  return `${range} 米${range > base ? '（含鹰眼）' : ''}`;
}

export const ATTRIBUTE_LABELS = { strength: '力量', dexterity: '敏捷', intelligence: '智慧' } as const;

/** 装备本身的数值不含宝石，也不受当前角色的敏捷上限影响。 */
export function itemAttributes(...items: ItemId[]) {
  return ATTRIBUTE_KEYS.flatMap(key => {
    const total = items.reduce((sum, item) => sum + (ITEMS[item].attributes?.[key] ?? 0), 0);
    return total ? [{ label: ATTRIBUTE_LABELS[key], value: `+${total}` }] : [];
  });
}

export function itemNote(item: ItemId, enhance = 0, level = 1, classId?: CharacterClass): string {
  const bonus = enhanceBonuses(enhance);
  const def = ITEMS[item];
  const focus = def.staffWeapon;
  const enchantment = weaponEnchantment(item);
  return [
    def.classOnly && CLASS_NAMES[def.classOnly],
    isTwoHanded(def) ? '双手 · 不能搭配盾牌' : def.weapon ? '单手' : '',
    ...itemAttributes(item).map(({ label, value }) => `${label} ${value}`),
    def.weapon && `攻击力 +${attackDamage(item, enhance) - PLAYER_ATTACK_DAMAGE}`,
    def.sparkBonus && `星火过载 +${Math.round(def.sparkBonus * 100)}%`,
    focus && `法伤 +${Number(((focus.spellPower + bonus.spellPower) * 100).toFixed(1))}%`,
    enchantment && `附魔 · ${enchantment.name}`,
    def.weapon?.range && `射程 ${weaponRangeLabel(item, level, classId)}`,
    def.weapon?.magazineSize && `弹匣 ${def.weapon.magazineSize} 发`,
    def.weapon?.reloadMs && `换弹 ${def.weapon.reloadMs / 1000} 秒`,
    def.manaRestore && `恢复 ${def.manaRestore} 点法力 · 仅法师`,
    def.heal && `${item === 'bandage' ? '脱战站定后' : ''}恢复 ${def.heal} 点生命`,
    def.armor && `护甲 +${Math.round(def.armor * (1 + bonus.armor))}`,
    def.regen && `休息时生命回复 +${def.regen}/秒`,
    def.description,
  ].filter(Boolean).join(' · ');
}

export function uiText(className: string, content: string): HTMLElement {
  const element = document.createElement('span');
  element.className = className;
  element.textContent = content;
  return element;
}

/** 高频变化的纯文字保留原文本节点，避免反复移除和插入子节点触发 HUD 的 :has() 匹配。 */
export function updateText(element: HTMLElement, text: string): void {
  if (element.textContent === text) return;
  const child = element.firstChild;
  if (text && child && child.nodeType === Node.TEXT_NODE && !child.nextSibling) child.nodeValue = text;
  else element.textContent = text;
}

/** 这些布尔属性即使重复写入相同值也会触发属性变更通知和样式检查。 */
export function updateHidden(element: HTMLElement, hidden: boolean): void {
  if (element.hidden !== hidden) element.hidden = hidden;
}

export function updateDisabled(button: HTMLButtonElement, disabled: boolean): void {
  if (button.disabled !== disabled) button.disabled = disabled;
}

/** 保持进度条的布局宽度不变，浏览器可以在合成时完成两次快照之间的过渡。 */
export function updateMeterFill(fill: HTMLElement, fraction: number): void {
  fill.style.transform = `scaleX(${Math.min(1, Math.max(0, fraction))})`;
}
