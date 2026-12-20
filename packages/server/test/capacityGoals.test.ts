import { describe, expect, it } from 'vitest';
import { capacityDiagnostics, capacityLadder, meetsPerformanceGoal, meetsScenarioGoal, meetsSnapshotGoal, meetsTickGoal,
  summarizeHistogram } from '../scripts/capacityGoals';

describe('容量测试档位', () => {
  it('从低到高包含目标一次，不越过目标', () => {
    expect(capacityLadder(1)).toEqual([1]);
    expect(capacityLadder(1000)).toEqual([50, 200, 500, 1000]);
    expect(capacityLadder(3000)).toEqual([50, 200, 500, 1000, 2000, 2500, 3000]);
    expect(capacityLadder(3200)).toEqual([50, 200, 500, 1000, 2000, 2500, 3000, 3200]);
    expect(capacityLadder(4000)).toEqual([50, 200, 500, 1000, 2000, 2500, 3000, 3500, 3750, 4000]);
  });

  it.each([0, 4001, 1.5, NaN])('拒绝非法目标 %s', limit => {
    expect(() => capacityLadder(limit)).toThrow('1–4000');
  });
});

describe('容量测试场景验收', () => {
  const syncWait = { count: 100, p95: 130, p99: 180 };

  it('3000 人档同步等待 P95 最多 130 毫秒，缺失或没有样本也不通过', () => {
    expect(meetsSnapshotGoal(3000, 9, syncWait)).toBe(true);
    expect(meetsSnapshotGoal(3000, 10, { ...syncWait, p95: 131 })).toBe(false);
    expect(meetsSnapshotGoal(3000, 10, { count: 0, p95: 0, p99: 0 })).toBe(false);
    expect(meetsSnapshotGoal(3000, 10, undefined)).toBe(false);
  });

  it('3000 人每人每秒实收至少 9 帧，60 秒少一帧即使显示 9.00 也不通过', () => {
    const required = 3000 * 60 * 9;
    const short = (required - 1) / 60 / 3000;
    expect(short.toFixed(2)).toBe('9.00');
    expect(meetsSnapshotGoal(3000, short, syncWait)).toBe(false);
    expect(meetsSnapshotGoal(3000, required / 60 / 3000, syncWait)).toBe(true);
    expect(meetsSnapshotGoal(3000, 10, syncWait)).toBe(true);
    expect(meetsSnapshotGoal(3000, NaN, syncWait)).toBe(false);
  });

  it.each([2000, 2999, 3001, 3500])('常规验收中 %i 人档沿用原有快照要求', count => {
    expect(meetsSnapshotGoal(count, 8.8, { ...syncWait, p95: 150 })).toBe(true);
  });

  it.each([
    [26, 36, true], [30, 40, true], [31, 40, false], [30, 41, false],
  ] as const)('常规 Tick 验收 P95 为 %i ms、P99 为 %i ms 时结果为 %s', (tickP95, tickP99, ok) => {
    expect(meetsTickGoal({ tickP95, tickP99 })).toBe(ok);
  });

  const battle = { scenario: 'battle', count: 1000, atRally: 600, hits: 1, pickups: 0, pvpHits: 1 };

  it('千人团战在 600 人集结时达标，599 人不达标，仍须有 PvP 命中', () => {
    expect(meetsScenarioGoal(battle)).toBe(true);
    expect(meetsScenarioGoal({ ...battle, atRally: 599 })).toBe(false);
    expect(meetsScenarioGoal({ ...battle, pvpHits: 0 })).toBe(false);
  });

  it.each([
    ['battle', 500, 350],
    ['battle', 999, 700],
    ['battle', 3000, 2100],
    ['village', 1000, 700],
  ] as const)('%s 场景 %i 人仍要求至少 %i 人集结', (scenario, count, minimum) => {
    const result = { ...battle, scenario, count, pvpHits: scenario === 'battle' ? 1 : 0 };
    expect(meetsScenarioGoal({ ...result, atRally: minimum - 1 })).toBe(false);
    expect(meetsScenarioGoal({ ...result, atRally: minimum })).toBe(true);
  });

  it('混合玩法只检查命中和拾取，无需集结或 PvP 命中', () => {
    const mixed = { ...battle, scenario: 'mixed', atRally: 0, pvpHits: 0, pickups: 1 };
    expect(meetsScenarioGoal(mixed)).toBe(true);
    expect(meetsScenarioGoal({ ...mixed, hits: 0 })).toBe(false);
    expect(meetsScenarioGoal({ ...mixed, pickups: 0 })).toBe(false);
  });
});

