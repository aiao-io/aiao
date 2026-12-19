import { Entity, EntityBase } from '@aiao/rx';
import { Todo } from '@aiao/rx-test/entities';
import { act, render, screen, waitFor } from '@testing-library/react';
import { MemoryRouter, Route, Routes } from 'react-router-dom';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import EntityDetailPage from './entity-detail-page';
import { parseEntityListMode } from './entity-list-mode';
import EntityListPage from './entity-list-page';
import EntityShell from './entity-shell';

/** 非 public namespace 的测试实体（壳页分组用）。 */
@Entity({ name: 'ShellOther', namespace: 'other' })
class ShellOther extends EntityBase {}

const rxHolder = vi.hoisted(() => ({ current: { config: { entities: [] as unknown[] } } }));
/** 组件桩的记录器与桩本体：mock 工厂在导入期执行（早于模块体），共享状态只能走 hoisted。 */
const stubs = vi.hoisted(() => ({
  listProps: { props: null as Record<string, unknown> | null },
  detailProps: { props: null as Record<string, unknown> | null },
  EntityListStub: null as unknown as React.ComponentType<Record<string, unknown>>,
  EntityDetailStub: null as unknown as React.ComponentType<Record<string, unknown>>
}));

vi.mock('@aiao/rx-react', () => ({
  useAiaoRx: () => rxHolder.current,
  useCount: () => ({ value: 0, error: undefined, isLoading: false, isEmpty: undefined, hasValue: false })
}));

// 本 spec 只关心壳页的目录分组与重定向契约，不关心文案；恒等 t 避免挂载需要 I18n provider。
vi.mock('@aiao/rx-i18n-react', () => ({ useI18n: () => ({ t: (key: string) => key }) }));

vi.mock('@aiao/rx-model-react', async () => {
  const React = await import('react');
  stubs.EntityListStub = (props: Record<string, unknown>) => {
    stubs.listProps.props = props;
    return React.createElement('div', { 'data-testid': 'stub-entity-list' });
  };
  stubs.EntityDetailStub = (props: Record<string, unknown>) => {
    stubs.detailProps.props = props;
    return React.createElement('div', { 'data-testid': 'stub-entity-detail' });
  };
  return { EntityList: stubs.EntityListStub, EntityDetail: stubs.EntityDetailStub };
});

const makeAiaoRx = (entities: unknown[] = [Todo]) => ({ config: { entities } });

