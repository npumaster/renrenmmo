import {
  CLIENT_INTERACTION_RANGE,
  CLIENT_MOVE_DISTANCE,
  CLIENT_WORK_STANCE_RANGE,
  CORRECTION_THRESHOLD,
  INTERACTION_RANGE,
  isValidMoveTarget,
  isWalkable,
  keyboardDistance,
  MOVE_SPEED,
  MOVE_STOP_TIMEOUT_MS,
  Pathfinder,
  setPath,
  sampleCombatMotion,
  stepMover,
  TICK_MS,
  WORK_STANCE_RANGE,
} from '@mmo/shared';
import type { CombatMotion, GameMap, Mover, Point } from '@mmo/shared';
import { LocalMotionDisplay } from './localMotionDisplay';

interface TrailPoint extends Point {
  time: number;
}

/** 记住最近这么久走过的位置，用来判断服务端是不是只是比本地慢一点。 */
const TRAIL_MS = 2000;
const TRAIL_SPACING = 0.25;
/** 跟随服务端位置时的平滑程度。 */
const FOLLOW_SHARPNESS = 10;
const SETTLED_DISTANCE = 0.05;
/** 快照坐标按两厘米取整，停步不必花多帧追赶一个量化单位。 */
const STOP_SNAP_DISTANCE = 0.02;
const STOP_SHARPNESS = 16;

/**
 * 本地玩家：点击后不等服务器，立刻按同一套寻路规则开始走（本地预测）。
 *
 * 服务端收到 moveTo 有延迟，所以它的位置总是落在本地位置后面一小段。
 * 只要服务端位置在本地“最近走过的轨迹”或“接下来要走的路径”附近，就认为预测是对的。
 * 偏离太远时放弃预测，改为平滑地跟随服务端位置，直到追上为止。
 */
export class LocalPlayer implements Mover {
  speedFactor = 1;
  x = 0;
  z = 0;
  path: Point[] | null = null;
  pathIndex = 0;
  moving = false;
  /** 预测被服务端纠正的次数。 */
  corrections = 0;

  private motion?: CombatMotion;
  private jumpRunPath: Point[] | null = null;
  private keyboardAt?: number;
  private keyboardArrivedAt?: number;
  private stopRequestedAt?: number;
  private pendingStop?: { seq: number; expires: number };
  private confirmedThrough = -Infinity;
  private motionUntil = -Infinity;
  get inCombatMotion(): boolean { return !!this.motion; }
  get jumping(): boolean { return this.motion?.skill === 'jump'; }
  /** 腾空期间以权威落点规划下一段，避免目标落在身后。 */
  get steeringOrigin(): Point { return this.motion?.to ?? this; }
  cancelJumpRun(): boolean {
    const continuing = this.jumpRunPath !== null && this.path === this.jumpRunPath;
    if (!this.jumping && !this.display.awaitingReply && !continuing) return false;
    this.stopMovement();
    return true;
  }
  /** 已获确认的跳跃或翻滚会继续到落点，只取消后续行走。 */
  stopMovement(now = performance.now(), seq?: number, jumpGoal?: Point | null): void {
    if (seq !== undefined) this.advanceKeyboard(now, jumpGoal);
    if (!this.motion) {
      this.path = null; this.moving = false; this.following = false;
    }
    this.keyboardAt = undefined;
    this.pendingStop = seq !== undefined && !this.motion ? { seq, expires: now + MOVE_STOP_TIMEOUT_MS } : undefined;
    this.jumpRunPath = null;
    this.stopRequestedAt = now;
  }

  /** 帧边界和输入边界共用计时起点。两次渲染之间也可以完成一次按下、改向和松开。 */
  advanceKeyboard(now: number, jumpGoal?: Point | null): void {
    if (this.motion?.skill === 'jump' && now >= this.motion.until) {
      this.finishMotion(this.motion, jumpGoal, true);
    }
    if (this.keyboardAt === undefined || now <= this.keyboardAt) return;
    // 即使渲染帧间隔超过 100 毫秒，也只走已经提交的这一段，到拐点就停。
    const distance = keyboardDistance(this.keyboardAt, now, this.speedFactor);
    this.keyboardAt = now;
    const { x, z, moving } = this;
    this.moving = stepMover(this, distance);
    this.keyboardArrivedAt = moving && !this.moving && (this.x !== x || this.z !== z) ? now : undefined;
  }

