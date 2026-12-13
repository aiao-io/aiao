import { useModelI18n } from '../i18n.js';
/**
 * @fileoverview VTable 表格宿主组件（Angular `EntityTableComponent` 的 React 移植）。
 *
 * 语义与 Angular 侧一致：负责表格实例生命周期、事件桥接（VTable 事件 →
 * onCellChanged / onBatchUpdated / onRowDeleted / onIconClicked / onRowReordered / onRowMoved /
 * onScrollNearBottom / onSortClicked）、暗色主题探测与销毁释放；
 * 全部表格基础设施（列构建、编辑器、剪贴板、键盘、主题）来自 `@aiao/rxdb-model`。
 *
 * 命令式能力（`tableInstance` / `changeCellValue` / `redrawTheme` / `restoreRecords`）经 ref handle 暴露
 * （对应 Angular 组件上的公开 getter 与方法）。
 *
 * @module entity-table/entity-table
 */
import type {
  BatchChangeItem,
  CellChangeEvent,
  EntityTableHandle,
  EntityTableRecord,
  HeaderPositionChange,
  PendingWrite,
  RestoreRowFocusOptions,
  RowMoveEvent
} from '@aiao/rxdb-model';
import {
  CellTooltipManager,
  collectDeleteWrites,
  collectReorderedIds,
  completeTableEdit,
  createEntityRowNavigator,
  createListTable,
  createTheme,
  EntityRowNavigator,
  getCSSVariables,
  handleTableKeydown,
  isDocumentDarkMode,
  isReadonly,
  observeDocumentTheme,
  patchDragIconForReadonlyRows,
  readRowMove,
  restoreTableRecords,
  ROW_SERIES_COL_OFFSET,
  setCellSwitchState,
  setRowDragEnabled,
  syncHeaderSortIcon,
  TableClipboardManager,
  updateTableRecords,
  changeCellValue as vtChangeCellValue
} from '@aiao/rxdb-model';
import { createToaster, Toast, ToastRegion, ToastTitle } from '@ui-sdk/react/toast';
import type { ListTable, ListTableConstructorOptions } from '@visactor/vtable';
import { forwardRef, useContext, useEffect, useImperativeHandle, useRef, useState, type ReactNode } from 'react';
import { ENTITY_TABLE_CONFIG } from './config';
import './entity-table.css';

/** 单元格错误 tooltip 快照。 */
interface CellTooltipState {
  x: number;
  y: number;
  content: string;
}

/** {@link EntityTable} 的 props。 */
export interface EntityTableProps {
  /** 表格记录。 */
  records: EntityTableRecord[];
  /** 列定义。 */
  columns: NonNullable<ListTableConstructorOptions['columns']>;
  /** 暗色模式；缺省时自动探测（data-theme / prefers-color-scheme）。 */
  isDarkMode?: boolean;
  /** 主键字段名，缺省 `'id'`。 */
  idField?: string;
  /** 不可清空的字段集合（Delete 清空时跳过）。 */
  nonClearableFields?: ReadonlySet<string>;
  /** 透传给 VTable 的额外表格选项。 */
  tableOptions?: Partial<ListTableConstructorOptions>;
  /** 单元格错误检测器（悬停时显示 tooltip）。 */
  cellErrorDetector?: (record: EntityTableRecord, field: string) => string | null;
  /** 是否显示加载态。 */
  loading?: boolean;
  /** 业务层回调判断单元格是否可清空（返回 false 跳过）。 */
  cellClearable?: (record: Record<string, unknown>, field: string) => boolean;
  /** 触底时加载更多数据的回调。 */
  loadMore?: () => void;
  /** 加载更多中状态（已有数据，底部小 spinner，不拦截滚动）。 */
  loadingMore?: boolean;
  /** 空态插槽（有内容时替代默认空态）。 */
  emptyState?: ReactNode;
  /** 单元格变更。 */
  onCellChanged?: (event: CellChangeEvent) => void;
  /** 行删除（delete-action 图标，或行级键盘入口的删除按钮）。 */
  onRowDeleted?: (record: EntityTableRecord) => void;
  /** 非删除类图标点击（行级键盘入口的 Enter 与查看按钮交出 `view-action`）。 */
  onIconClicked?: (event: { name: string; record: EntityTableRecord }) => void;
  /** 批量变更（剪贴板粘贴 / Delete 清空）。 */
  onBatchUpdated?: (mutations: BatchChangeItem[]) => void;
  /** 行重排（列头拖拽）。 */
  onRowReordered?: (orderedIds: string[]) => void;
  /** 是否显示行拖动手柄，缺省 `true`；运行时切换即时生效（建表需开启 `rowSeriesNumber.dragOrder`）。 */
  rowDragEnabled?: boolean;
  /** 单行拖放：被拖行与落点前后邻居（US-028）。 */
  onRowMoved?: (move: RowMoveEvent) => void;
  /** 触底且未提供 loadMore 时输出。 */
  onScrollNearBottom?: () => void;
  /** 列头排序点击；业务层接管查询排序，表格不执行客户端排序。 */
  onSortClicked?: (event: { field: unknown; order: unknown }) => void;
}

