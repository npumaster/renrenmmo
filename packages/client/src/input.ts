import * as THREE from 'three';
import { MANUAL_ATTACK_KEEPALIVE_MS } from '@mmo/shared';
import { PointerGestures } from './gestures';
import type { VirtualJoystick } from './virtualJoystick';

/** 按住不放时，每隔这么久重新发一次移动目标。 */
const HOLD_REPEAT_MS = 150;
const MARKER_SECONDS = 0.6;
const YAW_PIXELS_PER_DEGREE = 4;
const PITCH_PIXELS_PER_DEGREE = 8;
const DOUBLE_CLICK_MS = 450;
const DOUBLE_ALT_MS = 450;
const ALT_TAP_MAX_MS = 300;
const CLICK_SLOP_PX = 6;
const TOUCH_LOOK_SLOP_PX = 6;

interface MiddleClick {
  x: number;
  y: number;
  at: number;
}

export interface HoverPoint {
  /** 相对画布左上角的坐标，用于场景命中。 */
  px: number;
  py: number;
  /** 视口坐标，用于放置 fixed 提示框。 */
  clientX: number;
  clientY: number;
}

/**
 * 鼠标右键与竖屏触摸先点选实体，没点中时移动；横屏触摸轻点在抬手时确认，拖动交给摇杆或镜头。
 * 中键或 Alt+右键旋转镜头，双击中键或 Alt 回正，双指捏合调远近。触控笔沿用触摸的点选和移动。
 * 哪些指针事件算“按下”、哪些算“缩放”由 PointerGestures 判断，这里只负责接事件和换算坐标。
 */
export class Input {
  private readonly ndc = new THREE.Vector2();
  private readonly raycaster = new THREE.Raycaster();
  private readonly ground = new THREE.Plane(new THREE.Vector3(0, 1, 0), 0);
  private readonly hit = new THREE.Vector3();
  private readonly gestures: PointerGestures;
  private rotation: {
    id: number;
    button: 1 | 2;
    x: number;
    y: number;
    locked: boolean;
    click: (MiddleClick & { dx: number; dy: number }) | null;
  } | null = null;
  private lastMiddleClick: MiddleClick | null = null;
  private lastAltTapAt = -Infinity;
  private altDownAt: number | null = null;
  private altResetThisPress = false;
  private attackPointerId: number | null = null;
  private lastAttackKeepaliveAt = 0;
  private pressed = false;
  private lastFireAt = 0;
  private active = true;
  private hoverPending?: HoverPoint;
  private hoverActive = false;
  private rightClickOrigin: { x: number; y: number; at: number } | null = null;
  private readonly touchLookPointers = new Map<number, { x: number; y: number; originX: number; originY: number; active: boolean; suppressed: boolean }>();
  private readonly touchTapPointers = new Map<number, { x: number; y: number } | null>();
  private landscapeTouch = false;
  private fixedJoystick = false;
  private fallbackJoystick: VirtualJoystick | null = null;
  private mode: 'mouse' | 'wasd' = 'mouse';
  private leftSlotDown = false;
  private rightSlotDown = false;
  private lastMouseSkillKeepaliveAt = 0;