describe('容量测试严格性能目标', () => {
  const hist = {
    tick: { count: 100, p95: 20, p99: 35 }, move: { count: 100, p95: 80, p99: 200 },
    lag: { count: 100, p95: 15, p99: 25 }, syncWait: { count: 100, p95: 100, p99: 150 },
    transferWait: { count: 100, p95: 300, p99: 500 },
  };

  it('含边界，原验收不通过或未取整的实收快照不足 9 Hz 时不通过', () => {
    expect(meetsPerformanceGoal(true, hist, 9, .0999)).toBe(true);
    expect(meetsPerformanceGoal(false, hist, 9, 0)).toBe(false);
    expect(meetsPerformanceGoal(true, hist, 8.999, 0)).toBe(false);
    expect(meetsPerformanceGoal(true, hist, 9, .1)).toBe(false);
    expect(meetsPerformanceGoal(true, hist, 9, null)).toBe(false);
  });

  it.each([
    ['tick', 'p95'], ['tick', 'p99'], ['move', 'p95'], ['lag', 'p99'], ['syncWait', 'p95'], ['transferWait', 'p99'],
  ] as const)('%s 的 %s 超限或缺样均不通过，真实零耗时仍有效', (key, metric) => {
    const over = { ...hist[key], [metric]: hist[key][metric] + 1 };
    expect(meetsPerformanceGoal(true, { ...hist, [key]: over }, 10, 0)).toBe(false);
    const empty = summarizeHistogram([[10, 5]], [[10, 5]]);
    expect(meetsPerformanceGoal(true, { ...hist, [key]: empty }, 10, 0)).toBe(false);
    const zero = summarizeHistogram([], [[0, 1]]);
    expect(meetsPerformanceGoal(true, { ...hist, [key]: zero }, 10, 0)).toBe(true);
  });

  it('缺少必要阶段不通过，GC 无样本不影响判定', () => {
    const { transferWait, ...partial } = hist;
    expect(meetsPerformanceGoal(true, partial, 10, 0)).toBe(false);
    expect(meetsPerformanceGoal(true, { ...partial, transferWait, gc: summarizeHistogram([], []) }, 10, 0)).toBe(true);
  });

  it('分位数只计算本档增量，拒绝被重置的累计桶', () => {
    expect(summarizeHistogram([[1, 1000], [20, 3]], [[1, 1000], [20, 98], [35, 4], [50, 1]]))
      .toEqual({ count: 100, p95: 20, p99: 35 });
    expect(() => summarizeHistogram([[1, 20]], [[1, 2]])).toThrow('重置');
    expect(() => summarizeHistogram([[1, 20]], [])).toThrow('重置');
  });
});

