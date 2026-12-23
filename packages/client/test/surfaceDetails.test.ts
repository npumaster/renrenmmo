import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { afterEach, describe, expect, it, vi } from 'vitest';
import * as THREE from 'three';
import { AVATAR_MODELS, BODY_TYPES, defaultAppearance } from '@mmo/shared';
import { SurfaceDetails, usePackedOcclusion } from '../src/surfaceDetails';
import { ScenePrograms } from '../src/renderer';

const geometry = new THREE.PlaneGeometry();
const texture = (name: string) => Object.assign(new THREE.Texture(), { name });
const flush = () => new Promise(resolve => setTimeout(resolve, 0));

function knight() {
  const orm = texture('T_Knight_ORM');
  return new THREE.MeshStandardMaterial({
    map: texture('T_Knight_BaseColor'), normalMap: texture('T_Knight_Normal'),
    roughnessMap: orm, metalnessMap: orm,
  });
}

describe('角色与场景的精细材质', () => {
  afterEach(() => {
    vi.useRealTimers();
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
  });

  it('增强图先解码再整套启用，降档和迟到的请求都只释放一次位图', async () => {
    const images = Array.from({ length: 6 }, () => ({ close: vi.fn() }));
    const queue = [...images];
    const decode = vi.fn(async () => queue.shift()!);
    vi.stubGlobal('createImageBitmap', decode);
    const source = new Blob(['增强图'], { type: 'image/webp' });
    vi.stubGlobal('fetch', vi.fn(async () => ({ ok: true, blob: async () => source })));
    const imageLoader = vi.spyOn(THREE.TextureLoader.prototype, 'loadAsync');
    const surfaces = new SurfaceDetails(8);
    const material = knight(), original = material.map;
    surfaces.outfit(material, geometry);
    surfaces.setHigh(true);
    expect(material.map).toBe(original);
    await flush();
    expect(decode).toHaveBeenCalledTimes(3);
    expect(imageLoader).not.toHaveBeenCalled();
    expect(decode).toHaveBeenCalledWith(source, { colorSpaceConversion: 'none', premultiplyAlpha: 'none' });
    expect(material.normalMap?.image).toBe(images[0]);
    expect(material.normalMap?.version).toBeGreaterThan(0);
    expect(material.roughnessMap?.image).toBe(images[1]);
    expect(material.map?.image).toBe(images[2]);
    const loaded = material.map;
    surfaces.setHigh(false);
    loaded?.dispose();
    surfaces.setHigh(true);
    surfaces.dispose();
    await flush();
    expect(material.map).toBe(original);
    for (const bitmap of images) expect(bitmap.close).toHaveBeenCalledTimes(1);
  });

  it.each([undefined, vi.fn().mockRejectedValue(new Error('不支持颜色选项'))])(
    '位图接口不可用或失败时继续使用原图片', async decode => {
      vi.stubGlobal('createImageBitmap', decode);
      const fetchImage = vi.fn(async () => ({ ok: true, blob: async () => new Blob() }));
      vi.stubGlobal('fetch', fetchImage);
      const revoke = vi.spyOn(URL, 'revokeObjectURL');
      const source = { width: 1024, height: 1024 } as HTMLImageElement;
      const loader = vi.spyOn(THREE.TextureLoader.prototype, 'loadAsync').mockImplementation(async () => new THREE.Texture(source));
      const surfaces = new SurfaceDetails(8);
      const material = knight();
      surfaces.outfit(material, geometry);
      surfaces.setHigh(true);
      await flush();
      expect(fetchImage).toHaveBeenCalledTimes(decode ? 3 : 0);
      expect(loader).toHaveBeenCalledTimes(3);
      expect(revoke).toHaveBeenCalledTimes(decode ? 3 : 0);
      expect(material.map).toMatchObject({ image: source, flipY: false, colorSpace: THREE.SRGBColorSpace });
      expect(material.normalMap).toMatchObject({ image: source, flipY: false, colorSpace: THREE.NoColorSpace });
      surfaces.dispose();
    });

  it('地图每帧只上传一张图，整套传完才替换，中途加入的同套装备也只请求一次', async () => {
    const load = vi.fn(async (_: string) => new THREE.Texture());
    const initTexture = vi.fn();
    const surfaces = new SurfaceDetails(8, load);
    surfaces.uploader = { initTexture };
    const a = knight(), b = knight(), original = a.normalMap;
    const skin = new THREE.MeshStandardMaterial({ map: texture('skin') });
    surfaces.setHigh(true);
    surfaces.outfit(a, geometry);
    surfaces.skin(skin, { model: 'male', body: 'regular', hair: 'simple-parted' }, geometry);
    await flush();
    for (let i = 1; i <= 5; i++) {
      surfaces.updateTextures();
      if (i === 1) surfaces.outfit(b, geometry);
      expect(initTexture).toHaveBeenCalledTimes(i);
      if (i < 3) expect(a.normalMap).toBe(original);
      else {
        expect(a.normalMap).toBe(initTexture.mock.calls[0][0]);
        expect(a.map).toBe(b.map);
      }
      if (i < 5) expect(skin.normalMap).toBeNull();
    }
    expect(skin.normalMap).not.toBeNull();
    expect(load).toHaveBeenCalledTimes(5);
    surfaces.dispose();
  });

  it.each(['恢复', '降档', '离场'])('上下文丢失后暂停整套和部分上传的贴图，%s时保留正确的位图生命周期', async action => {
    const images = Array.from({ length: 5 }, () => ({ close: vi.fn() }));
    const queue = [...images];
    const decode = vi.fn(async () => queue.shift()!);
    vi.stubGlobal('createImageBitmap', decode);
    vi.stubGlobal('fetch', vi.fn(async () => ({ ok: true, blob: async () => new Blob() })));
    const initTexture = vi.fn(), domElement = new EventTarget();
    const surfaces = new SurfaceDetails(8);
    surfaces.uploader = { initTexture };
    surfaces.programs = new ScenePrograms({
      domElement, compile: vi.fn(), getContext: vi.fn(), info: { programs: [] },
    }, () => surfaces.resetUploads());
    const armor = knight(), original = armor.map;
    const skin = new THREE.MeshStandardMaterial({ map: texture('skin') });
    surfaces.setHigh(true);
    surfaces.outfit(armor, geometry);
    surfaces.skin(skin, { model: 'male', body: 'regular', hair: 'simple-parted' }, geometry);
    await flush();
    for (let i = 0; i < 4; i++) surfaces.updateTextures();
    const enhanced = armor.map;
    expect(enhanced).not.toBe(original);
    expect(skin.normalMap).toBeNull();
    const drop = vi.fn();
    for (const [texture] of initTexture.mock.calls) texture.addEventListener('dispose', drop);
    domElement.dispatchEvent(new Event('webglcontextlost'));
    for (let i = 0; i < 8; i++) surfaces.updateTextures();
    expect(initTexture).toHaveBeenCalledTimes(4);
    expect(drop).toHaveBeenCalledTimes(4);
    expect(armor.map).toBe(original);
    for (const image of images) expect(image.close).not.toHaveBeenCalled();
    if (action === '降档') surfaces.setHigh(false);
    if (action === '离场') surfaces.dispose();
    domElement.dispatchEvent(new Event('webglcontextrestored'));
    for (let i = 1; i <= 5; i++) {
      surfaces.updateTextures();
      const resume = action === '恢复';
      expect(initTexture).toHaveBeenCalledTimes(resume ? 4 + i : 4);
      expect(armor.map).toBe(resume && i === 5 ? enhanced : original);
      if (resume && i >= 2) expect(skin.normalMap?.image).toBe(images[3]);
      else expect(skin.normalMap).toBeNull();
    }
    surfaces.dispose();
    await flush();
    expect(decode).toHaveBeenCalledTimes(5);
    for (const image of images) expect(image.close).toHaveBeenCalledTimes(1);
  });

  it('中途上传失败时继续用内嵌图，释放全部通道并限次重试', async () => {
    vi.useFakeTimers();
    vi.spyOn(console, 'warn').mockImplementation(() => {});
    const released = vi.fn(), load = vi.fn(async () => {
      const result = new THREE.Texture();
      result.addEventListener('dispose', released);
      return result;
    });
    const surfaces = new SurfaceDetails(8, load);
    const initTexture = vi.fn().mockImplementationOnce(() => {}).mockImplementationOnce(() => { throw new Error('GPU'); });
    surfaces.uploader = { initTexture };
    const material = knight(), original = material.map;
    surfaces.setHigh(true);
    surfaces.outfit(material, geometry);
    await vi.advanceTimersByTimeAsync(0);
    surfaces.updateTextures();
    surfaces.updateTextures();
    surfaces.updateTextures();
    expect(initTexture).toHaveBeenCalledTimes(2);
    expect(material.map).toBe(original);
    expect(released).toHaveBeenCalledTimes(3);
    await vi.advanceTimersByTimeAsync(1000);
    expect(load).toHaveBeenCalledTimes(6);
    for (let i = 0; i < 3; i++) surfaces.updateTextures();
    expect(material.map).not.toBe(original);
    surfaces.dispose();
    expect(released).toHaveBeenCalledTimes(6);
  });

  it.each(['降档', '卸下', '离场'])('%s时取消尚未传完的整套图并释放所有通道', async action => {
    const released = vi.fn(), initTexture = vi.fn();
    const surfaces = new SurfaceDetails(8, async () => {
      const result = new THREE.Texture();
      result.addEventListener('dispose', released);
      return result;
    });
    surfaces.uploader = { initTexture };
    const material = knight(), base = material.map;
    surfaces.setHigh(true);
    surfaces.outfit(material, geometry);
    await flush();
    surfaces.updateTextures();
    if (action === '降档') surfaces.setHigh(false);
    else if (action === '卸下') material.dispose();
    else surfaces.dispose();
    surfaces.updateTextures();
    surfaces.dispose();
    expect(initTexture).toHaveBeenCalledOnce();
    expect(material.map).toBe(base);
    expect(released).toHaveBeenCalledTimes(3);
  });

  it('四套服装和六种体型的增强图可独立发布，尺寸、摘要和总预算符合清单', () => {
    const root = new URL('../public/models/surfaces-v1/', import.meta.url);
    const manifest = JSON.parse(readFileSync(new URL('manifest.json', root), 'utf8'));
    const expected = ['Knight', 'Wizard', 'Ranger', 'Peasant'].flatMap(style =>
      ['BaseColor', 'Normal', 'ORM'].map(channel => 'T_' + style + '_' + channel + '.webp'));
    for (const body of BODY_TYPES) for (const model of AVATAR_MODELS)
      for (const channel of ['Normal', 'ORM']) expected.push(`skin_${body}_${model}_${channel}.webp`);
    expect(Object.keys(manifest.files).sort()).toEqual(expected.sort());
    let bytes = 0;
    for (const file of expected) {
      const data = readFileSync(new URL(file, root));
      const size = file.startsWith('skin_') ? 512 : 1024;
      expect(data.toString('ascii', 8, 16)).toBe('WEBPVP8 ');
      expect(data.readUInt16LE(26) & 0x3fff).toBe(size);
      expect(data.readUInt16LE(28) & 0x3fff).toBe(size);
      expect(manifest.files[file]).toEqual({ bytes: data.length, size, sha256: createHash('sha256').update(data).digest('hex') });
      bytes += data.length;
    }
    expect(bytes).toBeLessThan(2 * 1024 * 1024);
  });

  it('只在正确 UV 上使用线性 ORM，尊重已有遮蔽和普通粗糙度贴图', () => {
    const material = knight(), map = material.roughnessMap!;
    map.name = 'T_Regular_Male_Roughness';
    usePackedOcclusion(geometry, material);
    expect(material.aoMap).toBeNull();
    map.name = 'Stone_ORM.png';
    map.colorSpace = THREE.SRGBColorSpace;
    usePackedOcclusion(geometry, material);
    expect(material.aoMap).toBeNull();
    map.colorSpace = THREE.NoColorSpace;
    map.channel = 1;
    usePackedOcclusion(geometry, material);
    expect(material.aoMap).toBeNull();
    map.channel = 0;
    const authored = material.aoMap = new THREE.Texture();
    usePackedOcclusion(geometry, material);
    expect(material.aoMap).toBe(authored);
    material.aoMap = null;
    const surfaces = new SurfaceDetails(4);
    surfaces.prepareScenery(new THREE.Mesh(geometry, material));
    expect(material.aoMap).toBe(map);
    expect(material.aoMapIntensity).toBe(.75);
    surfaces.setHigh(true);
    expect(material.map?.anisotropy).toBe(4);
    surfaces.setHigh(false);
    expect(map.anisotropy).toBe(2);
    surfaces.dispose();
  });

  it('WebGL 村屋内外共用 RGBA 程序，已有颜色原样保留，其他资源和后端不补色', () => {
    const surfaces = new SurfaceDetails();
    const wall = new THREE.Mesh(geometry.clone(), knight());
    surfaces.prepareScenery(wall, 'village');
    expect(wall.geometry.hasAttribute('color')).toBe(false);
    surfaces.programs = new ScenePrograms({ domElement: new EventTarget(), compile: vi.fn(), getContext: vi.fn(), info: { programs: [] } });
    const props = new THREE.Mesh(geometry.clone(), knight());
    const glass = new THREE.Mesh(geometry.clone(), new THREE.MeshStandardMaterial({ transparent: true }));
    const furniture = new THREE.Mesh(geometry.clone(), knight());
    const original = new THREE.BufferAttribute(new Uint8Array(16).fill(92), 4, true);
    furniture.geometry.setAttribute('color', original);
    furniture.material.vertexColors = true;
    surfaces.prepareScenery(props);
    surfaces.prepareScenery(new THREE.Group().add(wall, glass, furniture), 'village');
    const color = wall.geometry.getAttribute('color');
    expect(color).toMatchObject({ count: 4, itemSize: 4, normalized: true });
    expect(Array.from(color.array)).toEqual(Array(16).fill(255));
    expect(wall.material.vertexColors).toBe(true);
    expect(furniture.geometry.getAttribute('color')).toBe(original);
    expect(glass.geometry.hasAttribute('color')).toBe(false);
    expect(props.geometry.hasAttribute('color')).toBe(false);
    surfaces.dispose();
  });

  it('WebGL 切档只改已上传的独占场景图采样，未上传、内容更新、共用源和上下文丢失时保留正常上传', () => {
    const surfaces = new SurfaceDetails(8);
    const active = texture('wall'), pending = texture('pending'), changed = texture('changed');
    const shared = texture('shared'), copy = shared.clone();
    const root = new THREE.Group();
    for (const map of [active, pending, changed, shared, copy])
      root.add(new THREE.Mesh(geometry, new THREE.MeshStandardMaterial({ map })));
    const gl = { TEXTURE0: 1, TEXTURE_2D: 2, isContextLost: vi.fn(() => false), texParameterf: vi.fn() };
    const state = { activeTexture: vi.fn(), bindTexture: vi.fn(), unbindTexture: vi.fn() };
    const records = new Map<THREE.Texture, { __version: number; __webglTexture: object }>();
    surfaces.uploader = Object.assign(Object.create(THREE.WebGLRenderer.prototype), {
      getContext: () => gl, state, properties: records,
      extensions: { get: () => ({ TEXTURE_MAX_ANISOTROPY_EXT: 3 }) },
    });
    surfaces.prepareScenery(root);
    for (const t of [active, changed, shared, copy])
      records.set(t, { __version: t.version, __webglTexture: {} });
    changed.needsUpdate = true;
    const version = active.version;
    const other = [pending, changed, shared, copy].map(t => t.version);
    surfaces.setHigh(true, true);
    for (let i = 0; i < 6; i++) surfaces.updateTextures();
    expect(active.version).toBe(version);
    expect(active.anisotropy).toBe(8);
    expect(state.activeTexture).toHaveBeenCalledWith(1);
    expect(state.bindTexture).toHaveBeenCalledWith(2, records.get(active)!.__webglTexture, 1);
    expect(gl.texParameterf).toHaveBeenCalledExactlyOnceWith(2, 3, 8);
    expect(state.unbindTexture).toHaveBeenCalledOnce();
    expect([pending, changed, shared, copy].map(t => t.version)).toEqual(other.map(n => n + 1));
    gl.isContextLost.mockReturnValue(true);
    surfaces.setHigh(false, true);
    surfaces.updateTextures();
    expect(active.version).toBe(version + 1);
    expect(active.anisotropy).toBe(2);
    expect(gl.texParameterf).toHaveBeenCalledOnce();
    surfaces.dispose();
  });

  it('地图切档分帧调整场景贴图，连续切换只应用最新档位，销毁取消剩余更新', () => {
    const surfaces = new SurfaceDetails(16);
    const material = knight();
    const root = new THREE.Mesh(geometry, material);
    const samples = () => [material.map, material.normalMap, material.roughnessMap].map(t => t!.anisotropy);
    surfaces.prepareScenery(root);
    surfaces.prepareScenery(root);
    surfaces.setHigh(true, true);
    expect(samples()).toEqual([2, 2, 2]);
    surfaces.updateTextures();
    expect(samples()).toEqual([8, 2, 2]);
    surfaces.setHigh(false, true);
    surfaces.updateTextures();
    expect(samples()).toEqual([2, 2, 2]);
    surfaces.setHigh(true, true);
    for (let i = 0; i < 4; i++) surfaces.updateTextures();
    expect(samples()).toEqual([8, 8, 8]);
    surfaces.setHigh(false, true);
    surfaces.dispose();
    surfaces.updateTextures();
    expect(samples()).toEqual([8, 8, 8]);
  });

  it('多件装备共用整套贴图，卸下一件不影响其他角色，降档还原 GLB 并释放纹理', async () => {
    const load = vi.fn(async (_: string) => new THREE.Texture());
    const surfaces = new SurfaceDetails(16, load);
    const a = knight(), b = knight(), base = b.map, orm = b.roughnessMap;
    surfaces.outfit(a, geometry);
    surfaces.outfit(b, geometry);
    expect(load).not.toHaveBeenCalled();
    surfaces.setHigh(true);
    expect(load).toHaveBeenCalledTimes(3);
    expect(b.map).toBe(base);
    await flush();
    expect(a.map).toBe(b.map);
    expect(b.map).not.toBe(base);
    expect(b.map).toMatchObject({ flipY: false, anisotropy: 8, colorSpace: THREE.SRGBColorSpace });
    expect(b.normalMap!.colorSpace).toBe(THREE.NoColorSpace);
    expect(b.aoMap).toBe(b.metalnessMap);
    const dispose = vi.spyOn(b.aoMap!, 'dispose');
    a.dispose();
    expect(dispose).not.toHaveBeenCalled();
    surfaces.setHigh(false);
    expect(dispose).toHaveBeenCalledOnce();
    expect(b.map).toBe(base);
    expect(b.aoMap).toBe(orm);
    surfaces.setHigh(true);
    await flush();
    const last = vi.spyOn(b.map!, 'dispose');
    b.dispose();
    expect(last).toHaveBeenCalledOnce();
    surfaces.dispose();
  });

  it('皮肤保持原有底色、肤色和切线朝向，换肤色不会被迟到的法线覆盖', async () => {
    const load = vi.fn(async (_: string) => new THREE.Texture());
    const surfaces = new SurfaceDetails(8, load);
    const map = texture('Skin');
    const material = new THREE.MeshStandardMaterial({ map, roughness: .5 });
    material.normalScale.set(1, -1);
    surfaces.setHigh(true);
    surfaces.skin(material, defaultAppearance('female', 'teen'), geometry);
    material.color.setHex(0xe3a272);
    await flush();
    expect(load).toHaveBeenCalledTimes(2);
    expect(material.normalMap?.name).toBe('skin_teen_female_Normal');
    expect(material.normalScale.toArray()).toEqual([.72, -.72]);
    expect(material.roughnessMap).toBe(material.aoMap);
    expect(material.metalnessMap).toBeNull();
    expect(material.map).toBe(map);
    expect(material.color.getHex()).toBe(0xe3a272);
    surfaces.dispose();
    expect(material.normalMap).toBeNull();
    expect(material.normalScale.toArray()).toEqual([1, -1]);
    expect(material.roughness).toBe(.5);
  });

  it('降档后再开启精细，旧请求和离场后才到的请求不会覆盖新材质', async () => {
    const pending: ((t: THREE.Texture) => void)[] = [];
    const surfaces = new SurfaceDetails(8, () => new Promise(resolve => pending.push(resolve)));
    const a = knight(), b = knight(), base = b.map;
    surfaces.setHigh(true);
    surfaces.outfit(a, geometry);
    surfaces.setHigh(false);
    surfaces.setHigh(true);
    const resolve = (start: number) => pending.slice(start, start+3).map(fn => {
      const t = new THREE.Texture();
      vi.spyOn(t, 'dispose');
      fn(t);
      return t;
    });
    const current = resolve(3);
    await flush();
    const stale = resolve(0);
    await flush();
    expect(a.map).toBe(current[2]);
    for (const t of stale) expect(t.dispose).toHaveBeenCalledOnce();
    a.dispose();
    surfaces.outfit(b, geometry);
    b.dispose();
    const late = resolve(6);
    await flush();
    for (const t of late) expect(t.dispose).toHaveBeenCalledOnce();
    expect(b.map).toBe(base);
    surfaces.dispose();
  });

  it('部分通道下载失败时保留整套内嵌图，释放已加载的通道', async () => {
    const released = vi.fn();
    const surfaces = new SurfaceDetails(8, async url => {
      if (url.endsWith('_ORM.webp')) throw new Error('模拟网络失败');
      const t = new THREE.Texture();
      t.addEventListener('dispose', released);
      return t;
    });
    const material = knight(), base = material.map, normal = material.normalMap;
    surfaces.setHigh(true);
    surfaces.outfit(material, geometry);
    await flush();
    expect(material.map).toBe(base);
    expect(material.normalMap).toBe(normal);
    expect(released).toHaveBeenCalledTimes(2);
    surfaces.dispose();
  });

  it('首次下载失败后共用一次重试，等待期间新增的同套装备也能升级', async () => {
    vi.useFakeTimers();
    let fail = true;
    const load = vi.fn(async (url: string) => {
      if (fail && url.endsWith('_ORM.webp')) throw new Error('模拟临时故障');
      return new THREE.Texture();
    });
    const surfaces = new SurfaceDetails(8, load);
    const a = knight(), b = knight(), originalA = a.map, originalB = b.map;
    surfaces.setHigh(true);
    surfaces.outfit(a, geometry);
    await vi.advanceTimersByTimeAsync(500);
    fail = false;
    surfaces.outfit(b, geometry);
    await vi.advanceTimersByTimeAsync(499);
    expect(load).toHaveBeenCalledTimes(3);
    expect(a.map).toBe(originalA);
    expect(b.map).toBe(originalB);
    await vi.advanceTimersByTimeAsync(1);
    expect(load).toHaveBeenCalledTimes(6);
    expect(a.map).not.toBe(originalA);
    expect(b.map).toBe(a.map);
    expect(b.aoMap).toBe(a.metalnessMap);
    expect(vi.getTimerCount()).toBe(0);
    surfaces.dispose();
  });

  it('持续失败时只自动重试三次，重试耗尽后新穿戴能再次发起请求', async () => {
    vi.useFakeTimers();
    let offline = true;
    const load = vi.fn(async () => {
      if (offline) throw new Error('断网');
      return new THREE.Texture();
    });
    const surfaces = new SurfaceDetails(8, load);
    const a = knight(), base = a.map;
    surfaces.setHigh(true);
    surfaces.outfit(a, geometry);
    for (const [ms, calls] of [[1000, 6], [4000, 9], [15000, 12], [60000, 12]]) {
      await vi.advanceTimersByTimeAsync(ms);
      expect(load).toHaveBeenCalledTimes(calls);
      expect(a.map).toBe(base);
    }
    expect(vi.getTimerCount()).toBe(0);
    offline = false;
    const b = knight();
    surfaces.outfit(b, geometry);
    await vi.advanceTimersByTimeAsync(0);
    expect(load).toHaveBeenCalledTimes(15);
    expect(a.map).not.toBe(base);
    expect(b.map).toBe(a.map);
    surfaces.dispose();
  });

  it.each(['降档', '最后一件卸下', '关闭预览'])('%s会撤销等待中的贴图重试', async action => {
    vi.useFakeTimers();
    const load = vi.fn(async () => { throw new Error('模拟网络失败'); });
    const surfaces = new SurfaceDetails(8, load);
    const a = knight(), b = knight();
    surfaces.setHigh(true);
    surfaces.outfit(a, geometry);
    surfaces.outfit(b, geometry);
    await vi.advanceTimersByTimeAsync(100);
    a.dispose();
    expect(vi.getTimerCount()).toBe(1);
    if (action === '降档') surfaces.setHigh(false);
    else if (action === '最后一件卸下') b.dispose();
    else surfaces.dispose();
    expect(vi.getTimerCount()).toBe(0);
    await vi.advanceTimersByTimeAsync(60000);
    expect(load).toHaveBeenCalledTimes(3);
    surfaces.dispose();
  });
});
