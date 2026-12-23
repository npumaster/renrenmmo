import * as THREE from 'three';
import type { Point } from '@mmo/shared';
import type { Scenery } from './scenery';
import { DEFAULT_SUN, type LightSlope } from './scenery';

export const OUTER_CHUNK_SIZE = 64;
const PREFETCH_MS = 1.5;
const VIEW_MARGIN = new THREE.Vector3(8, 0, 8);

type Prepare = (chunk: Scenery, x: number, z: number) => Generator<void>;

interface Chunk {
  x: number;
  z: number;
  bounds: THREE.Box3;
  projected: THREE.Box3;
  scenery?: Scenery;
  preparing?: Generator<void>;
}

/** 优先构建镜头照到的区块，另预取角色周围一圈，转身时复用已加载的邻区。 */
export class LandscapeChunks {
  private readonly chunks: Chunk[] = [];

  constructor(size: number, private readonly load: (x: number, z: number) => Scenery, heights?: Uint8Array,
    private readonly prepare?: Prepare) {
    const side = OUTER_CHUNK_SIZE;
    for (let x = 0; x < size; x += side) for (let z = 0; z < size; z += side) {
      const endX = Math.min(size, x + side), endZ = Math.min(size, z + side);
      // 留出树冠、跨区块的墙和镜头移动的余量，不能只检查中心点或地面。
      const bounds = new THREE.Box3(new THREE.Vector3(x - 8, -1, z - 8), new THREE.Vector3(endX + 8, 12, endZ + 8));
      if (heights) {
        let peak = 0;
        for (let row = z; row <= endZ; row++) {
          const start = row * (size + 1) + x;
          for (let i = start; i <= start + endX - x; i++) peak = Math.max(peak, heights[i]);
        }
        bounds.max.y = Math.max(12, peak / 8);
      }
      this.chunks.push({ x: x / side, z: z / side, bounds, projected: bounds.clone() });
    }
  }

  update(frustum: THREE.Frustum, local: Point, sun: LightSlope = DEFAULT_SUN): void {
    const x = local.x / OUTER_CHUNK_SIZE, z = local.z / OUTER_CHUNK_SIZE;
    let next: Chunk | undefined;
    let retired: Chunk | undefined;
    let nextVisible = false;
    let nearest = Infinity;
    for (const chunk of this.chunks) {
      const dx = chunk.x + .5 - x, dz = chunk.z + .5 - z;
      const range = Math.max(Math.abs(dx), Math.abs(dz));
      // 只扩大投影所在的一侧，避免全天加载所有方向的相邻区块。
      const box = chunk.projected.copy(chunk.bounds);
      const height = box.max.y - box.min.y;
      box.min.x -= Math.max(0, sun.x) * height;
      box.max.x -= Math.min(0, sun.x) * height;
      box.min.z -= Math.max(0, sun.z) * height;
      box.max.z -= Math.min(0, sun.z) * height;
      const visible = frustum.intersectsBox(box);
      if (!visible && range > 2.5) {
        // 跨过网格线时整排旧区块同时离开。立即隐藏，每帧只释放一个区块的显存。
        if (chunk.scenery) {
          chunk.scenery.group.visible = false;
          retired ??= chunk;
        }
        continue;
      }
      if (chunk.scenery && !chunk.preparing) {
        chunk.scenery.group.visible = true;
        chunk.scenery.update(frustum, sun);
        continue;
      }
      // 给镜头前沿多留 8 米预备区。只扩大预取范围，实际绘制仍用原视锥。
      if (!visible && !chunk.preparing && range > 1.5 &&
          !(this.prepare && frustum.intersectsBox(box.expandByVector(VIEW_MARGIN)))) continue;
      // 可见区永远优先。预取时先完成手头的区块，避免转镜头留下许多半成品。
      const distance = chunk.preparing ? -1 : dx * dx + dz * dz;
      if (visible !== nextVisible ? visible : distance < nearest) {
        next = chunk;
        nextVisible = visible;
        nearest = distance;
      }
    }
    if (retired) this.release(retired);
    if (!next) return;
    // 每帧只推进一个区块。后台准备分摊到多帧，突然转向时沿用可见区当帧建完的行为。
    const deadline = nextVisible ? Infinity : performance.now() + PREFETCH_MS;
    if (!next.scenery) {
      next.scenery = this.load(next.x, next.z);
      next.preparing = this.prepare?.(next.scenery, next.x, next.z);
    }
    if (next.preparing) {
      while (!next.preparing.next().done) {
        if (!nextVisible && performance.now() >= deadline) return;
      }
      next.preparing = undefined;
    }
    next.scenery.group.visible = true;
    next.scenery.update(frustum, sun);
  }

  private release(chunk: Chunk): void {
    chunk.preparing?.return(undefined);
    chunk.preparing = undefined;
    chunk.scenery?.dispose();
    chunk.scenery = undefined;
  }

  dispose(): void {
    for (const chunk of this.chunks) this.release(chunk);
    this.chunks.length = 0;
  }
}
