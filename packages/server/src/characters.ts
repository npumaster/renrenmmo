import type { MilitaryEvent, Results } from './military';
import { saveResults } from './militaryStore';
import { allocationProblem, readFocus, isCharacterClass, maxMana, playerMaxHp, readMana, type AttributeAllocation } from '@mmo/shared';
import { copyBag, weekKey } from '@mmo/shared';
import type { VillageAssets } from '@mmo/shared';
import { writeRelicChange } from './relicStore';
import type { RelicChange } from './relicStore';
import { randomUUID } from 'node:crypto';
import { weaponGem, sumAttributes, equipmentAttributes, EMPTY_ALLOCATION, bagTotals, cloneSlots, isFaction, levelForXp, normalizeUsername, readAffixMap, readBag, readEnhanceMap, readEquipment, readAppearance, readExpedition, readQuestState, readRunePouch, sanitizeInventory, sanitizeXp, WAREHOUSE_BASE_SIZE, WAREHOUSE_MAX_SIZE } from '@mmo/shared';
import type { AffixMap, Appearance, CharacterProfile, BagSlots, EnhanceMap, Equipment, ExpeditionProgress, Inventory, ItemId, Point, QuestState, RunePouch } from '@mmo/shared';
import { ChestConflictError, isPlainInventory, storedAttributes, writeLootTransfer } from './pvpLoot';
import type { LootTransfer } from './pvpLoot';
import { dragonDropKey, dragonMageDropKey } from './dragonChallenge';
import type { DragonBattle } from './dragonChallenge';
import { writeDragonBattle } from './dragonStore';
import { Durations } from './metrics';

/** 角色要存档的状态：位置、血量、背包和手里的武器。hp 为 0 表示下线时是死亡状态。 */
export interface CharacterState {
  mana?: number;
  focus?: number;
  x: number;
  z: number;
  hp: number;
  assets?: VillageAssets;
  items: Inventory;
  /** 手里拿的武器，空手是 null。 */
  weapon: ItemId | null;
  slots?: BagSlots;
  equipment?: Equipment;
  /** 装备位的随机词条，与 equipment 平行保存。 */
  equipmentAffixes?: AffixMap;
  /** 装备位的强化等级，与 equipment 平行保存。 */
  equipmentEnhance?: EnhanceMap;
  weaponGem?: import('@mmo/shared').GemId;
  pickaxe?: import('@mmo/shared').Pickaxe;
  /** 符文袋；和背包一样随物品事务一起落库。 */
  runes?: RunePouch;
  expedition?: ExpeditionProgress;
  xp?: number;
  quests?: QuestState;
}
export type Vitals = Pick<CharacterState, 'x' | 'z' | 'hp' | 'mana' | 'focus'>;

/** 从库里读出来的存档。hp 为 null 表示这个角色还没存过血量。 */
export interface SavedCharacter {
  mines?: import('@mmo/shared').ChestState[];
  attributes?: AttributeAllocation;
  mana?: number;
  focus?: number;
  x: number;
  z: number;
  hp: number | null;
  assets?: VillageAssets;
  items: Inventory;
  weapon: ItemId | null;
  slots?: BagSlots;
  equipment?: Equipment;
  equipmentAffixes?: AffixMap;
  equipmentEnhance?: EnhanceMap;
  weaponGem?: import('@mmo/shared').GemId;
  pickaxe?: import('@mmo/shared').Pickaxe;
  runes?: RunePouch;
  profile?: CharacterProfile;
  reshapeVersion?: string;
  parcel?: { items: (import('@mmo/shared').BagStack | {rune:string})[]; version: string };
  expedition?: ExpeditionProgress;
  xp?: number;
  quests?: QuestState;
}

/**
 * 根据存档决定进入世界时的位置和血量。没有给出的项由世界决定（随机出生点、满血）。
 * - 没有存档：都不给。
 * - 存档是死亡状态（0 血）：都不给，相当于在出生点满血复活。
 * - 存的位置不可走（比如换了地图种子）：只保留血量。
 *
 * 背包和手里的武器不在这里处理：不管是哪种情况，存档里的物品都原样带进世界。
 */
export function spawnFromSave(
  saved: SavedCharacter | null,
  walkable: (x: number, z: number) => boolean,
): { spawn?: { x: number; z: number }; hp?: number } {
  if (!saved) return {};
  if (saved.hp !== null && saved.hp <= 0) return {};
  return {
    spawn: walkable(saved.x, saved.z) ? { x: saved.x, z: saved.z } : undefined,
    hp: saved.hp ?? undefined,
  };
}

