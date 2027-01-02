import { createBrowserRouter } from 'react-router-dom';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { loginUrl, requireLogin, returnTo } from './auth-gate';

const mocks = vi.hoisted(() => ({
  session: { initialize: async (): Promise<void> => undefined, user: null as { id: string } | null }
}));
vi.mock('@aiao/rx-collaboration/auth', async importOriginal => ({
  ...(await importOriginal<typeof import('@aiao/rx-collaboration/auth')>()),
  authSession: () => mocks.session
}));

const request = () => ({ request: new Request(`${window.location.origin}/dashboard?tab=1`) });
/** 门禁的结果：放行、跳转，或一直不结束（页面在重新载入）。 */
const settle = (gate: Promise<unknown>) =>
  Promise.race([
    gate.then(
      value => ({ kind: 'passed' as const, value }),
      (reason: unknown) => ({ kind: 'redirected' as const, reason })
    ),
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
    expect(await settle(requireLogin(request()))).toEqual({ kind: 'passed', value: null });
    expect(reload).not.toHaveBeenCalled();
  });

  it('没有登录：带着原地址去登录页，不重新载入', async () => {
    mocks.session.user = null;
    const result = await settle(requireLogin(request()));
    expect(result.kind).toBe('redirected');
    const response = (result as { reason: Response }).reason;
    expect(response.headers.get('Location')).toBe(`/login?redirect=${encodeURIComponent('/dashboard?tab=1')}`);
    expect(reload).not.toHaveBeenCalled();
  });
});

const fragment = '#join=%7B%22teamId%22%3A%22team%22%2C%22token%22%3A%22secret-token%22%7D';
describe('邀请片段不进查询参数（ADMIN-US-245）', () => {
  afterEach(() => {
    window.history.replaceState(null, '', '/');
    vi.restoreAllMocks();
  });

  it('登录页地址：redirect 只带路径与查询，邀请片段原样留在登录页自己地址的片段里', () => {
    const address = loginUrl(`/dashboard?tab=1${fragment}`);
    expect(address).toBe(`/login?redirect=${encodeURIComponent('/dashboard?tab=1')}${fragment}`);
    expect(address.split('#')[0]).not.toContain('join');
    expect(address.split('#')[0]).not.toContain('secret-token');
    expect(loginUrl('/dashboard')).toBe('/login?redirect=%2Fdashboard');
  });

  it('没有登录且地址带着邀请：门禁跳到登录页，令牌只在跳转地址的片段里', async () => {
    mocks.session.user = null;
    window.history.replaceState(null, '', `/dashboard${fragment}`);
    const result = await settle(requireLogin({ request: new Request(`${window.location.origin}/dashboard?tab=1`) }));
    const location = (result as { reason: Response }).reason.headers.get('Location')!;
    expect(location).toBe(`/login?redirect=${encodeURIComponent('/dashboard?tab=1')}${fragment}`);
    expect(location.split('#')[0]).not.toContain('secret-token');
  });

  it('没有登录就打开邀请链接：登录页换掉这一条历史，带令牌的原地址不留在后退里；在应用里去别的页面时才新增', async () => {
    mocks.session.user = null;
    window.history.replaceState(null, '', `/dashboard?tab=1${fragment}`);
    const entries = window.history.length;
    const router = createBrowserRouter([
      { path: '/login', element: null },
      { loader: requireLogin, children: [{ path: '*', element: null }] }
    ]);
    try {
      await vi.waitFor(() => expect(router.state.location.pathname).toBe('/login'));
      expect(window.location.hash).toBe(fragment);
      expect(window.history.length).toBe(entries);
      // 登录失效之后在应用里点别的页面：原来的页面留在历史里
      await router.navigate('/pulls');
      expect(window.location.search).toBe('?redirect=%2Fpulls');
      expect(window.history.length).toBe(entries + 1);
      // 路径相同、只差查询也是去别的地址
      mocks.session.user = { id: 'alice' };
      await router.navigate('/pulls');
      mocks.session.user = null;
      const before = window.history.length;
      await router.navigate('/pulls?state=closed');
      expect(window.location.pathname).toBe('/login');
      expect(window.history.length).toBe(before + 1);
    } finally {
      router.dispose();
    }
  });

  it('登录成功之后把登录页地址里的片段接回目标地址；目标自己带片段（旧形态）时保持原样', () => {
    expect(returnTo('/', fragment)).toBe(`/${fragment}`);
    expect(returnTo('/dashboard?tab=1', '')).toBe('/dashboard?tab=1');
    expect(returnTo('/collaboration#join=old', fragment)).toBe('/collaboration#join=old');
  });
});
