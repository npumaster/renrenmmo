import type { QualityMode } from './settings';

const WARMUP_MS = 1800;
const WINDOW_MS = 1600;
const SLOW_FRAME_MS = 38;
const SLOW_WINDOWS = 3;
const FAST_FRAME_MS = 24;
const FAST_WINDOWS = 5;
const UPGRADE_TRIAL_MS = 10_000;
const UPGRADE_RETRY_MS = 60_000;
const SUSPENDED_MS = 3000;
// 地图第一步只降低阴影和特效预算，后续才降低画布分辨率。
const TOUCH_AUTO = [2.5, 2.5, 2, 1.5] as const;
const LAST = TOUCH_AUTO.length - 1;
const touchScreen = () => typeof matchMedia === 'function' && matchMedia('(pointer: coarse)').matches;

/** 地图和人物预览各自采样。恢复的帧率要求更高、等待更久，避免反复升降。 */
export class RenderQuality {
  private last = -Infinity;
  private started = 0;
  private windowStart = 0;
  private frames = 0;
  private slow = 0;
  private fast = 0;
  private level = 0;
  private upgradedAt = -Infinity;
  private readonly retryAfter = TOUCH_AUTO.map(() => 0);
  private mode: QualityMode = 'auto';

  constructor(private readonly target: 'scene' | 'preview' = 'scene') {}

  get lowDetail(): boolean {
    return this.level > 0;
  }

  pixelRatio(dpr: number): number {
    if (touchScreen()) return Math.min(dpr, this.mode === 'high' ? 3 : TOUCH_AUTO[this.level]);
    if (this.target === 'preview') {
      return this.lowDetail ? Math.min(dpr, 1.25) : Math.max(1.5, Math.min(dpr, 2));
    }
    return this.lowDetail ? Math.min(dpr, 1.25) * .76 : Math.min(dpr, 2);
  }

  /** 触屏自动档先控制贴图显存；仍然可以在设置中主动选择精细。 */
  detailedSurfaces(touch = touchScreen()): boolean {
    return !this.lowDetail && (!touch || this.mode === 'high');
  }

  /** 仅切换模式时重置采样，调整音量等设置不能重置自动档。 */
  setMode(mode: QualityMode): boolean {
    if (this.mode === mode) return false;
    this.mode = mode;
    this.last = -Infinity;
    this.retryAfter.fill(0);
    this.level = mode === 'low' ? LAST : 0;
    return true;
  }

  private nextLevel(direction: 1 | -1): number {
    if (!touchScreen()) return direction > 0 ? LAST : 0;
    const dpr = window.devicePixelRatio;
    const current = Math.min(dpr, TOUCH_AUTO[this.level]);
    for (let next = this.level + direction; next >= 0 && next <= LAST; next += direction) {
      const ratio = Math.min(dpr, TOUCH_AUTO[next]);
      // 触屏预览已用轻量灯光。恢复到设备可用的最高分辨率时直接回到初始档。
      if (this.target === 'preview' && next > 0 && ratio === Math.min(dpr, TOUCH_AUTO[0])) continue;
      const effectsChanged = this.target === 'scene' && (next === 0 || this.level === 0);
      if (!effectsChanged && current === ratio) continue;
      return next;
    }
    return this.level;
  }

  /** 仅在预算发生变化时通知渲染器。 */
  update(now: number, visible: boolean): boolean {
    if (this.mode !== 'auto') return false;
    const gap = now - this.last;
    this.last = visible ? now : -Infinity;
    if (!visible || gap > SUSPENDED_MS) {
      this.started = this.windowStart = now;
      this.frames = this.slow = this.fast = 0;
      this.upgradedAt = -Infinity;
      return false;
    }
    if (now - this.started < WARMUP_MS) {
      this.windowStart = now;
      return false;
    }
    this.frames++;
    const elapsed = now - this.windowStart;
    if (elapsed < WINDOW_MS) return false;
    const average = elapsed / this.frames;
    this.slow = this.level < LAST && average > SLOW_FRAME_MS ? this.slow + 1 : 0;
    this.fast = this.level > 0 && average < FAST_FRAME_MS ? this.fast + 1 : 0;
    this.frames = 0;
    this.windowStart = now;
    if (this.slow < SLOW_WINDOWS && this.fast < FAST_WINDOWS) return false;
    const next = this.nextLevel(this.slow >= SLOW_WINDOWS ? 1 : -1);
    this.slow = this.fast = 0;
    if (next === this.level) return false;
    if (next < this.level) {
      if (now < this.retryAfter[next]) return false;
      this.upgradedAt = now;
    } else {
      // 降档后帧率变好不代表能承受上一档。短时间内退回时，只延后重试刚才的档位。
      if (now - this.upgradedAt < UPGRADE_TRIAL_MS) this.retryAfter[this.level] = now + UPGRADE_RETRY_MS;
      this.upgradedAt = -Infinity;
    }
    this.level = next;
    return true;
  }
}
