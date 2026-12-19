import {
  FACTION_NAMES, MAJOR, MILITARY_BOARDS, MILITARY_LEVEL_GAP, MILITARY_MIN, MILITARY_POINTS,
  CLASS_NAMES, CLASS_SETS, EQUIPMENT_SETS, MILITARY_GRADES, SET_PIECE_SLOTS, SLOT_NAMES,
  bagTotals, canEquip, craftMilitary, enhanceName, militaryQuote, militarySource, runeName,
  ITEMS, MILITARY_RANKS, MILITARY_SUPPLY_MIN, MILITARY_TITLES, eligibleForTitle, militarySupplyItems,
} from '@mmo/shared';
import type { Bag, CharacterClass, Equipment, MilitaryCraft, MilitaryCraftResult, MilitarySource, SetPieceSlot, MilitaryBoard, MilitaryRequest, MilitaryStandings, MilitaryStatus } from '@mmo/shared';
import type { Hud } from './hud';
import { itemAttributes, itemIcon, uiIcon } from './ui';
import { CharacterPreview } from './characterPreview';
import { rankRequirement, rankEmblem } from './militaryBadge';

const tabs = { career: '军衔进度', board: '阵营周榜', supply: '军需补给', armory: '军衔套装' };
const labels = { total: '总军功', transport: '护运积分', combat: '对战军功' };
const min = MILITARY_MIN, points = MILITARY_POINTS;
const rules = {
  total: '总军功 ' + min.total + '、护运积分 ' + min.transport + '、对战军功 ' + min.combat,
  transport: `护运积分 ${min.escortTitle}，交付 +${points.delivery}、护送 +${points.escort}，所有军衔均计分`,
  combat: '对战军功 ' + min.battleTitle + '，主攻击败至少 ' + min.opponents + ' 名不同对手',
};
type Page = keyof typeof tabs;
type PanelHud = Pick<Hud, 'onBeforePanelOpen' | 'hideItemTooltip' | 'closePanels' | 'setExternalPanel'>;
function node<K extends keyof HTMLElementTagNameMap>(tag: K, cls: string, text = '') {
  const el = document.createElement(tag);
  el.className = cls;
  el.textContent = text;
  return el;
}
function button(text: string, action: () => void, cls = 'story-secondary') {
  const el = node('button', cls, text);
  el.type = 'button'; el.onclick = action;
  return el;
}

export class MilitaryPanel {
  private readonly dialog = node('dialog', 'game-panel story-dialog military-panel');
  private readonly content = node('div', 'military-content');
  private readonly nav = node('nav', 'military-tabs');
  private readonly message = node('div', 'military-message');
  private tab: Page = 'career';
  private board: MilitaryBoard = 'total';
  private status?: MilitaryStatus;
  private standings?: MilitaryStandings;
  private waiting = false;
  private lastRefresh = -Infinity;
  private refreshTimer?: number;
  private boardFailed = false;
  private near = false;
  private bag: Bag = { gold: 0, slots: [] };
  private gear: Equipment = {};
  private merit = 0;
  private grade?: number;
  private slot: SetPieceSlot = 'chest';
  // 成功后清空选择。直接制作必须有明确的 'new'，不能把消耗掉的原件当成付费新做。
  private source: MilitarySource | 'new' | undefined = 'new';
  private preview?: CharacterPreview;
  private pending?: number;
  private nextRequest = 1;
  private level = 1;
  private role: CharacterClass = 'adventurer';

  constructor(private readonly hud: PanelHud, private readonly send: (msg: MilitaryRequest | MilitaryCraft) => boolean,
    private readonly visit: (page: 'armory' | 'supply') => void,
    private readonly showPreview?: (preview: CharacterPreview) => void) {
    const header = node('header', 'panel-header');
    const title = node('h2', 'panel-title', '军衔与军需');
    title.id = 'military-title';
    this.dialog.setAttribute('aria-labelledby', title.id);
    const close = button('', () => this.close(), 'panel-close');
    close.ariaLabel = '关闭军衔与军需'; close.append(uiIcon('close'));
    header.append(title, close);
    for (const key of Object.keys(tabs) as Page[]) {
      const b = button(tabs[key], () => this.select(key));
      b.dataset.page = key;
      this.nav.append(b);
    }
    this.message.setAttribute('role', 'status');
    this.dialog.append(header, this.nav, this.content, this.message);
    this.dialog.addEventListener('cancel', e => { e.preventDefault(); this.close(); });
    this.dialog.addEventListener('keydown', e => e.stopPropagation());
    document.body.append(this.dialog);
  }

