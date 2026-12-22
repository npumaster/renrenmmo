import './assets/fonts/fonts.css';
import './style.css';
import {
  CHAT_VERSION,
  CLOSE_AUTH_FAILED,
  CLOSE_PASSWORD_CHANGED,
  CLOSE_PASSWORD_UNCERTAIN,
  CLOSE_ACCOUNT_DISABLED,
  CLOSE_MAP_MISMATCH,
  CLOSE_REPLACED,
  CLOSE_SERVER_FULL,
  PASSWORD_CHANGE_UNCERTAIN_MESSAGE,
} from '@mmo/shared';
import type { AuthSuccess, ChangePasswordRequest, ServerMsg } from '@mmo/shared';
import { changePassword, clearSession, loadSession, login, logout, register, saveSession, SESSION_KEY } from './api';
import type { PasswordOutcome } from './api';
import { AuthScreen } from './authScreen';
import type { AuthView } from './authScreen';
import { AuthAttempt } from './authState';
import type { AuthInput, AuthMode } from './authState';
import type { CharacterEditor } from './characterEditor';
import { ControlIntro } from './controlIntro';
import type { Game } from './game';
import type { createInterface } from './gameEntry';
import type { SceneModels } from './entryModels';
import type { Net } from './net';
import { newEntryId, Reconnect } from './reconnect';
import { SoundPlayer } from './sound';
import { loadSettings, saveSettings, SETTINGS_KEY } from './settings';
import type { GameSettings } from './settings';

const app = document.getElementById('app') as HTMLElement;
const overlay = document.getElementById('overlay') as HTMLElement;
const auth = new AuthScreen(overlay);
const authAttempt = new AuthAttempt();
const creationRoot = document.getElementById('character-creation') as HTMLElement;
let ui: ReturnType<typeof createInterface> | undefined;
const controlIntro = new ControlIntro(document.querySelector<HTMLDialogElement>('#control-intro')!,
  open => ui?.hud.setExternalPanel(open), controlMode => changeSettings({ controlMode }));
let settings = loadSettings();
// 声音从登录页就准备着：浏览器要等用户点过、按过键才让出声，登录的那一下正好算数。
const sound = new SoundPlayer(settings);
const loginSound = document.querySelector<HTMLButtonElement>('#login-sound')!;
function updateLoginSound(): void {
  loginSound.setAttribute('aria-pressed', String(settings.musicEnabled));
  loginSound.title = settings.musicEnabled ? '关闭背景音乐' : '开启背景音乐';
  loginSound.hidden = false;
}
updateLoginSound();
loginSound.onclick = () => changeSettings({ musicEnabled: !settings.musicEnabled });

async function submitPassword(body: ChangePasswordRequest): Promise<PasswordOutcome> {
  const current = session;
  if (!current) return { ok: false, message: '请重新登录后修改密码。' };
  const outcome = await changePassword(current.token, body);
  // HTTP 结果与关闭通知可能以任意顺序到达，也不能影响已切换的新账号。
  if (session?.token !== current.token) return outcome;
  if (outcome.ok) returnToLogin('密码已修改，请使用新密码重新登录。', current.name, 'info');
  else if (outcome.error === 'invalid_session' || outcome.error === 'password_changed' || outcome.error === 'password_uncertain') {
    returnToLogin(outcome.message, current.name);
  }
  return outcome;
}

let session: AuthSuccess | null = loadSession();
let creator: CharacterEditor | null = null;
let connection: Net | null = null;
let game: Game | null = null;
let enteredWorld = false;
let entryId: string | undefined;
let sessionChanged = false;
let pageAway = false;
const available = () => !pageAway && !document.hidden && navigator.onLine;
const reconnect = new Reconnect(available, () => { void enterWorld(true); });

function retryMessage(): string {
  return navigator.onLine ? `即将重试（${reconnect.progress}）…` : '等待网络恢复…';
}

function connectivityChanged(): void {
  connection?.setForeground(available());
  reconnect.availabilityChanged();
  if (!connection && auth.view === 'reconnect') auth.setMessage(retryMessage());
}

window.addEventListener('online', connectivityChanged);
window.addEventListener('offline', connectivityChanged);
window.addEventListener('pagehide', () => { pageAway = true; connectivityChanged(); });
window.addEventListener('pageshow', () => { pageAway = false; connectivityChanged(); });
document.addEventListener('visibilitychange', connectivityChanged);

