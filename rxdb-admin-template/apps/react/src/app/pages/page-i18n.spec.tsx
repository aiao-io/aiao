import type { EntityType } from '@aiao/rxdb';
import type { I18n } from '@aiao/rxdb-i18n';
import { I18nProvider } from '@aiao/rxdb-i18n-react';
import { act, cleanup, render } from '@testing-library/react';
import type { ReactNode } from 'react';
import { createMemoryRouter, MemoryRouter, Route, RouterProvider, Routes, type RouteObject } from 'react-router-dom';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { ENTITIES } from '../entities/workbench-entities';
import { createWorkbenchI18n } from '../i18n/workbench-i18n';
import EntityListPage from './entity-list-page';
import EntityShell from './entity-shell';

const mocks = vi.hoisted(() => ({
  database: { config: { entities: [] as EntityType[] } }
}));

vi.mock('@aiao/rxdb-react', () => ({ useRxDB: () => mocks.database }));
vi.mock('@aiao/rxdb-model-react', () => ({
  EntityList: ({ namespace, name }: { namespace: string; name: string }) => (
    <div data-testid='entity-list' data-namespace={namespace} data-name={name} />
  )
}));

const runtimes: I18n[] = [];

function renderPage(page: ReactNode, path = '/') {
  const runtime = createWorkbenchI18n(undefined, 'zh-CN');
  runtimes.push(runtime);
  return {
    runtime,
    ...render(
      <I18nProvider value={runtime}>
        <MemoryRouter initialEntries={[path]}>{page}</MemoryRouter>
      </I18nProvider>
    )
  };
}

/** 用真实的数据路由渲染路由表：loader、懒加载与 errorElement 都按 react-router 的真实流程走。 */
function renderRoutes(routeObjects: RouteObject[], path: string) {
  const runtime = createWorkbenchI18n(undefined, 'zh-CN');
  runtimes.push(runtime);
  const router = createMemoryRouter(routeObjects, { initialEntries: [path] });
  return {
    runtime,
    router,
    ...render(
      <I18nProvider value={runtime}>
        <RouterProvider router={router} />
      </I18nProvider>
    )
  };
}

afterEach(() => {
  cleanup();
  for (const runtime of runtimes.splice(0)) runtime.destroy();
});

describe('工作台页面国际化', () => {
  beforeEach(() => {
    mocks.database.config.entities = [...ENTITIES];
  });

  it('未知实体的失败态翻译提示，保留实际路由身份', async () => {
    const view = renderPage(
      <Routes>
        <Route path='/entities/:namespace/:name' element={<EntityListPage />} />
      </Routes>,
      '/entities/assets/Unknown'
    );
    expect(view.getByRole('alert').textContent).toContain('未找到实体 assets/Unknown');
    await act(async () => view.runtime.setLocale('en'));
    expect(view.getByRole('alert').textContent).toContain('Entity assets/Unknown was not found.');
  });

  it('没有可见实体时翻译空状态', async () => {
    mocks.database.config.entities = [];
    const view = renderPage(<EntityShell />);
    expect(view.getByRole('alert').textContent).toBe('没有可见实体');
    await act(async () => view.runtime.setLocale('en'));
    expect(view.getByRole('alert').textContent).toBe('No visible entities');
  });
});

describe('实体页面渲染分支', () => {
  beforeEach(() => {
    mocks.database.config.entities = [...ENTITIES];
  });

  it('已登记的实体渲染实体列表并透传路由里的命名空间与名称，不出现失败态', () => {
    const view = renderRoutes(
      [{ path: '/entities/:namespace/:name', Component: EntityListPage }],
      '/entities/assets/Asset'
    );
    const list = view.getByTestId('entity-list');
    expect(list.dataset).toMatchObject({ namespace: 'assets', name: 'Asset' });
    expect(view.queryByTestId('entity-load-failed')).toBeNull();
  });

  it('路由参数变化后失败态跟随新的实体身份', async () => {
    const view = renderRoutes(
      [{ path: '/entities/:namespace/:name', Component: EntityListPage }],
      '/entities/assets/Unknown'
    );
    expect(view.getByRole('alert').textContent).toContain('assets/Unknown');

    await act(async () => view.router.navigate('/entities/assets/Other'));
    expect(view.getByRole('alert').textContent).toContain('assets/Other');
    expect(view.getByRole('alert').textContent).not.toContain('assets/Unknown');
  });

  it('存在可见实体时访问实体壳页会重定向到首个实体，不显示空状态', async () => {
    const view = renderRoutes(
      [
        {
          path: '/entities',
          Component: EntityShell,
          children: [{ path: ':namespace/:name', element: <div data-testid='route-stub' /> }]
        }
      ],
      '/entities'
    );
    expect(await view.findByTestId('route-stub')).toBeTruthy();
    expect(view.router.state.location.pathname).toBe('/entities/assets/Asset');
    expect(view.getByTestId('entity-shell')).toBeTruthy();
    expect(view.queryByRole('alert')).toBeNull();
  });
});