describe('稳态诊断', () => {
  const start = { sampledAt: 500, network: { sentSnapshots: 300 }, process: { activeMs: 200 },
    sync: { repairedFrames: 50, sentRepairedFrames: 40 } };
  const end = { sampledAt: 1750, network: { sentSnapshots: 400 }, process: { activeMs: 1200 },
    sync: { repairedFrames: 53, sentRepairedFrames: 42 } };
  it('按实际采样间隔和服务端发送增量计算，不用累计值', () => {
    expect(capacityDiagnostics(start, end)).toEqual({
      sentSnapshots: 100, repairedFrames: 3, sentRepairedFrames: 2, fullRepairRatio: .02, eventLoopUtilization: .8,
    });
  });

  it('只报告稳态区间内后台名单的准备、采用及就地修复次数', () => {
    const before = { ...start, sync: { ...start.sync, preparedViews: 15, appliedViews: 12, patchedEntries: 7 } };
    const after = { ...end, sync: { ...end.sync, preparedViews: 25, appliedViews: 20, patchedEntries: 10 } };
    expect(capacityDiagnostics(before, after)).toMatchObject({ preparedViews: 10, appliedViews: 8, patchedEntries: 3 });
    expect(capacityDiagnostics(start, after).preparedViews).toBeUndefined();
  });

  it('只外推本档有效采样，保留亚毫秒精度并分开报告视野失效原因', () => {
    const before = { ...start, sync: { ...start.sync, revisionCauses: { mixed: 4, reconnect: 2 } },
      profile: { review: { calls: 310, count: 10, ms: 3.3 }, repair: { calls: 2, count: 0, ms: 0 } } };
    const after = { ...end, sync: { ...end.sync, revisionCauses: { mixed: 6, reconnect: 2 } },
      profile: { review: { calls: 372, count: 12, ms: 3.45 }, repair: { calls: 4, count: 0, ms: 0 } } };
    expect(capacityDiagnostics(before, after)).toMatchObject({
      revisionCauses: { mixed: 2, reconnect: 0 },
      profile: { review: { calls: 62, count: 2, sampledMs: .15, estimatedMs: 5 }, repair: { estimatedMs: null } },
    });
    expect(capacityDiagnostics(after, before).profile?.review).toBeNull();
    expect(capacityDiagnostics(start, after).profile).toBeUndefined();
  });

  it('两次修复均被丢弃，仅发送一帧普通快照，完整修复占比为零', () => {
    expect(capacityDiagnostics(start, { ...end, network: { sentSnapshots: 301 },
      sync: { repairedFrames: 52, sentRepairedFrames: 40 } })).toMatchObject({
      sentSnapshots: 1, repairedFrames: 2, sentRepairedFrames: 0, fullRepairRatio: 0,
    });
  });

  it('按实际确认计算跨稳态边界的网关修复，不把尚未确认的基线算作成功', () => {
    const before = { ...start, sync: { ...start.sync, pendingRepairs: 3, unconfirmedBases: 4, earlyConfirmed: 8,
      gatewayCatchups: 2, unpostedSnapshots: 1 } };
    const after = { ...end, sync: { ...end.sync, sentRepairedFrames: 45, pendingRepairs: 1, unconfirmedBases: 6, earlyConfirmed: 15,
      gatewayCatchups: 6, unpostedSnapshots: 3 } };
    expect(capacityDiagnostics(before, after)).toMatchObject({
      repairedFrames: 3, sentRepairedFrames: 5, pendingRepairChange: -2, unconfirmedBases: 2, earlyConfirmed: 7, fullRepairRatio: .05,
      gatewayCatchups: 4, unpostedSnapshots: 2,
    });
    expect(capacityDiagnostics(before, { ...after, sync: { ...after.sync, pendingRepairs: 2 } }).fullRepairRatio).toBeNull();
  });

  it('没有发送或缺少新字段时不虚报修复率和利用率', () => {
    expect(capacityDiagnostics(start, start).fullRepairRatio).toBeNull();
    expect(capacityDiagnostics(start, { ...end, sync: { repairedFrames: 53 } }).fullRepairRatio).toBeNull();
    expect(capacityDiagnostics({ ...start, sync: { repairedFrames: 50 } }, end).fullRepairRatio).toBeNull();
    const legacy = capacityDiagnostics({ ...start, network: {}, process: {} }, end);
    expect(legacy.fullRepairRatio).toBeNull();
    expect(legacy.eventLoopUtilization).toBeUndefined();
  });

  it('计数回退或已发送修复多于总发送、总修复时，拒绝该档比值', () => {
    expect(capacityDiagnostics(start, { ...end, network: { sentSnapshots: 299 } }).fullRepairRatio).toBeNull();
    expect(capacityDiagnostics(start, { ...end, network: { sentSnapshots: 301 } }).fullRepairRatio).toBeNull();
    for (const sentRepairedFrames of [39, 44]) {
      expect(capacityDiagnostics(start, { ...end, sync: { repairedFrames: 53, sentRepairedFrames } }).fullRepairRatio).toBeNull();
    }
  });

  it('线程活跃度使用服务端时间差，回退的计数不作为有效样本', () => {
    const before = { ...start, process: { activeMs: 200, elapsedMs: 300, workerActiveMs: { path: [100, 200] } },
      network: { controlMessages: 10, controlWrites: 4 }, sync: { repairedFrames: 0, partialRepairs: 5 } };
    const after = { ...end, process: { activeMs: 1200, elapsedMs: 1300, workerActiveMs: { path: [420, 100] } },
      network: { controlMessages: 70, controlWrites: 9 }, sync: { repairedFrames: 0, partialRepairs: 12 } };
    expect(capacityDiagnostics(before, after)).toMatchObject({ workerUtilization: { path: [.32, null] },
      eventLoopUtilization: 1, controlMessages: 60, controlWrites: 5, partialRepairs: 7 });
  });
});
