import * as THREE from 'three';
import { SurfaceDetails, usePackedOcclusion } from './surfaceDetails';

const WIDTH = 128;
const HEIGHT = 64;
const DIRECT_LIGHT_METALNESS = 0.45;
let pixels: Uint16Array<ArrayBuffer> | undefined;

/** 一张带天光、地面和两片亮部的全景，只用于反射。明暗交界在转动的剑面上形成移动的高光。 */
function skyPixels(): Uint16Array<ArrayBuffer> {
  const data = new Uint16Array(WIDTH * HEIGHT * 4);
  const sun = new THREE.Vector3(-35, 60, 25).normalize();
  const skyOpening = new THREE.Vector3(0.85, 0.36, -0.41).normalize();
  const direction = new THREE.Vector3();
  for (let y = 0; y < HEIGHT; y++) {
    const latitude = ((y + 0.5) / HEIGHT - 0.5) * Math.PI;
    const up = Math.sin(latitude), radius = Math.cos(latitude);
    const sky = THREE.MathUtils.smoothstep(up, -0.08, 0.19);
    const horizon = Math.exp(-((up - 0.12) ** 2) * 38);
    for (let x = 0; x < WIDTH; x++) {
      const longitude = ((x + 0.5) / WIDTH - 0.5) * Math.PI * 2;
      direction.set(radius * Math.cos(longitude), up, radius * Math.sin(longitude));
      const warm = Math.max(0, direction.dot(sun)) ** 42;
      const cool = Math.max(0, direction.dot(skyOpening)) ** 15;
      const i = (y * WIDTH + x) * 4;
      data[i] = THREE.DataUtils.toHalfFloat(0.10 + 0.21 * sky + 0.55 * horizon + 9 * warm + 2.2 * cool);
      data[i + 1] = THREE.DataUtils.toHalfFloat(0.095 + 0.35 * sky + 0.47 * horizon + 7.5 * warm + 2.9 * cool);
      data[i + 2] = THREE.DataUtils.toHalfFloat(0.06 + 0.61 * sky + 0.30 * horizon + 5.0 * warm + 3.8 * cool);
      data[i + 3] = 0x3c00; // 半精度浮点数 1。
    }
  }
  return data;
}

type ReflectionSupport = 'webgpu' | Pick<THREE.WebGLRenderer['extensions'], 'has'>;

/** Three.js 预过滤反射时需要能写入半精度浮点缓冲区，这并非所有 WebGL 2 设备都有。 */
function createDaylightReflection(extensions: ReflectionSupport): THREE.DataTexture | null {
  if (extensions !== 'webgpu' && !extensions.has('EXT_color_buffer_float') && !extensions.has('EXT_color_buffer_half_float')) return null;
  pixels ??= skyPixels();
  const texture = new THREE.DataTexture(pixels, WIDTH, HEIGHT, THREE.RGBAFormat, THREE.HalfFloatType);
  texture.mapping = THREE.EquirectangularReflectionMapping;
  texture.colorSpace = THREE.LinearSRGBColorSpace;
  texture.magFilter = texture.minFilter = THREE.LinearFilter;
  texture.wrapS = THREE.RepeatWrapping;
  texture.needsUpdate = true;
  return texture;
}

/** 地图只给角色和道具采样反射。装备和掉落物共用材质副本，试穿窗口仍能独立使用同一套素材。 */
export class WorldReflections {
  readonly texture: THREE.DataTexture | null;
  readonly surfaces: SurfaceDetails;
  private readonly items = new Map<THREE.MeshStandardMaterial, THREE.MeshStandardMaterial>();
  private readonly lit = new WeakSet<THREE.MeshStandardMaterial>();
  private readonly reactive = new Set<THREE.MeshStandardMaterial>();
  private intensity = .95;
  private yaw = 0;
  private readonly released = ({ target }: { target: THREE.MeshStandardMaterial }) => {
    target.removeEventListener('dispose', this.released);
    this.reactive.delete(target);
  };

  constructor(extensions: ReflectionSupport, anisotropy = 1,
    private readonly studio = false) {
    this.texture = createDaylightReflection(extensions);
    this.surfaces = new SurfaceDetails(anisotropy);
  }

  light(material: THREE.MeshStandardMaterial): void {
    // 预览的 scene.environment 同时提供漫反射与镜面光，不能被地图的 envMap 覆盖。
    if (this.studio && this.texture) return;
    if (!this.texture) {
      // 只有直射光时保留一部分漫反射，让背光的刀身和甲片仍能看清。
      material.metalness = Math.min(material.metalness, DIRECT_LIGHT_METALNESS);
      return;
    }
    material.envMap = this.texture;
    material.envMapIntensity = this.intensity;
    material.envMapRotation.y = this.yaw;
    this.reactive.add(material);
    material.addEventListener('dispose', this.released);
  }

  /** 保留同一张预过滤环境贴图。人物、掉落和新增装备都采用当前天光，试穿棚独立。 */
  setSun(intensity: number, yaw: number) {
    if (this.studio || !this.texture ||
        Math.abs(this.yaw - yaw) < .0005 && Math.abs(this.intensity - intensity) < .001) return;
    this.intensity = intensity;
    this.yaw = yaw;
    for (const material of this.reactive) {
      material.envMapIntensity = intensity;
      material.envMapRotation.y = yaw;
    }
  }

  lightItem(object: THREE.Object3D): void {
    if (this.studio && this.texture) return;
    object.traverse(child => {
      const mesh = child as THREE.Mesh;
      const source = mesh.material as THREE.MeshStandardMaterial | undefined;
      if (!mesh.isMesh || !source?.isMeshStandardMaterial) return;
      if (this.lit.has(source)) return;
      if (!this.texture && source.metalness <= DIRECT_LIGHT_METALNESS && !source.roughnessMap) return;
      let material = this.items.get(source);
      if (!material) {
        material = source.clone();
        usePackedOcclusion(mesh.geometry, material);
        this.light(material);
        this.lit.add(material);
        this.items.set(source, material);
      }
      mesh.material = material;
    });
  }

  dispose(): void {
    this.surfaces.dispose();
    for (const material of this.items.values()) material.dispose();
    this.items.clear();
    for (const material of this.reactive) material.removeEventListener('dispose', this.released);
    this.reactive.clear();
    this.texture?.dispose();
  }
}
