import type { ServerMsg } from '@mmo/shared';
import type { Player } from './entity';
import type { VisibilityManager } from './visibilityManager';

/** 广播只读已生效的视野；命中不能向尚未见过攻击者的连接泄露编号。 */
export class MessageDispatcher {
  constructor(private readonly players: ReadonlyMap<number, Player>, private readonly view: VisibilityManager) {}

  /** 把消息发给能看到实体 id 的所有玩家（它自己是玩家的话也包括在内）。 */
  broadcastNear(id: number, msg: ServerMsg): void {
    const cell = this.view.aoi.cellOf(id);
    if (cell === undefined) return;
    const player = this.players.get(id);
    if (player) {
      if (msg.t !== 'hit' || this.knowsPlayer(player, msg.from)) player.conn.send(msg);
      for (const observer of player.observers) {
        if (msg.t !== 'hit' || this.knowsPlayer(observer, msg.from)) observer.conn.send(msg);
      }
      return;
    }
    for (const c of this.view.aoi.neighbors(cell)) {
      const observers = this.view.playersIn(c);
      if (!observers?.size) continue;
      for (const observer of observers) {
        if (msg.t === 'hit' && !this.knowsPlayer(observer, msg.from)) continue;
        observer.conn.send(msg);
      }
    }
  }

  broadcastAll(msg: ServerMsg): number {
    let sent = 0;
    for (const p of this.players.values()) {
      if (p.disconnectedUntil !== null || p.conn.canSend?.() === false) continue;
      p.conn.send(msg);
      sent++;
    }
    return sent;
  }

  private knowsPlayer(p: Player, id: number): boolean {
    return p.id === id || !this.players.has(id) || p.visiblePlayers.has(id);
  }
}