  /**
   * @param onMove 点了地面上的 (x, z)。按住不放时会反复调用。
   * @param onPick 右键或触摸点选实体；返回 true 表示这次按下不再移动。
   * @param onZoom 双指捏合时调用，参数是镜头距离要乘的倍数。角色死亡时也照常调用。
   * @param onHover 鼠标无按键移动时按游戏帧合并调用；离开、按键或旋转时传 null。
   */
  constructor(
    private readonly dom: HTMLElement,
    private readonly camera: THREE.Camera,
    private readonly onMove: (x: number, z: number) => void,
    private readonly onPick: (px: number, py: number, source: 'mouse' | 'touch') => boolean = () => false,
    onZoom: (factor: number) => void = () => {},
    onRotate: (yawDegrees: number, pitchDegrees: number) => void = () => {},
    private readonly onResetAngles: () => void = () => {},
    private readonly onHover: (point: HoverPoint | null) => void = () => {},
    private readonly onAttackPick: (px: number, py: number) => boolean = () => false,
    private readonly onAttackState: (pressed: boolean) => void = () => {},
    private readonly onMouseSkill: (slot: 0 | 1, px: number, py: number) => void = () => {},
    private readonly onMouseRelease: (slot: 0 | 1) => void = () => {},
    private readonly onMouseHold: (slot: 0 | 1) => void = () => {},
  ) {
    let pressSource: 'mouse' | 'touch' = 'touch';
    this.gestures = new PointerGestures({
      onPress: (px, py, id) => {
        // 横屏触摸要等抬手才确认轻点；竖屏与触控笔沿用原来的按下、按住移动。
        if (this.touchTapPointers.has(id)) return;
        if (!this.active) return;
        // 模式二鼠标右键由 beginMousePick 转给技能槽；触摸仍沿用点选和移动。
        if (this.mode === 'wasd' && pressSource === 'mouse') {
          this.onMouseSkill(1, px, py);
          return;
        }
        if (this.onPick(px, py, pressSource)) return;
        this.pressed = true;
        this.setPointer(px, py);
        this.fire(performance.now());
      },
      onDrag: (px, py) => {
        if (this.pressed) this.setPointer(px, py);
      },
      onRelease: () => {
        this.pressed = false;
      },
      onZoom,
    });

    let touchSource: 'idle' | 'pointer' | 'touch' = 'idle';
    const capturePointer = (id: number): boolean => {
      if (dom.ownerDocument.pointerLockElement) return false;
      try {
        dom.setPointerCapture(id);
        return true;
      } catch (error) {
        // 连续点中键时，浏览器可能已开始锁定，尚未更新 pointerLockElement。
        if (error instanceof DOMException && error.name === 'InvalidStateError') return false;
        throw error;
      }
    };
    dom.ownerDocument.addEventListener('pointerlockchange', this.onPointerLockChange);
    dom.ownerDocument.addEventListener('keydown', this.onCameraKeyDown);
    dom.ownerDocument.addEventListener('keyup', this.onCameraKeyUp);
    dom.ownerDocument.addEventListener('contextmenu', this.onContextMenu, true);
    const startRotation = async (ev: PointerEvent, button: 1 | 2) => {
      ev.preventDefault();
      this.clearHover();
      const captured = capturePointer(ev.pointerId);
      const x = ev.clientX, y = ev.clientY;
      const click = button === 1 && ev.buttons === 4 && touchSource === 'idle' ? { x, y, at: ev.timeStamp, dx: 0, dy: 0 } : null;
      this.rotation = { id: ev.pointerId, button, x, y, locked: false, click };
      dom.classList.add('rotating');
      // 已经开始的触摸要继续用同一套坐标，等下次鼠标拖动再锁定。
      if (!captured || touchSource === 'pointer') return;
      try {
        await dom.requestPointerLock?.();
        if (this.rotation && dom.ownerDocument.pointerLockElement === dom) this.rotation.locked = true;
      } catch {
        // 内嵌页面可能禁止锁定指针，仍可松开中键后接着拖。
      }
    };
    const beginAttack = (ev: PointerEvent): void => {
      if (!this.active || (ev.buttons & 1) === 0 || this.rotation) return;
      const rect = dom.getBoundingClientRect();
      const px = ev.clientX - rect.left, py = ev.clientY - rect.top;
      if (this.mode === 'wasd') {
        if (this.leftSlotDown) return;
        this.releaseAttack();
        capturePointer(ev.pointerId);
        this.leftSlotDown = true;
        this.lastMouseSkillKeepaliveAt = performance.now();
        this.onMouseSkill(0, px, py);
        return;
      }
      // 同一鼠标指针的多个按键共用编号，新按下的左键接管右键导航。
      this.gestures.cancel(ev.pointerId);
      if (this.onAttackPick(px, py)) {
        capturePointer(ev.pointerId);
        this.attackPointerId = ev.pointerId;
        this.lastAttackKeepaliveAt = performance.now();
        this.onAttackState(true);
      }
    };
    const beginMousePick = (ev: PointerEvent): void => {
      if (!this.active || this.rotation || ev.altKey || (ev.buttons & 2) === 0) return;
      if (this.mode === 'wasd') {
        if (this.rightSlotDown) return;
        this.releaseAttack();
        capturePointer(ev.pointerId);
        const rect = dom.getBoundingClientRect();
        this.rightSlotDown = true;
        this.lastMouseSkillKeepaliveAt = performance.now();
        this.onMouseSkill(1, ev.clientX - rect.left, ev.clientY - rect.top);
        return;
      }
      this.releaseAttack();
      this.gestures.cancel(ev.pointerId);
      pressSource = 'mouse';
      capturePointer(ev.pointerId);
      const rect = dom.getBoundingClientRect();
      this.gestures.down(ev.pointerId, false, ev.clientX - rect.left, ev.clientY - rect.top, performance.now());
    };
    dom.addEventListener('pointerdown', (ev) => {
      this.clearHover();
      this.clearAltTap();
      if (ev.pointerType === 'mouse' && ev.button === 1) {
        ev.preventDefault();
        if (this.rotation) return;
        this.releaseAttack();
        this.releaseMouseSlots();
        this.gestures.cancel(ev.pointerId);
        if ((ev.buttons & 4) !== 0) void startRotation(ev, 1);
        return;
      }
      this.lastMiddleClick = null;
      if (this.rotation) this.rotation.click = null;
      if (ev.pointerType === 'mouse' && ev.button === 0) {
        beginAttack(ev);
        return;
      }
      if (ev.pointerType === 'mouse' && ev.button === 2) {
        ev.preventDefault();
        this.rightClickOrigin = { x: ev.clientX, y: ev.clientY, at: ev.timeStamp };
        if (this.rotation) return;
        if (ev.altKey) {
          this.releaseAttack();
          this.releaseMouseSlots();
          this.gestures.cancel(ev.pointerId);
          if ((ev.buttons & 2) !== 0) void startRotation(ev, 2);
        } else beginMousePick(ev);
        return;
      }
      const touch = ev.pointerType === 'touch';
      if (!touch && ev.button !== 0) return;
      pressSource = 'touch';
      if (touch && 'ontouchstart' in dom) {
        // 锁定会冻结 PointerEvent 的绝对坐标，连不同手指也会报出鼠标的位置。
        if (touchSource === 'idle') {
          touchSource = this.rotation || dom.ownerDocument.pointerLockElement ? 'touch' : 'pointer';
        }
        if (touchSource === 'touch') return;
      }
      // 只有冻结坐标的指针（如触控笔）此时无法点选地面。
      if (ev.pointerType !== 'mouse' && dom.ownerDocument.pointerLockElement) return;
      // 手指滑到画布外面（比如状态栏上）时，后面的事件还是发给画布。
      capturePointer(ev.pointerId);
      const rect = dom.getBoundingClientRect();
      if (touch) this.beginTouch(ev.pointerId, ev.clientX, ev.clientY, rect);
      else this.gestures.down(ev.pointerId, false, ev.clientX - rect.left, ev.clientY - rect.top, performance.now());
    });
    dom.addEventListener('pointermove', (ev) => {
      this.checkTapDistance(ev.pointerId, ev.clientX, ev.clientY);
      const touchLook = this.touchLookPointers.get(ev.pointerId);
      if (touchLook && ev.pointerType === 'touch') {
        let dx = ev.clientX - touchLook.x, dy = ev.clientY - touchLook.y;
        touchLook.x = ev.clientX;
        touchLook.y = ev.clientY;
        if (touchLook.suppressed || this.gestures.isPinching) {
          this.gestures.move(ev.pointerId, ev.clientX - dom.getBoundingClientRect().left, ev.clientY - dom.getBoundingClientRect().top);
          return;
        }
        if (!touchLook.active && Math.hypot(ev.clientX - touchLook.originX, ev.clientY - touchLook.originY) > TOUCH_LOOK_SLOP_PX) {
          touchLook.active = true;
          dx = ev.clientX - touchLook.originX;
          dy = ev.clientY - touchLook.originY;
          this.gestures.cancel(ev.pointerId);
        }
        if (touchLook.active) {
          onRotate(dx / YAW_PIXELS_PER_DEGREE, -dy / PITCH_PIXELS_PER_DEGREE);
          ev.preventDefault();
          return;
        }
      }
      const drag = this.rotation;
      if (drag?.id === ev.pointerId) {
        const locked = dom.ownerDocument.pointerLockElement === dom;
        // 浏览器更新锁定状态后，下一次移动可能先于 pointerlockchange 到达。
        if ((ev.buttons & (drag.button === 1 ? 4 : 2)) === 0 || (drag.locked && !locked)) {
          this.cancelRotation();
          return;
        }
        let dx = locked ? ev.movementX : ev.clientX - drag.x;
        let dy = locked ? ev.movementY : ev.clientY - drag.y;
        drag.x = ev.clientX;
        drag.y = ev.clientY;
        if (drag.click) {
          // 锁定后绝对坐标会冻结。先攒下轻微晃动，确认是拖动时把整段位移用于旋转。
          drag.click.dx += dx;
          drag.click.dy += dy;
          if (ev.buttons === 4 && Math.hypot(drag.click.dx, drag.click.dy) <= CLICK_SLOP_PX) return;
          dx = drag.click.dx;
          dy = drag.click.dy;
          drag.click = null;
        }
        if (dx || dy) onRotate(dx / YAW_PIXELS_PER_DEGREE, -dy / PITCH_PIXELS_PER_DEGREE);
        return;
      }
      // 组合按键时不把中键旋转误当成地面移动。
      if (ev.pointerType === 'mouse' && (ev.buttons & 4) !== 0) {
        this.gestures.cancel(ev.pointerId);
        this.releaseAttack();
        this.releaseMouseSlots();
        if (ev.button === 1 && dom.ownerDocument.elementFromPoint(ev.clientX, ev.clientY) === dom) void startRotation(ev, 1);
        return;
      }
      if (ev.pointerType === 'mouse' && ev.altKey && (ev.buttons & 2) !== 0 && !this.rotation &&
          dom.ownerDocument.elementFromPoint(ev.clientX, ev.clientY) === dom) {
        this.clearAltTap();
        this.releaseAttack();
        this.releaseMouseSlots();
        this.gestures.cancel(ev.pointerId);
        void startRotation(ev, 2);
        return;
      }
      // 浏览器在已有鼠标键按住时，第二个键常只产生 pointermove；按最新按下的键切换操作。
      if (ev.pointerType === 'mouse' && (ev.buttons & 3) === 3 && (ev.button === 0 || ev.button === 2)) {
        if (dom.ownerDocument.elementFromPoint(ev.clientX, ev.clientY) === dom) {
          if (ev.button === 0) beginAttack(ev);
          else beginMousePick(ev);
        }
        return;
      }
      if (ev.pointerType === 'mouse' && this.attackPointerId === ev.pointerId && (ev.buttons & 1) === 0) this.releaseAttack();
      if (ev.pointerType === 'mouse' && this.mode === 'wasd') {
        if ((ev.buttons & 1) === 0) this.releaseMouseSlot(0);
        if ((ev.buttons & 2) === 0) this.releaseMouseSlot(1);
      }
      if (ev.pointerType === 'mouse' && this.gestures.has(ev.pointerId) && (ev.buttons & 2) === 0) this.gestures.up(ev.pointerId);
      if (this.active && ev.buttons === 0 && (ev.pointerType === 'mouse' || ev.pointerType === 'pen')) {
        const rect = dom.getBoundingClientRect();
        this.hoverPending = {
          px: ev.clientX - rect.left,
          py: ev.clientY - rect.top,
          clientX: ev.clientX,
          clientY: ev.clientY,
        };
      }
      if (!this.gestures.has(ev.pointerId)) return;
      const rect = dom.getBoundingClientRect();
      this.gestures.move(ev.pointerId, ev.clientX - rect.left, ev.clientY - rect.top);
    });
    dom.addEventListener('pointerup', (ev) => {
      if (ev.pointerType === 'mouse') {
        if (ev.button === 1 && this.rotation?.id === ev.pointerId && this.rotation.button === 1) this.finishRotation(ev);
        if (ev.button === 0) {
          if (this.mode === 'wasd') this.releaseMouseSlot(0);
          this.releaseAttack(ev.pointerId);
        }
        if (ev.button === 2) {
          if (this.mode === 'wasd') {
            this.releaseMouseSlot(1);
            if (!this.rotation) return;
          }
          if (this.rotation?.id === ev.pointerId && this.rotation.button === 2) this.cancelRotation();
          else this.gestures.up(ev.pointerId);
        }
      } else {
        const tap = ev.pointerType === 'touch' && this.checkTapDistance(ev.pointerId, ev.clientX, ev.clientY) && !this.gestures.isPinching;
        this.touchLookPointers.delete(ev.pointerId);
        this.gestures.up(ev.pointerId);
        this.touchTapPointers.delete(ev.pointerId);
        if (tap && this.active) {
          const rect = dom.getBoundingClientRect();
          this.tapTouch(ev.clientX - rect.left, ev.clientY - rect.top);
        }
      }
    });
    const cancel = (ev: PointerEvent) => {
      this.touchLookPointers.delete(ev.pointerId);
      this.touchTapPointers.delete(ev.pointerId);
      if (this.rotation?.id === ev.pointerId) this.cancelRotation();
      this.releaseAttack(ev.pointerId);
      this.releaseMouseSlots();
      this.gestures.cancel(ev.pointerId);
    };
    dom.addEventListener('pointercancel', cancel);
    // 正常情况下它跟在抬起、打断之后，那时已经没东西可清。这里是兜底：万一抬起的事件没送到，
    // 那根手指会一直被当成按着，之后每次单指点击都会被当成“第二根手指”，再也走不了路。
    dom.addEventListener('lostpointercapture', (ev) => {
      // 指针锁定会接管事件，即使原来的捕获被释放，中键拖动仍在继续。
      if (this.rotation?.id !== ev.pointerId || dom.ownerDocument.pointerLockElement !== dom) cancel(ev);
    });
    dom.addEventListener('pointerleave', () => this.clearHover());
    dom.addEventListener('wheel', () => this.clearHover());
    for (const type of ['touchstart', 'touchmove', 'touchend', 'touchcancel'] as const) {
      dom.addEventListener(type, (ev) => {
        // 阻止抬指后补发的兼容点击落到刚打开的商店商品上。
        if (type === 'touchend' && ev.cancelable) ev.preventDefault();
        if (touchSource === 'idle') return;
        if (touchSource === 'touch') {
          const rect = dom.getBoundingClientRect();
          pressSource = 'touch';
          for (const contact of ev.changedTouches) {
            // 触点编号和 PointerEvent 的编号无关，分开以免松开鼠标时结束了手势。
            const id = -1 - contact.identifier;
            const x = contact.clientX - rect.left, y = contact.clientY - rect.top;
            if (type === 'touchstart') {
              if (this.landscapeTouch) this.fallbackJoystick?.fallbackDown(id, contact.clientX, contact.clientY);
              this.beginTouch(id, contact.clientX, contact.clientY, rect);
            } else if (type === 'touchmove') {
              this.checkTapDistance(id, contact.clientX, contact.clientY);
              if (this.landscapeTouch && this.fallbackJoystick?.fallbackMove(id, contact.clientX, contact.clientY)) {
                ev.preventDefault();
                continue;
              }
              const look = this.touchLookPointers.get(id);
              if (look) {
                let dx = contact.clientX - look.x, dy = contact.clientY - look.y;
                look.x = contact.clientX;
                look.y = contact.clientY;
                if (!look.suppressed && !this.gestures.isPinching && !look.active && Math.hypot(contact.clientX - look.originX, contact.clientY - look.originY) > TOUCH_LOOK_SLOP_PX) {
                  look.active = true;
                  dx = contact.clientX - look.originX;
                  dy = contact.clientY - look.originY;
                  this.gestures.cancel(id);
                }
                if (look.active && !look.suppressed && !this.gestures.isPinching) {
                  onRotate(dx / YAW_PIXELS_PER_DEGREE, -dy / PITCH_PIXELS_PER_DEGREE);
                  ev.preventDefault();
                  continue;
                }
              }
              this.gestures.move(id, x, y);
            } else {
              if (this.landscapeTouch && this.fallbackJoystick?.fallbackUp(id)) continue;
              const tap = type === 'touchend' && this.checkTapDistance(id, contact.clientX, contact.clientY) && !this.gestures.isPinching;
              this.touchLookPointers.delete(id);
              if (type === 'touchend') {
                this.gestures.up(id);
                if (tap && this.active) this.tapTouch(x, y);
              } else this.gestures.cancel(id);
              this.touchTapPointers.delete(id);
            }
          }
        }
        if (ev.targetTouches.length === 0) touchSource = 'idle';
      }, { passive: false });
    }
    dom.addEventListener('auxclick', (ev) => { if (ev.button === 1) ev.preventDefault(); });
  }

