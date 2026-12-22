import { CLOSE_ACCOUNT_DISABLED, CLOSE_AUTH_FAILED, CLOSE_CLIENT_TIMEOUT, CLOSE_MAP_MISMATCH, CLOSE_PASSWORD_CHANGED,
  CLOSE_PASSWORD_UNCERTAIN, CLOSE_REPLACED, CLOSE_SERVER_FULL } from '@mmo/shared';

const MESSAGES_PER_SECOND = 30;
const BURST = 40;
const STALLED_MS = 1500;
const CATCH_UP_MS = 1000;
const MAX_CATCH_UP = 120;

/** 暂停收包后只在一秒内保留攒下的额度。连接刚建立和正常连续输入仍受原突发上限约束。 */
export class SocketPolicy {
  cause?: string;
  private tokens = BURST;
  private last?: number;
  private catchUpUntil = 0;
  private unanswered = 0;

  allow(now: number): boolean {
    const elapsed = this.last === undefined ? 0 : now - this.last;
    this.last = now;
    if (elapsed >= STALLED_MS) this.catchUpUntil = now + CATCH_UP_MS;
    const cap = now < this.catchUpUntil ? MAX_CATCH_UP : BURST;
    this.tokens = Math.min(cap, this.tokens + elapsed * MESSAGES_PER_SECOND / 1000);
    if (this.tokens < 1) return false;
    this.tokens--;
    return true;
  }

  /** 协议 pong 或通过解码的游戏 ping 都说明对端仍在发包。 */
  alive(): void { this.unanswered = 0; }

  /** 连续两次探测都没有回应，第三轮才清理连接。 */
  shouldPing(): boolean { return this.unanswered++ < 2; }
}

export function serverCloseReason(code: number, reason: string): string {
  switch (code) {
    case CLOSE_AUTH_FAILED: return 'auth_failed';
    case CLOSE_REPLACED: return 'replaced';
    case CLOSE_ACCOUNT_DISABLED: return 'account_disabled';
    case CLOSE_PASSWORD_CHANGED: return 'password_changed';
    case CLOSE_PASSWORD_UNCERTAIN: return 'password_uncertain';
    case CLOSE_MAP_MISMATCH: return 'version_mismatch';
    case CLOSE_SERVER_FULL: return reason === 'overload' ? 'overload' : 'server_full';
    case 1011: return 'storage_unavailable';
    case 1012: return 'state_conflict';
    default: return 'server_close';
  }
}

/** 只记录服务端给出的分类。客户端传来的关闭文案、账号和令牌均不写入日志。 */
export class DisconnectLog {
  private readonly counts = new Map<string, number>();

  record(code: number, cause?: string): void {
    const reason = cause ?? (code === 1000 || code === 1001 || code === 1005 ? 'client_close' :
      code === 1006 ? 'transport' : code === CLOSE_CLIENT_TIMEOUT ? 'client_timeout' : 'peer_close');
    const key = `code=${code} reason=${reason}`;
    this.counts.set(key, (this.counts.get(key) ?? 0) + 1);
  }

  flush(): void {
    for (const [key, count] of this.counts) console.info(`[ws] 断开 ${key} count=${count}`);
    this.counts.clear();
  }
}
