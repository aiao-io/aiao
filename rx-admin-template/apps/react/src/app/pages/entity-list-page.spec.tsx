import { I18nProvider } from '@aiao/rx-i18n-react';
import type { EntityListProps } from '@aiao/rx-model-react';
import {
  recordIdsFilter,
  recordListSearch,
  registerSpaceUnsavedSink,
  shellLocation
} from '@rx-admin-template/collaboration/auth';
import { act, cleanup, render } from '@testing-library/react';
import { createMemoryRouter, RouterProvider } from 'react-router-dom';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { createWorkbenchI18n } from '../i18n/workbench-i18n';
import EntityListPage from './entity-list-page';

/** 该实体不带条件的记录数（`useCount` 的替身）：`null` 是还没数完。 */
const counting = vi.hoisted(() => ({ total: null as number | null, queries: [] as unknown[] }));
vi.mock('@aiao/rx-react', () => ({
  useAiaoRx: () => ({ config: { entities: [] } }),
  useCount: (_entity: unknown, options: unknown) => {
    counting.queries.push(options);
    return { value: counting.total ?? 0, hasValue: counting.total !== null, isLoading: counting.total === null };
  }
}));
vi.mock('../entities/entity-registry', () => ({ findWorkbenchEntity: () => ({}) }));
/** 实体列表的替身：把收到的初始筛选与固定条件写出来；按钮发出一次「有未保存的输入」。 */
vi.mock('@aiao/rx-model-react', () => ({
  EntityList: (props: EntityListProps) => (
    <>
      <pre data-testid='entity-list-probe'>
        {JSON.stringify({ initialFilter: props.initialFilter ?? null, fixedQuery: props.fixedQuery ?? null })}
      </pre>
      <button type='button' data-testid='entity-list-dirty' onClick={() => props.onDirtyChange?.(true)} />
      {/* 平台列表的外部只读（根 US-542）：只读时在列表顶部显示宿主传入的原因 */}
      {props.readOnly && <p data-testid='entity-write-blocked'>{props.readOnlyReason}</p>}
    </>
  )
}));

const i18n = createWorkbenchI18n();

/** 在数据路由里渲染实体页，返回视图与路由（读当前地址）。 */
function page(path: string) {
  const router = createMemoryRouter(
    [
      { path: '/entities/:namespace/:name', element: <EntityListPage /> },
      { path: '/pulls', element: <div data-testid='elsewhere' /> }
    ],
    { initialEntries: [path] }
  );
  const view = render(
    <I18nProvider value={i18n}>
      <RouterProvider router={router} />
    </I18nProvider>
  );
  return { view, router };
}

/** 实体列表收到的入参。 */
function probe(view: ReturnType<typeof render>): { initialFilter: string | null; fixedQuery: unknown } {
  return JSON.parse(view.getByTestId('entity-list-probe').textContent ?? '{}');
}

/** 400 个记录标识：编码后超过放进地址的阈值。 */
const many = Array.from({ length: 400 }, (_, index) => `record-${index}`);

describe('实体页的记录清单与筛选入参（ADMIN-US-238 AC#5、AC#10）', () => {
  afterEach(() => cleanup());

  it('地址的 filter 参数原样作为列表的初始筛选，没有固定条件与记录清单的说明', () => {
    const search = recordListSearch(['a', 'missing']);
    const { view } = page(`/entities/assets/Asset${search}`);
    expect(probe(view)).toEqual({ initialFilter: JSON.stringify(recordIdsFilter(['a', 'missing'])), fixedQuery: null });
    expect(view.queryByTestId('space-entity-record-list')).toBeNull();
  });

  it('经内核暂存的记录清单：只列出清单里的记录并写明条数；点「显示全部」去掉清单，列出全部记录', async () => {
    const search = recordListSearch(many, () => 'spec-key');
    const { view, router } = page(`/entities/assets/Asset${search}`);
    expect(probe(view).fixedQuery).toEqual(recordIdsFilter(many));
    const notice = view.getByTestId('space-entity-record-list');
    expect(notice.getAttribute('role')).toBe('status');
    expect(notice.textContent).toContain('400');
    await act(async () => view.getByTestId('space-entity-show-all').click());
    expect(router.state.location.search).toBe('');
    expect(router.state.location.pathname).toBe('/entities/assets/Asset');
    expect(view.queryByTestId('space-entity-record-list')).toBeNull();
    expect(probe(view).fixedQuery).toBeNull();
  });

  it('刷新后（暂存里已没有这份清单）列出全部记录，并提示这份记录清单已失效', () => {
    const { view } = page('/entities/assets/Asset?records=gone');
    expect(probe(view).fixedQuery).toBeNull();
    expect(view.getByTestId('space-entity-record-list-expired').textContent).toBe(i18n.t('space.recordListExpired'));
    expect(view.queryByTestId('space-entity-show-all')).toBeNull();
  });
});

