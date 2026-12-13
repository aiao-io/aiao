import type { AdminLayoutProps } from '@aiao/rxdb-admin-react';
import type { I18n } from '@aiao/rxdb-i18n';
import { shellLocation } from '@rxdb-admin-template/collaboration/auth';
import { act, cleanup, render } from '@testing-library/react';
import { useSyncExternalStore, type ReactNode } from 'react';
import { createMemoryRouter, RouterProvider } from 'react-router-dom';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import App from './app';
import { createWorkbenchI18n } from './i18n/workbench-i18n';

const mocks = vi.hoisted(() => {
  /** 可订阅的存储替身（外壳布局与偏好的子集）：测试里调用 `set` 改值并通知订阅方。 */
  function store<T>(initial: T) {
    const listeners = new Set<() => void>();
    return {
      value: initial,
      subscribe: (listener: () => void) => {
        listeners.add(listener);
        return () => void listeners.delete(listener);
      },
      set(next: T): void {
        this.value = next;
        for (const listener of [...listeners]) listener();
      }
    };
  }
  const layout = store({ showSidebar: true });
  const preferences = store<{ extension: Record<string, unknown> }>({ extension: {} });
  return {
    session: {
      user: { id: 'u1' } as { id: string } | null,
      addEventListener: vi.fn<(type: string, listener: () => void) => void>(),
      removeEventListener: vi.fn<(type: string, listener: () => void) => void>()
    },
    layout,
    preferences,
    shell: {
      layout,
      preferences,
      tabs: { value: { tabs: [] }, close: vi.fn(), togglePin: vi.fn() },
      i18n: undefined as unknown as I18n
    }
  };
});

/** 外壳布局的替身：把收到的菜单写到元素上，侧栏底部、顶栏与内容区的插槽原样渲染。 */
vi.mock('@aiao/rxdb-admin-react', () => ({
  AdminShellProvider: ({ children }: { children?: ReactNode }) => <>{children}</>,
  // useAdminStore 替身：订阅存储、返回当前值
  useAdminStore: <T,>(store: { readonly value: T; subscribe(listener: () => void): () => void }): T =>
    useSyncExternalStore(store.subscribe, () => store.value),
  AdminLayout: (props: AdminLayoutProps) => (
    <div
      data-testid='admin-layout'
      data-menu-groups={props.menu.map(node => node.id).join(',')}
      data-navigation-groups={(props.navigationMenu ?? props.menu).map(node => node.id).join(',')}
      data-menu-toggle={String(props.menuToggle ?? '')}
    >
      <aside data-testid='admin-sidebar'>
        {props.sidebarStart}
        {props.sidebarEnd}
      </aside>
      <header data-testid='admin-header'>
        {['sync', 'presence', 'bell', 'ghost'].map(key => (
          <span key={key} data-widget={key}>
            {props.renderHeaderWidget?.(key)}
          </span>
        ))}
        {props.headerEnd}
      </header>
      <main>{props.children}</main>
    </div>
  )
}));
vi.mock('@rxdb-admin-template/collaboration/auth', async importOriginal => ({
  ...(await importOriginal<typeof import('@rxdb-admin-template/collaboration/auth')>()),
  authSession: () => mocks.session
}));
vi.mock('./shell/workbench-shell', () => ({
  isHeaderWidgetKey: (key: string) => ['sync', 'presence', 'bell'].includes(key),
  SHOW_ACCOUNT_KEY: 'showAccount',
  SHOW_MENU_TOGGLE_KEY: 'showMenuToggle',
  SHOW_SETTINGS_KEY: 'showSettings',
  workbenchShell: mocks.shell
}));
vi.mock('./shell/auth-gate', () => ({ loginUrl: (target: string) => `/login?redirect=${encodeURIComponent(target)}` }));
vi.mock('./shell/account-menu', () => ({ AccountMenu: () => <span data-testid='account-menu-mock' /> }));
vi.mock('./shell/sync-slot', () => ({
  SyncSlot: ({ part }: { part: string }) => <span data-testid={`sync-slot-${part}`} />
}));
vi.mock('./shell/pushable-badge', () => ({ PushableBadge: () => null }));

/** 把位置信号设为工作台，授权用给定的权限。 */
function enterWorkbench(role: 'admin' | 'editor' | 'viewer', permissions: readonly string[]): void {
  shellLocation.set({
    kind: 'space',
    teamId: 'team',
    appId: 'assets',
    name: '工作台',
    role,
    permissions,
    loading: false,
    databaseConnected: true
  });
}

