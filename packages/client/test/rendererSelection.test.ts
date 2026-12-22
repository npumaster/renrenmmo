import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { disposeRenderer, isWebGPU } from '../src/renderer';
import { worldRenderer } from '../src/worldRenderer';

const gpu = vi.hoisted(() => ({ load: vi.fn(), create: vi.fn() }));
vi.mock('../src/webgpu/start', () => {
  gpu.load();
  return { createWebGPU: gpu.create };
});
vi.mock('three', async importOriginal => ({
  ...await importOriginal<typeof import('three')>(),
  WebGLRenderer: class {
    dispose = vi.fn();
    forceContextLoss = vi.fn();
  },
}));

describe('主场景后端选择', () => {
  const getContext = vi.fn(() => ({ isContextLost: () => false, getContextAttributes: () => ({ antialias: true }) }));
  beforeEach(() => {
    vi.stubGlobal('isSecureContext', true);
    vi.stubGlobal('navigator', { gpu: {} });
    vi.stubGlobal('document', { createElement: () => ({ getContext }) });
  });
  afterEach(() => {
    vi.unstubAllGlobals();
    vi.clearAllMocks();
    vi.restoreAllMocks();
  });

  it.each(['', '?profile', '?renderer=webgl', '?renderer=auto', '?renderer=WEBGPU'])('%s 保持 WebGL 2，不申请实验设备', async search => {
    const { renderer, fallback } = await worldRenderer(search, vi.fn());
    expect(isWebGPU(renderer)).toBe(false);
    expect(fallback).toBe(false);
    expect(gpu.load).not.toHaveBeenCalled();
    expect(gpu.create).not.toHaveBeenCalled();
    expect(getContext).toHaveBeenCalledOnce();
    disposeRenderer(renderer);
    expect(renderer.dispose).toHaveBeenCalledOnce();
    if (!isWebGPU(renderer)) expect(renderer.forceContextLoss).toHaveBeenCalledOnce();
  });

  it.each([false, true])('安全上下文 %s 缺少必要条件时不加载 WebGPU', async secure => {
    vi.stubGlobal('isSecureContext', secure);
    if (secure) vi.stubGlobal('navigator', {});
    const stage = await worldRenderer('?renderer=webgpu', vi.fn());
    expect(stage.fallback).toBe(true);
    expect(isWebGPU(stage.renderer)).toBe(false);
    expect(gpu.load).not.toHaveBeenCalled();
    expect(gpu.create).not.toHaveBeenCalled();
  });

  it('宿主拒绝访问 GPU 接口时不下载实验分包，仍能进入 WebGL 2', async () => {
    vi.spyOn(console, 'warn').mockImplementation(() => {});
    vi.stubGlobal('navigator', { get gpu() { throw new DOMException('拒绝访问', 'SecurityError'); } });
    const stage = await worldRenderer('?renderer=webgpu', vi.fn());
    expect(stage.fallback).toBe(true);
    expect(isWebGPU(stage.renderer)).toBe(false);
    expect(gpu.load).not.toHaveBeenCalled();
    expect(getContext).toHaveBeenCalledOnce();
  });

  it('设备初始化被拒绝时只建一次原 WebGL 画布', async () => {
    vi.spyOn(console, 'warn').mockImplementation(() => {});
    gpu.create.mockRejectedValueOnce(new Error('无法分配设备'));
    const lost = vi.fn();
    const stage = await worldRenderer('?renderer=webgpu', lost);
    expect(stage.fallback).toBe(true);
    expect(isWebGPU(stage.renderer)).toBe(false);
    expect(getContext).toHaveBeenCalledOnce();
    expect(lost).not.toHaveBeenCalled();
  });

  it('只在显式请求时创建 WebGPU，离场后迟到的设备回调不影响下一场', async () => {
    const lost = vi.fn();
    const device = { backend: {}, onDeviceLost: lost, onError: lost, dispose: vi.fn(async () => {}) };
    gpu.create.mockResolvedValueOnce(device);
    const stage = await worldRenderer('?profile=1&renderer=webgpu', lost);
    expect(gpu.create).toHaveBeenCalledExactlyOnceWith(lost);
    expect(isWebGPU(stage.renderer)).toBe(true);
    expect(stage.fallback).toBe(false);
    expect(getContext).not.toHaveBeenCalled();
    disposeRenderer(stage.renderer);
    expect(device.dispose).toHaveBeenCalledOnce();
    device.onDeviceLost();
    device.onError();
    expect(lost).not.toHaveBeenCalled();
  });
});
