import { monsterPopulation } from './monsters';

/** 面向玩家显示的游戏版本，与 README 和 docs/RELEASE_NOTES.md 的最新版本同步。 */
export const GAME_VERSION = '1.46.0';
/** 入场协议单独版本化，更新战斗消息不能重置以地图版本为键的宝箱。 */
export const GAME_PROTOCOL_VERSION = 50;

// ---- 铁匠强化 ----
export const ENHANCE_MAX = 10;
/** 下标是目标等级（1–10）；+9→+10 固定 10%，逐级严格递减。 */
export const ENHANCE_SUCCESS_BY_TARGET = [1, .95, .90, .85, .75, .65, .55, .40, .25, .10] as const;
export const ENHANCE_DOWNGRADE_CHANCE = .5;
/** 前五级降低尝试成本，后五级仍按原价。 */
export const ENHANCE_EARLY_MAX = 5;
export const ENHANCE_GOLD_PER_TIER = [2, 3] as const;

// ---- 法师法杖 ----
export const STAFF_RANGE = 12;
export const CLIENT_STAFF_RANGE = 11.5;
export const CLIENT_STAFF_HOLD_RANGE = 11.8;
/** 客户端法术提示比服务器判定少半米，给网络延迟留余量。 */
export const CLIENT_STAFF_SPELL_MARGIN = .5;
export const STAFF_STILL_MS = 1500;
export const MOVING_STAFF_DAMAGE_MULTIPLIER = .8;

// ---- 游侠魔铳 ----
export const SPARK_MAX_STACKS = 3;
export const SPARK_LIFETIME_MS = 8000;
export const SPARK_PVP_MULTIPLIER = .6;

/** 单挑仅放开同意的双方；所有时限使用服务器时钟。 */
export const DUEL_INVITE_RANGE = 12;
export const DUEL_BREAK_RANGE = 30;
export const DUEL_INVITE_MS = 15_000;
export const DUEL_DURATION_MS = 5 * 60_000;
export const DUEL_INVITE_COOLDOWN_MS = 10_000;

/** 鼠标按住攻击时低频续报；服务端超时清理失焦或丢失的松开事件。 */
export const MANUAL_ATTACK_KEEPALIVE_MS = 500;
export const MANUAL_ATTACK_TIMEOUT_MS = 1200;

/** 地图边长（世界单位）。可行走网格每格 1×1。 */
export const LEGACY_MAP_SIZE = 256;
/** 布局 12 使用的设计坐标系。迁移 026、027 需要按原种子完整还原。 */
export const VALLEY_V12_SIZE = 1024;
export const MAP_SIZE = 724;
/** 地图布局改变时递增，让旧页面在建角和预测移动前刷新。 */
export const MAP_LAYOUT_VERSION = 16;
/** 宝箱身份或存档语义改变才更新，随地标搬迁沿用原键；剧情调查点不能重置已经落库的轮次和冷却。 */
export const CHEST_LAYOUT_VERSION = 8;
export function chestWorldKey(seed: number): string { return `${seed}:${CHEST_LAYOUT_VERSION}`; }
/** 村庄中心这个半径内不生成障碍物，留作出生点。 */
export const SPAWN_CLEAR_RADIUS = 14;
/** 新玩家出生在村庄中心这个半径内。 */
export const SPAWN_RADIUS = 10;

/** 服务端每秒模拟的 tick 数。 */
export const TICK_RATE = 20;
export const TICK_MS = 1000 / TICK_RATE;
/** 每隔几个 tick 下发一次快照（2 即每秒 10 次）。 */
export const SNAPSHOT_EVERY_TICKS = 2;
export const SNAPSHOT_VERSION = 3;
export const SNAPSHOT_KEYFRAME_MS = 2000;
/** 自己另外同步。怪物和掉落各自按空间范围处理。 */
export const MAX_VISIBLE_PLAYERS = 96;

/** 移动速度（单位/秒）。 */
export const MOVE_SPEED = 6;
/** 等待键盘或摇杆停步确认的最长时间。超时后由静止快照接管。 */
export const MOVE_STOP_TIMEOUT_MS = 1000;

/** AOI 格子边长。每个玩家能看到自己所在格和周围 8 格。 */
export const AOI_CELL_SIZE = 32;

export const CHAT_VERSION = 3;
export const CHAT_NEARBY_RADIUS = 32;
export const CHAT_TEXT_LIMIT = 160;
export const CHAT_HISTORY_LIMIT = 100;
export const CHAT_WINDOW_MS = 10_000;
export const CHAT_WINDOW_LIMIT = 5;

