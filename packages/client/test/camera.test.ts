import { describe, expect, it } from 'vitest';
import { MathUtils, Vector3 } from 'three';
import { CameraRig, narrowScreenScale } from '../src/camera';

/** CameraRig 只用它来监听滚轮，测试里用不到。 */
const dom = { addEventListener: () => {} } as unknown as HTMLElement;

/** 镜头离它盯着的那个点有多远。snapTo 之后镜头对准的是 (0, 0, 0)。 */
function distanceOf(rig: CameraRig): number {
  rig.snapTo(0, 0);
  return rig.camera.position.length();
}

/** 让镜头的平滑过渡走完。 */
function settle(rig: CameraRig): void {
  for (let i = 0; i < 200; i++) rig.update(0, 0, 0.05);
}

/** 从画面上沿中央发出射线，量出那里的地面离角色多少格。 */
function farGround(rig: CameraRig): number {
  const camera = rig.camera;
  camera.updateMatrixWorld();
  const ray = new Vector3(0, 1, 0.5).unproject(camera).sub(camera.position).normalize();
  const ground = camera.position.clone().addScaledVector(ray, -camera.position.y / ray.y);
  return Math.hypot(ground.x, ground.z);
}

function expectAngles(rig: CameraRig, yaw: number, pitch: number, target = new Vector3()): void {
  const offset = rig.camera.position.clone().sub(target);
  expect(MathUtils.radToDeg(Math.atan2(offset.x, offset.z))).toBeCloseTo(yaw);
  expect(MathUtils.radToDeg(Math.atan2(offset.y, Math.hypot(offset.x, offset.z)))).toBeCloseTo(pitch);
  const forward = rig.camera.getWorldDirection(new Vector3());
  expect(forward.dot(offset.normalize())).toBeCloseTo(-1);
}

describe('narrowScreenScale', () => {
  it('宽屏和接近方形的画面不拉远', () => {
    expect(narrowScreenScale(16 / 9)).toBe(1);
    expect(narrowScreenScale(1)).toBe(1);
    expect(narrowScreenScale(0.8)).toBe(1);
  });

  it('画面越窄拉得越远，左右看到的范围保持不变', () => {
    expect(narrowScreenScale(0.4)).toBeCloseTo(2);
    // 看到的宽度正比于 距离 × 宽高比。
    const phone = 390 / 844;
    expect(narrowScreenScale(phone) * phone).toBeCloseTo(0.8);
  });

  it('宽高比不正常时当成不用拉远', () => {
    expect(narrowScreenScale(0)).toBe(1);
    expect(narrowScreenScale(Number.NaN)).toBe(1);
  });
});

