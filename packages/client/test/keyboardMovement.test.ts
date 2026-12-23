import { describe, expect, it } from 'vitest';
import { emptyMap, Pathfinder } from '@mmo/shared';
import { directionalMovePlan, isMoveKey, KeyboardMovement, shouldRefreshKeyboardGoal, straightMoveGoal } from '../src/keyboardMovement';

describe('屏幕方向键盘移动', () => {
  it('镜头旋转后四向仍对应屏幕，斜向速度不叠加', () => {
    const movement = new KeyboardMovement();
    movement.press('KeyW');
    expect(movement.direction(0)?.x).toBeCloseTo(0);
    expect(movement.direction(0)?.z).toBe(-1);
    expect(movement.direction(90)?.x).toBeCloseTo(-1);
    expect(movement.direction(90)?.z).toBeCloseTo(0);
    movement.press('KeyD');
    expect(Math.hypot(...Object.values(movement.direction(0)!))).toBeCloseTo(1);
    expect(movement.direction(0)?.x).toBeCloseTo(Math.SQRT1_2);
    movement.release('KeyW');
    expect(movement.direction(0)?.x).toBe(1);
    expect(movement.direction(0)?.z).toBeCloseTo(0);
    movement.press('KeyA');
    expect(movement.direction(0)).toBeNull();
  });

  it('Q/E 与 W+A/W+D 同向同速，旋转镜头后仍按屏幕方向跑', () => {
    for (const [key, side] of [['KeyQ', 'KeyA'], ['KeyE', 'KeyD']] as const) {
      expect(isMoveKey(key)).toBe(true);
      const shortcut = new KeyboardMovement(), combined = new KeyboardMovement();
      shortcut.press(key);
      combined.press('KeyW'); combined.press(side);
      for (const yaw of [0, 45, 90, 225]) {
        expect(shortcut.direction(yaw)).toEqual(combined.direction(yaw));
        const direction = shortcut.direction(yaw)!;
        expect(Math.hypot(direction.x, direction.z)).toBeCloseTo(1);
      }
      shortcut.press('KeyW'); shortcut.press(side);
      expect(shortcut.direction(0)).toEqual(combined.direction(0));
      shortcut.release('KeyW'); shortcut.release(side);
      expect(shortcut.direction(0)).toEqual(combined.direction(0));
      shortcut.release(key);
      expect(shortcut.active).toBe(false);
      expect(shortcut.direction(0)).toBeNull();
    }
    expect(isMoveKey('KeyR')).toBe(false);
  });

  it('Q/E 同时按下向正前方跑，松开其中一个立即恢复另一侧斜跑', () => {
    const movement = new KeyboardMovement();
    movement.press('KeyQ'); movement.press('KeyE');
    expect(movement.direction(0)).toEqual({ x: 0, z: -1 });
    movement.release('KeyQ');
    expect(movement.direction(0)?.x).toBeCloseTo(Math.SQRT1_2);
    movement.release('KeyE');
    expect(movement.direction(0)).toBeNull();
  });

  it('点击接管后按键不会抢回控制，松完再按才恢复', () => {
    const movement = new KeyboardMovement();
    expect(movement.press('KeyW')).toBe(true);
    expect(movement.press('KeyW')).toBe(false);
    expect(movement.yieldToPointer()).toBe(true);
    expect(movement.active).toBe(false);
    movement.press('KeyA');
    expect(movement.active).toBe(false);
    movement.release('KeyW');
    movement.release('KeyA');
    movement.press('KeyS');
    expect(movement.direction(0)).toEqual({ x: 0, z: 1 });
    expect(movement.clear()).toBe(true);
    expect(movement.active).toBe(false);
  });

  it('墙前的短目标不穿墙、不绕路，紧贴墙时停下', () => {
    const reach = (_ax: number, _az: number, bx: number) => bx <= 2;
    const goal = straightMoveGoal({ x: 0, z: 0 }, { x: 1, z: 0 }, reach);
    expect(goal?.x).toBeGreaterThan(1.8);
    expect(goal?.x).toBeLessThan(2);
    expect(straightMoveGoal({ x: 1.95, z: 0 }, { x: 1, z: 0 }, reach)).toBeNull();
  });

  it('持续方向输入遇到近处障碍时会规划短途绕行', () => {
    const map = emptyMap(16);
    map.blocked[1 * map.size + 3] = 1;
    const pathfinder = new Pathfinder(map);
    const from = { x: 1.5, z: 1.5 };
    const plan = directionalMovePlan(from, { x: 1, z: 0 },
      (x, z) => pathfinder.findPath(from.x, from.z, x, z),
      (ax, az, bx, bz) => pathfinder.lineOfSight(ax, az, bx, bz));
    expect(plan).not.toBeNull();
    expect(plan!.goal).toEqual({ x: 5.5, z: 1.5 });
    expect(plan!.fallback).toBe(false);
    expect(plan!.path.length).toBeGreaterThan(2);
    expect(plan!.path[plan!.path.length - 1]).toEqual(plan!.goal);
  });

  it('方向落点在障碍物里时会选择附近可走的位置', () => {
    const map = emptyMap(16);
    map.blocked[1 * map.size + 5] = 1;
    const pathfinder = new Pathfinder(map);
    const from = { x: 1.5, z: 1.5 };
    const plan = directionalMovePlan(from, { x: 1, z: 0 },
      (x, z) => pathfinder.findPath(from.x, from.z, x, z),
      (ax, az, bx, bz) => pathfinder.lineOfSight(ax, az, bx, bz));
    expect(plan).not.toBeNull();
    expect(plan!.goal).toEqual({ x: 5.5, z: 2.5 });
    expect(map.blocked[Math.floor(plan!.goal.z) * map.size + Math.floor(plan!.goal.x)]).toBe(0);
  });

  it('持续方向输入遇到长墙时不进行过远绕行', () => {
    const map = emptyMap(16);
    for (let z = 0; z < map.size; z++) map.blocked[z * map.size + 5] = 1;
    const pathfinder = new Pathfinder(map);
    const from = { x: 1.5, z: 7.5 };
    const plan = directionalMovePlan(from, { x: 1, z: 0 },
      (x, z) => pathfinder.findPath(from.x, from.z, x, z),
      (ax, az, bx, bz) => pathfinder.lineOfSight(ax, az, bx, bz));
    expect(plan).not.toBeNull();
    expect(plan!.goal.x).toBeLessThan(5);
    expect(plan!.fallback).toBe(true);
    expect(plan!.path).toHaveLength(2);
  });

  it.each([[7.088, 8.415], [7.038, 8.365]])('墙角 (%s, %s) 改向，允许从两侧绕行，所有落点都可直达且不折返', (x, z) => {
    const map = emptyMap(16);
    map.blocked[7 * map.size + 6] = 1;
    for (let z = 6; z <= 8; z++) map.blocked[z * map.size + 4] = 1;
    const finder = new Pathfinder(map), from = { x, z };
    const direction = { x: -Math.SQRT1_2, z: -Math.SQRT1_2 };
    const find = (x: number, z: number, start = from) => finder.findPath(start.x, start.z, x, z);
    const direct = finder.lineOfSight.bind(finder);
    const plan = directionalMovePlan(from, direction, find, direct)!;
    expect(plan.fallback).toBe(false);
    expect(plan.path[0]).toEqual(from);
    expect(plan.path.at(-1)).toEqual(plan.goal);
    expect(Math.hypot(plan.path[1].x - x, plan.path[1].z - z)).toBeCloseTo(.6);
    let length = 0;
    for (let i = 1; i < plan.path.length; i++) {
      const a = plan.path[i - 1], b = plan.path[i];
      expect(direct(a.x, a.z, b.x, b.z)).toBe(true);
      expect((b.x - a.x) * direction.x + (b.z - a.z) * direction.z).toBeGreaterThanOrEqual(-1e-6);
      length += Math.hypot(b.x - a.x, b.z - a.z);
    }
    expect(length).toBeLessThanOrEqual(8);
  });

  it('最后一段太贴墙时试用同格中心，仍然无法直达就换另一条路线', () => {
    const from = { x: 1.85, z: 1.25 }, bend = { x: 4.5, z: 1.5 };
    const find = (x: number, z: number) => [from, bend, { x, z }];
    const centered = directionalMovePlan(from, { x: 1, z: 0 }, find, (_x, _z, x) => x === bend.x || x === 5.5);
    expect(centered?.goal).toEqual({ x: 5.5, z: 1.5 });
    expect(centered?.path.at(-1)).toEqual(centered?.goal);
    const alternate = directionalMovePlan(from, { x: 1, z: 0 }, find, (_x, _z, x, z) => x === bend.x || z > 2);
    expect(alternate?.goal).toEqual({ x: 5.85, z: 2.25 });
  });

  it('房门和障碍旁不接受先后退或者中途折返的路线，允许纯侧移绕障', () => {
    const from = { x: 10, z: 10 };
    const plan = directionalMovePlan(from, { x: 1, z: 0 }, (x, z) => {
      if (z === 10) return [from, { x: 9.5, z: 10 }, { x, z }];
      if (z === 11) return [from, { x: 11, z: 10 }, { x: 10.5, z: 11 }, { x, z }];
      return [from, { x: 10, z }, { x, z }];
    }, () => true);
    expect(plan?.goal).toEqual({ x: 14, z: 9 });
  });

  it('直跑临近目标才续行，键盘改向立即响应，镜头和摇杆连续采样仍节流', () => {
    const goal = { x: 0, z: 4 }, forward = { x: 0, z: 1 };
    const turned = { x: Math.sin(.2), z: Math.cos(.2) };
    expect(shouldRefreshKeyboardGoal(goal, forward, 1000, { x: 0, z: 1 }, forward, 1100)).toBe(false);
    expect(shouldRefreshKeyboardGoal(goal, forward, 1000, { x: 0, z: 2.6 }, forward, 1149)).toBe(false);
    expect(shouldRefreshKeyboardGoal(goal, forward, 1000, { x: 0, z: 2.6 }, forward, 1150)).toBe(true);
    expect(shouldRefreshKeyboardGoal(goal, forward, 1000, { x: 0, z: 1 }, turned, 1100)).toBe(false);
    expect(shouldRefreshKeyboardGoal(goal, forward, 1000, { x: 0, z: 1 }, turned, 1100, true)).toBe(true);
    expect(shouldRefreshKeyboardGoal(goal, forward, 1000, { x: 0, z: 1 }, forward, 1100, true)).toBe(false);
    expect(shouldRefreshKeyboardGoal(null, forward, 1000, { x: 0, z: 1 }, { x: 0, z: -1 }, 1001, true)).toBe(true);
    expect(shouldRefreshKeyboardGoal(goal, forward, 1000, { x: 0, z: 1 }, turned, 1150, true)).toBe(true);
    expect(shouldRefreshKeyboardGoal(goal, forward, 1000, { x: 0, z: 1 }, { x: 0, z: .4 }, 1150)).toBe(false);
  });

  it.each([
    ['W', { x: 0, z: -1 }], ['A', { x: -1, z: 0 }],
    ['S', { x: 0, z: 1 }], ['D', { x: 1, z: 0 }],
    ['W+D', { x: Math.SQRT1_2, z: -Math.SQRT1_2 }],
  ])('跳跃越过 %s 方向的短目标后刷新续跑路线', (_keys, direction) => {
    const goal = { x: direction.x * 4, z: direction.z * 4 };
    const landed = { x: direction.x * 6, z: direction.z * 6 };
    expect(shouldRefreshKeyboardGoal(goal, direction, 0, landed, direction, 149)).toBe(false);
    expect(shouldRefreshKeyboardGoal(goal, direction, 0, landed, direction, 150)).toBe(true);
  });
});