/** 客户端渲染其他玩家时落后服务器的时间，用来在两个快照之间插值。 */
export const INTERP_DELAY_MS = 150;

/** 服务端接受的 moveTo 最远距离。 */
export const MAX_MOVE_DISTANCE = 60;
/** 客户端允许点击的最远距离。比服务端略小，因为服务端的位置比本地预测稍慢。 */
export const CLIENT_MOVE_DISTANCE = 56;
/** 同一玩家两次常规寻路的最小间隔。 */
export const MOVE_MIN_INTERVAL_MS = 100;
/** 方向落点最远约 4.47 米，再给客户端与服务器之间的预测误差留 1.5 米。 */
export const SHORT_DIRECT_MOVE_RANGE = 6;
/** 每个 tick 最多做几次寻路，超出的排到后面的 tick。 */
export const MAX_PATHFINDS_PER_TICK = 16;
/** 每步的直线快速检查上限，后台寻路和短途改向共用。 */
export const MAX_DIRECT_MOVES_PER_TICK = 512;
/** 单次 A* 最多展开的格子数，超出视为找不到路。 */
export const MAX_PATH_EXPANSIONS = 4000;

/** 服务端位置偏离本地预测轨迹超过这个距离时，客户端改为跟随服务端。 */
export const CORRECTION_THRESHOLD = 1.5;

// ---- 战斗 ----

export const PLAYER_MAX_HP = 100;
/** 空手时每次攻击的伤害。拿着武器时再加上武器的攻击力，见 items.ts 的 attackDamage。 */
export const PLAYER_ATTACK_DAMAGE = 12;
export const PLAYER_ATTACK_INTERVAL_MS = 800;
/** 近战能打到的最远距离，由服务端判定。 */
export const ATTACK_RANGE = 2;
/** 客户端追到这个距离内就停下来打。比 ATTACK_RANGE 小，给服务端位置的滞后留余量。 */
export const CLIENT_ATTACK_RANGE = 1.5;
export const CLIENT_HOLD_RANGE = 1.8;
/** 仅无目标时限频扫描附近怪物，避免逐帧遍历整个视野。 */
export const AUTO_ATTACK_SCAN_MS = 200;
/** 手动操作后短暂让出控制权，自动攻击不能立即重新抢回目标。 */
export const AUTO_ATTACK_MANUAL_GRACE_MS = 1000;
export const PISTOL_RANGE = 10;
export const CLIENT_PISTOL_RANGE = 9.5;
export const CLIENT_PISTOL_HOLD_RANGE = 9.8;
export const PISTOL_MAGAZINE_SIZE = 8;
export const PISTOL_RELOAD_MS = 2000;
/** 跑动射击在全部战斗加成结算后按此倍率折算，近战不受影响。 */
export const MOVING_PISTOL_DAMAGE_MULTIPLIER = 0.8;
/** 玩家倒地后过这么久在出生点复活。 */
export const PLAYER_RESPAWN_MS = 5000;
/** 交战中断线时，从最近一次 PvP 命中算起的留场时间。 */
export const PVP_DISCONNECT_MS = 15000;
/** 玩家脱战等待时间。用于休息、绷带、法力回复等判定，脱战本身不恢复生命。 */
export const REGEN_DELAY_MS = 6000;

