import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { afterEach, describe, expect, it, vi } from 'vitest';
import * as THREE from 'three';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import { generateMap } from '@mmo/shared';
import { WorldReflections } from '../src/daylight';
import { CampEffects } from '../src/campEffects';
import { InteractionView } from '../src/interactionView';
import type { Decoration } from '../src/propBatches';

afterEach(() => vi.restoreAllMocks());

function setup(failOnce?: string) {
  const images = new Map<string, Set<string>>();
  // 独立装载的林木和手持工具有自己的分辨率，不能和静态合批道具按贴图名混算。
  const parts = new GLTFLoader().register(parser => {
    parser.loadTextureImage = async () => new THREE.Texture();
    return { name:'standalone-parts' };
  });
  const loader = new GLTFLoader().register(parser => {
    // Node 不解码 WebP，保留实际的贴图名并对比同名图片的压缩字节。
    parser.loadTextureImage = async (_, index) => {
      const { name, bufferView } = parser.json.images[index];
      const data = await parser.getDependency('bufferView', bufferView);
      const digests = images.get(name) ?? new Set<string>();
      digests.add(createHash('sha256').update(new Uint8Array(data)).digest('hex'));
      images.set(name, digests);
      const texture = new THREE.Texture();
      texture.name = name;
      return texture;
    };
    return { name: 'prop-textures' };
  });
  vi.spyOn(GLTFLoader.prototype, 'loadAsync').mockImplementation(async url => {
    if (failOnce && url.endsWith(failOnce)) {
      failOnce = undefined;
      throw new Error('模拟下载失败');
    }
    const file = new URL('../public/' + url.slice(url.indexOf('models/')), import.meta.url);
    return (url.includes('models/props/') ? loader : parts).parseAsync(Uint8Array.from(readFileSync(file)).buffer, '');
  });
  const map = generateMap(20261127);
  const scene = new THREE.Scene();
  vi.spyOn(THREE.TextureLoader.prototype, 'load').mockImplementation(() => new THREE.Texture());
  const effects = new CampEffects(scene,map.sites!.objects);
  const lantern = vi.spyOn(effects,'addLantern');
  const view: InteractionView = Object.create(InteractionView.prototype);
  const retry = { hidden: true }, decorations: Decoration[] = [], batches: THREE.Mesh[] = [];
  // 核心交互物有独立骨架和 512 像素贴图，不参与三个静态包的合批。
  Object.assign(view, {
    map, scene, effects, sceneryBounds: new Map(), states: new Map(),
    targets: map.sites!.objects.map(object => ({ object, root: new THREE.Group(),
      marker: { position: new THREE.Vector3(), element: { classList: { add: vi.fn() } } } })),
    loaded: new Set(['core']), resources: [], retry, reflections: new WorldReflections({ has: () => true }), decorations, batches,
  });
  const load = () => Reflect.apply(Reflect.get(view, 'load'), view, []);
  const clear = () => Reflect.apply(Reflect.get(view, 'clearBatches'), view, []);
  return { load, clear, images, retry, decorations, batches, targets: view.targets, lantern, bounds: view.sceneryBounds };
}

function indices(root: THREE.Object3D): number {
  let count = 0;
  root.traverse(mesh => {
    if (mesh instanceof THREE.Mesh)
      count += mesh.geometry.index!.count * (mesh instanceof THREE.InstancedMesh ? mesh.count : 1);
  });
  return count;
}

