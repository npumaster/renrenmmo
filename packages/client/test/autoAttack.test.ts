import { afterEach, describe, expect, it, vi } from 'vitest';
import { attackProfile, AUTO_ATTACK_MANUAL_GRACE_MS, AUTO_ATTACK_SCAN_MS, decodeClientMsg, defaultAppearance, DODGE_DISTANCE, emptyMap, encode, isWalkable, JUMP_REPLY_GRACE_MS, MONSTER_EVADE_RETRY_MS, MOVE_SPEED, Pathfinder, PLAYER_ATTACK_INTERVAL_MS, RELIC, SKILLS, TICK_MS, totalXpForLevel } from '@mmo/shared';
import type { ClientMsg, Equipment, ServerMsg } from '@mmo/shared';
import { World } from '../../server/src/world';
import { AutoAttack } from '../src/autoAttack';
import type { AutoAttackContext, AutoAttackTarget } from '../src/autoAttack';
import { Game } from '../src/game';
import { LocalPlayer } from '../src/localPlayer';
import { KeyboardMovement } from '../src/keyboardMovement';
import { Targeting } from '../src/targeting';
import { InteractionView } from '../src/interactionView';
import { DuelSession } from '../src/duelSession';
import { FACTIONS, generateMap, generateValley14, INTERP_DELAY_MS, STATE_MOVING, villagePositions } from '@mmo/shared';

const self = { x: 100.5, z: 100.5 };
const melee = attackProfile({}), pistol = attackProfile({ mainHand: 'pistol_1' });
const target: AutoAttackTarget = { kind: 'monster', dead: false, combatRadius: 0, x: 102, z: 100.5 };
const context: AutoAttackContext = { now: 10000, self, busy: false, alive: true, foreground: true, selectedId: 0 };
function setup(blocks: [number, number][] = [], safe: (x: number, z: number) => boolean = () => false) {
  const map = emptyMap();
  for (const [x, z] of blocks) map.blocked[z * map.size + x] = 1;
  const paths = new Pathfinder(map);
  return new AutoAttack((...args) => paths.lineOfSight(...args), (x, z) => isWalkable(map, x, z) && !safe(x, z));
}
const enemies = (enemy = target, id = 7) => new Map([[id, enemy]]);

describe('射程内主动攻击', () => {
  it('无需受击就选择最近怪物，同距离固定按编号选择，当前目标不被更近的怪物抢走', () => {
    const auto = setup(), candidates = new Map([[9, { ...target, x: 102.5 }], [8, target], [7, target]]);
    expect(auto.acquire(context, candidates, melee)).toBe(7);
    expect(auto.active).toBe(true);
    expect(auto.acquire({ ...context, now: 11000 }, enemies({ ...target, x: 101 }, 6), melee)).toBe(0);
    auto.finish();
    expect(auto.acquire({ ...context, now: 11000 }, enemies({ ...target, x: 101 }, 6), melee)).toBe(6);
  });

  it.each([melee, pistol])('按当前武器实际射程 %j 选敌，射程边缘也能触发', profile => {
    const enemy = { ...target, x: self.x + profile.range };
    expect(setup().acquire(context, enemies(enemy), profile)).toBe(7);
    expect(setup().acquire(context, enemies({ ...enemy, x: enemy.x + .01 }), profile)).toBe(0);
  });

  it('大体型按战斗半径计算攻击边缘和距离，换回近战后立即重新检查范围', () => {
    const boss = { ...target, x: 112.5, combatRadius: 3 };
    const auto = setup();
    expect(auto.acquire(context, new Map([[7, boss], [8, { ...target, x: 110 }]]), pistol)).toBe(7);
    expect(auto.inRange(self, boss, melee)).toBe(false);
    expect(auto.inRange(self, { ...boss, x: 105.5 }, melee)).toBe(true);
  });

  it.each([{ busy: true }, { alive: false }, { foreground: false }, { selectedId: 9 }])('操作优先、死亡或后台时不选敌：%j', change => {
    expect(setup().acquire({ ...context, ...change }, enemies(), melee)).toBe(0);
  });

  it('跳过玩家、尸体、无效编号和无效坐标，只选择有效怪物', () => {
    const candidates = new Map<number, AutoAttackTarget>([
      [1, { ...target, kind: 'player' }], [2, { ...target, dead: true }], [0, target],
      [3.5, target], [4, { ...target, x: NaN }], [5, { ...target, z: Infinity }], [7, target],
    ]);
    expect(setup().acquire(context, candidates, melee)).toBe(7);
  });

  it('本人或怪物在安全区内、隔墙或落在不可走位置时不选敌', () => {
    expect(setup([], x => x < 101).acquire(context, enemies(), melee)).toBe(0);
    expect(setup([], x => x >= 102).acquire(context, enemies(), melee)).toBe(0);
    expect(setup([[101, 100]]).acquire(context, enemies(), melee)).toBe(0);
    expect(setup([[102, 100]]).acquire(context, enemies(), melee)).toBe(0);
    const blocked = { ...target, x: 106.5 };
    expect(setup([[103, 100]]).acquire(context, new Map([[1, blocked], [7, target]]), pistol)).toBe(7);
  });

  it('目标出射程、隔墙或死亡后失效，不提供追击落点', () => {
    const auto = setup([[103, 100]]);
    auto.acquire(context, enemies(), melee);
    expect(auto.inRange(self, { ...target, x: 104 }, pistol)).toBe(false);
    expect(auto.inRange(self, { ...target, x: 103 }, melee)).toBe(false);
    expect(auto.inRange(self, { ...target, dead: true }, melee)).toBe(false);
  });

  it('手动操作后保留一秒保护期，开关重置不能缩短；关闭后不自动选择', () => {
    const auto = setup(); auto.acquire(context, enemies(), melee); auto.manual(context.now);
    auto.enabled = false; auto.reset();
    expect(auto.acquire({ ...context, now: 12000 }, enemies(), melee)).toBe(0);
    auto.enabled = true; auto.reset();
    expect(auto.acquire({ ...context, now: context.now + AUTO_ATTACK_MANUAL_GRACE_MS - 1 }, enemies(), melee)).toBe(0);
    expect(auto.acquire({ ...context, now: context.now + AUTO_ATTACK_MANUAL_GRACE_MS }, enemies(), melee)).toBe(7);
  });

  it('闪避只推迟重新索敌，不解除已经自动选中的目标', () => {
    const auto = setup();
    expect(auto.acquire(context, enemies(), melee)).toBe(7);
    auto.delayAcquire(context.now);
    expect(auto.active).toBe(true);
    auto.finish();
    expect(auto.acquire({ ...context, now: context.now + AUTO_ATTACK_MANUAL_GRACE_MS - 1 }, enemies(), melee)).toBe(0);
    expect(auto.acquire({ ...context, now: context.now + AUTO_ATTACK_MANUAL_GRACE_MS }, enemies(), melee)).toBe(7);
  });

  it('硬脱战怪被拒绝后跳过它，仍可选择其他怪物，到期再允许重试', () => {
    const auto = setup();
    expect(auto.acquire(context, enemies(), melee)).toBe(7);
    auto.reject(7, context.now);
    expect(auto.active).toBe(false);
    const candidates = new Map([[7, target], [8, { ...target, x: 102.2 }]]);
    expect(auto.acquire({ ...context, now: context.now + AUTO_ATTACK_SCAN_MS }, candidates, melee)).toBe(8);
    auto.finish();
    expect(auto.acquire({ ...context, now: context.now + MONSTER_EVADE_RETRY_MS - 1 }, enemies(), melee)).toBe(0);
    expect(auto.acquire({ ...context, now: context.now + MONSTER_EVADE_RETRY_MS + AUTO_ATTACK_SCAN_MS - 1 }, enemies(), melee)).toBe(7);
  });

  it('空闲扫描有限频，怪物进入射程后下次扫描即可选择', () => {
    const auto = setup(), enemy = { ...target, x: 111 }, candidates = enemies(enemy);
    expect(auto.acquire(context, candidates, pistol)).toBe(0);
    enemy.x = 110;
    expect(auto.acquire({ ...context, now: context.now + AUTO_ATTACK_SCAN_MS - 1 }, candidates, pistol)).toBe(0);
    expect(auto.acquire({ ...context, now: context.now + AUTO_ATTACK_SCAN_MS }, candidates, pistol)).toBe(7);
  });
});

/** 保留真实 Game 选敌、普通移动与追击；只替换渲染和网络出口。 */
function gameSetup(equipment: Equipment = { mainHand: 'pistol_1' }) {
  vi.stubGlobal('document', { visibilityState: 'visible' });
  const map = emptyMap(), local = new LocalPlayer(map), pathfinder = new Pathfinder(map), auto = setup();
  local.place(self.x, self.z);
  const remote = { ...target, x: 110.4, name: '灰脊狼', monsterKind: 'wolf', hp: 100, maxHp: 100,
    view: { root: { position: { x: 110.4, z: self.z } } } };
  const messages: ClientMsg[] = [], hud = { setTargetHonor: vi.fn(), showTarget: vi.fn(), hideTarget: vi.fn(), setTargetPortrait: vi.fn(), setTargetAttacker: vi.fn(), setThreat: vi.fn(), closePanels: vi.fn(), chat: { collapse: vi.fn() },
    skillReadyAt: vi.fn(() => 0), duel: { receive: vi.fn(), error: vi.fn() } };
  const game: Game = Object.create(Game.prototype), serverNow = vi.fn(() => 0);
  Object.assign(game, {
    duelSession: new DuelSession(),
    relics: { busy: false, panel: { mode: null }, interrupt: vi.fn(), select: vi.fn(() => false) }, autoAttack: auto, keyboard: new KeyboardMovement(), local, pathfinder, map, equipment, villages: [], selfFaction: 'stonewatch', selfName: '测试角色',
    selfId: 1, selfView: { root: { rotation: { y: 0 }, position: self }, setReload: vi.fn(), turnTo: vi.fn(),
      setCombatPose: vi.fn(), suppressSteps: vi.fn(), startJumpPrediction: vi.fn(), cancelJumpPrediction: vi.fn(),
      startDodgePrediction: vi.fn(), cancelDodgePrediction: vi.fn() },
    selfDead: false, selfRestAt: null, selectedId: 0, targetSeq: 0, spaceAction: 'dodge',
    moveGoal: null, jumpInput: 'none', lastSelfMotionStart: -Infinity,
    headingToShop: null, headingToWarehouse: null, interactions: { busy: false, panel: { hidden: true }, close: vi.fn(), cancelApproach: vi.fn(), select: vi.fn(() => false) }, quest: { busy: false, dialog: { open: false }, interrupt: vi.fn(), select: vi.fn(() => false) },
    drops: new Map(), merchants: [], warehouses: [], remotes: new Map([[7, remote]]), targeting: new Targeting((...args) => pathfinder.lineOfSight(...args)),
    hud, portraits: { queue: { bind: vi.fn() } }, ring: { show: vi.fn(), hide: vi.fn() },
    marker: { show: vi.fn(), hide: vi.fn() }, rig: { yawDegrees: 0 },
    net: { send: (msg: ClientMsg) => { messages.push(msg); return true; }, serverNow },
    firearm: { rounds: 8, reloadUntil: null },
  });
  const call = (method: string, ...args: unknown[]) => Reflect.get(game, method).apply(game, args);
  return { game, map, local, auto, remote, messages, hud, serverNow, call };
}
afterEach(() => { vi.restoreAllMocks(); vi.unstubAllGlobals(); });

describe.each(FACTIONS)('%s 的客户端村庄战斗', faction => {
  function villageSetup(equipment: Equipment = {}) {
    const s = gameSetup(equipment), villages = villagePositions(256), village = villages.find(v => v.faction === faction)!;
    const enemy = faction === 'stonewatch' ? 'tidebound' : 'stonewatch';
    const remote = { ...s.remote, kind: 'player', faction: enemy, x: village.x + 13.5, z: village.z + .5 };
    const spawn = vi.fn();
    Object.assign(s.game, { villages, selfFaction: faction, floating: { spawn }, pickAt: () => 7, remotes: new Map([[7, remote]]) });
    s.local.place(village.x + 12.5, village.z + .5);
    return { ...s, remote, village, spawn };
  }

  it.each([{}, { mainHand: 'pistol_1' }] satisfies Equipment[])('近战和手枪选敌采用相同的阵营庇护规则 %j', equipment => {
    const s = villageSetup(equipment);
    expect(s.call('canAttack', s.remote)).toBe(true);
    s.remote.x = s.village.x + 14.5;
    expect(s.call('canAttack', s.remote)).toBe(false);
    s.local.place(s.village.x + 15.5, s.village.z + .5);
    expect(s.call('canAttack', s.remote)).toBe(true);
    s.remote.x = s.village.x + 13.5;
    expect(s.call('canAttack', s.remote)).toBe(true);
    Reflect.set(s.game, 'selfFaction', s.remote.faction);
    s.remote.faction = faction;
    expect(s.call('canAttack', s.remote)).toBe(false);
  });

  it.each(['点选', '左键', 'Tab'])('%s 能锁定村内入侵者并自动攻击', input => {
    const s = villageSetup({ mainHand: 'pistol_1' });
    if (input === '点选') expect(s.call('handleScenePick', 7)).toBe(true);
    else if (input === '左键') expect(s.call('onAttackPick', 0, 0)).toBe(true);
    else expect(s.call('selectNearestTarget')).toBe(true);
    expect(s.messages.at(-1)).toMatchObject({ t: 'target', id: 7 });
    expect(Reflect.get(s.game, 'manualTarget')).toBe(false);
    expect(s.spawn).not.toHaveBeenCalled();
  });

  it('提示分别说明本村跨界限制和目标的本村保护', () => {
    const s = villageSetup({ mainHand: 'pistol_1' });
    s.remote.x = s.village.x + 14.5;
    s.call('handleScenePick', 7);
    expect(s.spawn).toHaveBeenLastCalledWith(s.local.x, 2.3, s.local.z, '不能从本村攻击村外目标', 'loot-text');
    Reflect.set(s.game, 'selfFaction', s.remote.faction);
    s.remote.faction = faction; s.remote.x = s.village.x + 13.5;
    s.call('onAttackPick', 0, 0);
    expect(s.spawn).toHaveBeenLastCalledWith(s.local.x, 2.3, s.local.z, '对方受到本村保护', 'loot-text');
    expect(s.call('selectNearestTarget')).toBe(false);
    expect(s.messages.filter(m => m.t === 'target' && m.id === 7)).toHaveLength(0);
  });

  it('守方停止追击逃出村界的目标，不自动走出本村', () => {
    const s = villageSetup();
    s.local.place(s.village.x + .5, s.village.z + .5);
    s.call('handleScenePick', 7); s.call('chaseTarget', 1000);
    expect(s.local.hasMovement).toBe(true);
    s.remote.x = s.village.x + 14.5;
    s.call('chaseTarget', 1050);
    expect(s.local.hasMovement).toBe(false);
    expect(s.messages.at(-1)).toMatchObject({ t: 'target', id: 0, stopMove: true });
  });

  it('村外追击者仍能追进入侵者所在的敌方村庄', () => {
    const s = villageSetup();
    s.local.place(s.village.x + 16.5, s.village.z + .5);
    s.remote.x = s.village.x + 14.5;
    s.call('handleScenePick', 7);
    s.remote.x = s.village.x + 12.5;
    s.call('chaseTarget', 1000);
    expect(Reflect.get(s.game, 'targeting').targetId).toBe(7);
    expect(s.messages.at(-1)).toMatchObject({ t: 'moveTo' });
  });

  it('村界取消目标不会截断玩家主动 WASD 移动', () => {
    const s = villageSetup();
    s.call('handleScenePick', 7);
    const keyboard = Reflect.get(s.game, 'keyboard') as KeyboardMovement;
    keyboard.press('KeyD');
    s.local.requestMove(s.village.x + 15.5, s.local.z);
    Reflect.set(s.game, 'chaseMoveActive', false);
    s.remote.x = s.village.x + 14.5;
    s.call('chaseTarget', 1000);
    expect(s.local.hasMovement).toBe(true);
    expect(s.messages.at(-1)).toMatchObject({ t: 'target', id: 0, stopMove: undefined });
  });
});

