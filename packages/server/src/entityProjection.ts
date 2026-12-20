import { ITEMS, isTwoHandedMelee, playerMaxHp, STATE_DEAD, STATE_IDLE, STATE_MOVING } from '@mmo/shared';
import type { CharacterInfo, EntityInfo, EntityState, SnapEntity } from '@mmo/shared';
import { activeEffects } from './entity';
import type { Character, Entity, Player } from './entity';

function stateOf(e: Character): EntityState {
  return e.dead ? STATE_DEAD : e.moving ? STATE_MOVING : STATE_IDLE;
}

function publishedHp(e: Character): number {
  if (e.kind !== 'player' || e.level === e.publishedLevel || e.dead) return e.hp;
  return Math.max(1, e.hp - (e.maxHp - playerMaxHp(e.publishedLevel, e.classId, e.activePoints)));
}

export function snapshot(e: Character): SnapEntity {
  return [e.id, round2(e.x), round2(e.z), stateOf(e), publishedHp(e)];
}

export function carriesTwoHandedAxe(p: Player): boolean {
  const { mainHand, offHand } = p.publishedEquipment;
  return !!mainHand && !offHand && ITEMS[mainHand].weapon?.kind === 'axe' && isTwoHandedMelee(ITEMS[mainHand]);
}

export function info(e: Entity, viewer?: Player): EntityInfo {
  if (e.kind === 'drop') {
    // 全员拾取的巨龙装备也有落库 ownerId，不能把这个记账角色当成独占人。
    const ownerId = e.reservedFor?.characterId ?? (e.partyEligibleIds ? undefined : e.persistent?.ownerId);
    const priority = viewer && viewer.characterId === ownerId ? 'owner'
      : viewer && e.partyEligibleIds?.includes(viewer.characterId) ? 'eligible' : undefined;
    return { id: e.id, kind: 'drop', x: e.x, z: e.z, item: e.item, count: e.count,
      ...(e.affixes?.length ? { affixes: [...e.affixes] } : {}),
      ...(e.gem && { gem: e.gem }),
      ...(e.enhance ? { enhance: e.enhance } : {}),
      ...(e.persistent && !e.persistent.ownerOnly ? { publicAt: e.persistent.publicAt } : {}),
      ...(e.partyPublicAt !== undefined ? { partyPublicAt: e.partyPublicAt } : {}),
      ...(priority ? { pickupPriority: priority } : {}),
      ...(e.persistent?.ownerOnly ? { ownerOnly: true as const } : {}),
      ...(e.reservedFor ? { reservedFor: { ...e.reservedFor } } : {}) };
  }
  const out: CharacterInfo = {
    id: e.id,
    kind: e.kind,
    name: e.name,
    x: round2(e.x),
    z: round2(e.z),
    state: stateOf(e),
    hp: publishedHp(e),
    maxHp: e.kind === 'player' && e.level !== e.publishedLevel ? playerMaxHp(e.publishedLevel, e.classId, e.activePoints) : e.maxHp,
    level: e.kind === 'player' ? e.publishedLevel : e.level,
  };
  if (e.motion) out.motion = e.motion;
  const effects = activeEffects(e, 0);
  if (effects.length) out.effects = effects;
  if (e.kind === 'player') {
    out.classId = e.classId;
    if (e.mageCast) out.mageCast = e.mageCast;
    if (e.relicId) out.relicUntil = e.relicUntil;
    if (e.publishedHonor) out.honor = e.publishedHonor;
    if (e.military) out.military = e.military;
    if (e.firearm.reloadUntil !== null) out.reloadUntil = e.firearm.reloadUntil;
    if (e.targetId) out.combatTargetId = e.targetId;
    if (e.combatStanceUntil !== undefined && carriesTwoHandedAxe(e)) out.combatStance = true;
    if (e.work) out.work = { ...e.work };
    if (e.restAt) out.restAt = { ...e.restAt };
    if (Object.keys(e.publishedEquipment).length) out.equipment = { ...e.publishedEquipment };
    if (Object.keys(e.publishedEnhance).length) out.equipmentEnhance = { ...e.publishedEnhance };
    if (e.faction) out.faction = e.faction;
    if (e.appearance) out.appearance = e.appearance;
    if (e.dead) out.respawnAt = e.respawnAt;
  } else {
    out.monsterKind = e.monsterKind;
    if (e.bossCast) out.cast = e.bossCast;
    // 中途进入视野时也要知道它正在打谁，不必等下一次目标变化。
    if (e.targetId) out.combatTargetId = e.targetId;
  }
  return out;
}

export function round2(v: number): number {
  return Math.round(v * 100) / 100;
}
