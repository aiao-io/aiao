import { AiaoRx, PropertyType, SyncType } from '@aiao/rx';
import { I18n } from '@aiao/rx-i18n';
import { provideI18n } from '@aiao/rx-i18n-vue';
import {
  modelEnMessages,
  modelMessages,
  type EntityListDataSource,
  type EntityListRemote,
  type FilterQuery
} from '@aiao/rx-model';
import { flushPromises, type VueWrapper } from '@vue/test-utils';
import { afterEach, beforeEach, describe, expect, it, vi, type Mock } from 'vitest';
import { createVNode, defineComponent, h, type Component } from 'vue';
import EntityList from '../../entity-list/EntityList.vue';
import QueryTable from '../../entity-table/QueryTable.vue';
import QueryBuilder from '../../query-builder/query-builder/QueryBuilder.vue';
import type { FakeListTable } from '../testing/fake-vtable';
import { mountWithAiaoRx } from '../testing/mount-utils';

vi.mock('@visactor/vtable', () => import('../testing/fake-vtable'));
vi.mock('@visactor/vtable-editors', () => import('../testing/fake-vtable-editors'));

const EMPTY: FilterQuery = { combinator: 'and', rules: [] };
const ACTIVE: FilterQuery = { combinator: 'and', rules: [{ field: 'status', operator: '=', value: 'active' }] };
const LOCKED: FilterQuery = { combinator: 'and', rules: [{ field: 'status', operator: '=', value: 'locked' }] };

