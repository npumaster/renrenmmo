import { AOI_CELL_SIZE, MAX_VISIBLE_PLAYERS, snapshotByteLength, writeSnapshot } from '@mmo/shared';
import type { SnapEntity, SnapshotFrame } from '@mmo/shared';
import { ROSTER_STRIDE } from './syncFrame';

export interface SyncActor {
  snap: SnapEntity;
  cell: number;
  player: boolean;
  /** 上次投递曾用比采样更新的入场状态，本次即使回到原值也要重新对齐。 */
  refresh?: boolean;
  viewer?: { revision: number; base: number; stable?: boolean; fullMonsters?: boolean; target: number; attacker: number; duel?: number };
}
export interface SyncInput {
  seq: number;
  time: number;
  cols: number;
  actors: SyncActor[];
  /** 与本次采样的观察者版本一起发布，不能把玩家对象或其可变 Set 交给线程。 */
  readonly rosters?: ArrayLike<number>;
}
interface Recipient {
  id: number; revision: number; offset: number; length: number; playerBytes: number;
  first: number; count: number; keep: boolean; canPreserve: boolean;
  /** 在选中名单后追加的差分长度。0 表示可靠名单无变化，省略表示未计算。 */
  changeSize?: number;
}
export interface SyncBatch { seq: number; time: number; recipients: Recipient[]; ids: Uint32Array; bytes: Uint8Array }

const EMPTY = new Uint32Array(0);
const UNCHANGED = { enter: EMPTY, offsets: EMPTY, leave: EMPTY };

/** 差集随 ids 一次转移。版本失效时连子视图也不创建，避免主线程反序列化整批过期数组。 */
export function readViewChanges(ids: Uint32Array, r: Recipient) {
  if (r.changeSize === undefined) return;
  if (!r.changeSize) return UNCHANGED;
  const first = r.first + r.count, end = first + r.changeSize;
  const enter = first + 1 + ids[first], offsets = (enter + end) / 2;
  return {
    leave: ids.subarray(first + 1, enter),
    enter: ids.subarray(enter, offsets),
    offsets: ids.subarray(offsets, end),
  };
}

const distance2 = (a: SnapEntity, x: number, z: number) => (a[1] - x) ** 2 + (a[2] - z) ** 2;
const MICRO = AOI_CELL_SIZE / 8;
const SHORTLIST_SIZE = MAX_VISIBLE_PLAYERS * 2;

// 观察者逐个处理，用其非零编号标记本轮已见、已选或已参与排名的实体，不改传入的世界。
interface Candidate {
  generation: number;
  snap: SnapEntity;
  cell: number;
  player: boolean;
  changed: boolean;
  knownBy: number;
  includedBy: number;
  selectedBy: number;
  visibleBy: number;
  offset: number;
  score: number;
}
interface View { members: Candidate[]; frame: SnapshotFrame; changes?: Uint32Array }

/** 排名基线不一定等于已经可靠投递的名单。按后者算差集，不能把上一次选中视为客户端已知。 */
function prepareViewChanges(rosters: ArrayLike<number>, row: number, id: number, selected: Candidate[],
  byId: ReadonlyMap<number, Candidate>, view: View): number | undefined {
  const first = row * ROSTER_STRIDE, size = rosters[first];
  if (first + ROSTER_STRIDE > rosters.length || size > MAX_VISIBLE_PLAYERS) return;
  // [离场数, ...离场编号, ...进场编号, ...帧内偏移]。偏移 0 表示本次增量没有这条记录。
  const out = view.changes ??= new Uint32Array(1 + 3 * MAX_VISIBLE_PLAYERS);
  let left = 0;
  for (let i = first + 1; i <= first + size; i++) {
    const other = rosters[i], actor = byId.get(other);
    if (actor?.selectedBy === id) actor.visibleBy = id;
    else out[++left] = other;
  }
  if (!left && size === selected.length) return 0;
  out[0] = left;
  const added = selected.length - (size - left);
  let next = 1 + left;
  for (const actor of selected) if (actor.visibleBy !== id) {
    out[next] = actor.snap[0];
    out[next + added] = actor.offset;
    next++;
  }
  return next + added;
}

const compare = (a: Candidate, b: Candidate) => a.score - b.score || a.snap[0] - b.snap[0];

