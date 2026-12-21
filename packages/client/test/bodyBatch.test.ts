import { readFileSync } from 'node:fs';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { BufferGeometry, MeshStandardMaterial, Object3D, SkinnedMesh, Texture } from 'three';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import { clone } from 'three/addons/utils/SkeletonUtils.js';
import { bindPlayerBody } from '../src/bodyBatch';
import { bodyKey, prepareBodyIndices, type BodyJob } from '../src/bodyIndices';
import { BASE_BODY_LAYERS, COVERED_LAYERS } from '../src/equipmentModels';
import { skinSeams } from '../src/skinSeams';

type Part = SkinnedMesh<BufferGeometry, MeshStandardMaterial>;
const covers = Object.values(COVERED_LAYERS);
const layers = new Set<string>(['Skin', ...BASE_BODY_LAYERS]);

async function load(file = 'male') {
  const bytes = readFileSync(new URL('../public/models/characters-v2/human_' + file + '.glb', import.meta.url));
  const { scene } = await new GLTFLoader().register(parser => {
    parser.loadTextureImage = async () => new Texture();
    return { name: 'test-texture' };
  }).parseAsync(Uint8Array.from(bytes).buffer, '');
  return scene;
}

function player(source: Object3D) {
  const root = clone(source), meshes: Part[] = [];
  root.traverse(node => { if (node instanceof SkinnedMesh) meshes.push(node as Part); });
  const parts = meshes.filter(mesh => layers.has(mesh.material.name));
  const skin = parts.find(mesh => mesh.material.name === 'Skin')!;
  for (const mesh of parts) {
    mesh.material = mesh.material.clone();
    mesh.material.userData.entitySkin = true;
    mesh.material.color.copy(skin.material.color);
    mesh.material.map = skin.material.map;
  }
  return { root, parts, skin, meshes };
}

afterEach(() => { vi.unstubAllGlobals(); vi.restoreAllMocks(); });

describe('玩家身体合批', () => {
  it.each(['male', 'female', 'male_regular', 'female_regular', 'male_teen', 'female_teen'])(
    '%s 的每种装备组合与原分区逐三角形一致，含裤脚与接缝', async file => {
      const source = await load(file), before = player(source), after = player(source);
      const seams = skinSeams(before.root)!, batch = bindPlayerBody(after.root, false)!;
      const original = before.skin.geometry;
      expect(after.parts.filter(part => part.visible)).toHaveLength(1);
      expect(after.meshes.every(mesh => mesh.skeleton === after.skin.skeleton)).toBe(true);
      expect(before.skin.skeleton).not.toBe(after.skin.skeleton);
      for (let mask = 0; mask < 1 << covers.length; mask++) {
        const hidden = new Set<string>(covers.flatMap((names, slot) => mask & (1 << slot) ? names : []));
        seams.update(hidden);
        batch.update(hidden);
        const geometry = after.skin.geometry;
        for (const [name, attribute] of Object.entries(original.attributes)) {
          expect(geometry.attributes[name]).toBe(attribute);
        }
        const indices = geometry.index!.array;
        let offset = 0;
        for (const part of before.parts) {
          if (hidden.has(part.material.name)) continue;
          const expected = part.geometry.index!.array;
          expect(expected.every((value, i) => indices[offset + i] === value), bodyKey(hidden)).toBe(true);
          offset += expected.length;
        }
        expect(indices.length).toBe(offset);
      }
      batch.dispose();
      seams.dispose();
      expect(after.skin.geometry).toBe(original);
      expect(after.parts.every(mesh => mesh.visible)).toBe(true);
    },
  );

  it('同体型共享索引，最后一个使用者离场才释放，不会清除共享的顶点数据', async () => {
    const source = await load(), a = player(source), b = player(source);
    const first = bindPlayerBody(a.root, false)!, second = bindPlayerBody(b.root, false)!;
    const hidden = new Set(['Pants']);
    first.update(hidden); first.update(hidden); second.update(hidden);
    const shared = a.skin.geometry;
    expect(b.skin.geometry).toBe(shared);
    const dispose = vi.spyOn(shared, 'dispose');
    const position = shared.attributes.position;
    first.update(new Set());
    first.dispose();
    expect(dispose).not.toHaveBeenCalled();
    expect(b.skin.geometry.attributes.position).toBe(position);
    second.dispose(); second.dispose();
    expect(dispose).toHaveBeenCalledOnce();
    expect(shared.attributes).toEqual({});
    expect(a.skin.geometry.attributes.position).toBe(position);
  });

  it.each(['map', 'normalMap', 'roughnessMap', 'aoMap', 'alphaMap'] as const)(
    '分区使用独立的 %s 时保留原绘制方式', async channel => {
      const { root, parts } = player(await load());
      const hand = parts.find(part => part.material.name === 'Hands')!;
      hand.material[channel] = new Texture();
      const batch = bindPlayerBody(root, true)!;
      batch.update(new Set(['Pants']));
      expect(parts.every(mesh => mesh.visible)).toBe(true);
      batch.dispose();
    },
  );

  it('不能将带有不同透明度的分区合到不透明的皮肤上', async () => {
    const { root, parts } = player(await load());
    const material = parts.find(part => part.material.name === 'Hands')!.material;
    material.transparent = true;
    material.opacity = .5;
    const batch = bindPlayerBody(root, true)!;
    batch.update(new Set(['Pants']));
    expect(parts.every(mesh => mesh.visible)).toBe(true);
    batch.dispose();
  });
});

