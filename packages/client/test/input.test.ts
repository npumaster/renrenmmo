import { expect, it, vi } from 'vitest';
import { PerspectiveCamera, Vector3 } from 'three';
import { CameraRig } from '../src/camera';
import { Game } from '../src/game';
import { Input } from '../src/input';
import type { VirtualJoystick } from '../src/virtualJoystick';

function makeCanvas(): HTMLElement {
  const captured = new Set<number>();
  const canvas = new EventTarget();
  return Object.assign(canvas, {
    ownerDocument: Object.assign(new EventTarget(), { elementFromPoint: () => canvas }),
    setPointerCapture: (id: number) => captured.add(id),
    hasPointerCapture: (id: number) => captured.has(id),
    releasePointerCapture: (id: number) => captured.delete(id),
    classList: { add() {}, remove() {} },
    getBoundingClientRect: () => ({ left: 5, top: 8, width: 100, height: 100 }),
  }) as unknown as HTMLElement;
}

function groundCamera(): PerspectiveCamera {
  const camera = new PerspectiveCamera(35, 1, 1, 100);
  camera.position.set(0, 10, 10);
  camera.lookAt(0, 0, 0);
  camera.updateMatrixWorld();
  return camera;
}

function mouse(canvas: HTMLElement, type: string, x: number, y: number, button: number, buttons: number, movementX = 0, movementY = 0, at?: number, altKey = false): void {
  const event = Object.assign(new Event(type, { cancelable: true }), {
    pointerType: 'mouse', pointerId: 1, clientX: x, clientY: y, button, buttons, movementX, movementY, altKey,
  });
  if (at !== undefined) Object.defineProperty(event, 'timeStamp', { value: at });
  canvas.dispatchEvent(event);
}

function key(canvas: HTMLElement, type: 'keydown' | 'keyup', code: string, at: number, options: Record<string, unknown> = {}): Event {
  const event = Object.assign(new Event(type, { cancelable: true }), {
    code, repeat: false, altKey: code === 'AltLeft' || code === 'AltRight', ...options,
  });
  Object.defineProperty(event, 'timeStamp', { value: at });
  canvas.ownerDocument.dispatchEvent(event);
  return event;
}

function middleClick(canvas: HTMLElement, x: number, y: number, at: number, duration = 25): void {
  mouse(canvas, 'pointerdown', x, y, 1, 4, 0, 0, at);
  mouse(canvas, 'pointerup', x, y, 1, 0, 0, 0, at + duration);
}

function mockPointerLock(canvas: HTMLElement) {
  const doc = canvas.ownerDocument;
  const change = (target: HTMLElement | null) => {
    Object.assign(doc, { pointerLockElement: target });
    doc.dispatchEvent(new Event('pointerlockchange'));
  };
  const request = vi.fn();
  const exit = vi.fn(() => change(null));
  Object.assign(canvas, { requestPointerLock: request });
  Object.assign(doc, { exitPointerLock: exit });
  return { change, request, exit };
}

it('摇杆移动时第二指旋转视角，不触发地图点选或移动', () => {
  const canvas = makeCanvas();
  const rotations: number[][] = [], moves: number[][] = [], picks: number[][] = [];
  const input = new Input(
    canvas,
    new PerspectiveCamera(),
    (x, z) => moves.push([x, z]),
    (x, y) => { picks.push([x, y]); return false; },
    undefined,
    (yaw, pitch) => rotations.push([yaw, pitch]),
  );
  input.setLandscapeTouchMode(true);
  const touch = { pointerType: 'touch', pointerId: 12, clientX: 70, clientY: 55, button: 0, buttons: 1 };
  canvas.dispatchEvent(Object.assign(new Event('pointerdown', { cancelable: true }), touch));
  canvas.dispatchEvent(Object.assign(new Event('pointermove', { cancelable: true }), { ...touch, clientX: 88, clientY: 43 }));
  canvas.dispatchEvent(Object.assign(new Event('pointerup', { cancelable: true }), { ...touch, buttons: 0 }));
  expect(rotations).toEqual([[4.5, 1.5]]);
  expect(picks).toEqual([]);
  expect(moves).toEqual([]);
  input.dispose();
});

it('右指已开始转镜头时，左指按下不会中断旋转', () => {
  const canvas = makeCanvas();
  const rotations: number[][] = [], zoom: number[] = [];
  const input = new Input(canvas, new PerspectiveCamera(), vi.fn(), vi.fn(() => false),
    factor => zoom.push(factor), (yaw, pitch) => rotations.push([yaw, pitch]));
  input.setLandscapeTouchMode(true);
  const right = { pointerType: 'touch', pointerId: 31, clientX: 75, clientY: 48, button: 0, buttons: 1 };
  canvas.dispatchEvent(Object.assign(new Event('pointerdown', { cancelable: true }), right));
  canvas.dispatchEvent(Object.assign(new Event('pointermove', { cancelable: true }), { ...right, clientX: 87 }));
  expect(input.hasActiveLandscapeLook()).toBe(true);
  const left = { ...right, pointerId: 32, clientX: 25 };
  canvas.dispatchEvent(Object.assign(new Event('pointerdown', { cancelable: true }), left));
  canvas.dispatchEvent(Object.assign(new Event('pointermove', { cancelable: true }), { ...right, clientX: 99 }));
  expect(rotations).toEqual([[3, -0], [3, -0]]);
  expect(zoom).toEqual([]);
  input.dispose();
});

