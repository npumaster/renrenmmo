import { describe, expect, it } from 'vitest';
import { MonsterClock, SnapshotBuffer, SnapshotClock } from '../src/interpolation';
import type { Sample } from '../src/interpolation';

function sampleAt(buffer: SnapshotBuffer, time: number): Sample | null {
  const out: Sample = { x: 0, z: 0, moving: false };
  return buffer.sample(time, out) ? out : null;
}

describe('SnapshotBuffer', () => {
  it('缓冲为空时没有结果', () => {
    expect(sampleAt(new SnapshotBuffer(), 100)).toBeNull();
  });

  it('在前后两个快照之间线性插值', () => {
    const buffer = new SnapshotBuffer();
    buffer.push(1000, 0, 0, true);
    buffer.push(1100, 6, 2, true);
    buffer.push(1200, 12, 4, true);
    expect(sampleAt(buffer, 1050)).toEqual({ x: 3, z: 1, moving: true });
    expect(sampleAt(buffer, 1175)).toEqual({ x: 10.5, z: 3.5, moving: true });
    expect(sampleAt(buffer, 1100)).toEqual({ x: 6, z: 2, moving: true });
  });

  it('比最早的快照还早或超过最新的快照时，停在已知位置', () => {
    const buffer = new SnapshotBuffer();
    buffer.push(1000, 1, 1, false);
    buffer.push(1100, 2, 2, false);
    expect(sampleAt(buffer, 900)).toEqual({ x: 1, z: 1, moving: false });
    expect(sampleAt(buffer, 5000)).toEqual({ x: 2, z: 2, moving: false });
  });

  it('刚起步和快停下的那一段也算在移动', () => {
    const buffer = new SnapshotBuffer();
    buffer.push(1000, 0, 0, false);
    buffer.push(1100, 0.6, 0, true);
    buffer.push(1200, 1, 0, false);
    expect(sampleAt(buffer, 1050)?.moving).toBe(true);
    expect(sampleAt(buffer, 1150)?.moving).toBe(true);
    expect(sampleAt(buffer, 1200)?.moving).toBe(false);
  });

  it('久站后的第一帧增量只在最后一个同步周期起步', () => {
    const buffer = new SnapshotBuffer();
    buffer.push(100, 0, 0, false);
    buffer.push(1600, 0.6, 0, true);
    expect(sampleAt(buffer, 1200)).toEqual({ x: 0, z: 0, moving: false });
    expect(sampleAt(buffer, 1550)).toEqual({ x: .3, z: 0, moving: true });
  });

  it('时间没有前进的快照覆盖最后一个，而不是乱序插入', () => {
    const buffer = new SnapshotBuffer();
    buffer.push(1000, 0, 0, false);
    buffer.push(1100, 5, 0, true);
    buffer.push(1050, 9, 9, false);
    expect(sampleAt(buffer, 1100)).toEqual({ x: 9, z: 9, moving: false });
    expect(sampleAt(buffer, 1050)).toEqual({ x: 4.5, z: 4.5, moving: true });
  });

  it('只保留最近的一段快照', () => {
    const buffer = new SnapshotBuffer();
    for (let i = 0; i < 100; i++) buffer.push(i * 100, i, 0, true);
    // 最早的已经被丢掉，取很早的时间会落在仍保留的第一个快照上。
    expect(sampleAt(buffer, 0)?.x).toBe(68);
    expect(sampleAt(buffer, 9850)?.x).toBe(98.5);
  });
});

describe('远端角色插值', () => {
  it.each([30, 60, 120])('%i FPS 下其他玩家在稳定链路保持 150ms 延迟，不能在两份快照间周期性减速', fps => {
    for (const age of [0, 33, 45, 50]) {
      const clock = new SnapshotClock();
      let next = 0;
      for (let frame = 0; frame < fps * 4; frame++) {
        const now = frame * 1000 / fps;
        while (next + age <= now) {
          clock.observe(next, next + age);
          next += 100;
        }
        expect(clock.sample(now, now)).toBeCloseTo(now - 150, 5);
      }
    }
  });

  it.each([
    ['玩家', 505, SnapshotClock], ['怪物', 505, MonsterClock],
    ['玩家', 699, SnapshotClock], ['怪物', 699, MonsterClock],
    ['玩家', 858, SnapshotClock], ['怪物', 858, MonsterClock],
  ] as const)('%s 断流 %i ms 后补发多份快照，不能回放、外推或同帧跳过整段位移', (_, gap, Clock) => {
    const clock = new Clock();
    let last = -Infinity, latest = 0, next = 0;
    for (let now = 30; now <= 6000; now += 10) {
      // 浏览器仍在正常绘制。按实测收包间隔模拟断流，在恢复后的首帧一次性投入积压的快照。
      while (next + 30 <= now && (next <= 1000 || now >= 1030 + gap)) {
        clock.observe(next, now);
        latest = next;
        next += 100;
      }
      const displayed = clock.sample(now, now);
      expect(displayed).toBeGreaterThanOrEqual(last);
      expect(displayed).toBeLessThanOrEqual(latest);
      if (now > 100) expect(displayed - last).toBeLessThanOrEqual(13.501);
      if (now === 1530) expect(displayed).toBe(1000);
      last = displayed;
    }
    expect(6000 - last).toBeLessThan(250);
  });
});

