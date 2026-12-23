import * as THREE from 'three';
import { isWebGPU, type GameRenderer } from './renderer';
import { EntityView } from './entities';
import type { CharacterAssets } from './entities';
import type { WorldReflections } from './daylight';
import { PortraitQueue } from './portraitQueue';
import type { PlayerPortraitRequest } from './portraitQueue';
import { loadMonsterPortrait } from './monsterPortraits';

const SIZE = 192;

/** 保留头像缓存使用的数据 URL，PNG 编码和读取都不阻塞下一帧。 */
export async function portraitUrl(canvas: HTMLCanvasElement): Promise<string> {
  const blob = await new Promise<Blob | null>(resolve => canvas.toBlob(resolve, 'image/png'));
  if (!blob) throw new Error('头像编码失败');
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onloadend = () => typeof reader.result === 'string'
      ? resolve(reader.result) : reject(reader.error ?? new Error('头像读取失败'));
    reader.readAsDataURL(blob);
  });
}

function rememberTarget(renderer: GameRenderer) {
  const face = renderer.getActiveCubeFace(), level = renderer.getActiveMipmapLevel();
  if (isWebGPU(renderer)) {
    const target = renderer.getRenderTarget();
    return () => renderer.setRenderTarget(target, face, level);
  }
  const target = renderer.getRenderTarget();
  return () => renderer.setRenderTarget(target, face, level);
}

/** 按头颈骨定位，兼顾不同体型和蓬松发型；下边保留肩部，上边给圆形头像留白。 */
export function portraitFrame(head: THREE.Vector3, neck: THREE.Vector3, hair: THREE.Box3): { center: THREE.Vector3; span: number } {
  const unit = Math.max(head.distanceTo(neck), 0.07);
  const top = Math.max(head.y + unit * 2.5, hair.isEmpty() ? -Infinity : hair.max.y);
  const bottom = neck.y - unit * 1.8;
  const width = hair.isEmpty() ? 0 : hair.max.x - hair.min.x;
  return { center: new THREE.Vector3(head.x, (top + bottom) / 2, head.z), span: Math.max(top - bottom, width * 1.35) * 1.18 };
}

/** 复用地图的渲染器；一张普通字节缓冲区、一次异步读回，不随游戏帧重复拍照。 */
export class CharacterPortraits {
  readonly queue: PortraitQueue;
  private readonly target = new THREE.WebGLRenderTarget(SIZE, SIZE, { type: THREE.UnsignedByteType, colorSpace: THREE.SRGBColorSpace, depthBuffer: true, stencilBuffer: false });
  private readonly scene = new THREE.Scene();
  private readonly camera = new THREE.OrthographicCamera(-1, 1, 1, -1, 0.1, 10);
  private disposed = false;

  constructor(private readonly renderer: GameRenderer, private readonly assets: CharacterAssets, private readonly reflections: WorldReflections) {
    const key = new THREE.DirectionalLight(0xfff0dd, 1.8);
    key.position.set(2, 3, 4);
    const rim = new THREE.DirectionalLight(0xaedbe8, 1.4);
    rim.position.set(-3, 2, -2);
    this.scene.add(key, rim, new THREE.HemisphereLight(0xe1ebf8, 0x685141, 1.1));
    this.queue = new PortraitQueue(request => request.kind === 'monster'
      ? loadMonsterPortrait(request.monsterKind, request.level) : this.render(request));
  }

  dispose(): void {
    this.disposed = true;
    this.queue.dispose();
    this.target.dispose();
  }

