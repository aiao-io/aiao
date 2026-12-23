import { describe, expect, it } from 'vitest';
import { ensureAuthUsers } from './index.js';

const supabaseUrl = 'http://127.0.0.1:54321';
const serviceKey = 'service-key-for-test';

/** Auth 管理接口的替身：按方法与路径应答，记下每个请求。 */
function authAdmin(users: { id: string; email: string }[], failCreate = false) {
  const requests: { method: string; path: string; headers: Record<string, string>; body?: string }[] = [];
  const fetch = (async (url: string, init: RequestInit = {}) => {
    const method = init.method ?? 'GET';
    const target = new URL(url);
    const body = init.body as string | undefined;
    requests.push({
      method,
      path: `${target.pathname}${target.search}`,
      headers: init.headers as Record<string, string>,
      body
    });
    if (method === 'GET') return Response.json({ users });
    if (method === 'PUT') return Response.json({ id: target.pathname.split('/').at(-1) });
    if (failCreate) return Response.json({ msg: 'boom' }, { status: 500 });
    return Response.json({ id: `id-${JSON.parse(body ?? '{}').email}` });
  }) as unknown as typeof globalThis.fetch;
  return { fetch, requests };
}

describe('在 Auth 里准备测试账号（AC#1）', () => {
  it('已有账号保留 ID、重新确认邮箱；缺的账号新建并确认邮箱；请求都带 service role key', async () => {
    const { fetch, requests } = authAdmin([{ id: 'existing-owner', email: 'owner@example.local' }]);
    const ids = await ensureAuthUsers(['owner@example.local', 'editor@example.local'], {
      supabaseUrl,
      serviceKey,
      fetch
    });
    expect([...ids]).toEqual([
      ['owner@example.local', 'existing-owner'],
      ['editor@example.local', 'id-editor@example.local']
    ]);
    expect(requests.map(({ method, path }) => `${method} ${path}`)).toEqual([
      'GET /auth/v1/admin/users?per_page=1000',
      'PUT /auth/v1/admin/users/existing-owner',
      'POST /auth/v1/admin/users'
    ]);
    expect(JSON.parse(requests[1].body ?? '')).toEqual({ email_confirm: true });
    expect(JSON.parse(requests[2].body ?? '')).toEqual({ email: 'editor@example.local', email_confirm: true });
    for (const request of requests) {
      expect(request.headers['apikey']).toBe(serviceKey);
      expect(request.headers['authorization']).toBe(`Bearer ${serviceKey}`);
    }
  });
  it('管理接口出错时报出方法、路径与状态码', async () => {
    const { fetch } = authAdmin([], true);
    await expect(ensureAuthUsers(['editor@example.local'], { supabaseUrl, serviceKey, fetch })).rejects.toThrow(
      /POST \/auth\/v1\/admin\/users.*500/
    );
  });
});
