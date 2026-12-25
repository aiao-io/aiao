import type { AiaoRxUniqueViolationError } from '@aiao/rx';
import type { WorkingTreeDiffEntry } from '@aiao/rx-plugin-working-tree';
import { CollaborationError, demand, type DataRow, type Records, type SchemaManifest, type Value } from '../model.js';
import { canonical, mergeRecords, rowAt } from '../records.js';
import { schemaModel, systemFieldOf, uniqueValue, type EntityModel, type SchemaModel } from '../schema.js';
import { entityText, fieldText } from './labels.js';
import { titleOf } from './records-view.js';
import type { RecordChange, TeamDatabase, UniqueRule } from './team-database.js';
import { tx } from './translate.js';

/**
 * 把已推送分支上的未推送修改带到新分支（ADMIN-US-273）的三方判定：分支头（已推送的版本）、工作树（此刻的修改）与本机主干头，
 * 字段级判定复用协作包与服务端共用的 `mergeRecords()`（D-20）。一组修改要么整组带走、要么都不带；判定与重放都在内核里，
 * 三端没有各自的代码。
 */

/** 工作树里的一项修改（`diff()` 的条目）里判定要用的部分。 */
export type CarryEntry = Pick<WorkingTreeDiffEntry, 'entity' | 'entityId' | 'operation' | 'patch' | 'inversePatch'>;

/** 带不走的一项（ADMIN-US-273 AC#2～#4）。 */
export interface CarryProblem {
  /**
   * - `depends`：依赖本分支已推送的内容——改的记录、或这项修改新引用的记录，只在本分支已推送的版本里，本机主干上没有；
   * - `field`：与本机主干同一字段取值不同——这个字段在本机主干头上的取值与分支头不同，工作树也改了它；
   * - `record`：与本机主干整条记录对不上——一边删了另一边改了，或这项修改新引用的记录在本机主干上已经没有。
   */
  readonly kind: 'depends' | 'field' | 'record';
  readonly entity: string;
  readonly recordId: string;
  /** 记录显示名：实体标题字段的取值（用户内容），没有时是记录标识。 */
  readonly name: string;
  /** `field` 时的字段标签原文（未翻译）。 */
  readonly label?: string;
}

/** 三方判定的输入。 */
export interface CarryInput {
  /** 工作台的数据模式清单：记录字段、系统字段与标题字段。 */
  readonly schema: SchemaManifest;
  /** 工作树条目。 */
  readonly entries: readonly CarryEntry[];
  /** 工作树一侧：改过（未删除）的记录此刻在本分支上的取值（{@link readCurrent}）。 */
  readonly current: Records;
  /** 本机主干头一侧：改过的记录与它们新引用的记录在本机主干头上的取值（{@link readMain}）。 */
  readonly main: Records;
  /** 本分支已推送的版本里新增的记录标识（{@link pushedInserts}）。 */
  readonly added: ReadonlySet<string>;
}

/** 三方判定的结果：带不走的项（为空才能带走），能带走时要在新分支上按变更写入的修改。 */
export interface CarryJudgement {
  readonly problems: readonly CarryProblem[];
  readonly changes: readonly RecordChange[];
}

/** 一项修改在三处的样子：可比较的取值经 `uniqueValue()` 归一（布尔的 0 / 1、日期文本的不同写法归为一种）。 */
interface Sides {
  readonly entity: EntityModel;
  readonly id: string;
  readonly name: string;
  /** 工作树一侧读出的取值（写进新分支用的就是它）。 */
  readonly now: DataRow | undefined;
  readonly base: DataRow | undefined;
  readonly source: DataRow | undefined;
  readonly target: DataRow | undefined;
  /** 改的记录只在本分支已推送的版本里。 */
  readonly depends: boolean;
}

/**
 * 判定能不能把工作树的修改整组带到以本机主干头为起点的新分支，能带走时给出在新分支上要写入的修改。
 *
 * - 改的记录在本机主干头上不存在、是本分支已推送的版本里新增的，记为依赖已推送的内容；
 * - 其余记录用 `mergeRecords()` 做三方判定：起点是分支头（工作树条目的逆向补丁叠在此刻的取值上），来源是工作树，目标是本机主干头；
 *   同一字段两边都改了且取值不同记为同字段不一致，一边删了另一边改了记为整条记录不一致；
 * - 合并结果里这组修改新引用的记录（单值关联的外键）必须在本机主干头上、或由这组修改新建：只在本分支已推送的版本里的记为依赖，
 *   其余记为整条记录不一致。
 *
 * 能带走时，要写入的是合并结果相对本机主干头的差异：新增带工作树一侧的全部记录字段，修改只带与本机主干取值不同的字段（取值都来自
 * 工作树一侧），删除的记录在本机主干上还在时删除。
 *
 * @param input - 工作树条目、三处的取值与本分支已推送的版本里新增的记录
 * @returns 带不走的项与要写入的修改
 */
