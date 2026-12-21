import { afterEach, expect, it, vi } from 'vitest';
import { BufferAttribute, PlaneGeometry, SkinnedMesh } from 'three';
import { distantPlayer } from '../src/crowd';
import { PlayerLod, lodInput, type LodInput } from '../src/playerLod';
import { simplifyPlayer } from '../src/playerLodSimplify';

afterEach(() => { vi.unstubAllGlobals(); vi.useRealTimers(); });

function plane(n = 20) {
  const g = new PlaneGeometry(1, 1, n, n);
  const weights = new Uint8Array(g.attributes.position.count * 4);
  for (let i = 0; i < weights.length; i += 4) weights[i] = 255;
  weights.set([128, 127, 0, 0], (n * (n + 2) / 2) * 4);
  g.setAttribute('skinWeight', new BufferAttribute(weights, 4, true));
  return g;
}

it('远景按投影像素和距离分别设置进入、退出阈值，镜头靠近或目标移到背后恢复原网格', () => {
  expect(distantPlayer(false, 25, 48)).toBe(true);
  expect(distantPlayer(false, 24, 30)).toBe(false);
  expect(distantPlayer(false, 100, 49)).toBe(false);
  expect(distantPlayer(true, 20, 55)).toBe(true);
  expect(distantPlayer(true, 16, 30)).toBe(false);
  expect(distantPlayer(true, 100, 60)).toBe(false);
  expect(distantPlayer(true, 100, -1)).toBe(false);
});

it('归一化蒙皮权重按实际值锁定，锁定点及穿戴边界不发生坍缩，不支持的网格保留原样', async () => {
  const g = plane(80), original = g.index!.array.slice();
  const input = lodInput(g)!;
  expect(input.locked[3280]).toBe(1);
  const indices = await simplifyPlayer(input);
  expect(indices!.length).toBeLessThan(original.length / 2);
  const used = new Set(indices!);
  expect(used.has(3280)).toBe(true);
  for (let i = 0; i < 81; i++) {
    for (const edge of [i, i + 6480, i * 81, i * 81 + 80]) expect(used.has(edge)).toBe(true);
  }
  expect(g.index!.array).toEqual(original);
  g.addGroup(0, 12);
  expect(lodInput(g)).toBeUndefined();
  g.clearGroups();
  g.setDrawRange(3, 12);
  expect(lodInput(g)).toBeUndefined();
});

class FakeWorker {
  static last: FakeWorker;
  constructor() { FakeWorker.last = this; }
  postMessage = vi.fn<(input: LodInput) => void>();
  terminate = vi.fn();
  onmessage!: (e: { data: Uint16Array | null }) => void;
  onerror!: () => void;
}

it('共享任务只发一次，全套完成后在帧内切换，换装与离场恢复索引并只释放独立缓冲', () => {
  vi.useFakeTimers();
  vi.stubGlobal('Worker', FakeWorker);
  const body = plane(), armor = plane();
  const a = new SkinnedMesh(body), b = new SkinnedMesh(body), c = new SkinnedMesh(armor);
  const first = new PlayerLod([a,c]), second = new PlayerLod([b]);
  vi.runAllTimers();
  const worker = FakeWorker.last;
  worker.onmessage({ data: new Uint16Array([1, 0, 21]) });
  expect(first.ready).toBe(false);
  first.setReduced(true);
  expect(a.geometry).toBe(body);
  expect(b.geometry).toBe(body);
  second.setReduced(true);
  const reduced = b.geometry;
  expect(reduced).not.toBe(body);
  expect(reduced.attributes.position).toBe(body.attributes.position);
  worker.onmessage({ data: null });
  expect(worker.postMessage).toHaveBeenCalledTimes(2);
  expect(worker.terminate).toHaveBeenCalledOnce();
  first.setReduced(true);
  expect(a.geometry).toBe(reduced);
  expect(c.geometry).toBe(armor);
  second.setReduced(false);
  expect(b.geometry).toBe(body);
  a.geometry = armor;
  first.setReduced(false);
  expect(a.geometry).toBe(armor);
  const release = vi.spyOn(reduced, 'dispose');
  body.dispose();
  expect(release).toHaveBeenCalledOnce();
  expect(reduced.attributes).toEqual({});
  expect(body.attributes.position.count).toBe(441);
});

it('释放排队和运行中的源后忽略迟到结果，后台不可用时继续使用原网格', () => {
  vi.useFakeTimers();
  vi.stubGlobal('Worker', FakeWorker);
  const a = new SkinnedMesh(plane()), b = new SkinnedMesh(plane());
  const old = new PlayerLod([a,b]);
  vi.runAllTimers();
  const worker = FakeWorker.last;
  a.geometry.dispose();
  b.geometry.dispose();
  worker.onmessage({ data: new Uint16Array([1, 0, 21]) });
  old.setReduced(true);
  expect(old.applied).toBe(false);
  expect(worker.postMessage).toHaveBeenCalledOnce();
  const pending = new PlayerLod([new SkinnedMesh(plane()), new SkinnedMesh(plane())]);
  vi.runAllTimers();
  FakeWorker.last.onerror();
  expect(pending.ready).toBe(true);
  pending.setReduced(true);
  expect(pending.applied).toBe(false);
  vi.stubGlobal('Worker', undefined);
  const unavailable = new PlayerLod([new SkinnedMesh(plane())]);
  unavailable.setReduced(true);
  expect(unavailable.ready && !unavailable.applied).toBe(true);
});
