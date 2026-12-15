/**
 * 接替留痕的两样计算（ADMIN-US-257 步骤三，契约 C09 接替、C03 修订第 ④ 项）：服务端与浏览器共用的纯函数，只读给定的几份记录与主干变更，
 * 不访问存储。
 *
 * - {@link overridesOf}「覆盖了主干的更新」：分支净变更里的某个字段，主干在「原起点 → 分支起点」那一段也改过，就是一处覆盖；整条记录的两种
 *   情形也算（分支删除了主干改过的记录、分支重新建了主干已删除的记录）。系统字段不算。原起点为空或等于起点（从未更新过）时结果为空。
 * - {@link compareUpdate}「与更新前相比」：按被接替分支的起点 B、分支头 S 与新起点 T′ 做一次不带选择的三方合并得出期望结果，冲突位置上
 *   接替分支头 A 取什么都算作者的裁决；其余位置上 A 与期望不同的归成三类：更新时新增、消失、取值不同。
 */
import type { ChangeSet, DataRow, Records, Value } from './model.js';
import { canonical, mergeRecords, rowAt } from './records.js';
import type { SystemField } from './schema.js';

/** 留痕里一处的取值：字段值；整条记录的情形为整行；没有这条记录或这个字段为 null。 */
export type TraceValue = Value | DataRow | null;

/** 一处「覆盖了主干的更新」。 */
export interface OverrideMark {
  readonly recordId: string;
  readonly entity: string;
  /** 字段；整条记录的情形为 null */
  readonly field: string | null;
  /** 原起点时的取值 */
  readonly origin: TraceValue;
  /** 被覆盖的主干值：分支起点时的取值 */
  readonly main: TraceValue;
  /** 主干上最后改它的版本（标识、说明与作者，界面写作「合并：〈变更请求标题〉」并标合并人）；那一段里找不到改它的版本时为 null */
  readonly version: MainVersion | null;
}

/** 主干上的一个版本：标识、服务端写下的说明与作者（合并人）。 */
export interface MainVersion {
  readonly id: string;
  readonly message: string;
  readonly authorId: string | null;
}

/** 主干上一个版本与它的变更（沿第一父链，由旧到新排列）。 */
export interface MainStep extends MainVersion {
  readonly changes: readonly ChangeSet[];
}

/** {@link overridesOf} 的输入：三处只含分支净变更涉及记录的内容，加上主干在原起点与起点之间各版本的变更。 */
export interface OverrideInput {
  /** 原起点时的内容 */
  readonly origin: Records;
  /** 分支起点时的内容 */
  readonly base: Records;
  /** 分支头的内容 */
  readonly head: Records;
  /** 主干在「原起点 → 分支起点」之间的版本，由旧到新 */
  readonly steps: readonly MainStep[];
  readonly system: SystemField;
}

const same = (a: unknown, b: unknown) => canonical(a) === canonical(b);
const valueOf = (row: DataRow | undefined, field: string): Value | null => row?.fields[field] ?? null;
const fieldsOf = (...rows: (DataRow | undefined)[]) => [
  ...new Set(rows.flatMap(row => Object.keys(row?.fields ?? {})))
];

/** 主干那一段里最后改这条记录（给了字段时只看改到这个字段的）的版本。 */
function lastStep(steps: readonly MainStep[], recordId: string, field: string | null): MainVersion | null {
  for (const step of steps.toReversed()) {
    const hit = step.changes.some(
      change =>
        change.entityId === recordId &&
        (field === null || change.operation !== 'update' || Object.hasOwn(change.patch ?? {}, field))
    );
    if (hit) return { id: step.id, message: step.message, authorId: step.authorId };
  }
  return null;
}

/** 整条记录的两种覆盖：分支删除了主干改过的记录；分支重新建了主干已删除的记录。 */
function wholeRecord(input: OverrideInput, id: string): OverrideMark | null {
  const origin = rowAt(input.origin, id);
  const base = rowAt(input.base, id);
  const head = rowAt(input.head, id);
  const deletedChanged = base && !head && origin && !same(origin, base);
  const recreated = origin && !base && head;
  if (!deletedChanged && !recreated) return null;
  const entity = (head ?? base ?? origin).entity;
  return { recordId: id, entity, field: null, origin, main: base ?? null, version: lastStep(input.steps, id, null) };
}

/**
 * 「覆盖了主干的更新」（ADMIN-US-257 AC#2、AC#3、AC#5）。只在三处都有这条记录时逐字段比较；按记录标识与字段排序。
 *
 * @param input - 原起点、起点与分支头的内容，主干那一段的变更与系统字段判定
 * @returns 各处覆盖
 */