describe('怪物显示时钟', () => {
  it.each([30, 60, 120])('%i FPS 下持续行走遇到延迟、抖动和延迟恢复时不定格、不倒退、不突跳', fps => {
    const clock = new MonsterClock(), buffer = new SnapshotBuffer('monster');
    let next = 0, last = 0, worst = 0;
    const dt = 1000 / fps;
    // 10Hz 快照，起初单程 80ms，随后单程 30ms 且每五份中的一份额外迟到 50ms。
    const arrival = (t: number) => t + (t < 2000 || (t < 4000 && t % 500 === 300) ? 80 : t < 4000 ? 30 : 5);
    for (let frame = 0; frame < 14 * fps; frame++) {
      const now = frame * dt;
      while (arrival(next) <= now) {
        clock.observe(next, arrival(next));
        buffer.push(next, next * .002, 0, true);
        next += 100;
      }
      const time = clock.sample(now, now);
      if (now < 500) continue;
      const x = sampleAt(buffer, time)!.x;
      if (last) worst = Math.max(worst, Math.abs((x - last) / (.002 * dt) - 1));
      last = x;
      if (now === 1000) expect(now - time).toBeCloseTo(220);
      if (now === 13000) expect(now - time).toBeCloseTo(150, 0);
    }
    expect(worst).toBeLessThan(.11);
  });

  it('首次遇到迟包时逐步减速，恢复时不跳到最新位置，断流最终停在最后一个已知点', () => {
    const clock = new MonsterClock();
    clock.observe(1000, 1000);
    expect(clock.sample(1100, 1100)).toBe(950);
    const a = clock.sample(1150, 1150), b = clock.sample(1200, 1200);
    expect(a).toBeGreaterThan(950);
    expect(b).toBeGreaterThan(a);
    expect(b - a).toBeLessThan(a - 950);
    expect(b).toBeLessThan(1000);
    clock.observe(1100, 1201);
    const c = clock.sample(1216, 1216);
    expect(c - b).toBeGreaterThan(14);
    expect(c - b).toBeLessThan(18);
    expect(clock.sample(1600, 1600)).toBe(1100);
  });

  it('校时变化不回放，长时间断流或切回前台后重新对齐', () => {
    const clock = new MonsterClock();
    clock.observe(1000, 1000);
    expect(clock.sample(1000, 1000)).toBe(850);
    expect(clock.sample(1010, 930)).toBeGreaterThan(850);
    clock.observe(4000, 4000);
    expect(clock.sample(1020, 4010)).toBe(3860);
    clock.observe(4900, 4900);
    expect(clock.sample(2000, 5000)).toBe(4850);
  });
});

describe('怪物坐标取整', () => {
  it('直行时减小速度和朝向波动，其他玩家保留原始插值', () => {
    const wolf = new SnapshotBuffer('monster'), player = new SnapshotBuffer('player');
    const errors = [0, 0];
    let last = [0, 0];
    for (let i = 0; i < 30; i++) {
      const x = i * .22 + (i % 2 ? .02 : 0), z = i % 2 ? .02 : 0;
      for (const b of [wolf, player]) b.push(i * 100, x, z, true);
      const pos = sampleAt(wolf, i * 100)!;
      expect(sampleAt(player, i * 100)).toEqual({ x, z, moving: true });
      if (i > 2) {
        errors[0] = Math.max(errors[0], Math.abs(pos.x - last[0] - .22));
        errors[1] = Math.max(errors[1], Math.abs(pos.z - last[1]));
      }
      last = [pos.x, pos.z];
    }
    expect(Math.max(...errors)).toBeLessThan(.015);
  });

  it('保留转弯、急停、站立软分离、久站起步与快照缺口的原坐标', () => {
    const b = new SnapshotBuffer('monster');
    b.push(0, 0, 0, true);
    b.push(100, .22, 0, true);
    b.push(200, .46, 0, true);
    const shown = sampleAt(b, 175);
    b.push(300, .46, .22, true);
    expect(sampleAt(b, 175)).toEqual(shown);
    expect(sampleAt(b, 300)).toEqual({ x: .46, z: .22, moving: true });
    b.push(400, .46, .46, false);
    b.push(500, .46, .48, false);
    expect(sampleAt(b, 450)).toEqual({ x: .46, z: .47, moving: true });
    expect(sampleAt(b, 500)).toEqual({ x: .46, z: .48, moving: false });
    b.push(3000, .66, .48, true);
    expect(sampleAt(b, 2890)).toEqual({ x: .46, z: .48, moving: false });
    b.push(3100, .86, .48, true);
    b.push(3300, 1.08, .48, true);
    expect(sampleAt(b, 3300)).toEqual({ x: 1.08, z: .48, moving: true });
  });
});
