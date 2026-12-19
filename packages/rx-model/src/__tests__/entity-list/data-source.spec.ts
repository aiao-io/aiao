import { PropertyType } from '@aiao/rx';
import { describe, expect, it, vi } from 'vitest';
import {
  projectEntityList,
  readOnlyEntityListSource,
  sourceListColumns,
  updateSourceRows,
  type EntityListDataSource
} from '../../entity-list/data-source.js';
import { createListViewState } from '../../entity-list/list-view.js';
import { getRowActions } from '../../entity-table/columns/column-utils.js';

const example = (): EntityListDataSource => ({
  displayName: '工单',
  fields: [
    { name: 'amount', displayName: '金额', type: PropertyType.number },
    { name: 'label', displayName: '名称', type: PropertyType.string }
  ],
  records: [
    { id: 'a', amount: 2, label: 'A' },
    { id: 'b', amount: 10, label: 'B' },
    { id: 'c', amount: 20, label: 'C' }
  ],
  editable: ['amount'],
  canEdit: id => id !== 'b',
  update: vi.fn(),
  view: vi.fn()
});

describe('独立模型数据源 US-550', () => {
  it('先叠加固定条件与组合查询，再按金额数值排序，保留只读标记', () => {
    const view = createListViewState();
    view.sorts = [{ field: 'amount', sort: 'desc' }];
    const rows = projectEntityList(
      example(),
      view,
      {
        combinator: 'or',
        rules: [
          { field: 'label', operator: '=', value: 'A' },
          { field: 'label', operator: '=', value: 'B' }
        ]
      },
      { combinator: 'and', rules: [{ field: 'amount', operator: '>', value: 2 }] }
    );
    expect(rows).toEqual([expect.objectContaining({ id: 'b', _readonly: true })]);
    expect(projectEntityList(example(), view).map(row => row['id'])).toEqual(['c', 'b', 'a']);
  });
  it('批量更新只交付允许编辑的行和字段', async () => {
    const source = example();
    await updateSourceRows(source, [
      { recordId: 'a', changes: { amount: 3, label: 'x' } },
      { recordId: 'b', changes: { amount: 4 } },
      { recordId: 'c', changes: { label: 'y' } },
      { recordId: 'unknown', changes: { amount: 1 } }
    ]);
    expect(source.update).toHaveBeenCalledExactlyOnceWith('a', { amount: 3 });
  });
  it('分组标题与空值跳过格式化，保留零值，禁写列不进入剪贴板提交', () => {
    const format = vi.fn(value => String(value));
    const [amount, label] = sourceListColumns({ ...example(), formatters: { amount: format } });
    const display = amount.fieldFormat as (record: Record<string, unknown>) => string;
    expect(display({ vtableMerge: true })).toBe('');
    expect(display({ amount: null })).toBe('');
    expect(display({ amount: 0 })).toBe('0');
    expect(format).toHaveBeenCalledExactlyOnceWith(0);
    expect(label).toMatchObject({ _readonly: true });
  });
});

describe('外部只读的数据源（US-542）', () => {
  it('去掉新增、写入与删除，查看与其余字段保留；投影的每一行都只读、操作列不出删除', async () => {
    const source = { ...example(), create: vi.fn(), remove: vi.fn(), canDelete: () => true };
    const readOnly = readOnlyEntityListSource(source);
    expect(readOnly.create).toBeUndefined();
    expect(readOnly.update).toBeUndefined();
    expect(readOnly.remove).toBeUndefined();
    expect(readOnly.view).toBe(source.view);
    expect(readOnly.records).toBe(source.records);
    expect(projectEntityList(readOnly, createListViewState()).every(row => row['_readonly'] === true)).toBe(true);
    expect(getRowActions(sourceListColumns(source) as never, { id: 'a' })).toEqual(['view', 'delete']);
    expect(getRowActions(sourceListColumns(readOnly) as never, { id: 'a' })).toEqual(['view']);
    await updateSourceRows(readOnly, [{ recordId: 'a', changes: { amount: 9 } }]);
    expect(source.update).not.toHaveBeenCalled();
  });
});
