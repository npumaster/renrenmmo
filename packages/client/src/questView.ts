import * as THREE from 'three';
import { takeSceneModel, type SceneModels } from './entryModels';
import { WorldLabel } from './worldLabels';
import {
  ANCIENT_DRAGON, BOUNTY_OFFICER_NAME, bountyOfficerPosition, CLIENT_QUEST_INTERACTION_RANGE, CLIENT_WEEKLY_RANGE,
  contractBoardPosition, ELITE_MONSTER_COUNT, ITEMS, MAX_ACTIVE_CONTRACTS, mentorPosition, MONSTERS, patrolSites, SITE_NAMES,
  MILITARY_POINTS, STORY_CHAPTERS, STORY_CONTENT, storyClue, storyReady, placeStorySites,
  WEEKLY_CLEAR_EMBER, WEEKLY_CLEAR_MERIT, WEEKLY_DRAGON_STORY, WEEKLY_ERRORS, WEEKLY_FREE_REFRESHES,
  WEEKLY_REFRESH_COSTS, WEEKLY_SLOTS, WEEKLY_UNLOCK_LEVEL, WEEKLY_UNLOCK_STORY,
} from '@mmo/shared';
import type {
  ContractOffer, Faction, GameMap, Pathfinder, Point, QuestSnapshot, StoryRequest, StorySite,
  WeeklyErrorReason, WeeklyOffer, WeeklyProgress,
} from '@mmo/shared';
import type { Hud } from './hud';
import { EntityView } from './entities';
import type { CharacterAssets } from './entities';
import type { ItemAssets } from './drops';
import type { WorldReflections } from './daylight';
import { loadItemModel } from './drops';
import { uiText, updateText } from './ui';
import { StoryDialog } from './storyDialog';
import { NAVIGATION_PROBLEMS, QuestNavigation } from './questNavigation';
import type { NavigationProblem } from './questNavigation';

export interface QuestLandmark extends Point {
  pickId: number;
  kind: 'mentor' | 'board' | 'officer' | 'clue';
  mesh: THREE.Object3D;
  site?: StorySite;
}

type QuestMessage = StoryRequest
  | { t: 'contract'; action: 'accept' | 'abandon' | 'turnIn'; offerId: number }
  | { t: 'weekly'; action: 'accept' | 'abandon' | 'turnIn'; offerId: number }
  | { t: 'weeklyRefresh' };

const DIRECTIONS = ['北', '东北', '东', '东南', '南', '西南', '西', '西北'];
const COLLAPSED_KEY = 'mmo25d.questCollapsed';
const DIFFICULTY = { easy: '简易', normal: '标准', hard: '艰险' } as const;
const TIER_NAMES = { 1: 'Ⅰ', 2: 'Ⅱ', 3: 'Ⅲ' } as const;

function distance(a: Point, x: number, z: number): number {
  return Math.hypot(a.x - x, a.z - z);
}

function heading(point: Point, x: number, z: number): string {
  const sector = Math.round(Math.atan2(point.x - x, z - point.z) / (Math.PI / 4));
  return DIRECTIONS[(sector + 8) % 8]!;
}

function offerTitle(offer: ContractOffer): string {
  if (offer.kind === 'hunt') return `讨伐 ${offer.minLevel ? `${offer.minLevel} 级以上` : ''}${MONSTERS[offer.target!].name}`;
  if (offer.kind === 'patrol') return `巡查 ${offer.sites!.map((site) => SITE_NAMES[site]).join('、')}`;
  return `筹集 ${ITEMS[offer.item!].name}`;
}

function monsterName(kind: keyof typeof MONSTERS | 'ancientDragon'): string {
  return kind === 'ancientDragon' ? ANCIENT_DRAGON.name : MONSTERS[kind].name;
}

function weeklyTitle(offer: WeeklyOffer): string {
  switch (offer.kind) {
    case 'hunt': return `讨伐 ${MONSTERS[offer.target!].name} ${offer.required} 只`;
    case 'patrol': return `巡查 ${offer.sites!.map((site) => SITE_NAMES[site]).join('、')}`;
    case 'chest': return `开启宝箱 ${offer.required} 口`;
    case 'skill': return `施展战技或法术 ${offer.required} 次`;
    case 'collect': return `拾取非金币战利品 ${offer.required} 件`;
    case 'supply': return `征集 ${ITEMS[offer.item!].name} ${offer.required} 个`;
    case 'contract': return `交付委托 ${offer.required} 份`;
    case 'elite': return `讨伐精锐 ${offer.required} 只`;
    case 'expedition': return `交付封印物资 ${offer.required} 次`;
    case 'dragon': return `击败${ANCIENT_DRAGON.name} ${offer.required} 次`;
  }
}

