import { describe, expect, it } from 'vitest';
import {
  ARMOR_SERIES, ITEMS, ITEM_IDS, MAGE_SERIES_IDS, MERIT_OFFERS, STORY_CHAPTERS, WARRIOR_SERIES_IDS,
  canEquip, combatStats, contractXp, dragonStats, duplicateSeriesChance, enhanceBonuses, enhanceCost, exchangeMerit,
  monsterXpMilli, questSnapshot, readBag, readQuestState, storyXp, weeklyOffer, weeklyReward,
} from '../src';

describe('成长与任务存档', () => {
  it('先限制越级基数再算精锐、低级衰减、起步加成与贡献', () => {
    expect([1, 5, 6, 7, 8, 9, 10, 20, 30].map(l => monsterXpMilli(l, false, l)))
      .toEqual([6000, 3000, 4000, 4000, 5000, 5000, 6000, 16000, 26000]);
    expect(monsterXpMilli(30, true, 4)).toBe(12000);
    expect(monsterXpMilli(30, true, 9)).toBe(10500);
    expect([8, 9, 11, 12].map(l => monsterXpMilli(5, false, l))).toEqual([3000, 1500, 1500, 300]);
    expect(monsterXpMilli(1, false, 8, .1, .15)).toBe(35);
    expect(monsterXpMilli(5, false, 5, 2)).toBe(3000);
    expect(monsterXpMilli(5, false, 5, 0)).toBe(0);
  });

  it('八章共 9950，委托按类型和难度计算，周悬赏按生成等级分档', () => {
    expect(STORY_CHAPTERS.reduce((total, c) => total + c.xp, 0)).toBe(9950);
    for (const [kind, xp] of [['hunt', [50, 66, 83]], ['patrol', [20, 33, 46]], ['supply', [7, 17, 26]]] as const)
      expect((['easy', 'normal', 'hard'] as const).map(d => contractXp(kind, d, 15))).toEqual(xp);
    expect(weeklyReward('hunt', 1, 5).xp).toBe(39);
    expect(weeklyReward('hunt', 2, 5).xp).toBe(65);
    expect(weeklyReward('hunt', 3, 15).xp).toBe(396);
    expect(weeklyReward('dragon', 3, 20).xp).toBe(645);
    expect([20,25,30].map(l => dragonStats(l).xp)).toEqual([250,350,450]);
  });

  it('旧档只转换一次，已接和已进入章节沿用原奖，空栏编号失效', () => {
    const now = Date.UTC(2026, 11, 9);
    const state = readQuestState(undefined, 15, now);
    const offer = { ...weeklyOffer(7, state.weekly.week, 0, 0, 15), xp: 990 };
    state.weekly.accepted.push({ offer, offerId: offer.id, slot: 0, count: 0, visited: [] });
    const old = { ...state, rewardVersion: undefined, xpRemainder: undefined, storyChapter: 2,
      active: [{ slot: 0, offerId: 1, count: 2 }] };
    const saved = readQuestState(old, 15, now);
    expect(saved.contractRevisions).toEqual([0,1,1,1,1]);
    expect(saved.weekly.revisions).toEqual([0,1,1,1,1,1]);
    expect(readQuestState(JSON.parse(JSON.stringify(saved)), 15, now)).toEqual(saved);
    const view = questSnapshot(saved, 900002, 15);
    expect(view.storyXp).toBe(1400);
    expect(view.offers[0].xp).toBe(594);
    expect(view.weekly.offers[0]?.xp).toBe(990);
    expect(storyXp(readQuestState({ storyVersion: 1, storyAccepted: true }, 1))).toBe(600);
    expect(storyXp(readQuestState({}, 1))).toBe(700);
    expect(storyXp(readQuestState({ ...saved, storyChapter: 3 }, 15))).toBe(1100);
    expect(readQuestState({ ...saved, xpRemainder: 999 }, 30).xpRemainder).toBe(0);
  });

  it('跨周猎首的展示与交付均降为一档，冻结快照未被覆盖', () => {
    const state = readQuestState(undefined, 25);
    const offer = { ...weeklyOffer(1, state.weekly.week, 4, 0, 25), ...weeklyReward('dragon', 3, 25), kind: 'dragon' as const };
    state.weekly.carried.push({ offerId: offer.id, slot: 4, offer, count: offer.required, carried: true });
    const view = questSnapshot(state, 1, 26);
    expect(view.weekly.carried[0].offer).toMatchObject({ tier: 1, xp: 275, merit: 8, ember: 0 });
    expect(offer.ember).toBe(1);
    expect(offer.tier).toBe(3);
  });
});

