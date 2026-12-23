/**
 * @fileoverview US-542 — EntityList 行装饰位
 *
 * 宿主按行给出徽标与色调：记录上挂 `_decoration`，行首多一列只读的标记列；读屏在当前行的描述里念出可读名。
 * 装饰不碰行的可编辑性：`_readonly` 原样保留。
 */
import { describe, expect, it, vi } from 'vitest';
import {
  decorateEntityRows,
  getRowDecoration,
  ROW_DECORATION_FIELD,
  withRowDecorationColumn,
  type EntityRowDecorator
} from '../../entity-list/row-decoration.js';
import { isColumnWritable } from '../../entity-table/columns/column-writable.js';
import { describeEntityRow } from '../../entity-table/vtable/row-navigator.js';

const decorator: EntityRowDecorator = record =>
  record['pending'] === true ? { label: '未推送', badge: '●', tone: 'warning' } : undefined;

describe('decorateEntityRows', () => {
  it('被装饰的行挂上 _decoration，其余行不变；_readonly 原样保留', () => {
    const rows = decorateEntityRows(
      [
        { id: 'a', pending: true, _readonly: true },
        { id: 'b', pending: false }
      ],
      decorator
    );
    expect(rows[0]).toEqual({
      id: 'a',
      pending: true,
      _readonly: true,
      [ROW_DECORATION_FIELD]: { label: '未推送', badge: '●', tone: 'warning' }
    });
    expect(rows[1]).toEqual({ id: 'b', pending: false });
    expect(getRowDecoration(rows[0]!)).toEqual({ label: '未推送', badge: '●', tone: 'warning' });
    expect(getRowDecoration(rows[1]!)).toBeUndefined();
  });

  it('没有装饰函数时原样返回同一个数组，不调用任何东西', () => {
    const records = [{ id: 'a' }];
    expect(decorateEntityRows(records, undefined)).toBe(records);
  });

  it('装饰函数拿到的是行记录本身', () => {
    const spy = vi.fn(decorator);
    decorateEntityRows([{ id: 'a', pending: true }], spy);
    expect(spy).toHaveBeenCalledWith({ id: 'a', pending: true });
  });
});

describe('withRowDecorationColumn', () => {
  const columns = [
    { field: '__selected', title: '' },
    { field: 'title', title: '标题' },
    { field: 'actions', title: '操作' }
  ];

  it('关闭时原样返回', () => {
    expect(withRowDecorationColumn(columns, false)).toBe(columns);
  });

  it('开启时在选择列之后、数据列之前插一列只读的标记列，显示徽标文字', () => {
    const result = withRowDecorationColumn(columns, true);
    expect(result.map(column => column.field)).toEqual(['__selected', ROW_DECORATION_FIELD, 'title', 'actions']);
    const column = result[1] as Record<string, unknown>;
    expect(column['title']).toBe('标记');
    expect(isColumnWritable(ROW_DECORATION_FIELD, column)).toBe(false);
    const format = column['fieldFormat'] as (record: Record<string, unknown>) => string;
    expect(format({ id: 'a', [ROW_DECORATION_FIELD]: { label: '未推送', badge: '●' } })).toBe('●');
    expect(format({ id: 'a', [ROW_DECORATION_FIELD]: { label: '未推送' } })).toBe('');
    expect(format({ id: 'b' })).toBe('');
  });

  it('没有选择列时标记列在最前', () => {
    const result = withRowDecorationColumn([{ field: 'title', title: '标题' }], true);
    expect(result.map(column => column.field)).toEqual([ROW_DECORATION_FIELD, 'title']);
  });
});

describe('读屏：当前行的描述带上装饰的可读名', () => {
  it('有装饰时可读名排在字段摘要之前，没有时不变', () => {
    const columns = [{ field: 'title', title: '标题' }];
    expect(
      describeEntityRow({ id: 'a', title: '甲', [ROW_DECORATION_FIELD]: { label: '未推送' } }, columns, 0, 2)
    ).toBe('第 1 行，共 2 行：未推送；标题：甲');
    expect(describeEntityRow({ id: 'b', title: '乙' }, columns, 1, 2)).toBe('第 2 行，共 2 行：标题：乙');
  });
});
