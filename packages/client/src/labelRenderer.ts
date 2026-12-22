import { Matrix4, Vector3, WebGPUCoordinateSystem, type Camera, type Object3D, type Scene, type WebGLRenderer } from 'three';
import { CSS2DObject } from 'three/addons/renderers/CSS2DRenderer.js';

// 留出名字、气泡和装备标签越过屏幕边缘的余量，避免每帧读取 DOM 尺寸。
const MARGIN = 160;

interface Projection {
  label: CSS2DObject;
  cx: number;
  cy: number;
  tx: number;
  ty: number;
  angle: number;
  zIndex: number;
  distance: number;
}

function compare(a: Projection, b: Projection): number {
  return b.label.renderOrder - a.label.renderOrder || a.distance - b.distance;
}

/** 复用 GameScene 已收集的标签。投影和收集排序对象只走一遍，静止时不重复写样式。 */
export class LabelRenderer {
  private readonly cache = new WeakMap<CSS2DObject, Projection>();
  private readonly visible: Projection[] = [];
  private readonly point = new Vector3();
  private readonly viewProjection = new Matrix4();
  private width = 0;
  private height = 0;

  constructor(readonly domElement: HTMLElement = document.createElement('div')) {
    domElement.style.overflow = 'hidden';
  }

  setSize(width: number, height: number): void {
    this.width = width;
    this.height = height;
    this.domElement.style.width = width + 'px';
    this.domElement.style.height = height + 'px';
  }

  render(scene: Scene, camera: Camera): void {
    if (scene.matrixWorldAutoUpdate) scene.updateMatrixWorld();
    if (!camera.parent && camera.matrixWorldAutoUpdate) camera.updateMatrixWorld();
    this.viewProjection.multiplyMatrices(camera.projectionMatrix, camera.matrixWorldInverse);
    this.visible.length = 0;
    this.visit(scene, scene, camera, true);
    this.visible.sort(compare);
    for (let i = 0; i < this.visible.length; i++) {
      const state = this.visible[i], z = this.visible.length - i;
      if (state.zIndex === z) continue;
      state.zIndex = z;
      state.label.element.style.zIndex = String(z);
    }
  }

  private visit(node: Object3D, scene: Scene, camera: Camera, parentVisible: boolean): void {
    const visible = parentVisible && node.visible;
    if (node instanceof CSS2DObject) {
      const element = node.element;
      const p = this.point.setFromMatrixPosition(node.matrixWorld).applyMatrix4(this.viewProjection);
      const tx = p.x * (this.width / 2) + this.width / 2;
      const ty = -p.y * (this.height / 2) + this.height / 2;
      const shown = visible && node.layers.test(camera.layers) && p.z >= (camera.coordinateSystem === WebGPUCoordinateSystem ? 0 : -1) && p.z <= 1 &&
        tx >= -MARGIN && tx <= this.width + MARGIN && ty >= -MARGIN && ty <= this.height + MARGIN;
      // GameScene.collect 会直接隐藏没进列表的标签，重新入画要核对实际内联样式。
      const display = shown ? '' : 'none';
      if (element.style.display !== display) element.style.display = display;
      if (shown) this.project(node, scene, camera, tx, ty);
    }
    // 图层和深度只限制当前标签，父级 visible 才影响整棵子树。
    for (const child of node.children) this.visit(child, scene, camera, visible);
  }

  private project(label: CSS2DObject, scene: Scene, camera: Camera, tx: number, ty: number): void {
    let state = this.cache.get(label);
    if (!state) {
      state = { label, cx: NaN, cy: NaN, tx: NaN, ty: NaN, angle: NaN, zIndex: 0, distance: 0 };
      this.cache.set(label, state);
    }
    const element = label.element;
    // Three.js 的回调声明沿用 WebGLRenderer，CSS2DObject 实际接收当前的标签渲染器。
    const renderer = this as unknown as WebGLRenderer;
    label.onBeforeRender(renderer, scene, camera);
    const cx = 100 * label.center.x, cy = 100 * label.center.y, angle = -label.rotation2D;
    const originChanged = state.cx !== cx || state.cy !== cy;
    if (originChanged) {
      state.cx = cx; state.cy = cy;
      element.style.transformOrigin = `${cx}% ${cy}%`;
    }
    if (originChanged || state.angle !== angle || state.tx !== tx || state.ty !== ty) {
      state.angle = angle; state.tx = tx; state.ty = ty;
      element.style.transform = `translate(${-cx}%, ${-cy}%) translate(${tx}px, ${ty}px) rotate(${angle}rad)`;
    }
    if (element.parentNode !== this.domElement) this.domElement.appendChild(element);
    label.onAfterRender(renderer, scene, camera);
    const a = label.matrixWorld.elements, b = camera.matrixWorld.elements;
    state.distance = (a[12] - b[12]) ** 2 + (a[13] - b[13]) ** 2 + (a[14] - b[14]) ** 2;
    this.visible.push(state);
  }
}