  /** 用服务端原始时间隔开后台线程仍在编码的旧快照，不受时钟偏移重新估算影响。 */
  confirmStop(seq: number, time: number, x: number, z: number): void {
    if (this.pendingStop?.seq !== seq || performance.now() >= this.pendingStop.expires ||
        this.motion || !isWalkable(this.map, x, z)) return;
    this.pendingStop = undefined;
    this.confirmedThrough = time;
    this.serverSampleAt = -Infinity;
    this.reconcile(x, z, false, true);
  }

  /** 确认腾空后从权威落点寻路。试探新目的地时保留当前路线。 */
  findMovePath(x: number, z: number, from: Point = this.motion?.to ?? this, maxExpansions?: number): Point[] | null {
    if (!isValidMoveTarget(this.map, from.x, from.z, x, z, CLIENT_MOVE_DISTANCE)) return null;
    return this.pathfinder.findPath(from.x, from.z, x, z, maxExpansions);
  }
  readonly display: LocalMotionDisplay;

  setCombatMotion(motion: CombatMotion, now = performance.now()): void {
    this.display.accept(motion, now);
    this.serverSampleAt = -Infinity;
    this.keyboardAt = undefined;
    this.pendingStop = undefined;
    this.jumpRunPath = null;
    if (motion.skill !== 'jump') this.stopRequestedAt = undefined;
    this.path = null; this.following = false; this.trail.length = 0;
    this.motion = motion; this.motionUntil = motion.until; this.moving = true;
  }

  private readonly pathfinder: Pathfinder;
  private trail: TrailPoint[] = [];
  private following = false;
  private correctionPath: Point[] | null = null;
  private correctionIndex = 1;
  /** 纠正坐标时保留上一次的主动朝向，避免把回拉当成反向输入。 */
  get correcting(): boolean { return this.following; }
  private serverX = 0;
  private serverZ = 0;
  private serverMoving = false;
  private serverSampleAt = -Infinity;
  private stanceAfter = -Infinity;

  /** 两端都已站在操作点才可省略寻路，开工还要等本次意图之后的本人快照。 */
  atWorkStance(at: Point, since = -Infinity): boolean {
    return this.standingAt(at, since, CLIENT_WORK_STANCE_RANGE, WORK_STANCE_RANGE);
  }

  /** 点火、休息和开箱也要等本人站定，但允许在普通交互范围内操作。 */
  atInteractionStance(at: Point, since: number): boolean {
    return this.standingAt(at, since, CLIENT_INTERACTION_RANGE, INTERACTION_RANGE);
  }

  private standingAt(at: Point, since: number, localRange: number, serverRange: number): boolean {
    return !this.hasMovement && !this.motion && !this.pendingStop && !this.display.awaitingMotion &&
      !this.serverMoving && this.serverSampleAt >= Math.max(since, this.stanceAfter) &&
      Math.hypot(this.x - at.x, this.z - at.z) <= localRange &&
      Math.hypot(this.serverX - at.x, this.serverZ - at.z) <= serverRange;
  }

  constructor(private readonly map: GameMap) {
    this.pathfinder = new Pathfinder(map);
    this.display = new LocalMotionDisplay(this.pathfinder);
  }

  /** 刚下达路径或正在跟随服务器纠正时，moving 还可能没在下一帧变成 true。 */
  get hasMovement(): boolean {
    return this.moving || this.path !== null || this.following;
  }

  /** 等待确认时可能已跑到终点，服务器的跳跃路线也可能正好经过它。 */
  reachesMoveGoal(goal: Point, jump: CombatMotion): boolean {
    return Math.hypot(goal.x - this.x, goal.z - this.z) <= SETTLED_DISTANCE ||
      distanceToSegment(goal.x, goal.z, jump.from.x, jump.from.z, jump.to.x, jump.to.z) <= SETTLED_DISTANCE;
  }

  /** 直接放到某个位置（进入世界时）。 */
  place(x: number, z: number): void {
    this.display.reset(x, z);
    this.motion = undefined; this.motionUntil = -Infinity;
    this.x = x;
    this.z = z;
    this.serverX = x;
    this.serverZ = z;
    this.serverMoving = false;
    this.serverSampleAt = -Infinity;
    this.stanceAfter = -Infinity;
    this.path = null;
    this.jumpRunPath = null;
    this.stopRequestedAt = undefined;
    this.keyboardAt = undefined;
    this.pendingStop = undefined;
    this.confirmedThrough = -Infinity;
    this.moving = false;
    this.following = false;
    this.trail = [];
  }

