import { provideAdminShell, type AdminIcon } from '@aiao/rxdb-admin-angular';
import { createTestShell, type TestShell } from '@aiao/rxdb-admin/testing';
import type { I18n } from '@aiao/rxdb-i18n';
import { provideI18n } from '@aiao/rxdb-i18n-angular';
import { Component, provideZonelessChangeDetection } from '@angular/core';
import { TestBed, type ComponentFixture } from '@angular/core/testing';
import { provideRouter, Router, type Route } from '@angular/router';
import { shellLocation } from '@rxdb-admin-template/collaboration/auth';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { App } from './app';
import { createWorkbenchI18n } from './i18n/workbench-i18n';

const mocks = vi.hoisted(() => {
  let layoutListener: ((value: { showSidebar: boolean }) => void) | undefined;
  let preferencesListener: ((value: { extension: Record<string, unknown> }) => void) | undefined;
  return {
    session: {
      user: { id: 'u1' } as { id: string } | null,
      addEventListener: vi.fn<(type: string, listener: () => void) => void>(),
      removeEventListener: vi.fn<(type: string, listener: () => void) => void>()
    },
    mountSlot: vi.fn<(...args: unknown[]) => () => void>(() => () => undefined),
    /** 各同步槽位按挂载顺序记下的部件名。 */
    mounted: [] as string[],
    /** 侧栏显隐存储（工作台外壳布局的子集）：测试里直接改 `showSidebar` 并通知订阅方。 */
    layout: {
      value: { showSidebar: true },
      subscribe(listener: (value: { showSidebar: boolean }) => void): () => void {
        layoutListener = listener;
        return () => undefined;
      },
      setShowSidebar(showSidebar: boolean): void {
        this.value = { showSidebar };
        layoutListener?.({ showSidebar });
      }
    },
    /** 偏好存储（工作台外壳偏好的子集）：测试里直接改 `extension` 并通知订阅方。 */
    preferences: {
      value: { extension: {} } as { extension: Record<string, unknown> },
      subscribe(listener: (value: { extension: Record<string, unknown> }) => void): () => void {
        preferencesListener = listener;
        return () => undefined;
      },
      setExtension(extension: Record<string, unknown>): void {
        this.value = { extension };
        preferencesListener?.({ extension });
      }
    },
    i18n: {
      changes$: { subscribe: vi.fn<() => () => void>(() => () => undefined) },
      t: vi.fn<(key: string) => string>(key => key)
    }
  };
});

/** 工作台外壳的替身：只留根组件用到的成员；账号菜单、同步槽位与徽标的挂载函数在协作包的替身里替换。 */
vi.mock('./shell/workbench-shell', () => ({
  isHeaderWidgetKey: (key: string) => ['sync', 'presence', 'bell'].includes(key),
  SHOW_ACCOUNT_KEY: 'showAccount',
  SHOW_MENU_TOGGLE_KEY: 'showMenuToggle',
  SHOW_SETTINGS_KEY: 'showSettings',
  workbenchShell: {
    tabs: { value: { tabs: [] }, close: vi.fn(), togglePin: vi.fn() },
    layout: mocks.layout,
    preferences: mocks.preferences,
    navigate: vi.fn<(url: string) => void>(),
    i18n: mocks.i18n,
    isMobile: { value: false, subscribe: () => () => undefined },
    compactHeader: { value: false, subscribe: () => () => undefined }
  },
  bindWorkbenchNavigator: vi.fn()
}));

vi.mock('./shell/auth-gate', () => ({ loginUrl: (target: string) => `/login?redirect=${encodeURIComponent(target)}` }));

vi.mock('@rxdb-admin-template/collaboration/auth', async importOriginal => ({
  ...(await importOriginal<typeof import('@rxdb-admin-template/collaboration/auth')>()),
  authSession: () => mocks.session,
  mountAccount: mocks.mountSlot,
  mountSyncSlot: (...args: unknown[]) => (mocks.mounted.push('sync'), mocks.mountSlot(...args)),
  mountPresenceSlot: (...args: unknown[]) => (mocks.mounted.push('presence'), mocks.mountSlot(...args)),
  mountNotificationsSlot: (...args: unknown[]) => (mocks.mounted.push('bell'), mocks.mountSlot(...args)),
  mountBranchSlot: (...args: unknown[]) => (mocks.mounted.push('branch'), mocks.mountSlot(...args)),
  mountStatusSlot: (...args: unknown[]) => (mocks.mounted.push('status'), mocks.mountSlot(...args)),
  mountPushableBadge: mocks.mountSlot
}));