export function judgeCarry(input: CarryInput): CarryJudgement {
  const model = schemaModel(input.schema);
  const sides = input.entries.map(entry => sidesOf(model, input, entry));
  const problems: CarryProblem[] = sides.flatMap(side => (side.depends ? [problemOf(side, 'depends')] : []));
  const rest = sides.filter(side => !side.depends);
  const merged = mergeRecords(
    recordsOf(rest, 'base'),
    recordsOf(rest, 'source'),
    recordsOf(rest, 'target'),
    [],
    systemFieldOf(input.schema)
  );
  const byId = new Map(rest.map(side => [side.id, side] as const));
  for (const conflict of merged.conflicts) {
    const side = byId.get(conflict.recordId)!;
    problems.push(
      conflict.field === null ?
        problemOf(side, 'record')
      : { ...problemOf(side, 'field'), label: fieldText(input.schema, side.entity.entity, conflict.field) }
    );
  }
  const created = new Set(rest.filter(side => !side.base && side.source).map(side => side.id));
  for (const side of rest) {
    const missing = missingReference(side, rowAt(merged.records, side.id), input.main, created);
    if (missing !== undefined) problems.push(problemOf(side, input.added.has(missing) ? 'depends' : 'record'));
  }
  if (problems.length) return { problems, changes: [] };
  return { problems, changes: rest.flatMap(side => changeOf(side, rowAt(merged.records, side.id))) };
}

/**
 * 把同一组修改原样写回它们的起点（ADMIN-US-229：放回推不上去的版本）：起点没有别人的改动，不用判定，写入的就是此刻的取值相对起点的差异。
 *
 * @param input - 要写回的修改、它们此刻的取值与在起点上的取值
 * @returns 要写入的修改；改回了原值的不出现
 */
export function restoredChanges(input: Omit<CarryInput, 'added'>): RecordChange[] {
  const model = schemaModel(input.schema);
  return input.entries.flatMap(entry => {
    const side = sidesOf(model, { ...input, added: new Set() }, entry);
    return changeOf(side, side.source);
  });
}

/**
 * 这组修改能不能写回它们的起点（ADMIN-US-229 AC#7）：一条记录让出的唯一取值（删除，或改成了别的）又被另一条记录用上时写不回去。平台一次写入
 * 先新增、再修改、后删除，唯一约束立即生效，中途就会撞；切回原分支时重放的次序也会撞，那时连原来的位置都回不去。所以在离开原分支之前先判。
 *
 * @remarks
 * 约束以本机库实际建的为准（{@link TeamDatabase.uniqueRules}），包括几个字段合起来唯一的。带条件的索引按没有条件判：宁可多拦一次。
 *
 * @param schema - 数据模式清单
 * @param entries - 要写回的修改（一条记录一项）
 * @param current - 它们此刻的取值
 * @param rulesOf - 一个实体在本机库里的唯一约束
 * @returns 已翻译的原因，写明是哪条记录的哪个（哪几个）字段；写得回去时为 null
 */
export function handoverRefusal(
  schema: SchemaManifest,
  entries: readonly CarryEntry[],
  current: Records,
  rulesOf: TeamDatabase['uniqueRules']
): string | null {
  const model = schemaModel(schema);
  const changed = entries.flatMap(entry => {
    const entity = model.entity(entry.entity);
    demand(entity, 'invalid', '实体不受支持');
    return rulesOf(entry.entity).flatMap(rule => usesOf(entity, entry, rowAt(current, entry.entityId), rule));
  });
  const released = new Set(changed.map(use => use.before));
  const taken = changed.find(use => use.after !== null && released.has(use.after));
  if (!taken) return null;
  return tx(
    '「{v0}」的「{v1}」用了这批修改里另一条记录让出来的取值，之前存成的版本因此放不回待推送的清单：先把它改成别的取值再试，推送之后可以改回来；修改都在此设备',
    {
      v0: titleOf(taken.entity, taken.id, rowAt(current, taken.id)!),
      v1: fieldTexts(schema, taken.entity.entity, taken.fields)
    }
  );
}

