import { createBrowserRouter } from 'react-router-dom';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { navigatorFor } from './router-navigator';

describe('外壳的跳转交给 React Router', () => {
  let router: ReturnType<typeof createBrowserRouter>;
  const push = vi.spyOn(window.history, 'pushState');

  beforeEach(() => {
    window.history.replaceState(null, '', '/search');
    router = createBrowserRouter([{ path: '*', element: null }]);
    push.mockClear();
  });
  afterEach(() => {
    router.dispose();
    window.history.replaceState(null, '', '/');
  });

  it('去别的地址新增一条历史；再去同一个地址（点当前的菜单项、页签）只替换，后退一次就离开这一页', async () => {
    const navigate = navigatorFor(router);
    navigate('/entities/assets/资产?q=1');
    await vi.waitFor(() => expect(router.state.location.search).toBe('?q=1'));
    expect(push).toHaveBeenCalledTimes(1);
    const { key } = router.state.location;
    navigate('/entities/assets/资产?q=1');
    await vi.waitFor(() => expect(router.state.location.key).not.toBe(key));
    expect(push).toHaveBeenCalledTimes(1);
    window.history.back();
    await vi.waitFor(() => expect(router.state.location.pathname).toBe('/search'));
  });

  it('只差查询或片段的地址照常新增', async () => {
    const navigate = navigatorFor(router);
    for (const [index, url] of ['/search?q=1', '/search?q=1#top', '/search'].entries()) {
      navigate(url);
      await vi.waitFor(() => expect(push).toHaveBeenCalledTimes(index + 1));
    }
  });

  it('站点根落到概览：已经在概览上时（点品牌）同样只替换；在别处照常新增', async () => {
    const navigate = navigatorFor(router);
    navigate('/');
    await vi.waitFor(() => expect(router.state.location.pathname).toBe('/'));
    expect(push).toHaveBeenCalledTimes(1);
    navigate('/dashboard');
    await vi.waitFor(() => expect(router.state.location.pathname).toBe('/dashboard'));
    expect(push).toHaveBeenCalledTimes(2);
    navigate('/');
    await vi.waitFor(() => expect(router.state.location.pathname).toBe('/'));
    expect(push).toHaveBeenCalledTimes(2);
  });
});
