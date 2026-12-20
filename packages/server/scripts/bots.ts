/**
 * 机器人压测：连上 N 个机器人在地图上随机走动，附近有怪物时上去打，地上有东西就去捡，血少了喝药水，
 * 捡到武器就拿在手里，离商人不远时去卖掉多余的武器、买药水，
 * 统计每个机器人收到的同步量，以及命中、击杀、死亡、拾取、喝药水、装备武器和买卖的次数。
 *
 * 用法：pnpm bots [--count 200] [--duration 30] [--url ws://localhost:8080/ws] [--password ...] [--peaceful] [--chat]
 * duration 为 0 时一直运行，直到按 Ctrl+C。加 --peaceful 时机器人只走路、不主动打怪（怪物仍然会打它们）。
 *
 * 机器人用的账号是“机器人1”“机器人2”……，第一次运行时自动注册，之后直接登录。
 * 这些账号的密码是公开的默认值，只适合本地压测；对着公开的服务器跑时请用 --password 换一个。
 */
import { parseArgs } from 'node:util';
import { WebSocket } from 'ws';
import { SnapshotRates, summarizeSnapshotRates } from './snapshotRates';
import {
  SKILLS, canEquipClass, API_PATH, bagTotals, CHAT_VERSION, CHAT_WINDOW_MS, GAME_PROTOCOL_VERSION, attackProfile, isPistol, villageAt, villagePositions,
  CLIENT_MOVE_DISTANCE,
  CLIENT_SHOP_RANGE,
  CLOSE_MAP_MISMATCH,
  decodeServerPacket, decodeSnapshot, mulberry32, villagePosition, isWalkable, Pathfinder,
  defaultAppearance,
  encode,
  generateMap,
  isValidMoveTarget,
  ITEM_IDS,
  ITEMS,
  MAP_LAYOUT_VERSION,
  MAX_TRADE_COUNT,
  maxBuy,
  merchantPosition,
  PLAYER_MAX_HP,
  POTION_COOLDOWN_MS,
  sellProblem,
  SERVER_PORT,
  STATE_DEAD,
  STATE_MOVING,
  WS_PATH,
} from '@mmo/shared';
import type {
  MageSpell, ApiError,
  AuthRequest,
  AuthSuccess, BagSlots,
  CharacterKind,
  ClientMsg,
  EntityState,
  GameMap,
  Inventory,
  ItemId,
  Point, Faction, ServerMsg,
} from '@mmo/shared';

const { values } = parseArgs({
  options: {
    count: { type: 'string', default: '200' },
    duration: { type: 'string', default: '30' },
    url: { type: 'string', default: `ws://localhost:${SERVER_PORT}${WS_PATH}` },
    'gateway-port': { type: 'string' },
    password: { type: 'string', default: process.env.BENCH_PASSWORD || 'local-bots-only' },
    prefix: { type: 'string', default: '机器人' },
    offset: { type: 'string', default: '0' },
    scenario: { type: 'string', default: 'mixed' },
    seed: { type: 'string', default: '20261127' },
    'chat-stride': { type: 'string', default: '1' },
    peaceful: { type: 'boolean', default: false },
    chat: { type: 'boolean', default: false },
    pistols: { type: 'boolean', default: false },
    mages: { type: 'boolean', default: false },
    professions: { type: 'boolean', default: false },
  },
  allowPositionals: true,
});

const COUNT = Number(values.count);
const OFFSET = Number(values.offset), SCENARIO = values.scenario;
if (!Number.isInteger(COUNT) || COUNT < 1 || COUNT > 1000 || !Number.isSafeInteger(OFFSET) || OFFSET < 0 ||
    !['mixed', 'village', 'battle'].includes(SCENARIO)) throw new Error('人数范围 1–1000，场景可选 mixed、village、battle。');
const DURATION_S = Math.max(0, Number(values.duration) || 0);
const socketUrl = new URL(values.url);
if (values['gateway-port'] !== undefined) {
  const port = Number(values['gateway-port']);
  if (socketUrl.hostname !== '127.0.0.1' || socketUrl.protocol !== 'ws:' || socketUrl.port === '5173' ||
      !Number.isInteger(port) || port < 1024 || port > 65535 || port === 5173 || port === Number(socketUrl.port)) {
    throw new Error('网关测试仅限本机独立开发端口');
  }
  socketUrl.port = String(port);
}
const URL_WS = socketUrl.href;
const PASSWORD = values.password;
if (PASSWORD === 'local-bots-only' && !['localhost', '127.0.0.1', '[::1]'].includes(new URL(URL_WS).hostname)) {
  throw new Error('默认测试密码只用于本机。');
}
const FIGHT = !values.peaceful;
if ((values.pistols || values.mages || values.professions) && !process.send) throw new Error('职业测试装备仅允许使用独立容量测试服创建。');
function botClass(index: number) {
  if (values.professions) return (['adventurer', 'knight', 'mage', 'archer'] as const)[Math.floor(index / 2) % 4]!;
  if (values.pistols && Math.floor(index / 2) % 2 === 0) return 'archer';
  if (values.mages && index % 2 === 0) return 'mage';
  return 'adventurer';
}
const fixtureWaiters = new Map<string, () => void>();
process.on('message', (message: { fixtureReady?: string }) => {
  if (message?.fixtureReady) fixtureWaiters.get(message.fixtureReady)?.();
});
const REPORT_EVERY_MS = 5000;
/** 这么近的怪物才会去打。 */
const ENGAGE_RADIUS = 18;
/** 追击时重新发移动命令的最短间隔，以及目标离上一次命令的终点多远才重新发（和客户端一致）。 */
const CHASE_EVERY_MS = 250;
const CHASE_REORDER_DISTANCE = 1;
/** 同一只怪物追了这么久还没打死就放弃（比如它在墙后面够不着），歇一会儿再找别的。 */
const GIVE_UP_MS = 20000;
const REST_MS = 5000;
/** 这么近的掉落物才会去捡。 */
const LOOT_RADIUS = 14;
/** 朝一堆掉落物走了这么久还没捡到（比如药水带满了）就不再理它。 */
const LOOT_GIVE_UP_MS = 6000;
const LOOT_EVERY_MS = 500;
/** 血量低于这个比例时喝药水。 */
const DRINK_BELOW = 0.5;
/** 离商人这么近、又有东西要买卖时才去找他；太远就先不管。 */
const SHOP_TRIP_RADIUS = 45;
/** 药水不到这么多瓶、金币又够的时候，去商人那里补到这么多。 */
const POTIONS_WANTED = 3;
/** 去商人那里的路上重新发移动命令、到了之后连着做买卖的间隔。 */
const SHOP_EVERY_MS = 500;
/** 同时进行的登录请求数。服务端算密码哈希比较慢，开太多只会排队。 */
const LOGIN_CONCURRENCY = 8;

