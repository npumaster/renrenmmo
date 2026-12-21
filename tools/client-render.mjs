// 只在本地预览的浏览器中注入采样器和模拟消息。无需游戏服务器或账号。
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';
import { parseArgs } from 'node:util';
import { resolve } from 'node:path';
import { mkdirSync, writeFileSync } from 'node:fs';

const { chromium } = createRequire(new URL('./models/package.json', import.meta.url))('playwright-core');
const { preview } = createRequire(new URL('../packages/client/package.json', import.meta.url))('vite');
const root = fileURLToPath(new URL('../packages/client/', import.meta.url));
const { values } = parseArgs({ options: {
  scene: { type: 'string', default: 'battle' }, device: { type: 'string', default: 'landscape' },
  frames: { type: 'string' }, dist: { type: 'string' }, 'cpu-only': { type: 'boolean' }, 'system-gpu': { type: 'boolean' },
} });
const { scene, device } = values;
const cpuOnly = !!values['cpu-only'], frames = Number(values.frames ?? (cpuOnly ? 180 : 24));
const sizes = { desktop: [1280, 720], landscape: [844, 390], portrait: [390, 844] };
if (!Object.hasOwn(sizes, device) || !['solo', 'crowd', 'battle', 'mixed'].includes(scene) ||
  !Number.isInteger(frames) || frames < 1 || frames > 3600) {
  throw new Error('请检查场景、设备和帧数，详见 docs/CLIENT_RENDERING.md。');
}
const [width, height] = sizes[device];
const executablePath = process.env.MMO_AUTH_TEST_CHROMIUM;
if (!executablePath) throw new Error('请设置 MMO_AUTH_TEST_CHROMIUM 为本机 Chromium 可执行文件路径。');

// 代码由 Playwright 送入页面执行，不能引用脚本中的变量。
function install({ scene, frames, cpuOnly }) {
  localStorage.setItem('mmo25d.session', JSON.stringify({ name: '旅人', token: 'test' }));
  localStorage.setItem('mmo25d.settings', JSON.stringify({ quality: 'low', muted: true, autoAttack: false }));
  if (cpuOnly) {
    for (const name of ['drawArrays', 'drawElements', 'drawArraysInstanced', 'drawElementsInstanced']) {
      WebGL2RenderingContext.prototype[name] = () => {};
    }
  }
  window.measureGame = game => {
    const count = scene === 'solo' ? 0 : 96;
    const players = Array.from({ length: count }, (_, i) => {
      const equipment = {};
      if (scene === 'mixed') {
        if (i % 2) equipment.chest = 'plate_chest_1';
        if (i % 4 >= 2) equipment.hands = 'plate_hands_1';
        if (i % 4 === 3) equipment.legs = 'plate_legs_1';
      }
      return { id: i + 2, kind: 'player', name: '旅人' + i, level: 1, hp: 100, maxHp: 100, state: 1,
        x: 90 + (i % 12 - 5.5) * 1.55, z: 360 + (Math.floor(i / 12) - 3.5) * 1.55, equipment,
        faction: i % 2 ? 'stonewatch' : 'tidebound', classId: 'adventurer',
        appearance: { model: 'male', body: 'superhero', hair: 'simple-parted' } };
    });
    const gl = game.renderer.getContext();
    const info = gl.getExtension('WEBGL_debug_renderer_info');
    const renderer = gl.getParameter(info?.UNMASKED_RENDERER_WEBGL ?? gl.RENDERER);
    const rows = [], frame = game.frame;
    let row = {}, lastStart = performance.now(), tick = 0, index = 0, readyAt = 0;
    function measure(object, method, field) {
      const original = object[method];
      object[method] = function (...args) {
        const start = performance.now();
        const result = original.apply(this, args);
        row[field] = (row[field] ?? 0) + performance.now() - start;
        return result;
      };
    }
    measure(game.world.scene, 'updateMatrixWorld', 'matrices');
    measure(game.world, 'update', 'landscape');
    measure(game.renderer, 'render', 'webgl');
    measure(game.renderer.shadowMap, 'render', 'shadow');
    measure(game.labels, 'render', 'labels');
    measure(game.hud, 'frame', 'hud');
    game.frame = () => {
      if (index === 2) game.handleMessage({ t: 'enter', entities: players });
      // 只比较所有模型到场后的稳态。慢帧最多补三条快照，足以覆盖插值窗口。
      if (index >= 2 && count) {
        const now = Math.floor(game.net.serverNow() / 100);
        for (let t = Math.max(tick + 1, now - 2); t <= now; t++) {
          game.handleMessage({ t: 'snap', time: t * 100, entities: players.map((p, i) =>
            [p.id, p.x + Math.cos(t * .25 + i) * 1.1, p.z + Math.sin(t * .25 + i) * 1.1, 1, 100]) });
          tick = t;
        }
        if ((scene === 'mixed' || scene === 'battle') && index % 3 === 0) {
          for (let j = 0; j < 8; j++) {
            const i = (index * 4 + 2 * j) % count;
            game.handleMessage({ t: 'hit', from: players[i].id, to: players[i + 1].id, damage: 5 });
          }
        }
        if (!readyAt) for (const { view } of game.remotes.values()) {
          view.installPendingOutfit();
          view.installPendingEquipment(8);
        }
      }
      const start = performance.now();
      row = { interval: start - lastStart };
      lastStart = start;
      frame();
      row.cpu = performance.now() - start;
      row.draws = game.renderer.info.render.calls;
      row.triangles = game.renderer.info.render.triangles;
      row.simpleShadows = game.world.crowdShadows?.mesh.count ?? 0;
      if (!readyAt && index >= 12 && game.remotes.size === count &&
        [...game.remotes.values()].every(({ view }) => view.mixer && view.worn.size === view.equipmentCount)) readyAt = index;
      if (readyAt && index >= readyAt + 8) rows.push(row);
      if (rows.length === frames) {
        game.renderer.setAnimationLoop(null);
        window.profile = { rows, renderer };
      }
      index++;
    };
  };
}

