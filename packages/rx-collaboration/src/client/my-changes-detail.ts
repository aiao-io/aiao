/**
 * 「我的修改」页改动的详情（2026-12-11 用户要求修改页签与历史页签复用改动的分类与详情）：选中那条记录的头部（名称、实体、操作，右边是工具）、
 * 字段的改前 → 改后，以及「查看这个版本的完整数据」。修改页签（待推送的记录）与历史页签（版本里改动的记录）共用这一份，各自把自己的数据换成
 * {@link FieldLine} 交进来。
 *
 * @remarks
 * 取值已经是界面文字（空值写「—」、布尔写是 / 否、关联写对方的显示名），这里只管排版。改动的字段改前标红、改后标绿；没改的字段（历史页签里作上下文）
 * 两边相同、颜色淡一些。完整数据是只读的记录表（`records-view.ts`），按实体分表；修改页签的完整数据是云端基线版本叠上未推送的修改。
 */
import type { Records, SchemaManifest } from '../model.js';
import { systemFieldOf } from '../schema.js';
import { badge, button, element, tableFrame, userElement, type BadgeTone } from './elements.js';
import { fieldText } from './labels.js';
import { listedFields, type PendingOperation, type PendingRow } from './pending-rows.js';
import { operationLabels, recordName, shownValue } from './pending-text.js';
import { readOnlyRecords } from './records-view.js';
import { tx } from './translate.js';

/** 记录的操作在界面上的写法：文字与徽标的颜色（新增绿、修改黄、删除红）。 */
export const operations: Readonly<Record<PendingOperation, { readonly label: string; readonly tone: BadgeTone }>> = {
  insert: { label: operationLabels.insert, tone: 'success' },
  update: { label: operationLabels.update, tone: 'warning' },
  delete: { label: operationLabels.delete, tone: 'error' },
  'insert-delete': { label: operationLabels['insert-delete'], tone: 'ghost' }
};

/** 详情里的一行字段：改前与改后的界面文字，以及它是不是改动的字段（没改的作上下文，两边相同）。 */
export interface FieldLine {
  /** 字段名（`data-field`） */
  readonly name: string;
  /** 字段标签（已翻译） */
  readonly label: string;
  /** 改前、改后的取值（界面文字，用户数据原样） */
  readonly before: string;
  readonly after: string;
  readonly changed: boolean;
}

/**
 * 待推送的一行要列出的字段（`listedFields()`：系统字段不算改动，改前与改后都是空值的字段不列），改前与改后都是改动。
 *
 * @param row - 清单里的一行
 * @param schema - 数据模式清单；还没有时字段标签与取值都用原样
 * @returns 字段行，按字段名排序
 */
export function pendingFieldLines(row: PendingRow, schema: SchemaManifest | undefined): FieldLine[] {
  return listedFields(row, schema ? systemFieldOf(schema) : () => false).map(name => ({
    name,
    label: tx(schema ? fieldText(schema, row.entity, name) : name),
    before: shownValue(schema, row.entity, name, row.before?.[name], '—'),
    after: shownValue(schema, row.entity, name, row.after?.[name], '—'),
    changed: true
  }));
}

/**
 * 详情顶部的一行：左边是标题（记录名、实体、操作，或别的说明），最右边是工具（「查看这个版本的完整数据」、「隐藏相同项」等）。
 *
 * @param title - 左边的元素
 * @param tools - 右边的工具，没有时右边是空的
 * @returns 头部（`data-testid="my-changes-detail-head"`）
 */
export function detailHead(title: readonly HTMLElement[], tools: readonly HTMLElement[] = []): HTMLElement {
  const head = element('div', '', 'flex min-w-0 items-center gap-2 border-b border-base-300 bg-base-200/60 px-4 py-2');
  head.dataset['testid'] = 'my-changes-detail-head';
  const left = element('div', '', 'flex min-w-0 flex-1 flex-wrap items-center gap-2');
  left.append(...title);
  head.append(left, ...tools);
  return head;
}

/**
 * 详情里的一句说明（没有字段差异、需要联网等）。
 *
 * @param text - 中文原文，经词条表翻译
 * @returns 说明
 */
export function detailNote(text: string): HTMLElement {
  return element('p', text, 'rounded-box bg-base-200 px-4 py-3 text-sm text-base-content/70');
}