function weeklyDetail(offer: WeeklyOffer): string {
  if (offer.kind === 'dragon') return '团队悬赏，耗时取决于队伍；贡献奖励确认后计入进度。';
  if (offer.kind === 'supply') return '按背包里的数量判定，交付时扣除。';
  if (offer.kind === 'elite') return `需要 ${offer.minLevel} 级。全图共 ${ELITE_MONSTER_COUNT} 只精锐。`;
  if (offer.kind === 'expedition') return `需要 ${offer.minLevel} 级；在导师处交付封印物资。`;
  if (offer.kind === 'contract') return '在告示牌完成并交付任意委托。';
  if (offer.kind === 'chest') return '补给箱、铁锁箱、珍藏箱都算，钥匙自备。';
  return '';
}

function weeklyRewardText(offer: WeeklyOffer): string {
  return `+${offer.xp} 经验 · +${offer.gold} 金 · +${offer.sigils} 徽记 · +${offer.merit} 功勋` +
    (offer.ember > 0 ? ` · +${offer.ember} 龙心余烬` : '');
}

/** 正式告示牌模型与现有角色模型组成的任务交互层；所有任务结果仍由服务端判定。 */
export class QuestView {
  readonly landmarks: QuestLandmark[];
  readonly dialog: StoryDialog;
  private readonly group = new THREE.Group();
  private readonly mentor: EntityView;
  private readonly officer: EntityView;
  private readonly board = new THREE.Group();
  private readonly mentorPoint: Point;
  private readonly boardPoint: Point;
  private readonly officerPoint: Point;
  private readonly sites: ReturnType<typeof patrolSites>;
  private readonly title = document.createElement('strong');
  private readonly toggle = document.createElement('button');
  private readonly toggleLabel = document.createElement('span');
  private readonly content = document.createElement('div');
  private readonly story = document.createElement('div');
  private readonly storyButton = document.createElement('button');
  private readonly inspectButton = document.createElement('button');
  private readonly reviewButton = document.createElement('button');
  private readonly clueDetails = document.createElement('details');
  private readonly clueText = document.createElement('p');
  private readonly weekly = document.createElement('div');
  private readonly weeklyNotice = document.createElement('p');
  /** 未接悬赏的板面；只在悬赏官身边展开。 */
  private weeklyBoard: HTMLElement | null = null;
  /** 日志里有没有自己的条目：已接的、上周遗留的或已交付标记。 */
  private weeklyMine = false;
  private readonly active = document.createElement('div');
  private readonly offers = document.createElement('div');
  private readonly hint = document.createElement('p');
  private readonly navigationNotice = document.createElement('p');
  private readonly navigation: QuestNavigation;
  private state: QuestSnapshot | null = null;
  private nearMentor = false;
  private nearBoard = false;
  private nearOfficer = false;
  private disposed = false;
  private mineVisit?: { object: import('@mmo/shared').WorldObject; arrived: () => void };
  navigateMine(object: import('@mmo/shared').WorldObject, arrived: () => void): void {
    this.interrupt();
    const result = this.navigation.start({ x: this.x, z: this.z }, object.at, this.move);
    if (result === 'moving') this.mineVisit = { object, arrived };
    else this.navigationFailed(result);
  }
  private pendingVisit: QuestLandmark | null = null;
  private x = 0;
  private z = 0;
  private moving = false;