it('横屏右半屏轻点仍点选，拖动超过阈值后改为旋转视角', () => {
  const canvas = makeCanvas();
  const rotations: number[][] = [], picks: number[][] = [];
  const input = new Input(canvas, new PerspectiveCamera(), vi.fn(), (x, y) => { picks.push([x, y]); return false; }, undefined, (yaw, pitch) => rotations.push([yaw, pitch]));
  input.setLandscapeTouchMode(true);
  const point = { pointerType: 'touch', pointerId: 24, clientX: 75, clientY: 48, button: 0, buttons: 1 };
  canvas.dispatchEvent(Object.assign(new Event('pointerdown', { cancelable: true }), point));
  canvas.dispatchEvent(Object.assign(new Event('pointermove', { cancelable: true }), { ...point, clientX: 76, clientY: 49 }));
  canvas.dispatchEvent(Object.assign(new Event('pointerup'), { ...point, buttons: 0 }));
  expect(picks).toEqual([[70, 40]]);
  expect(rotations).toEqual([]);

  const drag = { ...point, pointerId: 25, clientX: 75, clientY: 48 };
  canvas.dispatchEvent(Object.assign(new Event('pointerdown', { cancelable: true }), drag));
  canvas.dispatchEvent(Object.assign(new Event('pointermove', { cancelable: true }), { ...drag, clientX: 88, clientY: 40 }));
  canvas.dispatchEvent(Object.assign(new Event('pointerup'), { ...drag, clientX: 88, clientY: 40, buttons: 0 }));
  expect(picks).toEqual([[70, 40]]);
  expect(rotations).toEqual([[13 / 4, 1]]);

  const slowDrag = { ...point, pointerId: 26, clientX: 75, clientY: 48 };
  canvas.dispatchEvent(Object.assign(new Event('pointerdown', { cancelable: true }), slowDrag));
  input.update(performance.now() + 1000);
  canvas.dispatchEvent(Object.assign(new Event('pointermove', { cancelable: true }), { ...slowDrag, clientX: 90 }));
  canvas.dispatchEvent(Object.assign(new Event('pointerup'), { ...slowDrag, clientX: 90, buttons: 0 }));
  expect(picks).toEqual([[70, 40]]);
  expect(rotations[0]).toEqual([13 / 4, 1]);
  expect(rotations[1][0]).toBe(15 / 4);
  expect(rotations[1][1]).toBeCloseTo(0);
  input.dispose();
});

it.each([30, 70])('横屏双指捏合缩放时不会旋转镜头或触发点选（第一指横坐标：%s）', (firstX) => {
  const canvas = makeCanvas();
  const rotations: number[][] = [], picks: number[][] = [], zoom: number[] = [];
  const input = new Input(canvas, new PerspectiveCamera(), vi.fn(), (x, y) => { picks.push([x, y]); return false; }, (factor) => zoom.push(factor), (yaw, pitch) => rotations.push([yaw, pitch]));
  input.setLandscapeTouchMode(true);
  const first = { pointerType: 'touch', pointerId: 30, clientX: firstX, clientY: 48, button: 0, buttons: 1 };
  const second = { ...first, pointerId: 31, clientX: 90, clientY: 48 };
  canvas.dispatchEvent(Object.assign(new Event('pointerdown', { cancelable: true }), first));
  canvas.dispatchEvent(Object.assign(new Event('pointerdown', { cancelable: true }), second));
  canvas.dispatchEvent(Object.assign(new Event('pointermove', { cancelable: true }), { ...second, clientX: 100 }));
  canvas.dispatchEvent(Object.assign(new Event('pointerup'), { ...first, buttons: 0 }));
  canvas.dispatchEvent(Object.assign(new Event('pointerup'), { ...second, buttons: 0 }));
  expect(zoom).toEqual([(90 - firstX) / (100 - firstX)]);
  expect(rotations).toEqual([]);
  expect(picks).toEqual([]);
  input.dispose();
});

it.each(['mouse', 'wasd'] as const)('横屏操作模式 %s 下轻点空地只走一次，不触发鼠标技能', (mode) => {
  const canvas = makeCanvas();
  const moves: number[][] = [];
  const picks: number[][] = [];
  const skill = vi.fn();
  const input = new Input(canvas, groundCamera(), (x, z) => moves.push([x, z]), (x, y) => {
    picks.push([x, y]);
    return false;
  }, undefined, undefined, undefined, undefined, undefined, undefined, skill);
  input.controlMode = mode;
  input.setLandscapeTouchMode(true);
  const point = { pointerType: 'touch', pointerId: 7, clientX: 35, clientY: 44, button: 0, buttons: 1 };
  canvas.dispatchEvent(Object.assign(new Event('pointerdown'), point));
  input.update(performance.now() + 1000);
  expect(picks).toEqual([]);
  expect(moves).toEqual([]);
  canvas.dispatchEvent(Object.assign(new Event('pointerup'), { ...point, buttons: 0 }));
  expect(picks).toEqual([[30, 36]]);
  expect(moves).toHaveLength(1);
  expect(skill).not.toHaveBeenCalled();
  input.dispose();
});

it('竖屏保留轻点和按住移动，转成横屏时取消旧手势', () => {
  const canvas = makeCanvas();
  const moves = vi.fn(), pick = vi.fn(() => false);
  const input = new Input(canvas, groundCamera(), moves, pick);
  const first = { pointerType: 'touch', pointerId: 41, clientX: 35, clientY: 44, button: 0, buttons: 1 };
  canvas.dispatchEvent(Object.assign(new Event('pointerdown'), first));
  input.setLandscapeTouchMode(true);
  canvas.dispatchEvent(Object.assign(new Event('pointerup'), { ...first, buttons: 0 }));
  expect(moves).not.toHaveBeenCalled();
  expect(pick).not.toHaveBeenCalled();

  const second = { ...first, pointerId: 42 };
  canvas.dispatchEvent(Object.assign(new Event('pointerdown'), second));
  input.update(performance.now() + 1000);
  expect(moves).not.toHaveBeenCalled();
  canvas.dispatchEvent(Object.assign(new Event('pointerup'), { ...second, buttons: 0 }));
  expect(moves).toHaveBeenCalledOnce();

  input.setLandscapeTouchMode(false);
  const third = { ...first, pointerId: 43 };
  canvas.dispatchEvent(Object.assign(new Event('pointerdown'), third));
  const now = performance.now();
  input.update(now + 121);
  expect(moves).toHaveBeenCalledTimes(2);
  input.update(now + 320);
  expect(moves).toHaveBeenCalledTimes(3);
  canvas.dispatchEvent(Object.assign(new Event('pointerup'), { ...third, buttons: 0 }));
  expect(pick).toHaveBeenCalledTimes(2);
  input.dispose();
});

it('横屏失焦后旧手指松开不再点击场景', () => {
  const canvas = makeCanvas();
  const moves = vi.fn(), pick = vi.fn(() => false);
  const input = new Input(canvas, groundCamera(), moves, pick);
  input.setLandscapeTouchMode(true);
  const finger = { pointerType: 'touch', pointerId: 40, clientX: 38, clientY: 44, button: 0, buttons: 1 };
  canvas.dispatchEvent(Object.assign(new Event('pointerdown'), finger));
  input.cancelNavigation();
  canvas.dispatchEvent(Object.assign(new Event('pointerup'), { ...finger, buttons: 0 }));
  expect(pick).not.toHaveBeenCalled();
  expect(moves).not.toHaveBeenCalled();
  input.dispose();
});