describe('后台准备玩家身体索引', () => {
  it('同一体型只发一个任务，不等后台即可换装，迟到结果不能替换当前模型', async () => {
    const source = await load(), a = player(source), b = player(source);
    const postMessage = vi.fn<(job: BodyJob) => void>(), terminate = vi.fn();
    const worker = { postMessage, terminate, onmessage: (_event: { data: Map<string, Uint16Array> }) => {} };
    const WorkerStub = vi.fn(class { constructor() { return worker; } });
    vi.stubGlobal('Worker', WorkerStub);
    const first = bindPlayerBody(a.root, true)!, second = bindPlayerBody(b.root, true)!;
    expect(postMessage).toHaveBeenCalledOnce();
    first.update(new Set(['Shirt']));
    second.update(new Set(['Shirt']));
    const current = a.skin.geometry;
    second.dispose();
    const results = prepareBodyIndices(structuredClone(postMessage.mock.calls[0][0]));
    expect(results.size).toBe(15);
    expect(results.get('Shirt')).toEqual(current.index!.array);
    worker.onmessage({ data: results });
    expect(terminate).toHaveBeenCalledOnce();
    expect(a.skin.geometry).toBe(current);
    expect(b.skin.geometry).not.toBe(current);
    first.update(new Set(['Pants']));
    expect(a.skin.geometry.index!.array).toBe(results.get('Pants'));
    first.dispose();
  });

  it('浏览器禁止创建 Worker 时仍可同步装备、卸下和释放', async () => {
    const { root, skin } = player(await load());
    vi.stubGlobal('Worker', class { constructor() { throw new Error('禁用 Worker'); } });
    const batch = bindPlayerBody(root, true)!;
    batch.update(new Set());
    const all = skin.geometry.index!.array;
    batch.update(new Set(['Shirt']));
    expect(skin.geometry.index!.count).toBeLessThan(all.length);
    batch.update(new Set());
    expect(skin.geometry.index!.array).toBe(all);
    batch.dispose();
  });

  it.each(['onerror', 'onmessageerror'] as const)('Worker 异步失败 %s 后仍能切换到未缓存的穿戴组合', async event => {
    const { root, skin } = player(await load());
    const worker = { postMessage: vi.fn(), terminate: vi.fn(), onerror() {}, onmessageerror() {} };
    vi.stubGlobal('Worker', class { constructor() { return worker; } });
    const batch = bindPlayerBody(root, true)!;
    batch.update(new Set());
    const original = skin.geometry;
    worker[event]();
    expect(worker.terminate).toHaveBeenCalledOnce();
    expect(skin.geometry).toBe(original);
    const expected = prepareBodyIndices(worker.postMessage.mock.calls[0][0]).get('Pants');
    batch.update(new Set(['Pants']));
    expect(skin.geometry.index!.array).toEqual(expected);
    batch.dispose();
  });
});
