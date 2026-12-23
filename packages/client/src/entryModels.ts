import type { GLTF } from 'three/addons/loaders/GLTFLoader.js';
import { SceneModelLoader } from './sceneModelLoader';
import { protectedVillage, storyClue, villagePositions, type CharacterInfo, type ServerMsg } from '@mmo/shared';
import { creatureModel, type CharacterAssets } from './entities';
import { loadItemModel, type ItemAssets } from './drops';

export const PROP_PACKS = ['core', 'market', 'smith', 'camp'] as const;
const SCENE_FILES = [
  'village/exteriors.glb', 'pickaxe_bronze.glb', ...PROP_PACKS.map(pack => `props/${pack}.glb`),
  'item_wood_log.glb', 'item_firewood.glb',
  'quest_contract_stand.glb', 'item_iron_ore.glb', 'item_raw_gem.glb', 'item_refined_iron.glb',
];
const EXTRA_WAIT_MS = 2500;
// 村庄周围常同时出现灰脊狼和三种软泥形态。
const MAX_CREATURES = 4;
const CONCURRENCY = 3;

export type SceneModels = Map<string, Promise<GLTF>>;
type Characters = Pick<CharacterAssets, 'load' | 'loadNpcOutfit' | 'loadCreature'>;
type EntryView = { self: CharacterInfo; monsters: CharacterInfo[] };
type Job = () => Promise<unknown>;

function download(file: string): Promise<GLTF> {
  return new SceneModelLoader().loadAsync(`${import.meta.env.BASE_URL}models/${file}`);
}

async function queueModel(file: string, models: SceneModels): Promise<void> {
  if (models.has(file)) return;
  const request = download(file);
  models.set(file, request);
  try { await request; } catch {
    if (models.get(file) === request) models.delete(file);
  }
}

/** 预下载已轮到基础道具时，进场即补齐后续包。慢网下优先让人物和房屋下载完。 */
export function queueRemainingProps(models: SceneModels): void {
  const [first, ...rest] = PROP_PACKS;
  if (!models.has(`props/${first}.glb`)) return;
  for (const pack of rest) void queueModel(`props/${pack}.glb`, models);
}

/** 场景会改材质并负责释放模型。每份预载结果只移交一次，重进或重试独立加载。 */
export function takeSceneModel(file: string, models?: SceneModels): Promise<GLTF> {
  const pending = models?.get(file);
  if (!pending) return download(file);
  models?.delete(file);
  return pending;
}

/** 服务器已在结算战斗，只在本村受保护时等待。仅读取缓冲，原消息仍由 Game 按序处理。 */
export function protectedEntryView(size: number, selfId: number, messages: readonly ServerMsg[]): EntryView | undefined {
  const visible = new Map<number, CharacterInfo>();
  for (const msg of messages) {
    if (msg.t === 'enter') {
      for (const info of msg.entities) {
        if (info.kind === 'monster' || (info.kind === 'player' && info.id === selfId)) visible.set(info.id, info);
      }
    } else if (msg.t === 'leave') {
      for (const id of msg.ids) visible.delete(id);
    }
  }
  const self = visible.get(selfId);
  if (!self || !protectedVillage(villagePositions(size), self)) return;
  visible.delete(selfId);
  const distance = (info: CharacterInfo) => (self.x - info.x) ** 2 + (self.z - info.z) ** 2;
  return { self, monsters: [...visible.values()].sort((a, b) => distance(a) - distance(b)) };
}

/** 换色共用模型，等级换形分开准备。 */
function visibleModels(characters: Characters, { self, monsters }: EntryView): Job[] {
  const jobs: Job[] = [];
  const appearance = self.appearance;
  if (appearance) jobs.push(() => characters.load(appearance));
  const models = new Set<string>();
  for (const { monsterKind, level } of monsters) {
    if (!monsterKind) continue;
    const model = creatureModel(monsterKind, level);
    if (models.has(model)) continue;
    models.add(model);
    jobs.push(() => characters.loadCreature(monsterKind, level));
    if (models.size === MAX_CREATURES) break;
  }
  return jobs;
}

/** 只在地图和必需资源就绪后预下载。到期停止取新任务，已开始的请求可直接移交给场景。 */
export async function prepareEntryModels(
  characters: Characters, items: ItemAssets, view: EntryView,
  active: () => boolean, progress: (done: number, total: number) => void,
): Promise<SceneModels> {
  const models: SceneModels = new Map();
  const jobs = visibleModels(characters, view);
  jobs.push(() => characters.loadNpcOutfit('male'));
  for (const file of SCENE_FILES) jobs.push(() => queueModel(file, models));
  for (const item of [storyClue(0)?.model, storyClue(1)?.model, 'bottle'] as const) {
    if (item) jobs.push(() => loadItemModel(items, item));
  }

  let next = 0, done = 0, stopped = false;
  const deadline = performance.now() + EXTRA_WAIT_MS;
  const run = async () => {
    while (!stopped && active() && performance.now() < deadline && next < jobs.length) {
      const job = jobs[next++];
      try { await job(); } catch { /* 预载失败时仍可按正常入场流程重试。 */ }
      if (!stopped && active()) progress(++done, jobs.length);
    }
  };
  if (active()) progress(0, jobs.length);
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    await Promise.race([
      new Promise<void>(resolve => { timer = setTimeout(resolve, EXTRA_WAIT_MS); }),
      Promise.all(Array.from({ length: CONCURRENCY }, run)),
    ]);
    return models;
  } finally {
    stopped = true;
    clearTimeout(timer);
  }
}
