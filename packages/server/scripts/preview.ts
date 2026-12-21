/**
 * 本地预览：不连 PostgreSQL 和 Redis，直接用内存里的 World 驱动真实客户端。
 * 用来在没有数据库的机器上检查界面和玩法；账号、存档和怪物都不会保留。
 *
 * 用法：仓库根目录 `pnpm preview`（会先构建客户端），或先 `pnpm build` 再 `pnpm --filter @mmo/server preview`。
 * 打开 http://127.0.0.1:8791 ，用任意账号名和密码登录即可。
 * 可以在地址后加参数换阵营、职业和等级：?faction=tidebound&class=mage&level=25
 */
import { createServer } from 'node:http';
import { readFile } from 'node:fs/promises';
import { extname, join, normalize } from 'node:path';
import { fileURLToPath } from 'node:url';
import { WebSocketServer } from 'ws';
import {
  CLASS_SERIES, ARMOR_SERIES, STARTING_ITEMS, isCharacterClass, CHAT_VERSION, decodeClientMsg, defaultAppearance, GAME_PROTOCOL_VERSION, generateMap, MAP_LAYOUT_VERSION,
  MAX_LEVEL, MONSTER_COUNT, MONSTERS, readQuestState, TICK_MS, totalXpForLevel, villagePosition,
} from '@mmo/shared';
import type { CharacterClass, Faction } from '@mmo/shared';
import { World } from '../src/world';
import { createConnection } from '../src/connection';

const DIST = fileURLToPath(new URL('../../client/dist', import.meta.url));
const PORT = Number(process.env.PREVIEW_PORT ?? 8791);
const SEED = Number(process.env.PREVIEW_SEED ?? 20261127);

const map = generateMap(SEED);
const world = World.withRandomDrops(map);
// 预览也要有怪可打：普通怪按标准配额生成，南三桥放一只 20 级巨龙。
world.spawnMonsters(MONSTER_COUNT);
world.spawnWorldBoss();
const wire = { bytes: 0, skippedSnapshots: 0, slowDisconnects: 0 };

interface Client { conn: ReturnType<typeof createConnection>; playerId: number | null }
const clients = new Map<import('ws').WebSocket, Client>();

/** 地址栏参数只对下一次进场生效；可以同时开多个号，每次进场自动换一个角色编号和名字。 */
const options: { faction: Faction; classId: CharacterClass; level: number } = {
  faction: 'stonewatch', classId: 'adventurer', level: 15,
};
let joins = 0;
const players = (): Map<number, any> => (world as unknown as { players: Map<number, any> }).players;

const MIME: Record<string, string> = {
  '.woff2': 'font/woff2', '.txt': 'text/plain; charset=utf-8',
  '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8', '.webp': 'image/webp', '.png': 'image/png', '.glb': 'model/gltf-binary',
  '.wasm': 'application/wasm', '.svg': 'image/svg+xml', '.ico': 'image/x-icon',
};

/** 调试接口只操作最近一次仍然连着的玩家；带 id 参数时操作指定的那个。 */
function player(id?: string | null): any {
  if (id) return players().get(Number(id));
  for (const client of [...clients.values()].reverse()) {
    if (client.playerId !== null && players().has(client.playerId)) return players().get(client.playerId);
  }
  return undefined;
}

/** 陪练：站在玩家旁边，每秒对玩家当前选中的怪打 15 点，用来观察仇恨换目标和 OT 提示。 */
let partnerId: number | null = null;
function partner(): any {
  return partnerId === null ? undefined : players().get(partnerId);
}
function tickPartner(now: number): void {
  const mate = partner(), owner = player();
  if (!mate || !owner || mate.dead) return;
  const monster = (world as unknown as { monstersById: Map<number, any> }).monstersById.get(owner.targetId);
  if (!monster || monster.dead || !monster.inWorld) return;
  (world as unknown as { dealDamage(a: unknown, b: unknown, amount: number, now: number): void })
    .dealDamage(mate, monster, 15, now);
}

async function readBody(req: import('node:http').IncomingMessage): Promise<string> {
  const chunks: Buffer[] = [];
  for await (const chunk of req) chunks.push(chunk as Buffer);
  return Buffer.concat(chunks).toString('utf8');
}

function json(res: import('node:http').ServerResponse, status: number, body: unknown): void {
  res.writeHead(status, { 'content-type': 'application/json; charset=utf-8' });
  res.end(JSON.stringify(body));
}

