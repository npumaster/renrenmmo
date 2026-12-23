import { loadNatureAssets, type NatureAssets } from './natureAssets';
import { isleSupplies, splittingBlock, timberTree, woodContact } from './forestScene';
import { CampEffects } from './campEffects';
import { chestOpened } from './interactionFeedback';
import { NAVIGATION_PROBLEMS } from './questNavigation';
import type { Cue } from './valleyAudio';
import { EnhancePanel } from './enhancePanel';
import type { ForgePhase } from './enhancePanel';
import * as THREE from 'three';
import { clone as cloneSkeleton } from 'three/addons/utils/SkeletonUtils.js';
import { buildPropBatches, disposePropBatch, marketPrograms } from './propBatches';
import type { Decoration } from './propBatches';
import { PROP_PACKS, queueRemainingProps, takeSceneModel, type SceneModels } from './entryModels';
import { WorldLabel } from './worldLabels';
import { HarvestFx } from './harvestFx';
import { assembleVein, exposedSeam, seamPoint, silverOre, veinBed, veinGem, veinStyle } from './isleOre';
import { bagTotals, CLIENT_WORK_STANCE_RANGE, MINES, riverBank, MINING_MS, CLIENT_INTERACTION_RANGE, INTERACTION_RANGE, CHESTS, ENHANCE_ERRORS, ITEMS, RUNE_ERRORS, canEquipClass, enhanceCost, prepareEnhance } from '@mmo/shared';
import type {
  CampAction, Pickaxe, SmithAction,
  Affix,
  AffixMap,
  Bag,
  ChestState,
  ClientMsg,
  Faction,
  Equipment,
  EnhanceMap,
  GameMap,
  GemId,
  InteractionError,
  InteractionState,
  ItemId,
  RuneErrorReason,
  RunePouch,
  WorldObject,
} from '@mmo/shared';
import type { Hud } from './hud';
import type { LocalPlayer } from './localPlayer';
import type { RuneOffer } from './enhancePanel';
import type { WorldReflections } from './daylight';
import { itemIcon, uiText } from './ui';

function spentPropBudget(start: number): boolean {
  return typeof requestAnimationFrame !== 'undefined' && performance.now() - start >= 2;
}

const ERRORS: Record<InteractionError, string> = {
  invalid: '这个操作不可用',
  dead: '倒下或离线时不能操作',
  distance: '请走近并确保中间没有障碍',
  busy: '请站定，等待当前操作结束',
  key: '缺少对应钥匙',
  combat: '请先脱离战斗并站定',
  bagFull: '请为本次产物预留行囊空间',
  depleted: '这里还没有刷新',
  extinguished: '营火已熄灭，请添加木柴',
  burning: '营火还在燃烧，无需添柴',
  pickaxe: '请先在本村铁匠处升级钢制矿镐',
  faction: '请前往己方村庄铁匠',
  level: '角色等级不足',
  input: '请先把对应装备卸下并放入背包',
  gold: '金币不足',
  materials: '打造材料不足',
  conflict: '宝箱已被领取，请重新进入查看最新状态',
};
/** 只限制本地停步后等待权威快照的时长，不截断长距离步行。 */
const STAND_CONFIRM_TIMEOUT_MS = 3000;
interface Approach {
  job: 'interact' | 'split';
  since: number;
  stoppedAt?: number;
}
type ApproachStage = 'walking' | 'confirming';
interface Target {
  object: WorldObject;
  pickId: number;
  root: THREE.Group;
  marker: WorldLabel;
  mixer?: THREE.AnimationMixer;
  clips?: THREE.AnimationClip[];
  action?: THREE.AnimationAction;
  phase?: string;
  ore?: THREE.Object3D;
  seam?: ReturnType<typeof exposedSeam>;
  tree?: ReturnType<typeof timberTree>;
  block?: ReturnType<typeof splittingBlock>;
}

