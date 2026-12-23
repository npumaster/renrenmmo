import { CLASS_INFO, CLASS_NAMES } from '@mmo/shared';
import {
  PARTY_ACTIVITY_NAMES, PARTY_ACTIVITIES, PARTY_SIZE, PARTY_RECRUIT_NOTE_LIMIT, MAX_LEVEL,
} from '@mmo/shared';
import type {
  ClientMsg, PartyActivity, PartyInvitation, PartyMemberState, PartyRecruitApplicant, PartyRecruitPost, PartyState,
} from '@mmo/shared';
import { GameSelect } from './gameSelect';
import { updateMeterFill } from './ui';

export type PartyRequest = Extract<ClientMsg, {
  t: 'partyCreate' | 'partyInvite' | 'partyReply' | 'partyLeave' | 'partyKick' | 'partyTransfer'
  | 'partyRecruitCreate' | 'partyRecruitCancel' | 'partyRecruitApply' | 'partyRecruitJoin' | 'partyRecruitDecide'
  | 'lootMode';
}>;

interface MemberRow {
  element: HTMLElement; name: HTMLElement; meta: HTMLElement; badge: HTMLElement;
  health: HTMLElement; menu: HTMLDetailsElement; transfer: HTMLButtonElement;
}
interface RecruitRow { element: HTMLElement; title: HTMLElement; meta: HTMLElement; note: HTMLElement; join: HTMLButtonElement }

/** 头像下的常驻折叠面板；保留 DOM，血量与招募更新不打断输入、菜单或滚动。 */
export class PartyPanel {
  readonly element = node('section', 'party-panel');
  onAction: ((msg: PartyRequest) => void) | null = null;
  onOpen: (() => void) | null = null;
  onClose: (() => void) | null = null;
  private state: PartyState | null = null;
  private posts: PartyRecruitPost[] = [];
  private applications: PartyRecruitApplicant[] = [];
  private applicationPostId = 0;
  private tab: 'party' | 'recruit' = 'party';
  private invitation: PartyInvitation | null = null;
  private creating = false;
  private readonly toggleButton = actionButton('', () => this.toggle(), 'party-toggle');
  private readonly count = node('span', 'party-count');
  private readonly notice = node('span', 'party-notice');
  private readonly arrow = node('span', 'party-arrow');
  private readonly content = node('div', 'party-content');
  private readonly partyTab = actionButton('我的队伍', () => this.selectTab('party'), 'party-tab');
  private readonly recruitTab = actionButton('招募板', () => this.selectTab('recruit'), 'party-tab');
  private readonly partyBody = node('div', 'party-body');
  private readonly recruitBody = node('div', 'party-body');
  private readonly invitationCard = node('div', 'party-invitation');
  private readonly invitationText = node('span');
  private readonly empty = node('div', 'party-start');
  private readonly createButton = actionButton('创建队伍', () => this.createParty(), 'primary');
  private readonly publishShortcut = actionButton('发布招募', () => this.openPublish(), 'primary party-publish-shortcut');
  private readonly members = node('div', 'party-members');
  private readonly lootMode = actionButton('', () => this.toggleLootMode(), 'party-loot-mode');
  private readonly memberRows = new Map<number, MemberRow>();
  private readonly footer = node('div', 'party-footer');
  private composing = false;
  private readonly recruitHint = node('p', 'party-empty', '想发布招募？先在“我的队伍”创建队伍。下方可申请加入本阵营队伍。');
  private readonly formDetails = node('details', 'party-publish');
  private readonly form = node('form', 'party-recruit-form');
  private readonly activity = new GameSelect('活动类型');
  private readonly missing = new GameSelect('招募人数');
  private capacity = -1;
  private readonly minLevel = node('input');
  private readonly note = node('input');
  private readonly directJoin = node('input');
  private readonly ownPost = node('div', 'party-recruit-own');
  private readonly ownPostTitle = node('strong');
  private readonly cancelPost = actionButton('下架', () => this.onAction?.({ t: 'partyRecruitCancel' }), 'danger');
  private readonly applicantList = node('div', 'party-applicants');
  private readonly applicantRows = new Map<number, { element: HTMLElement; label: HTMLElement }>();
  private readonly recruitList = node('div', 'party-recruit-list');
  private readonly recruitRows = new Map<number, RecruitRow>();
  private readonly recruitEmpty = node('p', 'party-empty', '暂时没有其他队伍的招募。');