/** 只划分出前 count 名，不排内部顺序。编号破同分，截断边界与全排序一致。 */
function retainNearest(list: Candidate[], count: number): void {
  if (list.length <= count) return;
  let lo = 0, hi = list.length - 1;
  while (lo < hi) {
    const pivot = list[(lo + hi) >>> 1];
    let i = lo, j = hi;
    while (i <= j) {
      while (compare(list[i], pivot) < 0) i++;
      while (compare(list[j], pivot) > 0) j--;
      if (i <= j) {
        const temp = list[i];
        list[i++] = list[j];
        list[j--] = temp;
      }
    }
    if (count <= j) hi = j;
    else if (count > i) lo = i;
    else break;
  }
  list.length = count;
}

function include(list: Candidate[], actor: Candidate, id: number): void {
  if (actor.includedBy === id || actor.snap[0] === id) return;
  actor.includedBy = id;
  list.push(actor);
}

export function snapshotChanged(old: SnapEntity | undefined, s: SnapEntity): boolean {
  return !old || old[1] !== s[1] || old[2] !== s[2] || old[3] !== s[3] || old[4] !== s[4];
}

/** 只读一帧的世界。只在已提交的基线上生成增量，慢连接能独立切回关键帧。 */
export class SnapshotPlanner {
  private prev = new Map<number, Candidate>();
  private views = new Map<number, View>();
  private seq = 0;
  private generation = 0;