/** 直接点采集对象可排队到点后操作。地图导航、劈柴、点火仍要本人确认，结果以服务器为准。 */
export class InteractionView {
  readonly targets: Target[] = [];
  readonly burning = new Set<string>();
  readonly sceneryBounds = new Map<THREE.Object3D, THREE.Box3>();
  readonly mineLabels = new Map<number, {labelElement: HTMLElement}>();
  private readonly forgePanel: EnhancePanel;
  get panel(): HTMLElement { return this.forgePanel.element; }
  get busy(): boolean {
    return this.pending || !!this.whenArrived || !!this.smithPending || this.state !== null || this.attempt !== null || this.forgePanel.open || this.returningFromBag;
  }
  private readonly prompt: HTMLElement;
  private readonly title = document.createElement('h2');
  private readonly hint = document.createElement('p');
  private readonly action = document.createElement('button');
  private readonly cancel = document.createElement('button');
  private readonly split = document.createElement('button');
  private readonly ignite = document.createElement('button');
  private readonly progress = document.createElement('progress');
  private readonly retry = document.createElement('button');
  private readonly states = new Map<string, ChestState>();
  private readonly decorations: Decoration[] = [];
  private supplies?: ReturnType<typeof isleSupplies>;
  private readonly batches: THREE.Mesh[] = [];
  private propFrame?: Promise<void>;
  private cancelPropFrame?: () => void;
  private readonly resources: THREE.Object3D[] = [];
  private selected: WorldObject | null = null;
  private selectedAt = 0;
  private arrived = false;
  private bag: Bag = { gold: 0, slots: [] };
  private state: InteractionState | null = null;
  private pending = false;
  private pendingAt = 0;
  private crateFactory?: () => THREE.Group;
  private bagFactory?: () => THREE.Group;
  onRelicBagReady?: () => void;
  relicProp(type: 'crate' | 'bag'): THREE.Group | undefined {
    return type === 'crate' ? this.crateFactory?.() : this.bagFactory?.();
  }
  private disposed = false;
  private loading = false;
  private loaded = new Set<string>();
  private lastUi = 0;
  private readonly effects: CampEffects;
  private readonly fragments: HarvestFx;
  private reduced = false;
  private readonly notice = document.createElement('aside');
  private noticeUntil = 0;
  private readonly bulletin = document.createElement('aside');
  private readonly bulletinTimers = new Set<number>();
  private pickaxe: Pickaxe = 'bronze';
  private requestId = 0;
  private smithPending?: number;
  private whenArrived: Approach | null = null;
  private onIsle = false;
  private attempt: { requestId: number; index: number; item: ItemId; target: number; object: WorldObject } | null = null;
  private forgePhase: ForgePhase = 'idle';
  private forgeEligible = false;
  private returningFromBag = false;
  private pouch: RunePouch = {};
  private offer: RuneOffer | null = null;
  private runePending = false;
  private runePendingAt = 0;
  constructor(
    private readonly map: GameMap,
    private readonly scene: THREE.Scene,
    private readonly hud: Hud,
    private readonly reflections: WorldReflections,
    private readonly send: (msg: ClientMsg) => void,
    private readonly move: (x: number, z: number) => boolean,
    private readonly local: Pick<LocalPlayer, 'atWorkStance' | 'atInteractionStance'>,
    private readonly cue: (sound: Cue, object: WorldObject) => void = () => {},
    private nature: NatureAssets | null = null,
    private readonly sceneModels?: SceneModels,
  ) {
    this.fragments = new HarvestFx(scene);
    this.effects = new CampEffects(scene, map.sites?.objects ?? [], undefined, map.obstacles.filter(o => o.kind === 'house'));
    // 营火和壁灯都用同一种带贴图的精灵。只预热现有对象，不给导入的灯光代码加游戏依赖。
    if (reflections.surfaces.programs) {
      const sprite = scene.getObjectByProperty('isSprite', true);
      if (sprite instanceof THREE.Sprite && sprite.material.map) reflections.surfaces.programs.queue('scene-sprite', sprite);
    }
    this.forgePanel = new EnhancePanel(hud.itemTooltip);
    this.forgePanel.onClose = () => this.close();
    this.forgePanel.onEnhance = (index, item, target, mode) => this.enhance(index, item, target, mode);
    this.forgePanel.smith.send = request => this.smith(request);
    this.forgePanel.onRollRunes = recipe => this.rollRunes(recipe);
    this.forgePanel.onChooseRune = (offerId, pick) => this.chooseRune(offerId, pick);
    this.forgePanel.onBag = () => {
      if (!this.forgeEligible || this.attempt) return;
      this.returningFromBag = true;
      this.forgePanel.hide();
      this.hud.setExternalPanel(false);
      this.hud.openForgeBag(undefined, () => {
        if (!this.forgeEligible || this.selected?.kind !== 'forge') return;
        this.showForge();
      });
    };
    this.forgePanel.onUnequip = (slot, item) => {
      if (!this.forgeEligible || this.attempt || this.state || this.pending || this.smithPending || this.runePending) return;
      this.send({ t: 'unequip', slot, item });
    };
    this.bulletin.className = 'interaction-notice world-bulletin';
    this.bulletin.hidden = true;
    this.bulletin.setAttribute('role', 'status');
    this.notice.className = 'interaction-notice';
    this.notice.hidden = true;
    this.notice.setAttribute('role', 'status');
    this.notice.setAttribute('aria-live', 'polite');
    this.prompt = hud.interactionPrompt;
    this.action.type = this.cancel.type = this.retry.type = 'button';
    this.action.onclick = () => this.activate();
    this.split.type = this.ignite.type = 'button';
    this.split.append('劈柴', uiText('interaction-detail', '（4 秒）'));
    this.ignite.append('点火', uiText('interaction-detail', '（木柴 ×1）'));
    this.split.hidden=this.ignite.hidden=true;
    this.split.onclick=()=>this.activate('split');
    this.ignite.onclick=()=>this.activate('light');
    this.cancel.textContent = '取消';
    this.cancel.onclick = () => {
      this.send({ t: 'cancelInteraction' });
      this.close();
    };
    this.retry.textContent = '重试加载模型';
    this.retry.hidden = true;
    this.retry.onclick = () => void this.load();
    this.progress.max = 1;
    this.progress.hidden = true;
    this.prompt.replaceChildren(this.title, this.hint, this.progress, this.action, this.ignite, this.split, this.cancel, this.retry);
    document.getElementById('hud')!.append(this.panel, this.notice, this.bulletin);
    for (const [i, object] of (map.sites?.objects ?? []).entries()) {
      const root = new THREE.Group();
      root.position.set(object.x, 0, object.z);
      scene.add(root);
      const label = document.createElement('span');
      label.className = 'landmark-sign';
      label.textContent = object.name;
      const marker = new WorldLabel(label);
      marker.position.y = 1.8;
      root.add(marker);
      const pickId = -100 - i;
      this.targets.push({ object, pickId, root, marker });
      if (object.kind==='timber' || object.kind==='hearth') label.classList.add('forest-sign');
      if (object.mine || object.kind==='timber' || object.kind==='hearth') this.mineLabels.set(pickId, { labelElement: label });
    }
    void this.load();
  }
  private async load(): Promise<void> {
    if (this.loading || this.disposed) return;
    this.loading = true;
    this.retry.hidden = true;
    // 矿石和原石各自下载。任一文件失败都不阻塞原有场景，重试只补缺项。
    const results = await Promise.allSettled([
      this.loadProps(), this.loadForest(), this.loadMinePart('iron_ore'), this.loadMinePart('raw_gem'), this.loadMinePart('refined_iron'),
    ]);
    this.loading = false;
    if (this.disposed) return;
    for (const result of results) if (result.status === 'rejected') {
      console.warn('场景道具加载失败，可点击重试。', result.reason);
      this.retry.hidden = false;
    }
  }

  private async loadMinePart(name: 'iron_ore' | 'raw_gem' | 'refined_iron'): Promise<void> {
    if (this.loaded.has(name)) return;
    const crystal = name === 'raw_gem';
    const refined = name === 'refined_iron';
    const targets = this.targets.filter(({ object: o }) => o.mine &&
      (crystal ? o.mine === 'rich' : MINES[o.mine].item === name));
    if (!targets.length) return;
    const { scene } = await takeSceneModel(`item_${name}.glb`, this.sceneModels);
    this.resources.push(scene);
    if (this.disposed) { this.releaseResources(); return; }
    if (name === 'iron_ore') this.reflections.surfaces.programs?.queue(name, scene);
    if (refined) silverOre(scene);
    for (const t of targets) {
      const kind = t.object.mine;
      if (!kind) continue;
      if (!t.ore) {
        const style = veinStyle[kind];
        t.ore = new THREE.Group();
        t.ore.scale.setScalar(style.scale);
        const bed = veinBed(t.object);
        t.ore.position.set(bed.x - t.object.x, bed.height * style.height, bed.z - t.object.z);
        t.ore.visible = this.states.get(t.object.id)?.phase !== 'cooldown';
        if (refined) t.marker.element.classList.add(t.object.mine === 'core' ? 'core-vein' : 'silver-vein');
        if (kind === 'rich') t.marker.element.classList.add('rich-vein');
        t.marker.position.y = Math.max(1.7, t.ore.position.y + style.label);
        t.root.add(t.ore);
      }
      const part = refined ? assembleVein(scene, kind === 'core') : crystal ? veinGem(scene) : scene.clone();
      t.ore.add(part);
      if (!crystal) {
        t.seam = exposedSeam(scene,t.object);
        t.seam.update(performance.now(), this.states.get(t.object.id)?.phase === 'cooldown');
        this.resources.push(t.seam.root);
        t.root.add(t.seam.root);
      }
    }
    this.loaded.add(name);
  }