/** 注册和注销始终使用原服务端口，不发给独立网关。 */
function httpUrl(path: string): URL {
  const url = new URL(values.url);
  url.protocol = url.protocol === 'wss:' ? 'https:' : 'http:';
  url.pathname = path;
  return url;
}

async function postAuth(action: 'register' | 'login', body: AuthRequest): Promise<{ status: number; data: Partial<AuthSuccess & ApiError> }> {
  const res = await fetch(httpUrl(`${API_PATH}/${action}`), {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify(body),
    signal: AbortSignal.timeout(60000),
  });
  const data = (await res.json().catch(() => ({}))) as Partial<AuthSuccess & ApiError>;
  return { status: res.status, data };
}

/** 拿到第 index 个机器人的会话令牌：先注册，账号已经存在（之前压测留下的）就改为登录。 */
async function obtainToken(index: number): Promise<string> {
  const body: AuthRequest = { username: `${values.prefix}${index}`, password: PASSWORD };
  let res = await postAuth('register', body);
  if (res.status === 200) {
    const prepared = values.pistols || values.mages || values.professions ? new Promise<void>((resolve, reject) => {
      const timeout = setTimeout(() => reject(new Error('开发测试装备准备超时')), 30_000);
      fixtureWaiters.set(body.username, () => {
        clearTimeout(timeout); fixtureWaiters.delete(body.username); resolve();
      });
    }) : Promise.resolve();
    const role = botClass(index);
    process.send?.({ registered: body.username, role, pistol: values.pistols && role === 'archer', mage: values.mages && role === 'mage' });
    await prepared;
  }
  if (res.status === 409) res = await postAuth('login', body);
  if (typeof res.data.token !== 'string') {
    throw new Error(`${body.username} 登录失败（${res.status}）：${res.data.message ?? '没有返回令牌'}`);
  }
  return res.data.token;
}

async function obtainTokens(count: number): Promise<string[]> {
  const tokens = new Array<string>(count);
  let next = 0;
  const worker = async (): Promise<void> => {
    while (next < count) {
      const i = next++;
      tokens[i] = await obtainToken(OFFSET + i + 1);
    }
  };
  await Promise.all(Array.from({ length: Math.min(LOGIN_CONCURRENCY, count) }, worker));
  return tokens;
}

let map: GameMap | null = null;
let finder: Pathfinder | undefined;
let rally: Point | undefined;

function rallyPoint(map: GameMap): Point {
  const a = villagePosition(map.size, 'stonewatch'), b = villagePosition(map.size, 'tidebound');
  if (SCENARIO === 'village') return { x: a.x + 0.5, z: a.z + 0.5 };
  const mid = Math.floor((a.x + b.x) / 2);
  for (let r = 0; r < 10; r++) for (let dx = -r; dx <= r; dx++) for (let dz = -r; dz <= r; dz++) {
    const x = mid + dx + 0.5, z = a.z + dz + 0.5;
    if (isWalkable(map, x, z)) return { x, z };
  }
  throw new Error('找不到团战集合点');
}

/** 机器人视野里的一个玩家或怪物。 */
interface Seen {
  kind: CharacterKind;
  x: number;
  z: number;
  state: EntityState;
  faction?: Faction;
}

