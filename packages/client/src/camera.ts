import * as THREE from 'three';

const FOV = 35;
const DEFAULT_YAW = 45;
const DEFAULT_PITCH = 45;
/** 最低俯角大于一半的垂直视场角，让画面上沿仍朝向地面。 */
const MIN_PITCH = 30;
const MAX_PITCH = 80;
/** 按 45° 俯角下的最远地面范围控制浅俯角，免得越过服务器同步的区域太多。 */
const FULL_ZOOM_PITCH = 45;
const FULL_ZOOM_TOP_SINE = Math.sin(THREE.MathUtils.degToRad(FULL_ZOOM_PITCH - FOV / 2));
const MIN_DISTANCE = 16;
const MAX_DISTANCE = 60;
const DEFAULT_DISTANCE = 34;
/** 跟随的平滑程度，越大跟得越紧。 */
const FOLLOW_SHARPNESS = 18;
const ZOOM_SHARPNESS = 8;
/** 双击中键或 Alt 回正的时间。缓入缓出比直接跳转更容易看清方向变化。 */
const RESET_DURATION = 0.45;
/**
 * 画面比这个宽高比还窄（手机竖屏）时，把镜头按比例拉远，让左右看到的范围和这个宽高比时一样宽。
 * 视角是按画面高度定的，不这样做的话竖屏左右只看得到十来格，怪物从屏幕外面就能发现玩家。
 * 取 0.8 时，默认远近下左右一共能看到 17 格左右，比怪物发现玩家的距离（8 格）的两倍多一点。
 */
const MIN_ASPECT = 0.8;
/**
 * 算上竖屏拉远的倍数之后，镜头最远也不超过这么远。竖屏时画面上下看得很深，
 * 再远就会看到服务器还没下发实体的地方（视野最少保证一个 AOI 格子，32 格），怪物会在画面边上凭空冒出来。
 * 取 88 时，上下看到的范围和宽屏拉到最远时左右看到的范围差不多。
 */
const MAX_VIEW_DISTANCE = 88;

/** 这个宽高比下，镜头要比正常远多少倍。 */
export function narrowScreenScale(aspect: number): number {
  // 转屏时画幅可能短暂变得极窄，最近一档也不能被放大到视野上限之外。
  return aspect > 0 ? THREE.MathUtils.clamp(MIN_ASPECT / aspect, 1, MAX_VIEW_DISTANCE / MIN_DISTANCE) : 1;
}

/**
 * 斜俯视镜头围绕跟随点旋转，玩家转身或移动时仍保留选定的视角。
 * 用窄视角的透视相机，既保留一点近大远小，又接近等距视图的观感。
 */
export class CameraRig {
  readonly camera: THREE.PerspectiveCamera;
  /** 仅通知视角、缩放或画幅变化，跟随角色移动不触发。 */
  onViewChange?: () => void;
  /** 屏幕上方在世界里的方向，供头顶标签留出间距。 */
  readonly screenUp = new THREE.Vector3();
  private readonly target = new THREE.Vector3();
  private lastX = 0;
  private lastZ = 0;
  private yaw = DEFAULT_YAW;
  private pitch = DEFAULT_PITCH;
  private angleReset: { yaw: number; pitch: number; yawDelta: number; elapsed: number } | null = null;
  /** 玩家调的远近。实际的距离还要乘上 scale。 */
  private distance: number;
  private targetDistance: number;
  private scale: number;

  constructor(dom: HTMLElement, aspect: number, initialDistance = DEFAULT_DISTANCE) {
    this.camera = new THREE.PerspectiveCamera(FOV, aspect, 1, 500);
    this.scale = narrowScreenScale(aspect);
    this.distance = this.targetDistance = THREE.MathUtils.clamp(
      Number.isFinite(initialDistance) ? initialDistance : DEFAULT_DISTANCE,
      MIN_DISTANCE, this.maxDistance(),
    );
    dom.addEventListener(
      'wheel',
      (ev) => {
        ev.preventDefault();
        this.zoomBy(Math.exp(ev.deltaY * 0.001));
      },
      { passive: false },
    );
    this.apply();
  }

  /** 因为画面太窄而把镜头拉远的倍数，宽屏时是 1。雾要跟着它一起变远。 */
  get viewScale(): number {
    return this.scale;
  }

  /** 水平视角供键盘把屏幕方向换算为地图方向，俯角不参与移动。 */
  get yawDegrees(): number {
    return this.yaw;
  }

  get pitchDegrees(): number {
    return this.pitch;
  }

  /** 设置面板以米显示平滑缩放的终点，包含窄屏补偿和当前俯角的可见范围。 */
  get zoomRange() {
    const limit = Math.min(this.maxDistance(), this.pitchDistanceLimit());
    return {
      min: MIN_DISTANCE * this.scale,
      max: limit * this.scale,
      value: Math.min(this.targetDistance, limit) * this.scale,
    };
  }

  /** 从当前可见的目标距离调整，避免低俯角下先消耗被临时限制的远近。 */
  zoomTo(metres: number): void {
    if (!Number.isFinite(metres)) return;
    const { min, max, value } = this.zoomRange;
    this.zoomBy(THREE.MathUtils.clamp(metres, min, max) / value);
  }

