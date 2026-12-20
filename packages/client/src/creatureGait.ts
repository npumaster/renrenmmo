/** 普通怪物沿用原来的移动倍率。体型只影响外观，不改变播放速度。 */
export function creatureMotionRatio(previous: number, distance: number, dt: number, speed: number): number {
  const ratio = Math.min(1.5, distance / dt / speed);
  return previous + (ratio - previous) * (1 - Math.exp(-10 * dt));
}

/** 进入走路和恢复跑步使用不同阈值。 */
export function creatureWalking(walking: boolean, ratio: number): boolean {
  return ratio < (walking ? .85 : .75);
}

/** 只调整移动片段。没有独立走路片段的模型始终用 Move 的倍率。 */
export function creatureRate(walk: boolean, ratio: number): number {
  return Math.max(.4, Math.min(1.4, ratio / (walk ? .65 : 1)));
}