  constructor(
    map: GameMap,
    faction: Faction,
    private readonly hud: Hud,
    scene: THREE.Scene,
    assets: CharacterAssets,
    items: ItemAssets,
    reflections: WorldReflections | undefined,
    private readonly send: (message: QuestMessage) => void,
    private readonly pathfinder: Pick<Pathfinder, 'findPath' | 'lineOfSight'>,
    private readonly move: (x: number, z: number) => boolean,
    interact: () => void,
    private readonly level: () => number,
    models?: SceneModels,
  ) {
    this.navigation = new QuestNavigation(pathfinder, map);
    this.mentorPoint = mentorPosition(map.size, faction);
    this.boardPoint = contractBoardPosition(map.size, faction);
    this.officerPoint = bountyOfficerPosition(map.size, faction);
    this.sites = patrolSites(map);
    this.mentor = new EntityView({ id: -20, kind: 'npc', name: '战团导师', hp: 1, maxHp: 1 }, false, assets, items, reflections);
    this.mentor.place(this.mentorPoint.x, this.mentorPoint.z);
    this.mentor.turnTo(this.boardPoint.x, this.boardPoint.z);
    this.group.add(this.mentor.root);
    this.officer = new EntityView({ id: -23, kind: 'npc', name: BOUNTY_OFFICER_NAME, hp: 1, maxHp: 1 }, false, assets, items, reflections);
    this.officer.place(this.officerPoint.x, this.officerPoint.z);
    this.officer.turnTo(this.boardPoint.x, this.boardPoint.z);
    this.group.add(this.officer.root);

    this.board.position.set(this.boardPoint.x, 0, this.boardPoint.z);
    const labelElement = document.createElement('span');
    labelElement.className = 'landmark-sign quest-landmark';
    labelElement.textContent = '冒险者告示牌';
    const label = new WorldLabel(labelElement);
    label.position.y = 2.2;
    this.board.add(label);
    this.group.add(this.board);
    scene.add(this.group);
    this.landmarks = [
      { ...this.mentorPoint, pickId: -20, kind: 'mentor', mesh: this.mentor.root },
      { ...this.boardPoint, pickId: -21, kind: 'board', mesh: this.board },
      { ...this.officerPoint, pickId: -23, kind: 'officer', mesh: this.officer.root },
    ];
    this.dialog = new StoryDialog(hud, faction, send, request => {
      if (request.t === 'storyInspect') interact();
      else this.mentor.say(request.t === 'storyAccept' ? '留意线索，平安归来。' : '这份发现会帮助我们守护家园。');
    });
    for (const site of (map.sites?.story ?? placeStorySites(map)).filter(s => s.faction === faction)) {
      const root = new THREE.Group(); root.position.set(site.x, 0, site.z); root.visible = false;
      const clue = storyClue(site.clue === 'patrol' ? 0 : 1)!;
      const label2 = document.createElement('span'); label2.className = 'landmark-sign story-landmark'; label2.textContent = clue.name;
      const text = new WorldLabel(label2); text.position.y = 1.1; root.add(text);
      this.group.add(root);
      this.landmarks.push({ ...site, site, pickId: -22 - this.landmarks.length, kind: 'clue', mesh: root });
      const load = async (item: typeof clue.model, height: number, dx = 0) => {
        const asset = await loadItemModel(items, item);
        if (this.disposed || !asset) return;
        const model = asset.source.clone(true), box = new THREE.Box3().setFromObject(model), size = box.getSize(new THREE.Vector3());
        if (size.y > 0) model.scale.multiplyScalar(height / size.y);
        box.setFromObject(model);
        model.position.set(dx - (box.min.x + box.max.x) / 2, -box.min.y, -(box.min.z + box.max.z) / 2);
        model.traverse(child => { if (child instanceof THREE.Mesh) { child.castShadow = true; child.receiveShadow = true; } });
        reflections?.lightItem(model); root.add(model);
      };
      void load(clue.model, site.clue === 'water' ? .55 : .3);
      if (site.clue === 'water') void load('bottle', .3, .5);
    }

    void takeSceneModel('quest_contract_stand.glb', models).then((gltf) => {
      if (this.disposed) return;
      gltf.scene.traverse((child) => {
        const mesh = child as THREE.Mesh;
        if (!mesh.isMesh) return;
        mesh.castShadow = true;
        mesh.receiveShadow = true;
        reflections?.lightItem(mesh);
      });
      this.board.add(gltf.scene);
    }).catch((error: unknown) => console.warn('载入任务告示牌素材失败', error));

    this.title.textContent = '冒险日志';
    this.toggle.type = 'button';
    this.toggle.className = 'quest-toggle';
    this.toggle.setAttribute('aria-controls', 'quest-content');
    this.toggle.append(this.title, this.toggleLabel);
    this.toggle.onclick = () => {
      this.setCollapsed(!this.content.hidden);
      try { localStorage.setItem(COLLAPSED_KEY, this.content.hidden ? '1' : '0'); }
      catch { /* 浏览器禁用存储时，本次游戏仍可折叠。 */ }
    };
    this.content.id = 'quest-content';
    this.content.className = 'quest-content';
    this.story.className = 'quest-story';
    this.storyButton.type = 'button';
    this.storyButton.className = 'quest-story-action';
    this.storyButton.textContent = '与导师交谈';
    this.storyButton.onclick = () => this.select(-20);
    this.inspectButton.type = this.reviewButton.type = 'button';
    this.inspectButton.textContent = '前往调查';
    this.inspectButton.onclick = () => {
      const clue = this.state && storyClue(this.state.storyChapter);
      if (!clue) return;
      const site = this.landmarks.find(s => s.site?.clue === clue?.id);
      if (site) this.select(site.pickId);
    };
    this.reviewButton.textContent = '剧情回顾'; this.reviewButton.onclick = () => this.dialog.show('review');
    const storyActions = document.createElement('div'); storyActions.className = 'quest-story-actions';
    storyActions.append(this.storyButton, this.inspectButton, this.reviewButton);
    this.navigationNotice.className = 'quest-navigation-notice';
    this.navigationNotice.setAttribute('role', 'status'); this.navigationNotice.hidden = true;
    this.clueDetails.className = 'quest-clue';
    const clueSummary = document.createElement('summary'); clueSummary.textContent = '已发现线索';
    this.clueDetails.append(clueSummary, this.clueText);
    this.weekly.className = 'quest-weekly';
    this.weeklyNotice.className = 'quest-weekly-notice';
    this.weeklyNotice.setAttribute('role', 'status'); this.weeklyNotice.hidden = true;
    this.active.className = 'quest-active';
    this.offers.className = 'quest-offers';
    this.hint.className = 'quest-instruction';
    const offerDetails = document.createElement('details');
    const summary = document.createElement('summary');
    summary.textContent = '冒险者委托';
    offerDetails.append(summary, this.offers);
    this.content.append(this.story, storyActions, this.navigationNotice, this.clueDetails,
      this.weekly, this.weeklyNotice, this.active, offerDetails, this.hint);
    this.hud.quest.replaceChildren(this.toggle, this.content);
    let collapsed = false;
    try { collapsed = localStorage.getItem(COLLAPSED_KEY) === '1'; }
    catch { /* 没有本机偏好时默认展开。 */ }
    this.setCollapsed(collapsed);
    this.hud.quest.hidden = false;
    this.render();
  }

