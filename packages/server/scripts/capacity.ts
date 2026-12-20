/** 发压机进程。通过 IPC 等所有分组进场后同时计时，统计区间只覆盖本档。 */
import { fork } from 'node:child_process';
import type { ChildProcess } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import { setTimeout as delay } from 'node:timers/promises';
import { parseArgs } from 'node:util';
import { DROP_LIFETIME_MS, totalXpForLevel, isCharacterClass, CLASS_SERIES, ARMOR_SERIES } from '@mmo/shared';
import { Pool } from 'pg';
import { connectRedis, KEY_PREFIX } from '../src/redis';
import { loadConfig } from '../src/config';
import { capacityDiagnostics, capacityLadder, meetsPerformanceGoal, meetsScenarioGoal, meetsSnapshotGoal, meetsTickGoal,
  summarizeHistogram, type Sample } from './capacityGoals';
import { summarizeSnapshotRates, type SnapshotSamples } from './snapshotRates';

const { values } = parseArgs({ options: {
  url: { type: 'string', default: 'ws://127.0.0.1:8080/ws' },
  'gateway-port': { type: 'string' },
  count: { type: 'string', default: '1000' }, duration: { type: 'string', default: '600' },
  scenario: { type: 'string', default: 'mixed' }, suite: { type: 'boolean' },
  'egress-mbps': { type: 'string' }, 'local-cleanup': { type: 'boolean' },
  pistols: { type: 'boolean' }, mages: { type: 'boolean' }, professions: { type: 'boolean' },
} });
const limit = Number(values.count), duration = Number(values.duration), bandwidth = Number(values['egress-mbps']);
const stages = capacityLadder(limit);
if (!Number.isInteger(duration) || duration < 1 ||
    !['mixed', 'battle', 'village'].includes(values.scenario) ||
    (values['egress-mbps'] !== undefined && (!Number.isFinite(bandwidth) || bandwidth <= 0))) throw new Error('请检查稳态时长、出口带宽和场景。');
if (values.professions && (values.pistols || values.mages)) throw Error('四职业测试须单独运行');
const endpoint = new URL(values.url), url = new URL(values.url);
url.protocol = url.protocol === 'wss:' ? 'https:' : 'http:';
url.pathname = '/stats'; url.search = '?hist=1';
const prefix = '演练' + randomBytes(4).toString('hex');
const password = randomBytes(24).toString('base64url');
const created = new Set<string>();
let db: Pool | undefined;
let cleanupRedis: string | undefined;
if ((values.pistols || values.mages || values.professions) && !values['local-cleanup']) throw new Error('测试装备仅允许配合 --local-cleanup 操作本次新建的开发账号。');
if (values['local-cleanup']) {
  const config = loadConfig();
  if (!['localhost','127.0.0.1','[::1]'].includes(endpoint.hostname) || endpoint.port === '5173' ||
      new URL(config.redisUrl).pathname !== '/1' || new URL(config.databaseUrl).searchParams.get('options') !== '-c search_path=dev') {
    throw new Error('本地清理限开发端口、dev schema 和 Redis 1。');
  }
  db = new Pool({ connectionString: config.databaseUrl });
  if ((await db.query('SELECT current_schema() AS schema')).rows[0]?.schema !== 'dev') throw new Error('数据库未隔离');
  cleanupRedis = config.redisUrl;
}

interface Stats extends Sample {
  gateway?: { online: boolean; port: number; sharedPort?: boolean; earlyAck?: boolean; bytesInFlight: number; peakBytes: number; batches: number;
    rejected: number; overloadCloses: number; restarts: number };
  dbPool?: { waiting: number };
  saves: { failedFlushes: number; oldestPendingTransferMs: number };
  pendingPvpTransfers: number;
  workers: Record<string, number>;
  spellsStarted: number; spellsCompleted: number; spellsCancelled: number; spellHits: number; shieldAbsorbed: number; manaPotionsUsed: number;
  players: number; drops: number; skippedTicks: number; unsavedCharacters: number;
  histograms: Record<string, [number, number][]>;
  network: Sample['network'] & { bytes: number; bytesPerSecond: number; bufferedBytes: number; slowDisconnects: number; skippedSnapshots: number };
  sync: Sample['sync'] & { peakOthers: number; busyFrames: number; coalescedFrames: number; monsterRepairs?: number };
  process: Sample['process'] & { rssBytes: number; cpuMs: number };
}
async function stats(): Promise<Stats> {
  const r = await fetch(url, { signal: AbortSignal.timeout(5000) });
  if (!r.ok) throw new Error('读取压测统计失败');
  const s = await r.json() as Stats;
  if (!s.histograms) throw new Error('目标服务未提供本版本的统计');
  return { ...s, sampledAt: performance.now() };
}