/** 一条记录在一条唯一约束上的占用：改之前与改之后各占着哪个取值；不占时为 null。 */
interface UniqueUse {
  readonly entity: EntityModel;
  readonly id: string;
  readonly fields: readonly string[];
  readonly before: string | null;
  readonly after: string | null;
}

/** 一项修改换了哪些占用；没换的、约束里有清单之外字段的（系统字段）不出现。 */
function usesOf(entity: EntityModel, entry: CarryEntry, now: DataRow | undefined, rule: UniqueRule): UniqueUse[] {
  const fields = rule.fields.flatMap(name => entity.field(name) ?? []);
  if (fields.length !== rule.fields.length) return [];
  const keyIn = (row: DataRow | undefined): string | null => {
    if (!row) return null;
    const values = fields.map(field => uniqueValue(field, row.fields[field.name] ?? null));
    if (rule.normalized)
      return occupied(
        entity,
        rule,
        values.map(value => String(value ?? '').toLowerCase())
      );
    return values.includes(null) ? null : occupied(entity, rule, values);
  };
  const before = keyIn(headRow(entity, entry, now));
  const after = keyIn(entry.operation === 'delete' ? undefined : now);
  return before === after ? [] : [{ entity, id: entry.entityId, fields: rule.fields, before, after }];
}

/** 占用的文本形式：实体、约束的字段与归一后的取值。 */
const occupied = (entity: EntityModel, rule: UniqueRule, values: readonly Value[]): string =>
  JSON.stringify([entity.entity, rule.fields, values.map(canonical)]);

/** 几个字段的标签，已翻译。 */
const fieldTexts = (schema: SchemaManifest, entity: string, fields: readonly string[]): string =>
  fields.map(field => tx(fieldText(schema, entity, field))).join(tx('、'));

/**
 * 写回起点时撞上了 {@link handoverRefusal} 判不出的唯一约束（含清单之外的字段）的说法。
 *
 * @param schema - 数据模式清单
 * @param violation - 平台归一后的唯一冲突，写明实体与涉及的全部字段，不写是哪条记录
 * @returns 已翻译的原因
 */
export function repeatedRefusal(schema: SchemaManifest, { entity, fields }: AiaoRxUniqueViolationError): string {
  return tx(
    '这批修改里有「{v0}」的「{v1}」与另一条记录重复，之前存成的版本因此放不回待推送的清单：先把其中一条改成别的取值再试；修改都在此设备',
    { v0: tx(entityText(entity)), v1: fieldTexts(schema, entity, fields) }
  );
}

/** 一项修改在三处的取值：工作树一侧读出的、分支头（工作树一侧叠上逆向补丁）与本机主干头。 */
function sidesOf(model: SchemaModel, input: CarryInput, entry: CarryEntry): Sides {
  const entity = model.entity(entry.entity);
  demand(entity, 'invalid', '实体不受支持');
  const id = entry.entityId;
  const now = entry.operation === 'delete' ? undefined : rowAt(input.current, id);
  demand(entry.operation === 'delete' || now, 'missing', '记录不存在');
  const head = headRow(entity, entry, now);
  const there = rowAt(input.main, id);
  return {
    entity,
    id,
    name: titleOf(entity, id, (now ?? head)!),
    now,
    base: head && comparable(entity, head),
    source: now && comparable(entity, now),
    target: there && comparable(entity, there),
    depends: entry.operation !== 'insert' && !there && input.added.has(id)
  };
}

/**
 * 分支头上的这条记录：新增的没有；删除的是逆向补丁（删除之前的整行）；修改的是此刻的取值叠上逆向补丁（工作树里改过的字段
 * 在分支头上的取值）。补丁里不是记录字段的（系统字段）不取。
 */
function headRow(entity: EntityModel, entry: CarryEntry, now: DataRow | undefined): DataRow | undefined {
  if (entry.operation === 'insert') return undefined;
  demand(entry.inversePatch, 'invalid', '变更格式错误');
  const before = Object.fromEntries(
    Object.entries(entry.inversePatch).flatMap(([field, value]) =>
      entity.field(field) ? [[field, value as Value] as const] : []
    )
  );
  return { entity: entity.entity, fields: entry.operation === 'delete' ? before : { ...now!.fields, ...before } };
}

/** 可比较的取值：只取记录字段（系统字段不参与），没有取值记为 null，再按 `uniqueValue()` 归一。 */
function comparable(entity: EntityModel, row: DataRow): DataRow {
  return {
    entity: entity.entity,
    fields: Object.fromEntries(
      entity.fields.map(field => [field.name, uniqueValue(field, row.fields[field.name] ?? null)])
    )
  };
}

