export const MAX_CAPACITY_COUNT = 4000;

/** 常规验收适用于单轮与升降档。严格性能目标独立判断。 */
export function meetsTickGoal({ tickP95, tickP99 }: { tickP95: number; tickP99: number }): boolean {
  return tickP95 <= 30 && tickP99 <= 40;
}

/** 常规验收只在 3000 人档同时检查实收和同步等待。实收须在报告取整前判定。 */
export function meetsSnapshotGoal(count: number, receivedHz: number, syncWait: Summary | undefined): boolean {
  if (count !== 3000) return true;
  return Number.isFinite(receivedHz) && receivedHz >= 9 &&
    syncWait !== undefined && syncWait.count > 0 && syncWait.p95 <= 130;
}

export function capacityLadder(limit: number): number[] {
  if (!Number.isInteger(limit) || limit < 1 || limit > MAX_CAPACITY_COUNT) {
    throw new Error(`请检查人数（1–${MAX_CAPACITY_COUNT}）。`);
  }
  return [...[50, 200, 500, 1000, 2000, 2500, 3000, 3500, 3750].filter(n => n < limit), limit];
}

interface ScenarioResult {
  scenario: string;
  count: number;
  atRally: number;
  hits: number;
  pickups: number;
  pvpHits: number;
}

/** 单场与整套压测按当前档位判定，只有千人团战使用 60% 的集结门槛。 */
export function meetsScenarioGoal({ scenario, count, atRally, hits, pickups, pvpHits }: ScenarioResult): boolean {
  if (scenario === 'mixed') return hits > 0 && pickups > 0;
  const requiredPercent = scenario === 'battle' && count === 1000 ? 60 : 70;
  return atRally * 100 >= count * requiredPercent && (scenario !== 'battle' || pvpHits > 0);
}

type Histogram = [number, number][];
interface Summary { count: number; p95: number; p99: number }

/** 直方图是进程累计值。保留本档样本数，区分零毫秒和没有采样。 */
export function summarizeHistogram(before: Histogram, after: Histogram): Summary {
  const old = new Map(before);
  let count = 0;
  const samples = after.map(([ms, n]) => {
    const delta = n - (old.get(ms) ?? 0);
    if (delta < 0) throw new Error('测试期间服务统计重置');
    old.delete(ms);
    count += delta;
    return [ms, delta] as const;
  });
  if (old.size) throw new Error('测试期间服务统计重置');
  function percentile(fraction: number) {
    let rank = Math.ceil(count * fraction);
    if (!rank) return 0;
    for (const [ms, n] of samples) if ((rank -= n) <= 0) return ms;
    throw new Error('测试期间服务统计异常');
  }
  return { count, p95: percentile(.95), p99: percentile(.99) };
}

export function meetsPerformanceGoal(ok: boolean, hist: Record<string, Summary>, snapshotsPerPlayerSecond: number,
  fullRepairRatio: number | null): boolean {
  return ok && fullRepairRatio !== null && fullRepairRatio >= 0 && fullRepairRatio < .1 &&
    ['tick', 'move', 'lag', 'syncWait', 'transferWait'].every(k => hist[k]?.count > 0) &&
    hist.tick.p95 <= 20 && hist.tick.p99 <= 35 && hist.move.p95 <= 80 && hist.lag.p99 <= 25 &&
    snapshotsPerPlayerSecond >= 9 && hist.syncWait.p95 <= 100 && hist.transferWait.p99 <= 500;
}

export interface Sample {
  sampledAt: number;
  network: { sentSnapshots?: number; controlWrites?: number; controlMessages?: number };
  process: { activeMs?: number; elapsedMs?: number; workerActiveMs?: Record<string, number[]> };
  sync: { repairedFrames: number; sentRepairedFrames?: number; partialRepairs?: number; revisionRepairs?: number;
    preparedViews?: number; appliedViews?: number; patchedEntries?: number;
    pendingRepairs?: number; unconfirmedBases?: number; earlyConfirmed?: number;
    gatewayCatchups?: number; unpostedSnapshots?: number;
    membershipRepairs?: number; invalidAdditions?: number; pinnedRepairs?: number; revisionCauses?: Record<string, number> };
  profile?: Record<string, { calls: number; count: number; ms: number }>;
}