/** 编译后的模板（补丁标记 8）按书写顺序逐个更新入参：`:initial-filter` 在前、`:name` 在后。`h()` 不走这条路径。 */
const InitialFilterBeforeName = defineComponent({
  inheritAttrs: false,
  setup: (_props, { attrs }) => {
    const ordered = ['dataSource', 'initialFilter', 'name'];
    return () => createVNode(EntityList, attrs, null, 8, ordered);
  }
});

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

  async function renderList(
    initialFilter?: FilterQuery,
    inputs: Record<string, unknown> = {},
    component: Component = EntityList
  ) {
    const { wrapper, child } = mountWithAiaoRx(component, rx, {
      attachTo: document.body,
      props: {
        dataSource: source,
        initialFilter: initialFilter && JSON.stringify(initialFilter),
        name: 'User',
        namespace: 'console',
        undoEnabled: false,
        ...inputs
      }
    });
    mounted = wrapper;
    await flushPromises();
    return {
      wrapper,
      table: () => child.findComponent(QueryTable).vm.tableInstance as unknown as FakeListTable,
      publish: async (dataSource: EntityListDataSource, changes: Record<string, unknown> = {}) => {
        await wrapper.setProps({ dataSource, ...changes });
        await flushPromises();
      }
    };
  }
  const buttonOf = (wrapper: VueWrapper, name: string) =>
    wrapper.findAll('button').find(item => item.text() === name || item.attributes('aria-label') === name)!;
  /** 弹层里的按钮渲染在 body 下。 */
  const inBody = (name: string) =>
    [...document.querySelectorAll('button')].find(
      item => item.textContent?.trim() === name || item.getAttribute('aria-label') === name
    )!;
  const openFilter = async (wrapper: VueWrapper) => {
    await wrapper
      .findAll('button')
      .find(item => item.text().startsWith('筛选'))!
      .trigger('click');
    await flushPromises();
  };
  const hintOf = () => document.querySelector('[data-rx-filter-hint]')?.textContent;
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

  it('首页还在取时键盘到底不续取，取到之后可以', async () => {
    const { wrapper, publish } = await renderList();
    const row = () => wrapper.get('[role="row"]');
    await publish(patch({ loading: true }));
    await row().trigger('keydown', { key: 'End' });
    await row().trigger('keydown', { key: 'ArrowDown' });
    expect(remote.loadMore).not.toHaveBeenCalled();
    await publish(patch({ loading: false }));
    await row().trigger('keydown', { key: 'ArrowDown' });
    expect(remote.loadMore).toHaveBeenCalledTimes(1);
  });

  it('还有下一页时计数旁有「加载更多」按钮：取数中停用但留住焦点，出错或取完后不显示', async () => {
    const { wrapper, publish } = await renderList();
    const button = () => wrapper.get<HTMLButtonElement>('button[data-testid="entity-list-load-more"]');
    const exists = () => wrapper.find('[data-testid="entity-list-load-more"]').exists();
    expect(button().attributes('type')).toBe('button');
    expect(button().text()).toBe('加载更多');
    button().element.focus();
    await button().trigger('click');
    expect(remote.loadMore).toHaveBeenCalledTimes(1);
    await publish(patch({}, { loadingMore: true }));
    expect(button().attributes('aria-disabled')).toBe('true');
    expect(document.activeElement).toBe(button().element);
    await publish(patch({ loading: true }, { loadingMore: false }));
    expect(button().attributes('aria-disabled')).toBe('true');
    button().element.click();
    expect(remote.loadMore).toHaveBeenCalledTimes(1);
    await publish(patch({ loading: false }));
    expect(button().attributes('aria-disabled')).toBeUndefined();
    await publish(patch({ error: '服务没有响应' }));
    expect(exists()).toBe(false);
    await publish(patch({ error: undefined }, { hasMore: false }));
    expect(exists()).toBe(false);
  });

  it('「加载更多」取完后把按钮上的焦点交给表格的当前行，取数失败时交给「重试」', async () => {
    const { wrapper, publish } = await renderList();
    const row = () => wrapper.get<HTMLElement>('[role="row"]').element;
    const press = async () => {
      const button = wrapper.get<HTMLElement>('[data-testid="entity-list-load-more"]');
      button.element.focus();
      await button.trigger('click');
      await publish(patch({}, { loadingMore: true }));
    };
    await press();
    await publish(patch({ error: '服务没有响应' }, { loadingMore: false }));
    expect(document.activeElement).toBe(buttonOf(wrapper, '重试').element);

    await publish(patch({ error: undefined }));
    await press();
    await publish(
      patch({ records: [...source.records, { id: 'c', email: 'c@x' }] }, { loadingMore: false, hasMore: false })
    );
    expect(document.activeElement).toBe(row());
    expect(row().dataset['recordId']).toBe('a');
  });

  it('首页是空的，「加载更多」取完仍没有行时焦点交给列表本身，取到行时交给第一行', async () => {
    const { wrapper, publish } = await renderList();
    const focusLoadMore = () => wrapper.get<HTMLElement>('[data-testid="entity-list-load-more"]').element.focus();
    await publish(patch({ records: [] }));
    focusLoadMore();
    await publish(patch({}, { hasMore: false }));
    expect(document.activeElement).toBe(wrapper.get('[data-testid="entity-row-nav"]').element);

    await publish(patch({}, { hasMore: true }));
    focusLoadMore();
    await publish(patch({ records: [{ id: 'c', email: 'c@x' }] }, { hasMore: false }));
    expect(document.activeElement).toBe(wrapper.get('[role="row"]').element);
  });

  it('「加载更多」移除时焦点不在它上面就不动焦点', async () => {
    const { wrapper, publish } = await renderList();
    wrapper.get<HTMLElement>('[data-testid="entity-list-load-more"]').element.focus();
    const refresh = buttonOf(wrapper, '刷新').element;
    refresh.focus();
    await publish(patch({ error: '服务没有响应' }));
    expect(document.activeElement).toBe(refresh);
    await publish(patch({ error: undefined }));
    refresh.blur();
    await publish(patch({}, { hasMore: false }));
    expect(document.activeElement).toBe(document.body);
  });

  it('一行都没有但还有下一页时不说「暂无数据」，取完才说', async () => {
    const { wrapper, publish } = await renderList();
    await publish(patch({ records: [] }));
    expect(wrapper.get('[data-testid="entity-list-count"]').text()).toBe('已加载 0 条');
    expect(wrapper.get('[data-testid="entity-empty-state"]').text()).toBe('');
    expect(wrapper.find('[aria-label="暂无数据"]').exists()).toBe(false);
    await publish(patch({}, { hasMore: false }));
    expect(wrapper.get('[data-testid="entity-empty-state"]').text()).toContain('暂无数据');
  });

  it('失败时说明原因；没有行时不显示成没有数据，重试按当前条件从头取', async () => {
    const { wrapper, publish } = await renderList(ACTIVE);
    await publish(patch({ error: '服务没有响应', records: [] }));
    const alert = wrapper.get('[data-testid="entity-list-error"]');
    expect(alert.attributes('role')).toBe('alert');
    expect(alert.text()).toContain('服务没有响应');
    expect(wrapper.get('[data-testid="entity-empty-state"]').text()).toBe('');
    expect(wrapper.get('[data-testid="entity-list-count"]').text()).toBe('');
    await buttonOf(wrapper, '重试').trigger('click');
    expect(remote.load.mock.calls).toEqual([[ACTIVE], [ACTIVE]]);
    await publish(patch({ error: undefined }));
    expect(wrapper.find('[data-testid="entity-list-error"]').exists()).toBe(false);
  });

  it('续取失败时重试接着取下一页', async () => {
    const { wrapper, table, publish } = await renderList(ACTIVE);
    scrollToEnd(table());
    await publish(patch({ error: '服务没有响应' }));
    await buttonOf(wrapper, '重试').trigger('click');
    expect(remote.loadMore).toHaveBeenCalledTimes(2);
    expect(remote.load).toHaveBeenCalledTimes(1);
  });

  it('刷新失败而旧行还在时重试从头取，已经取完也一样', async () => {
    const { wrapper, table, publish } = await renderList(ACTIVE);
    scrollToEnd(table());
    await publish(patch({}, { hasMore: false }));
    await buttonOf(wrapper, '刷新').trigger('click');
    await publish(patch({ error: '服务没有响应' }));
    await buttonOf(wrapper, '重试').trigger('click');
    expect(remote.load.mock.calls).toEqual([[ACTIVE], [ACTIVE], [ACTIVE]]);
    expect(remote.loadMore).toHaveBeenCalledTimes(1);
  });

  it('换条件失败而旧行还在时重试按新条件从头取', async () => {
    const { wrapper, table, publish } = await renderList(ACTIVE);
    scrollToEnd(table());
    await wrapper.get('[data-testid="clear-filter"]').trigger('click');
    await publish(patch({ error: '服务没有响应' }));
    await buttonOf(wrapper, '重试').trigger('click');
    expect(remote.load.mock.calls).toEqual([[ACTIVE], [EMPTY], [EMPTY]]);
    expect(remote.loadMore).toHaveBeenCalledTimes(1);
  });

  it('换条件失败后触底不续取，重试按新条件从头取', async () => {
    const { wrapper, table, publish } = await renderList(ACTIVE);
    await wrapper.get('[data-testid="clear-filter"]').trigger('click');
    await publish(patch({ loading: true }));
    await publish(patch({ loading: false, error: '服务没有响应' }));
    scrollToEnd(table());
    const row = wrapper.get('[role="row"]');
    await row.trigger('keydown', { key: 'End' });
    await row.trigger('keydown', { key: 'ArrowDown' });
    expect(remote.loadMore).not.toHaveBeenCalled();
    await buttonOf(wrapper, '重试').trigger('click');
    expect(remote.load.mock.calls).toEqual([[ACTIVE], [EMPTY], [EMPTY]]);
    expect(remote.loadMore).not.toHaveBeenCalled();
    await publish(patch({ error: undefined }));
    scrollToEnd(table());
    expect(remote.loadMore).toHaveBeenCalledTimes(1);
  });

  it('同时换实体与初始条件时按新条件取数', async () => {
    const next = { name: 'Login', initialFilter: JSON.stringify(LOCKED) };
    for (const component of [EntityList, InitialFilterBeforeName]) {
      const switched = await renderList(ACTIVE, {}, component);
      await switched.publish(patch({ displayName: '登录记录' }), next);
      expect(remote.load.mock.calls).toEqual([[ACTIVE], [LOCKED]]);
      switched.wrapper.unmount();
      remote.load.mockClear();
      // 换过去才成为服务端数据源：同样只取一次，不会先拿旧条件取
      const local = await renderList(ACTIVE, { dataSource: { ...source, remote: undefined } }, component);
      await local.publish(source, next);
      expect(remote.load.mock.calls).toEqual([[LOCKED]]);
      local.wrapper.unmount();
      remote.load.mockClear();
    }
  });

  it('换实体而初始条件没变时仍按初始条件取，每次换只取一次', async () => {
    const { wrapper, publish } = await renderList(ACTIVE);
    await wrapper.get('[data-testid="clear-filter"]').trigger('click');
    remote.load.mockClear();
    await publish(patch({ displayName: '登录记录' }), { name: 'Login' });
    expect(remote.load.mock.calls).toEqual([[ACTIVE]]);
    await publish(patch({ displayName: '用户' }), { name: 'User' });
    expect(remote.load.mock.calls).toEqual([[ACTIVE], [ACTIVE]]);
  });

  it('交给宿主的条件是普通对象，可以用 structuredClone 复制', async () => {
    const copies: FilterQuery[] = [];
    remote.load.mockImplementation(query => copies.push(structuredClone(query)));
    const { wrapper } = await renderList(ACTIVE);
    expect(copies).toEqual([ACTIVE]);
    await openFilter(wrapper);
    inBody('确定').click();
    await flushPromises();
    expect(copies).toEqual([ACTIVE, ACTIVE]);
  });

  it('同时给固定条件时抛错，一次都不取', async () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => undefined);
    await expect(renderList(undefined, { fixedQuery: ACTIVE })).rejects.toThrow(/fixedQuery/);
    expect(remote.load).not.toHaveBeenCalled();
    warn.mockRestore();
    await renderList(undefined, { fixedQuery: EMPTY });
    expect(remote.load).toHaveBeenCalledTimes(1);
  });

  it.each([
    ['「或」', { combinator: 'or', rules: [...ACTIVE.rules, ...LOCKED.rules] }, '「且」'],
    ['分组', { combinator: 'and', rules: [ACTIVE] }, '分组'],
    ['重复的条件', { combinator: 'and', rules: [...ACTIVE.rules, ...LOCKED.rules] }, '「状态」'],
    ['没有的字段', { combinator: 'and', rules: [{ field: 'email', operator: '=', value: 'a@x' }] }, '"email" 不存在'],
    [
      '不允许的操作符',
      { combinator: 'and', rules: [{ field: 'status', operator: '!=', value: 'active' }] },
      '不支持字段 "status"'
    ]
  ])('初始条件带%s而数据源只收平铺条件时不取数并说明原因，清除后取数', async (_name, query, reason) => {
    patch({ loading: true, records: [] });
    const { wrapper, table } = await renderList(query as FilterQuery);
    expect(wrapper.get('[data-testid="entity-list-error"]').text()).toContain(reason);
    expect(wrapper.find('.loading-spinner').exists()).toBe(false);
    expect(buttonOf(wrapper, '重试')).toBeUndefined();
    expect(buttonOf(wrapper, '刷新')).toBeUndefined();
    expect(wrapper.find('[data-testid="entity-list-load-more"]').exists()).toBe(false);
    scrollToEnd(table());
    expect(remote.load).not.toHaveBeenCalled();
    expect(remote.loadMore).not.toHaveBeenCalled();
    await wrapper.get('[data-testid="clear-filter"]').trigger('click');
    expect(wrapper.find('[data-testid="entity-list-error"]').exists()).toBe(false);
    expect(remote.load.mock.calls).toEqual([[EMPTY]]);
  });

  it('条件用到的字段晚到时先不取数并说明原因，到了以后按当前条件取一次', async () => {
    const { filterFields } = source;
    patch({ filterFields: [], records: [] }, { hasMore: false });
    const { wrapper, publish } = await renderList(ACTIVE);
    expect(wrapper.get('[data-testid="entity-list-error"]').text()).toContain('"status" 不存在');
    expect(remote.load).not.toHaveBeenCalled();
    await publish(patch({ filterFields }));
    expect(wrapper.find('[data-testid="entity-list-error"]').exists()).toBe(false);
    expect(remote.load.mock.calls).toEqual([[ACTIVE]]);
    await publish(patch({ loading: true }));
    await publish(patch({ loading: false, records: [{ id: 'c', email: 'c@x' }] }));
    expect(remote.load).toHaveBeenCalledTimes(1);
  });

  it('初始条件带「或」时打开筛选不能确定并说明原因，清空后可以', async () => {
    const { wrapper } = await renderList({ combinator: 'or', rules: [...ACTIVE.rules, ...LOCKED.rules] });
    await openFilter(wrapper);
    expect(inBody('确定').disabled).toBe(true);
    expect(hintOf()).toContain('条件之间只能用「且」连接');
    inBody('清空所有查询条件').click();
    await flushPromises();
    expect(inBody('确定').disabled).toBe(false);
    expect(hintOf()).toBeUndefined();
    inBody('确定').click();
    await flushPromises();
    expect(remote.load.mock.calls).toEqual([[EMPTY]]);
  });

  it('初始条件只有一项时用「或」也照常取数，打开筛选可以确定', async () => {
    const query: FilterQuery = { ...ACTIVE, combinator: 'or' };
    const { wrapper } = await renderList(query);
    expect(wrapper.find('[data-testid="entity-list-error"]').exists()).toBe(false);
    expect(remote.load.mock.calls).toEqual([[query]]);
    await openFilter(wrapper);
    expect(inBody('确定').disabled).toBe(false);
    expect(hintOf()).toBeUndefined();
  });

  it.each([
    [
      '没填完整',
      { combinator: 'and', rules: [{ field: 'status', operator: '=', value: '' }] },
      '还有 1 处',
      '1 incomplete'
    ],
    ['带「或」', { combinator: 'or', rules: [...ACTIVE.rules, ...LOCKED.rules] }, '只能用「且」', 'joined with AND']
  ])('条件%s时切换语言，筛选弹层里的说明立即换成新语言', async (_name, query, chinese, english) => {
    const runtime = new I18n({
      locale: 'zh-Hans',
      catalogs: [...modelMessages, { locale: 'en', namespace: 'rx-model', messages: modelEnMessages }]
    });
    const Localized = defineComponent({
      inheritAttrs: false,
      setup: (_props, { attrs }) => {
        provideI18n(runtime);
        return () => h(EntityList, attrs as never);
      }
    });
    const { wrapper } = await renderList(query as FilterQuery, {}, Localized);
    await openFilter(wrapper);
    expect(hintOf()).toContain(chinese);
    await runtime.setLocale('en');
    await flushPromises();
    expect(hintOf()).toContain(english);
    wrapper.unmount();
    runtime.destroy();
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

  it('没给筛选字段时照旧用公开的字段（US-552）', async () => {
    const { wrapper, publish } = await renderList();
    await publish(patch({ filterFields: undefined }));
    await buttonOf(wrapper, '筛选').trigger('click');
    await flushPromises();
    const builder = wrapper.findComponent(QueryBuilder);
    expect(builder.props('fields')?.map(field => field.name)).toEqual(['email']);
  });

  it('筛选弹层开着时字段变空就关掉，字段再出现也不自己弹开（US-552）', async () => {
    const { filterFields } = source;
    const { wrapper, publish } = await renderList();
    await buttonOf(wrapper, '筛选').trigger('click');
    await flushPromises();
    expect(wrapper.findComponent(QueryBuilder).exists()).toBe(true);
    await publish(patch({ filterFields: [] }));
    await flushPromises();
    expect(wrapper.findComponent(QueryBuilder).exists()).toBe(false);
    await publish(patch({ filterFields }));
    await flushPromises();
    expect(buttonOf(wrapper, '筛选')).toBeDefined();
    expect(wrapper.findComponent(QueryBuilder).exists()).toBe(false);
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
    const { columns, records } = table();
    const column = columns.find(item => item.field === 'amount')!;
    expect((column.fieldFormat as (record: unknown) => string)(records[0])).toBe('JPY 5');
    expect(column).toMatchObject({ style: { textAlign: 'right' }, headerStyle: { textAlign: 'right' } });
  });

  it('操作列在运行时消失或出现时，右侧冻结列数跟着更新', async () => {
    const { table, publish } = await renderList();
    const current = table();
    expect(current.options['rightFrozenColCount']).toBe(1);
    const { view } = source;
    await publish(patch({ view: undefined }));
    expect(current.options['rightFrozenColCount']).toBe(0);
    await publish(patch({ view }));
    expect(current.options['rightFrozenColCount']).toBe(1);
    expect(table()).toBe(current);
  });

  it('换实体时重建表格', async () => {
    const { table, publish } = await renderList();
    const current = table();
    await publish(patch({ view: undefined }), { name: 'Login' });
    expect(table()).not.toBe(current);
    expect(table().options['rightFrozenColCount']).toBe(0);
  });

  it('打开详情返回 Promise 时，关闭后焦点回到原行；返回别的或不返回时不动焦点', async () => {
    const closed = Promise.withResolvers<void>();
    const { wrapper, publish } = await renderList();
    const row = () => wrapper.get<HTMLElement>('[role="row"]');
    const other = document.body.appendChild(document.createElement('button'));
    const open = async () => {
      row().element.focus();
      // 不等它完成：焦点先离开原行，之后被拿回去才看得出来
      void row().trigger('keydown', { key: 'Enter' });
      other.focus();
      await flushPromises();
    };
    await open();
    expect(source.view).toHaveBeenCalledExactlyOnceWith('a');
    expect(document.activeElement).toBe(other);

    await publish(patch({ view: id => id }));
    await open();
    expect(document.activeElement).toBe(other);

    await publish(patch({ view: () => closed.promise }));
    await open();
    expect(document.activeElement).toBe(other);
    closed.resolve();
    await flushPromises();
    expect(document.activeElement).toBe(row().element);
    other.remove();
  });
});