  constructor() {
    this.element.id = 'party-panel';
    this.element.setAttribute('role', 'region');
    this.element.setAttribute('aria-label', '队伍');
    const header = node('header', 'party-header');
    this.arrow.setAttribute('aria-hidden', 'true');
    this.notice.setAttribute('role', 'status');
    this.toggleButton.append(node('strong', 'party-title', '队伍'), this.count, this.notice, this.arrow);
    this.toggleButton.setAttribute('aria-controls', 'party-content');
    const recruit = actionButton('招募', () => { this.selectTab('recruit'); this.show(); }, 'party-recruit-shortcut');
    recruit.setAttribute('aria-label', '查看队伍招募板');
    header.append(this.toggleButton, recruit);
    const tabs = node('div', 'party-tabs');
    tabs.append(this.partyTab, this.recruitTab);
    this.content.id = 'party-content';
    this.content.hidden = true;
    this.content.append(tabs, this.partyBody, this.recruitBody);
    this.element.append(header, this.content);

    // keyup 仍到达游戏，确保先按住的 WASD 能正常松开。
    this.element.addEventListener('keydown', ev => {
      ev.stopPropagation();
      if (ev.key === 'Escape' && !ev.isComposing && ev.keyCode !== 229) {
        ev.preventDefault(); this.hide(); this.toggleButton.focus({ preventScroll: true });
      }
    });
    for (const type of ['pointerdown', 'click', 'dblclick', 'wheel', 'contextmenu']) {
      this.element.addEventListener(type, ev => ev.stopPropagation());
    }
    this.element.addEventListener('pointerdown', ev => {
      // 在点击完成前保留软键盘，防止招募表单按钮随键盘收起而移出手指位置。
      if (ev.target instanceof Element && ev.target.closest('button') &&
          document.activeElement instanceof HTMLInputElement && this.element.contains(document.activeElement)) ev.preventDefault();
    });
    this.element.addEventListener('compositionstart', () => { this.composing = true; });
    this.element.addEventListener('compositionend', () => { this.composing = false; });
    this.element.addEventListener('focusout', () => { this.composing = false; });

    const inviteActions = node('div', 'party-inline-actions');
    inviteActions.append(actionButton('接受', () => this.reply(true)), actionButton('拒绝', () => this.reply(false), 'danger'));
    this.invitationCard.append(this.invitationText, inviteActions);
    const startActions = node('div', 'party-inline-actions');
    startActions.append(this.createButton, actionButton('查看招募', () => { this.selectTab('recruit'); this.show(); }));
    this.empty.append(node('p', 'party-empty', '先创建队伍，再邀请伙伴或发布招募。'), startActions);
    this.footer.append(actionButton('离开队伍', () => this.onAction?.({ t: 'partyLeave' }), 'danger'));
    this.partyBody.append(this.invitationCard, this.empty, this.members, this.lootMode, this.publishShortcut, this.footer);

    this.activity.setOptions(PARTY_ACTIVITIES.map(value => ({ value, label: PARTY_ACTIVITY_NAMES[value] })));
    this.activity.value = PARTY_ACTIVITIES[0];
    this.minLevel.type = 'number';
    this.minLevel.min = '1'; this.minLevel.max = String(MAX_LEVEL); this.minLevel.step = '1';
    this.minLevel.required = true; this.minLevel.value = '1';
    this.minLevel.setAttribute('aria-label', '最低等级');
    this.note.type = 'text'; this.note.maxLength = PARTY_RECRUIT_NOTE_LIMIT;
    this.note.placeholder = '备注（可选）'; this.note.setAttribute('aria-label', '招募备注');
    this.directJoin.type = 'checkbox';
    const openLabel = node('label', 'party-direct-join');
    openLabel.append(this.directJoin, document.createTextNode('允许直接加入'));
    const row = node('div', 'party-form-row');
    row.append(this.activity.element, this.missing.element);
    const levelLabel = node('label', 'party-level-label', '最低等级');
    levelLabel.append(this.minLevel);
    const publish = actionButton('发布招募', () => {}, 'primary');
    publish.type = 'submit';
    this.form.append(row, levelLabel, this.note, openLabel, publish);
    this.form.onsubmit = ev => {
      ev.preventDefault();
      if (this.composing || !this.isLeader() || this.capacity <= 0) return;
      this.onAction?.({ t: 'partyRecruitCreate', activity: this.activity.value as PartyActivity,
        missing: Number(this.missing.value), minLevel: Number(this.minLevel.value), note: this.note.value,
        open: this.directJoin.checked });
    };
    this.formDetails.append(node('summary', '', '发布招募'), this.form);
    this.ownPost.append(this.ownPostTitle, this.cancelPost, this.applicantList);
    this.recruitBody.append(this.recruitHint, this.formDetails, this.ownPost,
      node('div', 'party-section-label', '本阵营招募'), this.recruitEmpty, this.recruitList);
    this.render();
  }

