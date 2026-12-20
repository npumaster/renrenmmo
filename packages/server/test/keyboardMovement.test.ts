import { describe, expect, it } from 'vitest';
import { emptyMap, MAX_DIRECT_MOVES_PER_TICK, MOVE_SPEED, Pathfinder, TICK_MS } from '@mmo/shared';
import type { ServerMsg } from '@mmo/shared';
import { World } from '../src/world';

function setup(threaded = false, start = { x: 100, z: 100 }) {
  const messages: ServerMsg[] = [];
  const workers = { hasPaths: true, pathCapacity: 0, submit() { throw Error('不应提交后台任务'); } };
  const map = emptyMap(256);
  const world = new World(map, () => .5, undefined, threaded ? workers : undefined);
  const id = world.join('轻点', { send: m => messages.push(m) }, 0, start);
  const move = (at: number, x = 104, z = 100) => world.moveTo(id, x, z, at, true);
  const stop = (at: number, seq = 2) => world.setTarget(id, 0, seq, true, false, at);
  const acks = () => messages.filter(m => m.t === 'moveStopped');
  return { world, map, id, move, stop, acks, messages, player: () => world.getPlayer(id)! };
}

describe.each([false, true])('键盘起停的有效时间（后台寻路 %s）', threaded => {
  it('迟到改向不重复结算已走过的区间，延迟的两次轻点仍按收包时长移动', () => {
    const { world, move, stop, player, acks } = setup(threaded);
    move(0);
    world.tick(50); world.tick(100);
    move(70, 100.6, 104); stop(120);
    world.tick(150);
    expect(player().x).toBeCloseTo(100.6, 8);
    expect(player().z).toBeCloseTo(100.12, 8);
    world.tick(200);
    move(135, 100.6, 104); stop(145, 3);
    move(170, 100.6, 104); stop(185, 4);
    world.tick(250);
    expect(player().z).toBeCloseTo(100.27, 8);
    expect(acks().map(m => m.seq)).toEqual([2, 4]);
  });

  it('迟到松键不回滚，紧随的按下不能重用已经结算的时间', () => {
    const { world, move, stop, player, acks } = setup(threaded);
    move(0); world.tick(50); world.tick(100);
    stop(60); move(75); stop(110, 3);
    world.tick(150);
    expect(player().x).toBeCloseTo(100.66, 8);
    expect(acks().map(m => m.seq)).toEqual([3]);
  });

  it('跳步后才到达的操作也不能补跑跳过的时间', () => {
    const { world, move, stop, player } = setup(threaded);
    world.tick(50); world.tick(250);
    move(155); stop(210);
    world.tick(300); world.tick(350);
    expect(player().x).toBeCloseTo(100.06, 8);
  });

  it('跳跃落地后才收到的空中按键只结算落地后的部分', () => {
    const { world, id, move, stop, player, messages } = setup(threaded);
    expect(world.useSkill(id, 'jump', 25, { x: 1, z: 0 })).toBe(true);
    const { to, until } = messages.find(m => m.t === 'combatMotion')!.motion;
    for (let t = 50; t <= 850; t += 50) world.tick(t);
    move(810, to.x + 4, to.z); stop(845);
    world.tick(900);
    expect(player().x).toBeCloseTo(to.x + (845 - until) * MOVE_SPEED / 1000, 8);
  });

  it.each([35, 50, 84, 100, 200, 500])('按下 %i 毫秒，不足一个模拟步的时间也只计算一次', duration => {
    for (const start of [0, 9, 24, 49]) {
      const { world, move, stop, player, acks } = setup(threaded);
      expect(move(start)).toBe(true);
      const end = start + duration;
      let now = TICK_MS;
      for (; now < end; now += TICK_MS) {
        world.tick(now);
        expect(player().x).toBeCloseTo(100 + (now - start) * MOVE_SPEED / 1000, 8);
      }
      stop(end);
      world.tick(now);
      world.tick(now + TICK_MS);
      expect(player().x).toBeCloseTo(100 + duration * MOVE_SPEED / 1000, 8);
      expect(player().moving).toBe(false);
      expect(acks()).toHaveLength(1);
      expect(acks()[0]).toMatchObject({ seq: 2, z: 100 });
      expect(acks()[0].x).toBeCloseTo(player().x, 6);
      expect(acks()[0].time).toBeGreaterThanOrEqual(end);
    }
  });

  it('同一模拟步连续按两次不把中间的停顿算成移动，只确认最后一次松键', () => {
    const { move, stop, world, player, acks } = setup(threaded);
    move(2); stop(15);
    stop(22, 3); // 下一次按键先接管旧路线。
    move(22); stop(45, 4);
    world.tick(50);
    expect(player().x).toBeCloseTo(100 + .036 * MOVE_SPEED, 8);
    expect(acks().map(m => m.seq)).toEqual([4]);
    stop(55, 5);
    world.tick(100);
    expect(acks()).toHaveLength(1);
  });

  it('换向按各段有效时间推进，快速续报不会增加速度或寻路次数', () => {
    const { move, stop, world, player, acks } = setup(threaded);
    move(0); world.tick(50);
    move(70, 100.42, 104);
    world.tick(100);
    expect(player().x).toBeCloseTo(100.42, 8);
    expect(player().z).toBeCloseTo(100.18, 8);
    for (let at = 101; at < 150; at += 2) move(at, 100.42, 104);
    stop(150);
    world.tick(150);
    expect(player().z).toBeCloseTo(100.48, 8);
    expect(acks()).toHaveLength(1);
    expect(world.stats.pathfinds).toBe(2);
  });

  it('早到的键盘松开不能借未处理的隔墙或超距目标移动', () => {
    const { move, stop, map, world, player, acks } = setup(threaded);
    map.blocked[100 * map.size + 102] = 1;
    move(5); stop(43); world.tick(50);
    move(55, 100, 110); stop(93, 4); world.tick(100);
    expect(player()).toMatchObject({ x: 100, z: 100, moving: false });
    expect(acks().map(m => m.seq)).toEqual([2, 4]);
    expect(world.stats.pathfinds).toBe(0);
  });

  it('墙角从 D 切到 D+S，两段都可走时保留转折，即使起点不能直达终点', () => {
    const start = { x: 99.69, z: 99.85 };
    const { move, stop, map, world, player, acks } = setup(threaded, start);
    map.blocked[100 * map.size + 100] = 1;
    const finder = new Pathfinder(map);
    const first = { x: start.x + 4 * Math.SQRT1_2, z: start.z - 4 * Math.SQRT1_2 };
    const d = .022 * MOVE_SPEED * Math.SQRT1_2;
    const bend = { x: start.x + d, z: start.z - d };
    const dx = 100.5 - bend.x, dz = 99.5 - bend.z;
    const fraction = .023 * MOVE_SPEED / Math.hypot(dx, dz);
    const end = { x: bend.x + dx * fraction, z: bend.z + dz * fraction };
    expect(finder.lineOfSight(start.x, start.z, first.x, first.z)).toBe(true);
    expect(finder.lineOfSight(bend.x, bend.z, 100.5, 99.5)).toBe(true);
    expect(finder.lineOfSight(start.x, start.z, end.x, end.z)).toBe(false);

    move(1, first.x, first.z);
    move(23, 100.5, 99.5);
    stop(46);
    world.tick(50);
    expect(player().x).toBeCloseTo(end.x, 8);
    expect(player().z).toBeCloseTo(end.z, 8);
    expect(acks()).toEqual([{ t: 'moveStopped', seq: 2, time: 50, x: player().x, z: player().z }]);
    expect(world.stats.pathfinds).toBe(0);
  });

  it('换向后遇到隔墙目标，只走已通过检查的路段', () => {
    const { move, stop, map, world, player } = setup(threaded);
    map.blocked[100 * map.size + 102] = 1;
    move(5, 100, 104);
    move(25, 104, 100.12);
    stop(45);
    world.tick(50);
    expect(player().x).toBe(100);
    expect(player().z).toBeCloseTo(100.12, 8);
  });

  it('主循环追赶时，晚于当前模拟时刻的松键留到下一步结算', () => {
    const { move, stop, world, player, acks } = setup(threaded);
    move(40); stop(75);
    world.tick(50);
    expect(player().x).toBeCloseTo(100.06, 8);
    expect(acks()).toHaveLength(0);
    world.tick(100);
    expect(player().x).toBeCloseTo(100.21, 8);
    expect(acks()).toHaveLength(1);
  });

  it('服务器跳过模拟步时不把跳过的时长留到松键后补跑', () => {
    const { move, stop, world, player, acks } = setup(threaded);
    move(0);
    world.tick(50);
    world.tick(250);
    stop(260);
    world.tick(300);
    expect(player().x).toBeCloseTo(100 + .11 * MOVE_SPEED, 8);
    expect(acks()).toHaveLength(1);
  });

  it.each([790, 835])('落地在两个模拟步之间，%i 毫秒按下只结算落地后的按键时间', start => {
    const { world, id, move, stop, player, acks, messages } = setup(threaded);
    expect(world.useSkill(id, 'jump', 25, { x: 1, z: 0 })).toBe(true);
    const { to, until } = messages.find(m => m.t === 'combatMotion')!.motion;
    for (let now = TICK_MS; now <= 750; now += TICK_MS) world.tick(now);
    move(start, to.x + 4, to.z);
    stop(845);
    world.tick(800);
    expect(acks()).toHaveLength(0);
    world.tick(850);
    expect(player().x).toBeCloseTo(to.x + (845 - Math.max(start, until)) * MOVE_SPEED / 1000, 8);
    expect(player().moving).toBe(false);
    expect(acks()).toHaveLength(1);
  });
});

