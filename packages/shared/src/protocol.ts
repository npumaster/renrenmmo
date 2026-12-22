import { readMilitaryCraft } from './militaryCraft';
import { readAddAttributes } from './attributes';
import type { AddAttributes, AttributeState } from './attributes';
import type { MilitaryCraft, MilitaryCraftResult } from './militaryCraft';
import type { MilitaryBadge, MilitaryMessage, MilitaryRequest } from './military';
import { isCharacterClass } from './classes';
import type { CharacterClass, MageCast, MageSpell } from './classes';
import { MERIT_OFFERS, validWarehouse } from './relics';
import type { VillageMessage, WarehouseRequest, CarrierMarker, RelicStatus, RelicChannel } from './relics';
import type { Bag } from './bag';
import type { Point } from './pathfinding';
import { isStorySiteId } from './worldObjects';
import type { ChestState, InteractionState, InteractionError } from './worldObjects';
import { CHAT_TEXT_LIMIT, CHAT_VERSION, ENHANCE_MAX, MAX_NAME_LENGTH, MAX_TOKEN_LENGTH, MAX_TRADE_COUNT, SNAPSHOT_VERSION } from './constants';
import { isValidUsername, normalizeUsername } from './account';
import { appearanceAvailable, readAppearance } from './appearance';
import type { Appearance, CharacterProfile } from './appearance';
import { isFaction } from './villages';
import type { Faction } from './villages';
import { BAG_SIZE, isEquipSlot, isItemId, ITEMS } from './items';
import { isGem, weaponGem } from './items';
import type { CampRequest } from './forestry';
import { readSmith } from './mining';
import type { SmithRequest, WorkPose, Pickaxe } from './mining';
import type { GemId, AffixMap, EnhanceMap, Equipment, EquipSlot, ItemId } from './items';
import { ENHANCE_ERRORS } from './enhance';
import type { EnhanceProblem } from './enhance';
import type { Affix } from './affixes';
import { isSkillId, MAX_LEVEL } from './progression';
import type { ActiveEffect, SkillId, SkillState, CombatMotion, SkillErrorReason, SkillBusyReason } from './progression';
import type { BossCast, BossStatus, MonsterKind } from './monsters';
import { MAX_CONTRACT_OFFER_ID, STORY_CHAPTERS } from './quests';
import type { QuestSnapshot } from './quests';
import { MAX_WEEKLY_OFFER_ID } from './weekly';
import type { WeeklyErrorReason } from './weekly';
import { storyClue } from './story';
import type { StoryRequest, StoryErrorReason } from './story';

import type { BagSlots } from './bag';
import type { FirearmState } from './firearms';
import { readDiscardRequestId, validDiscardSelection } from './discard';
import type { DiscardRequest, DiscardReceipt, DiscardErrorReason } from './discard';
import type { DuelRequest, DuelState, DuelErrorReason } from './duel';
import { PARTY_ACTIVITIES, readPartyRecruitNote } from './party';
import type { PartyActivity, PartyErrorReason, PartyInvitation, PartyRecruitApplicant, PartyRecruitPost, PartyState } from './party';
import { LOOT_MODES } from './loot';
import type { LootMode } from './loot';
import { RUNE_CANDIDATES, RUNE_RECIPES, readRune, readRuneTarget } from './runes';
import { THREAT_STATE_TOP } from './threat';
import type { RuneErrorReason, RunePouch, RuneTarget } from './runes';
import type { SetFxKind, SetId } from './sets';

/** 会走会打的实体。 */
export type CharacterKind = 'player' | 'monster';
/** drop 是掉在地上的物品。 */
export type EntityKind = CharacterKind | 'drop';

/** 已确认的仓库存取或扩容对行囊的增减量；只用于扣除背包差分反馈。 */
export interface WarehouseBagChange { item: ItemId; amount: number }

/** 实体在快照里的状态。 */
export const STATE_IDLE = 0;
export const STATE_MOVING = 1;
export const STATE_DEAD = 2;
export type EntityState = typeof STATE_IDLE | typeof STATE_MOVING | typeof STATE_DEAD;

/** 本次伤害结算时的战技标记；只供视觉使用，不能据此维护增益或血量。 */
export interface ReshapeLine { item: ItemId; next: ItemId; source: '穿戴' | '行囊' | '仓库'; level: number }
export interface ReshapeOffer {
  profile: CharacterProfile;
  roles: Record<CharacterClass, { changes: ReshapeLine[]; returned: number; waiting: number }>;
}

export interface SkillHitFx {
  chargedStrike?: true;
  armorBreak?: true;
  repel?: true;
  battleFury?: true;
  guarded?: true;
  /** 暴击命中；反甲反弹的伤害也用它标记。 */
  crit?: true;
  thorns?: true;
  spell?: MageSpell;
  technique?: SkillId;
  /** 起手由 technique 播放，连射后续命中和多重射击副目标另补弹道。 */
  pistolShot?: 'primary' | 'extra';
  /** 持弓疾风连射的实际结算段，从 0 开始。只用于表现，不能据此补发缺失的命中。 */
  flurryIndex?: number;
  overcharge?: true;
  absorbed?: number;
  /** 套装追加伤害或特殊命中，用来选择飘字与音效。 */
  set?: SetFxKind;
}

/** 玩家或怪物进入视野时下发的完整信息。 */
export interface CharacterInfo {
  classId?: CharacterClass;
  mageCast?: MageCast;
  relicUntil?: number;
  honor?: string;
  military?: MilitaryBadge;
  motion?: CombatMotion;
  /** 进场时恢复装填进度，避免从头播放。 */
  reloadUntil?: number;
  /** 服务端确认的休息朝向点（村中心或营火），不参与移动。 */
  restAt?: Point;
  work?: WorkPose;
  /** 当前攻击目标仅用于战斗朝向；伤害仍由服务器判定。 */
  combatTargetId?: number;
  /** 双手斧处于交战握姿。进场时也同步，和是否锁定目标相互独立。 */
  combatStance?: true;
  id: number;
  kind: CharacterKind;
  name: string;
  x: number;
  z: number;
  state: EntityState;
  hp: number;
  maxHp: number;
  level: number;
  /** 只有怪物携带模型与生态类型。 */
  monsterKind?: MonsterKind;
  effects?: ActiveEffect[];
  /** 中途进入视野时也能看到已经开始的首领预警。 */
  cast?: BossCast;
  /** 玩家建角时确认的阵营和造型。 */
  faction?: Faction;
  appearance?: Appearance;
  /** 倒地后重连接回原实体时，用服务器时钟显示剩余复活时间。 */
  respawnAt?: number;
  /** 玩家已穿戴的装备。空装玩家与怪物可以省略。 */
  equipment?: Equipment;
  /** 和 equipment 对齐的强化等级。 */
  equipmentEnhance?: EnhanceMap;
}

