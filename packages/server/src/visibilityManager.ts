import { MAX_VISIBLE_PLAYERS } from '@mmo/shared';
import type { EntityInfo, ServerMsg } from '@mmo/shared';
import type { AoiGrid, CellChange } from './aoi';
import type { Duels } from './duels';
import type { Character, Drop, Entity, Monster, Player } from './entity';
import { info } from './entityProjection';
import type { WorldProfile } from './metrics';

/** 权威侧唯一维护空间索引、玩家名单及其反向观察者的入口。 */
export class VisibilityManager {
  private readonly nearby: Player[] = [];
  /** 与 AOI 同步进出格，避免密集怪群每次索敌、闲逛都扫描其他怪物和掉落。 */
  private readonly playersByCell: Set<Player>[] = [];
  /** 以每格为中心的九宫格内玩家总数，包含观察者本人。 */
  private readonly nearbyCounts: Uint32Array;
  // 玩家满员后仍须接收怪物和掉落，但无需为远处每个跨格玩家尝试占位。
  private readonly openViews: Set<Player>[] = [];
  private readonly nonPlayers: Set<Monster | Drop>[] = [];

  constructor(readonly aoi: AoiGrid, private readonly players: ReadonlyMap<number, Player>,
    private readonly entities: ReadonlyMap<number, Entity>, readonly duels: Pick<Duels, 'opponentId'>,
    private readonly profile?: WorldProfile) {
    this.nearbyCounts = new Uint32Array(aoi.cols * aoi.cols);
  }

  playersIn(cell: number): ReadonlySet<Player> | undefined { return this.playersByCell[cell]; }
  nonPlayersIn(cell: number): ReadonlySet<Monster | Drop> | undefined { return this.nonPlayers[cell]; }

  near(p: Player, other: Character): boolean {
    const cell = this.aoi.cellOf(p.id), target = this.aoi.cellOf(other.id);
    return cell !== undefined && target !== undefined && this.aoi.neighbors(cell).includes(target);
  }

  changeView(p: Player, e: Entity, enter: boolean): boolean {
    if (!this.canSee(p, e)) return false;
    if (e.kind === 'player' && p !== e) {
      if (enter) {
        if (p.visiblePlayers.size >= MAX_VISIBLE_PLAYERS || p.visiblePlayers.has(e.id)) return false;
        p.visiblePlayers.add(e.id);
        e.observers.add(p);
        // 上限外只留一个溢出标记，慢帧期间不能无限积累进场记录。
        if (p.pendingEntries && p.pendingEntries.length <= MAX_VISIBLE_PLAYERS) p.pendingEntries.push(e.id);
        if (p.visiblePlayers.size === MAX_VISIBLE_PLAYERS) this.openViews[this.aoi.cellOf(p.id)!].delete(p);
      } else {
        if (!p.visiblePlayers.delete(e.id)) return false;
        e.observers.delete(p);
        if (p.visiblePlayers.size === MAX_VISIBLE_PLAYERS - 1) this.openViews[this.aoi.cellOf(p.id)!].add(p);
      }
    }
    if (e.kind === 'player') p.viewRevision++;
    else if (e.kind === 'monster') p.monstersChanged = true;
    return true;
  }

  canSee(p: Player, e: Entity): boolean {
    return e.kind !== 'drop' || !e.persistent?.ownerOnly || e.persistent.ownerId === p.characterId;
  }

  pinPlayer(p: Player, other: Player): void {
    if (p === other || p.visiblePlayers.has(other.id) || !this.near(p, other)) return;
    if (p.visiblePlayers.size >= MAX_VISIBLE_PLAYERS) {
      let farthest = 0, distance = -1;
      for (const id of p.visiblePlayers) {
        if (id === p.targetId || id === p.lastAttacker || id === this.duels.opponentId(p.id)) continue;
        const a = this.players.get(id)!;
        const d = (a.x - p.x) ** 2 + (a.z - p.z) ** 2;
        if (d > distance) { distance = d; farthest = id; }
      }
      if (farthest) {
        this.changeView(p, this.players.get(farthest)!, false);
        p.conn.send({ t: 'leave', ids: [farthest] });
      }
    }
    if (this.changeView(p, other, true)) p.conn.send({ t: 'enter', entities: [info(other)] });
  }