/** 三处中的一处拼成记录表。 */
function recordsOf(sides: readonly Sides[], side: 'base' | 'source' | 'target'): Records {
  return Object.fromEntries(sides.flatMap(item => (item[side] ? [[item.id, item[side]] as const] : [])));
}

/** 一项带不走的原因。 */
function problemOf(side: Sides, kind: CarryProblem['kind']): CarryProblem {
  return { kind, entity: side.entity.entity, recordId: side.id, name: side.name };
}

/**
 * 合并结果里这条记录新引用、却不在本机主干头上的记录：只看与本机主干取值不同的单值关联（取值没变的引用在主干上本来就成立），
 * 这组修改里新建的记录不算缺。没有时为 undefined。
 */
function missingReference(
  side: Sides,
  row: DataRow | undefined,
  main: Records,
  created: ReadonlySet<string>
): string | undefined {
  if (!row) return undefined;
  for (const field of side.entity.fields) {
    const value = row.fields[field.name];
    if (field.target === undefined || typeof value !== 'string' || value === '') continue;
    if (side.target?.fields[field.name] === value || created.has(value) || rowAt(main, value)) continue;
    return value;
  }
  return undefined;
}

/** 一条记录在新分支上要写入的修改：合并结果相对本机主干头的差异，取值来自工作树一侧。 */
function changeOf(side: Sides, row: DataRow | undefined): RecordChange[] {
  const { id } = side;
  const entity = side.entity.entity;
  if (!row) return side.target ? [{ operation: 'delete', entity, id }] : [];
  const now = side.now!.fields;
  if (!side.target) return [{ operation: 'insert', entity, id, fields: { ...now } }];
  const target = side.target.fields;
  const fields = side.entity.fields
    .map(field => field.name)
    .filter(field => canonical(row.fields[field]) !== canonical(target[field]));
  if (!fields.length) return [];
  return [
    { operation: 'update', entity, id, fields: Object.fromEntries(fields.map(field => [field, now[field] ?? null])) }
  ];
}

/** 按实体分组的记录标识。 */
type Groups = Map<string, Set<string>>;
const add = (groups: Groups, entity: string, id: string) =>
  groups.set(entity, (groups.get(entity) ?? new Set()).add(id));

/** 读出几组记录在当前分支上的取值（只取清单里的记录字段）。 */
async function readGroups(database: TeamDatabase, model: SchemaModel, groups: Groups): Promise<Records> {
  const records: Records = {};
  for (const [entity, ids] of groups) {
    const found = model.entity(entity);
    demand(found, 'invalid', '实体不受支持');
    Object.assign(
      records,
      await database.readRecords(
        entity,
        [...ids],
        found.fields.map(field => field.name)
      )
    );
  }
  return records;
}

/**
 * 工作树一侧：改过（没删除）的记录此刻在当前分支上的取值。在原分支上、切走之前读。
 *
 * @param database - 团队库（当前分支是原分支）
 * @param schema - 数据模式清单
 * @param entries - 工作树条目
 * @returns 这些记录的取值
 */
export function readCurrent(
  database: TeamDatabase,
  schema: SchemaManifest,
  entries: readonly CarryEntry[]
): Promise<Records> {
  const groups: Groups = new Map();
  for (const entry of entries) if (entry.operation !== 'delete') add(groups, entry.entity, entry.entityId);
  return readGroups(database, schemaModel(schema), groups);
}

/**
 * 本机主干头一侧：改过的记录，连同这组修改新引用的记录（新增记录的单值关联、修改里改到的单值关联），在当前分支上的取值。
 * 切到本机主干镜像之后读。
 *
 * @param database - 团队库（当前分支是本机主干镜像）
 * @param schema - 数据模式清单
 * @param entries - 工作树条目
 * @param current - 工作树一侧的取值（{@link readCurrent}）
 * @returns 这些记录的取值
 */
export function readMain(
  database: TeamDatabase,
  schema: SchemaManifest,
  entries: readonly CarryEntry[],
  current: Records
): Promise<Records> {
  const model = schemaModel(schema);
  const groups: Groups = new Map();
  for (const entry of entries) {
    add(groups, entry.entity, entry.entityId);
    for (const [target, id] of introducedReferences(model, entry, rowAt(current, entry.entityId)))
      add(groups, target, id);
  }
  return readGroups(database, model, groups);
}

