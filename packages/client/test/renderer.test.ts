import { describe, expect, it, vi } from 'vitest';
import {
  BoxGeometry, Camera, Color, InstancedMesh, MeshDepthMaterial, MeshStandardMaterial, Object3D,
  Scene, ShaderChunk, SkinnedMesh, Texture, type WebGLRenderer,
} from 'three';
import { getGameContext, renderWorld, ScenePrograms, WebGLContextError } from '../src/renderer';
import { GameScene } from '../src/worldLabels';

const gl = { isContextLost: () => false };

it('同类不透明投影复用深度材质，保留自定义、透明和裁剪材质的原始投影，离场释放', () => {
  const programs = new ScenePrograms({ domElement: new EventTarget(), compile: vi.fn(), getContext: vi.fn(), info: { programs: [] } });
  const geometry = new BoxGeometry(), material = new MeshStandardMaterial();
  const skin = () => new SkinnedMesh(geometry, material);
  const a = skin(), b = skin(), alpha = skin(), custom = skin(), unlit = skin();
  const instance = () => new InstancedMesh(geometry, material, 2);
  const plain = instance(), colored = instance();
  colored.setColorAt(0, new Color());
  const original = custom.customDepthMaterial = new MeshDepthMaterial();
  alpha.material = new MeshStandardMaterial({ alphaTest: .4 });
  for (const mesh of [a, b, alpha, custom, plain, colored]) {
    mesh.castShadow = true;
    programs.prepareShadow(mesh);
  }
  programs.prepareShadow(unlit);
  expect(unlit.customDepthMaterial).toBeUndefined();
  expect(alpha.customDepthMaterial).toBeUndefined();
  expect(custom.customDepthMaterial).toBe(original);
  expect(a.customDepthMaterial).toBe(b.customDepthMaterial);
  const variants = [a, plain, colored].map(mesh => mesh.customDepthMaterial!);
  expect(new Set(variants).size).toBe(3);
  const dispose = variants.map(m => vi.spyOn(m, 'dispose'));
  const untouched = vi.spyOn(original, 'dispose');
  programs.clear();
  for (const release of dispose) expect(release).toHaveBeenCalledOnce();
  expect(untouched).not.toHaveBeenCalled();
});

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
    ALREADY_SIGNALED: 1, CONDITION_SATISFIED: 2, TIMEOUT_EXPIRED: 3,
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

it('画外碎石和木箱只在常规队列清空且三帧内有余量时逐个提交，重复和取消不占次数', () => {
  const { draw, driver, active, programs } = shaderProbe();
  const stone = new Object3D(), chest = new Object3D(), old = new Object3D();
  programs.queueWhenIdle('stone', old);
  programs.queueWhenIdle('stone', stone);
  programs.queueWhenIdle('extra', old);
  programs.cancel(old);
  programs.queueWhenIdle('chest', chest);
  const clock = vi.spyOn(performance, 'now').mockReturnValue(0);
  try {
    draw(21);
    expect(active).toHaveLength(3);
    clock.mockReturnValue(91);
    draw(3);
    expect(active).toHaveLength(3);
    clock.mockReturnValue(181);
    draw(3);
    expect(active).toHaveLength(5);
    programs.queueWhenIdle('stone', stone);
    clock.mockReturnValue(231);
    draw(3);
    expect(active).toHaveLength(7);
    expect(driver.clientWaitSync).not.toHaveBeenCalled();
    draw(40);
    expect(active).toHaveLength(7);
  } finally {
    clock.mockRestore();
    programs.clear();
  }
});

it('忙碌时画外候选不触发额外栅栏或链接，普通请求可直接接管同一个候选', () => {
  const { draw, driver, programs, active } = shaderProbe();
  const mesh = new Object3D();
  programs.queueWhenIdle('stone', mesh);
  driver.clientWaitSync.mockReturnValue(driver.TIMEOUT_EXPIRED);
  let now = 0;
  const clock = vi.spyOn(performance, 'now').mockImplementation(() => now += 120);
  try { draw(150); } finally { clock.mockRestore(); }
  expect(active).toHaveLength(3);
  expect(driver.fenceSync).toHaveBeenCalledTimes(1);
  driver.clientWaitSync.mockReturnValue(driver.ALREADY_SIGNALED);
  programs.queue('stone', mesh);
  draw(30);
  expect(active).toHaveLength(5);
  programs.clear();
});

it('集市只等本次新增程序，首屏、重复请求、取消和上下文失效不能滞留', () => {
  const { draw, programs, domElement, driver } = shaderProbe();
  const mesh = new Object3D();
  expect(programs.queueBeforeShow('market-trim', mesh)).toBeUndefined();
  draw(36);
  const cancelled = programs.queueBeforeShow('market-sign', mesh);
  expect(cancelled?.()).toBe(true);
  programs.cancel(mesh);
  expect(cancelled?.()).toBe(false);
  const pending = programs.queueBeforeShow('market-trim', mesh);
  driver.getProgramParameter.mockReturnValueOnce(false);
  draw(5);
  expect(pending?.()).toBe(true);
  expect(programs.queueBeforeShow('market-trim', mesh)).toBeUndefined();
  draw(3);
  expect(pending?.()).toBe(true);
  draw(3);
  expect(pending?.()).toBe(false);
  const sign = programs.queueBeforeShow('market-sign', mesh);
  draw(3);
  expect(sign?.()).toBe(true);
  domElement.dispatchEvent(new Event('webglcontextlost'));
  expect(sign?.()).toBe(false);
  programs.clear();
});

