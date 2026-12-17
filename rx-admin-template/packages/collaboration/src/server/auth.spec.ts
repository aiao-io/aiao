import { describe, expect, it, vi } from 'vitest';
import { CollaborationError } from '../model.js';
import { authLookup } from './auth.js';

/** 接受了连接却始终不应答的 Auth：只在请求被中止时以中止原因结算。 */
const hanging: typeof globalThis.fetch = (_input, init) =>
  new Promise((_resolve, reject) => {
    init?.signal?.addEventListener('abort', () => reject(init.signal?.reason));
  });
const failureOf = (work: Promise<unknown>) =>
  work.then(
    () => undefined,
    (failure: unknown) => failure
  );

describe('接受邀请时向 Auth 确认账号（只用 fetch，与 supabase-js 的 getUser 同一个接口）', () => {
  it('以用户自己的令牌与公开 key 调用 /auth/v1/user，返回 Auth 记录的邮箱与验证时间', async () => {
    const fetch = vi.fn(async () =>
      Response.json({ id: 'user', email: 'Member@Example.test', email_confirmed_at: '2026-11-17T00:00:00Z', role: 'x' })
    );
    const lookup = authLookup({ url: 'https://project.supabase.test/', key: 'public-key', fetch });
    await expect(lookup.getUser('access-token')).resolves.toEqual({
      data: { user: { id: 'user', email: 'Member@Example.test', email_confirmed_at: '2026-11-17T00:00:00Z' } },
      error: null
    });
    expect(fetch).toHaveBeenCalledWith('https://project.supabase.test/auth/v1/user', {
      headers: { apikey: 'public-key', authorization: 'Bearer access-token', accept: 'application/json' },
      signal: expect.any(AbortSignal)
    });
  });
  it('Auth 拒绝令牌（账号已删除、会话失效）时返回空用户加错误，邮箱未验证时验证时间为空', async () => {
    const rejected = authLookup({
      url: 'https://project.supabase.test',
      key: 'k',
      fetch: vi.fn(async () => Response.json({ msg: 'invalid JWT' }, { status: 403 }))
    });
    await expect(rejected.getUser('t')).resolves.toEqual({ data: { user: null }, error: { status: 403 } });
    const unverified = authLookup({
      url: 'https://project.supabase.test',
      key: 'k',
      fetch: vi.fn(async () => Response.json({ id: 'user', email: 'a@b.test', email_confirmed_at: null }))
    });
    await expect(unverified.getUser('t')).resolves.toMatchObject({
      data: { user: { id: 'user', email_confirmed_at: null } },
      error: null
    });
  });
  it('Auth 不可达或 5xx 时按暂时不可用抛出，客户端稍后用原请求重试', async () => {
    for (const fetch of [
      vi.fn(async () => {
        throw new TypeError('fetch failed');
      }),
      vi.fn(async () => new Response('upstream error', { status: 502 }))
    ]) {
      const lookup = authLookup({ url: 'https://project.supabase.test', key: 'k', fetch });
      const error = await lookup.getUser('t').catch((failure: unknown) => failure);
      expect(error).toBeInstanceOf(CollaborationError);
      expect(error).toMatchObject({ code: 'unavailable' });
    }
  });
  it('Auth 接受连接却不应答时按时限中止，按暂时不可用抛出，不挂到入口的请求时限', async () => {
    const lookup = authLookup({ url: 'https://project.supabase.test', key: 'k', fetch: hanging, timeoutMs: 20 });
    const error = await failureOf(lookup.getUser('t'));
    expect(error).toBeInstanceOf(CollaborationError);
    expect(error).toMatchObject({ code: 'unavailable' });
  });
  it.each([
    ['2xx 却是网关的 HTML 错误页', () => new Response('<html>bad gateway</html>', { status: 200 })],
    ['2xx 的 JSON 不是对象', () => Response.json(null)],
    ['限流（429）', () => Response.json({ msg: 'rate limited' }, { status: 429 })],
    ['请求超时（408）', () => new Response('timeout', { status: 408 })]
  ])('%s：不是令牌被拒，按暂时不可用抛出，客户端按原请求重试', async (_label, reply) => {
    const lookup = authLookup({ url: 'https://project.supabase.test', key: 'k', fetch: vi.fn(async () => reply()) });
    const error = await failureOf(lookup.getUser('t'));
    expect(error).toBeInstanceOf(CollaborationError);
    expect(error).toMatchObject({ code: 'unavailable' });
  });
  it.each([400, 401, 404])('其余 4xx（%s）仍是 Auth 拒绝该令牌：返回空用户加错误', async status => {
    const lookup = authLookup({
      url: 'https://project.supabase.test',
      key: 'k',
      fetch: vi.fn(async () => Response.json({ msg: 'rejected' }, { status }))
    });
    await expect(lookup.getUser('t')).resolves.toEqual({ data: { user: null }, error: { status } });
  });
});