/** 地上的物品进入视野时下发的信息。它不会动，所以不出现在快照里，消失时和其他实体一样收到 leave。 */
export interface DropInfo {
  id: number;
  kind: 'drop';
  x: number;
  z: number;
  item: ItemId;
  count: number;
  /** 装备掉落携带的随机词条。 */
  affixes?: readonly Affix[];
  /** 装备掉落携带的铁匠强化等级。 */
  enhance?: number;
  gem?: GemId;
  /** 持久掉落结束个人独占的服务器时间，组队掉落仍需看达标者窗口。 */
  publicAt?: number;
  /** 达标者优先期截止的服务器时间，不同步达标名单。 */
  partyPublicAt?: number;
  /** 本人在这次分配中的资格，仅用于显示。 */
  pickupPriority?: 'owner' | 'eligible';
  /** 首领背包溢出奖励只会下发给所有者。 */
  ownerOnly?: true;
  /** 随机分配的归属人独占窗口，使用服务器时钟；到点自动变成全员拾取。 */
  reservedFor?: { characterId: number; until: number };
}

/** 实体进入视野时下发的完整信息。 */
export type EntityInfo = CharacterInfo | DropInfo;

/** 快照里的一个玩家或怪物，用元组以减小体积。 */
export type SnapEntity = [id: number, x: number, z: number, state: EntityState, hp: number];

export interface SnapshotFrame {
  seq: number;
  /** 0 表示关键帧，其他帧依赖同一连接实际收到的上一帧。 */
  base: number;
  time: number;
  entities: SnapEntity[];
}

const HEADER_BYTES = 20;
const ENTITY_BYTES = 13;

export function snapshotByteLength(entityCount: number): number {
  return HEADER_BYTES + entityCount * ENTITY_BYTES;
}

/** 仅供发送端按编码时记录的偏移更新进场者。无法核对编号时退回逐项修复。 */
export function patchSnapshotPlayer(view: DataView, at: number, entity: SnapEntity): boolean {
  if (at < HEADER_BYTES + ENTITY_BYTES || at + ENTITY_BYTES > view.byteLength ||
      (at - HEADER_BYTES) % ENTITY_BYTES !== 0 || view.getUint32(at, true) !== entity[0]) return false;
  writeSnapshotEntity(view, at, entity);
  return true;
}

/** 只处理本端编码的玩家段。跳过本人，移除离场者，按最新入场状态改写旧记录，保留怪物段。 */
export function compactSnapshotPlayers(bytes: Uint8Array, playerBytes: number, visible: ReadonlySet<number> | undefined,
  entered?: ReadonlyMap<number, SnapEntity>): number {
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  let start = snapshotByteLength(1), dst = start;
  for (let at = start; at < playerBytes; at += ENTITY_BYTES) {
    const id = view.getUint32(at, true);
    if (!visible || visible.has(id)) {
      const replacement = entered?.get(id);
      if (replacement) writeSnapshotEntity(view, at, replacement);
      continue;
    }
    if (dst !== start) bytes.copyWithin(dst, start, at);
    dst += at - start;
    start = at + ENTITY_BYTES;
  }
  if (dst !== start) bytes.copyWithin(dst, start);
  return playerBytes - (start - dst);
}

/** 坐标用 2 厘米精度的 16 位整数。巨龙生命超过 65,535，血量独立使用 32 位。 */
export function encodeSnapshot(frame: SnapshotFrame): Uint8Array<ArrayBuffer> {
  const bytes = new Uint8Array(snapshotByteLength(frame.entities.length));
  writeSnapshot(new DataView(bytes.buffer), 0, frame);
  return bytes;
}

/** 直接写入合包，偏移相对传入的视图；保留位不依赖缓冲区初值。 */
export function writeSnapshot(view: DataView, offset: number, frame: SnapshotFrame): void {
  view.setUint8(offset, 0x53);
  view.setUint8(offset + 1, SNAPSHOT_VERSION);
  view.setUint16(offset + 2, 0, true);
  view.setUint32(offset + 4, frame.seq, true);
  view.setUint32(offset + 8, frame.base, true);
  view.setFloat64(offset + 12, frame.time, true);
  let at = offset + HEADER_BYTES;
  for (const s of frame.entities) {
    writeSnapshotEntity(view, at, s);
    at += ENTITY_BYTES;
  }
}

function writeSnapshotEntity(view: DataView, at: number, s: SnapEntity): void {
  view.setUint32(at, s[0], true);
  view.setUint16(at + 4, Math.round(s[1] * 50), true);
  view.setUint16(at + 6, Math.round(s[2] * 50), true);
  view.setUint8(at + 8, s[3]);
  view.setUint32(at + 9, s[4], true);
}

export function decodeSnapshot(bytes: Uint8Array): SnapshotFrame | null {
  if (bytes.byteLength < HEADER_BYTES || (bytes.byteLength - HEADER_BYTES) % ENTITY_BYTES !== 0 ||
      bytes[0] !== 0x53 || bytes[1] !== SNAPSHOT_VERSION || bytes[2] !== 0 || bytes[3] !== 0) return null;
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const time = view.getFloat64(12, true), seq = view.getUint32(4, true), base = view.getUint32(8, true);
  if (!Number.isFinite(time) || !seq || (base && base >= seq)) return null;
  const entities: SnapEntity[] = [];
  for (let at = HEADER_BYTES; at < bytes.byteLength; at += ENTITY_BYTES) {
    const state = view.getUint8(at + 8), id = view.getUint32(at, true);
    if (!id || (state !== STATE_IDLE && state !== STATE_MOVING && state !== STATE_DEAD)) return null;
    entities.push([id, view.getUint16(at + 4, true) / 50, view.getUint16(at + 6, true) / 50, state, view.getUint32(at + 9, true)]);
  }
  return { time, seq, base, entities };
}

export type ChatDestination =
  | { channel: 'nearby' } | { channel: 'world' } | { channel: 'party' } | { channel: 'alliance' }
  | { channel: 'whisper'; to: string };
