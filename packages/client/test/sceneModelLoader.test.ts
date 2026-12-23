import { afterEach, expect, it, vi } from 'vitest';
import { GLTFLoader, type GLTF } from 'three/addons/loaders/GLTFLoader.js';
import { beginModelFrames, SceneModelLoader } from '../src/sceneModelLoader';

const big = new ArrayBuffer(128 * 1024);
let frames: ReturnType<typeof beginModelFrames> | undefined;
afterEach(() => {
  frames?.dispose();
  frames = undefined;
  vi.restoreAllMocks();
  vi.useRealTimers();
});

function probe() {
  vi.useFakeTimers();
  const events: string[] = [], error = vi.fn();
  const parse = vi.spyOn(GLTFLoader.prototype, 'parse').mockImplementation((_, path, ready) => {
    events.push('parse ' + path);
    ready({} as GLTF);
  });
  const start = (name: string, bytes: ArrayBuffer | string = big) =>
    new SceneModelLoader().parse(bytes, name, () => events.push('ready ' + name), error);
  return { events, parse, start, error };
}

it('预下载不等场景，进场后字符串和小模型也直接交付', () => {
  const { start, events } = probe();
  start('entry');
  frames = beginModelFrames();
  start('tool', new ArrayBuffer(big.byteLength - 1));
  start('json', '{}');
  expect(events).toEqual(['parse entry', 'ready entry', 'parse tool', 'ready tool', 'parse json', 'ready json']);
  expect(vi.getTimerCount()).toBe(0);
});

it('多个加载器分帧轮流解析和交付，繁忙帧让路，长时间没有绘制仍有进展', () => {
  const { start, events } = probe();
  frames = beginModelFrames();
  start('wolf');
  start('market');
  frames.update(performance.now() - 15);
  expect(events).toHaveLength(0);
  frames.update(performance.now());
  expect(events).toEqual(['parse wolf']);
  frames.update(performance.now());
  expect(events).toEqual(['parse wolf', 'parse market']);
  vi.advanceTimersByTime(80);
  expect(events).toEqual(['parse wolf', 'parse market', 'ready wolf']);
  frames.update(performance.now());
  expect(events).toEqual(['parse wolf', 'parse market', 'ready wolf', 'ready market']);
  expect(vi.getTimerCount()).toBe(0);
});

it('延后的解析失败只通知一次，离场清理不能挂起缓存或阻断下一次进场', async () => {
  const { start, events, parse, error } = probe();
  frames = beginModelFrames();
  parse.mockImplementationOnce(() => { throw new Error('无效的模型'); });
  start('broken');
  start('forest');
  start('smith');
  frames.update(performance.now());
  expect(error).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({ message: '无效的模型' }));
  frames.update(performance.now());
  frames.dispose();
  await Promise.resolve();
  expect(events).toEqual(['parse forest', 'parse smith', 'ready smith', 'ready forest']);
  expect(vi.getTimerCount()).toBe(0);
  const old = frames;
  frames = beginModelFrames();
  old.dispose();
  start('camp');
  expect(events).toHaveLength(4);
  frames.update(performance.now());
  expect(events.at(-1)).toBe('parse camp');
  frames.dispose();
  await Promise.resolve();
  expect(events.at(-1)).toBe('ready camp');
});

it('延后交付时的异常走加载器原有错误通道，不打断游戏帧', () => {
  const { error } = probe();
  frames = beginModelFrames();
  new SceneModelLoader().parse(big, 'mail', () => { throw Error('交付失败'); }, error);
  frames.update(performance.now());
  expect(error).not.toHaveBeenCalled();
  frames.update(performance.now());
  expect(error).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({ message: '交付失败' }));
  expect(vi.getTimerCount()).toBe(0);
});
