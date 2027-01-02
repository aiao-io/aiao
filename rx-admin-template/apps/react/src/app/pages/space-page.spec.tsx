import { AiaoRx, SyncType } from '@aiao/rx';
import {
  spaceAccessOf,
  type bindWorkbenchRecordSource,
  type CollaborationOptions,
  type mountCollaboration,
  type TeamDatabaseFactory
} from '@aiao/rx-collaboration';
import { collaborationEnglish } from '@aiao/rx-collaboration/messages';
import type { I18n } from '@aiao/rx-i18n';
import { I18nProvider } from '@aiao/rx-i18n-react';
import { aiaoRxPluginSearch } from '@aiao/rx-plugin-search';
import { useAiaoRx } from '@aiao/rx-react';
import { act, cleanup, render } from '@testing-library/react';
import { StrictMode, type ReactNode } from 'react';
import { createBrowserRouter, createMemoryRouter, RouterProvider, type RouteObject } from 'react-router-dom';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { collaborationLabels } from '../entities/collaboration-labels';
import { WORKBENCH_SCHEMA_VERSION } from '../entities/workbench-entities';
import { createWorkbenchI18n } from '../i18n/workbench-i18n';
import SpacePage from './space-page';

const mocks = vi.hoisted(() => ({
  database: { name: 'workbench-database' },
  /** 同步工作台内核的替身：空间库、能否编辑与有没有打开着的分支。 */
  workbench: {
    spaceDatabase: undefined as unknown,
    branchOpen: false,
    canEdit: false,
    /** 内核快照里本页读的部分：当前分支（命令面板的数据记录来源随它重新登记，ADMIN-US-247） */
    state: { branch: null as { id: string } | null },
    listeners: new Set<() => void>(),
    /** 页面向内核订阅的次数：重绘时不该退订再重订 */
    subscribeCalls: 0
  },
  /** 授权快照的替身（ADMIN-US-242：写数据与路由的门都查功能权限表），载入模块之后装上。 */
  access: undefined as unknown as (canEdit: boolean) => unknown,
  shell: {
    i18n: undefined as unknown as I18n,
    palette: { registerSource: vi.fn<(source: { id: string; search?: unknown }) => () => void>() }
  },
  dispose: vi.fn<() => void>(),
  mount: vi.fn<typeof mountCollaboration>(),
  /** 命令面板记录来源的接线：照常执行，另记下页面交出的导航函数。 */
  bindRecords: vi.fn<typeof bindWorkbenchRecordSource>(),
  createTeamDatabase: vi.fn<TeamDatabaseFactory>()
}));

vi.mock('@aiao/rx-collaboration', async importOriginal => {
  // 与生产一样，`defaultSyncWorkbench()` 每次交出同一个内核对象：订阅它的 hook 才不会因为内核引用变化而重订
  const kernel = {
    get spaceDatabase() {
      return mocks.workbench.spaceDatabase;
    },
    get branchOpen() {
      return mocks.workbench.branchOpen;
    },
    get access() {
      return mocks.access(mocks.workbench.canEdit);
    },
    get state() {
      return mocks.workbench.state;
    },
    subscribe: (listener: () => void) => {
      mocks.workbench.subscribeCalls += 1;
      mocks.workbench.listeners.add(listener);
      return () => mocks.workbench.listeners.delete(listener);
    }
  };
  const original = await importOriginal<typeof import('@aiao/rx-collaboration')>();
  mocks.bindRecords.mockImplementation(original.bindWorkbenchRecordSource);
  return {
    ...original,
    bindWorkbenchRecordSource: mocks.bindRecords,
    mountCollaboration: mocks.mount,
    defaultSyncWorkbench: () => kernel
  };
});
// 同内核：授权没变时交出同一个快照（`useSyncExternalStore` 要求快照稳定）
const accessSnapshots = new Map<boolean, unknown>();
mocks.access = canEdit => {
  if (!accessSnapshots.has(canEdit))
    accessSnapshots.set(
      canEdit,
      spaceAccessOf(null, { status: 'known', permissions: canEdit ? ['read', 'edit'] : ['read'] })
    );
  return accessSnapshots.get(canEdit);
};
vi.mock('../rx/team-database', () => ({ createTeamDatabase: mocks.createTeamDatabase }));
vi.mock('../shell/workbench-shell', () => ({ workbenchShell: mocks.shell }));
// 预取只 import()、不渲染：实体壳、列表页与订单页换成空模块，单测不拉进实体列表组件的依赖
vi.mock('./entity-shell', () => ({ default: () => null }));
vi.mock('./entity-list-page', () => ({ default: () => null }));
vi.mock('./orders-page', () => ({ default: () => null }));

