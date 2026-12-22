import { BufferGeometry, FrontSide, Matrix4, SkinnedMesh, MeshStandardMaterial } from 'three';
import { deinterleaveGeometry, mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import { PLAYER_SHADOW_LAYER } from './crowdShadows';

type Part = SkinnedMesh<BufferGeometry, MeshStandardMaterial>;
const attributes = ['position', 'skinIndex', 'skinWeight'];
const identity = new Matrix4();
// 只向日月阴影相机提交深度，不能继承皮肤的颜色贴图。这个网格没有 UV。
const opaqueShadow = new MeshStandardMaterial();

// 只处理标准身体的三个不透明网格。阴影相机共用它们的裁剪球、蒙皮和深度材质规则。
function compatible(mesh: Part, skin: Part): boolean {
  const g = mesh.geometry, m = mesh.material;
  return mesh.visible && mesh.castShadow && mesh.layers.mask === 1 && !mesh.customDepthMaterial &&
    mesh.skeleton === skin.skeleton && mesh.bindMode === skin.bindMode && mesh.bindMatrix.equals(skin.bindMatrix) &&
    mesh.matrix.equals(skin.matrix) && mesh.frustumCulled === skin.frustumCulled &&
    !!skin.boundingSphere && !!mesh.boundingSphere?.equals(skin.boundingSphere) &&
    !mesh.morphTargetInfluences && m.visible && !m.transparent && m.opacity === 1 && m.side === FrontSide &&
    m.shadowSide === null && !m.alphaTest && !m.alphaHash && !m.displacementMap && !m.wireframe && !m.clipShadows &&
    !!g.index && g.drawRange.start === 0 && g.drawRange.count >= g.index.count &&
    attributes.every(name => {
      const a = g.attributes[name], b = skin.geometry.attributes[name];
      return a && b && a.itemSize === b.itemSize && a.normalized === b.normalized && a.array.constructor === b.array.constructor;
    });
}

// 活动皮肤几何体已按体型和实际遮盖分区共享。最后一位使用者换装或离场时同时回收阴影缓冲。
const cache = new WeakMap<BufferGeometry, { eyes: BufferGeometry; brows: BufferGeometry; geometry: BufferGeometry }>();
function depthGeometry(skin: BufferGeometry, eyes: BufferGeometry, brows: BufferGeometry): BufferGeometry | undefined {
  const entry = cache.get(skin);
  if (entry) return entry.eyes === eyes && entry.brows === brows ? entry.geometry : undefined;
  const geometry = mergeGeometries([brows, eyes, skin].map(source => {
    const part = new BufferGeometry();
    part.setIndex(source.index);
    for (const name of attributes) part.setAttribute(name, source.attributes[name]);
    deinterleaveGeometry(part);
    return part;
  }));
  if (!geometry) return;
  cache.set(skin, { eyes, brows, geometry });
  skin.addEventListener('dispose', () => { cache.delete(skin); geometry.dispose(); });
  return geometry;
}

export function bindBodyShadow(skin: Part, meshes: Part[]) {
  const eyes = meshes.find(m => m.name === 'Eyes'), brows = meshes.find(m => m.name === 'Eyebrows');
  const group = skin.parent;
  if (!eyes || !brows || !group?.visible || !group.matrix.equals(identity) ||
      eyes.parent !== group.parent || brows.parent !== eyes.parent) return;
  const parts = [eyes, brows, skin];
  if (!parts.every(mesh => compatible(mesh, skin))) return;

  let caster: Part | undefined;
  function detach() {
    if (!caster) return;
    caster.removeFromParent();
    caster = undefined;
    for (const mesh of parts) mesh.castShadow = true;
  }
  return {
    update() {
      const geometry = depthGeometry(skin.geometry, eyes.geometry, brows.geometry);
      if (!geometry) return detach();
      if (caster) {
        caster.geometry = geometry;
        return;
      }
      caster = new SkinnedMesh(geometry, opaqueShadow);
      caster.layers.set(PLAYER_SHADOW_LAYER);
      caster.matrix.copy(skin.matrix);
      caster.matrixAutoUpdate = false;
      caster.bindMode = skin.bindMode;
      caster.bind(skin.skeleton, skin.bindMatrix);
      caster.boundingSphere = skin.boundingSphere;
      caster.frustumCulled = skin.frustumCulled;
      caster.castShadow = true;
      for (const mesh of parts) mesh.castShadow = false;
      group.add(caster);
    },
    dispose: detach,
  };
}
