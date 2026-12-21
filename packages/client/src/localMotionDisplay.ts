import { CORRECTION_THRESHOLD, DODGE_DISTANCE, JUMP_DISTANCE, JUMP_REPLY_GRACE_MS, SKILLS, straightMotionDestination } from '@mmo/shared';
import type { CombatMotion, Pathfinder, Point } from '@mmo/shared';

interface Route { points: Point[]; length: number }
type PredictedSkill = 'jump' | 'dodge';
type MotionDisplayState =
  | { phase: 'prepare'; skill: PredictedSkill; start: number; last: number; until: number; run?: Route }
  | { phase: 'travel'; route: Route | null; firstFrame?: number; until: number }
  | { phase: 'recover'; last: number; until: number };

const RECOVERY_MS = 150;
/** 只保留直达的微小停步误差，下一次走位每米最多消化 25 厘米。 */
const MAX_STOP_OFFSET = .2;
const OFFSET_PER_METRE = .25;

/** 本人脚下实际画出的位置。寻路、快照比较和交互距离始终读取 LocalPlayer 的模拟位置。 */
export class LocalMotionDisplay implements Point {
  x = 0;
  z = 0;
  yaw?: number;
  private pendingSkill?: PredictedSkill;
  private state?: MotionDisplayState;
  /** 仅在保留停步误差时记录上帧的模拟位置。 */
  private stopReference?: Point;
  /** 恢复走位时供朝向和步频使用，不包含画面补差。 */
  travel?: Point;
  /** 跳跃等待期间可以记住新的普通移动目的地。 */
  get awaitingReply(): boolean { return this.pendingSkill === 'jump'; }
  get awaitingDodge(): boolean { return this.pendingSkill === 'dodge'; }
  get dodgeInputBlocked(): boolean { return this.awaitingDodge && this.preparing; }
  get awaitingMotion(): boolean { return this.pendingSkill !== undefined; }
  get preparing(): boolean { return this.state?.phase === 'prepare'; }

  constructor(private readonly finder: Pathfinder) {}

  reset(x: number, z: number): void {
    this.x = x; this.z = z;
    this.stopReference = this.travel = undefined;
    this.yaw = undefined;
    this.state = undefined;
    this.pendingSkill = undefined;
  }

  /** 返回是否可直接采用确认坐标。只在已经画出停步位置时固定双脚。 */
  alignStop(predicted: Point, x: number, z: number, snapDistance: number): boolean {
    const distance = Math.hypot(x - predicted.x, z - predicted.z);
    if (distance > MAX_STOP_OFFSET + 1e-9 || !this.finder.lineOfSight(predicted.x, predicted.z, x, z)) return false;
    // 连续轻点可能在两次绘制之间完成。先按本段实际位移消除上次的偏差，再核对新落点。
    if (this.stopReference) this.resumeFromStop(predicted, this.stopReference);
    // 确认早于停步后的第一帧时，直接画出已确认的落点，避免先画预测点再回拉。
    if (!this.stopReference && (distance <= snapDistance || this.x !== predicted.x || this.z !== predicted.z)) return true;
    if (this.state || this.pendingSkill ||
        Math.hypot(x - this.x, z - this.z) > MAX_STOP_OFFSET + 1e-9 ||
        (this.stopReference && !this.finder.lineOfSight(this.x, this.z, x, z))) return false;
    this.stopReference = { x, z };
    return true;
  }

  /** 按实际走过的距离消除偏差，站着不动或连续轻点时不会按时间漂移。 */
  private resumeFromStop(to: Point, last: Point): void {
    const travel = Math.hypot(to.x - last.x, to.z - last.z);
    if (!travel) return;
    this.travel = { x: to.x - last.x, z: to.z - last.z };
    const dx = this.x - last.x, dz = this.z - last.z;
    const offset = Math.hypot(dx, dz);
    if (offset > travel * OFFSET_PER_METRE) {
      const left = 1 - travel * OFFSET_PER_METRE / offset;
      const x = to.x + dx * left, z = to.z + dz * left;
      if (this.finder.lineOfSight(this.x, this.z, x, z) && this.finder.lineOfSight(x, z, to.x, to.z)) {
        this.x = x; this.z = z;
        last.x = to.x; last.z = to.z;
        return;
      }
    }
    // 贴墙时优先回到已验证的上一落点，下一帧再沿真实路线前进。
    const direct = this.finder.lineOfSight(this.x, this.z, to.x, to.z);
    this.x = direct ? to.x : last.x;
    this.z = direct ? to.z : last.z;
    this.stopReference = undefined;
  }

  prepare(yaw: number, now: number, speedFactor = 1): void {
    this.prepareMotion('jump', yaw, now, speedFactor);
  }

  prepareDodge(yaw: number, now: number, speedFactor = 1): void {
    this.prepareMotion('dodge', yaw, now, speedFactor);
  }

