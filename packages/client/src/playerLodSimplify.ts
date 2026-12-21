import { MeshoptSimplifier } from 'meshoptimizer/simplifier';
import type { LodInput } from './playerLod.ts';

/** 仅在 Worker 或离线验收中使用。锁定穿戴边界，不跨接缝焊接或移除独立小部件。 */
export async function simplifyPlayer({ indices, positions, surface, locked }: LodInput): Promise<Uint16Array | null> {
  if (!MeshoptSimplifier.supported) return null;
  await MeshoptSimplifier.ready;
  const [result] = MeshoptSimplifier.simplifyWithAttributes(indices, positions, 3,
    surface, 5, [.25, .25, .25, .5, .5], locked,
    Math.floor(indices.length * .42 / 3) * 3, .005, ['LockBorder', 'Regularize']);
  return result.length && result.length < indices.length * .95 ? new Uint16Array(result) : null;
}
