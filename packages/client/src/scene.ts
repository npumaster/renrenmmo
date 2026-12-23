import * as THREE from 'three';
import type { SceneModels } from './entryModels';
import { merchantPosition, warehousePosition, SAFE_ZONE_RADIUS, villagePositions, valleySky, VALLEY_NOON_MS } from '@mmo/shared';
import type { GameMap, Point } from '@mmo/shared';
import { isWebGPU, ScenePrograms, type GameRenderer } from './renderer';
import { GameScene } from './worldLabels';
import { Footprints } from './footprints';
import { CrowdShadows, PLAYER_SHADOW_LAYER } from './crowdShadows';
import { createLandscape } from './landscape';
import { clipShadowFrustum } from './scenery';
import type { LandscapeTextures, TerrainLayerData } from './terrain';
import type { NatureAssets } from './natureAssets';
import { WorldReflections } from './daylight';
import { ValleyLight } from './valleyLight';

/** 雾从离镜头这么远的地方开始，到这么远时完全盖住。按宽屏下镜头的默认远近定的。 */
const FOG_NEAR = 37;
const FOG_FAR = 155;
/** 阴影只覆盖玩家周围这么大的范围，跟着玩家移动。 */
const SHADOW_RANGE = 45;
const MERCHANT_RUG_RADIUS = 1.3;

/** 3D 场景：地面、障碍物、安全区边界、商人的地毯、光照和雾。 */
export class WorldScene {
  readonly scene = new GameScene();
  readonly reflections: WorldReflections;
  readonly footprints: Footprints;
  readonly crowdShadows = new CrowdShadows();
  private reduced = false;
  private high = true;
  private readonly light = new ValleyLight();
  private readonly webgpu: boolean;
  private lastPhase = -Infinity;
  private readonly landscape: ReturnType<typeof createLandscape>;
  private readonly creatureBounds = new THREE.Sphere(new THREE.Vector3(), 4);
  private readonly fog = new THREE.Fog(0, FOG_NEAR, FOG_FAR);

  constructor(map: GameMap, textures: LandscapeTextures, renderer: GameRenderer, nature: NatureAssets | null = null,
    prepared?: TerrainLayerData, models?: SceneModels) {
    this.webgpu = isWebGPU(renderer);
    // WebGPU 的 rgba16float 支持渲染与过滤，直接保留日照环境反射。
    this.reflections = isWebGPU(renderer)
      ? new WorldReflections('webgpu', renderer.getMaxAnisotropy())
      : new WorldReflections(renderer.extensions, renderer.capabilities.getMaxAnisotropy());
    const surfaces = this.reflections.surfaces;
    if (!isWebGPU(renderer)) surfaces.programs = new ScenePrograms(renderer, () => {
      // 在旧上下文失效时解除阴影目标的释放监听。恢复后让 Three.js 按当前尺寸重新创建。
      const shadow = this.light.sun.shadow;
      shadow.map?.dispose();
      shadow.map = null;
      surfaces.resetUploads();
    });
    surfaces.uploader = renderer;
    const scene = this.scene;
    scene.background = this.light.horizon;
    scene.fog = this.fog;
    scene.add(this.light.ambient);
    this.setDayPhase(VALLEY_NOON_MS);
    const sun = this.light.sun;
    sun.castShadow = true;
    sun.shadow.camera.layers.enable(PLAYER_SHADOW_LAYER);
    sun.shadow.mapSize.set(2048, 2048);
    sun.shadow.camera.left = -SHADOW_RANGE;
    sun.shadow.camera.right = SHADOW_RANGE;
    sun.shadow.camera.top = SHADOW_RANGE;
    sun.shadow.camera.bottom = -SHADOW_RANGE;
    sun.shadow.camera.near = 1;
    sun.shadow.camera.far = 200;
    sun.shadow.bias = -0.0005;
    sun.shadow.normalBias = 0.03;
    sun.shadow.radius = 1.65;
    scene.add(sun, sun.target, this.crowdShadows.mesh);

    this.landscape = createLandscape(map, textures, nature, prepared, this.reflections.surfaces, models);
    clipShadowFrustum(sun.shadow.getFrustum(), this.landscape.frustum, this.light.slope);
    this.footprints = new Footprints(map, this.landscape.layers, this.landscape.reserved, textures.soles, !this.webgpu);
    scene.add(this.landscape.group, createSurroundings(map.size), this.footprints.mesh);
    for (const village of villagePositions(map.size)) {
      scene.add(createSafeZoneRing(village), createMerchantRug(merchantPosition(map.size, village.faction)));
      scene.add(createMerchantRug(warehousePosition(map.size, village.faction), 0x2f6b5e));
    }
    this.followSun(map.size / 2, map.size / 2);
  }

