import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { GAME_VERSION } from '@mmo/shared';
import { expect, it } from 'vitest';
import { renderLoginRelease } from '../loginRelease';
import { clientStyles } from './fontFixture';

const template = readFileSync(new URL('../index.html', import.meta.url), 'utf8');
const notes = readFileSync(new URL('../../../docs/RELEASE_NOTES.md', import.meta.url), 'utf8');
const html = renderLoginRelease(template, notes);

it('安卓 APK 的二维码和下载按钮共用表单外的直接链接', () => {
  const link = html.match(/<a class="auth-download"[\s\S]*?<\/a>/g)!;
  expect(link).toHaveLength(1);
  expect(html.indexOf(link[0])).toBeLessThan(html.indexOf('<form id="auth-form"'));
  expect(link[0]).toContain('href="https://download.renrencodex.com/renren-land.apk"');
  expect(link[0]).toContain('download="renren-land.apk"');
  expect(link[0]).toContain('下载 APK');
  const src = link[0].match(/<img src="([^"]+)"/)![1];
  expect(src).toBe('/ui/android-1.0.png');
  const png = readFileSync(new URL('../public' + src, import.meta.url));
  expect(png.subarray(1, 4).toString()).toBe('PNG');
  expect(png.readUInt32BE(16)).toBe(png.readUInt32BE(20));
});

it('登录页在表单外显示最近三个不同版本，首条与当前游戏版本一致', () => {
  const section = html.match(/<section class="auth-release"[^>]*>[\s\S]*?<\/section>/g)!;
  expect(section).toHaveLength(1);
  const versions = [...section[0].matchAll(/class="auth-release-version">([^<]+)</g)].map(match => match[1]);
  expect(versions[0]).toBe('v' + GAME_VERSION);
  expect(versions).toHaveLength(3);
  expect(new Set(versions).size).toBe(3);
  expect(section[0]).not.toContain('<!-- release-');
  expect(section[0]).toContain('<li>');
  expect(html.indexOf(section[0])).toBeLessThan(html.indexOf('<form id="auth-form"'));
});

it('按文档顺序取三版摘要，同版重发保留最新一次，日期对应各自的更新', () => {
  const page = renderLoginRelease(template, [
    '# 更新', '## v2.3.0 · 河谷', '', '2026 年 1 月 2 日 03:04 上线', '',
    '> - 松林 <营火> & 河谷', '> - 赏金 $1', '', '- 详细规则',
    '## v2.2.0 · 新花丛', '2026 年 1 月 1 日 09:00 上线', '> - 草地',
    '## v2.2.0 · 初版', '2026 年 1 月 1 日 08:00 上线', '> - 被替换的摘要',
    '## v2.1.0', '2025 年 12 月 31 日 23:59 上线', '> - 铁矿脉',
    '## v2.0.0', '2025 年 12 月 29 日 12:00 上线', '> - 旧版本',
  ].join('\r\n'));
  const entries = page.match(/<article class="auth-release-entry">[\s\S]*?<\/article>/g)!;
  expect(entries).toHaveLength(3);
  expect(entries[0]).toContain('v2.3.0');
  expect(page).toContain('北京时间 <time datetime="2026-01-02T03:04:00+08:00">2026-01-02 03:04</time>');
  expect(page).toContain('<li>松林 &lt;营火&gt; &amp; 河谷</li><li>赏金 $1</li>');
  expect(entries[1]).toMatch(/v2\.2\.0[\s\S]*2026-01-01 09:00[\s\S]*<li>草地<\/li>/);
  expect(entries[2]).toMatch(/v2\.1\.0[\s\S]*2025-12-31 23:59[\s\S]*<li>铁矿脉<\/li>/);
  expect(page).not.toMatch(/详细规则|被替换的摘要|旧版本|v2\.0\.0/);
});

it('不足三版时按实际条数展示，只有首条可等待部署写入时间', () => {
  const page = renderLoginRelease(template, [
    '## v3.0.0', '待发布', '> - 北二桥',
    '## v2.9.0', '待发布', '> - 未上线',
    '## v2.8.0', '2026 年 1 月 1 日 08:00 上线', '> - 野外营火',
    '## v2.7.0', '2025 年 12 月 31 日 18:00 上线', '- 旧版详文',
  ].join('\n'));
  expect(page.match(/class="auth-release-entry"/g)).toHaveLength(2);
  expect(page.match(/data-release-pending/g)).toHaveLength(1);
  expect(page).toContain('2026-01-01 08:00');
  expect(page).not.toMatch(/未上线|旧版详文/);
});