it('旧栅栏完成后仍不读回，下一次栅栏覆盖全部绘制后优先处理待显示的模型', () => {
  const { programs, driver, draw, active } = shaderProbe();
  const background = new Object3D(), market = new Object3D();
  draw(30);
  const old = vi.fn(), display = vi.fn(), later = vi.fn();
  active[1].getUniforms = old;
  active[2].getUniforms = later;
  driver.clientWaitSync.mockReturnValueOnce(driver.TIMEOUT_EXPIRED);
  programs.queue('far', background);
  const wait = programs.queueBeforeShow('market', market);
  draw(3);
  expect(active).toHaveLength(5);
  active[3].getUniforms = display;
  expect(wait?.()).toBe(true);
  draw(2);
  expect(driver.deleteSync).toHaveBeenCalledOnce();
  expect(driver.getProgramParameter).not.toHaveBeenCalled();
  expect(old).not.toHaveBeenCalled();
  expect(display).not.toHaveBeenCalled();
  draw(3);
  expect(display).toHaveBeenCalledOnce();
  expect(later).not.toHaveBeenCalled();
  expect(wait?.()).toBe(true);
  draw(3);
  expect(wait?.()).toBe(false);
  expect(old).not.toHaveBeenCalled();
  expect(later).not.toHaveBeenCalled();
  draw(3);
  expect(old).toHaveBeenCalledOnce();
  programs.clear();
});

it('只用贴图通道匹配的衣物准备无顶点色程序，离场撤销，异常也要还原顶点色', () => {
  const material = new MeshStandardMaterial({ vertexColors: true, normalMap: new Texture() });
  const mesh = new SkinnedMesh(new BoxGeometry(), material);
  const scene = new Scene(), camera = new Camera();
  const compile = vi.fn(() => {
    expect(material.vertexColors).toBe(false);
    throw Error('模拟失败');
  });
  const programs = new ScenePrograms({ domElement: new EventTarget(), info: { programs: [] }, compile, getContext: vi.fn() });
  programs.queuePlainOutfit(mesh);
  for (let i = 0; i < 18; i++) programs.update(scene, camera);
  material.aoMap = material.roughnessMap = material.metalnessMap = new Texture();
  const old = new SkinnedMesh(mesh.geometry, material.clone());
  programs.queuePlainOutfit(old);
  old.material.dispose();
  for (let i = 0; i < 3; i++) programs.update(scene, camera);
  expect(compile).not.toHaveBeenCalled();
  programs.queuePlainOutfit(mesh);
  const version = material.version;
  programs.update(scene, camera);
  programs.update(scene, camera);
  expect(() => programs.update(scene, camera)).toThrow('模拟失败');
  expect(material.vertexColors).toBe(true);
  expect(material.version).toBeGreaterThan(version);
  programs.clear();
});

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
  expect(programs.queueBeforeShow('market', new Object3D())).toBeUndefined();
  draw(6);
  expect(active).toHaveLength(0);
  domElement.dispatchEvent(new Event('webglcontextrestored'));
  draw(5);
  expect(first).toHaveBeenCalledOnce();
  programs.clear();
  expect(remove).toHaveBeenCalledWith('webglcontextlost', expect.any(Function));
  expect(remove).toHaveBeenCalledWith('webglcontextrestored', expect.any(Function));
});

it('只预热新增程序，驱动忙或仍在并行链接时跳过，已销毁的程序不再取 uniform', () => {
  const { driver, active, old, first, second, draw } = shaderProbe();
  driver.clientWaitSync.mockReturnValueOnce(3);
  driver.getProgramParameter.mockReturnValueOnce(false);
  draw(30);
  expect(driver.clientWaitSync).not.toHaveBeenCalled();
  draw(1);
  expect(driver.clientWaitSync).toHaveBeenCalledExactlyOnceWith(expect.anything(), 0, 0);
  expect(driver.getProgramParameter).not.toHaveBeenCalled();
  draw(3);
  expect(first).not.toHaveBeenCalled();
  expect(driver.getProgramParameter).not.toHaveBeenCalled();
  draw(3);
  expect(driver.getProgramParameter).toHaveBeenCalledOnce();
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

it('驱动落后一帧时，旧程序也不能触发同步读取，恢复后仍会预热', () => {
  const { driver, draw, first, programs } = shaderProbe();
  driver.clientWaitSync.mockReturnValueOnce(driver.TIMEOUT_EXPIRED)
    .mockReturnValueOnce(driver.CONDITION_SATISFIED);
  draw(34);
  expect(driver.fenceSync).toHaveBeenCalledOnce();
  expect(driver.deleteSync).toHaveBeenCalledOnce();
  expect(driver.getExtension).not.toHaveBeenCalled();
  expect(first).not.toHaveBeenCalled();
  draw(3);
  expect(driver.fenceSync).toHaveBeenCalledTimes(2);
  expect(first).toHaveBeenCalledOnce();
  programs.clear();
});

it('持续繁忙时停止探测，离开场景也释放最后一个栅栏', () => {
  const busy = shaderProbe();
  busy.driver.clientWaitSync.mockReturnValue(3);
  busy.draw(150);
  const count = busy.driver.fenceSync.mock.calls.length;
  expect(count).toBe(1);
  expect(busy.driver.clientWaitSync.mock.calls.length).toBeGreaterThan(1);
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
