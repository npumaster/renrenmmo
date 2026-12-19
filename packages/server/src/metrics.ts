// 毫秒级区分模拟延迟；超过一秒的存档积压按 10ms 分桶，避免全部记成 1001ms。
const LAST_BIN = 6901;
const upperBound = (bin: number) => bin <= 1000 ? bin : bin === LAST_BIN ? 60001 : 1000 + (bin - 1000) * 10;

/** 固定大小的毫秒直方图。写入不分配对象，读统计时才计算分位数。 */
export class Durations {
  private readonly bins = new Uint32Array(LAST_BIN + 1);
  private count = 0;
  private max = 0;
  add(ms: number): void {
    const bin = ms <= 1000 ? Math.max(0, Math.ceil(ms)) : Math.min(LAST_BIN, 1000 + Math.ceil((ms - 1000) / 10));
    this.bins[bin]++;
    this.max = Math.max(ms, this.max);
    this.count++;
  }
  read() {
    const quantile = (fraction: number) => {
      if (!this.count) return 0;
      const rank = Math.ceil(fraction * this.count);
      let n = 0;
      for (let i = 0; i < this.bins.length; i++) if ((n += this.bins[i]) >= rank) return i === LAST_BIN ? Math.ceil(this.max) : upperBound(i);
      return 0;
    };
    return { count: this.count, p95: quantile(0.95), p99: quantile(0.99), max: Math.round(this.max * 100) / 100 };
  }
  histogram(): [number, number][] {
    const result: [number, number][] = [];
    for (let i = 0; i < this.bins.length; i++) if (this.bins[i]) result.push([upperBound(i), this.bins[i]]);
    return result;
  }
}
