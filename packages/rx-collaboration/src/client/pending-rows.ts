/**
 * 待推送清单（ADMIN-US-229、契约 C07）：把「云端尚未确认的本机版本里的变更」与「工作树条目」按实体与记录标识折成一条记录一行，
 * 带操作、改前与改后。↑N 取它的行数，「我的修改」的清单、推送并送审的对话框与导出用同一次读取的结果渲染。
 *
 * @remarks
 * 平台不做值级归零：把字段改回原值的记录仍是一个条目，这里照列并标明没有字段差异（`unchanged`），保证行数等于徽标数。
 * 版本里新增、工作树里又删除的记录占一行，操作为「新增后删除」（推送后云端不留这条记录）；版本里删除、工作树里又以同一标识
 * 新增的，改前取删除前的值、改后取新值，操作为「修改」。
 * 清单里要列的字段另算（{@link listedFields}，2026-12-11 用户拍板）：两边都是空值（{@link isEmptyValue}，界面上都写「—」）的字段不算差异——
 * 新增一条没填数据的记录，字段在改前与改后都是「—」，没有什么可核对的。折叠结果里的 `fields` 不动，恢复本机副本等要照原样重放修改的地方读它。
 */

import type { SystemField } from '../schema.js';
import type { TeamWorkingTree } from './team-database.js';

/** 一处变更：平台工作树条目或版本里的变更单元，字段是协作读的那几个。 */
export interface PendingUnit {
  readonly namespace: string;
  readonly entity: string;
  readonly entityId: string;
  readonly operation: 'insert' | 'update' | 'delete';
  readonly patch: Readonly<Record<string, unknown>> | null;
  readonly inversePatch: Readonly<Record<string, unknown>> | null;
}

/** 折叠后的操作。 */
export type PendingOperation = 'insert' | 'update' | 'delete' | 'insert-delete';

/** 待推送清单里的一行：一条记录。 */
export interface PendingRow {
  /** `命名空间:实体:记录标识` */
  readonly key: string;
  readonly entity: string;
  readonly recordId: string;
  readonly operation: PendingOperation;
  /** 改前（新增时为 null）：只含这些变更碰到的字段 */
  readonly before: Readonly<Record<string, unknown>> | null;
  /** 改后（删除与新增后删除时为 null） */
  readonly after: Readonly<Record<string, unknown>> | null;
  /** 改前与改后取值不同的字段（新增与删除时是全部字段）；清单里要列出的见 {@link listedFields} */
  readonly fields: readonly string[];
  /** 修改了却没有字段差异（字段改回了原值） */
  readonly unchanged: boolean;
}

interface Accumulator {
  readonly first: PendingUnit;
  last: PendingUnit;
  before: Record<string, unknown> | null;
  after: Record<string, unknown> | null;
}

/**
 * 按发生顺序折叠变更（版本里的变更在前，工作树条目在后）。
 *
 * @param units - 变更，按发生先后排列
 * @returns 一条记录一行，按实体、记录标识排序
 */
export function foldPending(units: readonly PendingUnit[]): PendingRow[] {
  const byKey = new Map<string, Accumulator>();
  for (const unit of units) {
    const key = `${unit.namespace}:${unit.entity}:${unit.entityId}`;
    const current = byKey.get(key);
    if (!current) byKey.set(key, start(unit));
    else apply(current, unit);
  }
  return [...byKey.entries()]
    .map(([key, value]) => toRow(key, value))
    .sort((a, b) => a.entity.localeCompare(b.entity) || a.recordId.localeCompare(b.recordId));
}

/** 一次读到的某个版本之后的本机内容（{@link readPendingParts}）。 */
export interface PendingParts {
  /** 读的是哪条平台分支；两次读库之间另一个标签页切走了、各读到一条时没有：这样的读数不作数 */
  readonly branchId?: string;
  /** 这个版本之后的本机版本，父在前 */
  readonly commits: Awaited<ReturnType<TeamWorkingTree['exportCommits']>>['commits'];
  /** 工作树条目 */
  readonly entries: Awaited<ReturnType<TeamWorkingTree['diff']>>['entries'];
}

/**
 * 读当前分支上某个版本之后的本机版本与工作树条目。
 *
 * @remarks
 * 是两次读库，各标签页共用一个库，中间插得进别的标签页的动作。先读工作树、后读版本：中间把工作树存成了版本，修改在两边各出现一次，
 * 按记录折叠仍算一条；反过来读就两边都没有，读成没有修改。
 *
 * @param tree - 团队库的工作树
 * @param after - 从哪个版本之后读起，多数时候是云端已确认的头
 */
export async function readPendingParts(
  tree: Pick<TeamWorkingTree, 'diff' | 'exportCommits'>,
  after: string
): Promise<PendingParts> {
  const { branchId, entries } = await tree.diff();
  const page = await tree.exportCommits({ afterCommitId: after });
  return { branchId: page.branchId === branchId ? branchId : undefined, commits: page.commits, entries };
}

/** 读到的变更按发生先后排列：版本里的在前，工作树条目在后。 */
export const pendingUnits = ({ commits, entries }: Pick<PendingParts, 'commits' | 'entries'>): PendingUnit[] => [
  ...commits.flatMap(commit => commit.units),
  ...entries
];

