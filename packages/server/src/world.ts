import { randomInt } from 'node:crypto';
import { ATTRIBUTE_KEYS, attributeAccuracy, attributeIncreaseProblem, attributeStats, EMPTY_ALLOCATION, monsterHitPercent, sumAttributes } from '@mmo/shared';
import type { AddAttributes, AttributeAllocation } from '@mmo/shared';
import { MilitaryService } from './militaryService';
import type { Results } from './military';
import { militarySupplyItems, type BagStack, type MilitaryRequest } from '@mmo/shared';
import { TECHNIQUES, rangerMultiplier, checkGear, techniqueDamage, setFocus, playerSpeed, attackDistance, type Technique } from './professionCombat';
import { CLASS_INFO, readFocus, STARTING_ITEMS, isBow, AFFIX_CAPS, MAGE, maxMana, readMana, isMageSpell, skillForClass, canEquipClass, frostSpeedFactor } from '@mmo/shared';
import { equipmentAttributes, weaponGem, prepareSmith, rollWildRune } from '@mmo/shared';
import type { CampRequest, GemId, Pickaxe, ChestState, SmithRequest } from '@mmo/shared';
import type { EnhanceProblem, EnhanceMap, MageSpell } from '@mmo/shared';
import { prepareEnhance, readEnhanceMap, rollMageWeaponDrop, isStaff, staffSpec, isRangerShot,
  SPARK_MAX_STACKS, SPARK_LIFETIME_MS, MOVING_STAFF_DAMAGE_MULTIPLIER } from '@mmo/shared';
import { LOOT_RESERVE_MS, lootOwnerParty, pickBlendOwner, pickRandomOwner } from '@mmo/shared';
import type { LootMode, ScoredLootCandidate } from '@mmo/shared';
import { RELIC, newVillageAssets, copyBag, honorTitle, warehouseTransfer, exchangeMerit } from '@mmo/shared';
import type { VillageAssets, VillageMessage } from '@mmo/shared';
import { RelicTransport } from './relicTransport';
import type { RelicChange } from './relicStore';
import { ARMOR_BREAK_MS, ARMOR_BREAK_MULTIPLIER, ARMOR_BREAK_MONSTER_MULTIPLIER, DODGE_DISTANCE, DODGE_IMMUNITY_MS, JUMP_DISTANCE, RUNNING_JUMP_DISTANCE, JUMP_AIRBORNE_FROM_MS, JUMP_AIRBORNE_UNTIL_MS, REPEL_RANGE, REPEL_DISTANCE, REPEL_DAMAGE_MULTIPLIER, sampleCombatMotion, straightMotionDestination } from '@mmo/shared';
import type { CombatMotion, SkillBusyReason, SkillErrorReason } from '@mmo/shared';
import { GrowthStats } from './growthStats';
import { WorldInteractions } from './worldInteractions';
import { DragonChallenge, dragonWorldKey } from './dragonChallenge';
import { dragonDropKey, dragonMageDropKey } from './dragonChallenge';
import type { DragonBattle, DragonCycle, DragonReward } from './dragonChallenge';
import { discardPosition } from './discard';
import { MonsterHabitatPlanner } from './monsterSpawns';
import type { MonsterHabitat } from './monsterSpawns';
import {
  ANCIENT_DRAGON, bridgeById, dragonLevelFor, dragonStats, dragonWindowStart, nextDragonSpawnAt,
  APPEARANCE_CHANGE_COOLDOWN_MS, appearanceAvailable, sameAppearance, EQUIP_SLOTS,
  BATTLE_FURY_DAMAGE_MULTIPLIER, BATTLE_FURY_INTERVAL_MULTIPLIER, BATTLE_SIGIL_DROP_CHANCE,
  CHARGED_STRIKE_DAMAGE_MULTIPLIER, GUARD_DAMAGE_MULTIPLIER,
  CHESTS,
  compactSnapshotPlayers, decodeSnapshot, encodeSnapshot, snapshotByteLength, MAX_VISIBLE_PLAYERS, SNAPSHOT_KEYFRAME_MS,
  AOI_CELL_SIZE,
  ATTACK_RANGE,
  attackProfile, firearmProblem, isPistol, isTwoHandedMelee, GAME_PROTOCOL_VERSION, PISTOL_MAGAZINE_SIZE, PISTOL_RELOAD_MS,
  MANUAL_ATTACK_TIMEOUT_MS,
  armoredDamage, bagRoom, bagTotals, cloneSlots, combatStats, contractBoardPosition,
  lifestealHeal, thornsDamage, THORNS_ARMOR_BREAK_MS,
  equipFromBag, equipmentDrop, FIELD_LOOT,
  putInBag, readAffixMap, readBag, readEquipment, sameAffixes, sortBag, swapBagSlots, takeFromBag, TREASURE_LOOT, unequipToBag,
  buyProblem,
  DISCARD_COOLDOWN_MS, prepareDiscard, readDiscardRequestId,
  levelDamage, levelForXp,
  DROP_LIFETIME_MS,
  DROP_PICKUP_DELAY_MS,
  DROP_SCATTER_RADIUS,
  FIELD_LOOT_ITEM_CHANCE, FIRE_LOOT_RADIUS, FIRE_TREASURE_LOOT_ITEM_CHANCE, TREASURE_LOOT_ITEM_CHANCE,
  GOLD_DROP_MAX,
  GOLD_DROP_MIN,
  QUEST_INTERACTION_RANGE,
  isValidMoveTarget,
  isWalkable,
  ITEMS,
  MAP_LAYOUT_VERSION, valleyPhase,
  MAX_TOTAL_XP,
  MAX_DIRECT_MOVES_PER_TICK,
  MAX_PATHFINDS_PER_TICK,
  MONSTERS,
  MONSTER_AGGRO_RADIUS, MONSTER_LOSE_RADIUS, TAUNT_RANGE,
  MONSTER_LEASH_RADIUS,
  MONSTER_ATTACK_INTERVAL_MS,
  MONSTER_CONTRIBUTION_WINDOW_MS,
  MONSTER_QUEST_CREDIT_RATIO,
  MONSTER_RESPAWN_PLAYER_MARGIN, MONSTER_SPAWN_SPACING, STARTER_HIGH_LEVEL_MARGIN,
  MONSTER_STOP_DISTANCE,
  monsterDamage,
  monsterMaxHp,
  monsterXpMilli, XP_SCALE, storyXp, canEquip, duplicateSeriesChance,
  MOVE_MIN_INTERVAL_MS,
  SHORT_DIRECT_MOVE_RANGE,
  keyboardDistance,
  MOVE_SPEED,
  runningJumpWaypoint,
  merchantPosition,
  warehousePosition,
  warehouseSlotPrice,
  warehouseUpgradeProblem,
  WAREHOUSE_BASE_SIZE,
  WAREHOUSE_MAX_SIZE,
  WAREHOUSE_RANGE,
  Pathfinder,
  PICKUP_RADIUS,
  pickupRadiusFor,
  creditScavengerPickup,
  SCAVENGER_ITEMS,
  SCAVENGER_REWARD_GOLD,
  SCAVENGER_REWARD_SIGILS,
  playerMaxHp,
  PLAYER_RESPAWN_MS,
  PARTY_LOOT_PRIORITY_MS,
  PARTY_SHARE_RADIUS,
  PARTY_XP_BONUS,
  PARTY_XP_BONUS_MAX,
  ITEM_USE_LOCKOUT_MS,
  POTION_COOLDOWN_MS,
  POTION_DROP_CHANCE,
  PVP_DISCONNECT_MS,
  PVP_LOOT_EXCLUSIVE_MS,
  questSnapshot,
  readQuestState,
  contractObjective, refreshContractBoard,
  bountyOfficerPosition, refreshWeeklyBoard, refreshWeeklyState, weeklyOffers, weeklyReward, weeklySlotFree,
  WEEKLY_SLOTS, WEEKLY_INTERACTION_RANGE, MAX_WEEKLY_REVISION, WEEKLY_UNLOCK_LEVEL, WEEKLY_UNLOCK_STORY,
  WEEKLY_DRAGON_STORY, WEEKLY_FREE_REFRESHES, WEEKLY_REFRESH_COSTS, WEEKLY_CLEAR_MERIT, WEEKLY_CLEAR_EMBER,
  storyClue, storyReady, placeStorySites, chestWorldKey,
  REGEN_DELAY_MS,
  SET_BREAKER_SPREAD_CHANCE, SET_BREAKER_SPREAD_COOLDOWN_MS, SET_BREAKER_SPREAD_MS, SET_BREAKER_SPREAD_RADIUS,
  SET_DRAGON_BLOOD_COOLDOWN_MS, SET_DRAGON_BLOOD_INTERVAL_MULTIPLIER, SET_DRAGON_BLOOD_LIFESTEAL,
  SET_DRAGON_BLOOD_MS, SET_DRAGON_BLOOD_THORNS_MULTIPLIER, SET_DRAGON_BLOOD_THRESHOLD,
  SET_LAST_STAND_COOLDOWN_MS, SET_LAST_STAND_DAMAGE_MULTIPLIER, SET_LAST_STAND_DURATION_MS, SET_LAST_STAND_HEAL_FRACTION,
  SET_MOON_REVIVE_COOLDOWN_MS, SET_MOON_REVIVE_HEAL_FRACTION, SET_MOON_REVIVE_MANA,
  SET_MOON_SHIELD_BONUS, SET_MOON_SHIELD_DURATION_MS,
  SET_OATH_SHIELD_FRACTION, SET_OATH_SHIELD_INTERVAL_MS, SET_OATH_SHIELD_MS,
  SET_RIFT_ECHO_DAMAGE_MULTIPLIER, SET_RIFT_ECHO_MIN_TARGETS, SET_RIFT_ECHO_PVP_DAMAGE_MULTIPLIER,
  SET_RIFT_RADIUS_BONUS, SET_RIFT_TARGET_BONUS,
  SET_SPELL_POWER_CAP,
  SET_SUNDRAKE_COOLDOWN_MS, SET_SUNDRAKE_COST_MULTIPLIER, SET_SUNDRAKE_CRIT_RATE,
  SET_SUNDRAKE_LOW_HP_BONUS, SET_SUNDRAKE_LOW_HP_THRESHOLD, SET_SUNDRAKE_MS,
  SET_SUNDRAKE_PVP_COST_MULTIPLIER, SET_SUNDRAKE_PVP_CRIT_RATE, SET_SUNDRAKE_PVP_SPELL_POWER,
  SET_SUNDRAKE_SPELL_POWER, SET_SUNDRAKE_THRESHOLD,
  SAFE_ZONE_RADIUS,
  setEffects, hasSetEffect, craftMilitary, militarySteelDrop,
  SHOP_RANGE,
  sanitizeName,
  sellProblem,
  SKILLS,
  setPath,
  SNAPSHOT_EVERY_TICKS,
  SPAWN_RADIUS,
  STATE_DEAD,
  STATE_IDLE,
  STATE_MOVING,
  stepMover,
  SWORD_DROP_CHANCE, SWORD_DROP_MAX_LEVEL,
  TICK_RATE, TICK_MS,
  STORY_CHAPTERS,
  MAX_ACTIVE_CONTRACTS,
  MAX_CONTRACT_REVISION,
  mentorPosition,
  patrolSites,
  villageAt,
  villagePvpProblem,
  villagePosition,
  villagePositions,
} from '@mmo/shared';
import { addRune, readRunePouch, socketProblem, socketRune, unsocketProblem, unsocketRune } from '@mmo/shared';
import type { RuneErrorReason, RunePouch, RuneTarget } from '@mmo/shared';
import {
  addThreat, chooseThreatTarget, decayThreat, HEAL_THREAT_RATIO_ATTACKED, HEAL_THREAT_RATIO_OTHER,
  CONTRIBUTION_ELIGIBLE_RATIO, THREAT_ENABLED, THREAT_INITIAL, THREAT_MULTIPLIER_BLAST,
  THREAT_PER_DAMAGE, threatRuneBonus, validThreatIds,
} from '@mmo/shared';
import { applyTaunt, clearThreat, forgetThreat, isAttackedBy, threatSummary } from './threat';
import { BattleContributions } from './contributions';
import type { Contribution } from './contributions';
import type {
  Appearance, CharacterProfile, ClientMsg, BagSlots, Equipment, EquipSlot, DiscardRequest, DiscardErrorReason, Affix, AffixMap,
  CharacterInfo,
  EntityInfo,
  EntityState,
  ContractOffer,
  ContractProgress,
  WeeklyErrorReason,
  WeeklyKind,
  PatrolSiteId,
  Faction,
  GameMap,
  Inventory,
  ItemId,
  Point,
  QuestState,
  StorySite, StoryErrorReason,
  RegularMonsterKind,
  SkillId,
  ServerMsg,
  SetFxKind,
  SetId,
  SetEffects, ArmorSeriesId, MilitaryCraft,
  SnapEntity,
  Village,
} from '@mmo/shared';
import { AoiGrid } from './aoi';
import { WorldChat } from './chat';
import type { CellChange } from './aoi';
import { DropGrid } from './drops';
import { activeEffects } from './entity';
import type { Character, Connection, Drop, Entity, Monster, MonsterAiState, Player } from './entity';
import { MonsterAi } from './monsterAi';
import type { AiHost } from './monsterAi';
import type { CharacterState } from './characters';
import { lootKey } from './pvpLoot';
import type { LootStack, LootTransfer, SavedLootStack } from './pvpLoot';
import { planPvpLoss } from './pvpLoss';
import type { WorldCompute, PathJob, PathResult } from './compute';
import { Durations, WorldProfile } from './metrics';
import { Parties } from './parties';
import { snapshotChanged, SnapshotPlanner } from './snapshots';
import { Duels } from './duels';
import type { DuelRequest } from '@mmo/shared';
import type { SyncActor, SyncBatch } from './snapshots';

export type { Connection } from './entity';

export interface WorldStats {
  spellsStarted: number; spellsCompleted: number; spellsCancelled: number; spellHits: number; shieldAbsorbed: number; manaPotionsUsed: number;
  /** 累计完成的玩家寻路次数。 */
  pathfinds: number;
  /** 因为每 tick 上限或个人间隔而推迟到后面 tick 的次数。 */
  deferredPathfinds: number;
  /** 没通过校验的 moveTo 数量。 */
  rejectedMoves: number;
  /** 累计的命中次数（玩家打怪物和怪物打玩家）。 */
  hits: number;
  /** 累计掉到地上的物品堆数。 */
  dropped: number;
  /** 累计被捡起的物品堆数。 */
  pickedUp: number;
  /** 累计从商人那里买的、卖给商人的物品个数。 */
  bought: number;
  sold: number;
  pistolShots: number;
  reloadsStarted: number;
  reloadsCompleted: number;
  /** 累计写入的仇恨条目数。 */
  threatEntries: number;
  /** 累计因仇恨切换怪物目标的次数。 */
  threatSwitches: number;
  /** 同步累计轮次、实际计算的怪物数、接收人数，以及最近一轮和峰值耗时。 */
  threatSyncRounds: number;
  threatSyncMonsters: number;
  threatSyncRecipients: number;
  threatSyncMs: number;
  threatSyncMaxMs: number;
}

export interface PlayerState {
  weaponGem?: GemId;
  pickaxe?: Pickaxe;
  mana: number;
  focus?: number;
  assets: VillageAssets;
  name: string;
  x: number;
  z: number;
  moving: boolean;
  hp: number;
  dead: boolean;
  /** 背包内容的一份拷贝。 */
  items: Inventory;
  slots: BagSlots;
  equipment: Equipment;
  /** 装备位词条必须和 equipment 一起交给存档，否则下线时会被写成空对象。 */
  equipmentAffixes: AffixMap;
  /** 装备位强化等级和词条同理，必须随装备一起存档。 */
  equipmentEnhance: EnhanceMap;
  /** 符文袋；和背包一样只能由服务器改。 */
  runes: RunePouch;
  /** 手里拿的武器，空手是 null。 */
  weapon: ItemId | null;
  xp: number;
  quests: QuestState;
}

interface PlayerProfile extends CharacterProfile {
  weaponGem?: GemId;
  pickaxe?: Pickaxe;
  mines?: ChestState[];
  attributes?: AttributeAllocation;
  respawning?: boolean;
  mana?: number;
  focus?: number;
  assets?: VillageAssets;
  slots?: BagSlots;
  equipment?: Equipment;
  equipmentAffixes?: AffixMap;
  equipmentEnhance?: EnhanceMap;
  runes?: RunePouch;
  characterId: number;
  xp?: number;
  quests?: QuestState;
}

export interface WorldPersistence {
  results?(result: Results, confirm: () => void): void;
  relic?(change: RelicChange, confirm: () => void): void;
  save(characterId: number, state: CharacterState): void;
  settleDragon?(battle: DragonBattle, confirm: (settledAt: number | null) => void): void;
  appearance?(characterId: number, appearance: Appearance): void;
  transfer(
    characterId: number,
    state: CharacterState,
    change: LootTransfer,
    confirm: (id: string, settledAt: number, conflict?: AttributeAllocation) => void,
  ): void;
}

export interface MonsterState {
  x: number;
  z: number;
  homeX: number;
  homeZ: number;
  respawnAt: number;
  habitatId: string | null;
  moving: boolean;
  hp: number;
  maxHp: number;
  dead: boolean;
  ai: MonsterAiState;
  monsterKind: Monster['monsterKind'];
  level: number;
  /** 是否还在场上。尸体消失之后到重生之前为 false。 */
  inWorld: boolean;
}

const DT = 1 / TICK_RATE;
/** 这个格宽让一次拾取最多跨三个横格和三个纵格。 */
const DROP_CELL_SIZE = Math.max(2, PICKUP_RADIUS);
/** 掉落物离尸体至少这么远，免得和尸体叠在一起看不清。 */
const DROP_SCATTER_MIN = 0.5;
const DISCONNECTED: Connection = { send() {} };

/**
 * 权威的游戏世界：所有位置、血量、物品和金币都由这里计算，
 * 客户端只能提交移动、战斗、使用、换装、整理和买卖意图，最终状态都由服务器计算。
 */
export class World {
  private nextMageCastId = 1;
  private readonly duels: Duels;
  private readonly parties: Parties;
  private readonly dragon: DragonChallenge;
  private boss?: Monster;
  /** 下一次固定钟点刷新的世界时间；到点移除旧龙并刷新。 */
  private dragonNextSpawnAt = 0;
  /** 最近一次有玩家在仇恨范围内的时间；超过脱战时间就回满血。 */
  private dragonLastEngagedAt: number | null = null;
  /** 本轮刷新是否已经预告过。 */
  private dragonWarned = false;
  readonly interactions: WorldInteractions;
  readonly relics: RelicTransport;
  readonly military: MilitaryService;
  private relicGuard?: Monster;
  readonly chat: WorldChat;
  readonly map: GameMap;
  readonly growth = new GrowthStats();
  readonly stats: WorldStats = {
    pathfinds: 0,
    deferredPathfinds: 0,
    rejectedMoves: 0,
    hits: 0,
    dropped: 0,
    pickedUp: 0,
    bought: 0,
    sold: 0,
    spellsStarted: 0, spellsCompleted: 0, spellsCancelled: 0, spellHits: 0, shieldAbsorbed: 0, manaPotionsUsed: 0,
    pistolShots: 0, reloadsStarted: 0, reloadsCompleted: 0,
    threatEntries: 0, threatSwitches: 0, threatSyncRounds: 0, threatSyncMonsters: 0,
    threatSyncRecipients: 0, threatSyncMs: 0, threatSyncMaxMs: 0,
  };
  private readonly sentSetState = new WeakSet<Player>();
  /** 已确认装备对象不变时复用套装效果来源，避免每次命中都重新遍历五个防具位。 */
  private readonly setEffectCache = new WeakMap<Equipment, SetEffects>();
  private readonly skillHistory = new Map<number, {
    active: Partial<Record<SkillId, number>>;
    pursuitReady?: number;
    survivalReady?: number;
  }>();
  private readonly pathfinder: Pathfinder;
  /** 怪物用的寻路器：安全区里的格子在它眼里也是障碍。 */
  private readonly monsterPathfinder: Pathfinder;
  private readonly villages: Village[];
  private readonly merchants: Point[];
  /** 每个村庄安全区的仓库管理员；和商人一样是固定位置，不是网络实体。 */
  private readonly warehouses: Point[];
  private readonly questSites: ReturnType<typeof patrolSites>;
  private readonly patrolPoints: [PatrolSiteId, Point][];
  private readonly aoi: AoiGrid;
  /** 与 AOI 同步进出格，避免密集怪群每次索敌、闲逛都扫描其他怪物和掉落。 */
  private readonly playersByCell: Set<Player>[] = [];
  // 玩家满员后仍须接收怪物和掉落，但无需为远处每个跨格玩家尝试占位。
  private readonly openViews: Set<Player>[] = [];
  private readonly nonPlayers: Set<Monster | Drop>[] = [];
  /** 驻点与怪物当前位置分开索引，追击离家后也不能让另一只怪占据它的家。 */
  private readonly monsterHomes: AoiGrid;
  private habitatPlanner?: MonsterHabitatPlanner;
  /** 所有实体，包括玩家、怪物和地上的物品。AOI 里的 id 都能在这里找到。 */
  private readonly entities = new Map<number, Entity>();
  private readonly players = new Map<number, Player>();
  private readonly characters = new Map<number, Player>();
  private readonly monsters: Monster[] = [];
  private readonly monstersById = new Map<number, Monster>();
  /** 普通战利品按出现时间排列。PvP 战利品可能较晚从数据库确认，单独检查它们的时限。 */
  private readonly drops = new Map<number, Drop>();
  private readonly persistentDrops = new Set<Drop>();
  private readonly discardRequests = new WeakMap<Connection, { session: string; sequence: number }>();
  private readonly workshopRequests = new WeakMap<Connection, number>();
  private readonly attributeRequests = new WeakMap<Connection, number>();
  private readonly craftRequests = new WeakMap<Connection, number>();
  private readonly equipRequests = new WeakMap<Connection, { last: number; confirmed?: number }>();
  private readonly dropGrid: DropGrid;
  readonly storySites: readonly StorySite[];
  private readonly ai: MonsterAi;
  private readonly lootRandom: () => number;
  private readonly nearby: Player[] = [];
  private readonly nearbyDrops: Drop[] = [];
  /** 这个 tick 里每堆掉落最近的合法拾取者，以及对应的距离。 */
  private readonly nearestPickers = new Map<number, Player>();
  private readonly nearestPickerDist = new Map<number, number>();
  private readonly plannedPickers = new Set<Player>();
  private readonly pickupRadii = new WeakMap<Equipment, number>();
  /** 最近拾取者是按哪个时刻算的；只有同一个时刻的拾取才按距离让位。 */
  private pickPlanAt = -1;
  private pathQueue: Player[] = [];
  /** 已结束但还没结算完的键盘路段。Map 保留先来顺序，超出检查额度的玩家下一步优先。 */
  private readonly keyboardSteps = new Map<Player, {
    segments: { from: number; until: number; goal: Point }[];
    until: number;
    stopSeq?: number;
  }>();
  private completedPaths: { paths: PathResult[]; receivedAt: number }[] = [];
  // 每组只处理固定观察者；单线程回退也不能借用另一组的增量基线。
  private readonly syncGroups = Array.from({ length: 2 }, () => ({
    planner: new SnapshotPlanner(), seq: 0, pending: false, refresh: new Set<number>(),
  }));
  private clock = 0;
  readonly moveWait = new Durations();
  readonly pathDispatch = new Durations();
  readonly pathApply = new Durations();
  readonly syncWait = new Durations();
  readonly syncDelivery = new Durations();
  readonly profile = process.env.WORLD_PROFILE === '1' ? new WorldProfile() : undefined;
  private readonly deltaRepair = process.env.SYNC_DELTA_REPAIR === '1';
  readonly phases = {
    tickPaths: new Durations(), tickMonsters: new Durations(), tickPickupPlan: new Durations(),
    tickPlayers: new Durations(), tickEvents: new Durations(), syncCollect: new Durations(),
  };
  readonly syncStats = { busyFrames: 0, coalescedFrames: 0, repairedFrames: 0, sentRepairedFrames: 0, monsterRepairs: 0, peakOthers: 0,
    revisionRepairs: 0, partialRepairs: 0, membershipRepairs: 0, invalidAdditions: 0, pinnedRepairs: 0,
    revisionCauses: { reconnect: 0, respawn: 0, crossCell: 0, keyframe: 0, mixed: 0, incoming: 0 } };
  private nextId = 1;
  private tickCount = 0;

  /** 正式服与本地预览共用掉落开关。单测、测算仍可通过构造函数独立控制随机序列。 */
  static withRandomDrops(map: GameMap, persistence?: WorldPersistence, compute?: WorldCompute): World {
    return new World(map, Math.random, persistence, compute, undefined, undefined, undefined, undefined,
      Math.random, undefined, undefined, undefined, Math.random, () => randomInt(10_000) / 10_000, Math.random);
  }

  /** lootRandom 决定掉什么、掉在哪，返回 [0, 1) 的随机数。测试里可以换成固定的序列。 */
  constructor(map: GameMap, lootRandom: () => number = Math.random, private readonly persistence?: WorldPersistence,
    private readonly compute?: WorldCompute, interactionRandom: () => number = Math.random,
    /** 抽符文候选与暴击各自独立，不能复用掉落随机序列，否则掉落测试的固定序列会变。 */
    affixRandom: () => number = Math.random,
    private readonly critRandom: () => number = Math.random,
    private readonly wallClock: () => number = () => performance.timeOrigin + performance.now(),
    /** 职业散件与军装碎甲使用独立于通用掉落的随机源，实服与预览由 withRandomDrops 启用。 */
    private readonly setRandom: () => number = () => 1,
    /** 铁匠强化独立随机源；失败重试沿用已算好的结果，不重新抽取。 */
    private readonly enhanceRandom: () => number = Math.random,
    /** 法师武器掉落独立随机源；没有在线法师参与时不消耗。 */
    private readonly mageRandom: () => number = Math.random,
    private readonly duplicateRandom: () => number = Math.random,
    /** 军用钢锭独立判定，实服与预览由 withRandomDrops 启用。 */
    private readonly steelRandom: () => number = () => 1,
    /** 命中独立抽取。实服与预览启用随机，单测可指定命中或落空，不干扰掉落与暴击。 */
    private readonly accuracyRandom: () => number = () => 0,
    private readonly runeRandom: () => number = () => 1) {
    this.map = map;
    this.dragon = new DragonChallenge(dragonWorldKey(map.seed));
    this.lootRandom = lootRandom;
    this.villages = villagePositions(map.size);
    this.merchants = this.villages.map(({ faction }) => merchantPosition(map.size, faction));
    this.warehouses = this.villages.map(({ faction }) => warehousePosition(map.size, faction));
    this.questSites = patrolSites(map);
    this.patrolPoints = Object.entries(this.questSites) as [PatrolSiteId, Point][];
    this.storySites = map.sites?.story ?? placeStorySites(map);
    this.pathfinder = new Pathfinder(map);
    this.monsterPathfinder = new Pathfinder(withSafeZonesBlocked(map, this.villages));
    this.aoi = new AoiGrid(map.size, AOI_CELL_SIZE);
    this.monsterHomes = new AoiGrid(map.size, AOI_CELL_SIZE);
    this.parties = new Parties({
      player: id => this.players.get(id),
      playerByCharacter: characterId => this.characters.get(characterId),
      players: () => this.players.values(),
    });
    this.chat = new WorldChat(this.players, this.aoi, characterId => {
      const party = this.parties.partyOf(characterId);
      return party ? { id: party.id, members: this.parties.members(characterId) } : null;
    });
    this.duels = new Duels({
      player: id => this.players.get(id),
      sameParty: (a, b) => this.parties.sameParty(a.characterId, b.characterId),
      safe: p => this.inSafeZone(p.x, p.z),
      visible: (a, b) => this.pathfinder.lineOfSight(a.x, a.z, b.x, b.z),
      start: (p, other) => {
        this.stopPlayer(p); this.interactions.cancel(p); this.relics.cancel(p);
        this.pinPlayer(p, other);
      },
      finish: (p, other, now) => {
        if (p.targetId === other.id) this.stopPlayer(p);
        this.broadcastEffects(p, now);
        this.checkpoint(p);
      },
    });
    this.military = new MilitaryService({
      find: id => this.characters.get(id),
      players: () => this.players.values(),
      badge: (p, badge) => this.broadcastNear(p.id, { t: 'militaryBadge', id: p.id, badge }),
      notice: (faction, text) => {
        const msg = this.chat.systemNotice(text);
        for (const p of this.players.values()) if (p.faction === faction && p.disconnectedUntil === null) p.conn.send(msg);
      },
      save: (result, done) => this.persistence?.results ? this.persistence.results(result, done) : done(),
      nearMentor: p => !!p.faction && this.nearQuestPoint(p, mentorPosition(this.map.size, p.faction)),
      supply: (p, bag, rank, military) => {
        p.bag = bag;
        this.transferLoot(p, { kind: 'inventory', military }, this.clock, () => {
          for (const [item, count] of militarySupplyItems(rank)) this.growth.produced(p, 'military', item, count);
        });
      },
    }, this.wallClock);
    this.relics = new RelicTransport(map, {
      character: id => this.characters.get(id),
      near: (p, at) => this.nearQuestPoint(p, at),
      broadcast: msg => this.broadcastAll(msg),
      notice: text => this.broadcastAll(this.chat.systemNotice(text)),
      carrier: (p, until) => this.broadcastNear(p.id, { t: 'relicCarrier', id: p.id, until }),
      guard: point => this.spawnRelicGuard(point),
      escorts: (p, now) => this.parties.members(p.characterId).filter(m => m !== p && m.faction === p.faction &&
        !m.dead && m.disconnectedUntil === null && Math.hypot(m.x - p.x, m.z - p.z) <= 25 &&
        (now === undefined || this.parties.shareReady(p.characterId, m.characterId, now))),
      save: (change, p, reward, confirm, escorts) => {
        const at = this.wallClock();
        const military = p && reward ? [...this.military.ledger.reserve(p, 'delivery', at),
          ...escorts.flatMap(m => this.military.ledger.reserve(m, 'escort', at))] : [];
        if (p) this.transferLoot(p, { kind: 'relic', change, ...(reward && { assets: p.assets, military }) }, this.clock, () => {
          if (reward) {
            this.growth.gold(p, 'relic', RELIC.gold);
            this.publishMerit(p);
            // 远征进度在交付确认之后才记，和功勋一起发布。
            if (this.creditWeekly(p, 'expedition')) p.questUpdatePending = true;
          }
          confirm();
        });
        else if (this.persistence?.relic) this.persistence.relic(change, confirm);
        else confirm();
      },
    });
    this.dropGrid = new DropGrid(map.size, DROP_CELL_SIZE);
    const host: AiHost = {
      pathfinder: this.monsterPathfinder,
      playersNear: (m) => this.playersNear(m),
      findPlayer: (id) => this.players.get(id),
      inSafeZone: (x, z) => this.inSafeZone(x, z),
      canRespawn: (m, point) => this.canRespawnMonster(m, point),
      dealDamage: (attacker, target, amount, now) => this.dealDamage(attacker, target, amount, now),
      healed: (m, amount) => this.broadcastNear(m.id, { t: 'heal', id: m.id, amount }),
      moved: (m) => this.afterMove(m),
      hide: (m) => {
        this.removeFromView(m, false);
        m.inWorld = false;
      },
      show: (m) => {
        this.monsterHomes.move(m.id, m.homeX, m.homeZ);
        m.inWorld = true;
        this.addToView(m);
      },
      targetChanged: (m, previousId) => this.monsterTargetChanged(m, previousId),
    };
    this.ai = new MonsterAi(host, map.seed);
    this.interactions = new WorldInteractions({
      seed: map.seed,
      blocked: p => !!this.duels.opponentId(p.id) || this.keyboardSteps.has(p) || this.relics.channeling(p),
      work: (p, object, startedAt = this.clock) => {
        p.work = object ? { objectId: object.id, startedAt, x: object.x, z: object.z, tool: object.mine ? p.publishedPickaxe : 'axe' } : undefined;
        this.broadcastNear(p.id, { t: 'workPose', id: p.id, pose: p.work ?? null });
      },
      worldKey: chestWorldKey(map.seed), objects: map.sites?.objects ?? [],
      reachable: (p, o) => this.pathfinder.lineOfSight(p.x, p.z, o.at.x, o.at.z),
      broadcast: msg => this.broadcastAll(msg),
      notice: text => this.broadcastAll(this.chat.systemNotice(text)),
      rest: (p, facing) => {
        p.restAt = facing ? { x: facing.x, z: facing.z } : undefined;
        this.broadcastNear(p.id, { t: 'restPose', id: p.id, at: p.restAt ?? null });
      },
      transfer: (p, change, now, done) => {
        if (change.kind === 'chest') for (const stack of change.stacks)
          this.growth.produced(p, 'chest', stack.item, stack.count);
        this.transferLoot(p, change, now, done);
      },
      drops: (stacks, id, at) => { stacks.forEach((stack, index) => this.restoreLoot({ ...stack, key: lootKey(id, stack.item, index),
        settledAt: at, publicAt: at + stack.exclusiveMs!, expiresAt: at + stack.lifetimeMs! })); },
      chestOpened: (p) => this.chestOpened(p),
    }, interactionRandom, affixRandom);

  }

  get playerCount(): number {
    return this.players.size;
  }

  /** 活着的怪物数。 */
  get monsterCount(): number {
    let alive = 0;
    for (const m of this.monsters) if (!m.dead) alive++;
    return alive;
  }

  /** 累计的怪物寻路次数。 */
  get monsterPathfinds(): number {
    return this.ai.pathfinds;
  }

  /** 现在地上的物品堆数。 */
  get dropCount(): number {
    return this.drops.size + this.persistentDrops.size;
  }

  getPlayer(id: number): PlayerState | undefined {
    const p = this.players.get(id);
    return p
      ? {
          name: p.name, mana: p.mana, ...(p.classId === 'archer' && { focus: p.focus }),
          assets: { ...p.assets, bank: copyBag(p.assets.bank) },
          x: p.x,
          z: p.z,
          moving: p.moving,
          hp: p.hp,
          dead: p.dead,
          items: bagTotals(p.bag),
          slots: cloneSlots(p.bag.slots),
          equipment: { ...p.equipment },
          equipmentAffixes: { ...p.equipmentAffixes },
          equipmentEnhance: { ...p.equipmentEnhance }, weaponGem: p.socket.gem, pickaxe: p.pickaxe,
          runes: { ...p.runes },
          weapon: p.equipment.mainHand ?? null,
          xp: p.xp,
          quests: readQuestState(p.quests, p.level),
        }
      : undefined;
  }

  getMonster(id: number): MonsterState | undefined {
    const m = this.monstersById.get(id);
    return m ? {
      x: m.x, z: m.z, moving: m.moving, hp: m.hp, maxHp: m.maxHp, dead: m.dead, ai: m.ai,
      homeX: m.homeX, homeZ: m.homeZ, respawnAt: m.respawnAt, habitatId: m.habitat?.id ?? null,
      monsterKind: m.monsterKind, level: m.level, inWorld: m.inWorld,
    } : undefined;
  }

  /**
   * (x, z) 是否在出生点周围的安全区里。
   * 按格子算，供怪物寻路、PvE 和单挑使用；阵营 PvP 另按双方身份判断庇护。
   */
  inSafeZone(x: number, z: number): boolean {
    return Boolean(villageAt(this.villages, x, z));
  }

