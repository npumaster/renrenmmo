import { describe, expect, it } from 'vitest';
import { ATTRIBUTE_KEYS, EMPTY_ALLOCATION, ITEM_IDS, ITEMS, prepareEquipFromBag, readBag } from '@mmo/shared';
import { BagPanel } from '../src/bag';
import { itemNote } from '../src/ui';
import { ItemTooltip, buildItemTooltip, equipmentPreview, equipmentSlotTooltipRequest } from '../src/itemTooltip';

describe('物品属性提示数据', () => {
  it('所有装备的详情和提示都列出非零固定加成，强化与宝石不计入此项', () => {
    const labels = { strength: '力量', dexterity: '敏捷', intelligence: '智慧' };
    for (const item of ITEM_IDS) {
      if (!ITEMS[item].slot) continue;
      const bonus = ITEMS[item].attributes!;
      const note = itemNote(item, 10);
      const { stats } = buildItemTooltip({ item, equipped: true, enhance: 10,
        gem: ITEMS[item].weapon ? 'gem_red_3' : undefined });
      const expected = ATTRIBUTE_KEYS.filter(key => bonus[key]).map(key => ({
        label: labels[key], value: `+${bonus[key]}`,
      }));
      expect(stats.filter(row => Object.values(labels).includes(row.label)), item).toEqual(expected);
      for (const { label, value } of expected) expect(note, item).toContain(`${label} ${value}`);
    }
  });

  it('同款武器换宝石按永久加点后的有效总值对比，敏捷满时不显示虚增', () => {
    const gear = { mainHand: 'bow_1' } as const;
    const compare = (dexterity: number) => buildItemTooltip({ item: 'bow_1', gem: 'gem_green_3' },
      gear, 30, {}, {}, 'archer', undefined, 'gem_red_3', { ...EMPTY_ALLOCATION, dexterity });
    expect(compare(10).comparisons).toEqual([
      { label: '力量', before: '10', after: '7', delta: '-3', tone: 'bad' },
      { label: '敏捷', before: '26', after: '27', delta: '+1', tone: 'good' },
    ]);
    expect(compare(11).comparisons.map(row => row.label)).toEqual(['力量']);
    const robe = buildItemTooltip({ item: 'cloth_head_1' }, { mainHand: 'mage_staff_1' },
      30, {}, {}, 'mage', undefined, 'gem_blue_3', { ...EMPTY_ALLOCATION, intelligence: 2 });
    expect(robe.comparisons.find(row => row.label === '智慧')).toMatchObject({ before: '21', after: '22' });
  });

  it('试穿清除互斥主副手，宝石与正式换装一致，卸盾及卸武器的属性都计入变化', () => {
    const gear = { mainHand: 'blade_1', offHand: 'shield_1' } as const;
    for (const item of ['shield_3', 'hammer_2', 'scavenger_chest'] as const) {
      const bag = readBag({}, [{ item, count: 1 }]);
      const next = prepareEquipFromBag(bag, gear, {}, item, 0, {}, { gem: 'gem_red_2' })!;
      const preview = equipmentPreview(gear, {}, {}, { item }, 'gem_red_2');
      expect(preview.equipment).toEqual(next.equipment);
      expect(preview.gem).toBe(next.socket.gem);
    }
    const model = buildItemTooltip({ item: 'shield_3' }, gear, 30, {}, {}, 'knight', undefined,
      'gem_red_2', EMPTY_ALLOCATION);
    expect(model.comparisons.find(row => row.label === '力量')).toMatchObject({ before: '15', after: '12' });
    const weapon = buildItemTooltip({ item: 'hammer_2' }, gear, 30, {}, {}, 'adventurer', undefined,
      'gem_red_2', EMPTY_ALLOCATION);
    expect(weapon.comparisons.find(row => row.label === '力量')).toMatchObject({ before: '19', after: '16' });
  });

  it('拾荒者通用装备按当前职业计算减伤，跨职业物品不显示试穿属性', () => {
    const knight = { mainHand: 'knight_blade_1', offHand: 'shield_1', chest: 'plate_chest_1' } as const;
    const model = buildItemTooltip({ item: 'scavenger_chest' }, knight, 25, {}, {}, 'knight');
    expect(model.comparisons.find(row => row.label === '减伤')).toMatchObject({
      before: '20.6%', after: '22.5%', tone: 'good',
    });
    expect(buildItemTooltip({ item: 'bow_1' }, knight, 25, {}, {}, 'knight'))
      .toMatchObject({ status: '当前职业不可穿戴', comparisons: [] });
    const mage = buildItemTooltip({ item: 'scavenger_chest' }, {}, 25, {}, {}, 'mage');
    expect(mage.comparisons.find(row => row.label === '减伤')?.after).toBe('13%');
  });

  it('背包刷新保留已装备宝石，空孔或另一颗宝石的同款武器可对比', () => {
    const tooltip: ItemTooltip = Object.create(ItemTooltip.prototype);
    const panel: BagPanel = Object.create(BagPanel.prototype);
    Object.assign(panel, { tooltip, gear: {}, element: { hidden: true }, discardDialog: { inventory() {} } });
    const gear = { mainHand: 'blade_1' } as const;
    const inventory = { gold: 0, slots: [] };
    panel.setInventory(inventory, gear, undefined, {}, {}, {}, 'gem_red_3');
    const gem = tooltip['gem'];
    expect(gem).toBe('gem_red_3');
    const current = equipmentSlotTooltipRequest('mainHand', gear, undefined, {}, [], {}, 0, gem)!;
    expect(buildItemTooltip(current, gear).stats).toContainEqual({ label: '宝石孔', value: '红宝石Ⅲ' });
    const compare = (candidate?: typeof gem) => buildItemTooltip(
      { item: gear.mainHand, gem: candidate }, gear, 30, {}, {}, 'adventurer', undefined, gem);
    expect(compare('gem_red_3').status).toBe('已装备同款');
    expect(compare('gem_green_2').status).toContain('红宝石Ⅲ → 绿宝石Ⅱ');
    expect(compare().status).toContain('红宝石Ⅲ → 空');
    panel.setInventory(inventory, gear);
    expect(tooltip['gem']).toBeUndefined();
  });

  it('同款强化和符文都一致时只查看详情，任一不同则按实际格子试穿', () => {
    const gear = { mainHand: 'mage_staff_7' } as const;
    const enhances = { mainHand: 8 };
    const affixes = { mainHand: [{ kind: 'critRate', tier: 2 } as const] };
    const same = { item: gear.mainHand, enhance: 8, affixes: affixes.mainHand };
    expect(equipmentPreview(gear, affixes, enhances, same)).toEqual({ equipment: gear, affixes, enhances, slot: undefined });
    expect(buildItemTooltip(same, gear, 30, affixes, enhances, 'mage'))
      .toMatchObject({ status: '已装备同款', comparisons: [] });
    const better = { ...same, enhance: 10 };
    const model = buildItemTooltip(better, gear, 30, affixes, enhances, 'mage');
    expect(model.comparisons.find(row => row.label === '法术伤害')?.tone).toBe('good');
    const plain = equipmentPreview(gear, affixes, enhances, { item: gear.mainHand, enhance: 8 });
    expect(plain.slot).toBe('mainHand');
    expect(plain.affixes).toEqual({});
    expect(equipmentSlotTooltipRequest('mainHand', gear, gear.mainHand, affixes, [], enhances, 0))
      .toEqual({ item: gear.mainHand, equipped: false });
    expect(affixes.mainHand).toEqual([{ kind: 'critRate', tier: 2 }]);
    expect(enhances.mainHand).toBe(8);
  });

  it('背包、商店的射程说明和悬浮属性在鹰眼解锁前后相同', () => {
    for (const item of ['pistol_1', 'apprentice_pistol', 'bow_1', 'mage_staff_1'] as const) {
      for (const level of [19, 20, 30]) {
        const range = buildItemTooltip({ item }, {}, level, {}, {}, 'archer').stats.find(row => row.label === '射程')!;
        expect(itemNote(item, 0, level, 'archer')).toContain(`射程 ${range.value}`);
        expect(range.value.includes('鹰眼')).toBe(level >= 20 && item !== 'mage_staff_1');
      }
    }
    expect(itemNote('mage_pistol_7', 0, 30, 'mage')).not.toContain('鹰眼');
  });

  it('试穿只替换对应槽的强化与符文，双手装备清除副手预览，原始装备不变', () => {
    const gear = { mainHand: 'blade_5', offHand: 'shield_3' } as const;
    const enhances = { mainHand: 8, offHand: 7 };
    const affixes = { offHand: [{ kind: 'thorns', tier: 2 } as const] };
    const runes = [{ kind: 'lifesteal', tier: 1 } as const];
    expect(equipmentSlotTooltipRequest('offHand', gear, 'knight_blade_6', affixes, runes, enhances, 4))
      .toEqual({ item: 'shield_3', equipped: true, affixes: affixes.offHand, enhance: 7 });
    expect(equipmentSlotTooltipRequest('mainHand', gear, 'knight_blade_6', affixes, runes, enhances, 4))
      .toEqual({ item: 'knight_blade_6', equipped: false, affixes: runes, enhance: 4 });
    const preview = equipmentPreview(gear, affixes, enhances, { item: 'pistol_6' });
    expect(preview).toEqual({ equipment: { mainHand: 'pistol_6' }, affixes: {}, enhances: {}, slot: 'mainHand' });
    const axe = equipmentPreview(gear, affixes, enhances, { item: 'axe_3', enhance: 4, affixes: runes });
    expect(axe).toEqual({ equipment: { mainHand: 'axe_3' }, affixes: { mainHand: runes }, enhances: { mainHand: 4 }, slot: 'mainHand' });
    expect(buildItemTooltip({ item: 'knight_blade_2' }, gear).stats).toContainEqual({ label: '单手', value: '可搭配盾牌' });
    expect(buildItemTooltip({ item: 'axe_3', equipped: true }, { mainHand: 'axe_3', offHand: 'shield_3' }).stats)
      .toContainEqual({ label: '双手', value: '原有盾牌保留，换装后不可再搭配' });
    expect(gear.offHand).toBe('shield_3');
    expect(enhances).toEqual({ mainHand: 8, offHand: 7 });
    expect(affixes.offHand).toHaveLength(1);
  });

  it('鹰眼只计入游侠可用武器的射程，魔铳强化不显示法师加成', () => {
    const stats = buildItemTooltip({ item: 'mage_pistol_7', enhance: 10 }, {}, 30, {}, {}, 'archer').stats;
    expect(stats).toContainEqual({ label: '射程', value: '11 米（含鹰眼）' });
    expect(stats.find(s => s.label === '星火过载')?.value).toContain('+22%');
    expect(stats.some(s => s.label === '法术伤害' || s.label === '法力回复')).toBe(false);
    expect(buildItemTooltip({ item: 'bow_1' }, {}, 20, {}, {}, 'archer').stats)
      .toContainEqual({ label: '射程', value: '13 米（含鹰眼）' });
    expect(buildItemTooltip({ item: 'mage_staff_1' }, {}, 30, {}, {}, 'archer').stats)
      .toContainEqual({ label: '射程', value: '12 米' });
  });
  it('攻击间隔对比可以看出 50 毫秒的变化', () => {
    const view = buildItemTooltip({ item: 'pistol_7' }, { mainHand: 'pistol_6' }, 30);
    expect(view.comparisons.find(c => c.label === '攻击间隔')).toMatchObject({
      before: '0.8秒', after: '0.75秒', delta: '-0.05秒', tone: 'good',
    });
  });
  it('稀有与传奇武器明示附魔，传奇护甲只标品质和真实来源', () => {
    const blade = buildItemTooltip({ item: 'dragon_blade' });
    expect(blade).toMatchObject({ quality: 'legendary', meta: '传奇 · 8 阶 · 主手', description: '南三桥远古巨龙专属战利品。' });
    expect(blade.stats).toContainEqual({ label: '附魔', value: '烬冠流金' });
    expect(buildItemTooltip({ item: 'pistol_5' }).stats).toContainEqual({ label: '附魔', value: '星纹' });
    for (const item of ['dragon_plate', 'pistol_3'] as const) {
      expect(buildItemTooltip({ item }).stats.some(stat => stat.label === '附魔')).toBe(false);
    }
  });
  it('手枪显示弹匣和射程，试穿比较会计入卸盾造成的护甲损失', () => {
    const tooltip = buildItemTooltip({ item: 'pistol_1' }, { mainHand: 'sword', offHand: 'shield_1' });
    expect(tooltip.stats).toContainEqual({ label: '射程', value: '10 米' });
    expect(tooltip.stats).toContainEqual({ label: '弹匣', value: '8 发 · 无限备用弹药' });
    expect(tooltip.comparisons).toContainEqual(expect.objectContaining({ label: '减伤', tone: 'bad' }));
    expect(equipmentSlotTooltipRequest('offHand', { offHand: 'shield_1' }, 'pistol_1')).toBeNull();
    expect(equipmentSlotTooltipRequest('mainHand', { mainHand: 'pistol_1' }, 'shield_1')).toBeNull();
  });
  it('补给展示数量、堆叠、治疗和买卖价格', () => {
    expect(buildItemTooltip({ item: 'potion', count: 3 })).toMatchObject({
      name: '治疗药水',
      meta: '普通 · 1 阶 · 补给',
      count: '3',
      stackSize: '20',
      stats: [{ label: '使用效果', value: '恢复 40 点生命' }],
      buyPrice: '15 金币',
      sellPrice: '5 金币',
    });
  });

  it('武器同时比较攻击力和攻击间隔，慢武器的间隔差值标为下降', () => {
    const model = buildItemTooltip({ item: 'hammer_2' }, { mainHand: 'blade_1' }, 10);
    expect(model.stats).toEqual([
      { label: '宝石孔', value: '空' },
      { label: '职业', value: '战士' },
      { label: '力量', value: '+1' },
      { label: '攻击力', value: '+21' },
      { label: '攻击间隔', value: '1.1 秒' },
      { label: '双手', value: '占用主手，装备时清空副手' },
      { label: '需求等级', value: '5 级' },
    ]);
    expect(model.comparisons.find(row => row.label === '攻击力')).toMatchObject({ tone: 'good' });
    expect(model.comparisons.find(row => row.label === '攻击间隔')).toMatchObject({
      delta: '+0.4秒',
      tone: 'bad',
    });
  });

  it('护甲回复标为本村和营火通用的休息加成，并保留小数', () => {
    const model = buildItemTooltip({ item: 'plate_chest_1' }, { chest: 'cloth_chest_1' });
    expect(model.comparisons.find(row => row.label === '减伤')?.tone).toBe('good');
    expect(model.comparisons.find(row => row.label === '休息加成')?.tone).toBe('bad');
    expect(buildItemTooltip({ item: 'mail_chest_1' }).stats)
      .toContainEqual({ label: '休息加成', value: '+0.25/秒' });
  });

  it('区分当前穿戴、背包里的同款和无战斗属性变化', () => {
    expect(buildItemTooltip({ item: 'shield_1', equipped: true }, { offHand: 'shield_1' }).status)
      .toBe('当前已装备');
    expect(buildItemTooltip({ item: 'shield_1' }, { offHand: 'shield_1' }).status)
      .toBe('已装备同款');
    expect(buildItemTooltip({ item: 'cloth_head_1' }, { head: 'cloth_head_2' }).comparisons.length)
      .toBeGreaterThan(0);
  });

  it('战利品展示品质、说明和售价，不伪造战斗属性', () => {
    expect(buildItemTooltip({ item: 'sealed_scroll', count: 2 })).toMatchObject({
      meta: '稀有 · 1 阶 · 战利品',
      description: '蜡封仍然完整，没人知道里面记载了什么。',
      stats: [],
      sellPrice: '22 金币',
    });
  });

  it('套装提示按试穿后的件数点亮 3 件和 5 件效果', () => {
    const three = buildItemTooltip({ item: 'scavenger_chest' },
      { head: 'scavenger_head', hands: 'scavenger_hands', feet: 'scavenger_feet' });
    expect(three.stats).toContainEqual({ label: '需求等级', value: '25 级', tone: 'bad' });
    expect(three.stats).toContainEqual({ label: '军衔', value: '需要列兵 · 当前未授衔', tone: 'bad' });
    expect(three.set).toMatchObject({ name: '拾荒者', pieces: 4, total: 5 });
    expect(three.set!.bonuses.map(bonus => [bonus.pieces, bonus.active])).toEqual([[3, true], [5, false]]);

    const full = buildItemTooltip({ item: 'scavenger_chest' }, {
      head: 'scavenger_head', chest: 'scavenger_chest', hands: 'scavenger_hands',
      legs: 'scavenger_legs', feet: 'scavenger_feet',
    });
    expect(full.set).toMatchObject({ pieces: 5 });
    expect(full.set!.bonuses.every(bonus => bonus.active)).toBe(true);
    expect(buildItemTooltip({ item: 'cloth_feet_2' }).set).toBeUndefined();
  });

  it('法师套装提示按 2／4／5 件点亮并显示军衔门槛', () => {
    const model = buildItemTooltip({ item: 'mil_mage_1_head' }, {
      head: 'mil_mage_1_head',
      chest: 'mil_mage_1_chest',
    });
    expect(model.stats).toContainEqual({ label: '军衔', value: '需要列兵 · 当前未授衔', tone: 'bad' });
    expect(model.stats.some(stat => stat.label === '需求等级')).toBe(false);
    const top = buildItemTooltip({ item: 'mil_mage_7_head' }, {}, 1, {}, {}, 'mage', 15);
    expect(top.stats).toContainEqual({ label: '军衔', value: '需要大元帅 · 当前大元帅' });
    expect(top.stats.some(stat => stat.label === '需求等级')).toBe(false);
    expect(buildItemTooltip({ item: 'firststar_head' }).set).toBeUndefined();
    const mixed = buildItemTooltip({ item: 'mil_mage_1_head' }, {
      chest: 'mil_mage_7_chest', hands: 'mil_mage_5_hands', legs: 'mil_mage_4_legs', feet: 'mil_mage_2_feet',
    });
    expect(mixed.set?.progress).toBe('5/5（含高阶 4 件）');
    expect(mixed.set?.bonuses.filter(b => b.active).map(b => b.pieces)).toEqual([5]);
    expect(model.set?.progress).toBe('2/5');
    expect(model.set).toMatchObject({ name: '列兵秘法', pieces: 2, total: 5 });
    expect(model.set!.bonuses.map(bonus => [bonus.pieces, bonus.active])).toEqual([[2, true], [4, false], [5, false]]);
    expect(model.set!.bonuses[0]!.description).toContain('奥术爆破伤害 +10%');
  });

  it('装备槽浮层跟随试穿候选，并且不把候选误标为已装备', () => {
    const equipment = { chest: 'plate_chest_1', mainHand: 'sword' } as const;
    expect(equipmentSlotTooltipRequest('chest', equipment, 'cloth_chest_1')).toEqual({
      item: 'cloth_chest_1',
      equipped: false,
    });
    expect(equipmentSlotTooltipRequest('mainHand', equipment, 'cloth_chest_1')).toEqual({
      item: 'sword',
      equipped: true,
    });
    expect(equipmentSlotTooltipRequest('head', equipment, 'potion')).toBeNull();
  });
});

it('装备门槛变红时仍能预览属性，法伤保留半个百分点', () => {
  const item = { item: 'mage_staff_5' as const, enhance: 5 };
  const low = buildItemTooltip(item, {}, 19);
  expect(low.stats).toContainEqual({ label: '需求等级', value: '20 级', tone: 'bad' });
  expect(low.stats).toContainEqual({ label: '法术伤害', value: '+14.5%' });
  expect(low.comparisons.find(c => c.label === '法术伤害')?.after).toBe('14.5%');
  expect(buildItemTooltip(item, {}, 20).stats).toContainEqual({ label: '需求等级', value: '20 级' });
});
