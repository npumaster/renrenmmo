import { MilitaryPanel } from './militaryPanel';
import { RUNE_IDS, runeName, parseRuneId, killPoints, withinMilitaryLevelGap, MILITARY_RANKS, MILITARY_TITLES, type MilitaryBadge } from '@mmo/shared';
import { threatMeter } from './threatMeter';
import { MageEffects } from './mageEffects';
import type { BowImpact } from './bowEffects';
import { isBowShot } from './professionPose';
import { STAFF_FLIGHT_MS, STAFF_RELEASE_MS } from './weaponMotions';
import { professionSpeed, frostSpeedFactor, firearmProblem, isRangerShot, SPARK_MAX_STACKS } from '@mmo/shared';
import type { MageCast, CharacterClass } from '@mmo/shared';
import { RELIC, honorTitle, mentorPosition, CLIENT_QUEST_INTERACTION_RANGE } from '@mmo/shared';
import { RelicView } from './relicView';
import { CombatFeedback } from './combatFeedback';
import { DuelSession } from './duelSession';
import { DUEL_ERRORS, duelInvitationProblem } from '@mmo/shared';
import type { PartyErrorReason } from '@mmo/shared';
import { StrikeSounds } from './interactionFeedback';
import { InteractionView } from './interactionView';
import * as THREE from 'three';
import { LabelRenderer } from './labelRenderer';
import {
  ANCIENT_DRAGON, MINING_MS, CONTRIBUTION_ELIGIBLE_RATIO, AOI_CELL_SIZE, APPEARANCE_CHANGE_COOLDOWN_MS, bagTotals, carriedItems, attackProfile, isPistol, STAFF_RANGE,
  CLIENT_SHOP_RANGE, CLIENT_WAREHOUSE_RANGE, dragonLegendaryPercent,
  generateMap,
  INTERP_DELAY_MS,
  isWalkable,
  ITEM_IDS,
  ITEMS,
  MERCHANT_NAME,
  merchantPosition,
  MOVE_SPEED,
  WAREHOUSE_NPC_NAME,
  warehousePosition,
  MONSTERS,
  Pathfinder,
  patrolSites,
  PLAYER_MAX_HP,
  PLAYER_RESPAWN_MS,
  POTION_COOLDOWN_MS,
  runningJumpWaypoint,
  sameAppearance,
  SKILLS,
  STATE_DEAD,
  STATE_MOVING,
  villageAt,
  villagePvpProblem,
  villagePositions,
} from '@mmo/shared';
import type {
  ActiveEffect, AffixMap, Appearance, Bag, BossStatus, CombatMotion, EnhanceMap, Equipment, CharacterKind, FirearmState, SkillId, SkillErrorReason, SkillBusyReason,
  DropInfo,
  EntityInfo,
  EntityState,
  Faction,
  GameMap,
  Inventory,
  ItemId,
  MonsterKind,
  Point,
  QuestSnapshot,
  RunePouch,
  ServerMsg,
  SkillHitFx,
  Village,
  WarehouseBagChange,
} from '@mmo/shared';
import { AppearanceEditor } from './appearanceEditor';
import { CameraRig } from './camera';
import { DropView } from './drops';
import type { ItemAssets } from './drops';
import { BossTelegraphs, FloatingTexts, TargetRing } from './effects';
import { HitSparks } from './meleeEffects';
import { FirearmEffects } from './firearmEffects';
import { SkillEffects } from './skillEffects';
import { disposeRenderer, isWebGPU, renderWorld, type GameRenderer } from './renderer';
import { beginModelFrames } from './sceneModelLoader';
import { CharacterPortraits } from './portraits';
import { monsterPortraitRequest } from './portraitQueue';
import { EntityView } from './entities';
import type { CharacterAssets } from './entities';
import { QuestView } from './questView';
import type { DiscardReceipt } from '@mmo/shared';
import type { Hud } from './hud';
import { updateHidden } from './ui';
import { Input, MoveMarker } from './input';
import { VirtualJoystick } from './virtualJoystick';
import type { HoverPoint } from './input';
import { SnapshotBuffer } from './interpolation';
import type { Sample } from './interpolation';
import { LocalPlayer } from './localPlayer';
import { DIRECTIONAL_PATH_MAX_EXPANSIONS, directionalMovePlan, KeyboardMovement, isMoveKey, sameHeading, shouldRefreshKeyboardGoal } from './keyboardMovement';
import type { Net } from './net';
import { pickDropLabel, pickEntity, screenPickCandidate } from './picking';
import type { PickCandidate } from './picking';
import { RenderQuality } from './renderQuality';
import type { RenderProfile } from './renderProfile';
import { foregroundPlayers, installPlayerModels } from './crowd';
import type { CrowdMember } from './crowd';
import type { QualityMode, SpaceAction } from './settings';
import type { MouseSlot } from './mouseSkills';
import { WorldScene } from './scene';
import type { SceneModels } from './entryModels';
import { distanceVolume, HEARING_DISTANCE, inventoryFeedbackDelta, inventorySound } from './sound';
import type { SoundGroup, SoundPlayer } from './sound';
import { ValleyAudio, meleeCue, stepCue, rangedImpactCue, SPELL_CUES, region } from './valleyAudio';
import type { Cue } from './valleyAudio';
import { Targeting } from './targeting';
import { AutoAttack } from './autoAttack';
import type { LandscapeTextures, TerrainLayerData } from './terrain';
import type { MapAtlases } from './prepareMap';
import type { NatureAssets } from './natureAssets';

/** 视野里除自己以外的一个实体（其他玩家或怪物）。 */
interface Remote {
  relicUntil?: number;
  combatTargetId?: number;
  honor?: string;
  military?: MilitaryBadge;
  restAt?: Point;
  view: EntityView;
  buffer: SnapshotBuffer;
  kind: CharacterKind;
  name: string;
  hp: number;
  maxHp: number;
  dead: boolean;
  faction?: Faction;
  /** 最新快照里的位置。画面上显示的是插值后稍早一点的位置，追击要用最新的。 */
  x: number;
  z: number;
  combatRadius: number;
  monsterKind?: MonsterKind;
}

interface Merchant {
  faction: Faction;
  id: number;
  at: Point;
  view: EntityView;
}
interface Warehouse {
  id: number;
  at: Point;
  view: EntityView;
}

/** 点选怪物和物品时的最小半径（像素），保证离得远、看起来很小的目标也点得中。 */
const MIN_PICK_RADIUS = 22;
/** 发出喝药水的请求之后，这么久之内不再发第二次，等服务器的结果。 */
const USE_RETRY_MS = 500;
/** 同时捡到几样东西时，每一行提示文字之间的间隔。 */
const LOOT_TEXT_GAP = 0.4;
/** 首领栏只在离首领这么近或与巨龙交战时显示，避免常驻遮挡画面。 */
const BOSS_STATUS_RANGE = 30;

/** 首领栏的显示条件：靠近首领，或正与巨龙交战（选中它、被它攻击）。 */
export function bossStatusRelevant(x: number, z: number, bridge: Point, engaged: boolean): boolean {
  return engaged || Math.hypot(bridge.x - x, bridge.z - z) <= BOSS_STATUS_RANGE;
}

/** 使用本场统一的服务器时间，中途到场或重连也能看到准确的剩余秒数。 */
export function bossStatusHeading(status: BossStatus, serverNow: number) {
  const name = ANCIENT_DRAGON.name;
  if (status.phase !== 'alive' || status.enrageAt === undefined) {
    return { title: `${name} · 已击败 ${status.defeats} 场`, enraged: false };
  }
  const seconds = Math.ceil((status.enrageAt - serverNow) / 1000);
  if (seconds <= 0) return { title: `${name} · 已狂暴 伤害×${ANCIENT_DRAGON.enrageMultiplier}`, enraged: true };
  const remaining = `${Math.floor(seconds / 60)}:${String(seconds % 60).padStart(2, '0')}`;
  return { title: `${name} · 距狂暴 ${remaining}`, enraged: false };
}

/** 靠近商人或火台时停在前面，避免模型叠在一起。 */
const INTERACT_STAND_DISTANCE = 1.6;
/** F 交互只挑离角色足够近的对象，避免隔着半张地图选中任务点。 */
const KEY_INTERACT_RANGE = 4.2;
/** 商店打开之后，走到比打开的距离再远这么多才关上，免得站在边上时开开关关。 */
const SHOP_CLOSE_MARGIN = 0.6;
/** 离商人超过这么远就不画他了。和服务器的视野差不多大，画面里本来也看不到那么远。 */
const MERCHANT_VISIBLE_DISTANCE = AOI_CELL_SIZE * 1.5;
/** 起步后约三成步长响第一声，后续跟随实际跑步循环。 */
const FIRST_STEP = .3;
const PARTY_ERRORS: Record<PartyErrorReason, string> = {
  unavailable: '对方当前不可组队。',
  alreadyInParty: '你已经在队伍里。',
  notInParty: '你还没有队伍。',
  partyFull: '队伍已满。',
  notLeader: '只有队长可以操作。',
  sameFactionOnly: '只能邀请同阵营玩家。',
  inviteExpired: '组队邀请已过期。',
  inviteBusy: '已有一条未处理的组队邀请。',
  targetInParty: '对方已经在队伍里。',
  leaderCannotLeave: '队长不能直接离开，请先转让队长。',
  recruitCooldown: '招募发布还在冷却。',
  recruitExpired: '招募已过期。',
  recruitFull: '招募人数已满。',
  recruitClosed: '该招募需要队长审批。',
  recruitLevel: '等级不符合招募要求。',
  recruitFaction: '只能查看同阵营招募。',
  recruitBusy: '已经申请过或有一条招募在挂。',
  badText: '文字不合法。',
};

/** 和自己无关的声音（别人打怪、别的怪物倒下）除了按距离变小，再打这个折扣，不盖过自己的。 */
const OTHERS_VOLUME = 0.6;
/** 声音在画面最左、最右时偏向那一侧的程度。不偏到底，戴耳机时不会只有一边响。 */
const PAN_WIDTH = 0.7;

function isTextInput(target: EventTarget | null): boolean {
  return target instanceof HTMLInputElement || target instanceof HTMLTextAreaElement ||
    target instanceof HTMLElement && target.isContentEditable;
}

/** 客户端主体：把网络消息变成场景里的角色，并驱动每一帧的更新和渲染。 */
export class Game {
  private readonly duelSession = new DuelSession();
  private readonly viewport = new THREE.Vector2();
  private readonly portraits: CharacterPortraits;
  private readonly modelFrames: ReturnType<typeof beginModelFrames>;
  private readonly labels: LabelRenderer;
  private readonly world: WorldScene;
  private readonly soundtrack: ValleyAudio;
  private readonly strikeSounds = new StrikeSounds();
  private skillAudio?: Partial<Record<SkillId, number>>;
  private runeCount?: number;
  private lastRunes?: RunePouch;
  private readonly map: GameMap;
  private readonly pathfinder: Pathfinder;
  private readonly villages: Village[];
  private readonly quality = new RenderQuality();
  private readonly rig: CameraRig;
  private readonly input: Input;
  private readonly local: LocalPlayer;
  private readonly keyboard = new KeyboardMovement();
  private readonly joystick: VirtualJoystick;
  private readonly landscapeTouchQuery: MediaQueryList;
  private joystickDirection: Point | null = null;
  private get movementActive(): boolean { return this.keyboard.active || !!this.joystickDirection; }
  private keyboardGoal: Point | null = null;
  private keyboardRemaining?: Point[];
  private keyboardDirection: Point | null = null;
  private keyboardLastAt = -Infinity;
  /** 已提交路段的来源。松手和跑跳续行时，输入设备的当前状态可能已经改变。 */
  private directionalInput?: { keyboard: true } | { joystick: true };
  private readonly targeting: Targeting;
  private readonly autoAttack: AutoAttack;
  private spaceAction: SpaceAction = 'dodge';
  private controlMode: 'mouse' | 'wasd' = 'wasd';
  private mouseAttackSlot: MouseSlot | null = null;
  /** 目标栏也可以查看友方和安全区玩家，只有可交战的点选才进入追击。 */
  private selectedId = 0;
  /** Tab 主动取消后暂停空闲自动索敌，直到玩家再次明确选敌。 */
  private tabClearedTarget = false;
  private manualTarget = false;
  /** 左键锁定或键盘接管时由玩家走位，是否自动出手由 manualTarget 单独控制。 */
  private chaseSuspended = false;
  /** 只在追击下达的移动尚未被其他输入接管时，目标被拒绝才需要停步。 */
  private chaseMoveActive = false;
  private nextCrowdAt = 0;
  private foregroundIds = new Set<number>();
  private readonly nearbyPlayers: EntityView[] = [];
  private readonly deferredCreatures: EntityView[] = [];
  private attackerId = 0;
  private attackerUntil = 0;
  private targetSeq = 0;
  private readonly marker = new MoveMarker();
  private readonly ring = new TargetRing();
  private readonly floating: FloatingTexts;
  private readonly sparks: HitSparks;
  private readonly firearmEffects: FirearmEffects;
  private readonly combatFeedback = new CombatFeedback();
  private readonly skillEffects: SkillEffects;
  private readonly mageEffects: MageEffects;
  private firearm: FirearmState = { rounds: 0, reloadUntil: null };
  private readonly muzzle = new THREE.Vector3();
  private readonly shotTarget = new THREE.Vector3();
  private readonly telegraphs: BossTelegraphs;
  private readonly remotes = new Map<number, Remote>();
  /** 视野里掉在地上的物品。 */
  private readonly drops = new Map<number, DropView>();
  private readonly sample: Sample = { x: 0, z: 0, moving: false };
  private readonly projected = new THREE.Vector3();
  private readonly attackRay = new THREE.Raycaster();
  private readonly attackGround = new THREE.Plane(new THREE.Vector3(0, 1, 0), 0);
  private readonly attackHit = new THREE.Vector3();
  private readonly attackNdc = new THREE.Vector2();
  private attackDirection: Point | undefined;
  /** 安全区里的商人。他们的位置是共享规则的一部分。 */
  private readonly merchants: Merchant[];
  /** 每个安全区一个仓库管理员，和商人是分开的固定 NPC。 */
  private readonly warehouses: Warehouse[];
  /** 点了商人、正在朝他走过去；走到跟前就打开商店。中途点了别的就作罢。 */
  private headingToShop: Merchant | null = null;
  private headingToWarehouse: Warehouse | null = null;
  private activeShop: Merchant | null = null;
  private selfFaction: Faction | undefined;
  private selfAppearance: Appearance | undefined;
  private readonly appearanceEditor: AppearanceEditor;
  private appearanceRetryAt = 0;
  private readonly relics: RelicView;
  private readonly interactions: InteractionView;
  private quest: QuestView | null = null;
  private questState: QuestSnapshot | null = null;
  private readonly military: MilitaryPanel;
  private selfView: EntityView | null = null;
  private selfName: string | null = null;
  private selfDead = false;
  private selfRestAt: Point | null = null;
  private lostInPvp = false;
  private selfHp = PLAYER_MAX_HP;
  private selfMaxHp = PLAYER_MAX_HP;
  private bossStatus: BossStatus | null = null;
  /** 巨龙守在扩建区南三桥；首领栏按与它的距离决定是否显示。 */
  private readonly dragonPoint: Point;
  /** 预计复活的本地时间，只用来显示倒计时；真正的复活以服务器的消息为准。 */
  private respawnAt = 0;
  /** 服务器最近一次发来的背包。还没收到过时为 null。 */
  private inventory: Inventory | null = null;
  /** 服务器最近一次说的、自己手里的武器。 */
  private equipment: Equipment = {};
  /** 这个时间之前不发喝药水的请求。服务器有自己的冷却判定，这里只是不发注定失败的请求。 */
  private potionReadyAt: number;
  private selfClass: CharacterClass = 'adventurer';
  private frostUntil = 0;
  private pursuitUntil = 0;
  private spinUntil = 0;
  private mageCast: MageCast | null = null;
  private castRequestedUntil = 0;
  private lastSkillError?: { text: string; until: number };
  private readonly castVersions = new Map<number, number>();
  /** 再过多久响下一声脚步。 */
  private stepIn = FIRST_STEP;
  private footfall?: { cue: Cue; landing: boolean };
  private lastFrameAt = performance.now();

