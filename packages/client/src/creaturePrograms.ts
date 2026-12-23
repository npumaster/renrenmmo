import { MeshStandardMaterial, SkinnedMesh, type Object3D } from 'three';
import type { CreatureLook } from './creatureLooks';
import { CreatureMaterials } from './creatureMaterials';
import type { ScenePrograms } from './renderer';

/** 狼和蛮牛共用两种皮肤程序。慢网下先到的普通动物可为尚未到达的等级色准备程序。 */
export function queueCreatureTone(programs: ScenePrograms, model: Object3D, alternate: CreatureLook): void {
  if (!alternate.tone) return;
  model.traverse(mesh => {
    if (!(mesh instanceof SkinnedMesh)) return;
    const base = mesh.material;
    if (!(base instanceof MeshStandardMaterial) || !base.map ||
      base.userData.creatureSkin !== 1 || base.userData.creaturePackedSurface !== 2) return;
    const normal = base.normalMap;
    for (const distant of [true, false]) {
      if (!distant && !normal) continue;
      programs.queue(distant ? 'packed-color-far' : 'packed-color-near', model, compile => {
        // 只在实际编译时创建副本，Three.js 的 uniform 缓存与在用材质分开。
        const variant = new CreatureMaterials().clone(base, undefined, alternate);
        variant.normalMap = distant ? null : normal;
        base.addEventListener('dispose', () => variant.dispose());
        mesh.material = variant;
        try { compile(); } finally { mesh.material = base; }
      });
    }
  });
}
