import { AiaoRx, PropertyType, SyncType } from '@aiao/rx';
import { I18n } from '@aiao/rx-i18n';
import { I18nProvider } from '@aiao/rx-i18n-react';
import {
  modelEnMessages,
  modelMessages,
  type EntityListDataSource,
  type EntityListRemote,
  type FilterQuery
} from '@aiao/rx-model';
import { AiaoRxProvider } from '@aiao/rx-react';
import { act, cleanup, fireEvent, render, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi, type Mock } from 'vitest';
import { EntityList, type EntityListProps } from '../../entity-list/entity-list';
import { getLastListTable } from '../testing/fake-vtable';

vi.mock('@visactor/vtable', () => import('../testing/fake-vtable'));
vi.mock('@visactor/vtable-editors', () => import('../testing/fake-vtable-editors'));

const EMPTY: FilterQuery = { combinator: 'and', rules: [] };
const ACTIVE: FilterQuery = { combinator: 'and', rules: [{ field: 'status', operator: '=', value: 'active' }] };
const LOCKED: FilterQuery = { combinator: 'and', rules: [{ field: 'status', operator: '=', value: 'locked' }] };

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

  function renderList(initialFilter?: FilterQuery, inputs: Partial<EntityListProps> = {}) {
    const element = (dataSource: EntityListDataSource, changes: Partial<EntityListProps> = {}) => (
      <AiaoRxProvider db={rx}>
        <EntityList
          dataSource={dataSource}
          initialFilter={initialFilter && JSON.stringify(initialFilter)}
          name='User'
          namespace='console'
          undoEnabled={false}
          {...inputs}
          {...changes}
        />
      </AiaoRxProvider>
    );
    const ui = render(element(source));
    return {
      ...ui,
      publish: (next: EntityListDataSource, changes?: Partial<EntityListProps>) => ui.rerender(element(next, changes))
    };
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

  it('首页还在取时键盘到底不续取，取到之后可以', () => {
    const { container, publish } = renderList();
    const row = () => container.querySelector<HTMLElement>('[role="row"]')!;
    publish(patch({ loading: true }));
    fireEvent.keyDown(row(), { key: 'End' });
    fireEvent.keyDown(row(), { key: 'ArrowDown' });
    expect(remote.loadMore).not.toHaveBeenCalled();
    publish(patch({ loading: false }));
    fireEvent.keyDown(row(), { key: 'ArrowDown' });
    expect(remote.loadMore).toHaveBeenCalledTimes(1);
  });

  it('还有下一页时计数旁有「加载更多」按钮：取数中停用但留住焦点，出错或取完后不显示', () => {
    const { getByTestId, queryByTestId, publish } = renderList();
    const button = () => getByTestId('entity-list-load-more');
    expect(button().tagName).toBe('BUTTON');
    expect(button().textContent).toBe('加载更多');
    button().focus();
    fireEvent.click(button());
    expect(remote.loadMore).toHaveBeenCalledTimes(1);
    publish(patch({}, { loadingMore: true }));
    expect(button().getAttribute('aria-disabled')).toBe('true');
    expect(document.activeElement).toBe(button());
    publish(patch({ loading: true }, { loadingMore: false }));
    expect(button().getAttribute('aria-disabled')).toBe('true');
    fireEvent.click(button());
    expect(remote.loadMore).toHaveBeenCalledTimes(1);
    publish(patch({ loading: false }));
    expect(button().getAttribute('aria-disabled')).toBeNull();
    publish(patch({ error: '服务没有响应' }));
    expect(queryByTestId('entity-list-load-more')).toBeNull();
    publish(patch({ error: undefined }, { hasMore: false }));
    expect(queryByTestId('entity-list-load-more')).toBeNull();
  });

  it('「加载更多」取完后把按钮上的焦点交给表格的当前行，取数失败时交给「重试」', () => {
    const { container, getByRole, getByTestId, publish } = renderList();
    const row = () => container.querySelector<HTMLElement>('[role="row"]')!;
    const press = () => {
      getByTestId('entity-list-load-more').focus();
      fireEvent.click(getByTestId('entity-list-load-more'));
      publish(patch({}, { loadingMore: true }));
    };
    press();
    publish(patch({ error: '服务没有响应' }, { loadingMore: false }));
    expect(document.activeElement).toBe(getByRole('button', { name: '重试' }));

    publish(patch({ error: undefined }));
    press();
    publish(patch({ records: [...source.records, { id: 'c', email: 'c@x' }] }, { loadingMore: false, hasMore: false }));
    expect(document.activeElement).toBe(row());
    expect(row().dataset['recordId']).toBe('a');
  });

  it('首页是空的，「加载更多」取完仍没有行时焦点交给列表本身，取到行时交给第一行', () => {
    const { container, getByTestId, publish } = renderList();
    publish(patch({ records: [] }));
    getByTestId('entity-list-load-more').focus();
    publish(patch({}, { hasMore: false }));
    expect(document.activeElement).toBe(getByTestId('entity-row-nav'));

    publish(patch({}, { hasMore: true }));
    getByTestId('entity-list-load-more').focus();
    publish(patch({ records: [{ id: 'c', email: 'c@x' }] }, { hasMore: false }));
    expect(document.activeElement).toBe(container.querySelector('[role="row"]'));
  });

  it('「加载更多」移除时焦点不在它上面就不动焦点', () => {
    const { getByRole, getByTestId, publish } = renderList();
    getByTestId('entity-list-load-more').focus();
    const refresh = getByRole('button', { name: '刷新' });
    refresh.focus();
    publish(patch({ error: '服务没有响应' }));
    expect(document.activeElement).toBe(refresh);
    publish(patch({ error: undefined }));
    refresh.blur();
    publish(patch({}, { hasMore: false }));
    expect(document.activeElement).toBe(document.body);
  });

  it('一行都没有但还有下一页时不说「暂无数据」，取完才说', () => {
    const { container, getByTestId, publish } = renderList();
    publish(patch({ records: [] }));
    expect(getByTestId('entity-list-count').textContent).toBe('已加载 0 条');
    expect(getByTestId('entity-empty-state').textContent).toBe('');
    expect(container.querySelector('[aria-label="暂无数据"]')).toBeNull();
    publish(patch({}, { hasMore: false }));
    expect(getByTestId('entity-empty-state').textContent).toContain('暂无数据');
  });

  it('失败时说明原因；没有行时不显示成没有数据，重试按当前条件从头取', () => {
    const { getByRole, getByTestId, queryByTestId, publish } = renderList(ACTIVE);
    publish(patch({ error: '服务没有响应', records: [] }));
    expect(getByTestId('entity-list-error').getAttribute('role')).toBe('alert');
    expect(getByTestId('entity-list-error').textContent).toContain('服务没有响应');
    expect(getByTestId('entity-empty-state').textContent).toBe('');
    expect(getByTestId('entity-list-count').textContent).toBe('');
    fireEvent.click(getByRole('button', { name: '重试' }));
    expect(remote.load.mock.calls).toEqual([[ACTIVE], [ACTIVE]]);
    publish(patch({ error: undefined }));
    expect(queryByTestId('entity-list-error')).toBeNull();
  });

  it('续取失败时重试接着取下一页', () => {
    const { getByRole, publish } = renderList(ACTIVE);
    scrollToEnd();
    publish(patch({ error: '服务没有响应' }));
    fireEvent.click(getByRole('button', { name: '重试' }));
    expect(remote.loadMore).toHaveBeenCalledTimes(2);
    expect(remote.load).toHaveBeenCalledTimes(1);
  });

  it('刷新失败而旧行还在时重试从头取，已经取完也一样', () => {
    const { getByRole, publish } = renderList(ACTIVE);
    scrollToEnd();
    publish(patch({}, { hasMore: false }));
    fireEvent.click(getByRole('button', { name: '刷新' }));
    publish(patch({ error: '服务没有响应' }));
    fireEvent.click(getByRole('button', { name: '重试' }));
    expect(remote.load.mock.calls).toEqual([[ACTIVE], [ACTIVE], [ACTIVE]]);
    expect(remote.loadMore).toHaveBeenCalledTimes(1);
  });

  it('换条件失败而旧行还在时重试按新条件从头取', () => {
    const { getByRole, getByTestId, publish } = renderList(ACTIVE);
    scrollToEnd();
    fireEvent.click(getByTestId('clear-filter'));
    publish(patch({ error: '服务没有响应' }));
    fireEvent.click(getByRole('button', { name: '重试' }));
    expect(remote.load.mock.calls).toEqual([[ACTIVE], [EMPTY], [EMPTY]]);
    expect(remote.loadMore).toHaveBeenCalledTimes(1);
  });

  it('换条件失败后触底不续取，重试按新条件从头取', () => {
    const { container, getByRole, getByTestId, publish } = renderList(ACTIVE);
    fireEvent.click(getByTestId('clear-filter'));
    publish(patch({ loading: true }));
    publish(patch({ loading: false, error: '服务没有响应' }));
    scrollToEnd();
    const row = container.querySelector<HTMLElement>('[role="row"]')!;
    fireEvent.keyDown(row, { key: 'End' });
    fireEvent.keyDown(row, { key: 'ArrowDown' });
    expect(remote.loadMore).not.toHaveBeenCalled();
    fireEvent.click(getByRole('button', { name: '重试' }));
    expect(remote.load.mock.calls).toEqual([[ACTIVE], [EMPTY], [EMPTY]]);
    expect(remote.loadMore).not.toHaveBeenCalled();
    publish(patch({ error: undefined }));
    scrollToEnd();
    expect(remote.loadMore).toHaveBeenCalledTimes(1);
  });

  it('同时换实体与初始条件时按新条件取数', () => {
    const { publish } = renderList(ACTIVE);
    publish(patch({ displayName: '登录记录' }), { name: 'Login', initialFilter: JSON.stringify(LOCKED) });
    expect(remote.load.mock.calls).toEqual([[ACTIVE], [LOCKED]]);
  });

  it('换实体而初始条件没变时仍按初始条件取，每次换只取一次', () => {
    const { getByTestId, publish } = renderList(ACTIVE);
    fireEvent.click(getByTestId('clear-filter'));
    remote.load.mockClear();
    publish(patch({ displayName: '登录记录' }), { name: 'Login' });
    expect(remote.load.mock.calls).toEqual([[ACTIVE]]);
    publish(patch({ displayName: '用户' }), { name: 'User' });
    expect(remote.load.mock.calls).toEqual([[ACTIVE], [ACTIVE]]);
  });

  it('交给宿主的条件是普通对象，可以用 structuredClone 复制', async () => {
    const copies: FilterQuery[] = [];
    remote.load.mockImplementation(query => copies.push(structuredClone(query)));
    const { getByRole } = renderList(ACTIVE);
    expect(copies).toEqual([ACTIVE]);
    fireEvent.click(getByRole('button', { name: /^筛选/ }));
    await within(document.body).findByRole('search');
    fireEvent.click(within(document.body).getByRole('button', { name: '确定' }));
    expect(copies).toEqual([ACTIVE, ACTIVE]);
  });

  it('同时给固定条件时抛错，一次都不取', () => {
    const report = vi.spyOn(console, 'error').mockImplementation(() => undefined);
    expect(() => renderList(undefined, { fixedQuery: ACTIVE })).toThrow(/fixedQuery/);
    expect(remote.load).not.toHaveBeenCalled();
    report.mockRestore();
    renderList(undefined, { fixedQuery: EMPTY });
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
  ])('初始条件带%s而数据源只收平铺条件时不取数并说明原因，清除后取数', (_name, query, reason) => {
    patch({ loading: true, records: [] });
    const { container, getByTestId, queryByRole, queryByTestId } = renderList(query as FilterQuery);
    expect(getByTestId('entity-list-error').textContent).toContain(reason);
    expect(container.querySelector('.loading-spinner')).toBeNull();
    expect(queryByRole('button', { name: '重试' })).toBeNull();
    expect(queryByRole('button', { name: '刷新' })).toBeNull();
    expect(queryByTestId('entity-list-load-more')).toBeNull();
    scrollToEnd();
    expect(remote.load).not.toHaveBeenCalled();
    expect(remote.loadMore).not.toHaveBeenCalled();
    fireEvent.click(getByTestId('clear-filter'));
    expect(queryByTestId('entity-list-error')).toBeNull();
    expect(remote.load.mock.calls).toEqual([[EMPTY]]);
  });

  it('条件用到的字段晚到时先不取数并说明原因，到了以后按当前条件取一次', () => {
    const { filterFields } = source;
    patch({ filterFields: [], records: [] }, { hasMore: false });
    const { getByTestId, queryByTestId, publish } = renderList(ACTIVE);
    expect(getByTestId('entity-list-error').textContent).toContain('"status" 不存在');
    expect(remote.load).not.toHaveBeenCalled();
    publish(patch({ filterFields }));
    expect(queryByTestId('entity-list-error')).toBeNull();
    expect(remote.load.mock.calls).toEqual([[ACTIVE]]);
    publish(patch({ loading: true }));
    publish(patch({ loading: false, records: [{ id: 'c', email: 'c@x' }] }));
    expect(remote.load).toHaveBeenCalledTimes(1);
  });

  it('初始条件带「或」时打开筛选不能确定并说明原因，清空后可以', async () => {
    const { getByRole } = renderList({ combinator: 'or', rules: [...ACTIVE.rules, ...LOCKED.rules] });
    fireEvent.click(getByRole('button', { name: /^筛选/ }));
    const panel = await within(document.body).findByRole('search');
    const apply = within(document.body).getByRole('button', { name: '确定' }) as HTMLButtonElement;
    const hint = () => document.querySelector('[data-rx-filter-hint]')?.textContent;
    expect(apply.disabled).toBe(true);
    expect(hint()).toContain('条件之间只能用「且」连接');
    fireEvent.click(within(panel).getByRole('button', { name: '清空所有查询条件' }));
    expect(apply.disabled).toBe(false);
    expect(hint()).toBeUndefined();
    fireEvent.click(apply);
    expect(remote.load.mock.calls).toEqual([[EMPTY]]);
  });

  it('初始条件只有一项时用「或」也照常取数，打开筛选可以确定', async () => {
    const query: FilterQuery = { ...ACTIVE, combinator: 'or' };
    const { getByRole, queryByTestId } = renderList(query);
    expect(queryByTestId('entity-list-error')).toBeNull();
    expect(remote.load.mock.calls).toEqual([[query]]);
    fireEvent.click(getByRole('button', { name: /^筛选/ }));
    await within(document.body).findByRole('search');
    const apply = within(document.body).getByRole('button', { name: '确定' }) as HTMLButtonElement;
    expect(apply.disabled).toBe(false);
    expect(document.querySelector('[data-rx-filter-hint]')).toBeNull();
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
    const { container } = render(
      <I18nProvider value={runtime}>
        <AiaoRxProvider db={rx}>
          <EntityList dataSource={source} initialFilter={JSON.stringify(query)} name='User' namespace='console' />
        </AiaoRxProvider>
      </I18nProvider>
    );
    fireEvent.click(within(container).getByRole('button', { name: /^筛选/ }));
    await within(document.body).findByRole('search');
    const hint = () => document.querySelector('[data-rx-filter-hint]')?.textContent;
    expect(hint()).toContain(chinese);
    await act(() => runtime.setLocale('en'));
    expect(hint()).toContain(english);
    cleanup();
    runtime.destroy();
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

  it('没给筛选字段时照旧用公开的字段（US-552）', async () => {
    const { getByRole, publish } = renderList();
    publish(patch({ filterFields: undefined }));
    fireEvent.click(getByRole('button', { name: '筛选' }));
    const panel = await within(document.body).findByRole('search');
    fireEvent.click(within(panel).getByRole('button', { name: '添加第一个条件' }));
    expect(panel.textContent).toContain('邮箱');
  });

  it('筛选弹层开着时字段变空就关掉，字段再出现也不自己弹开（US-552）', async () => {
    const { filterFields } = source;
    const { getByRole, publish } = renderList();
    fireEvent.click(getByRole('button', { name: '筛选' }));
    await within(document.body).findByRole('search');
    publish(patch({ filterFields: [] }));
    expect(within(document.body).queryByRole('search')).toBeNull();
    publish(patch({ filterFields }));
    expect(getByRole('button', { name: '筛选' })).not.toBeNull();
    expect(within(document.body).queryByRole('search')).toBeNull();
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
    const { columns, records } = getLastListTable();
    const column = columns.find(item => item.field === 'amount')!;
    expect((column.fieldFormat as (record: unknown) => string)(records[0])).toBe('JPY 5');
    expect(column).toMatchObject({ style: { textAlign: 'right' }, headerStyle: { textAlign: 'right' } });
  });

  it('操作列在运行时消失或出现时，右侧冻结列数跟着更新', () => {
    const { publish } = renderList();
    const table = getLastListTable();
    expect(table.options['rightFrozenColCount']).toBe(1);
    const { view } = source;
    publish(patch({ view: undefined }));
    expect(table.options['rightFrozenColCount']).toBe(0);
    publish(patch({ view }));
    expect(table.options['rightFrozenColCount']).toBe(1);
    expect(getLastListTable()).toBe(table);
  });

  it('换实体时重建表格', () => {
    const { publish } = renderList();
    const table = getLastListTable();
    publish(patch({ view: undefined }), { name: 'Login' });
    expect(getLastListTable()).not.toBe(table);
    expect(getLastListTable().options['rightFrozenColCount']).toBe(0);
  });

  it('打开详情返回 Promise 时，关闭后焦点回到原行；返回别的或不返回时不动焦点', async () => {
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

    publish(patch({ view: id => id }));
    open();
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
