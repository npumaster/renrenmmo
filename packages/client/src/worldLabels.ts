import { Scene, type Object3D } from 'three';
import { CSS2DObject } from 'three/addons/renderers/CSS2DRenderer.js';

/** WebGL 遍历场景时顺带记下标签，顺序和原场景的深度优先遍历一致。 */
export class GameScene extends Scene {
  readonly labels = new Scene();
  labelVersion = 0;
  private collecting = false;

  constructor() {
    super();
    this.labels.matrixWorldAutoUpdate = false;
  }

  override updateMatrixWorld(force?: boolean): void {
    this.labels.children.length = 0;
    this.collecting = true;
    try {
      super.updateMatrixWorld(force);
      this.labelVersion++;
    } finally {
      this.collecting = false;
    }
  }

  collect(label: WorldLabel, visible: boolean): void {
    // 挂载武器、查询枪口等操作也会局部刷新矩阵，不能让同一标签重复投影。
    if (!this.collecting) return;
    if (visible) this.labels.children.push(label);
    else if (label.element.style.display !== 'none') label.element.style.display = 'none';
  }
}

/** 只借用标签引用，不能用 add 改掉它和角色、掉落物或地标的父子关系。 */
export class WorldLabel extends CSS2DObject {
  override updateMatrixWorld(force?: boolean): void {
    super.updateMatrixWorld(force);
    let root: Object3D = this;
    let visible = this.visible, nested = false;
    while (root.parent) {
      root = root.parent;
      nested ||= root instanceof WorldLabel;
      visible &&= root.visible;
    }
    // 可见的子标签跟随父标签一起投影。父级隐藏时仍要收起子标签的 DOM。
    if (root instanceof GameScene && (!visible || !nested)) root.collect(this, visible);
  }
}
