import { describe, expect, it, vi } from 'vitest';
import { AOI_CELL_SIZE, decodeSnapshot, defaultAppearance, emptyMap, encodeSnapshot, MAX_DIRECT_MOVES_PER_TICK, MAX_VISIBLE_PLAYERS, PLAYER_RESPAWN_MS, STATE_DEAD } from '@mmo/shared';
import type { Faction, ServerMsg, SnapshotFrame } from '@mmo/shared';
import { World } from '../src/world';
import type { Connection } from '../src/entity';
import type { WorldCompute } from '../src/compute';
import { SnapshotPlanner } from '../src/snapshots';
import type { SyncActor } from '../src/snapshots';

function recorder() {
  const known = new Set<number>(), frames: SnapshotFrame[] = [], controls: ServerMsg[] = [];
  const socket = { blocked: false };
  const conn: Connection = {
    send(m) {
      controls.push(m);
      if (m.t === 'enter') for (const e of m.entities) known.add(e.id);
      if (m.t === 'leave') for (const id of m.ids) known.delete(id);
    },
    sendSnapshot(bytes) {
      if (socket.blocked) return false;
      const frame = decodeSnapshot(bytes)!;
      for (const [id] of frame.entities) expect(known.has(id)).toBe(true);
      frames.push(frame);
      return true;
    },
  };
  return { conn, known, frames, socket, controls };
}
const profile = (characterId: number, faction: Faction = 'stonewatch') => ({ characterId, faction, appearance: defaultAppearance('male') });

function delayedWorld(workerViews = true) {
  const planner = new SnapshotPlanner();
  let pending: (() => void) | undefined;
  const workers: WorldCompute = { hasPaths: false, pathCapacity: 0, workerViews, submit() {}, sync: {
    get status() { return pending ? 'busy' : 'idle'; },
    run(input, done) {
      const batch = planner.build(input);
      pending = () => done(batch);
    },
  } };
  return {
    w: new World(emptyMap(), () => .5, undefined, workers),
    release() {
      const deliver = pending;
      pending = undefined;
      if (!deliver) throw new Error('没有等待投递的帧');
      deliver();
    },
  };
}

