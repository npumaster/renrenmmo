// 离线快照。图鉴只接收穿戴结果与公开模型的摘要，无须导入游戏代码和专用动作包。
import fs from 'node:fs';
import path from 'node:path';
import { createHash } from 'node:crypto';
import sharp from 'sharp';
import { Object3D } from 'three';
import { AVATAR_BODY_SCALES, AVATAR_MODELS, BODY_TYPES, CHARACTER_CLASSES, CLASS_NAMES, CLASS_SETS, CLASS_SERIES, ARMOR_SERIES, MILITARY_RANKS, MILITARY_STYLES,
  EQUIPMENT_SETS, ITEMS, ITEM_IDS, STARTING_ITEMS, canEquipClass, isTwoHanded } from '../../packages/shared/src/index';
import { itemLook } from '../../packages/client/src/drops';
import { itemModelRef, wornModelRef, equipmentTint } from '../../packages/client/src/equipmentModels';
import { equipmentIcon } from '../../packages/client/src/equipmentIcons';
import { applyMotionMount, handScale, motionStyle, quiverTransform } from '../../packages/client/src/weaponMotions';
import { materialOutput, materialRoot } from './material-store.mjs';

const output = materialOutput(materialRoot(), new URL('../../local-assets/atlas/', import.meta.url));
const check = process.argv.includes('--check');
function publish(file: string, data: Buffer) {
  if (!check) output.write(file, data);
  else if (!fs.readFileSync(output.file(file)).equals(data)) throw Error('请重新导出图鉴 ' + file);
}
const read = (file: string) => fs.readFileSync(new URL('../../packages/client/public/' + file, import.meta.url));
const digest = (data: Buffer) => createHash('sha256').update(data).digest('hex');
const files: Record<string, string> = {};
function include(file: string) {
  files[file] ??= digest(read(file));
  return path.basename(file);
}
function transform(object: Object3D) {
  return { position: object.position.toArray(), rotation: object.quaternion.toArray(), scale: object.scale.x };
}
// 单独提取青铜剑图标，避免对图鉴开放整个 SVG 符号库。
const svg = read('ui/icons.svg').toString();
const sword = svg.match(/<symbol id="sword"[^>]*>([\s\S]*?)<\/symbol>/)?.[1];
const coin = svg.match(/<linearGradient id="coin"[\s\S]*?<\/linearGradient>/)?.[0];
if (!sword || !coin) throw Error('找不到青铜剑图标');
const icon = await sharp(Buffer.from(`<svg xmlns="http://www.w3.org/2000/svg" width="96" height="96" viewBox="0 0 32 32">${coin}${sword}</svg>`)).webp({lossless:true}).toBuffer();
files['sword.webp'] = digest(icon);
include('models/quiver.glb');
const bodies = AVATAR_MODELS.flatMap(sex => BODY_TYPES.map(type => {
  const scale = AVATAR_BODY_SCALES[`${sex}-${type}`];
  const bag = new Object3D();
  quiverTransform(bag, scale);
  const file = include(`models/characters-v2/human_${sex}${type === 'superhero' ? '' : '_' + type}.glb`);
  return { sex, type, file, scale, quiver: transform(bag) };
}));
const classes = CHARACTER_CLASSES.map(id => ({
  id, name: CLASS_NAMES[id], start: STARTING_ITEMS[id],
  series: CLASS_SERIES[id].map(key => {
    const { name, items } = ARMOR_SERIES[key];
    return { id: key, name, items };
  }),
  sets: CLASS_SETS[id].map(key => {
    // 第二版图鉴要求套装与部件使用同一数字下限，1 表示从建角起即可按军衔穿戴。
    const { name, items, requiredRank, requiredLevel = 1, tier } = EQUIPMENT_SETS[key];
    return { id: key, name, items, tier, requiredLevel, requiredRank, rank: MILITARY_RANKS[requiredRank].name };
  }),
}));
const items = ITEM_IDS.filter(id => ITEMS[id].slot).map(id => {
  const def = ITEMS[id];
  const { name, slot, tier, quality, requiredLevel = 1, material, set, weapon } = def;
  const sprite = equipmentIcon(id);
  if (sprite) include('ui/' + sprite.file);
  else if (id !== 'sword') throw Error('缺少装备图标 ' + id);
  const suit = set && EQUIPMENT_SETS[set];
  const common = { id, name, slot, tier, quality, requiredLevel, set, series: def.series, material,
    ...(suit && { requiredRank: suit.requiredRank, rank: MILITARY_RANKS[suit.requiredRank].name,
      ...(suit.tier && { style: MILITARY_STYLES[suit.tier - 1]!.name }) }), icon: sprite ?? { file:'sword.webp' },
    classes: CHARACTER_CLASSES.filter(role => canEquipClass(role, id)) };
  if (material) {
    const worn = Object.fromEntries(AVATAR_MODELS.map(sex => {
      const ref = wornModelRef(id, sex)!;
      return [sex, { ...ref, file: include('models/' + ref.file) }];
    }));
    return { ...common, worn, tint: equipmentTint(id) };
  }
  const file = include('models/' + itemModelRef(id).file);
  const { held, tint } = itemLook(id);
  if (!weapon) return { ...common, file, tint, kind: 'shield', socket: 'Shield_L' };
  if (!held) throw Error('缺少握点 ' + id);
  const kind = weapon.kind;
  const style = motionStyle({mainHand:id});
  const mount = new Object3D();
  if (style) applyMotionMount(mount, style, kind, 1);
  return { ...common, file, tint, kind, held, twoHanded: isTwoHanded(def),
    socket: kind === 'bow' ? 'Shield_L' : kind === 'pistol' ? 'Pistol_R' : 'Weapon_R',
    scales: bodies.map(body => handScale(id, body.scale)), motion: style && transform(mount) };
});
publish('sword.webp', icon);
const steel = { id: 'military_steel', name: ITEMS.military_steel.name, tint: itemLook('military_steel').tint,
  file: include('models/' + itemModelRef('military_steel').file), icon: include('ui/advanced-items.webp') };
publish('manifest.json', Buffer.from(JSON.stringify({version:2, classes, bodies, items, steel, files}, null, 2) + '\n'));
console.log(check ? '已核对' : '已导出', classes.length, '个职业、', items.length, '件装备、', bodies.length, '种体型、', Object.keys(files).length, '份资源');