function changeSettings(change: Partial<GameSettings>): void {
  applySettings({ ...settings, ...change });
  saveSettings(change);
}

function applySettings(next: GameSettings): void {
  settings = next;
  sound.setSettings(settings);
  updateLoginSound();
  ui?.hud.setSettings(settings);
  game?.setQuality(settings.quality);
  game?.setAutoAttack(settings.autoAttack);
  game?.setCombatFeedback(settings.combatFeedback);
  game?.setSpaceAction(settings.spaceAction);
  game?.setControlMode(settings.controlMode);
}

window.addEventListener('storage', (event) => {
  const key = event.key;
  if (session && (key === SESSION_KEY || key === null)) {
    sessionChanged = loadSession()?.token !== session.token;
    if (sessionChanged && auth.view === 'reconnect' && !overlay.hidden) {
      cancelEntry();
      show('ended', '登录状态已变化，请刷新页面后进入游戏。');
    }
  }
  if (key === null || key === SETTINGS_KEY || key.startsWith(SETTINGS_KEY + '.')) applySettings(loadSettings());
});

auth.onAuthenticate = (mode, input) => { void authenticate(mode, input); };
auth.onEnter = enterWorld;
auth.onCancelReconnect = () => {
  cancelEntry();
  show('resume');
};
auth.onSwitchAccount = switchAccount;
auth.onReload = () => location.reload();
auth.onCreate = () => {
  const editor = creator, net = connection;
  if (!editor || !net) return;
  editor.requestChoice(selection => {
    if (connection !== net || auth.view !== 'creation' || auth.busy) return;
    const sent = net.send(editor.reshaping ? { t: 'confirmProfession', classId: selection.classId! } : { t: 'chooseCharacter', ...selection });
    if (sent) setBusy(true, '正在确认角色…', true);
    else auth.setMessage('连接已断开，请重新进入游戏。', 'error');
  });
};

// 静态表单保持禁用，所有提交处理器就绪后才允许输入与操作。
show(session ? 'resume' : 'login');

function show(next: Exclude<AuthView, 'creation'>, text?: string, tone: 'info' | 'error' = text ? 'error' : 'info'): void {
  if (!creationRoot.hidden) creator?.close();
  auth.show(next, { name: session?.name, message: text, tone });
}

function setBusy(value: boolean, text?: string, allowReload = false): void {
  auth.setBusy(value, text, allowReload);
  if (auth.view === 'creation') creator?.setBusy(value);
}

function forgetSession(): void {
  if (session) clearSession(session.token);
  session = null;
}

function switchAccount(): void {
  const token = session?.token;
  returnToLogin();
  if (token) logout(token);
}

function stopWorld(): void {
  const previous = connection;
  connection = null;
  previous?.close();
  controlIntro.close();
  ui?.hud.chat.reset();
  game?.stop();
  game = null;
  ui?.menu.password.reset();
}

function cancelEntry(): void {
  entryId = undefined;
  reconnect.reset();
  stopWorld();
}

function returnToLogin(text?: string, name = '', tone: 'info' | 'error' = 'error'): void {
  authAttempt.reset();
  forgetSession();
  cancelEntry();
  auth.resetCredentials(name);
  show('login', text, tone);
  auth.focusCredentials();
}

async function authenticate(action: AuthMode, { username, password }: AuthInput): Promise<void> {
  if (authAttempt.pending) return;
  setBusy(true, action === 'login' ? '正在登录…' : '正在注册…');
  // 与认证并行，只预取模块。未提交表单、停在继续游戏页面时不请求三维场景。
  void import('./gameEntry').catch(() => { /* 正式进入时统一处理加载失败。 */ });
  const outcome = await authAttempt.run(() => action === 'login' ? login(username, password) : register(username, password));
  if (!outcome) return;
  if (!outcome.ok) {
    auth.showError(outcome);
    return;
  }
  auth.resetCredentials(username);
  session = { token: outcome.token, name: outcome.name };
  sessionChanged = false;
  saveSession(session);
  enterWorld();
}

