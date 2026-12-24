import type * as VTable from '@visactor/vtable';
import type { ListTableConstructorOptions } from '@visactor/vtable';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  collectReorderedIds,
  patchDragIconForReadonlyRows,
  preserveActionsColumnWidthOnResize,
  syncHeaderSortIcon,
  updateTableRecords
} from '../../../entity-table/vtable/table-operations.js';

type TableColumns = NonNullable<ListTableConstructorOptions['columns']>;

// ── patchDragIconForReadonlyRows ────────────────────────────────────────────

describe('patchDragIconForReadonlyRows', () => {
  it('returns empty array for readonly records', () => {
    const original = vi.fn().mockReturnValue([{ icon: 'drag' }]);
    const table = {
      getRecordByCell: vi.fn().mockReturnValue({ _readonly: true }),
      internalProps: { rowSeriesNumberHelper: { getIcons: original } }
    } as unknown as VTable.ListTable;

    patchDragIconForReadonlyRows(table);

    const patched = (
      table as unknown as { internalProps: { rowSeriesNumberHelper: { getIcons: (...args: unknown[]) => unknown[] } } }
    )['internalProps'].rowSeriesNumberHelper.getIcons;
    expect(patched(0, 1)).toEqual([]);
    expect(original).not.toHaveBeenCalled();
  });

  it('returns empty array for addRow records', () => {
    const original = vi.fn().mockReturnValue([{ icon: 'drag' }]);
    const table = {
      getRecordByCell: vi.fn().mockReturnValue({ _isAddRow: true }),
      internalProps: { rowSeriesNumberHelper: { getIcons: original } }
    } as unknown as VTable.ListTable;

    patchDragIconForReadonlyRows(table);

    const patched = (
      table as unknown as { internalProps: { rowSeriesNumberHelper: { getIcons: (...args: unknown[]) => unknown[] } } }
    )['internalProps'].rowSeriesNumberHelper.getIcons;
    expect(patched(0, 1)).toEqual([]);
  });

  it('delegates to original for normal records', () => {
    const icons = [{ icon: 'drag' }];
    const original = vi.fn().mockReturnValue(icons);
    const table = {
      getRecordByCell: vi.fn().mockReturnValue({ id: '1', name: 'test' }),
      internalProps: { rowSeriesNumberHelper: { getIcons: original } }
    } as unknown as VTable.ListTable;

    patchDragIconForReadonlyRows(table);

    const patched = (
      table as unknown as { internalProps: { rowSeriesNumberHelper: { getIcons: (...args: unknown[]) => unknown[] } } }
    )['internalProps'].rowSeriesNumberHelper.getIcons;
    expect(patched(0, 1)).toBe(icons);
    expect(original).toHaveBeenCalledOnce();
  });

  it('warns and does nothing when rowSeriesNumberHelper is absent', () => {
    const table = {
      getRecordByCell: vi.fn(),
      internalProps: {}
    } as unknown as VTable.ListTable;
    const warnSpy = vi.spyOn(console, 'warn').mockImplementation(vi.fn());
    expect(() => patchDragIconForReadonlyRows(table)).not.toThrow();
    expect(warnSpy).toHaveBeenCalledWith(expect.stringContaining('rowSeriesNumberHelper not found'));
    warnSpy.mockRestore();
  });
});

// ── collectReorderedIds ──────────────────────────────────────────────────────

describe('collectReorderedIds', () => {
  it('collects ids for non-readonly rows', () => {
    const records = [{ id: 'a', _readonly: false }, { id: 'b', _isAddRow: true }, { id: 'c' }];
    const table = {
      rowCount: 4,
      getRecordByCell: vi.fn((_col: number, row: number) => records[row - 1])
    } as unknown as VTable.ListTable;

    expect(collectReorderedIds(table, 'id')).toEqual(['a', 'c']);
  });

  it('returns empty array when no data rows', () => {
    const table = {
      rowCount: 1,
      getRecordByCell: vi.fn()
    } as unknown as VTable.ListTable;

    expect(collectReorderedIds(table, 'id')).toEqual([]);
  });

  it('skips records where id is not a string', () => {
    const table = {
      rowCount: 2,
      getRecordByCell: vi.fn().mockReturnValue({ id: 123 })
    } as unknown as VTable.ListTable;

    expect(collectReorderedIds(table, 'id')).toEqual([]);
  });
});