  constructor(
    private readonly container: HTMLElement,
    private readonly net: Net,
    private readonly hud: Hud,
    private readonly sound: SoundPlayer,
    private readonly assets: CharacterAssets,
    private readonly itemAssets: ItemAssets,
    landscape: LandscapeTextures,
    nature: NatureAssets | null,
    private readonly selfId: number,
    seed: number,
    qualityMode: QualityMode,
    private readonly renderer: GameRenderer,
    preparedMap?: GameMap,
    atlases?: MapAtlases,
    terrainData?: TerrainLayerData,
    private readonly profile?: RenderProfile,
    private readonly sceneModels?: SceneModels,
  ) {
    // 用服务器下发的种子生成和服务端完全相同的地图。
    const map = preparedMap ?? generateMap(seed);
    this.map = map;
    this.dragonPoint = map.expansion?.dragon ?? patrolSites(map).middleBridge;
    this.villages = villagePositions(map.size);
    this.local = new LocalPlayer(map);
    const pathfinder = this.pathfinder = new Pathfinder(map);
    this.targeting = new Targeting((ax, az, bx, bz) => pathfinder.lineOfSight(ax, az, bx, bz));
    this.autoAttack = new AutoAttack(
      (ax, az, bx, bz) => pathfinder.lineOfSight(ax, az, bx, bz),
      // 与服务器一样按格子中心判定安全区。
      (x, z) => isWalkable(map, x, z) && !villageAt(this.villages, Math.floor(x) + .5, Math.floor(z) + .5),
    );
    this.renderer.domElement.dataset.renderer = isWebGPU(this.renderer) ? 'webgpu' : 'webgl';
    profile?.mark('setup');
    this.world = new WorldScene(map, landscape, this.renderer, nature, terrainData, sceneModels);
    profile?.mark('world');
    this.soundtrack = new ValleyAudio(map,this.villages,this.dragonPoint);
    this.world.footprints.onStep = (x, z, boots, landing) => {
      this.footfall = { cue: stepCue(map, x, z, boots), landing };
    };
    this.portraits = new CharacterPortraits(this.renderer, assets, this.world.reflections);
    this.world.scene.add(this.marker.mesh, this.ring.mesh);
    this.floating = new FloatingTexts(this.world.scene);
    this.sparks = new HitSparks(this.world.scene);
    this.firearmEffects = new FirearmEffects(this.world.scene);
    this.skillEffects = new SkillEffects(this.world.scene);
    this.mageEffects = new MageEffects(this.world.scene);
    this.mageEffects.bows.onRelease = (id, at) => this.playAt('bowString', at.x, at.z, id === this.selfId);
    this.mageEffects.bows.onCancel = hit => this.sound.cancel(hit);
    this.telegraphs = new BossTelegraphs(this.world.scene);
    this.appearanceEditor = new AppearanceEditor(assets);
    this.appearanceEditor.onSave = (appearance) => this.net.send({ t: 'changeAppearance', appearance });
    this.appearanceEditor.onClose = () => this.hud.setExternalPanel(false);

    this.merchants = this.villages.map((village, index) => {
      const id = -1 - index;
      const at = merchantPosition(map.size, village.faction);
      const view = new EntityView({ id, kind: 'npc', name: MERCHANT_NAME, hp: 1, maxHp: 1 }, false, assets, itemAssets, this.world.reflections);
      view.place(at.x, at.z);
      view.turnTo(village.x, village.z);
      this.world.scene.add(view.root);
      return { id, at, view, faction: village.faction };
    });
    this.warehouses = this.villages.map((village, index) => {
      const id = -30 - index;
      const at = warehousePosition(map.size, village.faction);
      const view = new EntityView({ id, kind: 'npc', name: WAREHOUSE_NPC_NAME, hp: 1, maxHp: 1 }, false, assets, itemAssets, this.world.reflections);
      view.place(at.x, at.z);
      view.turnTo(village.x, village.z);
      this.world.scene.add(view.root);
      return { id, at, view };
    });

    this.interactions = new InteractionView(map, this.world.scene, hud, this.world.reflections, msg => {
      if (msg.t === 'interact' || msg.t==='campAction') this.clearTarget(true, 'manual');
      net.send(msg);
    }, (x,z) => {
      // 前往交互点保留自己的提示，普通地面移动才取消旧选择。
      this.quest?.interrupt();
      this.relics.interrupt();
      return this.requestMove(x,z);
    }, this.local, (sound, object) => {
      const atForge = object.kind === 'forge';
      this.playAt(sound, object.x, object.z, atForge || sound === 'chestUnlock', undefined,
        sound==='treeFall' ? .45 : 0);
      if (atForge) { this.selfView?.turnTo(object.x, object.z); this.selfView?.interact(); }
    }, nature, sceneModels);
    this.relics = new RelicView(map, this.world.scene, hud, this.interactions, pathfinder, m => net.send(m),
      (x,z) => this.requestMove(x,z), () => this.clearTarget(true, 'stop'), () => {
        this.headingToShop = null; this.headingToWarehouse = null; this.quest?.interrupt(); this.interactions.close();
      });
    this.military = new MilitaryPanel(hud, msg => net.send(msg), page => this.relics.mentor(page), preview => {
      if (this.selfName && this.selfAppearance) preview.show(this.selfName, this.selfAppearance, this.assets, this.itemAssets, this.selfClass);
    });
    this.relics.onSupply = (page = 'supply') => { this.military.setNear(true); this.military.show(page); };
    hud.onMilitary = () => this.military.show('career');
    this.interactions.onRelicBagReady = () => {
      if (this.relics.carriedUntil) this.showCarrier(this.selfId,this.relics.carriedUntil);
      for (const [id,r] of this.remotes) if (r.relicUntil) this.showCarrier(id,r.relicUntil);
    };
    this.hud.onBeforePanelOpen = () => {
      this.cancelKeyboard(); this.relics.interrupt(); this.interactions.closeForge(); this.quest?.interrupt();
      this.headingToWarehouse = null;
    };
    profile?.mark('actors');
    this.quality.setMode(qualityMode);
    this.applyQuality();
    this.renderer.toneMapping = THREE.ACESFilmicToneMapping;
    this.renderer.shadowMap.enabled = true;
    this.renderer.shadowMap.type = THREE.PCFShadowMap;
    container.appendChild(this.renderer.domElement);
    this.joystick = new VirtualJoystick(
      container,
      this.renderer.domElement,
      direction => this.onJoystickChange(direction),
      pointerId => this.input.cancelTouchPointer(pointerId),
      () => this.input.hasActiveLandscapeLook(),
    );

    // 名字、血条和伤害数字用 DOM 元素叠在画面上，文字清晰，也不用自己画字。
    this.labels = new LabelRenderer();
    this.labels.domElement.className = 'label-layer';
    container.appendChild(this.labels.domElement);

    const canvas = this.renderer.domElement;
    canvas.addEventListener('pointerdown', (ev) => {
      this.hud.chat.collapse();
      // 模式二的鼠标键是技能，不能把正在按住的 WASD 让给指针。
      if (ev.pointerType !== 'mouse' ||
        (this.controlMode === 'mouse' && ev.button === 2 && !ev.altKey)) this.yieldKeyboard();
    });
    // 只在进场时读取样式中的默认距离，转屏或回正不能覆盖玩家选好的缩放。
    const cameraDistance = parseFloat(getComputedStyle(container).getPropertyValue('--camera-default-distance'));
    this.rig = new CameraRig(canvas, 1, cameraDistance);
    if (isWebGPU(this.renderer)) {
      this.rig.camera.coordinateSystem = THREE.WebGPUCoordinateSystem;
      this.rig.camera.updateProjectionMatrix();
    }
    this.rig.snapTo(map.size / 2, map.size / 2);
    this.input = new Input(
      canvas,
      this.rig.camera,
      (x, z) => this.onMoveInput(x, z),
      (px, py, source) => this.onPick(px, py, source),
      (factor) => { if (!this.hud.menuOpen) this.rig.zoomBy(factor); },
      (yaw, pitch) => this.rig.rotateBy(yaw, pitch),
      () => this.rig.smoothResetAngles(),
      (point) => this.onHover(point),
      (px, py) => this.onAttackPick(px, py),
      (pressed) => this.sendAttack(pressed),
      (slot, px, py) => this.onMouseSkill(slot, px, py),
      (slot) => this.onMouseRelease(slot),
      (slot) => this.onMouseHold(slot),
    );
    this.input.setTouchFallbackJoystick(this.joystick);
    this.landscapeTouchQuery = window.matchMedia('(pointer: coarse) and (orientation: landscape)');
    this.landscapeTouchQuery.addEventListener('change', this.onLandscapeTouchChange);
    this.hud.touch.media.addEventListener('change', this.onLandscapeTouchChange);
    this.hud.touch.onAttack = () => this.startTouchAttack();
    this.hud.touch.onHold = () => {
      const target = this.remotes.get(this.targeting.targetId);
      if (this.manualTarget && target && this.canAttack(target) && !this.selfDead) this.sendAttack(true);
      else this.hud.touch.cancelAttack();
    };
    this.hud.touch.onRelease = () => this.sendAttack(false);
    this.hud.touch.onInteract = () => this.interactNearby();
    this.onLandscapeTouchChange();

    // 刚进入世界时，服务器那边药水先走一轮冷却。
    this.potionReadyAt = performance.now() + POTION_COOLDOWN_MS;
    this.hud.setMap(map, atlases);
    this.hud.worldMap.onMine = object => {
      this.hud.closeMap();
      if (this.selfDead) return;
      this.interactions.close();
      this.clearTarget(true, 'manual');
      this.headingToShop = null; this.headingToWarehouse = null;
      this.quest?.navigateMine(object, () => this.interactions.selectMine(object.id));
    };
    this.hud.setPotionCooldown(this.potionReadyAt);
    this.hud.onUsePotion = (item = 'potion', index) => this.usePotion(item, index);
    this.hud.onSkill = skill => this.useSkill(skill);
    this.hud.onCancelCast = () => this.cancelMageCast();
    this.hud.onReload = () => this.reload();
    this.hud.onMouseAttack = slot => this.pulseMouseAttack(slot);
    this.hud.onDuel = msg => {
      const sent = this.net.send(msg);
      if (!sent) this.hud.duel.error('连接已断开，单挑操作未发送。');
      return sent;
    };
    this.hud.duelAvailability = id => this.duelAvailability(id);
    this.hud.partyAvailability = id => this.partyAvailability(id);
    this.hud.onPartyAction = msg => this.net.send(msg);
    this.hud.onPartySync = () => this.net.send({ t: 'partySync' });
    this.hud.setCamera(this.rig);
    this.hud.onPanelVisibility = (open) => {
      this.input.enabled = !open && !this.selfDead;
      this.joystick.setVisible(this.landscapeTouchQuery.matches && !open && !this.selfDead);
      if (open) { this.input.cancelRotation(); this.cancelKeyboard(); }
      if (this.hud.menuOpen) { this.headingToShop = null; this.headingToWarehouse = null; }
    };
    this.hud.onEquip = (item, index, requestId) =>
      !this.selfDead && this.net.send({ t: 'equip', item, index, requestId });
    this.hud.onUnequip = (slot, item) => {
      if (!this.selfDead) this.net.send({ t: 'unequip', slot, item });
    };
    this.hud.onRuneSocket = (target, rune) => {
      if (!this.selfDead) this.net.send({ t: 'runeSocket', target, rune });
    };
    this.hud.onRuneUnsocket = (target, rune) => {
      if (!this.selfDead) this.net.send({ t: 'runeUnsocket', target, rune });
    };
    this.hud.onSort = () => { if (!this.selfDead) this.net.send({ t: 'sortBag' }); };
    this.hud.onSwap = (from, to) => {
      if (!this.selfDead) this.net.send({ t: 'swapBag', from, to });
    };
    this.hud.onDiscard = request => this.net.send({ t: 'discard', ...request });
    this.hud.attributes.onSubmit = msg => !this.selfDead && this.net.send(msg);
    this.hud.onBuy = (item, count) => {
      if (!this.selfDead) this.net.send({ t: 'buy', item, count });
    };
    this.hud.onSell = (item, count, index, expectedEnhance) => {
      if (!this.selfDead) this.net.send({ t: 'sell', item, count,
        ...(index === undefined ? {} : { index }),
        ...(expectedEnhance === undefined ? {} : { expectedEnhance }) });
    };
    this.hud.onEditAppearance = () => this.openAppearanceEditor();

    window.addEventListener('resize', this.resize);
    window.addEventListener('keydown', this.onTabKeyDown, true);
    window.addEventListener('keydown', this.onKeyDown);
    window.addEventListener('keyup', this.onKeyUp);
    window.addEventListener('focusin', this.onFocusIn);
    window.addEventListener('blur', this.onBlur);
    document.addEventListener('visibilitychange', this.onVisibilityChange);
    this.resize();
    // 场景容器位于 HUD 下方。调试面板独立挂载，避免窄屏上的读数被头像和小地图盖住。
    profile?.attach(document.body);
    this.renderer.setAnimationLoop(this.frame);
    this.modelFrames = beginModelFrames();
  }

  showNearbySpeech(from: string, text: string): void {
    if (from === this.selfName) {
      this.selfView?.say(text);
      return;
    }
    for (const remote of this.remotes.values()) {
      if (remote.kind === 'player' && remote.name === from) {
        remote.view.say(text);
        return;
      }
    }
  }