async function enterWorld(automatic = false): Promise<void> {
  if (!session || connection) return;
  if (!automatic) {
    reconnect.reset();
    entryId = newEntryId();
  }
  const id = entryId;
  if (!id) return;
  const current = session;
  const { token, name } = current;
  const start = performance.now();
  show(automatic ? 'reconnect' : 'resume');
  setBusy(true, '正在连接服务器…', true);
  let entry: typeof import('./gameEntry');
  try {
    entry = await import('./gameEntry');
    if (session !== current || entryId !== id) return;
    if (!ui) {
      ui = entry.createInterface();
      const { hud, menu } = ui;
      menu.onChange = changeSettings;
      menu.onLogout = switchAccount;
      menu.password.onSubmit = submitPassword;
      hud.onToggleSound = () => changeSettings({ sfxEnabled: !settings.sfxEnabled });
      hud.onPanelSound = () => sound.play('click');
      hud.setSettings(settings);
    }
  } catch (error) {
    if (session !== current || entryId !== id) return;
    console.error('游戏界面加载失败', error);
    show('ended', '场景文件加载失败，请检查网络后点「重新进入」加载最新版本。');
    return;
  }
  const { hud, characters } = ui;
  const flag = new URLSearchParams(location.search).get('profile');
  const profile = flag === '1' || flag === '' ? new entry.RenderProfile(start) : undefined;
  const net = new entry.Net();
  connection = net;
  let recoverable = automatic;
  let loading = false;
  let creating = false;
  const buffered: ServerMsg[] = [];

  function failStartup(error: unknown, explanation: string): void {
    if (connection !== net) return;
    console.error(explanation, error);
    cancelEntry();
    show('ended', explanation);
  }

  net.onMessage = (msg) => {
    if (connection !== net) return;
    if (msg.t === 'createCharacter') {
      recoverable = false;
      profile?.connected();
      creating = !msg.reshape;
      void import('./characterEditor').then(({ CharacterEditor }) => {
        if (connection !== net) return;
        creator ??= new CharacterEditor(creationRoot, characters);
        auth.show('creation', { reshaping: !!msg.reshape });
        creator.open(session?.name ?? '冒险者', msg.reshape);
      }).catch((err: unknown) => {
        failStartup(err, '角色界面加载失败，请检查网络后重新进入。');
      });
      return;
    }
    if (msg.t === 'creationError') {
      setBusy(false);
      auth.setMessage('角色暂时无法保存，请重试。', 'error');
      return;
    }
    // 队伍状态先于随后到达的队聊进入聊天会话，场景加载时也保持这个顺序。
    if (msg.t === 'partyState') hud.chat.setParty(msg.state?.partyId ?? null);
    if (msg.t === 'chatMessage' || msg.t === 'chatError') {
      const accepted = hud.chat.receive(msg);
      if (accepted?.channel === 'nearby' && !document.hidden) game?.showNearbySpeech(accepted.from, accepted.text);
      return;
    }
    // 场景加载期间也按网络顺序收下公告，以免后到的聊天先占用更大的消息编号。
    if (msg.t === 'systemNotice') hud.chat.receive(msg);
    if (msg.t === 'bossStatus' && msg.notice) hud.chat.receive(msg.notice);
    if (msg.t !== 'welcome') {
      if (game) game.handleMessage(msg);
      else if (loading && msg.t !== 'snap' && msg.t !== 'hit' && msg.t !== 'heal') buffered.push(msg);
      return;
    }
    profile?.connected();
    profile?.mark('welcome');
    recoverable = true;
    // 服务器确认新建成功后再登记，加载场景期间断线也能在下次入场继续确认。
    if (creating) controlIntro.markNew(name);
    if (msg.chatVersion === CHAT_VERSION) hud.chat.start(name, request => net.send(request));
    else hud.chat.reset();
    show(automatic ? 'reconnect' : 'resume');
    loading = true;
    setBusy(true, '正在加载场景…', true);
    void Promise.all([
      entry.worldAssets(characters).then(value => { profile?.mark('assets'); return value; }),
      entry.prepareMap(msg.seed).then(value => { profile?.mark('map'); return value; }),
    ]).then(async ([assets, prepared]) => {
      if (connection !== net) return;
      let stage: Awaited<ReturnType<typeof entry.worldRenderer>> | undefined;
      const deviceLost = (error: unknown) => {
        if (connection !== net) return;
        // 丢失设备后不在正在战斗的场景内重建对象，保留会话，重新进入时沿用默认后端。
        const url = new URL(location.href);
        url.searchParams.delete('renderer');
        history.replaceState(history.state, '', url);
        failStartup(error, 'WebGPU 已中断，请点「重新进入」使用 WebGL 2。');
      };
      try {
        let models: SceneModels | undefined;
        const view = !automatic && !enteredWorld && matchMedia('(pointer: coarse)').matches && available()
          ? entry.protectedEntryView(prepared.map.size, msg.selfId, buffered) : undefined;
        if (view) {
          profile?.mark('preload');
          models = await entry.prepareEntryModels(characters, assets.items, view,
            () => connection === net && available(),
            (done, total) => auth.setMessage(`正在预下载场景资源… ${done}/${total}`));
          if (connection !== net) return;
          auth.setMessage('正在加载场景…');
        }
        profile?.mark('init');
        stage = await entry.worldRenderer(location.search, deviceLost);
        if (connection !== net) {
          entry.disposeRenderer(stage.renderer);
          return;
        }
        game = new assets.Game(app, net, hud, sound, characters, assets.items, assets.landscape, assets.nature,
          msg.selfId, msg.seed, settings.quality, stage.renderer, prepared.map, prepared.atlases, prepared.terrainData, profile, models);
        game.setAutoAttack(settings.autoAttack);
        game.setCombatFeedback(settings.combatFeedback);
        game.setSpaceAction(settings.spaceAction);
        game.setControlMode(settings.controlMode);
        if (stage.fallback) hud.setBanner('WebGPU 暂不可用，已使用 WebGL 2。');
        for (const entry of buffered) game.handleMessage(entry);
        buffered.length = 0;
        net.send({ t: 'syncReady' });
        enteredWorld = true;
        reconnect.ready();
        auth.hide();
        controlIntro.showIfPending(name);
      } catch (err) {
        if (stage && !game) {
          entry.disposeRenderer(stage.renderer);
          if (entry.isWebGPU(stage.renderer)) return deviceLost(err);
        }
        failStartup(err, err instanceof entry.WebGLContextError ? err.message : '游戏场景初始化失败，请重新进入。');
      }
    }, (err: unknown) => failStartup(err, '场景文件加载失败，请检查网络后点「重新进入」加载最新版本。'));
  };

  net.onClose = (code) => {
    // 切换账号后旧连接可能才收到关闭事件，不能清掉新账号的会话或画面。
    if (connection !== net) return;
    stopWorld();
    if (code === CLOSE_PASSWORD_CHANGED) {
      returnToLogin('密码已修改，请使用新密码重新登录。', name, 'info');
    } else if (code === CLOSE_PASSWORD_UNCERTAIN) {
      returnToLogin(PASSWORD_CHANGE_UNCERTAIN_MESSAGE, name);
    } else if (code === CLOSE_ACCOUNT_DISABLED) {
      returnToLogin('账号已被禁用，请联系管理员。', name);
    } else if (code === CLOSE_AUTH_FAILED) {
      returnToLogin('登录已过期，请重新登录。', name);
    } else if (code === CLOSE_REPLACED) {
      show('ended', '这个账号在别处进入了游戏，这里的连接已断开。');
    } else if (code === CLOSE_MAP_MISMATCH) {
      show('ended', '游戏已更新，请刷新页面后进入游戏。');
    } else if (sessionChanged) {
      show('ended', '登录状态已变化，请刷新页面后进入游戏。');
    } else if (recoverable && reconnect.schedule(code)) {
      show('reconnect');
      setBusy(true, retryMessage());
    } else if (code === 1008) {
      show('resume', '操作过于频繁，请稍后再试。');
    } else if (code === CLOSE_SERVER_FULL) {
      show('resume', '服务器人数已满，请稍后再试。');
    } else {
      show('resume', '暂时无法连接服务器，请检查网络后重试。');
    }
  };

  // 已有入场意图时并行下载主循环代码，地图种子和场景资源仍等 welcome。
  void import('./game').catch(() => { /* worldAssets 负责报告错误。 */ });
  net.setForeground(available());
  net.connect(token, id, automatic);
}
