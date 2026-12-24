import { AiaoRx, PropertyType, SyncType } from '@aiao/rx';
import type { EntityListDataSource, EntityListRemote, FilterQuery } from '@aiao/rx-model';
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

  async function render(initialFilter?: FilterQuery) {
    const fixture = TestBed.createComponent(EntityListComponent);
    fixture.componentRef.setInput('namespace', 'console');
    fixture.componentRef.setInput('name', 'User');
    fixture.componentRef.setInput('undoEnabled', false);
    if (initialFilter) fixture.componentRef.setInput('initialFilter', JSON.stringify(initialFilter));
    const publish = async (next: EntityListDataSource) => {
      fixture.componentRef.setInput('dataSource', next);
      fixture.detectChanges();
      await FLUSH();
      fixture.detectChanges();
    };
    await publish(source);
    return { fixture, component: fixture.componentInstance, root: fixture.nativeElement as HTMLElement, publish };
  }
  const queryTable = (fixture: ComponentFixture<EntityListComponent>): QueryTableComponent =>
    fixture.debugElement.query(By.directive(QueryTableComponent)).componentInstance;
  const tableOf = (fixture: ComponentFixture<EntityListComponent>) =>
    queryTable(fixture).tableInstance as unknown as FakeListTable;
  const button = (root: HTMLElement, name: string) =>
    [...root.querySelectorAll('button')].find(
      item => item.textContent?.trim() === name || item.getAttribute('aria-label') === name
    );
  const countOf = (root: HTMLElement) => root.querySelector('[data-testid="entity-list-count"]');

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

  it('触底取下一页，取完就不再取；取下一页时表格显示续取状态', async () => {
    const { fixture, publish } = await render();
    queryTable(fixture).loadMore()!();
    expect(remote.loadMore).toHaveBeenCalledTimes(1);
    await publish(patch({}, { loadingMore: true }));
    expect(queryTable(fixture).loadingMore()).toBe(true);
    await publish(patch({}, { loadingMore: false, hasMore: false }));
    queryTable(fixture).loadMore()!();
    expect(remote.loadMore).toHaveBeenCalledTimes(1);
  });

  it('失败时说明原因并可重试：有行时续取，没有行时按当前条件从头取，且不显示成没有数据', async () => {
    const { root, publish } = await render(ACTIVE);
    await publish(patch({ error: '服务没有响应' }));
    const alert = () => root.querySelector('[data-testid="entity-list-error"]');
    expect(alert()?.getAttribute('role')).toBe('alert');
    expect(alert()?.textContent).toContain('服务没有响应');
    button(root, '重试')!.click();
    expect(remote.loadMore).toHaveBeenCalledTimes(1);

    await publish(patch({ records: [] }));
    expect(root.querySelector('[data-testid="entity-empty-state"]')?.textContent?.trim()).toBe('');
    expect(countOf(root)?.textContent?.trim()).toBe('');
    button(root, '重试')!.click();
    expect(remote.load).toHaveBeenCalledTimes(2);
    expect(remote.load).toHaveBeenLastCalledWith(ACTIVE);
    await publish(patch({ error: undefined }));
    expect(alert()).toBeNull();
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
    const column = tableOf(fixture).columns.find(item => item['field'] === 'amount')!;
    expect((column['fieldFormat'] as (record: unknown) => string)({ amount: 5, currency: 'JPY' })).toBe('JPY 5');
    expect(column).toMatchObject({ style: { textAlign: 'right' }, headerStyle: { textAlign: 'right' } });
  });

  it('打开详情返回 Promise 时，关闭后焦点回到原行；不返回时不动焦点', async () => {
    const { component, fixture, publish } = await render();
    const restore = vi.spyOn(queryTable(fixture), 'restoreRowFocus').mockImplementation(() => undefined);
    const open = () => component.onIconClicked({ name: 'view-action', record: { id: 'b' } });
    await open();
    expect(source.view).toHaveBeenCalledExactlyOnceWith('b');
    expect(restore).not.toHaveBeenCalled();

    const closed = Promise.withResolvers<void>();
    await publish(patch({ view: () => closed.promise }));
    const opened = open();
    await FLUSH();
    expect(restore).not.toHaveBeenCalled();
    closed.resolve();
    await opened;
    expect(restore).toHaveBeenCalledExactlyOnceWith();
  });
});
