import { afterEach, expect, it, vi } from 'vitest';
import * as THREE from 'three';
import { PreviewStudio } from '../src/previewStudio';

afterEach(() => vi.unstubAllGlobals());

it.each([['high', 3, 1024], ['ultra', 4, 2048]] as const)('触屏手选 %s 预览锁定像素比和阴影', (mode, ratio, size) => {
  vi.stubGlobal('devicePixelRatio', 4);
  vi.stubGlobal('matchMedia', () => ({ matches: true }));
  vi.stubGlobal('localStorage', { getItem: (key: string) => key === 'mmo25d.settings.quality' ? JSON.stringify(mode) : null });
  vi.stubGlobal('document', { visibilityState: 'visible' });
  const scene = new THREE.Scene(), stage = new THREE.Scene(), setPixelRatio = vi.fn();
  const studio = new PreviewStudio({
    extensions: { has: () => false }, capabilities: { getMaxAnisotropy: () => 2 },
    render: vi.fn(), getRenderTarget: () => null, setRenderTarget: vi.fn(), setPixelRatio, shadowMap: {},
  } as unknown as THREE.WebGLRenderer, scene);
  for (let at = 0; at < 15000; at += 50) studio.update(stage, at);
  expect(setPixelRatio.mock.calls).toEqual([[ratio]]);
  const key = scene.children.find(node => node instanceof THREE.DirectionalLight && node.castShadow) as THREE.DirectionalLight;
  expect(key.shadow.mapSize.toArray()).toEqual([size, size]);
  studio.dispose();
});

it('脚底阴影跟随换装，只采集投影网格，保留主画面的光环和粒子', () => {
  vi.stubGlobal('devicePixelRatio', 1);
  vi.stubGlobal('document', { visibilityState: 'visible' });
  const scene = new THREE.Scene(), stage = new THREE.Scene();
  const body = new THREE.SkinnedMesh(), boots = new THREE.Mesh();
  body.castShadow = boots.castShadow = true;
  const ring = new THREE.Mesh(new THREE.RingGeometry()), spark = new THREE.Sprite(), points = new THREE.Points();
  stage.add(body, ring, spark, points);
  const render = vi.fn();
  const studio = new PreviewStudio({
    extensions: { has: () => false }, capabilities: { getMaxAnisotropy: () => 2 },
    render, getRenderTarget: () => null, setRenderTarget: vi.fn(), setPixelRatio: vi.fn(), shadowMap: {},
  } as unknown as THREE.WebGLRenderer, scene);
  studio.update(stage, 0);
  const camera = render.mock.calls[0][1] as THREE.Camera;
  const casters = () => stage.children.filter(node => camera.layers.test(node.layers));
  expect(casters()).toEqual([body]);
  stage.add(boots);
  body.castShadow = false;
  studio.update(stage, 110);
  expect(casters()).toEqual([boots]);
  expect(stage.children.every(node => node.visible && node.layers.isEnabled(0))).toBe(true);
  studio.dispose();
});

it('没有浮点颜色缓冲的触屏预览可旋转，接触阴影结束后恢复渲染目标并能安全关闭', () => {
  vi.stubGlobal('matchMedia', () => ({ matches: true }));
  vi.stubGlobal('devicePixelRatio', 3);
  vi.stubGlobal('window', { devicePixelRatio: 3 });
  vi.stubGlobal('document', { visibilityState: 'visible' });
  const scene = new THREE.Scene(), stage = new THREE.Scene();
  const previous = new THREE.WebGLRenderTarget(1, 1);
  const render = vi.fn(), setRenderTarget = vi.fn(), setPixelRatio = vi.fn();
  const renderer = {
    extensions: { has: () => false }, capabilities: { getMaxAnisotropy: () => 2 },
    render, getRenderTarget: () => previous, setRenderTarget, setPixelRatio, shadowMap: {},
  } as unknown as THREE.WebGLRenderer;
  const studio = new PreviewStudio(renderer, scene);
  expect(scene.environment).toBeNull();
  expect(setPixelRatio).toHaveBeenCalledWith(2.5);
  expect(renderer.shadowMap.enabled).toBe(false);
  const metal = new THREE.MeshStandardMaterial({ metalness: 1 });
  studio.reflections.light(metal);
  expect(metal.metalness).toBeLessThan(1);
  studio.update(stage, 10);
  studio.update(stage, 26);
  expect(render).toHaveBeenCalledOnce();
  stage.rotation.y = 1.5;
  render.mockImplementationOnce(() => {
    expect(stage.overrideMaterial).toBeInstanceOf(THREE.MeshDepthMaterial);
    throw new Error('中断绘制');
  });
  expect(() => studio.update(stage, 42)).toThrow('中断绘制');
  expect(stage.overrideMaterial).toBeNull();
  expect(setRenderTarget).toHaveBeenLastCalledWith(previous);
  for (let at = 92; at < 15000; at += 50) studio.update(stage, at);
  for (let at = 15000; at < 35000; at += 16) studio.update(stage, at);
  expect(setPixelRatio.mock.calls).toEqual([[2.5], [2], [1.5], [2], [2.5]]);
  expect(renderer.shadowMap.enabled).toBe(false);
  studio.dispose();
  expect(scene.children).toHaveLength(0);
});
