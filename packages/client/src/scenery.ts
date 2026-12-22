import { windMaterial } from './ecology';
import { updateInstances } from './instanceUpdates';
import { fadeOccluder } from './relief';
import * as THREE from 'three';
import { RoundedBoxGeometry } from 'three/addons/geometries/RoundedBoxGeometry.js';
import { awningMesh, canopyValance, gableMesh, roofShell } from './architectureMesh';
import { rockMaterial, rockMesh, rockSurface } from './rockMeshes';
import type { RockShape } from './rockMeshes';
import { paintBark, paintFoliage, paintPlaster, paintRoofTiles } from './scenePaint';
import { barkTrunk, broadleafCrown, pineBough } from './treeMeshes';
import type { NatureAssets, NatureVariant } from './natureAssets';

const CHUNK_SIZE = 16;
const WIND_MARGIN = .16;
const SHADOW_MARGIN = .5;
// 低角度光线下，边缘实例的过滤阴影也可能落进画面。整批和单个实例取同一余量。
function clipMargin(mesh: THREE.InstancedMesh) {
  return WIND_MARGIN + (mesh.castShadow ? SHADOW_MARGIN : 0);
}
/** 无昼夜参数的旧场景按原来的投影方向裁剪。 */
export const DEFAULT_SUN = { x: -35 / 60, z: 25 / 60 };
export type LightSlope = Readonly<typeof DEFAULT_SUN>;

/** 对每个视锥面同时检查物件和它沿光线落到地面的影子。光源会转动，不能烘焙一个固定方向的包围盒。 */
export function inView(frustum: THREE.Frustum, bounds: THREE.Box3, sun?: LightSlope) {
  if (!sun) return frustum.intersectsBox(bounds);
  const { min, max } = bounds;
  const floor = Math.min(-.05, min.y);
  const height = max.y - floor;
  for (const plane of frustum.planes) {
    const { x, y, z } = plane.normal;
    const atFloor = x * (x > 0 ? max.x : min.x) + z * (z > 0 ? max.z : min.z) + floor * y + plane.constant;
    if (atFloor + height * Math.max(0, y, -x * sun.x - z * sun.z) < 0) return false;
  }
  return true;
}

/** 日月的正交投影比当前屏幕宽。只给这张阴影图增加主相机检查，保留画外投到屏内的影子。 */
export function clipShadowFrustum(shadow: THREE.Frustum, view: THREE.Frustum, sun: LightSlope): void {
  const insideLight = shadow.intersectsSphere.bind(shadow);
  const bounds = new THREE.Box3();
  // Three.js 每帧就地刷新光源视锥的平面，intersectsObject 传到这里的是当帧世界包围球。
  shadow.intersectsSphere = sphere => {
    if (!insideLight(sphere)) return false;
    if (view.intersectsSphere(sphere)) return true;
    sphere.getBoundingBox(bounds).expandByScalar(WIND_MARGIN + SHADOW_MARGIN);
    return inView(view, bounds, sun);
  };
}

type Vec3 = [number, number, number];
type Shape = 'box' | 'wood' | 'stone' | 'plaster' | 'gable' | 'roof' | 'awning' | 'valance' | 'glass'
  | 'trunk' | 'bark' | 'pine' | 'leaves' | 'produce' | 'grass' | 'fern' | 'bloom' | 'contact' | RockShape;

interface Placement {
  yaw?: number;
  pitch?: number;
  roll?: number;
  detail?: boolean;
}

interface Part extends Placement {
  position: Vec3;
  size: Vec3;
  color: number;
}

type NatureLayer = 'tree' | 'rock' | 'plant' | 'gravel';

interface NaturePlacement {
  position: Vec3;
  size: Vec3;
  yaw: number;
}

/** 同一张地图的区块共用静态几何和材质，卸载区块时只释放实例。 */
export class SceneryResources {
  private readonly parts = new Map<Shape, { geometry: THREE.BufferGeometry; material: THREE.Material }>();
  readonly focus = new THREE.Vector3();
  private readonly occluders = new Map<THREE.Material, THREE.Material>();
  readonly windTime = { value: 0 };
  readonly windDetail = { value: 1 };
  private readonly crowns = new Map<THREE.Material, THREE.Material>();
  private readonly blades = new Map<THREE.Material, THREE.Material>();

  swaying(source: THREE.Material, tree: boolean): THREE.Material {
    const materials = tree ? this.crowns : this.blades;
    let material = materials.get(source);
    if (!material) {
      material = windMaterial(source, this.windTime, this.windDetail, tree);
      materials.set(source, material);
    }
    return material;
  }

