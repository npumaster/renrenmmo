import { printAttributeBalance } from './attributeBalance';
import {
  ARMOR_SERIES, CHARACTER_CLASSES, CLASS_NAMES, CLASS_SERIES, CLASS_SETS, EMPTY_ALLOCATION, EQUIPMENT_SETS,
  combatStats, equipmentAttributes, playerMaxHp,
  INGOT_COSTS, MINES, ORE_PER_INGOT, ingotCost, MILITARY_GRADES, MILITARY_RANKS, STEEL_DROPS, SET_PIECE_SLOTS, ITEMS, MERIT_OFFERS, XP_SCALE, duplicateSeriesChance, equipmentDrop, rollMageWeaponDrop,
} from '@mmo/shared';
import type { CharacterClass, Equipment, ItemId } from '@mmo/shared';
import { encounter, expectedCost, regularDps, routeEconomy, simulate } from './growthModel';
import type { Route } from './growthModel';
import { fieldSummary } from './fieldGrowth';

const base = simulate();
function summary(name: string, run: ReturnType<typeof simulate>) {
  const { milestones, gold, merit } = run;
  return {
    路线: name, ...Object.fromEntries([2, 5, 10, 15, 20, 25, 30].map(l => [l + '级', +milestones[l].toFixed(2)])),
    击杀: run.kills.length, 委托: run.offers, 毛金币: Math.round(gold), 周功勋: merit,
  };
}

console.log('累计小时。每天 5 小时，从周一开始。金币按拾取全部应得份额估算，未扣消耗。');
console.table([
  summary('标准', base),
  summary('效率 +20%', simulate({ speed: 1.2 })),
  summary('效率 -20%', simulate({ speed: .8 })),
  summary('不打巨龙', simulate({ dragon: false })),
  summary('不做周常', simulate({ weekly: false })),
  summary('只打怪', simulate({ weekly: false, dragon: false, story: false, contracts: false })),
  ...[2, 4].map(party => summary(party + ' 人均摊，同步清怪', simulate({
    party, rates: Array.from({ length: 29 }, (_, i) => (i < 9 ? 50 : i < 19 ? 60 : 40) * party),
  }))),
]);
console.log('标准路线实际计入经验', Object.fromEntries(Object.entries(base.xp).map(([k, v]) => [k, v / XP_SCALE])));

const routes: Route[] = ['blade', 'knight_blade', 'pistol', 'mage_pistol', 'mage_staff', 'bow'];
console.log('职业散件满命中对照，假定达到等级即换齐，沿途营火休息单独计时，回蓝与赶路并行。');
const costs = (route: Route, budget?: number) => {
  const r = routeEconomy(route, budget);
  return { ...summary(budget ? route + ' 每战最多 1 徽记' : route, r.run), 消耗徽记: r.sigils, 消耗药水: r.potions,
    补给支出: r.supplies, 强化支出: Math.round(r.upgradeGold), 预计余金: Math.round(r.balance) };
};
console.table([...routes.map(route => costs(route)), costs('blade', 1)]);
console.log('同级单挑，满血满蓝，固定轮换，统计时间单位为秒。');
console.table(routes.flatMap(route => [5, 10, 15, 20, 25, 30].flatMap(level => [0, 5, 8, 10].map(enhance => {
  const r = encounter(route, level, enhance);
  return { 路线: route, 等级: level, 强化: enhance, 击败: r.won, 耗时: r.seconds, 护甲: r.armor,
    净失血: r.hpLost, 净耗蓝: +r.manaSpent.toFixed(1), 消耗徽记: r.sigils, 营火休息: r.rest };
}))));
console.log('额外检查，28 级魔铳空弹匣进场与提前装填');
console.table([true, false].map(cold => ({ 空弹匣: cold, ...encounter('mage_pistol', 28, 0, cold) })));
console.log('主手持续普攻每秒伤害，按服务器步长计算，含换弹，不计等级与技能。强化成本为从 +0 起的期望总额。');
console.table(Object.values(ITEMS).filter(d => d.weapon).map(d => ({
  名称: d.name, 等级: d.requiredLevel, 功勋: MERIT_OFFERS.find(o => o.id === d.id)?.cost ?? '—',
  ...Object.fromEntries([0, 5, 8, 10].map(e => ['伤害+' + e, +regularDps(d.id, e).toFixed(2)])),
  ...Object.fromEntries([5, 8, 10].map(e => ['金币+' + e, Math.round(expectedCost(d.id, e))])),
})));

