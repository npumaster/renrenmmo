import {
  InstancedMesh, MeshDepthMaterial, MeshStandardMaterial, ShaderChunk, SkinnedMesh, WebGLRenderer,
  type Camera, type Object3D, type Scene,
} from 'three';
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
type ProgramRequest = { model: Object3D; prepare?: PrepareVariant; beforeShow?: boolean };
type ProgramRenderer = Pick<WebGLRenderer, 'compile' | 'getContext'> & {
  domElement: EventTarget;
  info: Pick<WebGLRenderer['info'], 'programs'>;
};

/** 仅为本场景已加载的小模型提交编译。每种程序取一个代表，不遍历整片地图或上传贴图。 */
export class ScenePrograms {
  private readonly skinDepth = new MeshDepthMaterial();
  private readonly instanceDepth = new MeshDepthMaterial();
  private readonly coloredDepth = new MeshDepthMaterial();
  private readonly pending = new Map<string, ProgramRequest>();
  private readonly idle = new Map<string, Object3D>();
  private idleStart?: number;
  private readonly submitted = new Set<string>();
  private readonly linked: { program: LinkedProgram; waiting?: ProgramRequest }[] = [];
  private signal?: { gl: WebGL2RenderingContext; fence: WebGLSync; frame: number };
  private until = 0;
  private frames = 0;
  private lost = false;

  constructor(private readonly renderer: ProgramRenderer, private readonly releaseOnLoss?: () => void) {
    renderer.domElement.addEventListener('webglcontextlost', this.loseContext);
    renderer.domElement.addEventListener('webglcontextrestored', this.restoreContext);
  }

  get contextLost(): boolean { return this.lost; }

  private readonly loseContext = (): void => {
    this.lost = true;
    this.dropPrograms();
    this.releaseOnLoss?.();
  };

  private readonly restoreContext = (): void => { this.lost = false; };

  /** r187 按蒙皮、实例和实例颜色选择阴影程序。按这三类属性分开复用同款深度材质。 */
  prepareShadow(object: Object3D): void {
    if (!(object instanceof SkinnedMesh || object instanceof InstancedMesh) || object.customDepthMaterial || !object.castShadow) return;
    const m = object.material;
    if (!(m instanceof MeshStandardMaterial) || m.transparent || m.alphaTest || m.alphaHash ||
        m.alphaToCoverage || m.displacementMap || m.clipShadows || object.morphTargetInfluences) return;
    if (object instanceof SkinnedMesh) object.customDepthMaterial = this.skinDepth;
    else if (!object.morphTexture) object.customDepthMaterial = object.instanceColor ? this.coloredDepth : this.instanceDepth;
  }

  // 恢复后画布和 gl 对象可复用，旧程序和栅栏已失效。未提交的模型可以留到恢复后处理。
  private dropPrograms(): void {
    this.signal = undefined;
    this.idleStart = undefined;
    this.linked.length = 0;
    this.submitted.clear();
  }

  queue(key: string, model: Object3D, prepare?: PrepareVariant): void {
    this.idle.delete(key);
    if (!this.submitted.has(key)) this.pending.set(key, { model, prepare });
  }

  /** 远处才可能用到的程序只在帧率稳定时提交，不推迟显示。 */
  queueWhenIdle(key: string, model: Object3D): void {
    if (!this.submitted.has(key) && !this.pending.has(key)) this.idle.set(key, model);
  }

  /** 迟到的场景包可在出画前先提交编译。首次进场不为预热延后显示。 */
  queueBeforeShow(key: string, model: Object3D): (() => boolean) | undefined {
    if (this.lost || this.frames < 18 || this.submitted.has(key)) return;
    this.idle.delete(key);
    const request = { model, beforeShow: true };
    this.pending.set(key, request);
    // compile 只提交链接，首次读取结果仍可能阻塞。只等本次新增的程序通过栅栏。
    return () => !this.lost && (this.pending.get(key) === request || this.linked.some(p => p.waiting === request));
  }

  /** 村民衣物与未染色的锁甲使用同一套贴图通道，锁甲没有顶点色。复用已有模型准备该组合。 */
  queuePlainOutfit(mesh: SkinnedMesh): void {
    const material = mesh.material;
    if (!(material instanceof MeshStandardMaterial) || !material.vertexColors || !material.normalMap ||
      !material.aoMap || material.aoMap !== material.roughnessMap || material.aoMap !== material.metalnessMap) return;
    const key = 'outfit-plain';
    if (this.submitted.has(key) || this.pending.has(key)) return;
    const cancel = () => {
      this.cancel(mesh);
      material.removeEventListener('dispose', cancel);
    };
    material.addEventListener('dispose', cancel);
    this.queue(key, mesh, compile => {
      material.removeEventListener('dispose', cancel);
      material.vertexColors = false;
      try { compile(); } finally {
        material.vertexColors = true;
        material.needsUpdate = true;
      }
    });
  }