  /** 尝试朝 (x, z) 移动。目标无效或走不到时返回 false，这时不应该发给服务器。 */
  requestMove(x: number, z: number): boolean {
    if (this.motion) return false;
    const path = this.findMovePath(x, z);
    if (!path) return false;
    this.followMovePath(path);
    return true;
  }

  followMovePath(path: Point[], jumpRun = false, keyboardAt?: number): void {
    setPath(this, path);
    // 贴墙时必须走到拐点才能提交下一段。跑动中同一次更新走完前段且成功续行，
    // 保持已有跑姿。当前位置仍是拐点，不把上段剩余时间算进新路段。
    if (this.path && keyboardAt !== undefined && this.keyboardAt === keyboardAt &&
        this.keyboardArrivedAt === keyboardAt) this.moving = true;
    this.keyboardArrivedAt = undefined;
    // moveTo 在下一次服务器步进才处理。一帧就能走完的短路段也不能接受起步时在途的站定快照。
    if (this.path) this.stanceAfter = performance.now() + TICK_MS;
    this.keyboardAt = keyboardAt;
    this.pendingStop = undefined;
    this.jumpRunPath = jumpRun ? this.path : null;
    this.stopRequestedAt = undefined;
    this.following = false;
  }

  /** 收到快照里自己的权威位置。 */
  onServerState(x: number, z: number, moving: boolean, sampleTime = Infinity, serverTime = sampleTime): void {
    if (this.motion || sampleTime < this.motionUntil || serverTime <= this.confirmedThrough) return;
    if (this.pendingStop) {
      if (performance.now() < this.pendingStop.expires) return;
      this.pendingStop = undefined;
    }
    // 校正途中，同一落点的快照逐轴取整，不能用它覆盖更精确的停步确认。
    if (this.following && this.stopRequestedAt !== undefined && !moving && !this.serverMoving &&
        Math.abs(x - this.serverX) < STOP_SNAP_DISTANCE && Math.abs(z - this.serverZ) < STOP_SNAP_DISTANCE) return;
    // 贴着格子边缘的坐标可能向上取整进墙。只在快照的半个量化单位内向原格回退。
    if (!isWalkable(this.map, x, z)) {
      const dx = x - STOP_SNAP_DISTANCE / 2, dz = z - STOP_SNAP_DISTANCE / 2;
      if (isWalkable(this.map, dx, z)) x = dx;
      else if (isWalkable(this.map, x, dz)) z = dz;
      else if (isWalkable(this.map, dx, dz)) { x = dx; z = dz; }
      else return;
    }
    const stopped = this.stopRequestedAt !== undefined && sampleTime >= this.stopRequestedAt && !moving && !this.hasMovement;
    this.serverSampleAt = Number.isFinite(sampleTime) ? sampleTime : performance.now();
    this.reconcile(x, z, moving, stopped);
  }

  private reconcile(x: number, z: number, moving: boolean, stopped: boolean): void {
    const changed = x !== this.serverX || z !== this.serverZ;
    this.serverX = x;
    this.serverZ = z;
    this.serverMoving = moving;
    if (this.following) {
      if (!changed) return;
    } else {
      if (stopped && this.display.alignStop(this, x, z, STOP_SNAP_DISTANCE)) {
        this.x = x; this.z = z;
        this.stopRequestedAt = undefined;
        return;
      }
      if (!stopped && this.distanceToPrediction(x, z) <= CORRECTION_THRESHOLD) return;
      this.keyboardAt = undefined;
      this.following = true;
      this.path = null;
      this.corrections++;
    }
    // 最多在快照变化时寻路一次，独立于玩家主动提交的移动路线。
    this.correctionPath = this.pathfinder.findPath(this.x, this.z, x, z);
    this.correctionIndex = 1;
  }

  /** 落地可能先于松键、换向或下一次渲染。续行只从权威落地时刻开始。 */
  private finishMotion(motion: CombatMotion, jumpGoal: Point | null | undefined, keyboard: boolean): void {
    this.motion = undefined;
    this.x = this.serverX = motion.to.x;
    this.z = this.serverZ = motion.to.z;
    this.moving = this.serverMoving = false;
    const path = motion.skill === 'jump' && jumpGoal && this.findMovePath(jumpGoal.x, jumpGoal.z);
    if (path) {
      this.followMovePath(path, true, keyboard ? motion.until : undefined);
      this.moving = this.path !== null;
    }
  }

