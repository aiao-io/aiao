import type { SchemaManifest, Value } from '../model.js';
import { schemaModel, type RecordField, type RecordNameParts } from '../schema.js';
import { tx } from './translate.js';

/**
 * 协作界面里实体与字段的标签，由宿主应用提供；返回中文原文，界面经协作词条表翻译后显示（词条表里没有的原样显示）。
 * 三端应用传入同一份标签，界面因此与实体定义解耦：协作包不含任何实体特定的名字。
 */
export interface CollaborationLabels {
  /** 实体的标签，用于编辑器的分区标题、「新增…」按钮与只读记录表的类型列。 */
  entity(entity: string): string;
  /** 字段的标签；`declared` 是数据模式清单里声明的显示名（单值关联的外键字段取关联的显示名）。 */
  field(entity: string, field: string, declared: string): string;
}

let labels: CollaborationLabels | undefined;
/** 安装当前使用的标签；传入 undefined 则实体显示实体名、字段显示清单里声明的显示名。`mountCollaboration` 在挂载时调用。 */
export function useLabels(value: CollaborationLabels | undefined): void {
  labels = value;
}
/** 实体的标签原文（未翻译；交给 `section`、`input` 等界面元素时由它们翻译，直接写进单元格时先经 `tx`）。 */
export function entityText(entity: string): string {
  return labels ? labels.entity(entity) : entity;
}
/** 字段的标签原文（未翻译，规则同 {@link entityText}）；整条记录的检查（字段处是 `$record`）为「整条记录」，字段不在清单里时为字段名。 */
export function fieldText(schema: SchemaManifest, entity: string, field: string): string {
  if (field === '$record') return '整条记录';
  const declared = schemaModel(schema).entity(entity)?.field(field)?.descriptor.displayName ?? field;
  return labels ? labels.field(entity, field, declared) : declared;
}

/**
 * 字段的标签原文（未翻译，规则同 {@link entityText}）：显示名直接给出，不经数据模式清单（工作台的搜索结果按实体定义取，ADMIN-US-247）。
 *
 * @param entity - 实体名
 * @param field - 字段名
 * @param declared - 实体定义里的显示名
 * @returns 标签原文
 */
export function declaredFieldText(entity: string, field: string, declared: string): string {
  return labels ? labels.field(entity, field, declared) : declared;
}

/**
 * 几个字段的标签，已翻译，用顿号连起来（唯一约束涉及的字段）。
 *
 * @param schema - 数据模式清单；还没有读到时按字段名取宿主的标签
 * @param entity - 实体名
 * @param fields - 字段名
 * @returns 已翻译的标签
 */
export function fieldTexts(schema: SchemaManifest | undefined, entity: string, fields: readonly string[]): string {
  const text = (field: string) => (schema ? fieldText(schema, entity, field) : declaredFieldText(entity, field, field));
  return fields.map(field => tx(text(field))).join(tx('、'));
}

/** 只显示日期的日期字段：清单里取值类型是日期、格式是 `dateTime` 且 `display: 'date'`（资产的购入日期、维护记录的日期）。 */
export function isDateOnly(field: RecordField | undefined): boolean {
  if (!field || field.target !== undefined || field.descriptor.valueType !== 'date') return false;
  const format = field.descriptor.format;
  return format?.kind === 'dateTime' && format.display === 'date';
}
/** ISO 时刻文本里的日期部分（`YYYY-MM-DD`）；不是以日期开头的文本原样交回。 */
export const datePart = (value: string): string => (/^\d{4}-\d{2}-\d{2}/.test(value) ? value.slice(0, 10) : value);
/** 枚举取值的选项文字（已翻译）；不是枚举字段或没有声明选项文字时为 undefined。 */
export function optionText(field: RecordField | undefined, value: Value): string | undefined {
  if (!field || field.target !== undefined || field.descriptor.valueType !== 'enum') return undefined;
  const label = field.descriptor.options?.[String(value)]?.label;
  return label === undefined ? undefined : tx(label);
}
/**
 * 记录取值在界面上的写法：枚举取选项文字（{@link optionText}），只显示日期的日期字段（{@link isDateOnly}）取日期部分，与日期输入框一致；
 * 其余原样。
 * 记录里存的是落库形态（日期是 ISO 时刻文本），这里只换显示，不改写取值。
 */
export function displayValue(schema: SchemaManifest, entity: string, field: string, value: Value | undefined) {
  if (typeof value !== 'string') return value;
  const declared = schemaModel(schema).entity(entity)?.field(field);
  return optionText(declared, value) ?? (isDateOnly(declared) ? datePart(value) : value);
}

/**
 * 由名称的两部分写出记录在界面上的名称（ADMIN-US-255）：有标题取标题；没有时实体显示名加第一个非空业务字段的值，什么都没有时只写实体
 * 显示名。审计里写入时记下的两部分（ADMIN-US-259 接替条目）也经它呈现。
 *
 * @param entity - 实体名
 * @param parts - 名称的两部分（`schema.ts` 的 `recordNameParts()`）
 * @returns 记录名称
 */
export function nameText(entity: string, parts: RecordNameParts): string {
  if (parts.title !== null) return parts.title;
  const name = tx(entityText(entity));
  return parts.value === null ? name : `${name} ${parts.value}`;
}