describe('基础技能按键', () => {
  it('空格默认闪避，可改成跳跃，数字键 9 仍触发默认跳跃格', () => {
    const s = gameSetup();
    Reflect.set(s.game, 'showSkillError', vi.fn());
    vi.stubGlobal('HTMLInputElement', class {});
    vi.stubGlobal('HTMLTextAreaElement', class {});
    vi.stubGlobal('HTMLElement', class {});
    const activateSlot = vi.fn();
    Object.assign(s.hud, { activateSlot });
    const press = (key: string, code: string) => {
      const event = Object.assign(new Event('keydown', { cancelable: true }), {
        key, code, repeat: false, ctrlKey: false, metaKey: false, altKey: false, isComposing: false,
      });
      s.call('handleKeyDown', event);
      expect(event.defaultPrevented).toBe(true);
    };
    press(' ', 'Space');
    expect(s.messages.at(-1)).toMatchObject({ t: 'skill', skill: 'dodge' });
    s.game.handleMessage({ t: 'skillError', skill: 'dodge', reason: 'busy' });
    s.call('setSpaceAction', 'jump');
    press(' ', 'Space');
    expect(s.messages.at(-1)).toMatchObject({ t: 'skill', skill: 'jump' });
    expect(Reflect.get(s.game, 'selfView').startJumpPrediction).toHaveBeenCalledOnce();
    press('9', 'Digit9');
    expect(activateSlot).toHaveBeenCalledWith(8);
  });

  it('冷却中按空格不会清除目标或发送技能', () => {
    const s = gameSetup(), feedback = vi.fn();
    Reflect.set(s.game, 'showSkillError', feedback);
    const targeting = Reflect.get(s.game, 'targeting') as Targeting;
    targeting.set(7);
    s.hud.skillReadyAt.mockReturnValue(Infinity);
    s.call('useSkill', 'dodge');
    expect(feedback).toHaveBeenCalledWith('cooldown');
    expect(targeting.targetId).toBe(7);
    expect(s.messages).toHaveLength(0);
  });

  it('右键选敌后按空格闪避，保留目标并在位移结束后继续追击', () => {
    const s = gameSetup(), targeting = Reflect.get(s.game, 'targeting') as Targeting;
    let now = 100;
    vi.spyOn(performance, 'now').mockImplementation(() => now);
    s.serverNow.mockImplementation(() => now);
    vi.stubGlobal('HTMLInputElement', class {});
    vi.stubGlobal('HTMLTextAreaElement', class {});
    vi.stubGlobal('HTMLElement', class {});
    s.call('selectTarget', 7, s.remote, false);

    const press = Object.assign(new Event('keydown', { cancelable: true }), {
      key: ' ', code: 'Space', repeat: false, ctrlKey: false, metaKey: false, altKey: false, isComposing: false,
    });
    s.call('handleKeyDown', press);
    expect(press.defaultPrevented).toBe(true);
    expect(s.messages.at(-1)).toMatchObject({ t: 'skill', skill: 'dodge' });
    expect(s.messages.filter(message => message.t === 'target')).toHaveLength(1);
    expect(targeting.targetId).toBe(7);
    expect(Reflect.get(s.game, 'selectedId')).toBe(7);
    expect(s.hud.hideTarget).not.toHaveBeenCalled();

    s.call('applyCombatMotion', 1, { skill: 'dodge', from: self,
      to: { x: self.x, z: self.z + DODGE_DISTANCE }, start: now, until: now + SKILLS.dodge.durationMs });
    s.call('chaseTarget', now);
    expect(s.messages.some(message => message.t === 'moveTo')).toBe(false);
    now += SKILLS.dodge.durationMs + 1;
    s.local.update(.05, now);
    s.call('chaseTarget', now);
    expect(s.messages.at(-1)).toEqual({ t: 'moveTo', x: s.remote.x, z: s.remote.z });
    expect(s.messages.filter(message => message.t === 'target')).toHaveLength(1);
    expect(targeting.targetId).toBe(7);
  });

  it('手动选敌后闪避被拒，仍保留目标和原地出手方式', () => {
    const s = gameSetup(), targeting = Reflect.get(s.game, 'targeting') as Targeting;
    Reflect.set(s.game, 'showSkillError', vi.fn());
    s.call('selectTarget', 7, s.remote, false, 'manual');
    s.call('useSkill', 'dodge');
    s.game.handleMessage({ t: 'skillError', skill: 'dodge', reason: 'blocked' });
    expect(targeting.targetId).toBe(7);
    expect(Reflect.get(s.game, 'selectedId')).toBe(7);
    expect(Reflect.get(s.game, 'manualTarget')).toBe(true);
    expect(Reflect.get(s.game, 'chaseSuspended')).toBe(true);
    expect(s.messages.filter(message => message.t === 'target')).toHaveLength(1);
    expect(s.hud.hideTarget).not.toHaveBeenCalled();
    s.call('chaseTarget', performance.now());
    expect(s.messages.some(message => message.t === 'moveTo')).toBe(false);
  });

  it('自动选中怪物后闪避，不会切换成手动追击', () => {
    const s = gameSetup(), targeting = Reflect.get(s.game, 'targeting') as Targeting;
    s.call('acquireAutoTarget', 10000);
    expect(s.auto.active).toBe(true);
    s.call('useSkill', 'dodge');
    expect(s.auto.active).toBe(true);
    expect(targeting.targetId).toBe(7);
    expect(Reflect.get(s.game, 'selectedId')).toBe(7);
    expect(s.messages.filter(message => message.t === 'target')).toHaveLength(1);
    expect(s.messages.at(-1)).toMatchObject({ t: 'skill', skill: 'dodge' });
  });

  it('跑动中闪避立即沿移动方向翻滚，等待应答时不重发移动，被拒后恢复键盘控制', () => {
    const s = gameSetup(), keyboard = Reflect.get(s.game, 'keyboard') as KeyboardMovement;
    let now = 100;
    vi.spyOn(performance, 'now').mockImplementation(() => now);
    Reflect.set(s.game, 'showSkillError', vi.fn());
    keyboard.press('KeyD');
    s.call('updateKeyboard', 100, true);
    s.local.update(.05, 100);
    const before = s.local.display.x;
    const moveCount = s.messages.filter(message => message.t === 'moveTo').length;
    s.call('useSkill', 'dodge');
    expect(s.messages.at(-1)).toMatchObject({ t: 'skill', skill: 'dodge' });
    const dodge = s.messages.at(-1);
    if (dodge?.t !== 'skill') throw new Error('未发送闪避');
    expect(dodge.direction?.x).toBeCloseTo(1);
    expect(dodge.direction?.z).toBeCloseTo(0);
    expect(s.local.display.awaitingDodge).toBe(true);
    expect(Reflect.get(s.game, 'selfView').startDodgePrediction).toHaveBeenCalledOnce();
    now = 150;
    s.local.update(.05, now);
    expect(s.local.display.x).toBeGreaterThan(before);
    s.call('updateKeyboard', 150, true);
    expect(s.call('requestMove', 110, self.z)).toBe(false);
    expect(s.messages.filter(message => message.t === 'moveTo')).toHaveLength(moveCount);
    s.call('useSkill', 'dodge');
    expect(s.messages.filter(message => message.t === 'skill')).toHaveLength(1);
    s.game.handleMessage({ t: 'skillError', skill: 'dodge', reason: 'blocked' });
    expect(s.local.display.awaitingDodge).toBe(false);
    expect(Reflect.get(s.game, 'selfView').cancelDodgePrediction).toHaveBeenCalledOnce();
    const oldX = s.local.x;
    s.call('updateKeyboard', 200, true);
    expect(s.messages.filter(message => message.t === 'moveTo')).toHaveLength(moveCount);
    s.local.update(.05, 200);
    expect(s.local.x).toBeCloseTo(oldX + MOVE_SPEED * .05);
  });

  it('刚点好移动路线、身体尚未转向时，闪避沿路线前进', () => {
    const s = gameSetup();
    expect(s.local.requestMove(self.x + 4, self.z)).toBe(true);
    expect(s.local.moving).toBe(false);
    s.call('useSkill', 'dodge');
    const dodge = s.messages.at(-1);
    if (dodge?.t !== 'skill') throw new Error('未发送闪避');
    expect(dodge.direction?.x).toBeCloseTo(1);
    expect(dodge.direction?.z).toBeCloseTo(0);
  });

  it('闪避获确认后继续按住方向键，落点解锁后恢复跑动', () => {
    const s = gameSetup(), keyboard = Reflect.get(s.game, 'keyboard') as KeyboardMovement;
    let now = 50;
    vi.spyOn(performance, 'now').mockImplementation(() => now);
    s.serverNow.mockImplementation(() => now);
    keyboard.press('KeyD');
    s.call('updateKeyboard', now, true);
    s.local.update(.05, now);
    s.call('useSkill', 'dodge');
    const from = { x: s.local.x, z: s.local.z }, to = { x: from.x + DODGE_DISTANCE, z: from.z };
    s.call('applyCombatMotion', 1, { skill: 'dodge', from, to, start: now, until: now + SKILLS.dodge.durationMs });
    expect(s.local.inCombatMotion).toBe(true);
    expect(s.local.display.awaitingDodge).toBe(false);
    s.call('updateKeyboard', 100);
    now += SKILLS.dodge.durationMs;
    s.local.update(.1, now);
    expect(s.local.inCombatMotion).toBe(false);
    s.call('updateKeyboard', now, true);
    expect(s.messages.filter(message => message.t === 'moveTo')).toHaveLength(2);
    s.local.update(.05, now + 50);
    expect(s.local.x).toBeGreaterThan(to.x);
  });

  it('闪避回复过慢时恢复移动输入，同时保留迟到回复的处理', () => {
    const s = gameSetup(), keyboard = Reflect.get(s.game, 'keyboard') as KeyboardMovement;
    let now = 100;
    vi.spyOn(performance, 'now').mockImplementation(() => now);
    Reflect.set(s.game, 'showSkillError', vi.fn());
    keyboard.press('KeyD');
    s.call('updateKeyboard', now, true);
    s.local.update(.05, now);
    s.call('useSkill', 'dodge');
    expect(s.local.display.dodgeInputBlocked).toBe(true);
    now += SKILLS.dodge.durationMs + JUMP_REPLY_GRACE_MS + 1;
    s.local.update(.1, now);
    expect(s.local.display.awaitingDodge).toBe(true);
    expect(s.local.display.dodgeInputBlocked).toBe(false);
    Reflect.set(s.game, 'keyboardGoal', null);
    s.call('updateKeyboard', now, true);
    expect(s.messages.filter(message => message.t === 'moveTo')).toHaveLength(2);
    s.game.handleMessage({ t: 'skillError', skill: 'dodge', reason: 'busy' });
    expect(s.local.display.awaitingDodge).toBe(false);
  });
});

describe('Esc 取消目标', () => {
  function escape(s: ReturnType<typeof gameSetup>): void {
    vi.stubGlobal('HTMLInputElement', class {});
    vi.stubGlobal('HTMLTextAreaElement', class {});
    vi.stubGlobal('HTMLElement', class {});
    s.call('handleKeyDown', Object.assign(new Event('keydown'), {
      key: 'Escape', code: 'Escape', repeat: false, ctrlKey: false, metaKey: false, altKey: false, isComposing: false,
    }));
  }

  it('解除锁定并停止追击，重复按键不重复发送取消目标', () => {
    const s = gameSetup();
    s.call('selectTarget', 7, s.remote, false);
    expect(s.local.requestMove(105.5, self.z)).toBe(true);
    escape(s);
    expect(s.messages.filter(message => message.t === 'target')).toEqual([
      { t: 'target', id: 7, seq: 1, stopMove: undefined, manual: undefined },
      { t: 'target', id: 0, seq: 2, stopMove: true },
    ]);
    expect(s.local.hasMovement).toBe(false);
    expect(Reflect.get(s.game, 'selectedId')).toBe(0);
    expect((Reflect.get(s.game, 'targeting') as Targeting).targetId).toBe(0);
    expect(s.hud.hideTarget).toHaveBeenCalledOnce();
    escape(s);
    expect(s.messages.filter(message => message.t === 'target')).toHaveLength(2);
  });

  it('解除手动选中的目标时保留独立移动', () => {
    const s = gameSetup();
    s.call('selectTarget', 7, s.remote, false, 'manual');
    expect(s.local.requestMove(105.5, self.z)).toBe(true);
    escape(s);
    expect(s.messages.filter(message => message.t === 'target').at(-1)).toEqual({ t: 'target', id: 0, seq: 2, stopMove: undefined });
    expect(s.local.hasMovement).toBe(true);
    expect(s.auto.active).toBe(false);
  });

  it('解除自动选中的目标后不会立即重新锁定', () => {
    const s = gameSetup();
    s.call('acquireAutoTarget', 10000);
    expect(s.auto.active).toBe(true);
    escape(s);
    const count = s.messages.length;
    s.call('acquireAutoTarget', performance.now() + 100);
    expect(s.messages).toHaveLength(count);
    expect(s.auto.active).toBe(false);
  });
});