  cancel(model: Object3D): void {
    for (const [key, queued] of this.pending) if (queued.model === model) this.pending.delete(key);
    for (const [key, queued] of this.idle) if (queued === model) this.idle.delete(key);
  }

  update(scene: Scene, camera: Camera): void {
    // 先让入场模型和 HUD 出画。之后每三帧最多提交一次，给驱动留出处理时间。
    if (this.lost || ++this.frames < 18 || this.frames % 3) return;
    if (!this.pending.size && this.idle.size) {
      // 提交链接不读结果。常规请求完成后观察三帧，平均每帧不超过 30ms 才填补空档。
      const now = performance.now();
      if (this.idleStart !== undefined && now - this.idleStart <= 90) {
        const [key, model] = this.idle.entries().next().value!;
        this.queue(key, model);
      }
      this.idleStart = this.idle.size ? now : undefined;
    } else this.idleStart = undefined;
    if (this.pending.size) {
      // 先准备已经等着出画的模型，避免被整批画外怪物的远近景组合挡住。
      let next = this.pending.entries().next().value!;
      for (const entry of this.pending) if (entry[1].beforeShow) { next = entry; break; }
      const [key, request] = next;
      const { model, prepare } = request;
      this.pending.delete(key);
      const programs = this.renderer.info.programs, count = programs?.length ?? 0;
      const compile = () => this.renderer.compile(model, camera, scene);
      if (prepare) prepare(compile);
      else compile();
      this.submitted.add(key);
      if (programs && programs.length > count) {
        const waiting = request.beforeShow ? request : undefined;
        for (let i = count; i < programs.length; i++) this.linked.push({ program: programs[i], waiting });
        this.until = this.frames + 120;
      }
    }
    if (!this.linked.length || this.frames < 30) return;
    // 不在忙碌设备上持续轮询。即使没有预热，首次绘制仍按 Three.js 原有流程处理。
    if (this.frames >= this.until) {
      this.linked.length = 0;
      if (this.signal) this.signal.gl.deleteSync(this.signal.fence);
      this.signal = undefined;
      return;
    }
    if (this.signal) return;
    const gl = this.renderer.getContext();
    if (!('fenceSync' in gl)) return;
    const fence = gl.fenceSync(gl.SYNC_GPU_COMMANDS_COMPLETE, 0);
    if (fence) this.signal = { gl, fence, frame: this.frames };
  }

  /** r187 首次取 uniform 时同步读取日志。只在上一帧末尾的工作已经完成时提前读。 */
  beforeRender(): void {
    if (!this.signal || this.frames % 3) return;
    const { gl, fence, frame } = this.signal;
    const status = gl.clientWaitSync(fence, 0, 0);
    // 驱动繁忙时不继续往队尾加栅栏。完成后如果中间又提交了绘制，要等下一次新栅栏。
    if (status === gl.TIMEOUT_EXPIRED) return;
    this.signal = undefined;
    gl.deleteSync(fence);
    // 即使读的是更早提交的程序，同步查询也会等旧栅栏之后的绘制。
    if (frame !== this.frames || (status !== gl.ALREADY_SIGNALED && status !== gl.CONDITION_SATISFIED)) return;
    const index = Math.max(0, this.linked.findIndex(p => p.waiting));
    const { program } = this.linked[index];
    if (this.renderer.info.programs?.includes(program)) {
      const parallel = gl.getExtension('KHR_parallel_shader_compile');
      if (parallel && !gl.getProgramParameter(program.program as WebGLProgram, parallel.COMPLETION_STATUS_KHR)) return;
      program.getUniforms();
    }
    this.linked.splice(index, 1);
  }

  clear(): void {
    this.skinDepth.dispose();
    this.instanceDepth.dispose();
    this.coloredDepth.dispose();
    this.renderer.domElement.removeEventListener('webglcontextlost', this.loseContext);
    this.renderer.domElement.removeEventListener('webglcontextrestored', this.restoreContext);
    if (this.signal) this.signal.gl.deleteSync(this.signal.fence);
    this.dropPrograms();
    this.pending.clear();
    this.idle.clear();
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