export type ChatChannel = ChatDestination['channel'] | 'system';
export type ChatSend = ChatDestination & { t: 'chatSend'; requestId: number; text: string };
/** 队伍编号由服务器附上，客户端不能指定接收队伍。 */
export type ChatDelivery = { channel: 'nearby' | 'world' | 'alliance' }
  | { channel: 'whisper'; to: string }
  | { channel: 'party'; partyId: number };
export type ChatMessage = ChatDelivery & {
  t: 'chatMessage'; id: number; time: number; from: string; faction: Faction; text: string;
  /** 只有发给发送者的回显带请求号，用于确认相应的草稿。 */
  requestId?: number;
};
export interface SystemNotice {
  t: 'systemNotice'; channel: 'system'; id: number; time: number; text: string;
}
export type ChatEntry = ChatMessage | SystemNotice;
export type ChatError = { t: 'chatError'; requestId: number } & (
  { reason: 'unavailable' | 'notInParty' } | { reason: 'rateLimited'; retryMs: number }
);

/** 单行纯文本，按码点计数，保留表情的连接符，避免方向控制字符伪造署名。 */
export function readChatText(value: unknown): string | null {
  if (typeof value !== 'string' || /[\p{Cc}\p{Cs}\p{Bidi_Control}\u2028\u2029]/u.test(value)) return null;
  const text = value.trim();
  if (!/[^\s\p{Default_Ignorable_Code_Point}]/u.test(text)) return null;
  return Array.from(text).length <= CHAT_TEXT_LIMIT ? text : null;
}

export type ClientMsg =
  | SmithRequest
  | AddAttributes
  | DuelRequest
  | VillageMessage
  | MilitaryRequest
  | MilitaryCraft
  | { t: 'reload' }
  | CampRequest
  | { t: 'interact'; id: string }
  | { t: 'cancelInteraction' }
  /** 铁匠强化：只能逐级强化背包里单独一格的装备，失败最多降 1 级。 */
  | { t: 'enhance'; id: string; index: number; item: ItemId; target: number; mode: 'gold' | 'ingot'; requestId: number; gem?: GemId }
  /** 铁匠刻符文：按配方付一次材料，换三个候选符文。重刻会作废当前候选，材料不退。 */
  | { t: 'runeRoll'; id: string; recipe: string }
  /** 从候选里保存一枚进符文袋，其余作废。 */
  | { t: 'runeChoose'; offerId: number; pick: number }
  /** 把符文袋里的一枚符文镶进背包格或已穿戴部位；免费，随时可换。 */
  | { t: 'runeSocket'; target: RuneTarget; rune: Affix }
  | { t: 'runeUnsocket'; target: RuneTarget; rune: Affix }
  /** token 是登录接口返回的会话令牌，服务端用它确定是哪个角色。 */
  // entryId 只关联一次手动入场及其自动重连，不代替 token。旧客户端仍可手动入场。
  | { t: 'join'; token: string; mapVersion: number; chatVersion?: typeof CHAT_VERSION; protocolVersion?: number;
      entryId?: string; reconnect?: true }
  | { t: 'syncReady' }
  | ChatSend
  | { t: 'partySync' }
  | { t: 'partyCreate' }
  | { t: 'partyInvite'; targetId: number }
  | { t: 'partyReply'; inviteId: number; accept: boolean }
  | { t: 'partyLeave' }
  | { t: 'partyKick'; characterId: number }
  | { t: 'partyTransfer'; characterId: number }
  | { t: 'partyRecruitCreate'; activity: PartyActivity; missing: number; minLevel: number; note: string; open: boolean }
  | { t: 'partyRecruitCancel' }
  | { t: 'partyRecruitApply'; postId: number }
  | { t: 'partyRecruitJoin'; postId: number }
  | { t: 'partyRecruitDecide'; postId: number; applicantId: number; accept: boolean }
  | { t: 'lootMode'; mode: LootMode }
  | { t: 'confirmProfession'; classId: CharacterClass }
  | ({ t: 'chooseCharacter' } & CharacterProfile)
  | { t: 'changeAppearance'; appearance: Appearance }
  | { t: 'skill'; skill: SkillId; direction?: Point }
  | { t: 'cancelCast'; castId: number }
  | StoryRequest
  | { t: 'contract'; action: 'accept' | 'abandon' | 'turnIn'; offerId: number }
  /** 每周悬赏：接取、放弃、交付都在本村悬赏官旁进行。 */
  | { t: 'weekly'; action: 'accept' | 'abandon' | 'turnIn'; offerId: number }
  | { t: 'weeklyRefresh' }
  /** 两种持续方向输入使用相同的收包计时，点地和追击不带标记。 */
  | { t: 'moveTo'; x: number; z: number; keyboard?: true; joystick?: true }
  /** id 为 0 表示取消攻击。stopMove 表示这次点选还要取消先前的跑跳续行。 */
  | { t: 'target'; id: number; seq?: number; stopMove?: true; manual?: true }
  | { t: 'attack'; pressed: boolean; direction?: Point }
  /** 快捷药水键可按种类使用，点击背包时携带选中的格子。 */
  | { t: 'use'; item: ItemId; index?: number }
  | { t: 'equip'; item: ItemId; index: number; requestId?: number }
  | { t: 'unequip'; slot: EquipSlot; item: ItemId }
  | { t: 'sortBag' }
  | { t: 'swapBag'; from: number; to: number }
  | ({ t: 'discard' } & DiscardRequest)
  /** 向商人买 count 个 item。要站在商人旁边。 */
  | { t: 'buy'; item: ItemId; count: number }
  /** 装备必须按原格出售；预期强化等级用于防止同名装备换位后的误卖。 */
  | { t: 'sell'; item: ItemId; count: number; index?: number; expectedEnhance?: number }
  | { t: 'ping'; c: number };

export interface ThreatOwn {
  threat: number;
  share: number;
  /** 个人仇恨距普攻换目标门槛的比例，满格为 1。 */
  danger: number;
  /** 同时满足门槛、排名、换人间隔，且未被嘲讽或位移锁住。 */
  warning: boolean;
}

export type EquipErrorReason = 'busy' | 'dead' | 'unavailable';