describe('Tab 交替锁定和取消目标', () => {
  function tab(shiftKey = false, repeat = false): Event {
    return Object.assign(new Event('keydown', { cancelable: true, bubbles: true }), {
      key: 'Tab', code: 'Tab', shiftKey, repeat,
      ctrlKey: false, metaKey: false, altKey: false, isComposing: false, keyCode: 0,
    });
  }

  it('WASD 按住左键普攻时按 Tab 取消，继续长按不会空挥', () => {
    const s = gameSetup();
    Object.assign(s.game, { pickAt: () => 7, mouseAttackSlot: null });
    Object.assign(s.hud, { mouseAction: () => ({ kind: 'attack' }) });
    s.call('onMouseSkill', 0, 20, 30);
    expect(s.messages.at(-1)).toMatchObject({ t: 'attack', pressed: true });
    s.call('handleTabKeyDown', tab());
    s.call('onMouseHold', 0);
    s.call('onMouseRelease', 0);
    expect(s.messages.slice(2)).toEqual([{ t: 'attack', pressed: false }, { t: 'target', id: 0, seq: 2 }]);
  });

  it.each([false, true])('连续按 Tab（Shift：%s）依次锁定、取消、锁定、取消', shift => {
    const s = gameSetup();
    for (const [index, id] of [7, 0, 7, 0].entries()) {
      const event = tab(shift);
      s.call('handleTabKeyDown', event);
      expect(event.defaultPrevented).toBe(true);
      expect(event.cancelBubble).toBe(true);
      expect(s.messages.at(-1)).toMatchObject({ t: 'target', id, seq: index + 1 });
      expect(Reflect.get(s.game, 'selectedId')).toBe(id);
    }
    expect(s.hud.hideTarget).toHaveBeenCalledTimes(2);
  });

  it('取消追击会停步，间隔超过自动索敌保护期仍保持未锁定', () => {
    const s = gameSetup();
    s.call('handleTabKeyDown', tab());
    s.local.requestMove(105.5, self.z);
    s.call('chaseTarget', 1000);
    expect(s.local.hasMovement).toBe(true);
    s.call('handleTabKeyDown', tab());
    expect(s.local.hasMovement).toBe(false);
    expect(s.messages.at(-1)).toMatchObject({ t: 'target', id: 0, stopMove: true });
    const count = s.messages.length;
    s.call('acquireAutoTarget', performance.now() + AUTO_ATTACK_MANUAL_GRACE_MS + 1000);
    expect(s.messages).toHaveLength(count);
    s.call('handleTabKeyDown', tab());
    expect(s.messages.at(-1)).toMatchObject({ t: 'target', id: 7, seq: 3 });
  });

  it('没有可用目标、面板打开或按键重复时仍阻止焦点跳转，不改变目标', () => {
    const s = gameSetup();
    s.remote.dead = true;
    for (const event of [tab(), tab(true)]) {
      s.call('handleTabKeyDown', event);
      expect(event.defaultPrevented).toBe(true);
    }
    expect(s.messages).toHaveLength(0);
    s.remote.dead = false;
    s.call('selectTarget', 7, s.remote, false);
    const previous = s.messages.length;
    Object.assign(s.hud, { panelOpen: true });
    const panelEvent = tab();
    s.call('handleTabKeyDown', panelEvent);
    expect(panelEvent.defaultPrevented).toBe(true);
    Object.assign(s.hud, { panelOpen: false });
    const repeatEvent = tab(false, true);
    s.call('handleTabKeyDown', repeatEvent);
    expect(repeatEvent.defaultPrevented).toBe(true);
    expect(s.messages).toHaveLength(previous);
    expect(Reflect.get(s.game, 'selectedId')).toBe(7);
  });
});

describe('手机横屏普攻键', () => {
  it('空闲索敌开关关闭时也能手动选最近的怪，边跑边打和松手都不改摇杆路线', () => {
    const s = gameSetup();
    s.game.setAutoAttack(false);
    const remotes = Reflect.get(s.game, 'remotes');
    remotes.set(3, { ...s.remote, kind: 'player', faction: 'tidebound', x: self.x + .5 });
    remotes.set(5, { ...s.remote, x: self.x + 3 });
    s.call('onJoystickChange', { x: 0, z: -1 });
    const path = s.local.path;
    expect(s.local.hasMovement).toBe(true);
    s.messages.length = 0;
    expect(s.call('startTouchAttack')).toBe(true);
    s.call('sendAttack', false);
    s.call('chaseTarget', 2000);
    expect(s.messages).toEqual([
      { t: 'target', id: 5, seq: 2, manual: true },
      { t: 'attack', pressed: true, direction: { x: 1, z: 0 } },
      { t: 'attack', pressed: false },
    ]);
    expect(s.local.path).toBe(path);
    s.call('onJoystickChange', null);
    expect(s.messages.at(-1)).toMatchObject({ t: 'target', id: 5, manual: true, stopMove: true });
  });

  it('主动接管已选目标的自动普攻，已选敌人离得更远时仍不换怪', () => {
    const s = gameSetup();
    s.call('acquireAutoTarget', 5000);
    expect(s.auto.active).toBe(true);
    Reflect.get(s.game, 'remotes').set(3, { ...s.remote, x: self.x + 1 });
    expect(s.call('startTouchAttack')).toBe(true);
    expect(s.messages.at(-2)).toMatchObject({ t: 'target', id: 7, seq: 2, manual: true });
    expect(s.auto.active).toBe(false);
    s.call('sendAttack', false);
    s.messages.length = 0;
    s.call('acquireAutoTarget', 20000);
    s.call('chaseTarget', 20000);
    expect(s.messages).toEqual([]);
    expect(Reflect.get(s.game, 'selectedId')).toBe(7);
  });

  it('远处点选后按普攻只停追击，不提示、不空射也不再追赶', () => {
    const s = gameSetup({});
    const spawn = vi.fn();
    Object.assign(s.game, { floating: { spawn } });
    s.call('handleScenePick', 7);
    s.call('chaseTarget', 1000);
    expect(s.local.hasMovement).toBe(true);
    expect(s.call('startTouchAttack')).toBe(false);
    expect(spawn).not.toHaveBeenCalled();
    expect(s.local.hasMovement).toBe(false);
    expect(s.messages.at(-1)).toMatchObject({ t: 'target', id: 7, manual: true });
    const count = s.messages.length;
    s.call('chaseTarget', 1500);
    expect(s.messages).toHaveLength(count);
    expect(s.messages.some(m => m.t === 'attack')).toBe(false);
  });

  it('已选目标隔墙时，只有进入射程后按普攻才提示阻挡', () => {
    const s = gameSetup();
    const spawn = vi.fn();
    Object.assign(s.game, { floating: { spawn } });
    s.map.blocked[100 * s.map.size + 105] = 1;
    s.remote.x = self.x + pistol.range + .1;
    s.call('handleScenePick', 7);
    expect(s.call('startTouchAttack')).toBe(false);
    expect(spawn).not.toHaveBeenCalled();
    s.remote.x = self.x + pistol.range;
    expect(s.call('startTouchAttack')).toBe(false);
    expect(spawn).toHaveBeenCalledWith(s.local.x, 2.3, s.local.z, '目标被障碍阻挡', 'loot-text');
    expect(s.messages.some(m => m.t === 'attack')).toBe(false);
  });

  it('只有敌对玩家或射程外怪物时不提示、不自动选人、不发空射', () => {
    const s = gameSetup();
    const spawn = vi.fn();
    Object.assign(s.game, { floating: { spawn } });
    s.remote.x += 20;
    Reflect.get(s.game, 'remotes').set(3, { ...s.remote, kind: 'player', faction: 'tidebound', x: self.x + 1 });
    expect(s.call('startTouchAttack')).toBe(false);
    expect(spawn).not.toHaveBeenCalled();
    expect(s.messages).toEqual([]);
    expect(s.call('handleScenePick', 3)).toBe(true);
    expect(s.call('startTouchAttack')).toBe(true);
    expect(s.messages.at(-2)).toMatchObject({ t: 'target', id: 3, manual: true });
  });
});