describe('工作台路由里的实体页（ADMIN-US-237、ADMIN-US-238 AC#4）', () => {
  afterEach(() => {
    cleanup();
    shellLocation.set({ kind: 'local' });
  });

  /** 把位置信号设为工作台，授权用给定的角色与权限。 */
  function enterWorkbench(role: 'viewer' | 'editor', permissions: readonly string[]) {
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

  it('工作台路由里：授权已知且没有编辑权时常驻只读说明，有编辑权时没有', () => {
    enterWorkbench('viewer', ['read']);
    const { view } = page('/entities/assets/Asset');
    expect(view.getByTestId('entity-write-blocked').textContent).toBe(
      i18n.t('space.entityReadonly', { role: i18n.t('collaboration.只读成员') })
    );

    cleanup();
    enterWorkbench('editor', ['read', 'edit', 'comment']);
    expect(page('/entities/assets/Asset').view.queryByTestId('entity-write-blocked')).toBeNull();
  });

  it('工作台路由里：未保存状态报给协作界面，根元素带 data-unsaved-input；离开页面时报一次 false', async () => {
    const sink = vi.fn<(dirty: boolean) => void>();
    const unregister = registerSpaceUnsavedSink(sink);
    try {
      const { view, router } = page('/entities/assets/Asset');
      expect(view.container.querySelector('[data-unsaved-input]')).toBeNull();
      await act(async () => view.getByTestId('entity-list-dirty').click());
      expect(sink).toHaveBeenLastCalledWith(true);
      expect(view.container.querySelector('[data-unsaved-input]')?.getAttribute('data-unsaved-input')).toBe('true');

      await act(async () => {
        await router.navigate('/pulls');
      });
      expect(view.getByTestId('elsewhere')).toBeTruthy();
      expect(sink).toHaveBeenLastCalledWith(false);
    } finally {
      unregister();
    }
  });

  it('位置信号的订阅按模块固定：页面因未保存状态变化重绘时不退订再重订（评审 2026-12-10：useSyncExternalStore 的 subscribe 不能每次渲染重建）', async () => {
    const subscribe = vi.spyOn(shellLocation, 'subscribe');
    try {
      const { view } = page('/entities/assets/Asset');
      expect(subscribe).toHaveBeenCalledTimes(1);
      await act(async () => view.getByTestId('entity-list-dirty').click());
      expect(view.container.querySelector('[data-unsaved-input]')).not.toBeNull();
      // 位置信号变化触发的重绘同样不重订
      await act(async () => enterWorkbench('editor', ['read', 'edit', 'comment']));
      expect(subscribe).toHaveBeenCalledTimes(1);
    } finally {
      subscribe.mockRestore();
    }
  });
});

describe('工作台实体页的空态（ADMIN-US-240 AC#2）', () => {
  afterEach(() => {
    cleanup();
    shellLocation.set({ kind: 'local' });
    counting.total = null;
    counting.queries.length = 0;
  });

  /** 把位置信号设为工作台，授权用给定的角色与权限。 */
  function enterWorkbench(role: 'viewer' | 'editor', permissions: readonly string[]) {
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

  it('编辑者的空列表只显示列表自带的引导，不在列表上方重复提醒', () => {
    enterWorkbench('editor', ['read', 'edit']);
    counting.total = 0;
    const { view } = page('/entities/assets/Asset');
    expect(view.queryByTestId('space-empty-state')).toBeNull();
    expect(view.getByTestId('entity-list-probe')).toBeTruthy();
  });

  it('只读成员：写明有编辑权的成员可以添加，没有动作', () => {
    enterWorkbench('viewer', ['read']);
    counting.total = 0;
    const { view } = page('/entities/assets/Asset');
    const empty = view.getByTestId('space-empty-state');
    expect(empty.getAttribute('role')).toBe('status');
    expect(empty.textContent).toContain(i18n.t('space.emptyTitle'));
    expect(empty.textContent).toContain(i18n.t('space.emptyReadonly'));
    expect(empty.querySelector('button')).toBeNull();
  });

  it('有记录、还没数完与本机数据子树里都没有空态', () => {
    enterWorkbench('editor', ['read', 'edit']);
    counting.total = 2;
    expect(page('/entities/assets/Asset').view.queryByTestId('space-empty-state')).toBeNull();
    cleanup();
    counting.total = null;
    expect(page('/entities/assets/Asset').view.queryByTestId('space-empty-state')).toBeNull();
    cleanup();
    counting.total = 0;
    shellLocation.set({ kind: 'local' });
    expect(page('/entities/assets/Asset').view.queryByTestId('space-empty-state')).toBeNull();
  });
});
