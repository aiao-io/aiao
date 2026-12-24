import { AiaoRx, PropertyType, SyncType } from '@aiao/rx';
import type { EntityListDataSource, EntityListRemote, FilterQuery } from '@aiao/rx-model';
import { flushPromises, type VueWrapper } from '@vue/test-utils';
import { afterEach, beforeEach, describe, expect, it, vi, type Mock } from 'vitest';
import EntityList from '../../entity-list/EntityList.vue';
import QueryTable from '../../entity-table/QueryTable.vue';
import QueryBuilder from '../../query-builder/query-builder/QueryBuilder.vue';
import type { FakeListTable } from '../testing/fake-vtable';
import { mountWithAiaoRx } from '../testing/mount-utils';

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
  let mounted: VueWrapper | undefined;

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
  afterEach(() => mounted?.unmount());

  const patch = (changes: Partial<EntityListDataSource>, state: Partial<EntityListRemote> = {}): EntityListDataSource =>
    (source = { ...source, ...changes, remote: { ...source.remote!, ...state } });

  async function renderList(initialFilter?: FilterQuery) {
    const { wrapper, child } = mountWithAiaoRx(EntityList, rx, {
      attachTo: document.body,
      props: {
        dataSource: source,
        initialFilter: initialFilter && JSON.stringify(initialFilter),
        name: 'User',
        namespace: 'console',
        undoEnabled: false
      }
    });
    mounted = wrapper;
    await flushPromises();
    return {
      wrapper,
      table: () => child.findComponent(QueryTable).vm.tableInstance as unknown as FakeListTable,
      publish: (dataSource: EntityListDataSource) => wrapper.setProps({ dataSource })
    };
  }
  const buttonOf = (wrapper: VueWrapper, name: string) =>
    wrapper.findAll('button').find(item => item.text() === name || item.attributes('aria-label') === name)!;
  const scrollToEnd = (table: FakeListTable) =>
    table.emit('scroll', { scrollDirection: 'vertical', dy: 10, scrollRatioY: 0.95 });

  it('显示时按初始条件取一次；换条件、清除、刷新时再取，宿主发布新快照不会重取', async () => {
    const { wrapper, publish } = await renderList(ACTIVE);
    expect(remote.load.mock.calls).toEqual([[ACTIVE]]);
    await publish(patch({ records: [] }, { loadingMore: true }));
    expect(remote.load).toHaveBeenCalledTimes(1);

    await buttonOf(wrapper, '刷新').trigger('click');
    expect(remote.load).toHaveBeenLastCalledWith(ACTIVE);
    await wrapper.get('[data-testid="clear-filter"]').trigger('click');
    expect(remote.load).toHaveBeenLastCalledWith(EMPTY);
    expect(remote.load).toHaveBeenCalledTimes(3);
  });

  it('计数区分已加载与总数，首次加载中不显示；筛选后不把已取到的行数当成结果数', async () => {
    const { wrapper, publish } = await renderList(ACTIVE);
    const count = () => wrapper.get('[data-testid="entity-list-count"]');
    expect(count().attributes('role')).toBe('status');
    expect(count().text()).toBe('已加载 2 条');
    expect(wrapper.text()).not.toContain('筛选结果');
    await publish(patch({}, { hasMore: false }));
    expect(count().text()).toBe('共 2 条');
    await publish(patch({ loading: true, records: [] }));
    expect(count().text()).toBe('');
  });

  it('触底取下一页，正在取或取完时不再取', async () => {
    const { table, publish } = await renderList();
    scrollToEnd(table());
    expect(remote.loadMore).toHaveBeenCalledTimes(1);
    await publish(patch({}, { loadingMore: true }));
    scrollToEnd(table());
    await publish(patch({}, { loadingMore: false, hasMore: false }));
    scrollToEnd(table());
    expect(remote.loadMore).toHaveBeenCalledTimes(1);
  });

  it('失败时说明原因并可重试：有行时续取，没有行时按当前条件从头取，且不显示成没有数据', async () => {
    const { wrapper, publish } = await renderList(ACTIVE);
    await publish(patch({ error: '服务没有响应' }));
    const alert = wrapper.get('[data-testid="entity-list-error"]');
    expect(alert.attributes('role')).toBe('alert');
    expect(alert.text()).toContain('服务没有响应');
    await buttonOf(wrapper, '重试').trigger('click');
    expect(remote.loadMore).toHaveBeenCalledTimes(1);

    await publish(patch({ records: [] }));
    expect(wrapper.get('[data-testid="entity-empty-state"]').text()).toBe('');
    expect(wrapper.get('[data-testid="entity-list-count"]').text()).toBe('');
    await buttonOf(wrapper, '重试').trigger('click');
    expect(remote.load).toHaveBeenCalledTimes(2);
    expect(remote.load).toHaveBeenLastCalledWith(ACTIVE);
    await publish(patch({ error: undefined }));
    expect(wrapper.find('[data-testid="entity-list-error"]').exists()).toBe(false);
  });

  it('完整投影也能刷新与重试：由宿主重取；没给刷新时只说明原因', async () => {
    const { wrapper, publish } = await renderList();
    const refresh = vi.fn();
    await publish({ ...source, remote: undefined, refresh });
    await buttonOf(wrapper, '刷新').trigger('click');
    await publish({ ...source, remote: undefined, refresh, error: '服务没有响应' });
    await buttonOf(wrapper, '重试').trigger('click');
    expect(refresh).toHaveBeenCalledTimes(2);
    await publish({ ...source, remote: undefined, error: '服务没有响应' });
    expect(wrapper.get('[data-testid="entity-list-error"]').text()).toBe('服务没有响应');
    expect(buttonOf(wrapper, '刷新')).toBeUndefined();
  });

  it('工具栏不给排序和分组；本机投影照旧', async () => {
    const { wrapper, publish } = await renderList();
    const labels = () => wrapper.findAll('[data-slot="popover-trigger"]').map(item => item.text());
    expect(labels()).toEqual(['字段配置', '筛选']);
    await publish({ ...source, remote: undefined });
    expect(labels()).toEqual(['字段配置', '排序', '分组', '筛选']);
  });

  it('筛选用单独的字段，条件平铺', async () => {
    const { wrapper } = await renderList();
    await buttonOf(wrapper, '筛选').trigger('click');
    await flushPromises();
    const builder = wrapper.findComponent(QueryBuilder);
    expect(builder.props('fields')?.map(field => field.name)).toEqual(['status']);
    expect(builder.props('flat')).toBe(true);
  });

  it('续取新的行时列定义不重建', async () => {
    const { table, publish } = await renderList();
    const { columns } = table();
    await publish(patch({ records: [...source.records, { id: 'c', email: 'c@x' }] }, { loadingMore: true }));
    expect(table().records).toHaveLength(3);
    expect(table().columns).toBe(columns);
  });

  it('没有可以筛选的字段时不出筛选入口，其余工具照常（US-552）', async () => {
    const { wrapper, publish } = await renderList();
    expect(buttonOf(wrapper, '筛选')).toBeDefined();
    await publish(patch({ filterFields: [] }));
    expect(buttonOf(wrapper, '筛选')).toBeUndefined();
    expect(buttonOf(wrapper, '刷新')).toBeDefined();
  });

  it('金额按各行币种显示并右对齐（US-552）', async () => {
    const { table, publish } = await renderList();
    await publish(
      patch({
        fields: [{ name: 'amount', displayName: '金额', type: PropertyType.number }],
        records: [{ id: 'a', amount: 5, currency: 'JPY' }],
        formatters: { amount: (value, record) => `${record['currency']} ${value}` },
        align: { amount: 'right' }
      })
    );
    const column = table().columns.find(item => item.field === 'amount')!;
    expect((column.fieldFormat as (record: unknown) => string)({ amount: 5, currency: 'JPY' })).toBe('JPY 5');
    expect(column).toMatchObject({ style: { textAlign: 'right' }, headerStyle: { textAlign: 'right' } });
  });

  it('打开详情返回 Promise 时，关闭后焦点回到原行；不返回时不动焦点', async () => {
    const closed = Promise.withResolvers<void>();
    const { wrapper, publish } = await renderList();
    const row = wrapper.get<HTMLElement>('[role="row"]');
    const other = document.body.appendChild(document.createElement('button'));
    const open = async () => {
      row.element.focus();
      await row.trigger('keydown', { key: 'Enter' });
      other.focus();
      await flushPromises();
    };
    await open();
    expect(source.view).toHaveBeenCalledExactlyOnceWith('a');
    expect(document.activeElement).toBe(other);

    await publish(patch({ view: () => closed.promise }));
    await open();
    expect(document.activeElement).toBe(other);
    closed.resolve();
    await flushPromises();
    expect(document.activeElement).toBe(row.element);
    other.remove();
  });
});