// ---- 军装效果，沿用原四至六阶的技能参数 ----
/** 破军者 5 件：碎甲连锁。 */
export const SET_BREAKER_SPREAD_COOLDOWN_MS = 6_000;
export const SET_BREAKER_SPREAD_CHANCE = 0.25;
export const SET_BREAKER_SPREAD_RADIUS = 4;
export const SET_BREAKER_SPREAD_MS = 3_000;
/** 守誓者 4 件护盾与 5 件免死。 */
export const SET_OATH_SHIELD_INTERVAL_MS = 12_000;
export const SET_OATH_SHIELD_MS = 10_000;
export const SET_OATH_SHIELD_FRACTION = 0.06;
export const SET_LAST_STAND_COOLDOWN_MS = 90_000;
export const SET_LAST_STAND_HEAL_FRACTION = 0.15;
export const SET_LAST_STAND_DURATION_MS = 2_000;
export const SET_LAST_STAND_DAMAGE_MULTIPLIER = 0.7;
/** 龙裔 5 件：龙血觉醒。 */
export const SET_DRAGON_BLOOD_THRESHOLD = 0.35;
export const SET_DRAGON_BLOOD_MS = 6_000;
export const SET_DRAGON_BLOOD_COOLDOWN_MS = 60_000;
export const SET_DRAGON_BLOOD_LIFESTEAL = 0.08;
export const SET_DRAGON_BLOOD_THORNS_MULTIPLIER = 2;
export const SET_DRAGON_BLOOD_INTERVAL_MULTIPLIER = 0.9;
/** 裂界 5 件：爆破命中多人后的回响。 */
export const SET_RIFT_ECHO_MIN_TARGETS = 2;
export const SET_RIFT_ECHO_DAMAGE_MULTIPLIER = 0.25;
export const SET_RIFT_ECHO_PVP_DAMAGE_MULTIPLIER = 0.2;
/** 裂界 4 件：爆破范围与目标数。 */
export const SET_RIFT_RADIUS_BONUS = 0.5;
export const SET_RIFT_TARGET_BONUS = 1;
/** 月幕 4 件：奥术护盾强化。 */
export const SET_MOON_SHIELD_BONUS = 0.08;
export const SET_MOON_SHIELD_DURATION_MS = 1_000;
/** 月幕 5 件：法力免死。 */
export const SET_MOON_REVIVE_MANA = 30;
export const SET_MOON_REVIVE_HEAL_FRACTION = 0.2;
export const SET_MOON_REVIVE_COOLDOWN_MS = 90_000;
/** 曜龙 4/5 件：低血法术增伤与觉醒。 */
export const SET_SUNDRAKE_LOW_HP_THRESHOLD = 0.5;
export const SET_SUNDRAKE_LOW_HP_BONUS = 0.08;
export const SET_SUNDRAKE_THRESHOLD = 0.35;
export const SET_SUNDRAKE_MS = 6_000;
export const SET_SUNDRAKE_COOLDOWN_MS = 60_000;
export const SET_SUNDRAKE_SPELL_POWER = 0.2;
export const SET_SUNDRAKE_PVP_SPELL_POWER = 0.1;
export const SET_SUNDRAKE_COST_MULTIPLIER = 0.5;
export const SET_SUNDRAKE_PVP_COST_MULTIPLIER = 0.75;
export const SET_SUNDRAKE_CRIT_RATE = 0.1;
export const SET_SUNDRAKE_PVP_CRIT_RATE = 0.05;
/** 法术套装的加算增伤上限，防止未来叠出异常倍率。 */
export const SET_SPELL_POWER_CAP = 1;

/** 出生点周围这个半径内是安全区：怪物不进来，也不会攻击里面的玩家。 */
export const SAFE_ZONE_RADIUS = SPAWN_CLEAR_RADIUS;

// ---- 怪物 ----

/** 标准地图的野外普通怪、双村新手怪与精锐总数。首领、活动守卫与试炼单独生成。 */
export const MONSTER_COUNT = monsterPopulation(2);
/** 默认 1 级怪物的兼容常量；多生态的完整定义在 monsters.ts。 */
export const MONSTER_NAME = '灰脊狼';
export const MONSTER_MAX_HP = 60;
export const MONSTER_ATTACK_DAMAGE = 8;
export const MONSTER_ATTACK_INTERVAL_MS = 1500;
/** 比玩家慢（MOVE_SPEED），打不过可以跑掉。 */
export const MONSTER_SPEED = 3.5;
/** 玩家进入这个距离，怪物就会追上来。 */
export const MONSTER_AGGRO_RADIUS = 8;
/** 目标离怪物超过这个距离，怪物放弃追击。 */
export const MONSTER_LOSE_RADIUS = 16;
/** 怪物离本轮驻点超过这个距离就放弃追击；边界外返家期间拒绝攻击。 */
export const MONSTER_LEASH_RADIUS = 24;
/** 从放弃追击算起，延迟到期时回复第一跳，之后每秒按最大生命的百分比回复。 */
export const MONSTER_RECOVERY = {
  regular: { delayMs: 3000, percent: 10 },
  elite: { delayMs: 5000, percent: 5 },
} as const;
/** 自动索敌被硬脱战怪拒绝后，暂缓重复选中同一只怪。 */
export const MONSTER_EVADE_RETRY_MS = 3000;
/** 怪物追到离目标这么近就站住。 */
export const MONSTER_STOP_DISTANCE = 1.2;
/** 怪物死后尸体保留的时间。 */
export const MONSTER_CORPSE_MS = 3000;
/** 普通怪物死亡时抽取重生等待时间；拥挤时到期后继续等待安全位置。 */
export const MONSTER_RESPAWN_MIN_MS = 60_000;
export const MONSTER_RESPAWN_MAX_MS = 90_000;
export const MONSTER_RESPAWN_RETRY_MS = 1000;
export const MONSTER_RESPAWN_PLAYER_MARGIN = 12;
export const MONSTER_RESPAWN_CANDIDATES = 32;
export const MAX_MONSTER_RESPAWN_CHECKS_PER_TICK = 128;
/** 每只怪物每隔这么久做一次决策（找目标、重新寻路）。 */
export const MONSTER_THINK_MS = 200;
/** 每个 tick 所有怪物加起来最多寻路几次，和玩家的寻路上限分开算。 */
export const MAX_MONSTER_PATHFINDS_PER_TICK = 8;
/**
 * 两只怪物离得比这个距离近时，会被慢慢推开，免得叠在一起看不清。
 * 只是“软”分离：不挡路，地方不够时仍然会重叠。玩家不推怪物，也不会被推。
 */