  setDayPhase(phase: number) {
    if (Math.abs(phase - this.lastPhase) < 100) return;
    this.lastPhase = phase;
    this.light.apply(valleySky(phase));
    this.fog.color.copy(this.light.horizon);
    this.reflections.setSun(this.light.reflection, this.light.yaw);
  }

  get lamps() { return this.light.lamps; }

  /** 上一帧镜头内及边缘的怪物都立即挂载，给移动和模型高度留出余量。 */
  creatureInView(x: number, z: number): boolean {
    this.creatureBounds.center.set(x, 1.5, z);
    return this.landscape.frustum.intersectsSphere(this.creatureBounds);
  }

  update(camera: THREE.Camera, seconds: number, local: Point, dt: number,
    sites?: ReadonlyMap<THREE.Object3D, THREE.Box3>): void {
    this.reflections.surfaces.updateTextures();
    this.followSun(local.x, local.z);
    this.landscape.update(camera, seconds, local, dt, this.light, sites);
  }

  dispose(): void {
    this.crowdShadows.dispose();
    this.light.sun.shadow.dispose();
    this.footprints.dispose();
    this.landscape.dispose();
    this.reflections.dispose();
  }

  setSurfaceDetail(high: boolean): void {
    this.high = high;
    this.reflections.surfaces.setHigh(high, true);
    this.landscape.setReducedDetail(this.reduced, high);
    this.footprints.setQuality(this.reduced, high);
  }

  setReducedDetail(reduced: boolean, ultra = false): void {
    this.reduced = reduced;
    this.landscape.setReducedDetail(reduced, this.high);
    this.footprints.setQuality(reduced, this.high);
    const shadow = this.light.sun.shadow;
    const size = reduced ? 1024 : ultra ? 4096 : 2048;
    if (shadow.mapSize.x === size) return;
    // WebGPU 的 ShadowNode 持有并自行缩放阴影贴图。
    if (!this.webgpu) {
      shadow.map?.dispose();
      shadow.map = null;
    }
    shadow.mapSize.set(size, size);
  }

  /**
   * 竖屏时镜头会按比例拉远（CameraRig.viewScale），雾也要跟着变远，
   * 不然镜头一拉远，整个画面就都罩在雾里了。
   */
  setViewScale(scale: number): void {
    this.fog.near = FOG_NEAR * scale;
    this.fog.far = FOG_FAR * scale;
  }

  /** 让平行光和它的阴影范围跟着玩家走。 */
  followSun(x: number, z: number): void {
    this.light.focus(x,z);
  }
}

/** 地图外面一圈深色的地面，让地图边界看得出来。 */
function createSurroundings(size: number): THREE.Mesh {
  const outer = new THREE.Mesh(
    new THREE.PlaneGeometry(size * 4, size * 4),
    new THREE.MeshStandardMaterial({ color: 0x33472b, roughness: 1, metalness: 0 }),
  );
  // 外圈低于整张地图。放在水面和地表之后，依靠深度测试跳过屏内已经覆盖的像素。
  outer.renderOrder = 3;
  outer.rotation.x = -Math.PI / 2;
  outer.position.set(size / 2, -0.05, size / 2);
  return outer;
}

/** 出生点周围安全区的边界：地上的一圈浅色线，怪物不会越过它。 */
function createSafeZoneRing(village: Point): THREE.Mesh {
  const geometry = new THREE.RingGeometry(SAFE_ZONE_RADIUS - 0.12, SAFE_ZONE_RADIUS + 0.12, 128);
  geometry.rotateX(-Math.PI / 2);
  const ring = new THREE.Mesh(
    geometry,
    new THREE.MeshBasicMaterial({ color: 0xd8f6ff, transparent: true, opacity: 0.55, depthWrite: false }),
  );
  ring.position.set(village.x, 0.03, village.z);
  return ring;
}

/**
 * 商人脚下的地毯：一块深红色的圆垫子，外面一圈金边。
 * 仓库管理员用同一块垫子换成青绿色，玩家老远也能区分两个固定 NPC。
 */
function createMerchantRug(at: Point, color = 0x8a2a3a): THREE.Group {
  const rug = new THREE.Group();
  const mat = new THREE.Mesh(
    new THREE.CircleGeometry(MERCHANT_RUG_RADIUS, 48),
    new THREE.MeshStandardMaterial({ color, roughness: 1, metalness: 0 }),
  );
  mat.receiveShadow = true;
  const trim = new THREE.Mesh(
    new THREE.RingGeometry(MERCHANT_RUG_RADIUS - 0.12, MERCHANT_RUG_RADIUS, 48),
    new THREE.MeshStandardMaterial({ color: 0xe8c060, roughness: 0.8, metalness: 0 }),
  );
  trim.position.z = 0.01;
  trim.receiveShadow = true;
  rug.add(mat, trim);
  rug.rotation.x = -Math.PI / 2;
  rug.position.set(at.x, 0.02, at.z);
  return rug;
}
