/** 仅用于进程间汇总，不把逐人计数和间隔桶写进报告。 */
export interface SnapshotSamples {
  durationMs: number;
  counts: number[];
  intervals: [number, number][];
  maxGapMs: number;
}

/** 每个发压进程在全员就绪后新建一次，时间来自本进程的单调时钟。 */
export class SnapshotRates {
  private readonly counts: number[];
  private readonly last: number[];
  private readonly intervals = new Map<number, number>();
  private maxGapMs = 0;

  constructor(players: number, private readonly start: number) {
    this.counts = new Array(players).fill(0);
    this.last = new Array(players).fill(start);
  }

  receive(player: number, now: number): void {
    const gap = now - this.last[player];
    if (!(gap >= 0)) this.maxGapMs = NaN;
    this.maxGapMs = Math.max(this.maxGapMs, gap);
    // 窗口起点不是上一帧；同一毫秒内连续收到的快照仍是有效样本。
    if (this.counts[player]++ > 0) {
      const ms = Math.round(gap);
      this.intervals.set(ms, (this.intervals.get(ms) ?? 0) + 1);
    }
    this.last[player] = now;
  }

  finish(end: number): SnapshotSamples | null {
    if (!(end > this.start) || !Number.isFinite(this.maxGapMs)) return null;
    let max = this.maxGapMs;
    for (const last of this.last) {
      if (last > end) return null;
      max = Math.max(max, end - last);
    }
    return { durationMs: end - this.start, counts: this.counts.slice(), intervals: [...this.intervals], maxGapMs: Math.round(max) };
  }
}

/** 频率每人一票，间隔每对同一人的相邻快照一票，不能对子进程分位数再取分位数。 */
export function summarizeSnapshotRates(groups: (SnapshotSamples | null | undefined)[], players: number, snapshots: number) {
  const rates: number[] = [];
  const histogram = new Map<number, number>();
  let maxGapMs = 0, received = 0, intervalSamples = 0;
  for (const group of groups) {
    if (!group) return null;
    const { durationMs, counts, intervals, maxGapMs: gap } = group;
    if (!Number.isFinite(durationMs) || durationMs <= 0 || !Number.isSafeInteger(gap) || gap < 0 ||
        gap > Math.round(durationMs) || !Array.isArray(counts) || !counts.length || !Array.isArray(intervals)) return null;
    maxGapMs = Math.max(maxGapMs, gap);
    let expected = 0;
    for (const count of counts) {
      if (!Number.isSafeInteger(count) || count < 0 || (!count && gap !== Math.round(durationMs))) return null;
      received += count;
      expected += Math.max(0, count - 1);
      rates.push(count * 1000 / durationMs);
    }
    for (const bucket of intervals) {
      if (!Array.isArray(bucket) || bucket.length !== 2) return null;
      const [ms, n] = bucket;
      if (!Number.isSafeInteger(ms) || ms < 0 || ms > gap || !Number.isSafeInteger(n) || n <= 0) return null;
      histogram.set(ms, (histogram.get(ms) ?? 0) + n);
      intervalSamples += n;
      expected -= n;
    }
    if (expected !== 0) return null;
  }
  if (!rates.length || rates.length !== players || received !== snapshots) return null;
  rates.sort((a, b) => a - b);
  const sorted = [...histogram].sort(([a], [b]) => a - b);
  function interval(percent: number) {
    let rank = Math.ceil(intervalSamples * percent / 100);
    for (const [ms, n] of sorted) if ((rank -= n) <= 0) return ms;
    return null;
  }
  const mid = Math.floor(rates.length / 2);
  const median = rates.length % 2 ? rates[mid] : (rates[mid - 1] + rates[mid]) / 2;
  return {
    players, minHz: Number(rates[0].toFixed(2)), p5Hz: Number(rates[Math.ceil(players / 20) - 1].toFixed(2)),
    medianHz: Number(median.toFixed(2)), intervalSamples, intervalP95Ms: interval(95), intervalP99Ms: interval(99), maxGapMs,
  };
}
