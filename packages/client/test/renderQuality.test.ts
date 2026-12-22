import { describe, expect, it, onTestFinished, vi } from 'vitest';
import { Game } from '../src/game';
import { RenderQuality } from '../src/renderQuality';

function play(quality: RenderQuality, start: number, duration: number, step: number): number {
  let changes = 0;
  for (let at = start; at < start + duration; at += step) if (quality.update(at, true)) changes++;
  return changes;
}

function touchDevice(dpr: number) {
  vi.stubGlobal('matchMedia', () => ({ matches: true }));
  vi.stubGlobal('window', { devicePixelRatio: dpr });
  onTestFinished(() => { vi.unstubAllGlobals(); });
}

describe('RenderQuality', () => {
  it.each([2, 3])('触屏像素比 %i 切换自动和精细同步贴图，只有分辨率变化才重设画布', dpr => {
    touchDevice(dpr);
    const quality = new RenderQuality(), setSurfaceDetail = vi.fn(), setReducedDetail = vi.fn();
    let ratio = quality.pixelRatio(dpr);
    const setPixelRatio = vi.fn((value: number) => { ratio = value; });
    const game: Game = Object.assign(Object.create(Game.prototype), {
      quality, renderer: { setPixelRatio, getPixelRatio: () => ratio }, remotes: new Map(),
      world: { setReducedDetail, setSurfaceDetail },
    });
    game.setQuality('auto');
    expect(setSurfaceDetail).not.toHaveBeenCalled();
    game.setQuality('high');
    game.setQuality('high');
    game.setQuality('auto');
    expect(setSurfaceDetail.mock.calls).toEqual([[true], [false]]);
    expect(setPixelRatio.mock.calls).toEqual(dpr === 2 ? [] : [[3], [2.5]]);
    expect(setReducedDetail).not.toHaveBeenCalled();
    setPixelRatio.mockClear();
    game.setQuality('low');
    game.setQuality('low');
    expect(setPixelRatio.mock.calls).toEqual([[1.5]]);
    expect(setReducedDetail).toHaveBeenCalledWith(true, false);
    game.setQuality('auto');
    expect(setPixelRatio).toHaveBeenLastCalledWith(Math.min(dpr, 2.5));
    expect(setReducedDetail).toHaveBeenLastCalledWith(false, false);
    expect(setSurfaceDetail).toHaveBeenLastCalledWith(false);
  });

  it.each(['scene', 'preview'] as const)('触屏 %s 固定档不超过设备像素比，慢帧不会覆盖手动选择', target => {
    touchDevice(4);
    const quality = new RenderQuality(target);
    expect(quality.pixelRatio(4)).toBe(2.5);
    quality.setMode('high');
    expect(quality.pixelRatio(4)).toBe(3);
    expect(quality.pixelRatio(2.75)).toBe(2.75);
    expect(play(quality, 0, 20000, 50)).toBe(0);
    quality.setMode('low');
    expect(quality.pixelRatio(4)).toBe(1.5);
    expect(quality.pixelRatio(1)).toBe(1);
    expect(play(quality, 20000, 30000, 16)).toBe(0);
  });

  it.each([
    [3, [2.5, 2, 1.5], [2, 2.5, 2.5]],
    [2, [2, 1.5], [2, 2]],
    [1, [1], [1]],
  ] as const)('触屏像素比 %i 先减特效再降分辨率，稳定后逐档恢复，最后恢复特效', (dpr, down, up) => {
    touchDevice(dpr);
    const quality = new RenderQuality();
    const changes: number[] = [];
    for (let at = 0; at < 22000; at += 50) {
      if (quality.update(at, true)) {
        expect(quality.lowDetail).toBe(true);
        changes.push(quality.pixelRatio(dpr));
      }
    }
    expect(changes).toEqual(down);
    expect(quality.setMode('auto')).toBe(false);
    expect(play(quality, 22000, 10000, 32)).toBe(0);
    expect(play(quality, 32000, 4800, 16)).toBe(0);
    expect(quality.update(36800, false)).toBe(false);
    expect(play(quality, 37000, 8000, 16)).toBe(0);
    const restored: number[] = [];
    for (let at = 45000; at < 75000; at += 16) {
      if (quality.update(at, true)) {
        restored.push(quality.pixelRatio(dpr));
        expect(quality.lowDetail).toBe(restored.length < up.length);
      }
    }
    expect(restored).toEqual(up);
  });

  it.each([1, 1.5, 1.75, 2])('触屏预览在 %i 倍屏上跳过无效档位，恢复到初始状态', dpr => {
    touchDevice(dpr);
    const quality = new RenderQuality('preview');
    const steps = dpr > 1.5 ? 1 : 0;
    expect(play(quality, 0, 16000, 50)).toBe(steps);
    expect(quality.pixelRatio(dpr)).toBe(Math.min(1.5, dpr));
    expect(play(quality, 16000, 24000, 16)).toBe(steps);
    expect(quality.pixelRatio(dpr)).toBe(dpr);
    expect(quality.lowDetail).toBe(false);
  });

  it.each(['scene', 'preview'] as const)('触屏 %s 升档后马上变慢，暂缓重试该档，之后仍可恢复', target => {
    touchDevice(3);
    const quality = new RenderQuality(target);
    const changes: number[] = [];
    let at = 0;
    // 模拟只有最低分辨率能稳定保持快帧的设备。
    while (at < 80000) {
      const step = quality.pixelRatio(3) === 1.5 ? 23 : 40;
      if (quality.update(at, true)) changes.push(quality.pixelRatio(3));
      at += step;
    }
    expect(changes).toEqual(target === 'scene' ? [2.5, 2, 1.5, 2, 1.5] : [2, 1.5, 2, 1.5]);
    play(quality, at, 40000, 16);
    expect(quality.pixelRatio(3)).toBe(2.5);
    expect(quality.lowDetail).toBe(false);
  });

  it('升档失败只暂停该档，不影响更低档之间的恢复或手动切换', () => {
    touchDevice(3);
    const quality = new RenderQuality();
    expect(play(quality, 0, 9000, 50)).toBe(1);
    expect(play(quality, 9000, 10000, 16)).toBe(1);
    expect(play(quality, 19000, 17000, 50)).toBe(3);
    expect(play(quality, 36000, 27000, 16)).toBe(2);
    expect(quality.lowDetail).toBe(true);
    expect(quality.pixelRatio(3)).toBe(2.5);
    quality.setMode('high');
    expect(quality.pixelRatio(3)).toBe(3);
    quality.setMode('auto');
    expect(play(quality, 63000, 9000, 50)).toBe(1);
    expect(play(quality, 72000, 10000, 16)).toBe(1);
    expect(quality.lowDetail).toBe(false);
  });

  it('触摸设备自动档节省贴图显存，手动精细可开启，自动慢帧降档会关闭', () => {
    const quality = new RenderQuality();
    expect(quality.detailedSurfaces(true)).toBe(false);
    expect(quality.detailedSurfaces(false)).toBe(true);
    quality.setMode('high');
    expect(quality.detailedSurfaces(true)).toBe(true);
    quality.setMode('low');
    expect(quality.detailedSurfaces(false)).toBe(false);
    quality.setMode('auto');
    play(quality, 0, 12000, 65);
    expect(quality.detailedSurfaces(false)).toBe(false);
  });

  it('稳定帧率下保持全画质', () => {
    expect(play(new RenderQuality(), 0, 12000, 16)).toBe(0);
  });

  it('电脑保留原分辨率上限，持续慢帧才降档，恢复要等满五个稳定窗口', () => {
    const quality = new RenderQuality();
    expect(quality.pixelRatio(3)).toBe(2);
    expect(play(quality, 0, 3600, 65)).toBe(0);
    expect(play(quality, 3600, 9000, 65)).toBe(1);
    expect(quality.pixelRatio(3)).toBe(2);
    expect(quality.lowDetail).toBe(true);
    expect(play(quality, 12600, 8000, 16)).toBe(0);
    expect(play(quality, 20600, 2000, 16)).toBe(1);
    expect(quality.pixelRatio(3)).toBe(2);
    expect(quality.detailedSurfaces(false)).toBe(true);
  });

  it.each([
    [1, [1]],
    [1.25, [1.25, 1]],
    [1.75, [1.75, 1.5, 1.25, 1]],
    [3, [2, 1.5, 1.25, 1]],
  ] as const)('电脑 %i 倍屏连续 30 帧每秒只用一套档位，恢复分辨率后才恢复特效', (dpr, expected) => {
    vi.stubGlobal('window', { devicePixelRatio: dpr });
    onTestFinished(() => { vi.unstubAllGlobals(); });
    const q = new RenderQuality(), down = [], up = [];
    for (let ms = 0; ms < 40000; ms += 1000 / 30) {
      if (q.update(ms, true)) down.push(q.pixelRatio(dpr));
      expect(q.ultra).toBe(false);
    }
    expect(down).toEqual(expected);
    expect(q.pixelRatio(dpr)).toBe(1);
    for (let ms = 40000; ms < 85000; ms += 16) {
      if (q.update(ms, true)) up.push(q.pixelRatio(dpr));
    }
    expect(up).toEqual([...expected.slice(0, -1).reverse(), expected[0]]);
    expect(q.lowDetail).toBe(false);
    expect(q.ultra).toBe(false);
  });

  it.each([true, false])('手动档位不会随负载缩放，超清只由显式选择启用（触屏 %s）', touch => {
    if (touch) touchDevice(5);
    for (const target of ['scene', 'preview'] as const) {
      const q = new RenderQuality(target);
      for (const mode of ['ultra', 'high', 'low'] as const) {
        q.setMode(mode);
        const ratio = q.pixelRatio(5);
        expect(play(q, 0, 45000, 66)).toBe(0);
        expect(q.pixelRatio(5)).toBe(ratio);
        expect(q.ultra).toBe(mode === 'ultra');
        if (mode === 'ultra') {
          expect(ratio).toBe(4);
          expect(q.detailedSurfaces()).toBe(true);
        }
        if (mode === 'high') expect(ratio).toBe(touch ? 3 : 2);
      }
      q.setMode('auto');
      expect(q.ultra).toBe(false);
      expect(q.pixelRatio(5)).toBe(touch ? 2.5 : 2);
    }
  });

  it('精细与超清像素比相同时仍刷新阴影和人群，重复选择不重建', () => {
    touchDevice(2);
    const quality = new RenderQuality(), setReducedDetail = vi.fn(), setPixelRatio = vi.fn();
    const game: Game = Object.assign(Object.create(Game.prototype), {
      quality, renderer: { setPixelRatio, getPixelRatio: () => 2 }, remotes: new Map(),
      world: { setReducedDetail, setSurfaceDetail: vi.fn() },
    });
    game.setQuality('high');
    game.setQuality('ultra');
    game.setQuality('ultra');
    game.setQuality('high');
    expect(setReducedDetail.mock.calls).toEqual([[false, true], [false, false]]);
    expect(setPixelRatio).not.toHaveBeenCalled();
  });

  it('电脑自动档避免反复加载增强贴图，稳定运行后遇到新负载仍正常恢复', () => {
    const quality = new RenderQuality();
    expect(play(quality, 0, 9000, 50)).toBe(1);
    expect(play(quality, 9000, 10000, 16)).toBe(1);
    expect(play(quality, 19000, 8000, 50)).toBe(1);
    expect(play(quality, 27000, 50000, 16)).toBe(0);
    expect(quality.detailedSurfaces()).toBe(false);
    expect(play(quality, 77000, 30000, 16)).toBe(1);
    expect(play(quality, 107000, 8000, 50)).toBe(1);
    expect(play(quality, 115000, 10000, 16)).toBe(1);
    expect(quality.detailedSurfaces()).toBe(true);
  });

  it('后台暂停会清掉此前正在累计的慢帧', () => {
    const quality = new RenderQuality();
    expect(play(quality, 0, 4900, 70)).toBe(0);
    expect(quality.update(4900, false)).toBe(false);
    expect(play(quality, 12900, 3200, 70)).toBe(0);
    expect(play(quality, 16100, 4900, 70)).toBe(1);
  });

  it('可从自动降档恢复精细，固定档位不会被慢帧覆盖', () => {
    const quality = new RenderQuality();
    expect(play(quality, 0, 12000, 65)).toBe(1);
    expect(quality.lowDetail).toBe(true);
    expect(quality.setMode('high')).toBe(true);
    expect(play(quality, 12000, 12000, 65)).toBe(0);
    expect(quality.lowDetail).toBe(false);
    expect(quality.setMode('low')).toBe(true);
    expect(quality.lowDetail).toBe(true);
    expect(quality.setMode('auto')).toBe(true);
    expect(quality.lowDetail).toBe(false);
    expect(play(quality, 24000, 3000, 65)).toBe(0);
    expect(play(quality, 27000, 9000, 65)).toBe(1);
    expect(quality.setMode('auto')).toBe(false);
    expect(quality.lowDetail).toBe(true);
  });
});
