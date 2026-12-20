import { request, type IncomingHttpHeaders, type OutgoingHttpHeaders, type RequestListener } from 'node:http';

export interface SharedGateway {
  host: string;
  httpPort: number;
}

function select(headers: IncomingHttpHeaders, keys: string[]): OutgoingHttpHeaders {
  const result: OutgoingHttpHeaders = {};
  for (const key of keys) {
    if (headers[key] !== undefined) result[key] = headers[key];
  }
  return result;
}

/** 同端口入口只转发普通 HTTP。上游地址由主线程固定，连接与分块头由两端分别生成。 */
export function forwardHttp(httpPort: number): RequestListener {
  return (req, res) => {
    const { method, url } = req;
    if (!url?.startsWith('/') || (method !== 'GET' && method !== 'HEAD' && method !== 'POST')) {
      res.writeHead(404).end();
      return;
    }
    const fail = () => {
      if (res.destroyed || res.writableEnded) return;
      if (res.headersSent) res.destroy();
      else res.writeHead(503, { 'cache-control': 'no-store', connection: 'close' }).end();
    };
    const upstream = request({
      host: '127.0.0.1', port: httpPort, path: url, method,
      headers: select(req.headers, ['authorization', 'content-type', 'accept-encoding', 'if-none-match']),
    }, response => {
      response.on('error', fail);
      res.writeHead(response.statusCode!, select(response.headers, [
        'content-type', 'content-length', 'content-encoding', 'cache-control', 'etag', 'vary', 'x-content-type-options',
      ]));
      response.pipe(res);
    });
    upstream.on('error', fail);
    upstream.setTimeout(30_000, () => upstream.destroy());
    res.once('close', () => { if (!res.writableFinished) upstream.destroy(); });
    req.on('error', () => upstream.destroy());
    if (method === 'POST') req.pipe(upstream);
    else upstream.end();
  };
}
