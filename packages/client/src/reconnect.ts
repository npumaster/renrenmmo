import { CLOSE_CLIENT_TIMEOUT, CLOSE_SERVER_FULL } from '@mmo/shared';

const RETRY_DELAYS = [1000, 2000, 4000, 8000, 12000, 16000];
const STABLE_MS = 30_000;

/** 同一浏览器的不同标签页也必须区分。只在当前页面内保存，不作为登录凭据。 */
export function newEntryId(): string {
  return Array.from(crypto.getRandomValues(new Uint8Array(16)), byte => byte.toString(16).padStart(2, '0')).join('');
}

/** 只接管已进场玩家的临时故障。认证、顶号、协议错误和策略拒绝仍由登录页处理。 */
export class Reconnect {
  private timer?: ReturnType<typeof setTimeout>;
  private attempts = 0;
  private readyAt?: number;
  private waiting = false;

  constructor(private readonly available: () => boolean, private readonly retry: () => void) {}

  get progress(): string { return `${this.attempts + 1}/${RETRY_DELAYS.length}`; }

  ready(): void {
    // 刚连上又断开不能无限重置次数。
    this.readyAt = performance.now();
  }

  schedule(code: number): boolean {
    if (![1001, 1005, 1006, 1011, 1012, CLOSE_SERVER_FULL, 1014, CLOSE_CLIENT_TIMEOUT].includes(code)) return false;
    if (this.readyAt !== undefined && performance.now() - this.readyAt >= STABLE_MS) this.attempts = 0;
    this.readyAt = undefined;
    if (this.attempts >= RETRY_DELAYS.length) return false;
    this.waiting = true;
    this.arm(RETRY_DELAYS[this.attempts]);
    return true;
  }

  availabilityChanged(): void {
    if (!this.waiting) return;
    if (!this.available()) {
      clearTimeout(this.timer);
      this.timer = undefined;
    } else if (this.timer === undefined) this.arm(250);
  }

  private arm(delay: number): void {
    if (!this.available() || this.timer !== undefined) return;
    // 同时重启时错开入场，避免同一时刻冲击网关和存档读取。
    this.timer = setTimeout(() => {
      this.timer = undefined;
      if (!this.waiting || !this.available()) return;
      this.waiting = false;
      this.attempts++;
      this.retry();
    }, delay + Math.random() * 500);
  }

  reset(): void {
    clearTimeout(this.timer);
    this.timer = undefined;
    this.waiting = false;
    this.attempts = 0;
    this.readyAt = undefined;
  }
}