  update(dt: number, now: number, jumpGoal?: Point | null, keyboard = false): void {
    const wasMoving = this.hasMovement;
    const wasCorrecting = this.following;
    if (this.motion) {
      const motion = this.motion;
      if (now < motion.until) {
        const point = sampleCombatMotion(motion, now);
        this.x = point.x; this.z = point.z; this.moving = true;
      } else {
        this.finishMotion(motion, jumpGoal, keyboard);
        if (keyboard) this.advanceKeyboard(now);
        else if (this.path) {
          const remaining = Math.min(dt, (now - motion.until) / 1000);
          this.moving = stepMover(this, MOVE_SPEED * this.speedFactor * remaining);
        }
      }
    } else if (this.following) {
      const aligningStop = this.stopRequestedAt !== undefined && !this.serverMoving;
      const settled = this.followServer(dt, aligningStop);
      this.moving = !settled && !aligningStop;
      if (settled && !this.serverMoving) {
        this.following = false;
        this.stopRequestedAt = undefined;
      }
    } else if (this.keyboardAt !== undefined) {
      this.advanceKeyboard(now);
    } else {
      this.moving = stepMover(this, MOVE_SPEED * this.speedFactor * dt);
    }
    if (!this.path) this.jumpRunPath = null;
    if (wasMoving && !this.hasMovement) this.stanceAfter = Math.max(this.stanceAfter, now);
    this.recordTrail(now);
    this.display.update(this, now, wasCorrecting);
  }

  private followServer(dt: number, stopping: boolean): boolean {
    const route = this.correctionPath;
    const corner = route && this.correctionIndex < route.length - 1 ? route[this.correctionIndex] : null;
    const distance = Math.hypot(this.serverX - this.x, this.serverZ - this.z);
    // 不连通的权威位置只能直接重置，不能插值穿墙。
    if (!route || (!corner && distance <= (stopping ? STOP_SNAP_DISTANCE : SETTLED_DISTANCE))) {
      this.x = this.serverX; this.z = this.serverZ;
      return true;
    }
    const k = 1 - Math.exp(-(stopping ? STOP_SHARPNESS : FOLLOW_SHARPNESS) * dt);
    const dx = (corner?.x ?? this.serverX) - this.x, dz = (corner?.z ?? this.serverZ) - this.z;
    // 一帧最多到下一个折点。即便低帧率也不把拐角两侧用一条直线连起来。
    const length = Math.hypot(dx, dz);
    const step = corner ? Math.max(distance * k, MOVE_SPEED * dt) : distance * k;
    if (corner && length <= step) {
      this.x = corner.x; this.z = corner.z;
      this.correctionIndex++;
    } else {
      this.x += dx * (step / length); this.z += dz * (step / length);
    }
    return false;
  }

  private recordTrail(now: number): void {
    const trail = this.trail;
    while (trail.length > 0 && trail[0].time < now - TRAIL_MS) trail.shift();
    const last: TrailPoint | undefined = trail[trail.length - 1];
    if (!last || Math.hypot(this.x - last.x, this.z - last.z) >= TRAIL_SPACING) {
      trail.push({ x: this.x, z: this.z, time: now });
    }
  }

  /** (x, z) 到本地预测轨迹的最近距离：当前位置、最近走过的点、接下来要走的路径。 */
  private distanceToPrediction(x: number, z: number): number {
    let best = Math.hypot(x - this.x, z - this.z);
    for (const p of this.trail) best = Math.min(best, Math.hypot(x - p.x, z - p.z));
    if (this.path) {
      let ax = this.x;
      let az = this.z;
      for (let i = this.pathIndex; i < this.path.length; i++) {
        const b = this.path[i];
        best = Math.min(best, distanceToSegment(x, z, ax, az, b.x, b.z));
        ax = b.x;
        az = b.z;
      }
    }
    return best;
  }
}

function distanceToSegment(px: number, pz: number, ax: number, az: number, bx: number, bz: number): number {
  const dx = bx - ax;
  const dz = bz - az;
  const lengthSq = dx * dx + dz * dz;
  const t = lengthSq > 0 ? Math.min(1, Math.max(0, ((px - ax) * dx + (pz - az) * dz) / lengthSq)) : 0;
  return Math.hypot(px - (ax + dx * t), pz - (az + dz * t));
}