  private mountain?: THREE.Material;
  get relief(): THREE.Material {
    return this.mountain ??= fadeOccluder(rockMaterial(this.mineral ??= rockSurface(), false), this.focus, true);
  }

  occluder(source: THREE.Material): THREE.Material {
    let material = this.occluders.get(source);
    if (!material) {
      material = fadeOccluder(source, this.focus);
      if (material !== source) this.occluders.set(source, material);
    }
    return material;
  }

  private plaster?: THREE.Texture;
  private mineral?: THREE.Texture;

  constructor(private readonly wood: THREE.Texture, private readonly dust: THREE.Texture) {}

  part(shape: Shape) {
    let part = this.parts.get(shape);
    if (!part) {
      part = { geometry: partGeometry(shape), material: this.material(shape) };
      this.parts.set(shape, part);
    }
    return part;
  }

  private material(shape: Shape): THREE.Material {
    switch (shape) {
      case 'box':
      case 'produce': return new THREE.MeshStandardMaterial({ roughness: 0.89 });
      case 'wood':
      case 'trunk': return new THREE.MeshStandardMaterial({ map: this.wood, roughness: 0.91 });
      case 'stone': return masonryMaterial(this.dust);
      case 'plaster':
      case 'gable': return new THREE.MeshStandardMaterial({ map: this.plaster ??= paintPlaster(), roughness: 0.97 });
      case 'awning':
      case 'valance': return new THREE.MeshStandardMaterial({ map: this.plaster ??= paintPlaster(), roughness: 1, side: THREE.DoubleSide });
      case 'rock':
      case 'slab':
      case 'pebble': return rockMaterial(this.mineral ??= rockSurface(), shape === 'pebble');
      case 'roof': return new THREE.MeshStandardMaterial({ map: paintRoofTiles(), roughness: 0.80 });
      case 'glass': return new THREE.MeshStandardMaterial({ roughness: 0.44, emissive: 0x9a581d, emissiveIntensity: 0.42 });
      case 'bark': return new THREE.MeshStandardMaterial({ map: paintBark(), roughness: 0.95 });
      case 'pine':
      case 'leaves': return new THREE.MeshStandardMaterial({
        map: paintFoliage(shape === 'pine'), roughness: 0.93, vertexColors: true, emissive: 0x101b10, side: THREE.DoubleSide,
      });
      case 'grass':
      case 'fern':
      case 'bloom': return new THREE.MeshStandardMaterial({ roughness: 1, side: THREE.DoubleSide, vertexColors: true });
      case 'contact': return new THREE.MeshBasicMaterial({ map: contactTexture(), transparent: true, depthWrite: false });
    }
  }

  dispose(): void {
    const textures = new Set<THREE.Texture>();
    for (const { geometry, material } of this.parts.values()) {
      const texture = (material as THREE.MeshStandardMaterial).map;
      if (texture && texture !== this.wood && texture !== this.dust) textures.add(texture);
      geometry.dispose();
      material.dispose();
    }
    for (const texture of textures) texture.dispose();
    this.mountain?.dispose();
    for (const materials of [this.crowns, this.blades, this.occluders])
      for (const material of materials.values()) material.dispose();
    this.occluders.clear();
    this.mineral?.dispose();
    this.parts.clear();
  }
}

// 只收纳已烘焙的地形和静态实例。风和逐实例裁剪只改着色器或实例缓冲。
class SceneryGroup extends THREE.Group {
  private readonly world = new THREE.Matrix4();
  private dirty = true;

  constructor() {
    super();
    this.addEventListener('childadded', () => { this.dirty = true; });
  }

  override updateMatrixWorld(_force?: boolean): void {
    if (this.matrixAutoUpdate) this.updateMatrix();
    if (this.parent) this.world.multiplyMatrices(this.parent.matrixWorld, this.matrix);
    else this.world.copy(this.matrix);
    if (!this.dirty && this.world.equals(this.matrixWorld)) {
      this.matrixWorldNeedsUpdate = false;
      return;
    }
    this.dirty = false;
    super.updateMatrixWorld(true);
  }
}

/** 每个物件只建一套精细实例，实例变换已在世界坐标系下。 */
export class Scenery {
  readonly group = new SceneryGroup();
  private relief?: THREE.Mesh;
  addRelief(geometry: THREE.BufferGeometry, resources: SceneryResources): void {
    this.relief = new THREE.Mesh(geometry, resources.relief);
    this.relief.castShadow = this.relief.receiveShadow = true;
    this.group.add(this.relief);
  }

