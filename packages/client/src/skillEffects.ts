import * as THREE from 'three';
import { SKILLS, SKILL_IDS, ARMOR_BREAK_MS } from '@mmo/shared';
import type { ActiveEffect, CombatMotion, SkillHitFx, SkillEffectId, WeaponKind } from '@mmo/shared';
import { SkillParticles } from './skillParticles';
import type { EffectTextureLoader, SkillTexture } from './skillParticles';

export interface SkillActor {
  readonly root: THREE.Object3D;
  readonly height: number;
  readonly alive: boolean;
  readonly weaponKind: WeaponKind | undefined;
  skillAnchor(out: THREE.Vector3): void;
}

type VisualEffectId = 'chargedStrike' | 'guard' | 'battleFury' | 'armorBreak' | 'armorBroken' | 'repel';

interface ActorState {
  id: number;
  actor: SkillActor;
  effects: Map<VisualEffectId, number>;
}
interface Burst {
  owner: number;
  actor: SkillActor;
  skill: VisualEffectId;
  hit: boolean;
  at: number;
  duration: number;
  direction: THREE.Vector3;
  emitted: boolean;
  slash: boolean;
}
interface Particle {
  owner: number;
  actor: SkillActor;
  hit: boolean;
  at: number;
  life: number;
  origin: THREE.Vector3;
  velocity: THREE.Vector3;
  size: number;
  rotation: number;
  color: number;
}

const COLORS: Record<VisualEffectId, number> = { chargedStrike: 0xffcc52, guard: 0x58c6ff, battleFury: 0xff6928, armorBreak: 0xf9b15a, armorBroken: 0xd68a60, repel: 0xe9d7ab };
const MAX_BURSTS = 32;
const MAX_PARTICLES = 256;
const UP = new THREE.Vector3(0, 1, 0);

function hasVisualEffect(id: SkillEffectId): id is VisualEffectId {
  return Object.hasOwn(COLORS, id);
}

/** 状态光效使用服务器时钟；短促命中只消费 hit 中的标记，不反推任何战斗状态。 */
export class SkillEffects {
  private readonly trails = new Map<number, { motion: CombatMotion; color: number; next: number; points: { at: number; point: THREE.Vector3 }[] }>();
  private readonly actors = new Map<number, ActorState>();
  private readonly bursts: Burst[] = [];
  private readonly particles: Particle[] = [];
  private readonly freeBursts: Burst[] = [];
  private readonly freeParticles: Particle[] = [];
  private readonly batch: SkillParticles;
  private readonly enhanced = new Set<number>();
  private readonly owners = new Set<number>();
  private readonly candidates: number[] = [];
  private selfId = 0;
  private selectedId = 0;
  private attackerId = 0;
  private low = false;
  private disposed = false;
  private drawnParticles = 0;
  private readonly point = new THREE.Vector3();
  private readonly anchor = new THREE.Vector3();
  private readonly direction = new THREE.Vector3();

  constructor(scene: THREE.Scene, loader?: EffectTextureLoader) {
    this.batch = new SkillParticles(scene, loader);
  }

  track(id: number, actor: SkillActor, effects: readonly ActiveEffect[], now: number): void {
    if (this.disposed) return;
    this.remove(id);
    this.actors.set(id, { id, actor, effects: new Map() });
    this.set(id, effects, now, true);
  }

  set(id: number, effects: readonly ActiveEffect[], now: number, restore = false): void {
    const entry = this.actors.get(id);
    if (!entry || this.disposed) return;
    const previous = entry.effects;
    const next = new Map<VisualEffectId, number>();
    for (const effect of effects) {
      if (!hasVisualEffect(effect.id) || effect.until <= now || !entry.actor.alive) continue;
      next.set(effect.id, effect.until);
      if (!restore && previous.get(effect.id) !== effect.until)
        this.burst(id, entry.actor, effect.id, false, now);
    }
    entry.effects = next;
  }

  motion(id: number, motion: CombatMotion, now: number): void {
    if (this.disposed || !hasVisualEffect(motion.skill) || motion.until <= now || !this.actors.has(id)) return;
    const previous = this.trails.get(id);
    if (previous?.motion.start === motion.start && previous.motion.skill === motion.skill) return;
    this.trails.set(id, { motion, color: COLORS[motion.skill], next: now, points: [] });
  }