export function capacityDiagnostics(start: Sample, end: Sample) {
  const delta = (first?: number, last?: number) => first !== undefined && last !== undefined ? last - first : undefined;
  const repairedFrames = end.sync.repairedFrames - start.sync.repairedFrames;
  // 发送确认可能跨越采样边界，用期初、期末在途量还原本档完成的尝试。
  const completedRepairs = repairedFrames + (start.sync.pendingRepairs ?? 0) - (end.sync.pendingRepairs ?? 0);
  const sentRepairedFrames = delta(start.sync.sentRepairedFrames, end.sync.sentRepairedFrames);
  const sentSnapshots = delta(start.network.sentSnapshots, end.network.sentSnapshots);
  // 发送失败仍计入修复开销，但不能计入实际送出的完整修复占比。
  const fullRepairRatio = sentSnapshots !== undefined && sentSnapshots > 0 && sentRepairedFrames !== undefined &&
    repairedFrames >= 0 && sentRepairedFrames >= 0 && sentRepairedFrames <= sentSnapshots && sentRepairedFrames <= completedRepairs
    ? sentRepairedFrames / sentSnapshots : null;
  const activeMs = end.process.activeMs !== undefined && start.process.activeMs !== undefined
    ? end.process.activeMs - start.process.activeMs : undefined;
  const elapsedMs = end.process.elapsedMs !== undefined && start.process.elapsedMs !== undefined
    ? end.process.elapsedMs - start.process.elapsedMs : end.sampledAt - start.sampledAt;
  const workerUtilization = end.process.workerActiveMs && elapsedMs > 0
    ? Object.fromEntries(Object.entries(end.process.workerActiveMs).map(([pool, times]) => [
      pool, times.map((ms, i) => {
        const before = start.process.workerActiveMs?.[pool]?.[i];
        return before !== undefined && ms >= before ? Number(((ms - before) / elapsedMs).toFixed(3)) : null;
      }),
    ])) : undefined;
  const revisionCauses = start.sync.revisionCauses && end.sync.revisionCauses &&
    Object.fromEntries(Object.entries(end.sync.revisionCauses).map(([reason, n]) => {
      const value = delta(start.sync.revisionCauses?.[reason], n);
      return [reason, value !== undefined && value >= 0 ? value : null];
    }));
  const profile = start.profile && end.profile && Object.fromEntries(Object.entries(end.profile).map(([key, last]) => {
    const first = start.profile?.[key];
    if (!first || last.calls < first.calls || last.count < first.count || last.ms < first.ms) return [key, null];
    const calls = last.calls - first.calls, count = last.count - first.count, ms = last.ms - first.ms;
    return [key, { calls, count, sampledMs: Number(ms.toFixed(3)),
      estimatedMs: count && count <= calls ? Math.round(ms * calls / count) : null }];
  }));
  return {
    repairedFrames, sentRepairedFrames, sentSnapshots, fullRepairRatio, workerUtilization, revisionCauses, profile,
    controlWrites: delta(start.network.controlWrites, end.network.controlWrites),
    controlMessages: delta(start.network.controlMessages, end.network.controlMessages),
    partialRepairs: delta(start.sync.partialRepairs, end.sync.partialRepairs),
    pendingRepairChange: delta(start.sync.pendingRepairs, end.sync.pendingRepairs),
    unconfirmedBases: delta(start.sync.unconfirmedBases, end.sync.unconfirmedBases),
    earlyConfirmed: delta(start.sync.earlyConfirmed, end.sync.earlyConfirmed),
    gatewayCatchups: delta(start.sync.gatewayCatchups, end.sync.gatewayCatchups),
    unpostedSnapshots: delta(start.sync.unpostedSnapshots, end.sync.unpostedSnapshots),
    preparedViews: delta(start.sync.preparedViews, end.sync.preparedViews),
    appliedViews: delta(start.sync.appliedViews, end.sync.appliedViews),
    patchedEntries: delta(start.sync.patchedEntries, end.sync.patchedEntries),
    membershipRepairs: delta(start.sync.membershipRepairs, end.sync.membershipRepairs),
    revisionRepairs: delta(start.sync.revisionRepairs, end.sync.revisionRepairs),
    invalidAdditions: delta(start.sync.invalidAdditions, end.sync.invalidAdditions),
    pinnedRepairs: delta(start.sync.pinnedRepairs, end.sync.pinnedRepairs),
    eventLoopUtilization: activeMs !== undefined && activeMs >= 0 && elapsedMs > 0 ? activeMs / elapsedMs : undefined,
  };
}
