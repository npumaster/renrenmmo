import { ShaderChunk, WebGLRenderer, type Camera, type Object3D, type Scene } from 'three';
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

// 场景固定保留一盏无阴影点光。强度为零时整次绘制都跳过距离衰减和高光计算。
// 保留 Three.js 的循环展开和原始光照公式，其他灯光组合仍执行原来的循环。
const worldLights = ShaderChunk.lights_fragment_begin.replace(
  /#pragma unroll_loop_start\s+for \( int i = 0; i < NUM_POINT_LIGHTS; i \+\+ \) \{[\s\S]*?#pragma unroll_loop_end/,
  `#if NUM_POINT_LIGHTS == 1 && NUM_POINT_LIGHT_SHADOWS == 0
   if ( any( notEqual( pointLights[ 0 ].color, vec3( 0.0 ) ) ) )
   #endif
   {
     $&
   }`,
);

type LinkedProgram = NonNullable<WebGLRenderer['info']['programs']>[number];
type PrepareVariant = (compile: () => void) => void;
type ProgramRenderer = Pick<WebGLRenderer, 'compile' | 'getContext'> & {
  domElement: EventTarget;
  info: Pick<WebGLRenderer['info'], 'programs'>;
};

/** 仅为本场景已加载的小模型提交编译。每种程序取一个代表，不遍历整片地图或上传贴图。 */
export class ScenePrograms {
  private readonly pending = new Map<string, { model: Object3D; prepare?: PrepareVariant }>();
  private readonly submitted = new Set<string>();
  private readonly linked: LinkedProgram[] = [];
  private signal?: { gl: WebGL2RenderingContext; fence: WebGLSync; frame: number };
  private until = 0;
  private frames = 0;

  constructor(private readonly renderer: ProgramRenderer) {
    renderer.domElement.addEventListener('webglcontextlost', this.dropPrograms);
  }

  // 恢复后画布和 gl 对象可复用，旧程序和栅栏已失效。未提交的模型可以留到恢复后处理。
  private readonly dropPrograms = (): void => {
    this.signal = undefined;
    this.linked.length = 0;
    this.submitted.clear();
  };

  queue(key: string, model: Object3D, prepare?: PrepareVariant): void {
    if (!this.submitted.has(key)) this.pending.set(key, { model, prepare });
  }

  cancel(model: Object3D): void {
    for (const [key, queued] of this.pending) if (queued.model === model) this.pending.delete(key);
  }

  update(scene: Scene, camera: Camera): void {
    // 先让入场模型和 HUD 出画。之后每三帧最多提交一次，给驱动留出处理时间。
    if (++this.frames < 18 || this.frames % 3) return;
    for (const [key, { model, prepare }] of this.pending) {
      this.pending.delete(key);
      const programs = this.renderer.info.programs, count = programs?.length ?? 0;
      const compile = () => this.renderer.compile(model, camera, scene);
      if (prepare) prepare(compile);
      else compile();
      this.submitted.add(key);
      if (programs && programs.length > count) {
        for (let i = count; i < programs.length; i++) this.linked.push(programs[i]);
        this.until = this.frames + 120;
      }
      break;
    }
    if (!this.linked.length || this.frames < 30) return;
    // 不在忙碌设备上持续轮询。即使没有预热，首次绘制仍按 Three.js 原有流程处理。
    if (this.frames >= this.until) { this.linked.length = 0; return; }
    const gl = this.renderer.getContext();
    if (!('fenceSync' in gl)) return;
    const fence = gl.fenceSync(gl.SYNC_GPU_COMMANDS_COMPLETE, 0);
    if (fence) this.signal = { gl, fence, frame: this.frames };
  }

  /** r187 在首次取 uniform 时才读程序日志和属性。多留一帧给驱动提交命令，仍繁忙就跳过。 */
  beforeRender(): void {
    if (!this.signal || this.signal.frame === this.frames) return;
    const { gl, fence } = this.signal;
    this.signal = undefined;
    const status = gl.clientWaitSync(fence, 0, 0);
    gl.deleteSync(fence);
    if (status !== gl.ALREADY_SIGNALED && status !== gl.CONDITION_SATISFIED) return;
    const program = this.linked[0];
    if (this.renderer.info.programs?.includes(program)) {
      const parallel = gl.getExtension('KHR_parallel_shader_compile');
      if (parallel && !gl.getProgramParameter(program.program as WebGLProgram, parallel.COMPLETION_STATUS_KHR)) return;
      program.getUniforms();
    }
    this.linked.shift();
  }

  clear(): void {
    this.renderer.domElement.removeEventListener('webglcontextlost', this.dropPrograms);
    if (this.signal) this.signal.gl.deleteSync(this.signal.fence);
    this.dropPrograms();
    this.pending.clear();
  }
}

/** 场景渲染已更新本帧的世界矩阵，标签直接使用同一份结果，避免再走一遍全场骨架。 */
export function renderWorld(renderer: Pick<WebGLRenderer, 'render'>, labels: Pick<LabelRenderer, 'render'>,
  scene: Scene, camera: Camera, programs?: ScenePrograms): void {
  const world = scene instanceof GameScene && scene.matrixWorldAutoUpdate ? scene : undefined;
  const previous = world?.labelVersion;
  if (!world || 'backend' in renderer) renderer.render(scene, camera);
  else {
    // WebGL 同步展开着色器片段。只在主场景提交期间替换，头像和角色预览不受影响。
    const lights = ShaderChunk.lights_fragment_begin;
    try {
      ShaderChunk.lights_fragment_begin = worldLights;
      programs?.beforeRender();
      renderer.render(scene, camera);
      if (world.labelVersion !== previous) programs?.update(scene, camera);
    } finally {
      ShaderChunk.lights_fragment_begin = lights;
    }
  }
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
