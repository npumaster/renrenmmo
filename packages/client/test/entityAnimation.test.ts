import { readFileSync } from 'node:fs';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import * as THREE from 'three';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import { defaultAppearance, JUMP_AIRBORNE_FROM_MS, JUMP_AIRBORNE_UNTIL_MS, JUMP_HEIGHT, MONSTERS, MONSTER_AMBIENT, SKILLS } from '@mmo/shared';
import { creatureLook } from '../src/creatureLooks';
import { CharacterAssets, EntityView } from '../src/entities';
import { BowEffects } from '../src/bowEffects';
import { KeyboardMovement } from '../src/keyboardMovement';
import runGaits from '../src/runGaits.json';
import manifest from '../combat-manifest.json';

class ElementStub {
  style = {}; classList = { toggle() {} }; parentNode = null;
  ownerDocument = { defaultView: { Element: ElementStub } };
  setAttribute() {} append() {} appendChild() {} remove() {}
}
const views: EntityView[] = [];
beforeEach(() => vi.stubGlobal('document', { createElement: () => new ElementStub(), createTextNode: (data: string) => ({ data }) }));
afterEach(() => {
  for (const view of views.splice(0)) view.dispose();
  vi.restoreAllMocks(); vi.unstubAllGlobals();
});

function fixture(creature = false, skeleton?: THREE.Object3D) {
  const scene = new THREE.Group(), spine = new THREE.Bone(), arm = new THREE.Bone(), leg = new THREE.Bone();
  spine.name = 'spine_01'; arm.name = 'arm'; leg.name = 'leg';
  if (skeleton) {
    const body = skeleton.clone();
    for (const name of ['StaffSocket', 'MagicHand_L', 'AxeSocket']) body.getObjectByName(name)?.removeFromParent();
    body.getObjectByName('spine_01')!.add(arm);
    body.getObjectByName('hand_r')!.add(Object.assign(new THREE.Group(), { name: 'Weapon_R' }));
    scene.add(body, leg);
  } else {
    spine.add(arm);
    scene.add(spine, leg);
  }
  // 绑定姿势为 0，站姿为 1，单次动作为 2；若混入绑定姿势，实际骨骼角度会掉到 1 以下。
  const poses: Record<string, number> = creature ? { Idle: 1, Move: 1.5, Walk: 1.5, Attack: 2, Hit: 2, Cast: 2, Death: .25 } : {
    Idle_Loop: 1, Jog_Fwd_Loop: 1.5, Jog_Fwd_LeanL_Loop: 1.5, Jog_Fwd_LeanR_Loop: 1.5,
    Jog_Bwd_Loop: 1.5, Jog_Left_Loop: 1.5, Jog_Right_Loop: 1.5, Idle_Talking_Loop: 1,
    Idle_LookAround_Loop: 2, Idle_Tired_Loop: 2, Drink: 2,
    Punch_Jab: 2, Punch_Cross: 2, Sword_Attack: 2, Sword_Idle: 1,
    Hit_Chest: 2, Hit_Head: 2, Hit_Shoulder_L: 2, Hit_Shoulder_R: 2, Hit_Stomach: 2,
    Pistol_Idle_Loop: 1, Pistol_Aim_Down: 1, Pistol_Aim_Neutral: 1, Pistol_Aim_Up: 1,
    Pistol_Shoot: 2, Pistol_Reload: 2,
    GroundSit_Enter: 2, GroundSit_Idle_Loop: 2, GroundSit_Exit: 2, Interact: 2,
    Roll: 2, Kick: 2, Jump_Start: 1.3, Jump_Loop: 2, Jump_Land: 1.2,
    Death01: .25, Death02: .25,
  };
  const animations = Object.entries(poses).map(([name, value]) => {
    // 真实 Roll 的最后一段已经站直，保留这一段用于验证动作和位移的收尾时机。
    const times = name === 'Roll' ? [0, .6, .85, 1] : [0, 1];
    const values = name === 'Roll' ? [2, 2, 1.1, 1.1] : [value, value];
    return new THREE.AnimationClip(name, 1, [
      new THREE.NumberKeyframeTrack('arm.rotation[z]', times, values),
      new THREE.NumberKeyframeTrack('leg.rotation[z]', times, values),
    ]);
  });
  const model = { scene, animations, height: 1.8 }, assets = new CharacterAssets();
  vi.spyOn(assets, 'cached').mockReturnValue({ model, hair: null, anchor: 'male' });
  vi.spyOn(assets, 'cachedCreature').mockReturnValue(model);
  const item = { source: new THREE.Group(), object: new THREE.Group(), height: 1 };
  const view = new EntityView({
    id: 7, kind: creature ? 'monster' : 'player', name: '动作衔接验证', hp: 100, maxHp: 100,
    appearance: defaultAppearance('male'), ...(creature ? { monsterKind: 'slime' as const } : {}),
  }, !creature, assets, { sword: item, bow_1: item, bow_2: item, pistol_1: item, mage_staff_1: item, axe_3: item, shield_1: item, potion: item });
  views.push(view);
  const bone = view.root.getObjectByName('arm')!;
  const shownLeg = view.root.getObjectByName('leg')!;
  const current = () => (Reflect.get(view, 'current') as THREE.AnimationAction).getClip().name;
  function advance(seconds: number, dt = 1 / 60, minimum = 1) {
    const seen = new Set<string>();
    for (let frame = 0; frame < Math.ceil(seconds / dt); frame++) {
      view.update(dt);
      seen.add(current());
      expect(bone.rotation.z, `${current()} 第 ${frame} 帧`).toBeGreaterThanOrEqual(minimum - 1e-6);
    }
    return seen;
  }
  return { view, assets, bone, leg: shownLeg, current, advance };
}