describe('preserveActionsColumnWidthOnResize', () => {
  it('restores the action width after a data column resize', () => {
    const listeners = new Map<string, (event: { col: number }) => void>();
    let actionWidth = 140;
    const table = {
      colCount: 3,
      getHeaderField: (col: number) => ['id', 'updatedAt', 'actions'][col],
      getColWidth: (col: number) => (col === 2 ? actionWidth : 160),
      setColWidth: vi.fn((_col: number, width: number) => {
        actionWidth = width;
      }),
      on: vi.fn((event: string, callback: (value: { col: number }) => void) => {
        listeners.set(event, callback);
      })
    } as unknown as VTable.ListTable;

    preserveActionsColumnWidthOnResize(table);
    listeners.get('resize_column')!({ col: 1 });
    actionWidth = 104;
    listeners.get('resize_column_end')!({ col: 1 });
    actionWidth = 104;
    listeners.get('resize_column_end')!({ col: 2 });

    expect(table.setColWidth).toHaveBeenLastCalledWith(2, 140);
    expect(actionWidth).toBe(140);
  });

  describe('复位计时器', () => {
    /** 三列表格（最后一列是操作列）的替身：`actionWidth` 就是操作列当前的宽度 */
    function resizableTable() {
      const listeners = new Map<string, (event: { col: number }) => void>();
      const state = { actionWidth: 140 };
      const table = {
        colCount: 3,
        getHeaderField: (col: number) => ['id', 'updatedAt', 'actions'][col],
        getColWidth: (col: number) => (col === 2 ? state.actionWidth : 160),
        setColWidth: vi.fn((_col: number, width: number) => {
          state.actionWidth = width;
        }),
        on: vi.fn((event: string, callback: (value: { col: number }) => void) => {
          listeners.set(event, callback);
        })
      } as unknown as VTable.ListTable;
      preserveActionsColumnWidthOnResize(table);
      const emit = (event: 'resize_column' | 'resize_column_end', col: number) => listeners.get(event)!({ col });
      return { table, state, emit };
    }

    beforeEach(() => {
      vi.useFakeTimers();
    });

    afterEach(() => {
      vi.useRealTimers();
    });

    it('复位之前就开始下一次拖动：先清掉上一次的状态，按新拖的列重新捕获操作列宽度', () => {
      const { state, emit } = resizableTable();
      emit('resize_column', 1);
      state.actionWidth = 104;
      emit('resize_column_end', 1);
      expect(state.actionWidth).toBe(140);

      // 计时器还没到点：操作列此时的宽度（150）才是下一次拖动要守住的
      state.actionWidth = 150;
      emit('resize_column', 0);
      state.actionWidth = 90;
      emit('resize_column_end', 0);

      expect(state.actionWidth).toBe(150);
    });

    it('复位之前就去拖操作列本身：不按上一次的数据列把它拉回旧宽度', () => {
      const { table, state, emit } = resizableTable();
      emit('resize_column', 1);
      emit('resize_column_end', 1);
      vi.mocked(table.setColWidth).mockClear();

      emit('resize_column', 2);
      state.actionWidth = 200;
      emit('resize_column_end', 2);

      expect(table.setColWidth).not.toHaveBeenCalled();
      expect(state.actionWidth).toBe(200);
    });

    it('计时器到点之后复位：下一次拖动从头捕获', () => {
      const { table, state, emit } = resizableTable();
      emit('resize_column', 1);
      emit('resize_column_end', 1);
      vi.runAllTimers();
      vi.mocked(table.setColWidth).mockClear();

      emit('resize_column', 2);
      state.actionWidth = 220;
      emit('resize_column_end', 2);

      expect(table.setColWidth).not.toHaveBeenCalled();
      expect(state.actionWidth).toBe(220);
    });
  });
});

// ── updateTableRecords ───────────────────────────────────────────────────────