export type ServerMsg =
  | AttributeState
  | { t: 'attributeError'; requestId: number; text: string }
  | { t: 'maxHpChanged'; id: number; maxHp: number }
  | { t: 'duelState'; state: DuelState }
  | { t: 'duelError'; reason: DuelErrorReason }
  | SystemNotice
  | { t: 'relicStatus'; status: RelicStatus }
  | { t: 'relicMarkers'; markers: CarrierMarker[] }
  | { t: 'relicCarrier'; id: number; until: number }
  | { t: 'relicChannel'; action: RelicChannel | null; until: number }
  | { t: 'villageHint'; text: string }
  | MilitaryMessage
  | MilitaryCraftResult
  | { t: 'warehouseState'; bank: Bag }
  | { t: 'merit'; balance: number; earned: number }
  | { t: 'honor'; id: number; title: string }
  | ({ t: 'firearmState' } & FirearmState)
  | { t: 'reloadPose'; id: number; until: number | null; completed?: true }
  | { t: 'restPose'; id: number; at: Point | null }
  | { t: 'combatTarget'; id: number; targetId: number }
  | { t: 'combatStance'; id: number; active: boolean }
  /** 怪物的攻击目标变了；可靠投递，targetId 为 null 表示当前没有普攻目标。 */
  | { t: 'monsterTarget'; id: number; targetId: number | null }
  /** 选中怪物的仇恨概况；不可靠，只发给当前选中它的玩家。 */
  | { t: 'threatState'; id: number; targetId: number | null;
      tauntUntil: number; top: { playerId: number; share: number }[]; you: ThreatOwn | null }
  | { t: 'forest'; states: ChestState[] }
  | { t: 'mines'; states: ChestState[]; pickaxe?: Pickaxe }
  | { t: 'workPose'; id: number; pose: WorkPose | null }
  | { t: 'smithResult'; requestId: number; ok: boolean; text: string }
  | { t: 'chests'; states: ChestState[] }
  | { t: 'interaction'; state: InteractionState | null }
  | { t: 'interactionError'; reason: InteractionError }
  /** 候选符文；offerId 为 0 表示当前没有候选（已保存、已重刻或已失效）。 */
  | { t: 'runeOffer'; offerId: number; recipe: string; candidates: readonly Affix[] }
  | { t: 'runeError'; reason: RuneErrorReason }
  /** 一次已确认的强化结果；客户端必须等它到达再更新显示和播放声效。 */
  | { t: 'enhanceResult'; index: number; item: ItemId; from: number; to: number; success: boolean;
      downgraded: boolean; gold: number; ingots?: number; requestId: number }
  | { t: 'enhanceError'; reason: EnhanceProblem; requestId: number }
  | { t: 'welcome'; selfId: number; seed: number; mapVersion: number; protocolVersion?: number; serverTime: number; dayPhaseMs: number; chatVersion?: typeof CHAT_VERSION }
  | ChatMessage | ChatError
  | { t: 'focusState'; focus: number }
  | { t: 'technique'; id: number; skill: SkillId; target?: number; center: Point; at: number;
      weapon?: 'bow' | 'pistol'; overcharge?: true }
  | { t: 'manaState'; mana: number; maxMana: number }
  | { t: 'castState'; id: number; castId: number; cast: MageCast | null }
  | { t: 'spellRelease'; id: number; skill: MageSpell; from: Point; to: Point; staff?: true }
  | { t: 'partyState'; state: PartyState | null }
  | { t: 'partyInvite'; invitation: PartyInvitation }
  | { t: 'partyNotice'; text: string }
  | { t: 'partyError'; reason: PartyErrorReason }
  | { t: 'partyRecruit'; posts: PartyRecruitPost[] }
  | { t: 'partyApplications'; postId: number; applicants: PartyRecruitApplicant[] }
  | { t: 'createCharacter'; reshape?: ReshapeOffer }
  | { t: 'creationError' }
  | { t: 'progression'; level: number; xp: number }
  | { t: 'quests'; state: QuestSnapshot }
  | { t: 'storyError'; chapter: number; reason: StoryErrorReason }
  | { t: 'weeklyError'; reason: WeeklyErrorReason; offerId?: number }
  | ({ t: 'skillState' } & SkillState)
  | { t: 'skillError'; skill: SkillId; reason: SkillErrorReason; busyReason?: SkillBusyReason }
  | { t: 'combatMotion'; id: number; motion: CombatMotion }
  | { t: 'level'; id: number; level: number; maxHp: number }
  | { t: 'effects'; id: number; effects: ActiveEffect[] }
  /** 套装的一次性触发反馈；只用于表现，状态仍由服务器消息与快照决定。 */
  | { t: 'setFx'; id: number; set: SetId; effect: SetFxKind; amount?: number }
  /** 套装持续状态与护盾；客户端按服务器时钟显示，不自行推算冷却。 */
  | { t: 'setState'; id: number; shield?: number; effects: { set: SetId; effect: SetFxKind; until: number }[] }
  | { t: 'bossStatus'; status: BossStatus; notice?: SystemNotice }
  | { t: 'bossCast'; id: number; cast: BossCast | null }
  | { t: 'enter'; entities: EntityInfo[] }
  | { t: 'leave'; ids: number[] }
  | { t: 'snap'; time: number; entities: SnapEntity[] }
  /** 所选目标被拒绝或失效。客户端只清除对应这次点选的目标。 */
  | { t: 'targetCleared'; id: number; seq: number; reason?: 'evading' }
  /** 仅发送给本人。seq 沿用这次键盘或摇杆停步的 target 序号。 */
  | { t: 'moveStopped'; seq: number; time: number; x: number; z: number }
  /** 仅给受击者的可靠反击提示；客户端仍须用 target / moveTo 提交意图。 */
  | { t: 'retaliationHint'; from: number; time: number; targetSeq: number }
  /** 一次命中。只用来播放动作和显示伤害数字，血量以快照为准。 */
  | { t: 'hit'; from: number; to: number; damage: number;
      skillFx?: SkillHitFx;
      shot?: { origin: Point; target: Point; interval: number; staff?: true; bow?: true } }
  /** 普攻落空时带怪物编号，主动空挥或空射省略。只驱动表现。 */
  | { t: 'attackMiss'; id: number; direction: Point; targetId?: number; shot?: { interval: number; dry?: true; staff?: true; bow?: true } }
  /** 一次回血。仅 potion 触发举瓶，未标来源只飘字。血量以快照为准。 */
  | { t: 'heal'; id: number; amount: number; source?: 'potion' | 'lifesteal' }
  /** 金币、格子与穿戴状态在一次可靠更新中一起交给本人。 */
  | { t: 'inv'; gold: number; slots: BagSlots; equipment: Equipment; equipmentAffixes?: AffixMap;
      equipmentEnhance?: EnhanceMap; weaponGem?: GemId; runes?: RunePouch; lostInPvp?: true;
      equipRequestId?: number; discarded?: DiscardReceipt; warehouseChange?: WarehouseBagChange }
  | { t: 'equipError'; requestId: number; reason: EquipErrorReason }
  | { t: 'discardError'; requestId: string; reason: DiscardErrorReason }
  | { t: 'treasureHint'; x: number; z: number; until: number }
  | { t: 'useError'; item: ItemId; reason: 'noTreasure' }
  | { t: 'itemEffect'; item: ItemId; until: number }
  /** 已穿戴的完整外观同步给视野内玩家，不随快照丢弃。 */
  | { t: 'equipment'; id: number; equipment: Equipment; equipmentEnhance?: EnhanceMap }
  /** 角色在己方新手村确认的新造型。和装备消息一样必须可靠投递。 */
  | { t: 'appearance'; id: number; appearance: Appearance }
  | { t: 'appearanceError'; reason: 'unavailable' | 'cooldown'; retryMs?: number }
  | { t: 'pong'; c: number; s: number };

