import type * as VTable from '@visactor/vtable';
import type { ListTableConstructorOptions } from '@visactor/vtable';
import { isReadonlyOrAddRow } from '../columns/column-utils.js';
import type { EntityTableRecord } from '../interfaces.js';
import { isRowDragEnabled } from './table-row-move.js';

declare const ngDevMode: boolean | undefined;

/**
 * HACK: VTable 不提供禁用特定行拖拽的 API，通过 monkey-patch 内部属性实现
 *
 * 只读行、新增行不给手柄；`setRowDragEnabled(table, false)` 之后所有行都不给。
 *
 * TODO(vtable-upstream): 跟踪 VTable 上游 API，一旦提供 per-row dragOrder 配置即可移除此 hack
 * @see https://github.com/AgoraIO/vtable/issues — 搜索 "drag order per row"
 * @param table 目标表格实例
 */
export function patchDragIconForReadonlyRows(table: VTable.ListTable): void {
  const helper = (table as unknown as Record<string, unknown>)['internalProps'] as
    { rowSeriesNumberHelper?: { getIcons: (col: number, row: number) => unknown[] } } | undefined;
  if (!helper?.rowSeriesNumberHelper) {
    if (typeof ngDevMode === 'undefined' || ngDevMode) {
      console.warn('[entity-table] VTable internalProps.rowSeriesNumberHelper not found — drag icon patch skipped');
    }
    return;
  }
  const original = helper.rowSeriesNumberHelper.getIcons.bind(helper.rowSeriesNumberHelper);
  helper.rowSeriesNumberHelper.getIcons = (col: number, row: number): unknown[] => {
    if (!isRowDragEnabled(table)) return [];
    const record = table.getRecordByCell(col, row) as EntityTableRecord | undefined;
    if (isReadonlyOrAddRow(record)) return [];
    return original(col, row);
  };
}

/**
 * 列头排序点击时 VTable 交出的状态
 */
export interface HeaderSortClick {
  /** 被点击列的字段 */
  readonly field: unknown;
  /** 点击后的排序方向：`asc` → `desc` → `normal` 轮转 */
  readonly order: unknown;
}

/**
 * 同步列头排序图标，不执行客户端排序
 *
 * @param table - 目标表格实例
 * @param click - `sort_click` 事件参数
 *
 * @remarks
 * 业务层在 `sort_click` 里返回 `false` 阻止 VTable 客户端排序、改由查询重排；
 * 但返回 `false` 也让 VTable 跳过记录排序状态，图标停在 normal，下一次点击又从 asc 起，
 * 永远到不了 desc / normal。这里补记状态（`executeSort = false`），图标与轮转才正常。
 *
 * @example
 * ```typescript
 * table.on('sort_click', args => {
 *   emitSort(args);
 *   syncHeaderSortIcon(table, args);
 *   return false;
 * });
 * ```
 */
export function syncHeaderSortIcon(table: VTable.ListTable, click: HeaderSortClick): void {
  const { field, order } = click;
  const sorted = typeof field === 'string' && field !== '' && (order === 'asc' || order === 'desc');
  table.updateSortState(sorted ? { field, order } : null, false);
}

/**
 * 收集拖拽排序后的非只读行 ID 列表
 *
 * @param table 目标表格实例
 * @param idField 记录 ID 字段名
 * @returns 按当前行顺序排列的非只读行 ID
 */
export function collectReorderedIds(table: VTable.ListTable, idField: string): string[] {
  const rowCount = table.rowCount;
  const orderedIds: string[] = [];
  for (let row = 1; row < rowCount; row++) {
    const record = table.getRecordByCell(0, row) as EntityTableRecord | undefined;
    if (record && !isReadonlyOrAddRow(record)) {
      const id = record[idField];
      if (typeof id === 'string') orderedIds.push(id);
    }
  }
  return orderedIds;
}

/**
 * 自动填满且字段顺序不变时，交给表格保留手动列宽并重测其余列。字段换位时按字段名恢复数据列宽。
 *
 * @param table 目标表格实例
 * @param records 更新后的行数据
 * @param prevColumns 更新前的列定义，用于读取旧列宽
 * @param newColumns 更新后的列定义
 * @param tableOptions 与新列配套的表格选项；给了 `rightFrozenColCount` 时右侧冻结列数随列一起换
 *
 * @remarks VTable 换列、换行时都按自己的 `options` 重设右侧冻结列数，所以改的是选项，不是表格上的同名属性。
 */
export function updateTableRecords(
  table: VTable.ListTable,
  records: EntityTableRecord[],
  prevColumns: ListTableConstructorOptions['columns'],
  newColumns: ListTableConstructorOptions['columns'],
  tableOptions?: Partial<ListTableConstructorOptions>
): void {
  const prevCols = prevColumns as { field?: string }[];
  const newColDefs = newColumns as { field?: string }[] | undefined;
  const autoLayout =
    table.autoFillWidth &&
    prevCols.length === newColDefs?.length &&
    prevCols.every((column, index) => column.field === newColDefs[index].field);
  const widthByField = new Map<string, number>();
  for (let col = 1; !autoLayout && col < table.colCount; col++) {
    const field = prevCols[col - 1]?.field;
    if (field && field !== 'actions') widthByField.set(field, table.getColWidth(col));
  }
  table.setRecords(records);
  const rightFrozenColCount = tableOptions?.rightFrozenColCount;
  if (rightFrozenColCount !== undefined) table.options.rightFrozenColCount = rightFrozenColCount;
  if (newColumns) table.updateColumns(newColumns as never);
  if (!widthByField.size) return;
  const newColCount = table.colCount;
  for (let col = 1; col < newColCount; col++) {
    const field = newColDefs?.[col - 1]?.field;
    if (field) {
      const w = widthByField.get(field);
      if (w !== undefined) table.setColWidth(col, w);
    }
  }
}

/** 手动调整数据列时保持操作列的当前内容宽度，避免 autoFillWidth 重新分配冻结列。 */
export function preserveActionsColumnWidthOnResize(table: VTable.ListTable): void {
  const actionColumn = Array.from({ length: table.colCount }, (_, col) => col).find(
    col => table.getHeaderField(col, 0) === 'actions'
  );
  if (actionColumn === undefined) return;
  let resizingColumn: number | undefined;
  let widthBeforeResize: number | undefined;
  let resetTimer: ReturnType<typeof setTimeout> | undefined;
  table.on('resize_column', ({ col }: { col: number }) => {
    if (resetTimer !== undefined) {
      clearTimeout(resetTimer);
      resetTimer = undefined;
      resizingColumn = undefined;
      widthBeforeResize = undefined;
    }
    if (resizingColumn === undefined) {
      resizingColumn = col;
      if (col !== actionColumn) widthBeforeResize = table.getColWidth(actionColumn);
    }
  });
  table.on('resize_column_end', () => {
    if (resizingColumn !== actionColumn && widthBeforeResize !== undefined) {
      table.setColWidth(actionColumn, widthBeforeResize);
    }
    resetTimer ??= setTimeout(() => {
      resizingColumn = undefined;
      widthBeforeResize = undefined;
      resetTimer = undefined;
    }, 0);
  });
}
