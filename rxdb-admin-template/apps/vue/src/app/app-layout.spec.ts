import type { I18n } from '@aiao/rxdb-i18n';
import { I18N } from '@aiao/rxdb-i18n-vue';
import { shellLocation } from '@rxdb-admin-template/collaboration/auth';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createApp, nextTick, type App } from 'vue';
import { createMemoryHistory, createRouter, type Router } from 'vue-router';
import AppLayout from './app-layout.vue';
import { createWorkbenchI18n } from './i18n/workbench-i18n';
import { workbenchShell as shellMock } from './shell/workbench-shell';

const mocks = vi.hoisted(() => ({
  layout: { showSidebar: true },
  session: {
    user: { id: 'u1' } as { id: string } | null,
    addEventListener: vi.fn<(type: string, listener: () => void) => void>(),
    removeEventListener: vi.fn<(type: string, listener: () => void) => void>()
  }
}));

/** 外壳布局的替身：把收到的菜单与传入的插槽写到元素上，页面出口原样渲染。 */
vi.mock('@aiao/rxdb-admin-vue', async () => {
  const { defineComponent: define, h: render, shallowRef } = await import('vue');
  const AdminLayout = define({
    props: ['menu', 'navigationMenu', 'hiddenHeaderWidgets', 'menuToggle', 'url', 'navigating'],
    setup:
      (props, { slots }) =>
      () =>
        render(
          'div',
          {
            'data-testid': 'admin-layout',
            'data-menu-groups': props['menu'].map((group: { id: string }) => group.id).join(','),
            'data-menu-routes': props['menu']
              .flatMap((group: { children?: { route?: string }[] }) => group.children ?? [])
              .map((item: { route?: string }) => item.route)
              .join(','),
            'data-navigation-groups': (props['navigationMenu'] ?? props['menu'])
              .map((group: { id: string }) => group.id)
              .join(','),
            'data-navigation-routes': (props['navigationMenu'] ?? props['menu'])
              .flatMap((group: { children?: { route?: string }[] }) => group.children ?? [])
              .map((item: { route?: string }) => item.route)
              .join(','),
            'data-settings-children': (
              (props['menu'].find((group: { id: string }) => group.id === 'space-settings')?.children ?? []) as {
                id: string;
              }[]
            )
              .map(item => item.id)
              .join(','),
            'data-hidden-widgets': (props['hiddenHeaderWidgets'] ?? []).join(','),
            'data-menu-toggle': String(props['menuToggle'] ?? ''),
            'data-slots': Object.keys(slots).sort().join(','),
            'data-url': props['url']
          },
          [
            slots['sidebar-start']?.(),
            slots['sidebar-end']?.(),
            render(
              'header',
              { 'data-testid': 'admin-header' },
              ['sync', 'presence', 'bell', 'ghost'].map(widget =>
                render('span', { 'data-widget': widget }, slots['header-widget']?.({ widget }))
              )
            ),
            slots['header-end']?.(),
            slots['status-bar-start']?.(),
            slots['status-bar-end']?.(),
            slots['default']?.()
          ]
        )
  });
  // useAdminStore 替身：按真实契约返回 `shallowRef(store.value)`（响应式值驱动重算）；替身存储没有 subscribe，
  // 与真实外壳的差别只是不跨存储同步
  return {
    AdminLayout,
    useAdminStore: <T>(store: { readonly value: T }): { readonly value: T } => shallowRef(store.value)
  };
});
vi.mock('@rxdb-admin-template/collaboration/auth', async importOriginal => ({
  ...(await importOriginal<typeof import('@rxdb-admin-template/collaboration/auth')>()),
  authSession: () => mocks.session
}));
vi.mock('./router', async () => ({ navigating: (await import('vue')).ref(false) }));
vi.mock('./shell/auth-gate', () => ({ loginUrl: (target: string) => `/login?redirect=${encodeURIComponent(target)}` }));
vi.mock('./shell/workbench-shell', async () => {
  const { reactive } = await import('vue');
  mocks.layout = reactive(mocks.layout);
  return {
    isHeaderWidgetKey: (key: string) => ['sync', 'presence', 'bell'].includes(key),
    SHOW_ACCOUNT_KEY: 'showAccount',
    SHOW_MENU_TOGGLE_KEY: 'showMenuToggle',
    SHOW_SETTINGS_KEY: 'showSettings',
    workbenchShell: {
      tabs: { value: { tabs: [] }, close: vi.fn(), togglePin: vi.fn() },
      layout: { value: mocks.layout },
      preferences: { value: reactive({ extension: {} }) }
    }
  };
});
vi.mock('./shell/account-menu.vue', async () => {
  const { defineComponent: define, h: render } = await import('vue');
  return { default: define({ render: () => render('span', { 'data-testid': 'account-menu-mock' }) }) };
});
vi.mock('./shell/sync-slot.vue', async () => {
  const { defineComponent: define, h: render } = await import('vue');
  return {
    default: define({
      props: { part: { type: String, required: true } },
      render: (self: { part: string }) => render('span', { 'data-testid': 'sync-slot', 'data-part': self.part })
    })
  };
});