  get rank(): number | undefined { return this.status?.rank; }
  get open(): boolean { return this.dialog.open; }

  show(tab: Page): void {
    this.hud.onBeforePanelOpen?.();
    this.hud.hideItemTooltip();
    this.hud.closePanels();
    this.select(tab);
    this.dialog.showModal();
    this.hud.setExternalPanel(true);
  }

  private select(tab: Page): void {
    this.stopRefresh();
    this.tab = tab;
    this.dialog.dataset.section = tab;
    if (tab !== 'armory') this.preview?.hide();
    this.message.textContent = '';
    this.content.scrollTop = 0;
    for (const b of this.nav.querySelectorAll('button')) b.setAttribute('aria-pressed', String(b.dataset.page === tab));
    this.render();
    if (tab === 'board') this.refresh();
  }

  close(): void {
    this.stopRefresh();
    if (!this.open) return;
    this.preview?.hide();
    this.dialog.close();
    this.hud.setExternalPanel(false);
  }

  dispose(): void { this.close(); this.dialog.remove(); }

  setNear(near: boolean): void {
    if (near === this.near) return;
    this.near = near;
    if (this.open && (this.tab === 'supply' || this.tab === 'armory')) this.render();
  }

  update(status: MilitaryStatus, text?: string): void {
    const changed = status.week !== this.status?.week;
    if (changed || status.current.claimed) this.waiting = false;
    if (changed) {
      this.stopRefresh();
      this.boardFailed = false;
      this.standings = undefined;
      this.lastRefresh = -Infinity;
      this.message.textContent = '';
    }
    this.status = status;
    if (!this.open) return;
    if (text) this.message.textContent = text;
    this.render();
    if (this.tab === 'board') this.refresh();
  }

  error(text: string): void {
    this.waiting = false;
    this.message.textContent = text;
    if (this.open) this.render();
  }

  private stopRefresh(): void {
    window.clearTimeout(this.refreshTimer);
    this.refreshTimer = undefined;
  }

  private refresh(retrying = false): void {
    if (!this.status || this.tab !== 'board' || this.refreshTimer !== undefined) return;
    const now = performance.now(), wait = this.lastRefresh + 1100 - now;
    if (wait > 0) {
      this.refreshTimer = window.setTimeout(() => {
        this.refreshTimer = undefined;
        this.refresh(retrying);
      }, Math.ceil(wait));
      return;
    }
    this.lastRefresh = now;
    if (this.boardFailed) { this.boardFailed = false; this.render(); }
    if (!this.send({ t: 'militaryBoard' })) {
      this.boardFailed = true;
      this.error('连接已断开，请重新进入。');
      return;
    }
    // 旧周响应不能填充新榜。首次读取未收到当周数据时，只自动重试一次。
    if (!this.standings) this.refreshTimer = window.setTimeout(() => {
      this.refreshTimer = undefined;
      if (!retrying) this.refresh(true);
      else { this.boardFailed = true; this.render(); }
    }, 1500);
  }

  ranking(data: MilitaryStandings): void {
    if (data.week !== this.status?.week) return;
    this.stopRefresh();
    this.boardFailed = false;
    this.standings = data;
    if (this.open && this.tab === 'board') this.render();
  }