describe('鼠标与触屏战斗指令', () => {
  function meleeSetup(distance: number) {
    const s = gameSetup({}), world = new World(s.map, () => .99);
    const player = world.join('跑动普攻', { send() {} }, 0, self);
    const monster = world.spawnMonster(self.x, self.z - distance);
    Object.assign(s.remote, { x: self.x, z: self.z - distance });
    Object.assign(s.game, { remotes: new Map([[monster, s.remote]]), pickAt: () => monster,
      attackAim: () => ({ x: 1, z: 0 }), mouseAttackSlot: null });
    Object.assign(s.hud, { mouseAction: () => ({ kind: 'attack' }) });
    s.game.setAutoAttack(false);
    const dispatch = (now: number) => {
      for (const intent of s.messages.splice(0)) {
        const msg = decodeClientMsg(encode(intent))!;
        if (msg.t === 'moveTo') world.moveTo(player, msg.x, msg.z, now, msg.keyboard || msg.joystick);
        if (msg.t === 'target') world.setTarget(player, msg.id, msg.seq, msg.stopMove, msg.manual, now);
        if (msg.t === 'attack') world.attackInput(player, msg.pressed, now, msg.direction);
      }
    };
    const keyboard = Reflect.get(s.game, 'keyboard') as KeyboardMovement;
    return { ...s, world, player, monster, dispatch, keyboard };
  }

  it('点怪后按一次横屏普攻，服务端只打一次，松开后保留手动锁定', () => {
    const s = meleeSetup(1);
    const hp = () => s.world.getMonster(s.monster)!.hp;
    const before = hp();
    s.call('handleScenePick', s.monster);
    expect(s.call('startTouchAttack')).toBe(true);
    s.call('sendAttack', false);
    s.dispatch(0);
    const after = hp();
    expect(after).toBeLessThan(before);
    for (let now = TICK_MS; now < 2 * PLAYER_ATTACK_INTERVAL_MS; now += TICK_MS) s.world.tick(now);
    expect(hp()).toBe(after);
    expect(s.call('startTouchAttack')).toBe(true);
    expect(s.messages.map(m => m.t)).toEqual(['attack']);
    s.dispatch(2 * PLAYER_ATTACK_INTERVAL_MS);
    expect(hp()).toBeLessThan(after);
  });

  it('移动消息未发出时不启动本地预测，也不向操作点显示移动标记', () => {
    const s = gameSetup();
    Object.assign(s.game, { net: { send: () => false } });
    expect(s.call('requestMove', self.x + 2, self.z)).toBe(false);
    expect(s.local.hasMovement).toBe(false);
    expect(s.game['marker'].show).not.toHaveBeenCalled();
  });

  it.each(['左键普攻', '右键普攻', '槽位技能'])('前往操作点时%s选敌，停止原路线、撤销等待并保留新目标', action => {
    const s = meleeSetup(5);
    if (action === '槽位技能') {
      Object.assign(s.hud, { mouseAction: () => ({ kind: 'skill', id: 'dodge' }) });
      Object.assign(s.game, { useSkill: vi.fn() });
    }
    s.call('requestMove', self.x + 2, self.z);
    const interactions = s.game['interactions'];
    s.messages.length = 0;
    s.call('onMouseSkill', action === '右键普攻' ? 1 : 0, 20, 30);
    expect(interactions.cancelApproach).toHaveBeenCalledOnce();
    expect(s.local.hasMovement).toBe(false);
    const manual = action === '左键普攻' ? undefined : true;
    expect(s.messages).toEqual([{ t: 'target', id: s.monster, seq: 2, stopMove: true, manual }]);
    expect(s.game['targeting'].targetId).toBe(s.monster);
  });

  it.each(['wasd', 'mouse'])('%s 模式左键点远处敌人后松开，不追击，走入射程后自动连续普攻', mode => {
    const s = meleeSetup(5);
    const { world, player, monster, dispatch, keyboard } = s;
    let now = 0;
    const advance = (ms: number) => {
      const end = now + ms;
      while (now < end) world.tick(now += TICK_MS);
    };
    const hp = () => world.getMonster(monster)!.hp;
    const before = hp();
    if (mode === 'wasd') {
      s.call('onMouseSkill', 0, 20, 30);
      s.call('onMouseRelease', 0);
    } else expect(s.call('onAttackPick', 20, 30)).toBe(false);
    s.call('chaseTarget', 0);
    expect(s.messages).toEqual([{ t: 'target', id: monster, seq: 1 }]);
    dispatch(now);
    advance(TICK_MS);
    expect(hp()).toBe(before);
    expect(world.getPlayer(player)!.z).toBe(self.z);

    keyboard.press('KeyW'); s.call('beginKeyboard'); s.call('updateKeyboard', now, true);
    dispatch(now);
    advance(500);
    const inRange = hp();
    expect(world.getPlayer(player)!.z).toBeLessThan(self.z);
    expect(inRange).toBeLessThan(before);
    keyboard.release('KeyW'); s.call('stopKeyboardOrder', now);
    dispatch(now);
    advance(PLAYER_ATTACK_INTERVAL_MS);
    expect(hp()).toBeLessThan(inRange);
    s.call('cancelSelectedTarget');
    dispatch(now);
    const cancelled = hp();
    advance(PLAYER_ATTACK_INTERVAL_MS);
    expect(hp()).toBe(cancelled);
  });

  it('WASD 跑动中左键点空地先锁定近怪再出手，首击由服务器扣血，松开仍能跑动', () => {
    const s = meleeSetup(1.5);
    const { world, player, monster, dispatch, keyboard } = s;
    Reflect.set(s.game, 'pickAt', () => 0);
    keyboard.press('KeyW'); s.call('beginKeyboard'); s.call('updateKeyboard', 0, true);
    dispatch(0);
    world.tick(TICK_MS); s.local.update(TICK_MS / 1000, TICK_MS);
    const before = world.getMonster(monster)!.hp, z = world.getPlayer(player)!.z;
    expect(z).toBeLessThan(self.z);
    s.call('onMouseSkill', 0, 20, 30);
    s.call('onMouseRelease', 0);
    expect(s.messages).toEqual([
      { t: 'target', id: monster, seq: 2, manual: true, stopMove: undefined },
      { t: 'attack', pressed: true, direction: { x: 0, z: -1 } },
      { t: 'attack', pressed: false },
    ]);
    dispatch(TICK_MS);
    expect(world.getMonster(monster)!.hp).toBeLessThan(before);
    expect(Reflect.get(s.game, 'selectedId')).toBe(monster);
    expect(s.auto.active).toBe(false);
    expect(s.local.hasMovement).toBe(true);
    world.tick(TICK_MS * 2);
    expect(world.getPlayer(player)!.z).toBeLessThan(z);
  });

  it('鼠标走位中左键补选保留路线，跳过玩家、被拒绝的怪和隔墙目标，按战斗半径与编号选最近怪', () => {
    const s = gameSetup(), auto = setup([[102, 100]]);
    auto.reject(3, performance.now());
    const remotes = new Map<number, AutoAttackTarget & { faction?: string }>([
      [1, { ...s.remote, kind: 'player', faction: 'tidebound', x: 101 }],
      [2, { ...s.remote, x: 101, dead: true }], [3, { ...s.remote, x: 101 }],
      [4, { ...s.remote, x: 103.5 }], [5, { ...s.remote, x: self.x, z: 105 }],
      [7, { ...s.remote, x: self.x, z: 106.5, combatRadius: 2 }],
      [6, { ...s.remote, x: self.x, z: 106.5, combatRadius: 2 }],
    ]);
    Object.assign(s.game, { pickAt: () => 0, attackAim: () => ({ x: 1, z: 0 }), autoAttack: auto, remotes });
    s.call('onMoveInput', self.x, self.z - 5);
    const path = s.local.path;
    s.messages.length = 0;
    expect(s.call('onAttackPick', 20, 30)).toBe(true);
    s.call('chaseTarget', 1500);
    expect(s.messages).toEqual([{ t: 'target', id: 6, seq: 2, manual: true, stopMove: undefined }]);
    expect(s.local.path).toBe(path);
    expect(s.local.hasMovement).toBe(true);
  });

  it('跑动中优先攻击点中的敌人，再点空地和按住续报都不会改选更近的怪', () => {
    const s = gameSetup({ mainHand: 'mage_staff_1' });
    const pickAt = vi.fn().mockReturnValueOnce(7).mockReturnValue(0);
    s.remote.x = self.x + 11;
    Reflect.get(s.game, 'remotes').set(8, { ...s.remote, x: self.x + 1 });
    Object.assign(s.game, { pickAt, mouseAttackSlot: null });
    Object.assign(s.hud, { mouseAction: () => ({ kind: 'attack' }) });
    (Reflect.get(s.game, 'keyboard') as KeyboardMovement).press('KeyW');
    s.call('onMouseSkill', 0, 20, 30);
    s.call('onMouseRelease', 0);
    s.call('onMouseSkill', 0, 20, 30);
    s.call('onMouseHold', 0);
    expect(pickAt).toHaveBeenCalledTimes(2);
    expect(s.messages.filter(m => m.t === 'target')).toEqual([{ t: 'target', id: 7, seq: 1 }]);
    expect(s.messages.filter(m => m.t === 'attack' && m.pressed)).toHaveLength(3);
  });

  it.each(['站定', '射程外', '安全区', '右键普攻', '只有敌方玩家'])('%s时点空地保留原空挥方向，不提交目标', reason => {
    const s = gameSetup({});
    Object.assign(s.game, { pickAt: () => 0, attackAim: () => ({ x: 0, z: 1 }) });
    if (reason !== '站定') s.local.requestMove(self.x, self.z - 5);
    if (reason !== '射程外') s.remote.x = self.x + 1;
    if (reason === '安全区') Reflect.set(s.game, 'autoAttack', setup([], () => true));
    if (reason === '只有敌方玩家') Object.assign(s.remote, { kind: 'player', faction: 'tidebound' });
    expect(s.call('onAttackPick', 20, 30, reason === '右键普攻' ? 1 : 0)).toBe(true);
    s.call('sendAttack', true);
    expect(s.messages).toEqual([{ t: 'attack', pressed: true, direction: { x: 0, z: 1 } }]);
  });

  it('左键已绑定技能时，跑动点空地只释放原技能', () => {
    const s = gameSetup(), useSkill = vi.fn();
    Object.assign(s.game, { pickAt: () => 0, mouseAttackSlot: null, useSkill });
    Object.assign(s.hud, { mouseAction: () => ({ kind: 'skill', id: 'dodge' }) });
    s.local.requestMove(self.x, self.z - 5);
    s.call('onMouseSkill', 0, 20, 30);
    expect(useSkill).toHaveBeenCalledWith('dodge');
    expect(s.messages).toEqual([]);
  });

  it('选敌入口跳过友方、尸体并选择最近的可攻击目标，随后自动追击', () => {
    const s = gameSetup();
    s.auto.enabled = false;
    s.remote.x = s.remote.view.root.position.x = 120.5;
    const remotes = Reflect.get(s.game, 'remotes') as Map<number, typeof s.remote & { faction?: string }>;
    remotes.set(8, { ...s.remote, kind: 'player', faction: 'stonewatch', x: 101.5, view: { root: { position: { x: 101.5, z: self.z } } } });
    remotes.set(9, { ...s.remote, kind: 'player', faction: 'tidebound', x: 112.5, view: { root: { position: { x: 112.5, z: self.z } } } });
    remotes.set(10, { ...s.remote, dead: true, x: 102.5 });
    expect(s.call('selectNearestTarget')).toBe(true);
    expect(s.messages[0]).toMatchObject({ t: 'target', id: 9, manual: undefined });
    s.call('chaseTarget', 1000);
    expect(s.messages.at(-1)).toEqual({ t: 'moveTo', x: 112.5, z: self.z });
    expect(Reflect.get(s.game, 'manualTarget')).toBe(false);
  });

  it('同距离按编号固定选择，无有效敌人时不清除原目标', () => {
    const s = gameSetup();
    const remotes = Reflect.get(s.game, 'remotes') as Map<number, typeof s.remote>;
    remotes.set(6, { ...s.remote, view: { root: { position: { x: s.remote.x, z: self.z } } } });
    expect(s.call('selectNearestTarget')).toBe(true);
    expect(s.messages.at(-1)).toMatchObject({ t: 'target', id: 6 });
    s.remote.dead = true;
    remotes.get(6)!.dead = true;
    const count = s.messages.length;
    expect(s.call('selectNearestTarget')).toBe(false);
    expect(s.messages).toHaveLength(count);
  });

  it('左键普攻在射程内可以立即出手，目标走远后保留自动攻击且不追击', () => {
    const s = gameSetup();
    const spawn = vi.fn();
    Object.assign(s.game, { pickAt: () => 7, floating: { spawn } });
    s.remote.x = s.remote.view.root.position.x = 102.5;
    expect(s.call('onAttackPick', 20, 30)).toBe(true);
    expect(s.messages).toEqual([{ t: 'target', id: 7, seq: 1 }]);
    s.call('chaseTarget', 1000);
    expect(s.messages.filter(message => message.t === 'moveTo')).toHaveLength(0);
    s.remote.x = s.remote.view.root.position.x = 120.5;
    expect(s.call('onAttackPick', 20, 30)).toBe(false);
    s.call('chaseTarget', 1500);
    expect(s.messages).toHaveLength(1);
    expect(spawn).not.toHaveBeenCalled();
  });

  it.each(['右键普攻', '左键技能', '空闲索敌'])('左键点中%s已选中的同一目标，接管锁定并在射程内自动普攻', origin => {
    const s = gameSetup();
    Object.assign(s.game, { pickAt: () => 7, mouseAttackSlot: null, useSkill: vi.fn() });
    Object.assign(s.hud, { mouseAction: () => origin === '左键技能' ? { kind: 'skill', id: 'dodge' } : { kind: 'attack' } });
    if (origin === '空闲索敌') {
      s.call('acquireAutoTarget', 10000);
      expect(s.auto.active).toBe(true);
    } else {
      const slot = origin === '左键技能' ? 0 : 1;
      s.call('onMouseSkill', slot, 20, 30);
      s.call('onMouseRelease', slot);
      expect(s.messages[0]).toMatchObject({ t: 'target', id: 7, manual: true });
    }
    s.remote.x = self.x + 15;
    expect(s.call('onAttackPick', 20, 30)).toBe(false);
    expect(s.messages.at(-1)).toEqual({ t: 'target', id: 7, seq: 2 });
    expect(s.auto.active).toBe(false);
    s.call('chaseTarget', 11000);
    expect(s.messages.at(-1)).toMatchObject({ t: 'target', id: 7, seq: 2 });
  });

  it('右键与触摸点敌都追击并交给服务器自动出手', () => {
    const s = gameSetup();
    Object.assign(s.game, { pickAt: () => 7 });
    s.remote.x = s.remote.view.root.position.x = 120.5;
    expect(s.call('onPick', 20, 30, 'mouse')).toBe(true);
    expect(s.messages[0]).toMatchObject({ t: 'target', id: 7, manual: undefined });
    s.call('chaseTarget', 1000);
    expect(s.messages.at(-1)).toEqual({ t: 'moveTo', x: 120.5, z: self.z });
    s.call('clearTarget', true);
    s.messages.length = 0;
    expect(s.call('onPick', 20, 30, 'touch')).toBe(true);
    expect(s.messages[0]).toMatchObject({ t: 'target', id: 7, manual: undefined });
    s.call('chaseTarget', 2000);
    expect(s.messages.at(-1)).toEqual({ t: 'moveTo', x: 120.5, z: self.z });
  });

  it('仅手动出手的目标在 WASD 接管和停步后仍保持手动模式', () => {
    const s = gameSetup(), keyboard = Reflect.get(s.game, 'keyboard') as KeyboardMovement;
    s.call('selectTarget', 7, s.remote, false, 'manual');
    keyboard.press('KeyW'); s.call('beginKeyboard'); s.call('updateKeyboard', 1000, true);
    keyboard.release('KeyW'); s.call('stopKeyboardOrder');
    const targets = s.messages.filter(message => message.t === 'target');
    expect(targets).toHaveLength(3);
    expect(targets.every(message => message.manual === true)).toBe(true);
    expect(targets.slice(1).every(message => message.stopMove === true)).toBe(true);
  });

  it('再次右键同一目标会从手动出手切回自动攻击', () => {
    const s = gameSetup();
    Object.assign(s.game, { pickAt: () => 7 });
    s.call('selectTarget', 7, s.remote, false, 'manual');
    expect(Reflect.get(s.game, 'manualTarget')).toBe(true);
    expect(s.call('onPick', 20, 30, 'mouse')).toBe(true);
    expect(s.messages.at(-1)).toMatchObject({ t: 'target', id: 7, manual: undefined });
    expect(Reflect.get(s.game, 'manualTarget')).toBe(false);
  });

  it('右键追击途中左键攻击同一目标保留移动和自动出手', () => {
    const s = gameSetup();
    Object.assign(s.game, { pickAt: () => 7, floating: { spawn: vi.fn() } });
    s.call('onPick', 20, 30, 'mouse');
    expect(s.local.requestMove(105.5, self.z)).toBe(true);
    expect(s.local.hasMovement).toBe(true);
    s.remote.x = s.remote.view.root.position.x = 104.5;
    const targetOrders = s.messages.filter(message => message.t === 'target').length;
    expect(s.call('onAttackPick', 20, 30)).toBe(true);
    expect(s.local.hasMovement).toBe(true);
    expect(s.messages.filter(message => message.t === 'target')).toHaveLength(targetOrders);
    expect(Reflect.get(s.game, 'manualTarget')).toBe(false);
    expect((Reflect.get(s.game, 'targeting') as Targeting).targetId).toBe(7);
  });
});