// 编解码都收在这里，以后换成二进制协议只需要改这个文件。

export function encode(msg: ClientMsg | ServerMsg): string {
  return JSON.stringify(msg);
}

// 旧页面还会发不带版本的 join，保留它以便服务端给出专用的关闭码。
type DecodedClientMsg = ClientMsg | { t: 'join'; token: string; mapVersion?: undefined };

/** 解析并校验客户端消息。格式不对时返回 null。 */
export function decodeClientMsg(raw: string): DecodedClientMsg | null {
  let value: unknown;
  try {
    value = JSON.parse(raw);
  } catch {
    return null;
  }
  if (typeof value !== 'object' || value === null) return null;
  const m = value as Record<string, unknown>;
  switch (m.t) {
    case 'duelInvite':
      return Object.keys(m).length === 2 && Number.isSafeInteger(m.targetId) && (m.targetId as number) > 0
        ? { t: m.t, targetId: m.targetId as number } : null;
    case 'duelReply':
      return Object.keys(m).length === 3 && Number.isSafeInteger(m.duelId) && (m.duelId as number) > 0 && typeof m.accept === 'boolean'
        ? { t: m.t, duelId: m.duelId as number, accept: m.accept } : null;
    case 'duelCancel':
    case 'duelSurrender':
      return Object.keys(m).length === 2 && Number.isSafeInteger(m.duelId) && (m.duelId as number) > 0
        ? { t: m.t, duelId: m.duelId as number } : null;
    case 'militaryCraft': return readMilitaryCraft(m);
    case 'addAttributes': return readAddAttributes(m);
    case 'claimMilitary':
      return Object.keys(m).length === 2 && typeof m.week === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(m.week) &&
        Number.isFinite(Date.parse(m.week)) && new Date(m.week).toISOString().slice(0, 10) === m.week &&
        new Date(m.week).getUTCDay() === 1 ? { t: m.t, week: m.week } : null;
    case 'militaryBoard':
    case 'openWarehouse':
    case 'buyWarehouseSlot': return Object.keys(m).length === 1 ? { t: m.t } : null;
    case 'warehouse': {
      const r = m as Partial<WarehouseRequest>;
      const keys = Object.keys(m);
      return (m.item === 'gold' ? keys.length === 4 : keys.length === (m.expectedEnhance === undefined ? 5 : 6)) &&
        keys.every(key => ['t', 'direction', 'item', 'count', 'index', 'expectedEnhance'].includes(key)) &&
        validWarehouse(r) ? r as WarehouseRequest : null;
    }
    case 'meritExchange':
      return Object.keys(m).length === 2 && typeof m.offer === 'string' && MERIT_OFFERS.some(o => o.id === m.offer)
        ? { t: m.t, offer: m.offer } : null;
    case 'relic':
      if (m.action === 'pickup') return Object.keys(m).length === 3 && typeof m.cargo === 'string' &&
        /^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$/.test(m.cargo)
        ? { t: m.t, action: m.action, cargo: m.cargo } : null;
      return Object.keys(m).length === 2 && (m.action === 'take' || m.action === 'drop' ||
        m.action === 'deliver' || m.action === 'cancel') ? { t: m.t, action: m.action } : null;
    case 'join':
      if (typeof m.token !== 'string' || m.token.length === 0 || m.token.length > MAX_TOKEN_LENGTH) return null;
      if (m.protocolVersion !== undefined && (!Number.isSafeInteger(m.protocolVersion) || (m.protocolVersion as number) < 1)) return null;
      if (m.entryId !== undefined && (typeof m.entryId !== 'string' || !/^[0-9a-f]{32}$/.test(m.entryId) || m.mapVersion === undefined)) return null;
      if (m.reconnect !== undefined && (m.reconnect !== true || m.entryId === undefined)) return null;
      if (m.mapVersion === undefined) return { t: 'join', token: m.token };
      if (typeof m.mapVersion !== 'number' || !Number.isSafeInteger(m.mapVersion) || m.mapVersion < 1) return null;
      if (m.chatVersion !== undefined && !(typeof m.chatVersion === 'number' && Number.isSafeInteger(m.chatVersion) && m.chatVersion > 0)) return null;
      return { t: 'join', token: m.token, mapVersion: m.mapVersion,
        ...(m.entryId !== undefined ? { entryId: m.entryId as string } : {}),
        ...(m.reconnect === true ? { reconnect: true as const } : {}),
        ...(m.protocolVersion !== undefined ? { protocolVersion: m.protocolVersion as number } : {}),
        ...(m.chatVersion === CHAT_VERSION ? { chatVersion: CHAT_VERSION } : {}) };
    case 'cancelCast':
      return Object.keys(m).length === 2 && Number.isSafeInteger(m.castId) && (m.castId as number) > 0
        ? { t: 'cancelCast', castId: m.castId as number } : null;
    case 'reload':
      return Object.keys(m).length === 1 ? { t: 'reload' } : null;
    case 'partySync':
      return Object.keys(m).length === 1 ? { t: 'partySync' } : null;
    case 'partyCreate':
      return Object.keys(m).length === 1 ? { t: 'partyCreate' } : null;
    case 'partyInvite':
      return Object.keys(m).length === 2 && Number.isSafeInteger(m.targetId) && (m.targetId as number) > 0
        ? { t: 'partyInvite', targetId: m.targetId as number } : null;
    case 'partyReply':
      return Object.keys(m).length === 3 && Number.isSafeInteger(m.inviteId) && (m.inviteId as number) > 0 && typeof m.accept === 'boolean'
        ? { t: 'partyReply', inviteId: m.inviteId as number, accept: m.accept } : null;
    case 'partyLeave':
      return Object.keys(m).length === 1 ? { t: 'partyLeave' } : null;
    case 'partyKick':
    case 'partyTransfer':
      return Object.keys(m).length === 2 && Number.isSafeInteger(m.characterId) && (m.characterId as number) > 0
        ? { t: m.t, characterId: m.characterId as number } : null;
    case 'partyRecruitCreate': {
      if (Object.keys(m).length !== 6 || !PARTY_ACTIVITIES.includes(m.activity as PartyActivity)) return null;
      if (!Number.isSafeInteger(m.missing) || (m.missing as number) < 1 || (m.missing as number) > 3) return null;
      if (!Number.isSafeInteger(m.minLevel) || (m.minLevel as number) < 1 || (m.minLevel as number) > MAX_LEVEL) return null;
      const note = readPartyRecruitNote(m.note);
      if (note === null || typeof m.open !== 'boolean') return null;
      return { t: 'partyRecruitCreate', activity: m.activity as PartyActivity, missing: m.missing as number,
        minLevel: m.minLevel as number, note, open: m.open };
    }
    case 'partyRecruitCancel':
      return Object.keys(m).length === 1 ? { t: 'partyRecruitCancel' } : null;
    case 'partyRecruitApply':
    case 'partyRecruitJoin':
      return Object.keys(m).length === 2 && Number.isSafeInteger(m.postId) && (m.postId as number) > 0
        ? { t: m.t, postId: m.postId as number } : null;
    case 'partyRecruitDecide':
      return Object.keys(m).length === 4 && Number.isSafeInteger(m.postId) && (m.postId as number) > 0
        && Number.isSafeInteger(m.applicantId) && (m.applicantId as number) > 0 && typeof m.accept === 'boolean'
        ? { t: 'partyRecruitDecide', postId: m.postId as number, applicantId: m.applicantId as number, accept: m.accept } : null;
    case 'lootMode':
      return Object.keys(m).length === 2 && LOOT_MODES.includes(m.mode as LootMode)
        ? { t: 'lootMode', mode: m.mode as LootMode } : null;
    case 'chatSend': {
      const text = readChatText(m.text);
      const requestId = m.requestId;
      if (text === null || typeof requestId !== 'number' || !Number.isSafeInteger(requestId) || requestId <= 0) return null;
      if ((m.channel === 'nearby' || m.channel === 'world' || m.channel === 'party' || m.channel === 'alliance') && m.to === undefined) {
        return { t: 'chatSend', channel: m.channel, requestId, text };
      }
      if (m.channel !== 'whisper' || typeof m.to !== 'string') return null;
      const to = normalizeUsername(m.to);
      return isValidUsername(to) ? { t: 'chatSend', channel: 'whisper', to, requestId, text } : null;
    }
    case 'moveTo':
      if (!isFiniteNumber(m.x) || !isFiniteNumber(m.z) ||
          (m.keyboard !== undefined && m.keyboard !== true) ||
          (m.joystick !== undefined && m.joystick !== true) || (m.keyboard && m.joystick)) return null;
      return { t: 'moveTo', x: m.x, z: m.z, ...(m.keyboard ? { keyboard: true } : m.joystick ? { joystick: true } : {}) };
    case 'syncReady':
      return { t: 'syncReady' };
    case 'confirmProfession':
      return Object.keys(m).length === 2 && isCharacterClass(m.classId) ? { t: 'confirmProfession', classId: m.classId } : null;
    case 'chooseCharacter': {
      const appearance = readAppearance(m.appearance);
      return isFaction(m.faction) && isCharacterClass(m.classId) && appearance && appearanceAvailable(appearance)
        ? { t: 'chooseCharacter', faction: m.faction, appearance, classId: m.classId }
        : null;
    }
    case 'changeAppearance': {
      const appearance = readAppearance(m.appearance);
      return appearance && appearanceAvailable(appearance) ? { t: 'changeAppearance', appearance } : null;
    }
    case 'cancelInteraction': return { t: 'cancelInteraction' };
    case 'campAction':
      if (Object.keys(m).length !== 4 || typeof m.id !== 'string' || !/^hearth_[a-z_]{1,33}$/.test(m.id) ||
          !isPositiveId(m.requestId) || (m.action !== 'split' && m.action !== 'light')) return null;
      return { t:'campAction', id:m.id, action:m.action, requestId:m.requestId };
    case 'interact':
      return typeof m.id === 'string' && /^[a-z_]{1,40}$/.test(m.id) ? { t: 'interact', id: m.id } : null;
    case 'smith': return readSmith(m);
    case 'enhance':
      if (Object.keys(m).some(k => !['t','id','index','item','target','mode','requestId','gem'].includes(k)) ||
          (m.mode !== 'gold' && m.mode !== 'ingot') || !isPositiveId(m.requestId) ||
          (m.gem !== undefined && (!isItemId(m.item) || !weaponGem(m.item, m.gem))) ||
          (m.mode === 'ingot' && (!isItemId(m.item) || !ITEMS[m.item].weapon))) return null;
      return typeof m.id === 'string' && /^[a-z_]{1,40}$/.test(m.id) && isBagIndex(m.index) &&
        isItemId(m.item) && ITEMS[m.item].slot !== undefined && Number.isSafeInteger(m.target) &&
        (m.target as number) >= 1 && (m.target as number) <= ENHANCE_MAX
        ? { t: 'enhance', id: m.id, index: m.index, item: m.item, target: m.target as number,
          mode: m.mode, requestId: m.requestId,
          ...(isGem(m.gem) && { gem: m.gem }) } : null;
    case 'skill': {
      if (!isSkillId(m.skill)) return null;
      if (m.skill !== 'dodge' && m.skill !== 'jump' && m.skill !== 'backstep') return m.direction === undefined ? { t: 'skill', skill: m.skill } : null;
      const d = m.direction as Record<string, unknown> | undefined;
      if (!d || typeof d.x !== 'number' || typeof d.z !== 'number' || !Number.isFinite(d.x + d.z) ||
        Math.abs(d.x) > 1 || Math.abs(d.z) > 1 || Math.hypot(d.x, d.z) < .5) return null;
      return { t: 'skill', skill: m.skill, direction: { x: d.x, z: d.z } };
    }
    case 'storyClaim':
    case 'storyAccept':
    case 'storyInspect': {
      const chapter = m.chapter;
      if (!Number.isSafeInteger(chapter) || (chapter as number) < 0 || (chapter as number) >= STORY_CHAPTERS.length) return null;
      if (m.t === 'storyClaim') return { t: m.t, chapter: chapter as number };
      if (!storyClue(chapter as number)) return null;
      if (m.t === 'storyAccept') return { t: m.t, chapter: chapter as number };
      return isStorySiteId(m.id) ? { t: m.t, chapter: chapter as number, id: m.id } : null;
    }
    case 'contract':
      return (m.action === 'accept' || m.action === 'abandon' || m.action === 'turnIn') &&
        Number.isSafeInteger(m.offerId) && (m.offerId as number) > 0 && (m.offerId as number) <= MAX_CONTRACT_OFFER_ID
        ? { t: 'contract', action: m.action, offerId: m.offerId as number }
        : null;
    case 'weekly':
      return (m.action === 'accept' || m.action === 'abandon' || m.action === 'turnIn') &&
        Number.isSafeInteger(m.offerId) && (m.offerId as number) > 0 && (m.offerId as number) <= MAX_WEEKLY_OFFER_ID
        ? { t: 'weekly', action: m.action, offerId: m.offerId as number }
        : null;
    case 'weeklyRefresh':
      return Object.keys(m).length === 1 ? { t: 'weeklyRefresh' } : null;
    case 'target': {
      if (!Number.isSafeInteger(m.id) || (m.id as number) < 0) return null;
      if (m.seq !== undefined && (!Number.isSafeInteger(m.seq) || (m.seq as number) <= 0)) return null;
      if (m.stopMove !== undefined && m.stopMove !== true) return null;
      if (m.manual !== undefined && (m.manual !== true || m.id === 0)) return null;
      const target: Extract<ClientMsg, { t: 'target' }> = { t: 'target', id: m.id as number };
      if (m.seq !== undefined) target.seq = m.seq as number;
      if (m.stopMove) target.stopMove = true;
      if (m.manual) target.manual = true;
      return target;
    }
    case 'attack': {
      if (typeof m.pressed !== 'boolean' || Object.keys(m).length > (m.direction === undefined ? 2 : 3)) return null;
      if (m.direction === undefined) return { t: 'attack', pressed: m.pressed };
      const direction = m.direction as Record<string, unknown> | null;
      if (!m.pressed || !direction || typeof direction !== 'object' || Object.keys(direction).length !== 2 ||
        typeof direction.x !== 'number' || typeof direction.z !== 'number' ||
        !Number.isFinite(direction.x + direction.z) || Math.abs(direction.x) > 1 || Math.abs(direction.z) > 1 ||
        Math.hypot(direction.x, direction.z) < .99 || Math.hypot(direction.x, direction.z) > 1.01) return null;
      return { t: 'attack', pressed: true, direction: { x: direction.x, z: direction.z } };
    }
    case 'use':
      if (!isItemId(m.item) || !ITEMS[m.item].usable) return null;
      if (m.index === undefined) return { t: 'use', item: m.item };
      return isBagIndex(m.index) ? { t: 'use', item: m.item, index: m.index } : null;
    case 'equip': {
      if (!isItemId(m.item) || !ITEMS[m.item].slot || !isBagIndex(m.index)) return null;
      if (m.requestId === undefined) return { t: 'equip', item: m.item, index: m.index };
      if (typeof m.requestId !== 'number' || !Number.isSafeInteger(m.requestId) || m.requestId <= 0) return null;
      return { t: 'equip', item: m.item, index: m.index, requestId: m.requestId };
    }
    case 'unequip':
      return isEquipSlot(m.slot) && isItemId(m.item) && ITEMS[m.item].slot === m.slot
        ? { t: 'unequip', slot: m.slot, item: m.item } : null;
    case 'runeRoll':
      return typeof m.id === 'string' && /^[a-z_]{1,40}$/.test(m.id) &&
        RUNE_RECIPES.some(recipe => recipe.id === m.recipe)
        ? { t: 'runeRoll', id: m.id, recipe: m.recipe as string } : null;
    case 'runeChoose':
      return Object.keys(m).length === 3 && Number.isSafeInteger(m.offerId) && (m.offerId as number) > 0 &&
        Number.isSafeInteger(m.pick) && (m.pick as number) >= 0 && (m.pick as number) < RUNE_CANDIDATES
        ? { t: 'runeChoose', offerId: m.offerId as number, pick: m.pick as number } : null;
    case 'runeSocket':
    case 'runeUnsocket': {
      const target = readRuneTarget(m.target), rune = readRune(m.rune);
      if (!target || !rune || Object.keys(m).length !== 3) return null;
      return m.t === 'runeSocket' ? { t: 'runeSocket', target, rune } : { t: 'runeUnsocket', target, rune };
    }
    case 'sortBag':
      return { t: m.t };
    case 'swapBag':
      return isBagIndex(m.from) && isBagIndex(m.to) && m.from !== m.to
        ? { t: 'swapBag', from: m.from, to: m.to } : null;
    case 'discard': {
      const request = m as unknown as DiscardRequest;
      return Object.keys(m).length === 6 + Number(m.expectedEnhance !== undefined) + Number(m.expectedGem !== undefined) &&
        Object.keys(m).every(key => ['t', 'requestId', 'index', 'item', 'count', 'expectedCount', 'expectedEnhance', 'expectedGem'].includes(key)) &&
        readDiscardRequestId(request.requestId) && validDiscardSelection(request)
        ? { t: 'discard', requestId: request.requestId, index: request.index, item: request.item,
            count: request.count, expectedCount: request.expectedCount,
            ...(request.expectedGem && { expectedGem: request.expectedGem }),
            ...(request.expectedEnhance === undefined ? {} : { expectedEnhance: request.expectedEnhance }) } : null;
    }
    case 'buy':
      return isItemId(m.item) && isTradeCount(m.count) ? { t: 'buy', item: m.item, count: m.count } : null;
    case 'sell':
      if (!isItemId(m.item) || !isTradeCount(m.count) ||
        Object.keys(m).some(key => !['t', 'item', 'count', 'index', 'expectedEnhance'].includes(key))) return null;
      if (m.index === undefined) return !ITEMS[m.item].slot && m.expectedEnhance === undefined
        ? { t: 'sell', item: m.item, count: m.count } : null;
      if (!isBagIndex(m.index) || (ITEMS[m.item].slot && m.count !== 1) ||
        m.expectedEnhance !== undefined && (!Number.isSafeInteger(m.expectedEnhance) ||
          (m.expectedEnhance as number) < 0 || (m.expectedEnhance as number) > ENHANCE_MAX)) return null;
      return { t: 'sell', item: m.item, count: m.count, index: m.index,
        ...(m.expectedEnhance === undefined ? {} : { expectedEnhance: m.expectedEnhance as number }) };
    case 'ping':
      return isFiniteNumber(m.c) ? { t: 'ping', c: m.c } : null;
    default:
      return null;
  }
}