  private readonly batches: { mesh: THREE.InstancedMesh; bounds: THREE.Box3; clip?: InstanceClip }[] = [];
  private readonly parts = new Map<string, { shape: Shape; detail: boolean; entries: Part[] }>();
  private readonly natureBatches = new Map<string, { layer: NatureLayer; variant: NatureVariant; entries: NaturePlacement[] }>();

  constructor(private readonly nature: NatureAssets | null = null) {}

  add(shape: Shape, position: Vec3, size: Vec3, color: number, placement: Placement = {}): void {
    const { detail = false } = placement;
    const key = `${shape}:${Math.floor(position[0] / CHUNK_SIZE)}:${Math.floor(position[2] / CHUNK_SIZE)}:${detail}`;
    const part = { position, size, color, ...placement };
    const group = this.parts.get(key);
    if (group) group.entries.push(part);
    else this.parts.set(key, { shape, detail, entries: [part] });
  }

  /** 仅在指定的素材缺失时，由调用方为该物件放置备用模型。 */
  addNature(layer: NatureLayer, name: string, position: Vec3, size: Vec3, yaw: number): boolean {
    const variant = this.natureVariant(layer, name);
    if (!variant?.parts.length) return false;
    const key = `${layer}:${Math.floor(position[0] / CHUNK_SIZE)}:${Math.floor(position[2] / CHUNK_SIZE)}:${name}`;
    const entry = { position, size, yaw };
    const batch = this.natureBatches.get(key);
    if (batch) batch.entries.push(entry);
    else this.natureBatches.set(key, { layer, variant, entries: [entry] });
    return true;
  }

  build(resources: SceneryResources): void {
    const transform = new THREE.Object3D();
    const color = new THREE.Color();
    for (const { shape, detail, entries } of this.parts.values()) {
      const plant = shape === 'grass' || shape === 'fern' || shape === 'bloom';
      const { geometry, material } = resources.part(shape);
      const mesh = new THREE.InstancedMesh(geometry, plant ? resources.swaying(material, false) : material, entries.length);
      mesh.castShadow = shape !== 'contact' && shape !== 'glass' && shape !== 'gable' && shape !== 'valance'
        && shape !== 'pebble' && !plant && !detail;
      mesh.receiveShadow = shape !== 'contact' && shape !== 'glass';
      entries.forEach(({ position, size, color: tone, yaw = 0, pitch = 0, roll = 0 }, index) => {
        transform.position.set(...position);
        transform.scale.set(...size);
        transform.rotation.set(pitch, yaw, roll, 'YXZ');
        transform.updateMatrix();
        mesh.setMatrixAt(index, transform.matrix);
        mesh.setColorAt(index, color.setHex(tone));
      });
      this.addBatch(mesh);
    }
    for (const { layer, variant, entries } of this.natureBatches.values()) {
      for (const part of variant.parts) {
        const small = layer === 'plant' || layer === 'gravel';
        const adapt = (m: THREE.Material) => {
          if (layer === 'plant') return resources.swaying(m, false);
          if (small) return m;
          const occluding = resources.occluder(m);
          return layer === 'tree' ? resources.swaying(occluding, true) : occluding;
        };
        const material = Array.isArray(part.material) ? part.material.map(adapt) : adapt(part.material);
        const mesh = new THREE.InstancedMesh(part.geometry, material, entries.length);
        mesh.castShadow = part.castsShadow && !small;
        mesh.receiveShadow = layer !== 'plant';
        entries.forEach((entry, index) => {
          transform.position.set(...entry.position);
          transform.scale.set(...entry.size);
          transform.rotation.set(0, entry.yaw, 0);
          transform.updateMatrix();
          mesh.setMatrixAt(index, transform.matrix);
        });
        this.addBatch(mesh);
      }
    }
    this.parts.clear();
    this.natureBatches.clear();
  }

  private addBatch(mesh: THREE.InstancedMesh): void {
    mesh.computeBoundingSphere();
    mesh.computeBoundingBox();
    const bounds = mesh.boundingBox!.clone().expandByScalar(clipMargin(mesh));
    // 渲染器仍按主相机和阴影通道分别检查包围球，只需留出随风摇动的距离。
    mesh.boundingSphere!.radius += WIND_MARGIN;
    const clip = mesh.count >= 3 ? new InstanceClip(mesh) : undefined;
    this.batches.push({ mesh, bounds, clip });
    mesh.matrixAutoUpdate = false;
    this.group.add(mesh);
  }