  remove(id: number): void {
    this.trails.delete(id);
    const actor = this.actors.get(id)?.actor;
    this.actors.delete(id);
    this.enhanced.delete(id);
    for (let i = this.bursts.length - 1; i >= 0; i--) if (this.bursts[i].owner === id || this.bursts[i].actor === actor)
      this.freeBursts.push(...this.bursts.splice(i, 1));
    for (let i = this.particles.length - 1; i >= 0; i--) if (this.particles[i].owner === id || this.particles[i].actor === actor)
      this.freeParticles.push(...this.particles.splice(i, 1));
  }

  impact(from: number, to: number, attacker: SkillActor | undefined, target: SkillActor, fx: SkillHitFx, now: number): void {
    if (this.disposed || !target.root.parent) return;
    this.direction.copy(attacker?.root.position ?? target.root.position).sub(target.root.position).setY(0);
    if (this.direction.lengthSq() < .001) this.direction.set(0, 0, 1);
    this.direction.normalize();
    // 命中归属不随选中目标改变；攻击者在视野外时才由受击者承接反馈。
    const owner = this.actors.has(from) ? from : to;
    if (fx.chargedStrike) this.burst(owner, target, 'chargedStrike', true, now, this.direction,
      attacker?.weaponKind === 'blade' || attacker?.weaponKind === 'axe');
    if (fx.armorBreak) this.burst(owner, target, 'armorBreak', true, now, this.direction);
    if (fx.repel) this.burst(owner, target, 'repel', true, now, this.direction);
    if (fx.battleFury) this.burst(owner, target, 'battleFury', true, now, this.direction);
    if (fx.guarded) this.burst(to, target, 'guard', true, now, this.direction);
  }

  private priority(id: number): number {
    return id === this.selfId ? 3 : id === this.selectedId ? 2 : id === this.attackerId ? 1 : 0;
  }

  private distance(id: number): number {
    const self = this.actors.get(this.selfId)?.actor.root.position;
    const other = this.actors.get(id)?.actor.root.position;
    return self && other ? self.distanceToSquared(other) : Infinity;
  }

  private compare(a: number, b: number): number {
    return this.priority(b) - this.priority(a) || this.distance(a) - this.distance(b) || a - b;
  }

  private burst(owner: number, actor: SkillActor, skill: VisualEffectId, hit: boolean, now: number, direction = UP, slash = false): void {
    const limit = this.low ? 12 : MAX_BURSTS;
    if (this.bursts.length >= limit) {
      let worst = 0;
      for (let i = 1; i < this.bursts.length; i++)
        if (this.compare(this.bursts[i].owner, this.bursts[worst].owner) >= 0) worst = i;
      if (this.compare(owner, this.bursts[worst].owner) > 0) return;
      this.freeBursts.push(...this.bursts.splice(worst, 1));
    }
    const burst = this.freeBursts.pop() ?? { direction: new THREE.Vector3() } as Burst;
    Object.assign(burst, { owner, actor, skill, hit, at: now, emitted: false, slash,
      duration: hit ? (skill === 'guard' ? 240 : 420) : 480 });
    burst.direction.copy(direction);
    this.bursts.push(burst);
  }

