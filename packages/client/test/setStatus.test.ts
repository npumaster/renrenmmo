import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';
import { expect, it } from 'vitest';
import { EQUIPMENT_SETS, SET_FX_LABELS } from '@mmo/shared';

it('军装触发提示与各档装备详情使用相同的效果名称', () => {
  const names = {
    breaker: { 5: 'breakerSpread' },
    oathkeeper: { 4: 'oathShield', 5: 'lastStand' },
    dragonspawn: { 5: 'dragonBlood' },
    riftweaver: { 5: 'riftEcho' },
    moonveil: { 5: 'moonRevive' },
    sundrake: { 5: 'sundrake' },
  } as const;
  for (const set of Object.values(EQUIPMENT_SETS)) {
    if (!set.effectKey || !(set.effectKey in names)) continue;
    for (const [pieces, effect] of Object.entries(names[set.effectKey as keyof typeof names])) {
      expect(SET_FX_LABELS[effect]).toBe(set.effects.find(e => e.pieces === Number(pieces))?.name);
    }
  }
});

const chromiumPath = process.env.MMO_AUTH_TEST_CHROMIUM;
declare const SetUI: typeof import('../src/setStatus');

it.skipIf(!chromiumPath)('誓约护盾只显示剩余值，混穿和换档后及时更新效果来源', async () => {
  const { build } = await import('vite');
  const output = await build({
    root: fileURLToPath(new URL('..', import.meta.url)), configFile: false, publicDir: false, logLevel: 'error',
    build: { write: false, lib: { entry: 'src/setStatus.ts', formats: ['iife'], name: 'SetUI' } },
  });
  const bundle = Array.isArray(output) ? output[0] : output;
  if (!('output' in bundle)) throw Error('未生成套装状态组件');
  const { chromium } = createRequire(new URL('../../../tools/models/package.json', import.meta.url))('playwright-core');
  const browser = await chromium.launch({ executablePath: chromiumPath, args: ['--no-sandbox'] });
  try {
    const page = await browser.newPage();
    await page.addScriptTag({ content: bundle.output[0].code });
    const result = await page.evaluate(() => {
      const panel = new SetUI.SetStatusPanel();
      document.body.append(panel.element);
      const observer = new MutationObserver(() => {});
      observer.observe(panel.element, { attributeFilter: ['hidden'] });
      for (let frame = 0; frame < 10; frame++) panel.update(performance.now(), frame);
      const idleChanges = observer.takeRecords().length;
      const row = () => [...panel.element.children].map(el => el.textContent).filter(Boolean);
      panel.flash('oathShield', 9);
      panel.setState({ effects: [], shield: 7 });
      panel.update(performance.now(), 100);
      const shield = row();
      panel.setState({ effects: [{ effect: 'lastStand', set: 'mil_adventurer_3', until: 2100 }], shield: 3 });
      panel.update(performance.now(), 100);
      const mixed = row();
      for (const set of ['mil_adventurer_4', 'mil_adventurer_7'] as const) {
        panel.setState({ effects: [{ effect: 'dragonBlood', set, until: 6100 }] });
        panel.update(performance.now(), 100);
      }
      const changed = row();
      panel.update(performance.now(), 6100);
      panel.update(performance.now(), 6200);
      const visibilityChanges = observer.takeRecords().length;
      observer.disconnect();
      return { shield, mixed, changed, hidden: panel.element.hidden, idleChanges, visibilityChanges };
    });
    expect(result).toEqual({
      shield: ['誓约护盾 7'],
      mixed: ['尉官破军', '誓约护盾 3', '不屈誓约 2s'],
      changed: ['大元帅·战神', '龙血觉醒 6s'],
      hidden: true,
      idleChanges: 0,
      visibilityChanges: 2,
    });
  } finally { await browser.close(); }
}, 20_000);
