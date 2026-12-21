import type { AttributeAllocation, AttributePoints, CharacterClass, MageCast } from '@mmo/shared';
import type {
  ActiveEffect, Appearance, Bag, BossCast, CHAT_VERSION, Equipment, Faction, ItemId,
  MonsterKind, QuestState, SkillId, combatStats, Mover, Point, ServerMsg, FirearmState,
  DiscardReceipt, CombatMotion, ThreatTable, WarehouseBagChange,
} from '@mmo/shared';
import type { Affix, AffixMap, RunePouch } from '@mmo/shared';
import type { BattleContributions } from './contributions';
import type { DragonReward } from './dragonChallenge';
import type { MonsterHabitat } from './monsterSpawns';

/** 世界向某个玩家发消息的出口。世界本身不关心底层是 WebSocket 还是别的。 */
export interface Connection {
  readonly chatVersion?: typeof CHAT_VERSION;
  /** 传输层在投递前检查连接。纯内存连接总是可写。 */
  canSend?(): boolean;
  /** 返回 true 表示已进入此连接的有序发送队列。 */
  sendSnapshot?(frame: Uint8Array): boolean;
  /** 远端写入结果只能异步确认；排入线程队列不代表已提交给 WebSocket。 */
  sendSnapshotAsync?(frame: Uint8Array, complete: (sent: boolean) => void): void;
  /** 只读指定投递的写入结果，不等待、不提前释放批次额度。 */
  snapshotWritten?(complete: (sent: boolean) => void): boolean;
  /** 这次投递是否仍在主线程组批，尚未交给网关。 */
  snapshotPendingPost?(complete: (sent: boolean) => void): boolean;
  send(msg: ServerMsg): void;
}

interface EntityBase extends Mover {
  motion?: CombatMotion;
  brokenArmorUntil?: number;
  frostUntil?: number;
  stunnedUntil?: number;
  readonly id: number;
  readonly name: string;
  maxHp: number;
  hp: number;
  moving: boolean;
  dead: boolean;
  /** 正在攻击的实体，0 表示没有目标。 */
  targetId: number;
  nextAttackAt: number;
  /** 复活（玩家）或重生（怪物）的时间，只在 dead 时有意义。 */
  respawnAt: number;
}

export interface SetRuntime {
  /** 破军者 5 件碎甲连锁的冷却。 */
  breakerSpreadReadyAt: number;
  /** 守誓者 4 件护盾值与到期时间。 */
  oathShield: number;
  oathShieldUntil: number;
  nextOathShieldAt: number;
  /** 守誓者 5 件免死的减伤窗口与冷却。 */
  lastStandUntil: number;
  lastStandReadyAt: number;
  /** 龙裔 5 件龙血觉醒的持续与冷却。 */
  dragonBloodUntil: number;
  dragonBloodReadyAt: number;
  /** 月幕 5 件回生的冷却。 */
  moonReviveReadyAt: number;
  /** 曜龙 5 件觉醒的持续与冷却。 */
  sundrakeUntil: number;
  sundrakeReadyAt: number;
}

/** 休息只按整秒结算，百分之一点的余量不跨次保留。 */
export interface RestRecovery {
  nextHeal: number;
  healRemainder?: number;
}

