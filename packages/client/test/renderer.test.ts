import { describe, expect, it, vi } from 'vitest';
import { Camera, Object3D, Scene, ShaderChunk, type WebGLRenderer } from 'three';
import { getGameContext, renderWorld, ScenePrograms, WebGLContextError } from '../src/renderer';
import { GameScene } from '../src/worldLabels';

const gl = { isContextLost: () => false };

it('场景材质延后按种类预编译，替换、取消、离场和丢失上下文时跳过旧模型', () => {
  const before = ShaderChunk.lights_fragment_begin;
  const compile = vi.fn(() => {
    expect(ShaderChunk.lights_fragment_begin).not.toBe(before);
    return new Set<never>();
  });
  const programs = new ScenePrograms({ domElement: new EventTarget(), compile, info: { programs: [] }, getContext: vi.fn() });
  const scene = new GameScene(), camera = new Camera(), labels = { render: vi.fn() };
  const render = () => scene.updateMatrixWorld();
  const draw = () => renderWorld({ render }, labels, scene, camera, programs);
  const old = new Object3D(), replaced = new Object3D(), indoor = new Object3D(), cancelled = new Object3D();
  programs.queue('props', old);
  programs.queue('props', replaced);
  programs.cancel(old);
  programs.queue('ore', cancelled);
  programs.cancel(cancelled);
  programs.queue('indoor', indoor);
  for (let i = 0; i < 17; i++) draw();
  renderWorld({ render() {} }, labels, scene, camera, programs);
  const webgpu = { backend: {}, render };
  renderWorld(webgpu, labels, scene, camera, programs);
  expect(compile).not.toHaveBeenCalled();
  draw();
  expect(compile).toHaveBeenCalledExactlyOnceWith(replaced, camera, scene);
  draw(); draw();
  expect(compile).toHaveBeenCalledTimes(1);
  draw();
  expect(compile).toHaveBeenLastCalledWith(indoor, camera, scene);
  programs.queue('indoor', replaced);
  draw(); draw(); draw();
  expect(compile).toHaveBeenCalledTimes(2);
  programs.queue('ore', old);
  programs.clear();
  draw(); draw(); draw();
  expect(compile).toHaveBeenCalledTimes(2);
  expect(ShaderChunk.lights_fragment_begin).toBe(before);
});

function shaderProbe() {
  type Program = NonNullable<WebGLRenderer['info']['programs']>[number];
  const driver = {
    fenceSync: vi.fn(() => ({})), deleteSync: vi.fn(), clientWaitSync: vi.fn(() => 1),
    ALREADY_SIGNALED: 1, CONDITION_SATISFIED: 2,
    getExtension: vi.fn(() => ({ COMPLETION_STATUS_KHR: 4 })), getProgramParameter: vi.fn(() => true),
  };
  const old = vi.fn(), first = vi.fn(), second = vi.fn();
  const program = (getUniforms: typeof first) => ({ getUniforms, program: {} }) as unknown as Program;
  const active = [program(old)];
  const domElement = new EventTarget();
  const programs = new ScenePrograms({
    domElement,
    getContext: () => driver as unknown as WebGL2RenderingContext,
    info: { programs: active },
    compile: () => { active.push(program(first), program(second)); return new Set<never>(); },
  });
  const scene = new Scene(), camera = new Camera();
  programs.queue('indoor', new Object3D());
  function draw(frames: number) {
    for (let i = 0; i < frames; i++) {
      programs.beforeRender();
      programs.update(scene, camera);
    }
  }
  return { driver, active, old, first, second, draw, programs, domElement };
}

it('提交栅栏后丢失上下文，恢复时不等候或删除旧栅栏，可以重新预热', () => {
  const { driver, active, domElement, draw, programs, first } = shaderProbe();
  const remove = vi.spyOn(domElement, 'removeEventListener');
  draw(30);
  expect(driver.fenceSync).toHaveBeenCalledOnce();
  domElement.dispatchEvent(new Event('webglcontextlost'));
  active.length = 0;
  draw(6);
  expect(driver.clientWaitSync).not.toHaveBeenCalled();
  expect(driver.deleteSync).not.toHaveBeenCalled();
  expect(driver.fenceSync).toHaveBeenCalledOnce();
  programs.queue('indoor', new Object3D());
  draw(5);
  expect(first).toHaveBeenCalledOnce();
  programs.clear();
  expect(remove).toHaveBeenCalledWith('webglcontextlost', expect.any(Function));
});

it('只预热新增程序，驱动忙或仍在并行链接时跳过，已销毁的程序不再取 uniform', () => {
  const { driver, active, old, first, second, draw } = shaderProbe();
  driver.clientWaitSync.mockReturnValueOnce(3);
  driver.getProgramParameter.mockReturnValueOnce(false);
  draw(31);
  expect(driver.clientWaitSync).not.toHaveBeenCalled();
  draw(1);
  expect(driver.clientWaitSync).toHaveBeenCalledExactlyOnceWith(expect.anything(), 0, 0);
  expect(driver.getProgramParameter).not.toHaveBeenCalled();
  draw(3);
  expect(first).not.toHaveBeenCalled();
  draw(3);
  expect(first).toHaveBeenCalledOnce();
  expect(second).not.toHaveBeenCalled();
  active.pop();
  draw(8);
  expect(second).not.toHaveBeenCalled();
  expect(old).not.toHaveBeenCalled();
  expect(driver.deleteSync).toHaveBeenCalledTimes(4);
});

it('持续繁忙时停止探测，离开场景也释放最后一个栅栏', () => {
  const busy = shaderProbe();
  busy.driver.clientWaitSync.mockReturnValue(3);
  busy.draw(150);
  const count = busy.driver.fenceSync.mock.calls.length;
  expect(count).toBeGreaterThan(0);
  busy.draw(150);
  expect(busy.driver.fenceSync).toHaveBeenCalledTimes(count);
  expect(busy.driver.deleteSync).toHaveBeenCalledTimes(count);
  expect(busy.first).not.toHaveBeenCalled();

  const exiting = shaderProbe();
  exiting.draw(30);
  exiting.programs.clear();
  exiting.draw(6);
  expect(exiting.driver.deleteSync).toHaveBeenCalledOnce();
  expect(exiting.driver.clientWaitSync).not.toHaveBeenCalled();
});

it('只在 WebGL 主场景跳过零强度局部光，渲染异常也恢复原片段', () => {
  const before = ShaderChunk.lights_fragment_begin;
  const camera = new Camera(), scene = new GameScene(), labels = { render: vi.fn() };
  const render = () => {
    const chunk = ShaderChunk.lights_fragment_begin;
    expect(chunk).toContain('#if NUM_POINT_LIGHTS == 1 && NUM_POINT_LIGHT_SHADOWS == 0');
    expect(chunk).toContain('notEqual( pointLights[ 0 ].color');
    expect(chunk).toContain('getPointLightInfo( pointLight, geometryPosition, directLight )');
  };
  renderWorld({ render }, labels, scene, camera);
  expect(ShaderChunk.lights_fragment_begin).toBe(before);
  const ordinary = { backend: {}, render() { expect(ShaderChunk.lights_fragment_begin).toBe(before); } };
  renderWorld(ordinary, labels, scene, camera);
  renderWorld({ render: ordinary.render }, labels, new Scene(), camera);
  expect(() => renderWorld({ render() { render(); throw Error('绘制异常'); } }, labels, scene, camera)).toThrow('绘制异常');
  expect(ShaderChunk.lights_fragment_begin).toBe(before);
});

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