/** 解析服务端消息。服务端是可信的，这里只防 JSON 损坏；仇恨消息额外校验字段，坏消息整条丢弃。 */
export function decodeServerMsg(raw: string): ServerMsg | null {
  try {
    return readServerMsg(JSON.parse(raw));
  } catch {
    return null;
  }
}

function readServerMsg(value: unknown): ServerMsg | null {
  if (typeof value !== 'object' || value === null || typeof (value as { t?: unknown }).t !== 'string') return null;
  const m = value as Record<string, unknown>;
  if (m.t === 'moveStopped') {
    return isPositiveId(m.seq) && isFiniteNumber(m.time) && m.time >= 0 && isFiniteNumber(m.x) && isFiniteNumber(m.z)
      ? { t: 'moveStopped', seq: m.seq as number, time: m.time, x: m.x, z: m.z } : null;
  }
  if (m.t === 'monsterTarget') {
    return isPositiveId(m.id) && (m.targetId === null || isPositiveId(m.targetId))
      ? { t: 'monsterTarget', id: m.id as number, targetId: m.targetId as number | null } : null;
  }
  if (m.t === 'threatState') {
    if (!isPositiveId(m.id) || !(m.targetId === null || isPositiveId(m.targetId)) || !Array.isArray(m.top) ||
      typeof m.tauntUntil !== 'number' || !Number.isFinite(m.tauntUntil) || m.tauntUntil < 0) return null;
    const top = m.top.slice(0, THREAT_STATE_TOP).map(entry => {
      const { playerId, share } = (entry ?? {}) as { playerId?: unknown; share?: unknown };
      return isPositiveId(playerId) && isShare(share) ? { playerId, share } : null;
    });
    if (top.some(entry => entry === null)) return null;
    const you = m.you === null ? null : readThreatOwn(m.you);
    if (m.you !== null && !you) return null;
    return { t: 'threatState', id: m.id as number, targetId: m.targetId as number | null,
      tauntUntil: m.tauntUntil, top: top as { playerId: number; share: number }[], you };
  }
  if (m.t === 'enhanceResult') {
    return isPositiveId(m.requestId) && isBagIndex(m.index) && isItemId(m.item) && typeof m.from === 'number' && typeof m.to === 'number' &&
      Number.isSafeInteger(m.from) && Number.isSafeInteger(m.to) && m.from >= 0 && m.to >= 0 &&
      m.from <= ENHANCE_MAX && m.to <= ENHANCE_MAX && typeof m.success === 'boolean' &&
      typeof m.downgraded === 'boolean' && typeof m.gold === 'number' && Number.isSafeInteger(m.gold) && m.gold >= 0
      ? { t: 'enhanceResult', index: m.index, item: m.item, from: m.from, to: m.to,
        success: m.success, downgraded: m.downgraded, gold: m.gold, requestId: m.requestId,
        ...(Number.isSafeInteger(m.ingots) && { ingots: Number(m.ingots) }) } : null;
  }
  if (m.t === 'enhanceError') {
    return isPositiveId(m.requestId) && typeof m.reason === 'string' && Object.hasOwn(ENHANCE_ERRORS, m.reason)
      ? { t: 'enhanceError', reason: m.reason as EnhanceProblem, requestId: m.requestId } : null;
  }
  return value as ServerMsg;
}