describe('键盘与摇杆移动接入', () => {
  it.each(['keyboard', 'joystick'] as const)('%s 跨越帧间隔松开，按收包时长停步并忽略旧位置', input => {
    const s = gameSetup(), keyboard = Reflect.get(s.game, 'keyboard') as KeyboardMovement;
    const world = new World(s.map, () => .5);
    const acks: Extract<ServerMsg, { t: 'moveStopped' }>[] = [];
    const id = world.join('走位', { send(msg) { if (msg.t === 'moveStopped') acks.push(msg); } }, 0, self);
    let now = 7;
    vi.spyOn(performance, 'now').mockImplementation(() => now);
    const send = (msg: ClientMsg) => {
      const m = decodeClientMsg(encode(msg))!;
      if (m.t === 'moveTo') {
        expect(m).toEqual({ t: 'moveTo', x: self.x, z: self.z - 4, [input]: true });
        return world.moveTo(id, m.x, m.z, now + 20, m.keyboard || m.joystick);
      }
      if (m.t === 'target') world.setTarget(id, m.id, m.seq, m.stopMove, m.manual, now + 20);
      return true;
    };
    Reflect.set(s.game, 'net', { send });
    if (input === 'joystick') s.call('onJoystickChange', { x: 0, z: -1 });
    else { keyboard.press('KeyW'); s.call('beginKeyboard'); s.call('updateKeyboard', now, true); }
    for (now = 50; now <= 200; now += 50) world.tick(now);
    now = 232;
    if (input === 'joystick') s.call('onJoystickChange', null);
    else { keyboard.release('KeyW'); s.call('stopKeyboardOrder'); }
    const end = self.z - .225 * MOVE_SPEED;
    s.local.onServerState(self.x, self.z, false, 240);
    s.local.update(.1, 250);
    expect(s.local.display.z).toBeCloseTo(end, 8);
    world.tick(250); world.tick(300);
    expect(acks).toHaveLength(1);
    expect(acks[0].z).toBeCloseTo(end, 8);
    s.game.handleMessage(acks[0]);
    s.local.onServerState(self.x, self.z, false, 350, acks[0].time);
    s.local.update(.1, 350);
    expect(s.local).toMatchObject({ moving: false, correcting: false, corrections: 0 });
    expect(s.local.display.z).toBeCloseTo(end, 8);
  });

  it('按下与松开之间只预测有效时间，停步确认前忽略迟到的静止位置', () => {
    const s = gameSetup(), keyboard = Reflect.get(s.game, 'keyboard') as KeyboardMovement;
    let now = 9;
    vi.spyOn(performance, 'now').mockImplementation(() => now);
    keyboard.press('KeyW'); s.call('beginKeyboard'); s.call('updateKeyboard', now, true);
    now = 50; s.local.update(.05, now);
    expect(s.local.z).toBeCloseTo(self.z - .041 * MOVE_SPEED, 8);
    now = 93; keyboard.release('KeyW'); s.call('stopKeyboardOrder');
    now = 100; s.local.update(.05, now);
    const end = self.z - .084 * MOVE_SPEED;
    expect(s.local.display.z).toBeCloseTo(end, 8);
    now = 200; s.local.onServerState(self.x, self.z, false, 100);
    s.local.update(.05, now);
    expect(s.local.display.z).toBeCloseTo(end, 8);
    expect(s.local.correcting).toBe(false);
    s.game.handleMessage({ t: 'moveStopped', seq: 2, time: 150, x: self.x, z: end + .01 });
    s.local.update(.05, 250);
    expect(s.local.display.z).toBeCloseTo(end + .01, 8);
  });

  function runForward(x: number, z: number, yawDegrees: number, frames: number, joystick = false, map = generateMap(20261127)) {
    const pathfinder = new Pathfinder(map);
    const s = gameSetup(), local = new LocalPlayer(map), world = new World(map, () => .5);
    const keyboard = new KeyboardMovement();
    let now = 0, stops = 0, peak = 0, backward = 0, stopOrders = 0;
    vi.spyOn(performance, 'now').mockImplementation(() => now);
    local.place(x, z);
    const id = world.join('走位', { send(msg) {
      if (msg.t !== 'snap') return;
      for (const [who, sx, sz, state] of msg.entities) {
        if (who === id) local.onServerState(Math.round(sx * 50) / 50, Math.round(sz * 50) / 50, state === STATE_MOVING, msg.time);
      }
    } }, 0, { x, z });
    const send = (m: ClientMsg) => {
      if (m.t === 'moveTo') {
        expect(pathfinder.lineOfSight(local.x, local.z, m.x, m.z)).toBe(true);
        return world.moveTo(id, m.x, m.z, now, m.keyboard || m.joystick);
      }
      if (m.t === 'target') {
        if (m.stopMove) stopOrders++;
        world.setTarget(id, m.id, m.seq, m.stopMove, m.manual, now);
      }
      return true;
    };
    Object.assign(s.game, { map, local, keyboard, pathfinder, rig: { yawDegrees }, net: { send } });
    if (joystick) s.call('onJoystickChange', { x: 0, z: -1 });
    else {
      keyboard.press('KeyW');
      s.call('beginKeyboard');
      s.call('updateKeyboard', 0, true);
    }
    const yaw = yawDegrees * Math.PI / 180;
    for (let i = 1; i <= frames; i++) {
      now = i * 1000 / 60;
      s.call('updateKeyboard', now);
      if (i % 3 === 0) world.tick(now);
      const { x: ax, z: az } = local;
      local.update(1 / 60, now);
      const server = world.getPlayer(id)!;
      if (!local.moving) stops++;
      const progress = (x - local.display.x) * Math.sin(yaw) + (z - local.display.z) * Math.cos(yaw);
      peak = Math.max(peak, progress);
      backward = Math.max(backward, peak - progress);
      expect(pathfinder.lineOfSight(ax, az, local.display.x, local.display.z)).toBe(true);
      expect(Math.hypot(server.x - local.x, server.z - local.z)).toBeLessThan(.6);
    }
    expect(local.corrections).toBe(0);
    expect(stopOrders).toBe(1); // 只有接管旧移动时的停步，不能在绕行或接近墙面时提前截断。
    return { peak, stops, backward };
  }

  it.each([[247.5, 333.5], [258.5, 331.5], [192.5, 325.5], [274.088, 324.415]])(
    '在 (%s, %s) 按住 W 连续绕障，同步可见拐点，预测与服务端不分道', (x, z) => {
      expect(runForward(x, z, 45, 210).stops).toBe(0);
    });

  it.each([
    [220.04, 152.28, 45, false], [545.5, 111.5, 225, false],
    [210.03, 149.36, 309, false], [220.04, 152.28, 45, true],
  ] as const)('在 (%s, %s) 连续绕行，贴墙落点不会覆盖有效路线（镜头 %s°，摇杆 %s）', (x, z, yaw, joystick) => {
    const result = runForward(x, z, yaw, 300, joystick);
    expect(result.peak).toBeGreaterThan(27);
    expect(result.stops).toBe(0);
    expect(result.backward).toBeLessThan(.02);
  });

  // 旧岸回归点在新版分汊汇流处落水。保留原场景，另测新东岸。
  it.each([[367.77, 141.32, 45, generateValley14], [380.77, 141.32, 45, generateMap],
    [113.5, 65.5, 225, generateMap]] as const)(
    '在 (%s, %s) 按住 W 靠墙，走完最后一段后停稳，不被静止快照拉回', (x, z, yaw, makeMap) => {
      const map = makeMap(20261127);
      expect(isWalkable(map, x, z)).toBe(true);
      const result = runForward(x, z, yaw, 180, false, map);
      expect(result.peak).toBeGreaterThan(1.5);
      expect(result.stops).toBeGreaterThan(30);
      expect(result.backward).toBeLessThan(.02);
    });

  it('摇杆贴墙绕行时，稍落后的站位仍会碰墙就延后切段，临近拐点才续行且不再寻路', () => {
    const s = gameSetup(), finder = new Pathfinder(s.map);
    s.map.blocked[7 * s.map.size + 6] = 1;
    for (let z = 6; z <= 8; z++) s.map.blocked[z * s.map.size + 4] = 1;
    s.local.place(7.088, 8.415);
    Object.assign(s.game, { rig: { yawDegrees: 45 }, joystickDirection: { x: 0, z: -1 } });
    const search = vi.spyOn(s.local, 'findMovePath');
    s.call('beginKeyboard');
    s.call('updateKeyboard', 0);
    const searches = search.mock.calls.length;
    const orders = () => s.messages.filter(m => m.t === 'moveTo');
    const second = Reflect.get(s.game, 'keyboardRemaining')[0];
    s.call('updateKeyboard', 50);
    expect(finder.lineOfSight(s.local.x, s.local.z, second.x, second.z)).toBe(true);
    expect(orders()).toHaveLength(1);
    s.call('updateKeyboard', 90);
    expect(orders()).toHaveLength(2);
    expect(orders()[1]).toMatchObject({ ...second, joystick: true });
    expect(search).toHaveBeenCalledTimes(searches);
  });

  it.each([[30, 274.088, 324.415], [60, 273.938, 324.565], [90, 274.088, 324.415]])(
    '%i 帧下从 (%s, %s) 摇杆绕墙，收包抖动不触发后台绕墙或停步回拉', (fps, x, z) => {
      const s = gameSetup(), map = generateMap(20261127), local = new LocalPlayer(map);
      const pathfinder = new Pathfinder(map);
      local.place(x, z);
      Object.assign(s.game, { map, local, pathfinder, rig: { yawDegrees: 45 }, joystickDirection: { x: 0, z: -1 } });
      s.call('beginKeyboard');
      let now = 0;
      const queue: { at: number; msg: ClientMsg }[] = [];
      Reflect.set(s.game, 'net', { send(msg: ClientMsg) {
        queue.push({ at: now + 90 + 15 * Math.sin(queue.length * 1.31), msg });
        return true;
      } });
      for (let frame = 0; frame < 1.2 * fps; frame++) {
        now = frame * 1000 / fps;
        s.call('updateKeyboard', now);
      }
      now = 1200;
      s.call('stopKeyboardOrder', now);
      const world = new World(map, () => .5, undefined, {
        hasPaths: true, pathCapacity: 8, submit() { throw new Error('服务端从实际位置不能直达拐点'); },
      });
      const acks: Extract<ServerMsg, { t: 'moveStopped' }>[] = [];
      const id = world.join('走位', { send(msg) { if (msg.t === 'moveStopped') acks.push(msg); } }, 0, { x, z });
      const stopAt = queue.at(-1)!.at;
      for (let tick = TICK_MS; tick <= stopAt + TICK_MS; tick += TICK_MS) {
        while (queue.length && queue[0].at <= tick) {
          const { msg, at } = queue.shift()!;
          if (msg.t === 'moveTo') world.moveTo(id, msg.x, msg.z, at, msg.joystick);
          if (msg.t === 'target') world.setTarget(id, msg.id, msg.seq, msg.stopMove, msg.manual, at);
        }
        world.tick(tick);
      }
      expect(acks).toHaveLength(1);
      expect(Math.hypot(acks[0].x - x, acks[0].z - z)).toBeGreaterThan(5);
      expect(Math.hypot(acks[0].x - local.x, acks[0].z - local.z)).toBeLessThan(.2);
    });

  it('短路段已走完但续行发送失败时停在已提交的落点', () => {
    const s = gameSetup(), keys = Reflect.get(s.game, 'keyboard') as KeyboardMovement;
    const bend = { x: self.x, z: self.z - .2 };
    vi.spyOn(s.local, 'findMovePath').mockReturnValueOnce([self, bend, { x: self.x, z: self.z - 4 }]);
    keys.press('KeyW');
    s.call('beginKeyboard');
    s.call('updateKeyboard', 0);
    s.local.update(.01, 10);
    expect(s.local.moving).toBe(true);
    const send = vi.fn(() => false);
    Reflect.set(s.game, 'net', { send });
    s.call('updateKeyboard', 50);
    expect(send).toHaveBeenCalledTimes(1);
    expect(s.local).toMatchObject({ ...bend, moving: false, path: null });
  });

  it.each(['手机摇杆', 'WASD'])('%s 刚续到短拐点时重算同一落点，只更新后面的路线', input => {
    const s = gameSetup(), keys = Reflect.get(s.game, 'keyboard') as KeyboardMovement;
    const first = { x: self.x, z: self.z - 1 }, second = { x: self.x, z: self.z - 2 };
    const old = { x: self.x - 1, z: self.z - 3 }, next = { x: self.x + 1, z: self.z - 3 };
    const find = vi.spyOn(s.local, 'findMovePath')
      .mockReturnValueOnce([self, first, second, old])
      .mockReturnValueOnce([{ x: self.x, z: self.z - .9 }, second, next]);
    if (input === '手机摇杆') Reflect.set(s.game, 'joystickDirection', { x: 0, z: -1 });
    else keys.press('KeyW');
    s.call('beginKeyboard');
    for (const at of [0, 120, 150, 280]) s.call('updateKeyboard', at);
    expect(find).toHaveBeenCalledTimes(2);
    const flag = input === '手机摇杆' ? { joystick: true } : { keyboard: true };
    expect(s.messages.filter(m => m.t === 'moveTo')).toEqual(
      [first, second, next].map(point => ({ t: 'moveTo', ...flag, ...point })));
  });

  it('一次寻路保留多个短拐点，逐段发送，改向后不再续走旧路线', () => {
    const s = gameSetup(), keys = Reflect.get(s.game, 'keyboard') as KeyboardMovement;
    const first = { x: self.x + .2, z: self.z }, second = { x: self.x + .4, z: self.z - .1 };
    const third = { x: self.x + .4, z: self.z - .3 }, end = { x: self.x, z: self.z - 4 };
    const find = vi.spyOn(s.local, 'findMovePath').mockReturnValueOnce([self, first, second, third, end]);
    keys.press('KeyW');
    s.call('beginKeyboard');
    for (const [i, goal] of [first, second, third].entries()) {
      s.call('updateKeyboard', i * 30);
      expect(s.messages.at(-1)).toEqual({ t: 'moveTo', keyboard: true, ...goal });
      s.local.update(.03, i * 30 + 30);
    }
    expect(find).toHaveBeenCalledTimes(1);
    keys.release('KeyW');
    keys.press('KeyS');
    s.call('updateKeyboard', 90, true);
    expect(s.messages.at(-1)).toEqual({ t: 'moveTo', keyboard: true, x: s.local.x, z: s.local.z + 4 });
    s.call('updateKeyboard', 120);
    expect(find).toHaveBeenCalledTimes(2);
    expect(s.messages.filter(m => m.t === 'moveTo')).toHaveLength(4);
  });

  it.each([['KeyQ', -1], ['KeyE', 1]] as const)('按 %s 沿屏幕斜前方移动并保留目标', (code, side) => {
    const s = gameSetup();
    vi.stubGlobal('HTMLInputElement', class {});
    vi.stubGlobal('HTMLTextAreaElement', class {});
    vi.stubGlobal('HTMLElement', class {});
    s.call('selectTarget', 7, s.remote, false);
    const event = Object.assign(new Event('keydown', { cancelable: true }), {
      key: code === 'KeyQ' ? 'q' : 'e', code, repeat: false,
      ctrlKey: false, metaKey: false, altKey: false, isComposing: false,
    });
    s.call('handleKeyDown', event);
    expect(event.defaultPrevented).toBe(true);
    const move = s.messages.at(-1);
    expect(move?.t).toBe('moveTo');
    if (move?.t !== 'moveTo') return;
    expect(move.x).toBeCloseTo(self.x + side * 4 * Math.SQRT1_2);
    expect(move.z).toBeCloseTo(self.z - 4 * Math.SQRT1_2);
    expect((Reflect.get(s.game, 'targeting') as Targeting).targetId).toBe(7);
  });

  it('战斗中按 WASD 立即接管移动并保留目标，松键不自动追击，重选目标才续追', () => {
    const s = gameSetup(), keyboard = Reflect.get(s.game, 'keyboard') as KeyboardMovement;
    s.remote.x = s.remote.view.root.position.x = 120.5;
    s.call('selectTarget', 7, s.remote, false);
    s.call('chaseTarget', 1000);
    expect(s.messages.at(-1)).toEqual({ t: 'moveTo', x: 120.5, z: self.z });
    keyboard.press('KeyW'); s.call('beginKeyboard'); s.call('updateKeyboard', 1050, true);
    expect((Reflect.get(s.game, 'targeting') as Targeting).targetId).toBe(7);
    expect(s.messages).toContainEqual({ t: 'target', id: 7, seq: 2, stopMove: true });
    expect(s.messages.at(-1)).toMatchObject({ t: 'moveTo', z: self.z - 4 });
    keyboard.release('KeyW'); s.call('stopKeyboardOrder');
    const count = s.messages.length;
    s.call('chaseTarget', 2000);
    expect(s.messages).toHaveLength(count);
    expect((Reflect.get(s.game, 'targeting') as Targeting).targetId).toBe(7);
    s.call('selectTarget', 7, s.remote, false);
    s.call('chaseTarget', 2050);
    expect(s.messages.at(-1)).toEqual({ t: 'moveTo', x: 120.5, z: self.z });
  });

  it('按 W 接管旧路线并朝屏幕上方跑，松键只提交一次停步', () => {
    const s = gameSetup();
    s.call('onMoveInput', 104.5, self.z);
    const keyboard = Reflect.get(s.game, 'keyboard') as KeyboardMovement;
    keyboard.press('KeyW');
    s.call('beginKeyboard');
    expect(s.messages).toContainEqual({ t: 'cancelInteraction' });
    s.call('updateKeyboard', 1000, true);
    expect(s.messages.at(-1)).toEqual({ t: 'moveTo', keyboard: true, x: self.x, z: self.z - 4 });
    expect(s.local.path).not.toBeNull();
    keyboard.release('KeyW');
    s.call('stopKeyboardOrder');
    expect(s.messages.at(-1)).toMatchObject({ t: 'target', id: 0, stopMove: true });
    const count = s.messages.length;
    s.call('stopKeyboardOrder');
    expect(s.messages).toHaveLength(count);
  });

  it('持续按 W 会在短目标到达前续行，不会跑四米就停', () => {
    const s = gameSetup(), keyboard = Reflect.get(s.game, 'keyboard') as KeyboardMovement;
    keyboard.press('KeyW');
    s.call('beginKeyboard');
    for (let now = 0; now <= 2000; now += 50) {
      s.call('updateKeyboard', now);
      s.local.update(.05, now, Reflect.get(s.game, 'moveGoal'));
    }
    expect(s.messages.filter(message => message.t === 'moveTo').length).toBeGreaterThanOrEqual(3);
    expect(s.local.z).toBeLessThan(self.z - 8);
  });

  it('脚步声跟着跑步周期，改向保留半步进度，停下后不再响', () => {
    const s = gameSetup(), play = vi.fn();
    const view = Reflect.get(s.game, 'selfView');
    Reflect.set(s.game, 'sound', { play });
    s.call('updateSteps', .01);
    view.stepSeconds = .5;
    s.local.moving = true;
    s.call('updateSteps', .15);
    expect(play).toHaveBeenCalledWith('bareGrass');
    s.call('updateSteps', .25);
    view.stepSeconds = .3;
    s.call('updateSteps', .14);
    expect(play).toHaveBeenCalledTimes(1);
    s.call('updateSteps', .02);
    expect(play).toHaveBeenCalledTimes(2);
    s.local.moving = false;
    s.call('updateSteps', .5);
    expect(play).toHaveBeenCalledTimes(2);
  });

  it('慢帧间跑完整段时即使没有采到跑姿也只补一声，停步不补播', () => {
    const s = gameSetup(), play = vi.fn();
    Reflect.set(s.game, 'sound', { play });
    Reflect.get(s.game, 'selfView').footAudioReady = true;
    s.call('updateSteps', .01);
    const keys = Reflect.get(s.game, 'keyboard') as KeyboardMovement;
    keys.press('KeyW');
    s.call('beginKeyboard');
    s.call('updateKeyboard', 0, true);
    for (const now of [900, 1800]) {
      const z = s.local.z;
      s.call('updateKeyboard', now);
      s.local.update(.1, now, Reflect.get(s.game, 'moveGoal'), true);
      expect(s.local.moving).toBe(false);
      expect(z - s.local.z).toBeCloseTo(4);
      s.call('updateSteps', .1, z - s.local.z);
    }
    s.call('stopKeyboardOrder', 1800);
    s.call('updateSteps', .1, 0);
    expect(play.mock.calls).toEqual([['bareGrass'], ['bareGrass']]);
  });

  it('有骨骼但漏掉接触时按步频补声，真实接触优先，落地与位置纠正不重复响', () => {
    const s = gameSetup({ feet: 'scavenger_feet' }), play = vi.fn();
    const view = Reflect.get(s.game, 'selfView');
    Reflect.set(s.game, 'sound', { play });
    s.call('updateSteps', .01);
    view.stepSeconds = .4;
    view.footAudioReady = true;
    s.local.moving = true;
    const tick = (dt: number, landing?: boolean) => {
      if (landing !== undefined) Reflect.set(s.game, 'footfall', { cue: 'stepWood', landing });
      s.call('updateSteps', dt);
    };
    tick(.1);
    tick(.1, false);
    expect(play).toHaveBeenCalledExactlyOnceWith('stepWood');
    for (let i = 0; i < 5; i++) tick(.1);
    expect(play.mock.calls).toEqual([['stepWood'], ['stepGrass']]);
    tick(.01, false);
    expect(play).toHaveBeenCalledTimes(2);
    tick(.1);
    tick(.1);
    tick(.1, false);
    expect(play).toHaveBeenCalledTimes(3);
    s.local.display.yaw = 0;
    tick(.5, false);
    tick(.5);
    expect(play).toHaveBeenCalledTimes(3);
    s.local.display.yaw = undefined;
    tick(.01, true);
    tick(.05, false);
    expect(play.mock.calls.slice(3)).toEqual([['stepWood'], ['land']]);
    Reflect.set(s.local, 'following', true);
    tick(.5, false);
    tick(.5);
    s.local.moving = false;
    tick(.5);
    expect(play).toHaveBeenCalledTimes(5);
  });

  it('W 按住时快速按下和松开 D，两次改向都立即替换原路线', () => {
    const s = gameSetup(), keys = Reflect.get(s.game, 'keyboard') as KeyboardMovement;
    keys.press('KeyW'); s.call('beginKeyboard'); s.call('updateKeyboard', 0, true);
    keys.press('KeyD'); s.call('updateKeyboard', 20, true);
    expect(s.messages.at(-1)).toMatchObject({ t: 'moveTo', x: self.x + 4 * Math.SQRT1_2 });
    keys.release('KeyD'); s.call('updateKeyboard', 45, true);
    expect(s.local.x).toBeCloseTo(self.x + .025 * MOVE_SPEED * Math.SQRT1_2);
    expect(s.local.z).toBeCloseTo(self.z - (.020 + .025 * Math.SQRT1_2) * MOVE_SPEED);
    expect(s.messages.at(-1)).toEqual({ t: 'moveTo', keyboard: true, x: s.local.x, z: s.local.z - 4 });
    expect(s.messages.filter(m => m.t === 'moveTo')).toHaveLength(3);
  });

  it.each(['手机摇杆', 'WASD'])('%s 持续按住会绕过树或房屋，所有路段均可通行且松开即停', input => {
    const s = gameSetup(), finder = new Pathfinder(s.map);
    for (let x = 102; x <= 104; x++)
      for (let z = 99; z <= 101; z++) s.map.blocked[z * s.map.size + x] = 1;
    const keyboard = Reflect.get(s.game, 'keyboard') as KeyboardMovement;
    if (input === '手机摇杆') Reflect.set(s.game, 'joystickDirection', { x: 1, z: 0 });
    else keyboard.press('KeyD');
    s.call('beginKeyboard');
    for (let now = 0; now <= 3000; now += 50) {
      s.call('updateKeyboard', now);
      const from = { x: s.local.x, z: s.local.z };
      s.local.update(.05, now);
      expect(finder.lineOfSight(from.x, from.z, s.local.x, s.local.z)).toBe(true);
    }
    expect(s.local.x).toBeGreaterThan(109);
    if (input === '手机摇杆') s.call('onJoystickChange', null);
    else { keyboard.release('KeyD'); s.call('stopKeyboardOrder'); }
    const stopped = { x: s.local.x, z: s.local.z };
    s.local.update(.2, 3200);
    expect({ x: s.local.x, z: s.local.z }).toEqual(stopped);
    expect(s.messages.at(-1)).toMatchObject({ t: 'target', stopMove: true });
  });

  it.each(['手机摇杆', 'WASD'])('%s 贴住不可绕过的长墙时重试有节流，反向输入仍可离开', input => {
    const s = gameSetup(), keyboard = Reflect.get(s.game, 'keyboard') as KeyboardMovement;
    vi.spyOn(performance, 'now').mockReturnValue(150);
    for (let z = 0; z < s.map.size; z++) s.map.blocked[z * s.map.size + 102] = 1;
    s.local.place(101.9, self.z);
    if (input === '手机摇杆') Reflect.set(s.game, 'joystickDirection', { x: 1, z: 0 });
    else keyboard.press('KeyD');
    s.call('beginKeyboard');
    const find = vi.spyOn(s.local, 'findMovePath');
    for (let now = 0; now < 150; now += 10) s.call('updateKeyboard', now);
    expect(find).toHaveBeenCalledTimes(5);
    expect(s.local.hasMovement).toBe(false);
    if (input === '手机摇杆') s.call('onJoystickChange', { x: -1, z: 0 });
    else { keyboard.release('KeyD'); keyboard.press('KeyA'); s.call('updateKeyboard', 149, true); }
    s.local.update(.1, 300);
    expect(s.local.x).toBeLessThan(101.9);
  });

  it('双方都用服务器确认的跳跃终点，旁观者等插值位置赶上才显示脚印', () => {
    const s = gameSetup();
    vi.spyOn(performance, 'now').mockReturnValue(1000);
    s.serverNow.mockReturnValue(5000);
    const other = { turnTo: vi.fn(), setCombatPose: vi.fn() };
    Object.assign(s.remote.view, other);
    const to = { x: self.x + 3.25, z: self.z };
    const motion = { skill: 'jump', from: self, to, start: 4900, until: 5700 };
    s.call('applyCombatMotion', 1, motion);
    s.call('applyCombatMotion', 7, motion);
    expect(s.call('viewOf', 1).setCombatPose).toHaveBeenCalledWith('jump', 1700, 800, { ...to, at: 1700 });
    expect(other.setCombatPose).toHaveBeenCalledWith('jump', 1700, 800, { ...to, at: 1700 + INTERP_DELAY_MS });
  });

  it('持续按 W 时跳过四米短目标，落地继续跑向新目标', () => {
    const s = gameSetup(), keyboard = Reflect.get(s.game, 'keyboard') as KeyboardMovement;
    let now = 0;
    vi.spyOn(performance, 'now').mockImplementation(() => now);
    s.serverNow.mockImplementation(() => now);
    keyboard.press('KeyW'); s.call('beginKeyboard'); s.call('updateKeyboard', now, true);
    expect(s.messages.at(-1)).toEqual({ t: 'moveTo', keyboard: true, x: self.x, z: self.z - 4 });
    now = 50; s.local.update(.05, now, Reflect.get(s.game, 'moveGoal'));
    s.call('useSkill', 'jump');
    const from = { x: s.local.x, z: s.local.z };
    const motion = { skill: 'jump' as const, from, to: { x: from.x, z: from.z - 6 },
      start: now, until: now + SKILLS.jump.durationMs };
    now = 100; s.call('applyCombatMotion', 1, motion);
    now = 200; s.call('updateKeyboard', now);
    expect(s.messages.at(-1)).toEqual({ t: 'moveTo', keyboard: true, x: motion.to.x, z: motion.to.z - 4 });
    s.local.update(.1, motion.until + 10, Reflect.get(s.game, 'moveGoal'));
    expect(s.local.z).toBeLessThan(motion.to.z);
    expect(s.local.moving).toBe(true);
  });

  it.each(['keyboard', 'joystick'] as const)('%s 实际已落地但还没画下一帧时松手，保留落地后的二十毫秒', input => {
    const s = gameSetup(), keyboard = Reflect.get(s.game, 'keyboard') as KeyboardMovement;
    let now = 0;
    vi.spyOn(performance, 'now').mockImplementation(() => now);
    s.serverNow.mockImplementation(() => now);
    const to = { x: self.x, z: self.z - 2 };
    s.call('applyCombatMotion', 1, { skill: 'jump', from: self, to, start: 0, until: 800 });
    now = 710;
    if (input === 'joystick') s.call('onJoystickChange', { x: 0, z: -1 });
    else { keyboard.press('KeyW'); s.call('beginKeyboard'); s.call('updateKeyboard', now, true); }
    expect(s.messages.at(-1)).toEqual({ t: 'moveTo', [input]: true, x: to.x, z: to.z - 4 });
    s.local.update(.05, now, Reflect.get(s.game, 'moveGoal'), true);
    now = 820;
    if (input === 'joystick') s.call('onJoystickChange', null);
    else { keyboard.release('KeyW'); s.call('stopKeyboardOrder'); }
    s.local.update(.1, 850);
    expect(s.local.z).toBeCloseTo(to.z - .02 * MOVE_SPEED, 8);
    expect(s.local.moving).toBe(false);
  });

  it.each(['起跳确认前', '腾空中'] as const)('松开方向键后不在落地时续跑：%s', when => {
    const s = gameSetup(), keyboard = Reflect.get(s.game, 'keyboard') as KeyboardMovement;
    vi.spyOn(performance, 'now').mockReturnValue(1000);
    s.serverNow.mockReturnValue(1000);
    keyboard.press('KeyW');
    s.call('beginKeyboard');
    s.call('updateKeyboard', 1000);
    s.local.update(.05, 1050, Reflect.get(s.game, 'moveGoal'));
    s.call('useSkill', 'jump');
    if (when === '起跳确认前') {
      keyboard.release('KeyW');
      s.call('stopKeyboardOrder');
    }
    const motion = {
      skill: 'jump' as const, from: { x: s.local.x, z: s.local.z },
      to: { x: s.local.x, z: s.local.z - 1.95 }, start: 1000, until: 1000 + SKILLS.jump.durationMs,
    };
    s.call('applyCombatMotion', 1, motion);
    if (when === '腾空中') {
      keyboard.release('KeyW');
      s.call('stopKeyboardOrder');
    }
    s.local.update(.05, motion.until + 50, Reflect.get(s.game, 'moveGoal'));
    expect(s.local.z).toBeCloseTo(motion.to.z);
    expect(s.local.path).toBeNull();
    expect(s.messages.at(-1)).toMatchObject({ t: 'target', id: 0, stopMove: true });
  });
});

