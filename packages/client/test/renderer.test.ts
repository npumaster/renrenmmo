import { describe, expect, it, vi } from 'vitest';
import { Camera, Object3D, Scene } from 'three';
import { getGameContext, renderWorld, WebGLContextError } from '../src/renderer';

const gl = { isContextLost: () => false };

describe('场景与头顶标签共用本帧世界矩阵', () => {
  it('每帧只更新一次，标签能直接读到这次移动的结果', () => {
    const scene = new Scene(), camera = new Camera(), player = new Object3D();
    scene.add(player);
    const positions: number[] = [];
    const update = vi.spyOn(scene, 'updateMatrixWorld');
    const draw = () => { if (scene.matrixWorldAutoUpdate) scene.updateMatrixWorld(); };
    const labels = { render() { draw(); positions.push(player.matrixWorld.elements[12]); } };
    for (const x of [3, 8]) {
      player.position.x = x;
      renderWorld({ render: draw }, labels, scene, camera);
    }
    expect(positions).toEqual([3, 8]);
    expect(update).toHaveBeenCalledTimes(2);
    expect(scene.matrixWorldAutoUpdate).toBe(true);
  });

  it.each([true, false])('标签绘制失败后恢复场景原来的自动更新设置 %s', enabled => {
    const scene = new Scene();
    scene.matrixWorldAutoUpdate = enabled;
    expect(() => renderWorld({ render() {} }, { render() { throw Error('标签异常'); } }, scene, new Camera()))
      .toThrow('标签异常');
    expect(scene.matrixWorldAutoUpdate).toBe(enabled);
  });
});

describe('创建 WebGL 2 画布', () => {
  it('设备接受首选画质时只创建一次上下文', () => {
    const getContext = vi.fn().mockReturnValue(gl);
    expect(getGameContext({ getContext } as unknown as HTMLCanvasElement, false)).toBe(gl);
    expect(getContext).toHaveBeenCalledExactlyOnceWith('webgl2', { alpha: false, antialias: true, powerPreference: 'high-performance' });
  });

  it.each([false, true])('首选参数被拒绝时用默认 GPU 和单采样重试，保留透明度 %s', alpha => {
    const getContext = vi.fn().mockReturnValueOnce(null).mockReturnValue(gl);
    expect(getGameContext({ getContext } as unknown as HTMLCanvasElement, alpha)).toBe(gl);
    expect(getContext).toHaveBeenNthCalledWith(2, 'webgl2', { alpha, antialias: false, powerPreference: 'default' });
  });

  it('同时处理抛出异常和已丢失的上下文，两次均不可用才报告图形错误', () => {
    const getContext = vi.fn().mockImplementationOnce(() => { throw new Error('画布受限'); })
      .mockReturnValue({ isContextLost: () => true });
    expect(() => getGameContext({ getContext } as unknown as HTMLCanvasElement, true)).toThrow(WebGLContextError);
    expect(getContext).toHaveBeenCalledTimes(2);
  });
});