export interface Player extends EntityBase {
  attributes: AttributeAllocation;
  /** 只在进场、装备或永久点确认时重算；未确认的换装不能参与战斗。 */
  equipmentPoints: AttributePoints;
  activePoints: AttributePoints;
  readonly classId: CharacterClass;
  mana: number;
  focus: number;
  profession: import('./professionCombat').ProfessionState;
  nextManaRegenAt: number;
  spellReadyAt: number;
  mageCast?: MageCast;
  shieldUntil: number;
  shieldAmount: number;
  spellLifestealBudget?: number;
  assets: import('@mmo/shared').VillageAssets;
  /** 套装触发状态的服务器权威计时；不落库，重登和死亡时重置。 */
  setRuntime: SetRuntime;
  military?: import('@mmo/shared').MilitaryBadge;
  publishedHonor: string;
  publishedMerit: { balance: number; earned: number };
  awaitingWarehouse?: true;
  relicId?: string;
  relicUntil?: number;
  firearm: FirearmState;
  /** 补给和施法共用的动作截止时间，不能提前射击、开始换弹或施法。 */
  firearmBlockedUntil: number;
  work?: import('@mmo/shared').WorkPose;
  /** pickaxe 随背包事务保存，重连和采集只使用已确认的工具。 */
  pickaxe: import('@mmo/shared').Pickaxe;
  publishedPickaxe: import('@mmo/shared').Pickaxe;
  mines: Map<string, import('@mmo/shared').ChestState>;
  socket: import('@mmo/shared').WeaponSocket;
  publishedGem?: import('@mmo/shared').GemId;
  restAt?: Point;
  villageRest?: RestRecovery;
  readonly kind: 'player';
  conn: Connection;
  readonly characterId: number;
  readonly faction?: Faction;
  appearance?: Appearance;
  nextAppearanceAt: number;
  /** null 表示有连接。断线后的截止时间固定，后续命中不延长留场。 */
  disconnectedUntil: number | null;
  lastPvpAt: number;
  lastAttacker: number;
  attackedAt: number;
  enteredWorldAt: number;
  readonly visiblePlayers: Set<number>;
  readonly observers: Set<Player>;
  viewRevision: number;
  /** 每个观察者至多一帧在途。与版本差一起判断是否只有单向进出。 */
  sampledViewSize?: number;
  /** 自上次采样以来首次使观察者自身基线失效的原因。 */
  viewReset?: 'reconnect' | 'respawn' | 'crossCell' | 'keyframe';
  /** 在途增量帧之后可靠进场的编号，可能包括离开后又返回的同一人。 */
  pendingEntries?: number[];
  sentViewRevision: number;
  /** 上次采样以来有怪物进出，需独立刷新怪物段，不能让玩家增量失效。 */
  monstersChanged: boolean;
  lastFrame: number;
  pendingSnapshot?: (sent: boolean, baselineOnly?: boolean) => void;
  nextKeyframe: number;
  moveSeq: number;
  requestedAt: number;
  xp: number;
  level: number;
  quests: QuestState;
  skillCooldowns: Partial<Record<SkillId, number>>;
  chargedStrikeUntil: number;
  armorBreakUntil?: number;
  repelUntil?: number;
  dodgeUntil?: number;
  guardUntil: number;
  battleFuryUntil: number;
  /** 背包写入期间的任务通知合并到最后一笔确认，重连也走同一顺序。 */
  questUpdatePending: boolean;
  /** 跨天刷新若发生在背包写入期间，确认后还需补存任务状态。 */
  questCheckpointPending: boolean;
  lootWrites: number;
  /** 连续等待物品确认的起点，后续入队不重置。 */
  lootPendingSince?: number;
  /** 当前队伍编号；无队伍时省略。 */
  partyId?: number;
  /** 当前试炼会话编号；开放世界时省略。 */
  trialId?: number;
  /** 已进入当前角色背包快照、正在等待存档确认的巨龙奖励。 */
  readonly dragonClaims: Set<DragonReward>;
  publishedLevel: number;
  nextDiscardAt: number;
  /** 只随已确认的完整背包发布一次；其他排队事务结束前保留。 */
  discarded?: DiscardReceipt;
  /** 仓库事务确认后随下一份完整背包发布一次，排除误判的用药与拾取反馈。 */
  warehouseChange?: WarehouseBagChange;
  /** 倒地时保留死因，重连的玩家也能收到 PvP 战败提示。 */
  diedInPvp: boolean;
  targetSeq?: number;
  /** 手动选敌由鼠标按住出手；手机与自动索敌继续按 tick 自动攻击。 */
  manualAttack: boolean;
  manualAttackUntil: number;
  /** 客户端提交的空挥方向，只参与动画与弹道表现。 */
  attackDirection: Point;
  /** 已通过校验、还没寻路的目标。新的 moveTo 会覆盖旧的。 */
  pendingTarget: Point | null;
  /** 空中接到的最后一条移动指令，落地时才提交寻路。 */
  jumpMoveTarget?: Point & { keyboardAt?: number };
  /** 当前键盘或摇杆路线尚未结算的起点时间。只使用服务端的单调时钟。 */
  keyboardAt?: number;
  /** 迟到的方向输入只能从已结算区间之后开始，松键不清除此下限。 */
  keyboardSettledThrough: number;
  /** 本步扣除先前方向输入的路段后，还能用于当前路线的时间。 */
  keyboardRemainingMs?: number;
  /** 只在落地的 tick 内保留，用来计算可以用于地面移动的剩余时间。 */
  jumpLandedAt?: number;
  /** 当前移动命令尚未应用的后台寻路任务；收到结果后仍须等 tick 处理。 */
  pathJobSeq: number | null;
  queued: boolean;
  lastPathAt: number;
  /** 最近一次打人或挨打的时间，用来判断是否脱离战斗。 */
  lastCombatAt: number;
  /** 只用于交战握姿。出生和复活的脱战等待不触发握姿。 */
  combatStanceUntil?: number;
  bag: Bag;
  /** 符文袋：按「种类_档位」计数，不占背包格子。 */
  runes: RunePouch;
  /** 铁匠刚刻出的候选符文；保存一枚或重新刻之后清空。 */
  runeOffer?: { id: number; recipe: string; candidates: readonly Affix[] };
  equipment: Equipment;
  /** 装备位的随机词条，与 equipment 平行保存。 */
  equipmentAffixes: AffixMap;
  /** 装备位的铁匠强化等级，与 equipment 平行保存。 */
  equipmentEnhance: import('@mmo/shared').EnhanceMap;
  publishedEquipment: Equipment;
  /** 已对外发布的词条快照，用来判断是否需要重算战斗属性。 */
  publishedAffixes: AffixMap;
  publishedEnhance: import('@mmo/shared').EnhanceMap;
  /** 站定起点；移动、寻路、翻滚、震退和换武器时重置。 */
  staffStillSince: number;
  stats: ReturnType<typeof combatStats>;
  /** 下一次能喝药水的时间。 */
  nextPotionAt: number;
  /** 行军口粮和抗灼只在本次在线期间持续，退出后不保留计时。 */
  rationsUntil?: number;
  nextRationAt?: number;
  fireResistUntil?: number;
  /** 拾荒者 5 件的拾取计数；不足 5 件时不累计，重新登录后从零开始。 */
  scavengerPicks?: number;
}

