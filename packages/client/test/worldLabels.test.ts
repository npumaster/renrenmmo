import { describe, expect, it, vi } from 'vitest';
import { Group, Object3D, OrthographicCamera, Scene } from 'three';
import { CSS2DRenderer } from 'three/addons/renderers/CSS2DRenderer.js';
import { renderWorld } from '../src/renderer';
import { GameScene, WorldLabel } from '../src/worldLabels';

function label() {
  return new WorldLabel({ style: {}, setAttribute() {} } as unknown as HTMLElement);
}

function fixture() {
  const scene = new GameScene();
  const camera = new OrthographicCamera(-5, 5, 5, -5, .1, 20);
  camera.position.z = 10;
  const element = { style: {}, appendChild(child: HTMLElement) { Object.assign(child, { parentNode: this }); } };
  const labels = new CSS2DRenderer({ element: element as unknown as HTMLElement });
  labels.setSize(800, 400);
  const webgl = { render(world: Scene) { if (world.matrixWorldAutoUpdate) world.updateMatrixWorld(); } };
  return { scene, camera, labels, draw: () => renderWorld(webgl, labels, scene, camera) };
}

describe('场景标签投影', () => {
  it('只收集可见标签，嵌套父节点移动、隐藏和再次显示时与整场投影逐项一致', () => {
    const { scene, camera, labels, draw } = fixture();
    const parent = new Group(), nested = new Group(), model = new Object3D();
    const a = label(), b = label(), c = label();
    parent.add(model, nested);
    nested.add(a);
    scene.add(parent, b, c);
    c.renderOrder = 2;
    const states = () => [a, b, c].map(({ element }) => {
      const { display, transform, zIndex } = element.style;
      return [display, transform, zIndex];
    });
    const onRender = vi.fn();
    a.onBeforeRender = onRender;
    const update = vi.spyOn(scene, 'updateMatrixWorld');
    draw();
    expect(update).toHaveBeenCalledOnce();
    expect(scene.labels.children).toEqual([a, b, c]);
    expect(a.parent).toBe(nested);
    expect([a, b, c].map(x => x.element.style.zIndex)).toEqual([2, 1, 3]);
    expect(onRender).toHaveBeenCalledOnce();
    expect(onRender.mock.calls[0][2]).toBe(camera);
    const start = a.element.style.transform;
    parent.position.x = 1;
    for (const [branch, individual] of [[true, true], [false, true], [true, false], [true, true]]) {
      parent.visible = branch;
      b.visible = individual;
      draw();
      const fast = states();
      expect(a.element.style.display).toBe(branch ? '' : 'none');
      expect(b.element.style.display).toBe(individual ? '' : 'none');
      labels.render(scene, camera);
      expect(fast).toEqual(states());
    }
    expect(a.element.style.transform).not.toBe(start);
  });

  it('子标签只随父标签投影一次，祖先隐藏时两者一起消失', () => {
    const { scene, draw } = fixture();
    const parent = new Group(), a = label(), b = label();
    scene.add(parent);
    parent.add(a);
    a.add(b);
    const render = vi.fn();
    b.onBeforeRender = render;
    draw();
    expect(render).toHaveBeenCalledOnce();
    parent.visible = false;
    draw();
    expect([a, b].map(x => x.element.style.display)).toEqual(['none', 'none']);
    parent.visible = true;
    draw();
    expect(render).toHaveBeenCalledTimes(2);
  });

  it('局部更新不会重复登记，离场后下一帧不再投影，也不影响其他场景', () => {
    const { scene, draw } = fixture();
    const other = fixture(), parent = new Group(), a = label();
    parent.add(a);
    scene.add(parent);
    draw();
    parent.updateMatrixWorld(true);
    expect(scene.labels.children).toEqual([a]);
    other.scene.add(parent);
    draw();
    other.draw();
    expect(scene.labels.children).toHaveLength(0);
    expect(other.scene.labels.children).toEqual([a]);
    expect(a.parent).toBe(parent);
  });

  it('WebGL 丢失上下文而跳过渲染时，不会把已经离场的名字重新插入页面', () => {
    const { scene, camera, labels, draw } = fixture();
    const player = new Group(), name = label(), marker = label();
    player.add(name);
    scene.add(player, marker);
    draw();
    expect(name.element.parentNode).toBe(labels.domElement);
    player.removeFromParent();
    Object.assign(name.element, { parentNode: null });
    marker.visible = false;
    renderWorld({ render() {} }, labels, scene, camera);
    expect(name.element.parentNode).toBeNull();
    expect(marker.element.style.display).toBe('none');
    marker.visible = true;
    draw();
    expect(name.element.parentNode).toBeNull();
    expect(marker.element.style.display).toBe('');
  });

  it('手动更新世界矩阵的场景仍可投影标签，不会覆盖调用方的开关', () => {
    const { scene, draw } = fixture();
    const a = label();
    scene.matrixWorldAutoUpdate = false;
    a.matrixWorld.makeTranslation(1, 0, 0);
    scene.add(a);
    draw();
    expect(a.element.style.transform).toContain('480px');
    expect(scene.matrixWorldAutoUpdate).toBe(false);
  });
});