  private async render({ name, appearance }: PlayerPortraitRequest): Promise<string> {
    if (!await this.assets.load(appearance) || this.disposed) throw new Error('头像素材暂不可用');
    const view = new EntityView({ id: 0, kind: 'player', name, hp: 1, maxHp: 1, appearance }, true, this.assets, {}, this.reflections);
    this.scene.add(view.root);
    try {
      view.update(0);
      view.root.rotation.y = -0.2;
      view.root.updateMatrixWorld(true);
      const head = view.root.getObjectByName('Head'), neck = view.root.getObjectByName('neck_01');
      if (!head || !neck) throw new Error('头像缺少头颈挂点');
      const hair = new THREE.Box3();
      head.traverse(child => { if (child.name.startsWith('Hair_')) hair.expandByObject(child); });
      const { center, span } = portraitFrame(head.getWorldPosition(new THREE.Vector3()), neck.getWorldPosition(new THREE.Vector3()), hair);
      this.camera.left = this.camera.bottom = -span / 2;
      this.camera.right = this.camera.top = span / 2;
      this.camera.position.copy(center).add(new THREE.Vector3(0, 0, 3));
      this.camera.lookAt(center);
      this.camera.updateProjectionMatrix();
      const renderer = this.renderer;
      const previous = {
        restoreTarget: rememberTarget(renderer),
        viewport: renderer.getViewport(new THREE.Vector4()), scissor: renderer.getScissor(new THREE.Vector4()),
        scissorTest: renderer.getScissorTest(), color: renderer.getClearColor(new THREE.Color()), alpha: renderer.getClearAlpha(),
        autoClear: renderer.autoClear, shadow: renderer.shadowMap.enabled,
      };
      let reading: Promise<THREE.TypedArray>;
      try {
        renderer.setRenderTarget(this.target);
        renderer.setViewport(0, 0, SIZE, SIZE);
        renderer.setScissorTest(false);
        renderer.setClearColor(0x000000, 0);
        renderer.autoClear = true;
        renderer.shadowMap.enabled = false;
        renderer.render(this.scene, this.camera);
        reading = isWebGPU(renderer)
          ? renderer.readRenderTargetPixelsAsync(this.target, 0, 0, SIZE, SIZE)
          : renderer.readRenderTargetPixelsAsync(this.target, 0, 0, SIZE, SIZE, new Uint8Array(SIZE * SIZE * 4));
      } finally {
        // 等待 GPU 前立即还原，地图下一帧可以继续绘制。
        previous.restoreTarget();
        renderer.setViewport(previous.viewport);
        renderer.setScissor(previous.scissor);
        renderer.setScissorTest(previous.scissorTest);
        renderer.setClearColor(previous.color, previous.alpha);
        renderer.autoClear = previous.autoClear;
        renderer.shadowMap.enabled = previous.shadow;
      }
      const pixels = await reading;
      if (!(pixels instanceof Uint8Array)) throw new Error('头像像素格式无效');
      if (this.disposed) throw new Error('头像已关闭');
      const canvas = document.createElement('canvas');
      canvas.width = canvas.height = SIZE;
      // 像素已在内存中，避免为了导出 PNG 再上传到显卡并同步读回。
      const context = canvas.getContext('2d', { willReadFrequently: true });
      if (!context) throw new Error('头像画布暂不可用');
      const image = context.createImageData(SIZE, SIZE);
      // WebGPU 与 Canvas 都从左上角开始，只有 WebGL 需要上下翻转。
      if (isWebGPU(renderer)) image.data.set(pixels);
      else for (let y = 0; y < SIZE; y++) image.data.set(pixels.subarray(y * SIZE * 4, (y + 1) * SIZE * 4), (SIZE - y - 1) * SIZE * 4);
      context.putImageData(image, 0, 0);
      return portraitUrl(canvas);
    } finally {
      // EntityView 统一释放实例骨骼纹理，模型缓存中的几何体和贴图继续共用。
      view.dispose();
    }
  }
}

export function setPortraitImage(element: HTMLElement, image: string | null): void {
  element.classList.toggle('has-unit-portrait', image !== null);
  if (image) element.style.setProperty('--portrait-image', `url("${image}")`);
  else element.style.removeProperty('--portrait-image');
}