describe('真实场景道具合批', () => {
  it('同名贴图内容一致，合批保留三角形、原始顶点色和所有营地的小摆件', async () => {
    const { load, clear, images, decorations, batches, retry, targets, lantern, bounds } = setup();
    await load();
    expect(retry.hidden).toBe(true);
    expect(lantern).toHaveBeenCalledTimes(2);
    for (const [,model] of lantern.mock.calls) expect(model.getObjectByName('Lantern_Wall')).toBeDefined();
    // 16 棵树、4 个木墩和两处矿区物资各有独立的裁剪范围。
    expect(bounds.size).toBe(22);
    for (const box of bounds.values()) expect(box.isEmpty()).toBe(false);
    const veins = targets.filter(t => t.object.mine);
    expect(veins).toHaveLength(25);
    for (const t of veins) expect(t.ore?.children).toHaveLength(t.object.mine === 'rich' ? 2 : 1);
    expect(targets.filter(t=>t.tree)).toHaveLength(16);
    expect(targets.filter(t=>t.block)).toHaveLength(4);
    expect(images.size).toBe(13);
    for (const [name, digests] of images) expect(digests.size, name).toBe(1);
    const active = decorations.filter(d => d.root.parent);
    expect(active).toHaveLength(2 * 9 + 2 * 10 + 4 * 7 + 24 * 4 + 20);
    expect(batches.reduce((sum, m) => sum + indices(m), 0))
      .toBe(active.reduce((sum, d) => sum + indices(d.root), 0));
    expect(active.every(d => !d.root.visible)).toBe(true);
    // 每村一组纹理、一个木牌批次，另有一组书页。四处营地、二十四处野外景点各一组，铁心洲两组。
    expect(batches.length).toBeLessThanOrEqual(35);
    const trims = batches.filter(b => b.geometry.hasAttribute('propLayer'));
    expect(trims).toHaveLength(32);
    const sizes = trims.map(m => {
      const color = m.geometry.getAttribute('color');
      expect(color.itemSize).toBe(4);
      expect(color.normalized).toBe(true);
      expect(color.array).toBeInstanceOf(Uint8Array);
      return new Set(m.geometry.getAttribute('propLayer').array).size;
    });
    expect([...sizes].sort()).toEqual([...Array(30).fill(2), 4, 4]);
    const shaders = trims.map(({ material }, i) => {
      const m = material as THREE.MeshStandardMaterial;
      const shader = { uniforms: {} as Record<string, { value: THREE.Texture }>, vertexShader: '',
        fragmentShader: '#include <map_fragment>' };
      Reflect.apply(m.onBeforeCompile, m, [shader]);
      expect(Object.keys(shader.uniforms)).toHaveLength(9);
      if (sizes[i] === 2) for (const slot of [2, 3]) {
        expect(shader.uniforms['map' + slot].value).toBe(m.map);
        expect(shader.uniforms['normalMap' + slot].value).toBe(m.normalMap);
        expect(shader.uniforms['roughnessMap' + slot].value).toBe(m.roughnessMap);
      }
      return m.customProgramCacheKey() + shader.fragmentShader;
    });
    expect(new Set(shaders).size).toBe(1);
    const material = trims[0].material as THREE.MeshStandardMaterial;
    expect(material.aoMap).toBeNull();
    const shader = { uniforms: {}, vertexShader: '', fragmentShader: '#include <aomap_fragment>' };
    Reflect.apply(material.onBeforeCompile, material, [shader]);
    expect(shader.fragmentShader).toContain('mix(1.0, propORM.r, 0.75)');
    expect(Object.keys(shader.uniforms).length).toBeLessThanOrEqual(9);
    const disposeMaterial = vi.spyOn(material, 'dispose');
    const disposeTexture = vi.spyOn(material.map!, 'dispose');
    clear();
    expect(disposeMaterial).toHaveBeenCalledOnce();
    expect(disposeTexture).not.toHaveBeenCalled();
    expect(batches).toHaveLength(0);
  });

  it('营地包加载失败保留村庄合批，重试成功只显示新批次', async () => {
    vi.spyOn(console, 'warn').mockImplementation(() => {});
    const { load, clear, batches, retry, lantern, bounds } = setup('camp.glb');
    await load();
    expect(retry.hidden).toBe(false);
    expect(batches).toHaveLength(5);
    const old = [...batches];
    await load();
    expect(retry.hidden).toBe(true);
    expect(old.every(b => !b.parent)).toBe(true);
    expect(batches).toHaveLength(35);
    expect(lantern).toHaveBeenCalledTimes(2);
    expect(bounds.size).toBe(22);
    clear();
  });
});