describe('地面怪物按实际步幅行进', () => {
  async function creature(kind: 'wolf' | 'bull' | 'mushroom' | 'demon' | 'slime', level: number) {
    const look = creatureLook(kind, level);
    const bytes = readFileSync(new URL(`../public/models/monster_${look.model ?? kind}.glb`, import.meta.url));
    const { scene, animations } = await new GLTFLoader().register(parser => {
      parser.loadTextureImage = async () => new THREE.Texture();
      return { name: 'test-texture' };
    }).parseAsync(Uint8Array.from(bytes).buffer, '');
    const assets = new CharacterAssets();
    vi.spyOn(assets, 'cachedCreature').mockReturnValue({ scene, animations, height: 1 });
    const view = new EntityView({ id: 3, kind: 'monster', monsterKind: kind, level, name: '步态', hp: 1, maxHp: 1 },
      false, assets, {});
    views.push(view);
    view.place(0, 0);
    return view;
  }

  it.each([
    ['wolf', 1], ['wolf', 3], ['bull', 10], ['bull', 12], ['mushroom', 9], ['demon', 19], ['demon', 28],
  ] as const)('%s %i 级实物：行进一个周期的距离与支撑脚后划匹配', async (kind, level) => {
    const view = await creature(kind, level);
    const names = kind === 'bull' || kind === 'wolf' ? ['FFL', 'FFR', 'FFBL', 'FFBR'] : ['FootL', 'FootR'];
    const feet = names.map(name => view.root.getObjectByName(name)!);
    const scale = creatureLook(kind, level).scale;
    for (const walk of [true, false]) {
      const speed = MONSTERS[kind].speed * (walk ? MONSTER_AMBIENT[kind].speed : 1);
      view.setPose(0, view.root.position.z, false);
      view.update(.2);
      view.setPose(0, view.root.position.z + speed / 60, true);
      view.update(1 / 60);
      const action = view['current']!;
      expect(action.getClip().name).toBe(walk ? 'Walk' : 'Move');
      const period = action.getClip().duration / action.getEffectiveTimeScale();
      // 用真实骨骼独立反推每循环的最佳行程，不让步幅表与模型一起失配。
      const n = 120, mixer = view['mixer']!;
      mixer.stopAllAction();
      action.reset().setEffectiveTimeScale(1).play();
      const frames = Array.from({ length: n }, (_, i) => {
        mixer.setTime(i * action.getClip().duration / n);
        view.root.updateMatrixWorld(true);
        return feet.map(foot => foot.getWorldPosition(new THREE.Vector3()));
      });
      let sum = 0, squared = 0;
      for (let k = 0; k < feet.length; k++) {
        const floor = Math.min(...frames.map(f => f[k]!.y));
        for (let i = 0; i < n; i++) {
          const v = (frames[(i+n-1)%n]![k]!.z - frames[(i+1)%n]![k]!.z) * n / 2;
          if (frames[i]![k]!.y - floor < .022 * scale && v > .08 * scale) {
            sum += v;
            squared += v * v;
          }
        }
      }
      expect(sum).toBeGreaterThan(0);
      expect(Math.abs(speed * period - squared / sum)).toBeLessThan(.025);
    }
  });

  it('停包时不踏步，起跑和减速按支撑脚接续，重新放置不快进', async () => {
    const view = await creature('bull', 10);
    const step = (speed: number, dt: number) => {
      view.setPose(0, view.root.position.z + speed * dt, true);
      view.update(dt);
      const a = view['current']!;
      return a.time / a.getClip().duration;
    };
    const walk = step(1.92, .15);
    expect(step(0, .1)).toBeCloseTo(walk);
    const run = step(3.2, .1);
    expect(view['current']).toBe(view['run']);
    expect(run).toBeCloseTo((walk + .38 + .32 / (2.13 * .95)) % 1);
    expect(step(1.92, .1)).toBeCloseTo((run + 1 - .38 + .192 / (1.39 * .95)) % 1);
    expect(view['current']).toBe(view['walk']);
    view.setPose(0, view.root.position.z - .01, false);
    view.update(.2);
    expect(view.root.rotation.y).toBeCloseTo(0);
    view.place(0, 200);
    expect(step(3.2, .01)).toBeCloseTo(.032 / (2.13 * .95));
    expect(view['current']).toBe(view['run']);
  });

  it.each([['slime', 5], ['mushroom', 8]] as const)('%s 弹跳缓冲只作用于移动模型，停步后归零', async (kind, level) => {
    const view = await creature(kind, level);
    view.setPose(0, .32, true);
    view.update(.16);
    expect(view['model']!.position.z).toBeLessThan(-.02);
    expect(view.root.position.z).toBe(.32);
    view.setPose(0, .32, false);
    view.update(.2);
    expect(Math.abs(view['model']!.position.z)).toBe(0);
  });
});