  private trackScenery(model: THREE.Object3D, falls = false) {
    model.updateWorldMatrix(true,true);
    const bounds = new THREE.Box3().setFromObject(model);
    // 给树干打击、木段摇动和日影留边。倒树期间整棵树可能横躺在地上。
    if (falls) {
      const height = bounds.max.y - bounds.min.y;
      bounds.expandByVector(new THREE.Vector3(height, .15, height));
    }
    this.sceneryBounds.set(model,bounds.expandByScalar(.3));
  }

  private async loadForest():Promise<void> {
    const sites=this.targets.filter(t=>t.object.kind==='hearth' || t.object.kind==='timber');
    if (!sites.length || this.loaded.has('forest')) return;
    const load=async (file:string, prefix='item_')=>{
      const {scene}=await takeSceneModel(`${prefix}${file}.glb`, this.sceneModels);
      this.resources.push(scene);
      if (this.disposed) this.releaseResources();
      return scene;
    };
    const [log,bundle,nature]=await Promise.all([load('wood_log'),load('firewood'),
      this.nature?.trees.size ? this.nature : loadNatureAssets()]);
    if (this.disposed) return;
    let start = performance.now();
    for (const t of sites) {
      const o=t.object;
      if (o.kind==='hearth') {
        if (t.block) continue;
        t.block=splittingBlock(o,log,bundle);
        t.root.add(t.block.root);
        this.trackScenery(t.block.root);
      } else if (!t.tree) {
        const model=nature?.trees.get(o.model);
        if (!model) throw Error('缺少林场树木 '+o.model);
        const crown=new THREE.Group();
        for (const part of model.parts) {
          const mesh=new THREE.Mesh(part.geometry,part.material);
          mesh.castShadow=part.castsShadow;
          mesh.receiveShadow=true;
          crown.add(mesh);
        }
        t.tree=timberTree(o,crown,log);
        t.root.add(t.tree.root);
        this.trackScenery(t.tree.root,true);
        t.tree.update(performance.now(),this.states.get(o.id)?.phase==='cooldown');
        t.marker.position.y=2.2;
      }
      // 每棵树都要按实际高度调整树干并重算边界。木材包迟到时不能一次处理整个林场。
      if (spentPropBudget(start)) {
        await this.nextPropFrame();
        if (this.disposed) return;
        start = performance.now();
      }
    }
    const central=this.targets.find(t=>t.object.mine==='core');
    if (central && !this.supplies) {
      const tool=await load('pickaxe_bronze','');
      if (this.disposed) return;
      this.supplies=isleSupplies(log,bundle,tool);
      for (const part of Object.values(this.supplies)) {
        part.position.x=central.object.x;
        this.scene.add(part);
        this.trackScenery(part);
      }
    }
    this.loaded.add('forest');
  }

  private smithStall(point: { x: number; z: number }) {
    const distance = (v: { x: number; z: number }) => Math.hypot(v.x - point.x, v.z - point.z);
    return this.map.obstacles.filter(o => o.kind === 'stall').sort((a,b) => distance(a) - distance(b))[0];
  }

