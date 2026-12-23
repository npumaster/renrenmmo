import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  CLIENT_INTERACTION_RANGE, CLIENT_MOVE_DISTANCE, emptyMap, INTERACTION_RANGE, isWalkable,
  MOVE_SPEED, MOVE_STOP_TIMEOUT_MS, Pathfinder, TICK_MS,
} from '@mmo/shared';
import { LocalPlayer } from '../src/localPlayer';

const FRAME = 1 / 60;

/** 推进若干帧，返回结束时的时间（毫秒）。 */
function runFrames(player: LocalPlayer, frames: number, startMs = 0): number {
  let now = startMs;
  for (let i = 0; i < frames; i++) {
    now += FRAME * 1000;
    player.update(FRAME, now);
  }
  return now;
}

describe('键盘停步确认', () => {
  afterEach(() => vi.restoreAllMocks());

  function tap(duration = 84) {
    const time = vi.spyOn(performance, 'now').mockReturnValue(duration);
    const local = new LocalPlayer(emptyMap());
    local.place(80, 80);
    local.followMovePath([{ x: 80, z: 80 }, { x: 84, z: 80 }], false, 0);
    local.stopMovement(duration, 2);
    return { local, time };
  }

  it('本帧走完短路段并续行时保持跑步，不把上段的多余时间补到新路段', () => {
    const local = new LocalPlayer(emptyMap());
    local.place(80, 80);
    const bend = { x: 80.15, z: 80 };
    local.followMovePath([{ x: 80, z: 80 }, bend], false, 0);
    local.advanceKeyboard(15);
    expect(local.moving).toBe(true);
    local.advanceKeyboard(40);
    expect(local.moving).toBe(false);
    local.followMovePath([bend, { x: bend.x, z: 81 }], false, 40);
    local.update(FRAME, 40);
    expect(local).toMatchObject({ ...bend, moving: true });
    local.update(FRAME, 50);
    expect(local.z).toBeCloseTo(bend.z + .01 * MOVE_SPEED, 8);
    local.stopMovement(55, 1);
    expect(local.moving).toBe(false);
  });

  it.each(['未续行', '迟一帧续行', '先松键'])('到达拐点后%s，不误报跑动', action => {
    const local = new LocalPlayer(emptyMap());
    local.place(80, 80);
    const bend = { x: 80.15, z: 80 };
    local.followMovePath([{ x: 80, z: 80 }, bend], false, 0);
    local.advanceKeyboard(15);
    expect(local.moving).toBe(true);
    local.advanceKeyboard(40);
    if (action === '先松键') local.stopMovement(40, 1);
    const now = action === '迟一帧续行' ? 60 : 40;
    if (action !== '未续行') local.followMovePath([bend, { x: bend.x, z: 81 }], false, now);
    local.update(FRAME, now);
    expect(local).toMatchObject({ ...bend, moving: false });
  });

  it.each([35, 84, 120, 200])('渲染两帧间按下再松开 %i 毫秒，等待期间旧位置无效', ms => {
    const { local } = tap(ms);
    const end = 80 + ms * MOVE_SPEED / 1000;
    local.onServerState(80, 80, false, 220);
    local.update(.1, 230);
    expect(local.display.x).toBeCloseTo(end, 8);
    local.confirmStop(1, 500, 80, 80);
    local.confirmStop(2, 600, end - .01, 80);
    local.onServerState(77, 80, false, 250, 599);
    local.confirmStop(2, 610, 80, 80);
    local.update(FRAME, 260);
    expect(local.display.x).toBeCloseTo(end - .01, 8);
    expect(local.corrections).toBe(0);
    expect(local.moving).toBe(false);
  });

  it('停步回执、技能落地和重进场景都不能复用旧快照确认采集', () => {
    const { local } = tap();
    const at = { x: local.x, z: local.z };
    local.onServerState(at.x, at.z, false, 120, 250);
    expect(local.atWorkStance(at, 90)).toBe(false);
    local.confirmStop(2, 300, at.x, at.z);
    local.onServerState(at.x, at.z, false, 140, 300);
    expect(local.atWorkStance(at, 90)).toBe(false);
    local.onServerState(at.x, at.z, false, 150, 310);
    expect(local.atWorkStance(at, 90)).toBe(true);
    const to = { x: at.x + 1, z: at.z };
    local.setCombatMotion({ skill:'jump', start:160, until:960, from:at, to }, 160);
    local.update(FRAME, 980);
    expect(local.atWorkStance(to, 90)).toBe(false);
    local.onServerState(to.x, to.z, false, 950, 1110);
    expect(local.atWorkStance(to, 90)).toBe(false);
    local.onServerState(to.x, to.z, false, 1000, 1160);
    expect(local.atWorkStance(to, 90)).toBe(true);
    local.place(to.x, to.z);
    expect(local.atWorkStance(to, 90)).toBe(false);
  });

  it('普通交互区分客户端和服务器距离，也要等本次选择后的站定快照', () => {
    const local = new LocalPlayer(emptyMap());
    const at = { x: 80, z: 80 };
    local.place(at.x + CLIENT_INTERACTION_RANGE, at.z);
    local.onServerState(at.x + CLIENT_INTERACTION_RANGE, at.z, false, 90);
    expect(local.atInteractionStance(at, 100)).toBe(false);
    local.onServerState(at.x + INTERACTION_RANGE + .01, at.z, false, 110);
    expect(local.hasMovement).toBe(false);
    expect(local.atInteractionStance(at, 100)).toBe(false);
    local.onServerState(at.x + INTERACTION_RANGE, at.z, false, 120);
    expect(local.atInteractionStance(at, 100)).toBe(true);
    expect(local.atWorkStance(at, 100)).toBe(false);
    local.stopMovement(130, 1);
    expect(local.atInteractionStance(at, 100)).toBe(false);
    local.confirmStop(1, 140, local.x, local.z);
    expect(local.atInteractionStance(at, 100)).toBe(false);
    local.place(at.x + CLIENT_INTERACTION_RANGE + .01, at.z);
    local.onServerState(local.x, local.z, false, 150);
    expect(local.atInteractionStance(at, 100)).toBe(false);
  });

  it('一帧走完的短路径也要跨过服务器处理移动的节拍，起点的站定快照不能放行', () => {
    const start = 1000, at = { x: 80, z: 80 };
    vi.spyOn(performance, 'now').mockReturnValue(start);
    const local = new LocalPlayer(emptyMap());
    local.place(80.09, 80);
    expect(local.requestMove(at.x, at.z)).toBe(true);
    local.update(FRAME, start + FRAME * 1000);
    expect(local.hasMovement).toBe(false);
    local.onServerState(80.09, 80, false, start + TICK_MS - 1);
    expect(local.atInteractionStance(at, start)).toBe(false);
    expect(local.atWorkStance(at, start)).toBe(false);
    local.onServerState(at.x, at.z, false, start + TICK_MS);
    expect(local.atInteractionStance(at, start)).toBe(true);
    expect(local.atWorkStance(at, start)).toBe(true);
  });

  it('确认超时转回快照校正，超时回执不能中途覆盖终点', () => {
    const { local, time } = tap();
    const now = 84 + MOVE_STOP_TIMEOUT_MS;
    time.mockReturnValue(now);
    local.onServerState(80.3, 80, false, now - 50);
    local.confirmStop(2, now, 81, 80);
    local.update(FRAME, now);
    expect(local.x).toBeGreaterThan(80.3);
    expect(local.moving).toBe(false);
    runFrames(local, 20, now);
    expect(local.x).toBe(80.3);
  });

  it('确认早于第一帧时直接画出确认位置，不先画预测点再回拉', () => {
    const { local } = tap();
    local.confirmStop(2, 300, 80.35, 80);
    for (let i = 1; i <= 20; i++) {
      local.update(FRAME, 300 + i * FRAME * 1000);
      expect(local.moving).toBe(false);
      expect(local.display.x).toBe(80.35);
    }
    expect(local.x).toBe(80.35);
  });

  it.each([-.2, -.18, .18, .2])('已画出站姿后收到 %s 米确认误差，判定立即对齐，脚下等移动再补差', offset => {
    const { local } = tap();
    local.update(FRAME, 100);
    const shown = local.display.x, confirmed = shown + offset;
    local.confirmStop(2, 150, confirmed, 80);
    expect(local.x).toBe(confirmed);
    local.onServerState(Math.round(confirmed * 50) / 50, 80, false, 180);
    runFrames(local, 90, 180);
    expect(local.hasMovement).toBe(false);
    expect(local.display.x).toBe(shown);
    expect(local.x).toBe(confirmed);
    // 垂直于原来的走位起步。消除横向误差不能影响实际朝向、步频和寻路。
    expect(local.requestMove(confirmed, 83)).toBe(true);
    let before = shown;
    for (let i = 1; i <= 10; i++) {
      local.update(FRAME, 1700 + i * FRAME * 1000);
      expect(local.x).toBe(confirmed);
      expect(Math.abs(local.display.x - before)).toBeLessThanOrEqual(.025001);
      if (i === 1) {
        expect(local.display.travel?.x).toBeCloseTo(0, 8);
        expect(local.display.travel?.z).toBeCloseTo(.1, 8);
      }
      before = local.display.x;
    }
    expect(local.display.x).toBe(confirmed);
    expect(local.display.travel).toBeUndefined();
    expect(local.display.z).toBe(local.z);
  });

  it.each([true, false])('保留上次误差时反向轻点，确认早于下一帧 %s，不能反向跳动或重复补差', early => {
    const { local, time } = tap();
    local.update(FRAME, 100);
    const start = local.display.x;
    local.confirmStop(2, 150, start + .18, 80);
    local.update(FRAME, 180);
    local.followMovePath([{ x: local.x, z: 80 }, { x: local.x - 4, z: 80 }], false, 220);
    local.stopMovement(237, 3);
    const end = start + .18 - .017 * MOVE_SPEED;
    if (!early) local.update(FRAME, 240);
    time.mockReturnValue(260);
    local.confirmStop(3, 250, end, 80);
    expect(local.correcting).toBe(false);
    for (let i = 0; i < 10; i++) {
      local.update(FRAME, 270 + i * FRAME * 1000);
      expect(local.x).toBeCloseTo(end, 8);
      expect(local.display.x).toBeCloseTo(start - .017 * MOVE_SPEED * .75, 8);
    }
  });

  it('补差中再次轻点，未移动的帧保持原地，重新放置和技能位移清除误差', () => {
    for (const reset of ['place', 'jump']) {
      const { local, time } = tap();
      local.update(FRAME, 100);
      local.confirmStop(2, 150, local.x + .18, 80);
      local.followMovePath([{ x: local.x, z: 80 }, { x: local.x + 4, z: 80 }], false, 160);
      local.stopMovement(178, 3);
      local.update(FRAME, 180);
      const shown = local.display.x;
      time.mockReturnValue(240);
      local.confirmStop(3, 200, local.x - .02, 80);
      runFrames(local, 10, 240);
      expect(local.display.x).toBe(shown);
      if (reset === 'place') local.place(81, 80);
      else {
        local.setCombatMotion({ skill: 'jump', start: 500, until: 1300,
          from: { x: local.x, z: 80 }, to: { x: 81, z: 80 } }, 500);
        local.update(FRAME, 1300);
      }
      expect(local.requestMove(82, 80)).toBe(true);
      local.update(FRAME, 1320);
      expect(local.display.x).toBeCloseTo(81.1, 8);
    }
  });

  it('误差大于 20 厘米时照常沿可走路线校正，不能在画面上长期保留', () => {
    const { local } = tap();
    local.update(FRAME, 100);
    const confirmed = local.x + .51;
    local.confirmStop(2, 150, confirmed, 80);
    expect(local.correcting).toBe(true);
    for (let i = 1; i <= 30; i++) {
      const before = local.x;
      local.update(FRAME, 150 + i * FRAME * 1000);
      expect(local.moving).toBe(false);
      expect(local.x).toBeGreaterThanOrEqual(before);
      expect(local.x).toBeLessThanOrEqual(confirmed);
    }
    expect(local.display.x).toBe(confirmed);
    expect(local.hasMovement).toBe(false);
  });

  it('贴墙续行不把保留的横向偏差带进障碍物', () => {
    const map = emptyMap();
    map.blocked[80 * map.size + 81] = 1;
    const local = new LocalPlayer(map), finder = new Pathfinder(map);
    local.place(80.87, 79.85);
    local.stopMovement(100);
    local.onServerState(80.69, 79.85, false, 120);
    local.update(FRAME, 130);
    expect(local.x).toBeCloseTo(80.69);
    expect(local.display.x).toBeCloseTo(80.87);
    expect(local.requestMove(80.69, 81.5)).toBe(true);
    for (let i = 1; i <= 20; i++) {
      const { x, z } = local.display;
      local.update(FRAME, 130 + i * FRAME * 1000);
      expect(finder.lineOfSight(x, z, local.display.x, local.display.z)).toBe(true);
      expect(isWalkable(map, local.display.x, local.display.z)).toBe(true);
    }
    expect(local.display).toMatchObject({ x: local.x, z: local.z });
  });

  it('停步校正中，两个轴都取整的静止快照不会改写精确落点', () => {
    const { local } = tap();
    local.confirmStop(2, 300, 80.2455, 80.0055);
    local.update(FRAME, 320);
    expect(local.correcting).toBe(true);
    // 世界先保留两位小数，二进制快照再按 2 厘米取整。
    local.onServerState(80.26, 80.02, false, 350);
    runFrames(local, 30, 350);
    expect(local).toMatchObject({ x: 80.2455, z: 80.0055, moving: false, correcting: false });
  });

  it('换路线、重新放置与技能位移均撤销旧确认', () => {
    for (const action of ['move', 'place', 'jump']) {
      const { local } = tap();
      if (action === 'move') local.requestMove(83, 80);
      if (action === 'place') local.place(81, 80);
      if (action === 'jump') {
        local.setCombatMotion({ skill: 'jump', start: 90, until: 890,
          from: { x: local.x, z: 80 }, to: { x: 82, z: 80 } }, 90);
        local.update(.05, 900);
      }
      local.confirmStop(2, 120, 79, 80);
      runFrames(local, 60, 910);
      expect(local.x).toBe(action === 'move' ? 83 : action === 'place' ? 81 : 82);
    }
  });
});