/** {@link recordDetail} 的选项。 */
export interface RecordDetailOptions {
  /** 头部左边的记录名（页面决定它是不是链接） */
  readonly title: HTMLElement;
  /** 实体的显示名（已翻译） */
  readonly entity: string;
  readonly operation: PendingOperation;
  /** 要列的字段 */
  readonly fields: readonly FieldLine[];
  /** 没有字段可列时的说明（中文原文，经词条表翻译） */
  readonly empty: string;
  /** 字段表上方的提示 */
  readonly notes?: readonly HTMLElement[];
  /** 头部最右边的工具 */
  readonly tools?: readonly HTMLElement[];
}

/**
 * 一条记录的详情：头部加字段的改前 → 改后。
 *
 * @param options - 记录名、实体、操作与字段，以及头部的工具
 * @returns 详情（`data-testid="my-changes-record"`），填满所在的栏、字段表自己滚动
 */
export function recordDetail(options: RecordDetailOptions): HTMLElement {
  const { operation } = options;
  const node = element('section', '', 'flex min-h-0 min-w-0 flex-1 flex-col');
  node.dataset['testid'] = 'my-changes-record';
  node.dataset['operation'] = operation;
  const head = detailHead(
    [
      options.title,
      element('span', options.entity, 'text-xs text-base-content/70', true),
      badge(operations[operation].label, operations[operation].tone)
    ],
    options.tools
  );
  const body = element('div', '', 'flex min-h-0 min-w-0 flex-1 flex-col gap-3 overflow-auto p-4');
  body.append(
    ...(options.notes ?? []),
    options.fields.length ? fieldTable(options.fields, tx('字段差异'), 'fields') : detailNote(options.empty)
  );
  node.append(head, body);
  return node;
}

/**
 * 一行待推送记录的字段差异（放弃修改的确认框里逐条列出）：改前 → 改后的字段表；新增后又删除、没有字段差异时是一句说明。
 *
 * @param row - 清单里的一行
 * @param schema - 数据模式清单
 * @returns 字段表或说明
 */
export function pendingFieldChanges(row: PendingRow, schema: SchemaManifest | undefined): HTMLElement {
  if (row.operation === 'insert-delete') return detailNote('推送后云端不留这条记录');
  const fields = pendingFieldLines(row, schema);
  return fields.length ?
      fieldTable(fields, tx('{v0} 的字段差异', { v0: recordName(row, schema) }), row.key)
    : detailNote('没有字段差异');
}

/** 字段表：字段、改前、改后三列，没改的字段（上下文）颜色淡一些、不标红绿。 */
function fieldTable(fields: readonly FieldLine[], label: string, key: string): HTMLElement {
  const table = element('table', '', 'table table-sm');
  const head = element('thead');
  const labels = element('tr');
  for (const label of ['字段', '改前', '改后']) labels.append(element('th', label));
  head.append(labels);
  const body = element('tbody');
  for (const line of fields) body.append(fieldLine(line));
  table.append(head, body);
  return tableFrame(table, label, key);
}

function fieldLine(line: FieldLine): HTMLElement {
  const tr = element('tr', '', line.changed ? '' : 'text-base-content/70');
  tr.dataset['testid'] = 'my-changes-field';
  tr.dataset['field'] = line.name;
  tr.dataset['changed'] = String(line.changed);
  tr.append(
    element('td', line.label, 'font-medium'),
    userElement('td', line.before, line.changed ? 'break-all bg-error/10' : 'break-all'),
    userElement('td', line.after, line.changed ? 'break-all bg-success/10' : 'break-all')
  );
  return tr;
}

/**
 * 「查看这个版本的完整数据」开关（`aria-pressed`）：按下时换成只读的完整数据，按钮写「查看改动的记录」，再点回来。
 *
 * @param on - 正在看完整数据
 * @param toggle - 点按钮
 * @returns 按钮
 */
export function fullDataToggle(on: boolean, toggle: () => void): HTMLElement {
  const node = button(on ? '查看改动的记录' : '查看这个版本的完整数据', toggle, false, {
    tone: 'ghost',
    size: 'xs',
    icon: on ? 'file-diff' : 'database',
    testid: 'my-changes-full-data'
  });
  node.dataset['focusKey'] = 'full-data';
  node.setAttribute('aria-pressed', String(on));
  return node;
}

/**
 * 只读的完整数据：每个实体一张表，用户数据原样显示。
 *
 * @param records - 这个版本的全部记录
 * @param schema - 数据模式清单
 * @returns 完整数据（`data-testid="my-changes-full"`），填满所在的栏、自己滚动
 */
export function fullDataView(records: Records, schema: SchemaManifest): HTMLElement {
  const node = element('div', '', 'min-h-0 min-w-0 flex-1 overflow-auto p-4');
  node.dataset['testid'] = 'my-changes-full';
  node.append(readOnlyRecords(records, schema));
  return node;
}
