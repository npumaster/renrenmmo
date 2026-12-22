import { WebGLRenderer, type Camera, type Scene } from 'three';
import type { Renderer } from 'three/webgpu';
import type { LabelRenderer } from './labelRenderer';
import { GameScene } from './worldLabels';

export type GameRenderer = WebGLRenderer | Renderer;

export function isWebGPU(renderer: GameRenderer): renderer is Renderer {
  return 'backend' in renderer;
}

export function disposeRenderer(renderer: GameRenderer): void {
  if (isWebGPU(renderer)) {
    renderer.onDeviceLost = renderer.onError = () => {};
    void renderer.dispose().catch(error => console.warn('释放 WebGPU 资源失败', error));
  } else {
    renderer.dispose();
    renderer.forceContextLoss();
  }
}

/** 场景渲染已更新本帧的世界矩阵，标签直接使用同一份结果，避免再走一遍全场骨架。 */
export function renderWorld(renderer: Pick<WebGLRenderer, 'render'>, labels: Pick<LabelRenderer, 'render'>,
  scene: Scene, camera: Camera): void {
  const world = scene instanceof GameScene && scene.matrixWorldAutoUpdate ? scene : undefined;
  const previous = world?.labelVersion;
  renderer.render(scene, camera);
  if (world) {
    // 上下文丢失时 WebGL 会提前返回，不能用旧列表把已离场的标签重新插回页面。
    if (world.labelVersion === previous) world.updateMatrixWorld();
    labels.render(world.labels, camera);
    return;
  }
  const autoUpdate = scene.matrixWorldAutoUpdate;
  scene.matrixWorldAutoUpdate = false;
  try {
    labels.render(scene, camera);
  } finally {
    scene.matrixWorldAutoUpdate = autoUpdate;
  }
}

export class WebGLContextError extends Error {
  constructor() {
    super('浏览器暂时无法创建 WebGL 2 画布。请关闭其他游戏标签页后重试，或用系统浏览器打开。');
  }
}

export function getGameContext(canvas: HTMLCanvasElement, alpha: boolean): WebGL2RenderingContext {
  const preferred: WebGLContextAttributes = { alpha, antialias: true, powerPreference: alpha ? 'default' : 'high-performance' };
  // 有些手机只接受默认 GPU 和不带多重采样的画布。直接取上下文，避免 Three.js 探测成功后仍抛错。
  for (const attributes of [preferred, { alpha, antialias: false, powerPreference: 'default' } as const]) {
    try {
      const context = canvas.getContext('webgl2', attributes) as WebGL2RenderingContext | null;
      if (context && !context.isContextLost()) return context;
    } catch {
      // 内嵌浏览器也可能用异常来拒绝这组属性。
    }
  }
  throw new WebGLContextError();
}

export function createGameRenderer(alpha: boolean): WebGLRenderer {
  const canvas = document.createElement('canvas');
  const context = getGameContext(canvas, alpha);
  try {
    return new WebGLRenderer({ canvas, context, alpha, antialias: context.getContextAttributes()?.antialias });
  } catch (error) {
    context.getExtension('WEBGL_lose_context')?.loseContext();
    throw error;
  }
}