/** 在数据路由里渲染外壳布局（`useNavigation` 需要数据路由），页面出口里是一个占位。 */
function mountApp() {
  const router = createMemoryRouter(
    [{ path: '*', element: <App />, children: [{ path: '*', element: <p data-testid='page'>页面</p> }] }],
    { initialEntries: ['/entities/assets/Asset'] }
  );
  const view = render(<RouterProvider router={router} />);
  const attribute = (name: string): string[] =>
    (view.getByTestId('admin-layout').getAttribute(name) ?? '').split(',').filter(Boolean);
  return {
    view,
    router,
    menuGroups: () => attribute('data-menu-groups'),
    navigationGroups: () => attribute('data-navigation-groups')
  };
}

describe('外壳布局：工作台的设置入口（ADMIN-US-237、ADMIN-US-242）', () => {
  beforeEach(() => {
    mocks.shell.i18n = createWorkbenchI18n();
    mocks.session.user = { id: 'u1' };
    mocks.session.addEventListener.mockReset();
    mocks.session.removeEventListener.mockReset();
    mocks.layout.set({ showSidebar: true });
    mocks.preferences.set({ extension: {} });
  });

  afterEach(() => {
    cleanup();
    vi.restoreAllMocks();
    mocks.shell.i18n.destroy();
    shellLocation.set({ kind: 'local' });
  });

  it('有 manage：侧栏底部有设置按钮，点开后侧栏只剩设置组子项，返回按钮回到主菜单', async () => {
    enterWorkbench('admin', ['read', 'edit', 'comment', 'review', 'merge', 'manage']);
    const { view, menuGroups, navigationGroups } = mountApp();
    // 完整菜单带设置组；侧栏的主菜单不含设置组与搜索页
    expect(menuGroups()).toContain('space-settings');
    expect(navigationGroups()).not.toContain('space-settings');
    expect(view.getByTestId('admin-sidebar').querySelector('[data-testid="workbench-settings"]')).not.toBeNull();
    expect(view.container.querySelector('[data-testid="admin-header"] [data-testid="workbench-settings"]')).toBeNull();

    await act(async () => view.getByTestId('workbench-settings').click());
    // 侧栏换成设置组的子项，顶部是返回按钮；设置按钮让位给返回按钮
    expect(navigationGroups()).toContain('space-members');
    expect(navigationGroups()).not.toContain('space-my-changes');
    expect(view.queryByTestId('workbench-settings')).toBeNull();
    expect(view.getByTestId('workbench-settings-back').textContent).toContain('返回主菜单');

    await act(async () => view.getByTestId('workbench-settings-back').click());
    expect(navigationGroups()).toContain('space-my-changes');
    expect(navigationGroups()).not.toContain('space-members');
    expect(view.queryByTestId('workbench-settings-back')).toBeNull();
    expect(view.getByTestId('workbench-settings')).toBeTruthy();
  });

  it('没有侧栏时设置按钮补进顶栏，同样受设置组与偏好开关控制', async () => {
    enterWorkbench('admin', ['read', 'edit', 'comment', 'review', 'merge', 'manage']);
    const { view } = mountApp();
    const inHeader = () =>
      view.container.querySelectorAll('[data-testid="admin-header"] [data-testid="workbench-settings"]');
    expect(inHeader()).toHaveLength(0);
    await act(async () => mocks.layout.set({ showSidebar: false }));
    expect(inHeader()).toHaveLength(1);
    await act(async () => mocks.preferences.set({ extension: { showSettings: false } }));
    expect(view.queryByTestId('workbench-settings')).toBeNull();
  });

  it('顶栏按钮随偏好挂卸（2026-12-10 拍板）：账号菜单、设置按钮与切换导航各有一个开关', async () => {
    enterWorkbench('admin', ['read', 'edit', 'comment', 'review', 'merge', 'manage']);
    const { view } = mountApp();
    expect(view.container.querySelectorAll('[data-testid="account-menu-mock"]')).toHaveLength(1);
    expect(view.getByTestId('workbench-settings')).toBeTruthy();
    expect(view.getByTestId('admin-layout').getAttribute('data-menu-toggle')).toBe('true');

    await act(async () => mocks.preferences.set({ extension: { showAccount: false } }));
    expect(view.queryByTestId('account-menu-mock')).toBeNull();
    expect(view.getByTestId('workbench-settings')).toBeTruthy();

    await act(async () => mocks.preferences.set({ extension: { showAccount: true, showSettings: false } }));
    expect(view.getByTestId('account-menu-mock')).toBeTruthy();
    expect(view.queryByTestId('workbench-settings')).toBeNull();

    await act(async () =>
      mocks.preferences.set({ extension: { showAccount: false, showSettings: false, showMenuToggle: false } })
    );
    expect(view.getByTestId('admin-layout').getAttribute('data-menu-toggle')).toBe('false');
    // 没有侧栏时账号菜单与设置按钮同样受开关控制
    await act(async () => mocks.layout.set({ showSidebar: false }));
    expect(view.queryByTestId('workbench-settings')).toBeNull();
    expect(view.queryByTestId('account-menu-mock')).toBeNull();
  });

  it('顶栏的同步组、在线成员与通知铃铛经外壳登记的部件渲染（2026-12-10 拍板）：各挂各的槽位，别的部件键不渲染内容', () => {
    const { view } = mountApp();
    const widget = (key: string) => view.container.querySelector(`[data-testid="admin-header"] [data-widget="${key}"]`);
    expect(widget('sync')?.querySelector('[data-testid="sync-slot-sync"]')).not.toBeNull();
    expect(widget('presence')?.querySelector('[data-testid="sync-slot-presence"]')).not.toBeNull();
    expect(widget('bell')?.querySelector('[data-testid="sync-slot-bell"]')).not.toBeNull();
    expect(widget('ghost')?.childElementCount).toBe(0);
    // 状态栏的两处槽位不受影响
    expect(view.queryByTestId('sync-slot-branch')).toBeNull();
  });

  it('授权已知但没有 manage（编辑者）：设置组整组被功能权限表过滤掉，侧栏与顶栏都不渲染设置按钮，不会点开空面板', async () => {
    enterWorkbench('editor', ['read', 'edit', 'comment']);
    const { view, menuGroups } = mountApp();
    expect(menuGroups()).not.toContain('space-settings');
    // 侧栏里只有账号菜单，没有设置按钮
    expect(view.getByTestId('admin-sidebar').querySelector('[data-testid="account-menu-mock"]')).not.toBeNull();
    expect(view.queryByTestId('workbench-settings')).toBeNull();
    // 没有侧栏时按钮补进顶栏：设置组不在，顶栏同样没有
    await act(async () => mocks.layout.set({ showSidebar: false }));
    expect(view.queryByTestId('workbench-settings')).toBeNull();
    expect(
      view.container.querySelector('[data-testid="admin-header"] [data-testid="account-menu-mock"]')
    ).not.toBeNull();
  });

  it('授权未知（不在工作台，或工作台的授权还没取到）：设置组本来就不出现，同样不渲染设置按钮', async () => {
    const { view, menuGroups } = mountApp();
    expect(menuGroups()).not.toContain('space-settings');
    expect(view.queryByTestId('workbench-settings')).toBeNull();
    // 在工作台但角色还没取到：授权未知，设置组仍不出现
    await act(async () => {
      shellLocation.set({
        kind: 'space',
        teamId: 'team',
        appId: 'assets',
        name: '工作台',
        role: null,
        permissions: [],
        loading: true,
        databaseConnected: false
      });
    });
    expect(menuGroups()).not.toContain('space-settings');
    expect(view.queryByTestId('workbench-settings')).toBeNull();
    // 授权到位之后按钮随设置组一起出现
    await act(async () => enterWorkbench('admin', ['read', 'edit', 'comment', 'review', 'merge', 'manage']));
    expect(menuGroups()).toContain('space-settings');
    expect(view.getByTestId('workbench-settings')).toBeTruthy();
  });

  it('位置信号的订阅按模块固定：外壳因导航重绘时不退订再重订（评审 2026-12-10：useSyncExternalStore 的 subscribe 不能每次渲染重建）', async () => {
    const subscribe = vi.spyOn(shellLocation, 'subscribe');
    enterWorkbench('editor', ['read', 'edit', 'comment']);
    const { router } = mountApp();
    expect(subscribe).toHaveBeenCalledTimes(1);
    await act(async () => {
      await router.navigate('/entities/assets/AssetCategory');
    });
    await act(async () => {
      await router.navigate('/dashboard');
    });
    // 位置信号变化触发的重绘同样不重订
    await act(async () => enterWorkbench('viewer', ['read']));
    expect(subscribe).toHaveBeenCalledTimes(1);
  });
});