  /** 指针与锁定时的触摸后备路径共用同一套场景手势。 */
  private beginTouch(id: number, clientX: number, clientY: number, rect: DOMRect): void {
    const x = clientX - rect.left, y = clientY - rect.top;
    const now = performance.now();
    if (this.landscapeTouch) {
      const right = x >= rect.width / 2;
      if (!this.gestures.hasPointers) {
        for (const [other, look] of this.touchLookPointers) {
          if (!look.active || look.suppressed) continue;
          // 平板左侧仍可拖出浮动摇杆。手机固定摇杆在画布外独立捕获触点。
          if (!this.fixedJoystick && !right) {
            this.touchTapPointers.set(id, { x: clientX, y: clientY });
            return;
          }
          // 开始转动时已从手势中移除第一指，以它的当前位置建立捏合起点。
          this.gestures.down(other, true, look.x - rect.left, look.y - rect.top, now);
          break;
        }
      }
      const joining = this.gestures.hasPointers;
      if (joining) {
        for (const look of this.touchLookPointers.values()) look.suppressed = true;
        for (const pointer of this.touchTapPointers.keys()) this.touchTapPointers.set(pointer, null);
      }
      if (right) this.touchLookPointers.set(id, {
        x: clientX, y: clientY, originX: clientX, originY: clientY, active: false, suppressed: joining,
      });
      this.touchTapPointers.set(id, joining ? null : { x: clientX, y: clientY });
    }
    this.gestures.down(id, true, x, y, now);
  }

