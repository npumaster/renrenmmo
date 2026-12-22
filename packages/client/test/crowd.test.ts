import { expect, it, vi } from 'vitest';
import { CrowdAnimation, foregroundPlayers, installPlayerModels } from '../src/crowd';
import { Game } from '../src/game';

it('选中、取消和攻击者变更立即刷新重点名单，同一攻击者连续命中不重复排序', () => {
  const game: Game = Object.create(Game.prototype);
  Object.assign(game, {
    selfId: 1, selectedId: 0, nextCrowdAt: Infinity, remotes: new Map([[2, { kind: 'player', view: {} }]]),
    duelSession: {}, hud: { showTarget: vi.fn(), hideTarget: vi.fn() }, portraits: { queue: { bind: vi.fn() } },
    targetHonor: vi.fn(), showTargetAttacker: vi.fn(), resetThreat: vi.fn(), releaseHeldAttack: vi.fn(),
    targeting: { clear: vi.fn() }, ring: { hide: vi.fn() }, autoAttack: { finish: vi.fn() }, viewOf: () => undefined,
  });
  game['showSelectedTarget'](2, game['remotes'].get(2)!);
  expect(game['nextCrowdAt']).toBe(0);
  game['nextCrowdAt'] = Infinity;
  game['clearTarget'](false);
  expect(game['nextCrowdAt']).toBe(0);
  game['nextCrowdAt'] = Infinity;
  game['onHit'](2, 1, 5);
  expect(game['nextCrowdAt']).toBe(0);
  game['nextCrowdAt'] = Infinity;
  game['onHit'](2, 1, 5);
  expect(game['nextCrowdAt']).toBe(Infinity);
  game['attackerUntil'] = 0;
  game['onHit'](2, 1, 5);
  expect(game['nextCrowdAt']).toBe(0);
});

it.each([[60, 5], [30, 3], [15, 2], [10, 1]])('%i 帧时同批入场的动画分散采样，累计时间不漂移', (fps, period) => {
  const clocks = Array.from({ length: 96 }, (_, id) => new CrowdAnimation(id + 1));
  const times = new Float64Array(clocks.length);
  for (let i = 0; i < fps; i++) {
    let sampled = 0;
    clocks.forEach((clock, index) => {
      const step = clock.step(1 / fps, false);
      if (step !== undefined) { sampled++; times[index] += step; }
    });
    expect(Math.abs(sampled - clocks.length / period)).toBeLessThan(3);
  }
  clocks.forEach((clock, index) => {
    const pending = clock.step(0, true)!;
    expect(pending).toBeLessThanOrEqual((period - 1) / fps + 1e-9);
    expect(times[index] + pending).toBeCloseTo(1);
  });
});

it('变为重点玩家或拉弓时立即结清剩余时间，更换模型不会补播旧动作', () => {
  const clock = new CrowdAnimation(2);
  expect(clock.step(.01, false)).toBeUndefined();
  expect(clock.step(.02, true)).toBeCloseTo(.03);
  expect(clock.step(.01, true)).toBe(.01);
  expect(clock.step(.01, false)).toBeUndefined();
  clock.reset();
  expect(clock.step(.01, true)).toBe(.01);
});

it('拥挤时优先为选中者和攻击者逐帧播放动作，低画质与超清档有独立名额', () => {
  const people = Array.from({ length: 96 }, (_, id) => ({ id, distance2: id * id, pinned: id >= 94, foreground: id === 23 }));
  for (const low of [true, false]) {
    const ids = foregroundPlayers(people, low);
    expect(ids.size).toBe(low ? 12 : 24);
    expect([...ids]).toEqual(expect.arrayContaining([0, 94, 95]));
    expect(ids.has(50)).toBe(false);
  }
  const ultra = foregroundPlayers(people, false, true);
  expect(ultra.size).toBe(32);
  expect([...ultra]).toEqual(expect.arrayContaining([0, 94, 95]));
});

it('头顶信息与逐帧动画按角色间距和当前画质分配', () => {
  const people = [24, 30, 36, 40].map(id => ({ id, distance2: id ** 2, pinned: false, foreground: false }));
  expect([...foregroundPlayers(people, false)]).toEqual([24, 30, 36]);
  expect([...foregroundPlayers(people, true)]).toEqual([24]);
});

it.each([[false, 4], [true, 2]] as const)('96 人等到同一服装包时，高低画质分别限制每帧绑定件数（低画质 %s）', (low, limit) => {
  const bodies = new Set<number>(), slots = new Map<number, number>();
  let clothesReady = false;
  const remotes = new Map(Array.from({ length: 96 }, (_, id) => [id, {
    kind: 'player' as const,
    view: {
      installPendingOutfit() {
        if (bodies.has(id)) return false;
        bodies.add(id); return true;
      },
      installPendingEquipment(budget: number) {
        if (!clothesReady || !bodies.has(id)) return 0;
        const before = slots.get(id) ?? 0, count = Math.min(5 - before, budget);
        if (count) slots.set(id, before + count);
        return count;
      },
    },
  }] as const));
  const foreground = new Set([95, 94]);
  for (let i = 1; i <= 48; i++) {
    installPlayerModels(remotes, foreground, low);
    expect(bodies.size).toBe(i * 2);
  }
  expect([...bodies].slice(0, 2)).toEqual([95, 94]);
  clothesReady = true;
  for (let total = limit; total <= 480; total += limit) {
    installPlayerModels(remotes, foreground, low);
    expect([...slots.values()].reduce((a, b) => a + b, 0)).toBe(total);
  }
  expect([...slots.keys()].slice(0, 2)).toEqual([95, 94]);
  expect(slots.size).toBe(96);
});
