import { compactSnapshotPlayers, decodeSnapshot, encodeSnapshot, patchSnapshotPlayer, snapshotByteLength, writeSnapshot,
  MAX_VISIBLE_PLAYERS, REGEN_DELAY_MS, SNAPSHOT_KEYFRAME_MS } from '@mmo/shared';
import type { EntityInfo, ServerMsg, SnapEntity } from '@mmo/shared';
import type { Character, Entity, Player } from './entity';
import { info, snapshot } from './entityProjection';
import { Durations, type WorldProfile } from './metrics';
import { readViewChanges, snapshotChanged, type SyncBatch } from './snapshots';
import type { VisibilityManager } from './visibilityManager';

const SLOT_COUNT = 8192;

/** 在权威线程校验异步结果，提交可靠进出和快照后才确认该连接的基线。 */
export class ReplicationService {
  private readonly selectedAt = new Uint32Array(SLOT_COUNT);
  private readonly matched = new Uint8Array(MAX_VISIBLE_PLAYERS);
  readonly syncDelivery = new Durations();
  readonly syncStats = { busyFrames: 0, coalescedFrames: 0, repairedFrames: 0, sentRepairedFrames: 0, monsterRepairs: 0, peakOthers: 0,
    preparedViews: 0, appliedViews: 0, patchedEntries: 0, pendingRepairs: 0, unconfirmedBases: 0, earlyConfirmed: 0,
    gatewayCatchups: 0, unpostedSnapshots: 0,
    revisionRepairs: 0, partialRepairs: 0, membershipRepairs: 0, invalidAdditions: 0, pinnedRepairs: 0,
    revisionCauses: { reconnect: 0, respawn: 0, crossCell: 0, keyframe: 0, mixed: 0, incoming: 0 } };

  constructor(private readonly players: ReadonlyMap<number, Player>, private readonly entities: ReadonlyMap<number, Entity>,
    private readonly view: VisibilityManager, private readonly clock: () => number, private readonly profile?: WorldProfile) {}

  /** 按可靠名单顺序找离场者，同时标记候选中已在场的人。两张表只供当前观察者同步复核。 */
  private compareView(visible: ReadonlySet<number>, ids: Uint32Array, first: number, count: number): number[] | undefined {
    const at = this.selectedAt, end = first + count;
    for (let i = first; i < end; i++) at[ids[i] & (SLOT_COUNT - 1)] = i;
    this.matched.fill(0, 0, count);
    let left: number[] | undefined;
    for (const id of visible) {
      // 表里可能是旧下标。当前区间外一定未选中，区间内还要核对完整编号。
      let i = at[id & (SLOT_COUNT - 1)];
      if (i >= first && i < end && ids[i] !== id) {
        // 同槽覆盖时只回查本人这一段，避免误用同片其他人的名单。
        i = first + ids.subarray(first, end).indexOf(id);
      }
      if (i >= first && i < end) this.matched[i - first] = 1;
      else (left ??= []).push(id);
    }
    return left;
  }