function readThreatOwn(value: unknown): ThreatOwn | null {
  if (typeof value !== 'object' || value === null) return null;
  const { threat, share, danger, warning } = value as Partial<ThreatOwn>;
  return typeof threat === 'number' && Number.isFinite(threat) && threat >= 0 && isShare(share) &&
    isShare(danger) && typeof warning === 'boolean' && (!warning || danger === 1)
    ? { threat, share, danger, warning } : null;
}

function isPositiveId(value: unknown): value is number {
  return Number.isSafeInteger(value) && (value as number) > 0;
}

function isShare(value: unknown): value is number {
  return typeof value === 'number' && Number.isFinite(value) && value >= 0 && value <= 1;
}

/** 同一次模拟产生的控制消息可合成一次写入，单条消息沿用原格式与顺序。 */
export function decodeServerPacket(raw: string): ServerMsg[] {
  try {
    const entries: unknown = JSON.parse(raw);
    const list: unknown[] = Array.isArray(entries) ? entries : [entries];
    return list.map(readServerMsg).filter((msg): msg is ServerMsg => msg !== null);
  } catch { return []; }
}

/** 去掉控制字符和首尾空白，并限制长度。结果为空时用 fallback。 */
export function sanitizeName(name: string, fallback: string): string {
  const cleaned = Array.from(name.replace(/[\u0000-\u001f\u007f]/g, '').trim())
    .slice(0, MAX_NAME_LENGTH)
    .join('');
  return cleaned.length > 0 ? cleaned : fallback;
}

function isFiniteNumber(v: unknown): v is number {
  return typeof v === 'number' && Number.isFinite(v);
}

function isBagIndex(v: unknown): v is number {
  return typeof v === 'number' && Number.isInteger(v) && v >= 0 && v < BAG_SIZE;
}

function isTradeCount(v: unknown): v is number {
  return Number.isSafeInteger(v) && (v as number) >= 1 && (v as number) <= MAX_TRADE_COUNT;
}