  get open(): boolean { return !this.content.hidden; }
  show(): void {
    if (this.open || this.element.hidden) return;
    this.content.hidden = false; this.renderHeader(); this.onOpen?.();
  }
  hide(): void {
    this.closeControls();
    if (!this.open) return;
    this.content.hidden = true; this.renderHeader(); this.onClose?.();
  }
  toggle(): void { if (this.open) this.hide(); else this.show(); }

  /** 模态窗口暂时遮住小面板，关闭窗口后恢复原来的展开状态。 */
  setVisible(visible: boolean): void {
    if (!visible) this.closeControls();
    this.element.hidden = !visible;
  }
  reset(): void {
    this.hide(); this.state = null; this.invitation = null; this.posts = []; this.applications = [];
    this.applicationPostId = 0; this.creating = false; this.clearDrafts(); this.selectTab('party'); this.render();
  }
  setState(state: PartyState | null): void {
    const created = this.creating && !!state;
    if (state?.partyId !== this.state?.partyId) {
      this.clearDrafts(); this.applications = []; this.applicationPostId = 0;
    }
    this.state = state;
    if (state) { this.invitation = null; this.creating = false; }
    this.render();
    if (created) this.openPublish();
  }
  error(): void {
    if (!this.creating) return;
    this.creating = false; this.render();
  }
  setRecruit(posts: PartyRecruitPost[]): void { this.posts = posts; this.renderRecruit(); this.renderHeader(); }
  setApplications(postId: number, applicants: PartyRecruitApplicant[]): void {
    this.applicationPostId = postId; this.applications = applicants; this.renderRecruit(); this.renderHeader();
  }
  showInvitation(invitation: PartyInvitation): void {
    this.invitation = invitation; this.renderInvitation(); this.renderHeader();
  }
  update(serverNow: number): void {
    if (this.invitation && serverNow >= this.invitation.expiresAt) {
      this.invitation = null; this.renderInvitation(); this.renderHeader();
    }
  }
  private selectTab(tab: 'party' | 'recruit'): void {
    if (this.tab !== tab) this.closeControls();
    this.tab = tab;
    this.partyBody.hidden = tab !== 'party'; this.recruitBody.hidden = tab !== 'recruit';
    this.partyTab.setAttribute('aria-pressed', String(tab === 'party'));
    this.recruitTab.setAttribute('aria-pressed', String(tab === 'recruit'));
  }
  private render(): void {
    this.renderInvitation(); this.empty.hidden = !!this.state;
    this.createButton.disabled = this.creating;
    this.createButton.textContent = this.creating ? '创建中…' : '创建队伍';
    this.members.hidden = this.lootMode.hidden = this.footer.hidden = !this.state;
    const mode = this.state?.lootMode ?? 'random';
    this.lootMode.textContent = mode === 'random' ? '掉落：随机分配' : '掉落：全员拾取';
    this.lootMode.disabled = !this.isLeader();
    this.lootMode.title = this.isLeader() ? '点击切换掉落分配模式' : '只有队长能改掉落分配模式';
    reconcile(this.members, this.memberRows, this.state?.members ?? [], m => m.characterId,
      m => this.createMember(m.characterId), (row, member) => this.updateMember(row, member));
    this.renderRecruit(); this.selectTab(this.tab); this.renderHeader();
  }
  private renderHeader(): void {
    this.count.textContent = this.state ? `${this.state.members.length}/${PARTY_SIZE}` : '未组队';
    const applications = this.isLeader() && this.posts.some(p => p.partyId === this.state?.partyId && p.postId === this.applicationPostId)
      ? this.applications.length : 0;
    const alerts = [this.invitation ? '邀请' : '', applications ? `申请 ${applications}` : ''].filter(Boolean);
    this.notice.textContent = alerts.length ? String(Number(!!this.invitation) + applications) : '';
    this.notice.hidden = !alerts.length; this.notice.setAttribute('aria-label', alerts.join('，'));
    this.toggleButton.title = `${this.open ? '收起' : '展开'}队伍${alerts.length ? ` · ${alerts.join('，')}` : ''}`;
    this.toggleButton.setAttribute('aria-label', this.toggleButton.title);
    this.toggleButton.setAttribute('aria-expanded', String(this.open));
    this.element.classList.toggle('expanded', this.open);
    this.partyTab.textContent = this.invitation ? '我的队伍 · 邀请' : '我的队伍';
    this.recruitTab.textContent = applications ? `招募板 · ${applications}` : '招募板';
  }
  private renderInvitation(): void {
    this.invitationCard.hidden = !this.invitation;
    this.invitationText.textContent = this.invitation ? `${this.invitation.fromName} · Lv.${this.invitation.fromLevel} 邀请你组队` : '';
  }
  private reply(accept: boolean): void {
    if (!this.invitation) return;
    this.onAction?.({ t: 'partyReply', inviteId: this.invitation.inviteId, accept });
    this.invitation = null; this.renderInvitation(); this.renderHeader();
  }
  private createMember(characterId: number): MemberRow {
    const element = node('div', 'party-member');
    const name = node('strong', 'party-member-name');
    const meta = node('span', 'party-member-meta');
    const badge = node('span', 'party-member-badge');
    const track = node('div', 'party-health'), health = node('span');
    track.append(health);
    const menu = node('details', 'party-member-menu');
    const transfer = actionButton('转让队长', () => this.onAction?.({ t: 'partyTransfer', characterId }));
    const actions = node('div', 'party-inline-actions');
    actions.append(transfer, actionButton('移出队伍', () => this.onAction?.({ t: 'partyKick', characterId }), 'danger'));
    menu.append(node('summary', '', '管理'), actions);
    const heading = node('div', 'party-member-heading');
    heading.append(name, badge);
    element.append(heading, meta, track, menu);
    return { element, name, meta, badge, health, menu, transfer };
  }
  private updateMember(row: MemberRow, member: PartyMemberState): void {
    row.name.textContent = member.classId ? `${CLASS_INFO[member.classId].symbol} ${member.name}` : member.name;
    row.name.title = member.classId ? `${member.name} · ${CLASS_NAMES[member.classId]} · ${CLASS_INFO[member.classId].role}` : member.name;
    row.meta.textContent = `Lv.${member.level} · ${member.hp}/${member.maxHp}`;
    row.badge.textContent = [member.leader ? '队长' : '', member.dead ? '倒地' : !member.online ? '离线' : ''].filter(Boolean).join(' · ');
    row.element.classList.toggle('offline', !member.online); row.element.classList.toggle('dead', member.dead);
    updateMeterFill(row.health, member.hp / Math.max(1, member.maxHp));
    row.menu.hidden = !this.isLeader() || member.characterId === this.state?.selfCharacterId;
    if (row.menu.hidden) row.menu.open = false;
    row.transfer.disabled = !member.online;
  }
  private renderRecruit(): void {
    const own = this.posts.find(p => p.partyId === this.state?.partyId);
    const capacity = PARTY_SIZE - (this.state?.members.length ?? 0);
    this.publishShortcut.hidden = !this.isLeader() || !!own || capacity <= 0;
    if (capacity !== this.capacity) {
      this.capacity = capacity;
      const previous = Number(this.missing.value) || 1;
      this.missing.setOptions(Array.from({ length: Math.max(1, capacity) }, (_, i) => ({ value: String(i + 1), label: `缺 ${i + 1} 人` })));
      this.missing.value = String(Math.max(1, Math.min(previous, capacity)));
    }
    this.recruitHint.hidden = !!this.state;
    this.formDetails.hidden = !this.isLeader() || !!own || capacity <= 0;
    if (this.formDetails.hidden) { this.activity.close(); this.missing.close(); }
    this.ownPost.hidden = !own;
    this.ownPostTitle.textContent = own ? `本队招募：${PARTY_ACTIVITY_NAMES[own.activity]} · 缺 ${own.missing} 人` : '';
    this.cancelPost.hidden = !this.isLeader();
    const applicants = own && this.isLeader() && own.postId === this.applicationPostId ? this.applications : [];
    reconcile(this.applicantList, this.applicantRows, applicants, a => a.characterId, applicant => {
      const element = node('div', 'party-applicant'), label = node('span');
      const decide = (accept: boolean): void => {
        const post = this.posts.find(p => p.partyId === this.state?.partyId);
        if (post && this.isLeader()) this.onAction?.({ t: 'partyRecruitDecide', postId: post.postId, applicantId: applicant.characterId, accept });
      };
      const actions = node('div', 'party-inline-actions');
      actions.append(actionButton('同意', () => decide(true)), actionButton('拒绝', () => decide(false), 'danger'));
      element.append(label, actions);
      return { element, label };
    }, (row, applicant) => { row.label.textContent = `${applicant.name} · Lv.${applicant.level}`; });
    const posts = this.posts.filter(p => p.partyId !== this.state?.partyId);
    this.recruitEmpty.hidden = posts.length > 0;
    reconcile(this.recruitList, this.recruitRows, posts, p => p.postId, post => {
      const element = node('div', 'party-recruit-card'), title = node('strong');
      const meta = node('span', 'party-member-meta'), note = node('p');
      const join = actionButton('', () => {
        const current = this.posts.find(p => p.postId === post.postId);
        if (!current || this.state) return;
        this.onAction?.({ t: current.open ? 'partyRecruitJoin' : 'partyRecruitApply', postId: current.postId });
      });
      element.append(title, meta, note, join);
      return { element, title, meta, note, join };
    }, (row, post) => {
      row.title.textContent = `${post.leaderName} · ${PARTY_ACTIVITY_NAMES[post.activity]}`;
      row.meta.textContent = `缺 ${post.missing} 人 · Lv.${post.minLevel}+ · ${post.open ? '直接加入' : '需审批'}`;
      row.note.textContent = post.note; row.note.hidden = !post.note;
      row.join.textContent = post.open ? '加入' : '申请'; row.join.disabled = !!this.state;
      row.join.title = this.state ? '请先离开当前队伍' : '';
    });
  }
  private isLeader(): boolean {
    return !!this.state && this.state.selfCharacterId === this.state.leaderId;
  }
  /** 只提交意图，模式以服务器随 partyState 下发的为准。 */
  private toggleLootMode(): void {
    if (!this.state || !this.isLeader()) return;
    this.onAction?.({ t: 'lootMode', mode: this.state.lootMode === 'random' ? 'free' : 'random' });
  }
  private createParty(): void {
    if (this.state || this.creating || !this.onAction) return;
    this.creating = true;
    this.render();
    this.onAction({ t: 'partyCreate' });
  }
  private openPublish(): void {
    if (!this.isLeader()) return;
    this.selectTab('recruit'); this.show();
    if (!this.formDetails.hidden) this.formDetails.open = true;
  }
  private closeControls(): void {
    this.activity.close(); this.missing.close();
    for (const row of this.memberRows.values()) row.menu.open = false;
    if (this.content.contains(document.activeElement)) (document.activeElement as HTMLElement).blur();
  }
  private clearDrafts(): void {
    this.note.value = ''; this.minLevel.value = '1'; this.directJoin.checked = false;
    this.activity.value = PARTY_ACTIVITIES[0]; this.missing.value = '1'; this.formDetails.open = false;
    this.closeControls();
  }
}

function node<K extends keyof HTMLElementTagNameMap>(tag: K, className = '', text = ''): HTMLElementTagNameMap[K] {
  const element = document.createElement(tag);
  element.className = className;
  if (text) element.textContent = text;
  return element;
}
function actionButton(text: string, onclick: () => void, kind = ''): HTMLButtonElement {
  const button = node('button', `party-action ${kind}`.trim(), text);
  button.type = 'button'; button.onclick = onclick;
  return button;
}
/** 只增删实际变化的记录；同一成员的血量变化不能重挂正在聚焦的控件。 */
function reconcile<T, R extends { element: HTMLElement }>(
  parent: HTMLElement, rows: Map<number, R>, values: readonly T[], key: (value: T) => number,
  create: (value: T) => R, update: (row: R, value: T) => void,
): void {
  const ids = new Set(values.map(key));
  for (const [id, row] of rows) if (!ids.has(id)) { row.element.remove(); rows.delete(id); }
  values.forEach((value, index) => {
    const id = key(value);
    let row = rows.get(id);
    if (!row) { row = create(value); rows.set(id, row); }
    update(row, value);
    if (parent.children[index] !== row.element) parent.insertBefore(row.element, parent.children[index] ?? null);
  });
}