describe('装备成长', () => {
  it('140 件军装按军衔解锁，其他装备保留穿戴等级，龙装仅限满级', () => {
    const gear = ITEM_IDS.filter(id => ITEMS[id].slot);
    expect(gear).toHaveLength(398);
    expect(gear.filter(id => ITEMS[id].requiredLevel === undefined)).toHaveLength(140);
    for (const id of gear) {
      const d = ITEMS[id];
      const job = d.classOnly ?? 'adventurer';
      if (d.set?.startsWith('mil_')) {
        expect(d.requiredLevel).toBeUndefined();
        expect(canEquip(job, 1, id, 15)).toBe(true);
        expect(canEquip(job, 30, id)).toBe(false);
        continue;
      }
      expect([1,5,10,15,20,25,30]).toContain(d.requiredLevel);
      if (d.quality === 'legendary') expect(d.requiredLevel).toBe(30);
      expect(canEquip(job, d.requiredLevel! - 1, id, 15)).toBe(false);
      expect(canEquip(job, d.requiredLevel!, id, 15)).toBe(true);
    }
    expect(ITEMS.blade_5.craftLevel).toBeUndefined();
    expect(ITEMS.blade_5.requiredLevel).toBe(20);
    expect([1,2,3,4,5].map(i => ITEMS[('shield_' + i) as keyof typeof ITEMS].requiredLevel)).toEqual([1,5,10,25,30]);
  });

  it('散件基础护甲依序增长，只有前四阶会过滤重复件', () => {
    for (const [sets, totals] of [[WARRIOR_SERIES_IDS, [60,84,96,108,120,144]],
      [MAGE_SERIES_IDS, [48,60,72,84,96,120]]] as const) {
      sets.forEach((set, i) => {
        const parts = Object.values(ARMOR_SERIES[set].items);
        expect(parts.reduce((n, item) => n + ITEMS[item].armor!, 0)).toBe(totals[i]);
        for (const item of parts) expect(duplicateSeriesChance(item)).toBe(i < 4 ? .2 : 1);
      });
    }
    for (const id of ['scavenger_feet', 'plate_hands_2', 'dragon_plate'] as const)
      expect(duplicateSeriesChance(id)).toBe(1);
  });

  it('强化前后段按装备白值累加，法伤保留半个百分点', () => {
    expect(enhanceBonuses(5)).toEqual({ damage: .1, armor: .05, spellPower: .025 });
    expect(enhanceBonuses(6)).toEqual({ damage: .14, armor: .08, spellPower: .04 });
    expect(enhanceBonuses(10)).toEqual({ damage: .30, armor: .20, spellPower: .1 });
    expect(enhanceCost('blade_5', 5)).toBe(50);
    expect(enhanceCost('blade_5', 6)).toBe(90);
    const stats = combatStats({ mainHand: 'mage_staff_5', chest: 'plate_chest_4' }, {}, { mainHand: 5, chest: 5 });
    expect(stats.damage).toBe(41);
    expect(stats.armor).toBe(63);
    expect(stats.mage.spellPower).toBeCloseTo(.145);
  });

  it('功勋能补齐单条主手路线，兑换不越过等级、职业和首领专属限制', () => {
    for (const family of ['blade_', 'axe_', 'hammer_', 'pistol_', 'mage_pistol_', 'mage_staff_']) {
      const offers = MERIT_OFFERS.filter(o => o.id.startsWith(family));
      expect(offers.map(o => o.cost)).toEqual([15,25,35,50,60,75]);
      expect(offers.reduce((n, o) => n + o.cost, 0)).toBe(260);
    }
    const bag = readBag({});
    expect(exchangeMerit(bag, 75, 'mage_staff_7', 'mage', 29)).toBeNull();
    expect(exchangeMerit(bag, 75, 'mage_staff_7', 'adventurer', 30)).toBeNull();
    expect(exchangeMerit(bag, 75, 'mage_staff_7', 'mage', 30)?.merit).toBe(0);
    expect(exchangeMerit(bag, 75, 'dragon_pistol', 'mage', 30)).toBeNull();
    expect(exchangeMerit(bag, 75, 'moonveil_head', 'mage', 30)).toBeNull();
  });
});