class Bot {
  chatReceived = 0;
  chatErrors = 0;
  private nextChatAt = Infinity;
  private chatSeq = 0;
  selfId = -1;
  x = 0;
  z = 0;
  ready = false;
  closed = false;
  /** 视野内的玩家和怪物，包括自己。 */
  readonly visible = new Map<number, Seen>();
  private visiblePlayers = 0;
  maxOtherPlayers = 0;
  /** 视野内地上的物品。 */
  readonly drops = new Map<number, Point>();
  snaps = 0;
  lastSnapshotAt = 0;
  brokenFrames = 0;
  pvpHits = 0;
  private lastFrame = 0;
  private faction: Faction;
  private mana = 0;
  fractionalManaUpdates = 0;
  private casting = false;
  private nextSpellAt = 0;
  private spellIndex = 0;
  private readonly spellCooldowns = new Map<MageSpell, number>();
  private get mage(): boolean { return !values.pistols && botClass(this.index) === 'mage'; }
  private readonly random: () => number;
  bytes = 0;
  /** 快照里出现、但没有先收到 enter 的实体数。应该一直是 0。 */
  unknownInSnap = 0;
  hitsDealt = 0;
  pistolShots = 0;
  reloadsCompleted = 0;
  private reloading = false;
  hitsTaken = 0;
  kills = 0;
  deaths = 0;
  /** 捡到的物品堆数、金币数，和喝掉的药水数。 */
  pickups = 0;
  goldGained = 0;
  potionsUsed = 0;
  /** 捡到的武器数，和把武器拿到手里的次数。 */
  weaponsGained = 0;
  equips = 0;
  /** 现在手里拿着的武器。 */
  weapon: ItemId | null = null;
  nextMoveAt = 0;
  private hp = PLAYER_MAX_HP;
  private inventory: Inventory | null = null;
  private slots: BagSlots = [];
  /** 和商人做成的买、卖的次数。 */
  buys = 0;
  sells = 0;
  private nextPotionAt = 0;
  private nextEquipAt = 0;
  private equipSeq = 0;
  private nextShopAt = 0;
  private lootId = 0;
  private lootSince = 0;
  private nextLootAt = 0;
  /** 试过但捡不起来的掉落物，不再去捡。 */
  private readonly ignoredDrops = new Set<number>();
  private moving = false;
  private dead = false;
  private targetId = 0;
  private engagedAt = 0;
  private nextChaseAt = 0;
  private chaseTo: Point | null = null;
  private restUntil = 0;
  /** 每个实体最近一次是被谁打中的，用来判断怪物是不是自己打死的。 */
  private readonly lastAttacker = new Map<number, number>();
  private destination: Point | null = null;
  private readonly ws: WebSocket;

  constructor(private readonly index: number, token: string) {
    this.random = mulberry32(Number(values.seed) ^ Math.imul(index, 2654435761));
    this.faction = SCENARIO === 'village' || index % 2 ? 'stonewatch' : 'tidebound';
    this.ws = new WebSocket(URL_WS);
    this.ws.on('open', () => this.send({ t: 'join', token, mapVersion: MAP_LAYOUT_VERSION, protocolVersion: GAME_PROTOCOL_VERSION,
      ...(values.chat ? { chatVersion: CHAT_VERSION } : {}) }));
    this.ws.on('message', (data, binary) => {
      if (binary) {
        const bytes = Array.isArray(data) ? Buffer.concat(data) : data instanceof ArrayBuffer ? new Uint8Array(data) : data;
        this.bytes += bytes.byteLength;
        const frame = decodeSnapshot(bytes);
        if (!frame || (frame.base && frame.base !== this.lastFrame)) {
          this.brokenFrames++;
          this.lastFrame = 0;
          this.send({ t: 'syncReady' });
          return;
        }
        this.lastFrame = frame.seq;
        this.onMessage({ t: 'snap', time: frame.time, entities: frame.entities });
      } else {
        const raw = data.toString();
        this.bytes += Buffer.byteLength(raw);
        for (const msg of decodeServerPacket(raw)) this.onMessage(msg);
      }
    });
    this.ws.on('close', (code) => {
      if (code === CLOSE_MAP_MISMATCH) console.error(`[bot ${index}] 地图版本不一致`);
      this.closed = true;
      this.ready = false;
    });
    this.ws.on('error', (err) => {
      if (!this.closed) console.error(`[bot ${index}] ${err.message}`);
      this.closed = true;
    });
  }

  close(): void {
    this.ws.close();
  }

  private send(msg: ClientMsg): void {
    if (this.ws.readyState === WebSocket.OPEN) this.ws.send(encode(msg));
  }

