import { isWebGPU, type GameRenderer } from './renderer';
import type { RenderQuality } from './renderQuality';

type Phase = 'enter' | 'join' | 'connected' | 'welcome' | 'assets' | 'map' | 'preload' | 'init' | 'setup' | 'world' | 'actors' | 'ready';

function peaks() { return { frame: 0, cpu: 0, snap: 0, slow: 0 }; }

/** 仅由 ?profile=1 或 ?profile 创建。每次入场独立计时。 */
export class RenderProfile {
  private readonly element = document.createElement('div');
  private readonly times: Partial<Record<Phase, number>>;
  private boot = '';
  private since?: number;
  private frames = 0;
  private script = 0;
  private render = 0;
  private calls = 0;
  private triangles = 0;
  private lastFrame = 0;
  private lastSnapshot?: number;
  private peak = peaks();
  private readonly recent: ReturnType<typeof peaks>[] = [];

  constructor(start: number) {
    this.times = { enter: start, join: performance.now() };
    this.element.id = 'profile-overlay';
    this.element.className = 'render-profile';
    this.element.setAttribute('aria-hidden', 'true');
  }

  connected(): void {
    // 新建角色在选择外观上花的时间不计入连接耗时。
    this.times.connected ??= performance.now();
  }

  mark(name: Phase): void {
    this.times[name] = performance.now();
  }

  attach(container: HTMLElement): void {
    this.mark('ready');
    const elapsed = (from: Phase, to: Phase) => Math.round(this.times[to]! - this.times[from]!);
    const preload = this.times.preload === undefined ? '' : `  preload ${elapsed('preload', 'init')}`;
    const nav = performance.getEntriesByType('navigation')[0] as PerformanceNavigationTiming | undefined;
    this.boot = [
      `boot ms  dcl ${Math.round(nav?.domContentLoadedEventEnd ?? 0)}  ui ${elapsed('enter', 'join')}  connect ${elapsed('join', 'connected')}`,
      `load ms  assets ${elapsed('welcome', 'assets')}  map ${elapsed('welcome', 'map')}${preload}  init ${elapsed('init', 'ready')}`,
      `init ms  setup ${elapsed('init', 'setup')}  world ${elapsed('setup', 'world')}  actors ${elapsed('world', 'actors')}  hud ${elapsed('actors', 'ready')}`,
    ].join('\n');
    this.element.textContent = this.boot;
    container.appendChild(this.element);
  }

  /** 头像绘制可能重置 renderer.info，紧跟场景和标签提交取样。这里测的是主线程时间。 */
  rendered(before: number, renderer: GameRenderer): void {
    this.render += performance.now() - before;
    // WebGPU 的 calls 是累计 render() 次数，drawCalls 才是本帧绘制调用。
    const info = renderer.info.render;
    this.calls += 'drawCalls' in info ? info.drawCalls : info.calls;
    this.triangles += renderer.info.render.triangles;
  }

  /** 快照到达游戏逻辑的间隔也包含浏览器主线程排队时间。 */
  snapshot(): void {
    if (this.since === undefined || document.hidden) return;
    const now = performance.now();
    if (this.lastSnapshot !== undefined) this.peak.snap = Math.max(this.peak.snap, now - this.lastSnapshot);
    this.lastSnapshot = now;
  }

  /** 最近十次刷新保留尖峰，便于在停顿过去后读数。普通游戏不创建面板和采样窗口。 */
  private peakLine(start: number): string {
    if (this.lastSnapshot !== undefined) this.peak.snap = Math.max(this.peak.snap, start - this.lastSnapshot);
    this.recent.push(this.peak);
    if (this.recent.length > 10) this.recent.shift();
    const max = peaks();
    for (const p of this.recent) {
      max.frame = Math.max(max.frame, p.frame);
      max.cpu = Math.max(max.cpu, p.cpu);
      max.snap = Math.max(max.snap, p.snap);
      max.slow += p.slow;
    }
    return `peak ms  frame ${Math.round(max.frame)}  cpu ${Math.round(max.cpu)}  snap ${max.snap ? Math.round(max.snap) : '-'}  >50ms ${max.slow}`;
  }

  finish(start: number, renderer: GameRenderer, quality: RenderQuality, remotes: number, drops: number): void {
    if (this.since === undefined || document.hidden) {
      this.reset(document.hidden ? undefined : start);
      return;
    }
    const interval = start - this.lastFrame, cpu = performance.now() - start;
    this.lastFrame = start;
    this.peak.frame = Math.max(this.peak.frame, interval);
    this.peak.cpu = Math.max(this.peak.cpu, cpu);
    if (interval > 50) this.peak.slow++;
    this.script += cpu;
    this.frames++;
    const span = start - this.since;
    if (span < 500) return;
    const n = this.frames, canvas = renderer.domElement;
    const heap = (performance as Performance & { memory?: { usedJSHeapSize: number } }).memory;
    const detail = quality.lowDetail ? 'low' : quality.ultra ? 'ultra' : 'high';
    this.element.textContent = [
      `fps ${(n * 1000 / span).toFixed(1)}  frame ${(span / n).toFixed(1)}ms  js ${((this.script - this.render) / n).toFixed(1)}ms  render ${(this.render / n).toFixed(1)}ms`,
      this.peakLine(start),
      `calls ${Math.round(this.calls / n)}  tris ${Math.round(this.triangles / n)}  mem ${heap ? Math.round(heap.usedJSHeapSize / 1048576) + ' MiB' : '-'}`,
      `px ${renderer.getPixelRatio().toFixed(2)}  canvas ${canvas.width}x${canvas.height}  dpr ${devicePixelRatio}`,
      `quality ${quality.selected} (${detail})  remotes ${remotes}  drops ${drops}  ${isWebGPU(renderer) ? 'WebGPU' : 'WebGL2'}`,
      this.boot,
    ].join('\n');
    this.beginWindow(start);
  }

  /** 切换后台时丢弃当前窗口。持续的前台慢帧仍要显示，不能被当成后台暂停。 */
  reset(now?: number): void {
    this.recent.length = 0;
    this.lastSnapshot = undefined;
    this.lastFrame = now ?? 0;
    this.beginWindow(now);
  }

  private beginWindow(now?: number): void {
    this.peak = peaks();
    this.since = now;
    this.frames = this.script = this.render = this.calls = this.triangles = 0;
  }

  dispose(): void { this.element.remove(); }
}