export const MONSTER_SEPARATION_DISTANCE = 0.9;
/** 怪物被推开的最快速度（单位/秒）。必须比 MONSTER_SPEED 小，这样被挤着的怪物仍然能往前走。 */
export const MONSTER_SEPARATION_SPEED = 1.5;

// ---- 掉落和物品 ----

/** 玩家离地上的物品这么近就自动捡起来。 */
export const PICKUP_RADIUS = 1.2;
/** 物品落地后过这么久才能捡，让人看得到它掉出来。 */
export const DROP_PICKUP_DELAY_MS = 600;
/** 地上的物品没人捡，过这么久消失。 */
export const DROP_LIFETIME_MS = 60000;
/** 主动丢弃只在拾取半径外落地，避免站定清理背包时立刻捡回。 */
export const DISCARD_RADII = [1.8, 2.4] as const;
export const DISCARD_DIRECTIONS = 16;
export const DISCARD_COOLDOWN_MS = 1000;
/** PvP 战利品落地后的击杀者独享时间。 */
export const PVP_LOOT_EXCLUSIVE_MS = 30000;
/** PvP 战败只损失少量随身财物；仓库和所有装备都不参与。 */
export const PVP_GOLD_LOSS_PERCENT = 10;
export const PVP_GOLD_LOSS_MAX = 100;
export const PVP_SUPPLY_LOSS_PERCENT = 10;
export const PVP_SUPPLY_LOSS_MAX = 2;
export const PVP_SUPPLY_RETAIN_MIN = 2;
/** 物品落在怪物尸体周围这个半径内的随机位置。 */
export const DROP_SCATTER_RADIUS = 1.2;
/** 每只怪物必掉的金币数量范围（含两端）。 */
export const GOLD_DROP_MIN = 3;
export const GOLD_DROP_MAX = 8;
/** 怪物掉落治疗药水的概率。 */
export const POTION_DROP_CHANCE = 0.25;
/**
 * 野外普通池和珍品池里每件物品的单只掉率。装备已按怪物等级分档单独掉落，
 * 池内只剩材料、钥匙、消耗品和杂物，所以改成单件掉率：以后增删池内物品不会改动其它物品的爆率。
 */
export const FIELD_LOOT_ITEM_CHANCE = 0.01;
export const TREASURE_LOOT_ITEM_CHANCE = 0.00167;
export const FIRE_TREASURE_LOOT_ITEM_CHANCE = 0.00524;
export const FIRE_LOOT_RADIUS = 12;
/** 怪物掉落一把青铜剑的概率，以及能掉它的最高怪物等级。 */
export const SWORD_DROP_CHANCE = 0.05;
export const SWORD_DROP_MAX_LEVEL = 6;
/**
 * 装备按怪物等级分档掉落：只有等级落在 [minLevel, maxLevel] 的怪物会掉该档装备，
 * 每只怪对每个可用档位按 chance 抽一次（互斥）。低等级怪物只掉低阶装备，档位越高越稀有。
 */
export const EQUIPMENT_DROP_TIERS = [
  { tier: 1, minLevel: 1, maxLevel: 6, chance: 0.1 },
  { tier: 2, minLevel: 4, maxLevel: 12, chance: 0.03 },
  { tier: 3, minLevel: 10, maxLevel: 18, chance: 0.012 },
  { tier: 4, minLevel: 15, maxLevel: 24, chance: 0.006 },
  { tier: 5, minLevel: 20, maxLevel: 29, chance: 0.0045 },
  { tier: 6, minLevel: 25, maxLevel: 30, chance: 0.0035 },
  { tier: 7, minLevel: 30, maxLevel: 30, chance: 0.0025 },
] as const;
/** 怪物掉落一枚战技徽记的概率。 */
export const BATTLE_SIGIL_DROP_CHANCE = 0.35;
/** 一瓶治疗药水回复的血量，以及两次喝药之间的最短间隔。 */
export const POTION_HEAL = 40;
export const POTION_COOLDOWN_MS = 5000;
/** 成功使用补给后，暂时不能射击、开始换弹或施法。 */
export const ITEM_USE_LOCKOUT_MS = 800;
/** 在己方新手村修改一次造型后，要等这么久才能再次保存。 */
export const APPEARANCE_CHANGE_COOLDOWN_MS = 10000;