  private render(): void {
    const s = this.status;
    const scroll = this.content.scrollTop;
    const expanded = this.content.querySelector('details')?.open;
    this.content.replaceChildren();
    if (this.tab === 'armory') {
      this.armory();
      this.content.scrollTop = scroll;
      return;
    }
    if (!s) {
      this.content.append(node('p', 'military-locked', '正在读取军功记录…'));
      return;
    }
    if (this.tab === 'career') this.career(s, expanded);
    else if (this.tab === 'board') this.leaders(s);
    else this.supply(s);
    this.content.scrollTop = scroll;
  }

  setPlayer(role: CharacterClass, level: number): void {
    this.role = role;
    this.level = level;
    if (this.open && this.tab === 'armory') this.render();
  }

  setInventory(bag: Bag, gear: Equipment): void {
    this.bag = bag;
    this.gear = gear;
    if (this.open && this.tab === 'armory') this.render();
  }

  setMerit(merit: number): void {
    this.merit = merit;
    if (this.open && this.tab === 'armory') this.render();
  }

  crafted(result: MilitaryCraftResult): void {
    if (this.pending !== result.requestId) return;
    this.pending = undefined;
    if (result.ok) this.source = undefined;
    this.message.textContent = result.text;
    if (this.open && this.tab === 'armory') this.render();
  }