/** CharacterStore 用到的数据库接口。pg 的 Pool 满足它，测试里可以换成假的。 */
export interface Queryable {
  query(text: string, params: unknown[]): Promise<{ rows: Record<string, unknown>[] }>;
}

interface QueuedLoot {
  id: string;
  characterId: number;
  state: CharacterState;
  transfer: LootTransfer;
  confirm: (id: string, settledAt: number, conflict?: AttributeAllocation) => void;
}

interface QueuedBattle {
  id: string;
  battle: DragonBattle;
  confirm: (settledAt: number | null) => void;
}

type QueuedAction = (QueuedLoot | QueuedBattle | { id: string; standings: Results; confirm: () => void } | { id: string; relic: RelicChange; confirm: () => void }) & { queuedAt: number };
type InventoryAction = Extract<QueuedAction, QueuedLoot>;

function independent(action: QueuedAction): action is InventoryAction {
  return 'transfer' in action && isPlainInventory(action.transfer);
}

/** 只隔离数据库确定拒绝的数据。连接中断、未知提交结果、世界轮次冲突仍交给原有恢复流程。 */
function isRowError(error: unknown): boolean {
  return error instanceof Error && 'code' in error && typeof error.code === 'string' &&
    (/^22[A-Z0-9]{3}$/.test(error.code) || error.code === '23514');
}

/** 两个角色也可能在操作同一个对象。掉落只在创建事务确认后才可拾取。 */
function sharedResource(action: QueuedAction): string | undefined {
  if ('standings' in action) return 'military:' + action.standings.week;
  if ('relic' in action) return 'relic:' + action.relic.key;
  if ('battle' in action) return 'dragon:' + action.battle.worldKey;
  const t = action.transfer;
  switch (t.kind) {
    case 'relic': return 'relic:' + t.change.key;
    case 'dragon': return 'dragon:' + t.worldKey;
    case 'chest': return 'chest:' + t.worldKey + ':' + t.objectId;
    case 'pickup': return 'drop:' + t.key;
  }
}

type SaveSnapshot = CharacterState & { xp: number; quests: QuestState };

function copyState(state: CharacterState): SaveSnapshot {
  const xp = sanitizeXp(state.xp);
  const copy = { ...state, items: { ...state.items }, xp, quests: readQuestState(state.quests, levelForXp(xp)) };
  if (state.assets) copy.assets = { ...state.assets, bank: copyBag(state.assets.bank) };
  if (state.slots) copy.slots = cloneSlots(state.slots);
  if (state.equipment) copy.equipment = { ...state.equipment };
  if (state.equipmentAffixes) copy.equipmentAffixes = { ...state.equipmentAffixes };
  if (state.equipmentEnhance) copy.equipmentEnhance = { ...state.equipmentEnhance };
  if (state.runes) copy.runes = { ...state.runes };
  if (state.expedition) copy.expedition = { ...state.expedition };
  return copy;
}

/**
 * 角色存档（位置、血量、背包和手里的武器）的读取和延迟写回。
 *
 * 游戏循环不能等数据库，所以变化先用 markDirty 记在内存里，再由 flush 批量写进库。
 * 写失败时数据留在内存里，下一次 flush 再试。
 */
export class CharacterStore {
  onChestConflict: ((characterId: number, worldKey: string, objectId: string, discarded: MilitaryEvent[]) => void) | undefined;
  /** 还没开始写的最新状态。 */
  private readonly dirty = new Map<number, SaveSnapshot>();
  /** 正在写的那一批。 */
  private readonly flushing = new Map<number, SaveSnapshot>();
  private flushPromise: Promise<void> | null = null;
  /** 只跟踪正在读档的角色，避免其他角色的连续确认让一次重登无限重读。 */
  private readonly reads = new Map<number, { count: number; version: number }>();
  // 保持入队顺序，允许并发返回的确认直接删除任意位置，不移动队尾。
  private readonly lootQueue = new Set<QueuedAction>();
  private readonly latestLootSave = new Map<number, QueuedLoot>();
  private readonly vitals = new Map<number, Vitals>();
  private readonly flushingVitals = new Map<number, Vitals>();
  /** 造型变化很少，仍走同一条延迟写回链，游戏消息处理不等待数据库。 */
  private readonly appearances = new Map<number, Appearance>();
  private readonly flushingAppearances = new Map<number, Appearance>();
  private failures = 0;
  private failedSince?: number;