  /** 造型只在己方新手村、活着且站定时修改；位置和移动仍完全由普通 moveTo 驱动。 */
  changeAppearance(id: number, appearance: Appearance, now: number): boolean {
    const p = this.players.get(id);
    const home = p && villageAt(this.villages, p.x, p.z);
    if (!p || p.dead || p.moving || p.path || p.pendingTarget || home?.faction !== p.faction ||
      !appearanceAvailable(appearance)) {
      p?.conn.send({ t: 'appearanceError', reason: 'unavailable' });
      return false;
    }
    // 旧标签页没有肤色控件，修改发型时不能把新客户端保存的肤色抹掉。
    if (appearance.skinTone === undefined && p.appearance?.skinTone !== undefined) {
      appearance = { ...appearance, skinTone: p.appearance.skinTone };
    }
    if (sameAppearance(p.appearance, appearance)) {
      p.conn.send({ t: 'appearance', id: p.id, appearance: { ...appearance } });
      return true;
    }
    if (now < p.nextAppearanceAt) {
      p.conn.send({ t: 'appearanceError', reason: 'cooldown', retryMs: Math.ceil(p.nextAppearanceAt - now) });
      return false;
    }
    p.appearance = { ...appearance };
    p.nextAppearanceAt = now + APPEARANCE_CHANGE_COOLDOWN_MS;
    this.broadcastNear(p.id, { t: 'appearance', id: p.id, appearance: { ...appearance } });
    this.persistence?.appearance?.(p.characterId, appearance);
    return true;
  }

  /**
   * 玩家进入世界。spawn、hp、items、weapon 是存档里的位置、血量、背包和手里的武器；
   * 不传时在出生点附近随机一个位置、满血、空背包、空手。
   */
  join(
    name: string,
    conn: Connection,
    now: number,
    spawn?: Point,
    hp?: number,
    items?: Inventory,
    weapon?: ItemId | null,
    profile?: PlayerProfile,
  ): number {
    const id = this.nextId++;
    const pos = spawn ? this.restoreWalkableSpawn(spawn) ?? this.randomSpawn(profile?.faction)
      : this.randomSpawn(profile?.faction);
    const xp = profile?.xp ?? 0;
    const level = levelForXp(xp);
    const attributes = { ...(profile?.attributes ?? EMPTY_ALLOCATION) };
    const classId = profile?.classId ?? 'adventurer';
    const equipment = readEquipment(profile?.equipment, weapon);
    const gem = weaponGem(equipment.mainHand, profile?.weaponGem);
    const pickaxe = profile?.pickaxe ?? 'bronze';
    const equipmentPoints = equipmentAttributes(classId, attributes, equipment, gem);
    const activePoints = sumAttributes(attributes, equipmentPoints);
    const maxHp = playerMaxHp(level, classId, activePoints);
    const quests = readQuestState(profile?.quests, level);
    const characterId = profile?.characterId ?? id;
    const repairedBoard = refreshContractBoard(quests, characterId);
    refreshWeeklyBoard(quests.weekly, characterId, level);
    const equipmentAffixes = readAffixMap(profile?.equipmentAffixes, equipment);
    const equipmentEnhance = readEnhanceMap(profile?.equipmentEnhance, equipment);
    const player: Player = {
      kind: 'player',
      id,
      name: sanitizeName(name, `玩家${id}`),
      conn,
      characterId,
      faction: profile?.faction,
      appearance: profile?.appearance,
      nextAppearanceAt: now,
      disconnectedUntil: null,
      // 先固定高频可选字段的布局，避免首次移动、战斗、拾取的顺序让玩家对象产生不同形状。
      sampledViewSize: 0, viewReset: undefined, pendingEntries: undefined,
      keyboardAt: undefined, keyboardRemainingMs: undefined, jumpLandedAt: undefined,
      jumpMoveTarget: undefined, targetSeq: undefined, motion: undefined, combatStanceUntil: undefined,
      brokenArmorUntil: undefined, frostUntil: undefined, armorBreakUntil: undefined, repelUntil: undefined,
      lootPendingSince: undefined, warehouseChange: undefined, discarded: undefined, military: undefined,
      rationsUntil: undefined, nextRationAt: undefined, fireResistUntil: undefined, restAt: undefined,
      partyId: undefined, mageCast: undefined, spellLifestealBudget: undefined, work: undefined,
      lastPvpAt: -Infinity,
      lastAttacker: 0, attackedAt: -Infinity, enteredWorldAt: now,
      visiblePlayers: new Set(), observers: new Set(), viewRevision: 0, sentViewRevision: -1, monstersChanged: false,
      lastFrame: 0, nextKeyframe: 0,
      moveSeq: 0, requestedAt: now, publishedEquipment: { ...equipment }, publishedAffixes: { ...equipmentAffixes },
      publishedEnhance: { ...equipmentEnhance }, socket: { gem }, publishedGem: gem,
      pickaxe, publishedPickaxe: pickaxe,
      mines: new Map(profile?.mines?.map(node => [node.id, { ...node }])),

      xp,
      level,
      publishedLevel: level,
      quests,
      classId, attributes, equipmentPoints, activePoints,
      profession: {
        pursuitReady: this.skillHistory.get(characterId)?.pursuitReady,
        survivalReady: this.skillHistory.get(characterId)?.survivalReady,
      }, focus: readFocus(profile?.focus),
      mana: profile?.mana === undefined ? maxMana(classId, level, activePoints) : readMana(profile.mana, classId, level, activePoints),
      nextManaRegenAt: now + 1000, spellReadyAt: 0, shieldUntil: 0, shieldAmount: 0,
      skillCooldowns: { ...this.skillHistory.get(characterId)?.active },
      chargedStrikeUntil: 0,
      guardUntil: 0,
      battleFuryUntil: 0,
      questUpdatePending: false,
      questCheckpointPending: false,
      lootWrites: 0,
      dragonClaims: new Set(),
      nextDiscardAt: now,
      diedInPvp: false,
      x: pos.x,
      z: pos.z,
      path: null,
      pathIndex: 0,
      maxHp,
      hp: hp === undefined ? maxHp : Math.min(maxHp, Math.max(1, Math.round(hp))),
      moving: false,
      dead: false,
      targetId: 0,
      nextAttackAt: 0,
      manualAttack: false,
      manualAttackUntil: 0,
      attackDirection: { x: 0, z: 1 },
      firearm: { rounds: 0, reloadUntil: null, charge: 0, chargeUntil: null },
      firearmBlockedUntil: 0,
      staffStillSince: now,
      respawnAt: 0,
      pendingTarget: null,
      pathJobSeq: null,
      queued: false,
      lastPathAt: -Infinity,
      // 重新登录不能跳过绷带、休息等操作的脱战等待。
      lastCombatAt: now,
      assets: profile?.assets ? { ...profile.assets, bank: copyBag(profile.assets.bank) } : newVillageAssets(),
      publishedHonor: honorTitle(profile?.assets?.earned ?? 0),
      publishedMerit: { balance: profile?.assets?.merit ?? 0, earned: profile?.assets?.earned ?? 0 },
      bag: readBag(items, profile?.slots),
      runes: readRunePouch(profile?.runes),
      equipment,
      equipmentAffixes,
      equipmentEnhance,
      setRuntime: {
        breakerSpreadReadyAt: 0, oathShield: 0, oathShieldUntil: 0, nextOathShieldAt: now,
        lastStandUntil: 0, lastStandReadyAt: 0, dragonBloodUntil: 0, dragonBloodReadyAt: 0,
        moonReviveReadyAt: 0, sundrakeUntil: 0, sundrakeReadyAt: 0,
      },
      stats: combatStats(equipment, equipmentAffixes, equipmentEnhance, profile?.classId, level),
      // 药水也一样，刚上线先走一轮冷却，不能靠重新登录连着喝。
      nextPotionAt: now + POTION_COOLDOWN_MS,
    };
    this.players.set(id, player);
    this.characters.set(characterId, player);
    this.chat.add(player);
    this.entities.set(id, player);
    if (profile?.respawning) this.military.respawn(player, now);
    this.sendWelcome(player, now);
    this.addToView(player);
    this.parties.online(player, now);
    this.grantPendingDragonRewards(player, now);
    this.sendSetState(player, now);
    if (repairedBoard) this.checkpoint(player);
    if (spawn && (spawn.x !== pos.x || spawn.z !== pos.z))
      this.persistence?.save(characterId, this.getSaveState(id)!);
    return id;
  }

  disconnect(id: number, now = this.clock): void {
    const p = this.players.get(id);
    if (!p) return;
    this.duels.interrupt(id, 'disconnected', now);
    this.cancelReload(p);
    p.firearm.charge = 0;
    p.firearm.chargeUntil = null;
    this.interactions.cancel(p);
    this.relics.cancel(p);
    this.parties.offline(p, now);
    p.conn = DISCONNECTED;
    this.cancelTechnique(p, now);
    p.disconnectedUntil = p.dead ? p.respawnAt : p.lastPvpAt + PVP_DISCONNECT_MS;
    if (this.relics.hasOrAcquiring(p)) p.disconnectedUntil = Math.max(p.disconnectedUntil, now + PVP_DISCONNECT_MS);
    this.stopPlayer(p);
    this.forgetThreat(p.id);
  }

  canLeave(id: number, now: number): boolean {
    const p = this.players.get(id);
    if (p && p.disconnectedUntil !== null && now >= p.disconnectedUntil && this.relics.hasOrAcquiring(p)) {
      this.relics.lose(p);
      return false;
    }
    return !p || (p.disconnectedUntil !== null && now >= p.disconnectedUntil && p.lootWrites === 0 && !p.motion);
  }

  reconnect(id: number, conn: Connection, now: number): void {
    const p = this.players.get(id);
    if (!p) return;
    this.duels.interrupt(id, 'disconnected', now);
    // 顶号会直接替换连接，可能没有经过 disconnect。
    this.interactions.endVillageRest(p);
    this.cancelTechnique(p, now);
    this.cancelReload(p);
    p.firearm.charge = 0;
    p.firearm.chargeUntil = null;
    // 连接能在两次 tick 之间恢复，超时后的重连也必须兑现已经到期的落地规则。
    if (p.disconnectedUntil !== null && now >= p.disconnectedUntil) this.relics.lose(p);
    else this.relics.cancel(p);
    p.conn = conn;
    p.nextManaRegenAt = now + 1000;
    p.disconnectedUntil = null;
    this.parties.online(p, now);
    p.viewReset ??= 'reconnect';
    p.viewRevision++;
    p.lastFrame = 0;
    this.stopPlayer(p);
    // 新客户端的目标序号从 0 开始，旧连接的受击提示不能延续到新会话。
    p.targetSeq = undefined;
    this.sendWelcome(p, now);
    this.sendSetState(p, now);
    const cell = this.aoi.cellOf(id);
    if (cell !== undefined) {
      const entities: EntityInfo[] = [];
      for (const near of this.aoi.neighbors(cell)) {
        for (const otherId of this.aoi.idsIn(near)) {
          const entity = this.entities.get(otherId);
          if (entity && this.canSee(p, entity) && (entity.kind !== 'player' || entity === p || p.visiblePlayers.has(otherId))) entities.push(info(entity, p));
        }
      }
      conn.send({ t: 'enter', entities });
    }
    this.grantPendingDragonRewards(p, now);
  }

  private stopPlayer(p: Player, reason: 'reset' | 'motion' | 'input' = 'reset'): void {
    this.cancelCast(p.id, this.clock);
    p.moveSeq++;
    p.jumpMoveTarget = undefined;
    p.jumpLandedAt = undefined;
    p.keyboardAt = undefined;
    p.keyboardRemainingMs = undefined;
    if (reason !== 'input') this.keyboardSteps.delete(p);
    p.pendingTarget = null;
    p.pathJobSeq = null;
    p.path = null;
    p.moving = false;
    p.staffStillSince = this.clock;
    if (reason === 'reset') this.setPlayerTarget(p, 0);
  }

  private setPlayerTarget(p: Player, targetId: number): void {
    if (targetId === 0) { p.manualAttack = false; p.manualAttackUntil = 0; }
    if (p.targetId === targetId) return;
    this.cancelCast(p.id, this.clock);
    p.manualAttackUntil = 0;
    p.targetId = targetId;
    this.broadcastNear(p.id, { t: 'combatTarget', id: p.id, targetId });
  }

  requestKeyframe(id: number): void {
    const p = this.players.get(id);
    if (p) { p.lastFrame = 0; p.viewRevision++; p.viewReset ??= 'keyframe'; }
  }

  getVitals(id: number) {
    const p = this.players.get(id);
    if (!p) return;
    let hp = this.duels.savedHp(p), mana = p.mana;
    // 周期存档可能排在换装事务之后。两者都按即将落库的装备截断，不能反过来影响当前战斗。
    if (p.lootWrites && (p.socket.gem !== p.publishedGem || EQUIP_SLOTS.some(slot => p.equipment[slot] !== p.publishedEquipment[slot]))) {
      const points = sumAttributes(p.attributes, equipmentAttributes(p.classId, p.attributes, p.equipment, p.socket.gem));
      hp = Math.min(hp, playerMaxHp(p.level, p.classId, points));
      mana = Math.min(mana, maxMana(p.classId, p.level, points));
    }
    return { x: p.x, z: p.z, hp, mana, ...(p.classId === 'archer' && { focus: p.focus }) };
  }

  /** 存档与实时战斗状态分开，临时切磋伤势不能随物品事务或离线保存落库。 */
  getSaveState(id: number): PlayerState | undefined {
    const state = this.getPlayer(id);
    return state && Object.assign(state, this.getVitals(id));
  }

  duel(id: number, request: DuelRequest, now = this.clock): void {
    const p = this.players.get(id);
    if (p) this.duels.request(p, request, now);
  }

  /** 队伍邀请、招募板与掉落分配模式入口。 */
  party(id: number, request: Extract<ClientMsg, { t: 'partySync' | 'partyCreate' | 'partyInvite' | 'partyReply' | 'partyLeave' | 'partyKick' | 'partyTransfer' | 'partyRecruitCreate' | 'partyRecruitCancel' | 'partyRecruitApply' | 'partyRecruitJoin' | 'partyRecruitDecide' | 'lootMode' }>, now = this.clock): void {
    const p = this.players.get(id);
    if (p) this.parties.request(p, request, now);
  }

  /** 旧档和原实体重连共用校验。只处理套装，保留散件原有位置和旧档等级豁免。 */
  private checkWornSets(p: Player, now: number): boolean {
    const rank = p.faction ? this.military.ledger.status(p.characterId, this.wallClock()).rank : undefined;
    const returnedGear: BagStack[] = [];
    let removed = 0;
    for (const slot of EQUIP_SLOTS) {
      const item = p.equipment[slot];
      if (!item || !ITEMS[item].set || canEquip(p.classId, p.publishedLevel, item, rank)) continue;
      removed++;
      if (!unequipToBag(p.bag, p.equipment, p.equipmentAffixes, slot, item, p.equipmentEnhance)) {
        returnedGear.push({ item, count: 1, affixes: p.equipmentAffixes[slot], enhance: p.equipmentEnhance[slot] });
        delete p.equipment[slot];
        delete p.equipmentAffixes[slot];
        delete p.equipmentEnhance[slot];
      }
      // 进入视野前排除无效部位，不发布其他尚未确认的变动。
      const published = { ...p.publishedEquipment };
      delete published[slot];
      p.publishedEquipment = published;
      delete p.publishedEnhance[slot];
      delete p.publishedAffixes[slot];
    }
    if (!removed) return false;
    p.stats = combatStats(p.publishedEquipment, p.publishedAffixes, p.publishedEnhance, p.classId, p.publishedLevel);
    this.refreshAttributes(p);
    this.syncSetRuntime(p, now);
    if (this.aoi.cellOf(p.id) !== undefined)
      this.broadcastNear(p.id, { t: 'equipment', id: p.id, equipment: p.publishedEquipment, equipmentEnhance: p.publishedEnhance });
    // 退回和卸下写入同一幂等事务。待领区在下次有空间登录时自动补发。
    this.transferLoot(p, { kind: 'inventory', returnedGear }, now, () => {
      p.conn.send({ t: 'villageHint', text: '已卸下 ' + removed + ' 件不满足穿戴条件的套装。' +
        (returnedGear.length ? returnedGear.length + ' 件暂存待领区，腾出行囊后重新登录领取。' : '已退回行囊。') });
    });
    return true;
  }

  private sendWelcome(p: Player, now: number): void {
    p.conn.send({ t: 'welcome', selfId: p.id, seed: this.map.seed, mapVersion: MAP_LAYOUT_VERSION,
      protocolVersion: GAME_PROTOCOL_VERSION, serverTime: now, dayPhaseMs: valleyPhase(this.wallClock()),
      ...(p.conn.chatVersion ? { chatVersion: p.conn.chatVersion } : {}) });
    if (!this.checkWornSets(p, now)) this.sendInventory(p);
    this.sendFirearmState(p);
    this.sendMana(p);
    this.sendProgression(p);
    this.sendAttributes(p);
    this.sendQuests(p);
    this.sendSkillState(p, now);
    this.interactions.welcome(p);
    this.relics.welcome(p);
    p.conn.send({ t: 'merit', ...p.publishedMerit });
    this.military.publish(p);
    if (this.boss) p.conn.send({ t: 'bossStatus', status: this.dragon.status });
  }

  leave(id: number): void {
    const player = this.players.get(id);
    if (!player) return;
    this.keyboardSteps.delete(player);
    this.duels.interrupt(id, 'disconnected', this.clock);
    this.parties.offline(player, this.clock);
    this.dragon.leave(player.characterId, onDragonChapter(player), player);
    this.characters.delete(player.characterId);
    this.interactions.cancel(player);
    this.relics.lose(player);
    this.removeFromView(player, false);
    this.forgetThreat(player.id);
    for (const [key, cooldowns] of this.skillHistory) {
      if ((cooldowns.survivalReady ?? 0) <= this.clock && (cooldowns.pursuitReady ?? 0) <= this.clock &&
          Object.values(cooldowns.active).every(until => until <= this.clock)) this.skillHistory.delete(key);
    }
    this.skillHistory.set(player.characterId, {
      active: { ...player.skillCooldowns },
      survivalReady: player.profession.survivalReady,
      pursuitReady: player.profession.pursuitReady,
    });
    this.players.delete(id);
    this.chat.remove(player);
    this.entities.delete(id);
  }

  /**
   * 玩家请求移动到 (x, z)。校验通过后排队等待寻路，返回是否接受。
   * 寻路放到 tick 里做，并且每个 tick 有次数上限，避免很多人同时点击时卡住整个世界。
   */
  moveTo(id: number, x: number, z: number, now = this.clock, keyboard = false): boolean {
    const p = this.players.get(id);
    if (!p || p.dead || p.disconnectedUntil !== null || (p.motion && p.motion.skill !== 'jump')) return false;
    const from = p.motion?.to ?? p;
    if (!isValidMoveTarget(this.map, from.x, from.z, x, z)) {
      this.stats.rejectedMoves++;
      return false;
    }
    if (keyboard) this.closeKeyboardSegment(p, now);
    else this.keyboardSteps.delete(p);
    if (p.motion) {
      p.jumpMoveTarget = { x, z, keyboardAt: keyboard ? Math.max(now, p.motion.until) : undefined };
      return true;
    }
    p.keyboardAt = keyboard ? now : undefined;
    this.cancelCast(p.id, now);
    this.interactions.cancel(p);
    this.relics.cancel(p);
    p.staffStillSince = now;
    p.jumpLandedAt = undefined;
    p.pendingTarget = { x, z };
    p.moveSeq++;
    p.pathJobSeq = null;
    p.requestedAt = now;
    if (!p.queued) {
      p.queued = true;
      this.pathQueue.push(p);
    }
    return true;
  }

  /**
   * 玩家选择攻击目标，targetId 为 0 表示取消。目标必须是活着的怪物或可交战的敌方玩家。
   * 这里只记下目标；能不能打到（距离、视线和冷却）在 tick 里判定。
   */
  setTarget(id: number, targetId: number, seq?: number, stopMove = false, manual = false, now = this.clock): boolean {
    const p = this.players.get(id);
    if (!p || p.dead) return false;
    // 指令按发送顺序到达。点选时要求停步，即使已落地或寻路仍在后台也应撤销。
    if (stopMove) {
      this.closeKeyboardSegment(p, now, seq);
      if (p.motion) p.jumpMoveTarget = undefined;
      else this.stopPlayer(p, 'input');
    }
    p.targetSeq = seq;
    if (targetId === 0) {
      this.setPlayerTarget(p, 0);
      return true;
    }
    if (!this.attackTarget(p, targetId)) {
      this.rejectTarget(p, targetId);
      return false;
    }
    // WASD 停步会重发原目标。锁定本身只中断主动交互，不重置本村休息计时。
    this.interactions.cancelAction(p);
    this.relics.cancel(p);
    this.setPlayerTarget(p, targetId);
    if (p.manualAttack !== manual) p.manualAttackUntil = 0;
    p.manualAttack = manual;
    const target = this.players.get(targetId);
    if (target) this.pinPlayer(p, target);
    return true;
  }

  /** 鼠标按下只提交出手意图；是否空挥、伤害、冷却和弹药都由服务器判定。 */
  attackInput(id: number, pressed: boolean, now: number, direction?: Point): void {
    const p = this.players.get(id);
    if (!p) return;
    if (!pressed) { p.manualAttackUntil = 0; return; }
    if (p.dead || p.disconnectedUntil !== null) return;
    if (p.manualAttackUntil <= now) this.cancelCast(p.id, now);
    if (direction) p.attackDirection = direction;
    if (p.targetId && !p.manualAttack) {
      // 右键选中的目标仍自动攻击；左键只尝试提前出手一次，不改变持续攻击状态。
      this.interactions.cancelAction(p);
      this.relics.cancel(p);
      this.playerAttack(p, now);
      return;
    }
    const wasHeld = p.manualAttackUntil > now;
    p.manualAttackUntil = now + MANUAL_ATTACK_TIMEOUT_MS;
    if (wasHeld) return;
    this.interactions.cancelAction(p);
    this.relics.cancel(p);
    if (p.targetId) this.playerAttack(p, now);
    else this.playerMissAttack(p, now);
  }

  private rejectTarget(p: Player, id: number, reason?: 'evading'): void {
    this.setPlayerTarget(p, 0);
    if (p.targetSeq !== undefined) p.conn.send({ t: 'targetCleared', id, seq: p.targetSeq, ...(reason ? { reason } : {}) });
  }

  interact(id: number, objectId: string, now: number): boolean {
    const p = this.players.get(id);
    if (p?.motion) return false;
    const started = !!p && this.interactions.start(p, objectId, now);
    if (p && started) { this.cancelCast(p.id, now); this.relics.cancel(p); this.cancelReload(p); }
    return started;
  }
  cancelInteraction(id: number): void { const p = this.players.get(id); if (p) this.interactions.cancel(p); }
  private acceptWorkshop(p: Player, requestId: number): boolean {
    if (!Number.isSafeInteger(requestId) || requestId <= (this.workshopRequests.get(p.conn) ?? 0)) return false;
    this.workshopRequests.set(p.conn, requestId);
    return true;
  }

  campAction(id:number, msg:CampRequest, now:number):boolean {
    const p=this.players.get(id);
    if (!p || !this.acceptWorkshop(p,msg.requestId)) return false;
    return this.interactions.camp(p,msg.id,msg.action,now);
  }

  smith(id: number, msg: SmithRequest, now: number): void {
    const p = this.players.get(id);
    if (!p || !this.acceptWorkshop(p, msg.requestId)) return;
    const conn = p.conn;
    const reply = (ok: boolean, text: string) => {
      if (p.conn === conn) conn.send({ t: 'smithResult', requestId: msg.requestId, ok, text });
    };
    if (this.interactions.forgeProblem(p, msg.id, now) || this.keyboardSteps.has(p) ||
      this.duels.opponentId(id) || this.relics.channeling(p) || p.profession.sequence)
      return reply(false, '请在本村铁匠旁脱战站定，等待上一笔操作完成。');
    if ('item' in msg && !canEquipClass(p.classId, msg.item)) return reply(false, '不能操作其他职业的武器。');
    const result = prepareSmith(p.bag, p.pickaxe, msg);
    if (typeof result === 'string') return reply(false, result);
    p.bag = result.bag;
    p.pickaxe = result.pickaxe;
    this.commitInventory(p, () => {
      if (p.publishedPickaxe !== result.pickaxe) {
        p.publishedPickaxe = result.pickaxe;
        p.conn.send({ t: 'mines', states: [], pickaxe: p.publishedPickaxe });
      }
      reply(true, result.text);
    });
  }

  private enhanceError(p: Player, reason: EnhanceProblem, requestId: number): false {
    p.conn.send({ t: 'enhanceError', reason, requestId });
    return false;
  }

  /** 铁匠强化：整笔在背包副本上结算，落库确认后才发结果；失败最多降 1 级，不破碎。 */
  enhance(id: number, objectId: string, index: number, item: ItemId, target: number, now: number,
    mode: 'gold' | 'ingot', requestId: number, gem?: GemId): boolean {
    const p = this.players.get(id);
    if (!p || !this.acceptWorkshop(p, requestId)) return false;
    const conn = p.conn;
    const reject = (reason: EnhanceProblem) => this.enhanceError(p, reason, requestId);
    if (mode !== 'gold' && mode !== 'ingot') return reject('invalid');
    if (p.bag.slots[index]?.gem !== gem) return reject('item');
    if (this.keyboardSteps.has(p) || this.duels.opponentId(id) || this.relics.channeling(p)) return reject('busy');
    if (p.dead || p.disconnectedUntil !== null) return reject('combat');
    if (p.lootWrites) return reject('busy');
    const problem = this.interactions.forgeProblem(p, objectId, now);
    if (problem) return reject(problem);
    if (!canEquipClass(p.classId, item)) return reject('item');
    const result = prepareEnhance(p.bag, index, item, target, this.enhanceRandom, mode);
    if (typeof result === 'string') return reject(result);
    p.bag = result.bag;
    this.growth.gold(p, 'enhance', -result.gold);
    this.cancelCast(p.id, now);
    this.relics.cancel(p);
    this.cancelReload(p);
    this.commitInventory(p, () => p.conn === conn && conn.send({
      t: 'enhanceResult', requestId, ...(result.ingots && { ingots: result.ingots }), index, item, from: result.from, to: result.to,
      success: result.success, downgraded: result.downgraded, gold: result.gold,
    }));
    return true;
  }

  /** 刻符文：付一次材料换三个候选符文；距离、阵营与忙碌校验和打造共用。 */
  runeRoll(id: number, objectId: string, recipe: string, now: number): boolean {
    const p = this.players.get(id);
    const before = p?.bag.gold ?? 0;
    const started = !!p && this.interactions.rollRunes(p, objectId, recipe, now);
    if (p && started) {
      this.growth.gold(p, 'rune', p.bag.gold - before);
      this.cancelCast(p.id, now);
      this.relics.cancel(p);
      this.cancelReload(p);
    }
    return started;
  }

  private runeError(p: Player, reason: RuneErrorReason): false {
    p.conn.send({ t: 'runeError', reason });
    return false;
  }

  /** 三选一：选中的候选存进符文袋，其余作废；落库确认后才通知客户端清空候选。 */
  runeChoose(id: number, offerId: number, pick: number): boolean {
    const p = this.players.get(id);
    if (!p) return false;
    const offer = p.runeOffer;
    const rune = offer?.id === offerId ? offer.candidates[pick] : undefined;
    if (!offer || !rune) return this.runeError(p, 'offer');
    if (p.dead || p.disconnectedUntil !== null) return this.runeError(p, 'dead');
    if (p.lootWrites) return this.runeError(p, 'busy');
    const pouch = addRune(p.runes, rune);
    if (!pouch) return this.runeError(p, 'full');
    p.runeOffer = undefined;
    p.runes = pouch;
    this.commitInventory(p, () => p.conn.send({ t: 'runeOffer', offerId: 0, recipe: offer.recipe, candidates: [] }));
    return true;
  }

  /** 符文要镶到哪件装备上：背包里的某一格，或者已经穿在身上的部位；目标对不上就返回 null。 */
  private runeTarget(p: Player, target: RuneTarget):
    { affixes: readonly Affix[]; apply: (affixes: readonly Affix[]) => void } | null {
    if ('index' in target) {
      const stack = p.bag.slots[target.index];
      if (!stack || stack.item !== target.item || stack.count !== 1) return null;
      return {
        affixes: stack.affixes ?? [],
        apply: (affixes) => {
          if (affixes.length) stack.affixes = affixes;
          else delete stack.affixes;
        },
      };
    }
    if (p.equipment[target.slot] !== target.item) return null;
    return {
      affixes: p.equipmentAffixes[target.slot] ?? [],
      apply: (affixes) => {
        if (affixes.length) p.equipmentAffixes[target.slot] = affixes;
        else delete p.equipmentAffixes[target.slot];
      },
    };
  }

  /** 镶嵌免费、随时可换；结果随已确认的背包与装备一起发布。 */
  runeSocket(id: number, target: RuneTarget, rune: Affix): boolean {
    const p = this.players.get(id);
    if (!p) return false;
    if (p.dead || p.disconnectedUntil !== null) return this.runeError(p, 'dead');
    if (p.lootWrites) return this.runeError(p, 'busy');
    const slot = this.runeTarget(p, target);
    if (!slot) return this.runeError(p, 'invalid');
    const problem = socketProblem(target.item, slot.affixes, rune, p.runes);
    if (problem) return this.runeError(p, problem);
    const next = socketRune(target.item, slot.affixes, rune, p.runes)!;
    slot.apply(next.affixes);
    p.runes = next.pouch;
    this.commitInventory(p);
    return true;
  }

  /** 拆卸同样免费：符文回到符文袋，装备上的词条少一条。 */
  runeUnsocket(id: number, target: RuneTarget, rune: Affix): boolean {
    const p = this.players.get(id);
    if (!p) return false;
    if (p.dead || p.disconnectedUntil !== null) return this.runeError(p, 'dead');
    if (p.lootWrites) return this.runeError(p, 'busy');
    const slot = this.runeTarget(p, target);
    if (!slot) return this.runeError(p, 'invalid');
    const problem = unsocketProblem(target.item, slot.affixes, rune, p.runes);
    if (problem) return this.runeError(p, problem);
    const next = unsocketRune(target.item, slot.affixes, rune, p.runes)!;
    slot.apply(next.affixes);
    p.runes = next.pouch;
    this.commitInventory(p);
    return true;
  }

  private sendFirearmState(p: Player): void {
    p.conn.send({ t: 'firearmState', ...p.firearm });
  }

  private expireSpark(p: Player, now: number): boolean {
    if (!p.firearm.charge || (p.firearm.chargeUntil ?? 0) > now) return false;
    p.firearm.charge = 0;
    p.firearm.chargeUntil = null;
    return true;
  }

  private spendRound(p: Player, now: number): void {
    // 手动攻击可能在两个模拟步之间立刻命中，不得续上刚过期的星火。
    this.expireSpark(p, now);
    p.firearm.rounds--;
    this.stats.pistolShots++;
    this.sendFirearmState(p);
  }

  private cancelReload(p: Player): void {
    if (p.firearm.reloadUntil === null) return;
    p.firearm.reloadUntil = null;
    this.sendFirearmState(p);
    this.broadcastNear(p.id, { t: 'reloadPose', id: p.id, until: null });
  }

  private canHandleFirearm(p: Player, now: number): boolean {
    return p.classId === 'archer' && !p.dead && p.disconnectedUntil === null && isPistol(p.publishedEquipment)
      && !p.motion && !p.mageCast
      && !this.interactions.busy(p.id) && now >= p.firearmBlockedUntil;
  }

  /** 装填只改变本次会话的战斗状态，切枪不能赠送一匣子弹。 */
  reload(id: number, now = this.clock): boolean {
    const p = this.players.get(id);
    const gun = p?.publishedEquipment.mainHand && ITEMS[p.publishedEquipment.mainHand].weapon;
    if (!p || p.lootWrites || !this.canHandleFirearm(p, now) || now < p.nextAttackAt
      || p.firearm.reloadUntil !== null || p.firearm.rounds >= (gun?.magazineSize ?? PISTOL_MAGAZINE_SIZE)) return false;
    this.interactions.endVillageRest(p);
    p.firearm.reloadUntil = now + (gun?.reloadMs ?? PISTOL_RELOAD_MS);
    this.stats.reloadsStarted++;
    this.sendFirearmState(p);
    this.broadcastNear(p.id, { t: 'reloadPose', id: p.id, until: p.firearm.reloadUntil });
    return true;
  }

  private updateFirearm(p: Player, now: number): void {
    if (this.expireSpark(p, now)) this.sendFirearmState(p);
    if (!this.canHandleFirearm(p, now)) { this.cancelReload(p); return; }
    if (p.lootWrites) return;
    if (p.firearm.reloadUntil !== null) {
      if (now < p.firearm.reloadUntil) return;
      const gun = p.publishedEquipment.mainHand && ITEMS[p.publishedEquipment.mainHand].weapon;
      p.firearm.rounds = gun?.magazineSize ?? PISTOL_MAGAZINE_SIZE;
      p.firearm.reloadUntil = null;
      this.stats.reloadsCompleted++;
      this.sendFirearmState(p);
      this.broadcastNear(p.id, { t: 'reloadPose', id: p.id, until: null, completed: true });
    } else if (p.firearm.rounds === 0) this.reload(p.id, now);
  }

  private storyPlayer(id: number, chapter: number): Player | undefined {
    const p = this.players.get(id);
    if (!p || p.dead || p.lootWrites || !p.faction || !STORY_CHAPTERS[chapter] || p.quests.storyChapter !== chapter) {
      this.storyError(p, chapter, 'unavailable'); return;
    }
    if (p.moving || p.path || p.pendingTarget) { this.storyError(p, chapter, 'moving'); return; }
    return p;
  }

  private storyError(p: Player | undefined, chapter: number, reason: StoryErrorReason): false {
    p?.conn.send({ t: 'storyError', chapter, reason });
    return false;
  }

  acceptStory(id: number, chapter: number): boolean {
    const p = this.storyPlayer(id, chapter);
    if (!p) return false;
    if (!storyClue(chapter) || p.quests.storyAccepted) return this.storyError(p, chapter, 'unavailable');
    if (!this.nearQuestPoint(p, mentorPosition(this.map.size, p.faction!))) return this.storyError(p, chapter, 'outOfRange');
    this.interactions.cancel(p); this.cancelReload(p);
    if (chapter === 0 && !p.quests.mageInitiationClaimed) {
      const equipment = STARTING_ITEMS[p.classId];
      if (bagRoom(p.bag, equipment[0]!) < equipment.length) return this.storyError(p, chapter, 'bagFull');
      for (const item of equipment) putInBag(p.bag, item, 1);
      p.quests.mageInitiationClaimed = true; p.quests.storyAccepted = true;
      p.questUpdatePending = true; this.commitInventory(p);
      return true;
    }
    p.quests.storyAccepted = true;
    this.checkpoint(p); this.sendQuests(p);
    return true;
  }

  inspectStory(id: number, chapter: number, siteId: string): boolean {
    const p = this.storyPlayer(id, chapter);
    if (!p) return false;
    const site = this.storySites.find(s => s.id === siteId), clue = storyClue(chapter);
    if (!site || !clue || site.faction !== p.faction || site.clue !== clue.id || !p.quests.storyAccepted || p.quests.storyClues.includes(clue.id))
      return this.storyError(p, chapter, 'notReady');
    if (!this.nearQuestPoint(p, site)) return this.storyError(p, chapter, 'outOfRange');
    this.interactions.cancel(p); this.cancelReload(p);
    p.quests.storyClues.push(clue.id);
    this.checkpoint(p); this.sendQuests(p);
    return true;
  }

  claimStory(id: number, expectedChapter: number): boolean {
    const p = this.storyPlayer(id, expectedChapter);
    if (!p) return false;
    if (!storyReady(p.quests)) return this.storyError(p, expectedChapter, 'notReady');
    if (!this.nearQuestPoint(p, mentorPosition(this.map.size, p.faction!))) return this.storyError(p, expectedChapter, 'outOfRange');
    const xp = storyXp(p.quests);
    this.interactions.cancel(p); this.cancelReload(p);
    delete p.quests.legacyStory;
    p.quests.storyChapter++;
    p.quests.storyCount = 0;
    p.quests.storyAccepted = false;
    p.quests.storyClues = [];
    this.awardXp(p, xp, 'story');
    this.sendQuests(p);
    this.checkpoint(p);
    return true;
  }

