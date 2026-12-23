import * as THREE from 'three';
import type { Appearance } from '@mmo/shared';
import type { ScenePrograms } from './renderer';

export const PACKED_OCCLUSION = 0.75;
const RETRY_DELAYS_MS = [1000, 4000, 15000];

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

/** 保留解码后的像素，防止远处角色回到视野时在同一帧解码整套大图。 */
async function loadSurfaceTexture(url: string): Promise<THREE.Texture> {
  const texture: THREE.Texture<HTMLImageElement | ImageBitmap> = await new THREE.TextureLoader().loadAsync(url);
  if (typeof createImageBitmap !== 'function') return texture;
  try {
    // 这些图和 glTF 一样不翻转 Y。色图由纹理的 SRGBColorSpace 处理，法线和 ORM 保留原值。
    const bitmap = await createImageBitmap(texture.image, { premultiplyAlpha: 'none', colorSpaceConversion: 'none' });
    texture.image = bitmap;
    const close = () => {
      texture.removeEventListener('dispose', close);
      bitmap.close();
    };
    texture.addEventListener('dispose', close);
  } catch {
    // 部分浏览器无法按指定色彩选项创建位图，沿用已经加载的图片。
  }
  return texture;
}

/** 同一个渲染器里，同套服装共用三张图，同体型共用两张图。只改角色材质副本。 */
export class SurfaceDetails {
  programs?: ScenePrograms;
  private readonly atlases = new Map<string, Atlas>();
  private readonly scenery = new Set<THREE.Texture>();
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

  /** Three.js 改各向异性时会重传贴图。地图每帧只改一张，再次切档时按最新档位从头核对。 */
  updateSceneryFilter(): void {
    if (!this.pendingFilters) return;
    const next = this.pendingFilters.next();
    if (next.done) this.pendingFilters = undefined;
    else this.filter(next.value);
  }

  private filter(texture: THREE.Texture): void {
    if (!texture.generateMipmaps) return;
    const samples = Math.max(1, Math.min(this.maxAnisotropy, this.high ? 8 : 2));
    if (texture.anisotropy === samples) return;
    texture.anisotropy = samples;
    texture.needsUpdate = true;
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
    if (atlas.pending || atlas.textures || atlas.retryTimer !== undefined) return;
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
        for (const texture of textures) texture.dispose();
        // 同一套图只有一个重试计时器。连续失败时保留内嵌图，后续新穿戴仍可重新请求。
        const delay = RETRY_DELAYS_MS[attempt];
        if (current && delay !== undefined) {
          atlas.retryTimer = setTimeout(() => {
            atlas.retryTimer = undefined;
            this.request(key, atlas, attempt + 1);
          }, delay);
        }
        return;
      }
      atlas.textures = textures;
      for (const material of atlas.users.keys()) this.apply(material, textures);
    });
    atlas.pending = pending;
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
    if (atlas.retryTimer !== undefined) {
      clearTimeout(atlas.retryTimer);
      atlas.retryTimer = undefined;
    }
    if (!atlas.textures) return;
    for (const [material, original] of atlas.users) {
      Object.assign(material, original);
      material.needsUpdate = true;
    }
    for (const texture of atlas.textures) texture.dispose();
    atlas.textures = undefined;
  }

  dispose(): void {
    this.programs?.clear();
    this.programs = undefined;
    this.pendingFilters = undefined;
    for (const atlas of this.atlases.values()) this.release(atlas);
    this.atlases.clear();
    this.scenery.clear();
  }
}