/**
 * VTable 表格宿主组件。
 */
export const EntityTable = forwardRef<EntityTableHandle, EntityTableProps>(function EntityTable(
  {
    records,
    columns,
    isDarkMode,
    idField = 'id',
    nonClearableFields = new Set<string>(),
    tableOptions,
    cellErrorDetector,
    loading = false,
    cellClearable,
    loadMore,
    loadingMore = false,
    emptyState,
    onCellChanged,
    onRowDeleted,
    onIconClicked,
    onBatchUpdated,
    onRowReordered,
    rowDragEnabled = true,
    onRowMoved,
    onScrollNearBottom,
    onSortClicked
  },
  ref
) {
  const { t, runtime: modelI18n } = useModelI18n();

  const config = useContext(ENTITY_TABLE_CONFIG);

  const containerRef = useRef<HTMLDivElement>(null);
  /** 行级键盘入口的宿主：在画布挂载容器之外，键盘事件不进画布的 keydown 处理（US-546）。 */
  const rowNavHostRef = useRef<HTMLDivElement>(null);
  const rowNavigatorRef = useRef<EntityRowNavigator | null>(null);
  const tableRef = useRef<ListTable | null>(null);
  const prevColumnsRef = useRef<ListTableConstructorOptions['columns'] | null>(null);
  const prevRecordsRef = useRef<EntityTableRecord[] | null>(null);
  /** 最近一次交给表格的行顺序副本：VTable 拖放会原地改写传入数组 */
  const committedRecordsRef = useRef<EntityTableRecord[]>([]);
  const selectedCellRef = useRef<{ col: number; row: number } | null>(null);
  const clipboardRef = useRef<TableClipboardManager | null>(null);
  const tooltipRef = useRef<CellTooltipManager | null>(null);
  const resizeObserverRef = useRef<ResizeObserver | null>(null);
  const containerKeydownHandlerRef = useRef<((e: KeyboardEvent) => void) | null>(null);
  const configRef = useRef(config);

  const [tableReady, setTableReady] = useState(false);
  const [readonlyEditToast] = useState(() => createToaster({ duration: 3000 }));
  const [cellTooltip, setCellTooltip] = useState<CellTooltipState | null>(null);
  const [headerHeight, setHeaderHeight] = useState(40);
  const [detectedDarkMode, setDetectedDarkMode] = useState(false);
  const [themeRevision, setThemeRevision] = useState(0);

  // 事件回调与可选项始终读最新值（VTable 事件在渲染周期外触发）
  const propsRef = useRef({
    records,
    columns,
    isDarkMode,
    idField,
    nonClearableFields,
    tableOptions,
    cellErrorDetector,
    loading,
    cellClearable,
    loadMore,
    loadingMore,
    onCellChanged,
    onRowDeleted,
    onIconClicked,
    onBatchUpdated,
    onRowReordered,
    rowDragEnabled,
    onRowMoved,
    onScrollNearBottom,
    onSortClicked
  });
  useEffect(() => {
    propsRef.current = {
      records,
      columns,
      isDarkMode,
      idField,
      nonClearableFields,
      tableOptions,
      cellErrorDetector,
      loading,
      cellClearable,
      loadMore,
      loadingMore,
      onCellChanged,
      onRowDeleted,
      onIconClicked,
      onBatchUpdated,
      onRowReordered,
      rowDragEnabled,
      onRowMoved,
      onScrollNearBottom,
      onSortClicked
    };
  });

  useEffect(() => {
    configRef.current = config;
  }, [config]);

  const resolvedDarkMode = isDarkMode ?? detectedDarkMode;
  const resolvedDarkModeRef = useRef(resolvedDarkMode);
  resolvedDarkModeRef.current = resolvedDarkMode;

  // ── 主题探测：data-theme / 内联样式 / 系统明暗任一变化都重绘（不只在明暗翻转时）────
  useEffect(() => {
    setDetectedDarkMode(isDocumentDarkMode());
    return observeDocumentTheme(() => {
      setDetectedDarkMode(isDocumentDarkMode());
      setThemeRevision(revision => revision + 1);
    });
  }, []);

  // ── 主题重绘 ────────────────────────────────────────────────────────────
  useEffect(() => {
    const table = tableRef.current;
    if (table) table.updateTheme(createTheme(resolvedDarkMode, getCSSVariables()));
  }, [resolvedDarkMode, tableReady, themeRevision]);

  // ── 无障碍：VTable 焦点控制输入没有语义标签（axe label 违规）───────────
  useEffect(() => {
    if (!tableReady) return;
    const input = containerRef.current?.querySelector<HTMLInputElement>('.table-focus-control');
    input?.setAttribute('aria-label', t('text.b02941cb88'));
  }, [tableReady, columns, t]);

  // ── 初始化 / records / columns 同步（对应 Angular 的 afterNextRender + effect）──
  useEffect(() => {
    const el = containerRef.current;
    if (!tableRef.current && !tableReady && columns.length > 0 && el) {
      initTable(el);
      prevColumnsRef.current = columns;
      prevRecordsRef.current = records;
      setTableReady(true);
    }
    const table = tableRef.current;
    if (!table) return;
    rowNavigatorRef.current?.update(records, columns as Record<string, unknown>[]);
    const columnsChanged = columns !== prevColumnsRef.current;
    if (columnsChanged) {
      updateTableRecords(table, records, prevColumnsRef.current ?? columns, columns);
      prevColumnsRef.current = columns;
      prevRecordsRef.current = records;
      committedRecordsRef.current = [...records];
    } else if (records !== prevRecordsRef.current) {
      table.setRecords(records);
      prevRecordsRef.current = records;
      committedRecordsRef.current = [...records];
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [records, columns, tableReady]);

  // ── 行拖动手柄开关（VTable 只在建表时读 dragOrder，运行时经补丁过的 getIcons 收起）──
  useEffect(() => {
    const table = tableRef.current;
    if (table) setRowDragEnabled(table, rowDragEnabled);
  }, [rowDragEnabled, tableReady]);

  /** 创建表格实例、注册基础事件与容器键盘监听（对应 Angular `#initTable`）。 */
  function initTable(container: HTMLElement): void {
    const current = propsRef.current;
    const columnDefs = current.columns ?? [];
    const table = createListTable(
      container,
      current.records,
      columnDefs,
      resolvedDarkModeRef.current,
      current.tableOptions,
      modelI18n,
      message => readonlyEditToast.info(message, { id: 'readonly-edit' })
    );
    tableRef.current = table;
    prevRecordsRef.current = current.records;
    committedRecordsRef.current = [...current.records];
    const h = table.getRowHeight(0);
    if (h > 0) setHeaderHeight(h);

    const resizeObserver = new ResizeObserver(() => table.resize());
    resizeObserver.observe(container);
    resizeObserverRef.current = resizeObserver;

    table.updateTheme(createTheme(resolvedDarkModeRef.current, getCSSVariables()));
    patchDragIconForReadonlyRows(table);
    setRowDragEnabled(table, current.rowDragEnabled);

    table.on('change_cell_value', (args: { col: number; row: number; changedValue: string | number }) => {
      handleCellChange(args.col, args.row, args.changedValue);
    });
    table.on('switch_state_change', (args: { col: number; row: number; checked: boolean }) => {
      handleCellChange(args.col, args.row, args.checked);
    });
    table.on('checkbox_state_change', (args: { col: number; row: number; checked: boolean }) => {
      handleCellChange(args.col, args.row, args.checked);
    });
    table.on('icon_click', (args: { name: string; col: number; row: number }) => {
      completeTableEdit(table);
      const record = table.getRecordByCell(args.col, args.row) as EntityTableRecord | undefined;
      if (record) dispatchIcon(args.name, record);
    });
    rowNavigatorRef.current = createEntityRowNavigator({
      host: rowNavHostRef.current!,
      table,
      idField: current.idField,
      i18n: modelI18n,
      onAction: (name, record) => dispatchIcon(name, record),
      loadMore: () => requestMore()
    });
    rowNavigatorRef.current.update(current.records, columnDefs as Record<string, unknown>[]);
    table.on('mouseenter_cell', (args: { col: number; row: number }) => showCellError(args.col, args.row));
    table.on('mouseleave_cell', () => {
      const tooltip = tooltipRef.current ?? (tooltipRef.current = new CellTooltipManager());
      tooltip.hide(() => setCellTooltip(null));
    });
    table.on('selected_cell', (args: { col: number; row: number }) => {
      selectedCellRef.current = { col: args.col, row: args.row };
    });
    table.on('change_header_position', (args: HeaderPositionChange) => {
      const ids = collectReorderedIds(table, propsRef.current.idField);
      if (ids.length > 0) propsRef.current.onRowReordered?.(ids);
      const move = readRowMove(table, propsRef.current.idField, args);
      if (move) propsRef.current.onRowMoved?.(move);
    });
    // 返回 false 阻止 VTable executeSort，由业务层 cursor orderBy 重查；排序图标另行同步
    table.on('sort_click', (args: { field: unknown; order: unknown }) => {
      propsRef.current.onSortClicked?.({ field: args.field, order: args.order });
      syncHeaderSortIcon(table, args);
      return false;
    });
    table.on('scroll', (args: { scrollDirection: string; scrollRatioY?: number; dy?: number }) => {
      if (
        args.scrollDirection === 'vertical' &&
        (args.dy ?? 0) > 0 &&
        (args.scrollRatioY ?? 0) > 0.9 &&
        !propsRef.current.loadingMore
      ) {
        requestMore();
      }
    });

    const keydownHandler = (e: KeyboardEvent): void =>
      handleTableKeydown(
        {
          getTable: () => tableRef.current,
          getSelectedCell: () => selectedCellRef.current,
          getColDef: col => getColDef(col),
          onCopy: () => void getClipboard().copy(table, propsRef.current.columns as Record<string, unknown>[]),
          onPaste: () => void pasteFromClipboard(),
          onDelete: () => deleteSelectedCells(),
          onCellChange: (col, row, val) => handleCellChange(col, row, val)
        },
        e
      );
    containerKeydownHandlerRef.current = keydownHandler;
    container.addEventListener('keydown', keydownHandler);
  }

  /** 行内操作分发：画布图标点击与行级键盘入口走同一条路径。 */
  function dispatchIcon(name: string, record: EntityTableRecord): void {
    if (name === 'delete-action') propsRef.current.onRowDeleted?.(record);
    else propsRef.current.onIconClicked?.({ name, record });
  }

  /** 请求下一批：优先 loadMore，未提供时输出 onScrollNearBottom。 */
  function requestMore(): void {
    const fn = propsRef.current.loadMore;
    if (fn) fn();
    else propsRef.current.onScrollNearBottom?.();
  }

  function getClipboard(): TableClipboardManager {
    return clipboardRef.current ?? (clipboardRef.current = new TableClipboardManager());
  }

  /** 按列索引取列定义（跳过行号列）。 */
  function getColDef(col: number): { cellType?: string; field?: string } | undefined {
    return (propsRef.current.columns as Record<string, unknown>[])?.[col - ROW_SERIES_COL_OFFSET] as
      { cellType?: string; field?: string } | undefined;
  }

  /** VTable 单元格变更 → onCellChanged（携带列字段名与行记录）。 */
  function handleCellChange(col: number, row: number, changedValue: unknown): void {
    const table = tableRef.current;
    const record = table?.getRecordByCell(col, row) as EntityTableRecord | undefined;
    const fieldName = getColDef(col)?.field;
    // 这里只判行级只读：列级只读的鼠标编辑由 VTable 按列的 editor / disable 拦住（与列级只读标记同一判定），
    // 键盘切换在 handleTableKeydown 里已按列判过，不可写列的变更到不了这里
    if (!record || !fieldName || (isReadonly(record) && fieldName !== '__selected')) return;
    propsRef.current.onCellChanged?.({ col, row, field: fieldName, value: changedValue, record });
  }

  /** 悬停单元格：cellErrorDetector 命中时经 CellTooltipManager 延迟显示错误 tooltip。 */
  function showCellError(col: number, row: number): void {
    const table = tableRef.current;
    if (!table) return;
    const detector = propsRef.current.cellErrorDetector;
    if (!detector) return;
    const record = table.getRecordByCell(col, row) as EntityTableRecord | undefined;
    if (!record) return;
    const field = getColDef(col)?.field;
    if (!field) return;
    const content = detector(record, field);
    if (!content) return;
    const tooltip = tooltipRef.current ?? (tooltipRef.current = new CellTooltipManager());
    tooltip.showError(table, col, row, content, value => setCellTooltip(value), configRef.current?.tooltipDelay);
  }

  /** 将 PendingWrite[] 按 idField 归并为 BatchChangeItem[]。 */
  function groupWrites(writes: PendingWrite[]): BatchChangeItem[] {
    const map = new Map<string, Record<string, unknown>>();
    for (const w of writes) {
      const id = String((w.record as Record<string, unknown>)[propsRef.current.idField]);
      if (!map.has(id)) map.set(id, {});
      map.get(id)![w.field] = w.value;
    }
    return [...map.entries()].map(([recordId, changes]) => ({ recordId, changes }));
  }

  /** Ctrl+V 粘贴：系统剪贴板 TSV → 批量写入 → onBatchUpdated。 */
  async function pasteFromClipboard(): Promise<void> {
    const table = tableRef.current;
    if (!table) return;
    const writes = await getClipboard().paste(table, propsRef.current.columns as Record<string, unknown>[]);
    if (writes.length > 0) {
      for (const w of writes) {
        if (typeof w.value === 'boolean') {
          setCellSwitchState(table, w.col, w.row, w.value);
        }
      }
      propsRef.current.onBatchUpdated?.(groupWrites(writes));
    }
  }

  /** Delete 清空选中单元格 → onBatchUpdated。 */
  function deleteSelectedCells(): void {
    const table = tableRef.current;
    if (!table) return;
    const current = propsRef.current;
    const writes = collectDeleteWrites(
      table,
      current.columns as { field?: string; cellType?: string | ((...a: unknown[]) => string) }[],
      current.nonClearableFields,
      current.cellClearable
    );
    for (const bc of writes.boolCells) setCellSwitchState(table, bc.col, bc.row, false);
    if (writes.writes.length > 0) current.onBatchUpdated?.(groupWrites(writes.writes));
  }

  useImperativeHandle(
    ref,
    () => ({
      get tableInstance(): ListTable | null {
        return tableRef.current;
      },
      changeCellValue(col: number, row: number, value: unknown): void {
        const table = tableRef.current;
        if (table) vtChangeCellValue(table, col, row, value);
      },
      redrawTheme(): void {
        const table = tableRef.current;
        if (table) table.updateTheme(createTheme(resolvedDarkModeRef.current, getCSSVariables()));
      },
      restoreRecords(): void {
        const table = tableRef.current;
        const records = prevRecordsRef.current;
        if (table && records) restoreTableRecords(table, records, committedRecordsRef.current);
      },
      restoreRowFocus(options?: RestoreRowFocusOptions): void {
        rowNavigatorRef.current?.restoreFocus(options);
      }
    }),
    []
  );

  // ── 销毁释放（对应 Angular ngOnDestroy）───────────────────────────────
  useEffect(() => {
    const container = containerRef.current;
    return () => {
      readonlyEditToast.dismiss();
      tooltipRef.current?.cleanup();
      if (containerKeydownHandlerRef.current) {
        container?.removeEventListener('keydown', containerKeydownHandlerRef.current);
      }
      resizeObserverRef.current?.disconnect();
      rowNavigatorRef.current?.destroy();
      rowNavigatorRef.current = null;
      if (tableRef.current) {
        completeTableEdit(tableRef.current);
        tableRef.current.release();
      }
      tableRef.current = null;
      // 与 Vue onBeforeUnmount / Angular ngOnDestroy 同样复位：effect 断开后重连（Activity 隐藏再显示）
      // 时初始化 effect 读到的是最新一帧，不复位则守卫恒为 false、表格永不重建
      setTableReady(false);
    };
  }, [readonlyEditToast]);

  return (
    <div className='rxdb-entity-table relative h-full w-full overflow-hidden'>
      <div className='absolute inset-0' ref={containerRef} />
      <div className='rxdb-row-nav-host' ref={rowNavHostRef} />
      <ToastRegion toaster={readonlyEditToast} side='top' align='center' shortcut={null} className='px-3 pt-3'>
        {() => (
          <Toast className='alert alert-info px-4 py-2 text-sm shadow-lg' data-testid='readonly-edit-toast'>
            <ToastTitle />
          </Toast>
        )}
      </ToastRegion>
      {records.length === 0 && !loading && (
        <div
          className='text-base-content/40 absolute inset-x-0 bottom-0 flex items-center justify-center text-sm'
          style={{ top: headerHeight }}
          aria-label={t('common.noData')}
          role='status'
        >
          <div className='empty-slot'>{emptyState}</div>
          <div className='empty-default flex flex-col items-center gap-3'>
            <svg
              aria-hidden='true'
              fill='none'
              height='40'
              stroke='currentColor'
              strokeLinecap='round'
              strokeLinejoin='round'
              strokeWidth='1.2'
              viewBox='0 0 24 24'
              width='40'
            >
              <rect height='18' rx='2' width='18' x='3' y='3' />
              <path d='M3 9h18' />
              <path d='M9 9v12' />
              <path d='M3 15h18' />
            </svg>
            <span>{t('common.noData')}</span>
          </div>
        </div>
      )}
      {loading && (
        <div className='bg-base-100/60 absolute inset-0 z-10 flex items-center justify-center'>
          <span className='loading loading-spinner loading-md text-primary' />
        </div>
      )}
      {loadingMore && (
        <div className='pointer-events-none absolute right-0 bottom-0 left-0 z-10 flex justify-center py-1.5'>
          <span className='loading loading-dots loading-sm text-primary' />
        </div>
      )}
      {cellTooltip && (
        <div
          className='bg-base-300 text-base-content border-base-300 pointer-events-none fixed z-[100] max-w-xs rounded border px-2 py-1.5 text-xs shadow-lg'
          style={{ left: cellTooltip.x, top: cellTooltip.y }}
          aria-atomic='true'
          aria-live='assertive'
          role='tooltip'
        >
          {cellTooltip.content}
        </div>
      )}
    </div>
  );
});
