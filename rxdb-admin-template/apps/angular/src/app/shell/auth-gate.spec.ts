import { provideZonelessChangeDetection } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { provideRouter, type ActivatedRouteSnapshot, type RouterStateSnapshot, type UrlTree } from '@angular/router';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { loginUrl, requireLogin, returnTo } from './auth-gate';

const mocks = vi.hoisted(() => ({
  session: { initialize: async (): Promise<void> => undefined, user: null as { id: string } | null }
}));
vi.mock('@rxdb-admin-template/collaboration/auth', async importOriginal => ({
  ...(await importOriginal<typeof import('@rxdb-admin-template/collaboration/auth')>()),
  authSession: () => mocks.session
}));

const state = { url: '/dashboard?tab=1' } as RouterStateSnapshot;
const gate = () =>
  TestBed.runInInjectionContext(() => requireLogin({} as ActivatedRouteSnapshot, state)) as Promise<boolean | UrlTree>;
/** 门禁的结果：放行或跳转，或一直不结束（页面在重新载入）。 */
const settle = (result: Promise<boolean | UrlTree>) =>
  Promise.race([
    result.then(value => ({ kind: 'settled' as const, value })),
    new Promise<{ kind: 'pending' }>(resolve => setTimeout(() => resolve({ kind: 'pending' }), 50))
  ]);

describe('全站登录门禁', () => {
  let reload: ReturnType<typeof vi.spyOn>;
  beforeEach(() => {
    TestBed.configureTestingModule({ providers: [provideZonelessChangeDetection(), provideRouter([])] });
    reload = vi.spyOn(window.location, 'reload').mockImplementation(() => undefined);
    mocks.session.user = { id: 'alice' };
  });
  afterEach(() => {
    vi.restoreAllMocks();
  });

  it('已登录：放行，不重新载入——本机工作台库已下线，首屏不再按记下的身份建库，门禁不拿库的身份比对（ADMIN-US-267）', async () => {
    expect(await settle(gate())).toEqual({ kind: 'settled', value: true });
    expect(reload).not.toHaveBeenCalled();
  });

  it('没有登录：带着原地址去登录页，不重新载入', async () => {
    mocks.session.user = null;
    const result = await settle(gate());
    expect(result.kind).toBe('settled');
    expect(String((result as { value: UrlTree }).value)).toBe(
      `/login?redirect=${encodeURIComponent('/dashboard?tab=1')}`
    );
    expect(reload).not.toHaveBeenCalled();
  });
});

const fragment = '#join=%7B%22teamId%22%3A%22team%22%2C%22token%22%3A%22secret-token%22%7D';
describe('邀请片段不进查询参数（ADMIN-US-245）', () => {
  beforeEach(() => {
    TestBed.configureTestingModule({ providers: [provideZonelessChangeDetection(), provideRouter([])] });
    mocks.session.user = null;
  });
  afterEach(() => {
    vi.restoreAllMocks();
  });

  it('登录页地址：redirect 只带路径与查询，邀请片段原样留在登录页自己地址的片段里', () => {
    const address = loginUrl(`/dashboard?tab=1${fragment}`);
    expect(address).toBe(`/login?redirect=${encodeURIComponent('/dashboard?tab=1')}${fragment}`);
    expect(address.split('#')[0]).not.toContain('join');
    expect(loginUrl('/dashboard')).toBe('/login?redirect=%2Fdashboard');
  });

  it('没有登录且地址带着邀请：门禁跳到登录页，令牌只在跳转地址的片段里', async () => {
    const result = await TestBed.runInInjectionContext(() =>
      requireLogin({} as ActivatedRouteSnapshot, { url: `/dashboard?tab=1${fragment}` } as RouterStateSnapshot)
    );
    const target = String(result as UrlTree);
    expect(target.split('#')[0]).toBe(`/login?redirect=${encodeURIComponent('/dashboard?tab=1')}`);
    expect(target.split('#')[0]).not.toContain('secret-token');
    // 片段经路由器解析再序列化后仍是同一份邀请（解码后逐字相同）
    expect(decodeURIComponent(target.split('#')[1])).toBe(decodeURIComponent(fragment.slice(1)));
  });

  it('登录成功之后把登录页地址里的片段接回目标地址；目标自己带片段（旧形态）时保持原样', () => {
    expect(returnTo('/', fragment)).toBe(`/${fragment}`);
    expect(returnTo('/dashboard?tab=1', '')).toBe('/dashboard?tab=1');
    expect(returnTo('/collaboration#join=old', fragment)).toBe('/collaboration#join=old');
  });
});