  readonly transferWait = new Durations();
  /** 每次实际派发距首次入队的时间；重试包含此前失败的写入与等待。 */
  readonly transferQueue = new Durations();
  readonly transferBatchWait = new Durations();
  readonly transferDispatch = new Durations();
  readonly transferWrite = new Durations();
  readonly transferConfirm = new Durations();
  private readonly concurrency: number;

  constructor(private readonly db: Queryable, concurrency = 4) {
    this.concurrency = Number.isInteger(concurrency) ? Math.min(8, Math.max(1, concurrency)) : 1;
  }

  /** 和登录使用同一个账号唯一索引，由数据库决定哪些名字属于同一个角色。 */
  async findChatCharacterId(name: string): Promise<number | undefined> {
    const { rows } = await this.db.query(
      `SELECT c.id FROM accounts a JOIN characters c ON c.account_id = a.id
       WHERE lower(a.username) = lower($1)`, [normalizeUsername(name)],
    );
    const id = rows[0]?.id;
    return typeof id === 'number' ? id : undefined;
  }

  /** 待保存的角色和整场首领结算。 */
  get pendingCount(): number {
    const ids = new Set<number>();
    for (const states of [this.dirty, this.flushing, this.latestLootSave, this.vitals, this.flushingVitals,
      this.appearances, this.flushingAppearances]) {
      for (const id of states.keys()) ids.add(id);
    }
    for (const action of this.lootQueue) if (!('transfer' in action)) return ids.size + 1;
    return ids.size;
  }

  get pendingLootCount(): number {
    return this.lootQueue.size;
  }

  get saveStats() {
    const now = performance.now();
    return {
      oldestPendingTransferMs: Math.floor(now - (this.lootQueue.values().next().value?.queuedAt ?? now)),
      failedFlushes: this.failures,
      failingForMs: this.failedSince === undefined ? 0 : Math.floor(now - this.failedSince),
    };
  }

  markDirty(characterId: number, state: CharacterState): void {
    this.vitals.delete(characterId);
    this.dirty.set(characterId, copyState(state));
  }

  markVitals(characterId: number, state: Vitals): void {
    // 调用方即使传了完整角色，也不能覆盖入队时已清洗的任务和背包。
    const { x, z, hp, mana, focus } = state;
    const vitals: Vitals = { x, z, hp };
    if (mana !== undefined) vitals.mana = mana;
    if (focus !== undefined) vitals.focus = focus;
    const full = this.dirty.get(characterId);
    if (full) Object.assign(full, vitals);
    else this.vitals.set(characterId, vitals);
  }

  markAppearance(characterId: number, appearance: Appearance): void {
    this.appearances.set(characterId, { ...appearance });
  }

  queueLoot(characterId: number, state: CharacterState, transfer: LootTransfer, confirm: QueuedLoot['confirm']): void {
    const action = { id: randomUUID(), queuedAt: performance.now(), characterId, state: copyState(state), transfer, confirm };
    this.dirty.delete(characterId);
    this.vitals.delete(characterId);
    this.lootQueue.add(action);
    this.latestLootSave.set(characterId, action);
  }

  queueResults(standings: Results, confirm: () => void): void {
    this.lootQueue.add({ id: randomUUID(), queuedAt: performance.now(), standings, confirm });
  }

  queueRelic(relic: RelicChange, confirm: () => void): void {
    this.lootQueue.add({ id: randomUUID(), queuedAt: performance.now(), relic, confirm });
  }

  queueDragonBattle(battle: DragonBattle, confirm: QueuedBattle['confirm']): void {
    this.lootQueue.add({ id: randomUUID(), queuedAt: performance.now(), battle, confirm });
  }