  contract(id: number, action: 'accept' | 'abandon' | 'turnIn', offerId: number): boolean {
    const p = this.players.get(id);
    if (!p || p.dead || p.lootWrites || !p.faction || !this.nearQuestPoint(p, contractBoardPosition(this.map.size, p.faction))) return false;
    const offers = questSnapshot(p.quests, p.characterId, p.level).offers;
    const offer = offers.find((entry) => entry.id === offerId);
    const active = p.quests.active.find((entry) => entry.offerId === offerId);
    if (action === 'accept') {
      if (!offer || active || p.quests.active.length >= MAX_ACTIVE_CONTRACTS) return false;
      if (p.quests.active.some(entry => contractObjective(offers[entry.slot]) === contractObjective(offer))) return false;
      p.quests.active.push({ offerId, slot: offer.slot, count: 0, ...(offer.kind === 'patrol' ? { visited: [] } : {}) });
      this.refreshSupplyProgress(p);
      this.sendQuests(p);
      this.checkpoint(p);
      return true;
    }
    if (!offer || !active) return false;
    if (action === 'abandon') {
      p.quests.active = p.quests.active.filter((entry) => entry !== active);
      if (active.legacyReward) {
        p.quests.contractRevisions[offer.slot] = Math.min(MAX_CONTRACT_REVISION, p.quests.contractRevisions[offer.slot] + 1);
        p.quests.contractLevels[offer.slot] = p.level;
        p.quests.contractVariants[offer.slot] = 0;
      }
      refreshContractBoard(p.quests, p.characterId);
      this.sendQuests(p);
      this.checkpoint(p);
      return true;
    }
    this.refreshSupplyProgress(p);
    if (!this.contractComplete(active, offer)) return false;
    // 先在副本里完成整笔交付：补给物资可能正好腾出奖励徽记所需的背包格。
    const rewardBag = { gold: p.bag.gold, slots: cloneSlots(p.bag.slots) };
    if (offer.kind === 'supply' && offer.item && !takeFromBag(rewardBag, offer.item, offer.required)) return false;
    const ember = offer.kind === 'hunt' && offer.minLevel && p.level >= 25 ? 1 : 0;
    if (bagRoom(rewardBag, 'battle_sigil') < offer.sigils) return false;
    rewardBag.gold += offer.gold;
    putInBag(rewardBag, 'battle_sigil', offer.sigils);
    if (ember && putInBag(rewardBag, 'dragon_ember', ember) !== ember) return false;
    p.bag = rewardBag;
    p.quests.active = p.quests.active.filter((entry) => entry !== active);
    const levelBeforeReward = p.level;
    this.growth.gold(p, 'contract', offer.gold);
    this.growth.produced(p, 'contract', 'battle_sigil', offer.sigils);
    this.growth.produced(p, 'contract', 'dragon_ember', ember);
    this.awardXp(p, offer.xp, 'contract');
    // 升级时 awardXp 已把所有空栏刷新到新等级；没有升级时只刷新本次完成的栏位。
    // 两边不能都递增，否则“完成委托同时升级”会无故跳过一个确定性委托版本。
    if (p.level === levelBeforeReward) {
      p.quests.contractRevisions[offer.slot] = Math.min(
        MAX_CONTRACT_REVISION,
        p.quests.contractRevisions[offer.slot] + 1,
      );
      p.quests.contractLevels[offer.slot] = p.level;
      refreshContractBoard(p.quests, p.characterId, [offer.slot]);
    }
    this.creditWeekly(p, 'contract');
    this.sendQuests(p);
    this.commitInventory(p);
    return true;
  }

  private chestOpened(p: Player): void {
    if (this.creditWeekly(p, 'chest')) {
      this.sendQuests(p);
      this.checkpoint(p);
    }
  }

  private weeklyError(p: Player | undefined, offerId: number | undefined, reason: WeeklyErrorReason): false {
    p?.conn.send({ t: 'weeklyError', reason, ...(offerId === undefined ? {} : { offerId }) });
    return false;
  }

  private nearBountyOfficer(p: Player): boolean {
    const at = bountyOfficerPosition(this.map.size, p.faction!);
    return Math.hypot(at.x - p.x, at.z - p.z) <= WEEKLY_INTERACTION_RANGE &&
      this.pathfinder.lineOfSight(p.x, p.z, at.x, at.z);
  }

  /** 接取、放弃、刷新和交付都在本村悬赏官旁站定进行。 */
  private weeklyPlayer(p: Player | undefined, offerId?: number): p is Player {
    if (!p || p.dead || p.lootWrites || !p.faction) return this.weeklyError(p, offerId, 'unavailable');
    if (!this.nearBountyOfficer(p)) return this.weeklyError(p, offerId, 'outOfRange');
    if (p.moving || p.path || p.pendingTarget || p.motion || p.mageCast) return this.weeklyError(p, offerId, 'moving');
    return true;
  }

  weekly(id: number, action: 'accept' | 'abandon' | 'turnIn', offerId: number): boolean {
    const p = this.players.get(id);
    if (!this.weeklyPlayer(p, offerId)) return false;
    const weekly = p.quests.weekly;
    // 交付资格和全清军功必须使用同一时刻，避免周一零点跨到下一份悬赏。
    const at = this.wallClock();
    refreshWeeklyState(weekly, p.level, at);
    refreshWeeklyBoard(weekly, p.characterId, p.level);
    this.interactions.cancel(p); this.cancelReload(p);
    if (action === 'accept') return this.acceptWeekly(p, offerId);
    if (action === 'abandon') return this.abandonWeekly(p, offerId);
    return this.turnInWeekly(p, offerId, at);
  }

  private acceptWeekly(p: Player, offerId: number): boolean {
    const weekly = p.quests.weekly;
    const offer = weeklyOffers(weekly, p.characterId).find((entry) => entry?.id === offerId);
    if (!offer) return this.weeklyError(p, offerId, 'unavailable');
    if (!weeklySlotFree(weekly, offer.slot)) return this.weeklyError(p, offerId, 'limit');
    if (p.level < WEEKLY_UNLOCK_LEVEL) return this.weeklyError(p, offerId, 'level');
    if (p.quests.storyChapter < WEEKLY_UNLOCK_STORY) return this.weeklyError(p, offerId, 'story');
    if (offer.minLevel !== undefined && p.level < offer.minLevel) return this.weeklyError(p, offerId, 'level');
    if (offer.kind === 'dragon' && p.quests.storyChapter < WEEKLY_DRAGON_STORY) return this.weeklyError(p, offerId, 'story');
    weekly.accepted.push({
      offerId, slot: offer.slot, offer: { ...offer, ...(offer.sites ? { sites: [...offer.sites] } : {}) },
      count: 0, ...(offer.kind === 'patrol' ? { visited: [] } : {}),
    });
    this.refreshWeeklyProgress(p);
    this.sendQuests(p);
    this.checkpoint(p);
    return true;
  }

  private abandonWeekly(p: Player, offerId: number): boolean {
    const weekly = p.quests.weekly;
    const index = weekly.accepted.findIndex((entry) => entry.offerId === offerId);
    if (index < 0) return this.weeklyError(p, offerId, 'unavailable');
    const [entry] = weekly.accepted.splice(index, 1);
    // 放弃不返还名额：本周该槽位作废，全清奖励也随之失效。
    weekly.abandoned.push(entry!.slot);
    this.sendQuests(p);
    this.checkpoint(p);
    return true;
  }

  private turnInWeekly(p: Player, offerId: number, at: number): boolean {
    const weekly = p.quests.weekly;
    const acceptedIndex = weekly.accepted.findIndex((entry) => entry.offerId === offerId);
    const carriedIndex = weekly.carried.findIndex((entry) => entry.offerId === offerId);
    const entry = acceptedIndex >= 0 ? weekly.accepted[acceptedIndex]! : carriedIndex >= 0 ? weekly.carried[carriedIndex]! : null;
    if (!entry) return this.weeklyError(p, offerId, 'unavailable');
    this.refreshWeeklyProgress(p);
    const offer = entry.offer;
    if (entry.count < offer.required) return this.weeklyError(p, offerId, 'notReady');
    const carried = acceptedIndex < 0;
    // 上周遗留的条目按 Ⅰ 档发奖，不给余烬，也不计入本周全清。
    const reward = carried
      ? weeklyReward(offer.kind, 1, p.level)
      : { xp: offer.xp, gold: offer.gold, sigils: offer.sigils, merit: offer.merit, ember: offer.ember };
    const clear = !carried && !weekly.clearClaimed && weekly.delivered.length + 1 >= WEEKLY_SLOTS;
    // 先在副本里完成整笔交付：征集物资可能正好腾出奖励所需的背包格。
    const rewardBag = { gold: p.bag.gold, slots: cloneSlots(p.bag.slots) };
    if (offer.kind === 'supply' && offer.item && !takeFromBag(rewardBag, offer.item, offer.required)) {
      return this.weeklyError(p, offerId, 'notReady');
    }
    const ember = reward.ember + (clear ? WEEKLY_CLEAR_EMBER : 0);
    if (bagRoom(rewardBag, 'battle_sigil') < reward.sigils) return this.weeklyError(p, offerId, 'bagFull');
    rewardBag.gold += reward.gold;
    putInBag(rewardBag, 'battle_sigil', reward.sigils);
    if (ember > 0 && putInBag(rewardBag, 'dragon_ember', ember) !== ember) return this.weeklyError(p, offerId, 'bagFull');
    p.bag = rewardBag;
    if (carried) weekly.carried.splice(carriedIndex, 1);
    else {
      weekly.accepted.splice(acceptedIndex, 1);
      weekly.delivered.push(offerId);
      if (clear) weekly.clearClaimed = true;
    }
    const merit = reward.merit + (clear ? WEEKLY_CLEAR_MERIT : 0);
    if (merit > 0) p.assets = { ...p.assets, merit: p.assets.merit + merit, earned: p.assets.earned + merit };
    this.growth.gold(p, 'weekly', reward.gold);
    this.growth.produced(p, 'weekly', 'battle_sigil', reward.sigils);
    this.growth.produced(p, 'weekly', 'dragon_ember', ember);
    this.addXp(p, reward.xp, 'weekly');
    p.questUpdatePending = true;
    // 功勋、经验、任务和背包随同一笔事务确认；确认前不能显示可花费的奖励。
    const military = clear ? this.military.ledger.reserve(p, 'weekly', at) : [];
    this.transferLoot(p, { kind: 'village', assets: p.assets, ...(military.length && { military }) }, this.clock, () => {
      if (merit > 0) this.publishMerit(p);
      this.publishLevel(p);
      this.sendProgression(p);
    });
    return true;
  }

  /** 手动刷新：只换未接且未放弃的槽位；免费次数用完后按次收金币。 */
  weeklyRefresh(id: number): boolean {
    const p = this.players.get(id);
    if (!this.weeklyPlayer(p)) return false;
    const weekly = p.quests.weekly;
    refreshWeeklyState(weekly, p.level);
    const paid = weekly.refreshes - WEEKLY_FREE_REFRESHES;
    if (paid >= WEEKLY_REFRESH_COSTS.length) return this.weeklyError(p, undefined, 'refreshLimit');
    const cost = paid < 0 ? 0 : WEEKLY_REFRESH_COSTS[paid]!;
    const free: number[] = [];
    for (let slot = 0; slot < WEEKLY_SLOTS; slot++) if (weeklySlotFree(weekly, slot)) free.push(slot);
    if (!free.length) return this.weeklyError(p, undefined, 'unavailable');
    if (p.bag.gold < cost) return this.weeklyError(p, undefined, 'gold');
    this.interactions.cancel(p); this.cancelReload(p);
    for (const slot of free) weekly.revisions[slot] = Math.min(MAX_WEEKLY_REVISION, weekly.revisions[slot]! + 1);
    weekly.refreshes++;
    p.bag.gold -= cost;
    this.growth.gold(p, 'refresh', -cost);
    refreshWeeklyBoard(weekly, p.characterId, p.level);
    p.questUpdatePending = true;
    this.commitInventory(p);
    return true;
  }

  /** 推进本周已接任务；巡查按地点去重，其余按次累计。 */
  private creditWeekly(p: Player, kind: WeeklyKind, options: { target?: RegularMonsterKind; site?: PatrolSiteId } = {}): boolean {
    let changed = false;
    for (const entry of [...p.quests.weekly.accepted, ...p.quests.weekly.carried]) {
      const offer = entry.offer;
      if (offer.kind !== kind) continue;
      if (kind === 'hunt' && offer.target !== options.target) continue;
      if (kind === 'patrol') {
        const site = options.site;
        if (!site || !offer.sites?.includes(site)) continue;
        entry.visited ??= [];
        if (entry.visited.includes(site)) continue;
        entry.visited.push(site);
        entry.count = Math.min(offer.required, entry.visited.length);
        changed = true;
        continue;
      }
      const before = entry.count;
      entry.count = Math.min(offer.required, before + 1);
      if (entry.count !== before) changed = true;
    }
    return changed;
  }

  /** 征集进度由服务器背包推导，和补给委托一致。 */
  private refreshWeeklyProgress(p: Player): boolean {
    let changed = false;
    const totals = bagTotals(p.bag);
    for (const entry of [...p.quests.weekly.accepted, ...p.quests.weekly.carried]) {
      const offer = entry.offer;
      if (offer.kind !== 'supply' || !offer.item) continue;
      const count = Math.min(offer.required, totals[offer.item] ?? 0);
      if (entry.count !== count) { entry.count = count; changed = true; }
    }
    return changed;
  }

  private skillBusy(p: Player, skill: SkillId, busyReason: SkillBusyReason): false {
    p.conn.send({ t: 'skillError', skill, reason: 'busy', busyReason });
    return false;
  }

  useSkill(id: number, skill: SkillId, now: number, direction?: Point): boolean {
    const p = this.players.get(id);
    const definition = SKILLS[skill];
    const reject = (reason: SkillErrorReason) => { p?.conn.send({ t: 'skillError', skill, reason }); return false; };
    if (!p || p.dead || p.disconnectedUntil !== null) return reject('dead');
    if (!skillForClass(p.classId, skill)) return reject('class');
    if (!definition || p.level < definition.level) return reject('locked');
    if (p.lootWrites) return this.skillBusy(p, skill, now - (p.lootPendingSince ?? now) >= 5000 ? 'delayed' : 'saving');
    if (p.motion) return this.skillBusy(p, skill, 'motion');
    if (skill === 'dodge' || skill === 'jump') this.cancelCast(p.id, now);
    if (p.mageCast) return this.skillBusy(p, skill, 'casting');
    if ((p.skillCooldowns[skill] ?? 0) > now) return reject('cooldown');
    if (skill !== 'dodge' && skill !== 'jump' && (p.classId === 'knight' || p.classId === 'archer' || skill === 'whirlwind'))
      return this.castTechnique(p, skill, now, direction);
    if (isMageSpell(skill)) return this.useMageSpell(p, skill, now);
    if ((skill === 'armorBreak' || skill === 'repel') && isPistol(p.publishedEquipment)) return reject('weapon');
    let target: Character | undefined;
    let destination: Point | undefined;
    if (skill === 'dodge' || skill === 'jump') {
      if (!direction || !Number.isFinite(direction.x + direction.z) || Math.abs(direction.x) > 1 ||
        Math.abs(direction.z) > 1 || Math.hypot(direction.x, direction.z) < .5) return reject('blocked');
      const next = skill === 'jump' ? runningJumpWaypoint(p) : undefined;
      if (next) {
        destination = this.skillDestination(p, { x: next.x - p.x, z: next.z - p.z }, RUNNING_JUMP_DISTANCE * (p.relicId ? RELIC.speed : 1), false);
      } else {
        destination = this.skillDestination(p, direction, (skill === 'jump' ? JUMP_DISTANCE : DODGE_DISTANCE) * (p.relicId ? RELIC.speed : 1), false);
      }
      if (Math.hypot(destination.x - p.x, destination.z - p.z) < .3) return reject('blocked');
    }
    if (skill === 'repel') {
      target = this.attackTarget(p, p.targetId, now);
      if (target && this.evadingMonster(target)) {
        this.rejectTarget(p, target.id, 'evading');
        return false;
      }
      if (!target || (target.kind === 'monster' && this.inSafeZone(p.x, p.z)) || target.motion ||
        p.path || p.pendingTarget || p.pathJobSeq !== null ||
        Math.hypot(target.x - p.x, target.z - p.z) > REPEL_RANGE + (target.kind === 'monster' ? target.combatRadius : 0) ||
        !this.pathfinder.lineOfSight(p.x, p.z, target.x, target.z)) return reject('target');
    }
    if (definition.cost && !takeFromBag(p.bag, 'battle_sigil', definition.cost)) return reject('missingItem');
    this.interactions.cancel(p);
    this.relics.cancel(p);
    this.cancelReload(p);
    p.skillCooldowns[skill] = now + definition.cooldownMs;
    if (skill === 'chargedStrike') p.chargedStrikeUntil = now + definition.durationMs;
    else if (skill === 'guard') p.guardUntil = now + definition.durationMs;
    else if (skill === 'battleFury') p.battleFuryUntil = now + definition.durationMs;
    else if (skill === 'armorBreak') p.armorBreakUntil = now + definition.durationMs;
    else if (skill === 'jump') {
      this.startCombatMotion(p, destination!, 'jump', now);
    } else if (skill === 'dodge') {
      p.dodgeUntil = now + DODGE_IMMUNITY_MS;
      this.startCombatMotion(p, destination!, 'dodge', now);
    } else if (target) {
      p.repelUntil = now + SKILLS.repel.durationMs;
      this.dealDamage(p, target, Math.max(1, Math.round(levelDamage(p.stats.damage, p.level) * REPEL_DAMAGE_MULTIPLIER)), now, undefined, { repel: true });
      if (this.attackTarget(p, target.id, now) && !target.dead && !(target.kind === 'monster' && target.monsterKind === 'ancientDragon') && !((target.kind === 'player' ? target.dodgeUntil ?? 0 : 0) > now)) {
        const point = this.skillDestination(target, { x: target.x - p.x, z: target.z - p.z }, REPEL_DISTANCE, true);
        this.startCombatMotion(target, point, 'repel', now);
      }
      p.nextAttackAt = Math.max(p.nextAttackAt, now + p.stats.interval);
    }
    this.sendSkillState(p, now);
    this.broadcastEffects(p, now);
    if (this.creditWeekly(p, 'skill')) {
      this.sendQuests(p);
      this.checkpoint(p);
    }
    if (definition.cost) this.commitInventory(p);
    return true;
  }

  /** 只从周围 AOI 取候选。技能开始和每一段伤害分别核实目标与遮挡。 */
  private nearbyTargets(p: Player, center: Point, radius: number, now: number): Character[] {
    const targets: Character[] = [];
    for (const cell of this.aoi.neighbors(this.aoi.cellAt(center.x, center.z))) {
      for (const id of this.aoi.idsIn(cell)) {
        const t = this.mageTarget(p, id, now);
        if (!t || Math.hypot(t.x - center.x, t.z - center.z) > radius + (t.kind === 'monster' ? t.combatRadius : 0)) continue;
        if (this.pathfinder.lineOfSight(center.x, center.z, t.x, t.z) && this.pathfinder.lineOfSight(p.x, p.z, t.x, t.z)) targets.push(t);
      }
    }
    return targets.sort((a,b) => Math.hypot(a.x - center.x, a.z - center.z) - Math.hypot(b.x - center.x, b.z - center.z) || a.id - b.id);
  }

  private allies(p: Player): Player[] {
    if (this.duels.opponentId(p.id)) return [];
    return this.parties.members(p.characterId).filter(t => t !== p && !t.dead && t.disconnectedUntil === null &&
      !this.duels.opponentId(t.id) && Math.hypot(t.x - p.x, t.z - p.z) <= 8 &&
      this.pathfinder.lineOfSight(p.x, p.z, t.x, t.z));
  }

  private castTechnique(p: Player, skill: SkillId, now: number, direction?: Point): boolean {
    const reject = (reason: SkillErrorReason) => { p.conn.send({ t: 'skillError', skill, reason }); return false; };
    const def = SKILLS[skill], state = p.profession;
    const issue = checkGear(p, skill);
    if (issue) return reject(issue);
    if ((state.globalUntil ?? 0) > now) return reject('cooldown');
    if (state.sequence && skill !== 'backstep') return this.skillBusy(p, skill, 'motion');
    const hand = p.publishedEquipment.mainHand;
    const pistol = isPistol(p.publishedEquipment);
    const shoot = pistol && isRangerShot(skill);
    if (shoot) {
      if (now < p.firearmBlockedUntil) return this.skillBusy(p, skill, 'item');
      if (!this.canHandleFirearm(p, now)) return this.skillBusy(p, skill, 'interaction');
      const problem = firearmProblem(p.firearm);
      if (problem) return reject(problem);
    }
    let center: Point = { x: p.x, z: p.z }, target: Character | undefined;
    let enemies: Character[] = [];
    if (skill === 'backstep') {
      if (!direction || !Number.isFinite(direction.x + direction.z) || Math.hypot(direction.x, direction.z) < .5) return reject('blocked');
      center = this.skillDestination(p, { x: -direction.x, z: -direction.z }, 4 * (p.relicId ? RELIC.speed : 1), false);
      if (Math.hypot(center.x - p.x, center.z - p.z) < .3) return reject('blocked');
    } else if (skill === 'taunt') {
      enemies = this.nearbyTargets(p, p, TAUNT_RANGE, now).filter(t => t.kind === 'monster' &&
        t.monsterKind !== 'ancientDragon' && Math.hypot(t.x-p.x,t.z-p.z) <= TAUNT_RANGE).slice(0,5);
      if (!THREAT_ENABLED || !enemies.length) return reject('target');
    } else if (skill === 'whirlwind' || skill === 'holyShock') {
      if (!this.nearbyTargets(p, p, TECHNIQUES[skill].radius, now).length) return reject('target');
    } else if (skill === 'shieldBash' || p.classId === 'archer') {
      target = this.mageTarget(p, p.targetId, now);
      if (!target) return reject('target');
      if (Math.hypot(target.x - p.x, target.z - p.z) > attackDistance(p) + (target.kind === 'monster' ? target.combatRadius : 0)) return reject('range');
      if (!this.pathfinder.lineOfSight(p.x, p.z, target.x, target.z)) return reject('obstructed');
      center = { x: target.x, z: target.z };
    }
    if (def.cost && !takeFromBag(p.bag, 'battle_sigil', def.cost)) return reject('missingItem');
    this.interactions.cancel(p);
    this.relics.cancel(p);
    p.skillCooldowns[skill] = now + def.cooldownMs;
    // 所有校验结束后再扣费，多段、群攻只结算一次。过期与否按出手时刻判定。
    let sparkBonus = 0;
    if (shoot) {
      if (hand && (p.firearm.charge ?? 0) >= SPARK_MAX_STACKS && (p.firearm.chargeUntil ?? 0) > now) {
        sparkBonus = ITEMS[hand].sparkBonus ?? 0;
        p.firearm.charge = 0;
        p.firearm.chargeUntil = null;
      }
      this.spendRound(p, now);
    }
    if (def.focusCost) setFocus(p, p.focus - def.focusCost);
    state.globalUntil = now + 400;
    if (skill === 'backstep') {
      p.frostUntil = undefined;
      state.sequence = undefined;
      this.startCombatMotion(p, center, skill, now);
    } else if (skill === 'taunt') {
      for (const monster of enemies) {
        if (monster.kind !== 'monster') continue;
        applyTaunt(monster, p, now, validThreatIds(monster.threat, id => {
          const other = this.players.get(id);
          return !!other && !other.dead && other.disconnectedUntil === null && !this.inSafeZone(other.x, other.z)
            && Math.hypot(other.x - monster.x, other.z - monster.z) <= MONSTER_LOSE_RADIUS;
        }));
        monster.rewards?.taunt(p.characterId);
        monster.nextThinkAt = 0;
      }
      p.lastCombatAt = now;
    } else if (skill === 'mark') {
      state.marked = { target: target!.id, until: now + def.durationMs + (this.setActive(p,'falcon',4) ? 2000 : 0) };
    } else if (skill === 'holyGuard') {
      state.guard = now + def.durationMs;
    } else if (skill === 'pledge' || skill === 'bastion') {
      const mates = this.allies(p).sort((a,b) => a.hp / a.maxHp - b.hp / b.maxHp || a.id - b.id);
      for (const recipient of skill === 'pledge' ? [mates[0] ?? p] : [p, ...mates]) {
        const shields = recipient.profession.shields ??= {};
        const amount = Math.round(recipient.maxHp * (skill === 'pledge' ? .2 : .25) * (this.setActive(p,'dawn',5) ? 1.2 : 1));
        const old = shields[skill];
        if (!old || old.until <= now || old.amount <= amount) shields[skill] = { from: p.id, until: now + def.durationMs, amount };
        this.broadcastEffects(recipient, now);
        if (skill === 'pledge') target = recipient;
      }
    } else if (Object.hasOwn(TECHNIQUES, skill)) {
      const id = skill as Technique;
      state.sequence = { skill: id, center, target: target?.id ?? 0, next: now + (id === 'arrowRain' ? 750 : 0),
        remaining: TECHNIQUES[id].count, sparkBonus, budget: Math.floor(p.maxHp * .04), weapon: p.publishedEquipment.mainHand };
      if (skill === 'whirlwind') state.spin = now + def.durationMs;
      p.nextAttackAt = Math.max(p.nextAttackAt, now + Math.max(p.stats.interval, skill === 'arrowRain' ? 0 : def.durationMs));
    }
    this.broadcastNear(p.id, { t: 'technique', id: p.id, skill, target: target?.id, center, at: now,
      ...(pistol ? { weapon: 'pistol' as const } : isBow(p.publishedEquipment) ? { weapon: 'bow' as const } : {}),
      ...(sparkBonus ? { overcharge: true as const } : {}) });
    this.sendSkillState(p, now);
    this.broadcastEffects(p, now);
    if (this.creditWeekly(p, 'skill')) { this.sendQuests(p); this.checkpoint(p); }
    if (def.cost) this.commitInventory(p);
    this.tickTechnique(p, now);
    return true;
  }

  /** 更换主手或连接时清掉余段，避免换回同款或重连后继续结算。保留已付消耗和冷却。 */
  private cancelTechnique(p: Player, now: number): void {
    const state = p.profession;
    state.sequence = undefined;
    const spinning = (state.spin ?? 0) > now;
    state.spin = undefined;
    if (spinning) this.broadcastEffects(p, now);
  }

  private tickTechnique(p: Player, now: number): void {
    const state = p.profession, seq = state.sequence;
    if (!seq || now < seq.next) return;
    const { skill } = seq;
    if (p.dead || p.disconnectedUntil !== null || p.publishedEquipment.mainHand !== seq.weapon ||
      (p.motion && skill !== 'arrowRain')) {
      this.cancelTechnique(p, now);
      return;
    }
    const def = TECHNIQUES[skill];
    const center = skill === 'arrowRain' ? seq.center : p;
    const range = def.radius || attackDistance(p);
    const ranged = p.classId === 'archer';
    let targets = this.nearbyTargets(p, center, range, now);
    if (seq.target && skill !== 'arrowRain') {
      const primary = targets.find(t => t.id === seq.target);
      if (!primary) { state.sequence = undefined; return; }
      targets = [primary, ...targets.filter(t => t !== primary)];
    }
    const limit = def.targets;
    const pistol = (skill === 'flurry' || skill === 'multiShot') && isPistol(p.publishedEquipment);
    p.spellLifestealBudget = seq.budget;
    try {
      for (const t of targets.slice(0, limit)) {
        if (p.dead || !this.mageTarget(p, t.id, now)) continue;
        const crit = this.critRandom() < p.stats.critRate;
        const damage = techniqueDamage(p, t, skill, now, this.effectsFor(p), seq.sparkBonus);
        const landed = this.dealDamage(p, t, Math.round(damage * (crit ? p.stats.critDamage : 1)), now, undefined,
          { technique: skill, ...(crit ? { crit: true } : {}),
            ...(pistol ? { pistolShot: seq.remaining === def.count && t.id === seq.target ? 'primary' : 'extra' } : {}),
            ...(skill === 'flurry' && !pistol ? { flurryIndex: def.count - seq.remaining } : {}),
            ...(seq.sparkBonus ? { overcharge: true } : {}) }, skill === 'arrowRain' ? 'ground' : ranged ? 'ranged' : 'melee');
        if (landed !== false && !t.dead && skill === 'shieldBash' && t.kind === 'monster' && !t.elite && t !== this.boss && !t.relicGuard) {
          t.stunnedUntil = now + 1000;
          t.moving = false;
          this.broadcastEffects(t, now);
        }
      }
    } finally { seq.budget = p.spellLifestealBudget; p.spellLifestealBudget = undefined; }
    seq.next += def.interval;
    if (--seq.remaining <= 0) state.sequence = undefined;
  }

  private tickProfession(p: Player, now: number): void {
    if (p.dead || p.disconnectedUntil !== null) return;
    const s = p.profession;
    if (s.sequence) this.tickTechnique(p, now);
    if (s.flow && !p.lootWrites && now >= s.flow.next) {
      this.gainMana(p, maxMana(p.classId, p.level, p.activePoints) * .05);
      s.flow.next += 1000;
      if (--s.flow.remaining <= 0) s.flow = undefined;
      this.sendMana(p);
    }
    if (p.classId === 'archer' && now >= p.nextManaRegenAt) {
      p.nextManaRegenAt = now + 1000;
      setFocus(p, p.focus + 4);
    }
  }

  private protect(p: Player, damage: number, pvp: boolean, now: number): number {
    const s = p.profession;
    if (!s.shields) return damage;
    for (const kind of ['pledge','bastion'] as const) {
      const shield = s.shields[kind];
      if (!shield || shield.until <= now) continue;
      if (shield.from !== p.id && this.duels.opponentId(p.id)) continue;
      const absorbed = Math.min(damage, Math.floor(shield.amount / (pvp ? 2 : 1)));
      damage -= absorbed;
      shield.amount -= absorbed * (pvp ? 2 : 1);
      if (shield.amount <= 0) delete s.shields[kind];
      if (absorbed) this.broadcastEffects(p, now);
    }
    return damage;
  }

  private sendMana(p: Player): void {
    if (p.classId === 'archer' && !p.lootWrites) p.conn.send({ t: 'focusState', focus: p.focus });
    if (p.classId === 'mage' && !p.lootWrites) p.conn.send({ t: 'manaState', mana: p.mana, maxMana: maxMana(p.classId, p.publishedLevel, p.activePoints) });
  }

  cancelCast(id: number, now = this.clock, castId?: number): void {
    const p = this.players.get(id), cast = p?.mageCast;
    if (!p || !cast || (castId !== undefined && castId !== cast.id)) return;
    p.mageCast = undefined;
    p.spellReadyAt = Math.max(p.spellReadyAt, now + MAGE.cancelRecoveryMs);
    this.stats.spellsCancelled++;
    this.broadcastNear(id, { t: 'castState', id, castId: cast.id, cast: null });
    this.sendSkillState(p, now);
  }

  private mageTarget(p: Player, id: number, now: number): Character | undefined {
    const target = this.attackTarget(p, id, now);
    if (!target || target === p || this.evadingMonster(target) ||
      (target.kind === 'monster' && (this.inSafeZone(p.x, p.z) || this.inSafeZone(target.x, target.z)))) return;
    return target;
  }

  private useMageSpell(p: Player, skill: MageSpell, now: number): boolean {
    const reject = (reason: SkillErrorReason) => { p.conn.send({ t: 'skillError', skill, reason }); return false; };
    const def = SKILLS[skill];
    if (now < p.spellReadyAt) return reject('cooldown');
    if (now < p.firearmBlockedUntil) return this.skillBusy(p, skill, 'item');
    if (this.interactions.busy(p.id)) return this.skillBusy(p, skill, 'interaction');
    let target: Character | undefined;
    const staffBonusRange = staffSpec(p.publishedEquipment)?.spellRange ?? 0;
    if (skill === 'manaFlow') {
      if (p.mana >= maxMana(p.classId, p.level, p.activePoints)) return reject('manaFull');
      this.interactions.endVillageRest(p);
      p.profession.flow = { next: now + 1000, remaining: 5 };
      p.spellReadyAt = now + MAGE.globalCooldownMs;
      p.skillCooldowns[skill] = now + def.cooldownMs;
      this.broadcastNear(p.id, { t:'technique', id:p.id, skill, center:{x:p.x,z:p.z}, at:now });
      this.sendSkillState(p, now);
      this.broadcastEffects(p, now);
      if (this.creditWeekly(p, 'skill')) { this.sendQuests(p); this.checkpoint(p); }
      return true;
    }
    if (skill !== 'arcaneShield') {
      if (!isStaff(p.publishedEquipment)) return reject('weapon');
      target = this.mageTarget(p, p.targetId, now);
      if (!target || Math.hypot(target.x - p.x, target.z - p.z) > MAGE.range + staffBonusRange + (target.kind === 'monster' ? target.combatRadius : 0) ||
        !this.pathfinder.lineOfSight(p.x, p.z, target.x, target.z)) return reject('target');
    }
    if (def.castMs && (p.moving || p.path || p.pendingTarget || p.pathJobSeq !== null || p.queued)) return reject('moving');
    const duel = target?.kind === 'player' ? Boolean(this.duels.pair(p.id, target.id, now)) : false;
    const cost = this.mageManaCost(p, skill, now, target?.kind === 'player', duel);
    if (p.mana < cost) return reject('mana');
    this.interactions.cancel(p); this.relics.cancel(p); this.cancelReload(p);
    this.stats.spellsStarted++;
    if (skill === 'arcaneBurst' || skill === 'starfall') {
      p.mageCast = { id: this.nextMageCastId++, skill, start: now, until: now + def.castMs!, center: { x: target!.x, z: target!.z }, cost };
      p.spellReadyAt = now + MAGE.globalCooldownMs;
      this.broadcastNear(p.id, { t: 'castState', id: p.id, castId: p.mageCast.id, cast: p.mageCast });
      this.sendSkillState(p, now);
    } else this.releaseMageSpell(p, skill, now, target ? { x: target.x, z: target.z } : p, target ? [target] : [], cost);
    return true;
  }