const server = createServer(async (req, res) => {
  const url = new URL(req.url ?? '/', `http://127.0.0.1:${PORT}`);
  const path = url.pathname;
  if (path === '/api/register' || path === '/api/login') {
    const body = JSON.parse((await readBody(req)) || '{}') as { username?: string };
    json(res, 200, { token: 'preview-token', name: body.username ?? '预览玩家' });
    return;
  }
  if (path === '/api/logout' || path === '/api/password') { res.writeHead(204); res.end(); return; }
  if (path === '/debug/state') {
    const p = player(url.searchParams.get('id'));
    json(res, 200, p ? { id: p.id, name: p.name, characterId: p.characterId, level: p.level, hp: p.hp, maxHp: p.maxHp,
      x: p.x, z: p.z, targetId: p.targetId, gold: p.bag.gold, merit: p.assets.merit, weekly: p.quests.weekly } : null);
    return;
  }
  if (path === '/debug/players') {
    json(res, 200, [...players().values()].map(p => ({ id: p.id, name: p.name, characterId: p.characterId,
      level: p.level, hp: p.hp, maxHp: p.maxHp, dead: p.dead, x: p.x, z: p.z, targetId: p.targetId })));
    return;
  }
  if (path === '/debug/monsters') {
    json(res, 200, (world as unknown as { monsters: any[] }).monsters.filter(m => !m.dead && m.inWorld)
      .map(m => ({ id: m.id, kind: m.monsterKind, level: m.level, elite: m.elite === true, x: m.x, z: m.z, hp: m.hp, maxHp: m.maxHp, ai: m.ai })));
    return;
  }
  if (path === '/debug/spawn') {
    const x = Number(url.searchParams.get('x')), z = Number(url.searchParams.get('z'));
    const kind = url.searchParams.get('kind') ?? 'wolf', level = Number(url.searchParams.get('level') ?? 1);
    if (!Number.isFinite(x + z + level) || !MONSTERS[kind as keyof typeof MONSTERS] || kind === 'ancientDragon') {
      json(res, 400, { error: '参数不对' }); return;
    }
    const id = world.spawnMonster(x, z, kind as any, level, undefined, url.searchParams.get('elite') === '1');
    const m = (world as unknown as { monstersById: Map<number, any> }).monstersById.get(id);
    // 测试用：可以把怪设成打不死、也不疼，方便慢慢观察仇恨。
    const hp = Number(url.searchParams.get('hp')), damage = Number(url.searchParams.get('damage'));
    if (Number.isFinite(hp) && hp > 0) m.maxHp = m.hp = hp;
    if (Number.isFinite(damage) && damage >= 0) m.attackDamage = damage;
    json(res, 200, { id, x: m.x, z: m.z, hp: m.hp, maxHp: m.maxHp });
    return;
  }
  if (path === '/debug/boss') {
    const boss = (world as unknown as { boss?: any }).boss;
    if (!boss) { json(res, 404, { error: '没有巨龙' }); return; }
    const hp = Number(url.searchParams.get('hp'));
    if (Number.isFinite(hp) && hp > 0) boss.hp = Math.min(boss.maxHp, hp);
    json(res, 200, { id: boss.id, hp: boss.hp, maxHp: boss.maxHp, x: boss.x, z: boss.z });
    return;
  }
  if (path === '/debug/kill') {
    const p = player(url.searchParams.get('id'));
    if (!p || p.dead) { json(res, 404, { error: '没有这个玩家' }); return; }
    const monster = (world as unknown as { monsters: any[] }).monsters[0];
    (world as unknown as { kill(e: unknown, attacker: unknown, now: number): void }).kill(p, monster, performance.now());
    json(res, 200, { id: p.id, dead: p.dead });
    return;
  }
  if (path === '/debug/teleport') {
    const p = player(url.searchParams.get('id'));
    if (!p) { json(res, 404, { error: '还没有玩家进场' }); return; }
    const body = JSON.parse((await readBody(req)) || '{}') as { x: number; z: number };
    p.x = body.x; p.z = body.z; p.path = null; p.moving = false;
    // 传送后要更新视野格子，否则附近的进出视野消息和战斗广播都收不到。
    (world as unknown as { afterMove(e: unknown): void }).afterMove(p);
    world.requestKeyframe(p.id);
    json(res, 200, { id: p.id, x: p.x, z: p.z });
    return;
  }
  if (path === '/debug/complete') {
    const p = player();
    if (!p) { json(res, 404, { error: '还没有玩家进场' }); return; }
    for (const entry of p.quests.weekly.accepted) {
      if (entry.offer.kind === 'patrol') entry.visited = [...(entry.offer.sites ?? [])];
      entry.count = entry.offer.required;
    }
    (world as unknown as { sendQuests(p: unknown): void }).sendQuests(p);
    json(res, 200, { accepted: p.quests.weekly.accepted.length });
    return;
  }
  if (path === '/debug/reject') {
    const p = player();
    if (!p) { json(res, 404, { error: '还没有玩家进场' }); return; }
    const entry = p.quests.weekly.accepted.find((e: any) => e.count < e.offer.required) ?? p.quests.weekly.accepted[0];
    json(res, 200, { ok: entry ? world.weekly(p.id, 'turnIn', entry.offerId) : false });
    return;
  }
  if (path === '/debug/partner') {
    const p = player();
    if (!p) { json(res, 404, { error: '还没有玩家进场' }); return; }
    if (url.searchParams.get('remove')) {
      if (partnerId !== null) world.leave(partnerId);
      partnerId = null;
      json(res, 200, { partner: null });
      return;
    }
    if (partnerId === null || !partner()) {
      const quests = readQuestState(undefined, MAX_LEVEL);
      partnerId = world.join('陪练', { send() {} }, performance.now(), { x: p.x + 1.5, z: p.z }, undefined,
        {}, null, { characterId: 900002, faction: p.faction, appearance: defaultAppearance('female'),
          classId: 'adventurer', xp: totalXpForLevel(MAX_LEVEL), quests });
    }
    json(res, 200, { partner: partnerId });
    return;
  }
  if (path === '/' || path === '/index.html') {
    const faction = url.searchParams.get('faction');
    const classId = url.searchParams.get('class');
    const level = Number(url.searchParams.get('level'));
    if (faction === 'stonewatch' || faction === 'tidebound') options.faction = faction;
    if (isCharacterClass(classId)) options.classId = classId;
    if (Number.isFinite(level) && level >= 1 && level <= MAX_LEVEL) options.level = Math.floor(level);
  }
  const file = normalize(join(DIST, path === '/' ? 'index.html' : path));
  if (!file.startsWith(DIST)) { res.writeHead(403); res.end(); return; }
  try {
    const data = await readFile(file);
    res.writeHead(200, { 'content-type': MIME[extname(file)] ?? 'application/octet-stream' });
    res.end(data);
  } catch {
    res.writeHead(404, { 'content-type': 'text/plain; charset=utf-8' });
    res.end(path === '/' || path === '/index.html'
      ? '还没有客户端产物：请先在仓库根目录执行 pnpm build。' : 'not found');
  }
});

