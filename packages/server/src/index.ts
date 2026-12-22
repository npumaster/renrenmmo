import { loadMilitary } from './militaryStore';
import { CHARACTER_CLASSES, type CharacterClass, type ReshapeOffer } from '@mmo/shared';
import { planReshape, confirmReshape, claimParcel } from './reshape';
import { isRelicConflict, loadRelics, relicWorldKey } from './relicStore';
import { relocateLoot } from './relocateLoot';
import { createServer } from 'node:http';
import type { Server as NetServer } from 'node:net';
import { performance, PerformanceObserver } from 'node:perf_hooks';
import {
  CHAT_VERSION,
  CLOSE_AUTH_FAILED,
  CLOSE_MAP_MISMATCH,
  CLOSE_PASSWORD_CHANGED,
  CLOSE_PASSWORD_UNCERTAIN,
  CLOSE_ACCOUNT_DISABLED,
  CLOSE_REPLACED,
  CLOSE_SERVER_FULL,
  generateMap,
  isWalkable,
  MAP_LAYOUT_VERSION,
  chestWorldKey, forestWorldKey, mineWorldKey, MINES,
  GAME_PROTOCOL_VERSION,
  MONSTER_COUNT,
  monsterPopulation,
  TICK_MS,
  villagePosition,
  villagePositions,
  WS_PATH,
} from '@mmo/shared';
import type { CharacterProfile } from '@mmo/shared';
import { AccountEntries, canReplaceConnection, EntryGate, type EntryIntent } from './accountEntries';
import { Auth } from './auth';
import { listenAdminNotices } from './adminNotice';
import type { Session } from './auth';
import { CharacterStore, spawnFromSave } from './characters';
import type { Vitals, CharacterState, SavedCharacter } from './characters';
import { ComputePool } from './compute';
import { Durations } from './metrics';
import { loadConfig } from './config';
import { Gateway } from './gateway';
import { LEAVE_BATCH_MS, LEAVE_BATCH_SIZE } from './gatewayBridge';
import { socketEndpoint, type Intent, type Peer, type Receiver } from './socketEndpoint';
import { createPool, migrate } from './db';
import { dragonWorldKey } from './dragonChallenge';
import { DragonConflictError, loadDragonCycle, loadDragonRewards } from './dragonStore';
import { errorText } from './errors';
import { createHttpHandler } from './http';
import { loadChestStates, loadLootStacks } from './pvpLoot';
import { connectRedis } from './redis';
import { loadStaticFiles } from './static';
import { World } from './world';
import type { Connection, PlayerState } from './world';

/** 落后太多时一次最多补几个 tick，再多就直接跳过。 */
const MAX_CATCHUP_TICKS = 5;
const STATS_WINDOW_MS = 5000;
/** 每隔这么久把在线玩家的位置、血量和背包写进数据库。 */
const AUTOSAVE_MS = 5000;
const SAVE_BUCKETS = 10;
const LOOT_CLEANUP_INTERVAL_MS = 10 * 60 * 1000;
/** 有玩家下线后，等这么久再写库，让短时间内的多次下线合成一批。 */
const LEAVE_FLUSH_DELAY_MS = 1000;
/** 关服时等待最后一次写库的最长时间。 */
const SHUTDOWN_FLUSH_TIMEOUT_MS = 5000;

/** 一个 WebSocket 连接。进入世界之前 player 为空。 */
interface Client extends EntryIntent {
  readonly ws: Peer;
  conn: Connection;
  joining: boolean;
  session: Session | null;
  creation: Session | null;
  reshape?: SavedCharacter;
  choosing: boolean;
  allowKeyframeAt: number;
  player: OnlinePlayer | null;
}

/** 已经在世界里的玩家，把连接、账号和世界里的实体关联起来。 */
interface OnlinePlayer {
  client: Client | null;
  /** 等待网关故障清理的旧连接，重连会撤销它的离场资格。 */
  pendingLeave?: Client;
  readonly playerId: number;
  readonly accountId: number;
  readonly characterId: number;
  /** 最近一次交给 CharacterStore 的状态，没变化时不用重复写。 */
  lastMarked: Vitals | null;
}

/** 玩家当前要存档的状态。死亡状态存成 0 血，下次上线时在出生点满血复活。 */
function toSave(state: PlayerState): CharacterState {
  const { x, z, mana, items, weapon, slots, equipment, equipmentAffixes, equipmentEnhance, runes, xp, quests } = state;
  return { x, z, mana, focus: state.focus, assets: state.assets, hp: state.dead ? 0 : state.hp, items, weapon, slots, equipment,
    equipmentAffixes, equipmentEnhance, weaponGem: state.weaponGem, pickaxe: state.pickaxe, runes, xp, quests };
}