function runningGame() {
  const s = gameSetup();
  let now = 0;
  vi.spyOn(performance, 'now').mockImplementation(() => now);
  s.serverNow.mockImplementation(() => now);
  function frame(time: number): void {
    const dt = Math.min(.1, (time - now) / 1000);
    now = time;
    s.call('chaseTarget', now);
    s.local.update(dt, now, Reflect.get(s.game, 'moveGoal'));
    if (!s.local.display.preparing) s.call('releasePendingJumpMove');
    s.call('acquireAutoTarget', now);
  }
  return { ...s, frame, moves: () => s.messages.filter(m => m.t === 'moveTo') };
}

describe('手动跳跃与后续操作', () => {
  it('射程内有怪物时先执行落地续跑，抵达目的地后才自动选敌', () => {
    const s = runningGame(), goal = { x: 114.5, z: self.z };
    s.call('onMoveInput', goal.x, goal.z);
    const start = 1250, until = start + SKILLS.jump.durationMs;
    for (let t = 50; t <= start; t += 50) s.frame(t);
    const from = { x: s.local.x, z: s.local.z }, to = { x: from.x + 1.95, z: from.z };
    s.call('useSkill', 'jump');
    s.frame(start + 30);
    s.game.handleMessage({ t: 'combatMotion', id: 1, motion: { skill: 'jump', from, to, start, until } });
    expect(s.moves()).toEqual([{ t: 'moveTo', ...goal }, { t: 'moveTo', ...goal }]);
    for (const t of [until - 16, until, until + 17]) s.frame(t);
    expect(s.local.x).toBeCloseTo(to.x + .102);
    expect(s.auto.active).toBe(false);
    s.frame(until + TICK_MS + 1);
    expect(s.moves()).toEqual([{ t: 'moveTo', ...goal }, { t: 'moveTo', ...goal }]);
    expect(s.auto.active).toBe(false);
    for (let t = until + 100; t <= until + 1200; t += 50) s.frame(t);
    expect(s.local.x).toBe(goal.x);
    expect(s.auto.active).toBe(true);
  });

  it.each(['沿用原指令', '等待确认时重选', '腾空时重选'] as const)('确认前已跑到原目的地，只在重选时返回该点（%s）', order => {
    const s = runningGame(), goal = { x: self.x + .6, z: self.z };
    s.call('onMoveInput', goal.x, goal.z);
    s.frame(80); s.call('useSkill', 'jump');
    s.frame(120);
    expect(s.local.x).toBe(goal.x);
    if (order === '等待确认时重选') s.call('onMoveInput', goal.x, goal.z);
    const start = 120, until = start + SKILLS.jump.durationMs;
    // 服务端起点略偏，本地先抵达也应结束旧指令。
    const from = { x: goal.x, z: goal.z + .25 }, to = { x: from.x + 1.95, z: from.z };
    s.game.handleMessage({ t: 'combatMotion', id: 1, motion: { skill: 'jump', from, to, start, until } });
    s.frame(start + 350);
    if (order === '腾空时重选') s.call('onMoveInput', goal.x, goal.z);
    const before = s.moves().length;
    s.frame(until + TICK_MS); s.frame(until + TICK_MS + 50);
    if (order === '沿用原指令') {
      expect(s.moves()).toHaveLength(before);
      expect(s.local.x).toBe(to.x);
    } else {
      expect(s.moves()).toHaveLength(before);
      expect(s.moves().slice(1)).toEqual([{ t: 'moveTo', ...goal }]);
      expect(s.local.x).toBeLessThan(to.x);
    }
  });

  it.each([0, .5])('确认时仍在跑动，只有在跳跃路线上经过的目的地才算到达（横向偏差 %d 米）', offset => {
    const s = runningGame(), goal = { x: self.x + 1.2, z: self.z };
    s.call('onMoveInput', goal.x, goal.z);
    s.frame(40); s.call('useSkill', 'jump');
    const start = 50, until = start + SKILLS.jump.durationMs;
    const from = { x: self.x, z: self.z + offset }, to = { x: from.x + 1.95, z: from.z };
    s.frame(start);
    expect(s.local.hasMovement).toBe(true);
    s.game.handleMessage({ t: 'combatMotion', id: 1, motion: { skill: 'jump', from, to, start, until } });
    s.frame(until + TICK_MS);
    expect(s.moves().slice(1)).toEqual(offset === 0 ? [] : [{ t: 'moveTo', ...goal }]);
  });

  it('落地解锁后、下一帧之前改点，只发一次新的移动', () => {
    const s = runningGame(), start = 50, until = start + SKILLS.jump.durationMs;
    s.call('onMoveInput', 120, self.z); s.frame(start); s.call('useSkill', 'jump');
    s.game.handleMessage({ t: 'combatMotion', id: 1, motion: { skill: 'jump', from: self, to: { x: self.x + 1.95, z: self.z }, start, until } });
    s.frame(until + 1);
    s.serverNow.mockReturnValue(until + TICK_MS);
    const goal = { x: 110, z: 102 };
    s.call('onMoveInput', goal.x, goal.z);
    s.frame(until + TICK_MS + 16);
    expect(s.moves().slice(1)).toEqual([{ t: 'moveTo', x: 120, z: self.z }, { t: 'moveTo', ...goal }]);
  });

  it('发送成功立即起跳，冷却和发送失败不预测，连续输入只发一次', () => {
    const s = gameSetup(), feedback = vi.fn();
    Reflect.set(s.game, 'showSkillError', feedback);
    s.hud.skillReadyAt.mockReturnValue(Infinity);
    s.call('useSkill', 'jump');
    expect(feedback).toHaveBeenCalledWith('cooldown');
    expect(s.messages).toHaveLength(0);
    s.hud.skillReadyAt.mockReturnValue(0);
    const send = vi.spyOn(Reflect.get(s.game, 'net'), 'send').mockReturnValueOnce(false);
    s.call('useSkill', 'jump'); expect(s.local.display.awaitingReply).toBe(false);
    s.call('useSkill', 'jump'); s.call('useSkill', 'jump');
    expect(send).toHaveBeenCalledTimes(2);
    expect(Reflect.get(s.game, 'selfView').startJumpPrediction).toHaveBeenCalledTimes(1);
    s.game.handleMessage({ t: 'skillError', skill: 'dodge', reason: 'busy' });
    expect(s.local.display.awaitingReply).toBe(true);
    s.game.handleMessage({ t: 'skillError', skill: 'jump', reason: 'blocked' });
    expect(s.local.display.awaitingReply).toBe(false);
    expect(Reflect.get(s.game, 'selfView').cancelJumpPrediction).toHaveBeenCalledTimes(1);
  });

  it.each(['继续跑', '选敌', '查看队友'] as const)('空中改点替换旧指令，落地执行最后的操作（%s）', action => {
    const s = runningGame();
    s.call('onMoveInput', 116, 100); s.call('useSkill', 'jump');
    const motion = { skill: 'jump' as const, from: self, to: { x: self.x + 1.95, z: self.z }, start: 0, until: 800 };
    s.game.handleMessage({ t: 'combatMotion', id: 1, motion });
    const before = s.moves().length;
    s.call('onMoveInput', 113, 104); s.call('onMoveInput', 112, 101);
    s.call('onMoveInput', -120, 101);
    s.game.handleMessage({ t: 'combatMotion', id: 1, motion });
    if (action === '选敌') s.call('selectTarget', 7, s.remote, false);
    if (action === '查看队友') s.call('selectTarget', 8, { ...s.remote, kind: 'player', faction: 'stonewatch' }, false);
    expect(s.moves().slice(before)).toEqual([{ t: 'moveTo', x: 113, z: 104 }, { t: 'moveTo', x: 112, z: 101 }]);
    const count = s.moves().length;
    s.frame(824);
    expect(s.local.path?.at(-1) ?? null).toEqual(action === '继续跑' ? { x: 112, z: 101 } : null);
    expect(s.moves()).toHaveLength(count);
    if (action !== '继续跑') expect(s.messages.at(-1)).toMatchObject({ t: 'target', id: action === '选敌' ? 7 : 0 });
  });

  it('追击中起跳，确认前改看队友，用同一条指令取消目标和续跑', () => {
    const s = runningGame();
    s.call('selectTarget', 7, s.remote, false);
    s.local.requestMove(s.remote.x, s.remote.z);
    s.frame(60); s.call('useSkill', 'jump');
    s.call('selectTarget', 8, { ...s.remote, kind: 'player', faction: 'stonewatch' }, false);
    expect(s.messages.at(-2)).toMatchObject({ t: 'skill', skill: 'jump' });
    expect(s.messages.at(-1)).toMatchObject({ t: 'target', id: 0, stopMove: true });
    const count = s.moves().length;
    s.game.handleMessage({ t: 'combatMotion', id: 1, motion: {
      skill: 'jump', from: self, to: { x: self.x + 4.8, z: self.z }, start: 60, until: 860 } });
    s.frame(880);
    expect(s.moves()).toHaveLength(count);
    expect(s.local.path).toBeNull();
  });

  it.each([false, true])('落地后查看队友只停止续跑，保留后下达的普通移动（已改点 %s）', redirected => {
    const s = runningGame();
    s.call('onMoveInput', 125, self.z); s.frame(100); s.call('useSkill', 'jump');
    s.game.handleMessage({ t: 'combatMotion', id: 1, motion: {
      skill: 'jump', from: self, to: { x: self.x + 4.8, z: self.z }, start: 100, until: 900 } });
    s.frame(930);
    expect(s.local.moving).toBe(true);
    if (redirected) s.call('onMoveInput', 120, 110);
    s.call('selectTarget', 8, { ...s.remote, kind: 'player', faction: 'stonewatch' }, false);
    const goal = redirected ? { x: 120, z: 110 } : null;
    expect(s.local.path?.at(-1) ?? null).toEqual(goal);
    expect(Reflect.get(s.game, 'moveGoal')).toEqual(goal);
    expect(s.messages.at(-1)).toMatchObject({ t: 'target', id: 0, stopMove: redirected ? undefined : true });
  });

  it.each([false, true])('往返 300 毫秒，落地前查看队友最终停在同一位置（先改点 %s）', redirect => {
    const s = gameSetup({}), world = new World(s.map, () => .99);
    let now = 0, until = Infinity, landingX = 0, stopReceivedAt = 0;
    const deliveries = new Map<number, (() => void)[]>();
    function transmit(deliver: () => void): void {
      const at = now + 150;
      if (!deliveries.has(at)) deliveries.set(at, []);
      deliveries.get(at)!.push(deliver);
    }
    vi.spyOn(performance, 'now').mockImplementation(() => now);
    s.serverNow.mockImplementation(() => now);
    const id = world.join('跑跳测试', { send: msg => {
      if (msg.t !== 'combatMotion') return;
      until = msg.motion.until; landingX = msg.motion.to.x;
      transmit(() => s.game.handleMessage(msg));
    } }, 0, self);
    Reflect.set(s.game, 'selfId', id);
    Reflect.set(Reflect.get(s.game, 'net'), 'send', (intent: ClientMsg) => {
      const msg = decodeClientMsg(encode(intent))!;
      transmit(() => {
        if (msg.t === 'moveTo') world.moveTo(id, msg.x, msg.z, now);
        else if (msg.t === 'skill') expect(world.useSkill(id, msg.skill, now, msg.direction)).toBe(true);
        else if (msg.t === 'target') {
          world.setTarget(id, msg.id, msg.seq, msg.stopMove);
          if (msg.stopMove) stopReceivedAt = now;
        }
      });
      return true;
    });
    const ally = { ...s.remote, kind: 'player', faction: 'stonewatch' };
    for (now = 0; now <= 4500; now += 10) {
      if (now === 0) s.call('onMoveInput', 134.5, self.z);
      if (now === 500) s.call('useSkill', 'jump');
      if (redirect && now === until - 80) s.call('onMoveInput', 123.5, self.z);
      if (now === until - 20) s.call('selectTarget', 8, ally, false);
      for (const deliver of deliveries.get(now) ?? []) deliver();
      if (now > 0 && now % TICK_MS === 0) world.tick(now);
      if (now % 100 === 0) {
        const { x, z, moving } = world.getPlayer(id)!, sampledAt = now;
        transmit(() => s.local.onServerState(x, z, moving, sampledAt));
      }
      s.local.update(.01, now, Reflect.get(s.game, 'moveGoal'));
    }
    const player = world.getPlayer(id)!;
    expect(stopReceivedAt).toBe(until + 130);
    expect(player.x).toBeGreaterThan(landingX);
    expect(player.x - landingX).toBeLessThanOrEqual(MOVE_SPEED * .15);
    expect(player.moving).toBe(false);
    expect(s.local).toMatchObject({ x: player.x, z: player.z, moving: false, path: null });
  });

  it.each(['腾空', '落地续跑'])('%s 时点中墙、孤立空地或太远的地点，保留上次有效操作', phase => {
    const s = runningGame(), goal = { x: 125, z: self.z };
    for (let z = 108; z <= 110; z++) for (let x = 113; x <= 115; x++) {
      if (x !== 114 || z !== 109) s.map.blocked[z * s.map.size + x] = 1;
    }
    s.call('onMoveInput', goal.x, goal.z); s.frame(100); s.call('useSkill', 'jump');
    s.game.handleMessage({ t: 'combatMotion', id: 1, motion: {
      skill: 'jump', from: self, to: { x: self.x + 4.8, z: self.z }, start: 100, until: 900 } });
    s.frame(phase === '腾空' ? 500 : 940);
    const count = s.messages.length, path = s.local.path;
    const quest = Reflect.get(s.game, 'quest'), interactions = Reflect.get(s.game, 'interactions');
    quest.interrupt.mockClear(); interactions.close.mockClear();
    for (const [x, z] of [[113.5, 109.5], [114.5, 109.5], [202, self.z]]) s.call('onMoveInput', x, z);
    expect(s.messages).toHaveLength(count);
    expect(quest.interrupt).not.toHaveBeenCalled();
    expect(interactions.close).not.toHaveBeenCalled();
    expect(s.local.path).toBe(path);
    expect(Reflect.get(s.game, 'moveGoal')).toEqual(goal);
    s.frame(1000);
    expect(s.local.path?.at(-1)).toEqual(goal);
  });

  it('被震退抢占且起跳应答仍在途时，点击地面不会留下续跑', () => {
    const s = runningGame();
    s.call('useSkill', 'jump');
    s.game.handleMessage({ t: 'combatMotion', id: 1, motion: {
      skill: 'repel', from: self, to: { x: self.x - 1, z: self.z }, start: 10, until: 310 } });
    expect(s.call('viewOf', 1).suppressSteps).toHaveBeenCalledOnce();
    expect(s.local.display.awaitingReply).toBe(true);
    expect(s.call('requestMove', 110, self.z)).toBe(false);
    s.frame(330);
    expect(s.moves()).toHaveLength(0);
    expect(s.local.path).toBeNull();
  });

  it.each(['拒绝', '超时'] as const)('确认前改点遇到%s，最后的移动只发一次', result => {
    const s = runningGame();
    Reflect.set(s.game, 'showSkillError', vi.fn());
    s.call('useSkill', 'jump');
    s.call('onMoveInput', 113, 104); s.call('onMoveInput', 112, 101);
    s.frame(100); expect(s.moves()).toHaveLength(0);
    if (result === '拒绝') s.game.handleMessage({ t: 'skillError', skill: 'jump', reason: 'blocked' });
    s.frame(810); s.frame(830);
    if (result === '超时') s.game.handleMessage({ t: 'combatMotion', id: 1, motion: {
      skill: 'jump', from: self, to: { x: self.x + 1.95, z: self.z }, start: 10, until: 810 } });
    s.frame(850);
    expect(s.moves()).toEqual([{ t: 'moveTo', x: 112, z: 101 }]);
    expect(s.local.path?.at(-1)).toEqual({ x: 112, z: 101 });
  });
});