  update(now: number, camera: THREE.Camera, selfId: number, selectedId: number, attackerId: number, low: boolean): void {
    if (this.disposed) return;
    this.selfId = selfId; this.selectedId = selectedId; this.attackerId = attackerId; this.low = low;
    // 一次收集仍有爆闪或余烬的归属。保留角色登记顺序，避免每个角色重复扫描全部粒子。
    const { owners, candidates } = this;
    owners.clear();
    candidates.length = 0;
    for (const burst of this.bursts) owners.add(burst.owner);
    for (const particle of this.particles) owners.add(particle.owner);
    for (const { id, actor, effects } of this.actors.values()) {
      if (effects.size) {
        if (!actor.alive || !actor.root.parent) effects.clear();
        else for (const [skill, until] of effects) if (until <= now) effects.delete(skill);
      }
      if (id === selfId || !(this.trails.has(id) || effects.size || owners.has(id))) continue;
      if (this.priority(id) > 0 || this.distance(id) <= (low ? 24 : 36) ** 2) candidates.push(id);
    }
    candidates.sort((a, b) => this.compare(a, b));
    this.enhanced.clear();
    for (let i = 0; i < Math.min(candidates.length, low ? 4 : 8); i++) this.enhanced.add(candidates[i]);
    this.enhanced.add(selfId);
    this.bursts.sort((a, b) => this.compare(a.owner, b.owner) || b.at - a.at);
    while (this.bursts.length > (low ? 12 : MAX_BURSTS)) this.freeBursts.push(this.bursts.pop()!);
    this.particles.sort((a, b) => this.compare(a.owner, b.owner) || b.at - a.at);
    while (this.particles.length > (low ? 96 : MAX_PARTICLES)) this.freeParticles.push(this.particles.pop()!);

    for (const [id, trail] of this.trails) {
      const entry = this.actors.get(id);
      if (!entry?.actor.alive || !entry.actor.root.parent || now >= trail.motion.until + 250) { this.trails.delete(id); continue; }
      if (!this.enhanced.has(id) && !this.priority(id)) continue;
      if (now < trail.motion.until && now >= trail.next) {
        trail.points.push({ at: now, point: entry.actor.root.position.clone() });
        trail.next = now + (low ? 70 : 35);
      }
      trail.points = trail.points.filter(p => now - p.at < 250).slice(-12);
    }
    this.batch.begin(camera);
    this.drawnParticles = 0;
    for (const [id, trail] of this.trails) {
      if (!this.enhanced.has(id) && !this.priority(id)) continue;
      for (const p of trail.points) {
        const fade = Math.max(0, 1 - (now - p.at) / 250);
        this.point.copy(p.point); this.point.y += .3;
        this.particle('slash_02', this.point, 1.6 * fade, .9 * fade, trail.color, fade * .8, -.6);
      }
      const t = (now - trail.motion.until) / 250;
      if (t >= 0 && t < 1) {
        this.point.set(trail.motion.to.x, .1, trail.motion.to.z);
        this.batch.quad('circle_03', this.point, 1 + t * 2, 1 + t * 2, trail.color, (1 - t) * .7, 0, true);
      }
    }
    for (const { id, actor, effects } of this.actors.values()) {
      if (effects.size) for (const [skill, until] of effects)
        this.aura(actor, skill, until, now, this.enhanced.has(id));
    }
    for (let i = this.bursts.length - 1; i >= 0; i--) {
      const burst = this.bursts[i];
      const age = now - burst.at;
      if (age >= burst.duration || !burst.actor.root.parent || (!burst.hit && !burst.actor.alive)) {
        this.freeBursts.push(...this.bursts.splice(i, 1)); continue;
      }
      if (!this.enhanced.has(burst.owner) && !this.priority(burst.owner)) continue;
      if (!burst.emitted) {
        burst.emitted = true;
        // 后台恢复或加载完成时不补播已经错过的释放火星。
        if (age < 100) this.emit(burst);
      }
      this.drawBurst(burst, Math.max(0, age / burst.duration));
    }
    for (let i = this.particles.length - 1; i >= 0; i--) {
      const particle = this.particles[i];
      const age = (now - particle.at) / 1000;
      if (age >= particle.life || !particle.actor.root.parent || (!particle.hit && !particle.actor.alive)) {
        this.freeParticles.push(...this.particles.splice(i, 1));
      }
    }
    this.particles.sort((a, b) => this.compare(a.owner, b.owner) || b.at - a.at);
    for (const particle of this.particles) {
      if (!this.enhanced.has(particle.owner) && !this.priority(particle.owner)) continue;
      const age = (now - particle.at) / 1000;
      const t = Math.max(0, age / particle.life);
      this.point.copy(particle.origin).addScaledVector(particle.velocity, age);
      this.point.y -= .65 * age * age;
      this.particle('spark_04', this.point, particle.size * (1 - .65 * t), particle.size * 1.7,
        particle.color, (1 - t) ** 2, particle.rotation + age);
    }
    this.batch.end();
  }

  private particle(texture: SkillTexture, at: THREE.Vector3, width: number, height: number,
    color: number, opacity: number, rotation = 0): void {
    if (this.drawnParticles >= (this.low ? 96 : MAX_PARTICLES)) return;
    this.drawnParticles++;
    this.batch.quad(texture, at, width, height, color, opacity, rotation);
  }

