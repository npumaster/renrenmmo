import { API_PATH } from '@mmo/shared';
import type { ApiError, ApiErrorCode, AuthRequest, AuthSuccess, ChangePasswordRequest } from '@mmo/shared';

export type AuthOutcome = ({ ok: true } & AuthSuccess) | { ok: false; message: string; error?: ApiErrorCode };
export type PasswordOutcome = { ok: true } | { ok: false; message: string; error?: ApiErrorCode };

export const SESSION_KEY = 'mmo25d.session';
export const AUTH_TIMEOUT_MS = 20_000;

// 接口和页面同源：开发时由 Vite 代理到游戏服务器，上线时由反向代理转发。

export function register(username: string, password: string): Promise<AuthOutcome> {
  return postAuth('register', { username, password });
}

export function login(username: string, password: string): Promise<AuthOutcome> {
  return postAuth('login', { username, password });
}

/** 让服务端的会话失效。失败也没关系，本地的令牌已经清掉了。 */
export function logout(token: string): void {
  fetch(`${API_PATH}/logout`, { method: 'POST', keepalive: true, headers: { authorization: `Bearer ${token}` } }).catch(() => {});
}

export async function changePassword(token: string, body: ChangePasswordRequest): Promise<PasswordOutcome> {
  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), 20_000);
  try {
    const res = await fetch(`${API_PATH}/password`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', authorization: `Bearer ${token}` },
      body: JSON.stringify(body),
      signal: controller.signal,
    });
    if (res.status === 204) return { ok: true };
    const data = await res.json().catch(() => null) as Partial<ApiError> | null;
    return { ok: false, error: data?.error, message: typeof data?.message === 'string' ? data.message : '服务器暂时不可用，请稍后再试。' };
  } catch {
    return { ok: false, message: '未能确认修改结果，请检查网络；若登录失效，请尝试用新密码登录。' };
  } finally {
    clearTimeout(timeout);
  }
}

async function postAuth(action: 'register' | 'login', body: AuthRequest): Promise<AuthOutcome> {
  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), AUTH_TIMEOUT_MS);
  try {
    const res = await fetch(`${API_PATH}/${action}`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify(body),
      signal: controller.signal,
    });
    // 超时覆盖读取响应体，避免代理已返回响应头但始终不发送正文。
    const data = await res.json().catch((error: unknown) => {
      if (controller.signal.aborted) throw error;
      return null;
    }) as Partial<AuthSuccess & ApiError> | null;
    if (res.ok && typeof data?.token === 'string' && typeof data.name === 'string') {
      return { ok: true, token: data.token, name: data.name };
    }
    return {
      ok: false,
      error: data?.error,
      message: typeof data?.message === 'string' ? data.message : '服务器暂时不可用，请稍后再试。',
    };
  } catch {
    return { ok: false, message: action === 'register'
      ? '注册结果尚未确认，请检查网络后尝试登录；若尚未注册成功，可稍后再试。'
      : controller.signal.aborted ? '登录等待超时，请检查网络后重试。' : '暂时无法连接服务器，请检查网络后重试。' };
  } finally {
    clearTimeout(timeout);
  }
}

// ---- 本地保存的登录状态 ----

export function loadSession(): AuthSuccess | null {
  try {
    const value = JSON.parse(localStorage.getItem(SESSION_KEY) ?? 'null') as Partial<AuthSuccess> | null;
    if (value && typeof value.token === 'string' && typeof value.name === 'string') {
      return { token: value.token, name: value.name };
    }
  } catch {
    // 读不了 localStorage 或者内容损坏，都当作没登录。
  }
  return null;
}

export function saveSession(session: AuthSuccess): void {
  try {
    localStorage.setItem(SESSION_KEY, JSON.stringify(session));
  } catch {
    // 隐私模式下可能不能写 localStorage，这时只是刷新页面后要重新登录。
  }
}

export function clearSession(token: string): void {
  try {
    // 同一浏览器的另一个标签页可能已经保存了新的登录。
    if (loadSession()?.token === token) localStorage.removeItem(SESSION_KEY);
  } catch {
    // 同上。
  }
}