  private onMessage(msg: ServerMsg): void {
    switch (msg.t) {
      case 'createCharacter':
        this.send({ t: 'chooseCharacter', classId: botClass(this.index), faction: this.faction, appearance: defaultAppearance(this.index % 3 ? 'male' : 'female') });
        break;
      case 'welcome':
        if (msg.mapVersion !== MAP_LAYOUT_VERSION || msg.protocolVersion !== GAME_PROTOCOL_VERSION) {
          this.ws.close(CLOSE_MAP_MISMATCH, '地图版本不一致');
          return;
        }
        this.selfId = msg.selfId;
        if (values.chat && msg.chatVersion === CHAT_VERSION && this.index % Math.max(1, Number(values['chat-stride'])) === 0)
          this.nextChatAt = Date.now() + 800 + this.index % 100 * 11;
        map ??= generateMap(msg.seed);
        finder ??= new Pathfinder(map);
        rally ??= rallyPoint(map);
        this.send({ t: 'syncReady' });
        // 刚进入世界时，服务器那边药水先走一轮冷却。
        this.nextPotionAt = Date.now() + POTION_COOLDOWN_MS;
        break;
      case 'chatMessage':
        this.chatReceived++;
        break;
      case 'chatError':
        this.chatErrors++;
        break;
      case 'enter':
        for (const e of msg.entities) {
          if (e.kind === 'drop') {
            this.drops.set(e.id, { x: e.x, z: e.z });
            continue;
          }
          if (e.kind === 'player' && e.id !== this.selfId && !this.visible.has(e.id)) {
            this.maxOtherPlayers = Math.max(this.maxOtherPlayers, ++this.visiblePlayers);
          }
          this.visible.set(e.id, { kind: e.kind, x: e.x, z: e.z, state: e.state, faction: e.faction });
          if (e.id === this.selfId) {
            if (e.faction) this.faction = e.faction;
            this.onSelfState(e.x, e.z, e.state, e.hp);
          }
        }
        break;
      case 'leave':
        for (const id of msg.ids) {
          if (id !== this.selfId && this.visible.get(id)?.kind === 'player') this.visiblePlayers--;
          this.visible.delete(id);
          this.drops.delete(id);
          this.ignoredDrops.delete(id);
          this.lastAttacker.delete(id);
        }
        break;
      case 'snap':
        this.snaps++;
        this.lastSnapshotAt = Date.now();
        snapshotRates?.receive(this.index - OFFSET - 1, performance.now());
        for (const [id, x, z, state, hp] of msg.entities) {
          const seen = this.visible.get(id);
          if (!seen) {
            this.unknownInSnap++;
            continue;
          }
          if (state === STATE_DEAD && seen.state !== STATE_DEAD && seen.kind === 'monster') {
            if (this.lastAttacker.get(id) === this.selfId) this.kills++;
          }
          seen.x = x;
          seen.z = z;
          seen.state = state;
          if (id === this.selfId) this.onSelfState(x, z, state, hp);
        }
        break;
      case 'hit':
        if (msg.from === this.selfId && msg.shot && !msg.shot.staff && !msg.shot.bow) this.pistolShots++;
        if (msg.from === this.selfId) this.hitsDealt++;
        if (msg.from === this.selfId && this.visible.get(msg.to)?.kind === 'player') this.pvpHits++;
        if (msg.to === this.selfId) this.hitsTaken++;
        this.lastAttacker.set(msg.to, msg.from);
        break;
      case 'firearmState':
        this.reloading = msg.reloadUntil !== null;
        break;
      case 'reloadPose':
        if (msg.id === this.selfId && msg.completed) this.reloadsCompleted++;
        break;
      case 'inv':
        this.slots = msg.slots;
        this.onInventory(bagTotals(msg), msg.equipment.mainHand ?? null);
        break;
      case 'manaState':
        this.mana = msg.mana;
        if (!Number.isInteger(msg.mana)) this.fractionalManaUpdates++;
        break;
      case 'castState': if (msg.id === this.selfId) this.casting = !!msg.cast; break;
      case 'equipment':
      case 'creationError':
      case 'progression':
      case 'quests':
      case 'skillState':
      case 'skillError':
      case 'level':
      case 'effects':
      case 'bossStatus':
      case 'bossCast':
      case 'targetCleared':
      case 'heal':
      case 'pong':
        break;
    }
  }

  /**
   * 和上一次的背包比，看出刚才发生了什么。手里的武器也算在内，装备、卸下不算得失。
   * 金币少了一定是买了东西；金币多了、同时别的东西少了是卖了东西；
   * 其余多出来的是捡到的，药水少了是喝掉的。服务器每件事各发一次背包，不会混在一起。
   */
  private onInventory(items: Inventory, weapon: ItemId | null): void {
    const before = this.inventory;
    const weaponBefore = this.weapon;
    this.inventory = items;
    this.weapon = weapon;
    if (!before) return;
    if (weapon && weapon !== weaponBefore) this.equips++;
    const delta = (id: ItemId): number =>
      (items[id] ?? 0) + (weapon === id ? 1 : 0) - (before[id] ?? 0) - (weaponBefore === id ? 1 : 0);
    const gold = delta('gold');
    if (gold < 0) {
      this.buys++;
      return;
    }
    if (gold > 0 && ITEM_IDS.some((id) => id !== 'gold' && delta(id) < 0)) {
      this.sells++;
      return;
    }
    for (const id of ITEM_IDS) {
      const gained = delta(id);
      if (gained <= 0) continue;
      this.pickups++;
      if (id === 'gold') this.goldGained += gained;
      else if (ITEMS[id].weapon) this.weaponsGained += gained;
    }
    const potions = delta('potion');
    if (potions < 0) {
      this.potionsUsed -= potions;
      this.nextPotionAt = Date.now() + POTION_COOLDOWN_MS;
    }
  }

  private onSelfState(x: number, z: number, state: EntityState, hp: number): void {
    this.x = x;
    this.z = z;
    this.hp = hp;
    this.moving = state === STATE_MOVING;
    this.ready = true;
    const dead = state === STATE_DEAD;
    if (dead && !this.dead) {
      this.deaths++;
      this.targetId = 0;
      this.lootId = 0;
      this.destination = null;
    }
    this.dead = dead;
  }

