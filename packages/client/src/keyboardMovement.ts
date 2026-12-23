import type { Point } from '@mmo/shared';

type MoveKey = 'KeyW' | 'KeyA' | 'KeyS' | 'KeyD' | 'KeyQ' | 'KeyE';
const LOOK_AHEAD = 4;
const RENEW_DISTANCE = 1.5;
const RENEW_INTERVAL_MS = 150;
const HEADING_CHANGE = 8 * Math.PI / 180;
// 墙角侧移约两个常速逻辑步，给两端换向的时间差留出余量。
const CORNER_STEP = .6;
/** 方向输入每次只找附近的小路；点地移动仍使用寻路器的完整预算。 */
export const DIRECTIONAL_PATH_MAX_EXPANSIONS = 256;

export function isMoveKey(code: string): code is MoveKey {
  return code === 'KeyW' || code === 'KeyA' || code === 'KeyS' || code === 'KeyD' ||
    code === 'KeyQ' || code === 'KeyE';
}

/** 只保存键盘意图；位置和碰撞仍由现有的 moveTo 路线处理。 */
export class KeyboardMovement {
  private readonly held = new Set<MoveKey>();
  private yielded = false;

  get active(): boolean { return this.held.size > 0 && !this.yielded; }

  press(code: MoveKey): boolean {
    if (this.held.has(code)) return false;
    this.held.add(code);
    return true;
  }

  release(code: MoveKey): boolean {
    if (!this.held.delete(code)) return false;
    if (this.held.size === 0) this.yielded = false;
    return true;
  }

  /** 点击接管后，必须先松开原有按键才能重新使用键盘。 */
  yieldToPointer(): boolean {
    const wasActive = this.active;
    if (this.held.size) this.yielded = true;
    return wasActive;
  }

  clear(): boolean {
    const wasActive = this.active;
    this.held.clear();
    this.yielded = false;
    return wasActive;
  }

  /** 镜头水平朝向决定屏幕上下左右；Q/E 分别等同于 W+A/W+D，斜向不会加速。 */
  direction(cameraYawDegrees: number): Point | null {
    if (!this.active) return null;
    const forward = Number(this.held.has('KeyW') || this.held.has('KeyQ') || this.held.has('KeyE')) -
      Number(this.held.has('KeyS'));
    const right = Number(this.held.has('KeyD') || this.held.has('KeyE')) -
      Number(this.held.has('KeyA') || this.held.has('KeyQ'));
    const length = Math.hypot(forward, right);
    if (!length) return null;
    const yaw = cameraYawDegrees * Math.PI / 180;
    return {
      x: (-Math.sin(yaw) * forward + Math.cos(yaw) * right) / length,
      z: (-Math.cos(yaw) * forward - Math.sin(yaw) * right) / length,
    };
  }
}

/** 无法短距离绕行时，退回到障碍前的直线落点。 */
export function straightMoveGoal(
  from: Point, direction: Point,
  lineOfSight: (ax: number, az: number, bx: number, bz: number) => boolean,
): Point | null {
  const at = (distance: number): Point => ({ x: from.x + direction.x * distance, z: from.z + direction.z * distance });
  const far = at(LOOK_AHEAD);
  if (lineOfSight(from.x, from.z, far.x, far.z)) return far;
  let clear = 0, blocked = LOOK_AHEAD;
  for (let i = 0; i < 8; i++) {
    const distance = (clear + blocked) / 2;
    const point = at(distance);
    if (lineOfSight(from.x, from.z, point.x, point.z)) clear = distance;
    else blocked = distance;
  }
  const distance = clear - 0.05;
  return distance >= 0.15 ? at(distance) : null;
}