  mountActivity(element: HTMLElement): void { this.content.insertBefore(element, this.hint); }

  setState(state: QuestSnapshot): void {
    this.state = state;
    this.dialog.setState(state);
    this.render();
  }

  /** 服务端拒绝悬赏操作时给出原因；不改变任何任务状态。 */
  weeklyError(reason: WeeklyErrorReason): void {
    this.weeklyNotice.textContent = WEEKLY_ERRORS[reason];
    this.weeklyNotice.hidden = false;
    this.setCollapsed(false);
    // 手机横屏的日志较矮，提示可能在首屏下缘，失败原因必须完整可见。
    this.weeklyNotice.scrollIntoView({ block: 'nearest', inline: 'nearest' });
  }

  get busy(): boolean { return !!this.mineVisit || this.pendingVisit !== null || this.dialog.open; }

  /** 导航仍走普通移动，到达后才打开对话，不在移动途中提交任务。 */
  select(id: number): boolean {
    const site = this.landmarks.find(s => s.pickId === id);
    if (!site) return false;
    this.interrupt();
    const result = this.navigation.start({ x: this.x, z: this.z }, site, this.move);
    if (result === 'moving') this.pendingVisit = site;
    else this.navigationFailed(result);
    return true;
  }

  interrupt(): void {
    this.mineVisit = undefined; this.pendingVisit = null; this.navigation.clear(); this.dialog.close();
    this.navigationNotice.hidden = true; this.navigationNotice.textContent = '';
  }

  private canReach(x: number, z: number, point: Point): boolean {
    return this.pathfinder.lineOfSight(x, z, point.x, point.z);
  }

  private navigationFailed(problem: NavigationProblem): void {
    this.mineVisit = undefined; this.pendingVisit = null; this.navigation.clear();
    this.navigationNotice.textContent = NAVIGATION_PROBLEMS[problem];
    this.navigationNotice.hidden = false;
    this.setCollapsed(false);
    // 手机横屏的日志较矮，提示可能在首屏下缘，失败原因必须完整可见。
    this.navigationNotice.scrollIntoView({ block: 'nearest', inline: 'nearest' });
  }

  private setCollapsed(collapsed: boolean): void {
    this.content.hidden = collapsed;
    this.toggle.setAttribute('aria-expanded', String(!collapsed));
    this.toggle.setAttribute('aria-label', `${collapsed ? '展开' : '收起'}冒险日志`);
    this.toggleLabel.textContent = collapsed ? '展开' : '收起';
    // 收起长列表后回到标题，避免再次展开时按钮停在可视区外。
    this.hud.quest.scrollTop = 0;
  }

