import * as THREE from 'three';
import type { Appearance } from '@mmo/shared';
import type { GameRenderer, ScenePrograms } from './renderer';

export const PACKED_OCCLUSION = 0.75;
const RETRY_DELAYS_MS = [1000, 4000, 15000];

/** r187 把各向异性计入纹理缓存键。独占的静态 2D 图只改采样参数，避免重新上传像素和生成 mipmap。 */
function updateSampler(renderer: THREE.WebGLRenderer, texture: THREE.Texture, samples: number): boolean {
  if (texture.constructor !== THREE.Texture || texture.isRenderTargetTexture ||
      texture.type !== THREE.UnsignedByteType || texture.magFilter === THREE.NearestFilter ||
      (texture.minFilter !== THREE.LinearMipmapLinearFilter && texture.minFilter !== THREE.NearestMipmapLinearFilter)) return false;
  const current = renderer.properties.get(texture) as { __webglTexture?: WebGLTexture; __version?: number } | undefined;
  // 从未出画、内容有更新或上下文刚恢复时仍由 Three.js 按最新参数上传。
  if (!current?.__webglTexture || current.__version !== texture.version) return false;
  const gl = renderer.getContext();
  if (gl.isContextLost()) return false;
  const ext = renderer.extensions.get('EXT_texture_filter_anisotropic') as EXT_texture_filter_anisotropic | null;
  if (!ext) return false;
  // 在场景提交之前执行，绑定状态必须和渲染器缓存保持一致。
  renderer.state.activeTexture(gl.TEXTURE0);
  renderer.state.bindTexture(gl.TEXTURE_2D, current.__webglTexture, gl.TEXTURE0);
  gl.texParameterf(gl.TEXTURE_2D, ext.TEXTURE_MAX_ANISOTROPY_EXT, samples);
  renderer.state.unbindTexture();
  return true;
}

/** 只复用明确标为 ORM 的线性数据图。普通粗糙度贴图的红通道不保证有意义。 */
export function usePackedOcclusion(geometry: THREE.BufferGeometry, material: THREE.MeshStandardMaterial): void {
  const map = material.roughnessMap;
  if (material.aoMap || !map || map.colorSpace !== THREE.NoColorSpace ||
      !/_ORM(?:\.(?:png|jpe?g|webp))?$/i.test(map.name) ||
      !geometry.hasAttribute(map.channel ? 'uv' + map.channel : 'uv')) return;
  material.aoMap = map;
  material.aoMapIntensity = PACKED_OCCLUSION;
}

type Material = THREE.MeshStandardMaterial;
type Maps = Pick<Material, 'map' | 'normalMap' | 'roughnessMap' | 'metalnessMap' | 'aoMap' |
  'aoMapIntensity' | 'roughness' | 'normalScale'>;
interface Atlas {
  users: Map<Material, Maps>;
  textures?: THREE.Texture[];
  pending?: Promise<void>;
  retryTimer?: ReturnType<typeof setTimeout>;
}

// WebGL 恢复时仅销毁旧显存记录。解码后的位图要留到整套替换、卸下或离场才关闭。
const bitmaps = new WeakMap<THREE.Texture, ImageBitmap>();

function releaseTexture(texture: THREE.Texture): void {
  texture.dispose();
  bitmaps.get(texture)?.close();
  bitmaps.delete(texture);
}

/** 保留解码后的像素，防止远处角色回到视野时在同一帧解码整套大图。 */
async function loadSurfaceTexture(url: string): Promise<THREE.Texture> {
  if (typeof createImageBitmap !== 'function') return new THREE.TextureLoader().loadAsync(url);
  // 从 HTMLImageElement 创建位图会在 load 回调中同步解码。直接交给浏览器异步解码压缩数据。
  const response = await fetch(url);
  if (!response.ok) throw new Error(`加载增强贴图失败 ${response.status} ${url}`);
  const blob = await response.blob();
  try {
    // 这些图和 glTF 一样不翻转 Y。色图由纹理的 SRGBColorSpace 处理，法线和 ORM 保留原值。
    const bitmap = await createImageBitmap(blob, { premultiplyAlpha: 'none', colorSpaceConversion: 'none' });
    const texture = new THREE.Texture(bitmap);
    texture.needsUpdate = true;
    bitmaps.set(texture, bitmap);
    return texture;
  } catch {
    // 旧版 WebView 可能不支持颜色选项。复用已下载的文件，避免再次请求。
    const local = URL.createObjectURL(blob);
    try {
      return await new THREE.TextureLoader().loadAsync(local);
    } finally {
      URL.revokeObjectURL(local);
    }
  }
}

/** 同一个渲染器里，同套服装共用三张图，同体型共用两张图。只改角色材质副本。 */
export class SurfaceDetails {
  programs?: ScenePrograms;
  uploader?: Pick<GameRenderer, 'initTexture'>;
  private readonly atlases = new Map<string, Atlas>();
  private readonly uploads = new Map<Atlas, { key: string; attempt: number; textures: THREE.Texture[]; next: number }>();
  private readonly scenery = new Set<THREE.Texture>();
  private readonly sources = new Map<THREE.Texture['source'], THREE.Texture | null>();
  private pendingFilters?: Iterator<THREE.Texture>;
  private high = false;