it('横屏轻点目标优先交互，触控笔点空地仍可移动', () => {
  const canvas = makeCanvas();
  const moves = vi.fn(), pick = vi.fn(() => true);
  const input = new Input(canvas, groundCamera(), moves, pick);
  input.setLandscapeTouchMode(true);
  const touch = { pointerType: 'touch', pointerId: 50, clientX: 35, clientY: 44, button: 0, buttons: 1 };
  canvas.dispatchEvent(Object.assign(new Event('pointerdown'), touch));
  expect(pick).not.toHaveBeenCalled();
  canvas.dispatchEvent(Object.assign(new Event('pointerup'), { ...touch, buttons: 0 }));
  expect(pick).toHaveBeenCalledOnce();
  expect(moves).not.toHaveBeenCalled();

  pick.mockReturnValue(false);
  const pen = { ...touch, pointerType: 'pen', pointerId: 51 };
  canvas.dispatchEvent(Object.assign(new Event('pointerdown'), pen));
  expect(moves).toHaveBeenCalledOnce();
  canvas.dispatchEvent(Object.assign(new Event('pointerup'), { ...pen, buttons: 0 }));
  input.dispose();
});

it('点商人用指针事件触发一次，抬指不再给刚打开的商品补发点击', () => {
  const canvas = makeCanvas();
  const picks: number[][] = [];
  new Input(canvas, new PerspectiveCamera(), () => {}, (x, y) => {
    picks.push([x, y]);
    return true;
  });
  const point = { pointerType: 'touch', pointerId: 1, clientX: 35, clientY: 44 };
  canvas.dispatchEvent(Object.assign(new Event('pointerdown'), point));
  canvas.dispatchEvent(Object.assign(new Event('pointerup'), point));
  const end = new Event('touchend', { cancelable: true });
  canvas.dispatchEvent(end);
  expect(picks).toEqual([[30, 36]]);
  expect(end.defaultPrevented).toBe(true);
});

it('右键点近处商人打开商店后仍拦截原生菜单，不拦截之后的普通菜单', () => {
  const canvas = makeCanvas();
  let input: Input;
  input = new Input(canvas, new PerspectiveCamera(), () => {}, () => {
    input.enabled = false; // 商店打开后 HUD 接管指针事件。
    return true;
  });
  mouse(canvas, 'pointerdown', 35, 44, 2, 2, 0, 0, 100);
  const contextMenu = (at: number, x: number, y: number): Event => {
    const event = Object.assign(new Event('contextmenu', { cancelable: true }),
      { button: 2, clientX: x, clientY: y });
    Object.defineProperty(event, 'timeStamp', { value: at });
    canvas.ownerDocument.dispatchEvent(event); // 画布之外的 HUD 成了事件目标。
    return event;
  };
  expect(contextMenu(120, 35, 44).defaultPrevented).toBe(true);
  expect(contextMenu(180, 35, 44).defaultPrevented).toBe(false);
  input.dispose();
  expect(contextMenu(200, 35, 44).defaultPrevented).toBe(false);
});

it('中键可接管右键移动，组合按键不会多发移动', () => {
  const canvas = makeCanvas();
  const rotate = vi.fn(), move = vi.fn();
  const input = new Input(canvas, new PerspectiveCamera(), move, () => false, undefined, rotate);
  mouse(canvas, 'pointerdown', 50, 50, 2, 2);
  expect(move).toHaveBeenCalledOnce();
  move.mockClear();
  mouse(canvas, 'pointermove', 50, 50, 1, 6);
  mouse(canvas, 'pointermove', 70, 42, -1, 6);
  expect(rotate).toHaveBeenCalledWith(5, 1);
  input.update(performance.now() + 1000);
  expect(move).not.toHaveBeenCalled();
  mouse(canvas, 'pointerup', 70, 42, 2, 4);
  mouse(canvas, 'pointerup', 70, 42, 1, 0);

  mouse(canvas, 'pointerdown', 50, 50, 1, 4);
  mouse(canvas, 'pointermove', 70, 42, -1, 4);
  expect(rotate).toHaveBeenCalledTimes(2);
  mouse(canvas, 'pointerup', 70, 42, 1, 0);
});

it('Alt+右键拖动只旋转镜头，松开后普通右键仍可选敌和移动', () => {
  const canvas = makeCanvas();
  const lock = mockPointerLock(canvas);
  const rotate = vi.fn(), move = vi.fn(), pick = vi.fn(() => false), attack = vi.fn();
  new Input(canvas, new PerspectiveCamera(), move, pick, undefined, rotate, undefined, undefined, undefined, attack);
  key(canvas, 'keydown', 'AltLeft', 100);
  mouse(canvas, 'pointerdown', 50, 50, 2, 2, 0, 0, 120, true);
  expect(lock.request).toHaveBeenCalledOnce();
  lock.change(canvas);
  mouse(canvas, 'pointermove', 50, 50, -1, 2, 80, -16, 140, true);
  expect(rotate).toHaveBeenCalledWith(20, 2);
  expect(move).not.toHaveBeenCalled();
  expect(pick).not.toHaveBeenCalled();
  expect(attack).not.toHaveBeenCalled();
  mouse(canvas, 'pointerup', 50, 50, 2, 0, 0, 0, 160, true);
  key(canvas, 'keyup', 'AltLeft', 170);
  expect(lock.exit).toHaveBeenCalledOnce();
  mouse(canvas, 'pointermove', 70, 50, -1, 0);
  expect(rotate).toHaveBeenCalledTimes(1);
  mouse(canvas, 'pointerdown', 50, 50, 2, 2);
  expect(pick).toHaveBeenCalledOnce();
  expect(move).toHaveBeenCalledOnce();
});

it('右键按住时松开 Alt 即停止旋转，指针事件漏报修饰键也不会误停', () => {
  const canvas = makeCanvas();
  const rotate = vi.fn(), move = vi.fn(), pick = vi.fn(() => false);
  new Input(canvas, new PerspectiveCamera(), move, pick, undefined, rotate);
  key(canvas, 'keydown', 'AltLeft', 100);
  mouse(canvas, 'pointerdown', 50, 50, 2, 2, 0, 0, 110, true);
  mouse(canvas, 'pointermove', 70, 42, -1, 2, 20, -8, 120, true);
  key(canvas, 'keyup', 'AltLeft', 130);
  mouse(canvas, 'pointermove', 90, 40, -1, 2, 20, -2, 140);
  expect(rotate).toHaveBeenCalledOnce();
  expect(move).not.toHaveBeenCalled();
  expect(pick).not.toHaveBeenCalled();
  mouse(canvas, 'pointerup', 90, 40, 2, 0);
  mouse(canvas, 'pointerdown', 50, 50, 2, 2, 0, 0, 200, true);
  mouse(canvas, 'pointermove', 70, 50, -1, 2, 20, 0, 210);
  expect(rotate).toHaveBeenCalledTimes(2);
  key(canvas, 'keyup', 'AltLeft', 220);
  mouse(canvas, 'pointermove', 90, 50, -1, 2, 20, 0, 230);
  expect(rotate).toHaveBeenCalledTimes(2);
  expect(move).not.toHaveBeenCalled();
});

