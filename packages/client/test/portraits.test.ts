import { expect, it, vi } from 'vitest';
import { Box3, Vector3 } from 'three';
import { defaultAppearance, MONSTER_KINDS, skinToneFor } from '@mmo/shared';
import { PortraitQueue, portraitKey, monsterPortraitRequest } from '../src/portraitQueue';
import type { PlayerPortraitRequest, PortraitRequest } from '../src/portraitQueue';
import { portraitFrame, portraitUrl } from '../src/portraits';

const request = (name = '甲'): PlayerPortraitRequest => ({ kind: 'player', name, appearance: defaultAppearance('male') });
const settle = async () => { await Promise.resolve(); await Promise.resolve(); };

it('头像异步编码 PNG，保持数据 URL 缓存格式并报告编码和读取失败', async () => {
  const encoded = 'data:image/png;base64,AQ==';
  const bytes = new Blob([Uint8Array.of(1)], { type: 'image/png' });
  const canvas = {
    toBlob: vi.fn((done: BlobCallback) => done(bytes)),
    toDataURL: vi.fn(),
  };
  const read = () => portraitUrl(canvas as unknown as HTMLCanvasElement);
  class Reader {
    result = encoded;
    onloadend?: () => void;
    readAsDataURL(blob: Blob) { expect(blob).toBe(bytes); this.onloadend?.(); }
  }
  vi.stubGlobal('FileReader', Reader);
  try {
    await expect(read()).resolves.toBe(encoded);
    expect(canvas.toBlob).toHaveBeenCalledWith(expect.any(Function), 'image/png');
    expect(canvas.toDataURL).not.toHaveBeenCalled();
    canvas.toBlob.mockImplementationOnce(done => done(null));
    await expect(read()).rejects.toThrow('头像编码失败');
    vi.spyOn(Reader.prototype, 'readAsDataURL').mockImplementationOnce(() => { throw new Error('读失败'); });
    await expect(read()).rejects.toThrow('读失败');
  } finally {
    vi.unstubAllGlobals();
  }
});

it('只排一个读回，切换目标和取消后的旧结果不覆盖新头像', async () => {
  let finish!: (image: string) => void;
  const render = vi.fn(() => new Promise<string>(resolve => { finish = resolve; }));
  const queue = new PortraitQueue(render), show = vi.fn();
  queue.bind('target', request('甲'), show);
  queue.update(); queue.update();
  expect(render).toHaveBeenCalledTimes(1);
  queue.bind('target', request('乙'), show);
  finish('甲图'); await settle();
  expect(show).not.toHaveBeenCalledWith('甲图');
  queue.update(); finish('乙图'); await settle();
  expect(show).toHaveBeenLastCalledWith('乙图');
  queue.bind('target', request('丙'), show); queue.update();
  queue.bind('target', null, show); finish('丙图'); await settle();
  expect(show).toHaveBeenLastCalledWith(null);
});

it('本人和目标共享头像，命中缓存不重绘，超出容量淘汰最久未使用的图', async () => {
  const render = vi.fn(async (r: PortraitRequest) => r.kind === 'player' ? r.name : r.monsterKind);
  const queue = new PortraitQueue(render, 2), self = vi.fn(), target = vi.fn();
  queue.bind('self', request(), self); queue.bind('target', request(), target);
  queue.update(); await settle(); queue.update();
  expect(render).toHaveBeenCalledTimes(1);
  expect(self).toHaveBeenLastCalledWith('甲'); expect(target).toHaveBeenLastCalledWith('甲');
  queue.bind('self', null, self);
  for (const name of ['乙', '甲', '丙', '甲']) {
    queue.bind('target', request(name), target); queue.update(); await settle();
  }
  expect(render).toHaveBeenCalledTimes(3);
  queue.bind('target', request('乙'), target); queue.update(); await settle();
  expect(render).toHaveBeenCalledTimes(4);
});

it('八种怪物按物种共享缓存，玩家与怪物不串图；无效种类只显示占位符', async () => {
  const render = vi.fn(async (r: PortraitRequest) => portraitKey(r));
  const queue = new PortraitQueue(render), show = vi.fn();
  for (let round = 0; round < 3; round++) for (const kind of MONSTER_KINDS) {
    queue.bind('target', monsterPortraitRequest(kind), show); queue.update(); await settle();
    expect(show).toHaveBeenLastCalledWith(`monster:${kind}`);
  }
  expect(render).toHaveBeenCalledTimes(8);
  queue.bind('target', request('wolf'), show); queue.update(); await settle();
  expect(show).toHaveBeenLastCalledWith(portraitKey(request('wolf')));
  for (const unknown of [undefined, null, '', 'toString', 'dragon', 5]) {
    expect(monsterPortraitRequest(unknown)).toBeNull();
    queue.bind('target', monsterPortraitRequest(unknown), show);
    expect(show).toHaveBeenLastCalledWith(null);
  }
  queue.update(); await settle();
  expect(render).toHaveBeenCalledTimes(9);
});