  playersNear(m: Monster): readonly Player[] {
    const out = this.nearby;
    out.length = 0;
    if (!this.players.size) return out;
    const cell = this.aoi.cellOf(m.id);
    if (cell === undefined) return out;
    for (const c of this.aoi.neighbors(cell)) {
      const players = this.playersByCell[c];
      if (players?.size) for (const p of players) if (!p.dead) out.push(p);
    }
    return out;
  }

  /** 把实体放进 AOI：周围的玩家收到它的 enter；它自己是玩家的话，收到视野内所有实体（包括自己）。 */
  addToView(e: Entity): void {
    const cell = this.aoi.add(e.id, e.x, e.z);
    if (e.kind === 'player') {
      (this.playersByCell[cell] ??= new Set()).add(e);
      for (const c of this.aoi.neighbors(cell)) this.nearbyCounts[c]++;
      (this.openViews[cell] ??= new Set()).add(e);
    } else (this.nonPlayers[cell] ??= new Set()).add(e);
    // 只为有归属限制的掉落按观察者标记资格，普通掉落和角色仍共用消息。
    const personal = e.kind === 'drop' && (e.reservedFor || e.partyEligibleIds || e.persistent);
    const selfEnter: ServerMsg | null = personal ? null : { t: 'enter', entities: [info(e)] };
    const visible: EntityInfo[] = [];
    for (const c of this.aoi.neighbors(cell)) {
      for (const otherId of this.aoi.idsIn(c)) {
        const other = this.entities.get(otherId) as Entity;
        if (e.kind === 'player' && this.changeView(e, other, true)) visible.push(info(other, e));
        if (other !== e && other.kind === 'player' && this.changeView(other, e, true))
          other.conn.send(selfEnter ?? { t: 'enter', entities: [info(e, other)] });
      }
    }
    if (e.kind === 'player') e.conn.send({ t: 'enter', entities: visible });
  }

  /**
   * 把实体移出 AOI：周围的玩家收到它的 leave。
   * notifySelf 为 true 时（复活前），它自己也收到 leave，忘掉原来视野里的所有实体。
   */
  removeFromView(e: Entity, notifySelf: boolean): void {
    const cell = this.aoi.remove(e.id);
    if (cell === undefined) return;
    const msg: ServerMsg = { t: 'leave', ids: [e.id] };
    if (e.kind === 'player') {
      this.playersByCell[cell].delete(e);
      for (const c of this.aoi.neighbors(cell)) this.nearbyCounts[c]--;
      this.openViews[cell].delete(e);
      for (const observer of e.observers) {
        this.changeView(observer, e, false);
        observer.conn.send(msg);
      }
      const seen = notifySelf ? [...e.visiblePlayers] : [];
      for (const id of e.visiblePlayers) this.players.get(id)?.observers.delete(e);
      if (notifySelf) for (const c of this.aoi.neighbors(cell)) {
        for (const id of this.aoi.idsIn(c)) if (!this.players.has(id)) seen.push(id);
      }
      e.visiblePlayers.clear();
      // 复活会一次清空整张名单，人数差不再等于逐项进出次数。旧帧必须完整重建。
      e.sampledViewSize = undefined;
      e.viewReset ??= 'respawn';
      e.viewRevision++;
      e.lastFrame = 0;
      if (seen.length) e.conn.send({ t: 'leave', ids: seen });
      return;
    }
    this.nonPlayers[cell].delete(e);
    for (const c of this.aoi.neighbors(cell)) {
      const players = this.playersByCell[c];
      if (players?.size) for (const other of players) if (this.changeView(other, e, false)) other.conn.send(msg);
    }
  }

