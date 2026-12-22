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
  renderer: { type: 'string', default: 'webgl' },
  scene: { type: 'string', default: 'battle' }, device: { type: 'string', default: 'landscape' },
  frames: { type: 'string' }, dist: { type: 'string' }, 'cpu-only': { type: 'boolean' }, 'system-gpu': { type: 'boolean' },
  gpu: { type: 'boolean' }, quality: { type: 'string', default: 'low' },
} });
const { scene, device, quality, renderer: backend } = values;
if (!['webgl', 'webgpu'].includes(backend)) throw new Error('--renderer 只支持 webgl 或 webgpu。');
const cpuOnly = !!values['cpu-only'], frames = Number(values.frames ?? (cpuOnly ? 180 : 24));
if (cpuOnly && backend === 'webgpu') throw new Error('--cpu-only 只能拦截 WebGL 2 绘制。');
if (cpuOnly && values.gpu) throw new Error('--gpu 需要完整绘制，不能与 --cpu-only 一起使用。');
const sizes = { desktop: [1280, 720], landscape: [844, 390], portrait: [390, 844] };
if (!Object.hasOwn(sizes, device) || !['solo', 'crowd', 'battle', 'mixed', 'spread'].includes(scene) ||
  !['low', 'high', 'ultra'].includes(quality) ||
  !Number.isInteger(frames) || frames < 1 || frames > 3600) {
  throw new Error('请检查场景、设备、画质和帧数，详见 docs/CLIENT_RENDERING.md。');
}
const [width, height] = sizes[device];
const executablePath = process.env.MMO_AUTH_TEST_CHROMIUM;
if (!executablePath) throw new Error('请设置 MMO_AUTH_TEST_CHROMIUM 为本机 Chromium 可执行文件路径。');