it('玩家和怪物加载交错、取消选择或离场时，旧图片不会覆盖新目标', async () => {
  let finish!: (image: string) => void;
  const render = vi.fn(() => new Promise<string>(resolve => { finish = resolve; }));
  const queue = new PortraitQueue(render), show = vi.fn();
  queue.bind('target', request(), show); queue.update();
  queue.bind('target', monsterPortraitRequest('wolf'), show);
  finish('旧玩家图'); await settle();
  expect(show).toHaveBeenLastCalledWith(null);
  queue.update();
  queue.bind('target', monsterPortraitRequest('bull'), show);
  finish('旧狼图'); await settle();
  expect(show).toHaveBeenLastCalledWith(null);
  queue.update(); finish('牛图'); await settle();
  expect(show).toHaveBeenLastCalledWith('牛图');
  queue.bind('target', monsterPortraitRequest('demon'), show); queue.update();
  queue.bind('target', request('乙'), show);
  finish('旧恶魔图'); await settle();
  expect(show).toHaveBeenLastCalledWith(null);
  queue.update(); queue.bind('target', null, show);
  finish('离场玩家图'); await settle();
  expect(show).toHaveBeenLastCalledWith(null);
  queue.bind('target', monsterPortraitRequest('bull'), show);
  expect(show).toHaveBeenLastCalledWith('牛图');
});

it('怪物图片失败后不逐帧或同种切换重试，其他种类仍可加载', async () => {
  const render = vi.fn(async (r: PortraitRequest) => {
    if (r.kind === 'monster' && r.monsterKind === 'wolf') throw new Error('图片不存在');
    return portraitKey(r);
  });
  const queue = new PortraitQueue(render), show = vi.fn();
  queue.bind('target', monsterPortraitRequest('wolf'), show); queue.update(); await settle();
  for (let i = 0; i < 10; i++) queue.update();
  expect(show).toHaveBeenLastCalledWith(null);
  expect(render).toHaveBeenCalledTimes(1);
  queue.bind('target', monsterPortraitRequest('bull'), show); queue.update(); await settle();
  expect(show).toHaveBeenLastCalledWith('monster:bull');
  queue.bind('target', monsterPortraitRequest('wolf'), show); queue.update(); await settle();
  expect(show).toHaveBeenLastCalledWith(null);
  expect(render).toHaveBeenCalledTimes(2);
});

it('失败保留通用头像且不逐帧重试，退出后忽略异步结果', async () => {
  const render = vi.fn(async () => { throw new Error('读回失败'); });
  const queue = new PortraitQueue(render), show = vi.fn();
  queue.bind('self', request(), show); queue.update(); await settle(); queue.update();
  expect(render).toHaveBeenCalledTimes(1);
  expect(show).toHaveBeenLastCalledWith(null);
  queue.bind('self', request('乙'), show); queue.update(); queue.dispose(); show.mockClear(); await settle();
  expect(show).not.toHaveBeenCalled();
});

it('缓存区分发型、身体、肤色；旧色与对应显式预设共用缓存', () => {
  const base = request();
  expect(portraitKey(base)).toBe(portraitKey({ ...base, appearance: { ...base.appearance, skinTone: skinToneFor(base.name) } }));
  for (const appearance of [defaultAppearance('female'), defaultAppearance('male', 'teen'),
    { ...base.appearance, hair: 'beard' }, { ...base.appearance, skinTone: 'skin-8' as const }]) {
    expect(portraitKey({ ...base, appearance })).not.toBe(portraitKey(base));
  }
});

it('头像裁切跟随头颈高度和发型外沿，少年和蓬松发型都保留上边距', () => {
  for (const height of [1.4, 1.6, 1.8]) {
    const head = new Vector3(0, height, 0), neck = new Vector3(0, height - 0.1, 0);
    const hair = new Box3(new Vector3(-0.4, height, -0.2), new Vector3(0.4, height + 0.35, 0.2));
    const frame = portraitFrame(head, neck, hair);
    expect(frame.center.y + frame.span / 2).toBeGreaterThan(hair.max.y);
    expect(frame.center.y - frame.span / 2).toBeLessThan(neck.y);
    expect(frame.span).toBeGreaterThan(hair.max.x - hair.min.x);
  }
});
