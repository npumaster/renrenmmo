const url = new URL(process.argv[2]);
const stats = await (await fetch(url, { signal: AbortSignal.timeout(3000), redirect: 'error' })).json();
const g = stats.gateway;
if (g?.online !== true || g.sharedPort !== true || g.earlyAck !== false || g.port !== Number(url.port || 80) ||
    stats.maxPlayers !== Number(process.argv[3])) throw Error('网关或人数上限与生产配置不符');
url.protocol = 'ws:';
url.pathname = '/ws';
const ws = new WebSocket(url);
const c = Date.now();
const timeout = setTimeout(() => process.exit(1), 5000);
ws.onopen = () => ws.send(JSON.stringify({ t: 'ping', c }));
ws.onmessage = event => {
  const msg = JSON.parse(event.data);
  if (msg.t !== 'pong' || msg.c !== c || !Number.isFinite(msg.s)) process.exit(1);
  ws.close(1000);
  ws.onclose = event => {
    if (event.code !== 1000) process.exit(1);
    clearTimeout(timeout);
    console.log('[deploy] 同端口网关心跳正常，人数上限 ' + stats.maxPlayers);
  };
};
