import type { EntityType } from '@aiao/rxdb';
import type { I18n } from '@aiao/rxdb-i18n';
import { I18N } from '@aiao/rxdb-i18n-vue';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createApp, h, nextTick, type App, type FunctionalComponent } from 'vue';
import { createMemoryHistory, createRouter, RouterView, type Router, type RouteRecordRaw } from 'vue-router';
import { ENTITIES } from '../entities/workbench-entities';
import { createWorkbenchI18n } from '../i18n/workbench-i18n';
import EntityListPage from './entity-list-page.vue';
import EntityShell from './entity-shell.vue';

const mocks = vi.hoisted(() => ({
  database: { config: { entities: [] as EntityType[] } }
}));

vi.mock('@aiao/rxdb-vue', () => ({ useRxDB: () => mocks.database }));
vi.mock('@aiao/rxdb-model-vue', async () => {
  const { h: render } = await import('vue');
  const EntityList: FunctionalComponent<{ namespace: string; name: string }> = props =>
    render('div', { 'data-testid': 'entity-list', 'data-namespace': props.namespace, 'data-name': props.name });
  EntityList.props = ['namespace', 'name'];
  return { EntityList };
});
interface Mounted {
  app: App;
  container: HTMLElement;
}

interface RenderedPage {
  container: HTMLElement;
  router: Router;
  runtime: I18n;
}

const runtimes: I18n[] = [];
const mounted: Mounted[] = [];

/** 等待挂起的 Promise 回调与随后的视图刷新全部完成。 */
async function settle(): Promise<void> {
  await new Promise<void>(resolve => setTimeout(resolve, 0));
  await nextTick();
}

/** 切换工作台语言，并等视图随之刷新。 */
async function switchLocale(runtime: I18n, locale: string): Promise<void> {
  await runtime.setLocale(locale);
  await nextTick();
}

/** 测试应用的根组件：只负责渲染当前路由匹配的页面。 */
const Root: FunctionalComponent = () => h(RouterView);

/** 用真实路由与真实国际化运行时渲染页面，路由表决定页面拿到的路由参数。 */
async function renderPage(routes: RouteRecordRaw[], path = '/'): Promise<RenderedPage> {
  const runtime = createWorkbenchI18n();
  runtimes.push(runtime);
  const router = createRouter({ history: createMemoryHistory(), routes });
  await router.push(path);
  const container = document.createElement('div');
  document.body.append(container);
  const app = createApp(Root);
  app.provide(I18N, runtime);
  app.use(router);
  mounted.push({ app, container });
  app.mount(container);
  await settle();
  return { container, router, runtime };
}

/** 页面里第一个匹配元素的文本；找不到时返回 `undefined`。 */
function textOf(container: ParentNode, selector: string): string | undefined {
  return container.querySelector(selector)?.textContent ?? undefined;
}

/** 路由占位页：页面里的链接与重定向目标只需要能匹配到路由；displayName 让路由器不把函数当成懒加载。 */
const RouteStub: FunctionalComponent = () => h('div', { 'data-testid': 'route-stub' });
RouteStub.displayName = 'RouteStub';
const entityListRoutes: RouteRecordRaw[] = [{ path: '/entities/:namespace/:name', component: EntityListPage }];
const entityShellRoutes: RouteRecordRaw[] = [
  { path: '/entities', component: EntityShell, children: [{ path: ':namespace/:name', component: RouteStub }] }
];

beforeEach(() => {
  mocks.database.config.entities = [...ENTITIES];
});

afterEach(() => {
  for (const { app, container } of mounted.splice(0)) {
    app.unmount();
    container.remove();
  }
  for (const runtime of runtimes.splice(0)) runtime.destroy();
});

describe('工作台页面国际化', () => {
  it('未知实体的失败态翻译提示，保留实际路由身份', async () => {
    const view = await renderPage(entityListRoutes, '/entities/assets/Unknown');
    expect(textOf(view.container, '[role="alert"]')).toContain('未找到实体 assets/Unknown');

    await switchLocale(view.runtime, 'en');
    expect(textOf(view.container, '[role="alert"]')).toContain('Entity assets/Unknown was not found.');
  });

  it('没有可见实体时翻译空状态', async () => {
    mocks.database.config.entities = [];
    const view = await renderPage(entityShellRoutes, '/entities');
    expect(textOf(view.container, '[role="alert"]')).toBe('没有可见实体');

    await switchLocale(view.runtime, 'en');
    expect(textOf(view.container, '[role="alert"]')).toBe('No visible entities');
  });
});

describe('实体页面渲染分支', () => {
  it('已登记的实体渲染实体列表并透传路由里的命名空间与名称，不出现失败态', async () => {
    const view = await renderPage(entityListRoutes, '/entities/assets/Asset');
    const list = view.container.querySelector('[data-testid="entity-list"]');
    expect(list?.getAttribute('data-namespace')).toBe('assets');
    expect(list?.getAttribute('data-name')).toBe('Asset');
    expect(view.container.querySelector('[data-testid="entity-load-failed"]')).toBeNull();
  });

  it('路由参数变化后失败态跟随新的实体身份', async () => {
    const view = await renderPage(entityListRoutes, '/entities/assets/Unknown');
    expect(textOf(view.container, '[role="alert"]')).toContain('assets/Unknown');

    await view.router.push('/entities/assets/Other');
    await settle();
    expect(textOf(view.container, '[role="alert"]')).toContain('assets/Other');
    expect(textOf(view.container, '[role="alert"]')).not.toContain('assets/Unknown');
  });

  it('存在可见实体时访问实体壳页会重定向到首个实体，不显示空状态', async () => {
    const view = await renderPage(entityShellRoutes, '/entities');
    expect(view.router.currentRoute.value.fullPath).toBe('/entities/assets/Asset');
    expect(view.container.querySelector('[data-testid="entity-shell"]')).not.toBeNull();
    expect(view.container.querySelector('[data-testid="route-stub"]')).not.toBeNull();
    expect(view.container.querySelector('[role="alert"]')).toBeNull();
  });

  it('转到首个实体时保留查询与片段：邀请链接的 #join=… 要一路带到「还不是成员」页（ADMIN-US-237 AC#6）', async () => {
    const view = await renderPage(entityShellRoutes, '/entities?tab=1#join=abc');
    expect(view.router.currentRoute.value.fullPath).toBe('/entities/assets/Asset?tab=1#join=abc');
  });
});
