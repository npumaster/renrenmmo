import type { Point } from '@mmo/shared';

const RADIUS = 42;
const DEAD_ZONE = 0.12;
const START_SLOP_PX = 6;

/** 手机横屏固定在 HUD 左下角，平板仍从画布左侧起拖。两种入口共用方向和停步逻辑。 */
export class VirtualJoystick {
  readonly element: HTMLDivElement;
  private readonly knob: HTMLDivElement;
  private pointerId: number | null = null;
  private candidateId: number | null = null;
  private readonly touchPointers = new Set<number>();
  private enabled = false;
  private fixedHost: HTMLElement | null = null;
  private radius = RADIUS;
  private centerX = 0;
  private centerY = 0;

  constructor(
    private readonly root: HTMLElement,
    private readonly surface: HTMLElement,
    private readonly onChange: (direction: Point | null) => void,
    private readonly onTakeover: (pointerId: number) => void = () => {},
    private readonly lookAlreadyActive: () => boolean = () => false,
  ) {
    const doc = root.ownerDocument;
    this.element = doc.createElement('div');
    this.element.className = 'virtual-joystick';
    this.element.setAttribute('role', 'application');
    this.element.setAttribute('aria-label', '移动摇杆');
    this.element.hidden = true;
    this.knob = doc.createElement('div');
    this.knob.className = 'virtual-joystick-knob';
    this.element.append(this.knob);
    root.append(this.element);
    this.element.addEventListener('pointerdown', this.onFixedDown);
    this.element.addEventListener('pointermove', this.onPointerMove);
    this.element.addEventListener('pointerup', this.onPointerEnd);
    this.element.addEventListener('pointercancel', this.onPointerEnd);
    this.element.addEventListener('lostpointercapture', this.onPointerEnd);
    root.addEventListener('pointerdown', this.onPointerDown, true);
    root.addEventListener('pointermove', this.onPointerMove, true);
    root.addEventListener('pointerup', this.onPointerEnd, true);
    root.addEventListener('pointercancel', this.onPointerEnd, true);
    root.addEventListener('lostpointercapture', this.onPointerEnd, true);
    doc.defaultView?.addEventListener('blur', this.onBlur);
    doc.addEventListener('visibilitychange', this.onVisibilityChange);
  }

  get active(): boolean { return this.pointerId !== null; }

  setFixedHost(host: HTMLElement | null): void {
    if (this.fixedHost === host) return;
    this.stop();
    this.fixedHost = host;
    (host ?? this.root).append(this.element);
    this.element.hidden = !host || !this.enabled;
    this.radius = RADIUS;
  }

  setVisible(visible: boolean): void {
    this.enabled = visible;
    if (!visible) this.stop();
    if (this.fixedHost) this.element.hidden = !visible;
  }

  cancel(): void { this.stop(); }

  dispose(): void {
    this.stop();
    const doc = this.root.ownerDocument;
    this.root.removeEventListener('pointerdown', this.onPointerDown, true);
    this.root.removeEventListener('pointermove', this.onPointerMove, true);
    this.root.removeEventListener('pointerup', this.onPointerEnd, true);
    this.root.removeEventListener('pointercancel', this.onPointerEnd, true);
    this.root.removeEventListener('lostpointercapture', this.onPointerEnd, true);
    doc.defaultView?.removeEventListener('blur', this.onBlur);
    doc.removeEventListener('visibilitychange', this.onVisibilityChange);
    this.element.remove();
  }

  private readonly onFixedDown = (event: PointerEvent): void => {
    if (!this.fixedHost || !this.enabled || this.active || event.pointerType !== 'touch' || event.button !== 0) return;
    event.preventDefault();
    const rect = this.element.getBoundingClientRect();
    this.centerX = rect.left + rect.width / 2;
    this.centerY = rect.top + rect.height / 2;
    this.radius = Math.max(1, (rect.width - this.knob.getBoundingClientRect().width) / 2);
    this.element.setPointerCapture(event.pointerId);
    this.pointerId = event.pointerId;
    this.element.classList.add('active');
    this.update(event.clientX, event.clientY);
  };

  private readonly onPointerDown = (event: PointerEvent): void => {
    if (this.fixedHost || !this.enabled || event.pointerType !== 'touch' ||
        event.button !== 0 || event.target !== this.surface ||
        this.root.ownerDocument.pointerLockElement) return;
    this.touchPointers.add(event.pointerId);
    if (this.pointerId !== null) return;
    // 尚未开始移动时，两指应完整交给缩放器；不能用左指的后续移动抢走捏合。
    if (this.touchPointers.size > 1 && !this.lookAlreadyActive()) { this.candidateId = null; return; }
    const rect = this.root.getBoundingClientRect();
    const x = event.clientX - rect.left, y = event.clientY - rect.top;
    if (x >= rect.width / 2) return;
    this.candidateId = event.pointerId;
    this.centerX = x;
    this.centerY = y;
    this.surface.setPointerCapture(event.pointerId);
  };