  private armory(): void {
    const rank = this.rank, role = this.role;
    const index = this.grade ?? MILITARY_GRADES.reduce((chosen, g, i) =>
      rank !== undefined && rank >= g.rank ? i : chosen, 0);
    const grade = MILITARY_GRADES[index]!, set = EQUIPMENT_SETS[CLASS_SETS[role][index]!];
    const item = set.items[this.slot], allowed = canEquip(role, this.level, item, rank);
    const selectGrade = node('select', 'uniform-select');
    selectGrade.ariaLabel = '军装档位';
    selectGrade.disabled = this.pending !== undefined;
    CLASS_SETS[role].forEach((id, i) => {
      const def = EQUIPMENT_SETS[id];
      const option = node('option', '', def.name + ' · ' + MILITARY_RANKS[def.requiredRank].name + '起');
      option.value = String(i);
      option.selected = i === index;
      selectGrade.append(option);
    });
    const change = () => { this.source = 'new'; this.message.textContent = ''; this.render(); };
    selectGrade.onchange = () => { this.grade = Number(selectGrade.value); change(); };
    const heading = node('div', 'uniform-heading');
    heading.append(rankEmblem(grade.rank), selectGrade);
    const columns = node('div', 'uniform-columns');
    const model = node('div', 'uniform-model');
    if (this.showPreview) {
      this.preview ??= new CharacterPreview();
      this.preview.setEquipment(set.items);
      model.append(this.preview.surface);
      this.showPreview(this.preview);
    }
    const totals = itemAttributes(...SET_PIECE_SLOTS.map(slot => set.items[slot]));
    model.append(node('div', 'military-note', CLASS_NAMES[role] + ' · ' + set.description),
      node('div', 'military-note uniform-totals', [`全套护甲 ${set.armorTotal}`,
        ...totals.map(({ label, value }) => `${label} ${value}`)].join(' · ')));
    const form = node('div', 'uniform-form');
    form.append(node('div', allowed ? 'uniform-ready' : 'level-warning', rankRequirement(item, rank)));
    const parts = node('div', 'uniform-parts');
    for (const slot of SET_PIECE_SLOTS) {
      const part = set.items[slot];
      const b = button('', () => {
        if (this.slot === slot) return;
        this.slot = slot;
        change();
      });
      b.append(itemIcon(part), node('span', '', SLOT_NAMES[slot]));
      b.setAttribute('aria-pressed', String(this.slot === slot));
      b.disabled = this.pending !== undefined;
      b.ariaLabel = ITEMS[part].name;
      b.title = ITEMS[part].name;
      if (this.gear[slot] === part || this.bag.slots.some(x => x?.item === part)) b.dataset.owned = 'true';
      parts.append(b);
    }
    const piece = node('div', 'uniform-piece');
    piece.append(node('b', 'uniform-item-name', ITEMS[item].name), ' · 护甲 ' + ITEMS[item].armor + ' · 1 孔');
    for (const { label, value } of itemAttributes(item)) piece.append(` · ${label} ${value}`);
    form.append(parts, piece);
    const source = node('select', 'uniform-select');
    source.ariaLabel = '选择制作方式和行囊原件';
    source.disabled = this.pending !== undefined;
    const original = this.source === 'new' ? undefined : this.source;
    if (!this.source) {
      const prompt = new Option('请选择制作方式或行囊原件', 'choose', true, true);
      prompt.disabled = true;
      source.append(prompt);
    }
    source.append(new Option('直接制作新装备', ''));
    this.bag.slots.forEach((stack, i) => {
      if (!stack) return;
      const cost = militaryQuote(item, stack.item);
      if (!cost) return;
      const runes = stack.affixes?.map(runeName).join('、');
      const label = cost.action + ' · 第 ' + (i + 1) + ' 格 ' + enhanceName(ITEMS[stack.item].name, stack.enhance ?? 0);
      const opt = new Option(label + (runes ? ' · ' + runes : ''), String(i));
      const old = militarySource(stack, i);
      opt.selected = original?.index === i && original.item === old.item &&
        original.rune === old.rune && original.enhance === old.enhance;
      source.append(opt);
    });
    if (original && source.value === '') {
      const stale = new Option('原件已变化，请重新选择', 'invalid', true, true);
      stale.disabled = true; source.append(stale);
    }
    source.onchange = () => {
      const i = Number(source.value), stack = this.bag.slots[i];
      if (source.value === '') this.source = 'new';
      else if (stack) this.source = militarySource(stack, i);
      else return;
      this.grade = index;
      this.message.textContent = '';
      this.render();
    };
    form.append(source);
    const order = this.source === 'new' ? { item } : original && { item, source: original };
    const cost = order && militaryQuote(item, original?.item);
    const result = order && craftMilitary({ bag: this.bag, merit: this.merit, classId: role, level: this.level, rank }, order);
    const materials = node('div', 'uniform-cost');
    if (cost?.action === '改制' && original) {
      materials.append(node('b', '', '消耗原件 · 免费改制'));
      const before = ITEMS[original.item].armor, after = ITEMS[item].armor;
      if (source.value !== 'invalid' && before !== undefined && after !== undefined && before > after)
        materials.append(node('strong', 'level-warning', `基础护甲：原件 ${before} → 新件 ${after}（降低 ${before - after}）`));
    } else if (cost) {
      for (const [name, have, need] of [['钢锭', bagTotals(this.bag).military_steel ?? 0, cost.steel],
        ['功勋', this.merit, cost.merit], ['金币', this.bag.gold, cost.gold]] as const) {
        const line = node('span', have < need ? 'level-warning' : '', name + ' ' + have + '/' + need);
        if (name === '钢锭') line.prepend(itemIcon('military_steel'));
        materials.append(line);
      }
    }
    if (cost) form.append(materials);
    const label = this.pending ? '正在确认…' : !allowed ? '尚未解锁' :
      !order ? '请先选择制作方式' : !this.near ? '前往战团导师' : '确认' + (cost?.action ?? '制作');
    const action = button(label, () => {
      if (this.pending || !allowed || !order || !this.open || !action.isConnected) return;
      if (!this.near) { this.close(); this.visit('armory'); return; }
      if (typeof result === 'string') return;
      const requestId = this.nextRequest++;
      if (this.send({ t: 'militaryCraft', requestId, ...order })) {
        this.pending = requestId;
        this.message.textContent = '';
      } else this.message.textContent = '连接已断开，请重新进入。';
      this.render();
    }, 'story-primary uniform-confirm');
    action.disabled = !!this.pending || !allowed || !order || (this.near && typeof result === 'string');
    form.append(action);
    if (allowed && typeof result === 'string') form.append(node('div', 'level-warning', result));
    if (!order) form.append(node('div', 'military-note', '也可以换个部位，继续制作。'));
    else if (original && source.value !== 'invalid')
      form.append(node('div', 'military-note', '消耗所选原件，在原格继承强化和符文。'));
    else form.append(node('div', 'military-note', '先卸下原件再选择升阶或改制。升阶只补差价，制作不扣军功。'));
    columns.append(model, form);
    const effects = node('div', 'uniform-effects');
    for (const effect of set.effects) {
      const line = node('div', '');
      line.append(node('b', '', effect.pieces + ' 件 · ' + effect.name + '　'), effect.text);
      effects.append(line);
    }
    this.content.append(heading, columns, effects, node('p', 'military-note',
      '同职业混穿时，二、四、五件效果分别按第 2、4、5 高档位计算。15 级起野怪掉落军用钢锭。' +
      '原四、五、六阶职业散件可分别免费改制为列兵、尉官、校官军装。'));
  }

