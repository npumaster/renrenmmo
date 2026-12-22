import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { build } from 'vite';
import { expect, it } from 'vitest';
import { projectLicense } from '../projectLicense';

const root = new URL('../../../', import.meta.url);
const read = (file: string) => readFileSync(new URL(file, root), 'utf8');

it('项目各包都指向带人人Codex 署名的根许可证', () => {
  const license = read('LICENSE');
  const agreements = [
    ['ATTRIBUTION.md', 'LicenseRef-RenrenMMO-Attribution-1.0'],
    ['COMMERCIAL.md', 'LicenseRef-RenrenMMO-Commercial-1.0'],
  ] as const;
  const expression = ['LicenseRef-MITNC-1.0', ...agreements.map(([, id]) => id)].join(' AND ');
  expect(license.split(/\r?\n/)).toContain('SPDX-License-Identifier: ' + expression);
  for (const [file, id] of agreements) {
    expect(license).toContain(file);
    expect(read(file)).toContain(id);
    expect(read('CONTRIBUTING.md')).toContain(`](${file})`);
  }
  expect(license).toContain('Copyright (c) 2026 人人Codex');
  expect(license).toContain('2. NO CLAUDE EXCLUSION AND RESERVATION OF RIGHTS.');
  expect(read('NOTICE')).toContain('This product was originally developed by 人人Codex.');
  for (const dir of ['', 'packages/client/', 'packages/server/', 'packages/shared/', 'tools/models/']) {
    const { license: field } = JSON.parse(read(dir + 'package.json'));
    expect(field).toMatch(/^SEE LICENSE IN /);
    expect(new URL(dir + field.slice('SEE LICENSE IN '.length), root).href).toBe(new URL('LICENSE', root).href);
  }
});

it('游戏站点只对指定的 Anthropic 抓取标识声明全站禁抓', () => {
  const agents = ['ClaudeBot', 'Claude-User', 'Claude-SearchBot', 'Claude-Web', 'anthropic-ai'];
  const groups = read('packages/client/public/robots.txt').trim().replaceAll('\r\n', '\n').split(/\n{2,}/);
  expect(groups.sort()).toEqual(agents.map(agent => `User-agent: ${agent}\nDisallow: /`).sort());
});

it('登录页和关于页都能从客户端构建中读取三份协议、署名及第三方声明', async () => {
  // 用一个无依赖的入口运行真实构建钩子，不打包整个游戏或写入 dist。
  const output = await build({
    configFile: false, publicDir: false, logLevel: 'silent', plugins: [projectLicense()],
    build: { write: false, lib: { entry: fileURLToPath(new URL('../package.json', import.meta.url)), formats: ['es'] } },
  });
  const html = read('packages/client/index.html');
  const credit = html.match(/<p class="auth-credit">[\s\S]*?<\/p>/)![0];
  const about = html.match(/<section id="menu-about"[\s\S]*?<\/section>/)![0];
  for (const area of [credit, about]) {
    expect(area).toContain('人人Codex');
    expect(area).toMatch(/href="\/licenses\/renrenmmo\.txt"[^>]*>MITNC-1\.0 \+ 署名与商业运营协议<\/a>/);
  }
  expect(about).toContain('商业运营须在人人Codex平台');
  expect(about).toContain('非商业开服可自选平台');
  const files = (Array.isArray(output) ? output : [output]).flatMap(result => 'output' in result ? result.output : []);
  const asset = files.find(file => file.fileName === 'licenses/renrenmmo.txt');
  if (asset?.type !== 'asset') throw new Error('缺少许可文件');
  expect(asset.source).toMatch(/^\uFEFF/);
  for (const file of ['LICENSE', 'ATTRIBUTION.md', 'COMMERCIAL.md', 'NOTICE', 'THIRD_PARTY_NOTICES.md']) {
    expect(asset.source).toContain(`===== ${file} =====\n\n${read(file)}`);
  }
});
