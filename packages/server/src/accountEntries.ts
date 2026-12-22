import type { ClientMsg } from '@mmo/shared';

export type EntryIntent = Pick<Extract<ClientMsg, { t: 'join' }>, 'entryId' | 'reconnect'>;

/** 已校验账号后再判断。旧设备断网时可能没收到顶号通知，不能自动抢回新连接。 */
export function canReplaceConnection(next: EntryIntent, active: EntryIntent): boolean {
  return !next.reconnect || (next.entryId !== undefined && next.entryId === active.entryId);
}

/** 大批登录时在连接池外等候，给存档和在线检查留出连接。名额直接交给队首。 */
export class EntryGate {
  private active = 0;
  private readonly waiting: (() => void)[] = [];

  constructor(private readonly limit: number, private readonly maxWaiting: number) {}

  get queued(): number { return this.waiting.length; }

  async run(task: () => Promise<void>): Promise<boolean> {
    if (this.active < this.limit) this.active++;
    else {
      if (this.waiting.length >= this.maxWaiting) return false;
      await new Promise<void>(resolve => this.waiting.push(resolve));
    }
    try {
      await task();
      return true;
    } finally {
      const next = this.waiting.shift();
      if (next) next();
      else this.active--;
    }
  }
}

/**
 * 同一账号的读取、补领和入场必须连续完成。排到当前请求时才判断在线状态，
 * 在线角色直接换连接，不能把等待数据库期间过期的背包带回世界。
 */
export class AccountEntries<Player> {
  private readonly pending = new Map<number, Promise<void>>();

  constructor(private readonly online: ReadonlyMap<number, Player>) {}

  async run(accountId: number, resume: (player: Player) => void, enterOffline: () => Promise<void>): Promise<void> {
    const enter = () => {
      const current = this.online.get(accountId);
      if (current !== undefined) return resume(current);
      return enterOffline();
    };
    const previous = this.pending.get(accountId) ?? Promise.resolve();
    // 前一个连接失败只影响自己的请求，后续连接重新检查在线状态。
    const task = previous.then(enter, enter);
    this.pending.set(accountId, task);
    try {
      await task;
    } finally {
      if (this.pending.get(accountId) === task) this.pending.delete(accountId);
    }
  }
}