it('左键与右键重叠时由新按下的按键接管，不遗留攻击或移动', () => {
  const canvas = makeCanvas();
  const move = vi.fn(), attackPick = vi.fn(() => true), attack = vi.fn();
  const input = new Input(canvas, new PerspectiveCamera(), move, () => false, undefined, undefined, undefined,
    undefined, attackPick, attack);
  mouse(canvas, 'pointerdown', 50, 50, 2, 2);
  expect(move).toHaveBeenCalledOnce();
  mouse(canvas, 'pointermove', 50, 50, 0, 3);
  expect(attack.mock.calls).toEqual([[true]]);
  input.update(performance.now() + 600);
  expect(move).toHaveBeenCalledOnce();
  mouse(canvas, 'pointermove', 50, 50, 0, 2);
  expect(attack.mock.calls.at(-1)).toEqual([false]);
  mouse(canvas, 'pointerup', 50, 50, 2, 0);

  mouse(canvas, 'pointerdown', 50, 50, 0, 1);
  mouse(canvas, 'pointermove', 50, 50, 2, 3);
  expect(attack.mock.calls.at(-1)).toEqual([false]);
  expect(move).toHaveBeenCalledTimes(2);
  mouse(canvas, 'pointermove', 50, 50, 2, 1);
  mouse(canvas, 'pointerup', 50, 50, 0, 0);
});

it('窗口失焦或隐藏后右键按住不会继续重复移动', () => {
  const canvas = makeCanvas();
  const move = vi.fn();
  const input = new Input(canvas, new PerspectiveCamera(), move);
  mouse(canvas, 'pointerdown', 50, 50, 2, 2);
  expect(move).toHaveBeenCalledOnce();
  input.cancelNavigation();
  input.update(performance.now() + 1000);
  expect(move).toHaveBeenCalledOnce();
  mouse(canvas, 'pointerup', 50, 50, 2, 0);
  mouse(canvas, 'pointerdown', 50, 50, 2, 2);
  expect(move).toHaveBeenCalledTimes(2);
});

it('中键只旋转，之后右键按新视角命中同一个地面坐标', () => {
  const canvas = makeCanvas();
  const rig = new CameraRig(canvas, 1);
  rig.snapTo(10, 20);
  const move = vi.fn<(x: number, z: number) => void>();
  const pick = vi.fn(() => false);
  const rotate = vi.fn((yaw: number, pitch: number) => rig.rotateBy(yaw, pitch));
  const input = new Input(canvas, rig.camera, move, pick, undefined, rotate);
  mouse(canvas, 'pointerdown', 50, 50, 1, 4);
  expect(canvas.hasPointerCapture(1)).toBe(true);
  mouse(canvas, 'pointermove', 130, 10, -1, 4);
  expect(rotate).toHaveBeenCalledWith(20, 5);
  mouse(canvas, 'pointerup', 130, 10, 1, 0);
  mouse(canvas, 'pointermove', 300, 80, -1, 0);
  input.update(2000);
  expect(canvas.hasPointerCapture(1)).toBe(false);
  expect(rotate).toHaveBeenCalledTimes(1);
  expect(pick).not.toHaveBeenCalled();
  expect(move).not.toHaveBeenCalled();

  rig.camera.updateMatrixWorld();
  const projected = new Vector3(12, 0, 19).project(rig.camera);
  mouse(canvas, 'pointerdown', 5 + (1 + projected.x) * 50, 8 + (1 - projected.y) * 50, 2, 2);
  expect(pick).toHaveBeenCalledOnce();
  expect(move).toHaveBeenCalledOnce();
  const [x, z] = move.mock.calls[0];
  expect(x).toBeCloseTo(12);
  expect(z).toBeCloseTo(19);
});

it('左键只发手动攻击，按住低频续报，松开或失活立即停止', () => {
  const canvas = makeCanvas();
  const move = vi.fn(), pick = vi.fn(() => false), attackPick = vi.fn(() => true), attack = vi.fn();
  const input = new Input(canvas, new PerspectiveCamera(), move, pick, undefined, undefined, undefined, undefined,
    attackPick, attack);
  mouse(canvas, 'pointerdown', 50, 50, 0, 1);
  expect(attackPick).toHaveBeenCalledWith(45, 42);
  expect(attack.mock.calls).toEqual([[true]]);
  input.update(performance.now() + 550);
  expect(attack.mock.calls).toEqual([[true], [true]]);
  mouse(canvas, 'pointerup', 50, 50, 0, 0);
  expect(attack.mock.calls).toEqual([[true], [true], [false]]);
  input.update(performance.now() + 1200);
  expect(attack).toHaveBeenCalledTimes(3);
  expect(move).not.toHaveBeenCalled();
  expect(pick).not.toHaveBeenCalled();

  mouse(canvas, 'pointerdown', 50, 50, 0, 1);
  input.enabled = false;
  expect(attack.mock.calls.slice(-2)).toEqual([[true], [false]]);
});

it('鼠标悬浮按帧合并，触摸、离开和按键会立即清除场景提示', () => {
  const canvas = makeCanvas();
  const hover = vi.fn();
  const input = new Input(
    canvas,
    new PerspectiveCamera(),
    vi.fn(),
    undefined,
    undefined,
    undefined,
    undefined,
    hover,
  );
  mouse(canvas, 'pointermove', 25, 28, -1, 0);
  mouse(canvas, 'pointermove', 35, 48, -1, 0);
  expect(hover).not.toHaveBeenCalled();
  input.update(100);
  expect(hover).toHaveBeenLastCalledWith({ px: 30, py: 40, clientX: 35, clientY: 48 });

  canvas.dispatchEvent(Object.assign(new Event('pointermove'), {
    pointerType: 'touch', pointerId: 2, clientX: 40, clientY: 50, button: 0, buttons: 0,
  }));
  input.update(110);
  expect(hover).toHaveBeenCalledTimes(1);

  canvas.dispatchEvent(new Event('pointerleave'));
  expect(hover).toHaveBeenLastCalledWith(null);
  mouse(canvas, 'pointermove', 45, 58, -1, 0);
  input.update(120);
  mouse(canvas, 'pointerdown', 45, 58, 1, 4);
  expect(hover).toHaveBeenLastCalledWith(null);
});