  /**
   * 每 100 毫秒调用一次：死了就等复活，血少了喝药水，手头没有怪物时先捡东西，
   * 离商人不远又有东西要买卖就去找他，附近有怪物就打，否则随机走动。
   */
  act(now: number): void {
    if (!this.ready || !map) return;
    if (now >= this.nextChatAt) {
      const channel = (['nearby', 'world', 'whisper', 'alliance'] as const)[this.chatSeq % 4];
      const dest = channel === 'whisper' ? { channel, to: values.prefix + (OFFSET + (this.index - OFFSET + 1) % COUNT + 1) } : { channel };
      this.send({ ...dest, t: 'chatSend', requestId: ++this.chatSeq, text: '机器人通信测试' });
      this.nextChatAt = now + Math.ceil(CHAT_WINDOW_MS / 4) + 250;
    }
    if (this.dead) return;
    this.drink(now);
    if (this.casting) return;
    this.arm(now);
    if (SCENARIO !== 'mixed') {
      if (SCENARIO === 'battle' && rally && Math.hypot(this.x - rally.x, this.z - rally.z) < 14) {
        if (!this.targetId && this.loot(now, map)) return;
        if (FIGHT && this.fight(now, map)) return;
      }
      this.assemble(now, map);
      return;
    }
    if (this.targetId === 0 && this.loot(now, map)) return;
    if (this.targetId === 0 && this.shop(now, map)) return;
    if (FIGHT && this.fight(now, map)) return;
    this.wander(now, map);
  }

  private drink(now: number): void {
    if (this.mage && this.mana <= 65 && now >= this.nextPotionAt && (this.inventory?.mana_potion ?? 0)) {
      this.nextPotionAt = now + POTION_COOLDOWN_MS; this.send({ t: 'use', item: 'mana_potion' }); return;
    }
    if (now < this.nextPotionAt || this.hp > PLAYER_MAX_HP * DRINK_BELOW) return;
    if ((this.inventory?.potion ?? 0) < 1) return;
    // 先按一秒算，等服务器确认喝掉了再按真正的冷却时间算。
    this.nextPotionAt = now + 1000;
    this.send({ t: 'use', item: 'potion' });
  }

  /** 空着手、背包里有武器时，把它拿到手里。 */
  private arm(now: number): void {
    if (this.weapon || !this.inventory || now < this.nextEquipAt) return;
    const index = this.slots.findIndex(stack => stack && !!ITEMS[stack.item].weapon && canEquipClass(botClass(this.index), stack.item));
    const item = this.slots[index]?.item;
    if (!item) return;
    this.nextEquipAt = now + 1000;
    this.send({ t: 'equip', item, index, requestId: ++this.equipSeq });
  }

  /**
   * 现在最想和商人做的一笔买卖，没有时返回 null。
   * 先卖掉多余的武器（手里有一把就够了），空着手又买得起就买一把，再把药水补到 POTIONS_WANTED 瓶。
   */
  private nextTrade(items: Inventory): ClientMsg | null {
    const weapons = ITEM_IDS.filter((id) => ITEMS[id].weapon);
    for (const id of weapons) {
      // 空着手时留一把，arm() 会把它拿起来。
      const spare = Math.min(MAX_TRADE_COUNT, (items[id] ?? 0) - (this.weapon ? 0 : 1));
      if (spare > 0 && sellProblem(items, id, spare) === null) return { t: 'sell', item: id, count: spare };
    }
    if (!this.weapon && !weapons.some((id) => (items[id] ?? 0) > 0)) {
      const id = weapons.find((w) => maxBuy(items, w, this.slots) >= 1);
      if (id) return { t: 'buy', item: id, count: 1 };
    }
    const potions = Math.min(POTIONS_WANTED - (items.potion ?? 0), maxBuy(items, 'potion', this.slots));
    if (potions > 0) return { t: 'buy', item: 'potion', count: potions };
    return null;
  }

  /**
   * 找商人买卖：离他不远、又有买卖可做时走过去，到了跟前一笔一笔地做。
   * 返回 false 表示现在不用去。和真正的客户端一样，走到 CLIENT_SHOP_RANGE 以内才发请求。
   */
  private shop(now: number, map: GameMap): boolean {
    if (!this.inventory) return false;
    const merchant = merchantPosition(map.size, this.faction);
    const distance = Math.hypot(merchant.x - this.x, merchant.z - this.z);
    if (distance > SHOP_TRIP_RADIUS) return false;
    const trade = this.nextTrade(this.inventory);
    if (!trade) return false;
    if (now < this.nextShopAt) return true;
    this.nextShopAt = now + SHOP_EVERY_MS;
    if (distance <= CLIENT_SHOP_RANGE) {
      this.send(trade);
    } else if (isValidMoveTarget(map, this.x, this.z, merchant.x, merchant.z + 1, CLIENT_MOVE_DISTANCE)) {
      this.send({ t: 'moveTo', x: merchant.x, z: merchant.z + 1 });
    } else {
      return false;
    }
    return true;
  }