  private aura(actor: SkillActor, skill: VisualEffectId, until: number, now: number, full: boolean): void {
    const time = now / 1000;
    const fade = Math.min(1, (until - now) / 250, Math.max(0, (now - until + (skill === 'armorBroken' ? ARMOR_BREAK_MS : SKILLS[skill].durationMs)) / 150));
    const pulse = .75 + .25 * Math.sin(time * (skill === 'battleFury' ? 7 : 4));
    const color = COLORS[skill];
    const layer = (skill === 'armorBroken' ? SKILL_IDS.length : SKILL_IDS.indexOf(skill));
    // 地面法阵标出水平位置，武器与身体上的光效跟随腾空的模型。
    this.point.copy(actor.root.position).setY(.055 + layer * .018);
    const size = (skill === 'guard' ? 1.95 : skill === 'battleFury' ? 1.55 : 1.2) * Math.max(.8, actor.height / 1.8);
    this.batch.quad(skill === 'guard' && full ? 'magic_02' : 'circle_03', this.point, size, size, color,
      fade * (full ? .55 : .28), time * (skill === 'guard' ? -.35 : .4), true);
    if (!full) return;
    if (skill === 'chargedStrike' || skill === 'armorBreak') {
      actor.skillAnchor(this.anchor);
      this.batch.quad('light_01', this.anchor, .72, .72, color, fade * pulse * .85, -time);
      for (let i = 0; i < (this.low ? 2 : 5); i++) {
        const angle = time * 3 + i * Math.PI * 2 / 5;
        this.point.copy(this.anchor);
        this.point.x += Math.sin(angle) * .23; this.point.y += Math.cos(angle * 1.3) * .15; this.point.z += Math.cos(angle) * .23;
        this.particle('spark_04', this.point, .12, .2, 0xffe8a6, fade * .85, angle);
      }
    } else if (skill === 'guard') {
      this.point.copy(actor.root.position); this.point.y += actor.height * .55;
      this.batch.quad('circle_03', this.point, actor.height * 1.05, actor.height * 1.35, color,
        fade * pulse * (this.low ? .25 : .38));
      // 两道相对旋转的弧光勾勒护盾，中心保持透明，避免遮住身体。
      for (let i = 0; i < (this.low ? 1 : 2); i++) {
        const angle = time * .65 + i * Math.PI;
        this.direction.set(Math.sin(angle), 0, Math.cos(angle));
        this.point.copy(actor.root.position).addScaledVector(this.direction, .48);
        this.point.y += actor.height * .52;
        this.batch.quad('slash_02', this.point, actor.height * .95, actor.height * 1.15, color,
          fade * (.4 + pulse * .2), i ? Math.PI : 0, false, this.direction);
      }
    } else if (skill === 'battleFury') {
      actor.skillAnchor(this.anchor);
      this.batch.quad('light_01', this.anchor, .55, .7, color, fade * pulse * .6);
      for (let i = 0; i < (this.low ? 2 : 5); i++) {
        const phase = (time * .85 + i / 5) % 1;
        const angle = i * 2.4 + time * .45;
        this.point.copy(actor.root.position);
        this.point.x += Math.sin(angle) * .43; this.point.z += Math.cos(angle) * .43;
        this.point.y += actor.height * (.27 + phase * .65);
        this.particle('flame_05', this.point, .5 * (1 - phase) + .4, .9 + phase * .45, color,
          fade * Math.sin(phase * Math.PI) * .9, Math.sin(angle) * .2);
      }
    } else if (skill === 'armorBroken') {
      this.point.copy(actor.root.position); this.point.y += actor.height * .6;
      this.batch.quad('slash_02', this.point, 1.1, 1.3, color, fade * pulse * .55, -.6);
      this.batch.quad('slash_02', this.point, 1.1, 1.3, color, fade * pulse * .55, .6);
    } else {
      this.point.copy(actor.root.position).setY(.2);
      this.batch.quad('circle_03', this.point, size * 1.25, size * 1.25, color, fade * .5, time, true);
    }
  }