  /** 横屏轻点在抬手时确认；点空地只发送一次普通移动指令。 */
  private tapTouch(px: number, py: number): void {
    if (this.onPick(px, py, 'touch')) return;
    this.setPointer(px, py);
    this.fire(performance.now());
  }

  private readonly onContextMenu = (ev: MouseEvent): void => {
    const origin = this.rightClickOrigin;
    this.rightClickOrigin = null;
    // 点中近处商人会在 pointerdown 中打开商店，随后 contextmenu 的目标变成 HUD。
    if (ev.target !== this.dom && (!origin || ev.button !== 2 || ev.timeStamp < origin.at ||
        ev.timeStamp - origin.at > 1500 || Math.hypot(ev.clientX - origin.x, ev.clientY - origin.y) > CLICK_SLOP_PX)) return;
    this.clearHover();
    ev.preventDefault();
  };

  private readonly onPointerLockChange = (): void => {
    const doc = this.dom.ownerDocument;
    if (doc.pointerLockElement === this.dom) {
      // 锁定是异步的，快速中击可能会先松开再收到锁定通知。
      if (this.rotation) this.rotation.locked = true;
      else doc.exitPointerLock();
    } else if (this.rotation?.locked) {
      this.cancelRotation();
    }
  };

  private clearAltTap(): void {
    this.lastAltTapAt = -Infinity;
    this.altDownAt = null;
    this.altResetThisPress = false;
  }

