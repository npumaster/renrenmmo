import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import * as THREE from 'three';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import {
  bountyOfficerPosition, emptyMap, questSnapshot, readQuestState, WEEKLY_SLOTS, weeklyOffer, weeklyOffers,
} from '@mmo/shared';
import type { QuestSnapshot } from '@mmo/shared';
import type { Hud } from '../src/hud';
import { QuestView } from '../src/questView';

// 任务界面只用到一小块 DOM；模型、物品和剧情对话在这里换成空壳，单独验证悬赏的显示规则。
vi.mock('../src/entities', async () => {
  const { Group } = await import('three');
  return { EntityView: class { readonly root = new Group(); place() {} turnTo() {} update() {} say() {} dispose() {} } };
});
vi.mock('../src/drops', () => ({ loadItemModel: async () => null }));
vi.mock('../src/storyDialog', () => ({
  StoryDialog: class { open = false; field = null; anchor = null; setState() {} show() {} close() {} dispose() {} },
}));

function parse(selector: string): { tag?: string; classes: string[]; attr?: string; value?: string } {
  const match = /^([a-z]+)?((?:\.[\w-]+)*)(?:\[([\w-]+)(?:="([^"]*)")?\])?$/.exec(selector);
  if (!match) throw new Error(`测试用的选择器不支持：${selector}`);
  return { tag: match[1], classes: match[2]!.split('.').filter(Boolean), attr: match[3], value: match[4] };
}

class FakeElement {
  readonly children: FakeElement[] = [];
  readonly dataset: Record<string, string> = {};
  readonly attributes: Record<string, string> = {};
  readonly style: Record<string, string> = {};
  parent: FakeElement | null = null;
  className = '';
  hidden = false;
  disabled = false;
  type = '';
  title = '';
  scrollTop = 0;
  onclick: (() => void) | null = null;
  private text = '';

  constructor(readonly tagName: string) {}

  get childElementCount(): number { return this.children.length; }

  set textContent(value: string) {
    this.text = value;
    for (const child of this.children) child.parent = null;
    this.children.length = 0;
  }

  get textContent(): string { return this.text + this.children.map((child) => child.textContent).join(''); }

  append(...nodes: FakeElement[]): void {
    for (const node of nodes) { node.parent = this; this.children.push(node); }
  }

  replaceChildren(...nodes: FakeElement[]): void {
    for (const child of this.children) child.parent = null;
    this.children.length = 0;
    this.append(...nodes);
  }

  insertBefore(node: FakeElement, before: FakeElement | null): void {
    node.parent = this;
    const index = before ? this.children.indexOf(before) : -1;
    if (index < 0) this.children.push(node); else this.children.splice(index, 0, node);
  }

  setAttribute(name: string, value: string): void { this.attributes[name] = value; }

  remove(): void {
    const index = this.parent ? this.parent.children.indexOf(this) : -1;
    if (index >= 0) this.parent!.children.splice(index, 1);
    this.parent = null;
  }

  scrollIntoView(): void {}

  matches(selector: string): boolean {
    const { tag, classes, attr, value } = parse(selector);
    if (tag && tag !== this.tagName) return false;
    const own = this.className.split(/\s+/);
    if (classes.some((name) => !own.includes(name))) return false;
    if (!attr) return true;
    const data = attr.startsWith('data-');
    const key = data ? attr.slice(5).replace(/-([a-z])/g, (_, letter: string) => letter.toUpperCase()) : attr;
    const stored = data ? this.dataset[key] : this.attributes[key];
    return stored !== undefined && (value === undefined || stored === value);
  }

  closest(selector: string): FakeElement | null {
    for (let node: FakeElement | null = this; node; node = node.parent) if (node.matches(selector)) return node;
    return null;
  }

  querySelector(selector: string): FakeElement | null { return this.querySelectorAll(selector)[0] ?? null; }

  querySelectorAll(selector: string): FakeElement[] {
    const found: FakeElement[] = [];
    const walk = (node: FakeElement): void => {
      for (const child of node.children) {
        if (child.matches(selector)) found.push(child);
        walk(child);
      }
    };
    walk(this);
    return found;
  }
}

const CHARACTER_ID = 7;
const map = emptyMap(256);
const officer = bountyOfficerPosition(map.size, 'stonewatch');
const far = { x: officer.x + 40, z: officer.z + 40 };

function makeState(): QuestSnapshot {
  const quests = readQuestState(undefined, 15);
  quests.storyChapter = 1;
  return questSnapshot(quests, CHARACTER_ID);
}

function accept(state: QuestSnapshot, slot: number): void {
  const weekly = state.weekly;
  const offer = weeklyOffer(CHARACTER_ID, weekly.week, slot, weekly.revisions[slot]!, weekly.levels[slot]!);
  weekly.accepted.push({ offerId: offer.id, slot, offer, count: 0, ...(offer.kind === 'patrol' ? { visited: [] } : {}) });
  weekly.offers = weeklyOffers(weekly, CHARACTER_ID);
}

function close(state: QuestSnapshot, slot: number, how: 'deliver' | 'abandon'): void {
  const weekly = state.weekly;
  const entry = weekly.accepted.find((progress) => progress.slot === slot)!;
  weekly.accepted = weekly.accepted.filter((progress) => progress.slot !== slot);
  if (how === 'deliver') weekly.delivered.push(entry.offerId); else weekly.abandoned.push(slot);
  weekly.offers = weeklyOffers(weekly, CHARACTER_ID);
}

function setup(state: QuestSnapshot) {
  const hud = { quest: new FakeElement('section'), setQuestMarkers: vi.fn() } as unknown as Hud;
  const view = new QuestView(map, 'stonewatch', hud, new THREE.Scene(), {} as never, {} as never, undefined,
    vi.fn(), { findPath: () => null, lineOfSight: () => true }, () => true, () => {}, () => 15);
  view.setState(state);
  const at = (point: { x: number; z: number }) => view.update(point.x, point.z, 0, false, 0);
  const weekly = view['weekly'] as unknown as FakeElement;
  const mine = weekly.querySelector('.quest-weekly-mine')!;
  const board = view['weeklyBoard'] as unknown as FakeElement;
  return { view, at, weekly, mine, board };
}

beforeEach(() => {
  vi.stubGlobal('document', { createElement: (tag: string) => new FakeElement(tag) });
  vi.spyOn(GLTFLoader.prototype, 'loadAsync').mockResolvedValue({ scene: new THREE.Group() } as never);
});

afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

it('日志标题和数值可以独立排版，保留原有的章节顺序和换行', () => {
  const { view } = setup(makeState());
  const story = view['story'];
  expect(story.querySelector('.quest-title')?.textContent).toBe('第 2 章 · 浑浊之水');
  expect(story.querySelector('.quest-progress')?.textContent).toMatch(/^\n击败 .+ 0\/\d+/);
  expect(view['offers'].querySelector('.quest-reward')?.textContent).toContain('经验');
});

describe('冒险日志里的每周悬赏', () => {
  it('交互条件不变时不遍历按钮，起停、离开范围与任务同步都能刷新', () => {
    const { view, at, board } = setup(makeState());
    at(officer);
    const query = vi.spyOn(view['offers'], 'querySelectorAll');
    at(officer); at(officer);
    expect(query).not.toHaveBeenCalled();
    view.update(officer.x, officer.z, 0, false, 0, true);
    expect(board.querySelectorAll('button[data-weekly-action="accept"]').every(b => b.disabled)).toBe(true);
    at(officer);
    expect(query).toHaveBeenCalledTimes(2);
    at(far);
    expect(board.hidden).toBe(true);
    view.setState(makeState());
    expect(query).toHaveBeenCalledTimes(4);
  });

  it('一条都没接时整块不显示，走到悬赏官身边才展开完整的六条板面', () => {
    const { at, weekly, board } = setup(makeState());
    at(far);
    expect(weekly.hidden).toBe(true);
    at(officer);
    expect(weekly.hidden).toBe(false);
    expect(board.hidden).toBe(false);
    const acceptButtons = board.querySelectorAll('button[data-weekly-action="accept"]');
    expect(acceptButtons).toHaveLength(WEEKLY_SLOTS);
    expect(acceptButtons.every((button) => !button.disabled)).toBe(true);
    at(far);
    expect(weekly.hidden).toBe(true);
  });

  it('接了哪些就只显示哪些，未接的条目只在悬赏官身边出现', () => {
    const state = makeState();
    accept(state, 0); accept(state, 3);
    const { at, weekly, mine, board } = setup(state);
    at(far);
    expect(weekly.hidden).toBe(false);
    expect(mine.querySelectorAll('.quest-row')).toHaveLength(2);
    expect(mine.querySelectorAll('button[data-weekly-action="turnIn"]').map((button) => button.dataset.offerId))
      .toEqual(state.weekly.accepted.map((entry) => String(entry.offerId)));
    expect(board.hidden).toBe(true);
    expect(board.querySelectorAll('button[data-weekly-action="accept"]')).toHaveLength(WEEKLY_SLOTS - 2);
    at(officer);
    expect(board.hidden).toBe(false);
  });

  it('已交付的保留标记，已放弃的槽位只在悬赏官身边显示', () => {
    const state = makeState();
    accept(state, 1); close(state, 1, 'deliver');
    accept(state, 2); close(state, 2, 'abandon');
    const { at, weekly, mine, board } = setup(state);
    at(far);
    expect(weekly.hidden).toBe(false);
    expect(mine.querySelectorAll('.quest-row')).toHaveLength(1);
    expect(mine.textContent).toContain('已交付');
    expect(mine.textContent).not.toContain('已放弃');
    at(officer);
    expect(board.textContent).toContain('已放弃');
    expect(board.querySelectorAll('button[data-weekly-action="accept"]')).toHaveLength(WEEKLY_SLOTS - 2);
  });

  it('上周遗留的条目本周没接任何悬赏也照常显示', () => {
    const state = makeState();
    const offer = weeklyOffer(CHARACTER_ID, state.weekly.week, 4, state.weekly.revisions[4]!, state.weekly.levels[4]!);
    state.weekly.carried.push({
      offerId: offer.id, slot: offer.slot, offer, count: offer.required, carried: true,
      ...(offer.kind === 'patrol' ? { visited: [...offer.sites!] } : {}),
    });
    const { at, weekly, mine } = setup(state);
    at(far);
    expect(weekly.hidden).toBe(false);
    expect(mine.textContent).toContain('上周遗留');
    expect(mine.querySelectorAll('button[data-weekly-action="abandon"]')).toHaveLength(0);
    expect(mine.querySelectorAll('button[data-weekly-action="turnIn"]')).toHaveLength(1);
  });
});
