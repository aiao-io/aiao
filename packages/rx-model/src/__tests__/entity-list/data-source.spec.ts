import { PropertyType } from '@aiao/rx';
import { describe, expect, it, vi } from 'vitest';
import {
  projectEntityList,
  readOnlyEntityListSource,
  resolveEntityListSource,
  sameSourceColumns,
  sourceListColumns,
  updateSourceRows,
  viewSourceRow,
  type EntityListDataSource,
  type EntityListRemote
} from '../../entity-list/data-source.js';
import { createListViewState, getListViewFields } from '../../entity-list/list-view.js';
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
    expect(format).toHaveBeenCalledExactlyOnceWith(0, { amount: 0 });
    expect(label).toMatchObject({ _readonly: true });
  });
});

describe('服务端查询与分页（US-551）', () => {
  const remote: EntityListRemote = { hasMore: true, loadingMore: false, load: vi.fn(), loadMore: vi.fn() };

  it('已取到的行原样显示：不在内存里再筛、再排', () => {
    const view = createListViewState();
    view.sorts = [{ field: 'amount', sort: 'desc' }];
    const query = { combinator: 'and' as const, rules: [{ field: 'label', operator: '=', value: 'A' }] };
    const rows = projectEntityList({ ...example(), remote }, view, query, query);
    expect(rows.map(row => row['id'])).toEqual(['a', 'b', 'c']);
    expect(rows.map(row => row['_readonly'])).toEqual([false, true, false]);
  });

  it('列头不能排序，字段也不能用来排序和分组', () => {
    const columns = sourceListColumns({ ...example(), remote });
    expect(columns.slice(0, 2).map(column => column.sort)).toEqual([false, false]);
    expect(getListViewFields(columns).map(field => field.sortable)).toEqual([false, false]);
    expect(getListViewFields(sourceListColumns(example())).map(field => field.sortable)).toEqual([true, true]);
  });

  it('只续取新的行时列定义不变，字段或入口变了才变', () => {
    const source = { ...example(), remote };
    const next = { ...source, records: [], remote: { ...remote, loadingMore: true } };
    expect(sameSourceColumns(source, next)).toBe(true);
    expect(sameSourceColumns(undefined, undefined)).toBe(true);
    expect(sameSourceColumns(source, undefined)).toBe(false);
    expect(sameSourceColumns(source, { ...next, fields: [...source.fields] })).toBe(false);
    expect(sameSourceColumns(source, { ...next, view: undefined })).toBe(false);
    expect(sameSourceColumns(source, { ...next, remote: undefined })).toBe(false);
  });
});

describe('列表实际使用的数据源（US-551）', () => {
  const remote: EntityListRemote = { hasMore: true, loadingMore: false, load: vi.fn(), loadMore: vi.fn() };
  const fixedQuery = { combinator: 'and' as const, rules: [{ field: 'label', operator: '=', value: 'A' }] };

  it('服务端数据源与固定条件同时给出时抛错，说明范围写进 load', () => {
    expect(() => resolveEntityListSource({ ...example(), remote }, { fixedQuery })).toThrow(/fixedQuery.*load/);
  });

  it('没有固定条件、固定条件为空或是完整投影时原样返回；外部只读时去掉写入口', () => {
    const source = { ...example(), remote };
    const local = example();
    expect(resolveEntityListSource(source, {})).toBe(source);
    expect(resolveEntityListSource(source, { fixedQuery: { ...fixedQuery, rules: [] } })).toBe(source);
    expect(resolveEntityListSource(local, { fixedQuery })).toBe(local);
    expect(resolveEntityListSource(undefined, { fixedQuery, readOnly: true })).toBeUndefined();
    expect(resolveEntityListSource(source, { readOnly: true })?.update).toBeUndefined();
  });
});