  /**
   * 捡东西：走到最近的一堆掉落物那里，走近了服务器会自动让角色捡起来。
   * 返回 false 表示附近没有要捡的东西。
   */
  private loot(now: number, map: GameMap): boolean {
    let drop = this.lootId !== 0 ? this.drops.get(this.lootId) : undefined;
    if (drop && now - this.lootSince > LOOT_GIVE_UP_MS) {
      this.ignoredDrops.add(this.lootId);
      drop = undefined;
    }
    if (!drop) {
      this.lootId = 0;
      let bestDistance = LOOT_RADIUS;
      for (const [id, d] of this.drops) {
        if (this.ignoredDrops.has(id)) continue;
        const distance = Math.hypot(d.x - this.x, d.z - this.z);
        if (distance < bestDistance) {
          bestDistance = distance;
          this.lootId = id;
          drop = d;
        }
      }
      if (!drop) return false;
      this.lootSince = now;
      this.nextLootAt = 0;
    }
    if (now < this.nextLootAt) return true;
    this.nextLootAt = now + LOOT_EVERY_MS;
    if (isValidMoveTarget(map, this.x, this.z, drop.x, drop.z, CLIENT_MOVE_DISTANCE)) {
      this.send({ t: 'moveTo', x: drop.x, z: drop.z });
    } else {
      this.ignoredDrops.add(this.lootId);
      this.lootId = 0;
    }
    return true;
  }

  /**
   * 打怪。和真正的客户端一样：选中目标后自己走过去，走到攻击距离内停下，伤害由服务端判定。
   * 返回 false 表示现在没有可打的怪物。
   */
  private fight(now: number, map: GameMap): boolean {
    let target = this.targetId !== 0 ? this.visible.get(this.targetId) : undefined;
    if (this.targetId !== 0 && (!target || target.state === STATE_DEAD || now - this.engagedAt > GIVE_UP_MS)) {
      // 目标死了、离开了视野，或者追了太久。
      if (target?.state !== STATE_DEAD) this.send({ t: 'target', id: 0 });
      if (target && target.state !== STATE_DEAD) this.restUntil = now + REST_MS;
      this.targetId = 0;
      target = undefined;
    }
    if (!target) {
      if (now < this.restUntil) return false;
      let bestDistance = ENGAGE_RADIUS;
      for (const [id, e] of this.visible) {
        if (e.state === STATE_DEAD || (e.kind !== 'monster' && !(SCENARIO === 'battle' && e.faction && e.faction !== this.faction))) continue;
        const d = Math.hypot(e.x - this.x, e.z - this.z);
        if (d < bestDistance) {
          bestDistance = d;
          this.targetId = id;
          target = e;
        }
      }
      if (!target) return false;
      this.engagedAt = now;
      this.nextChaseAt = 0;
      this.chaseTo = null;
      this.send({ t: 'target', id: this.targetId });
    }

    if (now < this.nextChaseAt) return true;
    const gear = this.weapon ? { mainHand: this.weapon } : {};
    const pistol = isPistol(gear);
    if ((pistol || this.mage) && villageAt(villagePositions(map.size), this.x, this.z)) {
      this.targetId = 0;
      this.send({ t: 'target', id: 0 });
      return false;
    }
    if (!this.mage && pistol && this.reloading && !this.moving) return true;
    const profile = attackProfile(gear, values.professions ? 30 : 1);
    if (finder?.lineOfSight(this.x, this.z, target.x, target.z) &&
      Math.hypot(target.x - this.x, target.z - this.z) <= (this.moving ? profile.stopRange : profile.holdRange)) {
      // 够近就停下，避免移动射击的伤害折扣。
      this.chaseTo = null;
      if (values.professions && !this.mage && now >= this.nextSpellAt) {
        const role = botClass(this.index);
        const choices = role === 'archer' ? ['mark','powerShot','flurry','multiShot','arrowRain'] as const
          : role === 'knight' ? ['shieldBash','taunt','holyGuard','holyShock','pledge','bastion'] as const
          : ['chargedStrike','armorBreak','whirlwind','battleFury','guard'] as const;
        this.send({ t: 'skill', skill: choices[this.spellIndex++ % choices.length]! });
        this.nextSpellAt = now + 2400;
      }
      if (this.mage && !this.moving && now >= this.nextSpellAt) {
        const choices: MageSpell[] = ['fireBolt', 'frostBolt', 'arcaneShield', 'arcaneBurst'];
        if (values.professions) choices.push('manaFlow', 'starfall');
        const skill = choices[this.spellIndex++ % choices.length];
        this.nextSpellAt = now + 1000;
        if (now >= (this.spellCooldowns.get(skill) ?? 0) && this.mana >= SKILLS[skill].manaCost!) {
          this.send({ t: 'skill', skill }); this.spellCooldowns.set(skill, now + SKILLS[skill].cooldownMs);
        }
      }
      if (this.moving) {
        this.nextChaseAt = now + CHASE_EVERY_MS;
        this.send({ t: 'moveTo', x: this.x, z: this.z });
      }
      return true;
    }
    // 正朝目标走、目标也没怎么动时，不用重复发。
    const to = this.chaseTo;
    if (this.moving && to && Math.hypot(target.x - to.x, target.z - to.z) <= CHASE_REORDER_DISTANCE) return true;
    this.nextChaseAt = now + CHASE_EVERY_MS;
    if (isValidMoveTarget(map, this.x, this.z, target.x, target.z, CLIENT_MOVE_DISTANCE)) {
      this.chaseTo = { x: target.x, z: target.z };
      this.send({ t: 'moveTo', x: target.x, z: target.z });
    }
    return true;
  }