/**
 * 怪物的行为状态：
 * - idle：停留并等待下次日常活动，同时索敌；
 * - wander / patrol：在驻点附近闲逛或沿短路线巡逻，无人时沿日常路线归位；
 * - chase：追击并攻击 targetId 指向的玩家；
 * - return：放弃追击并返回驻点，仍在活动边界内时可以受击。
 */
export type MonsterAiState = 'idle' | 'wander' | 'patrol' | 'chase' | 'return';

export interface Monster extends EntityBase {
  readonly kind: 'monster';
  /** 试炼场怪物所属的独立会话；开放世界怪物省略。 */
  trialId?: number;
  readonly elite?: true;
  readonly relicGuard?: true;
  /** 本轮出生驻点；巡逻和脱战返回围绕它，固定栖息地不随它移动。 */
  homeX: number;
  homeZ: number;
  readonly habitat: MonsterHabitat | null;
  readonly monsterKind: MonsterKind;
  level: number;
  attackDamage: number;
  readonly attackIntervalMs: number;
  readonly moveSpeed: number;
  readonly aggroRadius: number;
  readonly stopDistance: number;
  readonly combatRadius: number;
  readonly separationRadius: number;
  /** 脱战回复独立于返家路线，到达驻点后继续，重新交战即取消。 */
  recovery?: { nextAt: number; ticks: number };
  /** 普通怪按场内实体累计伤害。巨龙另按永久角色编号结算。 */
  readonly contributions: Map<number, { damage: number; lastAt: number }>;
  /** 精锐和巨龙按永久角色编号独立结算掉落，普通怪不分配此表。 */
  readonly rewards?: BattleContributions;
  /** 仇恨表：玩家 id → 仇恨与最近产生时刻。只存在内存，不落库、不进快照。 */
  threat: ThreatTable;
  /** 玩家 id → 最近被这只怪造成伤害的时刻，用来判断治疗仇恨的档位。 */
  lastAttacked: Map<number, number>;
  /** 上次因仇恨切换目标的时刻。 */
  threatSwitchAt: number;
  /** 嘲讽强制目标的截止时间与玩家 id；没被嘲讽时分别是 0 和 null。 */
  tauntUntil: number;
  tauntBy: number | null;
  bossCast: BossCast | null;
  nextBossSkillAt: number;
  nextBossSkill: 'breath' | 'slam';
  ai: MonsterAiState;
  /** 是否在 AOI 里。死亡一段时间后尸体消失，到重生之前都不在。 */
  inWorld: boolean;
  nextThinkAt: number;
  nextPathAt: number;
  /** 当前追击路径的终点，目标离它太远时要重新寻路。 */
  chaseX: number;
  chaseZ: number;
  /** 尸体消失的时间。 */
  hideAt: number;
}

