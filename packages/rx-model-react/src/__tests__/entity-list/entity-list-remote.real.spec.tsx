import { AiaoRx, PropertyType, SyncType } from '@aiao/rx';
import type { EntityListDataSource, EntityListRemote, FilterQuery } from '@aiao/rx-model';
import { AiaoRxProvider } from '@aiao/rx-react';
import { act, cleanup, fireEvent, render, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi, type Mock } from 'vitest';
import { EntityList } from '../../entity-list/entity-list';
import { getLastListTable } from '../testing/fake-vtable';

vi.mock('@visactor/vtable', () => import('../testing/fake-vtable'));
vi.mock('@visactor/vtable-editors', () => import('../testing/fake-vtable-editors'));

const EMPTY: FilterQuery = { combinator: 'and', rules: [] };
const ACTIVE: FilterQuery = { combinator: 'and', rules: [{ field: 'status', operator: '=', value: 'active' }] };

/** 服务端查询与分页的数据源（US-551）；三端同名文件是同一组用例。 */
describe('EntityList 服务端数据源（US-551）', () => {
  /** 没有实体、没有连接的空实例：独立数据源不读它的库。 */
  const rx = new AiaoRx({
    dbName: 'detached',
    entities: [],
    sync: { type: SyncType.None, local: { adapter: 'none' } }
  });
  let remote: { load: Mock<EntityListRemote['load']>; loadMore: Mock<EntityListRemote['loadMore']> };
  let source: EntityListDataSource;

  beforeEach(() => {
    remote = { load: vi.fn(), loadMore: vi.fn() };
    source = {
      displayName: '用户',
      fields: [{ name: 'email', displayName: '邮箱', type: PropertyType.string }],
      filterFields: [
        { name: 'status', displayName: '状态', type: PropertyType.enum, enum: ['active'], operators: ['='] }
      ],
      flatFilter: true,
      records: [
        { id: 'a', email: 'a@x' },
        { id: 'b', email: 'b@x' }
      ],
      view: vi.fn(),
      remote: { hasMore: true, loadingMore: false, ...remote }
    };
  });
  afterEach(cleanup);

  const patch = (changes: Partial<EntityListDataSource>, state: Partial<EntityListRemote> = {}): EntityListDataSource =>
    (source = { ...source, ...changes, remote: { ...source.remote!, ...state } });

  function renderList(initialFilter?: FilterQuery) {
    const element = (dataSource: EntityListDataSource) => (
      <AiaoRxProvider db={rx}>
        <EntityList
          dataSource={dataSource}
          initialFilter={initialFilter && JSON.stringify(initialFilter)}
          name='User'
          namespace='console'
          undoEnabled={false}
        />
      </AiaoRxProvider>
    );
    const ui = render(element(source));
    return { ...ui, publish: (next: EntityListDataSource) => ui.rerender(element(next)) };
  }
  const scrollToEnd = () =>
    act(() => getLastListTable().emit('scroll', { scrollDirection: 'vertical', dy: 10, scrollRatioY: 0.95 }));

  it('显示时按初始条件取一次；换条件、清除、刷新时再取，宿主发布新快照不会重取', () => {
    const { getByRole, getByTestId, publish } = renderList(ACTIVE);
    expect(remote.load.mock.calls).toEqual([[ACTIVE]]);
    publish(patch({ records: [] }, { loadingMore: true }));
    expect(remote.load).toHaveBeenCalledTimes(1);

    fireEvent.click(getByRole('button', { name: '刷新' }));
    expect(remote.load).toHaveBeenLastCalledWith(ACTIVE);
    fireEvent.click(getByTestId('clear-filter'));
    expect(remote.load).toHaveBeenLastCalledWith(EMPTY);
    expect(remote.load).toHaveBeenCalledTimes(3);
  });

  it('计数区分已加载与总数，首次加载中不显示；筛选后不把已取到的行数当成结果数', () => {
    const { container, getByTestId, publish } = renderList(ACTIVE);
    const count = getByTestId('entity-list-count');
    expect(count.getAttribute('role')).toBe('status');
    expect(count.textContent).toBe('已加载 2 条');
    expect(container.textContent).not.toContain('筛选结果');
    publish(patch({}, { hasMore: false }));
    expect(count.textContent).toBe('共 2 条');
    publish(patch({ loading: true, records: [] }));
    expect(count.textContent).toBe('');
  });

  it('触底取下一页，正在取或取完时不再取', () => {
    const { publish } = renderList();
    scrollToEnd();
    expect(remote.loadMore).toHaveBeenCalledTimes(1);
    publish(patch({}, { loadingMore: true }));
    scrollToEnd();
    publish(patch({}, { loadingMore: false, hasMore: false }));
    scrollToEnd();
    expect(remote.loadMore).toHaveBeenCalledTimes(1);
  });

  it('失败时说明原因并可重试：有行时续取，没有行时按当前条件从头取，且不显示成没有数据', () => {
    const { getByRole, getByTestId, queryByTestId, publish } = renderList(ACTIVE);
    publish(patch({ error: '服务没有响应' }));
    expect(getByTestId('entity-list-error').getAttribute('role')).toBe('alert');
    expect(getByTestId('entity-list-error').textContent).toContain('服务没有响应');
    fireEvent.click(getByRole('button', { name: '重试' }));
    expect(remote.loadMore).toHaveBeenCalledTimes(1);

    publish(patch({ records: [] }));
    expect(getByTestId('entity-empty-state').textContent).toBe('');
    expect(getByTestId('entity-list-count').textContent).toBe('');
    fireEvent.click(getByRole('button', { name: '重试' }));
    expect(remote.load).toHaveBeenCalledTimes(2);
    expect(remote.load).toHaveBeenLastCalledWith(ACTIVE);
    publish(patch({ error: undefined }));
    expect(queryByTestId('entity-list-error')).toBeNull();
  });

  it('完整投影也能刷新与重试：由宿主重取；没给刷新时只说明原因', () => {
    const { getByRole, getByTestId, queryByRole, publish } = renderList();
    const refresh = vi.fn();
    publish({ ...source, remote: undefined, refresh });
    fireEvent.click(getByRole('button', { name: '刷新' }));
    publish({ ...source, remote: undefined, refresh, error: '服务没有响应' });
    fireEvent.click(getByRole('button', { name: '重试' }));
    expect(refresh).toHaveBeenCalledTimes(2);
    publish({ ...source, remote: undefined, error: '服务没有响应' });
    expect(getByTestId('entity-list-error').textContent).toBe('服务没有响应');
    expect(queryByRole('button', { name: '刷新' })).toBeNull();
  });

  it('工具栏不给排序和分组；本机投影照旧', () => {
    const { container, publish } = renderList();
    const labels = () =>
      [...container.querySelectorAll('[data-slot="popover-trigger"]')].map(item => item.textContent?.trim());
    expect(labels()).toEqual(['字段配置', '筛选']);
    publish({ ...source, remote: undefined });
    expect(labels()).toEqual(['字段配置', '排序', '分组', '筛选']);
  });

  it('筛选用单独的字段，条件平铺', async () => {
    const { getByRole } = renderList(ACTIVE);
    fireEvent.click(getByRole('button', { name: /^筛选/ }));
    const panel = await within(document.body).findByRole('search');
    expect(panel.textContent).toContain('状态');
    expect(within(panel).queryByRole('button', { name: 'OR' })).toBeNull();
    expect(within(panel).getByRole('button', { name: '+ 条件' })).not.toBeNull();
  });

  it('续取新的行时列定义不重建', () => {
    const { publish } = renderList();
    const { columns } = getLastListTable();
    publish(patch({ records: [...source.records, { id: 'c', email: 'c@x' }] }, { loadingMore: true }));
    expect(getLastListTable().records).toHaveLength(3);
    expect(getLastListTable().columns).toBe(columns);
  });

  it('没有可以筛选的字段时不出筛选入口，其余工具照常（US-552）', () => {
    const { queryByRole, publish } = renderList();
    expect(queryByRole('button', { name: '筛选' })).not.toBeNull();
    publish(patch({ filterFields: [] }));
    expect(queryByRole('button', { name: '筛选' })).toBeNull();
    expect(queryByRole('button', { name: '刷新' })).not.toBeNull();
  });

  it('金额按各行币种显示并右对齐（US-552）', () => {
    const { publish } = renderList();
    publish(
      patch({
        fields: [{ name: 'amount', displayName: '金额', type: PropertyType.number }],
        records: [{ id: 'a', amount: 5, currency: 'JPY' }],
        formatters: { amount: (value, record) => `${record['currency']} ${value}` },
        align: { amount: 'right' }
      })
    );
    const column = getLastListTable().columns.find(item => item.field === 'amount')!;
    expect((column.fieldFormat as (record: unknown) => string)({ amount: 5, currency: 'JPY' })).toBe('JPY 5');
    expect(column).toMatchObject({ style: { textAlign: 'right' }, headerStyle: { textAlign: 'right' } });
  });

  it('打开详情返回 Promise 时，关闭后焦点回到原行；不返回时不动焦点', async () => {
    const closed = Promise.withResolvers<void>();
    const { container, publish } = renderList();
    const row = () => container.querySelector<HTMLElement>('[role="row"]')!;
    const other = document.body.appendChild(document.createElement('button'));
    const open = () => {
      row().focus();
      fireEvent.keyDown(row(), { key: 'Enter' });
      other.focus();
    };
    open();
    expect(source.view).toHaveBeenCalledExactlyOnceWith('a');
    await act(async () => undefined);
    expect(document.activeElement).toBe(other);

    publish(patch({ view: () => closed.promise }));
    open();
    await act(async () => undefined);
    expect(document.activeElement).toBe(other);
    await act(async () => closed.resolve());
    expect(document.activeElement).toBe(row());
    other.remove();
  });
});