describe('单世界同步', () => {
  it('编号同槽时按完整编号复核，换片、删除及清空后不保留过期成员', () => {
    const w = new World(emptyMap()), self = recorder();
    const join = (conn: Connection) => w.join('旅人', conn, 0, { x: 70, z: 70 });
    const id = join(self.conn), p = w['players'].get(id)!;
    const first = join(recorder().conn);
    w['nextId'] = first + 8192;
    const second = join(recorder().conn);
    const last = join(recorder().conn);
    const deliver = (ids: number[]) => {
      const bytes = encodeSnapshot({ seq: 1, time: 0, base: 0, entities: ids.map(other => [other, 70, 70, 0, 50]) });
      const r = { id, first: 0, count: ids.length, keep: false, canPreserve: false, revision: p.viewRevision,
        offset: 0, length: bytes.length, playerBytes: bytes.length };
      w['replication'].deliver({ seq: 1, time: 0, ids: Uint32Array.from(ids), recipients: [r], bytes }, new Set());
      expect([...p.visiblePlayers]).toEqual(ids);
      expect(self.known).toEqual(new Set([id, ...ids]));
      for (const other of [first, second, last]) {
        expect(p.visiblePlayers.has(other)).toBe(ids.includes(other));
        expect(w['players'].get(other)!.observers.has(p)).toBe(ids.includes(other));
      }
    };
    self.controls.length = 0;
    deliver([first, second]);
    deliver([first]);
    deliver([second]);
    deliver([]);
    expect(self.controls.map(m => m.t)).toEqual(['leave', 'leave', 'leave', 'enter', 'leave']);
    deliver([first, second]);
    w['view'].removeFromView(p, true);
    expect(p.visiblePlayers.has(first)).toBe(false);
    expect(p.visiblePlayers.has(second)).toBe(false);
    expect(self.known).toEqual(new Set([id]));
  });

  it('同片多个观察者分别退场，前一人保留的编号不能混入下一人的名单', () => {
    const w = new World(emptyMap()), sockets = [recorder(), recorder(), recorder()];
    const [a, b, c] = sockets.map(r => w.join('旅人', r.conn, 0, { x: 70, z: 70 }));
    const bytes = encodeSnapshot({ seq: 1, time: 0, base: 0, entities: [] });
    const recipients = [a, c].map((id, first) => ({
      id, first, count: 1, keep: false, canPreserve: false, revision: w['players'].get(id)!.viewRevision,
      offset: first * bytes.length, length: bytes.length, playerBytes: bytes.length,
    }));
    w['replication'].deliver({ seq: 1, time: 0, ids: Uint32Array.of(b, a), recipients,
      bytes: Uint8Array.from([...bytes, ...bytes]) }, new Set());
    expect(sockets[0].known).toEqual(new Set([a, b]));
    expect(sockets[2].known).toEqual(new Set([a, c]));
    expect([...w['players'].get(b)!.observers].map(p => p.id)).toEqual([a]);
  });

  it('完整修复只覆盖本人预留段，空间不足时扩容，保留中间玩家和分片两端的字节', () => {
    const w = new World(emptyMap()), sent: Uint8Array[] = [];
    const ids = [70, 71, 72].map(x => w.join('旅人', {
      send() {}, sendSnapshot(bytes) { sent.push(bytes); return true; },
    }, 0, { x, z: 70 }));
    const monster = w.spawnMonster(75, 70);
    const players = ids.map(id => w['players'].get(id)!);
    const chunks = [6, 1, 1].map((length, i) => encodeSnapshot({ seq: 1, time: 0, base: 0,
      entities: Array.from({ length }, () => [ids[i], 71, 70, 0, 50]) }));
    const raw = new Uint8Array(chunks.reduce((n, b) => n + b.length, 0) + 17).fill(99);
    const bytes = raw.subarray(8, -9);
    let offset = 0;
    const recipients = players.map((p, i) => {
      p.monstersChanged = false;
      const length = chunks[i].length;
      const r = { id: p.id, first: 0, count: 0, keep: true, canPreserve: false, revision: p.viewRevision,
        offset, length, playerBytes: length };
      bytes.set(chunks[i], offset); offset += length;
      return r;
    });
    w.requestKeyframe(ids[0]); w.requestKeyframe(ids[2]);
    players[2].dead = true; players[2].hp = 0;
    w['replication'].deliver({ seq: 1, time: 0, ids: new Uint32Array(), recipients, bytes }, new Set());
    expect(sent[0].buffer).toBe(raw.buffer);
    expect(sent[2].buffer).not.toBe(raw.buffer);
    for (const i of [0, 2]) {
      const frame = decodeSnapshot(sent[i])!;
      expect(frame.base).toBe(0);
      expect(frame.entities.map(e => e[0]).sort()).toEqual([...ids, monster].sort());
      expect(frame.entities.find(e => e[0] === ids[2])).toEqual([ids[2], 72, 70, STATE_DEAD, 0]);
    }
    expect(sent[1]).toEqual(chunks[1]);
    expect([...raw.slice(0, 8), ...raw.slice(-9)]).toEqual(Array(17).fill(99));
  });

  it('拥挤阈值在边界、斜跨、远跳和复活前后与整张视野逐格计数一致', () => {
    const w = new World(emptyMap(256)), view = w['view'], players = w['players'];
    const grid = view.aoi;
    const check = () => {
      for (let c = 0; c < grid.cols ** 2; c++) {
        let count = 0;
        for (const cell of grid.neighbors(c)) for (const id of grid.idsIn(cell)) if (players.has(id)) count++;
        expect(view['nearbyCounts'][c]).toBe(count);
        expect(view['crowded'](c)).toBe(count > MAX_VISIBLE_PLAYERS + 1);
      }
      for (const p of players.values()) {
        expect(p.visiblePlayers.size).toBeLessThanOrEqual(MAX_VISIBLE_PLAYERS);
        for (const id of p.visiblePlayers) if (!players.get(id)!.observers.has(p)) throw Error('遗漏反向观察者');
        for (const other of p.observers) if (!other.visiblePlayers.has(p.id)) throw Error('残留反向观察者');
      }
    };
    const join = (x: number, z: number) => w.join('旅人', { send() {} }, 0, { x, z });
    for (let i = 0; i <= MAX_VISIBLE_PLAYERS; i++) join(20, 20);
    w.spawnMonster(64, 64);
    check();
    const p = players.get(join(18, 18))!;
    check();
    for (const [x, z] of [[33, 33], [65, 33], [240, 241], [15, 12], [33, 33]]) {
      p.x = x; p.z = z;
      view.afterMove(p);
      check();
    }
    view.removeFromView(p, true); check();
    view.addToView(p); check();
    w.leave(p.id); check();
  });

  it.each(['常规采样', '关服', '分片失败', '正常补采'])('双组网关补采遇到%s时不会重用旧任务', async reason => {
    const times: number[][] = [[], []], releases: (() => void)[] = [];
    const lane = (phase: number): NonNullable<WorldCompute['sync']> => {
      const planner = new SnapshotPlanner();
      return { status: 'idle', run(input, done) {
        times[phase].push(input.time);
        const out = planner.build(input);
        releases[phase] = () => {
          done(out, true);
          done(reason === '分片失败' ? null : { ...out, recipients: [] });
        };
      } };
    };
    const w = new World(emptyMap(), Math.random, undefined,
      { hasPaths: false, pathCapacity: 0, submit() {}, sync: lane(0), syncAlt: lane(1) });
    for (let i = 0; i < 2; i++) w.join('旅人', {
      send() {}, sendSnapshotAsync(_bytes, done) { queueMicrotask(() => done(true)); },
    }, 0, { x: 70, z: 70 });
    for (let t = 50; t <= 250; t += 50) w.tick(t);
    releases[1](); releases[0]();
    if (reason === '常规采样') { w.tick(300); w.tick(350); }
    if (reason === '关服') w.stopReplication();
    await new Promise(resolve => setImmediate(resolve));
    expect(times).toEqual(reason === '关服' || reason === '分片失败' ? [[100], [50]] :
      reason === '常规采样' ? [[100, 300], [50, 350]] : [[100, 250], [50, 250]]);
    expect(w.syncStats.gatewayCatchups).toBe(reason === '正常补采' ? 2 : 0);
  });

  it('提前读取已写入的完整修复不建立增量基线，正式回执才结算一次跨窗口修复', () => {
    const { w, release } = delayedWorld();
    const frames: SnapshotFrame[] = [], acks: ((sent: boolean) => void)[] = [];
    const id = w.join('甲', {
      send() {},
      sendSnapshotAsync(bytes, done) { frames.push(decodeSnapshot(bytes)!); acks.push(done); },
      snapshotWritten: done => done === acks[0],
    }, 0, { x: 70, z: 70 });
    w.tick(50); w.tick(100);
    w.requestKeyframe(id);
    release();
    w.tick(150); w.tick(200);
    release();
    expect(frames.map(f => f.base)).toEqual([0, 0]);
    expect(w.syncStats).toMatchObject({ pendingRepairs: 1, sentRepairedFrames: 0, earlyConfirmed: 0 });
    acks[0](true);
    expect(w.syncStats).toMatchObject({ pendingRepairs: 0, sentRepairedFrames: 1 });
    acks[1](true);
    w.tick(250); w.tick(300);
    release();
    expect(frames[2].base).toBe(2);
  });

  it('格子中心涌入人群后，站在自己脚边的老邻居还能留下', () => {
    const planner = new SnapshotPlanner(), cols = Math.ceil(256 / AOI_CELL_SIZE);
    const actor = (id: number, at: number): SyncActor => ({ snap: [id, at, at, 0, 100],
      player: true, cell: Math.floor(at / AOI_CELL_SIZE) * (cols + 1) });
    const self = actor(1, 128.1), friend = actor(2, 128.1);
    self.viewer = { base: 0, revision: 1, target: 0, attacker: 0 };
    planner.build({ seq: 1, time: 100, cols, actors: [self, friend] });
    const center = 128 + AOI_CELL_SIZE / 16;
    const crowd = Array.from({ length: MAX_VISIBLE_PLAYERS * 3 }, (_, i) => actor(i + 3, center));
    const result = planner.build({ seq: 4, time: 400, cols, actors: [self, friend, ...crowd] });
    const r = result.recipients[0];
    expect(result.ids.subarray(r.first, r.first + r.count)).toContain(2);
    expect(r.count).toBe(MAX_VISIBLE_PLAYERS);
  });
  it('自己独立计数，拥挤时点选与首次受击优先进入名单，掉落单独进入', () => {
    const w = new World(emptyMap()), a = recorder();
    const spawn = { x: 70, z: 70 };
    const self = w.join('自己', a.conn, 0, spawn, undefined, undefined, undefined, profile(1));
    for (let i = 0; i < 130; i++) w.join('邻人', { send() {} }, 0, spawn);
    const enemy = w.join('敌人', { send() {} }, 0, spawn, undefined, undefined, undefined, profile(999,'tidebound'));
    expect(a.known.size).toBe(MAX_VISIBLE_PLAYERS + 1);
    expect(a.known.has(enemy)).toBe(false);
    w.setTarget(enemy, self);
    w.tick(50);
    expect(a.known.has(enemy)).toBe(true);
    expect(a.controls.at(-1)).toMatchObject({ t: 'hit', from: enemy });
    w.setTarget(self, enemy);
    const drop = w.spawnDrop('potion', 1, 70, 70, 50);
    w.tick(100);
    expect(a.known.size).toBe(MAX_VISIBLE_PLAYERS + 2);
    expect(a.known.has(drop)).toBe(true);
    expect(a.frames.at(-1)!.entities.some(([id]) => id === drop)).toBe(false);
  });

  it('静止邻居只随关键帧发送，被跳过的帧不成为基线，重连与加载完成可独立恢复', () => {
    const w = new World(emptyMap()), a = recorder(), at = { x: 60, z: 60 };
    const self = w.join('自己', a.conn, 0, at);
    w.join('邻人', { send() {} }, 0, at);
    const step = (n: number) => { w.tick(n - 50); w.tick(n); };
    step(100); step(200);
    expect(a.frames[0].base).toBe(0);
    expect(a.frames[1].entities.map(s => s[0])).toEqual([self]);
    expect(a.frames[1].base).toBe(a.frames[0].seq);
    a.socket.blocked = true; step(300); a.socket.blocked = false; step(400);
    expect(a.frames.at(-1)).toMatchObject({ base: 0, entities: expect.any(Array) });
    expect(a.frames.at(-1)!.entities).toHaveLength(2);
    w.requestKeyframe(self); step(500);
    expect(a.frames.at(-1)!.base).toBe(0);
    const b = recorder();
    w.disconnect(self); w.reconnect(self, b.conn, 510); step(600);
    expect(b.frames[0].base).toBe(0);
    expect(b.known.size).toBe(2);
  });

  it('离场和再次接入期间完成的后台快照按当前视野修复', () => {
    const planner = new SnapshotPlanner();
    let release!: () => void;
    const workers: WorldCompute = { hasPaths: false, pathCapacity: 0, submit() {},
      sync: { status: 'idle', run(input, done) { release = () => done(planner.build(input)); } } };
    const w = new World(emptyMap(), Math.random, undefined, workers), a = recorder();
    const self = w.join('甲', a.conn, 0, { x: 70, z: 70 });
    const other = w.join('乙', { send() {} }, 0, { x: 71, z: 70 });
    w.tick(50); w.tick(100);
    w.leave(other); w.disconnect(self);
    const b = recorder(); w.reconnect(self, b.conn, 101); release();
    expect(a.frames).toHaveLength(0);
    expect(b.frames[0].entities.map(s => s[0])).toEqual([self]);
    expect(b.frames[0].base).toBe(0);
    expect(w.syncStats.revisionCauses.reconnect).toBe(1);
  });

  it.each([false, true])('同轮换人保留最新可靠名单，增量修复开关 %s', enabled => {
    const planner = new SnapshotPlanner();
    let release!: () => void;
    const workers: WorldCompute = { hasPaths: false, pathCapacity: 0, submit() {},
      sync: { status: 'idle', run(input, done) {
        const batch = planner.build(input);
        release = () => done(batch);
      } } };
    vi.stubEnv('SYNC_DELTA_REPAIR', enabled ? '1' : '0');
    const w = new World(emptyMap(), () => .5, undefined, workers), a = recorder();
    vi.unstubAllEnvs();
    const at = { x: 70, z: 70 };
    const self = w.join('观察者', a.conn, 0, at);
    const other = w.join('离场者', { send() {} }, 0, at);
    const step = (n: number) => { w.tick(n - 50); w.tick(n); };
    step(100); release();
    w.moveTo(other, 73, 70);
    step(200);
    w.leave(other);
    const wolf = w.spawnMonster(97, 97);
    release();
    expect(a.frames[1].base).toBe(a.frames[0].seq);
    expect(a.frames[1].entities.map(s => s[0])).toEqual([self, wolf]);
    step(300); release();
    step(400);
    const newcomer = w.join('新人', { send() {} }, 401, at);
    release();
    expect(a.known.has(newcomer)).toBe(true);
    expect(a.frames[3].base).toBe(a.frames[2].seq);
    expect(w.syncStats.partialRepairs).toBe(2);
    step(500); release();
    step(600);
    w.leave(newcomer);
    const replacement = w.join('替换者', { send() {} }, 601, at);
    release();
    expect(a.frames[5].base).toBe(enabled ? a.frames[4].seq : 0);
    expect(a.known).toEqual(new Set([self, wolf, replacement]));
    expect(w.syncStats.membershipRepairs).toBe(Number(enabled));
    expect(w.syncStats.revisionCauses.mixed).toBe(Number(!enabled));
    step(700); release();
    expect(a.frames[6].entities.map(s => s[0])).toContain(replacement);
  });

  it.each(['战斗优先', '记录溢出', '发送失败'])('混合换人时%s不会推进无效基线', reason => {
    vi.stubEnv('SYNC_DELTA_REPAIR', '1');
    const { w, release } = delayedWorld(), a = recorder(), at = { x: 70, z: 70 };
    vi.unstubAllEnvs();
    const self = w.join('观察者', a.conn, 0, at, 100, undefined, undefined, profile(1));
    const old = w.join('离场者', { send() {} }, 0, at);
    w.tick(50); w.tick(100); release();
    w.tick(150); w.tick(200);
    w.leave(old);
    if (reason === '记录溢出') {
      for (let i = 0; i < MAX_VISIBLE_PLAYERS; i++) w.leave(w.join('过客', { send() {} }, 201, at));
    }
    const next = w.join('敌人', { send() {} }, 202, at, 100, undefined, undefined, profile(3, 'tidebound'));
    if (reason === '战斗优先') w.setTarget(self, next);
    a.socket.blocked = reason === '发送失败';
    release();
    if (a.socket.blocked) {
      expect(a.frames).toHaveLength(1);
      expect(w.syncStats.membershipRepairs).toBe(1);
      a.socket.blocked = false;
      w.tick(250); w.tick(300); release();
    } else {
      expect(w.syncStats.membershipRepairs).toBe(0);
      expect(w.syncStats.pinnedRepairs).toBe(Number(reason === '战斗优先'));
    }
    expect(a.frames[1].base).toBe(0);
    expect(a.frames[1].entities.map(e => e[0])).toEqual([self, next]);
  });

  it('名单重选后有玩家离开，仍能同步有效的新邻居并让下一帧核对名单', () => {
    const planner = new SnapshotPlanner();
    let release!: () => void;
    const workers: WorldCompute = { hasPaths: false, pathCapacity: 0, submit() {},
      sync: { status: 'idle', run(input, done) {
        const batch = planner.build(input);
        release = () => done(batch);
      } } };
    const w = new World(emptyMap(), () => .5, undefined, workers), a = recorder();
    const at = { x: 70, z: 70 };
    const id = w.join('观察者', a.conn, 0, at);
    const departing = w.join('离场者', { send() {} }, 0, at);
    for (let i = 1; i < MAX_VISIBLE_PLAYERS; i++) w.join('邻人', { send() {} }, 0, { x: 78, z: 70 });
    const nearby = w.join('脚边', { send() {} }, 0, at);
    expect(a.known.has(nearby)).toBe(false);
    w.tick(50); w.tick(100);
    w.leave(departing);
    release();
    expect(a.known.has(departing)).toBe(false);
    expect(a.known.has(nearby)).toBe(true);
    expect(a.frames[0].entities.map(s => s[0])).toContain(nearby);
    expect(a.frames[0].entities).toHaveLength(MAX_VISIBLE_PLAYERS);
    expect(a.frames[0].entities[0][0]).toBe(id);
    w.tick(150); w.tick(200); release();
    expect(a.frames[1].base).toBe(a.frames[0].seq);
    expect(a.known.size).toBe(MAX_VISIBLE_PLAYERS + 1);
    expect(w.syncStats.partialRepairs).toBeGreaterThan(0);
  });

  it('满员观察者跨格后只移除真正离场的人，空出名额后可重新接收跨格玩家', () => {
    const w = new World(emptyMap()), a = recorder(), b = recorder();
    const x = 2 * AOI_CELL_SIZE, z = 70;
    const self = w.join('观察者', a.conn, 0, { x: x + 1, z });
    const other = w.join('边缘', b.conn, 0, { x: x + 2 * AOI_CELL_SIZE - .1, z });
    for (let i = 1; i < MAX_VISIBLE_PLAYERS; i++) w.join('邻人', { send() {} }, 0, { x: x + 2, z });
    const drop = w.spawnDrop('potion', 1, x + 2, z + 5, 0);
    expect(a.known.has(drop)).toBe(true);
    expect(a.known.has(other)).toBe(true);
    w.moveTo(other, x + 2 * AOI_CELL_SIZE + 1, z);
    w.tick(50);
    expect(a.known.has(other)).toBe(false);
    expect(b.known.has(self)).toBe(false);
    expect(b.known.has(drop)).toBe(false);
    w.moveTo(other, x + 2 * AOI_CELL_SIZE - 1, z);
    w.tick(100);
    expect(a.known.has(other)).toBe(true);
    expect(b.known.has(self)).toBe(true);
    expect(b.known.has(drop)).toBe(true);
    expect(a.known.size).toBe(MAX_VISIBLE_PLAYERS + 2);
  });

  it('密集区的空位留给近邻排名，不会先通知刚跨格的远处玩家再挤掉', () => {
    const w = new World(emptyMap()), a = recorder(), conn = { send() {} };
    const x = 2 * AOI_CELL_SIZE, z = 70;
    const at = { x: x + 1, z };
    w.join('观察者', a.conn, 0, at);
    const leaving = w.join('旧邻居', conn, 0, at);
    for (let i = 1; i < MAX_VISIBLE_PLAYERS; i++) w.join('邻人', conn, 0, at);
    const nearby = w.join('新邻居', conn, 0, at);
    const other = w.join('远处', conn, 0, { x: x + 2 * AOI_CELL_SIZE + .1, z });
    w.leave(leaving);
    w.moveTo(other, x + 2 * AOI_CELL_SIZE - 1, z);
    w.tick(50);
    expect(a.known.has(other)).toBe(false);
    w.tick(100);
    expect(a.known.has(nearby)).toBe(true);
    expect(a.known.has(other)).toBe(false);
    expect(a.known.size).toBe(MAX_VISIBLE_PLAYERS + 1);
  });

  it('跨格先移除最后一名旧邻居，同一步就能看到密集区首批玩家，不等后台投递', () => {
    const { w, release } = delayedWorld(), a = recorder(), conn = { send() {} };
    const x = 3 * AOI_CELL_SIZE, z = 70;
    const self = w.join('观察者', a.conn, 0, { x: x - .1, z });
    const old = w.join('旧邻居', conn, 0, { x: x - AOI_CELL_SIZE - 1, z });
    for (let i = 0; i < MAX_VISIBLE_PLAYERS + 2; i++) w.join('新人', conn, 0, { x: x + AOI_CELL_SIZE + .1, z });
    w.tick(50); w.tick(100);
    expect(a.known).toEqual(new Set([self, old]));
    a.controls.length = 0;
    w.moveTo(self, x + 1, z);
    w.tick(150);
    expect(a.controls.filter(m => m.t === 'leave' || m.t === 'enter').map(m => m.t)).toEqual(['leave', 'enter']);
    expect(a.known.has(old)).toBe(false);
    expect(a.known.size).toBe(MAX_VISIBLE_PLAYERS + 1);
    release();
    expect(a.frames[0].entities).toHaveLength(MAX_VISIBLE_PLAYERS + 1);
    expect(w.syncStats.revisionCauses.crossCell).toBe(1);
  });

  it('跨出后原编号返回密集区并阵亡，延迟快照不能覆盖重新入场的血量和位置', () => {
    const { w, release } = delayedWorld(), a = recorder(), conn = { send() {} };
    const x = 4 * AOI_CELL_SIZE, z = 70;
    w.join('观察者', a.conn, 0, { x: x - AOI_CELL_SIZE - .1, z });
    const target = w.join('边缘', conn, 0, { x: x - .1, z }, 1, undefined, undefined, profile(2));
    const enemy = w.join('敌人', conn, 0, { x: x - 1.4, z }, 100, undefined, undefined, profile(3, 'tidebound'));
    for (let i = 0; i < MAX_VISIBLE_PLAYERS + 2; i++) w.join('邻居', conn, 0, { x: AOI_CELL_SIZE + 1, z });
    w.tick(50); w.tick(100);
    w.moveTo(target, x + .1, z);
    w.tick(150);
    expect(a.known.has(target)).toBe(false);
    w.moveTo(target, x - 2, z);
    w.tick(200); w.tick(250);
    w.setTarget(enemy, target); w.tick(300);
    expect(w.getPlayer(target)!.dead).toBe(true);
    release();
    const entries = a.controls.flatMap(m => m.t === 'enter' ? m.entities : []).filter(e => e.id === target);
    expect(entries).toHaveLength(2);
    const entry = entries[1];
    expect(entry).toMatchObject({ hp: 0, state: STATE_DEAD });
    expect(a.frames[0].entities.find(s => s[0] === target)).toEqual([target, entry.x, z, STATE_DEAD, 0]);
    release();
    expect(a.frames[1].entities.find(s => s[0] === target)).toEqual([target, entry.x, z, STATE_DEAD, 0]);
  });

  it('同编号离开再回来后阵亡，增量与完整修复的名单、战斗和后续状态一致', () => {
    function replay(enabled: boolean) {
      vi.stubEnv('SYNC_DELTA_REPAIR', enabled ? '1' : '0');
      const { w, release } = delayedWorld(), a = recorder(), conn = { send() {} };
      vi.unstubAllEnvs();
      const x = 4 * AOI_CELL_SIZE, z = 70;
      w.join('观察者', a.conn, 0, { x: x - AOI_CELL_SIZE - .1, z });
      const target = w.join('边缘', conn, 0, { x: x - .8, z }, 1, undefined, undefined, profile(2));
      const enemy = w.join('敌人', conn, 0, { x: x - 1.4, z }, 100, undefined, undefined, profile(3, 'tidebound'));
      w.tick(50); w.tick(100); release();
      w.moveTo(target, x + .1, z);
      w.tick(150); w.tick(200); w.tick(250);
      expect(a.known.has(target)).toBe(false);
      w.moveTo(target, x - 1, z);
      w.tick(300);
      expect(a.known.has(target)).toBe(true);
      w.setTarget(enemy, target);
      w.tick(350);
      release();
      expect(a.frames[1].base).toBe(enabled ? a.frames[0].seq : 0);
      const dead = a.frames[1].entities.find(e => e[0] === target)!;
      expect(dead.slice(3)).toEqual([STATE_DEAD, 0]);
      release();
      const current = new Map(a.frames.flatMap(frame => frame.entities.map(e => [e[0], e] as const)));
      return { known: a.known, current, dead, battle: w.getVitals(target) };
    }
    expect(replay(true)).toEqual(replay(false));
  });

  it.each([true, false])('后台名单 %s：新邻居投递时移动、下次采样前返回原位，增量仍补发一次原位', workerViews => {
    const { w, release } = delayedWorld(workerViews), a = recorder(), conn = { send() {} };
    const at = { x: 70, z: 70 };
    w.join('观察者', a.conn, 0, at);
    for (let i = 0; i < MAX_VISIBLE_PLAYERS; i++) w.join('远处', conn, 0, { x: 78, z: 70 });
    const other = w.join('脚边', conn, 0, at);
    expect(a.known.has(other)).toBe(false);
    a.controls.length = 0;
    w.tick(50); w.tick(100);
    w.moveTo(other, 70.2, 70);
    w.tick(150); release();
    expect(a.controls.filter(m => m.t === 'enter' || m.t === 'leave')).toMatchObject([
      { t: 'leave' }, { t: 'enter', entities: [{ id: other, x: 70.2 }] },
    ]);
    expect(w.syncStats.appliedViews > 0).toBe(workerViews);
    expect(w.syncStats.patchedEntries > 0).toBe(workerViews);
    expect(a.frames[0].entities.find(s => s[0] === other)?.[1]).toBe(70.2);
    w.moveTo(other, 70, 70);
    w.tick(200); release();
    expect(a.frames[1].base).toBe(a.frames[0].seq);
    expect(a.frames[1].entities.find(s => s[0] === other)?.[1]).toBe(70);
    w.tick(250); w.tick(300); release();
    expect(a.frames[2].entities.some(s => s[0] === other)).toBe(false);
  });

  it('被慢连接拒绝的完整修复只计尝试，恢复后再独立建立关键帧', () => {
    const { w, release } = delayedWorld(), a = recorder(), b = recorder();
    const self = w.join('甲', a.conn, 0, { x: 70, z: 70 });
    const other = w.join('乙', b.conn, 0, { x: 71, z: 70 });
    w.tick(50); w.tick(100);
    w.requestKeyframe(self); w.requestKeyframe(other);
    a.socket.blocked = true;
    release();
    expect(w.syncStats).toMatchObject({ repairedFrames: 2, sentRepairedFrames: 1 });
    expect(w.syncStats).toMatchObject({ preparedViews: 2, appliedViews: 0 });
    expect(w.syncStats.revisionCauses.keyframe).toBe(2);
    a.socket.blocked = false;
    w.tick(150); w.tick(200); release();
    expect(a.frames[0].base).toBe(0);
    expect(w.syncStats).toMatchObject({ repairedFrames: 2, sentRepairedFrames: 1 });
  });

  it('后台采样后怪物入场只换怪物段，保留玩家增量且下一轮重新同步怪物', () => {
    const planner = new SnapshotPlanner();
    let release!: () => void;
    const workers: WorldCompute = { hasPaths: false, pathCapacity: 0, submit() {},
      sync: { status: 'idle', run(input, done) {
        const batch = planner.build(input);
        release = () => done(batch);
      } } };
    const w = new World(emptyMap(), () => .5, undefined, workers), a = recorder();
    const self = w.join('甲', a.conn, 0, { x: 70, z: 70 });
    w.join('乙', { send() {} }, 0, { x: 71, z: 70 });
    w.tick(50); w.tick(100); release();
    w.tick(150); w.tick(200);
    const wolf = w.spawnMonster(97, 97);
    release();
    expect(a.frames[1].base).toBe(a.frames[0].seq);
    expect(a.frames[1].entities.map(s => s[0])).toEqual([self, wolf]);
    expect(w.syncStats).toMatchObject({ repairedFrames: 0, monsterRepairs: 2 });
    w.tick(250); w.tick(300); release();
    expect(a.frames[2].base).toBe(a.frames[1].seq);
    expect(a.frames[2].entities.map(s => s[0])).toEqual([self, wolf]);
  });

  it.each([false, true])('后台名单 %s：接受单挑前排队的快照不能挤掉已进入视野的对手', workerViews => {
    const planner = new SnapshotPlanner();
    let release!: () => void;
    const workers: WorldCompute = { hasPaths: false, pathCapacity: 0, workerViews, submit() {},
      sync: { status: 'idle', run(input, done) { release = () => done(planner.build(input)); } } };
    const w = new World(emptyMap(), () => .99, undefined, workers), a = recorder(), b = recorder();
    const self = w.join('甲', a.conn, 0, { x: 70, z: 70 }, undefined, undefined, undefined, profile(1));
    const other = w.join('乙', b.conn, 0, { x: 82, z: 70 }, undefined, undefined, undefined, profile(2));
    for (let i = 0; i < MAX_VISIBLE_PLAYERS + 10; i++) w.join('邻人', { send() {} }, 0, { x: 70, z: 70 });
    expect(a.known.has(other)).toBe(true);
    w.tick(50); w.tick(100);
    w.duel(self, { t: 'duelInvite', targetId: other }, 101);
    const pending = a.controls.find(m => m.t === 'duelState');
    if (pending?.t !== 'duelState') throw new Error('邀请没有创建');
    w.duel(other, { t: 'duelReply', duelId: pending.state.duelId, accept: true }, 102);
    release();
    expect(a.known.has(other)).toBe(true);
    expect(a.known.size).toBe(MAX_VISIBLE_PLAYERS + 1);
    expect(a.frames.at(-1)?.entities.some(([id]) => id === other)).toBe(true);
    expect(a.frames.at(-1)?.base).toBe(0);
    expect(w.syncStats.pinnedRepairs).toBeGreaterThan(0);
    expect(w.syncStats.preparedViews > 0).toBe(workerViews);
  });

  it('人群重复点击脚下时，后来需要移动的人仍能在本步出发', () => {
    const workers: WorldCompute = { hasPaths: true, pathCapacity: 0, submit() { throw new Error('直线路径无须绕墙'); } };
    const w = new World(emptyMap(), Math.random, undefined, workers), conn = { send() {} };
    for (let i = 0; i < MAX_DIRECT_MOVES_PER_TICK; i++) {
      const id = w.join(String(i), conn, 0, { x: 70.5, z: 70.5 });
      w.moveTo(id, 70.5, 70.5);
    }
    const last = w.join('后来者', conn, 0, { x: 70.5, z: 70.5 });
    w.moveTo(last, 74.5, 70.5);
    w.tick(50);
    expect(w.getVitals(last)!.x).toBeGreaterThan(70.5);
  });

  it('同一步内的快速改向共用直线检查额度，超额的下一步再处理', () => {
    const workers: WorldCompute = { hasPaths: true, pathCapacity: 0, submit() { throw new Error('不应提交绕墙任务'); } };
    const w = new World(emptyMap(), Math.random, undefined, workers);
    const ids = Array.from({ length: MAX_DIRECT_MOVES_PER_TICK + 1 }, (_, i) =>
      w.join(String(i), { send() {} }, 0, { x: 70.5, z: 70.5 }));
    for (const id of ids) w.moveTo(id, 70.5, 70.5);
    w.tick(50);
    for (const id of ids) w.moveTo(id, 74.5, 70.5);
    w.tick(100);
    const moved = () => ids.filter(id => w.getVitals(id)!.x > 70.5).length;
    expect(moved()).toBe(MAX_DIRECT_MOVES_PER_TICK);
    w.tick(150);
    expect(moved()).toBe(ids.length);
  });

  it('新移动意图或顶号使旧的后台绕墙结果失效', () => {
    const map = emptyMap(); map.blocked[70 * map.size + 72] = 1;
    let release!: () => void;
    const workers: WorldCompute = { hasPaths: true, pathCapacity: 16, submit(jobs, done) {
      release = () => done(jobs, jobs.map(j => ({ ...j, path: [j.from, { x: 70, z: 65 }, j.to] })));
    } };
    const w = new World(map, Math.random, undefined, workers);
    const id = w.join('甲', { send() {} }, 0, { x: 70.5, z: 70.5 });
    w.moveTo(id, 74.5, 70.5); w.tick(50);
    w.moveTo(id, 68.5, 70.5); release(); w.tick(150);
    expect(w.getPlayer(id)!.x).toBeLessThan(70.5);
    w.moveTo(id, 74.5, 70.5); w.tick(300);
    w.disconnect(id); w.reconnect(id, { send() {} }, 301);
    const before = w.getVitals(id);
    release(); w.tick(350);
    expect(w.getVitals(id)).toEqual(before);
  });

  it('计算线程中途离线，仍有效的寻路命令回到主线程，快照继续推进', () => {
    const map = emptyMap(); map.blocked[70 * map.size + 72] = 1;
    let online = true, fail!: () => void;
    const workers: WorldCompute = {
      get hasPaths() { return online; }, get pathCapacity() { return online ? 16 : 0; },
      sync: { status: 'offline', run() { throw new Error('离线线程不能接任务'); } },
      submit(jobs, done) { fail = () => { online = false; done(jobs, null); }; },
    };
    const w = new World(map, Math.random, undefined, workers), a = recorder();
    const id = w.join('旅人', a.conn, 0, { x: 70.5, z: 70.5 });
    w.moveTo(id, 74.5, 70.5); w.tick(50); fail();
    for (let now = 100; now <= 2000; now += 50) w.tick(now);
    expect(w.getVitals(id)).toMatchObject({ x: 74.5, z: 70.5 });
    expect(a.frames.at(-1)!.seq).toBeGreaterThan(1);
  });

  it('计算稍慢时在释放线程后立即取最新世界，多次错过的同步时刻只排一次', () => {
    const planner = new SnapshotPlanner(), times: number[] = [];
    let release: (() => void) | undefined;
    const workers: WorldCompute = { hasPaths: false, pathCapacity: 0, submit() {}, sync: {
      get status() { return release ? 'busy' : 'idle'; },
      run(input, done) {
        times.push(input.time);
        release = () => { release = undefined; done(planner.build(input)); };
      },
    } };
    const w = new World(emptyMap(), Math.random, undefined, workers), a = recorder();
    w.join('旅人', a.conn, 0, { x: 70, z: 70 });
    for (let now = 50; now <= 350; now += 50) w.tick(now);
    expect(times).toEqual([100]);
    release!();
    expect(times).toEqual([100, 350]);
    release!();
    expect(a.frames.map(s => s.seq)).toEqual([1, 2]);
    expect(w.syncStats).toMatchObject({ busyFrames: 2, coalescedFrames: 1 });
  });

  it('首片失败后整组回到关键帧；迟到回调不能重复投递或覆盖新一轮的名单', () => {
    const planner = new SnapshotPlanner(), a = recorder(), at = { x: 70, z: 70 };
    const releases: (() => void)[] = [];
    const workers: WorldCompute = { hasPaths: false, pathCapacity: 0, workerViews: true, submit() {}, sync: {
      status: 'idle', run(input, done) {
        const batch = planner.build(input);
        expect(input.rosters).toBeDefined();
        if (input.seq === 2) done(null, true);
        releases.push(() => done(batch, false));
      },
    } };
    const w = new World(emptyMap(), () => .5, undefined, workers);
    w.join('观察者', a.conn, 0, at);
    w.tick(50); w.tick(100); releases[0]();
    w.tick(150); w.tick(200);
    w.tick(250); w.tick(300);
    expect(releases).toHaveLength(2);
    releases[1]();
    expect(releases).toHaveLength(3);
    releases[1]();
    releases[2]();
    releases[2]();
    expect(a.frames.map(f => [f.seq, f.base])).toEqual([[1, 0], [2, 1], [3, 0]]);
  });

  it('一组阻塞时另一组仍按 10 Hz 投递，不消费另一组的怪物变更或跳过帧基线', () => {
    const plans = [new SnapshotPlanner(), new SnapshotPlanner()];
    const release: (() => void)[] = [];
    const workers: WorldCompute = { hasPaths: false, pathCapacity: 0, submit() {},
      sync: { status: 'idle', run(input, done) { done(plans[0].build(input)); } },
      syncAlt: {
        get status() { return release.length ? 'busy' : 'idle'; },
        run(input, done) { release.push(() => done(plans[1].build(input))); },
      } };
    const w = new World(emptyMap(), () => .5, undefined, workers), a = recorder(), b = recorder();
    const at = { x: 70, z: 70 };
    const id = w.join('甲', a.conn, 0, at);
    const other = w.join('乙', b.conn, 0, at);
    const [odd, even] = id % 2 ? [a, b] : [b, a];
    // 避开首个玩家在 97 ms 的错峰关键帧。
    w.tick(1050);
    const monster = w.spawnMonster(97, 97);
    for (let now = 1100; now <= 1300; now += 50) w.tick(now);
    expect(even.frames.map(f => f.time)).toEqual([1100, 1200, 1300]);
    expect(even.frames[0].entities.map(e => e[0])).toEqual(expect.arrayContaining([id, other, monster]));
    expect(odd.frames).toHaveLength(0);
    release.shift()!();
    expect(odd.frames[0].entities.map(e => e[0])).toContain(monster);
    release.shift()!();
    expect(odd.frames[1].entities.map(e => e[0])).toContain(monster);
    expect(odd.frames[1].base).toBe(odd.frames[0].seq);
    expect(w.syncStats).toMatchObject({ busyFrames: 2, coalescedFrames: 1 });
  });

  it('本人复活时清空两名邻居，即使人数差恰等于版本差也不能复用尸体快照', () => {
    const planner = new SnapshotPlanner();
    let release!: () => void;
    const workers: WorldCompute = { hasPaths: false, pathCapacity: 0, submit() {},
      sync: { status: 'idle', run(input, done) {
        const batch = planner.build(input);
        release = () => done(batch);
      } } };
    const w = new World(emptyMap(), () => .5, undefined, workers), a = recorder(), at = { x: 111.5, z: 111.5 };
    const self = w.join('守卫', a.conn, 0, at, 1, undefined, undefined, profile(301));
    w.join('邻人', { send() {} }, 0, at);
    const enemy = w.join('对手', { send() {} }, 0, at, 100, undefined, undefined, profile(302, 'tidebound'));
    w.setTarget(enemy, self); w.tick(50); w.tick(100);
    expect(w.getPlayer(self)!.dead).toBe(true);
    w.tick(50 + PLAYER_RESPAWN_MS);
    release();
    expect(a.frames[0].entities.map(s => s[0])).toEqual([self]);
    expect(a.frames[0].entities[0][3]).not.toBe(STATE_DEAD);
    expect(a.frames[0].time).toBe(50 + PLAYER_RESPAWN_MS);
    expect(w.syncStats.revisionCauses.respawn).toBe(1);
  });

  it.each([false, true])('后台名单 %s：刚选中的陌生人已用同一 id 回村时，旧帧的尸体不会覆盖新造型', workerViews => {
    const planner = new SnapshotPlanner();
    let release: (() => void) | undefined;
    const workers: WorldCompute = { hasPaths: false, pathCapacity: 0, workerViews, submit() {}, sync: {
      get status() { return release ? 'busy' : 'idle'; },
      run(input, done) { const batch = planner.build(input); release = () => { release = undefined; done(batch); }; },
    } };
    const w = new World(emptyMap(), () => .5, undefined, workers), a = recorder(), at = { x: 111.5, z: 111.5 };
    w.join('观察者', a.conn, 0, at);
    for (let i = 0; i < MAX_VISIBLE_PLAYERS; i++) w.join('邻人', { send() {} }, 0, { x: 91.5, z: 91.5 });
    const target = w.join('守卫', { send() {} }, 0, at, 1, undefined, undefined, profile(301));
    const enemy = w.join('对手', { send() {} }, 0, at, 100, undefined, undefined, profile(302, 'tidebound'));
    w.setTarget(enemy, target); w.tick(50); w.tick(100);
    expect(w.getPlayer(target)!.dead).toBe(true);
    expect(a.known.has(target)).toBe(false);
    w.tick(50 + PLAYER_RESPAWN_MS);
    expect(w.getPlayer(target)!.dead).toBe(false);
    release!();
    expect(a.frames[0].entities.some(s => s[0] === target && s[3] === STATE_DEAD)).toBe(false);
  });
});