  handleMessage(msg: ServerMsg): void {
    switch (msg.t) {
      case 'duelState': {
        if (!this.duelSession.receive(msg.state)) break;
        const state = msg.state;
        if (state.phase === 'active') {
          this.clearTarget(false, 'stop'); this.resetKeyboardState();
          this.moveGoal = null; this.jumpInput = 'none'; this.headingToShop = null; this.headingToWarehouse = null;
          this.quest?.interrupt(); this.relics.interrupt(); this.interactions.close();
          const remote = this.remotes.get(state.opponentId);
          if (remote) this.showSelectedTarget(state.opponentId, remote);
        } else if (state.phase === 'ended') {
          if (this.targeting.targetId === state.opponentId) {
            this.clearTarget(false, 'stop'); this.moveGoal = null;
          } else {
            const remote = this.remotes.get(this.selectedId);
            if (remote) this.showSelectedTarget(this.selectedId, remote);
          }
          this.autoAttack.delayAcquire(performance.now());
        }
        this.hud.duel.receive(state);
        break;
      }
      case 'duelError': this.hud.duel.error(DUEL_ERRORS[msg.reason]); break;
      case 'partyState': this.hud.setPartyState(msg.state); break;
      case 'partyInvite': this.hud.setPartyInvite(msg.invitation); break;
      case 'partyNotice': this.hud.setBanner(msg.text); break;
      case 'partyError': this.hud.setPartyError(); this.hud.setBanner(PARTY_ERRORS[msg.reason]); break;
      case 'partyRecruit': this.hud.setPartyRecruit(msg.posts); break;
      case 'partyApplications': this.hud.setPartyApplications(msg.postId, msg.applicants); break;
      case 'workPose': this.applyWork(msg.id,this.viewOf(msg.id),msg.pose); break;
      case 'restPose': {
        const view = this.viewOf(msg.id);
        if (msg.id === this.selfId) this.selfRestAt = msg.at;
        else { const remote = this.remotes.get(msg.id); if (remote) remote.restAt = msg.at ?? undefined; }
        view?.setResting(!!msg.at);
        if (msg.at) view?.turnTo(msg.at.x, msg.at.z);
        break;
      }
      case 'systemNotice': this.interactions.systemNotice(msg.text); break;
      case 'relicStatus': this.relics.status(msg.status); break;
      case 'relicChannel': this.relics.channelState(msg); break;
      case 'relicMarkers': this.hud.setCarrierMarkers(msg.markers); break;
      case 'relicCarrier': this.showCarrier(msg.id, msg.until); break;
      case 'villageHint': this.relics.panel.hint(msg.text); this.interactions.notify(msg.text); break;
      case 'warehouseState': this.relics.panel.warehouse(msg.bank); break;
      case 'merit':
        this.relics.panel.merit(msg.balance, msg.earned);
        this.military.setMerit(msg.balance);
        this.hud.setOwnHonor([honorTitle(msg.earned), '功勋 ' + msg.balance].filter(Boolean).join(' · '));
        break;
      case 'militaryStatus': {
        this.hud.setRank(msg.status.rank);
        this.interactions.progression(this.hud.characterLevel);
        this.relics.panel.levelChanged();
        this.military.update(msg.status, msg.notice);
        if (msg.notice && !this.military.open) this.interactions.notify(msg.notice);
        const target = this.remotes.get(this.selectedId);
        if (target) this.targetHonor(target);
        break;
      }
      case 'militaryCraftResult':
        this.military.crafted(msg);
        if (!this.military.open) this.interactions.notify(msg.text);
        break;
      case 'militaryError':
        this.military.error(msg.text);
        if (!this.military.open) this.interactions.notify(msg.text);
        break;
      case 'militaryBoard': this.military.ranking(msg.standings); break;
      case 'militaryBadge': {
        this.viewOf(msg.id)?.setMilitary(msg.badge);
        const other = this.remotes.get(msg.id);
        if (other) {
          other.military = msg.badge;
          if (msg.id === this.selectedId) this.targetHonor(other);
        }
        break;
      }
      case 'honor': {
        const r = this.remotes.get(msg.id); if (r) r.honor = msg.title;
        if (r && msg.id === this.selectedId) this.targetHonor(r);
        break;
      }
      case 'forest':
        this.interactions.forest(msg.states);
        this.hud.worldMap.setMines(msg.states, () => this.net.serverNow());
        break;
      case 'mines':
        this.interactions.mines(msg.states, msg.pickaxe);
        this.hud.worldMap.setMines(msg.states, () => this.net.serverNow());
        break;
      case 'smithResult': this.interactions.smithResult(msg.requestId, msg.ok, msg.text); break;
      case 'chests': this.interactions.chests(msg.states); break;
      case 'interaction':
        this.interactions.receive(msg.state);
        this.selfView?.setResting(msg.state?.phase === 'resting');
        if (msg.state) {
          const object = this.map.sites?.objects.find(o => o.id === msg.state!.objectId);
          if (object) this.selfView?.turnTo(object.x, object.z);
          if (msg.state.phase === 'opening') this.selfView?.interact();
        }
        break;
      case 'interactionError': this.interactions.error(msg.reason); break;
      case 'runeOffer': this.interactions.runeOffer(msg.offerId, msg.recipe, msg.candidates); break;
      case 'runeError':
        this.interactions.runeError(msg.reason);
        this.hud.runeError(msg.reason);
        break;
      case 'enter':
        for (const info of msg.entities) {
          if (info.id === this.selfId && info.kind === 'player') this.selfFaction = info.faction;
        }
        for (const info of msg.entities) this.onEnter(info);
        break;
      case 'leave':
        for (const id of msg.ids) {
          const view = this.viewOf(id);
          if (view) this.sparks.cancelFor(view.root);
          this.skillEffects.remove(id);
          this.mageEffects.remove(id); this.castVersions.delete(id);
          this.sound?.cancel?.('cast-' + id);
          this.sound?.cancel?.('warning-' + id);
          this.sound?.cancel?.('fall-' + id);
          this.sound?.cancelImpactsFor?.(id);
          this.strikeSounds?.stop(id);
          if (id === this.selfId) { this.mageCast = null; this.hud.setCast(null); this.frostUntil = 0; this.castRequestedUntil = 0; this.selfView?.setMageCast(null, this.net.serverNow()); }
          if (id === this.selectedId) {
            if (this.mageCast) {
              // 先收起已离场的头像和菜单；读条结束后由 chaseTarget 清理选敌，避免发取消施法的 target。
              this.hud.hideTarget(); this.ring.hide();
            } else this.clearTarget(true);
          }
          if (id === this.selfId) {
            this.interactions.close();
            this.local.place(this.local.x, this.local.z);
            this.selfView?.place(this.local.x, this.local.z);
            this.world.footprints.clear();
            this.jumpInput = 'none'; this.moveGoal = null;
            this.autoAttack.reset();
            this.clearTarget(false);
            this.selfName = null;
            this.selfView?.clearSpeech();
            continue;
          }
          const remote = this.remotes.get(id);
          if (remote) {
            this.telegraphs.remove(id);
            remote.view.dispose();
            this.remotes.delete(id);
            continue;
          }
          const drop = this.drops.get(id);
          if (drop) {
            this.hud.hideItemTooltip(id);
            drop.dispose();
            this.drops.delete(id);
          }
        }
        break;
      case 'snap': {
        this.profile?.snapshot();
        let falls: { id: number; remote: Remote; own: boolean; distance: number }[] | undefined;
        for (const [id, x, z, state, hp] of msg.entities) {
          if (id === this.selfId) {
            this.onSelfState(x, z, state, hp, undefined, msg.time);
            continue;
          }
          const remote = this.remotes.get(id);
          if (!remote) continue;
          remote.buffer.push(msg.time, x, z, state === STATE_MOVING);
          remote.x = x;
          remote.z = z;
          // 血量和死亡不做插值，收到就生效。
          remote.hp = hp;
          remote.view.setHp(hp);
          if (id === this.selectedId) this.hud.setTargetHp(hp, remote.maxHp);
          if (!this.setRemoteDead(remote, state === STATE_DEAD)) continue;
          if (!remote.dead) {
            this.sound.cancel('fall-' + id);
            continue;
          }
          const distance = Math.hypot(x - this.local.x, z - this.local.z);
          if (distance < HEARING_DISTANCE)
            (falls ??= []).push({ id, remote, own: id === this.targeting.targetId, distance });
        }
        // 同批倒地先发锁定和近处的声音，避免远处的声音挤掉它们。
        if (falls) {
          falls.sort((a, b) => Number(b.own) - Number(a.own) || a.distance - b.distance);
          for (const { id, remote, own } of falls) this.playFall(id, remote, own);
        }
        break;
      }
      case 'moveStopped':
        if (!this.selfDead) this.local.confirmStop(msg.seq, msg.time, msg.x, msg.z);
        break;
      case 'targetCleared':
        if (msg.seq === this.targetSeq && msg.id === this.targeting.targetId) {
          if (this.chaseMoveActive && this.local.hasMovement && !this.movementActive && !this.local.inCombatMotion)
            this.stopAutomaticMove();
          if (msg.reason === 'evading') {
            this.autoAttack.reject(msg.id, performance.now());
            this.floating.spawn(this.local.x, 2.3, this.local.z, '怪物已越过活动边界，正在回位', 'loot-text');
          }
          this.clearTarget(false);
        }
        break;
      case 'combatStance':
        this.viewOf(msg.id)?.setCombatStance(msg.active);
        break;
      case 'combatTarget': {
        const remote = this.remotes.get(msg.id);
        if (remote) remote.combatTargetId = msg.targetId;
        break;
      }
      case 'monsterTarget': {
        const remote = this.remotes.get(msg.id);
        if (!remote) break;
        remote.combatTargetId = msg.targetId ?? undefined;
        if (msg.id === this.selectedId) {
          this.resetThreat();
          this.showTargetAttacker(remote);
        }
        break;
      }
      case 'threatState': this.onThreatState(msg); break;
      case 'retaliationHint':
        // 兼容旧服务的提示；主动选敌只看当前状态，迟到的受击通知不再触发战斗。
        break;
      case 'hit':
        if (msg.to === this.selfId) this.quest?.interrupt();
        this.onHit(msg.from, msg.to, msg.damage, msg.shot, msg.skillFx);
        break;
      case 'attackMiss':
        this.onAttackMiss(msg.id, msg.direction, msg.shot);
        if (msg.id === this.selfId && msg.targetId) {
          const target = this.viewOf(msg.targetId);
          if (target) this.floating.spawn(target.root.position.x, target.headY + .3, target.root.position.z,
            '未命中', 'damage-text missed');
        }
        break;
      case 'firearmState':
        if (msg.charge === SPARK_MAX_STACKS && this.firearm.charge === SPARK_MAX_STACKS - 1) this.sound.play('charge');
        this.firearm = { rounds: msg.rounds, reloadUntil: msg.reloadUntil,
          charge: msg.charge ?? 0, chargeUntil: msg.chargeUntil ?? null };
        this.hud.setFirearm(this.firearm, this.net.serverNow());
        this.selfView?.setReload(msg.reloadUntil, this.net.serverNow());
        break;
      case 'reloadPose': {
        const view = this.viewOf(msg.id);
        view?.setReload(msg.until, this.net.serverNow());
        if (view && (msg.until !== null || msg.completed)) {
          const at = view.root.position;
          this.playAt(msg.completed ? 'reloadEnd' : 'reloadStart', at.x, at.z, msg.id === this.selfId);
        }
        break;
      }
      case 'heal':
        this.onHeal(msg.id, msg.amount, msg.source);
        break;
      case 'equipError':
        this.hud.finishEquip(msg.requestId, msg.reason);
        break;
      case 'inv': {
        if (msg.equipRequestId !== undefined) this.hud.finishEquip(msg.equipRequestId);
        this.relics.panel.inventory({ gold: msg.gold, slots: msg.slots });
        this.interactions.runes(msg.runes ?? {});
        const forged = this.interactions.inventory({ gold: msg.gold, slots: msg.slots }, msg.lostInPvp,
          msg.equipment, msg.equipmentEnhance, msg.weaponGem, msg.equipmentAffixes);
        this.onInventory(msg, msg.equipment, msg.lostInPvp, forged, msg.discarded, msg.equipmentAffixes ?? {}, msg.runes ?? {}, msg.warehouseChange, msg.equipmentEnhance ?? {}, msg.weaponGem);
        break;
      }
      case 'discardError':
        this.hud.discardError(msg.requestId, msg.reason);
        break;
      case 'treasureHint':
        this.hud.setTreasureHint(msg.x, msg.z, performance.now() + Math.max(0, msg.until - this.net.serverNow()));
        this.interactions.notify('最近的可开启宝箱已在小地图上标出，60 秒内有效。', 'treasure_scroll');
        break;
      case 'useError':
        this.interactions.notify('附近没有可开启的宝箱，卷轴没有消耗。', msg.item);
        break;
      case 'itemEffect':
        this.interactions.notify(msg.item === 'rations' ? '行军口粮生效：移动中恢复，受击后中断。' :
          `抗灼药剂生效：剩余 ${Math.ceil((msg.until - this.net.serverNow()) / 1000)} 秒。`, msg.item);
        break;
      case 'attributeState':
        this.hud.setAttributes(msg);
        this.setSelfMaxHp(msg.maxHp);
        break;
      case 'attributeError':
        this.hud.attributes.error(msg.requestId, msg.text);
        break;
      case 'progression': {
        const changed = this.hud.characterLevel !== msg.level;
        this.relics.level = msg.level;
        this.interactions.progression(msg.level);
        this.hud.setProgression(msg.level, msg.xp);
        this.military.setPlayer(this.selfClass, msg.level);
        if (changed) {
          this.relics.panel.levelChanged();
          const target = this.remotes.get(this.selectedId);
          if (target?.kind === 'player') this.targetHonor(target);
        }
        this.hud.setHp(this.selfHp, this.selfMaxHp);
        break;
      }
      case 'quests':
        if (this.questState && msg.state.storyChapter > this.questState.storyChapter) this.sound.play('chapter');
        this.questState = msg.state;
        this.quest?.setState(msg.state);
        break;
      case 'storyError':
        this.quest?.dialog.error(msg.chapter, msg.reason);
        break;
      case 'weeklyError':
        this.quest?.weeklyError(msg.reason);
        break;
      case 'combatMotion':
        this.applyCombatMotion(msg.id, msg.motion);
        break;
      case 'focusState': this.hud.setMana(msg.focus, 100); break;
      case 'technique': {
        const actor = this.viewOf(msg.id);
        if (!actor?.alive) break;
        const origin = actor.root.position;
        const center = msg.skill === 'pledge' && msg.target ? this.viewOf(msg.target)?.root.position ?? msg.center : msg.center;
        if (msg.weapon === 'pistol' && isRangerShot(msg.skill)) {
          this.rangerShot(msg.id, actor, center, msg.target ? this.viewOf(msg.target)?.height : undefined, msg.skill, msg.overcharge);
          if (msg.skill === 'arrowRain') this.mageEffects.release(msg.id, 'bulletRain', origin, center, msg.at);
          break;
        }
        // 持枪的印记与后跃保留原持枪／装填动画，不能套用弓或盾的手臂姿势。
        if (msg.weapon !== 'pistol') actor.performTechnique(msg.skill, center.x, center.z);
        if (msg.weapon === 'bow' && isBowShot(msg.skill)) {
          // 强力射击有唯一目标。多重射击和连射等实际 hit 再登记各支箭。
          if (msg.skill === 'powerShot' && msg.target)
            this.fireBow(msg.id, actor, msg.target, center);
          break;
        }
        this.mageEffects.release(msg.id, msg.skill, origin, center, msg.at);
        if (msg.skill !== 'taunt' && msg.skill !== 'backstep') {
          const cue = msg.skill === 'mark' ? 'charge' : msg.weapon === 'bow' ? 'bowString' :
            msg.skill === 'whirlwind' ? 'slash' : msg.skill === 'shieldBash' ? 'block' : 'shield';
          this.playAt(cue, origin.x, origin.z, msg.id === this.selfId);
        }
        break;
      }
      case 'manaState': this.hud.setMana(msg.mana, msg.maxMana); break;
      case 'castState': this.setMageCast(msg.id, msg.cast, msg.castId); break;
      case 'spellRelease': this.onSpellRelease(msg); break;
      case 'enhanceResult': this.interactions.enhanceResult(msg); break;
      case 'enhanceError': this.interactions.enhanceError(msg.reason, msg.requestId); break;
      case 'skillState': {
        // 初次同步和重发不重放技能起手。使用服务器截止时间，避免本地时钟漂移重复触发。
        if (this.skillAudio) {
          const start = { chargedStrike:'charged', taunt:'taunt', guard:'guard', battleFury:'battleFury' } as const;
          for (const key of Object.keys(start) as (keyof typeof start)[]) {
            const until = msg.cooldowns[key];
            if (until && until !== this.skillAudio[key] && until > this.net.serverNow()) this.sound.play(start[key]);
          }
        }
        this.skillAudio = msg.cooldowns;
        const cooldowns = Object.fromEntries(Object.entries(msg.cooldowns).map(([skill, until]) =>
          [skill, performance.now() + Math.max(0, until - this.net.serverNow())]));
        this.hud.setSkillState({ cooldowns, effects: msg.effects, spellReadyAt: performance.now() + Math.max(0, (msg.spellReadyAt ?? 0) - this.net.serverNow()) });
        this.applySkillPose(this.selfId, msg.effects);
        this.skillEffects.set(this.selfId, msg.effects, this.net.serverNow());
        break;
      }
      case 'skillError':
        this.castRequestedUntil = 0;
        if (msg.skill === 'jump' && this.local.display.awaitingReply) {
          this.local.display.reject(performance.now());
          this.selfView?.cancelJumpPrediction();
          this.releasePendingJumpMove();
          this.jumpInput = 'none';
        } else if (msg.skill === 'dodge' && this.local.display.awaitingDodge) {
          this.local.display.reject(performance.now(), 'dodge');
          this.selfView?.cancelDodgePrediction();
        }
        this.showSkillError(msg.reason, msg.busyReason);
        break;
      case 'maxHpChanged':
      case 'level': {
        const view = this.viewOf(msg.id);
        if (msg.t === 'level') view?.setLevel(msg.level);
        if (msg.id === this.selfId) {
          if (msg.t === 'level') {
            this.sound.play('levelUp');
            const gained = msg.level - this.hud.characterLevel;
            if (gained > 0 && !this.selfDead) this.hud.setBanner(`恭喜升至 ${msg.level} 级，获得 ${gained} 点自由属性点。`);
          }
          this.setSelfMaxHp(msg.maxHp);
        } else {
          const remote = this.remotes.get(msg.id);
          if (remote) {
            remote.maxHp = msg.maxHp;
            remote.hp = Math.min(remote.hp, msg.maxHp);
            view?.setMaxHp(msg.maxHp, remote.hp);
            if (msg.id === this.selectedId) {
              this.hud.setTargetHp(remote.hp, msg.maxHp);
              if (remote.kind === 'player') this.targetHonor(remote);
              if (msg.t === 'level' && remote.monsterKind) this.portraits.queue.bind('target', monsterPortraitRequest(remote.monsterKind, msg.level),
                image => this.hud.setTargetPortrait(image));
            }
          }
        }
        break;
      }
      case 'effects':
        this.applySkillPose(msg.id, msg.effects);
        this.skillEffects.set(msg.id, msg.effects, this.net.serverNow());
        break;
      case 'bossCast':
        this.telegraphs.set(msg.id, msg.cast);
        if (msg.cast) {
          this.viewOf(msg.id)?.cast(msg.cast.yaw);
          if (msg.cast.resolvesAt > this.net.serverNow())
            this.playAt(msg.cast.skill,msg.cast.x,msg.cast.z,false,'warning-' + msg.id);
        } else this.sound.cancel('warning-' + msg.id);
        break;
      case 'bossStatus':
        this.bossStatus = msg.status;
        if (msg.status.phase !== 'alive') this.soundtrack?.bossEnded(msg.status, cue => this.sound.play(cue));
        this.updateBossStatus();
        if (msg.notice) this.interactions.systemNotice(msg.notice.text);
        break;
      case 'equipment': {
        const view = this.viewOf(msg.id);
        if (!view) break;
        const removing = Object.keys(msg.equipment).length < view.equipmentCount;
        view.setEquipment(msg.equipment);
        const { x, z } = view.root.position;
        if (msg.id !== this.selfId || !this.lostInPvp) this.playAt(removing ? 'unequip' : 'equip', x, z, msg.id === this.selfId);
        break;
      }
      case 'setFx': {
        const view = this.viewOf(msg.id);
        if (msg.id === this.selfId) this.hud.flashSetFx(msg.effect, msg.amount);
        if (view) this.sparks.hit({ target: view.root, height: 1, kind: 'blade', swing: false });
        break;
      }
      case 'setState':
        if (msg.id === this.selfId) this.hud.setSetState(msg, this.net.serverNow());
        break;
      case 'appearance':
        this.onAppearance(msg.id, msg.appearance);
        break;
      case 'appearanceError': {
        const seconds = msg.reason === 'cooldown' ? Math.max(1, Math.ceil((msg.retryMs ?? 0) / 1000)) : 0;
        if (seconds > 0) this.appearanceRetryAt = performance.now() + (msg.retryMs ?? 0);
        this.appearanceEditor.error(seconds > 0
          ? `修改造型过于频繁，请等待 ${seconds} 秒后再试。`
          : '现在无法修改造型，请确认角色已回到己方新手村、存活并站定。');
        break;
      }
      case 'welcome':
      case 'pong':
      case 'createCharacter':
      case 'creationError':
        break;
    }
  }

  stop(): void {
    this.hud.touch.cancel();
    this.hud.touch.onAttack = undefined;
    this.hud.touch.onHold = undefined;
    this.hud.touch.onRelease = undefined;
    this.hud.touch.onInteract = undefined;
    this.hud.touch.media.removeEventListener('change', this.onLandscapeTouchChange);
    this.strikeSounds.clear();
    this.sound.leaveWorld();
    this.cancelKeyboard();
    this.autoAttack.reset();
    this.renderer.setAnimationLoop(null);
    this.modelFrames.dispose();
    this.profile?.dispose();
    window.removeEventListener('resize', this.resize);
    window.removeEventListener('keydown', this.onTabKeyDown, true);
    window.removeEventListener('keydown', this.onKeyDown);
    window.removeEventListener('keyup', this.onKeyUp);
    window.removeEventListener('focusin', this.onFocusIn);
    window.removeEventListener('blur', this.onBlur);
    document.removeEventListener('visibilitychange', this.onVisibilityChange);
    this.landscapeTouchQuery.removeEventListener('change', this.onLandscapeTouchChange);
    this.input.dispose();
    this.joystick.dispose();
    this.input.enabled = false;
    this.hud.hideItemTooltip();
    this.hud.onPanelVisibility = null;
    this.hud.onBeforePanelOpen = null;
    this.hud.setCamera(null);
    this.hud.onSort = null;
    this.hud.onSwap = null;
    this.hud.onDiscard = null;
    this.hud.attributes.onSubmit = undefined;
    this.hud.resetBagRequests();
    this.hud.onUsePotion = null;
    this.hud.onSkill = null;
    this.hud.onEquip = null;
    this.hud.onUnequip = null;
    this.hud.onRuneSocket = null;
    this.hud.onRuneUnsocket = null;
    this.hud.onBuy = null;
    this.hud.onSell = null;
    this.hud.onEditAppearance = null;
    this.hud.onMilitary = undefined;
    this.military.dispose();
    this.hud.setExternalPanel(false);
    this.appearanceEditor.dispose();
    this.hud.closePanels();
    this.hud.setBanner(null);
    this.bossStatus = null;
    this.hud.setBossStatus(null);
    this.hud.hideTarget();
    this.hud.hide();
    this.relics.dispose();
    this.hud.worldMap.onMine = undefined;
    this.interactions.dispose();
    this.quest?.dispose();
    for (const remote of this.remotes.values()) remote.view.dispose();
    for (const drop of this.drops.values()) drop.dispose();
    for (const merchant of this.merchants) merchant.view.dispose();
    for (const warehouse of this.warehouses) warehouse.view.dispose();
    this.selfView?.dispose();
    this.portraits.dispose();
    this.hud.setPlayerPortrait(null);
    this.hud.setTargetPortrait(null);
    this.sparks.dispose();
    this.firearmEffects.dispose();
    this.skillEffects.dispose();
    this.mageEffects.dispose();
    this.combatFeedback?.dispose();
    this.hud.onReload = null;
    this.hud.onCancelCast = null;
    this.hud.onDuel = null;
    this.hud.duelAvailability = null;
    this.hud.onPartyAction = null;
    this.hud.onPartySync = null;
    this.hud.partyAvailability = null;
    this.telegraphs.dispose();
    this.world.dispose();
    this.labels.domElement.remove();
    this.renderer.domElement.remove();
    disposeRenderer(this.renderer);
  }

  private needsCreatureNow(id: number, x: number, z: number, target?: number): boolean {
    return !this.selfView || id === this.selectedId || target === this.selfId ||
      (x - this.local.x) ** 2 + (z - this.local.z) ** 2 <= 24 ** 2 || this.world.creatureInView(x, z);
  }

