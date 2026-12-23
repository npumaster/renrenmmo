import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import * as THREE from 'three';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import { batchOutfit, outfitPart, type OutfitPart } from '../src/outfitBatch';
import { equipmentSkin } from '../src/skinnedEquipment';

describe('蒙皮服装合批', () => {
  it.each(['male', 'female'])('%s 的所有服装包逐顶点保持原属性、索引、骨头和逆绑定矩阵', async model => {
    const loader = new GLTFLoader().register(parser => {
      parser.loadTextureImage = async () => new THREE.Texture();
      return { name: 'test-texture' };
    });
    for (const style of ['knight', 'mail', 'wizard', 'ranger', 'peasant']) {
      const file = new URL('../public/models/outfits-v2/' + model + '_' + style + '.glb', import.meta.url);
      const { scene } = await loader.parseAsync(Uint8Array.from(readFileSync(file)).buffer, '');
      const parts: OutfitPart[] = [];
      const originals = new Map<THREE.SkinnedMesh, THREE.SkinnedMesh>();
      scene.traverse(original => {
        if (!(original instanceof THREE.SkinnedMesh)) return;
        const { geometry, skeleton } = equipmentSkin({ original, bones: original.skeleton.bones });
        const mesh = new THREE.SkinnedMesh(geometry, original.material.clone());
        mesh.bind(skeleton, original.bindMatrix.clone());
        const part = outfitPart(mesh, original.material);
        if (!part) return;
        parts.push(part);
        originals.set(mesh, original);
      });
      const restore = batchOutfit(parts);
      expect(restore, style).toBeDefined();
      expect(parts.filter(p => p.mesh.visible).length).toBeLessThan(parts.length);
      for (const key of new Set(parts.map(p => p.key))) {
        const group = parts.filter(p => p.key === key);
        const { geometry, skeleton } = group[0].mesh;
        let vertex = 0, index = 0, errors = 0;
        for (const { mesh } of group) {
          const original = originals.get(mesh)!;
          const source = original.geometry;
          for (let i = 0; i < source.index!.count; i++) {
            if (geometry.index!.getX(index++) !== source.index!.getX(i) + vertex) errors++;
          }
          for (const name of Object.keys(source.attributes)) {
            const a = source.attributes[name], b = geometry.attributes[name];
            expect(b.itemSize).toBe(a.itemSize);
            for (let i = 0; i < a.count; i++) for (let c = 0; c < a.itemSize; c++) {
              const from = a.getComponent(i, c), to = b.getComponent(i + vertex, c);
              if (name === 'skinIndex') {
                if (skeleton.bones[to] !== original.skeleton.bones[from] ||
                    !skeleton.boneInverses[to].equals(original.skeleton.boneInverses[from])) errors++;
              } else if (from !== to) errors++;
            }
          }
          vertex += source.attributes.position.count;
        }
        expect(errors, style).toBe(0);
        expect(vertex).toBe(geometry.attributes.position.count);
        expect(index).toBe(geometry.index!.count);
      }
      restore!();
      expect(parts.every(p => p.mesh.visible)).toBe(true);
    }
  });

  it('交错属性按各自起点和步长复制量化分量，不把填充字节混入顶点', () => {
    const source = new THREE.MeshStandardMaterial();
    const parts = [5, 8].map((stride, part) => {
      const geometry = new THREE.PlaneGeometry();
      const values = new Int16Array(stride * 4).fill(99);
      const offset = 1 + part;
      for (let i = 0; i < 4; i++) values.set([-32768, part * 4 + i, 32767], offset + i * stride);
      const data = new THREE.InterleavedBuffer(values, stride);
      geometry.setAttribute('normal', new THREE.InterleavedBufferAttribute(data, 3, offset, true));
      geometry.setAttribute('skinIndex', new THREE.Uint8BufferAttribute(new Uint8Array(16), 4));
      geometry.setAttribute('skinWeight', new THREE.Float32BufferAttribute(new Float32Array(16).fill(.25), 4));
      const mesh = new THREE.SkinnedMesh(geometry, source.clone());
      mesh.bind(new THREE.Skeleton([new THREE.Bone()]));
      return outfitPart(mesh, source)!;
    });
    const restore = batchOutfit(parts)!;
    const { normal } = parts[0].mesh.geometry.attributes;
    expect(normal.normalized).toBe(true);
    expect(normal.array).toEqual(new Int16Array(Array.from({ length: 8 }, (_, i) => [-32768, i, 32767]).flat()));
    restore();
    expect(parts[0].mesh.geometry.attributes.normal).toBeInstanceOf(THREE.InterleavedBufferAttribute);
  });

  it('顶点总数超过 65535 时保留完整索引，越界三角形保留独立网格', () => {
    const source = new THREE.MeshStandardMaterial(), vertices = 32768;
    const parts = [0, 1].map(() => {
      const geometry = new THREE.BufferGeometry();
      geometry.setIndex([0, 1, vertices - 1]);
      geometry.setAttribute('position', new THREE.BufferAttribute(new Int16Array(vertices * 3), 3));
      geometry.setAttribute('skinIndex', new THREE.BufferAttribute(new Uint8Array(vertices * 4), 4));
      geometry.setAttribute('skinWeight', new THREE.BufferAttribute(new Float32Array(vertices * 4).fill(.25), 4));
      const mesh = new THREE.SkinnedMesh(geometry, source.clone());
      mesh.bind(new THREE.Skeleton([new THREE.Bone()]));
      return outfitPart(mesh, source)!;
    });
    const restore = batchOutfit(parts)!;
    expect(parts[0].mesh.geometry.index!.array).toEqual(new Uint32Array([0, 1, 32767, 32768, 32769, 65535]));
    restore();
    parts[1].mesh.geometry.index!.setX(2, vertices);
    expect(batchOutfit(parts)).toBeUndefined();
    expect(parts.every(part => part.mesh.visible)).toBe(true);
  });

  it('关节编号跨过 255 时扩容，合批和拆分分别释放单件和合并后的骨骼纹理', () => {
    const source = new THREE.MeshStandardMaterial();
    const geometry = new THREE.PlaneGeometry();
    geometry.setAttribute('skinIndex', new THREE.Uint8BufferAttribute(new Uint8Array(16).fill(129), 4));
    geometry.setAttribute('skinWeight', new THREE.Float32BufferAttribute(new Float32Array(16).fill(.25), 4));
    const parts = [0, 1].map(() => {
      const mesh = new THREE.SkinnedMesh(geometry, source.clone());
      mesh.bind(new THREE.Skeleton(Array.from({ length: 130 }, () => new THREE.Bone())));
      mesh.skeleton.computeBoneTexture();
      return outfitPart(mesh, source)!;
    });
    const single = parts.map(({ mesh }) => mesh.skeleton);
    const restore = batchOutfit(parts);
    const { geometry: merged, skeleton } = parts[0].mesh;
    expect(merged.attributes.skinIndex.array).toBeInstanceOf(Uint16Array);
    expect(merged.attributes.skinIndex.getX(4)).toBe(259);
    expect(skeleton.bones[259]).toBe(single[1].bones[129]);
    expect(geometry.attributes.skinIndex.getX(0)).toBe(129);
    for (const skin of single) expect(skin.boneTexture).toBeNull();
    skeleton.computeBoneTexture();
    restore!();
    expect(skeleton.boneTexture).toBeNull();
    expect(parts[0].mesh.skeleton).toBe(single[0]);
    expect(parts[0].mesh.geometry).toBe(geometry);
  });

  it('不同染色、军装槽位、部分绘制和不同绑定姿势保留独立网格', () => {
    const geometry = new THREE.PlaneGeometry();
    geometry.setAttribute('skinIndex', new THREE.Uint8BufferAttribute(new Uint8Array(16), 4));
    const source = new THREE.MeshStandardMaterial();
    const a = new THREE.SkinnedMesh(geometry, source.clone());
    const b = new THREE.SkinnedMesh(geometry, source.clone());
    expect(outfitPart(a, source)).toBeUndefined();
    geometry.setAttribute('skinWeight', new THREE.Float32BufferAttribute(new Float32Array(16).fill(.25), 4));
    b.material.color.set(0xff0000);
    expect(outfitPart(a, source)!.key).not.toBe(outfitPart(b, source)!.key);
    b.material.color.copy(a.material.color);
    a.material.userData.militaryTier = b.material.userData.militaryTier = 1;
    expect(outfitPart(a, source, 'plate_chest_1')!.key).not.toBe(outfitPart(b, source, 'plate_hands_1')!.key);
    b.bindMatrix.makeTranslation(1, 0, 0);
    expect(outfitPart(b, source)).toBeUndefined();
    b.bindMatrix.identity();
    geometry.setDrawRange(0, 3);
    expect(outfitPart(b, source)).toBeUndefined();
    geometry.setDrawRange(0, Infinity);
    b.material.transparent = true;
    expect(outfitPart(b, source)).toBeUndefined();
  });
});