/**
 * 某个版本之后的修改有几条：它后面的版本里的变更加上工作树条目，一条记录算一条（口径同 {@link foldPending}）。
 *
 * @param commits - 一段连续的版本，父在前
 * @param head - 从哪个版本之后算起；不在这段版本里（是它的起点）时整段都算
 * @param entries - 工作树条目
 * @returns 条数
 */
export function pendingAfter(
  commits: readonly { readonly commitId: string; readonly units: readonly PendingUnit[] }[],
  head: string,
  entries: readonly PendingUnit[]
): number {
  const later = commits.slice(commits.findIndex(commit => commit.commitId === head) + 1);
  return foldPending([...later.flatMap(commit => commit.units), ...entries]).length;
}

function start(unit: PendingUnit): Accumulator {
  return {
    first: unit,
    last: unit,
    before: unit.operation === 'insert' ? null : { ...unit.inversePatch },
    after: unit.operation === 'delete' ? null : { ...unit.patch }
  };
}

/** 后一处变更叠上去：改前保留最早的取值（只补此前没碰过的字段），改后取最新的。 */
function apply(current: Accumulator, unit: PendingUnit): void {
  current.last = unit;
  if (current.before) {
    for (const [field, value] of Object.entries(unit.inversePatch ?? {}))
      if (!(field in current.before)) current.before[field] = value;
  }
  current.after =
    unit.operation === 'delete' ? null : { ...(unit.operation === 'insert' ? {} : current.after), ...unit.patch };
}

function toRow(key: string, value: Accumulator): PendingRow {
  const { first, last } = value;
  const operation = operationOf(first.operation, last.operation);
  const before = operation === 'insert' || operation === 'insert-delete' ? null : value.before;
  const after = operation === 'delete' || operation === 'insert-delete' ? null : value.after;
  const fields = changedFields(before, after);
  return {
    key,
    entity: first.entity,
    recordId: first.entityId,
    operation,
    before,
    after,
    fields,
    unchanged: operation === 'update' && fields.length === 0
  };
}

function operationOf(first: PendingUnit['operation'], last: PendingUnit['operation']): PendingOperation {
  if (first === 'insert') return last === 'delete' ? 'insert-delete' : 'insert';
  if (last === 'delete') return 'delete';
  return 'update';
}

/**
 * 空值：`undefined`、`null`、空串。界面上取值为空都写「—」（`shownValue()`），清单里据此认出两边都是空值的字段。
 *
 * @param value - 字段的取值
 * @returns 是空值
 */
export function isEmptyValue(value: unknown): boolean {
  return value === undefined || value === null || value === '';
}

function changedFields(
  before: Readonly<Record<string, unknown>> | null,
  after: Readonly<Record<string, unknown>> | null
): string[] {
  const names = new Set([...Object.keys(before ?? {}), ...Object.keys(after ?? {})]);
  return [...names]
    .filter(name => !before || !after || JSON.stringify(before[name] ?? null) !== JSON.stringify(after[name] ?? null))
    .sort();
}

/**
 * 清单里要列出的字段（「我的修改」的详情、推送弹窗与导出共用）：取值有差异、不是系统字段，而且改前与改后不都是空值。
 * 系统字段（更新时间一类，平台每次保存都带）不算改动；两边都是空值（空串与 `null` 互改，或新增、删除时本来就没填的字段，界面上都是「—」）
 * 没有可核对的差异（2026-12-11）。新增后删除与没有字段差异的修改（`unchanged`）没有字段可列。
 *
 * @param row - 清单里的一行
 * @param isSystem - 系统字段的判定（按数据模式清单的 `systemFieldOf()`）；还没有清单时传 `() => false`
 * @returns 要列出的字段，按字段名排序
 */
export function listedFields(row: PendingRow, isSystem: SystemField): string[] {
  if (row.operation === 'insert-delete' || row.unchanged) return [];
  return row.fields.filter(
    name => !isSystem(row.entity, name) && !(isEmptyValue(row.before?.[name]) && isEmptyValue(row.after?.[name]))
  );
}

/**
 * 一行是不是「相同项」：没有可列的字段（{@link listedFields}）。修改过，字段却改回了原值，行里只剩更新时间一类的系统字段在变
 * （平台的修改单元每次保存都带着这一刻的 `updatedAt`，见 `EntityModel.system`，所以改回原值的行的 `fields` 里仍有它，`unchanged` 为假）；
 * 新增一条没填数据的记录（2026-12-11）与删除一条没有数据的记录同理：字段两边都是空值，没有可核对的差异。
 * 新增后删除不是，它的详情写「推送后云端不留这条记录」。「我的修改」的「隐藏相同项」与详情里的「没有字段差异」认的是同一件事。
 *
 * @param row - 清单里的一行
 * @param isSystem - 系统字段的判定（按数据模式清单的 `systemFieldOf()`）；还没有清单时传 `() => false`，只有没有任何字段差异的才算
 * @returns 是相同项
 */
export function isSameRow(row: PendingRow, isSystem: SystemField): boolean {
  return row.operation !== 'insert-delete' && listedFields(row, isSystem).length === 0;
}
