import { describe, expect, it } from 'vitest';
import { SnapshotRates, summarizeSnapshotRates } from '../scripts/snapshotRates';

describe('稳态逐人实收快照', () => {
  it('分进程用实际计时算频率，按人数合并；间隔按样本数合并，不能跨人或跨进程', () => {
    const a = new SnapshotRates(1, 500);
    for (let i = 0; i <= 95; i++) a.receive(0, 500 + i * 10);
    const b = new SnapshotRates(3, 0);
    b.receive(0, 100);
    b.receive(1, 200);
    b.receive(0, 300);
    b.receive(1, 400);
    b.receive(2, 500);
    b.receive(0, 500);
    b.receive(1, 600);
    b.receive(2, 1000);
    // 96、1.5、1.5、1 Hz；100 个间隔分别为 95×10、4×200、1×500。
    expect(summarizeSnapshotRates([a.finish(1500), b.finish(2000)], 4, 104)).toEqual({
      players: 4, minHz: 1, p5Hz: 1, medianHz: 1.5, intervalSamples: 100,
      intervalP95Ms: 10, intervalP99Ms: 200, maxGapMs: 1500,
    });
  });

  it('P5 取向上取整的序位，零帧玩家也计入且全程停更；无相邻样本不报零延迟', () => {
    const rates = new SnapshotRates(21, 100);
    for (let i = 1; i < 21; i++) rates.receive(i, 600);
    expect(summarizeSnapshotRates([rates.finish(1100)], 21, 20)).toEqual({
      players: 21, minHz: 0, p5Hz: 1, medianHz: 1, intervalSamples: 0,
      intervalP95Ms: null, intervalP99Ms: null, maxGapMs: 1000,
    });
  });

  it('首帧等待和末帧停更只影响最大值，真实零毫秒间隔仍计入', () => {
    const rates = new SnapshotRates(1, 100);
    rates.receive(0, 900);
    rates.receive(0, 900.1);
    expect(summarizeSnapshotRates([rates.finish(1100)], 1, 2)).toMatchObject({
      intervalSamples: 1, intervalP95Ms: 0, intervalP99Ms: 0, maxGapMs: 800,
    });
    expect(summarizeSnapshotRates([rates.finish(2000)], 1, 2)?.maxGapMs).toBe(1100);
    rates.receive(0, 3000);
    expect(summarizeSnapshotRates([rates.finish(3100)], 1, 3)?.maxGapMs).toBe(2100);
  });

  it('缺进程、人数或总帧数不符、间隔桶异常、时钟回退不生成有效指标', () => {
    const rates = new SnapshotRates(1, 100);
    rates.receive(0, 150);
    rates.receive(0, 200);
    const valid = rates.finish(300)!;
    expect(summarizeSnapshotRates([valid, undefined], 1, 2)).toBeNull();
    expect(summarizeSnapshotRates([valid], 2, 2)).toBeNull();
    expect(summarizeSnapshotRates([valid], 1, 1)).toBeNull();
    expect(summarizeSnapshotRates([{ ...valid, intervals: [] }], 1, 2)).toBeNull();
    expect(summarizeSnapshotRates([{ ...valid, intervals: [[-1, 1]] }], 1, 2)).toBeNull();
    expect(summarizeSnapshotRates([{ ...valid, durationMs: NaN }], 1, 2)).toBeNull();
    expect(rates.finish(100)).toBeNull();
    expect(rates.finish(190)).toBeNull();
    rates.receive(0, 170);
    expect(rates.finish(300)).toBeNull();
  });
});