it('待发布不借用旧时间，缺失或错误的摘要和日期在构建时提示', () => {
  const pending = '## v2.0.0\n待发布\n';
  expect(renderLoginRelease(template, pending + '> - 林场\n\n2026 年 1 月 1 日 00:00 上线'))
    .toContain('data-release-pending>待发布');
  expect(() => renderLoginRelease(template, pending + '## v1.0.0\n> - 旧版')).toThrow(/摘要/);
  expect(() => renderLoginRelease(template, pending + '> - 林场\n'.repeat(4))).toThrow(/摘要/);
  expect(() => renderLoginRelease(template, '## v2.0.0\n2026 年 2 月 30 日 16:10 上线\n> - 林场')).toThrow(/日期/);
  expect(() => renderLoginRelease(template, '## v2.0.0\n> - 林场')).toThrow(/北京时间/);
});

const chromiumPath = process.env.MMO_AUTH_TEST_CHROMIUM;
const overlay = html.slice(html.indexOf('<div id="overlay">'), html.indexOf('<script type="module"'));
it.skipIf(!chromiumPath)('横屏可用高度变小、文字放大时，登录和注册仍能直接提交，展开指南可以滚动', async () => {
  const { chromium } = createRequire(new URL('../../../tools/models/package.json', import.meta.url))('playwright-core');
  const browser = await chromium.launch({ executablePath: chromiumPath, args: ['--no-sandbox'] });
  try {
    const page = await browser.newPage({ isMobile: true, hasTouch: true, reducedMotion: 'reduce' });
    const cdp = await page.context().newCDPSession(page);
    await page.setContent('<!doctype html><meta name="viewport" content="width=device-width,initial-scale=1,viewport-fit=cover">' + overlay);
    await page.addStyleTag({ content: clientStyles() });
    await page.evaluate(() => {
      document.querySelector('#overlay-message')!.textContent = '';
      document.querySelector<HTMLElement>('#login-sound')!.hidden = false;
      document.querySelector('#password-hint')!.textContent = '6–72 位，请妥善保管你的密码。';
      document.querySelector('#primary-button')!.textContent = '登录游戏';
    });
    for (const [width, height, zoom, left = 0, right = 0, bottom = 0] of [
      [978,465,100], [856,407,100], [790,376,100], [761,362,100], [761,362,130],
      [761,362,130,42,0,21], [600,320,130,44,44,21], [568,320,130,0,44,21],
      [520,320,130,44,44,21], [519,320,130,44,0,21], [480,300,130], [540,300,100],
      [768,540,130,0,0,20], [1024,600,130],
    ]) {
      await page.setViewportSize({ width, height });
      await cdp.send('Emulation.setSafeAreaInsetsOverride', { insets: { left, right, bottom, top: 0 } });
      const errors = await page.evaluate(async ({ zoom, left, right, bottom }: {
        zoom: number; left: number; right: number; bottom: number;
      }) => {
        const el = (selector: string) => document.querySelector<HTMLElement>(selector)!;
        const root = el('#overlay');
        document.documentElement.style.setProperty('-webkit-text-size-adjust', zoom + '%');
        const errors: string[] = [];
        for (const register of [false, true]) {
          el('#confirm-password-field').hidden = el('#password-hint').hidden = !register;
          el('#primary-button').textContent = register ? '创建账号' : '登录游戏';
          await document.fonts.ready;
          if (root.scrollWidth > root.clientWidth || root.scrollTop) errors.push('首屏溢出');
          if (el('.auth-release-list').clientHeight < 56) errors.push('版本说明不可读');
          for (const control of root.querySelectorAll<HTMLElement>('#login-sound, #auth-modes button, #login-fields input, .auth-reveal, #primary-button')) {
            if (!register && control.closest('#confirm-password-field')) continue;
            const r = control.getBoundingClientRect();
            if (r.left < left || r.top < 0 || r.right > innerWidth - right || r.bottom > innerHeight - bottom ||
                r.height < 42 || !control.contains(document.elementFromPoint(r.x + r.width / 2, r.y + r.height / 2)))
              errors.push((register ? '注册' : '登录') + (control.id || control.textContent));
          }
          if (register && el('[for=confirm-password-input]').offsetHeight > el('[for=password-input]').offsetHeight)
            errors.push('标签被挤成两行');
        }
        return errors;
      }, { zoom, left, right, bottom });
      expect(errors, `${width}×${height} ${zoom}% 安全区 ${left}/${right}/${bottom}`).toEqual([]);
    }
    await page.setViewportSize({ width: 568, height: 320 });
    await page.locator('#controls-guide summary').click();
    await page.locator('#controls-guide dd').last().scrollIntoViewIfNeeded();
    expect(await page.locator('#overlay').evaluate((node: HTMLElement) => node.scrollTop)).toBeGreaterThan(0);
  } finally { await browser.close(); }
}, 20_000);

