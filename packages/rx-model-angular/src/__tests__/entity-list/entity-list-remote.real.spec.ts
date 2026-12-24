import { AiaoRx, PropertyType, SyncType } from '@aiao/rx';
import { I18n } from '@aiao/rx-i18n';
import { provideI18n } from '@aiao/rx-i18n-angular';
import {
  modelEnMessages,
  modelMessages,
  type EntityListDataSource,
  type EntityListRemote,
  type FilterQuery
} from '@aiao/rx-model';
import { provideZonelessChangeDetection } from '@angular/core';
import { TestBed, type ComponentFixture } from '@angular/core/testing';
import { By } from '@angular/platform-browser';
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi, type Mock } from 'vitest';
import { EntityListComponent } from '../../entity-list/entity-list.component';
import { QueryTableComponent } from '../../entity-table/query-table/query-table.component';
import { QueryBuilderComponent } from '../../query-builder/query-builder/query-builder.component';
import type { FakeListTable } from '../testing/fake-vtable';

vi.mock('@visactor/vtable', () => import('../testing/fake-vtable'));
vi.mock('@visactor/vtable-editors', () => import('../testing/fake-vtable-editors'));

const FLUSH = (): Promise<void> => new Promise(resolve => setTimeout(resolve, 0));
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

  beforeAll(() => {
    vi.stubGlobal(
      'ResizeObserver',
      class {
        observe = (): void => undefined;
        unobserve = (): void => undefined;
        disconnect = (): void => undefined;
      }
    );
  });
  afterAll(() => vi.unstubAllGlobals());

  beforeEach(() => {
    TestBed.configureTestingModule({
      providers: [provideZonelessChangeDetection(), { provide: AiaoRx, useValue: rx }]
    });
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

  const patch = (changes: Partial<EntityListDataSource>, state: Partial<EntityListRemote> = {}): EntityListDataSource =>
    (source = { ...source, ...changes, remote: { ...source.remote!, ...state } });

  async function render(initialFilter?: FilterQuery, inputs: Record<string, unknown> = {}) {
    const fixture = TestBed.createComponent(EntityListComponent);
    const settle = async () => {
      fixture.detectChanges();
      await FLUSH();
      fixture.detectChanges();
    };
    const publish = async (next: EntityListDataSource, changes: Record<string, unknown> = {}) => {
      for (const [name, value] of Object.entries({ ...changes, dataSource: next }))
        fixture.componentRef.setInput(name, value);
      await settle();
    };
    await publish(source, {
      namespace: 'console',
      name: 'User',
      undoEnabled: false,
      initialFilter: initialFilter && JSON.stringify(initialFilter),
      ...inputs
    });
    const root = fixture.nativeElement as HTMLElement;
    const click = async (target: HTMLElement) => {
      target.click();
      await settle();
    };
    const press = async (key: string) => {
      rowOf(root).dispatchEvent(new KeyboardEvent('keydown', { key, bubbles: true, cancelable: true }));
      await settle();
    };
    const scrollToEnd = async () => {
      tableOf(fixture).emit('scroll', { scrollDirection: 'vertical', dy: 10, scrollRatioY: 0.95 });
      await settle();
    };
    return { fixture, component: fixture.componentInstance, root, publish, settle, click, press, scrollToEnd };
  }
  const queryTable = (fixture: ComponentFixture<EntityListComponent>): QueryTableComponent =>
    fixture.debugElement.query(By.directive(QueryTableComponent)).componentInstance;
  const tableOf = (fixture: ComponentFixture<EntityListComponent>) =>
    queryTable(fixture).tableInstance as unknown as FakeListTable;
  const byTestId = (root: HTMLElement, id: string) => root.querySelector<HTMLElement>(`[data-testid="${id}"]`);
  const rowOf = (root: HTMLElement) => root.querySelector<HTMLElement>('[role="row"]')!;
  const button = (root: HTMLElement, name: string) =>
    [...root.querySelectorAll('button')].find(
      item => item.textContent?.trim() === name || item.getAttribute('aria-label') === name
    );
  const countOf = (root: HTMLElement) => byTestId(root, 'entity-list-count');
  /** 弹层里的内容渲染在 body 下。 */
  const hintOf = () => document.querySelector('[data-rx-filter-hint]')?.textContent?.trim();

  it('显示时按初始条件取一次；换条件、清除、刷新时再取，宿主发布新快照不会重取', async () => {
    const { component, root, fixture, publish } = await render(ACTIVE);
    expect(remote.load.mock.calls).toEqual([[ACTIVE]]);
    await publish(patch({ records: [] }, { loadingMore: true }));
    expect(remote.load).toHaveBeenCalledTimes(1);

    button(root, '刷新')!.click();
    expect(remote.load).toHaveBeenLastCalledWith(ACTIVE);
    root.querySelector<HTMLButtonElement>('[data-testid="clear-filter"]')!.click();
    fixture.detectChanges();
    expect(remote.load).toHaveBeenLastCalledWith(EMPTY);
    component.onQueryChange(ACTIVE);
    component.applyFilter();
    fixture.detectChanges();
    expect(remote.load).toHaveBeenLastCalledWith(ACTIVE);
    expect(remote.load).toHaveBeenCalledTimes(4);
  });

  it('计数区分已加载与总数，首次加载中不显示；筛选后不把已取到的行数当成结果数', async () => {
    const { root, publish } = await render(ACTIVE);
    expect(countOf(root)?.getAttribute('role')).toBe('status');
    expect(countOf(root)?.textContent?.trim()).toBe('已加载 2 条');
    expect(root.textContent).not.toContain('筛选结果');
    await publish(patch({}, { hasMore: false }));
    expect(countOf(root)?.textContent?.trim()).toBe('共 2 条');
    await publish(patch({ loading: true, records: [] }));
    expect(countOf(root)?.textContent?.trim()).toBe('');
  });

  it('触底取下一页，正在取或取完时不再取', async () => {
    const { fixture, publish, scrollToEnd } = await render();
    await scrollToEnd();
    expect(remote.loadMore).toHaveBeenCalledTimes(1);
    await publish(patch({}, { loadingMore: true }));
    expect(queryTable(fixture).loadingMore()).toBe(true);
    await scrollToEnd();
    await publish(patch({}, { loadingMore: false, hasMore: false }));
    await scrollToEnd();
    expect(remote.loadMore).toHaveBeenCalledTimes(1);
  });

  it('首页还在取时键盘到底不续取，取到之后可以', async () => {
    const { publish, press } = await render();
    await publish(patch({ loading: true }));
    await press('End');
    await press('ArrowDown');
    expect(remote.loadMore).not.toHaveBeenCalled();
    await publish(patch({ loading: false }));
    await press('ArrowDown');
    expect(remote.loadMore).toHaveBeenCalledTimes(1);
  });

  it('还有下一页时计数旁有「加载更多」按钮：取数中停用但留住焦点，出错或取完后不显示', async () => {
    const { root, publish, click } = await render();
    const more = () => byTestId(root, 'entity-list-load-more')!;
    expect(more().tagName).toBe('BUTTON');
    expect(more().textContent?.trim()).toBe('加载更多');
    more().focus();
    await click(more());
    expect(remote.loadMore).toHaveBeenCalledTimes(1);
    await publish(patch({}, { loadingMore: true }));
    expect(more().getAttribute('aria-disabled')).toBe('true');
    expect(document.activeElement).toBe(more());
    await publish(patch({ loading: true }, { loadingMore: false }));
    expect(more().getAttribute('aria-disabled')).toBe('true');
    await click(more());
    expect(remote.loadMore).toHaveBeenCalledTimes(1);
    await publish(patch({ loading: false }));
    expect(more().getAttribute('aria-disabled')).toBeNull();
    await publish(patch({ error: '服务没有响应' }));
    expect(byTestId(root, 'entity-list-load-more')).toBeNull();
    await publish(patch({ error: undefined }, { hasMore: false }));
    expect(byTestId(root, 'entity-list-load-more')).toBeNull();
  });

  it('「加载更多」取完后把按钮上的焦点交给表格的当前行，取数失败时交给「重试」', async () => {
    const { root, publish, click } = await render();
    const press = async () => {
      const more = byTestId(root, 'entity-list-load-more')!;
      more.focus();
      await click(more);
      await publish(patch({}, { loadingMore: true }));
    };
    await press();
    await publish(patch({ error: '服务没有响应' }, { loadingMore: false }));
    expect(document.activeElement).toBe(button(root, '重试'));

    await publish(patch({ error: undefined }));
    await press();
    await publish(
      patch({ records: [...source.records, { id: 'c', email: 'c@x' }] }, { loadingMore: false, hasMore: false })
    );
    expect(document.activeElement).toBe(rowOf(root));
    expect(rowOf(root).dataset['recordId']).toBe('a');
  });

  it('首页是空的，「加载更多」取完仍没有行时焦点交给列表本身，取到行时交给第一行', async () => {
    const { root, publish } = await render();
    await publish(patch({ records: [] }));
    byTestId(root, 'entity-list-load-more')!.focus();
    await publish(patch({}, { hasMore: false }));
    expect(document.activeElement).toBe(byTestId(root, 'entity-row-nav'));

    await publish(patch({}, { hasMore: true }));
    byTestId(root, 'entity-list-load-more')!.focus();
    await publish(patch({ records: [{ id: 'c', email: 'c@x' }] }, { hasMore: false }));
    expect(document.activeElement).toBe(rowOf(root));
  });

  it('「加载更多」移除时焦点不在它上面就不动焦点', async () => {
    const { root, publish } = await render();
    byTestId(root, 'entity-list-load-more')!.focus();
    const refresh = button(root, '刷新')!;
    refresh.focus();
    await publish(patch({ error: '服务没有响应' }));
    expect(document.activeElement).toBe(refresh);
    await publish(patch({ error: undefined }));
    refresh.blur();
    await publish(patch({}, { hasMore: false }));
    expect(document.activeElement).toBe(document.body);
  });

  it('一行都没有但还有下一页时不说「暂无数据」，取完才说', async () => {
    const { root, publish } = await render();
    await publish(patch({ records: [] }));
    expect(countOf(root)?.textContent?.trim()).toBe('已加载 0 条');
    expect(byTestId(root, 'entity-empty-state')?.textContent?.trim()).toBe('');
    expect(root.querySelector('[aria-label="暂无数据"]')).toBeNull();
    await publish(patch({}, { hasMore: false }));
    expect(byTestId(root, 'entity-empty-state')?.textContent).toContain('暂无数据');
  });

  it('失败时说明原因；没有行时不显示成没有数据，重试按当前条件从头取', async () => {
    const { root, publish, click } = await render(ACTIVE);
    await publish(patch({ error: '服务没有响应', records: [] }));
    expect(byTestId(root, 'entity-list-error')?.getAttribute('role')).toBe('alert');
    expect(byTestId(root, 'entity-list-error')?.textContent).toContain('服务没有响应');
    expect(byTestId(root, 'entity-empty-state')?.textContent?.trim()).toBe('');
    expect(countOf(root)?.textContent?.trim()).toBe('');
    await click(button(root, '重试')!);
    expect(remote.load.mock.calls).toEqual([[ACTIVE], [ACTIVE]]);
    await publish(patch({ error: undefined }));
    expect(byTestId(root, 'entity-list-error')).toBeNull();
  });

  it('续取失败时重试接着取下一页', async () => {
    const { root, publish, click, scrollToEnd } = await render(ACTIVE);
    await scrollToEnd();
    await publish(patch({ error: '服务没有响应' }));
    await click(button(root, '重试')!);
    expect(remote.loadMore).toHaveBeenCalledTimes(2);
    expect(remote.load).toHaveBeenCalledTimes(1);
  });

  it('刷新失败而旧行还在时重试从头取，已经取完也一样', async () => {
    const { root, publish, click, scrollToEnd } = await render(ACTIVE);
    await scrollToEnd();
    await publish(patch({}, { hasMore: false }));
    await click(button(root, '刷新')!);
    await publish(patch({ error: '服务没有响应' }));
    await click(button(root, '重试')!);
    expect(remote.load.mock.calls).toEqual([[ACTIVE], [ACTIVE], [ACTIVE]]);
    expect(remote.loadMore).toHaveBeenCalledTimes(1);
  });

  it('换条件失败而旧行还在时重试按新条件从头取', async () => {
    const { root, publish, click, scrollToEnd } = await render(ACTIVE);
    await scrollToEnd();
    await click(byTestId(root, 'clear-filter')!);
    await publish(patch({ error: '服务没有响应' }));
    await click(button(root, '重试')!);
    expect(remote.load.mock.calls).toEqual([[ACTIVE], [EMPTY], [EMPTY]]);
    expect(remote.loadMore).toHaveBeenCalledTimes(1);
  });

  it('换条件失败后触底不续取，重试按新条件从头取', async () => {
    const { root, publish, click, press, scrollToEnd } = await render(ACTIVE);
    await click(byTestId(root, 'clear-filter')!);
    await publish(patch({ loading: true }));
    await publish(patch({ loading: false, error: '服务没有响应' }));
    await scrollToEnd();
    await press('End');
    await press('ArrowDown');
    expect(remote.loadMore).not.toHaveBeenCalled();
    await click(button(root, '重试')!);
    expect(remote.load.mock.calls).toEqual([[ACTIVE], [EMPTY], [EMPTY]]);
    expect(remote.loadMore).not.toHaveBeenCalled();
    await publish(patch({ error: undefined }));
    await scrollToEnd();
    expect(remote.loadMore).toHaveBeenCalledTimes(1);
  });

  it('同时换实体与初始条件时按新条件取数', async () => {
    const { publish } = await render(ACTIVE);
    await publish(patch({ displayName: '登录记录' }), { initialFilter: JSON.stringify(LOCKED), name: 'Login' });
    expect(remote.load.mock.calls).toEqual([[ACTIVE], [LOCKED]]);
  });

  it('换实体而初始条件没变时仍按初始条件取，每次换只取一次', async () => {
    const { root, publish, click } = await render(ACTIVE);
    await click(byTestId(root, 'clear-filter')!);
    remote.load.mockClear();
    await publish(patch({ displayName: '登录记录' }), { name: 'Login' });
    expect(remote.load.mock.calls).toEqual([[ACTIVE]]);
    await publish(patch({ displayName: '用户' }), { name: 'User' });
    expect(remote.load.mock.calls).toEqual([[ACTIVE], [ACTIVE]]);
  });

  it('交给宿主的条件是普通对象，可以用 structuredClone 复制', async () => {
    const copies: FilterQuery[] = [];
    remote.load.mockImplementation(query => copies.push(structuredClone(query)));
    const { component, settle, click } = await render(ACTIVE);
    expect(copies).toEqual([ACTIVE]);
    component.toggleFilterPopover();
    await settle();
    await click(button(document.body, '确定')!);
    expect(copies).toEqual([ACTIVE, ACTIVE]);
  });

  it('同时给固定条件时抛错，一次都不取', async () => {
    await expect(render(undefined, { fixedQuery: ACTIVE })).rejects.toThrow(/fixedQuery/);
    expect(remote.load).not.toHaveBeenCalled();
    await render(undefined, { fixedQuery: EMPTY });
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
    const { root, click, scrollToEnd } = await render(query as FilterQuery);
    expect(byTestId(root, 'entity-list-error')?.textContent).toContain(reason);
    expect(root.querySelector('.loading-spinner')).toBeNull();
    expect(button(root, '重试')).toBeUndefined();
    expect(button(root, '刷新')).toBeUndefined();
    expect(byTestId(root, 'entity-list-load-more')).toBeNull();
    await scrollToEnd();
    expect(remote.load).not.toHaveBeenCalled();
    expect(remote.loadMore).not.toHaveBeenCalled();
    await click(byTestId(root, 'clear-filter')!);
    expect(byTestId(root, 'entity-list-error')).toBeNull();
    expect(remote.load.mock.calls).toEqual([[EMPTY]]);
  });

  it('条件用到的字段晚到时先不取数并说明原因，到了以后按当前条件取一次', async () => {
    const { filterFields } = source;
    patch({ filterFields: [], records: [] }, { hasMore: false });
    const { root, publish } = await render(ACTIVE);
    expect(byTestId(root, 'entity-list-error')?.textContent).toContain('"status" 不存在');
    expect(remote.load).not.toHaveBeenCalled();
    await publish(patch({ filterFields }));
    expect(byTestId(root, 'entity-list-error')).toBeNull();
    expect(remote.load.mock.calls).toEqual([[ACTIVE]]);
    await publish(patch({ loading: true }));
    await publish(patch({ loading: false, records: [{ id: 'c', email: 'c@x' }] }));
    expect(remote.load).toHaveBeenCalledTimes(1);
  });

  it('初始条件带「或」时打开筛选不能确定并说明原因，清空后可以', async () => {
    const { component, settle, click } = await render({
      combinator: 'or',
      rules: [...ACTIVE.rules, ...LOCKED.rules]
    });
    component.toggleFilterPopover();
    await settle();
    const apply = () => button(document.body, '确定')!;
    expect(apply().disabled).toBe(true);
    expect(hintOf()).toContain('条件之间只能用「且」连接');
    await click(button(document.body, '清空所有查询条件')!);
    expect(apply().disabled).toBe(false);
    expect(hintOf()).toBeUndefined();
    await click(apply());
    expect(remote.load.mock.calls).toEqual([[EMPTY]]);
  });

  it('初始条件只有一项时用「或」也照常取数，打开筛选可以确定', async () => {
    const query: FilterQuery = { ...ACTIVE, combinator: 'or' };
    const { root, component, settle } = await render(query);
    expect(byTestId(root, 'entity-list-error')).toBeNull();
    expect(remote.load.mock.calls).toEqual([[query]]);
    component.toggleFilterPopover();
    await settle();
    expect(button(document.body, '确定')!.disabled).toBe(false);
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
    TestBed.configureTestingModule({ providers: [provideI18n(runtime)] });
    const { fixture, component, settle } = await render(query as FilterQuery);
    component.toggleFilterPopover();
    await settle();
    expect(hintOf()).toContain(chinese);
    await runtime.setLocale('en');
    await settle();
    expect(hintOf()).toContain(english);
    fixture.destroy();
    runtime.destroy();
  });

  it('完整投影也能刷新与重试：由宿主重取；没给刷新时只说明原因', async () => {
    const { root, publish } = await render();
    const refresh = vi.fn();
    await publish({ ...source, remote: undefined, refresh });
    button(root, '刷新')!.click();
    await publish({ ...source, remote: undefined, refresh, error: '服务没有响应' });
    button(root, '重试')!.click();
    expect(refresh).toHaveBeenCalledTimes(2);
    await publish({ ...source, remote: undefined, error: '服务没有响应' });
    expect(root.querySelector('[data-testid="entity-list-error"]')?.textContent?.trim()).toBe('服务没有响应');
    expect(button(root, '刷新')).toBeUndefined();
  });

  it('工具栏不给排序和分组；本机投影照旧', async () => {
    const { root, publish } = await render();
    const labels = () =>
      [...root.querySelectorAll('[data-slot="popover-trigger"]')].map(item => item.textContent?.trim());
    expect(labels()).toEqual(['字段配置', '筛选']);
    await publish({ ...source, remote: undefined });
    expect(labels()).toEqual(['字段配置', '排序', '分组', '筛选']);
  });

  it('筛选用单独的字段，条件平铺', async () => {
    const { component, fixture } = await render();
    component.toggleFilterPopover();
    fixture.detectChanges();
    await FLUSH();
    fixture.detectChanges();
    const builder = fixture.debugElement.query(By.directive(QueryBuilderComponent)).componentInstance;
    expect(builder.fields().map((field: { name: string }) => field.name)).toEqual(['status']);
    expect(builder.flat()).toBe(true);
  });

  it('续取新的行时列定义不重建', async () => {
    const { fixture, publish } = await render();
    const { columns } = tableOf(fixture);
    await publish(patch({ records: [...source.records, { id: 'c', email: 'c@x' }] }, { loadingMore: true }));
    expect(tableOf(fixture).records).toHaveLength(3);
    expect(tableOf(fixture).columns).toBe(columns);
  });

  it('没有可以筛选的字段时不出筛选入口，其余工具照常（US-552）', async () => {
    const { root, publish } = await render();
    expect(button(root, '筛选')).toBeDefined();
    await publish(patch({ filterFields: [] }));
    expect(button(root, '筛选')).toBeUndefined();
    expect(button(root, '刷新')).toBeDefined();
  });

  it('没给筛选字段时照旧用公开的字段（US-552）', async () => {
    const { root, click, fixture, publish } = await render();
    await publish(patch({ filterFields: undefined }));
    await click(button(root, '筛选')!);
    const builder = fixture.debugElement.query(By.directive(QueryBuilderComponent)).componentInstance;
    expect(builder.fields().map((field: { name: string }) => field.name)).toEqual(['email']);
  });

  it('筛选弹层开着时字段变空就关掉，字段再出现也不自己弹开（US-552）', async () => {
    const { filterFields } = source;
    const { root, click, fixture, publish } = await render();
    const builder = () => fixture.debugElement.query(By.directive(QueryBuilderComponent));
    await click(button(root, '筛选')!);
    expect(builder()).not.toBeNull();
    await publish(patch({ filterFields: [] }));
    expect(builder()).toBeNull();
    await publish(patch({ filterFields }));
    expect(button(root, '筛选')).toBeDefined();
    expect(builder()).toBeNull();
  });

  it('金额按各行币种显示并右对齐（US-552）', async () => {
    const { fixture, publish } = await render();
    await publish(
      patch({
        fields: [{ name: 'amount', displayName: '金额', type: PropertyType.number }],
        records: [{ id: 'a', amount: 5, currency: 'JPY' }],
        formatters: { amount: (value, record) => `${record['currency']} ${value}` },
        align: { amount: 'right' }
      })
    );
    const { columns, records } = tableOf(fixture);
    const column = columns.find(item => item['field'] === 'amount')!;
    expect((column['fieldFormat'] as (record: unknown) => string)(records[0])).toBe('JPY 5');
    expect(column).toMatchObject({ style: { textAlign: 'right' }, headerStyle: { textAlign: 'right' } });
  });

  it('操作列在运行时消失或出现时，右侧冻结列数跟着更新', async () => {
    const { fixture, publish } = await render();
    const table = tableOf(fixture);
    expect(table.options['rightFrozenColCount']).toBe(1);
    const { view } = source;
    await publish(patch({ view: undefined }));
    expect(table.options['rightFrozenColCount']).toBe(0);
    await publish(patch({ view }));
    expect(table.options['rightFrozenColCount']).toBe(1);
    expect(tableOf(fixture)).toBe(table);
  });

  it('换实体时重建表格', async () => {
    const { fixture, publish } = await render();
    const table = tableOf(fixture);
    await publish(patch({ view: undefined }), { name: 'Login' });
    expect(tableOf(fixture)).not.toBe(table);
    expect(tableOf(fixture).options['rightFrozenColCount']).toBe(0);
  });

  it('打开详情返回 Promise 时，关闭后焦点回到原行；返回别的或不返回时不动焦点', async () => {
    const closed = Promise.withResolvers<void>();
    const { root, publish, press, settle } = await render();
    const other = document.body.appendChild(document.createElement('button'));
    const open = async () => {
      rowOf(root).focus();
      const opened = press('Enter');
      other.focus();
      await opened;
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
    await settle();
    expect(document.activeElement).toBe(rowOf(root));
    other.remove();
  });
});