async function main(): Promise<void> {
  const config = loadConfig();
  // 配置了客户端目录时，页面也由这个进程提供。目录不对的话在连数据库之前就报错。
  const staticFiles = config.staticDir ? loadStaticFiles(config.staticDir) : undefined;

  const pool = createPool(config.databaseUrl);
  const map = generateMap(config.mapSeed);
  const migrated = await migrate(pool, map).catch((err: unknown) => {
    throw new Error(`PostgreSQL 初始化失败：${errorText(err)}`, { cause: err });
  });
  if (migrated.length > 0) console.log(`[db] 执行了迁移：${migrated.join(', ')}`);
  const redis = await connectRedis(config.redisUrl);

  const auth = new Auth(pool, redis);
  const characters = new CharacterStore(pool, config.saveConcurrency);
  const findChatCharacter = (name: string) => characters.findChatCharacterId(name);
  /** 在线玩家，按账号索引。同一个账号同一时间只能有一个连接在世界里。 */
  const online = new Map<number, OnlinePlayer>();
  const entries = new AccountEntries(online);
  const entryGate = new EntryGate(8, config.maxPlayers);
  const clients = new Set<Client>();
  const detached = new Set<OnlinePlayer>();
  const saveBuckets = Array.from({ length: SAVE_BUCKETS }, () => new Set<OnlinePlayer>());
  const compute = new ComputePool(map, config.pathWorkers, config.syncWorkers, config.pathBatch,
    config.syncPipeline, config.syncWorkerViews);
  const wire = { bytes: 0, skippedSnapshots: 0, slowDisconnects: 0, sentSnapshots: 0, controlWrites: 0, controlMessages: 0 };
  let shuttingDown = false;
  let adminServer: NetServer | undefined;
  const world = World.withRandomDrops(map, {
    save(characterId, state) {
      characters.markDirty(characterId, state);
      scheduleSave(0);
    },
    appearance(characterId, appearance) {
      characters.markAppearance(characterId, appearance);
      scheduleSave(0);
    },
    transfer(characterId, state, change, confirm) {
      characters.queueLoot(characterId, state, change, (id, settledAt, conflict) => {
        confirm(id, settledAt - performance.timeOrigin, conflict);
      });
      scheduleSave(0);
    },
    results(result, confirm) { characters.queueResults(result, confirm); scheduleSave(0); },
    relic(change, confirm) { characters.queueRelic(change, confirm); scheduleSave(0); },
    settleDragon(battle, confirm) {
      characters.queueDragonBattle(battle, settledAt => confirm(settledAt === null ? null : settledAt - performance.timeOrigin));
      scheduleSave(0);
    },
  }, compute);
  world.military.ledger.restore(await loadMilitary(pool));
  const personalNodes = (map.sites?.objects ?? []).filter(o => o.mine && !MINES[o.mine].shared).map(o => o.id);
  const sharedMines = await loadChestStates(pool, mineWorldKey(map.seed), [...world.interactions.sharedMines.keys()]);
  const relative = (s: import('@mmo/shared').ChestState): import('@mmo/shared').ChestState =>
    s.until <= Date.now() ? { ...s, phase: 'ready', until: 0 } : { ...s, until: s.until - performance.timeOrigin };
  world.interactions.restoreSharedMines(sharedMines.map(relative), performance.now());
  const forest = await loadChestStates(pool, forestWorldKey(map.seed), [...world.interactions.forest.keys()]);
  world.interactions.restoreForest(forest.map(relative), performance.now());
  const chestStates = await loadChestStates(pool, chestWorldKey(map.seed),
    (map.sites?.objects ?? []).filter(o => o.kind === 'chest').map(o => o.id));
  world.interactions.restore(chestStates.map(state => ({ ...state, until: state.until - performance.timeOrigin })), performance.now());
  const expectedMonsters = Math.min(MONSTER_COUNT, monsterPopulation(villagePositions(map.size).length));
  const monsters = world.spawnMonsters(expectedMonsters);
  if (monsters < expectedMonsters) console.warn(`[server] 怪物生成缺额：计划 ${expectedMonsters}，实际 ${monsters}，请检查地图可用位置。`);
  if (map.bridges.length) world.relics.restore(await loadRelics(pool, relicWorldKey(map.seed)));
  const cycle = await loadDragonCycle(pool, dragonWorldKey(map.seed));
  world.restoreDragonRewards(await loadDragonRewards(pool));
  const boss = world.spawnWorldBoss(cycle, performance.now());
  world.scheduleDragonByClock();
  for (const stack of await loadLootStacks(pool, Date.now())) {
    const point = relocateLoot(map, stack.x, stack.z);
    if (point.x !== stack.x || point.z !== stack.z) {
      await pool.query('UPDATE pvp_drops SET x = $2, z = $3 WHERE id = $1', [stack.key, point.x, point.z]);
      Object.assign(stack, point);
    }
    world.restoreLoot({
      ...stack,
      settledAt: stack.settledAt - performance.timeOrigin,
      ...(stack.publicAt === undefined ? {} : { publicAt: stack.publicAt - performance.timeOrigin }),
      ...(stack.expiresAt === undefined ? {} : { expiresAt: stack.expiresAt - performance.timeOrigin }),
      ...(stack.partyPublicAt === undefined ? {} : { partyPublicAt: stack.partyPublicAt - performance.timeOrigin }),
      ...(stack.reservedFor ? { reservedFor: {
        characterId: stack.reservedFor.characterId, until: stack.reservedFor.until - performance.timeOrigin,
      } } : {}),
    });
  }

  const chestRecoveryTimers = new Map<string, NodeJS.Timeout>();
  characters.onChestConflict = (characterId, worldKey, objectId, discarded) => {
    world.military.ledger.cancel(discarded);
    // 真正的条件冲突不是网络失败：丢弃依赖快照并断开该角色，重进时从数据库恢复。
    const player = [...online.values()].find(p => p.characterId === characterId);
    if (player) {
      world.interactions.abort(player.playerId);
      world.leave(player.playerId);
      online.delete(player.accountId); detached.delete(player);
      saveBuckets[characterId % SAVE_BUCKETS].delete(player);
      if (player.client) { player.client.player = null; player.client.ws.close(1012, '采集或宝箱状态已更新，请重新进入'); }
      player.client = null;
    }
    // 数据库短暂离线时保持宝箱不可领取，并在后台重试，不能永久卡在结算状态。
    const recover = async (): Promise<void> => {
      if (shuttingDown) return;
      try {
        const states = await loadChestStates(pool, worldKey, [objectId]);
        if (worldKey === mineWorldKey(map.seed)) world.interactions.restoreSharedMines(states.map(relative), performance.now(), true);
        else if (worldKey === forestWorldKey(map.seed)) world.interactions.restoreForest(states.map(relative), performance.now(), true);
        else if (!worldKey.startsWith('mine:')) world.interactions.refresh(states.map(relative), performance.now());
        chestRecoveryTimers.delete(objectId);
      } catch (err) {
        console.error(`[db] 恢复宝箱状态失败，5 秒后重试：${errorText(err)}`);
        if (!shuttingDown) chestRecoveryTimers.set(objectId, setTimeout(() => void recover(), 5000));
      }
    };
    void recover();
  };

  // ---- 角色位置、血量和背包的保存 ----

  let saveTimer: NodeJS.Timeout | undefined;
  let saveScheduledAt = Infinity;
  let saving = false;
  let nextSaveWarningAt = 0;

  function flushCharacters(): Promise<void> {
    return characters.flush().then(() => {
      if (nextSaveWarningAt) console.log('[db] 存档写入已恢复');
      nextSaveWarningAt = 0;
    }).catch((err: unknown) => {
      if (err instanceof DragonConflictError || isRelicConflict(err)) {
        // 其他写入者已经提交不同的结果，继续保存本进程的背包会覆盖真实奖励。
        console.error(`[db] ${errorText(err)}，停止写入并由服务重启恢复`);
        process.exit(1);
      }
      const now = performance.now();
      if (now >= nextSaveWarningAt) {
        nextSaveWarningAt = now + 10_000;
        const { failedFlushes, failingForMs } = characters.saveStats;
        console.error(`[db] 写入失败，${characters.pendingCount} 项存档等待重试，已持续 ${failingForMs} 毫秒，累计失败 ${failedFlushes} 次：${errorText(err)}`);
      }
    });
  }

  function scheduleSave(delay: number): void {
    const due = performance.now() + delay;
    if (shuttingDown || due >= saveScheduledAt) return;
    saveScheduledAt = due;
    // 写入未结束时只保留最早的下次唤醒，不让每轮拾取都排一个等待同一批次的 flush。
    if (saving) return;
    clearTimeout(saveTimer);
    saveTimer = setTimeout(() => {
      saving = true;
      saveScheduledAt = Infinity;
      void flushCharacters().finally(() => {
        saving = false;
        const remaining = Math.max(0, saveScheduledAt - performance.now());
        saveScheduledAt = Infinity;
        if (characters.pendingCount > 0) scheduleSave(Math.min(remaining, LEAVE_FLUSH_DELAY_MS));
      });
    }, delay);
  }

  /** 把玩家移出世界，并记下位置、血量和背包等待写库。 */
  function removeFromWorld(player: OnlinePlayer): void {
    const state = world.getSaveState(player.playerId);
    world.leave(player.playerId);
    if (state) characters.markDirty(player.characterId, toSave(state));
    online.delete(player.accountId);
    saveBuckets[player.characterId % SAVE_BUCKETS].delete(player);
    detached.delete(player);
    if (player.client) player.client.player = null;
    player.client = null;
    scheduleSave(LEAVE_FLUSH_DELAY_MS);
  }

  let nextBucket = 0;
  const autosaveTimer = setInterval(() => {
    for (const player of saveBuckets[nextBucket]) {
      const state = world.getVitals(player.playerId);
      const last = player.lastMarked;
      if (!state || (last && state.x === last.x && state.z === last.z && state.hp === last.hp && state.mana === last.mana && state.focus === last.focus)) continue;
      player.lastMarked = state;
      characters.markVitals(player.characterId, state);
    }
    nextBucket = (nextBucket + 1) % SAVE_BUCKETS;
    if (characters.pendingCount) scheduleSave(0);
  }, AUTOSAVE_MS / SAVE_BUCKETS);

  let checkingAccounts = false;
  const accountStatusTimer = setInterval(() => {
    if (shuttingDown || checkingAccounts) return;
    const sessions = [...clients].flatMap(client => client.session ? [client.session] : []);
    if (!sessions.length) return;
    checkingAccounts = true;
    void auth.syncConnectedSessions(sessions)
      .catch(err => console.error(`[auth] 检查账号禁用状态失败：${errorText(err)}`))
      .finally(() => { checkingAccounts = false; });
  }, 1000);

  // ---- 进入世界 ----

  function detach(client: Client, now: number): OnlinePlayer | undefined {
    const player = client.player;
    if (!player || player.client !== client) return;
    client.player = null;
    player.client = null;
    world.disconnect(player.playerId, now);
    return player;
  }

  function finishDisconnect(player: OnlinePlayer | undefined): void {
    if (!player || player.client || online.get(player.accountId) !== player) return;
    if (world.canLeave(player.playerId, performance.now())) removeFromWorld(player);
    else detached.add(player);
  }

  auth.onSessionsInvalidated = (accountId) => {
    for (const client of clients) {
      if (client.session?.accountId === accountId) checkSession(client, client.session);
    }
  };

  function checkSession(client: Client, session: Session): boolean {
    const reason = auth.sessionInvalidation(session);
    if (!reason) return true;
    client.creation = null;
    // 立即停止操作，存档及 PvP 离线滞留仍沿用普通断线流程。
    finishDisconnect(detach(client, performance.now()));
    if (reason === 'account_disabled') {
      client.ws.close(CLOSE_ACCOUNT_DISABLED, 'account disabled');
      return false;
    }
    const uncertain = reason === 'password_uncertain';
    client.ws.close(uncertain ? CLOSE_PASSWORD_UNCERTAIN : CLOSE_PASSWORD_CHANGED,
      uncertain ? 'password update uncertain' : 'password changed');
    return false;
  }

  function canEnter(client: Client, session: Session): boolean {
    return !shuttingDown && client.ws.open && checkSession(client, session);
  }

  function resume(client: Client, session: Session, existing: OnlinePlayer): void {
    if (!canEnter(client, session)) return;
    const oldClient = existing.client;
    if (oldClient) {
      if (!canReplaceConnection(client, oldClient)) {
        client.ws.close(CLOSE_REPLACED, 'logged in elsewhere');
        return;
      }
      oldClient.player = null;
      oldClient.ws.close(CLOSE_REPLACED, 'logged in elsewhere');
    }
    client.creation = null;
    client.reshape = undefined;
    existing.client = client;
    existing.pendingLeave = undefined;
    client.player = existing;
    detached.delete(existing);
    world.reconnect(existing.playerId, client.conn, performance.now());
  }

  async function enter(client: Client, token: string): Promise<void> {
    try {
      const accepted = await entryGate.run(async () => {
        if (shuttingDown || !client.ws.open) return;
        const { session, disabled } = await auth.resolveSessionForEntry(token);
        if (!session) {
          client.ws.close(disabled ? CLOSE_ACCOUNT_DISABLED : CLOSE_AUTH_FAILED,
            disabled ? 'account disabled' : 'invalid session');
          return;
        }
        client.session = session;
        await enterAccount(client, session);
      });
      if (!accepted) client.ws.close(CLOSE_SERVER_FULL, 'server full');
    } catch (err) {
      console.error(`[join] 读取会话或角色失败：${errorText(err)}`);
      client.ws.close(1011, 'storage unavailable');
    }
  }

  async function chooseCharacter(client: Client, profile: CharacterProfile, choice?: CharacterClass): Promise<void> {
    const session = client.creation;
    if (!session || client.choosing || !checkSession(client, session)) return;
    client.choosing = true;
    try {
      const accepted = await entryGate.run(() => enterAccount(client, session, { profile, choice }));
      if (!accepted) client.ws.close(CLOSE_SERVER_FULL, 'server full');
    } catch (err) {
      console.error(`[join] 保存角色造型失败：${errorText(err)}`);
      client.conn.send({ t: 'creationError' });
    } finally {
      client.choosing = false;
    }
  }

  // 普通登录、建角和重塑确认都从这里入场，避免其他连接在两次读取之间进场再退出。
  function enterAccount(client: Client, session: Session, creation?: { profile: CharacterProfile; choice?: CharacterClass }) {
    const { accountId, characterId } = session;
    return entries.run(accountId, existing => resume(client, session, existing), async () => {
      if (!canEnter(client, session)) return;
      if (creation) {
        const { profile, choice } = creation;
        if (client.reshape && choice) {
          const rank = world.military.ledger.status(characterId, Date.now()).rank;
          await confirmReshape(pool, characterId, client.reshape, choice, rank);
        } else if (!client.reshape && !choice) {
          const home = villagePosition(map.size, profile.faction);
          await characters.chooseCharacter(characterId, profile, { x: home.x + 0.5, z: home.z + 0.5 });
        } else throw new Error('角色确认方式已变化');
      }
      const saved = await characters.load(characterId, { canClaimParcel: () => !online.has(accountId), flush: flushCharacters });
      if (!canEnter(client, session)) return;
      if (saved === undefined) {
        client.ws.close(CLOSE_AUTH_FAILED, 'character not found');
        return;
      }
      if (creation && (!saved?.profile || saved.reshapeVersion)) throw new Error('读取不到已确认的阵营和造型');
      if (!saved?.profile) {
        client.creation = session;
        client.conn.send({ t: 'createCharacter' });
        return;
      }
      if (saved.reshapeVersion) {
        client.creation = session;
        client.reshape = saved;
        const rank = world.military.ledger.status(characterId, Date.now()).rank;
        const roles = Object.fromEntries(CHARACTER_CLASSES.map(role =>
          [role, planReshape(saved, role, rank).preview])) as ReshapeOffer['roles'];
        client.conn.send({ t: 'createCharacter', reshape: { profile: saved.profile, roles } });
        return;
      }
      const mines = await loadChestStates(pool, mineWorldKey(map.seed, characterId), personalNodes);
      if (!canEnter(client, session)) return;
      if (saved.parcel && !creation) await claimParcel(pool, characterId, saved);
      if (!canEnter(client, session)) return;
      saved.mines = mines.map(relative);
      client.creation = null;
      client.reshape = undefined;
      attach(client, session, saved, saved.profile);
    });
  }

  function attach(client: Client, session: Session, saved: SavedCharacter, profile: CharacterProfile): void {
    if (world.playerCount >= config.maxPlayers) {
      client.ws.close(CLOSE_SERVER_FULL, 'server full');
      return;
    }
    const { spawn, hp } = spawnFromSave(saved, (x, z) => isWalkable(map, x, z));
    // 背包和手里的武器不受死亡和位置的影响，存档里有就原样带进去。
    const playerId = world.join(session.name, client.conn, performance.now(), spawn, hp, saved.items, saved.weapon,
      { characterId: session.characterId, ...profile, assets: saved.assets, slots: saved.slots, equipment: saved.equipment,
        respawning: saved.hp === 0, attributes: saved.attributes,
        focus: saved.hp === 0 ? undefined : saved.focus,
        mana: saved.hp !== null && saved.hp <= 0 ? undefined : saved.mana, equipmentAffixes: saved.equipmentAffixes,
        equipmentEnhance: saved.equipmentEnhance, weaponGem: saved.weaponGem, pickaxe: saved.pickaxe, mines: saved.mines,
        runes: saved.runes, xp: saved.xp, quests: saved.quests });
    const player: OnlinePlayer = {
      client,
      playerId,
      accountId: session.accountId,
      characterId: session.characterId,
      // 存档和进入世界时的状态不一样（比如新角色、死亡后重新上线）时，下次自动保存会写一次。
      lastMarked: null,
    };
    client.player = player;
    online.set(session.accountId, player);
    saveBuckets[session.characterId % SAVE_BUCKETS].add(player);
  }

  // ---- 统计 ----

  interface TickWindow {
    ticks: number;
    totalMs: number;
    maxMs: number;
  }

  let currentWindow: TickWindow = { ticks: 0, totalMs: 0, maxMs: 0 };
  let lastWindow: TickWindow = { ticks: 0, totalMs: 0, maxMs: 0 };
  let maxTickMsEver = 0;
  let skippedTicks = 0;
  const tickTimes = new Durations();
  const tickLag = new Durations();
  const gc = new Durations();
  const gcObserver = new PerformanceObserver(list => {
    for (const entry of list.getEntries()) gc.add(entry.duration);
  });
  gcObserver.observe({ entryTypes: ['gc'] });
  const chatDispatch = new Durations();
  const gatewayPort = config.gatewaySharedPort ? config.port : config.gatewayPort;
  const gateway = gatewayPort ? new Gateway(gatewayPort, config.maxPlayers * 2 + 128,
    accept, wire, world.profile, config.gatewayEarlyAck) : undefined;
  // 线程计时在较早的 Node 22 中不可用，不能拿整个进程的 CPU 时间替代。
  const cpuTiming = world.profile && typeof process.threadCpuUsage === 'function'
    ? { tickCpu: new Durations(), tickOffCpu: new Durations() } : undefined;
  let bytesPerSecond = 0, lastBytes = 0, wireAt = performance.now();
  const stages = {
    ...world.phases, gc, chatDispatch,
    ...cpuTiming,
    ...(gateway && world.profile ? { gatewayBatchWait: gateway.metrics.batchWait, gatewayQueue: gateway.metrics.queue,
      gatewayWrite: gateway.metrics.write, gatewayReturn: gateway.metrics.returnWait } : {}),
    ...(gateway ? { gatewayAck: gateway.metrics.ack, gatewayInput: gateway.metrics.input }
      : world.profile ? { controlWait: world.profile.controlWait } : {}),
    pathDispatch: world.pathDispatch, pathQueue: compute.pathQueue, pathCompute: compute.pathCompute,
    pathRoundTrip: compute.pathRoundTrip, pathApply: world.pathApply,
    syncPack: compute.deliveries.pack, syncCompute: compute.deliveries.compute,
    syncRoundTrip: compute.deliveries.roundTrip, syncQueue: compute.deliveries.queue,
    syncWait: world.syncWait, syncDelivery: world.syncDelivery,
    transferWait: characters.transferWait, transferQueue: characters.transferQueue,
    transferBatchWait: characters.transferBatchWait, transferDispatch: characters.transferDispatch,
    transferWrite: characters.transferWrite, transferConfirm: characters.transferConfirm,
  };

  function statsSnapshot(histograms = false) {
    const w = lastWindow.ticks > 0 ? lastWindow : currentWindow;
    const cpu = process.cpuUsage();
    const loopTime = performance.eventLoopUtilization();
    return {
      players: world.playerCount,
      maxPlayers: config.maxPlayers,
      waitingEntries: entryGate.queued,
      monsters: world.monsterCount,
      drops: world.dropCount,
      tickMs: {
        ...tickTimes.read(),
        avg: w.ticks > 0 ? round3(w.totalMs / w.ticks) : 0,
        max: round3(w.maxMs),
        maxSinceStart: round3(maxTickMsEver),
      },
      skippedTicks,
      tickDelayMs: tickLag.read(),
      process: { cpuMs: (cpu.user + cpu.system) / 1000, rssBytes: process.memoryUsage.rss(),
        activeMs: loopTime.active, elapsedMs: loopTime.active + loopTime.idle,
        workerActiveMs: { ...compute.workerActiveMs, ...(gateway && { gateway: [gateway.activeMs] }) } },
      dbPool: { total: pool.totalCount, idle: pool.idleCount, waiting: pool.waitingCount },
      moveWaitMs: world.moveWait.read(),
      workers: { path: config.pathWorkers, batch: config.pathBatch, sync: config.syncWorkers,
        pipeline: compute.syncAlt ? 1 : 0, saves: config.saveConcurrency },
      stagesMs: Object.fromEntries(Object.entries(stages).map(([name, metric]) => [name, metric.read()])),
      ...(histograms ? { histograms: Object.fromEntries(Object.entries({
        tick: tickTimes, lag: tickLag, move: world.moveWait, ...stages,
      }).map(([name, metric]) => [name, metric.histogram()])) } : {}),
      sync: world.syncStats,
      profile: world.profile?.read(),
      network: { ...wire, bytesPerSecond, bufferedBytes: gateway?.bufferedBytes ?? direct?.bufferedBytes ?? 0 },
      gateway: gateway?.stats,
      unsavedCharacters: characters.pendingCount,
      pendingPvpTransfers: characters.pendingLootCount,
      saves: characters.saveStats,
      ...world.stats,
      chat: world.chat.stats,
      growth: world.growth.totals,
      monsterPathfinds: world.monsterPathfinds,
    };
  }

  // ---- HTTP 与 WebSocket ----

  const httpServer = createServer(createHttpHandler({ auth, stats: statsSnapshot, staticFiles }));
  const direct = gateway ? undefined : socketEndpoint(httpServer, accept, wire, world.profile);

  function accept(ws: Peer): Receiver {
    const client: Client = { ws, conn: ws.conn, joining: false, session: null, creation: null, choosing: false, player: null, allowKeyframeAt: 0 };
    clients.add(client);
    function message(msg: Intent, now: number) {
      if (shuttingDown || !ws.open) return;
      switch (msg.t) {
        case 'duelInvite':
        case 'duelReply':
        case 'duelCancel':
        case 'duelSurrender':
          if (client.player) world.duel(client.player.playerId, msg, now);
          break;
        case 'join':
          // 每个连接只处理一次 join，不管成功还是失败。
          if (client.joining) return;
          client.joining = true;
          if (msg.mapVersion !== MAP_LAYOUT_VERSION) {
            ws.close(CLOSE_MAP_MISMATCH, '游戏版本不一致，请刷新页面');
            break;
          }
          if (!('protocolVersion' in msg) || msg.protocolVersion !== GAME_PROTOCOL_VERSION) {
            ws.close(CLOSE_MAP_MISMATCH, '游戏版本不一致，请刷新页面');
            break;
          }
          if (msg.chatVersion === CHAT_VERSION) client.conn = { ...ws.conn, chatVersion: CHAT_VERSION };
          client.entryId = msg.entryId;
          client.reconnect = msg.reconnect;
          void enter(client, msg.token);
          break;
        case 'confirmProfession':
          if (client.reshape?.profile) void chooseCharacter(client, client.reshape.profile, msg.classId);
          break;
        case 'chooseCharacter':
          if (!client.reshape) void chooseCharacter(client, msg);
          break;
        case 'reload':
          if (client.player) world.reload(client.player.playerId, now);
          break;
        case 'changeAppearance':
          if (client.player) world.changeAppearance(client.player.playerId, msg.appearance, now);
          break;
        case 'campAction':
          if (client.player) world.campAction(client.player.playerId, msg, now);
          break;
        case 'interact':
          if (client.player) world.interact(client.player.playerId, msg.id, now);
          break;
        case 'cancelInteraction':
          if (client.player) world.cancelInteraction(client.player.playerId);
          break;
        case 'smith':
          if (client.player) world.smith(client.player.playerId, msg, now);
          break;
        case 'enhance':
          if (client.player) world.enhance(client.player.playerId, msg.id, msg.index, msg.item, msg.target, now, msg.mode, msg.requestId, msg.gem);
          break;
        case 'runeRoll':
          if (client.player) world.runeRoll(client.player.playerId, msg.id, msg.recipe, now);
          break;
        case 'runeChoose':
          if (client.player) world.runeChoose(client.player.playerId, msg.offerId, msg.pick);
          break;
        case 'runeSocket':
          if (client.player) world.runeSocket(client.player.playerId, msg.target, msg.rune);
          break;
        case 'runeUnsocket':
          if (client.player) world.runeUnsocket(client.player.playerId, msg.target, msg.rune);
          break;
        case 'cancelCast':
          if (client.player) world.cancelCast(client.player.playerId, now, msg.castId);
          break;
        case 'skill':
          if (client.player) world.useSkill(client.player.playerId, msg.skill, now, msg.direction);
          break;
        case 'storyClaim':
          if (client.player) world.claimStory(client.player.playerId, msg.chapter);
          break;
        case 'storyAccept':
          if (client.player) world.acceptStory(client.player.playerId, msg.chapter);
          break;
        case 'storyInspect':
          if (client.player) world.inspectStory(client.player.playerId, msg.chapter, msg.id);
          break;
        case 'contract':
          if (client.player) world.contract(client.player.playerId, msg.action, msg.offerId);
          break;
        case 'weekly':
          if (client.player) world.weekly(client.player.playerId, msg.action, msg.offerId);
          break;
        case 'weeklyRefresh':
          if (client.player) world.weeklyRefresh(client.player.playerId);
          break;
        case 'partySync':
        case 'partyCreate':
        case 'partyInvite':
        case 'partyReply':
        case 'partyLeave':
        case 'partyKick':
        case 'partyTransfer':
        case 'partyRecruitCreate':
        case 'partyRecruitCancel':
        case 'partyRecruitApply':
        case 'partyRecruitJoin':
        case 'partyRecruitDecide':
        case 'lootMode':
          if (client.player) world.party(client.player.playerId, msg, now);
          break;
        case 'chatSend':
          if (client.player) {
            const start = performance.now();
            void world.chat.send(client.player.playerId, client.player.accountId, msg, now, findChatCharacter);
            // 这里只计同步投递的开销，不包含离线私聊的异步查名。
            chatDispatch.add(performance.now() - start);
          }
          break;
        case 'moveTo':
          if (client.player) world.moveTo(client.player.playerId, msg.x, msg.z, now, msg.keyboard || msg.joystick);
          break;
        case 'syncReady':
          if (client.player && now >= client.allowKeyframeAt) {
            client.allowKeyframeAt = now + 500;
            world.requestKeyframe(client.player.playerId);
          }
          break;
        case 'target':
          if (client.player) world.setTarget(client.player.playerId, msg.id, msg.seq, msg.stopMove, msg.manual, now);
          break;
        case 'attack':
          if (client.player) world.attackInput(client.player.playerId, msg.pressed, now, msg.direction);
          break;
        case 'use':
          if (client.player) world.useItem(client.player.playerId, msg.item, now, msg.index);
          break;
        case 'equip':
          if (client.player) world.equip(client.player.playerId, msg.item, msg.index, msg.requestId);
          break;
        case 'unequip':
          if (client.player) world.unequip(client.player.playerId, msg.slot, msg.item);
          break;
        case 'sortBag':
          if (client.player) world.sortInventory(client.player.playerId);
          break;
        case 'swapBag':
          if (client.player) world.swapInventory(client.player.playerId, msg.from, msg.to);
          break;
        case 'discard':
          if (client.player) world.discard(client.player.playerId, msg, now);
          break;
        case 'addAttributes':
          if (client.player) world.addAttributes(client.player.playerId, msg, now);
          break;
        case 'militaryCraft':
          if (client.player) world.militaryCraft(client.player.playerId, msg, now);
          break;
        case 'militaryBoard':
        case 'claimMilitary':
          if (client.player) world.militaryAction(client.player.playerId, msg);
          break;
        case 'relic':
        case 'warehouse':
        case 'openWarehouse':
        case 'buyWarehouseSlot':
        case 'meritExchange':
          if (client.player) world.villageAction(client.player.playerId, msg, now);
          break;
        case 'buy':
          if (client.player) world.buy(client.player.playerId, msg.item, msg.count);
          break;
        case 'sell':
          if (client.player) world.sell(client.player.playerId, msg.item, msg.count, msg.index, msg.expectedEnhance);
          break;
        case 'ping':
          client.conn.send({ t: 'pong', c: msg.c, s: now });
          break;
      }
    }
    let pending: OnlinePlayer | undefined;
    return {
      message,
      lost(at) {
        clients.delete(client);
        pending = detach(client, at);
        if (pending) pending.pendingLeave = client;
      },
      closed() {
        if (pending) {
          if (pending.pendingLeave !== client) return;
          pending.pendingLeave = undefined;
          finishDisconnect(pending);
        } else {
          clients.delete(client);
          finishDisconnect(detach(client, performance.now()));
        }
      },
    };
  }

  // ---- 固定步长的主循环 ----

  let startedAt: number;
  let tickIndex = 0;
  let loopTimer: NodeJS.Timeout | undefined;

  async function cleanExpiredLoot(): Promise<void> {
    try {
      // 用已经推进过的模拟时钟，避免清理掉下一帧尚能拾取的物品。
      await characters.pruneExpiredLoot(performance.timeOrigin + startedAt + tickIndex * TICK_MS);
    } catch (err) {
      console.error(`[db] 清理过期战利品失败：${errorText(err)}`);
    } finally {
      if (!shuttingDown) lootCleanupTimer = setTimeout(cleanExpiredLoot, LOOT_CLEANUP_INTERVAL_MS);
    }
  }
  let lootCleanupTimer = setTimeout(cleanExpiredLoot, LOOT_CLEANUP_INTERVAL_MS);

  function loop(): void {
    let ran = 0;
    // tick 的时间用计划时间而不是实际时间，这样快照的时间戳是均匀的。
    while (startedAt + (tickIndex + 1) * TICK_MS <= performance.now() && ran < MAX_CATCHUP_TICKS) {
      tickIndex++;
      const t0 = performance.now();
      const before = cpuTiming && process.threadCpuUsage();
      if (world.profile) world.profile.inTick = true;
      const now = startedAt + tickIndex * TICK_MS;
      // 仍在滞留的玩家可能在同一步满足离场条件，也限制单步清理开销。
      let removed = 0;
      for (const player of detached) {
        if (!world.canLeave(player.playerId, now)) continue;
        removeFromWorld(player);
        if (++removed >= LEAVE_BATCH_SIZE || performance.now() - t0 >= LEAVE_BATCH_MS) break;
      }
      world.tick(now);
      if (world.profile) world.profile.inTick = false;
      const elapsed = performance.now() - t0;
      if (before && cpuTiming) {
        const { user, system } = process.threadCpuUsage(before);
        const ms = (user + system) / 1000;
        cpuTiming.tickCpu.add(ms);
        cpuTiming.tickOffCpu.add(Math.max(0, elapsed - ms));
      }
      tickTimes.add(elapsed);
      tickLag.add(t0 - now);
      currentWindow.ticks++;
      currentWindow.totalMs += elapsed;
      if (elapsed > currentWindow.maxMs) currentWindow.maxMs = elapsed;
      if (elapsed > maxTickMsEver) maxTickMsEver = elapsed;
      ran++;
    }
    if (ran === MAX_CATCHUP_TICKS) {
      const behind = Math.floor((performance.now() - startedAt) / TICK_MS) - tickIndex;
      if (behind > 0) {
        skippedTicks += behind;
        tickIndex += behind;
      }
    }
    const next = startedAt + (tickIndex + 1) * TICK_MS;
    compute.deliveries.nextTick = next;
    loopTimer = setTimeout(loop, Math.max(0, next - performance.now()));
  }

  const statsTimer = setInterval(() => {
    const now = performance.now();
    bytesPerSecond = Math.round((wire.bytes - lastBytes) * 1000 / (now - wireAt));
    lastBytes = wire.bytes;
    wireAt = now;
    lastWindow = currentWindow;
    currentWindow = { ticks: 0, totalMs: 0, maxMs: 0 };
    if (world.playerCount > 0) {
      const s = statsSnapshot();
      console.log(
        `[stats] players=${s.players} tick avg=${s.tickMs.avg}ms max=${s.tickMs.max}ms ` +
          `pathfinds=${s.pathfinds} deferred=${s.deferredPathfinds} rejected=${s.rejectedMoves} skipped=${s.skippedTicks} ` +
          `monsters=${s.monsters} monsterPathfinds=${s.monsterPathfinds} hits=${s.hits} ` +
          `drops=${s.drops} dropped=${s.dropped} pickedUp=${s.pickedUp} bought=${s.bought} sold=${s.sold}`,
      );
    }
  }, STATS_WINDOW_MS);

  // ---- 关服 ----

  async function shutdown(): Promise<void> {
    if (shuttingDown) return;
    shuttingDown = true;
    // 兜底：数据库卡住时也要能退出。
    setTimeout(() => process.exit(1), SHUTDOWN_FLUSH_TIMEOUT_MS + 2000).unref();
    clearTimeout(loopTimer);
    clearTimeout(lootCleanupTimer);
    for (const timer of chestRecoveryTimers.values()) clearTimeout(timer);
    clearTimeout(saveTimer);
    clearInterval(statsTimer);
    clearInterval(autosaveTimer);
    clearInterval(accountStatusTimer);
    gcObserver.disconnect();
    world.stopReplication();
    compute.close();

    // 先把所有人的位置、血量和背包记下来，再断开连接、写库。
    for (const player of [...online.values()]) removeFromWorld(player);
    direct?.close();
    gateway?.close();
    adminServer?.close();
    httpServer.close();

    let timeout: NodeJS.Timeout | undefined;
    try {
      await Promise.race([
        characters.flushOnShutdown(),
        new Promise((_, reject) => {
          timeout = setTimeout(() => reject(new Error('超时')), SHUTDOWN_FLUSH_TIMEOUT_MS);
        }),
      ]);
    } catch (err) {
      console.error(`[db] 关服写入失败，${characters.pendingCount} 项存档待确认：${errorText(err)}`);
    }
    clearTimeout(timeout);
    await Promise.allSettled([pool.end(), redis.close()]);
    process.exit(0);
  }

  process.on('SIGINT', () => void shutdown());
  process.on('SIGTERM', () => void shutdown());

  // 监听失败（比如端口被占用）时，ws 会把 HTTP 服务器的 error 再转发一次，两边都要接住。
  const onListenError = (err: Error): void => {
    console.error(`[server] 无法监听端口 ${config.port}：${errorText(err)}`);
    process.exit(1);
  };
  httpServer.on('error', onListenError);
  direct?.wss.on('error', onListenError);
  if (config.adminSocket) {
    adminServer = await listenAdminNotices(config.adminSocket, text => {
      const recipients = world.announceSystem(text);
      console.log(`[admin] 系统公告已向 ${recipients} 名在线玩家排队发送：${text}`);
      return recipients;
    });
    adminServer.on('error', err => console.error(`[admin] 公告接口异常：${errorText(err)}`));
  }
  // 同端口模式让网关占用原入口，主线程的 HTTP 服务只在本机随机端口接收转发。
  const httpAddress = config.gatewaySharedPort ? { port: 0, host: '127.0.0.1' } : { port: config.port, host: config.host };
  httpServer.listen(httpAddress, async () => {
    if (gateway) {
      try {
        const address = httpServer.address();
        if (!address || typeof address === 'string') throw new Error('HTTP 服务未就绪');
        await gateway.listen(config.gatewaySharedPort ? { host: config.host!, httpPort: address.port } : undefined);
      } catch (err) {
        if (shuttingDown) return;
        console.error(`[网关] 启动失败：${errorText(err)}`);
        process.exit(1);
      }
    }
    if (shuttingDown) return;
    // 监听就绪后才开始计模拟步，加载线程期间尚未接入游戏。
    startedAt = performance.now();
    const host = config.host?.includes(':') ? `[${config.host}]` : (config.host ?? 'localhost');
    console.log(
      `[server] listening on http://${host}:${config.port} (WebSocket path ${config.gatewayPort ? `ws://127.0.0.1:${config.gatewayPort}` : ''}${WS_PATH}), ` +
        `map seed ${config.mapSeed}, ${monsters} monsters${boss ? ' + world boss' : ''}` +
        (staticFiles ? `, serving client from ${config.staticDir}` : ''),
    );
    loop();
  });
}

function round3(v: number): number {
  return Math.round(v * 1000) / 1000;
}

main().catch((err: unknown) => {
  console.error(`[server] 启动失败：${errorText(err)}`);
  process.exit(1);
});