  private prepareMotion(skill: PredictedSkill, yaw: number, now: number, speedFactor: number): void {
    this.stopReference = undefined;
    this.pendingSkill = skill;
    this.yaw = yaw;
    // 只预测画面：与服务端用同一条逐段阻挡规则，真实坐标仍等待权威确认。
    const from = { x: this.x, z: this.z };
    const distance = skill === 'jump' ? JUMP_DISTANCE : DODGE_DISTANCE;
    const to = straightMotionDestination(from, { x: Math.sin(yaw), z: Math.cos(yaw) }, distance * speedFactor,
      (x, z, nx, nz) => this.finder.lineOfSight(x, z, nx, nz));
    const length = Math.hypot(to.x - from.x, to.z - from.z);
    const run = length > 0 ? { points: [from, to], length } : undefined;
    this.state = { phase: 'prepare', skill, start: now, last: now, until: now + SKILLS[skill].durationMs, run };
  }

  reject(now: number, skill: PredictedSkill = 'jump'): void {
    if (this.pendingSkill !== skill) return;
    this.pendingSkill = undefined;
    if (this.state?.phase === 'prepare') this.recover(now);
  }

  accept(motion: CombatMotion, now: number): void {
    this.stopReference = undefined;
    const requested = this.pendingSkill === motion.skill;
    // 被震退会抢占预备姿势，之前发出的跳跃或闪避仍要等自己的应答。
    if (requested) this.pendingSkill = undefined;
    if (!requested) {
      this.state = undefined;
      this.yaw = undefined;
      return;
    }
    if (now >= motion.until) {
      this.recover(now);
      return;
    }
    const dx = motion.to.x - motion.from.x, dz = motion.to.z - motion.from.z;
    this.yaw = Math.atan2(dx, dz);
    // 从上一帧实际画出的位置和时间接上，确认到达的那一帧也有前进量。
    const firstFrame = this.state?.phase === 'prepare' && this.state.run
      ? (this.state.last === this.state.start ? now : this.state.last) : undefined;
    const limit = Math.max(motion.skill === 'jump' ? JUMP_DISTANCE : DODGE_DISTANCE, Math.hypot(dx, dz)) + CORRECTION_THRESHOLD;
    this.state = { phase: 'travel', route: this.routeTo(motion.to, limit), firstFrame, until: motion.until };
  }

  update(simulated: Point, now: number, correcting = false): void {
    this.travel = undefined;
    if (correcting) this.stopReference = undefined;
    if (this.stopReference) return this.resumeFromStop(simulated, this.stopReference);
    const state = this.state;
    if (!state) this.yaw = undefined;
    if (state?.phase === 'prepare') {
      if (state.run) {
        this.sample(state.run, Math.max(0, Math.min(1, (now - state.start) / SKILLS[state.skill].durationMs)));
        state.last = now;
      }
      // 网络稍慢时先停在预览落点，等确认接上，避免退回普通跑步位置后再次前冲。
      if (now >= state.until + JUMP_REPLY_GRACE_MS) this.recover(now);
      return;
    }
    if (state?.phase === 'travel' && now < state.until && state.route) {
      state.firstFrame ??= now;
      this.sample(state.route, (now - state.firstFrame) / (state.until - state.firstFrame));
      return;
    }
    if (state?.phase === 'recover' && now < state.until) {
      const fraction = Math.max(0, (now - state.last) / (state.until - state.last));
      state.last = now;
      if (this.finder.lineOfSight(this.x, this.z, simulated.x, simulated.z)) {
        this.x += (simulated.x - this.x) * fraction;
        this.z += (simulated.z - this.z) * fraction;
        return;
      }
      const route = this.routeTo(simulated, Infinity);
      if (route) { this.sample(route, fraction); return; }
    }
    if (state && now >= state.until) { this.state = undefined; this.yaw = undefined; }
    this.x = simulated.x; this.z = simulated.z;
  }

  private recover(now: number): void {
    this.yaw = undefined;
    this.state = { phase: 'recover', last: now, until: now + RECOVERY_MS };
  }

  private routeTo(to: Point, limit: number): Route | null {
    const direct = Math.hypot(to.x - this.x, to.z - this.z);
    if (this.finder.lineOfSight(this.x, this.z, to.x, to.z))
      return { points: [{ x: this.x, z: this.z }, to], length: direct };
    // 低帧率下服务器有时已跑在前面。直达可以平滑接上，绕墙的视觉修正只允许短路。
    if (direct > limit) return null;
    const points = this.finder.findPath(this.x, this.z, to.x, to.z);
    if (!points) return null;
    let length = 0;
    for (let i = 1; i < points.length; i++) {
      const a = points[i - 1], b = points[i];
      length += Math.hypot(b.x - a.x, b.z - a.z);
      if (length > limit || !this.finder.lineOfSight(a.x, a.z, b.x, b.z)) return null;
    }
    return { points, length };
  }

  private sample(route: Route, fraction: number): void {
    let distance = route.length * fraction;
    for (let i = 1; i < route.points.length; i++) {
      const a = route.points[i - 1], b = route.points[i];
      const segment = Math.hypot(b.x - a.x, b.z - a.z);
      if (segment > 0 && distance < segment) {
        this.x = a.x + (b.x - a.x) * distance / segment;
        this.z = a.z + (b.z - a.z) * distance / segment;
        return;
      }
      distance -= segment;
    }
    const end = route.points[route.points.length - 1];
    this.x = end.x; this.z = end.z;
  }
}
