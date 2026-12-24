/**
 * 待推送清单的共用部件（ADMIN-US-229）：自动摘要（推送说明的预填）与按实体分组的记录清单（送审对话框里写明将推送哪些记录）。
 *
 * @remarks
 * 原来的推送确认条已由「我的修改」页取代（2026-12-10 用户拍板）：顶栏的推送与联网提示里的「推送」都去那一页，清单、字段的改前 → 改后、
 * 说明与推送按钮都在页面上。本文件只留两处仍在共用的部分：页底说明框与内核的预填摘要（{@link pushSummary}），以及送审对话框里的记录清单
 * （{@link recordGroups}）。单组超过 {@link pushRecordsPageSize} 行时先渲染这么多行，其余经「显示更多」每次追加同样多行。
 */
import type { SchemaManifest } from '../model.js';
import { schemaModel, systemFieldOf } from '../schema.js';
import { button, element } from './elements.js';
import { displayValue, entityText, fieldText } from './labels.js';
import { listedFields, type PendingOperation, type PendingRow } from './pending-rows.js';
import { titleOf } from './records-view.js';
import { tx } from './translate.js';

/** 一组显示多少行，「显示更多」每次追加多少行。 */
export const pushRecordsPageSize = 100;

/** 摘要里操作的先后：新增、修改、删除、新增后删除（与记录标识的顺序无关）。 */
const operationOrder: readonly PendingOperation[] = ['insert', 'update', 'delete', 'insert-delete'];

const operationLabels: Readonly<Record<PendingOperation, string>> = {
  insert: '新增',
  update: '修改',
  delete: '删除',
  'insert-delete': '新增后删除'
};

/**
 * 自动摘要：按实体汇总新增、修改、删除的条数，如「资产：新增 1、修改 1；资产分类：删除 1」。
 *
 * @param rows - 待推送清单
 * @returns 已翻译的摘要
 */
export function pushSummary(rows: readonly PendingRow[]): string {
  const byEntity = new Map<string, Map<PendingOperation, number>>();
  for (const row of rows) {
    const counts = byEntity.get(row.entity) ?? new Map<PendingOperation, number>();
    counts.set(row.operation, (counts.get(row.operation) ?? 0) + 1);
    byEntity.set(row.entity, counts);
  }
  return [...byEntity.entries()]
    .map(([entity, counts]) => {
      const parts = operationOrder
        .filter(operation => counts.has(operation))
        .map(operation => tx('{v0} {v1}', { v0: tx(operationLabels[operation]), v1: counts.get(operation)! }));
      // 实体标签是中文原文（`labels.ts`），写进占位符之前先经词条表翻译，英文界面里不留中文（ADMIN-US-262 AC#9）
      return tx('{v0}：{v1}', { v0: tx(entityText(entity)), v1: parts.join(tx('、')) });
    })
    .join(tx('；'));
}

/**
 * 按实体分组的待推送清单：组标题写明条数，组内一条记录一行（`push-record-row`），展开是字段的改前 → 改后。送审对话框
 * （ADMIN-US-262）用它写明将推送的记录。
 *
 * @param rows - 待推送清单（一条记录一行）
 * @param schema - 数据模式清单；没有时显示原名
 * @returns 各实体一组
 */
export function recordGroups(rows: readonly PendingRow[], schema: SchemaManifest | undefined): HTMLElement[] {
  const model = schema ? schemaModel(schema) : undefined;
  const byEntity = new Map<string, PendingRow[]>();
  for (const row of rows) byEntity.set(row.entity, [...(byEntity.get(row.entity) ?? []), row]);
  return [...byEntity.entries()].map(([entity, rows]) => {
    const section = element('section', '', 'space-y-1');
    section.append(
      element('h3', tx('{v0}（{v1}）', { v0: tx(entityText(entity)), v1: rows.length }), 'text-sm font-semibold', true)
    );
    const list = element('ul', '', 'space-y-1');
    section.append(list);
    let shown = 0;
    const more = button('显示更多', () => showMore(), false, { tone: 'ghost', size: 'xs' });
    const showMore = () => {
      const next = rows.slice(shown, shown + pushRecordsPageSize);
      list.append(...next.map(row => rowItem(row, schema, model?.entity(entity))));
      shown += next.length;
      if (shown >= rows.length) more.remove();
    };
    showMore();
    if (shown < rows.length) section.append(more);
    return section;
  });
}

/** 一行：记录显示名与操作，展开后是字段的改前 → 改后。 */
function rowItem(
  row: PendingRow,
  schema: SchemaManifest | undefined,
  entity: Parameters<typeof titleOf>[0]
): HTMLElement {
  const item = element('li', '', 'rounded-box border border-base-300 px-3 py-2 text-sm');
  item.dataset['testid'] = 'push-record-row';
  item.dataset['entity'] = row.entity;
  item.dataset['recordId'] = row.recordId;
  item.dataset['operation'] = row.operation;
  const details = element('details');
  const summary = element('summary', '', 'cursor-pointer');
  const fields = { ...(row.before ?? {}), ...(row.after ?? {}) } as Record<string, string | number | boolean | null>;
  const name = element('span', titleOf(entity, row.recordId, { entity: row.entity, fields }), 'font-medium', true);
  name.dataset['userContent'] = 'true';
  summary.append(name, element('span', ' · ', '', true), element('span', operationLabels[row.operation]));
  details.append(summary, changes(row, schema));
  item.append(details);
  return item;
}

function changes(row: PendingRow, schema: SchemaManifest | undefined): HTMLElement {
  const list = element('ul', '', 'mt-1 space-y-0.5 ps-4 text-base-content/80');
  if (row.operation === 'insert-delete') {
    list.append(element('li', '推送后云端不留这条记录'));
    return list;
  }
  // 系统字段（更新时间等）不算改动、改前与改后都是空值的字段也没有可核对的，不列出；一个都不剩时同样写明没有字段差异
  const fields = listedFields(row, schema ? systemFieldOf(schema) : () => false);
  if (!fields.length) {
    list.append(element('li', '没有字段差异'));
    return list;
  }
  for (const name of fields) {
    const label = schema ? tx(fieldText(schema, row.entity, name)) : name;
    const before = row.before ? show(schema, row.entity, name, row.before[name]) : '—';
    const after = row.after ? show(schema, row.entity, name, row.after[name]) : '—';
    list.append(element('li', tx('{v0}：{v1} → {v2}', { v0: label, v1: before, v2: after }), '', true));
  }
  return list;
}

function show(schema: SchemaManifest | undefined, entity: string, field: string, value: unknown): string {
  if (value === undefined || value === null) return '—';
  return schema ? String(displayValue(schema, entity, field, value as never)) : String(value);
}
