/**
 * 导出修改清单（ADMIN-US-234 AC#4）：把未推送清单生成 CSV（UTF-8，带 BOM）并在浏览器本地下载，不经服务端、不改任何修改与计数。
 *
 * @remarks
 * 清单与「我的修改」页的修改页签（ADMIN-US-229、ADMIN-US-231）、推送并送审的对话框是同一份数据（`foldPending()` 折叠的净变更），
 * 记录显示名与取值的写法同页面（`pending-text.ts`）。每行一个字段变化；新增后删除与没有字段差异的修改各占一行、字段为空。
 * 以公式字符开头的单元格前加单引号，防止表格软件当公式执行（CSV 注入的常规做法）。
 */
import type { SchemaManifest } from '../model.js';
import { systemFieldOf } from '../schema.js';
import { entityText, fieldText } from './labels.js';
import { listedFields, type PendingRow } from './pending-rows.js';
import { operationLabels, recordName, shownValue } from './pending-text.js';
import { tx } from './translate.js';

/** 一条分支的未推送清单。 */
export interface ExportBranch {
  /** 分支名（用户内容） */
  readonly name: string;
  /** 折叠后的清单：一条记录一行 */
  readonly rows: readonly PendingRow[];
}

/** 列名（中文原文，经 `tx()`）。 */
const columns = ['分支', '实体', '记录', '操作', '字段', '改前', '改后'];

/** UTF-8 的字节序标记：表格软件据此按 UTF-8 打开。 */
const bom = String.fromCodePoint(0xfeff);

/** 表格软件会当公式执行的开头字符。 */
const formulaStart = /^[=+\-@\t\r]/;

/** 一个单元格：防公式注入，含逗号、引号或换行时加引号。 */
function cell(value: string): string {
  const safe = formulaStart.test(value) ? `'${value}` : value;
  return /[",\r\n]/.test(safe) ? `"${safe.replaceAll('"', '""')}"` : safe;
}

/** 一条记录的各行：每个字段变化一行；没有可列的字段时一行、字段为空。 */
function recordLines(branch: string, row: PendingRow, schema: SchemaManifest | undefined): string[][] {
  const head = [branch, tx(entityText(row.entity)), recordName(row, schema), tx(operationLabels[row.operation])];
  const fields = listedFields(row, schema ? systemFieldOf(schema) : () => false);
  if (!fields.length) return [[...head, '', '', '']];
  return fields.map(field => [
    ...head,
    tx(schema ? fieldText(schema, row.entity, field) : field),
    shownValue(schema, row.entity, field, row.before?.[field], ''),
    shownValue(schema, row.entity, field, row.after?.[field], '')
  ]);
}

/**
 * 生成 CSV：表头一行，之后按分支、记录、字段逐行；行尾 CRLF，开头带 UTF-8 BOM（表格软件据此按 UTF-8 打开）。
 *
 * @param branches - 各分支的清单，按导出顺序
 * @param schema - 数据模式清单（实体、字段标签与取值的写法）
 * @returns 文件内容
 */
export function unpushedCsv(branches: readonly ExportBranch[], schema: SchemaManifest | undefined): string {
  const lines = [
    columns.map(name => tx(name)),
    ...branches.flatMap(branch => branch.rows.flatMap(row => recordLines(branch.name, row, schema)))
  ];
  return `${bom}${lines.map(line => line.map(cell).join(',')).join('\r\n')}\r\n`;
}

/**
 * 导出文件名：「修改清单」、分支名（只有一条分支时）与本机日期；文件名里不能用的字符换成下划线。
 *
 * @param branches - 导出的分支名
 * @param now - 导出时间
 * @returns 文件名
 */
export function exportFileName(branches: readonly string[], now = new Date()): string {
  const pad = (value: number) => String(value).padStart(2, '0');
  const date = `${now.getFullYear()}-${pad(now.getMonth() + 1)}-${pad(now.getDate())}`;
  const parts = [tx('修改清单'), ...(branches.length === 1 ? [branches[0]] : []), date];
  return `${parts.map(part => part.replace(/[\\/:*?"<>|\s]+/g, '_')).join('-')}.csv`;
}

/**
 * 在浏览器本地下载：生成 Blob、经临时链接触发下载后释放；不发任何网络请求。
 *
 * @param branches - 各分支的清单
 * @param schema - 数据模式清单
 */
export function downloadUnpushed(branches: readonly ExportBranch[], schema: SchemaManifest | undefined): void {
  const blob = new Blob([unpushedCsv(branches, schema)], { type: 'text/csv;charset=utf-8' });
  const url = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.href = url;
  link.download = exportFileName(branches.map(branch => branch.name));
  link.hidden = true;
  document.body.append(link);
  link.click();
  link.remove();
  URL.revokeObjectURL(url);
}