  private assemble(now: number, map: GameMap): void {
    if (!rally || !finder || now < this.nextMoveAt) return;
    this.nextMoveAt = now + 700 + this.random() * 1500;
    const angle = this.random() * Math.PI * 2, radius = this.random() * 5;
    const proposed = { x: rally.x + Math.cos(angle) * radius, z: rally.z + Math.sin(angle) * radius };
    const goal = isWalkable(map, proposed.x, proposed.z) ? proposed : rally;
    const path = finder.findPath(this.x, this.z, goal.x, goal.z);
    if (!path) return;
    let target: Point = this;
    for (const p of path.slice(1)) {
      if (isValidMoveTarget(map, this.x, this.z, p.x, p.z, CLIENT_MOVE_DISTANCE)) target = p;
      else {
        const dx = p.x - target.x, dz = p.z - target.z;
        const fraction = Math.min(1, 25 / Math.hypot(dx, dz));
        const x = target.x + dx * fraction, z = target.z + dz * fraction;
        if (isValidMoveTarget(map, this.x, this.z, x, z, CLIENT_MOVE_DISTANCE)) target = { x, z };
        break;
      }
    }
    if (target !== this) this.send({ t: 'moveTo', x: target.x, z: target.z });
  }

  /** 朝一个随机的远处目的地走，每次走一段，到了再换目的地。 */
  private wander(now: number, map: GameMap): void {
    if (now < this.nextMoveAt) return;
    this.nextMoveAt = now + 500 + this.random() * 2500;

    if (!this.destination || Math.hypot(this.destination.x - this.x, this.destination.z - this.z) < 6) {
      this.destination = { x: this.random() * map.size, z: this.random() * map.size };
    }
    const dx = this.destination.x - this.x;
    const dz = this.destination.z - this.z;
    const dist = Math.hypot(dx, dz);
    const step = Math.min(dist, 20 + this.random() * 30);
    for (let attempt = 0; attempt < 8; attempt++) {
      const x = this.x + (dx / dist) * step + (this.random() - 0.5) * 8;
      const z = this.z + (dz / dist) * step + (this.random() - 0.5) * 8;
      if (isValidMoveTarget(map, this.x, this.z, x, z, CLIENT_MOVE_DISTANCE)) {
        this.send({ t: 'moveTo', x, z });
        return;
      }
    }
  }
}

// 先让所有机器人登录完，再开始计时，这样统计的只是游戏内的同步。
console.log(`[bots] 正在为 ${COUNT} 个机器人注册或登录…`);
const loginStartedAt = Date.now();
let tokens: string[];
try {
  tokens = await obtainTokens(COUNT);
} catch (err) {
  console.error(`[bots] ${(err as Error).message}`);
  process.exit(1);
}
console.log(`[bots] 登录完成，用时 ${((Date.now() - loginStartedAt) / 1000).toFixed(1)} 秒`);

const bots: Bot[] = [];
const startedAt = Date.now();
let steadyAt = 0, announced = false, finishing = false;
let snapshotRates: SnapshotRates | undefined;
let endTimer: NodeJS.Timeout | undefined;
let lastReportAt = startedAt;
let lastSnaps = 0;
let lastBytes = 0;
const totals = () => bots.reduce((sum, b) => ({
  hits: sum.hits + b.hitsDealt, pvpHits: sum.pvpHits + b.pvpHits, pickups: sum.pickups + b.pickups,
  pistolShots: sum.pistolShots + b.pistolShots, reloadsCompleted: sum.reloadsCompleted + b.reloadsCompleted,
  snapshots: sum.snapshots + b.snaps, chat: sum.chat + b.chatReceived,
}), { hits: 0, pvpHits: 0, pickups: 0, snapshots: 0, chat: 0, pistolShots: 0, reloadsCompleted: 0 });
let initial = totals();

console.log(`[bots] 连接 ${COUNT} 个机器人到 ${URL_WS}` + (DURATION_S > 0 ? `，运行 ${DURATION_S} 秒` : ''));

// 分批连接，避免一瞬间建立几百个连接。
const spawnTimer = setInterval(() => {
  for (let i = 0; i < 20 && bots.length < COUNT; i++) bots.push(new Bot(OFFSET + bots.length + 1, tokens[bots.length]));
  if (bots.length >= COUNT) clearInterval(spawnTimer);
}, 100);

const moveTimer = setInterval(() => {
  const now = Date.now();
  for (const bot of bots) bot.act(now);
  if (finishing) return;
  if (bots.some(b => b.closed || (steadyAt && now - b.lastSnapshotAt > 5000)) || (!announced && now - startedAt > 120000)) {
    void finish(true);
  } else if (!announced && bots.length === COUNT && bots.every(b => b.ready && b.snaps > 0)) {
    announced = true;
    if (process.send) process.send({ ready: true });
    else startMeasurement();
  }
}, 100);

function startMeasurement(): void {
  if (steadyAt || !announced) return;
  steadyAt = Date.now();
  snapshotRates = new SnapshotRates(COUNT, performance.now());
  initial = totals();
  report('全员就绪');
  if (DURATION_S > 0) endTimer = setTimeout(() => void finish(), DURATION_S * 1000);
}
process.on('message', msg => { if (msg === 'start') startMeasurement(); });

