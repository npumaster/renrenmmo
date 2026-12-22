import type { CharacterKind } from '@mmo/shared';
import type { EntityView } from './entities';

export interface CrowdMember { id: number; distance2: number; foreground: boolean; pinned: boolean }

/** 沿用 12 Hz 的整帧采样间隔，按编号错开同批入场的玩家。只把实际经过时间交给混合器。 */
export class CrowdAnimation {
  private phase: number;
  private elapsed = 0;

  constructor(id: number) {
    this.phase = (Math.imul(id, 0x9e3779b1) >>> 0) / 0x100000000;
  }

  step(dt: number, everyFrame: boolean): number | undefined {
    this.elapsed += dt;
    if (!everyFrame) {
      // 例如 60 帧时每五帧一次，30 帧时每三帧一次。慢于 12 帧时仍能每帧追上。
      this.phase += dt > 0 ? 1 / Math.ceil((1 / 12) / dt) : 0;
      if (this.phase < 1) return;
      this.phase -= 1;
    }
    const step = this.elapsed;
    this.elapsed = 0;
    return step;
  }

  reset(): void { this.elapsed = 0; }
}

/** 对原本就使用简化投影的背景人物，同时检查距离和投影高度。两端留出余量，避免镜头跟随时反复切换。 */
export function distantPlayer(active: boolean, distance2: number, pixels: number): boolean {
  return pixels > 0 && (active ? distance2 > 4 ** 2 && pixels < 60 : distance2 >= 5 ** 2 && pixels <= 48);
}

/** 优先为近处和交战目标逐帧播放动画、显示头顶信息。 */
export function foregroundPlayers(members: CrowdMember[], low: boolean, ultra = false): Set<number> {
  const nearest = members.filter(m => m.pinned || m.distance2 <= (low ? 24 : 36) ** 2);
  const score = (m: CrowdMember) => m.distance2 * (m.foreground ? .8 : 1);
  nearest.sort((a, b) => Number(b.pinned) - Number(a.pinned) || score(a) - score(b) || a.id - b.id);
  return new Set(nearest.slice(0, low ? 12 : ultra ? 32 : 24).map(m => m.id));
}

type PlayerView = Pick<EntityView, 'installPendingOutfit' | 'installPendingEquipment'>;

/** 缓存命中和异步下载走同一额度，防止一个服装包到达时全场同时绑定骨骼。 */
export function installPlayerModels(
  remotes: ReadonlyMap<number, { kind: CharacterKind; view: PlayerView }>,
  foreground: ReadonlySet<number>,
  low: boolean,
): void {
  let outfitsLeft = 2, slotsLeft = low ? 2 : 4;
  function install(view: PlayerView): void {
    if (outfitsLeft > 0 && view.installPendingOutfit()) outfitsLeft--;
    if (slotsLeft > 0) slotsLeft -= view.installPendingEquipment(slotsLeft);
  }
  for (const id of foreground) {
    const remote = remotes.get(id);
    if (remote?.kind === 'player') install(remote.view);
    if (!outfitsLeft && !slotsLeft) return;
  }
  for (const [id, remote] of remotes) {
    if (remote.kind === 'player' && !foreground.has(id)) install(remote.view);
    if (!outfitsLeft && !slotsLeft) return;
  }
}
