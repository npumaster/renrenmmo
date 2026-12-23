import { BoxGeometry, Camera, Group, MeshStandardMaterial, Scene, ShaderLib, SkinnedMesh, Texture } from 'three';
import { expect, it, vi } from 'vitest';
import { CreatureMaterials, packedCreatureShader } from '../src/creatureMaterials';
import { queueCreatureTone } from '../src/creaturePrograms';
import { WorldReflections } from '../src/daylight';
import { ScenePrograms } from '../src/renderer';

function skin() {
  const source = new MeshStandardMaterial({ roughness: 1, metalness: 0,
    map: new Texture(), normalMap: new Texture(), roughnessMap: new Texture(), metalnessMap: new Texture() });
  source.userData.creatureSkin = 1;
  return source;
}

it('远近景分帧预热，编译抛错也要恢复当前法线和距离切换阈值', () => {
  const source = skin(), materials = new CreatureMaterials(), model = new Group();
  const copy = materials.clone(source);
  const seen: (Texture | null)[] = [];
  const programs = new ScenePrograms({
    domElement: new EventTarget(), info: { programs: [] }, getContext: vi.fn(),
    compile() {
      seen.push(copy.normalMap);
      if (seen.length === 2) throw Error('模拟编译失败');
      return new Set();
    },
  });
  materials.queuePrograms(programs, 'wolf', model);
  const scene = new Scene(), camera = new Camera();
  for (let i = 0; i < 18; i++) programs.update(scene, camera);
  expect(seen).toEqual([null]);
  expect(copy.normalMap).toBe(source.normalMap);
  materials.setScreenHeight(32);
  programs.update(scene, camera);
  programs.update(scene, camera);
  expect(() => programs.update(scene, camera)).toThrow('模拟编译失败');
  expect(seen[1]).toBe(source.normalMap);
  materials.setScreenHeight(55);
  expect(copy.normalMap).toBeNull();
  materials.setScreenHeight(65);
  expect(copy.normalMap).toBe(source.normalMap);
  programs.clear();
});

it('先到的普通动物只在预热时使用等级色副本，失败不污染原材质，离场一并释放', () => {
  const source = skin(), materials = new CreatureMaterials(), model = new Group();
  source.userData.creaturePackedSurface = 2;
  const base = materials.clone(source);
  const mesh = new SkinnedMesh(new BoxGeometry(), base);
  model.add(mesh);
  const releases = vi.fn();
  const seen: (Texture | null)[] = [];
  const programs = new ScenePrograms({
    domElement: new EventTarget(), info: { programs: [] }, getContext: vi.fn(),
    compile() {
      expect(mesh.material).not.toBe(base);
      expect(mesh.material.customProgramCacheKey()).toBe('creature-surface-1-1');
      seen.push(mesh.material.normalMap);
      mesh.material.addEventListener('dispose', releases);
      if (seen.length === 2) throw Error('模拟失败');
      return new Set();
    },
  });
  queueCreatureTone(programs, model, { level: 2, scale: 1, tone: '#bc8253' });
  const scene = new Scene(), camera = new Camera();
  for (let i = 0; i < 20; i++) programs.update(scene, camera);
  expect(mesh.material).toBe(base);
  expect(() => programs.update(scene, camera)).toThrow('模拟失败');
  expect(seen).toEqual([null, source.normalMap]);
  expect(mesh.material).toBe(base);
  expect(base.customProgramCacheKey()).toBe('creature-surface-1-0');
  expect(base.normalMap).toBe(source.normalMap);
  programs.cancel(model);
  base.dispose();
  expect(releases).toHaveBeenCalledTimes(2);
  programs.clear();
});

it('保留皮肤粗糙度，同种动物共享纹理但受击变色互不影响', () => {
  const source = skin();
  const first = new CreatureMaterials().clone(source);
  const second = new CreatureMaterials().clone(source);
  expect(first.roughness).toBe(1);
  expect(first.metalness).toBe(0);
  expect(first.metalnessMap).toBeNull();
  expect(source.metalnessMap).not.toBeNull();
  expect(first.map).toBe(second.map);
  expect(first.normalMap).toBe(source.normalMap);
  first.color.set(0xff0000);
  first.emissive.set(0xff3020);
  expect(second.color.equals(source.color)).toBe(true);
  expect(second.emissive.equals(source.emissive)).toBe(true);
});