  build({ seq, time, cols, actors, rosters }: SyncInput): SyncBatch {
    // 本地轮次不依赖线上帧序号。老名单直接引用候选，未在本轮采样的实体必须跳过。
    const generation = ++this.generation;
    const cells = new Map<number, Candidate[]>(), byId = new Map<number, Candidate>();
    for (const actor of actors) {
      const s = actor.snap, id = s[0];
      let candidate = this.prev.get(id);
      if (candidate) {
        candidate.changed = actor.refresh || snapshotChanged(candidate.snap, s);
        candidate.snap = s;
        candidate.cell = actor.cell;
        candidate.player = actor.player;
        candidate.generation = generation;
        candidate.knownBy = candidate.includedBy = candidate.selectedBy = candidate.visibleBy = 0;
      } else {
        candidate = { generation, snap: s, cell: actor.cell, player: actor.player, changed: true,
          knownBy: 0, includedBy: 0, selectedBy: 0, visibleBy: 0, offset: 0, score: 0 };
      }
      byId.set(id, candidate);
      let cell = cells.get(actor.cell);
      if (!cell) cells.set(actor.cell, cell = []);
      cell.push(candidate);
    }
    const neighborhoods = new Map<number, { players: Candidate[]; monsters: Candidate[]; cells: Set<number> }>();
    const shortlists = new Map<number, Candidate[]>(), views = new Map<number, View>();
    const selected: Candidate[] = [], prior: Candidate[] = [], ranked: Candidate[] = [];
    const recipients: Recipient[] = [];
    let offset = 0, idCount = 0;
    for (let row = 0; row < actors.length; row++) {
      const { snap: self, cell, viewer } = actors[row];
      if (!viewer) continue;
      const [id, x, z] = self;
      let near = neighborhoods.get(cell);
      if (!near) {
        near = { players: [], monsters: [], cells: new Set() };
        const cx = cell % cols, cz = Math.floor(cell / cols);
        for (let j = Math.max(0, cz - 1); j <= Math.min(cols - 1, cz + 1); j++) {
          for (let i = Math.max(0, cx - 1); i <= Math.min(cols - 1, cx + 1); i++) {
            const c = j * cols + i;
            near.cells.add(c);
            for (const a of cells.get(c) ?? []) (a.player ? near.players : near.monsters).push(a);
          }
        }
        neighborhoods.set(cell, near);
      }
      const previous = this.views.get(id);
      const view: View = previous ?? { members: [], frame: { seq, base: 0, time, entities: [] } };
      const { members, frame } = view;
      selected.length = prior.length = 0;
      for (const pin of [viewer.duel ?? 0, viewer.target, viewer.attacker]) {
        const a = byId.get(pin);
        if (a?.player && near.cells.has(a.cell)) include(selected, a, id);
      }
      const crowded = near.players.length > MAX_VISIBLE_PLAYERS + 1;
      // 每半秒轮流重选最近的人，单挑、锁定目标和跨格离场在这一帧就生效。
      const reuse = crowded && (seq + id) % 5 !== 0;
      for (const a of members) {
        if (a.generation !== generation || !near.cells.has(a.cell)) continue;
        a.knownBy = id;
        if (reuse && selected.length < MAX_VISIBLE_PLAYERS) include(selected, a, id);
        else if (crowded && !reuse) prior.push(a);
      }
      if (!crowded) {
        for (const a of near.players) {
          if (selected.length === MAX_VISIBLE_PLAYERS) break;
          include(selected, a, id);
        }
      } else if (selected.length < MAX_VISIBLE_PLAYERS) {
        // 同一小格只按格心截取一次。缓存只保留成员，分数留给下一个观察者复用。
        const mx = Math.floor(x / MICRO), mz = Math.floor(z / MICRO);
        const key = (cell * (cols * 8 + 1) + mz) * (cols * 8 + 1) + mx;
        let shortlist = shortlists.get(key);
        if (!shortlist) {
          shortlist = near.players;
          if (shortlist.length > SHORTLIST_SIZE) {
            const sx = (mx + 0.5) * MICRO, sz = (mz + 0.5) * MICRO;
            shortlist = shortlist.slice();
            for (const a of shortlist) a.score = distance2(a.snap, sx, sz);
            retainNearest(shortlist, SHORTLIST_SIZE);
          }
          shortlists.set(key, shortlist);
        }
        // 候选按小格中心截取。站在格边时，紧挨着自己的老邻居仍要参与距离比较。
        ranked.length = 0;
        for (const a of shortlist) include(ranked, a, id);
        for (const a of prior) include(ranked, a, id);
        for (const a of ranked) a.score = Math.sqrt(distance2(a.snap, x, z)) - (a.knownBy === id ? 2 : 0);
        retainNearest(ranked, MAX_VISIBLE_PLAYERS - selected.length);
        ranked.sort(compare);
        for (const a of ranked) selected.push(a);
      }
      const base = viewer.base === this.seq && this.seq < seq ? this.seq : 0;
      // 老名单已转成标记，可以原地复用这位观察者的名单与待编码实体数组。
      let keep = Boolean(base && viewer.stable && previous && members.length === selected.length);
      frame.seq = seq;
      frame.base = base;
      frame.time = time;
      const entities = frame.entities;
      entities[0] = self;
      let n = 1;
      for (let i = 0; i < selected.length; i++) {
        const a = selected[i], known = a.knownBy === id;
        members[i] = a;
        if (!known) keep = false;
        const send = !base || a.changed || !known;
        if (rosters) {
          a.selectedBy = id;
          a.offset = send ? snapshotByteLength(n) : 0;
        }
        if (send) entities[n++] = a.snap;
      }
      members.length = selected.length;
      const playerBytes = snapshotByteLength(n);
      for (const a of near.monsters) if (!base || viewer.fullMonsters || a.changed) entities[n++] = a.snap;
      entities.length = n;
      views.set(id, view);
      const length = snapshotByteLength(n), count = keep ? 0 : members.length;
      const changeSize = rosters && !keep ? prepareViewChanges(rosters, row, id, selected, byId, view) : undefined;
      // 拥挤区重选可能漏掉仍可见的旧邻居，不能连续沿用不覆盖这些人的增量。
      recipients.push({ id, revision: viewer.revision, offset, length, playerBytes, first: idCount, count, keep,
        changeSize,
        canPreserve: !!base && (keep || !crowded) });
      offset += length;
      idCount += count + (changeSize ?? 0);
    }
    this.views = views;
    this.prev = byId;
    this.seq = seq;
    // 两块输出会被转移给主线程，不能跨帧复用；按实际长度一次分配、直接编码。
    const bytes = new Uint8Array(offset), output = new DataView(bytes.buffer), ids = new Uint32Array(idCount);
    for (const r of recipients) {
      const { frame, members, changes } = views.get(r.id)!;
      writeSnapshot(output, r.offset, frame);
      if (!r.keep) for (let i = 0; i < members.length; i++) ids[r.first + i] = members[i].snap[0];
      if (r.changeSize) ids.set(changes!.subarray(0, r.changeSize), r.first + r.count);
    }
    return { seq, time, recipients, bytes, ids };
  }
}
