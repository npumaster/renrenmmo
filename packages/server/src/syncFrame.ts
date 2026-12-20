import { MAX_VISIBLE_PLAYERS } from '@mmo/shared';
import type { SyncActor, SyncInput } from './snapshots';

// 行号与 actors 一致，只有属于当前分片的观察者可读。首项是长度，其后保持可靠名单顺序。
export const ROSTER_STRIDE = MAX_VISIBLE_PLAYERS + 1;

/** 每个交错组独占一份，沿用组内全部投递结束才复用的约束。只重写换人或版本改变的行。 */
export class RosterBuffer {
  private rows = new Uint32Array(new SharedArrayBuffer(0));
  private owners = new Uint32Array(0);
  private revisions = new Float64Array(0);

  begin(players: number): Uint32Array {
    if (players > this.owners.length) {
      const capacity = Math.max(players, this.owners.length * 2);
      this.owners = new Uint32Array(capacity);
      this.revisions = new Float64Array(capacity);
      this.rows = new Uint32Array(new SharedArrayBuffer(capacity * ROSTER_STRIDE * Uint32Array.BYTES_PER_ELEMENT));
    }
    return this.rows.subarray(0, players * ROSTER_STRIDE);
  }

  write(row: number, id: number, revision: number, visible: ReadonlySet<number>): void {
    if (this.owners[row] === id && this.revisions[row] === revision) return;
    if (visible.size > MAX_VISIBLE_PLAYERS || row >= this.owners.length) throw new Error('玩家名单超出共享帧容量');
    let at = row * ROSTER_STRIDE;
    this.rows[at++] = visible.size;
    for (const other of visible) this.rows[at++] = other;
    this.owners[row] = id;
    this.revisions[row] = revision;
  }
}

/** 一帧只有一个写者。所有分片返回（或退出）后才允许复用，线程之间不共享增量基线。 */
export type PackedFrame = Omit<SyncInput, 'actors'> & { rows: Float64Array };
// 快照五项、格子、玩家及补发标记、视野版本、基线、稳定标记、目标、攻击者、单挑对象、怪物刷新。
const STRIDE = 14;
const PLAYER = 1, REFRESH = 2;

export class FrameBuffer {
  private buffer = new SharedArrayBuffer(0);

  pack({ seq, time, cols, actors, rosters }: SyncInput): PackedFrame {
    const length = STRIDE * actors.length;
    const size = length * Float64Array.BYTES_PER_ELEMENT;
    if (this.buffer.byteLength < size) this.buffer = new SharedArrayBuffer(Math.max(size, this.buffer.byteLength * 2));
    const rows = new Float64Array(this.buffer, 0, length);
    let i = 0;
    for (const { snap, cell, player, refresh, viewer } of actors) {
      rows.set(snap, i);
      rows[i + 5] = cell;
      rows[i + 6] = (player ? PLAYER : 0) | (refresh ? REFRESH : 0);
      rows[i + 7] = viewer?.revision ?? -1;
      if (viewer) {
        rows[i + 8] = viewer.base;
        rows[i + 9] = viewer.stable ? 1 : 0;
        rows[i + 10] = viewer.target;
        rows[i + 11] = viewer.attacker;
        rows[i + 12] = viewer.duel ?? 0;
        rows[i + 13] = viewer.fullMonsters ? 1 : 0;
      }
      i += STRIDE;
    }
    return { seq, time, cols, rows, rosters };
  }
}

/** 每个观察者固定归属一个线程。邻居即使属于其他分片，也必须在本帧的空间索引里。 */
export function unpackFrame({ seq, time, cols, rows, rosters }: PackedFrame, shard: number, count: number, stride = 1): SyncInput {
  const actors: SyncActor[] = [];
  for (let i = 0; i < rows.length; i += STRIDE) {
    const id = rows[i];
    const actor: SyncActor = {
      snap: [id, rows[i + 1], rows[i + 2], rows[i + 3] as SyncActor['snap'][3], rows[i + 4]],
      cell: rows[i + 5], player: !!(rows[i + 6] & PLAYER), refresh: !!(rows[i + 6] & REFRESH),
    };
    // 两组按奇偶拆分后，组内分片须跳过已经用于选择分组的低位。
    if (rows[i + 7] >= 0 && Math.floor(id / stride) % count === shard) {
      actor.viewer = {
        revision: rows[i + 7], base: rows[i + 8], stable: !!rows[i + 9],
        target: rows[i + 10], attacker: rows[i + 11], duel: rows[i + 12], fullMonsters: !!rows[i + 13],
      };
    }
    actors.push(actor);
  }
  return { seq, time, cols, actors, rosters };
}
