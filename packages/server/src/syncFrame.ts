import type { SyncActor, SyncInput } from './snapshots';

/** 一帧只有一个写者。所有分片返回（或退出）后才允许复用，线程之间不共享增量基线。 */
export type PackedFrame = Omit<SyncInput, 'actors'> & { rows: Float64Array };
// 快照五项、格子、玩家及补发标记、视野版本、基线、稳定标记、目标、攻击者、单挑对象、怪物刷新。
const STRIDE = 14;
const PLAYER = 1, REFRESH = 2;

export class FrameBuffer {
  private buffer = new SharedArrayBuffer(0);

  pack({ seq, time, cols, actors }: SyncInput): PackedFrame {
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
    return { seq, time, cols, rows };
  }
}

/** 每个观察者固定归属一个线程。邻居即使属于其他分片，也必须在本帧的空间索引里。 */
export function unpackFrame({ seq, time, cols, rows }: PackedFrame, shard: number, count: number, stride = 1): SyncInput {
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
  return { seq, time, cols, actors };
}
