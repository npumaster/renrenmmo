import {
  BufferAttribute, BufferGeometry, Matrix4, MeshStandardMaterial, Skeleton,
  type Material, type SkinnedMesh, type TypedArrayConstructor,
} from 'three';
import type { ItemId } from '@mmo/shared';

export interface OutfitPart { mesh: SkinnedMesh; key: string }

const identity = new Matrix4();
const shared = new Map<string, { geometry: BufferGeometry; users: number }>();

/** 挂载时按原材质和实际染色分组，军装还要区分不同部位的着色器参数。 */
export function outfitPart(mesh: SkinnedMesh, source: Material | Material[], item?: ItemId): OutfitPart | undefined {
  const { geometry, material } = mesh;
  if (Array.isArray(source) || !(material instanceof MeshStandardMaterial) ||
      !mesh.visible || !material.visible || material.transparent || !material.depthWrite || mesh.bindMode !== 'attached' ||
      !mesh.bindMatrix.equals(identity) || !mesh.matrix.equals(identity) ||
      !geometry.index || geometry.groups.length || geometry.drawRange.start ||
      geometry.drawRange.count < geometry.index.count || Object.keys(geometry.morphAttributes).length) return;
  const { position, skinIndex: index, skinWeight } = geometry.attributes;
  if (position?.itemSize !== 3 || skinWeight?.itemSize !== 4 || !index || index.normalized || index.itemSize !== 4 ||
      !(index.array instanceof Uint8Array || index.array instanceof Uint16Array || index.array instanceof Uint32Array)) return;
  const layout: string[] = [];
  for (const name of Object.keys(geometry.attributes).sort()) {
    const a = geometry.attributes[name];
    if (a.count !== position.count) return;
    // WebGPU 会把已上传的关节索引扩为 32 位。新到的同款衣物仍可与之合批。
    if (name === 'skinIndex') continue;
    layout.push([name, a.itemSize, a.array.constructor.name, a.normalized, 'gpuType' in a ? a.gpuType : ''].join(':'));
  }
  const tint = material.userData.militaryTier ? item : material.color.toArray().join(',');
  return { mesh, key: [source.uuid, tint, ...layout].join('|') };
}

/** outfitPart 已按布局分组。直接复制交错属性的原始分量，避免逐个解码再量化。 */
function copyVertices(meshes: SkinnedMesh[], geometry: BufferGeometry, vertices: number): void {
  for (const [name, first] of Object.entries(meshes[0].geometry.attributes)) {
    if (name === 'skinIndex') continue;
    const size = first.itemSize;
    const array = new (first.array.constructor as TypedArrayConstructor)(vertices * size);
    let dest = 0;
    for (const mesh of meshes) {
      const source = mesh.geometry.attributes[name];
      const values = source.array;
      if ('isInterleavedBufferAttribute' in source) {
        // 不同部件可能有不同的填充和起点，步长和偏移均以分量数计。
        const stride = source.data.stride;
        for (let i = 0, start = source.offset; i < source.count; i++, start += stride) {
          for (let c = 0; c < size; c++) array[dest++] = values[start + c];
        }
      } else {
        array.set(values, dest);
        dest += values.length;
      }
    }
    const attribute = new BufferAttribute(array, size, first.normalized);
    if ('gpuType' in first) attribute.gpuType = first.gpuType;
    geometry.setAttribute(name, attribute);
  }
}

/** 原件的坐标和法线已量化，不做空间变换。按原顺序拼接紧凑关节表，连零权重的编号也保留。 */
function combine(meshes: SkinnedMesh[]): BufferGeometry | null {
  const joints = meshes.reduce((n, mesh) => n + mesh.skeleton.bones.length, 0);
  if (joints > 65536) return null;
  const vertices = meshes.reduce((n, mesh) => n + mesh.geometry.attributes.position.count, 0);
  const total = meshes.reduce((n, mesh) => n + mesh.geometry.index!.count, 0);
  // 65535 在 16 位索引中保留给图元重启。
  const triangles = vertices > 65535 ? new Uint32Array(total) : new Uint16Array(total);
  // 关节编号需按各个骨骼表偏移，单独拼接可以混用原始及上传后的整数格式。
  const ArrayType = joints > 256 ? Uint16Array : Uint8Array;
  const data = new ArrayType(vertices * 4);
  let start = 0, offset = 0, vertex = 0, index = 0;
  for (const mesh of meshes) {
    const source = mesh.geometry.index!;
    const indices = mesh.geometry.attributes.skinIndex;
    for (let i = 0; i < source.count; i++) {
      const local = source.getX(i);
      if (local < 0 || local >= indices.count) return null;
      triangles[index++] = vertex + local;
    }
    vertex += indices.count;
    const count = mesh.skeleton.bones.length;
    for (let i = 0; i < indices.count; i++) for (let c = 0; c < 4; c++) {
      const joint = indices.getComponent(i, c);
      if (joint >= count) return null;
      data[start++] = joint + offset;
    }
    offset += count;
  }
  const geometry = new BufferGeometry();
  geometry.setIndex(new BufferAttribute(triangles, 1));
  copyVertices(meshes, geometry, vertices);
  geometry.setAttribute('skinIndex', new BufferAttribute(data, 4));
  return geometry;
}

/** 合批只在一次换装完成后做。几何体跨人复用，骨骼、逆绑定和受击材质留在各自人物上。 */
export function batchOutfit(parts: OutfitPart[]): (() => void) | undefined {
  if (parts.length < 2) return;
  const groups = new Map<string, SkinnedMesh[]>();
  for (const { key, mesh } of parts) {
    const group = groups.get(key);
    if (group) group.push(mesh);
    else groups.set(key, [mesh]);
  }
  const undo: (() => void)[] = [];
  for (const meshes of groups.values()) {
    if (meshes.length < 2) continue;
    const key = meshes.map(m => m.geometry.id + ':' + m.skeleton.bones.length).join('/');
    let entry = shared.get(key);
    if (!entry) {
      const geometry = combine(meshes);
      if (!geometry) continue;
      shared.set(key, entry = { geometry, users: 0 });
    }
    entry.users++;
    const [first, ...others] = meshes;
    const { geometry, skeleton } = first;
    const combined = new Skeleton(meshes.flatMap(m => m.skeleton.bones), meshes.flatMap(m => m.skeleton.boneInverses));
    // 异步到达的部件可能已经单独绘制过。归还各自的骨骼纹理，拆批再绘制时由 Three.js 重建。
    for (const mesh of meshes) if (mesh.skeleton.boneTexture) mesh.skeleton.dispose();
    // 保留每件装备的挂载组和材质。第一片代画整组，卸装前恢复，原来的逐槽释放仍然有效。
    first.geometry = entry.geometry;
    first.skeleton = combined;
    for (const mesh of others) mesh.visible = false;
    undo.push(() => {
      first.geometry = geometry;
      first.skeleton = skeleton;
      for (const mesh of others) mesh.visible = true;
      combined.dispose();
      if (--entry.users === 0) {
        shared.delete(key);
        entry.geometry.dispose();
      }
    });
  }
  if (undo.length) return () => { for (const restore of undo) restore(); };
}