  private onEnter(info: EntityInfo): void {
    if (info.kind === 'drop') {
      this.onDropEnter(info);
      return;
    }
    if (info.id === this.selfId) {
      // 进入世界，或者死亡后在出生点复活（服务端按“离开再进入”处理）。
      this.selfName = info.name;
      this.selfRestAt = info.restAt ?? null;
      this.selfFaction = info.faction;
      this.selfClass = info.classId ?? 'adventurer';
      this.military.setPlayer(this.selfClass, info.level ?? this.hud.characterLevel);
      if (info.appearance) this.selfAppearance = { ...info.appearance };
      this.resetKeyboardState();
      this.local.place(info.x, info.z);
      this.lastSelfMotionStart = -Infinity;
      this.jumpInput = 'none'; this.moveGoal = null;
      this.autoAttack.reset();
      this.clearTarget(false);
      if (!this.selfView) {
        this.selfView = new EntityView(info, true, this.assets, this.itemAssets, this.world.reflections);
        this.applyWork(info.id,this.selfView,info.work);
        this.selfView.setReducedDetail(this.quality.lowDetail);
        this.world.scene.add(this.selfView.root);
        this.hud.enterPlayer(info, this.selfView.portrait);
        if (info.faction && info.appearance) {
          this.hud.setCharacter(info.name, { faction: info.faction, appearance: info.appearance, classId: info.classId }, this.assets, this.itemAssets);
          this.quest = new QuestView(this.map, info.faction, this.hud, this.world.scene,
            this.assets, this.itemAssets, this.world.reflections,
            (message) => this.net.send(message),
            this.pathfinder, (x, z) => { this.relics.interrupt(); return this.requestMove(x, z); }, () => this.selfView?.interact(),
            () => this.relics.level, this.sceneModels);
          this.quest.mountActivity(this.relics.journal);
          this.quest.dialog.militaryButton.onclick = () => { this.quest?.dialog.close(); this.relics.onSupply?.(); };
          this.quest.dialog.meritButton.onclick = () => { this.quest?.dialog.close(); this.relics.mentor('exchange'); };
          this.quest.dialog.deliverButton.onclick = () => { this.quest?.dialog.close(); this.relics.mentor('deliver'); };
          if (this.questState) this.quest.setState(this.questState);
        }
      } else this.selfView.clearSpeech();
      this.selfView.setMilitary(info.military);
      if (info.appearance) this.selfView.setAppearance(info.appearance);
      this.portraits.queue.bind('self', { kind: 'player', name: info.name, appearance: this.selfView.characterAppearance }, image => this.hud.setPlayerPortrait(image));
      this.relics.faction = info.faction; this.relics.level = info.level;
      this.showCarrier(info.id, info.relicUntil ?? 0);
      this.selfView.setEquipment(info.equipment ?? {});
      this.selfView.setCombatStance(!!info.combatStance);
      this.selfView.setReload(info.reloadUntil ?? null, this.net.serverNow());
      this.selfView.place(info.x, info.z);
      this.rig.snapTo(info.x, info.z);
      this.hud.show();
      this.setSelfMaxHp(info.maxHp);
      this.onSelfState(info.x, info.z, info.state, info.hp, info.respawnAt);
      this.skillEffects.track(info.id, this.selfView, info.effects ?? [], this.net.serverNow());
      this.mageEffects.track(info.id, this.selfView, info.effects ?? []);
      if (info.mageCast) this.setMageCast(info.id, info.mageCast, info.mageCast.id, true);
      this.applySkillPose(info.id, info.effects ?? []);
      if (info.motion) this.applyCombatMotion(info.id, info.motion, true);
      return;
    }

    let remote = this.remotes.get(info.id);
    if (!remote) {
      const defer = info.kind === 'monster' && info.monsterKind !== 'ancientDragon' &&
        !this.needsCreatureNow(info.id, info.x, info.z, info.combatTargetId);
      remote = {
        view: new EntityView(info, false, this.assets, this.itemAssets, this.world.reflections,
          Boolean(this.selfFaction && info.faction && this.selfFaction !== info.faction), defer),
        buffer: new SnapshotBuffer(info.kind),
        kind: info.kind,
        name: info.name,
        hp: info.hp,
        maxHp: info.maxHp,
        dead: false,
        faction: info.faction,
        x: info.x,
        z: info.z,
        combatRadius: info.monsterKind === 'ancientDragon'
          ? ANCIENT_DRAGON.combatRadius
          : info.monsterKind ? MONSTERS[info.monsterKind].combatRadius : 0,
        monsterKind: info.monsterKind,
        combatTargetId: info.combatTargetId,
      };
      remote.view.setReducedDetail(this.quality.lowDetail);
      this.remotes.set(info.id, remote);
      this.world.scene.add(remote.view.root);
    }
    remote.honor = info.honor;
    remote.military = info.military;
    if (info.kind === 'player') remote.view.setMilitary(info.military);
    remote.combatTargetId = info.combatTargetId;
    this.showCarrier(info.id, info.relicUntil ?? 0);
    this.applyWork(info.id,remote.view,info.work);
    remote.restAt = info.restAt;
    remote.x = info.x;
    remote.z = info.z;
    remote.hp = info.hp;
    remote.view.place(info.x, info.z);
    remote.view.setHp(info.hp);
    remote.view.setEquipment(info.equipment ?? {});
    remote.view.setCombatStance(!!info.combatStance);
    remote.view.setReload(info.reloadUntil ?? null, this.net.serverNow());
    if (info.cast) this.telegraphs.set(info.id, info.cast);
    // 进入视野时已经死了的，直接显示倒地的样子，不再播一遍倒下的过程。
    this.setRemoteDead(remote, info.state === STATE_DEAD, true);
    this.skillEffects.track(info.id, remote.view, info.effects ?? [], this.net.serverNow());
    this.mageEffects.track(info.id, remote.view, info.effects ?? []);
    if (info.mageCast) this.setMageCast(info.id, info.mageCast, info.mageCast.id, true);
    this.applySkillPose(info.id, info.effects ?? []);
    if (info.motion) this.applyCombatMotion(info.id, info.motion, true);
    // enter 没有采样时间。从当前画面的位置衔接，避免用收包时刻挤掉首段快照。
    const initialTime = info.kind === 'monster' ? this.net.monsterTime() : this.net.playerTime();
    remote.buffer.push(initialTime, info.x, info.z, info.state === STATE_MOVING);
  }

  private showCarrier(id: number, until: number): void {
    if (id === this.selfId) {
      this.relics.carriedUntil = until;
      this.local.speedFactor = (until ? RELIC.speed : 1) * this.movementFactor(this.net.serverNow());
    } else {
      const remote = this.remotes.get(id);
      if (remote) remote.relicUntil = until;
    }
    this.viewOf(id)?.setRelicBag(!!until, () => this.interactions.relicProp('bag'));
  }

  private onDropEnter(info: DropInfo): void {
    if (this.drops.has(info.id)) return;
    const drop = new DropView(info, this.itemAssets, this.world.reflections);
    this.drops.set(info.id, drop);
    this.world.scene.add(drop.root);
  }

  private onAppearance(id: number, appearance: Appearance): void {
    const view = this.viewOf(id);
    if (!view) return;
    view.setAppearance(appearance);
    if (id === this.selfId) {
      const changed = !sameAppearance(this.selfAppearance, appearance);
      this.selfAppearance = { ...appearance };
      if (changed) this.appearanceRetryAt = performance.now() + APPEARANCE_CHANGE_COOLDOWN_MS;
      if (this.selfName && this.selfFaction) {
        const profile = { faction: this.selfFaction, appearance, classId: this.selfClass };
        this.hud.setPlayer(this.selfName, appearance.model);
        this.hud.setCharacter(this.selfName, profile, this.assets, this.itemAssets);
        this.portraits.queue.bind('self', { kind: 'player', name: this.selfName, appearance }, image => this.hud.setPlayerPortrait(image));
      }
      this.appearanceEditor.confirmed();
      return;
    }
    const remote = this.remotes.get(id);
    if (remote && id === this.selectedId && remote.faction) {
      this.hud.showTarget(remote.name, remote.hp, remote.maxHp, {
        kind: 'player',
        id,
        faction: remote.faction,
        portrait: view.portrait,
        hostile: remote.faction !== this.selfFaction,
        duelling: this.duelSession.opponentId === id,
      });
      this.portraits.queue.bind('target', { kind: 'player', name: remote.name, appearance }, image => this.hud.setTargetPortrait(image));
    }
  }

  private appearanceAvailability(now = performance.now()): { available: boolean; note: string } {
    if (!this.selfView || !this.selfFaction || !this.selfAppearance) {
      return { available: false, note: '人物资料尚未加载完成。' };
    }
    if (this.selfDead) return { available: false, note: '角色倒下时不能修改造型。' };
    if (this.local.moving) return { available: false, note: '请先让角色站定，再修改造型。' };
    const village = villageAt(this.villages, this.local.x, this.local.z);
    if (village?.faction !== this.selfFaction) {
      return { available: false, note: '只有回到己方新手村才能修改造型。' };
    }
    if (now < this.appearanceRetryAt) {
      return { available: false, note: `造型师正在准备，请等待 ${Math.ceil((this.appearanceRetryAt - now) / 1000)} 秒。` };
    }
    return { available: true, note: '可选择 6 种体型与 32 种发型；阵营不会改变。' };
  }

  private openAppearanceEditor(): void {
    const state = this.appearanceAvailability();
    this.hud.setAppearanceAvailability(state.available, state.note);
    if (!state.available || !this.selfName || !this.selfAppearance) return;
    this.hud.closePanels();
    this.hud.setExternalPanel(true);
    this.appearanceEditor.open(this.selfName, this.selfAppearance);
  }

  private setSelfMaxHp(maxHp: number): void {
    this.selfMaxHp = maxHp;
    // 可靠上限通知先于快照。只截掉已不可能保留的血量，后续快照再低才是受伤。
    this.selfHp = Math.min(this.selfHp, maxHp);
    this.selfView?.setMaxHp(maxHp, this.selfHp);
    this.hud.setHp(this.selfHp, maxHp);
  }

  /** 服务器发来的自己的权威状态。 */
  private onSelfState(x: number, z: number, state: EntityState, hp: number, respawnAt?: number, sampleTime?: number): void {
    if (hp < this.selfHp || state === STATE_DEAD) {
      this.quest?.interrupt();
      this.interactions.cancelApproach();
    }
    this.selfHp = hp;
    this.selfView?.setHp(hp);
    this.hud.setHp(hp, this.selfMaxHp);

    const dead = state === STATE_DEAD;
    if (!dead) this.lostInPvp = false;
    if (dead !== this.selfDead) {
      this.selfDead = dead;
      this.autoAttack.reset();
      this.selfView?.setDead(dead, respawnAt !== undefined);
      this.input.enabled = !dead && !this.hud.panelOpen;
      this.joystick.setVisible(this.landscapeTouchQuery.matches && !dead && !this.hud.panelOpen);
      if (dead) {
        this.military.close();
        // 倒在服务器说的位置，放下手头的一切。
        this.resetKeyboardState();
        this.local.place(x, z);
        this.jumpInput = 'none'; this.moveGoal = null;
        this.clearTarget(false);
        this.headingToShop = null;
        this.headingToWarehouse = null;
        this.hud.closeShop();
        this.respawnAt = performance.now() +
          (respawnAt !== undefined ? Math.max(0, respawnAt - this.net.serverNow()) : PLAYER_RESPAWN_MS);
        if (this.soundtrack) {
          this.soundtrack.resetBattle();
          this.sound.setScene(region(this.map, this.villages, { x, z }, this.interactions.burning, this.world.lamps >= .5));
        }
        this.sound.cancel?.('cast-' + this.selfId);
        if (sampleTime !== undefined) {
          this.sound.play('playerDeath');
          this.sound.play('fallen');
        }
      } else {
        this.hud.setBanner(null);
        this.sound.play('respawn');
      }
    }
    if (!dead) this.local.onServerState(x, z, state === STATE_MOVING,
      sampleTime === undefined ? Infinity : performance.now() + sampleTime - this.net.serverNow(), sampleTime);
  }

  /** 返回死活有没有变。 */
  private setRemoteDead(remote: Remote, dead: boolean, instant = false): boolean {
    if (remote.dead === dead) return false;
    remote.dead = dead;
    remote.view.setDead(dead, instant);
    return true;
  }

  /** 死亡只由快照确认。等最后一次命中最多 350ms，没有命中通知也能播放。 */
  private playFall(id: number, remote: Remote, own: boolean): void {
    const { view, kind, monsterKind, x, z } = remote;
    const cue: Cue = kind === 'player' ? 'otherPlayerDeath' : monsterKind ? `${monsterKind}Death` : 'monsterDeath';
    const impact = Math.min(.35, Math.max(this.sparks.timeToImpact(view.root), this.sound.pendingImpactDelay(id)));
    const contact = kind === 'player' ? view.deathContactTime : 0;
    this.playAt(cue, x, z, own, 'fall-' + id, Math.max(impact, contact));
  }

  private rangerShot(from: number, actor: EntityView, center: { x: number; z: number }, height: number | undefined,
    skill: SkillId, overcharge?: true, traceOnly = false): void {
    const y = (height ?? 1.8) * .6;
    if (!traceOnly) {
      actor.shoot(center.x, center.z, y, skill === 'flurry' ? 400 : 800);
      this.playAt('gunshot', actor.root.position.x, actor.root.position.z, from === this.selfId);
    }
    if (actor.inForeground && actor.muzzlePosition(this.muzzle)) {
      this.shotTarget.set(center.x, y, center.z);
      this.firearmEffects.shoot(this.muzzle, this.shotTarget, { overcharge });
    }
  }

  private fireBow(from: number, actor: EntityView, to: number, aim: Point, flurryIndex?: number): BowImpact | undefined {
    // 两帧之间也可能换目标并收到一批命中，池满时用此刻的选中对象决定保留哪支箭。
    const bows = this.mageEffects.bows;
    bows.setFocus(this.selfId, this.selectedId);
    return bows.fire(from, actor, to, to ? this.viewOf(to)?.root.position : undefined, aim, flurryIndex);
  }

  private onHit(from: number, to: number, damage: number, shot?: Extract<ServerMsg, { t: 'hit' }>['shot'], skillFx?: SkillHitFx): void {
    if (to === this.selfId) {
      const now = performance.now();
      if (this.attackerId !== from || now >= this.attackerUntil) this.nextCrowdAt = 0;
      this.attackerId = from; this.attackerUntil = now + 6000;
    }
    const attacker = this.viewOf(from);
    const target = this.viewOf(to);
    const secondary = skillFx?.thorns || skillFx?.set === 'windExtra' || skillFx?.set === 'spellEcho' || skillFx?.set === 'riftEcho';
    let bow: BowImpact | undefined;
    if (!secondary && shot?.bow) {
      const point = target?.root.position ?? shot.target;
      if (attacker?.alive) {
        attacker.performTechnique('attack', point.x, point.z);
        bow = this.fireBow(from, attacker, to, point);
      }
    } else if (!secondary && shot?.staff) {
      const position = target?.root.position ?? shot.target;
      if (attacker?.weaponKind === 'staff') attacker.shoot(position.x, position.z, target?.height ?? 1.1, shot.interval);
      this.mageEffects.release(from, 'star', shot.origin, position, this.net.serverNow(), true);
      this.playAt('spellCast', shot.origin.x, shot.origin.z, from === this.selfId);
    } else if (!secondary && shot) {
      const position = target?.root.position ?? shot.target;
      const height = target ? target.root.position.y + target.height * .6 : 1.8 * .6;
      attacker?.shoot(position.x, position.z, height, shot.interval);
      if (attacker?.inForeground && attacker.muzzlePosition(this.muzzle)) {
        this.shotTarget.set(position.x, height, position.z);
        this.firearmEffects.shoot(this.muzzle, this.shotTarget, skillFx);
      }
      this.playAt('gunshot', shot.origin.x, shot.origin.z, from === this.selfId);
    }
    if (!target) return;
    if (to !== this.selfId && from !== this.selfId && to !== this.selectedId && from !== this.selectedId &&
        !target.inForeground && !attacker?.inForeground) return;
    const { x, z } = target.root.position;
    const ownDamage = from === this.selfId && to !== this.selfId;
    const showDamage = () => {
      if (damage <= 0) return;
      const at = target.root.position;
      const className = skillFx?.thorns ? 'damage-text thorns'
        : skillFx?.crit ? 'damage-text crit' : to === this.selfId ? 'damage-text taken' : 'damage-text';
      const prefix = skillFx?.thorns ? '反伤 ' : ownDamage && skillFx?.crit ? '暴击 ' : '';
      this.floating.spawn(at.x, target.headY + 0.3, at.z, `${prefix}-${damage}`, className);
    };
    // 套装追加伤害和反甲各有独立的 hit，但没有第二次出手。伏击和格挡仍属于原攻击。
    if (secondary) {
      showDamage();
      if (skillFx.thorns) target.flash();
      return;
    }
    // 本人的实际伤害直接随服务器命中显示，不受近战接触回调过期影响。
    if (ownDamage) showDamage();
    const own = from === this.selfId || to === this.selfId;
    const remote = this.remotes?.get(from === this.selfId ? to : from);
    if (own) this.soundtrack?.hit(performance.now(),remote?.kind === 'player',remote?.monsterKind === 'ancientDragon');
    const melee = !shot && !skillFx?.spell && !skillFx?.technique;
    if (attacker && skillFx?.technique && isBowShot(skillFx.technique)) {
      if (skillFx.pistolShot === 'extra') {
        this.rangerShot(from, attacker, target.root.position, target.height, skillFx.technique, skillFx.overcharge, skillFx.technique === 'multiShot');
      } else if (!skillFx.pistolShot && attacker.bowDraw?.skill === skillFx.technique) {
        bow = this.fireBow(from, attacker, to, target.root.position, skillFx.flurryIndex);
      }
    }
    const swing = melee && !skillFx?.repel && (attacker?.attack(x, z, skillFx) ?? false);
    if (melee) {
      // 原版挥击本身包含破风和接触。随 hit 响一次，接触回调只处理画面。
      const playerAttack = from === this.selfId || this.remotes.get(from)?.kind === 'player' ||
        this.remotes.get(to)?.kind === 'monster';
      const cue = to === this.selfId ? 'hurt' : !playerAttack ? 'claw' : meleeCue(!skillFx?.repel && !!attacker?.armed);
      this.playAt(cue, x, z, own);
    }
    const staffBolt = shot?.staff || (attacker?.weaponKind === 'staff' &&
      (skillFx?.spell === 'fireBolt' || skillFx?.spell === 'frostBolt'));
    const flight = bow ? Math.max(0, bow.impactAt - performance.now()) / 1000 :
      staffBolt ? (STAFF_RELEASE_MS + STAFF_FLIGHT_MS) / 1000 : 0;
    if (!melee) {
      // 飞行音效交给音频时钟。等到渲染帧再响会晚于已排程的倒地声。
      const group = bow ?? (flight ? { from, to } : undefined);
      const impact = rangedImpactCue(skillFx, staffBolt);
      if (impact) this.playAt(impact, x, z, own, group, flight);
      if (skillFx?.crit && own) this.playAt('crit', x, z, true, group, flight);
      if (to === this.selfId && damage > 0)
        this.playAt(damage >= this.selfMaxHp * .2 ? 'wound' : 'hurt', x, z, true, group, flight);
    }
    this.sparks.hit({
      target: target.root, attacker: attacker?.root, height: target.height, bow,
      from: attacker?.root.position, kind: shot?.bow ? 'bow' : shot?.staff ? 'staff' : shot ? 'pistol' : skillFx?.repel ? undefined : attacker?.weaponKind, swing,
      contactTime: swing ? attacker?.meleeContactTime : flight,
      onImpact: () => {
        if (skillFx) this.skillEffects.impact(from, to, attacker ?? undefined, target, skillFx, this.net.serverNow());
        if (from === this.selfId && (skillFx?.armorBreak || skillFx?.repel)) this.combatFeedback?.trigger(performance.now());
        target.flash();
        target.reactToHit();
        if (!ownDamage) showDamage();
      },
    });

  }

  private onAttackMiss(id: number, direction: Point, shot?: Extract<ServerMsg, { t: 'attackMiss' }>['shot']): void {
    const view = this.viewOf(id);
    if (!view) return;
    const pos = view.root.position;
    const range = shot?.staff ? STAFF_RANGE : 10;
    const x = pos.x + direction.x * range, z = pos.z + direction.z * range;
    if (shot?.bow) {
      view.performTechnique('attack', x, z);
      this.fireBow(id, view, 0, direction);
    } else if (shot?.staff) {
      if (view.weaponKind === 'staff') view.shoot(x, z, pos.y + view.height * .6, shot.interval);
      this.mageEffects.release(id, 'star', pos, { x, z }, this.net.serverNow(), true);
      this.playAt('spellCast', pos.x, pos.z, id === this.selfId);
    } else if (shot) {
      const height = pos.y + view.height * .6;
      view.shoot(x, z, height, shot.interval);
      if (!shot.dry && view.inForeground && view.muzzlePosition(this.muzzle)) {
        this.shotTarget.set(x, height, z);
        this.firearmEffects.shoot(this.muzzle, this.shotTarget);
      }
      if (!shot.dry) this.playAt('gunshot', pos.x, pos.z, id === this.selfId);
    } else {
      view.attack(x, z);
      this.playAt(meleeCue(view.armed), pos.x, pos.z, id === this.selfId);
    }
  }