/** 实体页出口里的探针：读出最近的 AiaoRxProvider 交给它的库名。 */
function EntityProbe() {
  return <p data-testid='entity-probe'>{useAiaoRx().config.dbName}</p>;
}

/** 任意地址都落到工作台布局。 */
const routes: RouteObject[] = [
  {
    path: '*',
    element: <SpacePage />,
    children: [{ path: '*', element: <EntityProbe /> }]
  }
];

/** 在数据路由里渲染工作台布局（`useBlocker` 需要数据路由），`wrap` 可再包一层（严格模式）。 */
function page(path = '/entities', wrap: (node: ReactNode) => ReactNode = node => node) {
  return pageIn(createMemoryRouter(routes, { initialEntries: [path] }), wrap);
}

/** 同上，用给出的路由。 */
function pageIn(router: ReturnType<typeof createMemoryRouter>, wrap: (node: ReactNode) => ReactNode = node => node) {
  return render(
    wrap(
      <I18nProvider value={mocks.shell.i18n}>
        <RouterProvider router={router} />
      </I18nProvider>
    )
  );
}

/** 取最近一次挂载收到的宿主元素与接线选项。 */
function lastMount(): { host: HTMLElement; options: CollaborationOptions } {
  const call = mocks.mount.mock.lastCall;
  if (!call) throw new Error('协作界面尚未挂载');
  const [host, options] = call;
  if (!options) throw new Error('协作界面挂载时没有收到选项');
  return { host, options };
}

const PLACEHOLDER = /\{(v\d+)\}/g;

/** 词条中的 {vN} 占位符名，按出现顺序。 */
function placeholdersOf(text: string): string[] {
  return [...text.matchAll(PLACEHOLDER)].map(match => match[1] ?? '');
}

