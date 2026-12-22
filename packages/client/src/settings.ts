export type QualityMode = 'auto' | 'low' | 'high' | 'ultra';
export type HudScale = 85 | 100 | 115;
export type SpaceAction = 'dodge' | 'jump';
export type ControlMode = 'mouse' | 'wasd';

export const VOLUME_LABELS = {
  volume: '总音量', musicVolume: '音乐音量', combatVolume: '战斗音效', ambientVolume: '环境音效', uiVolume: '界面音效',
} as const;
export type VolumeKey = keyof typeof VOLUME_LABELS;
export const VOLUME_KEYS = Object.keys(VOLUME_LABELS) as VolumeKey[];

export interface GameSettings extends Record<VolumeKey, number> {
  sfxEnabled: boolean;
  musicEnabled: boolean;
  quality: QualityMode;
  hudScale: HudScale;
  showStats: boolean;
  autoAttack: boolean;
  combatFeedback: boolean;
  spaceAction: SpaceAction;
  controlMode: ControlMode;
}

export const DEFAULT_SETTINGS: Readonly<GameSettings> = {
  sfxEnabled: true, musicEnabled: true,
  volume: 100, musicVolume: 35, combatVolume: 80, ambientVolume: 40, uiVolume: 60,
  quality: 'auto', hudScale: 100, showStats: false, autoAttack: true, combatFeedback: true,
  spaceAction: 'dodge', controlMode: 'wasd',
};
export const SETTINGS_KEY = 'mmo25d.settings';
const settingNames = Object.keys(DEFAULT_SETTINGS) as (keyof GameSettings)[];

function parseValue(raw: string | null): unknown {
  if (raw === null) return undefined;
  try { return JSON.parse(raw); }
  catch { return undefined; }
}

export function loadSettings(storage?: Pick<Storage, 'getItem'>): GameSettings {
  const settings = { ...DEFAULT_SETTINGS };
  try {
    const source = storage ?? localStorage;
    const previous = parseValue(source.getItem(SETTINGS_KEY));
    const saved: Record<string, unknown> = previous && typeof previous === 'object' ? { ...previous } : {};
    // 旧静音只为尚未单独保存的开关提供初值，开启其中一路不能顺带开启另一路。
    const muted = parseValue(source.getItem(SETTINGS_KEY + '.muted'));
    const legacyMuted = typeof muted === 'boolean' ? muted
      : typeof saved.muted === 'boolean' ? saved.muted : source.getItem('mmo25d.muted') === '1';
    for (const key of settingNames) {
      const value = parseValue(source.getItem(SETTINGS_KEY + '.' + key));
      if (value !== undefined) saved[key] = value;
    }
    if (typeof saved.combatFeedback === 'boolean') settings.combatFeedback = saved.combatFeedback;
    settings.sfxEnabled = typeof saved.sfxEnabled === 'boolean' ? saved.sfxEnabled : !legacyMuted;
    settings.musicEnabled = typeof saved.musicEnabled === 'boolean' ? saved.musicEnabled : !legacyMuted;
    for (const key of VOLUME_KEYS) {
      const volume = saved[key];
      if (typeof volume === 'number' && Number.isFinite(volume)) settings[key] = Math.min(100, Math.max(0, Math.round(volume)));
    }
    if (saved.quality === 'auto' || saved.quality === 'low' || saved.quality === 'high' || saved.quality === 'ultra') settings.quality = saved.quality;
    if (saved.hudScale === 85 || saved.hudScale === 100 || saved.hudScale === 115) settings.hudScale = saved.hudScale;
    if (saved.spaceAction === 'dodge' || saved.spaceAction === 'jump') settings.spaceAction = saved.spaceAction;
    if (saved.controlMode === 'mouse' || saved.controlMode === 'wasd') settings.controlMode = saved.controlMode;
    if (typeof saved.showStats === 'boolean') settings.showStats = saved.showStats;
    if (typeof saved.autoAttack === 'boolean') settings.autoAttack = saved.autoAttack;
    else {
      // 旧版既有整份设置，也有按字段保存的设置；沿用玩家已关闭的战斗辅助偏好。
      const legacy = parseValue(source.getItem(SETTINGS_KEY + '.autoRetaliate'));
      if (typeof legacy === 'boolean') settings.autoAttack = legacy;
      else if (typeof saved.autoRetaliate === 'boolean') settings.autoAttack = saved.autoRetaliate;
    }
  } catch {
    // 浏览器禁用存储时，沿用已经读到的偏好。
  }
  return settings;
}

export function saveSettings(change: Partial<GameSettings>, storage?: Pick<Storage, 'setItem'>): void {
  try {
    const store = storage ?? localStorage;
    // 每个选项单独写，两个标签页同时调节不同选项时也不会互相覆盖。
    for (const key of settingNames) {
      const value = change[key];
      if (value !== undefined) store.setItem(SETTINGS_KEY + '.' + key, JSON.stringify(value));
    }
  } catch {
    // 本次游戏继续使用内存里的设置。
  }
}