describe('打开详情（US-551）', () => {
  it('返回 Promise 时等它完成再交回真；返回别的、不返回或没有详情时交回假', async () => {
    const closed = Promise.withResolvers<void>();
    const view = vi.fn((): unknown => closed.promise);
    const done = vi.fn();
    const opened = viewSourceRow({ ...example(), view }, 'a').then(done);
    expect(view).toHaveBeenCalledExactlyOnceWith('a');
    await Promise.resolve();
    expect(done).not.toHaveBeenCalled();
    closed.resolve();
    await opened;
    expect(done).toHaveBeenCalledExactlyOnceWith(true);
    expect(await viewSourceRow({ ...example(), view: id => id }, 'a')).toBe(false);
    expect(await viewSourceRow({ ...example(), view: () => undefined }, 'a')).toBe(false);
    expect(await viewSourceRow({ ...example(), view: undefined }, 'a')).toBe(false);
  });
});

describe('数据源的可选部分（US-551）', () => {
  it('没有详情也不能删除时不出操作列；只有删除时操作列不出查看', () => {
    const bare = { ...example(), view: undefined };
    expect(sourceListColumns(bare).map(column => column.field)).toEqual(['amount', 'label']);
    const removable = sourceListColumns({ ...bare, remove: vi.fn(), canDelete: () => true });
    expect(getRowActions(removable as never, { id: 'a' })).toEqual(['delete']);
  });

  it('枚举列按显示名渲染，没有显示名的值照原样', () => {
    const [status] = sourceListColumns({
      ...example(),
      fields: [
        {
          name: 'status',
          displayName: '状态',
          type: PropertyType.enum,
          enum: ['on', 'off'],
          enumLabels: { on: '正常' }
        }
      ]
    });
    const display = status.fieldFormat as (record: Record<string, unknown>) => string;
    expect(display({ status: 'on' })).toBe('正常');
    expect(display({ status: 'off' })).toBe('off');
  });
});

describe('按行格式化与列对齐（US-552）', () => {
  const formatters = {
    amount: (value: unknown, record: Record<string, unknown>) =>
      new Intl.NumberFormat('en-US', { style: 'currency', currency: String(record['currency']) }).format(Number(value))
  };

  it('格式化拿得到整行：金额按各行的币种显示，币种不必公开成一列，单元格仍存原值', () => {
    const source: EntityListDataSource = {
      ...example(),
      formatters,
      records: [
        { id: 'a', amount: 1200, currency: 'JPY' },
        { id: 'b', amount: 12, currency: 'USD' }
      ]
    };
    const [amount] = sourceListColumns(source);
    const rows = projectEntityList(source, createListViewState());
    expect(rows.map(amount.fieldFormat as (record: Record<string, unknown>) => string)).toEqual(['¥1,200', '$12.00']);
    expect(rows.map(row => row['amount'])).toEqual([1200, 12]);
    expect(amount.field).toBe('amount');
  });

  it('分组行没有自己的值：只剩一列时表格把标题写进这个字段，也不交给格式化函数', () => {
    const format = vi.fn(() => '不该调用');
    const [amount] = sourceListColumns({ ...example(), formatters: { amount: format } });
    const display = amount.fieldFormat as (record: Record<string, unknown>) => string;
    expect(display({ vtableMerge: true, amount: '金额：1200（已加载 2 条）' })).toBe('');
    expect(format).not.toHaveBeenCalled();
  });

  it('指定对齐的列表头与单元格一起对齐，其余列不变', () => {
    const [amount, label] = sourceListColumns({ ...example(), align: { amount: 'right' } });
    expect(amount).toMatchObject({ style: { textAlign: 'right' }, headerStyle: { textAlign: 'right' } });
    expect(label).not.toHaveProperty('style');
    expect(label).not.toHaveProperty('headerStyle');
  });

  it('只改对齐也会重建列', () => {
    const source = { ...example(), align: { amount: 'right' as const } };
    expect(sameSourceColumns(source, { ...source, records: [] })).toBe(true);
    expect(sameSourceColumns(source, { ...source, align: undefined })).toBe(false);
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