it('高低画质都复用颜色的粗糙度通道，法线开关保持独立', () => {
  const source = skin(), materials = new CreatureMaterials();
  source.userData.creaturePackedSurface = 2;
  const copy = materials.clone(source);
  expect(copy.normalMap).toBe(source.normalMap);
  expect(copy.roughnessMap).toBeNull();
  const fragment = packedCreatureShader(ShaderLib.standard.fragmentShader);
  expect(fragment).toContain('roughnessFactor *= sampledDiffuseColor.a');
  expect(fragment).not.toContain('#include <roughnessmap_fragment>');
  expect(fragment).toContain('#include <normal_fragment_maps>');
  materials.setReducedDetail(true);
  expect(copy.normalMap).toBeNull();
  expect(copy.roughnessMap).toBeNull();
  materials.setReducedDetail(false);
  expect(copy.normalMap).toBe(source.normalMap);
  expect(copy.roughnessMap).toBeNull();
  expect(source.roughnessMap).not.toBeNull();
});

it('降档作用于当前和异步到达的皮肤，恢复画质时找回同一张法线图', () => {
  const source = skin(), materials = new CreatureMaterials();
  const early = materials.clone(source);
  materials.setReducedDetail(true);
  expect(early.normalMap).toBeNull();
  const version = early.version;
  materials.setReducedDetail(true);
  expect(early.version).toBe(version);
  const late = materials.clone(source);
  expect(late.normalMap).toBeNull();
  expect(late.map).toBe(source.map);
  expect(late.roughnessMap).toBe(source.roughnessMap);
  materials.setReducedDetail(false);
  expect(early.normalMap).toBe(source.normalMap);
  expect(late.normalMap).toBe(source.normalMap);
  expect(early.version).toBeGreaterThan(version);
  expect(source.normalMap).not.toBeNull();
});

it('实体离场只释放副本，重新安装模型继续沿用当前画质', () => {
  const source = skin(), materials = new CreatureMaterials();
  const release = vi.fn();
  source.normalMap!.addEventListener('dispose', release);
  const old = materials.clone(source);
  materials.setReducedDetail(true);
  old.dispose();
  materials.clear();
  const next = materials.clone(source);
  expect(next.normalMap).toBeNull();
  materials.setReducedDetail(false);
  expect(old.normalMap).toBeNull();
  expect(next.normalMap).toBe(source.normalMap);
  expect(release).not.toHaveBeenCalled();
});

it('远处关闭凹凸，拉近恢复，阈值之间不反复切换且尊重低画质', () => {
  const source = skin(), materials = new CreatureMaterials();
  const material = materials.clone(source);
  materials.setScreenHeight(40);
  expect(material.normalMap).toBeNull();
  const version = material.version;
  materials.setScreenHeight(55);
  expect(material.normalMap).toBeNull();
  expect(material.version).toBe(version);
  const late = materials.clone(source);
  expect(late.normalMap).toBeNull();
  materials.setScreenHeight(70);
  expect(material.normalMap).toBe(source.normalMap);
  expect(late.normalMap).toBe(source.normalMap);
  materials.setScreenHeight(55);
  expect(material.normalMap).toBe(source.normalMap);
  materials.setScreenHeight(NaN);
  materials.setScreenHeight(-1);
  expect(material.normalMap).toBe(source.normalMap);
  materials.setReducedDetail(true);
  materials.setScreenHeight(40);
  materials.setScreenHeight(80);
  expect(material.normalMap).toBeNull();
  materials.setReducedDetail(false);
  expect(material.normalMap).toBe(source.normalMap);
});

it('旧怪物及加载失败后的软泥素材保留原效果，无浮点缓冲也能安装皮肤', () => {
  const materials = new CreatureMaterials();
  const old = new MeshStandardMaterial({ roughness: 1 });
  expect(materials.clone(old).roughness).toBe(.68);
  expect(old.roughness).toBe(1);
  const world = new WorldReflections({ has: () => false });
  const copy = materials.clone(skin(), world);
  expect(copy.envMap).toBeNull();
  expect(copy.roughness).toBe(1);
  expect(copy.metalness).toBe(0);
  world.dispose();
});