it('双击中键在第二次松开时触发平滑回正，保留缩放和跟随位置，每对点击只触发一次', () => {
  const canvas = makeCanvas();
  const rig = new CameraRig(canvas, 1);
  rig.zoomBy(0.65);
  for (let i = 0; i < 100; i++) rig.update(11, 23, 0.05);
  const home = rig.camera.position.clone();
  rig.rotateBy(110, -10);
  const turned = rig.camera.position.clone();
  const reset = vi.fn(() => rig.smoothResetAngles()), move = vi.fn(), pick = vi.fn(() => false);
  const rotate = vi.fn((yaw: number, pitch: number) => rig.rotateBy(yaw, pitch));
  new Input(canvas, rig.camera, move, pick, undefined, rotate, reset);
  mouse(canvas, 'pointerdown', 50, 50, 1, 4, 0, 0, 100);
  mouse(canvas, 'pointermove', 52, 49, -1, 4);
  mouse(canvas, 'pointerup', 52, 49, 1, 0, 0, 0, 140);
  mouse(canvas, 'lostpointercapture', 52, 49, -1, 0);
  mouse(canvas, 'pointerdown', 54, 51, 1, 4, 0, 0, 300);
  expect(rig.camera.position).toEqual(turned);
  mouse(canvas, 'pointerup', 54, 51, 1, 0, 0, 0, 335);
  expect(rig.camera.position).toEqual(turned);
  expect(reset).toHaveBeenCalledOnce();
  rig.update(11, 23, 0.225);
  expect(rig.camera.position).not.toEqual(turned);
  expect(rig.camera.position).not.toEqual(home);
  rig.update(11, 23, 0.225);
  expect(rig.camera.position.distanceTo(home)).toBeLessThan(1e-9);
  middleClick(canvas, 54, 51, 380);
  expect(reset).toHaveBeenCalledOnce();
  middleClick(canvas, 54, 51, 430);
  expect(reset).toHaveBeenCalledTimes(2);
  expect(rotate).not.toHaveBeenCalled();
  expect(move).not.toHaveBeenCalled();
  expect(pick).not.toHaveBeenCalled();
});

it('快速按两下 Alt 沿用平滑回正，长按、组合键和输入控件不会触发', () => {
  const canvas = makeCanvas();
  const rig = new CameraRig(canvas, 1);
  rig.zoomBy(0.7);
  for (let i = 0; i < 100; i++) rig.update(11, 23, 0.05);
  const home = rig.camera.position.clone();
  rig.rotateBy(100, 12);
  const turned = rig.camera.position.clone();
  const reset = vi.fn(() => rig.smoothResetAngles());
  new Input(canvas, rig.camera, vi.fn(), undefined, undefined, undefined, reset);
  key(canvas, 'keydown', 'AltLeft', 100);
  key(canvas, 'keyup', 'AltLeft', 130);
  key(canvas, 'keydown', 'AltRight', 300);
  expect(reset).toHaveBeenCalledOnce();
  expect(rig.camera.position).toEqual(turned);
  key(canvas, 'keyup', 'AltRight', 330);
  rig.update(11, 23, 0.225);
  expect(rig.camera.position).not.toEqual(turned);
  rig.update(11, 23, 0.225);
  expect(rig.camera.position.distanceTo(home)).toBeLessThan(1e-9);

  key(canvas, 'keydown', 'AltLeft', 600);
  key(canvas, 'keyup', 'AltLeft', 620);
  key(canvas, 'keydown', 'KeyW', 650, { repeat: true, altKey: false });
  key(canvas, 'keydown', 'AltLeft', 700);
  expect(reset).toHaveBeenCalledTimes(2);
  key(canvas, 'keyup', 'AltLeft', 720);

  key(canvas, 'keydown', 'AltLeft', 1000);
  key(canvas, 'keyup', 'AltLeft', 1400);
  key(canvas, 'keydown', 'AltLeft', 1500);
  key(canvas, 'keyup', 'AltLeft', 1520);
  key(canvas, 'keydown', 'KeyR', 1550, { altKey: false });
  key(canvas, 'keydown', 'AltLeft', 1600);
  key(canvas, 'keyup', 'AltLeft', 1620);
  expect(reset).toHaveBeenCalledTimes(2);

  Object.assign(canvas.ownerDocument, { activeElement: { closest: () => true } });
  key(canvas, 'keydown', 'AltLeft', 1700);
  key(canvas, 'keyup', 'AltLeft', 1720);
  key(canvas, 'keydown', 'AltLeft', 1800);
  key(canvas, 'keyup', 'AltLeft', 1820);
  expect(reset).toHaveBeenCalledTimes(2);
});

it('相隔太久、相距太远或中途长按的中击不会组成双击', () => {
  const canvas = makeCanvas();
  const reset = vi.fn();
  new Input(canvas, new PerspectiveCamera(), vi.fn(), undefined, undefined, undefined, reset);
  middleClick(canvas, 50, 50, 100);
  middleClick(canvas, 50, 50, 800);
  middleClick(canvas, 80, 50, 900);
  middleClick(canvas, 80, 50, 1000, 700);
  middleClick(canvas, 80, 50, 1800);
  expect(reset).not.toHaveBeenCalled();
  middleClick(canvas, 80, 50, 1900);
  expect(reset).toHaveBeenCalledOnce();
});

it.each([false, true])('拖出容差再拖回原位，两边的中击也不会配对（指针锁定 %s）', (locked) => {
  const canvas = makeCanvas();
  const lock = mockPointerLock(canvas);
  const reset = vi.fn(), rotate = vi.fn();
  new Input(canvas, new PerspectiveCamera(), vi.fn(), undefined, undefined, rotate, reset);
  middleClick(canvas, 50, 50, 100);
  mouse(canvas, 'pointerdown', 50, 50, 1, 4, 0, 0, 150);
  if (locked) lock.change(canvas);
  mouse(canvas, 'pointermove', locked ? 50 : 53, locked ? 50 : 51, -1, 4, 3, 1);
  expect(rotate).not.toHaveBeenCalled();
  mouse(canvas, 'pointermove', locked ? 50 : 62, locked ? 50 : 58, -1, 4, 9, 7);
  mouse(canvas, 'pointermove', 50, 50, -1, 4, -12, -8);
  expect(rotate.mock.calls).toEqual([[3, -1], [-3, 1]]);
  mouse(canvas, 'pointerup', 50, 50, 1, 0, 0, 0, 220);
  middleClick(canvas, 50, 50, 260);
  expect(reset).not.toHaveBeenCalled();
  middleClick(canvas, 50, 50, 330);
  expect(reset).toHaveBeenCalledOnce();
});