const wss = new WebSocketServer({ server, path: '/ws' });
wss.on('connection', (ws) => {
  const client: Client = { conn: createConnection(ws, undefined, wire, true), playerId: null };
  clients.set(ws, client);
  ws.on('message', (data, isBinary) => {
    if (isBinary) return;
    const msg = decodeClientMsg(data.toString());
    if (!msg) return;
    const now = performance.now();
    const id = client.playerId;
    switch (msg.t) {
      case 'join': {
        if (msg.mapVersion !== MAP_LAYOUT_VERSION || msg.protocolVersion !== GAME_PROTOCOL_VERSION) {
          ws.close(4003, '游戏版本不一致，请刷新页面'); break;
        }
        client.conn = createConnection(ws, CHAT_VERSION, wire, true);
        const role = options.classId ?? 'adventurer';
        const [mainHand, offHand] = STARTING_ITEMS[role];
        const quests = readQuestState(undefined, options.level);
        quests.storyChapter = 1;
        const home = villagePosition(map.size, options.faction);
        joins++;
        // 每个号自带测试用的战技徽记、药水、一把稀有武器、军用钢锭和刻符文材料。
        client.playerId = world.join('预览玩家' + joins, client.conn, now, { x: home.x + 1.5, z: home.z + 1.5 }, undefined,
          { gold: 500, military_steel: 5, battle_sigil: 6, potion: 6, blade_5: 1, whetstone: 12, chain: 8,
            ...(options.classId === 'mage' ? { mage_staff_1: 1 } : options.classId === 'archer' ? { pistol_1: 1, apprentice_pistol: 1 } : {}) }, null, {
            characterId: 900000 + joins, faction: options.faction, appearance: defaultAppearance('male'),
            classId: role, equipment: { ...ARMOR_SERIES[CLASS_SERIES[role][0]].items, mainHand, offHand }, xp: totalXpForLevel(options.level), quests,
          });
        break;
      }
      case 'ping': client.conn.send({ t: 'pong', c: msg.c, s: now }); break;
      case 'syncReady': if (id !== null) world.requestKeyframe(id); break;
      case 'moveTo': if (id !== null) world.moveTo(id, msg.x, msg.z, now, msg.keyboard || msg.joystick); break;
      case 'target': if (id !== null) world.setTarget(id, msg.id, msg.seq, msg.stopMove, msg.manual, now); break;
      case 'attack': if (id !== null) world.attackInput(id, msg.pressed, now, msg.direction); break;
      case 'skill': if (id !== null) world.useSkill(id, msg.skill, now, msg.direction); break;
      case 'cancelCast': if (id !== null) world.cancelCast(id, now, msg.castId); break;
      case 'reload': if (id !== null) world.reload(id, now); break;
      case 'use': if (id !== null) world.useItem(id, msg.item, now, msg.index); break;
      case 'equip': if (id !== null) world.equip(id, msg.item, msg.index, msg.requestId); break;
      case 'unequip': if (id !== null) world.unequip(id, msg.slot, msg.item); break;
      case 'sortBag': if (id !== null) world.sortInventory(id); break;
      case 'swapBag': if (id !== null) world.swapInventory(id, msg.from, msg.to); break;
      case 'discard': if (id !== null) world.discard(id, msg, now); break;
      case 'buy': if (id !== null) world.buy(id, msg.item, msg.count); break;
      case 'sell': if (id !== null) world.sell(id, msg.item, msg.count, msg.index); break;
      case 'interact': if (id !== null) world.interact(id, msg.id, now); break;
      case 'cancelInteraction': if (id !== null) world.cancelInteraction(id); break;
      case 'smith': if (id !== null) world.smith(id, msg, now); break;
      case 'enhance': if (id !== null) world.enhance(id, msg.id, msg.index, msg.item, msg.target, now, msg.mode, msg.requestId, msg.gem); break;
      case 'runeRoll': if (id !== null) world.runeRoll(id, msg.id, msg.recipe, now); break;
      case 'runeChoose': if (id !== null) world.runeChoose(id, msg.offerId, msg.pick); break;
      case 'runeSocket': if (id !== null) world.runeSocket(id, msg.target, msg.rune); break;
      case 'runeUnsocket': if (id !== null) world.runeUnsocket(id, msg.target, msg.rune); break;
      case 'changeAppearance': if (id !== null) world.changeAppearance(id, msg.appearance, now); break;
      case 'storyAccept': if (id !== null) world.acceptStory(id, msg.chapter); break;
      case 'storyInspect': if (id !== null) world.inspectStory(id, msg.chapter, msg.id); break;
      case 'storyClaim': if (id !== null) world.claimStory(id, msg.chapter); break;
      case 'contract': if (id !== null) world.contract(id, msg.action, msg.offerId); break;
      case 'weekly': if (id !== null) world.weekly(id, msg.action, msg.offerId); break;
      case 'weeklyRefresh': if (id !== null) world.weeklyRefresh(id); break;
      case 'partySync': case 'partyCreate': case 'partyInvite': case 'partyReply': case 'partyLeave': case 'partyKick':
      case 'partyTransfer': case 'partyRecruitCreate': case 'partyRecruitCancel':
      case 'partyRecruitApply': case 'partyRecruitJoin': case 'partyRecruitDecide': case 'lootMode':
        if (id !== null) world.party(id, msg, now);
        break;
      case 'chatSend':
        // 预览没有账号库：私聊查不到收件人，其余频道照常投递。
        if (id !== null) void world.chat.send(id, id, msg, now, async () => undefined);
        break;
      case 'militaryCraft': if (id !== null) world.militaryCraft(id, msg, now); break;
      case 'addAttributes': if (id !== null) world.addAttributes(id, msg, now); break;
      case 'militaryBoard': case 'claimMilitary':
        if (id !== null) world.militaryAction(id, msg);
        break;
      case 'relic': case 'warehouse': case 'openWarehouse': case 'meritExchange':
        if (id !== null) world.villageAction(id, msg, now);
        break;
      case 'duelInvite': case 'duelReply': case 'duelCancel': case 'duelSurrender':
        if (id !== null) world.duel(id, msg, now);
        break;
      default: break;
    }
  });
  ws.on('close', () => {
    clients.delete(ws);
    if (client.playerId !== null) world.leave(client.playerId);
  });
  ws.on('error', () => ws.terminate());
});

const startedAt = performance.now();
let tickIndex = 0;
setInterval(() => {
  while (startedAt + (tickIndex + 1) * TICK_MS <= performance.now()) {
    tickIndex++;
    const now = startedAt + tickIndex * TICK_MS;
    if (tickIndex % 20 === 0) tickPartner(now);
    world.tick(now);
  }
}, 5);

server.listen(PORT, '127.0.0.1', () => {
  console.log(`[preview] http://127.0.0.1:${PORT} （内存世界，不连数据库；任意账号密码登录）`);
  console.log('[preview] 可选参数：?faction=tidebound&class=mage&level=25');
  console.log('[preview] 调试接口：/debug/state、/debug/partner（加或移除陪练）、/debug/complete（完成已接悬赏）、/debug/reject（触发一次拒绝）、/debug/teleport');
});
