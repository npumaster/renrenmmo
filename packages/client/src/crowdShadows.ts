import { MAX_VISIBLE_PLAYERS } from '@mmo/shared';
import { CapsuleGeometry, DynamicDrawUsage, InstancedMesh, Matrix4, MeshBasicMaterial, type Object3D } from 'three';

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

  constructor() {
    this.mesh.layers.set(PLAYER_SHADOW_LAYER);
    this.mesh.castShadow = true;
    this.mesh.frustumCulled = false;
    this.mesh.matrixAutoUpdate = false;
    this.mesh.instanceMatrix.setUsage(DynamicDrawUsage);
    this.mesh.count = 0;
    this.mesh.visible = false;
  }

  begin(): void { this.mesh.count = 0; }

  add(root: Object3D, height: number): void {
    if (!root.visible || this.mesh.count >= MAX_VISIBLE_PLAYERS) return;
    const { x, y, z } = root.position;
    this.matrix.makeScale(height, height, height).setPosition(x, y + height / 2, z);
    this.mesh.setMatrixAt(this.mesh.count++, this.matrix);
  }

  finish(): void {
    this.mesh.visible = this.mesh.count > 0;
    if (this.mesh.visible) this.mesh.instanceMatrix.needsUpdate = true;
  }

  dispose(): void {
    this.mesh.removeFromParent();
    this.mesh.dispose();
    this.mesh.geometry.dispose();
    this.mesh.material.dispose();
  }
}