describe('entity demo page construction contracts', () => {
  beforeEach(() => {
    stubs.listProps.props = null;
    stubs.detailProps.props = null;
  });

  afterEach(() => {
    vi.restoreAllMocks();
  });

  it('entity 壳页：public 实体平铺、其余按 namespace 分组，无子路由时重定向到首个实体', async () => {
    rxHolder.current = makeAiaoRx([ShellOther, Todo]);

    render(
      <MemoryRouter initialEntries={['/entities']}>
        <Routes>
          <Route element={<EntityShell />} path='entities'>
            <Route element={<EntityListPage />} path=':namespace/:name' />
          </Route>
        </Routes>
      </MemoryRouter>
    );

    expect(screen.getByText('page.entity.types')).toBeTruthy();
    expect(screen.getByText('ShellOther')).toBeTruthy();
    expect(screen.getByText('other')).toBeTruthy();
    expect(screen.getByText('page.entity.total')).toBeTruthy();
    // 空子路由 → 相对导航到首个实体，列表桩按路由参数定位
    await waitFor(() => {
      expect(stubs.listProps.props).toMatchObject({ namespace: 'other', name: 'ShellOther' });
    });
  });

  it('entity 壳页：已有子路由时不重定向', async () => {
    rxHolder.current = makeAiaoRx([ShellOther, Todo]);

    render(
      <MemoryRouter initialEntries={['/entities/public/Todo']}>
        <Routes>
          <Route element={<EntityShell />} path='entities'>
            <Route element={<EntityListPage />} path=':namespace/:name' />
          </Route>
        </Routes>
      </MemoryRouter>
    );

    await waitFor(() => {
      expect(stubs.listProps.props).toMatchObject({ namespace: 'public', name: 'Todo' });
    });
    expect(screen.getByText('ShellOther')).toBeTruthy();
  });

  it('entity-list 页以 namespace/name 路由参数定位实体（查看由组件内置编辑对话框承载）', async () => {
    rxHolder.current = makeAiaoRx();

    render(
      <MemoryRouter initialEntries={['/entities/public/Todo']}>
        <Routes>
          <Route element={<EntityListPage />} path='entities/:namespace/:name' />
        </Routes>
      </MemoryRouter>
    );

    await waitFor(() => {
      expect(stubs.listProps.props).toMatchObject({ namespace: 'public', name: 'Todo' });
    });
  });

  it('entity-list 页把 fixedQuery 查询参数（JSON）作为固定查询传给列表，缺省时不传', async () => {
    rxHolder.current = makeAiaoRx();
    const pinned = { combinator: 'and', rules: [{ field: 'completed', operator: '=', value: false }] };

    render(
      <MemoryRouter initialEntries={[`/entities/public/Task?fixedQuery=${encodeURIComponent(JSON.stringify(pinned))}`]}>
        <Routes>
          <Route element={<EntityListPage />} path='entities/:namespace/:name' />
        </Routes>
      </MemoryRouter>
    );

    await waitFor(() => {
      expect(stubs.listProps.props).toMatchObject({ namespace: 'public', name: 'Task', fixedQuery: pinned });
    });
  });

  it('entity-list 页 mode=select 查询参数把列表切到选择模式，确认后列出所选实体的 id；缺省为 default', async () => {
    rxHolder.current = makeAiaoRx();

    const view = render(
      <MemoryRouter initialEntries={['/entities/public/Todo?mode=select']}>
        <Routes>
          <Route element={<EntityListPage />} path='entities/:namespace/:name' />
        </Routes>
      </MemoryRouter>
    );

    await waitFor(() => {
      expect(stubs.listProps.props).toMatchObject({ namespace: 'public', name: 'Todo', mode: 'select' });
    });
    expect(screen.queryByTestId('entity-selection-result')).toBeNull();
    const confirm = stubs.listProps.props?.['onSelectionConfirmed'] as (entities: { id: string }[]) => void;
    act(() => confirm([{ id: 'todo-a' }, { id: 'todo-b' }]));
    expect(screen.getByTestId('entity-selection-result').textContent).toBe('todo-a, todo-b');
    view.unmount();

    render(
      <MemoryRouter initialEntries={['/entities/public/Todo']}>
        <Routes>
          <Route element={<EntityListPage />} path='entities/:namespace/:name' />
        </Routes>
      </MemoryRouter>
    );
    await waitFor(() => {
      expect(stubs.listProps.props).toMatchObject({ mode: 'default' });
    });
  });

  it('entity-list 页的 mode 查询参数只认 default / select，缺省为 default，其它值直接抛错', () => {
    expect(parseEntityListMode(null)).toBe('default');
    expect(parseEntityListMode('default')).toBe('default');
    expect(parseEntityListMode('select')).toBe('select');
    expect(() => parseEntityListMode('pick')).toThrow('pick');
  });

  it('entity-detail 页按 namespace/name/entityId 路由参数定位实体，保存/取消后相对导航回实体列表', async () => {
    rxHolder.current = makeAiaoRx();
    const infoSpy = vi.spyOn(console, 'info').mockImplementation(() => undefined);

    render(
      <MemoryRouter initialEntries={['/entities/public/Todo/abc']}>
        <Routes>
          <Route element={<div data-testid='list-probe' />} path='entities/:namespace/:name' />
          <Route element={<EntityDetailPage />} path='entities/:namespace/:name/:entityId' />
        </Routes>
      </MemoryRouter>
    );

    await waitFor(() => {
      expect(stubs.detailProps.props).toMatchObject({ namespace: 'public', name: 'Todo', entityId: 'abc' });
    });

    const props = stubs.detailProps.props!;
    (props.onFormSubmitted as (data: unknown) => void)({ title: 'todo-1' });
    (props.onFormCancelled as () => void)();

    expect(infoSpy).toHaveBeenCalledTimes(2);
    // '../..' 相对导航落到列表页（探针路由可见）
    await waitFor(() => {
      expect(screen.getByTestId('list-probe')).toBeTruthy();
    });
  });
});