/** 一项修改新引用的记录（实体与标识）：新增记录的全部单值关联，修改里改到的单值关联；删除没有。 */
function introducedReferences(model: SchemaModel, entry: CarryEntry, now: DataRow | undefined): [string, string][] {
  const entity = model.entity(entry.entity);
  if (!entity || !now || entry.operation === 'delete') return [];
  const changed = entry.operation === 'insert' ? undefined : Object.keys(entry.patch ?? {});
  return entity.fields.flatMap(field => {
    const value = now.fields[field.name];
    const touched = !changed || changed.includes(field.name);
    return field.target !== undefined && touched && typeof value === 'string' && value ? [[field.target, value]] : [];
  });
}

/**
 * 本分支已推送的版本里新增的记录：分支起点之后的版本里的新增单元。在原分支上读。
 *
 * @param database - 团队库（当前分支是原分支）
 * @param base - 分支起点
 * @returns 新增记录的标识
 */
export async function pushedInserts(database: TeamDatabase, base: string): Promise<Set<string>> {
  const { commits } = await database.tree.exportCommits({ afterCommitId: base });
  return new Set(
    commits.flatMap(commit => commit.units.filter(unit => unit.operation === 'insert').map(unit => unit.entityId))
  );
}

/**
 * 一项带不走的原因怎么写：词条（中文原文）与占位符取值，`v0` 是记录显示名（用户内容），`v1` 是已翻译的字段标签。
 *
 * @param problem - 带不走的一项
 * @returns 词条与取值
 */
export function problemParts(problem: CarryProblem): {
  readonly template: string;
  readonly values: Readonly<Record<string, string>>;
} {
  if (problem.kind === 'depends')
    return { template: '「{v0}」的修改依赖本分支已推送的内容', values: { v0: problem.name } };
  if (problem.kind === 'field')
    return {
      template: '「{v0}」的「{v1}」与本机主干不一致',
      values: { v0: problem.name, v1: tx(problem.label ?? '') }
    };
  return { template: '「{v0}」与本机主干不一致', values: { v0: problem.name } };
}

/**
 * 带不走时的出路（中文原文）：只有依赖已推送内容的，改选「留在原分支」；有与本机主干不一致的，留在原分支之后用「更新分支」处理。
 *
 * @param problems - 带不走的项
 * @returns 词条
 */
export function carryAdvice(problems: readonly CarryProblem[]): string {
  return problems.some(problem => problem.kind !== 'depends') ? '可以留在原分支，之后用「更新分支」处理' : (
      '可以改选「留在原分支」'
    );
}

/** 带不走时说明的第一句（中文原文）：一组修改要么整组带走、要么都不带。 */
export const carryRefusedLead = '这些修改都没有带走，仍留在原分支上';

/**
 * 带不走时抛出的错误（`carry`）：消息逐项写明原因与出路，`details.problems` 交给新建分支对话框分项呈现。
 *
 * @param problems - 带不走的项
 * @returns 错误
 */
export function carryRefusal(problems: readonly CarryProblem[]): CollaborationError {
  const lines = problems.map(problem => {
    const { template, values } = problemParts(problem);
    return tx(template, values);
  });
  return new CollaborationError('carry', [tx(carryRefusedLead), ...lines, tx(carryAdvice(problems))].join(' '), {
    problems
  });
}

/** 有存成了却没确认上传的版本时，「带到新分支」停用的原因（中文原文）。 */
export const carryPendingReason = '上次推送的结果尚未确认，先重试或确认上次推送';

/**
 * 「把这些修改带到新分支」为什么不能选（ADMIN-US-273 AC#5）：已推送的分支上还有存成了却没确认上传的版本（待确认的上传，或云端
 * 已确认的头之后的本机版本）时是原因（中文原文）；可以选时为 null。仅在此设备的分支带走时不搬数据，不受它限制。本机版本都已随另存出的
 * 新分支到了云端（ADMIN-US-232 AC#2）时，这条分支上只剩工作树里的修改，可以带走。
 *
 * @param view - 当前分支：是否已登记、云端头之后的本机版本数、待确认的上传、本机头与另存带走的最后一个版本
 * @returns 原因；可以选时为 null
 */
export function carryBlocker(view: {
  readonly registered: boolean;
  readonly unpushed: number;
  readonly uploads: readonly unknown[];
  readonly localHead?: string;
  readonly forkArchive?: { readonly head: string };
}): string | null {
  const forked = view.forkArchive !== undefined && view.forkArchive.head === view.localHead;
  const unconfirmed = view.unpushed > 0 && !forked;
  return view.registered && (unconfirmed || view.uploads.length > 0) ? carryPendingReason : null;
}