  update(x: number, z: number, _now: number, dead: boolean, dt: number, moving = false): void {
    const { nearMentor, nearBoard, nearOfficer, moving: wasMoving } = this;
    this.x = x; this.z = z; this.moving = moving;
    this.mentor.update(dt);
    this.officer.update(dt);
    this.nearMentor = !dead && distance(this.mentorPoint, x, z) <= CLIENT_QUEST_INTERACTION_RANGE &&
      this.canReach(x, z, this.mentorPoint);
    this.nearBoard = !dead && distance(this.boardPoint, x, z) <= CLIENT_QUEST_INTERACTION_RANGE &&
      this.canReach(x, z, this.boardPoint);
    this.nearOfficer = !dead && distance(this.officerPoint, x, z) <= CLIENT_WEEKLY_RANGE &&
      this.canReach(x, z, this.officerPoint);
    if (dead) this.interrupt();
    else if (this.dialog.open && this.dialog.field) {
      const anchor = this.dialog.anchor ?? this.mentorPoint;
      if (moving || distance(anchor, x, z) > CLIENT_QUEST_INTERACTION_RANGE || !this.canReach(x, z, anchor)) this.interrupt();
    }
    if (this.mineVisit && !dead) {
      const result = this.navigation.update({ x, z }, moving, this.move);
      if (result === 'arrived') {
        const { object, arrived } = this.mineVisit;
        this.mineVisit = undefined;
        if (distance(object.at,x,z) > CLIENT_QUEST_INTERACTION_RANGE || !this.canReach(x,z,object.at)) this.navigationFailed('unreachable');
        else arrived();
      } else if (result !== 'moving' && result !== 'idle') this.navigationFailed(result);
    }
    const visit = this.pendingVisit;
    if (visit && !dead) {
      const result = this.navigation.update({ x, z }, moving, this.move);
      if (result === 'arrived') {
        this.pendingVisit = null;
        if (distance(visit, x, z) > CLIENT_QUEST_INTERACTION_RANGE || !this.canReach(x, z, visit)) this.navigationFailed('unreachable');
        else if (visit.kind === 'mentor') {
          this.dialog.show(this.state && this.state.storyChapter >= STORY_CHAPTERS.length ? 'review' : 'mentor');
          this.mentor.say('说说你的发现吧。');
        }
        else if (visit.kind === 'clue') this.dialog.show('clue', visit.site);
        else if (visit.kind === 'officer') this.setCollapsed(false);
        else { this.setCollapsed(false); this.offers.closest('details')!.open = true; }
      }
      else if (result !== 'moving' && result !== 'idle') this.navigationFailed(result);
    }
    // 新的任务快照已在 render 中刷新按钮。沿途只在交互条件变化时重算。
    if (nearMentor !== this.nearMentor || nearBoard !== this.nearBoard ||
        nearOfficer !== this.nearOfficer || wasMoving !== moving) this.renderActions();
    const next = this.mineVisit ? `正在前往${this.mineVisit.object.name} · ${Math.ceil(distance(this.mineVisit.object.at,x,z))} 米` : this.pendingVisit ? `正在前往${this.pendingVisit.kind === 'mentor' ? '导师' : this.pendingVisit.kind === 'board' ? '告示牌' : this.pendingVisit.kind === 'officer' ? '悬赏官' : '调查点'} · ` +
      `${Math.ceil(distance(this.pendingVisit, x, z))} 米 · 点地面可取消` :
      this.nearMentor ? '导师就在身边' : this.nearBoard ? '可在告示牌管理委托' : this.nearOfficer ? '可在悬赏官处管理本周悬赏' :
      `导师 ${heading(this.mentorPoint, x, z)} ${Math.ceil(distance(this.mentorPoint, x, z))} 米 · ` +
      `告示牌 ${heading(this.boardPoint, x, z)} ${Math.ceil(distance(this.boardPoint, x, z))} 米 · ` +
      `悬赏官 ${heading(this.officerPoint, x, z)} ${Math.ceil(distance(this.officerPoint, x, z))} 米`;
    updateText(this.hint, next);
  }