  /** 已过期的掉落可以清理，仍在等待数据库确认的拾取和交易凭据必须留给重试。 */
  async pruneExpiredLoot(now: number): Promise<void> {
    const pending = [...this.lootQueue];
    const pendingIds = pending.map(({ id }) => id);
    const pendingDrops = pending.flatMap(action =>
      'transfer' in action && action.transfer.kind === 'pickup' ? [action.transfer.key]
        : 'battle' in action ? [dragonDropKey(action.battle), dragonMageDropKey(action.battle)] : []);
    await this.db.query(
      `WITH expired AS (
         DELETE FROM pvp_drops
         WHERE expires_at <= to_timestamp($1 / 1000.0) AND id <> ALL($2::text[])
       )
       DELETE FROM pvp_loot_transfers
       WHERE settled_at <= to_timestamp($1 / 1000.0) AND id <> ALL($3::uuid[])`,
      [now, pendingDrops, pendingIds],
    );
  }

  /** 两处同时确认也只有第一处能写入，出生位置与造型一起生效。 */
  async chooseCharacter(characterId: number, { faction, appearance, classId = 'adventurer' }: CharacterProfile, spawn: Point): Promise<void> {
    await this.db.query(
      `UPDATE characters SET faction = $2, appearance = $3::jsonb, x = $4, z = $5, hp = NULL, class_id = $6, mana = $7, updated_at = now()
       WHERE id = $1 AND faction IS NULL AND appearance IS NULL`,
      [characterId, faction, JSON.stringify(appearance), spawn.x, spawn.z, classId, maxMana(classId, 1)],
    );
  }