it.each(['左击', '组合键', '触摸', '失焦', '取消', '捕获中断'])('两次中击之间发生%s后需要重新双击', (reason) => {
  const canvas = makeCanvas();
  const reset = vi.fn();
  const input = new Input(canvas, new PerspectiveCamera(), vi.fn(), () => true, undefined, undefined, reset);
  middleClick(canvas, 50, 50, 100);
  if (reason === '失焦') {
    input.cancelRotation();
  } else if (reason === '触摸') {
    touchContact(canvas, 'start', 0, 50, 1);
    touchContact(canvas, 'end', 0, 50, 0);
  } else if (reason === '左击') {
    mouse(canvas, 'pointerdown', 50, 50, 0, 1);
    mouse(canvas, 'pointerup', 50, 50, 0, 0);
  } else {
    mouse(canvas, 'pointerdown', 50, 50, 1, 4, 0, 0, 180);
    if (reason === '组合键') {
      mouse(canvas, 'pointermove', 50, 50, 0, 5);
      mouse(canvas, 'pointermove', 50, 50, 0, 4);
      mouse(canvas, 'pointerup', 50, 50, 1, 0, 0, 0, 205);
    } else {
      mouse(canvas, reason === '取消' ? 'pointercancel' : 'lostpointercapture', 50, 50, -1, 0);
    }
  }
  middleClick(canvas, 50, 50, 250);
  expect(reset).not.toHaveBeenCalled();
  middleClick(canvas, 50, 50, 320);
  expect(reset).toHaveBeenCalledOnce();
});

it('锁定后用相对位移连续绕圈，松开中键或退出指针锁定时停止旋转', () => {
  const canvas = makeCanvas();
  const lock = mockPointerLock(canvas);
  const rotate = vi.fn(), move = vi.fn();
  new Input(canvas, new PerspectiveCamera(), move, () => false, undefined, rotate);
  mouse(canvas, 'pointerdown', 50, 50, 1, 4);
  expect(lock.request).toHaveBeenCalledOnce();
  lock.change(canvas);
  mouse(canvas, 'lostpointercapture', 50, 50, -1, 4);
  mouse(canvas, 'pointermove', 50, 50, -1, 4, 1600, -80);
  mouse(canvas, 'pointermove', 50, 50, -1, 4, -3200, 16);
  expect(rotate.mock.calls).toEqual([[400, 10], [-800, -2]]);
  mouse(canvas, 'pointerup', 50, 50, 1, 0);
  expect(lock.exit).toHaveBeenCalledOnce();

  mouse(canvas, 'pointerdown', 50, 50, 1, 4);
  lock.change(canvas);
  Object.assign(canvas.ownerDocument, { pointerLockElement: null });
  mouse(canvas, 'pointermove', 60, 50, -1, 4, 10);
  lock.change(null);
  expect(rotate).toHaveBeenCalledTimes(2);
  expect(move).not.toHaveBeenCalled();
});

it('锁定被拒时能继续拖动，快速松键后才收到的锁定会立即释放', () => {
  const canvas = makeCanvas();
  const lock = mockPointerLock(canvas);
  const rotate = vi.fn();
  lock.request.mockRejectedValueOnce(new Error('浏览器禁止锁定指针'));
  new Input(canvas, new PerspectiveCamera(), vi.fn(), () => false, undefined, rotate);
  mouse(canvas, 'pointerdown', 50, 50, 1, 4);
  mouse(canvas, 'pointermove', 70, 42, -1, 4);
  expect(rotate).toHaveBeenCalledWith(5, 1);
  mouse(canvas, 'pointerup', 70, 42, 1, 0);

  // 浏览器正在切换锁定，即使文档还显示空值也可能拒绝显式捕获。
  vi.spyOn(canvas, 'setPointerCapture').mockImplementationOnce(() => { throw new DOMException('', 'InvalidStateError'); });
  mouse(canvas, 'pointerdown', 50, 50, 1, 4);
  mouse(canvas, 'pointermove', 90, 42, -1, 4);
  expect(rotate).toHaveBeenCalledWith(10, 1);
  expect(lock.request).toHaveBeenCalledOnce();
  mouse(canvas, 'pointerup', 90, 42, 1, 0);

  mouse(canvas, 'pointerdown', 50, 50, 1, 4);
  mouse(canvas, 'pointerup', 50, 50, 1, 0);
  lock.change(canvas);
  expect(lock.exit).toHaveBeenCalledOnce();
});

function touchContact(canvas: HTMLElement, phase: 'start' | 'move' | 'end', id: number, x: number, remaining: number, pointerX = x): void {
  const pointerEvent = { start: 'pointerdown', move: 'pointermove', end: 'pointerup' }[phase];
  canvas.dispatchEvent(Object.assign(new Event(pointerEvent), {
    pointerType: 'touch', pointerId: id + 2, clientX: pointerX, clientY: 40,
  }));
  canvas.dispatchEvent(Object.assign(new Event(`touch${phase}`, { cancelable: true }), {
    changedTouches: [{ identifier: id, clientX: x, clientY: 40 }], targetTouches: { length: remaining },
  }));
}

it('横屏指针锁定时由真实触点后备路径接管摇杆', () => {
  const canvas = Object.assign(makeCanvas(), { ontouchstart: null });
  Object.assign(canvas.ownerDocument, { pointerLockElement: canvas });
  const move = vi.fn(), pick = vi.fn(() => false);
  const input = new Input(canvas, groundCamera(), move, pick);
  input.setLandscapeTouchMode(true);
  const fallback = {
    fallbackDown: vi.fn(),
    fallbackMove: vi.fn((id: number) => { input.cancelTouchPointer(id); return true; }),
    fallbackUp: vi.fn(() => true),
  } as unknown as VirtualJoystick;
  input.setTouchFallbackJoystick(fallback);
  touchContact(canvas, 'start', 0, 30, 1, 50);
  touchContact(canvas, 'move', 0, 75, 1, 50);
  touchContact(canvas, 'end', 0, 75, 0, 50);
  expect(fallback.fallbackDown).toHaveBeenCalledWith(-1, 30, 40);
  expect(fallback.fallbackMove).toHaveBeenCalledWith(-1, 75, 40);
  expect(fallback.fallbackUp).toHaveBeenCalledWith(-1);
  expect(move).not.toHaveBeenCalled();
  expect(pick).not.toHaveBeenCalled();
  input.dispose();
});