export function overridesOf(input: OverrideInput): OverrideMark[] {
  const marks: OverrideMark[] = [];
  const ids = [...new Set([...Object.keys(input.base), ...Object.keys(input.head)])].sort();
  for (const id of ids) {
    const origin = rowAt(input.origin, id);
    const base = rowAt(input.base, id);
    const head = rowAt(input.head, id);
    if (!origin || !base || !head) {
      const whole = wholeRecord(input, id);
      if (whole) marks.push(whole);
      continue;
    }
    for (const field of fieldsOf(base, head).sort()) {
      if (input.system(head.entity, field)) continue;
      const branchChanged = !same(valueOf(base, field), valueOf(head, field));
      if (!branchChanged || same(valueOf(origin, field), valueOf(base, field))) continue;
      marks.push({
        recordId: id,
        entity: head.entity,
        field,
        origin: valueOf(origin, field),
        main: valueOf(base, field),
        version: lastStep(input.steps, id, field)
      });
    }
  }
  return marks;
}

/** 「与更新前相比」的一处不一致的类别。 */
export type CompareKind = 'added' | 'missing' | 'changed';

/** 「与更新前相比」的一处不一致。 */
export interface CompareMark {
  readonly kind: CompareKind;
  readonly recordId: string;
  readonly entity: string;
  /** 字段；整条记录为 null */
  readonly field: string | null;
  /** 更新前的取值：按被接替分支的修改与新起点合并出的期望值 */
  readonly before: TraceValue;
  /** 接替分支头的取值 */
  readonly after: TraceValue;
}

/** {@link compareUpdate} 的输入：四处只含原分支与接替版本改动到的记录的内容。 */
export interface CompareInput {
  /** 被接替分支的起点 B */
  readonly base: Records;
  /** 被接替分支的头 S */
  readonly source: Records;
  /** 新起点 T′ */
  readonly target: Records;
  /** 接替分支的头 A */
  readonly after: Records;
  readonly system: SystemField;
}

/** 一个位置（整条记录或字段）上 A 相对期望与 T′ 的类别；一致时为 null。 */
function kindAt(expected: unknown, target: unknown, after: unknown): CompareKind | null {
  if (same(expected, after)) return null;
  if (same(expected, target)) return 'added';
  return same(after, target) ? 'missing' : 'changed';
}

/** 一条记录上的不一致：整条记录有无不同时记一处整条记录，否则逐字段比较。 */
function recordMarks(
  id: string,
  rows: { expected?: DataRow; target?: DataRow; after?: DataRow },
  conflicted: ReadonlySet<string>,
  system: SystemField
): CompareMark[] {
  const { expected, target, after } = rows;
  if (conflicted.has(`${id}/$record`)) return [];
  const entity = (after ?? expected ?? target)?.entity ?? '';
  if (!expected || !after) {
    const kind = kindAt(expected ?? null, target ?? null, after ?? null);
    return kind ? [{ kind, recordId: id, entity, field: null, before: expected ?? null, after: after ?? null }] : [];
  }
  return fieldsOf(expected, after)
    .sort()
    .filter(field => !system(entity, field) && !conflicted.has(`${id}/${field}`))
    .flatMap(field => {
      const kind = kindAt(valueOf(expected, field), valueOf(target, field), valueOf(after, field));
      if (!kind) return [];
      return [{ kind, recordId: id, entity, field, before: valueOf(expected, field), after: valueOf(after, field) }];
    });
}

/**
 * 「与更新前相比」（ADMIN-US-257 AC#4）：期望结果是 `mergeRecords(B, S, T′, [])`，冲突位置不计；其余位置上接替分支头与期望不同的，按与 T′ 的
 * 关系归类——A 有、期望与 T′ 一样（更新时新增）；期望有、A 与 T′ 一样（消失）；其余为取值不同。按记录标识与字段排序。
 *
 * @param input - B、S、T′、A 与系统字段判定
 * @returns 各处不一致；与更新前一致时为空
 */
export function compareUpdate(input: CompareInput): CompareMark[] {
  const merged = mergeRecords(input.base, input.source, input.target, [], input.system);
  const conflicted = new Set(merged.conflicts.map(conflict => conflict.key));
  const ids = [...new Set([...Object.keys(merged.records), ...Object.keys(input.after)])].sort();
  return ids.flatMap(id =>
    recordMarks(
      id,
      { expected: rowAt(merged.records, id), target: rowAt(input.target, id), after: rowAt(input.after, id) },
      conflicted,
      input.system
    )
  );
}

/** 每类明细至多保存的处数（超出只记总数）。 */
export const compareDetailLimit = 500;

/** 存下的「与更新前相比」：三类的总数与明细（每类至多 {@link compareDetailLimit} 处）。 */
export interface CompareSummary {
  readonly counts: Readonly<Record<CompareKind, number>>;
  readonly marks: readonly CompareMark[];
}

/**
 * 把比对结果压成存下的形状：三类各自的总数，明细每类只留前 {@link compareDetailLimit} 处。
 *
 * @param marks - {@link compareUpdate} 的结果
 * @returns 总数与截断后的明细
 */
export function compareSummary(marks: readonly CompareMark[]): CompareSummary {
  const kinds: CompareKind[] = ['added', 'missing', 'changed'];
  const counts = { added: 0, missing: 0, changed: 0 };
  for (const mark of marks) counts[mark.kind]++;
  return {
    counts,
    marks: kinds.flatMap(kind => marks.filter(mark => mark.kind === kind).slice(0, compareDetailLimit))
  };
}