// 代码由 Playwright 送入页面执行，不能引用脚本中的变量。
function install({ scene, frames, cpuOnly, gpu, quality, backend }) {
  localStorage.setItem('mmo25d.session', JSON.stringify({ name: '旅人', token: 'test' }));
  localStorage.setItem('mmo25d.settings', JSON.stringify({ quality, muted: true, autoAttack: false }));
  if (cpuOnly) {
    for (const name of ['drawArrays', 'drawElements', 'drawArraysInstanced', 'drawElementsInstanced']) {
      WebGL2RenderingContext.prototype[name] = () => {};
    }
  }
  window.measureGame = game => {
    const webgpu = game.renderer.backend?.isWebGPUBackend === true;
    if (webgpu !== (backend === 'webgpu')) {
      window.profile = { error: '实际渲染后端与请求不符，拒绝将回退的绘制数据计入报告。' };
      return;
    }
    const count = scene === 'solo' ? 0 : 96;
    const mixed = scene === 'mixed' || scene === 'spread';
    const spacing = scene === 'spread' ? 5.4 : 1.55;
    const players = Array.from({ length: count }, (_, i) => {
      const equipment = {};
      if (mixed) {
        if (i % 2) equipment.chest = 'plate_chest_1';
        if (i % 4 >= 2) equipment.hands = 'plate_hands_1';
        if (i % 4 === 3) equipment.legs = 'plate_legs_1';
      }
      return { id: i + 2, kind: 'player', name: '旅人' + i, level: 1, hp: 100, maxHp: 100, state: 1,
        x: 90 + (i % 12 - 5.5) * spacing, z: 360 + (Math.floor(i / 12) - 3.5) * spacing, equipment,
        faction: i % 2 ? 'stonewatch' : 'tidebound', classId: 'adventurer',
        appearance: { model: 'male', body: 'superhero', hair: 'simple-parted' } };
    });
    const gl = webgpu ? null : game.renderer.getContext();
    const info = gl?.getExtension('WEBGL_debug_renderer_info');
    const device = game.renderer.backend?.device, adapter = device?.adapterInfo;
    const renderer = webgpu ? [adapter?.vendor, adapter?.architecture, adapter?.description].filter(Boolean).join(' ') || 'WebGPU'
      : gl.getParameter(info?.UNMASKED_RENDERER_WEBGL ?? gl.RENDERER);
    const rows = [], frame = game.frame;
    let row = {}, lastStart = performance.now(), tick = 0, index = 0, readyAt = 0;
    const sampling = () => readyAt > 0 && index >= readyAt + 8;
    // 只在本地实绘回归中打开计时器。关联发出查询的帧，异步取回，避免等待 GPU。
    const timer = gpu && gl?.getExtension('EXT_disjoint_timer_query_webgl2');
    const pending = [];
    const timestamps = gpu && device?.features.has('timestamp-query');
    let timing = !gpu ? 'off' : timer || timestamps ? 'ok' : 'unsupported';
    // r187 以帧号和通道编号标识查询。按批异步读回，不能把上一帧的结果算在当前帧上。
    const passes = [];
    let reading;
    if (timestamps) {
      const inspector = game.renderer.inspector, begin = inspector.beginRender;
      inspector.beginRender = function (uid, ...args) {
        if (sampling()) passes.push({ uid, sample: row });
        return begin.call(this, uid, ...args);
      };
    }
    function readPasses() {
      if (!passes.length || reading || timing !== 'ok') return;
      const batch = passes.splice(0);
      const { backend } = game.renderer;
      reading = game.renderer.resolveTimestampsAsync('render').then(() => {
        for (const { uid, sample } of batch) {
          if (!backend.hasTimestampQuery(uid)) { timing = 'invalid'; break; }
          sample.gpu = (sample.gpu ?? 0) + backend.getTimestamp(uid);
        }
      }).catch(() => { timing = 'invalid'; }).finally(() => { reading = undefined; });
    }
    async function finishWebGPU() {
      await reading;
      readPasses();
      await reading;
      await device.queue.onSubmittedWorkDone();
      finish(0);
    }
    function startTimer() {
      if (timing !== 'ok' || !sampling()) return false;
      const query = gl.createQuery();
      if (!query) {
        timing = 'unavailable';
        return false;
      }
      gl.beginQuery(timer.TIME_ELAPSED_EXT, query);
      pending.push({ query, sample: row });
      return true;
    }
    function collect() {
      if (!pending.length) return;
      if (gl.isContextLost() || gl.getParameter(timer.GPU_DISJOINT_EXT)) timing = 'disjoint';
      while (pending.length) {
        const { query, sample } = pending[0];
        if (timing === 'ok') {
          if (!gl.getQueryParameter(query, gl.QUERY_RESULT_AVAILABLE)) break;
          sample.gpu = gl.getQueryParameter(query, gl.QUERY_RESULT) / 1e6;
        }
        gl.deleteQuery(query);
        pending.shift();
      }
    }
    function finish(deadline) {
      // 软件光栅化可能推迟定时器回调。先读已经就绪的结果，再判断还要等多久。
      collect();
      if (pending.length) {
        if (performance.now() < deadline) return setTimeout(() => finish(deadline), 16);
        timing = 'timeout';
        for (const { query } of pending) gl.deleteQuery(query);
        pending.length = 0;
      }
      if (timing === 'ok' && rows.some(r => !(r.gpu > 0))) timing = 'invalid';
      if (timing !== 'ok') for (const r of rows) delete r.gpu;
      window.profile = { rows, renderer, timing };
    }
    function measure(object, method, field) {
      const original = object[method];
      object[method] = function (...args) {
        const shadow = webgpu && field === 'webgpu' && args[1] === game.world.light.sun.shadow.camera;
        const timed = field === 'webgl' && args[0] === game.world.scene && startTimer();
        const info = game.renderer.info.render;
        const draws = info.drawCalls, triangles = info.triangles;
        const start = performance.now();
        const result = original.apply(this, args);
        if (shadow) {
          // 阴影由 WebGPU 主场景内部递归调用 render，已计入外层的提交耗时。
          row.shadow = performance.now() - start;
          row.shadowDraws = info.drawCalls - draws;
          row.shadowTriangles = info.triangles - triangles;
        } else row[field] = (row[field] ?? 0) + performance.now() - start;
        if (timed) gl.endQuery(timer.TIME_ELAPSED_EXT);
        if (field === 'shadow') {
          // WebGLRenderer 在进入阴影通道前重置 info，主画面绘制会接着累加。
          row.shadowDraws = game.renderer.info.render.calls;
          row.shadowTriangles = game.renderer.info.render.triangles;
        }
        return result;
      };
    }
    measure(game.world.scene, 'updateMatrixWorld', 'matrices');
    measure(game.world, 'update', 'landscape');
    measure(game.renderer, 'render', backend);
    if (!webgpu) measure(game.renderer.shadowMap, 'render', 'shadow');
    measure(game.labels, 'render', 'labels');
    measure(game.hud, 'frame', 'hud');
    game.frame = () => {
      collect();
      if (index === 2) game.handleMessage({ t: 'enter', entities: players });
      // 只比较所有模型到场后的稳态。慢帧最多补三条快照，足以覆盖插值窗口。
      if (index >= 2 && count) {
        const now = Math.floor(game.net.serverNow() / 100);
        for (let t = Math.max(tick + 1, now - 2); t <= now; t++) {
          game.handleMessage({ t: 'snap', time: t * 100, entities: players.map((p, i) =>
            [p.id, p.x + Math.cos(t * .25 + i) * 1.1, p.z + Math.sin(t * .25 + i) * 1.1, 1, 100]) });
          tick = t;
        }
        if ((mixed || scene === 'battle') && index % 3 === 0) {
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
      row = { interval: start - lastStart, shadow: 0, shadowDraws: 0, shadowTriangles: 0 };
      if (timestamps && sampling()) game.renderer.backend.trackTimestamp = true;
      lastStart = start;
      frame();
      row.cpu = performance.now() - start;
      row.draws = game.renderer.info.render.drawCalls ?? game.renderer.info.render.calls;
      if (performance.memory) row.heapMiB = performance.memory.usedJSHeapSize / 1048576;
      row.triangles = game.renderer.info.render.triangles;
      row.mainDraws = row.draws - row.shadowDraws;
      row.mainTriangles = row.triangles - row.shadowTriangles;
      row.simpleShadows = game.world.crowdShadows?.mesh.count ?? 0;
      let waiting = false;
      row.lodPlayers = 0;
      for (const { view } of game.remotes.values()) {
        if (view.playerLod?.applied) row.lodPlayers++;
        if (view.playerLod?.ready === false) waiting = true;
      }
      if (!readyAt && index >= 12 && game.remotes.size === count &&
        !waiting && [...game.remotes.values()].every(({ view }) => view.mixer && view.worn.size === view.equipmentCount)) readyAt = index;
      if (sampling()) rows.push(row);
      if (timestamps && passes.length >= 96) readPasses();
      if (rows.length === frames) {
        game.renderer.setAnimationLoop(null);
        // 停止帧循环后不再有下一帧自动提交。只在采样完成后显式提交剩余查询。
        if (webgpu) {
          void finishWebGPU().catch(error => { window.profile = { error: error.message }; });
          return;
        }
        if (pending.length) gl.flush();
        finish(performance.now() + 90_000);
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
  page.on('console', msg => {
    if (msg.type() === 'error') errors.push(msg.text());
  });
  page.on('response', response => {
    if (response.status() >= 400) errors.push(response.status() + ' ' + new URL(response.url()).pathname);
  });
  await page.addInitScript(install, { scene, frames, cpuOnly, gpu: !!values.gpu, quality, backend });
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
  await page.goto(backend === 'webgpu' ? origin + '/?renderer=webgpu' : origin, { waitUntil: 'load' });
  await page.locator('#primary-button:enabled').click();
  await page.waitForFunction(() => window.profile || document.body.innerText.includes('WebGPU 已中断'), undefined, { timeout: 120000 + frames * 5000, polling: 500 });
  const report = await page.evaluate(() => window.profile);
  if (!report || report.error) throw new Error(report?.error || '渲染中断');
  const { rows, renderer, timing } = report;
  if (errors.length) throw new Error(errors.slice(0, 5).join('\n'));
  const stats = {};
  for (const key of Object.keys(rows[0])) {
    const sorted = rows.map(row => row[key]).sort((a, b) => a - b);
    const p = fraction => +sorted[Math.ceil(fraction * sorted.length) - 1].toFixed(2);
    stats[key] = { p50: p(.5), p95: p(.95) };
  }
  const pacing = cpuOnly ? {} : {
    fps: +(1000 * rows.length / rows.reduce((sum, r) => sum + r.interval, 0)).toFixed(2),
    over50ms: rows.filter(r => r.interval > 50).length,
  };
  const result = { scene, device, quality, width, height, cpuOnly, frames, backend, renderer, timing,
    ...pacing, stats };
  const dir = fileURLToPath(new URL('../test/render-profile/', import.meta.url));
  mkdirSync(dir, { recursive: true });
  const file = resolve(dir, [scene, device, backend, cpuOnly ? 'cpu' : 'full', Date.now()].join('-'));
  writeFileSync(file + '.json', JSON.stringify({ ...result, rows }, null, 2));
  if (!cpuOnly) await page.screenshot({ path: file + '.png', timeout: 180_000 });
  console.log(JSON.stringify({ ...result, file: file + '.json' }, null, 2));
}

const server = await preview({ root, configFile: false, build: { outDir: values.dist ? resolve(values.dist) : 'dist' },
  preview: { host: '127.0.0.1', port: 0 } });
try {
  const args = ['--no-proxy-server'];
  if (process.getuid?.() === 0) args.push('--no-sandbox');
  if (!values['system-gpu']) {
    args.push('--use-angle=swiftshader', '--enable-unsafe-swiftshader');
    if (backend === 'webgpu') args.push('--enable-unsafe-webgpu', '--enable-features=Vulkan', '--use-vulkan=swiftshader');
  }
  const browser = await chromium.launch({ executablePath, args });
  try {
    await run(browser, 'http://127.0.0.1:' + server.httpServer.address().port);
  } finally { await browser.close(); }
} finally { await server.close(); }