  private readonly onCameraKeyDown = (ev: KeyboardEvent): void => {
    if (ev.code !== 'AltLeft' && ev.code !== 'AltRight') {
      // 已按住的移动键自动重复不算插入了另一项操作，跑动中也能双击 Alt 回正。
      if (!ev.repeat && (this.altDownAt !== null || this.lastAltTapAt !== -Infinity)) this.clearAltTap();
      return;
    }
    if (ev.repeat || this.altDownAt !== null) return;
    const doc = this.dom.ownerDocument;
    const focused = doc.activeElement;
    const interactive = (target: EventTarget | null): boolean =>
      !!target && typeof (target as Element).closest === 'function' &&
      !!(target as Element).closest('input, textarea, select, button, a, summary, [tabindex], [contenteditable]');
    if (!this.active || ev.ctrlKey || ev.metaKey || ev.shiftKey || ev.isComposing ||
        interactive(ev.target) || interactive(focused)) {
      this.clearAltTap();
      return;
    }
    ev.preventDefault();
    this.altDownAt = ev.timeStamp;
    if (ev.timeStamp - this.lastAltTapAt <= DOUBLE_ALT_MS) {
      this.lastAltTapAt = -Infinity;
      this.altResetThisPress = true;
      this.onResetAngles();
    }
  };