// ---- 商人 ----

export const MERCHANT_NAME = '商人';
/**
 * 商人站在各自村庄中心偏这么远的地方。他不会动，位置对所有人都一样，所以不是服务器下发的实体，
 * 客户端和服务器各自从地图大小算出来（见 shop.ts 的 merchantPosition）。
 * 这个位置加上 SHOP_RANGE 必须还在出生点的空地（SPAWN_CLEAR_RADIUS）里面，这样他周围不会有墙。
 */
export const MERCHANT_OFFSET_X = 6.5;
export const MERCHANT_OFFSET_Z = -5.5;
/** 离商人这么近才能买卖，由服务端判定。 */
export const SHOP_RANGE = 4;
/** 客户端走到这个距离内才打开商店、发买卖的请求。比 SHOP_RANGE 小，给服务端位置的滞后留余量。 */
export const CLIENT_SHOP_RANGE = 3;
/** 一次买卖最多多少个。 */
export const MAX_TRADE_COUNT = 20;

// ---- 仓库 ----

export const WAREHOUSE_NPC_NAME = '仓库管理员';
/** 仓库基础格数；购买扩容从这里开始往上加。 */
export const WAREHOUSE_BASE_SIZE = 60;
/** 仓库最多 120 格，避免协议和存档无上限增长。 */
export const WAREHOUSE_MAX_SIZE = 120;
/** 第一格扩容 100 金币，之后每多买一格再加 100。 */
export const WAREHOUSE_SLOT_PRICE_STEP = 100;
/**
 * 仓库管理员和商人分开站位。位置只由地图大小和阵营决定，客户端和服务器各算一份。
 * 这个位置加上 WAREHOUSE_RANGE 仍在出生点空地内，附近不会有墙。
 */
export const WAREHOUSE_OFFSET_X = 6.5;
export const WAREHOUSE_OFFSET_Z = 5.5;
/** 离仓库管理员这么近才能存取或扩容，由服务端判定。 */
export const WAREHOUSE_RANGE = 4;
/** 客户端走到这个距离内才打开仓库，比 WAREHOUSE_RANGE 小，给网络延迟留余量。 */
export const CLIENT_WAREHOUSE_RANGE = 3;

export const MAX_NAME_LENGTH = 16;
export const SERVER_PORT = 8080;
export const WS_PATH = '/ws';
export const API_PATH = '/api';

/** 账号名的长度范围（按字符数）。目前账号名同时是角色名。 */
export const USERNAME_MIN_LENGTH = 2;
export const USERNAME_MAX_LENGTH = MAX_NAME_LENGTH;
export const PASSWORD_MIN_LENGTH = 6;
export const PASSWORD_MAX_LENGTH = 72;
/** 登录后拿到的会话令牌的最大长度。 */
export const MAX_TOKEN_LENGTH = 128;

// WebSocket 关闭码，4000–4999 是留给应用自定义的范围。
/** 在线人数已满（标准码 1013：稍后重试）。 */
export const CLOSE_SERVER_FULL = 1013;
/** 令牌无效或已过期，需要重新登录。 */
export const CLOSE_AUTH_FAILED = 4001;
/** 同一个账号在别处进入了游戏，这个连接被顶掉。 */
export const CLOSE_REPLACED = 4002;
/** 地图布局不同，需要重新加载客户端。 */
export const CLOSE_MAP_MISMATCH = 4003;
/** 密码已修改，所有旧会话需要重新登录。 */
export const CLOSE_PASSWORD_CHANGED = 4004;
/** 改密提交结果不明，撤销旧连接后由玩家重新登录确认。 */
export const CLOSE_PASSWORD_UNCERTAIN = 4005;
/** 管理员禁用了账号，当前连接需要退出。 */
export const CLOSE_ACCOUNT_DISABLED = 4006;
/** 客户端入场或心跳探测超时，握手已完成时向服务端报告。 */
export const CLOSE_CLIENT_TIMEOUT = 4007;
