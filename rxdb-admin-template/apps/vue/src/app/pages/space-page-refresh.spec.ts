import { RxDB, SyncType } from '@aiao/rxdb';
import { createTestShell, type TestShell } from '@aiao/rxdb-admin/testing';
import type { I18n } from '@aiao/rxdb-i18n';
import { rxDBPluginSearch } from '@aiao/rxdb-plugin-search';
import { spaceAccessOf, type mountCollaboration } from '@rxdb-admin-template/collaboration';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createApp, h, ref, Suspense, type App } from 'vue';
import { createMemoryHistory, createRouter, RouterView, type Router } from 'vue-router';
import { createWorkbenchI18n } from '../i18n/workbench-i18n';

const mocks = vi.hoisted(() => ({
  /** 同步工作台内核的替身：空间库、能否编辑、分支与有没有打开着的分支。 */
  workbench: {
    spaceDatabase: undefined as unknown,
    branchOpen: false,
    canEdit: false,
    state: { branch: null as { id: string } | null },
    listeners: new Set<() => void>()
  },
  /** 授权快照的替身（ADMIN-US-242）：写数据与路由的门都查功能权限表。 */
  access: undefined as unknown as (canEdit: boolean) => unknown,
  shell: {
    i18n: undefined as unknown as I18n,
    palette: undefined as unknown as TestShell['shell']['palette']
  },
  dispose: vi.fn<() => void>(),
  mount: vi.fn<typeof mountCollaboration>()
}));

vi.mock('@rxdb-admin-template/collaboration', async importOriginal => {
  const original = await importOriginal<typeof import('@rxdb-admin-template/collaboration')>();
  return {
    ...original,
    mountCollaboration: mocks.mount,
    // 同步工作台内核的替身：空间库已打开（重挂发生在进入工作台之后），订阅者交出来由用例通知
    defaultSyncWorkbench: () => ({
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
        mocks.workbench.listeners.add(listener);
        return () => mocks.workbench.listeners.delete(listener);
      }
    })
  };
});
mocks.access = () => spaceAccessOf(null, { status: 'known', permissions: ['read'] });
vi.mock('@aiao/rxdb-i18n-vue', () => ({ useI18n: () => ({ t: (key: string) => key }) }));
vi.mock('../rxdb/team-database', () => ({ createTeamDatabase: vi.fn() }));
vi.mock('../shell/workbench-shell', () => ({ workbenchShell: mocks.shell }));
// 预取只 import()、不渲染：实体壳与列表页换成空模块，单测不拉进实体页的依赖
vi.mock('./entity-shell.vue', () => ({ default: {} }));
vi.mock('./entity-list-page.vue', () => ({ default: {} }));

describe('外壳「刷新」重挂当前页（页签右键刷新，ADMIN-US-236）：键控宿主换键后路由出口重新挂空间页', () => {
  let container: HTMLElement;
  let app: App | undefined;
  let router: Router;
  let searchable: RxDB;
  let shell: TestShell['shell'];

  beforeEach(() => {
    // 与生产同构：路由出口包在 Suspense 里（app-layout.vue），空间页是站点根下的异步父组件（orUnreachable 包装的动态导入，
    // 子段是 null-render 占位——空间页自己按地址挂协作界面），整个出口放在带键的宿主里——AdminLayout 的 admin-page 就是
    // `:key="ui.refreshKey"`，刷新即换键重挂
    router = createRouter({
      history: createMemoryHistory(),
      routes: [
        {
          path: '/',
          component: () => import('./space-page.vue'),
          children: [{ path: 'search', component: { render: () => null } }]
        }
      ]
    });
    container = document.createElement('div');
    document.body.append(container);
    // 重挂发生在工作台已打开之后：库与搜索引擎都在，记录来源会真实注册进命令面板。
    // 命令面板用真实的 PaletteController——与生产同一份「重复注册抛错」的语义
    searchable = new RxDB({
      dbName: 'space-page-refresh-spec',
      entities: [],
      sync: { local: { adapter: 'sqlite-wasm' }, type: SyncType.None }
    }).use(rxDBPluginSearch);
    mocks.workbench.spaceDatabase = searchable;
    mocks.workbench.branchOpen = false;
    mocks.workbench.canEdit = false;
    mocks.workbench.state = { branch: null };
    mocks.workbench.listeners.clear();
    mocks.shell.i18n = createWorkbenchI18n();
    shell = createTestShell().shell;
    mocks.shell.palette = shell.palette;
    mocks.mount.mockReset().mockReturnValue(mocks.dispose);
    mocks.dispose.mockReset();
  });

  afterEach(async () => {
    app?.unmount();
    app = undefined;
    container.remove();
    mocks.workbench.spaceDatabase = undefined;
    mocks.shell.i18n.destroy();
    shell.destroy();
    await searchable.destroy();
  });

  it('换键后空间页第二次挂协作界面，新宿主任然接在文档里（页面内容不消失）', async () => {
    await router.push('/search');
    const refreshKey = ref(0);
    app = createApp({
      // 与生产 AdminLayout 同构：键控 div 是 main 的子元素（带 v-if 的兄弟），不是根——键的替换走数组对账
      setup: () => () =>
        h('main', null, [
          h(
            'div',
            { key: refreshKey.value, 'data-testid': 'admin-page' },
            h(Suspense, null, { default: () => h(RouterView) })
          )
        ])
    });
    app.use(router);
    app.mount(container);
    await vi.waitFor(() => expect(mocks.mount).toHaveBeenCalledTimes(1));
    expect(container.querySelector('[data-testid="admin-page"] [data-testid="space-page"]')).toBeTruthy();

    // AdminLayout 的「刷新」：refreshKey +1，键控宿主整个重挂。生产 e2e 曾在这一步抛
    // 「Palette source "records" is already registered」：Vue 键控重挂先挂新树、后卸旧树，新旧页面在新页面接线时
    // 短暂共存，旧页面的记录来源还没注销，新页面的注册被打断，重挂后内容区只剩空壳
    refreshKey.value += 1;
    await vi.waitFor(() => expect(mocks.mount).toHaveBeenCalledTimes(2));
    expect(container.querySelector('[data-testid="admin-page"] [data-testid="space-page"]')).toBeTruthy();
    expect(mocks.dispose).toHaveBeenCalledTimes(1);
  });
});