  private readonly onCameraKeyUp = (ev: KeyboardEvent): void => {
    if (ev.code !== 'AltLeft' && ev.code !== 'AltRight') return;
    if (this.rotation?.button === 2) this.cancelRotation();
    if (this.altDownAt === null) return;
    const tapped = !this.altResetThisPress && this.active &&
      ev.timeStamp - this.altDownAt <= ALT_TAP_MAX_MS;
    this.lastAltTapAt = tapped ? ev.timeStamp : -Infinity;
    this.altDownAt = null;
    this.altResetThisPress = false;
    if (tapped) ev.preventDefault();
  };

  private finishRotation(ev: PointerEvent): void {
    const click = this.rotation?.click;
    const previous = this.lastMiddleClick;
    this.cancelRotation();
    if (!click || ev.button !== 1 || ev.buttons !== 0 || ev.timeStamp - click.at > DOUBLE_CLICK_MS ||
        Math.hypot(ev.clientX - click.x, ev.clientY - click.y) > CLICK_SLOP_PX) return;

    if (previous && ev.timeStamp - previous.at <= DOUBLE_CLICK_MS &&
        Math.hypot(click.x - previous.x, click.y - previous.y) <= CLICK_SLOP_PX) {
      this.onResetAngles();
    } else {
      this.lastMiddleClick = { x: ev.clientX, y: ev.clientY, at: ev.timeStamp };
    }
  }