  private career(s: MilitaryStatus, expanded = false): void {
    const rank = s.rank === undefined ? undefined : MILITARY_RANKS[s.rank];
    const next = MILITARY_RANKS[s.rank === undefined ? 0 : s.rank + 1];
    const hero = node('div', 'military-hero');
    const overview = node('div', 'military-progress');
    const heading = node('div', 'military-line');
    heading.append(node('b', '', rank?.name ?? '未授衔'));
    if (s.rank !== undefined) {
      hero.append(rankEmblem(s.rank));
      heading.append(node('span', '', s.title ? MILITARY_TITLES[s.title] : `第 ${s.rank + 1} / ${MILITARY_RANKS.length} 衔`));
    }
    overview.append(heading);
    if (!rank) overview.append(node('div', '', '首次获得军功后自动授予列兵军衔。'));
    const bar = node('progress', 'military-bar');
    bar.max = next?.total ?? 1;
    bar.value = next ? s.total : 1;
    bar.ariaLabel = '累计军功晋升进度';
    overview.append(bar);
    if (next) {
      const line = node('div', 'military-line');
      line.append(node('span', '', '下一军衔 · ' + next.name), node('span', '', s.total + ' / ' + next.total));
      const gap = Math.max(0, next.combat - s.combat);
      overview.append(line, node('div', '', '还需 ' + Math.max(0, next.total - s.total) + ' 军功' +
        (gap ? '，含对战 ' + gap : '')));
    } else overview.append(node('div', '', '已达最高军衔'));
    hero.append(overview);
    this.content.append(hero, node('div', 'military-line military-lifetime', '累计军功 ' + s.total + '　其中对战 ' + s.combat));
    this.content.append(node('p', 'military-note', s.rank !== undefined && s.rank >= MAJOR
      ? '当前军衔仅可通过击杀敌方阵营玩家获得军功。助攻、护运及协作不再增加军功。'
      : `晋升少校前，交付 +${points.delivery}、护送 +${points.escort}、助攻 +${points.assist}、巨龙 +${points.dragon}、悬赏全清 +${points.weekly}。少校起仅主攻击杀计军功。`));
    this.content.append(node('h3', '', '本周贡献'));
    const stats = node('div', 'military-stats');
    for (const key of MILITARY_BOARDS) {
      const cell = node('div', '', labels[key]);
      cell.append(node('strong', '', String(s.current[key])));
      stats.append(cell);
    }
    this.content.append(stats, node('h3', '', '历周荣誉'));
    const history = node('div', 'military-history');
    for (const key of MILITARY_BOARDS) history.append(node('span', '', MILITARY_TITLES[key] + ' ×' + s.history[key]));
    this.content.append(history);
    const details = node('details', 'military-ranks');
    details.open = expanded;
    details.append(node('summary', '', '全部军衔与击杀规则'),
      node('p', '', '军衔只看累计军功及其中的对战军功。角色升级不授衔。军装制作、升阶、改制和穿戴只看职业和军衔，不限角色等级。'),
      node('p', '', `同衔主攻击杀 +10，对手每高一衔多得 2，每低一衔少得 2，最低 4、最高 20。未授衔按比列兵低一衔计分。角色等级高出对手超过 ${MILITARY_LEVEL_GAP} 级时，击杀和助攻都不得分。`),
      node('p', '', '倒地前 15 秒内实扣伤害最高且达到对手生命上限 10% 的为主攻。对手需有反击或正在携货。复活后 30 秒不计，同一对手双向间隔 30 分钟，每日最多 2 次。'));
    MILITARY_RANKS.forEach((r, i) => {
      const row = node('div', 'military-line' + (i === s.rank ? ' current' : ''));
      row.append(rankEmblem(i), node('span', '', r.name), node('span', '', r.total + ' 军功' + (r.combat ? ' · 含对战 ' + r.combat : '')));
      details.append(row);
    });
    this.content.append(details);
  }

