/**
 * 未推送清单里一行的写法（ADMIN-US-231 的修改页签与 ADMIN-US-234 的导出共用）：记录显示名、操作的说法与字段取值的写法，
 * 两处读同一份，导出的文件与页面上的清单一致。
 */
import type { DataRow, SchemaManifest, Value } from '../model.js';
import { schemaModel } from '../schema.js';
import { displayValue } from './labels.js';
import { isEmptyValue, type PendingOperation, type PendingRow } from './pending-rows.js';
import { titleOf } from './records-view.js';
import { tx } from './translate.js';

/** 操作的说法（中文原文，显示前经 `tx()`）。 */
export const operationLabels: Readonly<Record<PendingOperation, string>> = {
  insert: '新增',
  update: '修改',
  delete: '删除',
  'insert-delete': '新增后删除'
};

/**
 * 记录显示名：实体标题字段的取值（改后优先），没有时用记录标识。`context` 是同一条记录的其他行（例如清单里连同版本折叠的整行），
 * 这一行里没有标题字段时从它们里找，这一行的取值优先。
 *
 * @param row - 清单里的一行
 * @param schema - 数据模式清单；没有时只能用记录标识
 * @param context - 同一条记录的其他行
 * @returns 显示名（用户内容，原样显示）
 */
export function recordName(
  row: PendingRow,
  schema: SchemaManifest | undefined,
  context: readonly PendingRow[] = []
): string {
  const fields = Object.assign(
    {},
    ...[...context, row].flatMap(item => [item.before ?? {}, item.after ?? {}])
  ) as DataRow['fields'];
  return titleOf(schema ? schemaModel(schema).entity(row.entity) : undefined, row.recordId, {
    entity: row.entity,
    fields
  });
}

/**
 * 字段取值的写法：布尔值是 / 否，枚举取选项文字，只显示日期的字段取日期部分，对象按 JSON，其余原样；空值交回 `empty`。
 *
 * @param schema - 数据模式清单
 * @param entity - 实体
 * @param field - 字段
 * @param value - 取值
 * @param empty - 空值（`isEmptyValue()`：`undefined`、`null`、空串）的写法
 * @returns 已翻译的写法
 */
export function shownValue(
  schema: SchemaManifest | undefined,
  entity: string,
  field: string,
  value: unknown,
  empty: string
): string {
  if (isEmptyValue(value)) return empty;
  if (typeof value === 'boolean') return tx(value ? '是' : '否');
  const display = schema ? displayValue(schema, entity, field, value as Value) : value;
  return typeof display === 'object' ? JSON.stringify(display) : String(display);
}