function report(label: string): void {
  const now = Date.now();
  const online = bots.filter((b) => b.ready);
  const n = Math.max(1, online.length);
  let visibleSum = 0;
  let visibleMax = 0;
  let snaps = 0;
  let bytes = 0;
  let unknown = 0;
  let hitsDealt = 0;
  let hitsTaken = 0;
  let kills = 0;
  let deaths = 0;
  let pickups = 0;
  let gold = 0;
  let potionsUsed = 0;
  let weapons = 0;
  let equips = 0;
  let armed = 0;
  let buys = 0;
  let sells = 0;
  let dropsSum = 0;
  for (const b of bots) {
    snaps += b.snaps;
    bytes += b.bytes;
    unknown += b.unknownInSnap;
    hitsDealt += b.hitsDealt;
    hitsTaken += b.hitsTaken;
    kills += b.kills;
    deaths += b.deaths;
    pickups += b.pickups;
    gold += b.goldGained;
    potionsUsed += b.potionsUsed;
    weapons += b.weaponsGained;
    equips += b.equips;
    buys += b.buys;
    sells += b.sells;
  }
  for (const b of online) {
    if (b.weapon) armed++;
    dropsSum += b.drops.size;
    visibleSum += b.visible.size;
    visibleMax = Math.max(visibleMax, b.visible.size);
  }
  const seconds = Math.max(0.001, (now - lastReportAt) / 1000);
  console.log(
    `[bots] ${label} 在线 ${online.length}/${COUNT} | 视野内实体 平均 ${(visibleSum / n).toFixed(1)} 最多 ${visibleMax} ` +
      `掉落物 平均 ${(dropsSum / n).toFixed(1)} | ` +
      `每个机器人 ${((snaps - lastSnaps) / seconds / n).toFixed(1)} 快照/秒 ${((bytes - lastBytes) / seconds / n / 1024).toFixed(2)} KB/秒 | ` +
      `快照里的未知实体 ${unknown} | 累计 命中 ${hitsDealt} 被命中 ${hitsTaken} 击杀 ${kills} 死亡 ${deaths} ` +
      `拾取 ${pickups} 堆（金币 ${gold}，武器 ${weapons}）喝药水 ${potionsUsed} 装备武器 ${equips} 次（现在 ${armed} 个拿着武器）` +
      ` 找商人 买 ${buys} 次 卖 ${sells} 次` +
      (values.chat ? ` | 聊天收到 ${bots.reduce((n, b) => n + b.chatReceived, 0)} 次，拒绝 ${bots.reduce((n, b) => n + b.chatErrors, 0)} 次` : ''),
  );
  lastReportAt = now;
  lastSnaps = snaps;
  lastBytes = bytes;
}

const reportTimer = setInterval(() => {
  report(`${Math.round((Date.now() - startedAt) / 1000)}s`);
}, REPORT_EVERY_MS);

async function finish(failed = false): Promise<void> {
  if (finishing) return;
  finishing = true;
  const samples = snapshotRates?.finish(performance.now()) ?? null;
  snapshotRates = undefined;
  clearTimeout(endTimer);
  clearInterval(spawnTimer);
  clearInterval(moveTimer);
  clearInterval(reportTimer);
  report('结束');
  const final = totals();
  const result = {
    online: bots.filter(b => b.ready && !b.closed).length, seconds: steadyAt ? Math.round((Date.now() - steadyAt) / 1000) : 0,
    fractionalManaUpdates: bots.reduce((n, b) => n + b.fractionalManaUpdates, 0),
    unknown: bots.reduce((n, b) => n + b.unknownInSnap, 0), brokenFrames: bots.reduce((n, b) => n + b.brokenFrames, 0),
    hits: final.hits - initial.hits, pvpHits: final.pvpHits - initial.pvpHits,
    pistolShots: final.pistolShots - initial.pistolShots, reloadsCompleted: final.reloadsCompleted - initial.reloadsCompleted,
    pickups: final.pickups - initial.pickups, snapshots: final.snapshots - initial.snapshots, chat: final.chat - initial.chat,
    maxOtherPlayers: Math.max(0, ...bots.map(b => b.maxOtherPlayers)),
    atRally: rally ? bots.filter(b => Math.hypot(b.x - rally!.x, b.z - rally!.z) <= 16).length : 0,
  };
  console.log('[bots] 结果', JSON.stringify({
    ...result, snapshotRates: summarizeSnapshotRates([samples], COUNT, result.snapshots),
  }));
  if (process.send && !failed) {
    // 等总控在所有连接仍在场时读完最终统计，退出产生的离场广播不计入稳态。
    await new Promise<void>(resolve => {
      const release = () => { clearTimeout(timer); process.off('message', release); resolve(); };
      const timer = setTimeout(release, 6500);
      process.on('message', release);
      process.send!({ result, samples });
    });
  } else process.send?.({ result, samples });
  try {
    const res = await fetch(httpUrl('/stats'), { signal: AbortSignal.timeout(2000) });
    if (res.ok) console.log(`[bots] 服务端统计 ${JSON.stringify(await res.json())}`);
  } catch {
    // 统计接口只是辅助信息，取不到不影响结果。
  }
  for (const bot of bots) bot.close();
  for (let i = 0; i < tokens.length; i += 12) await Promise.allSettled(tokens.slice(i, i + 12).map(token =>
    fetch(httpUrl(`${API_PATH}/logout`), { method: 'POST', headers: { authorization: `Bearer ${token}` }, signal: AbortSignal.timeout(3000) })));
  process.exitCode = failed || result.online !== COUNT || result.unknown || result.brokenFrames ? 1 : 0;
  process.disconnect?.();
}

process.on('SIGINT', () => void finish(true));
process.on('SIGTERM', () => void finish(true));