describe('LocalPlayer', () => {
  it.each([FRAME, .15])('迟到的快照在墙另一侧时逐段对齐，显示位置不穿墙（帧间隔 %s）', dt => {
    const map = emptyMap();
    for (let z = 78; z <= 82; z++) map.blocked[z * map.size + 81] = 1;
    const local = new LocalPlayer(map), paths = new Pathfinder(map);
    local.place(80.5, 80.5);
    local.onServerState(82.5, 80.5, true);
    expect(local.correcting).toBe(true);
    for (let i = 1; i <= 150 && local.correcting; i++) {
      const { x, z } = local;
      local.onServerState(82.5, 80.5, false);
      local.update(dt, i * dt * 1000);
      expect(isWalkable(map, local.display.x, local.display.z)).toBe(true);
      expect(paths.lineOfSight(x, z, local.display.x, local.display.z)).toBe(true);
    }
    expect(local).toMatchObject({ x: 82.5, z: 80.5, corrections: 1, correcting: false, moving: false });
  });

  it('快照在格线被取整进墙时回到可走侧，新输入立即接管校正', () => {
    const map = emptyMap(), local = new LocalPlayer(map);
    map.blocked[80 * map.size + 81] = 1;
    local.place(78.5, 80.5);
    local.onServerState(81, 80.5, false);
    runFrames(local, 60);
    expect(local.x).toBeCloseTo(80.99);
    expect(isWalkable(map, local.x, local.z)).toBe(true);
    local.onServerState(77, 80.5, true);
    expect(local.correcting).toBe(true);
    expect(local.requestMove(80.99, 83.5)).toBe(true);
    runFrames(local, 60, 1000);
    expect(local).toMatchObject({ correcting: false, x: 80.99, z: 83.5 });
  });

  it('松键后的微小补差一次对齐，明显偏差短暂收敛且不再起跑', () => {
    for (const offset of [.002, -.019, -.25]) {
      const local = new LocalPlayer(emptyMap());
      local.place(80, 80);
      local.stopMovement();
      local.onServerState(80 + offset, 80, false);
      local.update(FRAME, 1);
      if (Math.abs(offset) <= .02) expect(local.x).toBe(80 + offset);
      else expect(local.x).toBeGreaterThan(80 + offset);
      expect(local.moving).toBe(false);
      runFrames(local, 10);
      expect(local.hasMovement).toBe(false);
      expect(local.x).toBe(80 + offset);
    }
  });
  it('刚点击但还没渲染下一帧，以及服务器纠正期间，都不能算站定', () => {
    const player = new LocalPlayer(emptyMap());
    player.place(80.5, 80.5);
    expect(player.hasMovement).toBe(false);
    player.requestMove(85.5, 80.5);
    expect(player.moving).toBe(false);
    expect(player.hasMovement).toBe(true);
    player.place(80.5, 80.5);
    player.onServerState(80.5, 86.5, false);
    expect(player.moving).toBe(false);
    expect(player.hasMovement).toBe(true);
    runFrames(player, 180);
    expect(player.hasMovement).toBe(false);
  });
  it('点击后立刻按速度朝目标移动，不等服务器', () => {
    const player = new LocalPlayer(emptyMap(256));
    player.place(100, 100);
    expect(player.requestMove(112, 100)).toBe(true);

    runFrames(player, 60);
    expect(player.moving).toBe(true);
    expect(player.x).toBeCloseTo(100 + MOVE_SPEED, 1);

    runFrames(player, 120, 1000);
    expect(player).toMatchObject({ x: 112, z: 100, moving: false });
  });

  it('目标太远、不可行走或走不到时不移动', () => {
    const map = emptyMap(256);
    map.blocked[100 * 256 + 110] = 1;
    const player = new LocalPlayer(map);
    player.place(100.5, 100.5);

    expect(player.requestMove(100.5 + CLIENT_MOVE_DISTANCE + 1, 100.5)).toBe(false);
    expect(player.requestMove(110.5, 100.5)).toBe(false);
    expect(player.requestMove(-3, 100.5)).toBe(false);
    runFrames(player, 30);
    expect(player).toMatchObject({ x: 100.5, z: 100.5, moving: false });
  });

  it('方向输入可限制短途寻路预算，普通点地仍可完整绕障', () => {
    const map = emptyMap(32);
    map.blocked[1 * map.size + 3] = 1;
    const player = new LocalPlayer(map);
    player.place(1.5, 1.5);
    expect(player.findMovePath(5.5, 1.5, undefined, 0)).toBeNull();
    expect(player.findMovePath(5.5, 1.5)).not.toBeNull();
  });

  it('服务端只是慢一点、还在同一条路上时，不纠正', () => {
    const player = new LocalPlayer(emptyMap(256));
    player.place(100, 100);
    player.requestMove(118, 100);

    // 服务端始终落后 200ms，也就是 1.2 个单位。
    let now = 0;
    for (let i = 0; i < 240; i++) {
      now += FRAME * 1000;
      player.update(FRAME, now);
      if (i % 6 === 0) {
        const serverX = Math.min(118, 100 + Math.max(0, now - 200) * 0.001 * MOVE_SPEED);
        player.onServerState(serverX, 100, serverX < 118);
      }
    }
    expect(player.corrections).toBe(0);
    expect(player).toMatchObject({ x: 118, z: 100, moving: false });
  });

  it.each([false, true])('取消续跑后只向静止快照平滑对齐，新的普通移动优先（改点 %s）', redirected => {
    const local = new LocalPlayer(emptyMap()), start = performance.now(), until = start + 800;
    local.place(100, 100);
    local.setCombatMotion({ skill: 'jump', from: { x: 100, z: 100 }, to: { x: 102, z: 100 }, start, until }, start);
    expect(local.cancelJumpRun()).toBe(true);
    local.update(FRAME, until);
    local.onServerState(102.6, 100, false, until - 50);
    local.onServerState(102.6, 100, true, until + 50);
    local.update(FRAME, until + 60);
    expect(local.x).toBe(102);
    expect(local.corrections).toBe(0);

    local.onServerState(102.6, 100, false, until + 100);
    local.update(FRAME, until + 110);
    expect(local.x).toBeGreaterThan(102);
    expect(local.x).toBeLessThan(102.15);
    expect(local.moving).toBe(false);
    if (redirected) {
      local.requestMove(99.5, 100);
      local.onServerState(102.6, 100, false, until + 150);
    }
    runFrames(local, 75, until + 150);
    expect(local.x).toBe(redirected ? 99.5 : 102.6);
    expect(local.hasMovement).toBe(false);
  });

  it('服务端位置偏离预测轨迹太远时，改为跟随服务端', () => {
    const player = new LocalPlayer(emptyMap(256));
    player.place(100, 100);
    player.requestMove(118, 100);
    let now = runFrames(player, 30);

    // 服务端说玩家其实在别的地方而且没在动（比如这次移动被拒绝了）。
    player.onServerState(100, 106, false);
    expect(player.corrections).toBe(1);

    now = runFrames(player, 90, now);
    expect(player.x).toBeCloseTo(100, 1);
    expect(player.z).toBeCloseTo(106, 1);
    expect(player.moving).toBe(false);

    // 追上之后可以重新开始预测。
    expect(player.requestMove(100, 112)).toBe(true);
    runFrames(player, 30, now);
    expect(player.moving).toBe(true);
    expect(player.z).toBeGreaterThan(108);
    expect(player.corrections).toBe(1);
  });

  it('到达后服务端迟迟没有跟上来，过一会儿以服务端为准', () => {
    const player = new LocalPlayer(emptyMap(256));
    player.place(100, 100);
    player.requestMove(106, 100);
    let now = runFrames(player, 90);
    expect(player.x).toBe(106);

    // 服务端停在半路。2 秒内仍在最近走过的轨迹上，不算偏离。
    player.onServerState(102, 100, false);
    expect(player.corrections).toBe(0);

    now = runFrames(player, 150, now);
    player.onServerState(102, 100, false);
    expect(player.corrections).toBe(1);
    runFrames(player, 90, now);
    expect(player.x).toBeCloseTo(102, 1);
  });
});