it.skipIf(!chromiumPath)('手机竖屏和极窄横屏将三版摘要放在登录框下方，短屏可滚动阅读，创建角色时隐藏说明', async () => {
  const { chromium } = createRequire(new URL('../../../tools/models/package.json', import.meta.url))('playwright-core');
  const browser = await chromium.launch({ executablePath: chromiumPath, args: ['--no-sandbox'] });
  try {
    const css = clientStyles();
    for (const [width, height, mobile, position] of [
      [1366, 768, false, 'left'], [390, 844, false, 'above'], [768, 1024, true, 'left'],
      [320, 568, true, 'below'], [375, 667, true, 'below'], [360, 740, true, 'below'],
      [390, 844, true, 'below'], [430, 932, true, 'below'],
      [844, 390, true, 'left'], [568, 320, true, 'left'],
    ] as const) {
      const page = await browser.newPage({ viewport: { width, height }, isMobile: mobile, hasTouch: mobile, reducedMotion: 'reduce' });
      await page.setContent('<!doctype html><meta name="viewport" content="width=device-width,initial-scale=1">' + overlay);
      await page.addStyleTag({ content: css });
      const layout = await page.evaluate(async () => {
        document.querySelector('#overlay-message')!.textContent = '';
        await document.fonts.ready;
        const rect = (selector: string) => document.querySelector(selector)!.getBoundingClientRect();
        const form = rect('#auth-form'), release = rect('.auth-release');
        if (release.right <= form.left) return 'left';
        if (release.bottom <= form.top) return 'above';
        if (rect('.auth-brand h1').bottom <= form.top && form.bottom <= release.top
          && release.bottom <= rect('.auth-credit').top) return 'below';
        return 'overlap';
      });
      expect(layout, `${width}×${height} ${mobile ? '触屏' : '电脑'}`).toBe(position);
      const visible = await page.evaluate(() => {
        const visible = (el: Element) => {
          const r = el.getBoundingClientRect();
          return r.top >= 0 && r.bottom <= innerHeight && r.left >= 0 && r.right <= innerWidth
            && el.scrollWidth <= el.clientWidth && el.contains(document.elementFromPoint(r.x + r.width / 2, r.y + r.height / 2));
        };
        const list = document.querySelector('.auth-release-list')!;
        const form = [...document.querySelectorAll('#username-input, #password-input, #primary-button')];
        const versions = [...list.querySelectorAll('.auth-release-heading')];
        if (!visible(list) || !form.every(visible) || versions.length !== 3 || !visible(versions[0])) return false;
        if (Math.min(innerWidth, innerHeight) === 320) {
          // 三版各写满三条时，滚动说明不应把登录按钮推到屏幕外。
          for (const ul of list.querySelectorAll('ul')) {
            while (ul.children.length < 3) ul.append(ul.firstElementChild!.cloneNode(true));
          }
          if (list.scrollHeight <= list.clientHeight || getComputedStyle(list).overflowY !== 'auto') return false;
        }
        list.scrollTop = list.scrollHeight;
        return visible(versions[2]) && visible(list.querySelector('article:last-child li:last-child')!) && form.every(visible);
      });
      expect(visible, width + '×' + height).toBe(true);
      const download = page.locator('.auth-download');
      await download.scrollIntoViewIfNeeded();
      expect(await download.evaluate((link: HTMLAnchorElement) => {
        const form = document.querySelector('#auth-form')!.getBoundingClientRect();
        const r = link.getBoundingClientRect();
        const separate = r.bottom <= form.top || r.top >= form.bottom || r.right <= form.left || r.left >= form.right;
        // 滚动位置取整后，卡片的边框可能落在半个像素内。二维码和按钮必须完整可点。
        return separate && r.left >= 0 && r.right <= innerWidth && Math.round(r.top) >= 0 && Math.round(r.bottom) <= innerHeight
          && [...link.querySelectorAll('img, .auth-download-action')].every(el => {
            const box = el.getBoundingClientRect();
            return box.width > 0 && box.height > 0 && box.top >= 0 && box.bottom <= innerHeight && link.contains(document.elementFromPoint(
              box.left + box.width / 2, box.top + box.height / 2));
          });
      }), `下载入口 ${width}×${height}`).toBe(true);
      await page.evaluate(() => document.querySelector('#overlay')!.classList.add('creating'));
      expect(await page.locator('.auth-release').isVisible()).toBe(false);
      expect(await download.isVisible()).toBe(false);
      await page.close();
    }
  } finally {
    await browser.close();
  }
}, 20_000);