  /**
   * 在 (x, z) 响一个声音。own 是和自己直接有关的（自己打的、自己挨的），用原本的音量；
   * 别的按离自己多远变小，太远就不响。左右的位置跟着它在画面上的位置走。
   * 声音都是从已有的消息和状态里推出来的，不为它加消息；hit 和 heal 积压时会被丢掉，那一下就没有声音。
   */
  private playAt(id: Cue, x: number, z: number, own: boolean, group?: SoundGroup, delaySeconds = 0): void {
    const volume = own ? 1 : OTHERS_VOLUME * distanceVolume(Math.hypot(x - this.local.x, z - this.local.z));
    if (volume <= 0) return;
    const onScreen = this.projected.set(x, 0, z).project(this.rig.camera);
    this.sound.play(id, volume, THREE.MathUtils.clamp(onScreen.x, -1, 1) * PAN_WIDTH, own, group, delaySeconds);
  }

  private applyWork(id:number, view:EntityView | null, pose?: import('@mmo/shared').WorkPose | null) {
    if (!view || !pose) {
      this.strikeSounds.stop(id);
      view?.setWork(null);
      return;
    }
    const site = this.interactions.workSite(pose.objectId), now = this.net.serverNow();
    view.setWork(pose,now,site);
    if (!site) {
      this.strikeSounds.stop(id);
      return;
    }
    const own = id === this.selfId;
    const groups: SoundGroup[] = [];
    this.strikeSounds.start(id, now-pose.startedAt, MINING_MS, (delay,beat) => {
      const group = own ? {workBeat:beat} : 'strike-'+id+'-'+beat;
      groups.push(group);
      this.playAt(site.sound, site.point.x, site.point.z, own, group, delay);
    }, () => { for (const group of groups) this.sound.cancel(group); }, own);
  }

  private onHeal(id: number, amount: number, source?: 'potion' | 'lifesteal'): void {
    const view = this.viewOf(id);
    if (!view) return;
    const { x, z } = view.root.position;
    // 口粮、套装回血和吸血不会占用持械动作。
    this.floating.spawn(x, view.headY + 0.3, z, `+${amount}`, source === 'lifesteal' ? 'heal-text lifesteal' : 'heal-text');
    if (source !== 'potion') return;
    view.drink();
    // 自己喝药水的声音跟着背包的变化走（见 onInventory），那个不会丢。
    if (id !== this.selfId) this.playAt('drink', x, z, false);
  }

  private showSkillError(reason: SkillErrorReason, busyReason?: SkillBusyReason): void {
    if (!this.selfView) return;
    const busy = busyReason && {
      saving: '正在同步物品，请稍候', delayed: '数据同步异常，正在重试',
      motion: '位移中无法释放', casting: '正在施法中', item: '正在使用物品', interaction: '请先完成当前交互',
    }[busyReason];
    const text = {
      class: '当前职业无法使用', mana: '法力不足', manaFull: '法力已满', focus: '专注不足', ammo: '弹匣已空，请换弹', reloading: '正在换弹', moving: '请站定后施法', busy: busy ?? '请先结束当前动作', target: '需要近处可攻击的目标', weapon: '需要装备适合此技能的武器', blocked: '前方空间不足',
      range: '目标距离过远', obstructed: '目标被障碍物挡住',
      locked: '技能尚未解锁', cooldown: '技能还在冷却', missingItem: '战斗徽记不足', dead: '倒地时无法施放',
    }[reason];
    const now = performance.now();
    if (this.lastSkillError?.text === text && now < this.lastSkillError.until) return;
    this.lastSkillError = { text, until: now + 800 };
    const { x, z } = this.selfView.root.position;
    this.floating.spawn(x, this.selfView.headY + 1.8, z, text, 'skill-error-text');
  }

  private updateBossStatus(): void {
    const status = this.bossStatus;
    if (!status) return;
    let engaged = false;
    for (const [id, remote] of this.remotes) {
      if (remote.monsterKind !== 'ancientDragon') continue;
      if (id === this.targeting.targetId || id === this.selectedId || remote.combatTargetId === this.selfId) engaged = true;
    }
    if (!bossStatusRelevant(this.local.x, this.local.z, this.dragonPoint, engaged)) {
      this.hud.setBossStatus(null);
      return;
    }
    const now = this.net.serverNow();
    const { title, enraged } = bossStatusHeading(status, now);
    if (status.phase === 'alive') {
      const percent = dragonLegendaryPercent(status.level);
      const reward = percent === 100 ? '必出传奇' : percent ? `传奇 ${percent}%`
        : `伤害${ANCIENT_DRAGON.reward.contributionRatio * 100}%或贡献${CONTRIBUTION_ELIGIBLE_RATIO * 100}%`;
      this.hud.setBossStatus(`南三桥 · ${status.level} 级 · ${reward}`, title, true, enraged);
      return;
    }
    if (status.phase === 'settling') {
      this.hud.setBossStatus(`${status.level} 级已击败 · 战利品结算中`, title);
      return;
    }
    const seconds = Math.max(0, Math.ceil((status.nextSpawnAt - now) / 1000));
    const pad = (value: number) => String(value).padStart(2, '0');
    const remaining = seconds
      ? `${Math.floor(seconds / 3600)}:${pad(Math.floor(seconds / 60) % 60)}:${pad(seconds % 60)} 后刷新`
      : '即将刷新';
    this.hud.setBossStatus(`下次刷新 · ${remaining}`, title);
  }

  /**
   * 服务器发来的背包和手里的武器。和上一次比，多出来的就是刚捡到的，在自己头上提示一下；
   * 扣除确认丢弃和仓库存取的数量后，再判断是否喝了药水并开始冷却。
   */
  private onInventory(bag: Bag, gear: Equipment, lostInPvp = false, forged = false, discarded?: DiscardReceipt,
    affixes: AffixMap = {}, runes: RunePouch = {}, warehouseChange?: WarehouseBagChange, enhances: EnhanceMap = {}, weaponGem?: import('@mmo/shared').GemId): void {
    const items = bagTotals(bag);
    const before = this.inventory;
    const gearBefore = this.equipment;
    const count = Object.values(runes).reduce<number>((total,n) => total+(n ?? 0),0);
    if (this.runeCount !== undefined && count < this.runeCount) this.sound.play('rune');
    const previousRunes = this.lastRunes;
    this.lastRunes = runes;
    this.runeCount = count;
    this.inventory = items;
    this.equipment = gear;
    this.hud.setInventory(bag, gear, discarded, affixes, runes, enhances, weaponGem);
    this.military.setInventory(bag, gear);
    if (lostInPvp) {
      this.lostInPvp = true;
      return;
    }
    // 第一次是进入世界时的背包，不算捡到。
    if (!before) return;

    const cue = inventorySound(before, gearBefore, items, gear, discarded, warehouseChange);
    const oldTotal = carriedItems(before, gearBefore), newTotal = carriedItems(items, gear);
    if (!forged) {
      const gained = ITEM_IDS.filter(id => inventoryFeedbackDelta(oldTotal,newTotal,id,warehouseChange) > 0);
      const reward = gained.some(id => ITEMS[id].quality === 'legendary') ? 'legendary'
        : gained.some(id => ITEMS[id].quality === 'rare') ? 'rare' : undefined;
      if (cue && (!reward || cue === 'trade')) this.sound.play(cue);
      if (reward) this.sound.play(reward);
    }
    if (cue === 'drink') {
      this.potionReadyAt = performance.now() + POTION_COOLDOWN_MS;
      this.hud.setPotionCooldown(this.potionReadyAt);
    }
    if (!this.selfView) return;
    const { x, z } = this.selfView.root.position;
    let line = 0;
    if (previousRunes) for (const key of RUNE_IDS) {
      const gain = (runes[key] ?? 0) - (previousRunes[key] ?? 0);
      if (gain > 0) this.interactions.notify('符文袋 +' + gain + ' · ' + runeName(parseRuneId(key)!));
    }
    for (const id of ITEM_IDS) {
      // 手里的那一件也算进去，这样把武器拿起来、收回去不会被当成丢了或者捡到一件。
      const gained = inventoryFeedbackDelta(oldTotal, newTotal, id, warehouseChange);
      if (gained <= 0) continue;
      // 从名字和血条的上方冒出来，不和它们叠在一起。
      const y = this.selfView.headY + 0.9 + line++ * LOOT_TEXT_GAP;
      this.floating.spawn(x, y, z, `+${gained} ${ITEMS[id].name}`, `loot-text ${id}`);
    }
  }

  /** 喝一瓶治疗药水。能不能喝由服务器判定，这里只拦掉明显喝不了的情况。 */
  private usePotion(item: ItemId = 'potion', index?: number): void {
    const now = performance.now();
    if (!this.selfView || this.selfDead || now < this.potionReadyAt) return;
    if ((this.inventory?.[item] ?? 0) < 1 || ((ITEMS[item].heal || ITEMS[item].useEffect === 'rations') && this.selfHp >= this.selfMaxHp)) return;
    this.potionReadyAt = now + USE_RETRY_MS;
    this.net.send({ t: 'use', item, index });
  }

  private keyboardAllowed(ev: KeyboardEvent): boolean {
    return !!this.selfView && !this.selfDead && document.visibilityState === 'visible' &&
      !this.hud.panelOpen && !this.hud.editingActions && !this.hud.menuOpen &&
      !this.quest?.dialog.open && !this.relics.panel.mode && this.interactions.panel.hidden &&
      !ev.isComposing && ev.keyCode !== 229 && !ev.ctrlKey && !ev.metaKey && !ev.altKey &&
      !isTextInput(ev.target) && !isTextInput(document.activeElement);
  }

  private onJoystickChange(direction: Point | null): void {
    const wasActive = this.movementActive;
    this.joystickDirection = direction;
    if (direction && !wasActive) this.beginKeyboard();
    if (direction) this.updateKeyboard(performance.now());
    else if (wasActive && !this.movementActive) this.stopKeyboardOrder();
  }

  private resetKeyboardState(): void {
    this.keyboard.clear();
    this.directionalInput = undefined;
    this.joystickDirection = null;
    this.joystick?.cancel();
    this.keyboardRemaining = undefined;
    this.keyboardGoal = this.keyboardDirection = null;
    this.keyboardLastAt = -Infinity;
  }

  private stopKeyboardOrder(now = performance.now()): void {
    if (this.keyboardGoal) {
      const seq = ++this.targetSeq;
      this.local.stopMovement(now, this.directionalInput ? seq : undefined, this.moveGoal);
      this.chaseSuspended = this.targeting.targetId !== 0;
      this.net.send({ t: 'target', id: this.targeting.targetId, seq, stopMove: true,
        manual: this.manualTarget || undefined });
      this.autoAttack.manual(now);
    }
    this.directionalInput = undefined;
    this.keyboardRemaining = undefined;
    this.keyboardGoal = this.keyboardDirection = null;
    this.keyboardLastAt = -Infinity;
    this.moveGoal = null;
    this.jumpInput = 'none';
  }

  private cancelKeyboard(): void {
    const wasActive = this.movementActive;
    this.keyboard.clear();
    this.joystickDirection = null;
    this.joystick?.cancel();
    if (wasActive) this.stopKeyboardOrder();
  }

  private yieldKeyboard(): void {
    if (this.keyboard.yieldToPointer()) this.stopKeyboardOrder();
  }

  private beginKeyboard(): void {
    this.local.stopMovement();
    this.chaseMoveActive = false;
    this.autoAttack.manual(performance.now());
    this.chaseSuspended = this.targeting.targetId !== 0;
    this.net.send({ t: 'target', id: this.targeting.targetId, seq: ++this.targetSeq, stopMove: true,
      manual: this.manualTarget || undefined });
    this.headingToShop = null;
    this.headingToWarehouse = null;
    this.relics.interrupt();
    this.interactions.close();
    this.net.send({ t: 'cancelInteraction' });
    this.quest?.interrupt();
    this.marker.hide();
    this.keyboardRemaining = undefined;
    this.keyboardGoal = this.keyboardDirection = null;
    this.keyboardLastAt = -Infinity;
  }

  private movementDirection(): Point | null {
    const screen = this.joystickDirection;
    if (!screen) return this.keyboard.direction(this.rig.yawDegrees);
    const yaw = this.rig.yawDegrees * Math.PI / 180;
    return { x: screen.x * Math.cos(yaw) + screen.z * Math.sin(yaw),
      z: screen.z * Math.cos(yaw) - screen.x * Math.sin(yaw) };
  }

  /** 换向消息到达时，服务端可能还在墙角前。提前切段时沿来路回看最多 25 厘米，
   * 剩下约一帧路程时按当前位置判断，避免在拐点停顿。 */
  private canTurnEarly(from: Point, bend: Point, goal: Point): boolean {
    const start = this.local.path?.[this.local.pathIndex - 1];
    if (!start || Math.hypot(bend.x - from.x, bend.z - from.z) <= .1) return true;
    const dx = start.x - from.x, dz = start.z - from.z;
    const distance = Math.hypot(dx, dz);
    const factor = distance > .25 ? .25 / distance : 1;
    return this.pathfinder.lineOfSight(from.x + dx * factor, from.z + dz * factor, goal.x, goal.z);
  }

  private updateKeyboard(now: number, keyChanged = false): void {
    if (!this.movementActive || !this.selfView || this.selfDead) return;
    this.local.advanceKeyboard(now, this.keyboardGoal && this.moveGoal);
    const direction = this.movementDirection();
    if (!direction) { this.stopKeyboardOrder(now); return; }
    if (this.local.display.dodgeInputBlocked) return;
    if (this.local.inCombatMotion && !this.local.jumping) {
      this.keyboardRemaining = undefined;
      this.keyboardGoal = this.keyboardDirection = null;
      return;
    }
    const from = this.local.steeringOrigin;
    const bend = this.keyboardGoal;
    const refresh = shouldRefreshKeyboardGoal(bend, this.keyboardDirection, this.keyboardLastAt,
      from, direction, now, keyChanged && !this.joystickDirection);
    if (this.local.correcting) this.keyboardRemaining = undefined;
    const next = this.keyboardRemaining?.[0];
    if (!refresh && !next) return;

    const current = this.local.path?.[this.local.pathIndex] ?? from;
    const continuing = bend && this.keyboardDirection && sameHeading(this.keyboardDirection, direction) &&
      !this.local.inCombatMotion && !this.local.display.awaitingReply && !this.local.correcting &&
      current.x === bend.x && current.z === bend.z;
    const forward = next && (next.x - from.x) * direction.x + (next.z - from.z) * direction.z >= -1e-6;
    if (refresh) {
      const plan = directionalMovePlan(from, direction,
        (x, z, via) => this.local.findMovePath(x, z, via, DIRECTIONAL_PATH_MAX_EXPANSIONS),
        (ax, az, bx, bz) => this.pathfinder.lineOfSight(ax, az, bx, bz));
      // 直线落点贴墙或还不能安全转弯时，保留已提交的路段和后续可走的绕行路线。
      if (continuing && (!plan || (plan.fallback && forward) || !this.canTurnEarly(from, bend, plan.path[1]))) {
        this.keyboardLastAt = now;
      } else if (!plan) {
        this.stopKeyboardOrder(now);
        this.keyboardDirection = direction;
        this.keyboardLastAt = now;
        return;
      } else {
        // 短拐点刚续行就可能到重算时间。重发同一落点会让服务端放弃正在处理的路线。
        // 只替换后续路段，当前段走完、改向或切换输入设备时仍正常提交。
        const goal = plan.path[1];
        const sameStep = continuing && this.local.path && bend.x === goal.x && bend.z === goal.z &&
          this.directionalInput && ('joystick' in this.directionalInput) === !!this.joystickDirection;
        if (!sameStep && !this.sendKeyboardStep(plan.path[0], goal, now)) return;
        this.keyboardRemaining = plan.path.length > 2 ? plan.path.slice(2) : undefined;
        this.keyboardDirection = direction;
        this.keyboardLastAt = now;
        return;
      }
    }
    // 短拐角可能在节流期内走完。沿刚算好的路线续一段，只验直线，不重新寻路。
    if (!continuing || !forward || Math.hypot(bend.x - from.x, bend.z - from.z) > .35 ||
      !this.pathfinder.lineOfSight(from.x, from.z, next.x, next.z) || !this.canTurnEarly(from, bend, next)) return;
    if (this.sendKeyboardStep({ x: from.x, z: from.z }, next, now)) this.keyboardRemaining?.shift();
  }

  /** 只提交当前可见的拐点，避免两端因起点相差半步而各自从障碍物的不同侧绕行。 */
  private sendKeyboardStep(from: Point, goal: Point, now: number): boolean {
    const input = this.joystickDirection ? { joystick: true } as const : { keyboard: true } as const;
    if (this.local.display.awaitingReply && !this.local.jumping) {
      this.jumpInput = 'pending';
    } else {
      if (!this.net.send({ t: 'moveTo', x: goal.x, z: goal.z, ...input })) return false;
      if (!this.local.jumping) this.local.followMovePath([from, goal], false, now);
    }
    this.directionalInput = input;
    this.moveGoal = this.keyboardGoal = goal;
    return true;
  }

  private readonly onKeyUp = (ev: KeyboardEvent): void => {
    if (!isMoveKey(ev.code)) return;
    const wasActive = this.movementActive;
    if (!this.keyboard.release(ev.code) || !wasActive) return;
    if (this.movementActive) this.updateKeyboard(performance.now(), true);
    else this.stopKeyboardOrder();
  };

  private readonly onFocusIn = (ev: FocusEvent): void => {
    if (isTextInput(ev.target) || this.hud.editingActions) {
      this.hud.touch.cancel();
      this.cancelKeyboard();
    }
  };

  private readonly onBlur = (): void => {
    this.hud.touch.cancel();
    this.input.cancelRotation();
    this.input.cancelAttack();
    this.input.cancelMouseSkills();
    this.input.cancelNavigation();
    this.cancelKeyboard();
  };

  private readonly onVisibilityChange = (): void => {
    this.profile?.reset();
    if (document.visibilityState === 'hidden') {
      this.quality.update(performance.now(), false);
      this.onBlur();
    }
  };

  private readonly onLandscapeTouchChange = (): void => {
    const landscape = this.landscapeTouchQuery.matches;
    this.hud.touch.cancel();
    this.joystick.setFixedHost(this.hud.touch.media.matches ? this.hud.touch.stick : null);
    this.joystick.setVisible(landscape && !this.selfDead && !this.hud.panelOpen);
    this.input.setLandscapeTouchMode(landscape, this.hud.touch.media.matches);
  };

  private readonly onKeyDown = (ev: KeyboardEvent): void => this.handleKeyDown(ev);

  private readonly onTabKeyDown = (ev: KeyboardEvent): void => this.handleTabKeyDown(ev);