describe('主动攻击接入游戏操作', () => {
  it.each([true, false])('护送停步同时撤销本地与服务器路线，可在同一轮输入开始交互（已走动 %s）', walking => {
    const s = gameSetup(), world = new World(s.map, () => .5), packets: ServerMsg[] = [];
    const at = world.relics.site;
    world.relics.restore({ depot: { stock: 2, guard: false, revision: 0, nextRefill: RELIC.refillMs }, cargo: [] });
    s.local.place(at.x, at.z);
    const id = world.join('运输者', { send: m => packets.push(m) }, 0, at, undefined, undefined, null,
      { faction: 'stonewatch', appearance: defaultAppearance('male'), characterId: 1, xp: totalXpForLevel(15) });
    s.call('requestMove', at.x + 15, at.z);
    world.moveTo(id, at.x + 15, at.z, 0);
    if (walking) { s.local.update(.05, 50); world.tick(50); }
    s.call('clearTarget', true, 'stop');
    const stop = decodeClientMsg(encode(s.messages.at(-1)!));
    if (stop?.t !== 'target' || !stop.stopMove) throw new Error('缺少权威停步指令');
    world.setTarget(id, stop.id, stop.seq, stop.stopMove);
    const position = world.getVitals(id);
    expect(s.local.hasMovement).toBe(false);
    expect(Reflect.get(s.game, 'moveGoal')).toBeNull();
    world.villageAction(id, { t: 'relic', action: 'take' }, 70);
    expect(packets.at(-1)).toEqual({ t: 'relicChannel', action: 'take', until: 70 + RELIC.takeMs });
    world.tick(70 + RELIC.takeMs);
    expect(world.getVitals(id)).toEqual(position);
    expect(packets.filter(m => m.t === 'systemNotice')).toHaveLength(1);
  });

  describe.each(['dodge', 'repel', 'jump'] as const)('%s 期间的手动选敌', skill => {
    it.each(['before', 'during'] as const)('在位移通知 %s 点选，结束后仍追击该目标', timing => {
      const s = gameSetup({});
      if (timing === 'before') s.call('selectTarget', 7, s.remote, false);
      s.game.handleMessage({ t: 'combatMotion', id: 1, motion: { skill, from: self,
        to: { x: self.x + 3, z: self.z }, start: 0, until: SKILLS[skill].durationMs } });
      if (timing === 'during') s.call('selectTarget', 7, s.remote, false);
      expect(s.local.inCombatMotion).toBe(true);
      s.call('chaseTarget', performance.now());
      expect(s.messages).toEqual([{ t: 'target', id: 7, seq: 1,
        stopMove: skill === 'jump' && timing === 'during' ? true : undefined }]);
      expect(Reflect.get(s.game, 'selectedId')).toBe(7);
      const now = performance.now() + SKILLS[skill].durationMs + 1;
      s.serverNow.mockReturnValue(SKILLS[skill].durationMs + 51);
      s.local.update(.05, now); s.call('chaseTarget', now);
      expect(s.local.inCombatMotion).toBe(false);
      expect(s.messages.at(-1)).toEqual({ t: 'moveTo', x: s.remote.x, z: s.remote.z });
      expect(s.messages.filter(m => m.t === 'target')).toHaveLength(1);
    });
    it('位移中取消后，不会在结束时重新追击', () => {
      const s = gameSetup({});
      s.game.handleMessage({ t: 'combatMotion', id: 1, motion: { skill, from: self,
        to: { x: self.x + 3, z: self.z }, start: 0, until: SKILLS[skill].durationMs } });
      s.call('selectTarget', 7, s.remote, false); s.call('clearTarget', true, 'manual');
      const now = performance.now() + SKILLS[skill].durationMs + 1;
      s.serverNow.mockReturnValue(SKILLS[skill].durationMs + 51);
      s.local.update(.05, now); s.call('chaseTarget', now);
      const stopMove = skill === 'jump' ? true : undefined;
      expect(s.messages).toEqual([{ t: 'target', id: 7, seq: 1, stopMove }, { t: 'target', id: 0, seq: 2, stopMove }]);
      expect(Reflect.get(s.game, 'selectedId')).toBe(0);
    });
  });

  it('无受击通知即发送普通 target，手枪边缘 9.9 米不自动移动，出射程后取消', () => {
    const s = gameSetup(); s.call('acquireAutoTarget', 10000);
    expect(s.messages).toEqual([{ t: 'target', id: 7, seq: 1 }]);
    for (let t = 10000; t < 11000; t += 50) s.call('chaseTarget', t);
    expect(s.messages).toHaveLength(1); expect(s.local.hasMovement).toBe(false);
    expect(s.hud.showTarget.mock.calls[0].at(-1)).toBe(true);
    s.remote.x = 110.6; s.call('chaseTarget', 11000);
    expect(s.messages.at(-1)).toEqual({ t: 'target', id: 0, seq: 2 });
    expect(s.auto.active).toBe(false);
    expect(s.messages.some(m => m.t === 'moveTo')).toBe(false);
  });

  it('手动点同一只怪接管目标并恢复远距离追击', () => {
    const s = gameSetup(); s.call('acquireAutoTarget', 10000);
    s.call('selectTarget', 7, s.remote, false);
    expect(s.auto.active).toBe(false); expect(s.hud.showTarget.mock.calls.at(-1)!.at(-1)).toBe(false);
    s.remote.x = 120.5; s.call('chaseTarget', 11000);
    expect(s.messages.at(-1)).toEqual({ t: 'moveTo', x: 120.5, z: self.z });
  });

  it.each(['死亡', '离开视野', '超出射程'])('保留当前有效目标，%s 后再选择范围内的下一只怪', reason => {
    const s = gameSetup(); s.call('acquireAutoTarget', 10000);
    const remotes = Reflect.get(s.game, 'remotes') as Map<number, typeof s.remote>;
    remotes.set(8, { ...s.remote, x: 103 });
    s.call('acquireAutoTarget', 10001);
    expect(Reflect.get(s.game, 'selectedId')).toBe(7);
    if (reason === '死亡') s.remote.dead = true;
    else if (reason === '离开视野') remotes.delete(7);
    else s.remote.x = 120;
    s.call('chaseTarget', 10100); s.call('acquireAutoTarget', 10200);
    expect(s.messages).toEqual([
      { t: 'target', id: 7, seq: 1 }, { t: 'target', id: 0, seq: 2 }, { t: 'target', id: 8, seq: 3 },
    ]);
  });

  it('点地面立即取消，移动途中不会被范围内的怪物抢回目标', () => {
    const s = gameSetup(); s.call('acquireAutoTarget', 10000);
    s.call('onMoveInput', 105.5, 105.5);
    expect(s.auto.active).toBe(false); expect(s.local.hasMovement).toBe(true);
    const count = s.messages.length;
    s.call('acquireAutoTarget', 1e9);
    expect(s.messages).toHaveLength(count);
    expect(s.messages.at(-1)).toEqual({ t: 'moveTo', x: 105.5, z: 105.5 });
  });

  it.each(['headingToShop', 'selfRestAt', 'interactions', 'quest'])('%s 进行期间不抢占交互或导航', field => {
    const s = gameSetup();
    Reflect.set(s.game, field, ['interactions', 'quest'].includes(field) ? { busy: true } : { x: 100, z: 100 });
    s.call('acquireAutoTarget', 10000); expect(s.messages).toEqual([]);
  });

  it('背包和聊天不会抢焦点，旧的反击通知被忽略', () => {
    const s = gameSetup(); Object.assign(s.hud, { panelOpen: true });
    s.game.handleMessage({ t: 'retaliationHint', from: 7, time: 1, targetSeq: 0 });
    expect(s.messages).toEqual([]);
    s.call('acquireAutoTarget', 10000);
    expect(s.messages[0]).toMatchObject({ t: 'target', id: 7 }); expect(s.hud.closePanels).not.toHaveBeenCalled();
  });

  it('关闭开关立即取消自动目标，但保留手动选中的目标', () => {
    const s = gameSetup(); s.call('acquireAutoTarget', 10000); s.game.setAutoAttack(false);
    expect(s.messages.at(-1)).toMatchObject({ t: 'target', id: 0 });
    s.call('acquireAutoTarget', 11000); expect(s.auto.active).toBe(false);
    s.game.setAutoAttack(true); s.call('selectTarget', 7, s.remote, false);
    const count = s.messages.length; s.game.setAutoAttack(false);
    expect(s.messages).toHaveLength(count); expect(Reflect.get(s.game, 'selectedId')).toBe(7);
  });

  it('查看友方角色时保留手动选择，不自动切换到附近怪物', () => {
    const s = gameSetup();
    s.call('selectTarget', 8, { ...s.remote, kind: 'player', faction: 'stonewatch' }, false);
    expect(s.messages.at(-1)).toMatchObject({ t: 'target', id: 0 });
    s.call('acquireAutoTarget', 1e9);
    expect(Reflect.get(s.game, 'selectedId')).toBe(8); expect(s.messages).toHaveLength(1);
  });

  it('交互等待、读条与打造时暂停自动选敌，休息被打断后遗留的操作提示不阻止战斗', () => {
    const view: InteractionView = Object.create(InteractionView.prototype);
    Object.assign(view, { selected: { kind: 'campfire' }, pending: false, state: null, attempt: null,
      forgePanel: { open: false }, returningFromBag: false });
    expect(view.busy).toBe(false);
    for (const [field, value] of [['pending', true], ['state', { phase: 'opening' }], ['attempt', {}], ['returningFromBag', true]] as const) {
      const previous = Reflect.get(view, field); Reflect.set(view, field, value);
      expect(view.busy).toBe(true); Reflect.set(view, field, previous);
    }
    Reflect.set(view, 'forgePanel', { open: true }); expect(view.busy).toBe(true);
  });
});