  update(frustum: THREE.Frustum, sun: LightSlope = DEFAULT_SUN): void {
    for (const { mesh, bounds, clip } of this.batches) {
      const slope = mesh.castShadow ? sun : undefined;
      mesh.visible = inView(frustum, bounds, slope) && (!clip || clip.select(frustum, mesh, slope));
    }
  }

  private natureVariant(layer: NatureLayer, name: string): NatureVariant | undefined {
    if (layer === 'tree') return this.nature?.trees.get(name);
    if (layer === 'rock' || layer === 'gravel') return this.nature?.rocks.get(name);
    return this.nature?.plants.get(name);
  }

  dispose(): void {
    for (const { mesh } of this.batches) mesh.dispose();
    this.relief?.geometry.dispose();
    this.batches.length = 0;
    this.group.removeFromParent();
    this.group.clear();
  }
}

/** 仅在可见名单改变时上传数据。按原先顺序压紧颜色与矩阵，始终从完整副本恢复。 */
class InstanceClip {
  private readonly transforms: Float32Array;
  private readonly colors?: Float32Array;
  private readonly bounds: THREE.Box3[] = [];
  private readonly visible: Int32Array;

  constructor(mesh: THREE.InstancedMesh) {
    mesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
    mesh.instanceColor?.setUsage(THREE.DynamicDrawUsage);
    this.transforms = new Float32Array(mesh.instanceMatrix.array);
    if (mesh.instanceColor) this.colors = new Float32Array(mesh.instanceColor.array);
    this.visible = new Int32Array(mesh.count);
    const transform = new THREE.Matrix4();
    for (let i=0; i<mesh.count; i++) {
      this.visible[i]=i;
      mesh.getMatrixAt(i, transform);
      const box = mesh.geometry.boundingBox!.clone().applyMatrix4(transform);
      this.bounds.push(box.expandByScalar(clipMargin(mesh)));
    }
  }

  select(frustum: THREE.Frustum, mesh: THREE.InstancedMesh, sun?: LightSlope) {
    let count = 0, first = this.bounds.length, end = 0;
    for (let i=0;i<this.bounds.length;i++) {
      if (!inView(frustum, this.bounds[i], sun)) continue;
      if (this.visible[count] !== i) {
        this.visible[count] = i;
        mesh.instanceMatrix.array.set(this.transforms.subarray(16*i,16*i+16),16*count);
        if (this.colors) mesh.instanceColor!.array.set(this.colors.subarray(3*i,3*i+3),3*count);
        first = Math.min(first, count);
        end = count + 1;
      }
      count++;
    }
    if (first < end) {
      updateInstances(mesh.instanceMatrix, first, end);
      if (mesh.instanceColor) updateInstances(mesh.instanceColor, first, end);
    }
    mesh.count = count;
    return count > 0;
  }
}

function partGeometry(shape: Shape): THREE.BufferGeometry {
  switch (shape) {
    case 'box':
    case 'wood':
    case 'glass':
    case 'plaster': return new THREE.BoxGeometry(1, 1, 1);
    case 'stone': return new RoundedBoxGeometry(1, 1, 1, 1, 0.055);
    case 'trunk': return new THREE.CylinderGeometry(0.3, 0.5, 1, 7);
    case 'bark': return barkTrunk(false);
    case 'pine': return pineBough(false);
    case 'leaves': return broadleafCrown(false);
    case 'rock':
    case 'slab':
    case 'pebble': return rockMesh(shape, false);
    case 'produce': return new THREE.DodecahedronGeometry(0.5, 0);
    case 'grass': return bladeGeometry(0.075);
    case 'fern': return bladeGeometry(0.18);
    case 'bloom': return bloomGeometry();
    case 'contact': return new THREE.PlaneGeometry(1, 1).rotateX(-Math.PI / 2);
    case 'roof': return roofShell(false);
    case 'gable': return gableMesh();
    case 'awning': return awningMesh();
    case 'valance': return canopyValance();
  }
}

function shadeLeaves(geometry: THREE.BufferGeometry, bottom: number): THREE.BufferGeometry {
  const positions = geometry.getAttribute('position');
  const colors = new Float32Array(positions.count * 3);
  for (let i = 0; i < positions.count; i++) {
    const tint = THREE.MathUtils.lerp(bottom, 1.15, THREE.MathUtils.clamp(positions.getY(i) + 0.5, 0, 1));
    colors.set([tint * 0.98, tint, tint * 0.94], i * 3);
  }
  geometry.setAttribute('color', new THREE.BufferAttribute(colors, 3));
  return geometry;
}

