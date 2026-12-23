import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';

const LARGE_MODEL = 128 * 1024;
type Job = () => void;
let enqueue: ((job: Job) => void) | undefined;

/** 只有主场景正在绘制时才排队。预下载和造型预览不依赖游戏循环。 */
export function beginModelFrames() {
  const jobs: Job[] = [];
  let timer: ReturnType<typeof setTimeout> | undefined;
  function run() {
    clearTimeout(timer);
    const job = jobs.shift();
    if (jobs.length) timer = setTimeout(run, 80);
    job?.();
  }
  // 帧已超时、切到后台或上下文丢失时也要让下载完成，不能让上层的重试一直等下去。
  function schedule(job: Job) {
    if (!jobs.length) timer = setTimeout(run, 80);
    jobs.push(job);
  }
  enqueue = schedule;
  return {
    update(frameStart: number) {
      if (jobs.length && performance.now() - frameStart < 14) run();
    },
    dispose() {
      if (enqueue === schedule) enqueue = undefined;
      clearTimeout(timer);
      // 已发起的下载仍要结束，供跨场景缓存和各自的过期回调清理。离场后不会再有游戏帧。
      for (const job of jobs) queueMicrotask(job);
      jobs.length = 0;
    },
  };
}

function scheduleModelJob(job: Job, fail: (event: ErrorEvent) => void): void {
  if (!enqueue) return job();
  enqueue(() => {
    try { job(); } catch (error) {
      // 延后的同步异常已离开 GLTFLoader 的 try 块，仍通过原回调通知 LoadingManager。
      fail(error as ErrorEvent);
    }
  });
}

/** 慢网恢复时几份大 GLB 常同时到达。分开解析和交给使用者的两次主线程工作，下载仍并行。 */
export class SceneModelLoader extends GLTFLoader {
  override parse(...[data, path, ready, fail]: Parameters<GLTFLoader['parse']>): void {
    if (typeof data === 'string' || data.byteLength < LARGE_MODEL || !fail)
      return super.parse(data, path, ready, fail);
    scheduleModelJob(() => super.parse(data, path, model => {
      scheduleModelJob(() => ready(model), fail);
    }, fail), fail);
  }
}