function drops(classId: CharacterClass) {
  let seed = 20261213;
  const random = () => ((seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0) / 4294967296);
  let rolled = 0, kept = 0, main = 0, missing = 0;
  const runs = 100;
  for (let i = 0; i < runs; i++) {
    const owned = new Set<ItemId>();
    for (const level of base.kills) {
      const item = equipmentDrop(level, random, random, classId);
      if (item) {
        if (ITEMS[item].series) rolled++;
        if (!owned.has(item) || random() < duplicateSeriesChance(item)) {
          if (ITEMS[item].series) kept++;
          owned.add(item);
        }
      }
      if (classId === 'mage') {
        const weapon = rollMageWeaponDrop(level, random, level >= 21);
        if (weapon) owned.add(weapon);
      }
    }
    const path = MERIT_OFFERS.filter(o => o.id.startsWith(classId === 'mage' ? 'mage_staff_' : classId === 'archer' ? 'bow_' : classId === 'knight' ? 'knight_blade_' : 'blade_'));
    for (const offer of path) {
      if (owned.has(offer.items[0].item)) main++;
      else missing += offer.cost;
    }
  }
  return { 职业: classId, 散件原判定: rolled / runs, 实际保留: kept / runs,
    自然获得指定主手档数: main / runs, 补齐功勋: missing / runs };
}
console.log('固定种子，100 次单人路线，保留首件，指定主手为二至七阶剑或法杖，未计宝箱和首领装备。');
console.table([drops('adventurer'), drops('knight'), drops('mage'), drops('archer')]);
console.log('逐件换装，每职业路线 100 次，按实际敏捷逐击独立抽取普攻命中。五阶、六阶为达到 25、30 级时集齐的次数，缺件占比为 20 级起未穿齐当阶职业散件的战斗百分比。');
console.table(routes.map(route => fieldSummary(route)));

console.log('军装五件直接制作总价，升阶只补差价。护甲按战士、骑士、法师、游侠排列，未计职业和套装加成。');
const pieces = SET_PIECE_SLOTS.length;
console.table(MILITARY_GRADES.map(g => ({
  军衔: MILITARY_RANKS[g.rank].name, 累计军功: MILITARY_RANKS[g.rank].total, 其中对战军功: MILITARY_RANKS[g.rank].combat,
  钢锭: pieces * g.steel, 功勋: pieces * g.merit, 金币: pieces * g.gold, 护甲: g.armor.join(' / '),
})));
console.log('1 级五件防具的理论承伤量：生命上限 × (1 + 实际护甲 / 100)，含职业与套装护甲，不计盾牌、强化、技能和逐击取整。');
console.table(CHARACTER_CLASSES.map(role => {
  function endurance(gear: Equipment) {
    const hp = playerMaxHp(1, role, equipmentAttributes(role, EMPTY_ALLOCATION, gear));
    const { armor } = combatStats(gear, {}, {}, role, 1);
    return +(hp * (1 + armor / 100)).toFixed(2);
  }
  const series = CLASS_SERIES[role];
  return { 职业: CLASS_NAMES[role], 一阶散件: endurance(ARMOR_SERIES[series[0]].items),
    ...Object.fromEntries(CLASS_SETS[role].map(id => {
      const set = EQUIPMENT_SETS[id];
      return [MILITARY_RANKS[set.requiredRank].name, endurance(set.items)];
    })) };
}));
console.log('标准路线各等级段的军用钢锭期望产出，按全部拾取计算。');
console.table(STEEL_DROPS.map(({ min, max, chance, count }) => {
  const kills = base.kills.filter(level => level >= min && level <= max).length;
  return { 等级段: min + '–' + max, 击杀: kills, 命中率: chance, 每堆: count, 预期钢锭: +(kills * chance * count).toFixed(2) };
}));

const perHour = 8 * MINES.normal.ore * 3600_000 / MINES.normal.cooldown / ORE_PER_INGOT;
console.log('每岸 8 个个人矿，按刷新即采计算每小时最多 ' + perHour + ' 锭，不含富矿和钢镐成本。');
console.table((['blade_1','blade_3','blade_5','blade_7','dragon_blade'] as const).map(item => {
  const costs = INGOT_COSTS.map((_,i) => ingotCost(item,i+1));
  const sum = (n:number) => costs.slice(0,n).reduce((a,b) => a+b,0);
  return { 武器阶: ITEMS[item].tier, 到3级:sum(3), 到5级:sum(5), 到8级:sum(8), 到9级:sum(9),
    到10级:sum(10), 单岸普通矿参考小时: +(sum(10)/perHour).toFixed(2) };
}));

printAttributeBalance();
