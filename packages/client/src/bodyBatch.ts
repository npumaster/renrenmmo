import { BufferAttribute, BufferGeometry, type MeshStandardMaterial, type Object3D, type SkinnedMesh } from 'three';
import { bodyIndices, bodyKey, type BodyJob, type BodySource } from './bodyIndices';
import { BASE_BODY_LAYERS, COVERED_LAYERS } from './equipmentModels';
import { skinSeams } from './skinSeams';
import { skipBareBones } from './skinnedEquipment';
import { bindBodyShadow } from './bodyShadow';

type Part = SkinnedMesh<BufferGeometry, MeshStandardMaterial>;
interface Batch { geometry: BufferGeometry; users: number }

/** 仅共享同一份源几何的索引。骨骼、肤色、受击闪光仍属于各个角色。 */
class BodyCache {
  private readonly source: BodySource;
  private readonly indices = new Map<string, Uint16Array>();
  private readonly active = new Map<string, Batch>();
  private requested = false;

  constructor(private readonly original: BufferGeometry, skin: Part, parts: Part[]) {
    // GLB 中不同的视图可能引用整份文件。复制小段索引，避免把模型和贴图一起发给 Worker。
    this.source = { layers: parts.map(mesh => ({
      name: mesh.material.name, indices: new Uint16Array(mesh.geometry.index!.array),
    })) };
    const joint = skin.skeleton.bones.findIndex(bone => bone.name === 'calf_l');
    const inverse = skin.skeleton.boneInverses[joint];
    if (inverse) {
      const positions = original.attributes.position;
      this.source.calf = {
        heights: Float64Array.from({ length: positions.count }, (_, i) => positions.getY(i)),
        knee: skin.bindMatrix.clone().invert().multiply(inverse.clone().invert()).elements[13],
      };
    }
  }

  /** 地图上首次出现该体型时预热。换装不等后台，迟到的结果只填缓存。 */
  prepare(): void {
    if (this.requested || typeof Worker === 'undefined') return;
    this.requested = true;
    let worker: Worker | undefined;
    try {
      worker = new Worker(new URL('./bodyIndexWorker.ts', import.meta.url), { type: 'module' });
      const stop = () => worker?.terminate();
      worker.onmessage = (event: MessageEvent<Map<string, Uint16Array>>) => {
        stop();
        for (const [key, index] of event.data) if (!this.indices.has(key)) this.indices.set(key, index);
      };
      worker.onerror = worker.onmessageerror = stop;
      worker.postMessage({ source: this.source, covers: Object.values(COVERED_LAYERS) } satisfies BodyJob);
    } catch {
      worker?.terminate();
    }
  }

  acquire(key: string, hidden: ReadonlySet<string>): BufferGeometry {
    let batch = this.active.get(key);
    if (!batch) {
      let index = this.indices.get(key);
      if (!index) {
        index = bodyIndices(this.source, hidden);
        this.indices.set(key, index);
      }
      const geometry = new BufferGeometry();
      geometry.attributes = { ...this.original.attributes };
      geometry.setIndex(new BufferAttribute(index, 1));
      batch = { geometry, users: 0 };
      this.active.set(key, batch);
    }
    batch.users++;
    return batch.geometry;
  }

  release(key: string): void {
    const batch = this.active.get(key)!;
    if (--batch.users) return;
    this.active.delete(key);
    // 与 skinSeams 相同，只释放独立索引，源顶点仍由其他角色和 NPC 使用。
    batch.geometry.attributes = {};
    batch.geometry.dispose();
  }
}

const bodies = new WeakMap<BufferGeometry, BodyCache>();

function sameBones(skin: Part, mesh: Part): boolean {
  const a = skin.skeleton, b = mesh.skeleton;
  return a.boneInverses === b.boneInverses && a.bones.length === b.bones.length &&
    a.bones.every((bone, i) => bone === b.bones[i]);
}

// 合批后整个身体只用 Skin 绘制。独立的表面贴图及透明分区需要保留自己的材质和排序。
function sameSurface(a: MeshStandardMaterial, b: MeshStandardMaterial): boolean {
  return b.type === 'MeshStandardMaterial' && b.visible && !b.transparent && b.opacity === 1 &&
    a.side === b.side && a.vertexColors === b.vertexColors && a.flatShading === b.flatShading &&
    a.map === b.map && a.color.equals(b.color) && a.alphaMap === b.alphaMap && a.alphaTest === b.alphaTest &&
    a.normalMap === b.normalMap && a.normalMapType === b.normalMapType && a.normalScale.equals(b.normalScale) &&
    a.roughnessMap === b.roughnessMap && a.roughness === b.roughness &&
    a.metalnessMap === b.metalnessMap && a.metalness === b.metalness &&
    a.aoMap === b.aoMap && a.aoMapIntensity === b.aoMapIntensity &&
    a.emissive.equals(b.emissive) && a.emissiveIntensity === b.emissiveIntensity &&
    !b.emissiveMap && !b.bumpMap && !b.displacementMap && !b.lightMap;
}

