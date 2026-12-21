import { afterEach, expect, it, vi } from 'vitest';
import type { DuelRequest, DuelState } from '@mmo/shared';
import { DuelPanel } from '../src/duelPanel';

const identity = { duelId: 1, opponentId: 2, opponentName: '乙' };
const active: DuelState = { ...identity, phase: 'active', until: 300000 };

/** 仅替换显示节点与发送出口，状态转换仍调用真实面板。 */
function setup() {
  const node = () => ({ textContent: '', hidden: false, disabled: false });
  const element = node(), text = node(), feedback = node(), timer = node(), action = node();
  const sent: DuelRequest[] = [];
  const panel: DuelPanel = Object.create(DuelPanel.prototype);
  Object.assign(panel, { element, text, feedback, timer, action, accept: node(), decline: node(), countdown: node(),
    invitation: node(), dialog: { open: false }, state: null, waiting: false, seconds: -1, resultUntil: 0,
    errorUntil: 0, send: (msg: DuelRequest) => { sent.push(msg); return true; } });
  return { panel, element, text, feedback, timer, action, sent,
    act: () => Reflect.get(panel, 'act').call(panel) };
}

afterEach(() => vi.restoreAllMocks());

it('单挑结果到期后只隐藏一次，下一次错误仍能正常显示和到期', () => {
  let now = 1000;
  vi.spyOn(performance, 'now').mockImplementation(() => now);
  const { panel, element } = setup();
  const write = vi.fn();
  Object.defineProperty(element, 'hidden', { set: write });
  panel.receive({ ...identity, phase: 'ended', reason: 'defeated', result: 'win' });
  now = 7100;
  panel.frame(now);
  panel.frame(now + 1);
  panel.error('邀请已经失效。');
  now = 13200;
  panel.frame(now);
  panel.frame(now + 1);
  expect(write.mock.calls).toEqual([[false], [true], [false], [true]]);
});

it('撤销与同意同时发生时，迟到的错误不能覆盖已开始的单挑状态或认输入口', () => {
  let now = 1000; vi.spyOn(performance, 'now').mockImplementation(() => now);
  const s = setup();
  s.panel.receive({ ...identity, phase: 'pending', incoming: false, until: 15000 });
  s.act(); expect(s.sent.at(-1)).toEqual({ t: 'duelCancel', duelId: 1 });
  s.panel.receive(active);
  s.panel.error('这份单挑邀请已经失效。');
  expect(s.text.textContent).toBe('正在与 乙 单挑');
  expect(s.feedback.textContent).toBe('这份单挑邀请已经失效。');
  expect(s.feedback.hidden).toBe(false);
  expect(s.action.textContent).toBe('认输'); expect(s.action.disabled).toBe(false);
  now = 8000; s.panel.frame(now);
  expect(s.feedback.hidden).toBe(true); expect(s.element.hidden).toBe(false);
  expect(s.timer.textContent).toBe('4:52');
  s.act(); expect(s.sent.at(-1)).toEqual({ t: 'duelSurrender', duelId: 1 });
});

it('错误回执不能覆盖胜负结果，新状态和重置会清理旧错误', () => {
  const s = setup();
  s.panel.receive({ ...identity, phase: 'ended', reason: 'defeated', result: 'win' });
  const result = s.text.textContent;
  s.panel.error('这份单挑邀请已经失效。');
  expect(s.text.textContent).toBe(result); expect(s.action.hidden).toBe(true);
  s.panel.receive({ ...active, duelId: 2 });
  expect(s.feedback.hidden).toBe(true);
  s.panel.error('连接已断开，单挑操作未发送。');
  s.panel.reset();
  expect(s.feedback.hidden).toBe(true); expect(s.element.hidden).toBe(true);
  s.panel.error('请靠近对方 12 米以内。');
  expect(s.text.textContent).toBe('请靠近对方 12 米以内。');
  expect(s.element.hidden).toBe(false); expect(s.action.hidden).toBe(true);
});