  /** 游戏内 Tab 在选中和取消目标间切换，始终不交给浏览器切换焦点。 */
  private handleTabKeyDown(ev: KeyboardEvent): void {
    if (ev.code !== 'Tab' || ev.ctrlKey || ev.metaKey || ev.altKey) return;
    // 首次入场尚未确认操作方式，键盘用户需要用 Tab 从选项移到确认键。
    if (ev.target && ev.target instanceof Element && ev.target.closest('#control-intro')) return;
    ev.preventDefault();
    ev.stopPropagation();
    if (ev.repeat || ev.isComposing || ev.keyCode === 229 || document.visibilityState !== 'visible') return;
    if (!this.selfView || this.selfDead || this.hud.panelOpen || this.hud.editingActions ||
      this.quest?.dialog.open || this.relics.panel.mode || this.interactions.panel.hidden === false) return;
    if (this.selectedId || this.targeting.targetId) {
      this.tabClearedTarget = true;
      this.cancelSelectedTarget();
    }
    else this.selectNearestTarget();
  }

  private handleKeyDown(ev: KeyboardEvent): void {
    if (this.hud.mapOpen) {
      if (ev.key === 'Escape' || ev.key === 'm' || ev.key === 'M') {
        ev.preventDefault(); this.hud.closeMap();
      }
      return;
    }
    if (isMoveKey(ev.code)) {
      if (!this.keyboardAllowed(ev)) return;
      ev.preventDefault();
      if (ev.repeat) return;
      const wasActive = this.movementActive;
      if (!this.keyboard.press(ev.code)) return;
      if (!wasActive && this.movementActive) this.beginKeyboard();
      this.updateKeyboard(performance.now(), true);
      return;
    }
    if (this.quest?.dialog.open || this.relics.panel.mode) return;
    if (this.interactions.panel.hidden === false) {
      if (ev.key === 'Escape') { ev.preventDefault(); this.interactions.close(); }
      return;
    }
    if (this.hud.editingActions || this.hud.menuOpen || ev.isComposing || ev.keyCode === 229) return;
    // 按住不放时的自动重复不算；正在输入框里打字时也不算。
    if (ev.repeat || ev.ctrlKey || ev.metaKey || ev.altKey) return;
    const target = ev.target;
    if (target instanceof HTMLInputElement || target instanceof HTMLTextAreaElement ||
      target instanceof HTMLElement && target.isContentEditable) return;
    if (ev.key === 'Enter' && !this.hud.panelOpen &&
        !(target instanceof Element && target.closest('button, select, summary, a, [contenteditable="true"]')) &&
        this.hud.chat.focusFromGame()) {
      ev.preventDefault();
      this.input.cancelRotation();
      this.cancelKeyboard();
    } else if (/^[0-9]$/.test(ev.key) && !this.selfDead) {
      ev.preventDefault(); this.hud.activateSlot((Number(ev.key) + 9) % 10);
    }
    else if ((ev.key === 'f' || ev.key === 'F') && this.controlMode === 'wasd' && !this.hud.panelOpen) {
      ev.preventDefault();
      this.interactNearby();
    }
    else if (ev.code === 'Space' && !this.hud.panelOpen && !this.selfDead) {
      ev.preventDefault(); this.useSkill(this.spaceAction);
    }
    else if ((ev.key === 'r' || ev.key === 'R') && !this.hud.panelOpen) {
      ev.preventDefault();
      this.reload();
    }
    else if (ev.key === 'b' || ev.key === 'B') this.hud.toggleBag();
    else if (ev.key === 'm' || ev.key === 'M') { ev.preventDefault(); this.hud.toggleMap(); }
    else if (ev.key === 'Escape') {
      if (this.mageCast) { ev.preventDefault(); this.cancelMageCast(); return; }
      if (this.selectedId || this.targeting.targetId) this.cancelSelectedTarget();
      this.interactions.close();
      this.net.send({t:'cancelInteraction'});
      this.hud.chat.collapse();
      this.headingToShop = null;
      this.headingToWarehouse = null;
      this.hud.closePanels();
    }
  }

  private viewOf(id: number): EntityView | null {
    return id === this.selfId ? this.selfView : (this.remotes.get(id)?.view ?? null);
  }

  private combatFacing(targetId: number, x: number, z: number): number | undefined {
    if (!targetId || targetId === this.selfId && this.selfDead || this.remotes.get(targetId)?.dead) return undefined;
    const position = this.viewOf(targetId)?.root.position;
    return position ? Math.atan2(position.x - x, position.z - z) : undefined;
  }

  private reload(): void {
    if (!this.selfDead && isPistol(this.equipment)) this.net.send({ t: 'reload' });
  }

  // ---- 输入 ----

  private moveGoal: Point | null = null;
  /** 显式改点优先于旧路线。超时后先恢复普通移动，迟到的确认仍能识别这次改点。 */
  private jumpInput: 'none' | 'pending' | 'sent' = 'none';
  private lastSelfMotionStart = -Infinity;
  private threatExpiresAt = 0;

  private useSkill(skill: SkillId): void {
    if (this.selfDead || this.selfName === null || !this.selfView || this.local.inCombatMotion) return;
    // 场景里的鼠标绑定可以绕过动作栏，选敌和交互完成后再拦截不可释放的射击。
    if (isRangerShot(skill) && isPistol(this.equipment)) {
      const problem = firearmProblem(this.firearm);
      if (problem) { this.showSkillError(problem); return; }
    }
    const now = performance.now();
    if (skill === 'jump' || skill === 'dodge') {
      if (this.local.display.awaitingMotion) return;
      if (this.hud.skillReadyAt(skill) > now) { this.showSkillError('cooldown'); return; }
    }
    const direction = skill === 'dodge' ? this.movementDirection() : null;
    const next = skill === 'dodge' ? this.local.path?.[this.local.pathIndex] :
      skill === 'jump' ? runningJumpWaypoint(this.local) : undefined;
    const yaw = direction ? Math.atan2(direction.x, direction.z) : next &&
      Math.hypot(next.x - this.local.x, next.z - this.local.z) > .001 ?
      Math.atan2(next.x - this.local.x, next.z - this.local.z) : this.selfView.root.rotation.y;
    if (skill === 'dodge') this.autoAttack.delayAcquire(now);
    if (skill === 'dodge') {
      this.headingToShop = null; this.headingToWarehouse = null; this.quest?.interrupt(); this.interactions.close();
    }
    const sent = this.net.send({ t: 'skill', skill, ...((skill === 'dodge' || skill === 'jump' || skill === 'backstep') ? { direction: { x: Math.sin(yaw), z: Math.cos(yaw) } } : {}) });
    if ((skill === 'arcaneBurst' || skill === 'starfall') && sent) {
      this.castRequestedUntil = now + 1500;
      this.hud.touch?.cancelAttack();
      // 自动普攻无需续报。继续发送旧的按下会被服务端当成新攻击，打断刚开始的读条。
      if (this.targeting.targetId && !this.manualTarget) this.releaseHeldAttack();
    }
    if (skill === 'jump' && sent) {
      this.local.display.prepare(yaw, now, this.relics.carriedUntil ? RELIC.speed : 1);
      this.selfView.startJumpPrediction(now);
      if (!this.local.hasMovement || (this.targeting.targetId && !this.movementActive)) this.moveGoal = null;
    } else if (skill === 'dodge' && sent) {
      this.local.display.prepareDodge(yaw, now, this.relics.carriedUntil ? RELIC.speed : 1);
      this.selfView.startDodgePrediction(now);
    }
  }

  private cancelMageCast(): void {
    if (this.mageCast) this.net.send({ t: 'cancelCast', castId: this.mageCast.id });
  }

  private setMageCast(id: number, cast: MageCast | null, version: number, restore = false): void {
    const previous = this.castVersions.get(id) ?? 0;
    if (version < previous || (cast && version === previous)) return;
    this.sound?.cancel?.('cast-' + id);
    this.castVersions.set(id, version);
    this.viewOf(id)?.setMageCast(cast, this.net.serverNow());
    this.mageEffects.cast(id, cast);
    if (id === this.selfId) { this.mageCast = cast; this.castRequestedUntil = 0; this.hud.setCast(cast); }
    if (cast && !restore) {
      const view = this.viewOf(id);
      if (view) this.playAt('channel', view.root.position.x, view.root.position.z, id === this.selfId, 'cast-' + id);
    }
  }

  private onSpellRelease(msg: Extract<ServerMsg, { t: 'spellRelease' }>): void {
    this.viewOf(msg.id)?.releaseSpell(msg.skill, msg.to.x, msg.to.z);
    this.mageEffects.release(msg.id, msg.skill, msg.from, msg.to, this.net.serverNow(), msg.staff);
    this.sound?.cancel?.('cast-' + msg.id);
    this.playAt(SPELL_CUES[msg.skill], msg.from.x, msg.from.z, msg.id === this.selfId);
  }

  private movementFactor(now: number): number {
    return frostSpeedFactor(true, this.frostUntil, now) * professionSpeed(this.selfClass, this.pursuitUntil > now, this.spinUntil > now);
  }

  private applySkillPose(id: number, effects: readonly ActiveEffect[]): void {
    if (id === this.selfId) {
      this.frostUntil = effects.find(e => e.id === 'frostSlow')?.until ?? 0;
      this.pursuitUntil = effects.find(e => e.id === 'pursuit')?.until ?? 0;
      this.spinUntil = effects.find(e => e.id === 'whirlwind')?.until ?? 0;
    }
    const view = this.viewOf(id);
    if (this.mageEffects.set(id, effects, this.net.serverNow()) && view?.alive) this.playAt('shieldBreak', view.root.position.x, view.root.position.z, id === this.selfId);
    const repel = effects.find(e => e.id === 'repel');
    if (repel) view?.setCombatPose('repel', performance.now() + repel.until - this.net.serverNow(), SKILLS.repel.durationMs);
  }

  private applyCombatMotion(id: number, motion: CombatMotion, restore = false): void {
    const now = performance.now(), serverNow = this.net.serverNow();
    const offset = now - serverNow;
    if (id === this.selfId) {
      if (this.selfDead || this.selfName === null || motion.start <= this.lastSelfMotionStart) return;
      this.lastSelfMotionStart = motion.start;
      this.keyboardRemaining = undefined;
      // 起跳后重选同一个点也算新指令，只有沿用旧路线时才检查是否已经到达。
      const goal = this.moveGoal;
      const resume = motion.skill === 'jump' && (this.movementActive || !this.targeting.targetId) && goal &&
        (this.jumpInput !== 'none' || !this.local.reachesMoveGoal(goal, motion)) &&
        this.local.findMovePath(goal.x, goal.z, motion.to);
      if (!resume || (this.jumpInput !== 'sent' && !this.net.send({ t: 'moveTo', ...goal, ...this.directionalInput }))) {
        this.moveGoal = null;
        this.headingToShop = null; this.headingToWarehouse = null; this.quest?.interrupt(); this.interactions.close();
      }
      this.jumpInput = 'none';
      if (this.local.display.awaitingReply && (motion.skill !== 'jump' || motion.until <= serverNow))
        this.selfView?.cancelJumpPrediction();
      if (this.local.display.awaitingDodge && (motion.skill !== 'dodge' || motion.until <= serverNow))
        this.selfView?.cancelDodgePrediction();
      this.local.setCombatMotion({ ...motion, start: motion.start + offset, until: motion.until + offset }, now);
    }
    this.skillEffects?.motion(id, motion, serverNow);
    if (motion.until <= serverNow) return;
    if (!restore && id === this.selfId && motion.skill !== 'repel') this.sound?.play(motion.skill === 'jump' ? 'jump' : 'roll');
    const until = motion.until + offset;
    // 其他角色的脚下位置来自稍早的插值快照，动作本身仍沿用原来的时间轴。
    const displayedUntil = until + (id === this.selfId ? 0 : INTERP_DELAY_MS);
    const view = this.viewOf(id);
    if (motion.skill === 'repel') {
      view?.suppressSteps(displayedUntil);
      return;
    }
    if (motion.skill === 'backstep') {
      view?.suppressSteps(displayedUntil);
      return;
    }
    view?.turnTo(motion.to.x, motion.to.z);
    view?.setCombatPose(motion.skill, until, motion.until - motion.start,
      motion.skill === 'jump' ? { ...motion.to, at: displayedUntil } : undefined);
  }

  private onMoveInput(x: number, z: number): void {
    if (!this.requestMove(x, z)) return;
    this.relics.interrupt();
    this.interactions.close();
    this.quest?.interrupt();
  }

  /** 任务续行复用普通移动，但不能把自己的下一段当作手动取消导航。 */
  private requestMove(x: number, z: number): boolean {
    if (!this.selfView || this.selfDead || this.local.display.dodgeInputBlocked ||
        (this.local.inCombatMotion && !this.local.jumping)) return false;
    this.yieldKeyboard();
    if (!this.moveToward(x, z)) return false;
    this.headingToShop = null;
    this.headingToWarehouse = null;
    this.marker.show(x, z);
    return true;
  }

  private moveToward(x: number, z: number): boolean {
    if (this.local.display.dodgeInputBlocked || (this.local.inCombatMotion && !this.local.jumping)) return false;
    const path = this.local.findMovePath(x, z);
    if (!path) return false;
    this.clearTarget(true, 'manual');
    if (this.local.jumping || this.local.display.awaitingReply) {
      if (this.local.jumping) {
        if (!this.net.send({ t: 'moveTo', x, z })) return false;
      } else {
        this.jumpInput = 'pending';
      }
    } else {
      if (!this.net.send({ t: 'moveTo', x, z })) return false;
      this.local.followMovePath(path);
    }
    this.moveGoal = { x, z };
    return true;
  }

  /** 被拒或等到超时，期间新点的目的地仍按普通移动执行一次。 */
  private releasePendingJumpMove(): void {
    if (this.jumpInput !== 'pending' || !this.moveGoal || this.local.inCombatMotion) return;
    const { x, z } = this.moveGoal;
    const path = this.local.findMovePath(x, z);
    if (path && this.net.send({ t: 'moveTo', x, z, ...this.directionalInput })) {
      this.local.followMovePath(path, false, this.directionalInput ? performance.now() : undefined);
      this.jumpInput = 'sent';
    } else { this.moveGoal = null; this.jumpInput = 'none'; }
  }

  private onHover(point: HoverPoint | null): void {
    if (!point || !this.selfView || this.selfDead) {
      this.hud.hideItemTooltip();
      return;
    }
    const id = this.pickAt(point.px, point.py);
    const drop = this.drops.get(id);
    if (drop) this.hud.showDropTooltip(id, drop.item, drop.count, point.clientX, point.clientY, drop.info);
    else this.hud.hideItemTooltip();
  }

  /** 点击与悬浮共用候选目标，实体重叠时才不会提示一件、点中另一件。 */
  private pickAt(px: number, py: number, touch = false): number {
    const canvas = this.renderer.domElement;
    const mines = this.interactions.mineLabels;
    const rect = this.drops.size || mines?.size ? canvas.getBoundingClientRect() : null;
    const label = rect && pickDropLabel(this.drops, px + rect.left, py + rect.top, touch ? 10 : 4);
    if (label?.direct) return label.id;
    const vein = rect && mines?.size ? pickDropLabel(mines, px + rect.left, py + rect.top, touch ? 8 : 3) : null;
    if (vein?.direct) return vein.id;
    const width = canvas.clientWidth;
    const height = canvas.clientHeight;
    const camera = this.rig.camera;
    camera.updateMatrixWorld();
    const v = this.projected;
    const candidates: PickCandidate[] = [];
    /** 投影实际显示的脚底和头顶，跳起的玩家也能直接点中。 */
    const add = (id: number, x: number, z: number, h: number, footY = 0): void => {
      v.set(x, footY, z).project(camera);
      const foot = { x: v.x, y: v.y, z: v.z };
      v.set(x, footY + h, z).project(camera);
      const candidate = screenPickCandidate(id, foot, { x: v.x, y: v.y, z: v.z }, width, height, MIN_PICK_RADIUS, camera.coordinateSystem);
      if (candidate) candidates.push(candidate);
    };
    for (const [id, remote] of this.remotes) {
      if (remote.dead) continue;
      const pos = remote.view.root.position;
      add(id, pos.x, pos.z, remote.view.height, pos.y);
    }
    for (const [id, drop] of this.drops) add(id, drop.x, drop.z, drop.height);
    for (const { id, at, view } of this.merchants) {
      if (view.root.visible) add(id, at.x, at.z, view.height);
    }
    for (const { id, at, view } of this.warehouses) {
      if (view.root.visible) add(id, at.x, at.z, view.height);
    }
    for (const site of this.quest?.landmarks ?? []) {
      if (site.mesh.visible) add(site.pickId, site.x, site.z, 1.7);
    }

    for (const c of this.relics.crates.values()) if (c.root.visible) add(c.id,c.x,c.z,1.05);
    for (const t of this.interactions.targets) if (t.marker.visible)
      add(t.pickId, t.object.x, t.object.z, t.object.mine ? t.marker.position.y : 1.2);
    // 名称边缘的容错区只在点空时生效，不能抢走旁边怪物或交互对象的点击。
    return pickEntity(candidates, px, py) || label?.id || vein?.id || 0;
  }

  /** 按下时先看有没有点中怪物或地上的物品。px、py 是相对画布左上角的像素坐标。 */
  private onPick(px: number, py: number, source: 'mouse' | 'touch' = 'touch'): boolean {
    if (!this.selfView || this.selfDead) return false;
    if (source === 'mouse') this.yieldKeyboard();
    return this.handleScenePick(this.pickAt(px, py, source === 'touch'));
  }

  /** 鼠标右键、触摸和左键点中可交互对象时沿用同一入口。 */
  private handleScenePick(id: number): boolean {
    if (id === 0) return false;
    const drop = this.drops.get(id);
    if (drop) {
      // 寻路成功后才接管移动，走到物品跟前由服务器自动拾取。
      this.onMoveInput(drop.x, drop.z);
      return true;
    }
    this.quest?.interrupt();
    if (this.relics.select(id)) return true;
    this.relics.interrupt();
    if (this.interactions.select(id)) return true;
    this.interactions.close();
    const merchant = this.merchants.find((shop) => shop.id === id);
    if (merchant) {
      this.headingToWarehouse = null;
      this.visitMerchant(merchant);
      return true;
    }
    const warehouse = this.warehouses.find((npc) => npc.id === id);
    if (warehouse) {
      this.headingToShop = null;
      this.visitWarehouse(warehouse);
      return true;
    }
    if (this.quest?.select(id)) return true;
    this.headingToShop = null;
    this.headingToWarehouse = null;
    const remote = this.remotes.get(id);
    if (!remote) return false;
    this.selectTarget(id, remote, false);
    return true;
  }

  /** F 键和横屏交互键共用距离判定及点选入口。 */
  private interactNearby(): void {
    if (!this.selfView || this.selfDead) return;
    let nearestId = 0;
    let closest = KEY_INTERACT_RANGE;
    const consider = (id: number, x: number, z: number, reach = 0): void => {
      const distance = Math.hypot(x - this.local.x, z - this.local.z) - reach;
      if (distance <= closest) { closest = distance; nearestId = id; }
    };
    for (const [id, drop] of this.drops) consider(id, drop.x, drop.z);
    for (const { id, at } of this.merchants) consider(id, at.x, at.z, 1.2);
    for (const { id, at } of this.warehouses) consider(id, at.x, at.z, 1.2);
    for (const site of this.quest?.landmarks ?? []) if (site.mesh.visible) consider(site.pickId, site.x, site.z, 1.2);
    for (const crate of this.relics.crates.values()) if (crate.root.visible) consider(crate.id, crate.x, crate.z, 1.2);
    for (const target of this.interactions.targets) if (target.marker.visible) consider(target.pickId, target.object.x, target.object.z, 1.2);
    if (!nearestId) {
      this.floating.spawn(this.local.x, 2.1, this.local.z, '附近没有可交互目标', 'loot-text');
      return;
    }
    if (this.joystick?.active) this.joystick.cancel();
    this.handleScenePick(nearestId);
  }

