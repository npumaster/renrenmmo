import { readFileSync } from 'node:fs';
import type { Plugin } from 'vite';

/** 网页客户端可以单独分发，开发和构建都从仓库原文生成同一份声明。 */
export function projectLicense(): Plugin {
  const fileName = 'licenses/renrenmmo.txt';
  // 部分静态服务器只返回 text/plain，浏览器需要 UTF-8 字节顺序标记才能正确显示中文署名。
  const source = '\uFEFF' + ['NOTICE', 'LICENSE', 'ATTRIBUTION.md', 'COMMERCIAL.md', 'THIRD_PARTY_NOTICES.md']
    .map(file => `===== ${file} =====\n\n${readFileSync(new URL('../../' + file, import.meta.url), 'utf8')}`)
    .join('\n\n');
  return {
    name: 'renrenmmo-license',
    configureServer(server) {
      server.middlewares.use((req, res, next) => {
        if (req.url?.split('?')[0] !== '/' + fileName || (req.method !== 'GET' && req.method !== 'HEAD')) return next();
        res.setHeader('Content-Type', 'text/plain; charset=utf-8');
        res.end(req.method === 'HEAD' ? undefined : source);
      });
    },
    generateBundle() {
      this.emitFile({ type: 'asset', fileName, source });
    },
  };
}
