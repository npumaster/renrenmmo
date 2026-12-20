import { REGEN_DELAY_MS, SNAPSHOT_EVERY_TICKS } from '@mmo/shared';
import type { SnapEntity } from '@mmo/shared';
import type { WorldCompute } from './compute';
import type { Monster, Player } from './entity';
import { snapshot } from './entityProjection';
import { Durations } from './metrics';
import type { ReplicationService } from './replicationService';
import { SnapshotPlanner, type SyncActor } from './snapshots';
import { RosterBuffer } from './syncFrame';
import type { VisibilityManager } from './visibilityManager';

/** 只在模拟步完成后采样。忙时只保留一次需求，不能积压旧的世界。 */
export class SnapshotPublisher {
  // 每组只处理固定观察者；单线程回退也不能借用另一组的增量基线。
  private readonly syncGroups = Array.from({ length: 2 }, () => ({
    planner: new SnapshotPlanner(), seq: 0, pending: false, refresh: new Set<number>(),
    rosters: new RosterBuffer(), inFlight: false, reset: false,
  }));
  readonly syncWait = new Durations();
  private readonly deltaRepair = process.env.SYNC_DELTA_REPAIR === '1';

  constructor(private readonly players: ReadonlyMap<number, Player>, private readonly monsters: readonly Monster[],
    private readonly view: VisibilityManager, private readonly replication: ReplicationService,
    private readonly clock: () => number, private readonly syncCollect: Durations, private readonly compute?: WorldCompute) {}

  publish(now: number, tick: number): void {
    const phase = tick % SNAPSHOT_EVERY_TICKS;
    if (phase === 0 || (phase === 1 && this.compute?.syncAlt)) this.sendSnapshots(now, phase);
  }

  private sendSnapshots(now: number, phase: number): void {
    if (!this.players.size) return;
    const group = this.syncGroups[phase];
    const lane = phase ? this.compute?.syncAlt : this.compute?.sync;
    if (group.inFlight || lane?.status === 'busy') {
      this.replication.syncStats.busyFrames++;
      if (group.pending) this.replication.syncStats.coalescedFrames++;
      group.pending = true;
      return;
    }
    const started = performance.now();
    const actors: SyncActor[] = [];
    const sampled = lane?.status === 'idle' ? new Map<number, SnapEntity>() : undefined;
    const rosters = sampled && this.compute?.workerViews ? group.rosters.begin(this.players.size) : undefined;
    for (const p of this.players.values()) {
      const actor: SyncActor = { snap: snapshot(p), cell: this.view.aoi.cellOf(p.id)!, player: true, refresh: group.refresh.has(p.id) };
      sampled?.set(p.id, actor.snap);
      actors.push(actor);
      // 两组交错采样，但都需要完整邻居。不能提前消费另一组的怪物变更。
      if (this.compute?.syncAlt && p.id % 2 !== phase) continue;
      p.sampledViewSize = p.visiblePlayers.size;
      // 先按旧的重置原因校验写入。批次回执可能还在事件队列中，未写入时仍须发关键帧。
      const pending = p.pendingSnapshot;
      if (pending) {
        const written = p.conn.snapshotWritten?.(pending);
        if (written) pending(true, true);
        else if (p.disconnectedUntil === null) this.replication.syncStats.unconfirmedBases++;
        p.pendingSnapshot = undefined;
      }
      p.viewReset = undefined;
      const base = !group.reset && (p.conn.sendSnapshot || p.conn.sendSnapshotAsync) && now < p.nextKeyframe ? p.lastFrame : 0;
      if (pending && base) this.replication.syncStats.earlyConfirmed++;
      p.pendingEntries = this.deltaRepair && sampled && base ? [] : undefined;
      if (p.disconnectedUntil !== null) continue;
      if (rosters) group.rosters.write(actors.length - 1, p.id, p.viewRevision, p.visiblePlayers);
      actor.viewer = {
        revision: p.viewRevision, base,
        stable: p.lastFrame !== 0 && p.sentViewRevision === p.viewRevision,
        fullMonsters: p.monstersChanged,
        target: p.targetId, attacker: now - p.attackedAt < REGEN_DELAY_MS ? p.lastAttacker : 0,
        duel: this.view.duels.opponentId(p.id),
      };
      p.monstersChanged = false;
    }
    group.reset = false;
    group.refresh.clear();
    for (const m of this.monsters) if (m.inWorld) actors.push({ snap: snapshot(m), cell: this.view.aoi.cellOf(m.id)!, player: false });
    group.seq = (group.seq + 1) >>> 0 || 1;
    const input = { seq: group.seq, time: now, cols: this.view.aoi.cols, actors, rosters };
    this.syncCollect.add(performance.now() - started);
    if (lane?.status === 'idle') {
      const submitted = performance.now();
      group.inFlight = true;
      lane.run(input, (batch, more) => {
        if (!group.inFlight || input.seq !== group.seq) return;
        this.syncWait.add(performance.now() - submitted);
        if (batch && batch.seq === input.seq && batch.time === input.time) {
          this.replication.deliver(batch, group.refresh, sampled);
        } else {
          // 线程失败或结果不属于本帧时不能假定分片已提交，下一次从完整帧恢复。
          group.reset = true;
        }
        if (!more) group.inFlight = false;
        if (!more && group.pending) {
          // 线程刚错过同步时刻就发最新状态；只记一次需求，过时的世界无需排队或复制。
          group.pending = false;
          this.sendSnapshots(this.clock(), phase);
        }
      });
    } else this.replication.deliver(group.planner.build(input), group.refresh);
  }
}