  private releaseMageSpell(p: Player, skill: MageSpell, now: number, center: Point, targets: Character[],
    manaCost = SKILLS[skill].manaCost!): void {
    p.mana -= manaCost;
    p.skillCooldowns[skill] = now + SKILLS[skill].cooldownMs;
    p.spellReadyAt = now + MAGE.globalCooldownMs;
    p.nextAttackAt = Math.max(p.nextAttackAt, now + p.stats.interval);
    p.firearmBlockedUntil = Math.max(p.firearmBlockedUntil, p.spellReadyAt);
    this.stats.spellsCompleted++;
    this.broadcastNear(p.id, { t: 'spellRelease', id: p.id, skill, from: { x: p.x, z: p.z }, to: { x: center.x, z: center.z },
      ...(isStaff(p.publishedEquipment) ? { staff: true as const } : {}) });
    if (skill === 'arcaneShield') {
      const shieldBonus = this.setActive(p, 'moonveil', 4) ? SET_MOON_SHIELD_BONUS : 0;
      const durationBonus = this.setActive(p, 'moonveil', 4) ? SET_MOON_SHIELD_DURATION_MS : 0;
      p.shieldAmount = Math.round(p.maxHp * (MAGE.shieldFraction + shieldBonus));
      p.shieldUntil = now + SKILLS.arcaneShield.durationMs + durationBonus;
      this.broadcastEffects(p, now);
    } else {
      p.lastCombatAt = now;
      p.spellLifestealBudget = Math.floor(p.maxHp * .04);
      const landedHits: { target: Character; amount: number; pvp: boolean }[] = [];
      let critRefund = false;
      try {
        for (const target of targets) {
          // 前一个目标可能结束了切磋，必须逐个重新检查敌对关系。
          if (!this.mageTarget(p, target.id, now)) continue;
          const duel = target.kind === 'player' ? this.duels.pair(p.id, target.id, now) : undefined;
          const pvp = target.kind === 'player';
          const multiplier = skill === 'fireBolt' ? MAGE.fireDamage : skill === 'frostBolt' ? MAGE.frostDamage : skill === 'starfall' ? 2.5 : MAGE.burstDamage;
          let amount = levelDamage(p.stats.damage, p.level) * multiplier * (pvp ? skill === 'starfall' ? .75 : MAGE.pvpDamage : 1);
          const frost = p.profession.frostHit;
          if (skill === 'fireBolt' && frost?.target === target.id && frost.until > now) amount *= 1.2;
          if (skill !== 'arcaneBurst' && p.moving) amount *= MOVING_STAFF_DAMAGE_MULTIPLIER;
          amount *= 1 + this.spellPower(p, skill, now, pvp, Boolean(duel));
          const critical = this.critRandom() < this.spellCritChance(p, now, pvp, Boolean(duel));
          if (critical) amount *= this.spellCritDamage(p);
          const rounded = Math.max(1, Math.round(amount));
          const dealt = this.dealDamage(p, target, rounded, now, undefined,
            { spell: skill, ...(critical ? { crit: true as const } : {}) }, SKILLS[skill].castMs ? 'ground' : 'ranged');
          if (dealt === false) continue;
          if (skill === 'frostBolt' && p.level >= 20) p.profession.frostHit = { target: target.id, until: now + 4000 };
          if (critical && p.level >= 25 && !critRefund) { this.gainMana(p, 5); critRefund = true; }
          this.stats.spellHits++;
          landedHits.push({ target, amount: dealt, pvp });
          if (!target.dead && skill === 'frostBolt' && !(target.kind === 'monster' && target.monsterKind === 'ancientDragon') &&
            (!duel || this.duels.pair(p.id, target.id, now))) {
            target.frostUntil = now + (pvp ? MAGE.frostPlayerMs : MAGE.frostMonsterMs);
            this.broadcastEffects(target, now);
          }
        }
      } finally { p.spellLifestealBudget = undefined; }
      // 全额吸收仍算命中，但该目标没有实际扣血，不能再消耗它的护盾或触发最低 1 点回响。
      if (skill === 'arcaneBurst' && this.setActive(p, 'riftweaver', 5) && landedHits.length >= SET_RIFT_ECHO_MIN_TARGETS) {
        for (const hit of landedHits) {
          if (hit.target.dead || hit.amount === 0) continue;
          const echo = Math.max(1, Math.round(hit.amount * (hit.pvp ? SET_RIFT_ECHO_PVP_DAMAGE_MULTIPLIER : SET_RIFT_ECHO_DAMAGE_MULTIPLIER)));
          const dealt = this.applySetDamage(p, hit.target, echo, now, 'riftEcho');
          if (dealt > 0) this.setFx(p, 5, 'riftEcho', dealt);
        }
      }
    }
    this.sendMana(p); this.sendSkillState(p, now);
  }

  private gainMana(p: Player, amount: number): void {
    p.mana = Math.min(maxMana(p.classId, p.level, p.activePoints), p.mana + amount);
  }

  private tickMage(p: Player, now: number): void {
    if (p.frostUntil && p.frostUntil <= now) { p.frostUntil = undefined; this.broadcastEffects(p, now); }
    if (p.shieldUntil && p.shieldUntil <= now) {
      p.shieldUntil = p.shieldAmount = 0; this.broadcastEffects(p, now);
    }
    if (p.dead || p.disconnectedUntil !== null || p.classId !== 'mage') return;
    if (!p.lootWrites && now >= p.nextManaRegenAt) {
      p.nextManaRegenAt = now + 1000;
      const old = p.mana;
      p.mana = Math.min(maxMana(p.classId, p.level, p.activePoints), p.mana +
        (now - p.lastCombatAt >= REGEN_DELAY_MS ? MAGE.idleRegen : MAGE.combatRegen) + p.stats.mage.manaRegen);
      if (p.mana !== old) this.sendMana(p);
    }
    const cast = p.mageCast;
    if (!cast || now < cast.until) return;
    if (p.lootWrites || p.motion || p.moving || p.path || !isStaff(p.publishedEquipment) ||
      !this.pathfinder.lineOfSight(p.x, p.z, cast.center.x, cast.center.z)) { this.cancelCast(p.id, now); return; }
    const radius = cast.skill === 'starfall' ? 5 : MAGE.burstRadius + (this.setActive(p, 'riftweaver', 4) ? SET_RIFT_RADIUS_BONUS : 0);
    const targets: Character[] = [];
    for (const cell of this.aoi.neighbors(this.aoi.cellAt(cast.center.x, cast.center.z))) for (const id of this.aoi.idsIn(cell)) {
      const target = this.mageTarget(p, id, now);
      if (target && Math.hypot(target.x - cast.center.x, target.z - cast.center.z) <= radius + (target.kind === 'monster' ? target.combatRadius : 0) &&
        this.pathfinder.lineOfSight(cast.center.x, cast.center.z, target.x, target.z) &&
        this.pathfinder.lineOfSight(p.x, p.z, target.x, target.z)) targets.push(target);
    }
    targets.sort((a, b) => Math.hypot(a.x - cast.center.x, a.z - cast.center.z) - Math.hypot(b.x - cast.center.x, b.z - cast.center.z) || a.id - b.id);
    const selected = targets.slice(0, cast.skill === 'starfall' ? 6 : MAGE.burstTargets + (this.setActive(p, 'riftweaver', 4) ? SET_RIFT_TARGET_BONUS : 0));
    const pvp = selected.some(target => target.kind === 'player');
    const duel = selected.some(target => target.kind === 'player' && this.duels.pair(p.id, target.id, now));
    const cost = cast.cost ?? this.mageManaCost(p, cast.skill, now, pvp, duel);
    if (p.mana < cost) { this.cancelCast(p.id, now); return; }
    p.mageCast = undefined;
    this.broadcastNear(p.id, { t: 'castState', id: p.id, castId: cast.id, cast: null });
    this.releaseMageSpell(p, cast.skill, now, cast.center, selected, cost);
  }

  private skillDestination(e: Character, direction: Point, distance: number, repel: boolean): Point {
    const finder = e.kind === 'monster' ? this.monsterPathfinder : this.pathfinder;
    const village = repel && e.kind === 'player' && e.faction ? villageAt(this.villages, e.x, e.z) : undefined;
    const invaded = village && e.kind === 'player' && village.faction !== e.faction ? village : undefined;
    return straightMotionDestination(e, direction, distance, (x, z, nx, nz) => finder.lineOfSight(x, z, nx, nz),
      repel ? point => {
        const nextVillage = villageAt(this.villages, point.x, point.z);
        // 已经入侵的玩家可在当前村内被推开或推出；不能从外面推进新的村区。
        return !!nextVillage && nextVillage !== invaded;
      } : undefined);
  }

  private startCombatMotion(e: Character, to: Point, skill: CombatMotion['skill'], now: number): void {
    if (e.kind === 'player') {
      // 位移只暂停追击与攻击，保留选敌意图，避免与在途的选敌请求相互覆盖。
      this.stopPlayer(e, 'motion'); this.cancelReload(e); this.interactions.cancel(e);
    } else { e.path = null; e.nextPathAt = now; }
    e.motion = { skill, from: { x: e.x, z: e.z }, to, start: now, until: now + SKILLS[skill].durationMs };
    if (e.kind === 'player') e.staffStillSince = now;
    e.moving = true;
    this.broadcastNear(e.id, { t: 'combatMotion', id: e.id, motion: e.motion });
  }

  private updateCombatMotion(e: Character, now: number): void {
    const motion = e.motion;
    if (!motion) return;
    Object.assign(e, sampleCombatMotion(motion, now));
    e.moving = now < motion.until;
    if (!e.moving) {
      e.motion = undefined;
      // 位移期间不换目标，结束后立刻按最新仇恨重选，不等下一次决策。
      if (e.kind === 'monster') e.nextThinkAt = 0;
    }
    this.afterMove(e);
    if (!e.moving && e.kind === 'player' && motion.skill === 'jump') {
      const target = e.jumpMoveTarget;
      e.jumpMoveTarget = undefined;
      if (target && this.moveTo(e.id, target.x, target.z, now, target.keyboardAt !== undefined)) {
        e.jumpLandedAt = motion.until;
        e.keyboardAt = target.keyboardAt;
      }
    }
  }

  private nearQuestPoint(p: Player, point: Point): boolean {
    return Math.hypot(point.x - p.x, point.z - p.z) <= QUEST_INTERACTION_RANGE &&
      this.pathfinder.lineOfSight(p.x, p.z, point.x, point.z);
  }

  private contractComplete(progress: ContractProgress, offer: ContractOffer): boolean {
    return progress.count >= offer.required;
  }

  private refreshSupplyProgress(p: Player): boolean {
    let changed = false;
    const offers = questSnapshot(p.quests, p.characterId, p.level).offers;
    const totals = bagTotals(p.bag);
    for (const progress of p.quests.active) {
      const offer = offers[progress.slot];
      if (offer?.kind !== 'supply' || !offer.item) continue;
      const count = Math.min(offer.required, totals[offer.item] ?? 0);
      if (progress.count !== count) { progress.count = count; changed = true; }
    }
    return changed;
  }

  /** 永久敏捷改变时装备可用的余量也会改变。只截断超限值，不因加点或换装回复生命、法力。 */
  private refreshAttributes(p: Player): void {
    p.equipmentPoints = equipmentAttributes(p.classId, p.attributes, p.publishedEquipment, p.publishedGem);
    p.activePoints = sumAttributes(p.attributes, p.equipmentPoints);
    const oldMax = p.maxHp;
    p.maxHp = playerMaxHp(p.level, p.classId, p.activePoints);
    p.hp = Math.min(p.hp, p.maxHp);
    p.mana = Math.min(p.mana, maxMana(p.classId, p.level, p.activePoints));
    if (oldMax !== p.maxHp) this.broadcastNear(p.id, { t: 'maxHpChanged', id: p.id,
      maxHp: playerMaxHp(p.publishedLevel, p.classId, p.activePoints) });
  }

  private sendAttributes(p: Player, requestId?: number): void {
    p.conn.send({ t: 'attributeState', classId: p.classId, level: p.publishedLevel, allocation: { ...p.attributes },
      ...(p.publishedGem && { weaponGem: p.publishedGem }),
      ...attributeStats(p.classId, p.publishedLevel, p.attributes, p.equipmentPoints),
      ...(requestId !== undefined && { requestId }) });
  }

  addAttributes(id: number, msg: AddAttributes, now = this.clock): void {
    const p = this.players.get(id);
    if (!p || p.disconnectedUntil !== null) return;
    const { conn } = p, { requestId, revision, increase } = msg;
    // 相同请求等待原回执，不能用重复包提前解除客户端的等待。
    if (requestId <= (this.attributeRequests.get(conn) ?? 0)) return;
    this.attributeRequests.set(conn, requestId);
    const reject = (text: string) => {
      if (p.conn === conn) conn.send({ t: 'attributeError', requestId, text });
    };
    // 松键会立即清除移动标记，最后一段键盘位移可能仍在等待结算。
    if (p.dead || p.moving || p.motion || p.path || p.pendingTarget || p.queued || p.pathJobSeq !== null ||
      this.keyboardSteps.has(p) || now - p.lastCombatAt < REGEN_DELAY_MS ||
      now - p.lastPvpAt < PVP_DISCONNECT_MS || this.duels.opponentId(id))
      return reject('请在存活、脱战并站定后加点。');
    if (p.mageCast || p.profession.sequence || this.interactions.busy(id) || this.relics.channeling(p) ||
      p.firearm.reloadUntil !== null) return reject('请先完成当前动作。');
    if (p.lootWrites || p.level !== p.publishedLevel || p.dragonClaims.size || this.military.ledger.busy(p.characterId))
      return reject('正在保存角色，请稍后再试。');
    const expected = msg.expectedEquipment ?? EMPTY_ALLOCATION;
    if (revision !== p.attributes.revision || msg.expectedGem !== p.publishedGem ||
        ATTRIBUTE_KEYS.some(key => expected[key] !== p.equipmentPoints[key])) {
      this.sendAttributes(p);
      return reject('属性已变化，请重新核对。');
    }
    const problem = attributeIncreaseProblem(p.classId, p.publishedLevel, p.attributes, increase);
    if (problem) return reject(problem);
    const next = { ...sumAttributes(p.attributes, increase), revision: revision + 1 };
    this.transferLoot(p, { kind: 'attributes', classId: p.classId, revision, increase: { ...increase } }, now,
      (_id, _at, conflict) => {
        // 只调整上限，不回填生命或法力。期间若换了连接，只发布状态，不回执旧请求。
        p.attributes = conflict ?? next;
        this.refreshAttributes(p);
        this.sendAttributes(p, !conflict && p.conn === conn ? requestId : undefined);
        if (conflict) reject('属性已变化，请重新核对。');
      });
  }

  private sendProgression(p: Player): void {
    if (p.dragonClaims.size || p.level !== p.publishedLevel) return;
    p.conn.send({ t: 'progression', level: p.level, xp: p.xp });
    this.sendMana(p);
  }

  private sendQuests(p: Player): void {
    refreshWeeklyState(p.quests.weekly, p.level);
    refreshWeeklyBoard(p.quests.weekly, p.characterId, p.level);
    if (p.lootWrites) {
      p.questUpdatePending = true;
      return;
    }
    p.questUpdatePending = false;
    this.refreshSupplyProgress(p);
    this.refreshWeeklyProgress(p);
    p.conn.send({ t: 'quests', state: questSnapshot(p.quests, p.characterId, p.level) });
  }

  private sendSkillState(p: Player, now: number): void {
    const cooldowns: Partial<Record<SkillId, number>> = {};
    for (const skill of Object.keys(SKILLS) as SkillId[]) {
      const until = p.skillCooldowns[skill];
      if (until && until > now) cooldowns[skill] = until;
    }
    p.conn.send({ t: 'skillState', cooldowns, ...(p.classId === 'mage' ? { spellReadyAt: p.spellReadyAt } : {}), effects: activeEffects(p, now) });
  }

  private broadcastEffects(p: Character, now: number): void {
    this.broadcastNear(p.id, { t: 'effects', id: p.id, effects: activeEffects(p, now) });
  }

  private checkpoint(p: Player): void {
    this.persistence?.save(p.characterId, this.getSaveState(p.id)!);
  }

  useItem(id: number, item: ItemId, now: number, index?: number): boolean {
    const p = this.players.get(id);
    const def = ITEMS[item];
    if (!p || p.dead || p.lootWrites || !def.usable || now < p.nextPotionAt) return false;
    if (def.manaRestore && (p.classId !== 'mage' || p.mana >= maxMana(p.classId, p.level, p.activePoints))) return false;
    if ((def.heal || def.useEffect === 'rations') && p.hp >= p.maxHp) return false;
    if (item === 'bandage' && (p.path || p.pendingTarget || p.moving || now - p.lastCombatAt < REGEN_DELAY_MS)) return false;
    if (def.useEffect === 'rations' && now - p.lastCombatAt < REGEN_DELAY_MS) return false;
    let treasure: Point | undefined;
    if (def.useEffect === 'treasure') {
      treasure = this.map.sites?.objects
        .filter(o => o.kind === 'chest' && this.interactions.chests.get(o.id)?.phase === 'ready'
          && (!CHESTS[o.chest!].key || (bagTotals(p.bag)[CHESTS[o.chest!].key!] ?? 0) > 0))
        .sort((a, b) => Math.hypot(a.x - p.x, a.z - p.z) - Math.hypot(b.x - p.x, b.z - p.z))[0]?.at;
      if (!treasure) { p.conn.send({ t: 'useError', item, reason: 'noTreasure' }); return false; }
    }
    if (!takeFromBag(p.bag, item, 1, index)) return false;
    this.cancelCast(p.id, now);
    this.interactions.cancel(p);
    this.relics.cancel(p);
    this.cancelReload(p);
    p.firearmBlockedUntil = Math.max(p.firearmBlockedUntil, now + ITEM_USE_LOCKOUT_MS);
    let healAmount = 0;
    if (def.manaRestore) {
      const restored = Math.round(def.manaRestore * (1 + p.stats.mage.manaPotionBonus));
      p.mana = Math.min(maxMana(p.classId, p.level, p.activePoints), p.mana + restored); this.stats.manaPotionsUsed++;
    } else if (def.heal) {
      const amount = Math.min(def.heal, p.maxHp - p.hp);
      p.hp += amount;
      healAmount = amount;
      this.addHealThreat(p, p, amount, now);
    } else if (def.useEffect === 'rations') {
      p.rationsUntil = now + 10_000;
      p.nextRationAt = now + 1_000;
    } else if (def.useEffect === 'fireResist') {
      p.fireResistUntil = now + 30_000;
    }
    p.nextPotionAt = now + POTION_COOLDOWN_MS;
    if (treasure) this.transferLoot(p, { kind: 'inventory' }, now, () => {
      p.conn.send({ t: 'treasureHint', x: treasure.x, z: treasure.z, until: now + 60_000 });
    });
    else if (def.useEffect === 'rations' || def.useEffect === 'fireResist') {
      const until = def.useEffect === 'rations' ? p.rationsUntil! : p.fireResistUntil!;
      this.transferLoot(p, { kind: 'inventory' }, now, () => p.conn.send({ t: 'itemEffect', item, until }));
    }
    else this.commitInventory(p);
    if (healAmount) {
      // 绷带、食物与治疗药水共用回血逻辑，只有药水需要播放举瓶动作。
      const potion = item === 'potion' || item === 'greater_potion' || item === 'concentrated_potion';
      this.broadcastNear(id, { t: 'heal', id, amount: healAmount, ...(potion ? { source: 'potion' as const } : {}) });
    }
    return true;
  }

  equip(id: number, item: ItemId, index?: number, requestId?: number): boolean {
    const p = this.players.get(id);
    if (!p) return false;
    // 同款互换后原格物品编号不变，重放会换回旧装备。回执只发给原连接。
    const requests = this.equipRequests.get(p.conn) ?? { last: 0 };
    if (requestId !== undefined) {
      if (requestId <= requests.last) return false;
      requests.last = requestId;
      this.equipRequests.set(p.conn, requests);
    }
    const mainBefore = p.equipment.mainHand;
    if (p.dead || p.lootWrites || !canEquip(p.classId, p.publishedLevel, item, p.military?.rank) ||
      !equipFromBag(p.bag, p.equipment, p.equipmentAffixes, item, index, p.equipmentEnhance, p.socket)) {
      if (requestId !== undefined) p.conn.send({ t: 'equipError', requestId,
        reason: p.dead ? 'dead' : p.lootWrites ? 'busy' : 'unavailable' });
      return false;
    }
    this.cancelCast(p.id);
    this.cancelReload(p);
    if (ITEMS[item].slot === 'mainHand' || p.equipment.mainHand !== mainBefore) this.mainHandChanged(p);
    this.commitInventory(p, () => {
      if (requestId !== undefined) requests.confirmed = requestId;
      this.sendFirearmState(p);
    });
    return true;
  }

  unequip(id: number, slot: EquipSlot = 'mainHand', expected?: ItemId): boolean {
    const p = this.players.get(id);
    const mainBefore = p?.equipment.mainHand;
    if (!p || p.dead || p.lootWrites ||
      !unequipToBag(p.bag, p.equipment, p.equipmentAffixes, slot, expected, p.equipmentEnhance, p.socket)) return false;
    this.cancelCast(p.id);
    this.cancelReload(p);
    if (p.equipment.mainHand !== mainBefore) this.mainHandChanged(p);
    this.commitInventory(p, () => this.sendFirearmState(p));
    return true;
  }

  /** 换装成功时立即打断余段，不能等到下一段再比较物品编号，同款也可能是另一件。 */
  private mainHandChanged(p: Player): void {
    this.cancelTechnique(p, this.clock);
    p.firearm.charge = 0;
    p.firearm.chargeUntil = null;
    p.staffStillSince = this.clock;
  }

  sortInventory(id: number): void {
    const p = this.players.get(id);
    if (!p || p.dead || p.lootWrites) return;
    const before = p.bag.slots;
    sortBag(p.bag);
    if (before.length === p.bag.slots.length && p.bag.slots.every((slot, i) =>
      before[i]?.item === slot?.item && before[i]?.count === slot?.count &&
      before[i]?.gem === slot?.gem && (before[i]?.enhance ?? 0) === (slot?.enhance ?? 0) && sameAffixes(before[i]?.affixes, slot?.affixes))) {
      this.sendInventory(p);
    } else this.commitInventory(p);
  }

  /** 只交换两个完整格子。无效请求也回发权威背包，让客户端结束等待状态。 */
  swapInventory(id: number, from: number, to: number): boolean {
    const p = this.players.get(id);
    if (!p) return false;
    if (p.lootWrites) return false;
    if (p.dead || !swapBagSlots(p.bag, from, to)) {
      this.sendInventory(p);
      return false;
    }
    this.commitInventory(p);
    return true;
  }

  discard(id: number, request: DiscardRequest, now: number): boolean {
    const p = this.players.get(id), key = readDiscardRequestId(request.requestId);
    if (!p || !key) return false;
    const previous = this.discardRequests.get(p.conn);
    // 同一连接不允许换会话前缀或倒退序号，重复请求不会再次扣物品或重复确认。
    if (previous && (previous.session !== key.session || key.sequence <= previous.sequence)) return false;
    this.discardRequests.set(p.conn, key);
    const reject = (reason: DiscardErrorReason): false => {
      p.conn.send({ t: 'discardError', requestId: request.requestId, reason });
      return false;
    };
    if (p.dead) return reject('dead');
    if (p.lootWrites) return reject('busy');
    if (p.path || p.moving || p.pendingTarget || p.queued || p.pathJobSeq !== null) return reject('moving');
    if (now - p.lastCombatAt < REGEN_DELAY_MS || now - p.lastPvpAt < PVP_DISCONNECT_MS) return reject('combat');
    if (now < p.nextDiscardAt) return reject('cooldown');
    const bag = prepareDiscard(p.bag, request);
    if (!bag) return reject('changed');
    const point = discardPosition(this.map, p, (x, z) => this.pathfinder.lineOfSight(p.x, p.z, x, z));
    if (!point) return reject('noSpace');
    p.nextDiscardAt = now + DISCARD_COOLDOWN_MS;
    const discarded = p.bag.slots[request.index];
    p.bag = bag;
    const stack: LootStack = { ownerId: p.characterId, item: request.item, count: request.count,
      ...(discarded?.affixes?.length ? { affixes: [...discarded.affixes] } : {}),
      ...(discarded?.gem && { gem: discarded.gem }),
      ...(discarded?.enhance ? { enhance: discarded.enhance } : {}),
      ...point, exclusiveMs: 0, lifetimeMs: DROP_LIFETIME_MS };
    this.transferLoot(p, { kind: 'discard', stacks: [stack] }, now, (transferId, settledAt) => {
      this.restoreLoot({ ...stack, key: lootKey(transferId, stack.item), settledAt,
        publicAt: settledAt, expiresAt: settledAt + DROP_LIFETIME_MS });
      p.discarded = { requestId: request.requestId, item: request.item, count: request.count };
    });
    return true;
  }

  /**
   * 玩家向商人买 count 个 item，返回是否买成了。
   * 要活着、站在商人旁边、金币够、背包放得下；要么全买成，要么一个都不买。
   */
  buy(id: number, item: ItemId, count: number): boolean {
    const p = this.players.get(id);
    if (!p || !this.canTrade(p) || buyProblem(bagTotals(p.bag), item, count, p.bag.slots) !== null) return false;
    p.bag.gold -= ITEMS[item].buyPrice! * count;
    this.growth.gold(p, 'shop', -ITEMS[item].buyPrice! * count);
    this.growth.produced(p, 'shop', item, count);
    putInBag(p.bag, item, count);
    this.stats.bought += count;
    this.commitInventory(p);
    return true;
  }

  /** 玩家把背包里的物品卖给商人；右键出售可以指定准确的格子。 */
  sell(id: number, item: ItemId, count: number, index?: number, expectedEnhance = 0): boolean {
    const p = this.players.get(id);
    if (!p || !this.canTrade(p) || sellProblem(bagTotals(p.bag), item, count) !== null) return false;
    const stack = index === undefined ? null : p.bag.slots[index];
    if (ITEMS[item].slot && (index === undefined || count !== 1 || stack?.item !== item ||
      (stack.enhance ?? 0) !== expectedEnhance)) return false;
    if (stack && expectedEnhance !== 0 && (stack.enhance ?? 0) !== expectedEnhance) return false;
    if (!takeFromBag(p.bag, item, count, index)) return false;
    // 装备一次只卖一件，空出的原格保证容得下退回的宝石。
    if (stack?.gem) putInBag(p.bag, stack.gem, 1);
    p.bag.gold += ITEMS[item].sellPrice! * count;
    this.growth.gold(p, 'shop', ITEMS[item].sellPrice! * count);
    this.stats.sold += count;
    this.commitInventory(p);
    return true;
  }

  militaryCraft(id: number, msg: MilitaryCraft, now = this.clock): void {
    const p = this.players.get(id);
    if (!p || p.disconnectedUntil !== null) return;
    const { conn } = p, { requestId } = msg;
    if (requestId <= (this.craftRequests.get(conn) ?? 0)) return;
    this.craftRequests.set(conn, requestId);
    const reply = (text: string, ok = false) => {
      if (conn === p.conn) conn.send({ t: 'militaryCraftResult', requestId, ok, text });
    };
    if (p.dead || !p.faction || !this.nearQuestPoint(p, mentorPosition(this.map.size, p.faction)))
      return reply('请到本村战团导师身边制作。');
    if (p.moving || p.motion || p.path || p.pendingTarget || p.queued || p.pathJobSeq !== null || p.mageCast ||
      now - p.lastCombatAt < REGEN_DELAY_MS) return reply('请先脱战并站定。');
    if (p.lootWrites || this.military.ledger.busy(p.characterId)) return reply('正在保存上一笔操作，请稍后再试。');
    const result = craftMilitary({ bag: p.bag, merit: p.assets.merit, classId: p.classId,
      level: p.publishedLevel, rank: p.military?.rank }, msg);
    if (typeof result === 'string') return reply(result);
    const goldChange = result.bag.gold - p.bag.gold;
    const stage = { classId: p.classId, level: p.publishedLevel };
    p.bag = result.bag;
    p.assets = { ...p.assets, merit: result.merit };
    this.transferLoot(p, { kind: 'village', assets: p.assets }, now, () => {
      this.growth.gold(stage, 'militaryCraft', goldChange);
      this.growth.produced(stage, 'militaryCraft', msg.item);
      this.publishMerit(p);
      reply(result.action + '成功，' + ITEMS[msg.item].name + '已放入行囊。', true);
    });
  }

  militaryAction(id: number, msg: MilitaryRequest): void {
    const p = this.players.get(id);
    if (p && p.disconnectedUntil === null) this.military.request(p, msg);
  }

  villageAction(id: number, msg: VillageMessage, now = this.clock): void {
    const p = this.players.get(id);
    if (!p?.faction || p.dead || p.disconnectedUntil !== null) return;
    this.cancelCast(p.id, now);
    if (msg.t === 'relic') {
      this.interactions.cancel(p);
      this.relics.request(p, msg, now);
      return;
    }
    const hint = (text: string) => p.conn.send({ t: 'villageHint', text });
    if (msg.t !== 'openWarehouse' && p.lootWrites) { hint('正在保存上一笔操作，请稍后再试。'); return; }
    if (msg.t === 'meritExchange') {
      if (!this.nearQuestPoint(p, mentorPosition(this.map.size, p.faction))) { hint('请到本村导师身边兑换。'); return; }
      const next = exchangeMerit(p.bag, p.assets.merit, msg.offer, p.classId, p.publishedLevel, p.military?.rank);
      if (!next) { hint('请检查职业、等级、军衔、功勋和行囊空间。'); return; }
      for (const {item, count} of next.offer.items) this.growth.produced(p, 'merit', item, count);
      p.bag = next.bag;
      p.assets = { ...p.assets, merit: next.merit };
      this.transferLoot(p, { kind: 'village', assets: p.assets }, now, () => {
        this.publishMerit(p); hint('兑换成功，物品已放入行囊。');
      });
      return;
    }
    const warehouse = this.warehouses.find(
      (w) => Math.hypot(p.x - w.x, p.z - w.z) <= WAREHOUSE_RANGE,
    );
    if (!warehouse) { hint('请到仓库管理员身边使用仓库。'); return; }
    const sendBank = () => p.conn.send({ t: 'warehouseState', bank: copyBag(p.assets.bank) });
    if (msg.t === 'openWarehouse') {
      if (p.lootWrites) p.awaitingWarehouse = true;
      else sendBank();
      return;
    }
    if (msg.t === 'buyWarehouseSlot') {
      const capacity = p.assets.bank.capacity ?? WAREHOUSE_BASE_SIZE;
      const problem = warehouseUpgradeProblem(p.bag.gold, capacity);
      if (problem === 'max') { hint(`仓库已达到 ${WAREHOUSE_MAX_SIZE} 格上限。`); return; }
      if (problem === 'gold') { hint(`金币不足，扩容下一格需要 ${warehouseSlotPrice(capacity)} 金币。`); return; }
      const price = warehouseSlotPrice(capacity);
      p.bag.gold -= price;
      this.growth.gold(p, 'warehouse', -price);
      p.assets = { ...p.assets, bank: { ...p.assets.bank, capacity: capacity + 1 } };
      this.transferLoot(p, { kind: 'village', assets: p.assets }, now, () => {
        p.warehouseChange = { item: 'gold', amount: -price };
        sendBank();
        hint(`仓库扩容成功，当前 ${capacity + 1} 格。`);
      });
      return;
    }
    const next = warehouseTransfer(p.bag, p.assets.bank, msg);
    if (!next) { hint('格子内容已变动，或剩余容量不足。'); return; }
    p.bag = next.bag;
    p.assets = { ...p.assets, bank: next.bank };
    this.transferLoot(p, { kind: 'village', assets: p.assets }, now, () => {
      p.warehouseChange = { item: msg.item, amount: msg.direction === 'deposit' ? -msg.count : msg.count };
      sendBank();
    });
  }

  private publishMerit(p: Player): void {
    p.publishedMerit = { balance: p.assets.merit, earned: p.assets.earned };
    p.conn.send({ t: 'merit', ...p.publishedMerit });
    const title = honorTitle(p.assets.earned);
    if (title === p.publishedHonor) return;
    p.publishedHonor = title;
    this.broadcastNear(p.id, { t: 'honor', id: p.id, title });
  }

  private canTrade(p: Player): boolean {
    return !p.dead && p.lootWrites === 0 && this.merchants.some((m) => Math.hypot(m.x - p.x, m.z - p.z) <= SHOP_RANGE);
  }

  /**
   * 在 (x, z) 的地上放一堆物品，返回它的 id。
   * 过一小会儿才能捡，没人捡的话到时间自己消失。
   */
  spawnDrop(item: ItemId, count: number, x: number, z: number, now: number,
    affixes?: readonly Affix[], noCredit = false, partyEligibleIds?: readonly number[],
    reservedFor?: { characterId: number; until: number }, enhance = 0): number {
    // 贴墙的回退点取整后可能越过墙角。即使斜对面的格子可走，也要能从原位直达。
    const rx = round2(x), rz = round2(z);
    const canRound = isWalkable(this.map, rx, rz) && this.pathfinder.lineOfSight(x, z, rx, rz);
    const drop: Drop = {
      kind: 'drop',
      id: this.nextId++,
      x: canRound ? rx : x,
      z: canRound ? rz : z,
      item,
      count,
      ...(affixes?.length ? { affixes: [...affixes] } : {}),
      ...(enhance > 0 ? { enhance } : {}),
      pickableAt: now + DROP_PICKUP_DELAY_MS,
      expireAt: now + DROP_LIFETIME_MS,
      ...(noCredit ? { noCredit: true } : {}),
      ...(partyEligibleIds?.length ? { partyEligibleIds: [...partyEligibleIds], partyPublicAt: now + PARTY_LOOT_PRIORITY_MS } : {}),
      ...(reservedFor ? { reservedFor: { ...reservedFor } } : {}),
    };
    this.addDrop(drop);
    return drop.id;
  }

  restoreLoot(stack: SavedLootStack): void {
    const { key, ownerId, item, count, x, z, settledAt, affixes, enhance } = stack;
    const publicAt = stack.publicAt ?? settledAt + PVP_LOOT_EXCLUSIVE_MS;
    const expiresAt = stack.expiresAt ?? settledAt + DROP_LIFETIME_MS;
    // 新落地的堆只带相对时长，读库的堆带绝对时间；两条路径都换算成服务器时钟。
    const partyIds = stack.partyEligibleIds ?? stack.party?.eligibleIds;
    const partyPublicAt = stack.partyPublicAt ?? (stack.party ? settledAt + stack.party.publicMs : undefined);
    const reservedFor = stack.reservedFor
      ?? (stack.party?.reserved ? { characterId: stack.party.reserved.characterId, until: settledAt + stack.party.reserved.reservedMs } : undefined);
    this.addDrop({
      kind: 'drop', id: this.nextId++, x, z, item, count,
      ...(affixes?.length ? { affixes: [...affixes] } : {}),
      ...(enhance ? { enhance } : {}), ...(stack.gem && { gem: stack.gem }),
      pickableAt: settledAt + DROP_PICKUP_DELAY_MS,
      expireAt: expiresAt,
      persistent: { key, ownerId, publicAt, reserved: false, ownerOnly: publicAt >= expiresAt },
      ...(partyIds?.length ? { partyEligibleIds: [...partyIds] } : {}),
      ...(partyIds?.length && partyPublicAt !== undefined ? { partyPublicAt } : {}),
      ...(reservedFor ? { reservedFor: { ...reservedFor } } : {}),
    });
  }

  private addDrop(drop: Drop): void {
    if (drop.persistent) this.persistentDrops.add(drop);
    else this.drops.set(drop.id, drop);
    this.dropGrid.add(drop, this.clock);
    this.entities.set(drop.id, drop);
    this.stats.dropped++;
    this.addToView(drop);
  }

  /** 手动放置时建立局部固定栖息地；世界初始化传入共享的生态区候选表。 */
  spawnMonster(x: number, z: number, monsterKind: RegularMonsterKind = 'wolf', level = 1,
    habitat?: MonsterHabitat, elite = false, relicGuard = false): number {
    const id = this.nextId++;
    const definition = MONSTERS[monsterKind];
    const safeLevel = Math.max(definition.minLevel, Math.min(elite ? 30 : definition.maxLevel, Math.floor(level)));
    const maxHp = monsterMaxHp(monsterKind, safeLevel);
    const monster: Monster = {
      kind: 'monster',
      id,
      ...(relicGuard && { relicGuard: true as const }),
      name: relicGuard ? '北二桥遗迹守卫' : elite ? `精锐·${definition.name}` : definition.name,
      monsterKind,
      level: safeLevel,
      ...(elite ? { elite: true, rewards: new BattleContributions() } : {}),
      x,
      z,
      path: null,
      pathIndex: 0,
      maxHp: elite ? Math.round(maxHp * 1.35) : maxHp,
      hp: elite ? Math.round(maxHp * 1.35) : maxHp,
      attackDamage: Math.round(monsterDamage(monsterKind, safeLevel) * (elite ? 1.2 : 1)),
      attackIntervalMs: MONSTER_ATTACK_INTERVAL_MS,
      moveSpeed: definition.speed,
      aggroRadius: MONSTER_AGGRO_RADIUS,
      stopDistance: MONSTER_STOP_DISTANCE + definition.combatRadius,
      combatRadius: definition.combatRadius,
      separationRadius: definition.separationRadius,
      habitat: relicGuard ? null : habitat ?? (this.habitatPlanner ??= new MonsterHabitatPlanner(this.map)).local({ x, z }),
      // 提前声明，避免首次交战或死亡后给部分怪物动态加字段，拖慢整批 AI 更新。
      recovery: undefined,
      contributions: new Map(),
      threat: new Map(), lastAttacked: new Map(), threatSwitchAt: 0, tauntUntil: 0, tauntBy: null,
      bossCast: null,
      nextBossSkillAt: 0,
      nextBossSkill: 'breath',
      moving: false,
      dead: false,
      targetId: 0,
      nextAttackAt: 0,
      respawnAt: 0,
      homeX: x,
      homeZ: z,
      ai: 'idle',
      inWorld: true,
      nextThinkAt: -1,
      nextPathAt: 0,
      chaseX: x,
      chaseZ: z,
      hideAt: 0,
    };
    this.monsters.push(monster);
    this.monstersById.set(id, monster);
    this.entities.set(id, monster);
    this.monsterHomes.add(id, x, z);
    this.addToView(monster);
    return id;
  }