  constructor(private readonly maxAnisotropy = 1,
    private readonly load: (url: string) => Promise<THREE.Texture> = loadSurfaceTexture) {}

  setHigh(high: boolean, gradual = false): void {
    if (this.high === high) return;
    this.high = high;
    this.pendingFilters = gradual && this.scenery.size ? this.scenery.values() : undefined;
    if (!gradual) for (const texture of this.scenery) this.filter(texture);
    for (const [key, atlas] of this.atlases) {
      if (high) this.request(key, atlas);
      else this.release(atlas);
    }
  }

  /** 上下文丢失后不能继续使用旧显存。已解码的整套和只上传一部分的图集均从首张重传。 */
  resetUploads(): void {
    for (const upload of this.uploads.values()) {
      for (let i = 0; i < upload.next; i++) upload.textures[i].dispose();
      upload.next = 0;
    }
    for (const [key, atlas] of this.atlases) {
      const textures = this.detach(atlas);
      if (!textures) continue;
      for (const texture of textures) texture.dispose();
      this.uploads.set(atlas, { key, attempt: 0, textures, next: 0 });
    }
  }

  /** 地图每帧最多上传一张增强图或调整一张场景图。整套就绪后才同时替换所有使用者。 */
  updateTextures(): void {
    if (this.programs?.contextLost) return;
    if (this.uploader) for (const [atlas, upload] of this.uploads) {
      try {
        this.uploader.initTexture(upload.textures[upload.next]);
      } catch (error) {
        // 增强图是可选资源。上传异常不能中断下一帧，也不能把只传了一部分的纹理交给材质。
        console.warn('增强贴图上传失败，继续使用内嵌图。', error);
        this.release(atlas);
        this.retry(upload.key, atlas, upload.attempt);
        return;
      }
      if (++upload.next === upload.textures.length) {
        this.uploads.delete(atlas);
        this.activate(atlas, upload.textures);
      }
      return;
    }
    if (!this.pendingFilters) return;
    const next = this.pendingFilters.next();
    if (next.done) this.pendingFilters = undefined;
    else this.filter(next.value);
  }

  private filter(texture: THREE.Texture): void {
    if (!texture.generateMipmaps) return;
    const samples = Math.max(1, Math.min(this.maxAnisotropy, this.high ? 8 : 2));
    if (texture.anisotropy === samples) return;
    const applied = this.sources.get(texture.source) === texture && this.uploader instanceof THREE.WebGLRenderer &&
      updateSampler(this.uploader, texture, samples);
    texture.anisotropy = samples;
    if (!applied) texture.needsUpdate = true;
  }

  /** 房屋与场景装饰按地图独立加载，贴图由原资源包释放。 */
  prepareScenery(root: THREE.Object3D, pack: 'village' | 'props' = 'props'): void {
    root.traverse(node => {
      if (!(node instanceof THREE.Mesh)) return;
      for (const material of Array.isArray(node.material) ? node.material : [node.material]) {
        if (!(material instanceof THREE.MeshStandardMaterial)) continue;
        usePackedOcclusion(node.geometry, material);
        // WebGL 村屋外墙和室内家具的同类材质仅顶点色声明不同。缺色时乘白色，
        // 让进入房屋沿用外墙已编译的程序。保留原顶点色及透明度，玻璃和场景道具不参与。
        if (pack === 'village' && this.programs && material.aoMap && material.normalMap &&
            !Array.isArray(node.material) && !node.geometry.hasAttribute('color')) {
          const white = new Uint8Array(node.geometry.getAttribute('position').count * 4).fill(255);
          node.geometry.setAttribute('color', new THREE.BufferAttribute(white, 4, true));
          material.vertexColors = true;
        }
        for (const texture of [material.map, material.normalMap, material.roughnessMap]) {
          if (!texture || this.scenery.has(texture)) continue;
          this.scenery.add(texture);
          // 同一 Source 的不同 Texture 可能共用显存，保留 Three.js 的分配和引用计数逻辑。
          this.sources.set(texture.source, this.sources.has(texture.source) ? null : texture);
          this.filter(texture);
        }
      }
    });
  }

  skin(material: Material, appearance: Appearance, geometry: THREE.BufferGeometry): void {
    if (!material.map || !geometry.hasAttribute('uv')) return;
    this.bind('skin_' + appearance.body + '_' + appearance.model, material);
  }

  outfit(material: Material, geometry: THREE.BufferGeometry): void {
    usePackedOcclusion(geometry, material);
    const key = /^(T_(?:Knight|Wizard|Ranger|Peasant))_ORM$/.exec(material.roughnessMap?.name ?? '')?.[1];
    if (!key || !material.aoMap || material.aoMap !== material.roughnessMap ||
      material.metalnessMap !== material.roughnessMap || material.roughnessMap.channel !== 0 ||
      material.map?.name !== key + '_BaseColor' || material.normalMap?.name !== key + '_Normal') return;
    this.bind(key, material);
  }

