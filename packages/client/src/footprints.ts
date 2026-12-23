import * as THREE from 'three';
import { updateInstances } from './instanceUpdates';
import { Terrain } from '@mmo/shared';
import type { GameMap, Point } from '@mmo/shared';
import { sole } from './assets/landscape/ground.generated';

export type Stamp = (x: number, z: number, yaw: number, side: number, boots: boolean, scale: number, landing?: boolean) => void;
export type JumpLanding = Point & { at: number };
type Gait = 'still' | 'run' | 'jump';
const STALE_MS = 300;
// 保留低帧率下落地后继续跑过的第一小步，丢弃与显示位置相距过远的印迹。
const ARRIVAL_RADIUS = .8;

interface Walker {
  root: THREE.Object3D;
  sampleFeet(now: number, emit: Stamp): void;
}

/** 动画更新后只计算踝到趾这两条骨骼链。横移的抬脚幅度远小于前跑。 */
export class FootContacts {
  private readonly feet;
  private readonly ankle = new THREE.Vector3();
  private readonly toe = new THREE.Vector3();
  private last = -Infinity;
  private x = 0;
  private z = 0;
  private airborne = false;
  private pending?: JumpLanding;
  private steppedAt = -Infinity;

  constructor(model: THREE.Object3D, private readonly scale: number) {
    this.feet = ['l', 'r'].flatMap((suffix, i) => {
      const ankle = model.getObjectByName('foot_' + suffix), toe = model.getObjectByName('ball_' + suffix);
      return ankle && toe ? [{ ankle, toe, side: i === 0 ? 1 : -1, raised: false, x: 0, z: 0, yaw: 0 }] : [];
    });
  }

  get available(): boolean { return this.feet.length === 2; }

  reset(): void {
    this.last = this.steppedAt = -Infinity;
    this.airborne = false;
    this.pending = undefined;
    for (const foot of this.feet) foot.raised = false;
  }

  /** 只在已确认的跳跃自然结束时调用，切回跑步前留住最后的落地姿势。 */
  finishJump(root: THREE.Object3D, target: JumpLanding): void {
    if (!this.airborne || this.feet.length !== 2) return;
    this.airborne = false;
    this.pending = target;
    for (const foot of this.feet) {
      foot.toe.getWorldPosition(this.toe);
      this.recordFoot(foot, root, target);
    }
  }

  sample(now: number, root: THREE.Object3D, gait: Gait, boots: boolean, emit: Stamp): void {
    const { x, z } = root.position;
    const delta2 = (x - this.x) ** 2 + (z - this.z) ** 2;
    const elapsed = now - this.last;
    if (elapsed > STALE_MS || delta2 > (1 + elapsed * .018) ** 2) this.reset();
    this.last = now;
    this.x = x;
    this.z = z;
    if (gait === 'jump') this.pending = undefined;
    this.airborne = gait === 'jump' && (this.airborne || root.position.y > 0);
    if (this.pending) return this.showLanding(now, boots, emit);
    if (gait !== 'run' || delta2 < 1e-8) {
      for (const foot of this.feet) foot.raised = false;
      return;
    }
    for (const foot of this.feet) {
      const toe = foot.toe.getWorldPosition(this.toe);
      if (toe.y > .095 * this.scale) foot.raised = true;
      if (!foot.raised || toe.y > .069 * this.scale) continue;
      foot.raised = false;
      if (now - this.steppedAt < 155) continue;
      this.recordFoot(foot, root, root.position);
      emit(foot.x, foot.z, foot.yaw, foot.side, boots, this.scale);
      this.steppedAt = now;
    }
  }

  // 从踝到趾的朝向决定印迹角度，前掌后移 5 厘米。落地时保留相对身体的偏移。
  private recordFoot(foot: (typeof this.feet)[number], root: THREE.Object3D, center: Point): void {
    const ankle = this.ankle.setFromMatrixPosition(foot.ankle.matrixWorld);
    const dx = this.toe.x - ankle.x, dz = this.toe.z - ankle.z;
    foot.yaw = dx*dx + dz*dz < .002 ? root.rotation.y : Math.atan2(dx, dz);
    foot.x = center.x + (this.toe.x - root.position.x) - Math.sin(foot.yaw)*.05*this.scale;
    foot.z = center.z + (this.toe.z - root.position.z) - Math.cos(foot.yaw)*.05*this.scale;
  }