  private render(): void {
    const state = this.state;
    if (!state) {
      this.story.textContent = '正在读取主线任务…';
      this.storyButton.hidden = true;
      this.inspectButton.hidden = this.reviewButton.hidden = this.clueDetails.hidden = true;
      this.weekly.replaceChildren();
      this.weeklyBoard = null; this.weeklyMine = false; this.weekly.hidden = true;
      this.active.replaceChildren();
      this.offers.replaceChildren();
      return;
    }
    const chapter = STORY_CHAPTERS[state.storyChapter];
    const clue = storyClue(state.storyChapter);
    if (chapter) {
      const title = `第 ${state.storyChapter + 1} 章 · ${STORY_CONTENT[state.storyChapter].title}`;
      let progress = `\n击败 ${monsterName(chapter.target)} ${state.storyCount}/${chapter.count}`;
      if (clue) progress += '\n' + (!state.storyAccepted ? '先与导师交谈'
        : state.storyClues.includes(clue.id) ? '调查已完成' : '待调查：' + clue.name);
      this.story.replaceChildren(uiText('quest-title', title), uiText('quest-progress', progress));
    } else this.story.textContent = '主线已完成 · 远古威胁暂时平息';
    this.clueDetails.hidden = !clue || !state.storyClues.includes(clue.id);
    this.clueText.textContent = this.clueDetails.hidden ? '' : clue!.discovery;
    this.reviewButton.hidden = false;
    for (const site of this.landmarks) if (site.site) site.mesh.visible = state.storyAccepted && site.site.clue === clue?.id;

    this.renderWeekly(state);
    this.active.replaceChildren();
    if (!state.active.length) this.active.textContent = '当前没有进行中的委托';
    for (const progress of state.active) {
      const offer = state.offers[progress.slot];
      if (!offer) continue;
      const row = document.createElement('div');
      row.className = 'quest-row active';
      const text = document.createElement('span');
      text.append(uiText('quest-title', offerTitle(offer)), uiText('quest-progress', ` ${Math.min(progress.count, offer.required)}/${offer.required}`));
      const turnIn = document.createElement('button');
      turnIn.type = 'button';
      turnIn.textContent = progress.count >= offer.required ? '交付' : '进行中';
      turnIn.disabled = progress.count < offer.required;
      turnIn.dataset.action = 'turnIn';
      turnIn.onclick = () => this.send({ t: 'contract', action: 'turnIn', offerId: offer.id });
      const abandon = document.createElement('button');
      abandon.type = 'button';
      abandon.textContent = '放弃';
      abandon.dataset.action = 'abandon';
      abandon.onclick = () => this.send({ t: 'contract', action: 'abandon', offerId: offer.id });
      row.append(text, turnIn, abandon);
      this.active.append(row);
    }

    this.offers.replaceChildren();
    for (const offer of state.offers) {
      const active = state.active.some((entry) => entry.offerId === offer.id);
      const row = document.createElement('div');
      row.className = 'quest-row';
      const text = document.createElement('span');
      text.append(uiText('quest-title', DIFFICULTY[offer.difficulty] + ' · ' + offerTitle(offer)),
        uiText('quest-reward', ` · ${offer.xp} 经验 / ${offer.gold} 金 / ${offer.sigils} 徽记`));
      const accept = document.createElement('button');
      accept.type = 'button';
      accept.textContent = active ? '已接受' : '接受';
      accept.disabled = active || state.active.length >= MAX_ACTIVE_CONTRACTS;
      accept.dataset.action = 'accept';
      accept.onclick = () => this.send({ t: 'contract', action: 'accept', offerId: offer.id });
      row.append(text, accept);
      this.offers.append(row);
    }
    this.renderActions();
    this.updateMarkers();
  }

  private weeklyRow(offer: WeeklyOffer, progress: WeeklyProgress | undefined): HTMLElement {
    const row = document.createElement('div');
    row.className = 'quest-row weekly';
    const body = document.createElement('div');
    body.className = 'quest-weekly-body';
    const name = document.createElement('span');
    name.className = 'quest-weekly-title';
    const count = progress ? `${Math.min(progress.count, offer.required)}/${offer.required}` : `0/${offer.required}`;
    name.textContent = `${TIER_NAMES[offer.tier]} · ${weeklyTitle(offer)} ${count}`;
    const detail = document.createElement('span');
    detail.className = 'quest-weekly-detail';
    detail.textContent = weeklyDetail(offer);
    const reward = document.createElement('span');
    reward.className = 'quest-weekly-reward';
    reward.textContent = weeklyRewardText(offer);
    body.append(name, detail, reward);
    row.append(body);
    const actions = document.createElement('div');
    actions.className = 'quest-weekly-actions';
    const level = this.level();
    if (progress) {
      const turnIn = document.createElement('button');
      turnIn.type = 'button';
      turnIn.dataset.weeklyAction = 'turnIn';
      turnIn.dataset.offerId = String(progress.offerId);
      turnIn.dataset.ready = progress.count >= offer.required ? '1' : '0';
      turnIn.textContent = progress.count >= offer.required ? '交付' : '进行中';
      turnIn.onclick = () => this.send({ t: 'weekly', action: 'turnIn', offerId: progress.offerId });
      const abandon = document.createElement('button');
      abandon.type = 'button';
      abandon.dataset.weeklyAction = 'abandon';
      abandon.dataset.offerId = String(progress.offerId);
      abandon.dataset.ready = '1';
      abandon.textContent = '放弃';
      abandon.onclick = () => this.send({ t: 'weekly', action: 'abandon', offerId: progress.offerId });
      actions.append(turnIn, abandon);
    } else {
      const accept = document.createElement('button');
      accept.type = 'button';
      accept.dataset.weeklyAction = 'accept';
      accept.dataset.offerId = String(offer.id);
      const storyOk = this.state!.storyChapter >= WEEKLY_UNLOCK_STORY &&
        (offer.kind !== 'dragon' || this.state!.storyChapter >= WEEKLY_DRAGON_STORY);
      const levelOk = level >= WEEKLY_UNLOCK_LEVEL && (offer.minLevel === undefined || level >= offer.minLevel);
      accept.dataset.ready = storyOk && levelOk ? '1' : '0';
      accept.textContent = !storyOk ? '需主线' : !levelOk ? '等级不足' : '接取';
      accept.onclick = () => this.send({ t: 'weekly', action: 'accept', offerId: offer.id });
      actions.append(accept);
    }
    row.append(actions);
    return row;
  }