it('WebGPU 已上传的关节索引可以与新换上的紧凑索引合批，拆分后原件不变', () => {
  const source = new THREE.MeshStandardMaterial();
  const pieces = [Uint32Array, Uint8Array, Uint16Array].map(ArrayType => {
    const geometry = new THREE.PlaneGeometry();
    geometry.setAttribute('skinIndex', new THREE.BufferAttribute(new ArrayType(16).fill(1), 4));
    geometry.setAttribute('skinWeight', new THREE.Float32BufferAttribute(new Float32Array(16).fill(.25), 4));
    const mesh = new THREE.SkinnedMesh(geometry, source.clone());
    mesh.bind(new THREE.Skeleton([new THREE.Bone(), new THREE.Bone()]));
    return outfitPart(mesh, source)!;
  });
  const first = pieces[0].mesh;
  const original = first.geometry;
  const restore = batchOutfit(pieces);
  expect(restore).toBeTypeOf('function');
  expect([0, 4, 8].map(i => first.geometry.attributes.skinIndex.getX(i))).toEqual([1, 3, 5]);
  restore!();
  expect(first.geometry).toBe(original);
  expect(original.attributes.skinIndex.array).toBeInstanceOf(Uint32Array);
  original.attributes.skinIndex.setX(0, 65537);
  expect(batchOutfit(pieces)).toBeUndefined();
  expect(first.geometry).toBe(original);
});