  private showLanding(now: number, boots: boolean, emit: Stamp): void {
    const target = this.pending;
    if (!target || now < target.at) return;
    if (now - target.at > STALE_MS) { this.pending = undefined; return; }
    if (Math.hypot(target.x - this.x, target.z - this.z) > ARRIVAL_RADIUS) return;
    this.pending = undefined;
    for (const foot of this.feet) emit(foot.x, foot.z, foot.yaw, foot.side, boots, this.scale, true);
    this.steppedAt = now;
  }
}

/** 地形格和渲染遮罩共同判定，村庄道路包含石板广场，不能一律当泥路。 */
export function footprintSurface(map: GameMap, layers: Uint8Array, reserved: ReadonlySet<number>, x: number, z: number) {
  if (!(x >= 0 && z >= 0 && x < map.size && z < map.size)) return null;
  const i = Math.floor(z)*map.size + Math.floor(x);
  const type = map.terrain[i];
  if (type === Terrain.Water || type === Terrain.Bridge || type === Terrain.Stone ||
    map.blocked[i] || reserved.has(i) || layers[i*4+1] >= 90) return null;
  if (layers[i*4+2] >= 64 || type === Terrain.Bank) return sole.wet;
  return type === Terrain.Road || layers[i*4] >= 128 ? sole.dirt : sole.grass;
}

const HIGH = { count: 160, others: 8 };
const TOUCH = { count: 64, others: 3 };
const LOW = { count: 24, others: 0 };

/** 同一场景只有一批足印。槽位保存世界变换，淡出按真实时间计算，优先保留自己的脚印。 */
export class Footprints {
  readonly mesh;
  private readonly stamp = new THREE.InstancedBufferAttribute(new Float32Array(HIGH.count*3), 3);
  private readonly slots = Array.from({ length: HIGH.count }, () => ({
    birth: 0, duration: 0, strength: 0, local: false, side: 1, boots: false, matrix: new THREE.Matrix4(), dirty: false,
  }));
  private readonly painted: typeof this.slots = [];
  private readonly scratch = new THREE.Vector3();
  private readonly nearby: Walker[] = [];
  private budget = HIGH;
  private now = 0;
  private local = true;

  constructor(private readonly map: GameMap, private readonly layers: Uint8Array,
    private readonly reserved: ReadonlySet<number>, private readonly atlas?: THREE.Texture, private warmWebGL = false) {
    const geometry = new THREE.PlaneGeometry(sole.width, sole.length).rotateX(-Math.PI/2);
    geometry.setAttribute('stamp', this.stamp.setUsage(THREE.DynamicDrawUsage));
    const material = new THREE.ShaderMaterial({
      uniforms: { uSoles: { value: atlas ?? null } },
      vertexShader: sole.vertex, fragmentShader: sole.fragment,
      transparent: true, premultipliedAlpha: true, blending: THREE.MultiplyBlending, depthWrite: false,
      polygonOffset: true, polygonOffsetFactor: -1, polygonOffsetUnits: -1,
    });
    this.mesh = new THREE.InstancedMesh(geometry, material, HIGH.count);
    this.mesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
    this.mesh.frustumCulled = false;
    this.mesh.count = 0;
    this.mesh.visible = false;
    this.mesh.renderOrder = -2;
  }

  setQuality(reduced: boolean, high: boolean): void {
    const next = reduced ? LOW : high ? HIGH : TOUCH;
    if (this.budget === next) return;
    this.budget = next;
    this.slots.sort((a, b) => Number(b.local) - Number(a.local) || b.birth - a.birth);
    for (const [i, slot] of this.slots.entries()) {
      if (i >= next.count || (!next.others && !slot.local)) slot.duration = 0;
    }
  }

  onStep?: (x: number, z: number, boots: boolean, landing: boolean) => void;
  private soundedAt = -Infinity;

