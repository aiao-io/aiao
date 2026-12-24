import {
  type BatchChangeItem,
  type CellChangeEvent,
  type EntityTableRecord,
  type RowMoveEvent,
  actionsColumn,
  isRowDragEnabled
} from '@aiao/rx-model';
import { provideZonelessChangeDetection } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { ENTITY_TABLE_CONFIG } from '../../../entity-table/config';
import { EntityTableComponent } from '../../../entity-table/entity-table/entity-table.component';

// VTable 引擎打桩（真实组件代码照常执行，只替换渲染引擎；happy-dom 无法跑真实 canvas 表格）
vi.mock('@visactor/vtable', () => import('../../testing/fake-vtable'));
vi.mock('@visactor/vtable-editors', () => import('../../testing/fake-vtable-editors'));

import { FakeListTable } from '../../testing/fake-vtable';

/**
 * EntityTableComponent —— **真实组件源码**。
 *
 * 通过 FakeListTable 按真实事件名驱动 VTable 事件 → 组件 output 桥接
 * （cellChanged / batchUpdated / rowDeleted / sortClicked / rowReordered / iconClicked），
 * 并覆盖 ENTITY_TABLE_CONFIG token、loading/空态渲染、主题重绘、销毁释放。
 * 只打桩 VTable 引擎与 happy-dom 缺失的浏览器 API（ResizeObserver / clipboard）。
 */

const COLUMNS = [
  { field: 'name', title: '名称', cellType: 'text' },
  { field: 'active', title: '启用', cellType: 'switch' },
  { field: 'count', title: '数量', cellType: 'text' }
] as const;

const RECORDS: EntityTableRecord[] = [
  { id: 'r1', name: 'Alice', active: true, count: 1 },
  { id: 'r2', name: 'Bob', active: false, count: 2 }
];

const flushAsync = (): Promise<void> => new Promise(resolve => setTimeout(resolve, 0));

