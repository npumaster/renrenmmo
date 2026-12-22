import { Renderer, WebGPUBackend } from 'three/webgpu';
import { disposeRenderer } from '../renderer';
import { WorldNodeLibrary } from './materials';
import { installParticles } from './particles';

/** 显式使用 WebGPU 后端。失败交给游戏既有的 WebGLRenderer，避免先创建一次 Three.js 内置的 WebGL 回退画布。 */
export async function createWebGPU(lost: (error: unknown) => void): Promise<Renderer> {
  const options = { alpha: false, antialias: true, powerPreference: 'high-performance' } as const;
  const backend = new WebGPUBackend(options);
  const renderer = new Renderer(backend, options);
  renderer.library = new WorldNodeLibrary();
  installParticles(renderer);
  // requestDevice 返回的设备可能已经丢失。先接收通知，避免 init 成功却永远不绘制。
  let startupFailure: unknown;
  renderer.onDeviceLost = renderer.onError = (reason: unknown) => { startupFailure = reason; };
  try {
    await renderer.init();
    if (startupFailure) throw startupFailure;
    // r187 默认到第一次绘制才配置画布。在创建场景和发送 syncReady 前确认能使用。
    if (!renderer.getContext()) throw new Error('无法创建 WebGPU 画布');
  } catch (error) {
    if (renderer.initialized) disposeRenderer(renderer);
    // init 本身被拒绝时，Renderer.dispose() 会再次等待同一个失败的 Promise。
    else (backend as WebGPUBackend & { device?: GPUDevice }).device?.destroy();
    throw error;
  }
  renderer.onDeviceLost = renderer.onError = (reason: unknown) => {
    // 关闭 WebSocket 可能要等一段时间，先阻止下一帧向已经失效的设备提交。
    void renderer.setAnimationLoop(null);
    lost(reason);
  };
  return renderer;
}