/** 路由出口的替身页面：只证明导航结束后出口回到了内容。 */
@Component({ selector: 'app-dummy-page', template: '<b data-testid="dummy-page">页面</b>' })
class DummyPage {}

describe('外壳布局：工作台（ADMIN-US-237；本机工作台库已下线，ADMIN-US-267）', () => {
  let fixture: ComponentFixture<App>;
  let shell: TestShell<AdminIcon>['shell'];
  let router: Router;
  let runtime: I18n;
  let resolveLoad: (() => void) | undefined;

  const settle = async (): Promise<void> => {
    fixture.detectChanges();
    await fixture.whenStable();
  };

  /**
   * 轮询直到断言通过：路由提交与 outlet 重建可能跨几轮变更检测。
   * 不用 `whenStable`：挂起的路由懒加载会把应用标记为不稳定，`whenStable` 会一直等到加载完成。
   */
  const tickUntil = async (assertion: () => void): Promise<void> => {
    const start = Date.now();
    for (;;) {
      fixture.detectChanges();
      await new Promise(resolve => setTimeout(resolve, 10));
      try {
        assertion();
        return;
      } catch (error) {
        if (Date.now() - start > 5000) throw error;
      }
    }
  };

  const byTestId = (id: string): HTMLElement | null => document.querySelector(`[data-testid="${id}"]`);
  const allByTestId = (id: string) => [...document.querySelectorAll<HTMLElement>(`[data-testid="${id}"]`)];
  const menu = (): HTMLElement => byTestId('admin-menu') as HTMLElement;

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
    const gate = new Promise<void>(resolve => {
      resolveLoad = resolve;
    });
    runtime = createWorkbenchI18n(undefined, 'zh-Hans');
    mocks.session.user = { id: 'u1' };
    mocks.session.addEventListener.mockReset();
    mocks.session.removeEventListener.mockReset();
    mocks.mountSlot.mockClear();
    mocks.mounted.length = 0;
    mocks.layout.setShowSidebar(true);
    shell = createTestShell<AdminIcon>({
      brand: { title: '工作台' },
      widgets: ['sync', 'presence', 'bell'].map(key => ({ key, label: key, pinned: true }))
    }).shell;
    TestBed.configureTestingModule({
      providers: [
        provideAdminShell(shell),
        provideI18n(runtime),
        provideRouter([
          { path: 'slow', loadComponent: () => gate.then(() => DummyPage) },
          { path: '**', component: DummyPage }
        ] satisfies Route[]),
        provideZonelessChangeDetection()
      ]
    });
  });

  afterEach(() => {
    TestBed.resetTestingModule();
    shell.destroy();
    runtime.destroy();
    shellLocation.set({ kind: 'local' });
  });

  async function mountApp(): Promise<void> {
    fixture = TestBed.createComponent(App);
    router = TestBed.inject(Router);
    await router.initialNavigation();
    await settle();
  }

  describe('侧栏设置子菜单', () => {
    it('设置按钮把侧栏切到设置组子项，返回按钮回主菜单；space-settings 与 space-search 不进主菜单', async () => {
      enterWorkbench(['read', 'edit', 'manage']);
      await mountApp();
      // 完整菜单里有搜索与设置，侧栏把它们过滤掉
      expect(menu().querySelector('[data-testid="space-my-changes"]')).not.toBeNull();
      expect(menu().querySelector('[data-testid="space-search"]')).toBeNull();
      expect(menu().textContent).toContain('我的修改');
      expect(menu().textContent).not.toContain('设置');
      expect(menu().textContent).not.toContain('搜索');

      byTestId('workbench-settings')?.click();
      await settle();
      // 侧栏只显示设置组子项，顶部是返回按钮
      expect(menu().querySelector('[data-testid="space-members"]')).not.toBeNull();
      expect(menu().querySelector('[data-testid="space-my-changes"]')).toBeNull();
      expect(byTestId('workbench-settings')).toBeNull();
      expect(byTestId('workbench-preferences')).toBeNull();
      expect(byTestId('workbench-settings-back')).not.toBeNull();

      byTestId('workbench-settings-back')?.click();
      await settle();
      expect(menu().querySelector('[data-testid="space-my-changes"]')).not.toBeNull();
      expect(menu().querySelector('[data-testid="space-members"]')).toBeNull();
      expect(byTestId('workbench-settings-back')).toBeNull();
      expect(byTestId('workbench-settings')).not.toBeNull();
    });

    it('授权已知但没有 manage（编辑者）：设置组被功能权限表过滤掉，侧栏与顶栏都不渲染设置按钮，不会点开空面板；授权未知时同样没有，授权到位后按钮随设置组出现', async () => {
      await mountApp();
      // 授权未知（位置信号不在工作台）：设置组本来就不出现，按钮也不渲染
      expect(byTestId('workbench-settings')).toBeNull();

      enterWorkbench(['read', 'edit', 'comment']);
      await settle();
      expect(menu().querySelector('[data-testid="space-my-changes"]')).not.toBeNull();
      expect(byTestId('workbench-settings')).toBeNull();
      // 没有侧栏时按钮补进顶栏：设置组不在，顶栏同样没有（账号菜单仍在）
      mocks.layout.setShowSidebar(false);
      await settle();
      expect(allByTestId('workbench-settings')).toHaveLength(0);
      expect(document.querySelectorAll('app-account-menu').length).toBeGreaterThan(0);

      mocks.layout.setShowSidebar(true);
      enterWorkbench(['read', 'edit', 'manage']);
      await settle();
      expect(allByTestId('workbench-settings')).toHaveLength(1);
    });

    it('从顶栏直接打开偏好抽屉', async () => {
      enterWorkbench(['read', 'edit', 'manage']);
      await mountApp();
      const preferences = document.querySelector<HTMLButtonElement>('header [data-testid="admin-widget-preferences"]');
      expect(preferences).not.toBeNull();
      expect(byTestId('admin-widget-search')).not.toBeNull();
      preferences?.click();
      await settle();
      expect(byTestId('admin-preferences')?.querySelector('#admin-prefs-title')).toBeInstanceOf(HTMLElement);
    });

    it('侧栏收起时，返回 / 设置按钮与账号菜单移到顶栏', async () => {
      enterWorkbench(['read', 'edit', 'manage']);
      await mountApp();
      expect(allByTestId('workbench-settings')).toHaveLength(1);
      expect(document.querySelectorAll('app-account-menu')).toHaveLength(1);
      expect(document.querySelector('app-account-menu span.workbench-account-trigger')).not.toBeNull();

      mocks.layout.setShowSidebar(false);
      await settle();
      expect(allByTestId('workbench-settings')).toHaveLength(2);
      expect(document.querySelectorAll('app-account-menu')).toHaveLength(2);
      expect(document.querySelectorAll('app-account-menu span.workbench-account-trigger')).toHaveLength(1);

      byTestId('workbench-settings')?.click();
      await settle();
      expect(allByTestId('workbench-settings-back')).toHaveLength(2);
    });

    it('顶栏按钮随偏好挂卸（2026-12-10 拍板）：账号菜单、设置按钮与切换导航各有一个开关', async () => {
      enterWorkbench(['read', 'edit', 'manage']);
      await mountApp();
      expect(allByTestId('workbench-settings')).toHaveLength(1);
      expect(document.querySelectorAll('app-account-menu')).toHaveLength(1);
      expect(byTestId('admin-menu-toggle')).not.toBeNull();

      mocks.preferences.setExtension({ showAccount: false });
      await settle();
      expect(document.querySelectorAll('app-account-menu')).toHaveLength(0);
      expect(allByTestId('workbench-settings')).toHaveLength(1);

      mocks.preferences.setExtension({ showAccount: true, showSettings: false });
      await settle();
      expect(document.querySelectorAll('app-account-menu')).toHaveLength(1);
      expect(byTestId('workbench-settings')).toBeNull();

      mocks.preferences.setExtension({ showAccount: false, showSettings: false, showMenuToggle: false });
      await settle();
      expect(byTestId('admin-menu-toggle')).toBeNull();
      // 没有侧栏时账号菜单与设置按钮同样受开关控制
      mocks.layout.setShowSidebar(false);
      await settle();
      expect(allByTestId('workbench-settings')).toHaveLength(0);
      expect(document.querySelectorAll('app-account-menu')).toHaveLength(0);
    });

    it('顶栏的同步组、在线成员与通知铃铛经外壳登记的部件渲染（2026-12-10 拍板）：按偏好里的顺序摆在部件区，各挂各的槽位，随排序移动', async () => {
      enterWorkbench(['read', 'edit']);
      await mountApp();
      const order = (): (string | null)[] =>
        [...document.querySelectorAll('[data-testid="admin-widgets"] > [data-widget]')]
          .filter(node => node.querySelector('app-sync-slot'))
          .map(node => node.getAttribute('data-widget'));
      expect(order()).toEqual(['sync', 'presence', 'bell']);
      expect(mocks.mounted).toEqual(expect.arrayContaining(['sync', 'presence', 'bell', 'branch', 'status']));
      expect(mocks.mounted.filter(part => part === 'sync')).toHaveLength(1);
      // 登记的部件在偏好里不可隐藏，位置跟着偏好里的顺序走
      shell.preferences.setPath('widget.hidden', ['sync']);
      shell.preferences.setPath('widget.order', [
        'bell',
        ...shell.preferences.value.widget.order.filter(k => k !== 'bell')
      ]);
      await settle();
      expect(order()).toEqual(['bell', 'sync', 'presence']);
    });
  });

  describe('加载兜底', () => {
    it('路由懒加载期间渲染与 React 相同的加载占位，结束后回到路由出口', async () => {
      enterWorkbench(['read']);
      await mountApp();
      expect(byTestId('loading-fallback')).toBeNull();

      const navigation = router.navigateByUrl('/slow');
      await tickUntil(() => expect(byTestId('loading-fallback')).not.toBeNull());
      const fallback = byTestId('loading-fallback');
      expect(fallback?.getAttribute('aria-label')).toBe('加载中');
      expect([...(fallback?.classList ?? [])]).toEqual(['flex', 'h-full', 'items-center', 'justify-center']);
      expect(fallback?.querySelector('span.loading.loading-spinner.loading-lg')).not.toBeNull();

      resolveLoad?.();
      await navigation;
      await tickUntil(() => {
        expect(byTestId('loading-fallback')).toBeNull();
        expect(byTestId('dummy-page')).not.toBeNull();
      });
    });
  });

  describe('登录页分支（ADMIN-US-222：外壳之外单独渲染）', () => {
    afterEach(() => window.history.replaceState({}, '', '/'));

    it('地址是登录页时首帧就是登录分支：不先渲染外壳再切分支', async () => {
      window.history.replaceState({}, '', '/login?redirect=%2F');
      fixture = TestBed.createComponent(App);
      // 首帧（初始导航完成前）就按浏览器地址选对分支：旧实现 url 信号初值取 Router.url（初始导航完成前是 /），
      // 登录页会先整壳渲染、路由在壳内出口激活登录页，NavigationEnd 之后再销毁外壳切到登录分支——登录页随壳一起销毁，
      // 其退订钩子裸引用崩溃，两个分支都空（e2e 里登录表单不再出现）。导航完成后的分支状态由全栈 e2e 覆盖：
      // 单测环境的 Location 是平台替身（path() 恒为空），初始导航总是落到 /。
      fixture.detectChanges();
      expect(document.querySelector('rxdb-admin-layout')).toBeNull();
      expect(document.querySelector('router-outlet')).not.toBeNull();
    });
  });
});