describe('外壳布局：工作台（ADMIN-US-237；本机工作台库已下线，ADMIN-US-267）', () => {
  let app: App | undefined;
  let container: HTMLElement;
  let router: Router;
  let runtime: I18n;

  /** 在给定地址挂载外壳布局；任意地址都落到空的路由上，布局只看地址。 */
  async function mountAt(address: string): Promise<void> {
    container = document.body.appendChild(document.createElement('div'));
    router = createRouter({
      history: createMemoryHistory(),
      routes: [{ path: '/:all(.*)*', component: { render: () => null } }]
    });
    await router.push(address);
    app = createApp(AppLayout);
    app.provide(I18N, runtime);
    app.use(router);
    app.mount(container);
    await nextTick();
  }

  const layout = (): HTMLElement | null => container.querySelector('[data-testid="admin-layout"]');
  const groups = (): string[] => (layout()?.dataset['menuGroups'] ?? '').split(',');
  const routes = (): string[] => (layout()?.dataset['menuRoutes'] ?? '').split(',');
  const navigationGroups = (): string[] => (layout()?.dataset['navigationGroups'] ?? '').split(',');
  const navigationRoutes = (): string[] => (layout()?.dataset['navigationRoutes'] ?? '').split(',');
  const settingsChildren = (): string[] => (layout()?.dataset['settingsChildren'] ?? '').split(',');

  /** 把位置信号设为工作台，授权用给定的权限。 */
  function enterWorkbench(permissions: readonly string[]): void {
    shellLocation.set({
      kind: 'space',
      teamId: 'team',
      appId: 'assets',
      name: '工作台',
      role: 'admin',
      permissions,
      loading: false,
      databaseConnected: true
    });
  }

  beforeEach(() => {
    runtime = createWorkbenchI18n();
    mocks.session.user = { id: 'u1' };
    mocks.session.addEventListener.mockReset();
    mocks.session.removeEventListener.mockReset();
    mocks.layout.showSidebar = true;
  });

  afterEach(() => {
    app?.unmount();
    app = undefined;
    container.remove();
    runtime.destroy();
    shellLocation.set({ kind: 'local' });
  });

  it('交给外壳页签栏的地址不含片段：邀请链接的片段里是明文令牌，页签栏会把地址存进本机存储（ADMIN-US-245）', async () => {
    await mountAt('/pulls?view=x#join=%7B%22token%22%3A%22secret-token%22%7D');
    expect(layout()?.dataset['url']).toBe('/pulls?view=x');
    expect(container.innerHTML).not.toContain('secret-token');
  });

  describe('侧栏', () => {
    it('侧栏主菜单不含设置组与搜索；完整菜单（页签标题与命令面板用）按授权带设置组', async () => {
      await mountAt('/entities/assets/Asset');
      // 概览与「我的修改」排最前，其后是实体组与「协作」组
      expect(groups()).toEqual([
        'space-dashboard',
        'space-my-changes',
        'space-search',
        'space-assets',
        'space-planning',
        'space-catalog',
        'space-collaboration'
      ]);
      expect(routes().every(route => !route.startsWith('/local'))).toBe(true);
      expect(routes()).toContain('/pulls');
      // 侧栏的导航菜单不含设置组与搜索页，两者只在完整菜单里
      expect(navigationGroups()).toEqual([
        'space-dashboard',
        'space-my-changes',
        'space-assets',
        'space-planning',
        'space-catalog',
        'space-collaboration'
      ]);
      expect(navigationRoutes()).not.toContain('/search');
      expect(navigationRoutes()).toContain('/pulls');

      enterWorkbench(['read', 'edit', 'manage']);
      await nextTick();
      expect(groups()).toEqual([
        'space-dashboard',
        'space-my-changes',
        'space-search',
        'space-assets',
        'space-planning',
        'space-catalog',
        'space-collaboration',
        'space-settings'
      ]);
      expect(routes()).toContain('/members');
      expect(navigationGroups()).toEqual([
        'space-dashboard',
        'space-my-changes',
        'space-assets',
        'space-planning',
        'space-catalog',
        'space-collaboration'
      ]);
      expect(navigationRoutes()).not.toContain('/members');

      enterWorkbench(['read']);
      await nextTick();
      expect(groups()).toEqual([
        'space-dashboard',
        'space-my-changes',
        'space-search',
        'space-assets',
        'space-planning',
        'space-catalog',
        'space-collaboration'
      ]);
      expect(navigationGroups()).toEqual([
        'space-dashboard',
        'space-my-changes',
        'space-assets',
        'space-planning',
        'space-catalog',
        'space-collaboration'
      ]);
    });

    it('设置按钮切到子菜单，返回按钮回到主菜单，偏好入口保留在顶栏', async () => {
      await mountAt('/entities/assets/Asset');
      enterWorkbench(['read', 'edit', 'manage']);
      await nextTick();
      expect(layout()?.dataset['hiddenWidgets']?.split(',')).not.toContain('preferences');
      // 账号块在侧栏底部，未打开设置时没有返回按钮的插槽
      expect(layout()?.dataset['slots']).toContain('sidebar-end');
      expect(layout()?.dataset['slots']).not.toContain('sidebar-start');
      expect(container.querySelector('.workbench-sidebar-account')).not.toBeNull();
      const settingsButton = container.querySelector('[data-testid="workbench-settings"]') as HTMLButtonElement;
      expect(settingsButton).not.toBeNull();
      expect(settingsButton.textContent).toContain('设置');
      expect(container.querySelector('[data-testid="workbench-preferences"]')).toBeNull();

      settingsButton.click();
      await nextTick();
      // 子菜单是设置组的子项，返回按钮出现在侧栏顶部
      expect(navigationGroups()).toEqual(settingsChildren());
      expect(navigationGroups()).toContain('space-members');
      expect(layout()?.dataset['slots']).toContain('sidebar-start');
      expect(container.querySelector('[data-testid="workbench-settings-back"]')?.textContent).toContain('返回主菜单');
      expect(container.querySelector('[data-testid="workbench-preferences"]')).toBeNull();
      expect(container.querySelector('[data-testid="workbench-settings"]')).toBeNull();

      (container.querySelector('[data-testid="workbench-settings-back"]') as HTMLButtonElement).click();
      await nextTick();
      expect(navigationGroups()).toEqual([
        'space-dashboard',
        'space-my-changes',
        'space-assets',
        'space-planning',
        'space-catalog',
        'space-collaboration'
      ]);
      expect(layout()?.dataset['slots']).not.toContain('sidebar-start');
      expect(container.querySelector('[data-testid="workbench-settings-back"]')).toBeNull();
      expect(container.querySelector('[data-testid="workbench-settings"]')).not.toBeNull();
    });

    it('授权已知但没有 manage（编辑者）：设置组被功能权限表过滤掉，侧栏与顶栏都不渲染设置按钮，不会点开空面板；授权未知时同样没有，授权到位后按钮随设置组出现', async () => {
      await mountAt('/entities/assets/Asset');
      // 授权未知（位置信号不在工作台）：设置组本来就不出现，按钮也不渲染
      expect(groups()).not.toContain('space-settings');
      expect(container.querySelector('[data-testid="workbench-settings"]')).toBeNull();

      enterWorkbench(['read', 'edit', 'comment']);
      await nextTick();
      expect(groups()).not.toContain('space-settings');
      expect(container.querySelector('[data-testid="workbench-settings"]')).toBeNull();
      // 没有侧栏时按钮补进顶栏：设置组不在，顶栏同样没有（账号菜单仍在）
      mocks.layout.showSidebar = false;
      await nextTick();
      expect(container.querySelector('[data-testid="workbench-settings"]')).toBeNull();
      expect(container.querySelector('[data-testid="account-menu-mock"]')).not.toBeNull();

      mocks.layout.showSidebar = true;
      enterWorkbench(['read', 'edit', 'manage']);
      await nextTick();
      expect(groups()).toContain('space-settings');
      expect(container.querySelectorAll('[data-testid="workbench-settings"]')).toHaveLength(1);
    });

    it('没有侧栏时设置按钮与账号菜单补进顶栏', async () => {
      await mountAt('/entities/assets/Asset');
      enterWorkbench(['read', 'edit', 'manage']);
      await nextTick();
      expect(container.querySelectorAll('[data-testid="workbench-settings"]')).toHaveLength(1);
      mocks.layout.showSidebar = false;
      await nextTick();
      expect(container.querySelectorAll('[data-testid="workbench-settings"]')).toHaveLength(2);
      mocks.layout.showSidebar = true;
      await nextTick();
      expect(container.querySelectorAll('[data-testid="workbench-settings"]')).toHaveLength(1);
    });

    it('顶栏按钮随偏好挂卸（2026-12-10 拍板）：账号菜单、设置按钮与切换导航各有一个开关', async () => {
      await mountAt('/entities/assets/Asset');
      enterWorkbench(['read', 'edit', 'manage']);
      await nextTick();
      expect(container.querySelectorAll('.workbench-sidebar-account')).toHaveLength(1);
      expect(container.querySelectorAll('[data-testid="workbench-settings"]')).toHaveLength(1);
      expect(layout()?.dataset['menuToggle']).toBe('true');

      shellMock.preferences.value.extension = { showAccount: false };
      await nextTick();
      expect(container.querySelector('[data-testid="account-menu-mock"]')).toBeNull();
      expect(container.querySelectorAll('[data-testid="workbench-settings"]')).toHaveLength(1);

      shellMock.preferences.value.extension = { showAccount: true, showSettings: false };
      await nextTick();
      expect(container.querySelector('[data-testid="account-menu-mock"]')).not.toBeNull();
      expect(container.querySelector('[data-testid="workbench-settings"]')).toBeNull();

      shellMock.preferences.value.extension = { showAccount: false, showSettings: false, showMenuToggle: false };
      await nextTick();
      expect(layout()?.dataset['menuToggle']).toBe('false');
      // 没有侧栏时账号菜单与设置按钮同样受开关控制
      mocks.layout.showSidebar = false;
      await nextTick();
      expect(container.querySelectorAll('[data-testid="workbench-settings"]')).toHaveLength(0);
      expect(container.querySelector('[data-testid="account-menu-mock"]')).toBeNull();
    });

    it('顶栏的同步组、在线成员与通知铃铛经外壳登记的部件渲染（2026-12-10 拍板）：各挂各的槽位，别的部件键不渲染内容', async () => {
      await mountAt('/entities/assets/Asset');
      const widget = (key: string) => container.querySelector(`[data-testid="admin-header"] [data-widget="${key}"]`);
      expect(widget('sync')?.querySelector('[data-testid="sync-slot"][data-part="sync"]')).not.toBeNull();
      expect(widget('presence')?.querySelector('[data-testid="sync-slot"][data-part="presence"]')).not.toBeNull();
      expect(widget('bell')?.querySelector('[data-testid="sync-slot"][data-part="bell"]')).not.toBeNull();
      expect(widget('ghost')?.childElementCount).toBe(0);
      expect(layout()?.dataset['slots']).toContain('header-widget');
    });

    it('分支芯片与状态标识都在：外壳里没有不挂同步组的本机数据页面', async () => {
      await mountAt('/entities/assets/Asset');
      expect(container.querySelector('[data-testid="sync-slot"][data-part="branch"]')).not.toBeNull();
      expect(container.querySelector('[data-testid="sync-slot"][data-part="status"]')).not.toBeNull();
      expect(layout()?.dataset['slots']).toContain('status-bar-start');
      expect(layout()?.dataset['slots']).toContain('status-bar-end');
    });

    it('顶栏只留全局入口：没有位置标识的插槽', async () => {
      await mountAt('/entities/assets/Asset');
      expect(layout()?.dataset['slots']).not.toContain('header-start');
      expect(layout()?.dataset['slots']).toContain('header-end');
    });
  });

  describe('换号跟随（ADMIN-US-222 AC#4）：与本页持有的账号比对，不读本机库的身份', () => {
    /** 会话派发身份事件：调用布局登记的监听。 */
    const emitIdentity = (): void => {
      for (const [type, listener] of mocks.session.addEventListener.mock.calls) if (type === 'identity') listener();
    };

    it('退出账号：带着当前地址回到登录页；换成别的账号：整页重新载入；卸载时停止跟随', async () => {
      const reload = vi.spyOn(window.location, 'reload').mockImplementation(() => undefined);
      try {
        await mountAt('/pulls');
        mocks.session.user = { id: 'u2' };
        emitIdentity();
        expect(reload).toHaveBeenCalledTimes(1);

        mocks.session.user = null;
        emitIdentity();
        await vi.waitFor(() => expect(router.currentRoute.value.path).toBe('/login'));

        app?.unmount();
        app = undefined;
        expect(mocks.session.removeEventListener).toHaveBeenCalledWith('identity', expect.any(Function));
      } finally {
        reload.mockRestore();
      }
    });
  });
});
