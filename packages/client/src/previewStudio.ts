import * as THREE from 'three';
import { RoomEnvironment } from 'three/addons/environments/RoomEnvironment.js';
import { WorldReflections } from './daylight';
import { RenderQuality } from './renderQuality';
import { loadSettings } from './settings';

// 预览子场景的第 1 层只供接触阴影使用。换装会异步挂载网格，每次采样前同步投影资格。
const FOOT_SHADOW_LAYER = 1;
function syncFootShadowLayer(node: THREE.Object3D): void {
  if (node instanceof THREE.Mesh && node.castShadow && node.layers.isEnabled(0)) {
    node.layers.enable(FOOT_SHADOW_LAYER);
  } else {
    node.layers.disable(FOOT_SHADOW_LAYER);
  }
}

/** 从台面向上看脚底，离地越高遮蔽越淡。只渲染人物子场景，不把展台和主光阴影画进深度图。 */
class FootShadow {
  private readonly camera = new THREE.OrthographicCamera(-.6, .6, .6, -.6, 0, .42);
  private readonly depth = new THREE.MeshDepthMaterial({ side: THREE.DoubleSide });
  private readonly target = new THREE.WebGLRenderTarget(128, 128, {
    generateMipmaps: true, minFilter: THREE.LinearMipmapLinearFilter,
  });
  readonly mesh = new THREE.Mesh(new THREE.CircleGeometry(.6, 64), new THREE.ShaderMaterial({
    uniforms: { footprint: { value: this.target.texture } },
    transparent: true, depthWrite: false,
    vertexShader: `
      varying vec2 floorUV;
      void main() {
        floorUV = vec2(uv.x, 1.0 - uv.y);
        gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
      }`,
    fragmentShader: `
      uniform sampler2D footprint;
      varying vec2 floorUV;
      void main() {
        float contact = textureLod(footprint, floorUV, 1.0).r;
        float soft = textureLod(footprint, floorUV, 2.9).r;
        gl_FragColor = vec4(0.0, 0.0, 0.0, 0.36 * contact + 0.28 * soft);
      }`,
  }));

  constructor() {
    this.camera.position.y = -.04;
    this.camera.layers.set(FOOT_SHADOW_LAYER);
    this.camera.up.set(0, 0, 1);
    this.camera.lookAt(0, 1, 0);
    this.mesh.rotation.x = -Math.PI / 2;
    this.mesh.position.y = .004;
    this.mesh.renderOrder = -1;
  }

  update(renderer: THREE.WebGLRenderer, stage: THREE.Scene): void {
    stage.traverseVisible(syncFootShadowLayer);
    const previous = renderer.getRenderTarget(), material = stage.overrideMaterial;
    try {
      stage.overrideMaterial = this.depth;
      renderer.setRenderTarget(this.target);
      renderer.render(stage, this.camera);
    } finally {
      renderer.setRenderTarget(previous);
      stage.overrideMaterial = material;
    }
  }

  dispose(): void {
    this.mesh.removeFromParent();
    this.depth.dispose();
    this.mesh.material.dispose();
    this.mesh.geometry.dispose();
    this.target.dispose();
  }
}

/** 选角、修改外观、装备预览共用。室内反射只在精细预览首次出现时预过滤一次。 */
export class PreviewStudio {
  readonly reflections: WorldReflections;
  private readonly quality = new RenderQuality('preview');
  private readonly contact = new FootShadow();
  private readonly sky = new THREE.HemisphereLight(0xeff6ff, 0xa08069, 1.4);
  private readonly key = new THREE.DirectionalLight(0xfff0da, 4.1);
  private readonly rim = new THREE.DirectionalLight(0xc6e4ff, 2.4);
  private readonly fill = new THREE.DirectionalLight(0xffe5cf, .52);
  private environment?: THREE.WebGLRenderTarget;
  private lastFootprint = -Infinity;
  private lastYaw = 0;

  constructor(private readonly renderer: THREE.WebGLRenderer, private readonly scene: THREE.Scene) {
    this.reflections = new WorldReflections(renderer.extensions, renderer.capabilities.getMaxAnisotropy(), true);
    this.quality.setMode(loadSettings().quality);
    renderer.toneMapping = THREE.ACESFilmicToneMapping;
    renderer.toneMappingExposure = 1.15;
    renderer.shadowMap.type = THREE.PCFShadowMap;
    this.key.position.set(-3.6, 7, 5.5);
    this.key.target.position.y = .85;
    this.rim.position.set(4, 4, -5);
    this.fill.position.set(4, 1, 3);
    const shadow = this.key.shadow;
    shadow.mapSize.set(1024, 1024);
    Object.assign(shadow.camera, { left: -1.6, right: 1.6, top: 1.6, bottom: -1.6, near: 1, far: 18 });
    shadow.camera.updateProjectionMatrix();
    shadow.bias = -.00008;
    shadow.normalBias = .005;
    shadow.radius = 2;
    scene.add(this.sky, this.key, this.key.target, this.rim, this.fill, this.contact.mesh);
    this.configure();
  }

  private configure(): void {
    const { renderer, scene } = this;
    const high = this.quality.detailedSurfaces();
    this.reflections.surfaces.setHigh(high);
    renderer.setPixelRatio(this.quality.pixelRatio(devicePixelRatio));
    const shadowSize = this.quality.ultra ? 2048 : 1024;
    const shadow = this.key.shadow;
    if (shadow.mapSize.x !== shadowSize) {
      shadow.map?.dispose();
      shadow.map = null;
      shadow.mapSize.set(shadowSize, shadowSize);
    }
    renderer.shadowMap.enabled = this.key.castShadow = high;
    if (high && this.reflections.texture) {
      const room = new RoomEnvironment();
      const generator = new THREE.PMREMGenerator(renderer);
      const previous = renderer.getRenderTarget();
      try {
        this.environment = generator.fromScene(room, .025, .1, 100, { size: 128 });
      } catch {
        // 可选反射目标分配失败时沿用地图天光，保留选角功能。
      } finally {
        renderer.setRenderTarget(previous);
        generator.dispose();
        room.traverse(node => { if (node instanceof THREE.InstancedMesh) node.dispose(); });
        room.dispose();
      }
    } else {
      this.environment?.dispose();
      this.environment = undefined;
      this.key.shadow.dispose();
      this.key.shadow.map = null;
    }
    scene.environment = this.environment?.texture ?? this.reflections.texture;
    scene.environmentIntensity = this.environment ? .34 : .95;
    this.sky.intensity = scene.environment ? 1.4 : 2.6;
  }

  update(stage: THREE.Scene, now: number): void {
    if (this.quality.update(now, document.visibilityState === 'visible')) this.configure();
    // 低开销档待机时降低接触阴影刷新率。手动旋转仍逐帧跟随。
    if (this.key.castShadow || this.lastYaw !== stage.rotation.y || now - this.lastFootprint >= 100) {
      this.contact.update(this.renderer, stage);
      this.lastFootprint = now;
      this.lastYaw = stage.rotation.y;
    }
  }

  dispose(): void {
    this.scene.environment = null;
    this.scene.remove(this.sky, this.key, this.key.target, this.rim, this.fill);
    this.environment?.dispose();
    this.key.shadow.dispose();
    this.contact.dispose();
    this.reflections.dispose();
  }
}