async function cleanAccounts(pool: Pool, redisUrl: string): Promise<void> {
  if (!created.size) return;
  const names = [...created];
  const rows = await pool.query<{ id: number; character_id: number }>(
    `SELECT a.id, c.id AS character_id FROM dev.accounts a JOIN dev.characters c ON c.account_id=a.id
     WHERE a.username=ANY($1::text[])`, [names]);
  const owners = new Set(rows.rows.map(a => a.id));
  // 子进程在登录后意外退出时可能来不及注销，只清理这批自建账号在开发库的会话。
  const redis = await connectRedis(redisUrl);
  try {
    for await (const keys of redis.scanIterator({ MATCH: KEY_PREFIX + 'session:*', COUNT: 128 })) {
      if (!keys.length) continue;
      const values = await redis.mGet(keys);
      const stale = keys.filter((_, i) => {
        try { return owners.has(JSON.parse(values[i] ?? 'null')?.accountId); }
        catch { return false; }
      });
      if (stale.length) await redis.del(stale);
    }
  } finally { await redis.close(); }
  await pool.query('DELETE FROM dev.pvp_drops WHERE owner_id=ANY($1::int[])', [rows.rows.map(a => a.character_id)]);
  await pool.query('DELETE FROM dev.accounts WHERE id=ANY($1::int[]) AND username=ANY($2::text[])', [[...owners], names]);
}
type Result = { online: number; seconds: number; unknown: number; brokenFrames: number; hits: number; pvpHits: number; fractionalManaUpdates: number;
  pickups: number; snapshots: number; chat: number; atRally: number; maxOtherPlayers: number; pistolShots: number; reloadsCompleted: number };
async function drain(waitForDrops = false): Promise<void> {
  const deadline = Date.now() + 40_000 + (waitForDrops ? DROP_LIFETIME_MS : 0);
  while (Date.now() < deadline) {
    const s = await stats();
    if (!s.players && !s.unsavedCharacters && (!waitForDrops || !s.drops)) return;
    await delay(1000);
  }
  throw new Error(waitForDrops ? '测试角色、存档或地面掉落尚未排空' : '上轮玩家或存档尚未排空');
}

