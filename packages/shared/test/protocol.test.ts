import { describe, expect, it } from 'vitest';
import {
  AVATAR_BODIES,
  AVATAR_HAIRSTYLES,
  AVATAR_MODELS,
  appearanceAvailable,
  BODY_TYPES,
  compactSnapshotPlayers,
  decodeClientMsg,
  decodeServerMsg,
  decodeSnapshot,
  defaultAppearance,
  encode,
  encodeSnapshot,
  FACTIONS,
  MAP_LAYOUT_VERSION,
  MAX_CONTRACT_OFFER_ID,
  MAX_NAME_LENGTH,
  MAX_TOKEN_LENGTH,
  MAX_TRADE_COUNT,
  patchSnapshotPlayer,
  sanitizeName,
  snapshotByteLength,
} from '../src/index';

describe('protocol', () => {
  it('入场修补只写匹配的邻居，拒绝本人、错位、错号或超过玩家段的偏移', () => {
    const frame = encodeSnapshot({ seq: 3, base: 2, time: 300,
      entities: [[1, 20, 30, 0, 90], [2, 21, 31, 0, 95], [3, 22, 32, 0, 98]] });
    const before = frame.slice(), data = new DataView(frame.buffer, 0, snapshotByteLength(2));
    expect(patchSnapshotPlayer(data, snapshotByteLength(0), [1, 1, 2, 0, 70])).toBe(false);
    expect(patchSnapshotPlayer(data, snapshotByteLength(1) - 1, [2, 1, 2, 0, 70])).toBe(false);
    expect(patchSnapshotPlayer(data, snapshotByteLength(2), [3, 1, 2, 0, 70])).toBe(false);
    expect(patchSnapshotPlayer(data, snapshotByteLength(1), [5, 1, 2, 0, 70])).toBe(false);
    expect(frame).toEqual(before);
    expect(patchSnapshotPlayer(data, snapshotByteLength(1), [2, 23, 33, 2, 0])).toBe(true);
    expect(decodeSnapshot(frame)?.entities).toEqual([[1, 20, 30, 0, 90], [2, 23, 33, 2, 0], [3, 22, 32, 0, 98]]);
  });

  it('压紧玩家段时保留本人、怪物、基线和相邻连接的字节', () => {
    const frame = encodeSnapshot({ seq: 2, base: 1, time: 200,
      entities: Array.from({ length: 9 }, (_, i) => [i + 1, 15, 20, 0, 80000]) });
    const packet = new Uint8Array(frame.length * 3).fill(255);
    const bytes = packet.subarray(frame.length, frame.length * 2);
    bytes.set(frame);
    const size = compactSnapshotPlayers(bytes, snapshotByteLength(7), new Set([3, 6]),
      new Map([[3, [3, 15.12, 20.4, 2, 0]]]));
    expect(size).toBe(snapshotByteLength(3));
    const out = decodeSnapshot(bytes.subarray(0, size + frame.length - snapshotByteLength(7)))!;
    expect(out).toMatchObject({ seq: 2, base: 1, time: 200 });
    expect(out.entities.map(s => s[0])).toEqual([1, 3, 6, 8, 9]);
    expect(out.entities[1]).toEqual([3, 15.12, 20.4, 2, 0]);
    expect(out.entities[2]).toEqual([6, 15, 20, 0, 80000]);
    expect(packet.subarray(0, frame.length).every(n => n === 255)).toBe(true);
    expect(packet.subarray(frame.length * 2).every(n => n === 255)).toBe(true);
  });

  it('键盘和摇杆只接受单一输入标记，停步确认包含序号、采样时间和坐标', () => {
    const move = { t: 'moveTo', x: 8, z: 7, keyboard: true } as const;
    expect(decodeClientMsg(JSON.stringify({ ...move, duration: 1000, speed: 50 }))).toEqual(move);
    const joystick = { t: 'moveTo', x: 8, z: 7, joystick: true } as const;
    expect(decodeClientMsg(JSON.stringify({ ...joystick, duration: 1000, speed: 50 }))).toEqual(joystick);
    expect(decodeClientMsg(JSON.stringify({ ...move, joystick: true }))).toBeNull();
    for (const bad of [false, 1, 'true', null]) {
      expect(decodeClientMsg(JSON.stringify({ ...move, keyboard: bad }))).toBeNull();
      expect(decodeClientMsg(JSON.stringify({ ...joystick, joystick: bad }))).toBeNull();
    }
    const ack = { t: 'moveStopped', seq: 3, time: 75, x: 8.2, z: 7 } as const;
    expect(decodeServerMsg(encode(ack))).toEqual(ack);
    for (const value of [{ seq: 0 }, { time: -1 }, { x: null }, { z: '7' }]) {
      expect(decodeServerMsg(JSON.stringify({ ...ack, ...value }))).toBeNull();
    }
  });

  it('自动重连要求合法的入场编号，保留老客户端的手动进入', () => {
    const join = { t: 'join', token: 'token', mapVersion: MAP_LAYOUT_VERSION } as const;
    const entryId = '0123456789abcdef'.repeat(2);
    for (const msg of [join, { ...join, entryId }, { ...join, entryId, reconnect: true as const }]) {
      expect(decodeClientMsg(encode(msg))).toEqual(msg);
    }
    for (const entryId of [undefined, null, 123, '', 'a'.repeat(31), 'a'.repeat(33), 'z'.repeat(32), ['a'.repeat(32)]]) {
      expect(decodeClientMsg(JSON.stringify({ ...join, entryId, reconnect: true }))).toBeNull();
    }
    for (const reconnect of [false, 0, 'true', {}, null]) {
      expect(decodeClientMsg(JSON.stringify({ ...join, entryId, reconnect }))).toBeNull();
    }
    expect(decodeClientMsg(JSON.stringify({ ...join, entryId, mapVersion: undefined }))).toBeNull();
  });

  it('合法的客户端消息能往返编解码', () => {
    const join = { t: 'join', token: 'abc123', mapVersion: MAP_LAYOUT_VERSION } as const;
    expect(decodeClientMsg(encode(join))).toEqual(join);
    expect(decodeClientMsg(encode({ t: 'moveTo', x: 1.5, z: -2 }))).toEqual({ t: 'moveTo', x: 1.5, z: -2 });
    expect(decodeClientMsg(encode({ t: 'ping', c: 42 }))).toEqual({ t: 'ping', c: 42 });
    expect(decodeClientMsg(encode({ t: 'target', id: 17 }))).toEqual({ t: 'target', id: 17 });
    expect(decodeClientMsg(encode({ t: 'target', id: 0 }))).toEqual({ t: 'target', id: 0 });
    expect(decodeClientMsg(encode({ t: 'target', id: 17, seq: 3 }))).toEqual({ t: 'target', id: 17, seq: 3 });
    expect(decodeClientMsg(encode({ t: 'target', id: 0, seq: 4, stopMove: true })))
      .toEqual({ t: 'target', id: 0, seq: 4, stopMove: true });
    expect(decodeClientMsg(encode({ t: 'use', item: 'potion' }))).toEqual({ t: 'use', item: 'potion' });
    expect(decodeClientMsg(encode({ t: 'equip', item: 'sword', index: 0 }))).toEqual({ t: 'equip', item: 'sword', index: 0 });
    expect(decodeClientMsg(encode({ t: 'unequip', slot: 'mainHand', item: 'sword' }))).toEqual({ t: 'unequip', slot: 'mainHand', item: 'sword' });
    expect(decodeClientMsg(encode({ t: 'swapBag', from: 3, to: 17 }))).toEqual({ t: 'swapBag', from: 3, to: 17 });
    expect(decodeClientMsg(encode({ t: 'buy', item: 'potion', count: 2 }))).toEqual({ t: 'buy', item: 'potion', count: 2 });
    expect(decodeClientMsg(encode({ t: 'sell', item: 'sword', count: 1, index: 0 })))
      .toEqual({ t: 'sell', item: 'sword', count: 1, index: 0 });
    expect(decodeClientMsg(encode({ t: 'sell', item: 'potion', count: 1, index: 7 })))
      .toEqual({ t: 'sell', item: 'potion', count: 1, index: 7 });
    const appearance = defaultAppearance('female', 'regular');
    expect(decodeClientMsg(encode({ t: 'changeAppearance', appearance }))).toEqual({ t: 'changeAppearance', appearance });
    expect(decodeClientMsg(encode({ t: 'target', id: 7, manual: true }))).toEqual({ t: 'target', id: 7, manual: true });
    expect(decodeClientMsg(encode({ t: 'attack', pressed: true }))).toEqual({ t: 'attack', pressed: true });
    expect(decodeClientMsg(encode({ t: 'attack', pressed: true, direction: { x: 0.6, z: 0.8 } })))
      .toEqual({ t: 'attack', pressed: true, direction: { x: 0.6, z: 0.8 } });
    expect(decodeClientMsg(encode({ t: 'attack', pressed: false }))).toEqual({ t: 'attack', pressed: false });
  });

  it('服务端能认出没有地图版本的旧客户端', () => {
    expect(decodeClientMsg('{"t":"join","token":"abc123"}')).toEqual({ t: 'join', token: 'abc123' });
  });

  it('建队请求只接受无参数的意图', () => {
    expect(decodeClientMsg(encode({ t: 'partyCreate' }))).toEqual({ t: 'partyCreate' });
    expect(decodeClientMsg('{"t":"partyCreate","leaderId":1}')).toBeNull();
    expect(decodeClientMsg('{"t":"partyCreate","partyId":2}')).toBeNull();
  });

  it('已删除的战地急救请求会被拒绝', () => {
    expect(decodeClientMsg('{"t":"skill","skill":"firstAid"}')).toBeNull();
  });

  it('拒绝格式不对的客户端消息', () => {
    for (const raw of [
      'not json',
      'null',
      '42',
      '[]',
      '{}',
      '{"t":"unknown"}',
      '{"t":"join"}',
      '{"t":"join","token":5}',
      '{"t":"join","token":""}',
      '{"t":"join","token":"abc123","mapVersion":"2"}',
      '{"t":"join","token":"abc123","mapVersion":null}',
      '{"t":"join","token":"abc123","mapVersion":0}',
      '{"t":"join","token":"abc123","mapVersion":-1}',
      '{"t":"join","token":"abc123","mapVersion":1.5}',
      '{"t":"join","token":"abc123","mapVersion":1e30}',
      '{"t":"join","name":"张三"}',
      `{"t":"join","token":"${'a'.repeat(MAX_TOKEN_LENGTH + 1)}"}`,
      '{"t":"moveTo","x":"1","z":2}',
      '{"t":"moveTo","x":1}',
      '{"t":"moveTo","x":1e999,"z":2}',
      '{"t":"ping","c":null}',
      '{"t":"target"}',
      '{"t":"target","id":"3"}',
      '{"t":"target","id":-1}',
      '{"t":"target","id":1.5}',
      '{"t":"target","id":1e30}',
      '{"t":"target","id":1,"seq":0}',
      '{"t":"target","id":1,"seq":1.5}',
      '{"t":"target","id":1,"seq":"3"}',
      '{"t":"target","id":0,"stopMove":"true"}',
      '{"t":"target","id":0,"stopMove":1}',
      '{"t":"target","id":0,"stopMove":false}',
      '{"t":"target","id":0,"stopMove":null}',
      '{"t":"target","id":0,"manual":true}',
      '{"t":"target","id":1,"manual":false}',
      '{"t":"attack"}',
      '{"t":"attack","pressed":1}',
      '{"t":"attack","pressed":true,"damage":999}',
      '{"t":"attack","pressed":false,"direction":{"x":0,"z":1}}',
      '{"t":"attack","pressed":true,"direction":{"x":2,"z":0}}',
      '{"t":"attack","pressed":true,"direction":{"x":0,"z":0}}',
      '{"t":"attack","pressed":true,"direction":{"x":null,"z":1}}',
      '{"t":"attack","pressed":true,"direction":{"x":0,"z":1,"damage":999}}',
      '{"t":"use"}',
      '{"t":"use","item":"wand"}',
      '{"t":"use","item":"toString"}',
      '{"t":"use","item":1}',
      '{"t":"equip"}',
      '{"t":"equip","item":"wand"}',
      '{"t":"equip","item":"hasOwnProperty"}',
      '{"t":"equip","item":null}',
      '{"t":"buy"}',
      '{"t":"buy","item":"potion"}',
      '{"t":"buy","item":"wand","count":1}',
      '{"t":"buy","item":"potion","count":0}',
      '{"t":"buy","item":"potion","count":-1}',
      '{"t":"buy","item":"potion","count":1.5}',
      '{"t":"buy","item":"potion","count":"2"}',
      '{"t":"buy","item":"potion","count":21}',
      '{"t":"buy","item":"potion","count":1e30}',
      '{"t":"sell","item":"sword"}',
      '{"t":"sell","item":"constructor","count":1}',
      '{"t":"sell","item":"sword","count":0}',
      '{"t":"sell","item":"sword","count":null}',
      '{"t":"sell","item":"sword","count":21}',
      '{"t":"sell","item":"sword","count":1,"index":40}',
      '{"t":"swapBag","from":1,"to":1}',
      '{"t":"swapBag","from":-1,"to":1}',
      '{"t":"swapBag","from":0,"to":40}',
      '{"t":"swapBag","from":"0","to":1}',
    ]) {
      expect(decodeClientMsg(raw), raw).toBeNull();
    }
  });

  it('掉落分配模式只接受两个枚举值', () => {
    expect(decodeClientMsg('{"t":"lootMode","mode":"random"}')).toEqual({ t: 'lootMode', mode: 'random' });
    expect(decodeClientMsg('{"t":"lootMode","mode":"free"}')).toEqual({ t: 'lootMode', mode: 'free' });
    expect(decodeClientMsg('{"t":"lootMode","mode":"need"}')).toBeNull();
    expect(decodeClientMsg('{"t":"lootMode","mode":1}')).toBeNull();
    expect(decodeClientMsg('{"t":"lootMode","mode":"free","extra":1}')).toBeNull();
  });

  it('解码时丢掉多余的字段', () => {
    expect(decodeClientMsg('{"t":"moveTo","x":1,"z":2,"speed":999}')).toEqual({ t: 'moveTo', x: 1, z: 2 });
    expect(decodeClientMsg('{"t":"unequip","slot":"mainHand","item":"sword","speed":999}')).toEqual({ t: 'unequip', slot: 'mainHand', item: 'sword' });
    expect(decodeClientMsg('{"t":"buy","item":"potion","count":2,"price":0}')).toEqual({ t: 'buy', item: 'potion', count: 2 });
    expect(decodeClientMsg('{"t":"sell","item":"potion","count":1,"index":4,"price":0}'))
      .toBeNull();
  });

  it.each(FACTIONS)('%s 可以使用全部兼容的模型、体型和发型组合', (faction) => {
    for (const model of AVATAR_MODELS) {
      for (const body of BODY_TYPES) {
        for (const hair of Object.keys(AVATAR_HAIRSTYLES)) {
          const msg = { t: 'chooseCharacter', classId: 'adventurer', faction, appearance: { model, body, hair } } as const;
          const available = AVATAR_BODIES.some(id => id === `${model}-${body}`) && appearanceAvailable(msg.appearance);
          expect(decodeClientMsg(encode(msg))).toEqual(available ? msg : null);
        }
      }
    }
  });

  it('建角和换装只接受预设肤色，兼容未携带字段的旧客户端', () => {
    for (const t of ['chooseCharacter', 'changeAppearance']) {
      const base = { t, ...(t === 'chooseCharacter' ? { faction: 'stonewatch', classId: 'adventurer' } : {}) };
      for (const skinTone of [undefined, 'skin-1', 'skin-8']) {
        const msg = { ...base, appearance: { ...defaultAppearance('male'), ...(skinTone ? { skinTone } : {}) } };
        expect(decodeClientMsg(JSON.stringify(msg))).toEqual(msg);
      }
      for (const skinTone of [null, 1, {}, [], '', '#ffffff', 'skin-0', 'skin-9', 'toString', '__proto__']) {
        expect(decodeClientMsg(JSON.stringify({ ...base, appearance: { ...defaultAppearance('male'), skinTone } }))).toBeNull();
      }
    }
  });

  it('建角分别校验阵营和外观，拒绝旧阵营和未知模型', () => {
    const appearance = defaultAppearance('female');
    for (const faction of [undefined, null, 'male', 'female', 'other', 'toString']) {
      expect(decodeClientMsg(JSON.stringify({ t: 'chooseCharacter', faction, appearance }))).toBeNull();
    }
    for (const invalid of [null, { ...appearance, model: undefined }, { ...appearance, model: 'stonewatch' },
      { ...appearance, hair: 'unknown' }, { faction: 'female', body: 'superhero', hair: 'long' }]) {
      expect(decodeClientMsg(JSON.stringify({ t: 'chooseCharacter', faction: 'stonewatch', appearance: invalid }))).toBeNull();
    }
    expect(decodeClientMsg(JSON.stringify({ t: 'chooseAppearance', appearance }))).toBeNull();
    expect(decodeClientMsg(JSON.stringify({ t: 'changeAppearance', appearance: { ...appearance, hair: 'beard' } }))).toBeNull();
  });

  it('成长技能、主线和委托严格校验', () => {
    expect(decodeClientMsg('{"t":"skill","skill":"guard","damage":999}')).toEqual({ t: 'skill', skill: 'guard' });
    expect(decodeClientMsg('{"t":"skill","skill":"teleport"}')).toBeNull();
    expect(decodeClientMsg('{"t":"storyClaim","chapter":99}')).toBeNull();
    expect(decodeClientMsg('{"t":"storyClaim","chapter":0}')).toEqual({ t: 'storyClaim', chapter: 0 });
    expect(decodeClientMsg('{"t":"contract","action":"accept","offerId":7,"reward":999}'))
      .toEqual({ t: 'contract', action: 'accept', offerId: 7 });
    expect(decodeClientMsg('{"t":"contract","action":"finish","offerId":7}')).toBeNull();
    expect(decodeClientMsg('{"t":"contract","action":"accept","offerId":0}')).toBeNull();
    expect(decodeClientMsg(`{"t":"contract","action":"accept","offerId":${MAX_CONTRACT_OFFER_ID + 1}}`)).toBeNull();
    expect(decodeClientMsg('{"t":"expedition","action":"collect","site":"outer"}')).toBeNull();
  });

  it('买卖的数量在 1 到单次上限之间', () => {
    expect(decodeClientMsg('{"t":"buy","item":"potion","count":1}')).toEqual({ t: 'buy', item: 'potion', count: 1 });
    expect(decodeClientMsg(`{"t":"buy","item":"sword","count":${MAX_TRADE_COUNT}}`)).toEqual({
      t: 'buy',
      item: 'sword',
      count: MAX_TRADE_COUNT,
    });
    expect(decodeClientMsg('{"t":"sell","item":"sword","count":1,"index":3}'))
      .toEqual({ t: 'sell', item: 'sword', count: 1, index: 3 });
    expect(decodeClientMsg('{"t":"sell","item":"sword","count":3}')).toBeNull();
    // 金币不能买卖，但这要看背包和价格，由服务器的 World 判定；这里只管格式。
    expect(decodeClientMsg('{"t":"sell","item":"gold","count":1}')).toEqual({ t: 'sell', item: 'gold', count: 1 });
  });

  it('服务端消息损坏时返回 null', () => {
    expect(decodeServerMsg('{"t":"leave","ids":[1]}')).toEqual({ t: 'leave', ids: [1] });
    expect(decodeServerMsg('{oops')).toBeNull();
    expect(decodeServerMsg('{"ids":[1]}')).toBeNull();
  });

  it('仇恨消息的字段不合法时整条丢弃', () => {
    expect(decodeServerMsg(JSON.stringify({ t: 'monsterTarget', id: 3, targetId: 7 }))).toEqual({ t: 'monsterTarget', id: 3, targetId: 7 });
    expect(decodeServerMsg(JSON.stringify({ t: 'monsterTarget', id: 3, targetId: null }))).toEqual({ t: 'monsterTarget', id: 3, targetId: null });
    for (const bad of [{ t: 'monsterTarget', id: 0, targetId: 7 }, { t: 'monsterTarget', id: 3, targetId: 'x' },
      { t: 'monsterTarget', id: 3 }, { t: 'monsterTarget', id: 1.5, targetId: 7 }]) {
      expect(decodeServerMsg(JSON.stringify(bad))).toBeNull();
    }
    const state = { t: 'threatState', id: 3, targetId: 7, tauntUntil: 0,
      top: [{ playerId: 7, share: 0.75 }, { playerId: 8, share: 0.25 }], you: { threat: 30, share: 0.75, danger: 1, warning: false } };
    expect(decodeServerMsg(JSON.stringify(state))).toEqual(state);
    expect(decodeServerMsg(JSON.stringify({ ...state, you: null }))).toEqual({ ...state, you: null });
    for (const bad of [
      { ...state, id: -1 }, { ...state, top: 'x' }, { ...state, tauntUntil: -1 },
      { ...state, you: { ...state.you, danger: 1.1 } }, { ...state, you: { ...state.you, warning: 'yes' } },
      { ...state, you: { ...state.you, warning: true, danger: .9 } }, { ...state, top: [{ playerId: 0, share: 0.5 }] },
      { ...state, top: [{ playerId: 7, share: 1.5 }] }, { ...state, you: { threat: -1, share: 0.5 } },
      { ...state, you: { threat: 1, share: 'x' } }, { ...state, you: 5 },
    ]) {
      expect(decodeServerMsg(JSON.stringify(bad))).toBeNull();
    }
    // 排名最多三条，多出来的截掉。
    const long = { ...state, top: [1, 2, 3, 4].map((playerId) => ({ playerId, share: 0.25 })) };
    expect(decodeServerMsg(JSON.stringify(long))).toEqual({ ...long, top: long.top.slice(0, 3) });
  });

  it('sanitizeName 去掉控制字符、截断并提供默认名', () => {
    expect(sanitizeName('  小明\n\t ', 'x')).toBe('小明');
    expect(sanitizeName('   ', '玩家7')).toBe('玩家7');
    expect(Array.from(sanitizeName('好'.repeat(50), 'x'))).toHaveLength(MAX_NAME_LENGTH);
  });
});