  private bind(key: string, material: Material): void {
    const atlas: Atlas = this.atlases.get(key) ?? { users: new Map() };
    if (atlas.users.has(material)) return;
    this.atlases.set(key, atlas);
    const { map, normalMap, roughnessMap, metalnessMap, aoMap, aoMapIntensity, roughness, normalScale } = material;
    atlas.users.set(material, { map, normalMap, roughnessMap, metalnessMap, aoMap, aoMapIntensity, roughness, normalScale });
    const unbind = () => {
      material.removeEventListener('dispose', unbind);
      atlas.users.delete(material);
      if (atlas.users.size) return;
      this.atlases.delete(key);
      this.release(atlas);
    };
    material.addEventListener('dispose', unbind);
    if (atlas.textures) this.apply(material, atlas.textures);
    else if (this.high) this.request(key, atlas);
  }

  private request(key: string, atlas: Atlas, attempt = 0): void {
    if (atlas.pending || atlas.textures || this.uploads.has(atlas) || atlas.retryTimer !== undefined) return;
    const channels = key.startsWith('skin_') ? ['Normal', 'ORM'] : ['Normal', 'ORM', 'BaseColor'];
    const pending = Promise.allSettled(channels.map(async channel => {
      const name = key + '_' + channel;
      const texture = await this.load(import.meta.env.BASE_URL + 'models/surfaces-v1/' + name + '.webp');
      texture.name = name;
      texture.flipY = false;
      texture.wrapS = texture.wrapT = THREE.RepeatWrapping;
      texture.colorSpace = channel === 'BaseColor' ? THREE.SRGBColorSpace : THREE.NoColorSpace;
      this.filter(texture);
      return texture;
    })).then(results => {
      const textures = results.flatMap(r => r.status === 'fulfilled' ? [r.value] : []);
      // 迟到的旧请求不能清掉新请求，也不能为已经卸下的装备启动重试。
      const current = atlas.pending === pending;
      if (current) atlas.pending = undefined;
      if (!current || textures.length !== channels.length) {
        for (const texture of textures) releaseTexture(texture);
        if (current) this.retry(key, atlas, attempt);
        return;
      }
      if (this.uploader) this.uploads.set(atlas, { key, attempt, textures, next: 0 });
      else this.activate(atlas, textures);
    });
    atlas.pending = pending;
  }

  // 同一套图只有一个重试计时器。连续失败时保留内嵌图，后续新穿戴仍可重新请求。
  private retry(key: string, atlas: Atlas, attempt: number): void {
    const delay = RETRY_DELAYS_MS[attempt];
    if (delay === undefined) return;
    atlas.retryTimer = setTimeout(() => {
      atlas.retryTimer = undefined;
      this.request(key, atlas, attempt + 1);
    }, delay);
  }

  private activate(atlas: Atlas, textures: THREE.Texture[]): void {
    atlas.textures = textures;
    for (const material of atlas.users.keys()) this.apply(material, textures);
  }

  private apply(material: Material, [normal, orm, color]: THREE.Texture[]): void {
    material.normalMap = normal;
    material.roughnessMap = material.aoMap = orm;
    if (color) {
      material.map = color;
      material.metalnessMap = orm;
    } else {
      // 身体沿用当前肤色与底图，烘焙的局部遮蔽只影响间接光。
      material.aoMapIntensity = 0.55;
      material.roughness = 0.92;
      // GLTFLoader 对没有切线的网格已反转 Y，保留该方向。
      material.normalScale = material.normalScale.clone().multiplyScalar(0.72);
    }
    material.needsUpdate = true;
  }

  private release(atlas: Atlas): void {
    atlas.pending = undefined;
    const upload = this.uploads.get(atlas);
    if (upload) {
      this.uploads.delete(atlas);
      for (const texture of upload.textures) releaseTexture(texture);
    }
    if (atlas.retryTimer !== undefined) {
      clearTimeout(atlas.retryTimer);
      atlas.retryTimer = undefined;
    }
    const textures = this.detach(atlas);
    if (textures) for (const texture of textures) releaseTexture(texture);
  }

  private detach(atlas: Atlas): THREE.Texture[] | undefined {
    const textures = atlas.textures;
    if (!textures) return;
    for (const [material, original] of atlas.users) {
      Object.assign(material, original);
      material.needsUpdate = true;
    }
    atlas.textures = undefined;
    return textures;
  }

  dispose(): void {
    this.programs?.clear();
    this.programs = undefined;
    this.uploader = undefined;
    this.pendingFilters = undefined;
    for (const atlas of this.atlases.values()) this.release(atlas);
    this.atlases.clear();
    this.scenery.clear();
    this.sources.clear();
  }
}