  /** 林场和摊位可能同时装配，退出时要唤醒所有等待者。 */
  private nextPropFrame(): Promise<void> {
    return this.propFrame ??= new Promise<void>(resolve => {
      const done = () => {
        this.propFrame = this.cancelPropFrame = undefined;
        resolve();
      };
      const frame = requestAnimationFrame(done);
      this.cancelPropFrame = () => { cancelAnimationFrame(frame); done(); };
    });
  }
  private async loadProps(): Promise<void> {
    let changed = false;
    try {
      if (this.sceneModels) queueRemainingProps(this.sceneModels);
      for (const pack of PROP_PACKS) {
        if (this.loaded.has(pack)) continue;
        const file = `props/${pack}.glb`;
        // 已解析的包可能同时就绪，避免在一个微任务队列里连续装配整个村庄。
        if (changed && this.sceneModels?.has(file)) {
          await this.nextPropFrame();
          if (this.disposed) return;
        }
        const gltf = await takeSceneModel(file, this.sceneModels);
        this.resources.push(gltf.scene);
        if (this.disposed) {
          this.releaseResources();
          return;
        }
        this.reflections.lightItem(gltf.scene);
        this.reflections.surfaces.prepareScenery(gltf.scene);
        const programs = this.reflections.surfaces.programs;
        if (pack === 'market' && programs && typeof requestAnimationFrame !== 'undefined') {
          const models = marketPrograms(gltf.scene);
          const pending = [...models].map(([key, mesh]) => programs.queueBeforeShow('market-' + key, mesh));
          // 已经进场时只推迟摊位的装配，不阻塞渲染。繁忙设备到期后按原流程出画。
          const deadline = performance.now() + 350;
          while (pending.some(waiting => waiting?.()) && performance.now() < deadline) {
            await this.nextPropFrame();
            if (this.disposed) {
              for (const mesh of models.values()) programs.cancel(mesh);
              return;
            }
          }
        }
        const create = (
          name: string,
          height: number,
          width = Infinity,
          depth = Infinity,
          diameter = Infinity,
        ) => {
          const source = gltf.scene.getObjectByName(name);
          if (!source) throw new Error(`缺少场景模型 ${name}`);
          const model = cloneSkeleton(source),
            group = new THREE.Group();
          group.add(model);
          const bounds = new THREE.Box3().setFromObject(model),
            size = bounds.getSize(new THREE.Vector3()),
            center = bounds.getCenter(new THREE.Vector3());
          const scale = Math.min(
            height / Math.max(0.01, size.y),
            width / Math.max(0.01, size.x),
            depth / Math.max(0.01, size.z),
            diameter / Math.max(0.01, Math.hypot(size.x, size.z)),
          );
          model.scale.multiplyScalar(scale);
          model.position.set(-center.x * scale, -bounds.min.y * scale, -center.z * scale);
          model.traverse((child) => {
            if (child instanceof THREE.Mesh) {
              child.castShadow = false;
              child.receiveShadow = true;
            }
          });
          return group;
        };
        if (pack === 'camp') this.crateFactory = () => create('Crate_Wooden', .85, 1.15, 1.15);
        if (pack === 'market') {
          this.bagFactory = () => create('Bag_2', .44, .46, .34);
          for (const {object} of this.targets) if (object.kind === 'forge') {
            const stall = this.smithStall(object);
            if (stall) this.effects.addLantern({ ...object, x:stall.x+stall.w/2, z:stall.z+stall.d/2 },
              create('Lantern_Wall',.46));
          }
          this.onRelicBagReady?.();
        }
        if (pack === 'core')
          for (const t of this.targets) {
            if (t.object.mine || t.object.kind==='timber') continue;
            const model = create(
              t.object.model,
              t.object.kind === 'campfire' || t.object.kind==='hearth' ? 0.65 : t.object.kind === 'forge' ? 1.0 : 0.85,
              Infinity,
              Infinity,
              0.95,
            );
            t.root.add(model);
            if (t.object.kind === 'chest') {
              if (t.object.model === 'Chest_Wood') programs?.queueWhenIdle('wooden-chest', t.root);
              t.mixer = new THREE.AnimationMixer(model);
              t.clips = gltf.animations.filter((a) => a.name.startsWith(t.object.model + ':'));
              this.animate(t, true);
            }
          }
        const add = (
          name: string,
          x: number,
          z: number,
          height: number,
          yaw = 0,
          width = Infinity,
          depth = Infinity,
          diameter = Infinity,
        ) => {
          const root = create(name, height, width, depth, diameter);
          root.position.set(x, 0, z);
          root.rotation.y = yaw;
          // 首次加载先显示原件。补包时旧批次仍在显示，避免新铁匠铺与旧摊位重叠。
          if (!this.batches.length) this.scene.add(root);
          // 以营火或村庄铁砧为中心，避免同一组摆件被网格边界拆开。
          const camp = pack === 'camp';
          const anchor = this.targets.find(({ object }) =>
            object.kind === (camp ? 'campfire' : 'forge') && Math.hypot(x - object.x, z - object.z) < (camp ? 6 : 32));
          const discovery = camp && !anchor ? this.map.expansion?.discoveries.find(
            site => Math.abs(site.x - x) <= 3 && Math.abs(site.z - z) <= 3) : undefined;
          const area = anchor?.object.id ?? discovery?.name ??
            (riverBank(this.map, x, z) === 'island' ? (z < 95 ? 'isleQuarry' : 'isleCamp') : Math.floor(x / 16) + ':' + Math.floor(z / 16));
          this.decorations.push({ root, x, z, area });
        };
        if (pack === 'camp') {
          // 营地和野外景点有一百多件摆设。创建原件也要让帧，不把整包克隆和合批挤在一起。
          let start = performance.now();
          for (const prop of this.map.sites?.props ?? []) {
            add(
              prop.model,
              prop.x,
              prop.z,
              prop.height,
              prop.yaw,
              Infinity,
              Infinity,
              prop.model === 'Wagon' ? 2.8 : 0.95,
            );
            if (!spentPropBudget(start)) continue;
            await this.nextPropFrame();
            if (this.disposed) return;
            start = performance.now();
          }
        }
        if (pack === 'market') {
          let i = 0;
          const forges = this.targets.filter((t) => t.object.kind === 'forge');
          for (const obstacle of this.map.obstacles)
            if (obstacle.kind === 'stall') {
              const x = obstacle.x + obstacle.w / 2,
                z = obstacle.z + obstacle.d / 2;
              if (forges.some((t) => t.object.x === x && t.object.z === obstacle.z + obstacle.d - 0.5))
                continue;
              add(
                i++ % 2 ? 'Stall_Potions' : 'Stall_Vegetables_Full',
                x,
                z,
                Math.min(obstacle.h, 1.9),
                0,
                obstacle.w - 0.1,
                obstacle.d - 0.1,
              );
              // 小物只放在原摊位阻挡范围内，不能挤占道路。
              const names = [
                'Sign_Potions',
                'Sign_Food',
                'Barrel_Apples',
                'FarmCrate_GreenApples',
                'FarmCrate_Oranges',
                'Bag_2',
                'Pouch_Small',
                'Lantern_Wall',
              ];
              names.forEach((name, j) =>
                add(name, x + ((j % 4) - 1.5) * 0.45, z + (Math.floor(j / 4) - 0.5) * 0.8, 0.3),
              );
            }
        }
        if (pack === 'smith')
          for (const t of this.targets.filter((t) => t.object.kind === 'forge')) {
            // 铁匠点位仅占一格；附属布置位于村庄已有摊位，避免显示无碰撞的大型建筑。
            const stall = this.smithStall(t.object);
            if (!stall) continue;
            const x = stall.x + stall.w / 2,
              z = stall.z + stall.d / 2;
            // 商铺层中对应摊位的整组物品隐藏，由铁匠摊位替换。
            for (let i = this.decorations.length - 1; i >= 0; i--) {
              const d = this.decorations[i];
              if (Math.hypot(d.x - x, d.z - z) < 1.8) {
                d.root.removeFromParent();
                this.decorations.splice(i, 1);
              }
            }
            add('Stall_Blacksmith', x, z, 1.8, 0, stall.w - 0.1, stall.d - 0.1);
            [
              'Sign_Blacksmith',
              'Bellows',
              'Workbench_Vice',
              'Hammer_Rack',
              'WeaponStand',
              'Shield_Metal',
              'Hammer_Large_Steel',
              'Sword_Steel',
              'Axe_Steel',
            ].forEach((name, j) =>
              add(name, x + ((j % 3) - 1) * 0.6, z + (Math.floor(j / 3) - 1) * 0.6, 0.35),
            );
          }
        this.loaded.add(pack);
        changed = true;
      }
    } finally {
      // 后续包下载失败时，已到达的摊位也应合批。重试成功会整体替换旧批次。
      if (!this.disposed && this.decorations.length && changed) await this.batchDecorations();
    }
  }
  private clearBatches(batches = this.batches): void {
    for (const root of batches) {
      this.reflections.surfaces.programs?.cancel(root);
      disposePropBatch(root);
    }
    batches.length = 0;
  }
  private async batchDecorations(): Promise<void> {
    const batches: THREE.Mesh[] = [];
    let start = performance.now();
    try {
      for (const root of buildPropBatches(this.decorations)) {
        if (root) {
          batches.push(root);
          if (root.geometry.hasAttribute('propLayer') && !Array.isArray(root.material))
            this.reflections.surfaces.programs?.queue(root.material.customProgramCacheKey(), root);
        }
        // 装饰包可能在玩家已跑动时才下完。给本帧留出走位和绘制时间，后台退出也能取消。
        if (!spentPropBudget(start)) continue;
        await this.nextPropFrame();
        if (this.disposed) return;
        start = performance.now();
      }
      this.clearBatches();
      // invisible 仍会随地图更新整个子树的矩阵。移出场景，但保留有效摆件供补包后重建。
      for (const d of this.decorations) {
        d.root.visible = false;
        d.root.removeFromParent();
      }
      for (const root of batches) this.scene.add(root);
      this.batches.push(...batches);
      batches.length = 0;
    } finally {
      this.clearBatches(batches);
    }
  }
  workSite(id:string) {
    const t = this.targets.find(t => t.object.id === id);
    if (!t) return;
    if (t.object.kind==='timber' || t.object.kind==='hearth') {
      const point=woodContact(t.object);
      const sound = t.object.kind==='timber' ? 'chopWood' as const : 'splitWood' as const;
      return { point, sound, strike: () => {
        if (this.disposed || document.hidden) return;
        const time=performance.now();
        (t.tree??t.block)?.hit(time);
        this.fragments.hit(point,'wood',time,this.reduced);
      }};
    }
    const kind = t.object.mine;
    if (!kind) return;
    const point = t.seam?.point ?? seamPoint(t.object);
    const sound = { normal:'mineIron', rich:'mineRich', refined:'mineSilver', core:'mineCore' } as const;
    return { point, sound:sound[kind], strike: (beat:number) => {
      if (this.disposed || document.hidden) return;
      const time = performance.now();
      t.seam?.hit(time,beat);
      this.fragments.hit(point,kind,time,this.reduced);
    }};
  }
  selectMine(id: string): void {
    const t = this.targets.find(t => t.object.id===id && (t.object.mine || t.object.kind==='timber' || t.object.kind==='hearth'));
    if (t) this.select(t.pickId, false);
  }
  select(id: number, move = true): boolean {
    const target = this.targets.find((t) => t.pickId === id);
    if (!target) return false;
    const gather = !!target.object.mine || target.object.kind === 'timber';
    const harvest = gather || target.object.kind === 'hearth';
    if (move && harvest && this.selected === target.object &&
        (this.whenArrived || this.pending || this.state?.objectId === target.object.id)) return true;
    this.close();
    this.selected = target.object;
    this.selectedAt = performance.now();
    this.forgeEligible = false;
    this.prompt.hidden = false;
    this.title.textContent = target.object.name;
    this.hint.textContent = '';
    this.lastUi = 0;
    this.action.hidden = this.ignite.hidden = this.split.hidden = this.progress.hidden = true;
    this.prompt.className = harvest ? 'world-interaction harvest' : 'world-interaction';
    if (move) this.approach(target.object, gather ? 'interact' : undefined);
    return true;
  }
  private approach(object: WorldObject, job?: Approach['job']): void {
    const { at } = object;
    this.lastUi = 0;
    if (job) this.whenArrived = { job, since: performance.now() };
    // 已到位时不再排一次原地寻路。仅本地到位时，重新选择仍能校正落点。
    if ((job || object.kind === 'hearth') && this.local.atWorkStance(at)) return;
    if (!this.move(at.x, at.z)) {
      this.close();
      this.notify(NAVIGATION_PROBLEMS.rejected);
    }
  }
  private activate(job?:CampAction): void {
    if (!this.selected || (job && this.selected.kind!=='hearth')) return;
    if (this.selected.kind === 'forge') {
      if (this.forgeEligible) this.showForge();
      return;
    }
    if (this.pending || this.state || this.whenArrived) return;
    if (this.selected.mine || this.selected.kind === 'timber' || job === 'split') {
      this.approach(this.selected, job === 'split' ? 'split' : 'interact');
      return;
    }
    // 绘制按钮后、点击前也可能收到新快照。手动操作不排队，避免稍后自动扣料。
    const button = job === 'light' ? this.ignite : this.action;
    if (button.hidden || button.disabled || !this.local.atInteractionStance(this.selected.at, this.selectedAt)) return;
    this.submit(this.selected, job);
  }
  private submit(object: WorldObject, job?: CampAction): void {
    this.lastUi = 0;
    this.pending = true;
    this.pendingAt = performance.now();
    if (job) this.send({t:'campAction',id:object.id,action:job,requestId:++this.requestId});
    else this.send({ t: 'interact', id: object.id });
  }
  private advanceApproach(object: WorldObject, distance: number, moving: boolean, frame: number): void {
    const order = this.whenArrived;
    if (!order) return;
    if (moving) {
      order.stoppedAt = undefined;
      return;
    }
    if (distance > CLIENT_WORK_STANCE_RANGE) {
      this.close();
      this.notify(NAVIGATION_PROBLEMS.interrupted);
      return;
    }
    order.stoppedAt ??= frame;
    if (frame - order.stoppedAt >= STAND_CONFIRM_TIMEOUT_MS) {
      this.close();
      this.notify(NAVIGATION_PROBLEMS.interrupted);
      return;
    }
    if (!this.local.atWorkStance(object.at, order.since)) return;
    this.whenArrived = null;
    if (this.pending || this.state) return;
    // 途中可能有人抢先开采。劈柴使用木墩，营火燃烧与否不影响操作。
    const node = this.states.get(object.id);
    if (order.job === 'split') this.submit(object, 'split');
    else if ((!node || node.phase === 'ready') && (!object.mine || !MINES[object.mine].steel || this.pickaxe === 'steel')) {
      this.submit(object);
    }
  }
  /** 选敌或受击时，普通操作条和待发采集都要让路。已提交的请求、读条和结算仍等服务器通知。 */
  cancelApproach(): void {
    if (this.whenArrived || (this.selected && (!this.arrived || !this.busy))) this.close();
  }
  close(): void {
    this.forgePanel.hide();
    this.prompt.hidden = true;
    this.hud.setExternalPanel(false);
    this.hud.clearForgeReturn();
    this.returningFromBag = false;
    this.forgeEligible = false;
    this.whenArrived = null;
    this.selected = null;
    this.arrived = false;
  }
  closeForge(): void {
    if (this.selected?.kind === 'forge') this.close();
  }
  private showForge(): void {
    this.hud.closePanels();
    this.hud.clearForgeReturn();
    this.returningFromBag = false;
    this.prompt.hidden = true;
    this.notice.hidden = true;
    this.noticeUntil = 0;
    this.hud.setExternalPanel(true);
    this.forgePanel.show(this.hud.characterClass);
  }
  private syncForge(): void {
    this.forgePanel.activity(this.forgePhase, !!this.smithPending || this.runePending || !!this.state || !this.forgeEligible);
    this.forgePanel.runes(this.pouch, this.offer, this.runePending);
  }
  private smith(action: SmithAction): void {
    if (!this.selected || !this.forgeEligible || this.smithPending || this.attempt || this.pending || this.state || this.runePending) return;
    this.smithPending = ++this.requestId;
    this.send({ t: 'smith', id: this.selected.id, requestId: this.requestId, ...action });
    this.syncForge();
  }
  smithResult(requestId: number, ok: boolean, text: string): void {
    if (requestId !== this.smithPending) return;
    this.smithPending = undefined;
    this.forgePanel.smith.feedback(text, ok);
    if (!this.forgePanel.open) this.notify(text);
    if (ok && this.selected?.kind === 'forge') {
      this.cue('forge', this.selected); this.effects.forge(this.selected);
    }
    this.syncForge();
  }
  private enhance(index: number, item: ItemId, target: number, mode: 'ingot' | 'gold' = 'gold'): void {
    if (!this.selected || this.selected.kind !== 'forge' || !this.forgeEligible || this.pending || this.smithPending || this.attempt || this.state) return;
    if (!canEquipClass(this.hud.characterClass, item)) {
      this.forgePanel.feedback(ENHANCE_ERRORS.item, false);
      return;
    }
    const result = prepareEnhance(this.bag, index, item, target, () => .5, mode);
    if (typeof result === 'string') {
      this.forgePanel.feedback(ENHANCE_ERRORS[result], false);
      return;
    }
    if (!enhanceCost(item, target)) return;
    const requestId = ++this.requestId;
    this.attempt = { index, item, target, requestId, object: this.selected };
    this.forgePhase = 'confirming';
    this.pending = true;
    this.pendingAt = performance.now();
    this.syncForge();
    this.send({ t: 'enhance', id: this.selected.id, index, item, target, mode, requestId,
      ...(this.bag.slots[index]?.gem && { gem: this.bag.slots[index]!.gem }) });
  }
  /** 已确认的强化结果；金币与背包由同一笔事务提交后发布。 */
  enhanceResult(result: { from: number; to: number; success: boolean; downgraded: boolean; requestId: number }): void {
    if (!this.attempt || result.requestId !== this.attempt.requestId) return;
    const { object, item } = this.attempt;
    this.attempt = null;
    this.forgePhase = 'idle';
    this.pending = false;
    const name = ITEMS[item].name;
    if (result.success) {
      this.cue('forge', object);
      this.effects.forge(object);
      this.forgePanel.feedback(`强化成功：${name} 提升到 +${result.to}。`, true);
      if (!this.forgePanel.open) this.notify(`强化成功：${name} +${result.to}`, item);
    } else if (result.downgraded) {
      this.cue('forgeDown', object);
      this.forgePanel.feedback(`强化失败：${name} 降到 +${result.to}，装备没有破碎。`, false);
    } else {
      this.cue('forgeHold', object);
      this.forgePanel.feedback(`强化失败：${name} 保持 +${result.to}，装备没有破碎。`, false);
    }
    this.syncForge();
  }
  enhanceError(reason: keyof typeof ENHANCE_ERRORS, requestId: number): void {
    if (!this.attempt || requestId !== this.attempt.requestId) return;
    this.attempt = null;
    this.forgePhase = 'idle';
    this.pending = false;
    this.forgePanel.feedback(ENHANCE_ERRORS[reason], false);
    this.syncForge();
  }
  /** 刻符文：服务器决定扣费与候选，材料落库确认后才把候选发过来。 */
  private rollRunes(recipe: string): void {
    if (!this.selected || this.selected.kind !== 'forge' || !this.forgeEligible || this.pending || this.smithPending || this.attempt || this.state || this.runePending) return;
    this.runePending = true;
    this.runePendingAt = performance.now();
    this.syncForge();
    this.send({ t: 'runeRoll', id: this.selected.id, recipe });
  }
  /** 三选一：选中的候选存进符文袋，其余作废。 */
  private chooseRune(offerId: number, pick: number): void {
    if (this.runePending || !this.offer || this.offer.offerId !== offerId) return;
    this.runePending = true;
    this.runePendingAt = performance.now();
    this.syncForge();
    this.send({ t: 'runeChoose', offerId, pick });
  }
  /** 服务器确认的符文袋与候选；offerId 为 0 表示没有候选。 */
  runes(pouch: RunePouch): void {
    this.pouch = pouch;
    this.syncForge();
  }
  runeOffer(offerId: number, recipe: string, candidates: readonly Affix[]): void {
    this.runePending = false;
    this.offer = offerId > 0 && candidates.length ? { offerId, recipe, candidates } : null;
    const object = this.selected?.kind === 'forge' ? this.selected : undefined;
    // 声效和火花跟随已确认的候选，不跟随请求。
    if (this.offer && object) {
      this.cue('rune', object);
      this.effects.forge(object);
    }
    this.syncForge();
  }
  runeError(reason: RuneErrorReason): void {
    this.runePending = false;
    this.forgePanel.runeFeedback(RUNE_ERRORS[reason], false);
    this.syncForge();
  }
  systemNotice(text: string): void {
    const line = document.createElement('div');
    line.textContent = '系统公告 · ' + text;
    this.bulletin.append(line);
    this.bulletin.hidden = false;
    const timer = window.setTimeout(() => {
      line.remove();
      this.bulletin.hidden = !this.bulletin.childElementCount;
      this.bulletinTimers.delete(timer);
    }, 4000);
    this.bulletinTimers.add(timer);
  }
  notify(text: string, item?: import('@mmo/shared').ItemId): void {
    this.notice.replaceChildren();
    if (item) this.notice.append(itemIcon(item));
    this.notice.append(document.createTextNode(text));
    this.notice.hidden = false;
    this.noticeUntil = performance.now() + 5000;
  }
  inventory(bag: Bag, lostInPvp = false, equipment: Equipment = {}, enhances: EnhanceMap = {},
    weaponGem?: GemId, affixes: AffixMap = {}): boolean {
    if (lostInPvp && this.attempt) {
      this.attempt = null;
      this.forgePhase = 'idle';
      this.pending = false;
      this.forgePanel.feedback('PvP 战败，装备与强化等级已保留；请核对金币与补给。', false);
    }
    this.bag = bag;
    this.forgePanel.inventory(bag, equipment, enhances, weaponGem, affixes);
    this.syncForge();
    return false;
  }
  progression(level: number): void {
    this.forgePanel.progression(level, this.hud.militaryRank);
  }
  receive(state: InteractionState | null): void {
    if (state && state.objectId === this.selected?.id) this.lastUi = 0;
    if (state?.phase === 'opening' && this.state?.phase !== 'opening') {
      const object = this.targets.find((t) => t.object.id === state.objectId)?.object;
      if (object) this.cue('chestUnlock', object);
    }
    this.state = state;
    if (this.attempt) {
      if (state?.phase === 'settling' && state.objectId === this.attempt.object.id) this.forgePhase = 'settling';
    } else this.pending = false;
    this.syncForge();
  }
  error(reason: InteractionError): void {
    if (this.attempt) return;
    this.forgePhase = 'idle';
    this.pending = false;
    this.hint.textContent = ERRORS[reason];
    this.lastUi = performance.now() + 2500;
    this.forgePanel.feedback(ERRORS[reason], false);
    this.syncForge();
  }
  mines(states: ChestState[], pickaxe?: Pickaxe): void {
    if (pickaxe) this.forgePanel.smith.pickaxe = this.pickaxe = pickaxe;
    for (const state of states) {
      if (chestOpened(this.states.get(state.id),state)) {
        const t = this.targets.find(t => t.object.id === state.id);
        if (t?.seam && t.object.mine && t.marker.visible)
          this.fragments.hit(t.seam.point,t.object.mine,performance.now(),this.reduced,true);
      }
      this.states.set(state.id, state);
    }
  }
  forest(states: ChestState[]):void {
    for (const state of states) {
      const previous=this.states.get(state.id);
      const t=this.targets.find(t=>t.object.id===state.id);
      if (!t) continue;
      this.states.set(state.id,state);
      if (t.object.kind==='hearth') {
        if (state.phase==='cooldown') this.burning.add(state.id);
        else this.burning.delete(state.id);
      }
      if (!chestOpened(previous,state) || !t.marker.visible || document.hidden) continue;
      if (t.object.kind==='timber') {
        const time=performance.now();
        t.tree?.fell(time);
        this.fragments.hit(woodContact(t.object),'wood',time,this.reduced,true);
        this.cue('treeFall',t.object);
      } else if (t.object.kind==='hearth') this.cue('campfire',t.object);
    }
  }