  /**
   * 读角色上次保存的状态。还没进过游戏时返回 null，角色不存在时返回 undefined。
   * 平时以未写回的内存状态为准。离线角色入场补领前必须读到同一行版本的行囊和待领记录。
   */
  async load(characterId: number, entry?: {
    canClaimParcel: () => boolean;
    flush: () => Promise<void>;
  }): Promise<SavedCharacter | null | undefined> {
    let waitedForSave = false;
    for (;;) {
      const readers = this.reads.get(characterId) ?? { count: 0, version: 0 };
      this.reads.set(characterId, readers);
      readers.count++;
      const version = readers.version;
      let res;
      try {
        res = await this.db.query('SELECT x, z, hp, mana, class_id, focus, profession_pending, profession_parcel, xmin::text AS row_version, items, weapon, faction, appearance, expedition, bag_slots, equipment, equipment_affixes, equipment_enhance, runes, xp, quests, warehouse_slots, warehouse_gold, warehouse_size, merit, lifetime_merit, strength_points, dexterity_points, intelligence_points, attribute_revision, weapon_gem, pickaxe FROM characters WHERE id = $1', [characterId]);
      } finally {
        if (--readers.count === 0) this.reads.delete(characterId);
      }
      const row = res.rows.at(0);
      const storedAppearance = readAppearance(row?.appearance);
      const pendingAppearance = this.appearances.get(characterId) ?? this.flushingAppearances.get(characterId);
      const appearance = pendingAppearance ?? storedAppearance;
      const classId = isCharacterClass(row?.class_id) ? row.class_id : 'adventurer';
      const profile = appearance && isFaction(row?.faction) ? { faction: row.faction, appearance, classId } : undefined;
      if (row?.appearance != null && !profile) throw new Error('角色阵营或造型存档无效');
      const pending = this.dirty.get(characterId) ?? this.latestLootSave.get(characterId)?.state ?? this.flushing.get(characterId);
      // 查询期间可能刚写入退装凭据。离线入场即使有内存存档，也要重读待领区。
      if (version !== readers.version && (!pending || entry?.canClaimParcel())) continue;
      const moving = this.vitals.get(characterId) ?? (!pending ? this.flushingVitals.get(characterId) : undefined);
      const parcel = Array.isArray(row?.profession_parcel) && row.profession_parcel.length > 0
        ? { items: row.profession_parcel, version: String(row.row_version) } : undefined;
      // 冷却必须与背包取自同一笔已确认的采集。离线立刻重进时先等上一轮采集写完。
      const last = this.latestLootSave.get(characterId)?.transfer;
      if (last?.kind === 'chest' && last.worldKey.startsWith('mine:') && entry?.canClaimParcel()) {
        if (waitedForSave) throw new Error('采矿结算尚未完成');
        await entry.flush();
        waitedForSave = true;
        continue;
      }
      if (parcel && row?.profession_pending !== true && (pending || moving || pendingAppearance) && entry?.canClaimParcel()) {
        // 下线存档可能仍在排队或写入。先完成它，再重读行版本，否则旧行囊会覆盖补领结果。
        // 批量写入会隔离坏行并安排重试。若本角色仍未写完，保留待领记录，避免循环重试。
        if (waitedForSave) throw new Error('角色存档尚未写入，暂时无法补领');
        await entry.flush();
        waitedForSave = true;
        continue;
      }
      // 内存快照只保存战斗与物品，永久属性始终使用已提交的行，避免下线期间读回旧分配。
      const attributes = row?.attribute_revision === undefined ? undefined : storedAttributes(row);
      const xp = sanitizeXp(row?.xp), level = levelForXp(xp);
      if (attributes && allocationProblem(classId, level, attributes))
        throw new Error('角色永久属性与职业或经验不匹配');
      if (pending) return { ...copyState(pending), ...moving, ...(profile ? { profile } : {}), ...(attributes && { attributes }) };
      if (!row) return undefined;
      if (typeof row.x !== 'number' || typeof row.z !== 'number') return null;
      const counts = sanitizeInventory(row.items);
      const legacy = !Array.isArray(row.bag_slots);
      if (legacy) {
        // 旧存档中的药水和剑各有独立上限，损坏的数据仍按当时的上限恢复。
        if (counts.potion) counts.potion = Math.min(counts.potion, 20);
        if (counts.sword) counts.sword = Math.min(counts.sword, 5);
      }
      const bag = readBag(counts, row.bag_slots);
      const equipment = readEquipment(row.equipment, row.weapon);
      const equipmentAffixes = readAffixMap(row.equipment_affixes, equipment);
      const equipmentEnhance = readEnhanceMap(row.equipment_enhance, equipment);
      const gem = weaponGem(equipment.mainHand, row.weapon_gem);
      const points = attributes ?? EMPTY_ALLOCATION;
      const active = sumAttributes(points, equipmentAttributes(classId, points, equipment, gem));
      const hp = moving?.hp ?? row.hp;
      const warehouseSize = Number.isSafeInteger(row.warehouse_size)
        ? Math.max(WAREHOUSE_BASE_SIZE, Math.min(WAREHOUSE_MAX_SIZE, Number(row.warehouse_size)))
        : WAREHOUSE_BASE_SIZE;
      return {
        x: moving?.x ?? row.x,
        z: moving?.z ?? row.z,
        ...(row.profession_pending === true && { reshapeVersion: String(row.row_version) }),
        ...(parcel && { parcel }),
        ...(classId === 'archer' && {focus:readFocus(moving?.focus ?? row.focus)}),
        ...(attributes && { attributes }),
        mana: readMana(moving?.mana ?? row.mana, classId, level, active),
        hp: typeof hp === 'number' ? Math.min(hp, playerMaxHp(level, classId, active)) : null,
        // 库里存的是 JSON，这里只留下认识的物品和合法的数量。
        items: bagTotals(bag),
        ...(row.warehouse_slots !== undefined && { assets: { bank: readBag({ gold: row.warehouse_gold }, row.warehouse_slots, warehouseSize),
          merit: Number(row.merit), earned: Number(row.lifetime_merit) } }),
        // 物品表里已经没有这种武器（或者它不再是武器）时，当作空手。
        weapon: equipment.mainHand ?? null,
        ...(!legacy ? { slots: bag.slots } : {}),
        ...(row.equipment ? { equipment } : {}),
        ...(Object.keys(equipmentAffixes).length ? { equipmentAffixes } : {}),
        ...(gem && { weaponGem: gem }),
        ...(row.pickaxe === 'steel' && { pickaxe: 'steel' as const }),
        ...(Object.keys(equipmentEnhance).length ? { equipmentEnhance } : {}),
        ...(Object.keys(readRunePouch(row.runes)).length ? { runes: readRunePouch(row.runes) } : {}),
        ...(profile ? { profile, expedition: readExpedition(row.expedition) } : {}),
        xp,
        quests: readQuestState(row.quests, level),
      };
    }
  }

  /** 把记下的状态写进库。同一时间只有一批在写；写失败时抛出错误，数据保留到下次。 */
  async flush(): Promise<void> {
    while (this.flushPromise) await this.flushPromise.catch(() => {});
    if (this.dirty.size === 0 && this.lootQueue.size === 0 && this.vitals.size === 0 && this.appearances.size === 0) return;
    this.flushPromise = this.writePending();
    try {
      await this.flushPromise;
      this.failedSince = undefined;
    } catch (error) {
      // 失败的完整存档已回队。写入期间到达的 vitals 要并进去，避免它稍后覆盖更晚的状态。
      for (const [id, full] of this.dirty) {
        const latest = this.vitals.get(id);
        if (latest) {
          Object.assign(full, latest);
          this.vitals.delete(id);
        }
      }
      this.failures++;
      this.failedSince ??= performance.now();
      throw error;
    } finally {
      this.flushPromise = null;
    }
  }

