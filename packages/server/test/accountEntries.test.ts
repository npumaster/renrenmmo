import { describe, expect, it, vi } from 'vitest';
import { AccountEntries, canReplaceConnection, EntryGate } from '../src/accountEntries';

it('手动可以顶号，自动重连不能抢回其他页面或旧客户端的连接', () => {
  const old = { entryId: 'a'.repeat(32) }, newer = { entryId: 'b'.repeat(32) };
  const retry = { ...old, reconnect: true as const };
  expect(canReplaceConnection(newer, old)).toBe(true);
  expect(canReplaceConnection({}, newer)).toBe(true);
  expect(canReplaceConnection(retry, old)).toBe(true);
  expect(canReplaceConnection(retry, newer)).toBe(false);
  expect(canReplaceConnection(retry, {})).toBe(false);
  expect(canReplaceConnection({ reconnect: true }, {})).toBe(false);
});

function pause() {
  let release!: () => void;
  const wait = new Promise<void>(resolve => { release = resolve; });
  return { wait, release };
}

describe('集中入场', () => {
  it('限制同时查询数，队满不发起读档，异常也把名额按序交给队首', async () => {
    const gate = new EntryGate(2, 2);
    const first = pause(), second = pause(), order: number[] = [];
    const a = gate.run(async () => { order.push(1); await first.wait; throw Error('读档失败'); });
    const b = gate.run(async () => { order.push(2); await second.wait; });
    const c = gate.run(async () => { order.push(3); });
    const d = gate.run(async () => { order.push(4); });
    expect(await gate.run(async () => { order.push(5); })).toBe(false);
    expect(gate.queued).toBe(2);
    expect(order).toEqual([1, 2]);
    first.release();
    await expect(a).rejects.toThrow('读档失败');
    expect(await Promise.all([c, d])).toEqual([true, true]);
    expect(order).toEqual([1, 2, 3, 4]);
    expect(gate.queued).toBe(0);
    second.release();
    expect(await b).toBe(true);
  });
});

describe('同一账号进场', () => {
  it('升级钢镐后重连使用在线实体，不在异步查询矿脉期间缓存旧背包', async () => {
    const player = { pickaxe: 'steel', ingots: 0 };
    const online = new Map([[7, player]]);
    const entries = new AccountEntries(online);
    const readOldSave = vi.fn(async () => { online.set(7, { pickaxe: 'bronze', ingots: 6 }); });
    const resume = vi.fn();
    await entries.run(7, resume, readOldSave);
    expect(resume).toHaveBeenCalledWith(player);
    expect(online.get(7)).toBe(player);
    expect(readOldSave).not.toHaveBeenCalled();
  });

  it('同账号建角、读矿脉和补领完成前不重复读档，不同账号可独立入场', async () => {
    const online = new Map<number, string>();
    const entries = new AccountEntries(online);
    const mines = pause(), resume = vi.fn(), readAgain = vi.fn(async () => {});
    const first = entries.run(1, resume, async () => {
      await mines.wait;
      online.set(1, '已补领');
    });
    const second = entries.run(1, resume, readAgain);
    await entries.run(2, resume, async () => { online.set(2, '已登录'); });
    expect(online.get(2)).toBe('已登录');
    expect(resume).not.toHaveBeenCalled();
    expect(readAgain).not.toHaveBeenCalled();
    mines.release();
    await Promise.all([first, second]);
    expect(resume).toHaveBeenCalledExactlyOnceWith('已补领');
    expect(readAgain).not.toHaveBeenCalled();
  });

  it('离线或前一个请求失败时，后续请求重新读取当前存档', async () => {
    const online = new Map<number, string>();
    const entries = new AccountEntries(online);
    const resume = vi.fn(), log: string[] = [];
    const first = entries.run(3, resume, async () => { throw Error('查询失败'); });
    const second = entries.run(3, resume, async () => { log.push('重读'); });
    const third = entries.run(3, resume, async () => { log.push('再次读档'); });
    await expect(first).rejects.toThrow('查询失败');
    await Promise.all([second, third]);
    expect(log).toEqual(['重读', '再次读档']);
    expect(resume).not.toHaveBeenCalled();
    expect(entries['pending'].size).toBe(0);
  });
});