  private readonly emit: Stamp = (x, z, yaw, side, boots, scale, landing = false) => {
    // 双脚落地只响一次。石板、桥面和缺图模式都要在足印材质过滤之前通知。
    if (this.local && this.soundedAt !== this.now) {
      this.soundedAt = this.now;
      this.onStep?.(x,z,boots,landing);
    }
    if (!this.atlas) return;
    const surface = footprintSurface(this.map, this.layers, this.reserved, x, z);
    if (!surface) return;
    let slot;
    for (let i = 0; i < this.budget.count; i++) {
      const entry = this.slots[i];
      if (this.now >= entry.birth + entry.duration) { slot = entry; break; }
      if (!entry.local && (!slot || entry.birth < slot.birth)) slot = entry;
    }
    if (!slot && this.local) {
      slot = this.slots[0];
      for (let i = 1; i < this.budget.count; i++) if (this.slots[i].birth < slot.birth) slot = this.slots[i];
    }
    if (!slot) return;
    slot.dirty = true;
    slot.local = this.local;
    slot.birth = this.now;
    slot.duration = surface.ms;
    slot.strength = surface.opacity;
    slot.side = side;
    slot.boots = boots;
    slot.matrix.makeRotationY(yaw).scale(this.scratch.set(scale, 1, scale)).setPosition(x, .002, z);
  };

  update(now: number, camera: THREE.Camera, self: Walker | null, candidates: readonly Walker[]): void {
    if (!self) { this.clear(); return; }
    this.now = now;
    this.local = true;
    self.sampleFeet(now, this.emit);
    if (!this.atlas) return;
    this.local = false;
    const origin = self.root.position;
    const near = camera.coordinateSystem === THREE.WebGPUCoordinateSystem ? 0 : -1;
    this.nearby.length = 0;
    if (this.budget.others) for (const actor of candidates) {
      const pos = actor.root.position, d = origin.distanceToSquared(pos);
      if (d > 16*16 || !actor.root.visible) continue;
      const p = this.scratch.copy(pos).project(camera);
      if (Math.abs(p.x) > 1 || Math.abs(p.y) > 1 || p.z < near || p.z > 1) continue;
      let i = this.nearby.length;
      while (i && origin.distanceToSquared(this.nearby[i-1].root.position) > d) i--;
      if (i >= this.budget.others) continue;
      for (let j = Math.min(this.nearby.length, this.budget.others - 1); j > i; j--)
        this.nearby[j] = this.nearby[j-1];
      this.nearby[i] = actor;
    }
    for (const actor of this.nearby) actor.sampleFeet(now, this.emit);
    let count = 0, firstMatrix = HIGH.count, endMatrix = 0, firstStamp = HIGH.count, endStamp = 0;
    for (let i = 0; i < this.budget.count; i++) {
      const slot = this.slots[i];
      if (!slot.duration || now >= slot.birth + slot.duration) continue;
      const fade = THREE.MathUtils.smoothstep((now - slot.birth) / slot.duration, .32, 1);
      // 过期、换档重排和原位覆盖都可能改变实例下标。仅淡出时无需重传矩阵。
      const moved = slot.dirty || this.painted[count] !== slot;
      if (moved) {
        slot.dirty = false;
        this.painted[count] = slot;
        this.mesh.setMatrixAt(count, slot.matrix);
        firstMatrix = Math.min(firstMatrix, count);
        endMatrix = count + 1;
      }
      const opacity = Math.fround(slot.strength * (1 - fade));
      if (moved || this.stamp.getZ(count) !== opacity) {
        this.stamp.setXYZ(count, slot.side, Number(slot.boots), opacity);
        firstStamp = Math.min(firstStamp, count);
        endStamp = count + 1;
      }
      count++;
    }
    // WebGL 首次提交材质时也会查询程序和上传鞋底贴图。进场时先用零实例准备一次，
    // Three.js 在实例数为零时不发绘制命令。之后仍只在有足印时参与渲染。
    this.mesh.visible = count > 0 || this.warmWebGL;
    this.warmWebGL = false;
    this.mesh.count = count;
    this.painted.length = count;
    updateInstances(this.stamp, firstStamp, endStamp);
    updateInstances(this.mesh.instanceMatrix, firstMatrix, endMatrix);
  }

  clear(): void {
    for (const slot of this.slots) slot.duration = 0;
    this.painted.length = this.nearby.length = this.mesh.count = 0;
    this.mesh.visible = false;
  }

  dispose(): void {
    this.clear();
    this.mesh.removeFromParent();
    this.mesh.geometry.dispose();
    this.mesh.material.dispose();
    this.mesh.dispose();
  }
}