  /** 角度以度为单位。水平角只保留圈内的位置，避免连续旋转时数值一直增大。 */
  rotateBy(yawDegrees: number, pitchDegrees: number): void {
    if (!Number.isFinite(yawDegrees) || !Number.isFinite(pitchDegrees)) return;
    this.angleReset = null;
    this.yaw = THREE.MathUtils.euclideanModulo(this.yaw + yawDegrees, 360);
    this.pitch = THREE.MathUtils.clamp(this.pitch + pitchDegrees, MIN_PITCH, MAX_PITCH);
    this.apply();
    this.onViewChange?.();
  }

  resetAngles(): void {
    this.angleReset = null;
    this.yaw = DEFAULT_YAW;
    this.pitch = DEFAULT_PITCH;
    this.apply();
    this.onViewChange?.();
  }

  /** 沿水平最短方向缓入缓出地回正。玩家再次旋转时会立即接管镜头。 */
  smoothResetAngles(): void {
    const yawDelta = THREE.MathUtils.euclideanModulo(DEFAULT_YAW - this.yaw + 180, 360) - 180;
    if (yawDelta === 0 && this.pitch === DEFAULT_PITCH) return;
    this.angleReset = { yaw: this.yaw, pitch: this.pitch, yawDelta, elapsed: 0 };
  }

  /** 把镜头距离乘上 factor：小于 1 拉近，大于 1 拉远，超出范围时停在边界上。 */
  zoomBy(factor: number): void {
    if (!Number.isFinite(factor) || factor <= 0) return;
    if (factor < 1) {
      // 从当前画面开始拉近，避免玩家先滚好几格才能越过被俯角暂时限制的距离。
      const limit = this.pitchDistanceLimit();
      this.distance = Math.min(this.distance, limit);
      this.targetDistance = Math.min(this.targetDistance, limit);
    }
    this.targetDistance = THREE.MathUtils.clamp(this.targetDistance * factor, MIN_DISTANCE, this.maxDistance());
    this.onViewChange?.();
  }

  /** 玩家最远能调到多远。竖屏时实际距离要乘上 scale，所以能调的范围相应地小一些。 */
  private maxDistance(): number {
    return Math.max(MIN_DISTANCE, Math.min(MAX_DISTANCE, MAX_VIEW_DISTANCE / this.scale));
  }

  private pitchDistanceLimit(): number {
    if (this.pitch >= FULL_ZOOM_PITCH) return Infinity;
    // 上沿射线与地面的交点到角色的距离正比于 镜头距离 / sin(俯角 − 半视场角)。
    const topRay = THREE.MathUtils.degToRad(this.pitch - FOV / 2);
    return Math.max(MIN_DISTANCE, this.maxDistance() * Math.sin(topRay) / FULL_ZOOM_TOP_SINE);
  }

  /** 立刻对准某个位置，不做平滑。 */
  snapTo(x: number, z: number): void {
    this.lastX = x;
    this.lastZ = z;
    this.target.set(x, 0, z);
    this.apply();
  }

  update(x: number, z: number, dt: number, smoothMotion = false): void {
    this.updateAngleReset(dt);
    // 普通走位已经逐帧推进，同步跟进位移，停步时就不会再追赶角色。
    // 技能结束后保留已有的镜头偏差，由下方阻尼平滑收尾。
    if (!smoothMotion) {
      this.target.x += x - this.lastX;
      this.target.z += z - this.lastZ;
    }
    this.lastX = x;
    this.lastZ = z;
    const k = 1 - Math.exp(-FOLLOW_SHARPNESS * dt);
    this.target.x += (x - this.target.x) * k;
    this.target.z += (z - this.target.z) * k;
    this.distance += (this.targetDistance - this.distance) * (1 - Math.exp(-ZOOM_SHARPNESS * dt));
    this.apply();
  }

  private updateAngleReset(dt: number): void {
    const reset = this.angleReset;
    if (!reset) return;
    reset.elapsed += dt;
    const t = THREE.MathUtils.clamp(reset.elapsed / RESET_DURATION, 0, 1);
    // smootherstep 的起点和终点速度、加速度都是 0，回正时不会突然启动或急停。
    const eased = t * t * t * (t * (t * 6 - 15) + 10);
    this.yaw = THREE.MathUtils.euclideanModulo(reset.yaw + reset.yawDelta * eased, 360);
    this.pitch = THREE.MathUtils.lerp(reset.pitch, DEFAULT_PITCH, eased);
    if (t === 1) {
      this.yaw = DEFAULT_YAW;
      this.pitch = DEFAULT_PITCH;
      this.angleReset = null;
    }
    this.onViewChange?.();
  }

  resize(aspect: number): void {
    this.camera.aspect = aspect;
    this.camera.updateProjectionMatrix();
    this.scale = narrowScreenScale(aspect);
    // 新画幅从首帧起生效，分别限制当前距离与缩放终点，保留范围内的平滑过渡。
    const limit = this.maxDistance();
    this.distance = Math.min(this.distance, limit);
    this.targetDistance = Math.min(this.targetDistance, limit);
    this.apply();
    this.onViewChange?.();
  }

  private apply(): void {
    // Three.js 的极角从正上方起算，游戏里的俯角从地平线起算。
    const distance = Math.min(this.distance, this.pitchDistanceLimit()) * this.scale;
    this.camera.position.setFromSphericalCoords(
      distance, THREE.MathUtils.degToRad(90 - this.pitch), THREE.MathUtils.degToRad(this.yaw),
    ).add(this.target);
    this.camera.lookAt(this.target);
    this.screenUp.set(0, 1, 0).applyQuaternion(this.camera.quaternion);
  }
}
