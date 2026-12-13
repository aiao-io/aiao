import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { RouteLocationNormalized, RouteLocationRaw } from 'vue-router';
import { loginUrl, requireLogin, returnTo } from './auth-gate';

const mocks = vi.hoisted(() => ({
  session: { initialize: async (): Promise<void> => undefined, user: null as { id: string } | null }
}));
vi.mock('@rxdb-admin-template/collaboration/auth', async importOriginal => ({
  ...(await importOriginal<typeof import('@rxdb-admin-template/collaboration/auth')>()),
  authSession: () => mocks.session
}));

const to = { path: '/dashboard', fullPath: '/dashboard?tab=1' } as RouteLocationNormalized;
/** 门禁的结果：放行或跳转，或一直不结束（页面在重新载入）。 */
const settle = (result: Promise<true | RouteLocationRaw>) =>
  Promise.race([
    result.then(value => ({ kind: 'settled' as const, value })),
    new Promise<{ kind: 'pending' }>(resolve => setTimeout(() => resolve({ kind: 'pending' }), 50))
  ]);

describe('全站登录门禁', () => {
  let reload: ReturnType<typeof vi.spyOn>;
  beforeEach(() => {
    reload = vi.spyOn(window.location, 'reload').mockImplementation(() => undefined);
    mocks.session.user = { id: 'alice' };
  });
  afterEach(() => {
    vi.restoreAllMocks();
  });

  it('已登录：放行，不重新载入——本机工作台库已下线，首屏不再按记下的身份建库，门禁不拿库的身份比对（ADMIN-US-267）', async () => {
    expect(await settle(requireLogin(to))).toEqual({ kind: 'settled', value: true });
    expect(reload).not.toHaveBeenCalled();
  });

  it('没有登录：带着原地址去登录页，不重新载入', async () => {
    mocks.session.user = null;
    expect(await settle(requireLogin(to))).toEqual({
      kind: 'settled',
      value: `/login?redirect=${encodeURIComponent('/dashboard?tab=1')}`
    });
    expect(reload).not.toHaveBeenCalled();
  });
});

const fragment = '#join=%7B%22teamId%22%3A%22team%22%2C%22token%22%3A%22secret-token%22%7D';
describe('邀请片段不进查询参数（ADMIN-US-245）', () => {
  it('登录页地址：redirect 只带路径与查询，邀请片段原样留在登录页自己地址的片段里', () => {
    const address = loginUrl(`/dashboard?tab=1${fragment}`);
    expect(address).toBe(`/login?redirect=${encodeURIComponent('/dashboard?tab=1')}${fragment}`);
    expect(address.split('#')[0]).not.toContain('join');
    expect(loginUrl('/dashboard')).toBe('/login?redirect=%2Fdashboard');
  });

  it('没有登录且地址带着邀请：门禁跳到登录页，令牌只在跳转地址的片段里', async () => {
    mocks.session.user = null;
    const target = { path: '/dashboard', fullPath: `/dashboard?tab=1${fragment}` } as RouteLocationNormalized;
    const result = await settle(requireLogin(target));
    expect(result).toEqual({
      kind: 'settled',
      value: `/login?redirect=${encodeURIComponent('/dashboard?tab=1')}${fragment}`
    });
    expect((result as { value: string }).value.split('#')[0]).not.toContain('secret-token');
  });

  it('登录成功之后把登录页地址里的片段接回目标地址；目标自己带片段（旧形态）时保持原样', () => {
    expect(returnTo('/', fragment)).toBe(`/${fragment}`);
    expect(returnTo('/dashboard?tab=1', '')).toBe('/dashboard?tab=1');
    expect(returnTo('/collaboration#join=old', fragment)).toBe('/collaboration#join=old');
  });
});
