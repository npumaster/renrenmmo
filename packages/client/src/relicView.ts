import * as THREE from 'three';
import { WorldLabel } from './worldLabels';
import { CLIENT_QUEST_INTERACTION_RANGE, CLIENT_WAREHOUSE_RANGE, RELIC, mentorPosition, patrolSites, warehousePosition } from '@mmo/shared';
import type { Faction, GameMap, Pathfinder, Point, RelicRequest, RelicStatus, ServerMsg, VillageMessage } from '@mmo/shared';
import type { Hud } from './hud';
import { updateDisabled, updateHidden, updateText } from './ui';
import { QuestNavigation, NAVIGATION_PROBLEMS } from './questNavigation';
import { VillagePanel } from './villagePanel';
import type { InteractionView } from './interactionView';

function button(text: string, run: () => void): HTMLButtonElement {
  const b = document.createElement('button'); b.type = 'button'; b.textContent = text; b.onclick = run; return b;
}
interface Crate extends Point { id: number; cargo?: string; root: THREE.Group; model?: THREE.Object3D }
type Visit = { at: Point; action: 'take' | 'deliver' | 'pickup' | 'exchange' | 'supply' | 'armory' | 'warehouse'; cargo?: string };
export class RelicView {
  readonly journal = document.createElement('details');
  readonly crates = new Map<string, Crate>();
  readonly panel: VillagePanel;
  private readonly site: Point;
  private readonly summary = document.createElement('summary');
  private readonly description = document.createElement('p');
  private readonly progress = document.createElement('progress');
  private readonly take = button('前往北二桥', () => this.visit({ at: this.site, action: 'take' }));
  private readonly pickup = button('拾取地面物资', () => {
    const cargo = this.nearbyCargo();
    if (cargo) this.visit({ at: cargo, action: 'pickup', cargo: cargo.id });
  });
  private readonly deliver = button('回村交付', () => this.mentor('deliver'));
  private readonly drop = button('放下物资', () => this.send({ t: 'relic', action: 'drop' }));
  private readonly exchange = button('功勋兑换', () => this.mentor('exchange'));
  private readonly cancel = button('取消', () => this.cancelVisit());
  private readonly navigation: QuestNavigation;
  private target?: Visit;
  private state?: RelicStatus;
  private awaitingChannel = false;
  private channel?: Extract<ServerMsg, { t: 'relicChannel' }>;
  private nextDraw = 0;
  private nextId = -10000;
  private self: Point = { x: 0, z: 0 };
  private now = 0;
  private dead = false;
  /** 当前打开（或正在前往）的仓库管理员位置；两村共用一份个人仓库。 */
  private warehouseAt?: Point;
  faction?: Faction;
  level = 1;
  carriedUntil = 0;
  constructor(private readonly map: GameMap, private readonly scene: THREE.Scene, hud: Hud,
    private readonly props: Pick<InteractionView, 'notify' | 'relicProp'>, private readonly finder: Pathfinder,
    private readonly send: (m: VillageMessage) => boolean, private readonly move: (x: number, z: number) => boolean,
    private readonly stop: () => void, private readonly prepare: () => void) {
    this.site = map.expansion?.relic ?? patrolSites(map).northBridge;
    this.navigation = new QuestNavigation(finder, map);
    this.panel = new VillagePanel(hud, send);
    this.journal.className = 'relic-journal'; this.summary.textContent = '北二桥物资争夺';
    this.progress.setAttribute('aria-label','物资交互进度');
    const actions = document.createElement('div'); actions.className = 'quest-story-actions';
    actions.append(this.take, this.pickup, this.deliver, this.drop, this.exchange, this.cancel);
    this.journal.append(this.summary, this.description, this.progress, actions);
    this.journal.hidden = true;
  }
  get busy(): boolean { return !!(this.awaitingChannel || this.channel || this.target || this.panel.mode); }
  status(status: RelicStatus): void {
    this.state = status; this.journal.hidden = false;
    const points = [{ ...this.site, id: 'depot' }, ...status.ground];
    const ids = new Set(points.map(p => p.id));
    if (this.target?.cargo && !ids.has(this.target.cargo)) this.cancelVisit();
    for (const [key, crate] of this.crates) if (!ids.has(key)) { crate.root.clear(); crate.root.removeFromParent(); this.crates.delete(key); }
    for (const at of points) {
      if (this.crates.has(at.id)) continue;
      const root = new THREE.Group(); root.position.set(at.x, 0, at.z); this.scene.add(root);
      const sign = document.createElement('span'); sign.className = 'landmark-sign'; sign.textContent = at.id === 'depot' ? '北二桥物资箱' : '封印物资';
      const label = new WorldLabel(sign); label.position.y = 1.1; root.add(label);
      this.crates.set(at.id, { ...at, id: this.nextId--, root, cargo: at.id === 'depot' ? undefined : at.id });
    }
    this.nextDraw = 0;
  }
  channelState(msg: Extract<ServerMsg, { t: 'relicChannel' }>): void {
    this.awaitingChannel = false;
    this.channel = msg.action ? msg : undefined; this.nextDraw = 0;
    if (msg.action) this.journal.open = true;
  }
  select(id: number): boolean {
    const crate = [...this.crates.values()].find(c => c.id === id);
    if (!crate) return false;
    this.journal.open = true;
    this.visit({ at: crate, action: crate.cargo ? 'pickup' : 'take', cargo: crate.cargo });
    return true;
  }
  onSupply?: (page?: 'supply' | 'armory') => void;
  mentor(action: 'deliver' | 'exchange' | 'supply' | 'armory'): void {
    if (this.faction) this.visit({ at: mentorPosition(this.map.size, this.faction), action });
  }
  /** 仓库只从安全区的仓库管理员进入，面板打开前先走到他身边。 */
  openWarehouse(at?: Point): void {
    if (!this.faction || this.dead) return;
    const destination = at ?? warehousePosition(this.map.size, this.faction);
    this.warehouseAt = destination;
    this.interrupt(); this.prepare();
    if (this.nearWarehouse(destination)) {
      this.stop();
      this.panel.open('bank');
      return;
    }
    const result = this.navigation.start(this.self, destination, this.move);
    if (result === 'moving') this.target = { at: destination, action: 'warehouse' };
    else this.props.notify(NAVIGATION_PROBLEMS[result]);
  }
  private visit(v: Visit): void {
    if (this.dead || !this.faction) return;
    if ((v.action === 'take' || v.action === 'pickup' || v.action === 'deliver') && this.level < RELIC.minLevel) {
      this.props.notify('达到 ' + RELIC.minLevel + ' 级后可搬运物资。'); return;
    }
    this.interrupt(); this.prepare(); this.journal.open = true;
    if (this.near(v.at)) this.arrive(v);
    else {
      const result = this.navigation.start(this.self, v.at, this.move);
      if (result === 'moving') this.target = v;
      else this.props.notify(NAVIGATION_PROBLEMS[result]);
    }
    this.nextDraw = 0;
  }
  private near(at: Point): boolean {
    return Math.hypot(this.self.x-at.x, this.self.z-at.z) <= CLIENT_QUEST_INTERACTION_RANGE &&
      this.finder.lineOfSight(this.self.x,this.self.z,at.x,at.z);
  }
  /** 仓库的客户端交互距离比商人略宽，给走路结束后的位置纠正留余量。 */
  private nearWarehouse(at: Point): boolean {
    return Math.hypot(this.self.x-at.x, this.self.z-at.z) <= CLIENT_WAREHOUSE_RANGE &&
      this.finder.lineOfSight(this.self.x,this.self.z,at.x,at.z);
  }
  private nearbyCargo(): RelicStatus['ground'][number] | undefined {
    let nearest: RelicStatus['ground'][number] | undefined;
    let distance = Infinity;
    for (const cargo of this.state?.ground ?? []) {
      const d = Math.hypot(this.self.x - cargo.x, this.self.z - cargo.z);
      if (d < distance && this.now < cargo.expires && this.near(cargo)) {
        nearest = cargo;
        distance = d;
      }
    }
    return nearest;
  }
  private arrive(v: Visit): void {
    if (v.action === 'warehouse') {
      if (!this.nearWarehouse(v.at)) return;
      this.stop(); this.panel.open('bank'); return;
    }
    if (!this.near(v.at)) return;
    // 停在服务端当前位置，先撤销在途寻路，再让同一连接发起交互。
    this.stop();
    if (v.action === 'supply' || v.action === 'armory') { this.onSupply?.(v.action); return; }
    if (v.action === 'exchange') { this.panel.open('merit'); return; }
    if (v.action === 'take' && this.state?.guard) { this.props.notify('先击败北二桥遗迹守卫，再开启物资箱。'); return; }
    const msg: RelicRequest = v.action === 'pickup' ? { t: 'relic', action: 'pickup', cargo: v.cargo! } : { t: 'relic', action: v.action };
    this.awaitingChannel = true;
    if (!this.send(msg)) this.awaitingChannel = false;
  }
  private cancelVisit(): void {
    if (this.target) this.stop();
    this.interrupt();
  }
  interrupt(): void {
    this.navigation.clear(); this.target = undefined;
    if (this.awaitingChannel || this.channel) this.send({ t: 'relic', action: 'cancel' });
    this.awaitingChannel = false;
    this.channel = undefined; this.nextDraw = 0;
  }
  update(self: Point, moving: boolean, dead: boolean, now: number): void {
    this.self.x = self.x; this.self.z = self.z; this.dead = dead; this.now = now;
    if (this.panel.mode && this.faction) {
      const bank = this.panel.mode === 'bank';
      const at = bank
        ? this.warehouseAt ?? warehousePosition(this.map.size, this.faction)
        : mentorPosition(this.map.size, this.faction);
      if (dead || Math.hypot(self.x-at.x,self.z-at.z) > (bank ? CLIENT_WAREHOUSE_RANGE + .6 : CLIENT_QUEST_INTERACTION_RANGE)) this.panel.close();
    }
    if (dead && this.busy) this.interrupt();
    if (this.target) {
      const result = this.navigation.update(self, moving, this.move);
      if (result === 'arrived') { const v = this.target; this.target = undefined; this.arrive(v); }
      else if (result !== 'idle' && result !== 'moving') { this.target = undefined; this.props.notify(NAVIGATION_PROBLEMS[result]); }
    }
    if (!this.state || this.now < this.nextDraw) return;
    this.nextDraw = now + 150;
    for (const crate of this.crates.values()) {
      crate.root.visible = Math.hypot(self.x-crate.x,self.z-crate.z) < 43;
      if (crate.root.visible && !crate.model) {
        crate.model = this.props.relicProp('crate');
        if (crate.model) crate.root.add(crate.model);
      }
    }
    const { stock, guard, nextRefill } = this.state;
    const left = Math.max(0, Math.ceil((nextRefill - now) / 1000));
    const warning = stock < RELIC.stock && left <= RELIC.warningMs / 1000;
    updateText(this.summary, '北二桥物资争夺' + (warning ? ' · 即将补给 ' + left + '秒' : ''));
    const c = this.channel;
    const held = this.carriedUntil > now;
    const text = c?.action ? ({ take: '正在开启物资箱', pickup: '正在拾取物资', deliver: '正在交付物资' }[c.action]) +
      ' · ' + Math.max(0, Math.ceil((c.until-now)/1000)) + ' 秒' : this.awaitingChannel ? '等待服务器确认…' :
      this.target ? '正在前往' + (this.target.action === 'take' ? '北二桥' : this.target.action === 'pickup' ? '封印物资' :
        this.target.action === 'warehouse' ? '仓库管理员' : '本村导师') :
      held ? '携带封印物资 · 剩余 ' + Math.ceil((this.carriedUntil-now)/1000) + ' 秒。回村找导师交付。' :
      '库存 ' + stock + '/2 · ' + (guard ? '遗迹守卫在场' : '守卫已击败') + (stock < RELIC.stock ? ' · 补给倒计时 ' + left + ' 秒' : '') +
        (this.level < RELIC.minLevel ? ' · ' + RELIC.minLevel + ' 级可搬运，护送不限等级' : '');
    updateText(this.description, text);
    updateHidden(this.progress, !c);
    if (c) { this.progress.max = c.action === 'take' ? RELIC.takeMs : RELIC.pickupMs; this.progress.value = this.progress.max - (c.until-now); }
    updateText(this.take, this.near(this.site) ? '开启物资箱' : '前往北二桥');
    const interacting = this.awaitingChannel || !!c;
    updateHidden(this.take, held);
    updateDisabled(this.take, dead || this.level < RELIC.minLevel || interacting);
    updateHidden(this.pickup, held || !this.nearbyCargo());
    updateDisabled(this.pickup, this.take.disabled);
    updateText(this.deliver, this.faction && this.near(mentorPosition(this.map.size, this.faction)) ? '交付物资' : '回村交付');
    updateHidden(this.deliver, !held);
    updateHidden(this.drop, !held);
    updateDisabled(this.deliver, interacting);
    updateDisabled(this.drop, interacting);
    updateHidden(this.cancel, !interacting && !this.target);
  }
  dispose(): void {
    for (const crate of this.crates.values()) { crate.root.clear(); crate.root.removeFromParent(); }
    this.crates.clear(); this.panel.dispose(); this.journal.remove();
  }
}
