import { MAX_VISIBLE_PLAYERS } from '@mmo/shared';
import { CapsuleGeometry, DynamicDrawUsage, InstancedMesh, Matrix4, MeshBasicMaterial, type Object3D } from 'three';
import { updateInstances } from './instanceUpdates';

// 地图主相机只看第 0 层。独立的投影几何体只给日月阴影相机使用。
export const PLAYER_SHADOW_LAYER = 2;
const suppressed = new WeakSet<Object3D>();

/** 只恢复自己关闭的投影。合批后的原身体、粒子等原本不投影的网格必须保持原样。 */
export function setSimpleShadow(root: Object3D, simple: boolean): void {
  root.traverse(node => {
    if (simple && node.castShadow) {
      suppressed.add(node);
      node.castShadow = false;
    } else if (!simple && suppressed.delete(node)) node.castShadow = true;
  });
}

/** 只向阴影图提交一次实例绘制。和精细投影一样随日月方向变化，并落在实际地表。 */
export class CrowdShadows {
  readonly mesh = new InstancedMesh(new CapsuleGeometry(.17, .66, 2, 6), new MeshBasicMaterial(), MAX_VISIBLE_PLAYERS);
  private readonly matrix = new Matrix4();
  private first = MAX_VISIBLE_PLAYERS;
  private end = 0;

  constructor() {
    this.mesh.layers.set(PLAYER_SHADOW_LAYER);
    this.mesh.castShadow = true;
    this.mesh.frustumCulled = false;
    this.mesh.matrixAutoUpdate = false;
    this.mesh.instanceMatrix.setUsage(DynamicDrawUsage);
    this.mesh.count = 0;
    this.mesh.visible = false;
  }

  begin(): void {
    this.mesh.count = this.end = 0;
    this.first = MAX_VISIBLE_PLAYERS;
  }

  add(root: Object3D, height: number): void {
    if (!root.visible || this.mesh.count >= MAX_VISIBLE_PLAYERS) return;
    const { x, y, z } = root.position;
    const index = this.mesh.count++, offset = index * 16, data = this.mesh.instanceMatrix.array;
    // 胶囊体只有统一缩放和平移。按实际写入的 Float32 精度比较，站定时不再上传。
    const center = y + height / 2;
    if (data[offset] === Math.fround(height) && data[offset + 12] === Math.fround(x) &&
        data[offset + 13] === Math.fround(center) && data[offset + 14] === Math.fround(z)) return;
    this.matrix.makeScale(height, height, height).setPosition(x, center, z);
    this.mesh.setMatrixAt(index, this.matrix);
    this.first = Math.min(this.first, index);
    this.end = index + 1;
  }

  finish(): void {
    this.mesh.visible = this.mesh.count > 0;
    updateInstances(this.mesh.instanceMatrix, this.first, this.end);
  }

  dispose(): void {
    this.mesh.removeFromParent();
    this.mesh.dispose();
    this.mesh.geometry.dispose();
    this.mesh.material.dispose();
  }
}