  private spawnRelicGuard(at: Point): number {
    const old = this.relicGuard;
    if (old) {
      if (old.inWorld) this.removeFromView(old, false);
      this.monsterHomes.remove(old.id);
      this.entities.delete(old.id);
      this.monstersById.delete(old.id);
      this.monsters.splice(this.monsters.indexOf(old), 1);
    }
    const id = this.spawnMonster(at.x, at.z, 'skullGhost', RELIC.guardLevel, undefined, false, true);
    this.relicGuard = this.monstersById.get(id);
    return id;
  }

  /** 远古巨龙守在南三桥，不参与普通怪物配额。 */
  spawnWorldBoss(cycle: DragonCycle = { defeats: 0, defeatedAt: null }, now = this.clock,
    level = this.dragonLevelForSpawn()): number | undefined {
    if (this.boss) return this.boss.id;
    if (!bridgeById(this.map, this.map.expansion ? 'south3' : 'middle')) return undefined;
    this.dragon.restore(cycle);
    const wall = this.wallClock();
    // 本窗口已经被击败过就等到下一个钟点；否则（包括重启打断的战斗）直接开一场新的。
    const sleeping = cycle.defeatedAt !== null && cycle.defeatedAt >= dragonWindowStart(wall);
    this.dragon.awaken(level);
    if (sleeping) this.dragon.sleep(this.toWorldTime(nextDragonSpawnAt(wall)));
    return this.createDragon(now, level, sleeping);
  }

  /** 按墙钟推导下一个刷新钟点并开启调度。启动入口调用；测试不调用就不会触发刷新。 */
  scheduleDragonByClock(): number {
    this.dragonNextSpawnAt = this.toWorldTime(nextDragonSpawnAt(this.wallClock()));
    return this.dragonNextSpawnAt;
  }

  /** 世界难度：在线玩家等级前几名的平均；没有玩家在线时沿用上一场的等级。 */
  private dragonLevelForSpawn(): number {
    const levels = [...this.players.values()].map((p) => p.level);
    return levels.length ? dragonLevelFor(levels) : this.dragon.status.level;
  }

  /** 墙钟时间换算成世界时间，两边都以毫秒计。 */
  private toWorldTime(wall: number): number {
    return wall - this.wallClock() + this.clock;
  }

  private createDragon(now: number, level: number, sleeping: boolean): number {
    const bridge = bridgeById(this.map, this.map.expansion ? 'south3' : 'middle')!;
    const stats = dragonStats(level);
    const id = this.nextId++;
    const x = bridge.x + bridge.w / 2;
    const z = bridge.z + bridge.d / 2;
    const monster: Monster = {
      kind: 'monster', id, name: ANCIENT_DRAGON.name, monsterKind: 'ancientDragon', level,
      x, z, homeX: x, homeZ: z, path: null, pathIndex: 0,
      maxHp: stats.maxHp, hp: sleeping ? 0 : stats.maxHp,
      attackDamage: stats.damage, attackIntervalMs: ANCIENT_DRAGON.attackIntervalMs,
      moveSpeed: 0, aggroRadius: ANCIENT_DRAGON.aggroRadius, stopDistance: ATTACK_RANGE + ANCIENT_DRAGON.combatRadius,
      combatRadius: ANCIENT_DRAGON.combatRadius, separationRadius: 1.4, habitat: null,
      contributions: new Map(), rewards: this.dragon.contributions, bossCast: null,
      threat: new Map(), lastAttacked: new Map(), threatSwitchAt: 0, tauntUntil: 0, tauntBy: null,
      nextBossSkillAt: now + ANCIENT_DRAGON.skillIntervalMs, nextBossSkill: 'breath',
      moving: false, dead: sleeping, targetId: 0, nextAttackAt: 0, respawnAt: 0,
      ai: 'idle', inWorld: !sleeping, nextThinkAt: Infinity, nextPathAt: Infinity,
      chaseX: x, chaseZ: z, hideAt: 0,
    };
    this.boss = monster;
    this.monsters.push(monster);
    this.monstersById.set(id, monster);
    this.entities.set(id, monster);
    this.monsterHomes.add(id, x, z);
    if (!sleeping) this.addToView(monster);
    return id;
  }

  /** 到点刷新：移除旧龙（包括没打完的那场），按当前世界难度生成新的一只并全图公告。 */
  private updateDragonSchedule(now: number): void {
    if (!(this.dragonNextSpawnAt > 0) || !bridgeById(this.map, this.map.expansion ? 'south3' : 'middle')) return;
    if (now < this.dragonNextSpawnAt) {
      if (!this.dragonWarned && now >= this.dragonNextSpawnAt - ANCIENT_DRAGON.warnMs) {
        this.dragonWarned = true;
        this.broadcastAll(this.chat.systemNotice(`${ANCIENT_DRAGON.name}将在 5 分钟后刷新。`));
      }
      return;
    }
    // 旧场次还在等数据库确认时不能覆盖状态或贡献；确认后再补开当前窗口。
    if (this.dragon.status.phase === 'settling') return;
    this.dragonWarned = false;
    this.dragonNextSpawnAt = this.toWorldTime(nextDragonSpawnAt(this.wallClock()));
    this.removeDragon();
    const level = this.dragonLevelForSpawn();
    this.dragon.awaken(level);
    this.createDragon(now, level, false);
    const status = this.dragon.status;
    this.broadcastAll({ t: 'bossStatus', status, notice: this.chat.systemNotice(`${ANCIENT_DRAGON.name}已在南三桥刷新（${level} 级）。`) });
  }

  private removeDragon(): void {
    const boss = this.boss;
    if (!boss) return;
    if (boss.bossCast) this.broadcastNear(boss.id, { t: 'bossCast', id: boss.id, cast: null });
    if (boss.inWorld) this.removeFromView(boss, false);
    this.monsterHomes.remove(boss.id);
    this.entities.delete(boss.id);
    this.monstersById.delete(boss.id);
    this.monsters.splice(this.monsters.indexOf(boss), 1);
    this.boss = undefined;
    this.dragon.reset();
    this.dragonLastEngagedAt = null;
  }

  /** 脱战回满血：本场贡献和仇恨作废，狂暴计时重新开始。 */
  private resetDragonFight(boss: Monster): void {
    const amount = boss.maxHp - boss.hp;
    boss.hp = boss.maxHp;
    boss.targetId = 0;
    clearThreat(boss);
    this.dragonLastEngagedAt = null;
    if (this.dragon.reset()) this.broadcastAll({ t: 'bossStatus', status: this.dragon.status });
    if (amount > 0) this.broadcastNear(boss.id, { t: 'heal', id: boss.id, amount });
  }

  restoreDragonRewards(rewards: readonly DragonReward[]): void {
    this.dragon.remember(rewards);
  }

  /** 位置规划只在初始化执行；返回实际生成数量，由启动入口报告缺额。 */
  spawnMonsters(count: number, seed: number = this.map.seed): number {
    const { spawns, habitats } = (this.habitatPlanner ??= new MonsterHabitatPlanner(this.map)).plan(count, seed);
    for (const point of spawns) this.spawnMonster(point.x, point.z, point.kind, point.level,
      habitats.get(point.habitatId!), point.elite === true);
    return spawns.length;
  }

  private canRespawnMonster(monster: Monster, point: Point): boolean {
    const close = (x: number, z: number, margin: number) => (x - point.x) ** 2 + (z - point.z) ** 2 < margin ** 2;
    const spacing = (other: Monster) => (monster.habitat?.starterVillage && other.level >= 7)
      || (other.habitat?.starterVillage && monster.level >= 7) ? STARTER_HIGH_LEVEL_MARGIN : MONSTER_SPAWN_SPACING;
    // 从候选点查完整 AOI，死亡位置与新位置可能相距很远，也不能漏掉第 97 名玩家。
    for (const cell of this.aoi.neighbors(this.aoi.cellAt(point.x, point.z))) for (const id of this.aoi.idsIn(cell)) {
      const entity = this.entities.get(id);
      if (!entity || entity.kind === 'drop' || entity.dead || id === monster.id) continue;
      if (close(entity.x, entity.z, entity.kind === 'player' ? MONSTER_RESPAWN_PLAYER_MARGIN : spacing(entity))) return false;
    }
    for (const cell of this.monsterHomes.neighbors(this.monsterHomes.cellAt(point.x, point.z))) for (const id of this.monsterHomes.idsIn(cell)) {
      const other = this.monstersById.get(id)!;
      if (id === monster.id) continue;
      const margin = spacing(other);
      // 死亡期间也保留驻点间距，避免先刷新的怪占满后来者的栖息地，造成永久缺额。
      if (close(other.homeX, other.homeZ, margin)) return false;
    }
    return true;
  }

  /** 推进一个固定步长（1 / TICK_RATE 秒）。now 是这个 tick 对应的服务器时间。 */
  tick(now: number): void {
    const start = performance.now();
    if (now - this.clock > TICK_MS + .001) this.skipKeyboardTime(now - TICK_MS);
    this.clock = now;
    this.tickCount++;
    if (this.tickCount % 20 === 1) this.military.roll(now);
    this.duels.tick(now);
    this.parties.tick(now);
    for (const m of this.monsters) {
      if (!m.dead) this.updateCombatMotion(m, now);
      if (m.frostUntil && m.frostUntil <= now) { m.frostUntil = undefined; this.broadcastEffects(m, now); }
      if (m.brokenArmorUntil && m.brokenArmorUntil <= now) { m.brokenArmorUntil = undefined; this.broadcastEffects(m, now); }
    }
    for (const p of this.players.values()) if (!p.dead) this.updateCombatMotion(p, now);
    this.processPathQueue(now);
    const pathsDone = performance.now();
    this.updateDragonSchedule(now);
    this.updateBosses(now);
    this.ai.update(this.monsters, now);
    if (this.tickCount % 10 === 0) { this.pruneThreat(); this.sendThreatStates(now); }
    const monstersDone = performance.now();
    this.dropGrid.publishDue(now);
    this.planPickUps(now);
    const pickupsDone = performance.now();

    const profile = this.profile;
    for (const p of this.players.values()) {
      const stateAt = profile?.playerState.start() ?? -1;
      if (p.disconnectedUntil === null && this.tickCount % TICK_RATE === p.id % TICK_RATE)
        this.growth.sample(p, !p.dead && (!!p.path || !!p.motion || p.moving || now - p.lastCombatAt < 5000));
      this.expireEffects(p, now);
      this.tickMage(p, now);
      this.tickProfession(p, now);
      if (p.dead) {
        if (now >= p.respawnAt && p.lootWrites === 0) this.respawn(p, now);
        profile?.playerState.finish(stateAt);
        continue;
      }
      const sets = this.effectsFor(p);
      if (sets[4]) this.updateSetShield(p, now);
      if (sets[5]) this.updateDragonBlood(p, now);
      if (p.setRuntime.oathShieldUntil > 0 && p.setRuntime.oathShieldUntil <= now) {
        p.setRuntime.oathShield = 0;
        p.setRuntime.oathShieldUntil = 0;
        this.sendSetState(p, now);
      }
      if (p.setRuntime.dragonBloodUntil > 0 && p.setRuntime.dragonBloodUntil <= now) {
        p.setRuntime.dragonBloodUntil = 0;
        this.sendSetState(p, now);
      }
      if (p.setRuntime.sundrakeUntil > 0 && p.setRuntime.sundrakeUntil <= now) {
        p.setRuntime.sundrakeUntil = 0;
        this.sendSetState(p, now);
      }
      profile?.playerState.finish(stateAt);
      if (p.disconnectedUntil !== null || p.motion) continue;
      if (p.rationsUntil && now >= (p.nextRationAt ?? Infinity)) {
        if (now <= p.rationsUntil) {
          const amount = Math.min(3, p.maxHp - p.hp);
          if (amount > 0) { p.hp += amount; this.broadcastNear(p.id, { t: 'heal', id: p.id, amount }); }
        }
        p.nextRationAt = now + 1000;
        if (now >= p.rationsUntil || p.hp >= p.maxHp) p.rationsUntil = p.nextRationAt = undefined;
      }
      if (p.path && !this.keyboardSteps.has(p)) {
        const movedAt = profile?.movement.start() ?? -1;
        // 落地可能发生在两个 tick 之间，空中的那部分时间已经算进了跳跃。
        const speed = this.playerSpeedFactor(p, now);
        if (p.keyboardAt !== undefined) {
          const until = Math.min(now, p.keyboardAt + (p.keyboardRemainingMs ?? TICK_MS));
          p.moving = stepMover(p, keyboardDistance(p.keyboardAt, until, speed));
          p.keyboardAt = until;
        } else {
          const dt = p.jumpLandedAt === undefined ? DT : Math.min(DT, (now - p.jumpLandedAt) / 1000);
          p.moving = stepMover(p, MOVE_SPEED * speed * dt);
        }
        profile?.movement.finish(movedAt);
        this.afterMove(p);
      }
      p.keyboardRemainingMs = undefined;
      p.jumpLandedAt = undefined;
      // 本步只有计划中的胜者能捡到；仍按移动后的真实位置重新核对距离与视线。
      if (p.lootWrites === 0 && this.plannedPickers.has(p)) this.pickUpNearby(p, now);
      const combatAt = profile?.combat.start() ?? -1;
      if (p.firearm.reloadUntil !== null || p.firearm.charge || isPistol(p.publishedEquipment)) this.updateFirearm(p, now);
      if (p.targetId !== 0 && (!p.manualAttack || p.manualAttackUntil > now)) this.playerAttack(p, now);
      else if (p.targetId === 0 && p.manualAttackUntil > now) this.playerMissAttack(p, now);
      profile?.combat.finish(combatAt);
      if (this.tickCount % 10 === p.id % 10) this.checkPatrols(p, now);
    }

    const playersDone = performance.now();
    // 本帧的所有攻击结算后再检查到期，避免恰好第六秒命中时先松手再握紧。
    for (const p of this.players.values()) {
      if (p.combatStanceUntil !== undefined && p.combatStanceUntil <= now) this.setCombatStance(p, undefined);
      this.interactions.tickVillageRest(p, now, this.villages);
    }
    this.duels.tick(now);
    this.relics.tick(now);
    this.interactions.tick(now);
    this.expireDrops(now);
    if (this.tickCount % 60 === 0) {
      const wallNow = Date.now();
      for (const p of this.players.values()) {
        if (!refreshWeeklyState(p.quests.weekly, p.level, wallNow)) continue;
        if (p.lootWrites > 0) {
          p.questUpdatePending = true;
          p.questCheckpointPending = true;
        } else {
          this.sendQuests(p);
          this.checkpoint(p);
        }
      }
    }
    this.phases.tickPaths.add(pathsDone - start);
    this.phases.tickMonsters.add(monstersDone - pathsDone);
    this.phases.tickPickupPlan.add(pickupsDone - monstersDone);
    this.phases.tickPlayers.add(playersDone - pickupsDone);
    this.phases.tickEvents.add(performance.now() - playersDone);
    const phase = this.tickCount % SNAPSHOT_EVERY_TICKS;
    if (phase === 0 || (phase === 1 && this.compute?.syncAlt)) this.sendSnapshots(now, phase);
  }

  private setCombatStance(p: Player, until: number | undefined): void {
    // 反甲可能先击倒攻击者。同一击的套装追加结算不能重新激活死者的姿势，倒地清理仍须广播。
    if (p.classId !== 'adventurer' || (p.dead && until !== undefined)) return;
    const changed = (p.combatStanceUntil === undefined) !== (until === undefined);
    p.combatStanceUntil = until;
    if (changed && carriesTwoHandedAxe(p))
      this.broadcastNear(p.id, { t: 'combatStance', id: p.id, active: until !== undefined });
  }

  private expireEffects(p: Player, now: number): void {
    let changed = false;
    if (p.repelUntil && p.repelUntil <= now) { p.repelUntil = undefined; changed = true; }
    if (p.brokenArmorUntil && p.brokenArmorUntil <= now) { p.brokenArmorUntil = undefined; changed = true; }
    if (p.armorBreakUntil && p.armorBreakUntil <= now) { p.armorBreakUntil = undefined; changed = true; }
    if (p.chargedStrikeUntil && p.chargedStrikeUntil <= now) { p.chargedStrikeUntil = 0; changed = true; }
    if (p.guardUntil && p.guardUntil <= now) { p.guardUntil = 0; changed = true; }
    if (p.battleFuryUntil && p.battleFuryUntil <= now) { p.battleFuryUntil = 0; changed = true; }
    if (changed) {
      this.sendSkillState(p, now);
      this.broadcastEffects(p, now);
    }
  }

  private checkPatrols(p: Player, now: number): void {
    let changed = false;
    for (const [site, point] of this.patrolPoints) {
      if (Math.hypot(point.x - p.x, point.z - p.z) > QUEST_INTERACTION_RANGE) continue;
      if (this.creditPatrolSite(p, site)) changed = true;
      if (this.creditWeekly(p, 'patrol', { site })) changed = true;
      for (const mate of this.parties.members(p.characterId)) {
        if (mate === p || mate.dead || mate.trialId !== undefined) continue;
        if (Math.hypot(point.x - mate.x, point.z - mate.z) > PARTY_SHARE_RADIUS) continue;
        if (!this.parties.shareReady(p.characterId, mate.characterId, now)) continue;
        const contractChanged = this.creditPatrolSite(mate, site);
        const weeklyChanged = this.creditWeekly(mate, 'patrol', { site });
        if (!contractChanged && !weeklyChanged) continue;
        this.sendQuests(mate);
        this.checkpoint(mate);
      }
    }
    if (changed) {
      this.sendQuests(p);
      this.checkpoint(p);
    }
  }

  /** 只对这名玩家当前可接的巡查委托记一次；周悬赏进度由 creditWeekly 单独处理。 */
  private creditPatrolSite(p: Player, site: PatrolSiteId): boolean {
    const offers = questSnapshot(p.quests, p.characterId, p.level).offers;
    let changed = false;
    for (const progress of p.quests.active) {
      const offer = offers[progress.slot];
      if (offer?.kind !== 'patrol' || !offer.sites?.includes(site)) continue;
      progress.visited ??= [];
      if (progress.visited.includes(site)) continue;
      progress.visited.push(site);
      progress.count = progress.visited.length;
      changed = true;
    }
    return changed;
  }

  private playerSpeedFactor(p: Player, now: number): number {
    return (p.relicId ? RELIC.speed : 1) * frostSpeedFactor(true, p.frostUntil, now) * playerSpeed(p, now);
  }

  /** 主循环放弃追赶时，只扣掉与跳过区间重叠的时间，保留之前已排队的按键时长。 */
  private skipKeyboardTime(resume: number): void {
    const skip = (from: number, until = resume) =>
      from + Math.max(0, Math.min(resume, until) - Math.max(this.clock, from));
    for (const p of this.players.values()) {
      if (p.keyboardAt !== undefined) p.keyboardAt = skip(p.keyboardAt);
      if (p.jumpMoveTarget?.keyboardAt !== undefined) p.jumpMoveTarget.keyboardAt = skip(p.jumpMoveTarget.keyboardAt);
    }
    for (const step of this.keyboardSteps.values()) {
      for (const segment of step.segments) segment.from = skip(segment.from, segment.until);
      step.segments = step.segments.filter(segment => segment.from < segment.until);
    }
  }

  /** 换向或松键前记下还没走完的时间。不能把不到一个 tick 的轻点随 pendingTarget 一起丢掉。 */
  private closeKeyboardSegment(p: Player, now: number, stopSeq?: number): void {
    // 收包时跳跃可能已经结束，但主循环还没推进到落地的那一步。
    const start = p.jumpMoveTarget?.keyboardAt ?? p.keyboardAt;
    if (start === undefined || (p.motion && now < p.motion.until)) return;
    let step = this.keyboardSteps.get(p);
    if (!step) {
      step = { segments: [], until: now };
      this.keyboardSteps.set(p, step);
    }
    const goal = p.jumpMoveTarget ?? p.pendingTarget ?? p.path?.[p.pathIndex];
    if (goal && now > start) step.segments.push({ from: start, until: now, goal });
    step.until = now;
    step.stopSeq = stopSeq;
  }

  /** 每次换向都从上一段的实际终点检查直达，保留墙角转折，不追加 A*。 */
  private applyKeyboardSteps(now: number): number {
    let budget = MAX_DIRECT_MOVES_PER_TICK;
    for (const [p, step] of this.keyboardSteps) {
      if (p.dead || p.disconnectedUntil !== null) {
        this.keyboardSteps.delete(p);
        continue;
      }
      if (p.motion) continue; // 跳跃续行只在落地后结算。新技能和断线均已由 stopPlayer 清理。
      const { segments, stopSeq } = step;
      let remaining = TICK_MS;
      if (segments.length && segments[0].from < now) {
        if (!budget) break;
        const probe = { x: p.x, z: p.z, path: null as Point[] | null, pathIndex: 1 };
        const speed = this.playerSpeedFactor(p, now);
        let done = 0;
        for (const segment of segments) {
          const { from, until, goal } = segment;
          if (!budget || remaining <= 0 || from >= now) break;
          const end = Math.min(now, until, from + remaining);
          budget--;
          if (Math.hypot(goal.x - probe.x, goal.z - probe.z) <= SHORT_DIRECT_MOVE_RANGE &&
              this.pathfinder.lineOfSight(probe.x, probe.z, goal.x, goal.z)) {
            setPath(probe, [p, goal]);
            stepMover(probe, keyboardDistance(from, end, speed));
          }
          remaining -= end - from;
          if (end < until) {
            segment.from = end;
            break;
          }
          done++;
        }
        segments.splice(0, done);
        if (p.x !== probe.x || p.z !== probe.z) {
          p.x = probe.x; p.z = probe.z;
          this.afterMove(p);
        }
      }
      // 等待检查的时间不计入移动，未结算的片段也不能提前确认。
      if (segments.length || step.until > now) continue;
      this.keyboardSteps.delete(p);
      if (p.keyboardAt !== undefined) p.keyboardRemainingMs = remaining;
      else if (stopSeq !== undefined) {
        p.conn.send({ t: 'moveStopped', seq: stopSeq, time: now, x: p.x, z: p.z });
      }
    }
    return budget;
  }

  private processPathQueue(now: number): void {
    let directBudget = this.applyKeyboardSteps(now);
    for (const batch of this.completedPaths) {
      this.pathApply.add(performance.now() - batch.receivedAt);
      for (const result of batch.paths) {
        const p = this.pathOwner(result);
        if (!p) continue;
        const next = result.path?.[1];
        if (next && (p.x !== result.from.x || p.z !== result.from.z) && !this.pathfinder.lineOfSight(p.x, p.z, next.x, next.z)) {
          // 原路线已把角色带到墙另一侧。从当前位置重算，保持原命令的等待计时。
          this.retryPath(result);
        } else {
          p.pathJobSeq = null;
          if (result.path) { setPath(p, result.path); p.moving = p.path !== null; }
          this.moveWait.add(Math.max(0, now - p.requestedAt));
        }
      }
    }
    this.completedPaths.length = 0;
    const queue = this.pathQueue;
    if (queue.length === 0) return;
    this.pathQueue = [];
    let budget = MAX_PATHFINDS_PER_TICK;
    const threaded = this.compute?.hasPaths;
    let capacity = this.compute?.pathCapacity ?? 0;
    const jobs: PathJob[] = [];
    for (const p of queue) {
      // 已经离线的玩家直接丢掉。
      if (this.players.get(p.id) !== p) continue;
      const target = p.pendingTarget;
      if (!target) {
        p.queued = false;
        continue;
      }
      if (p.keyboardAt !== undefined) {
        // 旧路线的有效时间已经记入键盘路段，不能在等待新路线时再次推进。
        p.path = null;
        p.moving = false;
        if (p.keyboardAt > now || this.keyboardSteps.has(p) || !directBudget) {
          this.pathQueue.push(p);
          continue;
        }
      }
      const due = now - p.lastPathAt >= MOVE_MIN_INTERVAL_MS;
      // 按键改向可以在下一个模拟步替换直线路径。同一玩家只检查最后一个落点，
      // 隔墙、超距或检查额度用尽时仍按原间隔排队，不能借此增加 A* 次数。
      const short = !due && Math.hypot(target.x - p.x, target.z - p.z) <= SHORT_DIRECT_MOVE_RANGE;
      // 同一掉落旁有许多人重复点脚下时，这些停步不占其他人的直线或绕墙额度。
      let direct = target.x === p.x && target.z === p.z;
      if (!direct && directBudget > 0 && ((threaded && due) || short)) {
        directBudget--;
        direct = this.pathfinder.lineOfSight(p.x, p.z, target.x, target.z);
      }
      if ((!due && !direct) || (threaded ? !direct && capacity === 0 : budget === 0)) {
        this.stats.deferredPathfinds++;
        this.pathQueue.push(p);
        continue;
      }
      p.queued = false;
      p.pendingTarget = null;
      p.lastPathAt = now;
      this.stats.pathfinds++;
      if (threaded && !direct) {
        capacity--;
        this.pathDispatch.add(now - p.requestedAt);
        p.pathJobSeq = p.moveSeq;
        jobs.push({ id: p.id, seq: p.moveSeq, from: { x: p.x, z: p.z }, to: target });
        continue;
      }
      if (!threaded) budget--;
      const path = direct ? [{ x: p.x, z: p.z }, target] : this.pathfinder.findPath(p.x, p.z, target.x, target.z);
      this.moveWait.add(Math.max(0, now - p.requestedAt));
      // 找不到路时保持原来的移动。客户端预测用的是同一套规则。
      if (path) {
        setPath(p, path);
        p.moving = p.path !== null;
      }
    }
    if (jobs.length) this.compute!.submit(jobs, (batch, result) => {
      if (result) this.completedPaths.push({ paths: result, receivedAt: performance.now() });
      else for (const job of batch) this.retryPath(job);
    }, job => !!this.pathOwner(job));
  }

  private pathOwner(job: PathJob): Player | undefined {
    const p = this.players.get(job.id);
    return p && p.moveSeq === job.seq && p.pathJobSeq === job.seq && !p.dead && p.disconnectedUntil === null ? p : undefined;
  }

  private retryPath(job: PathJob): void {
    const p = this.players.get(job.id);
    if (!p || p.moveSeq !== job.seq || p.queued || p.dead || p.disconnectedUntil !== null) return;
    p.pathJobSeq = null;
    p.pendingTarget = job.to;
    p.queued = true;
    this.pathQueue.push(p);
  }

  // ---- 战斗 ----

  private updateBosses(now: number): void {
    const boss = this.boss;
    if (!boss || boss.dead || !boss.inWorld) return;
    const scale = this.dragonEnraged(now) ? ANCIENT_DRAGON.enrageMultiplier : 1;
    if (boss.bossCast && now >= boss.bossCast.resolvesAt) {
      this.resolveBossCast(boss, boss.bossCast, now, scale);
      boss.bossCast = null;
      boss.nextBossSkillAt = now + ANCIENT_DRAGON.skillIntervalMs;
      this.broadcastNear(boss.id, { t: 'bossCast', id: boss.id, cast: null });
    }
    const ready = !boss.bossCast && now >= boss.nextBossSkillAt;
    const { engaged, melee: target, breath } = this.bossTargets(boss, now, ready && boss.nextBossSkill === 'breath');
    if ((target?.id ?? 0) !== boss.targetId) {
      const previous = boss.targetId;
      boss.targetId = target?.id ?? 0;
      boss.threatSwitchAt = now;
      this.monsterTargetChanged(boss, previous);
    }
    if (!engaged) {
      if (this.dragonLastEngagedAt !== null && now - this.dragonLastEngagedAt >= ANCIENT_DRAGON.resetMs) {
        this.resetDragonFight(boss);
      }
      return;
    }
    this.dragonLastEngagedAt = now;
    if (ready && (boss.nextBossSkill === 'slam' || breath)) {
      // 吐息只在预警开始时决定朝向。之后玩家可以离开扇形。
      const aim = breath ?? target;
      const yaw = aim ? Math.atan2(aim.x - boss.x, aim.z - boss.z) : 0;
      const delay = boss.nextBossSkill === 'breath'
        ? ANCIENT_DRAGON.breath.warningMs
        : ANCIENT_DRAGON.slam.warningMs;
      boss.bossCast = { skill: boss.nextBossSkill, x: boss.x, z: boss.z, yaw, resolvesAt: now + delay };
      boss.nextBossSkill = boss.nextBossSkill === 'breath' ? 'slam' : 'breath';
      this.broadcastNear(boss.id, { t: 'bossCast', id: boss.id, cast: boss.bossCast });
      return;
    }
    if (!target || boss.bossCast || now < boss.nextAttackAt) return;
    boss.nextAttackAt = now + boss.attackIntervalMs;
    this.dealDamage(boss, target, Math.round(boss.attackDamage * scale), now);
  }

  /** 开战超过狂暴时间后伤害翻倍。 */
  private dragonEnraged(now: number): boolean {
    const status = this.dragon.status;
    return status.phase === 'alive' && status.enrageAt !== undefined && now >= status.enrageAt;
  }

  /** 巨龙挨打或出手都算交战：第一次交战开始狂暴计时。 */
  private engageDragon(now: number): void {
    if (!this.boss || this.boss.hp <= 0) return;
    if (this.dragon.engage(now)) this.broadcastAll({ t: 'bossStatus', status: this.dragon.status });
    this.dragonLastEngagedAt = now;
  }

  /** 是否维持交战、普攻击打谁、吐息朝哪里，分别按感知圈、近战范围和扇形射程判断。 */
  private bossTargets(boss: Monster, now: number, aimBreath: boolean) {
    const meleeIds: number[] = [];
    let nearest: Player | undefined, nearestMelee: Player | undefined, breath: Player | undefined;
    let nearestD = Infinity, meleeD = Infinity, breathD = Infinity, breathThreat = -1, hasThreat = false;
    for (const p of this.playersNear(boss)) {
      if (p.disconnectedUntil !== null || this.inSafeZone(p.x, p.z)) continue;
      const d = Math.hypot(p.x - boss.x, p.z - boss.z);
      if (d > boss.aggroRadius) continue;
      if (d < nearestD) { nearest = p; nearestD = d; }
      const entry = boss.threat.get(p.id);
      if (entry) hasThreat = true;
      if (d > boss.stopDistance && (!aimBreath || d > ANCIENT_DRAGON.breath.range)) continue;
      if (!this.pathfinder.lineOfSight(boss.x, boss.z, p.x, p.z)) continue;
      if (d <= boss.stopDistance) {
        if (d < meleeD) { nearestMelee = p; meleeD = d; }
        if (entry) meleeIds.push(p.id);
      }
      if (aimBreath) {
        const value = entry ? decayThreat(entry, now) : 0;
        // 有仇恨时平局按编号，所有人都没有仇恨时取最近者。
        if (!breath || value > breathThreat || (value === breathThreat &&
          (value > 0 ? p.id < breath.id : d < breathD))) {
          breath = p; breathThreat = value; breathD = d;
        }
      }
    }
    const meleeId = chooseThreatTarget(boss.threat, meleeIds, now, boss.targetId, boss.threatSwitchAt);
    const melee = meleeId ? this.players.get(meleeId) : nearestMelee;
    const initial = melee ?? (!hasThreat ? nearest : undefined);
    if (initial && !boss.threat.has(initial.id)) addThreat(boss.threat, initial.id, THREAT_INITIAL, now);
    return { engaged: !!nearest, melee, breath };
  }

  private resolveBossCast(boss: Monster, cast: NonNullable<Monster['bossCast']>, now: number, scale = 1): void {
    const damage = Math.round(dragonStats(boss.level)[cast.skill] * scale);
    for (const p of this.playersNear(boss)) {
      if (p.disconnectedUntil !== null || this.inSafeZone(p.x, p.z)) continue;
      const dx = p.x - cast.x, dz = p.z - cast.z;
      const distance = Math.hypot(dx, dz);
      if (cast.skill === 'slam') {
        if (distance <= ANCIENT_DRAGON.slam.radius) {
          this.dealDamage(boss, p, damage, now, undefined, {}, 'ground');
        }
        continue;
      }
      if (distance > ANCIENT_DRAGON.breath.range) continue;
      const angle = Math.atan2(dx, dz);
      const delta = Math.atan2(Math.sin(angle - cast.yaw), Math.cos(angle - cast.yaw));
      if (Math.abs(delta) <= ANCIENT_DRAGON.breath.halfAngle &&
        this.pathfinder.lineOfSight(cast.x, cast.z, p.x, p.z)) {
        this.dealDamage(boss, p, damage, now, undefined, {}, 'breath');
      }
    }
  }

  /** 只读已落库的装备快照，混穿的三个阈值分别缓存。 */
  private effectsFor(p: Player): SetEffects {
    let effects = this.setEffectCache.get(p.publishedEquipment);
    if (!effects) {
      effects = setEffects(p.publishedEquipment);
      this.setEffectCache.set(p.publishedEquipment, effects);
    }
    return effects;
  }

  private setActive(p: Player, key: ArmorSeriesId, pieces: 2 | 4 | 5): boolean {
    return hasSetEffect(this.effectsFor(p), key, pieces);
  }

  /** 曜龙觉醒时的法力折扣；PvP 只减 25%，切磋不享受。 */
  private mageManaCost(p: Player, skill: MageSpell, now: number, pvpTarget = false, duel = false): number {
    const base = SKILLS[skill].manaCost!;
    if (!this.setActive(p, 'sundrake', 5) || p.setRuntime.sundrakeUntil <= now) return base;
    const multiplier = duel ? 1 : pvpTarget ? SET_SUNDRAKE_PVP_COST_MULTIPLIER : SET_SUNDRAKE_COST_MULTIPLIER;
    return Math.max(1, Math.round(base * multiplier));
  }

  private sundrakeActive(p: Player, now: number): boolean {
    return this.setActive(p, 'sundrake', 5) && p.setRuntime.sundrakeUntil > now;
  }

  private spellCritChance(p: Player, now: number, pvpTarget: boolean, duel: boolean): number {
    const awakened = this.sundrakeActive(p, now) && !duel;
    return Math.min(AFFIX_CAPS.critRate,
      p.stats.critRate + p.stats.mage.spellCritRate + (awakened ? (pvpTarget ? SET_SUNDRAKE_PVP_CRIT_RATE : SET_SUNDRAKE_CRIT_RATE) : 0));
  }

  private spellCritDamage(p: Player): number {
    return Math.min(AFFIX_CAPS.critDamage, p.stats.critDamage + p.stats.mage.spellCritDamage);
  }

  /** 法术增伤按加算汇总，再统一乘到主伤害上。 */
  private spellPower(p: Player, skill: MageSpell, now: number, pvpTarget: boolean, duel: boolean): number {
    let power = p.stats.mage.spellPower;
    if (this.setActive(p, 'sundrake', 4) && p.hp > 0 && p.hp / p.maxHp < SET_SUNDRAKE_LOW_HP_THRESHOLD) {
      power += SET_SUNDRAKE_LOW_HP_BONUS;
    }
    if (this.sundrakeActive(p, now) && !duel) {
      power += pvpTarget ? SET_SUNDRAKE_PVP_SPELL_POWER : SET_SUNDRAKE_SPELL_POWER;
    }
    if (skill === 'arcaneBurst') power += p.stats.mage.burstPower;
    const staff = staffSpec(p.publishedEquipment);
    if (staff && now - p.staffStillSince >= staff.stillMs) {
      power += staff.stillSpellPower * (pvpTarget ? .6 : 1);
    }
    return Math.min(SET_SPELL_POWER_CAP, power);
  }

