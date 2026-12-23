import type { WebGLRenderer } from 'three';
import { afterEach, expect, it, vi } from 'vitest';
import { RenderProfile } from '../src/renderProfile';
import { RenderQuality } from '../src/renderQuality';

afterEach(() => vi.unstubAllGlobals());

function fixture(preload = 0) {
  let now = 50;
  const element = { textContent: '', setAttribute: vi.fn(), remove: vi.fn() };
  const container = { appendChild: vi.fn() };
  vi.stubGlobal('document', { createElement: () => element, hidden: false });
  vi.stubGlobal('devicePixelRatio', 3);
  vi.stubGlobal('performance', { now: () => now, getEntriesByType: () => [{ domContentLoadedEventEnd: 24 }] });
  const renderer = {
    info: { render: { calls: 0, triangles: 0 } }, getPixelRatio: () => 2.5, domElement: { width: 1250, height: 750 },
  } as unknown as WebGLRenderer;
  const quality = new RenderQuality();
  const profile = new RenderProfile(30);
  now = 80;
  profile.connected();
  now = 5080;
  profile.connected();
  for (const phase of ['welcome', 'map', 'assets', 'init', 'setup', 'world', 'actors'] as const) {
    if (phase === 'init' && preload) {
      profile.mark('preload');
      now += preload;
    }
    profile.mark(phase);
    now += 10;
  }
  profile.attach(container as unknown as HTMLElement);
  function frame(start: number) {
    renderer.info.render.calls = 120;
    renderer.info.render.triangles = 888;
    now = start + 7;
    profile.rendered(start + 2, renderer);
    // 头像可能清空或覆盖场景的计数器。
    renderer.info.render.calls = renderer.info.render.triangles = 1;
    now = start + 8;
    profile.finish(start, renderer, quality, 6, 2);
  }
  return { profile, container, element, frame, renderer };
}

it('入场立即显示各阶段，跳过选角等待，按半秒窗口统计场景并在退出时移除', () => {
  const { profile, container, element, frame } = fixture();
  expect(container.appendChild).toHaveBeenCalledWith(element);
  const boot = element.textContent;
  expect(boot).toContain('dcl 24  ui 20  connect 30');
  expect(boot).toContain('assets 20  map 10  init 40');
  expect(boot).toContain('setup 10  world 10  actors 10  hud 10');
  for (let at = 6000; at < 6500; at += 20) frame(at);
  expect(element.textContent).toBe(boot);
  frame(6500);
  expect(element.textContent).toContain('fps 50.0  frame 20.0ms  js 3.0ms  render 5.0ms');
  expect(element.textContent).toContain('calls 120  tris 888  mem -');
  expect(element.textContent).toContain('px 2.50  canvas 1250x750  dpr 3');
  expect(element.textContent).toContain('quality auto (high)  remotes 6  drops 2');
  expect(element.textContent).toContain(boot);
  profile.dispose();
  expect(element.remove).toHaveBeenCalledOnce();
});

it('单列预下载等待，不重复计入地图和场景初始化', () => {
  expect(fixture(210).element.textContent).toContain('assets 20  map 10  preload 210  init 40');
});

it('跨刷新窗口记录单次卡顿和收包间隔，十次刷新后移除，后台暂停不计入', () => {
  const { profile, element, frame } = fixture();
  frame(6000);
  profile.snapshot();
  frame(6100);
  profile.snapshot();
  for (let at = 6120; at <= 6500; at += 20) frame(at);
  profile.snapshot();
  expect(element.textContent).toContain('peak ms  frame 100  cpu 8  snap 392  >50ms 1');
  for (let at = 6520; at <= 11000; at += 20) {
    frame(at);
    if (at % 100 === 0) profile.snapshot();
  }
  expect(element.textContent).toContain('peak ms  frame 100  cpu 8  snap 400  >50ms 1');
  for (let at = 11020; at <= 11500; at += 20) frame(at);
  expect(element.textContent).toContain('peak ms  frame 20  cpu 8  snap 492  >50ms 0');
  profile.reset();
  for (let at = 60000; at <= 60500; at += 20) frame(at);
  expect(element.textContent).toContain('peak ms  frame 20  cpu 8  snap -  >50ms 0');
});

it('保留前台慢帧，后台无动画回调也能在重新显示时排除等待时间', () => {
  const { profile, element, frame } = fixture();
  frame(6000);
  frame(8000);
  expect(element.textContent).toContain('fps 0.5  frame 2000.0ms');
  profile.reset();
  frame(60000);
  for (let at = 60010; at <= 60500; at += 10) frame(at);
  expect(element.textContent).toContain('fps 100.0  frame 10.0ms');
});

it('WebGPU 面板使用本帧 drawCalls，忽略累计 render 次数', () => {
  const { renderer, frame, element } = fixture();
  Object.assign(renderer, { backend: {} });
  Object.assign(renderer.info.render, { drawCalls: 41 });
  for (let at = 6000; at <= 6500; at += 20) frame(at);
  expect(element.textContent).toContain('calls 41  tris 888');
  expect(element.textContent).toContain('WebGPU');
});
