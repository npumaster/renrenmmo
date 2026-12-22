import { createGameRenderer } from './renderer';

/** 只在收到 welcome 后，由显式请求实验模式的客户端下载模块、申请设备。 */
export async function worldRenderer(search: string, lost: (reason: unknown) => void) {
  const requested = new URLSearchParams(search).get('renderer') === 'webgpu';
  if (requested && globalThis.isSecureContext) {
    try {
      if (navigator.gpu) {
        const { createWebGPU } = await import('./webgpu/start');
        return { renderer: await createWebGPU(lost), fallback: false };
      }
    } catch (error) {
      console.warn('WebGPU 初始化失败，使用 WebGL 2', error);
    }
  }
  return { renderer: createGameRenderer(false), fallback: requested };
}