async function stage(count: number, seconds: number, scenario: string): Promise<boolean> {
  await drain();
  const gatewayPort = values['gateway-port'];
  const gateway = (await stats()).gateway;
  if (gateway?.sharedPort) {
    if (!gateway.online || gatewayPort !== undefined || endpoint.port === '5173') {
      throw new Error('同端口网关测试请使用独立测试服的原地址，不传 --gateway-port');
    }
  } else if (gatewayPort !== undefined || gateway) {
    if (!gateway?.online || endpoint.hostname !== '127.0.0.1' || gateway.port !== Number(gatewayPort)) {
      throw new Error('请核对开发服网关状态和 --gateway-port');
    }
  }
  console.log(`[容量] ${count} 人 ${scenario}，全员进场后计时 ${seconds} 秒，测试账号前缀 ${prefix}`);
  const children: ChildProcess[] = [];
  let baseline: Stats | undefined, finish: Stats | undefined, sampleTimer: NodeJS.Timeout | undefined;
  let ready = 0, peakBytes = 0, peakRss = 0, backlogWindows = 0, congested = false, sampling = false;
  let peakPending = 0, oldestPendingMs = 0;
  let peakPoolWaiters: number | undefined;
  const observe = (s: Stats) => {
    if (s.dbPool) peakPoolWaiters = Math.max(peakPoolWaiters ?? 0, s.dbPool.waiting);
    peakPending = Math.max(peakPending, s.pendingPvpTransfers);
    oldestPendingMs = Math.max(oldestPendingMs, s.saves.oldestPendingTransferMs);
  };
  const results: Result[] = [];
  const snapshotSamples: (SnapshotSamples | null)[] = [];
  const mageWeapons = ['mage_staff_1', 'mage_staff_2', 'mage_staff_4'] as const;
  let mageIndex = 0, archerIndex = 0;
  const rangerWeapons = ['bow_7', 'pistol_7', 'mage_pistol_7'] as const;
  for (let offset = 0; offset < count; offset += 125) {
    children.push(fork(new URL('./bots.ts', import.meta.url), [
      '--url', values.url, '--prefix', prefix, '--offset', String(offset), '--count', String(Math.min(125, count - offset)),
      ...(gatewayPort ? ['--gateway-port', gatewayPort] : []),
      '--scenario', scenario, '--duration', String(seconds), '--chat', '--chat-stride', '20',
      ...(values.professions ? ['--professions'] : []), ...(values.pistols ? ['--pistols'] : []), ...(values.mages ? ['--mages'] : []),
    ], { execArgv: ['--import','tsx'], env: { ...process.env, BENCH_PASSWORD: password }, stdio: ['ignore','ignore','inherit','ipc'] }));
  }
  const stop = () => { for (const child of children) if (child.exitCode === null) child.kill('SIGTERM'); };
  let cancelled = false, failedChild = false;
  const cancel = () => { cancelled = true; stop(); };
  process.once('SIGINT', cancel);
  process.once('SIGTERM', cancel);
  let startupError: unknown;
  const exits = children.map(child => new Promise<void>((resolve, reject) => {
    child.on('message', async (m: { ready?: boolean; result?: Result; samples?: SnapshotSamples | null;
      registered?: string; pistol?: boolean; mage?: boolean; role?: string }) => {
      if (m.registered?.startsWith(prefix) && !created.has(m.registered)) {
        created.add(m.registered);
        if (values.pistols || values.mages || values.professions) {
          try {
            if (values.professions) {
              if (!isCharacterClass(m.role)) throw Error('测试职业无效');
              const mainHand = m.role === 'archer' ? rangerWeapons[archerIndex++ % rangerWeapons.length]!
                : { adventurer: 'blade_7', mage: 'mage_staff_7', knight: 'knight_blade_7' }[m.role];
              const gear = { ...ARMOR_SERIES[CLASS_SERIES[m.role][5]].items, mainHand,
                ...(m.role === 'knight' && { offHand: 'shield_5' }) };
              await db!.query(
                `UPDATE dev.characters c SET xp=$2,items=$3::jsonb,equipment=$4::jsonb,weapon=$5 FROM dev.accounts a
                 WHERE c.account_id=a.id AND a.username=$1 AND c.faction IS NULL AND c.x IS NULL`,
                [m.registered, totalXpForLevel(30), JSON.stringify({ battle_sigil: 10, mana_potion: 10 }), JSON.stringify(gear), mainHand]);
            } else if (m.mage) {
              const mainHand = mageWeapons[mageIndex++ % mageWeapons.length];
              await db!.query(
                `UPDATE dev.characters c SET xp=$2,items=$3::jsonb,equipment=$4::jsonb,weapon=$5 FROM dev.accounts a
                 WHERE c.account_id=a.id AND a.username=$1 AND c.faction IS NULL AND c.x IS NULL`,
                [m.registered, totalXpForLevel(15), JSON.stringify({ mana_potion: 10 }), JSON.stringify({ mainHand }), mainHand]);
            } else if (m.pistol) await db!.query(
              `UPDATE dev.characters c SET equipment=$2::jsonb, weapon=$3
               FROM dev.accounts a WHERE c.account_id=a.id AND a.username=$1 AND c.faction IS NULL AND c.x IS NULL`,
              [m.registered, JSON.stringify({ mainHand: 'pistol_1' }), 'pistol_1']);
            if (child.connected) child.send({ fixtureReady: m.registered });
          } catch (err) { startupError = err; stop(); }
        }
      }
      if (m.result) {
        results.push(m.result);
        snapshotSamples.push(m.samples ?? null);
        if (results.length === children.length) {
          clearInterval(sampleTimer);
          try { finish = await stats(); }
          catch (err) { startupError = err; }
          finally { for (const c of children) if (c.connected) c.send('finish'); }
        }
      }
      if (m.ready && ++ready === children.length) {
        try {
          baseline = await stats();
          observe(baseline);
          for (const c of children) c.send('start');
          console.log(`[容量] ${count} 人全部就绪`);
          sampleTimer = setInterval(async () => {
            if (sampling) return;
            sampling = true;
            try {
              const sample = await stats();
              observe(sample);
              peakBytes = Math.max(peakBytes, sample.network.bytesPerSecond);
              peakRss = Math.max(peakRss, sample.process.rssBytes);
              backlogWindows = sample.network.bufferedBytes > 1 << 20 ? backlogWindows + 1 : 0;
              if (backlogWindows >= 3) congested = true;
            } catch (err) { startupError = err; stop(); }
            finally { sampling = false; }
          }, 5000);
        } catch (err) { startupError = err; stop(); }
      }
    });
    child.once('error', err => { stop(); reject(err); });
    child.once('exit', code => { if (code !== 0) { failedChild = true; stop(); } resolve(); });
  }));
  try {
    await Promise.all(exits);
    if (cancelled) throw new Error('压测已中止');
    if (startupError) throw startupError;
    if (failedChild || !baseline || !finish || results.length !== children.length) {
      console.log(`[容量] ${count} 人 ${scenario} 未完成，${ready}/${children.length} 个发压进程全员就绪。`);
      return false;
    }
    const end = finish;
    observe(end);
    await drain();
    const failedFlushes = (await stats()).saves.failedFlushes - baseline.saves.failedFlushes;
    const sum = (k: keyof Result) => results.reduce((n, r) => n + r[k], 0);
    const hist = Object.fromEntries(Object.entries(baseline.histograms)
      .map(([k, before]) => [k, summarizeHistogram(before, end.histograms[k])]));
    const { tick, lag, move, ...stagesMs } = hist;
    const receivedSnapshots = sum('snapshots');
    const snapshotRate = receivedSnapshots / seconds / count;
    const networkWorker = end.gateway && baseline.gateway ? {
      port: end.gateway.port, online: end.gateway.online, sharedPort: end.gateway.sharedPort,
      earlyAck: end.gateway.earlyAck, peakBytesSinceStart: end.gateway.peakBytes,
      bytesInFlight: end.gateway.bytesInFlight, batches: end.gateway.batches - baseline.gateway.batches,
      rejected: end.gateway.rejected - baseline.gateway.rejected,
      overloadCloses: end.gateway.overloadCloses - baseline.gateway.overloadCloses,
      restarts: end.gateway.restarts - baseline.gateway.restarts,
    } : undefined;
    const result = { count, scenario, seconds: Math.min(...results.map(r => r.seconds)), online: sum('online'),
      gateway: networkWorker,
      tickP95: tick.p95, tickP99: tick.p99, loopP99: lag.p99, moveP95: move.p95,
      tickSamples: tick.count, loopSamples: lag.count, moveSamples: move.count,
      workers: end.workers, peakPending, oldestPendingMs, peakPoolWaiters, stagesMs,
      skipped: end.skippedTicks - baseline.skippedTicks, unknown: sum('unknown'), brokenFrames: sum('brokenFrames'),
      slowDisconnects: end.network.slowDisconnects - baseline.network.slowDisconnects, congested,
      droppedSnapshots: end.network.skippedSnapshots - baseline.network.skippedSnapshots,
      bytesPerPlayerSecond: Math.round((end.network.bytes - baseline.network.bytes) / count / seconds),
      peakMbps: Math.max(peakBytes, end.network.bytesPerSecond) * 8 / 1e6,
      peakRssMiB: Math.ceil(Math.max(peakRss, baseline.process.rssBytes, end.process.rssBytes) / 1048576),
      cpuCores: Number(((end.process.cpuMs - baseline.process.cpuMs) / (1000 * seconds)).toFixed(2)),
      receivedSnapshots, snapshotsPerPlayerSecond: Number(snapshotRate.toFixed(2)), chatDeliveries: sum('chat'),
      snapshotRates: summarizeSnapshotRates(snapshotSamples, count, receivedSnapshots),
      busySyncFrames: end.sync.busyFrames - baseline.sync.busyFrames, ...capacityDiagnostics(baseline, end),
      monsterRepairs: (end.sync.monsterRepairs ?? 0) - (baseline.sync.monsterRepairs ?? 0),
      coalescedFrames: end.sync.coalescedFrames - baseline.sync.coalescedFrames,
      ...(values.mages ? { spellsStarted: end.spellsStarted - baseline.spellsStarted, spellsCompleted: end.spellsCompleted - baseline.spellsCompleted, spellsCancelled: end.spellsCancelled - baseline.spellsCancelled, spellHits: end.spellHits - baseline.spellHits, shieldAbsorbed: end.shieldAbsorbed - baseline.shieldAbsorbed, manaPotionsUsed: end.manaPotionsUsed - baseline.manaPotionsUsed } : {}),
      hits: sum('hits'), pvpHits: sum('pvpHits'), pickups: sum('pickups'), atRally: sum('atRally'),
      failedFlushes, fractionalManaUpdates: sum('fractionalManaUpdates'),
      pistolShots: sum('pistolShots'), reloadsCompleted: sum('reloadsCompleted'),
      peakOthers: Math.max(...results.map(r => r.maxOtherPlayers)) };
    const ok = result.seconds >= seconds && result.online === count && meetsTickGoal(result) &&
      meetsSnapshotGoal(count, snapshotRate, stagesMs.syncWait) &&
      (!gateway || (networkWorker?.online === true && networkWorker.batches > 0 && !networkWorker.rejected &&
        !networkWorker.overloadCloses && !networkWorker.restarts)) &&
      result.moveP95 <= 150 && result.skipped === 0 && result.unknown === 0 && result.brokenFrames === 0 &&
      !result.slowDisconnects && !congested && result.peakOthers <= 96 && (!bandwidth || result.peakMbps < bandwidth * .7) &&
      !failedFlushes && (!values.mages || scenario === 'village' ||
        result.fractionalManaUpdates > 0 && (result.spellsCompleted ?? 0) > 0 && (result.spellHits ?? 0) > 0) &&
      (!values.pistols || scenario === 'village' || result.pistolShots > 0 && result.reloadsCompleted > 0) &&
      meetsScenarioGoal(result);
    const strictOk = meetsPerformanceGoal(ok, hist, snapshotRate, result.fullRepairRatio);
    const loopback = ['localhost', '127.0.0.1', '[::1]'].includes(endpoint.hostname);
    console.log('[容量] ' + JSON.stringify({ ...result, ok, strictOk, loopback,
      withinEgressBudget: bandwidth > 0 ? result.peakMbps < bandwidth * .7 : null }));
    return ok;
  } finally {
    clearInterval(sampleTimer);
    process.off('SIGINT', cancel);
    process.off('SIGTERM', cancel);
    stop();
  }
}

try {
  if (values.suite) {
    const ladder: number[] = [];
    for (const n of stages) {
      if (!await stage(n, 600, 'mixed')) break;
      ladder.push(n);
    }
    let passed = 0;
    for (const n of ladder.reverse()) {
      if (await stage(n, 600, 'village') && await stage(n, 3600, 'mixed') && await stage(n, 3600, 'battle')) {
        passed = n;
        break;
      }
    }
    if (passed) console.log(`[容量] 两种长稳场景通过 ${passed} 人。` + (bandwidth
      ? `游戏消息带宽通过，20% 余量对应 ${Math.floor(passed * .8)} 人。还需核验真实设备和出口链路。` : '出口带宽和真实设备帧率另行核验。'));
    if (passed < limit) process.exitCode = 1;
  } else if (!await stage(limit, duration, values.scenario)) process.exitCode = 1;
} finally {
  if (db) {
    try {
      // 战利品会在角色下线后继续留在世界中。提前删掉对应数据库行会让下一轮拾取无法确认。
      await drain(true);
      await cleanAccounts(db, cleanupRedis!);
      console.log(`[容量] 已清理本次注册的 ${created.size} 个开发测试账号。`);
    } finally { await db.end(); }
  }
}