describe('角色单次动作衔接', () => {
  it('持弓起手时重复同步装备不打断，相同武器类型换弓、死亡和复位会取消待发的箭', () => {
    const { view } = fixture();
    const bows = new BowEffects();
    const draw = () => {
      view.performTechnique('attack', 0, 10);
      return bows.fire(7, view, 0, undefined, { x: 0, z: 1 });
    };
    view.setEquipment({ mainHand: 'bow_1' });
    const first = draw();
    view.setEquipment({ mainHand: 'bow_1' });
    expect(first?.cancelled).toBe(false);
    view.setEquipment({ mainHand: 'bow_2' });
    expect(first?.cancelled).toBe(true);
    const second = draw();
    view.setDead(true);
    expect(second?.cancelled).toBe(true);
    expect(draw()).toBeUndefined();
    view.setDead(false);
    const third = draw();
    view.place(10, 20);
    expect(third?.cancelled).toBe(true);
  });

  it.each([[2, .933], [3, 1.133]])('慢帧下远端玩家 %i 的倒地动作追上音频时钟，保留触地帧', (id, contact) => {
    let now = 0;
    vi.spyOn(performance, 'now').mockImplementation(() => now);
    const { assets } = fixture();
    const view = new EntityView({ id, kind: 'player', name: '远端测试', hp: 1, maxHp: 1 }, false, assets, {});
    views.push(view);
    view.installPendingOutfit();
    // 测试用的定姿动作默认只有一秒，按真实倒地动作留出收尾时间。
    const action = view['death']!;
    action.getClip().duration = 2.4;
    view.setDead(true);
    expect(view.deathContactTime).toBe(contact);
    now = 750; view.update(.1);
    expect(action.time).toBeCloseTo(.75);
    now = 1600; view.update(.1);
    expect(action.time).toBeCloseTo(contact);
    now = 1700; view.update(.1);
    expect(action.time).toBeCloseTo(1.7);
    view.setDead(false);
    view.setDead(true, true);
    expect(action.time).toBe(2.4);
  });

  it('松开 W 后坐标向后补差，角色保持前进朝向，站定仍可面向选中目标', () => {
    const { view } = fixture(), keys = new KeyboardMovement();
    keys.press('KeyW');
    const d = keys.direction(45)!;
    for (let i = 1; i <= 30; i++) {
      view.setPose(d.x * i / 10, d.z * i / 10, true);
      view.update(1/60);
    }
    const expected = Math.atan2(d.x, d.z);
    // 迟到快照导致沿原路回拉，仍在移动也不应触发掉头。
    view.setPose(d.x * 2.4, d.z * 2.4, true, undefined, undefined, true);
    view.update(.25);
    expect(view.root.rotation.y).toBeCloseTo(expected, 3);
    for (const back of [.00187, .01, .1, .2]) {
      view.setPose(d.x * (3 - back), d.z * (3 - back), false);
      view.update(.25);
      expect(view.root.rotation.y).toBeCloseTo(expected, 3);
    }
    view.setPose(d.x * 2.8, d.z * 2.8, false, undefined, 0);
    view.update(.5);
    expect(view.root.rotation.y).toBeCloseTo(0);
  });

  it('携带物资和减速时按移动距离放慢步频，松键后停止脚步声', () => {
    const { view } = fixture();
    view.setPose(0, .1, true); view.update(1/60);
    const period = view.stepSeconds!;
    expect(period).toBeCloseTo(.5 / runGaits.male.adult.forward);
    view.setPose(0, .185, true); view.update(1/60);
    expect(view.stepSeconds).toBeCloseTo(period / .85);
    view.setPose(0, .185, false); view.update(1/60);
    expect(view.stepSeconds).toBeUndefined();
  });

  it('锁敌时斜跑跨过 45° 分界的小幅波动不会反复切换动作', () => {
    const { view, current } = fixture();
    let x = 0, z = 0;
    const step = (degrees: number) => {
      const angle = degrees * Math.PI / 180;
      view.setPose(x += .1 * Math.sin(angle), z += .1 * Math.cos(angle), true, undefined, 0);
      view.update(1/60);
      return current();
    };
    expect(step(40)).toBe('Jog_Fwd_Loop');
    expect(step(47)).toBe('Jog_Fwd_Loop');
    expect(step(55)).toBe('Jog_Left_Loop');
    expect(step(44)).toBe('Jog_Left_Loop');
    expect(step(33)).toBe('Jog_Fwd_Loop');
  });

  it('锁敌斜跑补足基础动作剩余的角度，换向平滑，停步、校正和攻击不扭动上身', () => {
    const pelvis = Object.assign(new THREE.Bone(), { name: 'pelvis' });
    const spine = Object.assign(new THREE.Bone(), { name: 'spine_01' });
    spine.add(Object.assign(new THREE.Bone(), { name: 'hand_r' }));
    pelvis.add(spine);
    const { view, advance, current } = fixture(false, pelvis);
    const yaw = (bone: string) => {
      const q = view.root.getObjectByName(bone)!.getWorldQuaternion(new THREE.Quaternion());
      return new THREE.Euler().setFromQuaternion(q).y;
    };
    view.setPose(.1, .1, true, undefined, 0);
    advance(.2);
    expect(yaw('pelvis')).toBeCloseTo(Math.PI / 4);
    expect(yaw('spine_01')).toBeCloseTo(0);
    view.setPose(-.1, -.1, true, undefined, 0, true);
    advance(.2);
    expect(yaw('pelvis')).toBeCloseTo(Math.PI / 4);
    view.setPose(0, -.05, true, undefined, 0);
    advance(1 / 60);
    expect(current()).toBe('Jog_Left_Loop');
    expect(yaw('pelvis')).toBeGreaterThan(0);
    advance(.2);
    expect(yaw('pelvis')).toBeCloseTo(-Math.atan(.5));
    view.attack(0, 1);
    advance(.2);
    expect(yaw('spine_01')).toBeCloseTo(0);
    expect(yaw('pelvis')).toBeCloseTo(-Math.atan(.5));
    view.setPose(0, -.05, false, undefined, 0);
    advance(.2);
    expect(yaw('pelvis')).toBeCloseTo(0);
  });

  it('锁定敌人时依据移动方向选择侧跑和倒跑，面朝敌人', () => {
    const { view, current } = fixture();
    view.setPose(0, 0, true, undefined, 0);
    view.setPose(1, 0, true, undefined, 0);
    expect(current()).toBe('Jog_Left_Loop');
    view.setPose(0, 0, true, undefined, 0);
    expect(current()).toBe('Jog_Right_Loop');
    view.setPose(0, -1, true, undefined, 0);
    expect(current()).toBe('Jog_Bwd_Loop');
    view.update(.5);
    expect(view.root.rotation.y).toBeCloseTo(0);
  });

  it('锁定屏幕前方目标时 A 向角色左侧跑、D 向角色右侧跑', () => {
    const facing = -3 * Math.PI / 4;
    for (const [key, clip] of [['KeyA', 'Jog_Left_Loop'], ['KeyD', 'Jog_Right_Loop']] as const) {
      const keyboard = new KeyboardMovement();
      keyboard.press(key);
      const direction = keyboard.direction(45)!;
      const { view, current } = fixture();
      view.setPose(0, 0, false, undefined, facing);
      view.setPose(direction.x, direction.z, true, undefined, facing);
      expect(current()).toBe(clip);
    }
  });

  it('跑动时腿继续侧跑，上身挥击；松键后从同一攻击进度接回全身动作', () => {
    const { view, bone, leg, current, advance } = fixture();
    view.setEquipment({ mainHand: 'sword' });
    view.setPose(0, 0, true, undefined, 0);
    view.setPose(1, 0, true, undefined, 0);
    expect(view.attack(1, 5)).toBe(true);
    expect(current()).toBe('Jog_Left_Loop_lower');
    expect((Reflect.get(view, 'overlay') as THREE.AnimationAction).getClip().name).toBe('Sword_Attack_upper');
    advance(.3);
    expect(bone.rotation.z).toBeCloseTo(2);
    expect(leg.rotation.z).toBeCloseTo(1.5);
    view.setPose(1, 0, false, undefined, 0);
    expect(current()).toBe('Sword_Attack');
    advance(.25);
    expect(bone.rotation.z).toBeCloseTo(2);
    advance(2);
    expect(bone.rotation.z).toBeGreaterThanOrEqual(1);
  });

  it('手枪在跑动中射击和换弹，上身动作与跑步腿部同时播放', () => {
    const { view, bone, leg, current, advance } = fixture();
    view.setEquipment({ mainHand: 'pistol_1' });
    view.setPose(0, 0, true, undefined, 0);
    view.setPose(1, 0, true, undefined, 0);
    view.shoot(1, 5, 1.8, 800);
    expect(current()).toBe('Jog_Left_Loop_lower');
    expect((Reflect.get(view, 'overlay') as THREE.AnimationAction).getClip().name).toBe('Pistol_Shoot_upper');
    advance(.3);
    expect(bone.rotation.z).toBeCloseTo(2);
    expect(leg.rotation.z).toBeCloseTo(1.5);
    view.setReload(2000, 0);
    expect((Reflect.get(view, 'overlay') as THREE.AnimationAction).getClip().name).toBe('Pistol_Reload_upper');
    advance(.3);
    expect(bone.rotation.z).toBeCloseTo(2);
    expect(leg.rotation.z).toBeCloseTo(1.5);
    view.setReload(null, 2000);
    advance(.3);
    expect(current()).toBe('Jog_Left_Loop');
  });
  it('跑动改向时短暂侧倾，身体跟上后回到普通跑步', () => {
    const { view, current } = fixture();
    view.setPose(0, 0, true);
    expect(current()).toBe('Jog_Fwd_Loop');
    view.setPose(1, 0, true);
    expect(current()).toBe('Jog_Fwd_LeanR_Loop');
    view.update(.2);
    view.setPose(2, 0, true);
    expect(current()).toBe('Jog_Fwd_Loop');
  });

  it.each(['确认', '拒绝', '超时'])('已开始播放落地动作，700 毫秒后收到跳跃%s', result => {
    let now = 1000;
    vi.spyOn(performance, 'now').mockImplementation(() => now);
    const { view, leg } = fixture();
    const steps = vi.fn();
    for (const suffix of ['l', 'r']) {
      const ankle = new THREE.Bone(), toe = new THREE.Bone();
      ankle.name = 'foot_' + suffix; toe.name = 'ball_' + suffix;
      ankle.position.x = suffix === 'l' ? .09 : -.09;
      toe.position.z = .12;
      ankle.add(toe); leg.parent!.add(ankle);
    }
    view.startJumpPrediction(now);
    for (let elapsed = 0; elapsed <= 1500; elapsed += 25) {
      now = 1000 + elapsed;
      if (elapsed === 700) {
        if (result === '确认') view.setCombatPose('jump', 1800, 800, { x: 0, z: 6, at: 1800 });
        if (result === '拒绝') view.cancelJumpPrediction();
      }
      view.setPose(0, Math.min(6, elapsed * 6/800), false);
      view.update(.025);
      view.sampleFeet(now, steps);
      if (elapsed < 800) expect(steps).not.toHaveBeenCalled();
    }
    expect(steps).toHaveBeenCalledTimes(result === '确认' ? 2 : 0);
  });

  it('按键当帧起跳，网络确认不重播已经进行的腾空动作', () => {
    let now = 1000;
    vi.spyOn(performance, 'now').mockImplementation(() => now);
    const { view, current } = fixture();
    view.startJumpPrediction(now);
    expect(current()).toBe('Jump_Start');
    for (let i = 0; i < 20; i++) { now += 16; view.update(.016); }
    expect(current()).toBe('Jump_Loop');
    expect(view.root.position.y).toBeGreaterThan(0);
    const action = Reflect.get(view, 'current') as THREE.AnimationAction;
    const time = action.time;
    view.setCombatPose('jump', now + 710, 800);
    expect(current()).toBe('Jump_Loop');
    expect(action.time).toBe(time);
    now = 1000 + (JUMP_AIRBORNE_FROM_MS + JUMP_AIRBORNE_UNTIL_MS) / 2; view.update(.016);
    expect(current()).toBe('Jump_Loop');
    expect(view.root.position.y).toBeCloseTo(JUMP_HEIGHT);
  });

  it('跑步当帧接翻滚，确认后保留动画进度，结束时快速接回跑步', () => {
    let now = 1000;
    vi.spyOn(performance, 'now').mockImplementation(() => now);
    const { view, current } = fixture();
    view.setPose(0, 0, true);
    view.startDodgePrediction(now);
    expect(current()).toBe('Roll');
    const roll = Reflect.get(view, 'current') as THREE.AnimationAction;
    now += 40; view.update(.04);
    expect(roll.getEffectiveWeight()).toBeCloseTo(.5);
    now += 100; view.update(.1);
    const played = roll.time;
    view.setCombatPose('dodge', 1600, SKILLS.dodge.durationMs);
    expect(current()).toBe('Roll');
    expect(roll.time).toBe(played);
    expect(roll.getEffectiveTimeScale()).toBeLessThan(roll.getClip().duration / (SKILLS.dodge.durationMs / 1000));
    now = 1600; view.update(0);
    expect(current()).toBe('Jog_Fwd_Loop');
    const run = Reflect.get(view, 'current') as THREE.AnimationAction;
    now += 20; view.update(.02);
    expect(run.getEffectiveWeight()).toBeCloseTo(.5);
    now += 20; view.update(.02);
    expect(run.getEffectiveWeight()).toBeCloseTo(1);
  });

  it('翻滚结束的停步帧不插入待机，下一帧直接衔接跑步', () => {
    let now = 1000;
    vi.spyOn(performance, 'now').mockImplementation(() => now);
    const { view, current } = fixture();
    view.setPose(0, 0, true);
    view.startDodgePrediction(now);
    view.setCombatPose('dodge', now + SKILLS.dodge.durationMs, SKILLS.dodge.durationMs);

    now += SKILLS.dodge.durationMs;
    view.setPose(3, 0, false);
    view.update(0);
    expect(current()).toBe('Roll');

    now += 16;
    view.setPose(3.096, 0, true);
    view.update(.016);
    expect(['Jog_Fwd_Loop', 'Jog_Fwd_LeanL_Loop', 'Jog_Fwd_LeanR_Loop']).toContain(current());
    const run = Reflect.get(view, 'current') as THREE.AnimationAction;
    expect(run.getEffectiveWeight()).toBeCloseTo(.4);
    now += 24;
    view.update(.024);
    expect(run.getEffectiveWeight()).toBeCloseTo(1);
  });

  it('翻滚后没有继续移动时，短暂收尾后恢复待机', () => {
    let now = 1000;
    vi.spyOn(performance, 'now').mockImplementation(() => now);
    const { view, current } = fixture();
    view.setPose(0, 0, true);
    view.startDodgePrediction(now);
    view.setCombatPose('dodge', now + SKILLS.dodge.durationMs, SKILLS.dodge.durationMs);

    now += SKILLS.dodge.durationMs;
    view.setPose(3, 0, false);
    view.update(0);
    expect(current()).toBe('Roll');
    now += 40;
    view.update(.04);
    expect(current()).toBe('Idle_Loop');
  });

  it('翻滚在位移末段才站直，结束时可以切回跑步', () => {
    let now = 1000;
    vi.spyOn(performance, 'now').mockImplementation(() => now);
    const { view, bone, current } = fixture();
    view.setPose(0, 0, true);
    view.startDodgePrediction(now);
    now += SKILLS.dodge.durationMs * .8;
    view.update(SKILLS.dodge.durationMs * .8 / 1000);
    expect(current()).toBe('Roll');
    expect(bone.rotation.z).toBeGreaterThan(1.5);
    view.setCombatPose('dodge', 1000 + SKILLS.dodge.durationMs, SKILLS.dodge.durationMs);
    now = 1000 + SKILLS.dodge.durationMs - 10;
    view.update(.08);
    expect(bone.rotation.z).toBeLessThan(1.4);
    now += 10;
    view.update(.01);
    expect(current()).toBe('Jog_Fwd_Loop');
  });

  it('被拒绝的翻滚当帧接回跑步', () => {
    vi.spyOn(performance, 'now').mockReturnValue(1000);
    const { view, current } = fixture();
    view.setPose(0, 0, true);
    view.startDodgePrediction(1000);
    expect(current()).toBe('Roll');
    view.cancelDodgePrediction();
    expect(current()).toBe('Jog_Fwd_Loop');
  });

  it('被拒绝的起跳回到跑步，超时后的确认不会让角色二次起跳', () => {
    let now = 1000;
    vi.spyOn(performance, 'now').mockImplementation(() => now);
    const { view, current } = fixture();
    view.setPose(1, 0, true);
    view.startJumpPrediction(now); view.cancelJumpPrediction();
    expect(current()).toBe('Jog_Fwd_LeanR_Loop');
    view.startJumpPrediction(now);
    now = 2201; view.update(.016);
    expect(current()).toBe('Jog_Fwd_LeanR_Loop');
    expect(view.root.position.y).toBe(0);
    view.setCombatPose('jump', now + 600, SKILLS.jump.durationMs);
    expect(current()).toBe('Jog_Fwd_LeanR_Loop');
  });

  it('起跳、腾空和落地按权威时间升降，水平快照不能把角色压回地面', () => {
    let now = 1000;
    vi.spyOn(performance, 'now').mockImplementation(() => now);
    const { view, bone, current } = fixture();
    const feet = new THREE.Vector3();
    view.setCombatPose('jump', 1800, 800);
    const air = JUMP_AIRBORNE_UNTIL_MS - JUMP_AIRBORNE_FROM_MS;
    for (const [ms, lift, clip] of [
      [0, 0, 'Jump_Start'], [JUMP_AIRBORNE_FROM_MS - 1, 0, 'Jump_Start'],
      [JUMP_AIRBORNE_FROM_MS, 0, 'Jump_Loop'],
      [JUMP_AIRBORNE_FROM_MS + air / 4, JUMP_HEIGHT * .75, 'Jump_Loop'],
      [JUMP_AIRBORNE_FROM_MS + air / 2, JUMP_HEIGHT, 'Jump_Loop'],
      [JUMP_AIRBORNE_FROM_MS + air * .75, JUMP_HEIGHT * .75, 'Jump_Loop'],
      [JUMP_AIRBORNE_UNTIL_MS, 0, 'Jump_Land'], [799, 0, 'Jump_Land'], [800, 0, 'run'],
    ] as const) {
      now = 1000 + ms;
      view.update(1 / 60);
      view.setPose(ms / 400, 2, true);
      if (clip === 'run') expect(['Jog_Fwd_Loop', 'Jog_Fwd_LeanL_Loop', 'Jog_Fwd_LeanR_Loop']).toContain(current());
      else expect(current()).toBe(clip);
      expect(bone.getWorldPosition(feet).y).toBeCloseTo(lift);
      expect(view.headY).toBeCloseTo(view.height + lift);
    }
  });

  it('旁观者半空进场立即接上高度，倒地和重新放置都能结束旧跳跃', () => {
    let now = 1000 + (JUMP_AIRBORNE_FROM_MS + JUMP_AIRBORNE_UNTIL_MS) / 2;
    vi.spyOn(performance, 'now').mockImplementation(() => now);
    const { view, current } = fixture();
    view.setForeground(false);
    view.setCombatPose('jump', 1800, 800);
    expect(current()).toBe('Jump_Loop');
    expect(view.root.position.y).toBeCloseTo(JUMP_HEIGHT);
    now = 1000 + JUMP_AIRBORNE_FROM_MS + .75 * (JUMP_AIRBORNE_UNTIL_MS - JUMP_AIRBORNE_FROM_MS);
    view.update(.01);
    expect(view.root.position.y).toBeCloseTo(JUMP_HEIGHT * 0.75);
    view.setDead(true);
    expect(view.root.position.y).toBe(0);
    view.setDead(false);
    view.update(.01);
    expect(current()).toBe('Idle_Loop');
    view.setCombatPose('jump', 1800, 800);
    view.place(4, 5);
    view.update(.01);
    expect(view.root.position.toArray()).toEqual([4, 0, 5]);
    expect(current()).toBe('Idle_Loop');
  });

  it('持续跑动时从落地直接混入跑步，80 毫秒后跑步权重到满', () => {
    let now = 1000;
    vi.spyOn(performance, 'now').mockImplementation(() => now);
    const { view, current } = fixture();
    view.setPose(0, 0, true);
    view.setCombatPose('jump', 1800, 800);
    now = 1700; view.update(.1);
    expect(current()).toBe('Jump_Land');
    now = 1800; view.update(0);
    expect(current()).toBe('Jog_Fwd_Loop');
    const run = Reflect.get(view, 'current') as THREE.AnimationAction;
    now += 40; view.update(.04);
    expect(run.getEffectiveWeight()).toBeCloseTo(.5);
    now += 40; view.update(.04);
    expect(run.getEffectiveWeight()).toBeCloseTo(1);
  });

  it('震退后起跳，重复的震退状态不能盖掉腾空或落地动作', () => {
    let now = 1000;
    vi.spyOn(performance, 'now').mockImplementation(() => now);
    const { view, current } = fixture();
    view.setCombatPose('repel', 1300, 300);
    expect(current()).toBe('Kick');
    now = 1100;
    view.setCombatPose('jump', 1900, 800);
    // 位移通知之后，本人技能状态和附近玩家广播仍带着之前的震退。
    view.setCombatPose('repel', 1300, 300);
    view.setCombatPose('repel', 1300, 300);
    expect(current()).toBe('Jump_Start');
    now = 1100 + (JUMP_AIRBORNE_FROM_MS + JUMP_AIRBORNE_UNTIL_MS) / 2;
    view.update(.016);
    expect(current()).toBe('Jump_Loop');
    expect(view.root.position.y).toBeCloseTo(JUMP_HEIGHT);
    now = 1800;
    view.update(.016);
    expect(view.root.position.y).toBe(0);
    expect(current()).toBe('Jump_Land');
    now = 1900;
    view.setCombatPose('repel', now + 300, 300);
    expect(current()).toBe('Kick');
  });

  it.each([['dodge', 450, 'Roll'], ['repel', 300, 'Kick']] as const)(
    '%s 按权威时长播放，结束后不回到绑定姿势', (skill, duration, clip) => {
      let now = 1000; vi.spyOn(performance, 'now').mockImplementation(() => now);
      const f = fixture(); f.view.setCombatPose(skill, now + duration, duration);
      expect(f.current()).toBe(clip);
      for (let i = 0; i < Math.ceil((duration + 300) / 16); i++) {
        now += 16; f.view.update(.016);
        expect(f.bone.rotation.z).toBeGreaterThanOrEqual(1 - 1e-6);
      }
      expect(f.current()).toBe('Idle_Loop');
    });
  it.each([60, 15])('%i FPS 连续待机小动作结束后不回到绑定姿势', fps => {
    const f = fixture();
    expect(f.bone.rotation.z).toBe(1);
    const seen = f.advance(34, 1 / fps);
    expect(seen.has('Idle_LookAround_Loop')).toBe(true);
    expect(seen.has('Idle_Tired_Loop')).toBe(true);
    expect(f.bone.rotation.z).toBeCloseTo(1);
  });

  const actions: Array<[string, (view: EntityView) => void]> = [
    ['出拳', view => { view.attack(0, 1); }],
    ['挥剑', view => { view.setEquipment({ mainHand: 'sword' }); view.attack(0, 1); }],
    ['射击', view => { view.setEquipment({ mainHand: 'pistol_1' }); view.shoot(0, 5, 1.8, 800); }],
    ['受击', view => view.reactToHit()],
    ['饮用', view => view.drink()],
  ];
  it.each(actions)('%s 自然结束后平滑回到站姿，重复播放仍然有效', (_name, start) => {
    const f = fixture();
    for (let round = 0; round < 3; round++) {
      start(f.view);
      f.advance(.3);
      expect(f.bone.rotation.z).toBeCloseTo(2);
      f.advance(3);
      expect(f.bone.rotation.z).toBeCloseTo(1);
    }
  });

  it('攻击即将结束时移动抢占，旧动作结束不能使跑步掉回绑定姿势', () => {
    const f = fixture();
    f.view.attack(0, 1); f.advance(.9);
    f.view.setPose(0, 1, true); f.advance(1);
    expect(f.current()).toBe('Jog_Fwd_Loop');
    expect(f.bone.rotation.z).toBeCloseTo(1.5);
    f.view.setPose(0, 1, false); f.advance(.3);
    expect(f.bone.rotation.z).toBeCloseTo(1);
  });

  it('连续攻击与同一饮用动作重播不会卡在末帧', () => {
    const f = fixture();
    for (let i = 0; i < 6; i++) { f.view.attack(0, 1); f.advance(.6); }
    f.advance(2); expect(f.bone.rotation.z).toBeCloseTo(1);
    for (let i = 0; i < 3; i++) { f.view.drink(); f.advance(.3); }
    f.advance(2); expect(f.bone.rotation.z).toBeCloseTo(1);
  });

  it('坐下、起身和交互仍能完成，换弹末帧等待可靠状态后退出', () => {
    const f = fixture();
    f.view.setResting(true); f.advance(2);
    expect(f.current()).toBe('GroundSit_Idle_Loop');
    f.view.setResting(false); f.advance(2);
    expect(f.bone.rotation.z).toBeCloseTo(1);
    f.view.interact(); f.advance(2);
    expect(f.bone.rotation.z).toBeCloseTo(1);
    f.view.setEquipment({ mainHand: 'pistol_1' }); f.advance(.3);
    f.view.setReload(2000, 0); f.advance(3);
    expect(f.current()).toBe('Pistol_Reload');
    expect(f.bone.rotation.z).toBeCloseTo(2);
    f.view.setReload(null, 2000); f.advance(.3);
    expect(f.bone.rotation.z).toBeCloseTo(1);
  });

  it.each([false, true])('倒地保留最终姿势，复活后可再次攻击（怪物：%s）', creature => {
    const f = fixture(creature);
    f.view.attack(0, 1); f.advance(.4);
    f.view.setDead(true); f.advance(4, 1 / 60, .25);
    expect(f.bone.rotation.z).toBeCloseTo(.25);
    f.view.setDead(false); f.advance(.3, 1 / 60, .25);
    expect(f.bone.rotation.z).toBeCloseTo(1);
    f.view.attack(0, 1); f.advance(.3);
    expect(f.bone.rotation.z).toBeCloseTo(2);
    f.advance(2); expect(f.bone.rotation.z).toBeCloseTo(1);
  });
});