/** 持续方向输入沿附近路径绕障；不能为了输入沿长墙大幅迂回。 */
export function directionalMovePlan(
  from: Point, direction: Point, findPath: (x: number, z: number, via?: Point) => Point[] | null,
  lineOfSight: (ax: number, az: number, bx: number, bz: number) => boolean,
): { goal: Point; path: Point[]; fallback: boolean } | null {
  const ahead = { x: from.x + direction.x * LOOK_AHEAD, z: from.z + direction.z * LOOK_AHEAD };
  const perpendicular = { x: -direction.z, z: direction.x };
  let via: Point | undefined;
  for (const lateral of [0, 1, -1, 2, -2]) {
    let goal = {
      x: ahead.x + perpendicular.x * lateral,
      z: ahead.z + perpendicular.z * lateral,
    };
    const path = findPath(goal.x, goal.z, via);
    if (!path || path.length < 2) continue;
    // A* 按格心连接相邻格。贴墙时从实际站位未必能直达第一拐点，先向拐点一侧让开。
    const first = path[1];
    if (via) {
      if (!lineOfSight(via.x, via.z, first.x, first.z)) continue;
      path.unshift({ x: from.x, z: from.z });
    } else if (!lineOfSight(from.x, from.z, first.x, first.z)) {
      const side = (first.x - from.x) * perpendicular.x + (first.z - from.z) * perpendicular.z;
      const magnitude = Math.hypot(direction.x, direction.z);
      if (!magnitude) return null;
      const scale = (side >= 0 ? CORNER_STEP : -CORNER_STEP) / magnitude;
      const dx = perpendicular.x * scale, dz = perpendicular.z * scale;
      const turn = { x: from.x + dx, z: from.z + dz };
      if (lineOfSight(from.x, from.z, turn.x, turn.z) && lineOfSight(turn.x, turn.z, first.x, first.z)) {
        path.splice(1, 0, turn);
      } else {
        // 这侧也被挡住时，从另一侧尝试剩余候选，不增加寻路次数。侧移段计入总长度。
        const other = { x: from.x - dx, z: from.z - dz };
        if (lineOfSight(from.x, from.z, other.x, other.z)) via = other;
        continue;
      }
    }
    // A* 的最后两格相邻时，原始终点可能太贴墙，无法从拐点直达。改试同一格的中心。
    if (path.length > 2) {
      const bend = path[path.length - 2];
      if (!lineOfSight(bend.x, bend.z, goal.x, goal.z)) {
        goal = { x: Math.floor(goal.x) + .5, z: Math.floor(goal.z) + .5 };
        if (!lineOfSight(bend.x, bend.z, goal.x, goal.z)) continue;
        path[path.length - 1] = goal;
      }
    }
    // 屋内的近路有时要先掉头出门。允许平移绕开树干，但整条路线都不能逆着输入走。
    let length = 0;
    for (let i = 1; i < path.length; i++) {
      const dx = path[i].x - path[i - 1].x, dz = path[i].z - path[i - 1].z;
      if (dx * direction.x + dz * direction.z < -1e-6) { length = Infinity; break; }
      length += Math.hypot(dx, dz);
    }
    if (length <= LOOK_AHEAD * 2) return { goal, path, fallback: false };
  }
  const goal = straightMoveGoal(from, direction, lineOfSight);
  const path = goal && findPath(goal.x, goal.z);
  return goal && path ? { goal, path, fallback: true } : null;
}

/** 摇杆向量还包含推杆幅度，按夹角判断是否改向。 */
export function sameHeading(a: Point, b: Point): boolean {
  const delta = Math.atan2(a.x * b.z - a.z * b.x, a.x * b.x + a.z * b.z);
  return Math.abs(delta) < HEADING_CHANGE;
}

/** 接近或跳过短目标时续行，镜头改向时按 150 毫秒节流。 */
export function shouldRefreshKeyboardGoal(
  lastGoal: Point | null, lastDirection: Point | null, lastAt: number,
  from: Point, direction: Point, now: number, keyChanged = false,
): boolean {
  // 按键边沿只来一次。相反方向的输入必须能立刻脱离墙面，即使上次寻路失败。
  if (keyChanged && lastDirection &&
    (Math.abs(direction.x - lastDirection.x) > 1e-3 || Math.abs(direction.z - lastDirection.z) > 1e-3)) return true;
  if (now - lastAt < RENEW_INTERVAL_MS) return false;
  if (!lastGoal || !lastDirection) return true;
  const remainingX = lastGoal.x - from.x, remainingZ = lastGoal.z - from.z;
  // 跳跃可能越过四米短目标；目标在身后时不能再等“接近目标”才续跑。
  return !sameHeading(lastDirection, direction) || remainingX * direction.x + remainingZ * direction.z <= 0 ||
    Math.hypot(remainingX, remainingZ) <= RENEW_DISTANCE;
}
