/** 基准体型每个完整循环的行程（米），不是服务器移速。 */
export interface CreatureGait {
  move: number;
  walk?: number;
  /** 从走路换到跑步时，按同侧支撑脚对齐的相位差。 */
  runOffset?: number;
  /** 软泥和幼菇没有足骨，用模型高度换算触地时的前后缓冲。 */
  bounce?: number;
}

// 取脚爪、蹄或足骨距最低点 2.2 厘米内的后划段，按支撑脚滑移均方根标定。
const slime = { move: 1.04, bounce: .075 };
const cap = { move: 1.12, bounce: .06 };
const gaits: Record<string, CreatureGait> = {
  wolf: { walk: 1.65, move: 2.19, runOffset: -.08 },
  bull: { walk: 1.39, move: 2.13, runOffset: .38 },
  demon: { walk: 1.71, move: 2.59 },
  demonAzure: { walk: 1.90, move: 2.93 },
  mushroomKing: { walk: 1.05, move: 1.63 },
  slime, slimeRose: slime, slimeThorn: slime,
  mushroom: cap, mushroomBloom: cap,
};

export function creatureGait(model: string): CreatureGait | undefined {
  return Object.hasOwn(gaits, model) ? gaits[model] : undefined;
}

export function creatureRate(gait: CreatureGait, walk: boolean, duration: number, scale: number, speed: number): number {
  return speed * duration / ((walk && gait.walk || gait.move) * scale);
}

/** 着地压缩时稍作停顿，腾空再追上。只偏移显示副本，循环前后无累计位移。 */
export function bounceOffset(gait: CreatureGait, phase: number, height: number): number {
  return -(gait.bounce ?? 0) * height * Math.sin(2 * Math.PI * (phase - .07));
}
