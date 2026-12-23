import { afterEach, describe, expect, it, vi } from 'vitest';
import { Scene } from 'three';
import { emptyMap, mentorPosition, Pathfinder, patrolSites } from '@mmo/shared';
import type { Point, RelicStatus, VillageMessage } from '@mmo/shared';
import type { Hud } from '../src/hud';
import { LocalPlayer } from '../src/localPlayer';
import { RelicView } from '../src/relicView';

class ElementStub extends EventTarget {
  style = {};
  classList = { add() {} };
  ownerDocument = { defaultView: { Element: ElementStub } };
  parentNode = null;
  onclick?: () => void;
  append(): void {}
  setAttribute(): void {}
  click(): void { this.onclick?.(); }
}

const map = { ...emptyMap(256), bridges: [{ x: 176, z: 48, w: 10, d: 6 }] };
const site = patrolSites(map).northBridge;
const cargo = { id: '遗迹物资', x: 75, z: 60, expires: 100000 };
const status: RelicStatus = { stock: 2, guard: false, nextRefill: 300000, ground: [cargo] };
afterEach(() => vi.unstubAllGlobals());

function setup(at: Point) {
  const element = () => new ElementStub();
  vi.stubGlobal('document', { createElement: element, createElementNS: element, body: element() });
  const local = new LocalPlayer(map);
  local.place(at.x, at.z);
  const move = vi.fn((x: number, z: number) => local.requestMove(x, z));
  const stop = vi.fn(() => local.stopMovement()), send = vi.fn<(_: VillageMessage) => boolean>(() => true);
  const props = { notify: vi.fn(), relicProp: () => undefined };
  const view = new RelicView(map, new Scene(), {} as Hud, props, new Pathfinder(map), send, move, stop, () => {});
  view.faction = 'stonewatch'; view.level = 15;
  view.status(status);
  const update = (now: number) => view.update(local, local.hasMovement, false, now);
  update(0);
  return { local, move, stop, send, view, update };
}

describe('护送操作与人物移动', () => {
  it('物资状态未变时反复轮询不写日志，开始携带后仍更新按钮和剩余时间', () => {
    const { view, update } = setup(site);
    const writes = vi.fn();
    for (const [element, field] of [
      [view['summary'], 'textContent'], [view['take'], 'textContent'], [view['take'], 'hidden'],
      [view['pickup'], 'disabled'], [view['progress'], 'hidden'], [view['deliver'], 'hidden'],
    ] as const) {
      let value = Reflect.get(element, field);
      Object.defineProperty(element, field, { get: () => value, set: next => { writes(); value = next; } });
    }
    update(200); update(400);
    expect(writes).not.toHaveBeenCalled();
    view.carriedUntil = 10000;
    update(600);
    expect(view['take'].hidden).toBe(true);
    expect(view['deliver'].hidden).toBe(false);
    expect(view['description'].textContent).toContain('剩余 10 秒');
    update(1800);
    expect(view['description'].textContent).toContain('剩余 9 秒');
  });
  it('1 级可以前往导师领取军需和查看军装，但不能搬运物资', () => {
    const { view, send, move } = setup(mentorPosition(map.size, 'stonewatch'));
    view.level = 1;
    const open = vi.fn();
    view.onSupply = open;
    view.mentor('supply');
    view.mentor('armory');
    expect(open.mock.calls).toEqual([['supply'], ['armory']]);
    view.mentor('deliver');
    view.select(view.crates.get(cargo.id)!.id);
    view['take'].click();
    expect(send).not.toHaveBeenCalled();
    expect(move).not.toHaveBeenCalled();
  });

  it.each([true, false])('长途导航取消后不再续走，手动改点可接管路线（日志取消 %s）', cancel => {
    const { view, local, move, stop, send, update } = setup({ x: 60.5, z: site.z });
    view['take'].click();
    expect(move).toHaveBeenCalledOnce();
    local.update(.05, 50); update(50);
    const at = { x: local.x, z: local.z };
    if (cancel) view['cancel'].click();
    else {
      // 普通地面点击先下达新目的地，再通知护送放弃旧导航。
      local.requestMove(at.x, at.z + 5);
      view.interrupt();
    }
    for (let i = 1; i <= 200; i++) { local.update(.05, 50 + i * 50); update(50 + i * 50); }
    expect(local).toMatchObject({ x: at.x, z: at.z + (cancel ? 0 : 5) });
    expect(view.busy).toBe(false);
    expect(stop).toHaveBeenCalledTimes(cancel ? 1 : 0);
    expect(move).toHaveBeenCalledOnce();
    expect(send).not.toHaveBeenCalled();
  });

  it.each(['take', 'pickup', 'deliver'] as const)('跑到交互距离内点 %s，先停步再发出唯一的读条请求', action => {
    const at = action === 'take' ? site : action === 'pickup' ? cargo : mentorPosition(map.size, 'stonewatch');
    const { view, local, stop, send, update } = setup({ x: at.x - 1, z: at.z });
    if (action === 'deliver') view.carriedUntil = 100000;
    local.requestMove(at.x + 5, at.z); local.update(.05, 50); update(50);
    expect(local.moving).toBe(true);
    view[action].click();
    expect(stop).toHaveBeenCalledBefore(send);
    expect(local.hasMovement).toBe(false);
    update(100); update(150);
    expect(send.mock.calls).toEqual([[{ t: 'relic', action, ...(action === 'pickup' && { cargo: cargo.id }) }]]);
  });

  it('前往地面物资的途中被人先捡走，停在原地，再次落地时不自动重试', () => {
    const { view, local, stop, send, update } = setup({ x: 45, z: cargo.z });
    view.select(view.crates.get(cargo.id)!.id);
    local.update(.05, 50);
    const at = local.x;
    view.status({ ...status, ground: [] });
    view.status(status); local.update(1, 1050); update(1050);
    expect(stop).toHaveBeenCalledOnce();
    expect(local.x).toBe(at);
    expect(view.busy).toBe(false);
    expect(send).not.toHaveBeenCalled();
  });

  it('在读条确认抵达前也可取消，拒绝或连接已关闭时按钮恢复可用', () => {
    const { view, send, update } = setup(site);
    view['take'].click(); update(200);
    expect(view['cancel'].hidden).toBe(false);
    expect(view['take'].disabled).toBe(true);
    view['cancel'].click();
    expect(send.mock.calls.map(([m]) => m)).toEqual([{ t: 'relic', action: 'take' }, { t: 'relic', action: 'cancel' }]);
    view['take'].click();
    view.channelState({ t: 'relicChannel', action: null, until: 0 });
    update(400);
    expect(view.busy).toBe(false);
    expect(view['take'].disabled).toBe(false);
    send.mockReturnValueOnce(false); view['take'].click();
    expect(view.busy).toBe(false);
  });
});