  /** Tab 选敌时，同距离按实体编号固定选择，避免快照顺序影响结果。 */
  private selectNearestTarget(): boolean {
    if (!this.selfView || this.selfDead || this.hud.panelOpen || this.quest?.dialog.open ||
      this.relics.panel.mode || this.interactions.panel.hidden === false) return false;
    let nearestId = 0, nearest: Remote | undefined, closest = Infinity;
    for (const [id, remote] of this.remotes) {
      if (!this.canAttack(remote) || !Number.isFinite(remote.x) || !Number.isFinite(remote.z)) continue;
      const distance = Math.max(0, Math.hypot(remote.x - this.local.x, remote.z - this.local.z) - remote.combatRadius);
      if (distance < closest || (distance === closest && id < nearestId)) {
        nearestId = id;
        nearest = remote;
        closest = distance;
      }
    }
    if (!nearest) return false;
    this.quest?.interrupt();
    this.relics.interrupt();
    this.interactions.close();
    this.headingToShop = null;
    this.headingToWarehouse = null;
    this.selectTarget(nearestId, nearest, false);
    return true;
  }

  /** 点中的对象和已有锁定优先。跑动中左键普攻落空时，先尝试锁定射程内的怪物。 */
  private onAttackPick(px: number, py: number, slot: MouseSlot = 0): boolean {
    if (!this.selfView || this.selfDead) return false;
    const picked = this.pickAt(px, py);
    if (picked !== 0 && !this.remotes.has(picked)) {
      this.handleScenePick(picked);
      return false;
    }
    const profile = attackProfile(this.equipment, this.relics.level);
    const assist = slot === 0 && !picked && !this.selectedId && !this.targeting.targetId &&
      (this.movementActive || this.local.hasMovement) && !this.local.inCombatMotion && !this.local.display.awaitingMotion;
    const id = assist ? this.autoAttack.nearestMonster(performance.now(), this.local, this.remotes, profile)
      : picked || this.selectedId;
    const remote = this.remotes.get(id);
    if (!remote) {
      this.attackDirection = this.attackAim(px, py);
      return true;
    }
    if (picked && !this.canAttack(remote)) { this.showVillageAttackProblem(remote); return false; }
    // 左键明确点中敌人时接管手动目标和空闲索敌，保留已有的右键追击。
    const mode = assist ? 'movingAttack' : slot === 0 && picked !== 0 ? 'lock' : 'manual';
    const takeOver = mode === 'lock' && (this.manualTarget || this.autoAttack.active);
    if (this.targeting.targetId !== id || this.selectedId !== id || takeOver) {
      this.selectTarget(id, remote, false, mode);
    }
    if (!this.canAttack(remote)) { this.showVillageAttackProblem(remote); return false; }
    const dx = remote.x - this.local.x, dz = remote.z - this.local.z;
    const distance = Math.hypot(dx, dz);
    if (distance > profile.range + remote.combatRadius) return false;
    if (!this.pathfinder.lineOfSight(this.local.x, this.local.z, remote.x, remote.z)) {
      this.floating.spawn(this.local.x, 2.3, this.local.z, '目标被障碍阻挡', 'loot-text');
      return false;
    }
    this.attackDirection = distance > 1e-6 ? { x: dx / distance, z: dz / distance } : this.attackAim(px, py);
    return true;
  }

  private attackAim(px: number, py: number): Point {
    const canvas = this.renderer.domElement;
    const camera = this.rig.camera;
    if (canvas.clientWidth > 0 && canvas.clientHeight > 0) {
      this.attackNdc.set(px / canvas.clientWidth * 2 - 1, 1 - py / canvas.clientHeight * 2);
      camera.updateMatrixWorld();
      this.attackRay.setFromCamera(this.attackNdc, camera);
      if (this.attackRay.ray.intersectPlane(this.attackGround, this.attackHit)) {
        const dx = this.attackHit.x - this.local.x, dz = this.attackHit.z - this.local.z;
        const distance = Math.hypot(dx, dz);
        if (distance > 1e-6) return { x: dx / distance, z: dz / distance };
      }
    }
    const yaw = this.selfView?.root.rotation.y ?? 0;
    return { x: Math.sin(yaw), z: Math.cos(yaw) };
  }

  /** 普攻键接管自动攻击，但只停止追击器发出的路线，不打断摇杆或点地移动。 */
  private startTouchAttack(): boolean {
    if (!this.selfView || this.selfDead || this.hud.panelOpen || this.hud.editingActions) return false;
    const profile = attackProfile(this.equipment, this.relics.level);
    const id = this.selectedId || this.autoAttack.nearestMonster(performance.now(), this.local, this.remotes, profile);
    const remote = this.remotes.get(id);
    if (!remote || !this.canAttack(remote)) return false;
    this.releaseHeldAttack();
    if (this.chaseMoveActive && !this.movementActive && !this.local.inCombatMotion) this.stopAutomaticMove();
    this.chaseMoveActive = false;
    if (!this.manualTarget || this.targeting.targetId !== id) this.selectTarget(id, remote, false, 'movingAttack');
    const dx = remote.x - this.local.x, dz = remote.z - this.local.z;
    const distance = Math.hypot(dx, dz);
    if (distance > profile.range + remote.combatRadius) return false;
    if (!this.pathfinder.lineOfSight(this.local.x, this.local.z, remote.x, remote.z)) {
      this.floating.spawn(this.local.x, 2.3, this.local.z, '目标被障碍阻挡', 'loot-text');
      return false;
    }
    this.attackDirection = distance > 1e-6 ? { x: dx / distance, z: dz / distance } : undefined;
    this.sendAttack(true);
    return true;
  }

  private sendAttack(pressed: boolean): void {
    this.net.send({ t: 'attack', pressed, ...(pressed && this.attackDirection ? { direction: this.attackDirection } : {}) });
    if (!pressed) this.attackDirection = undefined;
  }

  /** 停止横屏普攻键、鼠标左键和 WASD 普攻槽位的续报，直到下次按下。 */
  private releaseHeldAttack(): void {
    this.hud.touch?.cancelAttack();
    this.input?.cancelAttack();
    if (this.mouseAttackSlot != null) this.onMouseRelease(this.mouseAttackSlot);
  }

  /** 模式二：鼠标键点到敌人先选中再释放槽位动作；点到场景对象仍走普通交互。 */
  private onMouseSkill(slot: MouseSlot, px: number, py: number): void {
    if (!this.selfView || this.selfDead || this.hud.panelOpen) return;
    if (this.mouseAttackSlot !== null && this.mouseAttackSlot !== slot) this.onMouseRelease(this.mouseAttackSlot);
    const action = this.hud.mouseAction(slot);
    if (action.kind === 'attack') {
      if (!this.onAttackPick(px, py, slot)) return;
      this.mouseAttackSlot = slot;
      this.sendAttack(true);
      return;
    }
    const picked = this.pickAt(px, py);
    if (picked !== 0 && !this.remotes.has(picked) && this.handleScenePick(picked)) return;
    const remote = this.remotes.get(picked);
    if (remote) {
      if (!this.canAttack(remote)) {
        this.showVillageAttackProblem(remote);
        return;
      }
      this.selectTarget(picked, remote, false, 'manual');
    }
    this.useSkill(action.id);
  }

  private onMouseRelease(slot: MouseSlot): void {
    if (this.mouseAttackSlot !== slot) return;
    this.mouseAttackSlot = null;
    this.sendAttack(false);
  }

  private onMouseHold(slot: MouseSlot): void {
    if (this.mouseAttackSlot === slot && !this.selfDead && !this.hud.panelOpen) this.sendAttack(true);
  }

  /** 动作栏里的鼠标技能格也要能点；普通攻击只发一次短按。 */
  private pulseMouseAttack(_slot: MouseSlot): void {
    if (!this.selfView || this.selfDead || this.mouseAttackSlot !== null) return;
    this.sendAttack(true);
    window.setTimeout(() => { if (this.mouseAttackSlot === null) this.sendAttack(false); }, 120);
  }

  /** 自动与手动选敌共用目标栏；手动再次点中同一只怪也必须接管并更新指令序号。 */
  private selectTarget(id: number, remote: Remote, automatic: boolean, mode: 'chase' | 'lock' | 'manual' | 'movingAttack' = 'chase'): void {
    this.tabClearedTarget = false;
    this.hud.touch?.cancelAttack();
    this.input?.cancelAttack();
    // 左键锁定和追击都允许服务端在射程内自动普攻，只有追击会主动下达移动。
    this.chaseSuspended = mode !== 'chase';
    // 跑动普攻只补选目标，保留玩家的点地路线、键盘方向和落地续跑。
    const stopMove = mode !== 'movingAttack' && (this.local.cancelJumpRun() ||
      (this.chaseSuspended && !this.movementActive && this.local.hasMovement && this.targeting.targetId !== id));
    if (stopMove && !this.movementActive) this.local.stopMovement();
    const attackId = this.canAttack(remote) ? id : 0;
    if (mode !== 'movingAttack' && (stopMove || attackId || this.targeting.targetId)) {
      this.moveGoal = null; this.jumpInput = 'none';
    }
    if (!automatic) {
      // 鼠标普攻和槽位技能选敌不经过场景点选，不能让原采集意图在下一帧清掉新目标。
      this.interactions.cancelApproach();
      if (stopMove) this.quest?.interrupt();
      if (this.autoAttack.active) {
        if (!stopMove) this.stopAutomaticMove();
        this.targeting.clear();
      }
      this.autoAttack.manual(performance.now());
    }
    if (!attackId) this.showVillageAttackProblem(remote);
    const wasAttacking = this.targeting.targetId !== 0;
    this.targeting.set(attackId);
    this.manualTarget = (mode === 'manual' || mode === 'movingAttack') && attackId !== 0;
    if (!attackId) {
      // 转去查看队友时，停下上一次追击已下达的移动。
      this.ring.hide();
      if (wasAttacking && !stopMove) this.stopAutomaticMove();
    }
    this.net.send({ t: 'target', id: attackId, seq: ++this.targetSeq, stopMove: stopMove || undefined,
      manual: this.manualTarget || undefined });
    this.showSelectedTarget(id, remote, automatic);
  }

  private targetHonor(remote: Remote): void {
    if (remote.kind !== 'player' || !remote.faction) { this.hud.setTargetHonor(remote.honor ?? ''); return; }
    const badge = remote.military;
    const enemy = this.selfFaction && remote.faction !== this.selfFaction;
    const expected = enemy && withinMilitaryLevelGap(this.relics.level, remote.view.characterLevel)
      ? '预计 +' + killPoints(this.military.rank, badge?.rank) + ' 军功' : '';
    this.hud.setTargetHonor([badge ? MILITARY_RANKS[badge.rank].name : '未授衔', expected,
      badge?.title && MILITARY_TITLES[badge.title], remote.honor].filter(Boolean).join(' · '));
  }

  /** 只更新查看的对象；单挑接受时显示对手，但不替玩家发出攻击或追击。 */
  private showSelectedTarget(id: number, remote: Remote, automatic = false): void {
    const changed = this.selectedId !== id;
    if (changed) this.nextCrowdAt = 0;
    this.selectedId = id;
    this.hud.showTarget(remote.name, remote.hp, remote.maxHp, remote.kind === 'player' ? {
      kind: 'player', id, faction: remote.faction, portrait: remote.view.portrait, hostile: remote.faction !== this.selfFaction,
      duelling: this.duelSession.opponentId === id,
    } : { kind: 'monster', monsterKind: remote.monsterKind }, automatic);
    this.targetHonor(remote);
    this.showTargetAttacker(remote);
    if (changed) {
      this.resetThreat();
      this.portraits.queue.bind('target', remote.kind === 'player'
        ? { kind: 'player', name: remote.name, appearance: remote.view.characterAppearance } : monsterPortraitRequest(remote.monsterKind, remote.view.characterLevel),
        image => this.hud.setTargetPortrait(image));
    }
  }

  /** 目标框里显示这只怪正在打谁；看的不是怪物时什么都不显示。 */
  private showTargetAttacker(remote: Remote): void {
    const id = remote.kind === 'monster' ? remote.combatTargetId ?? 0 : 0;
    const label = remote.monsterKind === 'ancientDragon' ? '普攻目标' : '正在攻击';
    const name = id === this.selfId ? '你' : this.remotes.get(id)?.name ?? '其他玩家';
    this.hud.setTargetAttacker(id === 0 ? null : label + '：' + name);
  }

  private resetThreat(): void {
    this.threatExpiresAt = 0;
    this.hud.setThreat(null);
  }

  /** 普攻目标用可靠消息更新，过期或迟到的状态不能覆盖新目标。 */
  private onThreatState(msg: Extract<ServerMsg, { t: 'threatState' }>): void {
    if (msg.id !== this.selectedId) return;
    const remote = this.remotes.get(msg.id);
    if (!remote || remote.kind !== 'monster' || (remote.combatTargetId ?? null) !== msg.targetId) return;
    if (!msg.you || !msg.targetId || remote.dead) return this.resetThreat();
    const left = msg.tauntUntil ? msg.tauntUntil - this.net.serverNow() : 1500;
    if (left <= 0) return this.resetThreat();
    this.threatExpiresAt = performance.now() + Math.min(1500, left);
    this.hud.setThreat(threatMeter(msg.you, msg.targetId === this.selfId, msg.tauntUntil > 0));
  }

  /**
   * 点了商人：已经在他跟前就直接打开商店，否则先走过去。
   * 走过去用的是普通的 moveTo，服务器不知道“去找商人”这回事，它只在买卖时检查离商人够不够近。
   */
  private visitMerchant(merchant: Merchant): void {
    const m = merchant.at;
    const dx = this.local.x - m.x;
    const dz = this.local.z - m.z;
    const distance = Math.hypot(dx, dz);
    if (distance <= CLIENT_SHOP_RANGE) {
      this.clearTarget(true, 'manual');
      this.moveGoal = null; this.jumpInput = 'none';
      this.headingToShop = null;
      this.headingToWarehouse = null;
      this.activeShop = merchant;
      this.hud.openShop();
      return;
    }
    // 停在商人朝自己这一侧的面前，不站到他身上去。
    const x = m.x + (dx / distance) * INTERACT_STAND_DISTANCE;
    const z = m.z + (dz / distance) * INTERACT_STAND_DISTANCE;
    if (!this.moveToward(x, z)) return;
    this.headingToShop = merchant;
  }

  /** 每帧调用：走到商人跟前时打开商店，走远了关上；远得看不见时不画他。 */
  private updateMerchant(dt: number): void {
    for (const merchant of this.merchants) {
      const { at, view } = merchant;
      const distance = Math.hypot(this.local.x - at.x, this.local.z - at.z);
      view.root.visible = distance <= MERCHANT_VISIBLE_DISTANCE;
      if (!this.selfDead) {
        if (this.headingToShop === merchant && distance <= CLIENT_SHOP_RANGE) {
          this.headingToShop = null;
          this.activeShop = merchant;
          this.hud.openShop();
        }
        if (this.activeShop === merchant && this.hud.shopOpen) {
          if (distance > CLIENT_SHOP_RANGE + SHOP_CLOSE_MARGIN) this.hud.closeShop();
          else view.turnTo(this.local.x, this.local.z);
        }
      }
      if (view.root.visible) view.update(dt, this.rig.screenUp);
    }
  }

  /** 点了仓库管理员：先走到跟前，再由仓库面板向服务器请求打开。 */
  private visitWarehouse(npc: Warehouse): void {
    const at = npc.at;
    const dx = this.local.x - at.x;
    const dz = this.local.z - at.z;
    const distance = Math.hypot(dx, dz);
    if (distance <= CLIENT_WAREHOUSE_RANGE) {
      this.clearTarget(true, 'manual');
      this.moveGoal = null; this.jumpInput = 'none';
      this.headingToWarehouse = null;
      this.relics.openWarehouse(at);
      return;
    }
    const x = at.x + (dx / distance) * INTERACT_STAND_DISTANCE;
    const z = at.z + (dz / distance) * INTERACT_STAND_DISTANCE;
    if (!this.moveToward(x, z)) return;
    this.headingToWarehouse = npc;
  }

  /** 每帧调用：走到仓库管理员跟前时打开仓库，远得看不见时不画他。 */
  private updateWarehouse(dt: number): void {
    for (const npc of this.warehouses) {
      const { at, view } = npc;
      const distance = Math.hypot(this.local.x - at.x, this.local.z - at.z);
      view.root.visible = distance <= MERCHANT_VISIBLE_DISTANCE;
      if (!this.selfDead && this.headingToWarehouse === npc && distance <= CLIENT_WAREHOUSE_RANGE) {
        this.headingToWarehouse = null;
        this.relics.openWarehouse(at);
      }
      if (view.root.visible) view.update(dt, this.rig.screenUp);
    }
  }

  private partyAvailability(id: number): string | null | undefined {
    const other = this.remotes.get(id);
    if (!other || other.kind !== 'player' || !this.selfFaction || other.faction !== this.selfFaction) return undefined;
    if (id === this.selfId) return '不能邀请自己。';
    return null;
  }

  private duelAvailability(id: number): string | null | undefined {
    const other = this.remotes.get(id);
    if (!other || other.kind !== 'player' || !this.selfFaction || other.faction !== this.selfFaction) return undefined;
    if (this.duelSession.busy) return DUEL_ERRORS.busy;
    const reason = duelInvitationProblem({ ...this.local, id: this.selfId, dead: this.selfDead, faction: this.selfFaction,
      safe: !!villageAt(this.villages, this.local.x, this.local.z) },
    { ...other, id, safe: !!villageAt(this.villages, other.x, other.z) });
    if (reason) return DUEL_ERRORS[reason];
    return this.pathfinder.lineOfSight(this.local.x, this.local.z, other.x, other.z) ? null : DUEL_ERRORS.blocked;
  }

  private canAttack(remote: Remote): boolean {
    if (remote.dead) return false;
    if (remote.kind === 'monster') return !isPistol(this.equipment) || !villageAt(this.villages, this.local.x, this.local.z);
    if (!this.selfFaction || !remote.faction) return false;
    const duelling = this.duelSession.opponentId !== 0 && this.remotes.get(this.duelSession.opponentId) === remote;
    if (this.selfFaction === remote.faction) return duelling &&
      !villageAt(this.villages, this.local.x, this.local.z) && !villageAt(this.villages, remote.x, remote.z);
    return villagePvpProblem(this.villages, { x: this.local.x, z: this.local.z, faction: this.selfFaction }, remote) === null;
  }