/** 除 {vN} 占位符外不含 ICU 特殊字符，消息格式化器会原样输出其余文字。 */
function isLiteral(text: string): boolean {
  return !/['<>{}]/.test(text.replace(PLACEHOLDER, ''));
}

/** 取一条不含占位符的固定文案词条，用它观察语言切换。 */
function plainEntry(): { key: string; english: string } {
  const entry = Object.entries(collaborationEnglish).find(
    ([key, english]) =>
      isLiteral(key) && isLiteral(english) && placeholdersOf(key).length === 0 && placeholdersOf(english).length === 0
  );
  if (!entry) throw new Error('协作词条中没有可直接格式化的固定文案');
  return { key: entry[0], english: entry[1] };
}

/** 取一条带占位符的词条，并为其声明的每个占位符准备取值。 */
function placeholderEntry(): { key: string; english: string; values: Record<string, string> } {
  const entry = Object.entries(collaborationEnglish).find(([key, english]) => {
    const names = placeholdersOf(key);
    return (
      names.length > 0 &&
      isLiteral(key) &&
      isLiteral(english) &&
      names.every(name => placeholdersOf(english).includes(name))
    );
  });
  if (!entry) throw new Error('协作词条中没有可直接格式化的占位符文案');
  const names = placeholdersOf(entry[0]);
  return {
    key: entry[0],
    english: entry[1],
    values: Object.fromEntries(names.map((name, index) => [name, `#${index}`]))
  };
}

/** 按取值替换文案里的占位符，得到期望输出。 */
function fill(text: string, values: Record<string, string>): string {
  return text.replace(PLACEHOLDER, (_match, name: string) => values[name] ?? `{${name}}`);
}

describe('工作台布局接线（ADMIN-US-237）', () => {
  beforeEach(() => {
    mocks.workbench.canEdit = false;
    mocks.workbench.subscribeCalls = 0;
    mocks.shell.i18n = createWorkbenchI18n();
    mocks.mount.mockReset().mockReturnValue(mocks.dispose);
    mocks.dispose.mockReset();
  });

  afterEach(() => {
    cleanup();
    mocks.shell.i18n.destroy();
  });

  it('挂载后把页面自己的宿主元素交给协作界面', () => {
    const view = page();
    expect(mocks.mount).toHaveBeenCalledTimes(1);
    const { host } = lastMount();
    expect(host.tagName).toBe('DIV');
    // 宿主在路由的门里（ADMIN-US-242）：门包住协作界面与实体页出口
    expect(host.parentElement?.parentElement).toBe(view.getByTestId('space-access-gate'));
    expect(view.getByTestId('space-page').contains(host)).toBe(true);
    expect(host.isConnected).toBe(true);
  });

  it('翻译委托工作台运行时，语言切换后输出对应语言并原样传递占位参数', async () => {
    page();
    const { translate } = lastMount().options;
    const plain = plainEntry();
    const withValues = placeholderEntry();
    if (!translate) throw new Error('缺少翻译接线');

    expect(translate(`collaboration.${plain.key}`, {})).toBe(plain.key);
    expect(translate(`collaboration.${withValues.key}`, withValues.values)).toBe(
      fill(withValues.key, withValues.values)
    );

    await act(async () => mocks.shell.i18n.setLocale('en'));
    expect(translate(`collaboration.${plain.key}`, {})).toBe(plain.english);
    expect(translate(`collaboration.${withValues.key}`, withValues.values)).toBe(
      fill(withValues.english, withValues.values)
    );
  });

  it('语言订阅在切换语言时通知监听器，退订后不再通知', async () => {
    page();
    const { subscribeLanguage } = lastMount().options;
    if (!subscribeLanguage) throw new Error('缺少语言订阅接线');
    const listener = vi.fn();
    const unsubscribe = subscribeLanguage(listener);

    listener.mockClear();
    await act(async () => mocks.shell.i18n.setLocale('en'));
    expect(listener).toHaveBeenCalled();

    unsubscribe();
    listener.mockClear();
    await act(async () => mocks.shell.i18n.setLocale('zh-Hans'));
    expect(listener).not.toHaveBeenCalled();
  });

  it('D-28：不再把本机数据的读取交给协作界面（「从本机数据导入」已移除）', () => {
    page();
    expect(lastMount().options).not.toHaveProperty('importAnonymous');
  });

  it('把应用的实体与字段标签交给协作界面', () => {
    page();
    expect(lastMount().options.labels).toBe(collaborationLabels);
  });

  it('把本端的团队库工厂交给协作界面', () => {
    page();
    expect(lastMount().options.createTeamDatabase).toBe(mocks.createTeamDatabase);
  });
  it('把应用内置的数据模式编号交给协作界面（ADMIN-US-246 步骤二，三端同名用例）', () => {
    page();
    expect(lastMount().options.schemaVersion).toBe(WORKBENCH_SCHEMA_VERSION);
  });

  it('预取（ADMIN-US-239）也取账号菜单按需加载的工作台库模块与旧地址的重定向页：离线时「此设备上的数据」照样能移除副本（ADMIN-US-234 AC#6），离线打开 /local/… 照样落到工作台（ADMIN-US-267 AC#3）', async () => {
    page();
    const { prefetch } = lastMount().options;
    if (!prefetch) throw new Error('缺少预取接线');
    const modules = await prefetch();
    expect(modules).toContain(await import('./orders-page'));
    expect(modules).toContain(await import('./entity-shell'));
    expect(modules).toContain(await import('./entity-list-page'));
    expect(modules).toContain(await import('../rx/team-database'));
    expect(modules).toContain(await import('./legacy-redirect'));
  });

  it('实体页的出口包在工作台库的 AiaoRxProvider 里；有编辑权但还没打开分支时出口停用并提示先新建或打开分支（ADMIN-US-238）', async () => {
    const database = new AiaoRx({
      dbName: 'space-page-spec-team',
      entities: [],
      sync: { local: { adapter: 'sqlite-wasm' }, type: SyncType.None }
    });
    try {
      mocks.workbench.spaceDatabase = database;
      mocks.workbench.canEdit = true;
      mocks.workbench.branchOpen = false;
      const view = page('/entities/assets/Asset');
      expect(view.getByTestId('entity-probe').textContent).toContain('space-page-spec-team');
      expect(view.getByTestId('space-entity-blocked')).toBeTruthy();
      expect(view.getByTestId('entity-probe').closest('[inert]')).not.toBeNull();
      mocks.workbench.branchOpen = true;
      await act(async () => mocks.workbench.listeners.forEach(listener => listener()));
      expect(view.queryByTestId('space-entity-blocked')).toBeNull();
      expect(view.getByTestId('entity-probe').closest('[inert]')).toBeNull();
      // 其他分区（变更请求）不渲染实体页出口
      cleanup();
      expect(page('/pulls').queryByTestId('entity-probe')).toBeNull();
    } finally {
      mocks.workbench.spaceDatabase = undefined;
      await database.destroy();
    }
  });

  it('向内核的订阅按工作台实例固定：内核变化引起重绘时不退订再重订（评审 2026-12-10：useSyncExternalStore 的 subscribe 不能每次渲染重建）', async () => {
    mocks.workbench.branchOpen = false;
    page('/entities');
    const subscribed = mocks.workbench.subscribeCalls;
    expect(subscribed).toBeGreaterThan(0);
    // 有编辑权但没有打开分支：「出口停用」的快照变了，页面重绘
    mocks.workbench.canEdit = true;
    await act(async () => mocks.workbench.listeners.forEach(listener => listener()));
    mocks.workbench.branchOpen = true;
    await act(async () => mocks.workbench.listeners.forEach(listener => listener()));
    expect(mocks.workbench.subscribeCalls).toBe(subscribed);
    mocks.workbench.branchOpen = false;
  });

  it('把实体的可见范围交给协作界面：与侧栏同一口径（ADMIN-US-247）', () => {
    page();
    expect(lastMount().options.entityVisibility).toEqual({
      namespaces: expect.arrayContaining(['assets']),
      access: expect.any(Object)
    });
  });

  it('命令面板的数据记录来源（ADMIN-US-247 AC#4、AC#5）：工作台副本装了搜索才登记；切换分支、权限或语言后重新登记；离开时注销', async () => {
    const unregister = vi.fn();
    mocks.shell.palette.registerSource.mockReset().mockReturnValue(unregister);
    const plain = new AiaoRx({
      dbName: 'space-page-spec-plain',
      entities: [],
      sync: { local: { adapter: 'sqlite-wasm' }, type: SyncType.None }
    });
    const searchable = new AiaoRx({
      dbName: 'space-page-spec-search',
      entities: [],
      sync: { local: { adapter: 'sqlite-wasm' }, type: SyncType.None }
    }).use(aiaoRxPluginSearch);
    try {
      mocks.workbench.spaceDatabase = plain;
      cleanup();
      page('/dashboard');
      expect(mocks.shell.palette.registerSource).not.toHaveBeenCalled();
      cleanup();
      mocks.workbench.spaceDatabase = searchable;
      const view = page('/dashboard');
      expect(mocks.shell.palette.registerSource).toHaveBeenCalledTimes(1);
      expect(mocks.shell.palette.registerSource.mock.lastCall?.[0]).toMatchObject({
        id: 'records',
        groupLabelKey: 'palette.group.records'
      });
      // 内核的其他变化（保存后 ↑N 变了）交出新的、内容相同的授权快照对象：不重新登记，面板里进行中的查询不被中止
      accessSnapshots.clear();
      await act(async () => mocks.workbench.listeners.forEach(listener => listener()));
      expect(unregister).not.toHaveBeenCalled();
      expect(mocks.shell.palette.registerSource).toHaveBeenCalledTimes(1);
      mocks.workbench.state = { branch: { id: 'branch-b' } };
      await act(async () => mocks.workbench.listeners.forEach(listener => listener()));
      expect(unregister).toHaveBeenCalledTimes(1);
      expect(mocks.shell.palette.registerSource).toHaveBeenCalledTimes(2);
      mocks.workbench.canEdit = true;
      await act(async () => mocks.workbench.listeners.forEach(listener => listener()));
      await act(async () => mocks.shell.i18n.setLocale('en'));
      expect(unregister).toHaveBeenCalledTimes(3);
      expect(mocks.shell.palette.registerSource).toHaveBeenCalledTimes(4);
      mocks.workbench.spaceDatabase = undefined;
      await act(async () => mocks.workbench.listeners.forEach(listener => listener()));
      expect(unregister).toHaveBeenCalledTimes(4);
      mocks.workbench.spaceDatabase = searchable;
      await act(async () => mocks.workbench.listeners.forEach(listener => listener()));
      expect(mocks.shell.palette.registerSource).toHaveBeenCalledTimes(5);
      view.unmount();
      expect(unregister).toHaveBeenCalledTimes(5);
      expect(mocks.workbench.listeners.size).toBe(0);
      expect(mocks.shell.i18n.changes$.observed).toBe(false);
    } finally {
      mocks.workbench.spaceDatabase = undefined;
      mocks.workbench.state = { branch: null };
      await plain.destroy();
      await searchable.destroy();
    }
  });

  it('卸载时释放协作界面，且只释放一次', () => {
    const view = page();
    expect(mocks.dispose).not.toHaveBeenCalled();

    view.unmount();
    expect(mocks.dispose).toHaveBeenCalledTimes(1);
  });

  it('严格模式下重复挂载前先释放上一次挂载，卸载后挂载与释放成对', () => {
    const view = page('/entities', node => <StrictMode>{node}</StrictMode>);
    expect(mocks.mount).toHaveBeenCalledTimes(2);
    expect(mocks.dispose).toHaveBeenCalledTimes(1);

    view.unmount();
    expect(mocks.dispose).toHaveBeenCalledTimes(2);
  });

  it('分区与变更请求来自站点根下的地址（工作台不进地址）；协作界面经路由桥导航后位置跟着变；段不在路由清单里或页面未交付时替换成第一段', async () => {
    page('/pull/p1');
    const { route } = lastMount().options;
    expect(route.current()).toEqual({ section: 'pulls', changeId: 'p1', search: '' });
    const listener = vi.fn();
    route.subscribe(listener);
    await act(async () => route.navigate('/audit'));
    expect(listener).toHaveBeenCalled();
    expect(route.current()).toEqual({ section: 'audit', changeId: null, search: '' });
    // 旧的历史页地址（2026-12-08 并进「我的修改」页）：换成历史页签并带上要定位的版本
    await act(async () => route.navigate('/history?version=v1'));
    await vi.waitFor(() =>
      expect(route.current()).toEqual({ section: 'history', changeId: null, search: '?version=v1' })
    );
    await act(async () => route.navigate('/retired'));
    expect(route.current().section).toBe('entities');
    // 分支页已交付（ADMIN-US-253）：不再替换成第一段
    await act(async () => route.navigate('/branches'));
    expect(route.current().section).toBe('branches');
  });

  it('离开邀请（ADMIN-US-245）：先改浏览器的地址、再经应用的路由替换，历史不新增；之后去别处再后退回来，地址里也没有令牌（三端同名用例）', async () => {
    window.history.replaceState(null, '', '/dashboard#join=ticket');
    const router = createBrowserRouter(routes);
    const push = vi.spyOn(window.history, 'pushState');
    try {
      pageIn(router);
      const { route } = lastMount().options;
      window.history.replaceState(window.history.state, '', '/dashboard');
      await act(async () => route.replace('/dashboard'));
      expect(router.state.location.hash).toBe('');
      expect(push).not.toHaveBeenCalled();
      await act(async () => route.navigate('/pulls'));
      expect(route.current().section).toBe('pulls');
      expect(push).toHaveBeenCalledTimes(1);
      await act(async () => window.history.back());
      await vi.waitFor(() => expect(route.current().section).toBe('dashboard'));
      expect(window.location.pathname + window.location.hash).toBe('/dashboard');
    } finally {
      push.mockRestore();
      cleanup();
      router.dispose();
      window.history.replaceState(null, '', '/');
    }
  });

  it('命令面板选中的记录就在现在这一页：不新增历史，后退一次就离开这一页（三端同名用例）', async () => {
    window.history.replaceState(null, '', '/pulls');
    const router = createBrowserRouter(routes);
    const push = vi.spyOn(window.history, 'pushState');
    try {
      pageIn(router);
      const open = mocks.bindRecords.mock.lastCall![3];
      const { route } = lastMount().options;
      await act(async () => open('/entities/assets/Asset'));
      expect(route.current().section).toBe('entities');
      expect(push).toHaveBeenCalledTimes(1);
      await act(async () => open('/entities/assets/Asset'));
      expect(push).toHaveBeenCalledTimes(1);
      await act(async () => window.history.back());
      await vi.waitFor(() => expect(route.current().section).toBe('pulls'));
    } finally {
      push.mockRestore();
      cleanup();
      router.dispose();
      window.history.replaceState(null, '', '/');
    }
  });

  it('路由到了新地址、还没告诉协作界面时又请求一次同一个地址：历史只多一条，后退一次就回到原来的页签（三端同名用例）', async () => {
    window.history.replaceState(null, '', '/pull/p1?tab=files');
    const router = createBrowserRouter(routes);
    const push = vi.spyOn(window.history, 'pushState');
    try {
      pageIn(router);
      const { route } = lastMount().options;
      const behind: string[] = [];
      const stop = router.subscribe(({ location }) => {
        if (location.search !== '?tab=commits') return;
        stop();
        behind.push(route.current().search);
        route.navigate('/pull/p1?tab=commits');
      });
      await act(async () => route.navigate('/pull/p1?tab=commits'));
      expect(behind).toEqual(['?tab=files']);
      expect(route.current().search).toBe('?tab=commits');
      expect(push).toHaveBeenCalledTimes(1);
      await act(async () => window.history.back());
      await vi.waitFor(() => expect(route.current().search).toBe('?tab=files'));
    } finally {
      push.mockRestore();
      cleanup();
      router.dispose();
      window.history.replaceState(null, '', '/');
    }
  });

  it('「我的修改」页的页签用路径（/my-changes/history，2026-12-11），要定位的版本写在查询里（ADMIN-US-276）：切页签与只换版本都通知协作界面按新地址重绘；地址不变不再通知', async () => {
    page('/my-changes');
    const { route } = lastMount().options;
    const listener = vi.fn();
    route.subscribe(listener);
    await act(async () => route.navigate('/my-changes/history'));
    expect(listener).toHaveBeenCalledTimes(1);
    expect(route.current()).toEqual({ section: 'history', changeId: null, search: '' });
    await act(async () => route.navigate('/my-changes/history?version=v1'));
    expect(listener).toHaveBeenCalledTimes(2);
    expect(route.current()).toEqual({ section: 'history', changeId: null, search: '?version=v1' });
    await act(async () => route.navigate('/my-changes/history?version=v1'));
    expect(listener).toHaveBeenCalledTimes(2);
  });

  it('审计页的筛选写在查询里（ADMIN-US-259 AC#4）：直接打开带筛选的地址，位置带上查询；只换查询时位置里的查询跟着变并通知；去掉筛选后查询为空', async () => {
    page('/audit?category=members&actor=u-yi');
    const { route } = lastMount().options;
    expect(route.current()).toEqual({ section: 'audit', changeId: null, search: '?category=members&actor=u-yi' });
    const listener = vi.fn();
    route.subscribe(listener);
    await act(async () => route.navigate('/audit?category=branches'));
    expect(listener).toHaveBeenCalledTimes(1);
    expect(route.current().search).toBe('?category=branches');
    await act(async () => route.navigate('/audit'));
    expect(listener).toHaveBeenCalledTimes(2);
    expect(route.current()).toEqual({ section: 'audit', changeId: null, search: '' });
  });
});
