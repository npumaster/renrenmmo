import * as THREE from 'three';
import { WorldLabel } from './worldLabels';
import { ANCIENT_DRAGON } from '@mmo/shared';
import type { BossCast } from '@mmo/shared';

const FLOAT_SECONDS = 0.8;
const FLOAT_RISE = 1.1;

/** 选中目标脚下的圈，轻微地缩放提示“正在攻击它”。 */
export class TargetRing {
  readonly mesh: THREE.Mesh<THREE.RingGeometry, THREE.MeshBasicMaterial>;
  private age = 0;

  constructor() {
    const geometry = new THREE.RingGeometry(0.62, 0.78, 40);
    geometry.rotateX(-Math.PI / 2);
    this.mesh = new THREE.Mesh(
      geometry,
      new THREE.MeshBasicMaterial({ color: 0xff5a3c, transparent: true, opacity: 0.9, depthWrite: false }),
    );
    this.mesh.position.y = 0.05;
    this.mesh.visible = false;
  }

  /** 把圈放到 (x, z)。 */
  show(x: number, z: number): void {
    this.mesh.position.x = x;
    this.mesh.position.z = z;
    this.mesh.visible = true;
  }

  hide(): void {
    this.mesh.visible = false;
  }

  update(dt: number): void {
    if (!this.mesh.visible) return;
    this.age += dt;
    this.mesh.scale.setScalar(1 + Math.sin(this.age * 6) * 0.06);
  }
}

interface FloatingText {
  object: WorldLabel;
  age: number;
  baseY: number;
}

/** 伤害飘字：从被打中的角色头上冒出来，往上飘并淡出。 */
export class FloatingTexts {
  private readonly active: FloatingText[] = [];

  constructor(private readonly scene: THREE.Scene) {}

  /** 在 (x, y, z) 冒出一段文字。className 用来区分“我打出的伤害”和“我受到的伤害”。 */
  spawn(x: number, y: number, z: number, text: string, className: string): void {
    const element = document.createElement('div');
    element.className = className;
    element.textContent = text;
    const object = new WorldLabel(element);
    // 稍微错开一点，连续几次命中的数字不会完全叠在一起。
    object.position.set(x + (Math.random() - 0.5) * 0.5, y, z);
    this.scene.add(object);
    this.active.push({ object, age: 0, baseY: y });
  }

  update(dt: number): void {
    for (let i = this.active.length - 1; i >= 0; i--) {
      const item = this.active[i];
      item.age += dt;
      const t = item.age / FLOAT_SECONDS;
      if (t >= 1) {
        item.object.removeFromParent();
        item.object.element.remove();
        this.active.splice(i, 1);
        continue;
      }
      item.object.position.y = item.baseY + t * FLOAT_RISE;
      item.object.element.style.opacity = String(1 - t * t);
    }
  }
}

interface Telegraph {
  mesh: THREE.Mesh<THREE.BufferGeometry, THREE.MeshBasicMaterial>;
  resolvesAt: number;
  warningMs: number;
}

/** 世界首领技能的地面预警。它只解释服务端下发的范围，不参与伤害判定。 */
export class BossTelegraphs {
  private readonly active = new Map<number, Telegraph>();

  constructor(private readonly scene: THREE.Scene) {}

  set(id: number, cast: BossCast | null): void {
    this.remove(id);
    if (!cast) return;
    const geometry = cast.skill === 'slam' ? slamGeometry() : breathGeometry();
    const material = new THREE.MeshBasicMaterial({
      color: cast.skill === 'slam' ? 0xff382a : 0xff8a32,
      transparent: true,
      opacity: .42,
      depthWrite: false,
      side: THREE.DoubleSide,
    });
    const mesh = new THREE.Mesh(geometry, material);
    mesh.position.set(cast.x, .065, cast.z);
    mesh.rotation.y = cast.yaw;
    this.scene.add(mesh);
    this.active.set(id, { mesh, resolvesAt: cast.resolvesAt, warningMs: ANCIENT_DRAGON[cast.skill].warningMs });
  }

  update(serverNow: number): void {
    for (const { mesh, resolvesAt, warningMs } of this.active.values()) {
      const left = Math.max(0, resolvesAt - serverNow);
      mesh.material.opacity = .25 + .28 * (1 - Math.min(1, left / warningMs));
      mesh.visible = Math.floor(left / 110) % 2 === 0 || left > 650;
    }
  }

  remove(id: number): void {
    const telegraph = this.active.get(id);
    if (!telegraph) return;
    telegraph.mesh.removeFromParent();
    telegraph.mesh.geometry.dispose();
    telegraph.mesh.material.dispose();
    this.active.delete(id);
  }

  dispose(): void {
    for (const id of [...this.active.keys()]) this.remove(id);
  }
}

function slamGeometry(): THREE.RingGeometry {
  const geometry = new THREE.RingGeometry(0, ANCIENT_DRAGON.slam.radius, 64);
  geometry.rotateX(-Math.PI / 2);
  return geometry;
}

function breathGeometry(): THREE.BufferGeometry {
  const vertices: number[] = [0, 0, 0];
  const segments = 24;
  const { range, halfAngle } = ANCIENT_DRAGON.breath;
  for (let i = 0; i <= segments; i++) {
    const angle = -halfAngle + (i / segments) * halfAngle * 2;
    vertices.push(Math.sin(angle) * range, 0, Math.cos(angle) * range);
  }
  const indices: number[] = [];
  for (let i = 1; i <= segments; i++) indices.push(0, i, i + 1);
  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute('position', new THREE.Float32BufferAttribute(vertices, 3));
  geometry.setIndex(indices);
  geometry.computeVertexNormals();
  return geometry;
}