describe('EntityTableComponent（真实组件）', () => {
  beforeEach(() => {
    vi.stubGlobal(
      'ResizeObserver',
      class {
        observe(): void {
          // happy-dom 无 ResizeObserver
        }
        unobserve(): void {
          // no-op
        }
        disconnect(): void {
          // no-op
        }
      }
    );
    Object.defineProperty(navigator, 'clipboard', {
      value: { writeText: vi.fn(async () => undefined), readText: vi.fn(async () => '') },
      configurable: true
    });
    TestBed.configureTestingModule({
      providers: [provideZonelessChangeDetection(), { provide: ENTITY_TABLE_CONFIG, useValue: { tooltipDelay: 1 } }]
    });
  });

  function render(
    inputs: Partial<{
      records: EntityTableRecord[];
      columns: typeof COLUMNS;
      loading: boolean;
      loadingMore: boolean;
      loadMore: () => void;
    }> = {}
  ) {
    const fixture = TestBed.createComponent(EntityTableComponent);
    const component = fixture.componentInstance;
    fixture.componentRef.setInput('records', inputs.records ?? RECORDS);
    fixture.componentRef.setInput('columns', (inputs.columns ?? COLUMNS) as never);
    if (inputs.loading !== undefined) fixture.componentRef.setInput('loading', inputs.loading);
    if (inputs.loadingMore !== undefined) fixture.componentRef.setInput('loadingMore', inputs.loadingMore);
    if (inputs.loadMore) fixture.componentRef.setInput('loadMore', inputs.loadMore);

    const cellChanged: CellChangeEvent[] = [];
    const rowDeleted: EntityTableRecord[] = [];
    const iconClicked: Array<{ name: string; record: EntityTableRecord }> = [];
    const batchUpdated: BatchChangeItem[][] = [];
    const rowReordered: string[][] = [];
    const scrollNearBottom: unknown[] = [];
    const sortClicked: Array<{ field: unknown; order: unknown }> = [];
    component.cellChanged.subscribe(e => cellChanged.push(e));
    component.rowDeleted.subscribe(e => rowDeleted.push(e));
    component.iconClicked.subscribe(e => iconClicked.push(e));
    component.batchUpdated.subscribe(e => batchUpdated.push(e));
    component.rowReordered.subscribe(e => rowReordered.push(e));
    component.scrollNearBottom.subscribe(() => scrollNearBottom.push(null));
    component.sortClicked.subscribe(e => sortClicked.push(e));
    fixture.detectChanges();

    return {
      fixture,
      component,
      cellChanged,
      rowDeleted,
      iconClicked,
      batchUpdated,
      rowReordered,
      scrollNearBottom,
      sortClicked
    };
  }

  it('初始化时经 createListTable 创建真实组件持有的表格实例', () => {
    const { component } = render();

    expect(component.tableInstance).toBeInstanceOf(FakeListTable);
    // 表头高度由 getRowHeight(0) 回填
    expect(component.headerHeight()).toBe(40);
  });

  it('无记录且非加载中时渲染空态，加载中渲染 spinner', () => {
    const empty = render({ records: [] });
    expect(empty.fixture.nativeElement.querySelector('.empty-default')?.textContent?.trim()).toBe('暂无数据');

    const loading = render({ records: [], loading: true });
    expect(loading.fixture.nativeElement.querySelector('.empty-default')).toBeNull();
    expect(loading.fixture.nativeElement.querySelector('.loading-spinner')).toBeTruthy();
  });

  it('change_cell_value 事件桥接到 cellChanged（含列字段名与行记录）', () => {
    const { component, cellChanged } = render();
    const table = component.tableInstance as unknown as FakeListTable;

    table.emit('change_cell_value', { col: 1, row: 1, changedValue: 'NewName' });

    expect(cellChanged).toEqual([{ col: 1, row: 1, field: 'name', value: 'NewName', record: RECORDS[0] }]);
  });

  it('switch / checkbox 状态事件按布尔值桥接到 cellChanged', () => {
    const { component, cellChanged } = render();
    const table = component.tableInstance as unknown as FakeListTable;

    table.emit('switch_state_change', { col: 2, row: 2, checked: true });
    table.emit('checkbox_state_change', { col: 2, row: 1, checked: false });

    expect(cellChanged).toEqual([
      { col: 2, row: 2, field: 'active', value: true, record: RECORDS[1] },
      { col: 2, row: 1, field: 'active', value: false, record: RECORDS[0] }
    ]);
  });

  it('只读行仍允许选择 checkbox 事件上抛', () => {
    const record = { ...RECORDS[0], _readonly: true, __selected: false };
    const { component, cellChanged } = render({
      records: [record],
      columns: [{ field: '__selected', title: '选择', cellType: 'checkbox' }] as never
    });
    const table = component.tableInstance as unknown as FakeListTable;

    table.emit('checkbox_state_change', { col: 1, row: 1, checked: true });

    expect(cellChanged).toEqual([{ col: 1, row: 1, field: '__selected', value: true, record }]);
  });

  it('icon_click 的 delete-action 走 rowDeleted，其余名字走 iconClicked', () => {
    const { component, rowDeleted, iconClicked } = render();
    const table = component.tableInstance as unknown as FakeListTable;

    table.emit('icon_click', { name: 'delete-action', col: 1, row: 2 });
    table.emit('icon_click', { name: 'view-action', col: 1, row: 1 });

    expect(rowDeleted).toEqual([RECORDS[1]]);
    expect(iconClicked).toEqual([{ name: 'view-action', record: RECORDS[0] }]);
  });

  it('sort_click 透传字段与方向（阻止 VTable 客户端排序，同步列头图标）', () => {
    const { component, sortClicked } = render();
    const table = component.tableInstance as unknown as FakeListTable;

    table.emit('sort_click', { field: 'name', order: 'asc' });

    expect(sortClicked).toEqual([{ field: 'name', order: 'asc' }]);
    // 图标跟着轮转：asc → desc → normal（normal 清空状态）
    expect(table.sortState).toEqual({ field: 'name', order: 'asc' });
    table.emit('sort_click', { field: 'name', order: 'normal' });
    expect(table.sortState).toBeNull();
  });

  it('change_header_position 经 collectReorderedIds 输出拖拽后的行序', () => {
    const { component, rowReordered } = render({ records: [...RECORDS] });
    const table = component.tableInstance as unknown as FakeListTable;

    table.dragRow(2, 1);

    expect(rowReordered).toEqual([['r2', 'r1']]);
  });

  describe('单行拖放（US-028 阶段 B）', () => {
    const THREE: EntityTableRecord[] = [{ id: 'a' }, { id: 'b' }, { id: 'c' }];

    function renderDraggable(rowDragEnabled?: boolean) {
      const records = THREE.map(record => ({ ...record }));
      const { fixture, component } = render({ records });
      const moves: RowMoveEvent[] = [];
      component.rowMoved.subscribe(move => moves.push(move));
      if (rowDragEnabled !== undefined) {
        // 建表前就关闭：重新创建一个先设好输入再首次变更检测的组件
        const draggable = TestBed.createComponent(EntityTableComponent);
        draggable.componentRef.setInput('records', records);
        draggable.componentRef.setInput('columns', COLUMNS as never);
        draggable.componentRef.setInput('rowDragEnabled', rowDragEnabled);
        draggable.detectChanges();
        return { fixture: draggable, component: draggable.componentInstance, moves, records };
      }
      return { fixture, component, moves, records };
    }

    it('拖放后输出被拖行与落点前后邻居；拖列、原位放下不输出', () => {
      const { component, moves } = renderDraggable();
      const table = component.tableInstance as unknown as FakeListTable;

      table.dragRow(3, 1);
      table.dragRow(1, 2);
      table.emit('change_header_position', {
        source: { col: 1, row: 0 },
        target: { col: 2, row: 0 },
        movingColumnOrRow: 'column'
      });
      table.emit('change_header_position', {
        source: { col: 0, row: 2 },
        target: { col: 0, row: 2 },
        movingColumnOrRow: 'row'
      });

      expect(moves).toEqual([
        { id: 'c', prevId: null, nextId: 'a' },
        { id: 'c', prevId: 'a', nextId: 'b' }
      ]);
    });

    it('rowDragEnabled 缺省开启，运行时切换即时收起 / 恢复手柄', () => {
      const { fixture, component } = renderDraggable();
      const table = component.tableInstance as unknown as FakeListTable;
      expect(isRowDragEnabled(table as never)).toBe(true);

      fixture.componentRef.setInput('rowDragEnabled', false);
      fixture.detectChanges();
      expect(isRowDragEnabled(table as never)).toBe(false);
      expect(table.recreateCellsCalls).toBe(1);

      fixture.componentRef.setInput('rowDragEnabled', true);
      fixture.detectChanges();
      expect(isRowDragEnabled(table as never)).toBe(true);
      expect(table.recreateCellsCalls).toBe(2);
    });

    it('建表时就关闭的表格不显示手柄', () => {
      const { component } = renderDraggable(false);
      expect(isRowDragEnabled(component.tableInstance as never)).toBe(false);
    });

    it('restoreRecords 把被拖放原地换位的行恢复成交给表格时的顺序', () => {
      const { component, records } = renderDraggable();
      const table = component.tableInstance as unknown as FakeListTable;
      table.dragRow(1, 3);
      expect(table.records.map(r => r['id'])).toEqual(['b', 'c', 'a']);

      component.restoreRecords();

      expect(table.records.map(r => r['id'])).toEqual(['a', 'b', 'c']);
      expect(records.map(r => r['id'])).toEqual(['a', 'b', 'c']);
    });
  });

  it('loadingMore 进行中不重复触发 loadMore', () => {
    const loadMore = vi.fn();
    const { component } = render({ loadMore, loadingMore: true });
    const table = component.tableInstance as unknown as FakeListTable;

    table.emit('scroll', { scrollDirection: 'vertical', dy: 10, scrollRatioY: 0.95 });
    expect(loadMore).not.toHaveBeenCalled();
  });

  it('触底滚动优先调用 loadMore，未提供时输出 scrollNearBottom', () => {
    const loadMore = vi.fn();
    const { component, scrollNearBottom } = render({ loadMore });
    const table = component.tableInstance as unknown as FakeListTable;

    table.emit('scroll', { scrollDirection: 'vertical', dy: 10, scrollRatioY: 0.95 });
    expect(loadMore).toHaveBeenCalledTimes(1);

    const withoutCallback = render();
    (withoutCallback.component.tableInstance as unknown as FakeListTable).emit('scroll', {
      scrollDirection: 'vertical',
      dy: 10,
      scrollRatioY: 0.95
    });
    expect(withoutCallback.scrollNearBottom).toHaveLength(1);
    // 上滑 / 未触底不触发
    (withoutCallback.component.tableInstance as unknown as FakeListTable).emit('scroll', {
      scrollDirection: 'vertical',
      dy: -5,
      scrollRatioY: 0.95
    });
    expect(withoutCallback.scrollNearBottom).toHaveLength(1);
    void scrollNearBottom;
  });

  it('keydown Delete 清空选中单元格并经 batchUpdated 输出', () => {
    const { fixture, component, batchUpdated } = render();
    const table = component.tableInstance as unknown as FakeListTable;
    table.emit('selected_cell', { col: 1, row: 1 });
    table.selectedCellInfos = [[{ col: 1, row: 1, field: 'name' }]];

    const container = component.tableContainer()!.nativeElement;
    const event = new KeyboardEvent('keydown', { key: 'Delete', cancelable: true });
    container.dispatchEvent(event);

    expect(event.defaultPrevented).toBe(true);
    expect(batchUpdated).toEqual([[{ recordId: 'r1', changes: { name: '' } }]]);
    void fixture;
  });

  it('nonClearableFields 与 cellClearable 阻止对应单元格被清空', () => {
    const fixture = TestBed.createComponent(EntityTableComponent);
    fixture.componentRef.setInput('records', RECORDS);
    fixture.componentRef.setInput('columns', COLUMNS as never);
    fixture.componentRef.setInput('nonClearableFields', new Set(['name']));
    const cleared: BatchChangeItem[][] = [];
    fixture.componentInstance.batchUpdated.subscribe(e => cleared.push(e));
    fixture.detectChanges();

    const table = fixture.componentInstance.tableInstance as unknown as FakeListTable;
    table.emit('selected_cell', { col: 1, row: 1 });
    table.selectedCellInfos = [[{ col: 1, row: 1, field: 'name' }]];

    const container = fixture.componentInstance.tableContainer()!.nativeElement;
    container.dispatchEvent(new KeyboardEvent('keydown', { key: 'Delete', cancelable: true }));

    expect(cleared).toEqual([]);
  });

  it('Ctrl+V 粘贴经系统剪贴板解析为 batchUpdated', async () => {
    const { component, batchUpdated } = render();
    const table = component.tableInstance as unknown as FakeListTable;
    table.selectedCellInfos = [
      [
        { col: 1, row: 1, field: 'name' },
        { col: 2, row: 1, field: 'active' }
      ]
    ];
    Object.defineProperty(navigator, 'clipboard', {
      value: {
        writeText: vi.fn(async () => undefined),
        readText: vi.fn(async () => 'PastedName\ttrue')
      },
      configurable: true
    });

    const container = component.tableContainer()!.nativeElement;
    container.dispatchEvent(new KeyboardEvent('keydown', { key: 'v', ctrlKey: true, cancelable: true }));
    await flushAsync();

    expect(batchUpdated).toEqual([[{ recordId: 'r1', changes: { name: 'PastedName', active: true } }]]);
  });

  it('records 更新时经 effect 调用 setRecords', () => {
    const { fixture, component } = render();
    const table = component.tableInstance as unknown as FakeListTable;
    expect(table.setRecordsCalls).toBe(0);

    fixture.componentRef.setInput('records', [...RECORDS, { id: 'r3', name: 'Cara', active: true, count: 3 }]);
    fixture.detectChanges();

    expect(table.setRecordsCalls).toBe(1);
  });

  it('列定义变化时走 updateTableRecords（重放记录并收敛列数）', () => {
    const { fixture, component } = render();
    const table = component.tableInstance as unknown as FakeListTable;

    fixture.componentRef.setInput('columns', [
      { field: 'name', title: '名称', cellType: 'text', width: 200 },
      { field: 'count', title: '数量', cellType: 'text' }
    ] as never);
    fixture.detectChanges();

    expect(table.setRecordsCalls).toBe(1);
    expect(table.colCount).toBe(3);
  });

  it('cellErrorDetector 在悬停时经 CellTooltipManager 显示错误 tooltip', async () => {
    vi.useFakeTimers();
    try {
      const { fixture, component } = render();
      fixture.componentRef.setInput('cellErrorDetector', (record: EntityTableRecord, field: string) =>
        field === 'name' && record['name'] === 'Bob' ? '名称不能为空' : null
      );
      fixture.detectChanges();
      const table = component.tableInstance as unknown as FakeListTable;
      table.emit('mouseenter_cell', { col: 1, row: 2 });

      await vi.advanceTimersByTimeAsync(5);
      expect(component.cellTooltip()?.content).toBe('名称不能为空');

      table.emit('mouseleave_cell', {});
      expect(component.cellTooltip()).toBeNull();
    } finally {
      vi.useRealTimers();
    }
  });

  it('页面切换主题时按新的主题变量重绘：深色主题下 updateTheme 收到深色配色', async () => {
    const root = document.documentElement;
    const { fixture, component } = render();
    const table = component.tableInstance as unknown as FakeListTable;
    const theme = () =>
      table.lastTheme as { defaultStyle: { bgColor: string }; switchStyle: { uncheckedFill: string } };
    expect(theme().switchStyle.uncheckedFill).toBe('#00000033');
    try {
      root.style.setProperty('--color-base-100', '#1d232a');
      root.setAttribute('data-theme', 'dark');
      await flushAsync();
      fixture.detectChanges();
      expect(theme().defaultStyle.bgColor).toBe('#1d232a');
      expect(theme().switchStyle.uncheckedFill).toBe('#ffffff33');
    } finally {
      root.removeAttribute('data-theme');
      root.removeAttribute('style');
    }
  });

  it('销毁时释放表格并解绑容器键盘监听', () => {
    const { fixture, component } = render();
    const table = component.tableInstance as unknown as FakeListTable;

    fixture.destroy();

    expect(table.isReleased).toBe(true);
    expect(component.tableInstance).toBeNull();
  });
  describe('行级键盘入口（US-546）', () => {
    const ACTION_COLUMNS = [
      ...COLUMNS,
      actionsColumn('操作', '删除', record => record['id'] !== 'r2', '查看')
    ] as unknown as typeof COLUMNS;
    const rowOf = (root: HTMLElement): HTMLElement => root.querySelector('[data-testid="entity-row"]')!;
    const press = (target: Element, key: string): void => {
      target.dispatchEvent(new KeyboardEvent('keydown', { key, bubbles: true, cancelable: true }));
    };

    it('在画布挂载容器之外渲染当前行，读屏读得出位置与主要字段', () => {
      const { fixture, component } = render({ columns: ACTION_COLUMNS });
      const root = fixture.nativeElement as HTMLElement;
      const row = rowOf(root);

      expect((component.tableInstance as unknown as FakeListTable).container.contains(row)).toBe(false);
      expect(row.getAttribute('role')).toBe('row');
      expect(row.getAttribute('aria-label')).toBe('第 1 行，共 2 行：名称：Alice；启用：是；数量：1');
      expect(root.querySelector('[role="grid"]')?.getAttribute('aria-rowcount')).toBe('2');
    });

    it('Enter 走 iconClicked(view-action)，删除按钮走 rowDeleted：与指针点图标同一条分发路径', () => {
      const { fixture, iconClicked, rowDeleted } = render({ columns: ACTION_COLUMNS });
      const root = fixture.nativeElement as HTMLElement;
      const row = rowOf(root);
      row.focus();

      press(row, 'Enter');
      root.querySelector<HTMLButtonElement>('[data-testid="entity-row-delete"]')!.click();

      expect(iconClicked).toEqual([{ name: 'view-action', record: RECORDS[0] }]);
      expect(rowDeleted).toEqual([RECORDS[0]]);
    });

    it('不可删的行没有删除按钮；行上的 Delete 不进画布的清除单元格处理', () => {
      const { fixture, component, batchUpdated } = render({ columns: ACTION_COLUMNS });
      (component.tableInstance as unknown as FakeListTable).selectedCellInfos = [[{ col: 1, row: 2, field: 'name' }]];
      const root = fixture.nativeElement as HTMLElement;
      const row = rowOf(root);
      row.focus();

      press(row, 'ArrowDown');
      press(row, 'Delete');

      expect(row.dataset['recordId']).toBe('r2');
      expect(root.querySelector('[data-testid="entity-row-delete"]')).toBeNull();
      expect(batchUpdated).toEqual([]);
    });

    it('到已加载区域末尾再按下调用 loadMore；restoreRowFocus 按记录标识回到原来那一行', () => {
      const loadMore = vi.fn();
      const { fixture, component } = render({ columns: ACTION_COLUMNS, loadMore });
      const row = rowOf(fixture.nativeElement as HTMLElement);
      row.focus();
      press(row, 'End');
      press(row, 'ArrowDown');
      expect(loadMore).toHaveBeenCalledTimes(1);

      press(row, 'Enter');
      row.blur();
      fixture.componentRef.setInput('records', [RECORDS[1]!, RECORDS[0]!]);
      fixture.detectChanges();
      component.restoreRowFocus();

      expect(document.activeElement).toBe(row);
      expect(row.dataset['recordId']).toBe('r2');
      expect(row.getAttribute('aria-rowindex')).toBe('1');
    });

    it('卸载时移除这一层', () => {
      const { fixture } = render({ columns: ACTION_COLUMNS });
      const nav = (fixture.nativeElement as HTMLElement).querySelector('[data-testid="entity-row-nav"]')!;
      const host = nav.parentElement!;
      fixture.destroy();
      expect(host.children).toHaveLength(0);
    });
  });
});