function bladeGeometry(breadth: number): THREE.BufferGeometry {
  const vertices: number[] = [];
  for (let i = 0; i < 7; i++) {
    const angle = i * 2.39996;
    const x = Math.cos(angle);
    const z = Math.sin(angle);
    const span = 0.24 + (i % 3) * 0.12;
    const h = 0.57 + (i % 4) * 0.13;
    const blade = (at: number, y: number, edge: number): Vec3 => [x * at - z * edge, y, z * at + x * edge];
    const left = blade(0.04, 0, breadth * 0.42);
    const right = blade(0.04, 0, -breadth * 0.42);
    const tip = blade(span, h, 0);
    const bendLeft = blade(span * 0.36, h * 0.65, breadth * 0.60);
    const bendRight = blade(span * 0.36, h * 0.65, -breadth * 0.60);
    vertices.push(...left, ...right, ...bendLeft, ...bendLeft, ...right, ...bendRight, ...bendLeft, ...bendRight, ...tip);
  }
  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute('position', new THREE.Float32BufferAttribute(vertices, 3));
  geometry.computeVertexNormals();
  return shadeLeaves(geometry.translate(0, -0.35, 0), 0.68).translate(0, 0.35, 0);
}

function bloomGeometry(): THREE.BufferGeometry {
  const vertices: number[] = [];
  const colors: number[] = [];
  for (let petal = 0; petal < 5; petal++) {
    const a = (petal / 5) * Math.PI * 2;
    const x = Math.cos(a);
    const z = Math.sin(a);
    vertices.push(0, 0, 0, x * 0.36 - z * 0.24, 0.11, z * 0.36 + x * 0.24,
      x * 0.55, 0.18, z * 0.55, 0, 0, 0, x * 0.55, 0.18, z * 0.55,
      x * 0.36 + z * 0.24, 0.13, z * 0.36 - x * 0.24);
    colors.push(0.78, 0.68, 0.32, 0.98, 0.95, 0.82, 1.2, 1.17, 1.17,
      0.78, 0.68, 0.32, 1.2, 1.17, 1.17, 0.97, 0.91, 0.84);
  }
  const mesh = new THREE.BufferGeometry();
  mesh.setAttribute('position', new THREE.Float32BufferAttribute(vertices, 3));
  mesh.setAttribute('color', new THREE.Float32BufferAttribute(colors, 3));
  mesh.computeVertexNormals();
  return mesh;
}

function masonryMaterial(dust: THREE.Texture): THREE.MeshStandardMaterial {
  const material = new THREE.MeshStandardMaterial({ roughness: 0.98 });
  material.customProgramCacheKey = () => 'weathered-masonry';
  material.onBeforeCompile = (shader) => {
    shader.uniforms.uStoneGrain = { value: dust };
    shader.vertexShader = shader.vertexShader.replace('#include <common>', `#include <common>
      varying vec3 vBlock;
      varying float vBlockTop;`)
      .replace('#include <begin_vertex>', `#include <begin_vertex>
        vBlock = (instanceMatrix * vec4(position, 1.0)).xyz;
        vBlockTop = max(0.0, normal.y);
      `);
    shader.fragmentShader = shader.fragmentShader.replace('#include <common>', `#include <common>
      varying vec3 vBlock;
      varying float vBlockTop;
      uniform sampler2D uStoneGrain;`)
      .replace('#include <map_fragment>', `
        vec2 grainUV = mix(vec2(vBlock.x + vBlock.z * 0.79, vBlock.y * 1.18), vBlock.xz, vBlockTop);
        float grit = texture2D(uStoneGrain, grainUV * 0.74).r;
        float weather = mix(0.72, 1.23, smoothstep(0.25, 0.46, grit));
        float damp = 1.0 - smoothstep(0.15, 1.36, vBlock.y);
        float moss = smoothstep(0.36, 0.445, grit) * (0.10 + vBlockTop * 0.63 + damp * 0.19);
        diffuseColor.rgb = mix(diffuseColor.rgb * weather, vec3(0.131, 0.174, 0.079), moss);
      `);
  };
  return material;
}

function contactTexture(): THREE.DataTexture {
  const side = 32;
  const data = new Uint8Array(side ** 2 * 4);
  for (let y = 0; y < side; y++) {
    for (let x = 0; x < side; x++) {
      const d = Math.hypot(x + 0.5 - side / 2, y + 0.5 - side / 2) / (side / 2);
      data[(y * side + x) * 4 + 3] = Math.round(61 * Math.max(0, 1 - d ** 2) ** 2);
    }
  }
  const texture = new THREE.DataTexture(data, side, side);
  texture.magFilter = texture.minFilter = THREE.LinearFilter;
  texture.needsUpdate = true;
  return texture;
}