  /** 换装后清理已经不满足件数的临时状态，避免脱下一件后还保留护盾或龙血。 */
  private syncSetRuntime(p: Player, now: number): void {
    if (!this.setActive(p, 'oathkeeper', 4)) {
      p.setRuntime.oathShield = 0;
      p.setRuntime.oathShieldUntil = 0;
      p.setRuntime.nextOathShieldAt = Math.max(p.setRuntime.nextOathShieldAt, now + SET_OATH_SHIELD_INTERVAL_MS);
    }
    if (!this.setActive(p, 'oathkeeper', 5)) p.setRuntime.lastStandUntil = 0;
    if (!this.setActive(p, 'dragonspawn', 5)) p.setRuntime.dragonBloodUntil = 0;
    if (!this.setActive(p, 'sundrake', 5)) p.setRuntime.sundrakeUntil = 0;
    this.sendSetState(p, now);
  }

  private setFx(p: Player, pieces: 4 | 5, effect: SetFxKind, amount?: number, nearby = false): void {
    const source = this.effectsFor(p)[pieces];
    if (!source) return;
    const msg: Extract<ServerMsg, { t: 'setFx' }> = { t: 'setFx', id: p.id, set: source.id, effect,
      ...(amount === undefined ? {} : { amount }) };
    if (nearby) this.broadcastNear(p.id, msg);
    else p.conn.send(msg);
  }

  /** 脱下最后一件也要发送空状态，及时移除护盾和觉醒提示。 */
  private sendSetState(p: Player, now: number): void {
    const runtime = p.setRuntime, five = this.effectsFor(p)[5];
    const effects: { set: SetId; effect: SetFxKind; until: number }[] = [];
    if (five) {
      if (runtime.lastStandUntil > now) effects.push({ set: five.id, effect: 'lastStand', until: runtime.lastStandUntil });
      if (runtime.dragonBloodUntil > now) effects.push({ set: five.id, effect: 'dragonBlood', until: runtime.dragonBloodUntil });
      if (runtime.sundrakeUntil > now) effects.push({ set: five.id, effect: 'sundrake', until: runtime.sundrakeUntil });
    }
    if (effects.length || runtime.oathShield > 0) this.sentSetState.add(p);
    else if (!this.sentSetState.delete(p)) return;
    p.conn.send({ t: 'setState', id: p.id, ...(runtime.oathShield > 0 ? { shield: runtime.oathShield } : {}), effects });
  }

  private dragonBloodActive(p: Player, now: number): boolean {
    return this.setActive(p, 'dragonspawn', 5) && p.setRuntime.dragonBloodUntil > now;
  }

  private updateDragonBlood(p: Player, now: number): void {
    if (!this.setActive(p, 'dragonspawn', 5) || p.dead) return;
    if (p.setRuntime.dragonBloodUntil > now) return;
    if (p.setRuntime.dragonBloodReadyAt > now || p.hp <= 0 || p.hp / p.maxHp >= SET_DRAGON_BLOOD_THRESHOLD) return;
    // 切磋中的临时伤势不能触发龙血，即使受击者尚未选中对手或已取消选敌。
    if (this.duels.opponentId(p.id)) return;
    p.setRuntime.dragonBloodUntil = now + SET_DRAGON_BLOOD_MS;
    p.setRuntime.dragonBloodReadyAt = now + SET_DRAGON_BLOOD_COOLDOWN_MS;
    this.setFx(p, 5, 'dragonBlood', undefined, true);
    this.sendSetState(p, now);
  }

  /** 曜龙 5 件：受伤后仍存活且低于 35% 生命时进入觉醒；切磋不触发。 */
  private updateSundrake(p: Player, now: number): void {
    if (!this.setActive(p, 'sundrake', 5) || p.dead) return;
    if (p.setRuntime.sundrakeUntil > now) return;
    if (p.setRuntime.sundrakeReadyAt > now || p.hp <= 0 || p.hp / p.maxHp >= SET_SUNDRAKE_THRESHOLD) return;
    if (this.duels.pair(p.id, p.targetId, now) || this.duels.opponentId(p.id) !== 0) return;
    p.setRuntime.sundrakeUntil = now + SET_SUNDRAKE_MS;
    p.setRuntime.sundrakeReadyAt = now + SET_SUNDRAKE_COOLDOWN_MS;
    this.setFx(p, 5, 'sundrake', undefined, true);
    this.sendSetState(p, now);
  }

  /** 誓约护盾每 12 秒补充一次；已有护盾时不叠加，等它自然到期。 */
  private updateSetShield(p: Player, now: number): void {
    if (!this.setActive(p, 'oathkeeper', 4) || p.dead) return;
    const expired = p.setRuntime.oathShield > 0 && p.setRuntime.oathShieldUntil <= now;
    if (expired) {
      p.setRuntime.oathShield = 0;
      this.sendSetState(p, now);
    }
    if (now < p.setRuntime.nextOathShieldAt || p.setRuntime.oathShield > 0) return;
    p.setRuntime.oathShield = Math.max(1, Math.round(p.maxHp * SET_OATH_SHIELD_FRACTION));
    p.setRuntime.oathShieldUntil = now + SET_OATH_SHIELD_MS;
    p.setRuntime.nextOathShieldAt = now + SET_OATH_SHIELD_INTERVAL_MS;
    this.setFx(p, 4, 'oathShield', p.setRuntime.oathShield);
    this.sendSetState(p, now);
  }

  /** 套装护盾先吸收伤害，再走护甲和免死；返回剩余伤害。 */
  private absorbSetShield(target: Player, amount: number, now: number): number {
    const runtime = target.setRuntime;
    if (runtime.oathShieldUntil <= now) {
      runtime.oathShield = 0;
      return amount;
    }
    if (runtime.oathShield <= 0) return amount;
    const absorbed = Math.min(runtime.oathShield, amount);
    runtime.oathShield -= absorbed;
    if (absorbed > 0) this.sendSetState(target, now);
    return amount - absorbed;
  }

  /**
   * 玩家对目标的一次攻击判定。客户端负责把角色走到目标旁边，
   * 移动不阻断普通攻击；目标、距离、视线、冷却和技能硬直仍由服务器判定。
   */
  private playerAttack(p: Player, now: number): void {
    // 爆破已锁定地点，普通攻击清理失效目标不能取消读条；主动操作仍走各自的取消入口。
    if (p.mageCast) return;
    const target = this.attackTarget(p, p.targetId, now);
    if (!target) {
      this.rejectTarget(p, p.targetId);
      return;
    }
    if (this.evadingMonster(target)) {
      this.rejectTarget(p, target.id, 'evading');
      return;
    }
    if (p.motion || now < p.nextAttackAt) return;
    const pistol = isPistol(p.publishedEquipment);
    const staff = isStaff(p.publishedEquipment);
    if ((pistol || isPistol(p.equipment)) && (p.lootWrites || !this.canHandleFirearm(p, now)
      || p.firearm.rounds === 0 || p.firearm.reloadUntil !== null ||
      (target.kind === 'monster' && this.inSafeZone(p.x, p.z)))) return;
    const bow = isBow(p.publishedEquipment);
    if ((staff || bow) && p.lootWrites) return;
    if ((pistol || staff || bow) && target.kind === 'monster' && this.inSafeZone(p.x, p.z)) return;
    const reach = attackProfile(p.publishedEquipment, p.level).range + (target.kind === 'monster' ? target.combatRadius : 0);
    if (Math.hypot(target.x - p.x, target.z - p.z) > reach) return;
    if (!this.pathfinder.lineOfSight(p.x, p.z, target.x, target.z)) return;
    // 通过射程、视线与冷却校验才算出手，起身通知要先于命中或落空。
    this.interactions.endVillageRest(p);
    // 第三方出手先结束切磋，再施加本次破甲；结束时清理旧破甲不能吞掉外来攻击的效果。
    this.duels.beforeDamage(p, target, now);
    const pvpTarget = target.kind === 'player';
    const dragonBlood = this.dragonBloodActive(p, now);
    p.nextAttackAt = now + p.stats.interval *
      (p.battleFuryUntil > now ? BATTLE_FURY_INTERVAL_MULTIPLIER : 1) *
      (dragonBlood ? (pvpTarget ? 0.95 : SET_DRAGON_BLOOD_INTERVAL_MULTIPLIER) : 1);
    if (target.kind === 'monster') {
      const accuracy = attributeAccuracy(p.classId, p.activePoints);
      const chance = monsterHitPercent(accuracy, target.level,
        target.monsterKind === 'ancientDragon' ? 'dragon' : target.elite ? 'elite' : 'regular');
      // 出手消耗时间和弹药。重击、破甲及命中收益留到真正命中时才结算。
      if (chance < 100 && this.accuracyRandom() >= chance / 100) {
        p.lastCombatAt = now;
        this.setCombatStance(p, now + REGEN_DELAY_MS);
        if (pistol) this.spendRound(p, now);
        const dx = target.x - p.x, dz = target.z - p.z, distance = Math.hypot(dx, dz);
        this.broadcastMiss(p, p.nextAttackAt - now,
          distance ? { x: dx / distance, z: dz / distance } : { x: 0, z: 1 }, target.id);
        return;
      }
    }
    let damage = levelDamage(p.stats.damage, p.level);
    // 重击先消耗并广播状态，再发送 hit；必须把本次强化带到命中，不能让客户端猜。
    const skillFx: NonNullable<Extract<ServerMsg, { t: 'hit' }>['skillFx']> = {};
    if (p.battleFuryUntil > now) {
      skillFx.battleFury = true;
      damage = Math.max(1, Math.round(damage * BATTLE_FURY_DAMAGE_MULTIPLIER));
    }
    if (p.chargedStrikeUntil > now) {
      skillFx.chargedStrike = true;
      damage = Math.max(1, Math.round(damage * CHARGED_STRIKE_DAMAGE_MULTIPLIER));
      p.chargedStrikeUntil = 0;
      this.sendSkillState(p, now);
      this.broadcastEffects(p, now);
    }
    if ((p.armorBreakUntil ?? 0) > now && !pistol && !staff && !(target.kind === 'player' && (target.dodgeUntil ?? 0) > now) &&
      !this.jumpAvoids(target, now, 'melee')) {
      p.armorBreakUntil = undefined;
      target.brokenArmorUntil = now + ARMOR_BREAK_MS + (this.setActive(p, 'breaker', 4) ? 2_000 : 0);
      skillFx.armorBreak = true;
      this.sendSkillState(p, now); this.broadcastEffects(p, now); this.broadcastEffects(target, now);
    }
    const weapon = p.publishedEquipment.mainHand && ITEMS[p.publishedEquipment.mainHand].weapon;
    if (target.kind === 'monster' && (target.brokenArmorUntil ?? 0) > now && weapon?.brokenMonsterBonus) {
      damage = Math.max(1, Math.round(damage * (1 + weapon.brokenMonsterBonus)));
    }
    if ((target.brokenArmorUntil ?? 0) > now && this.setActive(p, 'breaker', 2)) {
      damage = Math.max(1, Math.round(damage * 1.08));
    }
    if (staff && p.moving) damage = Math.max(1, Math.round(damage * MOVING_STAFF_DAMAGE_MULTIPLIER));
    if (bow || pistol) damage = Math.max(1, Math.round(damage * rangerMultiplier(p, target, now, this.effectsFor(p))));
    // 暴击在所有加成之后结算，所以蓄力重击、战意爆发和破甲都能被暴击放大。
    const crit = this.critRandom() < p.stats.critRate;
    if (crit) {
      damage = Math.max(1, Math.round(damage * p.stats.critDamage));
      skillFx.crit = true;
    }
    if (pistol) this.spendRound(p, now);
    const hpBefore = target.hp;
    const landed = this.dealDamage(p, target, damage, now, (pistol || staff || bow) ? {
      origin: { x: p.x, z: p.z }, target: { x: target.x, z: target.z }, interval: p.nextAttackAt - now,
      ...(bow ? { bow: true as const } : staff ? { staff: true as const } : {}),
    } : undefined, skillFx, (pistol || staff || bow) ? 'ranged' : 'melee');
    if (landed === false) return;
    if (target.hp < hpBefore) this.spreadBreakerArmor(p, target, now);
  }

  /** 只在远程普攻实际扣血时调用。切磋制胜一击也要在恢复双方血量前结算。 */
  private rewardRangerHit(p: Player, now: number): void {
    setFocus(p, p.focus + (this.setActive(p, 'dragonfang', 4) ? 8 : 6));
    const hand = p.publishedEquipment.mainHand;
    if (!hand || !ITEMS[hand].sparkBonus) return;
    p.firearm.charge = Math.min(SPARK_MAX_STACKS, (p.firearm.charge ?? 0) + 1);
    p.firearm.chargeUntil = now + SPARK_LIFETIME_MS;
    this.sendFirearmState(p);
  }

  /** 空挥与命中共用冷却，手枪空射同样消耗弹药，但没有伤害或命中消息。 */
  private playerMissAttack(p: Player, now: number): void {
    if (p.motion || p.mageCast || now < p.nextAttackAt) return;
    const pistol = isPistol(p.publishedEquipment);
    const staff = isStaff(p.publishedEquipment);
    const dry = pistol && this.inSafeZone(p.x, p.z);
    if ((pistol || isPistol(p.equipment)) && (p.lootWrites || !this.canHandleFirearm(p, now)
      || (!dry && p.firearm.rounds === 0) || p.firearm.reloadUntil !== null)) return;
    const bow = isBow(p.publishedEquipment);
    if ((staff || bow) && p.lootWrites) return;
    const interval = p.stats.interval * (p.battleFuryUntil > now ? BATTLE_FURY_INTERVAL_MULTIPLIER : 1) *
      (this.dragonBloodActive(p, now) ? SET_DRAGON_BLOOD_INTERVAL_MULTIPLIER : 1);
    this.interactions.endVillageRest(p);
    p.nextAttackAt = now + interval;
    if (pistol && !dry) this.spendRound(p, now);
    this.broadcastMiss(p, interval, { ...p.attackDirection }, undefined, dry);
  }

  private broadcastMiss(p: Player, interval: number, direction: Point, targetId?: number, dry = false): void {
    const bow = isBow(p.publishedEquipment), staff = isStaff(p.publishedEquipment);
    this.broadcastNear(p.id, { t: 'attackMiss', id: p.id, direction, ...(targetId !== undefined && { targetId }),
      ...(bow || staff || isPistol(p.publishedEquipment) ? { shot: { interval,
        ...(bow ? { bow: true as const } : staff ? { staff: true as const } : {}), ...(dry ? { dry: true as const } : {}) } } : {}) });
  }

  private attackTarget(p: Player, targetId: number, now = this.clock): Character | undefined {
    const target = this.entities.get(targetId);
    if (!target || target.kind === 'drop' || target.dead) return undefined;
    if (target.kind === 'monster') return target.inWorld ? target : undefined;
    return this.canFightPlayer(p, target, now) ? target : undefined;
  }

  private canFightPlayer(attacker: Player, target: Player, now: number): boolean {
    if (!attacker.faction || !target.faction || attacker === target) return false;
    if (attacker.faction === target.faction) return !!this.duels.pair(attacker.id, target.id, now) &&
      !this.inSafeZone(attacker.x, attacker.z) && !this.inSafeZone(target.x, target.z);
    return villagePvpProblem(this.villages, attacker, target) === null;
  }

  /** 越过硬边界的怪物继续回家；边界内的返家怪可以受击并重新追敌。 */
  private evadingMonster(e: Entity | undefined): boolean {
    return e?.kind === 'monster' && e.ai === 'return' &&
      Math.hypot(e.x - e.homeX, e.z - e.homeZ) > MONSTER_LEASH_RADIUS;
  }

  // ---- 仇恨 ----

  /** 怪物的攻击目标变了：统计切换次数，并可靠通知能看到它的连接。 */
  private monsterTargetChanged(m: Monster, previousId: number): void {
    if (THREAT_ENABLED && previousId && m.targetId) this.stats.threatSwitches++;
    this.broadcastNear(m.id, { t: 'monsterTarget', id: m.id, targetId: m.targetId || null });
  }

  /** 给怪记一笔仇恨；玩家自己的仇恨符文乘在它产生的全部仇恨上。 */
  private addThreat(m: Monster, p: Player, amount: number, now: number): void {
    if (!THREAT_ENABLED || m.dead || !(amount > 0)) return;
    addThreat(m.threat, p.id, amount * CLASS_INFO[p.classId].threat * (1 + threatRuneBonus(p.equipmentAffixes)), now);
    this.stats.threatEntries++;
  }

  /** 职业和装备倍率只调整仇恨，不影响奖励贡献。 */
  private addDamageThreat(m: Monster, p: Player, damage: number, now: number,
    fx: { technique?: SkillId; repel?: true; spell?: MageSpell } = {}): void {
    const multiplier = fx.technique === 'holyShock' ? 1.5 : fx.spell === 'arcaneBurst' ? THREAT_MULTIPLIER_BLAST : 1;
    this.addThreat(m, p, damage * THREAT_PER_DAMAGE * multiplier * (this.setActive(p,'templar',4) ? 1.15 : 1), now);
  }

  /** 普攻、法术、反甲和套装追加命中共用一次实际扣血。经验与任务保留原有实体口径。 */
  private recordMonsterHit(m: Monster, p: Player, amount: number, now: number,
    fx: { technique?: SkillId; repel?: true; spell?: MageSpell } = {}): void {
    if (amount <= 0) return;
    // 濒死反甲在倒地清理之后结算，保留真实贡献，但不能让怪物重新锁定已倒地的人。
    const canProvoke = !p.dead && p.disconnectedUntil === null;
    if (canProvoke) this.addDamageThreat(m, p, amount, now, fx);
    if (m === this.boss) {
      this.engageDragon(now);
      this.dragon.hit(p.characterId, amount, now, onDragonChapter(p));
      return;
    }
    const previous = m.contributions.get(p.id);
    m.contributions.set(p.id, { damage: (previous?.damage ?? 0) + amount, lastAt: now });
    m.rewards?.hit(p.characterId, amount, now, { classId: p.classId });
    if (canProvoke) this.ai.onDamaged(m, p, now);
  }

  /** 有效治疗给正在交战的怪记仇恨：被治疗者正被这只怪攻击时高一档，其他低一档。 */
  private addHealThreat(healer: Player, healed: Player, amount: number, now: number): void {
    if (!THREAT_ENABLED || !(amount > 0) || healed.dead || healed.disconnectedUntil !== null ||
      this.inSafeZone(healed.x, healed.z)) return;
    // 治疗都是自己给自己用，只看视野内的怪；远处的怪够不着，也不会因为一口药换目标。
    const cell = this.aoi.cellOf(healed.id);
    if (cell === undefined) return;
    for (const c of this.aoi.neighbors(cell)) for (const id of this.aoi.idsIn(c)) {
      const m = this.monstersById.get(id);
      if (!m || m.dead || !m.inWorld) continue;
      if (m === this.boss ? this.dragonLastEngagedAt === null : m.ai !== 'chase') continue;
      const attacked = isAttackedBy(m, healed.id, now);
      if (!attacked && !m.threat.has(healed.id)) continue;
      if (Math.hypot(healed.x - m.x, healed.z - m.z) > (m === this.boss ? m.aggroRadius : MONSTER_LOSE_RADIUS)) continue;
      this.addThreat(m, healer, amount * (attacked ? HEAL_THREAT_RATIO_ATTACKED : HEAL_THREAT_RATIO_OTHER), now);
    }
  }

  /** 玩家死亡、离场或断线：把他从所有怪物的仇恨表里删掉。 */
  private forgetThreat(playerId: number): void {
    for (const m of this.monsters) if (m.threat.size || m.lastAttacked.size) forgetThreat(m, playerId);
  }

  /** 定期清掉已经失效的条目：玩家进安全区后，旧仇恨不能在他出来时重新生效。 */
  private pruneThreat(): void {
    const valid = (id: number): boolean => {
      const p = this.players.get(id);
      return !!p && !p.dead && p.disconnectedUntil === null && !this.inSafeZone(p.x, p.z);
    };
    for (const m of this.monsters) {
      if (!m.threat.size && !m.lastAttacked.size) continue;
      for (const id of m.threat.keys()) if (!valid(id)) forgetThreat(m, id);
      for (const id of m.lastAttacked.keys()) if (!valid(id)) m.lastAttacked.delete(id);
    }
  }

  /** 2 Hz。每轮按选中的怪物复用计算，巨龙危险度只针对它的普攻目标。 */
  private sendThreatStates(now: number): void {
    const start = performance.now();
    const summaries = new Map<number, ReturnType<typeof threatSummary>>();
    for (const p of this.players.values()) {
      if (p.dead || p.disconnectedUntil !== null || !p.targetId) continue;
      const m = this.monstersById.get(p.targetId);
      if (!m || m.dead || !m.inWorld || !m.threat.size || !m.targetId || !this.near(p, m)) continue;
      let summary = summaries.get(m.id);
      if (!summary) {
        summary = threatSummary(m, now, id => {
          const other = this.players.get(id);
          if (!other || other.dead || other.disconnectedUntil !== null || this.inSafeZone(other.x, other.z)) return false;
          const distance = Math.hypot(other.x - m.x, other.z - m.z);
          if (m !== this.boss) return distance <= MONSTER_LOSE_RADIUS;
          return distance <= m.stopDistance && this.pathfinder.lineOfSight(m.x, m.z, other.x, other.z);
        });
        summaries.set(m.id, summary);
      }
      p.conn.send({ t: 'threatState', id: m.id, targetId: m.targetId,
        top: summary.top, tauntUntil: summary.tauntUntil, you: summary.own(p.id) });
      this.stats.threatSyncRecipients++;
    }
    this.stats.threatSyncRounds++;
    this.stats.threatSyncMonsters += summaries.size;
    this.stats.threatSyncMs = performance.now() - start;
    this.stats.threatSyncMaxMs = Math.max(this.stats.threatSyncMs, this.stats.threatSyncMaxMs);
  }

  /** 未命中返回 false，命中返回本次实际扣血量（含 0），在切磋恢复血量前结算。 */
  private dealDamage(attacker: Character, target: Character, amount: number, now: number,
    shot?: Extract<ServerMsg, { t: 'hit' }>['shot'],
    skillFx: NonNullable<Extract<ServerMsg, { t: 'hit' }>['skillFx']> = {},
    damageKind: 'melee' | 'ranged' | 'ground' | 'breath' = 'melee'): number | false {
    if (target.dead) return false;
    // 在扣盾、挂负面状态和打断交互之前复查，范围伤害也不能绕过本村庇护。
    if (attacker.kind === 'player' && target.kind === 'player' && !this.canFightPlayer(attacker, target, now)) return false;
    const duel = this.duels.beforeDamage(attacker, target, now);
    // 失效的友方攻击不能在取消单挑后继续结算。
    if (!duel && attacker.kind === 'player' && target.kind === 'player' && attacker.faction === target.faction) return false;
    if (attacker.kind === 'player') this.setCombatStance(attacker, now + REGEN_DELAY_MS);
    /** 减伤前的伤害，反甲按它结算。 */
    const raw = amount;
    /** 坚守状态要在击杀重置之前读出来，否则濒死一击的反甲会丢掉翻倍。 */
    const guarded = target.kind === 'player' && target.guardUntil > now;
    if (this.jumpAvoids(target, now, damageKind)) {
      if (!duel && attacker.kind === 'player' && target.kind === 'player') attacker.lastPvpAt = target.lastPvpAt = now;
      return false;
    }
    if (target.kind === 'player' && (target.dodgeUntil ?? 0) > now) {
      if (!duel && attacker.kind === 'player') attacker.lastPvpAt = target.lastPvpAt = now;
      return false;
    }
    if (target.kind === 'monster' && (target.brokenArmorUntil ?? 0) > now) amount = Math.round(amount * ARMOR_BREAK_MONSTER_MULTIPLIER);
    if (target.kind === 'player') {
      this.setCombatStance(target, now + REGEN_DELAY_MS);
      this.interactions.cancel(target);
      this.relics.cancel(target, '受到攻击，物资读条已中断。');
      target.rationsUntil = target.nextRationAt = undefined;
      // 已排除闪避、跳跃，按减伤前的定向普攻记录。护甲、护盾和免死不会惩罚前排。
      if (attacker.kind === 'monster' && damageKind === 'melee' && attacker.targetId === target.id) {
        attacker.rewards?.take(target.characterId, raw, now);
      }
      // 守桥誓约只挡首领/精锐的伤害，普通怪不触发。
      if (this.setActive(target, 'oathkeeper', 2) && attacker.kind === 'monster' &&
        (attacker === this.boss || attacker.elite)) amount = Math.max(1, Math.round(amount * .92));
      if (target.setRuntime.lastStandUntil > now) amount = Math.max(1, Math.round(amount * SET_LAST_STAND_DAMAGE_MULTIPLIER));
      if (attacker.kind === 'monster' && attacker.monsterKind === 'demon' && attacker.level >= 26 &&
          (target.fireResistUntil ?? 0) > now) amount = Math.max(1, Math.round(amount * .7));
      if (target.guardUntil > now) {
        amount = Math.max(1, Math.round(amount * GUARD_DAMAGE_MULTIPLIER));
        skillFx.guarded = true;
      }
      const s = target.profession;
      if ((s.guard ?? 0) > now) {
        amount = Math.max(1, Math.round(amount * .55));
        skillFx.guarded = true;
      }
      if ((s.survival ?? 0) > now) amount = Math.max(1, Math.round(amount * .5));
      if (attacker === this.boss && this.setActive(target,'dragonvow',2)) amount = Math.round(amount * .92);
      const aura = (target.classId === 'knight' && target.level >= 20) ||
        this.allies(target).some(m => m.classId === 'knight' && m.level >= 20);
      amount = armoredDamage(amount, target.stats.armor * (aura ? 1.08 : 1) * ((target.brokenArmorUntil ?? 0) > now ? ARMOR_BREAK_MULTIPLIER : 1));
      amount = this.protect(target, this.absorbSetShield(target, amount, now), attacker.kind === 'player', now);
    }
    if (target.kind === 'player' && target.shieldUntil > now && target.shieldAmount > 0) {
      const absorbed = Math.min(amount, target.shieldAmount);
      target.shieldAmount -= absorbed; amount -= absorbed; skillFx.absorbed = absorbed;
      this.stats.shieldAbsorbed += absorbed;
      this.broadcastEffects(target, now);
    }
    if (target.kind === 'player' && target.classId === 'knight' && target.level >= 25 && !duel &&
        !this.duels.opponentId(target.id) && attacker.kind === 'monster' && amount >= target.hp && now >= (target.profession.survivalReady ?? 0)) {
      target.profession.survivalReady = now + 90000;
      target.profession.survival = now + 2000;
      amount = target.hp - 1;
    }
    // 两种护盾都先吸收，余下仍致命时才触发不屈誓约或月幕回生。
    if (target.kind === 'player' && this.setActive(target, 'moonveil', 5) && !duel &&
      this.duels.opponentId(target.id) === 0 && attacker.kind === 'monster' && amount >= target.hp &&
      target.mana >= SET_MOON_REVIVE_MANA && now >= target.setRuntime.moonReviveReadyAt) {
      const before = target.hp;
      target.hp = Math.max(1, Math.round(target.maxHp * SET_MOON_REVIVE_HEAL_FRACTION));
      target.mana -= SET_MOON_REVIVE_MANA;
      target.setRuntime.moonReviveReadyAt = now + SET_MOON_REVIVE_COOLDOWN_MS;
      target.lastCombatAt = now;
      this.sendMana(target);
      this.broadcastNear(target.id, { t: 'heal', id: target.id, amount: target.hp - before });
      this.setFx(target, 5, 'moonRevive', target.hp - before, true);
      this.sendSetState(target, now);
      return 0;
    }
    if (target.kind === 'player' && this.setActive(target, 'oathkeeper', 5) && !duel &&
      attacker.kind === 'monster' && amount >= target.hp && now >= target.setRuntime.lastStandReadyAt) {
      const before = target.hp;
      target.hp = Math.max(1, Math.round(target.maxHp * SET_LAST_STAND_HEAL_FRACTION));
      target.setRuntime.lastStandUntil = now + SET_LAST_STAND_DURATION_MS;
      target.setRuntime.lastStandReadyAt = now + SET_LAST_STAND_COOLDOWN_MS;
      target.lastCombatAt = now;
      this.broadcastNear(target.id, { t: 'heal', id: target.id, amount: target.hp - before });
      this.setFx(target, 5, 'lastStand', target.hp - before, true);
      this.sendSetState(target, now);
      return 0;
    }
    const defeated = duel && amount >= target.hp - 1;
    amount = Math.min(duel ? Math.max(0, target.hp - 1) : target.hp, amount);
    target.hp = Math.max(0, target.hp - amount);
    if (amount > 0 && shot && attacker.kind === 'player' && attacker.classId === 'archer') {
      this.rewardRangerHit(attacker, now);
    }
    if (target.kind === 'player' && amount > 0 && !duel) this.updateSundrake(target, now);
    this.stats.hits++;
    if (attacker.kind === 'player') attacker.lastCombatAt = now;
    if (attacker === this.boss) this.engageDragon(now);
    if (target.kind === 'player') target.lastCombatAt = now;
    if (attacker.kind === 'player' && target.kind === 'player') {
      if (!duel) {
        attacker.lastPvpAt = target.lastPvpAt = now;
        this.military.hit(attacker, target, amount, now);
      }
      target.lastAttacker = attacker.id;
      target.attackedAt = now;
      this.pinPlayer(target, attacker);
    }

    this.broadcastNear(target.id, { t: 'hit', from: attacker.id, to: target.id, damage: amount,
      ...(shot ? { shot } : {}), ...(Object.keys(skillFx).length ? { skillFx } : {}) });

    // hit 会在拥堵时丢弃，选敌不能依赖它。这里只提示本人，不代替客户端选敌或追击。
    if (attacker.kind === 'monster' && target.kind === 'player' && amount > 0 && target.hp > 0 &&
      target.disconnectedUntil === null && !target.targetId && !target.moving && !target.path &&
      !target.pendingTarget && target.pathJobSeq === null && !this.inSafeZone(target.x, target.z)) {
      target.conn.send({ t: 'retaliationHint', from: attacker.id, time: now, targetSeq: target.targetSeq ?? 0 });
    }

    if (target.kind === 'monster' && attacker.kind === 'player') {
      this.recordMonsterHit(target, attacker, amount, now, skillFx);
    } else if (attacker.kind === 'monster' && target.kind === 'player') {
      // 命中就记时刻，治疗仇恨靠它判断「正被这只怪攻击」。
      attacker.lastAttacked.set(target.id, now);
    }
    // 吸血：按实际造成的伤害回血，PvP 减半，单次不超过最大生命的 4%。
    if (attacker.kind === 'player' && amount > 0) {
      const s = attacker.profession;
      if (attacker.classId === 'adventurer' && attacker.level >= 20 && (target.brokenArmorUntil ?? 0) > now && (s.pursuitReady ?? 0) <= now) {
        s.pursuit = now + 3000;
        s.pursuitReady = now + 8000;
        this.broadcastEffects(attacker, now);
      }
      const blood = attacker.classId === 'adventurer' && attacker.level >= 25 && attacker.hp < attacker.maxHp * .4 ? .05 : 0;
      const rate = Math.min(AFFIX_CAPS.lifesteal, attacker.stats.lifesteal + blood) + (this.dragonBloodActive(attacker, now) ? SET_DRAGON_BLOOD_LIFESTEAL : 0);
      let heal = lifestealHeal(amount, rate, attacker.maxHp, target.kind === 'player');
      if (attacker.spellLifestealBudget !== undefined) {
        heal = Math.min(heal, attacker.spellLifestealBudget); attacker.spellLifestealBudget -= heal;
      }
      if (heal > 0) {
        const before = attacker.hp;
        attacker.hp = Math.min(attacker.maxHp, attacker.hp + heal);
        if (target.kind === 'monster') this.addHealThreat(attacker, attacker, attacker.hp - before, now);
        this.broadcastNear(attacker.id, { t: 'heal', id: attacker.id, amount: heal, source: 'lifesteal' });
      }
    }
    if (!duel && target.hp === 0) this.kill(target, attacker, now);
    // 反甲只对可交战的近战目标生效；反弹伤害不会递归触发吸血和反甲。
    if (target.kind === 'player' && damageKind === 'melee' && attacker !== target &&
      (attacker.kind !== 'player' || this.canFightPlayer(target, attacker, now))) {
      let thornsRate = target.stats.thorns;
      if (this.dragonBloodActive(target, now)) thornsRate *= attacker.kind === 'player' ? 1.5 : SET_DRAGON_BLOOD_THORNS_MULTIPLIER;
      const reflect = thornsDamage(raw, thornsRate, target.maxHp, guarded, attacker.kind === 'player');
      if (reflect > 0) {
        attacker.brokenArmorUntil = now + THORNS_ARMOR_BREAK_MS + (this.setActive(target, 'dragonspawn', 4) ? 1_000 : 0);
        this.broadcastEffects(attacker, now);
        this.applyReflectedDamage(attacker, reflect, now, target);
      }
    }
    // 反甲仍属于这次切磋：先结算反弹，再结束单挑，避免获胜一击把反伤变成真实 PvP 伤害。
    if (duel && defeated && attacker.kind === 'player' && target.kind === 'player' &&
        this.duels.pair(attacker.id, target.id, now)) this.duels.defeated(attacker, target, now);
    return amount;
  }

  /** 反甲反弹：直接扣血并广播，不走 dealDamage，因此不递归，也不会触发吸血与反甲。 */
  private applyReflectedDamage(attacker: Character, amount: number, now: number, source: Player): void {
    if (attacker.dead || amount <= 0) return;
    if (attacker.kind === 'player' && !this.canFightPlayer(source, attacker, now)) return;
    // 切磋中同样只打到剩 1 点血，由单挑判定胜负而不是真的击杀。
    const duel = attacker.kind === 'player' && this.duels.pair(attacker.id, source.id, now);
    let absorbed = 0;
    if (attacker.kind === 'player') amount = this.absorbSetShield(attacker, amount, now);
    if (attacker.kind === 'player' && attacker.shieldUntil > now && attacker.shieldAmount > 0) {
      absorbed = Math.min(amount, attacker.shieldAmount); attacker.shieldAmount -= absorbed; amount -= absorbed;
      this.stats.shieldAbsorbed += absorbed; this.broadcastEffects(attacker, now);
    }
    const defeated = duel && amount >= attacker.hp - 1;
    const dealt = Math.min(duel ? Math.max(0, attacker.hp - 1) : attacker.hp, amount);
    attacker.hp = Math.max(0, attacker.hp - dealt);
    if (attacker.kind === 'player' && dealt > 0 && !duel) this.updateSundrake(attacker, now);
    this.stats.hits++;
    if (attacker.kind === 'player') attacker.lastCombatAt = now;
    if (source.kind === 'player') source.lastCombatAt = now;
    if (attacker.kind === 'player' && source.kind === 'player') {
      if (!duel) {
        attacker.lastPvpAt = source.lastPvpAt = now;
        this.military.hit(source, attacker, dealt, now);
      }
      attacker.lastAttacker = source.id;
      attacker.attackedAt = now;
      this.pinPlayer(attacker, source);
    }
    this.broadcastNear(attacker.id, { t: 'hit', from: source.id, to: attacker.id, damage: dealt, skillFx: { thorns: true, ...(absorbed ? { absorbed } : {}) } });
    if (attacker.kind === 'monster') {
      this.recordMonsterHit(attacker, source, dealt, now);
    }
    if (duel && attacker.kind === 'player') {
      if (defeated) this.duels.defeated(source, attacker, now);
    } else if (attacker.hp === 0) this.kill(attacker, source, now);
  }

