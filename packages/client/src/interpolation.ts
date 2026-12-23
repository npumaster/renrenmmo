import { INTERP_DELAY_MS, SNAPSHOT_EVERY_TICKS, TICK_MS } from '@mmo/shared';
import type { CharacterKind } from '@mmo/shared';

export interface Sample {
  x: number;
  z: number;
  moving: boolean;
}

interface Snap extends Sample {
  time: number;
}

const MAX_SNAPS = 32;
const INTERVAL = SNAPSHOT_EVERY_TICKS * TICK_MS;
const RESERVE_MS = 40;
const MAX_DELAY_MS = INTERP_DELAY_MS + INTERVAL;
// 两个方向分别有 2cm 取整误差，前后步长之差的模最多约 5.7cm。
const STEP_TOLERANCE = .06;

/** 同一条连接的同类实体共用播放进度。只改变画面取样时间，战斗、选敌和校时仍读原数据。 */
export class SnapshotClock {
  private latest?: number;
  private nextAge = 0;
  private delay = INTERP_DELAY_MS;
  private lastFrame?: number;
  private displayed = -Infinity;

  /** 其他玩家的目标延迟固定，按整份快照推进，静止时可以没有实体增量。 */
  observe(time: number, serverNow: number): void {
    if (this.latest !== undefined && time <= this.latest) return;
    const age = serverNow - time;
    this.nextAge = age + INTERVAL;
    this.delay = this.targetDelay(this.delay, this.latest === undefined ? 0 : time - this.latest, age);
    this.latest = time;
  }

  protected targetDelay(_previous: number, _elapsed: number, _age: number): number {
    return INTERP_DELAY_MS;
  }

  sample(now: number, serverNow: number): number {
    const target = serverNow - this.delay;
    const latest = this.latest;
    if (latest === undefined) return target;
    const dt = this.lastFrame === undefined ? Infinity : now - this.lastFrame;
    this.lastFrame = now;
    // 切回前台或长时间断流后丢弃过期进度。普通校时和缓冲调整都不能倒放或跳帧。
    if (dt > 500 || latest - this.displayed > 1000) {
      this.displayed = Math.max(this.displayed, Math.min(latest, target));
    } else if (dt > 0) {
      // 用本地帧间隔推进，约 300ms 消化小幅偏差，限制减速和追赶幅度。
      const next = this.displayed + dt;
      // 只在预计下份快照到达后才消耗末段。稳定链路即使接近 150ms 也不应每 100ms 减速一次。
      const spare = Math.max(0, serverNow - next - this.nextAge);
      const reserve = Math.min(RESERVE_MS, spare);
      // 缓冲不足时慢慢收回余量。连续多份快照同帧到达时加快恢复，仍不能跳过整段路线。
      const error = Math.min(target - next, Math.max(spare * .08, spare - RESERVE_MS));
      const limit = Math.min(.35, .08 + Math.max(0, error - RESERVE_MS) / 400);
      const step = dt * (1 + Math.max(-.1, Math.min(limit, error / 300)));
      const left = latest - this.displayed;
      // 意外迟到时在最后一小段已知路线上减速。没有下一个位置时绝不向前猜测。
      const normal = Math.min(step, Math.max(0, left - reserve));
      this.displayed += normal;
      if (step > normal) {
        const tail = reserve ? (left - normal) * Math.exp(-(step - normal) / reserve) : 0;
        this.displayed = latest - (tail < .5 ? 0 : tail);
      }
    }
    return this.displayed;
  }
}

/** 怪物额外根据收包时间调整缓冲目标。 */
export class MonsterClock extends SnapshotClock {
  protected override targetDelay(previous: number, elapsed: number, age: number): number {
    // 留出下一个快照周期和少量抖动余量。延迟升高时立即记住，恢复后每秒收回 10ms。
    const needed = age + INTERVAL + RESERVE_MS;
    return Math.min(MAX_DELAY_MS, Math.max(INTERP_DELAY_MS, needed, previous - elapsed * .01));
  }
}

/**
 * 其他玩家和怪物的快照缓冲。
 *
 * 快照每秒只有 10 个，直接用会一顿一顿的。这里把收到的快照按服务器时间存起来，
 * 渲染时取“稍早一点”的时刻，在前后两个快照之间插值，换来平滑的移动。
 */
export class SnapshotBuffer {
  private readonly snaps: Snap[] = [];

  constructor(private readonly kind: CharacterKind = 'player') {}

  push(time: number, x: number, z: number, moving: boolean): void {
    const last: Snap | undefined = this.snaps[this.snaps.length - 1];
    if (last && time <= last.time) {
      // 时间没有前进（比如对时还不准）：用新状态覆盖最后一个，保持时间有序。
      last.x = x;
      last.z = z;
      last.moving = moving;
      return;
    }
    // 静止的角色可能几秒没有增量，刚起步的这段位移只发生在最后一个同步周期。
    if (last && !last.moving && (last.x !== x || last.z !== z) && time - last.time > 2 * INTERVAL) {
      this.snaps.push({ ...last, time: time - INTERVAL });
    }
    // 坐标精度为 2 厘米。仅对连续匀速的怪物减小取整引起的步长和朝向波动。
    // 只在收到新点时修正它，已经播放的路段以及追击用的原坐标都保持不变。
    if (this.kind === 'monster' && moving && last?.moving && Math.abs(time - last.time - INTERVAL) < 1) {
      const before = this.snaps[this.snaps.length - 2];
      if (before?.moving && Math.abs(last.time - before.time - INTERVAL) < 1) {
        const stepX = x - last.x, stepZ = z - last.z;
        const dx = (last.x - before.x) - stepX;
        const dz = (last.z - before.z) - stepZ;
        // 小步挤动、转弯和变速保留原点。其余取前一步的 1/3 权重，最多修正 2cm。
        if (dx * dx + dz * dz <= STEP_TOLERANCE ** 2 && stepX * stepX + stepZ * stepZ > STEP_TOLERANCE ** 2) {
          x += dx / 3;
          z += dz / 3;
        }
      }
    }
    this.snaps.push({ time, x, z, moving });
    if (this.snaps.length > MAX_SNAPS) this.snaps.splice(0, this.snaps.length - MAX_SNAPS);
  }

  /** 取 renderTime 时刻的状态写入 out。缓冲为空时返回 false。 */
  sample(renderTime: number, out: Sample): boolean {
    const snaps = this.snaps;
    if (snaps.length === 0) return false;

    let i = snaps.length - 1;
    while (i > 0 && snaps[i].time > renderTime) i--;
    const a = snaps[i];
    const b: Snap | undefined = snaps[i + 1];

    if (!b || renderTime <= a.time) {
      // 比最早的快照还早，或者已经超过最新的快照：停在已知的位置，不做外推。
      out.x = a.x;
      out.z = a.z;
      out.moving = a.moving;
      return true;
    }

    const t = (renderTime - a.time) / (b.time - a.time);
    out.x = a.x + (b.x - a.x) * t;
    out.z = a.z + (b.z - a.z) * t;
    out.moving = a.moving || a.x !== b.x || a.z !== b.z;
    return true;
  }
}