  readonly cancelRotation = (): void => {
    this.lastMiddleClick = null;
    this.clearAltTap();
    this.clearHover();
    if (!this.rotation) return;
    const { id } = this.rotation;
    this.rotation = null;
    this.dom.classList.remove('rotating');
    if (this.dom.hasPointerCapture(id)) this.dom.releasePointerCapture(id);
    if (this.dom.ownerDocument.pointerLockElement === this.dom) this.dom.ownerDocument.exitPointerLock();
  };

  dispose(): void {
    this.releaseAttack();
    this.releaseMouseSlots();
    this.cancelRotation();
    this.touchLookPointers.clear();
    this.touchTapPointers.clear();
    this.fallbackJoystick = null;
    this.dom.ownerDocument.removeEventListener('pointerlockchange', this.onPointerLockChange);
    this.dom.ownerDocument.removeEventListener('keydown', this.onCameraKeyDown);
    this.dom.ownerDocument.removeEventListener('keyup', this.onCameraKeyUp);
    this.dom.ownerDocument.removeEventListener('contextmenu', this.onContextMenu, true);
  }

  /** 是否接受点击和移动。角色死亡时关掉，缩放不受影响。 */
  get enabled(): boolean {
    return this.active;
  }

  set enabled(value: boolean) {
    this.active = value;
    if (!value) {
      this.clearAltTap();
      this.releaseAttack();
      this.releaseMouseSlots();
      this.cancelNavigation();
    }
  }

  /** 固定摇杆以外的左侧拖动不能在抬手时误发点地指令。 */
  private checkTapDistance(id: number, x: number, y: number): boolean {
    const start = this.touchTapPointers.get(id);
    if (!start) return false;
    if (Math.hypot(x - start.x, y - start.y) <= TOUCH_LOOK_SLOP_PX) return true;
    this.touchTapPointers.set(id, null);
    return false;
  }

  /** 横屏触摸使用轻点、摇杆和拖动镜头；竖屏恢复原有的点地与按住移动。 */
  setLandscapeTouchMode(enabled: boolean, fixedJoystick = false): void {
    if (this.landscapeTouch === enabled && this.fixedJoystick === fixedJoystick) return;
    this.landscapeTouch = enabled;
    this.fixedJoystick = fixedJoystick;
    this.cancelNavigation();
  }

  setTouchFallbackJoystick(joystick: VirtualJoystick): void {
    this.fallbackJoystick = joystick;
  }

  hasActiveLandscapeLook(): boolean {
    return [...this.touchLookPointers.values()].some((look) => look.active && !look.suppressed);
  }

  /** 模式一右键移动，模式二右键技能；切换时丢弃未完成的按下，不碰角色状态。 */
  get controlMode(): 'mouse' | 'wasd' {
    return this.mode;
  }

  set controlMode(value: 'mouse' | 'wasd') {
    if (this.mode === value) return;
    this.mode = value;
    this.cancelNavigation();
    this.releaseAttack();
    this.releaseMouseSlots();
  }