/** 掉在地上的物品。它和玩家、怪物共用 id 和视野机制，但不会动，也不出现在快照里。 */
export interface Drop {
  readonly kind: 'drop';
  readonly id: number;
  readonly x: number;
  readonly z: number;
  readonly item: ItemId;
  count: number;
  /** 装备掉落携带的随机词条。 */
  affixes?: readonly Affix[];
  /** 装备掉落的铁匠强化等级。 */
  enhance?: number;
  gem?: import('@mmo/shared').GemId;
  persistent?: { key: string; ownerId: number; publicAt: number; reserved: boolean; ownerOnly: boolean };
  /** 旧进程升级期间的兼容别名；新代码统一写 persistent。 */
  pvp?: { key: string; ownerId: number; publicAt: number; reserved: boolean; ownerOnly?: boolean };
  /** 套装奖励落在脚边的那一份，不再计入下一次拾取计数。 */
  noCredit?: boolean;
  /** 这个时间之前捡不起来，让客户端来得及把它显示出来。 */
  readonly pickableAt: number;
  /** 到这个时间还没人捡就消失。 */
  readonly expireAt: number;
  /** 击杀时取得资格的永久角色编号；之后入队者不追溯获得资格。 */
  partyEligibleIds?: readonly number[];
  partyPublicAt?: number;
  /** 随机分配的归属人独占窗口；到点之前只有他能捡。 */
  reservedFor?: { characterId: number; until: number };
}

/** 会走会打的实体。 */
export type Character = Player | Monster;

export type Entity = Character | Drop;

export function activeEffects(p: Character, now: number): ActiveEffect[] {
  const effects: ActiveEffect[] = [];
  if ((p.frostUntil ?? 0) > now) effects.push({ id: 'frostSlow', until: p.frostUntil! });
  if ((p.brokenArmorUntil ?? 0) > now) effects.push({ id: 'armorBroken', until: p.brokenArmorUntil! });
  if ((p.motion?.skill === 'dodge' || p.motion?.skill === 'jump') && p.motion.until > now) effects.push({ id: p.motion.skill, until: p.motion.until });
  if ((p.stunnedUntil ?? 0) > now) effects.push({ id: 'stunned', until: p.stunnedUntil! });
  if (p.kind !== 'player') return effects;
  const state = p.profession;
  if ((state.guard ?? 0) > now) effects.push({ id: 'holyGuard', until: state.guard! });
  if ((state.spin ?? 0) > now) effects.push({ id: 'whirlwind', until: state.spin! });
  if ((state.pursuit ?? 0) > now) effects.push({ id: 'pursuit', until: state.pursuit! });
  if (state.marked && state.marked.until > now) effects.push({id:'mark', until:state.marked.until, amount:state.marked.target});
  if (state.flow) effects.push({ id: 'manaFlow', until: state.flow.next + (state.flow.remaining - 1) * 1000 });
  for (const id of ['pledge','bastion'] as const) {
    const shield = state.shields?.[id];
    if (shield && shield.until > now) effects.push({ id, amount: shield.amount, until: shield.until });
  }
  if (p.shieldUntil > now && p.shieldAmount > 0) effects.push({ id: 'arcaneShield', until: p.shieldUntil, amount: p.shieldAmount });
  if ((p.repelUntil ?? 0) > now) effects.push({ id: 'repel', until: p.repelUntil! });
  if ((p.armorBreakUntil ?? 0) > now) effects.push({ id: 'armorBreak', until: p.armorBreakUntil! });
  if (p.chargedStrikeUntil > now) effects.push({ id: 'chargedStrike', until: p.chargedStrikeUntil });
  if (p.guardUntil > now) effects.push({ id: 'guard', until: p.guardUntil });
  if (p.battleFuryUntil > now) effects.push({ id: 'battleFury', until: p.battleFuryUntil });
  return effects;
}
