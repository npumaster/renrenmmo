import type { QualityMode } from './settings';

const WARMUP_MS = 1800;
const WINDOW_MS = 1600;
const SLOW_FRAME_MS = 38;
const DESKTOP_SLOW_FRAME_MS = 30;
const SLOW_WINDOWS = 3;
const FAST_FRAME_MS = 24;
const DESKTOP_FAST_FRAME_MS = 20;
const FAST_WINDOWS = 5;
const UPGRADE_TRIAL_MS = 10_000;
const UPGRADE_RETRY_MS = 60_000;
const SUSPENDED_MS = 3000;
// 地图第一步只降低阴影和特效预算。后续各档是绝对像素比上限，不再叠乘第二套缩放。
const TOUCH_AUTO = [2.5, 2.5, 2, 1.5] as const;
const DESKTOP_AUTO = [2, 2, 1.5, 1.25, 1] as const;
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
  private readonly retryAfter = Array<number>(Math.max(TOUCH_AUTO.length, DESKTOP_AUTO.length)).fill(0);
  private mode: QualityMode = 'auto';

  constructor(private readonly target: 'scene' | 'preview' = 'scene') {}

  get lowDetail(): boolean {
    return this.level > 0;
  }

  get selected(): QualityMode { return this.mode; }

  get ultra(): boolean { return this.mode === 'ultra'; }

  pixelRatio(dpr: number): number {
    const touch = touchScreen();
    if (this.ultra) {
      const ratio = Math.min(dpr, 4);
      return !touch && this.target === 'preview' ? Math.max(1.5, ratio) : ratio;
    }
    if (touch) {
      if (this.mode === 'high') return Math.min(dpr, 3);
      if (this.mode === 'low') return Math.min(dpr, 1.5);
      return Math.min(dpr, TOUCH_AUTO[Math.min(this.level, TOUCH_AUTO.length - 1)]);
    }
    if (this.target === 'preview') {
      return this.lowDetail ? Math.min(dpr, 1.25) : Math.max(1.5, Math.min(dpr, 2));
    }
    if (this.mode === 'low') return Math.min(dpr, 1.25) * .76;
    return Math.min(dpr, DESKTOP_AUTO[this.level]);
  }

  /** 触屏自动档控制贴图显存，手动精细或超清可以开启。 */
  detailedSurfaces(touch = touchScreen()): boolean {
    return !this.lowDetail && (!touch || this.mode === 'high' || this.ultra);
  }

  /** 仅切换模式时重置采样，调整音量等设置不能重置自动档。 */
  setMode(mode: QualityMode): boolean {
    if (this.mode === mode) return false;
    this.mode = mode;
    this.last = -Infinity;
    this.retryAfter.fill(0);
    this.level = mode === 'low' ? 1 : 0;
    return true;
  }

  private nextLevel(direction: 1 | -1, touch: boolean): number {
    if (!touch && this.target === 'preview') return direction > 0 ? 1 : 0;
    const caps = touch ? TOUCH_AUTO : DESKTOP_AUTO;
    const dpr = typeof window === 'undefined' ? 1 : window.devicePixelRatio;
    const current = Math.min(dpr, caps[Math.min(this.level, caps.length - 1)]);
    for (let next = this.level + direction; next >= 0 && next < caps.length; next += direction) {
      const ratio = Math.min(dpr, caps[next]);
      // 设备上限可能使好几档等效。升降都只用其中第一档，让失败重试始终对应同一预算。
      if (next > (this.target === 'scene' ? 1 : 0) && ratio === Math.min(dpr, caps[next - 1])) continue;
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
    const touch = touchScreen();
    const desktopScene = !touch && this.target === 'scene';
    this.slow = average > (desktopScene ? DESKTOP_SLOW_FRAME_MS : SLOW_FRAME_MS) ? this.slow + 1 : 0;
    this.fast = this.level > 0 && average < (desktopScene ? DESKTOP_FAST_FRAME_MS : FAST_FRAME_MS) ? this.fast + 1 : 0;
    this.frames = 0;
    this.windowStart = now;
    if (this.slow < SLOW_WINDOWS && this.fast < FAST_WINDOWS) return false;
    const next = this.nextLevel(this.slow >= SLOW_WINDOWS ? 1 : -1, touch);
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