  private leaders(s: MilitaryStatus): void {
    const top = node('div', 'military-line');
    top.append(node('b', '', (this.standings ? FACTION_NAMES[this.standings.faction] : '本阵营') + ' · ' + s.week + ' 起'),
      button('刷新', () => this.refresh()));
    const nav = node('div', 'military-tabs');
    for (const key of MILITARY_BOARDS) {
      const b = button(MILITARY_TITLES[key], () => { this.board = key; this.render(); this.content.scrollTop = 0; });
      b.setAttribute('aria-pressed', String(this.board === key));
      nav.append(b);
    }
    const board = this.board, data = this.standings?.boards[board];
    const progress = board === 'combat' ? `。本周已主攻击败 ${s.current.opponents} 名不同对手。` : '';
    this.content.append(top, nav, node('p', 'military-note', '入选条件 · ' + rules[board] + progress),
      node('div', 'military-line', '我的排名 ' + (data?.place ?? '—') + '　' + labels[board] + ' ' + s.current[board] +
        '　' + (eligibleForTitle(board, s.current) ? '已达标' : '未达标')));
    const list = node('ol', 'military-list');
    if (!data?.rows.length) list.append(node('li', '', data ? '本周暂无记录' :
      this.boardFailed ? '暂时无法读取周榜，请点击刷新。' : '正在读取周榜…'));
    data?.rows.forEach((row, i) => {
      const line = node('li', 'military-line');
      line.append(node('b', '', String(i + 1)), node('span', '', row.name),
        node('span', '', row.eligible ? '达标' : ''), node('strong', '', String(row.score)));
      list.append(line);
    });
    this.content.append(list, node('p', 'military-note', '展示前 30 名。每周一 0 点（北京）依次评选三项荣誉，重复获奖顺延，称号保留一周。'));
  }

  private supply(s: MilitaryStatus): void {
    const current = s.current, needed = Math.max(0, MILITARY_SUPPLY_MIN - current.total);
    const rank = current.claimed ? current.claimedRank : s.rank;
    this.content.append(node('h3', '', rank === undefined ? '本周补给' :
      MILITARY_RANKS[rank].name + (current.claimed ? ' · 领取时军衔' : ' · 每周补给')),
      node('p', 'military-note', '本周军功 ' + current.total + ' / ' + MILITARY_SUPPLY_MIN + '　每周一 0 点（北京）刷新'));
    const items = node('div', 'military-supplies');
    for (const [item, count] of rank === undefined ? [] : militarySupplyItems(rank)) {
      const line = node('div', 'military-line military-item');
      line.append(itemIcon(item), node('span', '', ITEMS[item].name), node('b', '', '× ' + count));
      items.append(line);
    }
    const claim = button(current.claimed ? '本周已领取' : this.waiting ? '正在确认…' : needed ?
      '还需 ' + needed + ' 军功' : this.near ? '领取军需' : '前往战团导师', () => {
      if (!this.near) { this.close(); this.visit('supply'); return; }
      this.waiting = this.send({ t: 'claimMilitary', week: s.week });
      if (!this.waiting) this.error('连接已断开，请重新进入。');
      this.render();
    }, 'story-primary military-claim');
    claim.disabled = this.waiting || current.claimed || needed > 0 || s.rank === undefined;
    this.content.append(items, node('p', 'military-note', '本村战团导师每周发放一次，按领取时的军衔结算。晋升不补差，未领不结转。'), claim);
  }
}