  /** 套装追加伤害：不走 dealDamage，避免再次触发吸血、反甲、词条和套装本身。 */
  private applySetDamage(attacker: Player, target: Character, amount: number, now: number, effect: SetFxKind): number {
    if (target.dead || amount <= 0) return 0;
    if (target.kind === 'player' && !this.canFightPlayer(attacker, target, now)) return 0;
    const duel = this.duels.pair(attacker.id, target.id, now);
    if (!duel && target.kind === 'player' && attacker.faction === target.faction) return 0;
    this.setCombatStance(attacker, now + REGEN_DELAY_MS);
    if (target.kind === 'player') {
      this.setCombatStance(target, now + REGEN_DELAY_MS);
      amount = this.protect(target, this.absorbSetShield(target, amount, now), attacker.kind === 'player', now);
      if (target.shieldUntil > now && target.shieldAmount > 0) {
        const absorbed = Math.min(amount, target.shieldAmount);
        target.shieldAmount -= absorbed;
        amount -= absorbed;
        this.stats.shieldAbsorbed += absorbed;
        this.broadcastEffects(target, now);
      }
    }
    const defeated = Boolean(duel) && amount >= target.hp - 1;
    const dealt = Math.min(duel ? Math.max(0, target.hp - 1) : target.hp, amount);
    if (dealt <= 0) return 0;
    target.hp = Math.max(0, target.hp - dealt);
    if (target.kind === 'player' && !duel) this.updateSundrake(target, now);
    this.stats.hits++;
    attacker.lastCombatAt = now;
    if (target.kind === 'player') {
      target.lastCombatAt = now;
      if (!duel) {
        attacker.lastPvpAt = target.lastPvpAt = now;
        this.military.hit(attacker, target, dealt, now);
      }
      target.lastAttacker = attacker.id;
      target.attackedAt = now;
      this.pinPlayer(target, attacker);
    }
    this.broadcastNear(target.id, { t: 'hit', from: attacker.id, to: target.id, damage: dealt,
      skillFx: { set: effect } });
    if (target.kind === 'monster') {
      this.recordMonsterHit(target, attacker, dealt, now);
    }
    if (duel && defeated && attacker.kind === 'player' && target.kind === 'player') this.duels.defeated(attacker, target, now);
    else if (target.hp === 0) this.kill(target, attacker, now);
    return dealt;
  }

  /** 碎甲连锁把破甲扩散给 4 米内另一个敌人；切磋中不扩散。 */
  private spreadBreakerArmor(p: Player, target: Character, now: number): void {
    if (!this.setActive(p, 'breaker', 5) || this.duels.pair(p.id, target.id, now)) return;
    if ((target.brokenArmorUntil ?? 0) <= now || now < p.setRuntime.breakerSpreadReadyAt) return;
    if (this.setRandom() >= SET_BREAKER_SPREAD_CHANCE) return;
    let other: Monster | undefined;
    let nearest = SET_BREAKER_SPREAD_RADIUS;
    for (const entity of this.entities.values()) {
      if (entity.kind !== 'monster' || entity === target || entity.dead || !entity.inWorld) continue;
      const distance = Math.hypot(entity.x - target.x, entity.z - target.z);
      if (distance > nearest || !this.pathfinder.lineOfSight(target.x, target.z, entity.x, entity.z)) continue;
      other = entity;
      nearest = distance;
    }
    if (!other) return;
    other.brokenArmorUntil = now + SET_BREAKER_SPREAD_MS;
    p.setRuntime.breakerSpreadReadyAt = now + SET_BREAKER_SPREAD_COOLDOWN_MS;
    this.broadcastEffects(other, now);
    this.setFx(p, 5, 'breakerSpread', undefined, true);
  }


  private jumpAvoids(target: Character, now: number, damageKind: 'melee' | 'ranged' | 'ground' | 'breath'): boolean {
    return target.kind === 'player' && target.motion?.skill === 'jump' &&
      now >= target.motion.start + JUMP_AIRBORNE_FROM_MS && now < target.motion.start + JUMP_AIRBORNE_UNTIL_MS &&
      (damageKind === 'melee' || damageKind === 'ground');
  }

  private kill(e: Character, attacker: Character, now: number): void {
    this.duels.interrupt(e.id, 'interrupted', now);
    e.hp = 0;
    e.motion = undefined; e.brokenArmorUntil = undefined;
    e.dead = true;
    e.path = null;
    e.moving = false;
    e.frostUntil = e.stunnedUntil = undefined;
    if (e.kind === 'player') {
      this.cancelCast(e.id, now);
      // 清除持续效果与未完成的攻击，倒地不能重置被动技能的冷却。
      const { survivalReady, pursuitReady } = e.profession;
      e.profession = { survivalReady, pursuitReady };
      e.shieldUntil = e.shieldAmount = 0;
    }
    if (e.kind === 'player') {
      this.setCombatStance(e, undefined);
      this.setPlayerTarget(e, 0);
      e.repelUntil = e.armorBreakUntil = e.dodgeUntil = undefined;
      e.rationsUntil = e.nextRationAt = e.fireResistUntil = undefined;
      e.firearm.rounds = 0;
      e.firearm.charge = 0;
      e.firearm.chargeUntil = null;
      e.staffStillSince = now;
      this.cancelReload(e);
      this.sendFirearmState(e);
      this.stopPlayer(e);
      e.respawnAt = now + PLAYER_RESPAWN_MS;
      e.chargedStrikeUntil = e.guardUntil = e.battleFuryUntil = 0;
      e.setRuntime = {
        breakerSpreadReadyAt: 0, oathShield: 0, oathShieldUntil: 0, nextOathShieldAt: now + SET_OATH_SHIELD_INTERVAL_MS,
        lastStandUntil: 0, lastStandReadyAt: 0, dragonBloodUntil: 0, dragonBloodReadyAt: 0,
        moonReviveReadyAt: 0, sundrakeUntil: 0, sundrakeReadyAt: 0,
      };
      this.sendSetState(e, now);
      this.broadcastEffects(e, now);
      this.relics.lose(e);
      e.diedInPvp = attacker.kind === 'player';
      if (e.disconnectedUntil !== null) {
        e.disconnectedUntil = this.relics.hasOrAcquiring(e) ? Math.max(e.disconnectedUntil, e.respawnAt) : e.respawnAt;
      }
      if (attacker.kind === 'player') this.dropPlayerLoot(e, attacker.characterId, now);
      this.forgetThreat(e.id);
    } else {
      // 死亡立即清除战斗仇恨，结算只读独立的奖励贡献。
      this.ai.onDeath(e, now);
      if (e.bossCast) this.broadcastNear(e.id, { t: 'bossCast', id: e.id, cast: null });
      e.bossCast = null;
      if (this.relics.guardDied(e.id)) { e.contributions.clear(); return; }
      if (e.monsterKind === 'ancientDragon') {
        this.settleDragon(e, now);
      } else {
        this.rewardRegularMonster(e, now);
        this.dropLoot(e, now);
        e.rewards?.clear();
        e.contributions.clear();
      }
    }
  }

  /**
   * 玩家在出生点满血复活。
   * 用“离开再进入”实现：周围的人和玩家自己都按普通的 leave、enter 处理，不需要专门的传送消息。
   */
  private respawn(p: Player, now: number): void {
    this.military.respawn(p, now);
    p.focus = 100;
    p.mana = maxMana(p.classId, p.level, p.activePoints); this.sendMana(p);
    this.removeFromView(p, true);
    const pos = this.randomSpawn(p.faction);
    p.x = pos.x;
    p.z = pos.z;
    p.hp = p.maxHp;
    p.dead = false;
    p.diedInPvp = false;
    p.lastCombatAt = now;
    p.lastPvpAt = -Infinity;
    p.lastAttacker = 0;
    p.enteredWorldAt = now;
    p.setRuntime.nextOathShieldAt = now + SET_OATH_SHIELD_INTERVAL_MS;
    this.addToView(p);
    this.sendSetState(p, now);
  }

  private rewardRegularMonster(monster: Monster, now: number): void {
    let killer: Player | undefined, killerDamage = 0;
    const credited = new Set<number>();
    // 途中恢复的血量可能被再次打掉。按全场实际伤害分摊同一份经验，保留超时者的分母份额。
    let totalDamage = 0;
    for (const contribution of monster.contributions.values()) totalDamage += contribution.damage;
    const xpBasis = Math.max(monster.maxHp, totalDamage);
    for (const [id, contribution] of monster.contributions) {
      if (now - contribution.lastAt > MONSTER_CONTRIBUTION_WINDOW_MS) continue;
      const p = this.players.get(id);
      if (!p) continue;
      if (contribution.damage > killerDamage) { killerDamage = contribution.damage; killer = p; }
      const milli = monsterXpMilli(monster.level, !!monster.elite, p.level,
        contribution.damage / xpBasis, this.partyXpBonus(p));
      if (milli > 0 && p.xp < MAX_TOTAL_XP) {
        this.growth.xp(p, monster.elite ? 'elite' : 'monster',
          Math.min(milli, (MAX_TOTAL_XP - p.xp) * XP_SCALE - p.quests.xpRemainder));
        const sum = p.quests.xpRemainder + milli;
        p.quests.xpRemainder = sum % XP_SCALE;
        if (sum >= XP_SCALE) this.awardXp(p, Math.floor(sum / XP_SCALE));
        else this.checkpoint(p);
      }
      if (contribution.damage >= monster.maxHp * MONSTER_QUEST_CREDIT_RATIO) {
        this.creditMonsterQuest(p, monster.monsterKind as RegularMonsterKind, monster.level, { elite: monster.elite === true });
        credited.add(p.characterId);
      }
    }
    // 击杀者的队伍共享周悬赏击杀；委托击杀要求队友至少造成过 1 点伤害。
    if (killer) for (const mate of this.parties.members(killer.characterId)) {
      if (mate === killer || credited.has(mate.characterId) || mate.dead || mate.trialId !== undefined) continue;
      if (Math.hypot(mate.x - monster.x, mate.z - monster.z) > PARTY_SHARE_RADIUS) continue;
      if (!this.parties.shareReady(killer.characterId, mate.characterId, now)) continue;
      const damage = monster.contributions.get(mate.id)?.damage ?? 0;
      this.creditMonsterQuest(mate, monster.monsterKind as RegularMonsterKind, monster.level,
        damage >= 1 ? { contract: true, story: false, elite: monster.elite === true } : { contract: false, story: false, elite: monster.elite === true });
    }
  }

  /** 附近每名队友 +5%，最多 +15%；只给实际造成伤害的人。 */
  private partyXpBonus(p: Player): number {
    let count = 0;
    for (const mate of this.parties.members(p.characterId)) {
      if (mate === p || mate.dead || mate.trialId !== undefined) continue;
      if (Math.hypot(mate.x - p.x, mate.z - p.z) <= PARTY_SHARE_RADIUS) count++;
    }
    return Math.min(PARTY_XP_BONUS_MAX, count * PARTY_XP_BONUS);
  }

  private settleDragon(boss: Monster, now: number): void {
    const defeatedAt = this.wallClock();
    const battle = this.dragon.finish(now, this.lootRandom, characterId => {
      const p = this.characters.get(characterId);
      return p && onDragonChapter(p);
    }, defeatedAt, (id, departed) => {
      const actor = this.characters.get(id) ?? departed;
      return actor ? this.military.ledger.reserve(actor, 'dragon', defeatedAt) : [];
    });
    battle.ownerCharacterId = this.lootOwner(this.lootCandidates(battle.candidates, [battle.equipment]),
      this.ownerPartyMode(battle.contributors));
    battle.drop = this.dragonEquipmentStack(boss, battle);
    battle.mageDrop = this.dragonMageWeaponStack(boss, battle);
    for (const drop of [battle.drop, battle.mageDrop]) {
      const owner = drop && this.characters.get(drop.ownerId);
      if (owner && drop) this.growth.produced(owner, 'dragon', drop.item, drop.count);
    }
    this.broadcastAll({ t: 'bossStatus', status: this.dragon.status });
    this.dragon.remember(battle.rewards);
    // 固定钟点刷新：击败后不再单独计时，等下一个刷新钟点。
    boss.respawnAt = Infinity;
    let settled = false;
    const confirm = (settledAt: number | null): void => {
      if (settled) return;
      settled = true;
      const nextSpawnAt = this.dragonNextSpawnAt > 0
        ? this.dragonNextSpawnAt : this.toWorldTime(nextDragonSpawnAt(this.wallClock()));
      this.dragon.confirm(battle.encounter, nextSpawnAt);
      if (battle.military) this.military.confirm(battle.military);
      this.broadcastAll({ t: 'bossStatus', status: this.dragon.status });
      this.dropDragonEquipment(battle, settledAt);
      this.dropDragonMageWeapon(battle, settledAt);
    };
    if (this.persistence) {
      if (!this.persistence.settleDragon) throw new Error('存档缺少巨龙结算接口');
      this.persistence.settleDragon(battle, confirm);
    } else confirm(now);

    // 整场记录已在队首。随后的 PvP 死亡从更新后的背包扣除，发送与存档都遵循同一顺序。
    for (const reward of battle.rewards) {
      const p = this.characters.get(reward.characterId);
      if (p) this.grantDragonReward(p, reward, now);
    }
  }

  private topDamage(battle: DragonBattle): { characterId: number; damage: number } {
    return battle.candidates.reduce((best, entry) => entry.damage > best.damage ? entry : best);
  }

  /** 巨龙装备与场次共用一笔事务；同一份冻结数据用于落库和内存发布。 */
  private dragonEquipmentStack(boss: Monster, battle: DragonBattle): LootStack {
    const owner = battle.ownerCharacterId;
    return {
      // 全员拾取用候选中伤害最高者的编号落库，落地即对名单内的人公开。
      ownerId: owner ?? this.topDamage(battle).characterId,
      item: battle.equipment, count: 1, x: boss.x, z: boss.z,
      ...(battle.equipmentAffixes.length ? { affixes: [...battle.equipmentAffixes] } : {}),
      exclusiveMs: owner === null ? 0 : LOOT_RESERVE_MS,
      lifetimeMs: DROP_LIFETIME_MS,
      party: {
        eligibleIds: battle.candidates.map(entry => entry.characterId), publicMs: PARTY_LOOT_PRIORITY_MS,
        ...(owner === null ? {} : { reserved: { characterId: owner, reservedMs: LOOT_RESERVE_MS } }),
      },
    };
  }

  private dropDragonEquipment(battle: DragonBattle, settledAt: number | null): void {
    if (settledAt === null || !battle.drop || settledAt + DROP_LIFETIME_MS <= this.clock) return;
    const stack = battle.drop;
    this.restoreLoot({ ...stack, key: dragonDropKey(battle), settledAt,
      publicAt: settledAt + (stack.exclusiveMs ?? 0), expiresAt: settledAt + DROP_LIFETIME_MS });
  }

  /** 2% 单独判定；没有在线法师参与时不消耗随机数。结果必须在场次提交前冻结。 */
  private dragonMageWeaponStack(boss: Monster, battle: DragonBattle): LootStack | null {
    let mage: Player | undefined;
    let top = -1;
    for (const candidate of battle.contributors) {
      const p = this.characters.get(candidate.characterId);
      if (!p || p.dead || p.disconnectedUntil !== null || p.classId !== 'mage' || candidate.damage <= 0) continue;
      if (candidate.damage > top) { mage = p; top = candidate.damage; }
    }
    if (!mage) return null;
    const weapon = rollMageWeaponDrop(30, this.mageRandom, false, true);
    if (!weapon) return null;
    return { ownerId: mage.characterId, item: weapon, count: 1, x: boss.x, z: boss.z,
      exclusiveMs: 10_000, lifetimeMs: DROP_LIFETIME_MS,
      party: { eligibleIds: [mage.characterId], publicMs: 10_000,
        reserved: { characterId: mage.characterId, reservedMs: 10_000 } } };
  }

  private dropDragonMageWeapon(battle: DragonBattle, settledAt: number | null): void {
    if (settledAt === null || !battle.mageDrop || settledAt + DROP_LIFETIME_MS <= this.clock) return;
    const stack = battle.mageDrop;
    this.restoreLoot({ ...stack, key: dragonMageDropKey(battle), settledAt,
      publicAt: settledAt + 10_000, expiresAt: settledAt + DROP_LIFETIME_MS });
  }

  private grantPendingDragonRewards(p: Player, now: number): void {
    for (const reward of this.dragon.pending(p.characterId)) this.grantDragonReward(p, reward, now);
  }

  private grantDragonReward(p: Player, reward: DragonReward, now: number): void {
    // 断线滞留期间保留领奖凭据，原角色重连时可能仍在等上一次领取的回执。
    if (p.disconnectedUntil !== null || p.dragonClaims.has(reward)) return;
    p.dragonClaims.add(reward);
    const overflow: LootStack[] = [];
    const give = (item: ItemId, count: number, affixes?: readonly Affix[]): void => {
      if (count <= 0) return;
      this.growth.produced(p, 'dragon', item, count);
      const remaining = count - putInBag(p.bag, item, count, affixes);
      if (remaining > 0) overflow.push({ ownerId: p.characterId, item, count: remaining, x: p.x, z: p.z,
        ...(affixes?.length ? { affixes: [...affixes] } : {}),
        exclusiveMs: ANCIENT_DRAGON.reward.privateDropMs, lifetimeMs: ANCIENT_DRAGON.reward.privateDropMs });
    };
    this.addXp(p, reward.xp, 'dragon');
    give('gold', reward.gold);
    give('battle_sigil', reward.sigils);
    give('dragon_ember', reward.embers);
    for (const { item, count } of reward.items) give(item, count);
    if (reward.story && onDragonChapter(p)) p.quests.storyCount++;
    if (reward.equipment) give(reward.equipment, 1, reward.equipmentAffixes);
    // 军功已随击败场次结算。补领只处理个人奖励，旧版装备凭据不推进悬赏。
    const hasPersonalReward = reward.xp > 0 || reward.gold > 0 || reward.sigils > 0 ||
      reward.embers > 0 || reward.items.length > 0;
    this.transferLoot(p, { kind: 'dragon', worldKey: reward.worldKey, encounter: reward.encounter, stacks: overflow },
      now, (id, settledAt) => {
        overflow.forEach((stack, index) => this.restoreLoot({
          ...stack, key: lootKey(id, stack.item, index), settledAt, publicAt: settledAt + ANCIENT_DRAGON.reward.privateDropMs,
          expiresAt: settledAt + ANCIENT_DRAGON.reward.privateDropMs,
        }));
        this.dragon.claimed(reward);
        p.dragonClaims.delete(reward);
        if (hasPersonalReward && this.creditWeekly(p, 'dragon')) p.questUpdatePending = true;
        if (!p.dragonClaims.size) {
          this.publishLevel(p);
          this.sendProgression(p);
          this.sendQuests(p);
        }
      });
  }

  private creditMonsterQuest(p: Player, kind: RegularMonsterKind | 'ancientDragon', level = 0,
    options: { contract?: boolean; story?: boolean; elite?: boolean } = {}): void {
    let changed = false;
    if (options.story !== false) {
      const story = STORY_CHAPTERS[p.quests.storyChapter];
      if (story?.target === kind && p.quests.storyCount < story.count) {
        p.quests.storyCount++;
        changed = true;
      }
    }
    if (options.contract !== false) {
      const offers = questSnapshot(p.quests, p.characterId, p.level).offers;
      for (const progress of p.quests.active) {
        const offer = offers[progress.slot];
        if (offer?.kind === 'hunt' && offer.target === kind && level >= (offer.minLevel ?? 0) && progress.count < offer.required) {
          progress.count++;
          changed = true;
        }
      }
    }
    // 巨龙不计入普通讨伐；猎首进度在贡献奖励确认后才记。
    const weeklyChanged = kind === 'ancientDragon' ? false
      : this.creditWeekly(p, options.elite ? 'elite' : 'hunt', { target: kind });
    if (changed || weeklyChanged) {
      this.sendQuests(p);
      this.checkpoint(p);
    }
  }

  private addXp(p: Player, amount: number, source?: 'weekly' | 'dragon' | 'story' | 'contract'): boolean {
    if (amount <= 0 || p.xp >= MAX_TOTAL_XP) return false;
    if (source) this.growth.xp(p, source, Math.min(amount * XP_SCALE, (MAX_TOTAL_XP - p.xp) * XP_SCALE - p.quests.xpRemainder));
    const oldLevel = p.level;
    p.xp = Math.min(MAX_TOTAL_XP, p.xp + amount);
    if (p.xp === MAX_TOTAL_XP) p.quests.xpRemainder = 0;
    p.level = levelForXp(p.xp);
    if (p.level !== oldLevel) {
      const oldMax = p.maxHp;
      p.maxHp = playerMaxHp(p.level, p.classId, p.activePoints);
      p.stats = combatStats(p.publishedEquipment, p.publishedAffixes, p.publishedEnhance, p.classId, p.level);
      if (!p.dead) p.hp = Math.min(p.maxHp, p.hp + p.maxHp - oldMax);
      const activeSlots = new Set(p.quests.active.map((entry) => entry.slot));
      const refreshed: number[] = [];
      for (let slot = 0; slot < p.quests.contractLevels.length; slot++) {
        if (activeSlots.has(slot)) continue;
        refreshed.push(slot);
        p.quests.contractLevels[slot] = p.level;
        p.quests.contractRevisions[slot] = Math.min(
          MAX_CONTRACT_REVISION,
          p.quests.contractRevisions[slot] + 1,
        );
      }
      refreshContractBoard(p.quests, p.characterId, refreshed);
      refreshWeeklyBoard(p.quests.weekly, p.characterId, p.level);
    }
    return true;
  }

  private publishLevel(p: Player): void {
    if (p.level === p.publishedLevel || p.dragonClaims.size) return;
    p.publishedLevel = p.level;
    this.broadcastNear(p.id, { t: 'level', id: p.id, level: p.level, maxHp: p.maxHp });
    this.sendAttributes(p);
  }

  private awardXp(p: Player, amount: number, source?: 'story' | 'contract'): void {
    if (!this.addXp(p, amount, source)) return;
    if (p.level !== p.publishedLevel) {
      this.publishLevel(p);
      this.sendQuests(p);
    }
    this.sendProgression(p);
    this.checkpoint(p);
  }

  // ---- 掉落和拾取 ----

  /** 同职业队友中有人缺这件就保留。普通怪只考虑附近队友，试炼和精锐沿用冻结名单。 */
  private keepEquipment(item: ItemId, killer: Player, monster: Monster, eligibleIds?: number[]): boolean {
    const chance = duplicateSeriesChance(item);
    if (chance === 1) return true;
    const owns = (p: Player) => p.equipment[ITEMS[item].slot!] === item ||
      p.bag.slots.some(s => s?.item === item) || p.assets.bank.slots.some(s => s?.item === item);
    if (!owns(killer)) return true;
    for (const mate of this.parties.members(killer.characterId)) {
      if (mate === killer || mate.classId !== killer.classId || mate.dead || mate.disconnectedUntil !== null) continue;
      if (eligibleIds ? !eligibleIds.includes(mate.characterId) :
        mate.trialId !== undefined || Math.hypot(mate.x - monster.x, mate.z - monster.z) > PARTY_SHARE_RADIUS) continue;
      if (!owns(mate)) return true;
    }
    return this.duplicateRandom() < chance;
  }

  /** 怪物死后掉东西：金币必掉，药水和剑看运气。普通怪的掉落谁都能捡，先到先得。 */
  private dropLoot(m: Monster, now: number): void {
    let killerId = 0, killerDamage = 0;
    for (const [id, contribution] of m.contributions) {
      if (contribution.damage > killerDamage) { killerDamage = contribution.damage; killerId = id; }
    }
    let killer = this.players.get(killerId);
    let lootClass = killer?.classId;
    let eligibleIds: number[] | undefined;
    let contributors: { characterId: number; damage: number; score: number }[] = [];
    if (m.trialId !== undefined && killer) {
      eligibleIds = [killer.characterId];
      contributors = [{ characterId: killer.characterId, damage: killerDamage, score: killerDamage }];
    } else if (m.trialId === undefined && m.rewards && m.elite) {
      // 永久角色编号合并断线前后的贡献；最高伤害者的队友仍享有原有资格。
      const { active, total } = m.rewards.freeze(m.maxHp, now);
      let lead: Contribution | undefined;
      for (const c of active.values()) {
        contributors.push(c);
        if (!lead || c.damage > lead.damage) lead = c;
      }
      if (lead) {
        killer = this.characters.get(lead.characterId);
        lootClass = lead.classId ?? killer?.classId;
        eligibleIds = [...new Set([lead.characterId, ...this.parties.memberCharacterIds(lead.characterId),
          ...contributors.filter(c => c.score >= total * CONTRIBUTION_ELIGIBLE_RATIO).map(c => c.characterId)])];
      }
    }
    // 先按原有顺序把整批掉落定下来，再抽归属人：归属人必须和整批掉落一起确定。
    const batch: { item: ItemId; count: number; x: number; z: number }[] = [];
    const add = (item: ItemId, count: number, angle: number): void => {
      batch.push({ item, count, ...this.scatterPoint(m, angle) });
    };
    const gold = GOLD_DROP_MIN + Math.floor(this.lootRandom() * (GOLD_DROP_MAX - GOLD_DROP_MIN + 1));
    // 几样东西落在尸体周围不同的方向上，不会叠在一起。
    const angle = this.lootRandom() * Math.PI * 2;
    add('gold', gold, angle);
    if (this.lootRandom() < POTION_DROP_CHANCE) add('potion', 1, angle + Math.PI);
    // 青铜剑只从低等级怪物身上掉；随机数照读，高等级怪物只是永远不会命中。
    if (this.lootRandom() < SWORD_DROP_CHANCE && m.level <= SWORD_DROP_MAX_LEVEL) {
      add('sword', 1, angle + Math.PI / 2);
    }
    const nearFire = Object.values(this.questSites).some((site) => Math.hypot(site.x - m.x, site.z - m.z) <= FIRE_LOOT_RADIUS);
    const roll = this.lootRandom();
    const treasureChance = (nearFire ? FIRE_TREASURE_LOOT_ITEM_CHANCE : TREASURE_LOOT_ITEM_CHANCE) * TREASURE_LOOT.length;
    const pool = roll < treasureChance ? TREASURE_LOOT
      : roll < treasureChance + FIELD_LOOT_ITEM_CHANCE * FIELD_LOOT.length ? FIELD_LOOT : null;
    if (pool) add(pool[Math.floor(this.lootRandom() * pool.length)]!, 1, angle - Math.PI / 2);
    // 新掉落放在最后，保持原有随机数读取顺序，旧测试和既有掉落概率不变。
    if (this.lootRandom() < BATTLE_SIGIL_DROP_CHANCE) add('battle_sigil', 1, angle + Math.PI / 4);
    const material: ItemId | null = m.monsterKind === 'skullGhost' ? 'guard_bone'
      : m.monsterKind === 'demon' || m.level > 20 ? 'rift_crystal' : null;
    if (material && this.lootRandom() < (m.level > 20 ? 0.15 : 0.12)) add(material, 1, angle - Math.PI / 3);
    // 装备按怪物等级分档掉落，低等级怪物不会掉出高阶装备。
    const equipment = equipmentDrop(m.level, this.lootRandom, this.setRandom, lootClass);
    if (equipment) add(equipment, 1, angle + Math.PI / 6);
    if (this.lootRandom() < MAGE.manaDropChance) add(m.level >= 15 ? 'greater_mana_potion' : 'mana_potion', 1, angle + Math.PI / 5);
    // 新奖池只放在原有掉落之后，不改变已有随机数读取顺序。
    if (m.elite && m.level === 25 && this.lootRandom() < 0.015) {
      add(SCAVENGER_ITEMS[Math.floor(this.lootRandom() * SCAVENGER_ITEMS.length)]!, 1, angle + Math.PI / 3);
    }

    // 连散落位置也按原序抽完，剔除的重复件不能改变其他掉落或参与归属抽签。
    if (equipment && killer && !this.keepEquipment(equipment, killer, m, eligibleIds)) {
      this.growth.duplicateSkipped(killer);
      batch.splice(batch.findIndex(entry => entry.item === equipment), 1);
    }
    let reservedFor: { characterId: number; until: number } | undefined;
    if (eligibleIds) {
      const byId = new Map(contributors.map(c => [c.characterId, c]));
      const gear = batch.map(entry => entry.item).filter(item => ITEMS[item].slot);
      const candidates = eligibleIds.map(characterId => byId.get(characterId) ?? { characterId, damage: 0, score: 0 });
      const owner = this.lootOwner(this.lootCandidates(candidates, gear), this.ownerPartyMode(contributors));
      if (owner !== null) reservedFor = { characterId: owner, until: now + LOOT_RESERVE_MS };
    }
    // 归属沿用整批抽签。钢锭在原有奖池和归属结算完毕后才判定。
    const steel = militarySteelDrop(m.level, this.steelRandom);
    if (steel) batch.push({ item: 'military_steel', count: steel,
      ...this.scatterPoint(m, angle - Math.PI * .75, this.steelRandom) });
    for (const { item, count, x, z } of batch) {
      if (killer) this.growth.produced(killer, m.elite ? 'elite' : 'monster', item, count);
      this.spawnDrop(item, count, x, z, now, undefined, false, eligibleIds, reservedFor);
    }
    if (m.trialId === undefined && m.monsterKind !== 'ancientDragon') {
      const rune = rollWildRune(!!m.elite, this.runeRandom);
      if (rune) {
        const point = this.scatterPoint(m, angle + Math.PI * .75, this.runeRandom);
        this.spawnDrop(rune, 1, point.x, point.z, now, undefined, false, eligibleIds, reservedFor);
      }
    }
    // 法师武器只判定一次；没有在线法师贡献时完全不读随机数，普通掉落序列不受影响。
    let mage: Player | undefined;
    let mageDamage = -1;
    for (const [id, contribution] of m.contributions) {
      const p = this.players.get(id);
      if (!p || p.dead || p.disconnectedUntil !== null || p.classId !== 'mage' ||
        contribution.damage <= 0 || now - contribution.lastAt > MONSTER_CONTRIBUTION_WINDOW_MS) continue;
      if (contribution.damage > mageDamage) { mage = p; mageDamage = contribution.damage; }
    }
    if (mage) {
      const weapon = rollMageWeaponDrop(m.level, this.mageRandom, m.elite,
        m.monsterKind === 'ancientDragon');
      if (weapon) {
        this.growth.produced(mage, m.elite ? 'elite' : 'monster', weapon);
        const point = this.scatterPoint(m, angle - Math.PI / 4);
        this.spawnDrop(weapon, 1, point.x, point.z, now, undefined, false, undefined,
          { characterId: mage.characterId, until: now + 10_000 });
      }
    }
  }

  /** 按有效参战成员的贡献总分选队伍，仅决定分配模式。 */
  private ownerPartyMode(contributors: readonly { characterId: number; score: number }[]): LootMode | null {
    const sums = new Map<number, { partyId: number; score: number; member: number }>();
    for (const { characterId, score } of contributors) {
      const partyId = this.parties.partyOf(characterId)?.id;
      if (partyId === undefined || score <= 0) continue;
      const party = sums.get(partyId) ?? { partyId, score: 0, member: characterId };
      party.score += score;
      sums.set(partyId, party);
    }
    const id = lootOwnerParty([...sums.values()]);
    return id === null ? null : this.parties.lootModeOf(sums.get(id)!.member);
  }

  private lootOwner(candidates: readonly ScoredLootCandidate[], mode: LootMode | null): number | null {
    if (!candidates.length || mode === 'free') return null;
    return mode === 'random' ? pickRandomOwner(candidates, this.lootRandom())
      : pickBlendOwner(candidates, this.lootRandom);
  }

  private lootCandidates(contributors: readonly { characterId: number; damage: number; score: number }[],
    equipment: readonly ItemId[]): ScoredLootCandidate[] {
    return contributors.map(({ characterId, damage, score }) => {
      const p = this.characters.get(characterId);
      return { characterId, damage, score,
        canEquip: !equipment.length || (!!p && equipment.every(item => canEquipClass(p.classId, item))) };
    });
  }

  /** 物品落在尸体旁边 angle 方向上的位置。那里是墙或者被墙隔开时，就落在尸体的位置。 */
  private scatterPoint(m: Monster, angle: number, random = this.lootRandom): { x: number; z: number } {
    const r = DROP_SCATTER_MIN + random() * (DROP_SCATTER_RADIUS - DROP_SCATTER_MIN);
    // 以实际下发的精度检查落点和整条路径，避免通过校验后再跨进墙内。
    const x = round2(m.x + Math.cos(angle) * r);
    const z = round2(m.z + Math.sin(angle) * r);
    return isWalkable(this.map, x, z) && this.pathfinder.lineOfSight(m.x, m.z, x, z) ? { x, z } : { x: m.x, z: m.z };
  }

  private dropPlayerLoot(victim: Player, ownerId: number, now: number): void {
    const stacks: LootStack[] = [];
    const loss = planPvpLoss(victim.bag, this.lootRandom);
    for (const { item, count } of loss.drops) {
      const angle = stacks.length * Math.PI * (3 - Math.sqrt(5));
      let x = round2(victim.x + Math.cos(angle) * DROP_SCATTER_MIN);
      let z = round2(victim.z + Math.sin(angle) * DROP_SCATTER_MIN);
      if (!isWalkable(this.map, x, z) || this.inSafeZone(x, z) ||
        !this.pathfinder.lineOfSight(victim.x, victim.z, x, z)) {
        x = victim.x;
        z = victim.z;
      }
      stacks.push({ item, count, ownerId, x, z });
    }
    victim.bag = loss.bag;
    const military = this.military.defeat(victim, now);
    this.transferLoot(victim, { kind: 'death', stacks, ...(military.length && { military }) }, now, (id, settledAt) => {
      stacks.forEach((stack, index) => this.restoreLoot({
        ...stack, key: lootKey(id, stack.item, index), settledAt,
        publicAt: settledAt + PVP_LOOT_EXCLUSIVE_MS,
        expiresAt: settledAt + DROP_LIFETIME_MS,
      }));
    });
  }

  private transferLoot(
    p: Player,
    change: LootTransfer,
    now: number,
    onCommit: (id: string, settledAt: number, conflict?: AttributeAllocation) => void,
  ): void {
    // 补给进度只由服务器背包推导。先刷新再截取事务快照，确保物品与任务进度同一次落库；
    // 多笔事务并行确认时把通知合并到最后一笔，客户端不会先看到过时的完成状态。
    if (this.refreshSupplyProgress(p)) p.questUpdatePending = true;
    if (!p.lootWrites) p.lootPendingSince = now;
    p.lootWrites++;
    const confirm = (id: string, settledAt: number, conflict?: AttributeAllocation): void => {
      onCommit(id, settledAt, conflict);
      if (change.military) this.military.confirm(change.military);
      p.lootWrites--;
      if (p.lootWrites > 0) return;
      p.lootPendingSince = undefined;
      const gearChanged = EQUIP_SLOTS.some(slot => p.equipment[slot] !== p.publishedEquipment[slot]);
      const wasAxe = carriesTwoHandedAxe(p);
      if (gearChanged) p.publishedEquipment = { ...p.equipment };
      if (gearChanged || p.publishedGem !== p.socket.gem) {
        p.publishedGem = p.socket.gem;
        this.refreshAttributes(p);
        this.sendAttributes(p);
      }
      this.sendInventory(p);
      if (p.awaitingWarehouse) {
        p.awaitingWarehouse = undefined;
        this.villageAction(p.id, { t: 'openWarehouse' });
      }
      if (p.questUpdatePending) this.sendQuests(p);
      if (p.questCheckpointPending) {
        p.questCheckpointPending = false;
        this.checkpoint(p);
      }
      if (gearChanged || EQUIP_SLOTS.some(slot => !sameAffixes(p.equipmentAffixes[slot], p.publishedAffixes[slot])
        || (p.equipmentEnhance[slot] ?? 0) !== (p.publishedEnhance[slot] ?? 0))) {
        p.publishedAffixes = { ...p.equipmentAffixes };
        p.publishedEnhance = { ...p.equipmentEnhance };
        p.stats = combatStats(p.equipment, p.equipmentAffixes, p.equipmentEnhance, p.classId, p.level);
        this.syncSetRuntime(p, this.clock);
        this.broadcastNear(p.id, { t: 'equipment', id: p.id, equipment: { ...p.equipment },
          ...(Object.keys(p.equipmentEnhance).length ? { equipmentEnhance: { ...p.equipmentEnhance } } : {}) });
        if (p.combatStanceUntil !== undefined && wasAxe !== carriesTwoHandedAxe(p))
          this.broadcastNear(p.id, { t: 'combatStance', id: p.id, active: !wasAxe });
      }
    };
    if (this.persistence) this.persistence.transfer(p.characterId, this.getSaveState(p.id)!, change, confirm);
    else confirm(String(this.nextId), now);
  }