describe('键盘移动的直线检查额度', () => {
  function crowd(count = MAX_DIRECT_MOVES_PER_TICK + 1) {
    const world = new World(emptyMap(1024), () => .5);
    const acks: Extract<ServerMsg, { t: 'moveStopped' }>[] = [];
    const ids = Array.from({ length: count }, (_, i) => {
      const start = { x: 20 + i % 24 * 40, z: 20 + Math.floor(i / 24) * 40 };
      const id = world.join(String(i), { send(m) { if (m.t === 'moveStopped') acks.push(m); } }, 0, start);
      world.moveTo(id, start.x + 4, start.z, 5, true);
      world.setTarget(id, 0, i + 1, true, false, 40);
      return id;
    });
    const id = ids.at(-1)!;
    const { x, z } = world.getVitals(id)!;
    return { world, id, ids, x, z, acks };
  }

  it('同一步 513 人轻点，最后一人下一步按原时长移动，完成后才确认一次', () => {
    const { world, id, x, z, acks } = crowd();
    world.tick(50);
    expect(acks).toHaveLength(MAX_DIRECT_MOVES_PER_TICK);
    expect(world.getVitals(id)!.x).toBe(x);
    world.tick(100);
    world.tick(150);
    expect(acks).toHaveLength(MAX_DIRECT_MOVES_PER_TICK + 1);
    expect(acks.at(-1)).toEqual({ t: 'moveStopped', seq: acks.length, time: 100, x: x + .21, z });
    expect(world.getVitals(id)!.x).toBeCloseTo(x + .21, 8);
  });

  it('延期时按新方向，先结算旧段，两段共用 50 毫秒，松键只确认最新位置', () => {
    const { world, id, x, z, acks } = crowd();
    world.tick(50);
    world.moveTo(id, x + .21, z + 4, 55, true);
    world.tick(100);
    expect(world.getVitals(id)!.x).toBeCloseTo(x + .21, 8);
    expect(world.getVitals(id)!.z).toBeCloseTo(z + .09, 8);
    world.setTarget(id, 0, 999, true, false, 110);
    world.tick(150);
    expect(acks).toHaveLength(MAX_DIRECT_MOVES_PER_TICK + 1);
    expect(acks.at(-1)).toMatchObject({ seq: 999, time: 150 });
    expect(world.getVitals(id)!.z).toBeCloseTo(z + .33, 8);
  });

  it('在转折点用完额度，下一步只走剩余路段', () => {
    const { world, id, x, z, acks } = crowd(MAX_DIRECT_MOVES_PER_TICK);
    world.moveTo(id, x + .21, z + 4, 42, true);
    world.setTarget(id, 0, 999, true, false, 48);
    world.tick(50);
    expect(acks).toHaveLength(MAX_DIRECT_MOVES_PER_TICK - 1);
    expect(world.getVitals(id)).toMatchObject({ x: x + .21, z });
    world.tick(100);
    expect(acks.at(-1)).toMatchObject({ seq: 999, time: 100 });
    expect(world.getVitals(id)!.x).toBeCloseTo(x + .21, 8);
    expect(world.getVitals(id)!.z).toBeCloseTo(z + .036, 8);
  });

  it('延期期间改为点地、断线重连或开始技能位移，撤销旧路段与停步确认', () => {
    const { world, ids, acks } = crowd(MAX_DIRECT_MOVES_PER_TICK + 3);
    const [mouse, offline, jump] = ids.slice(-3);
    const a = world.getVitals(mouse)!, b = world.getVitals(offline)!, c = world.getVitals(jump)!;
    world.tick(50);
    world.moveTo(mouse, a.x, a.z + 2, 60);
    world.disconnect(offline);
    world.reconnect(offline, { send(m) { if (m.t === 'moveStopped') acks.push(m); } }, 65);
    expect(world.useSkill(jump, 'jump', 70, { x: 0, z: 1 })).toBe(true);
    for (let now = 100; now <= 950; now += TICK_MS) world.tick(now);
    expect(acks).toHaveLength(MAX_DIRECT_MOVES_PER_TICK);
    expect(world.getVitals(mouse)).toMatchObject({ x: a.x, z: a.z + 2 });
    expect(world.getVitals(offline)).toMatchObject({ x: b.x, z: b.z });
    expect(world.getVitals(jump)!.x).toBe(c.x);
  });
});
