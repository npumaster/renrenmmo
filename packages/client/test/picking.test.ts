import { describe, expect, it, vi } from 'vitest';
import { OrthographicCamera, Vector3, WebGPUCoordinateSystem } from 'three';
import { Game } from '../src/game';
import { pickDropLabel, pickEntity, screenPickCandidate } from '../src/picking';

describe('掉落名称点选', () => {
  function label(zIndex: number, left = 90) {
    const labelElement = {
      isConnected: true, style: { zIndex: String(zIndex), display: '' },
      getBoundingClientRect: () => ({ left, right: left + 60, top: 130, bottom: 150, width: 60, height: 20 }),
    } as HTMLElement;
    return { labelElement };
  }

  it('点在名称边缘仍可选中，重叠按显示层级选择，隐藏或已移除的标签不参与', () => {
    const drops = new Map([[1, label(1)], [2, label(3)], [3, label(2, 100)]]);
    expect(pickDropLabel(drops, 150, 150, 4)).toEqual({ id: 2, direct: true });
    drops.get(2)!.labelElement.style.display = 'none';
    expect(pickDropLabel(drops, 120, 140, 4)?.id).toBe(3);
    drops.delete(3);
    Object.assign(drops.get(1)!.labelElement, { isConnected: false });
    expect(pickDropLabel(drops, 120, 140, 4)).toBeNull();
  });

  it('悬浮、普攻键和触摸共用实际标签范围，标签外的触摸容错不抢旁边的怪物', () => {
    const game: Game = Object.create(Game.prototype);
    const camera = new OrthographicCamera(-10, 10, 10, -10, .1, 100);
    camera.position.z = 10;
    const move = vi.fn(), tooltip = vi.fn();
    const info = { id:7, kind:'drop', item:'blade_1', count:1, gem:'gem_red_1', enhance:2 };
    const remotes = new Map([[1, { view: { root: { position: new Vector3() }, height: 1 } }]]);
    Object.assign(game, {
      selfView: {}, selfDead: false, onMoveInput: move, hud: { showDropTooltip: tooltip }, remotes,
      renderer: { domElement: { clientWidth: 200, clientHeight: 200, getBoundingClientRect: () => ({ left: 20, top: 40 }) } },
      rig: { camera }, projected: new Vector3(), merchants: [], warehouses: [],
      relics: { crates: new Map() }, interactions: { targets: [] },
      drops: new Map([[7, { ...label(1), x: 6, z: 1, height: 2, item: 'blade_1', count: 1, info }]]),
    });
    game['onHover']({ px: 100, py: 100, clientX: 120, clientY: 140 });
    expect(tooltip).toHaveBeenCalledWith(7, 'blade_1', 1, 120, 140, info);
    expect(game['onAttackPick'](100, 100)).toBe(false);
    expect(move).toHaveBeenCalledWith(6, 1);
    expect(game['pickAt'](100, 83, true)).toBe(1);
    remotes.clear();
    expect(game['pickAt'](100, 83)).toBe(0);
    expect(game['onPick'](100, 83, 'touch')).toBe(true);
    expect(move).toHaveBeenCalledTimes(2);
    const mine = label(1, 120);
    Object.assign(game['interactions'], {mineLabels:new Map([[-103, mine]])});
    expect(game['pickAt'](153, 91, true)).toBe(-103);
    mine.labelElement.style.visibility = 'hidden';
    expect(game['pickAt'](153, 91, true)).toBe(7);
    expect(game['pickAt'](100, 78, true)).toBe(0);
  });
});

describe('screenPickCandidate', () => {
  it('脚和头都在画面里时，按身高算出点选圆', () => {
    // 脚在屏幕正中偏下，头在正中偏上：身高大约占画面高度的 1/4。
    const c = screenPickCandidate(
      7,
      { x: 0, y: -0.25, z: 0.2 },
      { x: 0, y: 0.25, z: 0.2 },
      800,
      600,
      22,
    );
    expect(c).toEqual({ id: 7, x: 400, y: 300, radius: 90 });
  });

  it('头落到镜头后面时不参与点选：避免点选半径盖住整块画布', () => {
    // 拉近镜头时，远处侧边的怪物脚还在视锥里，头已经穿到镜头后面；
    // 这时透视除法会把头顶坐标撑到几万像素，以前会把点空地也当成选中它。
    expect(
      screenPickCandidate(111, { x: 0.2, y: -0.1, z: -0.75 }, { x: 8, y: -12, z: 5.5 }, 1280, 720, 22),
    ).toBeNull();
  });

  it('脚在视锥外面时也不参与点选', () => {
    expect(
      screenPickCandidate(1, { x: 0, y: 0, z: -1.2 }, { x: 0, y: 0.1, z: -1.1 }, 800, 600, 22),
    ).toBeNull();
  });

  it('目标很小时至少有最小点选半径', () => {
    const c = screenPickCandidate(3, { x: 0, y: 0, z: 0.5 }, { x: 0, y: 0.01, z: 0.5 }, 800, 600, 22);
    expect(c?.radius).toBe(22);
  });
});

describe('pickEntity', () => {
  it('点在目标的点选半径内就选中它', () => {
    const candidates = [{ id: 7, x: 100, y: 100, radius: 20 }];
    expect(pickEntity(candidates, 100, 100)).toBe(7);
    expect(pickEntity(candidates, 112, 110)).toBe(7);
    expect(pickEntity(candidates, 120, 100)).toBe(7);
  });

  it('点在半径外面时不选中任何目标', () => {
    const candidates = [{ id: 7, x: 100, y: 100, radius: 20 }];
    expect(pickEntity(candidates, 121, 100)).toBe(0);
    expect(pickEntity(candidates, 300, 300)).toBe(0);
    expect(pickEntity([], 100, 100)).toBe(0);
  });

  it('几个目标都在范围内时选离点击位置最近的', () => {
    const candidates = [
      { id: 1, x: 100, y: 100, radius: 40 },
      { id: 2, x: 130, y: 100, radius: 40 },
      { id: 3, x: 160, y: 100, radius: 40 },
    ];
    expect(pickEntity(candidates, 105, 100)).toBe(1);
    expect(pickEntity(candidates, 126, 104)).toBe(2);
    expect(pickEntity(candidates, 170, 100)).toBe(3);
  });

  it('离得更近但半径够不着的目标不算', () => {
    const candidates = [
      { id: 1, x: 100, y: 100, radius: 5 },
      { id: 2, x: 140, y: 100, radius: 40 },
    ];
    expect(pickEntity(candidates, 110, 100)).toBe(2);
  });
});

it('WebGPU 的头脚不能越过零深度近裁剪面，WebGL 保留负深度', () => {
  const foot = { x: 0, y: 0, z: -.01 }, head = { x: 0, y: .1, z: .5 };
  expect(screenPickCandidate(1, foot, head, 800, 600, 22)).not.toBeNull();
  expect(screenPickCandidate(1, foot, head, 800, 600, 22, WebGPUCoordinateSystem)).toBeNull();
  expect(screenPickCandidate(1, head, foot, 800, 600, 22, WebGPUCoordinateSystem)).toBeNull();
  expect(screenPickCandidate(1, { ...foot, z: 0 }, head, 800, 600, 22, WebGPUCoordinateSystem)).not.toBeNull();
});
