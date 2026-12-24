import { formatEntityFieldValue } from '@aiao/rx-model';
import type { DataRow, Records, SchemaManifest, Value } from '../model.js';
import {
  decodeBoolean,
  recordNameParts,
  schemaModel,
  type EntityModel,
  type RecordField,
  type SchemaModel
} from '../schema.js';
import { badge, element, scopedKey, tableFrame, userElement } from './elements.js';
import { datePart, entityText, fieldText, isDateOnly, nameText, optionText } from './labels.js';
import { tx } from './translate.js';

/**
 * 按标识再找一条记录（ADMIN-US-255）：关联的对方不在调用方给的那份内容里时，由调用方再找一次——变更请求读主干内容，
 * 更新分支读本机库。找不到返回 undefined。
 */
export type RecordLookup = (id: string) => DataRow | undefined;

/**
 * 记录在界面上的名称（ADMIN-US-255）：实体标题字段的取值；没有时取实体显示名加该记录第一个非空业务字段的值，
 * 什么都没有时只写实体显示名。不回退到记录标识：标识只进技术详情。
 */
export function titleOf(entity: EntityModel | undefined, _id: string, row: DataRow): string {
  return nameText(row.entity, recordNameParts(entity, row));
}

/** 关联字段的取值：对方的记录标题；给定的记录与查找函数里都没有时写「（已删除的记录）」。 */
function relationText(model: SchemaModel, records: Records, value: Value, lookup: RecordLookup | undefined): string {
  const id = String(value);
  const row = Object.hasOwn(records, id) ? records[id] : lookup?.(id);
  return row ? titleOf(model.entity(row.entity), id, row) : tx('（已删除的记录）');
}

/** 属性字段的取值：布尔按落库形态解读、只记日期的字段取日期部分、枚举取选项文字，其余交平台的格式规则。 */
function propertyText(field: RecordField, value: Value): string {
  const { descriptor } = field;
  if (descriptor.valueType === 'boolean') {
    const decoded = decodeBoolean(value);
    if (typeof decoded === 'boolean') return tx(decoded ? '是' : '否');
  }
  if (descriptor.valueType === 'date' && typeof value === 'string' && isDateOnly(field)) return datePart(value);
  if (descriptor.valueType === 'enum') return optionText(field, value) ?? String(value);
  if (['date', 'number', 'integer'].includes(descriptor.valueType))
    return formatEntityFieldValue(descriptor.valueType, value, descriptor.format) || String(value);
  return String(value);
}

/**
 * 单元格里的取值（ADMIN-US-255 AC#2，差异表与冲突面板用同一套）：空值显示「—」；布尔显示「是」「否」，存成 0 与 1 时也一样；
 * 只记日期的字段只显示年月日，其余日期时间与带格式的数字按平台实体表格的写法（`formatEntityFieldValue()`）；枚举有选项文字时
 * 显示选项文字；关联显示对方的记录标题，找不到时写「（已删除的记录）」。用户数据不经词条表。
 *
 * @param lookup - 关联的对方不在 `records` 里时再找一次的函数
 */
export function cellText(
  schema: SchemaManifest,
  records: Records,
  entity: string,
  field: string,
  value: Value | undefined,
  lookup?: RecordLookup
): string {
  if (value === null || value === undefined || value === '') return '—';
  const model = schemaModel(schema);
  const declared = model.entity(entity)?.field(field);
  if (declared?.target !== undefined) return relationText(model, records, value, lookup);
  if (declared) return propertyText(declared, value);
  if (typeof value === 'boolean') return tx(value ? '是' : '否');
  return typeof value === 'object' ? JSON.stringify(value) : String(value);
}

/** 一个实体在表格里的列：标题字段在前，其余按清单顺序，只取这批记录里出现过的字段；不在清单里的字段排在最后。 */
function columns(entity: EntityModel | undefined, rows: readonly DataRow[]): string[] {
  const present = new Set(rows.flatMap(row => Object.keys(row.fields)));
  const declared = entity?.fields.map(field => field.name) ?? [];
  const ordered = [...declared, ...[...present].filter(name => !declared.includes(name)).sort()];
  return ordered.filter(name => present.has(name) && name !== entity?.title);
}

/** 一个实体的记录表：标题行带实体名与条数，第一列是记录名称。 */
function entityTable(
  schema: SchemaManifest,
  model: SchemaModel,
  records: Records,
  entity: string,
  rows: readonly [string, DataRow][],
  scope: string | undefined
): HTMLElement {
  const entityModel = model.entity(entity);
  const fields = columns(
    entityModel,
    rows.map(([, row]) => row)
  );
  const group = element('div', '', 'space-y-2');
  group.dataset['entity'] = entity;
  const heading = element('h3', '', 'flex items-center gap-2 text-sm font-semibold');
  heading.append(element('span', entityText(entity)), badge(String(rows.length), 'ghost', true));
  const table = element('table', '', 'table table-sm');
  const head = element('thead');
  const header = element('tr');
  const titleLabel = entityModel?.title === undefined ? '记录' : fieldText(schema, entity, entityModel.title);
  header.append(element('th', titleLabel));
  for (const field of fields) header.append(element('th', fieldText(schema, entity, field)));
  head.append(header);
  const body = element('tbody');
  for (const [id, row] of rows) {
    const line = element('tr');
    line.dataset['recordId'] = id;
    const name = userElement('td', titleOf(entityModel, id, row), 'font-medium');
    name.title = id;
    line.append(name);
    for (const field of fields)
      line.append(userElement('td', cellText(schema, records, entity, field, row.fields[field])));
    body.append(line);
  }
  table.append(head, body);
  group.append(heading, tableFrame(table, tx(entityText(entity)), scopedKey(entity, scope)));
  return group;
}

/**
 * 只读记录表（共享数据、提交与候选的内容）：按实体分组，实体按数据模式清单的顺序，每个实体一张表，
 * 字段成列、标签按清单与宿主应用的标签显示，用户数据原样显示。团队任务的编辑不在这里——由应用的模型驱动界面渲染。
 * 同一页放几份时给各自的 `scope`，表格的焦点键才不重复（{@link tableFrame}）。
 */
export function readOnlyRecords(records: Records, schema: SchemaManifest, scope?: string): HTMLElement {
  const entries = Object.entries(records);
  if (!entries.length) {
    const empty = element(
      'p',
      '暂无记录',
      'rounded-box bg-base-200 px-4 py-6 text-center text-sm text-base-content/70'
    );
    empty.dataset['empty'] = 'true';
    return empty;
  }
  const model = schemaModel(schema);
  const groups = new Map<string, [string, DataRow][]>();
  for (const entry of entries) {
    const rows = groups.get(entry[1].entity);
    if (rows) rows.push(entry);
    else groups.set(entry[1].entity, [entry]);
  }
  const known = model.entities.map(entity => entity.entity);
  const order = [...known, ...[...groups.keys()].filter(name => !known.includes(name)).sort()];
  const container = element('div', '', 'space-y-4');
  for (const entity of order) {
    const rows = groups.get(entity);
    if (rows) container.append(entityTable(schema, model, records, entity, rows, scope));
  }
  return container;
}