describe('怪物单次动作衔接', () => {
  it.each([
    ['攻击', (view: EntityView) => view.attack(0, 1)],
    ['受击', (view: EntityView) => view.reactToHit()],
    ['施法', (view: EntityView) => view.cast(0)],
  ] as const)('%s 结束后持续有有效姿势，单一动作可以再次播放', (_name, start) => {
    const f = fixture(true);
    for (let round = 0; round < 3; round++) {
      start(f.view); f.advance(.3);
      expect(f.bone.rotation.z).toBeCloseTo(2);
      f.advance(2);
      expect(f.current()).toBe('Idle');
      expect(f.bone.rotation.z).toBeCloseTo(1);
    }
  });
});

// 动作切换测试只依赖挂点与片段名称。真实骨架贴合度由 weaponMotions.test.ts 单独验证。
function heldFixture(style: 'staff' | 'two-hand') {
  const node = (name: string) => Object.assign(new THREE.Group(), { name });
  const scene = node('spine_01'), left = node('hand_l'), right = node('hand_r');
  scene.add(left, right);
  const socket = node(style === 'staff' ? 'StaffSocket' : 'AxeSocket');
  socket.userData = {
    scale: 1, impacts: { Axe_2H_Chop: .4, Axe_2H_Swing: .56, Axe_2H_Heavy: .86 },
    gripArc: { upperarm_r: [0, 0, 0, 1], lowerarm_r: [0, 0, 0, 1] },
  };
  scene.add(node('upperarm_r'), node('lowerarm_r'));
  right.add(socket);
  if (style === 'staff') left.add(node('MagicHand_L'));
  const { clips } = manifest.assets.find(a => a.file === style + '/human_male_regular.glb')!;
  const animations = clips.map(name => new THREE.AnimationClip(name, 1, [
    new THREE.NumberKeyframeTrack('hand_r.rotation[z]', [0, 1], [0, .3]),
  ]));
  const f = fixture(false, scene);
  const load = vi.spyOn(f.assets, 'loadWeaponMotions').mockResolvedValue({ scene, animations, height: 1.8 });
  const action = () => (f.view['overlay'] ?? f.view['current'])!;
  return { ...f, load, action };
}