  private renderWeekly(state: QuestSnapshot): void {
    const weekly = state.weekly;
    const head = document.createElement('div');
    head.className = 'quest-weekly-head';
    const title = document.createElement('strong');
    title.textContent = '本周悬赏';
    const date = document.createElement('span');
    date.textContent = `${weekly.week} 起 · 每周一 0 点（北京时间）刷新 · 已交付 ${weekly.delivered.length}/${WEEKLY_SLOTS}`;
    head.append(title, date);
    // 日志里只留自己的条目：已接的、上周遗留的和已交付标记；一条都没有就整块收起。
    const mine = document.createElement('div');
    mine.className = 'quest-weekly-rows quest-weekly-mine';
    // 未接的板面只在悬赏官身边展开，走开就收起。
    const board = document.createElement('div');
    board.className = 'quest-weekly-board';
    const rows = document.createElement('div');
    rows.className = 'quest-weekly-rows';
    const acceptedBySlot = new Map(weekly.accepted.map((entry) => [entry.slot, entry]));
    let free = 0;
    for (let slot = 0; slot < WEEKLY_SLOTS; slot++) {
      if (weekly.delivered.some((id) => (id - 1) % WEEKLY_SLOTS === slot)) { mine.append(this.weeklyDoneRow('已交付')); continue; }
      if (weekly.abandoned.includes(slot)) { rows.append(this.weeklyDoneRow('已放弃 · 本周不再补')); continue; }
      const offer = weekly.offers[slot];
      if (!offer) continue;
      const progress = acceptedBySlot.get(slot);
      if (progress) mine.append(this.weeklyRow(offer, progress));
      else { free++; rows.append(this.weeklyRow(offer, undefined)); }
    }
    for (const entry of weekly.carried) {
      const row = this.weeklyRow(entry.offer, entry);
      // 遗留条目只能交付，不能放弃。
      row.querySelector('button[data-weekly-action="abandon"]')?.remove();
      const name = row.querySelector('.quest-weekly-title');
      if (name) name.textContent = `上周遗留 · Ⅰ 档 · ${weeklyTitle(entry.offer)} ${Math.min(entry.count, entry.offer.required)}/${entry.offer.required}`;
      const detail = row.querySelector('.quest-weekly-detail');
      if (detail) detail.textContent = '已达成未交付；本周交付按 Ⅰ 档发奖，不占名额、不计全清。';
      const reward = row.querySelector('.quest-weekly-reward');
      if (reward) reward.textContent = '';
      mine.append(row);
    }
    const bonus = document.createElement('p');
    bonus.className = 'quest-weekly-bonus';
    const abandoned = weekly.abandoned.length > 0;
    bonus.textContent = weekly.clearClaimed ? '本周全清奖励已领取。'
      : abandoned ? '本周有放弃的悬赏，全清奖励已失效。'
        : `六条全清另得 ${WEEKLY_CLEAR_MERIT} 功勋、${WEEKLY_CLEAR_EMBER} 龙心余烬。晋升少校前还可获得最多 ${MILITARY_POINTS.weekly} 军功。`;
    const refresh = document.createElement('button');
    refresh.type = 'button';
    refresh.className = 'quest-weekly-refresh';
    refresh.dataset.weeklyAction = 'refresh';
    const paid = weekly.refreshes - WEEKLY_FREE_REFRESHES;
    const cost = paid < 0 ? 0 : WEEKLY_REFRESH_COSTS[paid];
    refresh.dataset.ready = free > 0 && paid < WEEKLY_REFRESH_COSTS.length ? '1' : '0';
    refresh.textContent = paid >= WEEKLY_REFRESH_COSTS.length ? '本周刷新次数已用完'
      : paid < 0 ? `刷新未接悬赏（免费，剩 ${WEEKLY_FREE_REFRESHES - weekly.refreshes} 次）` : `刷新未接悬赏（${cost} 金）`;
    refresh.onclick = () => this.send({ t: 'weeklyRefresh' });
    const lock = document.createElement('p');
    lock.className = 'quest-weekly-bonus';
    lock.textContent = this.level() < WEEKLY_UNLOCK_LEVEL || state.storyChapter < WEEKLY_UNLOCK_STORY
      ? `需要 ${WEEKLY_UNLOCK_LEVEL} 级并完成主线第 1 章才能接取。` : '';
    lock.hidden = lock.textContent === '';
    board.append(rows, bonus, refresh, lock);
    this.weeklyBoard = board;
    this.weeklyMine = mine.childElementCount > 0;
    this.weekly.replaceChildren(head, mine, board);
  }