describe('CameraRig', () => {
  it.each([20, 30, 60, 120, 144])('每秒 %i 帧轻点、长跑和换向后立即站定，镜头不再向前追赶', fps => {
    const rig = new CameraRig(dom, 16 / 9);
    rig.snapTo(100, 100);
    const start = rig.camera.position.clone();
    for (let i = 1; i <= fps; i++) {
      const distance = 6 * i / fps, x = Math.min(3, distance), z = Math.max(0, distance - 3);
      rig.update(100 + x, 100 + z, 1 / fps);
      expect(rig.camera.position.x - start.x).toBeCloseTo(x, 9);
      expect(rig.camera.position.z - start.z).toBeCloseTo(z, 9);
    }
    const stop = rig.camera.position.clone();
    for (let i = 0; i < fps / 2; i++) rig.update(103, 103, 1 / fps);
    expect(rig.camera.position.distanceTo(stop)).toBeLessThan(1e-9);
    rig.update(103.21, 103, 1 / fps);
    expect(rig.camera.position.x - stop.x).toBeCloseTo(.21, 9);
  });

  it('技能位移仍平滑跟随，接回普通走位时平滑收尾', () => {
    const rig = new CameraRig(dom, 16 / 9);
    const start = rig.camera.position.x;
    rig.update(1, 0, 1 / 60, true);
    const first = rig.camera.position.x - start;
    expect(first).toBeGreaterThan(0);
    expect(first).toBeLessThan(1);
    rig.update(1.1, 0, 1 / 60);
    expect(rig.camera.position.x - start).toBeGreaterThan(first + .1);
    expect(rig.camera.position.x - start).toBeLessThan(1.1);
    for (let i = 0; i < 60; i++) rig.update(1.1, 0, 1 / 60);
    expect(rig.camera.position.x - start).toBeCloseTo(1.1, 6);
  });

  it('较远的初始镜头仍保留手动缩放，转屏与回正不重置距离', () => {
    const rig = new CameraRig(dom, 16 / 9, 40);
    expect(distanceOf(rig)).toBeCloseTo(40);
    rig.zoomBy(0.8);
    settle(rig);
    rig.resize(390 / 844);
    rig.rotateBy(30, 15);
    rig.smoothResetAngles();
    settle(rig);
    expect(distanceOf(rig)).toBeCloseTo(32 * narrowScreenScale(390 / 844));
    rig.resize(16 / 9);
    expect(distanceOf(rig)).toBeCloseTo(32);
    expectAngles(rig, 45, 45);
  });

  it('水平可向两侧连续绕圈，跨过 0° 后也能立即反转', () => {
    const rig = new CameraRig(dom, 1);
    expectAngles(rig, 45, 45);
    rig.rotateBy(314, 0);
    expectAngles(rig, -1, 45);
    rig.rotateBy(2, 0);
    expectAngles(rig, 1, 45);
    rig.rotateBy(-2, 0);
    expectAngles(rig, -1, 45);
    rig.rotateBy(720, 0);
    expectAngles(rig, -1, 45);
    rig.rotateBy(-1080 - 90, 0);
    expectAngles(rig, -91, 45);
  });

  it('俯角限制在 30° 到 80°，到达边界时仍能水平旋转和立即回转', () => {
    const rig = new CameraRig(dom, 1);
    rig.rotateBy(0, 100);
    expectAngles(rig, 45, 80);
    rig.rotateBy(180, 5);
    expectAngles(rig, -135, 80);
    rig.rotateBy(0, -1);
    expectAngles(rig, -135, 79);
    rig.rotateBy(0, -150);
    expectAngles(rig, -135, 30);
    rig.rotateBy(1, 1);
    expectAngles(rig, -134, 31);
    rig.rotateBy(NaN, 4);
    rig.rotateBy(4, Infinity);
    expectAngles(rig, -134, 31);
  });

  it('松开后跟随移动、复活和改变画幅都保留视角', () => {
    const rig = new CameraRig(dom, 1);
    rig.rotateBy(-30, 7);
    for (let i = 0; i < 200; i++) rig.update(9, 18, 0.05);
    expectAngles(rig, 15, 52, new Vector3(9, 0, 18));
    rig.snapTo(24, 16);
    rig.resize(390 / 844);
    expectAngles(rig, 15, 52, new Vector3(24, 0, 16));
  });

  it('从各方向俯视时，头顶标签的偏移投影到屏幕上都正好向上', () => {
    const rig = new CameraRig(dom, 390 / 844);
    const head = new Vector3(2, 1.8, -3);
    for (const pitch of [30, 45, 80]) {
      rig.resetAngles();
      rig.rotateBy(0, pitch - 45);
      for (let turn = 0; turn < 4; turn++) {
        rig.rotateBy(90, 0);
        rig.camera.updateMatrixWorld();
        const base = head.clone().project(rig.camera);
        const above = head.clone().add(rig.screenUp).project(rig.camera);
        expect(above.x).toBeCloseTo(base.x);
        expect(above.z).toBeCloseTo(base.z);
        expect(above.y).toBeGreaterThan(base.y);
      }
    }
  });

  it('回正只恢复角度，保留当前距离和正在进行的缩放', () => {
    const rig = new CameraRig(dom, 1);
    rig.rotateBy(40, -8);
    rig.zoomBy(0.5);
    rig.update(0, 0, 0.02);
    const distance = rig.camera.position.length();
    rig.resetAngles();
    expectAngles(rig, 45, 45);
    expect(rig.camera.position.length()).toBeCloseTo(distance);
    settle(rig);
    expect(distanceOf(rig)).toBeCloseTo(distanceOf(new CameraRig(dom, 1)) / 2);
  });

  it('双击回正沿水平最短方向缓入缓出，并保留当前缩放', () => {
    const rig = new CameraRig(dom, 1);
    rig.zoomBy(0.65);
    settle(rig);
    const distance = distanceOf(rig);
    rig.rotateBy(-55, 20);
    expectAngles(rig, -10, 65);
    rig.smoothResetAngles();
    expectAngles(rig, -10, 65);
    rig.update(0, 0, 0.225);
    // -10° 到 45° 跨过 0° 是最近方向，smootherstep 在一半时间也正好走到一半。
    expectAngles(rig, 17.5, 55);
    expect(rig.camera.position.length()).toBeCloseTo(distance);
    rig.update(0, 0, 0.225);
    expectAngles(rig, 45, 45);
    expect(rig.camera.position.length()).toBeCloseTo(distance);
  });

  it('平滑回正期间再次拖动会立即接管镜头', () => {
    const rig = new CameraRig(dom, 1);
    rig.rotateBy(120, -15);
    rig.smoothResetAngles();
    rig.update(0, 0, 0.15);
    const beforeDrag = rig.camera.position.clone();
    rig.rotateBy(-8, 4);
    const afterDrag = rig.camera.position.clone();
    expect(afterDrag).not.toEqual(beforeDrag);
    rig.update(0, 0, 1);
    expect(rig.camera.position).toEqual(afterDrag);
  });

  it('竖屏时镜头比横屏远，转回横屏后恢复', () => {
    const rig = new CameraRig(dom, 16 / 9);
    const wide = distanceOf(rig);
    rig.resize(0.4);
    expect(distanceOf(rig)).toBeCloseTo(wide * 2);
    expect(rig.viewScale).toBeCloseTo(2);
    rig.resize(16 / 9);
    expect(distanceOf(rig)).toBeCloseTo(wide);
    expect(rig.viewScale).toBe(1);
  });

  it('zoomBy 小于 1 拉近、大于 1 拉远', () => {
    const rig = new CameraRig(dom, 16 / 9);
    const before = distanceOf(rig);
    rig.zoomBy(0.8);
    settle(rig);
    expect(distanceOf(rig)).toBeCloseTo(before * 0.8);
    rig.zoomBy(1.25);
    settle(rig);
    expect(distanceOf(rig)).toBeCloseTo(before);
  });

  it('设置按米调整缩放终点，连续点按、滚轮与回正保留同一份距离', () => {
    const rig = new CameraRig(dom, 16 / 9, 44);
    expect(rig.pitchDegrees).toBe(45);
    expect(rig.zoomRange).toEqual({ min: 16, max: 60, value: 44 });
    rig.zoomTo(rig.zoomRange.value - 2);
    rig.zoomTo(rig.zoomRange.value - 2);
    expect(rig.zoomRange.value).toBeCloseTo(40);
    expect(distanceOf(rig)).toBeCloseTo(44);
    rig.update(0, 0, .02);
    expect(distanceOf(rig)).toBeGreaterThan(40);
    expect(distanceOf(rig)).toBeLessThan(44);
    rig.zoomBy(1.25);
    rig.rotateBy(15, 5);
    rig.resetAngles();
    expect(rig.pitchDegrees).toBe(45);
    expect(rig.zoomRange.value).toBeCloseTo(50);
    settle(rig);
    expect(distanceOf(rig)).toBeCloseTo(50);
  });

  it.each([16 / 9, 390 / 844])('画幅 %f 的距离控件按实际可见范围限幅，压低俯角后仍能拉近', aspect => {
    const rig = new CameraRig(dom, aspect);
    rig.zoomTo(1000);
    const far = rig.zoomRange.max;
    expect(far).toBeCloseTo(aspect < 1 ? 88 : 60);
    rig.rotateBy(0, -15);
    const limit = rig.zoomRange.max;
    expect(limit).toBeLessThan(far);
    expect(rig.zoomRange.value).toBeCloseTo(limit);
    rig.zoomTo(limit + 2);
    rig.resetAngles();
    expect(rig.zoomRange.value).toBeCloseTo(far);
    rig.rotateBy(0, -15);
    rig.zoomTo(rig.zoomRange.value - 2);
    settle(rig);
    expect(distanceOf(rig)).toBeCloseTo(limit - 2);
    rig.zoomTo(0);
    rig.zoomTo(NaN);
    rig.zoomTo(Infinity);
    settle(rig);
    expect(distanceOf(rig)).toBeCloseTo(16 * rig.viewScale);
    expect(rig.zoomRange.value).toBeCloseTo(rig.zoomRange.min);
  });

  it('转屏和平滑回正会刷新设置，单纯跟随角色时不刷新', () => {
    const rig = new CameraRig(dom, 16 / 9);
    const updates: number[] = [];
    rig.onViewChange = () => updates.push(rig.zoomRange.value);
    rig.resize(390 / 844);
    expect(updates.at(-1)).toBeCloseTo(34 * rig.viewScale);
    rig.rotateBy(0, -15);
    expect(updates.at(-1)).toBeCloseTo(rig.zoomRange.max);
    rig.smoothResetAngles();
    rig.update(0, 0, .5);
    expect(updates.at(-1)).toBeCloseTo(34 * rig.viewScale);
    const previous = updates.length;
    rig.update(3, 8, .1);
    expect(updates).toHaveLength(previous);
  });

  it('竖屏时能拉到的最远距离比“横屏最远 × 竖屏倍数”近，免得看到视野外面', () => {
    const wide = new CameraRig(dom, 16 / 9);
    wide.zoomBy(1000);
    settle(wide);
    const wideFarthest = distanceOf(wide);

    const phone = 390 / 844;
    const tall = new CameraRig(dom, phone);
    const tallDefault = distanceOf(tall);
    tall.zoomBy(1000);
    settle(tall);
    const tallFarthest = distanceOf(tall);
    // 还是能比默认再拉远一些，但远不到横屏最远的那个倍数。
    expect(tallFarthest).toBeGreaterThan(tallDefault * 1.3);
    expect(tallFarthest).toBeLessThan(wideFarthest * narrowScreenScale(phone) * 0.9);
    expect(tallFarthest).toBeCloseTo(88);
  });

  it.each([16 / 9, 390 / 844])('画幅 %f 时低俯角保留原有远景范围，抬回镜头恢复缩放', (aspect) => {
    const rig = new CameraRig(dom, aspect);
    rig.zoomBy(1000);
    settle(rig);
    const far = farGround(rig);
    const distance = distanceOf(rig);
    for (let n = 0; n < 3; n++) {
      rig.rotateBy(90, -5);
      expect(farGround(rig)).toBeCloseTo(far);
    }
    rig.resetAngles();
    expect(distanceOf(rig)).toBeCloseTo(distance);
  });

  it('低俯角达到远景上限后仍能立即拉近，近处旋转不改变缩放', () => {
    const rig = new CameraRig(dom, 16 / 9);
    rig.zoomBy(1000);
    settle(rig);
    rig.rotateBy(0, -15);
    const limit = distanceOf(rig);
    rig.zoomBy(0.9);
    rig.update(0, 0, 0.02);
    expect(distanceOf(rig)).toBeLessThan(limit);
    settle(rig);
    expect(distanceOf(rig)).toBeCloseTo(limit * 0.9);
    rig.resetAngles();
    expect(distanceOf(rig)).toBeCloseTo(limit * 0.9);
  });

  it('横屏拉到最远再转竖屏，从转屏首帧起就不超过 88 米', () => {
    const rig = new CameraRig(dom, 16 / 9);
    rig.zoomBy(1000);
    settle(rig);
    rig.resize(390 / 844);
    expect(rig.zoomRange.value).toBeCloseTo(88);
    expect(rig.camera.position.length()).toBeCloseTo(88);
    settle(rig);
    expect(distanceOf(rig)).toBeCloseTo(88);
    // 之后还能正常拉近。
    rig.zoomBy(0.5);
    settle(rig);
    expect(distanceOf(rig)).toBeCloseTo(44);
  });

  it('拉近途中转为竖屏，镜头从新上限平滑移向原定距离', () => {
    const rig = new CameraRig(dom, 844 / 390, 60);
    rig.zoomTo(34);
    rig.update(0, 0, .02);
    rig.resize(390 / 844);
    const target = 34 * rig.viewScale;
    expect(rig.zoomRange.value).toBeCloseTo(target);
    let previous = rig.camera.position.length();
    expect(previous).toBeCloseTo(88);
    for (let frame = 0; frame < 60; frame++) {
      rig.update(0, 0, 1 / 60);
      const current = rig.camera.position.length();
      expect(current).toBeLessThan(previous);
      expect(current).toBeGreaterThan(target);
      previous = current;
    }
    settle(rig);
    expect(distanceOf(rig)).toBeCloseTo(target);
  });

  it('极窄画幅下最小距离乘以竖屏补偿也不超过 88 米', () => {
    const rig = new CameraRig(dom, 1);
    rig.resize(1 / 8);
    expect(rig.zoomRange).toEqual({ min: 88, max: 88, value: 88 });
    expect(rig.camera.position.length()).toBeCloseTo(88);
  });

  it('拉近和拉远都有限度，不正常的倍数不起作用', () => {
    const rig = new CameraRig(dom, 16 / 9);
    rig.zoomBy(0.001);
    settle(rig);
    const nearest = distanceOf(rig);
    rig.zoomBy(0.5);
    settle(rig);
    expect(distanceOf(rig)).toBeCloseTo(nearest);

    rig.zoomBy(1000);
    settle(rig);
    const farthest = distanceOf(rig);
    expect(farthest).toBeGreaterThan(nearest);
    for (const bad of [0, -1, Number.NaN, Number.POSITIVE_INFINITY]) rig.zoomBy(bad);
    settle(rig);
    expect(distanceOf(rig)).toBeCloseTo(farthest);
  });
});