describe('持械时的全身与上身衔接', () => {
  it('持杖前跑独立循环，转向、横移、后退和移动施法切换时接续步频', async () => {
    const { view, current, action } = heldFixture('staff');
    const now = vi.spyOn(performance, 'now').mockReturnValue(1000);
    view.setEquipment({ mainHand: 'mage_staff_1' });
    view.setPose(0, 1, true, 0);
    expect(current()).toBe('Jog_Fwd_Loop');
    view.update(.2);
    const phase = () => view['current']!.time / view['current']!.getClip().duration;
    const step = phase();
    await Promise.resolve();
    expect(current()).toBe('Staff_Run');
    expect(view['overlay']).toBeNull();
    expect(phase()).toBeCloseTo(step);
    expect(action().loop).toBe(THREE.LoopRepeat);
    const rate = runGaits.male.adult.staff * (5 / 6);
    expect(action().timeScale).toBeCloseTo(rate);
    for (let i = 0; i < 68; i++) view.update(1/60);
    const afterLoop = phase();
    expect(afterLoop).toBeCloseTo((step + 68/60 * rate) % 1);
    view.setPose(1, 2, true, .5);
    expect(current()).toBe('Jog_Fwd_LeanR_Loop_lower');
    expect(action().getClip().name).toBe('Staff_Idle_upper');
    view.setPose(2, 2, true, undefined, 0);
    expect(current()).toBe('Jog_Left_Loop_lower');
    view.setPose(2, 1, true, undefined, 0);
    expect(current()).toBe('Jog_Bwd_Loop_lower');
    view.setPose(2, 2, true, undefined, 0);
    expect(current()).toBe('Staff_Run');
    expect(phase()).toBeCloseTo(afterLoop);
    view.releaseSpell('fireBolt', 2, 5);
    expect(current()).toBe('Jog_Fwd_Loop_lower');
    expect(action().getClip().name).toBe('Staff_Fireball_Release_upper');
    expect(phase()).toBeCloseTo(afterLoop);
    now.mockReturnValue(2000);
    view.update(0);
    expect(current()).toBe('Staff_Run');
    expect(phase()).toBeCloseTo(afterLoop);
    view.setPose(2, 2, false);
    expect(current()).toBe('Staff_Idle');
    view.setPose(2, 3, true);
    view.setEquipment({});
    expect(current()).toBe('Jog_Fwd_Loop');
    expect(view['overlay']).toBeNull();
  });

  it('法杖星辉弹、冰火弹和护盾有独立动作，进入读条中途对齐进度，取消不收势', async () => {
    const { view, current, action } = heldFixture('staff');
    vi.spyOn(performance, 'now').mockReturnValue(1000);
    view.setEquipment({ mainHand: 'mage_staff_1' });
    await Promise.resolve();
    expect(current()).toBe('Staff_Idle');
    expect(view.staffTip(new THREE.Vector3())).toBe(true);
    expect(view.root.getObjectByName('StaffTip')?.position.y).toBeCloseTo(1.08);
    expect(view.staffGuide(new THREE.Vector3())).toBe(true);
    view.shoot(0, 5, 1, 1250);
    expect(current()).toBe('Staff_Fireball_Release');
    view.setPose(0, 1, true);
    expect(current()).toMatch(/^Jog_.*_lower$/);
    for (const spell of ['fireBolt', 'frostBolt'] as const) {
      view.releaseSpell(spell, 0, 5);
      expect(action().getClip().name).toBe('Staff_Fireball_Release_upper');
    }
    view.setPose(0, 1, false);
    view.releaseSpell('arcaneShield', 0, 1);
    expect(current()).toBe('Staff_Shield');
    const cast = { id: 1, skill: 'arcaneBurst' as const, start: 100, until: 1300, center: { x: 0, z: 5 } };
    view.setMageCast(cast, 700);
    expect(current()).toBe('Staff_Burst');
    expect(action().time).toBeCloseTo(action().getClip().duration / 2);
    view.setMageCast(null, 900);
    expect(current()).toBe('Staff_Idle');
    view.releaseSpell('arcaneBurst', 0, 5);
    expect(current()).toBe('Staff_Recover');
    view.setDead(true);
    expect(current()).toMatch(/^Death/);
    view.setDead(false);
    expect(current()).toBe('Staff_Idle');
  });

  it('双手斧六向跑动中进出战斗，单手携行与双手持斧接续步频和挂点', async () => {
    const { view, current, action } = heldFixture('two-hand');
    view.setEquipment({ mainHand: 'axe_3' });
    view.setPose(0, 1, true, 0);
    view.update(.25);
    const phase = () => view['current']!.time / view['current']!.getClip().duration;
    const step = phase();
    await Promise.resolve();
    expect(current()).toBe('Axe_1H_Run');
    expect(action().loop).toBe(THREE.LoopRepeat);
    expect(action().timeScale).toBe(view['run']!.timeScale);
    expect(phase()).toBeCloseTo(step);
    const held = view.root.getObjectByName('item_axe_3')!;
    expect(held.parent?.name).toBe('AxeSocket');
    for (const [x, z, direction] of [[1, 1, 'Left'], [1, 0, 'Bwd'], [0, 0, 'Right']] as const) {
      view.setPose(x, z, true, undefined, 0);
      const carry = 'Axe_1H_Run' + (direction === 'Bwd' ? 'Back' : direction);
      expect(current()).toBe(carry);
      const rate = action().timeScale;
      expect(rate).toBeCloseTo((direction === 'Bwd' ? runGaits.male.adult.backward : runGaits.male.adult.side) * (4 / 6));
      expect(view['overlay']).toBeNull();
      view.setCombatStance(true);
      expect(current()).toBe('Axe_2H_Run' + (direction === 'Bwd' ? 'Back' : direction));
      expect(view['overlay']).toBeNull();
      expect(action().timeScale).toBe(rate);
      expect(phase()).toBeCloseTo(step);
      view.setCombatStance(false);
      expect(phase()).toBeCloseTo(step);
      expect(current()).toBe(carry);
      expect(view.root.getObjectByName('item_axe_3')).toBe(held);
    }
    for (const yaw of [.6, -.6]) {
      view.setPose(0, 0, true, yaw);
      expect(current()).toBe('Axe_1H_Run');
      view.setCombatStance(true);
      expect(current()).toBe(yaw > 0 ? 'Axe_2H_RunLeanR' : 'Axe_2H_RunLeanL');
      expect(phase()).toBeCloseTo(step);
      view.setCombatStance(false);
      expect(phase()).toBeCloseTo(step);
    }
    view.setPose(0, 0, false);
    expect(current()).toBe('Axe_1H_Idle');
    view.attack(0, 4);
    expect(current()).toBe('Axe_2H_Chop');
    for (let i = 0; i < 60; i++) view.update(1 / 60);
    expect(current()).toBe('Axe_1H_Idle');
  });

  it('战斗前跑衔接移动挥击，收招时继续双手跑动且脚步不停顿', async () => {
    const { view, current, action } = heldFixture('two-hand');
    view.setEquipment({ mainHand: 'axe_3' });
    view.setCombatStance(true);
    view.setPose(0, 1, true, 0);
    await Promise.resolve();
    expect(current()).toBe('Axe_2H_Run');
    const run = action();
    view.update(.25);
    const time = run.time;
    view.attack(0, 4);
    expect(current()).toBe('Jog_Fwd_Loop_lower');
    expect(action().getClip().name).toBe('Axe_2H_Chop_upper');
    expect(view['current']!.time).toBeCloseTo(time);
    for (let i = 0; i < 60; i++) view.update(1 / 60);
    expect(action()).toBe(run);
    expect(run.time).toBeCloseTo((time + run.timeScale) % run.getClip().duration);
    view.setPose(0, 1, false);
    expect(current()).toBe('Axe_2H_Idle');
  });

  it('营火坐下和起身使用单手过渡，战斗中死亡清理握姿，双手锤仍双手待机', async () => {
    const { view, current, action } = heldFixture('two-hand');
    view.setEquipment({ mainHand: 'dragon_axe' });
    await Promise.resolve();
    view.setResting(true);
    expect(current()).toBe('Axe_1H_Enter');
    expect(action().loop).toBe(THREE.LoopOnce);
    for (let i = 0; i < 65; i++) view.update(1 / 60);
    expect(current()).toBe('Axe_1H_Rest');
    expect(action().loop).toBe(THREE.LoopRepeat);
    view.setResting(false);
    expect(current()).toBe('Axe_1H_Exit');
    for (let i = 0; i < 65; i++) view.update(1 / 60);
    expect(current()).toBe('Axe_1H_Idle');
    view.setCombatStance(true);
    view.setDead(true);
    view.setDead(false);
    expect(current()).toBe('Axe_1H_Idle');
    view.setEquipment({ mainHand: 'hammer_3' });
    expect(current()).toBe('Axe_2H_Idle');
    view.setCombatStance(true);
    view.setPose(0, 1, true, 0);
    expect(current()).toBe('Jog_Fwd_Loop_lower');
    expect(action().getClip().name).toBe('Axe_2H_Idle_upper');
  });

  it('迟到的持斧动作和中途换装不会重播坐下或起身，跳跃翻滚仍优先', async () => {
    const { view, current, action } = heldFixture('two-hand');
    const now = vi.spyOn(performance, 'now').mockReturnValue(1000);
    view.setEquipment({ mainHand: 'axe_3' });
    view.setResting(true);
    view.update(.3);
    expect(current()).toBe('GroundSit_Enter');
    await Promise.resolve();
    expect(current()).toBe('Axe_1H_Enter');
    expect(action().time).toBeCloseTo(.3);
    view.update(.8);
    view.setResting(false);
    view.update(.35);
    view.setEquipment({});
    expect(current()).toBe('GroundSit_Exit');
    expect(action().time).toBeCloseTo(.35);
    view.setEquipment({ mainHand: 'axe_3' });
    expect(current()).toBe('Axe_1H_Exit');
    expect(action().time).toBeCloseTo(.35);
    view.setPose(0, 1, true);
    view.startJumpPrediction(1000);
    expect(current()).toBe('Jump_Start');
    view.setCombatStance(true);
    expect(current()).toBe('Jump_Start');
    view.cancelJumpPrediction();
    expect(current()).toBe('Axe_2H_Run');
    now.mockReturnValue(2000);
    view.startDodgePrediction(2000);
    view.setCombatStance(false);
    expect(current()).toBe('Roll');
    view.cancelDodgePrediction();
    expect(current()).toBe('Axe_1H_Run');
  });

  it('双手普攻交替出招，起跑不重播，重击与破甲用重斩，已带盾的旧档使用单手', async () => {
    const { view, current, action, load } = heldFixture('two-hand');
    view.setEquipment({ mainHand: 'axe_3', offHand: 'shield_1' });
    expect(load).not.toHaveBeenCalled();
    view.setEquipment({ mainHand: 'axe_3' });
    view.setCombatStance(true);
    await Promise.resolve();
    expect(current()).toBe('Axe_2H_Idle');
    for (const [name, fx] of [['Chop', undefined], ['Swing', undefined], ['Heavy', { chargedStrike: true }], ['Heavy', { armorBreak: true }]] as const) {
      view.attack(0, 4, fx);
      expect(current()).toBe('Axe_2H_' + name);
      expect(view.meleeContactTime).toBe(name === 'Heavy' ? .34 : .25);
      view.update(.1);
      const time = action().time;
      view.setPose(0, 1, true);
      expect(action().getClip().name).toBe('Axe_2H_' + name + '_upper');
      expect(action().time).toBeCloseTo(time);
      view.setPose(0, 1, false);
      expect(action().time).toBeCloseTo(time);
      for (let i = 0; i < 60; i++) view.update(1 / 60);
      expect(current()).toBe('Axe_2H_Idle');
    }
    view.setEquipment({ mainHand: 'axe_3', offHand: 'shield_1' });
    expect(view.root.getObjectByName('item_axe_3')?.parent?.name).toBe('Weapon_R');
  });

  it('切回原武器时忽略迟到的法杖资源，加载失败保留基础动作', async () => {
    const { view, load, current } = heldFixture('staff');
    view.setEquipment({ mainHand: 'mage_staff_1' });
    view.setEquipment({ mainHand: 'sword' });
    await Promise.resolve();
    expect(view.root.getObjectByName('StaffSocket')).toBeUndefined();
    load.mockResolvedValueOnce(null);
    view.setEquipment({ mainHand: 'mage_staff_1' });
    await Promise.resolve();
    expect(current()).toBe('Idle_Loop');
    expect(view.root.getObjectByName('item_mage_staff_1')?.parent?.name).toBe('Weapon_R');
    expect(view.staffTip(new THREE.Vector3())).toBe(true);
    expect(view.staffGuide(new THREE.Vector3())).toBe(false);
  });

  it.each(['mage_staff_1', 'axe_3'] as const)('%s 只在喝药时隐藏，喝完、起跑和倒地都恢复', async mainHand => {
    const { view, current } = heldFixture(mainHand === 'axe_3' ? 'two-hand' : 'staff');
    view.setEquipment({ mainHand });
    view.drink();
    await Promise.resolve();
    const item = view.root.getObjectByName('item_' + mainHand)!;
    const bottle = view.root.getObjectByName('DrinkBottle')!;
    expect(current()).toBe('Drink');
    expect(item.visible).toBe(false);
    expect(bottle.visible).toBe(true);
    expect(bottle.parent?.name).toBe('Weapon_R');
    expect(view['itemAssets'].potion!.object.scale.y).toBe(1);
    for (let i = 0; i < 70; i++) view.update(1 / 60);
    expect(current()).toMatch(/_Idle$/);
    expect(item.visible).toBe(true);
    expect(bottle.visible).toBe(false);
    view.drink();
    expect(item.visible).toBe(false);
    expect(bottle.visible).toBe(true);
    view.setPose(1, 0, true);
    view.drink();
    expect(item.visible).toBe(true);
    expect(bottle.visible).toBe(false);
    view.setPose(1, 0, false);
    view.drink();
    expect(item.visible).toBe(false);
    view.setDead(true);
    expect(item.visible).toBe(true);
    expect(bottle.visible).toBe(false);
  });

  it.each(['attack','powerShot','multiShot','flurry','arrowRain'] as const)('喝药中开始持弓射击 %s，抬弓前恢复弓并收起药瓶', skill => {
    const node = (name: string) => Object.assign(new THREE.Group(), { name });
    const body = node('spine_01');
    body.add(node('hand_r'), node('hand_l').add(node('Shield_L')));
    const { view, current } = fixture(false, body);
    view.setEquipment({ mainHand: 'bow_1' });
    view.drink();
    const bow = view.root.getObjectByName('item_bow_1')!;
    const bottle = view.root.getObjectByName('DrinkBottle')!;
    expect(current()).toBe('Drink');
    expect(bow.visible).toBe(false);
    expect(bottle.visible).toBe(true);
    view.performTechnique(skill, 0, 10);
    expect(current()).not.toBe('Drink');
    expect(bow.visible).toBe(true);
    expect(bottle.visible).toBe(false);
    view.update(.15);
    expect(bow.visible).toBe(true);
    expect(view.bowDraw?.skill).toBe(skill === 'arrowRain' ? undefined : skill);
  });

  it('喝药中换装和模型迟到仍隐藏新武器，出手打断后立即恢复', () => {
    const { view, current } = heldFixture('staff');
    view.setEquipment({ mainHand: 'mage_staff_1' });
    view.drink();
    view.setEquipment({ mainHand: 'sword' });
    const first = view.root.getObjectByName('item_sword')!;
    expect(first.visible).toBe(false);
    view['mountWeapon']('sword', 1);
    const replacement = view.root.getObjectByName('item_sword')!;
    expect(replacement).not.toBe(first);
    expect(replacement.visible).toBe(false);
    view.attack(1, 0);
    expect(current()).toBe('Sword_Attack');
    expect(replacement.visible).toBe(true);
    expect(view.root.getObjectByName('DrinkBottle')?.visible).toBe(false);
  });
});