  private weeklyDoneRow(text: string): HTMLElement {
    const row = document.createElement('div');
    row.className = 'quest-row weekly done';
    const body = document.createElement('div');
    body.className = 'quest-weekly-body';
    const detail = document.createElement('span');
    detail.className = 'quest-weekly-detail';
    detail.textContent = text;
    body.append(detail);
    row.append(body);
    return row;
  }

  private renderActions(): void {
    const state = this.state;
    const chapter = state && STORY_CHAPTERS[state.storyChapter];
    this.storyButton.hidden = !chapter;
    this.storyButton.disabled = false;
    updateText(this.storyButton, state && storyReady(state) ? '回导师处交付' : '与导师交谈');
    const clue = state && storyClue(state.storyChapter);
    this.inspectButton.hidden = !clue || !state?.storyAccepted || state.storyClues.includes(clue.id);
    this.storyButton.title = this.nearMentor && !this.moving ? '站定后与导师交谈' : '走到本村导师附近';
    const offerButtons = this.offers.querySelectorAll<HTMLButtonElement>('button');
    offerButtons.forEach((button, index) => {
      const offer = state?.offers[index];
      const accepted = offer ? state?.active.some((entry) => entry.offerId === offer.id) : false;
      button.disabled = !this.nearBoard || !offer || accepted || (state?.active.length ?? 0) >= MAX_ACTIVE_CONTRACTS;
    });
    // 远离悬赏官时只留自己的条目，一条都没有就整块收起；板面只在悬赏官身边展开。
    if (this.weeklyBoard) this.weeklyBoard.hidden = !this.nearOfficer;
    this.weekly.hidden = !this.nearOfficer && !this.weeklyMine;
    this.weekly.querySelectorAll<HTMLButtonElement>('button[data-weekly-action]').forEach((button) => {
      button.disabled = !this.nearOfficer || this.moving || button.dataset.ready !== '1';
    });
    const activeRows = this.active.querySelectorAll<HTMLElement>('.quest-row');
    activeRows.forEach((row, index) => {
      const progress = state?.active[index];
      const offer = progress && state?.offers[progress.slot];
      for (const button of row.querySelectorAll<HTMLButtonElement>('button')) {
        button.disabled = !this.nearBoard || !progress || !offer ||
          (button.dataset.action === 'turnIn' && progress.count < offer.required);
      }
    });
  }

  private updateMarkers(): void {
    const markers: Point[] = [this.mentorPoint, this.boardPoint, this.officerPoint];
    const clue = this.state && storyClue(this.state.storyChapter);
    if (clue && this.state?.storyAccepted && !this.state.storyClues.includes(clue.id)) {
      const site = this.landmarks.find(s => s.site?.clue === clue.id); if (site) markers.push(site);
    }
    if (this.state) for (const progress of this.state.active) {
      const offer = this.state.offers[progress.slot];
      if (offer?.kind !== 'patrol') continue;
      for (const site of offer.sites ?? []) if (!progress.visited?.includes(site)) markers.push(this.sites[site]);
    }
    if (this.state) for (const entry of [...this.state.weekly.accepted, ...this.state.weekly.carried]) {
      if (entry.offer.kind !== 'patrol') continue;
      for (const site of entry.offer.sites ?? []) if (!entry.visited?.includes(site)) markers.push(this.sites[site]);
    }
    this.hud.setQuestMarkers(markers);
  }

  dispose(): void {
    this.disposed = true;
    this.navigation.clear(); this.pendingVisit = null;
    this.dialog.dispose();
    this.hud.setQuestMarkers([]);
    this.hud.quest.hidden = true;
    this.hud.quest.replaceChildren();
    this.mentor.dispose();
    this.officer.dispose();
    this.group.traverse(child => { if (child instanceof WorldLabel) child.element.remove(); });
    this.group.removeFromParent();
    this.board.traverse((child) => {
      if (child instanceof WorldLabel) child.element.remove();
      if (child instanceof THREE.Mesh) {
        child.geometry.dispose();
        const materials = Array.isArray(child.material) ? child.material : [child.material];
        for (const material of materials) material.dispose();
      }
    });
  }
}