  /** 每帧调用。按住时持续朝指针位置移动。 */
  update(now: number): void {
    const hover = this.hoverPending;
    if (hover) {
      this.hoverPending = undefined;
      this.hoverActive = true;
      this.onHover(hover);
    }
    this.gestures.update(now);
    if (this.pressed && now - this.lastFireAt >= HOLD_REPEAT_MS) this.fire(now);
    if (this.attackPointerId !== null && now - this.lastAttackKeepaliveAt >= MANUAL_ATTACK_KEEPALIVE_MS) {
      this.lastAttackKeepaliveAt = now;
      this.onAttackState(true);
    }
    if (this.mode === 'wasd' && (this.leftSlotDown || this.rightSlotDown) &&
      now - this.lastMouseSkillKeepaliveAt >= MANUAL_ATTACK_KEEPALIVE_MS) {
      this.lastMouseSkillKeepaliveAt = now;
      if (this.leftSlotDown) this.onMouseHold(0);
      if (this.rightSlotDown) this.onMouseHold(1);
    }
  }

  /** 左侧摇杆开始接管后，取消尚未完成的地图点选手势。 */
  cancelTouchPointer(pointerId: number): void {
    this.touchLookPointers.delete(pointerId);
    this.touchTapPointers.delete(pointerId);
    this.gestures.cancel(pointerId);
  }

  cancelAttack(): void { this.releaseAttack(); }

  cancelMouseSkills(): void { this.releaseMouseSlots(); }

  cancelNavigation(): void {
    this.pressed = false;
    this.gestures.cancelAll();
    this.touchLookPointers.clear();
    this.touchTapPointers.clear();
    this.clearHover();
  }

  private releaseMouseSlot(slot: 0 | 1): void {
    if (slot === 0 ? !this.leftSlotDown : !this.rightSlotDown) return;
    if (slot === 0) this.leftSlotDown = false;
    else this.rightSlotDown = false;
    this.onMouseRelease(slot);
  }

  private releaseMouseSlots(): void {
    this.releaseMouseSlot(0);
    this.releaseMouseSlot(1);
  }

  private releaseAttack(id?: number): void {
    if (this.attackPointerId === null || (id !== undefined && id !== this.attackPointerId)) return;
    this.attackPointerId = null;
    this.onAttackState(false);
  }

  /** px、py 是相对画布左上角的像素坐标。 */
  private setPointer(px: number, py: number): void {
    const rect = this.dom.getBoundingClientRect();
    this.ndc.set((px / rect.width) * 2 - 1, -(py / rect.height) * 2 + 1);
  }

  private fire(now: number): void {
    this.lastFireAt = now;
    this.camera.updateMatrixWorld();
    this.raycaster.setFromCamera(this.ndc, this.camera);
    if (this.raycaster.ray.intersectPlane(this.ground, this.hit)) this.onMove(this.hit.x, this.hit.z);
  }

  private clearHover(): void {
    this.hoverPending = undefined;
    if (!this.hoverActive) return;
    this.hoverActive = false;
    this.onHover(null);
  }
}

/** 点击地面后显示的目标标记，扩散并淡出。 */
export class MoveMarker {
  readonly mesh: THREE.Mesh<THREE.RingGeometry, THREE.MeshBasicMaterial>;
  private age = MARKER_SECONDS;

  constructor() {
    const geometry = new THREE.RingGeometry(0.35, 0.5, 32);
    geometry.rotateX(-Math.PI / 2);
    this.mesh = new THREE.Mesh(
      geometry,
      new THREE.MeshBasicMaterial({ color: 0xffe27a, transparent: true, opacity: 0, depthWrite: false }),
    );
    this.mesh.position.y = 0.06;
    this.mesh.visible = false;
  }

  show(x: number, z: number): void {
    this.mesh.position.x = x;
    this.mesh.position.z = z;
    this.mesh.visible = true;
    this.age = 0;
  }

  hide(): void { this.mesh.visible = false; }

  update(dt: number): void {
    if (!this.mesh.visible) return;
    this.age += dt;
    const t = this.age / MARKER_SECONDS;
    if (t >= 1) {
      this.mesh.visible = false;
      return;
    }
    this.mesh.material.opacity = 1 - t;
    this.mesh.scale.setScalar(1 + t * 0.8);
  }
}
