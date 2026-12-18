/**
 * @fileoverview EntityList 行装饰位（US-542）：宿主按行给出徽标与色调，渲染在行首。
 *
 * 装饰只改展示：记录上挂 {@link ROW_DECORATION_FIELD}，行首多一列只读的标记列显示徽标文字、按色调着色；
 * 读屏在当前行的描述里念出装饰的可读名（`describeEntityRow`）。装饰不碰 `_readonly`，行的可编辑性照旧按能力派生。
 */
import type { ColumnDefine, StylePropertyFunctionArg } from '@visactor/vtable/es/ts-types/index.js';
import { getCellRecord } from '../entity-table/columns/column-utils.js';
import { COLUMN_READONLY_KEY } from '../entity-table/columns/column-writable.js';
import type { EntityTableRecord } from '../entity-table/interfaces.js';
import { getCSSVariableValue } from '../entity-table/vtable/table-theme.js';
import { modelText, type ModelI18n } from '../i18n.js';

/** 行装饰的色调：决定行首标记列的文字与底色。 */
export type EntityRowDecorationTone = 'info' | 'success' | 'warning' | 'error' | 'neutral';

/** 宿主给一行的装饰。 */
export interface EntityRowDecoration {
  /** 可读名：读屏在这一行的描述里念出（例如「未推送」），必填 */
  readonly label: string;
  /** 行首标记列里显示的短文字（例如「●」「未推送」）；不给时只按色调着色 */
  readonly badge?: string;
  /** 色调；不给时按 `'neutral'` 着色 */
  readonly tone?: EntityRowDecorationTone;
}

/**
 * 按行给出装饰的函数：返回 `undefined` 表示这一行不装饰。
 *
 * @remarks
 * 拿到的是表格的行记录（实体字段，外加 `_readonly` 等表格元字段），不要改它；三端的 `rowDecoration` 入参同一签名。
 */
export type EntityRowDecorator = (record: Readonly<EntityTableRecord>) => EntityRowDecoration | undefined;

/** 行记录上挂装饰的字段名（`_` 前缀的表格元字段，不进剪贴板与写入）。 */
export const ROW_DECORATION_FIELD = '_decoration';

/** 色调 → 主题变量与缺省色。 */
const TONE_COLORS: Record<EntityRowDecorationTone, { readonly variable: string; readonly color: string }> = {
  info: { variable: '--color-info', color: '#0284c7' },
  success: { variable: '--color-success', color: '#16a34a' },
  warning: { variable: '--color-warning', color: '#d97706' },
  error: { variable: '--color-error', color: '#dc2626' },
  neutral: { variable: '--color-neutral', color: '#525252' }
};

/**
 * 读一行记录上的装饰。
 *
 * @param record 行记录
 * @returns 宿主给这一行的装饰；没有装饰时为 `undefined`
 */
export function getRowDecoration(record: Readonly<Record<string, unknown>>): EntityRowDecoration | undefined {
  return record[ROW_DECORATION_FIELD] as EntityRowDecoration | undefined;
}

/**
 * 按装饰函数给行记录挂上装饰。
 *
 * @param records 行记录（不改原记录）
 * @param decorator 宿主的装饰函数；没给时原样返回同一个数组
 * @returns 被装饰的行多一个 {@link ROW_DECORATION_FIELD} 字段的新记录，其余行原样
 */
export function decorateEntityRows<T extends EntityTableRecord>(
  records: readonly T[],
  decorator: EntityRowDecorator | undefined
): T[] {
  if (!decorator) return records as T[];
  return records.map(record => {
    const decoration = decorator(record);
    return decoration ? { ...record, [ROW_DECORATION_FIELD]: decoration } : record;
  });
}

/** 某一格所在行的色调颜色；没有装饰时为 `undefined`（用表格默认色）。 */
function toneColorOf(args: StylePropertyFunctionArg): string | undefined {
  const record = getCellRecord(args);
  const decoration = record ? getRowDecoration(record) : undefined;
  if (!decoration) return undefined;
  const { variable, color } = TONE_COLORS[decoration.tone ?? 'neutral'];
  return getCSSVariableValue(variable, color);
}

/**
 * 开启行装饰时在列首插入只读的标记列。
 *
 * @param columns 表格列（已按列表视图排好）
 * @param enabled 宿主给了装饰函数
 * @param i18n 翻译运行时
 * @returns 关闭时原样返回；开启时标记列插在选择列之后、数据列之前
 */
export function withRowDecorationColumn(
  columns: readonly ColumnDefine[],
  enabled: boolean,
  i18n?: ModelI18n
): ColumnDefine[] {
  if (!enabled) return columns as ColumnDefine[];
  const column = {
    field: ROW_DECORATION_FIELD,
    title: modelText('list.rowDecoration.title', undefined, i18n),
    width: 'auto',
    disableSelect: true,
    disableHeaderSelect: true,
    fieldFormat: (record: EntityTableRecord) => getRowDecoration(record)?.badge ?? '',
    style: { color: toneColorOf, fontWeight: 'bold' },
    [COLUMN_READONLY_KEY]: true
  } as unknown as ColumnDefine;
  const selected = columns.filter(item => item.field === '__selected');
  const rest = columns.filter(item => item.field !== '__selected');
  return [...selected, column, ...rest];
}
