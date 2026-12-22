import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { CLOSE_ACCOUNT_DISABLED, CLOSE_AUTH_FAILED, CLOSE_MAP_MISMATCH, CLOSE_PASSWORD_CHANGED,
  CLOSE_PASSWORD_UNCERTAIN, CLOSE_REPLACED, CLOSE_SERVER_FULL } from '@mmo/shared';
import { newEntryId, Reconnect } from '../src/reconnect';

beforeEach(() => vi.useFakeTimers());
afterEach(() => { vi.useRealTimers(); vi.restoreAllMocks(); });

it('同一浏览器的两次手动入场使用不同的编号', () => {
  const id = newEntryId();
  expect(id).toMatch(/^[a-f0-9]{32}$/);
  expect(newEntryId()).not.toBe(id);
});

it('临时断线按退避时间重试，覆盖停服和入场期间再次断网', () => {
  vi.spyOn(Math, 'random').mockReturnValue(0.5);
  const start = vi.fn();
  const reconnect = new Reconnect(() => true, start);
  const reasons = [1006, 1001, 1011, 1012, CLOSE_SERVER_FULL, 1014];
  [1000, 2000, 4000, 8000, 12000, 16000].forEach((delay, i) => {
    expect(reconnect.schedule(reasons[i])).toBe(true);
    vi.advanceTimersByTime(delay + 249);
    expect(start).toHaveBeenCalledTimes(i);
    vi.advanceTimersByTime(1);
    expect(start).toHaveBeenCalledTimes(i + 1);
  });
  expect(reconnect.schedule(1006)).toBe(false);
  reconnect.availabilityChanged();
  vi.advanceTimersByTime(60000);
  expect(start).toHaveBeenCalledTimes(6);
});

it('频繁连上又断开不重置次数，稳定运行后重新获得首次重试', () => {
  const retry = vi.fn(), reconnect = new Reconnect(() => true, retry);
  for (let i = 0; i < 6; i++) {
    expect(reconnect.schedule(1006)).toBe(true);
    vi.advanceTimersByTime(17000);
    reconnect.ready();
    vi.advanceTimersByTime(i === 5 ? 30000 : 100);
  }
  expect(reconnect.schedule(1006)).toBe(true);
  vi.advanceTimersByTime(1500);
  expect(retry).toHaveBeenCalledTimes(7);
});

it('离线、切到后台不消耗重试次数，恢复只发起一次，取消后不复活', () => {
  let online = false;
  const retry = vi.fn(), reconnect = new Reconnect(() => online, retry);
  expect(reconnect.schedule(1006)).toBe(true);
  vi.advanceTimersByTime(100000);
  for (let i = 0; i < 8; i++) {
    online = true; reconnect.availabilityChanged();
    online = false; reconnect.availabilityChanged();
    vi.advanceTimersByTime(10000);
  }
  expect(retry).not.toHaveBeenCalled();
  online = true; reconnect.availabilityChanged(); reconnect.availabilityChanged();
  vi.advanceTimersByTime(1000);
  expect(retry).toHaveBeenCalledTimes(1);
  expect(reconnect.schedule(1006)).toBe(true);
  reconnect.reset();
  reconnect.availabilityChanged();
  vi.advanceTimersByTime(50000);
  expect(retry).toHaveBeenCalledTimes(1);
});

it('主动关闭、策略拒绝、顶号、封禁、改密、会话失效和版本不符不重连', () => {
  const retry = vi.fn(), reconnect = new Reconnect(() => true, retry);
  for (const code of [1000, 1008, 1009, CLOSE_REPLACED, CLOSE_AUTH_FAILED, CLOSE_PASSWORD_CHANGED,
    CLOSE_PASSWORD_UNCERTAIN, CLOSE_ACCOUNT_DISABLED, CLOSE_MAP_MISMATCH]) {
    expect(reconnect.schedule(code)).toBe(false);
  }
  reconnect.availabilityChanged();
  vi.advanceTimersByTime(60000);
  expect(retry).not.toHaveBeenCalled();
});