  /**
   * 先算出这个 tick 里每堆掉落最近的合法拾取者。
   * 自由拾取时几只手同时够得着很常见，按玩家遍历顺序决定会让先进场的人一直占便宜。
   */
  private planPickUps(now: number): void {
    this.nearestPickers.clear();
    this.nearestPickerDist.clear();
    this.plannedPickers.clear();
    this.pickPlanAt = now;
    if (this.dropCount === 0) return;
    for (const p of this.players.values()) {
      if (p.dead || p.disconnectedUntil !== null || p.motion || p.lootWrites !== 0) continue;
      let radius = this.pickupRadii.get(p.publishedEquipment);
      if (radius === undefined) {
        radius = pickupRadiusFor(p.publishedEquipment);
        this.pickupRadii.set(p.publishedEquipment, radius);
      }
      for (const drop of this.dropGrid.near(p.x, p.z, radius, p.characterId, this.nearbyDrops)) {
        if (!this.canPickUp(p, drop, radius, now)) continue;
        const dist = Math.hypot(drop.x - p.x, drop.z - p.z);
        const best = this.nearestPickerDist.get(drop.id);
        const holder = this.nearestPickers.get(drop.id);
        if (best === undefined || dist < best || (dist === best && holder !== undefined && p.characterId < holder.characterId)) {
          this.nearestPickerDist.set(drop.id, dist);
          this.nearestPickers.set(drop.id, p);
        }
      }
    }
    for (const picker of this.nearestPickers.values()) this.plannedPickers.add(picker);
  }

  /** 这堆掉落现在能不能被 p 捡起来，不含“是不是离得最近的人”。 */
  private canPickUp(p: Player, drop: Drop, radius: number, now: number): boolean {
    if (now < drop.pickableAt || now >= drop.expireAt || drop.persistent?.reserved) return false;
    if (drop.reservedFor && now < drop.reservedFor.until && p.characterId !== drop.reservedFor.characterId) return false;
    if (drop.partyEligibleIds && !drop.partyEligibleIds.includes(p.characterId) && now < (drop.partyPublicAt ?? 0)) return false;
    const dx = drop.x - p.x, dz = drop.z - p.z;
    if (dx * dx + dz * dz > radius * radius) return false;
    const rune = ITEMS[drop.item].runeDrop;
    if (rune ? !addRune(p.runes, rune) : bagRoom(p.bag, drop.item, drop.enhance ?? 0) <= 0) return false;
    return this.pathfinder.lineOfSight(p.x, p.z, drop.x, drop.z);
  }

  /**
   * 活着的玩家自动捡起脚边的物品。
   * 这种物品带满了就留在地上；隔着墙也捡不到。
   */
  private pickUpNearby(p: Player, now: number): void {
    // 3 件套把拾取半径从 1.2 米扩到 3.2 米；仍然逐堆检查视线，不能隔墙吸。
    const radius = pickupRadiusFor(p.publishedEquipment);
    const near = this.dropGrid.near(p.x, p.z, radius, p.characterId, this.nearbyDrops);
    // 只有 tick 里先算过最近拾取者才让位；测试直接调用时保持旧行为。
    const planned = this.pickPlanAt === now;
    let changed = false;
    let weeklyChanged = false;
    for (const drop of near) {
      if (!this.canPickUp(p, drop, radius, now)) continue;
      if (planned && this.nearestPickers.get(drop.id) !== p) continue;
      const rune = ITEMS[drop.item].runeDrop;
      if (rune) {
        const pouch = addRune(p.runes, rune);
        if (!pouch) continue;
        p.runes = pouch;
        this.consumeDrop(drop, 1);
        this.stats.pickedUp++;
        changed = true;
        if (this.creditWeekly(p, 'collect')) weeklyChanged = true;
        this.scavengerPickup(p, now);
        continue;
      }
      const room = bagRoom(p.bag, drop.item, drop.enhance ?? 0);
      if (drop.persistent) {
        this.pickUpPersistent(p, drop, Math.min(room, drop.count), now);
        // 这次交易的快照也包含刚捡到的普通物品，一起在确认后发送。
        if (drop.item !== 'gold' && this.creditWeekly(p, 'collect')) this.sendQuests(p);
        return;
      }
      this.consumeDrop(drop, putInBag(p.bag, drop.item, drop.count, drop.affixes, drop.enhance ?? 0, drop.gem));
      this.stats.pickedUp++;
      changed = true;
      if (drop.item !== 'gold' && this.creditWeekly(p, 'collect')) weeklyChanged = true;
      // 奖励落在脚边的那一份不再计数，避免“捡奖励又触发下一次奖励”。
      if (!drop.noCredit) this.scavengerPickup(p, now);
    }
    if (weeklyChanged) this.sendQuests(p);
    if (changed) this.commitInventory(p);
  }

  /** 5 件套每 6 次普通拾取发一次奖励；背包放不下时落在脚边，不丢奖励。 */
  private scavengerPickup(p: Player, now: number): void {
    const credit = creditScavengerPickup(p.publishedEquipment, p.scavengerPicks ?? 0);
    p.scavengerPicks = credit.count;
    if (!credit.reward) return;
    if (putInBag(p.bag, 'battle_sigil', SCAVENGER_REWARD_SIGILS) < SCAVENGER_REWARD_SIGILS)
      this.spawnDrop('battle_sigil', SCAVENGER_REWARD_SIGILS, p.x, p.z, now, undefined, true);
    this.growth.gold(p, 'scavenger', SCAVENGER_REWARD_GOLD);
    this.growth.produced(p, 'scavenger', 'battle_sigil', SCAVENGER_REWARD_SIGILS);
    if (putInBag(p.bag, 'gold', SCAVENGER_REWARD_GOLD) < SCAVENGER_REWARD_GOLD)
      this.spawnDrop('gold', SCAVENGER_REWARD_GOLD, p.x, p.z, now, undefined, true);
  }

  private pickUpPersistent(p: Player, drop: Drop, count: number, now: number): void {
    const persistent = drop.persistent!;
    persistent.reserved = true;
    putInBag(p.bag, drop.item, count, drop.affixes, drop.enhance ?? 0, drop.gem);
    this.transferLoot(p, { kind: 'pickup', key: persistent.key, before: drop.count, count }, now, () => {
      persistent.reserved = false;
      this.stats.pickedUp++;
      if (!this.persistentDrops.has(drop)) return;
      this.consumeDrop(drop, count);
    });
  }

  private consumeDrop(drop: Drop, count: number): void {
    drop.count -= count;
    if (drop.count === 0) this.removeDrop(drop);
    else {
      this.removeFromView(drop, false);
      this.addToView(drop);
    }
  }

  private expireDrops(now: number): void {
    for (const drop of this.drops.values()) {
      if (drop.expireAt > now) break;
      this.removeDrop(drop);
    }
    for (const drop of this.persistentDrops) {
      if (drop.expireAt <= now) this.removeDrop(drop);
    }
  }

  /** 物品从地上消失（被捡走或过期），看得到它的玩家收到 leave。 */
  private removeDrop(drop: Drop): void {
    this.removeFromView(drop, false);
    this.drops.delete(drop.id);
    this.persistentDrops.delete(drop);
    this.dropGrid.remove(drop);
    this.entities.delete(drop.id);
  }

  private sendInventory(p: Player): void {
    if (p.lootWrites > 0) return;
    const equip = this.equipRequests.get(p.conn);
    p.conn.send({ t: 'inv', gold: p.bag.gold, slots: cloneSlots(p.bag.slots), equipment: { ...p.equipment },
      ...(p.socket.gem && { weaponGem: p.socket.gem }),
      ...(equip?.confirmed !== undefined ? { equipRequestId: equip.confirmed } : {}),
      ...(Object.keys(p.equipmentAffixes).length ? { equipmentAffixes: { ...p.equipmentAffixes } } : {}),
      ...(Object.keys(p.equipmentEnhance).length ? { equipmentEnhance: { ...p.equipmentEnhance } } : {}),
      ...(Object.keys(p.runes).length ? { runes: { ...p.runes } } : {}),
      ...(p.diedInPvp ? { lostInPvp: true } : {}), ...(p.discarded ? { discarded: p.discarded } : {}),
      ...(p.warehouseChange ? { warehouseChange: p.warehouseChange } : {}) });
    if (equip) equip.confirmed = undefined;
    p.discarded = undefined;
    p.warehouseChange = undefined;
    this.sendMana(p);
  }

  private commitInventory(p: Player, done: () => void = () => {}): void {
    this.transferLoot(p, { kind: 'inventory' }, this.clock, done);
  }

  // ---- 视野 ----

  /** 把消息发给能看到实体 id 的所有玩家（它自己是玩家的话也包括在内）。 */
  private broadcastNear(id: number, msg: ServerMsg): void {
    const cell = this.aoi.cellOf(id);
    if (cell === undefined) return;
    const player = this.players.get(id);
    if (player) {
      if (msg.t !== 'hit' || this.knowsPlayer(player, msg.from)) player.conn.send(msg);
      for (const observer of player.observers) {
        if (msg.t !== 'hit' || this.knowsPlayer(observer, msg.from)) observer.conn.send(msg);
      }
      return;
    }
    for (const c of this.aoi.neighbors(cell)) {
      const observers = this.playersByCell[c];
      if (!observers?.size) continue;
      for (const observer of observers) {
        if (msg.t === 'hit' && !this.knowsPlayer(observer, msg.from)) continue;
        observer.conn.send(msg);
      }
    }
  }

  /** 运维公告与游戏事件共用编号和系统频道，返回在线接收连接数。 */
  announceSystem(text: string): number {
    return this.broadcastAll(this.chat.systemNotice(text));
  }

  private broadcastAll(msg: ServerMsg): number {
    let sent = 0;
    for (const p of this.players.values()) {
      if (p.disconnectedUntil !== null || p.conn.canSend?.() === false) continue;
      p.conn.send(msg);
      sent++;
    }
    return sent;
  }

  private knowsPlayer(p: Player, id: number): boolean {
    return p.id === id || !this.players.has(id) || p.visiblePlayers.has(id);
  }

  private near(p: Player, other: Character): boolean {
    const cell = this.aoi.cellOf(p.id), target = this.aoi.cellOf(other.id);
    return cell !== undefined && target !== undefined && this.aoi.neighbors(cell).includes(target);
  }

  private changeView(p: Player, e: Entity, enter: boolean): boolean {
    if (!this.canSee(p, e)) return false;
    if (e.kind === 'player' && p !== e) {
      if (enter) {
        if (p.visiblePlayers.size >= MAX_VISIBLE_PLAYERS || p.visiblePlayers.has(e.id)) return false;
        p.visiblePlayers.add(e.id);
        e.observers.add(p);
        // 上限外只留一个溢出标记，慢帧期间不能无限积累进场记录。
        if (p.pendingEntries && p.pendingEntries.length <= MAX_VISIBLE_PLAYERS) p.pendingEntries.push(e.id);
        if (p.visiblePlayers.size === MAX_VISIBLE_PLAYERS) this.openViews[this.aoi.cellOf(p.id)!].delete(p);
      } else {
        if (!p.visiblePlayers.delete(e.id)) return false;
        e.observers.delete(p);
        if (p.visiblePlayers.size === MAX_VISIBLE_PLAYERS - 1) this.openViews[this.aoi.cellOf(p.id)!].add(p);
      }
    }
    if (e.kind === 'player') p.viewRevision++;
    else if (e.kind === 'monster') p.monstersChanged = true;
    return true;
  }

  private canSee(p: Player, e: Entity): boolean {
    return e.kind !== 'drop' || !e.persistent?.ownerOnly || e.persistent.ownerId === p.characterId;
  }

  private pinPlayer(p: Player, other: Player): void {
    if (p === other || p.visiblePlayers.has(other.id) || !this.near(p, other)) return;
    if (p.visiblePlayers.size >= MAX_VISIBLE_PLAYERS) {
      let farthest = 0, distance = -1;
      for (const id of p.visiblePlayers) {
        if (id === p.targetId || id === p.lastAttacker || id === this.duels.opponentId(p.id)) continue;
        const a = this.players.get(id)!;
        const d = (a.x - p.x) ** 2 + (a.z - p.z) ** 2;
        if (d > distance) { distance = d; farthest = id; }
      }
      if (farthest) {
        this.changeView(p, this.players.get(farthest)!, false);
        p.conn.send({ t: 'leave', ids: [farthest] });
      }
    }
    if (this.changeView(p, other, true)) p.conn.send({ t: 'enter', entities: [info(other)] });
  }

  private playersNear(m: Monster): readonly Player[] {
    const out = this.nearby;
    out.length = 0;
    if (!this.players.size) return out;
    const cell = this.aoi.cellOf(m.id);
    if (cell === undefined) return out;
    for (const c of this.aoi.neighbors(cell)) {
      const players = this.playersByCell[c];
      if (players?.size) for (const p of players) if (!p.dead) out.push(p);
    }
    return out;
  }

  /** 把实体放进 AOI：周围的玩家收到它的 enter；它自己是玩家的话，收到视野内所有实体（包括自己）。 */
  private addToView(e: Entity): void {
    const cell = this.aoi.add(e.id, e.x, e.z);
    if (e.kind === 'player') {
      (this.playersByCell[cell] ??= new Set()).add(e);
      (this.openViews[cell] ??= new Set()).add(e);
    } else (this.nonPlayers[cell] ??= new Set()).add(e);
    // 只为有归属限制的掉落按观察者标记资格，普通掉落和角色仍共用消息。
    const personal = e.kind === 'drop' && (e.reservedFor || e.partyEligibleIds || e.persistent);
    const selfEnter: ServerMsg | null = personal ? null : { t: 'enter', entities: [info(e)] };
    const visible: EntityInfo[] = [];
    for (const c of this.aoi.neighbors(cell)) {
      for (const otherId of this.aoi.idsIn(c)) {
        const other = this.entities.get(otherId) as Entity;
        if (e.kind === 'player' && this.changeView(e, other, true)) visible.push(info(other, e));
        if (other !== e && other.kind === 'player' && this.changeView(other, e, true))
          other.conn.send(selfEnter ?? { t: 'enter', entities: [info(e, other)] });
      }
    }
    if (e.kind === 'player') e.conn.send({ t: 'enter', entities: visible });
  }

  /**
   * 把实体移出 AOI：周围的玩家收到它的 leave。
   * notifySelf 为 true 时（复活前），它自己也收到 leave，忘掉原来视野里的所有实体。
   */
  private removeFromView(e: Entity, notifySelf: boolean): void {
    const cell = this.aoi.remove(e.id);
    if (cell === undefined) return;
    const msg: ServerMsg = { t: 'leave', ids: [e.id] };
    if (e.kind === 'player') {
      this.playersByCell[cell].delete(e);
      this.openViews[cell].delete(e);
      for (const observer of e.observers) {
        this.changeView(observer, e, false);
        observer.conn.send(msg);
      }
      const seen = notifySelf ? [...e.visiblePlayers] : [];
      for (const id of e.visiblePlayers) this.players.get(id)?.observers.delete(e);
      if (notifySelf) for (const c of this.aoi.neighbors(cell)) {
        for (const id of this.aoi.idsIn(c)) if (!this.players.has(id)) seen.push(id);
      }
      e.visiblePlayers.clear();
      // 复活会一次清空整张名单，人数差不再等于逐项进出次数。旧帧必须完整重建。
      e.sampledViewSize = undefined;
      e.viewReset ??= 'respawn';
      e.viewRevision++;
      e.lastFrame = 0;
      if (seen.length) e.conn.send({ t: 'leave', ids: seen });
      return;
    }
    this.nonPlayers[cell].delete(e);
    for (const c of this.aoi.neighbors(cell)) {
      const players = this.playersByCell[c];
      if (players?.size) for (const other of players) if (this.changeView(other, e, false)) other.conn.send(msg);
    }
  }

  /** 实体移动之后更新 AOI，跨格时通知视野的变化。 */
  private afterMove(e: Character): void {
    const change = this.aoi.move(e.id, e.x, e.z);
    if (change) {
      const crossAt = e.kind === 'player' ? this.profile?.crossCell.start() : undefined;
      if (e.kind === 'player') {
        this.playersByCell[change.from].delete(e);
        (this.playersByCell[change.to] ??= new Set()).add(e);
        const open = this.openViews[change.to] ??= new Set();
        if (this.openViews[change.from].delete(e)) open.add(e);
        e.viewReset ??= 'crossCell';
        e.viewRevision++;
      } else {
        this.nonPlayers[change.from].delete(e);
        (this.nonPlayers[change.to] ??= new Set()).add(e);
      }
      this.onCellChange(e, change);
      if (crossAt !== undefined) this.profile!.crossCell.finish(crossAt);
    }
  }

  private crowded(cell: number): boolean {
    let players = 0;
    for (const c of this.aoi.neighbors(cell)) {
      players += this.playersByCell[c]?.size ?? 0;
      if (players > MAX_VISIBLE_PLAYERS + 1) return true;
    }
    return false;
  }

  /** 实体跨格后，和新进入、离开视野的实体互相通知。 */
  private onCellChange(e: Character, change: CellChange): void {
    if (change.left.length > 0) {
      const selfLeave: ServerMsg = { t: 'leave', ids: [e.id] };
      const left: number[] = [];
      if (e.kind === 'player') {
        for (const c of change.left) {
          const others = this.nonPlayers[c];
          if (others?.size) for (const other of others) if (this.changeView(e, other, false)) left.push(other.id);
        }
        // 只查实际互见的两张名单，不能假设双方都看得见对方。
        for (const id of e.visiblePlayers) {
          if (change.left.includes(this.aoi.cellOf(id)!) && this.changeView(e, this.players.get(id)!, false)) left.push(id);
        }
        for (const other of e.observers) {
          if (change.left.includes(this.aoi.cellOf(other.id)!) && this.changeView(other, e, false)) other.conn.send(selfLeave);
        }
      } else {
        for (const c of change.left) {
          const players = this.playersByCell[c];
          if (players?.size) for (const other of players) if (this.changeView(other, e, false)) other.conn.send(selfLeave);
        }
      }
      if (e.kind === 'player' && left.length > 0) e.conn.send({ t: 'leave', ids: left });
    }
    // 先扣除离场者。名单清空时从整个新九宫格补首批，包括两次视野重叠的格子。
    // 拥挤区仍有邻居时，空位交给最近邻排名，避免远端玩家反复进出。
    const entered: EntityInfo[] = [];
    if (e.kind === 'player' && (!e.visiblePlayers.size || !this.crowded(change.to))) {
      const cells = e.visiblePlayers.size ? change.entered : this.aoi.neighbors(change.to);
      for (const c of cells) {
        const players = this.playersByCell[c];
        if (players?.size) for (const other of players) {
          if (e.visiblePlayers.size >= MAX_VISIBLE_PLAYERS) break;
          if (other !== e && this.changeView(e, other, true)) entered.push(info(other, e));
        }
      }
    }
    let selfEnter: ServerMsg | undefined;
    for (const c of change.entered) {
      if (e.kind === 'player') {
        const others = this.nonPlayers[c];
        if (others?.size) for (const other of others) if (this.changeView(e, other, true)) entered.push(info(other, e));
      }
      const observers = e.kind === 'player' ? this.openViews[c] : this.playersByCell[c];
      if (e.kind === 'player' && observers?.size && this.crowded(c)) continue;
      if (observers?.size) for (const other of observers) {
        if (this.changeView(other, e, true)) other.conn.send(selfEnter ??= { t: 'enter', entities: [info(e)] });
      }
    }
    if (e.kind === 'player' && entered.length > 0) e.conn.send({ t: 'enter', entities: entered });
  }

  private sendSnapshots(now: number, phase: number): void {
    if (!this.players.size) return;
    const group = this.syncGroups[phase];
    const lane = phase ? this.compute?.syncAlt : this.compute?.sync;
    if (lane?.status === 'busy') {
      this.syncStats.busyFrames++;
      if (group.pending) this.syncStats.coalescedFrames++;
      group.pending = true;
      return;
    }
    const started = performance.now();
    const actors: SyncActor[] = [];
    const sampled = lane?.status === 'idle' ? new Map<number, SnapEntity>() : undefined;
    for (const p of this.players.values()) {
      const actor: SyncActor = { snap: snapshot(p), cell: this.aoi.cellOf(p.id)!, player: true, refresh: group.refresh.has(p.id) };
      sampled?.set(p.id, actor.snap);
      actors.push(actor);
      // 两组交错采样，但都需要完整邻居。不能提前消费另一组的怪物变更。
      if (this.compute?.syncAlt && p.id % 2 !== phase) continue;
      p.sampledViewSize = p.visiblePlayers.size;
      p.viewReset = undefined;
      p.pendingEntries = this.deltaRepair && sampled && p.lastFrame && now < p.nextKeyframe ? [] : undefined;
      if (p.disconnectedUntil === null) actor.viewer = {
        revision: p.viewRevision, base: p.conn.sendSnapshot && now < p.nextKeyframe ? p.lastFrame : 0,
        stable: p.lastFrame !== 0 && p.sentViewRevision === p.viewRevision,
        fullMonsters: p.monstersChanged,
        target: p.targetId, attacker: now - p.attackedAt < REGEN_DELAY_MS ? p.lastAttacker : 0,
        duel: this.duels.opponentId(p.id),
      };
      p.monstersChanged = false;
    }
    group.refresh.clear();
    for (const m of this.monsters) if (m.inWorld) actors.push({ snap: snapshot(m), cell: this.aoi.cellOf(m.id)!, player: false });
    group.seq = (group.seq + 1) >>> 0 || 1;
    const input = { seq: group.seq, time: now, cols: this.aoi.cols, actors };
    this.phases.syncCollect.add(performance.now() - started);
    if (lane?.status === 'idle') {
      const submitted = performance.now();
      lane.run(input, (batch, more) => {
        this.syncWait.add(performance.now() - submitted);
        if (batch) this.deliverSnapshots(batch, group.refresh, sampled);
        if (!more && group.pending) {
          // 线程刚错过同步时刻就发最新状态；只记一次需求，过时的世界无需排队或复制。
          group.pending = false;
          this.sendSnapshots(this.clock, phase);
        }
      });
    } else this.deliverSnapshots(group.planner.build(input), group.refresh);
  }

  private deliverSnapshots(batch: SyncBatch, refresh: Set<number>, sampled?: ReadonlyMap<number, SnapEntity>): void {
    const started = performance.now();
    const current = new Map<number, SnapEntity>(), monsters = new Map<number, SnapEntity[]>();
    const tails = new Map<number, Uint8Array>();
    const read = (id: number) => {
      let s = current.get(id);
      if (!s) { s = snapshot(this.entities.get(id) as Character); current.set(id, s); }
      return s;
    };
    const entities: SnapEntity[] = [];
    const additions: Player[] = [];
    const replacements = new Map<number, SnapEntity>();
    const profile = this.profile;
    for (const r of batch.recipients) {
      const p = this.players.get(r.id);
      if (!p || p.disconnectedUntil !== null) continue;
      const reviewAt = profile?.review.start() ?? -1;
      let bytes = batch.bytes.subarray(r.offset, r.offset + r.length);
      // 线程计算期间可能复活、跨格或顶号。修复这一个连接，禁止旧帧复活已离场的实体。
      let playerBytes = r.playerBytes;
      let stale = r.revision !== p.viewRevision;
      // 每次进出都令版本加一，换人、跨格或重连都不可能满足等式。
      const change = p.visiblePlayers.size - (p.sampledViewSize ?? p.visiblePlayers.size);
      const arrivals = p.pendingEntries;
      p.pendingEntries = undefined;
      // 纯离场允许重选名单。混合进出或重选时有新人，沿用当前可靠名单，不能应用过时的排名。
      const oneWay = !p.viewReset && (r.keep || change < 0) && Math.abs(change) === p.viewRevision - r.revision;
      const preserve = stale && !oneWay && r.canPreserve && !p.viewReset && !!arrivals && arrivals.length <= MAX_VISIBLE_PLAYERS;
      const partial = stale && (oneWay || preserve);
      if (partial) stale = false;
      if (stale) {
        this.syncStats.revisionRepairs++;
        this.syncStats.revisionCauses[p.viewReset ?? (change === p.viewRevision - r.revision ? 'incoming' : 'mixed')]++;
      }
      additions.length = 0;
      let count = r.count;
      if (!stale && !r.keep && !preserve) {
        for (let i = r.first; i < r.first + r.count; i++) {
          const id = batch.ids[i];
          if (p.visiblePlayers.has(id)) continue;
          const other = this.players.get(id);
          if (!other || other.enteredWorldAt > batch.time || !this.near(p, other)) {
            if (partial) { count--; continue; }
            stale = true;
            this.syncStats.invalidAdditions++;
            break;
          }
          additions.push(other);
        }
      }
      profile?.review.finish(reviewAt);
      const membershipAt = profile?.membership.start() ?? -1;
      // 关键帧或刚修复过的连接也可能名单完全不变。只在确有离场时构建差集。
      if (!stale && (preserve || (!r.keep && count - additions.length < p.visiblePlayers.size))) {
        const selected = batch.ids.subarray(r.first, r.first + r.count);
        // keep 省略了原名单，只能保证没有重新进场的老成员仍在采样中。
        const excludesPin = (id: number) => p.visiblePlayers.has(id) &&
          (r.keep ? arrivals!.includes(id) : !selected.includes(id));
        stale = excludesPin(p.targetId) || excludesPin(this.duels.opponentId(p.id)) ||
          (this.clock - p.attackedAt < REGEN_DELAY_MS && excludesPin(p.lastAttacker));
        if (stale) this.syncStats.pinnedRepairs++;
        if (!stale && !preserve) {
          const left: number[] = [], next = new Set(selected);
          for (const id of p.visiblePlayers) if (!next.has(id)) {
            this.changeView(p, this.players.get(id)!, false);
            left.push(id);
          }
          if (left.length) p.conn.send({ t: 'leave', ids: left });
        }
      }
      if (replacements.size) replacements.clear();
      if (!stale && preserve) {
        this.syncStats.membershipRepairs++;
        for (const id of arrivals) if (p.visiblePlayers.has(id)) {
          // 同一编号可在采样后重新进场。即使回到旧采样值，也要覆盖中间发出的 enter。
          replacements.set(id, read(id));
          refresh.add(id);
        }
      }
      if (!stale && additions.length) {
        const entered: EntityInfo[] = [];
        for (const other of additions) {
          this.changeView(p, other, true);
          entered.push(info(other));
          // 同一编号可能在采样后离开又返回。旧坐标、血量不能覆盖刚发出的 enter。
          if (sampled && snapshotChanged(sampled.get(other.id), read(other.id))) {
            replacements.set(other.id, read(other.id));
            refresh.add(other.id);
          }
        }
        p.conn.send({ t: 'enter', entities: entered });
      }
      profile?.membership.finish(membershipAt);
      const repairAt = profile?.repair.start() ?? -1;
      const trim = !stale && partial && (preserve || change < 0);
      if (trim || replacements.size) {
        playerBytes = compactSnapshotPlayers(bytes, r.playerBytes, trim ? p.visiblePlayers : undefined,
          replacements.size ? replacements : undefined);
        bytes = bytes.subarray(0, playerBytes + r.length - r.playerBytes);
      }
      if (!stale && partial) this.syncStats.partialRepairs++;
      if (stale || p.monstersChanged) {
        const cell = this.aoi.cellOf(p.id)!;
        let nearby = monsters.get(cell);
        if (!nearby) {
          nearby = [];
          for (const c of this.aoi.neighbors(cell)) {
            const others = this.nonPlayers[c];
            if (others?.size) for (const m of others) if (m.kind === 'monster' && m.inWorld) nearby.push(read(m.id));
          }
          monsters.set(cell, nearby);
        }
        if (stale) {
          entities.length = 0;
          entities.push(read(p.id), ...nearby);
          for (const id of p.visiblePlayers) entities.push(read(id));
          bytes = encodeSnapshot({ seq: batch.seq, base: 0, time: this.clock, entities });
          this.syncStats.repairedFrames++;
        } else {
          // 只有怪物进出时，保留后台算好的玩家段。下一轮再全发怪物，对齐线程采样的增量基线。
          let tail = tails.get(cell);
          if (!tail) {
            tail = encodeSnapshot({ seq: batch.seq, base: 0, time: batch.time, entities: nearby }).subarray(snapshotByteLength(0));
            tails.set(cell, tail);
          }
          const length = playerBytes + tail.length;
          if (length > bytes.length) {
            const next = new Uint8Array(length);
            next.set(bytes.subarray(0, playerBytes));
            bytes = next;
          } else bytes = bytes.subarray(0, length);
          bytes.set(tail, playerBytes);
          this.syncStats.monsterRepairs++;
        }
      }
      profile?.repair.finish(repairAt);
      this.syncStats.peakOthers = Math.max(this.syncStats.peakOthers, p.visiblePlayers.size);
      if (p.conn.sendSnapshot) {
        if (!p.conn.sendSnapshot(bytes)) { p.lastFrame = 0; continue; }
        if (stale) this.syncStats.sentRepairedFrames++;
      } else {
        const frame = decodeSnapshot(bytes)!;
        p.conn.send({ t: 'snap', time: frame.time, entities: frame.entities });
      }
      p.lastFrame = stale ? 0 : batch.seq;
      // 局部修复后线程仍持有采样时的名单，下一帧必须再核对一次。
      p.sentViewRevision = partial ? -1 : p.viewRevision;
      if (batch.time >= p.nextKeyframe) {
        const offset = (p.id * 97) % SNAPSHOT_KEYFRAME_MS;
        p.nextKeyframe = (Math.floor((batch.time - offset) / SNAPSHOT_KEYFRAME_MS) + 1) * SNAPSHOT_KEYFRAME_MS + offset;
      }
    }
    this.syncDelivery.add(performance.now() - started);
  }

  private randomSpawn(faction: Faction = 'stonewatch'): Point {
    const center = villagePosition(this.map.size, faction);
    for (let i = 0; i < 50; i++) {
      const angle = Math.random() * Math.PI * 2;
      const r = SPAWN_RADIUS * Math.sqrt(Math.random());
      const x = center.x + Math.cos(angle) * r;
      const z = center.z + Math.sin(angle) * r;
      if (isWalkable(this.map, x, z)) return { x, z };
    }
    return { x: center.x + 0.5, z: center.z + 0.5 };
  }

  /** 地图版本更新后，旧存档可能位于新房屋的墙体里；优先移到附近室外。 */
  private restoreWalkableSpawn(saved: Point): Point | null {
    if (isWalkable(this.map, saved.x, saved.z)) return saved;
    if (!Number.isFinite(saved.x) || !Number.isFinite(saved.z)) return null;
    const sx = Math.floor(saved.x), sz = Math.floor(saved.z);
    let nearest: Point | null = null;
    let best = Infinity;
    for (let dz = -8; dz <= 8; dz++) for (let dx = -8; dx <= 8; dx++) {
      const x = sx + dx + .5, z = sz + dz + .5;
      if (!isWalkable(this.map, x, z) || this.map.obstacles.some(o => o.kind === 'house'
        && x >= o.x && x < o.x + o.w && z >= o.z && z < o.z + o.d)) continue;
      const distance = (x - saved.x) ** 2 + (z - saved.z) ** 2;
      if (distance < best) { best = distance; nearest = { x, z }; }
    }
    return nearest;
  }
}

/**
 * 怪物眼里的地图：安全区里的格子也当作障碍。
 * 这样怪物的任何路线（追击、脱战回家）都不会穿过安全区，不需要在 AI 里到处单独判断。
 */
function withSafeZonesBlocked(map: GameMap, villages: readonly Village[]): GameMap {
  const size = map.size;
  const blocked = map.blocked.slice();
  const reach = Math.ceil(SAFE_ZONE_RADIUS) + 1;
  for (const { x, z } of villages) {
    for (let cz = Math.max(0, z - reach); cz <= Math.min(size - 1, z + reach); cz++) {
      for (let cx = Math.max(0, x - reach); cx <= Math.min(size - 1, x + reach); cx++) {
        if (villageAt(villages, cx, cz)) blocked[cz * size + cx] = 1;
      }
    }
  }
  return { ...map, blocked };
}

function onDragonChapter(p: Player): boolean {
  const story = STORY_CHAPTERS[p.quests.storyChapter];
  return story?.target === 'ancientDragon' && p.quests.storyCount < story.count;
}

function stateOf(e: Character): EntityState {
  return e.dead ? STATE_DEAD : e.moving ? STATE_MOVING : STATE_IDLE;
}

function publishedHp(e: Character): number {
  if (e.kind !== 'player' || e.level === e.publishedLevel || e.dead) return e.hp;
  return Math.max(1, e.hp - (e.maxHp - playerMaxHp(e.publishedLevel, e.classId, e.activePoints)));
}

function snapshot(e: Character): SnapEntity {
  return [e.id, round2(e.x), round2(e.z), stateOf(e), publishedHp(e)];
}

function carriesTwoHandedAxe(p: Player): boolean {
  const { mainHand, offHand } = p.publishedEquipment;
  return !!mainHand && !offHand && ITEMS[mainHand].weapon?.kind === 'axe' && isTwoHandedMelee(ITEMS[mainHand]);
}

function info(e: Entity, viewer?: Player): EntityInfo {
  if (e.kind === 'drop') {
    // 全员拾取的巨龙装备也有落库 ownerId，不能把这个记账角色当成独占人。
    const ownerId = e.reservedFor?.characterId ?? (e.partyEligibleIds ? undefined : e.persistent?.ownerId);
    const priority = viewer && viewer.characterId === ownerId ? 'owner'
      : viewer && e.partyEligibleIds?.includes(viewer.characterId) ? 'eligible' : undefined;
    return { id: e.id, kind: 'drop', x: e.x, z: e.z, item: e.item, count: e.count,
      ...(e.affixes?.length ? { affixes: [...e.affixes] } : {}),
      ...(e.gem && { gem: e.gem }),
      ...(e.enhance ? { enhance: e.enhance } : {}),
      ...(e.persistent && !e.persistent.ownerOnly ? { publicAt: e.persistent.publicAt } : {}),
      ...(e.partyPublicAt !== undefined ? { partyPublicAt: e.partyPublicAt } : {}),
      ...(priority ? { pickupPriority: priority } : {}),
      ...(e.persistent?.ownerOnly ? { ownerOnly: true as const } : {}),
      ...(e.reservedFor ? { reservedFor: { ...e.reservedFor } } : {}) };
  }
  const out: CharacterInfo = {
    id: e.id,
    kind: e.kind,
    name: e.name,
    x: round2(e.x),
    z: round2(e.z),
    state: stateOf(e),
    hp: publishedHp(e),
    maxHp: e.kind === 'player' && e.level !== e.publishedLevel ? playerMaxHp(e.publishedLevel, e.classId, e.activePoints) : e.maxHp,
    level: e.kind === 'player' ? e.publishedLevel : e.level,
  };
  if (e.motion) out.motion = e.motion;
  const effects = activeEffects(e, 0);
  if (effects.length) out.effects = effects;
  if (e.kind === 'player') {
    out.classId = e.classId;
    if (e.mageCast) out.mageCast = e.mageCast;
    if (e.relicId) out.relicUntil = e.relicUntil;
    if (e.publishedHonor) out.honor = e.publishedHonor;
    if (e.military) out.military = e.military;
    if (e.firearm.reloadUntil !== null) out.reloadUntil = e.firearm.reloadUntil;
    if (e.targetId) out.combatTargetId = e.targetId;
    if (e.combatStanceUntil !== undefined && carriesTwoHandedAxe(e)) out.combatStance = true;
    if (e.work) out.work = { ...e.work };
    if (e.restAt) out.restAt = { ...e.restAt };
    if (Object.keys(e.publishedEquipment).length) out.equipment = { ...e.publishedEquipment };
    if (Object.keys(e.publishedEnhance).length) out.equipmentEnhance = { ...e.publishedEnhance };
    if (e.faction) out.faction = e.faction;
    if (e.appearance) out.appearance = e.appearance;
    if (e.dead) out.respawnAt = e.respawnAt;
  } else {
    out.monsterKind = e.monsterKind;
    if (e.bossCast) out.cast = e.bossCast;
    // 中途进入视野时也要知道它正在打谁，不必等下一次目标变化。
    if (e.targetId) out.combatTargetId = e.targetId;
  }
  return out;
}

function round2(v: number): number {
  return Math.round(v * 100) / 100;
}