  private start(id: number, x: number, y: number): void {
    this.candidateId = null;
    this.pointerId = id;
    this.element.hidden = false;
    this.element.style.left = `${this.centerX}px`;
    this.element.style.top = `${this.centerY}px`;
    this.element.classList.add('active');
    this.onTakeover(id);
    this.update(x, y);
  }

  private readonly onPointerMove = (event: PointerEvent): void => {
    if (event.pointerId === this.candidateId) {
      const rect = this.root.getBoundingClientRect();
      const x = event.clientX - rect.left, y = event.clientY - rect.top;
      if (Math.hypot(x - this.centerX, y - this.centerY) > START_SLOP_PX) {
        event.preventDefault();
        event.stopPropagation();
        this.start(event.pointerId, x, y);
      }
      return;
    }
    if (event.pointerId !== this.pointerId) return;
    event.preventDefault();
    event.stopPropagation();
    if (this.fixedHost) { this.update(event.clientX, event.clientY); return; }
    const rect = this.root.getBoundingClientRect();
    this.update(event.clientX - rect.left, event.clientY - rect.top);
  };

  private readonly onPointerEnd = (event: PointerEvent): void => {
    this.touchPointers.delete(event.pointerId);
    if (event.pointerId === this.candidateId) {
      this.candidateId = null;
      return;
    }
    if (event.pointerId !== this.pointerId) return;
    event.preventDefault();
    event.stopPropagation();
    this.stop();
  };

  private readonly onBlur = (): void => this.stop();
  private readonly onVisibilityChange = (): void => {
    if (this.root.ownerDocument.visibilityState !== 'visible') this.stop();
  };

  /** 指针锁定导致 PointerEvent 坐标冻结时，由 Input 的 TouchEvent 后备路径调用。 */
  fallbackDown(id: number, clientX: number, clientY: number): void {
    if (this.fixedHost || !this.enabled) return;
    this.touchPointers.add(id);
    if (this.pointerId !== null) return;
    if (this.touchPointers.size > 1 && !this.lookAlreadyActive()) { this.candidateId = null; return; }
    const rect = this.root.getBoundingClientRect();
    const x = clientX - rect.left, y = clientY - rect.top;
    if (x >= rect.width / 2) return;
    this.candidateId = id;
    this.centerX = x;
    this.centerY = y;
  }

  fallbackMove(id: number, clientX: number, clientY: number): boolean {
    const rect = this.root.getBoundingClientRect();
    const x = clientX - rect.left, y = clientY - rect.top;
    if (id === this.candidateId) {
      if (Math.hypot(x - this.centerX, y - this.centerY) <= START_SLOP_PX) return false;
      this.start(id, x, y);
      return true;
    }
    if (id !== this.pointerId) return false;
    this.update(x, y);
    return true;
  }

  fallbackUp(id: number): boolean {
    this.touchPointers.delete(id);
    if (id === this.candidateId) { this.candidateId = null; return false; }
    if (id !== this.pointerId) return false;
    this.stop();
    return true;
  }

  private update(x: number, y: number): void {
    const dx = x - this.centerX, dy = y - this.centerY;
    const length = Math.hypot(dx, dy);
    const scale = length > this.radius ? this.radius / length : 1;
    this.knob.style.transform = `translate(${dx * scale}px, ${dy * scale}px)`;
    if (length / this.radius <= DEAD_ZONE) {
      this.onChange(null);
      return;
    }
    const magnitude = Math.min(1, length / this.radius);
    this.onChange({ x: dx / length * magnitude, z: dy / length * magnitude });
  }

  private stop(): void {
    this.touchPointers.clear();
    if (this.pointerId === null) {
      if (this.candidateId === null) return;
      const id = this.candidateId;
      this.candidateId = null;
      this.onTakeover(id);
      if (id >= 0 && this.surface.hasPointerCapture(id)) this.surface.releasePointerCapture(id);
      return;
    }
    const id = this.pointerId;
    this.pointerId = null;
    const owner = this.fixedHost ? this.element : this.surface;
    if (id >= 0 && owner.hasPointerCapture(id)) owner.releasePointerCapture(id);
    this.element.classList.remove('active');
    this.element.hidden = !this.fixedHost || !this.enabled;
    this.element.style.left = '';
    this.element.style.top = '';
    this.knob.style.transform = '';
    this.onChange(null);
  }
}