  /** 停止模拟后没有下一次定时写入，世界结算的确认还可能产生个人奖励。 */
  async flushOnShutdown(): Promise<void> {
    do { await this.flush(); } while (this.pendingCount || this.pendingLootCount);
  }

  private async writePending(): Promise<void> {
    const blocked = new Set<number>();
    const blockedMilitary = new Set<number>();
    const resources = new Set<string>();
    let failure: unknown;
    const remember = (error: unknown) => { failure ??= error; };

    // 只处理本轮开始时已有的事务，持续入队也要让普通存档获得写入机会。
    const batchAt = performance.now();
    const groups = new Map<number, InventoryAction[]>();
    for (const action of [...this.lootQueue]) {
      if (!this.lootQueue.has(action)) continue; // 前面的宝箱冲突可能撤销了后续快照。
      if (this.concurrency > 1 && independent(action)) {
        if (blocked.has(action.characterId)) continue;
        const group = groups.get(action.characterId);
        if (group) group.push(action);
        else groups.set(action.characterId, [action]);
        continue;
      }
      // 只在连续的普通背包事务内并行。军功、共享对象和世界事务前后都排空在途写入。
      if (groups.size) {
        await this.writeInventories(groups, blocked, remember, batchAt);
        groups.clear();
      }
      const characterId = 'characterId' in action ? action.characterId : undefined;
      const key = sharedResource(action);
      // 战败存档属于被击败者，得分者可能还在另一笔战败、护运或巨龙结算中。
      const military = 'transfer' in action ? action.transfer.military : 'battle' in action ? action.battle.military : undefined;
      const waiting = military?.some(e => blockedMilitary.has(e.id) ||
        (e.opponent !== undefined && blockedMilitary.has(e.opponent)));
      if (!waiting && (characterId === undefined || !blocked.has(characterId)) && (!key || !resources.has(key))) {
        let confirm: (() => void) | undefined;
        try {
          confirm = await this.attempt(action, batchAt);
        } catch (error) {
          if (error instanceof ChestConflictError && 'transfer' in action && action.transfer.kind === 'chest') {
            this.rejectChest(action.characterId, action.transfer);
            continue;
          }
          if (!isRowError(error)) throw error;
          remember(error);
        }
        if (confirm) {
          this.acknowledge(action, confirm);
          continue;
        }
      }
      if (characterId !== undefined) blocked.add(characterId);
      if (key) resources.add(key);
      for (const e of military ?? []) {
        blockedMilitary.add(e.id);
        if (e.opponent !== undefined) blockedMilitary.add(e.opponent);
      }
    }

    if (groups.size) await this.writeInventories(groups, blocked, remember, batchAt);

    // 新事务也可能在上一批写入期间入队。每次取批都复核，防止未确认的背包经普通存档写回。
    if (this.dirty.size) await this.writeRows(this.dirty, this.flushing, batch => this.writeBatch(batch),
      remember, id => !this.latestLootSave.has(id));
    if (this.vitals.size) await this.writeRows(this.vitals, this.flushingVitals, batch => this.writeVitals(batch),
      remember, id => !this.latestLootSave.has(id) && !this.dirty.has(id));
    if (this.appearances.size) await this.writeRows(this.appearances, this.flushingAppearances, batch => this.writeAppearances(batch), remember);
    if (failure) throw failure;
  }

  private async writeInventories(
    groups: Map<number, InventoryAction[]>, blocked: Set<number>, remember: (error: unknown) => void, batchAt: number,
  ): Promise<void> {
    // 每个角色最多占一个名额，确认后排到队尾，避免连续操作的角色独占连接。
    const ready = [...groups.values()].map(actions => ({ actions, index: 0 }));
    let cursor = 0, stopped = false;
    const worker = async () => {
      while (!stopped && cursor < ready.length) {
        const group = ready[cursor++];
        const action = group.actions[group.index++];
        let confirm: () => void;
        try {
          confirm = await this.attempt(action, batchAt);
        } catch (error) {
          if (!isRowError(error)) { stopped = true; throw error; }
          remember(error);
          blocked.add(action.characterId);
          continue;
        }
        try {
          this.acknowledge(action, confirm);
        } catch (error) {
          stopped = true;
          throw error;
        }
        if (group.index < group.actions.length) ready.push(group);
      }
    };
    // 连接异常只停止派发，已发出的写入仍须逐笔确认，不能让下一轮与其重叠。
    const results = await Promise.allSettled(Array.from({ length: Math.min(this.concurrency, ready.length) }, worker));
    for (const result of results) if (result.status === 'rejected') throw result.reason;
  }