  private drawBurst(burst: Burst, t: number): void {
    const { actor, skill, hit, direction } = burst;
    const color = COLORS[skill];
    const fade = 1 - t * t;
    const expand = 1 - (1 - t) ** 3;
    this.point.copy(actor.root.position);
    if (hit) {
      this.point.y += actor.height * .58;
      this.point.addScaledVector(direction, .25);
      if (skill === 'armorBreak' || skill === 'repel') {
        const size = skill === 'repel' ? 3.2 : 2.5;
        for (let i = 0; i < (this.low ? 1 : 2); i++) this.batch.quad('slash_02', this.point,
          size * (.5 + expand), size * (.5 + expand), color, fade * .9, (i ? .65 : -.65), false, direction);
        this.batch.quad('light_01', this.point, 1.2 + expand, 1.2 + expand, 0xffedc5, fade * .7);
        this.point.y = .15;
        this.batch.quad('circle_03', this.point, 1 + expand * 3.5, 1 + expand * 3.5, color, fade * .8, 0, true);
      } else if (skill === 'guard') {
        this.batch.quad('magic_02', this.point, .65 + expand * .7, .65 + expand * .7, color, fade * .9, t);
        this.batch.quad('circle_03', this.point, .4 + expand, .4 + expand, color, fade * .7);
      } else {
        this.batch.quad('light_01', this.point, .5 + expand * 1.15, .5 + expand * 1.15, color, fade * .9, t * 2);
        this.batch.quad('circle_03', this.point, .4 + expand * 1.2, .4 + expand * 1.2, color, fade * .65);
        if (burst.slash) this.batch.quad('slash_02', this.point, 2.1, 2.1, 0xffeaa8, fade, -.65 + expand * .9);
      }
    } else {
      this.point.y = .07;
      const size = .7 + expand * 1.9;
      this.batch.quad('circle_03', this.point, size, size, color, fade * .85, 0, true);
      if (skill === 'guard') this.batch.quad('magic_02', this.point, size * .85, size * .85, color, fade * .8, t, true);
      this.point.y += actor.root.position.y + actor.height * (skill === 'battleFury' ? .4 + t * .35 : .45);
      this.batch.quad(skill === 'battleFury' ? 'flame_05' : 'light_01', this.point,
        .7 + expand * .8, skill === 'battleFury' ? actor.height * (1 + t) : 1 + expand * .6, color, fade * .8);
    }
  }

  private emit(burst: Burst): void {
    const limit = this.low ? 96 : MAX_PARTICLES;
    const count = this.low ? 5 : burst.skill === 'battleFury' ? 18 : 14;
    for (let i = 0; i < count; i++) {
      if (this.particles.length >= limit) {
        let worst = 0;
        for (let j = 1; j < this.particles.length; j++)
          if (this.compare(this.particles[j].owner, this.particles[worst].owner) > 0) worst = j;
        if (this.compare(burst.owner, this.particles[worst].owner) > 0) break;
        this.freeParticles.push(...this.particles.splice(worst, 1));
      }
      const particle = this.freeParticles.pop() ?? { origin: new THREE.Vector3(), velocity: new THREE.Vector3() } as Particle;
      const angle = i * 2.4 + burst.at * .001;
      const speed = .65 + (i % 4) * .35;
      Object.assign(particle, { owner: burst.owner, actor: burst.actor, hit: burst.hit, at: burst.at,
        life: .28 + (i % 5) * .065, size: .08 + (i % 3) * .025, rotation: angle, color: COLORS[burst.skill] });
      particle.origin.copy(burst.actor.root.position);
      particle.origin.y += burst.actor.height * (burst.hit ? .58 : .35);
      if (burst.hit) particle.origin.addScaledVector(burst.direction, .3);
      particle.velocity.set(Math.sin(angle) * speed, .7 + (i % 3) * .45, Math.cos(angle) * speed);
      this.particles.push(particle);
    }
  }

  get stats(): { actors: number; enhanced: number; bursts: number; particles: number; quads: number; drawCalls: number } {
    return { actors: this.actors.size, enhanced: Math.max(0, this.enhanced.size - 1), bursts: this.bursts.length,
      particles: this.drawnParticles, ...this.batch.stats };
  }

  dispose(): void {
    this.disposed = true;
    this.drawnParticles = 0;
    this.owners.clear();
    this.candidates.length = 0;
    this.trails.clear(); this.actors.clear(); this.enhanced.clear(); this.bursts.length = this.particles.length = 0;
    this.freeBursts.length = this.freeParticles.length = 0;
    this.batch.dispose();
  }
}