  /** 返回本片是否使用过异步网关，供组内最后一片决定补采时机。 */
  deliver(batch: SyncBatch, refresh: Set<number>, sampled?: ReadonlyMap<number, SnapEntity>): boolean {
    const started = performance.now();
    let asyncDelivery = false;
    const current = new Map<number, SnapEntity>(), monsters = new Map<number, SnapEntity[]>();
    const tails = new Map<number, Uint8Array>();
    const read = (id: number) => {
      let s = current.get(id);
      if (!s) { s = snapshot(this.entities.get(id) as Character); current.set(id, s); }
      return s;
    };
    const entities: SnapEntity[] = [];
    const additions: Player[] = [];
    const replacements = new Map<number, SnapEntity>();
    let packet: DataView | undefined;
    // 只在本次同步调用内复用公开玩家造型。不能跨模拟步缓存，掉落资格也不能共享。
    const entries = new Map<number, Extract<ServerMsg, { t: 'enter' }>>();
    const profile = this.profile;
    for (const r of batch.recipients) {
      const p = this.players.get(r.id);
      if (!p || p.disconnectedUntil !== null) continue;
      const reviewAt = profile?.review.start() ?? -1;
      let bytes = batch.bytes.subarray(r.offset, r.offset + r.length);
      // 线程计算期间可能复活、跨格或顶号。修复这一个连接，禁止旧帧复活已离场的实体。
      let playerBytes = r.playerBytes;
      let stale = r.revision !== p.viewRevision;
      const changes = stale ? undefined : readViewChanges(batch.ids, r);
      if (r.changeSize !== undefined) this.syncStats.preparedViews++;
      // 每次进出都令版本加一，换人、跨格或重连都不可能满足等式。
      const change = p.visiblePlayers.size - (p.sampledViewSize ?? p.visiblePlayers.size);
      const arrivals = p.pendingEntries;
      p.pendingEntries = undefined;
      // 纯离场允许重选名单。混合进出或重选时有新人，沿用当前可靠名单，不能应用过时的排名。
      const oneWay = !p.viewReset && (r.keep || change < 0) && Math.abs(change) === p.viewRevision - r.revision;
      const preserve = stale && !oneWay && r.canPreserve && !p.viewReset && !!arrivals && arrivals.length <= MAX_VISIBLE_PLAYERS;
      const partial = stale && (oneWay || preserve);
      if (partial) stale = false;
      if (stale) {
        this.syncStats.revisionRepairs++;
        this.syncStats.revisionCauses[p.viewReset ?? (change === p.viewRevision - r.revision ? 'incoming' : 'mixed')]++;
      }
      additions.length = 0;
      let left: number[] | undefined;
      if (!stale && !r.keep && !preserve) {
        const ids = changes ? changes.enter : batch.ids;
        const first = changes ? 0 : r.first, end = changes ? ids.length : first + r.count;
        if (!changes) left = this.compareView(p.visiblePlayers, ids, first, r.count);
        else if (changes.leave.length) left = Array.from(changes.leave);
        for (let i = first; i < end; i++) {
          if (!changes && this.matched[i - first]) continue;
          const id = ids[i];
          const other = this.players.get(id);
          if (!other || other.enteredWorldAt > batch.time || !this.view.near(p, other)) {
            if (partial) continue;
            stale = true;
            this.syncStats.invalidAdditions++;
            break;
          }
          additions.push(other);
        }
      }
      profile?.review.finish(reviewAt);
      const membershipAt = profile?.membership.start() ?? -1;
      if (!stale && (preserve || left)) {
        const selected = batch.ids.subarray(r.first, r.first + r.count);
        // keep 省略了原名单，只能保证没有重新进场的老成员仍在采样中。
        const excludesPin = (id: number) => p.visiblePlayers.has(id) &&
          (r.keep ? arrivals!.includes(id) : !selected.includes(id));
        stale = excludesPin(p.targetId) || excludesPin(this.view.duels.opponentId(p.id)) ||
          (this.clock() - p.attackedAt < REGEN_DELAY_MS && excludesPin(p.lastAttacker));
        if (stale) this.syncStats.pinnedRepairs++;
        if (!stale && left) {
          for (const id of left) this.view.changeView(p, this.players.get(id)!, false);
          p.conn.send({ t: 'leave', ids: left });
        }
      }
      if (!stale && changes) this.syncStats.appliedViews++;
      if (replacements.size) replacements.clear();
      if (!stale && preserve) {
        this.syncStats.membershipRepairs++;
        for (const id of arrivals) if (p.visiblePlayers.has(id)) {
          // 同一编号可在采样后重新进场。即使回到旧采样值，也要覆盖中间发出的 enter。
          replacements.set(id, read(id));
          refresh.add(id);
        }
      }
      if (!stale && additions.length) {
        const entered: EntityInfo[] | undefined = additions.length > 1 ? [] : undefined;
        let data: DataView | undefined;
        for (let i = 0; i < additions.length; i++) {
          const other = additions[i];
          this.view.changeView(p, other, true);
          let entry = entries.get(other.id);
          if (!entry) {
            entry = { t: 'enter', entities: [info(other)] };
            entries.set(other.id, entry);
          }
          if (entered) entered.push(entry.entities[0]);
          else p.conn.send(entry);
          // 同一编号可能在采样后离开又返回。旧坐标、血量不能覆盖刚发出的 enter。
          if (sampled && snapshotChanged(sampled.get(other.id), read(other.id))) {
            refresh.add(other.id);
            const at = changes?.offsets[i];
            if (at === 0) continue;
            const latest = read(other.id);
            if (at !== undefined && patchSnapshotPlayer(data ??= new DataView(bytes.buffer, bytes.byteOffset, playerBytes), at, latest)) {
              this.syncStats.patchedEntries++;
            } else replacements.set(other.id, latest);
          }
        }
        if (entered) p.conn.send({ t: 'enter', entities: entered });
      }
      profile?.membership.finish(membershipAt);
      const repairAt = profile?.repair.start() ?? -1;
      const trim = !stale && partial && (preserve || change < 0);
      if (trim || replacements.size) {
        playerBytes = compactSnapshotPlayers(bytes, r.playerBytes, trim ? p.visiblePlayers : undefined,
          replacements.size ? replacements : undefined);
        bytes = bytes.subarray(0, playerBytes + r.length - r.playerBytes);
      }
      if (!stale && partial) this.syncStats.partialRepairs++;
      if (stale || p.monstersChanged) {
        const cell = this.view.aoi.cellOf(p.id)!;
        let nearby = monsters.get(cell);
        if (!nearby) {
          nearby = [];
          for (const c of this.view.aoi.neighbors(cell)) {
            const others = this.view.nonPlayersIn(c);
            if (others?.size) for (const m of others) if (m.kind === 'monster' && m.inWorld) nearby.push(read(m.id));
          }
          monsters.set(cell, nearby);
        }
        if (stale) {
          entities.length = 0;
          entities.push(read(p.id), ...nearby);
          for (const id of p.visiblePlayers) entities.push(read(id));
          const frame = { seq: batch.seq, base: 0, time: this.clock(), entities };
          const length = snapshotByteLength(entities.length);
          // 网关可能仍引用同片其他人的缓冲，不能借用下一段的空间。
          if (length <= bytes.byteLength) {
            packet ??= new DataView(batch.bytes.buffer, batch.bytes.byteOffset, batch.bytes.byteLength);
            writeSnapshot(packet, r.offset, frame);
            if (length < bytes.byteLength) bytes = bytes.subarray(0, length);
          } else bytes = encodeSnapshot(frame);
          this.syncStats.repairedFrames++;
        } else {
          // 只有怪物进出时，保留后台算好的玩家段。下一轮再全发怪物，对齐线程采样的增量基线。
          let tail = tails.get(cell);
          if (!tail) {
            tail = encodeSnapshot({ seq: batch.seq, base: 0, time: batch.time, entities: nearby }).subarray(snapshotByteLength(0));
            tails.set(cell, tail);
          }
          const length = playerBytes + tail.length;
          if (length > bytes.length) {
            const next = new Uint8Array(length);
            next.set(bytes.subarray(0, playerBytes));
            bytes = next;
          } else bytes = bytes.subarray(0, length);
          bytes.set(tail, playerBytes);
          this.syncStats.monsterRepairs++;
        }
      }
      profile?.repair.finish(repairAt);
      this.syncStats.peakOthers = Math.max(this.syncStats.peakOthers, p.visiblePlayers.size);
      const revision = partial ? -1 : p.viewRevision;
      const seq = stale ? 0 : batch.seq;
      if (p.conn.sendSnapshotAsync) {
        asyncDelivery = true;
        const conn = p.conn, time = batch.time;
        p.lastFrame = 0;
        if (stale) this.syncStats.pendingRepairs++;
        const complete = (sent: boolean, baselineOnly = false) => {
          // 采样提前得知写入结果时，只恢复基线。修复计数须和网关实际吞吐在同一个回执结算。
          if (stale && !baselineOnly) {
            this.syncStats.pendingRepairs--;
            if (sent) this.syncStats.sentRepairedFrames++;
          }
          if (p.pendingSnapshot !== complete || p.conn !== conn) return;
          p.pendingSnapshot = undefined;
          if (sent && !p.viewReset) this.confirm(p, seq, revision, time);
        };
        p.pendingSnapshot = complete;
        p.conn.sendSnapshotAsync(bytes, complete);
        continue;
      }
      if (p.conn.sendSnapshot) {
        if (!p.conn.sendSnapshot(bytes)) { p.lastFrame = 0; continue; }
        if (stale) this.syncStats.sentRepairedFrames++;
      } else {
        const frame = decodeSnapshot(bytes)!;
        p.conn.send({ t: 'snap', time: frame.time, entities: frame.entities });
      }
      this.confirm(p, seq, revision, batch.time);
    }
    this.syncDelivery.add(performance.now() - started);
    return asyncDelivery;
  }

  private confirm(p: Player, seq: number, revision: number, time: number): void {
    p.lastFrame = seq;
    // 局部修复后线程仍持有采样时的名单，下一帧必须再核对一次。
    p.sentViewRevision = revision;
    if (time >= p.nextKeyframe) {
      const offset = (p.id * 97) % SNAPSHOT_KEYFRAME_MS;
      p.nextKeyframe = (Math.floor((time - offset) / SNAPSHOT_KEYFRAME_MS) + 1) * SNAPSHOT_KEYFRAME_MS + offset;
    }
  }
}