  private showVillageAttackProblem(remote: Remote): void {
    if (remote.dead) return;
    let text: string | undefined;
    if (remote.kind === 'player' && this.selfFaction && remote.faction && this.selfFaction !== remote.faction) {
      const problem = villagePvpProblem(this.villages, { x: this.local.x, z: this.local.z, faction: this.selfFaction }, remote);
      if (problem === 'protectedTarget') text = '对方受到本村保护';
      else if (problem === 'protectedBorder') text = '不能从本村攻击村外目标';
    } else if (remote.kind === 'monster' && isPistol(this.equipment) && villageAt(this.villages, this.local.x, this.local.z)) {
      text = '离开村庄后才能向怪物射击';
    }
    if (text) this.floating.spawn(this.local.x, 2.3, this.local.z, text, 'loot-text');
  }

  /** 按键取消目标时只停止目标追击，不截断玩家主动走位。 */
  private cancelSelectedTarget(): void {
    const chasing = this.targeting.targetId !== 0 && !this.chaseSuspended && !this.manualTarget && !this.autoAttack.active;
    this.clearTarget(true, chasing ? 'stop' : 'manual');
  }

  /** 放弃当前的目标。notify 为 false 时不通知服务器（服务器自己已经清掉了，比如玩家死亡）。 */
  private clearTarget(notify: boolean, input?: 'manual' | 'stop'): void {
    this.releaseHeldAttack();
    this.manualTarget = false;
    this.chaseSuspended = false;
    this.chaseMoveActive = false;
    const sendTarget = notify && (this.targeting.targetId !== 0 || input !== undefined);
    if (input === 'stop') this.local.stopMovement();
    const stopMove = sendTarget && (input === 'stop' || this.local.cancelJumpRun());
    if (this.autoAttack.active && !this.selfDead && !stopMove) this.stopAutomaticMove();
    if (input) this.autoAttack.manual(performance.now());
    else this.autoAttack.finish();
    if (sendTarget) {
      this.net.send({ t: 'target', id: 0, seq: ++this.targetSeq, stopMove: stopMove || undefined });
      if (stopMove) {
        this.moveGoal = null; this.jumpInput = 'none';
      }
    }
    if (this.selectedId) this.nextCrowdAt = 0;
    this.selectedId = 0;
    this.threatExpiresAt = 0;
    this.targeting.clear();
    this.ring.hide();
    this.hud.hideTarget();
    this.portraits.queue.bind('target', null, image => this.hud.setTargetPortrait(image));
  }

  private stopAutomaticMove(): void {
    const { x, z } = this.local;
    if (this.local.hasMovement && this.local.requestMove(x, z)) {
      this.local.stopMovement();
      this.net.send({ t: 'moveTo', x, z });
    }
  }

  private acquireAutoTarget(now: number): void {
    if (this.tabClearedTarget) return;
    const id = this.autoAttack.acquire({
      now, self: this.local,
      busy: !!this.mageCast || this.duelSession.busy || this.movementActive || this.jumpInput === 'pending' || this.local.hasMovement || this.local.display.yaw !== undefined ||
        this.headingToShop !== null || this.selfRestAt !== null || this.relics.busy || this.interactions.busy || !!this.quest?.busy,
      alive: !!this.selfView && this.selfName !== null && !this.selfDead, foreground: document.visibilityState === 'visible',
      selectedId: this.selectedId,
    }, this.remotes, attackProfile(this.equipment, this.relics.level));
    if (id) this.selectTarget(id, this.remotes.get(id)!, true);
  }

  setAutoAttack(enabled: boolean): void {
    if (this.autoAttack.enabled === enabled) return;
    if (!enabled && this.autoAttack.active) this.clearTarget(true);
    if (enabled) this.tabClearedTarget = false;
    this.autoAttack.enabled = enabled;
    this.autoAttack.reset();
  }

  setSpaceAction(action: SpaceAction): void { this.spaceAction = action; }

  /** 切换战斗操作模式只丢弃正在按下的键和未完成的鼠标输入，不重置目标、冷却或战斗状态。 */
  setControlMode(mode: 'mouse' | 'wasd'): void {
    const changed = this.controlMode !== mode;
    this.controlMode = mode;
    this.input.controlMode = mode;
    if (!changed) return;
    this.hud.touch?.cancelAttack();
    this.mouseAttackSlot = null;
    this.cancelKeyboard();
    this.input.cancelAttack();
    this.input.cancelNavigation();
  }

  /**
   * 追击当前的目标：服务端只判定伤害，把角色带到目标旁边是客户端的事。
   * 这里发出的移动和点击地面完全一样，走的是同一套预测和校验。
   */
  private chaseTarget(now: number): void {
    if (this.mageCast || this.castRequestedUntil > now || this.local.inCombatMotion || this.local.display.preparing || !this.selectedId) return;
    const remote = this.remotes.get(this.selectedId);
    if (!remote || remote.dead || (this.targeting.targetId && !this.canAttack(remote))) {
      // 本村守方不能被追击器带出庇护范围；手动 WASD 路线仍由玩家控制。
      const stop = remote && !remote.dead && this.chaseMoveActive && !this.movementActive;
      this.clearTarget(true, stop ? 'stop' : undefined);
      return;
    }
    if (!this.targeting.targetId) return;
    const profile = attackProfile(this.equipment, this.relics.level);
    if (this.autoAttack.active && !this.autoAttack.inRange(this.local, remote, profile)) {
      this.clearTarget(true);
      return;
    }
    const pos = remote.view.root.position;
    this.ring.show(pos.x, pos.z);
    if (this.movementActive || this.chaseSuspended) return;
    // 自动模式只原地攻击；手动点选才交给追击器，防止射程边缘自动向前挪动。
    if (this.autoAttack.active) return;
    const order = this.targeting.update(now, { x: this.local.x, z: this.local.z, moving: this.local.hasMovement }, remote, profile);
    if (order) {
      if (this.local.requestMove(order.x, order.z)) {
        this.chaseMoveActive = order.x !== this.local.x || order.z !== this.local.z;
        this.net.send({ t: 'moveTo', x: order.x, z: order.z });
      }
    }
  }

  /** 先收本帧的真实落脚，再按动画周期检查是否漏步。两路共用一个以步长计的倒计时。 */
  private updateSteps(dt: number, keyboardTravel = 0): void {
    const contact = this.footfall;
    this.footfall = undefined;
    if (contact?.landing) {
      this.sound.play(contact.cue);
      this.sound.play('land');
      this.stepIn = 1;
      return;
    }
    const seconds = this.selfView?.stepSeconds;
    if (this.selfDead || this.local.correcting || this.local.inCombatMotion || this.local.display.yaw !== undefined ||
        (!keyboardTravel && (!seconds || !this.local.moving))) {
      this.stepIn = FIRST_STEP;
      return;
    }
    // 低帧率下键盘可能一帧跑完 4 米，跑步动画还没来得及触发落脚。
    // 只用本帧实际走过的普通路段估算耗时，完整一步约半秒。
    const elapsed = Math.max(dt, keyboardTravel / (MOVE_SPEED * this.local.speedFactor));
    this.stepIn -= elapsed / (seconds ?? .5);
    if (contact) {
      // 刚补过的一步即使随后才检测到脚掌接地也不能响两次。
      if (this.stepIn > .5) return;
      this.stepIn = 1;
      this.sound.play(contact.cue);
    } else {
      // 给短暂的姿态混合和帧间误差留出余量，卡顿后最多补当前一步。
      if (this.stepIn > (this.selfView?.footAudioReady ? -.2 : 0)) return;
      this.stepIn = Math.max(.8, this.stepIn + 1);
      const { x, z } = this.local.display;
      this.sound.play(stepCue(this.map, x, z, !!this.equipment.feet));
    }
  }

  setCombatFeedback(enabled: boolean): void { this.combatFeedback.setEnabled(enabled); }

  setQuality(mode: QualityMode): void {
    const wasReduced = this.quality.lowDetail;
    const wasUltra = this.quality.ultra;
    if (this.quality.setMode(mode)) this.applyQuality(wasReduced, wasUltra);
  }

  private applyResolution(): void {
    const ratio = this.quality.pixelRatio(window.devicePixelRatio);
    // Three.js 重设相同像素比也会清空画布。单独调整特效或贴图时保留原缓冲区。
    if (this.renderer.getPixelRatio() !== ratio) this.renderer.setPixelRatio(ratio);
  }

  private applyQuality(wasReduced?: boolean, wasUltra = false): void {
    this.applyResolution();
    const reduced = this.quality.lowDetail;
    if (wasReduced !== reduced || wasUltra !== this.quality.ultra) {
      this.nextCrowdAt = 0;
      this.world.setReducedDetail(reduced, this.quality.ultra);
      this.selfView?.setReducedDetail(reduced);
      for (const remote of this.remotes.values()) remote.view.setReducedDetail(reduced);
    }
    this.world.setSurfaceDetail(this.quality.detailedSurfaces());
  }

  private readonly resize = (): void => {
    const width = this.container.clientWidth || window.innerWidth;
    const height = this.container.clientHeight || window.innerHeight;
    this.applyResolution();
    this.renderer.setSize(width, height);
    this.viewport.set(width, height);
    this.labels.setSize(width, height);
    this.rig.resize(width / height);
    this.world.setViewScale(this.rig.viewScale);
  };

  private readonly frame = (): void => {
    const now = performance.now();
    // 切到后台再回来时 dt 会很大，限制一下避免一步跨太远。
    const dt = Math.min(0.1, (now - this.lastFrameAt) / 1000);
    this.lastFrameAt = now;

    const wasReduced = this.quality.lowDetail;
    if (this.quality.update(now, document.visibilityState === 'visible')) {
      if (wasReduced === this.quality.lowDetail) this.applyResolution();
      else this.applyQuality(wasReduced);
    }

    if (this.threatExpiresAt && now >= this.threatExpiresAt) this.resetThreat();
    this.input.update(now);
    this.hud.duel.frame(this.net.serverNow());
    this.hud.updateCast(this.net.serverNow());
    this.local.speedFactor = (this.relics.carriedUntil ? RELIC.speed : 1) * this.movementFactor(this.net.serverNow());

    const fromX = this.local.x, fromZ = this.local.z;
    const ordinaryRun = this.directionalInput && !this.local.correcting && !this.local.inCombatMotion;
    if (this.selfDead) {
      const seconds = Math.ceil((this.respawnAt - now) / 1000);
      const status = this.lostInPvp ? 'PvP 战败 · 装备已保留' : '你倒下了';
      this.hud.setBanner(seconds > 0 ? `${status} · ${seconds} 秒后在本村复活` : '正在复活…', 'death');
    } else {
      if (this.movementActive || this.hud.touch.holdingAttack) {
        if (this.hud.panelOpen || this.hud.editingActions || this.hud.menuOpen ||
            this.quest?.dialog.open || this.relics.panel.mode || !this.interactions.panel.hidden ||
            isTextInput(document.activeElement) || document.visibilityState !== 'visible') {
          this.cancelKeyboard();
          this.hud.touch.cancelAttack();
        } else {
          if (this.movementActive) this.updateKeyboard(now);
          this.hud.touch.tickAttack(now);
        }
      }
      this.chaseTarget(now);
      this.local.update(dt, now, this.moveGoal, !!this.directionalInput);
      if (!this.local.display.preparing) this.releasePendingJumpMove();
      this.acquireAutoTarget(now);
    }
    const display = this.local.display;
    if (this.selfView) {
      this.selfView.setPose(display.x, display.z, this.local.moving, display.yaw,
        this.combatFacing(this.targeting.targetId, display.x, display.z), this.local.correcting, display.travel);
      if (this.selfRestAt && !this.local.moving && !this.selfDead) {
        this.selfView.setResting(true); this.selfView.turnTo(this.selfRestAt.x, this.selfRestAt.z);
      }
      this.selfView.update(dt, this.rig.screenUp, now);
    }

    // 其他玩家保持固定插值目标。快照迟到时两种时钟都只沿已知位置播放。
    const playerTime = this.net.playerTime();
    const monsterTime = this.net.monsterTime();
    if (now >= this.nextCrowdAt) {
      this.nextCrowdAt = now + 250;
      const people: CrowdMember[] = [];
      for (const [id, r] of this.remotes) if (r.kind === 'player') people.push({
        id, distance2: (r.x - this.local.x) ** 2 + (r.z - this.local.z) ** 2, foreground: r.view.inForeground,
        pinned: id === this.selectedId || (id === this.attackerId && now < this.attackerUntil),
      });
      this.foregroundIds = foregroundPlayers(people, this.quality.lowDetail, this.quality.ultra);
    }
    installPlayerModels(this.remotes, this.foregroundIds, this.quality.lowDetail);
    let monsters = 0;
    this.nearbyPlayers.length = 0;
    this.world.crowdShadows.begin();
    for (const [id, remote] of this.remotes) {
      if (remote.kind === 'monster') monsters++;
      else {
        const foreground = this.foregroundIds.has(id);
        remote.view.setForeground(foreground);
        if (foreground && !remote.dead) this.nearbyPlayers.push(remote.view);
      }
      if (remote.buffer.sample(remote.kind === 'monster' ? monsterTime : playerTime, this.sample)) {
        remote.view.setPose(this.sample.x, this.sample.z, this.sample.moving && !remote.dead, undefined,
          remote.kind === 'player' ? this.combatFacing(remote.combatTargetId ?? 0, this.sample.x, this.sample.z) : undefined);
        if (remote.restAt && !this.sample.moving && !remote.dead) {
          remote.view.setResting(true); remote.view.turnTo(remote.restAt.x, remote.restAt.z);
        } else if (!remote.restAt) remote.view.setResting(false);
      }
      if (remote.view.creaturePending) {
        if (!this.needsCreatureNow(id, remote.x, remote.z, remote.combatTargetId)) {
          this.deferredCreatures.push(remote.view);
          continue;
        }
        remote.view.installPendingCreature();
      }
      remote.view.update(dt, this.rig.screenUp, now);
      if (remote.kind === 'player') remote.view.updateShadow(this.world.crowdShadows);
    }
    this.world.crowdShadows.finish();
    const dropTime = this.net.serverNow();
    for (const drop of this.drops.values()) drop.update(dt, dropTime, this.rig.screenUp);
    this.updateMerchant(dt);
    this.updateWarehouse(dt);
    this.relics.update(this.local, this.local.hasMovement, this.selfDead, this.net.serverNow());
    if ((this.quest?.dialog.open || this.military.open) && this.selfFaction) {
      const at = mentorPosition(this.map.size, this.selfFaction);
      const away = Math.hypot(at.x-this.local.x, at.z-this.local.z) > CLIENT_QUEST_INTERACTION_RANGE;
      this.military.setNear(!away && !this.selfDead);
      if (this.quest?.dialog.open) {
        updateHidden(this.quest.dialog.meritButton, away);
        updateHidden(this.quest.dialog.militaryButton, away);
        updateHidden(this.quest.dialog.deliverButton, away || !this.relics.carriedUntil);
      }
    }
    this.quest?.update(this.local.x, this.local.z, now, this.selfDead, dt, this.local.hasMovement || this.jumpInput === 'pending');
    const phase = this.net.dayPhase();
    this.world.setDayPhase(phase);
    const moving = this.local.hasMovement || this.local.inCombatMotion || this.local.display.awaitingMotion || this.jumpInput === 'pending';
    this.interactions.update(this.local.x,this.local.z,this.net.serverNow(),dt,this.selfDead,this.selfFaction,this.quality.lowDetail,moving,this.world.lamps);

    this.marker.update(dt);
    this.ring.update(dt);
    this.floating.update(dt);
    this.sparks.update(dt);
    this.firearmEffects.update(dt);
    this.hud.setFirearm(this.firearm, this.net.serverNow());
    this.telegraphs.update(this.net.serverNow());
    this.updateBossStatus();
    this.rig.update(display.x, display.z, dt, this.local.inCombatMotion || display.preparing);
    // 投影偏移用画布的逻辑尺寸。写完 HUD 后再读取 DOM 宽高会让浏览器同步排版。
    this.combatFeedback?.update(this.rig.camera, now, this.viewport.x, this.viewport.y);
    this.skillEffects.update(this.net.serverNow(), this.rig.camera, this.selfId, this.selectedId,
      now < this.attackerUntil ? this.attackerId : 0, this.quality.lowDetail);
    this.world.update(this.rig.camera, now / 1000, { x: display.x, z: display.z }, dt, this.interactions.sceneryBounds);
    // 转镜头可能让刚才的画外怪物在本帧入画。用最新视锥和插值位置复核，画外每帧预装两只。
    for (let i = 0; i < this.deferredCreatures.length; i++) {
      const view = this.deferredCreatures[i], { x, z } = view.root.position;
      if (i < 2 || this.world.creatureInView(x, z)) view.installPendingCreature();
      view.update(dt, this.rig.screenUp, now);
    }
    this.deferredCreatures.length = 0;
    if (this.quality.lowDetail) {
      const camera = this.rig.camera;
      const scale = camera.projectionMatrix.elements[5] * this.renderer.domElement.height / 2;
      for (const remote of this.remotes.values()) if (remote.kind === 'player')
        remote.view.updatePlayerLod(camera.matrixWorldInverse, scale, display.x, display.z);
    }
    this.world.footprints.update(now, this.rig.camera, this.selfName ? this.selfView : null, this.nearbyPlayers);
    const keyboardTravel = ordinaryRun && this.directionalInput
      ? Math.hypot(this.local.x - fromX, this.local.z - fromZ) : 0;
    this.updateSteps(dt, keyboardTravel);
    if (this.selfName && !this.selfDead) {
      const scene = this.soundtrack.update(now,display,this.bossStatus,this.net.serverNow(),cue => this.sound.play(cue),this.interactions.burning,this.world.lamps >= .5);
      if (scene) this.sound.setScene(scene);
    }

    const appearance = this.appearanceAvailability(now);
    this.hud.setAppearanceAvailability(appearance.available, appearance.note);

    this.mageEffects.update(this.net.serverNow(), this.rig.camera, this.selfId, this.selectedId, this.quality.lowDetail, now);
    const beforeRender = this.profile ? performance.now() : 0;
    try {
      renderWorld(this.renderer, this.labels, this.world.scene, this.rig.camera, this.world.reflections.surfaces.programs);
    } catch (error) {
      // 延迟编译的新材质也可能在提交前同步失败，此时设备不会触发异步错误事件。
      if (!isWebGPU(this.renderer)) throw error;
      this.renderer.onError(String(error));
      return;
    }
    this.profile?.rendered(beforeRender, this.renderer);
    this.portraits.queue.update();

    this.hud.frame(now, {
      rtt: this.net.rtt,
      players: this.remotes.size - monsters + (this.selfView ? 1 : 0),
      monsters,
      x: this.local.x,
      z: this.local.z,
      yaw: this.selfView?.root.rotation.y ?? 0,
      dayPhase: phase,
      corrections: this.local.corrections,
      serverNow: this.net.serverNow(),
    });
    this.modelFrames.update(now);
    this.profile?.finish(now, this.renderer, this.quality, this.remotes.size, this.drops.size);
  };
}
