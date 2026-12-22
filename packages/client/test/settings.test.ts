import { describe, expect, it } from 'vitest';
import { DEFAULT_SETTINGS, loadSettings, saveSettings } from '../src/settings';

function storage() {
  const values = new Map<string, string>();
  return {
    getItem: (key: string) => values.get(key) ?? null,
    setItem: (key: string, value: string) => { values.set(key, value); },
  };
}

describe('本机游戏设置', () => {
  it('保留旧主音量，音乐、战斗、环境与界面四路独立校验及保存', () => {
    const local = storage();
    local.setItem('mmo25d.settings', '{"muted":true,"volume":22,"uiVolume":"false"}');
    expect(loadSettings(local)).toEqual({ ...DEFAULT_SETTINGS, volume: 22, sfxEnabled: false, musicEnabled: false });
    saveSettings({ musicVolume: 12.7, ambientVolume: -1, combatVolume: 101 }, local);
    saveSettings({ musicEnabled: true }, local);
    expect(loadSettings(local)).toMatchObject({
      sfxEnabled: false, musicEnabled: true, volume: 22, musicVolume: 13, combatVolume: 100, ambientVolume: 0, uiVolume: 60,
    });
  });

  it('沿用旧静音偏好，新设置与恢复默认都能跨登录保存', () => {
    const local = storage();
    local.setItem('mmo25d.muted', '1');
    local.setItem('mmo25d.session', '登录状态');
    expect(loadSettings(local)).toEqual({ ...DEFAULT_SETTINGS, sfxEnabled: false, musicEnabled: false });
    const settings = { ...DEFAULT_SETTINGS, combatFeedback: false, musicEnabled: false, volume: 24, quality: 'low', hudScale: 115, showStats: false, autoAttack: false, spaceAction: 'jump', controlMode: 'mouse' } as const;
    saveSettings(settings, local);
    expect(loadSettings(local)).toEqual(settings);
    saveSettings(DEFAULT_SETTINGS, local);
    expect(loadSettings(local)).toEqual(DEFAULT_SETTINGS);
    expect(local.getItem('mmo25d.session')).toBe('登录状态');
  });

  it('按字段的旧静音优先，两个新开关独立覆盖，损坏的值沿用旧偏好', () => {
    const local = storage();
    local.setItem('mmo25d.settings', '{"muted":false,"musicVolume":56}');
    local.setItem('mmo25d.settings.muted', 'true');
    local.setItem('mmo25d.settings.musicEnabled', '"false"');
    local.setItem('mmo25d.settings.sfxEnabled', '1');
    expect(loadSettings(local)).toMatchObject({ sfxEnabled: false, musicEnabled: false });
    saveSettings({ sfxEnabled: true }, local);
    expect(loadSettings(local)).toMatchObject({ sfxEnabled: true, musicEnabled: false });
    saveSettings({ musicEnabled: true }, local);
    saveSettings({ sfxEnabled: false }, local);
    expect(loadSettings(local)).toMatchObject({ sfxEnabled: false, musicEnabled: true, musicVolume: 56 });
  });

  it('另一个标签页的旧值不会覆盖已保存的音量', () => {
    const local = storage();
    local.setItem('mmo25d.settings', '{"quality":"high","volume":100}');
    saveSettings({ volume: 63 }, local);
    saveSettings({ hudScale: 85 }, local);
    expect(loadSettings(local)).toEqual({ ...DEFAULT_SETTINGS, quality: 'high', volume: 63, hudScale: 85 });
  });

  it('默认使用 WASD 操作，只接受鼠标走位或 WASD，并能跨登录保存', () => {
    const local = storage();
    expect(loadSettings(local).controlMode).toBe('wasd');
    local.setItem('mmo25d.settings.controlMode', '"mouse"');
    expect(loadSettings(local).controlMode).toBe('mouse');
    local.setItem('mmo25d.settings.controlMode', '"invalid"');
    expect(loadSettings(local).controlMode).toBe('wasd');
    saveSettings({ controlMode: 'mouse' }, local);
    expect(loadSettings(local).controlMode).toBe('mouse');
  });

  it('空格键默认闪避，只接受闪避或跳跃，并能从旧设置读取跳跃偏好', () => {
    const local = storage();
    expect(loadSettings(local).spaceAction).toBe('dodge');
    local.setItem('mmo25d.settings', '{"spaceAction":"jump"}');
    expect(loadSettings(local).spaceAction).toBe('jump');
    local.setItem('mmo25d.settings.spaceAction', '"invalid"');
    expect(loadSettings(local).spaceAction).toBe('dodge');
    saveSettings({ spaceAction: 'jump' }, local);
    expect(loadSettings(local).spaceAction).toBe('jump');
  });

  it('独立校验每个选项，损坏的设置仍可读取旧音效开关', () => {
    const local = storage();
    local.setItem('mmo25d.settings', '{"quality":"medium","volume":134,"hudScale":-1,"showStats":false,"muted":"1"}');
    expect(loadSettings(local)).toEqual({ ...DEFAULT_SETTINGS, showStats: false });
    local.setItem('mmo25d.muted', '1');
    local.setItem('mmo25d.settings', '{');
    expect(loadSettings(local)).toEqual({ ...DEFAULT_SETTINGS, sfxEnabled: false, musicEnabled: false });
  });

  it('禁用存储时仍能读取默认值与应用本次修改', () => {
    const denied = () => { throw new Error('存储不可用'); };
    expect(loadSettings({ getItem: denied })).toEqual(DEFAULT_SETTINGS);
    expect(() => saveSettings({ volume: 0 }, { setItem: denied })).not.toThrow();
  });

  it('旧设置默认开启主动攻击，只接受布尔偏好，并与其他标签页的设置独立保存', () => {
    const local = storage();
    local.setItem('mmo25d.settings', '{"volume":42,"autoAttack":"false"}');
    expect(loadSettings(local)).toMatchObject({ volume: 42, autoAttack: true });
    saveSettings({ autoAttack: false }, local);
    saveSettings({ volume: 70 }, local);
    expect(loadSettings(local)).toMatchObject({ volume: 70, autoAttack: false });
  });

  it('迁移旧反击的关闭偏好，字段存储优先于旧整份设置，新主动攻击设置优先级最高', () => {
    const local = storage();
    local.setItem('mmo25d.settings', '{"autoRetaliate":false}');
    expect(loadSettings(local).autoAttack).toBe(false);
    local.setItem('mmo25d.settings', '{"autoRetaliate":true}');
    local.setItem('mmo25d.settings.autoRetaliate', 'false');
    expect(loadSettings(local).autoAttack).toBe(false);
    saveSettings({ autoAttack: true }, local);
    expect(loadSettings(local).autoAttack).toBe(true);
    saveSettings({ autoAttack: false }, local);
    local.setItem('mmo25d.settings.autoRetaliate', 'true');
    expect(loadSettings(local).autoAttack).toBe(false);
  });

  it('损坏的旧反击字段回退到有效整份偏好，两者无效时使用默认开启', () => {
    const local = storage();
    local.setItem('mmo25d.settings', '{"autoRetaliate":false}');
    local.setItem('mmo25d.settings.autoRetaliate', '"false"');
    expect(loadSettings(local).autoAttack).toBe(false);
    local.setItem('mmo25d.settings', '{"autoRetaliate":"false"}');
    expect(loadSettings(local).autoAttack).toBe(true);
  });

  it('场景画质接受新增的超清档，非法值回退到自动', () => {
    const local = storage();
    local.setItem('mmo25d.settings.quality', '"ultra"');
    expect(loadSettings(local).quality).toBe('ultra');
    saveSettings({ quality: 'ultra' }, local);
    expect(loadSettings(local).quality).toBe('ultra');
    local.setItem('mmo25d.settings.quality', '"extreme"');
    expect(loadSettings(local).quality).toBe('auto');
  });
});