describe('updateTableRecords', () => {
  it.each([0, 1])('自动填满时更新同序字段，不把旧的自动列宽写成手动列宽（原有 %i 行）', recordsCount => {
    const table = {
      recordsCount,
      autoFillWidth: true,
      colCount: 3,
      getColWidth: vi.fn().mockReturnValue(90),
      setRecords: vi.fn(),
      updateColumns: vi.fn(),
      setColWidth: vi.fn()
    } as unknown as VTable.ListTable;
    const columns = [{ field: 'number' }, { field: 'actions', width: 'auto' }] as TableColumns;
    const records = [{ number: 'S20261215-000010' }];
    updateTableRecords(table, records, columns, [...columns]);
    expect(table.setRecords).toHaveBeenCalledWith(records);
    expect(table.updateColumns).toHaveBeenCalledWith(columns);
    expect(table.setColWidth).not.toHaveBeenCalled();
  });

  it('preserves column widths by field name', () => {
    const setColWidth = vi.fn();
    const table = {
      colCount: 3,
      getColWidth: vi.fn((col: number) => (col === 1 ? 120 : 200)),
      setRecords: vi.fn(),
      updateColumns: vi.fn(),
      setColWidth
    } as unknown as VTable.ListTable;

    const columns = [{ field: 'name' }, { field: 'age' }] as TableColumns;
    updateTableRecords(table, [{ id: '1' }] as Record<string, unknown>[], columns, columns);

    expect(table.setRecords).toHaveBeenCalledWith([{ id: '1' }]);
    expect(table.updateColumns).toHaveBeenCalledWith(columns);
    // After updateColumns, colCount is still 3, so widths restored
    expect(setColWidth).toHaveBeenCalledWith(1, 120);
    expect(setColWidth).toHaveBeenCalledWith(2, 200);
  });

  it('操作列更新后重新计算内容宽度，不恢复旧的操作列宽度', () => {
    const setColWidth = vi.fn();
    const table = {
      colCount: 3,
      getColWidth: vi.fn((col: number) => (col === 1 ? 150 : 100)),
      setRecords: vi.fn(),
      updateColumns: vi.fn(),
      setColWidth
    } as unknown as VTable.ListTable;
    const columns = [{ field: 'name' }, { field: 'actions', width: 'auto' }] as TableColumns;

    updateTableRecords(table, [], columns, columns);

    expect(setColWidth).toHaveBeenCalledExactlyOnceWith(1, 150);
  });

  it('给了表格选项时先换右侧冻结列数再换列：VTable 换列与换行时都按选项重设它', () => {
    const table = {
      colCount: 2,
      options: { rightFrozenColCount: 1 },
      getColWidth: vi.fn().mockReturnValue(100),
      setRecords: vi.fn(),
      updateColumns: vi.fn(),
      setColWidth: vi.fn()
    };
    const seen: number[] = [];
    table.updateColumns.mockImplementation(() => seen.push(table.options.rightFrozenColCount));
    const withActions = [{ field: 'name' }, { field: 'actions' }] as TableColumns;
    const data = [{ field: 'name' }] as TableColumns;
    const update = (previous: TableColumns, next: TableColumns, options?: Partial<ListTableConstructorOptions>) =>
      updateTableRecords(table as unknown as VTable.ListTable, [], previous, next, options);

    update(withActions, data, { rightFrozenColCount: 0 });
    update(data, withActions, { rightFrozenColCount: 1 });
    update(withActions, data);
    update(withActions, data, {});
    expect(seen).toEqual([0, 1, 1, 1]);
  });

  it('handles missing field gracefully', () => {
    const table = {
      colCount: 2,
      getColWidth: vi.fn().mockReturnValue(100),
      setRecords: vi.fn(),
      updateColumns: vi.fn(),
      setColWidth: vi.fn()
    } as unknown as VTable.ListTable;

    const columns = [{/* no field */}] as TableColumns;
    expect(() => updateTableRecords(table, [], columns, columns)).not.toThrow();
  });

  it('uses prevColumns for width snapshot when columns change', () => {
    const setColWidth = vi.fn();
    const table = {
      colCount: 3,
      getColWidth: vi.fn((col: number) => (col === 1 ? 150 : 250)),
      setRecords: vi.fn(),
      updateColumns: vi.fn(),
      setColWidth
    } as unknown as VTable.ListTable;

    const oldColumns = [{ field: 'name' }, { field: 'age' }] as TableColumns;
    const newColumns = [{ field: 'age' }, { field: 'name' }] as TableColumns;
    updateTableRecords(table, [], oldColumns, newColumns);

    // age was col=2 (width=250), now col=1 → restored to 250
    expect(setColWidth).toHaveBeenCalledWith(1, 250);
    // name was col=1 (width=150), now col=2 → restored to 150
    expect(setColWidth).toHaveBeenCalledWith(2, 150);
  });
});

// ── syncHeaderSortIcon ──────────────────────────────────────────────────────

describe('syncHeaderSortIcon', () => {
  const tableWith = () => {
    const updateSortState = vi.fn();
    return { table: { updateSortState } as unknown as VTable.ListTable, updateSortState };
  };

  it('记下 asc / desc 但不执行客户端排序', () => {
    const { table, updateSortState } = tableWith();
    syncHeaderSortIcon(table, { field: 'id', order: 'asc' });
    expect(updateSortState).toHaveBeenLastCalledWith({ field: 'id', order: 'asc' }, false);
    syncHeaderSortIcon(table, { field: 'id', order: 'desc' });
    expect(updateSortState).toHaveBeenLastCalledWith({ field: 'id', order: 'desc' }, false);
  });

  it('normal 或字段无效时清空排序状态', () => {
    const { table, updateSortState } = tableWith();
    syncHeaderSortIcon(table, { field: 'id', order: 'normal' });
    expect(updateSortState).toHaveBeenLastCalledWith(null, false);
    syncHeaderSortIcon(table, { field: undefined, order: 'asc' });
    expect(updateSortState).toHaveBeenLastCalledWith(null, false);
  });
});