  /** 实体移动之后更新 AOI，跨格时通知视野的变化。 */
  afterMove(e: Character): void {
    const at = this.profile?.cellLookup.start() ?? -1;
    const change = this.aoi.move(e.id, e.x, e.z);
    this.profile?.cellLookup.finish(at);
    if (change) {
      const crossAt = e.kind === 'player' ? this.profile?.crossCell.start() : undefined;
      if (e.kind === 'player') {
        this.playersByCell[change.from].delete(e);
        (this.playersByCell[change.to] ??= new Set()).add(e);
        // 邻接关系对称，重叠部分的玩家总数不变。
        for (const c of change.left) this.nearbyCounts[c]--;
        for (const c of change.entered) this.nearbyCounts[c]++;
        const open = this.openViews[change.to] ??= new Set();
        if (this.openViews[change.from].delete(e)) open.add(e);
        e.viewReset ??= 'crossCell';
        e.viewRevision++;
      } else {
        this.nonPlayers[change.from].delete(e);
        (this.nonPlayers[change.to] ??= new Set()).add(e);
      }
      this.onCellChange(e, change);
      if (crossAt !== undefined) this.profile!.crossCell.finish(crossAt);
    }
  }

  private crowded(cell: number): boolean {
    return this.nearbyCounts[cell] > MAX_VISIBLE_PLAYERS + 1;
  }

  /** 实体跨格后，和新进入、离开视野的实体互相通知。 */
  private onCellChange(e: Character, change: CellChange): void {
    if (change.left.length > 0) {
      let selfLeave: ServerMsg | undefined;
      if (e.kind === 'player') {
        let left: number[] | undefined;
        let hasPlayers = false;
        for (const c of change.left) {
          if (this.playersByCell[c]?.size) hasPlayers = true;
          const others = this.nonPlayers[c];
          if (others?.size) for (const other of others) if (this.changeView(e, other, false)) (left ??= []).push(other.id);
        }
        // 外沿无人时两张名单均不可能缩小；否则仍要分别处理非对称的可见关系。
        if (hasPlayers) {
          for (const id of e.visiblePlayers) {
            if (change.left.includes(this.aoi.cellOf(id)!) && this.changeView(e, this.players.get(id)!, false)) (left ??= []).push(id);
          }
          for (const other of e.observers) {
            if (change.left.includes(this.aoi.cellOf(other.id)!) && this.changeView(other, e, false))
              other.conn.send(selfLeave ??= { t: 'leave', ids: [e.id] });
          }
        }
        if (left) e.conn.send({ t: 'leave', ids: left });
      } else {
        for (const c of change.left) {
          const players = this.playersByCell[c];
          if (players?.size) for (const other of players) if (this.changeView(other, e, false))
            other.conn.send(selfLeave ??= { t: 'leave', ids: [e.id] });
        }
      }
    }
    // 先扣除离场者。名单清空时从整个新九宫格补首批，包括两次视野重叠的格子。
    // 拥挤区仍有邻居时，空位交给最近邻排名，避免远端玩家反复进出。
    let entered: EntityInfo[] | undefined;
    if (e.kind === 'player' && (!e.visiblePlayers.size || !this.crowded(change.to))) {
      const cells = e.visiblePlayers.size ? change.entered : this.aoi.neighbors(change.to);
      for (const c of cells) {
        const players = this.playersByCell[c];
        if (players?.size) for (const other of players) {
          if (e.visiblePlayers.size >= MAX_VISIBLE_PLAYERS) break;
          if (other !== e && this.changeView(e, other, true)) (entered ??= []).push(info(other, e));
        }
      }
    }
    let selfEnter: ServerMsg | undefined;
    for (const c of change.entered) {
      if (e.kind === 'player') {
        const others = this.nonPlayers[c];
        if (others?.size) for (const other of others) if (this.changeView(e, other, true)) (entered ??= []).push(info(other, e));
      }
      const observers = e.kind === 'player' ? this.openViews[c] : this.playersByCell[c];
      if (e.kind === 'player' && observers?.size && this.crowded(c)) continue;
      if (observers?.size) for (const other of observers) {
        if (this.changeView(other, e, true)) other.conn.send(selfEnter ??= { t: 'enter', entities: [info(e)] });
      }
    }
    if (e.kind === 'player' && entered) e.conn.send({ t: 'enter', entities: entered });
  }
}