function compatible(skin: Part, mesh: Part): boolean {
  const a = skin.geometry, b = mesh.geometry;
  return mesh.parent === skin.parent && mesh.visible && !mesh.children.length &&
    mesh.layers.mask === skin.layers.mask && mesh.renderOrder === skin.renderOrder &&
    mesh.castShadow === skin.castShadow && mesh.receiveShadow === skin.receiveShadow &&
    sameSurface(skin.material, mesh.material) &&
    mesh.matrix.equals(skin.matrix) && mesh.bindMatrix.equals(skin.bindMatrix) &&
    mesh.bindMode === skin.bindMode && sameBones(skin, mesh) && !mesh.morphTargetInfluences &&
    b.index?.array instanceof Uint16Array && b.drawRange.start === 0 && b.drawRange.count >= b.index.count &&
    Object.keys(a.attributes).length === Object.keys(b.attributes).length &&
    Object.keys(a.attributes).every(name => a.attributes[name] === b.attributes[name]);
}

/** 只对共用全部顶点属性和绑定姿势的玩家皮肤合批。非标准模型沿用逐层绘制。 */
export function bindPlayerBody(root: Object3D, remote: boolean, preloadSelf = false) {
  const meshes: Part[] = [];
  root.traverse(node => {
    const mesh = node as Part;
    if (mesh.isSkinnedMesh && !Array.isArray(mesh.material)) meshes.push(mesh);
  });
  const parts = meshes.filter(mesh => mesh.material.userData.entitySkin);
  const skin = parts.find(mesh => mesh.material.name === 'Skin');
  if (!skin || parts.length !== BASE_BODY_LAYERS.length + 1 ||
    !BASE_BODY_LAYERS.every(name => parts.some(mesh => mesh.material.name === name)) ||
    !parts.every(mesh => compatible(skin, mesh))) return skinSeams(root);
  const original = skin.geometry;
  let cache = bodies.get(original);
  if (!cache) {
    cache = new BodyCache(original, skin, parts);
    bodies.set(original, cache);
  }
  if (remote || preloadSelf) cache.prepare();
  // SkeletonUtils 会为每个网格单独克隆骨架。眼睛、眉毛与身体可共用本角色的骨骼纹理。
  for (const mesh of meshes) {
    if (!mesh.skeleton.boneTexture && sameBones(skin, mesh)) mesh.skeleton = skin.skeleton;
  }
  for (const mesh of parts) if (mesh !== skin) mesh.visible = false;
  // 这些叶节点的面已经纳入 Skin 的索引。仅隐藏仍会逐帧求世界矩阵和逆矩阵。
  // 保留网格及其独立材质供换色和卸载使用，骨骼、挂点始终留在树上。
  const parent = skin.parent;
  const detached = remote && parent ? parts.filter(mesh => mesh !== skin).map(mesh => ({
    mesh, parent, index: parent.children.indexOf(mesh),
  })) : [];
  for (const { mesh } of detached) mesh.removeFromParent();
  const shadow = remote ? bindBodyShadow(skin, meshes) : undefined;
  const restoreBones = remote ? skipBareBones(root) : undefined;
  let key: string | undefined;
  return {
    update(hidden: ReadonlySet<string>) {
      const next = bodyKey(hidden);
      if (next === key) return;
      if (key !== undefined) cache.release(key);
      skin.geometry = cache.acquire(next, hidden);
      shadow?.update();
      key = next;
    },
    dispose() {
      restoreBones?.();
      shadow?.dispose();
      for (const { mesh, parent, index } of detached) if (!mesh.parent) {
        parent.add(mesh);
        // add 会追加到末尾，恢复分区原有的三角形遍历顺序。
        parent.children.splice(index, 0, parent.children.pop()!);
      }
      if (key !== undefined) cache.release(key);
      key = undefined;
      skin.geometry = original;
      for (const mesh of parts) mesh.visible = true;
    },
  };
}
