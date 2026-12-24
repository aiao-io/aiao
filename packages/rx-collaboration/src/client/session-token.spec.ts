/**
 * 命令与查回执用的会话令牌（ADMIN-US-290 阶段 E2，构建计划 §4.1）：用真的 supabase-js 客户端，会话存在内存里、令牌的到期时刻由用例定，只有
 * Auth 的回答是替身。换新令牌时 supabase-js 自己会重试近 30 秒，用假时钟跳过。
 */
import { createClient } from '@supabase/supabase-js';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { sessionToken } from './session-token.js';

const storageKey = 'session';
const userId = 'u-owner';

/** 一个令牌：supabase-js 只解析它的载荷，不验签。 */
const jwt = (exp: number) =>
  ['e30', Buffer.from(JSON.stringify({ exp, sub: userId })).toString('base64url'), 'c2ln'].join('.');

/** 存着一份会话的客户端；`lifetime` 是令牌还有多少秒到期（负数为已过期），`answer` 是 Auth 换新令牌时的回答。 */
function signedIn(lifetime: number, answer: () => Promise<Response>) {
  const expiresAt = Math.floor(Date.now() / 1000) + lifetime;
  const session = {
    access_token: jwt(expiresAt),
    refresh_token: 'r',
    token_type: 'bearer',
    expires_in: 3600,
    expires_at: expiresAt,
    user: { id: userId }
  };
  const store = new Map([[storageKey, JSON.stringify(session)]]);
  const storage = {
    getItem: (key: string) => store.get(key) ?? null,
    setItem: (key: string, value: string) => void store.set(key, value),
    removeItem: (key: string) => void store.delete(key)
  };
  const fetch = vi.fn(answer);
  const client = createClient('http://auth.test', 'anon', {
    global: { fetch },
    auth: { storageKey, storage, autoRefreshToken: false }
  });
  return { client, fetch, accessToken: session.access_token, kept: () => store.has(storageKey) };
}
/** 等到结束，跳过 supabase-js 的重试等待。 */
async function settled(work: Promise<string>): Promise<unknown> {
  const outcome = work.catch((error: unknown) => error);
  await vi.advanceTimersByTimeAsync(60_000);
  return outcome;
}

beforeEach(() => {
  vi.useFakeTimers();
  // supabase-js 把换新失败写进控制台：连不上的按警告，被拒绝的按错误
  vi.spyOn(console, 'warn').mockImplementation(() => undefined);
  vi.spyOn(console, 'error').mockImplementation(() => undefined);
});
afterEach(() => {
  vi.useRealTimers();
  vi.restoreAllMocks();
});

describe('sessionToken', () => {
  it('令牌没到期：直接交回，不请求 Auth', async () => {
    const { client, fetch, accessToken } = signedIn(3600, async () => Response.error());
    await expect(sessionToken(client, userId)).resolves.toBe(accessToken);
    expect(fetch).not.toHaveBeenCalled();
  });

  it.each([
    ['断网', () => Promise.reject(new TypeError('Failed to fetch'))],
    ['Auth 暂时不可用（503）', async () => new Response(null, { status: 503 })]
  ])('令牌已过期、换新时 %s：暂时不可用，会话还在，不当作会话失效', async (_name, answer) => {
    const { client, kept } = signedIn(-100, answer);
    await expect(settled(sessionToken(client, userId))).resolves.toMatchObject({
      name: 'CollaborationError',
      code: 'unavailable',
      message: '服务暂时不可用，请稍后按原请求重试'
    });
    expect(kept()).toBe(true);
  });

  it('令牌已过期、Auth 拒绝换新（刷新令牌已作废）：会话真的没有了', async () => {
    const revoked = { code: 'refresh_token_not_found', message: 'Invalid Refresh Token: Refresh Token Not Found' };
    const { client, kept } = signedIn(-100, async () => Response.json(revoked, { status: 400 }));
    await expect(settled(sessionToken(client, userId))).resolves.toMatchObject({
      code: 'unauthenticated',
      message: '请重新登录'
    });
    expect(kept()).toBe(false);
  });

  it('没有会话，或会话是另一个账号的：会话失效', async () => {
    const gone = { code: 'unauthenticated', message: '请重新登录' };
    const { client } = signedIn(3600, async () => Response.error());
    await expect(sessionToken(client, 'u-other')).rejects.toMatchObject(gone);
    await expect(sessionToken(client, undefined)).rejects.toMatchObject(gone);
    await client.auth.signOut({ scope: 'local' });
    await expect(settled(sessionToken(client, userId))).resolves.toMatchObject(gone);
  });
});