it('横屏 TouchEvent 后备路径的右侧拖动仍旋转镜头', () => {
  const canvas = Object.assign(makeCanvas(), { ontouchstart: null });
  Object.assign(canvas.ownerDocument, { pointerLockElement: canvas });
  const rotate = vi.fn(), move = vi.fn();
  const input = new Input(canvas, groundCamera(), move, () => false, undefined, rotate);
  input.setLandscapeTouchMode(true);
  touchContact(canvas, 'start', 0, 75, 1, 50);
  touchContact(canvas, 'move', 0, 95, 1, 50);
  touchContact(canvas, 'end', 0, 95, 0, 50);
  expect(rotate).toHaveBeenCalledWith(5, -0);
  expect(move).not.toHaveBeenCalled();
  input.dispose();
});

it('横屏固定摇杆下，触摸后备路径从当前镜头触点开始捏合', () => {
  const canvas = Object.assign(makeCanvas(), { ontouchstart: null });
  Object.assign(canvas.ownerDocument, { pointerLockElement: canvas });
  const move = vi.fn(), pick = vi.fn(() => false), zoom = vi.fn(), rotate = vi.fn();
  const input = new Input(canvas, groundCamera(), move, pick, zoom, rotate);
  input.setLandscapeTouchMode(true, true);
  touchContact(canvas, 'start', 0, 70, 1, 50);
  touchContact(canvas, 'move', 0, 90, 1, 50);
  touchContact(canvas, 'start', 1, 30, 2, 50);
  touchContact(canvas, 'move', 0, 100, 2, 50);
  touchContact(canvas, 'end', 0, 100, 1, 50);
  touchContact(canvas, 'end', 1, 30, 0, 50);
  expect(rotate).toHaveBeenCalledOnce();
  expect(zoom).toHaveBeenCalledWith(60 / 70);
  expect(pick).not.toHaveBeenCalled();
  expect(move).not.toHaveBeenCalled();
  input.dispose();
});

it('手机连续轻点地图时，每次都单独点选，系统打断中的轻点作废', () => {
  const canvas = Object.assign(makeCanvas(), { ontouchstart: null });
  const pick = vi.fn(() => true);
  const input = new Input(canvas, new PerspectiveCamera(), vi.fn(), pick);
  for (const id of [1, 2]) {
    touchContact(canvas, 'start', id, 50, 1);
    touchContact(canvas, 'end', id, 50, 0);
    canvas.dispatchEvent(Object.assign(new Event('lostpointercapture'), { pointerType: 'touch', pointerId: id + 2 }));
  }
  expect(pick).toHaveBeenCalledTimes(2);

  touchContact(canvas, 'start', 3, 50, 1);
  touchContact(canvas, 'end', 3, 50, 0);
  touchContact(canvas, 'start', 4, 50, 1);
  canvas.dispatchEvent(Object.assign(new Event('pointercancel'), { pointerType: 'touch', pointerId: 6 }));
  touchContact(canvas, 'end', 4, 50, 0);
  touchContact(canvas, 'start', 5, 50, 1);
  touchContact(canvas, 'end', 5, 50, 0);
  expect(pick).toHaveBeenCalledTimes(4);
  input.dispose();
});

it('锁住鼠标时用真实触点双指缩放，先松中键也能完成手势', () => {
  const canvas = makeCanvas();
  Object.assign(canvas, { ontouchstart: null });
  const lock = mockPointerLock(canvas);
  const capture = vi.spyOn(canvas, 'setPointerCapture');
  const move = vi.fn(), zoom = vi.fn(), rotate = vi.fn();
  new Input(canvas, new PerspectiveCamera(), move, () => false, zoom, rotate);
  mouse(canvas, 'pointerdown', 50, 50, 1, 4);
  lock.change(canvas);
  capture.mockClear();

  const pen = { pointerType: 'pen', pointerId: 8, button: 0, clientX: 50, clientY: 50 };
  canvas.dispatchEvent(Object.assign(new Event('pointerdown'), pen));
  canvas.dispatchEvent(Object.assign(new Event('pointerup'), pen));
  touchContact(canvas, 'start', 0, 25, 1, 50);
  touchContact(canvas, 'start', 1, 55, 2, 50);
  touchContact(canvas, 'move', 1, 85, 2, 50);
  expect(capture).not.toHaveBeenCalled();
  expect(zoom).toHaveBeenCalledWith(0.5);
  expect(move).not.toHaveBeenCalled();
  mouse(canvas, 'pointermove', 50, 50, -1, 4, 20, -8);
  expect(rotate).toHaveBeenCalledWith(5, 1);
  mouse(canvas, 'pointerup', 50, 50, 1, 0);
  touchContact(canvas, 'move', 1, 55, 2);
  touchContact(canvas, 'end', 0, 25, 1);
  touchContact(canvas, 'end', 1, 55, 0);
  expect(zoom.mock.calls).toEqual([[0.5], [2]]);
  expect(move).not.toHaveBeenCalled();
});

it('先触摸后按中键时保留触点坐标，下次中键可以正常锁定', () => {
  const canvas = makeCanvas();
  Object.assign(canvas, { ontouchstart: null });
  const lock = mockPointerLock(canvas);
  const zoom = vi.fn(), rotate = vi.fn(), pick = vi.fn(() => false);
  new Input(canvas, new PerspectiveCamera(), vi.fn(), pick, zoom, rotate);
  touchContact(canvas, 'start', 0, 25, 1);
  mouse(canvas, 'pointerdown', 50, 50, 1, 4);
  expect(lock.request).not.toHaveBeenCalled();
  mouse(canvas, 'pointermove', 70, 42, -1, 4);
  touchContact(canvas, 'start', 1, 55, 2);
  touchContact(canvas, 'move', 1, 85, 2);
  touchContact(canvas, 'end', 0, 25, 1);
  touchContact(canvas, 'end', 1, 85, 0);
  mouse(canvas, 'pointerup', 70, 42, 1, 0);
  expect(zoom.mock.calls).toEqual([[0.5]]);
  expect(rotate).toHaveBeenCalledWith(5, 1);
  expect(pick).not.toHaveBeenCalled();
  mouse(canvas, 'pointerdown', 50, 50, 1, 4);
  expect(lock.request).toHaveBeenCalledOnce();
});