  chests(states: ChestState[]): void {
    for (const s of states) {
      const previous = this.states.get(s.id);
      const t = this.targets.find((t) => t.object.id === s.id);
      if (chestOpened(previous, s)) {
        if (t) this.cue('chestOpen', t.object);
        if (this.state?.objectId === s.id) this.notify('宝箱已开启！奖励在脚边，前 30 秒仅你可拾取。');
      }
      this.states.set(s.id, s);
      if (t) this.animate(t, !previous);
    }
  }
  private animate(t: Target, instant = false): void {
    const phase = this.states.get(t.object.id)?.phase ?? 'ready';
    if (!t.mixer || !t.clips || (!instant && phase === t.phase)) return;
    const open = phase === 'cooldown';
    // 读条和结算仍保持关闭；重复播放 Close 会从开盖姿势开始，造成闪动。
    if (!instant && t.phase !== undefined && (t.phase === 'cooldown') === open) {
      t.phase = phase;
      return;
    }
    const suffix = instant ? (open ? 'Opened' : 'Closed') : open ? 'Open' : 'Close';
    const clip = t.clips.find((c) => c.name === t.object.model + ':' + suffix);
    if (!clip) return;
    t.mixer.stopAllAction();
    const action = t.mixer.clipAction(clip);
    action.setLoop(THREE.LoopOnce, 1);
    action.clampWhenFinished = true;
    action.reset().play();
    t.action = action;
    if (instant) {
      action.time = clip.duration;
      t.mixer.update(0);
    }
    t.phase = phase;
  }
  update(
    x: number,
    z: number,
    now: number,
    dt: number,
    dead: boolean,
    faction: Faction | undefined,
    reduced: boolean, moving = false, lamps = 0,
  ): void {
    const island = this.map?.expansion?.riverSpans && riverBank(this.map, x, z) === 'island';
    if (island && !this.onIsle) this.notify('铁心洲 · 阵营争夺区域');
    this.onIsle = !!island;
    const frame = performance.now();
    this.reduced = reduced;
    this.fragments.update(frame,reduced);
    this.effects.update(x,z,dt,reduced,this.burning,lamps);
    if (frame >= this.noticeUntil && !this.notice.hidden) this.notice.hidden = true;
    for (const t of this.targets) {
      const distance = Math.hypot(t.object.x - x, t.object.z - z);
      const near = distance < 48;
      // 远处同样可见箱盖。仅名称和点选限距，开合完成后无需再推进混合器。
      t.marker.visible = near;
      if (t.object.mine || t.tree || t.block) t.marker.element.style.visibility = this.selected?.id === t.object.id ? 'hidden' : '';
      if (t.action?.isRunning()) t.mixer?.update(dt);
      const s = this.states.get(t.object.id);
      if (t.object.mine && s?.phase === 'cooldown' && s.until <= now) s.phase = 'ready';
      if (t.object.kind==='timber' || t.object.kind==='hearth') {
        const cut=t.object.kind==='timber', active=s?.phase==='cooldown' && s.until>now;
        t.tree?.update(frame,active,reduced);
        t.block?.update(frame,active);
        if (near) {
          const label=cut ? active ? '树桩 · '+mineTime(s.until-now) : s?.phase==='ready' ? t.object.name : '伐木中'
            : active ? '营火 · '+mineTime(s.until-now) : '营火 · 可劈柴';
          if (t.marker.element.textContent!==label) t.marker.element.textContent=label;
        }
        continue;
      }
      if (t.ore) t.ore.visible = s?.phase !== 'cooldown';
      t.seam?.update(frame,s?.phase === 'cooldown');
      if (!near) continue;
      const label = t.object.name +
        (s?.phase === 'cooldown' ? ' · ' + (t.object.mine ? mineTime(s.until - now) : Math.max(0, Math.ceil((s.until - now) / 1000)) + ' 秒') : '');
      if (t.marker.element.textContent !== label) t.marker.element.textContent = label;
    }
    if (this.pending && performance.now() - this.pendingAt > 8000) {
      if (this.attempt) {
        if (this.forgePhase === 'confirming') {
          this.forgePhase = 'uncertain';
          this.syncForge();
        }
      } else this.error('busy');
    }
    if (this.runePending && performance.now() - this.runePendingAt > 8000) {
      this.runePending = false;
      this.forgePanel.runeFeedback('等待时间较长，请核对符文袋和候选后再试。', false);
      this.syncForge();
    }
    const o = this.selected;
    if (!o) return;
    const distance = Math.hypot(o.at.x - x, o.at.z - z),
      near = distance <= CLIENT_INTERACTION_RANGE;
    // 初次接近时保留提示；到达后用服务端边界关闭，给位置校正留出余量。
    if (dead || (this.arrived && distance > INTERACTION_RANGE)) {
      this.close();
      return;
    }
    if (near) this.arrived = true;
    this.advanceApproach(o, distance, moving, frame);
    if (!this.selected) return;
    this.forgeEligible = near && o.kind === 'forge' && faction === o.faction;
    this.syncForge();
    if (!this.forgeEligible && o.kind === 'forge') {
      if (this.forgePanel.open) {
        this.forgePanel.hide();
        this.hud.setExternalPanel(false);
      }
      this.hud.clearForgeReturn();
      this.returningFromBag = false;
    }
    this.prompt.hidden = this.forgePanel.open || (this.returningFromBag && this.hud.panelOpen);
    const chest = this.states.get(o.id),
      working = this.state?.objectId === o.id;
    const stage = this.approachStage(o, near, moving);
    this.action.hidden=false;
    this.split.hidden=this.ignite.hidden=true;
    if (o.kind==='timber' || o.kind==='hearth') {
      this.forestPrompt(o, chest, working, stage, moving, now);
      return;
    }
    this.action.disabled =
      stage !== null ||
      (o.kind === 'forge' ? faction !== o.faction :
        this.pending || !!this.state || (!!o.mine && (moving || (!!chest && chest.phase !== 'ready') || (MINES[o.mine].steel && this.pickaxe !== 'steel'))) || (o.kind === 'chest' && (!chest || chest.phase !== 'ready')));
    this.action.textContent =
      o.mine ? '采矿（4 秒）' : o.kind === 'forge' ? '铁匠工坊' : o.kind === 'campfire' ? '休息' : '开启（3 秒）';
    this.progress.hidden = !working || (this.state?.phase !== 'opening' && this.state?.phase !== 'mining');
    if (!this.progress.hidden) this.progress.value = 1 - Math.max(0, this.state!.until - now) / (o.mine ? MINING_MS : 3000);
    if (performance.now() < this.lastUi) return;
    this.hint.textContent = stage
      ? this.approachHint(stage, distance)
      : working
        ? this.state!.phase === 'settling'
          ? '正在结算…'
          : this.state!.phase === 'mining' ? '正在采矿，移动或受伤会中断'
          : this.state!.phase === 'resting'
            ? '正在休息，移动或受伤即结束'
            : '正在开启，移动或受伤会中断'
        : o.kind === 'forge'
          ? faction === o.faction
            ? '可冶炼、升级矿镐、强化武器或镶嵌宝石'
            : '仅己方铁匠提供服务'
          : o.mine ? chest?.phase === 'cooldown' ? '矿脉枯竭 · ' + mineTime(chest.until - now) + ' 后刷新'
            : chest && chest.phase !== 'ready' ? '已有玩家正在采集'
            : MINES[o.mine].steel && this.pickaxe !== 'steel' ? ERRORS.pickaxe
            : mineHint(MINES[o.mine])
          : o.kind === 'campfire'
            ? '脱战 6 秒后可休息，每秒回复 2% 生命及装备加成；此处不是安全区'
            : chest?.phase === 'cooldown'
              ? `宝箱将在 ${Math.max(0, Math.ceil((chest.until - now) / 1000))} 秒后刷新`
              : chest?.phase === 'opening' || chest?.phase === 'settling'
                ? '其他玩家正在开启或结算'
                : `${CHESTS[o.chest!].key ? '消耗 ' + ITEMS[CHESTS[o.chest!].key!].name + ' ×1' : '免费开启'}；奖励落地保护 30 秒，120 秒消失。满包请及时整理。`;
  }
  private approachStage(object: WorldObject, near: boolean, moving: boolean): ApproachStage | null {
    if (this.whenArrived) return this.whenArrived.stoppedAt === undefined ? 'walking' : 'confirming';
    if (!near) return 'walking';
    if (this.pending || this.state?.objectId === object.id) return null;
    if (object.kind !== 'hearth' && object.kind !== 'campfire' && object.kind !== 'chest') return null;
    if (moving) return 'walking';
    return this.local.atInteractionStance(object.at, this.selectedAt) ? null : 'confirming';
  }
  private approachHint(stage: ApproachStage, distance?: number): string {
    if (stage === 'confirming') return '正在确认站位…';
    return distance === undefined ? '正在前往操作点…' : `正在前往操作点 · ${Math.ceil(distance)} 米`;
  }
  private forestPrompt(o: WorldObject, node: ChestState | undefined, working: boolean, stage: ApproachStage | null, moving: boolean, now: number) {
    const active=node?.phase==='cooldown' && node.until>now;
    const busy=stage !== null || moving || this.pending || !!this.state;
    let text:string;
    if (o.kind==='hearth') {
      const {wood_log=0,firewood=0}=bagTotals(this.bag);
      this.action.hidden=!active;
      this.action.disabled=busy || !active;
      this.action.textContent='休息';
      this.split.hidden=false;
      this.split.disabled=busy || !wood_log;
      this.ignite.hidden=active;
      this.ignite.disabled=busy || !firewood || node?.phase!=='ready';
      text = active ? '剩余 '+mineTime(node.until-now)+' · 双方可休息，每秒回复 2% 生命及装备加成。'
        : '原木 ×1 可劈成木柴 ×2，点火持续 10 分钟。';
      text += ' 持有原木 '+wood_log+'，木柴 '+firewood+'。';
    } else {
      this.action.disabled=busy || node?.phase!=='ready';
      this.action.textContent='伐木（4 秒）';
      text = active ? '树桩 · '+mineTime(node.until-now)+' 后长成' : node?.phase==='ready'
        ? '自带青铜伐木斧，获得原木 ×1。双方共享，10 分钟后长成。' : '已有玩家在伐木';
    }
    this.progress.hidden=!working || (this.state?.phase!=='chopping' && this.state?.phase!=='splitting');
    if (!this.progress.hidden) this.progress.value=1-Math.max(0,this.state!.until-now)/MINING_MS;
    if (performance.now()<this.lastUi) return;
    if (stage) text=this.approachHint(stage);
    if (working) {
      switch (this.state!.phase) {
        case 'resting': text='正在休息，火焰熄灭、移动或受伤即结束'; break;
        case 'settling': text='正在结算…'; break;
        case 'chopping': text='正在伐木，移动或受伤会中断'; break;
        case 'splitting': text='正在劈柴，移动或受伤会中断'; break;
      }
    }
    if (this.hint.textContent!==text) this.hint.textContent=text;
  }
  private releaseResources(): void {
    const geometry = new Set<THREE.BufferGeometry>(),
      materials = new Set<THREE.Material>(),
      textures = new Set<THREE.Texture>();
    for (const root of this.resources)
      root.traverse((o) => {
        if (o instanceof THREE.Mesh) {
          geometry.add(o.geometry);
          for (const m of Array.isArray(o.material) ? o.material : [o.material]) {
            materials.add(m);
            for (const value of Object.values(m))
              if (value instanceof THREE.Texture && value !== this.reflections.texture) textures.add(value);
          }
        }
      });
    for (const x of geometry) x.dispose();
    for (const x of materials) x.dispose();
    for (const x of textures) x.dispose();
    this.resources.length = 0;
  }
  dispose(): void {
    this.disposed = true;
    this.cancelPropFrame?.();
    this.close();
    this.effects.dispose();
    if (this.supplies) for (const pile of Object.values(this.supplies)) {
      pile.removeFromParent();
      pile.traverse(o => { if (o instanceof THREE.InstancedMesh) o.dispose(); });
    }
    this.sceneryBounds.clear();
    this.fragments.dispose();
    for (const timer of this.bulletinTimers) window.clearTimeout(timer);
    this.bulletin.remove();
    this.notice.remove();
    this.prompt.replaceChildren();
    this.panel.remove();
    for (const t of this.targets) {
      if (t.object.kind === 'chest') this.reflections.surfaces.programs?.cancel(t.root);
      t.tree?.dispose();
      t.mixer?.stopAllAction();
      const skeletons = new Set<THREE.Skeleton>();
      t.root.traverse((o) => {
        if (o instanceof THREE.SkinnedMesh) skeletons.add(o.skeleton);
      });
      for (const skeleton of skeletons) skeleton.dispose();
      t.root.removeFromParent();
    }
    for (const d of this.decorations) d.root.removeFromParent();
    this.clearBatches();
    this.releaseResources();
  }
}

function mineHint(config: typeof MINES[keyof typeof MINES]) {
  const extra = config.chance ? ' · 原石 ' + config.chance * 100 + '%' : ' · 阵营争夺';
  return (config.shared ? '全服共享' : '个人矿脉') + ' · ' + ITEMS[config.item].name + ' ×' + config.ore + extra;
}

function mineTime(ms: number): string {
  const seconds = Math.max(0, Math.ceil(ms / 1000));
  const minutes = Math.floor(seconds / 60);
  return (minutes ? minutes + ' 分 ' : '') + seconds % 60 + ' 秒';
}