describe('单挑接入现有选敌', () => {
  it('同意前队友不可攻击；确认后左键、右键和 Tab 使用同一授权，结束清除追击', () => {
    const s = gameSetup({});
    const friend = { ...s.remote, kind: 'player', faction: 'stonewatch', x: self.x + 1 };
    const remotes = Reflect.get(s.game, 'remotes'); remotes.clear(); remotes.set(8, friend);
    const identity = { duelId: 1, opponentId: 8, opponentName: '队友' };
    expect(s.call('canAttack', friend)).toBe(false);
    s.game.handleMessage({ t: 'duelState', state: { ...identity, phase: 'pending', incoming: false, until: 15000 } });
    expect(s.call('canAttack', friend)).toBe(false);
    s.game.handleMessage({ t: 'duelState', state: { ...identity, phase: 'active', until: 300000 } });
    expect(s.call('canAttack', friend)).toBe(true);
    expect(Reflect.get(s.game, 'targeting').targetId).toBe(0);
    expect(s.messages.some(m => m.t === 'target' && m.id === 8)).toBe(false);
    expect(s.call('selectNearestTarget')).toBe(true);
    expect(s.messages.at(-1)).toMatchObject({ t: 'target', id: 8 });
    s.game.handleMessage({ t: 'duelState', state: { ...identity, phase: 'ended', reason: 'defeated', result: 'win' } });
    expect(s.call('canAttack', friend)).toBe(false);
    expect(Reflect.get(s.game, 'targeting').targetId).toBe(0);
    s.game.handleMessage({ t: 'duelState', state: { ...identity, phase: 'active', until: 300000 } });
    expect(s.call('canAttack', friend)).toBe(false);
  });

  it('单挑时不自动索怪；中断通知不清除后来手动选中的其他敌人', () => {
    const s = gameSetup();
    const identity = { duelId: 1, opponentId: 8, opponentName: '队友' };
    s.game.handleMessage({ t: 'duelState', state: { ...identity, phase: 'active', until: 300000 } });
    s.call('acquireAutoTarget', 10000); expect(s.auto.active).toBe(false);
    s.call('selectTarget', 7, s.remote, false);
    s.game.handleMessage({ t: 'duelState', state: { ...identity, phase: 'ended', reason: 'interrupted', result: 'cancelled' } });
    expect(Reflect.get(s.game, 'targeting').targetId).toBe(7);
  });
});

it('服务端拒绝硬脱战怪后，当前目标清除、显示原因且自动索敌暂不重选它', () => {
  vi.spyOn(performance, 'now').mockReturnValue(10_000);
  const s = gameSetup();
  const spawn = vi.fn(); Reflect.set(s.game, 'floating', { spawn });
  s.call('selectTarget', 7, s.remote, false);
  const sent = s.messages.at(-1);
  if (sent?.t !== 'target') throw new Error('没有提交选敌');
  s.game.handleMessage({ t: 'targetCleared', id: 7, seq: sent.seq!, reason: 'evading' });
  expect(Reflect.get(s.game, 'targeting').targetId).toBe(0);
  expect(spawn).toHaveBeenCalledWith(self.x, 2.3, self.z, '怪物已越过活动边界，正在回位', 'loot-text');
  expect(s.auto.acquire({ ...context, now: 12_000 }, enemies(), pistol)).toBe(0);
  expect(s.auto.acquire({ ...context, now: 10_000 + MONSTER_EVADE_RETRY_MS + AUTO_ATTACK_SCAN_MS }, enemies(), pistol)).toBe(7);
});

it('追击目标被拒绝后停下追击路线，不中断此前的手动移动', () => {
  const chasing = gameSetup();
  Reflect.set(chasing.game, 'floating', { spawn: vi.fn() });
  chasing.call('selectTarget', 7, chasing.remote, false);
  const chaseSeq = (chasing.messages.at(-1) as Extract<ClientMsg, { t: 'target' }>).seq!;
  chasing.call('chaseTarget', 10_000);
  expect(chasing.messages.at(-1)).toMatchObject({ t: 'moveTo', x: chasing.remote.x, z: chasing.remote.z });
  expect(chasing.local.hasMovement).toBe(true);
  chasing.game.handleMessage({ t: 'targetCleared', id: 7, seq: chaseSeq, reason: 'evading' });
  expect(chasing.messages.at(-1)).toEqual({ t: 'moveTo', x: self.x, z: self.z });
  expect(chasing.local.path).toBeNull();
  chasing.local.update(.05, 10_001);
  expect(chasing.local.hasMovement).toBe(false);

  const manual = gameSetup();
  Reflect.set(manual.game, 'floating', { spawn: vi.fn() });
  expect(manual.local.requestMove(self.x + 4, self.z)).toBe(true);
  manual.call('selectTarget', 7, manual.remote, false);
  const manualSeq = (manual.messages.at(-1) as Extract<ClientMsg, { t: 'target' }>).seq!;
  manual.game.handleMessage({ t: 'targetCleared', id: 7, seq: manualSeq, reason: 'evading' });
  expect(manual.messages).toHaveLength(1);
  expect(manual.local.hasMovement).toBe(true);
});