it.each(['pointercancel', 'lostpointercapture', 'blur', 'release'])('拖动遇到 %s 后必须重新按中键', (reason) => {
  const canvas = makeCanvas();
  const rotate = vi.fn(), pick = vi.fn(() => true);
  const input = new Input(canvas, new PerspectiveCamera(), vi.fn(), pick, undefined, rotate);
  mouse(canvas, 'pointerdown', 50, 50, 1, 4);
  if (reason === 'blur') input.cancelRotation();
  else if (reason === 'release') mouse(canvas, 'pointermove', 50, 50, 1, 1);
  else mouse(canvas, reason, 50, 50, -1, 0);
  mouse(canvas, 'pointermove', 190, 50, -1, 4);
  expect(rotate).not.toHaveBeenCalled();
  expect(pick).not.toHaveBeenCalled();
  expect(canvas.hasPointerCapture(1)).toBe(false);
});

it('WASD 模式左右键各释放一次鼠标技能，不触发地面移动或点选', () => {
  const canvas = makeCanvas();
  const move = vi.fn(), pick = vi.fn(() => true), attackPick = vi.fn(() => true), attackState = vi.fn();
  const skill = vi.fn(), release = vi.fn();
  const input = new Input(canvas, new PerspectiveCamera(), move, pick, undefined, undefined, undefined, undefined,
    attackPick, attackState, skill, release);
  input.controlMode = 'wasd';
  mouse(canvas, 'pointerdown', 35, 44, 0, 1);
  expect(skill).toHaveBeenLastCalledWith(0, 30, 36);
  expect(attackPick).not.toHaveBeenCalled();
  expect(attackState).not.toHaveBeenCalled();
  mouse(canvas, 'pointerup', 35, 44, 0, 0);
  expect(release).toHaveBeenLastCalledWith(0);

  mouse(canvas, 'pointerdown', 35, 44, 2, 2);
  expect(skill).toHaveBeenLastCalledWith(1, 30, 36);
  expect(pick).not.toHaveBeenCalled();
  expect(move).not.toHaveBeenCalled();
  mouse(canvas, 'pointerup', 35, 44, 2, 0);
  expect(release).toHaveBeenLastCalledWith(1);
  input.dispose();
});

it('切换操作模式会丢弃未完成的鼠标技能与地面导航，旧默认仍是右键移动', () => {
  const canvas = makeCanvas();
  const move = vi.fn(), pick = vi.fn(() => false), skill = vi.fn(), release = vi.fn();
  const input = new Input(canvas, new PerspectiveCamera(), move, pick, undefined, undefined, undefined, undefined,
    undefined, undefined, skill, release);
  mouse(canvas, 'pointerdown', 50, 50, 2, 2);
  expect(move).toHaveBeenCalledOnce();
  mouse(canvas, 'pointerup', 50, 50, 2, 0);
  input.controlMode = 'wasd';
  mouse(canvas, 'pointerdown', 50, 50, 0, 1);
  expect(skill).toHaveBeenLastCalledWith(0, 45, 42);
  input.controlMode = 'mouse';
  expect(release).toHaveBeenLastCalledWith(0);
  input.update(performance.now() + 1000);
  expect(move).toHaveBeenCalledTimes(1);
  input.dispose();
});

function attackControls(mode: 'mouse' | 'wasd') {
  const canvas = makeCanvas();
  const send = vi.fn().mockReturnValue(true);
  const game = Object.create(Game.prototype) as Game;
  Object.assign(game, {
    selfName: '法师', selfView: { root: { rotation: { y: 0 } } }, selfDead: false, mouseAttackSlot: null,
    local: { inCombatMotion: false }, targeting: { targetId: 7 }, manualTarget: false,
    hud: { panelOpen: false, mouseAction: () => ({ kind: 'attack' }) },
    net: { send }, onAttackPick: () => true,
  });
  const input = new Input(canvas, new PerspectiveCamera(), () => {}, undefined, undefined, undefined, undefined,
    undefined, (px, py) => game['onAttackPick'](px, py), pressed => game['sendAttack'](pressed),
    (slot, px, py) => game['onMouseSkill'](slot, px, py),
    slot => game['onMouseRelease'](slot),
    slot => game['onMouseHold'](slot));
  input.controlMode = mode;
  Object.assign(game, { input });
  return { canvas, input, game, send };
}

it.each(['mouse', 'wasd'] as const)('%s 自动普攻时开始读条，停止旧按键续报，允许再次按下普攻', mode => {
  const { canvas, input, game, send } = attackControls(mode);
  mouse(canvas, 'pointerdown', 50, 50, 0, 1);
  game['useSkill']('arcaneBurst');
  input.update(performance.now() + 600);
  mouse(canvas, 'pointerup', 50, 50, 0, 0);
  expect(send.mock.calls).toEqual([
    [{ t: 'attack', pressed: true }],
    [{ t: 'skill', skill: 'arcaneBurst' }],
    [{ t: 'attack', pressed: false }],
  ]);
  expect(game['targeting'].targetId).toBe(7);
  mouse(canvas, 'pointerdown', 50, 50, 0, 1);
  expect(send).toHaveBeenLastCalledWith({ t: 'attack', pressed: true });
  input.dispose();
});

it('WASD 鼠标长按普通攻击持续续报，切键、抬起和失焦及时停止', (context) => {
  let now = 1000;
  const clock = vi.spyOn(performance, 'now').mockImplementation(() => now);
  context.onTestFinished(() => clock.mockRestore());
  const { canvas, input, send } = attackControls('wasd');
  mouse(canvas, 'pointerdown', 50, 50, 0, 1);
  expect(send).toHaveBeenLastCalledWith({ t: 'attack', pressed: true });
  for (let step = 1; step <= 5; step++) {
    now += 500;
    input.update(now);
  }
  expect(send.mock.calls.filter(([msg]) => msg.pressed).length).toBe(6);

  mouse(canvas, 'pointerdown', 50, 50, 2, 3);
  expect(send.mock.calls.slice(-2).map(([msg]) => msg.pressed)).toEqual([false, true]);
  mouse(canvas, 'pointerup', 50, 50, 0, 2);
  expect(send).toHaveBeenLastCalledWith({ t: 'attack', pressed: true });
  input.update(performance.now() + 500);
  expect(send).toHaveBeenLastCalledWith({ t: 'attack', pressed: true });
  mouse(canvas, 'pointerup', 50, 50, 2, 0);
  expect(send).toHaveBeenLastCalledWith({ t: 'attack', pressed: false });
  const count = send.mock.calls.length;
  input.update(performance.now() + 2_000);
  expect(send).toHaveBeenCalledTimes(count);

  mouse(canvas, 'pointerdown', 50, 50, 0, 1);
  input.cancelMouseSkills();
  expect(send).toHaveBeenLastCalledWith({ t: 'attack', pressed: false });
  input.dispose();
});