  private invalidateRead(id: number): void {
    const readers = this.reads.get(id);
    if (readers) readers.version++;
  }

  private acknowledge(action: QueuedAction, confirm: () => void): void {
    this.lootQueue.delete(action);
    if ('characterId' in action) {
      if (this.latestLootSave.get(action.characterId) === action) this.latestLootSave.delete(action.characterId);
      this.invalidateRead(action.characterId);
    }
    const started = performance.now();
    this.transferWait.add(started - action.queuedAt);
    try { confirm(); }
    finally { this.transferConfirm.add(performance.now() - started); }
  }

  private async attempt(action: QueuedAction, batchAt: number): Promise<() => void> {
    const started = performance.now();
    // 区分等待上一批结束与本批内按角色、共享资源顺序等待。失败重试沿用首次入队时间。
    this.transferBatchWait.add(batchAt - action.queuedAt);
    this.transferDispatch.add(started - batchAt);
    this.transferQueue.add(started - action.queuedAt);
    try {
      return await this.writeAction(action);
    } finally {
      this.transferWrite.add(performance.now() - started);
    }
  }

  private async writeAction(action: QueuedAction): Promise<() => void> {
    if ('standings' in action) {
      await saveResults(this.db, action.standings);
      return action.confirm;
    }
    if ('relic' in action) {
      await writeRelicChange(this.db, action.id, action.relic);
      return action.confirm;
    }
    if ('battle' in action) {
      const at = await writeDragonBattle(this.db, action.id, action.battle);
      return () => action.confirm(at);
    }
    const result = await writeLootTransfer(this.db, action.id, action.characterId, action.state, action.transfer);
    return () => action.confirm(result.id, result.settledAt, result.conflict);
  }

  private rejectChest(characterId: number, chest: Extract<LootTransfer, { kind: 'chest' }>): void {
    // 这些快照依赖尚未提交的钥匙消耗，不能把失败的操作经普通保存写回。
    const discarded: MilitaryEvent[] = [];
    for (const queued of [...this.lootQueue].reverse()) {
      if ('characterId' in queued && queued.characterId === characterId) {
        if (queued.transfer.military) discarded.push(...queued.transfer.military);
        this.lootQueue.delete(queued);
      }
    }
    this.latestLootSave.delete(characterId); this.dirty.delete(characterId); this.vitals.delete(characterId);
    this.invalidateRead(characterId);
    this.onChestConflict?.(characterId, chest.worldKey, chest.objectId, discarded);
  }

  /** 正常仍是一条批量 SQL。只有确定整条 SQL 因数据错误被拒时，才对半拆分定位坏行。 */
  private async writeRows<T>(
    pending: Map<number, T>, writing: Map<number, T>,
    write: (batch: Map<number, T>) => Promise<void>, remember: (error: unknown) => void,
    ready: (id: number) => boolean = () => true,
  ): Promise<void> {
    for (const [id, row] of pending) {
      if (!ready(id)) continue;
      writing.set(id, row);
      pending.delete(id);
    }
    if (!writing.size) return;
    const save = async (batch: Map<number, T>): Promise<void> => {
      try {
        await write(batch);
        for (const id of batch.keys()) {
          this.invalidateRead(id);
          writing.delete(id);
        }
      } catch (error) {
        if (!isRowError(error)) throw error;
        if (batch.size === 1) { remember(error); return; }
        const entries = [...batch];
        const mid = Math.floor(entries.length / 2);
        await save(new Map(entries.slice(0, mid)));
        await save(new Map(entries.slice(mid)));
      }
    };
    try {
      await save(writing);
    } finally {
      // 未完成的行才放回；写入途中到达的新状态优先。
      for (const [id, row] of writing) if (!pending.has(id) && ready(id)) pending.set(id, row);
      writing.clear();
    }
  }

