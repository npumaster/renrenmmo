// 图鉴和游戏共用。只替换实例的索引，骨架、顶点属性、材质、挂点仍使用原件。
import { BufferAttribute, BufferGeometry, type SkinnedMesh } from 'three';

export interface LodInput {
  indices: Uint32Array;
  positions: Float32Array;
  surface: Float32Array;
  locked: Uint8Array;
}

// 只拷贝实际属性。GLB 可能用了交错缓冲和归一化整数，不能直接传整份底层文件。
export function lodInput(g: BufferGeometry): LodInput | undefined {
  const { position, normal, uv, skinWeight } = g.attributes;
  if (!g.index || g.index.count < 768 || g.index.count % 3 || g.groups.length ||
    g.drawRange.start || g.drawRange.count < g.index.count || Object.keys(g.morphAttributes).length ||
    !position || position.itemSize !== 3 || position.count > 65535 ||
    normal?.itemSize !== 3 || uv?.itemSize !== 2 || skinWeight?.itemSize !== 4 ||
    normal.count !== position.count || uv.count !== position.count || skinWeight.count !== position.count) return;
  const positions = new Float32Array(position.count * 3), surface = new Float32Array(position.count * 5);
  const locked = new Uint8Array(position.count);
  for (let i = 0; i < position.count; i++) {
    positions[i * 3] = position.getX(i);
    positions[i * 3 + 1] = position.getY(i);
    positions[i * 3 + 2] = position.getZ(i);
    surface[i * 5] = normal.getX(i);
    surface[i * 5 + 1] = normal.getY(i);
    surface[i * 5 + 2] = normal.getZ(i);
    surface[i * 5 + 3] = uv.getX(i);
    surface[i * 5 + 4] = uv.getY(i);
    // 多关节共同驱动的屈伸处优先保形。变形前后都不重排关节或改写权重。
    if (Math.max(skinWeight.getX(i), skinWeight.getY(i), skinWeight.getZ(i), skinWeight.getW(i)) < .6) locked[i] = 1;
  }
  return { positions, surface, locked, indices: new Uint32Array(g.index.array) };
}

interface Level {
  source: BufferGeometry;
  reduced?: BufferGeometry;
  ready: boolean;
}

// 一个源网格只做一次。排队时仅持有源引用，每次准备一份输入，避免多人同时出现时集中复制。
const cache = new WeakMap<BufferGeometry, Level>();
const queue = new Set<Level>();
let scheduled = false;

function next(worker?: Worker): void {
  const level = queue.values().next().value;
  if (!level) {
    worker?.terminate();
    scheduled = false;
    return;
  }
  queue.delete(level);
  const stop = () => {
    worker?.terminate();
    level.ready = true;
    for (const waiting of queue) waiting.ready = true;
    queue.clear();
    scheduled = false;
  };
  try {
    const job = lodInput(level.source);
    if (!job) {
      level.ready = true;
      setTimeout(() => next(worker), 0);
      return;
    }
    worker ??= new Worker(new URL('./playerLodWorker.ts', import.meta.url), { type: 'module' });
    worker.onerror = worker.onmessageerror = stop;
    worker.onmessage = (event: MessageEvent<Uint16Array | null>) => {
      const index = event.data;
      if (cache.get(level.source) === level && index?.length) {
        const geometry = new BufferGeometry();
        geometry.attributes = { ...level.source.attributes };
        geometry.setIndex(new BufferAttribute(index, 1));
        level.reduced = geometry;
      }
      level.ready = true;
      next(worker);
    };
    worker.postMessage(job, [job.indices.buffer, job.positions.buffer, job.surface.buffer, job.locked.buffer]);
  } catch {
    stop();
  }
}

function request(source: BufferGeometry): Level {
  const previous = cache.get(source);
  if (previous) return previous;
  const level: Level = { source, ready: typeof Worker === 'undefined' };
  cache.set(source, level);
  function release() {
    source.removeEventListener('dispose', release);
    cache.delete(source);
    queue.delete(level);
    level.ready = true;
    if (level.reduced) {
      level.reduced.attributes = {};
      level.reduced.dispose();
      level.reduced = undefined;
    }
  }
  source.addEventListener('dispose', release);
  if (!level.ready) {
    queue.add(level);
    if (!scheduled) {
      scheduled = true;
      setTimeout(next, 0);
    }
  }
  return level;
}

/** 后台只填缓存。实例在绘制前按当帧的选择整体切换，异步结果不能修改已换装或已离场的人物。 */
export class PlayerLod {
  private readonly parts: { mesh: SkinnedMesh; level: Level }[];
  private active = false;

  constructor(meshes: SkinnedMesh[]) {
    this.parts = meshes.map(mesh => ({ mesh, level: request(mesh.geometry) }));
  }

  get applied(): boolean { return this.active && this.parts.some(p => p.level.reduced === p.mesh.geometry); }

  get ready(): boolean { return this.parts.every(p => p.level.ready); }

  setReduced(reduced: boolean): void {
    if (reduced === this.active || (reduced && !this.ready)) return;
    for (const { mesh, level } of this.parts) {
      if (!level.reduced) continue;
      if (mesh.geometry === (reduced ? level.source : level.reduced))
        mesh.geometry = reduced ? level.reduced : level.source;
    }
    this.active = reduced;
  }
}