async function run(browser, origin) {
  const mobile = device !== 'desktop';
  const page = await browser.newPage({ viewport: { width, height }, isMobile: mobile, hasTouch: mobile, locale: 'zh-CN' });
  const errors = [];
  page.on('pageerror', error => errors.push(error.message));
  page.on('response', response => {
    if (response.status() >= 400) errors.push(response.status() + ' ' + new URL(response.url()).pathname);
  });
  await page.addInitScript(install, { scene, frames, cpuOnly });
  await page.route('**/assets/game-*.js', async route => {
    const response = await route.fetch(), code = await response.text();
    const loop = 'this.renderer.setAnimationLoop(this.frame)';
    if (!code.includes(loop)) throw new Error('找不到游戏渲染入口，请核对构建产物。');
    await route.fulfill({ response, body: code.replace(loop, 'window.measureGame(this),' + loop) });
  });
  await page.routeWebSocket('**/ws', ws => ws.onMessage(raw => {
    const msg = JSON.parse(raw);
    const send = reply => ws.send(JSON.stringify(reply));
    if (msg.t === 'join') {
      send({ t: 'welcome', selfId: 1, seed: 20261127, dayPhaseMs: 0, serverTime: 1,
        mapVersion: msg.mapVersion, protocolVersion: msg.protocolVersion });
      send({ t: 'enter', entities: [{ id: 1, name: '旅人', kind: 'player', state: 0, hp: 100, maxHp: 100,
        x: 90, z: 360, level: 1, appearance: { model: 'male', body: 'superhero', hair: 'simple-parted' },
        faction: 'stonewatch', classId: 'adventurer' }] });
    } else if (msg.t === 'ping') send({ t: 'pong', c: msg.c, s: msg.c });
  }));
  await page.goto(origin, { waitUntil: 'load' });
  await page.locator('#primary-button:enabled').click();
  await page.waitForFunction(() => window.profile, undefined, { timeout: 120000 + frames * 5000, polling: 500 });
  const { rows, renderer } = await page.evaluate(() => window.profile);
  if (errors.length) throw new Error(errors.slice(0, 5).join('\n'));
  const stats = {};
  for (const key of Object.keys(rows[0])) {
    const sorted = rows.map(row => row[key]).sort((a, b) => a - b);
    const p = fraction => +sorted[Math.ceil(fraction * sorted.length) - 1].toFixed(2);
    stats[key] = { p50: p(.5), p95: p(.95) };
  }
  const result = { scene, device, width, height, cpuOnly, frames, renderer, stats };
  const dir = fileURLToPath(new URL('../test/render-profile/', import.meta.url));
  mkdirSync(dir, { recursive: true });
  const file = resolve(dir, [scene, device, cpuOnly ? 'cpu' : 'full', Date.now()].join('-'));
  writeFileSync(file + '.json', JSON.stringify({ ...result, rows }, null, 2));
  if (!cpuOnly) await page.screenshot({ path: file + '.png' });
  console.log(JSON.stringify({ ...result, file: file + '.json' }, null, 2));
}

const server = await preview({ root, configFile: false, build: { outDir: values.dist ? resolve(values.dist) : 'dist' },
  preview: { host: '127.0.0.1', port: 0 } });
try {
  const args = ['--no-proxy-server'];
  if (process.getuid?.() === 0) args.push('--no-sandbox');
  if (!values['system-gpu']) args.push('--use-angle=swiftshader', '--enable-unsafe-swiftshader');
  const browser = await chromium.launch({ executablePath, args });
  try {
    await run(browser, 'http://127.0.0.1:' + server.httpServer.address().port);
  } finally { await browser.close(); }
} finally { await server.close(); }