  private async writeAppearances(batch: Map<number, Appearance>): Promise<void> {
    await this.db.query(
      `UPDATE characters AS c SET appearance = v.appearance::jsonb, updated_at = now()
       FROM unnest($1::int[], $2::text[]) AS v(id, appearance) WHERE c.id = v.id`,
      [[...batch.keys()], [...batch.values()].map((appearance) => JSON.stringify(appearance))],
    );
  }

  private async writeVitals(batch: Map<number, Vitals>): Promise<void> {
    const rows = [...batch.values()];
    await this.db.query(`UPDATE characters c SET x = v.x, z = v.z, hp = v.hp, mana = v.mana, focus = v.focus, updated_at = now()
      FROM unnest($1::int[], $2::real[], $3::real[], $4::int[], $5::float8[], $6::int[]) v(id,x,z,hp,mana,focus) WHERE c.id = v.id`,
      [[...batch.keys()], rows.map(v => v.x), rows.map(v => v.z), rows.map(v => v.hp), rows.map(v => v.mana ?? 0), rows.map(v => v.focus ?? 100)]);
  }

  private async writeBatch(batch: Map<number, SaveSnapshot>): Promise<void> {
    const ids: number[] = [];
    const xs: number[] = [];
    const zs: number[] = [];
    const hps: number[] = [];
    const mana: number[] = [];
    const focus: number[] = [];
    const gems: (string | null)[] = [];
    // 背包按 JSON 文本传，到库里再转成 jsonb。
    const items: string[] = [];
    const weapons: (string | null)[] = [];
    const expeditions: string[] = [];
    const bags: string[] = [];
    const equipment: string[] = [];
    const equipmentAffixes: string[] = [];
    const equipmentEnhance: string[] = [];
    const runes: string[] = [];
    const xps: number[] = [];
    const quests: string[] = [];
    // 入队时已按等级清洗任务。集中下线时只需检查这一批是否跨过了周一零点。
    const now = Date.now(), week = weekKey(now);
    for (const [id, state] of batch) {
      ids.push(id);
      xs.push(state.x);
      zs.push(state.z);
      hps.push(state.hp);
      mana.push(state.mana ?? 0);
      focus.push(state.focus ?? 100);
      gems.push(state.weaponGem ?? null);
      items.push(JSON.stringify(state.items));
      weapons.push(state.weapon);
      bags.push(JSON.stringify(state.slots ?? readBag(state.items).slots));
      const gear = readEquipment(state.equipment, state.weapon);
      equipment.push(JSON.stringify(gear));
      equipmentAffixes.push(JSON.stringify(readAffixMap(state.equipmentAffixes, gear)));
      equipmentEnhance.push(JSON.stringify(readEnhanceMap(state.equipmentEnhance, gear)));
      runes.push(JSON.stringify(readRunePouch(state.runes)));
      expeditions.push(JSON.stringify(state.expedition ?? {}));
      xps.push(state.xp);
      quests.push(JSON.stringify(state.quests.weekly.week === week
        ? state.quests : readQuestState(state.quests, levelForXp(state.xp), now)));
    }
    await this.db.query(
      `UPDATE characters AS c
       SET x = v.x, z = v.z, hp = v.hp, items = v.items::jsonb, weapon = v.weapon,
           expedition = v.expedition::jsonb, bag_slots = v.bag::jsonb, equipment = v.gear::jsonb,
           equipment_affixes = v.affixes::jsonb, equipment_enhance = v.enhance::jsonb, weapon_gem = v.gem,
           mana = v.mana, focus = v.focus, runes = v.runes::jsonb,
           xp = v.xp, quests = v.quests::jsonb, updated_at = now()
       FROM unnest($1::int[], $2::real[], $3::real[], $4::int[], $5::text[], $6::text[], $7::text[], $8::text[], $9::text[], $10::int[], $11::text[], $12::text[], $13::float8[], $14::text[], $15::text[], $16::int[], $17::text[])
         AS v(id, x, z, hp, items, weapon, expedition, bag, gear, xp, quests, affixes, mana, runes, enhance, focus, gem)
       WHERE c.id = v.id`,
      [ids, xs, zs, hps, items, weapons, expeditions, bags, equipment, xps, quests, equipmentAffixes, mana, runes, equipmentEnhance, focus, gems],
    );
  }
}
