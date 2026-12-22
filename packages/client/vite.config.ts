import { webgpuShaders } from './webgpuShaders.ts';
import { defineConfig } from 'vite';
import { readFileSync } from 'node:fs';
import { readCombatPack } from './combatPack.ts';
import { renderLoginRelease } from './loginRelease.ts';
import { projectLicense } from './projectLicense.ts';

const combat = readCombatPack();

export default defineConfig({
  define: { 'import.meta.env.HAS_COMBAT_PACK': JSON.stringify(combat.size > 0) },
  plugins: [webgpuShaders(), projectLicense(), {
    name: 'renrenmmo-login-release',
    transformIndexHtml(html) {
      return renderLoginRelease(html, readFileSync(new URL('../../docs/RELEASE_NOTES.md', import.meta.url), 'utf8'));
    },
  }, {
    name: 'renrenmmo-combat',
    configureServer(server) {
      // 只提供已校验的模型，不挂载整个本地素材目录。
      server.middlewares.use('/models/combat', (req, res, next) => {
        const file = req.url?.split('?')[0].slice(1);
        const bytes = file && combat.get(file);
        if (!bytes || (req.method !== 'GET' && req.method !== 'HEAD')) return next();
        res.setHeader('Content-Type', 'model/gltf-binary');
        res.setHeader('Content-Length', bytes.length);
        res.end(req.method === 'HEAD' ? undefined : bytes);
      });
    },
    generateBundle() {
      for (const [file, source] of combat)
        this.emitFile({ type: 'asset', fileName: 'models/combat/' + file, source });
    },
  }],
  server: {
    port: 5173,
    // 通过远程预览域名访问开发服务器时需要放行；前导点表示匹配所有子域名。
    allowedHosts: ['.preview.renrencodex.com'],
    proxy: {
      // 游戏服务器默认监听 8080，见 packages/shared/src/constants.ts 的 SERVER_PORT。
      '/ws': { target: 'ws://localhost:8080', ws: true },
      '/api': { target: 'http://localhost:8080' },
    },
  },
  build: {
    target: 'es2022',
    // 选角、游戏和预览共用引擎。独立缓存，登录表单不依赖这个分包。
    rolldownOptions: {
      output: { codeSplitting: { groups: [{ name: 'three', test: /[\\/]three[\\/]build[\\/]three\.(?:module|core)\.js$/ }] } },
    },
    // three.js 压缩后就有 600 多 KB，把提示阈值调到它之上。
    chunkSizeWarningLimit: 800,
  },
});
